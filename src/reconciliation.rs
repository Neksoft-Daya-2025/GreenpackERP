use super::*;
use deadpool_postgres::Transaction;
pub async fn read(tx:&Transaction<'_>,b:i32,role:&str)->Result<Value> {
    if !finance::access(role) { return Err(denied()); }
    let mut result:Value=tx.query_one(r#"WITH latest AS (
      SELECT DISTINCT ON(external_id) * FROM dynamics_imports WHERE branch=$1 ORDER BY external_id,revision DESC
    ), local AS (
      SELECT r.order_no,r.order_line,CASE WHEN r.load_id IS NULL THEN 'Outbound' ELSE 'Inbound' END direction,
      sum(CASE WHEN r.load_id IS NOT NULL THEN l.gross-l.tare ELSE
        (SELECT coalesce(sum(kg),0) FROM shipment_items WHERE shipment=r.shipment AND branch=r.branch) END)::bigint kg
      FROM order_references r LEFT JOIN loads l ON l.id=r.load_id AND l.branch=r.branch
      WHERE r.branch=$1 GROUP BY 1,2,3
    ) SELECT coalesce(jsonb_agg(to_jsonb(d)||jsonb_build_object('local_kg',l.kg,
       'difference_kg',CASE WHEN l.kg IS NOT NULL THEN d.net_kg-l.kg END) ORDER BY d.id DESC),'[]')
       FROM latest d LEFT JOIN local l USING(order_no,order_line,direction)"#,&[&b]).await?.get(0);
    // Keep a consistent object response for the UI.
    result=json!({"rows":result,"edit":matches!(role,"Administrator"|"Manager"|"Finance")});
    Ok(result)
}
fn integer(v:&Value,key:&str,max:i64)->Result<i64> {
    v[key].as_i64().filter(|n|*n>=0 && *n<=max).ok_or(bad("Invalid import quantity or value"))
}
pub async fn apply(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    if !finance::access(role) { return Err(denied()); }
    let rows=v["rows"].as_array().filter(|r|!r.is_empty() && r.len()<=500).ok_or(bad("Import 1–500 rows"))?;
    tx.query_one("SELECT pg_advisory_xact_lock(722,$1)",&[&b]).await?;
    let mut ids=std::collections::HashSet::new();
    for r in rows {
        let id=field(r,"external_id")?; let order=field(r,"order_no")?;
        if !ids.insert(id.clone()) { return Err(bad("Duplicate external ID in file")); }
        let line=r["order_line"].as_str().unwrap_or("").trim().to_string();
        if line.len()>120 { return Err(bad("Order line too long")); }
        let direction=field(r,"direction")?; let currency=field(r,"currency")?;
        if !["Inbound","Outbound"].contains(&direction.as_str()) || !["RON","EUR"].contains(&currency.as_str()) { return Err(bad("Invalid direction or currency")); }
        let kg=integer(r,"net_kg",100_000_000)? as i32;
        let deduction=integer(r,"deduction_kg",100_000_000)? as i32;
        let value=integer(r,"value_cents",1_000_000_000_000)?;
        if kg==0 || deduction>kg { return Err(bad("Invalid net weight or deduction")); }
        let prev=tx.query_opt("SELECT revision,order_no,order_line,direction,net_kg,deduction_kg,value_cents,currency FROM dynamics_imports WHERE branch=$1 AND external_id=$2 ORDER BY revision DESC LIMIT 1",&[&b,&id]).await?;
        let mut rev=1;
        if let Some(p)=prev {
            let old:i32=p.get(0);
            if p.get::<_,String>(1)==order && p.get::<_,String>(2)==line && p.get::<_,String>(3)==direction &&
               p.get::<_,i32>(4)==kg && p.get::<_,i32>(5)==deduction && p.get::<_,i64>(6)==value && p.get::<_,String>(7)==currency { continue; }
            rev=old+1;
        }
        tx.execute("INSERT INTO dynamics_imports(branch,external_id,order_no,order_line,direction,net_kg,deduction_kg,value_cents,currency,revision,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
          &[&b,&id,&order,&line,&direction,&kg,&deduction,&value,&currency,&rev,&uid]).await?;
    }
    store::event(tx,uid,b,&format!("Dynamics import · {} source rows",rows.len())).await
}
