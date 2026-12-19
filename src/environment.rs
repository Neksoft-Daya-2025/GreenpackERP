use super::*;
use chrono::{Datelike, Months, NaiveDate};
use deadpool_postgres::Transaction;
use std::sync::LazyLock;

#[derive(Deserialize)]
struct Code {
    code: String,
    name: String,
    since: Option<String>,
    until: Option<String>,
}
static LIST: LazyLock<Vec<Code>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../static/waste.json")).expect("Waste catalogue")
});
fn lookup(code: &str, date: &str) -> Result<&'static Code> {
    LIST.iter()
        .find(|r| {
            r.code == code
                && r.since.as_deref().is_none_or(|x| date >= x)
                && r.until.as_deref().is_none_or(|x| date <= x)
        })
        .ok_or(bad("Check the waste code, hazard star and applicable date"))
}
fn codes(v: &Value) -> Result<Value> {
    let list = v["codes"]
        .as_array()
        .filter(|l| !l.is_empty() && l.len() <= 1000)
        .ok_or(bad("Specify the permitted codes"))?;
    if list.iter().any(|k| !LIST.iter().any(|row| row.code == *k)) {
        return Err(bad("Unknown waste code or missing hazard star"));
    }
    Ok(json!(list))
}
fn date(v: &Value, k: &str) -> Result<NaiveDate> {
    let raw = field(v, k)?;
    NaiveDate::parse_from_str(&raw, "%Y-%m-%d")
        .ok()
        .filter(|d| d.to_string() == raw && (1900..=2200).contains(&d.year()))
        .ok_or(bad("Check calendar date"))
}
fn id(v: &Value, k: &str) -> Result<i32> {
    number(&v[k])
}
fn optional(v: &Value, k: &str) -> Result<Option<i32>> {
    if v[k].is_null() {
        Ok(None)
    } else {
        Ok(Some(id(v, k)?))
    }
}
fn changed(n: u64) -> Result<()> {
    if n != 1 {
        return Err(bad("Check the branch, reference and current status"));
    }
    Ok(())
}
fn editor(role: &str) -> bool {
    finance::manager(role) || role == "Compliance"
}
pub async fn snapshot(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    if !editor(role) && !matches!(role, "Dispatcher" | "Finance" | "Sorter") {
        return Ok(Value::Null);
    }
    let money = editor(role) || role == "Finance";
    let mut state: Value = tx
        .query_one(include_str!("environment.sql"), &[&b, &money])
        .await?
        .get(0);
    state["edit"] = json!(editor(role));
    state["manage"] = json!(finance::manager(role));
    state["money"] = json!(money);
    Ok(state)
}
pub async fn check_pickup(tx: &Transaction<'_>, b: i32, load: i32) -> Result<()> {
    if tx.query_opt("SELECT FROM env_sites WHERE branch=$1 AND strict AND NOT EXISTS(
 SELECT FROM env_docs d JOIN env_permits p ON p.id=d.permit WHERE d.branch=$1 AND d.load_id=$2 AND d.cancelled IS NULL AND d.day=(now() AT TIME ZONE 'Europe/Bucharest')::date AND p.suspended IS NULL AND d.day<=p.review AND (p.expires IS NULL OR d.day<=p.expires))",&[&b,&load]).await?.is_some(){return Err(bad("Prepare today's transport document and check the permit in Compliance before pickup"));}
    Ok(())
}
pub async fn check_shipment(tx: &Transaction<'_>, b: i32, ship: i32) -> Result<()> {
    if tx.query_opt("SELECT FROM shipments s JOIN env_sites e ON e.branch=s.branch JOIN shipment_items i ON i.shipment=s.id
 WHERE s.branch=$1 AND s.id=$2 AND e.strict AND NOT EXISTS(
 SELECT FROM env_docs d JOIN env_permits p ON p.id=d.permit WHERE d.branch=s.branch AND d.unit=i.unit AND d.kg=i.kg AND d.manifest=s.manifest AND d.party=s.buyer AND d.address=s.destination AND d.vehicle=s.vehicle AND d.cancelled IS NULL AND d.day=(s.shipped AT TIME ZONE 'Europe/Bucharest')::date AND p.suspended IS NULL AND d.day<=p.review AND (p.expires IS NULL OR d.day<=p.expires)) LIMIT 1",&[&b,&ship]).await?.is_some(){return Err(bad("Prepare a matching permit-backed document per stock item in Compliance. Check today's date, manifest, kg, buyer, address and vehicle"));}
    Ok(())
}
async fn permit(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let issued = date(v, "issued")?;
    let review = date(v, "review")?;
    let end = if v["expires"].as_str().unwrap_or("").is_empty() {
        None
    } else {
        Some(date(v, "expires")?)
    };
    let reference = field(v, "reference")?;
    let scope = field(v, "scope")?;
    if review <= issued
        || end.is_some_and(|x| x < issued)
        || !matches!(scope.as_str(), "Inbound" | "Outbound" | "Both")
    {
        return Err(bad("Check scope and permit dates"));
    }
    tx.execute("INSERT INTO env_permits(branch,reference,authority,site,issued,expires,review,codes,scope,owner_name,actor) VALUES($1,$2,$3,$4,$5::text::date,$6::text::date,$7::text::date,$8,$9,$10,$11)",&[&b,&reference,&field(v,"authority")?,&field(v,"site")?,&issued.to_string(),&end.map(|x|x.to_string()),&review.to_string(),&codes(v)?,&scope,&field(v,"owner")?,&uid]).await?;
    Ok(format!("Registered permit {reference}"))
}
async fn document(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let code = field(v, "code")?.replace(' ', "");
    let day = date(v, "day")?.to_string();
    let entry = lookup(&code, &day)?;
    let reference = field(v, "reference")?;
    let permit = id(v, "permit")?;
    let load = optional(v, "load")?;
    let unit = optional(v, "unit")?;
    if load.is_some() == unit.is_some() {
        return Err(bad("Choose one load or outbound stock item"));
    }
    let scope = if load.is_some() {
        "Inbound"
    } else {
        "Outbound"
    };
    let p:Value=tx.query_opt("SELECT to_jsonb(p) FROM env_permits p WHERE branch=$1 AND id=$2 AND suspended IS NULL AND issued<=$3::text::date AND review>=$3::text::date AND (expires IS NULL OR expires>=$3::text::date) AND scope IN ('Both',$4) AND codes ? $5",&[&b,&permit,&day,&scope,&code]).await?.ok_or(bad("No active permit for this site, code, direction and date"))?.get(0);
    let purpose = field(v, "purpose")?;
    if !matches!(
        purpose.as_str(),
        "Colectare" | "Stocare temporară" | "Tratare" | "Valorificare" | "Eliminare"
    ) {
        return Err(bad("Check destination operation"));
    }
    let mut data = json!({"mode":"Rutier","permit":p["reference"],"site":p["site"],"expires":p["expires"],"review":p["review"],"purpose":purpose});
    for k in [
        "carrier",
        "delegate",
        "licence",
        "otherPermit",
        "route",
        "basis",
        "operation",
        "organisation",
        "frequency",
    ] {
        data[k] = json!(field(v, k)?);
    }
    for k in ["licenceEnd", "otherEnd"] {
        if k == "otherEnd" && v[k].as_str().unwrap_or("").is_empty() {
            continue;
        }
        let end = date(v, k)?.to_string();
        if end < day {
            return Err(bad("Licence or partner permit expired on movement date"));
        }
        data[k] = json!(end);
    }
    if code.ends_with('*') {
        for k in ["hp", "approval", "hazardForm", "emergency"] {
            data[k] = json!(field(v, k)?);
        }
    }
    let (manifest, kg, vehicle, party, address): (Option<String>, i32, String, String, String) =
        if let Some(id) = load {
            let l = tx
                .query_opt(
                    "SELECT CASE WHEN stage>=4 THEN gross-tare ELSE 0 END,plate,customer,site,received::date::text FROM loads WHERE branch=$1 AND id=$2 FOR SHARE",
                    &[&b, &id],
                )
                .await?
                .ok_or(bad("Unknown load"))?;
            let actual: i32 = l.get(0);
            if l.get::<_, Option<String>>(4)
                .is_some_and(|arrival| arrival < day)
            {
                return Err(bad("Loading cannot follow the recorded receipt"));
            }
            (
                None,
                if actual > 0 {
                    actual
                } else {
                    number(&v["kg"])?
                },
                l.get(1),
                l.get(2),
                l.get(3),
            )
        } else {
            let manifest = field(v, "manifest")?;
            if let Some(s)=tx.query_opt("SELECT i.kg,s.vehicle,s.buyer,s.destination FROM shipments s LEFT JOIN shipment_items i ON i.shipment=s.id AND i.unit=$3 WHERE s.branch=$1 AND s.manifest=$2 AND s.legacy_load IS NULL AND (s.shipped AT TIME ZONE 'Europe/Bucharest')::date=$4::text::date",&[&b,&manifest,&unit,&day]).await?{
 (Some(manifest),s.get::<_,Option<i32>>(0).ok_or(bad("Item is absent from this dispatch"))?,s.get(1),s.get(2),s.get(3))
 }else{
 let kg=number(&v["kg"])?;
 if tx.query_opt("SELECT FROM stock WHERE branch=$1 AND id=$2 AND remaining>=$3 AND hold='' AND (batch IS NOT NULL OR remaining=$3) AND NOT EXISTS(SELECT FROM shipments WHERE branch=$1 AND manifest=$4)",&[&b,&unit,&kg,&manifest]).await?.is_none(){return Err(bad("Check manifest, dispatch date, quantity and available stock"));}
 (Some(manifest),kg,field(v,"vehicle")?,field(v,"party")?,field(v,"address")?)
 }
        };
    tx.execute("INSERT INTO env_docs(branch,permit,reference,code,description,day,load_id,unit,manifest,kg,vehicle,party,address,data,actor) VALUES($1,$2,$3,$4,$5,$6::text::date,$7,$8,$9,$10,$11,$12,$13,$14,$15)",&[&b,&permit,&reference,&code,&entry.name,&day,&load,&unit,&manifest,&kg,&vehicle,&party,&address,&data,&uid]).await?;
    Ok(format!("Transport {reference} · {code}"))
}
async fn credit(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value, today: &str) -> Result<String> {
    let target = id(v, "target")?;
    let doc = id(v, "doc")?;
    let kg = id(v, "kg")?;
    let day = date(v, "day")?.to_string();
    let op = field(v, "operation")?;
    if day.as_str() > today || !matches!(op.as_str(), "R3" | "R4" | "R5") {
        return Err(bad("Check recycling date and operation"));
    }
    let evidence = field(v, "evidence")?;
    let n=tx.execute("INSERT INTO env_recycled(branch,target,doc,kg,day,evidence,operation,actor)
 SELECT $1,$2,$3,$4,$5::text::date,$6,$7,$8 FROM env_movements d JOIN env_targets t ON t.branch=d.branch
 WHERE d.branch=$1 AND t.id=$2 AND d.id=$3 AND d.cancelled IS NULL AND d.proof IS NOT NULL AND d.receipt IS NOT NULL AND d.confirmed<=$5::text::date AND d.data->>'purpose'='Valorificare' AND t.codes ? d.code AND t.year=extract(year from $5::text::date)
 AND d.actual>=$4::int+coalesce((SELECT sum(kg) FROM env_recycled WHERE doc=$3),0)",&[&b,&target,&doc,&kg,&day,&evidence,&op,&uid]).await?;
    if n != 1 {
        return Err(bad(
            "Check confirmed recovery, delivery receipt, target year, code and unclaimed kg",
        ));
    }
    Ok(format!("Recycling evidence {evidence} · {kg} kg"))
}
async fn afm(
    tx: &Transaction<'_>,
    b: i32,
    uid: i32,
    v: &Value,
    today: &str,
    manager: bool,
) -> Result<String> {
    let period = date(v, "period")?;
    if period.day() != 1 || period.to_string().as_str() > today {
        return Err(bad("Choose a reporting month through today"));
    }
    let period = period.to_string();
    if tx
        .query_opt(
            "SELECT FROM env_returns WHERE branch=$1 AND period=$2::text::date",
            &[&b, &period],
        )
        .await?
        .is_some()
    {
        return Err(bad("AFM period already recorded"));
    }
    let reference = field(v, "reference")?;
    if v["action"] == "env_file" {
        if !manager {
            return Err(denied());
        }
        if period[..7] >= today[..7] {
            return Err(bad("Select a completed month"));
        }
        let total:i64=tx.query_one("SELECT coalesce(sum(amount),0)::bigint FROM env_afm WHERE branch=$1 AND period=$2::text::date",&[&b,&period]).await?.get(0);
        if v["total"] != total {
            return Err(bad("Review the current AFM amount"));
        }
        tx.execute("INSERT INTO env_returns(branch,period,receipt,actor,total) VALUES($1,$2::text::date,$3,$4,$5)",&[&b,&period,&reference,&uid,&total]).await?;
        return Ok("Recorded external AFM receipt".into());
    }
    let category = field(v, "category")?;
    let bill = optional(v, "bill")?;
    let rate = id(v, "rate")?;
    let basis = v["basis"]
        .as_i64()
        .filter(|n| *n > 0 && *n <= 100_000_000_000_000)
        .ok_or(bad("Check basis"))?;
    let amount = match category.as_str() {
        "Waste purchase" if rate == 200 => {
            if let Some(bill) = bill {
                if tx.query_opt("SELECT FROM documents d WHERE branch=$1 AND id=$2 AND kind='Bill' AND firm->>'country'='RO' AND issued<$3::text::date+interval '1 month' AND base+coalesce((SELECT sum(base) FROM corrections WHERE document=d.id),0)>=$4::bigint",&[&b,&bill,&period,&basis]).await?.is_none(){return Err(bad("Check branch, bill date and net eligible amount"));}
            }
            (basis + 25) / 50
        }
        "Per kg" if bill.is_none() && rate <= 1000000 && basis <= 1_000_000_000 => {
            basis * i64::from(rate)
        }
        "Adjustment" if bill.is_none() && rate == 1 => {
            if v["negative"] == true {
                -basis
            } else {
                basis
            }
        }
        _ => return Err(bad("Check AFM category and rate")),
    };
    tx.execute("INSERT INTO env_afm(branch,period,category,reference,basis,rate,amount,memo,bill,actor) VALUES($1,$2::text::date,$3,$4,$5,$6,$7,$8,$9,$10)",&[&b,&period,&category,&reference,&basis,&rate,&amount,&field(v,"memo")?,&bill,&uid]).await?;
    Ok("Added AFM worksheet entry".into())
}
pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<()> {
    let manager = finance::manager(role);
    let action = field(v, "action")?;
    if !(editor(role) || role == "Finance" && action == "env_afm") {
        return Err(denied());
    }
    let today: String = tx
        .query_one(
            "SELECT to_char(now() AT TIME ZONE 'Europe/Bucharest','YYYY-MM-DD')",
            &[],
        )
        .await?
        .get(0);
    let msg = match action.as_str() {
        "env_strict" if manager => {
            let strict = v["strict"]
                .as_bool()
                .ok_or(bad("Choose transport controls"))?;
            tx.execute("INSERT INTO env_sites VALUES($1,$2) ON CONFLICT(branch) DO UPDATE SET strict=excluded.strict",&[&b,&strict]).await?;
            format!("Mandatory transport checks · {strict}")
        }
        "env_permit" => permit(tx, b, uid, v).await?,
        "env_review" => {
            let permit = id(v, "id")?;
            let next = date(v, "review")?.to_string();
            let proof = field(v, "proof")?;
            if next <= today {
                return Err(bad("Choose a future review date"));
            }
            changed(tx.execute("UPDATE env_permits SET review=$3::text::date WHERE branch=$1 AND id=$2 AND review<$3::text::date AND suspended IS NULL",&[&b,&permit,&next]).await?)?;
            tx.execute("INSERT INTO env_actions(branch,title,regulator,owner_name,due,months,permit,proof,completed,actor,closed_by) SELECT branch,'Annual endorsement','Environment',owner_name,$3::text::date,0,id,$4,$3::text::date,$5,$5 FROM env_permits WHERE id=$1 AND branch=$2",&[&permit,&b,&today,&proof,&uid]).await?;
            format!("Permit {permit} · review extended to {next}")
        }
        "env_suspend" if manager => {
            let permit = id(v, "id")?;
            changed(tx.execute("UPDATE env_permits SET suspended=$3 WHERE branch=$1 AND id=$2 AND suspended IS NULL",&[&b,&permit,&field(v,"reason")?]).await?)?;
            format!("Suspended permit {permit}")
        }
        "env_doc" => document(tx, b, uid, v).await?,
        "env_cancel" => {
            let doc = id(v, "id")?;
            changed(tx.execute("UPDATE env_docs SET cancelled=$3 WHERE branch=$1 AND id=$2 AND cancelled IS NULL AND proof IS NULL",&[&b,&doc,&field(v,"reason")?]).await?)?;
            format!("Voided transport record {doc}")
        }
        "env_confirm" => {
            let doc = id(v, "id")?;
            let day = date(v, "day")?.to_string();
            if day > today {
                return Err(bad("Confirmation date is in the future"));
            }
            changed(tx.execute("UPDATE env_docs d SET proof=$3,confirmed=$4::text::date,confirmed_by=$5 FROM env_movements m
 WHERE d.branch=$1 AND d.id=$2 AND m.id=d.id AND d.proof IS NULL AND d.cancelled IS NULL AND m.actual>0 AND d.day<=$4::text::date AND m.moved<=$4::text::date AND
 (d.load_id IS NOT NULL OR (m.actual=d.kg AND m.moved=d.day AND EXISTS(SELECT FROM shipments s WHERE s.id=m.shipment AND s.buyer=d.party AND s.vehicle=d.vehicle AND s.destination=d.address)))",&[&b,&doc,&field(v,"proof")?,&day,&uid]).await?)?;
            format!("Recorded signed transport proof {doc}")
        }
        "env_target" => {
            let year = id(v, "year")?;
            let rate = id(v, "rate")?;
            let stream = field(v, "stream")?;
            if !(2000..=2200).contains(&year) || rate > 10000 {
                return Err(bad("Check target year and percentage"));
            }
            tx.execute("INSERT INTO env_targets(branch,year,stream,codes,basis,placed,rate,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",&[&b,&year,&stream,&codes(v)?,&field(v,"basis")?,&id(v,"placed")?,&rate,&uid]).await?;
            format!("Recycling target · {year} · {stream}")
        }
        "env_credit" => credit(tx, b, uid, v, &today).await?,
        "env_task" => {
            let title = field(v, "title")?;
            let months = v["months"]
                .as_i64()
                .filter(|x| matches!(x, 0 | 1 | 3 | 6 | 12))
                .ok_or(bad("Check recurrence"))? as i32;
            let permit = optional(v, "permit")?;
            if let Some(p) = permit {
                if tx
                    .query_opt(
                        "SELECT FROM env_permits WHERE branch=$1 AND id=$2",
                        &[&b, &p],
                    )
                    .await?
                    .is_none()
                {
                    return Err(bad("Unknown permit"));
                }
            }
            tx.execute("INSERT INTO env_actions(branch,title,regulator,owner_name,due,months,permit,actor) VALUES($1,$2,$3,$4,$5::text::date,$6,$7,$8)",&[&b,&title,&field(v,"regulator")?,&field(v,"owner")?,&date(v,"due")?.to_string(),&months,&permit,&uid]).await?;
            format!("Scheduled · {title}")
        }
        "env_complete" => {
            let task = id(v, "id")?;
            let r=tx.query_opt("UPDATE env_actions SET proof=$3,completed=$4::text::date,closed_by=$5 WHERE branch=$1 AND id=$2 AND completed IS NULL RETURNING months,due::text",&[&b,&task,&field(v,"proof")?,&today,&uid]).await?.ok_or(bad("Task unavailable or already complete"))?;
            let months: i32 = r.get(0);
            if months > 0 {
                let due: NaiveDate = r
                    .get::<_, String>(1)
                    .parse()
                    .map_err(|_| bad("Invalid due date"))?;
                let next = due
                    .checked_add_months(Months::new(months as u32))
                    .ok_or(bad("Invalid next due date"))?;
                tx.execute("INSERT INTO env_actions(branch,title,regulator,owner_name,due,months,permit,actor) SELECT branch,title,regulator,owner_name,$2::text::date,months,permit,$3 FROM env_actions WHERE id=$1",&[&task,&next.to_string(),&uid]).await?;
            }
            format!("Completed compliance action {task}")
        }
        "env_afm" | "env_file" => afm(tx, b, uid, v, &today, manager).await?,
        "env_strict" | "env_suspend" => return Err(denied()),
        _ => return Err(bad("Unknown compliance action")),
    };
    store::event(tx, uid, b, &msg).await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn list_versions() {
        let before = "2026-11-08";
        let after = "2026-11-09";
        for (day, count) in [(before, 842), (after, 880)] {
            let codes: std::collections::HashSet<_> = LIST
                .iter()
                .filter_map(|r| lookup(&r.code, day).ok().map(|c| &c.code))
                .collect();
            assert_eq!(codes.len(), count);
        }
        assert!(lookup("160604", before).is_ok());
        assert!(lookup("160604", after).is_err());
        assert!(lookup("160604*", after).is_ok());
        assert!(lookup("160607*", before).is_err());
        assert!(lookup("150110", after).is_err());
        assert!(lookup("150110*", after).is_ok());
        assert!(lookup("190211*", after).is_err());
        assert!(lookup("190212*", after).is_ok());
    }
}
