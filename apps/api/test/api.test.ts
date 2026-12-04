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
import { provisionDemoAccounts } from '../src/lib/provision';
import type { IdpSync } from '../src/lib/keycloak';
import type { Config } from '../src/config';

let app: FastifyInstance;
let sql: Sql;

const config = (databaseUrl: string): Config => ({
  mode: 'demo', port: 0, host: '127.0.0.1', corsOrigins: [], databaseUrl, redisUrl: null, oidc: null, devTokens: true, keycloakAdmin: null, s3: null, accountSwitch: { enabled: true, clientId: 'aegis-cli' }, routing: { osrmUrl: null, isPublicDemo: false },
});

type Res = { status: number; body: any };
const call = async (op: string, method: 'GET' | 'POST', url: string, payload?: unknown): Promise<Res> => {
  const r = await app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer dev:${op}` } });
  return { status: r.statusCode, body: r.json() };
};
const pull = async (op: string) => (await call(op, 'GET', '/sync/pull?since=0')).body;
const stock = async (key: string) => (await pull('op-admin')).changes.find((c: any) => c.collection === 'centralStock' && c.id === key).data.available as number;
/** Stock row of one district depot. */
const depotRow = async (depotId: string, key: string, op = 'op-admin') => (await pull(op)).changes.find((c: any) => c.collection === 'depotStock' && c.id === `${depotId}:${key}`)?.data;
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
    const email = `suspended.${Date.now()}@aegis.test`;
    const created = await call('op-admin', 'POST', '/operators', { name: 'Suspended Tester', email, roleId: 'analyst', zones: [] });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const id = (await pull('op-admin')).changes.find((c: any) => c.collection === 'operators' && c.data.email === email).id as string;
    expect((await call(id, 'GET', '/me')).status).toBe(200);
    expect((await call('op-admin', 'POST', `/operators/${id}`, { status: 'suspended' })).status).toBe(200);
    expect((await call(id, 'GET', '/me')).status).toBe(403);
  });
  it('/me returns the authoritative operator row', async () => {
    for (const [id, region] of [['op-kamrup', 'Kamrup Metropolitan'], ['op-dibrugarh', 'Dibrugarh'], ['op-dhemaji', 'Dhemaji'], ['op-barpeta', 'Barpeta']]) {
      const { status, body } = await call(id, 'GET', '/me');
      expect(status).toBe(200);
      expect(body.operator.roleId).toBe('coordinator');
      expect(body.operator.zones).toEqual([region]);
      expect(JSON.stringify(body)).not.toMatch(/password|hash/i);
    }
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
    const { r } = await newRequest('op-dhemaji', 'c-howly', 100, 'out of zone');
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/outside your assigned region/);
    const audit = (await call('op-admin', 'GET', '/audit?limit=20')).body;
    expect(audit.some((a: any) => a.action === 'Access denied' && a.actor_id === 'op-dhemaji')).toBe(true);
  });
  it('denies analyst writes', async () => {
    const r = await call('op-analyst', 'POST', '/commands/inventory.set', { input: { communityId: 'c-gogamukh', resource: 'water', qty: 1 } });
    expect(r.status).toBe(403);
  });
  it('denies coordinator approvals', async () => {
    const { id } = await newRequest('op-dhemaji', 'c-gogamukh', 100, 'coordinator approval attempt');
    const r = await call('op-dhemaji', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: '' });
    expect(r.status).toBe(403);
  });
  it('rejects malformed input', async () => {
    const r = await call('op-dhemaji', 'POST', '/commands/inventory.set', { input: { communityId: 'c-gogamukh', resource: 'water', qty: 'lots' } });
    expect(r.status).toBe(422);
  });
  it('database policies hold even if the API layer were bypassed', async () => {
    const res = await sql.begin(async (tx) => {
      await tx`select set_config('app.role', 'coordinator', true), set_config('app.zones', '{"Dhemaji"}', true), set_config('app.operator_id', 'op-dhemaji', true)`;
      return tx`update world_entities set data = data where collection = 'communities' and region = 'Barpeta'`;
    });
    expect(res.count).toBe(0);
  });
});

describe('sync protocol', () => {
  const ev = (qty: number, baseVersion: number, extra: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(), command: { name: 'inventory.set', input: { communityId: 'c-gogamukh', resource: 'food', qty } },
    keys: [{ key: 'inventory:c-gogamukh:food', baseVersion }], createdAt: new Date().toISOString(), offline: true, ...extra,
  });
  let first: any;

  it('replaying the same event returns the stored result (idempotent)', async () => {
    const e = ev(1234, 0);
    const a = await call('op-admin', 'POST', '/sync/push', { deviceId: 'DEV-T1', events: [e] });
    const b = await call('op-admin', 'POST', '/sync/push', { deviceId: 'DEV-T1', events: [e] });
    expect(a.body.results[0].ok).toBe(true);
    expect(b.body.results[0]).toEqual(a.body.results[0]);
    first = a.body.results[0];
  });
  it('a stale base version produces a conflict carrying the server value', async () => {
    const r = await call('op-admin', 'POST', '/sync/push', { deviceId: 'DEV-T2', events: [ev(99, 0)] });
    expect(r.body.results[0].ok).toBe(false);
    expect(r.body.results[0].conflict.value).toBe(1234);
    expect(r.body.results[0].conflict.by).toBe('AEGIS Administrator');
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
    const depotBefore = (await depotRow('dp-dhemaji', 'water')).available;
    const { id } = await newRequest('op-dhemaji', 'c-gogamukh', 600, 'approval stamp test');
    const r = await call('op-admin', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: 'ok', opts: { quantity: 600, score: 1, risk: 'stable' } });
    expect(r.status).toBe(200);
    expect(await stock('water')).toBe(before - 600);
    expect((await depotRow('dp-dhemaji', 'water')).available).toBe(depotBefore - 600); // drawn from the serving district depot
    const p = await pull('op-admin');
    const rq = p.changes.find((c: any) => c.collection === 'allocationRequests' && c.id === id).data;
    const al = p.changes.find((c: any) => c.collection === 'allocations' && c.id === rq.allocationId).data;
    expect(al.score).not.toBe(1); // client-supplied score is ignored
  });

  it('concurrent approvals that together exceed stock: exactly one succeeds, stock never negative', async () => {
    const avail = (await depotRow('dp-dhemaji', 'water')).available;
    const qty = Math.floor(avail * 0.6);
    const a = await newRequest('op-dhemaji', 'c-gogamukh', qty, 'race A');
    const b = await newRequest('op-dhemaji', 'c-silapathar', qty, 'race B');
    const results = await Promise.all([a.id, b.id].map((id) =>
      call('op-admin', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: 'race', opts: { quantity: qty } })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const after = (await depotRow('dp-dhemaji', 'water')).available;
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
    const rows = (await call('op-dhemaji', 'GET', '/audit?limit=200')).body;
    expect(rows.length).toBeGreaterThan(0);
    for (const a of rows) expect(a.actor_id === 'op-dhemaji' || a.region === 'Dhemaji').toBe(true);
  });
});

describe('regions', () => {
  it('stores exactly the four Assam districts with HQ points and verified boundaries', async () => {
    const rows = await sql.begin(async (tx) => {
      await tx`select set_config('app.role', 'admin', true)`;
      return tx<{ name: string; state: string; has_boundary: boolean; hq_inside: boolean }[]>`
        select name, state, boundary is not null as has_boundary, coalesce(ST_Covers(boundary, hq), false) as hq_inside from regions order by name`;
    });
    expect(rows.map((r) => r.name)).toEqual(['Barpeta', 'Dhemaji', 'Dibrugarh', 'Kamrup Metropolitan']);
    for (const r of rows) expect(r, r.name).toMatchObject({ state: 'Assam', has_boundary: true, hq_inside: true });
  });
  it('GET /regions returns boundaries and backend statistics; a field operator only gets statistics for their district', async () => {
    const admin = await call('op-admin', 'GET', '/regions?boundaries=true');
    expect(admin.status).toBe(200);
    expect(admin.body).toHaveLength(4);
    for (const r of admin.body) {
      expect(r.boundary.type).toBe('MultiPolygon');
      expect(r.stats.communities).toBe(3);
      expect(r.populationSource).toBe('simulated');
    }
    const field = (await call('op-barpeta', 'GET', '/regions')).body;
    expect(field.filter((r: any) => r.stats).map((r: any) => r.name)).toEqual(['Barpeta']);
  });
  it('rejects records that reference an unconfigured region', async () => {
    const r = await call('op-admin', 'POST', '/operators', { name: 'Ghost', email: 'ghost@aegis.demo', roleId: 'coordinator', zones: ['North Ridge'] });
    expect(r.status).toBe(422);
  });
});

describe('default account provisioning', () => {
  const noIdp: IdpSync = { enabled: false, syncOperator: async () => undefined, ensureUser: async () => { throw new Error('x'); }, setPassword: async () => undefined, issueTemporaryPassword: async () => '', deleteUserByEmail: async () => false };
  const countByEmail = async () => sql.begin(async (tx) => {
    await tx`select set_config('app.role', 'admin', true)`;
    return tx<{ email: string; n: number }[]>`select lower(email) as email, count(*)::int as n from operators group by lower(email) having count(*) > 1`;
  });
  it('is idempotent: a second run changes nothing and never duplicates accounts', async () => {
    const first = await provisionDemoAccounts(sql, noIdp, {});
    expect(first.created).toEqual([]);
    const second = await provisionDemoAccounts(sql, noIdp, {});
    expect(second.created).toEqual([]);
    expect(second.restored).toEqual([]);
    expect(second.unchanged).toHaveLength(DEMO_OPERATORS.length);
    expect(await countByEmail()).toEqual([]);
  });
  it('reset restores a changed default operator to its district', async () => {
    expect((await call('op-admin', 'POST', '/operators/op-kamrup', { zones: ['Barpeta'] })).status).toBe(200);
    const res = await provisionDemoAccounts(sql, noIdp, {}, { reset: true });
    expect(res.restored).toContain('operator.kamrup@aegis.demo');
    expect((await call('op-kamrup', 'GET', '/me')).body.operator.zones).toEqual(['Kamrup Metropolitan']);
  });
});

describe('credential reset', () => {
  it('is administrator-only and needs identity-provider access', async () => {
    expect((await call('op-kamrup', 'POST', '/operators/op-dhemaji/reset-credentials', {})).status).toBe(403);
    expect((await call('op-admin', 'POST', '/operators/op-dhemaji/reset-credentials', {})).status).toBe(503);
  });
  it('returns a one-time temporary password (no-store) that is never written to the audit log', async () => {
    const calls: string[] = [];
    const idp: IdpSync = { enabled: true, syncOperator: async () => undefined, ensureUser: async () => ({ id: 'kc', created: false }), setPassword: async () => undefined,
      issueTemporaryPassword: async (op) => { calls.push(op.email); return 'Temp-Pass-Xy9#abcdefgh'; }, deleteUserByEmail: async () => false };
    const { app: app2 } = await buildApp(config(inject('testDatabaseUrl')), { sql, storage: null, idp });
    await app2.ready();
    try {
      const r = await app2.inject({ method: 'POST', url: '/operators/op-dhemaji/reset-credentials', payload: {}, headers: { authorization: 'Bearer dev:op-admin' } });
      expect(r.statusCode).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.json()).toMatchObject({ operatorId: 'op-dhemaji', temporaryPassword: 'Temp-Pass-Xy9#abcdefgh', mustChangeAtNextSignIn: true });
      expect(calls).toEqual(['operator.dhemaji@aegis.demo']);
      const audit = (await call('op-admin', 'GET', '/audit?limit=50')).body;
      expect(audit.some((a: any) => a.action === 'Credentials reset')).toBe(true);
      expect(JSON.stringify(audit)).not.toContain('Temp-Pass-Xy9#abcdefgh');
    } finally { await app2.close(); }
  });
});

describe('operator self-service', () => {
  it('a field operator updates their own availability; the administrator sees it', async () => {
    const r = await call('op-barpeta', 'POST', '/commands/profile.update', { input: { availability: 'off_duty' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const op = (await pull('op-admin')).changes.find((c: any) => c.collection === 'operators' && c.id === 'op-barpeta').data;
    expect(op.availability).toBe('off_duty');
    await call('op-barpeta', 'POST', '/commands/profile.update', { input: { availability: 'available' } });
  });
  it('the database refuses a self-update of role or status even if the API were bypassed', async () => {
    await expect(sql.begin(async (tx) => {
      await tx`select set_config('app.role', 'coordinator', true), set_config('app.zones', '{"Barpeta"}', true), set_config('app.operator_id', 'op-barpeta', true)`;
      await tx`update operators set role = 'admin' where id = 'op-barpeta'`;
    })).rejects.toThrow(/only an administrator/);
  });
});

describe('inventory management', () => {
  const onHand = async (cid: string, key: string) => (await pull('op-admin')).changes.find((c: any) => c.collection === 'communities' && c.id === cid).data.inventory[key] as number;
  const ledger = async (op: string) => (await pull(op)).changes.filter((c: any) => c.collection === 'inventoryLedger').map((c: any) => c.data);
  const adjustDepot = (op: string, depotId: string, body: Record<string, unknown>) => call(op, 'POST', `/depots/${depotId}/inventory`, body);
  const OWN: [string, string, string][] = [['op-kamrup', 'dp-guwahati', 'Kamrup Metropolitan'], ['op-dibrugarh', 'dp-dibrugarh', 'Dibrugarh'], ['op-dhemaji', 'dp-dhemaji', 'Dhemaji'], ['op-barpeta', 'dp-barpeta', 'Barpeta']];

  it('each field operator edits their own district depot; the change and its history persist in the database', async () => {
    for (const [op, depotId, region] of OWN) {
      const before = await depotRow(depotId, 'medicine');
      const total = await stock('medicine');
      const reason = `Supplies received at ${depotId} ${Date.now()}`;
      const r = await adjustDepot(op, depotId, { resource: 'medicine', kind: 'increase', quantity: 50, reason });
      expect(r.status, `${op}: ${JSON.stringify(r.body)}`).toBe(200);
      expect((await depotRow(depotId, 'medicine')).available).toBe(before.available + 50);
      expect(await stock('medicine')).toBe(total + 50);
      const entry = (await ledger(op)).find((e: any) => e.reason === reason);
      expect(entry).toMatchObject({ location: 'depot', depotId, resource: 'medicine', kind: 'increase', field: 'available', before: before.available, after: before.available + 50, byId: op });
      expect(Date.parse(entry.at)).toBeGreaterThan(0);
      // Stored with the depot's district, so row-level security scopes it.
      const [row] = await sql.begin(async (tx) => { await tx`select set_config('app.role', 'admin', true)`; return tx`select region, data->>'reason' as reason from world_entities where collection = 'inventoryLedger' and id = ${entry.id}`; });
      expect(row).toMatchObject({ region, reason });
    }
  });

  it('operators are blocked from every other district depot (403 + audited); administrators edit all four', async () => {
    for (const [op, mine] of OWN) {
      for (const [, other] of OWN.filter(([, d]) => d !== mine)) {
        const before = (await depotRow(other, 'food')).available;
        const r = await adjustDepot(op, other, { resource: 'food', kind: 'increase', quantity: 1, reason: 'cross-district attempt' });
        expect(r.status, `${op} → ${other}`).toBe(403);
        expect(r.body.error).toMatch(/outside your assigned region/);
        expect((await call(op, 'POST', `/depots/${other}/inventory/food/threshold`, { minThreshold: 1, reason: 'attempt' })).status).toBe(403);
        expect((await depotRow(other, 'food')).available).toBe(before);
      }
      // Other districts' depot rows are not even readable.
      const visible = (await pull(op)).changes.filter((c: any) => c.collection === 'depotStock').map((c: any) => c.data.depotId);
      expect(new Set(visible)).toEqual(new Set([mine]));
    }
    const audit = (await call('op-admin', 'GET', '/audit?limit=100')).body;
    expect(audit.some((a: any) => a.action === 'Access denied' && a.actor_id === 'op-kamrup' && /Dibrugarh District Depot|Dhemaji District Depot|Barpeta District Depot/.test(a.summary))).toBe(true);
    for (const [, depotId] of OWN) {
      const before = (await depotRow(depotId, 'food')).available;
      expect((await adjustDepot('op-admin', depotId, { resource: 'food', kind: 'increase', quantity: 5, reason: 'Admin top-up' })).status).toBe(200);
      expect((await depotRow(depotId, 'food')).available).toBe(before + 5);
    }
    expect((await adjustDepot('op-analyst', 'dp-dhemaji', { resource: 'food', kind: 'increase', quantity: 1, reason: 'analyst attempt' })).status).toBe(403);
  });

  it('rejects negative stock, missing reasons and receiving more than is incoming', async () => {
    const s = await depotRow('dp-barpeta', 'fuel');
    expect((await adjustDepot('op-barpeta', 'dp-barpeta', { resource: 'fuel', kind: 'damaged', quantity: s.available + 1, reason: 'too much' })).status).toBe(422);
    expect((await adjustDepot('op-barpeta', 'dp-barpeta', { resource: 'fuel', kind: 'increase', quantity: 10, reason: '' })).status).toBe(422);
    expect((await adjustDepot('op-barpeta', 'dp-barpeta', { resource: 'fuel', kind: 'receive_incoming', quantity: s.incoming + 1, reason: 'receipt' })).status).toBe(422);
    expect((await adjustDepot('op-barpeta', 'dp-barpeta', { resource: 'fuel', kind: 'increase', quantity: -5, reason: 'negative' })).status).toBe(422);
    expect((await depotRow('dp-barpeta', 'fuel')).available).toBe(s.available);
  });

  it('records incoming supply, receives it, writes off expired stock and updates the minimum threshold', async () => {
    const s0 = await depotRow('dp-dibrugarh', 'hygiene');
    expect((await adjustDepot('op-dibrugarh', 'dp-dibrugarh', { resource: 'hygiene', kind: 'incoming', quantity: 300, reason: 'Truck dispatched from Guwahati' })).status).toBe(200);
    expect((await adjustDepot('op-dibrugarh', 'dp-dibrugarh', { resource: 'hygiene', kind: 'receive_incoming', quantity: 300, reason: 'Truck arrived' })).status).toBe(200);
    expect((await adjustDepot('op-dibrugarh', 'dp-dibrugarh', { resource: 'hygiene', kind: 'expired', quantity: 20, reason: 'Expired lot written off' })).status).toBe(200);
    expect((await call('op-dibrugarh', 'POST', '/depots/dp-dibrugarh/inventory/hygiene/threshold', { minThreshold: 999, reason: 'Monsoon buffer' })).status).toBe(200);
    const s1 = await depotRow('dp-dibrugarh', 'hygiene');
    expect(s1).toMatchObject({ available: s0.available + 300 - 20, incoming: s0.incoming, minThreshold: 999 });
  });

  it('allocations draw on the serving depot, respect reserved stock, and appear in the depot history', async () => {
    const s = await depotRow('dp-dhemaji', 'nutrition');
    const reservedBefore = (await pull('op-admin')).changes.filter((c: any) => c.collection === 'deliveries' && c.data.depotId === 'dp-dhemaji' && c.data.resource === 'nutrition' && ['pending', 'assigned'].includes(c.data.status)).reduce((n: number, c: any) => n + c.data.quantity, 0);
    expect((await adjustDepot('op-dhemaji', 'dp-dhemaji', { resource: 'nutrition', kind: 'count', quantity: reservedBefore + 100, reason: 'Physical count' })).status).toBe(200);
    expect((await depotRow('dp-dhemaji', 'nutrition')).available).toBe(100);
    const big = await call('op-dhemaji', 'POST', '/allocation-requests', { communityId: 'c-gogamukh', resource: 'nutrition', quantity: 150, priority: 'high', reason: 'inv-sync-big' });
    expect(big.status).toBe(200);
    const id = (await pull('op-admin')).changes.find((c: any) => c.collection === 'allocationRequests' && c.data.reason === 'inv-sync-big').data.id;
    expect((await call('op-admin', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: 'x', opts: { quantity: 150 } })).status).toBe(422);
    expect((await call('op-admin', 'POST', `/allocation-requests/${id}/review`, { decision: 'approved', note: 'x', opts: { quantity: 60 } })).status).toBe(200);
    expect((await depotRow('dp-dhemaji', 'nutrition')).available).toBe(40);
    expect((await ledger('op-dhemaji')).some((e: any) => e.kind === 'allocation' && e.depotId === 'dp-dhemaji' && e.resource === 'nutrition' && e.before === 100 && e.after === 40)).toBe(true);
    // The 60 reserved for the new delivery cannot be written off or counted away.
    expect((await adjustDepot('op-dhemaji', 'dp-dhemaji', { resource: 'nutrition', kind: 'damaged', quantity: 41, reason: 'too much' })).status).toBe(422);
    expect((await adjustDepot('op-dhemaji', 'dp-dhemaji', { resource: 'nutrition', kind: 'count', quantity: reservedBefore + 59, reason: 'recount' })).status).toBe(422);
    await adjustDepot('op-admin', 'dp-dhemaji', { resource: 'nutrition', kind: 'increase', quantity: Math.max(1, s.available - 40), reason: 'Restore test stock' });
  });

  it('field operators cannot edit community inventory, network receipts or verify reports (API and direct database)', async () => {
    expect((await call('op-dhemaji', 'POST', '/inventory/adjust', { location: 'community', communityId: 'c-gogamukh', resource: 'food', kind: 'increase', quantity: 1, reason: 'attempt' })).status).toBe(403);
    expect((await call('op-dhemaji', 'POST', '/commands/central.receiveIncoming', { input: { key: 'food' } })).status).toBe(403);
    expect((await call('op-dhemaji', 'POST', '/commands/inventory.set', { input: { communityId: 'c-gogamukh', resource: 'food', qty: 1 } })).status).toBe(403);
    expect((await call('op-dhemaji', 'POST', '/reports/FR-1055/verify', { status: 'verified', note: 'self' })).status).toBe(403);
    const denied = (await call('op-admin', 'GET', '/audit?limit=60')).body;
    expect(denied.some((a: any) => a.action === 'Access denied' && a.actor_id === 'op-dhemaji')).toBe(true);
  });

  it('operator stock-damage report changes stock only after administrator verification; history is district-scoped', async () => {
    const before = await onHand('c-gogamukh', 'food');
    const title = `Damaged rice sacks ${Date.now()}`;
    const r = await call('op-dhemaji', 'POST', '/commands/report.submit', { input: { communityId: 'c-gogamukh', category: 'stock_damage', title, description: 'Floodwater entered the store room.', resource: 'food', source: 'Field Officer', confidence: 80, priority: 'high', evidence: [], payload: { stockAdjustment: { resource: 'food', delta: -40, cause: 'damaged' } } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await onHand('c-gogamukh', 'food')).toBe(before);
    const id = (await pull('op-admin')).changes.find((c: any) => c.collection === 'reports' && c.data.title === title).data.id;
    expect((await call('op-admin', 'POST', `/reports/${id}/verify`, { status: 'verified', note: 'Photos checked' })).status).toBe(200);
    expect(await onHand('c-gogamukh', 'food')).toBe(before - 40);
    const mine = await ledger('op-dhemaji');
    expect(mine.some((e: any) => e.ref === id && e.kind === 'damaged' && e.after === before - 40)).toBe(true);
    // Field operators see their district's entries (including depot allocations to it) and depot-wide changes, never another district's.
    expect(mine.every((e: any) => !e.communityId || ['c-silapathar', 'c-gogamukh', 'c-jonai'].includes(e.communityId))).toBe(true);
    expect((await ledger('op-kamrup')).some((e: any) => e.communityId === 'c-gogamukh')).toBe(false);
    expect((await ledger('op-kamrup')).some((e: any) => e.ref === id)).toBe(false);
  });
});

describe('password-confirmed account switching', () => {
  // The identity provider is stubbed (no Keycloak in unit tests): it accepts one password per account and issues a dev
  // token, which the endpoint then authenticates exactly like any other request. The live Keycloak path is exercised by
  // the end-to-end script.
  const SECRET = 'Correct-Horse-7';
  let sw: FastifyInstance;
  const grants: string[] = [];
  const ended: string[] = [];
  beforeAll(async () => {
    ({ app: sw } = await buildApp(config(inject('testDatabaseUrl')), {
      sql, storage: null,
      passwordGrant: async (email, password) => {
        grants.push(email);
        const op = DEMO_OPERATORS.find((o) => o.email === email);
        return op && password === SECRET ? { ok: true, tokens: { access_token: `dev:${op.id}`, refresh_token: `refresh-for-${op.id}`, id_token: 'i', expires_in: 900, token_type: 'Bearer' } } : { ok: false, reason: 'invalid' };
      },
      sessionGrant: {
        refresh: async (rt) => (rt.startsWith('refresh-for-') ? { access_token: `dev:${rt.slice(12)}`, refresh_token: rt, expires_in: 900, token_type: 'Bearer' } : null),
        end: async (rt) => { ended.push(rt); },
      },
    }));
    await sw.ready();
  });
  afterAll(async () => { await sw?.close(); });
  const swCall = async (op: string, method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const r = await sw.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer dev:${op}` } });
    return { status: r.statusCode, body: r.json(), headers: r.headers };
  };

  it('lists the other default accounts (name, email, role) without any credential fields', async () => {
    const r = await swCall('op-admin', 'GET', '/auth/switch-accounts');
    expect(r.status).toBe(200);
    expect(r.body.accounts.map((a: any) => a.id).sort()).toEqual(['op-analyst', 'op-barpeta', 'op-dhemaji', 'op-dibrugarh', 'op-kamrup']);
    expect(JSON.stringify(r.body)).not.toMatch(/password|hash|secret/i);
    expect(r.body.accounts.find((a: any) => a.id === 'op-kamrup')).toMatchObject({ email: 'operator.kamrup@aegis.demo', role: 'Field Operator', zones: ['Kamrup Metropolitan'] });
  });

  it('switches to every default account with the correct password, and audits each switch', async () => {
    for (const target of DEMO_OPERATORS.filter((o) => o.id !== 'op-admin')) {
      const r = await swCall('op-admin', 'POST', '/auth/switch', { email: target.email, password: SECRET });
      expect(r.status, `${target.id}: ${JSON.stringify(r.body)}`).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body.operator).toMatchObject({ id: target.id, roleId: target.roleId, zones: target.zones });
      expect(r.body.tokens.access_token).toBe(`dev:${target.id}`);
      // The new session resolves to the selected account with its own role and district.
      const me = await swCall(target.id, 'GET', '/me');
      expect(me.body.operator).toMatchObject({ id: target.id, roleId: target.roleId });
    }
    const back = await swCall('op-kamrup', 'POST', '/auth/switch', { email: 'admin@aegis.demo', password: SECRET });
    expect(back.status).toBe(200);
    const audit = (await call('op-admin', 'GET', '/audit?limit=100')).body;
    const switched = audit.filter((a: any) => a.action === 'Account switched');
    expect(switched.length).toBeGreaterThanOrEqual(6);
    expect(switched.some((a: any) => a.actor_id === 'op-admin' && a.entity_id === 'op-dibrugarh' && /AEGIS Administrator \(Administrator\) → Assam Operator 02 \(Field Operator, Dibrugarh\)/.test(a.summary))).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(SECRET);
  });

  it('a wrong password is refused, changes nothing and returns no tokens', async () => {
    const r = await swCall('op-dhemaji', 'POST', '/auth/switch', { email: 'admin@aegis.demo', password: 'wrong-password' });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/Incorrect password/);
    expect(r.body.tokens).toBeUndefined();
    const audit = (await call('op-admin', 'GET', '/audit?limit=20')).body;
    expect(audit.some((a: any) => a.action === 'Account switch failed' && a.actor_id === 'op-dhemaji')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain('wrong-password');
  });

  it('validates input and refuses unknown accounts, the current account and unauthenticated callers', async () => {
    expect((await swCall('op-admin', 'POST', '/auth/switch', { email: 'admin@aegis.demo' })).status).toBe(400);
    expect((await swCall('op-admin', 'POST', '/auth/switch', { email: 'nobody@aegis.demo', password: SECRET })).status).toBe(404);
    expect((await swCall('op-admin', 'POST', '/auth/switch', { email: 'admin@aegis.demo', password: SECRET })).status).toBe(422);
    expect((await sw.inject({ method: 'POST', url: '/auth/switch', payload: { email: 'admin@aegis.demo', password: SECRET } })).statusCode).toBe(401);
  });

  it('renews and ends a switched session through the API (no access token needed); invalid refresh tokens are refused', async () => {
    const ok = await sw.inject({ method: 'POST', url: '/auth/refresh', payload: { refresh_token: 'refresh-for-op-barpeta' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json().tokens.access_token).toBe('dev:op-barpeta');
    expect((await sw.inject({ method: 'POST', url: '/auth/refresh', payload: { refresh_token: 'not-a-valid-token' } })).statusCode).toBe(401);
    expect((await sw.inject({ method: 'POST', url: '/auth/session/end', payload: { refresh_token: 'refresh-for-op-barpeta' } })).statusCode).toBe(204);
    expect(ended).toContain('refresh-for-op-barpeta');
  });

  it('is disabled when no identity provider is configured', async () => {
    expect((await call('op-admin', 'GET', '/auth/switch-accounts')).status).toBe(404);
    expect((await call('op-admin', 'POST', '/auth/switch', { email: 'operator.kamrup@aegis.demo', password: SECRET })).status).toBe(404);
  });
});
