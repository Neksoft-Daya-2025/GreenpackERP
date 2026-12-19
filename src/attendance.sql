WITH clock AS (
 SELECT a.*, (arrived AT TIME ZONE 'Europe/Bucharest')::date AS day
 FROM attendance a WHERE branch=$1
), staff AS (
 SELECT e.id,e.name,e.department,
 (SELECT max(arrived) FROM clock WHERE employee=e.id AND (day=(now() AT TIME ZONE 'Europe/Bucharest')::date OR departed IS NULL)) arrived,
 (SELECT max(departed) FROM clock WHERE employee=e.id AND day=(now() AT TIME ZONE 'Europe/Bucharest')::date) departed,
 EXISTS(SELECT FROM clock WHERE employee=e.id AND departed IS NULL) present,
 (SELECT min(starts) FROM hr_time WHERE branch=$1 AND employee=e.id AND kind='Plan' AND cancelled IS NULL AND starts::date=(now() AT TIME ZONE 'Europe/Bucharest')::date) planned,
 (SELECT max(ends) FROM hr_time WHERE branch=$1 AND employee=e.id AND kind='Plan' AND cancelled IS NULL AND starts::date=(now() AT TIME ZONE 'Europe/Bucharest')::date) planned_end,
 EXISTS(SELECT FROM hr_leave WHERE branch=$1 AND employee=e.id AND status='Approved' AND (now() AT TIME ZONE 'Europe/Bucharest')::date BETWEEN starts AND ends) on_leave
 FROM employees e WHERE e.branch=$1 AND e.hired<=(now() AT TIME ZONE 'Europe/Bucharest')::date AND (e.last_day IS NULL OR e.last_day>=(now() AT TIME ZONE 'Europe/Bucharest')::date)
)
SELECT jsonb_build_object('checked',now(),'day',(now() AT TIME ZONE 'Europe/Bucharest')::date,
 'people',coalesce(jsonb_agg(to_jsonb(staff)||jsonb_build_object('status',
 CASE WHEN present THEN 'Present' WHEN departed IS NOT NULL THEN 'Left' WHEN on_leave THEN 'On leave'
 WHEN planned_end IS NOT NULL AND planned_end < (now() AT TIME ZONE 'Europe/Bucharest') THEN 'Absent / no check-in'
 WHEN planned IS NOT NULL AND planned < (now() AT TIME ZONE 'Europe/Bucharest') THEN 'Late / not arrived'
 WHEN planned IS NOT NULL THEN 'Expected' ELSE 'No shift planned' END,'planned',planned AT TIME ZONE 'Europe/Bucharest') ORDER BY name),'[]')) FROM staff

