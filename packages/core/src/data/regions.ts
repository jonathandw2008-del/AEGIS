import type { Region } from '../types/index';

/**
 * AEGIS operational regions: four districts of Assam, India.
 *
 * Headquarters coordinates are the OpenStreetMap place nodes for each headquarters town (© OpenStreetMap
 * contributors, ODbL); district boundaries are in ./regionBoundaries.ts. Nothing here is invented.
 *
 * To add a region: add its name to the `Region` union (types/index.ts), add an entry below, add its OSM boundary to
 * regionBoundaries.ts, then run `npm run db:seed` (regions are upserted into the `regions` table).
 */
export interface RegionDef {
  /** Stable id (slug). */
  id: string;
  /** District name, also the zone key used for operator assignment and row-level security. */
  name: Region;
  state: string;
  headquarters: string;
  /** Headquarters [lat, lng]. */
  hq: [number, number];
  /** OSM node of the headquarters place. */
  hqSource: string;
  /** OSM relation of the district boundary. */
  boundarySource: string;
}

export const REGION_DEFS: RegionDef[] = [
  { id: 'kamrup-metropolitan', name: 'Kamrup Metropolitan', state: 'Assam', headquarters: 'Guwahati', hq: [26.1805978, 91.753943], hqSource: 'osm:node/566672802', boundarySource: 'osm:relation/9521878' },
  { id: 'dibrugarh', name: 'Dibrugarh', state: 'Assam', headquarters: 'Dibrugarh', hq: [27.4844597, 94.9019447], hqSource: 'osm:node/299448214', boundarySource: 'osm:relation/2026441' },
  { id: 'dhemaji', name: 'Dhemaji', state: 'Assam', headquarters: 'Dhemaji', hq: [27.4763797, 94.5629622], hqSource: 'osm:node/1437215871', boundarySource: 'osm:relation/2026407' },
  { id: 'barpeta', name: 'Barpeta', state: 'Assam', headquarters: 'Barpeta', hq: [26.3257824, 91.0075712], hqSource: 'osm:node/245746325', boundarySource: 'osm:relation/1791158' },
];

export const REGION_NAMES = REGION_DEFS.map((r) => r.name) as [Region, ...Region[]];
export const REGION_BY_NAME = new Map(REGION_DEFS.map((r) => [r.name, r]));

/** Map framing for the operating area: bounding box of the four districts with a margin. */
export const OPERATING_AREA = { center: [26.85, 93.1] as [number, number], bounds: [[25.9, 90.5], [28.0, 95.7]] as [[number, number], [number, number]] };
