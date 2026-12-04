import type { AccessLevel, CommsStatus, Community, Region, ResourceKey } from '../types/index';
import { DEPOTS } from './depots';
import { DEFAULT_COEFFICIENTS, RESOURCE_KEYS } from './resources';
import { computeDailyDemand } from '../services/populationService';
import { haversineKm } from '../utils/geo';
import { hoursAgo } from '../utils/dates';

/** Seeded communications status of each service cluster (simulated). */
const COMMS: Record<string, [CommsStatus, number]> = {
  'c-baghbar': ['offline', 30],
  'c-tingkhong': ['intermittent', 5],
  'c-naharkatia': ['intermittent', 3],
};

/**
 * Service clusters at REAL localities in the four Assam operational districts. Names and coordinates are the
 * OpenStreetMap place nodes (© OpenStreetMap contributors, ODbL), each checked to lie inside its district boundary.
 * Population, household, vulnerability and stock figures are SIMULATED demo values — they are not census data.
 */
interface Seed {
  id: string;
  name: string;
  region: Region;
  coordinates: [number, number];
  /** OSM node of the locality. */
  osm: string;
  ages: [number, number, number]; // children, adults, elderly — sums to population
  needs: [number, number, number, number, number]; // pregnant, chronic, medication, disability, specialDiet
  householdSize: number;
  accessibility: AccessLevel;
  terrain: string;
  depot: 'dp-guwahati' | 'dp-dibrugarh' | 'dp-dhemaji' | 'dp-barpeta';
  /** Days of local stock on hand per resource (in RESOURCE_KEYS order), resolved to units below. */
  cover: [number, number, number, number, number, number, number, number];
  notes: string;
}

const SEEDS: Seed[] = [
  // Dibrugarh
  { id: 'c-tingkhong', name: 'Tingkhong', region: 'Dibrugarh', coordinates: [27.2171, 95.1749], osm: 'node/7158694224', ages: [520, 980, 350], needs: [42, 160, 210, 70, 55], householdSize: 4.6, accessibility: 'poor', terrain: 'Rural tea-garden belt, waterlogging-prone approach road', depot: 'dp-dibrugarh', cover: [6, 3, 2.5, 5, 9, 4, 12, 4], notes: 'Simulated service cluster. Approach road waterlogs after heavy rain; sub-centre staffed twice weekly.' },
  { id: 'c-naharkatia', name: 'Naharkatia', region: 'Dibrugarh', coordinates: [27.2863, 95.3258], osm: 'node/245757650', ages: [250, 520, 210], needs: [20, 95, 130, 40, 30], householdSize: 4.1, accessibility: 'moderate', terrain: 'Riverside town, embankment road', depot: 'dp-dibrugarh', cover: [9, 7, 6, 8, 14, 3, 10, 8], notes: 'Simulated service cluster. Diesel generator backs up the health-post cold chain.' },
  { id: 'c-chabua', name: 'Chabua', region: 'Dibrugarh', coordinates: [27.4827, 95.173], osm: 'node/299448217', ages: [470, 900, 310], needs: [40, 150, 200, 65, 50], householdSize: 4.5, accessibility: 'poor', terrain: 'Tea-estate villages, single-lane link roads', depot: 'dp-dibrugarh', cover: [12, 9, 13, 11, 14, 8, 12, 12], notes: 'Simulated service cluster. Link-road maintenance backlog slows travel in wet weather.' },
  // Dhemaji
  { id: 'c-silapathar', name: 'Silapathar', region: 'Dhemaji', coordinates: [27.5894, 94.7256], osm: 'node/4668787051', ages: [840, 1060, 500], needs: [96, 310, 420, 120, 140], householdSize: 4.9, accessibility: 'poor', terrain: 'Floodplain villages, unpaved rural roads', depot: 'dp-dhemaji', cover: [5, 8, 3, 4, 10, 7, 9, 3], notes: 'Simulated service cluster. High share of children and elderly; mobile health team visits fortnightly.' },
  { id: 'c-gogamukh', name: 'Gogamukh', region: 'Dhemaji', coordinates: [27.4348, 94.316], osm: 'node/2913304438', ages: [1020, 1700, 480], needs: [110, 260, 330, 110, 90], householdSize: 5.0, accessibility: 'poor', terrain: 'Flash-flood floodplain, river crossing on the district road', depot: 'dp-dhemaji', cover: [11, 4, 9, 12, 6, 13, 15, 7], notes: 'Simulated service cluster. Tube-well pump failure reported last month; water trucked intermittently.' },
  { id: 'c-jonai', name: 'Jonai', region: 'Dhemaji', coordinates: [27.8291, 95.2234], osm: 'node/1699239233', ages: [290, 610, 300], needs: [24, 140, 190, 60, 45], householdSize: 3.9, accessibility: 'poor', terrain: 'Remote sub-division, long single road from district HQ', depot: 'dp-dhemaji', cover: [10, 9, 4, 6, 12, 8, 14, 9], notes: 'Simulated service cluster. Ageing population; many residents on long-term medication.' },
  // Kamrup Metropolitan
  { id: 'c-sonapur', name: 'Sonapur', region: 'Kamrup Metropolitan', coordinates: [26.1192, 91.9702], osm: 'node/566672800', ages: [430, 1690, 280], needs: [38, 120, 150, 45, 40], householdSize: 3.8, accessibility: 'moderate', terrain: 'Peri-urban town, highway access', depot: 'dp-guwahati', cover: [14, 12, 18, 20, 16, 10, 25, 22], notes: 'Simulated service cluster. Working-age population including seasonal labour camps.' },
  { id: 'c-chandrapur', name: 'Chandrapur', region: 'Kamrup Metropolitan', coordinates: [26.2351, 91.9259], osm: 'node/6169689391', ages: [360, 820, 270], needs: [30, 110, 140, 50, 35], householdSize: 4.0, accessibility: 'moderate', terrain: 'Hill-fringe villages, all-weather road', depot: 'dp-guwahati', cover: [18, 15, 12, 14, 20, 16, 22, 15], notes: 'Simulated service cluster. Stable supply line; community store operates year-round.' },
  { id: 'c-azara', name: 'Azara', region: 'Kamrup Metropolitan', coordinates: [26.1211, 91.6164], osm: 'node/7159263816', ages: [980, 2200, 420], needs: [120, 230, 300, 95, 85], householdSize: 4.3, accessibility: 'good', terrain: 'Urban fringe near the Brahmaputra, paved access', depot: 'dp-guwahati', cover: [16, 14, 15, 18, 13, 17, 20, 14], notes: 'Simulated service cluster. Health centre serves neighbouring wards.' },
  // Barpeta
  { id: 'c-howly', name: 'Howly', region: 'Barpeta', coordinates: [26.425, 90.9712], osm: 'node/1364843581', ages: [1180, 2420, 500], needs: [140, 290, 380, 120, 110], householdSize: 4.4, accessibility: 'good', terrain: 'Market town, paved access', depot: 'dp-barpeta', cover: [9, 10, 7, 11, 12, 9, 18, 8], notes: 'Simulated service cluster. Largest cluster; informal transit point for surrounding villages.' },
  { id: 'c-sarthebari', name: 'Sarthebari', region: 'Barpeta', coordinates: [26.3693, 91.2233], osm: 'node/5839997990', ages: [900, 1490, 360], needs: [105, 180, 240, 80, 95], householdSize: 5.2, accessibility: 'moderate', terrain: 'Farmland, seasonal flooding', depot: 'dp-barpeta', cover: [6, 11, 13, 15, 9, 12, 16, 5], notes: 'Simulated service cluster. Young families; crop loss this season has reduced local food stocks.' },
  { id: 'c-baghbar', name: 'Baghbar', region: 'Barpeta', coordinates: [26.2174, 90.8494], osm: 'node/7159264903', ages: [130, 330, 180], needs: [10, 80, 110, 35, 20], householdSize: 3.2, accessibility: 'severe', terrain: 'Riverine char villages, boat or air access when roads flood', depot: 'dp-barpeta', cover: [20, 16, 14, 15, 25, 11, 30, 18], notes: 'Simulated service cluster. Pre-positioned stock received last quarter.' },
];

/** Static id → region reference (lets zone-scoped clients model a gauge whose catchment lies outside their zones). */
export const COMMUNITY_REGIONS: Record<string, Region> = Object.fromEntries(SEEDS.map((x) => [x.id, x.region]));

const SPEED_KMH: Record<AccessLevel, number> = { good: 42, moderate: 30, poor: 20, severe: 13 };
const HANDLING_DAYS: Record<AccessLevel, number> = { good: 0.5, moderate: 1, poor: 2, severe: 3 };

function build(seed: Seed): Community {
  const [children, adults, elderly] = seed.ages;
  const [pregnant, chronic, medication, disability, specialDiet] = seed.needs;
  const population = children + adults + elderly;
  const depot = DEPOTS.find((d) => d.id === seed.depot)!;
  const distanceKm = Math.round(haversineKm(depot.coordinates, seed.coordinates) * 1.45);
  const travelHours = +(distanceKm / SPEED_KMH[seed.accessibility]).toFixed(1);
  const leadTimeDays = Math.max(1, Math.round(travelHours / 10 + HANDLING_DAYS[seed.accessibility]));

  const base: Community = {
    id: seed.id,
    name: seed.name,
    region: seed.region,
    coordinates: seed.coordinates,
    population,
    households: Math.round(population / seed.householdSize),
    ageGroups: { children, adults, elderly },
    needGroups: { pregnant, chronic, medication, disability, specialDiet },
    accessibility: seed.accessibility,
    terrain: seed.terrain,
    depotId: seed.depot,
    distanceKm,
    travelHours,
    leadTimeDays,
    inventory: {} as Record<ResourceKey, number>,
    notes: seed.notes,
    comms: { status: COMMS[seed.id]?.[0] ?? 'online', lastContactAt: hoursAgo(COMMS[seed.id]?.[1] ?? 0.2) },
  };
  const demand = computeDailyDemand(base, DEFAULT_COEFFICIENTS);
  RESOURCE_KEYS.forEach((k, i) => {
    base.inventory[k] = Math.round(demand[k] * seed.cover[i]);
  });
  return base;
}

export function createCommunities(): Community[] {
  return SEEDS.map(build);
}
