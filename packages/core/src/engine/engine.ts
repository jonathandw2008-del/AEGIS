/**
 * AEGIS OPERATIONS ENGINE — the single implementation of every business rule that changes shared data.
 *
 *   applyCommand(world, command, ctx) → { ok, world', effects } | { ok: false, error, denied? }
 *
 * Pure and deterministic given (world, command, ctx): no I/O, no clock, no randomness (ctx supplies now/ids).
 * The browser store runs it for instant/offline feedback; the API runs the very same function inside a
 * database transaction and persists the result. Permissions and zone scope are checked here, so the
 * server enforces exactly what the UI shows.
 */
import type {
  Allocation, AllocationRequest, AuditLog, Community, Delivery, DeliveryStatus, DemographicGroup, FieldReport, Preferences, Priority,
  Recommendation, RecommendationDecision, ReportStatus, ResourceCategory, ResourceKey, RiskLevel, RoadStatus, Thresholds, ActivityEvent,
  InventoryLedgerEntry, DepotStock,
} from '../types/index';
import { AVAILABILITY_LABELS, PERMISSION_LABELS, ROLES, hasPermission, type Availability, type Operator, type Permission, type RoleId } from '../auth/roles';
import { REGION_NAMES } from '../data/regions';
import { buildScope } from '../auth/scope';
import { DEPOTS, VEHICLES } from '../data/depots';
import { DEFAULT_COEFFICIENTS } from '../data/resources';
import { REPORT_CATEGORY_LABELS } from '../data/reports';
import { computeDailyDemand } from '../services/populationService';
import { roadNetwork } from '../services/environmentService';
import { clone, type World } from './world';

/* ---------------------------------------------------------------- commands */

export interface AllocationInput {
  communityId: string; resource: ResourceKey; quantity: number; priority: Priority; score: number; risk: RiskLevel; rationale: string;
  vehicleId?: string | null; routeId?: string; etaHours?: number;
  /** Preferred field operator for the resulting delivery (e.g. the requester); falls back to the region's operator. */
  assigneeId?: string | null;
}
export interface AllocationRequestInput { communityId: string; resource: ResourceKey; quantity: number; priority: Priority; reason: string }
export interface ReviewOpts { quantity?: number; vehicleId?: string | null; routeId?: string; etaHours?: number; score?: number; risk?: RiskLevel }
export type NewReport = Omit<FieldReport, 'id' | 'submittedAt' | 'status' | 'history'>;
export type Target = { communityId?: string | null; vehicleId?: string | null; depotId?: string | null };

/** Manual stock adjustments an administrator can record. */
export type InventoryAdjustKind = 'increase' | 'decrease' | 'count' | 'incoming' | 'receive_incoming' | 'damaged' | 'expired' | 'lost';
export const INVENTORY_ADJUST_KINDS: InventoryAdjustKind[] = ['increase', 'decrease', 'count', 'incoming', 'receive_incoming', 'damaged', 'expired', 'lost'];
export interface InventoryAdjustInput {
  location: 'depot' | 'community';
  /** District depot to adjust (required for depot adjustments). */
  depotId?: string | null;
  communityId?: string | null;
  resource: ResourceKey;
  kind: InventoryAdjustKind;
  /** Units to add/remove; for `count`, the counted stock on hand. */
  quantity: number;
  reason: string;
}

export type Command =
  | { name: 'operator.update'; input: { id: string; patch: Partial<Pick<Operator, 'roleId' | 'zones' | 'status' | 'availability'>> } }
  | { name: 'operator.create'; input: { name: string; email: string; roleId: RoleId; zones: Operator['zones'] } }
  | { name: 'profile.update'; input: { name?: string; availability?: Availability } }
  | { name: 'allocation.request'; input: AllocationRequestInput }
  | { name: 'allocation.review'; input: { id: string; decision: 'approved' | 'declined'; note: string; opts?: ReviewOpts } }
  | { name: 'allocation.withdraw'; input: { id: string } }
  | { name: 'allocation.confirm'; input: AllocationInput }
  | { name: 'allocation.cancel'; input: { id: string } }
  | { name: 'recommendation.decide'; input: { rec: Recommendation; decision: 'approved' | 'rejected'; reason: string; opts?: Omit<ReviewOpts, 'score' | 'risk'> } }
  | { name: 'delivery.updateStatus'; input: { id: string; status: DeliveryStatus; note?: string; receivedQuantity?: number } }
  | { name: 'delivery.verify'; input: { id: string; note?: string } }
  | { name: 'delivery.assignVehicle'; input: { deliveryId: string; vehicleId: string } }
  | { name: 'delivery.setRoute'; input: { deliveryId: string; routeId: string; routeName: string; etaHours: number } }
  | { name: 'vehicle.refuel'; input: { vehicleId: string } }
  | { name: 'vehicle.setMaintenance'; input: { vehicleId: string; on: boolean } }
  | { name: 'road.override'; input: { roadId: string; roadName: string; status: RoadStatus | null; note: string } }
  | { name: 'alert.acknowledge'; input: { id: string; title: string } }
  | { name: 'alert.resolve'; input: { id: string; title: string } }
  | { name: 'report.verify'; input: { id: string; status: ReportStatus; note: string } }
  | { name: 'report.submit'; input: NewReport }
  | { name: 'community.update'; input: { id: string; patch: Partial<Pick<Community, 'ageGroups' | 'needGroups' | 'population' | 'households'>> } }
  | { name: 'inventory.set'; input: { communityId: string; resource: ResourceKey; qty: number } }
  | { name: 'sim.advanceDays'; input: { days: number } }
  | { name: 'central.receiveIncoming'; input: { key: ResourceKey } }
  | { name: 'inventory.adjust'; input: InventoryAdjustInput }
  | { name: 'inventory.threshold'; input: { depotId: string; resource: ResourceKey; minThreshold: number; reason: string } }
  | { name: 'settings.coefficient'; input: { group: DemographicGroup; resource: ResourceKey; value: number } }
  | { name: 'settings.resetCoefficients'; input: Record<string, never> }
  | { name: 'settings.thresholds'; input: Partial<Thresholds> }
  | { name: 'category.update'; input: { key: ResourceKey; patch: Partial<Pick<ResourceCategory, 'criticality' | 'enabled'>> } };

export type CommandName = Command['name'];
export type CommandInput<N extends CommandName> = Extract<Command, { name: N }>['input'];

/** Command → the permission it needs (null = any signed-in operator, rules checked inside). */
export const COMMAND_PERMISSION: Record<CommandName, Permission | null> = {
  'operator.update': 'operators.manage',
  'operator.create': 'operators.manage',
  'profile.update': null,
  'allocation.request': 'allocation.request',
  'allocation.review': 'allocation.approve',
  'allocation.withdraw': null,
  'allocation.confirm': 'allocation.approve',
  'allocation.cancel': 'allocation.approve',
  'recommendation.decide': 'allocation.approve',
  'delivery.updateStatus': 'delivery.manage',
  'delivery.verify': 'delivery.verify',
  'delivery.assignVehicle': 'delivery.manage',
  'delivery.setRoute': 'delivery.manage',
  'vehicle.refuel': 'fleet.manage',
  'vehicle.setMaintenance': 'fleet.manage',
  'road.override': 'road.override',
  'alert.acknowledge': 'alert.manage',
  'alert.resolve': 'alert.manage',
  'report.verify': 'report.verify',
  'report.submit': 'report.submit',
  'community.update': 'population.edit',
  'inventory.set': 'inventory.edit',
  'sim.advanceDays': 'simulation.clock',
  'central.receiveIncoming': 'inventory.central',
  // Depot adjustments are district-scoped (inventory.depot + the depot's region); community adjustments also need inventory.central.
  'inventory.adjust': 'inventory.depot',
  'inventory.threshold': 'inventory.depot',
  'settings.coefficient': 'settings.system',
  'settings.resetCoefficients': 'settings.system',
  'settings.thresholds': 'settings.system',
  'category.update': 'settings.system',
};
export const COMMAND_NAMES = Object.keys(COMMAND_PERMISSION) as CommandName[];

/** Active field operator responsible for a region (first by id), optionally preferring a given operator. */
export function regionOperator(operators: Operator[], region: string, prefer?: string | null, exclude?: string): string | null {
  const eligible = operators.filter((o) => o.roleId === 'coordinator' && o.status === 'active' && o.zones.includes(region as Operator['zones'][number]) && o.id !== exclude);
  if (prefer && eligible.some((o) => o.id === prefer)) return prefer;
  return [...eligible].sort((a, b) => a.id.localeCompare(b.id))[0]?.id ?? null;
}

const ACTIVE_TASK: DeliveryStatus[] = ['pending', 'assigned', 'in_transit', 'delayed'];

/**
 * Stock committed to active allocations at a depot. `reserved` is still physically in the depot (delivery pending or
 * vehicle assigned); `inTransit` has left it. Both are already deducted from the depot's available stock.
 */
export function depotCommitments(deliveries: Pick<Delivery, 'depotId' | 'resource' | 'status' | 'quantity'>[], depotId: string, resource: ResourceKey) {
  let reserved = 0, inTransit = 0;
  for (const d of deliveries) {
    if (d.depotId !== depotId || d.resource !== resource) continue;
    if (d.status === 'pending' || d.status === 'assigned') reserved += d.quantity;
    else if (d.status === 'in_transit' || d.status === 'delayed') inTransit += d.quantity;
  }
  return { reserved, inTransit };
}

/** Depots whose stock the operator may edit: all for administrators, the depots of their assigned districts for field operators. */
export function editableDepots(roleId: RoleId | null | undefined, zones: readonly string[]) {
  if (!roleId || !hasPermission(roleId, 'inventory.depot')) return [];
  return ROLES[roleId].scope === 'global' ? DEPOTS : DEPOTS.filter((d) => zones.includes(d.region));
}

/* ---------------------------------------------------------------- context & result */

export interface EngineContext {
  operatorId: string | null;
  roleId: RoleId | null;
  /** Display name recorded in histories and the audit trail. */
  actor: string;
  /** ISO timestamp for this command. */
  now: string;
  /** Command captured without connectivity (allocations are provisional). */
  offline: boolean;
  /** Ids generated by the device that first ran the command; replayed so client and server agree. */
  presetIds?: string[];
  /** Appended to generated ids (e.g. a device tag) so offline devices never collide. */
  idSuffix?: string;
  /** UUID source for non-sequential ids. */
  uuid: () => string;
  /** Trusted system actor (server jobs, HQ drill): bypasses permission checks. */
  system?: boolean;
}

export type AuditDraft = Pick<AuditLog, 'action' | 'entityType' | 'entityId' | 'summary'>;
export type EventDraft = Omit<ActivityEvent, 'id' | 'at' | 'read'> & { communityId?: string };
export interface SyncKey { key: string; value: unknown }

export interface Effects { audit: AuditDraft[]; events: EventDraft[]; sync: SyncKey[] }
export type EngineSuccess<T = unknown> = { ok: true; world: World; effects: Effects; ids: string[]; data?: T };
export type EngineFailure = { ok: false; error: string; denied?: { permission: Permission | string; target?: Target }; effects: Effects };
export type EngineResult<T = unknown> = EngineSuccess<T> | EngineFailure;

const ACTIVE: DeliveryStatus[] = ['assigned', 'in_transit', 'delayed'];
const statusNote: Record<DeliveryStatus, string> = {
  pending: 'Returned to pending queue',
  assigned: 'Vehicle assigned',
  in_transit: 'Departed depot',
  delayed: 'Delay reported',
  completed: 'Received and countersigned',
};

/* ---------------------------------------------------------------- authorization (shared with UI & API) */

export function authorizeIn(world: Pick<World, 'operators' | 'communities' | 'deliveries'>, ctx: Pick<EngineContext, 'operatorId' | 'roleId' | 'system'>, perm: Permission, target: Target = {}): string | null {
  if (ctx.system) return null;
  const roleId = ctx.roleId;
  if (!ctx.operatorId || !roleId) return 'Sign in to perform this action.';
  const op = world.operators.find((o) => o.id === ctx.operatorId);
  if (op?.status === 'suspended') return 'Your access has been suspended by an administrator.';
  if (!hasPermission(roleId, perm)) return `The ${ROLES[roleId].label} role cannot ${PERMISSION_LABELS[perm].charAt(0).toLowerCase()}${PERMISSION_LABELS[perm].slice(1)}.`;
  if (target.depotId) {
    const depot = DEPOTS.find((d) => d.id === target.depotId);
    if (!depot) return 'Unknown depot.';
    if (ROLES[roleId].scope !== 'global' && !(op?.zones ?? []).includes(depot.region)) return `${depot.name} is outside your assigned region (${(op?.zones ?? []).join(', ') || 'none'}).`;
  }
  if (target.communityId || target.vehicleId) {
    const scope = buildScope(roleId, op?.zones ?? [], world.communities, world.deliveries);
    const cname = world.communities.find((c) => c.id === target.communityId)?.name ?? target.communityId;
    if (target.communityId && !scope.inScope(target.communityId)) return `${cname} is outside your assigned region (${scope.zones.join(', ') || 'none'}).`;
    if (target.vehicleId && !scope.vehicleInScope(target.vehicleId)) return `Vehicle ${target.vehicleId} is not assigned to your zones.`;
  }
  return null;
}

export const deniedAudit = (world: Pick<World, 'communities'>, perm: Permission | string, target: Target | undefined, error: string): AuditDraft => {
  const label = (PERMISSION_LABELS as Record<string, string>)[perm] ?? perm;
  const cname = target?.communityId ? world.communities.find((c) => c.id === target.communityId)?.name ?? target.communityId
    : target?.depotId ? DEPOTS.find((d) => d.id === target.depotId)?.name ?? target.depotId : null;
  return { action: 'Access denied', entityType: 'access', entityId: String(perm), summary: `${label}${cname ? ` · ${cname}` : ''}: ${error}` };
};

/* ---------------------------------------------------------------- engine */

class Denied extends Error { constructor(public permission: Permission | string, public target: Target | undefined, msg: string) { super(msg); } }
class Rejected extends Error {}

export function applyCommand<T = unknown>(world: World, cmd: Command, ctx: EngineContext): EngineResult<T> {
  let w: World = world;
  const effects: Effects = { audit: [], events: [], sync: [] };
  const ids: string[] = [];
  const preset = [...(ctx.presetIds ?? [])];
  let data: unknown;

  const set = (patch: Partial<World>) => { w = { ...w, ...patch }; };
  const newId = (make: () => string) => {
    const id = preset.length ? preset.shift()! : make();
    ids.push(id);
    return id;
  };
  const nextId = (prefix: string, base: number) => newId(() => { const n = w.seq; set({ seq: n + 1 }); return `${prefix}-${base + n}${ctx.idSuffix ?? ''}`; });
  const communityName = (id: string) => w.communities.find((c) => c.id === id)?.name ?? id;
  const catName = (k: ResourceKey) => w.categories.find((c) => c.key === k)?.shortName ?? k;
  const record = (action: string, entityType: AuditDraft['entityType'], entityId: string, summary: string, sync?: SyncKey) => {
    effects.audit.push({ action, entityType, entityId, summary });
    if (sync) effects.sync.push(sync);
  };
  const event = (e: EventDraft) => effects.events.push(e);
  /** Append an inventory history entry (ids are replayed like every other generated id). */
  const ledger = (e: Omit<InventoryLedgerEntry, 'id' | 'at' | 'by' | 'byId'>) => {
    if (e.before === e.after) return;
    const id = newId(() => `IL-${ctx.uuid()}`);
    set({ inventoryLedger: [{ id, at: ctx.now, by: ctx.actor, byId: ctx.operatorId, ...e }, ...w.inventoryLedger] });
  };
  const must = (perm: Permission, target?: Target) => {
    const err = authorizeIn(w, ctx, perm, target);
    if (err) throw new Denied(perm, target, err);
  };
  const reject = (msg: string): never => { throw new Rejected(msg); };
  const depotName = (id: string) => DEPOTS.find((d) => d.id === id)?.name ?? id;
  const depotRow = (depotId: string, resource: ResourceKey) => w.depotStock.find((d) => d.depotId === depotId && d.resource === resource);
  /** Replace one depot's stock row; the network total (centralStock) moves by the same deltas. */
  const putDepot = (row: DepotStock, next: DepotStock) => set({
    depotStock: w.depotStock.map((d) => (d.key === row.key ? next : d)),
    centralStock: w.centralStock.map((c) => (c.key === row.resource ? {
      ...c, available: c.available + next.available - row.available, incoming: c.incoming + next.incoming - row.incoming, minThreshold: c.minThreshold + next.minThreshold - row.minThreshold,
    } : c)),
  });
  const roadCommunity = (roadId: string) => roadNetwork(w.communities).find((r) => r.id === roadId)?.communityId ?? null;

  const confirmAllocation = (a: AllocationInput): Allocation => {
    must('allocation.approve');
    const qty = Math.round(a.quantity);
    if (!w.centralStock.some((s) => s.key === a.resource)) reject('Unknown resource category.');
    if (!Number.isFinite(qty) || qty <= 0) reject('Quantity must be greater than zero.');
    const community = w.communities.find((c) => c.id === a.communityId);
    if (!community) reject('Unknown community.');
    // Allocations draw on the district depot that serves the community.
    const stock = depotRow(community!.depotId, a.resource);
    if (!stock) reject(`${depotName(community!.depotId)} holds no ${catName(a.resource)} stock record.`);
    if (qty > stock!.available) reject(`Only ${stock!.available.toLocaleString()} available at ${depotName(community!.depotId)}.`);
    if (a.vehicleId) {
      const v = VEHICLES.find((x) => x.id === a.vehicleId);
      if (!v) reject('Unknown vehicle.');
      if (w.vehicleState[v!.id]?.maintenance) reject(`${v!.callsign} is in maintenance.`);
      if (w.deliveries.some((d) => d.vehicleId === v!.id && ACTIVE.includes(d.status))) reject(`${v!.callsign} is already on an active delivery.`);
      if (a.routeId && (a.routeId.startsWith('air-') !== (v!.mode === 'air'))) reject(`${v!.type} cannot use the selected route.`);
    }
    const provisional = ctx.offline;
    const aId = nextId('AL', 5000);
    const dId = nextId('DL', 7000);
    if (w.allocations.some((x) => x.id === aId) || w.deliveries.some((x) => x.id === dId)) reject('Duplicate allocation id — refresh and retry.');
    const now = ctx.now;
    const allocation: Allocation = {
      id: aId, communityId: a.communityId, resource: a.resource, quantity: qty, priority: a.priority, score: a.score,
      status: 'scheduled', createdAt: now, createdBy: ctx.actor, deliveryId: dId, riskAtAllocation: a.risk, rationale: a.rationale, provisional,
    };
    const delivery: Delivery = {
      id: dId, allocationId: aId, communityId: a.communityId, depotId: community!.depotId, resource: a.resource, quantity: qty,
      vehicleId: a.vehicleId ?? null, status: a.vehicleId ? 'assigned' : 'pending', priority: a.priority, createdAt: now,
      completedAt: null, progress: 0, etaHours: a.etaHours ?? community!.travelHours, notes: a.rationale.slice(0, 140), routeId: a.routeId,
      assignedOperatorId: regionOperator(w.operators, community!.region, a.assigneeId), confirmation: null, verification: null,
      history: [
        { status: 'pending', at: now, note: `Created from allocation ${aId}` },
        ...(a.vehicleId ? [{ status: 'assigned' as const, at: now, note: 'Vehicle assigned at allocation' }] : []),
      ],
    };
    set({
      allocations: [allocation, ...w.allocations],
      deliveries: [delivery, ...w.deliveries],
    });
    putDepot(stock!, { ...stock!, available: stock!.available - qty });
    ledger({ location: 'depot', depotId: stock!.depotId, communityId: a.communityId, resource: a.resource, kind: 'allocation', field: 'available', before: stock!.available, after: stock!.available - qty, reason: `Allocated to ${community!.name}`, ref: aId });
    event({ kind: 'allocation', title: `Allocation ${aId} ${provisional ? 'saved provisionally' : 'confirmed'}`, detail: `${qty.toLocaleString()} ${catName(a.resource)} → ${community!.name} (${a.priority})${provisional ? ' — will sync when back online' : ''}`, link: `/dashboard/routes?d=${dId}`, tone: 'brand', communityId: a.communityId });
    record('Allocation confirmed', 'allocation', aId, `${qty.toLocaleString()} ${catName(a.resource)} → ${community!.name}${provisional ? ' (provisional, offline)' : ''}`, { key: `allocation:${aId}`, value: { status: 'scheduled', quantity: qty, communityId: a.communityId, resource: a.resource } });
    return allocation;
  };

  try {
    switch (cmd.name) {
      case 'operator.update': {
        must('operators.manage');
        const { id, patch } = cmd.input;
        const op = w.operators.find((o) => o.id === id);
        if (!op) reject('Operator not found.');
        if (id === ctx.operatorId && ((patch.roleId && patch.roleId !== op!.roleId) || patch.status === 'suspended')) reject('You cannot change your own role or suspend your own account.');
        const next = { ...op!, ...patch };
        if (next.zones.some((z) => !REGION_NAMES.includes(z))) reject(`Unknown region. Valid regions: ${REGION_NAMES.join(', ')}.`);
        if (next.roleId === 'coordinator' && !next.zones.length) reject('Assign at least one operational region to a field operator.');
        if (next.roleId !== 'coordinator') next.zones = [];
        const admins = w.operators.map((o) => (o.id === id ? next : o)).filter((o) => o.roleId === 'admin' && o.status === 'active');
        if (!admins.length) reject('At least one active administrator is required.');
        const operators = w.operators.map((o) => (o.id === id ? next : o));
        // Tasks follow region assignments: hand over active tasks the operator no longer covers, pick up uncovered ones.
        const regionOf = (cid: string) => w.communities.find((c) => c.id === cid)?.region ?? '';
        const covers = (o: Operator, cid: string) => o.roleId === 'coordinator' && o.status === 'active' && o.zones.includes(regionOf(cid) as Operator['zones'][number]);
        let handedOver = 0;
        const deliveries = w.deliveries.map((d) => {
          if (!ACTIVE_TASK.includes(d.status)) return d;
          if (d.assignedOperatorId === id && !covers(next, d.communityId)) { handedOver++; return { ...d, assignedOperatorId: regionOperator(operators, regionOf(d.communityId), null, id) }; }
          if (!d.assignedOperatorId && covers(next, d.communityId)) return { ...d, assignedOperatorId: id };
          return d;
        });
        set({ operators, deliveries });
        const changes = [
          patch.roleId && patch.roleId !== op!.roleId ? `role ${ROLES[op!.roleId].label} → ${ROLES[patch.roleId].label}` : '',
          patch.zones && patch.zones.join() !== op!.zones.join() ? `zones: ${next.zones.join(', ') || 'none'}` : '',
          patch.status && patch.status !== op!.status ? `status: ${patch.status}` : '',
          patch.availability && patch.availability !== op!.availability ? `availability: ${AVAILABILITY_LABELS[patch.availability]}` : '',
          handedOver ? `${handedOver} active task(s) handed over` : '',
        ].filter(Boolean).join('; ');
        record('Operator access changed', 'operator', id, `${op!.name}: ${changes || 'no change'}`, { key: `operator:${id}`, value: { roleId: next.roleId, zones: next.zones, status: next.status, availability: next.availability } });
        break;
      }

      case 'operator.create': {
        must('operators.manage');
        const name = cmd.input.name.trim();
        const email = cmd.input.email.trim().toLowerCase();
        const { roleId } = cmd.input;
        const zones = roleId === 'coordinator' ? [...new Set(cmd.input.zones)] : [];
        if (!name) reject('Name is required.');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) reject('Enter a valid email address.');
        if (!ROLES[roleId]) reject('Unknown role.');
        if (w.operators.some((o) => o.email.toLowerCase() === email)) reject('An operator with this email already exists.');
        if (zones.some((z) => !REGION_NAMES.includes(z))) reject(`Unknown region. Valid regions: ${REGION_NAMES.join(', ')}.`);
        if (roleId === 'coordinator' && !zones.length) reject('Assign at least one operational region to a field operator.');
        const slug = email.split('@')[0].replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'operator';
        const id = newId(() => (w.operators.some((o) => o.id === `op-${slug}`) ? `op-${slug}-${ctx.uuid().slice(0, 4)}` : `op-${slug}`));
        if (w.operators.some((o) => o.id === id)) reject('Duplicate operator id — retry.');
        const op: Operator = { id, name, email, roleId, zones, status: 'active', availability: 'available', lastSignInAt: null };
        set({ operators: [...w.operators, op] });
        record('Operator created', 'operator', id, `${name} (${email}) · ${ROLES[roleId].label}${zones.length ? ` · ${zones.join(', ')}` : ''}`, { key: `operator:${id}`, value: { roleId, zones, status: 'active', availability: 'available' } });
        data = op;
        break;
      }

      case 'profile.update': {
        if (!ctx.operatorId) reject('Sign in to perform this action.');
        const me = w.operators.find((o) => o.id === ctx.operatorId);
        if (!me) reject('Operator not found.');
        const name = cmd.input.name === undefined ? me!.name : cmd.input.name.trim();
        if (!name) reject('Name is required.');
        const availability = cmd.input.availability ?? me!.availability;
        if (!AVAILABILITY_LABELS[availability]) reject('Unknown availability.');
        set({ operators: w.operators.map((o) => (o.id === ctx.operatorId ? { ...o, name, availability } : o)) });
        if (name !== me!.name) record('Profile updated', 'operator', ctx.operatorId!, `Display name set to ${name}`, { key: `operator:${ctx.operatorId}:name`, value: name });
        if (availability !== me!.availability) record('Availability updated', 'operator', ctx.operatorId!, `${name}: ${AVAILABILITY_LABELS[availability]}`, { key: `operator:${ctx.operatorId}:availability`, value: availability });
        break;
      }

      case 'allocation.request': {
        const r = cmd.input;
        must('allocation.request', { communityId: r.communityId });
        const qty = Math.round(r.quantity);
        if (!Number.isFinite(qty) || qty <= 0) reject('Quantity must be greater than zero.');
        if (!r.reason.trim()) reject('Explain why the supplies are needed.');
        const id = nextId('RQ', 300);
        const req: AllocationRequest = {
          id, communityId: r.communityId, resource: r.resource, quantity: qty, priority: r.priority, reason: r.reason.trim(),
          requestedBy: ctx.actor, requestedById: ctx.operatorId ?? 'system', requestedAt: ctx.now, status: 'pending',
        };
        set({ allocationRequests: [req, ...w.allocationRequests] });
        event({ kind: 'allocation', title: `Allocation request ${id}`, detail: `${qty.toLocaleString()} ${catName(r.resource)} for ${communityName(r.communityId)} — awaiting administrator approval`, link: `/dashboard/allocation?tab=requests&q=${id}`, tone: 'brand', communityId: r.communityId });
        record('Allocation requested', 'request', id, `${qty.toLocaleString()} ${catName(r.resource)} → ${communityName(r.communityId)} (${r.priority}): ${r.reason.trim()}`, { key: `request:${id}`, value: { status: 'pending', quantity: qty } });
        data = req;
        break;
      }

      case 'allocation.review': {
        const { id, decision, note, opts = {} } = cmd.input;
        must('allocation.approve');
        const req = w.allocationRequests.find((r) => r.id === id);
        if (!req) reject('Request not found.');
        if (req!.status !== 'pending') reject(`Request already ${req!.status}.`);
        if (decision === 'declined' && !note.trim()) reject('A reason is required to decline a request.');
        let allocationId: string | undefined;
        if (decision === 'approved') {
          allocationId = confirmAllocation({
            communityId: req!.communityId, resource: req!.resource, quantity: opts.quantity ?? req!.quantity, priority: req!.priority, score: opts.score ?? 0, risk: opts.risk ?? 'warning',
            rationale: `Request ${id} from ${req!.requestedBy}: ${req!.reason}${note.trim() ? ` · Approval note: ${note.trim()}` : ''}`,
            vehicleId: opts.vehicleId ?? null, routeId: opts.routeId, etaHours: opts.etaHours, assigneeId: req!.requestedById,
          }).id;
        }
        set({ allocationRequests: w.allocationRequests.map((r) => (r.id === id ? { ...r, status: decision, reviewedBy: ctx.actor, reviewedAt: ctx.now, reviewNote: note.trim() || undefined, allocationId } : r)) });
        event({ kind: 'allocation', title: `Request ${id} ${decision}`, detail: `${catName(req!.resource)} for ${communityName(req!.communityId)}${decision === 'declined' ? ` — ${note.trim()}` : allocationId ? ` — allocation ${allocationId} created` : ''}`, link: `/dashboard/allocation?tab=requests&q=${id}`, tone: decision === 'approved' ? 'success' : 'warning', communityId: req!.communityId });
        record(decision === 'approved' ? 'Request approved' : 'Request declined', 'request', id, `${catName(req!.resource)} → ${communityName(req!.communityId)} requested by ${req!.requestedBy}${note.trim() ? `: ${note.trim()}` : ''}`, { key: `request:${id}`, value: { status: decision, allocationId } });
        break;
      }

      case 'allocation.withdraw': {
        const req = w.allocationRequests.find((r) => r.id === cmd.input.id);
        if (!req) reject('Request not found.');
        if (req!.status !== 'pending') reject(`Request already ${req!.status}.`);
        if (!ctx.system && req!.requestedById !== ctx.operatorId && !hasPermission(ctx.roleId ?? undefined, 'allocation.approve'))
          throw new Denied('allocation.withdraw', { communityId: req!.communityId }, 'Only the requester or an administrator can withdraw this request.');
        set({ allocationRequests: w.allocationRequests.filter((r) => r.id !== req!.id) });
        record('Request withdrawn', 'request', req!.id, `${catName(req!.resource)} → ${communityName(req!.communityId)}`, { key: `request:${req!.id}`, value: { status: 'withdrawn' } });
        break;
      }

      case 'allocation.confirm': {
        data = confirmAllocation(cmd.input);
        break;
      }

      case 'allocation.cancel': {
        must('allocation.approve');
        const al = w.allocations.find((a) => a.id === cmd.input.id);
        if (!al) reject('Allocation not found.');
        const del = w.deliveries.find((d) => d.id === al!.deliveryId);
        if (del && (del.status === 'in_transit' || del.status === 'completed' || del.status === 'delayed')) reject('Delivery already dispatched — cannot cancel.');
        const fromDepot = del?.depotId ?? w.communities.find((c) => c.id === al!.communityId)?.depotId ?? '';
        const row = depotRow(fromDepot, al!.resource);
        if (!row) reject(`${depotName(fromDepot)} holds no ${catName(al!.resource)} stock record.`);
        set({
          allocations: w.allocations.map((a) => (a.id === al!.id ? { ...a, status: 'cancelled' } : a)),
          deliveries: w.deliveries.filter((d) => d.id !== al!.deliveryId),
        });
        putDepot(row!, { ...row!, available: row!.available + al!.quantity });
        ledger({ location: 'depot', depotId: fromDepot, communityId: al!.communityId, resource: al!.resource, kind: 'allocation_cancelled', field: 'available', before: row!.available, after: row!.available + al!.quantity, reason: `Allocation ${al!.id} cancelled — returned to ${depotName(fromDepot)}`, ref: al!.id });
        event({ kind: 'allocation', title: `Allocation ${al!.id} cancelled`, detail: `${al!.quantity.toLocaleString()} ${catName(al!.resource)} returned to depot stock`, tone: 'warning', communityId: al!.communityId });
        record('Allocation cancelled', 'allocation', al!.id, `${al!.quantity.toLocaleString()} ${catName(al!.resource)} returned to depot`, { key: `allocation:${al!.id}`, value: { status: 'cancelled' } });
        break;
      }

      case 'recommendation.decide': {
        const { rec, decision, reason, opts = {} } = cmd.input;
        must('allocation.approve');
        let allocationId: string | undefined;
        const qty = Math.round(opts.quantity ?? rec.recommended);
        if (decision === 'approved') {
          allocationId = confirmAllocation({
            communityId: rec.communityId, resource: rec.resource, quantity: qty, priority: rec.priority, score: rec.score, risk: rec.risk,
            rationale: reason ? `${rec.reason} Approval note: ${reason}` : rec.reason, vehicleId: opts.vehicleId ?? null, routeId: opts.routeId, etaHours: opts.etaHours,
          }).id;
        } else if (!reason.trim()) reject('A reason is required to reject a recommendation.');
        const d: RecommendationDecision = {
          id: newId(ctx.uuid), recommendationId: rec.id, communityId: rec.communityId, resource: rec.resource, decision, quantity: qty, score: rec.score,
          reason: reason.trim() || 'Approved as recommended', at: ctx.now, by: ctx.actor, allocationId, provisional: ctx.offline,
        };
        set({ decisions: [d, ...w.decisions] });
        record(decision === 'approved' ? 'Recommendation approved' : 'Recommendation rejected', 'recommendation', rec.id, `${catName(rec.resource)} → ${communityName(rec.communityId)} (score ${rec.score})${decision === 'rejected' ? `: ${reason}` : ''}`, { key: `recommendation:${d.id}`, value: { decision, quantity: qty } });
        break;
      }

      case 'delivery.updateStatus': {
        const { id, status, note } = cmd.input;
        const d = w.deliveries.find((x) => x.id === id);
        if (!d) reject('Delivery not found.');
        if (d!.status === status) break;
        must('delivery.manage', { communityId: d!.communityId });
        if (d!.verification) reject(`${d!.id} completion was already verified; it can no longer change.`);
        const now = ctx.now;
        // Completing a delivery is the operator's confirmation of receipt; only the received quantity enters stock.
        const received = status === 'completed' ? Math.round(cmd.input.receivedQuantity ?? d!.quantity) : 0;
        if (status === 'completed' && (!Number.isFinite(received) || received < 0 || received > d!.quantity)) reject(`Received quantity must be between 0 and ${d!.quantity.toLocaleString()}.`);
        const confirmNote = (note || '').trim() || (received < d!.quantity ? `Short delivery: ${received.toLocaleString()} of ${d!.quantity.toLocaleString()} received` : statusNote[status]);
        set({
          deliveries: w.deliveries.map((x) => x.id === id ? {
            ...x, status,
            progress: status === 'completed' ? 1 : status === 'pending' || status === 'assigned' ? 0 : Math.max(x.progress, 0.05),
            completedAt: status === 'completed' ? now : null,
            confirmation: status === 'completed' ? { by: ctx.actor, at: now, receivedQuantity: received, note: confirmNote } : null,
            history: [...x.history, { status, at: now, note: status === 'completed' ? confirmNote : note || statusNote[status] }],
          } : x),
          allocations: w.allocations.map((a) => a.id === d!.allocationId ? { ...a, status: status === 'completed' ? 'delivered' : status === 'pending' || status === 'assigned' ? 'scheduled' : 'dispatched' } : a),
          communities: status === 'completed'
            ? w.communities.map((c) => (c.id === d!.communityId ? { ...c, inventory: { ...c.inventory, [d!.resource]: c.inventory[d!.resource] + received } } : c))
            : w.communities,
        });
        if (status === 'completed') {
          const onHand = world.communities.find((c) => c.id === d!.communityId)?.inventory[d!.resource] ?? 0;
          ledger({ location: 'community', communityId: d!.communityId, resource: d!.resource, kind: 'delivery_received', field: 'onHand', before: onHand, after: onHand + received, reason: confirmNote, ref: d!.id });
        }
        event({ kind: 'delivery', title: `${d!.id} ${status === 'completed' ? 'completed' : status.replace('_', ' ')}`, detail: `${d!.quantity.toLocaleString()} ${catName(d!.resource)} → ${communityName(d!.communityId)}`, link: `/dashboard/routes?d=${d!.id}`, tone: status === 'completed' ? 'success' : status === 'delayed' ? 'critical' : 'info', communityId: d!.communityId });
        record(status === 'completed' ? 'Delivery confirmed' : `Delivery ${status.replace('_', ' ')}`, 'delivery', id, `${d!.id}: ${status === 'completed' ? `${received.toLocaleString()} ${catName(d!.resource)} received — ${confirmNote}` : note || statusNote[status]}`, { key: `delivery:${id}`, value: { status } });
        break;
      }

      case 'delivery.verify': {
        const d = w.deliveries.find((x) => x.id === cmd.input.id);
        if (!d) reject('Delivery not found.');
        must('delivery.verify', { communityId: d!.communityId });
        if (d!.status !== 'completed') reject(`${d!.id} is not completed yet — the field operator must confirm delivery first.`);
        if (d!.verification) reject(`${d!.id} was already verified by ${d!.verification.by}.`);
        const vnote = (cmd.input.note ?? '').trim() || 'Completion verified';
        set({ deliveries: w.deliveries.map((x) => (x.id === d!.id ? { ...x, verification: { by: ctx.actor, at: ctx.now, note: vnote }, history: [...x.history, { status: 'completed', at: ctx.now, note: `Verified by ${ctx.actor}: ${vnote}` }] } : x)) });
        event({ kind: 'delivery', title: `${d!.id} completion verified`, detail: `${(d!.confirmation?.receivedQuantity ?? d!.quantity).toLocaleString()} ${catName(d!.resource)} → ${communityName(d!.communityId)}`, link: `/dashboard/routes?d=${d!.id}`, tone: 'success', communityId: d!.communityId });
        record('Delivery verified', 'delivery', d!.id, `${d!.id}: ${vnote}`, { key: `delivery:${d!.id}:verification`, value: { by: ctx.actor } });
        break;
      }

      case 'delivery.assignVehicle': {
        const { deliveryId, vehicleId } = cmd.input;
        const dl = w.deliveries.find((x) => x.id === deliveryId);
        if (!dl) reject('Delivery not found.');
        must('delivery.manage', { communityId: dl!.communityId, vehicleId });
        if (!VEHICLES.some((v) => v.id === vehicleId)) reject('Unknown vehicle.');
        record('Vehicle assigned', 'delivery', deliveryId, `${vehicleId} assigned to ${deliveryId}`, { key: `delivery:${deliveryId}:vehicle`, value: vehicleId });
        set({
          deliveries: w.deliveries.map((d) => d.id === deliveryId ? {
            ...d, vehicleId, status: d.status === 'pending' ? 'assigned' : d.status,
            history: [...d.history, { status: d.status === 'pending' ? 'assigned' : d.status, at: ctx.now, note: `Vehicle ${vehicleId} assigned` }],
          } : d),
        });
        break;
      }

      case 'delivery.setRoute': {
        const { deliveryId, routeId, routeName, etaHours } = cmd.input;
        const d = w.deliveries.find((x) => x.id === deliveryId);
        if (!d) reject('Delivery not found.');
        must('delivery.manage', { communityId: d!.communityId });
        set({
          deliveries: w.deliveries.map((x) => x.id === deliveryId ? {
            ...x, routeId, etaHours: Math.max(0.5, +(etaHours / Math.max(0.02, 1 - x.progress)).toFixed(1)),
            status: x.status === 'delayed' ? 'in_transit' : x.status,
            history: [...x.history, { status: x.status === 'delayed' ? 'in_transit' : x.status, at: ctx.now, note: `Rerouted via ${routeName} · ETA ${etaHours} h` }],
          } : x),
        });
        event({ kind: 'delivery', title: `${deliveryId} rerouted`, detail: `Now via ${routeName}; ETA ${etaHours} h`, link: `/dashboard/routes?d=${deliveryId}`, tone: 'info', communityId: d!.communityId });
        record('Delivery rerouted', 'delivery', deliveryId, `Rerouted via ${routeName} (ETA ${etaHours} h)`, { key: `delivery:${deliveryId}:route`, value: routeId });
        break;
      }

      case 'vehicle.refuel': {
        const { vehicleId } = cmd.input;
        must('fleet.manage', { vehicleId });
        if (!w.vehicleState[vehicleId]) reject('Unknown vehicle.');
        set({ vehicleState: { ...w.vehicleState, [vehicleId]: { ...w.vehicleState[vehicleId], fuelPct: 100 } } });
        record('Vehicle refuelled', 'vehicle', vehicleId, `${vehicleId} refuelled to 100%`, { key: `vehicle:${vehicleId}:fuel`, value: 100 });
        break;
      }

      case 'vehicle.setMaintenance': {
        const { vehicleId, on } = cmd.input;
        must('fleet.manage', { vehicleId });
        if (!w.vehicleState[vehicleId]) reject('Unknown vehicle.');
        if (on && w.deliveries.some((d) => d.vehicleId === vehicleId && ACTIVE.includes(d.status))) reject('Vehicle is on an active delivery — complete or reassign it first.');
        set({ vehicleState: { ...w.vehicleState, [vehicleId]: { ...w.vehicleState[vehicleId], maintenance: on } } });
        record(on ? 'Vehicle to maintenance' : 'Vehicle returned to service', 'vehicle', vehicleId, `${vehicleId} ${on ? 'stood down for maintenance' : 'available'}`, { key: `vehicle:${vehicleId}:maintenance`, value: on });
        break;
      }

      case 'road.override': {
        const { roadId, roadName, status, note } = cmd.input;
        const communityId = roadCommunity(roadId);
        must('road.override', { communityId });
        const next = { ...w.roadOverrides };
        if (status) next[roadId] = { status, note, by: ctx.actor, at: ctx.now };
        else delete next[roadId];
        set({ roadOverrides: next });
        event({ kind: 'alert', title: status ? `${roadName} marked ${status}` : `${roadName} override cleared`, detail: status ? note || 'Operator override applied — routes and ETAs recalculated.' : 'Status returns to modelled conditions.', link: '/dashboard/routes?tab=network', tone: status === 'closed' ? 'critical' : status === 'restricted' ? 'warning' : 'info', communityId: communityId ?? undefined });
        record(status ? 'Road status override' : 'Road override cleared', 'road', roadId, status ? `${roadName} → ${status}${note ? `: ${note}` : ''}` : `${roadName} override cleared`, { key: `road:${roadId}`, value: status });
        break;
      }

      case 'alert.acknowledge':
      case 'alert.resolve': {
        const { id, title } = cmd.input;
        must('alert.manage');
        const status = cmd.name === 'alert.acknowledge' ? 'acknowledged' : 'resolved';
        set({ alertStates: { ...w.alertStates, [id]: { ...w.alertStates[id], status, at: ctx.now, by: ctx.actor } } });
        record(status === 'acknowledged' ? 'Alert acknowledged' : 'Alert resolved', 'alert', id, title, { key: `alert:${id}`, value: status });
        break;
      }

      case 'report.verify': {
        const { id, status, note } = cmd.input;
        const r = w.reports.find((x) => x.id === id);
        if (!r) reject('Report not found.');
        must('report.verify', { communityId: r!.communityId });
        const apply = status === 'verified' && !r!.applied;
        const p = r!.payload;
        const fx: string[] = [];
        let communities = w.communities;
        const onHand = (k: ResourceKey) => communities.find((c) => c.id === r!.communityId)?.inventory[k] ?? 0;
        const stockFx: Omit<InventoryLedgerEntry, 'id' | 'at' | 'by' | 'byId'>[] = [];
        if (apply && p?.inventory) {
          const before = onHand(p.inventory.resource), after = Math.max(0, Math.round(p.inventory.quantity));
          communities = communities.map((c) => (c.id === r!.communityId ? { ...c, inventory: { ...c.inventory, [p.inventory!.resource]: after } } : c));
          fx.push(`${catName(p.inventory.resource)} stock set to ${after.toLocaleString()}`);
          stockFx.push({ location: 'community', communityId: r!.communityId, resource: p.inventory.resource, kind: 'report_applied', field: 'onHand', before, after, reason: `Verified stock count (${id})`, ref: id });
        }
        if (apply && p?.stockAdjustment) {
          const { resource: k, delta, cause } = p.stockAdjustment;
          const before = onHand(k), after = Math.max(0, before + Math.round(delta));
          communities = communities.map((c) => (c.id === r!.communityId ? { ...c, inventory: { ...c.inventory, [k]: after } } : c));
          fx.push(`${catName(k)} stock ${after >= before ? '+' : '−'}${Math.abs(after - before).toLocaleString()} (${cause})`);
          stockFx.push({ location: 'community', communityId: r!.communityId, resource: k, kind: cause === 'received' ? 'report_applied' : cause, field: 'onHand', before, after, reason: `Verified ${cause === 'received' ? 'supply receipt' : `${cause} stock`} report ${id}`, ref: id });
        }
        if (apply && p?.populationDelta) {
          communities = communities.map((c) => {
            if (c.id !== r!.communityId) return c;
            const delta = p.populationDelta!;
            const pop = Math.max(1, c.population + delta);
            const k = pop / c.population;
            const children = Math.round(c.ageGroups.children * k);
            const elderly = Math.round(c.ageGroups.elderly * k);
            const ageGroups = { children, elderly, adults: Math.max(0, pop - children - elderly) };
            const needGroups = Object.fromEntries(Object.entries(c.needGroups).map(([g, n]) => [g, Math.round(n * k)])) as unknown as Community['needGroups'];
            return { ...c, population: pop, households: Math.max(1, Math.round(c.households * k)), ageGroups, needGroups };
          });
          fx.push(`population ${p.populationDelta > 0 ? '+' : ''}${p.populationDelta}`);
        }
        if (apply && (p?.roadId || p?.gaugeId)) fx.push('roads, routes, ETAs and forecasts recalculated');
        set({
          communities,
          reports: w.reports.map((x) => (x.id === id ? { ...x, status, history: [...x.history, { status, at: ctx.now, by: ctx.actor, note }], applied: x.applied || apply } : x)),
        });
        stockFx.forEach(ledger);
        event({ kind: 'verification', title: `${id} ${status === 'verified' ? 'verified' : status === 'rejected' ? 'rejected' : 'needs evidence'}`, detail: `${REPORT_CATEGORY_LABELS[r!.category]} · ${communityName(r!.communityId)}${status === 'verified' ? ` — ${fx.length ? fx.join('; ') : 'now included in risk scoring'}` : ''}`, link: `/dashboard/verification?r=${id}`, tone: status === 'verified' ? 'success' : status === 'rejected' ? 'critical' : 'warning', communityId: r!.communityId });
        record(`Report ${status.replace('_', ' ')}`, 'report', id, `${r!.title}${note ? ` — ${note}` : ''}${fx.length ? ` [${fx.join('; ')}]` : ''}`, { key: `report:${id}`, value: { status, note } });
        break;
      }

      case 'report.submit': {
        const r = cmd.input;
        must('report.submit', { communityId: r.communityId });
        if (!w.communities.some((c) => c.id === r.communityId)) reject('Unknown community.');
        if (r.location) {
          const { lat, lng, capturedAt } = r.location;
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) reject('Invalid GPS position.');
          if (!(new Date(capturedAt).getTime() <= new Date(ctx.now).getTime() + 120_000)) reject('GPS capture time is invalid.');
        }
        const id = newId(() => { const n = w.seq; set({ seq: n + 1 }); return `FR-${1100 + n}${ctx.idSuffix ?? ''}`; });
        if (w.reports.some((x) => x.id === id)) reject('Duplicate report id — refresh and retry.');
        const origin = ctx.offline ? 'offline' : 'online';
        const report: FieldReport = { ...r, id, submittedAt: ctx.now, status: 'pending', origin, applied: false, history: [{ status: 'pending', at: ctx.now, by: r.source, note: origin === 'offline' ? 'Captured offline — queued for sync' : 'Report submitted' }] };
        set({ reports: [report, ...w.reports] });
        event({ kind: 'verification', title: `New field report ${id}`, detail: `${REPORT_CATEGORY_LABELS[r.category]} · ${communityName(r.communityId)}`, link: `/dashboard/verification?r=${id}`, tone: 'info', communityId: r.communityId });
        record('Report submitted', 'report', id, `${REPORT_CATEGORY_LABELS[r.category]}: ${r.title}${origin === 'offline' ? ' (captured offline)' : ''}`, { key: `report:${id}`, value: { status: 'pending', created: true } });
        data = report;
        break;
      }

      case 'community.update': {
        const { id, patch } = cmd.input;
        must('population.edit', { communityId: id });
        if (!w.communities.some((c) => c.id === id)) reject('Unknown community.');
        set({ communities: w.communities.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
        event({ kind: 'settings', title: 'Population profile updated', detail: `${communityName(id)} demographics changed — requirements recalculated`, link: `/dashboard/population?c=${id}`, tone: 'info', communityId: id });
        record('Population updated', 'community', id, `${communityName(id)} demographics edited`, { key: `community:${id}:population`, value: patch });
        break;
      }

      case 'inventory.set': {
        const { communityId, resource, qty } = cmd.input;
        must('inventory.edit', { communityId });
        if (!w.communities.some((c) => c.id === communityId)) reject('Unknown community.');
        const q = Math.max(0, Math.round(qty));
        const before = w.communities.find((c) => c.id === communityId)!.inventory[resource];
        set({ communities: w.communities.map((c) => (c.id === communityId ? { ...c, inventory: { ...c.inventory, [resource]: q } } : c)) });
        ledger({ location: 'community', communityId, resource, kind: 'count', field: 'onHand', before, after: q, reason: 'Stock count recorded', ref: null });
        record('Inventory updated', 'community', communityId, `${communityName(communityId)} ${catName(resource)} set to ${q.toLocaleString()}`, { key: `inventory:${communityId}:${resource}`, value: q });
        break;
      }

      case 'sim.advanceDays': {
        const { days } = cmd.input;
        must('simulation.clock');
        if (!Number.isInteger(days) || days < 1 || days > 30) reject('Advance between 1 and 30 days.');
        set({
          simulatedDays: w.simulatedDays + days,
          communities: w.communities.map((c) => {
            const d = computeDailyDemand(c, w.coefficients);
            const inv = { ...c.inventory };
            (Object.keys(inv) as ResourceKey[]).forEach((k) => (inv[k] = Math.max(0, Math.round(inv[k] - d[k] * days))));
            return { ...c, inventory: inv };
          }),
        });
        event({ kind: 'system', title: `Simulation advanced ${days} day${days > 1 ? 's' : ''}`, detail: 'Local stock reduced by modelled daily demand; forecasts recalculated.', tone: 'brand' });
        record('Demo clock advanced', 'settings', 'clock', `+${days} day(s)`, { key: 'settings:clock', value: w.simulatedDays });
        break;
      }

      case 'central.receiveIncoming': {
        const { key } = cmd.input;
        must('inventory.central');
        if (!w.centralStock.some((c) => c.key === key)) reject('Unknown resource category.');
        // Network-wide receipt: every district depot's incoming supply of this resource moves into its available stock.
        for (const row of w.depotStock.filter((d) => d.resource === key && d.incoming > 0)) {
          putDepot(row, { ...row, available: row.available + row.incoming, incoming: 0 });
          ledger({ location: 'depot', depotId: row.depotId, communityId: null, resource: key, kind: 'receive_incoming', field: 'incoming', before: row.incoming, after: 0, reason: `Incoming supply received at ${depotName(row.depotId)}`, ref: null });
          ledger({ location: 'depot', depotId: row.depotId, communityId: null, resource: key, kind: 'receive_incoming', field: 'available', before: row.available, after: row.available + row.incoming, reason: `Incoming supply received at ${depotName(row.depotId)}`, ref: null });
        }
        event({ kind: 'system', title: `Depot receipt: ${catName(key)}`, detail: 'Incoming supply moved into available stock at every district depot.', tone: 'success' });
        record('Depot stock received', 'settings', key, `${catName(key)} incoming moved to available`, { key: `central:${key}`, value: w.centralStock.find((c) => c.key === key)?.available });
        break;
      }

      case 'inventory.adjust': {
        const { location, resource, kind, reason } = cmd.input;
        const communityId = location === 'community' ? cmd.input.communityId ?? '' : null;
        const depotId = location === 'depot' ? cmd.input.depotId ?? '' : null;
        if (location === 'depot') {
          if (!depotId) reject('Choose the district depot to adjust.');
          must('inventory.depot', { depotId });
        } else {
          must('inventory.central');
          must('inventory.edit', { communityId });
        }
        if (!INVENTORY_ADJUST_KINDS.includes(kind)) reject('Unknown adjustment type.');
        const why = (reason ?? '').trim();
        if (why.length < 3) reject('A reason is required for every inventory adjustment.');
        const q = Number(cmd.input.quantity);
        if (!Number.isInteger(q) || q < 0 || q > 10_000_000) reject('Quantity must be a whole number between 0 and 10,000,000.');
        if (kind !== 'count' && q === 0) reject('Quantity must be greater than zero.');
        const label = catName(resource);
        const verb: Record<InventoryAdjustKind, string> = { increase: 'increased', decrease: 'decreased', count: 'counted', incoming: 'incoming recorded', receive_incoming: 'incoming received', damaged: 'damaged stock written off', expired: 'expired stock written off', lost: 'lost stock written off' };
        if (location === 'depot') {
          if (!w.centralStock.some((c) => c.key === resource)) reject('Unknown resource category.');
          const s0 = depotRow(depotId!, resource);
          if (!s0) reject(`${depotName(depotId!)} holds no ${label} stock record.`);
          const dname = depotName(depotId!);
          // Stock reserved for active allocations (not yet dispatched) is still on the shelf but cannot be adjusted away.
          const { reserved } = depotCommitments(w.deliveries, depotId!, resource);
          let next = { ...s0! };
          if (kind === 'increase') next.available += q;
          else if (kind === 'count') {
            if (q < reserved) reject(`Counted ${q.toLocaleString()} is below the ${reserved.toLocaleString()} ${label} reserved for active allocations at ${dname}.`);
            next.available = q - reserved;
          } else if (kind === 'incoming') next.incoming += q;
          else if (kind === 'receive_incoming') {
            if (q > s0!.incoming) reject(`Only ${s0!.incoming.toLocaleString()} ${label} is recorded as incoming at ${dname}.`);
            next = { ...next, incoming: s0!.incoming - q, available: s0!.available + q };
          } else {
            if (q > s0!.available) reject(`Cannot remove ${q.toLocaleString()}: only ${s0!.available.toLocaleString()} ${label} available at ${dname}${reserved ? ` (${reserved.toLocaleString()} more reserved for active allocations)` : ''}.`);
            next.available -= q;
          }
          putDepot(s0!, next);
          const base = { location, depotId, communityId: null, resource, kind, reason: why, ref: null } as const;
          if (kind === 'incoming' || kind === 'receive_incoming') ledger({ ...base, field: 'incoming', before: s0!.incoming, after: next.incoming });
          if (kind !== 'incoming') ledger({ ...base, field: 'available', before: s0!.available, after: next.available });
          const change = kind === 'incoming' ? `incoming ${s0!.incoming.toLocaleString()} → ${next.incoming.toLocaleString()}` : `available ${s0!.available.toLocaleString()} → ${next.available.toLocaleString()}`;
          event({ kind: 'system', title: `${dname} ${label}: ${verb[kind]}`, detail: `${change} — ${why}`, link: '/dashboard', tone: next.available < next.minThreshold ? 'warning' : 'info' });
          record('Inventory adjusted', 'settings', `depot:${depotId}:${resource}`, `${dname} ${label} ${verb[kind]}: ${change} — ${why}`, { key: `depot:${depotId}:${resource}`, value: { available: next.available, incoming: next.incoming } });
        } else {
          if (kind === 'incoming' || kind === 'receive_incoming') reject('Incoming supply is recorded at a district depot.');
          const c = w.communities.find((x) => x.id === communityId);
          if (!c) reject('Unknown community.');
          const before = c!.inventory[resource];
          let after = before;
          if (kind === 'increase') after = before + q;
          else if (kind === 'count') after = q;
          else {
            if (q > before) reject(`Cannot remove ${q.toLocaleString()}: ${c!.name} holds only ${before.toLocaleString()} ${label}.`);
            after = before - q;
          }
          set({ communities: w.communities.map((x) => (x.id === communityId ? { ...x, inventory: { ...x.inventory, [resource]: after } } : x)) });
          ledger({ location, communityId: communityId!, resource, kind, field: 'onHand', before, after, reason: why, ref: null });
          event({ kind: 'system', title: `${c!.name} ${label}: ${verb[kind]}`, detail: `${before.toLocaleString()} → ${after.toLocaleString()} — ${why}`, link: `/dashboard/population?c=${c!.id}`, tone: 'info', communityId: communityId! });
          record('Inventory adjusted', 'community', communityId!, `${c!.name} ${label} ${verb[kind]}: ${before} → ${after} — ${why}`, { key: `inventory:${communityId}:${resource}`, value: after });
        }
        break;
      }

      case 'inventory.threshold': {
        const { depotId, resource, reason } = cmd.input;
        if (!depotId) reject('Choose the district depot to adjust.');
        must('inventory.depot', { depotId });
        const st = depotRow(depotId, resource);
        if (!st) reject('Unknown resource category.');
        const min = Number(cmd.input.minThreshold);
        if (!Number.isInteger(min) || min < 0 || min > 10_000_000) reject('Minimum threshold must be a whole number of 0 or more.');
        const why = (reason ?? '').trim();
        if (why.length < 3) reject('A reason is required for every inventory adjustment.');
        putDepot(st!, { ...st!, minThreshold: min });
        ledger({ location: 'depot', depotId, communityId: null, resource, kind: 'threshold', field: 'minThreshold', before: st!.minThreshold, after: min, reason: why, ref: null });
        record('Stock threshold changed', 'settings', `depot:${depotId}:${resource}:min`, `${depotName(depotId)} ${catName(resource)} minimum ${st!.minThreshold} → ${min} — ${why}`, { key: `depot:${depotId}:${resource}:min`, value: min });
        break;
      }

      case 'settings.coefficient': {
        const { group, resource, value } = cmd.input;
        must('settings.system');
        if (!w.coefficients[group]) reject('Unknown demographic group.');
        set({ coefficients: { ...w.coefficients, [group]: { ...w.coefficients[group], [resource]: Math.max(0, value) } } });
        record('Coefficient changed', 'settings', `${group}.${resource}`, `${group} × ${catName(resource)} = ${Math.max(0, value)}`, { key: `settings:coefficient:${group}:${resource}`, value: Math.max(0, value) });
        break;
      }

      case 'settings.resetCoefficients': {
        must('settings.system');
        set({ coefficients: clone(DEFAULT_COEFFICIENTS) });
        record('Coefficients reset', 'settings', 'coefficients', 'Demand coefficients restored to defaults', { key: 'settings:coefficients', value: 'default' });
        break;
      }

      case 'settings.thresholds': {
        must('settings.system');
        set({ thresholds: { ...w.thresholds, ...cmd.input } });
        record('Thresholds changed', 'settings', 'thresholds', Object.entries(cmd.input).map(([k, v]) => `${k}=${v}`).join(', '), { key: 'settings:thresholds', value: cmd.input });
        break;
      }

      case 'category.update': {
        const { key, patch } = cmd.input;
        must('settings.system');
        if (!w.categories.some((c) => c.key === key)) reject('Unknown resource category.');
        set({ categories: w.categories.map((c) => (c.key === key ? { ...c, ...patch } : c)) });
        record('Resource category changed', 'settings', key, `${catName(key)}: ${Object.entries(patch).map(([k, v]) => `${k}=${v}`).join(', ')}`, { key: `category:${key}`, value: patch });
        break;
      }

      default: {
        const never: never = cmd;
        return { ok: false, error: `Unknown command ${(never as Command).name}`, effects };
      }
    }
  } catch (e) {
    if (e instanceof Denied) {
      const fx: Effects = { audit: [deniedAudit(world, e.permission, e.target, e.message)], events: [], sync: [] };
      return { ok: false, error: e.message, denied: { permission: e.permission, target: e.target }, effects: fx };
    }
    if (e instanceof Rejected) return { ok: false, error: e.message, effects: { audit: [], events: [], sync: [] } };
    throw e;
  }
  return { ok: true, world: w, effects, ids, data: data as T };
}

/* ---------------------------------------------------------------- simulation helpers (not commands) */

/** Advance in-transit deliveries (demo telemetry). Used by the browser in demo mode and by the server's delivery-sim job. */
export function tickDeliveriesWorld(w: World, step: number, now: string, blockedIds: string[] = []): World {
  const moving = w.deliveries.filter((d) => d.status === 'in_transit' && d.progress < 0.98 && !blockedIds.includes(d.id));
  const vs = { ...w.vehicleState };
  Object.keys(vs).forEach((k) => (vs[k] = { ...vs[k], lastPingAt: now }));
  moving.forEach((d) => {
    if (!d.vehicleId || !vs[d.vehicleId]) return;
    const v = vs[d.vehicleId];
    vs[d.vehicleId] = { ...v, fuelPct: Math.max(3, +(v.fuelPct - step * 0.8).toFixed(1)), odometerKm: Math.round(v.odometerKm + step * 30) };
  });
  return {
    ...w,
    vehicleState: vs,
    deliveries: w.deliveries.map((d) => (moving.includes(d) ? { ...d, progress: Math.min(0.98, d.progress + step / Math.max(1, d.etaHours)) } : d)),
  };
}

/** Keys whose change should trigger a model recompute on the server. */
export const MODEL_INPUT_COMMANDS: CommandName[] = [
  'allocation.review', 'allocation.confirm', 'allocation.cancel', 'recommendation.decide', 'delivery.updateStatus', 'delivery.assignVehicle', 'delivery.setRoute',
  'vehicle.setMaintenance', 'road.override', 'report.verify', 'report.submit', 'community.update', 'inventory.set', 'inventory.adjust', 'inventory.threshold', 'sim.advanceDays', 'central.receiveIncoming',
  'settings.coefficient', 'settings.resetCoefficients', 'settings.thresholds', 'category.update', 'alert.acknowledge', 'alert.resolve',
];

export type { Preferences };
