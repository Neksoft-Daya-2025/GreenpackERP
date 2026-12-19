SELECT jsonb_build_object(
 'bins',coalesce((SELECT jsonb_agg(x ORDER BY x.fill DESC NULLS LAST,x.id) FROM (
   SELECT s.id,s.name,s.litres,s.site,s.customer,s.material,s.threshold,s.timeout_minutes,
          p.measured,p.fill,p.battery,
          coalesce(p.measured,s.created)<now()-make_interval(mins=>s.timeout_minutes) AS offline,
          a.id AS alert,a.peak,a.opened,a.acknowledged,a.load_id,l.stage,
          (SELECT jsonb_agg(v ORDER BY measured) FROM
            (SELECT measured,fill,battery FROM bin_samples WHERE bin=s.id ORDER BY measured DESC LIMIT 24) v) history
   FROM smart_bins s LEFT JOIN LATERAL (
     SELECT measured,fill,battery FROM bin_samples WHERE bin=s.id ORDER BY measured DESC LIMIT 1
   ) p ON true LEFT JOIN bin_alerts a ON a.bin=s.id AND a.closed IS NULL
   LEFT JOIN loads l ON l.id=a.load_id
   WHERE s.branch=$1 AND s.enabled AND $2
 ) x),'[]'),
 'alerts',coalesce((SELECT jsonb_agg(x ORDER BY id DESC) FROM (
   SELECT a.id,s.name,a.opened,a.peak,a.acknowledged,u.name AS actor,a.load_id,a.closed,a.reason
   FROM bin_alerts a JOIN smart_bins s ON s.id=a.bin LEFT JOIN users u ON u.id=a.actor
   WHERE a.branch=$1 AND $2 ORDER BY a.id DESC LIMIT 100
 ) x),'[]'),
 'scales',coalesce((SELECT jsonb_agg(x ORDER BY id) FROM (
   SELECT d.id,d.name,r.measured,r.kg,r.used_by,a.load_id,a.stage,a.zeroed,
          a.armed+interval '2 minutes' AS expires,l.plate,u.name AS operator
   FROM devices d LEFT JOIN LATERAL (
      SELECT measured,kg,used_by FROM readings WHERE device=d.id ORDER BY measured DESC LIMIT 1
   ) r ON true
   LEFT JOIN scale_arms a ON a.device=d.id AND a.armed>now()-interval '2 minutes'
   LEFT JOIN loads l ON l.id=a.load_id
   LEFT JOIN sessions t ON t.digest=a.operator LEFT JOIN users u ON u.id=t.uid
   WHERE d.branch=$1 AND d.enabled AND d.plate IS NULL AND $3
 ) x),'[]'),
 'loads',coalesce((SELECT jsonb_agg(x ORDER BY id) FROM (
   SELECT id,plate,stage,gross FROM loads WHERE branch=$1 AND stage IN(2,3) AND $3
 ) x),'[]'),
 'tickets',coalesce((SELECT jsonb_agg(x ORDER BY id DESC) FROM (
   SELECT r.id,r.measured,r.kg,r.used_by,l.plate,d.name,
          CASE WHEN l.gross=r.kg THEN 'Gross' ELSE 'Tare' END AS kind
   FROM readings r JOIN devices d ON d.id=r.device JOIN loads l ON l.id=r.used_by
   WHERE d.branch=$1 AND r.kg IS NOT NULL AND $3 ORDER BY r.id DESC LIMIT 50
 ) x),'[]'))
