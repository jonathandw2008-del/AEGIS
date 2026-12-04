import type { FastifyInstance } from 'fastify';
import { withContext, type Sql } from '@aegis/db/client';
import { dbContextFor } from '../lib/commands';
import { requirePermission } from '../lib/guard';

/** Read-only endpoints. Every query runs under the caller's row-level-security context. */
export function registerReadRoutes(app: FastifyInstance, { sql }: { sql: Sql }) {
  /** Latest authoritative model run: per-community risk and 3/7/14-day shortage forecasts. */
  app.get('/model/latest', async (req) =>
    withContext(sql, dbContextFor(req.actor!), async (tx) => {
      const [run] = await tx`select id, trigger, inputs_hash, world_seq, started_at, finished_at, summary from model_runs order by id desc limit 1`;
      if (!run) return { run: null, assessments: [], forecasts: [] };
      const assessments = await tx`select community_id, region, risk, score, factors from assessments where run_id = ${run.id} order by score desc`;
      const forecasts = await tx`select community_id, region, resource, horizon, shortage, days_remaining, risk, risk_score from forecasts where run_id = ${run.id} order by community_id, resource, horizon`;
      return { run, assessments, forecasts };
    }));

  /** Persisted alert history (raised/cleared by the worker), newest first. */
  app.get<{ Querystring: { active?: string } }>('/alerts', async (req) =>
    withContext(sql, dbContextFor(req.actor!), (tx) =>
      req.query.active === 'true'
        ? tx`select * from alerts where cleared_at is null order by last_seen_at desc limit 500`
        : tx`select * from alerts order by last_seen_at desc limit 500`));

  /** Daily regional aggregates for trend analysis (analyst portal). */
  app.get<{ Querystring: { days?: string } }>('/analytics/daily', async (req, reply) => {
    if (!(await requirePermission(sql, req, reply, 'analytics.view'))) return;
    const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30) || 30));
    return withContext(sql, dbContextFor(req.actor!), (tx) => tx`select day, region, metrics from analytics_daily where day >= current_date - ${days}::int order by day, region`);
  });

  /** Audit trail (admins and analysts: everything; coordinators: their own actions and their zones). */
  app.get<{ Querystring: { limit?: string; before?: string } }>('/audit', async (req) => {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit ?? 200) || 200));
    return withContext(sql, dbContextFor(req.actor!), (tx) =>
      tx`select seq, id, at, actor, actor_id, action, entity_type, entity_id, summary, mode, region, hash
         from audit_log ${req.query.before ? tx`where seq < ${Number(req.query.before)}` : tx``} order by seq desc limit ${limit}`);
  });

  /** Re-walk the audit hash chain (tamper evidence). */
  app.get('/audit/verify', async (req, reply) => {
    if (!(await requirePermission(sql, req, reply, 'governance.view'))) return;
    const [r] = await withContext(sql, { role: 'system', operatorId: null, zones: [] }, (tx) => tx<{ checked: string; broken_seq: string | null }[]>`select * from aegis_verify_audit()`);
    return { intact: r.broken_seq === null, checked: Number(r.checked), brokenAtSeq: r.broken_seq === null ? null : Number(r.broken_seq) };
  });

  /** PostGIS: communities within `km` of a point, nearest first (zone-scoped for coordinators). */
  app.get<{ Querystring: { lat: string; lng: string; km?: string } }>('/gis/communities-near', async (req, reply) => {
    const lat = Number(req.query.lat), lng = Number(req.query.lng), km = Math.min(500, Number(req.query.km ?? 50) || 50);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return reply.code(400).send({ error: 'lat and lng are required' });
    return withContext(sql, dbContextFor(req.actor!), (tx) => tx`
      select id, data->>'name' as name, region, round((ST_Distance(geom, ST_MakePoint(${lng}, ${lat})::geography) / 1000)::numeric, 1) as distance_km
      from world_entities
      where collection = 'communities' and not deleted and ST_DWithin(geom, ST_MakePoint(${lng}, ${lat})::geography, ${km * 1000})
      order by distance_km`);
  });

  /** Data-feed freshness: which adapters produced the latest readings, and how old they are. */
  app.get('/feeds/status', async (req) =>
    withContext(sql, dbContextFor(req.actor!), async (tx) => {
      const weather = await tx`select source, count(distinct community_id)::int as communities, max(fetched_at) as last_fetched from weather_observations group by source`;
      const gauges = await tx`select source, count(distinct gauge_id)::int as gauges, max(recorded_at) as last_reading from gauge_readings group by source`;
      const [model] = await tx`select id, trigger, finished_at from model_runs order by id desc limit 1`;
      return { weather, gauges, lastModelRun: model ?? null };
    }));
}
