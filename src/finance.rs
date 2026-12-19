mod closing;
use super::*;
use chrono::{Datelike, NaiveDate};
pub use closing::check_period;
use deadpool_postgres::Transaction;
pub fn access(role: &str) -> bool {
    matches!(role, "Administrator" | "Manager" | "Finance")
}
pub fn manager(role: &str) -> bool {
    matches!(role, "Administrator" | "Manager")
}
pub async fn snapshot(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    if !access(role) {
        return Ok(Value::Null);
    }
    let mut state: Value = tx
        .query_one(include_str!("finance.sql"), &[&b])
        .await?
        .get(0);
    state["manager"] = json!(manager(role));
    Ok(state)
}
fn date(v: &Value, k: &str) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(&field(v, k)?, "%Y-%m-%d").map_err(|_| bad("Invalid date"))
}
fn issued(v: &Value) -> Result<NaiveDate> {
    let d = date(v, "issued")?;
    if d > Local::now().date_naive() || d.year() < 2017 {
        return Err(bad("Enter a valid posting date through today"));
    }
    Ok(d)
}
fn positive(v: &Value, key: &str, limit: i64) -> Result<i64> {
    v[key]
        .as_i64()
        .filter(|i| *i > 0 && *i <= limit)
        .ok_or(bad("Enter a positive quantity or amount within limits"))
}
fn identity(v: &Value, firm: bool) -> Result<Value> {
    let cui = v["cui"].as_str().unwrap_or("").trim().to_ascii_uppercase();
    if v.get("country").is_some() && v["country"] != "RO" {
        return Err(bad("Only Romanian profiles are supported"));
    }
    let region = field(v, "state")?;
    if !closing::valid_cui(&cui)
        || !region.starts_with("RO-")
        || !(4..=5).contains(&region.len())
        || !region[3..].bytes().all(|c| c.is_ascii_uppercase())
    {
        return Err(bad(
            "Enter a valid Romanian CUI and county code (RO-CJ, RO-B etc.)",
        ));
    }
    let mut d =
        json!({"name":field(v,"name")?,"address":field(v,"address")?,"state":region,"cui":cui});
    d["country"] = json!("RO");
    d["city"] = json!(field(v, "city")?);
    d["vat"] = json!(v["vat"] == true);
    if firm && v["vat"] != true {
        return Err(bad("This workflow requires a VAT-registered company"));
    }
    if firm {
        d["signatory"] = json!(field(v, "signatory")?);
    } else {
        let kind = field(v, "type")?;
        if !matches!(kind.as_str(), "Customer" | "Vendor" | "Both") {
            return Err(bad("Invalid party type"));
        }
        d["type"] = json!(kind);
    }
    Ok(d)
}
fn tax(base: i64, rate: i64) -> i64 {
    // TVA in bani, rounded once per line.
    ((base as i128 * rate as i128 + 5000) / 10000) as i64
}
fn line(v: &Value, source: Option<(String, i64, String, Option<i64>)>) -> Result<Value> {
    let code = field(v, "code")?;
    if code.len() > 32
        || !code
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_./".contains(&c))
    {
        return Err(bad("Use a short alphanumeric item code"));
    }
    let rate = v["rate"]
        .as_i64()
        .filter(|r| (0..=10000).contains(r))
        .ok_or(bad("Enter tax as a percentage from 0 to 100"))?;
    let (desc, qty, unit, fixed) = match source {
        Some(s) => s,
        None => (
            field(v, "description")?,
            positive(v, "quantity", 1_000_000_000)?,
            field(v, "unit")?,
            None,
        ),
    };
    let price = match fixed {
        Some(p) => p,
        None => positive(v, "price", 100_000_000_000)?,
    };
    let base = (price as i128 * qty as i128 + 500) / 1000;
    if !(1..=100_000_000_000_000).contains(&base) {
        return Err(bad("Check line value"));
    }
    let base = base as i64;
    let integrated = tax(base, rate);
    Ok(
        json!({"description":desc,"quantity":qty,"unit":unit,"price":price,"base":base,"code":code,"rate":rate,"integrated":integrated,"total":base+integrated}),
    )
}
async fn document(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<String> {
    let kind = field(v, "kind")?;
    let party = number(&v["party"])?;
    let row=tx.query_opt("SELECT f.profile,p.details FROM finance_profiles f JOIN parties p ON p.branch=f.branch WHERE f.branch=$1 AND p.id=$2",&[&b,&party]).await?.ok_or(bad("Save your branch tax profile and select a party"))?;
    let (firm, contact): (Value, Value) = (row.get(0), row.get(1));
    let purchase = kind == "Order";
    if contact["type"] != "Both" && contact["type"] != if purchase { "Vendor" } else { "Customer" }
    {
        return Err(bad("Party type does not match"));
    }
    let day = issued(v)?;
    let due = date(v, "due")?;
    if due < day {
        return Err(bad("Due date precedes document date"));
    }
    if firm["country"] != "RO" || contact["country"] != "RO" {
        return Err(bad("Use Romanian company and party profiles"));
    }
    let place = field(v, "place")?;
    let delivery = field(v, "delivery")?;
    let supplier = if purchase { &contact } else { &firm };
    let rows = v["lines"]
        .as_array()
        .filter(|r| !r.is_empty() && r.len() <= 200)
        .ok_or(bad("Provide 1–200 invoice lines"))?;
    let mut lines = vec![];
    let (mut shipment, mut load) = (None, None);
    let mut head = String::new();
    match kind.as_str() {
        "Order" => {
            head = field(v, "head")?;
            if !matches!(
                head.as_str(),
                "Material purchases" | "Operating supplies" | "Contract services" | "Overheads"
            ) {
                return Err(bad("Invalid expense category"));
            }
            for r in rows {
                lines.push(line(r, None)?);
            }
        }
        "Sale" => {
            let id = number(&v["source"])?;
            let src=tx.query("SELECT s.unit,s.kg,u.material,u.grade FROM shipment_items s JOIN units u ON u.id=s.unit JOIN shipments d ON d.id=s.shipment WHERE s.branch=$1 AND s.shipment=$2 AND d.legacy_load IS NULL ORDER BY s.unit",&[&b,&id]).await?;
            if src.len() != rows.len() {
                return Err(bad("Select a current branch dispatch and price each item"));
            }
            for (r, x) in rows.iter().zip(src) {
                let unit: i32 = x.get(0);
                if r["stock"] != unit {
                    return Err(bad("Dispatch lines changed"));
                }
                let kg: i32 = x.get(1);
                let material = [
                    "Paper & cardboard",
                    "Plastic",
                    "Organic",
                    "Metal",
                    "Residue",
                ][x.get::<_, i32>(2) as usize];
                let desc = format!("{material} / {} · stock {unit}", x.get::<_, String>(3));
                lines.push(line(r, Some((desc, kg as i64 * 1000, "KG".into(), None)))?);
            }
            shipment = Some(id);
        }
        "Collection" => {
            let id = number(&v["source"])?;
            let r=tx.query_opt("SELECT gross-tare,rate FROM loads WHERE branch=$1 AND id=$2 AND stage=6 FOR UPDATE",&[&b,&id]).await?.ok_or(bad("Load must be fully dispatched and unpaid"))?;
            if tx
                .query_opt(
                    "SELECT FROM crm_requests WHERE load_id=$1 AND party<>$2",
                    &[&id, &party],
                )
                .await?
                .is_some()
            {
                return Err(bad("Invoice the customer linked to the portal booking"));
            }
            if rows.len() != 1 {
                return Err(bad("One collection line required"));
            }
            lines.push(line(
                &rows[0],
                Some((
                    format!("Waste collection · GP-{id}"),
                    r.get::<_, i32>(0) as i64,
                    "TNE".into(),
                    Some(r.get::<_, i32>(1) as i64 * 100),
                )),
            )?);
            load = Some(id);
        }
        _ => return Err(bad("Invalid document type")),
    }
    for (line, row) in lines.iter_mut().zip(rows) {
        if row["reverse"] == true {
            if contact["vat"] != true || line["rate"] != 0 {
                return Err(bad(
                    "Reverse charge requires two VAT registrations and zero charged VAT",
                ));
            }
            line["reverse"] = json!(true);
        } else if supplier["vat"] != true && line["rate"] != 0 {
            return Err(bad("Supplier is not VAT registered"));
        }
    }
    let totals = ["base", "integrated", "total"].map(|key| {
        lines
            .iter()
            .map(|l| l[key].as_i64().unwrap() as i128)
            .sum::<i128>()
    });
    if totals[2] > 500_000_000_000_000 {
        return Err(bad("Document total exceeds limit"));
    }
    let [base, i, total] = totals.map(|n| n as i64);
    let id: i32 = tx
        .query_one("SELECT nextval('documents_id_seq')::int", &[])
        .await?
        .get(0);
    let no = if purchase {
        format!("PO-{id}")
    } else {
        let year = day.year();
        let n:i32=tx.query_one("INSERT INTO document_sequences VALUES($1,$2,1) ON CONFLICT(cui,fy) DO UPDATE SET n=document_sequences.n+1 RETURNING n",&[&firm["cui"].as_str(),&year]).await?.get(0);
        if n > 999_999_999 {
            return Err(bad("Invoice series exhausted"));
        }
        let no = format!("GP{year}/{n:07}");
        if tx
            .query_opt(
                "SELECT FROM corrections WHERE branch=$1 AND number=$2",
                &[&b, &no],
            )
            .await?
            .is_some()
        {
            return Err(bad("Invoice series conflicts with a correction"));
        }
        no
    };
    tx.execute("INSERT INTO documents(id,branch,actor,party,kind,number,issued,due,firm,contact,place,delivery,lines,base,central,local_tax,integrated,total,shipment,load_id,cost_head) VALUES($1,$2,$3,$4,$5,$6,$7::text::date,$8::text::date,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)",&[&id,&b,&uid,&party,&kind,&no,&day.to_string(),&due.to_string(),&firm,&contact,&place,&delivery,&json!(lines),&base,&0_i64,&0_i64,&i,&total,&shipment,&load,&head]).await?;
    Ok(format!("Posted {kind} · {no}"))
}
async fn order_step(
    tx: &Transaction<'_>,
    b: i32,
    uid: i32,
    v: &Value,
    role: &str,
) -> Result<String> {
    let po = number(&v["id"])?;
    let step = field(v, "step")?;
    let row=tx.query_opt("SELECT issued::text,total FROM documents WHERE branch=$1 AND id=$2 AND kind='Order' FOR UPDATE",&[&b,&po]).await?.ok_or(bad("Unknown purchase order"))?;
    let stages: Vec<String> = tx
        .query("SELECT step FROM purchase_steps WHERE po=$1", &[&po])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    if stages.iter().any(|s| s == "Cancelled") {
        return Err(bad("Order is cancelled"));
    }
    let approved = stages.iter().any(|s| s == "Approved");
    let received = stages.iter().any(|s| s == "Received");
    match step.as_str() {
        "Approved" | "Cancelled" if !manager(role) => return Err(denied()),
        "Approved" if !approved => {}
        "Cancelled" if !received => {}
        "Received" if approved && !received => {}
        "Bill" if received => {
            let no = field(v, "reference")?;
            let day = issued(v)?.to_string();
            let due = date(v, "due")?.to_string();
            if day < row.get::<_, String>(0) || day > due {
                return Err(bad("Check bill date and due date"));
            }
            if positive(v, "amount", 500_000_000_000_000)? != row.get::<_, i64>(1) {
                return Err(bad("Vendor total does not match the received order"));
            }
            tx.execute("INSERT INTO documents(branch,actor,party,kind,number,issued,due,firm,contact,place,delivery,lines,base,central,local_tax,integrated,total,po,cost_head) SELECT branch,$3,party,'Bill',$4,$5::text::date,$6::text::date,firm,contact,place,delivery,lines,base,central,local_tax,integrated,total,id,cost_head FROM documents WHERE branch=$1 AND id=$2",&[&b,&po,&uid,&no,&day,&due]).await?;
            return Ok(format!("Matched vendor bill {no} · PO-{po}"));
        }
        _ => return Err(bad("Order cannot make this transition")),
    }
    let note = field(v, "note")?;
    tx.execute(
        "INSERT INTO purchase_steps(branch,po,step,actor,note) VALUES($1,$2,$3,$4,$5)",
        &[&b, &po, &step, &uid, &note],
    )
    .await?;
    Ok(format!("PO-{po} · {step}"))
}
async fn payment(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value, role: &str) -> Result<String> {
    let id = number(&v["id"])?;
    let r=tx.query_opt("SELECT number,issued::text,total+coalesce((SELECT sum(total)::bigint FROM corrections WHERE document=documents.id),0),load_id,kind FROM documents WHERE branch=$1 AND id=$2 AND kind<>'Order' FOR UPDATE",&[&b,&id]).await?.ok_or(bad("Select a posted invoice or vendor bill"))?;
    let day = issued(v)?.to_string();
    if day < r.get::<_, String>(1) {
        return Err(bad("Payment predates document"));
    }
    let reference = field(v, "reference")?;
    let paid: i64 = tx
        .query_one(
            "SELECT coalesce(sum(amount),0)::bigint FROM settlements WHERE document=$1",
            &[&id],
        )
        .await?
        .get(0);
    let total: i64 = r.get(2);
    let (amount, method, reversal) = if v["action"] == "fin_reverse" {
        if !manager(role) {
            return Err(denied());
        }
        let p = number(&v["payment"])?;
        let row=tx.query_opt("SELECT amount,method FROM settlements WHERE branch=$1 AND document=$2 AND id=$3 AND reversal IS NULL AND paid<=$4::text::date AND NOT EXISTS(SELECT 1 FROM settlements WHERE reversal=$3)",&[&b,&id,&p,&day]).await?.ok_or(bad("Payment unavailable or already reversed"))?;
        (-row.get::<_, i64>(0), row.get::<_, String>(1), Some(p))
    } else {
        let method = field(v, "method")?;
        if !matches!(method.as_str(), "Cash" | "Bank" | "Cheque") {
            return Err(bad("Select a payment method"));
        }
        (positive(v, "amount", total)?, method, None)
    };
    if !(0..=total).contains(&(paid + amount)) {
        return Err(bad("Amount exceeds the current balance"));
    }
    tx.execute("INSERT INTO settlements(branch,document,paid,amount,method,reference,actor,reversal) VALUES($1,$2,$3::text::date,$4,$5,$6,$7,$8)",&[&b,&id,&day,&amount,&method,&reference,&uid,&reversal]).await?;
    if let Some(load) = r.get::<_, Option<i32>>(3) {
        let complete = paid + amount == total;
        tx.execute("UPDATE loads SET stage=CASE WHEN $3 THEN 7 ELSE 6 END,reference=CASE WHEN $3 THEN $4 ELSE '' END WHERE branch=$1 AND id=$2",&[&b,&load,&complete,&reference]).await?;
    }
    let label = if reversal.is_some() {
        "Reversal"
    } else if r.get::<_, String>(4) == "Bill" {
        "Vendor payment"
    } else {
        "Customer receipt"
    };
    Ok(format!("{label} · {} · {reference}", r.get::<_, String>(0)))
}
pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<()> {
    if !access(role) {
        return Err(denied());
    }
    let configured = tx
        .query_opt(
            "SELECT FROM finance_profiles WHERE branch=$1 AND profile->>'country'='RO'",
            &[&b],
        )
        .await?
        .is_some();
    if v.get("issued").is_some() {
        check_period(
            tx,
            b,
            &issued(v)?.to_string(),
            matches!(
                v["action"].as_str(),
                Some("fin_note" | "fin_document" | "fin_step")
            ),
        )
        .await?;
    }
    let msg = match v["action"].as_str().unwrap_or("") {
        "fin_profile" => {
            if !manager(role) {
                return Err(denied());
            }
            let profile = identity(v, true)?;
            if tx.query_opt("SELECT 1 FROM finance_profiles WHERE branch=$1 AND profile->>'cui'<>$2 AND (EXISTS(SELECT FROM documents WHERE branch=$1) OR EXISTS(SELECT FROM hr_runs WHERE branch=$1 AND status<>'Void'))",&[&b,&profile["cui"].as_str()]).await?.is_some(){return Err(bad("A posted branch cannot change CUI"));}
            tx.execute("INSERT INTO finance_profiles VALUES($1,$2) ON CONFLICT(branch) DO UPDATE SET profile=excluded.profile",&[&b,&profile]).await?;
            "Saved branch tax profile".to_string()
        }
        "fin_party" => {
            let details = identity(v, false)?;
            if v["id"].is_number() {
                let id = number(&v["id"])?;
                if tx.query_opt("SELECT FROM crm_clients c JOIN parties p ON p.id=c.party WHERE c.party=$1 AND c.branch=$2 AND (p.details->>'cui'<>$3 OR $4='Vendor')",&[&id,&b,&details["cui"].as_str(),&details["type"].as_str()]).await?.is_some(){
                    return Err(bad("A portal account cannot change tax identity or become vendor-only"));
                }
                if tx
                    .execute(
                        "UPDATE parties SET details=$3 WHERE branch=$1 AND id=$2",
                        &[&b, &id, &details],
                    )
                    .await?
                    != 1
                {
                    return Err(bad("Unknown party"));
                }
            } else {
                tx.execute(
                    "INSERT INTO parties(branch,details) VALUES($1,$2)",
                    &[&b, &details],
                )
                .await?;
            }
            format!("Saved party · {}", field(v, "name")?)
        }
        "fin_document" => document(tx, b, uid, v).await?,
        "fin_step" => order_step(tx, b, uid, v, role).await?,
        "fin_payment" | "fin_reverse" => payment(tx, b, uid, v, role).await?,
        _ if configured => closing::apply(tx, b, uid, role, v).await?,
        _ => return Err(bad("Configure a Romanian branch profile first")),
    };
    tx.execute("INSERT INTO events(branch,actor,time,description,admin_only) VALUES($1,$2,$3::text::timestamp,$4,true)",&[&b,&uid,&now(),&msg]).await?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tva_rounding() {
        assert_eq!(tax(10002, 2100), 2100);
        assert_eq!(tax(10006, 2100), 2101);
        assert_eq!(tax(50, 2100), 11);
    }
    #[test]
    fn fixed_collection_rate() {
        let v = json!({"code":"999999","rate":1800,"price":10});
        let l = line(
            &v,
            Some(("Pickup".into(), 1750, "TNE".into(), Some(125000))),
        )
        .unwrap();
        assert_eq!(l["base"], 218750);
        assert_eq!(l["total"], 258125);
    }
}
