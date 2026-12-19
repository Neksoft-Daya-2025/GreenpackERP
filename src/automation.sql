WITH clock AS (SELECT now() AT TIME ZONE 'Europe/Bucharest' AS branch_time),
days AS (SELECT branch_time::date AS today FROM clock),
history AS (
 SELECT received::date AS day,sum(gross-tare) kg,count(*) loads,
 sum(gross-tare) FILTER (WHERE stage>=5) sorted,
 sum(weights[1]::bigint+weights[2]+weights[3]+weights[4]) FILTER (WHERE stage>=5) recovered
 FROM loads,days WHERE branch=$1 AND stage>=4 AND received>=today-84 AND received<today GROUP BY 1
),
calendar AS (
 SELECT today-i AS day,coalesce(kg,0) kg,coalesce(loads,0) loads,coalesce(sorted,0) sorted,coalesce(recovered,0) recovered
 FROM days CROSS JOIN generate_series(1,84) i LEFT JOIN history ON day=today-i
),
vehicles AS (
 SELECT f.plate,f.capacity,f.driver,d.active,d.expiry,
 EXISTS(SELECT FROM loads l WHERE l.branch=$1 AND l.plate=f.plate AND stage<4) busy,
 EXISTS(SELECT FROM routes r WHERE r.branch=$1 AND r.plate=f.plate AND status='Driving') driving,
 ARRAY(SELECT day FROM routes r WHERE r.branch=$1 AND r.plate=f.plate AND status='Planned' AND day>=today) reserved,
 ARRAY(SELECT ARRAY[day-today,max(km),sum(litres)] FROM fuel u WHERE u.branch=$1 AND u.plate=f.plate AND day>=today-90 AND day<=today GROUP BY day ORDER BY day) readings,
 (SELECT jsonb_agg(s ORDER BY due,id) FROM (SELECT id,job,due,status,finished FROM service s WHERE s.branch=$1 AND s.plate=f.plate AND status<>'Cancelled') s) jobs
 FROM fleet f CROSS JOIN days LEFT JOIN drivers d ON d.branch=f.branch AND f.driver_id=d.id WHERE f.branch=$1
),
requests AS (
 SELECT r.id,r.party,r.requested,r.kg,k.site,k.material,p.details->>'name' customer,
 CASE WHEN NOT c.enabled THEN 'Portal account disabled'
 WHEN r.requested<=branch_time THEN 'Requested time has passed'
 WHEN k.ended IS NOT NULL OR k.accepted IS NULL OR r.requested::date NOT BETWEEN k.starts AND k.ends THEN 'Check contract dates' END blocked
 FROM crm_requests r JOIN crm_clients c ON c.party=r.party JOIN parties p ON p.id=c.party
 JOIN crm_contracts k ON k.id=r.contract CROSS JOIN clock
 WHERE c.branch=$1 AND r.status='Pending' ORDER BY r.requested>branch_time DESC,r.requested,r.id LIMIT 250
)
SELECT jsonb_build_object(
 'today',today,'days',(SELECT jsonb_agg(c ORDER BY day) FROM calendar c),
 'fleet',coalesce((SELECT jsonb_agg(v ORDER BY capacity,plate) FROM vehicles v),'[]'),
 'requests',coalesce((SELECT jsonb_agg(q ORDER BY requested,id) FROM requests q),'[]'),
 'routes',coalesce((SELECT jsonb_agg(r ORDER BY day,id) FROM
 (SELECT id,plate,name,day,stops FROM routes WHERE branch=$1 AND status='Planned' AND progress=0 ORDER BY day,id LIMIT 250)r),'[]'),
 'queue',(SELECT coalesce(sum(gross-tare),0) FROM loads WHERE branch=$1 AND stage=4),
 'held',(SELECT coalesce(sum(remaining),0) FROM stock WHERE branch=$1 AND hold<>''),
 'late',(SELECT count(*) FROM loads,clock WHERE branch=$1 AND stage=0 AND time<branch_time))
 FROM days
