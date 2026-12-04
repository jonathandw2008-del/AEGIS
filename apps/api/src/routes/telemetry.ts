import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { VEHICLES } from '@aegis/core/data/depots';
import { SYSTEM, setContext, withContext, type Sql } from '@aegis/db/client';
import { appendAudit, loadWorld, persistDiff } from '@aegis/db/worldStore';
import { WRITE_LOCK, dbContextFor } from '../lib/commands';
import { requirePermission } from '../lib/guard';
import type { Bus } from '../lib/bus';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const pingSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speedKph: z.number().min(0).max(400).optional(),
  fuelPct: z.number().min(0).max(100).optional(),
  recordedAt: z.string().datetime({ offset: true }).optional(),
});

/**
 * Vehicle telemetry ingestion. Devices authenticate with a per-vehicle token (`Authorization: Device <token>`)
 * issued by an administrator; readings are stored in the partitioned telemetry table and update fleet state.
 */
export function registerTelemetryRoutes(app: FastifyInstance, { sql, bus }: { sql: Sql; bus: Bus }) {
  app.post('/telemetry', { config: { public: true, rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const h = req.headers.authorization ?? '';
    if (!h.startsWith('Device ')) return reply.code(401).send({ error: 'Device token required.' });
    const p = pingSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'Invalid telemetry', issues: p.error.issues });
    if (p.data.recordedAt && new Date(p.data.recordedAt).getTime() > Date.now() + 120_000) return reply.code(400).send({ error: 'recordedAt is in the future.' });
    const hash = sha256(h.slice(7).trim());
    const vehicleId = await sql.begin(async (tx) => {
      await setContext(tx, SYSTEM);
      const [tok] = await tx<{ vehicle_id: string }[]>`select vehicle_id from device_tokens where token_hash = ${hash} and revoked_at is null`;
      if (!tok) return null;
      const at = p.data.recordedAt ?? new Date().toISOString();
      await tx`insert into telemetry (vehicle_id, recorded_at, geom, speed_kph, fuel_pct, source)
        values (${tok.vehicle_id}, ${at}, ST_MakePoint(${p.data.lng}, ${p.data.lat})::geography, ${p.data.speedKph ?? null}, ${p.data.fuelPct ?? null}, 'LIVE')`;
      await tx`select pg_advisory_xact_lock(${WRITE_LOCK})`;
      const before = await loadWorld(tx);
      const vs = before.vehicleState[tok.vehicle_id];
      // Keep only the newest fix (late-arriving older readings are stored in history but don't move the vehicle back).
      if (vs && (!vs.gps || new Date(vs.gps.recordedAt).getTime() <= new Date(at).getTime())) {
        const gps = { lat: p.data.lat, lng: p.data.lng, recordedAt: at, ...(p.data.speedKph !== undefined ? { speedKph: p.data.speedKph } : {}) };
        const after = { ...before, vehicleState: { ...before.vehicleState, [tok.vehicle_id]: { ...vs, lastPingAt: at, gps, ...(p.data.fuelPct !== undefined ? { fuelPct: p.data.fuelPct } : {}) } } };
        await persistDiff(tx, before, after, { actor: `Device ${tok.vehicle_id}`, actorId: null, deviceId: `vehicle:${tok.vehicle_id}` });
      }
      return tok.vehicle_id;
    });
    if (!vehicleId) return reply.code(401).send({ error: 'Unknown or revoked device token.' });
    await bus.publish({ regions: null, audience: 'all', event: { type: 'world.changed', actorId: null } });
    return reply.code(202).send({ ok: true, vehicleId });
  });

  /** Recent GPS track for a vehicle (row-level security: in-scope vehicles only). */
  app.get<{ Params: { id: string }; Querystring: { hours?: string } }>('/fleet/:id/track', async (req) => {
    const hours = Math.min(168, Math.max(1, Number(req.query.hours ?? 24) || 24));
    return withContext(sql, dbContextFor(req.actor!), (tx) => tx`
      select recorded_at, ST_Y(geom::geometry) as lat, ST_X(geom::geometry) as lng, speed_kph, fuel_pct, source
      from telemetry where vehicle_id = ${req.params.id} and recorded_at > now() - make_interval(hours => ${hours}) order by recorded_at`);
  });

  /** Issue a device token for a vehicle (shown once; only its hash is stored). */
  app.post<{ Body: { vehicleId?: string; label?: string } }>('/admin/device-tokens', async (req, reply) => {
    if (!(await requirePermission(sql, req, reply, 'operators.manage'))) return;
    const vehicleId = req.body?.vehicleId;
    if (!vehicleId || !VEHICLES.some((v) => v.id === vehicleId)) return reply.code(400).send({ error: 'Unknown vehicle.' });
    const token = `aegis_dev_${randomBytes(24).toString('base64url')}`;
    const id = randomUUID();
    await withContext(sql, dbContextFor(req.actor!), async (tx) => {
      await tx`insert into device_tokens (id, vehicle_id, token_hash, label) values (${id}, ${vehicleId}, ${sha256(token)}, ${req.body?.label ?? `Tracker for ${vehicleId}`})`;
    });
    await sql.begin(async (tx) => { await setContext(tx, SYSTEM); await appendAudit(tx, [{ action: 'Device token issued', entityType: 'vehicle', entityId: vehicleId, summary: `Telemetry token ${id.slice(0, 8)} issued for ${vehicleId}` }], { actor: req.actor!.name, actorId: req.actor!.id, deviceId: null }); });
    return { id, vehicleId, token, note: 'Store this token on the tracker now; it cannot be shown again.' };
  });
}
