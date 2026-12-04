/**
 * Generates aegis-realm.json (Keycloak realm import): realm settings, clients and token mappers. DEVELOPMENT ONLY
 * (http, direct-grant test client). The file contains NO users or passwords: default accounts are created through
 * the Keycloak Admin API by `npm run demo:accounts` (or on API start with AEGIS_DEMO_ACCOUNTS=true), using passwords
 * from environment variables.
 *   npx tsx infra/keycloak/generate-realm.ts
 */
import fs from 'node:fs';
import path from 'node:path';

const webOrigins = ['http://localhost:5173', 'http://localhost:4317'];
const attrMapper = (name: string, claim: string, multivalued = false) => ({
  name, protocol: 'openid-connect', protocolMapper: 'oidc-usermodel-attribute-mapper',
  config: { 'user.attribute': name, 'claim.name': claim, 'jsonType.label': 'String', 'access.token.claim': 'true', 'id.token.claim': 'true', 'userinfo.token.claim': 'true', multivalued: String(multivalued) },
});
const mappers = [
  { name: 'aegis-api-audience', protocol: 'openid-connect', protocolMapper: 'oidc-audience-mapper', config: { 'included.custom.audience': 'aegis-api', 'access.token.claim': 'true', 'id.token.claim': 'false' } },
  attrMapper('aegis_role', 'role'),
  attrMapper('aegis_zones', 'zones', true),
  attrMapper('operator_id', 'operator_id'),
];

const realm = {
  realm: 'aegis',
  displayName: 'AEGIS (local development)',
  enabled: true,
  sslRequired: 'none',
  registrationAllowed: false,
  loginWithEmailAllowed: true,
  duplicateEmailsAllowed: false,
  resetPasswordAllowed: false,
  bruteForceProtected: true,
  accessTokenLifespan: 900,
  ssoSessionIdleTimeout: 3600,
  clients: [
    {
      clientId: 'aegis-web', name: 'AEGIS web app', publicClient: true, standardFlowEnabled: true, directAccessGrantsEnabled: false,
      redirectUris: webOrigins.map((o) => `${o}/*`), webOrigins, attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': webOrigins.map((o) => `${o}/*`).join('##') },
      protocolMappers: mappers,
    },
    {
      // Scripted integration tests only (resource-owner password grant). Remove outside local development.
      clientId: 'aegis-cli', name: 'AEGIS test client (dev only)', publicClient: true, standardFlowEnabled: false, directAccessGrantsEnabled: true,
      protocolMappers: mappers,
    },
    { clientId: 'aegis-api', name: 'AEGIS API', bearerOnly: true, publicClient: false },
  ],
  users: [],
};

const out = path.join(import.meta.dirname, 'aegis-realm.json');
fs.writeFileSync(out, `${JSON.stringify(realm, null, 2)}\n`);
console.log(`wrote ${out} (no users; run npm run demo:accounts)`);
