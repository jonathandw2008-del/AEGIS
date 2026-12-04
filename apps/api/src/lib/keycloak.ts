/**
 * Identity-provider administration (Keycloak Admin REST API). The AEGIS database stays authoritative for role, zones
 * and status (re-checked on every request); Keycloak holds credentials, hashed with its own password hashing
 * (PBKDF2 by default). Passwords handled here are never logged, stored by AEGIS or written to audit entries.
 */
import { randomBytes } from 'node:crypto';
import type { Config } from '../config';

export interface IdpOperator { email: string; name: string; roleId: string; zones: string[]; status: string; operatorId: string }

export interface IdpSync {
  /** Admin access to the identity provider is configured. */
  readonly enabled: boolean;
  /** Best-effort: mirror role, zones and enabled state (suspension also ends sessions). */
  syncOperator(op: { email: string; roleId: string; zones: string[]; status: string }): Promise<void>;
  /** Create the user if missing (no password), or update profile/attributes. Returns the Keycloak user id and whether it was created. */
  ensureUser(op: IdpOperator): Promise<{ id: string; created: boolean }>;
  /** Set a password. `temporary` forces a password change at the next sign-in. */
  setPassword(userId: string, password: string, temporary: boolean): Promise<void>;
  /** Issue a one-time temporary password (forced change at next sign-in) and end existing sessions. */
  issueTemporaryPassword(op: IdpOperator): Promise<string>;
  /** Delete a user by email (retired demo accounts). Returns true when a user was removed. */
  deleteUserByEmail(email: string): Promise<boolean>;
}

/** 20 random characters with guaranteed upper, lower, digit and symbol. */
export function generateTemporaryPassword(): string {
  const core = randomBytes(15).toString('base64url').replace(/[-_]/g, 'x');
  return `${core}A9#`.split('').sort(() => (randomBytes(1)[0] & 1 ? 1 : -1)).join('');
}

const NOT_CONFIGURED = 'Identity provider admin access is not configured (KEYCLOAK_ADMIN_URL / KEYCLOAK_ADMIN_PASSWORD).';

export function createIdpSync(cfg: Config['keycloakAdmin'], log: (msg: string) => void): IdpSync {
  if (!cfg) {
    const fail = async () => { throw new Error(NOT_CONFIGURED); };
    return { enabled: false, syncOperator: async () => undefined, ensureUser: fail, setPassword: fail, issueTemporaryPassword: fail, deleteUserByEmail: fail };
  }
  const token = async () => {
    const res = await fetch(`${cfg.url}/realms/master/protocol/openid-connect/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: cfg.user, password: cfg.password }),
    });
    if (!res.ok) throw new Error(`Keycloak admin login failed (${res.status})`);
    return ((await res.json()) as { access_token: string }).access_token;
  };
  const base = `${cfg.url}/admin/realms/${cfg.realm}/users`;
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
    if (!res.ok && res.status !== 404) throw new Error(`Keycloak ${init.method ?? 'GET'} ${path.split('?')[0] || '/'} failed (${res.status})`);
    return res;
  };
  type KcUser = { id: string; attributes?: Record<string, string[]> };
  const find = async (email: string): Promise<KcUser | undefined> =>
    ((await (await call(`?email=${encodeURIComponent(email)}&exact=true`)).json()) as KcUser[])[0];
  const profile = (op: IdpOperator, u?: KcUser) => {
    const [firstName, ...rest] = op.name.split(' ');
    return {
      username: op.email, email: op.email, emailVerified: true, enabled: op.status === 'active', firstName, lastName: rest.join(' ') || firstName,
      attributes: { ...(u?.attributes ?? {}), aegis_role: [op.roleId], aegis_zones: op.zones, operator_id: [op.operatorId] },
    };
  };

  const api: IdpSync = {
    enabled: true,
    async syncOperator(op) {
      try {
        const u = await find(op.email);
        if (!u) return;
        await call(`/${u.id}`, { method: 'PUT', body: JSON.stringify({ enabled: op.status === 'active', attributes: { ...(u.attributes ?? {}), aegis_role: [op.roleId], aegis_zones: op.zones } }) });
        if (op.status !== 'active') await call(`/${u.id}/logout`, { method: 'POST' });
      } catch (e) {
        log(`identity provider sync failed: ${e instanceof Error ? e.message : e}`);
      }
    },
    async ensureUser(op) {
      const u = await find(op.email);
      if (u) {
        await call(`/${u.id}`, { method: 'PUT', body: JSON.stringify(profile(op, u)) });
        return { id: u.id, created: false };
      }
      await call('', { method: 'POST', body: JSON.stringify(profile(op)) });
      const created = await find(op.email);
      if (!created) throw new Error('Keycloak user was not created');
      return { id: created.id, created: true };
    },
    async setPassword(userId, password, temporary) {
      await call(`/${userId}/reset-password`, { method: 'PUT', body: JSON.stringify({ type: 'password', value: password, temporary }) });
    },
    async issueTemporaryPassword(op) {
      const { id } = await api.ensureUser(op);
      const pw = generateTemporaryPassword();
      await api.setPassword(id, pw, true);
      await call(`/${id}/logout`, { method: 'POST' });
      return pw;
    },
    async deleteUserByEmail(email) {
      const u = await find(email);
      if (!u) return false;
      await call(`/${u.id}`, { method: 'DELETE' });
      return true;
    },
  };
  return api;
}
