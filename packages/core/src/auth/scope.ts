import type { Community, Delivery, Region } from '../types/index';
import { VEHICLES } from '../data/depots';
import { ROLES, type RoleId } from './roles';

export interface Scope {
  global: boolean;
  zones: Region[];
  communityIds: Set<string>;
  inScope: (communityId: string | null | undefined) => boolean;
  vehicleInScope: (vehicleId: string | null | undefined) => boolean;
}

/**
 * Operational scope. Administrators and analysts see the whole network; coordinators see the
 * communities in their assigned zones, plus vehicles based at the depots serving those zones or
 * currently delivering into them.
 */
export function buildScope(roleId: RoleId | undefined, zones: Region[], communities: Community[], deliveries: Delivery[]): Scope {
  const global = !roleId || ROLES[roleId].scope === 'global';
  const inZone = communities.filter((c) => global || zones.includes(c.region));
  const communityIds = new Set(inZone.map((c) => c.id));
  const depots = new Set(inZone.map((c) => c.depotId));
  const delivering = new Set(
    deliveries.filter((d) => d.vehicleId && d.status !== 'completed' && communityIds.has(d.communityId)).map((d) => d.vehicleId as string),
  );
  const vehicles = new Set(VEHICLES.filter((v) => global || depots.has(v.homeDepotId) || delivering.has(v.id)).map((v) => v.id));
  return {
    global,
    zones: global ? [] : zones,
    communityIds,
    inScope: (id) => global || (!!id && communityIds.has(id)),
    vehicleInScope: (id) => global || (!!id && vehicles.has(id)),
  };
}
