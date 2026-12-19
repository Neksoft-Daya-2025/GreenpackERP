CREATE TABLE finance_profiles (
 branch int PRIMARY KEY REFERENCES branches, profile jsonb NOT NULL
);
CREATE TABLE parties (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, details jsonb NOT NULL,
 UNIQUE(branch,id)
);
CREATE UNIQUE INDEX party_gstin ON parties(branch,(details->>'gstin')) WHERE details->>'gstin'<>'';
CREATE TABLE document_sequences (
 gstin text NOT NULL, fy int NOT NULL, n int NOT NULL, PRIMARY KEY(gstin,fy)
);
CREATE TABLE documents (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, party int NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Order','Bill','Sale','Collection')),
 number text NOT NULL, issued date NOT NULL, due date NOT NULL CHECK(due>=issued),
 firm jsonb NOT NULL, contact jsonb NOT NULL, place text NOT NULL, delivery text NOT NULL,
 lines jsonb NOT NULL, base bigint NOT NULL CHECK(base>0),
 central bigint NOT NULL CHECK(central>=0), local_tax bigint NOT NULL CHECK(local_tax>=0),
 integrated bigint NOT NULL CHECK(integrated>=0), total bigint NOT NULL CHECK(total=base+central+local_tax+integrated),
 shipment int, load_id int, po int, cost_head text NOT NULL, actor int NOT NULL REFERENCES users, created timestamptz DEFAULT now(),
 UNIQUE(branch,id), UNIQUE(branch,shipment), UNIQUE(branch,load_id), UNIQUE(branch,po),
 FOREIGN KEY(branch,party) REFERENCES parties(branch,id),
 FOREIGN KEY(branch,shipment) REFERENCES shipments(branch,id),
 FOREIGN KEY(branch,load_id) REFERENCES loads(branch,id),
 FOREIGN KEY(branch,po) REFERENCES documents(branch,id),
 CHECK((kind='Sale')=(shipment IS NOT NULL) AND (kind='Collection')=(load_id IS NOT NULL) AND (kind='Bill')=(po IS NOT NULL))
);
CREATE UNIQUE INDEX outbound_no ON documents((firm->>'gstin'),number) WHERE kind IN ('Sale','Collection');
CREATE UNIQUE INDEX supplier_invoice ON documents(branch,party,lower(number),(extract(year from issued-interval '3 months'))) WHERE kind='Bill';
CREATE TABLE purchase_steps (
 branch int NOT NULL, po int NOT NULL, step text NOT NULL CHECK(step IN ('Approved','Received','Cancelled')),
 actor int NOT NULL REFERENCES users, note text NOT NULL, at timestamptz DEFAULT now(),
 PRIMARY KEY(po,step), FOREIGN KEY(branch,po) REFERENCES documents(branch,id)
);
CREATE TABLE settlements (
 id serial PRIMARY KEY, branch int NOT NULL, document int NOT NULL, paid date NOT NULL,
 amount bigint NOT NULL CHECK(amount<>0), method text NOT NULL, reference text NOT NULL,
 actor int NOT NULL REFERENCES users, created timestamptz DEFAULT now(), reversal int UNIQUE REFERENCES settlements,
 CHECK((amount<0)=(reversal IS NOT NULL)), FOREIGN KEY(branch,document) REFERENCES documents(branch,id)
);
CREATE UNIQUE INDEX payment_ref ON settlements(branch,lower(reference));
CREATE VIEW finance_balances AS
 SELECT d.*, coalesce((SELECT sum(amount) FROM settlements WHERE document=d.id),0)::bigint paid
 FROM documents d;
-- Signed amounts are debits when positive. Each document and payment balances independently.
CREATE VIEW finance_journal AS
 SELECT d.branch,d.id AS document,d.issued AS day,d.number AS ref,x.account,x.amount
 FROM documents d CROSS JOIN LATERAL (VALUES
 (CASE WHEN d.kind='Bill' THEN 'Accounts payable' ELSE 'Accounts receivable' END, CASE WHEN d.kind='Bill' THEN -total ELSE total END),
 (CASE d.kind WHEN 'Bill' THEN cost_head WHEN 'Sale' THEN 'Material sales' ELSE 'Collection services' END,CASE WHEN d.kind='Bill' THEN base ELSE -base END),
 (CASE WHEN d.kind='Bill' THEN 'Purchase GST' ELSE 'Output GST' END,CASE WHEN d.kind='Bill' THEN total-base ELSE base-total END)
 ) x(account,amount) WHERE d.kind<>'Order' AND x.amount<>0
 UNION ALL
 SELECT p.branch,p.document,p.paid,p.reference,x.account,x.amount
 FROM settlements p JOIN documents d ON p.document=d.id CROSS JOIN LATERAL (VALUES
 (CASE WHEN p.method='Cash' THEN 'Cash' ELSE 'Bank' END,CASE WHEN d.kind='Bill' THEN -amount ELSE amount END),
 (CASE WHEN d.kind='Bill' THEN 'Accounts payable' ELSE 'Accounts receivable' END,CASE WHEN d.kind='Bill' THEN amount ELSE -amount END)
 ) x(account,amount);
CREATE TRIGGER preserve_documents BEFORE UPDATE OR DELETE OR TRUNCATE ON documents FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE TRIGGER preserve_steps BEFORE UPDATE OR DELETE OR TRUNCATE ON purchase_steps FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE TRIGGER preserve_settlements BEFORE UPDATE OR DELETE OR TRUNCATE ON settlements FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
INSERT INTO migrations VALUES(6);
