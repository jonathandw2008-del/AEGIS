import type {
  AlertSeverity, AlertStateRecord, Community, CommunityAssessment, Delivery, EmergencyAlert, FieldReport, FleetTelemetry, ResourceCategory,
} from '../types/index';
import type { Environment } from './environmentService';

/**
 * RULE-BASED ALERTS derived from the shared model. Each alert has a stable id so acknowledgement/resolution
 * persists; an alert that stops matching its rule disappears automatically (condition cleared).
 */

export interface AlertInputs {
  assessments: CommunityAssessment[];
  env: Environment;
  deliveries: Delivery[];
  reports: FieldReport[];
  communities: Community[];
  telemetry: FleetTelemetry[];
  categories: ResourceCategory[];
  alertStates: Record<string, AlertStateRecord>;
  offline: boolean;
  /** false in server mode: alerts are labelled MODELLED (rule-based model on database/feed inputs), not SIMULATED. */
  simulation?: boolean;
}

export const SEVERITY_RANK: Record<AlertSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function buildAlerts(inp: AlertInputs): EmergencyAlert[] {
  const out: Omit<EmergencyAlert, 'status' | 'at' | 'source'>[] = [];
  const name = (id: string) => inp.communities.find((c) => c.id === id)?.name ?? id;
  const cat = (k: string) => inp.categories.find((c) => c.key === k);

  // Shortages
  inp.assessments.forEach((a) => {
    const crit = Object.values(a.forecasts).filter((f) => f.risk === 'critical').sort((x, y) => y.riskScore - x.riskScore);
    if (crit.length) {
      const f = crit[0];
      const days = Number.isFinite(f.daysRemaining) ? f.daysRemaining.toFixed(1) : '∞';
      out.push({
        id: `shortage:${a.community.id}`, kind: 'shortage', severity: f.daysRemaining < a.effectiveLeadTime ? 'critical' : 'high',
        title: `Projected ${crit.map((x) => cat(x.resource)?.shortName.toLowerCase()).join(', ')} shortage — ${a.community.name}`,
        detail: `${cat(f.resource)?.name}: ${days} d cover vs ${a.effectiveLeadTime} d effective lead time. Risk ${f.riskScore}.`,
        communityIds: [a.community.id], recommendedAction: 'Review and approve the allocation recommendation; dispatch on the recommended route.',
        link: `/dashboard/allocation?c=${a.community.id}`,
      });
    }
  });

  // Floods
  inp.env.hydro.forEach((h) => {
    if (h.risk === 'stable') return;
    const g = inp.env.gauges.find((x) => x.id === h.gaugeId)!;
    if (h.source === 'UNAVAILABLE') {
      // No gauge feed: only verified field reports can raise a flood alert, and no level is invented.
      out.push({
        id: `flood:${g.id}`, kind: 'flood', severity: 'high', title: `Flooding reported on the ${g.river}`,
        detail: `Verified field report of flooding near ${g.name.replace(/ model gauge.*/, '')}. No river-gauge feed is configured, so the level is unknown.`,
        recommendedAction: 'Confirm crossings with field teams and plan alternate or air routes for affected communities.',
        communityIds: g.communityIds, link: '/dashboard/environment?tab=hydro',
      } as never);
      return;
    }
    const now = h.levelM >= g.dangerM;
    out.push({
      id: `flood:${g.id}`, kind: 'flood', severity: now ? 'critical' : h.levelM >= g.warningM ? 'high' : 'medium',
      title: now ? `${g.river} above danger level` : h.levelM >= g.warningM ? `${g.river} above warning level` : `${g.river} forecast to reach danger level`,
      detail: `${g.name}: ${h.levelM} m now (warning ${g.warningM} m, danger ${g.dangerM} m), peak ${h.peakM} m ${h.peakDay ? `on D+${h.peakDay}` : 'now'}.${h.reportedFlooding ? ' Flooding confirmed by verified field report.' : ''}`,
      communityIds: g.communityIds, recommendedAction: now ? 'Reroute deliveries away from affected crossings; pre-position water and hygiene supplies.' : 'Monitor gauge; plan alternate routes before the crossing closes.',
      link: '/dashboard/environment?tab=hydro',
    });
  });

  // Road closures (non-seasonal) and forecast closures on primary routes
  inp.env.roads.forEach((r) => {
    if (r.mode === 'air') return;
    if (r.status === 'closed' && r.baseStatus !== 'closed') {
      out.push({
        id: `road:${r.id}`, kind: 'road_closure', severity: r.kind === 'primary' ? 'high' : 'medium',
        title: `${r.name} closed`, detail: r.reasons.slice(0, 2).join(' · '), communityIds: [r.communityId],
        recommendedAction: 'Use the alternate route or air corridor; update active deliveries in Routes & Deliveries.',
        link: `/dashboard/routes?tab=network&c=${r.communityId}`,
      });
    } else if (r.kind === 'primary' && r.forecastStatus === 'closed' && r.status !== 'closed') {
      out.push({
        id: `road-fc:${r.id}`, kind: 'road_closure', severity: 'medium', title: `${r.name} forecast to close`,
        detail: r.reasons.filter((x) => x !== 'No reported issues').slice(0, 2).join(' · ') || 'Conditions forecast to deteriorate within 3 days.',
        communityIds: [r.communityId], recommendedAction: `Dispatch priority supplies to ${name(r.communityId)} before the closure window.`,
        link: `/dashboard/routes?tab=network&c=${r.communityId}`,
      });
    }
  });

  // Delivery delays / blocked routes
  inp.telemetry.forEach((t) => {
    if (!t.deliveryId || t.status !== 'delayed') return;
    const d = inp.deliveries.find((x) => x.id === t.deliveryId)!;
    const blocked = t.etaHours === null;
    out.push({
      id: `delay:${d.id}`, kind: 'delivery_delay', severity: blocked || d.priority === 'critical' ? 'high' : 'medium',
      title: blocked ? `${d.id} route blocked` : `${d.id} delayed`,
      detail: `${d.quantity.toLocaleString()} ${cat(d.resource)?.shortName.toLowerCase()} to ${name(d.communityId)}${blocked ? ' — current route is closed.' : ` — ETA ${t.etaHours} h.`}`,
      communityIds: [d.communityId], recommendedAction: blocked ? 'Select an alternate route in Routes & Deliveries.' : 'Confirm new ETA with the driver and update the community.',
      link: `/dashboard/routes?d=${d.id}`,
    });
  });

  // Displacement (verified population increases)
  inp.reports.forEach((r) => {
    if (r.status !== 'verified' || !(r.payload?.populationDelta && r.payload.populationDelta > 0)) return;
    out.push({
      id: `displacement:${r.id}`, kind: 'displacement', severity: r.payload.populationDelta >= 100 ? 'high' : 'medium',
      title: `${r.payload.populationDelta} displaced people arrived — ${name(r.communityId)}`,
      detail: `Population updated from verified report ${r.id}; demand recalculated for all resources.`,
      communityIds: [r.communityId], recommendedAction: 'Check shelter, water and food requirements; confirm demographics in Population.',
      link: `/dashboard/population?c=${r.communityId}`,
    });
  });

  // Connectivity
  inp.communities.forEach((c) => {
    if (c.comms.status === 'online') return;
    out.push({
      id: `comms:${c.id}`, kind: 'connectivity', severity: c.comms.status === 'offline' ? 'medium' : 'low',
      title: `${c.name} ${c.comms.status === 'offline' ? 'out of contact' : 'intermittent comms'}`,
      detail: `Last contact ${new Date(c.comms.lastContactAt).toLocaleString()}. Inventory figures may be stale.`,
      communityIds: [c.id], recommendedAction: 'Treat local figures as stale; request a radio or satellite check-in.',
      link: `/dashboard/map?c=${c.id}`,
    });
  });

  // Weather disruption
  const byRegion = new Map<string, { ids: string[]; max: number; reasons: string[] }>();
  inp.communities.forEach((c) => {
    const w = inp.env.weather.get(c.id);
    if (!w || w.disruption < 0.5) return;
    const e = byRegion.get(c.region) ?? { ids: [], max: 0, reasons: [] };
    e.ids.push(c.id);
    if (w.disruption > e.max) { e.max = w.disruption; e.reasons = w.disruptionReasons; }
    byRegion.set(c.region, e);
  });
  byRegion.forEach((e, region) => out.push({
    id: `weather:${region}`, kind: 'weather', severity: e.max >= 0.75 ? 'high' : 'medium',
    title: `Severe weather — ${region}`, detail: `Disruption index ${Math.round(e.max * 100)}%: ${e.reasons.slice(0, 3).join(', ')}.`,
    communityIds: e.ids, recommendedAction: 'Expect slower road travel and grounded air assets; bring dispatches forward.',
    link: '/dashboard/environment',
  }));

  const now = new Date().toISOString();
  return out
    .map((a) => {
      const st = inp.alertStates[a.id];
      return { ...a, status: st?.status ?? 'active', at: st?.firstSeen ?? now, source: inp.offline ? 'PROVISIONAL' : inp.simulation === false ? 'MODELLED' : 'SIMULATED' } as EmergencyAlert;
    })
    .sort((a, b) => (a.status === 'resolved') !== (b.status === 'resolved') ? (a.status === 'resolved' ? 1 : -1) : SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}
