import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CloudRain, Droplets, Route as RouteIcon, TrendingUp, Users, AlertTriangle, Telescope } from 'lucide-react';
import { Card, CardHeader, Tabs, SourceTag, RiskBadge, Badge } from '@/components/common';
import { useModel, useCategory } from '@/hooks/useModel';
import { projectedStockAt } from '@/services/predictionService';
import { disruptionOf } from '@/services/environmentService';
import { cn } from '@/utils/cn';
import { fmt } from '@/utils/format';
import type { ResourceForecast } from '@/types';
import { MODEL_SOURCE } from '@/services/provenance';

type H = '3' | '7' | '14';

/** Combined 3/7/14-day outlook: demand, inventory, weather, rivers, roads and in-flight deliveries. */
export function OutlookPanel({ className, compact }: { className?: string; compact?: boolean }) {
  const { assessments, env, forecasts, offline } = useModel();
  const cat = useCategory();
  const [h, setH] = useState<H>('7');
  const N = Number(h);

  const data = useMemo(() => {
    const stockOutDay = (f: ResourceForecast) => {
      for (let d = 0; d <= N; d++) if (projectedStockAt(f, d) <= 0) return d;
      return null;
    };
    const shortages = forecasts
      .map((f) => ({ f, day: f.dailyDemand > 0 ? stockOutDay(f) : null, a: assessments.find((x) => x.community.id === f.communityId)! }))
      .filter((x) => x.day !== null)
      .sort((x, y) => x.day! - y.day! || y.f.riskScore - x.f.riskScore);

    const disruptions: { key: string; icon: 'flood' | 'road' | 'weather'; title: string; detail: string; day: number; link: string }[] = [];
    env.hydro.forEach((hy) => {
      const g = env.gauges.find((x) => x.id === hy.gaugeId)!;
      const first = hy.levelM >= g.dangerM ? 0 : hy.forecast.slice(0, N).find((x) => x.levelM >= g.dangerM)?.day;
      if (first !== undefined) {
        disruptions.push({ key: `fl-${g.id}`, icon: 'flood', title: `${g.river} ${first === 0 ? 'above danger level' : `reaches danger level D+${first}`}`, detail: `${g.communityIds.length} communities; crossings on ${hy.affectedRoadIds.length} route(s) affected`, day: first, link: '/dashboard/environment?tab=hydro' });
      }
    });
    env.roads.forEach((r) => {
      if (r.mode === 'air' || r.baseStatus === 'closed') return;
      if (r.status === 'closed') disruptions.push({ key: `rd-${r.id}`, icon: 'road', title: `${r.name} closed`, detail: r.reasons[0], day: 0, link: `/dashboard/routes?tab=network&c=${r.communityId}` });
      else if (r.kind === 'primary' && r.forecastStatus === 'closed') disruptions.push({ key: `rf-${r.id}`, icon: 'road', title: `${r.name} forecast to close`, detail: r.reasons.find((x) => x.includes('Forecast') || x.includes('river') || x.includes('m (')) ?? 'Conditions deteriorating', day: 1, link: `/dashboard/routes?tab=network&c=${r.communityId}` });
    });
    const regions = new Map<string, { day: number; value: number; reasons: string[] }>();
    assessments.forEach((a) => {
      const w = env.weather.get(a.community.id);
      if (!w) return;
      w.forecast.slice(0, N).forEach((d) => {
        const dis = disruptionOf(d);
        if (dis.value < 0.5) return;
        const cur = regions.get(a.community.region);
        if (!cur || d.day < cur.day || (d.day === cur.day && dis.value > cur.value)) regions.set(a.community.region, { day: d.day, value: dis.value, reasons: dis.reasons });
      });
    });
    regions.forEach((v, region) => disruptions.push({ key: `wx-${region}`, icon: 'weather', title: `Severe weather · ${region} from D+${v.day}`, detail: v.reasons.slice(0, 2).join(', '), day: v.day, link: '/dashboard/environment' }));
    disruptions.sort((a, b) => a.day - b.day);

    const atRisk = assessments
      .filter((a) => a.risk !== 'stable' || a.environment.value >= 0.4)
      .sort((a, b) => b.riskScore - a.riskScore);
    const shortageCommunities = new Set(shortages.map((s) => s.f.communityId));
    const vulnerable = assessments
      .filter((a) => shortageCommunities.has(a.community.id))
      .reduce((s, a) => s + a.community.ageGroups.children + a.community.ageGroups.elderly + a.community.needGroups.pregnant, 0);
    const demandChanges = assessments.flatMap((a) => a.demandModifiers.map((m) => ({ a, m })));
    return { shortages, disruptions, atRisk, vulnerable, demandChanges };
  }, [N, forecasts, assessments, env]);

  const stats = [
    { label: 'Upcoming stock-outs', value: data.shortages.length, tone: 'text-critical', icon: AlertTriangle },
    { label: 'Disruptions', value: data.disruptions.length, tone: 'text-warning', icon: CloudRain },
    { label: 'At-risk communities', value: data.atRisk.length, tone: 'text-brand', icon: Telescope },
    { label: 'Vulnerable people affected', value: data.vulnerable, tone: 'text-info', icon: Users },
  ];

  return (
    <Card className={className}>
      <CardHeader
        title={`${N}-day operational outlook`}
        subtitle="Combines demand, inventory, in-flight deliveries, weather, river levels and road conditions"
        icon={<Telescope className="size-4" />}
        actions={
          <div className="flex items-center gap-2">
            <SourceTag source={offline ? 'PROVISIONAL' : MODEL_SOURCE} />
            <Tabs value={h} onChange={setH} tabs={[{ value: '3', label: '3 d' }, { value: '7', label: '7 d' }, { value: '14', label: '14 d' }]} />
          </div>
        }
      />
      <div className="grid grid-cols-2 gap-px overflow-hidden border-y border-line bg-line mt-4 md:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="flex items-center gap-3 bg-card px-5 py-3">
            <s.icon className={cn('size-4 shrink-0', s.tone)} />
            <div>
              <p className="mono text-lg font-bold text-fg">{fmt(s.value)}</p>
              <p className="text-[11px] text-fg-subtle">{s.label}</p>
            </div>
          </div>
        ))}
      </div>
      <div className={cn('grid grid-cols-1 gap-px bg-line', compact ? 'lg:grid-cols-2' : 'lg:grid-cols-3')}>
        <Column title="Upcoming shortages" empty={`No projected stock-outs within ${N} days.`}>
          {data.shortages.slice(0, compact ? 4 : 6).map(({ f, day, a }) => (
            <Link key={`${f.communityId}:${f.resource}`} to={`/dashboard/prediction?c=${f.communityId}&r=${f.resource}`} className="block rounded-md px-2 py-1.5 hover:bg-elevated">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-semibold text-fg">{a.community.name} · {cat(f.resource).shortName}</span>
                <span className={cn('mono shrink-0 text-xs', day! <= a.effectiveLeadTime ? 'text-critical' : 'text-warning')}>{day === 0 ? 'now' : `D+${day}`}</span>
              </div>
              <p className="truncate text-[11px] text-fg-subtle">
                {[...f.factors].sort((x, y) => y.contribution - x.contribution).slice(0, 2).map((x) => x.label.toLowerCase()).join(' · ')}
                {f.incoming > 0 && !Number.isFinite(f.incomingArrivalDays) ? ' · resupply blocked' : ''}
              </p>
            </Link>
          ))}
        </Column>
        <Column title="Disruptions" empty={`No floods, closures or severe weather forecast within ${N} days.`}>
          {data.disruptions.slice(0, compact ? 4 : 6).map((d) => {
            const Icon = d.icon === 'flood' ? Droplets : d.icon === 'road' ? RouteIcon : CloudRain;
            return (
              <Link key={d.key} to={d.link} className="flex gap-2.5 rounded-md px-2 py-1.5 hover:bg-elevated">
                <Icon className={cn('mt-0.5 size-3.5 shrink-0', d.icon === 'flood' ? 'text-info' : d.icon === 'road' ? 'text-critical' : 'text-warning')} />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-fg">{d.title}</p>
                  <p className="truncate text-[11px] text-fg-subtle">{d.detail}</p>
                </div>
              </Link>
            );
          })}
        </Column>
        {!compact && (
          <Column title="At-risk communities & demand changes" empty="No communities at elevated risk.">
            {data.atRisk.slice(0, 4).map((a) => (
              <Link key={a.community.id} to={`/dashboard/map?c=${a.community.id}`} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-elevated">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-fg">{a.community.name}</p>
                  <p className="truncate text-[11px] text-fg-subtle">Vulnerability {a.vulnerability} · {a.environment.reasons[0] ?? `${a.effectiveLeadTime} d lead time`}</p>
                </div>
                <RiskBadge risk={a.risk} />
              </Link>
            ))}
            {data.demandChanges.length > 0 && (
              <div className="mt-2 border-t border-line pt-2">
                <p className="mb-1 flex items-center gap-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle"><TrendingUp className="size-3" />Demand adjustments</p>
                {Object.entries(data.demandChanges.reduce<Record<string, string[]>>((m, x) => { const k = `${cat(x.m.resource).shortName} ×${x.m.factor}`; (m[k] ??= []).push(x.a.community.name.split(' ')[0]); return m; }, {})).map(([k, names]) => (
                  <p key={k} className="px-2 py-0.5 text-[11px] text-fg-muted"><Badge tone="warning">{k}</Badge> <span className="ml-1">{names.join(', ')}</span></p>
                ))}
              </div>
            )}
          </Column>
        )}
      </div>
    </Card>
  );
}

function Column({ title, empty, children }: { title: string; empty: string; children: ReactNode }) {
  const has = Array.isArray(children) ? children.flat().filter(Boolean).length > 0 : !!children;
  return (
    <div className="bg-card px-3 py-3">
      <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{title}</p>
      {has ? children : <p className="px-2 py-3 text-xs text-fg-subtle">{empty}</p>}
    </div>
  );
}
