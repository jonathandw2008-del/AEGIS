-- 0005 — Real-world data feeds (GIS, hydrology, warnings).
--   feed_status            one row per external feed: last attempt/success, state and coverage (never secrets)
--   external_observations  normalised readings from authoritative feeds: source, coordinates, observation and fetch time
--   geo_features           cached OpenStreetMap features per district (roads, places, health facilities)
-- Simulated data never lands in these tables, so it can never overwrite verified readings.

CREATE TABLE IF NOT EXISTS feed_status (
  feed text PRIMARY KEY,
  provider text NOT NULL,
  category text NOT NULL,
  state text NOT NULL CHECK (state IN ('ok', 'error', 'credentials_required', 'not_configured', 'unavailable')),
  message text,
  records integer NOT NULL DEFAULT 0,
  coverage jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS external_observations (
  source text NOT NULL,
  kind text NOT NULL,
  external_id text NOT NULL,
  region text,
  lat double precision,
  lng double precision,
  location_verified boolean NOT NULL DEFAULT false,
  observed_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (source, kind, external_id, observed_at)
);
CREATE INDEX IF NOT EXISTS external_observations_latest_idx ON external_observations (source, kind, fetched_at DESC);
CREATE INDEX IF NOT EXISTS external_observations_region_idx ON external_observations (region);

CREATE TABLE IF NOT EXISTS geo_features (
  region text NOT NULL,
  layer text NOT NULL,
  osm_id text NOT NULL,
  name text,
  tags jsonb NOT NULL DEFAULT '{}'::jsonb,
  geometry jsonb NOT NULL,
  source text NOT NULL,
  fetched_at timestamptz NOT NULL,
  PRIMARY KEY (region, layer, osm_id)
);

GRANT SELECT ON feed_status, external_observations, geo_features TO aegis_app, aegis_readonly;
GRANT INSERT, UPDATE, DELETE ON feed_status, external_observations, geo_features TO aegis_app;

ALTER TABLE feed_status ENABLE ROW LEVEL SECURITY;
CREATE POLICY feed_status_read ON feed_status FOR SELECT USING (aegis_role() <> 'anonymous');
CREATE POLICY feed_status_write ON feed_status FOR ALL USING (aegis_role() = 'system') WITH CHECK (aegis_role() = 'system');

-- National/unmapped readings (region IS NULL) are public-domain bulletins visible to every signed-in operator;
-- district readings follow the operator's zones.
ALTER TABLE external_observations ENABLE ROW LEVEL SECURITY;
CREATE POLICY external_observations_read ON external_observations FOR SELECT USING (aegis_role() <> 'anonymous' AND (aegis_global() OR region IS NULL OR aegis_in_zone(region)));
CREATE POLICY external_observations_write ON external_observations FOR ALL USING (aegis_role() = 'system') WITH CHECK (aegis_role() = 'system');

ALTER TABLE geo_features ENABLE ROW LEVEL SECURITY;
CREATE POLICY geo_features_read ON geo_features FOR SELECT USING (aegis_global() OR aegis_in_zone(region));
CREATE POLICY geo_features_write ON geo_features FOR ALL USING (aegis_role() = 'system') WITH CHECK (aegis_role() = 'system');
