CREATE TABLE dynamics_imports (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 external_id text NOT NULL, order_no text NOT NULL, order_line text NOT NULL,
 direction text NOT NULL CHECK(direction IN ('Inbound','Outbound')),
 net_kg int NOT NULL CHECK(net_kg>0), deduction_kg int NOT NULL CHECK(deduction_kg>=0 AND deduction_kg<=net_kg),
 value_cents bigint NOT NULL CHECK(value_cents>=0), currency text NOT NULL CHECK(currency IN ('RON','EUR')),
 revision int NOT NULL CHECK(revision>0), actor int NOT NULL REFERENCES users,
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(branch,external_id,revision)
);
CREATE TRIGGER dynamics_history BEFORE UPDATE OR DELETE OR TRUNCATE ON dynamics_imports
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT ON dynamics_imports TO gp_runtime;
  GRANT USAGE,SELECT ON SEQUENCE dynamics_imports_id_seq TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(23);
