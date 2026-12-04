import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, BarChart3, BellRing, Boxes, CloudRain, Download, FileDown, PackageCheck, Printer, Scale, ShieldCheck, Truck, Users } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, FilterSelect, SearchInput, DateRange, DataTable, Button, Badge, DemoTag, type Column, type DateRangeValue } from '@/components/common';
import { useModel } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { buildReport, summaryMarkdown, type ReportType } from '@/services/reportService';
import type { ResourceKey } from '@/types';
import { downloadCSV, downloadFile } from '@/utils/csv';
import { cn } from '@/utils/cn';
import { DEMO_MODE } from '@/services/provenance';

const TYPES: { type: ReportType; title: string; description: string; icon: typeof Users }[] = [
  { type: 'population', title: 'Population report', description: 'Demographics, need groups and vulnerability per community', icon: Users },
  { type: 'inventory', title: 'Inventory report', description: 'Local and depot stock, demand and days of cover', icon: Boxes },
  { type: 'prediction', title: 'Shortage prediction report', description: 'Risk scores, stock-out dates and driving factors', icon: Activity },
  { type: 'allocation', title: 'Resource allocation report', description: 'All allocations with priority and status', icon: PackageCheck },
  { type: 'delivery', title: 'Delivery report', description: 'Deliveries, vehicles, progress and delays', icon: Truck },
  { type: 'verification', title: 'Verification report', description: 'Field reports and verification outcomes', icon: ShieldCheck },
  { type: 'impact', title: 'Impact report', description: 'Reach and support per community', icon: BarChart3 },
  { type: 'environment', title: 'Environment & routes report', description: 'Road, bridge, river and weather status per route', icon: CloudRain },
  { type: 'fleet', title: 'Fleet telemetry report', description: `Vehicle status, fuel, ETA and position (${DEMO_MODE ? 'simulated' : 'GPS or estimated'})`, icon: Truck },
  { type: 'alerts', title: 'Emergency alerts report', description: 'All alerts with severity, locations and actions', icon: BellRing },
  { type: 'governance', title: 'Governance & audit report', description: 'Audit trail of decisions, approvals and changes', icon: Scale },
];

export default function ReportsPage() {
  const { assessments, recommendations, env: globalEnv, telemetry, alerts } = useModel();
  const { scope: authScope, can, role } = useAuth();
  const inS = (id: string) => authScope.inScope(id);
  // Coordinators export only their zones' records; administrators and analysts see the whole network.
  const env = useMemo(() => (authScope.global ? globalEnv : { ...globalEnv, roads: globalEnv.roads.filter((r) => authScope.inScope(r.communityId)), infrastructure: globalEnv.infrastructure.filter((r) => authScope.inScope(r.communityId)), hydro: globalEnv.hydro.filter((h) => globalEnv.gauges.find((g) => g.id === h.gaugeId)?.communityIds.some((id) => authScope.inScope(id))) }), [globalEnv, authScope]);
  const decisions = useAppStore((s) => s.decisions).filter((d) => inS(d.communityId));
  const audit = useAppStore((s) => s.audit);
  const allocations = useAppStore((s) => s.allocations).filter((a) => inS(a.communityId));
  const deliveries = useAppStore((s) => s.deliveries).filter((d) => inS(d.communityId));
  const reports = useAppStore((s) => s.reports).filter((r) => inS(r.communityId));
  const centralStock = useAppStore((s) => s.centralStock);
  const categories = useAppStore((s) => s.categories);
  const orgName = useAppStore((s) => s.preferences.orgName);

  const [type, setType] = useState<ReportType>('prediction');
  const [listQ, setListQ] = useState('');
  const [q, setQ] = useState('');
  const [communityId, setCommunityId] = useState('all');
  const [resource, setResource] = useState<ResourceKey | 'all'>('all');
  const [range, setRange] = useState<DateRangeValue>({ from: null, to: null });
  const [printing, setPrinting] = useState(false);

  const meta = TYPES.find((t) => t.type === type)!;
  const filters = { communityId, resource, from: range.from, to: range.to };
  const built = useMemo(
    () => buildReport(type, { assessments, allocations, deliveries, reports, centralStock, recommendations, categories, env, telemetry, alerts, decisions, audit }, filters),
    [type, assessments, allocations, deliveries, reports, centralStock, recommendations, categories, env, telemetry, alerts, decisions, audit, communityId, resource, range], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const rows = useMemo(() => (q ? built.rows.filter((r) => Object.values(r).join(' ').toLowerCase().includes(q.toLowerCase())) : built.rows), [built, q]);
  const scope = `${communityId === 'all' ? 'All locations' : assessments.find((a) => a.community.id === communityId)?.community.name} · ${resource === 'all' ? 'All resources' : categories.find((c) => c.key === resource)?.name}${q ? ` · search "${q}"` : ''}`;
  const stamp = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 100);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [printing]);

  const columns: Column<Record<string, string | number>>[] = built.columns.map((c) => ({
    key: c.key,
    header: c.label,
    align: c.numeric ? 'right' : 'left',
    sortValue: (r) => r[c.key],
    cell: (r) => <span className={cn(c.numeric && 'mono', c.key.endsWith('_id') && 'mono text-xs text-fg')}>{typeof r[c.key] === 'number' ? (r[c.key] as number).toLocaleString() : r[c.key]}</span>,
  }));

  const listed = TYPES.filter((t) => (t.type !== 'governance' || can('governance.view')) && true).filter((t) => !listQ || `${t.title} ${t.description}`.toLowerCase().includes(listQ.toLowerCase()));

  return (
    <>
      <PageHeader eyebrow={role.id === 'coordinator' ? `Zone reports · ${authScope.zones.join(' & ')}` : role.readOnly ? 'Analytical reports · read-only' : 'Reports & Exports'} title={role.readOnly ? 'Analytical reports' : 'Reports'} description={authScope.global ? 'Every report is generated from the current application state. CSV exports contain the actual records you see, including changes made in this session.' : 'Reports and CSV exports limited to your assigned zones, generated from the current shared data.'} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]">
        <Card className="self-start">
          <div className="p-4"><SearchInput value={listQ} onChange={setListQ} placeholder="Search report types…" /></div>
          <ul className="space-y-1 px-2 pb-3">
            {listed.map((t) => (
              <li key={t.type}>
                <button type="button" onClick={() => { setType(t.type); setQ(''); }} className={cn('flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors', type === t.type ? 'bg-brand/10 ring-1 ring-inset ring-brand/25' : 'hover:bg-elevated/60')}>
                  <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-md', type === t.type ? 'bg-brand text-canvas' : 'bg-elevated text-fg-subtle')}><t.icon className="size-4" /></span>
                  <span>
                    <span className={cn('block text-[13px] font-semibold', type === t.type ? 'text-fg' : 'text-fg-muted')}>{t.title}</span>
                    <span className="block text-[11px] text-fg-subtle">{t.description}</span>
                  </span>
                </button>
              </li>
            ))}
            {listed.length === 0 && <li className="px-3 py-6 text-center text-xs text-fg-subtle">No report types match.</li>}
          </ul>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader
              title={meta.title}
              subtitle={meta.description}
              icon={<meta.icon className="size-4" />}
              actions={
                <>
                  <Button variant="secondary" size="sm" icon={<Printer className="size-3.5" />} onClick={() => setPrinting(true)}>Print view</Button>
                  <Button variant="secondary" size="sm" icon={<FileDown className="size-3.5" />} onClick={() => { downloadFile(`aegis-${type}-summary-${stamp}.md`, summaryMarkdown(meta.title, { ...built, rows }, filters, scope), 'text/markdown;charset=utf-8'); toast.success('Summary exported', 'Markdown summary downloaded.'); }}>Export summary</Button>
                  <Button size="sm" icon={<Download className="size-3.5" />} disabled={!rows.length} onClick={() => { downloadCSV(`aegis-${type}-report-${stamp}.csv`, rows); toast.success('CSV downloaded', `${rows.length} records exported from current state.`); }}>Download CSV</Button>
                </>
              }
            />
            <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
              <SearchInput value={q} onChange={setQ} placeholder="Search within report…" className="w-full sm:w-56" />
              <FilterSelect label="Location" value={communityId} onChange={setCommunityId} options={[{ value: 'all', label: 'All locations' }, ...assessments.map((a) => ({ value: a.community.id, label: a.community.name }))]} />
              <FilterSelect label="Resource" value={resource} onChange={setResource} options={[{ value: 'all', label: 'All resources' }, ...categories.map((c) => ({ value: c.key, label: c.shortName }))]} />
              {built.dated ? <DateRange value={range} onChange={setRange} /> : <span className="text-[11px] text-fg-subtle">Snapshot report: current state, no date range</span>}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 px-5 sm:grid-cols-4">
              {built.summary.map((s) => (
                <div key={s.label} className="rounded-md border border-line bg-surface px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-fg-subtle">{s.label}</p>
                  <p className="mono mt-0.5 truncate text-base font-bold text-fg">{s.value}</p>
                </div>
              ))}
              <div className="rounded-md border border-brand/25 bg-brand/[0.05] px-3 py-2">
                <p className="text-[10px] uppercase tracking-wider text-fg-subtle">Records in export</p>
                <p className="mono mt-0.5 text-base font-bold text-brand-bright">{rows.length}</p>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between px-5">
              <p className="text-xs font-semibold text-fg-muted">Report preview</p>
              <span className="flex items-center gap-2"><Badge>{built.columns.length} of {rows[0] ? Object.keys(rows[0]).length : built.columns.length} columns shown · CSV includes all</Badge><DemoTag /></span>
            </div>
            <DataTable className="mt-2" key={type} rows={rows} columns={columns} rowKey={(r) => JSON.stringify(r)} pageSize={12} dense />
          </Card>
        </div>
      </div>

      {printing && createPortal(
        <div className="print-root">
          <h1>AEGIS · {meta.title}</h1>
          <p style={{ fontSize: 11, color: '#555' }}>{orgName} · Generated {new Date().toLocaleString()} · {scope}</p>
          <p style={{ fontSize: 11, margin: '8px 0 12px' }}>{built.summary.map((s) => `${s.label}: ${s.value}`).join('  ·  ')}  ·  Records: {rows.length}</p>
          <table>
            <thead><tr>{built.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{built.columns.map((c) => <td key={c.key}>{String(r[c.key] ?? '')}</td>)}</tr>)}</tbody>
          </table>
          <p style={{ fontSize: 10, color: '#777', marginTop: 12 }}>Real Assam districts and localities (OpenStreetMap); {DEMO_MODE ? 'population, stock and operational records are simulated.' : 'records from the AEGIS PostgreSQL database (initially loaded from the demo seed); risk and forecasts are model output.'}</p>
        </div>,
        document.body,
      )}
    </>
  );
}
