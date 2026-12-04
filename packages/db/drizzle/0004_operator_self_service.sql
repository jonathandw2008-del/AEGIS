-- 0004 — Self-service operator updates.
-- Field operators and analysts may update their own operators row (display name, availability, last sign-in) through
-- the op_update policy. This trigger makes sure such a self-update can never change the privileged columns: role,
-- status, email and id stay administrator/system-only, even if the API layer were bypassed.

CREATE OR REPLACE FUNCTION aegis_operator_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF aegis_role() IN ('system', 'admin') THEN RETURN NEW; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.role IS DISTINCT FROM OLD.role OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'only an administrator can change role, status or email' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS operators_guard ON operators;
CREATE TRIGGER operators_guard BEFORE UPDATE ON operators FOR EACH ROW EXECUTE FUNCTION aegis_operator_guard();
