CREATE TABLE production_reports (
 id serial PRIMARY KEY, branch int NOT NULL REFERENCES branches,
 day date NOT NULL, plant text NOT NULL CHECK(plant IN ('Plant 1','Plant 2','Yard','External press')),
 shift int NOT NULL CHECK(shift BETWEEN 1 AND 3),
 revision int NOT NULL CHECK(revision>0), input_kg int NOT NULL CHECK(input_kg>0),
 outputs int[] NOT NULL CHECK(array_length(outputs,1)=5 AND 0<=ALL(outputs)),
 loss_kg int NOT NULL CHECK(loss_kg>=0),
 operating_minutes int NOT NULL CHECK(operating_minutes BETWEEN 0 AND 480),
 downtime jsonb NOT NULL, baled_kg int NOT NULL CHECK(baled_kg>=0),
 reason text NOT NULL, actor int NOT NULL REFERENCES users,
 created timestamptz NOT NULL DEFAULT now(),
 CHECK(input_kg=outputs[1]+outputs[2]+outputs[3]+outputs[4]+outputs[5]+loss_kg),
 CHECK(baled_kg<=outputs[1]+outputs[2]+outputs[3]+outputs[4]),
 UNIQUE(branch,day,plant,shift,revision)
);
CREATE TRIGGER production_history BEFORE UPDATE OR DELETE OR TRUNCATE ON production_reports
 FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE TABLE plant_targets (
 branch int NOT NULL REFERENCES branches, plant text NOT NULL,
 nominal_kg_hour int NOT NULL CHECK(nominal_kg_hour>0),
 PRIMARY KEY(branch,plant)
);
INSERT INTO migrations VALUES(20);
