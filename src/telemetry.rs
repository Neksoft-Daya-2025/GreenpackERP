use super::*;
use deadpool_postgres::Transaction;
use sha2::{Digest, Sha256};
pub fn secret(s: &str) -> Result<Vec<u8>> {
    if s.len() != 64 || !s.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(denied());
    }
    Ok(Sha256::digest(s.as_bytes()).to_vec())
}
pub fn decimal(v: &Value, k: &str, min: f64, max: f64) -> Result<f64> {
    v[k].as_f64()
        .filter(|x| *x >= min && *x <= max)
        .ok_or(bad("Numeric value out of range"))
}
pub fn point(v: &Value) -> Result<(f64, f64)> {
    Ok((
        decimal(v, "lat", -90., 90.)?,
        decimal(v, "lon", -180., 180.)?,
    ))
}
pub async fn pair(tx: &Transaction<'_>, b: i32, v: &Value) -> Result<String> {
    if v["action"] == "revoke" {
        let id = number(&v["id"])?;
        if tx
            .execute(
                "UPDATE devices SET enabled=false WHERE branch=$1 AND id=$2 AND enabled",
                &[&b, &id],
            )
            .await?
            != 1
        {
            return Err(bad("Device unavailable"));
        }
        tx.execute("DELETE FROM scale_arms WHERE device=$1", &[&id])
            .await?;
        return Ok(format!("Revoked device #{id}"));
    }
    let name = field(v, "name")?;
    let plate = if v["kind"] == "scale" {
        None
    } else if v["kind"] == "gps" {
        let plate = field(v, "plate")?;
        fleet::lock(tx, b, &plate).await?;
        Some(plate)
    } else {
        return Err(bad("Select GPS or weighbridge"));
    };
    let hash = secret(v["key"].as_str().unwrap_or_default())?;
    tx.execute(
        "INSERT INTO devices(branch,name,plate,secret) VALUES($1,$2,$3,$4)",
        &[&b, &name, &plate, &hash],
    )
    .await?;
    Ok(format!("Paired device · {name}"))
}
pub async fn ingest(
    State(pool): State<Pool>,
    headers: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Json<Value>> {
    let hash = secret(
        headers
            .get(header::AUTHORIZATION)
            .and_then(|s| s.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer "))
            .unwrap_or(""),
    )?;
    let mut db = pool.get().await?;
    let tx = db.transaction().await?;
    if v["kind"]=="production" {
        machine::ingest(&tx,&hash,&v).await?;
        tx.commit().await?;
        return Ok(Json(json!({"accepted":true})));
    }
    if v.get("fill").is_some() {
        iot::sample(&tx, &hash, &v).await?;
        tx.commit().await?;
        return Ok(Json(json!({"accepted":true})));
    }
    let r = tx
        .query_opt(
            "SELECT id,plate FROM devices WHERE enabled AND secret=$1 FOR UPDATE",
            &[&hash],
        )
        .await?
        .ok_or(denied())?;
    let device: i32 = r.get(0);
    let time = field(&v, "measured")?;
    let ts = chrono::DateTime::parse_from_rfc3339(&time)
        .map_err(|_| bad("Use an ISO timestamp with timezone"))?;
    let age = chrono::Utc::now().signed_duration_since(ts).num_seconds();
    let scale = r.get::<_, Option<String>>(1).is_none();
    if age < -5 || age > if scale { 30 } else { 3600 } {
        return Err(bad("Reading outside time window"));
    }
    let measured = ts.to_rfc3339();
    if scale {
        if v["stable"] != true {
            return Err(bad("Unstable reading"));
        }
        if v["automatic"] == true && v["kg"] == 0 {
            iot::zero(&tx, device, &measured).await?;
            tx.commit().await?;
            return Ok(Json(json!({"accepted":true})));
        }
        let kg = number(&v["kg"])?;
        if kg > 1_000_000 {
            return Err(bad("Weight out of range"));
        }
        let reading:i32=tx.query_one(
            "INSERT INTO readings(device,measured,kg) VALUES($1,$2::text::timestamptz,$3) RETURNING id",
            &[&device, &measured, &kg],
        )
        .await?.get(0);
        if v["automatic"] == true {
            iot::weigh(&tx, device, reading, &measured, kg).await?;
        }
    } else {
        let (lat, lon) = point(&v)?;
        let speed = decimal(&v, "speed", 0., 400.)?;
        tx.execute("INSERT INTO readings(device,measured,lat,lon,speed) VALUES($1,$2::text::timestamptz,$3,$4,$5)",&[&device,&measured,&lat,&lon,&speed]).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"accepted":true})))
}
pub async fn devices(tx: &Transaction<'_>, b: i32, gps: bool, scale: bool) -> Result<Value> {
    Ok(tx.query_one(r#"SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'plate',d.plate,'name',d.name,'points',p.points) ORDER BY d.id),'[]')
 FROM devices d CROSS JOIN LATERAL (
 SELECT coalesce(jsonb_agg(q ORDER BY measured DESC),'[]') points FROM
 (SELECT id,measured,lat,lon,speed,kg,used_by FROM readings WHERE device=d.id ORDER BY measured DESC LIMIT CASE WHEN d.plate IS NULL THEN 1 ELSE 100 END) q
 ) p WHERE d.branch=$1 AND enabled AND (($2 AND plate IS NOT NULL) OR ($3 AND plate IS NULL))"#,&[&b,&gps,&scale]).await?.get(0))
}
pub async fn capture(tx: &Transaction<'_>, b: i32, v: &mut Value) -> Result<String> {
    if v["reading"].is_null() || v["reading"] == "" {
        return Ok("Manual".into());
    }
    let id = number(&v["reading"])?;
    let load = number(&v["id"])?;
    let row=tx.query_opt("UPDATE readings r SET used_by=$3 FROM devices d WHERE r.device=d.id AND d.branch=$1 AND d.enabled AND d.plate IS NULL AND r.id=$2 AND r.used_by IS NULL AND r.measured>=now()-interval '60 seconds' AND NOT EXISTS(SELECT 1 FROM readings newer WHERE newer.device=d.id AND newer.measured>r.measured) RETURNING r.kg,d.name,r.measured::text",&[&b,&id,&load]).await?.ok_or(bad("Reading stale, replaced or already used. Refresh the scale."))?;
    let key = if v["stage"] == 2 { "gross" } else { "tare" };
    let kg: i32 = row.get(0);
    if v[key].is_number() && v[key] != kg {
        return Err(bad("Weight differs from scale"));
    }
    v[key] = json!(kg);
    Ok(format!(
        "{} · #{} · {}",
        row.get::<_, String>(1),
        id,
        row.get::<_, String>(2)
    ))
}
