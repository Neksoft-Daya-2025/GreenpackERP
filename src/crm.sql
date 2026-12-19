WITH clients AS (
 SELECT c.party,c.contact,c.phone,c.email,c.enabled,c.temporary,p.details->>'name' AS name
 FROM crm_clients c JOIN parties p ON p.id=c.party
 WHERE c.branch=$1 AND ($2::int IS NULL OR c.party=$2)
)
SELECT jsonb_build_object(
 'today',(now() AT TIME ZONE 'Europe/Bucharest')::date,
 'branch',(SELECT name FROM branches WHERE id=$1),
 'currency','RON',
 'clients',coalesce((SELECT jsonb_agg(CASE WHEN $3 THEN to_jsonb(c) ELSE jsonb_build_object('party',party,'name',name) END ORDER BY name) FROM clients c),'[]'),
 'contracts',coalesce((SELECT jsonb_agg(CASE WHEN $3 THEN to_jsonb(k) ELSE to_jsonb(k)-'terms' END ORDER BY k.id DESC)
 FROM crm_contracts k JOIN clients USING(party)),'[]'),
 'requests',coalesce((SELECT jsonb_agg(to_jsonb(r)||jsonb_build_object('stage',l.stage,'net',CASE WHEN l.stage>=4 THEN l.gross-l.tare END,
 'gps',CASE WHEN $2 IS NOT NULL AND l.stage=1 THEN
  (SELECT jsonb_build_object('lat',g.lat,'lon',g.lon,'at',g.measured) FROM devices d JOIN readings g ON g.device=d.id
   WHERE d.enabled AND d.branch=$1 AND d.plate=l.plate AND g.measured>=r.departed AND g.lat IS NOT NULL
   AND g.measured BETWEEN now()-interval '5 minutes' AND now() ORDER BY g.measured DESC LIMIT 1) END) ORDER BY r.id DESC)
 FROM crm_requests r JOIN clients USING(party) LEFT JOIN loads l ON l.id=r.load_id),'[]'),
 'cases',coalesce((SELECT jsonb_agg(to_jsonb(t)||jsonb_build_object('messages',
 (SELECT jsonb_agg(jsonb_build_object('text',m.body,'staff',m.actor IS NOT NULL,'at',m.created,'status',m.status) ORDER BY m.id)
 FROM crm_messages m WHERE m.ticket=t.id)) ORDER BY t.updated DESC) FROM crm_cases t JOIN clients USING(party) WHERE $3),'[]'),
 'transfers',coalesce((SELECT jsonb_agg(to_jsonb(t)||jsonb_build_object('number',d.number,'reversed',EXISTS(SELECT FROM settlements WHERE reversal=t.payment)) ORDER BY t.id DESC)
 FROM crm_transfers t JOIN clients USING(party) JOIN documents d ON d.id=t.document AND d.party=t.party WHERE $3),'[]'),
 'invoices',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'number',d.number,'issued',d.issued,'due',d.due,
 'firm',d.firm,'contact',d.contact,'lines',d.lines,'base',d.base,'total',d.total,'paid',d.paid,'outstanding',d.outstanding,
 'notes',coalesce((SELECT jsonb_agg(jsonb_build_object('number',number,'issued',issued,'total',total) ORDER BY id) FROM corrections WHERE document=d.id),'[]'),
 'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'day',paid,'amount',amount,'method',method) ORDER BY id) FROM settlements WHERE document=d.id),'[]'))
 ORDER BY d.id DESC) FROM crm_invoices d WHERE d.branch=$1 AND d.party=$2),'[]'),
 'history',coalesce((SELECT jsonb_agg(z) FROM (SELECT h.party,h.created,h.details,coalesce(u.name,'Portal') AS author FROM crm_history h
 JOIN clients USING(party) LEFT JOIN users u ON u.id=h.actor WHERE $3 AND $2 IS NULL ORDER BY h.id DESC LIMIT 250) z),'[]'))
