use super::*;

pub(super) fn valid_cui(s: &str) -> bool {
    if !(2..=10).contains(&s.len()) || s.starts_with('0') || !s.bytes().all(|c| c.is_ascii_digit())
    {
        return false;
    }
    let mut digits = s.bytes().rev().map(|n| u32::from(n - b'0'));
    let check = digits.next().unwrap();
    let sum: u32 = digits
        .zip([2, 3, 5, 7, 1, 2, 3, 5, 7])
        .map(|(n, w)| n * w)
        .sum();
    (sum * 10 % 11) % 10 == check
}
pub async fn check_period(tx: &Transaction<'_>, b: i32, day: &str, tax: bool) -> Result<()> {
    NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| bad("Invalid date"))?;
    if tx.query_opt("SELECT 1 FROM fiscal_closes WHERE branch=$1 AND make_date(year,12,31)>=$2::text::date UNION ALL SELECT 1 FROM tax_records WHERE branch=$1 AND $3 AND $2::text::date BETWEEN start_day AND end_day LIMIT 1",&[&b,&day,&tax]).await?.is_some(){return Err(bad("Period already closed or VAT return recorded"));}
    Ok(())
}
async fn note(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let id = number(&v["id"])?;
    let index = number(&v["line"])?;
    let day = issued(v)?.to_string();
    let reason = field(v, "reason")?;
    let number = field(v, "reference")?;
    if number.starts_with("GP") || number.starts_with("PO-") {
        return Err(bad("GP and PO- are reserved series"));
    }
    let r=tx.query_opt("SELECT lines,total-paid,load_id FROM finance_balances WHERE branch=$1 AND id=$2 AND kind<>'Order' AND issued<=$3::text::date",&[&b,&id,&day]).await?.ok_or(bad("Check invoice and correction date"))?;
    let lines: Value = r.get(0);
    let l = lines.get((index - 1) as usize).ok_or(bad("Unknown line"))?;
    let sign = match v["kind"].as_str() {
        Some("Credit") => -1,
        Some("Debit") => 1,
        _ => return Err(bad("Choose credit or debit")),
    };
    let base = sign * positive(v, "amount", 100_000_000_000_000)?;
    let prev=tx.query_one("SELECT coalesce(sum(base) FILTER(WHERE line=$2),0)::bigint,coalesce(sum(integrated) FILTER(WHERE line=$2),0)::bigint,coalesce(sum(total),0)::bigint,coalesce(max(issued)>$3::text::date,false) FROM corrections WHERE document=$1",&[&id,&index,&day]).await?;
    let net = l["base"].as_i64().unwrap() + prev.get::<_, i64>(0) + base;
    if net < 0 || net > 500_000_000_000_000 || prev.get::<_, bool>(3) {
        return Err(bad("Check remaining line value and correction chronology"));
    }
    let vat = tax(net, l["rate"].as_i64().unwrap())
        - l["integrated"].as_i64().unwrap()
        - prev.get::<_, i64>(1);
    let balance = r.get::<_, i64>(1) + prev.get::<_, i64>(2) + base + vat;
    if balance < 0 {
        return Err(bad(
            "Credit exceeds unpaid balance. Resolve the settlement first",
        ));
    }
    if tx
        .query_opt(
            "SELECT 1 FROM documents WHERE branch=$1 AND number=$2",
            &[&b, &number],
        )
        .await?
        .is_some()
    {
        return Err(bad("Use a distinct correction reference"));
    }
    tx.execute("INSERT INTO corrections(branch,document,line,issued,number,reason,base,integrated,actor) VALUES($1,$2,$3,$4::text::date,$5,$6,$7,$8,$9)",&[&b,&id,&index,&day,&number,&reason,&base,&vat,&uid]).await?;
    if let Some(load) = r.get::<_, Option<i32>>(2) {
        tx.execute("UPDATE loads SET stage=CASE WHEN $3 THEN 7 ELSE 6 END,reference=CASE WHEN $3 THEN $4 ELSE '' END WHERE branch=$1 AND id=$2",&[&b,&load,&(balance==0),&number]).await?;
    }
    Ok(format!("Correction {number} · document {id}"))
}
async fn close(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let year = number(&v["year"])?;
    if !(2017..Local::now().year()).contains(&year) || v["confirm"] != year {
        return Err(bad("Confirm a completed calendar year"));
    }
    let end = format!("{year}-12-31");
    if tx.query_opt("SELECT FROM hr_runs WHERE branch=$1 AND status='Draft' AND ending<=$2::text::date LIMIT 1",&[&b,&end]).await?.is_some(){return Err(bad("Resolve draft payroll before closing"));}
    let prior = tx
        .query_opt(
            "SELECT year,inventory FROM fiscal_closes WHERE branch=$1 ORDER BY year DESC LIMIT 1",
            &[&b],
        )
        .await?;
    if let Some(r)=&prior {
 if r.get::<_,i32>(0)+1!=year{return Err(bad("Close years in sequence"));}
 }else if tx.query_opt("SELECT FROM documents WHERE branch=$1 AND kind<>'Order' AND issued<make_date($2,1,1) LIMIT 1",&[&b,&year]).await?.is_some(){return Err(bad("Close the first year with postings first"));}
    if tx.query_opt("SELECT FROM bank_lines l LEFT JOIN bank_matches m ON m.entry=l.id WHERE branch=$1 AND day<=$2::text::date AND m.entry IS NULL UNION ALL SELECT FROM settlements s LEFT JOIN bank_matches m ON m.payment=s.id WHERE branch=$1 AND paid<=$2::text::date AND method<>'Cash' AND m.payment IS NULL UNION ALL SELECT FROM payroll_bank p LEFT JOIN bank_matches m ON m.run=p.run AND m.kind=p.kind WHERE p.branch=$1 AND p.paid<=$2::text::date AND p.amount<>0 AND m.entry IS NULL LIMIT 1",&[&b,&end]).await?.is_some(){return Err(bad("Reconcile all bank entries through year end"));}
    let lots:Value=tx.query_one("WITH q AS (SELECT source,sum(kg) kg FROM source_movements WHERE branch=$1 AND day<=$2::text::date GROUP BY source HAVING sum(kg)>0) SELECT coalesce(jsonb_agg(to_jsonb(q)||jsonb_build_object('cost',r.cost,'nrv',r.nrv,'rate_id',r.id) ORDER BY q.source),'[]') FROM q LEFT JOIN LATERAL (SELECT * FROM lot_rates WHERE branch=$1 AND source=q.source AND effective<=$2::text::date ORDER BY effective DESC,id DESC LIMIT 1) r ON true",&[&b,&end]).await?.get(0);
    let mut value = 0i64;
    for l in lots.as_array().unwrap() {
        let rate = l["cost"]
            .as_i64()
            .ok_or(bad("Value every lot remaining at year end"))?
            .min(l["nrv"].as_i64().unwrap());
        value = rate
            .checked_mul(l["kg"].as_i64().unwrap())
            .and_then(|n| value.checked_add(n))
            .filter(|n| *n <= 500_000_000_000_000)
            .ok_or(bad("Valuation exceeds limit"))?;
    }
    let delta = value - prior.map_or(0, |r| r.get::<_, i64>(1));
    // Recognize the change in inventory, then clear its income account to retained earnings.
    let mut entries = vec![
        ("Inventory".to_string(), delta),
        ("Inventory movement".into(), -delta),
        ("Inventory movement".into(), delta),
    ];
    let mut profit = delta;
    for row in tx.query("SELECT account,sum(amount)::bigint FROM finance_journal WHERE branch=$1 AND day BETWEEN make_date($2,1,1) AND make_date($2,12,31) AND account IN ('Payroll expense','Material purchases','Operating supplies','Contract services','Overheads','Material sales','Collection services') GROUP BY account",&[&b,&year]).await? {
 let amount:i64=row.get(1);profit-=amount;entries.push((row.get(0),-amount));
 }
    entries.push(("Retained earnings".into(), -profit));
    if v["inventory"] != value || v["profit"] != profit {
        return Err(bad(
            "Review the latest inventory and ledger profit before closing",
        ));
    }
    tx.execute("INSERT INTO fiscal_closes(branch,year,inventory,lots,profit,actor) VALUES($1,$2,$3,$4,$5,$6)",&[&b,&year,&value,&lots,&profit,&uid]).await?;
    for (account, amount) in entries {
        if amount != 0 {
            tx.execute(
                "INSERT INTO closing_lines VALUES($1,$2,$3,$4)",
                &[&b, &year, &account, &amount],
            )
            .await?;
        }
    }
    Ok(format!("Closed calendar year {year}"))
}
pub(super) async fn apply(
    tx: &Transaction<'_>,
    b: i32,
    uid: i32,
    role: &str,
    v: &Value,
) -> Result<String> {
    let action = field(v, "action")?;
    match action.as_str() {
        "fin_import" => {
            let account = field(v, "account")?.to_uppercase();
            let rows = v["rows"]
                .as_array()
                .filter(|r| !r.is_empty() && r.len() <= 500)
                .ok_or(bad("Import 1–500 bank lines"))?;
            let mut count = 0;
            for r in rows {
                let day = issued(r)?.to_string();
                check_period(tx, b, &day, false).await?;
                let reference = field(r, "reference")?;
                let amount = r["amount"]
                    .as_i64()
                    .filter(|n| *n != 0 && n.unsigned_abs() <= 500_000_000_000_000)
                    .ok_or(bad("Invalid bank amount"))?;
                let n=tx.execute("INSERT INTO bank_lines(branch,account,day,reference,amount,actor) VALUES($1,$2,$3::text::date,$4,$5,$6) ON CONFLICT DO NOTHING",&[&b,&account,&day,&reference,&amount,&uid]).await?;
                if n==0 && tx.query_opt("SELECT FROM bank_lines WHERE branch=$1 AND account=$2 AND reference=$3 AND (amount<>$4 OR day<>$5::text::date)",&[&b,&account,&reference,&amount,&day]).await?.is_some(){return Err(bad("Transaction ID conflicts with another amount or date"));}
                count += n;
            }
            Ok(format!("Imported {count} bank transactions"))
        }
        "fin_match" | "fin_unmatch" => {
            let id = number(&v["id"])?;
            let day: String = tx
                .query_opt(
                    "SELECT day::text FROM bank_lines WHERE branch=$1 AND id=$2",
                    &[&b, &id],
                )
                .await?
                .ok_or(bad("Unknown statement entry"))?
                .get(0);
            check_period(tx, b, &day, false).await?;
            if action == "fin_unmatch" {
                if !manager(role) {
                    return Err(denied());
                }
                if tx.execute("DELETE FROM bank_matches m USING payroll_bank p WHERE m.entry=$1 AND m.run=p.run AND m.kind=p.kind AND NOT EXISTS(SELECT FROM fiscal_closes WHERE branch=p.branch AND make_date(year,12,31)>=p.paid)",&[&id]).await?==1{
                    return Ok(format!("Unmatched payroll bank entry {id}"));
                }
                if tx.execute("DELETE FROM bank_matches m USING settlements p WHERE m.entry=$1 AND p.id=m.payment AND NOT EXISTS(SELECT FROM fiscal_closes WHERE branch=p.branch AND make_date(year,12,31)>=p.paid)",&[&id]).await?!=1{return Err(bad("Match missing or closed"));}
                return Ok(format!("Unmatched bank entry {id}"));
            }
            if let Some(key) = v["payment"].as_str() {
                if tx.execute("INSERT INTO bank_matches(entry,run,kind,actor)
                  SELECT l.id,p.run,p.kind,$4 FROM bank_lines l JOIN payroll_bank p ON p.branch=l.branch
                  WHERE l.branch=$1 AND l.id=$2 AND p.id=$3 AND p.amount=l.amount",&[&b,&id,&key,&uid]).await?!=1{
                    return Err(bad("Check payroll settlement and statement amount"));
                }
                return Ok(format!("Matched bank entry {id} · {key}"));
            }
            let payment = number(&v["payment"])?;
            if tx.execute("INSERT INTO bank_matches(entry,payment,actor) SELECT l.id,p.id,$4 FROM bank_lines l JOIN settlements p ON p.branch=l.branch JOIN documents d ON d.id=p.document WHERE l.branch=$1 AND l.id=$2 AND p.id=$3 AND p.method<>'Cash' AND l.amount=CASE WHEN d.kind='Bill' THEN -p.amount ELSE p.amount END",&[&b,&id,&payment,&uid]).await?!=1{return Err(bad("Check payment, branch and signed amount"));}
            Ok(format!("Matched bank entry {id} · payment {payment}"))
        }
        "fin_note" => note(tx, b, uid, v).await,
        "fin_rate" => {
            let source = number(&v["source"])?;
            let day = issued(v)?.to_string();
            let basis = field(v, "basis")?;
            let rate = |key: &str| {
                v[key]
                    .as_i64()
                    .filter(|n| (0..=100_000_000).contains(n))
                    .ok_or(bad("Check rates per kg"))
            };
            if tx.execute("INSERT INTO lot_rates(branch,source,effective,cost,nrv,basis,actor) SELECT branch,id,$3::text::date,$4,$5,$6,$7 FROM units WHERE branch=$1 AND id=$2 AND batch IS NOT NULL AND EXISTS(SELECT FROM source_movements WHERE source=$2 AND day<=$3::text::date AND kg>0)",&[&b,&source,&day,&rate("cost")?,&rate("nrv")?,&basis,&uid]).await?!=1{return Err(bad("Check source lot and effective date"));}
            Ok(format!("Valued source lot {source}"))
        }
        "fin_close" if manager(role) => close(tx, b, uid, v).await,
        "fin_record" if manager(role) => {
            let reference = field(v, "reference")?;
            let kind = field(v, "kind")?;
            let (target, start, end) = if kind == "D300" {
                let start = date(v, "start")?;
                let months = number(&v["months"])?;
                if start.year() < 2026
                    || start.day() != 1
                    || !(months == 1 || months == 3 && start.month0() % 3 == 0)
                {
                    return Err(bad("Choose a month or calendar quarter from 2026"));
                }
                let end = start
                    .checked_add_months(chrono::Months::new(months as u32))
                    .and_then(|d| d.pred_opt())
                    .ok_or(bad("Invalid end"))?;
                if end>=Local::now().date_naive() || tx.query_opt("SELECT FROM tax_records WHERE branch=$1 AND start_day<=$3::text::date AND end_day>=$2::text::date",&[&b,&start.to_string(),&end.to_string()]).await?.is_some(){return Err(bad("Period is still open or overlaps a recorded filing"));}
                (
                    end.to_string(),
                    Some(start.to_string()),
                    Some(end.to_string()),
                )
            } else if kind == "UBL" {
                let target = field(v, "target")?;
                if tx.query_opt("SELECT FROM documents WHERE branch=$1 AND kind IN ('Sale','Collection') AND ('D'||id)=$2 UNION ALL SELECT FROM corrections c JOIN documents d ON d.id=c.document WHERE c.branch=$1 AND d.kind IN ('Sale','Collection') AND ('N'||c.id)=$2",&[&b,&target]).await?.is_none(){return Err(bad("Select an outgoing invoice or correction"));}
                (target, None, None)
            } else {
                return Err(bad("Unknown filing type"));
            };
            tx.execute("INSERT INTO tax_records(branch,kind,target,start_day,end_day,reference,actor) VALUES($1,$2,$3,$4::text::date,$5::text::date,$6,$7)",&[&b,&kind,&target,&start,&end,&reference,&uid]).await?;
            Ok(format!(
                "Recorded external receipt {kind} · {target} · {reference}"
            ))
        }
        "fin_close" | "fin_record" => Err(denied()),
        _ => Err(bad("Unknown finance action")),
    }
}
