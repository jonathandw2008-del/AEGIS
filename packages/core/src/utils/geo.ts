export type LatLng = [number, number];

export function haversineKm([lat1, lon1]: LatLng, [lat2, lon2]: LatLng) {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Simulated road geometry: a gently curved polyline between two points (deterministic). */
export function simulatedRoute(a: LatLng, b: LatLng, bend = 0.18, steps = 24): LatLng[] {
  const [x1, y1] = a;
  const [x2, y2] = b;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const cx = mx - dy * bend;
  const cy = my + dx * bend;
  const pts: LatLng[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const wobble = Math.sin(t * Math.PI * 3) * 0.012 * (1 - Math.abs(0.5 - t) * 2);
    const lat = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * cx + t ** 2 * x2 + wobble;
    const lng = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * cy + t ** 2 * y2 - wobble;
    pts.push([lat, lng]);
  }
  return pts;
}

export function pointAlong(points: LatLng[], t: number): LatLng {
  if (points.length === 0) return [0, 0];
  const clamped = Math.max(0, Math.min(1, t));
  const idx = clamped * (points.length - 1);
  const i = Math.floor(idx);
  const f = idx - i;
  const p = points[i];
  const q = points[Math.min(i + 1, points.length - 1)];
  return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
}

/** Ray-casting point-in-polygon for GeoJSON rings ([lng, lat] order); holes after the first ring are excluded. */
export function pointInMultiPolygon([lat, lng]: LatLng, polygons: number[][][][]): boolean {
  const inRing = (ring: number[][]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return polygons.some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}

/** Approximate distance (km) from a point to a polyline (equirectangular projection; fine at district scale). */
export function distanceToPolylineKm(p: LatLng, line: LatLng[]): number {
  if (!line.length) return Infinity;
  const k = Math.cos((p[0] * Math.PI) / 180);
  const xy = ([la, ln]: LatLng) => [ln * k * 111.32, la * 110.57] as const;
  const [px, py] = xy(p);
  let best = Infinity;
  for (let i = 0; i < line.length; i++) {
    const [ax, ay] = xy(line[i]);
    const [bx, by] = xy(line[Math.min(i + 1, line.length - 1)]);
    const dx = bx - ax, dy = by - ay;
    const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}
