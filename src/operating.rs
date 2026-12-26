use super::*;
use chrono::Datelike;
use deadpool_postgres::Transaction;
const CATEGORIES:[&str;8]=["Material purchases","Collection fees","Material sales","Labour","Transport","Energy","Maintenance","Overheads"];
pub async fn read(tx:&Transaction<'_>,b:i32,role:&str)->Result<Value> {
    if !finance::access(role) { return Err(denied()); }
    let data:Value=tx.query_one(r#"SELECT jsonb_build_object(
      'entries',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY day DESC,id DESC) FROM operating_entries e WHERE branch=$1),'[]'),
      'supplies',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY day) FROM (
       SELECT (created AT TIME ZONE 'Europe/Bucharest')::date AS day,
       round(sum(CASE WHEN kind='Issue' THEN quantity_milli::numeric*unit_cost_cents
          WHEN kind='Return' THEN -quantity_milli::numeric*unit_cost_cents ELSE 0 END)/1000)::bigint cents
       FROM supply_movements WHERE branch=$1 AND kind IN ('Issue','Return') GROUP BY 1) q),'[]'),
      'production',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY day) FROM (
       SELECT day,sum(input_kg)::bigint input_kg FROM (
        SELECT DISTINCT ON(day,plant,shift) day,plant,shift,input_kg FROM production_reports
        WHERE branch=$1 ORDER BY day,plant,shift,revision DESC) p GROUP BY day) q),'[]')
    )"#,&[&b]).await?.get(0);
    Ok(data)
}
pub async fn apply(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    if !finance::access(role) { return Err(denied()); }
    let day=field(v,"day")?;
    let date=day.parse::<chrono::NaiveDate>().map_err(|_|bad("Invalid date"))?;
    let kind=field(v,"kind")?; let category=field(v,"category")?;
    if !["Revenue","Expense","Budget revenue","Budget expense"].contains(&kind.as_str()) ||
       !CATEGORIES.contains(&category.as_str()) { return Err(bad("Invalid entry type or category")); }
    if kind.starts_with("Budget") && date.day()!=1 { return Err(bad("Budget date must be the first day of the month")); }
    let cents=v["cents"].as_i64().filter(|n|*n!=0 && (-1_000_000_000_000..=1_000_000_000_000).contains(n)).ok_or(bad("Invalid amount"))?;
    if kind.starts_with("Budget") && cents<0 { return Err(bad("Budget must be positive")); }
    let reference=field(v,"reference")?;
    tx.execute("INSERT INTO operating_entries(branch,day,kind,category,cents,reference,actor) VALUES($1,$2::text::date,$3,$4,$5,$6,$7)",&[&b,&day,&kind,&category,&cents,&reference,&uid]).await?;
    store::event(tx,uid,b,&format!("Operating P&L · {kind} · {category}")).await
}
