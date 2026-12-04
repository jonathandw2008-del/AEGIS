import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SYSTEM, setContext, withContext, type Sql } from '@aegis/db/client';
import { appendAudit, loadOperators } from '@aegis/db/worldStore';
import { DEMO_OPERATORS, ROLES } from '@aegis/core/auth/roles';
import type { Config } from '../config';
import { createAuthenticator } from '../plugins/auth';

/** Tokens returned by the identity provider for a successful password check. */
export interface TokenSet { access_token: string; refresh_token?: string; id_token?: string; expires_in: number; token_type: string; scope?: string }
/** Checks a password with the identity provider: tokens on success, `invalid` for wrong credentials; throws if the provider is unreachable. */
export type PasswordGrant = (email: string, password: string) => Promise<{ ok: true; tokens: TokenSet } | { ok: false; reason: 'invalid' | 'setup_required' }>;
/** Renews (`refresh`) or ends (`end`) a switched session with the same identity-provider client. */
export interface SessionGrant { refresh(refreshToken: string): Promise<TokenSet | null>; end(refreshToken: string): Promise<void> }

/** OIDC resource-owner password grant against the configured issuer (Keycloak hashes and checks the password). */
export function createPasswordGrant(config: Config): PasswordGrant | null {
  if (!config.oidc) return null;
  const tokenUrl = `${config.oidc.issuer}/protocol/openid-connect/token`;
  return async (email, password) => {
    const body = new URLSearchParams({ grant_type: 'password', client_id: config.accountSwitch.clientId, username: email, password, scope: 'openid profile email' });
    const res = await fetch(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10_000) });
    if (res.ok) return { ok: true, tokens: (await res.json()) as TokenSet };
    const err = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
    if (res.status === 400 || res.status === 401) {
      if (err.error === 'invalid_grant' && /not fully set up/i.test(err.error_description ?? '')) return { ok: false, reason: 'setup_required' };
      if (err.error === 'invalid_grant') return { ok: false, reason: 'invalid' };
    }
    // Never include the request (it carries the password) in the error.
    throw new Error(`identity provider responded ${res.status}${err.error ? ` (${err.error})` : ''}`);
  };
}

/** Refresh-token grant and session logout for the switch client. */
export function createSessionGrant(config: Config): SessionGrant | null {
  if (!config.oidc) return null;
  const oidc = `${config.oidc.issuer}/protocol/openid-connect`;
  const form = (extra: Record<string, string>) => new URLSearchParams({ client_id: config.accountSwitch.clientId, ...extra });
  return {
    async refresh(refreshToken) {
      const res = await fetch(`${oidc}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'refresh_token', refresh_token: refreshToken }), signal: AbortSignal.timeout(10_000) });
      if (res.ok) return (await res.json()) as TokenSet;
      if (res.status === 400 || res.status === 401) return null;
      throw new Error(`identity provider responded ${res.status}`);
    },
    async end(refreshToken) {
      await fetch(`${oidc}/logout`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ refresh_token: refreshToken }), signal: AbortSignal.timeout(10_000) });
    },
  };
}

const SwitchBody = z.object({ email: z.string().trim().toLowerCase().email().max(254), password: z.string().min(1).max(256) }).strict();
const DEMO_IDS = new Set(DEMO_OPERATORS.map((o) => o.id));

/**
 * Password-confirmed account switching for the default demo accounts.
 *
 *   GET  /auth/switch-accounts  → the active default accounts (name, email, role, districts). Never credentials.
 *   POST /auth/switch           → { email, password }. The API checks the password with the identity provider, confirms the
 *                                 issued token resolves to that operator, audits the switch and returns the new session's
 *                                 tokens (Cache-Control: no-store). A wrong password changes nothing.
 *
 * The password is only forwarded to the identity provider: it is never stored, logged, audited or returned.
 */
export function registerAuthRoutes(app: FastifyInstance, { sql, config, passwordGrant, sessionGrant }: { sql: Sql; config: Config; passwordGrant: PasswordGrant | null; sessionGrant: SessionGrant | null }) {
  const authenticate = createAuthenticator({ sql, config });
  const enabled = () => config.accountSwitch.enabled && !!passwordGrant;

  const switchable = async () => (await withContext(sql, SYSTEM, (tx) => loadOperators(tx))).filter((o) => DEMO_IDS.has(o.id) && o.status === 'active');

  app.get('/auth/switch-accounts', async (req, reply) => {
    if (!enabled()) return reply.code(404).send({ error: 'Account switching is not enabled on this server.' });
    const accounts = (await switchable()).filter((o) => o.id !== req.actor!.id)
      .map((o) => ({ id: o.id, name: o.name, email: o.email, roleId: o.roleId, role: ROLES[o.roleId].label, zones: o.zones }));
    reply.header('Cache-Control', 'no-store');
    return { accounts };
  });

  app.post('/auth/switch', { config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (req) => `switch:${req.ip}` } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!enabled()) return reply.code(404).send({ error: 'Account switching is not enabled on this server.' });
    const parsed = SwitchBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Enter the account email and password.' });
    const { email, password } = parsed.data;
    const from = req.actor!;
    const target = (await switchable()).find((o) => o.email.toLowerCase() === email);
    if (!target) return reply.code(404).send({ error: 'That account is not available for switching.' });
    if (target.id === from.id) return reply.code(422).send({ error: 'You are already signed in to this account.' });

    const audit = (action: string, summary: string) => sql.begin(async (tx) => {
      await setContext(tx, SYSTEM);
      await appendAudit(tx, [{ action, entityType: 'access', entityId: target.id, summary }], { actor: from.name, actorId: from.id, deviceId: null });
    });

    let result: Awaited<ReturnType<PasswordGrant>>;
    try {
      result = await passwordGrant!(target.email, password);
    } catch (e) {
      req.log.warn(`account switch: identity provider unavailable (${e instanceof Error ? e.message : 'error'})`);
      return reply.code(502).send({ error: 'The identity provider could not be reached. Your current session is unchanged.' });
    }
    if (!result.ok) {
      await audit('Account switch failed', `${from.name} → ${target.name}: ${result.reason === 'setup_required' ? 'account must finish password setup' : 'incorrect password'}`);
      return result.reason === 'setup_required'
        ? reply.code(403).send({ error: `${target.name} must set a new password first. Sign out and use "Sign in with AEGIS SSO".` })
        : reply.code(401).send({ error: 'Incorrect password. Your current session is unchanged.' });
    }

    // The issued token must authenticate as exactly the selected operator (same checks as every API request).
    const who = await authenticate(`Bearer ${result.tokens.access_token}`);
    if ('error' in who) return reply.code(who.status).send({ error: who.error });
    if (who.actor.id !== target.id) return reply.code(403).send({ error: 'The identity provider returned a different account. Your current session is unchanged.' });

    await audit('Account switched', `${from.name} (${ROLES[from.roleId].label}) → ${target.name} (${ROLES[target.roleId].label}${target.zones.length ? `, ${target.zones.join(', ')}` : ''}) — password verified by the identity provider`);
    const { access_token, refresh_token, id_token, expires_in, token_type, scope } = result.tokens;
    return {
      operator: { id: target.id, name: target.name, email: target.email, roleId: target.roleId, zones: target.zones },
      tokens: { access_token, refresh_token, id_token, expires_in, token_type, scope },
    };
  });

  const RefreshBody = z.object({ refresh_token: z.string().min(10).max(8192) }).strict();

  // Renew a switched session (its tokens come from the switch client, so the browser's own OIDC client cannot refresh them).
  // Public: the access token may already have expired; the refresh token is the credential and the result must resolve
  // to an active operator.
  app.post('/auth/refresh', { config: { public: true, rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: (req) => `refresh:${req.ip}` } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!enabled() || !sessionGrant) return reply.code(404).send({ error: 'Account switching is not enabled on this server.' });
    const parsed = RefreshBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid request.' });
    let tokens: TokenSet | null;
    try { tokens = await sessionGrant.refresh(parsed.data.refresh_token); } catch { return reply.code(502).send({ error: 'The identity provider could not be reached.' }); }
    if (!tokens) return reply.code(401).send({ error: 'Your session has expired. Sign in again.' });
    const who = await authenticate(`Bearer ${tokens.access_token}`);
    if ('error' in who) return reply.code(who.status).send({ error: who.error });
    const { access_token, refresh_token, id_token, expires_in, token_type, scope } = tokens;
    return { tokens: { access_token, refresh_token, id_token, expires_in, token_type, scope } };
  });

  // End a switched session at the identity provider (sign-out).
  app.post('/auth/session/end', { config: { public: true, rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: (req) => `end:${req.ip}` } } }, async (req, reply) => {
    if (!enabled() || !sessionGrant) return reply.code(404).send({ error: 'Account switching is not enabled on this server.' });
    const parsed = RefreshBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid request.' });
    await sessionGrant.end(parsed.data.refresh_token).catch(() => undefined);
    return reply.code(204).send();
  });
}
