import { useMemo, useState, type ReactElement } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis, Legend as RLegend } from 'recharts';
import { BarChart3, CheckCircle2, CloudRain, Fuel, Scale as ScaleIcon, Gauge, HeartHandshake, Package, RotateCcw, ShieldCheck, Target, TrendingUp, Truck, Users } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, KpiCard, FilterSelect, DateRange, Button, DeliveryBadge, deliveryLabel, type DateRangeValue } from '@/components/common';
import { ChartCard, ChartTooltip, axisProps, gridProps, cursorStyle, lineCursor, GradientDefs } from '@/components/charts/ChartKit';
import { useModel } from '@/hooks/useModel';
import { useAppStore } from '@/store/useAppStore';
import { computeAnalytics, type AnalyticsFilters } from '@/services/analyticsService';
import type { DeliveryStatus, ResourceKey } from '@/types';
import { C, seriesColors } from '@/utils/tokens';
import { fmt, fmtCompact, fmtPct } from '@/utils/format';
import type { CommunityAssessment, FleetTelemetry, Recommendation } from '@/types';
import type { Environment } from '@/services/environmentService';
import { VEHICLES } from '@/data/depots';
import { isoDate } from '@/utils/dates';
import { DEMO_MODE } from '@/services/provenance';

const defaultRange = (): DateRangeValue => ({ from: isoDate(new Date(Date.now() - 182 * 86400000)), to: null });

export default function AnalyticsPage() {
  const { assessments, env, telemetry, recommendations } = useModel();
  const allocations = useAppStore((s) => s.allocations);
  const deliveries = useAppStore((s) => s.deliveries);
  const categories = useAppStore((s) => s.categories);
  const [range, setRange] = useState<DateRangeValue>(defaultRange);
  const [communityId, setCommunityId] = useState<string>('all');
  const [resource, setResource] = useState<ResourceKey | 'all'>('all');
  const [status, setStatus] = useState<DeliveryStatus | 'all'>('all');

  const filters: AnalyticsFilters = { from: range.from, to: range.to, communityId, resource, status };
  const data = useMemo(() => computeAnalytics(assessments, allocations, deliveries, categories, filters), [assessments, allocations, deliveries, categories, range, communityId, resource, status]); // eslint-disable-line react-hooks/exhaustive-deps
  const k = data.kpis;
  const statusColor: Record<DeliveryStatus, string> = { pending: C.fgSubtle, assigned: C.info, in_transit: C.brand, delayed: C.critical, completed: C.success };
  const isDefault = communityId === 'all' && resource === 'all' && status === 'all' && range.from === defaultRange().from && !range.to;

  return (
    <>
      <PageHeader
        eyebrow="Impact Analytics"
        title="Impact analytics"
        description={DEMO_MODE ? "Outcomes computed from the allocation and delivery records. Includes ~6 months of simulated history plus everything you do in this session." : "Outcomes computed from the allocation and delivery records stored in PostgreSQL. Historical records were initially loaded from the AEGIS demo seed; new activity is real."}
        actions={!isDefault && <Button variant="ghost" icon={<RotateCcw className="size-4" />} onClick={() => { setRange(defaultRange()); setCommunityId('all'); setResource('all'); setStatus('all'); }}>Reset filters</Button>}
      />

      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <DateRange value={range} onChange={setRange} />
        <FilterSelect label="Location" value={communityId} onChange={setCommunityId} options={[{ value: 'all', label: 'All locations' }, ...assessments.map((a) => ({ value: a.community.id, label: a.community.name }))]} />
        <FilterSelect label="Resource" value={resource} onChange={setResource} options={[{ value: 'all', label: 'All resources' }, ...categories.map((c) => ({ value: c.key, label: c.shortName }))]} />
        <FilterSelect label="Delivery status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All statuses' }, ...(['pending', 'assigned', 'in_transit', 'delayed', 'completed'] as DeliveryStatus[]).map((s) => ({ value: s, label: deliveryLabel[s] }))]} />
        <span className="ml-auto text-xs text-fg-subtle"><span className="font-semibold text-fg">{data.filtered.length}</span> delivery records in scope</span>
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard index={0} label="Population reached" value={k.populationReached} format={fmtCompact} icon={<Users className="size-4" />} hint="Communities with ≥1 completed delivery" />
        <KpiCard index={1} label="Supply-days distributed" value={k.supplyDays} format={fmt} icon={<Package className="size-4" />} tone="info" hint="Qty ÷ community daily demand" />
        <KpiCard index={2} label="Shortages mitigated" value={k.mitigated} icon={<ShieldCheck className="size-4" />} tone="success" hint="Deliveries to warning/critical needs" />
        <KpiCard index={3} label="Deliveries completed" value={k.deliveriesCompleted} icon={<CheckCircle2 className="size-4" />} tone="success" hint={`${fmtPct(k.onTimeRate)} without delay`} />
        <KpiCard index={4} label="Allocation efficiency" value={k.efficiency * 100} format={(n) => `${Math.round(n)}%`} icon={<Target className="size-4" />} tone="warning" hint="Share targeting at-risk needs" />
        <KpiCard index={5} label="Critical communities supported" value={k.criticalSupported} icon={<HeartHandshake className="size-4" />} tone="critical" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Monthly operational activity" subtitle="Deliveries created and completed per month" icon={<TrendingUp className="size-4" />} height={260}>
          <AreaChart data={data.months}>
            <GradientDefs id="act" color={C.brand} />
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} width={30} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={lineCursor} />
            <Area type="monotone" dataKey="allocations" name="Created" stroke={C.brand} fill="url(#act)" strokeWidth={2} />
            <Area type="monotone" dataKey="completed" name="Completed" stroke={C.success} fill="transparent" strokeWidth={2} />
          </AreaChart>
        </ChartCard>

        <ChartCard title="Resource distribution by category" subtitle="Completed deliveries, in supply-days" icon={<BarChart3 className="size-4" />} height={260}>
          <BarChart data={data.byCategory}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} />
            <YAxis {...axisProps} width={40} tickFormatter={fmtCompact} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="supplyDays" name="Supply-days" radius={[4, 4, 0, 0]}>
              {data.byCategory.map((_, i) => <Cell key={i} fill={seriesColors()[i % 8]} />)}
            </Bar>
          </BarChart>
        </ChartCard>

        <ChartCard title="Shortage trends" subtitle="Deliveries responding to critical vs warning needs, per month" icon={<Gauge className="size-4" />} height={240}>
          <BarChart data={data.months}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} width={30} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <RLegend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="critical" name="Critical needs" stackId="a" fill={C.critical} />
            <Bar dataKey="warning" name="Warning needs" stackId="a" fill={C.warning} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>

        <Card className="flex flex-col">
          <div className="flex items-start justify-between gap-3 px-5 pt-5">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 grid size-8 place-items-center rounded-md bg-brand/10 text-brand ring-1 ring-brand/20"><Truck className="size-4" /></div>
              <div><h3 className="text-[15px] font-semibold text-fg">Delivery performance</h3><p className="mt-0.5 text-xs text-fg-subtle">Status mix and monthly delays</p></div>
            </div>
          </div>
          <div className="grid flex-1 grid-cols-1 items-center gap-2 p-4 sm:grid-cols-[180px_1fr]">
            <div className="mx-auto">
              <PieChart width={170} height={170}>
                <Pie data={data.statusCounts} dataKey="count" nameKey="status" innerRadius={50} outerRadius={78} paddingAngle={2} stroke="none">
                  {data.statusCounts.map((s) => <Cell key={s.status} fill={statusColor[s.status]} />)}
                </Pie>
                <Tooltip content={<ChartTooltip />} />
              </PieChart>
              <div className="mt-1 flex flex-wrap justify-center gap-1">{data.statusCounts.filter((s) => s.count).map((s) => <span key={s.status} className="flex items-center gap-1 text-[10px] text-fg-muted"><DeliveryBadge status={s.status} /><span className="mono">{s.count}</span></span>)}</div>
            </div>
            <div className="h-[200px]">
              <ChartFill>
                <LineChart data={data.months}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="label" {...axisProps} />
                  <YAxis {...axisProps} width={26} allowDecimals={false} />
                  <Tooltip content={<ChartTooltip />} cursor={lineCursor} />
                  <Line type="monotone" dataKey="completed" name="Completed" stroke={C.success} strokeWidth={2} dot={{ r: 2 }} />
                  <Line type="monotone" dataKey="delayed" name="Experienced delay" stroke={C.critical} strokeWidth={2} dot={{ r: 2 }} />
                </LineChart>
              </ChartFill>
            </div>
          </div>
        </Card>

        <ChartCard title="Allocation by location" subtitle="Supply-days delivered per community" icon={<Package className="size-4" />} height={280}>
          <BarChart data={[...data.byLocation].sort((a, b) => b.supplyDays - a.supplyDays)} layout="vertical" margin={{ left: 10, right: 20 }}>
            <CartesianGrid {...gridProps} horizontal={false} vertical />
            <XAxis type="number" {...axisProps} tickFormatter={fmtCompact} />
            <YAxis type="category" dataKey="name" {...axisProps} width={110} interval={0} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="supplyDays" name="Supply-days" fill={C.brand} radius={[0, 4, 4, 0]} barSize={12} />
          </BarChart>
        </ChartCard>

        <ChartCard title="Population coverage" subtitle="Population vs population reached by completed deliveries" icon={<Users className="size-4" />} height={280}>
          <BarChart data={data.byLocation} barGap={-12}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={50} tickFormatter={(v: string) => v.split(' ')[0]} />
            <YAxis {...axisProps} width={40} tickFormatter={fmtCompact} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="population" name="Population" fill={C.elevated} radius={[4, 4, 0, 0]} barSize={18} />
            <Bar dataKey="reached" name="Reached" fill={C.amber} radius={[4, 4, 0, 0]} barSize={12} />
          </BarChart>
        </ChartCard>

        <ChartCard className="lg:col-span-2" title="Vulnerability and support comparison" subtitle="Each dot is a community: vulnerability index vs supply-days delivered per 1,000 residents (dot size = population). Needs-based allocation should trend up and to the right." icon={<HeartHandshake className="size-4" />} height={300}>
          <ScatterChart margin={{ top: 10, right: 20, bottom: 10 }}>
            <CartesianGrid {...gridProps} vertical />
            <XAxis type="number" dataKey="vulnerability" name="Vulnerability" {...axisProps} domain={[20, 100]} label={{ value: 'Vulnerability index', position: 'insideBottom', offset: -4, fill: 'var(--color-fg-subtle)', fontSize: 11 }} />
            <YAxis type="number" dataKey="perThousand" name="Supply-days / 1k" {...axisProps} width={44} />
            <ZAxis type="number" dataKey="population" range={[60, 400]} name="Population" />
            <Tooltip content={<ScatterTip />} cursor={{ strokeDasharray: '3 3', stroke: C.line }} />
            <Scatter data={data.byLocation} fill={C.brand} fillOpacity={0.75} stroke={C.brandBright} />
          </ScatterChart>
        </ChartCard>
      </div>

      <OpsIntelligence assessments={assessments} env={env} telemetry={telemetry} recommendations={recommendations} />

      <p className="mt-4 text-center text-[11px] text-fg-subtle">{DEMO_MODE ? 'All metrics are demo data derived from simulated records. They are not real-world outcomes.' : 'Metrics are computed from database records. Records loaded from the demo seed are illustrative, not real-world outcomes.'}</p>
    </>
  );
}

function ChartFill({ children }: { children: ReactElement }) {
  return <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>;
}

function ScatterTip({ active, payload }: { active?: boolean; payload?: { payload: { name: string; vulnerability: number; perThousand: number; population: number; deliveries: number } }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-md border border-line-strong bg-elevated/95 px-3 py-2 text-xs shadow-elevated">
      <p className="font-semibold text-fg">{p.name}</p>
      <p className="text-fg-muted">Vulnerability <span className="mono text-fg">{p.vulnerability}</span></p>
      <p className="text-fg-muted">Supply-days / 1k <span className="mono text-fg">{p.perThousand}</span></p>
      <p className="text-fg-muted">Population <span className="mono text-fg">{fmt(p.population)}</span> · {p.deliveries} deliveries</p>
    </div>
  );
}

function OpsIntelligence({ assessments, env, telemetry, recommendations }: { assessments: CommunityAssessment[]; env: Environment; telemetry: FleetTelemetry[]; recommendations: Recommendation[] }) {
  const categories = useAppStore((s) => s.categories);
  const short = (n: string) => n.split(' ')[0];
  const fleetStatus = (['available', 'assigned', 'en_route', 'delayed', 'maintenance', 'low_fuel'] as const).map((st) => ({ status: st.replace('_', ' '), count: telemetry.filter((t) => t.status === st).length, key: st }));
  const fleetColor: Record<string, string> = { available: C.success, assigned: C.info, en_route: C.brand, delayed: C.critical, maintenance: C.fgSubtle, low_fuel: C.warning };
  const fuel = telemetry.map((t) => ({ name: VEHICLES.find((v) => v.id === t.vehicleId)!.callsign.slice(-3), fuel: t.fuelPct }));
  const rivers = env.hydro.filter((h) => h.source !== 'UNAVAILABLE').map((h) => { const g = env.gauges.find((x) => x.id === h.gaugeId)!; return { name: g.river.split(' ')[0], now: Math.round((h.levelM / g.dangerM) * 100), peak: Math.round((h.peakM / g.dangerM) * 100) }; });
  const regions = [...new Set(assessments.map((a) => a.community.region))].map((r) => {
    const list = assessments.filter((a) => a.community.region === r && env.weather.get(a.community.id)?.source !== 'UNAVAILABLE');
    if (!list.length) return { name: r.split(' ')[0], disruption: 0, rain: 0 };
    return { name: r.split(' ')[0], disruption: Math.round(Math.max(...list.map((a) => (env.weather.get(a.community.id)?.disruption ?? 0))) * 100), rain: Math.round(list.reduce((s, a) => s + (env.weather.get(a.community.id)?.forecast.slice(0, 7).reduce((t, d) => t + d.rainfallMm, 0) ?? 0), 0) / list.length) };
  });
  const envImpact = assessments.map((a) => ({ name: short(a.community.name), baseline: a.baselineRiskScore, current: a.riskScore })).sort((x, y) => y.current - x.current);
  const unmet = categories.filter((c) => c.enabled).map((c) => {
    const rs = recommendations.filter((r) => r.resource === c.key);
    const req = rs.reduce((s, r) => s + r.required, 0);
    const rec = rs.reduce((s, r) => s + r.recommended, 0);
    return { name: c.shortName, covered: req ? Math.round((rec / req) * 100) : 100, unmet: req ? 100 - Math.round((rec / req) * 100) : 0 };
  });
  return (
    <>
      <h2 className="mt-8 text-[15px] font-semibold text-fg">Operations intelligence</h2>
      <p className="mb-3 text-xs text-fg-subtle">Current state from the environment, fleet and allocation models ({DEMO_MODE ? 'simulated' : 'modelled from database and feed inputs'}).</p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <ChartCard title="Fleet status" subtitle="Vehicles by telemetry status" icon={<Truck className="size-4" />} height={220}>
          <BarChart data={fleetStatus}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="status" {...axisProps} interval={0} tick={{ fill: 'var(--color-fg-subtle)', fontSize: 10 }} />
            <YAxis {...axisProps} width={24} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="count" name="Vehicles" radius={[4, 4, 0, 0]}>{fleetStatus.map((f) => <Cell key={f.key} fill={fleetColor[f.key]} />)}</Bar>
          </BarChart>
        </ChartCard>
        <ChartCard title="Fuel levels" subtitle={`${DEMO_MODE ? 'Simulated' : 'Database'} fuel % per vehicle · 20% low-fuel line`} icon={<Fuel className="size-4" />} height={220}>
          <BarChart data={fuel}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} />
            <YAxis {...axisProps} width={30} domain={[0, 100]} unit="%" />
            <Tooltip content={<ChartTooltip unit="%" />} cursor={cursorStyle} />
            <ReferenceLine y={20} stroke={C.critical} strokeDasharray="4 4" />
            <Bar dataKey="fuel" name="Fuel" radius={[4, 4, 0, 0]}>{fuel.map((f) => <Cell key={f.name} fill={f.fuel < 20 ? C.critical : f.fuel < 40 ? C.warning : C.success} />)}</Bar>
          </BarChart>
        </ChartCard>
        <ChartCard title="River levels vs danger" subtitle="% of danger level: now and 7-day forecast peak" icon={<CloudRain className="size-4" />} height={220}>
          <BarChart data={rivers} barGap={3}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} />
            <YAxis {...axisProps} width={34} unit="%" />
            <Tooltip content={<ChartTooltip unit="%" />} cursor={cursorStyle} />
            <ReferenceLine y={100} stroke={C.critical} strokeDasharray="4 4" />
            <Bar dataKey="now" name="Now" fill={C.info} radius={[4, 4, 0, 0]} />
            <Bar dataKey="peak" name="7-day peak" fill={C.brand} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>
        <ChartCard title="Weather disruption by region" subtitle="Peak 3-day disruption index and mean 7-day rainfall" icon={<CloudRain className="size-4" />} height={220}>
          <BarChart data={regions} barGap={3}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} />
            <YAxis {...axisProps} width={34} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="disruption" name="Disruption %" fill={C.critical} radius={[4, 4, 0, 0]} />
            <Bar dataKey="rain" name="7-day rain mm" fill={C.info} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>
        <ChartCard title="Environmental impact on risk" subtitle="Risk without vs with weather, flood and road intelligence" icon={<Gauge className="size-4" />} height={220}>
          <BarChart data={envImpact} barGap={1}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={44} tick={{ fill: 'var(--color-fg-subtle)', fontSize: 10 }} />
            <YAxis {...axisProps} width={28} domain={[0, 100]} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <ReferenceLine y={68} stroke={C.critical} strokeDasharray="4 4" />
            <Bar dataKey="baseline" name="Baseline" fill={C.fgSubtle} radius={[3, 3, 0, 0]} />
            <Bar dataKey="current" name="With environment" fill={C.brand} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ChartCard>
        <ChartCard title="Unmet needs" subtitle="Share of computed requirement covered by current depot stock" icon={<ScaleIcon className="size-4" />} height={220}>
          <BarChart data={unmet} layout="vertical" margin={{ left: 4, right: 12 }}>
            <CartesianGrid {...gridProps} horizontal={false} vertical />
            <XAxis type="number" {...axisProps} domain={[0, 100]} unit="%" />
            <YAxis type="category" dataKey="name" {...axisProps} width={70} interval={0} />
            <Tooltip content={<ChartTooltip unit="%" />} cursor={cursorStyle} />
            <Bar dataKey="covered" name="Covered" stackId="a" fill={C.success} />
            <Bar dataKey="unmet" name="Unmet" stackId="a" fill={C.critical} radius={[0, 4, 4, 0]} />
          </BarChart>
        </ChartCard>
      </div>
    </>
  );
}
