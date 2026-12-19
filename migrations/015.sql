CREATE TABLE attendance (
 id serial PRIMARY KEY, branch int NOT NULL, employee int NOT NULL,
 arrived timestamptz NOT NULL DEFAULT now(), departed timestamptz,
 recorded_by int NOT NULL REFERENCES users,
 FOREIGN KEY(branch,employee) REFERENCES employees(branch,id),
 CHECK(departed IS NULL OR departed>=arrived)
);
CREATE UNIQUE INDEX attendance_open ON attendance(branch,employee) WHERE departed IS NULL;
-- Populate only the empty, bundled Bucharest demonstration branch.
INSERT INTO employees(branch,staff_no,name,department,job,cor,contract,hired,annual,medical,safety)
SELECT b.id,'DEMO-'||n, names[n], 'Operations','Operator','DEMO','DEMO-'||n,
 (now() AT TIME ZONE 'Europe/Bucharest')::date-30,20,
 (now() AT TIME ZONE 'Europe/Bucharest')::date+180,
 (now() AT TIME ZONE 'Europe/Bucharest')::date+180
FROM branches b CROSS JOIN (SELECT ARRAY['Andrei Popescu','Mihai Ionescu','Elena Dumitrescu','Cristian Stan','Ioana Radu','Florin Marin','Vlad Georgescu','Ana Stoica'] names) s
CROSS JOIN generate_series(1,8) n
WHERE b.demo AND b.name='Bucharest demo' AND NOT EXISTS(SELECT FROM employees WHERE branch=b.id);
INSERT INTO attendance(branch,employee,arrived,recorded_by)
SELECT e.branch,e.id,now()-interval '30 minutes',u.id
FROM employees e JOIN branches b ON b.id=e.branch
CROSS JOIN LATERAL (SELECT id FROM users WHERE admin ORDER BY id LIMIT 1) u
WHERE b.demo AND b.name='Bucharest demo' AND e.staff_no IN ('DEMO-1','DEMO-2','DEMO-3','DEMO-4');
INSERT INTO hr_time(branch,employee,kind,starts,ends,pause,minutes,night,note,actor)
SELECT e.branch,e.id,'Plan',
 (now() AT TIME ZONE 'Europe/Bucharest') + CASE e.staff_no WHEN 'DEMO-5' THEN interval '-30 minutes' WHEN 'DEMO-6' THEN interval '30 minutes' WHEN 'DEMO-7' THEN interval '-3 hours' ELSE interval '1 hour' END,
 (now() AT TIME ZONE 'Europe/Bucharest') + CASE e.staff_no WHEN 'DEMO-7' THEN interval '-1 hour' ELSE interval '8 hours' END,
 0, 60, 0, 'Demo shift', u.id
FROM employees e JOIN branches b ON b.id=e.branch
CROSS JOIN LATERAL (SELECT id FROM users WHERE admin ORDER BY id LIMIT 1) u
WHERE b.demo AND b.name='Bucharest demo' AND e.staff_no IN ('DEMO-5','DEMO-6','DEMO-7','DEMO-8');
INSERT INTO migrations VALUES(15);
