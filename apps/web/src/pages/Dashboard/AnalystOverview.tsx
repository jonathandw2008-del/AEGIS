import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, BarChart3, CloudRain, Download, Eye, FileText, Gauge, HeartPulse, Scale, Truck, Users, Waves } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, Badge, Button, LinkButton } from '@/components/common';
import { ChartCard, ChartTooltip, axisProps, gridProps, cursorStyle } from '@/components/charts/ChartKit';
import { OutlookPanel } from '@/components/dashboard/Outlook';
import { computeAnalytics } from '@/services/analyticsService';
import { RISK_WEIGHTS, arrivalDay } from '@/services/predictionService';
import { useModel, useCategory } from '@/hooks/useModel';
import { useAppStore } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { REGIONS } from '@/auth/roles';
import { DEMOGRAPHIC_LABELS, NEED_GROUP_KEYS } from '@/data/resources';
import { downloadCSV } from '@/utils/csv';
import { C } from '@/utils/tokens';
import { fmt, fmtCompact } from '@/utils/format';
import { cn } from '@/utils/cn';
import { MODEL_SOURCE, DEMO_MODE } from '@/services/provenance';

const NEED_COLORS = [C.brand, C.amber, C.info, C.success, C.fgMuted];

/** Analyst portal home: read-only intelligence derived from the shared model and records. */
export default function AnalystOverview() {
  const { assessments, forecasts, env, telemetry } = useModel();
  const allocations = useAppStore((s) => s.allocations);
  const deliveries = useAppStore((s) => s.deliveries);
  const categories = useAppStore((s) => s.categories);
  const cat = useCategory();

  const analytics = useMemo(
    () => computeAnalytics(assessments, allocations, deliveries, categories, { from: null, to: null, communityId: 'all', resource: 'all', status: 'all' }),
    [assessments, allocations, deliveries, categories],
  );

  const pop = assessments.reduce((s, a) => s + a.community.population, 0);
  const vulnIndex = pop ? assessments.reduce((s, a) => s + a.vulnerability * a.community.population, 0) / pop : 0;
  const atRisk = assessments.filter((a) => a.risk !== 'stable');
  const shortfall14 = forecasts.filter((f) => {
    const incoming = arrivalDay(f) <= 14 ? f.incoming : 0;
    return f.stock + incoming < f.dailyDemand * 14;
  });
  const affectedPop = [...new Set(shortfall14.map((f) => f.communityId))].reduce((s, id) => s + (assessments.find((a) => a.community.id === id)?.community.population ?? 0), 0);
  const envUplift = assessments.length ? assessments.reduce((s, a) => s + (a.riskScore - a.baselineRiskScore), 0) / assessments.length : 0;

  const riskSeries = [...assessments]
    .sort((a, b) => b.riskScore - a.riskScore)
    .map((a) => ({ name: a.community.name.split(' ')[0], baseline: a.baselineRiskScore, current: a.riskScore, risk: a.risk }));

  const vulnByRegion = REGIONS.map((r) => {
    const cs = assessments.filter((a) => a.community.region === r).map((a) => a.community);
    const row: Record<string, number | string> = { region: r.split(' ')[0] };
    NEED_GROUP_KEYS.forEach((k) => (row[k] = cs.reduce((s, c) => s + c.needGroups[k], 0)));
    return row;
  });

  const horizonByResource = categories.filter((c) => c.enabled).map((c) => {
    const fs = forecasts.filter((f) => f.resource === c.key);
    const within = (d: number) => fs.filter((f) => f.stock + (arrivalDay(f) <= d ? f.incoming : 0) < f.dailyDemand * d).length;
    return { name: c.shortName, d3: within(3), d7: within(7), d14: within(14) };
  });

  const gaugeSeries = env.gauges.filter((g) => env.hydroById.get(g.id)?.source !== 'UNAVAILABLE').map((g) => {
    const h = env.hydroById.get(g.id)!;
    return { name: g.river.replace(' River', ''), level: h.levelM, peak: h.peakM, warning: g.warningM, danger: g.dangerM, risk: h.risk };
  });
  const roadStats = { closed: env.roads.filter((r) => r.status === 'closed').length, restricted: env.roads.filter((r) => r.status === 'restricted').length, total: env.roads.length };

  const regional = REGIONS.map((r) => {
    const as = assessments.filter((a) => a.community.region === r);
    const p = as.reduce((s, a) => s + a.community.population, 0);
    return {
      region: r,
      communities: as.length,
      population: p,
      vulnerability: p ? Math.round(as.reduce((s, a) => s + a.vulnerability * a.community.population, 0) / p) : 0,
      avgRisk: as.length ? Math.round(as.reduce((s, a) => s + a.riskScore, 0) / as.length) : 0,
      critical: as.filter((a) => a.risk === 'critical').length,
      minCover: as.length ? Math.min(...as.flatMap((a) => Object.values(a.forecasts).map((f) => f.daysRemaining))) : 0,
      disrupted: env.roads.filter((x) => x.mode === 'road' && x.status !== 'open' && as.some((a) => a.community.id === x.communityId)).length,
    };
  });

  const exportBrief = () => {
    downloadCSV(`aegis-intelligence-brief-${new Date().toISOString().slice(0, 10)}.csv`, assessments.map((a) => ({
      community: a.community.name, region: a.community.region, population: a.community.population, vulnerability: a.vulnerability,
      risk_level: a.risk, risk_score: a.riskScore, baseline_risk_score: a.baselineRiskScore, environmental_uplift: a.riskScore - a.baselineRiskScore,
      effective_lead_time_days: a.effectiveLeadTime, isolated: a.isolated ? 'yes' : 'no',
      min_days_cover: Math.min(...Object.values(a.forecasts).map((f) => +f.daysRemaining.toFixed(1))),
      critical_resources: a.criticalResources.map((k) => cat(k).shortName).join('; '),
      environment_reasons: a.environment.reasons.join('; '), data: MODEL_SOURCE,
    })));
    toast.success('Intelligence brief exported', `${assessments.length} communities saved as CSV.`);
  };

  return (
    <>
      <PageHeader
        eyebrow="Intelligence & Analytics · read-only"
        title="Intelligence brief"
        description="Network-wide analysis of demographics, vulnerability, forecasts, environmental risk and delivery performance. Read-only: analysts cannot change inventory, approvals or field operations."
        actions={
          <>
            <Button variant="secondary" size="md" icon={<Download className="size-4" />} onClick={exportBrief}>Export brief (CSV)</Button>
            <LinkButton to="/dashboard/reports" size="md" icon={<FileText className="size-4" />}>Analytical reports</LinkButton>
          </>
        }
      />
      <div className="mb-4 flex items-center gap-2 rounded-md border border-info/25 bg-info/[0.06] px-3 py-2 text-[12px] text-fg-muted" data-testid="readonly-banner">
        <Eye className="size-4 shrink-0 text-info" />Read-only analyst access. Figures update automatically when administrators and coordinators change the shared operational data.
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard index={0} label="Population monitored" value={pop} format={(n) => fmtCompact(n)} icon={<Users className="size-4" />} to="/dashboard/population" hint={`${assessments.length} communities · 4 regions`} />
        <KpiCard index={1} label="Vulnerability index" value={vulnIndex} format={(n) => `${n.toFixed(0)}/100`} icon={<HeartPulse className="size-4" />} tone="warning" to="/dashboard/population" hint="Population-weighted" />
        <KpiCard index={2} label="Communities at risk" value={atRisk.length} icon={<Activity className="size-4" />} tone="critical" to="/dashboard/prediction" hint={`${assessments.filter((a) => a.risk === 'critical').length} critical · ${atRisk.length - assessments.filter((a) => a.risk === 'critical').length} warning`} />
        <KpiCard index={3} label="Unmet demand (14 d)" value={shortfall14.length} icon={<Gauge className="size-4" />} tone="brand" to="/dashboard/prediction" hint={`${fmtCompact(affectedPop)} people affected`} />
        <KpiCard index={4} label="On-time delivery" value={analytics.kpis.onTimeRate * 100} format={(n) => `${n.toFixed(0)}%`} icon={<Truck className="size-4" />} tone="success" to="/dashboard/analytics" hint={`${analytics.kpis.deliveriesCompleted} completed`} />
        <KpiCard index={5} label="Allocation efficiency" value={analytics.kpis.efficiency * 100} format={(n) => `${n.toFixed(0)}%`} icon={<Scale className="size-4" />} tone="info" to="/dashboard/analytics" hint="Share to at-risk communities" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Risk score: baseline vs environment-aware" subtitle={`Environmental intelligence adds ${envUplift >= 0 ? '+' : ''}${envUplift.toFixed(1)} points on average (weather, floods, roads)`} icon={<Activity className="size-4" />} height={260}>
          <BarChart data={riskSeries} barGap={1}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={46} />
            <YAxis {...axisProps} width={30} domain={[0, 100]} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="baseline" name="Baseline (no environment)" fill={C.elevated} radius={[3, 3, 0, 0]} />
            <Bar dataKey="current" name="Current (coloured by risk)" fill={C.brand} radius={[3, 3, 0, 0]}>{riskSeries.map((r) => <Cell key={r.name} fill={r.risk === 'critical' ? C.critical : r.risk === 'warning' ? C.warning : C.success} />)}</Bar>
          </BarChart>
        </ChartCard>
        <ChartCard title="Vulnerability distribution" subtitle="People with specific needs, by region" icon={<HeartPulse className="size-4" />} height={260}>
          <BarChart data={vulnByRegion}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="region" {...axisProps} />
            <YAxis {...axisProps} width={40} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {NEED_GROUP_KEYS.map((k, i) => <Bar key={k} dataKey={k} name={DEMOGRAPHIC_LABELS[k]} stackId="v" fill={NEED_COLORS[i]} />)}
          </BarChart>
        </ChartCard>
      </div>

      <OutlookPanel className="mt-4" />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <ChartCard title="Shortages by horizon" subtitle="Community-resource pairs short within 3 / 7 / 14 days (incoming counted when it arrives in time)" icon={<BarChart3 className="size-4" />} height={240}>
          <BarChart data={horizonByResource}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={46} />
            <YAxis {...axisProps} width={26} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="d3" name="≤ 3 d" fill={C.critical} />
            <Bar dataKey="d7" name="≤ 7 d" fill={C.warning} />
            <Bar dataKey="d14" name="≤ 14 d" fill={C.brand} />
          </BarChart>
        </ChartCard>
        <ChartCard title="Hydrological risk" subtitle={`${gaugeSeries.length ? 'River level vs danger level' : 'River gauges: source not configured'} · ${roadStats.closed} roads closed, ${roadStats.restricted} restricted of ${roadStats.total}`} icon={<Waves className="size-4" />} height={240} actions={<Link to="/dashboard/environment" className="text-xs font-semibold text-brand hover:text-brand-bright">Detail →</Link>}>
          <BarChart data={gaugeSeries}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} />
            <YAxis {...axisProps} width={30} unit=" m" />
            <Tooltip content={<ChartTooltip formatter={(v) => `${v} m`} />} cursor={cursorStyle} />
            <Bar dataKey="level" name="Current level">{gaugeSeries.map((g) => <Cell key={g.name} fill={g.risk === 'critical' ? C.critical : g.risk === 'warning' ? C.warning : C.info} />)}</Bar>
            <Bar dataKey="peak" name="Forecast peak" fill={C.elevated} />
            <Bar dataKey="danger" name="Danger level" fill={C.fgSubtle} barSize={3} />
          </BarChart>
        </ChartCard>
        <ChartCard title="Delivery performance" subtitle="Monthly allocations, completions and delays (6 months)" icon={<Truck className="size-4" />} height={240} actions={<Link to="/dashboard/analytics" className="text-xs font-semibold text-brand hover:text-brand-bright">Analytics →</Link>}>
          <LineChart data={analytics.months}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} width={30} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Line dataKey="allocations" name="Allocations" stroke={C.brand} strokeWidth={2} dot={false} />
            <Line dataKey="completed" name="Completed" stroke={C.success} strokeWidth={2} dot={false} />
            <Line dataKey="delayed" name="Delayed" stroke={C.critical} strokeWidth={2} dot={false} />
          </LineChart>
        </ChartCard>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader title="Regional comparison" subtitle="Population, vulnerability, risk, cover and access by region" icon={<BarChart3 className="size-4" />} />
          <div className="relative overflow-x-auto px-2 pb-3 pt-2">
            <table className="w-full min-w-[640px] text-[12px]">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-fg-subtle"><th className="px-3 py-2 font-semibold">Region</th><th className="px-3 py-2 text-right font-semibold">Communities</th><th className="px-3 py-2 text-right font-semibold">Population</th><th className="px-3 py-2 text-right font-semibold">Vulnerability</th><th className="px-3 py-2 text-right font-semibold">Avg risk</th><th className="px-3 py-2 text-right font-semibold">Critical</th><th className="px-3 py-2 text-right font-semibold">Min cover</th><th className="px-3 py-2 text-right font-semibold">Roads disrupted</th></tr></thead>
              <tbody>
                {regional.map((r) => (
                  <tr key={r.region} className="border-t border-line/60">
                    <td className="px-3 py-2 font-semibold text-fg">{r.region}</td>
                    <td className="mono px-3 py-2 text-right text-fg-muted">{r.communities}</td>
                    <td className="mono px-3 py-2 text-right text-fg-muted">{fmt(r.population)}</td>
                    <td className="mono px-3 py-2 text-right text-fg-muted">{r.vulnerability}</td>
                    <td className={cn('mono px-3 py-2 text-right', r.avgRisk >= 68 ? 'text-critical' : r.avgRisk >= 45 ? 'text-warning' : 'text-success')}>{r.avgRisk}</td>
                    <td className="mono px-3 py-2 text-right text-fg-muted">{r.critical}</td>
                    <td className={cn('mono px-3 py-2 text-right', r.minCover < 3 ? 'text-critical' : 'text-fg-muted')}>{r.minCover.toFixed(1)} d</td>
                    <td className="mono px-3 py-2 text-right text-fg-muted">{r.disrupted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardHeader title="Model & data notes" subtitle="How these figures are produced" icon={<CloudRain className="size-4" />} />
          <div className="space-y-2 px-5 pb-5 pt-3 text-[12px] leading-relaxed text-fg-muted">
            <p>Risk = stock vs effective lead time {Math.round(RISK_WEIGHTS.stock * 100)}%, vulnerability {Math.round(RISK_WEIGHTS.vulnerability * 100)}%, criticality {Math.round(RISK_WEIGHTS.criticality * 100)}%, access {Math.round(RISK_WEIGHTS.access * 100)}%, verified reports {Math.round(RISK_WEIGHTS.reports * 100)}%, environment {Math.round(RISK_WEIGHTS.environment * 100)}%.</p>
            <p>Unmet demand counts community-resource pairs whose stock plus in-time resupply falls short of 14 days of modelled demand.</p>
            <p>Fleet: {telemetry.filter((t) => t.status === 'en_route').length} vehicles en route, {telemetry.filter((t) => t.status === 'delayed').length} delayed, {telemetry.filter((t) => t.status === 'maintenance').length} in maintenance ({DEMO_MODE ? 'simulated telemetry' : 'GPS where trackers report, otherwise estimated from delivery progress'}).</p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Badge>Rule-based model</Badge><Badge>{DEMO_MODE ? 'Simulated data' : 'PostgreSQL records'}</Badge><Badge tone="info">Read-only</Badge>
            </div>
            <p className="pt-1 text-[11px] text-fg-subtle">Most at-risk now: {[...assessments].sort((a, b) => b.riskScore - a.riskScore).slice(0, 3).map((a) => a.community.name).join(', ')}.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
