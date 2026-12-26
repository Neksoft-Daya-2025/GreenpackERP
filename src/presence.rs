use super::*;
use deadpool_postgres::Transaction;
pub async fn read(tx:&Transaction<'_>,b:i32,role:&str,start:Option<&str>,end:Option<&str>)->Result<Value> {
    if !matches!(role,"Administrator"|"HR"|"Payroll") { return Err(denied()); }
    let parse=|s:Option<&str>| s.and_then(|x|x.parse::<chrono::NaiveDate>().ok()).ok_or(bad("Choose valid dates"));
    let start=parse(start)?; let end=parse(end)?;
    if start>end || (end-start).num_days()>365 { return Err(bad("Choose up to 366 days")); }
    Ok(tx.query_one(r#"SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY arrived,staff_no),'[]') FROM (
      SELECT e.staff_no,e.name,to_char(a.arrived AT TIME ZONE 'Europe/Bucharest','YYYY-MM-DD HH24:MI') arrived,
      to_char(a.departed AT TIME ZONE 'Europe/Bucharest','YYYY-MM-DD HH24:MI') departed,
      CASE WHEN a.departed IS NULL THEN NULL ELSE floor(extract(epoch FROM a.departed-a.arrived)/60)::int END minutes
      FROM attendance a JOIN employees e ON e.id=a.employee AND e.branch=a.branch
      WHERE a.branch=$1 AND (a.arrived AT TIME ZONE 'Europe/Bucharest')::date BETWEEN $2::text::date AND $3::text::date
    ) q"#,&[&b,&start.to_string(),&end.to_string()]).await?.get(0))
}
