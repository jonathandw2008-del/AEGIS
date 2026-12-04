import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Tooltip, XAxis, YAxis, Legend as RLegend, ResponsiveContainer, ReferenceLine } from 'recharts';
import { ArrowRightLeft, Baby, HeartPulse, Home, Info, Pencil, Pill, Scale, Settings2, ShieldAlert, Users, UserRound } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, FilterSelect, RiskBadge, Button, Modal, Field, TextInput, Badge, DemoTag, Tabs, Meter } from '@/components/common';
import { ChartCard, ChartTooltip, axisProps, gridProps, cursorStyle } from '@/components/charts/ChartKit';
import { DemographicBar, AGE_COLORS } from '@/components/dashboard/DemographicBar';
import { useModel, useCategory } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { AGE_GROUP_KEYS, DEMOGRAPHIC_LABELS, NEED_GROUP_KEYS, REQUIREMENT_MAP } from '@/data/resources';
import { demandBreakdown, validateDemographics } from '@/services/populationService';
import type { AgeGroups, CommunityAssessment, NeedGroups, ResourceKey } from '@/types';
import { C, seriesColors } from '@/utils/tokens';
import { fmt, fmtCompact, fmtDays } from '@/utils/format';
import { cn } from '@/utils/cn';

export default function PopulationPage() {
  const [params, setParams] = useSearchParams();
  const { assessments, byId, networkDemand } = useModel();
  const { scope, role } = useAuth();
  const categories = useAppStore((s) => s.categories).filter((c) => c.enabled);
  const coefficients = useAppStore((s) => s.coefficients);
  const cat = useCategory();

  const totals = useMemo(() => {
    const t = { population: 0, households: 0, children: 0, adults: 0, elderly: 0, pregnant: 0, chronic: 0, medication: 0, disability: 0, specialDiet: 0, vulW: 0 };
    assessments.forEach((a) => {
      const c = a.community;
      t.population += c.population; t.households += c.households;
      AGE_GROUP_KEYS.forEach((k) => (t[k] += c.ageGroups[k]));
      NEED_GROUP_KEYS.forEach((k) => (t[k] += c.needGroups[k]));
      t.vulW += a.vulnerability * c.population;
    });
    return { ...t, vulnerability: Math.round(t.vulW / (t.population || 1)) };
  }, [assessments]);

  const [selId, setSelId] = useState(() => { const c = params.get('c') ?? 'c-ambervale'; return assessments.some((x) => x.community.id === c) ? c : assessments[0].community.id; });
  useEffect(() => { const c = params.get('c'); if (c && assessments.some((x) => x.community.id === c)) setSelId(c); }, [params, byId]);
  const sel = byId.get(selId) ?? assessments[0];
  const choose = (id: string) => { setSelId(id); setParams({ c: id }, { replace: true }); };

  const ageData = assessments.map((a) => ({ name: a.community.name.split(' ')[0], full: a.community.name, ...a.community.ageGroups })).sort((x, y) => y.children + y.adults + y.elderly - (x.children + x.adults + x.elderly));
  const SHORT: Record<string, string> = { pregnant: 'Pregnant', chronic: 'Chronic needs', medication: 'Regular medication', disability: 'Disability', specialDiet: 'Special diet' };
  const needData = NEED_GROUP_KEYS.map((k) => ({ name: SHORT[k], value: totals[k], share: totals[k] / totals.population }));
  const householdData = assessments.map((a) => ({ name: a.community.name.split(' ')[0], households: a.community.households, size: +(a.community.population / a.community.households).toFixed(1) }));
  const vulnData = [...assessments].sort((a, b) => b.vulnerability - a.vulnerability).map((a) => ({ name: a.community.name.split(' ')[0], vulnerability: a.vulnerability, id: a.community.id }));

  return (
    <>
      <PageHeader eyebrow={role.id === 'coordinator' ? `Local population · ${scope.zones.join(' & ')}` : role.readOnly ? 'Demographic analysis · read-only' : 'Population Intelligence'} title="Population-aware demand modelling" description="Requirements are built from demographic composition, not headcount. Aggregate group counts only; no individual records are stored or shown." />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <KpiCard index={0} label="Total population" value={totals.population} format={fmtCompact} icon={<Users className="size-4" />} hint={`${fmt(totals.households)} households`} />
        <KpiCard index={1} label="Remote communities" value={assessments.length} icon={<Home className="size-4" />} to="/dashboard/map" />
        <KpiCard index={2} label="Children" value={totals.children} format={fmtCompact} icon={<Baby className="size-4" />} hint={`${Math.round((totals.children / totals.population) * 100)}% of population`} />
        <KpiCard index={3} label="Adults" value={totals.adults} format={fmtCompact} icon={<UserRound className="size-4" />} tone="info" hint={`${Math.round((totals.adults / totals.population) * 100)}%`} />
        <KpiCard index={4} label="Elderly residents" value={totals.elderly} format={fmtCompact} icon={<Users className="size-4" />} tone="warning" hint={`${Math.round((totals.elderly / totals.population) * 100)}%`} />
        <KpiCard index={5} label="Special medical needs" value={totals.chronic + totals.disability} format={fmtCompact} icon={<HeartPulse className="size-4" />} tone="critical" hint={`${fmt(totals.medication)} on regular medication`} />
        <KpiCard index={6} label="Vulnerability index" value={totals.vulnerability} format={(n) => `${Math.round(n)}/100`} icon={<ShieldAlert className="size-4" />} tone="warning" hint="Population-weighted" />
      </div>

      <Comparison assessments={assessments} networkDemand={networkDemand} totalPopulation={totals.population} />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Age distribution by community" subtitle="Community-level population comparison" icon={<Users className="size-4" />} height={280}>
          <BarChart data={ageData}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={50} />
            <YAxis {...axisProps} width={40} tickFormatter={fmtCompact} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="children" name="Children" stackId="a" fill={C.brand} />
            <Bar dataKey="adults" name="Adults" stackId="a" fill={C.fgSubtle} />
            <Bar dataKey="elderly" name="Elderly" stackId="a" fill={C.amber} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>
        <ChartCard title="Medical & special requirement categories" subtitle="Network totals (groups overlap with age groups)" icon={<Pill className="size-4" />} height={280}>
          <BarChart data={needData} layout="vertical" margin={{ left: 10, right: 20 }}>
            <CartesianGrid {...gridProps} horizontal={false} vertical />
            <XAxis type="number" {...axisProps} tickFormatter={fmtCompact} />
            <YAxis type="category" dataKey="name" {...axisProps} width={120} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="value" name="People" radius={[0, 4, 4, 0]} barSize={14}>
              {needData.map((_, i) => <Cell key={i} fill={seriesColors()[i]} />)}
            </Bar>
          </BarChart>
        </ChartCard>
        <ChartCard title="Household composition" subtitle="Households (bars) and average household size (line)" icon={<Home className="size-4" />} height={260}>
          <ComposedChart data={householdData}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={50} />
            <YAxis yAxisId="l" {...axisProps} width={40} />
            <YAxis yAxisId="r" orientation="right" {...axisProps} width={30} domain={[0, 6]} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar yAxisId="l" dataKey="households" name="Households" fill={C.elevated} radius={[4, 4, 0, 0]} />
            <Line yAxisId="r" dataKey="size" name="Avg. size" stroke={C.brand} strokeWidth={2} dot={{ r: 3, fill: C.brand }} />
          </ComposedChart>
        </ChartCard>
        <ChartCard title="Vulnerable population distribution" subtitle="Vulnerability index per community (demo weighting). Click a bar to inspect." icon={<ShieldAlert className="size-4" />} height={260}>
          <BarChart data={vulnData} onClick={(e) => { const id = (e as { activePayload?: { payload: { id: string } }[] })?.activePayload?.[0]?.payload.id; if (id) choose(id); }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...axisProps} interval={0} angle={-30} textAnchor="end" height={50} />
            <YAxis {...axisProps} width={30} domain={[0, 100]} />
            <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
            <Bar dataKey="vulnerability" name="Vulnerability" radius={[4, 4, 0, 0]} className="cursor-pointer">
              {vulnData.map((d) => <Cell key={d.id} fill={d.id === selId ? C.brand : d.vulnerability >= 70 ? C.critical : d.vulnerability >= 55 ? C.warning : C.fgSubtle} />)}
            </Bar>
          </BarChart>
        </ChartCard>
      </div>

      <div className="mt-4">{sel && <CommunityProfile a={sel} assessments={assessments} onChoose={choose} />}</div>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="contents">
          <Card>
            <CardHeader title="Requirement mapping" subtitle="Which population groups drive which resource categories" icon={<ArrowRightLeft className="size-4" />} actions={<DemoTag>Demo assumption</DemoTag>} />
            <ul className="mt-3 divide-y divide-line/60">
              {REQUIREMENT_MAP.map((m) => (
                <li key={m.group} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                  <span className="text-[13px] font-medium text-fg">{m.label}</span>
                  <span className="flex flex-wrap gap-1">{m.resources.map((r) => <Badge key={r} tone="brand">{cat(r).shortName}</Badge>)}</span>
                </li>
              ))}
            </ul>
            <p className="flex gap-2 border-t border-line px-5 py-3 text-[11px] text-fg-subtle"><Info className="mt-0.5 size-3 shrink-0" />Configurable demo assumptions, not universal medical prescriptions or humanitarian standards.</p>
          </Card>
          <Card>
            <CardHeader title="Requirement coefficients" subtitle="Per person per day. Need groups add to the age-group base." icon={<Settings2 className="size-4" />} actions={role.id === 'admin' ? <Link to="/dashboard/settings#model" className="text-xs font-semibold text-brand hover:text-brand-bright">Edit →</Link> : undefined} />
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[480px] text-[11px]">
                <thead><tr className="text-fg-subtle"><th className="px-4 py-1.5 text-left font-semibold">Group</th>{categories.map((c) => <th key={c.key} className="px-1.5 py-1.5 text-right font-semibold">{c.shortName.slice(0, 5)}</th>)}</tr></thead>
                <tbody>
                  {[...AGE_GROUP_KEYS, ...NEED_GROUP_KEYS].map((g, i) => (
                    <tr key={g} className={cn('border-t border-line/60', i === 3 && 'border-t-line-strong')}>
                      <td className="whitespace-nowrap px-4 py-1.5 text-fg-muted">{i >= 3 && '+ '}{DEMOGRAPHIC_LABELS[g].replace('People with ', '')}</td>
                      {categories.map((c) => <td key={c.key} className={cn('mono px-1.5 py-1.5 text-right', coefficients[g][c.key] ? 'text-fg-muted' : 'text-fg-subtle/40')}>{coefficients[g][c.key] || '·'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- Equal population comparison */
function Comparison({ assessments, networkDemand, totalPopulation }: { assessments: CommunityAssessment[]; networkDemand: Record<ResourceKey, number>; totalPopulation: number }) {
  const cat = useCategory();
  const categories = useAppStore((s) => s.categories).filter((c) => c.enabled);
  const [aId, setA] = useState('c-ambervale');
  const [bId, setB] = useState('c-ironfell');
  const A = assessments.find((x) => x.community.id === aId) ?? assessments[0];
  const B = assessments.find((x) => x.community.id === bId) ?? assessments[1];
  const equal = A.community.population === B.community.population;

  // Index: per-capita requirement relative to network average per-capita requirement (100 = average)
  const data = categories.map((c) => {
    const avg = networkDemand[c.key] / totalPopulation;
    const ia = avg ? (A.dailyDemand[c.key] / A.community.population / avg) * 100 : 0;
    const ib = avg ? (B.dailyDemand[c.key] / B.community.population / avg) * 100 : 0;
    return { name: c.shortName, key: c.key, a: Math.round(ia), b: Math.round(ib), rawA: A.dailyDemand[c.key], rawB: B.dailyDemand[c.key], unit: c.unit };
  });
  const biggest = [...data].sort((x, y) => Math.max(y.rawA, y.rawB) / Math.max(1, Math.min(y.rawA, y.rawB)) - Math.max(x.rawA, x.rawB) / Math.max(1, Math.min(x.rawA, x.rawB)))[0];
  const ratio = biggest ? Math.max(biggest.rawA, biggest.rawB) / Math.max(1, Math.min(biggest.rawA, biggest.rawB)) : 1;
  const higher = biggest && biggest.rawA >= biggest.rawB ? A : B;
  const lower = higher === A ? B : A;
  const opts = assessments.map((x) => ({ value: x.community.id, label: `${x.community.name} (${fmt(x.community.population)})` }));

  return (
    <Card className="mt-4 overflow-hidden">
      <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-brand/10 blur-3xl" />
      <CardHeader
        title={<span className="flex items-center gap-2">Core innovation: same population, different needs <Badge tone="brand">Key insight</Badge></span>}
        subtitle="Compare any two communities. Requirements follow demographic composition, not headcount."
        icon={<Scale className="size-4" />}
        actions={
          <>
            <FilterSelect label="Community A" value={aId} onChange={setA} options={opts} />
            <span className="text-xs text-fg-subtle">vs</span>
            <FilterSelect label="Community B" value={bId} onChange={setB} options={opts} />
          </>
        }
      />
      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-4">
          {[A, B].map((x, i) => (
            <div key={x.community.id} className={cn('rounded-lg border p-4', i === 0 ? 'border-brand/30 bg-brand/[0.04]' : 'border-line bg-surface')}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className={cn('grid size-6 place-items-center rounded text-[11px] font-bold', i === 0 ? 'bg-brand text-canvas' : 'bg-fg-muted text-canvas')}>{i === 0 ? 'A' : 'B'}</span>
                  <p className="font-semibold text-fg">{x.community.name}</p>
                </div>
                <RiskBadge risk={x.risk} />
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div><p className="mono text-lg font-bold text-fg">{fmt(x.community.population)}</p><p className="text-[10px] text-fg-subtle">people</p></div>
                <div><p className="mono text-lg font-bold text-fg">{x.vulnerability}</p><p className="text-[10px] text-fg-subtle">vulnerability</p></div>
                <div><p className="mono text-lg font-bold text-fg">{fmt(x.community.needGroups.medication)}</p><p className="text-[10px] text-fg-subtle">on medication</p></div>
              </div>
              <div className="mt-3"><DemographicBar community={x.community} /></div>
            </div>
          ))}
          <div className="rounded-lg border border-line-strong bg-elevated p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-brand-bright">{equal ? 'Identical population' : 'Population differs'}</p>
            <p className="mt-1 text-sm leading-relaxed text-fg">
              {biggest && <><span className="font-semibold">{higher.community.name}</span> needs <span className="mono font-bold text-brand-bright">{ratio.toFixed(1)}×</span> the daily {biggest.name.toLowerCase()} of {lower.community.name} ({fmt(Math.max(biggest.rawA, biggest.rawB))} vs {fmt(Math.min(biggest.rawA, biggest.rawB))} {biggest.unit}/day)</>}
              {equal ? ', despite having exactly the same number of residents.' : '.'}
            </p>
          </div>
        </div>
        <div>
          <div className="h-[300px]">
            <BarChartBlock data={data} aName={A.community.name} bName={B.community.name} />
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[420px] text-[12px]">
              <thead><tr className="text-[10px] uppercase tracking-wider text-fg-subtle"><th className="py-1.5 text-left">Daily requirement</th><th className="py-1.5 text-right">A</th><th className="py-1.5 text-right">B</th><th className="py-1.5 text-right">Difference</th></tr></thead>
              <tbody>
                {data.map((d) => {
                  const diff = d.rawB ? (d.rawA - d.rawB) / d.rawB : 0;
                  return (
                    <tr key={d.key} className="border-t border-line/60">
                      <td className="py-1.5 text-fg-muted">{cat(d.key).name}</td>
                      <td className="mono py-1.5 text-right text-fg">{fmt(d.rawA)} <span className="text-fg-subtle">{d.unit}</span></td>
                      <td className="mono py-1.5 text-right text-fg-muted">{fmt(d.rawB)}</td>
                      <td className={cn('mono py-1.5 text-right font-semibold', Math.abs(diff) < 0.1 ? 'text-fg-subtle' : diff > 0 ? 'text-brand-bright' : 'text-fg-muted')}>{diff > 0 ? '+' : ''}{Math.round(diff * 100)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Card>
  );
}

function BarChartBlock({ data, aName, bName }: { data: { name: string; a: number; b: number }[]; aName: string; bName: string }) {
  return (
    <div className="h-full w-full">
      <p className="mb-1 px-1 text-[11px] text-fg-subtle">Per-capita requirement index (100 = network average)</p>
      <ChartBody data={data} aName={aName} bName={bName} />
    </div>
  );
}

function ChartBody({ data, aName, bName }: { data: { name: string; a: number; b: number }[]; aName: string; bName: string }) {
  return (
    <ResponsiveContainer width="100%" height="92%">
      <BarChart data={data} barGap={3}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="name" {...axisProps} />
        <YAxis {...axisProps} width={34} />
        <Tooltip content={<ChartTooltip />} cursor={cursorStyle} />
        <ReferenceLine y={100} stroke={C.fgSubtle} strokeDasharray="4 4" />
        <RLegend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
        <Bar dataKey="a" name={`A · ${aName}`} fill={C.brand} radius={[4, 4, 0, 0]} />
        <Bar dataKey="b" name={`B · ${bName}`} fill={C.fgSubtle} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ---------------------------------------------------------------- Community profile */
function CommunityProfile({ a, assessments, onChoose }: { a: CommunityAssessment; assessments: CommunityAssessment[]; onChoose: (id: string) => void }) {
  const cat = useCategory();
  const coefficients = useAppStore((s) => s.coefficients);
  const categories = useAppStore((s) => s.categories).filter((c) => c.enabled);
  const [resource, setResource] = useState<ResourceKey>('medicine');
  const [tab, setTab] = useState<'requirements' | 'breakdown'>('requirements');
  const [editing, setEditing] = useState(false);
  const { can, role } = useAuth();
  const c = a.community;
  const breakdown = demandBreakdown(c, coefficients, resource).sort((x, y) => y.total - x.total);
  const totalBreak = breakdown.reduce((s, b) => s + b.total, 0);
  const critical = Object.values(a.forecasts).filter((f) => f.risk !== 'stable').sort((x, y) => y.riskScore - x.riskScore);

  const summary = useMemo(() => {
    const share = (n: number) => Math.round((n / c.population) * 100);
    const parts: string[] = [];
    if (share(c.ageGroups.children) >= 30) parts.push(`a high share of children (${share(c.ageGroups.children)}%) raises nutrition and paediatric medicine needs`);
    if (share(c.ageGroups.elderly) >= 18) parts.push(`elderly residents (${share(c.ageGroups.elderly)}%) increase medicine, medical supply and fuel requirements`);
    if (share(c.needGroups.medication) >= 12) parts.push(`${fmt(c.needGroups.medication)} people on regular medication make medicine continuity critical`);
    if (share(c.needGroups.specialDiet) >= 4) parts.push(`special dietary needs require dedicated nutritional supplies`);
    if (!parts.length) parts.push('a predominantly working-age population keeps per-capita requirements close to the baseline');
    return `${c.name}: ${parts.join('; ')}. ${critical.length ? `${critical.length} resource${critical.length > 1 ? 's are' : ' is'} currently at warning or critical level.` : 'No resources currently at risk.'}`;
  }, [c, critical.length]);

  return (
    <Card>
      <CardHeader
        title={`Community detail · ${c.name}`}
        subtitle={`${c.region} · ${c.terrain}`}
        icon={<UserRound className="size-4" />}
        actions={
          <>
            <FilterSelect label="Community" value={c.id} onChange={onChoose} options={assessments.map((x) => ({ value: x.community.id, label: x.community.name }))} />
            {can('population.edit', { communityId: a.community.id }) ? <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(true)}>Edit profile</Button> : <Badge>{role.readOnly ? 'Read-only' : 'Outside your zones'}</Badge>}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-[1fr_1.3fr]">
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <Mini label="Population" value={fmt(c.population)} />
            <Mini label="Households" value={fmt(c.households)} />
            <Mini label="Vulnerability" value={`${a.vulnerability}`} accent />
          </div>
          <div>
            <p className="eyebrow mb-2">Demographic breakdown</p>
            <DemographicBar community={c} />
          </div>
          <ul className="space-y-1.5">
            {[...AGE_GROUP_KEYS, ...NEED_GROUP_KEYS].map((k) => {
              const v = k in c.ageGroups ? c.ageGroups[k as keyof AgeGroups] : c.needGroups[k as keyof NeedGroups];
              return (
                <li key={k} className="grid grid-cols-[1fr_auto] items-center gap-x-3 text-[12px]">
                  <span className="flex items-center gap-2 text-fg-muted">
                    <span className="size-2 rounded-full" style={{ background: k in AGE_COLORS ? AGE_COLORS[k as keyof typeof AGE_COLORS] : 'var(--color-elevated)' }} />
                    {DEMOGRAPHIC_LABELS[k]}
                  </span>
                  <span className="mono text-fg">{fmt(v)} <span className="text-fg-subtle">({((v / c.population) * 100).toFixed(1)}%)</span></span>
                  <div className="col-span-2 mt-0.5"><Meter value={v} max={c.population} tone={k in AGE_COLORS ? 'brand' : 'neutral'} /></div>
                </li>
              );
            })}
          </ul>
          <div className="rounded-md border border-brand/25 bg-brand/[0.05] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-brand-bright">Requirement summary</p>
            <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">{summary}</p>
          </div>
        </div>
        <div>
          <Tabs value={tab} onChange={setTab} tabs={[{ value: 'requirements', label: 'Requirements vs stock' }, { value: 'breakdown', label: 'Demand drivers' }]} />
          {tab === 'requirements' ? (
            <div className="mt-3 overflow-x-auto rounded-md border border-line">
              <table className="w-full min-w-[440px] text-[12px]">
                <thead className="bg-surface text-[10px] uppercase tracking-wider text-fg-subtle">
                  <tr><th className="px-3 py-2 text-left">Resource</th><th className="px-2 py-2 text-right">Need / day</th><th className="px-2 py-2 text-right">30-day need</th><th className="px-2 py-2 text-right">Stock</th><th className="px-3 py-2 text-right">Cover</th></tr>
                </thead>
                <tbody>
                  {categories.map((cc) => {
                    const f = a.forecasts[cc.key];
                    if (!f) return null;
                    return (
                      <tr key={cc.key} className="cursor-pointer border-t border-line/60 hover:bg-elevated/40" onClick={() => { setResource(cc.key); setTab('breakdown'); }}>
                        <td className="px-3 py-2 text-fg-muted">{cc.name}</td>
                        <td className="mono px-2 py-2 text-right text-fg">{fmt(f.dailyDemand)} <span className="text-fg-subtle">{cc.unit}</span></td>
                        <td className="mono px-2 py-2 text-right text-fg-subtle">{fmtCompact(f.dailyDemand * 30)}</td>
                        <td className="mono px-2 py-2 text-right text-fg-muted">{fmt(f.stock)}</td>
                        <td className={cn('mono px-3 py-2 text-right font-semibold', f.risk === 'critical' ? 'text-critical' : f.risk === 'warning' ? 'text-warning' : 'text-success')}>{fmtDays(f.stock / f.dailyDemand)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="border-t border-line px-3 py-2 text-[10px] text-fg-subtle">Click a row to see which population groups drive that requirement.</p>
            </div>
          ) : (
            <div className="mt-3">
              <FilterSelect label="Resource" value={resource} onChange={setResource} options={categories.map((cc) => ({ value: cc.key, label: cc.name }))} />
              <p className="mt-3 text-[12px] text-fg-muted">
                Daily {cat(resource).name.toLowerCase()} requirement: <span className="mono font-semibold text-fg">{fmt(totalBreak)} {cat(resource).unit}</span>
              </p>
              <ul className="mt-3 space-y-2.5">
                {breakdown.map((b) => (
                  <li key={b.group}>
                    <div className="flex justify-between text-[12px]">
                      <span className="text-fg-muted">{DEMOGRAPHIC_LABELS[b.group]} <span className="mono text-fg-subtle">· {fmt(b.count)} × {b.perPerson}</span></span>
                      <span className="mono text-fg">{fmt(b.total)} <span className="text-fg-subtle">({Math.round((b.total / (totalBreak || 1)) * 100)}%)</span></span>
                    </div>
                    <Meter className="mt-1" value={b.total} max={totalBreak || 1} tone={b.group in AGE_COLORS ? 'brand' : 'warning'} />
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-[11px] text-fg-subtle">Requirement = Σ group count × coefficient. Orange = age-group base, amber = additional need-group requirement.</p>
            </div>
          )}
        </div>
      </div>
      <EditDemographics open={editing} onClose={() => setEditing(false)} a={a} />
    </Card>
  );
}

function Mini({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2">
      <p className="text-[10px] uppercase tracking-wider text-fg-subtle">{label}</p>
      <p className={cn('mono mt-0.5 text-base font-bold', accent ? 'text-brand-bright' : 'text-fg')}>{value}</p>
    </div>
  );
}

function EditDemographics({ open, onClose, a }: { open: boolean; onClose: () => void; a: CommunityAssessment }) {
  const updateCommunity = useAppStore((s) => s.updateCommunity);
  const [ages, setAges] = useState<AgeGroups>(a.community.ageGroups);
  const [needs, setNeeds] = useState<NeedGroups>(a.community.needGroups);
  const [householdSize, setHouseholdSize] = useState(+(a.community.population / a.community.households).toFixed(1));
  useEffect(() => {
    if (open) { setAges(a.community.ageGroups); setNeeds(a.community.needGroups); setHouseholdSize(+(a.community.population / a.community.households).toFixed(1)); }
  }, [open, a.community]);
  const population = ages.children + ages.adults + ages.elderly;
  const errors = validateDemographics({ population, ageGroups: ages, needGroups: needs });
  const hhError = householdSize < 1 || householdSize > 12 ? 'Household size must be between 1 and 12.' : null;
  const num = (v: string) => Math.max(0, Math.round(Number(v) || 0));

  const save = () => {
    if (errors.length || hhError) return;
    updateCommunity(a.community.id, { ageGroups: ages, needGroups: needs, population, households: Math.round(population / householdSize) });
    toast.success('Population profile updated', `${a.community.name}: requirements, forecasts and recommendations recalculated.`);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={`Edit population profile · ${a.community.name}`}
      description="Aggregate group counts only. Population is the sum of age groups. Changes apply to this demo session."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={!!errors.length || !!hhError}>Save & recalculate</Button></>}
    >
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <div className="space-y-3">
          <p className="eyebrow">Age groups (sum = population)</p>
          {AGE_GROUP_KEYS.map((k) => (
            <Field key={k} label={DEMOGRAPHIC_LABELS[k]} htmlFor={`age-${k}`}>
              <TextInput id={`age-${k}`} type="number" min={0} value={ages[k]} onChange={(e) => setAges({ ...ages, [k]: num(e.target.value) })} />
            </Field>
          ))}
          <Field label="Average household size" htmlFor="hh" error={hhError ?? undefined}>
            <TextInput id="hh" type="number" step={0.1} min={1} value={householdSize} invalid={!!hhError} onChange={(e) => setHouseholdSize(Number(e.target.value))} />
          </Field>
          <div className="rounded-md bg-elevated px-3 py-2 text-[12px] text-fg-muted">Population: <span className="mono font-semibold text-fg">{fmt(population)}</span> · Households: <span className="mono font-semibold text-fg">{householdSize >= 1 ? fmt(population / householdSize) : '—'}</span></div>
        </div>
        <div className="space-y-3">
          <p className="eyebrow">Need groups (overlapping)</p>
          {NEED_GROUP_KEYS.map((k) => (
            <Field key={k} label={DEMOGRAPHIC_LABELS[k]} htmlFor={`need-${k}`}>
              <TextInput id={`need-${k}`} type="number" min={0} value={needs[k]} onChange={(e) => setNeeds({ ...needs, [k]: num(e.target.value) })} />
            </Field>
          ))}
        </div>
      </div>
      {errors.length > 0 && (
        <ul className="mt-4 space-y-1 rounded-md border border-critical/30 bg-critical/10 px-3 py-2 text-[12px] text-critical" role="alert">
          {errors.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}
    </Modal>
  );
}
