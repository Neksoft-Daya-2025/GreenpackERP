use super::*;
use deadpool_postgres::Transaction;
const PLANTS: [&str;4] = ["Plant 1","Plant 2","Yard","External press"];
const CAUSES: [&str;8] = ["Blockage","Belt wrap","Cleaning","Mechanical failure","Electrical failure","Optical sorter issue","Lack of staff","Lack of material"];
fn amount(v:&Value,k:&str,max:i64)->Result<i32> {
    v[k].as_i64().filter(|n| *n>=0 && *n<=max).map(|n|n as i32).ok_or(bad("Check production quantities and minutes"))
}
fn balanced(input:i32, outputs:&[i32], loss:i32, baled:i32)->bool {
    outputs.len()==5 && input>0 && loss>=0 && baled>=0 &&
    outputs.iter().all(|n|*n>=0) &&
    outputs.iter().map(|n|*n as i64).sum::<i64>()+loss as i64==input as i64 &&
    baled as i64<=outputs[..4].iter().map(|n|*n as i64).sum::<i64>()
}
pub async fn read(tx:&Transaction<'_>,b:i32,role:&str,start:Option<&str>,end:Option<&str>)->Result<Value> {
    let today:chrono::NaiveDate=tx.query_one("SELECT to_char(now() AT TIME ZONE 'Europe/Bucharest','YYYY-MM-DD')",&[]).await?.get::<_,String>(0).parse().map_err(|_|bad("Clock unavailable"))?;
    let parse=|s:Option<&str>,default:chrono::NaiveDate| s.map(|v|v.parse::<chrono::NaiveDate>().map_err(|_|bad("Invalid date"))).unwrap_or(Ok(default));
    let end=parse(end,today)?;
    let start=parse(start,end-Duration::days(6))?;
    if start>end || end>today || (end-start).num_days()>365 { return Err(bad("Choose up to 366 days through today")); }
    let mut v:Value=tx.query_one("SELECT jsonb_build_object('reports',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('operator',u.name) ORDER BY p.day DESC,p.shift DESC,p.id DESC) FROM production_reports p JOIN users u ON u.id=p.actor WHERE p.branch=$1 AND p.day BETWEEN $2::text::date AND $3::text::date),'[]'),'targets',coalesce((SELECT jsonb_object_agg(plant,nominal_kg_hour) FROM plant_targets WHERE branch=$1),'{}'))",&[&b,&start.to_string(),&end.to_string()]).await?.get(0);
    v["telemetry"]=machine::read(tx,b).await?;
    v["edit"]=json!(matches!(role,"Administrator"|"Manager"|"Sorter"));
    v["manage"]=json!(finance::manager(role));
    Ok(v)
}
pub async fn apply(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    let plant=field(v,"plant")?;
    if !PLANTS.contains(&plant.as_str()) { return Err(bad("Choose a plant")); }
    if v["action"]=="production_target" {
        if !finance::manager(role) { return Err(denied()); }
        let target=amount(v,"nominal_kg_hour",10_000_000)?;
        if target==0 { return Err(bad("Capacity must be positive")); }
        tx.execute("INSERT INTO plant_targets VALUES($1,$2,$3) ON CONFLICT(branch,plant) DO UPDATE SET nominal_kg_hour=excluded.nominal_kg_hour",&[&b,&plant,&target]).await?;
        return store::event(tx,uid,b,&format!("Updated capacity · {plant}")).await;
    }
    if !matches!(role,"Administrator"|"Manager"|"Sorter") { return Err(denied()); }
    let day=field(v,"day")?;
    let date=chrono::NaiveDate::parse_from_str(&day,"%Y-%m-%d").map_err(|_|bad("Invalid production date"))?;
    let today:chrono::NaiveDate=tx.query_one("SELECT to_char(now() AT TIME ZONE 'Europe/Bucharest','YYYY-MM-DD')",&[]).await?.get::<_,String>(0).parse().map_err(|_|bad("Clock unavailable"))?;
    if date>today || date < today-Duration::days(366) { return Err(bad("Choose a date within the past year")); }
    let shift=amount(v,"shift",3)?;
    let input=amount(v,"input_kg",100_000_000)?;
    let loss=amount(v,"loss_kg",100_000_000)?;
    let baled=amount(v,"baled_kg",100_000_000)?;
    let operating=amount(v,"operating_minutes",480)?;
    let outputs:Vec<i32>=v["outputs"].as_array().filter(|a|a.len()==5).ok_or(bad("Enter five output fractions"))?.iter()
       .map(|x|x.as_i64().filter(|n|(0..=100_000_000).contains(n)).map(|n|n as i32).ok_or(bad("Invalid output weight"))).collect::<Result<_>>()?;
    if shift==0 || !balanced(input,&outputs,loss,baled) {
        return Err(bad("Output plus loss must equal input. Baled weight must be within recovered output."));
    }
    let mut stopped=0;
    let downtime=v["downtime"].as_array().filter(|a|a.len()<=32).ok_or(bad("Invalid downtime"))?;
    for d in downtime {
        if !CAUSES.contains(&field(d,"cause")?.as_str()) { return Err(bad("Invalid downtime cause")); }
        stopped+=amount(d,"minutes",480)?;
    }
    if stopped+operating>480 { return Err(bad("Operating and downtime minutes exceed the shift")); }
    let reason=v["reason"].as_str().unwrap_or("").trim();
    if reason.len()>180 { return Err(bad("Reason is too long")); }
    tx.query_one("SELECT pg_advisory_xact_lock(720,$1)", &[&b]).await?;
    let rev:i32=tx.query_one("SELECT coalesce(max(revision),0)+1 FROM production_reports WHERE branch=$1 AND day=$2::text::date AND plant=$3 AND shift=$4",&[&b,&day,&plant,&shift]).await?.get(0);
    if rev>1 && reason.is_empty() { return Err(bad("Corrections require a reason")); }
    tx.execute("INSERT INTO production_reports(branch,day,plant,shift,revision,input_kg,outputs,loss_kg,operating_minutes,downtime,baled_kg,reason,actor) VALUES($1,$2::text::date,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
       &[&b,&day,&plant,&shift,&rev,&input,&outputs,&loss,&operating,&json!(downtime),&baled,&reason,&uid]).await?;
    store::event(tx,uid,b,&format!("Production · {plant} · {day} · shift {shift} · revision {rev}")).await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mass_balance() {
        assert!(balanced(1000,&[400,300,100,50,100],50,800));
        assert!(!balanced(1000,&[400,300,100,50,100],40,800));
        assert!(!balanced(1000,&[400,300,100,50,100],50,900));
        assert!(!balanced(1000,&[],0,0));
    }
}
