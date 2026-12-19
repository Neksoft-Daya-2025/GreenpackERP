ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CHECK(role IN ('Manager','Dispatcher','Weighbridge','Sorter','Finance','Viewer','Compliance','HR','Payroll'));

CREATE TABLE employees (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 staff_no text NOT NULL, name text NOT NULL, department text NOT NULL, job text NOT NULL,
 cor text NOT NULL, contract text NOT NULL, hired date NOT NULL, last_day date,
 annual int NOT NULL CHECK(annual BETWEEN 20 AND 365),
 reges text, medical date NOT NULL, safety date NOT NULL,
 UNIQUE(branch,id), UNIQUE(branch,staff_no), UNIQUE(branch,contract),
 CHECK(last_day IS NULL OR last_day>=hired)
);
CREATE TABLE hr_terms (
 branch int NOT NULL, employee int NOT NULL, effective date NOT NULL,
 salary bigint NOT NULL CHECK(salary>0), hours int NOT NULL CHECK(hours BETWEEN 1 AND 8),
 reference text NOT NULL, actor int NOT NULL REFERENCES users,
 PRIMARY KEY(employee,effective),FOREIGN KEY(branch,employee) REFERENCES employees(branch,id)
);
CREATE TABLE hr_time (
 id serial PRIMARY KEY,branch int NOT NULL, employee int NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Plan','Actual')), starts timestamp NOT NULL, ends timestamp NOT NULL,
 pause int NOT NULL CHECK(pause>=0), minutes int NOT NULL CHECK(minutes>0), night int NOT NULL,
 note text NOT NULL, actor int NOT NULL REFERENCES users, cancelled text,
 FOREIGN KEY(branch,employee) REFERENCES employees(branch,id),CHECK(ends>starts)
);
CREATE INDEX hr_time_active ON hr_time(employee,kind,starts) WHERE cancelled IS NULL;
CREATE TABLE hr_leave (
 id serial PRIMARY KEY, branch int NOT NULL, employee int NOT NULL, kind text NOT NULL,
 starts date NOT NULL, ends date NOT NULL, days int NOT NULL CHECK(days>0), reference text NOT NULL,
 status text NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Declined','Cancelled')),
 actor int NOT NULL REFERENCES users, reviewer int REFERENCES users, decision text,
 FOREIGN KEY(branch,employee) REFERENCES employees(branch,id), CHECK(ends>=starts)
);
CREATE TABLE hr_runs (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, period date NOT NULL, ending date NOT NULL,
 status text NOT NULL CHECK(status IN ('Draft','Posted','Void')), prepared int NOT NULL REFERENCES users,
 approved int REFERENCES users, created timestamptz DEFAULT now(), posted timestamptz,
 report jsonb NOT NULL, gross bigint NOT NULL, net bigint NOT NULL, cas bigint NOT NULL,
 cass bigint NOT NULL, tax bigint NOT NULL, employer bigint NOT NULL,
 CHECK(gross=net+cas+cass+tax)
);
CREATE UNIQUE INDEX hr_period ON hr_runs(branch,period) WHERE status<>'Void';
CREATE TABLE hr_proofs (
 run int REFERENCES hr_runs, kind text CHECK(kind IN ('Salaries','Taxes','D112')), day date NOT NULL,
 reference text NOT NULL, actor int NOT NULL REFERENCES users, PRIMARY KEY(run,kind)
);
CREATE TABLE hr_log (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches, actor int NOT NULL REFERENCES users,
 at timestamptz NOT NULL DEFAULT now(), action text NOT NULL, detail text NOT NULL
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['hr_terms','hr_proofs','hr_log'] LOOP
 EXECUTE format('CREATE TRIGGER preserve BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION protect_events()',t);
 END LOOP;
END $$;
CREATE FUNCTION protect_payroll() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR OLD.status<>'Draft' OR
   (to_jsonb(OLD)-ARRAY['status','approved','posted']) IS DISTINCT FROM
   (to_jsonb(NEW)-ARRAY['status','approved','posted']) THEN
  RAISE EXCEPTION 'Payroll snapshot is immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payroll_lock BEFORE UPDATE OR DELETE ON hr_runs FOR EACH ROW EXECUTE FUNCTION protect_payroll();

-- Only aggregate postings reach the financial journal.
ALTER VIEW finance_journal RENAME TO pre_payroll_journal;
CREATE VIEW finance_journal AS
 SELECT * FROM pre_payroll_journal
 UNION ALL
 SELECT r.branch,NULL,r.ending,'Payroll '||to_char(r.period,'YYYY-MM'),x.account,x.amount
 FROM hr_runs r CROSS JOIN LATERAL (VALUES
 ('Payroll expense',r.gross+r.employer),('Salaries payable',-r.net),
 ('Payroll taxes payable',-(r.cas+r.cass+r.tax+r.employer))
 ) x(account,amount) WHERE r.status='Posted' AND x.amount<>0
 UNION ALL
 SELECT r.branch,NULL,p.day,'Payroll '||p.kind||' '||to_char(r.period,'YYYY-MM'),x.account,x.amount
 FROM hr_proofs p JOIN hr_runs r ON r.id=p.run
 CROSS JOIN LATERAL (SELECT CASE WHEN p.kind='Salaries' THEN r.net ELSE r.gross-r.net+r.employer END due) q
 CROSS JOIN LATERAL (VALUES
 (CASE WHEN p.kind='Salaries' THEN 'Salaries payable' ELSE 'Payroll taxes payable' END,q.due),
 ('Bank',-q.due)) x(account,amount) WHERE p.kind<>'D112' AND x.amount<>0;
INSERT INTO migrations VALUES(9);
