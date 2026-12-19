// All training and recommendations are scoped to a single authorized branch.
use super::*;
use chrono::NaiveDate;
use deadpool_postgres::Transaction;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn n(v: &Value) -> f64 {
    v.as_f64().unwrap_or_default()
}
fn mean(y: &[f64]) -> f64 {
    y.iter().sum::<f64>() / y.len().max(1) as f64
}
fn slope(x: &[f64], y: &[f64]) -> f64 {
    let (a, b) = (mean(x), mean(y));
    let var = x.iter().map(|v| (v - a).powi(2)).sum::<f64>();
    if var == 0. {
        return 0.;
    }
    x.iter().zip(y).map(|(x, y)| (x - a) * (y - b)).sum::<f64>() / var
}
// Fit seven weekday effects plus a shared trend on complete weeks.
// Centering by week makes the weekday and trend terms orthogonal.
fn predict(y: &[f64], model: usize) -> Vec<f64> {
    let weeks = y.len() / 7;
    let y = &y[y.len() - weeks * 7..];
    let levels: Vec<_> = y.chunks_exact(7).map(mean).collect();
    let x: Vec<_> = (0..weeks).map(|i| i as f64).collect();
    let trend = slope(&x, &levels);
    (0..7)
        .map(|d| {
            let weekday = mean(&y.iter().skip(d).step_by(7).copied().collect::<Vec<_>>());
            match model {
                0 => mean(&y[y.len() - 14..]),
                1 => weekday,
                _ => (weekday + trend * (weeks as f64 - mean(&x))).max(0.),
            }
        })
        .collect()
}
fn forecast(days: &[Value]) -> Value {
    let y: Vec<_> = days
        .iter()
        .skip_while(|d| d["loads"] == 0)
        .map(|d| n(&d["kg"]))
        .collect();
    let active = y.iter().filter(|x| **x > 0.).count();
    let mut out = json!({"span":y.len(),"active":active});
    if y.len() < 28 || active < 8 || y.iter().rev().take(14).all(|v| *v == 0.) {
        return out;
    }
    let split = y.len() - 7;
    let scores: Vec<_> = (0..3)
        .map(|m| {
            predict(&y[..split], m)
                .iter()
                .zip(&y[split..])
                .map(|(a, b)| (a - b).abs())
                .sum::<f64>()
                / 7.
        })
        .collect();
    let model = (0..3)
        .min_by(|a, b| scores[*a].total_cmp(&scores[*b]))
        .unwrap_or(0);
    out["model"] = json!(
        [
            "Trailing 14-day mean",
            "Weekday average",
            "Weekday regression with trend"
        ][model]
    );
    out["mae"] = json!(scores[model].round());
    out["values"] = json!(
        predict(&y, model)
            .iter()
            .map(|x| x.round() as i64)
            .collect::<Vec<_>>()
    );
    out
}
fn distance(a: &Value, b: &Value) -> f64 {
    let (x, y) = (n(&a["lat"]).to_radians(), n(&b["lat"]).to_radians());
    let z = (n(&a["lon"]) - n(&b["lon"])).to_radians();
    let h = ((x - y) / 2.).sin().powi(2) + x.cos() * y.cos() * (z / 2.).sin().powi(2);
    12742. * h.clamp(0., 1.).sqrt().asin()
}
fn length(p: &[Value]) -> f64 {
    p.windows(2).map(|w| distance(&w[0], &w[1])).sum()
}
fn optimize(stops: &[Value]) -> Vec<Value> {
    let mut best = stops.to_vec();
    if stops.len() < 4 {
        return best;
    }
    // Two seeds, then repeated best-improvement 2-opt with fixed endpoints.
    let mut seed = best.clone();
    for i in 1..seed.len() - 1 {
        let nearest = (i..seed.len() - 1)
            .min_by(|a, b| {
                distance(&seed[i - 1], &seed[*a]).total_cmp(&distance(&seed[i - 1], &seed[*b]))
            })
            .unwrap();
        seed.swap(i, nearest)
    }
    for mut path in [best.clone(), seed] {
        for _ in 0..64 {
            let mut gain = 0.000001;
            let mut flip = None;
            for i in 1..path.len() - 2 {
                for j in i + 1..path.len() - 1 {
                    let (a, b, c, d) = (&path[i - 1], &path[i], &path[j], &path[j + 1]);
                    let improvement =
                        distance(a, b) + distance(c, d) - distance(a, c) - distance(b, d);
                    if improvement > gain {
                        gain = improvement;
                        flip = Some((i, j))
                    }
                }
            }
            let Some((i, j)) = flip else { break };
            path[i..=j].reverse()
        }
        if length(&path) < length(&best) {
            best = path
        }
    }
    best
}
fn date(v: &Value) -> Result<NaiveDate> {
    v.as_str()
        .unwrap_or_default()
        .parse()
        .map_err(|_| bad("Invalid planning date"))
}
fn maintenance(t: &Value) -> Result<Value> {
    let readings = rows(&t["readings"]);
    let x: Vec<_> = readings.iter().map(|r| n(&r[0])).collect();
    let y: Vec<_> = readings.iter().map(|r| n(&r[1])).collect();
    let mut result =
        json!({"plate":t["plate"],"samples":x.len(),"km":y.last(),"age":x.last().map(|d|-d)});
    if x.len() >= 3 && x[x.len() - 1] - x[0] >= 7. && x[x.len() - 1] >= -14. {
        let rate = slope(&x, &y);
        result["daily"] = json!((rate * 10.).round() / 10.);
        result["month"] = json!((y[y.len() - 1] + rate * (30. - x[x.len() - 1])).round());
    }
    // Repeated consumption spikes are a prompt to inspect logs and equipment.
    // Use robust historical dispersion so one unusual refill cannot set the baseline.
    if x.len() >= 8 && x[x.len() - 1] >= -14. {
        let rates: Vec<_> = readings
            .windows(2)
            .filter_map(|w| {
                let km = n(&w[1][1]) - n(&w[0][1]);
                let fuel = n(&w[1][2]);
                (km > 0. && fuel > 0.).then(|| 100. * fuel / km)
            })
            .collect();
        if rates.len() >= 7 {
            let (history, recent) = rates.split_at(rates.len() - 2);
            let median = |mut values: Vec<f64>| {
                values.sort_by(f64::total_cmp);
                (values[values.len() / 2] + values[(values.len() - 1) / 2]) / 2.
            };
            let baseline = median(history.to_vec());
            let mad = median(history.iter().map(|v| (v - baseline).abs()).collect());
            let cutoff = baseline + (3. * mad).max(baseline * 0.25);
            result["fuel"] = json!({"baseline":baseline,"recent":mean(recent),"alert":recent.iter().all(|v|*v>cutoff)});
        }
    }
    let mut groups: BTreeMap<String, Vec<NaiveDate>> = BTreeMap::new();
    let mut open = vec![];
    for j in rows(&t["jobs"]) {
        if j["status"] == "Completed" {
            groups
                .entry(field(j, "job")?.to_lowercase())
                .or_default()
                .push(date(&j["finished"])?);
        } else {
            open.push(j)
        }
    }
    let mut predicted = vec![];
    for (name, mut dates) in groups {
        dates.sort();
        dates.dedup();
        if dates.len() < 3
            || open
                .iter()
                .any(|j| j["job"].as_str().unwrap_or_default().to_lowercase() == name)
        {
            continue;
        }
        let mut intervals: Vec<_> = dates.windows(2).map(|p| (p[1] - p[0]).num_days()).collect();
        intervals.sort();
        let gap = (intervals[intervals.len() / 2] + intervals[(intervals.len() - 1) / 2]) / 2;
        let Some(due) = dates
            .last()
            .unwrap()
            .checked_add_signed(Duration::days(gap))
        else {
            continue;
        };
        predicted.push(json!({"job":name,"due":due.to_string(),"interval":gap,"count":dates.len()}))
    }
    predicted.sort_by(|a, b| a["due"].as_str().cmp(&b["due"].as_str()));
    result["prediction"] = json!(predicted.first());
    result["open"] = json!(open);
    Ok(result)
}
fn eligible(t: &Value, q: &Value) -> bool {
    let day = q["requested"]
        .as_str()
        .unwrap_or_default()
        .get(..10)
        .unwrap_or_default();
    t["active"] == true
        && t["busy"] == false
        && t["driving"] == false
        && n(&t["capacity"]) >= n(&q["kg"])
        && t["expiry"].as_str().is_none_or(|end| end >= day)
        && !rows(&t["reserved"]).iter().any(|r| r == day)
        && !rows(&t["jobs"]).iter().any(|j| {
            j["status"] == "In service"
                || j["status"] == "Planned" && j["due"].as_str().is_some_and(|due| due <= day)
        })
}
// Augmenting paths can move an earlier request to another eligible truck,
// but never displace it without a replacement.
fn place(
    i: usize,
    options: &[Vec<usize>],
    owners: &mut [Option<usize>],
    seen: &mut [bool],
) -> bool {
    for &t in &options[i] {
        if seen[t] {
            continue;
        }
        seen[t] = true;
        if owners[t].is_none_or(|other| place(other, options, owners, seen)) {
            owners[t] = Some(i);
            return true;
        }
    }
    false
}
fn schedule(fleet: &[Value], requests: &mut [Value]) {
    let options: Vec<Vec<usize>> = requests
        .iter()
        .map(|q| {
            fleet
                .iter()
                .enumerate()
                .filter_map(|(i, t)| (q["blocked"].is_null() && eligible(t, q)).then_some(i))
                .collect()
        })
        .collect();
    let mut owners = vec![None; fleet.len()];
    for (i, q) in requests.iter_mut().enumerate() {
        if !q["blocked"].is_null() {
            continue;
        }
        let mut seen = vec![false; fleet.len()];
        if !place(i, &options, &mut owners, &mut seen) {
            q["blocked"] = if options[i].is_empty() {
                json!(
                    "No eligible truck. Check capacity, driver, licence, booking, route and service dates."
                )
            } else {
                json!("Eligible trucks allocated to earlier requests")
            };
        }
    }
    for (t, i) in owners.into_iter().enumerate() {
        if let Some(i) = i {
            for key in ["plate", "driver", "capacity"] {
                requests[i][key] = fleet[t][key].clone()
            }
        }
    }
}
fn signature(b: i32, kind: &str, v: &Value) -> String {
    format!("{:x}", Sha256::digest(format!("{b}/{kind}/{v}")))
}
fn compute(data: Value, b: i32) -> Result<Value> {
    let today = date(&data["today"])?;
    let days = rows(&data["days"]);
    let fleet = rows(&data["fleet"]);
    let mut requests = rows(&data["requests"]).to_vec();
    schedule(fleet, &mut requests);
    for q in &mut requests {
        if q["blocked"].is_null() {
            q["key"] = json!(signature(b, "book", q))
        }
    }
    let mut routes = vec![];
    for r in rows(&data["routes"]) {
        let mut route = r.clone();
        let original = rows(&r["stops"]);
        let proposed = optimize(original);
        let (before, after) = (length(original), length(&proposed));
        route["before"] = json!(before);
        route["after"] = json!(after);
        if before - after >= 0.01 {
            route["proposed"] = json!(proposed);
            route["key"] = json!(signature(b, "route", &route));
        }
        routes.push(route);
    }
    let mut service = vec![];
    for t in fleet {
        let mut m = maintenance(t)?;
        if !m["prediction"].is_null() && rows(&m["open"]).is_empty() {
            let due = date(&m["prediction"]["due"])?;
            if due <= today + Duration::days(30) && t["busy"] == false && t["driving"] == false {
                let scheduled = (0..=14)
                    .map(|n| due.max(today) + Duration::days(n))
                    .find(|d| !rows(&t["reserved"]).contains(&json!(d.to_string())));
                if let Some(day) = scheduled {
                    m["schedule"] = json!(day.to_string());
                    m["key"] = json!(signature(b, "service", &m));
                }
            }
        }
        service.push(m)
    }
    let stats = |period: &[Value]| {
        let total = |key: &str| period.iter().map(|d| n(&d[key])).sum::<f64>();
        json!({"kg":total("kg"),"loads":total("loads"),"sorted":total("sorted"),"recovered":total("recovered")})
    };
    Ok(
        json!({"today":data["today"],"forecast":forecast(days),"history":&days[days.len()-14..],
 "current":stats(&days[days.len()-28..]),"previous":stats(&days[days.len()-56..days.len()-28]),
 "late":data["late"],"held":data["held"],"queue":data["queue"],"routes":routes,"requests":requests,"service":service}),
    )
}
pub async fn read(tx: &Transaction<'_>, b: i32, role: &str) -> Result<Value> {
    if !fleet::permitted(role, "route") {
        return Err(denied());
    }
    let data: Value = tx
        .query_one(include_str!("automation.sql"), &[&b])
        .await?
        .get(0);
    tokio::task::spawn_blocking(move || compute(data, b))
        .await
        .map_err(|_| bad("Planning unavailable"))?
}
pub async fn apply(tx: &Transaction<'_>, b: i32, uid: i32, role: &str, v: &Value) -> Result<()> {
    if !fleet::permitted(role, "route") {
        return Err(denied());
    }
    let plate = field(v, "plate")?;
    let key = field(v, "key")?;
    tx.query_one("SELECT pg_advisory_xact_lock(714,$1)", &[&b])
        .await?;
    fleet::lock(tx, b, &plate).await?;
    let plan = read(tx, b, role).await?;
    let find = |group: &str| {
        rows(&plan[group])
            .iter()
            .find(|r| r["key"] == key && r["plate"] == plate)
    };
    let detail;
    if let Some(r) = find("routes") {
        detail = format!(
            "updated route #{} · {:.2} direct km saved",
            r["id"],
            n(&r["before"]) - n(&r["after"])
        );
        let id = number(&r["id"])?;
        if tx.execute("UPDATE routes SET stops=$3 WHERE branch=$1 AND id=$2 AND status='Planned' AND progress=0 AND stops=$4",&[&b,&id,&r["proposed"],&r["stops"]]).await?!=1{return Err(bad("Route changed"))}
    } else if let Some(q) = find("requests") {
        detail = format!("booked request #{}", q["id"]);
        crm::staff(
            tx,
            b,
            uid,
            role,
            &json!({"action":"crm_accept","party":q["party"],"id":q["id"],"plate":plate}),
        )
        .await?;
    } else if let Some(m) = find("service") {
        detail = format!("planned service for {}", m["schedule"]);
        fleet::apply(tx,b,uid,&json!({"action":"service","plate":plate,"due":m["schedule"],"job":m["prediction"]["job"]})).await?;
    } else {
        return Err(bad("Recommendation changed. Refresh Automation."));
    }
    store::event(
        tx,
        uid,
        b,
        &format!("Approved automation · {plate} · {detail} · {}", &key[..12]),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn endpoints_and_membership() {
        let p: Vec<_> = [0, 3, 1, 2, 4]
            .iter()
            .map(|i| json!({"lat":44,"lon":i}))
            .collect();
        let out = optimize(&p);
        assert!(length(&out) < length(&p));
        assert_eq!(out.first(), p.first());
        assert_eq!(out.last(), p.last());
        for item in &p {
            assert!(out.contains(item))
        }
        assert_eq!(optimize(&p[..3]), p[..3]);
    }
    #[test]
    fn selection_and_abstention() {
        let mut d: Vec<_> = (0..56)
            .map(|i| json!({"kg":100+i%7*30+i/7*7,"loads":1}))
            .collect();
        assert!(forecast(&d[..27])["values"].is_null());
        let f = forecast(&d);
        assert_eq!(f["mae"], 0.0);
        assert_eq!(f["values"][0], 156);
        for day in &mut d[42..] {
            day["kg"] = json!(0)
        }
        assert!(forecast(&d)["values"].is_null());
    }
    #[test]
    fn matching_respects_constraints() {
        let truck = json!({"busy":false,"driving":false,"active":true,"plate":"A","capacity":2000});
        let mut b = truck.clone();
        b["plate"] = json!("B");
        b["expiry"] = json!("2026-01-01");
        let mut q = [
            json!({"requested":"2026-01-01T13:00","kg":120}),
            json!({"requested":"2026-01-02T13:00","kg":120}),
            json!({"requested":"2026-01-02T13:00","kg":3000}),
        ];
        schedule(&[truck.clone(), b], &mut q);
        assert_eq!(q[0]["plate"], "B");
        assert_eq!(q[1]["plate"], "A");
        assert!(q[2]["blocked"].is_string());
        let mut t = truck;
        t["jobs"] = json!([{"status":"Planned","due":"2026-01-02"}]);
        assert!(!eligible(&t, &q[1]));
        t["reserved"] = json!(["2026-01-01"]);
        assert!(!eligible(&t, &q[0]));
    }
    #[test]
    fn repeated_fuel_anomaly() {
        let readings: Vec<_> = (0..8)
            .map(|i| json!([i - 7, 100 * i, if i >= 6 { 42 } else { 25 }]))
            .collect();
        let t = json!({"readings":readings});
        assert_eq!(maintenance(&t).unwrap()["fuel"]["alert"], true);
    }
    #[test]
    fn maintenance_projection() {
        let mut t = json!({"readings":[[-20,1000],[-10,1200],[0,1400]],"jobs":[]});
        let m = maintenance(&t).unwrap();
        assert_eq!(m["month"], 2000.0);
        assert!(m["prediction"].is_null());
        t["readings"] = json!([[-60, 1000], [-30, 1500], [-20, 2000]]);
        assert!(maintenance(&t).unwrap()["daily"].is_null());
    }
}
