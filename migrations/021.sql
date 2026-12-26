CREATE TABLE daily_reports (
 branch int NOT NULL REFERENCES branches, day date NOT NULL,
 report jsonb NOT NULL, generated timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(branch,day)
);
INSERT INTO migrations VALUES(21);
