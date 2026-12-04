import { useMemo } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { ROLES, canOpenRoute, hasPermission, type Permission, type RoleConfig, type RouteKey } from '@/auth/roles';
import { buildScope, type Scope } from '@/auth/scope';
import { DEPOTS } from '@aegis/core/data/depots';

export interface Auth {
  role: RoleConfig;
  scope: Scope;
  /** Districts assigned to the signed-in operator (empty for global roles). */
  zones: readonly string[];
  /** Permission check, optionally scoped to a community / vehicle. Client-side only (demo). */
  can: (perm: Permission, target?: { communityId?: string | null; vehicleId?: string | null; depotId?: string | null }) => boolean;
  /** Reason an action is unavailable, for disabled-button tooltips and notices. */
  why: (perm: Permission, target?: { communityId?: string | null; vehicleId?: string | null; depotId?: string | null }) => string | null;
  /** Whether the role's portal includes a module (hide cross-links that would be denied). */
  canOpen: (key: RouteKey) => boolean;
}

export function useAuth(): Auth {
  const session = useAppStore((s) => s.session);
  const operators = useAppStore((s) => s.operators);
  const communities = useAppStore((s) => s.communities);
  const deliveries = useAppStore((s) => s.deliveries);
  const authorize = useAppStore((s) => s.authorize);
  const roleId = session?.roleId ?? 'analyst';
  const zones = useMemo(() => operators.find((o) => o.id === session?.operatorId)?.zones ?? [], [operators, session?.operatorId]);
  const scope = useMemo(() => buildScope(roleId, zones, communities, deliveries), [roleId, zones, communities, deliveries]);
  return useMemo(() => ({
    role: ROLES[roleId],
    scope,
    zones,
    can: (perm, t) => hasPermission(roleId, perm) && (!t || ((!t.communityId || scope.inScope(t.communityId)) && (!t.vehicleId || scope.vehicleInScope(t.vehicleId)) && (!t.depotId || scope.global || (zones as readonly string[]).includes(DEPOTS.find((d) => d.id === t.depotId)?.region ?? '')))),
    why: (perm, t) => authorize(perm, t),
    canOpen: (key) => canOpenRoute(roleId, key),
  }), [roleId, scope, zones, authorize]);
}
