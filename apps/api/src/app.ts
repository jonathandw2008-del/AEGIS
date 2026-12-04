import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { connect, type Sql } from '@aegis/db/client';
import type { Config } from './config';
import { registerAuth } from './plugins/auth';
import { createBus, type Bus } from './lib/bus';
import { createJobs, type Jobs } from './lib/jobs';
import { createStorage, type Storage } from './lib/storage';
import { createIdpSync, type IdpSync } from './lib/keycloak';
import { registerSyncRoutes } from './routes/sync';
import { registerReadRoutes } from './routes/read';
import { registerEvidenceRoutes } from './routes/evidence';
import { registerTelemetryRoutes } from './routes/telemetry';
import { registerEventRoutes } from './routes/events';
import { registerSimRoutes } from './routes/sim';
import { registerRegionRoutes } from './routes/regions';
import { registerOperatorRoutes } from './routes/operators';
import { registerAuthRoutes, createPasswordGrant, createSessionGrant, type PasswordGrant, type SessionGrant } from './routes/auth';
import { registerExternalRoutes, createOsrmProvider, type RouteProvider } from './routes/external';

export interface AppDeps { sql: Sql; bus: Bus; jobs: Jobs; storage: Storage | null; idp: IdpSync; passwordGrant: PasswordGrant | null; sessionGrant: SessionGrant | null; routeProvider: RouteProvider | null }

/** Build the API (no listening) — used by the server entrypoint and by integration tests via app.inject(). */
export async function buildApp(config: Config, overrides: Partial<AppDeps> = {}): Promise<{ app: FastifyInstance; deps: AppDeps }> {
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.authorization', 'req.body.password'] },
    bodyLimit: 2 * 1024 * 1024,
    genReqId: () => crypto.randomUUID(),
  });
  const deps: AppDeps = {
    sql: overrides.sql ?? connect(config.databaseUrl),
    bus: overrides.bus ?? createBus(config.redisUrl),
    jobs: overrides.jobs ?? createJobs(config.redisUrl),
    storage: overrides.storage !== undefined ? overrides.storage : config.s3 ? createStorage(config.s3) : null,
    idp: overrides.idp ?? createIdpSync(config.keycloakAdmin, (m) => app.log.warn(m)),
    passwordGrant: overrides.passwordGrant !== undefined ? overrides.passwordGrant : createPasswordGrant(config),
    sessionGrant: overrides.sessionGrant !== undefined ? overrides.sessionGrant : createSessionGrant(config),
    routeProvider: overrides.routeProvider !== undefined ? overrides.routeProvider : createOsrmProvider(config),
  };

  await app.register(cors, { origin: config.corsOrigins, credentials: false, methods: ['GET', 'POST', 'PUT', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'Accept'] });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute', keyGenerator: (req) => req.headers.authorization?.slice(-24) ?? req.ip });

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, 'request failed');
    void reply.code(status).send({ error: status >= 500 ? 'Internal server error' : err.message, requestId: req.id });
  });

  app.get('/health', { config: { public: true } }, async () => ({ ok: true, mode: config.mode }));
  app.get('/ready', { config: { public: true } }, async (_req, reply) => {
    try {
      await deps.sql`select 1`;
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  registerAuth(app, { sql: deps.sql, config });
  registerSyncRoutes(app, { ...deps, config });
  registerReadRoutes(app, deps);
  registerRegionRoutes(app, deps);
  registerOperatorRoutes(app, deps);
  registerAuthRoutes(app, { sql: deps.sql, config, passwordGrant: deps.passwordGrant, sessionGrant: deps.sessionGrant });
  registerExternalRoutes(app, { sql: deps.sql, config, routeProvider: deps.routeProvider });
  registerEvidenceRoutes(app, deps);
  registerTelemetryRoutes(app, deps);
  registerEventRoutes(app, deps);
  registerSimRoutes(app, { ...deps, config });

  app.addHook('onClose', async () => {
    await deps.bus.close();
    await deps.jobs.close();
    if (!overrides.sql) await deps.sql.end({ timeout: 2 });
  });
  return { app, deps };
}
