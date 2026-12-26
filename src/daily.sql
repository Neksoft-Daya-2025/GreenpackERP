WITH clock AS (
 SELECT now() AT TIME ZONE 'Europe/Bucharest' AS local_time
), days AS (
 SELECT (local_time::date-1) AS day FROM clock WHERE local_time::time >= $1::text::time
), latest AS (
 SELECT DISTINCT ON (p.branch,p.day,p.plant,p.shift) p.*
 FROM production_reports p JOIN days d ON p.day=d.day
 ORDER BY p.branch,p.day,p.plant,p.shift,p.revision DESC
)
INSERT INTO daily_reports(branch,day,report)
SELECT b.id,d.day,jsonb_build_object(
 'day',d.day,
 'production',coalesce((SELECT jsonb_agg(to_jsonb(p)-'actor') FROM latest p WHERE p.branch=b.id),'[]'),
 'gate_received_kg',coalesce((SELECT sum(gross-tare) FROM loads l WHERE l.branch=b.id AND l.received::date=d.day),0),
 'dispatched_kg',coalesce((SELECT sum(i.kg) FROM shipment_items i JOIN shipments s ON s.id=i.shipment
   WHERE i.branch=b.id AND (s.shipped AT TIME ZONE 'Europe/Bucharest')::date=d.day),0),
 'attendance_entries',(SELECT count(*) FROM attendance a WHERE a.branch=b.id AND (a.arrived AT TIME ZONE 'Europe/Bucharest')::date=d.day),
 'routes_completed',(SELECT count(*) FROM routes r WHERE r.branch=b.id AND r.day=d.day AND r.status='Completed'),
 'maintenance_completed',(SELECT count(*) FROM service s WHERE s.branch=b.id AND s.finished=d.day)
) FROM branches b CROSS JOIN days d
ON CONFLICT(branch,day) DO NOTHING;
