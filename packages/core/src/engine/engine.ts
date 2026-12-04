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
} from '../types/index';
import { PERMISSION_LABELS, ROLES, hasPermission, type Operator, type Permission, type RoleId } from '../auth/roles';
import { buildScope } from '../auth/scope';
import { VEHICLES } from '../data/depots';
import { DEFAULT_COEFFICIENTS } from '../data/resources';
import { REPORT_CATEGORY_LABELS } from '../data/reports';
import { computeDailyDemand } from '../services/populationService';
import { roadNetwork } from '../services/environmentService';
import { clone, type World } from './world';

/* ---------------------------------------------------------------- commands */

export interface AllocationInput {
  communityId: string; resource: ResourceKey; quantity: number; priority: Priority; score: number; risk: RiskLevel; rationale: string;
  vehicleId?: string | null; routeId?: string; etaHours?: number;
}
export interface AllocationRequestInput { communityId: string; resource: ResourceKey; quantity: number; priority: Priority; reason: string }
export interface ReviewOpts { quantity?: number; vehicleId?: string | null; routeId?: string; etaHours?: number; score?: number; risk?: RiskLevel }
export type NewReport = Omit<FieldReport, 'id' | 'submittedAt' | 'status' | 'history'>;
export type Target = { communityId?: string | null; vehicleId?: string | null };

export type Command =
  | { name: 'operator.update'; input: { id: string; patch: Partial<Pick<Operator, 'roleId' | 'zones' | 'status'>> } }
  | { name: 'profile.update'; input: { name: string } }
  | { name: 'allocation.request'; input: AllocationRequestInput }
  | { name: 'allocation.review'; input: { id: string; decision: 'approved' | 'declined'; note: string; opts?: ReviewOpts } }
  | { name: 'allocation.withdraw'; input: { id: string } }
  | { name: 'allocation.confirm'; input: AllocationInput }
  | { name: 'allocation.cancel'; input: { id: string } }
  | { name: 'recommendation.decide'; input: { rec: Recommendation; decision: 'approved' | 'rejected'; reason: string; opts?: Omit<ReviewOpts, 'score' | 'risk'> } }
  | { name: 'delivery.updateStatus'; input: { id: string; status: DeliveryStatus; note?: string } }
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
  | { name: 'settings.coefficient'; input: { group: DemographicGroup; resource: ResourceKey; value: number } }
  | { name: 'settings.resetCoefficients'; input: Record<string, never> }
  | { name: 'settings.thresholds'; input: Partial<Thresholds> }
  | { name: 'category.update'; input: { key: ResourceKey; patch: Partial<Pick<ResourceCategory, 'criticality' | 'enabled'>> } };

export type CommandName = Command['name'];
export type CommandInput<N extends CommandName> = Extract<Command, { name: N }>['input'];

/** Command → the permission it needs (null = any signed-in operator, rules checked inside). */
export const COMMAND_PERMISSION: Record<CommandName, Permission | null> = {
  'operator.update': 'operators.manage',
  'profile.update': null,
  'allocation.request': 'allocation.request',
  'allocation.review': 'allocation.approve',
  'allocation.withdraw': null,
  'allocation.confirm': 'allocation.approve',
  'allocation.cancel': 'allocation.approve',
  'recommendation.decide': 'allocation.approve',
  'delivery.updateStatus': 'delivery.manage',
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
  'settings.coefficient': 'settings.system',
  'settings.resetCoefficients': 'settings.system',
  'settings.thresholds': 'settings.system',
  'category.update': 'settings.system',
};
export const COMMAND_NAMES = Object.keys(COMMAND_PERMISSION) as CommandName[];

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
  if (target.communityId || target.vehicleId) {
    const scope = buildScope(roleId, op?.zones ?? [], world.communities, world.deliveries);
    const cname = world.communities.find((c) => c.id === target.communityId)?.name ?? target.communityId;
    if (target.communityId && !scope.inScope(target.communityId)) return `${cname} is outside your assigned zones (${scope.zones.join(', ') || 'none'}).`;
    if (target.vehicleId && !scope.vehicleInScope(target.vehicleId)) return `Vehicle ${target.vehicleId} is not assigned to your zones.`;
  }
  return null;
}

export const deniedAudit = (world: Pick<World, 'communities'>, perm: Permission | string, target: Target | undefined, error: string): AuditDraft => {
  const label = (PERMISSION_LABELS as Record<string, string>)[perm] ?? perm;
  const cname = target?.communityId ? world.communities.find((c) => c.id === target.communityId)?.name ?? target.communityId : null;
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
  const must = (perm: Permission, target?: Target) => {
    const err = authorizeIn(w, ctx, perm, target);
    if (err) throw new Denied(perm, target, err);
  };
  const reject = (msg: string): never => { throw new Rejected(msg); };
  const roadCommunity = (roadId: string) => roadNetwork(w.communities).find((r) => r.id === roadId)?.communityId ?? null;

  const confirmAllocation = (a: AllocationInput): Allocation => {
    must('allocation.approve');
    const stock = w.centralStock.find((s) => s.key === a.resource);
    const qty = Math.round(a.quantity);
    if (!stock) reject('Unknown resource category.');
    if (!Number.isFinite(qty) || qty <= 0) reject('Quantity must be greater than zero.');
    if (qty > stock!.available) reject(`Only ${stock!.available.toLocaleString()} available at depot.`);
    const community = w.communities.find((c) => c.id === a.communityId);
    if (!community) reject('Unknown community.');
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
      history: [
        { status: 'pending', at: now, note: `Created from allocation ${aId}` },
        ...(a.vehicleId ? [{ status: 'assigned' as const, at: now, note: 'Vehicle assigned at allocation' }] : []),
      ],
    };
    set({
      allocations: [allocation, ...w.allocations],
      deliveries: [delivery, ...w.deliveries],
      centralStock: w.centralStock.map((c) => (c.key === a.resource ? { ...c, available: c.available - qty } : c)),
    });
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
        if (next.roleId === 'coordinator' && !next.zones.length) reject('Assign at least one operational zone to a coordinator.');
        if (next.roleId !== 'coordinator') next.zones = [];
        const admins = w.operators.map((o) => (o.id === id ? next : o)).filter((o) => o.roleId === 'admin' && o.status === 'active');
        if (!admins.length) reject('At least one active administrator is required.');
        set({ operators: w.operators.map((o) => (o.id === id ? next : o)) });
        const changes = [
          patch.roleId && patch.roleId !== op!.roleId ? `role ${ROLES[op!.roleId].label} → ${ROLES[patch.roleId].label}` : '',
          patch.zones && patch.zones.join() !== op!.zones.join() ? `zones: ${next.zones.join(', ') || 'none'}` : '',
          patch.status && patch.status !== op!.status ? `status: ${patch.status}` : '',
        ].filter(Boolean).join('; ');
        record('Operator access changed', 'operator', id, `${op!.name}: ${changes || 'no change'}`, { key: `operator:${id}`, value: { roleId: next.roleId, zones: next.zones, status: next.status } });
        break;
      }

      case 'profile.update': {
        if (!ctx.operatorId) reject('Sign in to perform this action.');
        const name = cmd.input.name.trim();
        if (!name) reject('Name is required.');
        set({ operators: w.operators.map((o) => (o.id === ctx.operatorId ? { ...o, name } : o)) });
        record('Profile updated', 'operator', ctx.operatorId!, `Display name set to ${name}`, { key: `operator:${ctx.operatorId}:name`, value: name });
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
            vehicleId: opts.vehicleId ?? null, routeId: opts.routeId, etaHours: opts.etaHours,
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
        set({
          allocations: w.allocations.map((a) => (a.id === al!.id ? { ...a, status: 'cancelled' } : a)),
          deliveries: w.deliveries.filter((d) => d.id !== al!.deliveryId),
          centralStock: w.centralStock.map((c) => (c.key === al!.resource ? { ...c, available: c.available + al!.quantity } : c)),
        });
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
        const now = ctx.now;
        set({
          deliveries: w.deliveries.map((x) => x.id === id ? {
            ...x, status,
            progress: status === 'completed' ? 1 : status === 'pending' || status === 'assigned' ? 0 : Math.max(x.progress, 0.05),
            completedAt: status === 'completed' ? now : null,
            history: [...x.history, { status, at: now, note: note || statusNote[status] }],
          } : x),
          allocations: w.allocations.map((a) => a.id === d!.allocationId ? { ...a, status: status === 'completed' ? 'delivered' : status === 'pending' || status === 'assigned' ? 'scheduled' : 'dispatched' } : a),
          communities: status === 'completed'
            ? w.communities.map((c) => (c.id === d!.communityId ? { ...c, inventory: { ...c.inventory, [d!.resource]: c.inventory[d!.resource] + d!.quantity } } : c))
            : w.communities,
        });
        event({ kind: 'delivery', title: `${d!.id} ${status === 'completed' ? 'completed' : status.replace('_', ' ')}`, detail: `${d!.quantity.toLocaleString()} ${catName(d!.resource)} → ${communityName(d!.communityId)}`, link: `/dashboard/routes?d=${d!.id}`, tone: status === 'completed' ? 'success' : status === 'delayed' ? 'critical' : 'info', communityId: d!.communityId });
        record(`Delivery ${status.replace('_', ' ')}`, 'delivery', id, `${d!.id}: ${note || statusNote[status]}`, { key: `delivery:${id}`, value: { status } });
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
        if (apply && p?.inventory) {
          communities = communities.map((c) => (c.id === r!.communityId ? { ...c, inventory: { ...c.inventory, [p.inventory!.resource]: Math.max(0, Math.round(p.inventory!.quantity)) } } : c));
          fx.push(`${catName(p.inventory.resource)} stock set to ${p.inventory.quantity.toLocaleString()}`);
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
        event({ kind: 'verification', title: `${id} ${status === 'verified' ? 'verified' : status === 'rejected' ? 'rejected' : 'needs evidence'}`, detail: `${REPORT_CATEGORY_LABELS[r!.category]} · ${communityName(r!.communityId)}${status === 'verified' ? ` — ${fx.length ? fx.join('; ') : 'now included in risk scoring'}` : ''}`, link: `/dashboard/verification?r=${id}`, tone: status === 'verified' ? 'success' : status === 'rejected' ? 'critical' : 'warning', communityId: r!.communityId });
        record(`Report ${status.replace('_', ' ')}`, 'report', id, `${r!.title}${note ? ` — ${note}` : ''}${fx.length ? ` [${fx.join('; ')}]` : ''}`, { key: `report:${id}`, value: { status, note } });
        break;
      }

      case 'report.submit': {
        const r = cmd.input;
        must('report.submit', { communityId: r.communityId });
        if (!w.communities.some((c) => c.id === r.communityId)) reject('Unknown community.');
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
        set({ communities: w.communities.map((c) => (c.id === communityId ? { ...c, inventory: { ...c.inventory, [resource]: q } } : c)) });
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
        set({ centralStock: w.centralStock.map((c) => (c.key === key ? { ...c, available: c.available + c.incoming, incoming: 0 } : c)) });
        event({ kind: 'system', title: `Depot receipt: ${catName(key)}`, detail: 'Incoming supply moved into available stock.', tone: 'success' });
        record('Depot stock received', 'settings', key, `${catName(key)} incoming moved to available`, { key: `central:${key}`, value: w.centralStock.find((c) => c.key === key)?.available });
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
  'vehicle.setMaintenance', 'road.override', 'report.verify', 'report.submit', 'community.update', 'inventory.set', 'sim.advanceDays', 'central.receiveIncoming',
  'settings.coefficient', 'settings.resetCoefficients', 'settings.thresholds', 'category.update', 'alert.acknowledge', 'alert.resolve',
];

export type { Preferences };
