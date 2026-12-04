import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Clock, Home, MapPin, PackageCheck, Route as RouteIcon, Users } from 'lucide-react';
import type { CommunityAssessment } from '@/types';
import { RiskBadge, Badge, Meter, riskTone, DeliveryBadge, SourceTag, RoadBadge } from '@/components/common';
import { useAuth } from '@/hooks/useAuth';
import { useModel } from '@/hooks/useModel';
import { timeAgo } from '@/utils/format';
import { useAppStore } from '@/store/useAppStore';
import { useCategory } from '@/hooks/useModel';
import { DEPOTS } from '@/data/depots';
import { fmt, fmtCoord, fmtDate, fmtDays, fmtHours } from '@/utils/format';
import { cn } from '@/utils/cn';
import { DemographicBar } from './DemographicBar';
import { EditInventoryButton, InventoryHistoryList } from '@/components/inventory/InventoryEditor';
import { DEMO_MODE } from '@/services/provenance';

const accessTone = { good: 'success', moderate: 'info', poor: 'warning', severe: 'critical' } as const;

export function CommunityDetail({ a }: { a: CommunityAssessment }) {
  const { canOpen, scope, can } = useAuth();
  const editable = can('inventory.edit', { communityId: a.community.id });
  const c = a.community;
  const cat = useCategory();
  const deliveries = useAppStore((s) => s.deliveries).filter((d) => d.communityId === c.id && d.status !== 'completed');
  const reports = useAppStore((s) => s.reports).filter((r) => r.communityId === c.id);
  const depot = DEPOTS.find((d) => d.id === c.depotId);
  const forecasts = Object.values(a.forecasts).sort((x, y) => y.riskScore - x.riskScore);
  const shortages = forecasts.filter((f) => f.risk !== 'stable');
  const { env, offline } = useModel();
  const w = env.weather.get(c.id);
  const roads = env.roadsByCommunity.get(c.id) ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <RiskBadge risk={a.risk} />
        <Badge tone={accessTone[c.accessibility]}>{c.accessibility} access</Badge>
        <Badge tone={c.comms.status === 'online' ? 'success' : c.comms.status === 'offline' ? 'critical' : 'warning'} dot>comms {c.comms.status}</Badge>
        <span className="mono text-[11px] text-fg-subtle">{fmtCoord(c.coordinates)}</span>
      </div>
      {c.comms.status !== 'online' && <p className="rounded-md border border-warning/25 bg-warning/[0.06] px-3 py-2 text-[11px] text-warning">Last contact {timeAgo(c.comms.lastContactAt)} — local inventory figures may be stale.</p>}

      <div className="grid grid-cols-3 gap-2">
        <Stat icon={<Users className="size-3.5" />} label="Population" value={fmt(c.population)} />
        <Stat icon={<Home className="size-3.5" />} label="Households" value={fmt(c.households)} />
        <Stat icon={<Activity className="size-3.5" />} label="Risk score" value={`${a.riskScore}`} tone={riskTone[a.risk]} />
      </div>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="eyebrow">Population composition</h4>
          <span className="text-[11px] text-fg-subtle">Vulnerability <span className="font-semibold text-fg">{a.vulnerability}</span>/100</span>
        </div>
        <DemographicBar community={c} />
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
          {[
            ['Pregnant', c.needGroups.pregnant], ['Chronic needs', c.needGroups.chronic], ['Regular medication', c.needGroups.medication],
            ['Disability', c.needGroups.disability], ['Special diet', c.needGroups.specialDiet],
          ].map(([l, v]) => (
            <div key={l as string} className="flex justify-between"><span className="text-fg-subtle">{l}</span><span className="mono text-fg-muted">{fmt(v as number)}</span></div>
          ))}
        </div>
      </section>

      <section className="rounded-md border border-line bg-surface p-3">
        <h4 className="eyebrow mb-2">Accessibility & travel <span className="normal-case tracking-normal text-fg-subtle">({DEMO_MODE ? 'simulated' : 'modelled'})</span></h4>
        <div className="grid grid-cols-2 gap-y-2 text-[12px]">
          <span className="flex items-center gap-1.5 text-fg-subtle"><MapPin className="size-3" />Serving depot</span><span className="text-right text-fg-muted">{depot?.name}</span>
          <span className="flex items-center gap-1.5 text-fg-subtle"><RouteIcon className="size-3" />Road distance</span><span className="mono text-right text-fg-muted">{c.distanceKm} km</span>
          <span className="flex items-center gap-1.5 text-fg-subtle"><Clock className="size-3" />Travel time</span><span className="mono text-right text-fg-muted">{fmtHours(c.travelHours)}</span>
          <span className="flex items-center gap-1.5 text-fg-subtle"><PackageCheck className="size-3" />Effective lead time</span><span className={cn('mono text-right', a.effectiveLeadTime > c.leadTimeDays ? 'text-warning' : 'text-fg-muted')}>{a.effectiveLeadTime} d <span className="text-fg-subtle">(base {c.leadTimeDays})</span></span>
          <span className="flex items-center gap-1.5 text-fg-subtle"><RouteIcon className="size-3" />Best route</span><span className="truncate text-right text-fg-muted">{a.bestRoute ? `${a.bestRoute.road.name} · ${fmtHours(a.bestRoute.hours)}` : <span className="text-critical">Isolated</span>}</span>
        </div>
        <ul className="mt-2 space-y-1">
          {roads.map((r) => <li key={r.id} className="flex items-center justify-between gap-2 text-[11px]"><span className="truncate text-fg-subtle">{r.name}</span><RoadBadge status={r.status} /></li>)}
        </ul>
        <p className="mt-2 text-[11px] text-fg-subtle">{c.terrain}. {c.notes}</p>
      </section>

      {w && (
        <section className="rounded-md border border-line bg-surface p-3">
          <div className="mb-2 flex items-center justify-between"><h4 className="eyebrow">Weather & environment</h4><SourceTag source={offline ? 'CACHED' : w.source} /></div>
          {w.source === 'UNAVAILABLE' ? <p className="text-[11px] text-fg-muted" data-testid="weather-unavailable">Data unavailable — no weather feed has succeeded for this locality.</p> :
          <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
            <div><p className="mono font-bold text-fg">{w.rainfallMm}</p><p className="text-fg-subtle">mm</p></div>
            <div><p className="mono font-bold text-fg">{w.tempC}°</p><p className="text-fg-subtle">temp</p></div>
            <div><p className="mono font-bold text-fg">{w.windKph}</p><p className="text-fg-subtle">km/h</p></div>
            <div><p className={cn('mono font-bold', w.disruption >= 0.6 ? 'text-critical' : w.disruption >= 0.3 ? 'text-warning' : 'text-fg')}>{Math.round(w.disruption * 100)}%</p><p className="text-fg-subtle">disruption</p></div>
          </div>}
          {a.environment.reasons.length > 0 && <ul className="mt-2 space-y-0.5 text-[11px] text-fg-muted">{a.environment.reasons.slice(0, 3).map((r) => <li key={r}>• {r}</li>)}</ul>}
          {a.demandModifiers.length > 0 && <p className="mt-1 text-[11px] text-warning">{a.demandModifiers.map((m) => `${cat(m.resource).shortName} demand ×${m.factor}`).join(' · ')}</p>}
        </section>
      )}

      <section>
        <h4 className="eyebrow mb-2">Inventory & consumption</h4>
        <div className="overflow-hidden rounded-md border border-line">
          <table className="w-full text-[12px]">
            <thead className="bg-surface text-[10px] uppercase tracking-wider text-fg-subtle">
              <tr><th className="px-3 py-2 text-left">Resource</th><th className="px-2 py-2 text-right">Stock</th><th className="px-2 py-2 text-right">Daily</th><th className="px-3 py-2 text-right">Cover</th>{editable && <th className="px-2 py-2"><span className="sr-only">Edit</span></th>}</tr>
            </thead>
            <tbody>
              {forecasts.map((f) => (
                <tr key={f.resource} className="border-t border-line/60">
                  <td className="px-3 py-1.5 text-fg-muted">
                    <span className="flex items-center gap-2"><span className={cn('size-1.5 rounded-full', f.risk === 'critical' ? 'bg-critical' : f.risk === 'warning' ? 'bg-warning' : 'bg-success')} />{cat(f.resource).shortName}</span>
                  </td>
                  <td className="mono px-2 py-1.5 text-right text-fg-muted">{fmt(f.stock)}<span className="text-fg-subtle"> {cat(f.resource).unit}</span>{f.incoming > 0 && <span className="block text-[10px] text-brand">+{fmt(f.incoming)} incoming</span>}</td>
                  <td className="mono px-2 py-1.5 text-right text-fg-subtle">{fmt(f.dailyDemand)}</td>
                  <td className={cn('mono px-3 py-1.5 text-right font-semibold', f.risk === 'critical' ? 'text-critical' : f.risk === 'warning' ? 'text-warning' : 'text-fg-muted')}>{fmtDays(f.stock / f.dailyDemand)}</td>
                  {editable && <td className="px-2 py-1.5 text-right text-[11px]"><EditInventoryButton target={{ location: 'community', communityId: c.id, resource: f.resource }} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {scope.inScope(c.id) && (
        <section>
          <InventoryHistoryList filter={(e) => e.communityId === c.id && e.location === 'community'} limit={4} compact />
          {!editable && <p className="mt-1.5 text-[10px] text-fg-subtle">Official stock is changed by administrators. Report counts, damage or receipts from Field Reporting.</p>}
        </section>
      )}

      <section>
        <h4 className="eyebrow mb-2">Predicted shortages</h4>
        {shortages.length === 0 ? (
          <p className="text-xs text-fg-subtle">No resources at warning or critical level.</p>
        ) : (
          <ul className="space-y-2">
            {shortages.slice(0, 4).map((f) => (
              <li key={f.resource} className="rounded-md border border-line bg-surface px-3 py-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-fg">{cat(f.resource).name}</span>
                  <span className="mono text-fg-subtle">score {f.riskScore}</span>
                </div>
                <Meter className="mt-1.5" value={f.riskScore} max={100} tone={riskTone[f.risk]} />
                <p className="mt-1 text-[11px] text-fg-subtle">Stock-out on hand: {fmtDate(f.shortageDate)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h4 className="eyebrow mb-2">Pending allocations & deliveries</h4>
        {deliveries.length === 0 ? (
          <p className="text-xs text-fg-subtle">No active deliveries to this community.</p>
        ) : (
          <ul className="space-y-1.5">
            {deliveries.map((d) => (
              <li key={d.id}>
                <Link to={`/dashboard/routes?d=${d.id}`} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-[12px] hover:border-brand/30">
                  <span className="mono text-fg-muted">{d.id}</span>
                  <span className="truncate text-fg-subtle">{fmt(d.quantity)} {cat(d.resource).unit} {cat(d.resource).shortName}</span>
                  <DeliveryBadge status={d.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {reports.length > 0 && (
          <p className="mt-2 text-[11px] text-fg-subtle">
            Field reports: {reports.filter((r) => r.status === 'verified').length} verified · {reports.filter((r) => r.status === 'pending' || r.status === 'needs_evidence').length} awaiting review ·{' '}
            {canOpen('verification') && scope.inScope(c.id) ? <Link to={`/dashboard/verification?c=${c.id}`} className="text-brand hover:text-brand-bright">open</Link> : null}
          </p>
        )}
      </section>
    </div>
  );
}

function Stat({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-fg-subtle">{icon}{label}</div>
      <div className={cn('mono mt-1 text-base font-bold text-fg', tone === 'critical' && 'text-critical', tone === 'warning' && 'text-warning', tone === 'success' && 'text-success')}>{value}</div>
    </div>
  );
}

export function CommunityDetailActions({ id }: { id: string }) {
  const { can, canOpen, scope } = useAuth();
  return (
    <>
      {canOpen('allocation') && scope.inScope(id) && <Link to={`/dashboard/allocation?c=${id}`} className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-md bg-brand px-3 text-xs font-semibold text-canvas hover:bg-brand-bright"><PackageCheck className="size-3.5" />{can('allocation.approve') ? 'Allocate' : 'Request'}</Link>}
      <Link to={`/dashboard/prediction?c=${id}`} className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-md bg-elevated px-3 text-xs font-semibold text-fg ring-1 ring-line-strong hover:text-brand-bright"><Activity className="size-3.5" />Forecast</Link>
      <Link to={`/dashboard/population?c=${id}`} className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-md bg-elevated px-3 text-xs font-semibold text-fg ring-1 ring-line-strong hover:text-brand-bright"><Users className="size-3.5" />Profile</Link>
    </>
  );
}
