/**
 * Keeps the identity provider in step with AEGIS operator records (best-effort; the AEGIS database stays
 * authoritative and is re-checked on every request). Suspension disables the Keycloak user and ends sessions.
 */
import type { Config } from '../config';

export interface IdpSync { syncOperator(op: { email: string; roleId: string; zones: string[]; status: string }): Promise<void> }

export function createIdpSync(cfg: Config['keycloakAdmin'], log: (msg: string) => void): IdpSync {
  if (!cfg) return { syncOperator: async () => undefined };
  const token = async () => {
    const res = await fetch(`${cfg.url}/realms/master/protocol/openid-connect/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: cfg.user, password: cfg.password }),
    });
    if (!res.ok) throw new Error(`Keycloak admin login failed (${res.status})`);
    return ((await res.json()) as { access_token: string }).access_token;
  };
  return {
    async syncOperator(op) {
      try {
        const t = await token();
        const base = `${cfg.url}/admin/realms/${cfg.realm}/users`;
        const auth = { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' };
        const users = (await (await fetch(`${base}?email=${encodeURIComponent(op.email)}&exact=true`, { headers: auth })).json()) as { id: string; attributes?: Record<string, string[]> }[];
        const u = users[0];
        if (!u) return;
        await fetch(`${base}/${u.id}`, {
          method: 'PUT', headers: auth,
          body: JSON.stringify({ enabled: op.status === 'active', attributes: { ...(u.attributes ?? {}), aegis_role: [op.roleId], aegis_zones: op.zones } }),
        });
        if (op.status !== 'active') await fetch(`${base}/${u.id}/logout`, { method: 'POST', headers: auth });
      } catch (e) {
        log(`identity provider sync failed: ${e instanceof Error ? e.message : e}`);
      }
    },
  };
}
