-- One independently authorized branch. Never export contacts, employee lines or payment references.
WITH source_rows(day,kind,reference,measure,quantity) AS (
 SELECT received::date,'Receipt','Load #'||id,'inbound',gross-tare FROM loads WHERE stage>=4 AND branch=$1
 UNION ALL
 SELECT coalesce((b.sorted_at AT TIME ZONE 'Europe/Bucharest')::date,l.received::date),'Sorting','Batch #'||load_id,k,v
 FROM batches b JOIN loads l ON l.id=b.load_id CROSS JOIN LATERAL (VALUES
 ('processed',gross-tare),('paper',weights[1]),('plastic',weights[2]),('organic',weights[3]),('metal',weights[4]),('residue',weights[5]-loss),('loss',loss)
 ) a(k,v) WHERE b.branch=$1 AND v>0
 UNION ALL
 SELECT coalesce((p.shipped AT TIME ZONE 'Europe/Bucharest')::date,l.received::date),'Dispatch','Shipment #'||p.id,'outbound',sum(i.kg)
 FROM shipments p JOIN shipment_items i ON i.shipment=p.id LEFT JOIN loads l ON l.id=p.legacy_load WHERE p.branch=$1 GROUP BY p.id,l.received
 UNION ALL
 SELECT issued,'Invoice',number,CASE kind WHEN 'Bill' THEN 'bills' WHEN 'Sale' THEN 'sales' ELSE 'collections' END,base FROM documents WHERE kind<>'Order' AND branch=$1
 UNION ALL
 SELECT c.issued,'Adjustment',c.number||' / '||d.number,CASE d.kind WHEN 'Bill' THEN 'bills' WHEN 'Sale' THEN 'sales' ELSE 'collections' END,c.base
 FROM corrections c JOIN documents d ON d.id=c.document WHERE c.branch=$1
 UNION ALL
 SELECT p.paid,'Settlement','#'||p.id||' / '||d.number,CASE WHEN d.kind='Bill' THEN 'payments' ELSE 'receipts' END,p.amount
 FROM settlements p JOIN documents d ON d.id=p.document WHERE p.branch=$1
 UNION ALL
 SELECT day,'Fleet','Fuel #'||id,'fuel',cost*100 FROM fuel WHERE branch=$1
 UNION ALL
 SELECT finished,'Fleet','Service #'||id,'service',cost*100 FROM service WHERE branch=$1 AND status='Completed'
 UNION ALL
 SELECT ending,'Payroll','Run #'||id,'payroll',gross+employer FROM hr_runs WHERE branch=$1 AND status='Posted'
)
SELECT coalesce(jsonb_agg(r),'[]') FROM (
 SELECT * FROM source_rows WHERE day BETWEEN $2::text::date AND $3::text::date AND (kind=$4 OR $4='All')
 ORDER BY day DESC,kind,reference,measure LIMIT 41 OFFSET $5
) r
