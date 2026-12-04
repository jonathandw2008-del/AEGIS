/**
 * World ⇄ entity rows. The server stores each aggregate as a versioned row (collection, id, data);
 * the browser merges pulled rows back into its world. Both sides use these functions so the mapping
 * is defined exactly once.
 */
import type { World } from './world';
import type { Community } from '../types/index';

export type ArrayCollection = 'operators' | 'allocationRequests' | 'communities' | 'centralStock' | 'depotStock' | 'allocations' | 'deliveries' | 'reports' | 'decisions' | 'categories' | 'inventoryLedger';
export type RecordCollection = 'vehicleState' | 'roadOverrides' | 'alertStates' | 'observedWeather' | 'observedGauges';
export type SettingId = 'coefficients' | 'thresholds' | 'simulatedDays' | 'seq';
export type Collection = ArrayCollection | RecordCollection | 'settings';

export const ARRAY_COLLECTIONS: ArrayCollection[] = ['operators', 'allocationRequests', 'communities', 'centralStock', 'depotStock', 'allocations', 'deliveries', 'reports', 'decisions', 'categories', 'inventoryLedger'];
export const RECORD_COLLECTIONS: RecordCollection[] = ['vehicleState', 'roadOverrides', 'alertStates', 'observedWeather', 'observedGauges'];
export const SETTING_IDS: SettingId[] = ['coefficients', 'thresholds', 'simulatedDays', 'seq'];

export interface EntityRow { collection: Collection; id: string; data: unknown; communityId: string | null }
export interface EntityChange { collection: Collection; id: string; data: unknown | null; deleted: boolean }

const idOf = (c: ArrayCollection, e: Record<string, unknown>) => String(c === 'centralStock' || c === 'depotStock' || c === 'categories' ? e.key : e.id);

/** Every entity in a world, with the community it belongs to (drives zone row-level security). */
export function worldToRows(w: World): EntityRow[] {
  const rows: EntityRow[] = [];
  for (const c of ARRAY_COLLECTIONS) {
    for (const e of w[c] as unknown as Record<string, unknown>[]) {
      rows.push({ collection: c, id: idOf(c, e), data: e, communityId: c === 'communities' ? String(e.id) : typeof e.communityId === 'string' ? e.communityId : null });
    }
  }
  for (const c of RECORD_COLLECTIONS) {
    for (const [id, data] of Object.entries(w[c])) rows.push({ collection: c, id, data, communityId: c === 'observedWeather' ? id : null });
  }
  for (const id of SETTING_IDS) rows.push({ collection: 'settings', id, data: w[id], communityId: null });
  return rows;
}

const keyOf = (r: { collection: string; id: string }) => `${r.collection}\u0000${r.id}`;

/** Rows that differ between two worlds (upserts and deletions). */
export function diffWorlds(before: World, after: World): { upserts: EntityRow[]; deletes: { collection: Collection; id: string }[] } {
  const prev = new Map(worldToRows(before).map((r) => [keyOf(r), r]));
  const upserts: EntityRow[] = [];
  const seen = new Set<string>();
  for (const r of worldToRows(after)) {
    const k = keyOf(r);
    seen.add(k);
    const p = prev.get(k);
    if (!p || p.data !== r.data && JSON.stringify(p.data) !== JSON.stringify(r.data)) upserts.push(r);
  }
  const deletes = [...prev.values()].filter((r) => !seen.has(keyOf(r))).map((r) => ({ collection: r.collection, id: r.id }));
  return { upserts, deletes };
}

/** Rebuild a world from rows (server load, or a full client resync). Missing collections fall back to `base`. */
export function rowsToWorld(rows: { collection: string; id: string; data: unknown }[], base: World): World {
  const w: World = { ...base };
  const arrays = new Map<string, unknown[]>();
  const records = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    if ((ARRAY_COLLECTIONS as string[]).includes(r.collection)) (arrays.get(r.collection) ?? arrays.set(r.collection, []).get(r.collection)!).push(r.data);
    else if ((RECORD_COLLECTIONS as string[]).includes(r.collection)) (records.get(r.collection) ?? records.set(r.collection, {}).get(r.collection)!)[r.id] = r.data;
    else if (r.collection === 'settings' && (SETTING_IDS as string[]).includes(r.id)) (w as unknown as Record<string, unknown>)[r.id] = r.data;
  }
  for (const c of ARRAY_COLLECTIONS) (w as unknown as Record<string, unknown>)[c] = sortCollection(c, (arrays.get(c) ?? []) as never[]);
  for (const c of RECORD_COLLECTIONS) (w as unknown as Record<string, unknown>)[c] = records.get(c) ?? {};
  return w;
}

/** Apply incremental changes to a world (client pull). */
export function applyChanges(w: World, changes: EntityChange[]): World {
  if (!changes.length) return w;
  const next: World = { ...w };
  const touched = new Set<string>();
  for (const ch of changes) {
    const c = ch.collection;
    if (c === 'settings') {
      if (!ch.deleted && (SETTING_IDS as string[]).includes(ch.id)) (next as unknown as Record<string, unknown>)[ch.id] = ch.data;
      continue;
    }
    if ((RECORD_COLLECTIONS as string[]).includes(c)) {
      const rc = c as RecordCollection;
      const rec = { ...(next[rc] as Record<string, unknown>) };
      if (ch.deleted) delete rec[ch.id]; else rec[ch.id] = ch.data;
      (next as unknown as Record<string, unknown>)[rc] = rec;
      continue;
    }
    const ac = c as ArrayCollection;
    const list = (touched.has(ac) ? next[ac] : [...(next[ac] as unknown as Record<string, unknown>[])]) as unknown as Record<string, unknown>[];
    touched.add(ac);
    const i = list.findIndex((e) => idOf(ac, e) === ch.id);
    if (ch.deleted) { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = ch.data as Record<string, unknown>;
    else list.unshift(ch.data as Record<string, unknown>);
    (next as unknown as Record<string, unknown>)[ac] = list;
  }
  for (const ac of touched) (next as unknown as Record<string, unknown>)[ac] = sortCollection(ac as ArrayCollection, next[ac as ArrayCollection] as never[]);
  return next;
}

/** Stable display order: newest first for operational records, seed order for reference data. */
function sortCollection<T>(c: ArrayCollection, list: T[]): T[] {
  const by = (f: string) => [...list].sort((a, b) => String((b as Record<string, unknown>)[f] ?? '').localeCompare(String((a as Record<string, unknown>)[f] ?? '')));
  switch (c) {
    case 'allocationRequests': return by('requestedAt');
    case 'allocations': return by('createdAt');
    case 'deliveries': return by('createdAt');
    case 'reports': return by('submittedAt');
    case 'decisions': return by('at');
    case 'inventoryLedger': return by('at');
    case 'depotStock': return [...list].sort((a, b) => String((a as Record<string, unknown>).key).localeCompare(String((b as Record<string, unknown>).key)));
    case 'communities': return [...list].sort((a, b) => ((a as unknown as Community).name).localeCompare((b as unknown as Community).name));
    default: return list;
  }
}
