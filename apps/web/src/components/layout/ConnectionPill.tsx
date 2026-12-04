import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CloudOff, RefreshCcw, Wifi, WifiOff, Zap, AlertTriangle, Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { useSyncStatus, CONNECTION_TONE, type ConnectionState } from '@/hooks/useConnectivity';
import { Button, toneSoft } from '@/components/common';
import { toast } from '@/store/useToastStore';
import { timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import { Popover } from './Popover';
import { DEMO_MODE } from '@/services/provenance';

const ICON: Record<ConnectionState, typeof Wifi> = { ONLINE: Wifi, OFFLINE: WifiOff, SYNCING: Loader2, 'SYNC PENDING': RefreshCcw, 'SYNC CONFLICT': AlertTriangle };

/** Always-visible connection & sync state with quick offline controls. */
export function ConnectionPill() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const st = useSyncStatus();
  const { setSimulatedOffline, runSync } = useAppStore.getState();
  const { can } = useAuth();
  const Icon = ICON[st.state];

  const sync = async () => {
    const r = await runSync();
    if (r.conflicts) toast.error(`${r.conflicts} conflict(s) need review`, 'Open Offline & Sync to reconcile.');
    else toast.success('Sync complete', `${r.synced} change(s) sent to ${DEMO_MODE ? 'HQ (simulated endpoint)' : 'the AEGIS server'}.`);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Connection status: ${st.state}`}
        aria-expanded={open}
        data-testid="connection-pill"
        className={cn('inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[10px] font-bold uppercase tracking-[0.1em] ring-1 ring-inset transition-colors', toneSoft[CONNECTION_TONE[st.state]])}
      >
        <Icon className={cn('size-3.5', st.state === 'SYNCING' && 'animate-spin')} />
        <span className="hidden sm:inline">{st.state}</span>
        {(st.pending > 0 || st.conflicts > 0) && <span className="mono rounded-full bg-canvas/40 px-1">{st.conflicts || st.pending}</span>}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-[min(320px,calc(100vw-2rem))]">
        <div className="border-b border-line px-4 py-3">
          <p className="text-sm font-semibold text-fg">{st.state === 'OFFLINE' ? 'Working offline' : 'Connected'}</p>
          <p className="mt-0.5 text-[11px] text-fg-subtle">
            {st.simulatedOffline ? 'Offline simulation active. ' : !st.browserOnline ? 'Browser reports no network. ' : ''}
            Last sync {st.lastSyncAt ? timeAgo(st.lastSyncAt) : 'never'} · {st.pending} pending · {st.conflicts} conflict(s)
          </p>
        </div>
        <div className="space-y-2 p-3">
          {st.online ? (
            <>
              <Button size="sm" className="w-full" onClick={sync} disabled={st.state === 'SYNCING'}><RefreshCcw className="size-3.5" />Sync now</Button>
              <div className={can('sync.manage') ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-2'}>
                <Button size="sm" variant="secondary" onClick={() => { void setSimulatedOffline(true); setOpen(false); toast.info('Offline mode (simulated)', 'Modules now run from the local cache.'); }}><CloudOff className="size-3.5" />Go offline</Button>
                {can('sync.manage') && <Button size="sm" variant="secondary" onClick={() => { void setSimulatedOffline(true, true); setOpen(false); toast.info('Crisis drill started', 'Connectivity cut. HQ will edit some records meanwhile.'); }}><Zap className="size-3.5" />Crisis drill</Button>}
              </div>
            </>
          ) : (
            <Button size="sm" className="w-full" disabled={!st.browserOnline} onClick={() => { void setSimulatedOffline(false); setOpen(false); }}>
              <Wifi className="size-3.5" />{st.browserOnline ? 'Reconnect' : 'Waiting for network…'}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="w-full" onClick={() => { navigate('/dashboard/sync'); setOpen(false); }}>Open Offline & Sync centre</Button>
        </div>
      </Popover>
    </div>
  );
}
