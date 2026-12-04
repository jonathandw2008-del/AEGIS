import type { Delivery, Depot, FleetTelemetry, RoadState, Vehicle, VehicleState, WeatherObservation, Community } from '../types/index';
import { pointAlong, simulatedRoute, type LatLng } from '../utils/geo';
import { deliveryEta, deliveryRoad, routeHours } from './routeService';

/**
 * SIMULATED FLEET TELEMETRY. Positions are interpolated along the simulated route from delivery progress;
 * there is no live GPS feed. While offline, telemetry is frozen at the last synced ping and labelled CACHED.
 */

export const LOW_FUEL_PCT = 20;
export const ACTIVE_VEHICLE_STATUSES: Delivery['status'][] = ['assigned', 'in_transit', 'delayed'];

export function seedVehicleState(vehicles: Vehicle[]): Record<string, VehicleState> {
  const fuel = [82, 64, 91, 47, 38, 73, 96, 58];
  const now = new Date().toISOString();
  return Object.fromEntries(vehicles.map((v, i) => [v.id, { fuelPct: fuel[i % fuel.length], maintenance: v.id === 'v-04', odometerKm: 18_000 + i * 6_431, lastPingAt: now }]));
}

/** Simulated route polyline for a delivery, matching the map's route geometry. */
export function routePolyline(depot: Depot, community: Community, road?: RoadState): LatLng[] {
  if (road?.mode === 'air') return [depot.coordinates, community.coordinates];
  return simulatedRoute(depot.coordinates, community.coordinates, road?.bend ?? 0.18);
}

export interface TelemetryInputs {
  vehicles: Vehicle[];
  vehicleState: Record<string, VehicleState>;
  deliveries: Delivery[];
  depots: Depot[];
  communities: Community[];
  roadsByCommunity: Map<string, RoadState[]>;
  weather: Map<string, WeatherObservation>;
  offline: boolean;
}

export function buildTelemetry(inp: TelemetryInputs): FleetTelemetry[] {
  const cById = new Map(inp.communities.map((c) => [c.id, c]));
  const dById = new Map(inp.depots.map((d) => [d.id, d]));
  return inp.vehicles.map((v) => {
    const st = inp.vehicleState[v.id] ?? { fuelPct: 100, maintenance: false, odometerKm: 0, lastPingAt: new Date().toISOString() };
    const del = inp.deliveries.find((d) => d.vehicleId === v.id && ACTIVE_VEHICLE_STATUSES.includes(d.status) && cById.has(d.communityId));
    const home = dById.get(v.homeDepotId)!;
    let position: LatLng = home.coordinates;
    let etaHours: number | null = null;
    let speedKph = 0;
    let status: FleetTelemetry['status'] = 'available';
    if (del) {
      const c = cById.get(del.communityId)!;
      const depot = dById.get(del.depotId) ?? home;
      const roads = inp.roadsByCommunity.get(c.id);
      const road = deliveryRoad(del, roads, v);
      const w = inp.weather.get(c.id);
      position = del.status === 'assigned' ? depot.coordinates : pointAlong(routePolyline(depot, c, road), del.progress);
      etaHours = del.status === 'assigned' ? (road && road.status !== 'closed' ? routeHours(road, w, v.speedFactor) : null) : deliveryEta(del, road, w, v);
      const blocked = etaHours === null;
      status = del.status === 'assigned' ? 'assigned' : del.status === 'delayed' || blocked ? 'delayed' : 'en_route';
      if (status === 'en_route') speedKph = Math.round((v.mode === 'air' ? 140 : road?.status === 'restricted' ? 22 : 34) * v.speedFactor * (1 - (w?.disruption ?? 0) * 0.4));
    }
    if (st.maintenance) status = 'maintenance';
    else if (!del && st.fuelPct < LOW_FUEL_PCT) status = 'low_fuel';
    return { vehicleId: v.id, position, fuelPct: Math.round(st.fuelPct), speedKph, status, deliveryId: del?.id ?? null, etaHours, lastPingAt: st.lastPingAt, source: inp.offline ? 'CACHED' : 'SIMULATED' };
  });
}

/** Whether a vehicle can take a new job (not in maintenance, fuelled, not already on an active delivery). */
export function vehicleAvailable(t: FleetTelemetry | undefined) {
  return !!t && (t.status === 'available');
}
