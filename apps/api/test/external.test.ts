/**
 * Real-world data endpoints: feed sources, CWC/IMD reads, OSM features (row-level security), OSRM routing with hazards,
 * GPS telemetry and GPS-tagged field reports. External services are replaced by a fake route provider — no network.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { connect, type Sql } from '@aegis/db/client';
import { seedDatabase } from '@aegis/db/seed';
import { buildApp } from '../src/app';
import type { Config } from '../src/config';
import type { RouteProvider } from '../src/routes/external';

let app: FastifyInstance;
let noRouting: FastifyInstance;
let sql: Sql;
const providerCalls: string[] = [];

const config = (databaseUrl: string): Config => ({
  mode: 'demo', port: 0, host: '127.0.0.1', corsOrigins: [], databaseUrl, redisUrl: null, oidc: null, devTokens: true, keycloakAdmin: null, s3: null,
  accountSwitch: { enabled: false, clientId: 'aegis-cli' }, routing: { osrmUrl: 'http://osrm.test', isPublicDemo: false },
});
// Straight two-segment line from depot to community, plus one alternative.
const fakeRoutes: RouteProvider = async (from, to) => {
  providerCalls.push(`${from}>${to}`);
  const mid: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  return { provider: 'osrm.test', routes: [
    { distanceKm: 28, durationMin: 20, geometry: [from, mid, to], summary: 'NH 15' },
    { distanceKm: 35, durationMin: 31, geometry: [from, [mid[0] + 0.05, mid[1]], to], summary: 'Alt road' },
  ] };
};

type Res = { status: number; body: any };
const call = async (op: string, method: 'GET' | 'POST', url: string, payload?: unknown, a = app): Promise<Res> => {
  const r = await a.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer dev:${op}` } });
  return { status: r.statusCode, body: r.body ? r.json() : null };
};
const asSystem = <T>(fn: (tx: any) => Promise<T>) => sql.begin(async (tx) => { await tx`select set_config('app.role', 'system', true)`; return fn(tx); });

beforeAll(async () => {
  const url = inject('testDatabaseUrl');
  sql = connect(url, { max: 8 });
  await seedDatabase(sql, { reset: true });
  ({ app } = await buildApp(config(url), { sql, storage: null, routeProvider: fakeRoutes }));
  ({ app: noRouting } = await buildApp(config(url), { sql, storage: null, routeProvider: null }));
  await Promise.all([app.ready(), noRouting.ready()]);
  await asSystem(async (tx) => {
    await tx`delete from geo_features`;
    await tx`delete from external_observations`;
    await tx`delete from feed_status`;
  });
});
afterAll(async () => { await app?.close(); await noRouting?.close(); await sql?.end({ timeout: 2 }); });

describe('feed sources', () => {
  it('lists unavailable sources with their verified reason and never marks them connected', async () => {
    const { status, body } = await call('op-dhemaji', 'GET', '/feeds/sources');
    expect(status).toBe(200);
    const by = Object.fromEntries(body.sources.map((s: any) => [s.feed, s]));
    for (const f of ['bhuvan', 'cwc-station-metadata', 'nwdp']) expect(by[f].state).toBe('unavailable');
    expect(by['osm-boundaries'].state).toBe('ok');
    expect(by.osrm).toBeTruthy();
    expect(JSON.stringify(body)).not.toMatch(/api[_-]?key=|bearer\s+[a-z0-9]/i);
  });

  it('CWC: reports an empty-but-valid snapshot honestly and scopes district rows', async () => {
    expect((await call('op-dhemaji', 'GET', '/hydro/cwc')).body).toMatchObject({ available: false, state: 'not_configured' });
    const at = new Date().toISOString();
    await asSystem(async (tx) => {
      await tx`insert into feed_status (feed, provider, category, state, message, records, coverage, last_attempt_at, last_success_at)
        values ('cwc-ffs', 'CWC', 'hydrology', 'ok', 'test', 3, ${tx.json({ snapshotAt: at, nationalAboveWarning: 3, byRegion: { Dhemaji: 1, Barpeta: 1 }, mappedStations: 2 })}, now(), now())`;
      for (const [code, region] of [['ST-DHM', 'Dhemaji'], ['ST-BPT', 'Barpeta'], ['ST-XYZ', null]] as const) {
        await tx`insert into external_observations (source, kind, external_id, region, observed_at, fetched_at, payload)
          values ('CWC-FFS', 'water_level_above_warning', ${code}, ${region}, ${at}, ${at}, ${tx.json({ stationCode: code, levelM: 101.2, status: 'DANGER', trend: 'Rising' })})`;
      }
    });
    const dhm = (await call('op-dhemaji', 'GET', '/hydro/cwc')).body;
    expect(dhm.available).toBe(true);
    expect(dhm.nationalAboveWarning).toBe(3);
    expect(dhm.stations.map((s: any) => s.station_code).sort()).toEqual(['ST-DHM', 'ST-XYZ']); // own district + unmapped national row
    const admin = (await call('op-admin', 'GET', '/hydro/cwc')).body;
    expect(admin.stations).toHaveLength(3);
  });

  it('IMD: reports credentials_required until a key is configured', async () => {
    await asSystem((tx) => tx`insert into feed_status (feed, provider, category, state, message) values ('imd', 'IMD', 'weather', 'credentials_required', 'IMD API answers 401')`);
    const { body } = await call('op-kamrup', 'GET', '/weather/imd');
    expect(body.state).toBe('credentials_required');
    expect(body.records).toEqual([]);
  });
});

describe('OSM features', () => {
  it('serves cached OSM features as GeoJSON, scoped to the operator districts', async () => {
    const now = new Date().toISOString();
    await asSystem(async (tx) => {
      for (const [region, id] of [['Dhemaji', 'way/1'], ['Barpeta', 'way/2']]) {
        await tx`insert into geo_features (region, layer, osm_id, name, tags, geometry, source, fetched_at)
          values (${region}, 'roads', ${id}, 'NH 15', ${tx.json({ highway: 'trunk', bridge: 'yes' })}, ${tx.json({ type: 'LineString', coordinates: [[94.4, 27.45], [94.5, 27.46]] })}, 'OpenStreetMap', ${now})`;
      }
    });
    const dhm = (await call('op-dhemaji', 'GET', '/geo/features?layers=roads')).body;
    expect(dhm.type).toBe('FeatureCollection');
    expect(dhm.features.map((f: any) => f.properties.region)).toEqual(['Dhemaji']);
    expect(dhm.features[0].properties.bridge).toBe('yes');
    expect((await call('op-admin', 'GET', '/geo/features?layers=roads')).body.features).toHaveLength(2);
    expect((await call('op-admin', 'GET', '/geo/features?layers=secret')).status).toBe(400);
  });
});

describe('road routing', () => {
  it('requires a community inside the operator districts', async () => {
    expect((await call('op-dhemaji', 'GET', '/routing/route')).status).toBe(400);
    expect((await call('op-dhemaji', 'GET', '/routing/route?communityId=c-howly')).status).toBe(404); // Barpeta community
    expect((await call('op-dhemaji', 'GET', '/routing/route?communityId=c-gogamukh&depotId=dp-barpeta')).status).toBe(403);
  });

  it('returns 503 when no routing server is configured', async () => {
    const r = await call('op-dhemaji', 'GET', '/routing/route?communityId=c-gogamukh', undefined, noRouting);
    expect(r.status).toBe(503);
  });

  it('returns real routes plus reported hazards and never claims a route is safe', async () => {
    const clean = (await call('op-dhemaji', 'GET', '/routing/route?communityId=c-silapathar')).body;
    expect(clean.routes).toHaveLength(2);
    expect(clean.routes[0]).toMatchObject({ distanceKm: 28, durationMin: 20 });
    expect(['no_reported_hazards', 'hazards_reported', 'blocking_hazards_reported']).toContain(clean.assessment);
    expect(clean.disclaimer).toMatch(/not a safety assessment/);
    expect(JSON.stringify(clean)).not.toMatch(/"safe"/);

    // Operator closes the primary road; a GPS-tagged flood report lands next to the route.
    const ov = await call('op-dhemaji', 'POST', '/commands/road.override', { input: { roadId: 'rd-gogamukh-primary', roadName: 'District road via Jiadhal bridge', status: 'closed', note: 'Bridge approach washed out' } });
    expect(ov.status, JSON.stringify(ov.body)).toBe(200);
    const rep = await call('op-dhemaji', 'POST', '/reports', {
      communityId: 'c-gogamukh', category: 'flood', title: 'Water over the road near Gogamukh', description: 'Knee-deep water', resource: null, source: 'Field Officer',
      confidence: 70, priority: 'high', evidence: [], location: { lat: 27.4556, lng: 94.4395, accuracyM: 12, capturedAt: new Date().toISOString(), source: 'device_gps' },
    });
    expect(rep.status, JSON.stringify(rep.body)).toBe(200);
    const plan = (await call('op-dhemaji', 'GET', '/routing/route?communityId=c-gogamukh')).body;
    expect(plan.assessment).toBe('blocking_hazards_reported');
    const kinds = plan.hazards.map((h: any) => h.kind);
    expect(kinds).toContain('road_override');
    const fr = plan.hazards.find((h: any) => h.kind === 'field_report');
    expect(fr.verified).toBe(false);
    expect(fr.label).toMatch(/unverified/);
    expect(typeof fr.nearRouteKm).toBe('number');
    // CWC station mapped to Dhemaji (inserted above) is included.
    expect(kinds).toContain('river_level');
  });

  it('caches routes per depot/destination', async () => {
    const before = providerCalls.length;
    await call('op-dhemaji', 'GET', '/routing/route?communityId=c-silapathar');
    expect(providerCalls.length).toBe(before);
  });
});

describe('GPS', () => {
  it('rejects malformed report positions', async () => {
    const bad = await call('op-dhemaji', 'POST', '/reports', {
      communityId: 'c-gogamukh', category: 'flood', title: 'x', description: '', resource: null, source: 'Field Officer', confidence: 50, priority: 'low', evidence: [],
      location: { lat: 127, lng: 94.4, capturedAt: new Date().toISOString(), source: 'device_gps' },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toMatch(/location/);
    const future = await call('op-dhemaji', 'POST', '/reports', {
      communityId: 'c-gogamukh', category: 'flood', title: 'x', description: '', resource: null, source: 'Field Officer', confidence: 50, priority: 'low', evidence: [],
      location: { lat: 27.4, lng: 94.4, capturedAt: new Date(Date.now() + 3_600_000).toISOString(), source: 'device_gps' },
    });
    expect(future.status).toBe(422);
  });

  it('vehicle telemetry stores the real fix; older readings never move the vehicle back', async () => {
    const tok = await call('op-admin', 'POST', '/admin/device-tokens', { vehicleId: 'v-01' });
    expect(tok.status).toBe(200);
    const ping = (body: unknown) => app.inject({ method: 'POST', url: '/telemetry', payload: body as never, headers: { authorization: `Device ${tok.body.token}` } });
    const t1 = new Date(Date.now() - 60_000).toISOString();
    expect((await ping({ lat: 27.47, lng: 94.56, speedKph: 30, recordedAt: t1 })).statusCode).toBe(202);
    expect((await ping({ lat: 27.0, lng: 94.0, recordedAt: new Date(Date.now() - 3_600_000).toISOString() })).statusCode).toBe(202);
    expect((await ping({ lat: 27.47, lng: 94.56, recordedAt: new Date(Date.now() + 3_600_000).toISOString() })).statusCode).toBe(400);
    const pull = (await call('op-admin', 'GET', '/sync/pull?since=0')).body;
    const vs = pull.changes.find((c: any) => c.collection === 'vehicleState' && c.id === 'v-01').data;
    expect(vs.gps).toMatchObject({ lat: 27.47, lng: 94.56, recordedAt: t1, speedKph: 30 });
  });
});
