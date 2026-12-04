import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertOctagon, CheckCircle2, Clock, MapPin, Pause, Play, PlayCircle, Route as RouteIcon, Timer, Truck, Navigation, Fuel, Wrench, Plane, Star, Ban } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, FilterSelect, SearchInput, DataTable, DeliveryBadge, PriorityBadge, SidePanel, Button, ConfirmDialog, Meter, Tabs, Field, TextInput, Badge, RoadBadge, SourceTag, deliveryLabel, type Column } from '@/components/common';
import { BaseMap, DepotMarker, DeliveryRoute, CommunityMarker, MapLegend, TelemetryMarker, RoadLayer } from '@/components/maps/mapKit';
import { routePolyline } from '@/services/telemetryService';
import { cargoKg, deliveryRoad, routeOptions } from '@/services/routeService';
import { useModel, useCategory, useCommunityName } from '@/hooks/useModel';
import { useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/hooks/useAuth';
import { RoadRoutePanel } from '@/components/dashboard/RoadRoutePanel';
import { toast } from '@/store/useToastStore';
import { DEPOTS, VEHICLES } from '@/data/depots';
import type { Delivery, DeliveryStatus, FleetTelemetry, Priority, RouteOption } from '@/types';
import { fmt, fmtDateTime, fmtHours, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import { MODEL_SOURCE, DEMO_MODE } from '@/services/provenance';

const ACTIVE: DeliveryStatus[] = ['pending', 'assigned', 'in_transit', 'delayed'];

export default function RoutesPage() {
  const [params, setParams] = useSearchParams();
  const { byId, env, telemetry, offline } = useModel();
  const { can, scope, role, canOpen } = useAuth();
  const allDeliveries = useAppStore((s) => s.deliveries);
  const deliveries = useMemo(() => allDeliveries.filter((d) => scope.inScope(d.communityId)), [allDeliveries, scope]);
  const vehicleState = useAppStore((s) => s.vehicleState);
  const animateRoutes = useAppStore((s) => s.preferences.animateRoutes);
  const { updateDeliveryStatus, assignVehicle, tickDeliveries, setDeliveryRoute, confirmDelivery, verifyDelivery } = useAppStore.getState();
  const operators = useAppStore((s) => s.operators);
  const opName = (id?: string | null) => (id ? operators.find((o) => o.id === id)?.name ?? id : 'Unassigned');
  const view = (params.get('tab') as 'deliveries' | 'fleet' | 'network') || 'deliveries';
  const setView = (v: 'deliveries' | 'fleet' | 'network') => { const n = new URLSearchParams(params); n.set('tab', v); setParams(n, { replace: true }); };
  const tById = new Map(telemetry.map((t) => [t.vehicleId, t]));
  const tOfDelivery = (d: Delivery) => (d.vehicleId ? tById.get(d.vehicleId) : undefined);
  const blockedIds = telemetry.filter((t) => t.deliveryId && t.etaHours === null).map((t) => t.deliveryId!);
  const cat = useCategory();
  const name = useCommunityName();

  const [tab, setTab] = useState<'active' | 'history'>('active');
  const [status, setStatus] = useState<DeliveryStatus | 'all'>('all');
  const [prio, setPrio] = useState<Priority | 'all'>('all');
  const [q, setQ] = useState('');
  const [sim, setSim] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [delayOpen, setDelayOpen] = useState(false);
  const [delayNote, setDelayNote] = useState('');
  const [received, setReceived] = useState('');
  const [confirmNote, setConfirmNote] = useState('');
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyNote, setVerifyNote] = useState('');
  const selectedId = params.get('d');
  const setSelected = (id: string | null) => setParams(id ? { d: id } : view !== 'deliveries' ? { tab: view } : {}, { replace: true });
  const sel = deliveries.find((d) => d.id === selectedId) ?? null;

  useEffect(() => { if (sel && sel.status === 'completed') setTab('history'); }, [sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sim || offline) return;
    const t = setInterval(() => tickDeliveries(0.35, useBlocked.current), 1200);
    return () => clearInterval(t);
  }, [sim, offline, tickDeliveries]);
  const useBlocked = useRef<string[]>([]);
  useBlocked.current = blockedIds;

  const active = deliveries.filter((d) => ACTIVE.includes(d.status));
  const completed30 = deliveries.filter((d) => d.status === 'completed' && Date.now() - new Date(d.completedAt!).getTime() < 30 * 86400000);
  const rows = (tab === 'active' ? active : deliveries.filter((d) => d.status === 'completed')).filter(
    (d) =>
      (status === 'all' || d.status === status) &&
      (prio === 'all' || d.priority === prio) &&
      (!q || `${d.id} ${name(d.communityId)} ${cat(d.resource).name}`.toLowerCase().includes(q.toLowerCase())),
  );

  const mapDeliveries = useMemo(() => {
    const list = active.slice();
    if (sel && !list.includes(sel)) list.push(sel);
    return list.map((d) => {
      const c = byId.get(d.communityId)!.community;
      const dep = DEPOTS.find((x) => x.id === d.depotId)!;
      const v = VEHICLES.find((x) => x.id === d.vehicleId);
      return { d, c, pts: routePolyline(dep, c, deliveryRoad(d, env.roadsByCommunity.get(c.id), v)) };
    });
  }, [active, sel, byId, env]);

  const busyVehicles = new Set(active.filter((d) => d.status !== 'pending').map((d) => d.vehicleId));
  const available = telemetry.filter((t) => t.status === 'available').length;
  const vehicleOf = (d: Delivery) => VEHICLES.find((v) => v.id === d.vehicleId);

  const cols: Column<Delivery>[] = [
    { key: 'id', header: 'Delivery', sortValue: (d) => d.id, cell: (d) => <span className="mono text-xs text-fg">{d.id}</span> },
    { key: 'dest', header: 'Destination', sortValue: (d) => name(d.communityId), cell: (d) => <span className="font-semibold text-fg">{name(d.communityId)}</span> },
    { key: 'res', header: 'Cargo', cell: (d) => <span className="text-xs">{fmt(d.quantity)} {cat(d.resource).unit} {cat(d.resource).shortName}</span>, hideBelow: 'md' },
    { key: 'veh', header: 'Vehicle', sortValue: (d) => d.vehicleId ?? 'zz', cell: (d) => <span className="mono text-xs">{vehicleOf(d)?.callsign ?? <span className="text-warning">Unassigned</span>}</span>, hideBelow: 'lg' },
    { key: 'prio', header: 'Priority', sortValue: (d) => ['low', 'medium', 'high', 'critical'].indexOf(d.priority), cell: (d) => <PriorityBadge priority={d.priority} />, hideBelow: 'md' },
    { key: 'prog', header: tab === 'active' ? 'Progress' : 'Completed', sortValue: (d) => (tab === 'active' ? d.progress : +new Date(d.completedAt ?? 0)), cell: (d) => (tab === 'active' ? <div className="flex w-28 items-center gap-2"><Meter value={d.progress} tone={d.status === 'delayed' ? 'critical' : 'brand'} /><span className="mono text-[10px]">{Math.round(d.progress * 100)}%</span></div> : <span className="text-xs">{fmtDateTime(d.completedAt)}</span>) },
    { key: 'eta', header: 'ETA', align: 'right', sortValue: (d) => tOfDelivery(d)?.etaHours ?? 999, cell: (d) => { if (d.status === 'completed') return <span className="text-fg-subtle">—</span>; const t = tOfDelivery(d); return t && t.etaHours === null ? <span className="text-xs font-semibold text-critical">Blocked</span> : <span className="mono text-xs">{t?.etaHours != null ? fmtHours(t.etaHours) : '—'}</span>; }, hideBelow: 'lg' },
    { key: 'st', header: 'Status', sortValue: (d) => d.status, cell: (d) => <DeliveryBadge status={d.status} />, align: 'right' },
  ];

  const selT = sel ? tOfDelivery(sel) : undefined;
  const remaining = selT?.etaHours ?? (sel ? sel.etaHours * (1 - sel.progress) : 0);
  const selRoads = sel ? env.roadsByCommunity.get(sel.communityId) ?? [] : [];
  const selVehicle = sel ? VEHICLES.find((v) => v.id === sel.vehicleId) ?? null : null;
  const selRoad = sel ? deliveryRoad(sel, selRoads, selVehicle) : undefined;
  const selOptions: RouteOption[] = sel && sel.status !== 'completed'
    ? routeOptions(selRoads, { weather: env.weather.get(sel.communityId), cargoKg: cargoKg(sel.resource, sel.quantity), priority: sel.priority, vehicle: selVehicle, vehicles: selVehicle ? undefined : VEHICLES.filter((v) => tById.get(v.id)?.status === 'available') })
    : [];

  return (
    <>
      <PageHeader
        eyebrow={role.id === 'coordinator' ? `Deliveries & vehicles · ${scope.zones.join(' & ')}` : role.readOnly ? 'Fleet & delivery data · read-only' : 'Route Optimisation & Fleet'}
        title={role.id === 'coordinator' ? 'Deliveries & assigned vehicles' : role.readOnly ? 'Fleet & delivery performance' : 'Routes & fleet'}
        description={role.id === 'coordinator'
          ? `Track deliveries into your zones, reroute around closures and manage vehicles assigned to your depots. Positions and ETAs are ${DEMO_MODE ? 'simulated' : 'estimated from delivery progress'} unless a vehicle has a registered GPS tracker (shown LIVE, or STALE when old).`
          : role.readOnly
            ? `Delivery records, route scoring and ${DEMO_MODE ? 'simulated' : 'estimated'} telemetry for analysis. Read-only — dispatch, rerouting and fleet actions are reserved for operations roles.`
            : `Deliveries, route options scored on distance, time, condition, weather, flood risk and vehicle capacity, plus fleet telemetry. Vehicle positions are ${DEMO_MODE ? 'simulated' : 'estimated from delivery progress'} unless the vehicle has a registered GPS tracker (LIVE, or STALE after 15 min); real OSRM road routes are under Route options.`}
        actions={can('simulation.run') && <Button variant={sim ? 'primary' : 'secondary'} disabled={offline} icon={sim ? <Pause className="size-4" /> : <Play className="size-4" />} onClick={() => setSim((s) => !s)}>{offline ? 'Telemetry paused (offline)' : sim ? 'Pause simulation' : 'Simulate movement'}</Button>}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard index={0} label="Active deliveries" value={active.length} icon={<Truck className="size-4" />} />
        <KpiCard index={1} label="In transit" value={active.filter((d) => d.status === 'in_transit').length} icon={<Navigation className="size-4" />} tone="info" />
        <KpiCard index={2} label="Delayed / blocked" value={telemetry.filter((t) => t.status === 'delayed').length} icon={<AlertOctagon className="size-4" />} tone="critical" hint={`${blockedIds.length} on closed routes`} />
        <KpiCard index={3} label="Fleet available" value={available} icon={<Clock className="size-4" />} tone="warning" hint={`${active.filter((d) => d.status === 'pending').length} deliveries awaiting vehicle`} />
        <KpiCard index={4} label="Completed (30 d)" value={completed30.length} icon={<CheckCircle2 className="size-4" />} tone="success" to={canOpen('analytics') ? '/dashboard/analytics' : undefined} />
      </div>

      <div className={cn('mt-4 grid gap-4', sel && 'xl:grid-cols-[1fr_400px]')}>
        <div className="min-w-0 space-y-4">
          <Card className="overflow-hidden">
            <div className="relative h-[460px]">
              <BaseMap fit={mapDeliveries.length ? [...mapDeliveries.map((m) => m.c.coordinates), ...DEPOTS.map((d) => d.coordinates)] : DEPOTS.map((d) => d.coordinates)} flyTo={sel ? byId.get(sel.communityId)?.community.coordinates ?? null : null} className="h-full">
                {sel && selRoads.map((r) => { const c = byId.get(sel.communityId)!.community; const dep = DEPOTS.find((x) => x.id === sel.depotId)!; return <RoadLayer key={r.id} road={r} from={dep.coordinates} to={c.coordinates} />; })}
                {mapDeliveries.map(({ d, pts }) => (
                  <Fragment key={d.id}>
                    <DeliveryRoute points={pts} delivery={d} selected={d.id === selectedId} animate={animateRoutes} onSelect={setSelected} />
                  </Fragment>
                ))}
                {telemetry.map((t) => { const v = VEHICLES.find((x) => x.id === t.vehicleId)!; return <TelemetryMarker key={t.vehicleId} t={t} v={v} onSelect={() => t.deliveryId && setSelected(t.deliveryId)} label={`${v.callsign} · ${t.status.replace('_', ' ')} · fuel ${t.fuelPct}%${t.etaHours !== null ? ` · ETA ${fmtHours(t.etaHours)}` : t.deliveryId ? ' · route blocked' : ''}`} />; })}
                {[...new Map(mapDeliveries.map((m) => [m.c.id, m])).values()].map(({ c, d }) => (
                  <CommunityMarker key={c.id} c={c} risk={byId.get(c.id)!.risk} selected={sel?.communityId === c.id} onSelect={() => setSelected(sel?.communityId === c.id ? sel.id : d.id)} />
                ))}
                {DEPOTS.map((d) => <DepotMarker key={d.id} d={d} />)}
              </BaseMap>
              <MapLegend />
              <div className="pointer-events-none absolute bottom-3 right-3 z-[500]"><SourceTag source={offline ? 'CACHED' : MODEL_SOURCE} /></div>
              {sim && <div className="pointer-events-none absolute right-3 top-3 z-[500] flex items-center gap-1.5 rounded-sm border border-brand/40 bg-canvas/85 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-brand"><span className="size-1.5 animate-pulse rounded-full bg-brand" />Simulation running</div>}
            </div>
          </Card>

          <Tabs value={view} onChange={setView} tabs={[{ value: 'deliveries', label: 'Deliveries', count: active.length }, { value: 'fleet', label: 'Fleet telemetry', count: telemetry.length }, { value: 'network', label: 'Route options' }]} />
          {view === 'fleet' && <FleetPanel telemetry={telemetry} onSelectDelivery={setSelected} />}
          {view === 'network' && <NetworkPanel />}
          {view === 'deliveries' && <Card>
            <CardHeader
              title="Deliveries"
              subtitle="Select a delivery to view details and update its status"
              icon={<RouteIcon className="size-4" />}
              actions={<Tabs value={tab} onChange={(v) => { setTab(v); setStatus('all'); }} tabs={[{ value: 'active', label: 'Active', count: active.length }, { value: 'history', label: 'Delivery history', count: deliveries.filter((d) => d.status === 'completed').length }]} />}
            />
            <div className="flex flex-wrap gap-2 px-5 pt-4">
              <SearchInput value={q} onChange={setQ} placeholder="Search ID, destination, cargo…" className="w-full sm:w-64" />
              {tab === 'active' && <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All statuses' }, ...ACTIVE.map((s) => ({ value: s, label: deliveryLabel[s] }))]} />}
              <FilterSelect label="Priority" value={prio} onChange={setPrio} options={[{ value: 'all', label: 'All priorities' }, { value: 'critical', label: 'Critical' }, { value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} />
            </div>
            <DataTable className="mt-3" rows={rows} columns={cols} rowKey={(d) => d.id} selectedKey={selectedId} onRowClick={(d) => setSelected(d.id)} initialSort={tab === 'active' ? { key: 'prio', dir: 'desc' } : { key: 'prog', dir: 'desc' }} pageSize={10} />
          </Card>}
        </div>

        <SidePanel
          open={!!sel}
          onClose={() => setSelected(null)}
          title={sel ? `${sel.id} → ${name(sel.communityId)}` : ''}
          subtitle={sel && <span className="flex items-center gap-2"><DeliveryBadge status={sel.status} /> <PriorityBadge priority={sel.priority} /></span>}
          actions={
            sel && sel.status === 'completed' ? (sel.verification ? <Badge tone="success" dot>Verified</Badge> : can('delivery.verify') ? <Button size="sm" variant="success" icon={<CheckCircle2 className="size-3.5" />} onClick={() => { setVerifyNote(''); setVerifyOpen(true); }}>Verify completion</Button> : <Badge tone="warning" dot>Awaiting verification</Badge>) :
            sel && !can('delivery.manage', { communityId: sel.communityId }) ? <Badge>{role.readOnly ? 'Read-only' : 'Outside your district'}</Badge> :
            sel && sel.status !== 'completed' && (
              <>
                {sel.status === 'assigned' && <Button size="sm" icon={<PlayCircle className="size-3.5" />} onClick={() => { updateDeliveryStatus(sel.id, 'in_transit'); toast.info(`${sel.id} dispatched`, 'Status: in transit'); }}>Dispatch</Button>}
                {sel.status === 'delayed' && <Button size="sm" icon={<PlayCircle className="size-3.5" />} onClick={() => { updateDeliveryStatus(sel.id, 'in_transit', 'Delay cleared, resumed'); toast.info(`${sel.id} resumed`); }}>Resume</Button>}
                {sel.status === 'in_transit' && <Button size="sm" variant="danger" icon={<AlertOctagon className="size-3.5" />} onClick={() => { setDelayNote(''); setDelayOpen(true); }}>Report delay</Button>}
                {(sel.status === 'in_transit' || sel.status === 'delayed') && <Button size="sm" variant="success" icon={<CheckCircle2 className="size-3.5" />} onClick={() => { setReceived(String(sel.quantity)); setConfirmNote(''); setCompleteOpen(true); }}>Confirm delivery</Button>}
                {sel.status === 'pending' && <span className="text-[11px] text-fg-subtle">Assign a vehicle to dispatch this delivery.</span>}
              </>
            )
          }
        >
          {sel && (
            <div className="space-y-5 text-[12px]">
              <div className="grid grid-cols-2 gap-2">
                <Info label="Destination" value={name(sel.communityId)} />
                <Info label="Origin" value={DEPOTS.find((d) => d.id === sel.depotId)?.name ?? ''} />
                <Info label="Resource" value={cat(sel.resource).name} />
                <Info label="Quantity" value={`${fmt(sel.quantity)} ${cat(sel.resource).unit}`} mono />
                <Info label="Road distance" value={`${byId.get(sel.communityId)?.community.distanceKm} km`} mono />
                <Info label="Est. travel" value={fmtHours(sel.etaHours)} mono />
                <Info label="Current route" value={selRoad ? selRoad.name : '—'} />
                <Info label="Cargo weight" value={`${fmt(cargoKg(sel.resource, sel.quantity))} kg`} mono />
                <Info label="Assigned operator" value={opName(sel.assignedOperatorId)} />
                <Info label="Verification" value={sel.verification ? `Verified by ${sel.verification.by}` : sel.status === 'completed' ? 'Awaiting administrator' : 'After delivery'} />
              </div>
              {sel.confirmation && (
                <div className="rounded-md border border-line bg-surface px-3 py-2" data-testid="delivery-confirmation">
                  <p className="eyebrow mb-1">Delivery confirmation</p>
                  <p className="text-fg-muted">Received <span className="mono text-fg">{fmt(sel.confirmation.receivedQuantity)} {cat(sel.resource).unit}</span> of {fmt(sel.quantity)} · {sel.confirmation.by} · {fmtDateTime(sel.confirmation.at)}</p>
                  {sel.confirmation.note && <p className="text-fg-subtle">{sel.confirmation.note}</p>}
                  {sel.verification && <p className="mt-1 text-success">Verified by {sel.verification.by} · {fmtDateTime(sel.verification.at)}{sel.verification.note ? ` — ${sel.verification.note}` : ''}</p>}
                </div>
              )}
              {selRoad && selRoad.status === 'closed' && sel.status !== 'completed' && (
                <p className="rounded-md border border-critical/30 bg-critical/[0.07] px-3 py-2 text-critical"><span className="font-semibold">Route blocked:</span> {selRoad.reasons[0]}. Choose an alternative below.</p>
              )}

              <div className="rounded-md border border-line bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="eyebrow">Route progress ({DEMO_MODE ? 'simulated' : 'estimated'})</span>
                  <span className="mono text-fg">{Math.round(sel.progress * 100)}%</span>
                </div>
                <Meter className="mt-2" value={sel.progress} tone={sel.status === 'delayed' ? 'critical' : sel.status === 'completed' ? 'success' : 'brand'} />
                <div className="mt-2 flex items-center justify-between text-[11px] text-fg-subtle">
                  <span className="flex items-center gap-1"><MapPin className="size-3" />{DEPOTS.find((d) => d.id === sel.depotId)?.code}</span>
                  <span className="flex items-center gap-1"><Timer className="size-3" />
                    {sel.status === 'completed' ? `Arrived ${fmtDateTime(sel.completedAt)}` : selT && selT.etaHours === null ? 'ETA unavailable — route blocked' : sel.status === 'pending' || sel.status === 'assigned' ? `ETA ${fmtHours(remaining)} after dispatch` : sel.status === 'delayed' ? `Delayed · ETA ~${fmtHours(remaining)}` : `ETA ~${fmtHours(remaining)}`}
                  </span>
                  <span className="flex items-center gap-1">{name(sel.communityId).split(' ')[0]}<MapPin className="size-3" /></span>
                </div>
              </div>

              {selOptions.length > 0 && (
                <div>
                  <p className="eyebrow mb-2">Route options (lower score is better)</p>
                  <RouteOptionList options={selOptions} currentId={selRoad?.id} onApply={!can('delivery.manage', { communityId: sel.communityId }) ? undefined : (o) => { setDeliveryRoute(sel.id, o.road.id, o.road.name, +(o.hours * (1 - sel.progress)).toFixed(1)); toast.success('Route applied', `${sel.id} now via ${o.road.name}. ETA, forecasts and alerts updated.`); }} />
                </div>
              )}

              <Field label="Assigned vehicle" htmlFor="veh">
                <select
                  id="veh"
                  className="field"
                  value={sel.vehicleId ?? ''}
                  disabled={sel.status === 'completed' || sel.status === 'in_transit' || sel.status === 'delayed' || !can('delivery.manage', { communityId: sel.communityId })}
                  onChange={(e) => { if (e.target.value) { assignVehicle(sel.id, e.target.value); toast.success('Vehicle assigned', `${VEHICLES.find((v) => v.id === e.target.value)?.callsign} → ${sel.id}`); } }}
                >
                  <option value="">Select vehicle…</option>
                  {VEHICLES.map((v) => { const busy = busyVehicles.has(v.id) && v.id !== sel.vehicleId; const maint = vehicleState[v.id]?.maintenance; const outOfZone = !scope.vehicleInScope(v.id); const over = cargoKg(sel.resource, sel.quantity) > v.capacityKg; return <option key={v.id} value={v.id} disabled={busy || maint || outOfZone}>{v.callsign} · {v.type} ({v.capacityNote}){outOfZone ? ' · other zone' : busy ? ' · busy' : maint ? ' · maintenance' : over ? ' · multiple trips' : ''}</option>; })}
                </select>
              </Field>

              <div>
                <p className="eyebrow mb-1.5">Operational notes</p>
                <p className="rounded-md border border-line bg-surface px-3 py-2 text-fg-muted">{sel.notes || '—'}</p>
              </div>

              <div>
                <p className="eyebrow mb-2">Status history</p>
                <ol className="relative space-y-3 border-l border-line pl-4">
                  {[...sel.history].reverse().map((h, i) => (
                    <li key={i} className="relative">
                      <span className={cn('absolute -left-[21px] top-1 size-2.5 rounded-full ring-4 ring-card', h.status === 'completed' ? 'bg-success' : h.status === 'delayed' ? 'bg-critical' : h.status === 'in_transit' ? 'bg-brand' : 'bg-fg-subtle')} />
                      <p className="font-semibold text-fg">{deliveryLabel[h.status]}</p>
                      <p className="text-fg-subtle">{h.note}</p>
                      <p className="text-[10px] text-fg-subtle">{fmtDateTime(h.at)} · {timeAgo(h.at)}</p>
                    </li>
                  ))}
                </ol>
              </div>
              <p className="mono text-[10px] text-fg-subtle">Allocation {sel.allocationId} · created {fmtDateTime(sel.createdAt)}</p>
            </div>
          )}
        </SidePanel>
      </div>

      <ConfirmDialog
        open={completeOpen}
        onClose={() => setCompleteOpen(false)}
        onConfirm={() => {
          if (!sel) return;
          const qty = Math.max(0, Math.min(sel.quantity, Math.round(Number(received) || 0)));
          const res = confirmDelivery(sel.id, qty, confirmNote.trim());
          if (!res.ok) return toast.error('Confirmation failed', res.error);
          toast.success(`${sel.id} delivered`, `${fmt(qty)} ${cat(sel.resource).unit} added to ${name(sel.communityId)} stock. Awaiting administrator verification.`);
        }}
        title="Confirm delivery"
        confirmLabel="Confirm delivery"
        message={sel ? <>Record what arrived at {name(sel.communityId)} (dispatched <span className="mono text-fg">{fmt(sel.quantity)} {cat(sel.resource).unit}</span>). Only the received quantity is added to local inventory; an administrator then verifies completion.</> : ''}
      >
        <div className="space-y-3">
          <Field label={`Received quantity${sel ? ` (${cat(sel.resource).unit})` : ''}`} htmlFor="recv-qty"><TextInput id="recv-qty" type="number" min={0} max={sel?.quantity} value={received} onChange={(e) => setReceived(e.target.value)} /></Field>
          <Field label="Note (optional)" htmlFor="recv-note"><TextInput id="recv-note" value={confirmNote} onChange={(e) => setConfirmNote(e.target.value)} placeholder="e.g. 20 units damaged in transit" /></Field>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={verifyOpen}
        onClose={() => setVerifyOpen(false)}
        onConfirm={() => {
          if (!sel) return;
          const res = verifyDelivery(sel.id, verifyNote.trim());
          if (!res.ok) return toast.error('Verification failed', res.error);
          toast.success(`${sel.id} verified`, 'Completion recorded in the audit trail.');
        }}
        title="Verify delivery completion"
        confirmLabel="Verify completion"
        message={sel?.confirmation ? <>{sel.confirmation.by} confirmed receipt of <span className="mono text-fg">{fmt(sel.confirmation.receivedQuantity)}</span> of {fmt(sel.quantity)} {sel ? cat(sel.resource).unit : ''}.</> : 'Mark this completed delivery as verified.'}
      >
        <Field label="Verification note (optional)" htmlFor="verify-note"><TextInput id="verify-note" value={verifyNote} onChange={(e) => setVerifyNote(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={delayOpen}
        onClose={() => setDelayOpen(false)}
        tone="danger"
        confirmLabel="Report delay"
        title="Report delivery delay"
        message="Flag this delivery as delayed. The note is added to the delivery history."
        onConfirm={() => { if (!sel) return; updateDeliveryStatus(sel.id, 'delayed', delayNote.trim() || 'Delay reported by operator'); toast.warning(`${sel.id} delayed`); }}
      >
        <Field label="Delay reason" htmlFor="delay-note"><TextInput id="delay-note" value={delayNote} onChange={(e) => setDelayNote(e.target.value)} placeholder="e.g. Road blocked by landslide" /></Field>
      </ConfirmDialog>
    </>
  );
}

function Info({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2">
      <p className="text-[10px] uppercase tracking-wider text-fg-subtle">{label}</p>
      <p className={cn('mt-0.5 truncate font-semibold text-fg', mono && 'mono')}>{value}</p>
    </div>
  );
}

function RouteOptionList({ options, currentId, onApply, compact }: { options: RouteOption[]; currentId?: string; onApply?: (o: RouteOption) => void; compact?: boolean }) {
  return (
    <ul className="space-y-2">
      {options.map((o) => (
        <li key={o.road.id} className={cn('rounded-md border p-3', o.recommended ? 'border-brand/40 bg-brand/[0.05]' : 'border-line bg-surface', !o.feasible && 'opacity-70')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              {o.road.mode === 'air' ? <Plane className="size-3.5 shrink-0 text-info" /> : <RouteIcon className="size-3.5 shrink-0 text-fg-subtle" />}
              <span className="truncate font-semibold text-fg">{o.road.name}</span>
              {o.recommended && <Badge tone="brand"><Star className="size-3" />Recommended</Badge>}
              {currentId === o.road.id && <Badge tone="info">Current</Badge>}
            </span>
            <span className="flex items-center gap-2"><RoadBadge status={o.road.status} /><span className="mono text-xs text-fg">{o.feasible ? `score ${o.score}` : '—'}</span></span>
          </div>
          <p className="mt-1 text-[11px] text-fg-subtle">{o.road.distanceKm} km · {o.feasible ? `${fmtHours(o.hours)} est.` : 'not feasible'} · condition {o.road.condition}/100{o.road.bridge ? ` · ${o.road.bridge.name} (${o.road.bridgeStatus})` : ''}</p>
          {!o.feasible && <p className="mt-1 flex items-center gap-1 text-[11px] text-critical"><Ban className="size-3" />{o.infeasibleReason}</p>}
          {o.feasible && o.penalties.length > 0 && !compact && (
            <p className="mt-1 flex flex-wrap gap-1">{o.penalties.map((p) => <span key={p.label} className="rounded bg-elevated px-1.5 py-0.5 text-[10px] text-fg-muted">{p.label} +{p.value}</span>)}</p>
          )}
          {onApply && o.feasible && currentId !== o.road.id && <Button size="sm" variant={o.recommended ? 'primary' : 'secondary'} className="mt-2" onClick={() => onApply(o)}>Use this route</Button>}
        </li>
      ))}
    </ul>
  );
}

function FleetPanel({ telemetry, onSelectDelivery }: { telemetry: FleetTelemetry[]; onSelectDelivery: (id: string) => void }) {
  const { refuelVehicle, setVehicleMaintenance } = useAppStore.getState();
  const { can, scope } = useAuth();
  const name = useCommunityName();
  const deliveries = useAppStore((s) => s.deliveries);
  const tone: Record<FleetTelemetry['status'], 'success' | 'info' | 'brand' | 'critical' | 'warning' | 'neutral'> = { available: 'success', assigned: 'info', en_route: 'brand', delayed: 'critical', maintenance: 'neutral', low_fuel: 'warning' };
  const cols: Column<FleetTelemetry>[] = [
    { key: 'v', header: 'Vehicle', sortValue: (t) => t.vehicleId, cell: (t) => { const v = VEHICLES.find((x) => x.id === t.vehicleId)!; return <div><p className="mono font-semibold text-fg">{v.callsign}</p><p className="text-[11px] text-fg-subtle">{v.type} · {v.capacityKg.toLocaleString()} kg</p></div>; } },
    { key: 's', header: 'Status', sortValue: (t) => t.status, cell: (t) => <Badge tone={tone[t.status]} dot>{t.status.replace('_', ' ')}</Badge> },
    { key: 'job', header: 'Job', cell: (t) => { const d = deliveries.find((x) => x.id === t.deliveryId); return d ? <button type="button" className="text-left text-xs hover:text-brand" onClick={() => onSelectDelivery(d.id)}><span className="mono">{d.id}</span> → {name(d.communityId)}</button> : <span className="text-xs text-fg-subtle">—</span>; }, hideBelow: 'md' },
    { key: 'eta', header: 'ETA', align: 'right', sortValue: (t) => t.etaHours ?? 999, cell: (t) => (t.deliveryId ? (t.etaHours === null ? <span className="text-xs font-semibold text-critical">Blocked</span> : <span className="mono text-xs">{fmtHours(t.etaHours)}</span>) : <span className="text-fg-subtle">—</span>) },
    { key: 'f', header: 'Fuel', sortValue: (t) => t.fuelPct, cell: (t) => <div className="flex w-24 items-center gap-2"><Meter value={t.fuelPct} max={100} tone={t.fuelPct < 20 ? 'critical' : t.fuelPct < 40 ? 'warning' : 'success'} /><span className="mono text-[10px]">{t.fuelPct}%</span></div> },
    { key: 'spd', header: 'Speed', align: 'right', sortValue: (t) => t.speedKph, cell: (t) => <span className="mono text-xs">{t.speedKph} km/h</span>, hideBelow: 'lg' },
    { key: 'pos', header: 'Position', cell: (t) => <span className="mono text-[11px] text-fg-subtle">{t.position[0].toFixed(3)}, {t.position[1].toFixed(3)}</span>, hideBelow: 'lg' },
    { key: 'ping', header: 'Last ping', cell: (t) => <span className="flex items-center gap-1.5 text-[11px]" title={t.positionSource === 'gps' ? 'Position from the vehicle GPS tracker' : (DEMO_MODE ? 'No tracker: simulated position' : 'No tracker: position estimated from delivery progress')}><SourceTag source={t.source} />{t.positionSource === 'gps' ? `GPS ${timeAgo(t.lastPingAt)}` : DEMO_MODE ? 'simulated' : 'estimated'}</span>, hideBelow: 'md' },
    { key: 'a', header: '', align: 'right', cell: (t) => (!can('fleet.manage', { vehicleId: t.vehicleId }) ? <span className="text-[10px] text-fg-subtle">view only</span> :
      <span className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" disabled={t.fuelPct >= 99} onClick={() => { refuelVehicle(t.vehicleId); toast.success('Refuelled', `${VEHICLES.find((v) => v.id === t.vehicleId)?.callsign} at 100%.`); }} aria-label="Refuel"><Fuel className="size-3.5" /></Button>
        <Button size="sm" variant="ghost" onClick={() => { const on = t.status !== 'maintenance'; const r = setVehicleMaintenance(t.vehicleId, on); if (!r.ok) toast.error('Cannot stand down', r.error); else toast.info(on ? 'Vehicle in maintenance' : 'Vehicle back in service'); }} aria-label={t.status === 'maintenance' ? 'Return to service' : 'Send to maintenance'}><Wrench className="size-3.5" /></Button>
      </span>
    ) },
  ];
  return (
    <Card>
      <CardHeader title={scope.global ? 'Fleet telemetry' : 'Assigned vehicles'} subtitle={scope.global ? (DEMO_MODE ? 'Simulated GPS position' : 'GPS (where tracked) or estimated position') + ', fuel, speed, ETA and availability. Frozen at the last ping while offline.' : 'Vehicles based at depots serving your zones or delivering into them (simulated telemetry).'} icon={<Truck className="size-4" />} />
      <DataTable className="mt-3" rows={telemetry} columns={cols} rowKey={(t) => t.vehicleId} pageSize={10} />
    </Card>
  );
}

function NetworkPanel() {
  const [params, setParams] = useSearchParams();
  const { env, assessments, telemetry } = useModel();
  const cid = params.get('c') ?? 'c-gogamukh';
  const a = assessments.find((x) => x.community.id === cid) ?? assessments[0];
  const availableVehicles = VEHICLES.filter((v) => telemetry.find((t) => t.vehicleId === v.id)?.status === 'available');
  const options = routeOptions(env.roadsByCommunity.get(a.community.id) ?? [], { weather: env.weather.get(a.community.id), priority: a.risk === 'critical' ? 'critical' : 'medium', vehicles: availableVehicles });
  return (
    <div className="space-y-4">
    <Card>
      <CardHeader
        title={`Route options · ${a.community.name}`}
        subtitle={`Effective lead time ${a.effectiveLeadTime} d (baseline ${a.community.leadTimeDays} d). Scored with currently available vehicles.`}
        icon={<RouteIcon className="size-4" />}
        actions={<FilterSelect label="Destination" value={a.community.id} onChange={(v) => setParams({ tab: 'network', c: v }, { replace: true })} options={assessments.map((x) => ({ value: x.community.id, label: `${x.community.name}${x.isolated ? ' (isolated)' : ''}` }))} />}
      />
      <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-[1fr_280px]">
        <RouteOptionList options={options} />
        <div className="space-y-2 text-xs text-fg-muted">
          <p className="font-semibold text-fg">How routes are scored</p>
          <p>Hours = base travel × restriction (1.4) × road condition × weather disruption ÷ vehicle speed.</p>
          <p>Penalties: restricted route +2, forecast closure +4, weather disruption, poor condition, air asset cost (+8, or +3 when urgent), multiple trips if cargo exceeds capacity.</p>
          <p>Closed routes, missing vehicles and air cargo over capacity are infeasible.</p>
          <p className="pt-1"><span className="font-semibold text-fg">Available now:</span> {availableVehicles.length ? availableVehicles.map((v) => v.callsign).join(', ') : 'no vehicles'}</p>
        </div>
      </div>
    </Card>
    <RoadRoutePanel communityId={a.community.id} />
    </div>
  );
}
