jsonb_build_object(
 'limits',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('on_hand',coalesce(
   (SELECT sum(remaining) FROM stock s WHERE s.branch=l.branch AND s.material=l.material),0)) ORDER BY material)
   FROM stock_limits l WHERE l.branch=$1),'[]'),
 'batches',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('operator',u.name) ORDER BY p.load_id DESC)
 FROM batches p LEFT JOIN users u ON p.operator_id=u.id WHERE p.branch=$1),'[]'),
 'units',coalesce((SELECT jsonb_agg(to_jsonb(s)||jsonb_build_object('operator',u.name) ORDER BY s.id DESC)
 FROM stock s LEFT JOIN users u ON s.actor=u.id WHERE s.branch=$1),'[]'),
 'inputs',coalesce((SELECT jsonb_agg(i) FROM bale_inputs i WHERE i.branch=$1),'[]'),
 'history',coalesce((SELECT jsonb_agg(to_jsonb(h)||jsonb_build_object('operator',u.name) ORDER BY h.id DESC)
 FROM stock_history h JOIN users u ON h.actor=u.id WHERE h.branch=$1),'[]'),
 'shipments',coalesce((SELECT jsonb_agg(to_jsonb(s)||jsonb_build_object('operator',u.name,'confirmed_by',c.name,
  'items',(SELECT jsonb_agg(i ORDER BY i.unit) FROM shipment_items i WHERE i.shipment=s.id)) ORDER BY s.id DESC)
 FROM shipments s LEFT JOIN users u ON s.actor=u.id LEFT JOIN users c ON s.receiver=c.id WHERE s.branch=$1),'[]')
)
