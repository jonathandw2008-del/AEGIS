import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, FileText, FileQuestion, Image, Info, MapPin, Mic, Plus, ShieldCheck, ShieldX, Sparkles, XCircle, Navigation } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, FilterSelect, SearchInput, DataTable, ReportBadge, PriorityBadge, RiskBadge, SidePanel, Button, Modal, Field, Meter, SourceTag, Tabs, Badge, DemoTag, reportLabel, type Column } from '@/components/common';
import { useModel, useCategory, useCommunityName } from '@/hooks/useModel';
import { useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/hooks/useAuth';
import { FieldReportForm } from '@/components/field/FieldReportForm';
import { toast } from '@/store/useToastStore';
import { REPORT_CATEGORY_LABELS } from '@/data/reports';
import { confidenceBand, suggestedAction, reliabilityAssessment } from '@/services/verificationService';
import { RISK_WEIGHTS } from '@/services/predictionService';
import { runCore } from '@/services/modelService';
import { SERVER_MODE } from '@/services/api';
import type { Evidence, FieldReport, Priority, ReportCategory, ReportStatus } from '@/types';
import { fmt, fmtDateTime, fmtDays, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import { DEMO_MODE } from '@/services/provenance';

const evIcon: Record<Evidence['kind'], typeof Image> = { photo: Image, document: FileText, gps: Navigation, audio: Mic };

export default function VerificationPage() {
  const [params, setParams] = useSearchParams();
  const { assessments, byId, env } = useModel();
  const allReports = useAppStore((s) => s.reports);
  const { can, scope, role } = useAuth();
  // Coordinators work only their zones' reports; the impact preview still runs on the full shared dataset.
  const reports = useMemo(() => allReports.filter((r) => scope.inScope(r.communityId)), [allReports, scope]);
  const communities = useAppStore((s) => s.communities);
  const deliveries = useAppStore((s) => s.deliveries);
  const coefficients = useAppStore((s) => s.coefficients);
  const categories = useAppStore((s) => s.categories);
  const thresholds = useAppStore((s) => s.thresholds);
  const verifyReport = useAppStore((s) => s.verifyReport);
  const cat = useCategory();
  const name = useCommunityName();

  const [tab, setTab] = useState<ReportStatus | 'all'>('pending');
  const [category, setCategory] = useState<ReportCategory | 'all'>('all');
  const [prio, setPrio] = useState<Priority | 'all'>('all');
  const [community, setCommunity] = useState(params.get('c') ?? 'all');
  const [q, setQ] = useState('');
  const [action, setAction] = useState<Exclude<ReportStatus, 'pending'> | null>(null);
  const [note, setNote] = useState('');
  const [submitOpen, setSubmitOpen] = useState(false);
  const selectedId = params.get('r');
  const sel = reports.find((r) => r.id === selectedId) ?? null;
  const setSelected = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('r', id); else next.delete('r');
    setParams(next, { replace: true });
  };

  useEffect(() => { if (sel && tab !== 'all' && sel.status !== tab) setTab('all'); }, [sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = reports.filter(
    (r) =>
      (tab === 'all' || r.status === tab) &&
      (category === 'all' || r.category === category) &&
      (prio === 'all' || r.priority === prio) &&
      (community === 'all' || r.communityId === community) &&
      (!q || `${r.id} ${r.title} ${name(r.communityId)} ${r.source}`.toLowerCase().includes(q.toLowerCase())),
  );
  const count = (s: ReportStatus) => reports.filter((r) => r.status === s).length;
  const pendingConf = reports.filter((r) => r.status === 'pending');

  // Impact preview: what verifying this report would do to the risk score
  const impact = useMemo(() => {
    if (!sel) return null;
    const st = useAppStore.getState();
    const base = { communities, deliveries, coefficients, categories, thresholds, allocations: st.allocations, centralStock: st.centralStock, depotStock: st.depotStock, roadOverrides: st.roadOverrides, simulatedDays: st.simulatedDays, offline: false, lastSyncAt: st.lastSyncAt, observedWeather: st.observedWeather, observedGauges: st.observedGauges, simulation: !SERVER_MODE };
    const asIs = runCore({ ...base, reports: allReports }).byId.get(sel.communityId)!;
    const ifVerified = runCore({ ...base, reports: allReports.map((r) => (r.id === sel.id ? { ...r, status: 'verified' as const } : r)) }).byId.get(sel.communityId)!;
    const key = sel.resource;
    return {
      before: key ? asIs.forecasts[key]?.riskScore : asIs.riskScore,
      after: key ? ifVerified.forecasts[key]?.riskScore : ifVerified.riskScore,
      beforeRisk: key ? asIs.forecasts[key]?.risk : asIs.risk,
      afterRisk: key ? ifVerified.forecasts[key]?.risk : ifVerified.risk,
    };
  }, [sel, communities, deliveries, coefficients, categories, thresholds, allReports]);

  const a = sel ? byId.get(sel.communityId) : null;
  const f = sel && a && sel.resource ? a.forecasts[sel.resource] : null;
  const suggestion = sel ? suggestedAction(sel, f ? f.stock / f.dailyDemand : null) : null;
  const reliability = useMemo(() => {
    if (!sel) return null;
    const g = sel.payload?.gaugeId ? env.gauges.find((x) => x.id === sel.payload!.gaugeId) : undefined;
    return reliabilityAssessment(sel, { reports, onHandDays: f ? f.stock / f.dailyDemand : null, hydro: g ? env.hydroById.get(g.id) : undefined, gaugeWarningM: g?.warningM, road: sel.payload?.roadId ? env.roadsById.get(sel.payload.roadId) : undefined });
  }, [sel, reports, f, env]);
  const effects = (() => {
    const p = sel?.payload;
    if (!sel || !p) return [] as string[];
    const out: string[] = [];
    if (p.inventory) out.push(`Set ${cat(p.inventory.resource).name} stock to ${fmt(p.inventory.quantity)} ${cat(p.inventory.resource).unit} (system: ${fmt(byId.get(sel.communityId)!.community.inventory[p.inventory.resource])})`);
    if (p.requirement) out.push(`Flag requirement of ${fmt(p.requirement.quantity)} ${cat(p.requirement.resource).unit} ${cat(p.requirement.resource).name.toLowerCase()} (raises report factor)`);
    if (p.populationDelta) out.push(`Change population by ${p.populationDelta > 0 ? '+' : ''}${fmt(p.populationDelta)}; demand recalculated${p.populationDelta > 0 ? '; displacement alert raised' : ''}`);
    if (p.roadId) out.push(`Mark ${env.roadsById.get(p.roadId)?.name ?? p.roadId} ${p.bridgeDamaged ? 'closed (bridge damaged)' : p.roadStatus ?? 'closed'} → routes, ETAs and lead times recalculated`);
    if (p.gaugeId) out.push(`Add ${p.waterLevelRiseM ?? 0} m observed rise to ${env.gauges.find((g) => g.id === p.gaugeId)?.name} → flood risk, crossings and alerts updated`);
    if (p.weather) out.push(`Override today's ${DEMO_MODE ? 'simulated' : 'feed'} weather with field observation (${p.weather.rainfallMm} mm, ${p.weather.tempC}°C, ${p.weather.windKph} km/h, ${p.weather.visibilityKm} km)`);
    return out;
  })();

  const doAction = () => {
    if (!sel || !action) return;
    if (action === 'rejected' && !note.trim()) return;
    verifyReport(sel.id, action, note.trim() || (action === 'verified' ? 'Verified by operator' : 'Additional evidence requested from source'));
    toast[action === 'verified' ? 'success' : action === 'rejected' ? 'error' : 'warning'](
      `${sel.id} ${action === 'verified' ? 'verified' : action === 'rejected' ? 'rejected' : 'returned for evidence'}`,
      action === 'verified' ? (effects.length ? `Applied: ${effects.length} update(s) across modules.` : 'Now included in risk scoring and allocation recommendations.') : action === 'rejected' ? 'Excluded from operational data.' : 'Source notified (simulated).',
    );
    setAction(null);
    setNote('');
  };

  const cols: Column<FieldReport>[] = [
    { key: 'id', header: 'Report', sortValue: (r) => r.id, cell: (r) => <span className="mono text-xs text-fg">{r.id}</span> },
    { key: 't', header: 'Summary', sortValue: (r) => r.title, cell: (r) => <div className="max-w-[280px]"><p className="truncate font-semibold text-fg">{r.title}</p><p className="truncate text-[11px] text-fg-subtle">{name(r.communityId)} · {REPORT_CATEGORY_LABELS[r.category]}</p></div> },
    { key: 'src', header: 'Source', sortValue: (r) => r.source, cell: (r) => <span className="text-xs">{r.source}</span>, hideBelow: 'lg' },
    { key: 'conf', header: 'Confidence', sortValue: (r) => r.confidence, cell: (r) => <div className="flex w-24 items-center gap-2"><Meter value={r.confidence} max={100} tone={confidenceBand(r.confidence).tone} /><span className="mono text-[10px]">{r.confidence}</span></div>, hideBelow: 'md' },
    { key: 'p', header: 'Priority', sortValue: (r) => ['low', 'medium', 'high', 'critical'].indexOf(r.priority), cell: (r) => <PriorityBadge priority={r.priority} /> },
    { key: 'at', header: 'Submitted', sortValue: (r) => +new Date(r.submittedAt), cell: (r) => <span className="text-xs">{timeAgo(r.submittedAt)}</span>, hideBelow: 'md' },
    { key: 's', header: 'Status', align: 'right', sortValue: (r) => r.status, cell: (r) => <ReportBadge status={r.status} /> },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Verify-or-Act"
        title={can('report.verify') ? 'Verification centre' : 'Report status'}
        description={scope.global
          ? 'Field reports are checked before they count as confirmed operational information. Only verified reports influence risk scores and allocation recommendations.'
          : `Reports from your district (${scope.zones.join(', ')}). Track each report as an administrator verifies it, rejects it or asks for more evidence. Verified stock, population and road reports then update shared data.`}
        actions={can('report.submit') ? <Button icon={<Plus className="size-4" />} onClick={() => setSubmitOpen(true)}>Submit field report</Button> : undefined}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard index={0} label="Awaiting review" value={count('pending')} icon={<FileQuestion className="size-4" />} tone="info" />
        <KpiCard index={1} label="Needs evidence" value={count('needs_evidence')} icon={<AlertCircle className="size-4" />} tone="warning" />
        <KpiCard index={2} label="Verified" value={count('verified')} icon={<ShieldCheck className="size-4" />} tone="success" hint="Influencing decisions" />
        <KpiCard index={3} label="Rejected" value={count('rejected')} icon={<ShieldX className="size-4" />} tone="critical" />
        <KpiCard index={4} label="Avg. confidence (queue)" value={pendingConf.length ? pendingConf.reduce((s, r) => s + r.confidence, 0) / pendingConf.length : 0} format={(n) => `${Math.round(n)}`} icon={<Sparkles className="size-4" />} hint="Illustrative values" />
      </div>

      <div className={cn('mt-4 grid gap-4', sel && 'xl:grid-cols-[1fr_440px]')}>
        <Card className="min-w-0">
          <CardHeader
            title="Verification queue"
            subtitle="Select a report to review evidence and act"
            icon={<ShieldCheck className="size-4" />}
            actions={<Tabs value={tab} onChange={setTab} tabs={[{ value: 'pending', label: 'Pending', count: count('pending') }, { value: 'needs_evidence', label: 'Evidence', count: count('needs_evidence') }, { value: 'verified', label: 'Verified', count: count('verified') }, { value: 'rejected', label: 'Rejected', count: count('rejected') }, { value: 'all', label: 'All', count: reports.length }]} />}
          />
          <div className="flex flex-wrap gap-2 px-5 pt-4">
            <SearchInput value={q} onChange={setQ} placeholder="Search reports…" className="w-full sm:w-56" />
            <FilterSelect label="Category" value={category} onChange={setCategory} options={[{ value: 'all', label: 'All categories' }, ...Object.entries(REPORT_CATEGORY_LABELS).map(([k, v]) => ({ value: k as ReportCategory, label: v }))]} />
            <FilterSelect label="Priority" value={prio} onChange={setPrio} options={[{ value: 'all', label: 'All priorities' }, { value: 'critical', label: 'Critical' }, { value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} />
            <FilterSelect label="Location" value={community} onChange={setCommunity} options={[{ value: 'all', label: 'All locations' }, ...assessments.map((x) => ({ value: x.community.id, label: x.community.name }))]} />
          </div>
          <DataTable className="mt-3" rows={rows} columns={cols} rowKey={(r) => r.id} selectedKey={selectedId} onRowClick={(r) => setSelected(r.id)} initialSort={{ key: 'p', dir: 'desc' }} pageSize={10} />
        </Card>

        <SidePanel
          open={!!sel}
          onClose={() => setSelected(null)}
          title={sel ? `${sel.id} · ${REPORT_CATEGORY_LABELS[sel.category]}` : ''}
          subtitle={sel && <span className="flex flex-wrap items-center gap-2"><ReportBadge status={sel.status} /><PriorityBadge priority={sel.priority} /><span className="flex items-center gap-1"><MapPin className="size-3" />{name(sel.communityId)}</span></span>}
          actions={
            sel && (
              <>
                {can('report.verify', { communityId: sel.communityId }) ? (
                  <>
                    <Button size="sm" variant="success" icon={<CheckCircle2 className="size-3.5" />} disabled={sel.status === 'verified'} onClick={() => { setNote(''); setAction('verified'); }}>Verify</Button>
                    <Button size="sm" variant="danger" icon={<XCircle className="size-3.5" />} disabled={sel.status === 'rejected'} onClick={() => { setNote(''); setAction('rejected'); }}>Reject</Button>
                    <Button size="sm" variant="secondary" icon={<FileQuestion className="size-3.5" />} disabled={sel.status === 'needs_evidence'} onClick={() => { setNote(''); setAction('needs_evidence'); }}>Request evidence</Button>
                  </>
                ) : <Badge>{role.readOnly ? 'Read-only' : scope.inScope(sel.communityId) ? 'Awaiting administrator verification' : 'Outside your district'}</Badge>}
              </>
            )
          }
        >
          {sel && a && (
            <div className="space-y-5 text-[12px]">
              <div>
                <h4 className="text-sm font-semibold text-fg">{sel.title}</h4>
                <p className="mt-1 leading-relaxed text-fg-muted">{sel.description}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <KV k="Location" v={name(sel.communityId)} />
                <KV k="Reported resource" v={sel.resource ? cat(sel.resource).name : 'Not resource-specific'} />
                <KV k="Source" v={sel.source} />
                <KV k="Submitted" v={fmtDateTime(sel.submittedAt)} />
              </div>
              {sel.origin === 'offline' && <p className="flex items-center gap-2 text-[11px] text-warning"><SourceTag source="PROVISIONAL" />Captured offline and synced later.</p>}

              {effects.length > 0 && (
                <div className="rounded-md border border-info/25 bg-info/[0.05] p-3">
                  <p className="eyebrow mb-1.5">{sel.status === 'verified' ? 'Applied on verification' : 'On verification this will'}</p>
                  <ul className="space-y-1 text-fg-muted">{effects.map((e) => <li key={e}>• {e}</li>)}</ul>
                </div>
              )}

              {reliability && (
                <div className="rounded-md border border-line bg-surface p-3">
                  <div className="flex items-center justify-between">
                    <span className="eyebrow">Reliability assessment</span>
                    <span className={cn('mono text-sm font-bold', reliability.score >= 70 ? 'text-success' : reliability.score >= 45 ? 'text-warning' : 'text-critical')}>{reliability.score}/100</span>
                  </div>
                  <ul className="mt-2 space-y-1.5">
                    {reliability.checks.map((c) => (
                      <li key={c.label} className="flex gap-2">
                        <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-[9px] font-bold', c.pass === true ? 'bg-success/15 text-success' : c.pass === false ? 'bg-critical/15 text-critical' : 'bg-elevated text-fg-subtle')}>{c.pass === true ? '✓' : c.pass === false ? '✕' : '–'}</span>
                        <span><span className="font-medium text-fg-muted">{c.label}</span> <span className="text-fg-subtle">· {c.detail}</span></span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[10px] text-fg-subtle">Rule-based checks to support the verifier. Nothing is verified automatically.</p>
                </div>
              )}

              <div>
                <p className="eyebrow mb-2">Evidence</p>
                {sel.evidence.length === 0 ? (
                  <p className="rounded-md border border-dashed border-warning/40 bg-warning/5 px-3 py-2 text-warning">No evidence attached.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {sel.evidence.map((e) => {
                      const Icon = evIcon[e.kind];
                      return (
                        <div key={e.id} className="flex items-center gap-2 rounded-md border border-line bg-surface p-2">
                          {e.thumbnail ? <img src={e.thumbnail} alt={e.label} className="size-9 shrink-0 rounded object-cover" /> : <span className="grid size-9 shrink-0 place-items-center rounded bg-elevated text-fg-subtle"><Icon className="size-4" /></span>}
                          <span className="min-w-0"><span className="block truncate font-medium text-fg-muted">{e.label}</span><span className="text-[10px] uppercase text-fg-subtle">{e.kind}</span></span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-md border border-line bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="eyebrow">Confidence score</span>
                  <span className="flex items-center gap-2"><Badge tone={confidenceBand(sel.confidence).tone}>{confidenceBand(sel.confidence).label}</Badge><span className="mono text-sm font-bold text-fg">{sel.confidence}</span></span>
                </div>
                <Meter className="mt-2" value={sel.confidence} max={100} tone={confidenceBand(sel.confidence).tone} />
                <p className="mt-2 text-[10px] text-fg-subtle">Illustrative demo value based on source type and evidence. Not a calibrated model.</p>
              </div>

              <div className="rounded-md border border-line bg-surface p-3">
                <p className="eyebrow mb-2">Related inventory information</p>
                {f ? (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div><p className="mono font-bold text-fg">{fmt(f.stock)}</p><p className="text-[10px] text-fg-subtle">{cat(f.resource).unit} on hand</p></div>
                    <div><p className="mono font-bold text-fg">{fmtDays(f.stock / f.dailyDemand)}</p><p className="text-[10px] text-fg-subtle">cover</p></div>
                    <div className="flex flex-col items-center gap-1"><RiskBadge risk={f.risk} /><p className="text-[10px] text-fg-subtle">current risk</p></div>
                  </div>
                ) : (
                  <p className="text-fg-muted">Community risk: <span className="font-semibold text-fg">{a.riskScore}</span> ({a.risk}). Accessibility: {a.community.accessibility}.</p>
                )}
                {impact && impact.before !== undefined && (
                  <p className="mt-3 border-t border-line pt-2 text-[11px] text-fg-muted">
                    {sel.status === 'verified' ? 'This verified report contributes to the current score.' : <>If verified: risk score <span className="mono text-fg">{impact.before}</span> → <span className="mono font-bold text-brand-bright">{impact.after}</span>{impact.beforeRisk !== impact.afterRisk && <> ({impact.beforeRisk} → <span className="font-semibold">{impact.afterRisk}</span>)</>}.</>}
                  </p>
                )}
              </div>

              {suggestion && sel.status !== 'verified' && sel.status !== 'rejected' && (
                <div className="rounded-md border border-brand/25 bg-brand/[0.05] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-brand-bright">Suggested next step (rule-based, not applied automatically)</p>
                  <p className="mt-1 text-fg-muted"><span className="font-semibold text-fg">{reportLabel[suggestion.action]}</span> · {suggestion.why}</p>
                </div>
              )}

              <div>
                <p className="eyebrow mb-2">Verification history</p>
                <ol className="relative space-y-3 border-l border-line pl-4">
                  {[...sel.history].reverse().map((h, i) => (
                    <li key={i} className="relative">
                      <span className={cn('absolute -left-[21px] top-1 size-2.5 rounded-full ring-4 ring-card', h.status === 'verified' ? 'bg-success' : h.status === 'rejected' ? 'bg-critical' : h.status === 'needs_evidence' ? 'bg-warning' : 'bg-info')} />
                      <p className="font-semibold text-fg">{reportLabel[h.status]} <span className="font-normal text-fg-subtle">· {h.by}</span></p>
                      {h.note && <p className="text-fg-subtle">{h.note}</p>}
                      <p className="text-[10px] text-fg-subtle">{fmtDateTime(h.at)}</p>
                    </li>
                  ))}
                </ol>
              </div>
              {sel.status === 'verified' && sel.resource && (
                <Link to={`/dashboard/allocation?c=${sel.communityId}&r=${sel.resource}`} className="inline-flex h-9 items-center rounded-md bg-brand px-4 text-xs font-semibold text-canvas hover:bg-brand-bright">Act: open allocation for this need →</Link>
              )}
            </div>
          )}
        </SidePanel>
      </div>

      <Card className="mt-4 flex gap-3 p-5 text-[12px] text-fg-muted">
        <Info className="mt-0.5 size-4 shrink-0 text-brand" />
        <p><span className="font-semibold text-fg">Verify-or-act rule:</span> a verified report naming a resource sets that resource's report factor to 1.0 ({RISK_WEIGHTS.reports * 100}% of the risk score). Verified access, infrastructure or flood issues add 0.5 to every resource. Verified structured reports also update data: inventory counts, population, road status, river levels and weather observations flow into routes, forecasts and alerts. Pending, rejected and evidence-requested reports never change operational data. <DemoTag>Demo rule</DemoTag></p>
      </Card>

      <Modal
        open={!!action}
        onClose={() => setAction(null)}
        title={action === 'verified' ? 'Verify report' : action === 'rejected' ? 'Reject report' : 'Request additional evidence'}
        description={sel ? `${sel.id} · ${sel.title}` : ''}
        size="sm"
        footer={<><Button variant="ghost" onClick={() => setAction(null)}>Cancel</Button><Button variant={action === 'rejected' ? 'danger' : action === 'verified' ? 'success' : 'primary'} onClick={doAction} disabled={action === 'rejected' && !note.trim()}>Confirm</Button></>}
      >
        <Field label={action === 'rejected' ? 'Reason for rejection (required)' : 'Verification note (optional)'} htmlFor="vnote" error={action === 'rejected' && !note.trim() ? 'A reason is required to reject a report.' : undefined}>
          <textarea id="vnote" className="field min-h-24" value={note} onChange={(e) => setNote(e.target.value)} placeholder={action === 'verified' ? 'e.g. Confirmed by radio call with village council' : action === 'rejected' ? 'e.g. Inventory data contradicts report' : 'e.g. Please send a photo and GPS location'} />
        </Field>
        {action === 'verified' && <p className="mt-3 text-[11px] text-fg-subtle">Once verified, this report will influence risk scores and allocation priorities.</p>}
      </Modal>

      <SubmitReportModal open={submitOpen} onClose={() => setSubmitOpen(false)} onSubmitted={(id) => { setTab('pending'); setSelected(id); }} />
    </>
  );
}

const KV = ({ k, v }: { k: string; v: string }) => (
  <div className="rounded-md border border-line bg-surface px-3 py-2"><p className="text-[10px] uppercase tracking-wider text-fg-subtle">{k}</p><p className="mt-0.5 truncate font-medium text-fg">{v}</p></div>
);

function SubmitReportModal({ open, onClose, onSubmitted }: { open: boolean; onClose: () => void; onSubmitted: (id: string) => void }) {
  return (
    <Modal open={open} onClose={onClose} size="xl" title="Submit field report" description="Same form as Field Reporting. Stored in this browser's offline database and queued for sync.">
      <FieldReportForm compact onSubmitted={(r) => { onClose(); onSubmitted(r.id); }} />
    </Modal>
  );
}
