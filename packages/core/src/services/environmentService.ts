import type {
  Community, DataSource, FieldReport, HydrologicalRisk, InfrastructureReport, RiskLevel, RiverGauge, RoadSegment, RoadState,
  RoadStatus, WeatherDay, WeatherObservation, ObservedWeather, ObservedGauge,
} from '../types/index';
import { COMMUNITY_REGIONS } from '../data/communities';
import { GAUGE_CATCHMENT, RIVER_GAUGES, WEATHER_DAYS, createRoadNetwork, createWeatherSeries } from '../data/environment';

/**
 * RULE-BASED ENVIRONMENT MODEL (transparent rules).
 *   Demo mode (simulation !== false): missing feeds are filled with the simulated weather series and modelled gauges.
 *   Server mode (simulation === false): nothing is synthesised. A source with no feed is UNAVAILABLE and the rules that
 *   depend on it are skipped; derived road states are MODELLED from real inputs (feeds, field reports, operator overrides).
 *   River level   = base level + sensitivity × 3-day catchment rainfall (+ verified field-reported rise)
 *   Road status   = manual override → verified field report → river gauge → weather → baseline
 *   Disruption    = rainfall, wind, visibility and snow mapped to a 0–1 index
 */

export interface RoadOverride { status: RoadStatus; note: string; by: string; at: string }

export interface EnvironmentInputs {
  communities: Community[];
  reports: FieldReport[];
  roadOverrides: Record<string, RoadOverride>;
  simulatedDays: number;
  offline: boolean;
  lastSyncAt: string | null;
  /** External feed data (server ingestion). Absent → rule-based simulation only. */
  observedWeather?: Record<string, ObservedWeather>;
  observedGauges?: Record<string, ObservedGauge>;
  /** false = server mode: never fill a missing source with simulated values. Defaults to true (browser demo). */
  simulation?: boolean;
}

/** Placeholder day used only when a source is UNAVAILABLE: neutral values that trigger no rule. Never displayed as data. */
const blankDay = (day: number): WeatherDay => ({ day, rainfallMm: 0, tempMaxC: 0, tempMinC: 0, windKph: 0, visibilityKm: 10, condition: 'cloudy' });

/** Feed readings older than this are labelled STALE (still used, but flagged). */
export const FEED_TTL_HOURS = 6;
const feedAgeHours = (fetchedAt: string) => (Date.now() - new Date(fetchedAt).getTime()) / 3_600_000;
const feedSource = (src: DataSource, fetchedAt: string, offline: boolean): DataSource => (offline ? 'CACHED' : feedAgeHours(fetchedAt) > FEED_TTL_HOURS ? 'STALE' : src);

export interface Environment {
  weather: Map<string, WeatherObservation>;
  hydro: HydrologicalRisk[];
  hydroById: Map<string, HydrologicalRisk>;
  roads: RoadState[];
  roadsById: Map<string, RoadState>;
  roadsByCommunity: Map<string, RoadState[]>;
  infrastructure: InfrastructureReport[];
  gauges: RiverGauge[];
  source: DataSource;
}

const STATUS_RANK: Record<RoadStatus, number> = { open: 0, restricted: 1, closed: 2 };
const worst = (a: RoadStatus, b: RoadStatus) => (STATUS_RANK[b] > STATUS_RANK[a] ? b : a);
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

const seriesCache = new Map<string, WeatherDay[]>();
export function weatherSeries(c: Pick<Community, 'id' | 'region'>) {
  let s = seriesCache.get(c.id);
  if (!s) seriesCache.set(c.id, (s = createWeatherSeries(c)));
  return s;
}
/** Weather for a day offset relative to the (simulated) current day. */
export function weatherAt(c: Pick<Community, 'id' | 'region'>, simulatedDays: number, offset: number): WeatherDay {
  const s = weatherSeries(c);
  const idx = Math.max(0, Math.min(s.length - 1, simulatedDays + offset - WEATHER_DAYS.from));
  return { ...s[idx], day: offset };
}

export function disruptionOf(w: WeatherDay): { value: number; reasons: string[] } {
  const reasons: string[] = [];
  let v = 0;
  if (w.rainfallMm > 12) { v += Math.min(0.55, (w.rainfallMm - 12) / 60); reasons.push(`${w.rainfallMm} mm rainfall`); }
  if (w.windKph > 30) { v += Math.min(0.4, (w.windKph - 30) / 45); reasons.push(`${w.windKph} km/h wind`); }
  if (w.visibilityKm < 5) { v += Math.min(0.3, (5 - w.visibilityKm) / 12); reasons.push(`${w.visibilityKm} km visibility`); }
  if (w.condition === 'snow') { v += 0.25; reasons.push('snowfall'); }
  return { value: +clamp01(v).toFixed(2), reasons };
}

/** Field-observed weather (verified reports) overrides the simulated "today" reading. */
function observedWeather(reports: FieldReport[], communityId: string) {
  return reports
    .filter((r) => r.communityId === communityId && r.status === 'verified' && r.payload?.weather)
    .sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt))[0];
}

export function buildWeather(c: Community, inputs: EnvironmentInputs): WeatherObservation {
  const feed = inputs.observedWeather?.[c.id];
  const useFeed = !!feed?.days.length;
  const sim = inputs.simulation !== false;
  const fill = (offset: number) => (sim ? weatherAt(c, inputs.simulatedDays, offset) : blankDay(offset));
  const today = useFeed ? { ...feed!.days[0], day: 0 } : fill(0);
  const forecast = Array.from({ length: 14 }, (_, i) => (useFeed && feed!.days[i + 1] ? { ...feed!.days[i + 1], day: i + 1 } : fill(i + 1)));
  const obs = observedWeather(inputs.reports, c.id);
  let cur: WeatherDay = today;
  let source: DataSource = useFeed ? feedSource(feed!.source, feed!.fetchedAt, inputs.offline) : !sim ? 'UNAVAILABLE' : inputs.offline ? 'CACHED' : 'SIMULATED';
  let observedAt = useFeed ? feed!.fetchedAt : inputs.offline && inputs.lastSyncAt ? inputs.lastSyncAt : new Date().toISOString();
  if (obs?.payload?.weather) {
    const w = obs.payload.weather;
    const snow = w.tempC < 0 && w.rainfallMm > 3;
    cur = {
      ...today, rainfallMm: w.rainfallMm, windKph: w.windKph, visibilityKm: w.visibilityKm, tempMaxC: w.tempC, tempMinC: w.tempC,
      condition: snow ? 'snow' : w.rainfallMm > 30 ? 'heavy_rain' : w.rainfallMm > 6 ? 'rain' : w.visibilityKm < 2 ? 'fog' : today.condition,
    };
    source = 'MANUAL';
    observedAt = obs.submittedAt;
  }
  if (source === 'UNAVAILABLE') {
    return {
      communityId: c.id, observedAt, rainfallMm: 0, tempC: 0, windKph: 0, visibilityKm: 10, condition: 'cloudy', source, forecast,
      disruption: 0, disruptionReasons: ['Weather source unavailable — no weather rule applied'],
    };
  }
  const d = disruptionOf(cur);
  const next3 = [cur, ...forecast.slice(0, 3)].map(disruptionOf);
  const peak = next3.reduce((m, x) => (x.value > m.value ? x : m), d);
  return {
    communityId: c.id, observedAt, rainfallMm: cur.rainfallMm, tempC: Math.round((cur.tempMaxC + cur.tempMinC) / 2),
    windKph: cur.windKph, visibilityKm: cur.visibilityKm, condition: cur.condition, source, forecast,
    disruption: Math.max(d.value, +(peak.value * 0.85).toFixed(2)),
    disruptionReasons: d.reasons.length ? d.reasons : peak.reasons.map((r) => `${r} forecast`),
  };
}

function gaugeLevel(g: RiverGauge, catchment: Pick<Community, 'id' | 'region'>, simulatedDays: number, offset: number) {
  let sum = 0;
  for (let k = 0; k < 3; k++) sum += weatherAt(catchment, simulatedDays, offset - k).rainfallMm;
  return +(g.baseLevelM + g.sensitivity * sum).toFixed(2);
}

export function gaugeRisk(level: number, peak: number, g: RiverGauge): RiskLevel {
  if (level >= g.dangerM) return 'critical';
  if (level >= g.warningM || peak >= g.dangerM) return 'warning';
  return 'stable';
}

export function buildHydro(inputs: EnvironmentInputs, roads: RoadSegment[]): HydrologicalRisk[] {
  const byId = new Map(inputs.communities.map((c) => [c.id, c]));
  if (inputs.simulation === false) return RIVER_GAUGES.map((g) => measuredHydro(g, inputs, roads));
  return RIVER_GAUGES.map((g) => {
    // A zone-scoped world may not contain the catchment community; its id and region are all the gauge model needs.
    const cid = GAUGE_CATCHMENT[g.id];
    const catchment = byId.get(cid) ?? { id: cid, region: COMMUNITY_REGIONS[cid] };
    const flood = inputs.reports.filter((r) => r.status === 'verified' && r.payload?.gaugeId === g.id);
    const rise = flood.reduce((m, r) => Math.max(m, r.payload?.waterLevelRiseM ?? 0), 0);
    // An external gauge reading re-bases the modelled curve on the measured level.
    const feed = inputs.observedGauges?.[g.id];
    const delta = feed ? feed.levelM - gaugeLevel(g, catchment, inputs.simulatedDays, 0) : 0;
    // A verified field-reported rise decays over ~4 days in the projection.
    const level = (offset: number) => +(gaugeLevel(g, catchment, inputs.simulatedDays, offset) + delta + rise * Math.max(0, 1 - Math.max(0, offset) / 4)).toFixed(2);
    const history = Array.from({ length: 7 }, (_, i) => ({ day: i - 7, levelM: +(gaugeLevel(g, catchment, inputs.simulatedDays, i - 7) + delta).toFixed(2) }));
    const forecast = Array.from({ length: 14 }, (_, i) => ({ day: i + 1, levelM: level(i + 1) }));
    const now = level(0);
    const peakEntry = forecast.slice(0, 7).reduce((m, x) => (x.levelM > m.levelM ? x : m), { day: 0, levelM: now });
    const risk = gaugeRisk(now, peakEntry.levelM, g);
    return {
      gaugeId: g.id, levelM: now, history: [...history, { day: 0, levelM: now }], forecast, peakM: peakEntry.levelM, peakDay: peakEntry.day,
      risk, reportedFlooding: flood.length > 0,
      affectedCommunityIds: risk === 'stable' ? [] : g.communityIds,
      affectedRoadIds: roads.filter((r) => r.gaugeId === g.id).map((r) => r.id),
      source: flood.length ? 'MANUAL' : feed ? feedSource(feed.source, feed.fetchedAt, inputs.offline) : inputs.offline ? 'CACHED' : 'SIMULATED',
    };
  });
}

/**
 * Server mode: only a real gauge reading gives a level. No rainfall-driven curve is synthesised (gauge thresholds and
 * sensitivities are illustrative), so without a feed the level is UNAVAILABLE and only verified field reports count.
 */
function measuredHydro(g: RiverGauge, inputs: EnvironmentInputs, roads: RoadSegment[]): HydrologicalRisk {
  const flood = inputs.reports.filter((r) => r.status === 'verified' && r.payload?.gaugeId === g.id);
  const feed = inputs.observedGauges?.[g.id];
  const affectedRoadIds = roads.filter((r) => r.gaugeId === g.id).map((r) => r.id);
  if (!feed) {
    const risk: RiskLevel = flood.length ? 'warning' : 'stable';
    return {
      gaugeId: g.id, levelM: 0, history: [], forecast: [], peakM: 0, peakDay: 0, risk, reportedFlooding: flood.length > 0,
      affectedCommunityIds: flood.length ? g.communityIds : [], affectedRoadIds, source: 'UNAVAILABLE',
    };
  }
  const now = feed.levelM;
  const risk = flood.length && gaugeRisk(now, now, g) === 'stable' ? 'warning' : gaugeRisk(now, now, g);
  return {
    gaugeId: g.id, levelM: now, history: [{ day: 0, levelM: now }], forecast: [], peakM: now, peakDay: 0, risk, reportedFlooding: flood.length > 0,
    affectedCommunityIds: risk === 'stable' ? [] : g.communityIds, affectedRoadIds, source: feedSource(feed.source, feed.fetchedAt, inputs.offline),
  };
}

function airStatus(w: WeatherDay): { status: RoadStatus; reason?: string } {
  if (w.windKph > 45 || w.visibilityKm < 1) return { status: 'closed', reason: `Flight ceiling: ${w.windKph} km/h wind, ${w.visibilityKm} km visibility` };
  if (w.windKph > 32 || w.visibilityKm < 3 || w.condition === 'storm') return { status: 'restricted', reason: `Marginal flying weather (${w.windKph} km/h wind)` };
  return { status: 'open' };
}
function groundWeatherStatus(w: WeatherDay): { status: RoadStatus; reason?: string } {
  if (w.condition === 'snow' && w.windKph > 48) return { status: 'closed', reason: 'Snow drifting closes the track' };
  if (w.condition === 'snow' || w.condition === 'storm' || w.rainfallMm > 40 || w.visibilityKm < 1.5) return { status: 'restricted', reason: `${w.condition.replace('_', ' ')} — reduced speed` };
  return { status: 'open' };
}

export function buildRoads(segments: RoadSegment[], hydro: HydrologicalRisk[], weather: Map<string, WeatherObservation>, inputs: EnvironmentInputs): RoadState[] {
  const hById = new Map(hydro.map((h) => [h.gaugeId, h]));
  const gById = new Map(RIVER_GAUGES.map((g) => [g.id, g]));
  return segments.map((seg) => {
    const reasons: string[] = [];
    const w = weather.get(seg.communityId)!;
    const today: WeatherDay = { day: 0, rainfallMm: w.rainfallMm, tempMaxC: w.tempC, tempMinC: w.tempC, windKph: w.windKph, visibilityKm: w.visibilityKm, condition: w.condition };
    let status: RoadStatus = seg.baseStatus;
    if (seg.baseStatus !== 'open') reasons.push(seg.notes);
    let forecastStatus: RoadStatus = seg.baseStatus;
    let source: DataSource = inputs.offline ? 'CACHED' : inputs.simulation === false ? 'MODELLED' : 'SIMULATED';
    let bridgeStatus: RoadState['bridgeStatus'] = seg.bridge?.condition ?? null;

    // Hydrology
    if (seg.gaugeId) {
      const h = hById.get(seg.gaugeId);
      const g = gById.get(seg.gaugeId);
      if (h && g && h.source === 'UNAVAILABLE') {
        // No gauge feed: a verified flood report is the only evidence; the crossing is flagged, never invented as closed.
        if (h.reportedFlooding) { status = worst(status, 'restricted'); forecastStatus = worst(forecastStatus, 'restricted'); reasons.push(`Verified flood report on the ${g.river} — river level unknown (no gauge feed)`); }
      } else if (h && g) {
      if (h.levelM >= g.dangerM) { status = worst(status, 'closed'); reasons.push(`${g.river} at ${h.levelM} m (danger ${g.dangerM} m) — crossing flooded`); if (seg.bridge) bridgeStatus = 'closed'; }
      else if (h.levelM >= g.warningM) { status = worst(status, 'restricted'); reasons.push(`${g.river} at ${h.levelM} m (warning ${g.warningM} m)`); }
      const peak3 = Math.max(h.levelM, ...h.forecast.slice(0, 3).map((x) => x.levelM));
      forecastStatus = worst(forecastStatus, peak3 >= g.dangerM ? 'closed' : peak3 >= g.warningM ? 'restricted' : 'open');
      if (peak3 >= g.dangerM && h.levelM < g.dangerM) reasons.push(`Forecast to exceed danger level within 3 days`);
      }
    }
    // Weather (skipped when no weather source is available)
    if (w.source !== 'UNAVAILABLE') {
      const ws = seg.mode === 'air' ? airStatus(today) : groundWeatherStatus(today);
      if (ws.reason && STATUS_RANK[ws.status] > 0) { status = worst(status, ws.status); reasons.push(ws.reason); }
      const fc = [today, ...w.forecast.slice(0, 3)].map((d) => (seg.mode === 'air' ? airStatus(d) : groundWeatherStatus(d)).status);
      forecastStatus = fc.reduce(worst, worst(forecastStatus, status));
    } else forecastStatus = worst(forecastStatus, status);

    // Verified field reports are authoritative over modelled conditions
    const report = inputs.reports
      .filter((r) => r.status === 'verified' && r.payload?.roadId === seg.id && (r.payload.roadStatus || r.payload.bridgeDamaged))
      .sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt))[0];
    if (report) {
      const st: RoadStatus = report.payload!.bridgeDamaged ? 'closed' : report.payload!.roadStatus!;
      status = worst(status, st);
      forecastStatus = worst(forecastStatus, st);
      if (report.payload!.bridgeDamaged && seg.bridge) bridgeStatus = 'closed';
      reasons.unshift(`Verified field report ${report.id}: ${report.title}`);
      source = 'MANUAL';
    }
    // Manual operator override wins
    const ov = inputs.roadOverrides[seg.id];
    if (ov) {
      status = ov.status;
      forecastStatus = ov.status;
      reasons.unshift(`Operator override by ${ov.by}${ov.note ? `: ${ov.note}` : ''}`);
      source = 'MANUAL';
    }
    const condition = Math.max(5, Math.round(seg.baseCondition - (status === 'restricted' ? 12 : status === 'closed' ? 35 : 0) - (seg.mode === 'road' ? Math.min(15, w.rainfallMm / 4) : 0)));
    return { ...seg, status, forecastStatus, condition, bridgeStatus, reasons: reasons.length ? reasons : ['No reported issues'], source };
  });
}

export function buildInfrastructure(reports: FieldReport[]): InfrastructureReport[] {
  return reports
    .filter((r) => ['infrastructure', 'accessibility', 'flood'].includes(r.category) || r.payload?.roadId)
    .map((r) => ({ reportId: r.id, roadId: r.payload?.roadId ?? null, communityId: r.communityId, status: r.status, summary: r.title, at: r.submittedAt }));
}

let networkCache: { key: string; roads: RoadSegment[] } | null = null;
export function roadNetwork(communities: Community[]) {
  const key = communities.map((c) => `${c.id}:${c.distanceKm}`).join('|');
  if (networkCache?.key !== key) networkCache = { key, roads: createRoadNetwork(communities) };
  return networkCache.roads;
}

export function buildEnvironment(inputs: EnvironmentInputs): Environment {
  const segments = roadNetwork(inputs.communities);
  const weather = new Map(inputs.communities.map((c) => [c.id, buildWeather(c, inputs)]));
  const hydro = buildHydro(inputs, segments);
  const roads = buildRoads(segments, hydro, weather, inputs);
  const roadsByCommunity = new Map<string, RoadState[]>();
  roads.forEach((r) => roadsByCommunity.set(r.communityId, [...(roadsByCommunity.get(r.communityId) ?? []), r]));
  return {
    weather, hydro, hydroById: new Map(hydro.map((h) => [h.gaugeId, h])), roads, roadsById: new Map(roads.map((r) => [r.id, r])), roadsByCommunity,
    infrastructure: buildInfrastructure(inputs.reports), gauges: RIVER_GAUGES,
    source: inputs.offline ? 'CACHED' : Object.keys(inputs.observedWeather ?? {}).length ? [...weather.values()].some((w) => w.source === 'LIVE') ? 'LIVE' : 'STALE' : inputs.simulation === false ? 'UNAVAILABLE' : 'SIMULATED',
  };
}
