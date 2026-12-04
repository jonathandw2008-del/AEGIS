export interface Config {
  mode: 'demo' | 'production';
  port: number;
  host: string;
  corsOrigins: string[];
  databaseUrl: string;
  redisUrl: string | null;
  oidc: { issuer: string; audience: string } | null;
  /** Accept `Bearer dev:<operatorId>` tokens (local testing without an identity provider). Demo mode only. */
  devTokens: boolean;
  keycloakAdmin: { url: string; realm: string; user: string; password: string } | null;
  /**
   * Password-confirmed account switching (profile menu → "Switch demo account"). The API checks the password with the
   * identity provider (OIDC password grant for `clientId`, a client with direct access grants: `aegis-cli` in the local
   * realm) — the browser never validates it. The switched session is renewed through POST /auth/refresh with the same
   * client. On by default in demo mode; production needs AEGIS_ACCOUNT_SWITCH=true.
   */
  accountSwitch: { enabled: boolean; clientId: string };
  s3: { endpoint: string | undefined; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; publicEndpoint?: string } | null;
  /**
   * Road routing through an OSRM server (OSRM_URL). Demo mode defaults to the public OSRM demo server, which has a
   * strict usage policy and no SLA; production must set its own OSRM_URL (or routing stays off). OSRM_URL=disabled turns it off.
   */
  routing: { osrmUrl: string | null; isPublicDemo: boolean };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mode = env.AEGIS_MODE === 'production' ? 'production' : 'demo';
  const devTokens = env.AUTH_DEV_TOKENS === 'true';
  if (devTokens && mode === 'production') throw new Error('AUTH_DEV_TOKENS cannot be enabled when AEGIS_MODE=production');
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const issuer = env.OIDC_ISSUER;
  if (!issuer && !devTokens) throw new Error('OIDC_ISSUER is required (or AUTH_DEV_TOKENS=true in demo mode)');
  const realm = issuer?.split('/realms/')[1]?.split('/')[0] ?? 'aegis';
  return {
    mode,
    port: Number(env.PORT ?? 4000),
    host: env.HOST ?? '0.0.0.0',
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:5174,http://localhost:4317').split(',').map((s) => s.trim()).filter(Boolean),
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL || null,
    oidc: issuer ? { issuer, audience: env.OIDC_AUDIENCE ?? 'aegis-api' } : null,
    devTokens,
    keycloakAdmin: env.KEYCLOAK_ADMIN_URL && env.KEYCLOAK_ADMIN_PASSWORD
      ? { url: env.KEYCLOAK_ADMIN_URL, realm, user: env.KEYCLOAK_ADMIN_USER ?? 'admin', password: env.KEYCLOAK_ADMIN_PASSWORD }
      : null,
    accountSwitch: {
      enabled: !!issuer && (env.AEGIS_ACCOUNT_SWITCH === 'true' || (mode === 'demo' && env.AEGIS_ACCOUNT_SWITCH !== 'false')),
      clientId: env.OIDC_SWITCH_CLIENT_ID ?? 'aegis-cli',
    },
    routing: (() => {
      const url = env.OSRM_URL === 'disabled' ? null : env.OSRM_URL || (mode === 'demo' ? 'https://router.project-osrm.org' : null);
      return { osrmUrl: url ? url.replace(/\/$/, '') : null, isPublicDemo: !!url && /router\.project-osrm\.org/.test(url) };
    })(),
    s3: env.S3_BUCKET && env.S3_ACCESS_KEY && env.S3_SECRET_KEY
      ? { endpoint: env.S3_ENDPOINT, region: env.S3_REGION ?? 'us-east-1', bucket: env.S3_BUCKET, accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY, publicEndpoint: env.S3_PUBLIC_ENDPOINT }
      : null,
  };
}
