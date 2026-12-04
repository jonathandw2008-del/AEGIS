import { useEffect, useState } from 'react';
import { SERVER_MODE } from '@/services/api';
import { CloudOff, Database, GitMerge, HardDrive, RefreshCcw, Server, Trash2, Wifi, WifiOff, Zap, ListChecks } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, DataTable, Badge, Button, Toggle, SourceTag, ConfirmDialog, EmptyState, FilterSelect, toneSoft, type Column } from '@/components/common';
import { useAppStore } from '@/store/useAppStore';
import { useSyncStatus, CONNECTION_TONE } from '@/hooks/useConnectivity';
import { useModel } from '@/hooks/useModel';
import { storageInfo } from '@/services/db';
import { toast } from '@/store/useToastStore';
import { fmtDateTime, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import type { DataSource, SyncEvent, SyncStatus } from '@/types';
import { MODEL_SOURCE, DEMO_MODE } from '@/services/provenance';

const STATUS_TONE: Record<SyncStatus, 'warning' | 'info' | 'success' | 'critical'> = { pending: 'warning', syncing: 'info', synced: 'success', conflict: 'critical', failed: 'critical' };
const show = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'object' ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : String(x)}`).join(' · ') : String(v));

export default function SyncPage() {
  const st = useSyncStatus();
  const trackedVersions = useAppStore((s) => Object.keys(s.syncedVersions).length);
  const queue = useAppStore((s) => s.syncQueue);
  const deviceId = useAppStore((s) => s.deviceId);
  const autoSync = useAppStore((s) => s.autoSync);
  const crisis = useAppStore((s) => s.crisisMode);
  const { setSimulatedOffline, setAutoSync, runSync, resolveConflict, discardSyncEvent } = useAppStore.getState();
  const { env, offline, telemetry } = useModel();
  const [info, setInfo] = useState<{ engine: string; bytes: number; remoteRows: number } | null>(null);
  const [filter, setFilter] = useState<SyncStatus | 'all' | 'open'>('open');
  const [discard, setDiscard] = useState<SyncEvent | null>(null);
  useEffect(() => { void storageInfo().then(setInfo); }, [queue.length, st.lastSyncAt]);

  const conflicts = queue.filter((e) => e.status === 'conflict');
  const rows = [...queue].reverse().filter((e) => filter === 'all' || (filter === 'open' ? e.status !== 'synced' : e.status === filter));

  const sync = async () => {
    const r = await runSync();
    if (r.conflicts) toast.error(`${r.conflicts} conflict(s) detected`, 'Review them below.');
    else if (r.failed) toast.warning(`${r.failed} change(s) failed`, 'They will be retried automatically.');
    else toast.success('Sync complete', r.synced ? `${r.synced} change(s) sent to ${SERVER_MODE ? 'the AEGIS server' : 'the simulated HQ endpoint'}.` : 'Nothing to sync — all changes are up to date.');
  };

  const cols: Column<SyncEvent>[] = [
    { key: 'id', header: 'Event', cell: (e) => <span className="mono text-[11px] text-fg-subtle" title={e.id}>{e.id.slice(0, 8)}</span> },
    { key: 'type', header: 'Change', sortValue: (e) => e.type, cell: (e) => <div><p className="font-semibold text-fg">{e.type}</p><p className="max-w-[320px] truncate text-[11px] text-fg-subtle">{e.summary}</p></div> },
    { key: 'key', header: 'Entity', cell: (e) => <span className="mono text-[11px]">{e.entityKey}</span>, hideBelow: 'lg' },
    { key: 'at', header: 'Queued', sortValue: (e) => +new Date(e.createdAt), cell: (e) => <span className="text-xs" title={fmtDateTime(e.createdAt)}>{timeAgo(e.createdAt)}</span>, hideBelow: 'md' },
    { key: 'v', header: 'Base v.', align: 'right', cell: (e) => <span className="mono text-xs">{e.baseVersion}</span>, hideBelow: 'lg' },
    { key: 'n', header: 'Tries', align: 'right', cell: (e) => <span className="mono text-xs">{e.attempts}</span>, hideBelow: 'md' },
    { key: 's', header: 'Status', align: 'right', sortValue: (e) => e.status, cell: (e) => (
      <span className="flex items-center justify-end gap-1.5">
        <Badge tone={STATUS_TONE[e.status]} dot>{e.status}</Badge>
        {(e.status === 'pending' || e.status === 'failed') && <button type="button" aria-label="Discard change" onClick={(ev) => { ev.stopPropagation(); setDiscard(e); }} className="text-fg-subtle hover:text-critical"><Trash2 className="size-3.5" /></button>}
      </span>
    ) },
  ];

  const sources: { label: string; source: DataSource; note: string }[] = [
    { label: 'Weather observations & forecast', source: env.source, note: env.source === 'LIVE' || env.source === 'STALE' ? 'External forecast feed via the AEGIS server; verified field observations shown as MANUAL' : env.source === 'UNAVAILABLE' ? 'No weather feed has succeeded — weather rules are skipped' : 'Deterministic simulated series; verified field observations shown as MANUAL' },
    { label: 'River gauges', source: env.hydro.find((h) => h.source === 'LIVE' || h.source === 'STALE')?.source ?? (offline ? 'CACHED' : env.hydro.some((h) => h.source === 'UNAVAILABLE') ? 'UNAVAILABLE' : 'SIMULATED'), note: env.hydro.some((h) => h.source === 'LIVE') ? 'Measured levels from the gauge feed + verified flood reports' : DEMO_MODE ? 'Simulated levels + verified flood reports' : 'Source not configured — no river level is shown; verified flood reports still apply' },
    { label: 'Road & bridge status', source: env.roads.some((r) => r.source === 'MANUAL') ? 'MANUAL' : offline ? 'CACHED' : MODEL_SOURCE, note: 'Schematic planning roads, modelled from weather/gauge inputs; operator overrides and verified reports are MANUAL' },
    { label: 'Fleet telemetry', source: offline ? 'CACHED' : telemetry.some((t) => t.source === 'LIVE') ? 'LIVE' : MODEL_SOURCE, note: offline ? 'Frozen at last ping while offline' : DEMO_MODE ? 'Interpolated from delivery progress — no live GPS' : 'GPS where a device tracker reports; otherwise estimated from delivery progress' },
    { label: 'Forecasts & recommendations', source: offline ? 'PROVISIONAL' : MODEL_SOURCE, note: DEMO_MODE ? 'Calculated locally; provisional until synced' : 'Rule-based model on PostgreSQL records (also recomputed by the server worker)' },
    { label: 'Field reports & inventory edits', source: DEMO_MODE ? 'MANUAL' : 'DATABASE', note: DEMO_MODE ? 'Entered by operators, stored in IndexedDB' : 'Entered by operators, persisted in PostgreSQL via the AEGIS API (queued in IndexedDB while offline)' },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Offline-first"
        title="Offline & sync centre"
        description={SERVER_MODE ? "All data is cached in this browser's IndexedDB. Every change is queued with a UUID, timestamp and base version, then replayed on the AEGIS server, which re-checks permissions, zones and versions. Conflicts are flagged for a human to reconcile." : "All data is cached in this browser's IndexedDB. Every change is queued with a UUID, timestamp and base version, then pushed to a simulated HQ endpoint. Conflicts are flagged for a human to reconcile."}
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Card className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Connection state</p>
              <p className={cn('mt-2 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-bold uppercase tracking-[0.1em] ring-1 ring-inset', toneSoft[CONNECTION_TONE[st.state]])}>
                {st.online ? <Wifi className="size-4" /> : <WifiOff className="size-4" />}{st.state}
              </p>
              <p className="mt-2 text-xs text-fg-muted">
                Browser network: <span className="font-semibold text-fg">{st.browserOnline ? 'online' : 'offline'}</span> · Simulation: <span className="font-semibold text-fg">{st.simulatedOffline ? (crisis ? 'crisis drill' : 'offline') : 'off'}</span>
              </p>
              <p className="mt-1 text-xs text-fg-muted">Last successful sync: <span className="font-semibold text-fg">{st.lastSyncAt ? `${fmtDateTime(st.lastSyncAt)} (${timeAgo(st.lastSyncAt)})` : 'never'}</span></p>
              <p className="mono mt-1 text-[11px] text-fg-subtle">Device {deviceId}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={sync} disabled={!st.online || st.state === 'SYNCING'}><RefreshCcw className={cn('size-4', st.state === 'SYNCING' && 'animate-spin')} />Sync now</Button>
              {st.simulatedOffline
                ? <Button variant="secondary" onClick={() => { void setSimulatedOffline(false); toast.success('Back online', 'Queued changes are syncing.'); }}><Wifi className="size-4" />Reconnect</Button>
                : <Button variant="secondary" onClick={() => { void setSimulatedOffline(true); toast.info('Offline mode (simulated)'); }}><CloudOff className="size-4" />Go offline</Button>}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-1 border-t border-line pt-2 sm:grid-cols-2 sm:gap-6">
            <Toggle checked={autoSync} onChange={(v) => { setAutoSync(v); toast.info(v ? 'Automatic sync on' : 'Automatic sync off', v ? 'Changes sync as soon as you are online.' : 'Use "Sync now" to push changes.'); }} label="Automatic sync" description="Push queued changes when connectivity returns" />
            <div className="py-3">
              <p className="text-[13px] font-semibold text-fg">Offline crisis drill</p>
              <p className="mt-0.5 text-[11px] text-fg-subtle">Cuts connectivity; HQ edits FR-1041 and Tingkhong water stock meanwhile. Verify FR-1041 or change Tingkhong water offline, then reconnect to see conflicts.</p>
              <Button size="sm" variant="secondary" className="mt-2" disabled={st.simulatedOffline} onClick={() => { void setSimulatedOffline(true, true); toast.info('Crisis drill started', 'You are offline. HQ is editing records in parallel (simulated).'); }}><Zap className="size-3.5" />Start crisis drill</Button>
            </div>
          </div>
        </Card>
        <div className="grid grid-cols-2 gap-3">
          <KpiCard index={0} label="Pending changes" value={st.pending} icon={<ListChecks className="size-4" />} tone="warning" />
          <KpiCard index={1} label="Conflicts" value={st.conflicts} icon={<GitMerge className="size-4" />} tone="critical" />
          <KpiCard index={2} label="Local cache" value={info?.bytes ?? 0} format={(n) => `${(n / 1024).toFixed(0)} KB`} icon={<HardDrive className="size-4" />} tone="info" hint={info?.engine ?? 'Measuring…'} />
          {SERVER_MODE
            ? <KpiCard index={3} label="Server records tracked" value={trackedVersions} icon={<Server className="size-4" />} hint="Versions known from the AEGIS server" />
            : <KpiCard index={3} label="HQ records (simulated)" value={info?.remoteRows ?? 0} icon={<Server className="size-4" />} hint="Versioned entities" />}
        </div>
      </div>

      {conflicts.length > 0 && (
        <Card className="mt-4 border-critical/30">
          <CardHeader title="Sync conflicts" subtitle="HQ changed these records after this device last synced. Choose which version wins; the decision is audited." icon={<GitMerge className="size-4" />} />
          <ul className="space-y-3 p-5">
            {conflicts.map((e) => (
              <li key={e.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex flex-wrap items-center gap-2"><Badge tone="critical" dot>Conflict</Badge><span className="mono text-xs text-fg-muted">{e.entityKey}</span><span className="text-[11px] text-fg-subtle">base v{e.baseVersion} → HQ v{e.remote?.version}</span></div>
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="rounded-md border border-brand/25 bg-brand/[0.05] p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-brand-bright">Your offline change · {timeAgo(e.createdAt)}</p>
                    <p className="mt-1 text-[13px] font-semibold text-fg">{e.summary}</p>
                    <p className="mono mt-1 break-words text-[11px] text-fg-muted">{show(e.value)}</p>
                  </div>
                  <div className="rounded-md border border-info/25 bg-info/[0.05] p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-info">HQ version · {e.remote ? timeAgo(e.remote.at) : ''}</p>
                    <p className="mt-1 text-[13px] font-semibold text-fg">{e.remote?.by}</p>
                    <p className="mono mt-1 break-words text-[11px] text-fg-muted">{show(e.remote?.value)}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={async () => { await resolveConflict(e.id, 'local'); toast.success('Kept your change', 'HQ record overwritten with the local version.'); }}>Keep mine</Button>
                  <Button size="sm" variant="secondary" onClick={async () => { await resolveConflict(e.id, 'remote'); toast.info('Accepted HQ version', 'Local data updated to match HQ.'); }}>Accept HQ</Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader title="Sync queue" subtitle="Persistent across refreshes. Each event carries a UUID, timestamp, device and base version." icon={<Database className="size-4" />} actions={<FilterSelect label="Status" value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Not yet synced' }, { value: 'all', label: 'All events' }, { value: 'pending', label: 'Pending' }, { value: 'conflict', label: 'Conflict' }, { value: 'failed', label: 'Failed' }, { value: 'synced', label: 'Synced' }]} />} />
          <DataTable className="mt-3" rows={rows} columns={cols} rowKey={(e) => e.id} pageSize={10} empty={<EmptyState title={filter === 'open' ? 'Everything is synced' : 'No events'} description="Changes you make anywhere in AEGIS appear here until HQ confirms them." icon={<RefreshCcw className="size-5" />} />} />
        </Card>
        <Card>
          <CardHeader title="Data provenance" subtitle="How each data stream is labelled right now" icon={<Server className="size-4" />} />
          <ul className="divide-y divide-line px-5 py-2">
            {sources.map((s) => (
              <li key={s.label} className="flex items-start justify-between gap-3 py-2.5">
                <div><p className="text-[13px] font-semibold text-fg">{s.label}</p><p className="text-[11px] text-fg-subtle">{s.note}</p></div>
                <SourceTag source={s.source} />
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-5 py-3 text-[11px] text-fg-subtle">{SERVER_MODE ? 'Connected to the AEGIS API. Feeds are labelled with their real source: LIVE only when an external feed (e.g. Open-Meteo) supplied the reading; DATABASE for PostgreSQL records; MODELLED for rule-based model output; UNAVAILABLE when no source is configured — nothing is simulated.' : <>No data stream in this prototype is LIVE. The sync endpoint is simulated in a separate IndexedDB table; run the AEGIS API (server mode) to connect a real backend.</>}</p>
        </Card>
      </div>

      <ConfirmDialog
        open={!!discard}
        onClose={() => setDiscard(null)}
        onConfirm={() => { if (discard) { discardSyncEvent(discard.id); toast.info('Change discarded from queue', 'Local data is unchanged; HQ will not receive it.'); } }}
        title="Discard queued change?"
        message={discard ? `"${discard.summary}" will not be sent to HQ. Local data stays as it is.` : ''}
        confirmLabel="Discard"
        tone="danger"
      />
    </>
  );
}
