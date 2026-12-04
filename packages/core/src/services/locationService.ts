import type { Region, ReportLocation } from '../types/index';
import { REGION_BOUNDARIES } from '../data/regionBoundaries';
import { pointInMultiPolygon, type LatLng } from '../utils/geo';

/** Whether a point lies inside a district's verified OpenStreetMap boundary. */
export function inRegion(region: Region, p: LatLng): boolean {
  const f = REGION_BOUNDARIES.features.find((x) => x.properties.region === region);
  return !!f && pointInMultiPolygon(p, f.geometry.coordinates);
}

/** The district (of the four operational districts) containing a point, if any. */
export function regionAt(p: LatLng): Region | null {
  return REGION_BOUNDARIES.features.find((f) => pointInMultiPolygon(p, f.geometry.coordinates))?.properties.region ?? null;
}

export type LocationQuality = 'device_gps' | 'device_gps_outside' | 'locality';

/**
 * How trustworthy a field report's position is:
 *   device_gps          — captured from the reporting device's GPS and inside the report's district (verified location)
 *   device_gps_outside  — device GPS, but outside the district boundary (unverified: check before acting)
 *   locality            — no device fix; the report is placed at its locality's OSM coordinates (approximate)
 */
export function locationQuality(region: Region, loc: ReportLocation | undefined): LocationQuality {
  if (!loc) return 'locality';
  return inRegion(region, [loc.lat, loc.lng]) ? 'device_gps' : 'device_gps_outside';
}

/** GPS fixes older than this are shown as STALE. */
export const GPS_STALE_MINUTES = 15;
