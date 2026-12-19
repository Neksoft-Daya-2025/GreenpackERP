use super::*;
use deadpool_postgres::Transaction;

pub async fn read(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    if !finance::access(role) { return Ok(Value::Null); }
    Ok(tx.query_one("SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('local_kg',CASE WHEN r.load_id IS NOT NULL THEN (SELECT gross-tare FROM loads WHERE id=r.load_id AND branch=r.branch) ELSE (SELECT sum(kg) FROM shipment_items WHERE shipment=r.shipment AND branch=r.branch) END) ORDER BY r.id DESC),'[]') FROM order_references r WHERE branch=$1", &[&b]).await?.get(0))
}
pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<()> {
    if !finance::manager(role) { return Err(denied()); }
    let order = field(v,"order_no")?;
    let line = v["order_line"].as_str().unwrap_or("").trim().to_owned();
    if line.len()>120 { return Err(bad("Order line reference is too long")); }
    let id=number(&v["record"])?;
    let (load,ship) = match v["direction"].as_str() {
        Some("Inbound") if tx.query_opt("SELECT id FROM loads WHERE branch=$1 AND id=$2", &[&b,&id]).await?.is_some() => (Some(id),None),
        Some("Outbound") if tx.query_opt("SELECT id FROM shipments WHERE branch=$1 AND id=$2", &[&b,&id]).await?.is_some() => (None,Some(id)),
        _ => return Err(bad("Select a valid branch load or dispatch")),
    };
    let kg=if v["external_kg"].is_null() { None } else {
        let n=number(&v["external_kg"])?;
        if n<=0 { return Err(bad("External weight must be positive")); }
        Some(n)
    };
    tx.execute("INSERT INTO order_references(branch,order_no,order_line,load_id,shipment,external_kg,actor) VALUES($1,$2,$3,$4,$5,$6,$7)", &[&b,&order,&line,&load,&ship,&kg,&uid]).await?;
    store::event(tx,uid,b,&format!("Linked order reference {order}")).await?;
    Ok(())
}
