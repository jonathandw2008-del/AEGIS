import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Globe2, Layers, MapPin } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, FilterSelect, SearchInput, SidePanel, RiskBadge, DataTable, Toggle, Badge, type Column } from '@/components/common';
import { BaseMap, CommunityMarker, DepotMarker, DeliveryRoute, VehicleMarker, MapLegend, RegionHalo, RoadLayer, BridgeMarker, GaugeMarker, FloodZone, WeatherMarker, PopulationBubble, CommsRing, TelemetryMarker } from '@/components/maps/mapKit';
import { routePolyline } from '@/services/telemetryService';
import { deliveryRoad } from '@/services/routeService';
import { Popover } from '@/components/layout/Popover';
import { SourceTag } from '@/components/common';
import { CommunityDetail, CommunityDetailActions } from '@/components/dashboard/CommunityDetail';
import { useModel, useCategory } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { DEPOTS, VEHICLES } from '@/data/depots';
import type { CommunityAssessment, DeliveryStatus, ResourceKey, RiskLevel } from '@/types';
import { C } from '@/utils/tokens';
import { fmt, fmtDays, fmtHours } from '@/utils/format';

const REGION_CENTERS = {
  'North Ridge': { c: [31.25, 78.62] as [number, number], r: 55 },
  'Eastern Valleys': { c: [30.6, 79.75] as [number, number], r: 52 },
  'Western Plateau': { c: [30.86, 78.0] as [number, number], r: 42 },
  'Southern Foothills': { c: [30.08, 78.8] as [number, number], r: 52 },
};

export default function MapPage() {
  const [params, setParams] = useSearchParams();
  const { assessments, byId, env, telemetry, offline } = useModel();
  const { scope, role } = useAuth();
  const deliveries = useAppStore((s) => s.deliveries);
  const categories = useAppStore((s) => s.categories);
  const prefs = useAppStore((s) => s.preferences);
  const cat = useCategory();

  const [q, setQ] = useState('');
  const [risk, setRisk] = useState<RiskLevel | 'all'>('all');
  const [resource, setResource] = useState<ResourceKey | 'all'>('all');
  const [dStatus, setDStatus] = useState<DeliveryStatus | 'active' | 'all' | 'none'>('active');
  const [layers, setLayers] = useState({ roads: true, floods: true, fleet: true, comms: true, weather: false, population: false, regions: false });
  const [layersOpen, setLayersOpen] = useState(false);
  const toggle = (k: keyof typeof layers) => (v: boolean) => setLayers((l) => ({ ...l, [k]: v }));
  const maxPop = Math.max(...assessments.map((a) => a.community.population));
  const selected = params.get('c');
  const setSelected = (id: string | null) => setParams(id ? { c: id } : {}, { replace: true });

  // risk for marker colouring: overall, or for the chosen resource
  const riskOf = (a: CommunityAssessment): RiskLevel => (resource === 'all' ? a.risk : a.forecasts[resource]?.risk ?? 'stable');
  const scoreOf = (a: CommunityAssessment) => (resource === 'all' ? a.riskScore : a.forecasts[resource]?.riskScore ?? 0);

  const visible = useMemo(
    () =>
      assessments.filter((a) => {
        const s = q.trim().toLowerCase();
        if (s && !`${a.community.name} ${a.community.region}`.toLowerCase().includes(s)) return false;
        if (risk !== 'all' && riskOf(a) !== risk) return false;
        return true;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assessments, q, risk, resource],
  );
  const visibleIds = new Set(visible.map((a) => a.community.id));

  const shownDeliveries = deliveries.filter((d) => {
    if (!visibleIds.has(d.communityId)) return false;
    if (resource !== 'all' && d.resource !== resource) return false;
    if (dStatus === 'none') return false;
    if (dStatus === 'all') return d.status !== 'completed' || Date.now() - new Date(d.completedAt ?? 0).getTime() < 14 * 86400000;
    if (dStatus === 'active') return d.status !== 'completed';
    return d.status === dStatus;
  });

  useEffect(() => {
    if (selected && !byId.has(selected)) setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const sel = selected ? byId.get(selected) : null;

  const columns: Column<CommunityAssessment>[] = [
    { key: 'name', header: 'Community', sortValue: (a) => a.community.name, cell: (a) => <div><p className="font-semibold text-fg">{a.community.name}</p><p className="text-[11px] text-fg-subtle">{a.community.region}</p></div> },
    { key: 'pop', header: 'Population', align: 'right', sortValue: (a) => a.community.population, cell: (a) => <span className="mono">{fmt(a.community.population)}</span> },
    { key: 'vul', header: 'Vulnerability', align: 'right', sortValue: (a) => a.vulnerability, cell: (a) => <span className="mono">{a.vulnerability}</span>, hideBelow: 'md' },
    { key: 'access', header: 'Access', sortValue: (a) => a.community.travelHours, cell: (a) => <span className="text-xs capitalize">{a.community.accessibility} · {fmtHours(a.community.travelHours)}</span>, hideBelow: 'lg' },
    { key: 'cover', header: resource === 'all' ? 'Lowest cover' : `${cat(resource).shortName} cover`, align: 'right', sortValue: (a) => minCover(a, resource), cell: (a) => <span className="mono">{fmtDays(minCover(a, resource))}</span> },
    { key: 'risk', header: 'Risk', align: 'right', sortValue: scoreOf, cell: (a) => <div className="flex items-center justify-end gap-2"><span className="mono text-xs">{scoreOf(a)}</span><RiskBadge risk={riskOf(a)} /></div> },
  ];

  return (
    <>
      <PageHeader eyebrow={role.id === 'coordinator' ? `Zone map · ${scope.zones.join(' & ')}` : role.readOnly ? 'GIS population & risk view · read-only' : 'Geographic Intelligence'} title={role.id === 'coordinator' ? 'Zone map' : role.readOnly ? 'GIS risk view' : 'Operations map'} description="Simulated remote posts, depots, roads, river gauges, weather and fleet on OpenStreetMap. Marker colour reflects operational risk; toggle intelligence layers to compare." />

      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search locations…" className="w-full sm:w-60" />
        <FilterSelect label="Risk level" value={risk} onChange={setRisk} options={[{ value: 'all', label: 'All risk levels' }, { value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'stable', label: 'Stable' }]} />
        <FilterSelect label="Resource category" value={resource} onChange={setResource} options={[{ value: 'all', label: 'All resources (overall risk)' }, ...categories.filter((c) => c.enabled).map((c) => ({ value: c.key, label: c.name }))]} />
        <FilterSelect label="Delivery status" value={dStatus} onChange={setDStatus} options={[{ value: 'active', label: 'Active routes' }, { value: 'all', label: 'All routes (14 d)' }, { value: 'in_transit', label: 'In transit' }, { value: 'delayed', label: 'Delayed' }, { value: 'assigned', label: 'Assigned' }, { value: 'pending', label: 'Pending' }, { value: 'completed', label: 'Completed' }, { value: 'none', label: 'Hide routes' }]} />
        <div className="ml-auto flex items-center gap-3 text-xs text-fg-subtle">
          <span><span className="font-semibold text-fg">{visible.length}</span> locations · <span className="font-semibold text-fg">{shownDeliveries.length}</span> routes</span>
          <div className="relative">
            <button type="button" onClick={() => setLayersOpen((o) => !o)} aria-expanded={layersOpen} className="inline-flex h-9 items-center gap-2 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-fg-muted hover:border-line-strong hover:text-fg">
              <Layers className="size-3.5" />Layers <span className="mono rounded bg-elevated px-1 text-[10px]">{Object.values(layers).filter(Boolean).length}</span>
            </button>
            <Popover open={layersOpen} onClose={() => setLayersOpen(false)} className="w-64 p-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Map layers</p>
              <div className="space-y-2">
                <Toggle checked={layers.roads} onChange={toggle('roads')} label="Roads, bridges & air corridors" />
                <Toggle checked={layers.floods} onChange={toggle('floods')} label="Flood zones & river gauges" />
                <Toggle checked={layers.weather} onChange={toggle('weather')} label="Weather overlay" />
                <Toggle checked={layers.fleet} onChange={toggle('fleet')} label="Fleet positions" />
                <Toggle checked={layers.population} onChange={toggle('population')} label="Population distribution" />
                <Toggle checked={layers.comms} onChange={toggle('comms')} label="Offline / intermittent posts" />
                <Toggle checked={layers.regions} onChange={toggle('regions')} label="Region zones" />
              </div>
            </Popover>
          </div>
        </div>
      </Card>

      <div className={`grid grid-cols-1 gap-4 ${sel ? 'xl:grid-cols-[1fr_400px]' : ''}`}>
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="relative h-[min(68vh,620px)] min-h-[380px]">
              <BaseMap fit={visible.length ? visible.map((a) => a.community.coordinates) : undefined} flyTo={sel?.community.coordinates ?? null} className="h-full">
                {layers.regions && Object.entries(REGION_CENTERS).map(([k, v]) => <RegionHalo key={k} center={v.c} radiusKm={v.r} color={C.fgMuted} />)}
                {layers.population && visible.map((a) => <PopulationBubble key={`pop-${a.community.id}`} c={a.community} max={maxPop} />)}
                {layers.floods && env.gauges.filter((g) => g.communityIds.some((id) => visibleIds.has(id))).map((g) => <FloodZone key={`fz-${g.id}`} g={g} h={env.hydroById.get(g.id)!} />)}
                {layers.roads && env.roads.filter((r) => visibleIds.has(r.communityId)).map((r) => {
                  const c = byId.get(r.communityId)!.community;
                  const dep = DEPOTS.find((x) => x.id === c.depotId)!;
                  return (
                    <Fragment key={r.id}>
                      <RoadLayer road={r} from={dep.coordinates} to={c.coordinates} onSelect={() => setSelected(r.communityId)} />
                      <BridgeMarker road={r} from={dep.coordinates} to={c.coordinates} />
                    </Fragment>
                  );
                })}
                {shownDeliveries.map((d) => {
                  const c = byId.get(d.communityId)!.community;
                  const dep = DEPOTS.find((x) => x.id === d.depotId)!;
                  const v = VEHICLES.find((x) => x.id === d.vehicleId);
                  const pts = routePolyline(dep, c, deliveryRoad(d, env.roadsByCommunity.get(c.id), v));
                  return (
                    <Fragment key={d.id}>
                      <DeliveryRoute points={pts} delivery={d} selected={selected === d.communityId} animate={prefs.animateRoutes} onSelect={() => setSelected(d.communityId)} />
                      {!layers.fleet && (d.status === 'in_transit' || d.status === 'delayed') && <VehicleMarker points={pts} delivery={d} label={`${v?.callsign ?? d.id} · ${cat(d.resource).shortName} → ${c.name}`} onSelect={() => setSelected(d.communityId)} />}
                    </Fragment>
                  );
                })}
                {layers.floods && env.gauges.filter((g) => g.communityIds.some((id) => visibleIds.has(id))).map((g) => <GaugeMarker key={g.id} g={g} h={env.hydroById.get(g.id)!} />)}
                {layers.weather && visible.map((a) => <WeatherMarker key={`wx-${a.community.id}`} c={a.community} w={env.weather.get(a.community.id)!} />)}
                {layers.comms && visible.map((a) => <CommsRing key={`cm-${a.community.id}`} c={a.community} />)}
                {layers.fleet && telemetry.map((t) => {
                  const v = VEHICLES.find((x) => x.id === t.vehicleId)!;
                  return <TelemetryMarker key={t.vehicleId} t={t} v={v} label={`${v.callsign} · ${v.type} · ${t.status.replace('_', ' ')} · fuel ${t.fuelPct}%${t.etaHours !== null ? ` · ETA ${t.etaHours} h` : t.deliveryId ? ' · route blocked' : ''}`} />;
                })}
                {DEPOTS.map((d) => <DepotMarker key={d.id} d={d} />)}
                {visible.map((a) => <CommunityMarker key={a.community.id} c={a.community} risk={riskOf(a)} selected={selected === a.community.id} onSelect={setSelected} showLabel={prefs.showMapLabels} />)}
              </BaseMap>
              <MapLegend />
              <div className="pointer-events-none absolute right-3 top-3 z-[500] hidden items-center gap-1.5 rounded-sm border border-line bg-canvas/80 px-2 py-1 text-[10px] font-semibold text-fg-muted backdrop-blur sm:flex">
                <Layers className="size-3" />{resource === 'all' ? 'Overall risk' : `${cat(resource).name} risk`}<SourceTag source={offline ? 'CACHED' : 'SIMULATED'} className="ml-1" />
              </div>
              {(layers.roads || layers.floods || layers.fleet || layers.comms) && (
                <div className="pointer-events-none absolute bottom-3 right-3 z-[500] hidden max-w-[260px] rounded-md border border-line bg-canvas/85 px-3 py-2 text-[10px] font-semibold text-fg-muted backdrop-blur md:block">
                  <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
                    {layers.roads && <><li className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-success" />Open road</li><li className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-warning" />Restricted</li><li className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-critical" />Closed</li><li className="flex items-center gap-1.5"><span className="w-4 border-t border-dotted border-fg-muted" />Air corridor</li></>}
                    {layers.floods && <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-info" />River gauge</li>}
                    {layers.fleet && <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-brand" />Vehicle</li>}
                    {layers.comms && <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full border border-dashed border-critical" />Comms down</li>}
                  </ul>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between px-5 pt-4">
              <h3 className="flex items-center gap-2 text-[15px] font-semibold text-fg"><Globe2 className="size-4 text-brand" />Location register</h3>
              <Badge>{visible.length} shown</Badge>
            </div>
            <DataTable className="mt-3" rows={visible} columns={columns} rowKey={(a) => a.community.id} onRowClick={(a) => setSelected(a.community.id)} selectedKey={selected} initialSort={{ key: 'risk', dir: 'desc' }} pageSize={12} />
          </Card>
        </div>

        <SidePanel open={!!sel} onClose={() => setSelected(null)} title={sel?.community.name ?? ''} subtitle={<span className="flex items-center gap-1"><MapPin className="size-3" />{sel?.community.region} · simulated location</span>} actions={sel && <CommunityDetailActions id={sel.community.id} />}>
          {sel && <CommunityDetail a={sel} />}
        </SidePanel>
      </div>
    </>
  );
}

function minCover(a: CommunityAssessment, r: ResourceKey | 'all') {
  const list = r === 'all' ? Object.values(a.forecasts) : [a.forecasts[r]].filter(Boolean);
  return Math.min(...list.map((f) => (f.dailyDemand ? f.stock / f.dailyDemand : Infinity)));
}
