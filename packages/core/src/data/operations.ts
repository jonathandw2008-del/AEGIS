import type { Allocation, Community, Delivery, DeliveryStatus, Priority, ResourceKey, RiskLevel } from '../types/index';
import { DEFAULT_COEFFICIENTS, RESOURCE_KEYS } from './resources';
import { VEHICLES } from './depots';
import { computeDailyDemand } from '../services/populationService';
import { mulberry32, pick } from '../utils/random';
import { DAY_MS, hoursAgo } from '../utils/dates';

/**
 * Builds a deterministic operational history (≈6 months of completed deliveries)
 * plus a handful of active deliveries. All records reference real community IDs,
 * so analytics, routes and reports stay consistent with each other.
 */
export function createOperations(communities: Community[]): { allocations: Allocation[]; deliveries: Delivery[] } {
  const rand = mulberry32(20261204);
  const allocations: Allocation[] = [];
  const deliveries: Delivery[] = [];
  let aSeq = 2001;
  let dSeq = 3001;
  const now = Date.now();

  const add = (
    c: Community,
    resource: ResourceKey,
    days: number,
    createdAt: number,
    status: DeliveryStatus,
    opts: { priority: Priority; risk: RiskLevel; vehicleId: string | null; progress: number; notes: string },
  ) => {
    const demand = computeDailyDemand(c, DEFAULT_COEFFICIENTS)[resource];
    const quantity = Math.max(10, Math.round((demand * days) / 10) * 10);
    const aId = `AL-${aSeq++}`;
    const dId = `DL-${dSeq++}`;
    const created = new Date(createdAt).toISOString();
    const completedAt = status === 'completed' ? new Date(createdAt + c.leadTimeDays * DAY_MS).toISOString() : null;
    const history: Delivery['history'] = [{ status: 'pending', at: created, note: 'Delivery created from allocation' }];
    if (status !== 'pending') history.push({ status: 'assigned', at: new Date(createdAt + 2 * 3600_000).toISOString(), note: 'Vehicle assigned' });
    if (['in_transit', 'delayed', 'completed'].includes(status)) history.push({ status: 'in_transit', at: new Date(createdAt + 5 * 3600_000).toISOString(), note: 'Departed depot' });
    if (status === 'delayed') history.push({ status: 'delayed', at: hoursAgo(2), note: opts.notes });
    if (status === 'completed') history.push({ status: 'completed', at: completedAt!, note: 'Received and countersigned' });

    allocations.push({
      id: aId,
      communityId: c.id,
      resource,
      quantity,
      priority: opts.priority,
      score: opts.priority === 'critical' ? 82 : opts.priority === 'high' ? 66 : opts.priority === 'medium' ? 48 : 30,
      status: status === 'completed' ? 'delivered' : status === 'pending' ? 'scheduled' : 'dispatched',
      createdAt: created,
      createdBy: 'Operations desk',
      deliveryId: dId,
      riskAtAllocation: opts.risk,
      rationale: 'Historical allocation (demo seed)',
    });
    deliveries.push({
      id: dId,
      allocationId: aId,
      communityId: c.id,
      depotId: c.depotId,
      resource,
      quantity,
      vehicleId: opts.vehicleId,
      status,
      priority: opts.priority,
      createdAt: created,
      completedAt,
      progress: status === 'completed' ? 1 : opts.progress,
      etaHours: c.travelHours,
      notes: opts.notes,
      history,
    });
  };

  // Historical completed deliveries — roughly 180 days back, newest last.
  const riskPool: RiskLevel[] = ['critical', 'critical', 'warning', 'warning', 'warning', 'stable', 'stable'];
  for (let day = 178; day >= 4; day -= 1) {
    if (rand() > 0.42) continue;
    const c = pick(rand, communities);
    const resource = pick(rand, RESOURCE_KEYS);
    const risk = pick(rand, riskPool);
    const priority: Priority = risk === 'critical' ? 'critical' : risk === 'warning' ? (rand() > 0.5 ? 'high' : 'medium') : 'low';
    const local = VEHICLES.filter((v) => v.homeDepotId === c.depotId);
    const vehicle = pick(rand, local.length ? local : VEHICLES).id;
    add(c, resource, 5 + Math.floor(rand() * 9), now - day * DAY_MS - Math.floor(rand() * 10) * 3600_000, 'completed', {
      priority, risk, vehicleId: vehicle, progress: 1, notes: 'Delivered without incident.',
    });
  }

  const byId = (id: string) => communities.find((c) => c.id === id)!;
  // Active deliveries
  add(byId('c-gogamukh'), 'water', 6, now - 20 * 3600_000, 'in_transit', { priority: 'critical', risk: 'critical', vehicleId: 'v-01', progress: 0.55, notes: 'Water tanker convoy; Jiadhal bridge passable.' });
  add(byId('c-tingkhong'), 'medicine', 7, now - 30 * 3600_000, 'delayed', { priority: 'critical', risk: 'critical', vehicleId: 'v-05', progress: 0.42, notes: 'Held at a waterlogged section awaiting the water to recede.' });
  add(byId('c-naharkatia'), 'fuel', 6, now - 6 * 3600_000, 'assigned', { priority: 'high', risk: 'critical', vehicleId: 'v-06', progress: 0, notes: 'Light vehicle only — partial lane blockage on the embankment road.' });
  add(byId('c-sarthebari'), 'food', 5, now - 3 * 3600_000, 'pending', { priority: 'high', risk: 'warning', vehicleId: null, progress: 0, notes: 'Awaiting vehicle availability.' });
  add(byId('c-howly'), 'medicine', 5, now - 9 * 3600_000, 'in_transit', { priority: 'medium', risk: 'warning', vehicleId: 'v-03', progress: 0.25, notes: 'Scheduled resupply.' });
  add(byId('c-jonai'), 'medical', 4, now - 5 * 3600_000, 'assigned', { priority: 'high', risk: 'warning', vehicleId: 'v-07', progress: 0, notes: 'Drone sortie scheduled at first light.' });

  // Newest first, matching how new records are prepended by the store.
  const byNewest = <T extends { createdAt: string }>(a: T, b: T) => +new Date(b.createdAt) - +new Date(a.createdAt);
  return { allocations: allocations.sort(byNewest), deliveries: deliveries.sort(byNewest) };
}
