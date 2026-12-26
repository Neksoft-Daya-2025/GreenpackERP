use super::*;

// Run after 06:00 Bucharest time. The primary key makes multiple workers safe.
async fn generate(pool:&Pool, time:&str)->Result<()> {
    let db=pool.get().await?;
    db.execute(include_str!("daily.sql"), &[&time]).await?;
    Ok(())
}
pub fn start(pool:Pool) {
    tokio::spawn(async move {
        let time=std::env::var("GREENPACK_REPORT_TIME").ok()
            .filter(|s| chrono::NaiveTime::parse_from_str(s,"%H:%M").is_ok())
            .unwrap_or_else(|| "06:00".into());
        let mut interval=tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            interval.tick().await;
            if generate(&pool,&time).await.is_err() {
                eprintln!("Daily report generation failed");
            }
            if let Err(err)=notifications::deliver(&pool).await {
                eprintln!("Customer notification delivery failed: {err}");
            }
            if let Err(err)=deliver(&pool).await {
                eprintln!("Daily report delivery failed: {err}");
            }
        }
    });
}
fn narrative(report:&Value)->String {
    let rows=report["production"].as_array();
    let input=rows.map(|r|r.iter().filter_map(|p|p["input_kg"].as_i64()).sum::<i64>()).unwrap_or(0);
    let mut causes=std::collections::BTreeMap::<String,i64>::new();
    if let Some(rows)=rows {
        for row in rows {
            if let Some(stops)=row["downtime"].as_array() {
                for stop in stops {
                    if let (Some(c),Some(m))=(stop["cause"].as_str(),stop["minutes"].as_i64()) {
                        *causes.entry(c.to_owned()).or_default()+=m;
                    }
                }
            }
        }
    }
    let mut text=format!("Recorded gate receipts were {} kg and dispatches were {} kg. Production input was {input} kg.",
        report["gate_received_kg"],report["dispatched_kg"]);
    if let Some((cause,minutes))=causes.iter().max_by_key(|(_,n)|*n) {
        text.push_str(&format!(" The largest recorded downtime cause was {cause} ({minutes} minutes)."));
    }
    text.push_str(&format!(" There were {} attendance entries, {} completed routes and {} completed maintenance tasks.",
        report["attendance_entries"],report["routes_completed"],report["maintenance_completed"]));
    text
}
pub async fn read(tx:&deadpool_postgres::Transaction<'_>, b:i32, role:&str)->Result<Value> {
    if !matches!(role,"Administrator"|"Manager") { return Err(denied()); }
    let mut data:Value=tx.query_one("SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY day DESC),'[]') FROM (SELECT * FROM daily_reports WHERE branch=$1 ORDER BY day DESC LIMIT 366) d",&[&b]).await?.get(0);
    if let Some(rows)=data.as_array_mut() {
        for row in rows { row["report"]["narrative"]=json!(narrative(&row["report"])); }
    }
    Ok(data)
}

pub(crate) fn address(s:&str)->bool {
    let Some((local,domain))=s.split_once('@') else { return false };
    !local.is_empty() && !domain.is_empty() && domain.contains('.') &&
    s.len()<=254 && local.bytes().all(|b|b.is_ascii_alphanumeric() || b"._+-".contains(&b)) &&
    domain.bytes().all(|b|b.is_ascii_alphanumeric() || b".-".contains(&b))
}
pub(crate) fn send_mail(from:String,to:String,subject:&str,body:String)->std::result::Result<(),String> {
    use std::io::Write;
    use std::process::{Command,Stdio};
    let mut child=Command::new("/usr/sbin/sendmail").args(["-t","-oi"])
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
        .spawn().map_err(|_|"sendmail unavailable".to_owned())?;
    let msg=format!("From: {from}\nTo: {to}\nSubject: {subject}\nContent-Type: text/plain; charset=UTF-8\n\n{body}\n");
    if child.stdin.take().is_none_or(|mut s|s.write_all(msg.as_bytes()).is_err()) {
        let _=child.kill(); let _=child.wait(); return Err("sendmail input failed".into());
    }
    let deadline=std::time::Instant::now()+std::time::Duration::from_secs(15);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success()=>return Ok(()),
            Ok(Some(_))=>return Err("sendmail rejected message".into()),
            Err(_)=>return Err("sendmail status unavailable".into()),
            Ok(None)=>()
        }
        if std::time::Instant::now()>=deadline {
            let _=child.kill(); let _=child.wait(); return Err("sendmail timed out".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}
async fn deliver(pool:&Pool)->std::result::Result<(),String> {
    let Ok(to)=std::env::var("GREENPACK_REPORT_EMAIL_TO") else { return Ok(()) };
    let from=std::env::var("GREENPACK_REPORT_EMAIL_FROM").map_err(|_|"sender missing".to_owned())?;
    let recipients:Vec<_>=to.split(',').map(str::trim).collect();
    if !address(&from) || recipients.is_empty() || recipients.len()>20 || recipients.iter().any(|s|!address(s)) {
        return Err("invalid email configuration".into());
    }
    let db=pool.get().await.map_err(|_|"database unavailable".to_owned())?;
    let rows=db.query("SELECT branch,to_char(day,'YYYY-MM-DD'),report FROM daily_reports WHERE day=(now() AT TIME ZONE 'Europe/Bucharest')::date-1 ORDER BY branch",&[]).await.map_err(|_|"report lookup failed".to_owned())?;
    drop(db);
    for row in rows {
        let b:i32=row.get(0); let day:String=row.get(1); let report:Value=row.get(2);
        for recipient in &recipients {
            let mut db=pool.get().await.map_err(|_|"database unavailable".to_owned())?;
            let tx=db.transaction().await.map_err(|_|"transaction unavailable".to_owned())?;
            let locked:bool=tx.query_one("SELECT pg_try_advisory_xact_lock(723,1)",&[]).await.map_err(|_|"lock unavailable".to_owned())?.get(0);
            if !locked { return Ok(()); }
            let exists=tx.query_opt("SELECT 1 FROM report_deliveries WHERE branch=$1 AND day=$2::text::date AND recipient=$3",&[&b,&day,recipient]).await.map_err(|_|"delivery lookup failed".to_owned())?.is_some();
            if exists { continue; }
            let production=report["production"].as_array().map(|a|a.iter().filter_map(|p|p["input_kg"].as_i64()).sum::<i64>()).unwrap_or(0);
            let summary=narrative(&report);
            let body=format!("Branch {b} · {day}\nGate received: {} kg\nDispatched: {} kg\nProduction input: {production} kg\nAttendance entries: {}\nRoutes completed: {}\nMaintenance completed: {}\n\n{summary}",
                report["gate_received_kg"],report["dispatched_kg"],report["attendance_entries"],report["routes_completed"],report["maintenance_completed"]);
            let sender=from.clone(); let target=recipient.to_string();
            tokio::task::spawn_blocking(move||send_mail(sender,target,"Greenpack daily report",body)).await.map_err(|_|"mail worker failed".to_owned())??;
            tx.execute("INSERT INTO report_deliveries(branch,day,recipient) VALUES($1,$2::text::date,$3)",&[&b,&day,recipient]).await.map_err(|_|"delivery receipt failed".to_owned())?;
            tx.commit().await.map_err(|_|"delivery commit failed".to_owned())?;
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn email_addresses() {
        assert!(address("reports@example.com"));
        assert!(!address("a@example.com\nBcc: victim@example.com"));
        assert!(!address("a@@example.com"));
    }
}
