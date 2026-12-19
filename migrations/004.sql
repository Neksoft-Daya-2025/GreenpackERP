-- A processing batch is identified by its incoming load number.
ALTER TABLE loads ADD UNIQUE(branch,id);
CREATE TABLE batches (
 branch int NOT NULL, load_id int PRIMARY KEY, operator_id int REFERENCES users,
 sorted_at timestamptz DEFAULT now(), inspection text NOT NULL,
 loss int NOT NULL DEFAULT 0 CHECK(loss>=0), loss_reason text NOT NULL DEFAULT '',
 UNIQUE(branch,load_id), FOREIGN KEY(branch,load_id) REFERENCES loads(branch,id)
);
CREATE TABLE units (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, batch int,
 material int NOT NULL CHECK(material BETWEEN 0 AND 4), grade text NOT NULL,
 kg int NOT NULL CHECK(kg>0), bin text NOT NULL, hold text NOT NULL DEFAULT '',
 created timestamptz DEFAULT now(), actor int REFERENCES users,
 UNIQUE(branch,id), FOREIGN KEY(branch,batch) REFERENCES batches(branch,load_id)
);
CREATE INDEX unit_batch ON units(branch,batch);
-- A unit without a direct batch is an indivisible bale with one or more loose inputs.
CREATE TABLE bale_inputs (
 branch int NOT NULL, bale int NOT NULL, source int NOT NULL, kg int NOT NULL CHECK(kg>0),
 PRIMARY KEY(bale,source), FOREIGN KEY(branch,bale) REFERENCES units(branch,id),
 FOREIGN KEY(branch,source) REFERENCES units(branch,id)
);
CREATE INDEX bale_source ON bale_inputs(source);
CREATE TABLE shipments (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, buyer text NOT NULL, destination text NOT NULL,
 vehicle text NOT NULL, manifest text NOT NULL, shipped timestamptz DEFAULT now(), actor int REFERENCES users,
 receipt text, received timestamptz, receiver int REFERENCES users, legacy_load int UNIQUE,
 UNIQUE(branch,id), UNIQUE(branch,manifest), FOREIGN KEY(branch,legacy_load) REFERENCES loads(branch,id)
);
CREATE TABLE shipment_items (
 branch int NOT NULL, shipment int NOT NULL, unit int NOT NULL, kg int NOT NULL CHECK(kg>0),
 PRIMARY KEY(shipment,unit), FOREIGN KEY(branch,shipment) REFERENCES shipments(branch,id),
 FOREIGN KEY(branch,unit) REFERENCES units(branch,id)
);
CREATE INDEX shipped_unit ON shipment_items(unit);
CREATE TABLE stock_history(
 id serial PRIMARY KEY, branch int NOT NULL, unit int NOT NULL, actor int NOT NULL REFERENCES users,
 recorded timestamptz NOT NULL DEFAULT now(), description text NOT NULL,
 FOREIGN KEY(branch,unit) REFERENCES units(branch,id)
);
CREATE TRIGGER history_lock BEFORE UPDATE OR DELETE OR TRUNCATE ON stock_history FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE VIEW stock AS
 SELECT u.*, (kg - coalesce((SELECT sum(i.kg) FROM bale_inputs i WHERE i.source=u.id),0)
                 - coalesce((SELECT sum(s.kg) FROM shipment_items s WHERE s.unit=u.id),0))::int AS remaining
 FROM units u;
-- Expand bales to their exact source weights. Never count the bale and its inputs twice.
CREATE VIEW allocations AS
 SELECT u.branch,u.id AS unit,u.id AS source,u.batch,u.kg FROM units u WHERE u.batch IS NOT NULL
 UNION ALL
 SELECT i.branch,i.bale,i.source,u.batch,i.kg FROM bale_inputs i JOIN units u ON u.id=i.source;
CREATE VIEW shipped_mass AS
 SELECT a.branch,a.batch,s.shipment,s.unit,a.source,
 CASE WHEN a.unit=a.source THEN s.kg ELSE a.kg END kg
 FROM shipment_items s JOIN allocations a ON a.unit=s.unit;
INSERT INTO batches(branch,load_id,sorted_at,inspection)
 SELECT branch,id,NULL,'Imported' FROM loads WHERE stage>=5;
INSERT INTO units(branch,batch,material,grade,kg,bin,created)
 SELECT branch,id,n-1,'Standard',weights[n],'Receiving',NULL
 FROM loads CROSS JOIN generate_series(1,5) n WHERE stage>=5 AND weights[n]>0;
INSERT INTO shipments(branch,buyer,destination,vehicle,manifest,shipped,legacy_load)
 SELECT branch,'Imported',destination,'Unknown','Legacy GP-'||id,NULL,id FROM loads WHERE stage>=6;
INSERT INTO shipment_items(branch,shipment,unit,kg)
 SELECT u.branch,s.id,u.id,u.kg FROM units u JOIN shipments s ON s.legacy_load=u.batch;
INSERT INTO migrations VALUES(4);
