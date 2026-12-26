use super::*;
use deadpool_postgres::Transaction;
pub async fn apply(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    if !finance::manager(role) { return Err(denied()); }
    let material=v["material"].as_i64().filter(|n|(0..=4).contains(n)).ok_or(bad("Invalid material"))? as i32;
    let limit=number(&v["limit_kg"])?;
    let warning=number(&v["warning_percent"])?;
    if material>4 || limit<=0 || !(1..=100).contains(&warning) { return Err(bad("Invalid stock limit")); }
    tx.execute("INSERT INTO stock_limits VALUES($1,$2,$3,$4) ON CONFLICT(branch,material) DO UPDATE SET limit_kg=excluded.limit_kg,warning_percent=excluded.warning_percent",&[&b,&material,&limit,&warning]).await?;
    store::event(tx,uid,b,&format!("Stock limit updated · material {material}")).await
}
