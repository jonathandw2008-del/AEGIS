import { DEMO_CREDENTIALS, DEMO_PBKDF2_ITERATIONS } from './demoCredentials';

const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Verifies a demo-mode password against its salted PBKDF2 hash (WebCrypto; constant work per attempt). */
export async function verifyDemoPassword(email: string, password: string): Promise<boolean> {
  const rec = DEMO_CREDENTIALS[email.trim().toLowerCase()];
  const salt = rec ? unb64(rec.salt) : new Uint8Array(16);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: DEMO_PBKDF2_ITERATIONS }, key, 256);
  if (!rec) return false;
  const a = b64(bits), b = rec.hash;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
