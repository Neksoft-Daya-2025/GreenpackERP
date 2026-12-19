CREATE TABLE costing_rates (
 id serial PRIMARY KEY, branch int NOT NULL, employee int NOT NULL,
 basis text NOT NULL CHECK(basis IN ('Hourly','Monthly')),
 currency text NOT NULL CHECK(currency IN ('RON','EUR')),
 rate bigint NOT NULL CHECK(rate>0), month_minutes int NOT NULL CHECK(month_minutes>0),
 effective date NOT NULL, actor int NOT NULL REFERENCES users,
 FOREIGN KEY(branch,employee) REFERENCES employees(branch,id),
 UNIQUE(branch,employee,currency,effective)
);
INSERT INTO migrations VALUES(17);
