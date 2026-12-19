CREATE TABLE IF NOT EXISTS branches (
 id serial PRIMARY KEY, name text NOT NULL UNIQUE, location text NOT NULL, demo boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS users (
 id serial PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE, password_hash text NOT NULL,
 admin boolean NOT NULL DEFAULT false, enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS memberships (
 uid integer REFERENCES users, branch integer REFERENCES branches,
 role text NOT NULL CHECK(role IN ('Manager','Dispatcher','Weighbridge','Sorter','Finance','Viewer')),
 PRIMARY KEY(uid,branch)
);
CREATE TABLE IF NOT EXISTS sessions (
 digest bytea PRIMARY KEY, uid integer NOT NULL REFERENCES users, expires timestamptz NOT NULL DEFAULT now()+interval '8 hours'
);
CREATE TABLE IF NOT EXISTS attempts (email text PRIMARY KEY, failures integer NOT NULL, started timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS fleet (
 branch integer REFERENCES branches, plate text, driver text NOT NULL, capacity integer NOT NULL CHECK(capacity>0),
 PRIMARY KEY(branch,plate)
);
CREATE TABLE IF NOT EXISTS loads (
 id serial PRIMARY KEY, branch integer NOT NULL, plate text NOT NULL, customer text NOT NULL, site text NOT NULL, time timestamp NOT NULL,
 rate integer NOT NULL CHECK(rate>0), stage integer NOT NULL CHECK(stage BETWEEN 0 AND 7),
 gross integer NOT NULL, tare integer NOT NULL, weights integer[] NOT NULL, destination text NOT NULL,
 reference text NOT NULL, received timestamp,
 FOREIGN KEY(branch,plate) REFERENCES fleet(branch,plate),
 CHECK(stage<4 OR (gross>tare AND tare>0 AND received IS NOT NULL)),
 CHECK(array_length(weights,1)=5 AND 0<=ALL(weights)),
 CHECK(stage<5 OR weights[1]+weights[2]+weights[3]+weights[4]+weights[5]=gross-tare)
);
CREATE UNIQUE INDEX IF NOT EXISTS assigned ON loads(branch,plate) WHERE stage<4;
CREATE INDEX IF NOT EXISTS load_history ON loads(branch,id);
CREATE TABLE IF NOT EXISTS events (
 id bigserial PRIMARY KEY, branch integer NOT NULL REFERENCES branches, actor integer REFERENCES users,
 time timestamp NOT NULL, description text NOT NULL
);
CREATE INDEX IF NOT EXISTS event_history ON events(branch,id);
CREATE OR REPLACE FUNCTION protect_events() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Activity history is append-only'; END; $$;
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON events FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
