use super::*;
use deadpool_postgres::Transaction;
use telemetry::{decimal, point};
pub fn permitted(role: &str, action: &str) -> bool {
    match action {
        "pair" | "revoke" => matches!(role, "Administrator" | "Manager"),
        "driver" | "assign" | "fuel" | "service" | "work" | "route" | "progress" => {
            matches!(role, "Administrator" | "Manager" | "Dispatcher")
        }
        _ => false,
    }
}
fn day(v: &Value, key: &str) -> Result<String> {
    let s = field(v, key)?;
    chrono::NaiveDate::parse_from_str(&s, "%Y-%m-%d").map_err(|_| bad("Invalid date"))?;
    Ok(s)
}
pub async fn lock(tx: &Transaction<'_>, b: i32, plate: &str) -> Result<()> {
    tx.query_opt(
        "SELECT plate FROM fleet WHERE branch=$1 AND plate=$2 FOR UPDATE",
        &[&b, &plate],
    )
    .await?
    .ok_or(bad("Unknown branch vehicle"))?;
    Ok(())
}
async fn idle(tx: &Transaction<'_>, b: i32, plate: &str) -> Result<()> {
    if tx.query_opt("SELECT 1 FROM loads WHERE branch=$1 AND plate=$2 AND stage<4 UNION ALL SELECT 1 FROM routes WHERE branch=$1 AND plate=$2 AND status='Driving' LIMIT 1",&[&b,&plate]).await?.is_some(){return Err(bad("Finish the active booking or route first"))}
    Ok(())
}
pub async fn ready(tx: &Transaction<'_>, b: i32, plate: &str, booking: bool) -> Result<String> {
    lock(tx, b, plate).await?;
    let row=tx.query_opt("SELECT d.name FROM fleet f JOIN drivers d ON d.branch=f.branch AND d.id=f.driver_id WHERE f.branch=$1 AND f.plate=$2 AND d.active AND (d.expiry IS NULL OR d.expiry >= $3::text::date) AND NOT EXISTS(SELECT 1 FROM service WHERE branch=$1 AND plate=$2 AND status='In service') AND (NOT $4 OR NOT EXISTS(SELECT 1 FROM routes WHERE branch=$1 AND plate=$2 AND status='Driving'))",&[&b,&plate,&Local::now().format("%Y-%m-%d").to_string(),&booking]).await?.ok_or(bad("Vehicle unavailable. Check driver, licence, route and maintenance."))?;
    Ok(row.get(0))
}
async fn driver(tx: &Transaction<'_>, b: i32, v: &Value) -> Result<String> {
    let name = field(v, "name")?;
    let phone = field(v, "phone")?;
    let licence = field(v, "licence")?.to_uppercase();
    let expiry = day(v, "expiry")?;
    let active = v["active"] == true;
    if v["id"].is_number() {
        let id = number(&v["id"])?;
        if let Some(t) = tx
            .query_opt(
                "SELECT plate FROM fleet WHERE branch=$1 AND driver_id=$2 FOR UPDATE",
                &[&b, &id],
            )
            .await?
        {
            let plate: String = t.get(0);
            idle(tx, b, &plate).await?;
            tx.execute(
                "UPDATE fleet SET driver=$3 WHERE branch=$1 AND plate=$2",
                &[&b, &plate, &name],
            )
            .await?;
        }
        if tx.execute("UPDATE drivers SET name=$3,phone=$4,licence=$5,expiry=$6::text::date,active=$7 WHERE branch=$1 AND id=$2",&[&b,&id,&name,&phone,&licence,&expiry,&active]).await?!=1{return Err(bad("Unknown driver"))}
    } else {
        tx.execute("INSERT INTO drivers(branch,name,phone,licence,expiry,active) VALUES($1,$2,$3,$4,$5::text::date,$6)",&[&b,&name,&phone,&licence,&expiry,&active]).await?;
    }
    Ok(format!("Saved driver · {name}"))
}
pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<()> {
    let action = field(v, "action")?;
    let msg = match action.as_str() {
        "pair" | "revoke" => telemetry::pair(tx, b, v).await?,
        "driver" => driver(tx, b, v).await?,
        _ => {
            let plate = field(v, "plate")?;
            lock(tx, b, &plate).await?;
            match action.as_str() {
                "assign" => {
                    idle(tx, b, &plate).await?;
                    let id = if v["driver_id"].is_null() {
                        None
                    } else {
                        Some(number(&v["driver_id"])?)
                    };
                    let name = if id.is_some() {
                        tx.query_opt("SELECT name FROM drivers WHERE branch=$1 AND id=$2 AND active FOR UPDATE",&[&b,&id]).await?.ok_or(bad("Select an active driver"))?.get::<_,String>(0)
                    } else {
                        "Unassigned".to_string()
                    };
                    tx.execute(
                        "UPDATE fleet SET driver_id=$3,driver=$4 WHERE branch=$1 AND plate=$2",
                        &[&b, &plate, &id, &name],
                    )
                    .await?;
                    format!("{plate} · Driver · {name}")
                }
                "fuel" => {
                    let date = day(v, "day")?;
                    let km = number(&v["km"])?;
                    let litres = decimal(v, "litres", 0.01, 10000.)?;
                    let cost = decimal(v, "cost", 0.01, 100000000.)?;
                    let station = field(v, "station")?;
                    if date > Local::now().format("%Y-%m-%d").to_string() {
                        return Err(bad("Fuel date is in the future"));
                    }
                    if tx.query_opt("SELECT 1 FROM fuel WHERE branch=$1 AND plate=$2 AND (km>=$3 OR day>$4::text::date)",&[&b,&plate,&km,&date]).await?.is_some(){return Err(bad("Use a later odometer reading and a non-decreasing date"))}
                    tx.execute("INSERT INTO fuel(branch,plate,day,km,litres,cost,station) VALUES($1,$2,$3::text::date,$4,$5::float8,$6::float8,$7)",&[&b,&plate,&date,&km,&litres,&cost,&station]).await?;
                    format!("{plate} · Fuel · {litres} L at {km} km")
                }
                "service" => {
                    let due = day(v, "due")?;
                    let job = field(v, "job")?;
                    tx.execute(
                        "INSERT INTO service(branch,plate,due,job) VALUES($1,$2,$3::text::date,$4)",
                        &[&b, &plate, &due, &job],
                    )
                    .await?;
                    format!("{plate} · Scheduled {job} · {due}")
                }
                "work" => {
                    let id = number(&v["id"])?;
                    let status = field(v, "status")?;
                    let (old, cost, notes) = match status.as_str() {
                        "In service" => {
                            idle(tx, b, &plate).await?;
                            ("Planned", None, None)
                        }
                        "Completed" => (
                            "In service",
                            Some(decimal(v, "cost", 0., 100000000.)?),
                            Some(field(v, "notes")?),
                        ),
                        "Cancelled" => ("Planned", None, None),
                        _ => return Err(bad("Invalid service status")),
                    };
                    let today = Local::now().format("%Y-%m-%d").to_string();
                    if tx.execute("UPDATE service SET status=$4,cost=$5::float8,notes=$6,finished=CASE WHEN $4='Completed' THEN $8::text::date END WHERE branch=$1 AND plate=$2 AND id=$3 AND status=$7",&[&b,&plate,&id,&status,&cost,&notes,&old,&today]).await?!=1{return Err(bad("Work order unavailable"))}
                    format!("{plate} · Work order #{id} · {status}")
                }
                "route" => {
                    let date = day(v, "day")?;
                    let name = field(v, "name")?;
                    let stops = v["stops"]
                        .as_array()
                        .filter(|s| (2..=25).contains(&s.len()))
                        .ok_or(bad("Plan 2 to 25 stops"))?;
                    let mut clean = vec![];
                    for s in stops {
                        let (lat, lon) = point(s)?;
                        clean.push(json!({"name":field(s,"name")?,"lat":lat,"lon":lon}));
                    }
                    let load = if v["load_id"].is_number() {
                        Some(number(&v["load_id"])?)
                    } else {
                        None
                    };
                    if let Some(id) = load {
                        tx.query_opt("SELECT 1 FROM loads WHERE branch=$1 AND plate=$2 AND id=$3 AND stage<2",&[&b,&plate,&id]).await?.ok_or(bad("Pickup not available for this vehicle"))?;
                    }
                    tx.execute("INSERT INTO routes(branch,plate,day,name,stops,load_id) VALUES($1,$2,$3::text::date,$4,$5,$6)",&[&b,&plate,&date,&name,&json!(clean),&load]).await?;
                    format!("{plate} · Planned {name} · {date}")
                }
                "progress" => {
                    let id = number(&v["id"])?;
                    let r=tx.query_opt("SELECT status,progress,jsonb_array_length(stops),load_id,driver_name FROM routes WHERE branch=$1 AND plate=$2 AND id=$3 FOR UPDATE",&[&b,&plate,&id]).await?.ok_or(bad("Unknown route"))?;
                    let (status, mut n, len, load, mut driver): (
                        String,
                        i32,
                        i32,
                        Option<i32>,
                        Option<String>,
                    ) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
                    if v["status"] != status || v["progress"] != n {
                        return Err(bad("Route changed. Refresh first."));
                    }
                    let next = match status.as_str() {
                        "Planned" | "Driving" if v["cancel"] == true => "Cancelled",
                        "Planned" => {
                            driver = Some(ready(tx, b, &plate, true).await?);
                            let busy=tx.query_opt("SELECT id,stage FROM loads WHERE branch=$1 AND plate=$2 AND stage<4 FOR UPDATE",&[&b,&plate]).await?;
                            if busy.as_ref().map(|r| r.get::<_, i32>(0)) != load
                                || busy.is_some_and(|r| r.get::<_, i32>(1) > 1)
                            {
                                return Err(bad("Route must match the active pickup"));
                            }
                            "Driving"
                        }
                        "Driving" => {
                            n += 1;
                            if n == len { "Completed" } else { "Driving" }
                        }
                        _ => return Err(bad("Route closed")),
                    };
                    tx.execute("UPDATE routes SET status=$4,progress=$5,driver_name=$6 WHERE branch=$1 AND plate=$2 AND id=$3",&[&b,&plate,&id,&next,&n,&driver]).await?;
                    format!("{plate} · Route #{id} · {next} · {n}/{len}")
                }
                _ => return Err(denied()),
            }
        }
    };
    store::event(tx, uid, b, &msg).await
}
pub async fn snapshot(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    let edit = permitted(role, "route");
    let finance = edit || role == "Finance";
    let scale = edit || role == "Weighbridge";
    let mut data = json!({"devices":telemetry::devices(tx,b,edit,scale).await?,"manage":permitted(role,"pair")});
    for (key, visible) in [
        ("drivers", edit),
        ("routes", edit),
        ("fuel", finance),
        ("service", finance),
    ] {
        if visible {
            data[key]=tx.query_one(&format!("SELECT coalesce(jsonb_agg(t ORDER BY id DESC),'[]') FROM {key} t WHERE branch=$1"),&[&b]).await?.get(0);
        }
    }
    Ok(data)
}
