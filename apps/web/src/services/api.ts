/**
 * Backend integration seam.
 *  - Demo mode (default, VITE_USE_MOCK_API=true or no VITE_API_BASE_URL): everything runs on local data;
 *    sign-in is simulated and permissions are checked in the browser only.
 *  - Server mode (VITE_USE_MOCK_API=false + VITE_API_BASE_URL): the AEGIS API is the authority. Every change is
 *    sent as an engine command, re-validated server-side (permissions, zones, versions) and persisted.
 * No secrets are stored in the frontend: the only credential is the short-lived OIDC access token.
 */
import { getAccessToken, signInRedirect } from './authClient';

export const API_CONFIG = {
  baseUrl: (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, ''),
  useMock: (import.meta.env.VITE_USE_MOCK_API ?? 'true') !== 'false',
};
/** True when the app talks to the real AEGIS API. */
export const SERVER_MODE = !API_CONFIG.useMock && !!API_CONFIG.baseUrl;

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(`${API_CONFIG.baseUrl}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (res.status === 401) {
    void signInRedirect();
    throw new ApiError(401, 'Your session has expired. Redirecting to sign-in…');
  }
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string } | null)?.error ?? `${init.method ?? 'GET'} ${path} failed (${res.status})`, body);
  return body as T;
}

export async function apiGet<T>(path: string, mock: () => T): Promise<T> {
  if (!SERVER_MODE) return mock();
  return apiFetch<T>(path);
}

export async function apiPost<T>(path: string, body: unknown, mock: () => T): Promise<T> {
  if (!SERVER_MODE) return mock();
  return apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });
}
