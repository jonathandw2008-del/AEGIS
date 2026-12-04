/**
 * AEGIS database schema (PostgreSQL 16 + PostGIS). Generated into SQL by drizzle-kit (drizzle/0000_*.sql);
 * PostGIS columns, row-level security, roles and triggers live in the hand-written drizzle/0001_security.sql.
 *
 * Design: operational aggregates (communities, deliveries, reports, …) are stored as versioned JSONB documents in
 * `world_entities`, in exactly the shape of the shared TypeScript types in @aegis/core — so the browser, the API
 * and the worker share one definition. Columns needed for security, indexing and GIS (community, region, geometry,
 * version, change sequence) are extracted alongside. Identity, audit, sync, model output, telemetry, evidence and
 * data-feed observations are ordinary relational tables.
 */
import { sql } from 'drizzle-orm';
import {
  bigint, bigserial, boolean, date, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/* ---------- identity ---------- */

export const operators = pgTable('operators', {
  id: text('id').primaryKey(),
  /** OIDC subject, linked on first sign-in (matched by verified email). */
  keycloakSub: text('keycloak_sub'),
  name: text('name').notNull(),
  email: text('email').notNull(),
  role: text('role').notNull(),
  status: text('status').notNull().default('active'),
  availability: text('availability').notNull().default('available'),
  lastSignInAt: ts('last_sign_in_at'),
  version: integer('version').notNull().default(1),
  updatedAt: ts('updated_at').notNull().default(sql`now()`),
}, (t) => [uniqueIndex('operators_email_uq').on(t.email), uniqueIndex('operators_sub_uq').on(t.keycloakSub)]);

export const operatorZones = pgTable('operator_zones', {
  operatorId: text('operator_id').notNull().references(() => operators.id, { onDelete: 'cascade' }),
  region: text('region').notNull(),
}, (t) => [primaryKey({ columns: [t.operatorId, t.region] })]);

/** Operational regions (Assam districts). Geography columns (hq, boundary) are managed by SQL migration 0002. */
export const regions = pgTable('regions', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  state: text('state').notNull(),
  headquarters: text('headquarters').notNull(),
  hqSource: text('hq_source').notNull(),
  boundarySource: text('boundary_source'),
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().default(sql`now()`),
  updatedAt: ts('updated_at').notNull().default(sql`now()`),
});

/** Reference data used by the vehicle row-level-security rule. */
export const vehicles = pgTable('vehicles', {
  id: text('id').primaryKey(),
  homeDepotId: text('home_depot_id').notNull(),
  mode: text('mode').notNull(),
  callsign: text('callsign').notNull(),
  /** District of the home depot (FK regions.name, migration 0002). */
  region: text('region'),
});

/* ---------- shared operational world ---------- */

export const worldEntities = pgTable('world_entities', {
  collection: text('collection').notNull(),
  id: text('id').notNull(),
  data: jsonb('data'),
  communityId: text('community_id'),
  region: text('region'),
  version: integer('version').notNull().default(1),
  /** Global change sequence: the pull cursor. */
  seq: bigint('seq', { mode: 'number' }).notNull(),
  deleted: boolean('deleted').notNull().default(false),
  updatedAt: ts('updated_at').notNull().default(sql`now()`),
  updatedBy: text('updated_by'),
  deviceId: text('device_id'),
}, (t) => [
  primaryKey({ columns: [t.collection, t.id] }),
  index('world_entities_seq_idx').on(t.seq),
  index('world_entities_region_idx').on(t.collection, t.region),
]);

/** Per-sync-key versions (e.g. report:FR-1041, inventory:c-kestrel:water) for optimistic concurrency. */
export const syncKeys = pgTable('sync_keys', {
  key: text('key').primaryKey(),
  version: integer('version').notNull(),
  value: jsonb('value'),
  by: text('by').notNull(),
  deviceId: text('device_id'),
  region: text('region'),
  at: ts('at').notNull().default(sql`now()`),
});

/** Idempotency: one row per pushed command; replays return the stored result. */
export const syncReceipts = pgTable('sync_receipts', {
  idempotencyKey: uuid('idempotency_key').primaryKey(),
  operatorId: text('operator_id').notNull(),
  command: text('command').notNull(),
  result: jsonb('result').notNull(),
  createdAt: ts('created_at').notNull().default(sql`now()`),
});

/* ---------- governance ---------- */

export const auditLog = pgTable('audit_log', {
  seq: bigserial('seq', { mode: 'number' }).primaryKey(),
  id: uuid('id').notNull(),
  at: ts('at').notNull().default(sql`now()`),
  actor: text('actor').notNull(),
  actorId: text('actor_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  summary: text('summary').notNull(),
  mode: text('mode').notNull(),
  region: text('region'),
  deviceId: text('device_id'),
  prevHash: text('prev_hash').notNull(),
  hash: text('hash').notNull(),
}, (t) => [index('audit_log_at_idx').on(t.at), uniqueIndex('audit_log_id_uq').on(t.id)]);

/* ---------- model output ---------- */

export const modelRuns = pgTable('model_runs', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  trigger: text('trigger').notNull(),
  inputsHash: text('inputs_hash').notNull(),
  worldSeq: bigint('world_seq', { mode: 'number' }).notNull(),
  startedAt: ts('started_at').notNull(),
  finishedAt: ts('finished_at').notNull(),
  summary: jsonb('summary').notNull(),
});

export const assessments = pgTable('assessments', {
  runId: bigint('run_id', { mode: 'number' }).notNull().references(() => modelRuns.id, { onDelete: 'cascade' }),
  communityId: text('community_id').notNull(),
  region: text('region').notNull(),
  risk: text('risk').notNull(),
  score: doublePrecision('score').notNull(),
  factors: jsonb('factors').notNull(),
}, (t) => [primaryKey({ columns: [t.runId, t.communityId] })]);

export const forecasts = pgTable('forecasts', {
  runId: bigint('run_id', { mode: 'number' }).notNull().references(() => modelRuns.id, { onDelete: 'cascade' }),
  communityId: text('community_id').notNull(),
  region: text('region').notNull(),
  resource: text('resource').notNull(),
  horizon: integer('horizon').notNull(),
  shortage: doublePrecision('shortage').notNull(),
  daysRemaining: doublePrecision('days_remaining').notNull(),
  risk: text('risk').notNull(),
  riskScore: doublePrecision('risk_score').notNull(),
}, (t) => [primaryKey({ columns: [t.runId, t.communityId, t.resource, t.horizon] })]);

export const alerts = pgTable('alerts', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  severity: text('severity').notNull(),
  title: text('title').notNull(),
  region: text('region'),
  communityIds: text('community_ids').array().notNull(),
  data: jsonb('data').notNull(),
  firstRaisedAt: ts('first_raised_at').notNull(),
  lastSeenAt: ts('last_seen_at').notNull(),
  clearedAt: ts('cleared_at'),
});

export const analyticsDaily = pgTable('analytics_daily', {
  day: date('day', { mode: 'string' }).notNull(),
  region: text('region').notNull(),
  metrics: jsonb('metrics').notNull(),
}, (t) => [primaryKey({ columns: [t.day, t.region] })]);

/* ---------- data feeds ---------- */

export const weatherObservations = pgTable('weather_observations', {
  communityId: text('community_id').notNull(),
  region: text('region').notNull(),
  observedFor: date('observed_for', { mode: 'string' }).notNull(),
  source: text('source').notNull(),
  fetchedAt: ts('fetched_at').notNull(),
  data: jsonb('data').notNull(),
}, (t) => [primaryKey({ columns: [t.communityId, t.observedFor, t.source] })]);

export const gaugeReadings = pgTable('gauge_readings', {
  gaugeId: text('gauge_id').notNull(),
  recordedAt: ts('recorded_at').notNull(),
  levelM: doublePrecision('level_m').notNull(),
  source: text('source').notNull(),
}, (t) => [primaryKey({ columns: [t.gaugeId, t.recordedAt] })]);

/* ---------- field evidence ---------- */

export const evidence = pgTable('evidence', {
  id: uuid('id').primaryKey(),
  reportId: text('report_id'),
  communityId: text('community_id').notNull(),
  region: text('region'),
  s3Key: text('s3_key').notNull(),
  mime: text('mime').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256'),
  status: text('status').notNull().default('pending'),
  uploadedBy: text('uploaded_by').notNull(),
  createdAt: ts('created_at').notNull().default(sql`now()`),
});

/* ---------- vehicle telemetry ingestion ---------- */

export const deviceTokens = pgTable('device_tokens', {
  id: uuid('id').primaryKey(),
  vehicleId: text('vehicle_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  label: text('label').notNull(),
  createdAt: ts('created_at').notNull().default(sql`now()`),
  revokedAt: ts('revoked_at'),
}, (t) => [uniqueIndex('device_tokens_hash_uq').on(t.tokenHash)]);
