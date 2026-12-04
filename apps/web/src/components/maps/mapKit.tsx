import { useEffect, useMemo, type ReactNode } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, Circle, GeoJSON } from 'react-leaflet';
import { REGION_BOUNDARIES } from '@/data/regionBoundaries';
import { OPERATING_AREA, REGION_BY_NAME } from '@/data/regions';
import type { Community, Delivery, Depot, FleetTelemetry, HydrologicalRisk, RiskLevel, RiverGauge, RoadState, Vehicle, WeatherObservation } from '@/types';
import { simulatedRoute, pointAlong, type LatLng } from '@/utils/geo';
import { hashString } from '@/utils/random';
import { C } from '@/utils/tokens';
import { cn } from '@/utils/cn';
import { DEMO_MODE } from '@/services/provenance';

export const MAP_CENTER: LatLng = OPERATING_AREA.center;

export function routeFor(from: LatLng, to: LatLng, key: string): LatLng[] {
  const bend = ((hashString(key) % 100) / 100 - 0.5) * 0.5;
  return simulatedRoute(from, to, bend);
}

export function riskVar(risk: RiskLevel) {
  return risk === 'critical' ? 'var(--color-critical)' : risk === 'warning' ? 'var(--color-warning)' : 'var(--color-success)';
}

const iconCache = new Map<string, L.DivIcon>();
export function communityIcon(risk: RiskLevel, selected: boolean) {
  const k = `${risk}-${selected}`;
  if (!iconCache.has(k)) {
    iconCache.set(
      k,
      L.divIcon({
        className: '',
        html: `<div class="aegis-marker ${risk === 'critical' ? 'is-critical' : ''} ${selected ? 'is-selected' : ''}" style="--marker-color:${riskVar(risk)}"><span class="ring"></span><span class="core"></span></div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
    );
  }
  return iconCache.get(k)!;
}

export function depotIcon(code: string) {
  return L.divIcon({ className: '', html: `<div class="aegis-depot">${code.slice(0, 1)}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
}
export function vehicleIcon(delayed: boolean) {
  return L.divIcon({
    className: '',
    html: `<div class="aegis-vehicle ${delayed ? 'is-delayed' : ''}"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

function FitBounds({ points, padding = 40 }: { points: LatLng[]; padding?: number }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) map.setView(points[0], 9, { animate: true });
    else map.fitBounds(L.latLngBounds(points), { padding: [padding, padding], maxZoom: 10, animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

function FlyTo({ target }: { target: LatLng | null }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo(target, Math.max(map.getZoom(), 9), { duration: 0.8 });
  }, [target, map]);
  return null;
}

function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

/** Shared map container: OpenStreetMap tiles with the AEGIS dark treatment. */
export function BaseMap({ children, fit, flyTo, className, scrollWheelZoom = true }: { children?: ReactNode; fit?: LatLng[]; flyTo?: LatLng | null; className?: string; scrollWheelZoom?: boolean }) {
  return (
    <div className={cn('aegis-map relative isolate overflow-hidden', className)}>
      <MapContainer center={MAP_CENTER} zoom={7} minZoom={6} maxZoom={14} scrollWheelZoom={scrollWheelZoom} className="h-full w-full" attributionControl>
        <TileLayer attribution={`&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · District boundaries © OpenStreetMap (ODbL) · ${DEMO_MODE ? 'Simulated AEGIS overlay' : 'AEGIS overlay: database records + model output'}`} url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <InvalidateOnResize />
        {fit && <FitBounds points={fit} />}
        {flyTo !== undefined && <FlyTo target={flyTo} />}
        {children}
      </MapContainer>
      <div className="pointer-events-none absolute left-14 top-3 z-[500] rounded-sm border border-dashed border-line-strong bg-canvas/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle backdrop-blur">
        OSM district boundaries · {DEMO_MODE ? 'simulated data & routes' : 'schematic planning routes'}
      </div>
    </div>
  );
}

export function CommunityMarker({ c, risk, selected, onSelect, showLabel }: { c: Community; risk: RiskLevel; selected: boolean; onSelect: (id: string) => void; showLabel?: boolean }) {
  const icon = useMemo(() => communityIcon(risk, selected), [risk, selected]);
  return (
    <Marker position={c.coordinates} icon={icon} eventHandlers={{ click: () => onSelect(c.id) }} zIndexOffset={selected ? 1000 : risk === 'critical' ? 500 : 0} keyboard title={c.name}>
      <Tooltip direction="top" offset={[0, -10]} className="aegis-tooltip" permanent={showLabel && selected}>{c.name}</Tooltip>
    </Marker>
  );
}

export function DepotMarker({ d }: { d: Depot }) {
  const icon = useMemo(() => depotIcon(d.code), [d.code]);
  return (
    <Marker position={d.coordinates} icon={icon} zIndexOffset={800} title={d.name}>
      <Tooltip direction="top" offset={[0, -12]} className="aegis-tooltip">{d.name} ({d.code})</Tooltip>
    </Marker>
  );
}

export function DeliveryRoute({ points, delivery, selected, animate, onSelect }: { points: LatLng[]; delivery: Delivery; selected?: boolean; animate?: boolean; onSelect?: (id: string) => void }) {
  const color = delivery.status === 'delayed' ? C.critical : C.brand;
  const completed = delivery.status === 'completed';
  return (
    <>
      <Polyline positions={points} pathOptions={{ color, weight: selected ? 7 : 5, opacity: selected ? 0.22 : 0.08 }} eventHandlers={{ click: () => onSelect?.(delivery.id) }} />
      <Polyline
        positions={points}
        pathOptions={{ color: completed ? C.fgSubtle : color, weight: selected ? 3 : 2, opacity: completed ? 0.5 : selected ? 1 : 0.75, dashArray: completed ? '2 6' : undefined, className: animate && !completed && delivery.status !== 'pending' ? 'aegis-route-anim' : undefined }}
        eventHandlers={{ click: () => onSelect?.(delivery.id) }}
      />
    </>
  );
}

export function VehicleMarker({ points, delivery, onSelect, label }: { points: LatLng[]; delivery: Delivery; onSelect?: (id: string) => void; label: string }) {
  const pos = pointAlong(points, delivery.progress);
  const icon = useMemo(() => vehicleIcon(delivery.status === 'delayed'), [delivery.status]);
  return (
    <Marker position={pos} icon={icon} zIndexOffset={900} eventHandlers={{ click: () => onSelect?.(delivery.id) }} title={label}>
      <Tooltip direction="top" offset={[0, -10]} className="aegis-tooltip">{label}</Tooltip>
    </Marker>
  );
}

/** Verified district boundaries (OpenStreetMap relations, simplified). Optionally limited to some districts. */
export function RegionBoundaries({ regions, color }: { regions?: string[]; color: string }) {
  const data = useMemo(() => (regions ? { ...REGION_BOUNDARIES, features: REGION_BOUNDARIES.features.filter((f) => regions.includes(f.properties.region)) } : REGION_BOUNDARIES), [regions]);
  return (
    <GeoJSON
      key={regions?.join('|') ?? 'all'}
      data={data as GeoJSON.FeatureCollection}
      style={{ color, weight: 2, opacity: 0.85, fillColor: color, fillOpacity: 0.06, dashArray: '6 4', className: 'aegis-boundary' }}
      onEachFeature={(f, layer) => {
        const def = REGION_BY_NAME.get(f.properties?.region);
        layer.bindTooltip(`${f.properties?.region}${def ? ` · HQ ${def.headquarters}` : ''} · OSM ${f.properties?.osmRelation ?? ''}`, { sticky: true });
      }}
    />
  );
}

export function RegionHalo({ center, radiusKm, color }: { center: LatLng; radiusKm: number; color: string }) {
  return <Circle center={center} radius={radiusKm * 1000} pathOptions={{ color, weight: 1, opacity: 0.25, fillOpacity: 0.04, dashArray: '4 6' }} />;
}

export function MapLegend({ className }: { className?: string }) {
  const items = [
    { label: 'Critical', color: 'var(--color-critical)' },
    { label: 'Warning', color: 'var(--color-warning)' },
    { label: 'Stable', color: 'var(--color-success)' },
    { label: 'Selected / route', color: 'var(--color-brand)' },
  ];
  return (
    <div className={cn('pointer-events-auto absolute bottom-3 left-3 z-[500] rounded-md border border-line bg-canvas/85 px-3 py-2 backdrop-blur', className)}>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {items.map((i) => (
          <li key={i.label} className="flex items-center gap-1.5 text-[10px] font-semibold text-fg-muted">
            <span className="size-2 rounded-full" style={{ background: i.color }} />{i.label}
          </li>
        ))}
        <li className="flex items-center gap-1.5 text-[10px] font-semibold text-fg-muted"><span className="grid size-3 place-items-center rounded-[3px] border border-brand text-[7px] text-brand">D</span>Depot</li>
      </ul>
    </div>
  );
}

/* ---------------- Intelligence overlays ---------------- */

const statusColor = (s: RoadState['status']) => (s === 'closed' ? C.critical : s === 'restricted' ? C.warning : C.success);

/** Road / air corridor colored by modelled status. Primary solid, alternate dashed, air dotted. */
export function RoadLayer({ road, from, to, selected, onSelect }: { road: RoadState; from: LatLng; to: LatLng; selected?: boolean; onSelect?: (r: RoadState) => void }) {
  const pts = road.mode === 'air' ? [from, to] : simulatedRoute(from, to, road.bend);
  const color = statusColor(road.status);
  return (
    <Polyline
      positions={pts}
      pathOptions={{ color, weight: selected ? 4 : road.kind === 'primary' ? 2.5 : 1.8, opacity: road.mode === 'air' ? 0.55 : 0.8, dashArray: road.mode === 'air' ? '1 7' : road.kind === 'alternate' ? '7 6' : undefined, lineCap: 'round' }}
      eventHandlers={{ click: () => onSelect?.(road) }}
    >
      <Tooltip sticky className="aegis-tooltip">{road.name} · {road.status}{road.bridge ? ` · ${road.bridge.name} (${road.bridgeStatus})` : ''}</Tooltip>
    </Polyline>
  );
}

/** Bridge marker at the route midpoint. */
export function BridgeMarker({ road, from, to }: { road: RoadState; from: LatLng; to: LatLng }) {
  if (!road.bridge) return null;
  const pos = pointAlong(simulatedRoute(from, to, road.bend), 0.62);
  const closed = road.bridgeStatus === 'closed';
  const color = closed ? 'var(--color-critical)' : road.bridgeStatus === 'poor' ? 'var(--color-warning)' : 'var(--color-fg-muted)';
  const icon = L.divIcon({ className: '', html: `<div class="aegis-gauge" style="--gauge-color:${color};width:18px;height:18px;border-radius:4px;font:700 9px var(--font-mono)">${closed ? '×' : 'B'}</div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
  return <Marker position={pos} icon={icon} zIndexOffset={600}><Tooltip direction="top" className="aegis-tooltip">{road.bridge.name}: {road.bridgeStatus}</Tooltip></Marker>;
}

export function GaugeMarker({ g, h, onSelect }: { g: RiverGauge; h: HydrologicalRisk; onSelect?: (id: string) => void }) {
  const na = h.source === 'UNAVAILABLE';
  const color = na ? (h.reportedFlooding ? riskVar(h.risk) : 'var(--color-fg-subtle)') : riskVar(h.risk);
  const icon = L.divIcon({ className: '', html: `<div class="aegis-gauge" style="--gauge-color:${color}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/></svg></div>`, iconSize: [24, 24], iconAnchor: [12, 12] });
  return (
    <Marker position={g.coordinates} icon={icon} zIndexOffset={700} eventHandlers={{ click: () => onSelect?.(g.id) }} title={g.name}>
      <Tooltip direction="top" offset={[0, -12]} className="aegis-tooltip">{na ? `${g.river}: gauge source not configured — no level shown${h.reportedFlooding ? ' · verified flood report' : ''}` : `${g.name}: ${h.levelM} m (warning ${g.warningM} · danger ${g.dangerM})`}</Tooltip>
    </Marker>
  );
}

/** Indicative flood-risk zone around a gauge; radius grows with level relative to danger. */
export function FloodZone({ g, h }: { g: RiverGauge; h: HydrologicalRisk }) {
  // No gauge feed: only a verified flood report draws an (indicative, fixed-size) zone.
  if (h.source === 'UNAVAILABLE') return h.reportedFlooding ? <Circle center={g.coordinates} radius={8000} pathOptions={{ color: C.warning, weight: 1, opacity: 0.5, fillOpacity: 0.1, dashArray: '3 5' }} /> : null;
  if (h.risk === 'stable' && h.levelM < g.warningM * 0.85) return null;
  const ratio = Math.min(1.6, h.levelM / g.dangerM);
  const color = h.risk === 'critical' ? C.critical : h.risk === 'warning' ? C.warning : C.info;
  return <Circle center={g.coordinates} radius={6000 + ratio * 14000} pathOptions={{ color, weight: 1, opacity: 0.5, fillOpacity: 0.12, dashArray: '3 5' }} />;
}

const WX_ICON: Record<WeatherObservation['condition'], string> = { clear: '☀', cloudy: '☁', rain: '☂', heavy_rain: '☔', snow: '❄', storm: '⚡', fog: '≋' };
export function WeatherMarker({ c, w }: { c: Community; w: WeatherObservation }) {
  if (w.source === 'UNAVAILABLE') return null; // no weather feed: nothing is drawn rather than invented values
  const color = w.disruption >= 0.6 ? 'var(--color-critical)' : w.disruption >= 0.3 ? 'var(--color-warning)' : 'var(--color-info)';
  const icon = L.divIcon({ className: '', html: `<div class="aegis-wx" style="--wx-color:${color}">${WX_ICON[w.condition]} ${Math.round(w.rainfallMm)}mm · ${w.tempC}°</div>`, iconSize: [0, 0], iconAnchor: [0, 0] });
  return <Marker position={c.coordinates} icon={icon} interactive={false} zIndexOffset={-100} />;
}

/** Population-proportional bubble. */
export function PopulationBubble({ c, max }: { c: Community; max: number }) {
  return <Circle center={c.coordinates} radius={3000 + Math.sqrt(c.population / max) * 14000} pathOptions={{ color: C.brand, weight: 1, opacity: 0.35, fillColor: C.brand, fillOpacity: 0.1 }} interactive={false} />;
}

/** Dashed ring for offline / intermittent communities. */
export function CommsRing({ c }: { c: Community }) {
  if (c.comms.status === 'online') return null;
  const color = c.comms.status === 'offline' ? 'var(--color-critical)' : 'var(--color-warning)';
  const icon = L.divIcon({ className: '', html: `<div class="aegis-comms" style="--comms-color:${color}"></div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
  return <Marker position={c.coordinates} icon={icon} interactive={false} zIndexOffset={-50} />;
}

export function TelemetryMarker({ t, v, label, onSelect }: { t: FleetTelemetry; v: Vehicle; label: string; onSelect?: (id: string) => void }) {
  const delayed = t.status === 'delayed';
  const idle = t.status === 'available' || t.status === 'maintenance' || t.status === 'low_fuel';
  const icon = L.divIcon({
    className: '',
    html: `<div class="aegis-vehicle ${delayed ? 'is-delayed' : ''} ${idle ? 'is-idle' : ''} ${v.mode === 'air' ? 'is-air' : ''}" style="font:700 8px var(--font-mono)">${v.callsign.slice(-2)}</div>`,
    iconSize: [20, 20], iconAnchor: [10, 10],
  });
  return (
    <Marker position={t.position} icon={icon} zIndexOffset={idle ? 300 : 900} eventHandlers={{ click: () => onSelect?.(v.id) }} title={label}>
      <Tooltip direction="top" offset={[0, -10]} className="aegis-tooltip">{label}</Tooltip>
    </Marker>
  );
}

/* ---------- Real-world layers (server-fetched, verified sources) ---------- */

type OsmLike = { type: 'Feature'; id: string; geometry: { type: string; coordinates: unknown }; properties: Record<string, string | null> };
const ROAD_WEIGHT: Record<string, number> = { motorway: 3.2, trunk: 3, primary: 2.4, secondary: 1.8, tertiary: 1.2 };

/** OpenStreetMap major roads (bridges highlighted) for the operator's districts. Geometry only — no safety status. */
export function OsmRoadsLayer({ features }: { features: OsmLike[] }) {
  const data = useMemo(() => ({ type: 'FeatureCollection', features: features.filter((f) => f.properties.layer === 'roads') }), [features]);
  return (
    <GeoJSON
      key={`osm-roads-${data.features.length}`}
      data={data as GeoJSON.FeatureCollection}
      style={(f) => {
        const hw = String(f?.properties?.highway ?? '').replace('_link', '');
        const bridge = f?.properties?.bridge === 'yes';
        return { color: bridge ? C.info : C.fgSubtle, weight: (ROAD_WEIGHT[hw] ?? 1) + (bridge ? 1.5 : 0), opacity: bridge ? 0.95 : 0.55, className: 'aegis-osm-road' };
      }}
      onEachFeature={(f, layer) => {
        const p = f.properties ?? {};
        layer.bindTooltip(`${p.name ?? p.ref ?? 'Unnamed road'} · ${p.highway}${p.bridge === 'yes' ? ' · bridge (condition not verified)' : ''} · OSM ${f.id}`, { sticky: true });
      }}
    />
  );
}

/** OSM settlements and health facilities (verified OSM locations). */
export function OsmPoiLayer({ features, showPlaces }: { features: OsmLike[]; showPlaces: boolean }) {
  const pts = features.filter((f) => f.geometry.type === 'Point' && (f.properties.layer === 'health' || (showPlaces && f.properties.layer === 'places' && f.properties.place !== 'village')));
  return (
    <>
      {pts.map((f) => {
        const [lng, lat] = f.geometry.coordinates as [number, number];
        const health = f.properties.layer === 'health';
        return (
          <Circle key={`${f.properties.layer}-${f.id}`} center={[lat, lng]} radius={health ? 120 : 200}
            pathOptions={{ color: health ? C.critical : C.fgMuted, weight: 1, fillColor: health ? C.critical : C.fgMuted, fillOpacity: health ? 0.55 : 0.25 }}>
            <Tooltip className="aegis-tooltip">{f.properties.name ?? (health ? 'Health facility' : 'Place')} · {health ? (f.properties.amenity ?? f.properties.healthcare ?? 'health') : f.properties.place} · OSM {f.id}</Tooltip>
          </Circle>
        );
      })}
    </>
  );
}

/** Field report position: device GPS (verified inside the district) vs locality-only (approximate). */
export function FieldReportMarker({ position, quality, label }: { position: LatLng; quality: 'device_gps' | 'device_gps_outside' | 'locality'; label: string }) {
  const color = quality === 'device_gps' ? C.success : quality === 'device_gps_outside' ? C.warning : C.fgSubtle;
  return (
    <Circle center={position} radius={quality === 'locality' ? 900 : 160} pathOptions={{ color, weight: quality === 'locality' ? 1 : 2, dashArray: quality === 'locality' ? '3 4' : undefined, fillColor: color, fillOpacity: quality === 'locality' ? 0.06 : 0.45 }}>
      <Tooltip className="aegis-tooltip">{label}</Tooltip>
    </Circle>
  );
}

/** A real road route (OSRM over OSM). Alternatives are drawn thinner and dashed. */
export function RoadRouteLine({ points, primary, label }: { points: LatLng[]; primary: boolean; label: string }) {
  return (
    <Polyline positions={points} pathOptions={{ color: primary ? C.brand : C.info, weight: primary ? 4 : 2.5, opacity: primary ? 0.9 : 0.7, dashArray: primary ? undefined : '6 6' }}>
      <Tooltip sticky className="aegis-tooltip">{label}</Tooltip>
    </Polyline>
  );
}
