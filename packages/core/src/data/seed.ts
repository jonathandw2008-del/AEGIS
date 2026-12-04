import type { ActivityEvent, Allocation, CentralStock, Community, Delivery, FieldReport } from '../types/index';
import { createCommunities } from './communities';
import { createReports } from './reports';
import { createOperations } from './operations';
import { CENTRAL_STOCK_DAYS, DEFAULT_COEFFICIENTS, RESOURCE_KEYS } from './resources';
import { computeDailyDemand } from '../services/populationService';
import { hoursAgo } from '../utils/dates';

export interface SeedData {
  communities: Community[];
  centralStock: CentralStock[];
  allocations: Allocation[];
  deliveries: Delivery[];
  reports: FieldReport[];
  events: ActivityEvent[];
}

/** Single entry point for all demo data. Called on first load and on "Reset demo". */
export function createSeedData(): SeedData {
  const communities = createCommunities();
  const reports = createReports();
  const { allocations, deliveries } = createOperations(communities);

  const networkDemand = Object.fromEntries(RESOURCE_KEYS.map((k) => [k, 0])) as Record<string, number>;
  communities.forEach((c) => {
    const d = computeDailyDemand(c, DEFAULT_COEFFICIENTS);
    RESOURCE_KEYS.forEach((k) => (networkDemand[k] += d[k]));
  });
  const centralStock: CentralStock[] = RESOURCE_KEYS.map((key) => ({
    key,
    available: Math.round(networkDemand[key] * CENTRAL_STOCK_DAYS[key].available),
    incoming: Math.round(networkDemand[key] * CENTRAL_STOCK_DAYS[key].incoming),
    minThreshold: Math.round(networkDemand[key] * CENTRAL_STOCK_DAYS[key].min),
  }));

  const events: ActivityEvent[] = [
    { id: 'EVT-0005', kind: 'alert', title: 'Critical water risk — Kestrel Ridge', detail: 'Projected stock below lead time. Field report FR-1041 awaiting verification.', at: hoursAgo(2.5), read: false, link: '/dashboard/verification?r=FR-1041', tone: 'critical' },
    { id: 'EVT-0004', kind: 'delivery', title: 'DL delayed at ridge checkpoint', detail: 'Medicine convoy to Kestrel Ridge held for ice clearance.', at: hoursAgo(2), read: false, link: '/dashboard/routes', tone: 'warning' },
    { id: 'EVT-0003', kind: 'verification', title: 'New field report — Ambervale', detail: 'Fortified food packs depleted (FR-1051).', at: hoursAgo(4), read: false, link: '/dashboard/verification?r=FR-1051', tone: 'info' },
    { id: 'EVT-0002', kind: 'verification', title: 'FR-1043 verified', detail: 'Tamsin Valley borehole failure confirmed.', at: hoursAgo(26), read: true, link: '/dashboard/verification?r=FR-1043', tone: 'success' },
    { id: 'EVT-0001', kind: 'system', title: 'Demo environment initialised', detail: 'Simulated data loaded for 12 fictional communities.', at: hoursAgo(48), read: true, tone: 'brand' },
  ];

  return { communities, centralStock, allocations, deliveries, reports, events };
}
