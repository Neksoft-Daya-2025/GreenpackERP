ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CHECK(role IN ('Manager','Dispatcher','Weighbridge','Sorter','Finance','Viewer','Compliance','HR','Payroll','Maintenance'));
CREATE TABLE plant_equipment (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, code text NOT NULL, name text NOT NULL,
 kind text NOT NULL, interval_days int NOT NULL CHECK(interval_days>0),
 interval_hours int NOT NULL CHECK(interval_hours>0), initial_minutes bigint NOT NULL CHECK(initial_minutes>=0),
 commissioned date NOT NULL, UNIQUE(branch,code), UNIQUE(branch,id)
);
CREATE TABLE equipment_meters (
 id serial PRIMARY KEY, branch int NOT NULL, equipment int NOT NULL,
 minutes bigint NOT NULL CHECK(minutes>=0), actor int NOT NULL REFERENCES users,
 recorded timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(branch,equipment) REFERENCES plant_equipment(branch,id)
);
CREATE TRIGGER equipment_meter_history BEFORE UPDATE OR DELETE OR TRUNCATE ON equipment_meters
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE TABLE maintenance_orders (
 id serial PRIMARY KEY, branch int NOT NULL, equipment int NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Preventive','Reactive')), description text NOT NULL,
 actor int NOT NULL REFERENCES users, created timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(branch,equipment) REFERENCES plant_equipment(branch,id), UNIQUE(branch,id)
);
CREATE TABLE maintenance_checks (
 id serial PRIMARY KEY, branch int NOT NULL, work_order int NOT NULL UNIQUE,
 day date NOT NULL, operating_minutes bigint NOT NULL CHECK(operating_minutes>=0),
 downtime_minutes int NOT NULL CHECK(downtime_minutes>=0), checks jsonb NOT NULL,
 notes text NOT NULL, photo bytea NOT NULL, supply_movement int REFERENCES supply_movements,
 actor int NOT NULL REFERENCES users, created timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(branch,work_order) REFERENCES maintenance_orders(branch,id)
);
CREATE TRIGGER maintenance_order_history BEFORE UPDATE OR DELETE OR TRUNCATE ON maintenance_orders
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE TRIGGER maintenance_check_history BEFORE UPDATE OR DELETE OR TRUNCATE ON maintenance_checks
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT ON plant_equipment,maintenance_orders,maintenance_checks,equipment_meters TO gp_runtime;
  GRANT USAGE,SELECT ON SEQUENCE equipment_meters_id_seq,plant_equipment_id_seq,maintenance_orders_id_seq,maintenance_checks_id_seq TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(28);
