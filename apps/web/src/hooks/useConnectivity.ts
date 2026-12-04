import { useEffect } from 'react';
import { useAppStore, isOnline } from '@/store/useAppStore';

export type ConnectionState = 'ONLINE' | 'OFFLINE' | 'SYNCING' | 'SYNC PENDING' | 'SYNC CONFLICT';

/** Derived connection/sync status shown across the app. */
export function useSyncStatus() {
  const online = useAppStore((s) => isOnline(s));
  const browserOnline = useAppStore((s) => s.browserOnline);
  const simulatedOffline = useAppStore((s) => s.simulatedOffline);
  const syncing = useAppStore((s) => s.syncing);
  const queue = useAppStore((s) => s.syncQueue);
  const lastSyncAt = useAppStore((s) => s.lastSyncAt);
  const pending = queue.filter((e) => e.status === 'pending' || e.status === 'syncing' || e.status === 'failed').length;
  const conflicts = queue.filter((e) => e.status === 'conflict').length;
  const failed = queue.filter((e) => e.status === 'failed').length;
  const state: ConnectionState = !online ? 'OFFLINE' : syncing ? 'SYNCING' : conflicts ? 'SYNC CONFLICT' : pending ? 'SYNC PENDING' : 'ONLINE';
  return { state, online, browserOnline, simulatedOffline, pending, conflicts, failed, lastSyncAt };
}

export const CONNECTION_TONE: Record<ConnectionState, 'success' | 'critical' | 'info' | 'warning'> = {
  ONLINE: 'success', OFFLINE: 'critical', SYNCING: 'info', 'SYNC PENDING': 'warning', 'SYNC CONFLICT': 'critical',
};

/** Mount once: tracks browser connectivity and runs automatic sync when back online. */
export function useConnectivity() {
  const setBrowserOnline = useAppStore((s) => s.setBrowserOnline);
  const online = useAppStore((s) => isOnline(s));
  const autoSync = useAppStore((s) => s.autoSync);
  const hydrated = useAppStore((s) => s.hydrated);
  const pending = useAppStore((s) => s.syncQueue.some((e) => e.status === 'pending'));

  useEffect(() => {
    const on = () => setBrowserOnline(true);
    const off = () => setBrowserOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    if (navigator.onLine !== useAppStore.getState().browserOnline) setBrowserOnline(navigator.onLine);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [setBrowserOnline]);

  useEffect(() => {
    if (!hydrated || !online || !autoSync || !pending) return;
    const t = setTimeout(() => void useAppStore.getState().runSync(), 900);
    return () => clearTimeout(t);
  }, [hydrated, online, autoSync, pending]);

  // Periodic retry for failed events
  useEffect(() => {
    if (!hydrated || !online || !autoSync) return;
    const t = setInterval(() => { if (useAppStore.getState().syncQueue.some((e) => e.status === 'failed')) void useAppStore.getState().runSync(); }, 20_000);
    return () => clearInterval(t);
  }, [hydrated, online, autoSync]);
}
