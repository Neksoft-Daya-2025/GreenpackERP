CREATE TABLE stock_limits (
 branch int NOT NULL REFERENCES branches, material int NOT NULL CHECK(material BETWEEN 0 AND 4),
 limit_kg int NOT NULL CHECK(limit_kg>0), warning_percent int NOT NULL CHECK(warning_percent BETWEEN 1 AND 100),
 PRIMARY KEY(branch,material)
);
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT,UPDATE ON stock_limits TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(27);
