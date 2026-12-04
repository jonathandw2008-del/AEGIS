import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { buildScope } from '@aegis/core/auth/scope';
import { hasPermission } from '@aegis/core/auth/roles';
import { withContext, type Sql } from '@aegis/db/client';
import { loadWorld } from '@aegis/db/worldStore';
import { dbContextFor } from '../lib/commands';
import { requirePermission } from '../lib/guard';
import { EVIDENCE_MIME, MAX_EVIDENCE_BYTES, type Storage } from '../lib/storage';

const uploadSchema = z.object({
  communityId: z.string().min(1).max(80),
  mime: z.enum(EVIDENCE_MIME as [string, ...string[]]),
  size: z.number().int().min(1).max(MAX_EVIDENCE_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

/**
 * Field evidence. The browser asks for a short-lived presigned PUT URL scoped to one object and uploads
 * directly to S3-compatible storage; if direct upload is not possible it falls back to PUT /evidence/:id/content.
 */
export function registerEvidenceRoutes(app: FastifyInstance, { sql, storage }: { sql: Sql; storage: Storage | null }) {
  app.addContentTypeParser(EVIDENCE_MIME, { parseAs: 'buffer', bodyLimit: MAX_EVIDENCE_BYTES }, (_req, body, done) => done(null, body));

  app.post('/evidence/upload-url', async (req, reply) => {
    if (!storage) return reply.code(503).send({ error: 'Evidence storage is not configured.' });
    if (!(await requirePermission(sql, req, reply, 'report.submit'))) return;
    const p = uploadSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'Invalid upload request', issues: p.error.issues });
    const actor = req.actor!;
    const id = randomUUID();
    const key = `evidence/${p.data.communityId}/${id}`;
    const ok = await withContext(sql, dbContextFor(actor), async (tx) => {
      const world = await loadWorld(tx);
      const c = world.communities.find((x) => x.id === p.data.communityId);
      if (!c || !buildScope(actor.roleId, actor.zones as never, world.communities, world.deliveries).inScope(c.id)) return false;
      await tx`insert into evidence (id, community_id, region, s3_key, mime, size_bytes, sha256, uploaded_by) values (${id}, ${c.id}, ${c.region}, ${key}, ${p.data.mime}, ${p.data.size}, ${p.data.sha256 ?? null}, ${actor.id})`;
      return true;
    });
    if (!ok) return reply.code(403).send({ error: 'That community is outside your assigned zones.' });
    return { id, uploadUrl: await storage.presignPut(key, p.data.mime, p.data.size), expiresIn: 300, maxBytes: MAX_EVIDENCE_BYTES };
  });

  /** Proxied upload (same checks; used when the browser cannot reach storage directly). */
  app.put<{ Params: { id: string } }>('/evidence/:id/content', async (req, reply) => {
    if (!storage) return reply.code(503).send({ error: 'Evidence storage is not configured.' });
    const actor = req.actor!;
    const body = req.body as Buffer;
    const [row] = await withContext(sql, dbContextFor(actor), (tx) => tx<{ s3_key: string; mime: string; size_bytes: number; uploaded_by: string }[]>`select s3_key, mime, size_bytes, uploaded_by from evidence where id = ${req.params.id}`);
    if (!row || row.uploaded_by !== actor.id) return reply.code(404).send({ error: 'Upload not found.' });
    if (!Buffer.isBuffer(body) || body.length !== row.size_bytes || req.headers['content-type'] !== row.mime) return reply.code(400).send({ error: 'Content does not match the upload request.' });
    await storage.put(row.s3_key, body, row.mime);
    return { ok: true };
  });

  /** Short-lived download link (row-level security decides visibility). */
  app.get<{ Params: { id: string } }>('/evidence/:id/url', async (req, reply) => {
    if (!storage) return reply.code(503).send({ error: 'Evidence storage is not configured.' });
    const [row] = await withContext(sql, dbContextFor(req.actor!), (tx) => tx<{ s3_key: string }[]>`select s3_key from evidence where id = ${req.params.id}`);
    if (!row) return reply.code(404).send({ error: 'Evidence not found.' });
    if (!(await storage.head(row.s3_key))) return reply.code(404).send({ error: 'Evidence has not been uploaded yet.' });
    return { url: await storage.presignGet(row.s3_key), expiresIn: 300 };
  });

  app.get<{ Params: { id: string } }>('/evidence/:id', async (req, reply) => {
    const [row] = await withContext(sql, dbContextFor(req.actor!), (tx) => tx`select id, report_id, community_id, mime, size_bytes, sha256, status, uploaded_by, created_at from evidence where id = ${req.params.id}`);
    if (!row) return reply.code(404).send({ error: 'Evidence not found.' });
    return { ...row, canDownload: hasPermission(req.actor!.roleId, 'view.global') || req.actor!.roleId === 'coordinator' };
  });
}
