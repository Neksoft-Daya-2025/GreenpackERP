use super::*;
use deadpool_postgres::Transaction;
use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};

fn digest(h: &HeaderMap) -> Vec<u8> {
    auth::cookie_digest(h, &secure::prefix("gp_portal="))
}
fn unauth() -> Error {
    Error(
        StatusCode::UNAUTHORIZED,
        "Sign in to the customer portal".into(),
    )
}
fn text(v: &Value, k: &str) -> Result<String> {
    v[k].as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 2000)
        .map(String::from)
        .ok_or(bad("Enter 1 to 2,000 characters"))
}
async fn log(tx: &Transaction<'_>, p: i32, uid: Option<i32>, s: &str) -> Result<()> {
    tx.execute(
        "INSERT INTO crm_history(party,actor,details) VALUES($1,$2,$3)",
        &[&p, &uid, &s],
    )
    .await?;
    Ok(())
}
pub async fn login(
    State(pool): State<Pool>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Response> {
    let mut db = pool.get().await?;
    let tx = db.transaction().await?;
    tx.execute(
        "DELETE FROM portal_sessions WHERE expires<=now() OR digest=$1",
        &[&digest(&h)],
    )
    .await?;
    let cookie = if v["action"] == "logout" {
        "gp_portal=; Path=/portal; HttpOnly; SameSite=Strict; Max-Age=0".into()
    } else {
        let email = auth::email(&v)?;
        let key = format!("portal {email}");
        tx.execute(
            "DELETE FROM attempts WHERE email=$1 AND started<now()-interval '15 minutes'",
            &[&key],
        )
        .await?;
        let tries:i32=tx.query_one("INSERT INTO attempts VALUES($1,1,now()) ON CONFLICT(email) DO UPDATE SET failures=attempts.failures+1 RETURNING failures",&[&key]).await?.get(0);
        if tries > 6 {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                "Try again in 15 minutes".into(),
            ));
        }
        let r = tx
            .query_opt(
                "SELECT party,secret FROM crm_clients WHERE email=$1 AND enabled FOR UPDATE",
                &[&email],
            )
            .await?;
        let hash=r.as_ref().map(|r|r.get(1)).unwrap_or_else(||"$argon2id$v=19$m=19456,t=2,p=1$MTIzNDU2Nzg5MDEyMzQ1Ng$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".to_owned());
        if !auth::verify(v["password"].as_str().unwrap_or_default().to_owned(), hash).await
            || r.is_none()
        {
            tx.commit().await?;
            return Err(Error(
                StatusCode::UNAUTHORIZED,
                "Incorrect email or password".into(),
            ));
        }
        let p: i32 = r.unwrap().get(0);
        tx.execute("DELETE FROM attempts WHERE email=$1", &[&key])
            .await?;
        let mut rnd = [0u8; 32];
        OsRng.fill_bytes(&mut rnd);
        let token = rnd.iter().map(|n| format!("{n:02x}")).collect::<String>();
        tx.execute(
            "INSERT INTO portal_sessions(digest,party) VALUES($1,$2)",
            &[&Sha256::digest(token.as_bytes()).to_vec(), &p],
        )
        .await?;
        format!("gp_portal={token}; Path=/portal; HttpOnly; SameSite=Strict; Max-Age=28800")
    };
    tx.commit().await?;
    Ok((
        [(header::SET_COOKIE, secure::cookie(cookie))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
async fn read(tx: &Transaction<'_>, b: i32, p: Option<i32>, full: bool) -> Result<Value> {
    Ok(tx
        .query_one(include_str!("crm.sql"), &[&b, &p, &full])
        .await?
        .get(0))
}
pub async fn snapshot(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    let full = finance::access(role);
    if !full && role != "Dispatcher" {
        return Ok(Value::Null);
    }
    let mut state = read(tx, b, None, full).await?;
    state["manage"] = json!(finance::manager(role));
    state["finance"] = json!(full);
    state["dispatch"] = json!(role != "Finance");
    Ok(state)
}
async fn message(tx: &Transaction<'_>, p: i32, uid: Option<i32>, v: &Value) -> Result<String> {
    let fresh = v["action"] == "complaint";
    let id = if fresh {
        tx.query_one(
            "INSERT INTO crm_cases(party,subject) VALUES($1,$2) RETURNING id",
            &[&p, &field(v, "subject")?],
        )
        .await?
        .get(0)
    } else {
        number(&v["id"])?
    };
    let old: String = tx
        .query_opt(
            "SELECT status FROM crm_cases WHERE party=$1 AND id=$2 FOR UPDATE",
            &[&p, &id],
        )
        .await?
        .ok_or(denied())?
        .get(0);
    let status = if fresh {
        "Open".into()
    } else if uid.is_some() {
        let s = field(v, "status")?;
        if !matches!(s.as_str(), "Investigating" | "Resolved") || old == "Closed" {
            return Err(bad("Check complaint status"));
        }
        s
    } else if v["close"] == true {
        if old != "Resolved" {
            return Err(bad("Only resolved cases can be closed"));
        }
        "Closed".into()
    } else if old == "Investigating" {
        old
    } else {
        "Open".into()
    };
    tx.execute(
        "UPDATE crm_cases SET status=$2,updated=now() WHERE id=$1",
        &[&id, &status],
    )
    .await?;
    if uid.is_some() && !fresh && v["follow_up"].as_str().is_some_and(|s| !s.is_empty()) {
        let follow = field(v,"follow_up")?;
        chrono::NaiveDate::parse_from_str(&follow,"%Y-%m-%d").map_err(|_| bad("Check follow-up date"))?;
        tx.execute("UPDATE crm_cases SET follow_up=$2::text::date WHERE id=$1", &[&id,&follow]).await?;
    }
    tx.execute(
        "INSERT INTO crm_messages(ticket,actor,body,status) VALUES($1,$2,$3,$4)",
        &[&id, &uid, &text(v, "body")?, &status],
    )
    .await?;
    Ok(format!("Complaint #{id} · {status}"))
}
pub async fn portal(pool: Pool, h: HeaderMap, input: Option<Value>) -> Result<Json<Value>> {
    let mut db = pool.get().await?;
    let tx = db.transaction().await?;
    let key = digest(&h);
    let row=tx.query_opt("SELECT c.branch,c.party,c.temporary FROM crm_clients c JOIN portal_sessions s USING(party) WHERE c.enabled AND s.digest=$1 AND s.expires>now() FOR UPDATE OF c",&[&key]).await?.ok_or(unauth())?;
    let (b, p, mut temporary): (i32, i32, bool) = (row.get(0), row.get(1), row.get(2));
    // Recheck after waiting for a concurrent password reset.
    if tx
        .query_opt(
            "SELECT FROM portal_sessions WHERE digest=$1 AND party=$2",
            &[&key, &p],
        )
        .await?
        .is_none()
    {
        return Err(unauth());
    }
    if let Some(v) = input {
        let action = field(&v, "action")?;
        if temporary && action != "password" {
            return Err(denied());
        }
        let id = || number(&v["id"]);
        let msg = match action.as_str() {
            "password" => {
                let hash: String = tx
                    .query_one("SELECT secret FROM crm_clients WHERE party=$1", &[&p])
                    .await?
                    .get(0);
                if v["current"] == v["password"]
                    || !auth::verify(v["current"].as_str().unwrap_or_default().into(), hash).await
                {
                    return Err(bad(
                        "Check current password and use a different new password",
                    ));
                }
                tx.execute(
                    "UPDATE crm_clients SET temporary=false,secret=$2 WHERE party=$1",
                    &[&p, &auth::hash(&v).await?],
                )
                .await?;
                tx.execute(
                    "DELETE FROM portal_sessions WHERE party=$1 AND digest<>$2",
                    &[&p, &key],
                )
                .await?;
                temporary = false;
                "Changed portal password".into()
            }
            "accept" => {
                if v["confirmed"]!=true||tx.execute("UPDATE crm_contracts SET accepted=now() WHERE id=$1 AND party=$2 AND accepted IS NULL AND ended IS NULL AND ends>=(now() AT TIME ZONE 'Europe/Bucharest')::date",&[&id()?,&p]).await?!=1{return Err(bad("Contract unavailable or already accepted"))}
                format!("Accepted contract #{}", id()?)
            }
            "request" => {
                let at = field(&v, "time")?;
                NaiveDateTime::parse_from_str(&at, "%Y-%m-%dT%H:%M")
                    .map_err(|_| bad("Invalid pickup time"))?;
                let kg = number(&v["kg"])?;
                if kg > 1_000_000 {
                    return Err(bad("Check estimated weight"));
                }
                let r=tx.query_opt("INSERT INTO crm_requests(party,contract,requested,kg,note) SELECT party,id,$3::text::timestamp,$4,$5 FROM crm_contracts WHERE party=$1 AND id=$2 AND accepted IS NOT NULL AND ended IS NULL AND $3::text::date BETWEEN starts AND ends AND $3::text::timestamp>now() AT TIME ZONE 'Europe/Bucharest' RETURNING crm_requests.id",&[&p,&id()?,&at,&kg,&field(&v,"note")?]).await?.ok_or(bad("Choose a future time within an accepted contract"))?;
                format!("Requested collection #{}", r.get::<_, i32>(0))
            }
            "cancel" => {
                if tx.execute("UPDATE crm_requests SET status='Cancelled' WHERE id=$1 AND party=$2 AND status='Pending'",&[&id()?,&p]).await?!=1{return Err(bad("Only pending requests can be cancelled"))}
                format!("Cancelled collection #{}", id()?)
            }
            "complaint" | "reply" => message(&tx, p, None, &v).await?,
            "transfer" => {
                let amount = v["amount"]
                    .as_i64()
                    .filter(|n| *n > 0)
                    .ok_or(bad("Enter a positive amount"))?;
                let day = field(&v, "day")?;
                day.parse::<chrono::NaiveDate>()
                    .map_err(|_| bad("Check transfer date"))?;
                let r=tx.query_opt("INSERT INTO crm_transfers(party,document,amount,reference,day)
 SELECT party,id,$3::bigint,$4,$5::text::date FROM crm_invoices d WHERE d.id=$1 AND d.party=$2 AND $5::text::date BETWEEN d.issued AND (now() AT TIME ZONE 'Europe/Bucharest')::date AND $3::bigint<=d.outstanding-coalesce((SELECT sum(amount) FROM crm_transfers WHERE document=d.id AND payment IS NULL AND declined IS NULL),0) RETURNING id",&[&id()?,&p,&amount,&field(&v,"reference")?,&day]).await?.ok_or(bad("Check invoice balance, pending transfers and date"))?;
                format!("Reported bank transfer #{}", r.get::<_, i32>(0))
            }
            _ => return Err(denied()),
        };
        log(&tx, p, None, &msg).await?;
    }
    let state = if temporary {
        json!({"temporary":true})
    } else {
        read(&tx, b, Some(p), true).await?
    };
    tx.commit().await?;
    Ok(Json(state))
}

pub async fn staff(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<()> {
    let action = field(v, "action")?;
    let manager = finance::manager(role);
    let money = finance::access(role);
    if !money && role != "Dispatcher" {
        return Err(denied());
    }
    let p = number(&v["party"])?;
    let id = || number(&v["id"]);
    if action == "crm_enrol" && manager {
        let email = auth::email(v)?;
        let hash = auth::hash(v).await?;
        if tx
            .execute(
                "INSERT INTO crm_clients(party,branch,contact,phone,email,secret)
 SELECT p.id,p.branch,$3,$4,$5,$6 FROM parties p JOIN finance_profiles f USING(branch)
 WHERE p.branch=$1 AND p.id=$2 AND p.details->>'type' IN ('Both','Customer')",
                &[
                    &b,
                    &p,
                    &field(v, "contact")?,
                    &field(v, "phone")?,
                    &email,
                    &hash,
                ],
            )
            .await?
            != 1
        {
            return Err(bad("Choose a customer and configure the Finance profile"));
        }
        return log(tx, p, Some(uid), "Activated portal account").await;
    }
    let account=tx.query_opt("SELECT details->>'name',enabled FROM crm_clients c JOIN parties p ON p.id=c.party WHERE c.branch=$1 AND c.party=$2 FOR UPDATE OF c",&[&b,&p]).await?.ok_or(denied())?;
    let msg = match action.as_str() {
        "crm_intake" if money => {
            let source = field(v,"source")?;
            if !matches!(source.as_str(),"Email"|"Phone"|"Written") {
                return Err(bad("Choose a complaint source"));
            }
            let reference = field(v,"reference")?;
            let unit = if v["unit"].is_null() || v["unit"] == "" {
                None
            } else {
                let id = number(&v["unit"])?;
                if tx.query_opt("SELECT id FROM units WHERE branch=$1 AND id=$2 AND batch IS NULL", &[&b,&id]).await?.is_none() {
                    return Err(bad("Choose a bale in this branch"));
                }
                Some(id)
            };
            let follow = field(v,"follow_up")?;
            chrono::NaiveDate::parse_from_str(&follow,"%Y-%m-%d").map_err(|_| bad("Check follow-up date"))?;
            let id:i32 = tx.query_one("INSERT INTO crm_cases(party,subject,source,reference,unit,follow_up) VALUES($1,$2,$3,$4,$5,$6::text::date) RETURNING id",
                &[&p,&field(v,"subject")?,&source,&reference,&unit,&follow]).await?.get(0);
            tx.execute("INSERT INTO crm_messages(ticket,actor,body,status) VALUES($1,$2,$3,'Open')", &[&id,&uid,&text(v,"body")?]).await?;
            format!("Recorded {source} complaint #{id}")
        }
        "crm_profile" if manager => {
            tx.execute(
                "UPDATE crm_clients SET contact=$2,phone=$3 WHERE party=$1",
                &[&p, &field(v, "contact")?, &field(v, "phone")?],
            )
            .await?;
            "Updated customer contact".into()
        }
        "crm_note" if money => format!("Staff note · {}", text(v, "body")?),
        "crm_reset" | "crm_disable" if manager => {
            if action == "crm_reset" {
                tx.execute("UPDATE crm_clients SET secret=$2,temporary=true,enabled=true,email=$3 WHERE party=$1",&[&p,&auth::hash(v).await?,&auth::email(v)?]).await?;
            } else {
                tx.execute("UPDATE crm_clients SET enabled=false WHERE party=$1", &[&p])
                    .await?;
            }
            tx.execute("DELETE FROM portal_sessions WHERE party=$1", &[&p])
                .await?;
            if action == "crm_reset" {
                "Reset portal credentials".into()
            } else {
                "Disabled portal access".into()
            }
        }
        "crm_contract" if manager => {
            let start = field(v, "starts")?;
            let end = field(v, "ends")?;
            let date = |s: &str| {
                s.parse::<chrono::NaiveDate>()
                    .map_err(|_| bad("Invalid contract date"))
            };
            let rate = number(&v["rate"])?;
            if date(&start)? > date(&end)? || rate > 1000000 {
                return Err(bad("Check contract dates and rate"));
            }
            let reference = field(v, "reference")?;
            tx.execute("INSERT INTO crm_contracts(party,reference,starts,ends,site,material,rate,terms) VALUES($1,$2,$3::text::date,$4::text::date,$5,$6,$7,$8)",&[&p,&reference,&start,&end,&field(v,"site")?,&field(v,"material")?,&rate,&text(v,"terms")?]).await?;
            format!("Offered contract {reference}")
        }
        "crm_end" if manager => {
            let why = field(v, "reason")?;
            if tx
                .execute(
                    "UPDATE crm_contracts SET ended=$3 WHERE party=$1 AND id=$2 AND ended IS NULL",
                    &[&p, &id()?, &why],
                )
                .await?
                != 1
            {
                return Err(bad("Contract unavailable"));
            }
            tx.execute("UPDATE crm_requests SET status='Declined',reply=$2 WHERE contract=$1 AND status='Pending'",&[&id()?,&why]).await?;
            format!("Ended contract #{} · {why}", id()?)
        }
        "crm_accept" | "crm_decline" if manager || role == "Dispatcher" => {
            let row=tx.query_opt("SELECT k.site,k.rate,to_char(r.requested,'YYYY-MM-DD\"T\"HH24:MI'),r.kg,r.requested>now() AT TIME ZONE 'Europe/Bucharest' FROM crm_requests r JOIN crm_contracts k ON k.id=r.contract WHERE r.party=$1 AND r.id=$2 AND r.status='Pending' AND k.ended IS NULL FOR UPDATE OF r",&[&p,&id()?]).await?.ok_or(bad("Request unavailable"))?;
            if action == "crm_decline" {
                tx.execute(
                    "UPDATE crm_requests SET status='Declined',reply=$2 WHERE id=$1",
                    &[&id()?, &field(v, "reason")?],
                )
                .await?;
                format!("Declined request #{}", id()?)
            } else {
                let plate = field(v, "plate")?;
                if !row.get::<_, bool>(4)
                    || tx
                        .query_opt(
                            "SELECT FROM fleet WHERE branch=$1 AND plate=$2 AND capacity>=$3",
                            &[&b, &plate, &row.get::<_, i32>(3)],
                        )
                        .await?
                        .is_none()
                {
                    return Err(bad("Check requested time and truck capacity"));
                }
                store::operate(tx,b,uid,json!({"action":"book","plate":plate,"customer":account.get::<_,String>(0),"site":row.get::<_,String>(0),"rate":row.get::<_,i32>(1),"time":row.get::<_,String>(2)})).await?;
                let load: i32 = tx
                    .query_one("SELECT currval('loads_id_seq')::int", &[])
                    .await?
                    .get(0);
                tx.execute(
                    "UPDATE crm_requests SET status='Booked',load_id=$2 WHERE id=$1",
                    &[&id()?, &load],
                )
                .await?;
                format!("Booked GP-{load} · request #{}", id()?)
            }
        }
        "crm_reply" if money => message(tx, p, Some(uid), v).await?,
        "crm_verify" | "crm_reject" if money => {
            let r=tx.query_opt("SELECT document,amount,day::text FROM crm_transfers WHERE party=$1 AND id=$2 AND declined IS NULL AND payment IS NULL FOR UPDATE",&[&p,&id()?]).await?.ok_or(bad("Transfer unavailable"))?;
            if action == "crm_reject" {
                tx.execute(
                    "UPDATE crm_transfers SET declined=$2 WHERE id=$1",
                    &[&id()?, &field(v, "reason")?],
                )
                .await?;
                format!("Rejected transfer #{}", id()?)
            } else {
                let bank = number(&v["bank"])?;
                let day:String=tx.query_opt("SELECT day::text FROM bank_lines WHERE branch=$1 AND id=$2 AND amount=$3 AND day>=$4::text::date AND day<=(now() AT TIME ZONE 'Europe/Bucharest')::date AND NOT EXISTS(SELECT FROM bank_matches WHERE entry=$2)",&[&b,&bank,&r.get::<_,i64>(1),&r.get::<_,String>(2)]).await?.ok_or(bad("Choose an unmatched bank credit of the same amount on or after the transfer"))?.get(0);
                finance::apply(tx,b,uid,role,&json!({"action":"fin_payment","id":r.get::<_,i32>(0),"amount":r.get::<_,i64>(1),"issued":day,"method":"Bank","reference":format!("Portal {} · bank {bank}",id()?)})).await?;
                let payment: i32 = tx
                    .query_one("SELECT currval('settlements_id_seq')::int", &[])
                    .await?
                    .get(0);
                finance::apply(
                    tx,
                    b,
                    uid,
                    role,
                    &json!({"action":"fin_match","id":bank,"payment":payment}),
                )
                .await?;
                tx.execute(
                    "UPDATE crm_transfers SET payment=$2 WHERE id=$1",
                    &[&id()?, &payment],
                )
                .await?;
                format!("Verified transfer #{} · receipt {payment}", id()?)
            }
        }
        _ => return Err(denied()),
    };
    log(tx, p, Some(uid), &msg).await
}
