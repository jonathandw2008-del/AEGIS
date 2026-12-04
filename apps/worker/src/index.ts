/**
 * AEGIS worker: BullMQ processors and schedules.
 *   recompute-model   debounced after model-input commands + every 10 min   → model_runs, forecasts, alerts
 *   ingest-weather    every 30 min (when a real adapter is configured)      → weather_observations + world
 *   ingest-gauges     every 15 min (when a real adapter is configured)      → gauge_readings + world
 *   ingest-cwc        every 15 min (CWC FFS stations above warning level)   → external_observations + feed_status
 *   ingest-imd        every 30 min (only with IMD_API_KEY)                  → external_observations + feed_status
 *   ingest-osm        daily (OSM roads/places/health via Overpass)          → geo_features + feed_status
 *   auto-delay        every minute                                          → delays deliveries on closed roads
 *   delivery-sim      demo mode, optional interval                          → advances simulated deliveries
 *   snapshot-analytics every 6 h                                            → analytics_daily
 *   ensure-partitions daily                                                 → telemetry partitions
 */
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { connect, setContext, SYSTEM } from '@aegis/db/client';
import { loadWorld, persistDiff } from '@aegis/db/worldStore';
import { WRITE_LOCK, autoDelayOnClosures, recomputeModel, simTick, snapshotAnalytics } from '@aegis/db/ops';
import { httpJsonGauges, openMeteo, simulatedGauges, simulatedWeather } from './feeds';
import { CWC_FFS_URL, IMD_DEFAULT_ALIASES, OVERPASS_DEFAULT, ingestCwc, ingestImd, ingestOsm, osmStale, recordFeed } from './external';
import type { Region } from '@aegis/core/types/index';

const env = process.env;
if (!env.DATABASE_URL || !env.REDIS_URL) throw new Error('DATABASE_URL and REDIS_URL are required');
const mode = env.AEGIS_MODE === 'production' ? 'production' : 'demo';
const sql = connect(env.DATABASE_URL, { max: 4 });
const url = new URL(env.REDIS_URL);
const connection = { host: url.hostname, port: Number(url.port || 6379), password: url.password || undefined, maxRetriesPerRequest: null };
const pub = new Redis(env.REDIS_URL);
const QUEUE = 'aegis';
const log = (msg: string) => console.log(`${new Date().toISOString()} [worker] ${msg}`);

const weather = env.WEATHER_ADAPTER === 'open-meteo' ? openMeteo : simulatedWeather;
const gauges = env.GAUGE_ADAPTER === 'http-json' && env.GAUGE_FEED_URL ? httpJsonGauges(env.GAUGE_FEED_URL) : simulatedGauges;
const simInterval = Number(env.DELIVERY_SIM_INTERVAL_S ?? 0);
const autoDelay = env.AUTO_DELAY_ON_CLOSURE !== 'false';
const json = <T>(name: string, fallback: T): T => { try { return env[name] ? (JSON.parse(env[name]!) as T) : fallback; } catch { log(`${name} is not valid JSON — ignored`); return fallback; } };
const cwcEnabled = env.CWC_FEED !== 'disabled';
const cwcUrl = env.CWC_FFS_URL || CWC_FFS_URL;
const cwcStations = json<Record<string, Region>>('CWC_STATION_REGIONS', {});
const imdKey = env.IMD_API_KEY || undefined;
const imdAliases = { ...IMD_DEFAULT_ALIASES, ...json<Partial<Record<Region, string[]>>>('IMD_DISTRICT_ALIASES', {}) } as Record<Region, string[]>;
const osmEnabled = env.OSM_FEED !== 'disabled';
const overpassMirrors = env.OVERPASS_URLS ? env.OVERPASS_URLS.split(',').map((s) => s.trim()).filter(Boolean) : OVERPASS_DEFAULT;
const RETRY = { attempts: 3, backoff: { type: 'exponential' as const, delay: 60_000 } };

const publish = (regions: string[] | null, event: Record<string, unknown>, audience: 'all' | 'admins' = 'all') =>
  pub.publish('aegis:events', JSON.stringify({ regions, audience, event }));

async function ingestWeather() {
  const communities = await sql.begin(async (tx) => { await setContext(tx, SYSTEM); return (await loadWorld(tx)).communities; });
  const feed = { feed: 'open-meteo', provider: 'Open-Meteo forecast API (numerical weather model)', category: 'weather' };
  let obs: Awaited<ReturnType<typeof weather.fetch>>;
  try { obs = await weather.fetch(communities); } catch (e) {
    await recordFeed(sql, { ...feed, state: 'error', message: `Fetch failed: ${e instanceof Error ? e.message : String(e)}. Last forecast retained (shown as STALE once old).` });
    throw e;
  }
  if (!Object.keys(obs).length) return 'no external weather feed';
  const byRegion: Record<string, number> = {};
  for (const c of communities) if (obs[c.id]) byRegion[c.region] = (byRegion[c.region] ?? 0) + 1;
  await recordFeed(sql, { ...feed, state: 'ok', success: true, records: Object.keys(obs).length, coverage: { communities: byRegion, forecastDays: 15 }, message: `Forecasts for ${Object.keys(obs).length} localities (model forecast, not IMD observations).` });
  await sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    for (const c of communities) {
      const o = obs[c.id];
      if (!o) continue;
      const rows = o.days.map((d, i) => ({
        community_id: c.id, region: c.region, observed_for: new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10), source: o.provider, fetched_at: o.fetchedAt, data: tx.json(d as never),
      }));
      await tx`insert into weather_observations ${tx(rows, 'community_id', 'region', 'observed_for', 'source', 'fetched_at', 'data')}
        on conflict (community_id, observed_for, source) do update set fetched_at = excluded.fetched_at, data = excluded.data`;
    }
    await tx`select pg_advisory_xact_lock(${WRITE_LOCK})`;
    const before = await loadWorld(tx);
    await persistDiff(tx, before, { ...before, observedWeather: { ...before.observedWeather, ...obs } }, { actor: `Feed: ${weather.name}`, actorId: null, deviceId: 'feed' });
  });
  await publish(null, { type: 'world.changed', actorId: null });
  await queue.add('recompute-model', { trigger: 'weather' }, { deduplication: { id: 'recompute-model', ttl: 3000 }, delay: 1000, removeOnComplete: 100 });
  return `${Object.keys(obs).length} communities from ${weather.name}`;
}

async function ingestGauges() {
  const obs = await gauges.fetch();
  if (!Object.keys(obs).length) return 'no external gauge feed';
  await sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    const rows = Object.entries(obs).map(([gaugeId, o]) => ({ gauge_id: gaugeId, recorded_at: o.recordedAt, level_m: o.levelM, source: o.provider }));
    await tx`insert into gauge_readings ${tx(rows, 'gauge_id', 'recorded_at', 'level_m', 'source')} on conflict do nothing`;
    await tx`select pg_advisory_xact_lock(${WRITE_LOCK})`;
    const before = await loadWorld(tx);
    const next = Object.fromEntries(Object.entries(obs).map(([k, { recordedAt: _r, ...o }]) => [k, o]));
    await persistDiff(tx, before, { ...before, observedGauges: { ...before.observedGauges, ...next } }, { actor: `Feed: ${gauges.name}`, actorId: null, deviceId: 'feed' });
  });
  await publish(null, { type: 'world.changed', actorId: null });
  return `${Object.keys(obs).length} gauges from ${gauges.name}`;
}

async function handle(job: Job): Promise<string> {
  switch (job.name) {
    case 'recompute-model': {
      const r = await recomputeModel(sql, String(job.data?.trigger ?? 'schedule'), !!job.data?.force);
      if (r.skipped) return 'inputs unchanged';
      await publish(null, { type: 'model.updated' });
      for (const a of r.newAlerts.filter((x) => x.severity === 'critical')) {
        await publish(null, { type: 'activity', actorId: null, event: { kind: 'alert', title: `New critical alert: ${a.title}`, detail: a.recommendedAction, link: a.link, tone: 'critical' } });
      }
      return `run ${r.runId}: ${JSON.stringify(r.summary)}; ${r.newAlerts.length} new / ${r.clearedAlerts} cleared alerts`;
    }
    case 'ingest-weather': return ingestWeather();
    case 'ingest-gauges': return ingestGauges();
    case 'auto-delay': {
      if (!autoDelay) return 'disabled';
      const ids = await autoDelayOnClosures(sql);
      if (ids.length) {
        await publish(null, { type: 'world.changed', actorId: null });
        await publish(null, { type: 'activity', actorId: null, event: { kind: 'delivery', title: `${ids.length} deliver${ids.length > 1 ? 'ies' : 'y'} held at closed roads`, detail: `${ids.join(', ')} marked delayed until rerouted`, link: '/dashboard/routes', tone: 'warning' } });
        await queue.add('recompute-model', { trigger: 'auto-delay' }, { deduplication: { id: 'recompute-model', ttl: 3000 }, delay: 1000, removeOnComplete: 100 });
      }
      return `${ids.length} delayed`;
    }
    case 'delivery-sim': {
      const r = await simTick(sql, 0.35, 'Delivery simulation');
      if (r.moved) await publish(null, { type: 'world.changed', actorId: null });
      return `${r.moved} moved`;
    }
    case 'snapshot-analytics': return `${await snapshotAnalytics(sql)} regions`;
    case 'ensure-partitions': {
      const now = new Date();
      for (const m of [0, 1]) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m, 1)).toISOString().slice(0, 10);
        await sql`select aegis_ensure_telemetry_partition(${d}::date)`;
      }
      return 'ok';
    }
    default: return `unknown job ${job.name}`;
  }
}

const queue = new Queue(QUEUE, { connection });
// External feeds run on their own queue so slow downloads (OSM) never hold up model recomputes.
const feedQueue = new Queue(`${QUEUE}-feeds`, { connection });
async function handleFeed(job: Job): Promise<string> {
  switch (job.name) {
    case 'ingest-cwc': return ingestCwc(sql, cwcUrl, cwcStations);
    case 'ingest-imd': return ingestImd(sql, imdKey, imdAliases);
    case 'ingest-osm': return ingestOsm(sql, overpassMirrors);
    default: return `unknown job ${job.name}`;
  }
}
const every = (id: string, ms: number, name: string, data: Record<string, unknown> = {}) => queue.upsertJobScheduler(id, { every: ms }, { name, data, opts: { removeOnComplete: 50, removeOnFail: 50 } });
await every('model-safety', 10 * 60_000, 'recompute-model', { trigger: 'schedule' });
await every('auto-delay', 60_000, 'auto-delay');
await every('analytics', 6 * 3_600_000, 'snapshot-analytics');
await every('partitions', 24 * 3_600_000, 'ensure-partitions');
if (weather !== simulatedWeather) await every('weather', 30 * 60_000, 'ingest-weather'); else await queue.removeJobScheduler('weather');
if (gauges !== simulatedGauges) await every('gauges', 15 * 60_000, 'ingest-gauges'); else await queue.removeJobScheduler('gauges');
if (cwcEnabled) await feedQueue.upsertJobScheduler('cwc', { every: 15 * 60_000 }, { name: 'ingest-cwc', data: {}, opts: { ...RETRY, removeOnComplete: 50, removeOnFail: 50 } }); else await feedQueue.removeJobScheduler('cwc');
if (imdKey) await feedQueue.upsertJobScheduler('imd', { every: 30 * 60_000 }, { name: 'ingest-imd', data: {}, opts: { ...RETRY, removeOnComplete: 50, removeOnFail: 50 } }); else await feedQueue.removeJobScheduler('imd');
if (osmEnabled) await feedQueue.upsertJobScheduler('osm', { every: 24 * 3_600_000 }, { name: 'ingest-osm', data: {}, opts: { ...RETRY, removeOnComplete: 10, removeOnFail: 10 } }); else await feedQueue.removeJobScheduler('osm');
if (mode === 'demo' && simInterval > 0) await every('delivery-sim', simInterval * 1000, 'delivery-sim'); else await queue.removeJobScheduler('delivery-sim');

const worker = new Worker(QUEUE, handle, { connection, concurrency: 1 });
worker.on('completed', (job, res) => log(`${job.name} ✓ ${res}`));
worker.on('failed', (job, err) => log(`${job?.name} ✗ ${err.message}`));
const feedWorker = new Worker(`${QUEUE}-feeds`, handleFeed, { connection, concurrency: 1 });
feedWorker.on('completed', (job, res) => log(`${job.name} ✓ ${res}`));
feedWorker.on('failed', (job, err) => log(`${job?.name} ✗ ${err.message}${job && job.attemptsMade < (job.opts.attempts ?? 1) ? ' (will retry)' : ''}`));

// Fresh snapshot on start.
await queue.add('recompute-model', { trigger: 'startup', force: true }, { removeOnComplete: 100 });
await queue.add('snapshot-analytics', {}, { removeOnComplete: 10 });
// Fetch feeds on every start (an existing scheduler waits a full interval after a restart). Ingest is an idempotent upsert.
if (weather !== simulatedWeather) await queue.add('ingest-weather', {}, { removeOnComplete: 10 });
if (gauges !== simulatedGauges) await queue.add('ingest-gauges', {}, { removeOnComplete: 10 });
else await recordFeed(sql, { feed: 'river-gauges', provider: 'River gauge feed (GAUGE_ADAPTER)', category: 'hydrology', state: 'not_configured', message: process.env.AEGIS_SIMULATED_FEEDS === 'true' ? 'No authoritative gauge feed configured: AEGIS_SIMULATED_FEEDS=true, so gauge levels are SIMULATED model values, not CWC stations.' : 'No authoritative gauge feed configured: river levels are UNAVAILABLE in server mode (nothing is simulated). Browser demo mode shows simulated levels.' });
if (weather === simulatedWeather) await recordFeed(sql, { feed: 'open-meteo', provider: 'Open-Meteo forecast API (numerical weather model)', category: 'weather', state: 'not_configured', message: process.env.AEGIS_SIMULATED_FEEDS === 'true' ? 'WEATHER_ADAPTER is simulated and AEGIS_SIMULATED_FEEDS=true: weather shown is SIMULATED.' : 'No weather feed configured (set WEATHER_ADAPTER=open-meteo): weather is UNAVAILABLE in server mode.' });
if (cwcEnabled) await feedQueue.add('ingest-cwc', {}, { ...RETRY, removeOnComplete: 10 });
await feedQueue.add('ingest-imd', {}, { removeOnComplete: 10 }); // without a key this only records credentials_required
if (osmEnabled && await osmStale(sql)) await feedQueue.add('ingest-osm', {}, { ...RETRY, removeOnComplete: 10 });
log(`started (${mode} mode; weather=${weather.name}, gauges=${gauges.name}, cwc=${cwcEnabled ? 'on' : 'off'}, imd=${imdKey ? 'key set' : 'no key'}, osm=${osmEnabled ? 'on' : 'off'}, auto-delay=${autoDelay}, delivery-sim=${simInterval > 0 ? `${simInterval}s` : 'manual'})`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { void Promise.all([worker.close(), queue.close(), feedWorker.close(), feedQueue.close()]).then(() => { pub.disconnect(); return sql.end(); }).then(() => process.exit(0)); });
}
