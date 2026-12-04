-- 0002 — Operational regions (four Assam districts), region links, operator availability.
--
--   * regions: id, district name (the zone key used by operator assignments and row-level security), state,
--     headquarters, HQ point and district boundary (PostGIS geography). Identity rows are inserted here; the
--     verified OpenStreetMap boundaries are loaded by `npm run db:seed` (packages/core/src/data/regionBoundaries.ts).
--   * Region foreign keys on operator_zones, world_entities, vehicles, alerts, evidence, assessments and forecasts.
--     They are added NOT VALID so historical rows from earlier region sets (audit, old snapshots) are preserved,
--     while every new or updated row must reference a configured region.
--   * operators.availability (self-reported duty status shown to administrators).
--   * vehicles.region (district of the vehicle's home depot), used by the vehicle scope rule.

CREATE TABLE IF NOT EXISTS regions (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  state text NOT NULL,
  headquarters text NOT NULL,
  hq geography(Point, 4326) NOT NULL,
  boundary geography(MultiPolygon, 4326),
  hq_source text NOT NULL,
  boundary_source text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS regions_boundary_gix ON regions USING gist (boundary);

INSERT INTO regions (id, name, state, headquarters, hq, hq_source, boundary_source) VALUES
  ('kamrup-metropolitan', 'Kamrup Metropolitan', 'Assam', 'Guwahati', ST_SetSRID(ST_MakePoint(91.753943, 26.1805978), 4326)::geography, 'osm:node/566672802', 'osm:relation/9521878'),
  ('dibrugarh', 'Dibrugarh', 'Assam', 'Dibrugarh', ST_SetSRID(ST_MakePoint(94.9019447, 27.4844597), 4326)::geography, 'osm:node/299448214', 'osm:relation/2026441'),
  ('dhemaji', 'Dhemaji', 'Assam', 'Dhemaji', ST_SetSRID(ST_MakePoint(94.5629622, 27.4763797), 4326)::geography, 'osm:node/1437215871', 'osm:relation/2026407'),
  ('barpeta', 'Barpeta', 'Assam', 'Barpeta', ST_SetSRID(ST_MakePoint(91.0075712, 26.3257824), 4326)::geography, 'osm:node/245746325', 'osm:relation/1791158')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE regions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON regions TO aegis_app, aegis_readonly;
GRANT INSERT, UPDATE ON regions TO aegis_app;
CREATE POLICY rg_read ON regions FOR SELECT USING (aegis_role() <> 'anonymous');
CREATE POLICY rg_insert ON regions FOR INSERT WITH CHECK (aegis_role() = 'system');
CREATE POLICY rg_update ON regions FOR UPDATE USING (aegis_role() = 'system') WITH CHECK (aegis_role() = 'system');

-- Region links (NOT VALID: enforced for new/updated rows, historical rows kept as recorded).
ALTER TABLE operator_zones ADD CONSTRAINT operator_zones_region_fk FOREIGN KEY (region) REFERENCES regions (name) ON UPDATE CASCADE NOT VALID;
ALTER TABLE world_entities ADD CONSTRAINT world_entities_region_fk FOREIGN KEY (region) REFERENCES regions (name) ON UPDATE CASCADE NOT VALID;
ALTER TABLE alerts ADD CONSTRAINT alerts_region_fk FOREIGN KEY (region) REFERENCES regions (name) ON UPDATE CASCADE NOT VALID;
ALTER TABLE evidence ADD CONSTRAINT evidence_region_fk FOREIGN KEY (region) REFERENCES regions (name) ON UPDATE CASCADE NOT VALID;
ALTER TABLE assessments ADD CONSTRAINT assessments_region_fk FOREIGN KEY (region) REFERENCES regions (name) ON UPDATE CASCADE NOT VALID;
ALTER TABLE forecasts ADD CONSTRAINT forecasts_region_fk FOREIGN KEY (region) REFERENCES regions (name) ON UPDATE CASCADE NOT VALID;

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS region text;
ALTER TABLE vehicles ADD CONSTRAINT vehicles_region_fk FOREIGN KEY (region) REFERENCES regions (name) ON UPDATE CASCADE NOT VALID;

ALTER TABLE operators ADD COLUMN IF NOT EXISTS availability text NOT NULL DEFAULT 'available';
ALTER TABLE operators ADD CONSTRAINT operators_availability_chk CHECK (availability IN ('available', 'on_task', 'off_duty'));

-- Vehicle scope: also in scope when the vehicle's home district is one of the caller's zones.
CREATE OR REPLACE FUNCTION aegis_vehicle_in_scope(p_vehicle text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT aegis_global() OR EXISTS (
    SELECT 1 FROM vehicles v WHERE v.id = p_vehicle AND v.region = ANY (aegis_zones())
  ) OR EXISTS (
    SELECT 1 FROM vehicles v JOIN world_entities c
      ON c.collection = 'communities' AND NOT c.deleted AND c.data->>'depotId' = v.home_depot_id
    WHERE v.id = p_vehicle AND c.region = ANY (aegis_zones())
  ) OR EXISTS (
    SELECT 1 FROM world_entities d
    WHERE d.collection = 'deliveries' AND NOT d.deleted AND d.data->>'vehicleId' = p_vehicle
      AND d.data->>'status' <> 'completed' AND d.region = ANY (aegis_zones())
  )
$$;

-- Regions with their boundary as GeoJSON (for the API; respects regions RLS through SECURITY INVOKER).
CREATE OR REPLACE VIEW regions_geojson WITH (security_invoker = true) AS
  SELECT id, name, state, headquarters, ST_Y(hq::geometry) AS hq_lat, ST_X(hq::geometry) AS hq_lng, hq_source, boundary_source, active,
         CASE WHEN boundary IS NULL THEN NULL ELSE ST_AsGeoJSON(boundary)::jsonb END AS boundary
  FROM regions;
GRANT SELECT ON regions_geojson TO aegis_app, aegis_readonly;
