use super::*;

// All internal amounts use bani. Statutory withholding lines round to whole lei.
fn lei(n: i64, div: i64) -> i64 {
    ((n + div * 50) / (div * 100)) * 100
}
fn ratio(n: i64, m: i64, d: i64) -> i64 {
    (n * m + d / 2) / d
}
fn minimum(d: NaiveDate) -> i64 {
    if d.month() <= 6 { 405000 } else { 432500 }
}
fn deduction(gross: i64, min: i64, dependants: usize, young: bool, children: i64) -> i64 {
    let steps = ((gross - min).max(0) + 4999) / 5000;
    let basic = if steps > 40 {
        0
    } else {
        let points = [2000, 2500, 3000, 3500, 4500][dependants.min(4)] - 50 * steps
            + if young { 1500 } else { 0 };
        lei(min * points, 10000)
    };
    basic + children * 10000
}
fn taxes(gross: i64, free: i64, deduct: i64) -> [i64; 5] {
    let base = gross - free;
    let cas = lei(base, 4);
    let cass = lei(base, 10);
    let tax = lei((base - cas - cass - deduct).max(0), 10);
    [
        cas,
        cass,
        tax,
        lei(base * 225, 10000),
        gross - cas - cass - tax,
    ]
}
fn input(v: &Value, k: &str) -> Result<i64> {
    if v[k].is_null() {
        Ok(0)
    } else {
        num(v, k, 10_000_000_000)
    }
}
fn payroll_line(
    person: &Value,
    terms: &Value,
    period: NaiveDate,
    state: &Value,
    opt: &Value,
) -> Result<Value> {
    let end = last(period);
    let hired = date(person, "hired")?.max(period);
    let until = if person["last_day"].is_null() {
        end
    } else {
        date(person, "last_day")?.min(end)
    };
    let salary = terms["salary"].as_i64().unwrap();
    let hours = terms["hours"].as_i64().unwrap();
    let monthly = days(period, end).filter(|d| workday(*d)).count() as i64 * hours * 60;
    let expected = days(hired, until).filter(|d| workday(*d)).count() as i64 * hours * 60;
    let (mut annual, mut paid, mut unpaid, mut medical) = (0, 0, 0, 0);
    for l in state["leave"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|l| l["employee"] == person["id"])
    {
        let start = date(l, "starts")?.max(hired);
        let last = date(l, "ends")?.min(until);
        if start > last {
            continue;
        }
        if l["status"] == "Pending" {
            return Err(bad("Resolve all pending leave in this month"));
        }
        if l["status"] != "Approved" {
            continue;
        }
        let m = days(start, last).filter(|d| workday(*d)).count() as i64 * hours * 60;
        match l["kind"].as_str().unwrap() {
            "Annual" => annual += m,
            "Medical" => medical += m,
            "Unpaid" => unpaid += m,
            _ => paid += m,
        }
    }
    let (mut worked, mut night, mut holiday_time, mut irregular) = (0, 0, 0, false);
    let mut daily = [0i64; 31];
    for t in state["time"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| t["employee"] == person["id"] && t["kind"] == "Actual")
    {
        let a: NaiveDateTime = t["starts"]
            .as_str()
            .unwrap()
            .parse()
            .map_err(|_| bad("Invalid clock-in"))?;
        let z: NaiveDateTime = t["ends"]
            .as_str()
            .unwrap()
            .parse()
            .map_err(|_| bad("Invalid clock-out"))?;
        let through = (z - Duration::seconds(1)).date();
        if through < period || a.date() > end {
            continue;
        }
        if a.date() < period || through > end {
            return Err(bad(
                "Split attendance at midnight on month boundaries before payroll",
            ));
        }
        let m = t["minutes"].as_i64().unwrap();
        worked += m;
        if workday(a.date()) {
            daily[a.date().day0() as usize] += m;
        }
        let n = t["night"].as_i64().unwrap();
        if n >= 180 {
            night += n;
        }
        if holiday(a.date()) && holiday(through) {
            holiday_time += m;
        }
        if holiday(a.date()) != holiday(through)
            || (z - a).num_minutes() != m + t["pause"].as_i64().unwrap()
            || (t["pause"] != 0 && (a.hour() < 6 || z > a.date().and_hms_opt(22, 0, 0).unwrap()))
        {
            irregular = true;
        }
    }
    let normal = expected - paid - annual - unpaid - medical;
    let extra = (worked - normal).max(0);
    let allowance = input(opt, "bonus")?;
    let reviewed = opt["external"] == true;
    let mut line = json!({"employee":person,"terms":terms,"worked":worked,"normal":normal,"expected":expected,"night":night,"holiday":holiday_time,"extra":extra,"annual":annual,"paid":paid,"unpaid":unpaid,"medical":medical,"bonus":allowance,"external":reviewed});
    let (gross, cas, cass, tax, employer, net) = if reviewed {
        let gross = num(opt, "gross", 10_000_000_000)?;
        let cas = num(opt, "cas", gross)?;
        let cass = num(opt, "cass", gross)?;
        let tax = num(opt, "tax", gross)?;
        let employer = num(opt, "employer", 10_000_000_000)?;
        let net = gross - cas - cass - tax;
        if net < 0 || net != num(opt, "net", gross)? || gross == 0 && worked > 0 {
            return Err(bad(
                "Reviewed calculation must reconcile gross, employee deductions and net",
            ));
        }
        line["review"] = json!(field(opt, "review")?);
        (gross, cas, cass, tax, employer, net)
    } else {
        let fail = |why: &str| bad(&format!("Employee #{} · {why}", person["id"]));
        if period.year() != 2026 || medical > 0 || irregular {
            return Err(fail(
                "Enter a specialist calculation for this period, medical leave or irregular shift",
            ));
        }
        // Extra hours on another date must not disguise an unrecorded absence.
        let covered: i64 = daily.iter().map(|m| (*m).min(hours * 60)).sum();
        if covered < normal {
            return Err(fail(
                "Reconcile daily attendance and leave or use a specialist calculation for uneven schedules",
            ));
        }
        let min = minimum(period);
        if salary * 8 < min * hours {
            return Err(fail("Review contractual minimum wage"));
        }
        if hours < 8 && extra > 0 {
            return Err(fail("Part-time overtime requires review"));
        }
        let annual_floor = ratio(salary, annual, monthly);
        let leave_pay = input(opt, "leavePay")?;
        if leave_pay < annual_floor || annual == 0 && leave_pay != 0 {
            return Err(fail(
                "Check the reviewed annual leave indemnity against the contractual floor",
            ));
        }
        let base = ratio(salary, normal + paid + annual, monthly) - annual_floor + leave_pay;
        let mut premium = 0;
        if extra > 0 || night > 0 || holiday_time > 0 {
            if opt["premium"] != true {
                return Err(fail(
                    "Confirm cash premium eligibility or use a specialist calculation",
                ));
            }
            premium = ratio(
                salary,
                175 * extra + 25 * night + 100 * holiday_time,
                100 * monthly,
            );
        }
        let gross = base + premium + allowance;
        if gross < min && gross > 0 {
            return Err(fail(
                "Review contribution floors, exemptions and partial-month pay externally",
            ));
        }
        let primary = opt["primary"] == true;
        let free = if opt["relief"] == true {
            let (limit, value) = if period.month() <= 6 {
                (430000, 30000)
            } else {
                (460000, 20000)
            };
            if !primary
                || hours != 8
                || salary != min
                || gross > limit
                || expected != monthly
                || unpaid != 0
                || hired != period
                || until != end
            {
                return Err(fail(
                    "Check minimum-wage relief eligibility or enter a reviewed calculation",
                ));
            }
            value
        } else {
            0
        };
        let deps = num(opt, "dependants", 99)?;
        let children = num(opt, "children", 99)?;
        if !primary && (deps > 0 || children > 0 || opt["young"] == true) {
            return Err(fail("Personal deductions require the primary workplace"));
        }
        let deduct = if primary {
            deduction(gross, min, deps as usize, opt["young"] == true, children)
        } else {
            0
        };
        let [cas, cass, tax, employer, net] = taxes(gross, free, deduct);
        line["calculation"] = json!({"base":base,"indemnity":leave_pay,"premiums":premium,"relief":free,"deduction":deduct,"primary":primary,"dependants":deps,"children":children,"young":opt["young"]==true});
        (gross, cas, cass, tax, employer, net)
    };
    for (k, n) in [
        ("gross", gross),
        ("cas", cas),
        ("cass", cass),
        ("tax", tax),
        ("employer", employer),
        ("net", net),
    ] {
        line[k] = json!(n);
    }
    Ok(line)
}

pub(super) async fn prepare(
    tx: &Transaction<'_>,
    b: i32,
    uid: i32,
    v: &Value,
    today: NaiveDate,
) -> Result<String> {
    let period = date(v, "period")?;
    let ending = last(period);
    if period.day() != 1 || period > today || v["reviewed"] != true {
        return Err(bad("Check reporting month and confirm the payroll inputs"));
    }
    writable(tx, b, period, ending).await?;
    finance::check_period(tx, b, &period.to_string(), false).await?;
    let firm: Value = tx
        .query_opt(
            "SELECT profile FROM finance_profiles WHERE branch=$1 AND profile->>'country'='RO'",
            &[&b],
        )
        .await?
        .ok_or(bad(
            "Ask a manager to save the Romanian company profile in Finance",
        ))?
        .get(0);
    let state: Value = tx.query_one(include_str!("../hr.sql"), &[&b]).await?.get(0);
    let mut lines = vec![];
    for p in state["people"].as_array().unwrap() {
        if date(p, "hired")? > ending || !p["last_day"].is_null() && date(p, "last_day")? < period {
            continue;
        }
        let terms = state["terms"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| {
                r["employee"] == p["id"]
                    && r["effective"].as_str().unwrap() <= ending.to_string().as_str()
            })
            .ok_or(bad("Missing contract terms"))?;
        let opt = &v["inputs"][p["id"].to_string()];
        if !opt.is_object() {
            return Err(bad("Employee list changed. Review all included staff"));
        }
        lines.push(payroll_line(p, terms, period, &state, opt)?);
    }
    if lines.is_empty() {
        return Err(bad("No employed staff for this month"));
    }
    let [gross, net, cas, cass, tax, employer] = ["gross", "net", "cas", "cass", "tax", "employer"]
        .map(|k| lines.iter().map(|r| r[k].as_i64().unwrap()).sum::<i64>());
    let report = json!({"firm":firm,"lines":lines,"rules":"RO-2026.1"});
    tx.execute("INSERT INTO hr_runs(branch,period,ending,status,prepared,report,gross,net,cas,cass,tax,employer) VALUES($1,$2::text::date,$3::text::date,'Draft',$4,$5,$6,$7,$8,$9,$10,$11)",&[&b,&period.to_string(),&ending.to_string(),&uid,&report,&gross,&net,&cas,&cass,&tax,&employer]).await?;
    Ok(format!("Prepared {period}"))
}
pub(super) async fn finalise(
    tx: &Transaction<'_>,
    b: i32,
    uid: i32,
    v: &Value,
    today: NaiveDate,
) -> Result<String> {
    let id = number(&v["id"])?;
    let r=tx.query_opt("SELECT status,prepared,ending::text,report FROM hr_runs WHERE branch=$1 AND id=$2 FOR UPDATE",&[&b,&id]).await?.ok_or(bad("Unknown payroll run"))?;
    let status: String = r.get(0);
    let end: NaiveDate = r.get::<_, String>(2).parse().unwrap();
    if v["action"] == "hr_proof" {
        if status != "Posted" {
            return Err(bad("Post payroll first"));
        }
        let kind = field(v, "kind")?;
        let day = date(v, "day")?;
        if day < end || day > today || !matches!(kind.as_str(), "D112" | "Salaries" | "Taxes") {
            return Err(bad("Check settlement type and date"));
        }
        if kind != "D112" {
            finance::check_period(tx, b, &day.to_string(), false).await?;
        }
        tx.execute("INSERT INTO hr_proofs(run,kind,day,reference,actor) VALUES($1,$2,$3::text::date,$4,$5)",&[&id,&kind,&day.to_string(),&field(v,"reference")?,&uid]).await?;
        return Ok(format!("Recorded {kind} · run {id}"));
    }
    if status != "Draft" {
        return Err(bad("Only drafts can be changed"));
    }
    if v["action"] == "hr_void" {
        let reason = field(v, "reason")?;
        tx.execute("UPDATE hr_runs SET status='Void' WHERE id=$1", &[&id])
            .await?;
        return Ok(format!("Void run {id} · {reason}"));
    }
    if r.get::<_, i32>(1) == uid {
        return Err(bad(
            "A different Payroll user or administrator must approve",
        ));
    }
    if end > today || v["confirmed"] != true {
        return Err(bad("Review and confirm a completed payroll month"));
    }
    finance::check_period(tx, b, &end.to_string(), false).await?;
    tx.execute(
        "UPDATE hr_runs SET status='Posted',approved=$2,posted=now() WHERE id=$1",
        &[&id, &uid],
    )
    .await?;
    Ok(format!("Posted payroll {id}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn minimums() {
        assert_eq!(
            taxes(432500, 20000, 86500),
            [103100, 41300, 18200, 9300, 269900]
        );
        assert_eq!(
            taxes(405000, 30000, 81000),
            [93800, 37500, 16300, 8400, 257400]
        );
        assert_eq!(deduction(432500, 432500, 0, false, 0), 86500);
        assert_eq!(deduction(632600, 432500, 4, true, 1), 10000);
        assert_eq!(deduction(632500, 432500, 4, false, 0), 108100);
    }
    #[test]
    fn overtime_does_not_replace_absence() {
        let person = json!({"id":1,"hired":"2026-10-29"});
        let terms = json!({"hours":4,"salary":10000000});
        let state = json!({"leave":[],"time":[{"employee":1,"kind":"Actual","starts":"2026-10-29T09:00:00","ends":"2026-10-29T17:00:00","pause":0,"minutes":480,"night":0}]});
        let opt = json!({"dependants":0,"children":0});
        assert!(
            payroll_line(&person, &terms, "2026-10-01".parse().unwrap(), &state, &opt).is_err()
        );
    }
    #[test]
    fn calendar() {
        let d = |s: &str| s.parse::<NaiveDate>().unwrap();
        assert!(holiday(d("2026-04-10")));
        assert!(holiday(d("2026-04-13")));
        assert!(holiday(d("2026-06-01")));
        assert!(workday(d("2026-06-02")));
    }
}
