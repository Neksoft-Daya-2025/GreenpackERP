CREATE TABLE drivers(
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, name text NOT NULL,
 phone text NOT NULL DEFAULT '', licence text, expiry date, active boolean NOT NULL DEFAULT true,
 UNIQUE(branch,id), UNIQUE(branch,licence)
);
ALTER TABLE fleet ADD COLUMN driver_id int, ADD FOREIGN KEY(branch,driver_id) REFERENCES drivers(branch,id),
 ADD UNIQUE(branch,driver_id);
DO $$
DECLARE t record; new_id int;
BEGIN
 FOR t IN SELECT * FROM fleet LOOP
  INSERT INTO drivers(branch,name) VALUES(t.branch,t.driver) RETURNING id INTO new_id;
  UPDATE fleet SET driver_id=new_id WHERE branch=t.branch AND plate=t.plate;
 END LOOP;
END $$;
ALTER TABLE loads ADD COLUMN driver_name text, ADD COLUMN gross_source text, ADD COLUMN tare_source text;
UPDATE loads l SET driver_name=f.driver FROM fleet f WHERE l.plate=f.plate AND l.branch=f.branch;
CREATE TABLE fuel(
 id serial PRIMARY KEY, branch int NOT NULL, plate text NOT NULL, day date NOT NULL, km int NOT NULL CHECK(km>=0),
 litres numeric(10,2) NOT NULL CHECK(litres>0), cost numeric(14,2) NOT NULL CHECK(cost>0), station text NOT NULL,
 FOREIGN KEY(branch,plate) REFERENCES fleet, UNIQUE(branch,plate,km)
);
CREATE TABLE service(
 id serial PRIMARY KEY, branch int NOT NULL, plate text NOT NULL, due date NOT NULL, job text NOT NULL,
 status text NOT NULL DEFAULT 'Planned' CHECK(status IN ('Planned','In service','Completed','Cancelled')),
 cost numeric(14,2), finished date, notes text,
 FOREIGN KEY(branch,plate) REFERENCES fleet
);
CREATE UNIQUE INDEX servicing ON service(branch,plate) WHERE status='In service';
CREATE TABLE routes(
 id serial PRIMARY KEY, branch int NOT NULL, plate text NOT NULL, day date NOT NULL, name text NOT NULL,
 stops jsonb NOT NULL, load_id int REFERENCES loads, status text NOT NULL DEFAULT 'Planned',
 progress int NOT NULL DEFAULT 0, driver_name text,
 FOREIGN KEY(branch,plate) REFERENCES fleet
);
CREATE UNIQUE INDEX driving ON routes(branch,plate) WHERE status='Driving';
CREATE TABLE devices(
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, name text NOT NULL,
 plate text, secret bytea UNIQUE NOT NULL, enabled boolean NOT NULL DEFAULT true,
 FOREIGN KEY(branch,plate) REFERENCES fleet
);
CREATE UNIQUE INDEX paired ON devices(branch,plate) WHERE enabled AND plate IS NOT NULL;
CREATE TABLE readings(
 id serial PRIMARY KEY, device int NOT NULL REFERENCES devices, measured timestamptz NOT NULL,
 lat double precision, lon double precision, speed double precision, kg int, used_by int REFERENCES loads,
 UNIQUE(device,measured)
);
CREATE INDEX recent ON readings(device,measured DESC);
INSERT INTO migrations VALUES(3);
