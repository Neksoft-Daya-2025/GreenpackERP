-- A portal principal belongs to precisely one branch and Finance party.
CREATE TABLE crm_clients (
 party int PRIMARY KEY,branch int NOT NULL,contact text NOT NULL,phone text NOT NULL,email text UNIQUE NOT NULL,
 secret text NOT NULL,enabled boolean NOT NULL DEFAULT true,temporary boolean NOT NULL DEFAULT true,
 created timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(branch,party) REFERENCES parties(branch,id)
);
CREATE INDEX crm_sites ON crm_clients(branch);
CREATE TABLE portal_sessions (
 digest bytea PRIMARY KEY,party int NOT NULL REFERENCES crm_clients,expires timestamptz NOT NULL DEFAULT now()+interval '8 hours'
);
CREATE TABLE crm_contracts (
 id serial PRIMARY KEY,party int NOT NULL REFERENCES crm_clients,reference text NOT NULL,
 starts date NOT NULL,ends date NOT NULL CHECK(ends>=starts),site text NOT NULL,material text NOT NULL,
 rate int NOT NULL CHECK(rate BETWEEN 1 AND 1000000),terms text NOT NULL,
 accepted timestamptz,ended text,UNIQUE(party,reference),UNIQUE(party,id)
);
CREATE TABLE crm_requests (
 id serial PRIMARY KEY,party int NOT NULL,contract int NOT NULL,requested timestamp NOT NULL,
 kg int NOT NULL CHECK(kg BETWEEN 1 AND 1000000),note text NOT NULL,status text NOT NULL DEFAULT 'Pending'
 CHECK(status IN ('Pending','Booked','Cancelled','Declined')),reply text,load_id int UNIQUE REFERENCES loads,
 departed timestamptz,created timestamptz DEFAULT now(),
 FOREIGN KEY(party,contract) REFERENCES crm_contracts(party,id), CHECK((status='Booked')=(load_id IS NOT NULL))
);
CREATE UNIQUE INDEX crm_slot ON crm_requests(contract,requested) WHERE status IN ('Pending','Booked');
CREATE INDEX crm_pickups ON crm_requests(party);
CREATE FUNCTION mark_pickup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.stage=1 AND OLD.stage=0 THEN UPDATE crm_requests SET departed=clock_timestamp() WHERE load_id=NEW.id; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_depart AFTER UPDATE OF stage ON loads FOR EACH ROW EXECUTE FUNCTION mark_pickup();
CREATE TABLE crm_cases (
 id serial PRIMARY KEY,party int NOT NULL REFERENCES crm_clients,subject text NOT NULL,
 status text NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','Investigating','Resolved','Closed')),
 created timestamptz DEFAULT now(),updated timestamptz DEFAULT now()
);
CREATE INDEX crm_tickets ON crm_cases(party);
CREATE TABLE crm_messages (
 id serial PRIMARY KEY,ticket int NOT NULL REFERENCES crm_cases,actor int REFERENCES users,body text NOT NULL,
 status text NOT NULL,created timestamptz DEFAULT now()
);
CREATE INDEX crm_thread ON crm_messages(ticket);
CREATE TABLE crm_transfers (
 id serial PRIMARY KEY,party int NOT NULL REFERENCES crm_clients,document int NOT NULL REFERENCES documents,
 amount bigint NOT NULL CHECK(amount>0),reference text NOT NULL,day date NOT NULL,
 payment int UNIQUE REFERENCES settlements,declined text, UNIQUE(party,reference)
);
CREATE TABLE crm_history (
 id serial PRIMARY KEY,party int NOT NULL REFERENCES crm_clients,actor int REFERENCES users,
 details text NOT NULL,created timestamptz DEFAULT now()
);
CREATE INDEX crm_actions ON crm_history(party);
CREATE TRIGGER preserve BEFORE UPDATE OR DELETE OR TRUNCATE ON crm_history FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE TRIGGER preserve BEFORE UPDATE OR DELETE OR TRUNCATE ON crm_messages FOR EACH STATEMENT EXECUTE FUNCTION protect_events();
CREATE VIEW crm_invoices AS
 SELECT d.*,d.total+coalesce((SELECT sum(c.total) FROM corrections c WHERE c.document=d.id),0)::bigint-d.paid AS outstanding
 FROM finance_balances d WHERE d.kind IN ('Collection','Sale');
INSERT INTO migrations VALUES(11);
