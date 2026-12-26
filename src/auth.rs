use super::*;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use deadpool_postgres::Transaction;
use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};

pub fn digest(headers: &HeaderMap) -> Vec<u8> {
    cookie_digest(headers, &secure::prefix("gp_session="))
}
pub fn cookie_digest(headers: &HeaderMap, prefix: &str) -> Vec<u8> {
    let token = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .find_map(|v| v.trim().strip_prefix(prefix))
        .unwrap_or("");
    Sha256::digest(token.as_bytes()).to_vec()
}
pub fn email(v: &Value) -> Result<String> {
    let s = field(v, "email")?.to_lowercase();
    if !s.contains('@') || s.contains(char::is_whitespace) {
        return Err(bad("Invalid email"));
    }
    Ok(s)
}
pub async fn hash(v: &Value) -> Result<String> {
    let password = v["password"]
        .as_str()
        .filter(|p| p.trim().chars().count() >= 12 && p.len() <= 256)
        .ok_or(bad(
            "Use a password of at least 12 characters (max 256 bytes)",
        ))?
        .to_owned();
    tokio::task::spawn_blocking(move || {
        Argon2::default()
            .hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng))
            .map(|h| h.to_string())
            .map_err(|_| bad("Password error"))
    })
    .await
    .map_err(|_| bad("Password error"))?
}
pub async fn verify(password: String, hash: String) -> bool {
    tokio::task::spawn_blocking(move || {
        PasswordHash::new(&hash).is_ok_and(|h| {
            Argon2::default()
                .verify_password(password.as_bytes(), &h)
                .is_ok()
        })
    })
    .await
    .unwrap_or(false)
}
pub async fn login(
    State(pool): State<Pool>,
    headers: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Response> {
    let mut db = pool.get().await?;
    let tx = db.transaction().await?;
    let old = digest(&headers);
    tx.execute(
        "DELETE FROM sessions WHERE expires<=now() OR digest=$1",
        &[&old],
    )
    .await?;
    let cookie = if v["action"] == "logout" {
        "gp_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0".into()
    } else {
        let email = email(&v)?;
        let uid: i32 = if v["action"] == "setup" {
            secure::setup(&v)?;
            tx.batch_execute("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
                .await?;
            if tx
                .query_opt("SELECT 1 FROM users LIMIT 1", &[])
                .await?
                .is_some()
            {
                return Err(denied());
            }
            let name = field(&v, "name")?;
            let hash = hash(&v).await?;
            let uid=tx.query_one("INSERT INTO users(name,email,password_hash,admin) VALUES($1,$2,$3,true) RETURNING id",&[&name,&email,&hash]).await?.get(0);
            store::event(&tx, uid, 1, "Created organization administrator").await?;
            uid
        } else {
            tx.execute(
                "DELETE FROM attempts WHERE started<now()-interval '15 minutes'",
                &[],
            )
            .await?;
            let tries:i32=tx.query_one("INSERT INTO attempts VALUES($1,1,now()) ON CONFLICT(email) DO UPDATE SET failures=attempts.failures+1 RETURNING failures",&[&email]).await?.get(0);
            if tries > 6 {
                return Err(Error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Too many attempts. Try again in 15 minutes.".into(),
                ));
            }
            let row = tx
                .query_opt(
                    "SELECT id,password_hash FROM users WHERE email=$1 AND enabled FOR SHARE",
                    &[&email],
                )
                .await?;
            let hash=row.as_ref().map(|r|r.get(1)).unwrap_or_else(||"$argon2id$v=19$m=19456,t=2,p=1$MTIzNDU2Nzg5MDEyMzQ1Ng$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".to_owned());
            let pass = v["password"].as_str().unwrap_or_default().to_string();
            if !verify(pass, hash).await || row.is_none() {
                tx.commit().await?;
                return Err(Error(
                    StatusCode::UNAUTHORIZED,
                    "Incorrect email or password".into(),
                ));
            }
            tx.execute("DELETE FROM attempts WHERE email=$1", &[&email])
                .await?;
            row.unwrap().get(0)
        };
        let mut rnd = [0u8; 32];
        OsRng.fill_bytes(&mut rnd);
        let token = rnd.iter().map(|b| format!("{b:02x}")).collect::<String>();
        tx.execute(
            "INSERT INTO sessions(digest,uid) VALUES($1,$2)",
            &[&Sha256::digest(token.as_bytes()).to_vec(), &uid],
        )
        .await?;
        format!("gp_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800")
    };
    tx.commit().await?;
    if secure::enabled() && v["action"] == "setup" {
        let _ = std::fs::remove_file("secrets/setup-code");
    }
    Ok((
        [(header::SET_COOKIE, secure::cookie(cookie))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
pub const ROLES: [&str; 10] = [
    "Compliance",
    "Manager",
    "Dispatcher",
    "Weighbridge",
    "Sorter",
    "Finance",
    "Viewer",
    "HR",
    "Payroll",
    "Maintenance",
];
pub fn allowed(role: &str, action: &str, stage: Option<u64>) -> bool {
    match role {
        "Administrator" | "Manager" => matches!(action, "book" | "vehicle" | "advance"),
        "Dispatcher" => {
            matches!(action, "book" | "vehicle")
                || action == "advance" && matches!(stage, Some(0 | 1))
        }
        "Weighbridge" => action == "advance" && matches!(stage, Some(2 | 3)),
        "Sorter" => action == "advance" && matches!(stage, Some(4 | 5)),
        "Finance" => action == "advance" && stage == Some(6),
        _ => false,
    }
}
pub async fn manage(tx: &Transaction<'_>, v: &Value, uid: i32, b: i32) -> Result<()> {
    let name = field(v, "name")?;
    if v["action"] == "branch" {
        let location = field(v, "location")?;
        let id = if v["id"].is_number() {
            let id = number(&v["id"])?;
            if tx
                .execute(
                    "UPDATE branches SET name=$2,location=$3 WHERE id=$1",
                    &[&id, &name, &location],
                )
                .await?
                == 0
            {
                return Err(bad("Unknown branch"));
            }
            id
        } else {
            tx.query_one(
                "INSERT INTO branches(name,location) VALUES($1,$2) RETURNING id",
                &[&name, &location],
            )
            .await?
            .get(0)
        };
        return store::event(tx, uid, id, &format!("Saved branch · {name}")).await;
    }
    let email = email(v)?;
    let memberships = v["memberships"]
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or(bad("Assign at least one branch"))?;
    let enabled = v["enabled"].as_bool().unwrap_or(true);
    let id = if v["id"].is_number() {
        let id = number(&v["id"])?;
        let password = if v["password"].as_str().unwrap_or("").is_empty() {
            None
        } else {
            Some(hash(v).await?)
        };
        if tx.execute("UPDATE users SET name=$2,email=$3,enabled=$4,password_hash=coalesce($5,password_hash) WHERE id=$1 AND NOT admin",&[&id,&name,&email,&enabled,&password]).await?==0{return Err(denied())}
        tx.execute("DELETE FROM sessions WHERE uid=$1", &[&id])
            .await?;
        tx.execute("DELETE FROM memberships WHERE uid=$1", &[&id])
            .await?;
        id
    } else {
        let password = hash(v).await?;
        tx.query_one(
            "INSERT INTO users(name,email,password_hash,enabled) VALUES($1,$2,$3,$4) RETURNING id",
            &[&name, &email, &password, &enabled],
        )
        .await?
        .get(0)
    };
    for m in memberships {
        let branch = number(&m["branch"])?;
        let role = field(m, "role")?;
        if !ROLES.contains(&role.as_str()) {
            return Err(bad("Unknown role"));
        }
        tx.execute(
            "INSERT INTO memberships VALUES($1,$2,$3)",
            &[&id, &branch, &role],
        )
        .await?;
    }
    let summary = memberships
        .iter()
        .map(|m| format!("branch {} · {}", m["branch"], m["role"].as_str().unwrap()))
        .collect::<Vec<_>>()
        .join(", ");
    let status = if enabled { "active" } else { "disabled" };
    let msg = format!("Saved {name} · {status} · {summary}");
    tx.execute("INSERT INTO events(branch,actor,time,description,admin_only) VALUES($1,$2,$3::text::timestamp,$4,true)",&[&b,&uid,&now(),&msg]).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roles_only_allow_their_workflow_stages() {
        for (role, stages, booking) in [
            ("Administrator", "0123456", true),
            ("Manager", "0123456", true),
            ("Dispatcher", "01", true),
            ("Weighbridge", "23", false),
            ("Sorter", "45", false),
            ("Finance", "6", false),
            ("Viewer", "", false),
            ("HR", "", false),
            ("Payroll", "", false),
            ("Compliance", "", false),
            ("Unknown", "", false),
        ] {
            for i in 0..7 {
                assert_eq!(
                    allowed(role, "advance", Some(i)),
                    stages.contains(&i.to_string())
                );
            }
            for action in ["book", "vehicle"] {
                assert_eq!(allowed(role, action, None), booking);
            }
            assert!(!allowed(role, "unknown", None));
        }
    }
}
