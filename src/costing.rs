use super::*;
use deadpool_postgres::Transaction;

fn amount(v: &Value, key: &str, max: i64) -> Result<i64> {
    v[key].as_i64().filter(|n| *n >= 0 && *n <= max)
        .ok_or(bad("Invalid costing amount"))
}
fn list(v: &Value, key: &str, max: usize) -> Result<Vec<Value>> {
    v[key].as_array().filter(|a| a.len() <= max).cloned().ok_or(bad("Invalid costing lines"))
}
fn suggested_price(total: i128, quantity: i64, margin: i32) -> i128 {
    let denominator = quantity as i128 * (10000 - margin as i128);
    (total * 1000 * 10000 + denominator - 1) / denominator
}
pub async fn snapshot(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    if !finance::access(role) { return Ok(Value::Null); }
    Ok(tx.query_one("SELECT jsonb_build_object('batches',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY id DESC) FROM costings c WHERE branch=$1),'[]'),'rates',coalesce((SELECT jsonb_agg(to_jsonb(r)||jsonb_build_object('name',e.name) ORDER BY effective DESC,r.id DESC) FROM costing_rates r JOIN employees e ON e.id=r.employee WHERE r.branch=$1),'[]'))", &[&b]).await?.get(0))
}
pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<()> {
    if !finance::access(role) { return Err(denied()); }
    if v["action"] == "costing_rate" {
        let employee = number(&v["employee"])?;
        let basis = field(v,"basis")?;
        let currency = field(v,"currency")?;
        let rate = amount(v,"rate",1_000_000_000)?;
        let minutes = amount(v,"month_minutes",10_000_000)? as i32;
        let effective = field(v,"effective")?;
        if !matches!(basis.as_str(),"Hourly"|"Monthly") || !matches!(currency.as_str(),"RON"|"EUR") || rate==0 || minutes==0 || chrono::NaiveDate::parse_from_str(&effective,"%Y-%m-%d").is_err() {
            return Err(bad("Check employee rate details"));
        }
        if tx.query_opt("SELECT id FROM employees WHERE branch=$1 AND id=$2", &[&b,&employee]).await?.is_none() { return Err(bad("Employee not found in branch")); }
        tx.execute("INSERT INTO costing_rates(branch,employee,basis,currency,rate,month_minutes,effective,actor) VALUES($1,$2,$3,$4,$5,$6,$7::text::date,$8)", &[&b,&employee,&basis,&currency,&rate,&minutes,&effective,&uid]).await?;
        store::event(tx,uid,b,"Added employee costing rate").await?;
        return Ok(());
    }
    let name = field(v, "name")?;
    let currency = field(v, "currency")?;
    if !matches!(currency.as_str(), "RON" | "EUR") { return Err(bad("Select RON or EUR")); }
    let quantity = amount(v,"quantity",1_000_000_000)?;
    let margin = amount(v,"margin",9999)? as i32;
    if quantity == 0 { return Err(bad("Quantity must be positive")); }
    let mut lines = list(v,"lines",200)?;
    if lines.is_empty() { return Err(bad("Add at least one expense")); }
    let mut total: i128 = 0;
    for l in &mut lines {
        let category = field(l,"category")?;
        if !matches!(category.as_str(),"Purchase"|"Sorting"|"Packing"|"Labour"|"Transport"|"Energy"|"Overhead"|"Other") {
            return Err(bad("Invalid expense category"));
        }
        field(l,"label")?;
        let rate = amount(l,"rate",1_000_000_000)? as i128;
        let cost = match l["mode"].as_str() {
            Some("Fixed") => rate,
            Some("Hourly") => (rate * amount(l,"minutes",10_000_000)? as i128 + 30) / 60,
            Some("Monthly") => {
                let hours = amount(l,"month_minutes",10_000_000)? as i128;
                if hours == 0 { return Err(bad("Monthly working minutes must be positive")); }
                (rate * amount(l,"minutes",10_000_000)? as i128 + hours/2) / hours
            }
            _ => return Err(bad("Invalid cost basis")),
        };
        total += cost;
        l["cost"] = json!(i64::try_from(cost).map_err(|_| bad("Cost too large"))?);
    }
    if total > 1_000_000_000_000 { return Err(bad("Cost total too large")); }
    let quotes = list(v,"quotes",100)?;
    for q in &quotes {
        field(q,"source")?;
        let date = field(q,"date")?;
        if chrono::NaiveDate::parse_from_str(&date,"%Y-%m-%d").is_err() { return Err(bad("Invalid quote date")); }
        if amount(q,"price",1_000_000_000)? == 0 { return Err(bad("Quote price must be positive")); }
    }
    let unit = suggested_price(total, quantity, margin);
    if unit > 1_000_000_000_000 { return Err(bad("Unit price too large")); }
    let id: i32 = tx.query_one("INSERT INTO costings(branch,name,currency,quantity,margin,lines,quotes,total,unit_price,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
        &[&b,&name,&currency,&quantity,&margin,&json!(lines),&json!(quotes),&(total as i64),&(unit as i64),&uid]).await?.get(0);
    store::event(tx,uid,b,&format!("Created costing #{id}")).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn margin_pricing() {
        assert_eq!(suggested_price(12000, 1000, 2000), 15000);
        assert_eq!(suggested_price(12000, 2000, 2000), 7500);
        assert_eq!(suggested_price(100, 3000, 0), 34);
    }
}
