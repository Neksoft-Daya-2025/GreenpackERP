-- A single statement gives every panel the same PostgreSQL snapshot.
WITH dates AS (
 SELECT $3::text::date first_day,$4::text::date last_day,
        $3::text::date-($4::text::date-$3::text::date+1) prior_day
), eligible AS (
 SELECT b.id,b.name,b.demo,
 'RON'::text AS currency,
 f.profile IS NOT NULL configured
 FROM branches b LEFT JOIN finance_profiles f ON f.branch=b.id WHERE b.id=ANY($1::int[])
), sites AS (
 SELECT * FROM eligible WHERE currency=(SELECT currency FROM eligible WHERE id=$2)
), sorting AS (
 SELECT b.branch,coalesce((b.sorted_at AT TIME ZONE 'Europe/Bucharest')::date,l.received::date) AS day,
 l.gross-l.tare kg,l.weights,b.loss,b.sorted_at IS NULL imported
 FROM batches b JOIN loads l ON l.id=b.load_id JOIN sites s ON s.id=b.branch
), dispatch AS (
 SELECT p.branch,coalesce((p.shipped AT TIME ZONE 'Europe/Bucharest')::date,l.received::date) AS day,
 p.id,i.kg,u.material,p.shipped IS NULL imported
 FROM shipments p JOIN sites s ON s.id=p.branch JOIN shipment_items i ON i.shipment=p.id
 JOIN units u ON u.id=i.unit LEFT JOIN loads l ON l.id=p.legacy_load
), bills AS (
 SELECT d.branch,d.id,d.kind,d.issued AS day,d.base,d.total,d.due FROM documents d JOIN sites s ON s.id=d.branch,dates
 WHERE d.kind<>'Order' AND d.issued<=last_day
), postings AS (
 SELECT branch,kind,day,base FROM bills
 UNION ALL SELECT c.branch,b.kind,c.issued,c.base FROM corrections c JOIN bills b ON b.id=c.document
), facts AS (
 SELECT branch,received::date AS day,jsonb_build_object('loads',count(*),'inbound',sum(gross-tare)) v
 FROM loads l JOIN sites s ON s.id=l.branch,dates WHERE stage>=4 AND received::date BETWEEN prior_day AND last_day GROUP BY 1,2
 UNION ALL
 -- The compatibility weights include process loss in slot five. Baling never creates recovery.
 SELECT branch,day,jsonb_build_object('batches',count(*),'processed',sum(kg),'paper',sum(weights[1]),
 'plastic',sum(weights[2]),'organic',sum(weights[3]),'metal',sum(weights[4]),
 'residue',sum(weights[5]-loss),'loss',sum(loss),'legacySort',count(*) FILTER(WHERE imported))
 FROM sorting,dates WHERE day BETWEEN prior_day AND last_day GROUP BY 1,2
 UNION ALL
 SELECT branch,day,jsonb_build_object('shipments',count(DISTINCT id),'outbound',sum(kg),
 'sentResidue',coalesce(sum(kg) FILTER(WHERE material=4),0),'legacyShip',count(DISTINCT id) FILTER(WHERE imported))
 FROM dispatch,dates WHERE day BETWEEN prior_day AND last_day GROUP BY 1,2
 UNION ALL
 SELECT branch,day,jsonb_build_object('sales',coalesce(sum(base) FILTER(WHERE kind='Sale'),0),
 'collections',coalesce(sum(base) FILTER(WHERE kind='Collection'),0),'bills',coalesce(sum(base) FILTER(WHERE kind='Bill'),0))
 FROM postings,dates WHERE day BETWEEN prior_day AND last_day GROUP BY 1,2
 UNION ALL
 SELECT branch,day,jsonb_build_object('fuel',sum(cost*100),'litres',sum(litres)) FROM fuel f JOIN sites s ON s.id=f.branch,dates
 WHERE day BETWEEN prior_day AND last_day GROUP BY 1,2
 UNION ALL
 SELECT branch,finished,jsonb_build_object('service',sum(cost*100)) FROM service f JOIN sites s ON s.id=f.branch,dates
 WHERE status='Completed' AND finished BETWEEN prior_day AND last_day GROUP BY 1,2
 UNION ALL
 SELECT branch,ending,jsonb_build_object('payroll',sum(gross+employer)) FROM hr_runs r JOIN sites s ON s.id=r.branch,dates
 WHERE status='Posted' AND ending BETWEEN prior_day AND last_day GROUP BY 1,2
 UNION ALL
 SELECT p.branch,paid,jsonb_build_object('receipts',coalesce(sum(amount) FILTER(WHERE kind<>'Bill'),0),
 'payments',coalesce(sum(amount) FILTER(WHERE kind='Bill'),0))
 FROM settlements p JOIN bills b ON b.id=p.document,dates WHERE paid BETWEEN prior_day AND last_day GROUP BY 1,2
), daily AS (
 SELECT branch,day,jsonb_object_agg(k,x) metrics FROM facts CROSS JOIN LATERAL jsonb_each(v) f(k,x) GROUP BY 1,2
), balances AS (
 SELECT b.branch,b.due,b.kind='Bill' payable,b.total+coalesce(c.total,0)-coalesce(p.paid,0) amount
 FROM bills b
 LEFT JOIN (SELECT document,sum(c.total) total FROM corrections c JOIN sites s ON s.id=c.branch,dates WHERE issued<=last_day GROUP BY 1)c ON c.document=b.id
 LEFT JOIN (SELECT document,sum(amount) paid FROM settlements p JOIN sites s ON s.id=p.branch,dates WHERE paid<=last_day GROUP BY 1)p ON p.document=b.id
), aging AS (
 SELECT branch,payable,CASE WHEN due>=last_day THEN 0 WHEN last_day-due<=30 THEN 1 WHEN last_day-due<=60 THEN 2 WHEN last_day-due<=90 THEN 3 ELSE 4 END bucket,
 sum(amount) amount,count(*) documents FROM balances,dates WHERE amount<>0 GROUP BY 1,2,3
)
SELECT jsonb_build_object('start',first_day,'end',last_day,'prior',prior_day,'generated',now(),
 'today',(now() AT TIME ZONE 'Europe/Bucharest')::date,
 'sites',(SELECT jsonb_agg(s ORDER BY name) FROM sites s),
 'excluded',(SELECT count(*) FROM eligible)-(SELECT count(*) FROM sites),
 'daily',coalesce((SELECT jsonb_agg(d ORDER BY day,branch) FROM daily d),'[]'),
 'aging',coalesce((SELECT jsonb_agg(a) FROM aging a),'[]')) FROM dates
