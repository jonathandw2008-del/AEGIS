import type { SyncEvent } from '@/types';
import type { PullResponse, PushEvent, PushResponse, PushResult as WirePushResult } from '@aegis/core/contracts/sync';
import { db } from './db';
import { SERVER_MODE, apiFetch } from './api';

/**
 * Sync transport.
 *  - Demo mode: a SIMULATED endpoint. Each queued SyncEvent is pushed to a local "remote" IndexedDB table that
 *    stands in for HQ. Versions are tracked per entity key; if HQ changed an entity after the version this
 *    device last synced, the event is flagged as a conflict for a human to reconcile (keep local / accept HQ).
 *  - Server mode: events are sent to POST /sync/push where the API replays each command through the shared
 *    engine (permissions, zones, versions) and persists it; GET /sync/pull returns what changed since.
 */

export const SYNC_LATENCY_MS = 450;

export function uuid() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export type PushResult =
  | { ok: true; version: number; versions?: Record<string, number> }
  | { ok: false; conflict: NonNullable<SyncEvent['remote']> }
  | { ok: false; error: string };

const toWire = (e: SyncEvent, force = false): PushEvent => ({
  id: e.id,
  command: e.command ?? { name: e.type, input: e.value },
  ids: e.ids,
  keys: e.keys ?? [{ key: e.entityKey, baseVersion: e.baseVersion }],
  createdAt: e.createdAt,
  offline: !!e.offline,
  ...(force ? { force: true } : {}),
});

const fromWire = (r: WirePushResult, entityKey: string): PushResult =>
  r.ok ? { ok: true, version: r.versions[entityKey] ?? Math.max(0, ...Object.values(r.versions)), versions: r.versions }
  : 'conflict' in r ? { ok: false, conflict: { value: r.conflict.value, by: r.conflict.by, at: r.conflict.at, version: r.conflict.version } }
  : { ok: false, error: r.error };

export async function pushToServer(e: SyncEvent, deviceId: string): Promise<PushResult> {
  if (SERVER_MODE) {
    try {
      const res = await apiFetch<PushResponse>('/sync/push', { method: 'POST', body: JSON.stringify({ deviceId, events: [toWire(e)] }) });
      return fromWire(res.results[0], e.entityKey);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Sync endpoint unavailable' };
    }
  }
  await new Promise((r) => setTimeout(r, SYNC_LATENCY_MS / 3));
  try {
    const row = await db.remote.get(e.entityKey);
    if (row && row.version > e.baseVersion && row.by !== deviceId) {
      return { ok: false, conflict: { value: row.value, by: row.by, at: row.at, version: row.version } };
    }
    const version = (row?.version ?? 0) + 1;
    const at = new Date().toISOString();
    await db.remote.put({ key: e.entityKey, version, value: e.value, by: deviceId, at });
    const versions: Record<string, number> = { [e.entityKey]: version };
    for (const k of e.keys ?? []) {
      if (k.key === e.entityKey) continue;
      const r = await db.remote.get(k.key);
      versions[k.key] = (r?.version ?? 0) + 1;
      await db.remote.put({ key: k.key, version: versions[k.key], value: null, by: deviceId, at });
    }
    return { ok: true, version, versions };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Sync endpoint unavailable' };
  }
}

/** Force-write the local value over HQ's (operator chose "keep local"). */
export async function overwriteRemote(e: SyncEvent, deviceId: string): Promise<number> {
  if (SERVER_MODE) {
    const res = await apiFetch<PushResponse>('/sync/push', { method: 'POST', body: JSON.stringify({ deviceId, events: [toWire({ ...e, id: uuid() }, true)] }) });
    const r = fromWire(res.results[0], e.entityKey);
    if (!r.ok) throw new Error('error' in r ? r.error : 'Conflict persisted');
    return r.version;
  }
  const row = await db.remote.get(e.entityKey);
  const version = (row?.version ?? 0) + 1;
  await db.remote.put({ key: e.entityKey, version, value: e.value, by: deviceId, at: new Date().toISOString() });
  return version;
}

/** Changes visible to this operator since `cursor` (server mode only). */
export async function pullFromServer(cursor: string | null, scope: string | null): Promise<PullResponse> {
  const q = new URLSearchParams({ since: cursor ?? '0', ...(scope ? { scope } : {}) });
  return apiFetch<PullResponse>(`/sync/pull?${q}`);
}

/** Simulates HQ editing records while this device is cut off (crisis drill). */
export async function seedHqEdits(edits: { key: string; value: unknown; currentVersion: number }[]) {
  if (SERVER_MODE) {
    await apiFetch('/sim/crisis-drill', { method: 'POST', body: '{}' });
    return;
  }
  const at = new Date().toISOString();
  for (const ed of edits) {
    const row = await db.remote.get(ed.key);
    const version = Math.max(row?.version ?? 0, ed.currentVersion) + 1;
    await db.remote.put({ key: ed.key, version, value: ed.value, by: 'HQ Operations (simulated)', at });
  }
}

export async function clearRemote() {
  if (SERVER_MODE) return;
  await db.remote.clear();
}
