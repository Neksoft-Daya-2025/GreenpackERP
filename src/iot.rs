use super::*;
use chrono::Utc;
use deadpool_postgres::Transaction;
fn weigh_role(role: &str) -> bool {
    auth::allowed(role, "advance", Some(2))
}
pub async fn read(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    let bins = fleet::permitted(role, "route");
    let scales = weigh_role(role);
    if !bins && !scales {
        return Err(denied());
    }
    Ok(tx
        .query_one(include_str!("iot.sql"), &[&b, &bins, &scales])
        .await?
        .get(0))
}

// Serialize sensor updates and operator actions on the bin, including threshold changes.
async fn evaluate(tx: &Transaction<'_>, id: i32) -> Result<()> {
    tx.execute(
        "WITH latest AS (SELECT * FROM bin_samples WHERE bin=$1 ORDER BY measured DESC LIMIT 1)
 UPDATE bin_alerts a SET peak=greatest(a.peak,p.fill),
 closed=CASE WHEN p.fill<=s.threshold-10 THEN now() END,
 reason=CASE WHEN p.fill<=s.threshold-10 THEN 'Below reset level' END
 FROM latest p JOIN smart_bins s ON s.id=p.bin
 WHERE a.bin=$1 AND a.closed IS NULL",
        &[&id],
    )
    .await?;
    tx.execute(
        "INSERT INTO bin_alerts(branch,bin,opened,peak)
 SELECT s.branch,s.id,now(),p.fill FROM smart_bins s JOIN LATERAL
 (SELECT fill,measured FROM bin_samples WHERE bin=s.id ORDER BY measured DESC LIMIT 1)p ON true
 WHERE s.id=$1 AND p.fill>=s.threshold AND p.measured>=now()-make_interval(mins=>s.timeout_minutes)
 ON CONFLICT DO NOTHING",
        &[&id],
    )
    .await?;
    Ok(())
}
pub async fn sample(tx: &Transaction<'_>, hash: &[u8], v: &Value) -> Result<()> {
    let id: i32 = tx
        .query_opt(
            "SELECT id FROM smart_bins WHERE secret=$1 AND enabled FOR UPDATE",
            &[&hash],
        )
        .await?
        .ok_or(denied())?
        .get(0);
    let ts = chrono::DateTime::parse_from_rfc3339(&field(v, "measured")?)
        .map_err(|_| bad("Use an ISO timestamp with timezone"))?;
    if !(-5..=300).contains(&Utc::now().signed_duration_since(ts).num_seconds()) {
        return Err(bad("Reading outside time window"));
    }
    let fill = telemetry::decimal(v, "fill", 0., 100.)?;
    let battery = if v["battery"].is_null() {
        None
    } else {
        Some(telemetry::decimal(v, "battery", 0., 100.)?)
    };
    if tx.execute("INSERT INTO bin_samples(bin,measured,fill,battery) SELECT $1,$2::text::timestamptz,$3::float8,$4::float8 WHERE NOT EXISTS(SELECT FROM bin_samples WHERE bin=$1 AND measured>=$2::text::timestamptz)",&[&id,&ts.to_rfc3339(),&fill,&battery]).await?!=1{return Err(Error(StatusCode::CONFLICT,"Duplicate or older sample".into()))}
    evaluate(tx, id).await
}
pub async fn apply(
    tx: &Transaction<'_>,
    b: i32,
    uid: i32,
    role: &str,
    digest: &[u8],
    v: &Value,
) -> Result<()> {
    let action = field(v, "action")?;
    let id = || number(&v["id"]);
    let permission = fleet::permitted(role, "pair");
    let msg = match action.as_str() {
        "iot_pair" | "iot_config" if permission => {
            let timeout = number(&v["timeout"])?;
            let threshold = number(&v["threshold"])?;
            if !(20..=100).contains(&threshold) || timeout > 10080 {
                return Err(bad("Check threshold and offline timeout"));
            }
            if action == "iot_pair" {
                let name = field(v, "name")?;
                let secret = telemetry::secret(&field(v, "key")?)?;
                let litres = number(&v["litres"])?;
                if litres > 1000000 {
                    return Err(bad("Check bin capacity"));
                }
                tx.execute("INSERT INTO smart_bins(branch,name,customer,site,material,litres,threshold,timeout_minutes,secret) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",&[&b,&name,&field(v,"customer")?,&field(v,"site")?,&field(v,"material")?,&litres,&threshold,&timeout,&secret]).await?;
                format!("Paired bin · {name}")
            } else {
                let id = id()?;
                if tx.execute("UPDATE smart_bins SET threshold=$3,timeout_minutes=$4 WHERE branch=$1 AND id=$2 AND enabled",&[&b,&id,&threshold,&timeout]).await?==0{return Err(denied())}
                evaluate(tx, id).await?;
                format!("Updated bin #{id} · {threshold}% · {timeout} min")
            }
        }
        "iot_retire" if permission => {
            let id = id()?;
            if tx
                .execute(
                    "UPDATE smart_bins SET enabled=false WHERE branch=$1 AND id=$2 AND enabled",
                    &[&b, &id],
                )
                .await?
                == 0
            {
                return Err(denied());
            }
            tx.execute("UPDATE bin_alerts SET closed=now(),reason='Sensor retired' WHERE bin=$1 AND closed IS NULL",&[&id]).await?;
            format!("Retired bin #{id}")
        }
        "iot_ack" | "iot_book" if fleet::permitted(role, "route") => {
            let id = id()?;
            let alert = number(&v["alert"])?;
            let r=tx.query_opt("SELECT s.customer,s.site,a.load_id,a.acknowledged IS NOT NULL,
 EXISTS(SELECT FROM bin_samples WHERE bin=s.id AND measured>=now()-make_interval(mins=>s.timeout_minutes))
 FROM smart_bins s JOIN bin_alerts a ON a.bin=s.id WHERE s.branch=$1 AND s.id=$2 AND s.enabled AND a.id=$3 AND a.closed IS NULL FOR UPDATE OF s,a",&[&b,&id,&alert]).await?.ok_or(bad("Alert changed. Refresh first."))?;
            if r.get::<_, Option<i32>>(2).is_some() || action == "iot_ack" && r.get::<_, bool>(3) {
                return Err(bad("Alert already handled"));
            }
            let mut booking = None;
            if action == "iot_book" {
                if !r.get::<_, bool>(4) {
                    return Err(bad("Get a fresh bin reading before booking"));
                }
                let time = field(v, "time")?;
                NaiveDateTime::parse_from_str(&time, "%Y-%m-%dT%H:%M")
                    .map_err(|_| bad("Check booking time"))?;
                if !tx.query_one("SELECT $1::text::timestamp >= (now() AT TIME ZONE 'Europe/Bucharest')-interval '1 minute'",&[&time]).await?.get::<_,bool>(0){
                    return Err(bad("Choose a future pickup time"));
                }
                store::operate(tx,b,uid,json!({"action":"book","plate":v["plate"],"time":time,"rate":v["rate"],"customer":r.get::<_,String>(0),"site":r.get::<_,String>(1)})).await?;
                booking = Some(
                    tx.query_one("SELECT currval('loads_id_seq')::int", &[])
                        .await?
                        .get::<_, i32>(0),
                );
            }
            tx.execute("UPDATE bin_alerts SET acknowledged=coalesce(acknowledged,now()),actor=coalesce(actor,$2),load_id=$3 WHERE id=$1",&[&alert,&uid,&booking]).await?;
            format!(
                "Bin #{id} · alert #{alert} · {}",
                booking.map_or("acknowledged".into(), |l| format!("booked GP-{l}"))
            )
        }
        "iot_arm" | "iot_cancel" if weigh_role(role) => {
            let device = id()?;
            tx.query_opt("SELECT FROM devices WHERE branch=$1 AND id=$2 AND enabled AND plate IS NULL FOR UPDATE",&[&b,&device]).await?.ok_or(denied())?;
            let load = number(&v["load"])?;
            if action == "iot_cancel" {
                if tx.execute("DELETE FROM scale_arms WHERE device=$1 AND load_id=$2 AND armed=$3::text::timestamptz-interval '2 minutes'",&[&device,&load,&field(v,"expires")?]).await?!=1{return Err(bad("Scale selection changed"))}
                format!("Cancelled automatic capture · scale #{device} · GP-{load}")
            } else {
                let stage = number(&v["stage"])?;
                if !matches!(stage, 2 | 3) {
                    return Err(bad("Select gross or tare"));
                }
                tx.query_opt(
                    "SELECT FROM loads WHERE branch=$1 AND id=$2 AND stage=$3 FOR UPDATE",
                    &[&b, &load, &stage],
                )
                .await?
                .ok_or(bad("Load changed. Refresh first."))?;
                tx.execute("DELETE FROM scale_arms WHERE armed<=now()-interval '2 minutes' AND (device=$1 OR load_id=$2)",&[&device,&load]).await?;
                tx.execute(
                    "INSERT INTO scale_arms(device,load_id,stage,operator) VALUES($1,$2,$3,$4)",
                    &[&device, &load, &stage, &digest],
                )
                .await?;
                format!(
                    "Armed scale #{device} · GP-{load} · {}",
                    if stage == 2 { "gross" } else { "tare" }
                )
            }
        }
        _ => return Err(denied()),
    };
    store::event(tx, uid, b, &msg).await
}
pub async fn zero(tx: &Transaction<'_>, device: i32, measured: &str) -> Result<()> {
    tx.execute("UPDATE scale_arms SET zeroed=$2::text::timestamptz WHERE device=$1 AND $2::text::timestamptz>=armed AND $2::text::timestamptz>coalesce(zeroed,armed) AND armed>clock_timestamp()-interval '2 minutes'",&[&device,&measured]).await?;
    Ok(())
}
pub async fn weigh(
    tx: &Transaction<'_>,
    device: i32,
    reading: i32,
    time: &str,
    kg: i32,
) -> Result<()> {
    let Some(row)=tx.query_opt("SELECT d.branch,a.load_id,a.stage,s.uid,l.gross,l.stage FROM scale_arms a
 JOIN devices d ON d.id=a.device JOIN loads l ON l.id=a.load_id AND l.branch=d.branch
 JOIN sessions s ON s.digest=a.operator JOIN users u ON u.id=s.uid
 WHERE a.device=$1 AND a.armed>clock_timestamp()-interval '2 minutes' AND a.zeroed<$2::text::timestamptz AND $2::text::timestamptz<=a.armed+interval '2 minutes'
 AND s.expires>clock_timestamp() AND u.enabled AND (u.admin OR EXISTS(SELECT FROM memberships WHERE uid=u.id AND branch=d.branch AND role IN ('Manager','Weighbridge')))
 FOR UPDATE OF a,l FOR SHARE OF u",&[&device,&time]).await? else{return Ok(())};
    let (b, id, stage, uid, gross, current): (i32, i32, i32, i32, i32, i32) = (
        row.get(0),
        row.get(1),
        row.get(2),
        row.get(3),
        row.get(4),
        row.get(5),
    );
    tx.execute("DELETE FROM scale_arms WHERE device=$1", &[&device])
        .await?;
    if current != stage || stage == 3 && kg >= gross {
        return store::event(
            tx,
            uid,
            b,
            &format!("Automatic weight skipped · GP-{id} · check stage and tare"),
        )
        .await;
    }
    store::operate(
        tx,
        b,
        uid,
        json!({"action":"advance","stage":stage,"id":id,"reading":reading}),
    )
    .await?;
    store::event(
        tx,
        uid,
        b,
        &format!("Automatic capture · GP-{id} · scale #{device} · {kg} kg"),
    )
    .await
}
