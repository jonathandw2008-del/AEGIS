-- AEGIS security, GIS and governance layer (hand-written; applied after 0000_init).
--   * PostGIS geometry for communities, GiST indexed
--   * Roles: aegis_app (API + worker login), aegis_readonly (analyst sessions: SELECT only)
--   * Row-level security: coordinators see/write only their zones; analysts read everything, write nothing
--   * Append-only, hash-chained audit log written only through aegis_append_audit()
--   * Partitioned vehicle telemetry

CREATE EXTENSION IF NOT EXISTS postgis;

-- ---------------------------------------------------------------- GIS
ALTER TABLE world_entities ADD COLUMN geom geography(Point, 4326) GENERATED ALWAYS AS (
  CASE WHEN collection = 'communities' AND data ? 'coordinates'
    THEN ST_SetSRID(ST_MakePoint((data->'coordinates'->>1)::float8, (data->'coordinates'->>0)::float8), 4326)::geography END
) STORED;
CREATE INDEX world_entities_geom_idx ON world_entities USING gist (geom);

CREATE SEQUENCE IF NOT EXISTS world_seq;
ALTER TABLE world_entities ALTER COLUMN seq SET DEFAULT nextval('world_seq');

-- ---------------------------------------------------------------- telemetry (partitioned by month)
CREATE TABLE telemetry (
  vehicle_id text NOT NULL,
  recorded_at timestamptz NOT NULL,
  geom geography(Point, 4326) NOT NULL,
  speed_kph double precision,
  fuel_pct double precision,
  source text NOT NULL
) PARTITION BY RANGE (recorded_at);
CREATE TABLE telemetry_default PARTITION OF telemetry DEFAULT;
CREATE INDEX telemetry_vehicle_idx ON telemetry (vehicle_id, recorded_at DESC);

CREATE OR REPLACE FUNCTION aegis_ensure_telemetry_partition(p_month date) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  start_d date := date_trunc('month', p_month)::date;
  end_d date := (date_trunc('month', p_month) + interval '1 month')::date;
  name text := format('telemetry_%s', to_char(start_d, 'YYYY_MM'));
BEGIN
  IF to_regclass(name) IS NULL THEN
    EXECUTE format('CREATE TABLE %I PARTITION OF telemetry FOR VALUES FROM (%L) TO (%L)', name, start_d, end_d);
  END IF;
END $$;

-- ---------------------------------------------------------------- request context (set per transaction by the API)
CREATE OR REPLACE FUNCTION aegis_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('app.role', true), ''), 'anonymous') $$;
CREATE OR REPLACE FUNCTION aegis_operator() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.operator_id', true), '') $$;
CREATE OR REPLACE FUNCTION aegis_zones() RETURNS text[] LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('app.zones', true), '')::text[], '{}'::text[]) $$;
CREATE OR REPLACE FUNCTION aegis_global() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT aegis_role() IN ('system', 'admin', 'analyst') $$;
CREATE OR REPLACE FUNCTION aegis_writer() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT aegis_role() IN ('system', 'admin', 'coordinator') $$;
-- Unauthenticated contexts see nothing; region-less rows (settings, depot stock) are visible to every signed-in role.
CREATE OR REPLACE FUNCTION aegis_in_zone(p_region text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT aegis_role() <> 'anonymous' AND (p_region IS NULL OR p_region = ANY (aegis_zones())) $$;

-- Mirrors buildScope().vehicleInScope in @aegis/core: based at a depot serving the zones, or delivering into them.
-- SECURITY DEFINER so the lookup does not recurse through world_entities' own policy.
CREATE OR REPLACE FUNCTION aegis_vehicle_in_scope(p_vehicle text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT aegis_global() OR EXISTS (
    SELECT 1 FROM vehicles v JOIN world_entities c
      ON c.collection = 'communities' AND NOT c.deleted AND c.data->>'depotId' = v.home_depot_id
    WHERE v.id = p_vehicle AND c.region = ANY (aegis_zones())
  ) OR EXISTS (
    SELECT 1 FROM world_entities d
    WHERE d.collection = 'deliveries' AND NOT d.deleted AND d.data->>'vehicleId' = p_vehicle
      AND d.data->>'status' <> 'completed' AND d.region = ANY (aegis_zones())
  )
$$;

-- ---------------------------------------------------------------- roles & grants
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aegis_app') THEN CREATE ROLE aegis_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aegis_readonly') THEN CREATE ROLE aegis_readonly NOLOGIN; END IF;
END $$;
GRANT aegis_readonly TO aegis_app;
GRANT USAGE ON SCHEMA public TO aegis_app, aegis_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO aegis_app, aegis_readonly;
GRANT INSERT, UPDATE ON world_entities, sync_keys, operators, operator_zones, evidence, model_runs, assessments, forecasts, alerts,
  analytics_daily, weather_observations, gauge_readings, device_tokens, telemetry, vehicles TO aegis_app;
GRANT INSERT ON sync_receipts TO aegis_app;
GRANT DELETE ON world_entities, sync_keys, operator_zones, sync_receipts, model_runs, assessments, forecasts, alerts TO aegis_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aegis_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO aegis_app, aegis_readonly;
-- the audit log is append-only and written only through aegis_append_audit()
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC, aegis_app, aegis_readonly;

-- ---------------------------------------------------------------- row-level security
ALTER TABLE world_entities ENABLE ROW LEVEL SECURITY;
CREATE POLICY we_read ON world_entities FOR SELECT USING (
  aegis_global()
  OR (collection = 'vehicleState' AND aegis_vehicle_in_scope(id))
  OR (collection <> 'vehicleState' AND aegis_in_zone(region))
);
CREATE POLICY we_insert ON world_entities FOR INSERT WITH CHECK (aegis_role() IN ('system', 'admin') OR (aegis_role() = 'coordinator' AND aegis_in_zone(region)));
CREATE POLICY we_update ON world_entities FOR UPDATE
  USING (aegis_role() IN ('system', 'admin') OR (aegis_role() = 'coordinator' AND (aegis_in_zone(region) OR (collection = 'vehicleState' AND aegis_vehicle_in_scope(id)))))
  WITH CHECK (aegis_role() IN ('system', 'admin') OR (aegis_role() = 'coordinator' AND (aegis_in_zone(region) OR collection = 'vehicleState')));
CREATE POLICY we_delete ON world_entities FOR DELETE USING (aegis_role() = 'system');

ALTER TABLE sync_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY sk_read ON sync_keys FOR SELECT USING (aegis_global() OR aegis_in_zone(region));
CREATE POLICY sk_write ON sync_keys FOR INSERT WITH CHECK (aegis_role() IN ('system', 'admin') OR (aegis_role() = 'coordinator' AND aegis_in_zone(region)) OR (aegis_role() = 'coordinator' AND key LIKE 'vehicle:%'));
CREATE POLICY sk_update ON sync_keys FOR UPDATE USING (aegis_writer()) WITH CHECK (aegis_role() IN ('system', 'admin') OR (aegis_role() = 'coordinator' AND (aegis_in_zone(region) OR key LIKE 'vehicle:%')));
CREATE POLICY sk_delete ON sync_keys FOR DELETE USING (aegis_role() = 'system');

ALTER TABLE sync_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY sr_own ON sync_receipts FOR SELECT USING (aegis_role() = 'system' OR operator_id = aegis_operator());
CREATE POLICY sr_insert ON sync_receipts FOR INSERT WITH CHECK (aegis_role() = 'system' OR operator_id = aegis_operator());
CREATE POLICY sr_delete ON sync_receipts FOR DELETE USING (aegis_role() = 'system');

ALTER TABLE operators ENABLE ROW LEVEL SECURITY;
CREATE POLICY op_read ON operators FOR SELECT USING (aegis_role() IN ('system', 'admin') OR id = aegis_operator());
CREATE POLICY op_insert ON operators FOR INSERT WITH CHECK (aegis_role() IN ('system', 'admin'));
CREATE POLICY op_update ON operators FOR UPDATE USING (aegis_role() IN ('system', 'admin') OR id = aegis_operator());

ALTER TABLE operator_zones ENABLE ROW LEVEL SECURITY;
CREATE POLICY oz_read ON operator_zones FOR SELECT USING (aegis_role() IN ('system', 'admin') OR operator_id = aegis_operator());
CREATE POLICY oz_write ON operator_zones FOR ALL USING (aegis_role() IN ('system', 'admin')) WITH CHECK (aegis_role() IN ('system', 'admin'));

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY al_read ON audit_log FOR SELECT USING (aegis_global() OR actor_id = aegis_operator() OR (region IS NOT NULL AND region = ANY (aegis_zones())));

ALTER TABLE evidence ENABLE ROW LEVEL SECURITY;
CREATE POLICY ev_read ON evidence FOR SELECT USING (aegis_global() OR aegis_in_zone(region));
CREATE POLICY ev_insert ON evidence FOR INSERT WITH CHECK (aegis_role() IN ('system', 'admin') OR (aegis_role() = 'coordinator' AND aegis_in_zone(region)));
CREATE POLICY ev_update ON evidence FOR UPDATE USING (aegis_role() IN ('system', 'admin') OR uploaded_by = aegis_operator());

ALTER TABLE telemetry ENABLE ROW LEVEL SECURITY;
CREATE POLICY tm_read ON telemetry FOR SELECT USING (aegis_vehicle_in_scope(vehicle_id));
CREATE POLICY tm_insert ON telemetry FOR INSERT WITH CHECK (aegis_role() = 'system');

ALTER TABLE device_tokens ENABLE ROW LEVEL SECURITY;
CREATE POLICY dt_all ON device_tokens FOR ALL USING (aegis_role() IN ('system', 'admin')) WITH CHECK (aegis_role() IN ('system', 'admin'));

-- model output and observations: zone-scoped reads, system-only writes
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['assessments', 'forecasts', 'alerts', 'analytics_daily', 'weather_observations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (aegis_global() OR aegis_in_zone(region))', t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (aegis_role() = ''system'') WITH CHECK (aegis_role() = ''system'')', t || '_write', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['model_runs', 'gauge_readings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (aegis_role() <> ''anonymous'')', t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (aegis_role() = ''system'') WITH CHECK (aegis_role() = ''system'')', t || '_write', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- append-only, hash-chained audit log
CREATE OR REPLACE FUNCTION aegis_audit_hash(p_prev text, p_id uuid, p_at timestamptz, p_actor text, p_action text, p_entity_type text, p_entity_id text, p_summary text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', p_prev, p_id::text, to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    p_actor, p_action, p_entity_type, p_entity_id, p_summary), 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION aegis_append_audit(p_id uuid, p_at timestamptz, p_actor text, p_actor_id text, p_action text, p_entity_type text,
  p_entity_id text, p_summary text, p_mode text, p_region text, p_device text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prev text; h text;
BEGIN
  PERFORM pg_advisory_xact_lock(7331);
  SELECT hash INTO prev FROM audit_log ORDER BY seq DESC LIMIT 1;
  prev := coalesce(prev, 'GENESIS');
  h := aegis_audit_hash(prev, p_id, p_at, p_actor, p_action, p_entity_type, p_entity_id, p_summary);
  INSERT INTO audit_log (id, at, actor, actor_id, action, entity_type, entity_id, summary, mode, region, device_id, prev_hash, hash)
  VALUES (p_id, p_at, p_actor, p_actor_id, p_action, p_entity_type, p_entity_id, p_summary, p_mode, p_region, p_device, prev, h)
  ON CONFLICT (id) DO NOTHING;
  RETURN h;
END $$;

-- Walk the chain; returns the first broken sequence number (null when intact).
CREATE OR REPLACE FUNCTION aegis_verify_audit() RETURNS TABLE (checked bigint, broken_seq bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; prev text := 'GENESIS'; n bigint := 0;
BEGIN
  FOR r IN SELECT * FROM audit_log ORDER BY seq LOOP
    n := n + 1;
    IF r.prev_hash <> prev OR r.hash <> aegis_audit_hash(prev, r.id, r.at, r.actor, r.action, r.entity_type, r.entity_id, r.summary) THEN
      checked := n; broken_seq := r.seq; RETURN NEXT; RETURN;
    END IF;
    prev := r.hash;
  END LOOP;
  checked := n; broken_seq := NULL; RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION aegis_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION aegis_audit_immutable();

REVOKE EXECUTE ON FUNCTION aegis_verify_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION aegis_append_audit(uuid, timestamptz, text, text, text, text, text, text, text, text, text) TO aegis_app, aegis_readonly;
GRANT EXECUTE ON FUNCTION aegis_verify_audit() TO aegis_app;

-- sync keys carry the change sequence too, so pulls return fresh base versions
ALTER TABLE sync_keys ADD COLUMN seq bigint NOT NULL DEFAULT 0;
CREATE INDEX sync_keys_seq_idx ON sync_keys (seq);
