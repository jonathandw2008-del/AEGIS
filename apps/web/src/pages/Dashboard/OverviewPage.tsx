import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity, AlertTriangle, ArrowRight, Boxes, ChevronRight, Globe2, MapPin, PackageCheck, ShieldCheck, Truck, Users, FastForward,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, FilterSelect, RiskBadge, DeliveryBadge, ReportBadge, PriorityBadge, SidePanel, EmptyState, Button, Meter, PageSkeleton } from '@/components/common';
import { ChartCard, ChartTooltip, axisProps, gridProps, cursorStyle } from '@/components/charts/ChartKit';
import { BaseMap, CommunityMarker, DepotMarker, DeliveryRoute, MapLegend, GaugeMarker, RoadLayer, TelemetryMarker } from '@/components/maps/mapKit';
import { OutlookPanel } from '@/components/dashboard/Outlook';
import { routePolyline } from '@/services/telemetryService';
import { deliveryRoad } from '@/services/routeService';
import { SeverityBadge, SourceTag } from '@/components/common';
import { CommunityDetail, CommunityDetailActions } from '@/components/dashboard/CommunityDetail';
import { DemographicBar } from '@/components/dashboard/DemographicBar';
import { useModel, useCategory, useCommunityName } from '@/hooks/useModel';
import { useAppStore } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { DEPOTS, VEHICLES } from '@/data/depots';
import { REPORT_CATEGORY_LABELS } from '@/data/reports';
import { DEMOGRAPHIC_LABELS, NEED_GROUP_KEYS } from '@/data/resources';
import { ACTIVE_DELIVERY } from '@/services/predictionService';
import type { Region, RiskLevel } from '@/types';
import { C } from '@/utils/tokens';
import { REGION_NAMES } from '@/data/regions';
import { fmt, fmtCompact, timeAgo } from '@/utils/format';
import { MODEL_SOURCE, DEMO_MODE } from '@/services/provenance';

const REGIONS: Region[] = REGION_NAMES;

const CoordinatorOverview = lazy(() => import('./CoordinatorOverview'));
const AnalystOverview = lazy(() => import('./AnalystOverview'));

/** Role home: each portal gets its own dashboard over the same shared model. */
export default function OverviewPage() {
  const roleId = useAppStore((s) => s.session?.roleId);
  return (
    <Suspense fallback={<PageSkeleton />}>
      {roleId === 'coordinator' ? <CoordinatorOverview /> : roleId === 'analyst' ? <AnalystOverview /> : <AdminOverview />}
    </Suspense>
  );
}

function AdminOverview() {
  const navigate = useNavigate();
  const { assessments, byId, networkDemand, forecasts, env, telemetry, alerts: emergencyAlerts, offline } = useModel();
  const deliveries = useAppStore((s) => s.deliveries);
  const allocations = useAppStore((s) => s.allocations);
  const reports = useAppStore((s) => s.reports);
  const centralStock = useAppStore((s) => s.centralStock);
  const thresholds = useAppStore((s) => s.thresholds);
  const animateRoutes = useAppStore((s) => s.preferences.animateRoutes);
  const advanceDays = useAppStore((s) => s.advanceDays);
  const cat = useCategory();
  const name = useCommunityName();

  const [region, setRegion] = useState<Region | 'all'>('all');
  const [risk, setRisk] = useState<RiskLevel | 'all'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [needsFor, setNeedsFor] = useState<string>('c-silapathar');

  const visible = useMemo(
    () => assessments.filter((a) => (region === 'all' || a.community.region === region) && (risk === 'all' || a.risk === risk)),
    [assessments, region, risk],
  );
  const visibleIds = useMemo(() => new Set(visible.map((a) => a.community.id)), [visible]);
  const visibleForecasts = forecasts.filter((f) => visibleIds.has(f.communityId));
  const activeDeliveries = deliveries.filter((d) => ACTIVE_DELIVERY.includes(d.status) && visibleIds.has(d.communityId));
  const pendingAlloc = allocations.filter((a) => a.status === 'scheduled' && visibleIds.has(a.communityId));
  const depotCover = centralStock.reduce((s, c) => s + (networkDemand[c.key] ? c.available / networkDemand[c.key] : 0), 0) / centralStock.length;

  const openAlerts = emergencyAlerts.filter((a) => a.status !== 'resolved' && a.communityIds.some((id) => visibleIds.has(id)));

  // Shortage forecast: number of community-resource pairs projected to stock out (on-hand) by day bucket
  const horizon = thresholds.forecastHorizon;
  const forecastSeries = useMemo(() => {
    const buckets = [3, 7, 14, 21, horizon].filter((v, i, arr) => v <= horizon && arr.indexOf(v) === i);
    return buckets.map((d) => ({
      label: `≤ ${d} d`,
      critical: visibleForecasts.filter((f) => f.stock / f.dailyDemand <= d && f.risk === 'critical').length,
      warning: visibleForecasts.filter((f) => f.stock / f.dailyDemand <= d && f.risk === 'warning').length,
      stable: visibleForecasts.filter((f) => f.stock / f.dailyDemand <= d && f.risk === 'stable').length,
    }));
  }, [visibleForecasts, horizon]);

  const inventory = centralStock.map((s) => ({
    name: cat(s.key).shortName,
    days: +(s.available / (networkDemand[s.key] || 1)).toFixed(1),
    min: +(s.minThreshold / (networkDemand[s.key] || 1)).toFixed(1),
    available: s.available,
    unit: cat(s.key).unit,
  }));

  const statusData = (['pending', 'assigned', 'in_transit', 'delayed', 'completed'] as const).map((s) => ({
    status: s,
    count: deliveries.filter((d) => d.status === s && visibleIds.has(d.communityId) && (s !== 'completed' || Date.now() - new Date(d.completedAt ?? d.createdAt).getTime() < 30 * 86400000)).length,
  }));
  const statusColor: Record<string, string> = { pending: C.fgSubtle, assigned: C.info, in_transit: C.brand, delayed: C.critical, completed: C.success };

  const recentAlloc = allocations.filter((a) => a.status !== 'cancelled' && visibleIds.has(a.communityId)).slice(0, 6);
  const pendingReports = reports.filter((r) => (r.status === 'pending' || r.status === 'needs_evidence') && visibleIds.has(r.communityId)).slice(0, 5);
  const needsA = byId.get(needsFor) ?? visible[0];
  const sel = selected ? byId.get(selected) : null;

  const routeLines = activeDeliveries.map((d) => {
    const c = byId.get(d.communityId)!.community;
    const dep = DEPOTS.find((x) => x.id === d.depotId)!;
    return { d, pts: routePolyline(dep, c, deliveryRoad(d, env.roadsByCommunity.get(c.id), VEHICLES.find((v) => v.id === d.vehicleId))) };
  });
  const disruptedRoads = env.roads.filter((r) => r.mode === 'road' && visibleIds.has(r.communityId) && r.status !== 'open');

  return (
    <>
      <PageHeader
        eyebrow="Global Command Centre · Administrator"
        title="Global operations overview"
        description={`Complete operational picture across every region: communities, population, inventory, forecasts, alerts, fleet, approvals and access. Every figure is computed from the shared ${DEMO_MODE ? 'simulated' : 'PostgreSQL'} dataset.`}
        actions={
          <>
            <FilterSelect label="Region" value={region} onChange={setRegion} options={[{ value: 'all', label: 'All regions' }, ...REGIONS.map((r) => ({ value: r, label: r }))]} />
            <FilterSelect label="Risk level" value={risk} onChange={setRisk} options={[{ value: 'all', label: 'All risk levels' }, { value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'stable', label: 'Stable' }]} />
            <Button variant="secondary" size="md" icon={<FastForward className="size-4" />} onClick={() => { advanceDays(1); toast.info('Simulation advanced 1 day', 'Stock consumed at modelled demand; forecasts updated.'); }}>
              +1 day
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard index={0} label="Remote locations" value={visible.length} icon={<Globe2 className="size-4" />} to="/dashboard/map" hint={`${REGIONS.filter((r) => visible.some((a) => a.community.region === r)).length} regions`} />
        <KpiCard index={1} label="Population covered" value={visible.reduce((s, a) => s + a.community.population, 0)} format={(n) => fmtCompact(n)} icon={<Users className="size-4" />} to="/dashboard/population" hint={`${fmt(visible.reduce((s, a) => s + a.community.households, 0))} households`} />
        <KpiCard index={2} label="Critical shortages" value={visibleForecasts.filter((f) => f.risk === 'critical').length} icon={<AlertTriangle className="size-4" />} tone="critical" to="/dashboard/prediction" hint={`${visible.filter((a) => a.risk === 'critical').length} critical communities`} />
        <KpiCard index={3} label="Depot cover (avg)" value={depotCover} format={(n) => `${n.toFixed(1)} d`} icon={<Boxes className="size-4" />} tone="info" to="/dashboard/allocation" hint={`${centralStock.filter((s) => s.available < s.minThreshold).length} categories below minimum`} />
        <KpiCard index={4} label="Pending allocations" value={pendingAlloc.length} icon={<PackageCheck className="size-4" />} tone="warning" to="/dashboard/allocation" hint="Awaiting dispatch" />
        <KpiCard index={5} label="Active deliveries" value={activeDeliveries.length} icon={<Truck className="size-4" />} tone="success" to="/dashboard/routes" hint={`${activeDeliveries.filter((d) => d.status === 'delayed').length} delayed`} />
      </div>

      <AdminQueue />

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader title="Operational map" subtitle="Click a community to open its detail panel" icon={<Globe2 className="size-4" />} actions={<Link to="/dashboard/map" className="text-xs font-semibold text-brand hover:text-brand-bright">Full map →</Link>} />
          <div className="relative mt-4 h-[420px] border-t border-line">
            <BaseMap fit={visible.map((a) => a.community.coordinates)} className="h-full">
              {disruptedRoads.map((r) => { const c = byId.get(r.communityId)!.community; const dep = DEPOTS.find((x) => x.id === c.depotId)!; return <RoadLayer key={r.id} road={r} from={dep.coordinates} to={c.coordinates} onSelect={() => setSelected(r.communityId)} />; })}
              {routeLines.map(({ d, pts }) => <DeliveryRoute key={d.id} points={pts} delivery={d} animate={animateRoutes} onSelect={() => setSelected(d.communityId)} />)}
              {env.gauges.map((g) => <GaugeMarker key={g.id} g={g} h={env.hydroById.get(g.id)!} />)}
              {telemetry.filter((t) => t.deliveryId && t.status !== 'assigned').map((t) => { const v = VEHICLES.find((x) => x.id === t.vehicleId)!; return <TelemetryMarker key={t.vehicleId} t={t} v={v} label={`${v.callsign} · ${t.etaHours !== null ? `ETA ${t.etaHours} h` : 'route blocked'}`} />; })}
              {DEPOTS.map((d) => <DepotMarker key={d.id} d={d} />)}
              {visible.map((a) => <CommunityMarker key={a.community.id} c={a.community} risk={a.risk} selected={selected === a.community.id} onSelect={(id) => { setSelected(id); setNeedsFor(id); }} />)}
            </BaseMap>
            <MapLegend />
            <div className="pointer-events-none absolute right-3 top-3 z-[500]"><SourceTag source={offline ? 'CACHED' : MODEL_SOURCE} /></div>
          </div>
        </Card>

        <Card className="flex flex-col">
          <CardHeader title="Emergency alerts" subtitle="Shortages, floods, closures, delays and comms — most severe first" icon={<AlertTriangle className="size-4" />} actions={<span className="rounded-full bg-critical/15 px-2 py-0.5 text-[11px] font-bold text-critical">{openAlerts.length}</span>} />
          <ul className="mt-3 max-h-[380px] flex-1 divide-y divide-line/60 overflow-y-auto">
            {openAlerts.length === 0 && <EmptyState title="No open alerts" description="Nothing needs attention for the current filter." />}
            {openAlerts.slice(0, 8).map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => navigate(a.link)} className="flex w-full items-start gap-3 px-5 py-3 text-left transition-colors hover:bg-elevated/50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-fg">{a.title}</span>
                    <span className="line-clamp-1 block text-[11px] text-fg-subtle">{a.detail}</span>
                  </span>
                  <SeverityBadge severity={a.severity} />
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-5 py-3">
            <Link to="/dashboard/alerts" className="flex items-center justify-between text-xs font-semibold text-brand hover:text-brand-bright">Open alert centre <ArrowRight className="size-3.5" /></Link>
          </div>
        </Card>
      </div>

      <OutlookPanel className="mt-4" />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Shortage forecast" subtitle={`Community-resource pairs projected to run out (on-hand stock) within each window · horizon ${horizon} d`} icon={<Activity className="size-4" />} height={250}>
          <BarChart data={forecastSeries} barGap={2}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis {...axisProps} allowDecimals={false} width={30} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="critical" name="Critical" stackId="a" fill={C.critical} radius={[0, 0, 0, 0]} />
            <Bar dataKey="warning" name="Warning" stackId="a" fill={C.warning} />
            <Bar dataKey="stable" name="Stable (resupply in time)" stackId="a" fill={C.elevated} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>

        <ChartCard title="Depot resource inventory" subtitle="Available stock expressed as days of total network demand · marker = minimum threshold" icon={<Boxes className="size-4" />} height={250} actions={<Link to="/dashboard/allocation" className="text-xs font-semibold text-brand hover:text-brand-bright">Allocate →</Link>}>
          <BarChart data={inventory} layout="vertical" margin={{ left: 8, right: 16 }}>
            <CartesianGrid {...gridProps} horizontal={false} vertical />
            <XAxis type="number" {...axisProps} unit=" d" />
            <YAxis type="category" dataKey="name" {...axisProps} width={72} interval={0} />
            <Tooltip content={<ChartTooltip formatter={(v, n) => (n === 'Days of cover' || n === 'Minimum' ? `${v} d` : fmt(v))} />} cursor={cursorStyle} />
            <Bar dataKey="days" name="Days of cover" radius={[0, 4, 4, 0]} barSize={12}>
              {inventory.map((r) => <Cell key={r.name} fill={r.days < r.min ? C.critical : r.days < r.min * 1.5 ? C.warning : C.brand} />)}
            </Bar>
            <Bar dataKey="min" name="Minimum" fill={C.fgSubtle} barSize={2} />
          </BarChart>
        </ChartCard>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card>
          <CardHeader title="Allocation activity" subtitle="Most recent allocations" icon={<PackageCheck className="size-4" />} actions={<Link to="/dashboard/allocation" className="text-xs font-semibold text-brand hover:text-brand-bright">All →</Link>} />
          <ul className="mt-3 divide-y divide-line/60">
            {recentAlloc.map((a) => (
              <li key={a.id}>
                <Link to={`/dashboard/routes?d=${a.deliveryId}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-elevated/50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-fg">{name(a.communityId)}</span>
                    <span className="block text-[11px] text-fg-subtle"><span className="mono">{a.id}</span> · {fmt(a.quantity)} {cat(a.resource).unit} {cat(a.resource).shortName} · {timeAgo(a.createdAt)}</span>
                  </span>
                  <PriorityBadge priority={a.priority} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader title="Delivery overview" subtitle="Active deliveries + completed in last 30 days" icon={<Truck className="size-4" />} actions={<Link to="/dashboard/routes" className="text-xs font-semibold text-brand hover:text-brand-bright">Routes →</Link>} />
          <div className="grid grid-cols-[140px_1fr] items-center gap-4 px-5 py-4">
            <div className="relative h-[140px]">
              <PieChart width={140} height={140}>
                <Pie data={statusData} dataKey="count" nameKey="status" innerRadius={44} outerRadius={64} paddingAngle={2} stroke="none" isAnimationActive>
                  {statusData.map((s) => <Cell key={s.status} fill={statusColor[s.status]} />)}
                </Pie>
              </PieChart>
              <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                <div><p className="mono text-xl font-bold text-fg">{statusData.reduce((s, x) => s + x.count, 0)}</p><p className="text-[10px] text-fg-subtle">deliveries</p></div>
              </div>
            </div>
            <ul className="space-y-2">
              {statusData.map((s) => (
                <li key={s.status} className="flex items-center justify-between text-[12px]">
                  <DeliveryBadge status={s.status} />
                  <span className="mono font-semibold text-fg">{s.count}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card className="lg:col-span-2 xl:col-span-1">
          <CardHeader
            title="Population needs"
            subtitle="Demographic requirements of the selected location"
            icon={<Users className="size-4" />}
            actions={<FilterSelect label="Community" value={needsA?.community.id ?? ''} onChange={setNeedsFor} options={assessments.map((a) => ({ value: a.community.id, label: a.community.name }))} />}
          />
          {needsA && (
            <div className="space-y-4 px-5 py-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-fg">{needsA.community.name}</p>
                  <p className="text-[11px] text-fg-subtle">{fmt(needsA.community.population)} people · vulnerability {needsA.vulnerability}/100</p>
                </div>
                <RiskBadge risk={needsA.risk} />
              </div>
              <DemographicBar community={needsA.community} />
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {NEED_GROUP_KEYS.map((k) => (
                  <div key={k} className="flex items-center justify-between text-[11px]">
                    <span className="text-fg-subtle">{DEMOGRAPHIC_LABELS[k]}</span>
                    <span className="mono text-fg-muted">{fmt(needsA.community.needGroups[k])}</span>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-4 gap-2 border-t border-line pt-3">
                {(['food', 'water', 'medicine', 'nutrition'] as const).map((k) => (
                  <div key={k} className="text-center">
                    <p className="mono text-sm font-bold text-fg">{fmtCompact(needsA.dailyDemand[k])}</p>
                    <p className="text-[10px] text-fg-subtle">{cat(k).unit}/d {cat(k).shortName.toLowerCase()}</p>
                  </div>
                ))}
              </div>
              <Link to={`/dashboard/population?c=${needsA.community.id}`} className="flex items-center gap-1 text-xs font-semibold text-brand hover:text-brand-bright">Full population profile <ChevronRight className="size-3.5" /></Link>
            </div>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Recent field reports" subtitle="Awaiting verification. Unverified reports do not affect risk scores." icon={<ShieldCheck className="size-4" />} actions={<Link to="/dashboard/verification" className="text-xs font-semibold text-brand hover:text-brand-bright">Verification Centre →</Link>} />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <tbody>
              {pendingReports.length === 0 && <tr><td><EmptyState title="Queue clear" description="No reports awaiting verification." /></td></tr>}
              {pendingReports.map((r) => (
                <tr key={r.id} onClick={() => navigate(`/dashboard/verification?r=${r.id}`)} className="cursor-pointer border-t border-line/60 hover:bg-elevated/50">
                  <td className="mono px-5 py-3 text-xs text-fg-subtle">{r.id}</td>
                  <td className="px-2 py-3"><p className="text-[13px] font-semibold text-fg">{r.title}</p><p className="text-[11px] text-fg-subtle">{name(r.communityId)} · {REPORT_CATEGORY_LABELS[r.category]}</p></td>
                  <td className="px-2 py-3 text-[11px] text-fg-subtle">{r.source}</td>
                  <td className="w-32 px-2 py-3"><div className="flex items-center gap-2"><Meter value={r.confidence} max={100} tone={r.confidence >= 75 ? 'success' : r.confidence >= 50 ? 'warning' : 'critical'} /><span className="mono text-[11px] text-fg-muted">{r.confidence}</span></div></td>
                  <td className="px-2 py-3"><PriorityBadge priority={r.priority} /></td>
                  <td className="px-5 py-3 text-right"><ReportBadge status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <SidePanel overlay open={!!sel} onClose={() => setSelected(null)} title={sel?.community.name ?? ''} subtitle={<span className="flex items-center gap-1"><MapPin className="size-3" />{sel?.community.region} · risk score {sel?.riskScore}</span>} actions={sel && <CommunityDetailActions id={sel.community.id} />}>
        {sel && <CommunityDetail a={sel} />}
      </SidePanel>
    </>
  );
}


/** Administrator-only decisions waiting across the network. */
function AdminQueue() {
  const requests = useAppStore((s) => s.allocationRequests);
  const reports = useAppStore((s) => s.reports);
  const operators = useAppStore((s) => s.operators);
  const syncQueue = useAppStore((s) => s.syncQueue);
  const { recommendations } = useModel();
  const cat = useCategory();
  const name = useCommunityName();
  const pending = requests.filter((r) => r.status === 'pending');
  const toVerify = reports.filter((r) => r.status === 'pending' || r.status === 'needs_evidence').length;
  const conflicts = syncQueue.filter((e) => e.status === 'conflict').length;
  const covered = new Set(operators.filter((o) => o.roleId === 'coordinator' && o.status === 'active').flatMap((o) => o.zones));
  const items = [
    { label: 'Coordinator supply requests', value: pending.length, to: '/dashboard/allocation?tab=requests', tone: pending.length ? 'warning' : 'neutral' },
    { label: 'Recommendations to decide', value: recommendations.filter((r) => r.priority === 'critical' || r.priority === 'high').length, to: '/dashboard/allocation', tone: 'brand' },
    { label: 'Reports awaiting verification', value: toVerify, to: '/dashboard/verification', tone: 'info' },
    { label: 'Sync conflicts', value: conflicts, to: '/dashboard/sync', tone: conflicts ? 'critical' : 'neutral' },
    { label: 'Active operators', value: operators.filter((o) => o.status === 'active').length, to: '/dashboard/operators', tone: 'neutral', hint: `${REGIONS.filter((r) => !covered.has(r)).length} zones uncovered` },
  ] as const;
  return (
    <Card className="mt-4" data-testid="admin-queue">
      <CardHeader title="Administrator queue" subtitle="Approvals, verification and access decisions across all regions" icon={<ShieldCheck className="size-4" />} />
      <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-3 xl:grid-cols-5">
        {items.map((i) => (
          <Link key={i.label} to={i.to} className="bg-card px-5 py-3 transition-colors hover:bg-elevated/60">
            <p className="mono text-xl font-bold text-fg">{i.value}</p>
            <p className="text-[11px] text-fg-subtle">{i.label}{'hint' in i ? ` · ${i.hint}` : ''}</p>
          </Link>
        ))}
      </div>
      {pending.length > 0 && (
        <ul className="divide-y divide-line/60 border-t border-line">
          {pending.slice(0, 3).map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-5 py-2.5">
              <span className="min-w-0 flex-1 text-[12px]"><span className="font-semibold text-fg">{r.requestedBy}</span> <span className="text-fg-muted">requests {fmt(r.quantity)} {cat(r.resource).unit} {cat(r.resource).shortName} for {name(r.communityId)}</span> <span className="text-fg-subtle">· {timeAgo(r.requestedAt)}</span></span>
              <PriorityBadge priority={r.priority} />
              <Link to={`/dashboard/allocation?tab=requests&q=${r.id}`} className="text-xs font-semibold text-brand hover:text-brand-bright">Review →</Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
