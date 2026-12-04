import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Download, FileClock, Scale, ScrollText, ShieldCheck, WifiOff, XCircle } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, Tabs, DataTable, FilterSelect, SearchInput, Badge, ReportBadge, PriorityBadge, SourceTag, Button, type Column } from '@/components/common';
import { useAppStore } from '@/store/useAppStore';
import { useCategory, useCommunityName } from '@/hooks/useModel';
import { toast } from '@/store/useToastStore';
import { downloadCSV } from '@/utils/csv';
import { fmt, fmtDateTime } from '@/utils/format';
import type { Allocation, AuditLog, RecommendationDecision, VerificationRecord } from '@/types';

type Tab = 'decisions' | 'allocations' | 'verification' | 'audit';

export default function GovernancePage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'decisions';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const decisions = useAppStore((s) => s.decisions);
  const allocations = useAppStore((s) => s.allocations);
  const reports = useAppStore((s) => s.reports);
  const audit = useAppStore((s) => s.audit);
  const name = useCommunityName();
  const cat = useCategory();
  const [q, setQ] = useState('');
  const [entity, setEntity] = useState<AuditLog['entityType'] | 'all'>('all');
  const [mode, setMode] = useState<'all' | 'online' | 'offline'>('all');

  const verification: VerificationRecord[] = useMemo(
    () => reports.flatMap((r) => r.history.filter((h, i) => i > 0 || h.status !== 'pending').map((h) => ({ ...h, reportId: r.id }))).sort((a, b) => +new Date(b.at) - +new Date(a.at)),
    [reports],
  );
  const match = (txt: string) => !q || txt.toLowerCase().includes(q.toLowerCase());

  const decCols: Column<RecommendationDecision>[] = [
    { key: 'at', header: 'When', sortValue: (d) => +new Date(d.at), cell: (d) => <span className="text-xs">{fmtDateTime(d.at)}</span> },
    { key: 'dec', header: 'Decision', sortValue: (d) => d.decision, cell: (d) => <Badge tone={d.decision === 'approved' ? 'success' : 'critical'} dot>{d.decision === 'approved' ? 'Approved' : 'Rejected'}</Badge> },
    { key: 'need', header: 'Need', sortValue: (d) => name(d.communityId), cell: (d) => <div><p className="font-semibold text-fg">{name(d.communityId)}</p><p className="text-[11px] text-fg-subtle">{cat(d.resource).name} · score {d.score}</p></div> },
    { key: 'qty', header: 'Quantity', align: 'right', sortValue: (d) => d.quantity, cell: (d) => <span className="mono">{fmt(d.quantity)}</span>, hideBelow: 'md' },
    { key: 'reason', header: 'Reason', cell: (d) => <span className="line-clamp-2 max-w-[320px] text-xs text-fg-muted">{d.reason}</span>, hideBelow: 'lg' },
    { key: 'by', header: 'By', sortValue: (d) => d.by, cell: (d) => <span className="text-xs">{d.by}</span>, hideBelow: 'md' },
    { key: 'st', header: 'State', align: 'right', cell: (d) => (d.provisional ? <SourceTag source="PROVISIONAL" /> : <span className="mono text-[11px] text-fg-subtle">{d.allocationId ?? '—'}</span>) },
  ];
  const alCols: Column<Allocation>[] = [
    { key: 'id', header: 'Allocation', sortValue: (a) => a.id, cell: (a) => <span className="mono whitespace-nowrap text-xs text-fg">{a.id}</span> },
    { key: 'at', header: 'Created', sortValue: (a) => +new Date(a.createdAt), cell: (a) => <span className="text-xs">{fmtDateTime(a.createdAt)}</span>, hideBelow: 'md' },
    { key: 'need', header: 'Destination', sortValue: (a) => name(a.communityId), cell: (a) => <div><p className="font-semibold text-fg">{name(a.communityId)}</p><p className="text-[11px] text-fg-subtle">{fmt(a.quantity)} {cat(a.resource).shortName.toLowerCase()}</p></div> },
    { key: 'p', header: 'Priority', sortValue: (a) => a.score, cell: (a) => <PriorityBadge priority={a.priority} />, hideBelow: 'md' },
    { key: 'by', header: 'Approved by', sortValue: (a) => a.createdBy, cell: (a) => <span className="text-xs">{a.createdBy}</span>, hideBelow: 'lg' },
    { key: 'why', header: 'Rationale', cell: (a) => <span className="line-clamp-2 max-w-[320px] text-xs text-fg-muted">{a.rationale}</span>, hideBelow: 'lg' },
    { key: 's', header: 'Status', align: 'right', sortValue: (a) => a.status, cell: (a) => <span className="flex items-center justify-end gap-1.5">{a.provisional && <SourceTag source="PROVISIONAL" />}<Badge tone={a.status === 'delivered' ? 'success' : a.status === 'cancelled' ? 'critical' : a.status === 'dispatched' ? 'brand' : 'info'}>{a.status.charAt(0).toUpperCase() + a.status.slice(1)}</Badge></span> },
  ];
  const verCols: Column<VerificationRecord>[] = [
    { key: 'at', header: 'When', sortValue: (v) => +new Date(v.at), cell: (v) => <span className="text-xs">{fmtDateTime(v.at)}</span> },
    { key: 'r', header: 'Report', sortValue: (v) => v.reportId, cell: (v) => { const r = reports.find((x) => x.id === v.reportId)!; return <div><p className="mono text-xs text-fg">{v.reportId}</p><p className="max-w-[260px] truncate text-[11px] text-fg-subtle">{r.title}</p></div>; } },
    { key: 's', header: 'Outcome', sortValue: (v) => v.status, cell: (v) => <ReportBadge status={v.status} /> },
    { key: 'by', header: 'By', sortValue: (v) => v.by, cell: (v) => <span className="text-xs">{v.by}</span>, hideBelow: 'md' },
    { key: 'n', header: 'Note', cell: (v) => <span className="line-clamp-2 max-w-[320px] text-xs text-fg-muted">{v.note || '—'}</span>, hideBelow: 'lg' },
  ];
  const auditCols: Column<AuditLog>[] = [
    { key: 'at', header: 'When', sortValue: (l) => +new Date(l.at), cell: (l) => <span className="whitespace-nowrap text-xs">{fmtDateTime(l.at)}</span> },
    { key: 'a', header: 'Action', sortValue: (l) => l.action, cell: (l) => <div><p className="font-semibold text-fg">{l.action}</p><p className="text-[11px] capitalize text-fg-subtle">{l.entityType} · <span className="mono normal-case">{l.entityId}</span></p></div> },
    { key: 'sum', header: 'Summary', cell: (l) => <span className="line-clamp-2 max-w-[380px] text-xs text-fg-muted">{l.summary}</span>, hideBelow: 'md' },
    { key: 'by', header: 'Actor', sortValue: (l) => l.actor, cell: (l) => <span className="text-xs">{l.actor}</span>, hideBelow: 'lg' },
    { key: 'm', header: 'Mode', align: 'right', sortValue: (l) => l.mode, cell: (l) => (l.mode === 'offline' ? <Badge tone="warning">Offline</Badge> : <Badge>Online</Badge>) },
  ];

  const rows = {
    decisions: decisions.filter((d) => match(`${name(d.communityId)} ${d.resource} ${d.reason} ${d.by}`)),
    allocations: allocations.filter((a) => match(`${a.id} ${name(a.communityId)} ${a.resource} ${a.createdBy} ${a.rationale}`)),
    verification: verification.filter((v) => match(`${v.reportId} ${v.by} ${v.note}`)),
    audit: audit.filter((l) => (entity === 'all' || l.entityType === entity) && (mode === 'all' || l.mode === mode) && match(`${l.action} ${l.summary} ${l.actor} ${l.entityId}`)),
  };

  const exportCsv = () => {
    const d = new Date().toISOString().slice(0, 10);
    if (tab === 'decisions') downloadCSV(`aegis-decisions-${d}.csv`, rows.decisions.map((x) => ({ at: x.at, decision: x.decision, community: name(x.communityId), resource: x.resource, quantity: x.quantity, score: x.score, reason: x.reason, by: x.by, allocation_id: x.allocationId ?? '', provisional: x.provisional })));
    if (tab === 'allocations') downloadCSV(`aegis-allocation-log-${d}.csv`, rows.allocations.map((x) => ({ id: x.id, created_at: x.createdAt, community: name(x.communityId), resource: x.resource, quantity: x.quantity, priority: x.priority, score: x.score, status: x.status, created_by: x.createdBy, provisional: !!x.provisional, rationale: x.rationale })));
    if (tab === 'verification') downloadCSV(`aegis-verification-history-${d}.csv`, rows.verification.map((x) => ({ report_id: x.reportId, at: x.at, outcome: x.status, by: x.by, note: x.note })));
    if (tab === 'audit') downloadCSV(`aegis-audit-trail-${d}.csv`, rows.audit.map((x) => ({ id: x.id, at: x.at, actor: x.actor, action: x.action, entity_type: x.entityType, entity_id: x.entityId, summary: x.summary, mode: x.mode })));
    toast.success('Exported', 'CSV saved to your downloads.');
  };

  return (
    <>
      <PageHeader
        eyebrow="Governance & Accountability"
        title="Decisions & audit trail"
        description="Every approval, rejection, allocation, verification, override and sync is recorded with actor, timestamp and connectivity mode. Records are stored locally and synced like any other change."
        actions={<Button size="sm" variant="secondary" onClick={exportCsv}><Download className="size-3.5" />Export {tab === 'audit' ? 'audit trail' : tab} CSV</Button>}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiCard index={0} label="Approved" value={decisions.filter((d) => d.decision === 'approved').length} icon={<CheckCircle2 className="size-4" />} tone="success" hint="Recommendations" />
        <KpiCard index={1} label="Rejected" value={decisions.filter((d) => d.decision === 'rejected').length} icon={<XCircle className="size-4" />} tone="critical" hint="With recorded reason" />
        <KpiCard index={2} label="Verification events" value={verification.length} icon={<ShieldCheck className="size-4" />} tone="info" />
        <KpiCard index={3} label="Audit entries" value={audit.length} icon={<ScrollText className="size-4" />} />
        <KpiCard index={4} label="Offline actions" value={audit.filter((l) => l.mode === 'offline').length} icon={<WifiOff className="size-4" />} tone="warning" />
      </div>
      <Card className="mt-4">
        <CardHeader
          title="Records"
          subtitle="Searchable, sortable and exportable"
          icon={<Scale className="size-4" />}
          actions={<Tabs value={tab} onChange={setTab} tabs={[{ value: 'decisions', label: 'Decisions', count: decisions.length }, { value: 'allocations', label: 'Allocation log', count: allocations.length }, { value: 'verification', label: 'Verification', count: verification.length }, { value: 'audit', label: 'Audit trail', count: audit.length }]} />}
        />
        <div className="flex flex-wrap gap-2 px-5 pt-4">
          <SearchInput value={q} onChange={setQ} placeholder="Search records…" className="w-full sm:w-60" />
          {tab === 'audit' && (
            <>
              <FilterSelect label="Entity" value={entity} onChange={setEntity} options={[{ value: 'all', label: 'All entities' }, ...(['allocation', 'delivery', 'report', 'community', 'road', 'vehicle', 'alert', 'recommendation', 'settings', 'sync'] as const).map((e) => ({ value: e, label: e.charAt(0).toUpperCase() + e.slice(1) }))]} />
              <FilterSelect label="Mode" value={mode} onChange={setMode} options={[{ value: 'all', label: 'Online & offline' }, { value: 'online', label: 'Online' }, { value: 'offline', label: 'Offline' }]} />
            </>
          )}
        </div>
        {tab === 'decisions' && <DataTable className="mt-3" rows={rows.decisions} columns={decCols} rowKey={(d) => d.id} initialSort={{ key: 'at', dir: 'desc' }} empty={<EmptyNote text="No recommendation decisions yet. Approve or reject recommendations in Resource Allocation." />} />}
        {tab === 'allocations' && <DataTable className="mt-3" rows={rows.allocations} columns={alCols} rowKey={(a) => a.id} initialSort={{ key: 'at', dir: 'desc' }} />}
        {tab === 'verification' && <DataTable className="mt-3" rows={rows.verification} columns={verCols} rowKey={(v) => `${v.reportId}-${v.at}-${v.status}`} initialSort={{ key: 'at', dir: 'desc' }} />}
        {tab === 'audit' && <DataTable className="mt-3" rows={rows.audit} columns={auditCols} rowKey={(l) => l.id} initialSort={{ key: 'at', dir: 'desc' }} pageSize={15} empty={<EmptyNote text="No audit entries yet. Actions you take across the platform are recorded here." />} />}
      </Card>
    </>
  );
}

function EmptyNote({ text }: { text: string }) {
  return <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-xs text-fg-subtle"><FileClock className="size-5" />{text}</div>;
}
