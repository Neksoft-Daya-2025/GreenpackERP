-- Keep posted documents and payroll snapshots immutable. Map their old
-- identifier field when reading, and move editable profiles to CUI.
DO $$
BEGIN
 IF EXISTS (SELECT FROM finance_profiles WHERE profile->>'country' IS DISTINCT FROM 'RO')
 OR EXISTS (SELECT FROM parties WHERE details->>'country' IS DISTINCT FROM 'RO')
 OR EXISTS (SELECT FROM documents WHERE firm->>'country' IS DISTINCT FROM 'RO'
            OR contact->>'country' IS DISTINCT FROM 'RO' OR central<>0 OR local_tax<>0)
 OR EXISTS (SELECT FROM settlements WHERE method NOT IN ('Bank','Cash','Cheque')) THEN
   RAISE EXCEPTION 'Non-Romanian finance records require separate review before migration';
 END IF;
END $$;

CREATE FUNCTION ro_identity(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT CASE WHEN p ? 'gstin' THEN (p - 'gstin') || jsonb_build_object('cui',coalesce(p->'cui',p->'gstin')) ELSE p END
$$;

ALTER TABLE document_sequences RENAME COLUMN gstin TO cui;
UPDATE finance_profiles SET profile=ro_identity(profile) WHERE profile ? 'gstin';
UPDATE parties SET details=ro_identity(details) WHERE details ? 'gstin';
DROP INDEX party_gstin;
CREATE UNIQUE INDEX party_cui ON parties(branch,(details->>'cui'));
DROP INDEX outbound_no;
CREATE UNIQUE INDEX outbound_no ON documents((ro_identity(firm)->>'cui'),number) WHERE kind IN ('Sale','Collection');
DROP INDEX supplier_invoice;
CREATE UNIQUE INDEX supplier_invoice ON documents(branch,party,lower(number),extract(year from issued)) WHERE kind='Bill';
ALTER TABLE settlements ADD CONSTRAINT domestic_method CHECK(method IN ('Bank','Cash','Cheque'));
ALTER TABLE documents ADD CONSTRAINT single_tva CHECK(central=0 AND local_tax=0);
ALTER TABLE finance_profiles ADD CONSTRAINT domestic_profile CHECK((profile->>'country') IS NOT DISTINCT FROM 'RO' AND profile ? 'cui');
ALTER TABLE parties ADD CONSTRAINT domestic_party CHECK((details->>'country') IS NOT DISTINCT FROM 'RO' AND details ? 'cui');
CREATE OR REPLACE VIEW original_journal AS
 SELECT d.branch,d.id AS document,d.issued AS day,d.number AS ref,x.account,x.amount
 FROM documents d CROSS JOIN LATERAL (VALUES
 (CASE WHEN d.kind='Bill' THEN 'Accounts payable' ELSE 'Accounts receivable' END, CASE WHEN d.kind='Bill' THEN -total ELSE total END),
 (CASE d.kind WHEN 'Bill' THEN cost_head WHEN 'Sale' THEN 'Material sales' ELSE 'Collection services' END,CASE WHEN d.kind='Bill' THEN base ELSE -base END),
 (CASE WHEN d.kind='Bill' THEN 'Purchase TVA' ELSE 'Output TVA' END,CASE WHEN d.kind='Bill' THEN total-base ELSE base-total END)
 ) x(account,amount) WHERE d.kind<>'Order' AND x.amount<>0
 UNION ALL
 SELECT p.branch,p.document,p.paid,p.reference,x.account,x.amount
 FROM settlements p JOIN documents d ON p.document=d.id CROSS JOIN LATERAL (VALUES
 (CASE WHEN p.method='Cash' THEN 'Cash' ELSE 'Bank' END,CASE WHEN d.kind='Bill' THEN -amount ELSE amount END),
 (CASE WHEN d.kind='Bill' THEN 'Accounts payable' ELSE 'Accounts receivable' END,CASE WHEN d.kind='Bill' THEN amount ELSE -amount END)
 ) x(account,amount);
CREATE OR REPLACE VIEW pre_payroll_journal AS
 SELECT branch,document,day,ref,account,amount FROM original_journal
 UNION ALL
 SELECT c.branch,c.document,c.issued,c.number,x.account,x.amount FROM corrections c
 JOIN documents d ON d.id=c.document CROSS JOIN LATERAL (VALUES
 (CASE WHEN d.kind='Bill' THEN 'Accounts payable' ELSE 'Accounts receivable' END, CASE WHEN d.kind='Bill' THEN -c.total ELSE c.total END),
 (CASE d.kind WHEN 'Bill' THEN cost_head WHEN 'Sale' THEN 'Material sales' ELSE 'Collection services' END,CASE WHEN d.kind='Bill' THEN c.base ELSE -c.base END),
 (CASE WHEN d.kind='Bill' THEN 'Purchase TVA' ELSE 'Output TVA' END,CASE WHEN d.kind='Bill' THEN c.integrated ELSE -c.integrated END)
 ) x(account,amount) WHERE x.amount<>0
 UNION ALL SELECT branch,NULL,make_date(year,12,31),'Close '||year,account,amount FROM closing_lines;
INSERT INTO migrations VALUES(14);
