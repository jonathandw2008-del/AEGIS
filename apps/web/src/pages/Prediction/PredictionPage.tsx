import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, AlertTriangle, CalendarClock, Gauge, Info, LineChart as LineIcon, ListOrdered, Sigma, TrendingDown } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, FilterSelect, RiskBadge, DataTable, Modal, Meter, Tabs, riskTone, Button, type Column } from '@/components/common';
import { ChartCard, ChartTooltip, axisProps, gridProps, cursorStyle, lineCursor, GradientDefs, Legend } from '@/components/charts/ChartKit';
import { useModel, useCategory, useCommunityName } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { projectSeries, projectedStockAt, consumptionHistory, RISK_WEIGHTS, arrivalDay } from '@/services/predictionService';
import { OutlookPanel } from '@/components/dashboard/Outlook';
import type { ResourceForecast, ResourceKey, RiskLevel } from '@/types';
import { C } from '@/utils/tokens';
import { fmt, fmtDate, fmtDays } from '@/utils/format';
import { DEMO_MODE } from '@/services/provenance';

export default function PredictionPage() {
  const [params, setParams] = useSearchParams();
  const { assessments, byId, forecasts, networkDemand } = useModel();
  const { can, canOpen } = useAuth();
  const categories = useAppStore((s) => s.categories).filter((c) => c.enabled);
  const thresholds = useAppStore((s) => s.thresholds);
  const cat = useCategory();
  const name = useCommunityName();

  const [communityId, setCommunityId] = useState(() => { const c = params.get('c') ?? 'c-tingkhong'; return assessments.some((x) => x.community.id === c) ? c : assessments[0].community.id; });
  const [resource, setResource] = useState<ResourceKey>((params.get('r') as ResourceKey) ?? 'water');
  const [horizon, setHorizon] = useState(String(thresholds.forecastHorizon));
  const [riskFilter, setRiskFilter] = useState<RiskLevel | 'all'>('all');
  const [detail, setDetail] = useState<ResourceForecast | null>(null);
  const [view, setView] = useState<'compare' | 'trend'>('compare');
  useEffect(() => { const c = params.get('c'); if (c && assessments.some((x) => x.community.id === c)) setCommunityId(c); }, [params, byId]);

  const H = Number(horizon);
  const a = byId.get(communityId) ?? assessments[0];
  const f = a.forecasts[resource] ?? Object.values(a.forecasts)[0];
  const series = useMemo(() => projectSeries(f, H), [f, a, H]);
  const history = useMemo(() => consumptionHistory(`${a.community.id}-${f.resource}`, f.dailyDemand, 30), [a, f]);
  const critLine = f.dailyDemand * thresholds.criticalDays;

  const filtered = forecasts.filter((x) => riskFilter === 'all' || x.risk === riskFilter);
  const withinHorizon = forecasts.filter((x) => x.dailyDemand > 0 && x.stock / x.dailyDemand <= H);
  const earliest = [...forecasts].filter((x) => x.shortageDate).sort((x, y) => +new Date(x.shortageDate!) - +new Date(y.shortageDate!))[0];
  const networkCover = (() => {
    const totalStock = categories.reduce((s, c) => s + assessments.reduce((t, x) => t + x.community.inventory[c.key], 0) / (networkDemand[c.key] || 1), 0);
    return totalStock / categories.length;
  })();

  const timeline = withinHorizon
    .map((x) => ({ key: `${x.communityId}:${x.resource}`, label: `${name(x.communityId).split(' ')[0]} · ${cat(x.resource).shortName}`, days: +(x.stock / x.dailyDemand).toFixed(1), risk: x.risk, f: x }))
    .sort((x, y) => x.days - y.days)
    .slice(0, 14);

  const dist = [0, 20, 40, 60, 80].map((lo) => ({ range: `${lo}–${lo + 19}`, count: filtered.filter((x) => x.riskScore >= lo && x.riskScore < lo + 20).length, lo }));
  const locCompare = assessments
    .map((x) => ({ name: x.community.name.split(' ')[0], id: x.community.id, critical: Object.values(x.forecasts).filter((y) => y.risk === 'critical').length, warning: Object.values(x.forecasts).filter((y) => y.risk === 'warning').length }))
    .sort((x, y) => y.critical * 10 + y.warning - (x.critical * 10 + x.warning));

  const compareData = categories.map((c) => {
    const fc = a.forecasts[c.key];
    return { name: c.shortName, current: fc ? Math.round((fc.stock / fc.dailyDemand) * 10) / 10 : 0, projected: fc ? Math.round((projectedStockAt(fc, H) / fc.dailyDemand) * 10) / 10 : 0 };
  });

  const columns: Column<ResourceForecast>[] = [
    { key: 'loc', header: 'Location', sortValue: (x) => name(x.communityId), cell: (x) => <span className="font-semibold text-fg">{name(x.communityId)}</span> },
    { key: 'res', header: 'Resource', sortValue: (x) => x.resource, cell: (x) => cat(x.resource).shortName },
    { key: 'stock', header: 'Stock', align: 'right', sortValue: (x) => x.stock, cell: (x) => <span className="mono">{fmt(x.stock)} <span className="text-fg-subtle">{cat(x.resource).unit}</span></span>, hideBelow: 'md' },
    { key: 'dd', header: 'Demand / day', align: 'right', sortValue: (x) => x.dailyDemand, cell: (x) => <span className="mono">{fmt(x.dailyDemand)}</span>, hideBelow: 'lg' },
    { key: 'days', header: 'Days left', align: 'right', sortValue: (x) => x.stock / x.dailyDemand, cell: (x) => <span className="mono">{fmtDays(x.stock / x.dailyDemand)}</span> },
    { key: 'date', header: 'Shortage date', sortValue: (x) => (x.shortageDate ? +new Date(x.shortageDate) : Infinity), cell: (x) => <span className="text-xs">{fmtDate(x.shortageDate, { day: '2-digit', month: 'short' })}</span>, hideBelow: 'md' },
    { key: 'proj', header: `Stock at D+${H}`, align: 'right', sortValue: (x) => projectedStockAt(x, H), cell: (x) => { const p = projectedStockAt(x, H); return <span className={`mono ${p <= 0 ? 'text-critical' : ''}`}>{p <= 0 ? 'Stock-out' : fmt(p)}</span>; }, hideBelow: 'lg' },
    { key: 'score', header: 'Risk', align: 'right', sortValue: (x) => x.riskScore, cell: (x) => <div className="flex items-center justify-end gap-2"><span className="mono text-xs">{x.riskScore}</span><RiskBadge risk={x.risk} /></div> },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Predictive Shortage Detection"
        title="Shortage prediction"
        description="Deterministic, rule-based forecasting. Every score shows its contributing factors. This prototype does not use a trained AI model."
        actions={
          <>
            <FilterSelect label="Location" value={a.community.id} onChange={(v) => { setCommunityId(v); setParams({ c: v }, { replace: true }); }} options={assessments.map((x) => ({ value: x.community.id, label: x.community.name }))} />
            <FilterSelect label="Resource" value={f.resource} onChange={setResource} options={categories.map((c) => ({ value: c.key, label: c.name }))} />
            <FilterSelect label="Forecast horizon" value={horizon} onChange={setHorizon} options={[7, 14, 30, 60].map((d) => ({ value: String(d), label: `${d}-day horizon` }))} />
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard index={0} label="Critical risk pairs" value={forecasts.filter((x) => x.risk === 'critical').length} icon={<AlertTriangle className="size-4" />} tone="critical" hint="Community × resource" />
        <KpiCard index={1} label="Warning risk pairs" value={forecasts.filter((x) => x.risk === 'warning').length} icon={<Activity className="size-4" />} tone="warning" />
        <KpiCard index={2} label={`Stock-outs within ${H} d`} value={withinHorizon.length} icon={<TrendingDown className="size-4" />} hint="Without resupply" />
        <KpiCard index={3} label="Avg. local cover" value={networkCover} format={(n) => `${n.toFixed(1)} d`} icon={<Gauge className="size-4" />} tone="info" hint="Across all categories" />
        <KpiCard index={4} label="Earliest stock-out" value={earliest ? Math.max(0, (+new Date(earliest.shortageDate!) - Date.now()) / 86400000) : 0} format={(n) => `${n.toFixed(1)} d`} icon={<CalendarClock className="size-4" />} tone="critical" hint={earliest ? `${name(earliest.communityId)} · ${cat(earliest.resource).shortName}` : '—'} />
      </div>

      <OutlookPanel className="mt-4" />

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <ChartCard
          title={`Inventory depletion · ${a.community.name} · ${cat(f.resource).name}`}
          subtitle={`Projected stock = stock − ${fmt(f.dailyDemand)} ${cat(f.resource).unit}/day × days${f.incoming ? ` · +${fmt(f.incoming)} incoming ${Number.isFinite(arrivalDay(f)) ? `on day ${arrivalDay(f)}` : '(blocked)'}` : ''}`}
          icon={<TrendingDown className="size-4" />}
          height={320}
          actions={<RiskBadge risk={f.risk} />}
          footer={<Legend items={[{ label: 'Projected (with in-flight resupply)', color: C.brand }, { label: 'Without resupply', color: C.fgSubtle, dashed: true }, { label: `Critical level (${thresholds.criticalDays} d of demand)`, color: C.critical, dashed: true }, { label: `Effective lead time (${a.effectiveLeadTime} d)`, color: C.amber, dashed: true }]} />}
        >
          <AreaChart data={series}>
            <GradientDefs id="dep" color={C.brand} />
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...axisProps} interval={Math.max(0, Math.floor(H / 8) - 1)} />
            <YAxis {...axisProps} width={52} tickFormatter={(v) => fmt(v)} />
            <Tooltip content={<ChartTooltip unit={cat(f.resource).unit} />} cursor={lineCursor} />
            <ReferenceLine y={critLine} stroke={C.critical} strokeDasharray="4 4" />
            <ReferenceLine x={`D+${a.effectiveLeadTime}`} stroke={C.amber} strokeDasharray="4 4" />
            <Area type="monotone" dataKey="withoutResupply" name="Without resupply" stroke={C.fgSubtle} strokeDasharray="5 5" fill="transparent" strokeWidth={1.5} />
            <Area type="monotone" dataKey="projected" name="Projected stock" stroke={C.brand} fill="url(#dep)" strokeWidth={2.2} />
          </AreaChart>
        </ChartCard>

        <Card>
          <CardHeader title="Prediction detail" subtitle="Transparent factor breakdown" icon={<Sigma className="size-4" />} actions={<Button size="sm" variant="ghost" onClick={() => setDetail(f)}>Expand</Button>} />
          <FactorBreakdown f={f} leadTime={a.effectiveLeadTime} baseline={a.community.leadTimeDays} modifiers={a.demandModifiers.filter((m) => m.resource === f.resource)} />
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="flex flex-col">
          <CardHeader
            title={view === 'compare' ? 'Current vs projected inventory' : 'Demand trend'}
            subtitle={view === 'compare' ? `${a.community.name}: days of cover today vs at D+${H} (incl. in-flight resupply)` : DEMO_MODE ? `${cat(f.resource).name}: simulated consumption (last 30 days) vs modelled demand` : `${cat(f.resource).name}: modelled daily demand (no consumption history is recorded in the database)`}
            icon={<LineIcon className="size-4" />}
            actions={<Tabs value={view} onChange={setView} tabs={[{ value: 'compare', label: 'Compare' }, { value: 'trend', label: 'Trend' }]} />}
          />
          <div className="h-[260px] px-3 pb-4 pt-4">
            <ChartFrame>
              {view === 'compare' ? (
                <BarChart data={compareData} barGap={3}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="name" {...axisProps} />
                  <YAxis {...axisProps} width={34} unit="d" />
                  <Tooltip content={<ChartTooltip unit="days" />} cursor={cursorStyle} />
                  <ReferenceLine y={a.effectiveLeadTime} stroke={C.amber} strokeDasharray="4 4" label={{ value: 'lead time', fill: C.amber, fontSize: 10, position: 'insideTopRight' }} />
                  <Bar dataKey="current" name="Today" fill={C.fgSubtle} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="projected" name={`D+${H}`} fill={C.brand} radius={[4, 4, 0, 0]} />
                </BarChart>
              ) : (
                <LineChart data={history}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="day" {...axisProps} interval={4} />
                  <YAxis {...axisProps} width={48} tickFormatter={(v) => fmt(v)} />
                  <Tooltip content={<ChartTooltip unit={cat(f.resource).unit} />} cursor={lineCursor} />
                  {DEMO_MODE && <Line type="monotone" dataKey="consumption" name="Consumption (simulated)" stroke={C.brand} strokeWidth={2} dot={false} />}
                  <Line type="monotone" dataKey="demand" name="Modelled demand" stroke={C.fgSubtle} strokeDasharray="5 5" dot={false} />
                </LineChart>
              )}
            </ChartFrame>
          </div>
        </Card>

        <ChartCard title="Shortage forecast timeline" subtitle={`Days until on-hand stock-out (≤ ${H} d), soonest first. Click a bar for details.`} icon={<CalendarClock className="size-4" />} height={300}>
          <BarChart data={timeline} layout="vertical" margin={{ left: 8, right: 20 }} onClick={(e) => { const p = (e as { activePayload?: { payload: { f: ResourceForecast } }[] })?.activePayload?.[0]?.payload; if (p) setDetail(p.f); }}>
            <CartesianGrid {...gridProps} horizontal={false} vertical />
            <XAxis type="number" {...axisProps} domain={[0, H]} unit="d" />
            <YAxis type="category" dataKey="label" {...axisProps} width={128} interval={0} tick={{ fill: "var(--color-fg-subtle)", fontSize: 10 }} />
            <Tooltip content={<ChartTooltip unit="days" />} cursor={cursorStyle} />
            <ReferenceLine x={thresholds.criticalDays} stroke={C.critical} strokeDasharray="4 4" />
            <Bar dataKey="days" name="Days to stock-out" radius={[0, 4, 4, 0]} barSize={10} className="cursor-pointer">
              {timeline.map((t) => <Cell key={t.key} fill={t.risk === 'critical' ? C.critical : t.risk === 'warning' ? C.warning : C.fgSubtle} />)}
            </Bar>
          </BarChart>
        </ChartCard>

        <ChartCard title="Risk distribution" subtitle="Count of community-resource pairs by risk score band" icon={<Gauge className="size-4" />} height={240}>
          <BarChart data={dist}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="range" {...axisProps} />
            <YAxis {...axisProps} width={30} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="count" name="Pairs" radius={[4, 4, 0, 0]}>
              {dist.map((d) => <Cell key={d.lo} fill={d.lo >= 60 ? C.critical : d.lo >= 40 ? C.warning : C.success} />)}
            </Bar>
          </BarChart>
        </ChartCard>

        <ChartCard title="Location-wise shortage comparison" subtitle="Resources at critical and warning level per community. Click to select." icon={<ListOrdered className="size-4" />} height={240}>
          <BarChart data={locCompare} onClick={(e) => { const id = (e as { activePayload?: { payload: { id: string } }[] })?.activePayload?.[0]?.payload.id; if (id) { setCommunityId(id); setParams({ c: id }, { replace: true }); } }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={46} />
            <YAxis {...axisProps} width={24} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="critical" name="Critical" stackId="a" fill={C.critical} className="cursor-pointer" />
            <Bar dataKey="warning" name="Warning" stackId="a" fill={C.warning} radius={[4, 4, 0, 0]} className="cursor-pointer" />
          </BarChart>
        </ChartCard>
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Critical location ranking"
          subtitle="All community-resource forecasts. Click a row to open prediction details."
          icon={<ListOrdered className="size-4" />}
          actions={<FilterSelect label="Risk level" value={riskFilter} onChange={setRiskFilter} options={[{ value: 'all', label: 'All risk levels' }, { value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'stable', label: 'Stable' }]} />}
        />
        <DataTable className="mt-3" rows={filtered} columns={columns} rowKey={(x) => `${x.communityId}:${x.resource}`} onRowClick={setDetail} initialSort={{ key: 'score', dir: 'desc' }} pageSize={10} />
      </Card>

      <Card className="mt-4 p-5">
        <div className="flex gap-3">
          <Info className="mt-0.5 size-4 shrink-0 text-brand" />
          <div className="space-y-1.5 text-[12px] leading-relaxed text-fg-muted">
            <p className="font-semibold text-fg">How the forecast works (transparent rule-based model)</p>
            <p><span className="mono text-fg">Days remaining = (stock + incoming) ÷ population-weighted daily demand</span>. <span className="mono text-fg">Projected stock(d) = stock − demand × d</span>, with in-flight deliveries added on their modelled arrival day (blocked routes deliver nothing). <span className="mono text-fg">Effective lead time</span> uses the best open route after weather, river levels and closures. Weather adjusts demand (heating fuel below 5°C, water above 32°C, flood sanitation).</p>
            <p>Risk score = Σ weight × factor: stock vs lead time {RISK_WEIGHTS.stock * 100}%, vulnerability {RISK_WEIGHTS.vulnerability * 100}%, criticality {RISK_WEIGHTS.criticality * 100}%, accessibility {RISK_WEIGHTS.access * 100}%, verified reports {RISK_WEIGHTS.reports * 100}%, weather/flood/road conditions {RISK_WEIGHTS.environment * 100}%, gated by stock urgency so ample stock caps risk. Critical ≥ 68, warning ≥ 45. Thresholds are {can('settings.system') ? <>editable in <Link to="/dashboard/settings#thresholds" className="text-brand hover:text-brand-bright">Settings</Link></> : 'set by an administrator'}.</p>
          </div>
        </div>
      </Card>

      <Modal open={!!detail} onClose={() => setDetail(null)} size="lg" title={detail ? `${name(detail.communityId)} · ${cat(detail.resource).name}` : ''} description="Prediction details: transparent factor breakdown">
        {detail && (
          <>
            <FactorBreakdown f={detail} leadTime={byId.get(detail.communityId)!.effectiveLeadTime} baseline={byId.get(detail.communityId)!.community.leadTimeDays} modifiers={byId.get(detail.communityId)!.demandModifiers.filter((m) => m.resource === detail.resource)} />
            <div className="mt-4 flex flex-wrap gap-2">
              {canOpen('allocation') && <Link to={`/dashboard/allocation?c=${detail.communityId}&r=${detail.resource}`} className="inline-flex h-9 items-center rounded-md bg-brand px-4 text-xs font-semibold text-canvas hover:bg-brand-bright">{can('allocation.approve') ? 'Allocate to this need' : 'Request supplies for this need'}</Link>}
              <Button size="md" variant="secondary" onClick={() => { setCommunityId(detail.communityId); setResource(detail.resource); setDetail(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Chart this forecast</Button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

function ChartFrame({ children }: { children: ReactElement }) {
  return <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>;
}

function FactorBreakdown({ f, leadTime, baseline, modifiers = [] }: { f: ResourceForecast; leadTime: number; baseline?: number; modifiers?: { factor: number; reason: string }[] }) {
  const cat = useCategory();
  const gate = 0.35 + 0.65 * f.factors[0].value;
  const raw = f.factors.reduce((s, x) => s + x.contribution, 0);
  return (
    <div className="space-y-4 px-5 pb-5 pt-3">
      <div className="grid grid-cols-3 gap-2">
        <Box label="Days remaining" value={fmtDays(f.daysRemaining)} />
        <Box label="Effective lead" value={`${leadTime} d`} tone={baseline !== undefined && leadTime > baseline ? 'warning' : undefined} />
        <Box label="Risk score" value={`${f.riskScore}`} tone={riskTone[f.risk]} />
      </div>
      <div className="grid grid-cols-2 gap-2 text-[12px]">
        <Row k="Stock on hand" v={`${fmt(f.stock)} ${cat(f.resource).unit}`} />
        <Row k="Incoming (in flight)" v={`${fmt(f.incoming)} ${cat(f.resource).unit}`} />
        <Row k="Daily demand" v={`${fmt(f.dailyDemand)} ${cat(f.resource).unit}`} />
        <Row k="On-hand stock-out" v={fmtDate(f.shortageDate)} />
      </div>
      {(modifiers.length > 0 || (baseline !== undefined && baseline !== leadTime)) && (
        <ul className="space-y-1 rounded-md border border-warning/25 bg-warning/5 px-3 py-2 text-[11px] text-fg-muted">
          {baseline !== undefined && baseline !== leadTime && <li>Lead time {baseline} d → {leadTime} d from current route, weather and river conditions</li>}
          {modifiers.map((m) => <li key={m.reason}>Demand ×{m.factor}: {m.reason}</li>)}
        </ul>
      )}
      <ul className="space-y-2.5">
        {f.factors.map((x) => (
          <li key={x.key}>
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-fg-muted">{x.label} <span className="text-fg-subtle">· w {Math.round(x.weight * 100)}%</span></span>
              <span className="mono text-fg">{x.contribution.toFixed(1)}</span>
            </div>
            <Meter className="mt-1" value={x.value} max={1} tone={x.value >= 0.75 ? 'critical' : x.value >= 0.45 ? 'warning' : 'brand'} />
            <p className="mt-0.5 text-[10px] text-fg-subtle">{x.detail}</p>
          </li>
        ))}
      </ul>
      <p className="mono rounded-md bg-surface px-3 py-2 text-[11px] text-fg-muted">score = {raw.toFixed(1)} × stock gate {gate.toFixed(2)} = <span className="font-bold text-fg">{f.riskScore}</span></p>
    </div>
  );
}

function Box({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2">
      <p className="text-[10px] uppercase tracking-wider text-fg-subtle">{label}</p>
      <p className={`mono mt-0.5 text-base font-bold ${tone === 'critical' ? 'text-critical' : tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : 'text-fg'}`}>{value}</p>
    </div>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between rounded border border-line/60 px-2.5 py-1.5"><span className="text-fg-subtle">{k}</span><span className="mono text-fg-muted">{v}</span></div>
);
