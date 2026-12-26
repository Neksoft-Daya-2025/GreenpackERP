// Production runs behind the local TLS listener over an owner-only Unix socket.
use super::*;
use std::{
    sync::atomic::{AtomicU64, Ordering::Relaxed},
    time::Instant,
};
use tokio::sync::Semaphore;
static REQUESTS: AtomicU64 = AtomicU64::new(0);
static ERRORS: AtomicU64 = AtomicU64::new(0);
static DENIALS: AtomicU64 = AtomicU64::new(0);
static SLOW: AtomicU64 = AtomicU64::new(0);
static AUTH: Semaphore = Semaphore::const_new(4);
static BUSY: Semaphore = Semaphore::const_new(40);
pub fn enabled() -> bool {
    std::env::var_os("GREENPACK_SECURE").is_some()
}
pub fn cookie(v: String) -> String {
    if enabled() {
        format!("__Secure-{v}; Secure")
    } else {
        v
    }
}
pub fn prefix(v: &str) -> String {
    if enabled() {
        format!("__Secure-{v}")
    } else {
        v.to_owned()
    }
}
pub fn setup(v: &Value) -> Result<()> {
    if enabled() {
        let code = std::fs::read_to_string("secrets/setup-code").map_err(|_| denied())?;
        if code.trim().len() != 64 || v["code"].as_str().map(str::trim) != Some(code.trim()) {
            return Err(bad("Check the local setup code"));
        }
    }
    Ok(())
}
pub async fn ready(State(pool): State<Pool>) -> Response {
    let probe = async {
        let db = pool.get().await?;
        let ok:bool=db.query_one("SELECT EXISTS(SELECT FROM migrations WHERE version=31) AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolcreatedb OR rolcreaterole))",&[]).await?.get(0);
        Ok::<_, Error>(ok)
    };
    if matches!(
        tokio::time::timeout(std::time::Duration::from_secs(3), probe).await,
        Ok(Ok(true))
    ) {
        Json(json!({"status":"ready"})).into_response()
    } else {
        StatusCode::SERVICE_UNAVAILABLE.into_response()
    }
}
pub fn stats() -> Value {
    let status = std::fs::read("status/health.json")
        .ok()
        .and_then(|raw| serde_json::from_slice::<Value>(&raw).ok());
    json!({"recovery":enabled().then(recovery_status),"secure":enabled(),"requests":REQUESTS.load(Relaxed),"errors":ERRORS.load(Relaxed),"denied":DENIALS.load(Relaxed),"slow":SLOW.load(Relaxed),"monitor":status})
}
fn valid(req: &Request, https: bool) -> bool {
    let host = if https {
        "localhost:8443".to_owned()
    } else {
        address()
    };
    if req.headers().get("host").is_none_or(|h| h != host.as_str()) {
        return false;
    }
    let origin = format!("{}://{host}", if https { "https" } else { "http" });
    match req.headers().get("origin") {
        Some(h) => h == origin.as_str(),
        None => {
            !https || req.method() != axum::http::Method::POST || matches!(req.uri().path(),"/telemetry"|"/access-events")
        }
    }
}
async fn dispatch(req: Request, next: Next) -> Response {
    if !valid(&req, enabled()) {
        return denied().into_response();
    }
    let Ok(_slot) = BUSY.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let _auth = if matches!(req.uri().path(), "/auth" | "/portal/auth") {
        let Ok(permit) = AUTH.try_acquire() else {
            return StatusCode::TOO_MANY_REQUESTS.into_response();
        };
        Some(permit)
    } else {
        None
    };
    next.run(req).await
}
pub async fn guard(req: Request, next: Next) -> Response {
    let start = Instant::now();
    REQUESTS.fetch_add(1, Relaxed);
    let signin = matches!(req.uri().path(), "/auth" | "/portal/auth");
    let mobile = req.uri().path().starts_with("/mobile/");
    let mut res = dispatch(req, next).await;
    if enabled() {
        match res.status().as_u16() {
            401 if signin => log_security("failed"),
            403 => log_security("forbidden"),
            429 => log_security("limited"),
            _ => {}
        }
    }
    if res.status().is_server_error() {
        ERRORS.fetch_add(1, Relaxed);
        eprintln!("{} server error {}", Utc::now(), res.status())
    }
    if matches!(res.status().as_u16(), 401 | 403 | 429) {
        DENIALS.fetch_add(1, Relaxed);
    }
    if start.elapsed().as_secs() >= 2 {
        SLOW.fetch_add(1, Relaxed);
    }
    for (name, value) in [
        ("cache-control", "no-store"),
        ("x-frame-options", "DENY"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        (
            "permissions-policy",
            if mobile {
                "camera=(self), microphone=(), geolocation=(self), payment=()"
            } else {
                "camera=(), microphone=(), geolocation=(), payment=()"
            },
        ),
        ("cross-origin-opener-policy", "same-origin"),
        (
            "content-security-policy",
            if mobile {
                "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
            } else {
                "default-src 'none'; script-src 'self'; script-src-attr 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
            },
        ),
    ] {
        res.headers_mut().insert(name, value.parse().unwrap());
    }
    res
}
use chrono::Utc;
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origins() {
        let request = |host: &str, origin: Option<&str>, path: &str| {
            let mut r = Request::builder()
                .method("POST")
                .uri(path)
                .header("host", host);
            if let Some(o) = origin {
                r = r.header("origin", o)
            }
            r.body(axum::body::Body::empty()).unwrap()
        };
        let h = "localhost:8443";
        let o = Some("https://localhost:8443");
        assert!(valid(&request(h, o, "/portal/api"), true));
        assert!(!valid(&request(h, None, "/api"), true));
        assert!(!valid(
            &request(h, Some("https://foreign.invalid"), "/auth"),
            true
        ));
        assert!(!valid(&request("other:8443", o, "/api"), true));
        assert!(valid(&request(h, None, "/telemetry"), true));
    }
}

fn status_file(name: &str) -> Value {
    std::fs::read(format!("status/{name}"))
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .unwrap_or(Value::Null)
}
fn recovery_status() -> Value {
    use std::io::{Read, Seek, SeekFrom};
    let mut tail = Vec::new();
    if let Ok(mut f) = std::fs::File::open("logs/recovery.jsonl") {
        let _ = f.seek(SeekFrom::End(-32768));
        let _ = f.read_to_end(&mut tail);
    }
    let events = String::from_utf8_lossy(&tail)
        .lines()
        .rev()
        .filter_map(|s| serde_json::from_str::<Value>(s).ok())
        .take(25)
        .collect::<Vec<_>>();
    json!({"events":events,"snapshots":status_file("snapshots.json"),"offsite":status_file("offsite.json"),
 "security":status_file("security.json"),"job":status_file("job.json"),"localTest":status_file("tested-local"),
 "secondaryTest":status_file("tested-offsite"),"recovery":status_file("last-cutover"),
 "pending":std::path::Path::new("status/pending.json").exists()})
}

pub fn request_recovery(v: &Value, uid: i32) -> Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    if !enabled() {
        return Err(denied());
    }
    let job = field(v, "job")?;
    let source = field(v, "source")?;
    let id = field(v, "id")?;
    if !matches!(job.as_str(), "backup" | "restore" | "recover")
        || !matches!(source.as_str(), "local" | "offsite")
    {
        return Err(bad("Unknown operation"));
    }
    if job == "backup" {
        if source != "local" || id != "latest" {
            return Err(bad("Invalid backup request"));
        }
    } else {
        let list = if source == "local" {
            status_file("snapshots.json")
        } else {
            status_file("offsite.json")["items"].clone()
        };
        if id.len() != 64
            || !id.bytes().all(|c| c.is_ascii_hexdigit())
            || !list
                .as_array()
                .is_some_and(|rows| rows.iter().any(|r| r["id"] == id))
        {
            return Err(bad("Refresh available snapshots"));
        }
    }
    let request =
        json!({"job":job,"source":source,"id":id,"actor":uid,"at":Utc::now().timestamp()});
    let tmp = format!("status/request-{:016x}", rand::random::<u64>());
    let busy = || bad("Recovery queue unavailable or another request is pending");
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(|_| busy())?;
    let result = f
        .write_all(request.to_string().as_bytes())
        .and_then(|_| f.sync_all())
        .and_then(|_| std::fs::hard_link(&tmp, "status/pending.json"));
    let _ = std::fs::remove_file(tmp);
    result.map_err(|_| busy())
}

fn log_security(kind: &str) {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .mode(0o600)
        .open("logs/auth-events.log")
    {
        let _ = f.write_all(format!("{} {kind}\n", Utc::now().timestamp()).as_bytes());
    }
}
