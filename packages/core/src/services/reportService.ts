import type { Allocation, AuditLog, CentralStock, CommunityAssessment, Delivery, EmergencyAlert, FieldReport, FleetTelemetry, Recommendation, RecommendationDecision, ResourceCategory, ResourceKey } from '../types/index';
import type { Environment } from './environmentService';
import { VEHICLES } from '../data/depots';
import { REPORT_CATEGORY_LABELS } from '../data/reports';
import { inRange } from '../utils/dates';
import { computeAnalytics } from './analyticsService';

export type ReportType = 'population' | 'inventory' | 'prediction' | 'allocation' | 'delivery' | 'verification' | 'impact' | 'environment' | 'fleet' | 'alerts' | 'governance';

export interface ReportContext {
  assessments: CommunityAssessment[];
  allocations: Allocation[];
  deliveries: Delivery[];
  reports: FieldReport[];
  centralStock: CentralStock[];
  recommendations: Recommendation[];
  categories: ResourceCategory[];
  env: Environment;
  telemetry: FleetTelemetry[];
  alerts: EmergencyAlert[];
  decisions: RecommendationDecision[];
  audit: AuditLog[];
}
export interface ReportFilters { communityId: string | 'all'; resource: ResourceKey | 'all'; from: string | null; to: string | null }
export interface BuiltReport { columns: { key: string; label: string; numeric?: boolean }[]; rows: Record<string, string | number>[]; summary: { label: string; value: string }[]; dated: boolean }

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Every report is built from the CURRENT frontend state — exports contain the actual records. */
export function buildReport(type: ReportType, ctx: ReportContext, f: ReportFilters): BuiltReport {
  const cName = new Map(ctx.assessments.map((a) => [a.community.id, a.community.name]));
  const cat = new Map(ctx.categories.map((c) => [c.key, c]));
  const okC = (id: string) => f.communityId === 'all' || id === f.communityId;
  const okR = (k: ResourceKey | null) => f.resource === 'all' || k === f.resource;
  const assessments = ctx.assessments.filter((a) => okC(a.community.id));

  switch (type) {
    case 'population': {
      const rows = assessments.map((a) => {
        const c = a.community;
        return {
          community_id: c.id, community: c.name, region: c.region, population: c.population, households: c.households,
          children: c.ageGroups.children, adults: c.ageGroups.adults, elderly: c.ageGroups.elderly,
          pregnant: c.needGroups.pregnant, chronic_needs: c.needGroups.chronic, regular_medication: c.needGroups.medication,
          disability: c.needGroups.disability, special_diet: c.needGroups.specialDiet, vulnerability_index: a.vulnerability,
          accessibility: c.accessibility, lat: c.coordinates[0], lng: c.coordinates[1],
        };
      });
      const pop = rows.reduce((s, r) => s + r.population, 0);
      return {
        dated: false,
        columns: [
          { key: 'community', label: 'Community' }, { key: 'region', label: 'Region' }, { key: 'population', label: 'Population', numeric: true },
          { key: 'households', label: 'Households', numeric: true }, { key: 'children', label: 'Children', numeric: true }, { key: 'adults', label: 'Adults', numeric: true },
          { key: 'elderly', label: 'Elderly', numeric: true }, { key: 'regular_medication', label: 'On medication', numeric: true }, { key: 'vulnerability_index', label: 'Vulnerability', numeric: true },
        ],
        rows,
        summary: [
          { label: 'Communities', value: String(rows.length) },
          { label: 'Total population', value: pop.toLocaleString() },
          { label: 'Avg. vulnerability', value: String(Math.round(rows.reduce((s, r) => s + r.vulnerability_index * r.population, 0) / (pop || 1))) },
        ],
      };
    }
    case 'inventory': {
      const rows = assessments.flatMap((a) =>
        Object.values(a.forecasts).filter((x) => okR(x.resource)).map((x) => ({
          community: a.community.name, resource: cat.get(x.resource)!.name, unit: cat.get(x.resource)!.unit,
          stock: Math.round(x.stock), incoming: Math.round(x.incoming), daily_demand: Math.round(x.dailyDemand), days_cover: r1(x.dailyDemand ? x.stock / x.dailyDemand : 0),
        })),
      );
      const depot = ctx.centralStock.filter((s) => okR(s.key)).map((s) => ({ community: 'DEPOT (central)', resource: cat.get(s.key)!.name, unit: cat.get(s.key)!.unit, stock: s.available, incoming: s.incoming, daily_demand: 0, days_cover: 0 }));
      return {
        dated: false,
        columns: [{ key: 'community', label: 'Location' }, { key: 'resource', label: 'Resource' }, { key: 'unit', label: 'Unit' }, { key: 'stock', label: 'Stock', numeric: true }, { key: 'incoming', label: 'Incoming', numeric: true }, { key: 'daily_demand', label: 'Daily demand', numeric: true }, { key: 'days_cover', label: 'Days cover', numeric: true }],
        rows: [...depot, ...rows],
        summary: [{ label: 'Inventory lines', value: String(rows.length) }, { label: 'Depot categories', value: String(depot.length) }, { label: 'Lines under 7 days', value: String(rows.filter((r) => r.days_cover < 7).length) }],
      };
    }
    case 'prediction': {
      const rows = assessments.flatMap((a) =>
        Object.values(a.forecasts).filter((x) => okR(x.resource)).map((x) => ({
          community: a.community.name, resource: cat.get(x.resource)!.name, days_remaining: r1(Number.isFinite(x.daysRemaining) ? x.daysRemaining : 999),
          shortage_date: x.shortageDate ? x.shortageDate.slice(0, 10) : '', lead_time_days: a.effectiveLeadTime, risk_score: x.riskScore, risk_level: x.risk,
          top_factor: [...x.factors].sort((p, q) => q.contribution - p.contribution)[0].label,
        })),
      ).sort((p, q) => q.risk_score - p.risk_score);
      return {
        dated: false,
        columns: [{ key: 'community', label: 'Community' }, { key: 'resource', label: 'Resource' }, { key: 'days_remaining', label: 'Days left', numeric: true }, { key: 'shortage_date', label: 'Stock-out date' }, { key: 'risk_score', label: 'Risk', numeric: true }, { key: 'risk_level', label: 'Level' }, { key: 'top_factor', label: 'Top factor' }],
        rows,
        summary: [{ label: 'Critical', value: String(rows.filter((r) => r.risk_level === 'critical').length) }, { label: 'Warning', value: String(rows.filter((r) => r.risk_level === 'warning').length) }, { label: 'Model', value: 'Rule-based (transparent)' }],
      };
    }
    case 'allocation': {
      const rows = ctx.allocations.filter((x) => okC(x.communityId) && okR(x.resource) && inRange(x.createdAt, f.from, f.to)).map((x) => ({
        allocation_id: x.id, created: x.createdAt.slice(0, 16).replace('T', ' '), community: cName.get(x.communityId) ?? x.communityId, resource: cat.get(x.resource)!.name,
        quantity: x.quantity, unit: cat.get(x.resource)!.unit, priority: x.priority, score: x.score, risk_at_allocation: x.riskAtAllocation, status: x.status, delivery_id: x.deliveryId, created_by: x.createdBy,
      }));
      return {
        dated: true,
        columns: [{ key: 'allocation_id', label: 'ID' }, { key: 'created', label: 'Created' }, { key: 'community', label: 'Community' }, { key: 'resource', label: 'Resource' }, { key: 'quantity', label: 'Qty', numeric: true }, { key: 'priority', label: 'Priority' }, { key: 'status', label: 'Status' }],
        rows,
        summary: [{ label: 'Allocations', value: String(rows.length) }, { label: 'Delivered', value: String(rows.filter((r) => r.status === 'delivered').length) }, { label: 'Critical priority', value: String(rows.filter((r) => r.priority === 'critical').length) }],
      };
    }
    case 'delivery': {
      const rows = ctx.deliveries.filter((x) => okC(x.communityId) && okR(x.resource) && inRange(x.createdAt, f.from, f.to)).map((x) => ({
        delivery_id: x.id, created: x.createdAt.slice(0, 16).replace('T', ' '), community: cName.get(x.communityId) ?? x.communityId, resource: cat.get(x.resource)!.name,
        quantity: x.quantity, unit: cat.get(x.resource)!.unit, vehicle: x.vehicleId ?? 'unassigned', status: x.status, progress_pct: Math.round(x.progress * 100),
        completed: x.completedAt ? x.completedAt.slice(0, 16).replace('T', ' ') : '', was_delayed: x.history.some((h) => h.status === 'delayed') ? 'yes' : 'no',
      }));
      return {
        dated: true,
        columns: [{ key: 'delivery_id', label: 'ID' }, { key: 'created', label: 'Created' }, { key: 'community', label: 'Destination' }, { key: 'resource', label: 'Resource' }, { key: 'quantity', label: 'Qty', numeric: true }, { key: 'vehicle', label: 'Vehicle' }, { key: 'status', label: 'Status' }],
        rows,
        summary: [{ label: 'Deliveries', value: String(rows.length) }, { label: 'Completed', value: String(rows.filter((r) => r.status === 'completed').length) }, { label: 'Delayed at some point', value: String(rows.filter((r) => r.was_delayed === 'yes').length) }],
      };
    }
    case 'verification': {
      const rows = ctx.reports.filter((x) => okC(x.communityId) && (f.resource === 'all' || x.resource === f.resource) && inRange(x.submittedAt, f.from, f.to)).map((x) => ({
        report_id: x.id, submitted: x.submittedAt.slice(0, 16).replace('T', ' '), community: cName.get(x.communityId) ?? x.communityId, category: REPORT_CATEGORY_LABELS[x.category],
        title: x.title, resource: x.resource ? cat.get(x.resource)!.name : '', source: x.source, confidence: x.confidence, priority: x.priority, status: x.status, evidence_items: x.evidence.length,
        last_action: x.history[x.history.length - 1].note,
      }));
      return {
        dated: true,
        columns: [{ key: 'report_id', label: 'ID' }, { key: 'submitted', label: 'Submitted' }, { key: 'community', label: 'Location' }, { key: 'category', label: 'Category' }, { key: 'confidence', label: 'Conf.', numeric: true }, { key: 'status', label: 'Status' }],
        rows,
        summary: [{ label: 'Reports', value: String(rows.length) }, { label: 'Verified', value: String(rows.filter((r) => r.status === 'verified').length) }, { label: 'Awaiting action', value: String(rows.filter((r) => r.status === 'pending' || r.status === 'needs_evidence').length) }],
      };
    }
    case 'environment': {
      const rows = ctx.env.roads.filter((r) => okC(r.communityId)).map((r) => {
        const w = ctx.env.weather.get(r.communityId)!;
        const g = r.gaugeId ? ctx.env.hydroById.get(r.gaugeId) : undefined;
        return {
          route_id: r.id, community: cName.get(r.communityId) ?? r.communityId, route: r.name, kind: r.kind, status: r.status, outlook_3d: r.forecastStatus,
          condition: r.condition, bridge: r.bridge ? `${r.bridge.name} (${r.bridgeStatus})` : '', river_level_m: g?.levelM ?? '', river_risk: g?.risk ?? '',
          rainfall_mm: w.rainfallMm, wind_kph: w.windKph, disruption_pct: Math.round(w.disruption * 100), reason: r.reasons[0], source: r.source,
        };
      });
      return {
        dated: false,
        columns: [
          { key: 'community', label: 'Community' }, { key: 'route', label: 'Route' }, { key: 'kind', label: 'Kind' }, { key: 'status', label: 'Status' }, { key: 'outlook_3d', label: '3-day outlook' },
          { key: 'condition', label: 'Condition', numeric: true }, { key: 'river_level_m', label: 'River m', numeric: true }, { key: 'disruption_pct', label: 'Disruption %', numeric: true }, { key: 'source', label: 'Source' },
        ],
        rows,
        summary: [
          { label: 'Routes', value: String(rows.length) },
          { label: 'Closed', value: String(rows.filter((r) => r.status === 'closed').length) },
          { label: 'Rivers at risk', value: String(ctx.env.hydro.filter((h) => h.risk !== 'stable').length) },
        ],
      };
    }
    case 'fleet': {
      const rows = ctx.telemetry.map((t) => {
        const v = VEHICLES.find((x) => x.id === t.vehicleId)!;
        const d = ctx.deliveries.find((x) => x.id === t.deliveryId);
        return { vehicle: v.callsign, type: v.type, capacity_kg: v.capacityKg, status: t.status, delivery: d?.id ?? '', destination: d ? cName.get(d.communityId) ?? '' : '', eta_hours: t.etaHours ?? (t.deliveryId ? 'blocked' : ''), fuel_pct: t.fuelPct, lat: r1(t.position[0] * 100) / 100, lng: r1(t.position[1] * 100) / 100, last_ping: t.lastPingAt, source: t.source };
      });
      return {
        dated: false,
        columns: [{ key: 'vehicle', label: 'Vehicle' }, { key: 'type', label: 'Type' }, { key: 'status', label: 'Status' }, { key: 'destination', label: 'Destination' }, { key: 'eta_hours', label: 'ETA h', numeric: true }, { key: 'fuel_pct', label: 'Fuel %', numeric: true }, { key: 'source', label: 'Source' }],
        rows,
        summary: [{ label: 'Vehicles', value: String(rows.length) }, { label: 'Available', value: String(rows.filter((r) => r.status === 'available').length) }, { label: 'Delayed', value: String(rows.filter((r) => r.status === 'delayed').length) }],
      };
    }
    case 'alerts': {
      const rows = ctx.alerts.filter((a) => f.communityId === 'all' || a.communityIds.includes(f.communityId)).map((a) => ({ id: a.id, severity: a.severity, kind: a.kind, status: a.status, title: a.title, communities: a.communityIds.map((id) => cName.get(id) ?? id).join('; '), recommended_action: a.recommendedAction, first_seen: a.at, source: a.source }));
      return {
        dated: false,
        columns: [{ key: 'severity', label: 'Severity' }, { key: 'kind', label: 'Type' }, { key: 'title', label: 'Alert' }, { key: 'communities', label: 'Locations' }, { key: 'status', label: 'Status' }, { key: 'recommended_action', label: 'Recommended action' }],
        rows,
        summary: [{ label: 'Alerts', value: String(rows.length) }, { label: 'Critical', value: String(rows.filter((r) => r.severity === 'critical').length) }, { label: 'Open', value: String(rows.filter((r) => r.status !== 'resolved').length) }],
      };
    }
    case 'governance': {
      const rows = ctx.audit.filter((l) => inRange(l.at, f.from, f.to)).map((l) => ({ at: l.at, actor: l.actor, action: l.action, entity_type: l.entityType, entity_id: l.entityId, summary: l.summary, mode: l.mode }));
      return {
        dated: true,
        columns: [{ key: 'at', label: 'Timestamp' }, { key: 'actor', label: 'Actor' }, { key: 'action', label: 'Action' }, { key: 'entity_id', label: 'Entity' }, { key: 'summary', label: 'Summary' }, { key: 'mode', label: 'Mode' }],
        rows,
        summary: [
          { label: 'Audit entries', value: String(rows.length) },
          { label: 'Approvals / rejections', value: `${ctx.decisions.filter((d) => d.decision === 'approved').length} / ${ctx.decisions.filter((d) => d.decision === 'rejected').length}` },
          { label: 'Offline actions', value: String(rows.filter((r) => r.mode === 'offline').length) },
        ],
      };
    }
    case 'impact': {
      const an = computeAnalytics(ctx.assessments, ctx.allocations, ctx.deliveries, ctx.categories, { from: f.from, to: f.to, communityId: f.communityId, resource: f.resource, status: 'all' });
      const rows = an.byLocation.map((l) => ({ community: l.name, population: l.population, vulnerability: l.vulnerability, deliveries_completed: l.deliveries, supply_days: l.supplyDays, supply_days_per_1k: l.perThousand }));
      return {
        dated: true,
        columns: [{ key: 'community', label: 'Community' }, { key: 'population', label: 'Population', numeric: true }, { key: 'vulnerability', label: 'Vulnerability', numeric: true }, { key: 'deliveries_completed', label: 'Deliveries', numeric: true }, { key: 'supply_days', label: 'Supply-days', numeric: true }, { key: 'supply_days_per_1k', label: 'Per 1k', numeric: true }],
        rows,
        summary: [
          { label: 'Population reached', value: an.kpis.populationReached.toLocaleString() },
          { label: 'Shortages mitigated', value: String(an.kpis.mitigated) },
          { label: 'Allocation efficiency', value: `${Math.round(an.kpis.efficiency * 100)}%` },
        ],
      };
    }
  }
}

export function summaryMarkdown(title: string, built: BuiltReport, f: ReportFilters, scope: string) {
  const lines = [
    `# AEGIS — ${title}`,
    '',
    `Generated: ${new Date().toLocaleString()}`,
    `Scope: ${scope}`,
    f.from || f.to ? `Date range: ${f.from ?? 'start'} → ${f.to ?? 'today'}` : 'Date range: all time',
    '',
    '## Summary',
    ...built.summary.map((s) => `- **${s.label}:** ${s.value}`),
    `- **Records:** ${built.rows.length}`,
    '',
    '_Demo data: fictional communities and simulated records from the AEGIS frontend prototype._',
  ];
  return lines.join('\n');
}
