/**
 * Upserts the configured operational regions (packages/core data/regions.ts) and their verified OpenStreetMap
 * district boundaries into the `regions` table. Idempotent; runs as part of `npm run db:seed`.
 */
import { REGION_DEFS } from '@aegis/core/data/regions';
import { REGION_BOUNDARIES } from '@aegis/core/data/regionBoundaries';
import type { Tx } from './client';

export async function syncRegions(tx: Tx): Promise<number> {
  for (const r of REGION_DEFS) {
    const b = REGION_BOUNDARIES.features.find((f) => f.properties.region === r.name);
    const geo = b ? JSON.stringify(b.geometry) : null;
    await tx`
      insert into regions (id, name, state, headquarters, hq, hq_source, boundary, boundary_source, active)
      values (${r.id}, ${r.name}, ${r.state}, ${r.headquarters}, ST_SetSRID(ST_MakePoint(${r.hq[1]}, ${r.hq[0]}), 4326)::geography, ${r.hqSource},
        case when ${geo}::text is null then null else ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geo}::text), 4326))::geography end, ${b ? r.boundarySource : null}, true)
      on conflict (id) do update set name = excluded.name, state = excluded.state, headquarters = excluded.headquarters, hq = excluded.hq,
        hq_source = excluded.hq_source, boundary = coalesce(excluded.boundary, regions.boundary), boundary_source = coalesce(excluded.boundary_source, regions.boundary_source),
        active = true, updated_at = now()`;
  }
  return REGION_DEFS.length;
}
