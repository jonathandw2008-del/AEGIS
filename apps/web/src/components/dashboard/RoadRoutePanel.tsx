import { useState } from 'react';
import { AlertTriangle, Navigation, ShieldAlert } from 'lucide-react';
import { Badge, Card, CardHeader, RoadBadge, SourceTag, type Tone } from '@/components/common';
import { BaseMap, CommunityMarker, DepotMarker, RoadRouteLine } from '@/components/maps/mapKit';
import { useRoadRoute, type RouteHazard } from '@/services/externalData';
import { useModel } from '@/hooks/useModel';
import { DEPOTS } from '@/data/depots';
import { fmtHours, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';

const SEV_TONE: Record<RouteHazard['severity'], Tone> = { critical: 'critical', warning: 'warning', info: 'info' };
const ASSESSMENT = {
  blocking_hazards_reported: { tone: 'critical' as Tone, label: 'Blocking hazards reported — do not dispatch without field confirmation' },
  hazards_reported: { tone: 'warning' as Tone, label: 'Hazards reported — confirm access before dispatch' },
  no_reported_hazards: { tone: 'neutral' as Tone, label: 'No hazards reported — this is not a safety confirmation' },
};

/**
 * Real road routing (OSRM over OpenStreetMap, computed by the AEGIS server) for one destination, combined with every
 * known hazard: operator closures, field reports, CWC/IMD warnings (server) and the model's road states (labelled).
 */
export function RoadRoutePanel({ communityId }: { communityId: string }) {
  const { byId, env } = useModel();
  const a = byId.get(communityId);
  const plan = useRoadRoute(communityId);
  const [pick, setPick] = useState(0);
  if (!a) return null;
  const depot = DEPOTS.find((d) => d.id === a.community.depotId)!;
  const modelRoads = (env.roadsByCommunity.get(communityId) ?? []).filter((r) => r.mode === 'road' && r.status !== 'open');
  const p = plan.data;
  const route = p?.routes[Math.min(pick, (p?.routes.length ?? 1) - 1)];
  const worst = p ? (modelRoads.some((r) => r.status === 'closed') && p.assessment === 'no_reported_hazards' ? 'hazards_reported' : p.assessment) : null;

  return (
    <Card data-testid="road-route-panel">
      <CardHeader title={`Road route · ${depot.name} → ${a.community.name}`} subtitle="OSRM over OpenStreetMap roads, computed by the AEGIS server. Free-flow car times; floods, closures and bridge condition are not known to the router."
        icon={<Navigation className="size-4" />} actions={p ? <SourceTag source="LIVE" /> : <SourceTag source={plan.unavailable ? "SIMULATED" : "UNAVAILABLE"} />} />
      {plan.unavailable ? (
        <p className="px-5 py-4 text-xs text-fg-muted" data-testid="road-route-unavailable">Browser demo mode: real road routing needs the AEGIS server (OSRM is called only by the backend). The scored route options above use schematic, simulated routes.</p>
      ) : plan.error ? (
        <p className="px-5 py-4 text-xs text-critical" data-testid="road-route-error">Road routing unavailable: {plan.error}. Use the scored planning routes above and confirm access locally.</p>
      ) : !p ? (
        <p className="px-5 py-4 text-xs text-fg-subtle">Requesting route…</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-[1fr_320px]">
          <div className="h-[300px] overflow-hidden rounded-md border border-line">
            <BaseMap fit={route?.geometry} className="h-full">
              {p.routes.map((r) => r.index !== route?.index && <RoadRouteLine key={r.index} points={r.geometry} primary={false} label={`Alternative ${r.index + 1}: ${r.distanceKm} km · ${fmtHours(r.durationMin / 60)}`} />)}
              {route && <RoadRouteLine points={route.geometry} primary label={`Route ${route.index + 1}: ${route.distanceKm} km · ${fmtHours(route.durationMin / 60)}`} />}
              <DepotMarker d={depot} />
              <CommunityMarker c={a.community} risk={a.risk} selected onSelect={() => undefined} />
            </BaseMap>
          </div>
          <div className="space-y-3 text-xs">
            <div className={cn('flex items-start gap-2 rounded-md border px-3 py-2', worst === 'blocking_hazards_reported' ? 'border-critical/30 bg-critical/5 text-critical' : worst === 'hazards_reported' ? 'border-warning/30 bg-warning/5 text-warning' : 'border-line bg-surface text-fg-muted')} data-testid="road-route-assessment">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" /><span className="font-semibold">{worst ? ASSESSMENT[worst].label : ''}</span>
            </div>
            <ul className="space-y-1.5" data-testid="road-route-options">
              {p.routes.map((r) => (
                <li key={r.index}>
                  <button type="button" onClick={() => setPick(r.index)} className={cn('w-full rounded-md border px-3 py-2 text-left', r.index === route?.index ? 'border-brand/50 bg-brand/5' : 'border-line hover:border-line-strong')}>
                    <p className="flex items-center justify-between font-semibold text-fg"><span>{r.index === 0 ? 'Fastest route' : `Alternative ${r.index}`}</span><span className="mono">{r.distanceKm} km · {fmtHours(r.durationMin / 60)}</span></p>
                    <p className="mt-0.5 text-[11px] text-fg-subtle">{r.summary || 'unnamed roads'} · {r.bridges.length} OSM bridge{r.bridges.length === 1 ? '' : 's'} (condition not verified)</p>
                  </button>
                </li>
              ))}
            </ul>
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Reported hazards</p>
              <ul className="space-y-1.5" data-testid="road-route-hazards">
                {p.hazards.map((h, i) => (
                  <li key={`s${i}`} className="flex items-start gap-2"><Badge tone={SEV_TONE[h.severity]}>{h.severity}</Badge><span><span className="font-semibold text-fg">{h.label}</span><br /><span className="text-fg-subtle">{h.source}{h.verified ? '' : ' · unverified'} · {h.detail}{h.at ? ` · ${timeAgo(h.at)}` : ''}</span></span></li>
                ))}
                {modelRoads.map((r) => (
                  <li key={r.id} className="flex items-start gap-2"><RoadBadge status={r.status} /><span><span className="font-semibold text-fg">{r.name}</span> <SourceTag source={r.source} /><br /><span className="text-fg-subtle">AEGIS planning road (schematic) · {r.reasons[0]}</span></span></li>
                ))}
                {!p.hazards.length && !modelRoads.length && <li className="flex items-center gap-1.5 text-fg-muted"><AlertTriangle className="size-3.5" />None reported. Absence of reports does not mean the road is passable.</li>}
              </ul>
            </div>
            <p className="text-[10px] leading-snug text-fg-subtle">{p.disclaimer} Routed by {p.provider} · {timeAgo(p.computedAt)}.</p>
          </div>
        </div>
      )}
    </Card>
  );
}
