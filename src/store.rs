use super::*;
use deadpool_postgres::{Manager, Pool, Transaction};
use tokio_postgres::{Config, NoTls};

pub async fn connect() -> Pool {
    let mut config = Config::new();
    if secure::enabled() {
        assert!(!std::env::args().any(|s| s == "--demo" || s == "--test-db"));
        let migration = std::env::args().any(|s| s == "--migrate");
        let role = if migration { "gp_owner" } else { "gp_runtime" };
        let password = std::fs::read_to_string(format!("secrets/{role}"))
            .expect("Database credentials missing");
        config
            .host_path(std::env::current_dir().unwrap().join("run"))
            .user(role)
            .dbname("greenpack")
            .password(password.trim())
            .application_name("greenpack");
        let pool = Pool::builder(Manager::new(config, NoTls))
            .max_size(12)
            .build()
            .unwrap();
        if migration {
            migrate(&pool).await.expect("Migration failed");
        } else {
            pool.get()
                .await
                .expect("Database unavailable")
            .query_one("SELECT version FROM migrations WHERE version=31", &[])
                .await
                .expect("Run database migrations");
        }
        return pool;
    }
    config
        .host_path(std::env::current_dir().unwrap().join(".local/socket"))
        .user("postgres")
        .dbname("postgres");
    let (client, conn) = config
        .connect(NoTls)
        .await
        .expect("Start PostgreSQL with ./database.sh");
    tokio::spawn(conn);
    let name = if std::env::args().any(|s| s == "--test-db") {
        "gp_test"
    } else {
        "greenpack"
    };
    if client
        .query_opt("SELECT 1 FROM pg_roles WHERE rolname='gp_app'", &[])
        .await
        .unwrap()
        .is_none()
    {
        client
            .batch_execute("CREATE ROLE gp_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE")
            .await
            .unwrap();
    }
    if client
        .query_opt("SELECT 1 FROM pg_database WHERE datname=$1", &[&name])
        .await
        .unwrap()
        .is_none()
    {
        client
            .batch_execute(&format!("CREATE DATABASE {name} OWNER gp_app"))
            .await
            .unwrap();
    }
    config.user("gp_app").dbname(name);
    let pool = Pool::builder(Manager::new(config, NoTls))
        .max_size(12)
        .build()
        .unwrap();
    migrate(&pool).await.expect("Migration failed");
    pool
}
async fn migrate(pool: &Pool) -> Result<()> {
    let mut db = pool.get().await?;
    let tx = db.transaction().await?;
    tx.batch_execute("SELECT pg_advisory_xact_lock(8122);CREATE TABLE IF NOT EXISTS migrations(version integer PRIMARY KEY)").await?;
    if tx
        .query_opt("SELECT 1 FROM migrations WHERE version=1", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/001.sql"))
            .await?;
        tx.execute(
            "INSERT INTO branches(name,location) VALUES('Main facility','Head office')",
            &[],
        )
        .await?;
        if std::env::args().any(|s| s == "--demo") {
            let mut data = if std::path::Path::new("demo.sqlite").exists() {
                let db = Connection::open_with_flags(
                    "demo.sqlite",
                    rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
                )
                .expect("Cannot read demo");
                let raw: String = db
                    .query_row("SELECT data FROM ledger WHERE id=1", [], |r| r.get(0))
                    .unwrap();
                let mut sample = serde_json::from_str::<Value>(&raw).expect("Invalid demo");
                for (i, (plate, driver)) in crate::DEMO_FLEET.iter().enumerate() {
                    let old = format!("MH12AB{}", 4215 + i * 127);
                    if let Some(fleet) = sample["fleet"].as_array_mut() {
                        for vehicle in fleet.iter_mut().filter(|v| v["plate"] == old) {
                            vehicle["plate"] = json!(plate);
                            vehicle["driver"] = json!(driver);
                        }
                    }
                    if let Some(loads) = sample["loads"].as_array_mut() {
                        for load in loads.iter_mut().filter(|l| l["plate"] == old) {
                            load["plate"] = json!(plate);
                        }
                    }
                }
                localize_demo_events(&mut sample["events"]);
                sample
            } else {
                json!(Ledger::sample())
            };
            // The bundled read-only SQLite sample predates the Romanian demo.
            if let Some(loads) = data["loads"].as_array_mut() {
                for load in loads {
                    if let Some(site) = load["site"].as_str() {
                        load["site"] = json!(match site {
                            "Chakan" => "Chitila",
                            "Kothrud" => "Militari",
                            "Hinjewadi" => "Pipera",
                            "Baner" => "Berceni",
                            "Wakad" => "Pantelimon",
                            "Shivajinagar" => "Obor",
                            "Pimpri" => "Otopeni",
                            other => other,
                        });
                    }
                    if load["destination"] == "Pune Recovery Centre" {
                        load["destination"] = json!("Bucharest Recovery Centre");
                    }
                }
            }
            let b:i32=tx.query_one("INSERT INTO branches(name,location,demo) VALUES('Bucharest demo','Bucharest',true) RETURNING id",&[]).await?.get(0);
            tx.execute(
                include_str!("../migrations/import.sql"),
                &[&data["fleet"], &b],
            )
            .await?;
            tx.execute(
                include_str!("../migrations/loads.sql"),
                &[&data["loads"], &b],
            )
            .await?;
            tx.execute("INSERT INTO events(branch,time,description) SELECT $2,time::timestamp,description FROM jsonb_to_recordset($1::jsonb) r(time text,description text)",&[&data["events"],&b]).await?;
        }
        tx.batch_execute("SELECT setval('loads_id_seq',greatest(1000,coalesce(max(id),0))) FROM loads;INSERT INTO migrations VALUES(1)").await?;
    }
    if tx
        .query_opt("SELECT 1 FROM migrations WHERE version=2", &[])
        .await?
        .is_none()
    {
        tx.batch_execute("ALTER TABLE events ADD COLUMN admin_only boolean NOT NULL DEFAULT false; INSERT INTO migrations VALUES(2)").await?;
    }
    if tx
        .query_opt("SELECT 1 FROM migrations WHERE version=3", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/003.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT 1 FROM migrations WHERE version=4", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/004.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT 1 FROM migrations WHERE version=5", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/005.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT 1 FROM migrations WHERE version=6", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/006.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT 1 FROM migrations WHERE version=7", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/007.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT FROM migrations WHERE version=8", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/008.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT FROM migrations WHERE version=9", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/009.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT FROM migrations WHERE version=10", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/010.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT FROM migrations WHERE version=11", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/011.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT FROM migrations WHERE version=12", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/012.sql"))
            .await?;
    }
    if tx
        .query_opt("SELECT FROM migrations WHERE version=13", &[])
        .await?
        .is_none()
    {
        tx.batch_execute(include_str!("../migrations/013.sql"))
            .await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=14", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/014.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=15", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/015.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=16", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/016.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=17", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/017.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=18", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/018.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=19", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/019.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=20", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/020.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=21", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/021.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=22", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/022.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=23", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/023.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=24", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/024.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=25", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/025.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=26", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/026.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=27", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/027.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=28", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/028.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=29", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/029.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=30", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/030.sql")).await?;
    }
    if tx.query_opt("SELECT FROM migrations WHERE version=31", &[]).await?.is_none() {
        tx.batch_execute(include_str!("../migrations/031.sql")).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn event(tx: &Transaction<'_>, uid: i32, b: i32, msg: &str) -> Result<()> {
    tx.execute(
        "INSERT INTO events(branch,actor,time,description) VALUES($1,$2,$3::text::timestamp,$4)",
        &[&b, &uid, &now(), &msg],
    )
    .await?;
    Ok(())
}
pub async fn operate(tx: &Transaction<'_>, b: i32, uid: i32, mut v: Value) -> Result<()> {
    let mut ledger = Ledger::default();
    let action = field(&v, "action")?;
    if action == "advance" && v["stage"] == 5 {
        return processing::legacy_dispatch(tx, b, uid, &v).await;
    }
    let plan = if action == "advance" && v["stage"] == 4 {
        Some(processing::sorting(&mut v)?)
    } else {
        None
    };
    let mut existing = None;
    if action == "vehicle" && !v["driver_id"].is_null() {
        let id = number(&v["driver_id"])?;
        let row = tx
            .query_opt(
                "SELECT name FROM drivers WHERE branch=$1 AND id=$2 AND active FOR UPDATE",
                &[&b, &id],
            )
            .await?
            .ok_or(bad("Unknown driver"))?;
        v["driver"] = json!(row.get::<_, String>(0));
        existing = Some(id);
    }
    let mut source = None;
    let mut driver = None;
    if action == "book" {
        let plate = field(&v, "plate")?;
        driver = Some(fleet::ready(tx, b, &plate, true).await?);
    }
    if action == "advance" {
        let id = number(&v["id"])?;
        let row=tx.query_opt("SELECT to_jsonb(l)||jsonb_build_object('received',coalesce(to_char(received,'YYYY-MM-DD\"T\"HH24:MI'),'')) FROM loads l WHERE branch=$1 AND id=$2 FOR UPDATE",&[&b,&id]).await?.ok_or(bad("Load unavailable"))?;
        if v["stage"] == 6
            && tx
                .query_opt(
                    "SELECT 1 FROM documents WHERE branch=$1 AND load_id=$2 UNION ALL SELECT 1 FROM finance_profiles WHERE branch=$1 LIMIT 1",
                    &[&b, &id],
                )
                .await?
                .is_some()
        {
            return Err(bad("Record payment against the posted collection invoice"));
        }
        if v["stage"] == 2 || v["stage"] == 3 {
            source = Some(telemetry::capture(tx, b, &mut v).await?);
        }
        ledger
            .loads
            .push(serde_json::from_value(row.get(0)).map_err(|_| bad("Invalid load"))?);
    } else {
        for row in tx
            .query("SELECT to_jsonb(f) FROM fleet f WHERE branch=$1", &[&b])
            .await?
        {
            ledger
                .fleet
                .push(serde_json::from_value(row.get(0)).map_err(|_| bad("Invalid vehicle"))?);
        }
    }
    ledger
        .apply(v, now())
        .map_err(|e| Error(StatusCode::BAD_REQUEST, e))?;
    if action == "vehicle" {
        let t = ledger.fleet.last().unwrap();
        if let Some(id) = existing {
            tx.execute(
                "INSERT INTO fleet(branch,plate,driver,capacity,driver_id) VALUES($1,$2,$3,$4,$5)",
                &[&b, &t.plate, &t.driver, &(t.capacity as i32), &id],
            )
            .await?;
        } else {
            tx.execute(
            "WITH d AS (INSERT INTO drivers(branch,name) VALUES($1,$3) RETURNING id) INSERT INTO fleet(branch,plate,driver,capacity,driver_id) SELECT $1,$2,$3,$4,id FROM d",
            &[&b, &t.plate, &t.driver, &(t.capacity as i32)],
        )
        .await?;
        }
    } else {
        let l = &ledger.loads[0];
        let id = if action == "book" {
            tx.query_one("SELECT nextval('loads_id_seq')::int", &[])
                .await?
                .get::<_, i32>(0)
        } else {
            l.id as i32
        };
        if action == "book" {
            let mut data = json!([l]);
            data[0]["id"] = json!(id);
            tx.execute(include_str!("../migrations/loads.sql"), &[&data, &b])
                .await?;
            tx.execute(
                "UPDATE loads SET driver_name=$3 WHERE branch=$1 AND id=$2",
                &[&b, &id, &driver],
            )
            .await?;
        } else {
            let weights = l.weights.map(|n| n as i32).to_vec();
            tx.execute("UPDATE loads SET stage=$3,gross=$4,tare=$5,weights=$6,destination=$7,reference=$8,received=nullif($9::text,'')::timestamp WHERE branch=$1 AND id=$2",&[&b,&id,&(l.stage as i32),&(l.gross as i32),&(l.tare as i32),&weights,&l.destination,&l.reference,&l.received]).await?;
        }
        if let Some(plan) = plan {
            processing::receive(tx, b, uid, id, &plan).await?;
        }
        if let Some(src) = source {
            tx.execute("DELETE FROM scale_arms WHERE load_id=$1", &[&id])
                .await?;
            tx.execute("UPDATE loads SET gross_source=CASE WHEN stage=3 THEN $3 ELSE gross_source END,tare_source=CASE WHEN stage=4 THEN $3 ELSE tare_source END WHERE branch=$1 AND id=$2",&[&b,&id,&src]).await?;
        }
        return event(
            tx,
            uid,
            b,
            &format!("GP-{id} · {} · {}", STEPS[l.stage], l.plate),
        )
        .await;
    }
    event(
        tx,
        uid,
        b,
        ledger.events[0]["description"].as_str().unwrap(),
    )
    .await
}

pub fn localize_demo_events(events: &mut Value) {
    let Some(events) = events.as_array_mut() else { return };
    for event in events {
        if !event["actor"].is_null() && event["actor"] != "Imported" {
            continue;
        }
        let Some(text) = event["description"].as_str() else { continue };
        if !text.contains("MH12AB") { continue }
        for (i, (plate, _)) in crate::DEMO_FLEET.iter().enumerate() {
            let old = format!("MH12AB{}", 4215 + i * 127);
            if text.contains(&old) {
                event["description"] = json!(text.replace(&old, plate));
                break;
            }
        }
    }
}

pub async fn snapshot(
    tx: &Transaction<'_>,
    b: i32,
    finance: bool,
    admin: bool,
    books: bool,
) -> Result<Value> {
    let row=tx.query_one(concat!(r#"SELECT
 coalesce((SELECT jsonb_agg(to_jsonb(f)||jsonb_build_object('blocked',CASE
 WHEN EXISTS(SELECT 1 FROM service s WHERE s.branch=f.branch AND s.plate=f.plate AND s.status='In service') THEN 'In service'
 WHEN EXISTS(SELECT 1 FROM routes r WHERE r.branch=f.branch AND r.plate=f.plate AND r.status='Driving') THEN 'Driving'
 WHEN f.driver_id IS NULL THEN 'Unassigned'
 WHEN EXISTS(SELECT 1 FROM drivers d WHERE d.branch=f.branch AND d.id=f.driver_id AND (NOT d.active OR d.expiry<current_date)) THEN 'Driver unavailable'
 ELSE '' END) ORDER BY plate) FROM fleet f WHERE branch=$1),'[]'),
 coalesce((SELECT jsonb_agg((to_jsonb(l)||jsonb_build_object('received',coalesce(to_char(received,'YYYY-MM-DD"T"HH24:MI'),''))) -
 (CASE WHEN $4 THEN ARRAY[]::text[] WHEN $2 THEN ARRAY['reference'] ELSE ARRAY['reference','rate'] END) ORDER BY id) FROM loads l WHERE branch=$1),'[]'),
 coalesce((SELECT jsonb_agg(r ORDER BY id) FROM (SELECT e.id,e.time,e.description,coalesce(u.name,CASE WHEN e.description LIKE '%signed pickup from device %' THEN 'Greenpack Field' ELSE 'Imported' END) AS actor FROM events e LEFT JOIN users u ON e.actor=u.id WHERE branch=$1 AND ($3 OR NOT admin_only) ORDER BY e.id DESC LIMIT 500) r),'[]'),"#,include_str!("processing.sql")),&[&b,&finance,&admin,&books]).await?;
    Ok(
        json!({"processing":row.get::<_,Value>(3),"fleet":row.get::<_,Value>(0),"loads":row.get::<_,Value>(1),"events":row.get::<_,Value>(2)}),
    )
}
