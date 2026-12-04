import { describe, expect, it } from 'vitest';
import { applyCommand, COMMAND_NAMES, COMMAND_PERMISSION, depotCommitments, type Command, type EngineContext } from './engine';
import { buildRecommendations } from '../services/allocationService';
import { runCore } from '../services/modelService';
import { seedWorld, type World } from './world';
import { hasPermission, type RoleId } from '../auth/roles';

let n = 0;
const ctx = (operatorId: string, roleId: RoleId, extra: Partial<EngineContext> = {}): EngineContext => ({
  operatorId, roleId, actor: operatorId, now: '2026-01-10T08:00:00.000Z', offline: false, uuid: () => `uuid-${++n}`, ...extra,
});
const ADMIN = ctx('op-admin', 'admin');
const FIELD = ctx('op-dhemaji', 'coordinator'); // Assam Operator 03 — Dhemaji
const ANALYST = ctx('op-analyst', 'analyst');

const request = (communityId: string, quantity = 500): Command => ({ name: 'allocation.request', input: { communityId, resource: 'water', quantity, priority: 'high', reason: 'test' } });
const run = (w: World, cmd: Command, c: EngineContext) => applyCommand(w, cmd, c);
const ok = <T,>(r: ReturnType<typeof applyCommand<T>>) => { if (!r.ok) throw new Error(r.error); return r; };

describe('permissions', () => {
  it('maps every command to a permission, except the two ownership-checked ones', () => {
    const selfService = ['profile.update', 'allocation.withdraw'];
    for (const name of COMMAND_NAMES) if (!selfService.includes(name)) expect(COMMAND_PERMISSION[name], name).toBeTruthy();
  });

  it('only the requester or an administrator can withdraw a request', () => {
    const w = ok(run(seedWorld(), request('c-gogamukh'), FIELD)).world;
    const id = w.allocationRequests[0].id;
    const other = run(w, { name: 'allocation.withdraw', input: { id } }, ctx('op-barpeta', 'coordinator'));
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.denied?.permission).toBe('allocation.withdraw');
    expect(run(w, { name: 'allocation.withdraw', input: { id } }, ANALYST).ok).toBe(false);
    expect(run(w, { name: 'allocation.withdraw', input: { id } }, FIELD).ok).toBe(true);
    expect(run(w, { name: 'allocation.withdraw', input: { id } }, ADMIN).ok).toBe(true);
  });

  it('analyst is read-only: every command is denied', () => {
    const w = seedWorld();
    for (const name of COMMAND_NAMES) {
      const perm = COMMAND_PERMISSION[name];
      if (!perm || hasPermission('analyst', perm as never)) continue;
      const r = run(w, { name, input: {} } as Command, ANALYST);
      expect(r.ok, name).toBe(false);
    }
    const r = run(w, { name: 'inventory.set', input: { communityId: 'c-gogamukh', resource: 'water', qty: 1 } }, ANALYST);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.denied?.permission).toBe('inventory.edit');
  });

  it('coordinator cannot approve requests or change settings', () => {
    const w = ok(run(seedWorld(), request('c-gogamukh'), FIELD)).world;
    const id = w.allocationRequests[0].id;
    expect(run(w, { name: 'allocation.review', input: { id, decision: 'approved', note: '' } }, FIELD).ok).toBe(false);
    expect(run(w, { name: 'settings.thresholds', input: { criticalDays: 99 } } as Command, FIELD).ok).toBe(false);
  });

  it('suspended operators are refused even with a permitted role', () => {
    const w = ok(run(seedWorld(), { name: 'operator.update', input: { id: 'op-dhemaji', patch: { status: 'suspended' } } }, ADMIN)).world;
    const r = run(w, request('c-gogamukh'), FIELD);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/suspended/);
  });

  it('system context bypasses permission checks', () => {
    const r = run(seedWorld(), { name: 'inventory.set', input: { communityId: 'c-howly', resource: 'water', qty: 900 } }, ctx('hq', 'admin', { operatorId: null, roleId: null, system: true }));
    expect(r.ok).toBe(true);
  });
});

describe('zone scope', () => {
  it('coordinator can act inside their zones', () => {
    expect(run(seedWorld(), request('c-gogamukh'), FIELD).ok).toBe(true);
    expect(run(seedWorld(), request('c-silapathar'), FIELD).ok).toBe(true);
  });

  it('coordinator is denied outside their zones, with the zone named', () => {
    const r = run(seedWorld(), request('c-howly'), FIELD);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(/Howly is outside your assigned region \(Dhemaji\)/);
      expect(r.denied?.target?.communityId).toBe('c-howly');
    }
  });

  it('admin is global', () => {
    expect(run(seedWorld(), request('c-howly'), ADMIN).ok).toBe(true);
  });
});

describe('request → approval', () => {
  it('approval creates an allocation and delivery and draws depot stock exactly once', () => {
    const w0 = ok(run(seedWorld(), request('c-gogamukh', 700), FIELD)).world;
    const id = w0.allocationRequests[0].id;
    const before = w0.centralStock.find((s) => s.key === 'water')!.available;
    const r = ok(run(w0, { name: 'allocation.review', input: { id, decision: 'approved', note: 'ok', opts: { quantity: 700 } } }, ADMIN));
    const rq = r.world.allocationRequests.find((x) => x.id === id)!;
    expect(rq.status).toBe('approved');
    expect(r.world.allocations.find((a) => a.id === rq.allocationId)?.quantity).toBe(700);
    expect(r.world.centralStock.find((s) => s.key === 'water')!.available).toBe(before - 700);
    expect(r.effects.audit.some((a) => a.action === 'Request approved')).toBe(true);
    // A second review of the same request is rejected.
    expect(run(r.world, { name: 'allocation.review', input: { id, decision: 'approved', note: 'again' } }, ADMIN).ok).toBe(false);
  });

  it('cannot allocate more than the depot holds', () => {
    const w = seedWorld();
    const avail = w.centralStock.find((s) => s.key === 'water')!.available;
    const w1 = ok(run(w, request('c-gogamukh', avail + 1), FIELD)).world;
    const r = run(w1, { name: 'allocation.review', input: { id: w1.allocationRequests[0].id, decision: 'approved', note: '', opts: { quantity: avail + 1 } } }, ADMIN);
    expect(r.ok).toBe(false);
    expect(w1.centralStock.find((s) => s.key === 'water')!.available).toBe(avail);
  });

  it('is pure: the input world is never mutated', () => {
    const w = seedWorld();
    const snapshot = JSON.stringify(w);
    run(w, request('c-gogamukh'), FIELD);
    run(w, { name: 'inventory.set', input: { communityId: 'c-gogamukh', resource: 'water', qty: 1 } }, ADMIN);
    expect(JSON.stringify(w)).toBe(snapshot);
  });

  it('replays client-generated ids so client and server agree', () => {
    const r = ok(run(seedWorld(), request('c-gogamukh'), { ...FIELD, presetIds: ['RQ-999-TEST'] }));
    expect(r.world.allocationRequests[0].id).toBe('RQ-999-TEST');
    expect(r.ids).toContain('RQ-999-TEST');
  });
});

const KAMRUP = ctx('op-kamrup', 'coordinator');
const DIBRUGARH = ctx('op-dibrugarh', 'coordinator');
const BARPETA = ctx('op-barpeta', 'coordinator');

describe('Assam regions and default operators', () => {
  it('seeds exactly one field operator per district, each scoped to its own district', () => {
    const w = seedWorld();
    const field = w.operators.filter((o) => o.roleId === 'coordinator');
    expect(field.map((o) => [o.id, o.zones]).sort()).toEqual([
      ['op-barpeta', ['Barpeta']], ['op-dhemaji', ['Dhemaji']], ['op-dibrugarh', ['Dibrugarh']], ['op-kamrup', ['Kamrup Metropolitan']],
    ]);
    expect(new Set(w.operators.map((o) => o.email)).size).toBe(w.operators.length);
    expect(w.operators.some((o) => 'password' in o)).toBe(false);
  });

  it('each operator may act only in their own district', () => {
    const cases: [EngineContext, string, string][] = [[KAMRUP, 'c-sonapur', 'c-tingkhong'], [DIBRUGARH, 'c-tingkhong', 'c-howly'], [FIELD, 'c-jonai', 'c-azara'], [BARPETA, 'c-howly', 'c-gogamukh']];
    for (const [c, inside, outside] of cases) {
      expect(run(seedWorld(), request(inside), c).ok, `${c.operatorId} → ${inside}`).toBe(true);
      expect(run(seedWorld(), request(outside), c).ok, `${c.operatorId} → ${outside}`).toBe(false);
    }
  });

  it('every community belongs to one of the four configured districts', () => {
    const regions = new Set(seedWorld().communities.map((c) => c.region));
    expect([...regions].sort()).toEqual(['Barpeta', 'Dhemaji', 'Dibrugarh', 'Kamrup Metropolitan']);
  });
});

describe('operator management', () => {
  it('admin creates an operator; duplicates, unknown regions and non-admins are refused', () => {
    const input = { name: 'Assam Operator 05', email: 'op5@aegis.demo', roleId: 'coordinator' as const, zones: ['Barpeta' as const] };
    const r = ok(run(seedWorld(), { name: 'operator.create', input }, ADMIN));
    const created = r.world.operators.find((o) => o.email === 'op5@aegis.demo')!;
    expect(created).toMatchObject({ roleId: 'coordinator', zones: ['Barpeta'], status: 'active', availability: 'available' });
    expect(r.effects.audit.some((a) => a.action === 'Operator created')).toBe(true);
    expect(run(r.world, { name: 'operator.create', input }, ADMIN).ok).toBe(false);
    expect(run(seedWorld(), { name: 'operator.create', input: { ...input, zones: ['Atlantis' as never] } }, ADMIN).ok).toBe(false);
    expect(run(seedWorld(), { name: 'operator.create', input }, KAMRUP).ok).toBe(false);
  });

  it('operators set their own availability; admins see it', () => {
    const r = ok(run(seedWorld(), { name: 'profile.update', input: { availability: 'off_duty' } }, KAMRUP));
    expect(r.world.operators.find((o) => o.id === 'op-kamrup')!.availability).toBe('off_duty');
  });

  it('reassigning a region hands active tasks over to the new district operator', () => {
    const w = seedWorld();
    const task = w.deliveries.find((d) => d.assignedOperatorId === 'op-dhemaji' && ['pending', 'assigned', 'in_transit', 'delayed'].includes(d.status));
    expect(task, 'seeded Dhemaji task').toBeTruthy();
    const w1 = ok(run(w, { name: 'operator.update', input: { id: 'op-barpeta', patch: { zones: ['Barpeta', 'Dhemaji'] } } }, ADMIN)).world;
    const w2 = ok(run(w1, { name: 'operator.update', input: { id: 'op-dhemaji', patch: { zones: ['Dibrugarh'] } } }, ADMIN)).world;
    expect(w2.deliveries.find((d) => d.id === task!.id)!.assignedOperatorId).toBe('op-barpeta');
  });
});

describe('report → approval → task → confirmation → verification', () => {
  it('runs the full workflow and updates inventory with the received quantity only', () => {
    let w = ok(run(seedWorld(), request('c-gogamukh', 400), FIELD)).world;
    const rqId = w.allocationRequests[0].id;
    w = ok(run(w, { name: 'allocation.review', input: { id: rqId, decision: 'approved', note: 'ok', opts: { quantity: 400 } } }, ADMIN)).world;
    const allocationId = w.allocationRequests.find((x) => x.id === rqId)!.allocationId;
    const d = w.deliveries.find((x) => x.allocationId === allocationId)!;
    expect(d.assignedOperatorId).toBe('op-dhemaji');
    // Another district's operator cannot update the task.
    expect(run(w, { name: 'delivery.updateStatus', input: { id: d.id, status: 'in_transit' } }, KAMRUP).ok).toBe(false);
    w = ok(run(w, { name: 'delivery.updateStatus', input: { id: d.id, status: 'in_transit' } }, FIELD)).world;
    // Verification before confirmation is refused.
    expect(run(w, { name: 'delivery.verify', input: { id: d.id } }, ADMIN).ok).toBe(false);
    const stock = w.communities.find((c) => c.id === 'c-gogamukh')!.inventory.water;
    expect(run(w, { name: 'delivery.updateStatus', input: { id: d.id, status: 'completed', receivedQuantity: 401 } }, FIELD).ok).toBe(false);
    w = ok(run(w, { name: 'delivery.updateStatus', input: { id: d.id, status: 'completed', receivedQuantity: 380, note: '20 damaged' } }, FIELD)).world;
    expect(w.communities.find((c) => c.id === 'c-gogamukh')!.inventory.water).toBe(stock + 380);
    expect(w.deliveries.find((x) => x.id === d.id)!.confirmation).toMatchObject({ receivedQuantity: 380 });
    // Only an administrator verifies.
    expect(run(w, { name: 'delivery.verify', input: { id: d.id } }, FIELD).ok).toBe(false);
    const v = ok(run(w, { name: 'delivery.verify', input: { id: d.id, note: 'checked' } }, ADMIN));
    expect(v.world.deliveries.find((x) => x.id === d.id)!.verification?.note).toBe('checked');
    expect(v.effects.audit.some((a) => a.action === 'Delivery verified')).toBe(true);
    // Verified deliveries are locked.
    expect(run(v.world, { name: 'delivery.verify', input: { id: d.id } }, ADMIN).ok).toBe(false);
    expect(run(v.world, { name: 'delivery.updateStatus', input: { id: d.id, status: 'delayed' } }, FIELD).ok).toBe(false);
  });
});

describe('inventory management', () => {
  const adjust = (input: Partial<Extract<Command, { name: 'inventory.adjust' }>['input']>): Command =>
    ({ name: 'inventory.adjust', input: { location: 'depot', depotId: 'dp-dhemaji', resource: 'water', kind: 'increase', quantity: 100, reason: 'test adjustment', ...input } } as Command);
  const depot = (w: World, depotId: string, resource = 'water') => w.depotStock.find((d) => d.depotId === depotId && d.resource === resource)!;
  const total = (w: World, resource = 'water') => w.centralStock.find((s) => s.key === resource)!;
  const sumOf = (w: World, resource = 'water') => w.depotStock.filter((d) => d.resource === resource).reduce((a, d) => ({ available: a.available + d.available, incoming: a.incoming + d.incoming, minThreshold: a.minThreshold + d.minThreshold }), { available: 0, incoming: 0, minThreshold: 0 });

  it('seeds one stock row per district depot and resource; the network total is their sum', () => {
    const w = seedWorld();
    expect(w.depotStock).toHaveLength(4 * w.centralStock.length);
    for (const c of w.centralStock) expect(sumOf(w, c.key)).toEqual({ available: c.available, incoming: c.incoming, minThreshold: c.minThreshold });
    expect(depot(w, 'dp-guwahati').region).toBe('Kamrup Metropolitan');
  });

  it('each field operator edits only their own district depot; administrators edit all four', () => {
    const w = seedWorld();
    const own: [EngineContext, string][] = [[KAMRUP, 'dp-guwahati'], [DIBRUGARH, 'dp-dibrugarh'], [FIELD, 'dp-dhemaji'], [BARPETA, 'dp-barpeta']];
    for (const [op, mine] of own) {
      const r = ok(run(w, adjust({ depotId: mine, kind: 'increase', quantity: 10, reason: 'Supplies received' }), op));
      expect(depot(r.world, mine).available).toBe(depot(w, mine).available + 10);
      expect(r.world.inventoryLedger[0]).toMatchObject({ depotId: mine, by: op.actor, before: depot(w, mine).available, after: depot(w, mine).available + 10, reason: 'Supplies received' });
      for (const [, other] of own.filter(([, d]) => d !== mine)) {
        const denied = run(w, adjust({ depotId: other }), op);
        expect(denied.ok, `${op.operatorId} → ${other}`).toBe(false);
        if (!denied.ok) { expect(denied.denied?.permission).toBe('inventory.depot'); expect(denied.error).toMatch(/outside your assigned region/); }
        expect(run(w, { name: 'inventory.threshold', input: { depotId: other, resource: 'water', minThreshold: 1, reason: 'x y z' } }, op).ok).toBe(false);
      }
    }
    for (const [, d] of own) expect(run(w, adjust({ depotId: d }), ADMIN).ok, d).toBe(true);
    expect(run(w, adjust({ depotId: 'dp-dhemaji' }), ANALYST).ok).toBe(false);
  });

  it('field operators still cannot edit community inventory or verify reports', () => {
    const w = seedWorld();
    for (const cmd of [adjust({ location: 'community', communityId: 'c-gogamukh' }), { name: 'inventory.set', input: { communityId: 'c-gogamukh', resource: 'water', qty: 1 } } as Command,
      { name: 'report.verify', input: { id: w.reports[0].id, status: 'verified', note: '' } } as Command, { name: 'central.receiveIncoming', input: { key: 'water' } } as Command]) {
      const r = run(w, cmd, FIELD);
      expect(r.ok, cmd.name).toBe(false);
      if (!r.ok) expect(r.denied, cmd.name).toBeTruthy();
    }
    expect(run(w, adjust({ depotId: null }), FIELD).ok).toBe(false); // a depot must be named
  });

  it('adjustments validate quantities and reasons, never allow negative stock, and keep the network total in step', () => {
    const w = seedWorld();
    const avail = depot(w, 'dp-dhemaji').available;
    expect(run(w, adjust({ kind: 'damaged', quantity: avail + 1 }), FIELD).ok).toBe(false);
    expect(run(w, adjust({ reason: ' ' }), FIELD).ok).toBe(false);
    expect(run(w, adjust({ quantity: 1.5 }), FIELD).ok).toBe(false);
    expect(run(w, adjust({ quantity: 0 }), FIELD).ok).toBe(false);
    expect(run(w, adjust({ location: 'community', communityId: 'c-gogamukh', kind: 'incoming' }), ADMIN).ok).toBe(false);
    const r = ok(run(w, adjust({ kind: 'lost', quantity: avail, reason: 'Store flooded' }), FIELD));
    expect(depot(r.world, 'dp-dhemaji').available).toBe(0);
    expect(total(r.world).available).toBe(total(w).available - avail);
    expect(depot(r.world, 'dp-dibrugarh')).toEqual(depot(w, 'dp-dibrugarh'));
    expect(r.effects.audit[0]).toMatchObject({ action: 'Inventory adjusted', entityId: 'depot:dp-dhemaji:water' });
  });

  it('records incoming → receipt → threshold per depot with a full history of who, when and why', () => {
    let w: World = seedWorld();
    const s0 = depot(w, 'dp-dibrugarh', 'food');
    w = ok(run(w, adjust({ depotId: 'dp-dibrugarh', resource: 'food', kind: 'incoming', quantity: 250, reason: 'Convoy dispatched' }), DIBRUGARH)).world;
    expect(run(w, adjust({ depotId: 'dp-dibrugarh', resource: 'food', kind: 'receive_incoming', quantity: s0.incoming + 251 }), DIBRUGARH).ok).toBe(false);
    w = ok(run(w, adjust({ depotId: 'dp-dibrugarh', resource: 'food', kind: 'receive_incoming', quantity: 250, reason: 'Convoy arrived' }), DIBRUGARH)).world;
    w = ok(run(w, { name: 'inventory.threshold', input: { depotId: 'dp-dibrugarh', resource: 'food', minThreshold: 4321, reason: 'Monsoon buffer' } }, DIBRUGARH)).world;
    expect(depot(w, 'dp-dibrugarh', 'food')).toMatchObject({ available: s0.available + 250, incoming: s0.incoming, minThreshold: 4321 });
    expect(sumOf(w, 'food')).toEqual({ available: total(w, 'food').available, incoming: total(w, 'food').incoming, minThreshold: total(w, 'food').minThreshold });
    expect(w.inventoryLedger.map((e) => e.kind)).toEqual(['threshold', 'receive_incoming', 'receive_incoming', 'incoming']);
    expect(w.inventoryLedger.every((e) => e.by === 'op-dibrugarh' && e.at === ADMIN.now && e.reason.length > 0 && e.depotId === 'dp-dibrugarh')).toBe(true);
  });

  it('allocations draw on the serving district depot; reserved stock cannot be adjusted away; cancelling returns it', () => {
    let w: World = seedWorld();
    const { reserved: r0 } = depotCommitments(w.deliveries, 'dp-dhemaji', 'water');
    w = ok(run(w, adjust({ kind: 'count', quantity: r0 + 300, reason: 'Physical count' }), FIELD)).world;
    expect(depot(w, 'dp-dhemaji').available).toBe(300);
    const kamrupBefore = depot(w, 'dp-guwahati');
    w = ok(run(w, request('c-gogamukh', 400), FIELD)).world;
    const id = w.allocationRequests[0].id;
    const tooMuch = run(w, { name: 'allocation.review', input: { id, decision: 'approved', note: '', opts: { quantity: 400 } } }, ADMIN);
    expect(tooMuch.ok).toBe(false);
    if (!tooMuch.ok) expect(tooMuch.error).toMatch(/Dhemaji District Depot/);
    w = ok(run(w, { name: 'allocation.review', input: { id, decision: 'approved', note: '', opts: { quantity: 250 } } }, ADMIN)).world;
    expect(depot(w, 'dp-dhemaji').available).toBe(50);
    expect(depot(w, 'dp-guwahati')).toEqual(kamrupBefore);
    expect(w.inventoryLedger[0]).toMatchObject({ kind: 'allocation', before: 300, after: 50, communityId: 'c-gogamukh', depotId: 'dp-dhemaji' });
    // 250 units are now reserved for the pending delivery: the count must include them and write-offs cannot touch them.
    expect(depotCommitments(w.deliveries, 'dp-dhemaji', 'water').reserved).toBe(r0 + 250);
    expect(run(w, adjust({ kind: 'count', quantity: r0 + 249, reason: 'Recount' }), FIELD).ok).toBe(false);
    expect(run(w, adjust({ kind: 'damaged', quantity: 51, reason: 'Water damage' }), FIELD).ok).toBe(false);
    const allocationId = w.allocationRequests.find((x) => x.id === id)!.allocationId!;
    w = ok(run(w, { name: 'allocation.cancel', input: { id: allocationId } }, ADMIN)).world;
    expect(depot(w, 'dp-dhemaji').available).toBe(300);
    expect(sumOf(w)).toMatchObject({ available: total(w).available });
  });

  it('recommendations never exceed the stock of the depot serving each community', () => {
    let w: World = seedWorld();
    w = ok(run(w, adjust({ kind: 'count', quantity: depotCommitments(w.deliveries, 'dp-dhemaji', 'water').reserved + 10, reason: 'Count' }), FIELD)).world;
    const recs = buildRecommendations(runCore({ ...w, offline: false, lastSyncAt: null }).assessments, w.centralStock, w.categories, w.thresholds, w.depotStock);
    const dhemaji = recs.filter((r) => r.resource === 'water' && w.communities.find((c) => c.id === r.communityId)!.depotId === 'dp-dhemaji');
    expect(dhemaji.reduce((n, r) => n + r.recommended, 0)).toBeLessThanOrEqual(10);
    expect(dhemaji.every((r) => r.available === 10)).toBe(true);
  });

  it('stock-damage and supply-receipt reports change local stock only when an administrator verifies them', () => {
    let w: World = seedWorld();
    const before = w.communities.find((c) => c.id === 'c-jonai')!.inventory.medicine;
    const submit = (delta: number, cause: 'damaged' | 'received') => ({ name: 'report.submit', input: { communityId: 'c-jonai', category: cause === 'damaged' ? 'stock_damage' : 'supply_receipt', resource: 'medicine', title: `t ${cause}`, description: 'desc', source: 'Field Officer', confidence: 80, priority: 'high', evidence: [], payload: { stockAdjustment: { resource: 'medicine', delta, cause } } } } as Command);
    w = ok(run(w, submit(-10, 'damaged'), FIELD)).world;
    w = ok(run(w, submit(25, 'received'), FIELD)).world;
    expect(w.communities.find((c) => c.id === 'c-jonai')!.inventory.medicine).toBe(before);
    for (const rep of w.reports.filter((r) => r.title.startsWith('t '))) w = ok(run(w, { name: 'report.verify', input: { id: rep.id, status: 'verified', note: 'ok' } }, ADMIN)).world;
    expect(w.communities.find((c) => c.id === 'c-jonai')!.inventory.medicine).toBe(before + 15);
    expect(w.inventoryLedger.filter((e) => e.communityId === 'c-jonai').map((e) => e.kind).sort()).toEqual(['damaged', 'report_applied']);
  });
});
