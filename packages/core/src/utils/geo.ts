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
