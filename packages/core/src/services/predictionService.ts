import type {
  AccessLevel, CentralStock, Coefficients, Community, CommunityAssessment, Delivery, FieldReport, ResourceCategory,
  ResourceForecast, ResourceKey, RiskFactor, RiskLevel, Thresholds, Vehicle,
} from '../types/index';
import { computeDailyDemand, vulnerabilityIndex } from './populationService';
import type { Environment } from './environmentService';
import { bestRoute, deliveryEta, deliveryRoad } from './routeService';
import { DAY_MS } from '../utils/dates';

/**
 * TRANSPARENT RULE-BASED FORECAST (not a trained ML model).
 *   Days remaining   = (stock + reachable incoming) / daily demand (demand adjusted for weather/flood)
 *   Effective lead   = best feasible route hours (weather, floods, closures applied) + handling time
 *   Risk score       = Σ weight × factor, factors normalised to 0–1, gated by stock urgency
 */
export const RISK_WEIGHTS = {
  stock: 0.33,
  vulnerability: 0.18,
  criticality: 0.12,
  access: 0.12,
  reports: 0.12,
  environment: 0.13,
} as const;

export const ACCESS_FACTOR: Record<AccessLevel, number> = { good: 0.1, moderate: 0.4, poor: 0.7, severe: 1 };
export const ACTIVE_DELIVERY: Delivery['status'][] = ['pending', 'assigned', 'in_transit', 'delayed'];

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export function riskLevel(score: number): RiskLevel {
  if (score >= 68) return 'critical';
  if (score >= 45) return 'warning';
  return 'stable';
}

export interface ModelInputs {
  communities: Community[];
  deliveries: Delivery[];
  reports: FieldReport[];
  coefficients: Coefficients;
  categories: ResourceCategory[];
  thresholds: Thresholds;
  env: Environment;
  vehicles: Vehicle[];
}

export function incomingFor(deliveries: Delivery[], communityId: string, resource: ResourceKey) {
  return deliveries
    .filter((d) => d.communityId === communityId && d.resource === resource && ACTIVE_DELIVERY.includes(d.status))
    .reduce((s, d) => s + d.quantity, 0);
}

/** Verified reports influence risk; pending/rejected reports never do. */
export function reportFactor(reports: FieldReport[], communityId: string, resource: ResourceKey): { value: number; detail: string } {
  const verified = reports.filter((r) => r.communityId === communityId && r.status === 'verified');
  const direct = verified.filter((r) => r.resource === resource || r.payload?.requirement?.resource === resource);
  const access = verified.filter((r) => r.category === 'accessibility' || r.category === 'infrastructure' || r.category === 'flood');
  if (direct.length) return { value: 1, detail: `${direct.map((r) => r.id).join(', ')} verified for this resource` };
  if (access.length) return { value: 0.5, detail: `${access.map((r) => r.id).join(', ')} verified access/flood issue` };
  if (verified.length) return { value: 0.25, detail: `${verified.length} verified report(s) for this community` };
  return { value: 0, detail: 'No verified field reports' };
}

export function stockFactor(effectiveDays: number, t: Thresholds) {
  if (effectiveDays <= t.criticalDays) return 1;
  const ceiling = t.warningDays * 1.5;
  if (effectiveDays >= ceiling) return 0;
  return clamp01((ceiling - effectiveDays) / (ceiling - t.criticalDays));
}

/** Context derived from the environment for one community. */
export interface CommunityContext {
  leadTime: number;
  routeLabel: string;
  env: CommunityAssessment['environment'];
  modifiers: CommunityAssessment['demandModifiers'];
  /** Reachable incoming quantity + earliest arrival (days) per resource. */
  incoming: (resource: ResourceKey) => { qty: number; blocked: number; arrival: number };
}

const NEUTRAL_ENV: CommunityAssessment['environment'] = { flood: 0, weather: 0, road: 0, value: 0, reasons: [] };

export function forecastResource(
  c: Community, resource: ResourceKey, dailyDemand: number, vulnerability: number, inputs: ModelInputs, ctx: CommunityContext,
): ResourceForecast {
  const cat = inputs.categories.find((x) => x.key === resource)!;
  const stock = c.inventory[resource];
  const inc = ctx.incoming(resource);
  const incoming = inc.qty;
  const lead = ctx.leadTime;
  const daysRemaining = dailyDemand > 0 ? (stock + incoming) / dailyDemand : Infinity;
  const onHandDays = dailyDemand > 0 ? stock / dailyDemand : Infinity;
  // Effective cover discounts the resupply lead time: stock must last until a new delivery can arrive.
  // In-flight supply only counts if it can arrive before stock runs out.
  const reachable = incoming > 0 && inc.arrival <= onHandDays + 0.5;
  const effective = (reachable ? Math.min(daysRemaining, onHandDays + lead * 0.5) : onHandDays) - lead;
  const rf = reportFactor(inputs.reports, c.id, resource);
  const accessBoost = inputs.reports.some((r) => r.communityId === c.id && r.status === 'verified' && r.category === 'accessibility') ? 0.2 : 0;
  const roadBoost = ctx.env.road * 0.3;

  const raw: Array<Omit<RiskFactor, 'contribution'>> = [
    { key: 'stock', label: 'Days of stock vs lead time', weight: RISK_WEIGHTS.stock, value: stockFactor(effective, inputs.thresholds), detail: `${Number.isFinite(daysRemaining) ? daysRemaining.toFixed(1) : '∞'} d cover, ${lead} d effective lead time${inc.blocked ? ` · ${inc.blocked.toLocaleString()} in transit blocked` : ''}` },
    { key: 'vulnerability', label: 'Population vulnerability', weight: RISK_WEIGHTS.vulnerability, value: vulnerability / 100, detail: `Vulnerability index ${vulnerability}/100` },
    { key: 'criticality', label: 'Resource criticality', weight: RISK_WEIGHTS.criticality, value: cat.criticality / 5, detail: `${cat.name}: criticality ${cat.criticality}/5` },
    { key: 'access', label: 'Accessibility & route', weight: RISK_WEIGHTS.access, value: clamp01(ACCESS_FACTOR[c.accessibility] + accessBoost + roadBoost), detail: `${c.accessibility} access · ${ctx.routeLabel}` },
    { key: 'reports', label: 'Verified field reports', weight: RISK_WEIGHTS.reports, value: rf.value, detail: rf.detail },
    { key: 'environment', label: 'Weather, flood & road conditions', weight: RISK_WEIGHTS.environment, value: ctx.env.value, detail: ctx.env.reasons.length ? ctx.env.reasons.slice(0, 2).join(' · ') : 'No environmental disruption' },
  ];
  const factors: RiskFactor[] = raw.map((f) => ({ ...f, contribution: f.weight * f.value * 100 }));
  // Stock is the gating factor: abundant stock caps risk regardless of other factors.
  const base = factors.reduce((s, f) => s + f.contribution, 0);
  const gate = 0.35 + 0.65 * factors[0].value;
  const riskScore = Math.round(base * gate);
  return {
    communityId: c.id,
    resource,
    stock,
    incoming,
    dailyDemand,
    daysRemaining,
    shortageDate: Number.isFinite(onHandDays) ? new Date(Date.now() + onHandDays * DAY_MS).toISOString() : null,
    riskScore,
    risk: riskLevel(riskScore),
    factors,
    incomingArrivalDays: incoming > 0 ? inc.arrival : Infinity,
  };
}

function handlingDays(c: Community) {
  return Math.max(0.5, c.leadTimeDays - c.travelHours / 10);
}

export function communityContext(c: Community, inputs: ModelInputs): CommunityContext & { best: ReturnType<typeof bestRoute>; isolated: boolean } {
  const roads = inputs.env.roadsByCommunity.get(c.id) ?? [];
  const weather = inputs.env.weather.get(c.id);
  const best = bestRoute(roads, weather);
  const isolated = !best;
  const leadTime = best ? Math.max(1, Math.round((best.hours / 10 + handlingDays(c)) * 2) / 2) : c.leadTimeDays + 5;
  const routeLabel = best ? `${best.road.name} (${best.hours} h)` : 'No feasible route — isolated';

  // Environment factor
  const reasons: string[] = [];
  let flood = 0;
  inputs.env.hydro.forEach((h) => {
    const g = inputs.env.gauges.find((x) => x.id === h.gaugeId)!;
    if (!g.communityIds.includes(c.id)) return;
    if (h.source === 'UNAVAILABLE') {
      if (h.reportedFlooding) { flood = Math.max(flood, 0.6); reasons.push(`Verified flood report on the ${g.river} (no gauge feed)`); }
      return;
    }
    const v = h.risk === 'critical' ? 1 : h.risk === 'warning' ? (h.levelM >= g.warningM ? 0.6 : 0.4) : 0;
    if (v > flood) flood = v;
    if (v > 0) reasons.push(`${g.river} ${h.levelM} m${h.risk === 'critical' ? ' — above danger level' : h.peakM >= g.dangerM ? ` — forecast ${h.peakM} m by D+${h.peakDay}` : ' — above warning'}`);
  });
  const primary = roads.find((r) => r.kind === 'primary');
  let road = 0;
  if (isolated) { road = 1; reasons.unshift('All routes closed'); }
  else if (primary && primary.status === 'closed' && primary.baseStatus !== 'closed') { road = 0.6; reasons.push(`${primary.name} closed`); }
  else if (primary && primary.status === 'restricted' && primary.baseStatus === 'open') { road = 0.3; reasons.push(`${primary.name} restricted`); }
  else if (primary && primary.forecastStatus === 'closed' && primary.status !== 'closed') { road = 0.4; reasons.push(`${primary.name} forecast to close`); }
  const wx = weather?.disruption ?? 0;
  if (wx >= 0.2) reasons.push(`Weather disruption ${Math.round(wx * 100)}% (${weather!.disruptionReasons.slice(0, 2).join(', ')})`);
  const peak = Math.max(flood, road, wx);
  const value = +clamp01(peak * 0.75 + ((flood + road + wx) / 3) * 0.25).toFixed(2);

  // Demand modifiers (rule-based)
  const modifiers: CommunityAssessment['demandModifiers'] = [];
  if (weather) {
    const minT = Math.min(weather.tempC, ...weather.forecast.slice(0, 3).map((d) => d.tempMinC));
    const maxT = Math.max(weather.tempC, ...weather.forecast.slice(0, 3).map((d) => d.tempMaxC));
    if (minT < 5) modifiers.push({ resource: 'fuel', factor: 1.2, reason: `Heating demand: lows of ${minT}°C forecast` });
    if (maxT > 32) modifiers.push({ resource: 'water', factor: 1.15, reason: `Heat: highs of ${maxT}°C forecast` });
  }
  if (flood >= 1) {
    modifiers.push({ resource: 'water', factor: 1.1, reason: 'Flood contamination of local water sources' });
    modifiers.push({ resource: 'hygiene', factor: 1.15, reason: 'Flood sanitation needs' });
  }

  const vById = new Map(inputs.vehicles.map((v) => [v.id, v]));
  const incoming = (resource: ResourceKey) => {
    let qty = 0, blocked = 0, arrival = Infinity;
    inputs.deliveries.forEach((d) => {
      if (d.communityId !== c.id || d.resource !== resource || !ACTIVE_DELIVERY.includes(d.status)) return;
      const v = d.vehicleId ? vById.get(d.vehicleId) : null;
      if (d.status === 'in_transit' || d.status === 'delayed') {
        const eta = deliveryEta(d, deliveryRoad(d, roads, v), weather, v);
        if (eta === null) { blocked += d.quantity; return; }
        qty += d.quantity;
        arrival = Math.min(arrival, eta / 24 + (d.status === 'delayed' ? 0.5 : 0));
      } else {
        if (isolated) { blocked += d.quantity; return; }
        qty += d.quantity;
        arrival = Math.min(arrival, (best?.hours ?? c.travelHours) / 24 + 0.5);
      }
    });
    return { qty, blocked, arrival: +arrival.toFixed(2) };
  };

  return { leadTime, routeLabel, env: { flood, weather: wx, road, value, reasons }, modifiers, incoming, best, isolated };
}

export function assessCommunity(c: Community, inputs: ModelInputs, pendingAllocations = 0): CommunityAssessment {
  const vulnerability = vulnerabilityIndex(c);
  const ctx = communityContext(c, inputs);
  const baseDemand = computeDailyDemand(c, inputs.coefficients);
  const dailyDemand = { ...baseDemand };
  ctx.modifiers.forEach((m) => (dailyDemand[m.resource] = Math.round(dailyDemand[m.resource] * m.factor)));
  // Baseline: same model without environmental intelligence (static lead time, no weather/flood) — shows its impact.
  const baseCtx: CommunityContext = {
    leadTime: c.leadTimeDays, routeLabel: `${c.travelHours} h baseline travel`, env: NEUTRAL_ENV, modifiers: [],
    incoming: (r) => { const q = incomingFor(inputs.deliveries, c.id, r); return { qty: q, blocked: 0, arrival: c.leadTimeDays }; },
  };
  const forecasts = {} as Record<ResourceKey, ResourceForecast>;
  let baselineRiskScore = 0;
  inputs.categories.filter((x) => x.enabled).forEach((cat) => {
    forecasts[cat.key] = forecastResource(c, cat.key, dailyDemand[cat.key], vulnerability, inputs, ctx);
    baselineRiskScore = Math.max(baselineRiskScore, forecastResource(c, cat.key, baseDemand[cat.key], vulnerability, inputs, baseCtx).riskScore);
  });
  const list = Object.values(forecasts);
  const riskScore = list.length ? Math.max(...list.map((f) => f.riskScore)) : 0;
  return {
    community: c,
    effectiveLeadTime: ctx.leadTime,
    bestRoute: ctx.best,
    isolated: ctx.isolated,
    environment: ctx.env,
    demandModifiers: ctx.modifiers,
    vulnerability,
    dailyDemand,
    forecasts,
    riskScore,
    baselineRiskScore,
    risk: riskLevel(riskScore),
    criticalResources: list.filter((f) => f.risk === 'critical').map((f) => f.resource),
    verifiedReports: inputs.reports.filter((r) => r.communityId === c.id && r.status === 'verified').length,
    pendingReports: inputs.reports.filter((r) => r.communityId === c.id && (r.status === 'pending' || r.status === 'needs_evidence')).length,
    pendingAllocations,
  };
}

/** Day on which in-flight supply lands (Infinity if none or blocked). */
export const arrivalDay = (f: ResourceForecast) => (f.incoming > 0 && Number.isFinite(f.incomingArrivalDays) ? Math.max(0, Math.ceil(f.incomingArrivalDays)) : Infinity);

/** Projected stock series for charts. Incoming quantities land on their modelled arrival day. */
export function projectSeries(f: ResourceForecast, horizon: number) {
  const out: { day: number; label: string; projected: number; withoutResupply: number; demand: number }[] = [];
  for (let d = 0; d <= horizon; d++) {
    const consumed = f.dailyDemand * d;
    const arrived = d >= arrivalDay(f) ? f.incoming : 0;
    out.push({
      day: d,
      label: d === 0 ? 'Today' : `D+${d}`,
      projected: Math.max(0, Math.round(f.stock + arrived - consumed)),
      withoutResupply: Math.max(0, Math.round(f.stock - consumed)),
      demand: Math.round(f.dailyDemand),
    });
  }
  return out;
}

export function projectedStockAt(f: ResourceForecast, day: number) {
  return Math.max(0, f.stock + (day >= arrivalDay(f) ? f.incoming : 0) - f.dailyDemand * day);
}

/** Deterministic simulated consumption history (past N days) around current modelled demand. */
export function consumptionHistory(seedKey: string, dailyDemand: number, days = 30) {
  let h = 0;
  for (let i = 0; i < seedKey.length; i++) h = (h * 31 + seedKey.charCodeAt(i)) >>> 0;
  const out: { day: string; consumption: number; demand: number }[] = [];
  for (let i = days; i >= 1; i--) {
    const wave = Math.sin((i + (h % 7)) / 3.2) * 0.08 + Math.cos((i * (h % 5 + 1)) / 7) * 0.05;
    const trend = (days - i) / days * 0.06; // gentle upward drift
    out.push({ day: `D-${i}`, consumption: Math.round(dailyDemand * (0.9 + wave + trend)), demand: Math.round(dailyDemand) });
  }
  return out;
}

export function centralCoverDays(stock: CentralStock, networkDemand: number) {
  return networkDemand > 0 ? stock.available / networkDemand : Infinity;
}
