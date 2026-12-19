WITH src AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(plate text,driver text,capacity int))
INSERT INTO fleet SELECT $2,plate,driver,capacity FROM src
