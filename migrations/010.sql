CREATE VIEW payroll_bank AS
 SELECT r.branch, p.run, p.kind, p.day AS paid, p.reference,
 'HR-'||p.run||'-'||p.kind AS id,
 CASE WHEN p.kind='Salaries' THEN -r.net ELSE r.net-r.gross-r.employer END amount
 FROM hr_proofs p JOIN hr_runs r ON r.id=p.run
 WHERE p.kind IN ('Salaries','Taxes') AND r.status='Posted';
ALTER TABLE bank_matches
 ALTER COLUMN payment DROP NOT NULL,
 ADD COLUMN run int,
 ADD COLUMN kind text,
 ADD FOREIGN KEY(run,kind) REFERENCES hr_proofs(run,kind),
 ADD UNIQUE(run,kind),
 ADD CHECK((payment IS NOT NULL AND run IS NULL AND kind IS NULL) OR
           (payment IS NULL AND run IS NOT NULL AND kind IS NOT NULL AND kind IN ('Salaries','Taxes')));
CREATE TABLE hr_allowance (
 branch int NOT NULL, employee int NOT NULL, year int NOT NULL, granted int NOT NULL CHECK(granted BETWEEN 0 AND 365),
 carry int NOT NULL CHECK(carry BETWEEN 0 AND 365), reference text NOT NULL, actor int REFERENCES users,
 PRIMARY KEY(employee,year),FOREIGN KEY(branch,employee) REFERENCES employees(branch,id)
);
INSERT INTO migrations VALUES(10);
