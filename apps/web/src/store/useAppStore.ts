import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type {
  ActivityEvent, AlertStateRecord, Allocation, AllocationRequest, AuditLog, CentralStock, DepotStock, Coefficients, Community, Delivery, DeliveryStatus, DemographicGroup,
  FieldReport, Preferences, Recommendation, RecommendationDecision, InventoryLedgerEntry, ReportStatus, ResourceCategory, ResourceKey, RiskLevel, RoadStatus,
  Session, SyncEvent, Thresholds, VehicleState, ObservedWeather, ObservedGauge,
} from '@/types';
import { createCommunities } from '@/data/communities';
import { createReports } from '@/data/reports';
import { createSeedData } from '@aegis/core/data/seed';
import type { RoadOverride } from '@/services/environmentService';
import { dexieStorage } from '@/services/db';
import { clearRemote, overwriteRemote, pullFromServer, pushToServer, seedHqEdits, uuid } from '@/services/syncService';
import { SERVER_MODE, apiFetch } from '@/services/api';
import { signOutRedirect } from '@/services/authClient';
import { flushEvidence, pruneUploaded } from '@/services/evidenceUpload';
import { toast } from '@/store/useToastStore';
import { DEMO_OPERATORS, ROLES, roleFromTitle, type Operator, type Permission, type RoleId } from '@/auth/roles';
import { DEFAULT_THRESHOLDS, clone, pickWorld, seedWorld, type World } from '@aegis/core/engine/world';
import {
  applyCommand, authorizeIn, tickDeliveriesWorld, type AllocationInput, type AllocationRequestInput, type AuditDraft, type Command, type EngineContext,
  type EngineResult, type EventDraft, type InventoryAdjustInput,
} from '@aegis/core/engine/engine';
import { applyChanges, rowsToWorld } from '@aegis/core/engine/entities';
import type { MeResponse, ServerEvent } from '@aegis/core/contracts/sync';

export { DEFAULT_THRESHOLDS };
export type { AllocationRequestInput };

export const DEFAULT_PREFERENCES: Preferences = {
  reduceMotion: false,
  compactTables: false,
  showMapLabels: true,
  animateRoutes: true,
  notifyCritical: true,
  notifyReports: true,
  notifyDeliveries: true,
  orgName: 'AEGIS Demo Operations',
  timezone: 'Local browser time',
};

export type ActionResult = { ok: true } | { ok: false; error: string };
export const isOnline = (s: Pick<AppState, 'browserOnline' | 'simulatedOffline'>) => s.browserOnline && !s.simulatedOffline;

export interface AppState {
  session: Session | null;
  operators: Operator[];
  allocationRequests: AllocationRequest[];
  communities: Community[];
  centralStock: CentralStock[];
  /** Stock per district depot (centralStock holds the network totals). */
  depotStock: DepotStock[];
  allocations: Allocation[];
  deliveries: Delivery[];
  reports: FieldReport[];
  events: ActivityEvent[];
  coefficients: Coefficients;
  categories: ResourceCategory[];
  thresholds: Thresholds;
  preferences: Preferences;
  simulatedDays: number;
  seq: number;

  /* Operations intelligence */
  vehicleState: Record<string, VehicleState>;
  roadOverrides: Record<string, RoadOverride>;
  alertStates: Record<string, AlertStateRecord>;
  decisions: RecommendationDecision[];
  inventoryLedger: InventoryLedgerEntry[];
  /** External feed readings pulled from the server (empty in demo mode). */
  observedWeather: Record<string, ObservedWeather>;
  observedGauges: Record<string, ObservedGauge>;
  audit: AuditLog[];

  /* Offline-first sync */
  deviceId: string;
  syncQueue: SyncEvent[];
  syncedVersions: Record<string, number>;
  lastSyncAt: string | null;
  simulatedOffline: boolean;
  crisisMode: boolean;
  autoSync: boolean;
  /** Server mode: pull cursor and the scope hash it was issued for. */
  syncCursor: string | null;
  syncScope: string | null;
  /** Not persisted */
  browserOnline: boolean;
  syncing: boolean;
  hydrated: boolean;
  /** Server mode: backend AEGIS_MODE from /me (demo enables simulation controls only), the last pull error and when the database world was last loaded. */
  backendMode: 'demo' | 'production' | null;
  pullError: string | null;
  serverLoadedAt: string | null;

  /** Demo mode: simulated sign-in (no server, no real credentials). */
  /** Demo-mode sign-in (`switched`: after the password was confirmed in the account-switch dialog). */
  login: (operatorId: string, opts?: { switched?: boolean }) => ActionResult;
  /** Server mode: adopt the operator returned by GET /me after OIDC sign-in, then pull the visible world. */
  startServerSession: (me: MeResponse) => Promise<void>;
  logout: () => void;
  updateSession: (p: Partial<Pick<Session, 'name'>>) => void;
  updateOperator: (id: string, patch: Partial<Pick<Operator, 'roleId' | 'zones' | 'status' | 'availability'>>) => ActionResult;
  createOperator: (input: { name: string; email: string; roleId: RoleId; zones: Operator['zones'] }) => ActionResult & { operator?: Operator };
  setAvailability: (availability: Operator['availability']) => ActionResult;
  /** Field operator confirms receipt (marks the delivery completed with the received quantity). */
  confirmDelivery: (id: string, receivedQuantity: number, note: string) => ActionResult;
  /** Administrator verifies a confirmed delivery's completion. */
  verifyDelivery: (id: string, note: string) => ActionResult;
  requestAllocation: (r: AllocationRequestInput) => ActionResult;
  reviewAllocationRequest: (id: string, decision: 'approved' | 'declined', note: string, opts?: { quantity?: number; vehicleId?: string | null; routeId?: string; etaHours?: number; score?: number; risk?: RiskLevel }) => ActionResult;
  withdrawAllocationRequest: (id: string) => ActionResult;
  /** Permission check (null = allowed). The same rule runs on the server in server mode. */
  authorize: (perm: Permission, target?: { communityId?: string | null; vehicleId?: string | null; depotId?: string | null }) => string | null;

  confirmAllocation: (a: AllocationInput) => { ok: true; allocation: Allocation } | { ok: false; error: string };
  cancelAllocation: (id: string) => { ok: boolean; error?: string };
  updateDeliveryStatus: (id: string, status: DeliveryStatus, note?: string) => void;
  assignVehicle: (deliveryId: string, vehicleId: string) => void;
  tickDeliveries: (step: number, blockedIds?: string[]) => void;
  setDeliveryRoute: (deliveryId: string, routeId: string, routeName: string, etaHours: number) => void;
  refuelVehicle: (vehicleId: string) => void;
  setVehicleMaintenance: (vehicleId: string, on: boolean) => ActionResult;
  setRoadOverride: (roadId: string, roadName: string, status: RoadStatus | null, note: string) => void;

  decideRecommendation: (rec: Recommendation, decision: 'approved' | 'rejected', reason: string, opts?: { quantity?: number; vehicleId?: string | null; routeId?: string; etaHours?: number }) => ActionResult;
  acknowledgeAlert: (id: string, title: string) => void;
  resolveAlert: (id: string, title: string) => void;
  noteAlerts: (ids: string[]) => void;

  setBrowserOnline: (on: boolean) => void;
  setSimulatedOffline: (on: boolean, crisis?: boolean) => Promise<void>;
  setAutoSync: (on: boolean) => void;
  runSync: () => Promise<{ synced: number; conflicts: number; failed: number }>;
  /** Server mode: fetch changes since the cursor and rebase queued local commands on top. */
  pullNow: (full?: boolean) => Promise<void>;
  /** Server mode: realtime notification from the API. */
  ingestServerEvent: (ev: ServerEvent) => void;
  resolveConflict: (eventId: string, choice: 'local' | 'remote') => Promise<void>;
  discardSyncEvent: (eventId: string) => void;

  verifyReport: (id: string, status: ReportStatus, note: string) => void;
  submitReport: (r: Omit<FieldReport, 'id' | 'submittedAt' | 'status' | 'history'>) => FieldReport | null;

  updateCommunity: (id: string, patch: Partial<Pick<Community, 'ageGroups' | 'needGroups' | 'population' | 'households'>>) => void;
  setInventory: (communityId: string, resource: ResourceKey, qty: number) => void;
  advanceDays: (days: number) => void;
  receiveCentralIncoming: (key: ResourceKey) => void;
  adjustInventory: (input: InventoryAdjustInput) => ActionResult;
  setStockThreshold: (depotId: string, resource: ResourceKey, minThreshold: number, reason: string) => ActionResult;

  setCoefficient: (g: DemographicGroup, r: ResourceKey, v: number) => void;
  resetCoefficients: () => void;
  setThresholds: (t: Partial<Thresholds>) => void;
  setPreferences: (p: Partial<Preferences>) => void;
  updateCategory: (key: ResourceKey, patch: Partial<Pick<ResourceCategory, 'criticality' | 'enabled'>>) => void;

  pushEvent: (e: Omit<ActivityEvent, 'id' | 'at' | 'read'>) => void;
  markEventRead: (id: string) => void;
  markAllRead: () => void;
  clearEvents: () => void;

  resetDemo: () => void;
}

const seedState = () => ({
  ...seedWorld(),
  audit: [] as AuditLog[],
  syncQueue: [] as SyncEvent[],
  syncedVersions: {} as Record<string, number>,
  lastSyncAt: new Date().toISOString() as string | null,
  syncCursor: null as string | null,
  syncScope: null as string | null,
});

const INITIAL_ONLINE = typeof navigator === 'undefined' ? true : navigator.onLine;
const OPEN_STATUSES: SyncEvent['status'][] = ['pending', 'failed', 'conflict', 'syncing'];
/** Commands whose latest value supersedes earlier queued ones for the same key (e.g. slider edits). */
const COALESCE = new Set(['settings.coefficient', 'inventory.set', 'vehicle.refuel']);

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => {
      const event = (e: Omit<ActivityEvent, 'id' | 'at' | 'read'>): ActivityEvent => ({
        ...e, id: `EVT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(), read: false,
      });
      const actor = () => get().session?.name ?? 'Demo operator';
      const offlineNow = () => !isOnline(get());
      const toLog = (a: AuditDraft, mode: AuditLog['mode'] = offlineNow() ? 'offline' : 'online'): AuditLog => ({ id: uuid(), at: new Date().toISOString(), actor: actor(), mode, ...a });
      /** Audit-only entry (sign-in, sync bookkeeping) — never queued for sync. */
      const record = (action: string, entityType: AuditLog['entityType'], entityId: string, summary: string) => {
        set((s) => ({ audit: [toLog({ action, entityType, entityId, summary }), ...s.audit].slice(0, 800) }));
      };
      const ctxBase = (): Omit<EngineContext, 'now' | 'offline'> => {
        const st = get();
        return {
          operatorId: st.session?.operatorId ?? null,
          roleId: st.session?.roleId ?? null,
          actor: actor(),
          uuid,
          idSuffix: SERVER_MODE ? `-${st.deviceId.slice(-4)}` : undefined,
        };
      };

      /**
       * Run a command through the shared engine: apply locally (instant, works offline), record audit + activity,
       * and queue it for sync. In server mode the queue is flushed immediately when online, and the API replays
       * the same command authoritatively.
       */
      const run = <T,>(cmd: Command): EngineResult<T> => {
        const st = get();
        const offline = offlineNow();
        const res = applyCommand<T>(pickWorld(st), cmd, { ...ctxBase(), now: new Date().toISOString(), offline });
        if (!res.ok) {
          if (res.denied) {
            toast.error('Access denied', res.error);
            set((s) => ({ audit: [...res.effects.audit.map((a) => toLog(a)), ...s.audit].slice(0, 800) }));
          }
          return res;
        }
        const fx = res.effects;
        const primary = fx.sync[fx.sync.length - 1];
        const lastAudit = fx.audit[fx.audit.length - 1];
        let queue = st.syncQueue;
        if (primary) {
          const ev: SyncEvent = {
            id: uuid(), type: lastAudit?.action ?? cmd.name, entityKey: primary.key, summary: lastAudit?.summary ?? cmd.name, value: primary.value,
            baseVersion: st.syncedVersions[primary.key] ?? 0, createdAt: new Date().toISOString(), deviceId: st.deviceId, status: 'pending', attempts: 0,
            command: cmd, ids: res.ids, keys: fx.sync.map((k) => ({ key: k.key, baseVersion: st.syncedVersions[k.key] ?? 0 })), offline,
          };
          const prevIdx = COALESCE.has(cmd.name) ? queue.findIndex((e) => e.status === 'pending' && e.entityKey === ev.entityKey && e.command?.name === cmd.name) : -1;
          queue = prevIdx >= 0 ? queue.map((e, i) => (i === prevIdx ? { ...ev, id: e.id, baseVersion: e.baseVersion, keys: e.keys } : e)) : [...queue, ev];
        }
        set((s) => ({
          ...res.world,
          events: [...[...fx.events].reverse().map(({ communityId: _c, ...e }: EventDraft) => event(e)), ...s.events],
          audit: [...[...fx.audit].reverse().map((a) => toLog(a)), ...s.audit].slice(0, 800),
          syncQueue: queue,
        }));
        if (SERVER_MODE && primary && !offline && get().autoSync) scheduleSync();
        return res;
      };
      const result = (r: EngineResult): ActionResult => (r.ok ? { ok: true } : { ok: false, error: r.denied ? 'Access denied.' : r.error });
      const voidRun = (cmd: Command) => { const r = run(cmd); if (!r.ok && !r.denied) toast.error('Action not completed', r.error); };

      let syncTimer: ReturnType<typeof setTimeout> | null = null;
      let tickInFlight = false;
      const scheduleSync = () => {
        if (syncTimer) clearTimeout(syncTimer);
        syncTimer = setTimeout(() => { syncTimer = null; void get().runSync(); }, 120);
      };

      /** Re-apply this device's not-yet-acknowledged commands on top of a fresh server world. */
      const rebase = (world: World, queue: SyncEvent[]): World => {
        let w = world;
        for (const e of queue) {
          if (!e.command || !OPEN_STATUSES.includes(e.status)) continue;
          const r = applyCommand(w, e.command as Command, { ...ctxBase(), now: e.createdAt, offline: !!e.offline, presetIds: e.ids });
          if (r.ok) w = r.world;
        }
        return w;
      };

      return {
        ...seedState(),
        preferences: { ...DEFAULT_PREFERENCES },
        session: null,
        deviceId: `DEV-${uuid().slice(0, 8).toUpperCase()}`,
        simulatedOffline: false,
        crisisMode: false,
        autoSync: true,
        browserOnline: INITIAL_ONLINE,
        syncing: false,
        hydrated: false,
        backendMode: null,
        pullError: null,
        serverLoadedAt: null,

        authorize: (perm, target) => {
          const st = get();
          return authorizeIn(st, { operatorId: st.session?.operatorId ?? null, roleId: st.session?.roleId ?? null }, perm, target);
        },

        login: (operatorId, opts) => {
          if (SERVER_MODE) return { ok: false, error: 'Use single sign-on to access the live AEGIS server.' };
          const op = get().operators.find((o) => o.id === operatorId);
          if (!op) return { ok: false, error: 'Unknown demo account.' };
          if (op.status === 'suspended') return { ok: false, error: 'This account is suspended. An administrator can reactivate it in Operators & Access.' };
          if (op.roleId === 'coordinator' && !op.zones.length) return { ok: false, error: 'No operational zones are assigned to this coordinator yet.' };
          const now = new Date().toISOString();
          const from = get().session;
          set((s) => ({
            session: {
              operatorId: op.id, roleId: op.roleId, name: op.name, email: op.email, role: ROLES[op.roleId].title,
              initials: op.name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase(), signedInAt: now,
            },
            operators: s.operators.map((o) => (o.id === op.id ? { ...o, lastSignInAt: now } : o)),
          }));
          if (opts?.switched && from) record('Account switched', 'access', op.id, `${from.name} (${ROLES[from.roleId].label}) → ${op.name} (${ROLES[op.roleId].label}${op.zones.length ? `, ${op.zones.join(', ')}` : ''}) — password verified (browser demo mode)`);
          else record('Signed in', 'access', op.id, `${op.name} signed in as ${ROLES[op.roleId].label}${op.zones.length ? ` (${op.zones.join(', ')})` : ''} — simulated authentication`);
          return { ok: true };
        },

        startServerSession: async (me) => {
          const op = me.operator;
          const prev = get().session;
          const switched = prev && prev.operatorId !== op.id;
          set((s) => ({
            session: {
              operatorId: op.id, roleId: op.roleId, name: op.name, email: op.email, role: ROLES[op.roleId].title,
              initials: op.name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase(), signedInAt: new Date().toISOString(),
            },
            // A different operator on this device: never replay someone else's queued commands under the new identity.
            backendMode: me.mode,
            ...(switched ? { syncQueue: s.syncQueue.filter((e) => !OPEN_STATUSES.includes(e.status)), syncCursor: null, syncScope: null, audit: [] } : {}),
          }));
          await get().pullNow(true);
        },

        logout: () => {
          record('Signed out', 'access', get().session?.operatorId ?? 'session', `${actor()} signed out`);
          set({ session: null });
          if (SERVER_MODE) void signOutRedirect();
        },
        updateSession: (p) => {
          if (!p.name || !get().session) return;
          const r = run({ name: 'profile.update', input: { name: p.name } });
          if (!r.ok) return;
          set((s) => (s.session ? { session: { ...s.session, name: p.name!, initials: p.name!.split(' ').map((x) => x[0]).slice(0, 2).join('').toUpperCase() } } : {}));
        },

        updateOperator: (id, patch) => result(run({ name: 'operator.update', input: { id, patch } })),
        createOperator: (input) => {
          const r = run<Operator>({ name: 'operator.create', input });
          return r.ok ? { ok: true, operator: r.data } : { ok: false, error: r.denied ? 'Access denied.' : r.error };
        },
        setAvailability: (availability) => result(run({ name: 'profile.update', input: { availability } })),
        confirmDelivery: (id, receivedQuantity, note) => result(run({ name: 'delivery.updateStatus', input: { id, status: 'completed', receivedQuantity, note } })),
        verifyDelivery: (id, note) => result(run({ name: 'delivery.verify', input: { id, note } })),
        requestAllocation: (r) => result(run({ name: 'allocation.request', input: r })),
        reviewAllocationRequest: (id, decision, note, opts = {}) => result(run({ name: 'allocation.review', input: { id, decision, note, opts } })),
        withdrawAllocationRequest: (id) => result(run({ name: 'allocation.withdraw', input: { id } })),
        confirmAllocation: (a) => {
          const r = run<Allocation>({ name: 'allocation.confirm', input: a });
          return r.ok ? { ok: true, allocation: r.data! } : { ok: false, error: r.denied ? 'Access denied.' : r.error };
        },
        cancelAllocation: (id) => result(run({ name: 'allocation.cancel', input: { id } })),

        updateDeliveryStatus: (id, status, note) => {
          const d = get().deliveries.find((x) => x.id === id);
          if (!d || d.status === status) return;
          voidRun({ name: 'delivery.updateStatus', input: { id, status, note } });
        },
        assignVehicle: (deliveryId, vehicleId) => voidRun({ name: 'delivery.assignVehicle', input: { deliveryId, vehicleId } }),

        tickDeliveries: (step, blockedIds = []) => {
          if (offlineNow() || get().authorize('simulation.run')) return;
          // Server mode: the API advances deliveries authoritatively (blocked routes computed server-side); clients pull the result.
          if (SERVER_MODE) {
            if (tickInFlight) return;
            tickInFlight = true;
            void apiFetch('/sim/tick', { method: 'POST', body: JSON.stringify({ step }) }).then(() => get().pullNow()).catch(() => undefined).finally(() => { tickInFlight = false; });
            return;
          }
          set((s) => tickDeliveriesWorld(pickWorld(s), step, new Date().toISOString(), blockedIds));
        },

        setDeliveryRoute: (deliveryId, routeId, routeName, etaHours) => {
          if (!get().deliveries.some((x) => x.id === deliveryId)) return;
          voidRun({ name: 'delivery.setRoute', input: { deliveryId, routeId, routeName, etaHours } });
        },
        refuelVehicle: (vehicleId) => voidRun({ name: 'vehicle.refuel', input: { vehicleId } }),
        setVehicleMaintenance: (vehicleId, on) => result(run({ name: 'vehicle.setMaintenance', input: { vehicleId, on } })),
        setRoadOverride: (roadId, roadName, status, note) => voidRun({ name: 'road.override', input: { roadId, roadName, status, note } }),

        decideRecommendation: (rec, decision, reason, opts = {}) => result(run({ name: 'recommendation.decide', input: { rec, decision, reason, opts } })),
        acknowledgeAlert: (id, title) => voidRun({ name: 'alert.acknowledge', input: { id, title } }),
        resolveAlert: (id, title) => voidRun({ name: 'alert.resolve', input: { id, title } }),
        noteAlerts: (ids) => {
          // Per-device "first seen" bookkeeping for alert ageing; not shared.
          const cur = get().alertStates;
          const missing = ids.filter((id) => !cur[id]?.firstSeen);
          if (!missing.length) return;
          const now = new Date().toISOString();
          set((s) => {
            const next = { ...s.alertStates };
            missing.forEach((id) => (next[id] = { ...(next[id] ?? { status: undefined as never, at: now, by: 'system' }), firstSeen: now }));
            return { alertStates: next };
          });
        },

        setBrowserOnline: (on) => {
          if (get().browserOnline === on) return;
          set({ browserOnline: on });
          get().pushEvent({ kind: 'system', title: on ? 'Network connection restored' : 'Network connection lost', detail: on ? 'Queued changes will sync automatically.' : 'Working offline from the local cache. Changes are queued.', tone: on ? 'success' : 'warning' });
          if (on && get().autoSync) void get().runSync();
        },

        setSimulatedOffline: async (on, crisis = false) => {
          const st = get();
          if (on && crisis) {
            const err = get().authorize('sync.manage');
            if (err) { toast.error('Access denied', err); return; }
            await seedHqEdits([
              { key: 'report:FR-1041', value: { status: 'needs_evidence', note: 'HQ: request a tank gauge reading before verifying' }, currentVersion: st.syncedVersions['report:FR-1041'] ?? 0 },
              { key: 'inventory:c-tingkhong:water', value: 900, currentVersion: st.syncedVersions['inventory:c-tingkhong:water'] ?? 0 },
            ]);
          }
          set({ simulatedOffline: on, crisisMode: on && crisis });
          record(on ? (crisis ? 'Offline crisis drill started' : 'Offline mode enabled') : 'Back online', 'sync', st.deviceId, on ? (crisis ? `Connectivity cut; HQ edits FR-1041 and Tingkhong water stock meanwhile${SERVER_MODE ? '' : ' (simulated)'}` : 'Working from the local cache') : 'Connectivity restored');
          get().pushEvent({ kind: 'system', title: on ? (crisis ? 'Offline crisis drill started' : 'Offline mode (simulated)') : 'Back online', detail: on ? 'All modules now run on cached data; changes are queued with timestamps.' : 'Syncing queued changes with HQ.', tone: on ? 'warning' : 'success', link: '/dashboard/sync' });
          if (!on && get().autoSync) void get().runSync();
        },

        setAutoSync: (on) => set({ autoSync: on }),

        runSync: async () => {
          const st = get();
          if (st.syncing || !isOnline(st)) return { synced: 0, conflicts: 0, failed: 0 };
          const ids = st.syncQueue.filter((e) => e.status === 'pending' || e.status === 'failed').map((e) => e.id);
          if (!ids.length) {
            set({ lastSyncAt: new Date().toISOString() });
            if (SERVER_MODE && st.session) await get().pullNow();
            return { synced: 0, conflicts: 0, failed: 0 };
          }
          set((s) => ({ syncing: true, syncQueue: s.syncQueue.map((e) => (ids.includes(e.id) ? { ...e, status: 'syncing' } : e)) }));
          // Server mode: upload evidence files first, then point the queued reports at the stored objects.
          const uploaded: string[] = [];
          if (SERVER_MODE && get().syncQueue.some((e) => ids.includes(e.id) && e.command?.name === 'report.submit')) {
            const stored = await flushEvidence();
            set((s) => ({
              syncQueue: s.syncQueue.map((e) => {
                if (!ids.includes(e.id) || e.command?.name !== 'report.submit') return e;
                const input = e.command.input as { evidence: { id: string; storageId?: string }[] };
                const evidence = input.evidence.map((x) => (stored[x.id] ? (uploaded.push(x.id), { ...x, storageId: stored[x.id] }) : x));
                return { ...e, command: { ...e.command, input: { ...input, evidence } } };
              }),
            }));
          }
          let synced = 0, conflicts = 0, failed = 0;
          const syncedKeys: string[] = [];
          for (const id of ids) {
            if (!isOnline(get())) break;
            const e = get().syncQueue.find((x) => x.id === id);
            if (!e) continue;
            const res = await pushToServer(e, get().deviceId);
            set((s) => ({
              syncQueue: s.syncQueue.map((x) => x.id !== id ? x
                : res.ok ? { ...x, status: 'synced', attempts: x.attempts + 1 }
                : 'conflict' in res ? { ...x, status: 'conflict', attempts: x.attempts + 1, remote: res.conflict }
                : { ...x, status: 'failed', attempts: x.attempts + 1, error: res.error }),
              syncedVersions: res.ok ? { ...s.syncedVersions, ...(res.versions ?? {}), [e.entityKey]: res.version } : s.syncedVersions,
            }));
            if (res.ok) { synced++; syncedKeys.push(...(e.keys?.map((k) => k.key) ?? [e.entityKey])); } else if ('conflict' in res) conflicts++; else failed++;
          }
          const now = new Date().toISOString();
          set((s) => ({
            syncing: false,
            lastSyncAt: now,
            crisisMode: false,
            syncQueue: s.syncQueue.map((e): SyncEvent => (e.status === 'syncing' ? { ...e, status: 'pending' } : e)).filter((e, i, arr) => e.status !== 'synced' || arr.length - i <= 250),
            allocations: s.allocations.map((a) => (a.provisional && syncedKeys.includes(`allocation:${a.id}`) ? { ...a, provisional: false } : a)),
            decisions: s.decisions.map((d) => (d.provisional && syncedKeys.includes(`recommendation:${d.id}`) ? { ...d, provisional: false } : d)),
            vehicleState: SERVER_MODE ? s.vehicleState : Object.fromEntries(Object.entries(s.vehicleState).map(([k, v]) => [k, { ...v, lastPingAt: now }])),
          }));
          if (uploaded.length) void pruneUploaded(uploaded.filter((evId) => get().syncQueue.some((e) => e.status === 'synced' && (e.command?.input as { evidence?: { id: string }[] } | undefined)?.evidence?.some((x) => x.id === evId))));
          if (synced || conflicts || failed) {
            record('Sync completed', 'sync', get().deviceId, `${synced} synced, ${conflicts} conflict(s), ${failed} failed`);
            if (conflicts) get().pushEvent({ kind: 'alert', title: `${conflicts} sync conflict${conflicts > 1 ? 's' : ''} need review`, detail: 'HQ changed the same records while you were offline.', link: '/dashboard/sync', tone: 'critical' });
          }
          if (SERVER_MODE && get().session) await get().pullNow();
          // Anything queued while this sync was running goes out now.
          if (get().syncQueue.some((e) => e.status === 'pending') && isOnline(get()) && get().autoSync) scheduleSync();
          return { synced, conflicts, failed };
        },

        pullNow: async (full = false) => {
          if (!SERVER_MODE || !get().session || !isOnline(get())) return;
          try {
            const st = get();
            const res = await pullFromServer(full ? null : st.syncCursor, full ? null : st.syncScope);
            set((s) => {
              const base = pickWorld(s);
              const server = res.full ? rowsToWorld(res.changes.filter((c) => !c.deleted).map((c) => ({ collection: c.collection, id: c.id, data: c.data })), base) : applyChanges(base, res.changes);
              // Keep this device's first-seen markers for alert ageing.
              const alertStates = { ...server.alertStates };
              Object.entries(s.alertStates).forEach(([k, v]) => { if (v.firstSeen) alertStates[k] = { ...(alertStates[k] ?? v), firstSeen: v.firstSeen }; });
              const world = rebase({ ...server, alertStates }, s.syncQueue);
              const me = world.operators.find((o) => o.id === s.session?.operatorId);
              return {
                ...world,
                syncCursor: res.cursor,
                syncScope: res.scope,
                syncedVersions: res.versions ? { ...s.syncedVersions, ...res.versions } : s.syncedVersions,
                lastSyncAt: new Date().toISOString(),
                pullError: null,
                serverLoadedAt: new Date().toISOString(),
                // Role, zones or suspension changed by an administrator take effect immediately.
                session: s.session && me ? { ...s.session, roleId: me.roleId, role: ROLES[me.roleId].title, name: me.name } : s.session,
              };
            });
            const me = get().operators.find((o) => o.id === get().session?.operatorId);
            if (me?.status === 'suspended') { toast.error('Access suspended', 'An administrator suspended your account.'); get().logout(); }
          } catch (err) {
            // Surface the failure instead of silently showing whatever is in the local store.
            set({ pullError: err instanceof Error ? err.message : 'Could not load data from the AEGIS server' });
          }
        },

        ingestServerEvent: (ev) => {
          if (ev.type === 'activity' && ev.event && ev.actorId !== get().session?.operatorId) {
            const e = ev.event;
            get().pushEvent({ kind: (e.kind as ActivityEvent['kind']) ?? 'system', title: e.title, detail: e.detail, link: e.link, tone: e.tone as ActivityEvent['tone'] });
          }
          if (ev.type === 'operator.changed' || ev.type === 'world.reset') { void get().pullNow(true); return; }
          if (!get().syncing) void get().pullNow();
        },

        resolveConflict: async (eventId, choice) => {
          const e = get().syncQueue.find((x) => x.id === eventId);
          if (!e || e.status !== 'conflict' || !e.remote) return;
          const err = get().authorize('sync.manage');
          if (err) { toast.error('Access denied', err); record('Access denied', 'access', 'sync.manage', `Resolve sync conflict: ${err}`); return; }
          let version = e.remote.version;
          if (choice === 'local') {
            try { version = await overwriteRemote(e, get().deviceId); }
            catch (x) { toast.error('Could not keep your change', x instanceof Error ? x.message : 'Server rejected the change'); return; }
          } else if (!SERVER_MODE) {
            const [kind, a, b] = e.entityKey.split(':');
            const rv = e.remote.value as { status?: ReportStatus; note?: string } | number;
            if (kind === 'report' && typeof rv === 'object' && rv?.status) {
              const now = new Date().toISOString();
              set((s) => ({ reports: s.reports.map((r) => (r.id === a ? { ...r, status: rv.status!, history: [...r.history, { status: rv.status!, at: now, by: e.remote!.by, note: rv.note ?? 'Accepted HQ version' }] } : r)) }));
            } else if (kind === 'inventory' && typeof rv === 'number') {
              set((s) => ({ communities: s.communities.map((c) => (c.id === a ? { ...c, inventory: { ...c.inventory, [b]: rv } } : c)) }));
            }
          }
          set((s) => ({
            syncQueue: s.syncQueue.map((x) => (x.entityKey === e.entityKey && x.status === 'conflict' ? { ...x, status: 'synced', error: choice === 'local' ? 'Resolved: kept local' : 'Resolved: accepted HQ' } : x)),
            syncedVersions: { ...s.syncedVersions, [e.entityKey]: version },
          }));
          record('Sync conflict resolved', 'sync', e.entityKey, `${e.summary} — ${choice === 'local' ? 'kept local change' : `accepted ${e.remote.by}`}`);
          // Server mode: HQ's version arrives with the pull; the dropped local command is no longer rebased.
          if (SERVER_MODE) await get().pullNow();
        },

        discardSyncEvent: (eventId) => {
          const err = get().authorize('sync.manage');
          if (err) { toast.error('Access denied', err); return; }
          const e = get().syncQueue.find((x) => x.id === eventId);
          set((s) => ({ syncQueue: s.syncQueue.filter((x) => x.id !== eventId) }));
          if (e) record('Sync event discarded', 'sync', e.entityKey, e.summary);
          if (SERVER_MODE) void get().pullNow();
        },

        verifyReport: (id, status, note) => {
          if (!get().reports.some((x) => x.id === id)) return;
          voidRun({ name: 'report.verify', input: { id, status, note } });
        },
        submitReport: (r) => {
          const res = run<FieldReport>({ name: 'report.submit', input: r });
          if (!res.ok && !res.denied) toast.error('Report not submitted', res.error);
          return res.ok ? res.data! : null;
        },

        updateCommunity: (id, patch) => voidRun({ name: 'community.update', input: { id, patch } }),
        setInventory: (communityId, resource, qty) => voidRun({ name: 'inventory.set', input: { communityId, resource, qty } }),
        advanceDays: (days) => voidRun({ name: 'sim.advanceDays', input: { days } }),
        receiveCentralIncoming: (key) => voidRun({ name: 'central.receiveIncoming', input: { key } }),
        adjustInventory: (input) => result(run({ name: 'inventory.adjust', input })),
        setStockThreshold: (depotId, resource, minThreshold, reason) => result(run({ name: 'inventory.threshold', input: { depotId, resource, minThreshold, reason } })),

        setCoefficient: (group, resource, value) => voidRun({ name: 'settings.coefficient', input: { group, resource, value } }),
        resetCoefficients: () => voidRun({ name: 'settings.resetCoefficients', input: {} }),
        setThresholds: (t) => voidRun({ name: 'settings.thresholds', input: t }),
        setPreferences: (p) => set((s) => ({ preferences: { ...s.preferences, ...p } })),
        updateCategory: (key, patch) => voidRun({ name: 'category.update', input: { key, patch } }),

        pushEvent: (e) => set((s) => ({ events: [event(e), ...s.events] })),
        markEventRead: (id) => set((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, read: true } : e)) })),
        markAllRead: () => set((s) => ({ events: s.events.map((e) => ({ ...e, read: true })) })),
        clearEvents: () => set({ events: [] }),

        resetDemo: () => {
          const err = get().authorize('demo.reset');
          if (err) { toast.error('Access denied', err); record('Access denied', 'access', 'demo.reset', err); return; }
          if (SERVER_MODE) {
            void apiFetch('/sim/reset', { method: 'POST', body: '{}' })
              .then(() => { set({ syncQueue: [], syncedVersions: {}, syncCursor: null, syncScope: null }); return get().pullNow(true); })
              .catch((x) => toast.error('Reset failed', x instanceof Error ? x.message : 'Server error'));
            return;
          }
          void clearRemote();
          set((s) => ({ ...seedState(), session: s.session, preferences: { ...DEFAULT_PREFERENCES }, simulatedOffline: false, crisisMode: false, syncing: false }));
        },
      };
    },
    {
      name: SERVER_MODE ? 'aegis-server-state' : 'aegis-demo-state',
      version: 7,
      storage: createJSONStorage(() => dexieStorage),
      partialize: (s) => {
        const { browserOnline: _b, syncing: _s, hydrated: _h, pullError: _p, ...rest } = s;
        void _b; void _s; void _h; void _p;
        return rest;
      },
      migrate: (persisted, version) => {
        const p = persisted as Partial<AppState>;
        if (version < 2) {
          // v1 → v2: add comms status, new seed reports and report payloads; new slices default from initial state.
          const seedC = new Map(createCommunities().map((c) => [c.id, c]));
          const seedR = createReports();
          const byId = new Map(seedR.map((r) => [r.id, r]));
          p.communities = (p.communities ?? []).map((c) => ({ ...c, comms: c.comms ?? seedC.get(c.id)?.comms ?? { status: 'online', lastContactAt: new Date().toISOString() } }));
          const existing = new Set((p.reports ?? []).map((r) => r.id));
          p.reports = [
            ...seedR.filter((r) => !existing.has(r.id)),
            ...(p.reports ?? []).map((r) => ({ ...r, payload: r.payload ?? byId.get(r.id)?.payload, applied: r.applied ?? r.status === 'verified' })),
          ];
        }
        if (version < 3) {
          // v2 → v3: role-based portals. Map legacy free-text roles to role ids and seed operators.
          p.operators = clone(DEMO_OPERATORS);
          p.allocationRequests = [];
          if (p.session && !(p.session as Partial<Session>).roleId) {
            const roleId: RoleId = roleFromTitle(p.session.role);
            const op = DEMO_OPERATORS.find((o) => o.email === p.session!.email) ?? DEMO_OPERATORS.find((o) => o.roleId === roleId)!;
            p.session = { ...p.session, operatorId: op.id, roleId: op.roleId, role: ROLES[op.roleId].title };
          }
        }
        if (version < 4) {
          // v3 → v4: shared operations engine + server sync. Legacy queued events have no command; they stay
          // replayable in demo mode (simulated endpoint) and get a pull cursor slot for server mode.
          p.syncCursor = null;
          p.syncScope = null;
          p.observedWeather = {};
          p.observedGauges = {};
        }
        if (version < 5) {
          // v4 → v5: the operating area moved from fictional regions to four Assam districts. The cached world refers
          // to retired communities, regions and accounts, so it is replaced by the new seed (server mode re-pulls).
          const fresh = seedState();
          const keep = p.session && fresh.operators.some((o) => o.id === p.session!.operatorId) ? p.session : null;
          Object.assign(p, fresh, { session: keep });
        }
        if (version < 6) {
          // v5 → v6: inventory history (ledger) collection.
          p.inventoryLedger = p.inventoryLedger ?? [];
        }
        if (version < 7) {
          // v6 → v7: stock is held per district depot. Seed the depot rows and make the network totals match them;
          // server mode re-pulls everything from the API.
          const fresh = createSeedData();
          p.depotStock = fresh.depotStock;
          p.centralStock = fresh.centralStock;
          p.syncCursor = null;
          p.syncScope = null;
        }
        return p as AppState;
      },
      onRehydrateStorage: () => () => {
        useAppStore.setState((s) => ({ hydrated: true, syncQueue: s.syncQueue.map((e): SyncEvent => (e.status === 'syncing' ? { ...e, status: 'pending' } : e)) }));
      },
    },
  ),
);
