import type { Allocation, CommunityAssessment, Delivery, DeliveryStatus, ResourceCategory, ResourceKey } from '../types/index';
import { inRange } from '../utils/dates';

export interface AnalyticsFilters {
  from: string | null;
  to: string | null;
  communityId: string | 'all';
  resource: ResourceKey | 'all';
  status: DeliveryStatus | 'all';
}

/**
 * Impact metrics are computed from the live allocation & delivery records.
 * "Supply-days" = quantity ÷ that community's modelled daily demand for the resource,
 * which makes kg, litres and doses comparable.
 */
export function computeAnalytics(
  assessments: CommunityAssessment[],
  allocations: Allocation[],
  deliveries: Delivery[],
  categories: ResourceCategory[],
  f: AnalyticsFilters,
) {
  const aMap = new Map(assessments.map((a) => [a.community.id, a]));
  const allocById = new Map(allocations.map((a) => [a.id, a]));
  const supplyDays = (d: Delivery) => {
    const dd = aMap.get(d.communityId)?.dailyDemand[d.resource] ?? 0;
    return dd > 0 ? d.quantity / dd : 0;
  };

  const filtered = deliveries.filter(
    (d) =>
      inRange(d.createdAt, f.from, f.to) &&
      (f.communityId === 'all' || d.communityId === f.communityId) &&
      (f.resource === 'all' || d.resource === f.resource) &&
      (f.status === 'all' || d.status === f.status),
  );
  const completed = filtered.filter((d) => d.status === 'completed');
  const reachedIds = new Set(completed.map((d) => d.communityId));
  const populationReached = [...reachedIds].reduce((s, id) => s + (aMap.get(id)?.community.population ?? 0), 0);
  const totalSupplyDays = completed.reduce((s, d) => s + supplyDays(d), 0);
  const mitigated = completed.filter((d) => {
    const r = allocById.get(d.allocationId)?.riskAtAllocation;
    return r === 'critical' || r === 'warning';
  });
  const criticalSupported = new Set(completed.filter((d) => allocById.get(d.allocationId)?.riskAtAllocation === 'critical').map((d) => d.communityId));
  const targeted = filtered.filter((d) => {
    const r = allocById.get(d.allocationId)?.riskAtAllocation;
    return r === 'critical' || r === 'warning';
  });
  const efficiency = filtered.length ? targeted.length / filtered.length : 0;
  const onTime = completed.filter((d) => !d.history.some((h) => h.status === 'delayed')).length;

  const byCategory = categories.map((c) => {
    const ds = completed.filter((d) => d.resource === c.key);
    return { name: c.shortName, key: c.key, supplyDays: Math.round(ds.reduce((s, d) => s + supplyDays(d), 0)), deliveries: ds.length, quantity: ds.reduce((s, d) => s + d.quantity, 0), unit: c.unit };
  });

  const byLocation = assessments.map((a) => {
    const ds = completed.filter((d) => d.communityId === a.community.id);
    const sd = ds.reduce((s, d) => s + supplyDays(d), 0);
    return {
      id: a.community.id,
      name: a.community.name,
      supplyDays: Math.round(sd),
      deliveries: ds.length,
      population: a.community.population,
      vulnerability: a.vulnerability,
      reached: reachedIds.has(a.community.id) ? a.community.population : 0,
      perThousand: +(sd / (a.community.population / 1000)).toFixed(1),
    };
  }).filter((r) => f.communityId === 'all' || r.id === f.communityId);

  // Monthly series: last 6 calendar months
  const months: { key: string; label: string; allocations: number; completed: number; critical: number; warning: number; delayed: number }[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString('en-GB', { month: 'short' }), allocations: 0, completed: 0, critical: 0, warning: 0, delayed: 0 });
  }
  const mKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}`; };
  filtered.forEach((d) => {
    const m = months.find((x) => x.key === mKey(d.createdAt));
    if (!m) return;
    m.allocations += 1;
    if (d.status === 'completed') m.completed += 1;
    if (d.history.some((h) => h.status === 'delayed')) m.delayed += 1;
    const r = allocById.get(d.allocationId)?.riskAtAllocation;
    if (r === 'critical') m.critical += 1;
    if (r === 'warning') m.warning += 1;
  });

  const statusCounts = (['pending', 'assigned', 'in_transit', 'delayed', 'completed'] as DeliveryStatus[]).map((s) => ({
    status: s, count: filtered.filter((d) => d.status === s).length,
  }));

  return {
    filtered,
    kpis: {
      populationReached,
      supplyDays: Math.round(totalSupplyDays),
      mitigated: mitigated.length,
      deliveriesCompleted: completed.length,
      efficiency,
      criticalSupported: criticalSupported.size,
      onTimeRate: completed.length ? onTime / completed.length : 0,
    },
    byCategory,
    byLocation,
    months,
    statusCounts,
  };
}
