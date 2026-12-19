SELECT jsonb_build_object(
 'today',(now() AT TIME ZONE 'Europe/Bucharest')::date,
 'allowances',coalesce((SELECT jsonb_agg(a) FROM hr_allowance a WHERE branch=$1),'[]'),
 'people',coalesce((SELECT jsonb_agg(e ORDER BY name,id) FROM employees e WHERE branch=$1),'[]'),
 'terms',coalesce((SELECT jsonb_agg(t ORDER BY effective DESC) FROM hr_terms t WHERE branch=$1),'[]'),
 'time',coalesce((SELECT jsonb_agg(t ORDER BY starts DESC) FROM hr_time t WHERE branch=$1 AND cancelled IS NULL),'[]'),
 'leave',coalesce((SELECT jsonb_agg(l ORDER BY id DESC) FROM hr_leave l WHERE branch=$1),'[]'),
 'runs',coalesce((SELECT jsonb_agg(to_jsonb(r)||jsonb_build_object('report',CASE WHEN r.report ? 'firm' THEN jsonb_set(r.report,'{firm}',ro_identity(r.report->'firm')) ELSE r.report END,'proofs',
   coalesce((SELECT jsonb_agg(p) FROM hr_proofs p WHERE p.run=r.id),'[]')) ORDER BY period DESC)
   FROM hr_runs r WHERE branch=$1 AND status<>'Void'),'[]'),
 'log',coalesce((SELECT jsonb_agg(l) FROM (SELECT a.*,u.name FROM hr_log a JOIN users u ON u.id=a.actor WHERE a.branch=$1 ORDER BY a.id DESC LIMIT 200) l),'[]'))
