/**
 * OIDC sign-in (Authorization Code + PKCE) against the AEGIS identity provider (Keycloak in the local stack).
 * Only used in server mode; demo mode keeps the simulated sign-in on the access page.
 */
import { User, UserManager, WebStorageStateStore } from 'oidc-client-ts';

const authority = import.meta.env.VITE_OIDC_AUTHORITY ?? '';
const clientId = import.meta.env.VITE_OIDC_CLIENT_ID ?? 'aegis-web';
const enabled = (import.meta.env.VITE_USE_MOCK_API ?? 'true') === 'false' && !!authority;
const apiBase = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
/** Set while the session came from a password-confirmed account switch: it is renewed through the API, not by this client. */
const SWITCHED = 'aegis.switchedSession';
const isSwitched = () => typeof window !== 'undefined' && window.sessionStorage.getItem(SWITCHED) === '1';

let manager: UserManager | null = null;
function um(): UserManager | null {
  if (!enabled || typeof window === 'undefined') return null;
  manager ??= new UserManager({
    authority,
    client_id: clientId,
    redirect_uri: `${window.location.origin}/access/callback`,
    post_logout_redirect_uri: `${window.location.origin}/access`,
    response_type: 'code',
    scope: 'openid profile email',
    automaticSilentRenew: !isSwitched(),
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  });
  return manager;
}

export const ssoEnabled = () => enabled;

let renewing: Promise<User | null> | null = null;
/** Renew a switched session through the API (single flight). */
async function renewSwitched(m: UserManager, u: User): Promise<User | null> {
  renewing ??= (async () => {
    try {
      const res = await fetch(`${apiBase}/auth/refresh`, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: u.refresh_token }) });
      if (!res.ok) return null;
      return await storeSession(m, ((await res.json()) as { tokens: SwitchTokens }).tokens);
    } catch { return null; } finally { renewing = null; }
  })();
  return renewing;
}

export async function getAccessToken(): Promise<string | null> {
  const m = um();
  if (!m) return null;
  let u = await m.getUser();
  if (u && isSwitched() && u.refresh_token && (u.expires_in ?? 0) < 60) u = await renewSwitched(m, u);
  if (!u || u.expired) return null;
  return u.access_token;
}

export async function signInRedirect(next?: string) {
  const m = um();
  if (!m) return;
  await m.signinRedirect({ state: { next: next ?? '/dashboard' } });
}

/** Completes the redirect; returns the post-login path. */
export async function completeSignIn(): Promise<{ user: User; next: string }> {
  const m = um();
  if (!m) throw new Error('Single sign-on is not configured.');
  const user = await m.signinRedirectCallback();
  window.sessionStorage.removeItem(SWITCHED);
  const next = (user.state as { next?: string } | undefined)?.next ?? '/dashboard';
  return { user, next };
}

export async function currentUser(): Promise<User | null> {
  const m = um();
  return m ? m.getUser() : null;
}

export async function signOutRedirect() {
  const m = um();
  if (!m) return;
  if (isSwitched()) {
    // End the switched session at the identity provider (its tokens belong to the switch client).
    const u = await m.getUser();
    if (u?.refresh_token) await fetch(`${apiBase}/auth/session/end`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: u.refresh_token }) }).catch(() => undefined);
    window.sessionStorage.removeItem(SWITCHED);
  }
  await m.removeUser();
  await m.signoutRedirect().catch(() => undefined);
}

/** Tokens issued by the API's password-confirmed account switch (POST /auth/switch). */
export interface SwitchTokens { access_token: string; refresh_token?: string; id_token?: string; expires_in: number; token_type: string; scope?: string }

const claimsOf = (jwt: string | undefined): Record<string, unknown> => {
  try { return jwt ? JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown> : {}; } catch { return {}; }
};

/**
 * Replaces the signed-in OIDC session with the one the API issued after verifying the selected account's password.
 * The previous session's tokens are discarded from this tab; the new session is renewed through POST /auth/refresh.
 */
export async function adoptSwitchedSession(t: SwitchTokens) {
  const m = um();
  if (!m) throw new Error('Single sign-on is not configured.');
  // The browser client cannot refresh tokens issued to the switch client: stop its renewal and renew through the API.
  m.stopSilentRenew();
  // Switching again: end the previous switched session at the identity provider.
  const prev = isSwitched() ? await m.getUser() : null;
  if (prev?.refresh_token) void fetch(`${apiBase}/auth/session/end`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: prev.refresh_token }) }).catch(() => undefined);
  window.sessionStorage.setItem(SWITCHED, '1');
  await storeSession(m, t);
}

async function storeSession(m: UserManager, t: SwitchTokens): Promise<User> {
  const claims = claimsOf(t.id_token ?? t.access_token);
  const user = new User({
    access_token: t.access_token, refresh_token: t.refresh_token, id_token: t.id_token, token_type: t.token_type, scope: t.scope,
    profile: { ...claims, sub: String(claims.sub ?? ''), iss: String(claims.iss ?? authority), aud: String(claims.aud ?? clientId), exp: Number(claims.exp ?? 0), iat: Number(claims.iat ?? 0) },
    expires_at: Math.floor(Date.now() / 1000) + t.expires_in,
  });
  await m.storeUser(user);
  await m.events.load(user, false);
  return user;
}
