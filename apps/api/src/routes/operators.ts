import type { FastifyInstance } from 'fastify';
import { SYSTEM, setContext, withContext, type Sql } from '@aegis/db/client';
import { appendAudit, loadOperators } from '@aegis/db/worldStore';
import { requirePermission } from '../lib/guard';
import type { IdpSync } from '../lib/keycloak';

/**
 * Account administration that touches credentials (administrators only).
 * POST /operators/:id/reset-credentials issues a ONE-TIME temporary password through the identity provider: Keycloak
 * stores it hashed and forces the operator to choose a new password at the next sign-in; existing sessions end.
 * The temporary password is returned once in this response (Cache-Control: no-store) and is never stored by AEGIS,
 * logged or written to the audit trail.
 */
export function registerOperatorRoutes(app: FastifyInstance, { sql, idp }: { sql: Sql; idp: IdpSync }) {
  app.post<{ Params: { id: string } }>('/operators/:id/reset-credentials', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await requirePermission(sql, req, reply, 'operators.manage'))) return;
    if (!idp.enabled) return reply.code(503).send({ error: 'Credential reset needs identity-provider admin access (KEYCLOAK_ADMIN_URL / KEYCLOAK_ADMIN_PASSWORD).' });
    const op = (await withContext(sql, SYSTEM, (tx) => loadOperators(tx))).find((o) => o.id === req.params.id);
    if (!op) return reply.code(404).send({ error: 'Operator not found.' });
    if (op.status !== 'active') return reply.code(422).send({ error: `${op.name} is suspended. Reactivate the account before issuing credentials.` });
    let temporaryPassword: string;
    try {
      temporaryPassword = await idp.issueTemporaryPassword({ email: op.email, name: op.name, roleId: op.roleId, zones: op.zones, status: op.status, operatorId: op.id });
    } catch (e) {
      req.log.warn(`credential reset failed for ${op.id}: ${e instanceof Error ? e.message : e}`);
      return reply.code(502).send({ error: 'The identity provider could not reset this account. Try again shortly.' });
    }
    await sql.begin(async (tx) => {
      await setContext(tx, SYSTEM);
      await appendAudit(tx, [{ action: 'Credentials reset', entityType: 'operator', entityId: op.id, summary: `${op.name}: temporary password issued; change required at next sign-in; sessions ended` }], { actor: req.actor!.name, actorId: req.actor!.id, deviceId: null });
    });
    reply.header('Cache-Control', 'no-store');
    return { operatorId: op.id, email: op.email, temporaryPassword, mustChangeAtNextSignIn: true };
  });
}
