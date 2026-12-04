/**
 * npm run demo:accounts            create any missing default account (idempotent)
 * npm run demo:accounts -- --reset restore default accounts' passwords, roles, regions and active status
 */
import { connect } from '@aegis/db/client';
import { loadConfig } from './config';
import { createIdpSync } from './lib/keycloak';
import { demoProvisioningAllowed, provisionDemoAccounts } from './lib/provision';

const config = loadConfig();
const allowed = demoProvisioningAllowed(process.env, config.mode);
if (!allowed.ok) { console.error(`Default account provisioning refused: ${allowed.reason}.`); process.exit(1); }
const sql = connect(config.databaseUrl, { max: 2 });
try {
  const r = await provisionDemoAccounts(sql, createIdpSync(config.keycloakAdmin, console.warn), process.env, { reset: process.argv.includes('--reset') });
  console.log(`created:   ${r.created.join(', ') || '—'}\nrestored:  ${r.restored.join(', ') || '—'}\nunchanged: ${r.unchanged.join(', ') || '—'}\nretired:   ${r.retired.join(', ') || '—'}\nidentity provider: ${r.idp}`);
  for (const w of r.warnings) console.warn(`warning: ${w}`);
} finally {
  await sql.end();
}
