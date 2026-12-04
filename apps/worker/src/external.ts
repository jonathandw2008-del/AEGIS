/**
 * Authoritative external feeds (backend only; credentials come from environment variables and never reach the browser).
 *
 *   cwc-ffs        Central Water Commission flood-forecasting portal: stations currently above warning level (public)
 *   imd            India Meteorological Department district warnings and rainfall (needs a registered IMD_API_KEY)
 *   osm-overpass   OpenStreetMap roads, places and health facilities per district (public Overpass mirrors)
 *
 * Every attempt updates feed_status (state, message, coverage, timestamps). Readings are stored with their source,
 * coordinates (when the feed provides them), observation time and fetch time. A failed fetch never deletes the last
 * good data, and nothing simulated is ever written here.
 */
import type { Sql } from '@aegis/db/client';
import { SYSTEM, setContext } from '@aegis/db/client';
import { REGION_BOUNDARIES } from '@aegis/core/data/regionBoundaries';
import { REGION_NAMES } from '@aegis/core/data/regions';
import { pointInMultiPolygon } from '@aegis/core/utils/geo';
import type { Region } from '@aegis/core/types/index';

const UA = 'aegis-worker/1.0';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type FeedState = 'ok' | 'error' | 'credentials_required' | 'not_configured' | 'unavailable';
export interface FeedRecord { feed: string; provider: string; category: string; state: FeedState; message: string; records?: number; coverage?: Record<string, unknown>; success?: boolean }

/** Upserts a feed's status row. Messages must never contain credentials. */
export async function recordFeed(sql: Sql, r: FeedRecord) {
  await sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    await tx`insert into feed_status (feed, provider, category, state, message, records, coverage, last_attempt_at, last_success_at, updated_at)
      values (${r.feed}, ${r.provider}, ${r.category}, ${r.state}, ${r.message}, ${r.records ?? 0}, ${tx.json((r.coverage ?? {}) as never)}, now(), ${r.success ? new Date() : null}, now())
      on conflict (feed) do update set provider = excluded.provider, category = excluded.category, state = excluded.state, message = excluded.message,
        records = case when ${!!r.success} then excluded.records else feed_status.records end,
        coverage = case when ${!!r.success} then excluded.coverage else feed_status.coverage end,
        last_attempt_at = now(), last_success_at = coalesce(excluded.last_success_at, feed_status.last_success_at), updated_at = now()`;
  });
}

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

/** fetch with timeout and retries (exponential backoff) on network errors, 429 and 5xx. 4xx responses are returned. */
export async function fetchWithRetry(url: string, init: RequestInit = {}, { attempts = 3, timeoutMs = 25_000, label = new URL(url).host } = {}): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429 || res.status >= 500) throw new HttpError(res.status, `${label} responded ${res.status}`);
      return res;
    } catch (e) {
      last = e;
      if (i < attempts - 1) await sleep(1000 * 3 ** i);
    }
  }
  throw last instanceof Error ? last : new Error(`${label} unreachable`);
}

const errMsg = (e: unknown) => (e instanceof Error ? (e.name === 'TimeoutError' ? 'request timed out' : e.message) : String(e));

/* ------------------------------------------------------------------ CWC flood forecasting (FFS) */

export const CWC_FFS_URL = 'https://ffs.india-water.gov.in/ffm/api/station-water-level-above-warning/';
const CWC_STATUS = new Set(['WARNING', 'DANGER', 'EXTREME']);
interface CwcRow { stationCode: string; value: number; status: 'WARNING' | 'DANGER' | 'EXTREME'; trend?: string | null; [k: string]: unknown }

/**
 * Stations whose water level is above CWC's warning level, nationwide. The public endpoint returns station codes,
 * level (m), status and trend, but no names or coordinates, so a station is tied to a district only through the
 * operator-maintained CWC_STATION_REGIONS mapping ({"<stationCode>": "<district>"}). Unmapped stations are kept as
 * national readings (region NULL). An empty list is a valid, validated result: no CWC station is above warning level.
 */
export async function ingestCwc(sql: Sql, url: string, stationRegions: Record<string, Region>) {
  const base = { feed: 'cwc-ffs', provider: 'Central Water Commission — Flood Forecasting System', category: 'hydrology' };
  try {
    const res = await fetchWithRetry(url, { headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'class-name': 'StationWaterLevelAboveWarningDto' } }, { label: 'CWC FFS' });
    if (!res.ok) throw new Error(`CWC FFS responded ${res.status}`);
    const body: unknown = await res.json();
    if (!Array.isArray(body)) throw new Error('CWC FFS returned an unexpected response (not a list)');
    const rows = body.filter((r): r is CwcRow => !!r && typeof r === 'object' && typeof (r as CwcRow).stationCode === 'string'
      && Number.isFinite(Number((r as CwcRow).value)) && CWC_STATUS.has(String((r as CwcRow).status)));
    const rejected = body.length - rows.length;
    const fetchedAt = new Date().toISOString();
    const byRegion: Record<string, number> = Object.fromEntries(REGION_NAMES.map((r) => [r, 0]));
    await sql.begin(async (tx) => {
      await setContext(tx, SYSTEM);
      for (const r of rows) {
        const region = stationRegions[r.stationCode] ?? null;
        if (region) byRegion[region]++;
        await tx`insert into external_observations (source, kind, external_id, region, lat, lng, location_verified, observed_at, fetched_at, payload)
          values ('CWC-FFS', 'water_level_above_warning', ${r.stationCode}, ${region}, null, null, false, ${fetchedAt}, ${fetchedAt},
            ${tx.json({ stationCode: r.stationCode, levelM: Number(r.value), status: r.status, trend: r.trend ?? null, raw: r } as never)})
          on conflict do nothing`;
      }
    });
    const mapped = Object.keys(stationRegions).length;
    await recordFeed(sql, {
      ...base, state: 'ok', success: true, records: rows.length,
      message: `${rows.length} station(s) above warning level nationwide${rejected ? ` (${rejected} malformed rows ignored)` : ''}. ${mapped ? `${mapped} station code(s) mapped to districts.` : 'No station codes mapped to districts (set CWC_STATION_REGIONS).'}`,
      coverage: { snapshotAt: fetchedAt, nationalAboveWarning: rows.length, byRegion, mappedStations: mapped, stationCodes: rows.map((r) => r.stationCode) },
    });
    return `${rows.length} above warning (${mapped} mapped)`;
  } catch (e) {
    await recordFeed(sql, { ...base, state: 'error', message: `Fetch failed: ${errMsg(e)}. Last good snapshot retained.` });
    throw e;
  }
}

/* ------------------------------------------------------------------ IMD (api.imd.gov.in) */

export const IMD_BASE = 'https://api.imd.gov.in/api/v1';
const IMD_WARNING_CODES: Record<string, string> = {
  '1': 'No warning', '2': 'Heavy rain', '3': 'Heavy snow', '4': 'Thunderstorm & lightning, squall', '5': 'Hailstorm', '6': 'Dust storm', '7': 'Dust-raising winds',
  '8': 'Strong surface winds', '9': 'Heat wave', '10': 'Hot day', '11': 'Warm night', '12': 'Cold wave', '13': 'Cold day', '14': 'Ground frost', '15': 'Fog',
  '16': 'Very heavy rain', '17': 'Extremely heavy rain',
};
const IMD_COLOR: Record<string, string> = { '1': 'red', '2': 'orange', '3': 'yellow', '4': 'green' };
const HEAVY_RAIN = new Set(['2', '16', '17']);

/** District-name aliases as IMD may spell them; extend with IMD_DISTRICT_ALIASES={"Kamrup Metropolitan":["..."]}. */
export const IMD_DEFAULT_ALIASES: Record<Region, string[]> = {
  'Kamrup Metropolitan': ['KAMRUP METRO', 'KAMRUP METROPOLITAN', 'KAMRUP(METRO)', 'KAMRUP M'],
  Dibrugarh: ['DIBRUGARH'], Dhemaji: ['DHEMAJI'], Barpeta: ['BARPETA'],
};
const norm = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '');

function imdRegion(name: unknown, aliases: Record<Region, string[]>): Region | null {
  const n = norm(name);
  for (const [region, list] of Object.entries(aliases) as [Region, string[]][]) if (list.some((a) => norm(a) === n)) return region;
  return null;
}

/**
 * IMD district warnings (5-day codes + colour) and district rainfall for the four districts. IMD requires an onboarded
 * API key sent as a bearer token; without IMD_API_KEY nothing is fetched and the feed reports credentials_required.
 */
export async function ingestImd(sql: Sql, apiKey: string | undefined, aliases: Record<Region, string[]>) {
  const base = { feed: 'imd', provider: 'India Meteorological Department (api.imd.gov.in)', category: 'weather' };
  if (!apiKey) {
    await recordFeed(sql, { ...base, state: 'credentials_required', message: 'IMD API answers 401 "API key missing" without an onboarded key. Register at api.imd.gov.in and set IMD_API_KEY on the worker.' });
    return 'credentials required';
  }
  const get = async (path: string) => {
    const res = await fetchWithRetry(`${IMD_BASE}/${path}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` } }, { label: 'IMD' });
    if (res.status === 401 || res.status === 403) throw new HttpError(res.status, `IMD rejected the configured key (HTTP ${res.status})`);
    if (!res.ok) throw new HttpError(res.status, `IMD ${path} responded ${res.status}`);
    const j: unknown = await res.json();
    const list = Array.isArray(j) ? j : Array.isArray((j as { data?: unknown })?.data) ? (j as { data: unknown[] }).data : null;
    if (!list) throw new Error(`IMD ${path}: unexpected response shape`);
    return list as Record<string, unknown>[];
  };
  try {
    const [warnings, rainfall] = [await get('districtwarning'), await get('districtrainfall')];
    const fetchedAt = new Date().toISOString();
    const coverage: Record<string, { warning: boolean; rainfall: boolean; heavyRain: boolean }> = Object.fromEntries(REGION_NAMES.map((r) => [r, { warning: false, rainfall: false, heavyRain: false }]));
    let n = 0;
    await sql.begin(async (tx) => {
      await setContext(tx, SYSTEM);
      for (const w of warnings) {
        const region = imdRegion(w.District, aliases);
        if (!region) continue;
        const days = [1, 2, 3, 4, 5].map((d) => {
          const codes = String(w[`Day_${d}`] ?? '').split(',').map((c) => c.trim()).filter(Boolean);
          return { day: d, codes, labels: codes.map((c) => IMD_WARNING_CODES[c] ?? `Code ${c}`), color: IMD_COLOR[String(w[`Day${d}_Color`] ?? '')] ?? null, heavyRain: codes.some((c) => HEAVY_RAIN.has(c)) };
        });
        const observedAt = w.Date ? new Date(`${String(w.Date)}T${String(w.UTC ?? '00:00').padStart(5, '0')}:00Z`) : new Date(fetchedAt);
        coverage[region].warning = true;
        coverage[region].heavyRain ||= days.some((d) => d.heavyRain);
        await tx`insert into external_observations (source, kind, external_id, region, observed_at, fetched_at, payload)
          values ('IMD', 'district_warning', ${String(w.Obj_id ?? w.District)}, ${region}, ${Number.isNaN(observedAt.getTime()) ? fetchedAt : observedAt.toISOString()}, ${fetchedAt},
            ${tx.json({ district: w.District, days, raw: w } as never)})
          on conflict (source, kind, external_id, observed_at) do update set fetched_at = excluded.fetched_at, payload = excluded.payload`;
        n++;
      }
      for (const r of rainfall) {
        const region = imdRegion(r.District, aliases);
        if (!region) continue;
        coverage[region].rainfall = true;
        await tx`insert into external_observations (source, kind, external_id, region, observed_at, fetched_at, payload)
          values ('IMD', 'district_rainfall', ${String(r.OBJ_ID ?? r.District)}, ${region}, ${r.Date ? `${String(r.Date)}T00:00:00Z` : fetchedAt}, ${fetchedAt}, ${tx.json(r as never)})
          on conflict (source, kind, external_id, observed_at) do update set fetched_at = excluded.fetched_at, payload = excluded.payload`;
        n++;
      }
    });
    const missing = REGION_NAMES.filter((r) => !coverage[r].warning && !coverage[r].rainfall);
    await recordFeed(sql, { ...base, state: 'ok', success: true, records: n, coverage, message: `${n} district records stored.${missing.length ? ` No IMD rows matched: ${missing.join(', ')} (check IMD_DISTRICT_ALIASES).` : ''}` });
    return `${n} records`;
  } catch (e) {
    const auth = e instanceof HttpError && (e.status === 401 || e.status === 403);
    await recordFeed(sql, { ...base, state: auth ? 'credentials_required' : 'error', message: `${errMsg(e)}. Last good data retained.` });
    throw e;
  }
}

/* ------------------------------------------------------------------ OpenStreetMap via Overpass */

export const OVERPASS_DEFAULT = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

async function overpass(mirrors: string[], query: string): Promise<{ elements: OsmElement[]; osm3s?: { timestamp_osm_base?: string }; mirror: string }> {
  const errors: string[] = [];
  for (let round = 0; round < 2; round++) {
    for (const m of mirrors) {
      try {
        const res = await fetch(m, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(120_000) });
        const text = await res.text();
        if (res.ok && text.startsWith('{')) return { ...(JSON.parse(text) as { elements: OsmElement[] }), mirror: new URL(m).host };
        errors.push(`${new URL(m).host} ${res.status}${res.ok ? ' (non-JSON reply: rate-limited or overloaded)' : ''}`);
      } catch (e) { errors.push(`${new URL(m).host} ${errMsg(e)}`); }
      await sleep(2000);
    }
  }
  throw new Error(`all Overpass mirrors failed (${errors.join('; ')})`);
}

interface OsmElement { type: 'node' | 'way' | 'relation'; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; geometry?: { lat: number; lon: number }[]; tags?: Record<string, string> }

/** Douglas–Peucker simplification on [lng, lat] pairs. */
function simplify(pts: number[][], tol: number): number[][] {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  let idx = 0, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const dx = bx - ax, dy = by - ay;
    const d = dx || dy ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / Math.hypot(dx, dy) : Math.hypot(px - ax, py - ay);
    if (d > max) { max = d; idx = i; }
  }
  if (max <= tol) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const ROAD_TAGS = ['highway', 'ref', 'name', 'bridge', 'surface', 'lanes', 'flood_prone'];
const POI_TAGS = ['place', 'amenity', 'healthcare', 'emergency', 'name', 'population'];
const pick = (t: Record<string, string> = {}, keys: string[]) => Object.fromEntries(keys.filter((k) => t[k] !== undefined).map((k) => [k, t[k]]));

/**
 * Downloads OSM major roads (motorway–tertiary, with bridge tags), settlements and health facilities for each district,
 * keeps features inside the district's OSM boundary, and replaces that district's cached layers in one transaction.
 */
export async function ingestOsm(sql: Sql, mirrors: string[], freshH = 20) {
  const base = { feed: 'osm-overpass', provider: 'OpenStreetMap (Overpass API)', category: 'gis' };
  const coverage: Record<string, { roads: number; places: number; health: number; bridges: number }> = {};
  const failures: string[] = [];
  // Districts refreshed recently are skipped, so a retry after a partial failure only re-downloads what is missing.
  const fresh = new Set((await sql.begin(async (tx) => { await setContext(tx, SYSTEM); return tx<{ region: string }[]>`
    select region from geo_features group by region having min(fetched_at) > now() - make_interval(hours => ${freshH})`; })).map((r) => r.region));
  let osmBase: string | undefined;
  let mirrorUsed = '';
  for (const f of REGION_BOUNDARIES.features) {
    const region = f.properties.region;
    if (fresh.has(region)) continue;
    const polys = f.geometry.coordinates;
    const all = polys.flat(2);
    const bbox = [Math.min(...all.map((p) => p[1])), Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0]))].map((n) => n.toFixed(4)).join(',');
    const inside = (lat: number, lon: number) => pointInMultiPolygon([lat, lon], polys);
    try {
      const roads = await overpass(mirrors, `[out:json][timeout:90];way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"](${bbox});out geom qt;`);
      await sleep(2500);
      const pois = await overpass(mirrors, `[out:json][timeout:90];(node["place"~"^(city|town|village|suburb)$"](${bbox});nwr["amenity"~"^(hospital|clinic)$"](${bbox});nwr["healthcare"~"^(hospital|clinic|centre)$"](${bbox});nwr["emergency"="assembly_point"](${bbox}););out center tags qt;`);
      osmBase = roads.osm3s?.timestamp_osm_base ?? osmBase;
      mirrorUsed = roads.mirror;
      const fetchedAt = new Date().toISOString();
      const rows: { region: string; layer: string; osm_id: string; name: string | null; tags: unknown; geometry: unknown; source: string; fetched_at: string }[] = [];
      for (const e of roads.elements) {
        if (e.type !== 'way' || !e.geometry?.length || !e.geometry.some((p) => inside(p.lat, p.lon))) continue;
        const coords = simplify(e.geometry.map((p) => [r5(p.lon), r5(p.lat)]), 0.00012);
        rows.push({ region, layer: 'roads', osm_id: `way/${e.id}`, name: e.tags?.name ?? e.tags?.ref ?? null, tags: pick(e.tags, ROAD_TAGS), geometry: { type: 'LineString', coordinates: coords }, source: 'OpenStreetMap', fetched_at: fetchedAt });
      }
      const seen = new Set<string>();
      for (const e of pois.elements) {
        const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
        if (lat === undefined || lon === undefined || !inside(lat, lon)) continue;
        const t = e.tags ?? {};
        const layer = t.place ? 'places' : 'health';
        const key = `${layer}:${e.type}/${e.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({ region, layer, osm_id: `${e.type}/${e.id}`, name: t.name ?? null, tags: pick(t, POI_TAGS), geometry: { type: 'Point', coordinates: [r5(lon), r5(lat)] }, source: 'OpenStreetMap', fetched_at: fetchedAt });
      }
      if (!rows.some((r) => r.layer === 'roads')) throw new Error('no roads returned inside the boundary');
      await sql.begin(async (tx) => {
        await setContext(tx, SYSTEM);
        await tx`delete from geo_features where region = ${region}`;
        for (let i = 0; i < rows.length; i += 400) {
          const chunk = rows.slice(i, i + 400).map((r) => ({ ...r, tags: tx.json(r.tags as never), geometry: tx.json(r.geometry as never) }));
          await tx`insert into geo_features ${tx(chunk, 'region', 'layer', 'osm_id', 'name', 'tags', 'geometry', 'source', 'fetched_at')}`;
        }
      });
      coverage[region] = {
        roads: rows.filter((r) => r.layer === 'roads').length, places: rows.filter((r) => r.layer === 'places').length, health: rows.filter((r) => r.layer === 'health').length,
        bridges: rows.filter((r) => r.layer === 'roads' && (r.tags as Record<string, string>).bridge === 'yes').length,
      };
    } catch (e) {
      failures.push(`${region}: ${errMsg(e)}`);
    }
    await sleep(2500);
  }
  const refreshed = Object.keys(coverage).length;
  // Coverage reflects what is stored, across runs.
  const stored = await sql.begin(async (tx) => { await setContext(tx, SYSTEM); return tx<{ region: string; layer: string; n: number; bridges: number; at: Date }[]>`
    select region, layer, count(*)::int as n, count(*) filter (where tags->>'bridge' = 'yes')::int as bridges, min(fetched_at) as at from geo_features group by region, layer`; });
  const cov: Record<string, { roads: number; places: number; health: number; bridges: number; fetchedAt: string | null }> = {};
  for (const f of REGION_BOUNDARIES.features) cov[f.properties.region] = { roads: 0, places: 0, health: 0, bridges: 0, fetchedAt: null };
  for (const r of stored) { const c = cov[r.region]; if (!c) continue; (c as Record<string, unknown>)[r.layer] = r.n; if (r.layer === 'roads') { c.bridges = r.bridges; c.fetchedAt = r.at.toISOString(); } }
  if (!osmBase) {
    const [prev] = await sql.begin(async (tx) => { await setContext(tx, SYSTEM); return tx<{ base: string | null; mirror: string | null }[]>`select coverage->>'osmBaseTimestamp' as base, coverage->>'mirror' as mirror from feed_status where feed = 'osm-overpass'`; });
    osmBase = prev?.base ?? undefined;
    mirrorUsed ||= prev?.mirror ?? '';
  }
  const have = Object.values(cov).filter((c) => c.roads > 0).length;
  const records = Object.values(cov).reduce((n, c) => n + c.roads + c.places + c.health, 0);
  const missing = Object.entries(cov).filter(([, c]) => !c.roads).map(([r]) => r);
  if (!refreshed && failures.length) {
    await recordFeed(sql, { ...base, state: 'error', message: `No district refreshed this run: ${failures.join(' · ')}. ${have ? `Cached features retained for ${have} district(s).` : 'No cached features yet.'}` });
    throw new Error(failures.join('; '));
  }
  await recordFeed(sql, {
    ...base, state: missing.length ? 'error' : 'ok', success: have > 0, records,
    coverage: { ...cov, osmBaseTimestamp: osmBase ?? null, mirror: mirrorUsed || null },
    message: `${have}/${REGION_BOUNDARIES.features.length} districts have OSM roads, places and health facilities${osmBase ? ` (OSM data as of ${osmBase})` : ''}.${missing.length ? ` Missing: ${missing.join(', ')} — will retry.${failures.length ? ` Last error: ${failures.join(' · ')}` : ''}` : ''}`,
  });
  if (failures.length) throw new Error(`partial OSM refresh, retrying: ${failures.join('; ')}`); // BullMQ retries with backoff; fresh districts are skipped
  return `${records} features stored, ${refreshed} district(s) refreshed`;
}

/** Whether cached OSM features are missing or older than maxAgeH. */
export async function osmStale(sql: Sql, maxAgeH = 24) {
  const [r] = await sql.begin(async (tx) => { await setContext(tx, SYSTEM); return tx<{ n: number; oldest: Date | null }[]>`select count(distinct region)::int as n, min(fetched_at) as oldest from geo_features`; });
  return !r || r.n < REGION_BOUNDARIES.features.length || !r.oldest || Date.now() - r.oldest.getTime() > maxAgeH * 3_600_000;
}
