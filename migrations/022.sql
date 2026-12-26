CREATE TABLE supply_items (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 code text NOT NULL, name text NOT NULL, category text NOT NULL, unit text NOT NULL,
 minimum_milli bigint NOT NULL CHECK(minimum_milli>=0), UNIQUE(branch,code), UNIQUE(branch,id)
);
CREATE TABLE supply_movements (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, item int NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Receipt','Issue','Return')),
 quantity_milli bigint NOT NULL CHECK(quantity_milli>0),
 unit_cost_cents bigint NOT NULL CHECK(unit_cost_cents>=0),
 employee int REFERENCES employees, renewal date, reference text NOT NULL,
 actor int NOT NULL REFERENCES users, created timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(branch,item) REFERENCES supply_items(branch,id),
 CHECK(renewal IS NULL OR employee IS NOT NULL)
);
CREATE TRIGGER supply_history BEFORE UPDATE OR DELETE OR TRUNCATE ON supply_movements
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT ON supply_items,supply_movements TO gp_runtime;
  GRANT USAGE,SELECT ON SEQUENCE supply_items_id_seq,supply_movements_id_seq TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(22);
