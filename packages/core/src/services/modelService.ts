import type {
  AlertStateRecord, CentralStock, DepotStock, Coefficients, Community, CommunityAssessment, Delivery, FieldReport, ResourceCategory, ResourceKey,
  Thresholds, VehicleState, ObservedWeather, ObservedGauge,
} from '../types/index';
import { DEPOTS, VEHICLES } from '../data/depots';
import { buildEnvironment, type RoadOverride } from './environmentService';
import { assessCommunity } from './predictionService';
import { buildRecommendations } from './allocationService';
import { buildTelemetry } from './telemetryService';
import { buildAlerts } from './alertService';

/**
 * Single pipeline that connects every module:
 * field reports → environment (weather, rivers, roads) → routes/lead times → forecasts → recommendations
 * → fleet ETAs → alerts. Pages read from this so a change anywhere flows everywhere.
 */
export interface ModelState {
  communities: Community[];
  deliveries: Delivery[];
  reports: FieldReport[];
  allocations: { communityId: string; status: string }[];
  coefficients: Coefficients;
  categories: ResourceCategory[];
  thresholds: Thresholds;
  centralStock: CentralStock[];
  /** Per-district depot stock; when present, recommendations are limited by the serving depot. */
  depotStock?: DepotStock[];
  roadOverrides: Record<string, RoadOverride>;
  simulatedDays: number;
  vehicleState: Record<string, VehicleState>;
  alertStates: Record<string, AlertStateRecord>;
  offline: boolean;
  lastSyncAt: string | null;
  observedWeather?: Record<string, ObservedWeather>;
  observedGauges?: Record<string, ObservedGauge>;
  /**
   * true (browser demo mode): missing weather/river feeds are filled with deterministic simulated series.
   * false (server mode): nothing is synthesised — missing sources are UNAVAILABLE and the model runs without them.
   */
  simulation?: boolean;
}

export function runCore(s: Omit<ModelState, 'vehicleState' | 'alertStates'>) {
  const env = buildEnvironment({ communities: s.communities, reports: s.reports, roadOverrides: s.roadOverrides, simulatedDays: s.simulatedDays, offline: s.offline, lastSyncAt: s.lastSyncAt, observedWeather: s.observedWeather, observedGauges: s.observedGauges, simulation: s.simulation });
  const inputs = { communities: s.communities, deliveries: s.deliveries, reports: s.reports, coefficients: s.coefficients, categories: s.categories, thresholds: s.thresholds, env, vehicles: VEHICLES };
  const pendingByCommunity = new Map<string, number>();
  s.allocations.forEach((a) => {
    if (a.status === 'scheduled' || a.status === 'dispatched') pendingByCommunity.set(a.communityId, (pendingByCommunity.get(a.communityId) ?? 0) + 1);
  });
  const assessments: CommunityAssessment[] = s.communities.map((c) => assessCommunity(c, inputs, pendingByCommunity.get(c.id) ?? 0));
  const byId = new Map(assessments.map((a) => [a.community.id, a]));
  const recommendations = buildRecommendations(assessments, s.centralStock, s.categories, s.thresholds, s.depotStock);
  const networkDemand = {} as Record<ResourceKey, number>;
  s.categories.forEach((c) => (networkDemand[c.key] = assessments.reduce((sum, a) => sum + a.dailyDemand[c.key], 0)));
  const forecasts = assessments.flatMap((a) => Object.values(a.forecasts));
  return { env, assessments, byId, recommendations, networkDemand, forecasts, inputs };
}

export function runOps(s: ModelState, core: ReturnType<typeof runCore>) {
  const telemetry = buildTelemetry({
    vehicles: VEHICLES, vehicleState: s.vehicleState, deliveries: s.deliveries, depots: DEPOTS, communities: s.communities,
    roadsByCommunity: core.env.roadsByCommunity, weather: core.env.weather, offline: s.offline, simulation: s.simulation,
  });
  const alerts = buildAlerts({
    assessments: core.assessments, env: core.env, deliveries: s.deliveries, reports: s.reports, communities: s.communities,
    telemetry, categories: s.categories, alertStates: s.alertStates, offline: s.offline, simulation: s.simulation,
  });
  return { telemetry, alerts };
}

export function runModel(s: ModelState) {
  const core = runCore(s);
  return { ...core, ...runOps(s, core) };
}
