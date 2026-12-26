use super::*;
use deadpool_postgres::Transaction;
pub async fn status(tx:&Transaction<'_>,b:i32,role:&str)->Result<Value> {
    if !matches!(role,"Administrator"|"HR") { return Err(denied()); }
    Ok(tx.query_one("SELECT jsonb_build_object('enabled',coalesce((SELECT enabled FROM badge_devices WHERE branch=$1),false),'last_event',(SELECT max(measured) FROM badge_events WHERE branch=$1))",&[&b]).await?.get(0))
}
pub async fn configure(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    if !matches!(role,"Administrator"|"HR") { return Err(denied()); }
    if v["action"]=="badge_disable" {
        tx.execute("UPDATE badge_devices SET enabled=false WHERE branch=$1",&[&b]).await?;
    } else {
        let secret=telemetry::secret(&field(v,"key")?)?;
        tx.execute("INSERT INTO badge_devices(branch,secret) VALUES($1,$2) ON CONFLICT(branch) DO UPDATE SET secret=excluded.secret,enabled=true",&[&b,&secret]).await?;
    }
    store::event(tx,uid,b,"Updated badge access connection").await
}
pub async fn ingest(tx:&Transaction<'_>,headers:&HeaderMap,v:&Value)->Result<()> {
    let hash=telemetry::secret(headers.get(header::AUTHORIZATION).and_then(|h|h.to_str().ok()).and_then(|h|h.strip_prefix("Bearer ")).unwrap_or(""))?;
    let b:i32=tx.query_opt("SELECT branch FROM badge_devices WHERE secret=$1 AND enabled FOR UPDATE",&[&hash]).await?.ok_or(denied())?.get(0);
    let id=field(v,"event_id")?; let staff=field(v,"staff_no")?; let dir=field(v,"direction")?;
    if !["In","Out"].contains(&dir.as_str()) { return Err(bad("Invalid badge direction")); }
    let time=chrono::DateTime::parse_from_rfc3339(&field(v,"measured")?).map_err(|_|bad("Use a timestamp with timezone"))?;
    let age=chrono::Utc::now().signed_duration_since(time).num_seconds();
    if !(-5..=604800).contains(&age) { return Err(bad("Badge event outside seven-day window")); }
    let employee:i32=tx.query_opt("SELECT id FROM employees WHERE branch=$1 AND staff_no=$2 AND hired<=($3::text::timestamptz AT TIME ZONE 'Europe/Bucharest')::date AND (last_day IS NULL OR last_day>=($3::text::timestamptz AT TIME ZONE 'Europe/Bucharest')::date)",&[&b,&staff,&time.to_rfc3339()]).await?.ok_or(bad("Unknown employee"))?.get(0);
    tx.query_one("SELECT pg_advisory_xact_lock(709,$1)",&[&employee]).await?;
    let ts=time.to_rfc3339();
    if let Some(old)=tx.query_opt("SELECT employee,direction,measured=$3::text::timestamptz FROM badge_events WHERE branch=$1 AND external_id=$2",&[&b,&id,&ts]).await? {
        if old.get::<_,i32>(0)==employee && old.get::<_,String>(1)==dir && old.get::<_,bool>(2) { return Ok(()); }
        return Err(bad("Conflicting badge event ID"));
    }
    let newer:bool=tx.query_one("SELECT EXISTS(SELECT FROM attendance WHERE branch=$1 AND employee=$2 AND greatest(arrived,coalesce(departed,arrived))>$3::text::timestamptz)",&[&b,&employee,&ts]).await?.get(0);
    if newer { return Err(bad("Badge event is older than the latest attendance record")); }
    let open=tx.query_opt("SELECT id FROM attendance WHERE branch=$1 AND employee=$2 AND departed IS NULL",&[&b,&employee]).await?;
    let attendance:i32=match (dir.as_str(),open) {
        ("In",None)=>tx.query_one("INSERT INTO attendance(branch,employee,arrived,recorded_by,source) VALUES($1,$2,$3::text::timestamptz,NULL,'Badge') RETURNING id",&[&b,&employee,&ts]).await?.get(0),
        ("Out",Some(row))=>{
            let a:i32=row.get(0);
            tx.execute("UPDATE attendance SET departed=$1::text::timestamptz WHERE id=$2",&[&ts,&a]).await?;
            a
        }
        _=>return Err(bad("Badge direction conflicts with current attendance"))
    };
    tx.execute("INSERT INTO badge_events(branch,external_id,employee,direction,measured,attendance) VALUES($1,$2,$3,$4,$5::text::timestamptz,$6)",&[&b,&id,&employee,&dir,&ts,&attendance]).await?;
    Ok(())
}
pub async fn endpoint(State(pool):State<Pool>,headers:HeaderMap,Json(v):Json<Value>)->Result<Json<Value>> {
    let mut db=pool.get().await?; let tx=db.transaction().await?;
    ingest(&tx,&headers,&v).await?; tx.commit().await?;
    Ok(Json(json!({"accepted":true})))
}
