CREATE TABLE order_references (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 order_no text NOT NULL, order_line text NOT NULL DEFAULT '',
 load_id int, shipment int, external_kg int CHECK(external_kg>0),
 actor int NOT NULL REFERENCES users, created timestamptz NOT NULL DEFAULT now(),
 CHECK((load_id IS NOT NULL) <> (shipment IS NOT NULL)),
 UNIQUE(branch,load_id), UNIQUE(branch,shipment),
 FOREIGN KEY(branch,load_id) REFERENCES loads(branch,id),
 FOREIGN KEY(branch,shipment) REFERENCES shipments(branch,id)
);
INSERT INTO migrations VALUES(19);
