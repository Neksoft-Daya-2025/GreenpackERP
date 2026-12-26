CREATE TABLE report_deliveries (
 branch int NOT NULL, day date NOT NULL, recipient text NOT NULL,
 accepted timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(branch,day,recipient),
 FOREIGN KEY(branch,day) REFERENCES daily_reports(branch,day)
);
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT ON report_deliveries TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(25);
