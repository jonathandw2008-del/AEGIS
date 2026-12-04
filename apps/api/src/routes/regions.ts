import type { FastifyInstance } from 'fastify';
import { withContext, type Sql } from '@aegis/db/client';
import { dbContextFor } from '../lib/commands';

/**
 * Operational regions with verified boundaries and statistics computed from the database. Every statistic runs
 * under the caller's row-level-security context: administrators and analysts get all four districts, a field
 * operator gets figures only for their assigned district (other districts are listed without data).
 */
export function registerRegionRoutes(app: FastifyInstance, { sql }: { sql: Sql }) {
  app.get<{ Querystring: { boundaries?: string } }>('/regions', async (req) =>
    withContext(sql, dbContextFor(req.actor!), async (tx) => {
      const withBoundary = req.query.boundaries !== 'false';
      const regions = await tx<{ id: string; name: string; state: string; headquarters: string; hq_lat: number; hq_lng: number; hq_source: string; boundary_source: string | null; boundary: unknown }[]>`
        select id, name, state, headquarters, hq_lat, hq_lng, hq_source, boundary_source, ${withBoundary ? tx`boundary` : tx`null::jsonb as boundary`}
        from regions_geojson where active order by name`;
      const stats = await tx<{ region: string; communities: number; population: number; active_deliveries: number; awaiting_verification: number; open_reports: number; pending_requests: number }[]>`
        select region,
          count(*) filter (where collection = 'communities')::int as communities,
          coalesce(sum((data->>'population')::int) filter (where collection = 'communities'), 0)::int as population,
          count(*) filter (where collection = 'deliveries' and data->>'status' in ('pending', 'assigned', 'in_transit', 'delayed'))::int as active_deliveries,
          count(*) filter (where collection = 'deliveries' and data->>'status' = 'completed' and data->'verification' is null and data->'confirmation' is not null and data->'confirmation' <> 'null'::jsonb)::int as awaiting_verification,
          count(*) filter (where collection = 'reports' and data->>'status' in ('pending', 'needs_evidence'))::int as open_reports,
          count(*) filter (where collection = 'allocationRequests' and data->>'status' = 'pending')::int as pending_requests
        from world_entities where not deleted and region is not null group by region`;
      const [run] = await tx<{ id: string }[]>`select id from model_runs order by id desc limit 1`;
      const risk = run
        ? await tx<{ region: string; critical: number; warning: number }[]>`
            select region, count(*) filter (where risk = 'critical')::int as critical, count(*) filter (where risk = 'warning')::int as warning
            from assessments where run_id = ${run.id} group by region`
        : [];
      const alerts = await tx<{ region: string; active: number }[]>`select region, count(*)::int as active from alerts where cleared_at is null and region is not null group by region`;
      const operators = await tx<{ region: string; operators: number }[]>`
        select z.region, count(*)::int as operators from operator_zones z join operators o on o.id = z.operator_id where o.status = 'active' group by z.region`;
      const by = <T extends { region: string }>(rows: T[], r: string) => rows.find((x) => x.region === r);
      return regions.map((r) => {
        const s = by(stats, r.name);
        return {
          ...r,
          stats: s ? {
            communities: s.communities, population: s.population, activeDeliveries: s.active_deliveries, awaitingVerification: s.awaiting_verification,
            openReports: s.open_reports, pendingRequests: s.pending_requests, critical: by(risk, r.name)?.critical ?? 0, warning: by(risk, r.name)?.warning ?? 0,
            activeAlerts: by(alerts, r.name)?.active ?? 0, operators: by(operators, r.name)?.operators ?? null,
          } : null,
          populationSource: 'simulated',
        };
      });
    }));
}
