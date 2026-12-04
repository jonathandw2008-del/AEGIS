/**
 * Server mode: field evidence files. Attached files are kept in IndexedDB until they are uploaded, so evidence
 * captured offline survives reloads; uploads happen during sync, before the report that references them.
 */
import Dexie, { type Table } from 'dexie';
import { apiFetch, API_CONFIG } from './api';
import { getAccessToken } from './authClient';

interface Blob_ { evidenceId: string; communityId: string; file: Blob; mime: string; size: number; storageId?: string; createdAt: string }

class EvidenceDB extends Dexie {
  blobs!: Table<Blob_, string>;
  constructor() {
    super('aegis-evidence');
    this.version(1).stores({ blobs: 'evidenceId' });
  }
}
const db = new EvidenceDB();

export const UPLOADABLE = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Keep a file for later upload (works offline). */
export async function queueEvidence(evidenceId: string, communityId: string, file: File) {
  if (!UPLOADABLE.includes(file.type) || file.size > MAX_UPLOAD_BYTES) return false;
  await db.blobs.put({ evidenceId, communityId, file, mime: file.type, size: file.size, createdAt: new Date().toISOString() });
  return true;
}

export async function discardEvidence(evidenceId: string) { await db.blobs.delete(evidenceId); }

async function sha256(b: Blob) {
  const d = await crypto.subtle.digest('SHA-256', await b.arrayBuffer());
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Upload every pending file; returns evidenceId → storageId for everything uploaded so far. */
export async function flushEvidence(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const b of await db.blobs.toArray()) {
    if (b.storageId) { out[b.evidenceId] = b.storageId; continue; }
    try {
      const { id, uploadUrl } = await apiFetch<{ id: string; uploadUrl: string }>('/evidence/upload-url', {
        method: 'POST', body: JSON.stringify({ communityId: b.communityId, mime: b.mime, size: b.size, sha256: await sha256(b.file) }),
      });
      // Direct-to-storage upload; fall back to the API proxy if the storage endpoint is not reachable from the browser.
      const direct = await fetch(uploadUrl, { method: 'PUT', body: b.file, headers: { 'Content-Type': b.mime } }).then((r) => r.ok).catch(() => false);
      if (!direct) {
        const token = await getAccessToken();
        const r = await fetch(`${API_CONFIG.baseUrl}/evidence/${id}/content`, { method: 'PUT', body: b.file, headers: { 'Content-Type': b.mime, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
        if (!r.ok) continue;
      }
      await db.blobs.update(b.evidenceId, { storageId: id });
      out[b.evidenceId] = id;
    } catch { /* retry on next sync */ }
  }
  return out;
}

/** Forget uploaded files once the report referencing them has synced. */
export async function pruneUploaded(evidenceIds: string[]) {
  await db.blobs.bulkDelete(evidenceIds);
}

export async function evidenceDownloadUrl(storageId: string) {
  return (await apiFetch<{ url: string }>(`/evidence/${storageId}/url`)).url;
}
