import type { ReactNode } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { canOpenRoute, type RouteKey } from '@/auth/roles';
import { AccessDenied } from './AccessDenied';

/** Role-aware route guard: renders the page only if the signed-in role's portal includes it. */
export function RouteGuard({ k, children }: { k: RouteKey; children: ReactNode }) {
  const roleId = useAppStore((s) => s.session?.roleId);
  return canOpenRoute(roleId, k) ? <>{children}</> : <AccessDenied />;
}
