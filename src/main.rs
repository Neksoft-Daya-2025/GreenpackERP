use axum::{
    Json, Router,
    extract::State,
    http::{StatusCode, header},
    routing::get,
};
use chrono::{Duration, Local, NaiveDateTime};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
mod costing;
mod daily;
mod notifications;
mod production;
mod supplies;
mod reconciliation;
mod operating;
mod machine;
mod stock_limits;
mod presence;
mod maintenance;
mod badges;
mod order_refs;
#[derive(Default, Serialize, Deserialize)]
struct Ledger {
    fleet: Vec<Vehicle>,
    loads: Vec<Load>,
    events: Vec<Value>,
}
#[derive(Serialize, Deserialize)]
struct Vehicle {
    plate: String,
    driver: String,
    capacity: u32,
}
#[derive(Default, Serialize, Deserialize)]
struct Load {
    id: usize,
    customer: String,
    site: String,
    plate: String,
    time: String,
    rate: u32,
    stage: usize,
    gross: u32,
    tare: u32,
    weights: [u32; 5],
    destination: String,
    reference: String,
    received: String,
}
const STEPS: [&str; 8] = [
    "Booked",
    "In transit",
    "At weighbridge",
    "Unloading",
    "Sorting",
    "In stock",
    "Dispatched",
    "Paid",
];
fn valid(ok: bool, msg: &str) -> Result<(), String> {
    if ok { Ok(()) } else { Err(msg.into()) }
}
fn now() -> String {
    Local::now().format("%Y-%m-%dT%H:%M").to_string()
}
impl Ledger {
    fn apply(&mut self, v: Value, at: String) -> Result<(), String> {
        let field = |k: &str| {
            v[k].as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 180)
                .map(String::from)
                .ok_or(format!("Enter a valid {k}"))
        };
        let num = |k: &str| {
            v[k].as_u64()
                .filter(|n| (1..=1_000_000).contains(n))
                .map(|n| n as u32)
                .ok_or(format!("Invalid {k}"))
        };
        let log = match field("action")?.as_str() {
            "vehicle" => {
                let plate = field("plate")?.to_uppercase().replace(' ', "");
                valid(
                    plate.len() >= 4
                        && plate.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'),
                    "Invalid registration",
                )?;
                valid(
                    !self.fleet.iter().any(|t| t.plate == plate),
                    "Vehicle already registered",
                )?;
                self.fleet.push(Vehicle {
                    plate: plate.clone(),
                    driver: field("driver")?,
                    capacity: num("capacity")?,
                });
                format!("Added vehicle · {plate}")
            }
            "book" => {
                let plate = field("plate")?;
                valid(
                    self.fleet.iter().any(|t| t.plate == plate),
                    "Select a registered vehicle",
                )?;
                valid(
                    !self.loads.iter().any(|l| l.plate == plate && l.stage < 4),
                    "Vehicle already assigned",
                )?;
                let time = field("time")?;
                valid(
                    NaiveDateTime::parse_from_str(&time, "%Y-%m-%dT%H:%M").is_ok(),
                    "Invalid pickup date",
                )?;
                let id = self.loads.len() + 1001;
                self.loads.push(Load {
                    id,
                    customer: field("customer")?,
                    site: field("site")?,
                    plate: plate.clone(),
                    time,
                    rate: num("rate")?,
                    ..Default::default()
                });
                format!("GP-{id} · Booked · {plate}")
            }
            "advance" => {
                let id = num("id")? as usize;
                let l = self
                    .loads
                    .iter_mut()
                    .find(|l| l.id == id)
                    .ok_or("Unknown load")?;
                valid(
                    v["stage"] == l.stage,
                    "Load changed. Refresh and try again.",
                )?;
                match l.stage {
                    0 | 1 => {}
                    2 => l.gross = num("gross")?,
                    3 => {
                        let t = num("tare")?;
                        valid(t < l.gross, "Tare must be below gross weight")?;
                        l.tare = t;
                        l.received = at.clone()
                    }
                    4 => {
                        let w: [u32; 5] = serde_json::from_value(v["weights"].clone())
                            .map_err(|_| "Enter whole kilograms")?;
                        valid(
                            w.iter().map(|n| *n as u64).sum::<u64>() == (l.gross - l.tare) as u64,
                            "Sorted weights must match net weight",
                        )?;
                        l.weights = w
                    }
                    5 => l.destination = field("destination")?,
                    6 => l.reference = field("reference")?,
                    _ => return Err("Already paid".into()),
                }
                l.stage += 1;
                format!("GP-{id} · {} · {}", STEPS[l.stage], l.plate)
            }
            _ => return Err("Unknown action".into()),
        };
        self.events.push(json!({"time":at,"description":log}));
        Ok(())
    }
    fn sample() -> Self {
        let mut s = Self::default();
        for (plate, driver) in DEMO_FLEET {
            s.apply(json!({"action":"vehicle","driver":driver,"capacity":10000,"plate":plate}),now()).unwrap();
        }
        for d in (0..30).rev() {
            let date = (Local::now() - Duration::days(d))
                .format("%Y-%m-%d")
                .to_string();
            let count = if d == 0 {
                12
            } else {
                [10, 8, 11, 7, 9, 6, 8][d as usize % 7]
            };
            for i in 0..count {
                let (customer, site) = [
                    ("Apex Industries", "Chitila"),
                    ("Metro Mall", "Militari"),
                    ("Orion Tech Park", "Pipera"),
                    ("Green Valley Society", "Berceni"),
                    ("Sunrise Foods", "Pantelimon"),
                    ("City Market", "Obor"),
                    ("Nova Packaging", "Otopeni"),
                ][(i + d as usize) % 7];
                let time = format!("{date}T{:02}:15", 7 + i);
                let plate = s.fleet[i].plate.clone();
                s.apply(json!({"action":"book","plate":plate,"customer":customer,"site":site,"time":time,"rate":1250}),time.clone()).unwrap();
                let stage = if d == 0 {
                    [7, 6, 5, 5, 4, 4, 3, 2, 1, 0, 1, 0][i]
                } else if d == 1 && i < 3 {
                    6
                } else {
                    7
                };
                let n = 3200 + ((i * 1321 + d as usize * 701) % 5000);
                let a = n * (32 + i % 9) / 100;
                let b = n * 27 / 100;
                let c = n * 16 / 100;
                let e = n * 9 / 100;
                for j in 0..stage {
                    s.apply(json!({"action":"advance","stage":j,"id":1000+s.loads.len(),"gross":n+4500,"tare":4500,"weights":[a,b,c,e,n-a-b-c-e],"destination":"Bucharest Recovery Centre","reference":"Demo receipt"}),time.clone()).unwrap();
                }
            }
        }
        s
    }
}
mod auth;
mod crm;
mod environment;
mod finance;
mod fleet;
mod hr;
mod processing;
mod reports;
mod secure;
mod store;
mod telemetry;
use axum::{
    extract::{Query, Request},
    http::HeaderMap,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
};
use deadpool_postgres::Pool;
#[derive(Debug)]
struct Error(StatusCode, String);
type Result<T, E = Error> = std::result::Result<T, E>;
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, self.1).into_response()
    }
}
impl From<tokio_postgres::Error> for Error {
    fn from(e: tokio_postgres::Error) -> Self {
        if e.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) {
            return Error(
                StatusCode::CONFLICT,
                "Duplicate record or assignment. Check existing entries.".into(),
            );
        }
        eprintln!("PostgreSQL request failed, code {:?}", e.code());
        Error(StatusCode::INTERNAL_SERVER_ERROR, "Database error".into())
    }
}
impl From<deadpool_postgres::PoolError> for Error {
    fn from(_: deadpool_postgres::PoolError) -> Self {
        Error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Database unavailable".into(),
        )
    }
}
fn bad(s: &str) -> Error {
    Error(StatusCode::BAD_REQUEST, s.into())
}
fn denied() -> Error {
    Error(StatusCode::FORBIDDEN, "Access denied".into())
}
fn number(v: &Value) -> Result<i32> {
    v.as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or(bad("Invalid ID"))
}
fn field(v: &Value, key: &str) -> Result<String> {
    v[key]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 180)
        .map(String::from)
        .ok_or(bad("Missing or invalid field"))
}
#[derive(Deserialize)]
struct Scope {
    branch: Option<i32>,
    alarms: Option<bool>,
    iot: Option<bool>,
    automation: Option<bool>,
    tracking: Option<bool>,
    production: Option<bool>,
    supplies: Option<bool>,
    presence: Option<bool>,
    maintenance: Option<bool>,
    badge_status: Option<bool>,
    photo: Option<i32>,
    reconciliation: Option<bool>,
    operating: Option<bool>,
    daily: Option<bool>,
    reports: Option<bool>,
    source: Option<String>,
    offset: Option<i64>,
    group: Option<bool>,
    start: Option<String>,
    end: Option<String>,
}
mod automation;
mod iot;
mod mobile;
async fn access(
    pool: Pool,
    headers: HeaderMap,
    scope: Scope,
    input: Option<Value>,
) -> Result<Json<Value>> {
    let mut db = pool.get().await?;
    let tx = db.transaction().await?;
    let digest = auth::digest(&headers);
    let Some(row)=tx.query_opt("SELECT u.id,u.name,u.admin FROM users u JOIN sessions s ON u.id=s.uid WHERE s.digest=$1 AND s.expires>now() AND u.enabled FOR SHARE OF u",&[&digest]).await? else{
 let empty=tx.query_opt("SELECT 1 FROM users LIMIT 1",&[]).await?.is_none();
 return Err(Error(StatusCode::UNAUTHORIZED,if empty && secure::enabled(){"secure-setup"}else if empty{"setup"}else{"login"}.into()))
 };
    let (uid, name, admin): (i32, String, bool) = (row.get(0), row.get(1), row.get(2));
    let mut branches = vec![];
    for r in tx.query("SELECT to_jsonb(b)||jsonb_build_object('role',CASE WHEN $2 THEN 'Administrator' ELSE m.role END) FROM branches b LEFT JOIN memberships m ON m.branch=b.id AND m.uid=$1 WHERE $2 OR m.uid IS NOT NULL ORDER BY b.id",&[&uid,&admin]).await?{branches.push(r.get::<_,Value>(0))}
    let active = branches
        .iter()
        .find(|r| scope.branch.is_none_or(|id| r["id"] == id))
        .ok_or(denied())?;
    let b = number(&active["id"])?;
    let role = active["role"].as_str().ok_or(denied())?;
    if scope.badge_status == Some(true) && input.is_none() {
        let out=badges::status(&tx,b,role).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.maintenance == Some(true) && input.is_none() {
        let out=maintenance::read(&tx,b,role,scope.photo).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.presence == Some(true) && input.is_none() {
        let out=presence::read(&tx,b,role,scope.start.as_deref(),scope.end.as_deref()).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.operating == Some(true) && input.is_none() {
        let out=operating::read(&tx,b,role).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.reconciliation == Some(true) && input.is_none() {
        let out=reconciliation::read(&tx,b,role).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.supplies == Some(true) && input.is_none() {
        let out=supplies::read(&tx,b,role).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.daily == Some(true) && input.is_none() {
        let out=daily::read(&tx,b,role).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.production == Some(true) && input.is_none() {
        let out=production::read(&tx,b,role,scope.start.as_deref(),scope.end.as_deref()).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.alarms == Some(true) && input.is_none() {
        if !fleet::permitted(role, "route") {
            return Err(denied());
        }
        let count:i64=tx.query_one("SELECT count(*) FROM bin_alerts WHERE branch=$1 AND closed IS NULL AND acknowledged IS NULL",&[&b]).await?.get(0);
        return Ok(Json(json!({"count":count})));
    }
    if scope.iot == Some(true) && input.is_none() {
        let result = iot::read(&tx, b, role).await?;
        tx.commit().await?;
        return Ok(Json(result));
    }
    if scope.automation == Some(true) && input.is_none() {
        let out = automation::read(&tx, b, role).await?;
        tx.commit().await?;
        return Ok(Json(out));
    }
    if scope.reports == Some(true) && input.is_none() {
        let report = reports::read(&tx, &scope, &branches, active).await?;
        tx.commit().await?;
        return Ok(Json(report));
    }
    if scope.tracking == Some(true) && input.is_none() {
        let gps = fleet::permitted(role, "route");
        let points = telemetry::devices(&tx, b, gps, gps || role == "Weighbridge").await?;
        return Ok(Json(points));
    }
    if let Some(v) = input {
        if scope.branch.is_none() {
            return Err(bad("Select a branch"));
        }
        let action = field(&v, "action")?;
        let offline_id=if let Some(token)=v["offline_id"].as_str() {
            if v["offline_user"].as_i64()!=Some(uid as i64) ||
               !matches!(action.as_str(),"production_save"|"maintenance_complete") ||
               token.len()!=32 || !token.bytes().all(|c|c.is_ascii_hexdigit()) { return Err(bad("Invalid offline receipt")); }
            tx.query_one("SELECT pg_advisory_xact_lock(725,$1)",&[&b]).await?;
            if let Some(row)=tx.query_opt("SELECT actor,action FROM offline_receipts WHERE branch=$1 AND token=$2",&[&b,&token]).await? {
                if row.get::<_,i32>(0)!=uid || row.get::<_,String>(1)!=action { return Err(denied()); }
                return Ok(Json(json!({"accepted":true})));
            }
            Some(token.to_owned())
        } else { None };
        if action.starts_with("field_") {
            let result = mobile::staff(&tx, b, uid, role, &v).await?;
            tx.commit().await?;
            return Ok(Json(result));
        }
        if action == "recovery_job" {
            if !admin {
                return Err(denied());
            }
            secure::request_recovery(&v, uid)?;
            tx.commit().await?;
            return Ok(Json(json!({"queued":true})));
        }
        if action == "crm_enrol"
            || action == "crm_verify"
            || action.starts_with("hr_")
            || action.starts_with("fin_")
            || action == "fuel"
        {
            tx.query_one("SELECT pg_advisory_xact_lock(706,$1)", &[&b])
                .await?;
            if action == "fuel" {
                finance::check_period(&tx, b, &field(&v, "day")?, false).await?;
            }
        }
        if action.starts_with("env_")
            || action == "ship"
            || action == "advance" && (v["stage"] == 0 || v["stage"] == 5)
        {
            tx.query_one("SELECT pg_advisory_xact_lock(708,$1)", &[&b])
                .await?;
        }
        if matches!(action.as_str(),"badge_pair"|"badge_disable") {
            badges::configure(&tx,b,uid,role,&v).await?;
        } else if action.starts_with("maintenance_") {
            maintenance::apply(&tx,b,uid,role,&v).await?;
        } else if action == "stock_limit" {
            stock_limits::apply(&tx,b,uid,role,&v).await?;
        } else if matches!(action.as_str(),"machine_pair"|"machine_revoke") {
            machine::pair(&tx,b,uid,role,&v).await?;
        } else if action == "operating_entry" {
            operating::apply(&tx,b,uid,role,&v).await?;
        } else if action == "dynamics_import" {
            reconciliation::apply(&tx,b,uid,role,&v).await?;
        } else if matches!(action.as_str(), "supply_item" | "supply_move") {
            supplies::apply(&tx,b,uid,role,&v).await?;
        } else if matches!(action.as_str(), "production_save" | "production_target") {
            production::apply(&tx,b,uid,role,&v).await?;
        } else if action == "order_ref" {
            order_refs::apply(&tx, b, uid, role, &v).await?;
        } else if matches!(action.as_str(), "costing_save" | "costing_rate") {
            costing::apply(&tx, b, uid, role, &v).await?;
        } else if action.starts_with("iot_") {
            iot::apply(&tx, b, uid, role, &digest, &v).await?;
        } else if action == "automation_apply" {
            automation::apply(&tx, b, uid, role, &v).await?;
        } else if action.starts_with("crm_") {
            crm::staff(&tx, b, uid, role, &v).await?;
        } else if action.starts_with("hr_") {
            hr::apply(&tx, b, uid, role, &v).await?;
        } else if action.starts_with("env_") {
            environment::apply(&tx, b, uid, role, &v).await?;
        } else if admin && matches!(action.as_str(), "user" | "branch") {
            auth::manage(&tx, &v, uid, b).await?;
        } else if action == "password" {
            let existing: String = tx
                .query_one("SELECT password_hash FROM users WHERE id=$1", &[&uid])
                .await?
                .get(0);
            if !auth::verify(v["current"].as_str().unwrap_or("").to_owned(), existing).await {
                return Err(bad("Current password incorrect"));
            }
            let hash = auth::hash(&v).await?;
            tx.execute(
                "UPDATE users SET password_hash=$1 WHERE id=$2",
                &[&hash, &uid],
            )
            .await?;
            tx.execute(
                "DELETE FROM sessions WHERE uid=$1 AND digest<>$2",
                &[&uid, &digest],
            )
            .await?;
            store::event(&tx, uid, b, "Changed password").await?;
        } else if action.starts_with("fin_") {
            finance::apply(&tx, b, uid, role, &v).await?;
        } else if processing::allowed(role, &action) {
            processing::apply(&tx, b, uid, &v).await?;
        } else if fleet::permitted(role, &action) {
            fleet::apply(&tx, b, uid, &v).await?;
        } else if auth::allowed(role, &action, v["stage"].as_u64()) {
            if action == "advance" && v["stage"] == 0 {
                environment::check_pickup(&tx, b, number(&v["id"])?).await?;
            }
            store::operate(&tx, b, uid, v).await?;
        } else {
            return Err(denied());
        }
        if let Some(token)=offline_id {
            tx.execute("INSERT INTO offline_receipts(branch,token,actor,action) VALUES($1,$2,$3,$4)",&[&b,&token,&uid,&action]).await?;
        }
    }
    let users: Value = if admin {
        tx.query_one("SELECT coalesce(jsonb_agg(r ORDER BY id),'[]') FROM (SELECT u.id,u.name,u.email,u.enabled, (SELECT jsonb_object_agg(branch,role) FROM memberships WHERE uid=u.id) AS assignments FROM users u WHERE NOT u.admin) r",&[]).await?.get(0)
    } else {
        json!([])
    };
    let finance = matches!(role, "Administrator" | "Manager" | "Finance" | "Dispatcher");
    let crm = crm::snapshot(&tx, b, role).await?;
    let hr = hr::snapshot(&tx, b, role).await?;
    let attendance = hr::attendance(&tx, b, role).await?;
    let costings = costing::snapshot(&tx, b, role).await?;
    let order_refs = order_refs::read(&tx, b, role).await?;
    let connections: Value = if admin {
        tx.query_one(include_str!("connections.sql"), &[&b]).await?.get(0)
    } else { Value::Null };
    let environment = environment::snapshot(&tx, b, role).await?;
    let books = finance::snapshot(&tx, b, role).await?;
    let fieldwork = mobile::summary(&tx, b, role).await?;
    let transport = fleet::snapshot(&tx, b, role).await?;
    let mut data = store::snapshot(&tx, b, finance, admin, finance::access(role)).await?;
    if active["demo"] == true {
        store::localize_demo_events(&mut data["events"]);
    }
    let currency = "RON";
    tx.commit().await?;
    Ok(Json(
        json!({"order_refs":order_refs,"connections":connections,"costings":costings,"attendance":attendance,"fieldwork":fieldwork,"operations":admin.then(secure::stats),"crm":crm,"hr":hr,"environment":environment,"currency":currency,"books":books,"transport":transport,"data":data,"steps":STEPS,"name":name,"user_id":uid,"admin":admin,"users":users,"roles":auth::ROLES,"branches":branches,"active":active,"finance":finance,"canBook":auth::allowed(role,"book",None),"advance":(0..7).map(|s|auth::allowed(role,"advance",Some(s))).collect::<Vec<_>>()}),
    ))
}
const DEMO_FLEET: [(&str, &str); 12] = [
    ("B101GPK", "Andrei Popescu"),
    ("B102GPK", "Mihai Ionescu"),
    ("B103GPK", "Elena Dumitrescu"),
    ("B104GPK", "Cristian Stan"),
    ("B105GPK", "Ioana Radu"),
    ("B106GPK", "Florin Marin"),
    ("B107GPK", "Vlad Georgescu"),
    ("B108GPK", "Ana Stoica"),
    ("B109GPK", "Gabriel Dobre"),
    ("B110GPK", "Radu Pavel"),
    ("B111GPK", "Daniel Munteanu"),
    ("B112GPK", "Sorin Petrescu"),
];
fn address() -> String {
    format!(
        "127.0.0.1:{}",
        std::env::var("PORT").unwrap_or("8787".into())
    )
}
#[tokio::main]
async fn main() {
    let pool = store::connect().await;
    daily::start(pool.clone());
    if secure::enabled() && std::env::args().any(|s| s == "--migrate") {
        return;
    }
    let mut app = Router::new()
        .route("/mobile/api", post(mobile::sync))
        .route("/healthz", get(|| async { "ok" }))
        .route("/readyz", get(secure::ready))
        .route("/auth", post(auth::login))
        .route("/portal/auth", post(crm::login))
        .route(
            "/portal/api",
            get(|State(p): State<Pool>, h: HeaderMap| crm::portal(p, h, None)).post(
                |State(p): State<Pool>, h: HeaderMap, Json(v): Json<Value>| {
                    crm::portal(p, h, Some(v))
                },
            ),
        )
        .route("/access-events", post(badges::endpoint))
        .route("/telemetry", post(telemetry::ingest))
        .route(
            "/api",
            get(
                |State(p): State<Pool>, h: HeaderMap, Query(s): Query<Scope>| access(p, h, s, None),
            )
            .post(
                |State(p): State<Pool>,
                 h: HeaderMap,
                 Query(s): Query<Scope>,
                 Json(v): Json<Value>| access(p, h, s, Some(v)),
            ),
        )
        .layer(axum::extract::DefaultBodyLimit::max(3_000_000))
        .with_state(pool);
    for (path, mime, bytes) in [
        (
            "/",
            "text/html; charset=utf-8",
            include_bytes!("../static/index.html").as_slice(),
        ),
        (
            "/portal",
            "text/html; charset=utf-8",
            include_bytes!("../static/portal.html"),
        ),
        (
            "/portal.js",
            "text/javascript",
            include_bytes!("../static/portal.js"),
        ),
        (
            "/crm.js",
            "text/javascript",
            include_bytes!("../static/crm.js"),
        ),
        (
            "/environment.js",
            "text/javascript",
            include_bytes!("../static/environment.js"),
        ),
        (
            "/waste.js",
            "text/javascript",
            concat!(
                "const wasteList=",
                include_str!("../static/waste.json"),
                ";"
            )
            .as_bytes(),
        ),
        (
            "/reports.js",
            "text/javascript",
            include_bytes!("../static/reports.js"),
        ),
        (
            "/hr.js",
            "text/javascript",
            include_bytes!("../static/hr.js"),
        ),
        (
            "/app.js",
            "text/javascript",
            include_bytes!("../static/app.js"),
        ),
        (
            "/closing.js",
            "text/javascript",
            include_bytes!("../static/closing.js"),
        ),
        (
            "/finance.js",
            "text/javascript",
            include_bytes!("../static/finance.js"),
        ),
        (
            "/qrcode.js",
            "text/javascript",
            include_bytes!("../static/qrcode.js"),
        ),
        (
            "/processing.js",
            "text/javascript",
            include_bytes!("../static/processing.js"),
        ),
        (
            "/fleet.js",
            "text/javascript",
            include_bytes!("../static/fleet.js"),
        ),
        (
            "/leaflet.js",
            "text/javascript",
            include_bytes!("../static/leaflet.js"),
        ),
        (
            "/leaflet.css",
            "text/css",
            include_bytes!("../static/leaflet.css"),
        ),
        (
            "/mobile/",
            "text/html; charset=utf-8",
            include_bytes!("../static/mobile/index.html"),
        ),
        (
            "/mobile/field.js",
            "text/javascript",
            include_bytes!("../static/mobile/field.js"),
        ),
        (
            "/mobile/sw.js",
            "text/javascript",
            include_bytes!("../static/mobile/sw.js"),
        ),
        (
            "/mobile/field.css",
            "text/css",
            include_bytes!("../static/mobile/field.css"),
        ),
        (
            "/mobile/app.webmanifest",
            "application/manifest+json",
            include_bytes!("../static/mobile/app.webmanifest"),
        ),
        (
            "/mobile/icon.png",
            "image/png",
            include_bytes!("../static/mobile/icon.png"),
        ),
        (
            "/mobile/small.png",
            "image/png",
            include_bytes!("../static/mobile/small.png"),
        ),
        (
            "/automation.js",
            "text/javascript",
            include_bytes!("../static/automation.js"),
        ),
        (
            "/iot.js",
            "text/javascript",
            include_bytes!("../static/iot.js"),
        ),
        ("/offline.js", "text/javascript", include_bytes!("../static/offline.js")),
        ("/maintenance.js", "text/javascript", include_bytes!("../static/maintenance.js")),
        ("/operating.js", "text/javascript", include_bytes!("../static/operating.js")),
        ("/reconciliation.js", "text/javascript", include_bytes!("../static/reconciliation.js")),
        ("/supplies.js", "text/javascript", include_bytes!("../static/supplies.js")),
        ("/production.js", "text/javascript", include_bytes!("../static/production.js")),
        ("/costing.js", "text/javascript", include_bytes!("../static/costing.js")),
        ("/green-pack-logo.png", "image/png", include_bytes!("../static/green-pack-logo.png")),
        ("/app.css", "text/css", include_bytes!("../static/app.css")),
        (
            "/icons.svg",
            "image/svg+xml",
            include_bytes!("../static/icons.svg"),
        ),
        (
            "/inter.woff2",
            "font/woff2",
            include_bytes!("../static/inter.woff2"),
        ),
    ] {
        app = app.route(
            path,
            get(move || async move { ([(header::CONTENT_TYPE, mime)], bytes) }),
        );
    }
    let app = app.layer(middleware::from_fn(secure::guard));
    if secure::enabled() {
        let path = "run/api.sock";
        if std::path::Path::new(path).exists() {
            assert!(
                std::os::unix::net::UnixStream::connect(path).is_err(),
                "Already running"
            );
            std::fs::remove_file(path).unwrap();
        }
        let listener = tokio::net::UnixListener::bind(path).unwrap();
        println!("Greenpack HTTPS backend started");
        axum::serve(listener, app).await.unwrap();
    } else {
        let addr = address();
        let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
        println!("Greenpack at http://{addr}");
        axum::serve(listener, app).await.unwrap();
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn booking() -> Value {
        json!({"action":"book","plate":"MH1234","time":"2026-12-18T10:30","customer":"Example","site":"Depot","rate":1200})
    }
    fn booked() -> Ledger {
        let mut db = Ledger::default();
        db.apply(
            json!({"action":"vehicle","plate":"mh 1234","capacity":5000,"driver":"Driver"}),
            now(),
        )
        .unwrap();
        db.apply(booking(), now()).unwrap();
        db
    }
    fn advance(db: &mut Ledger, stage: usize) -> Result<(), String> {
        db.apply(json!({"action":"advance","id":1001,"stage":stage,"gross":6000,"tare":2000,"weights":[1000,1000,1000,500,500],"destination":"Buyer","reference":"Receipt"}),now())
    }
    #[test]
    fn truck_reserved_until_tare() {
        let mut db = booked();
        for i in 0..4 {
            assert!(db.apply(booking(), now()).is_err());
            advance(&mut db, i).unwrap();
        }
        db.apply(booking(), now()).unwrap();
    }
    #[test]
    fn invalid_weights_preserve_state() {
        let mut db = booked();
        for i in 0..3 {
            advance(&mut db, i).unwrap();
        }
        assert!(
            db.apply(
                json!({"action":"advance","id":1001,"stage":3,"tare":6000}),
                now()
            )
            .is_err()
        );
        assert_eq!(db.loads[0].tare, 0);
        advance(&mut db, 3).unwrap();
        assert!(
            db.apply(
                json!({"action":"advance","id":1001,"stage":4,"weights":[1,2,3,4,5]}),
                now()
            )
            .is_err()
        );
        assert_eq!(db.loads[0].stage, 4);
        assert_eq!(db.events.len(), 6);
    }
    #[test]
    fn only_sequential_transitions() {
        let mut db = booked();
        assert!(advance(&mut db, 4).is_err());
        for i in 0..7 {
            advance(&mut db, i).unwrap();
            assert!(advance(&mut db, i).is_err());
        }
        assert!(advance(&mut db, 7).is_err());
        assert_eq!(db.loads[0].reference, "Receipt");
        assert_eq!(db.events.len(), 9);
    }
}
