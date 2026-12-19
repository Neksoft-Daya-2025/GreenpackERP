CREATE TABLE smart_bins (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 name text NOT NULL, customer text NOT NULL, site text NOT NULL, material text NOT NULL,
 litres int NOT NULL CHECK(litres BETWEEN 1 AND 1000000),
 threshold int NOT NULL CHECK(threshold BETWEEN 20 AND 100),
 timeout_minutes int NOT NULL CHECK(timeout_minutes BETWEEN 1 AND 10080),
 secret bytea UNIQUE NOT NULL, enabled boolean NOT NULL DEFAULT true,
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(branch,id)
);
CREATE UNIQUE INDEX bin_names ON smart_bins(branch,lower(name)) WHERE enabled;
CREATE TABLE bin_samples (
 bin int REFERENCES smart_bins, measured timestamptz NOT NULL,
 fill numeric(5,2) NOT NULL CHECK(fill BETWEEN 0 AND 100),
 battery numeric(5,2) CHECK(battery BETWEEN 0 AND 100),
 PRIMARY KEY(bin,measured)
);
CREATE TABLE bin_alerts (
 id serial PRIMARY KEY, branch int NOT NULL, bin int NOT NULL,
 opened timestamptz NOT NULL, peak numeric(5,2) NOT NULL,
 acknowledged timestamptz, actor int REFERENCES users,
 load_id int UNIQUE, closed timestamptz, reason text,
 FOREIGN KEY(branch,bin) REFERENCES smart_bins(branch,id),
 FOREIGN KEY(branch,load_id) REFERENCES loads(branch,id)
);
CREATE UNIQUE INDEX one_pickup_alert ON bin_alerts(bin) WHERE closed IS NULL;
CREATE INDEX alert_log ON bin_alerts(branch,id DESC);
CREATE TABLE scale_arms (
 device int PRIMARY KEY REFERENCES devices, load_id int UNIQUE NOT NULL REFERENCES loads,
 stage int NOT NULL CHECK(stage IN (2,3)), operator bytea NOT NULL REFERENCES sessions(digest) ON DELETE CASCADE,
 armed timestamptz NOT NULL DEFAULT clock_timestamp(), zeroed timestamptz
);
INSERT INTO migrations VALUES(13);
