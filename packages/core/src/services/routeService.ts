import type { Delivery, Priority, ResourceKey, RoadState, RouteOption, Vehicle, WeatherObservation } from '../types/index';
import { UNIT_WEIGHT_KG } from '../data/environment';

/**
 * RULE-BASED ROUTE OPTIMISER. Lower score = better. Every penalty is listed so the choice is explainable.
 *   hours  = base hours × status factor × condition factor × weather factor ÷ vehicle speed
 *   score  = hours + restriction + forecast-closure + weather + condition + air-cost penalties
 * Closed routes and routes with no suitable vehicle are infeasible.
 */

export const cargoKg = (resource: ResourceKey, qty: number) => Math.round(qty * (UNIT_WEIGHT_KG[resource] ?? 1));

export interface RouteContext {
  weather?: WeatherObservation;
  cargoKg?: number;
  priority?: Priority;
  /** Vehicles that could be used (available or already on this job). Omit to ignore fleet constraints. */
  vehicles?: Vehicle[];
  /** Force a specific vehicle (e.g. delivery already has one assigned). */
  vehicle?: Vehicle | null;
}

export function routeHours(road: RoadState, weather?: WeatherObservation, speedFactor = 1) {
  const statusF = road.status === 'restricted' ? 1.4 : 1;
  const condF = road.mode === 'air' ? 1 : 1 + (100 - road.condition) / 250;
  const wxF = 1 + (weather?.disruption ?? 0) * (road.mode === 'air' ? 0.3 : 0.35);
  return +((road.baseHours * statusF * condF * wxF) / speedFactor).toFixed(1);
}

export function routeOptions(roads: RoadState[], ctx: RouteContext = {}): RouteOption[] {
  const kg = ctx.cargoKg ?? 0;
  const urgent = ctx.priority === 'critical' || ctx.priority === 'high';
  const opts = roads.map((road): RouteOption => {
    const penalties: RouteOption['penalties'] = [];
    let infeasibleReason: string | undefined;
    const fleet = ctx.vehicle ? [ctx.vehicle] : ctx.vehicles;
    const suitable = fleet?.filter((v) => v.mode === road.mode) ?? null;
    const best = suitable?.length ? suitable.reduce((a, b) => (b.capacityKg > a.capacityKg ? b : a)) : null;
    const hours = routeHours(road, ctx.weather, best?.speedFactor ?? 1);

    if (road.status === 'closed') infeasibleReason = road.reasons[0] ?? 'Route closed';
    else if (suitable && !suitable.length) infeasibleReason = ctx.vehicle ? `Assigned ${ctx.vehicle.type.toLowerCase()} cannot use ${road.mode === 'air' ? 'an air corridor' : 'a road'}` : `No available ${road.mode === 'air' ? 'aircraft' : 'road vehicle'}`;
    else if (road.mode === 'air' && best && kg > best.capacityKg * 3) infeasibleReason = `Cargo ${kg.toLocaleString()} kg exceeds air capacity (${best.capacityKg} kg × 3 sorties)`;

    if (road.status === 'restricted') penalties.push({ label: 'Restricted route', value: 2 });
    if (road.forecastStatus === 'closed' && road.status !== 'closed') penalties.push({ label: 'Forecast closure within 3 days', value: 4 });
    else if (road.forecastStatus === 'restricted' && road.status === 'open') penalties.push({ label: 'Forecast restriction', value: 1 });
    if (ctx.weather && ctx.weather.disruption > 0.1) penalties.push({ label: 'Weather disruption', value: +(ctx.weather.disruption * (road.mode === 'air' ? 8 : 5)).toFixed(1) });
    if (road.mode === 'road' && road.condition < 70) penalties.push({ label: 'Road condition', value: +((70 - road.condition) / 10).toFixed(1) });
    if (road.mode === 'air') penalties.push({ label: urgent ? 'Air asset cost (urgent)' : 'Air asset cost', value: urgent ? 3 : 8 });
    if (best && kg > best.capacityKg) {
      const trips = Math.ceil(kg / best.capacityKg);
      penalties.push({ label: `${trips} trips needed (${best.capacityKg.toLocaleString()} kg max)`, value: +(hours * (trips - 1) * 0.5).toFixed(1) });
    }
    const score = +(hours + penalties.reduce((s, p) => s + p.value, 0)).toFixed(1);
    return { road, feasible: !infeasibleReason, hours, score, penalties, infeasibleReason, recommended: false };
  });
  const sorted = opts.sort((a, b) => (a.feasible === b.feasible ? a.score - b.score : a.feasible ? -1 : 1));
  if (sorted[0]?.feasible) sorted[0].recommended = true;
  return sorted;
}

/** Best route ignoring fleet availability — used for lead-time estimates in forecasting. */
export function bestRoute(roads: RoadState[], weather?: WeatherObservation): RouteOption | null {
  const opts = routeOptions(roads.filter((r) => r.mode === 'road'), { weather });
  if (opts[0]?.feasible) return opts[0];
  const air = routeOptions(roads.filter((r) => r.mode === 'air'), { weather, priority: 'critical' });
  return air[0]?.feasible ? air[0] : null;
}

/** Route a delivery is using: explicit routeId, otherwise the primary road. */
export function deliveryRoad(d: Delivery, roads: RoadState[] | undefined, vehicle?: Vehicle | null) {
  if (!roads?.length) return undefined;
  if (d.routeId) return roads.find((r) => r.id === d.routeId);
  if (vehicle?.mode === 'air') return roads.find((r) => r.mode === 'air');
  return roads.find((r) => r.kind === 'primary');
}

/** Remaining ETA (hours) for an active delivery on its current route; null if the route is blocked. */
export function deliveryEta(d: Delivery, road: RoadState | undefined, weather?: WeatherObservation, vehicle?: Vehicle | null): number | null {
  if (!road) return d.etaHours * (1 - d.progress);
  if (road.status === 'closed') return null;
  return +(routeHours(road, weather, vehicle?.speedFactor ?? 1) * (1 - d.progress)).toFixed(1);
}
