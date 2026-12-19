use super::*;
use deadpool_postgres::Transaction;
use std::collections::BTreeSet;

pub fn allowed(role: &str, action: &str) -> bool {
    match action {
        "release" => matches!(role, "Manager" | "Administrator"),
        "bale" | "count" | "move" | "hold" | "ship" | "receipt" => {
            matches!(role, "Manager" | "Administrator" | "Sorter")
        }
        _ => false,
    }
}

// Keep the original five reporting groups. The non-recovered group includes
// loss for old dashboard clients, while only physical residue becomes stock.
pub fn sorting(v: &mut Value) -> Result<Value> {
    let outputs = if v["outputs"].is_null() {
        let weights: [u32; 5] = serde_json::from_value(v["weights"].clone())
            .map_err(|_| bad("Enter whole kilograms"))?;
        weights
            .iter()
            .enumerate()
            .filter(|(_, kg)| **kg > 0)
            .map(|(m, kg)| json!({"material":m,"kg":kg,"bin":"Receiving","grade":"Standard"}))
            .collect::<Vec<_>>()
    } else {
        v["outputs"]
            .as_array()
            .ok_or(bad("Invalid output list"))?
            .clone()
    };
    if outputs.is_empty() || outputs.len() > 100 {
        return Err(bad("Enter 1 to 100 material outputs"));
    }
    let loss = if v["loss"].is_null() || v["loss"] == 0 {
        0
    } else {
        number(&v["loss"])?
    };
    let reason = if loss > 0 {
        field(v, "loss_reason")?
    } else {
        String::new()
    };
    let mut weights = [0i32; 5];
    weights[4] = loss;
    let mut lines = vec![];
    for row in outputs {
        let m = row["material"]
            .as_u64()
            .filter(|m| *m < 5)
            .ok_or(bad("Invalid material"))? as usize;
        let kg = number(&row["kg"])?;
        weights[m] = weights[m]
            .checked_add(kg)
            .filter(|k| *k <= 1_000_000)
            .ok_or(bad("Weight exceeds maximum load"))?;
        let hold = if row["held"] == true {
            field(&row, "reason")?
        } else {
            String::new()
        };
        lines.push(json!({"material":m,"kg":kg,"bin":field(&row,"bin")?,"grade":field(&row,"grade")?,"hold":hold}));
    }
    let inspection = if v["outputs"].is_null() {
        "Standard".into()
    } else {
        field(v, "inspection")?
    };
    v["weights"] = json!(weights);
    Ok(json!({"outputs":lines,"inspection":inspection,"loss":loss,"reason":reason}))
}
pub async fn receive(tx: &Transaction<'_>, b: i32, uid: i32, id: i32, plan: &Value) -> Result<()> {
    let loss = plan["loss"].as_i64().unwrap() as i32;
    tx.execute("INSERT INTO batches(branch,load_id,operator_id,inspection,loss,loss_reason) VALUES($1,$2,$3,$4,$5,$6)",&[&b,&id,&uid,&plan["inspection"].as_str(),&loss,&plan["reason"].as_str()]).await?;
    tx.execute("INSERT INTO units(branch,batch,actor,material,grade,kg,bin,hold) SELECT $1,$2,$3,material,grade,kg,bin,hold FROM jsonb_to_recordset($4::jsonb) x(material int,grade text,kg int,bin text,hold text)",&[&b,&id,&uid,&plan["outputs"]]).await?;
    Ok(())
}

struct Item {
    id: i32,
    kg: i32,
    material: i32,
    grade: String,
    loose: bool,
    bin: String,
    hold: String,
}
async fn select(tx: &Transaction<'_>, b: i32, v: &Value, handling: bool) -> Result<Vec<Item>> {
    let mut rows = v["items"]
        .as_array()
        .filter(|a| !a.is_empty() && a.len() <= 200)
        .ok_or(bad("Select 1 to 200 stock items"))?
        .clone();
    rows.sort_by_key(|r| r["id"].as_i64());
    let mut items = vec![];
    let mut seen = BTreeSet::new();
    for r in rows {
        let id = number(&r["id"])?;
        if !seen.insert(id) {
            return Err(bad("Select each stock item only once"));
        }
        tx.query_opt(
            "SELECT id FROM units WHERE branch=$1 AND id=$2 FOR UPDATE",
            &[&b, &id],
        )
        .await?
        .ok_or(bad("Unknown stock item"))?;
        let s=tx.query_one("SELECT remaining,material,grade,batch IS NOT NULL,bin,hold FROM stock WHERE branch=$1 AND id=$2",&[&b,&id]).await?;
        let remaining: i32 = s.get(0);
        let loose: bool = s.get(3);
        let hold: String = s.get(5);
        let kg = if handling {
            remaining
        } else {
            number(&r["kg"])?
        };
        if remaining <= 0 || kg > remaining || (!loose && kg != remaining) {
            return Err(bad(
                "Insufficient stock or partial bale. Refresh inventory.",
            ));
        }
        if !handling && !hold.is_empty() {
            return Err(bad("Stock is on quality hold"));
        }
        items.push(Item {
            id,
            kg,
            material: s.get(1),
            grade: s.get(2),
            loose,
            bin: s.get(4),
            hold,
        });
    }
    Ok(items)
}

async fn ship(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value, items: &[Item]) -> Result<String> {
    let destination = field(v, "destination")?;
    let buyer = field(v, "buyer")?;
    let vehicle = field(v, "vehicle")?;
    let manifest = field(v, "manifest")?;
    let id:i32=tx.query_one("INSERT INTO shipments(branch,buyer,destination,vehicle,manifest,actor) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",&[&b,&buyer,&destination,&vehicle,&manifest,&uid]).await?.get(0);
    for i in items {
        tx.execute(
            "INSERT INTO shipment_items(branch,shipment,unit,kg) VALUES($1,$2,$3,$4)",
            &[&b, &id, &i.id, &i.kg],
        )
        .await?;
    }
    environment::check_shipment(tx, b, id).await?;
    let rows=tx.query("SELECT id FROM loads WHERE branch=$1 AND stage=5 AND id IN (SELECT batch FROM shipped_mass WHERE shipment=$2) ORDER BY id FOR UPDATE",&[&b,&id]).await?;
    for r in rows {
        let batch: i32 = r.get(0);
        let balance=tx.query_one("SELECT l.gross-l.tare-p.loss-(SELECT sum(kg) FROM shipped_mass WHERE batch=l.id), (SELECT string_agg(DISTINCT destination,', ') FROM shipments WHERE id IN (SELECT shipment FROM shipped_mass WHERE batch=l.id)) FROM loads l JOIN batches p ON l.id=p.load_id WHERE l.branch=$1 AND l.id=$2",&[&b,&batch]).await?;
        let left: i64 = balance.get(0);
        if left < 0 {
            return Err(bad("Batch reconciliation failed"));
        }
        if left == 0 {
            tx.execute(
                "UPDATE loads SET stage=6,destination=$3 WHERE branch=$1 AND id=$2",
                &[&b, &batch, &balance.get::<_, String>(1)],
            )
            .await?;
            store::event(
                tx,
                uid,
                b,
                &format!("GP-{batch} · Fully dispatched · Ready for billing"),
            )
            .await?;
        }
    }
    Ok(format!(
        "DS-{id} · {} kg to {buyer} · {manifest}",
        items.iter().map(|i| i.kg as i64).sum::<i64>()
    ))
}

// Preserve clients using the original whole-load operation only while every
// output is still loose, available and untouched.
pub async fn legacy_dispatch(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<()> {
    let load = number(&v["id"])?;
    let rows = tx
        .query(
            "SELECT id,kg FROM stock WHERE branch=$1 AND batch=$2 ORDER BY id",
            &[&b, &load],
        )
        .await?;
    let items: Vec<_> = rows
        .iter()
        .map(|r| json!({"id":r.get::<_,i32>(0),"kg":r.get::<_,i32>(1)}))
        .collect();
    let data = json!({"items":items,"destination":field(v,"destination")?,"buyer":field(v,"destination")?,"manifest":format!("Whole GP-{load}"),"vehicle":"Not recorded"});
    let selected = select(tx, b, &data, false).await?;
    let msg = ship(tx, b, uid, &data, &selected).await?;
    store::event(tx, uid, b, &msg).await
}

pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, v: &Value) -> Result<()> {
    let action = field(v, "action")?;
    let msg = if action == "receipt" {
        let id = number(&v["id"])?;
        let receipt = field(v, "receipt")?;
        if tx.execute("UPDATE shipments SET receipt=$3,receiver=$4,received=now() WHERE branch=$1 AND id=$2 AND receipt IS NULL AND legacy_load IS NULL",&[&b,&id,&receipt,&uid]).await?!=1{return Err(bad("Shipment unavailable or already acknowledged"))}
        format!("DS-{id} · Receipt · {receipt}")
    } else {
        let handling = matches!(action.as_str(), "count" | "move" | "hold" | "release");
        let items = select(tx, b, v, handling).await?;
        let first = &items[0];
        match action.as_str() {
            "ship" => ship(tx, b, uid, v, &items).await?,
            "bale" => {
                if first.material == 4
                    || items
                        .iter()
                        .any(|i| !i.loose || i.material != first.material || i.grade != first.grade)
                {
                    return Err(bad(
                        "Bale only loose recovered stock of one material and grade",
                    ));
                }
                let kg = number(&v["kg"])?;
                if items.iter().map(|i| i.kg as i64).sum::<i64>() != kg as i64 {
                    return Err(bad("Bale weight must match inputs"));
                }
                let bin = field(v, "bin")?;
                let id:i32=tx.query_one("INSERT INTO units(branch,material,grade,kg,bin,actor) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",&[&b,&first.material,&first.grade,&kg,&bin,&uid]).await?.get(0);
                for i in items {
                    tx.execute(
                        "INSERT INTO bale_inputs(branch,bale,source,kg) VALUES($1,$2,$3,$4)",
                        &[&b, &id, &i.id, &i.kg],
                    )
                    .await?;
                }
                format!("BL-{id} · Baled {kg} kg · {bin}")
            }
            _ => {
                if items.len() != 1 {
                    return Err(bad("Select one stock item"));
                }
                let mut count = None;
                let (bin, hold, note) = match action.as_str() {
                    "count" => {
                        if v["expected"] != first.kg || v["bin"] != first.bin {
                            return Err(bad("Stock changed. Refresh and recount."));
                        }
                        let measured = if v["counted"] == 0 {
                            0
                        } else {
                            number(&v["counted"])?
                        };
                        count = Some(measured);
                        let mut hold = first.hold.clone();
                        if measured != first.kg && hold.is_empty() {
                            hold = "Stock discrepancy · recount required".to_string()
                        }
                        let note = format!(
                            "Counted {measured} kg in {} · expected {} kg · {}",
                            first.bin,
                            first.kg,
                            field(v, "reason")?
                        );
                        (first.bin.clone(), hold, note)
                    }
                    "move" => {
                        let bin = field(v, "bin")?;
                        if bin == first.bin {
                            return Err(bad("Choose another bin"));
                        }
                        (
                            bin.clone(),
                            first.hold.clone(),
                            format!("Moved {} kg from {} to {bin}", first.kg, first.bin),
                        )
                    }
                    "hold" if first.hold.is_empty() => {
                        let reason = field(v, "reason")?;
                        (
                            first.bin.clone(),
                            reason.clone(),
                            format!("Held · {reason}"),
                        )
                    }
                    "release" if !first.hold.is_empty() => (
                        first.bin.clone(),
                        String::new(),
                        format!("Released · {}", field(v, "reason")?),
                    ),
                    _ => return Err(bad("Stock status changed")),
                };
                if action=="release" && tx.query_opt("SELECT counted,expected FROM stock_history WHERE unit=$1 AND branch=$2 AND counted IS NOT NULL ORDER BY id DESC LIMIT 1",&[&first.id,&b]).await?.is_some_and(|r|r.get::<_,i32>(0)!=r.get::<_,i32>(1)){
                    return Err(bad("A matching physical recount is required before release"))
                }
                tx.execute(
                    "UPDATE units SET bin=$3,hold=$4 WHERE branch=$1 AND id=$2",
                    &[&b, &first.id, &bin, &hold],
                )
                .await?;
                tx.execute(
                    "INSERT INTO stock_history(branch,unit,actor,description,expected,counted,bin) VALUES($1,$2,$3,$4,$5,$6,$7)",
                    &[&b, &first.id, &uid, &note,&count.map(|_|first.kg),&count,&bin],
                )
                .await?;
                format!(
                    "{}-{} · {note}",
                    if first.loose { "LT" } else { "BL" },
                    first.id
                )
            }
        }
    };
    store::event(tx, uid, b, &msg).await
}
