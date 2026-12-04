/* =====================================================================
   AEGIS DOMAIN MODELS
   These interfaces are the contract between UI, services and (future) API.
   ===================================================================== */

export type ResourceKey =
  | 'food'
  | 'water'
  | 'medicine'
  | 'medical'
  | 'hygiene'
  | 'fuel'
  | 'emergency'
  | 'nutrition';

export interface ResourceCategory {
  key: ResourceKey;
  name: string;
  shortName: string;
  unit: string;
  /** 1 (low) – 5 (life-critical). Demo assumption, editable in Settings. */
  criticality: number;
  enabled: boolean;
}

/** Age groups are mutually exclusive and must sum to population. */
export interface AgeGroups {
  children: number;
  adults: number;
  elderly: number;
}

/** Need groups overlap with age groups (a person may be elderly AND on medication). */
export interface NeedGroups {
  pregnant: number;
  chronic: number;
  medication: number;
  disability: number;
  specialDiet: number;
}

export type DemographicGroup = keyof AgeGroups | keyof NeedGroups;

export type AccessLevel = 'good' | 'moderate' | 'poor' | 'severe';
export type RiskLevel = 'critical' | 'warning' | 'stable';
/** Operational regions (Assam districts). Configured in data/regions.ts; extend both together. */
export type Region = 'Kamrup Metropolitan' | 'Dibrugarh' | 'Dhemaji' | 'Barpeta';

export interface Community {
  id: string;
  name: string;
  region: Region;
  coordinates: [number, number];
  population: number;
  households: number;
  ageGroups: AgeGroups;
  needGroups: NeedGroups;
  accessibility: AccessLevel;
  terrain: string;
  /** Primary serving depot */
  depotId: string;
  distanceKm: number;
  travelHours: number;
  /** Typical days between dispatch and arrival incl. handling. */
  leadTimeDays: number;
  /** Local stock on hand, in each category's unit */
  inventory: Record<ResourceKey, number>;
  notes: string;
  comms: { status: CommsStatus; lastContactAt: string };
}

export interface Depot {
  id: string;
  name: string;
  code: string;
  coordinates: [number, number];
  /** District the depot (and its home-based vehicles) belongs to. */
  region: Region;
}

/** How a stock level changed. Manual kinds come from the administrator's inventory editor; the others are recorded automatically. */
export type InventoryChangeKind =
  | 'increase' | 'decrease' | 'count' | 'incoming' | 'receive_incoming' | 'damaged' | 'expired' | 'lost' | 'threshold'
  | 'allocation' | 'allocation_cancelled' | 'delivery_received' | 'report_applied';

/** One entry of the inventory history (who changed which stock level, when, by how much and why). */
export interface InventoryLedgerEntry {
  id: string;
  at: string;
  by: string;
  byId: string | null;
  /** Central depot stock, or a community's local stock. */
  location: 'depot' | 'community';
  /** Community whose stock changed, or for depot allocations the receiving community (drives district scoping). Null for depot-wide changes. */
  communityId: string | null;
  resource: ResourceKey;
  kind: InventoryChangeKind;
  /** Which figure changed: available stock, incoming supply, the minimum threshold, or community stock on hand. */
  field: 'available' | 'incoming' | 'minThreshold' | 'onHand';
  before: number;
  after: number;
  reason: string;
  /** Related record (allocation, delivery or report id). */
  ref: string | null;
  /** District depot whose stock changed (depot entries); drives district scoping of the history. */
  depotId?: string | null;
}

/** Stock held at one district depot. `centralStock` is the network-wide total of these rows. */
export interface DepotStock {
  /** `${depotId}:${resource}` */
  key: string;
  depotId: string;
  /** District of the depot (row-level security scope). */
  region: Region;
  resource: ResourceKey;
  /** Unreserved stock that can be allocated or adjusted. Stock committed to active allocations is already deducted. */
  available: number;
  incoming: number;
  minThreshold: number;
}

export interface CentralStock {
  key: ResourceKey;
  available: number;
  incoming: number;
  minThreshold: number;
}

export type Priority = 'critical' | 'high' | 'medium' | 'low';

export type AllocationStatus = 'scheduled' | 'dispatched' | 'delivered' | 'cancelled';

export interface Allocation {
  id: string;
  communityId: string;
  resource: ResourceKey;
  quantity: number;
  priority: Priority;
  score: number;
  status: AllocationStatus;
  createdAt: string;
  createdBy: string;
  deliveryId: string;
  provisional?: boolean;
  /** Risk level of the need at the time of allocation (for impact analytics). */
  riskAtAllocation: RiskLevel;
  rationale: string;
}

export type DeliveryStatus = 'pending' | 'assigned' | 'in_transit' | 'delayed' | 'completed';

export interface Vehicle {
  id: string;
  callsign: string;
  type: 'Light truck' | 'Heavy truck' | '4x4 utility' | 'Cargo drone' | 'Helicopter';
  capacityNote: string;
  capacityKg: number;
  mode: RouteMode;
  speedFactor: number;
  homeDepotId: string;
}

export interface DeliveryEvent {
  status: DeliveryStatus;
  at: string;
  note: string;
}

export interface Delivery {
  id: string;
  allocationId: string;
  communityId: string;
  depotId: string;
  resource: ResourceKey;
  quantity: number;
  vehicleId: string | null;
  status: DeliveryStatus;
  priority: Priority;
  createdAt: string;
  completedAt: string | null;
  /** Simulated progress along route, 0–1 */
  progress: number;
  etaHours: number;
  notes: string;
  history: DeliveryEvent[];
  /** Selected road/air route (RoadSegment id). */
  routeId?: string;
  /** Field operator responsible for executing this delivery (the operator's task). */
  assignedOperatorId?: string | null;
  /** Operator's delivery confirmation (set when the operator marks the delivery completed). */
  confirmation?: { by: string; at: string; receivedQuantity: number; note: string } | null;
  /** Administrator verification of completion. */
  verification?: { by: string; at: string; note: string } | null;
}

export type ReportCategory =
  | 'food_shortage'
  | 'water_shortage'
  | 'medical_emergency'
  | 'infrastructure'
  | 'delivery_failure'
  | 'population_change'
  | 'accessibility'
  | 'inventory_update'
  | 'resource_requirement'
  | 'weather_observation'
  | 'flood'
  | 'stock_damage'
  | 'supply_receipt';

/** Structured, type-specific data captured by the field reporting form. */
export interface ReportPayload {
  inventory?: { resource: ResourceKey; quantity: number };
  /** Stock damage (negative) or supply receipt (positive) reported by a field operator; applied to local stock only when an administrator verifies the report. */
  stockAdjustment?: { resource: ResourceKey; delta: number; cause: 'damaged' | 'expired' | 'lost' | 'received' };
  populationDelta?: number;
  requirement?: { resource: ResourceKey; quantity: number };
  roadId?: string;
  roadStatus?: RoadStatus;
  bridgeDamaged?: boolean;
  gaugeId?: string;
  waterLevelRiseM?: number;
  weather?: { rainfallMm: number; tempC: number; windKph: number; visibilityKm: number };
}

export type ReportStatus = 'pending' | 'verified' | 'rejected' | 'needs_evidence';

export interface Evidence {
  id: string;
  kind: 'photo' | 'document' | 'gps' | 'audio';
  label: string;
  /** Optional small thumbnail (data URL) for operator-attached images. */
  thumbnail?: string;
  sizeKb?: number;
  /** Server mode: id of the uploaded object in evidence storage. */
  storageId?: string;
}

export interface VerificationEvent {
  status: ReportStatus;
  at: string;
  by: string;
  note: string;
}

export interface FieldReport {
  id: string;
  communityId: string;
  category: ReportCategory;
  title: string;
  description: string;
  resource: ResourceKey | null;
  source: string;
  submittedAt: string;
  /** Illustrative 0–100 confidence value. */
  confidence: number;
  priority: Priority;
  status: ReportStatus;
  evidence: Evidence[];
  history: VerificationEvent[];
  payload?: ReportPayload;
  /** Where the report was created: online, or captured offline and queued for sync. */
  origin?: 'online' | 'offline';
  /** Whether verification side-effects (inventory/population) have been applied. */
  applied?: boolean;
  /** Real position captured from the reporting device's GPS (absent = placed at the locality's OSM coordinates). */
  location?: ReportLocation;
}

/** A device GPS fix attached to a field report. Never synthesised: absent when the device gave no fix. */
export interface ReportLocation {
  lat: number;
  lng: number;
  /** Reported horizontal accuracy (m), if the device provided it. */
  accuracyM?: number;
  capturedAt: string;
  source: 'device_gps';
}

/* ---------- Environment, infrastructure, fleet ---------- */

/**
 * Data provenance.
 *   LIVE        fetched from a real external feed and fresh        STALE        a real feed, older than its freshness window
 *   DATABASE    stored in the AEGIS PostgreSQL database            MANUAL       entered or verified by an operator
 *   MODELLED    calculated by the AEGIS rule-based model from database/feed inputs (never live external data)
 *   SIMULATED   synthetic demo data (browser demo mode only)       UNAVAILABLE  source not configured or not reachable
 *   CACHED / PROVISIONAL  offline copies / offline calculations awaiting sync
 */
export type DataSource = 'LIVE' | 'SIMULATED' | 'CACHED' | 'MANUAL' | 'STALE' | 'PROVISIONAL' | 'DATABASE' | 'MODELLED' | 'UNAVAILABLE';
export type CommsStatus = 'online' | 'intermittent' | 'offline';
export type RoadStatus = 'open' | 'restricted' | 'closed';
export type RouteMode = 'road' | 'air';

export interface WeatherDay {
  day: number;
  rainfallMm: number;
  tempMaxC: number;
  tempMinC: number;
  windKph: number;
  visibilityKm: number;
  condition: 'clear' | 'cloudy' | 'rain' | 'heavy_rain' | 'snow' | 'storm' | 'fog';
}

/** Weather from an external feed (e.g. Open-Meteo), written by the server's ingestion job. day 0 = today. */
export interface ObservedWeather { source: DataSource; provider: string; fetchedAt: string; days: WeatherDay[] }
/** River gauge reading from an external hydrology feed. */
export interface ObservedGauge { source: DataSource; provider: string; fetchedAt: string; levelM: number }

export interface WeatherObservation {
  communityId: string;
  observedAt: string;
  rainfallMm: number;
  tempC: number;
  windKph: number;
  visibilityKm: number;
  condition: WeatherDay['condition'];
  source: DataSource;
  forecast: WeatherDay[];
  disruption: number; // 0–1 delivery disruption index (rule-based)
  disruptionReasons: string[];
}

export interface RiverGauge {
  id: string;
  name: string;
  river: string;
  coordinates: [number, number];
  region: Region;
  baseLevelM: number;
  warningM: number;
  dangerM: number;
  sensitivity: number; // metres per mm of 3-day rainfall
  communityIds: string[];
}

export interface HydrologicalRisk {
  gaugeId: string;
  levelM: number;
  history: { day: number; levelM: number }[];
  forecast: { day: number; levelM: number }[];
  peakM: number;
  peakDay: number;
  risk: RiskLevel;
  reportedFlooding: boolean;
  affectedCommunityIds: string[];
  affectedRoadIds: string[];
  source: DataSource;
}

export interface RoadSegment {
  id: string;
  communityId: string;
  name: string;
  mode: RouteMode;
  kind: 'primary' | 'alternate' | 'air';
  distanceKm: number;
  baseHours: number;
  baseStatus: RoadStatus;
  baseCondition: number; // 0–100
  gaugeId: string | null;
  bridge: { name: string; condition: 'good' | 'fair' | 'poor' } | null;
  bend: number;
  notes: string;
}

export interface RoadState extends RoadSegment {
  status: RoadStatus;
  condition: number;
  forecastStatus: RoadStatus;
  bridgeStatus: 'good' | 'fair' | 'poor' | 'closed' | null;
  reasons: string[];
  source: DataSource;
}

export interface InfrastructureReport {
  reportId: string;
  roadId: string | null;
  communityId: string;
  status: ReportStatus;
  summary: string;
  at: string;
}

export interface VehicleState {
  fuelPct: number;
  maintenance: boolean;
  odometerKm: number;
  lastPingAt: string;
  /** Last real GPS fix from the vehicle's tracker (POST /telemetry). Absent = no tracker; position is simulated. */
  gps?: { lat: number; lng: number; recordedAt: string; speedKph?: number };
}

export interface FleetTelemetry {
  vehicleId: string;
  position: [number, number];
  fuelPct: number;
  speedKph: number;
  status: 'available' | 'assigned' | 'en_route' | 'delayed' | 'maintenance' | 'low_fuel';
  deliveryId: string | null;
  etaHours: number | null;
  lastPingAt: string;
  source: DataSource;
  /** 'gps' = position from the vehicle's tracker (LIVE, or STALE when old); 'simulated' = interpolated demo position. */
  positionSource: 'gps' | 'simulated';
  /** Minutes since the last GPS fix (null without a tracker). */
  gpsAgeMin: number | null;
}

export interface RouteOption {
  road: RoadState;
  feasible: boolean;
  hours: number;
  score: number; // lower is better
  penalties: { label: string; value: number }[];
  infeasibleReason?: string;
  recommended: boolean;
}

export type AlertKind = 'shortage' | 'flood' | 'road_closure' | 'delivery_delay' | 'displacement' | 'connectivity' | 'weather';
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface EmergencyAlert {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  detail: string;
  communityIds: string[];
  recommendedAction: string;
  link: string;
  at: string;
  status: 'active' | 'acknowledged' | 'resolved';
  source: DataSource;
}

export interface AlertStateRecord { status: 'acknowledged' | 'resolved'; at: string; by: string; firstSeen?: string }

export interface RecommendationDecision {
  id: string;
  recommendationId: string;
  communityId: string;
  resource: ResourceKey;
  decision: 'approved' | 'rejected';
  quantity: number;
  score: number;
  reason: string;
  at: string;
  by: string;
  allocationId?: string;
  provisional: boolean;
}

export interface AuditLog {
  id: string;
  at: string;
  actor: string;
  action: string;
  entityType: 'allocation' | 'delivery' | 'report' | 'community' | 'road' | 'vehicle' | 'alert' | 'settings' | 'sync' | 'recommendation' | 'request' | 'operator' | 'access';
  entityId: string;
  summary: string;
  mode: 'online' | 'offline';
}

export type SyncStatus = 'pending' | 'syncing' | 'synced' | 'conflict' | 'failed';

export interface SyncEvent {
  id: string; // UUID
  type: string;
  entityKey: string; // e.g. report:FR-1041
  summary: string;
  value: unknown; // the local value written
  baseVersion: number;
  createdAt: string;
  deviceId: string;
  status: SyncStatus;
  attempts: number;
  error?: string;
  remote?: { value: unknown; by: string; at: string; version: number };
  /** The engine command to replay on the server (name + input). */
  command?: { name: string; input: unknown };
  /** Ids generated when the command first ran on this device (replayed so client and server agree). */
  ids?: string[];
  /** Every sync key the command touched, with the version this device last saw. */
  keys?: { key: string; baseVersion: number }[];
  /** Captured without connectivity. */
  offline?: boolean;
}

export type Coefficients = Record<DemographicGroup, Record<ResourceKey, number>>;

export interface Thresholds {
  criticalDays: number;
  warningDays: number;
  targetCoverageDays: number;
  forecastHorizon: number;
}

export interface Preferences {
  reduceMotion: boolean;
  compactTables: boolean;
  showMapLabels: boolean;
  animateRoutes: boolean;
  notifyCritical: boolean;
  notifyReports: boolean;
  notifyDeliveries: boolean;
  orgName: string;
  timezone: string;
}

export interface Session {
  operatorId: string;
  /** Role id drives permissions; `role` is its display title. */
  roleId: 'admin' | 'coordinator' | 'analyst';
  name: string;
  email: string;
  role: string;
  initials: string;
  signedInAt: string;
}

/** Coordinator → administrator request for supplies (shared record; approval creates a real allocation). */
export interface AllocationRequest {
  id: string;
  communityId: string;
  resource: ResourceKey;
  quantity: number;
  priority: Priority;
  reason: string;
  requestedBy: string;
  requestedById: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'declined';
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  allocationId?: string;
}

export type EventKind = 'allocation' | 'delivery' | 'verification' | 'alert' | 'system' | 'settings';

export interface ActivityEvent {
  id: string;
  kind: EventKind;
  title: string;
  detail: string;
  at: string;
  read: boolean;
  link?: string;
  tone?: 'brand' | 'success' | 'warning' | 'critical' | 'info';
}

/* ---------- Derived (computed) models ---------- */

export interface ResourceForecast {
  communityId: string;
  resource: ResourceKey;
  stock: number;
  incoming: number;
  dailyDemand: number;
  daysRemaining: number;
  shortageDate: string | null;
  riskScore: number;
  risk: RiskLevel;
  factors: RiskFactor[];
  /** Days until in-flight resupply arrives (Infinity if none or blocked). */
  incomingArrivalDays: number;
}

export interface RiskFactor {
  key: string;
  label: string;
  weight: number;
  value: number; // 0–1
  contribution: number; // weight * value * 100
  detail: string;
}

export interface CommunityAssessment {
  community: Community;
  effectiveLeadTime: number;
  bestRoute: RouteOption | null;
  isolated: boolean;
  environment: { flood: number; weather: number; road: number; value: number; reasons: string[] };
  demandModifiers: { resource: ResourceKey; factor: number; reason: string }[];
  vulnerability: number; // 0–100
  dailyDemand: Record<ResourceKey, number>;
  forecasts: Record<ResourceKey, ResourceForecast>;
  riskScore: number;
  baselineRiskScore: number;
  risk: RiskLevel;
  criticalResources: ResourceKey[];
  verifiedReports: number;
  pendingReports: number;
  pendingAllocations: number;
}

export interface Recommendation {
  id: string;
  communityId: string;
  resource: ResourceKey;
  required: number;
  available: number;
  recommended: number;
  score: number;
  priority: Priority;
  factors: RiskFactor[];
  reason: string;
  risk: RiskLevel;
}

/* ---------- Canonical model names (aliases onto the shared types above) ---------- */
export type RemotePost = Community;
export interface PopulationRecord { communityId: string; population: number; households: number; ageGroups: AgeGroups; needGroups: NeedGroups }
export type Resource = ResourceCategory;
export interface InventoryRecord { communityId: string | 'depot'; resource: ResourceKey; quantity: number; source: DataSource; updatedAt: string }
export type DeliveryRoute = RoadState;
export type ShortagePrediction = ResourceForecast;
export type AllocationRecommendation = Recommendation;
export type VerificationRecord = VerificationEvent & { reportId: string };
