SELECT jsonb_build_object(
 'today',(now() AT TIME ZONE 'Europe/Bucharest')::date,
 'strict',coalesce((SELECT strict FROM env_sites WHERE branch=$1),false),
 'permits',coalesce((SELECT jsonb_agg(p ORDER BY review) FROM env_permits p WHERE branch=$1),'[]'),
 'tasks',coalesce((SELECT jsonb_agg(a ORDER BY due) FROM env_actions a WHERE branch=$1),'[]'),
 'docs',coalesce((SELECT jsonb_agg(d ORDER BY day DESC,id DESC) FROM env_movements d WHERE branch=$1),'[]'),
 'targets',coalesce((SELECT jsonb_agg(t ORDER BY year DESC,id DESC) FROM env_targets t WHERE branch=$1),'[]'),
 'credits',coalesce((SELECT jsonb_agg(c ORDER BY day DESC) FROM env_recycled c WHERE branch=$1),'[]'),
 'afm',coalesce((SELECT jsonb_agg(a ORDER BY id DESC) FROM env_afm a WHERE branch=$1 AND $2),'[]'),
 'returns',coalesce((SELECT jsonb_agg(r ORDER BY period DESC) FROM env_returns r WHERE branch=$1 AND $2),'[]'))
