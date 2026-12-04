import type { FastifyReply, FastifyRequest } from 'fastify';
import { PERMISSION_LABELS, ROLES, hasPermission, type Permission } from '@aegis/core/auth/roles';
import { SYSTEM, setContext, type Sql } from '@aegis/db/client';
import { appendAudit } from '@aegis/db/worldStore';

/**
 * Route-level permission check (for endpoints that are not engine commands). Denials return 403 and are
 * written to the audit trail, exactly like denied commands.
 */
export async function requirePermission(sql: Sql, req: FastifyRequest, reply: FastifyReply, perm: Permission): Promise<boolean> {
  const a = req.actor;
  if (a && hasPermission(a.roleId, perm)) return true;
  const error = a ? `The ${ROLES[a.roleId].label} role cannot ${PERMISSION_LABELS[perm].charAt(0).toLowerCase()}${PERMISSION_LABELS[perm].slice(1)}.` : 'Sign in required.';
  if (a) {
    await sql.begin(async (tx) => {
      await setContext(tx, SYSTEM);
      await appendAudit(tx, [{ action: 'Access denied', entityType: 'access', entityId: perm, summary: `${PERMISSION_LABELS[perm]} (${req.method} ${req.routeOptions.url}): ${error}` }], { actor: a.name, actorId: a.id, deviceId: null });
    }).catch(() => undefined);
  }
  await reply.code(a ? 403 : 401).send({ error, permission: perm });
  return false;
}
