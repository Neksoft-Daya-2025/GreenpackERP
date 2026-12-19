SELECT jsonb_build_object(
 'checked',now(),
 'devices',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.kind,q.name) FROM (
   SELECT d.id,d.name,CASE WHEN d.plate IS NULL THEN 'Weighbridge' ELSE 'GPS' END kind,
     d.plate,d.enabled,max(r.measured) last_reading
   FROM devices d LEFT JOIN readings r ON r.device=d.id
   WHERE d.branch=$1 GROUP BY d.id
 ) q),'[]'),
 'local',jsonb_build_object(
   'weighbridge',(SELECT max(measured) FROM readings r JOIN devices d ON d.id=r.device WHERE d.branch=$1 AND d.plate IS NULL),
   'gps',(SELECT max(measured) FROM readings r JOIN devices d ON d.id=r.device WHERE d.branch=$1 AND d.plate IS NOT NULL),
   'maintenance',(SELECT max(finished) FROM service WHERE branch=$1),
   'attendance',(SELECT max(arrived) FROM attendance WHERE branch=$1)
 ))
