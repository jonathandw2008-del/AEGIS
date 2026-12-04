# AEGIS — Adaptive Essentials & Geographic Intelligence System

**Anticipate. Allocate. Protect.**

Population-aware predictive supply-chain management and resource allocation for remote communities. All communities, figures and routes are **fictional**. Weather, river levels and vehicle positions are **simulated** unless a real feed adapter is configured (see [Data feeds](#data-feeds)).

AEGIS runs in two modes from the same code:

| | **Demo mode** (default) | **Server mode** |
|---|---|---|
| Runs | Entirely in the browser, no backend | Browser + AEGIS API + worker + Postgres/PostGIS, Redis, Keycloak, S3 storage |
| Sign-in | Simulated (quick access / demo passwords) | OpenID Connect single sign-on (Keycloak, PKCE) |
| Permissions | Checked in the browser | Enforced by the API **and** by Postgres row-level security |
| Shared data | Per browser (IndexedDB) | Shared by every user, versioned in Postgres |
| Sync & conflicts | Against a simulated HQ table | Against the API (idempotent push, versioned pull, real conflicts) |
| Live updates | — | Server-Sent Events over Redis pub/sub |
| Evidence files | Kept in the report only | Uploaded to S3-compatible storage (queued offline) |

## Run — demo mode

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build of the web app
```

Open `/access`, pick a role and use **Quick access**, or sign in with
`admin@aegis.demo / aegis-admin` · `field@aegis.demo / aegis-field` · `analyst@aegis.demo / aegis-analyst` · `south@aegis.demo / aegis-south` (second coordinator).
`observer@aegis.demo` is seeded as suspended. Switch accounts from the profile menu in the top bar.

> **Demo mode: simulated authentication, client-side permissions.** Roles genuinely change navigation, data scope and allowed actions, but in demo mode they are enforced in the browser only. Server mode enforces the same rules on the server.

## Run — server mode (full stack)

Requires Docker and Node 22+.

```bash
cp .env.example .env                     # dev defaults; change every password outside local development
npm install
npm run stack:up                         # postgres+postgis :5433, redis :6380, keycloak :8081, s3 (SeaweedFS) :8333
npm run db:migrate                       # schema, row-level security, audit chain
npm run db:seed                          # demo world (use `npm run db:seed -- --reset` to start over)
npm run dev:api                          # AEGIS API  http://localhost:4000
npm run dev:worker                       # model runs, alerts, feeds, analytics snapshots
```

Then start the web app pointed at the API (`apps/web/.env.local`):

```bash
VITE_USE_MOCK_API=false
VITE_API_BASE_URL=http://localhost:4000
VITE_OIDC_AUTHORITY=http://localhost:8081/realms/aegis
VITE_OIDC_CLIENT_ID=aegis-web
```

```bash
npm run dev                              # http://localhost:5173 → "Continue with single sign-on"
```

The local Keycloak realm (`infra/keycloak/aegis-realm.json`, generated from the demo operators by `npx tsx infra/keycloak/generate-realm.ts`) contains the same five accounts and passwords as demo mode; the suspended observer is disabled.

### Tests

```bash
npm run typecheck                        # every workspace
npm test                                 # core engine unit tests + API integration tests
```

API integration tests need `npm run stack:up` and run against a separate `aegis_test` database that they create and migrate themselves. They never touch the dev world. Redis and S3 are not needed for them.

## Role-based portals

One shared dataset and one set of model calculations; three different experiences.

| | Administrator — *Global Command Centre* | Coordinator — *Field Operations* | Analyst — *Intelligence & Analytics* |
|---|---|---|---|
| Scope | All regions | Assigned zones only (e.g. North Ridge & Eastern Valleys) | All regions, read-only |
| Home | Global overview + administrator queue | Zone operations: priorities, closures, deliveries, local inventory, requests, sync | Intelligence brief: vulnerability, risk vs baseline, horizons, hydrology, delivery performance, regional comparison |
| Allocation | Approve / reject recommendations, approve or decline coordinator requests | Raise supply requests for administrator approval | — |
| Field | Verify any report | Submit and verify reports in zone | — |
| Operations | Fleet, roads, alerts, depot stock, demo clock | Deliveries, assigned vehicles, road overrides, alerts — in zone | View only |
| Control | Operators & Access, system settings, governance, demo reset | Profile & preferences, offline sync | Governance records, analytics, CSV exports |

- Config: `packages/core/src/auth/roles.ts` (roles, permissions, per-role navigation, demo operators) and `packages/core/src/auth/scope.ts` (zone scoping). The browser, the API and the database policies all follow these rules.
- Enforcement: every mutation is a command run through the shared engine, which checks permission and zone. Denied attempts show an *Access denied* message and are written to the audit trail. Pages hide or disable controls, and `RouteGuard` shows an access-denied screen for modules outside the role's portal. In server mode the API re-runs every check, and Postgres row-level security limits what each role can read and write.
- Scoping: `useModel()` runs the shared global model, then filters assessments, forecasts, recommendations, alerts and vehicles to the coordinator's zones.
- Cross-role flow: a coordinator's request appears in the administrator queue; approval creates a real allocation and delivery, and the coordinator, analyst views and audit trail update.

## Routes

| Route | Module |
|---|---|
| `/` | Cinematic landing page (GSAP + ScrollTrigger + Lenis) |
| `/access` | Demo access portal |
| `/dashboard` | Operations command centre |
| `/dashboard/map` | Geographic intelligence: toggleable layers for roads, bridges, flood zones, river gauges, weather, population, comms and fleet |
| `/dashboard/environment` | Weather, hydrology (river gauges) and road / bridge infrastructure, with operator road overrides |
| `/dashboard/population` | Population intelligence & equal-population comparison |
| `/dashboard/prediction` | Rule-based shortage prediction with factor breakdown |
| `/dashboard/allocation` | Smart allocation engine |
| `/dashboard/routes` | Deliveries, route options (scored alternatives), fleet telemetry, road network |
| `/dashboard/alerts` | Emergency alert centre (acknowledge / resolve, CSV export) |
| `/dashboard/field` | Structured field reporting (works offline) |
| `/dashboard/verification` | Verify-or-act field report centre with reliability checks |
| `/dashboard/analytics` | Impact analytics |
| `/dashboard/reports` | Reports, CSV / summary export, print view |
| `/dashboard/governance` | Recommendation decisions and audit trail (CSV export) |
| `/dashboard/sync` | Offline & sync centre: queue, conflicts, local storage |
| `/dashboard/operators` | Operators & access: roles, zones, suspension, permission matrix (administrator) |
| `/dashboard/settings` | Thresholds, requirement coefficients, categories, demo controls |

## Architecture

npm workspaces monorepo, TypeScript throughout:

```
apps/
  web/        React 19 + Vite + Tailwind v4 + Zustand + Leaflet + Recharts (the app; demo and server mode)
  api/        Fastify 5 HTTP API: auth, commands, sync, reads, SSE, evidence, demo controls
  worker/     BullMQ jobs: model recompute, alerts, feed ingestion, auto-delay, analytics snapshots, partitions
packages/
  core/       Shared domain: types, seed data, roles/scope, model services, operations engine, sync contracts
  db/         Drizzle schema, SQL migrations (row-level security, audit hash chain), world store, seed, server ops
infra/
  keycloak/   Realm generator + generated realm (local dev only)
  seaweedfs/  S3 identity for local dev
docker-compose.yml
```

Inside `apps/web/src`, the `@/types`, `@/data`, `@/auth` and pure `@/services` modules are one-line re-exports of `@aegis/core`. Browser-only code stays in the web app: the store, Dexie, the API client, OIDC, realtime and evidence upload.

### Operations engine (one set of rules, two runtimes)
`packages/core/src/engine/engine.ts` has one pure function: `applyCommand(world, command, ctx)`.
- It covers 26 commands, including `allocation.request/review/withdraw`, `report.submit/verify`, `inventory.set`, `road.override`, `operator.update` and `settings.*`.
- For each one it checks permission and zone, applies the business rule and returns the new world. It also returns the audit entries, activity events and sync keys the change produced.
- **Browser:** the Zustand store runs the engine for instant, offline-capable updates and queues one sync event per command.
- **API:** runs the same engine inside a Postgres transaction as the authority. It never trusts a client snapshot; it re-executes the command.

### Backend request flow
1. **Auth:** the API verifies the Keycloak access token (JWKS, issuer, audience) and loads the operator row.
   - The row is authoritative for role, zones and suspension, so changes apply on the next request, not at token expiry.
   - Suspended operators, and coordinators with no zones, are refused.
2. **Command pipeline**, in one transaction:
   1. Zod validation.
   2. Idempotency receipt check.
   3. Global write lock.
   4. Load the world as the caller (row-level security applies).
   5. Server-side enrichment: approvals use the server's model score and risk, never the client's.
   6. Per-key version check.
   7. Engine.
   8. Persist the diff under the caller's database role.
   9. Bump the sync keys, append to the hash-chained audit log, store the receipt.
3. **After commit:** publish to the Redis bus, which SSE delivers to the admins and zone members who may see it. Model-input commands also trigger a debounced model recompute.
4. **Database enforcement:** each transaction sets `app.role`, `app.zones` and `app.operator_id`.
   - Coordinators only see and change rows in their zones.
   - Analysts run as the `aegis_readonly` role.
   - The audit log can only be appended through a security-definer function. Its hash chain is checked by `GET /audit/verify`.

### Main endpoints
| Endpoint | Purpose |
|---|---|
| `GET /me` | The signed-in operator (role, zones, status) and server mode |
| `POST /sync/push` | Batch of queued commands → `{ok, versions}` / `{conflict}` / `{error, denied}` per event (idempotent) |
| `GET /sync/pull?since=<cursor>&scope=<hash>` | Changes since the cursor (full world when scope changes) |
| `POST /commands/:name` + REST aliases | `/allocation-requests`, `/allocation-requests/:id/review`, `/reports`, `/reports/:id/verify`, `/operators/:id` … |
| `GET /model/latest`, `/alerts`, `/analytics/daily`, `/feeds/status` | Worker-computed snapshots |
| `GET /audit`, `/audit/verify` | Scoped audit trail, hash-chain verification |
| `GET /gis/communities-near` | PostGIS nearest communities (scoped) |
| `POST /evidence/upload-url`, `GET /evidence/:id/url` | Presigned S3 upload/download, zone-checked |
| `POST /telemetry`, `GET /fleet/:id/track` | Device-token vehicle positions (monthly-partitioned table) |
| `GET /events/stream` | Server-Sent Events |
| `POST /sim/reset`, `/sim/tick`, `/sim/crisis-drill` | Demo controls, `AEGIS_MODE=demo` only (404 in production) |

### Web app layout (`apps/web/src`)
```
styles/globals.css     Design tokens (Tailwind v4 @theme)
store/                 Zustand store built on the engine; persisted to IndexedDB; queues one sync event per command
services/              api (fetch + bearer token), authClient (OIDC), syncService, realtime (SSE), evidenceUpload, db (Dexie)
hooks/                 useModel (derived model), useConnectivity, useServerSession (server mode: session, realtime, pulls)
components/, pages/    UI: one folder per route
```

### Models (transparent, demo assumptions)
- **Demand** = Σ group count × per-person coefficient (age groups as the base, need groups added on top). Coefficients are editable in Settings and are not medical standards.
- **Environment**: deterministic simulated weather series; river level = base + sensitivity × 3-day rainfall + verified field-reported rise. Road status priority: operator override → verified report → gauge → weather → baseline.
- **Routes**: each community has a primary road, an alternate road and an air corridor, scored on hours + penalties (restricted, forecast closure, weather, condition, air cost). Closed routes are infeasible; effective lead time follows the best route.
- **Forecast**: days remaining = (stock + incoming) ÷ demand, with 3 / 7 / 14-day outlooks. Demand modifiers: fuel ×1.2 below 5 °C, water ×1.15 above 32 °C, water ×1.1 and hygiene ×1.15 in floods. Deliveries on closed roads are not counted as incoming.
- **Risk** = weighted factors (stock vs effective lead time 33%, vulnerability 18%, criticality 12%, access 12%, verified reports 12%, environment 13%), gated by stock urgency.
- **Alerts**: rule-based (shortage, flood, road closure, delivery delay, displacement, lost comms, severe weather); they clear when the condition no longer applies.
- **Allocation**: need = demand × target days − stock − incoming. When stock is scarce, it is shared ∝ risk² × need.
- Only **verified** field reports influence risk.

### Offline-first & sync
- All state lives in IndexedDB (Dexie database `aegis-offline`). A production service worker (`public/sw.js`) caches the app shell and the map tiles you have viewed.
- Every change is queued as one sync event: the command, a UUID, a timestamp and the base version of each record it touches. States: **ONLINE / OFFLINE / SYNCING / SYNC PENDING / SYNC CONFLICT**.
- **Demo mode:** the "HQ server" is a simulated local Dexie table.
- **Server mode:** events are pushed to `/sync/push`.
  - Retries are safe: each event's UUID is an idempotency key.
  - The server re-runs the command and raises a conflict when another user changed the same record after your base version.
  - Resolve conflicts with *Keep mine* (re-sent with `force`, and audited) or *Accept HQ*.
  - After each pull, queued local commands are replayed on top of the server state.
- Evidence files picked while offline wait in IndexedDB (`aegis-evidence`). They are uploaded before the report that references them.

### Data feeds
- Data labels: LIVE / SIMULATED / STALE / CACHED / MANUAL / PROVISIONAL. Something is labelled **LIVE** only when a real external feed produced it. Feed data older than 6 hours becomes **STALE**.
- Worker adapters (`apps/worker/src/feeds.ts`):
  - Weather: `WEATHER_ADAPTER=simulated` (default) or `open-meteo`. Open-Meteo is free and needs no key; only community coordinates are sent.
  - River gauges: `GAUGE_ADAPTER=simulated` (default) or `http-json` with `GAUGE_FEED_URL`, which must return `[{gaugeId, levelM, recordedAt}]`.
- The simulated adapters write nothing. The model keeps its transparent rule-based simulation, labelled SIMULATED.
- Vehicle positions are interpolated from delivery progress, never shown as live GPS. Real positions can be posted to `POST /telemetry` with a device token.

### Demo walkthrough
1. **Flood chain** — Verification → `FR-1055` → Verify. The Tamsin gauge rises above danger level, the primary road closes, the Tamsin delivery is blocked, routes switch to alternates, lead times and risk rise, and flood / road / delay alerts appear.
2. **Offline** — connection pill (top bar) → *Go offline*. Make changes (acknowledge alerts, submit a field report); they queue as SYNC PENDING and survive a refresh. *Reconnect* syncs automatically.
3. **Crisis drill** — connection pill → *Crisis drill*: goes offline and HQ edits `FR-1041` and Kestrel water stock meanwhile. Verify `FR-1041` locally, reconnect, and resolve the SYNC CONFLICT in the Sync centre.
4. **Roles** — sign in as Coordinator, request water for Tamsin Valley in Allocation Requests; switch to Administrator from the profile menu and approve it in the queue; switch back to see it approved. Try opening `/dashboard/analytics` as a coordinator to see the access-denied screen.
5. **Governance** — in Allocation, approve or reject a recommendation with a reason; Governance lists every decision and the audit trail, both exportable as CSV.

## Configuration

The root `.env` is read by the API, worker, migrations and seed (see `.env.example`):

| Variable | Meaning |
|---|---|
| `AEGIS_MODE` | `demo` (enables `/sim/*` controls) or `production` |
| `PORT`, `CORS_ORIGINS` | API port and allowed browser origins |
| `DATABASE_URL` | App role `aegis_app`: row-level security applies |
| `DATABASE_OWNER_URL`, `AEGIS_APP_DB_PASSWORD` | Migrations and seed only |
| `REDIS_URL` | Bus and job queue. If unset, the API runs without realtime and jobs (fine for tests) |
| `OIDC_ISSUER`, `OIDC_AUDIENCE` | Keycloak realm and API audience |
| `AUTH_DEV_TOKENS` | `true` accepts `Bearer dev:<operatorId>` for local scripts. Refused when `AEGIS_MODE=production` |
| `KEYCLOAK_ADMIN_*` | Optional: keep Keycloak users in step when an admin changes roles or suspends someone |
| `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Evidence storage |
| `WEATHER_ADAPTER`, `GAUGE_ADAPTER`, `GAUGE_FEED_URL` | Feed adapters (see above) |
| `DELIVERY_SIM_INTERVAL_S`, `AUTO_DELAY_ON_CLOSURE` | Worker: demo delivery movement interval, and holding deliveries at closed roads |

Web (`apps/web/.env.local`): `VITE_USE_MOCK_API`, `VITE_API_BASE_URL`, `VITE_OIDC_AUTHORITY`, `VITE_OIDC_CLIENT_ID`. No secrets live in the frontend.

## Production notes

- Use `AEGIS_MODE=production` and leave `AUTH_DEV_TOKENS` unset. Delete the `aegis-cli` password-grant client from the realm, set `sslRequired`, and replace every dev password.
- Postgres needs the PostGIS extension. Run `npm run db:migrate` as the owner. The API and worker connect as `aegis_app` only.
- The API and worker are stateless. Scale the API horizontally; the bus and job queue live in Redis. Writes are serialised by a Postgres advisory lock, which suits this data volume and keeps the approval transaction simple.
- Back up Postgres, which holds the world, audit chain, model runs and telemetry, and the evidence bucket.

## Design decisions and deviations from the original plan

- **npm workspaces** instead of pnpm (pnpm was not available in the build environment).
- **SeaweedFS** for local S3 storage instead of MinIO, whose images could no longer be pulled. Any S3-compatible service works in production.
- **Versioned JSONB entity documents** (`world_entities`, with real `region`, `community_id`, PostGIS `geom` and `seq` columns) instead of one table per collection. The browser and server share one engine and world shape, so row-level security, scoped pulls and spatial queries still run on real columns. Model runs, assessments, forecasts, alerts, analytics, observations, telemetry, evidence and audit are normal relational tables.
- **One global write lock** (`pg_advisory_xact_lock`) instead of row locks. It makes every command, including approval against depot stock, serialisable. Concurrent approvals that would overdraw stock are covered by a test.
- **One Redis channel** with per-connection audience filtering, instead of per-zone channels.
- Not added: react-query, a PWA plugin and OpenTelemetry. The existing store, service worker and pino logs cover the need without extra dependencies.
- `drizzle-kit`, a dev dependency only, carries a moderate esbuild advisory affecting its dev server. It is not shipped.
