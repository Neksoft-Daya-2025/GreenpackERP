CREATE TABLE offline_receipts (
 branch int NOT NULL REFERENCES branches, token text NOT NULL, actor int NOT NULL REFERENCES users,
 action text NOT NULL, created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(branch,token)
);
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT ON offline_receipts TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(31);
