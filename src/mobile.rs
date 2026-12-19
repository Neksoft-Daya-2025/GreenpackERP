use super::*;
use base64ct::{Base64, Encoding};
use chrono::Utc;
use deadpool_postgres::Transaction;
use sha2::{Digest, Sha256};

pub async fn summary(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    if !fleet::permitted(role, "route") {
        return Ok(Value::Null);
    }
    Ok(tx.query_one("SELECT jsonb_build_object(
 'devices',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'label',label,'paired',paired,'expires',expires,'seen',last_sync) ORDER BY id DESC) FROM field_devices WHERE branch=$1 AND digest IS NOT NULL AND expires>now()),'[]'),
 'jobs',coalesce((SELECT jsonb_agg(x) FROM (
 SELECT j.id,j.load_id,j.device,d.label,l.customer,l.plate,j.completed,j.captured,p.point
 FROM field_jobs j JOIN field_devices d ON d.id=j.device JOIN loads l ON l.id=j.load_id
 LEFT JOIN LATERAL (SELECT to_jsonb(f) point FROM field_points f WHERE job=j.id ORDER BY captured DESC LIMIT 1)p ON true
 WHERE j.branch=$1 AND NOT cancelled ORDER BY completed DESC NULLS FIRST,j.id DESC LIMIT 500)x),'[]'))",&[&b]).await?.get(0))
}
fn hash(s: &str) -> Vec<u8> {
    Sha256::digest(s.as_bytes()).to_vec()
}
pub async fn staff(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<Value> {
    if !fleet::permitted(role, "route") {
        return Err(denied());
    }
    let action = field(v, "action")?;
    let mut result = json!({});
    let msg = match action.as_str() {
        "field_pair" | "field_revoke" => {
            if !fleet::permitted(role, "pair") {
                return Err(denied());
            }
            if action == "field_pair" {
                let label = field(v, "label")?;
                let kind = field(v, "kind")?;
                if !matches!(kind.as_str(), "Driver" | "Field staff") {
                    return Err(bad("Choose a role"));
                }
                let code = format!("{:020x}", rand::random::<u128>() >> 48);
                let id:i32=tx.query_one("INSERT INTO field_devices(branch,label,kind,digest,expires) VALUES($1,$2,$3,$4,now()+interval '15 minutes') RETURNING id",&[&b,&label,&kind,&hash(&code)]).await?.get(0);
                result = json!({"id":id,"code":code});
                format!("Issued mobile pairing code for device {id}")
            } else {
                let id = number(&v["id"])?;
                if tx.execute("UPDATE field_devices SET digest=NULL,expires=now() WHERE branch=$1 AND id=$2 AND digest IS NOT NULL",&[&b,&id]).await?==0{return Err(denied())}
                tx.execute(
                    "UPDATE field_jobs SET cancelled=true WHERE device=$1 AND completed IS NULL",
                    &[&id],
                )
                .await?;
                format!("Revoked mobile device {id}")
            }
        }
        "field_assign" => {
            let id = number(&v["id"])?;
            let device = number(&v["device"])?;
            tx.query_opt("SELECT FROM field_devices WHERE branch=$1 AND id=$2 AND paired AND digest IS NOT NULL AND expires>now() FOR UPDATE",&[&b,&device]).await?.ok_or(bad("Pair the device first"))?;
            tx.query_opt(
                "SELECT FROM loads WHERE branch=$1 AND id=$2 AND stage<=1 FOR UPDATE",
                &[&b, &id],
            )
            .await?
            .ok_or(bad("Pickup no longer open"))?;
            if tx.execute("INSERT INTO field_jobs(branch,device,load_id,dispatcher) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",&[&b,&device,&id,&uid]).await?==0{return Err(bad("Release existing assignment first"))}
            format!("Assigned GP-{id} to mobile device {device}")
        }
        "field_release" => {
            let id = number(&v["id"])?;
            if tx.execute("UPDATE field_jobs SET cancelled=true WHERE branch=$1 AND id=$2 AND completed IS NULL AND NOT cancelled",&[&b,&id]).await?==0{return Err(bad("Assignment no longer open"))}
            format!("Released mobile assignment {id}")
        }
        "field_trace" => {
            let id = number(&v["id"])?;
            result=tx.query_opt("SELECT coalesce((SELECT jsonb_agg(p ORDER BY measured) FROM (SELECT lat,lon,captured AS measured FROM field_points WHERE job=j.id ORDER BY captured DESC LIMIT 1500)p),'[]') FROM field_jobs j WHERE j.branch=$1 AND j.id=$2",&[&b,&id]).await?.ok_or(denied())?.get(0);
            format!("Viewed GPS history for assignment {id}")
        }
        "field_proof" => {
            let id = number(&v["id"])?;
            let row=tx.query_opt("SELECT jsonb_build_object('signer',signer,'captured',captured,'received',completed,'strokes',strokes,'load',load_id,'label',label),photo FROM field_jobs j JOIN field_devices d ON j.device=d.id WHERE j.branch=$1 AND j.id=$2 AND completed IS NOT NULL",&[&b,&id]).await?.ok_or(denied())?;
            result = row.get(0);
            result["photo"] = json!(Base64::encode_string(row.get(1)));
            format!("Viewed collection proof {id}")
        }
        _ => return Err(denied()),
    };
    store::event(tx, uid, b, &msg).await?;
    Ok(result)
}
fn validate(strokes: &Value) -> Result<()> {
    let err = || bad("Draw a signature");
    let mut total = 0;
    let mut distance = 0.;
    for line in strokes.as_array().ok_or_else(err)? {
        let mut last: Option<(f64, f64)> = None;
        for p in line.as_array().ok_or_else(err)? {
            total += 1;
            let coord = |i: usize| {
                p[i].as_f64()
                    .filter(|x| (0.0..=1.).contains(x))
                    .ok_or_else(err)
            };
            let (x, y) = (coord(0)?, coord(1)?);
            if let Some((a, b)) = last {
                distance += (x - a).hypot(y - b)
            }
            last = Some((x, y));
        }
    }
    if !(3..=4096).contains(&total) || distance < 0.1 || strokes.to_string().len() > 140000 {
        return Err(err());
    }
    Ok(())
}
fn photo(raw: String) -> Result<Vec<u8>> {
    let err = || bad("Use a valid JPEG up to 1280 pixels");
    if raw.len() > 1400000 {
        return Err(err());
    }
    let bytes = Base64::decode_vec(&raw).map_err(|_| err())?;
    let mut decoder = jpeg_decoder::Decoder::new(&bytes[..]);
    decoder.set_max_decoding_buffer_size(8_000_000);
    decoder.read_info().map_err(|_| err())?;
    let info = decoder.info().ok_or_else(err)?;
    if !(32..=1280).contains(&info.width) || !(32..=1280).contains(&info.height) {
        return Err(err());
    }
    decoder.decode().map_err(|_| err())?;
    Ok(bytes)
}
pub async fn sync(State(pool): State<Pool>, Json(v): Json<Value>) -> Result<Json<Value>> {
    let mut db = pool.get().await?;
    let tx = db.transaction().await?;
    let token = field(&v, "token")?;
    if token.len() != 64 || !token.bytes().all(|x| x.is_ascii_hexdigit()) {
        return Err(denied());
    }
    if let Some(code) = v["code"].as_str() {
        if code.len() != 20 {
            return Err(bad("Check the pairing code"));
        }
        tx.execute("UPDATE field_devices SET digest=$1,paired=true,expires=now()+interval '90 days' WHERE digest=$2 AND NOT paired AND expires>now()",&[&hash(&token),&hash(code)]).await?;
    }
    let r=tx.query_opt("SELECT d.id,branch,label,kind,b.name FROM field_devices d JOIN branches b ON b.id=d.branch WHERE paired AND digest=$1 AND expires>now() FOR UPDATE OF d",&[&hash(&token)]).await?.ok_or(Error(StatusCode::UNAUTHORIZED,"Invalid code or expired device".into()))?;
    let (device, b): (i32, i32) = (r.get(0), r.get(1));
    if let Some(e) = v.get("event") {
        let nonce = field(e, "nonce")?;
        let fingerprint = hash(&e.to_string());
        if let Some(old) = tx
            .query_opt(
                "SELECT fingerprint FROM field_receipts WHERE device=$1 AND nonce=$2",
                &[&device, &nonce],
            )
            .await?
        {
            if old.get::<_, Vec<u8>>(0) != fingerprint {
                return Err(bad("Conflicting receipt"));
            }
        } else {
            let job = number(&e["job"])?;
            let at = field(e, "at")?
                .parse::<chrono::DateTime<Utc>>()
                .map_err(|_| bad("Check phone clock"))?;
            if at > Utc::now() + Duration::minutes(5) {
                return Err(bad("Check phone clock"));
            }
            let at = at.to_rfc3339();
            let row=tx.query_opt("SELECT load_id FROM field_jobs WHERE id=$1 AND device=$2 AND NOT cancelled AND completed IS NULL AND assigned<=$3::text::timestamptz+interval '5 minutes' FOR UPDATE",&[&job,&device,&at]).await?.ok_or(bad("Assignment closed or clock incorrect. Contact dispatch."))?;
            let load: i32 = row.get(0);
            match field(e, "type")?.as_str() {
                "gps" => {
                    let n = |key: &str, min: f64, max: f64| {
                        e[key]
                            .as_f64()
                            .filter(|x| (min..=max).contains(x))
                            .ok_or(bad("Invalid GPS"))
                    };
                    tx.execute("INSERT INTO field_points VALUES($1,$2::text::timestamptz,$3,$4,$5) ON CONFLICT DO NOTHING",&[&job,&at,&n("lat",-90.,90.)?,&n("lon",-180.,180.)?,&n("accuracy",0.,100000.)?]).await?;
                }
                "collect" => {
                    let signer = field(e, "signer")?;
                    validate(&e["strokes"])?;
                    let raw = e["photo"].as_str().ok_or(bad("Attach a photo"))?.to_owned();
                    let image = tokio::task::spawn_blocking(move || photo(raw))
                        .await
                        .map_err(|_| bad("Photo error"))??;
                    tx.query_one("SELECT pg_advisory_xact_lock(708,$1)", &[&b])
                        .await?;
                    let stage: i32 = tx
                        .query_one(
                            "SELECT stage FROM loads WHERE id=$1 AND branch=$2 FOR UPDATE",
                            &[&load, &b],
                        )
                        .await?
                        .get(0);
                    if stage == 0 {
                        environment::check_pickup(&tx, b, load).await?;
                        tx.execute(
                            "UPDATE loads SET stage=1 WHERE id=$1 AND branch=$2 AND stage=0",
                            &[&load, &b],
                        )
                        .await?;
                    }
                    tx.execute("UPDATE field_jobs SET completed=now(),captured=$2::text::timestamptz,signer=$3,strokes=$4,photo=$5 WHERE id=$1",&[&job,&at,&signer,&e["strokes"],&image]).await?;
                    let desc = format!(
                        "GP-{load} · signed pickup from device {device} · assignment {job}"
                    );
                    tx.execute("INSERT INTO events(branch,time,description) VALUES($1,$2::text::timestamp,$3)",&[&b,&now(),&desc]).await?;
                }
                _ => return Err(denied()),
            }
            tx.execute(
                "INSERT INTO field_receipts VALUES($1,$2,$3)",
                &[&device, &nonce, &fingerprint],
            )
            .await?;
        }
    }
    tx.execute(
        "UPDATE field_devices SET last_sync=now() WHERE id=$1",
        &[&device],
    )
    .await?;
    let jobs:Value=tx.query_one("SELECT coalesce(jsonb_agg(x ORDER BY time),'[]') FROM (SELECT j.id,j.load_id,l.site,l.customer,l.time,l.plate FROM field_jobs j JOIN loads l ON l.id=j.load_id WHERE device=$1 AND NOT cancelled AND completed IS NULL)x",&[&device]).await?.get(0);
    tx.commit().await?;
    Ok(Json(
        json!({"label":r.get::<_,String>(2),"kind":r.get::<_,String>(3),"branch":r.get::<_,String>(4),"jobs":jobs}),
    ))
}
