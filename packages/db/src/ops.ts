/**
 * Server-side operations shared by the API and the worker. All run as the trusted system context under the
 * global write lock, using the same @aegis/core model and engine as the browser.
 */
import { createHash, randomUUID } from 'node:crypto';
import { runModel, runCore } from '@aegis/core/services/modelService';

/** Server model runs never synthesise missing feeds unless explicitly enabled for a demo (AEGIS_SIMULATED_FEEDS=true). */
const simulation = process.env.AEGIS_SIMULATED_FEEDS === 'true';
import { applyCommand, tickDeliveriesWorld } from '@aegis/core/engine/engine';
import type { World } from '@aegis/core/engine/world';
import type { EmergencyAlert } from '@aegis/core/types/index';
import { SYSTEM, setContext, type Sql } from './client';
import { appendAudit, bumpSyncKeys, currentSeq, loadWorld, persistDiff, syncKeyRegion } from './worldStore';

export const WRITE_LOCK = 42;
export const HORIZONS = [3, 7, 14] as const;

const modelInputsHash = (w: World) => {
  const { seq: _s, operators: _o, ...rest } = w;
  void _s; void _o;
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex');
};

export interface RecomputeResult {
  skipped: boolean;
  runId?: number;
  newAlerts: EmergencyAlert[];
  clearedAlerts: number;
  summary?: Record<string, number>;
}

/** Run the shared model over the authoritative world and store the snapshot, forecasts and alert history. */
export async function recomputeModel(sql: Sql, trigger: string, force = false): Promise<RecomputeResult> {
  return sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    const world = await loadWorld(tx);
    const hash = modelInputsHash(world);
    const [last] = await tx<{ inputs_hash: string }[]>`select inputs_hash from model_runs order by id desc limit 1`;
    if (!force && last?.inputs_hash === hash) return { skipped: true, newAlerts: [], clearedAlerts: 0 };

    const started = new Date().toISOString();
    const m = runModel({ ...world, offline: false, lastSyncAt: started, simulation });
    const regionOf = new Map(world.communities.map((c) => [c.id, c.region]));
    const unmet14 = m.forecasts.reduce((s, f) => s + Math.max(0, f.dailyDemand * 14 - f.stock - (f.incomingArrivalDays <= 14 ? f.incoming : 0)), 0);
    const summary = {
      communities: m.assessments.length,
      critical: m.assessments.filter((a) => a.risk === 'critical').length,
      warning: m.assessments.filter((a) => a.risk === 'warning').length,
      alerts: m.alerts.length,
      recommendations: m.recommendations.length,
      unmet14: Math.round(unmet14),
    };
    const seq = await currentSeq(tx);
    const [run] = await tx<{ id: string }[]>`
      insert into model_runs (trigger, inputs_hash, world_seq, started_at, finished_at, summary)
      values (${trigger}, ${hash}, ${seq}, ${started}, ${new Date().toISOString()}, ${tx.json(summary)}) returning id`;
    const runId = Number(run.id);

    const aRows = m.assessments.map((a) => ({
      run_id: runId, community_id: a.community.id, region: a.community.region, risk: a.risk, score: a.riskScore,
      factors: tx.json({ vulnerability: a.vulnerability, baselineRiskScore: a.baselineRiskScore, environment: a.environment, criticalResources: a.criticalResources, effectiveLeadTime: a.effectiveLeadTime, isolated: a.isolated } as never),
    }));
    if (aRows.length) await tx`insert into assessments ${tx(aRows, 'run_id', 'community_id', 'region', 'risk', 'score', 'factors')}`;
    const fRows = m.forecasts.flatMap((f) => HORIZONS.map((h) => ({
      run_id: runId, community_id: f.communityId, region: regionOf.get(f.communityId) ?? '', resource: f.resource, horizon: h,
      shortage: Math.max(0, Math.round(f.dailyDemand * h - f.stock - (f.incomingArrivalDays <= h ? f.incoming : 0))),
      days_remaining: Number.isFinite(f.daysRemaining) ? f.daysRemaining : 9999, risk: f.risk, risk_score: f.riskScore,
    })));
    for (let i = 0; i < fRows.length; i += 500) {
      const chunk = fRows.slice(i, i + 500);
      await tx`insert into forecasts ${tx(chunk, 'run_id', 'community_id', 'region', 'resource', 'horizon', 'shortage', 'days_remaining', 'risk', 'risk_score')}`;
    }

    // Alert history: upsert active alerts, clear those the model no longer raises.
    const existing = new Set((await tx<{ id: string }[]>`select id from alerts where cleared_at is null`).map((r) => r.id));
    const newAlerts = m.alerts.filter((a) => !existing.has(a.id));
    for (const a of m.alerts) {
      const region = regionOf.get(a.communityIds[0] ?? '') ?? null;
      await tx`insert into alerts (id, kind, severity, title, region, community_ids, data, first_raised_at, last_seen_at)
        values (${a.id}, ${a.kind}, ${a.severity}, ${a.title}, ${region}, ${a.communityIds}, ${tx.json(a as never)}, now(), now())
        on conflict (id) do update set severity = excluded.severity, title = excluded.title, data = excluded.data, last_seen_at = now(), cleared_at = null,
          first_raised_at = case when alerts.cleared_at is null then alerts.first_raised_at else now() end`;
    }
    const active = m.alerts.map((a) => a.id);
    const cleared = active.length
      ? await tx`update alerts set cleared_at = now() where cleared_at is null and id not in ${tx(active)} returning id`
      : await tx`update alerts set cleared_at = now() where cleared_at is null returning id`;
    await tx`delete from model_runs where id < ${runId - 200}`;
    return { skipped: false, runId, newAlerts, clearedAlerts: cleared.length, summary };
  }) as Promise<RecomputeResult>;
}

/** Deliveries currently routed over a road the model says is closed. */
export function blockedDeliveries(world: World) {
  const env = runCore({ ...world, offline: false, lastSyncAt: new Date().toISOString(), simulation }).env;
  return world.deliveries.filter((d) => d.status === 'in_transit' && d.routeId && env.roadsById.get(d.routeId)?.status === 'closed').map((d) => d.id);
}

/** Advance in-transit deliveries (demo telemetry); blocked routes do not move. */
export async function simTick(sql: Sql, step: number, actor: string): Promise<{ moved: number }> {
  return sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    await tx`select pg_advisory_xact_lock(${WRITE_LOCK})`;
    const before = await loadWorld(tx);
    const after = tickDeliveriesWorld(before, step, new Date().toISOString(), blockedDeliveries(before));
    const moved = after.deliveries.filter((d, i) => d.progress !== before.deliveries[i]?.progress).length;
    await persistDiff(tx, before, after, { actor, actorId: null, deviceId: 'server-sim' });
    return { moved };
  }) as Promise<{ moved: number }>;
}

/** Automation: mark in-transit deliveries on closed roads as delayed (audited as "AEGIS automation"). */
export async function autoDelayOnClosures(sql: Sql): Promise<string[]> {
  return sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    await tx`select pg_advisory_xact_lock(${WRITE_LOCK})`;
    let world = await loadWorld(tx);
    const before = world;
    const ids = blockedDeliveries(world);
    const sync = [];
    const audit = [];
    for (const id of ids) {
      const r = applyCommand(world, { name: 'delivery.updateStatus', input: { id, status: 'delayed', note: 'Route closed — held automatically until rerouted' } },
        { operatorId: null, roleId: null, actor: 'AEGIS automation', now: new Date().toISOString(), offline: false, uuid: randomUUID, system: true });
      if (r.ok) { world = r.world; sync.push(...r.effects.sync); audit.push(...r.effects.audit); }
    }
    if (!sync.length) return [];
    const meta = { actor: 'AEGIS automation', actorId: null, deviceId: 'server-automation' };
    await persistDiff(tx, before, world, meta);
    await bumpSyncKeys(tx, sync, meta, syncKeyRegion(world));
    await appendAudit(tx, audit, meta);
    return ids;
  }) as Promise<string[]>;
}

/** Daily regional aggregates for analyst trend charts (idempotent per day). */
export async function snapshotAnalytics(sql: Sql, day = new Date().toISOString().slice(0, 10)) {
  return sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    const world = await loadWorld(tx);
    const m = runModel({ ...world, offline: false, lastSyncAt: new Date().toISOString(), simulation });
    const regions = [...new Set(world.communities.map((c) => c.region))];
    for (const region of regions) {
      const as = m.assessments.filter((a) => a.community.region === region);
      const ids = new Set(as.map((a) => a.community.id));
      const dels = world.deliveries.filter((d) => ids.has(d.communityId));
      const done = dels.filter((d) => d.status === 'completed');
      const metrics = {
        communities: as.length,
        population: as.reduce((s, a) => s + a.community.population, 0),
        avgRisk: as.length ? Math.round(as.reduce((s, a) => s + a.riskScore, 0) / as.length) : 0,
        avgVulnerability: as.length ? Math.round(as.reduce((s, a) => s + a.vulnerability, 0) / as.length) : 0,
        critical: as.filter((a) => a.risk === 'critical').length,
        activeDeliveries: dels.filter((d) => ['assigned', 'in_transit', 'delayed'].includes(d.status)).length,
        delayed: dels.filter((d) => d.status === 'delayed').length,
        completed: done.length,
        alerts: m.alerts.filter((a) => a.communityIds.some((c) => ids.has(c))).length,
      };
      await tx`insert into analytics_daily (day, region, metrics) values (${day}, ${region}, ${tx.json(metrics)})
        on conflict (day, region) do update set metrics = excluded.metrics`;
    }
    return regions.length;
  });
}
