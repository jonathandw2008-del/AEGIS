import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PullResponse, PushResponse, PushResult, MeResponse } from '@aegis/core/contracts/sync';
import type { EntityChange } from '@aegis/core/engine/entities';
import { COMMAND_NAMES, type CommandName } from '@aegis/core/engine/engine';
import { withContext } from '@aegis/db/client';
import { currentSeq, loadOperators } from '@aegis/db/worldStore';
import { dbContextFor, executeCommand, type Actor, type ExecDeps } from '../lib/commands';
import { pushRequestSchema } from '../lib/schemas';
import type { IdpSync } from '../lib/keycloak';
import type { Config } from '../config';

const scopeHash = (a: Actor) => createHash('sha1').update(`${a.id}|${a.roleId}|${[...a.zones].sort().join(',')}`).digest('hex').slice(0, 16);

export function registerSyncRoutes(app: FastifyInstance, deps: ExecDeps & { idp: IdpSync; config: Config }) {
  const afterCommand = async (actor: Actor, name: string, input: unknown, result: PushResult) => {
    if (result.ok && (name === 'operator.update' || name === 'operator.create')) {
      const ops = await withContext(deps.sql, { role: 'system', operatorId: null, zones: [] }, (tx) => loadOperators(tx));
      const op = name === 'operator.update' ? ops.find((o) => o.id === (input as { id: string }).id) : ops.find((o) => o.email === String((input as { email: string }).email).trim().toLowerCase());
      if (op && name === 'operator.update') void deps.idp.syncOperator(op);
      // New operator: create the identity-provider user without a password; the administrator issues a one-time
      // temporary password with "Reset credentials" (forced change at first sign-in).
      if (op && name === 'operator.create' && deps.idp.enabled)
        void deps.idp.ensureUser({ email: op.email, name: op.name, roleId: op.roleId, zones: op.zones, status: op.status, operatorId: op.id }).catch((e) => app.log.warn(`identity provider: ${e instanceof Error ? e.message : e}`));
    }
    void actor;
  };

  /** Batch push of queued commands (offline replay and online changes). Processed in order. */
  app.post('/sync/push', async (req, reply) => {
    const parsed = pushRequestSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid sync batch', issues: parsed.error.issues.slice(0, 5) });
    const actor = req.actor!;
    const results: PushResult[] = [];
    for (const ev of parsed.data.events) {
      const r = await executeCommand(deps, actor, ev, parsed.data.deviceId);
      results.push(r);
      await afterCommand(actor, ev.command.name, ev.command.input, r);
    }
    const cursor = String(await withContext(deps.sql, dbContextFor(actor), (tx) => currentSeq(tx)));
    return { results, cursor } satisfies PushResponse;
  });

  /** Single command over REST: POST /commands/allocation.request { input, ids?, keys?, offline? } */
  app.post<{ Params: { name: string }; Body: { input?: unknown; ids?: string[]; keys?: { key: string; baseVersion: number }[]; offline?: boolean; id?: string; deviceId?: string } }>(
    '/commands/:name',
    async (req, reply) => {
      if (!COMMAND_NAMES.includes(req.params.name as CommandName)) return reply.code(404).send({ error: `Unknown command "${req.params.name}"` });
      const b = req.body ?? {};
      const ev = { id: b.id ?? randomUUID(), command: { name: req.params.name, input: b.input ?? {} }, ids: b.ids, keys: b.keys ?? [], createdAt: new Date().toISOString(), offline: !!b.offline };
      const r = await executeCommand(deps, req.actor!, ev, b.deviceId ?? `api:${req.actor!.id}`);
      await afterCommand(req.actor!, req.params.name, ev.command.input, r);
      if (r.ok) return r;
      return reply.code('conflict' in r ? 409 : r.denied ? 403 : 422).send(r);
    },
  );

  // Resource-style aliases for the most common workflows.
  const alias = (method: 'post', path: string, name: CommandName, map: (p: Record<string, string>, body: Record<string, unknown>) => unknown) =>
    app[method]<{ Params: Record<string, string>; Body: Record<string, unknown> }>(path, async (req, reply) => {
      const ev = { id: randomUUID(), command: { name, input: map(req.params, req.body ?? {}) }, keys: [], createdAt: new Date().toISOString(), offline: false };
      const r = await executeCommand(deps, req.actor!, ev, `api:${req.actor!.id}`);
      await afterCommand(req.actor!, name, ev.command.input, r);
      if (r.ok) return r;
      return reply.code('conflict' in r ? 409 : r.denied ? 403 : 422).send(r);
    });
  alias('post', '/allocation-requests', 'allocation.request', (_p, b) => b);
  alias('post', '/allocation-requests/:id/review', 'allocation.review', (p, b) => ({ ...b, id: p.id }));
  alias('post', '/allocation-requests/:id/withdraw', 'allocation.withdraw', (p) => ({ id: p.id }));
  alias('post', '/reports', 'report.submit', (_p, b) => b);
  alias('post', '/reports/:id/verify', 'report.verify', (p, b) => ({ ...b, id: p.id }));
  alias('post', '/operators', 'operator.create', (_p, b) => b);
  alias('post', '/operators/:id', 'operator.update', (p, b) => ({ id: p.id, patch: b }));
  alias('post', '/deliveries/:id/status', 'delivery.updateStatus', (p, b) => ({ ...b, id: p.id }));
  alias('post', '/deliveries/:id/confirm', 'delivery.updateStatus', (p, b) => ({ ...b, id: p.id, status: 'completed' }));
  alias('post', '/deliveries/:id/verify', 'delivery.verify', (p, b) => ({ ...b, id: p.id }));
  alias('post', '/inventory/adjust', 'inventory.adjust', (_p, b) => b);
  alias('post', '/inventory/:resource/threshold', 'inventory.threshold', (p, b) => ({ ...b, resource: p.resource }));
  // District depot inventory (field operators: their own district's depot; administrators: every depot).
  alias('post', '/depots/:depotId/inventory', 'inventory.adjust', (p, b) => ({ ...b, location: 'depot', depotId: p.depotId }));
  alias('post', '/depots/:depotId/inventory/:resource/threshold', 'inventory.threshold', (p, b) => ({ ...b, depotId: p.depotId, resource: p.resource }));

  /** Changes visible to the caller since a cursor. Full snapshot on first pull or when role/zones changed. */
  app.get<{ Querystring: { since?: string; scope?: string } }>('/sync/pull', async (req) => {
    const actor = req.actor!;
    const scope = scopeHash(actor);
    const since = Number(req.query.since ?? 0) || 0;
    const full = since === 0 || req.query.scope !== scope;
    return withContext(deps.sql, dbContextFor(actor), async (tx) => {
      const cursor = await currentSeq(tx);
      const rows = full
        ? await tx<{ collection: string; id: string; data: unknown; deleted: boolean }[]>`select collection, id, data, deleted from world_entities where not deleted`
        : await tx<{ collection: string; id: string; data: unknown; deleted: boolean }[]>`select collection, id, data, deleted from world_entities where seq > ${since} and seq <= ${cursor}`;
      const changes: EntityChange[] = rows.map((r) => ({ collection: r.collection as EntityChange['collection'], id: r.id, data: r.deleted ? null : r.data, deleted: r.deleted }));
      // Operators are tiny and permission-filtered (admins: all; others: themselves): always send the current list.
      for (const op of await loadOperators(tx)) changes.push({ collection: 'operators', id: op.id, data: op, deleted: false });
      const keyRows = full
        ? await tx<{ key: string; version: number }[]>`select key, version from sync_keys`
        : await tx<{ key: string; version: number }[]>`select key, version from sync_keys where seq > ${since} and seq <= ${cursor}`;
      const versions = Object.fromEntries(keyRows.map((k) => [k.key, k.version]));
      return { cursor: String(cursor), scope, full, changes, versions } satisfies PullResponse;
    });
  });

  /** Who am I (and record the sign-in). Called once after OIDC sign-in. */
  app.get('/me', async (req) => {
    const actor = req.actor!;
    await withContext(deps.sql, { role: 'system', operatorId: null, zones: [] }, async (tx) => {
      await tx`update operators set last_sign_in_at = now() where id = ${actor.id}`;
      await tx`select aegis_append_audit(gen_random_uuid(), clock_timestamp(), ${actor.name}, ${actor.id}, 'Signed in', 'access', ${actor.id},
        ${`${actor.name} signed in as ${actor.roleId}${actor.zones.length ? ` (${actor.zones.join(', ')})` : ''} via single sign-on`}, 'online', null, null)`;
    });
    const ops = await withContext(deps.sql, dbContextFor(actor), (tx) => loadOperators(tx));
    const me = ops.find((o) => o.id === actor.id)!;
    return { operator: me, mode: deps.config.mode } satisfies MeResponse;
  });
}
