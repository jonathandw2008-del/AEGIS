import { describe, expect, it } from 'vitest';
import { applyCommand, COMMAND_NAMES, COMMAND_PERMISSION, type Command, type EngineContext } from './engine';
import { seedWorld, type World } from './world';
import { hasPermission, type RoleId } from '../auth/roles';

let n = 0;
const ctx = (operatorId: string, roleId: RoleId, extra: Partial<EngineContext> = {}): EngineContext => ({
  operatorId, roleId, actor: operatorId, now: '2026-01-10T08:00:00.000Z', offline: false, uuid: () => `uuid-${++n}`, ...extra,
});
const ADMIN = ctx('op-admin', 'admin');
const FIELD = ctx('op-field', 'coordinator'); // North Ridge + Eastern Valleys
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
    const w = ok(run(seedWorld(), request('c-tamsin'), FIELD)).world;
    const id = w.allocationRequests[0].id;
    const other = run(w, { name: 'allocation.withdraw', input: { id } }, ctx('op-south', 'coordinator'));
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
    const r = run(w, { name: 'inventory.set', input: { communityId: 'c-tamsin', resource: 'water', qty: 1 } }, ANALYST);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.denied?.permission).toBe('inventory.edit');
  });

  it('coordinator cannot approve requests or change settings', () => {
    const w = ok(run(seedWorld(), request('c-tamsin'), FIELD)).world;
    const id = w.allocationRequests[0].id;
    expect(run(w, { name: 'allocation.review', input: { id, decision: 'approved', note: '' } }, FIELD).ok).toBe(false);
    expect(run(w, { name: 'settings.thresholds', input: { criticalDays: 99 } } as Command, FIELD).ok).toBe(false);
  });

  it('suspended operators are refused even with a permitted role', () => {
    const w = seedWorld();
    const r = run(w, request('c-tamsin'), ctx('op-obs', 'coordinator'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/suspended/);
  });

  it('system context bypasses permission checks', () => {
    const r = run(seedWorld(), { name: 'inventory.set', input: { communityId: 'c-duskwater', resource: 'water', qty: 900 } }, ctx('hq', 'admin', { operatorId: null, roleId: null, system: true }));
    expect(r.ok).toBe(true);
  });
});

describe('zone scope', () => {
  it('coordinator can act inside their zones', () => {
    expect(run(seedWorld(), request('c-tamsin'), FIELD).ok).toBe(true);
    expect(run(seedWorld(), request('c-kestrel'), FIELD).ok).toBe(true);
  });

  it('coordinator is denied outside their zones, with the zone named', () => {
    const r = run(seedWorld(), request('c-duskwater'), FIELD);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(/Duskwater is outside your assigned zones/);
      expect(r.denied?.target?.communityId).toBe('c-duskwater');
    }
  });

  it('admin is global', () => {
    expect(run(seedWorld(), request('c-duskwater'), ADMIN).ok).toBe(true);
  });
});

describe('request → approval', () => {
  it('approval creates an allocation and delivery and draws depot stock exactly once', () => {
    const w0 = ok(run(seedWorld(), request('c-tamsin', 700), FIELD)).world;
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
    const w1 = ok(run(w, request('c-tamsin', avail + 1), FIELD)).world;
    const r = run(w1, { name: 'allocation.review', input: { id: w1.allocationRequests[0].id, decision: 'approved', note: '', opts: { quantity: avail + 1 } } }, ADMIN);
    expect(r.ok).toBe(false);
    expect(w1.centralStock.find((s) => s.key === 'water')!.available).toBe(avail);
  });

  it('is pure: the input world is never mutated', () => {
    const w = seedWorld();
    const snapshot = JSON.stringify(w);
    run(w, request('c-tamsin'), FIELD);
    run(w, { name: 'inventory.set', input: { communityId: 'c-tamsin', resource: 'water', qty: 1 } }, ADMIN);
    expect(JSON.stringify(w)).toBe(snapshot);
  });

  it('replays client-generated ids so client and server agree', () => {
    const r = ok(run(seedWorld(), request('c-tamsin'), { ...FIELD, presetIds: ['RQ-999-TEST'] }));
    expect(r.world.allocationRequests[0].id).toBe('RQ-999-TEST');
    expect(r.ids).toContain('RQ-999-TEST');
  });
});
