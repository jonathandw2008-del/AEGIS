import type {
  AlertStateRecord, Allocation, AllocationRequest, CentralStock, Coefficients, Community, Delivery, FieldReport, RecommendationDecision,
  ResourceCategory, Thresholds, VehicleState, ObservedWeather, ObservedGauge,
} from '../types/index';
import type { Operator } from '../auth/roles';
import { DEMO_OPERATORS } from '../auth/roles';
import type { RoadOverride } from '../services/environmentService';
import { createSeedData } from '../data/seed';
import { DEFAULT_COEFFICIENTS, RESOURCE_CATEGORIES } from '../data/resources';
import { VEHICLES } from '../data/depots';
import { seedVehicleState } from '../services/telemetryService';

/**
 * The shared operational world: everything every portal reads and every command changes.
 * The browser keeps a copy (offline-first); the server persists the authoritative one.
 * Session, preferences, notifications and the sync queue are per-device and are NOT part of the world.
 */
export interface World {
  operators: Operator[];
  allocationRequests: AllocationRequest[];
  communities: Community[];
  centralStock: CentralStock[];
  allocations: Allocation[];
  deliveries: Delivery[];
  reports: FieldReport[];
  coefficients: Coefficients;
  categories: ResourceCategory[];
  thresholds: Thresholds;
  simulatedDays: number;
  /** Local id counter (ids are also namespaced per device when talking to a server). */
  seq: number;
  vehicleState: Record<string, VehicleState>;
  roadOverrides: Record<string, RoadOverride>;
  alertStates: Record<string, AlertStateRecord>;
  decisions: RecommendationDecision[];
  /** External feed readings (server ingestion; empty in demo mode). */
  observedWeather: Record<string, ObservedWeather>;
  observedGauges: Record<string, ObservedGauge>;
}

export const WORLD_KEYS = [
  'operators', 'allocationRequests', 'communities', 'centralStock', 'allocations', 'deliveries', 'reports', 'coefficients', 'categories',
  'thresholds', 'simulatedDays', 'seq', 'vehicleState', 'roadOverrides', 'alertStates', 'decisions', 'observedWeather', 'observedGauges',
] as const satisfies readonly (keyof World)[];

export const DEFAULT_THRESHOLDS: Thresholds = { criticalDays: 3, warningDays: 10, targetCoverageDays: 21, forecastHorizon: 30 };

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export function pickWorld<T extends World>(s: T): World {
  return Object.fromEntries(WORLD_KEYS.map((k) => [k, s[k]])) as unknown as World;
}

/** Fresh demo world (also used to seed the database). */
export function seedWorld(): World & { events: ReturnType<typeof createSeedData>['events'] } {
  const s = createSeedData();
  return {
    ...s,
    operators: clone(DEMO_OPERATORS),
    allocationRequests: [],
    coefficients: clone(DEFAULT_COEFFICIENTS),
    categories: clone(RESOURCE_CATEGORIES),
    thresholds: { ...DEFAULT_THRESHOLDS },
    simulatedDays: 0,
    seq: 1,
    vehicleState: seedVehicleState(VEHICLES),
    roadOverrides: {},
    alertStates: {},
    decisions: [],
    observedWeather: {},
    observedGauges: {},
  };
}

/** World with no entities (base for rebuilding from database rows). */
export function emptyWorld(): World {
  return {
    operators: [], allocationRequests: [], communities: [], centralStock: [], allocations: [], deliveries: [], reports: [],
    coefficients: clone(DEFAULT_COEFFICIENTS), categories: clone(RESOURCE_CATEGORIES), thresholds: { ...DEFAULT_THRESHOLDS },
    simulatedDays: 0, seq: 1, vehicleState: {}, roadOverrides: {}, alertStates: {}, decisions: [], observedWeather: {}, observedGauges: {},
  };
}
