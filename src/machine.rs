use super::*;
use deadpool_postgres::Transaction;
pub async fn pair(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    if !finance::manager(role) { return Err(denied()); }
    let plant=field(v,"plant")?;
    if !["Plant 1","Plant 2","Yard","External press"].contains(&plant.as_str()) { return Err(bad("Invalid plant")); }
    if v["action"]=="machine_revoke" {
        if tx.execute("UPDATE production_devices SET enabled=false WHERE branch=$1 AND plant=$2",&[&b,&plant]).await?==0 { return Err(bad("Device not found")); }
    } else {
        let secret=telemetry::secret(&field(v,"key")?)?;
        tx.execute("INSERT INTO production_devices(branch,plant,secret) VALUES($1,$2,$3) ON CONFLICT(branch,plant) DO UPDATE SET secret=excluded.secret,enabled=true",&[&b,&plant,&secret]).await?;
    }
    store::event(tx,uid,b,&format!("Production telemetry device · {plant}")).await
}
pub async fn ingest(tx:&Transaction<'_>,hash:&[u8],v:&Value)->Result<()> {
    let r=tx.query_opt("SELECT branch,plant FROM production_devices WHERE secret=$1 AND enabled FOR UPDATE",&[&hash]).await?.ok_or(denied())?;
    let b:i32=r.get(0); let plant:String=r.get(1);
    let measured=chrono::DateTime::parse_from_rfc3339(&field(v,"measured")?).map_err(|_|bad("Use a timestamp with timezone"))?;
    if !(-5..=300).contains(&chrono::Utc::now().signed_duration_since(measured).num_seconds()) { return Err(bad("Reading outside time window")); }
    let status=field(v,"status")?;
    if !["Running","Stopped","Unknown"].contains(&status.as_str()) { return Err(bad("Invalid machine status")); }
    let cause=v["cause"].as_str().unwrap_or("").trim().to_string();
    let alarms=v["alarms"].as_str().unwrap_or("").trim().to_string();
    if cause.len()>180 || alarms.len()>500 { return Err(bad("Telemetry text too long")); }
    let power=if v["power_kw"].is_null() { None } else { Some(telemetry::decimal(v,"power_kw",0.,1_000_000.)?) };
    let time=measured.to_rfc3339();
    let n=tx.execute("INSERT INTO production_samples(branch,plant,measured,status,cause,power_kw,alarms)
      SELECT $1,$2,$3::text::timestamptz,$4,$5,$6,$7 WHERE NOT EXISTS
      (SELECT FROM production_samples WHERE branch=$1 AND plant=$2 AND measured>=$3::text::timestamptz)",
      &[&b,&plant,&time,&status,&cause,&power,&alarms]).await?;
    if n!=1 { return Err(bad("Duplicate or older reading")); }
    Ok(())
}
pub async fn read(tx:&Transaction<'_>,b:i32)->Result<Value> {
    Ok(tx.query_one("SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY plant),'[]') FROM (
      SELECT d.plant,d.enabled,s.measured,s.status,s.cause,s.power_kw,s.alarms,
      coalesce(s.measured>=now()-interval '5 minutes',false) AND d.enabled AS fresh
      FROM production_devices d LEFT JOIN LATERAL (SELECT * FROM production_samples s
      WHERE s.branch=d.branch AND s.plant=d.plant ORDER BY measured DESC LIMIT 1) s ON true
      WHERE d.branch=$1) q",&[&b]).await?.get(0))
}
