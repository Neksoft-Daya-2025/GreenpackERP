CREATE TABLE production_devices (
 branch int NOT NULL REFERENCES branches, plant text NOT NULL,
 secret bytea NOT NULL UNIQUE, enabled boolean NOT NULL DEFAULT true,
 PRIMARY KEY(branch,plant)
);
CREATE TABLE production_samples (
 branch int NOT NULL, plant text NOT NULL, measured timestamptz NOT NULL,
 status text NOT NULL CHECK(status IN ('Running','Stopped','Unknown')),
 cause text NOT NULL, power_kw double precision CHECK(power_kw>=0 AND power_kw<=1000000),
 alarms text NOT NULL, PRIMARY KEY(branch,plant,measured),
 FOREIGN KEY(branch,plant) REFERENCES production_devices(branch,plant)
);
CREATE TRIGGER production_sample_history BEFORE UPDATE OR DELETE OR TRUNCATE ON production_samples
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT,UPDATE ON production_devices TO gp_runtime;
  GRANT SELECT,INSERT ON production_samples TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(26);
