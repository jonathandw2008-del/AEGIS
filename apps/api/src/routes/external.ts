import type { FastifyInstance } from 'fastify';
import { withContext, type Sql } from '@aegis/db/client';
import { loadWorld } from '@aegis/db/worldStore';
import { DEPOTS } from '@aegis/core/data/depots';
import { REGION_DEFS } from '@aegis/core/data/regions';
import { distanceToPolylineKm, type LatLng } from '@aegis/core/utils/geo';
import { inRegion } from '@aegis/core/services/locationService';
import type { Config } from '../config';
import { dbContextFor } from '../lib/commands';

/* ------------------------------------------------------------------ routing provider */

export interface RoadRoute { distanceKm: number; durationMin: number; geometry: LatLng[]; summary: string }
/** Computes road routes between two points (OSRM). Throws when the provider is unreachable or returns no route. */
export type RouteProvider = (from: LatLng, to: LatLng) => Promise<{ routes: RoadRoute[]; provider: string }>;

export function createOsrmProvider(config: Config): RouteProvider | null {
  const base = config.routing.osrmUrl;
  if (!base) return null;
  return async ([fLat, fLng], [tLat, tLng]) => {
    const url = `${base}/route/v1/driving/${fLng},${fLat};${tLng},${tLat}?alternatives=3&overview=full&geometries=geojson&steps=false`;
    let res: Response | null = null;
    for (let i = 0; i < 3; i++) {
      try {
        res = await fetch(url, { headers: { 'User-Agent': 'aegis-api/1.0' }, signal: AbortSignal.timeout(15_000) });
        if (res.status !== 429 && res.status < 500) break;
      } catch (e) { if (i === 2) throw e; }
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
    if (!res) throw new Error('routing server unreachable');
    const j = (await res.json().catch(() => null)) as { code?: string; message?: string; routes?: { distance: number; duration: number; legs?: { summary?: string }[]; geometry: { coordinates: [number, number][] } }[] } | null;
    if (!res.ok || j?.code !== 'Ok' || !j.routes?.length) throw new Error(`routing server: ${j?.message ?? j?.code ?? `HTTP ${res.status}`}`);
    return {
      provider: new URL(base).host,
      routes: j.routes.map((r) => ({
        distanceKm: +(r.distance / 1000).toFixed(1), durationMin: Math.round(r.duration / 60),
        geometry: r.geometry.coordinates.map(([lng, lat]) => [lat, lng] as LatLng), summary: r.legs?.map((l) => l.summary).filter(Boolean).join(' · ') ?? '',
      })),
    };
  };
}

/* ------------------------------------------------------------------ source catalogue */

/** Feeds checked on 2026-12-04 that are not integrated, with the verified reason. Never marked LIVE. */
const STATIC_SOURCES = [
  { feed: 'osm-boundaries', provider: 'OpenStreetMap district boundaries (bundled)', category: 'gis', state: 'ok', message: `Verified OSM admin relations: ${REGION_DEFS.map((r) => `${r.name} ${r.boundarySource.replace('osm:relation/', 'r')}`).join(', ')}. Bundled with the app (packages/core/src/data/regionBoundaries.ts).` },
  { feed: 'bhuvan', provider: 'Bhuvan / NRSC (ISRO)', category: 'gis', state: 'unavailable', message: 'Bhuvan services redirect to a registration portal; data APIs need a Bhuvan token. Not integrated — no Bhuvan data is shown.' },
  { feed: 'cwc-station-metadata', provider: 'CWC FFS station list (names, coordinates, warning/danger levels)', category: 'hydrology', state: 'unavailable', message: 'The FFS station-metadata API (/iam/api) did not respond without a portal session, so CWC station names, positions and thresholds are unavailable. Only the public "stations above warning" list is used.' },
  { feed: 'nwdp', provider: 'National Water Data Portal (NWIC)', category: 'hydrology', state: 'unavailable', message: 'Portal reachable, but no public data API without registration/approval was found. Not integrated.' },
] as const;

const osrmStatus: { state: 'ok' | 'error' | 'not_configured'; message: string; at: string | null; lastSuccess: string | null } = { state: 'not_configured', message: 'Not used yet.', at: null, lastSuccess: null };

/* ------------------------------------------------------------------ routes */

const ROUTE_TTL_MS = 10 * 60_000;
const HAZARD_CATEGORIES = new Set(['infrastructure', 'accessibility', 'flood', 'delivery_failure']);

export interface Hazard { kind: string; severity: 'critical' | 'warning' | 'info'; source: string; verified: boolean; label: string; detail: string; at: string | null; nearRouteKm?: number | null }

export function registerExternalRoutes(app: FastifyInstance, { sql, config, routeProvider }: { sql: Sql; config: Config; routeProvider: RouteProvider | null }) {
  if (!routeProvider) Object.assign(osrmStatus, { state: 'not_configured', message: 'OSRM_URL not set — road routing is off.' });
  const routeCache = new Map<string, { at: number; data: { routes: RoadRoute[]; provider: string } }>();

  /** Every data source: live state, last success, coverage and the reason a source is unavailable. Never secrets. */
  app.get('/feeds/sources', async (req) =>
    withContext(sql, dbContextFor(req.actor!), async (tx) => {
      const rows = await tx`select feed, provider, category, state, message, records, coverage, last_attempt_at, last_success_at from feed_status order by feed`;
      const osrm = { feed: 'osrm', provider: routeProvider ? `OSRM road routing (${new URL(config.routing.osrmUrl!).host})` : 'OSRM road routing', category: 'routing', state: osrmStatus.state, message: `${osrmStatus.message}${config.routing.isPublicDemo ? ' Uses the public OSRM demo server (fair-use policy, no SLA) — set OSRM_URL for operations.' : ''}`, records: 0, coverage: {}, last_attempt_at: osrmStatus.at, last_success_at: osrmStatus.lastSuccess };
      const statics = STATIC_SOURCES.map((s) => ({ ...s, records: 0, coverage: {}, last_attempt_at: null, last_success_at: null }));
      return { sources: [...rows, osrm, ...statics], checkedAt: new Date().toISOString() };
    }));

  /** Latest CWC snapshot of stations above warning level (district-mapped rows follow the caller's zones). */
  app.get('/hydro/cwc', async (req) =>
    withContext(sql, dbContextFor(req.actor!), async (tx) => {
      const [status] = await tx<{ state: string; message: string; last_success_at: Date | null; last_attempt_at: Date | null; coverage: { snapshotAt?: string; nationalAboveWarning?: number; byRegion?: Record<string, number>; mappedStations?: number } }[]>`
        select state, message, last_success_at, last_attempt_at, coverage from feed_status where feed = 'cwc-ffs'`;
      if (!status) return { available: false, state: 'not_configured', stations: [] };
      const snap = status.coverage?.snapshotAt;
      const stations = snap ? await tx`select external_id as station_code, region, payload, observed_at, fetched_at from external_observations
        where source = 'CWC-FFS' and kind = 'water_level_above_warning' and fetched_at = ${snap} order by region nulls last, external_id` : [];
      return { available: !!status.last_success_at, state: status.state, message: status.message, snapshotAt: snap ?? null, lastAttemptAt: status.last_attempt_at,
        nationalAboveWarning: status.coverage?.nationalAboveWarning ?? 0, byRegion: status.coverage?.byRegion ?? {}, mappedStations: status.coverage?.mappedStations ?? 0, stations };
    }));

  /** Latest IMD district warnings and rainfall for the caller's districts (empty until IMD_API_KEY is configured). */
  app.get('/weather/imd', async (req) =>
    withContext(sql, dbContextFor(req.actor!), async (tx) => {
      const [status] = await tx`select state, message, last_success_at, last_attempt_at from feed_status where feed = 'imd'`;
      const rows = await tx`select distinct on (kind, region) kind, region, external_id, observed_at, fetched_at, payload from external_observations
        where source = 'IMD' order by kind, region, observed_at desc`;
      return { state: status?.state ?? 'not_configured', message: status?.message ?? 'IMD feed has not run.', lastSuccessAt: status?.last_success_at ?? null, records: rows };
    }));

  /** Cached OpenStreetMap features for the caller's districts as GeoJSON. */
  app.get<{ Querystring: { layers?: string } }>('/geo/features', async (req, reply) => {
    const allowed = ['roads', 'places', 'health'];
    const layers = (req.query.layers ?? 'roads,places,health').split(',').filter((l) => allowed.includes(l));
    if (!layers.length) return reply.code(400).send({ error: `layers must be a comma-separated subset of ${allowed.join(', ')}` });
    const rows = await withContext(sql, dbContextFor(req.actor!), (tx) =>
      tx<{ region: string; layer: string; osm_id: string; name: string | null; tags: Record<string, string>; geometry: unknown; fetched_at: Date }[]>`
        select region, layer, osm_id, name, tags, geometry, fetched_at from geo_features where layer = any(${layers}) order by region, layer`);
    reply.header('Cache-Control', 'private, max-age=300');
    return {
      type: 'FeatureCollection', source: 'OpenStreetMap contributors (ODbL)', fetchedAt: rows.reduce<Date | null>((m, r) => (!m || r.fetched_at < m ? r.fetched_at : m), null),
      features: rows.map((r) => ({ type: 'Feature', id: r.osm_id, geometry: r.geometry, properties: { region: r.region, layer: r.layer, name: r.name, ...r.tags } })),
    };
  });

  /**
   * Real road routes (OSRM over OpenStreetMap) from a depot to a community, with every reported hazard that could make
   * them unusable. A returned route is NOT a safety assessment: OSRM knows nothing about floods, closures or bridge damage.
   */
  app.get<{ Querystring: { communityId?: string; depotId?: string } }>('/routing/route', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const actor = req.actor!;
    const { communityId, depotId } = req.query;
    if (!communityId) return reply.code(400).send({ error: 'communityId is required.' });
    const world = await withContext(sql, dbContextFor(actor), (tx) => loadWorld(tx));
    const community = world.communities.find((c) => c.id === communityId);
    if (!community) return reply.code(404).send({ error: 'Community not found or outside your districts.' });
    const depot = DEPOTS.find((d) => d.id === (depotId ?? community.depotId));
    if (!depot) return reply.code(400).send({ error: 'Unknown depot.' });
    if (actor.roleId === 'coordinator' && !actor.zones.includes(depot.region)) return reply.code(403).send({ error: `${depot.name} is outside your assigned districts.` });
    if (!routeProvider) return reply.code(503).send({ error: 'Road routing is not configured on this server (OSRM_URL).' });

    const key = `${depot.coordinates.join(',')}>${community.coordinates.join(',')}`;
    let cached = routeCache.get(key);
    if (!cached || Date.now() - cached.at > ROUTE_TTL_MS) {
      try {
        cached = { at: Date.now(), data: await routeProvider(depot.coordinates, community.coordinates) };
        routeCache.set(key, cached);
        Object.assign(osrmStatus, { state: 'ok', message: 'Last route request succeeded.', at: new Date().toISOString(), lastSuccess: new Date().toISOString() });
      } catch (e) {
        Object.assign(osrmStatus, { state: 'error', message: `Last route request failed: ${e instanceof Error ? e.message : 'error'}.`, at: new Date().toISOString() });
        return reply.code(502).send({ error: 'The routing server could not provide a route. Use the planning routes and confirm access locally.' });
      }
    }
    const routes = cached.data.routes;
    const hazards: Hazard[] = [];

    // 1. Closures and restrictions recorded by operators on this community's access roads.
    const slug = community.id.slice(2);
    const ownRoads = new Set([`rd-${slug}-primary`, `rd-${slug}-alt`]);
    for (const [roadId, o] of Object.entries(world.roadOverrides)) {
      if (!ownRoads.has(roadId) || o.status === 'open') continue;
      hazards.push({ kind: 'road_override', severity: o.status === 'closed' ? 'critical' : 'warning', source: `Operator (${o.by})`, verified: true, label: `Access road ${o.status} (${roadId})`, detail: o.note || 'Recorded by an operator.', at: o.at, nearRouteKm: null });
    }
    // 2. Field reports about access, infrastructure or flooding for this community in the last 7 days.
    const since = Date.now() - 7 * 86_400_000;
    for (const r of world.reports) {
      if (r.communityId !== community.id || !HAZARD_CATEGORIES.has(r.category) || r.status === 'rejected' || new Date(r.submittedAt).getTime() < since) continue;
      const near = r.location && inRegion(community.region, [r.location.lat, r.location.lng]) ? +Math.min(...routes.map((rt) => distanceToPolylineKm([r.location!.lat, r.location!.lng], rt.geometry))).toFixed(1) : null;
      const closed = r.payload?.roadStatus === 'closed' || r.payload?.bridgeDamaged;
      hazards.push({
        kind: 'field_report', severity: closed ? 'critical' : 'warning', source: `Field report ${r.id}`, verified: r.status === 'verified',
        label: `${r.title}${r.status === 'verified' ? '' : ' (unverified)'}`, detail: `${r.category.replace('_', ' ')} · ${r.location ? `device GPS${near !== null ? `, ${near} km from route` : ', outside district'}` : 'no GPS fix — locality only'}`, at: r.submittedAt, nearRouteKm: near,
      });
    }
    // 3. Authoritative warnings for the district (CWC river levels mapped to this district; IMD heavy-rain warnings).
    const ext = await withContext(sql, dbContextFor(actor), async (tx) => ({
      cwc: await tx<{ external_id: string; payload: { status: string; levelM: number; trend: string | null }; fetched_at: Date }[]>`
        select external_id, payload, fetched_at from external_observations where source = 'CWC-FFS' and region = ${community.region}
          and fetched_at = (select (coverage->>'snapshotAt')::timestamptz from feed_status where feed = 'cwc-ffs')`,
      imd: await tx<{ payload: { days: { day: number; labels: string[]; heavyRain: boolean; color: string | null }[] }; observed_at: Date }[]>`
        select payload, observed_at from external_observations where source = 'IMD' and kind = 'district_warning' and region = ${community.region} order by observed_at desc limit 1`,
      bridges: await tx<{ osm_id: string; name: string | null; geometry: { coordinates: [number, number][] } }[]>`
        select osm_id, name, geometry from geo_features where region = ${community.region} and layer = 'roads' and tags->>'bridge' = 'yes'`,
    }));
    for (const s of ext.cwc) hazards.push({ kind: 'river_level', severity: s.payload.status === 'WARNING' ? 'warning' : 'critical', source: 'CWC Flood Forecasting', verified: true, label: `CWC station ${s.external_id} ${s.payload.status.toLowerCase()} level (${s.payload.levelM} m)`, detail: `Trend: ${s.payload.trend ?? 'n/a'}`, at: s.fetched_at.toISOString(), nearRouteKm: null });
    const imd = ext.imd[0];
    if (imd) for (const d of imd.payload.days.filter((x) => x.heavyRain && x.day <= 3)) hazards.push({ kind: 'weather_warning', severity: d.color === 'red' ? 'critical' : 'warning', source: 'IMD district warning', verified: true, label: `IMD day ${d.day}: ${d.labels.join(', ')}`, detail: `Colour: ${d.color ?? 'n/a'}`, at: imd.observed_at.toISOString(), nearRouteKm: null });

    // 4. Bridges on each route (OSM bridge=yes ways within 40 m of the line): their condition is not verified.
    const routesOut = routes.map((rt, i) => {
      const bridges = ext.bridges.filter((b) => {
        const c = b.geometry.coordinates;
        const mid = c[Math.floor(c.length / 2)];
        return mid && distanceToPolylineKm([mid[1], mid[0]], rt.geometry) < 0.04;
      });
      return { ...rt, index: i, bridges: bridges.map((b) => ({ osmId: b.osm_id, name: b.name })) };
    });

    const assessment = hazards.some((h) => h.severity === 'critical') ? 'blocking_hazards_reported' : hazards.some((h) => h.severity === 'warning') ? 'hazards_reported' : 'no_reported_hazards';
    return {
      provider: cached.data.provider, computedAt: new Date(cached.at).toISOString(), cached: Date.now() - cached.at > 1000,
      from: { id: depot.id, name: depot.name, coordinates: depot.coordinates }, to: { id: community.id, name: community.name, region: community.region, coordinates: community.coordinates },
      routes: routesOut, hazards, assessment,
      disclaimer: 'Routes are computed by OSRM from OpenStreetMap road data with free-flow car speeds. They do not account for floods, closures, bridge condition or traffic, and are not a safety assessment. Confirm access with field teams before dispatch.',
    };
  });
}
