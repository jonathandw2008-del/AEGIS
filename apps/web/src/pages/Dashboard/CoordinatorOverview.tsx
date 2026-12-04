import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, BellRing, ClipboardList, ClipboardPen, Construction, MapPin, PackagePlus, RefreshCcw, Route as RouteIcon, ShieldCheck, Truck, Users, Waves,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, Badge, RiskBadge, SeverityBadge, RoadBadge, SourceTag, EmptyState, SidePanel, LinkButton } from '@/components/common';
import { BaseMap, CommunityMarker, DepotMarker, DeliveryRoute, GaugeMarker, RoadLayer, TelemetryMarker, MapLegend, RegionBoundaries } from '@/components/maps/mapKit';
import { C } from '@/utils/tokens';
import { CommunityDetail, CommunityDetailActions } from '@/components/dashboard/CommunityDetail';
import { DepotInventoryButton } from '@/components/inventory/InventoryEditor';
import { routePolyline } from '@/services/telemetryService';
import { deliveryRoad } from '@/services/routeService';
import { ACTIVE_DELIVERY } from '@/services/predictionService';
import { useModel, useCategory, useCommunityName } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { useSyncStatus } from '@/hooks/useConnectivity';
import { useAppStore } from '@/store/useAppStore';
import { DEPOTS, VEHICLES } from '@/data/depots';
import { REPORT_CATEGORY_LABELS } from '@/data/reports';
import { REGION_BY_NAME } from '@/data/regions';
import { fmt, fmtCompact, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import { MODEL_SOURCE } from '@/services/provenance';

interface Task { id: string; tone: 'critical' | 'warning' | 'info'; title: string; detail: string; to: string; cta: string; icon: typeof AlertTriangle }

/** Coordinator portal home: everything here is limited to the coordinator's assigned zones. */
export default function CoordinatorOverview() {
  const { assessments, byId, forecasts, env, telemetry, alerts, offline } = useModel();
  const { scope, role } = useAuth();
  const session = useAppStore((s) => s.session);
  const deliveries = useAppStore((s) => s.deliveries);
  const reports = useAppStore((s) => s.reports);
  const requests = useAppStore((s) => s.allocationRequests);
  const animateRoutes = useAppStore((s) => s.preferences.animateRoutes);
  const sync = useSyncStatus();
  const cat = useCategory();
  const name = useCommunityName();
  const [selected, setSelected] = useState<string | null>(null);

  const zoneDeliveries = deliveries.filter((d) => scope.inScope(d.communityId));
  const active = zoneDeliveries.filter((d) => ACTIVE_DELIVERY.includes(d.status));
  const zoneReports = reports.filter((r) => scope.inScope(r.communityId));
  const pendingReports = zoneReports.filter((r) => r.status === 'pending' || r.status === 'needs_evidence');
  const openAlerts = alerts.filter((a) => a.status !== 'resolved');
  const zoneRoads = env.roads.filter((r) => scope.inScope(r.communityId));
  const disrupted = zoneRoads.filter((r) => r.mode === 'road' && r.status !== 'open');
  const zoneGauges = env.gauges.filter((g) => g.communityIds.some((id) => scope.inScope(id)));
  const myRequests = requests.filter((r) => scope.inScope(r.communityId));
  const criticalPairs = forecasts.filter((f) => f.risk === 'critical');
  const blocked = telemetry.filter((t) => t.deliveryId && (t.status === 'delayed' || t.etaHours === null));

  const tasks = useMemo<Task[]>(() => {
    const t: Task[] = [];
    deliveries.filter((d) => d.assignedOperatorId === session?.operatorId && (d.status === 'in_transit' || d.status === 'delayed')).forEach((d) => t.push({ id: `cnf-${d.id}`, tone: 'info', title: `Confirm delivery ${d.id} at ${name(d.communityId)}`, detail: `${fmt(d.quantity)} ${cat(d.resource).unit} ${cat(d.resource).shortName.toLowerCase()} — record the received quantity on arrival.`, to: `/dashboard/routes?d=${d.id}`, cta: 'Confirm', icon: Truck }));
    blocked.forEach((v) => {
      const d = deliveries.find((x) => x.id === v.deliveryId);
      if (d) t.push({ id: `blk-${d.id}`, tone: 'critical', title: `Reroute ${d.id} to ${name(d.communityId)}`, detail: v.etaHours === null ? 'Current route is closed — choose an alternative.' : 'Delivery delayed on route.', to: `/dashboard/routes?d=${d.id}`, cta: 'Reroute', icon: RouteIcon });
    });
    zoneReports.filter((r) => r.status === 'needs_evidence').slice(0, 4).forEach((r) => t.push({ id: `rep-${r.id}`, tone: 'warning', title: `Evidence requested for ${r.id}: ${r.title}`, detail: `${REPORT_CATEGORY_LABELS[r.category]} · ${name(r.communityId)} · the administrator needs more evidence`, to: `/dashboard/verification?r=${r.id}`, cta: 'View', icon: ShieldCheck }));
    criticalPairs
      .filter((f) => !f.incoming && !requests.some((r) => r.status === 'pending' && r.communityId === f.communityId && r.resource === f.resource))
      .slice(0, 4)
      .forEach((f) => t.push({ id: `req-${f.communityId}-${f.resource}`, tone: 'critical', title: `Request ${cat(f.resource).shortName.toLowerCase()} for ${name(f.communityId)}`, detail: `${f.daysRemaining.toFixed(1)} days of stock, nothing incoming.`, to: `/dashboard/allocation?c=${f.communityId}&r=${f.resource}`, cta: 'Request', icon: PackagePlus }));
    if (sync.conflicts) t.push({ id: 'sync', tone: 'critical', title: `${sync.conflicts} sync conflict(s)`, detail: 'HQ changed records you edited offline.', to: '/dashboard/sync', cta: 'Resolve', icon: RefreshCcw });
    assessments.filter((a) => a.community.comms.status === 'offline').forEach((a) => t.push({ id: `comms-${a.community.id}`, tone: 'warning', title: `No contact with ${a.community.name}`, detail: `Last contact ${timeAgo(a.community.comms.lastContactAt)} — send a field check.`, to: '/dashboard/field', cta: 'Report', icon: ClipboardPen }));
    return t;
  }, [session?.operatorId, blocked, deliveries, zoneReports, criticalPairs, requests, sync.conflicts, assessments, name, cat]);

  const routeLines = active.map((d) => {
    const c = byId.get(d.communityId)!.community;
    const dep = DEPOTS.find((x) => x.id === d.depotId)!;
    return { d, pts: routePolyline(dep, c, deliveryRoad(d, env.roadsByCommunity.get(c.id), VEHICLES.find((v) => v.id === d.vehicleId))) };
  });
  const sel = selected ? byId.get(selected) : null;
  const zoneLabel = scope.zones.join(' & ');
  const hqs = scope.zones.map((z) => REGION_BY_NAME.get(z)?.headquarters).filter(Boolean).join(', ');

  return (
    <>
      <PageHeader
        eyebrow={`${role.portal} · ${zoneLabel}`}
        title={`District operations — ${zoneLabel || 'no district assigned'}`}
        description={`${session?.name ?? 'Field operator'} · ${zoneLabel ? `${zoneLabel} district, Assam (HQ ${hqs})` : 'Ask an administrator to assign a district'}: ${assessments.length} communities. Submit reports, verify local intelligence, track deliveries and raise supply requests for administrator approval.`}
        actions={
          <>
            <LinkButton to="/dashboard/field" variant="secondary" size="md" icon={<ClipboardPen className="size-4" />}>Submit field report</LinkButton>
            <LinkButton to="/dashboard/allocation" size="md" icon={<PackagePlus className="size-4" />}>Request supplies</LinkButton>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard index={0} label="Assigned communities" value={assessments.length} icon={<MapPin className="size-4" />} to="/dashboard/map" hint={zoneLabel} />
        <KpiCard index={1} label="District population" value={assessments.reduce((s, a) => s + a.community.population, 0)} format={(n) => fmtCompact(n)} icon={<Users className="size-4" />} to="/dashboard/population" hint={`${fmt(assessments.reduce((s, a) => s + a.community.needGroups.chronic + a.community.needGroups.disability, 0))} with chronic / disability needs`} />
        <KpiCard index={2} label="Local critical shortages" value={criticalPairs.length} icon={<AlertTriangle className="size-4" />} tone="critical" to="/dashboard/prediction" hint={`${assessments.filter((a) => a.risk === 'critical').length} critical communities`} />
        <KpiCard index={3} label="Open zone alerts" value={openAlerts.length} icon={<BellRing className="size-4" />} tone="brand" to="/dashboard/alerts" hint={`${openAlerts.filter((a) => a.status === 'active').length} unacknowledged`} />
        <KpiCard index={4} label="District deliveries" value={active.length} icon={<Truck className="size-4" />} tone="success" to="/dashboard/routes" hint={`${blocked.length} delayed / blocked`} />
        <KpiCard index={5} label="Reports awaiting verification" value={pendingReports.length} icon={<ShieldCheck className="size-4" />} tone="info" to="/dashboard/verification" hint={`${myRequests.filter((r) => r.status === 'pending').length} supply requests pending`} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader title="District map" subtitle="Your communities, routes, river gauges and assigned vehicles" icon={<MapPin className="size-4" />} actions={<Link to="/dashboard/map" className="text-xs font-semibold text-brand hover:text-brand-bright">Full map →</Link>} />
          <div className="relative mt-4 h-[400px] border-t border-line">
            <BaseMap fit={assessments.map((a) => a.community.coordinates)} className="h-full">
              <RegionBoundaries regions={scope.zones} color={C.info} />
              {disrupted.map((r) => { const c = byId.get(r.communityId)!.community; const dep = DEPOTS.find((x) => x.id === c.depotId)!; return <RoadLayer key={r.id} road={r} from={dep.coordinates} to={c.coordinates} onSelect={() => setSelected(r.communityId)} />; })}
              {routeLines.map(({ d, pts }) => <DeliveryRoute key={d.id} points={pts} delivery={d} animate={animateRoutes} onSelect={() => setSelected(d.communityId)} />)}
              {zoneGauges.map((g) => <GaugeMarker key={g.id} g={g} h={env.hydroById.get(g.id)!} />)}
              {telemetry.filter((t) => t.deliveryId && t.status !== 'assigned').map((t) => { const v = VEHICLES.find((x) => x.id === t.vehicleId)!; return <TelemetryMarker key={t.vehicleId} t={t} v={v} label={`${v.callsign} · ${t.etaHours !== null ? `ETA ${t.etaHours} h` : 'route blocked'}`} />; })}
              {DEPOTS.filter((d) => assessments.some((a) => a.community.depotId === d.id)).map((d) => <DepotMarker key={d.id} d={d} />)}
              {assessments.map((a) => <CommunityMarker key={a.community.id} c={a.community} risk={a.risk} selected={selected === a.community.id} onSelect={setSelected} />)}
            </BaseMap>
            <MapLegend />
            <div className="pointer-events-none absolute right-3 top-3 z-[500]"><SourceTag source={offline ? 'CACHED' : MODEL_SOURCE} /></div>
          </div>
        </Card>

        <Card className="flex flex-col" data-testid="coordinator-tasks">
          <CardHeader title="Today's priorities" subtitle="Generated from your zone's alerts, reports, deliveries and forecasts" icon={<ClipboardList className="size-4" />} actions={<Badge tone={tasks.some((t) => t.tone === 'critical') ? 'critical' : 'neutral'}>{tasks.length}</Badge>} />
          <ul className="mt-3 max-h-[400px] flex-1 divide-y divide-line/60 overflow-y-auto">
            {tasks.length === 0 && <EmptyState title="All clear" description="No actions waiting in your district." />}
            {tasks.map((t) => (
              <li key={t.id} className="flex items-start gap-3 px-5 py-3">
                <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-md', t.tone === 'critical' ? 'bg-critical/10 text-critical' : t.tone === 'warning' ? 'bg-warning/10 text-warning' : 'bg-info/10 text-info')}><t.icon className="size-3.5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold leading-snug text-fg">{t.title}</span>
                  <span className="block text-[11px] text-fg-subtle">{t.detail}</span>
                </span>
                <Link to={t.to} className="shrink-0 text-xs font-semibold text-brand hover:text-brand-bright">{t.cta} →</Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Road closures, floods & incidents" subtitle="Disrupted routes and river gauges in your district" icon={<Construction className="size-4" />} actions={<Link to="/dashboard/environment?tab=infrastructure" className="text-xs font-semibold text-brand hover:text-brand-bright">Roads →</Link>} />
          <ul className="mt-3 divide-y divide-line/60">
            {disrupted.length === 0 && <li className="px-5 py-6 text-center text-xs text-fg-subtle">All zone roads open.</li>}
            {disrupted.map((r) => {
              const alt = env.roadsByCommunity.get(r.communityId)?.find((x) => x.kind === 'alternate');
              return (
                <li key={r.id} className="flex items-start gap-3 px-5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-fg">{r.name}</span>
                    <span className="block text-[11px] text-fg-subtle">{name(r.communityId)} · {r.reasons[0] ?? 'Operator report'}{alt && <> · alternative: <span className={alt.status === 'open' ? 'text-success' : 'text-warning'}>{alt.name} ({alt.status})</span></>}</span>
                  </span>
                  <RoadBadge status={r.status} />
                </li>
              );
            })}
            {zoneGauges.map((g) => {
              const h = env.hydroById.get(g.id)!;
              return (
                <li key={g.id} className="flex items-center gap-3 px-5 py-2.5">
                  <Waves className={cn('size-4 shrink-0', h.risk === 'critical' ? 'text-critical' : h.risk === 'warning' ? 'text-warning' : 'text-info')} />
                  <span className="min-w-0 flex-1 text-[12px] text-fg-muted">{h.source === 'UNAVAILABLE' ? <>{g.river} gauge · <span className="text-fg-subtle">source not configured</span>{h.reportedFlooding ? ' · verified flood report' : ''}</> : <>{g.river} gauge <span className="mono text-fg">{h.levelM} m</span> · danger {g.dangerM} m · peak {h.peakM} m</>}</span>
                  <RiskBadge risk={h.risk} />
                </li>
              );
            })}
          </ul>
        </Card>

        <Card>
          <CardHeader title="Deliveries & assigned vehicles" subtitle="Active deliveries into your district" icon={<Truck className="size-4" />} actions={<Link to="/dashboard/routes" className="text-xs font-semibold text-brand hover:text-brand-bright">Track →</Link>} />
          <ul className="mt-3 divide-y divide-line/60">
            {active.length === 0 && <li className="px-5 py-6 text-center text-xs text-fg-subtle">No active deliveries.</li>}
            {active.map((d) => {
              const t = telemetry.find((x) => x.deliveryId === d.id);
              const v = VEHICLES.find((x) => x.id === d.vehicleId);
              return (
                <li key={d.id}>
                  <Link to={`/dashboard/routes?d=${d.id}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-elevated/50">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold text-fg">{d.id} → {name(d.communityId)}</span>
                      <span className="block text-[11px] text-fg-subtle">{fmt(d.quantity)} {cat(d.resource).unit} {cat(d.resource).shortName} · {v ? v.callsign : 'vehicle unassigned'}{t ? ` · fuel ${t.fuelPct}%` : ''}</span>
                    </span>
                    <span className={cn('mono shrink-0 text-xs', t?.etaHours === null ? 'text-critical' : 'text-fg-muted')}>{t ? (t.etaHours === null ? 'Blocked' : `ETA ${t.etaHours} h`) : d.status}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Local inventory" subtitle="Days of stock on hand per community (lowest first) — submit an inventory report to update counts; edit your district depot's stock directly" icon={<ClipboardList className="size-4" />} actions={<span className="flex items-center gap-3"><DepotInventoryButton /><Link to="/dashboard/field" className="text-xs font-semibold text-brand hover:text-brand-bright">Update counts →</Link></span>} />
          <div className="relative overflow-x-auto px-2 pb-3 pt-2">
            <table className="w-full min-w-[520px] text-[12px]">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-fg-subtle"><th className="px-3 py-2 font-semibold">Community</th>{(['food', 'water', 'medicine', 'fuel'] as const).map((k) => <th key={k} className="px-3 py-2 text-right font-semibold">{cat(k).shortName}</th>)}<th className="px-3 py-2 text-right font-semibold">Risk</th></tr></thead>
              <tbody>
                {[...assessments].sort((a, b) => b.riskScore - a.riskScore).map((a) => (
                  <tr key={a.community.id} className="cursor-pointer border-t border-line/60 hover:bg-elevated/40" onClick={() => setSelected(a.community.id)}>
                    <td className="px-3 py-2 font-semibold text-fg">{a.community.name}</td>
                    {(['food', 'water', 'medicine', 'fuel'] as const).map((k) => { const d = a.forecasts[k].daysRemaining; return <td key={k} className={cn('mono px-3 py-2 text-right', d < 3 ? 'text-critical' : d < 10 ? 'text-warning' : 'text-fg-muted')}>{d.toFixed(1)} d</td>; })}
                    <td className="px-3 py-2 text-right"><RiskBadge risk={a.risk} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title="My supply requests" subtitle="Awaiting or decided by an administrator" icon={<PackagePlus className="size-4" />} actions={<Link to="/dashboard/allocation?tab=requests" className="text-xs font-semibold text-brand hover:text-brand-bright">All →</Link>} />
            <ul className="mt-3 divide-y divide-line/60">
              {myRequests.length === 0 && <li className="px-5 py-5 text-center text-xs text-fg-subtle">No requests yet. Raise one from Allocation Requests.</li>}
              {myRequests.slice(0, 5).map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-5 py-2.5">
                  <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold text-fg">{fmt(r.quantity)} {cat(r.resource).unit} {cat(r.resource).shortName} → {name(r.communityId)}</span><span className="block text-[11px] text-fg-subtle"><span className="mono">{r.id}</span> · {timeAgo(r.requestedAt)}{r.reviewNote ? ` · ${r.reviewNote}` : ''}</span></span>
                  <Badge tone={r.status === 'approved' ? 'success' : r.status === 'declined' ? 'critical' : 'warning'}>{r.status}</Badge>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="p-4">
            <div className="flex items-center gap-3">
              <RefreshCcw className={cn('size-5', sync.conflicts ? 'text-critical' : sync.pending ? 'text-warning' : 'text-success')} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-fg">Offline field sync · {sync.state}</p>
                <p className="text-[11px] text-fg-subtle">{sync.pending} change(s) queued · {sync.conflicts} conflict(s). Reports and updates captured offline sync automatically.</p>
              </div>
              <Link to="/dashboard/sync" className="text-xs font-semibold text-brand hover:text-brand-bright">Sync <ArrowRight className="inline size-3" /></Link>
            </div>
          </Card>
          <Card>
            <CardHeader title="District alerts" subtitle="Most severe first" icon={<BellRing className="size-4" />} actions={<Link to="/dashboard/alerts" className="text-xs font-semibold text-brand hover:text-brand-bright">All →</Link>} />
            <ul className="mt-3 divide-y divide-line/60">
              {openAlerts.slice(0, 4).map((a) => (
                <li key={a.id}><Link to={a.link} className="flex items-start gap-3 px-5 py-2.5 hover:bg-elevated/50"><span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-fg">{a.title}</span><SeverityBadge severity={a.severity} /></Link></li>
              ))}
              {openAlerts.length === 0 && <li className="px-5 py-5 text-center text-xs text-fg-subtle">No open alerts in your district.</li>}
            </ul>
          </Card>
        </div>
      </div>

      <SidePanel overlay open={!!sel} onClose={() => setSelected(null)} title={sel?.community.name ?? ''} subtitle={<span className="flex items-center gap-1"><MapPin className="size-3" />{sel?.community.region} · risk score {sel?.riskScore}</span>} actions={sel && <CommunityDetailActions id={sel.community.id} />}>
        {sel && <CommunityDetail a={sel} />}
      </SidePanel>
    </>
  );
}
