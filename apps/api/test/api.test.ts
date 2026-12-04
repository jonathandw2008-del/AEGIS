/**
 * API integration tests: real Postgres (row-level security, audit chain), Fastify inject, dev tokens.
 * Redis and S3 are not needed: the bus and job queue fall back to in-process no-ops when REDIS_URL is unset.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { connect, type Sql } from '@aegis/db/client';
import { seedDatabase } from '@aegis/db/seed';
import { buildScope } from '@aegis/core/auth/scope';
import { DEMO_OPERATORS } from '@aegis/core/auth/roles';
import { seedWorld } from '@aegis/core/engine/world';
import { buildApp } from '../src/app';
import type { Config } from '../src/config';

let app: FastifyInstance;
let sql: Sql;

const config = (databaseUrl: string): Config => ({
  mode: 'demo', port: 0, host: '127.0.0.1', corsOrigins: [], databaseUrl, redisUrl: null, oidc: null, devTokens: true, keycloakAdmin: null, s3: null,
});

type Res = { status: number; body: any };
const call = async (op: string, method: 'GET' | 'POST', url: string, payload?: unknown): Promise<Res> => {
  const r = await app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer dev:${op}` } });
  return { status: r.statusCode, body: r.json() };
};
const pull = async (op: string) => (await call(op, 'GET', '/sync/pull?since=0')).body;
const stock = async (key: string) => (await pull('op-admin')).changes.find((c: any) => c.collection === 'centralStock' && c.id === key).data.available as number;
const newRequest = async (op: string, communityId: string, quantity: number, reason: string) => {
  const r = await call(op, 'POST', '/allocation-requests', { communityId, resource: 'water', quantity, priority: 'high', reason });
  if (r.status !== 200) return { r, id: undefined as string | undefined };
  const id = (await pull('op-admin')).changes.find((c: any) => c.collection === 'allocationRequests' && c.data.reason === reason)?.data.id as string | undefined;
  return { r, id };
};

beforeAll(async () => {
  const url = inject('testDatabaseUrl');
  sql = connect(url, { max: 8 });
  await seedDatabase(sql, { reset: true });
  ({ app } = await buildApp(config(url), { sql, storage: null }));
  await app.ready();
});
afterAll(async () => { await app?.close(); await sql?.end({ timeout: 2 }); });

describe('authentication', () => {
  it('rejects a missing token (401) and an identity with no operator account (403)', async () => {
    expect((await app.inject({ method: 'GET', url: '/me' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Basic abc' } })).statusCode).toBe(401);
    const r = await call('op-nobody', 'GET', '/me');
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/No AEGIS operator account/);
  });
  it('rejects suspended operators', async () => {
    expect((await call('op-obs', 'GET', '/me')).status).toBe(403);
  });
  it('/me returns the authoritative operator row', async () => {
    const { status, body } = await call('op-field', 'GET', '/me');
    expect(status).toBe(200);
    expect(body.operator.roleId).toBe('coordinator');
    expect([...body.operator.zones].sort()).toEqual(['Eastern Valleys', 'North Ridge']);
  });
});

describe('row-level security matches the client scope rules', () => {
  const world = seedWorld();
  for (const op of DEMO_OPERATORS.filter((o) => o.status === 'active')) {
    it(`${op.id} (${op.roleId}) sees exactly buildScope's communities and vehicles`, async () => {
      const p = await pull(op.id);
      const scope = buildScope(op.roleId, op.zones, world.communities, world.deliveries);
      const communities = p.changes.filter((c: any) => c.collection === 'communities').map((c: any) => c.id).sort();
      expect(communities).toEqual([...scope.communityIds].sort());
      const vehicles = p.changes.filter((c: any) => c.collection === 'vehicleState').map((c: any) => c.id);
      for (const v of vehicles) expect(scope.vehicleInScope(v), v).toBe(true);
    });
  }
});

describe('authorization', () => {
  it('denies a coordinator outside their zones and audits it', async () => {
    const { r } = await newRequest('op-field', 'c-duskwater', 100, 'out of zone');
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/outside your assigned zones/);
    const audit = (await call('op-admin', 'GET', '/audit?limit=20')).body;
    expect(audit.some((a: any) => a.action === 'Access denied' && a.actor_id === 'op-field')).toBe(true);
  });
  it('denies analyst writes', async () => {
    const r = await call('op-analyst', 'POST', '/commands/inventory.set', { input: { communityId: 'c-tamsin', resource: 'water', qty: 1 } });
    expect(r.status).toBe(403);
  });
  it('denies coordinator approvals', async () => {
    const { id } = await newRequest('op-field', 'c-tamsin', 100, 'coordinator approval attempt');
    const r = await call('op-field', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: '' });
    expect(r.status).toBe(403);
  });
  it('rejects malformed input', async () => {
    const r = await call('op-field', 'POST', '/commands/inventory.set', { input: { communityId: 'c-tamsin', resource: 'water', qty: 'lots' } });
    expect(r.status).toBe(422);
  });
  it('database policies hold even if the API layer were bypassed', async () => {
    const res = await sql.begin(async (tx) => {
      await tx`select set_config('app.role', 'coordinator', true), set_config('app.zones', '{"North Ridge"}', true), set_config('app.operator_id', 'op-field', true)`;
      return tx`update world_entities set data = data where collection = 'communities' and region = 'Southern Foothills'`;
    });
    expect(res.count).toBe(0);
  });
});

describe('sync protocol', () => {
  const ev = (qty: number, baseVersion: number, extra: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(), command: { name: 'inventory.set', input: { communityId: 'c-tamsin', resource: 'food', qty } },
    keys: [{ key: 'inventory:c-tamsin:food', baseVersion }], createdAt: new Date().toISOString(), offline: true, ...extra,
  });
  let first: any;

  it('replaying the same event returns the stored result (idempotent)', async () => {
    const e = ev(1234, 0);
    const a = await call('op-field', 'POST', '/sync/push', { deviceId: 'DEV-T1', events: [e] });
    const b = await call('op-field', 'POST', '/sync/push', { deviceId: 'DEV-T1', events: [e] });
    expect(a.body.results[0].ok).toBe(true);
    expect(b.body.results[0]).toEqual(a.body.results[0]);
    first = a.body.results[0];
  });
  it('a stale base version produces a conflict carrying the server value', async () => {
    const r = await call('op-admin', 'POST', '/sync/push', { deviceId: 'DEV-T2', events: [ev(99, 0)] });
    expect(r.body.results[0].ok).toBe(false);
    expect(r.body.results[0].conflict.value).toBe(1234);
    expect(r.body.results[0].conflict.by).toBe('Sam Rivera');
  });
  it('force (keep local) overrides the conflict', async () => {
    const r = await call('op-admin', 'POST', '/sync/push', { deviceId: 'DEV-T2', events: [ev(99, 0, { force: true })] });
    expect(r.body.results[0].ok).toBe(true);
    expect(first).toBeTruthy();
  });
});

describe('approval transaction', () => {
  it('server stamps model risk and draws stock exactly once', async () => {
    const before = await stock('water');
    const { id } = await newRequest('op-field', 'c-tamsin', 600, 'approval stamp test');
    const r = await call('op-admin', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: 'ok', opts: { quantity: 600, score: 1, risk: 'stable' } });
    expect(r.status).toBe(200);
    expect(await stock('water')).toBe(before - 600);
    const p = await pull('op-admin');
    const rq = p.changes.find((c: any) => c.collection === 'allocationRequests' && c.id === id).data;
    const al = p.changes.find((c: any) => c.collection === 'allocations' && c.id === rq.allocationId).data;
    expect(al.score).not.toBe(1); // client-supplied score is ignored
  });

  it('concurrent approvals that together exceed stock: exactly one succeeds, stock never negative', async () => {
    const avail = await stock('water');
    const qty = Math.floor(avail * 0.6);
    const a = await newRequest('op-field', 'c-tamsin', qty, 'race A');
    const b = await newRequest('op-field', 'c-kestrel', qty, 'race B');
    const results = await Promise.all([a.id, b.id].map((id) =>
      call('op-admin', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: 'race', opts: { quantity: qty } })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const after = await stock('water');
    expect(after).toBe(avail - qty);
    expect(after).toBeGreaterThanOrEqual(0);
  });
});

describe('audit', () => {
  it('hash chain verifies', async () => {
    const r = await call('op-admin', 'GET', '/audit/verify');
    expect(r.body.intact).toBe(true);
    expect(r.body.checked).toBeGreaterThan(5);
  });
  it('the audit log cannot be modified by the application role', async () => {
    await expect(sql`update audit_log set summary = 'tampered'`).rejects.toThrow(/permission denied/);
  });
  it('coordinator audit view is scoped', async () => {
    const rows = (await call('op-field', 'GET', '/audit?limit=200')).body;
    expect(rows.length).toBeGreaterThan(0);
    for (const a of rows) expect(a.actor_id === 'op-field' || ['North Ridge', 'Eastern Valleys'].includes(a.region)).toBe(true);
  });
});
