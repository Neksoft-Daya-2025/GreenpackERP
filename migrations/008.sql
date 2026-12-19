ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CHECK(role IN ('Manager','Dispatcher','Weighbridge','Sorter','Finance','Viewer','Compliance'));

CREATE TABLE env_sites (
 branch int PRIMARY KEY REFERENCES branches, strict boolean NOT NULL
);
CREATE TABLE env_permits (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, reference text NOT NULL,
 authority text NOT NULL, site text NOT NULL, issued date NOT NULL, expires date,
 review date NOT NULL, codes jsonb NOT NULL, scope text NOT NULL, owner_name text NOT NULL,
 suspended text, actor int NOT NULL REFERENCES users,
 UNIQUE(branch,reference), UNIQUE(branch,id),
 CHECK(review>issued AND (expires IS NULL OR expires>=issued))
);
CREATE TABLE env_actions (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, title text NOT NULL,
 regulator text NOT NULL, owner_name text NOT NULL, due date NOT NULL, months int NOT NULL,
 permit int, proof text, completed date, actor int NOT NULL REFERENCES users,
 closed_by int REFERENCES users, FOREIGN KEY(branch,permit) REFERENCES env_permits(branch,id)
);
CREATE TABLE env_docs (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, permit int NOT NULL,
 reference text NOT NULL, code text NOT NULL, description text NOT NULL, day date NOT NULL,
 load_id int, unit int, manifest text, kg int NOT NULL CHECK(kg>0), vehicle text NOT NULL,
 party text NOT NULL, address text NOT NULL, data jsonb NOT NULL, actor int NOT NULL REFERENCES users,
 created timestamptz DEFAULT now(), cancelled text, proof text, confirmed date, confirmed_by int REFERENCES users,
 UNIQUE(branch,id), UNIQUE(branch,reference),
 FOREIGN KEY(branch,permit) REFERENCES env_permits(branch,id),
 FOREIGN KEY(branch,load_id) REFERENCES loads(branch,id),
 FOREIGN KEY(branch,unit) REFERENCES units(branch,id),
 CHECK((load_id IS NULL)=(unit IS NOT NULL AND manifest IS NOT NULL))
);
CREATE UNIQUE INDEX env_in ON env_docs(branch,load_id) WHERE cancelled IS NULL;
CREATE UNIQUE INDEX env_out ON env_docs(branch,manifest,unit) WHERE cancelled IS NULL;
CREATE VIEW env_movements AS
 SELECT d.*,s.id AS shipment,s.receipt,
 CASE WHEN d.load_id IS NOT NULL THEN CASE WHEN l.stage>=4 THEN l.gross-l.tare END ELSE i.kg END AS actual,
 coalesce(l.received::date,(s.shipped AT TIME ZONE 'Europe/Bucharest')::date) AS moved
 FROM env_docs d LEFT JOIN loads l ON l.branch=d.branch AND l.id=d.load_id
 LEFT JOIN shipments s ON s.branch=d.branch AND s.manifest=d.manifest
 LEFT JOIN shipment_items i ON i.shipment=s.id AND i.unit=d.unit;
CREATE TABLE env_targets (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, year int NOT NULL,
 stream text NOT NULL, codes jsonb NOT NULL, basis text NOT NULL, placed int NOT NULL CHECK(placed>0),
 rate int NOT NULL CHECK(rate BETWEEN 1 AND 10000), actor int NOT NULL REFERENCES users,
 UNIQUE(branch,year,stream),UNIQUE(branch,id)
);
CREATE TABLE env_recycled (
 id serial PRIMARY KEY, branch int NOT NULL, target int NOT NULL, doc int NOT NULL,
 kg int NOT NULL CHECK(kg>0), day date NOT NULL, evidence text NOT NULL, operation text NOT NULL,
 actor int NOT NULL REFERENCES users, UNIQUE(branch,evidence),
 FOREIGN KEY(branch,target) REFERENCES env_targets(branch,id),
 FOREIGN KEY(branch,doc) REFERENCES env_docs(branch,id)
);
CREATE TABLE env_afm (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, period date NOT NULL,
 category text NOT NULL, reference text NOT NULL, basis bigint NOT NULL, rate int NOT NULL,
 amount bigint NOT NULL, memo text NOT NULL, bill int, actor int NOT NULL REFERENCES users,
 FOREIGN KEY(branch,bill) REFERENCES documents(branch,id),
 UNIQUE(branch,reference),UNIQUE(branch,bill)
);
CREATE TABLE env_returns (
 branch int REFERENCES branches, period date, receipt text NOT NULL, actor int NOT NULL REFERENCES users,
 submitted timestamptz DEFAULT now(), total bigint NOT NULL, PRIMARY KEY(branch,period), UNIQUE(branch,receipt)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['env_targets','env_recycled','env_returns','env_afm'] LOOP
 EXECUTE format('CREATE TRIGGER preserve BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION protect_events()',t);
 END LOOP;
END $$;
INSERT INTO migrations VALUES(8);
