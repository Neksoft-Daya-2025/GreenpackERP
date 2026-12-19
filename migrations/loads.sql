INSERT INTO loads (branch,id,plate,customer,site,time,rate,stage,gross,tare,weights,destination,reference,received)
SELECT $2,id,plate,customer,site,time::timestamp,rate,stage,gross,tare,weights,destination,reference,nullif(received,'')::timestamp
FROM jsonb_to_recordset($1::jsonb) AS r(id int,plate text,customer text,site text,time text,rate int,stage int,gross int,tare int,weights int[],destination text,reference text,received text)
