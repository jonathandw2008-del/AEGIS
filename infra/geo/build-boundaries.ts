/**
 * Builds packages/core/src/data/regionBoundaries.ts from OpenStreetMap district boundaries.
 *
 *   npx tsx infra/geo/build-boundaries.ts --fetch            # download from Nominatim (needs network), then build
 *   npx tsx infra/geo/build-boundaries.ts --from <dir>       # build from previously downloaded files (<dir>/<relation>.json)
 *
 * Each region's OSM relation id comes from its `boundarySource` in packages/core/src/data/regions.ts. Downloads use the
 * Nominatim lookup API with server-side simplification (polygon_threshold 0.003°) and a generic User-Agent; no personal
 * data is sent. Coordinates are rounded to 5 decimals. See infra/geo/fetch-boundaries.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REGION_DEFS } from '../../packages/core/src/data/regions';

const OUT = path.resolve(import.meta.dirname, '../../packages/core/src/data/regionBoundaries.ts');
const args = process.argv.slice(2);
const fromDir = args.includes('--from') ? path.resolve(args[args.indexOf('--from') + 1]) : null;
const fetchMode = args.includes('--fetch');
if (!fromDir && !fetchMode) { console.error('Usage: build-boundaries.ts --fetch | --from <dir>'); process.exit(1); }

type Geometry = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
const round = (n: number) => Number(n.toFixed(5));
const relationOf = (src: string | undefined) => Number(/relation\/(\d+)/.exec(src ?? '')?.[1]);

async function load(relation: number): Promise<Geometry> {
  let body: unknown;
  if (fromDir) body = JSON.parse(fs.readFileSync(path.join(fromDir, `${relation}.json`), 'utf8'));
  else {
    const url = `https://nominatim.openstreetmap.org/lookup?osm_ids=R${relation}&format=geojson&polygon_geojson=1&polygon_threshold=0.003`;
    const res = await fetch(url, { headers: { 'User-Agent': 'aegis-geodata-setup/1.0' } });
    if (!res.ok) throw new Error(`Nominatim ${res.status} for relation ${relation}`);
    body = await res.json();
    await new Promise((r) => setTimeout(r, 1100)); // Nominatim usage policy: at most 1 request per second
  }
  const f = (body as { features?: { properties: { osm_type: string; osm_id: number }; geometry: Geometry }[] }).features?.[0];
  if (!f || f.properties.osm_type !== 'relation' || f.properties.osm_id !== relation) throw new Error(`relation ${relation}: unexpected response`);
  if (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon') throw new Error(`relation ${relation}: ${f.geometry.type} is not a polygon`);
  return f.geometry;
}

const features = [];
for (const def of REGION_DEFS) {
  const relation = relationOf(def.boundarySource);
  if (!relation) throw new Error(`${def.name}: boundarySource must be "osm:relation/<id>"`);
  const g = await load(relation);
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const coordinates = polys.map((poly) => poly.map((ring) => ring.map(([x, y]) => [round(x), round(y)])));
  features.push({ type: 'Feature', properties: { region: def.name, osmRelation: relation }, geometry: { type: 'MultiPolygon', coordinates } });
  console.log(`${def.name}: relation ${relation}, ${coordinates.reduce((n, p) => n + p[0].length, 0)} outer-ring points`);
}

const today = new Date().toISOString().slice(0, 10);
const header = `/**
 * District boundaries for the AEGIS operational regions (GENERATED — do not edit by hand).
 * Source: OpenStreetMap administrative boundary relations (admin level: state_district), fetched through Nominatim
 * on ${today} and simplified (polygon_threshold 0.003°, about 300 m), coordinates rounded to 5 decimals.
 * © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright
 * Relations: ${features.map((f) => `${f.properties.region} ${f.properties.osmRelation}`).join(' · ')}
 * (Barpeta reflects the 2020 separation of Bajali district.) Regenerate with infra/geo/fetch-boundaries.md.
 */
import type { Region } from '../types/index';

export interface RegionBoundaryFeature {
  type: 'Feature';
  properties: { region: Region; osmRelation: number };
  geometry: { type: 'MultiPolygon'; coordinates: number[][][][] };
}
export interface RegionBoundaryCollection { type: 'FeatureCollection'; features: RegionBoundaryFeature[] }

export const REGION_BOUNDARIES: RegionBoundaryCollection = `;
fs.writeFileSync(OUT, `${header}${JSON.stringify({ type: 'FeatureCollection', features })};\n`);
console.log(`wrote ${path.relative(process.cwd(), OUT)}`);
