ALTER TABLE crm_cases ADD COLUMN source text NOT NULL DEFAULT 'Portal'
 CHECK(source IN ('Portal','Email','Phone','Written'));
ALTER TABLE crm_cases ADD COLUMN reference text NOT NULL DEFAULT '';
ALTER TABLE crm_cases ADD COLUMN unit int REFERENCES units(id);
ALTER TABLE crm_cases ADD COLUMN follow_up date;
INSERT INTO migrations VALUES(18);
