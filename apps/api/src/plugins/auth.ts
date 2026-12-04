/**
 * Authentication. Verifies the OIDC access token (signature via the issuer's JWKS, issuer, audience, expiry),
 * then resolves the AEGIS operator. The operator row is authoritative for role, zones and suspension, so an
 * administrator's change applies on the very next request — not when the token expires.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { RoleId } from '@aegis/core/auth/roles';
import { SYSTEM, setContext, type Sql } from '@aegis/db/client';
import type { Config } from '../config';
import type { Actor } from '../lib/commands';

declare module 'fastify' {
  interface FastifyRequest { actor: Actor | null }
}

export interface AuthOptions { sql: Sql; config: Config }

type OperatorRow = { id: string; name: string; email: string; role: RoleId; status: 'active' | 'suspended'; keycloak_sub: string | null; zones: string[] };

async function findOperator(sql: Sql, by: { sub?: string; email?: string; id?: string }): Promise<OperatorRow | null> {
  return sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    const rows = await tx<OperatorRow[]>`
      select o.id, o.name, o.email, o.role, o.status, o.keycloak_sub,
        coalesce(array_agg(z.region) filter (where z.region is not null), '{}') as zones
      from operators o left join operator_zones z on z.operator_id = o.id
      where ${by.id ? tx`o.id = ${by.id}` : by.sub ? tx`o.keycloak_sub = ${by.sub}` : tx`lower(o.email) = lower(${by.email ?? ''})`}
      group by o.id`;
    return rows[0] ?? null;
  }) as Promise<OperatorRow | null>;
}

export function createAuthenticator({ sql, config }: AuthOptions) {
  let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
  const getJwks = async () => {
    if (jwks || !config.oidc) return jwks;
    const res = await fetch(`${config.oidc.issuer}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error('Identity provider discovery failed');
    const meta = (await res.json()) as { jwks_uri: string };
    jwks = createRemoteJWKSet(new URL(meta.jwks_uri));
    return jwks;
  };

  /** Returns the operator or an error with HTTP status. */
  return async function authenticate(header: string | undefined): Promise<{ actor: Actor } | { status: number; error: string }> {
    if (!header?.startsWith('Bearer ')) return { status: 401, error: 'Sign in required.' };
    const token = header.slice(7).trim();
    let op: OperatorRow | null = null;

    if (config.devTokens && token.startsWith('dev:')) {
      op = await findOperator(sql, { id: token.slice(4) });
    } else {
      if (!config.oidc) return { status: 401, error: 'Token authentication is not configured.' };
      let claims: JWTPayload & { email?: string; email_verified?: boolean; preferred_username?: string };
      try {
        const keys = await getJwks();
        ({ payload: claims } = await jwtVerify(token, keys!, { issuer: config.oidc.issuer, audience: config.oidc.audience }));
      } catch {
        return { status: 401, error: 'Your session has expired or the token is invalid.' };
      }
      op = claims.sub ? await findOperator(sql, { sub: claims.sub }) : null;
      if (!op && claims.email && claims.email_verified !== false) {
        op = await findOperator(sql, { email: claims.email });
        if (op && !op.keycloak_sub && claims.sub) {
          // First sign-in: link the identity-provider subject to the operator record.
          await sql.begin(async (tx) => { await setContext(tx, SYSTEM); await tx`update operators set keycloak_sub = ${claims.sub!} where id = ${op!.id}`; });
        }
      }
    }
    if (!op) return { status: 403, error: 'No AEGIS operator account exists for this identity.' };
    if (op.status === 'suspended') return { status: 403, error: 'Your access has been suspended by an administrator.' };
    if (op.role === 'coordinator' && !op.zones.length) return { status: 403, error: 'No operational zones are assigned to this coordinator yet.' };
    return { actor: { id: op.id, name: op.name, roleId: op.role, zones: op.zones } };
  };
}

export function registerAuth(app: FastifyInstance, opts: AuthOptions) {
  const authenticate = createAuthenticator(opts);
  app.decorateRequest('actor', null);
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    const route = req.routeOptions.config as { public?: boolean } | undefined;
    if (route?.public || req.method === 'OPTIONS') return;
    const res = await authenticate(req.headers.authorization);
    if ('error' in res) return reply.code(res.status).send({ error: res.error });
    req.actor = res.actor;
  });
}
