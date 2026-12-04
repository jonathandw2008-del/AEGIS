import type { AccessLevel, CommsStatus, Community, Region, ResourceKey } from '../types/index';
import { DEPOTS } from './depots';
import { DEFAULT_COEFFICIENTS, RESOURCE_KEYS } from './resources';
import { computeDailyDemand } from '../services/populationService';
import { haversineKm } from '../utils/geo';
import { hoursAgo } from '../utils/dates';

/** Seeded communications status of each remote post (simulated). */
const COMMS: Record<string, [CommsStatus, number]> = {
  'c-northwatch': ['offline', 30],
  'c-kestrel': ['intermittent', 5],
  'c-sorrel': ['intermittent', 3],
};

/**
 * FICTIONAL remote communities placed in a simulated highland operating area.
 * Names, coordinates and figures are invented for demonstration purposes.
 */
interface Seed {
  id: string;
  name: string;
  region: Region;
  coordinates: [number, number];
  ages: [number, number, number]; // children, adults, elderly — sums to population
  needs: [number, number, number, number, number]; // pregnant, chronic, medication, disability, specialDiet
  householdSize: number;
  accessibility: AccessLevel;
  terrain: string;
  depot: 'dp-central' | 'dp-north';
  /** Days of local stock on hand per resource (in RESOURCE_KEYS order), resolved to units below. */
  cover: [number, number, number, number, number, number, number, number];
  notes: string;
}

const SEEDS: Seed[] = [
  { id: 'c-kestrel', name: 'Kestrel Ridge', region: 'North Ridge', coordinates: [31.28, 78.62], ages: [520, 980, 350], needs: [42, 160, 210, 70, 55], householdSize: 4.6, accessibility: 'severe', terrain: 'High-altitude ridge, seasonal track', depot: 'dp-north', cover: [6, 3, 2.5, 5, 9, 4, 12, 4], notes: 'Track closes intermittently after snowfall. Single clinic room staffed twice weekly.' },
  { id: 'c-ambervale', name: 'Ambervale', region: 'Eastern Valleys', coordinates: [30.58, 79.72], ages: [840, 1060, 500], needs: [96, 310, 420, 120, 140], householdSize: 4.9, accessibility: 'poor', terrain: 'River valley, unpaved switchbacks', depot: 'dp-north', cover: [5, 8, 3, 4, 10, 7, 9, 3], notes: 'High share of children and elderly; mobile health team visits fortnightly.' },
  { id: 'c-ironfell', name: 'Ironfell', region: 'Western Plateau', coordinates: [30.86, 77.95], ages: [430, 1690, 280], needs: [38, 120, 150, 45, 40], householdSize: 3.8, accessibility: 'moderate', terrain: 'Plateau settlement, gravel road', depot: 'dp-central', cover: [14, 12, 18, 20, 16, 10, 25, 22], notes: 'Working-age population linked to seasonal quarry employment.' },
  { id: 'c-sorrel', name: 'Sorrel Pass', region: 'North Ridge', coordinates: [31.12, 79.05], ages: [250, 520, 210], needs: [20, 95, 130, 40, 30], householdSize: 4.1, accessibility: 'severe', terrain: 'Mountain pass, landslide-prone', depot: 'dp-north', cover: [9, 7, 6, 8, 14, 3, 10, 8], notes: 'Diesel generator is the only power source for the health post cold chain.' },
  { id: 'c-tamsin', name: 'Tamsin Valley', region: 'Eastern Valleys', coordinates: [30.34, 80.05], ages: [1020, 1700, 480], needs: [110, 260, 330, 110, 90], householdSize: 5.0, accessibility: 'poor', terrain: 'Broad valley, river crossing', depot: 'dp-north', cover: [11, 4, 9, 12, 6, 13, 15, 7], notes: 'Borehole pump failure reported last month; water trucked intermittently.' },
  { id: 'c-highmoor', name: 'Highmoor', region: 'Western Plateau', coordinates: [30.7, 77.68], ages: [360, 820, 270], needs: [30, 110, 140, 50, 35], householdSize: 4.0, accessibility: 'moderate', terrain: 'Moorland, all-weather road', depot: 'dp-central', cover: [18, 15, 12, 14, 20, 16, 22, 15], notes: 'Stable supply line; community store operates year-round.' },
  { id: 'c-duskwater', name: 'Duskwater', region: 'Southern Foothills', coordinates: [29.98, 78.72], ages: [1180, 2420, 500], needs: [140, 290, 380, 120, 110], householdSize: 4.4, accessibility: 'good', terrain: 'Foothill town, paved access', depot: 'dp-central', cover: [9, 10, 7, 11, 12, 9, 18, 8], notes: 'Largest settlement; acts as informal transit point for southern villages.' },
  { id: 'c-larkspur', name: 'Larkspur Hollow', region: 'Eastern Valleys', coordinates: [30.88, 79.45], ages: [290, 610, 300], needs: [24, 140, 190, 60, 45], householdSize: 3.9, accessibility: 'poor', terrain: 'Forested hollow, narrow track', depot: 'dp-north', cover: [10, 9, 4, 6, 12, 8, 14, 9], notes: 'Ageing population; many residents on long-term medication.' },
  { id: 'c-cinder', name: 'Cinder Flats', region: 'Southern Foothills', coordinates: [30.08, 79.28], ages: [900, 1490, 360], needs: [105, 180, 240, 80, 95], householdSize: 5.2, accessibility: 'moderate', terrain: 'Dry flats, seasonal flooding', depot: 'dp-central', cover: [6, 11, 13, 15, 9, 12, 16, 5], notes: 'Young families; crop failure this season has reduced local food stocks.' },
  { id: 'c-northwatch', name: 'Northwatch', region: 'North Ridge', coordinates: [31.38, 78.2], ages: [130, 330, 180], needs: [10, 80, 110, 35, 20], householdSize: 3.2, accessibility: 'severe', terrain: 'Remote outpost, air access in winter', depot: 'dp-north', cover: [20, 16, 14, 15, 25, 11, 30, 18], notes: 'Pre-positioned winter stock received last quarter.' },
  { id: 'c-willowmere', name: 'Willowmere', region: 'Southern Foothills', coordinates: [30.18, 78.38], ages: [980, 2200, 420], needs: [120, 230, 300, 95, 85], householdSize: 4.3, accessibility: 'good', terrain: 'Lakeside town, paved access', depot: 'dp-central', cover: [16, 14, 15, 18, 13, 17, 20, 14], notes: 'Hosts a community health centre serving neighbouring hamlets.' },
  { id: 'c-stonecrest', name: 'Stonecrest', region: 'Western Plateau', coordinates: [31.02, 78.3], ages: [470, 900, 310], needs: [40, 150, 200, 65, 50], householdSize: 4.5, accessibility: 'poor', terrain: 'Rocky escarpment, single-lane road', depot: 'dp-central', cover: [12, 9, 13, 11, 14, 8, 12, 12], notes: 'Road maintenance backlog increases travel times in wet weather.' },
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
