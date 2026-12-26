CREATE TABLE customer_notifications (
 id serial PRIMARY KEY, request int NOT NULL REFERENCES crm_requests,
 event text NOT NULL CHECK(event IN ('Received','Planned','Collected')),
 recipient text NOT NULL, created timestamptz NOT NULL DEFAULT now(), accepted timestamptz,
 attempts int NOT NULL DEFAULT 0, last_attempt timestamptz, last_error text, discarded boolean NOT NULL DEFAULT false,
 UNIQUE(request,event)
);
CREATE FUNCTION queue_customer_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid int; event_name text;
BEGIN
 IF TG_TABLE_NAME='crm_requests' THEN
  rid:=NEW.id;
  IF TG_OP='INSERT' THEN event_name:='Received';
  ELSIF NEW.status='Booked' AND OLD.status IS DISTINCT FROM NEW.status THEN event_name:='Planned';
  ELSE RETURN NEW; END IF;
 ELSE
  IF NEW.stage<4 OR OLD.stage>=4 THEN RETURN NEW; END IF;
  SELECT id INTO rid FROM crm_requests WHERE load_id=NEW.id;
  IF rid IS NULL THEN RETURN NEW; END IF;
  event_name:='Collected';
 END IF;
 INSERT INTO customer_notifications(request,event,recipient)
 SELECT r.id,event_name,c.email FROM crm_requests r JOIN crm_clients c ON c.party=r.party
 WHERE r.id=rid AND c.enabled ON CONFLICT(request,event) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER request_notifications AFTER INSERT OR UPDATE ON crm_requests
 FOR EACH ROW EXECUTE FUNCTION queue_customer_notice();
CREATE TRIGGER collection_notifications AFTER UPDATE OF stage ON loads
 FOR EACH ROW EXECUTE FUNCTION queue_customer_notice();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='gp_runtime') THEN
  GRANT SELECT,INSERT,UPDATE ON customer_notifications TO gp_runtime;
  GRANT USAGE,SELECT ON SEQUENCE customer_notifications_id_seq TO gp_runtime;
 END IF;
END $$;
INSERT INTO migrations VALUES(30);
