# District boundaries: sources and regeneration

`packages/core/src/data/regionBoundaries.ts` is generated from OpenStreetMap. Do not edit it by hand.

## Sources

| District | Boundary: OSM relation | Headquarters: OSM node | HQ coordinates (lat, lng) |
|---|---|---|---|
| Kamrup Metropolitan | [9521878](https://www.openstreetmap.org/relation/9521878) | Guwahati [566672802](https://www.openstreetmap.org/node/566672802) | 26.1805978, 91.753943 |
| Dibrugarh | [2026441](https://www.openstreetmap.org/relation/2026441) | Dibrugarh [299448214](https://www.openstreetmap.org/node/299448214) | 27.4844597, 94.9019447 |
| Dhemaji | [2026407](https://www.openstreetmap.org/relation/2026407) | Dhemaji [1437215871](https://www.openstreetmap.org/node/1437215871) | 27.4763797, 94.5629622 |
| Barpeta | [1791158](https://www.openstreetmap.org/relation/1791158) | Barpeta [245746325](https://www.openstreetmap.org/node/245746325) | 26.3257824, 91.0075712 |

- The relation ids and HQ points are configured in `packages/core/src/data/regions.ts` (`boundarySource`, `hq`, `hqSource`).
- Barpeta is the post-2020 district. Bajali (relation 16704179) was separated from it and is not part of AEGIS.
- Service-cluster localities (`packages/core/src/data/communities.ts`, `osm` field) are OSM place nodes. Every one was checked to lie inside its district polygon, both in the build step and in PostGIS with `ST_Covers`.
- Licence: © OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright). The attribution is shown on every map.

## Accuracy

- Polygons are simplified on the server (Nominatim `polygon_threshold=0.003`, about 300 m) and rounded to 5 decimals. That is enough for district-level display and PostGIS containment checks. They are not survey boundaries.
- PostGIS areas of the simplified polygons:

  | District | Area |
  |---|---|
  | Kamrup Metropolitan | 996 km² |
  | Dibrugarh | 3,393 km² |
  | Dhemaji | 2,512 km² |
  | Barpeta | 1,873 km² |

- The Dhemaji relation is smaller than the commonly cited census area. Treat OSM as the source of record for the map only.

## Regenerate

```bash
npx tsx infra/geo/build-boundaries.ts --fetch      # Nominatim lookup, 1 request/second, generic User-Agent
npm run db:seed                                    # loads the boundaries into the regions table (PostGIS)
```

To build from files you downloaded earlier, save each response as `<relation>.json`, then run:

```bash
npx tsx infra/geo/build-boundaries.ts --from <dir>
```

The request used per relation:

```
https://nominatim.openstreetmap.org/lookup?osm_ids=R<relation>&format=geojson&polygon_geojson=1&polygon_threshold=0.003
```

## Adding a district

1. Add it to `REGION_DEFS` and the `Region` union. Use an OSM `state_district` relation and the HQ place node.
2. Regenerate the boundaries as above.
3. Add its communities and depot.
4. Run `npm run db:seed`. The `regions` row is upserted by `syncRegions`.
5. Assign an operator in *Operators & Access*.
