CREATE TABLE corrections (
 id serial PRIMARY KEY, branch int NOT NULL, document int NOT NULL, line int NOT NULL,
 issued date NOT NULL, number text NOT NULL, reason text NOT NULL,
 base bigint NOT NULL CHECK(base<>0), integrated bigint NOT NULL,
 total bigint GENERATED ALWAYS AS (base+integrated) STORED,
 actor int NOT NULL REFERENCES users, created timestamptz DEFAULT now(),
 FOREIGN KEY(branch,document) REFERENCES documents(branch,id), UNIQUE(branch,number)
);
CREATE TABLE bank_lines (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, account text NOT NULL,
 day date NOT NULL, reference text NOT NULL, amount bigint NOT NULL CHECK(amount<>0),
 actor int NOT NULL REFERENCES users, UNIQUE(branch,account,reference)
);
CREATE TABLE bank_matches (
 entry int PRIMARY KEY REFERENCES bank_lines, payment int UNIQUE NOT NULL REFERENCES settlements,
 actor int NOT NULL REFERENCES users, created timestamptz DEFAULT now()
);
CREATE TABLE lot_rates (
 id serial PRIMARY KEY, branch int NOT NULL, source int NOT NULL, effective date NOT NULL,
 cost bigint NOT NULL CHECK(cost>=0), nrv bigint NOT NULL CHECK(nrv>=0), basis text NOT NULL,
 actor int NOT NULL REFERENCES users, FOREIGN KEY(branch,source) REFERENCES units(branch,id)
);
CREATE TABLE fiscal_closes (
 branch int REFERENCES branches, year int, inventory bigint NOT NULL, lots jsonb NOT NULL,
 profit bigint NOT NULL, actor int NOT NULL REFERENCES users, created timestamptz DEFAULT now(),
 PRIMARY KEY(branch,year)
);
CREATE TABLE closing_lines (
 branch int, year int, account text NOT NULL, amount bigint NOT NULL,
 FOREIGN KEY(branch,year) REFERENCES fiscal_closes
);
CREATE TABLE tax_records (
 id serial PRIMARY KEY, branch int REFERENCES branches, kind text NOT NULL, target text NOT NULL,
 start_day date, end_day date, reference text NOT NULL, actor int NOT NULL REFERENCES users,
 created timestamptz DEFAULT now(), UNIQUE(branch,kind,target), UNIQUE(branch,kind,reference)
);
CREATE VIEW source_movements AS
 SELECT u.branch,u.id AS source,coalesce((u.created AT TIME ZONE 'Europe/Bucharest')::date,l.received::date) AS day,u.kg
 FROM units u JOIN loads l ON l.id=u.batch WHERE u.batch IS NOT NULL
 UNION ALL SELECT m.branch,m.source,coalesce((s.shipped AT TIME ZONE 'Europe/Bucharest')::date,l.received::date),-m.kg
 FROM shipped_mass m JOIN shipments s ON s.id=m.shipment JOIN loads l ON l.id=m.batch;
ALTER VIEW finance_journal RENAME TO original_journal;
CREATE VIEW finance_journal AS
 SELECT j.branch,j.document,j.day,j.ref,CASE WHEN d.firm->>'country'='RO' THEN replace(j.account,'GST','TVA') ELSE j.account END account,j.amount
 FROM original_journal j JOIN documents d ON d.id=j.document
 UNION ALL
 SELECT c.branch,c.document,c.issued,c.number,x.account,x.amount FROM corrections c
 JOIN documents d ON d.id=c.document CROSS JOIN LATERAL (VALUES
 (CASE WHEN d.kind='Bill' THEN 'Accounts payable' ELSE 'Accounts receivable' END, CASE WHEN d.kind='Bill' THEN -c.total ELSE c.total END),
 (CASE d.kind WHEN 'Bill' THEN cost_head WHEN 'Sale' THEN 'Material sales' ELSE 'Collection services' END,CASE WHEN d.kind='Bill' THEN c.base ELSE -c.base END),
 (CASE WHEN d.kind='Bill' THEN 'Purchase TVA' ELSE 'Output TVA' END,CASE WHEN d.kind='Bill' THEN c.integrated ELSE -c.integrated END)
 ) x(account,amount) WHERE x.amount<>0
 UNION ALL SELECT branch,NULL,make_date(year,12,31),'Close '||year,account,amount FROM closing_lines;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['corrections','bank_lines','tax_records','lot_rates','fiscal_closes','closing_lines'] LOOP
 EXECUTE format('CREATE TRIGGER preserve BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION protect_events()',t);
 END LOOP;
END $$;
INSERT INTO migrations VALUES(7);
