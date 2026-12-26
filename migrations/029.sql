ALTER TABLE attendance ALTER COLUMN recorded_by DROP NOT NULL;
ALTER TABLE attendance ADD COLUMN source text NOT NULL DEFAULT 'Manual' CHECK(source IN ('Manual','Badge'));
CREATE TABLE badge_devices (
 branch int PRIMARY KEY REFERENCES branches, secret bytea NOT NULL UNIQUE,
 enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE badge_events (
 branch int NOT NULL REFERENCES branches, external_id text NOT NULL,
 employee int NOT NULL, direction text NOT NULL CHECK(direction IN ('In','Out')),
 measured timestamptz NOT NULL, attendance int NOT NULL REFERENCES attendance,
 PRIMARY KEY(branch,external_id), FOREIGN KEY(branch,employee) REFERENCES employees(branch,id)
);
CREATE TRIGGER badge_history BEFORE UPDATE OR DELETE OR TRUNCATE ON badge_events
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT,UPDATE ON badge_devices TO gp_runtime;
  GRANT SELECT,INSERT ON badge_events TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(29);
