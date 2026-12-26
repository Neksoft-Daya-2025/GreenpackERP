use super::*;
use deadpool_postgres::Transaction;
use base64ct::{Base64,Encoding};
const KINDS:[&str;6]=["Sorting plant","Optical sorter","Baler","Conveyor","Mobile equipment","Weighbridge"];
fn checks(kind:&str)->&'static [&'static str] {
    match kind {
        "Optical sorter"=> &["Sensor lenses clean","Air pressure checked","Ejection system checked","Emergency stops checked"],
        "Baler"=> &["Hydraulics checked","Wire feed checked","Guards checked","Emergency stops checked"],
        "Conveyor"=> &["Belt condition checked","Tracking checked","Guards checked","Emergency stops checked"],
        _=> &["Visual condition checked","Lubrication checked","Guards checked","Emergency stops checked"]
    }
}
fn positive(v:&Value,key:&str,max:i64)->Result<i64> {
    v[key].as_i64().filter(|x|*x>=0 && *x<=max).ok_or(bad("Invalid maintenance quantity"))
}
pub async fn read(tx:&Transaction<'_>,b:i32,role:&str,photo:Option<i32>)->Result<Value> {
    if !matches!(role,"Administrator"|"Manager"|"Maintenance") { return Err(denied()); }
    if let Some(id)=photo {
        let row=tx.query_opt("SELECT photo FROM maintenance_checks WHERE branch=$1 AND id=$2",&[&b,&id]).await?.ok_or(bad("Photo unavailable"))?;
        return Ok(json!({"photo":Base64::encode_string(&row.get::<_,Vec<u8>>(0))}));
    }
    let mut result:Value=tx.query_one(r#"SELECT jsonb_build_object(
      'equipment',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('meter_minutes',
       greatest(e.initial_minutes,coalesce((SELECT max(m.minutes) FROM equipment_meters m WHERE m.branch=e.branch AND m.equipment=e.id),0),
       coalesce((SELECT max(c.operating_minutes) FROM maintenance_checks c JOIN maintenance_orders o ON o.id=c.work_order WHERE o.equipment=e.id AND o.branch=e.branch),0))) ORDER BY code)
       FROM plant_equipment e WHERE branch=$1),'[]'),
      'orders',coalesce((SELECT jsonb_agg(to_jsonb(o)||jsonb_build_object('check',CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id',c.id,'day',c.day,'operating_minutes',c.operating_minutes,'downtime_minutes',c.downtime_minutes,'checks',c.checks,'notes',c.notes,'supply_movement',c.supply_movement) END) ORDER BY o.id DESC)
        FROM maintenance_orders o LEFT JOIN maintenance_checks c ON c.work_order=o.id WHERE o.branch=$1),'[]'),
      'issues',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'code',i.code) ORDER BY m.id DESC)
        FROM supply_movements m JOIN supply_items i ON i.id=m.item WHERE m.branch=$1 AND m.kind='Issue'),'[]')
    )"#,&[&b]).await?.get(0);
    let templates:serde_json::Map<String,Value>=KINDS.iter().map(|k|(k.to_string(),json!(checks(k)))).collect();
    result["templates"]=Value::Object(templates);
    Ok(result)
}
pub async fn apply(tx:&Transaction<'_>,b:i32,uid:i32,role:&str,v:&Value)->Result<()> {
    if !matches!(role,"Administrator"|"Manager"|"Maintenance") { return Err(denied()); }
    tx.query_one("SELECT pg_advisory_xact_lock(724,$1)",&[&b]).await?;
    match v["action"].as_str().unwrap_or("") {
      "maintenance_equipment"=>{
        let code=field(v,"code")?; let name=field(v,"name")?; let kind=field(v,"kind")?;
        if !KINDS.contains(&kind.as_str()) { return Err(bad("Invalid equipment type")); }
        let days=positive(v,"interval_days",3650)? as i32;
        let hours=positive(v,"interval_hours",1000000)?;
        let initial=positive(v,"initial_minutes",1000000000)?;
        let day=field(v,"commissioned")?;
        if days==0 || hours==0 || day.parse::<chrono::NaiveDate>().is_err() { return Err(bad("Invalid maintenance interval or date")); }
        if tx.query_opt("SELECT id FROM plant_equipment WHERE branch=$1 AND code=$2",&[&b,&code]).await?.is_some() { return Err(bad("Equipment code already exists")); }
        tx.execute("INSERT INTO plant_equipment(branch,code,name,kind,interval_days,interval_hours,initial_minutes,commissioned) VALUES($1,$2,$3,$4,$5,$6::bigint,$7,$8::text::date)",&[&b,&code,&name,&kind,&days,&hours,&initial,&day]).await?;
        store::event(tx,uid,b,&format!("Registered equipment · {code}")).await
      }
      "maintenance_meter"=>{
        let equipment=number(&v["equipment"])?;
        let minutes=positive(v,"minutes",1000000000)?;
        let row=tx.query_opt("SELECT greatest(e.initial_minutes,coalesce((SELECT max(m.minutes) FROM equipment_meters m WHERE m.equipment=e.id AND m.branch=e.branch),0),coalesce((SELECT max(c.operating_minutes) FROM maintenance_checks c JOIN maintenance_orders o ON o.id=c.work_order WHERE o.equipment=e.id AND o.branch=e.branch),0)) FROM plant_equipment e WHERE e.branch=$1 AND e.id=$2",&[&b,&equipment]).await?.ok_or(bad("Unknown equipment"))?;
        if minutes<row.get::<_,i64>(0) { return Err(bad("Operating meter cannot go backwards")); }
        tx.execute("INSERT INTO equipment_meters(branch,equipment,minutes,actor) VALUES($1,$2,$3,$4)",&[&b,&equipment,&minutes,&uid]).await?;
        store::event(tx,uid,b,&format!("Equipment meter · #{equipment}")).await
      }
      "maintenance_open"=>{
        let equipment=number(&v["equipment"])?; let kind=field(v,"kind")?; let desc=field(v,"description")?;
        if !["Preventive","Reactive"].contains(&kind.as_str()) || tx.query_opt("SELECT id FROM plant_equipment WHERE branch=$1 AND id=$2",&[&b,&equipment]).await?.is_none() { return Err(bad("Invalid equipment or work type")); }
        tx.execute("INSERT INTO maintenance_orders(branch,equipment,kind,description,actor) VALUES($1,$2,$3,$4,$5)",&[&b,&equipment,&kind,&desc,&uid]).await?;
        store::event(tx,uid,b,&format!("Opened {kind} maintenance · equipment #{equipment}")).await
      }
      "maintenance_complete"=>{
        let order=number(&v["order"])?;
        let row=tx.query_opt("SELECT e.kind,e.initial_minutes,e.id FROM maintenance_orders o JOIN plant_equipment e ON e.id=o.equipment WHERE o.branch=$1 AND o.id=$2 AND NOT EXISTS(SELECT FROM maintenance_checks c WHERE c.work_order=o.id)",&[&b,&order]).await?.ok_or(bad("Work order unavailable"))?;
        let kind:String=row.get(0); let initial:i64=row.get(1); let equipment:i32=row.get(2);
        let minutes=positive(v,"operating_minutes",1000000000)?;
        let last:i64=tx.query_one("SELECT greatest(coalesce((SELECT max(c.operating_minutes) FROM maintenance_checks c JOIN maintenance_orders o ON o.id=c.work_order WHERE o.branch=$1 AND o.equipment=$2),$3::bigint),coalesce((SELECT max(minutes) FROM equipment_meters WHERE branch=$1 AND equipment=$2),0))",&[&b,&equipment,&initial]).await?.get(0);
        if minutes<last || minutes<initial { return Err(bad("Operating meter cannot go backwards")); }
        let downtime=positive(v,"downtime_minutes",525600)? as i32;
        let answers=v["checks"].as_array().filter(|a|a.len()==checks(&kind).len()).ok_or(bad("Complete every checklist item"))?;
        if answers.iter().any(|a|!matches!(a.as_str(),Some("Pass"|"Fail"|"N/A"))) { return Err(bad("Invalid checklist result")); }
        let notes=field(v,"notes")?;
        let encoded=v["photo"].as_str().filter(|s|s.len()<=2_666_668).ok_or(bad("Photo too large"))?;
        let photo=Base64::decode_vec(encoded).map_err(|_|bad("Invalid photo"))?;
        if photo.len()>2_000_000 || photo.len()<4 || !photo.starts_with(&[0xff,0xd8]) || !photo.ends_with(&[0xff,0xd9]) { return Err(bad("Attach a JPEG under 2 MB")); }
        let mut decoder=jpeg_decoder::Decoder::new(std::io::Cursor::new(&photo));
        decoder.read_info().map_err(|_|bad("Invalid JPEG"))?;
        if decoder.info().is_none_or(|i|u32::from(i.width)*u32::from(i.height)>16_000_000) { return Err(bad("Photo dimensions too large")); }
        decoder.decode().map_err(|_|bad("Invalid JPEG image"))?;
        let supply=if v["supply"].is_null() { None } else {
          let id=number(&v["supply"])?;
          if tx.query_opt("SELECT id FROM supply_movements WHERE branch=$1 AND id=$2 AND kind='Issue'",&[&b,&id]).await?.is_none() { return Err(bad("Invalid supply issue")); }
          Some(id)
        };
        let check_data=json!(checks(&kind).iter().zip(answers).map(|(label,a)|json!({"item":label,"result":a})).collect::<Vec<_>>());
        tx.execute("INSERT INTO maintenance_checks(branch,work_order,day,operating_minutes,downtime_minutes,checks,notes,photo,supply_movement,actor) VALUES($1,$2,(now() AT TIME ZONE 'Europe/Bucharest')::date,$3,$4,$5,$6,$7,$8,$9)",&[&b,&order,&minutes,&downtime,&check_data,&notes,&photo,&supply,&uid]).await?;
        store::event(tx,uid,b,&format!("Completed maintenance order #{order}")).await
      }
      _=>Err(bad("Unknown maintenance action"))
    }
}
