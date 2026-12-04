import { useEffect, useMemo } from 'react';
import { useAppStore, isOnline } from '@/store/useAppStore';
import { runCore, runOps } from '@/services/modelService';
import { SERVER_MODE } from '@/services/api';
import type { ResourceKey } from '@/types';
import { useAuth } from '@/hooks/useAuth';

/**
 * Derived operational model, scoped to the signed-in role. All roles share the same global calculation
 * (runCore/runOps); coordinators then see only the communities, alerts, forecasts, recommendations and
 * vehicles in their assigned zones. `byId`, `env` and `networkDemand` stay global for lookups.
 */
export function useModel() {
  const global = useGlobalModel();
  const { scope } = useAuth();
  return useMemo(() => {
    if (scope.global) return { ...global, scope, all: global };
    const inS = (id: string) => scope.inScope(id);
    return {
      ...global,
      scope,
      all: global,
      assessments: global.assessments.filter((a) => inS(a.community.id)),
      recommendations: global.recommendations.filter((r) => inS(r.communityId)),
      forecasts: global.forecasts.filter((f) => inS(f.communityId)),
      alerts: global.alerts.filter((a) => a.communityIds.some(inS)),
      telemetry: global.telemetry.filter((t) => scope.vehicleInScope(t.vehicleId)),
    };
  }, [global, scope]);
}

/** Unscoped model (whole network) — shared intelligence calculations used by every portal. */
export function useGlobalModel() {
  const communities = useAppStore((s) => s.communities);
  const deliveries = useAppStore((s) => s.deliveries);
  const reports = useAppStore((s) => s.reports);
  const allocations = useAppStore((s) => s.allocations);
  const coefficients = useAppStore((s) => s.coefficients);
  const categories = useAppStore((s) => s.categories);
  const thresholds = useAppStore((s) => s.thresholds);
  const centralStock = useAppStore((s) => s.centralStock);
  const depotStock = useAppStore((s) => s.depotStock);
  const roadOverrides = useAppStore((s) => s.roadOverrides);
  const simulatedDays = useAppStore((s) => s.simulatedDays);
  const vehicleState = useAppStore((s) => s.vehicleState);
  const alertStates = useAppStore((s) => s.alertStates);
  const offline = useAppStore((s) => !isOnline(s));
  const lastSyncAt = useAppStore((s) => s.lastSyncAt);
  const observedWeather = useAppStore((s) => s.observedWeather);
  const observedGauges = useAppStore((s) => s.observedGauges);

  const core = useMemo(
    () => runCore({ communities, deliveries, reports, allocations, coefficients, categories, thresholds, centralStock, depotStock, roadOverrides, simulatedDays, offline, lastSyncAt, observedWeather, observedGauges, simulation: !SERVER_MODE }),
    [communities, deliveries, reports, allocations, coefficients, categories, thresholds, centralStock, depotStock, roadOverrides, simulatedDays, offline, lastSyncAt, observedWeather, observedGauges],
  );
  const ops = useMemo(
    () => runOps({ communities, deliveries, reports, allocations, coefficients, categories, thresholds, centralStock, roadOverrides, simulatedDays, offline, lastSyncAt, vehicleState, alertStates, simulation: !SERVER_MODE }, core),
    [core, communities, deliveries, reports, allocations, coefficients, categories, thresholds, centralStock, roadOverrides, simulatedDays, offline, lastSyncAt, vehicleState, alertStates],
  );
  return { ...core, ...ops, offline };
}

/** Records first-seen timestamps for alerts (mount once in the dashboard shell). */
export function useAlertTracker(ids: string[]) {
  const noteAlerts = useAppStore((s) => s.noteAlerts);
  const key = ids.join('|');
  useEffect(() => {
    if (ids.length) noteAlerts(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, noteAlerts]);
}

export function useCategory() {
  const categories = useAppStore((s) => s.categories);
  return useMemo(() => {
    const map = new Map(categories.map((c) => [c.key, c]));
    return (k: ResourceKey) => map.get(k)!;
  }, [categories]);
}

export function useCommunityName() {
  const communities = useAppStore((s) => s.communities);
  return useMemo(() => {
    const map = new Map(communities.map((c) => [c.id, c.name]));
    return (id: string) => map.get(id) ?? id;
  }, [communities]);
}
