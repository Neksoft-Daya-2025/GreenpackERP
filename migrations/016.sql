CREATE TABLE costings (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 name text NOT NULL, currency text NOT NULL CHECK(currency IN ('RON','EUR')),
 quantity bigint NOT NULL CHECK(quantity>0), margin int NOT NULL CHECK(margin BETWEEN 0 AND 9999),
 lines jsonb NOT NULL, quotes jsonb NOT NULL, total bigint NOT NULL CHECK(total>=0),
 unit_price bigint NOT NULL CHECK(unit_price>=0), actor int NOT NULL REFERENCES users,
 created timestamptz NOT NULL DEFAULT now()
);
INSERT INTO migrations VALUES(16);
