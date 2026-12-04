import type { ActivityEvent, Allocation, CentralStock, Community, Delivery, DepotStock, FieldReport } from '../types/index';
import { DEPOTS } from './depots';
import { createCommunities } from './communities';
import { createReports } from './reports';
import { createOperations } from './operations';
import { CENTRAL_STOCK_DAYS, DEFAULT_COEFFICIENTS, RESOURCE_KEYS } from './resources';
import { computeDailyDemand } from '../services/populationService';
import { hoursAgo } from '../utils/dates';

export interface SeedData {
  communities: Community[];
  centralStock: CentralStock[];
  depotStock: DepotStock[];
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

  // Each district depot holds stock for the communities it serves (days of cover × their daily demand).
  const depotDemand = new Map(DEPOTS.map((d) => [d.id, Object.fromEntries(RESOURCE_KEYS.map((k) => [k, 0])) as Record<string, number>]));
  communities.forEach((c) => {
    const d = computeDailyDemand(c, DEFAULT_COEFFICIENTS);
    const acc = depotDemand.get(c.depotId);
    if (acc) RESOURCE_KEYS.forEach((k) => (acc[k] += d[k]));
  });
  const depotStock: DepotStock[] = DEPOTS.flatMap((dp) => RESOURCE_KEYS.map((key) => {
    const demand = depotDemand.get(dp.id)![key];
    return {
      key: `${dp.id}:${key}`, depotId: dp.id, region: dp.region, resource: key,
      available: Math.round(demand * CENTRAL_STOCK_DAYS[key].available),
      incoming: Math.round(demand * CENTRAL_STOCK_DAYS[key].incoming),
      minThreshold: Math.round(demand * CENTRAL_STOCK_DAYS[key].min),
    };
  }));
  const centralStock: CentralStock[] = RESOURCE_KEYS.map((key) => totalStock(depotStock, key));

  const events: ActivityEvent[] = [
    { id: 'EVT-0005', kind: 'alert', title: 'Critical water risk — Tingkhong', detail: 'Projected stock below lead time. Field report FR-1041 awaiting verification.', at: hoursAgo(2.5), read: false, link: '/dashboard/verification?r=FR-1041', tone: 'critical' },
    { id: 'EVT-0004', kind: 'delivery', title: 'Delivery delayed at waterlogged road', detail: 'Medicine convoy to Tingkhong held until the water recedes.', at: hoursAgo(2), read: false, link: '/dashboard/routes', tone: 'warning' },
    { id: 'EVT-0003', kind: 'verification', title: 'New field report — Silapathar', detail: 'Fortified food packs depleted (FR-1051).', at: hoursAgo(4), read: false, link: '/dashboard/verification?r=FR-1051', tone: 'info' },
    { id: 'EVT-0002', kind: 'verification', title: 'FR-1043 verified', detail: 'Gogamukh tube-well failure confirmed.', at: hoursAgo(26), read: true, link: '/dashboard/verification?r=FR-1043', tone: 'success' },
    { id: 'EVT-0001', kind: 'system', title: 'Operating area initialised', detail: 'Four Assam districts, 12 service clusters at real localities; operational figures are simulated.', at: hoursAgo(48), read: true, tone: 'brand' },
  ];

  return { communities, centralStock, depotStock, allocations, deliveries, reports, events };
}

/** Network-wide total of the district depots' stock for one resource. */
export function totalStock(depotStock: DepotStock[], key: CentralStock['key']): CentralStock {
  const rows = depotStock.filter((d) => d.resource === key);
  return { key, available: rows.reduce((n, d) => n + d.available, 0), incoming: rows.reduce((n, d) => n + d.incoming, 0), minThreshold: rows.reduce((n, d) => n + d.minThreshold, 0) };
}
