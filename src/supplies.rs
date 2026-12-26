use super::*;
use deadpool_postgres::Transaction;
const CATEGORIES:[&str;5]=["Spare parts","Lubricants","Baling supplies","PPE","Other"];
const UNITS:[&str;4]=["pcs","kg","litres","metres"];
fn allowed(role:&str)->bool { matches!(role,"Administrator"|"Manager") }
fn quantity(v:&Value,key:&str,max:i64)->Result<i64> {
    v[key].as_i64().filter(|n|*n>=0 && *n<=max).ok_or(bad("Invalid quantity or cost"))
}
pub async fn read(tx:&Transaction<'_>,b:i32,role:&str)->Result<Value> {
    if !allowed(role) { return Err(denied()); }
    let mut data:Value=tx.query_one(r#"SELECT jsonb_build_object(
      'items',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY code) FROM (
       SELECT i.*,coalesce(sum(CASE WHEN m.kind='Issue' THEN -m.quantity_milli ELSE m.quantity_milli END),0)::bigint balance
       FROM supply_items i LEFT JOIN supply_movements m ON m.item=i.id WHERE i.branch=$1 GROUP BY i.id) q),'[]'),
      'movements',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY id DESC) FROM (
       SELECT m.*,i.code,i.name,i.unit,e.name employee_name FROM supply_movements m
       JOIN supply_items i ON i.id=m.item LEFT JOIN employees e ON e.id=m.employee
       WHERE m.branch=$1 ORDER BY m.id DESC LIMIT 500) q),'[]'),
      'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name)
        FROM employees WHERE branch=$1 AND last_day IS NULL),'[]')
    )"#,&[&b]).await?.get(0);
    data["monthly"]=tx.query_one(r#"SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY month,code),'[]') FROM (
       SELECT to_char(m.created AT TIME ZONE 'Europe/Bucharest','YYYY-MM') AS month,i.code,i.name,i.unit,
       sum(m.quantity_milli)::bigint quantity_milli,
       round(sum(m.quantity_milli::numeric*m.unit_cost_cents)/1000)::bigint cost_cents
       FROM supply_movements m JOIN supply_items i ON i.id=m.item
       WHERE m.branch=$1 AND m.kind='Issue' GROUP BY 1,2,3,4) q"#,&[&b]).await?.get(0);
    data["production_monthly"]=tx.query_one(r#"WITH latest AS (
      SELECT DISTINCT ON(day,plant,shift) day,plant,shift,input_kg,baled_kg
      FROM production_reports WHERE branch=$1 ORDER BY day,plant,shift,revision DESC
    ) SELECT coalesce(jsonb_object_agg(month_key,jsonb_build_object('input_kg',input_kg,'baled_kg',baled_kg)),'{}')
      FROM (SELECT to_char(day,'YYYY-MM') month_key,sum(input_kg)::bigint input_kg,
      sum(baled_kg)::bigint baled_kg FROM latest GROUP BY 1) q"#,&[&b]).await?.get(0);
    Ok(data)
}
pub async fn apply(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    if !allowed(role) { return Err(denied()); }
    tx.query_one("SELECT pg_advisory_xact_lock(721,$1)",&[&b]).await?;
    if v["action"]=="supply_item" {
        let code=field(v,"code")?; let name=field(v,"name")?;
        let category=field(v,"category")?; let unit=field(v,"unit")?;
        if !CATEGORIES.contains(&category.as_str()) || !UNITS.contains(&unit.as_str()) { return Err(bad("Invalid category or unit")); }
        let minimum=quantity(v,"minimum_milli",1_000_000_000)?;
        if tx.query_opt("SELECT id FROM supply_items WHERE branch=$1 AND code=$2",&[&b,&code]).await?.is_some() { return Err(bad("Item code already exists")); }
        tx.execute("INSERT INTO supply_items(branch,code,name,category,unit,minimum_milli) VALUES($1,$2,$3,$4,$5,$6)",&[&b,&code,&name,&category,&unit,&minimum]).await?;
        return store::event(tx,uid,b,&format!("Supply item created · {code}")).await;
    }
    let item=number(&v["item"])?;
    let row=tx.query_opt("SELECT code,category FROM supply_items WHERE branch=$1 AND id=$2",&[&b,&item]).await?.ok_or(bad("Unknown supply item"))?;
    let code:String=row.get(0); let category:String=row.get(1);
    let kind=field(v,"kind")?;
    if !["Receipt","Issue","Return"].contains(&kind.as_str()) { return Err(bad("Invalid movement")); }
    let qty=quantity(v,"quantity_milli",1_000_000_000)?;
    let cost=quantity(v,"unit_cost_cents",1_000_000_000)?;
    if qty==0 { return Err(bad("Quantity must be positive")); }
    let balance:i64=tx.query_one("SELECT coalesce(sum(CASE WHEN kind='Issue' THEN -quantity_milli ELSE quantity_milli END),0)::bigint FROM supply_movements WHERE branch=$1 AND item=$2",&[&b,&item]).await?.get(0);
    if kind=="Issue" && qty>balance { return Err(bad("Insufficient stock")); }
    if kind=="Return" {
        let issued:i64=tx.query_one("SELECT coalesce(sum(CASE WHEN kind='Issue' THEN quantity_milli WHEN kind='Return' THEN -quantity_milli ELSE 0 END),0)::bigint FROM supply_movements WHERE branch=$1 AND item=$2",&[&b,&item]).await?.get(0);
        if qty>issued { return Err(bad("Return exceeds net issued quantity")); }
    }
    let employee=if v["employee"].is_null() { None } else { Some(number(&v["employee"])?) };
    if category=="PPE" && kind=="Issue" && employee.is_none() { return Err(bad("PPE issue requires an employee")); }
    if let Some(e)=employee {
        if tx.query_opt("SELECT id FROM employees WHERE branch=$1 AND id=$2 AND last_day IS NULL",&[&b,&e]).await?.is_none() { return Err(bad("Unknown active employee")); }
    }
    let renewal=if v["renewal"].as_str().is_some_and(|s| !s.is_empty()) {
        let d=field(v,"renewal")?;
        if d.parse::<chrono::NaiveDate>().is_err() || employee.is_none() { return Err(bad("Invalid renewal date")); }
        Some(d)
    } else { None };
    let reference=field(v,"reference")?;
    tx.execute("INSERT INTO supply_movements(branch,item,kind,quantity_milli,unit_cost_cents,employee,renewal,reference,actor) VALUES($1,$2,$3,$4,$5,$6,$7::text::date,$8,$9)",&[&b,&item,&kind,&qty,&cost,&employee,&renewal,&reference,&uid]).await?;
    store::event(tx,uid,b,&format!("Supply {kind} · {code} · {qty} milli-units")).await
}
