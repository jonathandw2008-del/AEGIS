import type { FastifyInstance } from 'fastify';
import type { Sql } from '@aegis/db/client';
import { seedDatabase } from '@aegis/db/seed';
import { simTick } from '@aegis/db/ops';
import { executeCommand, systemEvent, type ExecDeps } from '../lib/commands';
import { requirePermission } from '../lib/guard';
import type { Config } from '../config';

/**
 * Demo controls (AEGIS_MODE=demo only; 404 in production). They exist so the demo can be reset and the
 * offline-conflict drill reproduced against the real server.
 */
export function registerSimRoutes(app: FastifyInstance, deps: ExecDeps & { sql: Sql; config: Config }) {
  if (deps.config.mode !== 'demo') return;

  app.post('/sim/reset', async (req, reply) => {
    if (!(await requirePermission(deps.sql, req, reply, 'demo.reset'))) return;
    const res = await seedDatabase(deps.sql, { reset: true, actor: req.actor!.name, actorId: req.actor!.id });
    await deps.bus.publish({ regions: null, audience: 'all', event: { type: 'world.reset', actorId: req.actor!.id } });
    await deps.jobs.recompute('reset');
    return res;
  });

  /** Advance simulated deliveries (the Routes page "Simulate movement" control in server mode). */
  app.post<{ Body: { step?: number } }>('/sim/tick', { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await requirePermission(deps.sql, req, reply, 'simulation.run'))) return;
    const step = Math.min(2, Math.max(0.05, Number(req.body?.step ?? 0.35) || 0.35));
    const r = await simTick(deps.sql, step, `Simulation (${req.actor!.name})`);
    if (r.moved) await deps.bus.publish({ regions: null, audience: 'all', event: { type: 'world.changed', actorId: null } });
    return r;
  });

  /** HQ edits two records "while the field device is offline", so the device's queued edits conflict on sync. */
  app.post('/sim/crisis-drill', async (req, reply) => {
    if (!(await requirePermission(deps.sql, req, reply, 'sync.manage'))) return;
    const hq = { id: 'hq', name: 'HQ Operations', roleId: 'admin' as const, zones: [] };
    const a = await executeCommand(deps, hq, systemEvent('report.verify', { id: 'FR-1041', status: 'needs_evidence', note: 'HQ: request a tank gauge reading before verifying' }), 'hq', { system: true });
    const b = await executeCommand(deps, hq, systemEvent('inventory.set', { communityId: 'c-tingkhong', resource: 'water', qty: 900 }), 'hq', { system: true });
    return { reportEdit: a.ok, inventoryEdit: b.ok };
  });
}
