use super::*;
use chrono::{Datelike, Months, NaiveDate, NaiveTime, Timelike};
use deadpool_postgres::Transaction;
mod pay;

pub async fn attendance(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    let mut result: Value = tx.query_one(include_str!("attendance.sql"), &[&b]).await?.get(0);
    result["edit"] = json!(hr_role(role));
    Ok(result)
}

async fn record_attendance(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let employee = number(&v["employee"])?;
    tx.query_one("SELECT pg_advisory_xact_lock(709,$1)", &[&employee]).await?;
    let active = tx.query_opt("SELECT id FROM employees WHERE branch=$1 AND id=$2 AND hired<=(now() AT TIME ZONE 'Europe/Bucharest')::date AND (last_day IS NULL OR last_day>=(now() AT TIME ZONE 'Europe/Bucharest')::date)", &[&b,&employee]).await?.is_some();
    if !active { return Err(bad("Employee is not active in this branch")); }
    let open = tx.query_opt("SELECT id FROM attendance WHERE branch=$1 AND employee=$2 AND departed IS NULL", &[&b,&employee]).await?;
    match (v["direction"].as_str(), open) {
        (Some("in"), None) => {
            tx.execute("INSERT INTO attendance(branch,employee,recorded_by) VALUES($1,$2,$3)", &[&b,&employee,&uid]).await?;
        }
        (Some("out"), Some(_)) => {
            tx.execute("UPDATE attendance SET departed=now() WHERE branch=$1 AND employee=$2 AND departed IS NULL", &[&b,&employee]).await?;
        }
        _ => return Err(bad("Attendance state has changed. Refresh and try again")),
    }
    Ok(format!("Attendance · employee #{employee}"))
}

fn date(v: &Value, k: &str) -> Result<NaiveDate> {
    let s = field(v, k)?;
    s.parse::<NaiveDate>()
        .ok()
        .filter(|d| d.to_string() == s && (1900..=2100).contains(&d.year()))
        .ok_or(bad("Check the calendar date"))
}
fn num(v: &Value, k: &str, max: i64) -> Result<i64> {
    v[k].as_i64()
        .filter(|n| (0..=max).contains(n))
        .ok_or(bad(&format!("Check {k}")))
}
fn change(n: u64) -> Result<()> {
    if n == 1 {
        Ok(())
    } else {
        Err(bad("Check the branch, record and current status"))
    }
}
fn holiday(d: NaiveDate) -> bool {
    // Romanian fixed holidays and the Gregorian dates of Orthodox Easter and Pentecost.
    let y = d.year();
    let a = (19 * (y % 19) + 15) % 30;
    let b = (2 * (y % 4) + 4 * (y % 7) - a + 34) % 7;
    let easter = NaiveDate::from_ymd_opt(y, 3, 22).unwrap() + Duration::days((a + b + 13) as i64);
    matches!(
        (d.month(), d.day()),
        (1, 1 | 2 | 6 | 7 | 24) | (5, 1) | (6, 1) | (8, 15) | (11, 30) | (12, 1 | 25 | 26)
    ) || matches!((d - easter).num_days(), -2 | 0 | 1 | 49 | 50)
}
fn workday(d: NaiveDate) -> bool {
    d.weekday().number_from_monday() <= 5 && !holiday(d)
}
fn days(a: NaiveDate, z: NaiveDate) -> impl Iterator<Item = NaiveDate> {
    a.iter_days().take_while(move |d| *d <= z)
}
fn first(d: NaiveDate) -> NaiveDate {
    d.with_day(1).unwrap()
}
fn last(d: NaiveDate) -> NaiveDate {
    (first(d) + Months::new(1)).pred_opt().unwrap()
}
fn hr_role(role: &str) -> bool {
    matches!(role, "Administrator" | "HR")
}
fn payroll_role(role: &str) -> bool {
    matches!(role, "Administrator" | "Payroll")
}

async fn writable(tx: &Transaction<'_>, b: i32, start: NaiveDate, end: NaiveDate) -> Result<()> {
    if start > end {
        return Err(bad("End precedes start"));
    }
    if tx.query_opt("SELECT FROM hr_runs WHERE branch=$1 AND status<>'Void' AND period<=$3::text::date AND ending>=$2::text::date LIMIT 1",&[&b,&start.to_string(),&end.to_string()]).await?.is_some(){return Err(bad("Payroll is locked. Void the draft before changing its inputs"));}
    Ok(())
}
async fn employed(tx: &Transaction<'_>, b: i32, e: i32, a: NaiveDate, z: NaiveDate) -> Result<()> {
    writable(tx, b, a, z).await?;
    if tx.query_opt("SELECT FROM employees WHERE branch=$1 AND id=$2 AND hired<=$3::text::date AND (last_day IS NULL OR last_day>=$4::text::date)",&[&b,&e,&a.to_string(),&z.to_string()]).await?.is_none(){return Err(bad("Outside this employee’s contract"));}
    Ok(())
}
async fn person(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let action = field(v, "action")?;
    if action == "hr_profile" {
        let e = number(&v["employee"])?;
        change(tx.execute("UPDATE employees SET name=$3,department=$4,job=$5,medical=$6::text::date,safety=$7::text::date,reges=$8 WHERE branch=$1 AND id=$2",&[&b,&e,&field(v,"name")?,&field(v,"department")?,&field(v,"job")?,&date(v,"medical")?.to_string(),&date(v,"safety")?.to_string(),&field(v,"reges")?]).await?)?;
        return Ok(format!("Updated personnel file #{e}"));
    }
    if action == "hr_end" {
        let e = number(&v["employee"])?;
        let end = date(v, "end")?;
        let reason = field(v, "reference")?;
        writable(tx, b, end, NaiveDate::from_ymd_opt(2100, 12, 31).unwrap()).await?;
        change(tx.execute("UPDATE employees SET last_day=$3::text::date WHERE branch=$1 AND id=$2 AND hired<=$3::text::date AND (last_day IS NULL OR last_day>$3::text::date)
 AND NOT EXISTS(SELECT FROM hr_time WHERE employee=$2 AND cancelled IS NULL AND ends>$3::text::date+1)
 AND NOT EXISTS(SELECT FROM hr_leave WHERE employee=$2 AND status IN ('Pending','Approved') AND ends>$3::text::date)
 AND NOT EXISTS(SELECT FROM hr_terms WHERE employee=$2 AND effective>$3::text::date)",&[&b,&e,&end.to_string()]).await?)?;
        return Ok(format!("Last day #{e} · {end} · {reason}"));
    }
    let salary = num(v, "salary", 100_000_000_00)?;
    let hours = num(v, "hours", 8)? as i32;
    if hours == 0 || salary == 0 {
        return Err(bad("Enter contracted hours and monthly gross"));
    }
    let (e, start, reference) = if action == "hr_hire" {
        let hired = date(v, "hired")?;
        let end = if v["end"].as_str().unwrap_or("").is_empty() {
            None
        } else {
            Some(date(v, "end")?)
        };
        writable(
            tx,
            b,
            hired,
            end.unwrap_or(NaiveDate::from_ymd_opt(2100, 12, 31).unwrap()),
        )
        .await?;
        let annual = num(v, "annual", 365)? as i32;
        let cor = field(v, "cor")?;
        if annual < 20 || cor.len() != 6 || !cor.bytes().all(|x| x.is_ascii_digit()) {
            return Err(bad("Use a six-digit COR code and at least 20 annual days"));
        }
        let reference = field(v, "contract")?;
        let id:i32=tx.query_one("INSERT INTO employees(branch,staff_no,name,department,job,cor,contract,hired,last_day,annual,medical,safety,reges)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8::text::date,$9::text::date,$10,$11::text::date,$12::text::date,$13) RETURNING id",&[&b,&field(v,"staff")?,&field(v,"name")?,&field(v,"department")?,&field(v,"job")?,&cor,&reference,&hired.to_string(),&end.map(|d|d.to_string()),&annual,&date(v,"medical")?.to_string(),&date(v,"safety")?.to_string(),&field(v,"reges").ok()]).await?.get(0);
        (id, hired, reference)
    } else {
        let e = number(&v["employee"])?;
        let start = date(v, "effective")?;
        if start.day() != 1 {
            return Err(bad(
                "Salary amendments take effect on the first of the month",
            ));
        }
        employed(tx, b, e, start, start).await?;
        if tx
            .query_opt(
                "SELECT FROM hr_terms WHERE employee=$1 AND effective>=$2::text::date",
                &[&e, &start.to_string()],
            )
            .await?
            .is_some()
        {
            return Err(bad("Append terms after the latest amendment"));
        }
        writable(tx, b, start, NaiveDate::from_ymd_opt(2100, 12, 31).unwrap()).await?;
        (e, start, field(v, "reference")?)
    };
    tx.execute("INSERT INTO hr_terms(branch,employee,effective,salary,hours,reference,actor) VALUES($1,$2,$3::text::date,$4,$5,$6,$7)",&[&b,&e,&start.to_string(),&salary,&hours,&reference,&uid]).await?;
    Ok(format!("Contract #{e} · {start} · {reference}"))
}

async fn leave(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let (e, start, end, kind, id, status) = if v["action"] == "hr_leave" {
        let kind = field(v, "kind")?;
        if !matches!(
            kind.as_str(),
            "Annual" | "Unpaid" | "Medical" | "Compensatory" | "Other paid"
        ) {
            return Err(bad("Check leave category"));
        }
        (
            number(&v["employee"])?,
            date(v, "start")?,
            date(v, "end")?,
            kind,
            None,
            "Pending".to_owned(),
        )
    } else {
        let id = number(&v["id"])?;
        let r=tx.query_opt("SELECT employee,starts::text,ends::text,kind,status FROM hr_leave WHERE branch=$1 AND id=$2",&[&b,&id]).await?.ok_or(bad("Unknown leave"))?;
        let state = field(v, "status")?;
        if !matches!(
            (r.get::<_, String>(4).as_str(), state.as_str()),
            ("Pending", "Approved" | "Declined" | "Cancelled") | ("Approved", "Cancelled")
        ) {
            return Err(bad("Invalid leave transition"));
        }
        (
            r.get(0),
            r.get::<_, String>(1).parse().unwrap(),
            r.get::<_, String>(2).parse().unwrap(),
            r.get(3),
            Some(id),
            state,
        )
    };
    if start.year() != end.year() {
        return Err(bad("Split leave at the calendar year boundary"));
    }
    employed(tx, b, e, start, end).await?;
    let count = days(start, end).filter(|d| workday(*d)).count() as i32;
    if count == 0 {
        return Err(bad("No working days in the selected dates"));
    }
    if matches!(status.as_str(), "Pending" | "Approved") {
        let r=tx.query_one("SELECT EXISTS(SELECT FROM hr_time WHERE employee=$1 AND cancelled IS NULL AND starts<$3::text::date+1 AND ends>$2::text::date)
 OR EXISTS(SELECT FROM hr_leave WHERE employee=$1 AND id<>coalesce($4,0) AND status IN ('Approved','Pending') AND starts<=$3::text::date AND ends>=$2::text::date),
 coalesce((SELECT granted+carry FROM hr_allowance WHERE employee=$1 AND year=$5::int),annual)-coalesce((SELECT sum(days) FROM hr_leave WHERE employee=$1 AND id<>coalesce($4,0) AND kind='Annual' AND status IN ('Approved','Pending') AND extract(year from starts)=$5::int),0) FROM employees WHERE id=$1",&[&e,&start.to_string(),&end.to_string(),&id,&start.year()]).await?;
        if r.get::<_, bool>(0) {
            return Err(bad(
                "Overlapping time or leave. Release the affected shifts first",
            ));
        }
        if kind == "Annual" && count as i64 > r.get::<_, i64>(1) {
            return Err(bad("Annual entitlement exceeded"));
        }
    }
    let reference = field(v, "reference")?;
    if let Some(id) = id {
        tx.execute(
            "UPDATE hr_leave SET status=$2,reviewer=$3,decision=$4 WHERE id=$1",
            &[&id, &status, &uid, &reference],
        )
        .await?;
    } else {
        tx.execute("INSERT INTO hr_leave(branch,employee,kind,starts,ends,days,reference,actor) VALUES($1,$2,$3,$4::text::date,$5::text::date,$6,$7,$8)",&[&b,&e,&kind,&start.to_string(),&end.to_string(),&count,&reference,&uid]).await?;
    }
    Ok(format!("Leave #{e} · {start} – {end} · {status}"))
}

fn clock_time(v: &Value, k: &str) -> Result<NaiveTime> {
    NaiveTime::parse_from_str(&field(v, k)?, "%H:%M").map_err(|_| bad("Use HH:MM"))
}
async fn time_entry(
    tx: &Transaction<'_>,
    b: i32,
    uid: i32,
    v: &Value,
    now: NaiveDateTime,
) -> Result<String> {
    if v["action"] == "hr_cancel" {
        let id = number(&v["id"])?;
        let row=tx.query_opt("SELECT starts::date::text,(ends-interval '1 second')::date::text FROM hr_time WHERE id=$1 AND branch=$2 AND cancelled IS NULL",&[&id,&b]).await?.ok_or(bad("Unknown time record"))?;
        writable(
            tx,
            b,
            row.get::<_, String>(0).parse().unwrap(),
            row.get::<_, String>(1).parse().unwrap(),
        )
        .await?;
        let cause = field(v, "reason")?;
        tx.execute(
            "UPDATE hr_time SET cancelled=$2 WHERE id=$1",
            &[&id, &cause],
        )
        .await?;
        return Ok(format!("Voided time {id} · {cause}"));
    }
    let e = number(&v["employee"])?;
    let kind = field(v, "kind")?;
    let start = date(v, "start")?;
    let end = date(v, "end")?;
    if !matches!(kind.as_str(), "Plan" | "Actual") || end < start || (end - start).num_days() > 61 {
        return Err(bad("Select up to 62 dates and a valid time type"));
    }
    let from = clock_time(v, "from")?;
    let to = clock_time(v, "to")?;
    let pause = num(v, "pause", 720)? as i32;
    let note = field(v, "note")?;
    let mut count = 0;
    for day in days(start, end).filter(|d| v["weekdays"] != true || workday(*d)) {
        let a = day.and_time(from);
        let z = day.and_time(to) + Duration::days(i64::from(to <= from));
        let through = (z - Duration::seconds(1)).date();
        employed(tx, b, e, day, through).await?;
        if kind == "Actual" && z > now {
            return Err(bad("Attendance must be in the past"));
        }
        let r=tx.query_one("WITH t AS (SELECT $2::text::timestamp a,$3::text::timestamp z)
 SELECT EXISTS(SELECT FROM hr_time h WHERE employee=$1 AND kind=$4 AND cancelled IS NULL AND h.starts<z AND h.ends>a)
 OR EXISTS(SELECT FROM hr_leave WHERE employee=$1 AND status IN ('Pending','Approved') AND starts<z AND ends+1>a),
 (extract(epoch FROM ((z AT TIME ZONE 'Europe/Bucharest')-(a AT TIME ZONE 'Europe/Bucharest')))/60)::int FROM t",&[&e,&a.to_string(),&z.to_string(),&kind]).await?;
        if r.get::<_, bool>(0) {
            return Err(bad("Overlapping time or leave"));
        }
        let minutes = r.get::<_, i32>(1) - pause;
        if minutes <= 0 || minutes > 1440 || kind == "Plan" && minutes > 720 {
            return Err(bad("Check duration and break. Plan up to 12 hours"));
        }
        let span = (z - a).num_minutes();
        let night = (0..span)
            .filter(|m| {
                let h = (a + Duration::minutes(*m)).hour();
                h >= 22 || h < 6
            })
            .count() as i32;
        let night = (night - pause).max(0).min(minutes);
        tx.execute("INSERT INTO hr_time(branch,employee,kind,starts,ends,pause,minutes,night,note,actor) VALUES($1,$2,$3,$4::text::timestamp,$5::text::timestamp,$6,$7,$8,$9,$10)",&[&b,&e,&kind,&a.to_string(),&z.to_string(),&pause,&minutes,&night,&note,&uid]).await?;
        count += 1;
    }
    if count == 0 {
        return Err(bad("No matching days"));
    }
    Ok(format!("{kind} · #{e} · {count} entries · {start}"))
}
pub async fn snapshot(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    if !hr_role(role) && !payroll_role(role) {
        return Ok(Value::Null);
    }
    let mut state: Value = tx.query_one(include_str!("hr.sql"), &[&b]).await?.get(0);
    state["edit"] = json!(hr_role(role));
    state["approve"] = json!(payroll_role(role));
    state["calendar"] = json!(
        days(
            NaiveDate::from_ymd_opt(2020, 1, 1).unwrap(),
            NaiveDate::from_ymd_opt(2035, 12, 31).unwrap()
        )
        .filter(|d| holiday(*d))
        .map(|d| d.to_string())
        .collect::<Vec<_>>()
    );
    Ok(state)
}
pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<()> {
    let action = field(v, "action")?;
    if !hr_role(role) && !payroll_role(role) {
        return Err(denied());
    }
    let at: String = tx
        .query_one(
            "SELECT to_char(now() AT TIME ZONE 'Europe/Bucharest','YYYY-MM-DD HH24:MI:SS')",
            &[],
        )
        .await?
        .get(0);
    let today = NaiveDateTime::parse_from_str(&at, "%Y-%m-%d %H:%M:%S")
        .map_err(|_| bad("Clock unavailable"))?;
    let detail = match action.as_str() {
        "hr_clock" if hr_role(role) => record_attendance(tx, b, uid, v).await?,
        "hr_post" | "hr_proof" if payroll_role(role) => {
            pay::finalise(tx, b, uid, v, today.date()).await?
        }
        "hr_void" => pay::finalise(tx, b, uid, v, today.date()).await?,
        "hr_prepare" if hr_role(role) => pay::prepare(tx, b, uid, v, today.date()).await?,
        "hr_hire" | "hr_terms" | "hr_end" | "hr_profile" if hr_role(role) => {
            person(tx, b, uid, v).await?
        }
        "hr_allowance" if hr_role(role) => {
            let e = number(&v["employee"])?;
            let year = number(&v["year"])?;
            let granted = num(v, "granted", 365)? as i32;
            let carry = num(v, "carry", 365)? as i32;
            let reference = field(v, "reference")?;
            let n=tx.execute("INSERT INTO hr_allowance(branch,employee,year,granted,carry,reference,actor)
            SELECT branch,id,$3,$4,$5,$6,$7 FROM employees WHERE branch=$1 AND id=$2 AND $3::int BETWEEN 2000 AND 2100
            AND extract(year from hired)<=$3 AND (last_day IS NULL OR extract(year from last_day)>=$3)
            AND $4::int+$5::int>=coalesce((SELECT sum(days) FROM hr_leave WHERE employee=$2 AND status IN ('Pending','Approved') AND kind='Annual' AND extract(year from starts)=$3),0)
            ON CONFLICT(employee,year) DO UPDATE SET granted=excluded.granted,carry=excluded.carry,reference=excluded.reference,actor=excluded.actor",
            &[&b,&e,&year,&granted,&carry,&reference,&uid]).await?;
            if n != 1 {
                return Err(bad("Check the year, employment and already reserved leave"));
            }
            format!("Leave allocation #{e} · {year} · {granted} plus {carry} carried · {reference}")
        }
        "hr_leave" | "hr_decide" if hr_role(role) => leave(tx, b, uid, v).await?,
        "hr_time" | "hr_cancel" if hr_role(role) => time_entry(tx, b, uid, v, today).await?,
        _ => return Err(denied()),
    };
    tx.execute(
        "INSERT INTO hr_log(branch,actor,action,detail) VALUES($1,$2,$3,$4)",
        &[&b, &uid, &action, &detail],
    )
    .await?;
    Ok(())
}
