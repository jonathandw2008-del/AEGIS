/**
 * Default account provisioning (development / controlled demonstrations).
 *
 * Idempotent: creates any missing default account in the AEGIS database (operator + region) and in the identity
 * provider (password from DEMO_PASSWORD_* env, hashed by Keycloak). Existing accounts are left untouched unless
 * `reset` is set, which restores their name, role, region, active status and development password. Accounts from
 * retired demo directories are removed. Passwords are never logged or returned.
 *
 * Guard: requires AEGIS_DEMO_ACCOUNTS=true, and refuses AEGIS_MODE=production unless
 * AEGIS_ALLOW_DEMO_ACCOUNTS_IN_PRODUCTION=true.
 */
import { DEMO_OPERATORS, DEMO_PASSWORD_ENV, RETIRED_DEMO_ACCOUNTS } from '@aegis/core/auth/roles';
import { setContext, SYSTEM, type Sql } from '@aegis/db/client';
import { appendAudit } from '@aegis/db/worldStore';
import type { IdpSync } from './keycloak';

export interface ProvisionResult { created: string[]; restored: string[]; unchanged: string[]; retired: string[]; idp: 'synced' | 'skipped'; warnings: string[] }

export function demoProvisioningAllowed(env: NodeJS.ProcessEnv, mode: 'demo' | 'production'): { ok: true } | { ok: false; reason: string } {
  if (env.AEGIS_DEMO_ACCOUNTS !== 'true') return { ok: false, reason: 'AEGIS_DEMO_ACCOUNTS is not "true"' };
  if (mode === 'production' && env.AEGIS_ALLOW_DEMO_ACCOUNTS_IN_PRODUCTION !== 'true')
    return { ok: false, reason: 'AEGIS_MODE=production (set AEGIS_ALLOW_DEMO_ACCOUNTS_IN_PRODUCTION=true only for a controlled demonstration)' };
  return { ok: true };
}

export async function provisionDemoAccounts(sql: Sql, idp: IdpSync, env: NodeJS.ProcessEnv, opts: { reset?: boolean } = {}): Promise<ProvisionResult> {
  const res: ProvisionResult = { created: [], restored: [], unchanged: [], retired: [], idp: idp.enabled ? 'synced' : 'skipped', warnings: [] };

  await sql.begin(async (tx) => {
    await setContext(tx, SYSTEM);
    await tx`select pg_advisory_xact_lock(42)`;
    for (const r of RETIRED_DEMO_ACCOUNTS) {
      const del = await tx`delete from operators where id = ${r.id} or email = ${r.email}`;
      if (del.count) res.retired.push(r.email);
    }
    for (const op of DEMO_OPERATORS) {
      const [existing] = await tx<{ id: string }[]>`select id from operators where id = ${op.id} or lower(email) = ${op.email}`;
      if (existing && existing.id !== op.id) { res.warnings.push(`${op.email} belongs to another operator (${existing.id}); left unchanged`); continue; }
      if (existing && !opts.reset) { res.unchanged.push(op.email); continue; }
      await tx`
        insert into operators (id, name, email, role, status, availability)
        values (${op.id}, ${op.name}, ${op.email}, ${op.roleId}, 'active', 'available')
        on conflict (id) do update set name = excluded.name, email = excluded.email, role = excluded.role, status = 'active',
          version = operators.version + 1, updated_at = now()`;
      await tx`delete from operator_zones where operator_id = ${op.id}`;
      if (op.zones.length) await tx`insert into operator_zones ${tx(op.zones.map((z) => ({ operator_id: op.id, region: z })), 'operator_id', 'region')}`;
      (existing ? res.restored : res.created).push(op.email);
    }
    if (res.created.length || res.restored.length || res.retired.length) {
      await tx`select nextval('world_seq')`;
      await appendAudit(tx, [{
        action: opts.reset ? 'Default accounts reset' : 'Default accounts provisioned', entityType: 'operator', entityId: 'default-accounts',
        summary: [res.created.length && `created ${res.created.join(', ')}`, res.restored.length && `restored ${res.restored.join(', ')}`, res.retired.length && `retired ${res.retired.join(', ')}`].filter(Boolean).join('; '),
      }], { actor: 'System provisioning', actorId: null, deviceId: 'server' });
    }
  });

  if (!idp.enabled) { res.warnings.push('identity provider admin access not configured: database accounts only'); return res; }
  for (const r of RETIRED_DEMO_ACCOUNTS) {
    try { if (await idp.deleteUserByEmail(r.email) && !res.retired.includes(r.email)) res.retired.push(r.email); }
    catch (e) { res.warnings.push(`could not remove ${r.email} from the identity provider: ${(e as Error).message}`); }
  }
  for (const op of DEMO_OPERATORS) {
    if (res.warnings.some((w) => w.startsWith(op.email))) continue;
    const password = env[DEMO_PASSWORD_ENV[op.id]];
    try {
      const user = await idp.ensureUser({ email: op.email, name: op.name, roleId: op.roleId, zones: op.zones, status: 'active', operatorId: op.id });
      if (user.created || opts.reset) {
        if (!password) { res.warnings.push(`${DEMO_PASSWORD_ENV[op.id]} is not set: ${op.email} has no password (use Reset credentials)`); continue; }
        await idp.setPassword(user.id, password, false);
        if (user.created && !res.created.includes(op.email)) res.created.push(op.email);
      }
    } catch (e) {
      res.warnings.push(`identity provider: ${op.email}: ${(e as Error).message}`);
    }
  }
  return res;
}
