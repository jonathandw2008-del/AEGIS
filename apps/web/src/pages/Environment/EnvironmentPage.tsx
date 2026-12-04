import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bar, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis, ResponsiveContainer } from 'recharts';
import { CloudRain, Droplets, Gauge, Construction, Thermometer, Wind, Eye, Route as RouteIcon, ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, Tabs, DataTable, FilterSelect, SourceTag, RiskBadge, RoadBadge, ReportBadge, Badge, Button, Modal, Field, type Column } from '@/components/common';
import { ChartCard, ChartTooltip, axisProps, gridProps, lineCursor, cursorStyle, Legend } from '@/components/charts/ChartKit';
import { useModel, useCommunityName } from '@/hooks/useModel';
import { useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/store/useToastStore';
import { disruptionOf } from '@/services/environmentService';
import { AuthoritativeWarningsCard, DataSourcesCard } from '@/components/dashboard/DataSources';
import { REGION_NAMES } from '@aegis/core/data/regions';
import type { RoadState, RoadStatus, WeatherObservation } from '@/types';
import { C } from '@/utils/tokens';
import { cn } from '@/utils/cn';
import { fmtDateTime, fmtHours, timeAgo } from '@/utils/format';
import { DEMO_MODE, MODEL_SOURCE } from '@/services/provenance';

const NA = 'Data unavailable';

type Tab = 'weather' | 'hydro' | 'infrastructure';
const COND: Record<WeatherObservation['condition'], string> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', heavy_rain: 'Heavy rain', snow: 'Snow', storm: 'Storm', fog: 'Fog' };

export default function EnvironmentPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'weather';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const { env, assessments, offline } = useModel();
  const { scope, role } = useAuth();
  const roads = env.roads.filter((r) => scope.inScope(r.communityId));
  const hydro = env.hydro.filter((h) => env.gauges.find((g) => g.id === h.gaugeId)?.communityIds.some((id) => scope.inScope(id)));

  const weather = assessments.map((a) => ({ a, w: env.weather.get(a.community.id)! }));
  const maxDis = weather.reduce((m, x) => (x.w.disruption > m.w.disruption ? x : m), weather[0]);
  const aboveWarning = hydro.filter((h) => h.risk !== 'stable').length;
  const closed = roads.filter((r) => r.mode === 'road' && r.status === 'closed').length;
  const restricted = roads.filter((r) => r.mode === 'road' && r.status === 'restricted').length;
  const infra = env.infrastructure.filter((r) => scope.inScope(r.communityId));
  const verifiedInfra = infra.filter((r) => r.status === 'verified').length;
  // Honest labelling: weather is LIVE only when a real feed (Open-Meteo) supplied it; rivers and roads remain simulated.
  const weatherSource: 'LIVE' | 'STALE' | null = weather.some((x) => x.w.source === 'LIVE') ? 'LIVE' : weather.some((x) => x.w.source === 'STALE') ? 'STALE' : null;
  const gaugesUnavailable = hydro.length > 0 && hydro.every((h) => h.source === 'UNAVAILABLE');
  const riverTag = DEMO_MODE ? 'SIMULATED' : gaugesUnavailable ? 'UNAVAILABLE' : MODEL_SOURCE;

  return (
    <>
      <PageHeader
        eyebrow={role.id === 'coordinator' ? `Roads, floods & weather · ${scope.zones.join(' & ')}` : role.readOnly ? 'Weather & hydrological risk · read-only' : 'Environmental Intelligence'}
        title="Weather, hydrology & infrastructure"
        description={DEMO_MODE
          ? `${weatherSource === 'LIVE' ? 'Live Open-Meteo weather forecasts, simulated' : weatherSource === 'STALE' ? 'Open-Meteo weather (last fetch is stale), simulated' : 'Simulated weather and'} river-gauge data plus field-verified infrastructure reports. These feed route feasibility, effective lead times, demand and shortage risk.`
          : `${weatherSource === 'LIVE' ? 'Live Open-Meteo weather forecasts' : weatherSource === 'STALE' ? 'Open-Meteo weather (last fetch is stale)' : 'Weather: source unavailable'} · river gauges: ${gaugesUnavailable ? 'source not configured' : 'gauge feed'} · field-verified infrastructure reports from the database. Road states are modelled from these inputs.`}
        provenance={DEMO_MODE ? undefined : [weatherSource ?? 'UNAVAILABLE', 'DATABASE', 'MODELLED']}
        actions={offline ? <SourceTag source="CACHED" /> : weatherSource ? <span className="flex items-center gap-1.5" title="Weather · rivers and roads"><SourceTag source={weatherSource} /><SourceTag source={riverTag} /></span> : <SourceTag source={DEMO_MODE ? 'SIMULATED' : 'UNAVAILABLE'} />}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard index={0} label="Peak disruption" value={Math.round(maxDis.w.disruption * 100)} format={(n) => `${Math.round(n)}%`} icon={<CloudRain className="size-4" />} tone={maxDis.w.disruption >= 0.6 ? 'critical' : 'warning'} hint={maxDis.a.community.name} />
        <KpiCard index={1} label="Rivers at risk" value={aboveWarning} icon={<Droplets className="size-4" />} tone="info" hint={gaugesUnavailable ? 'Gauge source not configured · field reports only' : `${hydro.length} gauges monitored`} />
        <KpiCard index={2} label="Roads closed / restricted" value={closed + restricted} icon={<Construction className="size-4" />} tone="critical" hint={`${closed} closed · ${restricted} restricted`} />
        <KpiCard index={3} label="Verified infra reports" value={verifiedInfra} icon={<ShieldCheck className="size-4" />} tone="success" hint={`${infra.length} total`} />
      </div>

      <Tabs className="mt-5" value={tab} onChange={setTab} tabs={[{ value: 'weather', label: 'Weather' }, { value: 'hydro', label: 'Flood & rivers', count: aboveWarning }, { value: 'infrastructure', label: 'Roads & infrastructure', count: closed }]} />

      <div className="mt-4">
        {tab === 'weather' && <WeatherTab />}
        {tab === 'hydro' && <HydroTab />}
        {tab === 'infrastructure' && <InfraTab />}
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <AuthoritativeWarningsCard regions={scope.global ? REGION_NAMES : scope.zones} />
        <DataSourcesCard categories={['weather', 'hydrology']} />
      </div>
      {!DEMO_MODE ? <p className="mt-4 text-[11px] text-fg-subtle" data-testid="environment-footnote">{weatherSource ? 'Weather comes from the Open-Meteo forecast API for each locality (a public model forecast, not IMD observations).' : 'No weather feed has succeeded, so weather values are not shown and no weather rule is applied.'} {gaugesUnavailable ? 'No river-gauge feed is configured: river levels are not shown or invented; only verified field flood reports affect roads and risk.' : ''} Access routes are schematic planning roads, not OpenStreetMap geometry (see the OSRM road route on the Routes page). Verified field observations are labelled MANUAL.</p> :
      <p className="mt-4 text-[11px] text-fg-subtle">{weatherSource ? 'Weather comes from the Open-Meteo forecast API for each locality (a public model forecast, not IMD observations); river levels are deterministic simulated series, not CWC observations.' : 'Weather and river levels are deterministic simulated series for the four Assam districts, not IMD or CWC observations.'} River gauges are model gauges with demo thresholds (not CWC danger levels); access routes are schematic, not OpenStreetMap road geometry. Field observations from verified reports override simulated readings and are labelled MANUAL.</p>}
    </>
  );
}

function WeatherTab() {
  const { env, assessments } = useModel();
  const [cid, setCid] = useState('c-gogamukh');
  const a = assessments.find((x) => x.community.id === cid) ?? assessments[0];
  const w = env.weather.get(a.community.id)!;
  const wNA = w.source === 'UNAVAILABLE';
  const series = [{ day: 0, label: 'Today', rainfallMm: w.rainfallMm, tMax: w.tempC, tMin: w.tempC, windKph: w.windKph, disruption: Math.round(w.disruption * 100) },
    ...w.forecast.map((d) => ({ day: d.day, label: `D+${d.day}`, rainfallMm: d.rainfallMm, tMax: d.tempMaxC, tMin: d.tempMinC, windKph: d.windKph, disruption: Math.round(disruptionOf(d).value * 100) }))];
  const rows = assessments.map((x) => ({ a: x, w: env.weather.get(x.community.id)! }));
  const columns: Column<(typeof rows)[number]>[] = [
    { key: 'c', header: 'Location', sortValue: (r) => r.a.community.name, cell: (r) => <div><p className="font-semibold text-fg">{r.a.community.name}</p><p className="text-[11px] text-fg-subtle">{r.a.community.region}</p></div> },
    { key: 'cond', header: 'Now', sortValue: (r) => r.w.condition, cell: (r) => <span className="text-xs">{r.w.source === 'UNAVAILABLE' ? NA : COND[r.w.condition]}</span> },
    { key: 'rain', header: 'Rain', align: 'right', sortValue: (r) => r.w.rainfallMm, cell: (r) => <span className="mono">{r.w.source === 'UNAVAILABLE' ? '—' : `${r.w.rainfallMm} mm`}</span> },
    { key: 't', header: 'Temp', align: 'right', sortValue: (r) => r.w.tempC, cell: (r) => <span className="mono">{r.w.source === 'UNAVAILABLE' ? '—' : `${r.w.tempC}°C`}</span>, hideBelow: 'md' },
    { key: 'wind', header: 'Wind', align: 'right', sortValue: (r) => r.w.windKph, cell: (r) => <span className="mono">{r.w.source === 'UNAVAILABLE' ? '—' : `${r.w.windKph} km/h`}</span>, hideBelow: 'md' },
    { key: 'vis', header: 'Visibility', align: 'right', sortValue: (r) => r.w.visibilityKm, cell: (r) => <span className="mono">{r.w.source === 'UNAVAILABLE' ? '—' : `${r.w.visibilityKm} km`}</span>, hideBelow: 'lg' },
    { key: 'dis', header: 'Disruption (3 d)', align: 'right', sortValue: (r) => r.w.disruption, cell: (r) => r.w.source === 'UNAVAILABLE' ? <span className="text-xs text-fg-subtle">n/a</span> : <span className={cn('mono font-semibold', r.w.disruption >= 0.6 ? 'text-critical' : r.w.disruption >= 0.3 ? 'text-warning' : 'text-fg-muted')}>{Math.round(r.w.disruption * 100)}%</span> },
    { key: 'src', header: 'Source', align: 'right', cell: (r) => <SourceTag source={r.w.source} /> },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_1fr]">
        <ChartCard
          title={`14-day forecast · ${a.community.name}`}
          subtitle="Rainfall (bars), temperature range and delivery disruption index"
          icon={<CloudRain className="size-4" />}
          height={300}
          actions={<FilterSelect label="Location" value={a.community.id} onChange={setCid} options={assessments.map((x) => ({ value: x.community.id, label: x.community.name }))} />}
          footer={<Legend items={[{ label: 'Rainfall (mm)', color: C.info }, { label: 'Max °C', color: C.brand }, { label: 'Min °C', color: C.fgSubtle, dashed: true }, { label: 'Disruption %', color: C.critical, dashed: true }]} />}
        >
          {wNA ? <div className="flex h-full items-center justify-center text-xs text-fg-muted" data-testid="weather-unavailable">{NA}: no weather feed has succeeded for this locality.</div> :
          <ComposedChart data={series}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...axisProps} interval={1} />
            <YAxis yAxisId="l" {...axisProps} width={36} />
            <YAxis yAxisId="r" orientation="right" {...axisProps} width={30} domain={[0, 100]} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar yAxisId="l" dataKey="rainfallMm" name="Rainfall mm" fill={C.info} radius={[3, 3, 0, 0]} barSize={14} />
            <Line yAxisId="l" type="monotone" dataKey="tMax" name="Max °C" stroke={C.brand} strokeWidth={2} dot={false} />
            <Line yAxisId="l" type="monotone" dataKey="tMin" name="Min °C" stroke={C.fgSubtle} strokeDasharray="4 4" dot={false} />
            <Line yAxisId="r" type="monotone" dataKey="disruption" name="Disruption %" stroke={C.critical} strokeDasharray="5 4" dot={false} />
          </ComposedChart>}
        </ChartCard>
        <Card>
          <CardHeader title="Current conditions" subtitle={wNA ? `${a.community.name} · weather source unavailable` : `${a.community.name} · observed ${timeAgo(w.observedAt)}`} icon={<Thermometer className="size-4" />} actions={<SourceTag source={w.source} />} />
          <div className="grid grid-cols-2 gap-2 px-5 pt-4">
            <Stat icon={<CloudRain className="size-3.5" />} label="Rainfall" value={wNA ? NA : `${w.rainfallMm} mm`} />
            <Stat icon={<Thermometer className="size-3.5" />} label="Temperature" value={wNA ? NA : `${w.tempC}°C`} />
            <Stat icon={<Wind className="size-3.5" />} label="Wind" value={wNA ? NA : `${w.windKph} km/h`} />
            <Stat icon={<Eye className="size-3.5" />} label="Visibility" value={wNA ? NA : `${w.visibilityKm} km`} />
          </div>
          <div className="px-5 pb-5 pt-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Disruption index (today + 3 d)</p>
            <p className={cn('mono mt-1 text-2xl font-bold', wNA ? 'text-fg-subtle' : w.disruption >= 0.6 ? 'text-critical' : w.disruption >= 0.3 ? 'text-warning' : 'text-success')}>{wNA ? 'n/a' : `${Math.round(w.disruption * 100)}%`}</p>
            <ul className="mt-2 space-y-1 text-xs text-fg-muted">{w.disruptionReasons.length ? w.disruptionReasons.map((r) => <li key={r}>• {r}</li>) : <li>No significant weather disruption.</li>}</ul>
            {a.demandModifiers.length > 0 && <div className="mt-3 rounded-md border border-warning/25 bg-warning/5 px-3 py-2 text-[11px] text-fg-muted">{a.demandModifiers.map((m) => <p key={m.reason}>Demand ×{m.factor} ({m.resource}): {m.reason}</p>)}</div>}
            <Link to={`/dashboard/routes?tab=network&c=${a.community.id}`} className="mt-3 inline-flex text-xs font-semibold text-brand hover:text-brand-bright">View route options →</Link>
          </div>
        </Card>
      </div>
      <Card>
        <CardHeader title="Conditions by location" subtitle="Sorted by disruption. Disruption combines rainfall, wind and visibility (fog)." icon={<Gauge className="size-4" />} />
        <DataTable className="mt-3" rows={rows} columns={columns} rowKey={(r) => r.a.community.id} onRowClick={(r) => { setCid(r.a.community.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }} selectedKey={cid} initialSort={{ key: 'dis', dir: 'desc' }} pageSize={12} />
      </Card>
    </div>
  );
}

function HydroTab() {
  const { env, byId } = useModel();
  const { scope } = useAuth();
  const gauges = env.gauges.filter((g) => g.communityIds.some((id) => scope.inScope(id)));
  const name = useCommunityName();
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {gauges.map((g) => {
        const h = env.hydroById.get(g.id)!;
        if (h.source === 'UNAVAILABLE') return <UnavailableGauge key={g.id} gaugeId={g.id} />;
        const data = [...h.history.map((x) => ({ label: x.day === 0 ? 'Now' : `D${x.day}`, observed: x.levelM, forecast: x.day === 0 ? x.levelM : undefined })), ...h.forecast.map((x) => ({ label: `D+${x.day}`, observed: undefined, forecast: x.levelM }))];
        const roads = h.affectedRoadIds.map((id) => env.roadsById.get(id)!).filter(Boolean);
        return (
          <Card key={g.id} className="flex flex-col">
            <CardHeader title={g.name} subtitle={`${g.river} · ${g.region}`} icon={<Droplets className="size-4" />} actions={<div className="flex items-center gap-2"><SourceTag source={h.source} /><RiskBadge risk={h.risk} /></div>} />
            <div className="grid grid-cols-3 gap-2 px-5 pt-4">
              <Stat label="Level now" value={`${h.levelM} m`} tone={h.levelM >= g.dangerM ? 'critical' : h.levelM >= g.warningM ? 'warning' : undefined} />
              <Stat label="Warning / danger" value={`${g.warningM} / ${g.dangerM} m`} />
              <Stat label="7-day peak" value={`${h.peakM} m${h.peakDay ? ` · D+${h.peakDay}` : ''}`} tone={h.peakM >= g.dangerM ? 'critical' : undefined} />
            </div>
            <div className="h-[200px] px-2 pt-3">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="label" {...axisProps} interval={2} />
                  <YAxis {...axisProps} width={34} domain={[Math.floor(g.baseLevelM - 0.3), Math.ceil(Math.max(g.dangerM + 0.4, h.peakM + 0.2))]} unit="m" />
                  <Tooltip content={<ChartTooltip unit="m" />} cursor={lineCursor} />
                  <ReferenceLine y={g.warningM} stroke={C.warning} strokeDasharray="4 4" />
                  <ReferenceLine y={g.dangerM} stroke={C.critical} strokeDasharray="4 4" />
                  <Line type="monotone" dataKey="observed" name="Observed" stroke={C.info} strokeWidth={2} dot={false} connectNulls={false} />
                  <Line type="monotone" dataKey="forecast" name="Forecast" stroke={C.brand} strokeWidth={2} strokeDasharray="5 4" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-auto space-y-2 border-t border-line px-5 py-3 text-xs">
              {h.reportedFlooding && <p className="font-semibold text-critical">Flooding confirmed by a verified field report.</p>}
              <p className="text-fg-muted"><span className="text-fg-subtle">Communities: </span>{g.communityIds.map((id) => <Link key={id} to={`/dashboard/map?c=${id}`} className="mr-2 font-semibold text-fg hover:text-brand">{name(id)} <span className="font-normal text-fg-subtle">({byId.get(id)?.risk})</span></Link>)}</p>
              <p className="text-fg-muted"><span className="text-fg-subtle">Routes crossing: </span>{roads.length ? roads.map((r) => <span key={r.id} className="mr-2 inline-flex items-center gap-1">{r.name} <RoadBadge status={r.status} /></span>) : 'none'}</p>
            </div>
          </Card>
        );
      })}
      <Card className="p-5 lg:col-span-2">
        {!DEMO_MODE ? <p className="text-xs leading-relaxed text-fg-muted"><span className="font-semibold text-fg">Server mode hydrology.</span> River levels are shown only from a configured gauge feed (none is configured: CWC does not publish station positions or thresholds openly — see Authoritative warnings below). Without a feed, no level or forecast is synthesised; a verified field flood report restricts the crossing road and raises flood risk for the linked communities.</p> :
        <p className="text-xs leading-relaxed text-fg-muted"><span className="font-semibold text-fg">Rule-based hydrology model.</span> Level = base level + sensitivity × 3-day catchment rainfall. A verified flood report adds its observed rise (decaying over ~4 days). At or above <span className="text-critical">danger</span> the crossing road closes; at <span className="text-warning">warning</span> it is restricted. Forecast peaks within 3 days mark roads as "forecast to close" and penalise them in route optimisation.</p>}
      </Card>
    </div>
  );
}

/** Gauge card when no river-gauge feed is configured (server mode): no level, chart or forecast is invented. */
function UnavailableGauge({ gaugeId }: { gaugeId: string }) {
  const { env, byId } = useModel();
  const name = useCommunityName();
  const g = env.gauges.find((x) => x.id === gaugeId)!;
  const h = env.hydroById.get(gaugeId)!;
  const roads = h.affectedRoadIds.map((id) => env.roadsById.get(id)!).filter(Boolean);
  return (
    <Card className="flex flex-col" data-testid={`gauge-unavailable-${g.id}`}>
      <CardHeader title={g.name.replace(' model gauge', ' gauge point')} subtitle={`${g.river} · ${g.region}`} icon={<Droplets className="size-4" />} actions={<div className="flex items-center gap-2"><SourceTag source="UNAVAILABLE" />{h.reportedFlooding && <RiskBadge risk={h.risk} />}</div>} />
      <div className="px-5 py-6 text-center">
        <p className="text-sm font-semibold text-fg-muted">Source not configured</p>
        <p className="mt-1 text-xs text-fg-subtle">No river-gauge feed is connected for the {g.river}. No level, threshold crossing or forecast is shown.</p>
      </div>
      <div className="mt-auto space-y-2 border-t border-line px-5 py-3 text-xs">
        {h.reportedFlooding && <p className="font-semibold text-critical">Flooding confirmed by a verified field report — crossing restricted.</p>}
        <p className="text-fg-muted"><span className="text-fg-subtle">Communities: </span>{g.communityIds.map((id) => <Link key={id} to={`/dashboard/map?c=${id}`} className="mr-2 font-semibold text-fg hover:text-brand">{name(id)} <span className="font-normal text-fg-subtle">({byId.get(id)?.risk})</span></Link>)}</p>
        <p className="text-fg-muted"><span className="text-fg-subtle">Routes crossing: </span>{roads.length ? roads.map((r) => <span key={r.id} className="mr-2 inline-flex items-center gap-1">{r.name} <RoadBadge status={r.status} /></span>) : 'none'}</p>
      </div>
    </Card>
  );
}

function InfraTab() {
  const { env } = useModel();
  const name = useCommunityName();
  const reports = useAppStore((s) => s.reports);
  const setRoadOverride = useAppStore((s) => s.setRoadOverride);
  const { can, scope, canOpen } = useAuth();
  const [filter, setFilter] = useState<'all' | RoadStatus>('all');
  const [edit, setEdit] = useState<RoadState | null>(null);
  const [status, setStatus] = useState<RoadStatus | 'auto'>('auto');
  const [note, setNote] = useState('');
  const rows = useMemo(() => env.roads.filter((r) => scope.inScope(r.communityId) && (filter === 'all' || r.status === filter)), [env.roads, filter, scope]);
  const canOverride = can('road.override');
  const open = (r: RoadState) => { if (!can('road.override', { communityId: r.communityId })) return; setEdit(r); setStatus('auto'); setNote(''); };

  const columns: Column<RoadState>[] = [
    { key: 'name', header: 'Route', sortValue: (r) => r.name, cell: (r) => <div><p className="font-semibold text-fg">{r.name}</p><p className="text-[11px] text-fg-subtle">{name(r.communityId)} · {r.kind}</p></div> },
    { key: 'status', header: 'Status', sortValue: (r) => ['open', 'restricted', 'closed'].indexOf(r.status), cell: (r) => <RoadBadge status={r.status} /> },
    { key: 'fc', header: '3-day outlook', sortValue: (r) => ['open', 'restricted', 'closed'].indexOf(r.forecastStatus), cell: (r) => <span className={cn('text-xs capitalize', r.forecastStatus === 'closed' ? 'text-critical' : r.forecastStatus === 'restricted' ? 'text-warning' : 'text-fg-muted')}>{r.forecastStatus}</span>, hideBelow: 'md' },
    { key: 'cond', header: 'Condition', align: 'right', sortValue: (r) => r.condition, cell: (r) => <span className="mono">{r.condition}/100</span>, hideBelow: 'md' },
    { key: 'bridge', header: 'Bridge', cell: (r) => (r.bridge ? <span className={cn('text-xs', r.bridgeStatus === 'closed' ? 'font-semibold text-critical' : 'text-fg-muted')}>{r.bridge.name} · {r.bridgeStatus}</span> : <span className="text-fg-subtle">—</span>), hideBelow: 'lg' },
    { key: 'why', header: 'Reason', cell: (r) => <span className="line-clamp-1 text-xs text-fg-muted">{r.reasons[0]}</span>, hideBelow: 'lg' },
    { key: 'src', header: 'Source', align: 'right', cell: (r) => <SourceTag source={r.source} /> },
  ];
  const infra = env.infrastructure.map((i) => ({ ...i, report: reports.find((r) => r.id === i.reportId)! }));
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Road, bridge & air corridor status"  subtitle={canOverride ? 'Each post has a primary road, an alternate road and an air corridor. Click a row to override the status after a field check.' : 'Each post has a primary road, an alternate road and an air corridor. Read-only: status overrides are made by operations roles.'} icon={<RouteIcon className="size-4" />} actions={<FilterSelect label="Status" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All statuses' }, { value: 'closed', label: 'Closed' }, { value: 'restricted', label: 'Restricted' }, { value: 'open', label: 'Open' }]} />} />
        <DataTable className="mt-3" rows={rows} columns={columns} rowKey={(r) => r.id} onRowClick={canOverride ? open : undefined} initialSort={{ key: 'status', dir: 'desc' }} pageSize={12} />
      </Card>
      <Card>
        <CardHeader title="Infrastructure & flood field reports" subtitle="Only verified reports change road status. Pending reports are shown for awareness." icon={<Construction className="size-4" />} />
        <ul className="divide-y divide-line px-5 py-2">
          {infra.length === 0 && <li className="py-6 text-center text-xs text-fg-subtle">No infrastructure reports.</li>}
          {infra.map((i) => (
            <li key={i.reportId} className="flex flex-wrap items-center gap-3 py-3">
              <span className="mono text-xs text-fg-subtle">{i.reportId}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-fg">{i.summary}</p>
                <p className="text-[11px] text-fg-subtle">{name(i.communityId)}{i.roadId ? ` · ${env.roadsById.get(i.roadId)?.name ?? i.roadId}` : ''} · {fmtDateTime(i.at)}</p>
              </div>
              <ReportBadge status={i.status} />
              {canOpen('verification') ? <Link to={`/dashboard/verification?r=${i.reportId}`} className="text-xs font-semibold text-brand hover:text-brand-bright">{i.status === 'pending' || i.status === 'needs_evidence' ? 'Review' : 'Open'}</Link> : <span className="text-[11px] capitalize text-fg-subtle">{i.status.replace('_', ' ')}</span>}
            </li>
          ))}
        </ul>
      </Card>
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.name ?? ''}
        description={edit ? `${name(edit.communityId)} · ${edit.kind} · ${edit.distanceKm} km · base ${fmtHours(edit.baseHours)}` : ''}
        footer={edit && (
          <>
            <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
            <Button onClick={() => {
              if (status !== 'auto' && !note.trim()) { toast.error('Add a note', 'Explain the field check behind this override.'); return; }
              setRoadOverride(edit.id, edit.name, status === 'auto' ? null : status, note.trim());
              toast.success(status === 'auto' ? 'Override cleared' : `Marked ${status}`, 'Routes, ETAs, forecasts and alerts recalculated.');
              setEdit(null);
            }}>Apply</Button>
          </>
        )}
      >
        {edit && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs"><span className="text-fg-subtle">Current:</span><RoadBadge status={edit.status} /><SourceTag source={edit.source} /><Badge>condition {edit.condition}/100</Badge></div>
            <ul className="space-y-1 rounded-md border border-line bg-surface px-3 py-2 text-xs text-fg-muted">{edit.reasons.map((r) => <li key={r}>• {r}</li>)}</ul>
            <Field label="Set status">
              <FilterSelect label="Status override" value={status} onChange={setStatus} className="w-full" options={[{ value: 'auto', label: 'Use modelled status (clear override)' }, { value: 'open', label: 'Open' }, { value: 'restricted', label: 'Restricted' }, { value: 'closed', label: 'Closed' }]} />
            </Field>
            <Field label="Note" hint="Required for overrides; recorded in the audit trail.">
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="field w-full" placeholder="e.g. Crew confirmed debris cleared at km 12" />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Stat({ label, value, icon, tone }: { label: string; value: string; icon?: ReactNode; tone?: 'critical' | 'warning' }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2">
      <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-fg-subtle">{icon}{label}</p>
      <p className={cn('mono mt-0.5 text-sm font-bold', tone === 'critical' ? 'text-critical' : tone === 'warning' ? 'text-warning' : 'text-fg')}>{value}</p>
    </div>
  );
}
