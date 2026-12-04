import { loadConfig } from './config';
import { buildApp } from './app';
import { demoProvisioningAllowed, provisionDemoAccounts } from './lib/provision';

const config = loadConfig();
const { app, deps } = await buildApp(config);
if (deps.storage) await deps.storage.ensureBucket(config.corsOrigins).catch((e) => app.log.warn(`evidence storage unavailable: ${e instanceof Error ? e.message : e}`));
await app.listen({ port: config.port, host: config.host });
app.log.info(`AEGIS API (${config.mode} mode) listening on :${config.port}`);

// Default accounts (development / demonstrations): idempotent, retried while the identity provider starts.
const allowed = demoProvisioningAllowed(process.env, config.mode);
if (allowed.ok) {
  void (async () => {
    for (let attempt = 1; attempt <= 10; attempt++) {
      try {
        const r = await provisionDemoAccounts(deps.sql, deps.idp, process.env);
        const idpDown = r.warnings.some((w) => w.startsWith('identity provider:') && /fetch failed|ECONNREFUSED|admin login failed/.test(w));
        if (idpDown && attempt < 10) { await new Promise((ok) => setTimeout(ok, 5000)); continue; }
        app.log.info(`default accounts: ${r.created.length} created, ${r.unchanged.length} unchanged, ${r.retired.length} retired (identity provider ${r.idp})`);
        for (const w of r.warnings) app.log.warn(`default accounts: ${w}`);
        if (r.created.length || r.retired.length) await deps.bus.publish({ regions: null, audience: 'all', event: { type: 'world.changed', actorId: null } });
        return;
      } catch (e) {
        app.log.warn(`default accounts: attempt ${attempt} failed: ${e instanceof Error ? e.message : e}`);
        await new Promise((ok) => setTimeout(ok, 5000));
      }
    }
  })();
} else {
  app.log.info(`default account provisioning off (${allowed.reason})`);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { void app.close().then(() => process.exit(0)); });
