import { useEffect, useRef, useState } from 'react';
import { SERVER_MODE, apiFetch } from '@/services/api';

/**
 * Real-world data from the AEGIS backend (OSM, CWC, IMD, OSRM, feed status). External APIs are only ever called by the
 * server; the browser never holds third-party keys. In browser-only demo mode there is no server, so these hooks report
 * `unavailable` and pages keep their SIMULATED labels.
 */

export type FeedState = 'ok' | 'error' | 'credentials_required' | 'not_configured' | 'unavailable';
export interface FeedSource { feed: string; provider: string; category: string; state: FeedState; message: string; records: number; coverage: Record<string, unknown>; last_attempt_at: string | null; last_success_at: string | null }
export interface CwcStation { station_code: string; region: string | null; payload: { stationCode: string; levelM: number; status: 'WARNING' | 'DANGER' | 'EXTREME'; trend: string | null }; fetched_at: string }
export interface CwcSnapshot { available: boolean; state: FeedState; message?: string; snapshotAt: string | null; nationalAboveWarning: number; byRegion: Record<string, number>; mappedStations: number; stations: CwcStation[] }
export interface ImdDay { day: number; codes: string[]; labels: string[]; color: string | null; heavyRain: boolean }
export interface ImdData { state: FeedState; message: string; lastSuccessAt: string | null; records: { kind: 'district_warning' | 'district_rainfall'; region: string; observed_at: string; fetched_at: string; payload: Record<string, unknown> & { days?: ImdDay[] } }[] }
export interface OsmFeature { type: 'Feature'; id: string; geometry: { type: 'LineString'; coordinates: [number, number][] } | { type: 'Point'; coordinates: [number, number] }; properties: { region: string; layer: 'roads' | 'places' | 'health'; name: string | null; [k: string]: string | null } }
export interface OsmCollection { type: 'FeatureCollection'; source: string; fetchedAt: string | null; features: OsmFeature[] }
export interface RouteHazard { kind: string; severity: 'critical' | 'warning' | 'info'; source: string; verified: boolean; label: string; detail: string; at: string | null; nearRouteKm?: number | null }
export interface RoadRoutePlan {
  provider: string; computedAt: string; from: { id: string; name: string; coordinates: [number, number] }; to: { id: string; name: string; region: string; coordinates: [number, number] };
  routes: { index: number; distanceKm: number; durationMin: number; geometry: [number, number][]; summary: string; bridges: { osmId: string; name: string | null }[] }[];
  hazards: RouteHazard[]; assessment: 'blocking_hazards_reported' | 'hazards_reported' | 'no_reported_hazards'; disclaimer: string;
}

export interface Remote<T> { data: T | null; error: string | null; loading: boolean; unavailable: boolean; reload: () => void }

/** Fetches `path` from the AEGIS API (server mode only), refreshing every `refreshMs` (0 = once). `null` path = idle. */
export function useServerData<T>(path: string | null, refreshMs = 0): Remote<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    if (!SERVER_MODE || !path) return;
    let cancelled = false;
    const load = () => {
      setLoading(true);
      apiFetch<T>(path)
        .then((d) => { if (!cancelled && live.current) { setData(d); setError(null); } })
        .catch((e: unknown) => { if (!cancelled && live.current) setError(e instanceof Error ? e.message : 'Request failed'); })
        .finally(() => { if (!cancelled && live.current) setLoading(false); });
    };
    load();
    const t = refreshMs > 0 ? setInterval(load, refreshMs) : null;
    return () => { cancelled = true; if (t) clearInterval(t); };
  }, [path, refreshMs, tick]);
  return { data, error, loading, unavailable: !SERVER_MODE, reload: () => setTick((n) => n + 1) };
}

export const useFeedSources = () => useServerData<{ sources: FeedSource[]; checkedAt: string }>('/feeds/sources', 5 * 60_000);
export const useCwc = () => useServerData<CwcSnapshot>('/hydro/cwc', 5 * 60_000);
export const useImd = () => useServerData<ImdData>('/weather/imd', 10 * 60_000);
export const useOsmFeatures = (enabled: boolean) => useServerData<OsmCollection>(enabled ? '/geo/features?layers=roads,places,health' : null, 0);
export const useRoadRoute = (communityId: string | null, depotId?: string | null) =>
  useServerData<RoadRoutePlan>(communityId ? `/routing/route?communityId=${encodeURIComponent(communityId)}${depotId ? `&depotId=${encodeURIComponent(depotId)}` : ''}` : null, 0);
