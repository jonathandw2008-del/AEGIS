/**
 * OIDC sign-in (Authorization Code + PKCE) against the AEGIS identity provider (Keycloak in the local stack).
 * Only used in server mode; demo mode keeps the simulated sign-in on the access page.
 */
import { UserManager, WebStorageStateStore, type User } from 'oidc-client-ts';

const authority = import.meta.env.VITE_OIDC_AUTHORITY ?? '';
const clientId = import.meta.env.VITE_OIDC_CLIENT_ID ?? 'aegis-web';
const enabled = (import.meta.env.VITE_USE_MOCK_API ?? 'true') === 'false' && !!authority;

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
    automaticSilentRenew: true,
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  });
  return manager;
}

export const ssoEnabled = () => enabled;

export async function getAccessToken(): Promise<string | null> {
  const m = um();
  if (!m) return null;
  const u = await m.getUser();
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
  await m.removeUser();
  await m.signoutRedirect().catch(() => undefined);
}
