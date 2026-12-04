import type { Coefficients, Community, DemographicGroup, ResourceKey } from '../types/index';

const KEYS: ResourceKey[] = ['food', 'water', 'medicine', 'medical', 'hygiene', 'fuel', 'emergency', 'nutrition'];

export function groupCounts(c: Pick<Community, 'ageGroups' | 'needGroups'>): Record<DemographicGroup, number> {
  return { ...c.ageGroups, ...c.needGroups };
}

/**
 * Population-aware daily requirement.
 * demand[r] = Σ_groups count(group) × coefficient(group, r)
 * Age groups give the base requirement; need groups add on top of it.
 */
export function computeDailyDemand(c: Pick<Community, 'ageGroups' | 'needGroups'>, coeffs: Coefficients): Record<ResourceKey, number> {
  const counts = groupCounts(c);
  const out = Object.fromEntries(KEYS.map((k) => [k, 0])) as Record<ResourceKey, number>;
  (Object.keys(counts) as DemographicGroup[]).forEach((g) => {
    const row = coeffs[g];
    if (!row) return;
    KEYS.forEach((k) => (out[k] += counts[g] * (row[k] ?? 0)));
  });
  return out;
}

/** Per-group breakdown of demand for one resource (to explain where a requirement comes from). */
export function demandBreakdown(c: Pick<Community, 'ageGroups' | 'needGroups'>, coeffs: Coefficients, resource: ResourceKey) {
  const counts = groupCounts(c);
  return (Object.keys(counts) as DemographicGroup[])
    .map((g) => ({ group: g, count: counts[g], perPerson: coeffs[g][resource], total: counts[g] * coeffs[g][resource] }))
    .filter((r) => r.total > 0);
}

/** Uniform-population baseline: every person treated as an "adult" (what naïve planning does). */
export function naiveDemand(c: Pick<Community, 'population'>, coeffs: Coefficients): Record<ResourceKey, number> {
  const out = {} as Record<ResourceKey, number>;
  KEYS.forEach((k) => (out[k] = c.population * coeffs.adults[k]));
  return out;
}

/**
 * Vulnerability index (0–100), demo weighting.
 * Weighted share of vulnerable groups relative to population, scaled and capped.
 */
export const VULNERABILITY_WEIGHTS: Record<DemographicGroup, number> = {
  children: 0.5, adults: 0, elderly: 0.8, pregnant: 1, chronic: 1, medication: 0.6, disability: 1.2, specialDiet: 0.4,
};

export function vulnerabilityIndex(c: Community): number {
  if (c.population <= 0) return 0;
  const counts = groupCounts(c);
  const weighted = (Object.keys(counts) as DemographicGroup[]).reduce((s, g) => s + counts[g] * VULNERABILITY_WEIGHTS[g], 0);
  return Math.min(100, Math.round((weighted / c.population) * 120));
}

/** Validates the demographic invariants (age groups sum to population; need groups ≤ population). */
export function validateDemographics(c: Pick<Community, 'population' | 'ageGroups' | 'needGroups'>): string[] {
  const errs: string[] = [];
  const sum = c.ageGroups.children + c.ageGroups.adults + c.ageGroups.elderly;
  if (sum !== c.population) errs.push(`Age groups total ${sum.toLocaleString()} but population is ${c.population.toLocaleString()}.`);
  Object.entries(c.needGroups).forEach(([k, v]) => {
    if (v < 0) errs.push(`${k} cannot be negative.`);
    if (v > c.population) errs.push(`${k} exceeds population.`);
  });
  if (c.needGroups.pregnant > c.ageGroups.adults) errs.push('Pregnant individuals cannot exceed adults.');
  return errs;
}
