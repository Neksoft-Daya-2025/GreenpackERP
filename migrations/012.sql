CREATE TABLE field_devices(
 id serial PRIMARY KEY, branch integer NOT NULL REFERENCES branches,
 label text NOT NULL, kind text NOT NULL CHECK(kind IN ('Driver','Field staff')),
 digest bytea UNIQUE, paired boolean NOT NULL DEFAULT false, expires timestamptz NOT NULL,
 last_sync timestamptz, UNIQUE(branch,id)
);
CREATE TABLE field_jobs(
 id serial PRIMARY KEY, branch integer NOT NULL, device integer NOT NULL,
 load_id integer NOT NULL REFERENCES loads, dispatcher integer NOT NULL REFERENCES users,
 assigned timestamptz NOT NULL DEFAULT now(), cancelled boolean DEFAULT false NOT NULL,
 completed timestamptz, captured timestamptz, signer text, strokes jsonb, photo bytea,
 FOREIGN KEY(branch,device) REFERENCES field_devices(branch,id)
);
CREATE UNIQUE INDEX field_active ON field_jobs(load_id) WHERE NOT cancelled;
CREATE INDEX field_inbox ON field_jobs(device) WHERE NOT cancelled AND completed IS NULL;
CREATE TABLE field_points(
 job integer REFERENCES field_jobs, captured timestamptz NOT NULL,
 lat float8 NOT NULL, lon float8 NOT NULL, accuracy float8 NOT NULL, PRIMARY KEY(job,captured)
);
CREATE TABLE field_receipts(
 device integer REFERENCES field_devices, nonce text, fingerprint bytea NOT NULL, PRIMARY KEY(device,nonce)
);
INSERT INTO migrations VALUES(12);
