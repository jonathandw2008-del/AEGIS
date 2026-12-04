import type { Community, Region, RiverGauge, RoadSegment, RoadStatus, WeatherDay } from '../types/index';
import { DEPOTS } from './depots';
import { haversineKm } from '../utils/geo';
import { hashString, mulberry32 } from '../utils/random';

/**
 * SIMULATED environmental data for the fictional operating area.
 * Deterministic so every module (map, forecasts, routes, alerts) sees the same values.
 * Day 0 = today; negative days are the recent past (used for river history).
 */

const CLIMATE: Record<Region, { tMax: number; tMin: number; rain: number; wind: number }> = {
  'North Ridge': { tMax: 3, tMin: -7, rain: 1.5, wind: 18 },
  'Eastern Valleys': { tMax: 14, tMin: 4, rain: 4, wind: 12 },
  'Western Plateau': { tMax: 10, tMin: -1, rain: 2, wind: 14 },
  'Southern Foothills': { tMax: 21, tMin: 9, rain: 2, wind: 9 },
};

/** Weather systems moving through the area: extra rainfall (mm) and wind (kph) per day index (−7…74). */
const SYSTEMS: Record<Region, { rain: Record<number, number>; wind: Record<number, number> }> = {
  'Eastern Valleys': {
    rain: { [-5]: 4, [-4]: 6, [-3]: 11, [-2]: 16, [-1]: 14, 0: 22, 1: 38, 2: 55, 3: 40, 4: 18, 5: 6 },
    wind: { 0: 10, 1: 20, 2: 30, 3: 22, 4: 10 },
  },
  'North Ridge': {
    rain: { 1: 8, 2: 22, 3: 28, 4: 14, 5: 4 },
    wind: { 1: 15, 2: 38, 3: 48, 4: 30, 5: 10 },
  },
  'Southern Foothills': { rain: { 6: 20, 7: 32, 8: 14 }, wind: { 7: 12 } },
  'Western Plateau': { rain: { 2: 7, 3: 9 }, wind: { 3: 8 } },
};

export const WEATHER_DAYS = { from: -7, to: 74 };

export function createWeatherSeries(c: Pick<Community, 'id' | 'region'>): WeatherDay[] {
  const rand = mulberry32(hashString(c.id) ^ 0x9e37);
  const cl = CLIMATE[c.region];
  const sys = SYSTEMS[c.region];
  const out: WeatherDay[] = [];
  for (let d = WEATHER_DAYS.from; d <= WEATHER_DAYS.to; d++) {
    const n = rand();
    const rain = Math.max(0, +(cl.rain * (0.3 + n) + (sys.rain[d] ?? 0) * (0.85 + rand() * 0.3)).toFixed(1));
    const wind = Math.round(cl.wind * (0.7 + rand() * 0.6) + (sys.wind[d] ?? 0));
    const tMax = Math.round(cl.tMax + (rand() - 0.5) * 4 - (sys.rain[d] ?? 0) / 12);
    const tMin = Math.round(cl.tMin + (rand() - 0.5) * 3 - (sys.rain[d] ?? 0) / 15);
    const snow = tMin < 0 && rain > 5;
    const visibility = Math.max(0.3, Math.min(25, +(22 - rain * 0.32 - (snow ? 6 : 0) - wind * 0.06).toFixed(1)));
    const condition: WeatherDay['condition'] =
      snow ? 'snow' : rain > 35 && wind > 35 ? 'storm' : rain > 30 ? 'heavy_rain' : rain > 6 ? 'rain' : visibility < 2 ? 'fog' : rain > 1.5 ? 'cloudy' : 'clear';
    out.push({ day: d, rainfallMm: rain, tempMaxC: tMax, tempMinC: tMin, windKph: wind, visibilityKm: visibility, condition });
  }
  return out;
}

export const RIVER_GAUGES: RiverGauge[] = [
  { id: 'g-tamsin', name: 'Tamsin Crossing gauge', river: 'Tamsin River', coordinates: [30.4, 79.93], region: 'Eastern Valleys', baseLevelM: 2.1, warningM: 3.0, dangerM: 3.8, sensitivity: 0.016, communityIds: ['c-tamsin', 'c-ambervale'] },
  { id: 'g-larkspur', name: 'Hollow Ford gauge', river: 'Larkspur Creek', coordinates: [30.84, 79.4], region: 'Eastern Valleys', baseLevelM: 1.2, warningM: 2.2, dangerM: 2.8, sensitivity: 0.01, communityIds: ['c-larkspur'] },
  { id: 'g-cinder', name: 'Flats Causeway gauge', river: 'Cinder Wash', coordinates: [30.05, 79.1], region: 'Southern Foothills', baseLevelM: 0.6, warningM: 1.6, dangerM: 2.2, sensitivity: 0.018, communityIds: ['c-cinder', 'c-duskwater'] },
  { id: 'g-sorrel', name: 'Upper Switchback gauge', river: 'Sorrel Torrent', coordinates: [31.05, 79.0], region: 'North Ridge', baseLevelM: 0.9, warningM: 1.8, dangerM: 2.4, sensitivity: 0.016, communityIds: ['c-sorrel', 'c-kestrel'] },
];

/** Which community's weather series drives each gauge's catchment rainfall. */
export const GAUGE_CATCHMENT: Record<string, string> = { 'g-tamsin': 'c-tamsin', 'g-larkspur': 'c-larkspur', 'g-cinder': 'c-cinder', 'g-sorrel': 'c-sorrel' };

interface RoadOverride {
  primary?: Partial<Pick<RoadSegment, 'gaugeId' | 'bridge' | 'baseStatus' | 'baseCondition' | 'notes' | 'name'>>;
  alternate?: Partial<Pick<RoadSegment, 'gaugeId' | 'bridge' | 'baseStatus' | 'baseCondition' | 'notes' | 'name'>> | null;
}

const ROAD_OVERRIDES: Record<string, RoadOverride> = {
  'c-tamsin': { primary: { name: 'Valley road via Tamsin bridge', gaugeId: 'g-tamsin', bridge: { name: 'Tamsin River bridge', condition: 'fair' } }, alternate: { name: 'Eastern hill track', baseCondition: 55 } },
  'c-ambervale': { primary: { name: 'Lower valley road', gaugeId: 'g-tamsin' }, alternate: { name: 'Switchback ridge road', baseCondition: 50 } },
  'c-larkspur': { primary: { name: 'Hollow Ford track', gaugeId: 'g-larkspur', bridge: { name: 'Hollow Ford bridge', condition: 'poor' } }, alternate: { name: 'Forest service road', baseCondition: 48 } },
  'c-cinder': { primary: { name: 'Flats causeway road', gaugeId: 'g-cinder' }, alternate: { name: 'Northern farm road', baseCondition: 60 } },
  'c-duskwater': { primary: { name: 'Foothill highway', gaugeId: 'g-cinder', bridge: { name: 'Cinder Wash bridge', condition: 'good' } } },
  'c-sorrel': { primary: { name: 'Sorrel pass road', gaugeId: 'g-sorrel', baseCondition: 55, notes: 'Landslide-prone upper switchbacks.' }, alternate: { name: 'Old mule track', baseCondition: 35 } },
  'c-kestrel': { primary: { name: 'Kestrel ridge track', baseStatus: 'restricted', baseCondition: 45, notes: 'Seasonal ice: light vehicles only.' }, alternate: { name: 'Northern saddle track', baseCondition: 38 } },
  'c-stonecrest': { primary: { name: 'Escarpment single-lane road', baseStatus: 'restricted', baseCondition: 50, notes: 'Maintenance backlog; passing places only.' } },
  'c-northwatch': { primary: { name: 'Northwatch outpost road', baseStatus: 'closed', baseCondition: 30, notes: 'Winter closure until spring.' }, alternate: { name: 'High col track', baseStatus: 'closed', baseCondition: 20, notes: 'Snowbound.' } },
};

const ALT_CONDITION_PENALTY = 0.75;

/** Builds the road/air network: a primary road, an alternate road and an air corridor per community. */
export function createRoadNetwork(communities: Community[]): RoadSegment[] {
  const out: RoadSegment[] = [];
  communities.forEach((c) => {
    const depot = DEPOTS.find((d) => d.id === c.depotId)!;
    const o = ROAD_OVERRIDES[c.id] ?? {};
    const baseCond = { good: 85, moderate: 70, poor: 55, severe: 45 }[c.accessibility];
    out.push({
      id: `rd-${c.id.slice(2)}-primary`, communityId: c.id, name: o.primary?.name ?? `${c.name} access road`, mode: 'road', kind: 'primary',
      distanceKm: c.distanceKm, baseHours: c.travelHours, baseStatus: (o.primary?.baseStatus ?? 'open') as RoadStatus, baseCondition: o.primary?.baseCondition ?? baseCond,
      gaugeId: o.primary?.gaugeId ?? null, bridge: o.primary?.bridge ?? null, bend: 0.18, notes: o.primary?.notes ?? c.terrain,
    });
    if (o.alternate !== null) {
      out.push({
        id: `rd-${c.id.slice(2)}-alt`, communityId: c.id, name: o.alternate?.name ?? `${c.name} bypass`, mode: 'road', kind: 'alternate',
        distanceKm: Math.round(c.distanceKm * 1.38), baseHours: +(c.travelHours * 1.55).toFixed(1), baseStatus: (o.alternate?.baseStatus ?? 'open') as RoadStatus,
        baseCondition: o.alternate?.baseCondition ?? Math.round(baseCond * ALT_CONDITION_PENALTY), gaugeId: o.alternate?.gaugeId ?? null, bridge: o.alternate?.bridge ?? null, bend: -0.32,
        notes: o.alternate?.notes ?? 'Longer alternative road, slower surface.',
      });
    }
    const km = Math.round(haversineKm(depot.coordinates, c.coordinates));
    out.push({
      id: `air-${c.id.slice(2)}`, communityId: c.id, name: `Air corridor ${depot.code}–${c.name.split(' ')[0]}`, mode: 'air', kind: 'air',
      distanceKm: km, baseHours: +(km / 150 + 0.5).toFixed(1), baseStatus: 'open', baseCondition: 100, gaugeId: null, bridge: null, bend: 0, notes: 'Helicopter or drone only. Weather-dependent.',
    });
  });
  return out;
}

/** Approximate shipping weight per unit (kg) for vehicle capacity checks — demo assumptions. */
export const UNIT_WEIGHT_KG: Record<string, number> = { food: 1, water: 1, medicine: 0.01, medical: 0.5, hygiene: 2, fuel: 0.85, emergency: 5, nutrition: 0.1 };
