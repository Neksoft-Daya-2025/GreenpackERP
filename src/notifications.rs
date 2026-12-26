use super::*;
pub async fn deliver(pool:&Pool)->std::result::Result<(),String> {
    if std::env::var("GREENPACK_CUSTOMER_EMAIL_ENABLED").as_deref()!=Ok("1") { return Ok(()); }
    let from=std::env::var("GREENPACK_REPORT_EMAIL_FROM").map_err(|_|"sender missing".to_owned())?;
    if !daily::address(&from) { return Err("invalid sender".into()); }
    let db=pool.get().await.map_err(|_|"database unavailable".to_owned())?;
    let ids=db.query("SELECT id FROM customer_notifications WHERE accepted IS NULL AND NOT discarded AND (last_attempt IS NULL OR last_attempt<now()-interval '5 minutes') AND created>now()-interval '7 days' ORDER BY id LIMIT 50",&[]).await.map_err(|_|"queue unavailable".to_owned())?;
    drop(db);
    for row in ids {
        let id:i32=row.get(0);
        let mut db=pool.get().await.map_err(|_|"database unavailable".to_owned())?;
        let tx=db.transaction().await.map_err(|_|"transaction unavailable".to_owned())?;
        let row=tx.query_opt("SELECT n.request,n.event,n.recipient,to_char(r.requested,'YYYY-MM-DD HH24:MI'),c.enabled
          FROM customer_notifications n JOIN crm_requests r ON r.id=n.request JOIN crm_clients c ON c.party=r.party
          WHERE n.id=$1 AND n.accepted IS NULL AND NOT n.discarded FOR UPDATE OF n SKIP LOCKED",&[&id]).await.map_err(|_|"queue lock failed".to_owned())?;
        let Some(row)=row else { continue };
        let request:i32=row.get(0); let event:String=row.get(1); let recipient:String=row.get(2);
        let requested:String=row.get(3); let enabled:bool=row.get(4);
        if !enabled || !daily::address(&recipient) {
            tx.execute("UPDATE customer_notifications SET discarded=true,last_error='Recipient unavailable' WHERE id=$1",&[&id]).await.map_err(|_|"queue update failed".to_owned())?;
            tx.commit().await.map_err(|_|"queue commit failed".to_owned())?;
            continue;
        }
        let body=match event.as_str() {
            "Received"=>format!("Greenpack received collection request #{request}. Requested time: {requested} (Bucharest)."),
            "Planned"=>format!("Collection request #{request} has been planned for {requested} (Bucharest)."),
            "Collected"=>format!("Collection request #{request} has been collected."),
            _=>return Err("invalid event".into())
        };
        let sender=from.clone();
        let delivery=tokio::task::spawn_blocking(move||daily::send_mail(sender,recipient,"Greenpack collection update",body)).await.map_err(|_|"mail worker failed".to_owned())?;
        match delivery {
            Ok(())=>{ tx.execute("UPDATE customer_notifications SET accepted=now(),last_attempt=now(),attempts=attempts+1,last_error=NULL WHERE id=$1",&[&id]).await.map_err(|_|"receipt failed".to_owned())?; }
            Err(_)=>{ tx.execute("UPDATE customer_notifications SET last_attempt=now(),attempts=attempts+1,last_error='Mail transport failed' WHERE id=$1",&[&id]).await.map_err(|_|"queue update failed".to_owned())?; }
        }
        tx.commit().await.map_err(|_|"receipt commit failed".to_owned())?;
    }
    Ok(())
}
