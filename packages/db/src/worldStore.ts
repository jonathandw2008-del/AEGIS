/**
 * Persistence for the shared world. Loads it from rows (filtered by row-level security for the current
 * transaction context) and writes the difference produced by an engine command, bumping versions and the
 * global change sequence used by pulls.
 */
import type { World } from '@aegis/core/engine/world';
import { emptyWorld } from '@aegis/core/engine/world';
import { DEPOTS } from '@aegis/core/data/depots';
import { diffWorlds, rowsToWorld, type EntityRow } from '@aegis/core/engine/entities';
import type { AuditDraft, SyncKey } from '@aegis/core/engine/engine';
import type { Operator, RoleId } from '@aegis/core/auth/roles';
import type { Region } from '@aegis/core/types/index';
import type { Tx } from './client';

export interface WriteMeta { actor: string; actorId: string | null; deviceId: string | null; mode?: 'online' | 'offline' }

export async function loadOperators(tx: Tx): Promise<Operator[]> {
  const rows = await tx<{ id: string; name: string; email: string; role: RoleId; status: Operator['status']; availability: Operator['availability']; last_sign_in_at: string | null; zones: Region[] }[]>`
    select o.id, o.name, o.email, o.role, o.status, o.availability, o.last_sign_in_at,
      coalesce(array_agg(z.region order by z.region) filter (where z.region is not null), '{}') as zones
    from operators o left join operator_zones z on z.operator_id = o.id
    group by o.id order by o.id`;
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, roleId: r.role, zones: r.zones, status: r.status, availability: r.availability, lastSignInAt: r.last_sign_in_at }));
}

/** The world visible in the current transaction context. */
export async function loadWorld(tx: Tx): Promise<World> {
  const rows = await tx<{ collection: string; id: string; data: unknown }[]>`select collection, id, data from world_entities where not deleted`;
  const w = rowsToWorld(rows, emptyWorld());
  w.operators = await loadOperators(tx);
  return w;
}

export async function currentSeq(tx: Tx): Promise<number> {
  const [r] = await tx<{ seq: string | null }[]>`select greatest(
    (select coalesce(max(seq), 0) from world_entities), (select coalesce(max(seq), 0) from sync_keys)) as seq`;
  return Number(r?.seq ?? 0);
}

const DEPOT_REGION = new Map(DEPOTS.map((d) => [d.id, d.region as string]));

const regionResolver = (before: World, after: World) => {
  const byCommunity = new Map<string, string>();
  for (const c of [...before.communities, ...after.communities]) byCommunity.set(c.id, c.region);
  return (r: Pick<EntityRow, 'collection' | 'communityId' | 'data'>): string | null => {
    if (r.collection === 'communities' || r.collection === 'depotStock') return (r.data as { region: string }).region;
    // Depot history is scoped to the depot's district, so one district never sees another's depot changes.
    const depotId = r.collection === 'inventoryLedger' ? (r.data as { depotId?: string | null }).depotId : null;
    if (depotId) return DEPOT_REGION.get(depotId) ?? null;
    return r.communityId ? byCommunity.get(r.communityId) ?? null : null;
  };
};

/** Persist the difference between two worlds. Returns the highest change sequence written (0 when nothing changed). */
export async function persistDiff(tx: Tx, before: World, after: World, meta: WriteMeta): Promise<number> {
  const { upserts, deletes } = diffWorlds(before, after);
  const regionOf = regionResolver(before, after);
  let maxSeq = 0;

  const entityRows = upserts.filter((r) => r.collection !== 'operators');
  if (entityRows.length) {
    const values = entityRows.map((r) => ({
      collection: r.collection, id: r.id, data: tx.json(r.data as never), community_id: r.communityId, region: regionOf(r),
      updated_by: meta.actor, device_id: meta.deviceId,
    }));
    const res = await tx<{ seq: string }[]>`
      insert into world_entities ${tx(values, 'collection', 'id', 'data', 'community_id', 'region', 'updated_by', 'device_id')}
      on conflict (collection, id) do update set
        data = excluded.data, community_id = excluded.community_id, region = excluded.region, deleted = false,
        version = world_entities.version + 1, seq = nextval('world_seq'), updated_at = now(),
        updated_by = excluded.updated_by, device_id = excluded.device_id
      returning seq`;
    maxSeq = Math.max(maxSeq, ...res.map((r) => Number(r.seq)));
  }
  for (const d of deletes.filter((x) => x.collection !== 'operators')) {
    const res = await tx<{ seq: string }[]>`
      update world_entities set deleted = true, version = version + 1, seq = nextval('world_seq'), updated_at = now(), updated_by = ${meta.actor}, device_id = ${meta.deviceId}
      where collection = ${d.collection} and id = ${d.id} returning seq`;
    if (res[0]) maxSeq = Math.max(maxSeq, Number(res[0].seq));
  }

  // operators live in their own tables (identity); changes still advance the sequence so pulls see them
  for (const r of upserts.filter((x) => x.collection === 'operators')) {
    const op = r.data as Operator;
    const prev = before.operators.find((o) => o.id === op.id);
    // Existing accounts are updated in place (self-service profile changes pass the operators UPDATE policy; only
    // administrators and the system may INSERT). A trigger (0004) stops non-administrators changing role/status/email.
    if (prev) {
      await tx`
        update operators set name = ${op.name}, role = ${op.roleId}, status = ${op.status}, availability = ${op.availability ?? 'available'},
          last_sign_in_at = ${op.lastSignInAt}, version = version + 1, updated_at = now()
        where id = ${op.id}`;
    } else {
      await tx`
        insert into operators (id, name, email, role, status, availability, last_sign_in_at)
        values (${op.id}, ${op.name}, ${op.email}, ${op.roleId}, ${op.status}, ${op.availability ?? 'available'}, ${op.lastSignInAt})`;
    }
    if (!prev || [...prev.zones].sort().join('|') !== [...op.zones].sort().join('|')) {
      await tx`delete from operator_zones where operator_id = ${op.id}`;
      if (op.zones.length) await tx`insert into operator_zones ${tx(op.zones.map((z) => ({ operator_id: op.id, region: z })), 'operator_id', 'region')}`;
    }
    const [s] = await tx<{ seq: string }[]>`select nextval('world_seq') as seq`;
    maxSeq = Math.max(maxSeq, Number(s.seq));
  }
  return maxSeq;
}

/** First conflicting key: changed by another device after the version this device last saw. */
export async function findConflict(tx: Tx, keys: { key: string; baseVersion: number }[], deviceId: string) {
  if (!keys.length) return null;
  const rows = await tx<{ key: string; version: number; value: unknown; by: string; at: string; device_id: string | null }[]>`
    select key, version, value, by, at, device_id from sync_keys where key in ${tx(keys.map((k) => k.key))}`;
  for (const k of keys) {
    const r = rows.find((x) => x.key === k.key);
    if (r && r.version > k.baseVersion && r.device_id !== deviceId) return { key: r.key, value: r.value, by: r.by, at: new Date(r.at).toISOString(), version: r.version };
  }
  return null;
}

/** Record the new version of every sync key a command touched. */
export async function bumpSyncKeys(tx: Tx, keys: SyncKey[], meta: WriteMeta, regionOfKey: (key: string) => string | null): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const k of keys) {
    const [r] = await tx<{ version: number }[]>`
      insert into sync_keys (key, version, value, by, device_id, region, at, seq)
      values (${k.key}, 1, ${tx.json((k.value ?? null) as never)}, ${meta.actor}, ${meta.deviceId}, ${regionOfKey(k.key)}, now(), nextval('world_seq'))
      on conflict (key) do update set version = sync_keys.version + 1, value = excluded.value, by = excluded.by,
        device_id = excluded.device_id, region = coalesce(excluded.region, sync_keys.region), at = now(), seq = nextval('world_seq')
      returning version`;
    out[k.key] = r.version;
  }
  return out;
}

/** Append audit entries through the hash-chained, append-only function. */
export async function appendAudit(tx: Tx, entries: AuditDraft[], meta: WriteMeta, regionOf: (a: AuditDraft) => string | null = () => null) {
  for (const a of entries) {
    await tx`select aegis_append_audit(gen_random_uuid(), clock_timestamp(), ${meta.actor}, ${meta.actorId}, ${a.action}, ${a.entityType},
      ${a.entityId}, ${a.summary}, ${meta.mode ?? 'online'}, ${regionOf(a)}, ${meta.deviceId})`;
  }
}

/** Region for a sync key such as report:FR-1041, inventory:c-kestrel:water, delivery:DL-7001:route. */
export function syncKeyRegion(world: World) {
  const regionOfCommunity = new Map(world.communities.map((c) => [c.id, c.region]));
  const byEntity = (list: { id: string; communityId: string }[], id: string) => regionOfCommunity.get(list.find((x) => x.id === id)?.communityId ?? '') ?? null;
  return (key: string): string | null => {
    const [kind, a] = key.split(':');
    switch (kind) {
      case 'report': return byEntity(world.reports, a);
      case 'inventory': case 'community': return regionOfCommunity.get(a) ?? null;
      case 'delivery': return byEntity(world.deliveries, a);
      case 'allocation': return byEntity(world.allocations, a);
      case 'request': return byEntity(world.allocationRequests, a);
      case 'recommendation': return byEntity(world.decisions, a);
      case 'depot': return DEPOT_REGION.get(a) ?? null;
      default: return null;
    }
  };
}
