import Dexie, { type Table } from 'dexie';
import type { StateStorage } from 'zustand/middleware';

/**
 * Local IndexedDB database (Dexie).
 *  - kv:     persisted application state (offline cache of every module)
 *  - remote: SIMULATED sync endpoint ("HQ server") with per-entity versions, used for conflict detection.
 *            There is no real backend; replace syncService.pushToServer with an API call to go live.
 */
export interface KvRow { key: string; value: string; updatedAt: string }
export interface RemoteRow { key: string; version: number; value: unknown; by: string; at: string }

class AegisDB extends Dexie {
  kv!: Table<KvRow, string>;
  remote!: Table<RemoteRow, string>;
  constructor() {
    super('aegis-offline');
    this.version(1).stores({ kv: 'key', remote: 'key' });
  }
}

export const db = new AegisDB();

let idbOk: boolean | null = null;
async function idbAvailable() {
  if (idbOk !== null) return idbOk;
  try {
    if (typeof indexedDB === 'undefined') return (idbOk = false);
    await db.open();
    idbOk = true;
  } catch {
    idbOk = false;
  }
  return idbOk;
}

const pending = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
async function flush() {
  timer = null;
  const rows = [...pending.entries()];
  pending.clear();
  if (!rows.length) return;
  const ok = await idbAvailable();
  const now = new Date().toISOString();
  for (const [key, value] of rows) {
    if (ok) await db.kv.put({ key, value, updatedAt: now });
    else try { localStorage.setItem(key, value); } catch { /* quota */ }
  }
}
/**
 * IndexedDB writes are async and may not finish while a page unloads. Unflushed writes are
 * journalled synchronously to localStorage at pagehide; the next getItem prefers the journal.
 */
const JOURNAL = (key: string) => `${key}::unflushed`;
function journalPending() {
  for (const [key, value] of pending) {
    try { localStorage.setItem(JOURNAL(key), value); } catch { /* quota: fall back to async flush only */ }
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { journalPending(); void flush(); });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flush());
}

/** zustand persist storage backed by IndexedDB (falls back to localStorage). Writes are debounced. */
export const dexieStorage: StateStorage = {
  async getItem(name) {
    if (pending.has(name)) return pending.get(name)!;
    const journalled = localStorage.getItem(JOURNAL(name));
    if (journalled) {
      localStorage.removeItem(JOURNAL(name));
      if (await idbAvailable()) await db.kv.put({ key: name, value: journalled, updatedAt: new Date().toISOString() });
      else try { localStorage.setItem(name, journalled); } catch { /* quota */ }
      return journalled;
    }
    if (await idbAvailable()) {
      const row = await db.kv.get(name);
      if (row) return row.value;
      // One-time migration from the earlier localStorage persistence.
      const legacy = localStorage.getItem(name);
      if (legacy) { await db.kv.put({ key: name, value: legacy, updatedAt: new Date().toISOString() }); localStorage.removeItem(name); }
      return legacy;
    }
    return localStorage.getItem(name);
  },
  setItem(name, value) {
    pending.set(name, value);
    if (!timer) timer = setTimeout(() => void flush(), 250);
  },
  async removeItem(name) {
    pending.delete(name);
    localStorage.removeItem(JOURNAL(name));
    if (await idbAvailable()) await db.kv.delete(name);
    localStorage.removeItem(name);
  },
};

export async function storageInfo() {
  const ok = await idbAvailable();
  if (!ok) return { engine: 'localStorage', bytes: Object.keys(localStorage).reduce((s, k) => s + (localStorage.getItem(k)?.length ?? 0), 0), remoteRows: 0 };
  const rows = await db.kv.toArray();
  return { engine: 'IndexedDB (Dexie)', bytes: rows.reduce((s, r) => s + r.value.length, 0), remoteRows: await db.remote.count() };
}
