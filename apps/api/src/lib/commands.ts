/**
 * Authoritative command execution. Every change from every client (online REST call or replayed offline
 * queue) goes through here:
 *
 *   validate (Zod) → idempotency receipt → global write lock → load world → version/conflict check →
 *   server-side enrichment → shared engine (permissions, zones, business rules) → persist diff under the
 *   caller's row-level-security context → bump sync keys → hash-chained audit → receipt → commit
 *   → realtime fan-out + model recompute (after commit)
 */
import { randomUUID } from 'node:crypto';
import type { World } from '@aegis/core/engine/world';
import {
  COMMAND_PERMISSION, MODEL_INPUT_COMMANDS, applyCommand, deniedAudit, type AuditDraft, type Command, type CommandName, type EngineContext, type EventDraft,
} from '@aegis/core/engine/engine';
import { runCore } from '@aegis/core/services/modelService';
import type { PushEvent, PushResult } from '@aegis/core/contracts/sync';
import type { FieldReport, Recommendation } from '@aegis/core/types/index';
import { SYSTEM, setContext, type DbContext, type Sql, type Tx } from '@aegis/db/client';
import { appendAudit, bumpSyncKeys, findConflict, loadWorld, persistDiff, syncKeyRegion, type WriteMeta } from '@aegis/db/worldStore';
import { COMMAND_SCHEMAS } from './schemas';
import type { Bus } from './bus';
import type { Jobs } from './jobs';

export const WRITE_LOCK = 42;

export interface Actor { id: string; name: string; roleId: 'admin' | 'coordinator' | 'analyst'; zones: string[] }
export interface ExecDeps { sql: Sql; bus: Bus; jobs: Jobs }

export const dbContextFor = (a: Actor): DbContext => ({ role: a.roleId, operatorId: a.id, zones: a.roleId === 'coordinator' ? a.zones : [] });

/** The model as the server sees it right now (used to stamp approvals with authoritative risk). */
export function serverModel(world: World) {
  return runCore({ ...world, offline: false, lastSyncAt: new Date().toISOString(), simulation: process.env.AEGIS_SIMULATED_FEEDS === 'true' });
}

/** Replace client-supplied scores with the server's own model output. */
function enrich(world: World, cmd: Command): Command {
  if (cmd.name === 'allocation.review' && cmd.input.decision === 'approved') {
    const req = world.allocationRequests.find((r) => r.id === cmd.input.id);
    const f = req ? serverModel(world).byId.get(req.communityId)?.forecasts[req.resource] : undefined;
    if (f) return { ...cmd, input: { ...cmd.input, opts: { ...cmd.input.opts, score: f.riskScore, risk: f.risk } } };
  }
  if (cmd.name === 'recommendation.decide') {
    const current = serverModel(world).recommendations.find((r) => r.id === cmd.input.rec.id);
    const rec: Recommendation = current ?? { ...cmd.input.rec, reason: `${cmd.input.rec.reason} (recommendation computed on the submitting device)` };
    return { ...cmd, input: { ...cmd.input, rec } };
  }
  return cmd;
}

interface Outcome {
  result: PushResult;
  events: EventDraft[];
  regions: string[] | null;
  modelInput: boolean;
  operatorChanged: boolean;
}

const regionsOf = (world: World, events: EventDraft[]) => {
  const ids = events.map((e) => e.communityId).filter(Boolean) as string[];
  if (!ids.length) return null;
  return [...new Set(ids.map((id) => world.communities.find((c) => c.id === id)?.region).filter(Boolean) as string[])];
};

const auditRegion = (world: World) => {
  const keyRegion = syncKeyRegion(world);
  return (a: AuditDraft) => {
    const map: Record<string, string> = { report: 'report', request: 'request', allocation: 'allocation', delivery: 'delivery', community: 'community', recommendation: 'recommendation' };
    if (a.entityId.startsWith('depot:')) return keyRegion(a.entityId);
    const kind = map[a.entityType];
    return kind ? keyRegion(`${kind === 'community' ? 'community' : kind}:${a.entityId}`) : null;
  };
};

async function execInTx(tx: Tx, actor: Actor | null, ev: PushEvent, deviceId: string, system: boolean): Promise<Outcome> {
  const none = (result: PushResult): Outcome => ({ result, events: [], regions: null, modelInput: false, operatorChanged: false });
  const meta: WriteMeta = { actor: actor?.name ?? 'AEGIS automation', actorId: actor?.id ?? null, deviceId, mode: ev.offline ? 'offline' : 'online' };

  await setContext(tx, SYSTEM);
  await tx`select pg_advisory_xact_lock(${WRITE_LOCK})`;

  // Idempotency: a retried push returns exactly what the first attempt returned.
  const [receipt] = await tx<{ result: PushResult }[]>`select result from sync_receipts where idempotency_key = ${ev.id}`;
  if (receipt) return none(receipt.result);

  const name = ev.command.name as CommandName;
  const schema = COMMAND_SCHEMAS[name];
  if (!schema) return none({ id: ev.id, ok: false, error: `Unknown command "${ev.command.name}".` });
  const parsed = schema.safeParse(ev.command.input);
  if (!parsed.success) return none({ id: ev.id, ok: false, error: `Invalid input for ${name}: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('; ')}` });

  const world = await loadWorld(tx);
  const cmd = enrich(world, { name, input: parsed.data } as Command);

  if (!ev.force) {
    const conflict = await findConflict(tx, ev.keys, deviceId);
    if (conflict) return none({ id: ev.id, ok: false, conflict });
  }

  const ctx: EngineContext = {
    operatorId: actor?.id ?? null, roleId: actor?.roleId ?? null, actor: meta.actor, now: new Date().toISOString(), offline: ev.offline,
    presetIds: ev.ids, uuid: randomUUID, system,
  };
  const res = applyCommand(world, cmd, ctx);
  const userCtx = actor && !system ? dbContextFor(actor) : SYSTEM;

  if (!res.ok) {
    const result: PushResult = { id: ev.id, ok: false, error: res.error, ...(res.denied ? { denied: true } : {}) };
    if (res.denied) await appendAudit(tx, res.effects.audit, meta, auditRegion(world));
    await tx`insert into sync_receipts (idempotency_key, operator_id, command, result) values (${ev.id}, ${actor?.id ?? 'system'}, ${name}, ${tx.json(result as never)})`;
    return none(result);
  }

  if (ev.force) await appendAudit(tx, [{ action: 'Conflict override', entityType: 'sync', entityId: ev.keys[0]?.key ?? name, summary: `Kept the device's change over a newer HQ version (${name})` }], meta);

  // Writes run under the caller's own row-level-security context: the database re-checks zone scope.
  await setContext(tx, userCtx);
  await persistDiff(tx, world, res.world, meta);
  const versions = await bumpSyncKeys(tx, res.effects.sync, meta, syncKeyRegion(res.world));
  await appendAudit(tx, res.effects.audit, meta, auditRegion(res.world));

  if (name === 'report.submit') await attachEvidence(tx, res.data as FieldReport, actor);

  const result: PushResult = { id: ev.id, ok: true, versions };
  await setContext(tx, SYSTEM);
  await tx`insert into sync_receipts (idempotency_key, operator_id, command, result) values (${ev.id}, ${actor?.id ?? 'system'}, ${name}, ${tx.json(result as never)})`;
  return {
    result,
    events: res.effects.events,
    regions: regionsOf(res.world, res.effects.events),
    modelInput: MODEL_INPUT_COMMANDS.includes(name),
    operatorChanged: name === 'operator.update',
  };
}

/** Link uploaded evidence objects to the report that references them. */
async function attachEvidence(tx: Tx, report: FieldReport, actor: Actor | null) {
  const ids = report.evidence.map((e) => e.storageId).filter((x): x is string => !!x);
  if (!ids.length) return;
  const rows = await tx<{ id: string; community_id: string; uploaded_by: string }[]>`select id, community_id, uploaded_by from evidence where id in ${tx(ids)}`;
  for (const id of ids) {
    const row = rows.find((r) => r.id === id);
    if (!row || row.community_id !== report.communityId || (actor && row.uploaded_by !== actor.id)) throw new Error(`Evidence ${id} does not belong to this report.`);
  }
  await tx`update evidence set report_id = ${report.id}, status = 'attached' where id in ${tx(ids)}`;
}

/** Execute one command for an operator (or the system). Never throws for business errors. */
export async function executeCommand(deps: ExecDeps, actor: Actor | null, ev: PushEvent, deviceId: string, opts: { system?: boolean } = {}): Promise<PushResult> {
  let outcome: Outcome;
  try {
    outcome = await deps.sql.begin((tx) => execInTx(tx, actor, ev, deviceId, !!opts.system)) as Outcome;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Row-level security rejecting a write is an access violation the engine did not anticipate: log it.
    if (/row-level security|permission denied/i.test(msg) && actor) {
      await deps.sql.begin(async (tx) => {
        await setContext(tx, SYSTEM);
        await appendAudit(tx, [deniedAudit({ communities: [] }, COMMAND_PERMISSION[ev.command.name as CommandName] ?? ev.command.name, undefined, 'Blocked by the database access policy')], { actor: actor.name, actorId: actor.id, deviceId });
      }).catch(() => undefined);
      return { id: ev.id, ok: false, error: 'Blocked by the data access policy for your role and zones.', denied: true };
    }
    if (/does not belong to this report/.test(msg)) return { id: ev.id, ok: false, error: msg };
    throw err;
  }
  if (outcome.result.ok) {
    const cursorEvent = { type: 'world.changed' as const, actorId: actor?.id ?? null };
    await deps.bus.publish({ regions: outcome.regions, audience: 'all', event: cursorEvent });
    for (const e of outcome.events) {
      const { communityId: _c, ...event } = e;
      await deps.bus.publish({ regions: outcome.regions, audience: e.kind === 'allocation' && e.title.startsWith('Allocation request') ? 'admins' : 'all', event: { type: 'activity', actorId: actor?.id ?? null, event } });
    }
    if (outcome.operatorChanged) await deps.bus.publish({ regions: null, audience: 'all', event: { type: 'operator.changed', actorId: actor?.id ?? null } });
    if (outcome.modelInput) await deps.jobs.recompute(ev.command.name);
  }
  return outcome.result;
}

/** Convenience for trusted server-side commands (jobs, drills). */
export function systemEvent(name: CommandName, input: unknown): PushEvent {
  return { id: randomUUID(), command: { name, input }, keys: [], createdAt: new Date().toISOString(), offline: false };
}
