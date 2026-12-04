import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  Activity, ArrowRight, BarChart3, BellRing, Boxes, Clock, CloudRain, Database, Eye, Globe2, Layers, Menu, PackageCheck, Route,
  ShieldCheck, Truck, Users, X, AlertTriangle, Scale, MapPin, ChevronRight,
} from 'lucide-react';
import { Logo, LinkButton, Button, SectionHeading, RiskBadge, DemoTag, Meter } from '@/components/common';
import { HeroVisual } from '@/components/landing/HeroVisual';
import { scrollToId, useSmoothScroll } from '@/components/landing/useSmoothScroll';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useModel, useCategory } from '@/hooks/useModel';
import { useAppStore } from '@/store/useAppStore';
import { useCountUp } from '@/hooks/useCountUp';
import { naiveDemand } from '@/services/populationService';
import { fmt, fmtCompact, fmtDays } from '@/utils/format';
import { REGION_DEFS } from '@/data/regions';
import { cn } from '@/utils/cn';

gsap.registerPlugin(ScrollTrigger);

const NAV = [
  { id: 'problem', label: 'Problem' },
  { id: 'solution', label: 'Solution' },
  { id: 'how', label: 'How it works' },
  { id: 'features', label: 'Intelligence' },
  { id: 'preview', label: 'Preview' },
];

export default function LandingPage() {
  const reduce = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  useSmoothScroll(!reduce);

  useLayoutEffect(() => {
    if (reduce || !root.current) return;
    const ctx = gsap.context(() => {
      gsap.from('.hero-word', { yPercent: 110, opacity: 0, duration: 1.1, ease: 'expo.out', stagger: 0.06, delay: 0.15 });
      gsap.from('.hero-fade', { y: 24, opacity: 0, duration: 1, ease: 'expo.out', stagger: 0.1, delay: 0.6 });
      gsap.utils.toArray<HTMLElement>('.reveal').forEach((el) => {
        gsap.from(el, { y: 48, opacity: 0, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 86%' } });
      });
      gsap.utils.toArray<HTMLElement>('.reveal-stagger').forEach((group) => {
        gsap.from(group.children, { y: 40, opacity: 0, duration: 0.9, ease: 'expo.out', stagger: 0.08, scrollTrigger: { trigger: group, start: 'top 82%' } });
      });
      gsap.fromTo('.flow-progress', { scaleX: 0 }, { scaleX: 1, ease: 'none', scrollTrigger: { trigger: '#how', start: 'top 65%', end: 'bottom 70%', scrub: 0.6 } });
      gsap.fromTo('.flow-progress-v', { scaleY: 0 }, { scaleY: 1, ease: 'none', scrollTrigger: { trigger: '#how', start: 'top 65%', end: 'bottom 70%', scrub: 0.6 } });
      gsap.to('.hero-visual', { yPercent: 12, ease: 'none', scrollTrigger: { trigger: '#top', start: 'top top', end: 'bottom top', scrub: true } });
    }, root);
    return () => ctx.revert();
  }, [reduce]);

  return (
    <div ref={root} className="relative overflow-x-clip bg-canvas text-fg">
      <LandingNav />
      <Hero />
      <Problem />
      <Solution />
      <HowItWorks />
      <Features />
      <LivePreview />
      <Impact />
      <FinalCta />
      <Footer />
    </div>
  );
}

/* ------------------------------------------------------------------ NAV */
function LandingNav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useLayoutEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={cn('fixed inset-x-0 top-0 z-[700] transition-all duration-500', scrolled ? 'border-b border-line bg-canvas/80 backdrop-blur-xl' : 'bg-transparent')}>
      <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-5 sm:px-8">
        <Link to="/" aria-label="AEGIS home"><Logo /></Link>
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Landing">
          {NAV.map((n) => (
            <button key={n.id} type="button" onClick={() => scrollToId(n.id)} className="rounded-md px-3 py-2 text-[13px] font-medium text-fg-muted transition-colors hover:text-fg">
              {n.label}
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-2 sm:flex">
            <LinkButton to="/access" variant="ghost" size="sm">Sign in</LinkButton>
            <LinkButton to="/dashboard" size="sm" iconRight={<ArrowRight className="size-3.5" />}>Command Centre</LinkButton>
          </div>
          <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((o) => !o)} className="grid size-9 place-items-center rounded-md text-fg-muted hover:bg-elevated lg:hidden">
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>
      <AnimatePresence>
        {open && (
          <motion.nav initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-t border-line bg-canvas/95 backdrop-blur-xl lg:hidden">
            <div className="flex flex-col gap-1 px-5 py-4">
              {NAV.map((n) => (
                <button key={n.id} type="button" onClick={() => { setOpen(false); scrollToId(n.id); }} className="rounded-md px-3 py-2.5 text-left text-sm font-medium text-fg-muted hover:bg-elevated hover:text-fg">{n.label}</button>
              ))}
              <div className="mt-2 grid grid-cols-2 gap-2">
                <LinkButton to="/access" variant="secondary">Sign in</LinkButton>
                <LinkButton to="/dashboard">Command Centre</LinkButton>
              </div>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}

/* ------------------------------------------------------------------ HERO */
function Hero() {
  const heading = ['The', 'Future', 'of', 'Essential', 'Resource', 'Distribution.'];
  return (
    <section id="top" className="relative isolate min-h-dvh overflow-hidden pt-[72px]">
      <div className="absolute inset-0 -z-10 grid-bg [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
      <div className="absolute left-1/2 top-[-20%] -z-10 h-[700px] w-[1100px] -translate-x-1/2 rounded-full bg-brand/[0.09] blur-[140px]" />
      <div className="mx-auto grid grid-cols-1 max-w-7xl items-center gap-10 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:pt-16">
        <div>
          <div className="hero-fade mb-6 inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand/[0.06] py-1 pl-1 pr-3 text-[12px] font-medium text-fg-muted">
            <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-canvas">New</span>
            Population-aware supply intelligence
          </div>
          <h1 className="text-[clamp(2.6rem,6.2vw,5.2rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">
            {heading.map((w, i) => (
              <span key={i} className="inline-block overflow-hidden pb-[0.08em] align-bottom">
                <span className={cn('hero-word inline-block', i >= 3 && 'text-gradient-brand')}>{w}&nbsp;</span>
              </span>
            ))}
          </h1>
          <p className="hero-fade mt-6 max-w-xl text-base leading-relaxed text-fg-muted sm:text-lg">
            AEGIS predicts shortages before they become emergencies and allocates essential supplies by what each community{' '}
            <span className="text-fg">actually needs</span>: its children, elderly residents, medical needs, accessibility and urgency. Population size alone is not enough.
          </p>
          <div className="hero-fade mt-8 flex flex-wrap gap-3">
            <LinkButton to="/dashboard" size="lg" iconRight={<ArrowRight className="size-4" />}>Explore Command Centre</LinkButton>
            <Button size="lg" variant="secondary" onClick={() => scrollToId('how')}>Discover How It Works</Button>
          </div>
          <dl className="hero-fade mt-10 grid max-w-lg grid-cols-3 gap-6 border-t border-line pt-6">
            {[
              ['12', 'Simulated communities'],
              ['8', 'Resource categories'],
              ['7', 'Connected modules'],
            ].map(([v, l]) => (
              <div key={l}>
                <dt className="sr-only">{l}</dt>
                <dd className="mono text-2xl font-bold text-fg">{v}</dd>
                <dd className="mt-1 text-xs text-fg-subtle">{l}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="hero-visual hero-fade relative">
          <HeroVisual />
        </div>
      </div>
      <button type="button" onClick={() => scrollToId('problem')} className="absolute bottom-6 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.25em] text-fg-subtle hover:text-fg md:flex">
        Scroll
        <span className="h-10 w-px overflow-hidden bg-line"><motion.span className="block h-4 w-px bg-brand" animate={{ y: [-16, 40] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }} /></span>
      </button>
    </section>
  );
}

/* ------------------------------------------------------------------ PROBLEM */
function Problem() {
  const items = [
    { icon: AlertTriangle, title: 'Shortages discovered too late', body: 'Stock-outs are usually noticed when shelves are already empty. By then, resupply to remote sites can take days.' },
    { icon: Users, title: 'Everyone treated the same', body: 'Plans that use headcount alone ignore children, elderly residents, pregnancy and chronic illness, so needs are underestimated where vulnerability is highest.' },
    { icon: Route, title: 'Geography is an afterthought', body: 'Closed passes, poor roads and long lead times are rarely part of the decision about who gets supplies first.' },
    { icon: Eye, title: 'Unverified signals, siloed teams', body: 'Field reports reach administrators as noise. Without verification, decisions rest on rumour or on outdated data.' },
  ];
  return (
    <section id="problem" className="relative py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading className="reveal" eyebrow="The problem" title={<>Remote supply chains fail <span className="text-gradient-brand">quietly</span>, until they fail loudly.</>} description="Conventional supply management balances inventory against demand. It rarely asks who that demand belongs to, or how hard they are to reach." />
        <div className="reveal-stagger mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((it, i) => (
            <div key={it.title} className="surface-card group relative overflow-hidden p-6 transition-colors hover:border-brand/30">
              <span className="mono absolute right-5 top-5 text-xs text-fg-subtle">0{i + 1}</span>
              <div className="grid size-10 place-items-center rounded-md bg-critical/10 text-critical ring-1 ring-critical/20 transition-colors group-hover:bg-brand/10 group-hover:text-brand group-hover:ring-brand/25"><it.icon className="size-5" /></div>
              <h3 className="mt-6 text-lg font-semibold tracking-tight">{it.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-muted">{it.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ SOLUTION */
function Solution() {
  const { byId } = useModel();
  const coefficients = useAppStore((s) => s.coefficients);
  const cat = useCategory();
  const a = byId.get('c-silapathar');
  const b = byId.get('c-sonapur');
  const pillars = [
    { icon: Users, title: 'Population intelligence', body: 'Demographic composition is turned into requirements per resource category, using transparent and configurable coefficients.' },
    { icon: Activity, title: 'Predictive analytics', body: 'Rule-based depletion forecasts weigh stock, lead time, vulnerability, criticality, accessibility and verified reports.' },
    { icon: Scale, title: 'Smart allocation', body: 'When stock is limited, it is shared by urgency and actual need, never by headcount alone, and every recommendation explains its reasoning.' },
  ];
  return (
    <section id="solution" className="relative py-20 sm:py-24">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-line-strong to-transparent" />
      <div className="mx-auto grid grid-cols-1 max-w-7xl gap-14 px-5 sm:px-8 lg:grid-cols-2 lg:items-center">
        <div>
          <SectionHeading className="reveal" eyebrow="The solution" title={<>Distribute by <span className="text-gradient-brand">need</span>, not by headcount.</>} description="AEGIS links population intelligence, inventory, geography and field verification in one connected decision system." />
          <div className="reveal-stagger mt-10 space-y-3">
            {pillars.map((p) => (
              <div key={p.title} className="flex gap-4 rounded-lg border border-line bg-card/50 p-4">
                <div className="grid size-10 shrink-0 place-items-center rounded-md bg-brand/10 text-brand ring-1 ring-brand/20"><p.icon className="size-5" /></div>
                <div>
                  <h3 className="font-semibold">{p.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-fg-muted">{p.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        {a && b && (
          <div className="reveal surface-card relative overflow-hidden p-6 sm:p-8">
            <div className="absolute -right-20 -top-20 size-60 rounded-full bg-brand/10 blur-3xl" />
            <div className="flex items-center justify-between">
              <p className="eyebrow text-brand">Same population · Different needs</p>
              <DemoTag />
            </div>
            <h3 className="mt-3 text-2xl font-bold tracking-tight">Two communities. {fmt(a.community.population)} people each.</h3>
            <p className="mt-2 text-sm text-fg-muted">Daily requirement modelled from demographic composition, compared with a naïve per-head estimate.</p>
            <div className="mt-6 grid grid-cols-2 gap-4">
              {[a, b].map((x) => (
                <div key={x.community.id} className="rounded-lg border border-line bg-surface p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate font-semibold">{x.community.name}</p>
                    <RiskBadge risk={x.risk} />
                  </div>
                  <p className="mt-1 text-[11px] text-fg-subtle">Vulnerability {x.vulnerability}/100</p>
                  <div className="mt-3 flex h-2 overflow-hidden rounded-full">
                    <span className="bg-brand" style={{ width: `${(x.community.ageGroups.children / x.community.population) * 100}%` }} />
                    <span className="bg-fg-subtle" style={{ width: `${(x.community.ageGroups.adults / x.community.population) * 100}%` }} />
                    <span className="bg-amber" style={{ width: `${(x.community.ageGroups.elderly / x.community.population) * 100}%` }} />
                  </div>
                  <ul className="mt-4 space-y-2.5">
                    {(['medicine', 'nutrition', 'medical'] as const).map((k) => {
                      const naive = naiveDemand(x.community, coefficients)[k];
                      const real = x.dailyDemand[k];
                      return (
                        <li key={k}>
                          <div className="flex justify-between text-[11px]"><span className="text-fg-muted">{cat(k).shortName}</span><span className="mono text-fg">{fmt(real)} <span className="text-fg-subtle">{cat(k).unit}/d</span></span></div>
                          <div className="mt-1 text-[10px] text-fg-subtle">{naive > 0 ? `${(real / naive).toFixed(1)}× per-head estimate` : 'Not captured by per-head estimate'}</div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-3 text-[10px] text-fg-subtle">
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-brand" />Children</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-fg-subtle" />Adults</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-amber" />Elderly</span>
            </div>
            <LinkButton to="/dashboard/population" variant="secondary" size="sm" className="mt-6" iconRight={<ChevronRight className="size-3.5" />}>Open Population Intelligence</LinkButton>
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ HOW IT WORKS */
function HowItWorks() {
  const steps = [
    { icon: Users, title: 'Population Data', body: 'Demographics and need groups for each community' },
    { icon: Database, title: 'Demand Intelligence', body: 'Requirements per resource from configurable coefficients' },
    { icon: Activity, title: 'Shortage Prediction', body: 'Days of cover versus lead time, scored by transparent rules' },
    { icon: ShieldCheck, title: 'Verification', body: 'Field reports are verified before they affect decisions' },
    { icon: PackageCheck, title: 'Smart Allocation', body: 'Urgency-weighted shares of limited depot stock' },
    { icon: Truck, title: 'Delivery', body: 'Routes, vehicles and status tracked to completion' },
    { icon: BarChart3, title: 'Impact', body: 'Reach, mitigated shortages and efficiency measured' },
  ];
  return (
    <section id="how" className="relative py-20 sm:py-24">
      <div className="absolute inset-0 -z-10 bg-surface/60" />
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading className="reveal" align="center" eyebrow="How it works" title="One connected decision pipeline" description="Each stage feeds the next. Change one input and every downstream module updates." />
        <div className="relative mt-16">
          <div className="absolute left-0 right-0 top-7 hidden h-px bg-line lg:block">
            <div className="flow-progress h-full origin-left bg-gradient-to-r from-brand to-amber" />
          </div>
          <div className="absolute bottom-0 left-7 top-0 w-px bg-line lg:hidden">
            <div className="flow-progress-v h-full w-full origin-top bg-gradient-to-b from-brand to-amber" />
          </div>
          <ol className="reveal-stagger grid grid-cols-1 gap-8 lg:grid-cols-7 lg:gap-4">
            {steps.map((s, i) => (
              <li key={s.title} className="relative flex gap-5 lg:flex-col lg:items-center lg:gap-0 lg:text-center">
                <div className="relative z-10 grid size-14 shrink-0 place-items-center rounded-xl border border-brand/30 bg-card text-brand shadow-glow-soft">
                  <s.icon className="size-6" />
                  <span className="mono absolute -right-2 -top-2 grid size-5 place-items-center rounded-full bg-brand text-[10px] font-bold text-canvas">{i + 1}</span>
                </div>
                <div className="lg:mt-5">
                  <h3 className="text-sm font-semibold">{s.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-fg-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ FEATURES (bento) */
function Features() {
  const { env, alerts, telemetry } = useModel();
  const tamsin = env.hydroById.get('g-jiadhal');
  const gauge = env.gauges.find((g) => g.id === 'g-jiadhal');
  const topAlerts = alerts.filter((a) => a.status !== 'resolved').slice(0, 3);
  const fleet = telemetry.slice(0, 3);
  return (
    <section id="features" className="relative py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading className="reveal" eyebrow="Intelligence features" title={<>Built for the <span className="text-gradient-brand">last mile</span>.</>} description="One connected model: a verified flood report closes a road, reroutes the convoy, lengthens lead times, raises shortage risk and triggers alerts — automatically." />
        <div className="reveal-stagger mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Bento className="md:col-span-2 lg:row-span-2" icon={Users} title="Population-aware demand" body="Requirements are built from children, adults, elderly residents, pregnancy, chronic illness, regular medication, disability and special diets — then adjusted for heat, cold and flood sanitation.">
            <div className="mt-5 space-y-2.5">
              {[['Children', 35, 'bg-brand'], ['Adults', 44, 'bg-fg-subtle'], ['Elderly', 21, 'bg-amber'], ['Regular medication', 17, 'bg-brand-bright'], ['Chronic needs', 13, 'bg-fg-muted']].map(([l, v, c]) => (
                <div key={l as string}>
                  <div className="flex justify-between text-[11px]"><span className="text-fg-muted">{l}</span><span className="mono text-fg-subtle">{v}%</span></div>
                  <div className="mt-1 h-1.5 rounded-full bg-elevated"><div className={cn('h-full rounded-full', c as string)} style={{ width: `${(v as number) * 2}%` }} /></div>
                </div>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-1.5">
              {['Fuel ×1.2 below 5°C', 'Water ×1.15 above 32°C', 'Hygiene ×1.15 in floods'].map((t) => <span key={t} className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] text-fg-muted">{t}</span>)}
            </div>
          </Bento>
          <Bento className="md:col-span-2" icon={Activity} title="Predictive shortage detection" body="3, 7 and 14-day outlooks combine demand, stock, in-flight deliveries, weather, river levels and road status. Every score shows its factors.">
            <div className="mt-3 flex items-center gap-3">
              <svg viewBox="0 0 300 60" preserveAspectRatio="none" className="h-14 w-full flex-1" aria-hidden>
                <path d="M0,8 L60,16 L120,27 L180,40 L240,52 L300,58" fill="none" stroke="var(--color-brand)" strokeWidth="2" />
                <path d="M0,8 L60,16 L120,27 L150,10 L210,24 L300,36" fill="none" stroke="var(--color-success)" strokeWidth="1.5" strokeDasharray="4 4" />
                <line x1="0" x2="300" y1="46" y2="46" stroke="var(--color-critical)" strokeOpacity=".5" strokeDasharray="2 4" />
              </svg>
              <div className="flex shrink-0 gap-1">{['3 d', '7 d', '14 d'].map((d, i) => <span key={d} className={cn('mono rounded px-1.5 py-0.5 text-[10px]', i === 1 ? 'bg-brand/15 text-brand-bright' : 'bg-elevated text-fg-subtle')}>{d}</span>)}</div>
            </div>
          </Bento>
          <Bento className="md:col-span-2" icon={Database} title="Offline-first by design" body="Every module runs from a local IndexedDB cache. Changes queue with timestamps and sync when connectivity returns; conflicts go to a human.">
            <div className="mt-3 flex flex-wrap gap-1.5">
              {[['ONLINE', 'text-success ring-success/30'], ['OFFLINE', 'text-critical ring-critical/30'], ['SYNC PENDING', 'text-warning ring-warning/30'], ['SYNC CONFLICT', 'text-critical ring-critical/30']].map(([l, c]) => <span key={l} className={cn('rounded-full px-2 py-0.5 text-[9px] font-bold tracking-[0.1em] ring-1 ring-inset', c)}>{l}</span>)}
            </div>
          </Bento>
          <Bento icon={Globe2} title="Geographic intelligence" body="Posts, depots, roads, bridges, flood zones, weather and fleet as map layers.">
            <div className="mt-3 flex flex-wrap gap-1">{['Roads', 'Floods', 'Weather', 'Fleet', 'Comms'].map((l) => <span key={l} className="rounded bg-elevated px-1.5 py-0.5 text-[10px] text-fg-muted">{l}</span>)}</div>
          </Bento>
          <Bento icon={CloudRain} title="Weather & flood risk" body="Rainfall drives river levels; crossings close at danger level.">
            {tamsin && gauge && (
              <div className="mt-3">
                <div className="relative h-2 rounded-full bg-elevated">
                  <div className={cn('absolute inset-y-0 left-0 rounded-full', tamsin.risk === 'critical' ? 'bg-critical' : tamsin.risk === 'warning' ? 'bg-warning' : 'bg-info')} style={{ width: `${Math.min(100, (tamsin.levelM / (gauge.dangerM * 1.25)) * 100)}%` }} />
                  <span className="absolute -top-1 h-4 w-px bg-warning" style={{ left: `${(gauge.warningM / (gauge.dangerM * 1.25)) * 100}%` }} />
                  <span className="absolute -top-1 h-4 w-px bg-critical" style={{ left: `${80}%` }} />
                </div>
                <p className="mono mt-1.5 text-[10px] text-fg-subtle">{gauge.river}: {tamsin.levelM} m · peak {tamsin.peakM} m</p>
              </div>
            )}
          </Bento>
          <Bento icon={Route} title="Route optimisation" body="Alternatives scored on time, condition, weather, flood risk and vehicle capacity.">
            <ul className="mt-3 space-y-1 text-[10px]">
              {[['Primary road', 'closed', 'text-critical'], ['Alternate road', '14.2 ★', 'text-brand-bright'], ['Air corridor', '18.0', 'text-fg-muted']].map(([n, v, c]) => <li key={n} className="flex justify-between rounded bg-elevated px-2 py-1"><span className="text-fg-muted">{n}</span><span className={cn('mono', c)}>{v}</span></li>)}
            </ul>
          </Bento>
          <Bento icon={Truck} title="Fleet telemetry" body="Simulated position, fuel, ETA and availability for every vehicle.">
            <ul className="mt-3 space-y-1.5">
              {fleet.map((t) => (
                <li key={t.vehicleId} className="flex items-center gap-2 text-[10px]"><span className="mono w-8 text-fg-subtle">{t.vehicleId.toUpperCase()}</span><Meter className="flex-1" value={t.fuelPct} max={100} tone={t.fuelPct < 40 ? 'warning' : 'success'} /><span className="mono w-7 text-right text-fg-muted">{t.fuelPct}%</span></li>
              ))}
            </ul>
          </Bento>
          <Bento className="md:col-span-2" icon={ShieldCheck} title="Verify-or-act" body="Field reports pass reliability checks — evidence, source record, corroboration, gauge and inventory consistency — before a human verifies. Only verified reports change data.">
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px]">
              {['Submitted', 'Reliability checks', 'Verified', 'Routes & forecasts updated'].map((s, i, arr) => (
                <span key={s} className="flex items-center gap-1.5"><span className={cn('rounded-full px-2 py-0.5 ring-1 ring-inset', i === arr.length - 1 ? 'bg-brand/10 text-brand-bright ring-brand/30' : 'text-fg-muted ring-line-strong')}>{s}</span>{i < arr.length - 1 && <ChevronRight className="size-3 text-fg-subtle" />}</span>
              ))}
            </div>
          </Bento>
          <Bento className="md:col-span-2" icon={BellRing} title="Emergency alerts" body="Shortages, floods, closures, delays, displacement and lost comms — each with severity, location and a recommended action.">
            <ul className="mt-3 space-y-1">
              {topAlerts.map((a) => (
                <li key={a.id} className="flex items-center gap-2 rounded bg-elevated px-2 py-1 text-[11px]"><span className={cn('size-1.5 shrink-0 rounded-full', a.severity === 'critical' ? 'bg-critical' : a.severity === 'high' ? 'bg-brand' : 'bg-warning')} /><span className="truncate text-fg-muted">{a.title}</span></li>
              ))}
            </ul>
          </Bento>
        </div>
      </div>
    </section>
  );
}

function Bento({ icon: Icon, title, body, className, children }: { icon: typeof Users; title: string; body: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cn('surface-card group relative flex flex-col overflow-hidden p-5 transition-colors duration-500 hover:border-brand/30 sm:p-6', className)}>
      <div className="pointer-events-none absolute -right-16 -top-16 size-40 rounded-full bg-brand/0 blur-3xl transition-colors duration-500 group-hover:bg-brand/10" />
      <div className="flex items-center gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-md bg-brand/10 text-brand ring-1 ring-brand/20"><Icon className="size-[18px]" /></div>
        <h3 className="text-base font-semibold tracking-tight">{title}</h3>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-fg-muted">{body}</p>
      <div className="mt-auto">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ LIVE PREVIEW */
function LivePreview() {
  const { assessments } = useModel();
  const deliveries = useAppStore((s) => s.deliveries);
  const reports = useAppStore((s) => s.reports);
  const cat = useCategory();
  const top = useMemo(() => [...assessments].sort((a, b) => b.riskScore - a.riskScore).slice(0, 5), [assessments]);
  const pop = assessments.reduce((s, a) => s + a.community.population, 0);
  const active = deliveries.filter((d) => ['assigned', 'in_transit', 'delayed'].includes(d.status)).length;
  const crit = assessments.filter((a) => a.risk === 'critical').length;
  const pending = reports.filter((r) => r.status === 'pending').length;
  return (
    <section id="preview" className="relative py-20 sm:py-24">
      <div className="absolute left-1/2 top-1/3 -z-10 h-[500px] w-[900px] -translate-x-1/2 rounded-full bg-brand/[0.07] blur-[120px]" />
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <SectionHeading className="reveal" align="center" eyebrow="Intelligence preview" title="The command centre, at a glance" description="Rendered from the same simulated dataset that powers the dashboard. Nothing here is a screenshot." />
        <div className="reveal mt-10 overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-elevated">
          <div className="flex items-center gap-2 border-b border-line bg-card px-4 py-3">
            <span className="size-2.5 rounded-full bg-critical/70" /><span className="size-2.5 rounded-full bg-warning/70" /><span className="size-2.5 rounded-full bg-success/70" />
            <span className="mono ml-3 truncate text-[11px] text-fg-subtle">aegis / command-centre / overview</span>
            <DemoTag>Simulated</DemoTag>
          </div>
          <div className="grid grid-cols-1 gap-4 p-4 sm:p-6 lg:grid-cols-[1fr_1.3fr]">
            <div className="grid grid-cols-2 gap-3">
              {[
                { l: 'Population covered', v: fmtCompact(pop), i: Users },
                { l: 'Critical communities', v: String(crit), i: AlertTriangle, t: 'text-critical' },
                { l: 'Active deliveries', v: String(active), i: Truck },
                { l: 'Reports to verify', v: String(pending), i: ShieldCheck },
              ].map((k) => (
                <div key={k.l} className="rounded-lg border border-line bg-card p-4">
                  <k.i className={cn('size-4 text-brand', k.t)} />
                  <p className="mono mt-3 text-2xl font-bold">{k.v}</p>
                  <p className="mt-1 text-[11px] text-fg-subtle">{k.l}</p>
                </div>
              ))}
            </div>
            <div className="rounded-lg border border-line bg-card">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <p className="text-sm font-semibold">Highest-risk communities</p>
                <Link to="/dashboard/prediction" className="text-[11px] font-semibold text-brand hover:text-brand-bright">View all →</Link>
              </div>
              <ul>
                {top.map((a) => {
                  const worst = Object.values(a.forecasts).sort((x, y) => y.riskScore - x.riskScore)[0];
                  return (
                    <li key={a.community.id} className="flex items-center gap-3 border-b border-line/60 px-4 py-2.5 last:border-0">
                      <MapPin className="size-3.5 shrink-0 text-fg-subtle" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold">{a.community.name}</p>
                        <p className="text-[11px] text-fg-subtle">{cat(worst.resource).shortName} · {fmtDays(worst.daysRemaining)} cover</p>
                      </div>
                      <div className="hidden w-24 sm:block"><Meter value={a.riskScore} max={100} tone={a.risk === 'critical' ? 'critical' : a.risk === 'warning' ? 'warning' : 'success'} /></div>
                      <span className="mono w-7 text-right text-xs font-bold">{a.riskScore}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ IMPACT */
function Impact() {
  const communityCount = useAppStore((s) => s.communities.length);
  const fieldOperators = useAppStore((s) => s.operators.filter((o) => o.roleId === 'coordinator' && o.status === 'active').length);
  const stats = [
    { v: REGION_DEFS.length, suffix: '', label: 'Assam districts configured' },
    { v: communityCount, suffix: '', label: 'Service clusters at real localities' },
    { v: fieldOperators, suffix: '', label: 'Region-assigned field operators' },
    { v: 3, suffix: '', label: 'Forecast horizons (3 · 7 · 14 days)' },
  ];
  return (
    <section className="relative border-y border-line py-20">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="reveal mb-10 flex flex-wrap items-end justify-between gap-4">
          <h2 className="max-w-xl text-3xl font-bold tracking-tight sm:text-4xl">Configured for Assam</h2>
          <p className="flex items-center gap-2 text-xs text-fg-subtle"><DemoTag>Configuration</DemoTag>Counts of the configured operating area, not outcome claims.</p>
        </div>
        <div className="reveal-stagger grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4">
          {stats.map((s) => <Stat key={s.label} {...s} />)}
        </div>
      </div>
    </section>
  );
}

function Stat({ v, suffix, label, dec = 0 }: { v: number; suffix: string; label: string; dec?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const [go, setGo] = useState(reduce);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setGo(true), { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const n = useCountUp(go ? v : 0, 1600);
  return (
    <div ref={ref} className="bg-canvas p-6 sm:p-8">
      <p className="text-4xl font-extrabold tracking-tight text-fg sm:text-5xl">
        <span className="tabular-nums">{dec ? n.toFixed(dec) : fmt(n)}</span><span className="text-brand">{suffix}</span>
      </p>
      <p className="mt-2 text-sm text-fg-muted">{label}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ FINAL CTA */
function FinalCta() {
  return (
    <section className="relative overflow-hidden py-20 sm:py-28">
      <div className="absolute inset-0 -z-10 grid-bg [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]" />
      <div className="absolute left-1/2 top-1/2 -z-10 size-[600px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand/[0.12] blur-[120px]" />
      <div className="reveal mx-auto max-w-4xl px-5 text-center sm:px-8">
        <h2 className="text-[clamp(2.4rem,7vw,5.5rem)] font-extrabold leading-[0.95] tracking-[-0.04em]">
          <span className="block">Anticipate.</span>
          <span className="block text-gradient-brand">Allocate.</span>
          <span className="block">Protect.</span>
        </h2>
        <p className="mx-auto mt-6 max-w-xl text-fg-muted">Step into the command centre and run the full workflow: verify a report, confirm an allocation, complete a delivery, and watch every module respond.</p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <LinkButton to="/access" size="lg" iconRight={<ArrowRight className="size-4" />}>Enter AEGIS Command Centre</LinkButton>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ FOOTER */
function Footer() {
  const cols = [
    { title: 'Modules', links: [['Command Centre', '/dashboard'], ['Geographic Intelligence', '/dashboard/map'], ['Population Intelligence', '/dashboard/population'], ['Shortage Prediction', '/dashboard/prediction'], ['Resource Allocation', '/dashboard/allocation']] },
    { title: 'Operations', links: [['Route Monitor', '/dashboard/routes'], ['Verification Centre', '/dashboard/verification'], ['Impact Analytics', '/dashboard/analytics'], ['Reports & Exports', '/dashboard/reports'], ['Settings', '/dashboard/settings']] },
  ];
  const tech = ['React', 'TypeScript', 'Vite', 'Tailwind CSS', 'Zustand', 'React Leaflet', 'OpenStreetMap', 'Recharts', 'GSAP', 'Framer Motion', 'Lenis'];
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto grid grid-cols-1 max-w-7xl gap-10 px-5 py-14 sm:px-8 md:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-fg-muted">Adaptive Essentials &amp; Geographic Intelligence System: predictive, population-centred resource allocation for remote and underserved communities.</p>
          <p className="mt-4 text-xs text-fg-subtle">Hackathon prototype. Districts, headquarters and localities are real (OpenStreetMap); population, stock, reports, routes and river levels are simulated.</p>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <p className="eyebrow">{c.title}</p>
            <ul className="mt-4 space-y-2.5">
              {c.links.map(([l, to]) => <li key={to}><Link to={to} className="text-sm text-fg-muted transition-colors hover:text-brand">{l}</Link></li>)}
            </ul>
          </div>
        ))}
        <div>
          <p className="eyebrow">Technology</p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {tech.map((t) => <span key={t} className="rounded-sm border border-line px-2 py-1 text-[11px] text-fg-muted">{t}</span>)}
          </div>
        </div>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-5 text-xs text-fg-subtle sm:px-8">
          <span>© {new Date().getFullYear()} AEGIS prototype. Map data © OpenStreetMap contributors.</span>
          <span className="flex items-center gap-4"><span className="flex items-center gap-1.5"><Layers className="size-3.5" />One brand · One design system</span><span className="flex items-center gap-1.5"><Boxes className="size-3.5" />Backend-ready</span><span className="flex items-center gap-1.5"><Clock className="size-3.5" />Built for the last mile</span></span>
        </div>
      </div>
    </footer>
  );
}
