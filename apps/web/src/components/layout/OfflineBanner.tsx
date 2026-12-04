import { Link } from 'react-router-dom';
import { WifiOff, AlertTriangle } from 'lucide-react';
import { useSyncStatus } from '@/hooks/useConnectivity';
import { useAppStore } from '@/store/useAppStore';
import { timeAgo } from '@/utils/format';

/** Thin banner shown while offline or when sync conflicts exist. */
export function OfflineBanner() {
  const st = useSyncStatus();
  const crisis = useAppStore((s) => s.crisisMode);
  if (st.state !== 'OFFLINE' && st.state !== 'SYNC CONFLICT') return null;
  const conflict = st.state === 'SYNC CONFLICT';
  return (
    <div role="status" className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-[var(--space-page)] py-2 text-xs ${conflict ? 'border-critical/25 bg-critical/[0.07] text-critical' : 'border-warning/25 bg-warning/[0.07] text-warning'}`}>
      {conflict ? <AlertTriangle className="size-3.5 shrink-0" /> : <WifiOff className="size-3.5 shrink-0" />}
      <span className="font-semibold">{conflict ? `${st.conflicts} sync conflict${st.conflicts > 1 ? 's' : ''} need review` : crisis ? 'Offline crisis drill — working from local cache' : 'Offline — working from local cache'}</span>
      <span className="text-fg-muted">
        {conflict
          ? 'HQ changed the same records while you were offline.'
          : `Data cached ${st.lastSyncAt ? timeAgo(st.lastSyncAt) : 'earlier'}. Recommendations are provisional; ${st.pending} change(s) queued.`}
      </span>
      <Link to="/dashboard/sync" className="ml-auto font-semibold underline-offset-2 hover:underline">{conflict ? 'Resolve' : 'Sync centre'}</Link>
    </div>
  );
}
