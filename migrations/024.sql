CREATE TABLE operating_entries (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 day date NOT NULL, kind text NOT NULL CHECK(kind IN ('Revenue','Expense','Budget revenue','Budget expense')),
 category text NOT NULL, cents bigint NOT NULL CHECK(cents<>0), reference text NOT NULL,
 actor int NOT NULL REFERENCES users, created timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER operating_history BEFORE UPDATE OR DELETE OR TRUNCATE ON operating_entries
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT ON operating_entries TO gp_runtime;
  GRANT USAGE,SELECT ON SEQUENCE operating_entries_id_seq TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(24);
