import { loadConfig } from './config';
import { buildApp } from './app';

const config = loadConfig();
const { app, deps } = await buildApp(config);
if (deps.storage) await deps.storage.ensureBucket(config.corsOrigins).catch((e) => app.log.warn(`evidence storage unavailable: ${e instanceof Error ? e.message : e}`));
await app.listen({ port: config.port, host: config.host });
app.log.info(`AEGIS API (${config.mode} mode) listening on :${config.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { void app.close().then(() => process.exit(0)); });
