import type { CentralStock, CommunityAssessment, DepotStock, Priority, Recommendation, ResourceCategory, ResourceKey, RiskFactor, Thresholds } from '../types/index';

/**
 * TRANSPARENT ALLOCATION ENGINE
 * 1. required   = max(0, daily demand × target coverage days − stock − incoming)
 * 2. priority   = forecast risk score (stock urgency, vulnerability, criticality, access, verified reports)
 *                 + small boost for share of demand coming from vulnerable groups
 * 3. Each community draws on the district depot that serves it. If the requirement at a depot exceeds its available
 *    stock, that stock is shared in proportion to (priority² × required) — urgency-weighted, never by population alone.
 *    (Without per-depot stock the network total is used as a single pool.)
 */
export function priorityLevel(score: number): Priority {
  if (score >= 68) return 'critical';
  if (score >= 52) return 'high';
  if (score >= 35) return 'medium';
  return 'low';
}

export function buildRecommendations(
  assessments: CommunityAssessment[],
  centralStock: CentralStock[],
  categories: ResourceCategory[],
  thresholds: Thresholds,
  depotStock: DepotStock[] = [],
): Recommendation[] {
  const recs: Recommendation[] = [];
  const perDepot = depotStock.length > 0;
  categories.filter((c) => c.enabled).forEach((cat) => {
    const pools = perDepot
      ? [...new Set(assessments.map((a) => a.community.depotId))].map((depotId) => ({ members: assessments.filter((a) => a.community.depotId === depotId), available: depotStock.find((d) => d.depotId === depotId && d.resource === cat.key)?.available ?? 0, label: 'district depot stock' }))
      : [{ members: assessments, available: centralStock.find((s) => s.key === cat.key)?.available ?? 0, label: 'central stock' }];
    pools.forEach(({ members, available, label }) => {
    const needs = members
      .map((a) => {
        const f = a.forecasts[cat.key];
        if (!f) return null;
        const required = Math.max(0, Math.round(f.dailyDemand * thresholds.targetCoverageDays - f.stock - f.incoming));
        return { a, f, required };
      })
      .filter((x): x is NonNullable<typeof x> => !!x && x.required > 0);

    const totalRequired = needs.reduce((s, n) => s + n.required, 0);
    const weights = needs.map((n) => (n.f.riskScore / 100) ** 2 * n.required);
    const totalWeight = weights.reduce((s, w) => s + w, 0) || 1;

    needs.forEach((n, i) => {
      const share = totalRequired <= available ? n.required : Math.floor((available * weights[i]) / totalWeight);
      const recommended = Math.min(n.required, share);
      const factors: RiskFactor[] = n.f.factors;
      const top = [...factors].sort((x, y) => y.contribution - x.contribution).slice(0, 2);
      const reason = [
        `${n.f.daysRemaining < 999 ? n.f.daysRemaining.toFixed(1) : '999+'} days of ${cat.shortName.toLowerCase()} cover against a ${n.a.effectiveLeadTime}-day effective lead time${n.a.isolated ? ' (all routes closed)' : ''}`,
        n.a.environment.value >= 0.3 ? `environmental pressure: ${n.a.environment.reasons.slice(0, 1).join('').toLowerCase()}` : '',
        `driven mostly by ${top.map((t) => t.label.toLowerCase()).join(' and ')}`,
        totalRequired > available ? `${label} is constrained (${Math.round((available / totalRequired) * 100)}% of need), so share is urgency-weighted` : `sufficient ${label} to meet full requirement`,
      ].filter(Boolean).join('; ');
      recs.push({
        id: `${n.a.community.id}:${cat.key}`,
        communityId: n.a.community.id,
        resource: cat.key as ResourceKey,
        required: n.required,
        available,
        recommended,
        score: n.f.riskScore,
        priority: priorityLevel(n.f.riskScore),
        factors,
        reason: reason.charAt(0).toUpperCase() + reason.slice(1) + '.',
        risk: n.f.risk,
      });
    });
    });
  });
  return recs.sort((a, b) => b.score - a.score);
}

/** Simple vehicle suggestion by access level and priority (demo heuristic). */
export function suggestVehicleType(access: string, priority: Priority, resource: ResourceKey): string {
  if (priority === 'critical' && access === 'severe') return resource === 'medicine' ? 'Cargo drone' : 'Helicopter';
  if (access === 'severe' || access === 'poor') return '4x4 utility';
  return priority === 'critical' ? 'Light truck' : 'Heavy truck';
}
