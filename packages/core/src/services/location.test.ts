import { describe, expect, it } from 'vitest';
import { buildTelemetry, seedVehicleState } from './telemetryService';
import { GPS_STALE_MINUTES, inRegion, locationQuality, regionAt } from './locationService';
import { distanceToPolylineKm } from '../utils/geo';
import { VEHICLES, DEPOTS } from '../data/depots';
import { REGION_DEFS } from '../data/regions';

const base = { vehicles: VEHICLES, deliveries: [], depots: DEPOTS, communities: [], roadsByCommunity: new Map(), weather: new Map(), offline: false };

describe('fleet GPS', () => {
  it('uses the real fix (LIVE when fresh, STALE when old) and never invents one', () => {
    const now = Date.parse('2026-12-04T12:00:00Z');
    const st = seedVehicleState(VEHICLES);
    st['v-01'] = { ...st['v-01'], gps: { lat: 27.5, lng: 94.6, recordedAt: new Date(now - 5 * 60_000).toISOString(), speedKph: 42 } };
    st['v-02'] = { ...st['v-02'], gps: { lat: 26.2, lng: 91.7, recordedAt: new Date(now - (GPS_STALE_MINUTES + 5) * 60_000).toISOString(), speedKph: 50 } };
    const t = buildTelemetry({ ...base, vehicleState: st }, now);
    const by = Object.fromEntries(t.map((x) => [x.vehicleId, x]));
    expect(by['v-01']).toMatchObject({ position: [27.5, 94.6], source: 'LIVE', positionSource: 'gps', gpsAgeMin: 5, speedKph: 42 });
    expect(by['v-02']).toMatchObject({ source: 'STALE', positionSource: 'gps', speedKph: 0 });
    expect(by['v-03']).toMatchObject({ source: 'SIMULATED', positionSource: 'simulated', gpsAgeMin: null });
    expect(buildTelemetry({ ...base, vehicleState: st, offline: true }, now).find((x) => x.vehicleId === 'v-01')!.source).toBe('CACHED');
  });
});

describe('verified locations', () => {
  it('every district headquarters lies inside its own OSM boundary', () => {
    for (const r of REGION_DEFS) {
      expect(inRegion(r.name, r.hq)).toBe(true);
      expect(regionAt(r.hq)).toBe(r.name);
    }
  });
  it('classifies report positions', () => {
    const at = new Date().toISOString();
    expect(locationQuality('Dhemaji', undefined)).toBe('locality');
    expect(locationQuality('Dhemaji', { lat: 27.4764, lng: 94.563, capturedAt: at, source: 'device_gps' })).toBe('device_gps');
    expect(locationQuality('Dhemaji', { lat: 26.18, lng: 91.75, capturedAt: at, source: 'device_gps' })).toBe('device_gps_outside');
  });
  it('measures distance to a route polyline', () => {
    const line: [number, number][] = [[27.0, 94.0], [27.0, 94.1]];
    expect(distanceToPolylineKm([27.0, 94.05], line)).toBeLessThan(0.01);
    expect(distanceToPolylineKm([27.01, 94.05], line)).toBeCloseTo(1.1, 1);
  });
});
