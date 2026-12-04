import type { Community, Region, RiverGauge, RoadSegment, RoadStatus, WeatherDay } from '../types/index';
import { DEPOTS } from './depots';
import { haversineKm } from '../utils/geo';
import { hashString, mulberry32 } from '../utils/random';

/**
 * SIMULATED environmental data for the four Assam operational districts.
 * Deterministic so every module (map, forecasts, routes, alerts) sees the same values. These are demo series, not
 * observations: real weather comes from a configured feed adapter (e.g. Open-Meteo, IMD) and is labelled LIVE.
 * Day 0 = today; negative days are the recent past (used for river history).
 */

const CLIMATE: Record<Region, { tMax: number; tMin: number; rain: number; wind: number }> = {
  'Kamrup Metropolitan': { tMax: 25, tMin: 12, rain: 1, wind: 7 },
  Dibrugarh: { tMax: 23, tMin: 11, rain: 2, wind: 6 },
  Dhemaji: { tMax: 23, tMin: 11, rain: 2.5, wind: 6 },
  Barpeta: { tMax: 25, tMin: 12, rain: 1, wind: 7 },
};

/** Simulated weather systems: extra rainfall (mm) and wind (kph) per day index (−7…74). */
const SYSTEMS: Record<Region, { rain: Record<number, number>; wind: Record<number, number> }> = {
  Dhemaji: {
    rain: { [-5]: 4, [-4]: 6, [-3]: 11, [-2]: 16, [-1]: 14, 0: 22, 1: 38, 2: 55, 3: 40, 4: 18, 5: 6 },
    wind: { 0: 10, 1: 20, 2: 30, 3: 22, 4: 10 },
  },
  Dibrugarh: {
    rain: { 1: 8, 2: 22, 3: 28, 4: 14, 5: 4 },
    wind: { 1: 15, 2: 38, 3: 48, 4: 30, 5: 10 },
  },
  Barpeta: { rain: { 6: 20, 7: 32, 8: 14 }, wind: { 7: 12 } },
  'Kamrup Metropolitan': { rain: { 2: 7, 3: 9 }, wind: { 3: 8 } },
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
    // Calm, dry winter mornings bring radiation fog to the Brahmaputra valley (simulated).
    const fog = !snow && rain < 1.5 && wind < 8 && n < 0.22;
    const visibility = fog ? +(0.8 + n * 4).toFixed(1) : Math.max(0.3, Math.min(25, +(22 - rain * 0.32 - (snow ? 6 : 0) - wind * 0.06).toFixed(1)));
    const condition: WeatherDay['condition'] =
      snow ? 'snow' : rain > 35 && wind > 35 ? 'storm' : rain > 30 ? 'heavy_rain' : rain > 6 ? 'rain' : visibility < 2 ? 'fog' : rain > 1.5 ? 'cloudy' : 'clear';
    out.push({ day: d, rainfallMm: rain, tempMaxC: tMax, tempMinC: tMin, windKph: wind, visibilityKm: visibility, condition });
  }
  return out;
}

/**
 * MODEL river gauges (simulated). Each sits on a river that flows through its district, but the gauge position, stage
 * and the warning/danger thresholds are relative demo values — they are NOT Central Water Commission stations or
 * danger levels. A real feed (GAUGE_ADAPTER=http-json, e.g. a CWC export keyed by these gauge ids) re-bases them.
 */
export const RIVER_GAUGES: RiverGauge[] = [
  { id: 'g-jiadhal', name: 'Jiadhal model gauge (Gogamukh road)', river: 'Jiadhal', coordinates: [27.456, 94.44], region: 'Dhemaji', baseLevelM: 2.1, warningM: 3.0, dangerM: 3.8, sensitivity: 0.016, communityIds: ['c-gogamukh', 'c-silapathar'] },
  { id: 'g-brahmaputra', name: 'Brahmaputra model gauge (Guwahati)', river: 'Brahmaputra', coordinates: [26.19, 91.74], region: 'Kamrup Metropolitan', baseLevelM: 1.2, warningM: 2.2, dangerM: 2.8, sensitivity: 0.01, communityIds: ['c-azara'] },
  { id: 'g-beki', name: 'Beki model gauge (Howly road)', river: 'Beki', coordinates: [26.45, 90.99], region: 'Barpeta', baseLevelM: 0.6, warningM: 1.6, dangerM: 2.2, sensitivity: 0.018, communityIds: ['c-howly', 'c-sarthebari'] },
  { id: 'g-burhidihing', name: 'Burhidihing model gauge (Naharkatia)', river: 'Burhidihing', coordinates: [27.3, 95.31], region: 'Dibrugarh', baseLevelM: 0.9, warningM: 1.8, dangerM: 2.4, sensitivity: 0.016, communityIds: ['c-naharkatia', 'c-tingkhong'] },
];

/** Which community's weather series drives each gauge's catchment rainfall. */
export const GAUGE_CATCHMENT: Record<string, string> = { 'g-jiadhal': 'c-gogamukh', 'g-brahmaputra': 'c-azara', 'g-beki': 'c-howly', 'g-burhidihing': 'c-naharkatia' };

interface RoadOverride {
  primary?: Partial<Pick<RoadSegment, 'gaugeId' | 'bridge' | 'baseStatus' | 'baseCondition' | 'notes' | 'name'>>;
  alternate?: Partial<Pick<RoadSegment, 'gaugeId' | 'bridge' | 'baseStatus' | 'baseCondition' | 'notes' | 'name'>> | null;
}

/**
 * SCHEMATIC access routes (simulated): a primary road, an alternate road and an air corridor per cluster, drawn
 * between the district depot and the locality. They are not OpenStreetMap road geometry.
 */
const ROAD_OVERRIDES: Record<string, RoadOverride> = {
  'c-gogamukh': { primary: { name: 'District road via Jiadhal bridge', gaugeId: 'g-jiadhal', bridge: { name: 'Jiadhal river bridge (schematic)', condition: 'fair' } }, alternate: { name: 'Northern village road', baseCondition: 55 } },
  'c-silapathar': { primary: { name: 'Silapathar district road' }, alternate: { name: 'Rural link road', baseCondition: 50 } },
  'c-jonai': { primary: { name: 'Jonai sub-division road' }, alternate: { name: 'Forest-edge link road', baseCondition: 48 } },
  'c-howly': { primary: { name: 'Howly road via Beki crossing', gaugeId: 'g-beki', bridge: { name: 'Beki crossing (schematic)', condition: 'good' } } },
  'c-sarthebari': { primary: { name: 'Sarthebari road' }, alternate: { name: 'Farm road', baseCondition: 60 } },
  'c-naharkatia': { primary: { name: 'Naharkatia embankment road', gaugeId: 'g-burhidihing', baseCondition: 55, notes: 'Embankment slips after heavy rain.' }, alternate: { name: 'Tea-estate link road', baseCondition: 35 } },
  'c-tingkhong': { primary: { name: 'Tingkhong approach road', baseStatus: 'restricted', baseCondition: 45, notes: 'Waterlogged sections: light vehicles only.' }, alternate: { name: 'Estate service road', baseCondition: 38 } },
  'c-chabua': { primary: { name: 'Chabua single-lane link road', baseStatus: 'restricted', baseCondition: 50, notes: 'Maintenance backlog; passing places only.' } },
  'c-baghbar': { primary: { name: 'Baghbar char approach', baseStatus: 'closed', baseCondition: 30, notes: 'Approach submerged; boat transfer only.' }, alternate: { name: 'River-bank track', baseStatus: 'closed', baseCondition: 20, notes: 'Submerged.' } },
  'c-azara': { primary: { name: 'Low-lying ward road', gaugeId: 'g-brahmaputra' }, alternate: { name: 'Ring road diversion', baseCondition: 62 } },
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
