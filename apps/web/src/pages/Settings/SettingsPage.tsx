import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Bell, Boxes, Building2, Calculator, Download, FastForward, Gauge, Info, Monitor, RotateCcw, Save, SlidersHorizontal, Trash2, UserRound } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, Button, Field, TextInput, Toggle, ConfirmDialog, Badge, DemoTag } from '@/components/common';
import { useAppStore, DEFAULT_THRESHOLDS } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { AGE_GROUP_KEYS, DEMOGRAPHIC_LABELS, NEED_GROUP_KEYS } from '@/data/resources';
import type { DemographicGroup, Thresholds } from '@/types';
import { downloadFile } from '@/utils/csv';
import { cn } from '@/utils/cn';
import { useAuth } from '@/hooks/useAuth';
import { RestrictedNotice } from '@/components/auth/AccessDenied';
import { AVAILABILITY_LABELS, type Availability } from '@/auth/roles';
import { SERVER_MODE } from '@/services/api';

const ALL_SECTIONS = [
  { id: 'general', label: 'General', icon: Building2, admin: true },
  { id: 'profile', label: 'User profile', icon: UserRound, admin: false },
  { id: 'display', label: 'Display', icon: Monitor, admin: false },
  { id: 'notifications', label: 'Notifications', icon: Bell, admin: false },
  { id: 'thresholds', label: 'Operational thresholds', icon: Gauge, admin: true },
  { id: 'categories', label: 'Resource categories', icon: Boxes, admin: true },
  { id: 'model', label: 'Requirement model', icon: Calculator, admin: true },
  { id: 'demo', label: 'Demo configuration', icon: SlidersHorizontal, admin: true },
];

export default function SettingsPage() {
  const { hash } = useLocation();
  const { can, role } = useAuth();
  const system = can('settings.system');
  const SECTIONS = ALL_SECTIONS.filter((x) => system || !x.admin);
  const [active, setActive] = useState('general');
  useEffect(() => {
    const id = hash.replace('#', '');
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  }, [hash]);
  useEffect(() => {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && setActive(e.target.id)), { rootMargin: '-30% 0px -60% 0px' });
    SECTIONS.forEach((s) => { const el = document.getElementById(s.id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, []);

  return (
    <>
      <PageHeader
        eyebrow={system ? 'System settings' : 'Profile & preferences'}
        title={system ? 'Settings' : 'Profile & preferences'}
        description={system ? "Settings apply to this demo session and are saved only in this browser's local storage. This is not persistent production configuration." : 'Personal display and notification preferences. System thresholds, the requirement model and demo controls are administrator-only.'}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[220px_1fr]">
        <nav className="hidden lg:block" aria-label="Settings sections">
          <ul className="sticky top-[calc(var(--topbar-height)+1.5rem)] space-y-0.5">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} className={cn('flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition-colors', active === s.id ? 'bg-brand/10 text-fg ring-1 ring-inset ring-brand/25' : 'text-fg-muted hover:bg-elevated/60 hover:text-fg')}>
                  <s.icon className={cn('size-4', active === s.id ? 'text-brand' : 'text-fg-subtle')} />{s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-4 [&>section]:scroll-mt-24">
          {system && <General />}
          <Profile />
          <Display />
          <Notifications />
          {system ? (
            <>
              <ThresholdsSection />
              <Categories />
              <Model />
              <Demo />
            </>
          ) : (
            <RestrictedNotice>
              Operational thresholds, resource categories, the requirement model and demo controls are administrator-only settings. Your {role.label.toLowerCase()} role uses the values an administrator has configured.
            </RestrictedNotice>
          )}
        </div>
      </div>
    </>
  );
}

function Section({ id, title, subtitle, icon, children, actions }: { id: string; title: string; subtitle: string; icon: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section id={id}>
      <Card>
        <CardHeader title={title} subtitle={subtitle} icon={icon} actions={actions} />
        <div className="p-5">{children}</div>
      </Card>
    </section>
  );
}

function General() {
  const prefs = useAppStore((s) => s.preferences);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const [org, setOrg] = useState(prefs.orgName);
  const err = org.trim().length < 3 ? 'Organisation name must be at least 3 characters.' : '';
  return (
    <Section id="general" title="General settings" subtitle="Workspace identity shown in reports" icon={<Building2 className="size-4" />}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Organisation / workspace name" htmlFor="org" error={err || undefined}><TextInput id="org" value={org} invalid={!!err} onChange={(e) => setOrg(e.target.value)} /></Field>
        <Field label="Time zone" htmlFor="tz" hint="Dates use your browser's locale and time zone."><select id="tz" className="field" value={prefs.timezone} onChange={(e) => setPreferences({ timezone: e.target.value })}><option>Local browser time</option><option>UTC</option></select></Field>
      </div>
      <Button className="mt-4" size="sm" icon={<Save className="size-3.5" />} disabled={!!err || org === prefs.orgName} onClick={() => { setPreferences({ orgName: org.trim() }); toast.success('General settings saved'); }}>Save</Button>
    </Section>
  );
}

function Profile() {
  const session = useAppStore((s) => s.session);
  const updateSession = useAppStore((s) => s.updateSession);
  const setAvailability = useAppStore((s) => s.setAvailability);
  const me = useAppStore((s) => s.operators.find((o) => o.id === s.session?.operatorId));
  const [name, setName] = useState(session?.name ?? '');
  const { role, scope } = useAuth();
  const err = name.trim().split(' ').filter(Boolean).length < 1 || name.trim().length < 2 ? 'Enter a display name.' : '';
  return (
    <Section id="profile" title="User profile" subtitle={SERVER_MODE ? 'Signed-in account' : 'Demo session identity'} icon={<UserRound className="size-4" />} actions={!SERVER_MODE && <DemoTag>Demo session</DemoTag>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Display name" htmlFor="pn" error={err || undefined}><TextInput id="pn" value={name} invalid={!!err} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Role" htmlFor="pr" hint={scope.global ? role.portal : `District: ${scope.zones.join(', ')}`}><TextInput id="pr" value={role.title} disabled /></Field>
        <Field label="Email" htmlFor="pe" hint="Managed by an administrator"><TextInput id="pe" value={session?.email ?? ''} disabled /></Field>
        <Field label="Availability" htmlFor="pav" hint="Visible to administrators on the operator roster">
          <select id="pav" className="field" value={me?.availability ?? 'available'} disabled={!me} onChange={(e) => { const res = setAvailability(e.target.value as Availability); if (res.ok) toast.success('Availability updated', AVAILABILITY_LABELS[e.target.value as Availability]); else toast.error('Not updated', res.error); }}>
            {(Object.keys(AVAILABILITY_LABELS) as Availability[]).map((a) => <option key={a} value={a}>{AVAILABILITY_LABELS[a]}</option>)}
          </select>
        </Field>
      </div>
      <Button className="mt-4" size="sm" icon={<Save className="size-3.5" />} disabled={!!err || name === session?.name} onClick={() => { updateSession({ name: name.trim() }); toast.success('Profile updated'); }}>Save profile</Button>
      <p className="mt-3 text-[11px] text-fg-subtle">Roles and districts are assigned by an administrator in Operators &amp; Access; you cannot change your own role.</p>
    </Section>
  );
}

function Display() {
  const prefs = useAppStore((s) => s.preferences);
  const setPreferences = useAppStore((s) => s.setPreferences);
  return (
    <Section id="display" title="Display preferences" subtitle="Applied immediately across the app" icon={<Monitor className="size-4" />}>
      <div className="divide-y divide-line">
        <Toggle checked={prefs.reduceMotion} onChange={(v) => setPreferences({ reduceMotion: v })} label="Reduce motion" description="Disables smooth scrolling, count-ups and non-essential animation. The OS reduced-motion setting is also respected." />
        <Toggle checked={prefs.compactTables} onChange={(v) => setPreferences({ compactTables: v })} label="Compact tables" description="Denser row height in all data tables." />
        <Toggle checked={prefs.showMapLabels} onChange={(v) => setPreferences({ showMapLabels: v })} label="Pin selected map label" description="Keep the selected community's name visible on the map." />
        <Toggle checked={prefs.animateRoutes} onChange={(v) => setPreferences({ animateRoutes: v })} label="Animate supply routes" description="Flowing dash animation on active delivery routes." />
      </div>
    </Section>
  );
}

function Notifications() {
  const prefs = useAppStore((s) => s.preferences);
  const setPreferences = useAppStore((s) => s.setPreferences);
  return (
    <Section id="notifications" title="Notification preferences" subtitle="Controls what appears in the notification panel" icon={<Bell className="size-4" />}>
      <div className="divide-y divide-line">
        <Toggle checked={prefs.notifyCritical} onChange={(v) => setPreferences({ notifyCritical: v })} label="Critical shortage alerts" />
        <Toggle checked={prefs.notifyReports} onChange={(v) => setPreferences({ notifyReports: v })} label="Field report activity" description="New submissions and verification outcomes" />
        <Toggle checked={prefs.notifyDeliveries} onChange={(v) => setPreferences({ notifyDeliveries: v })} label="Delivery status changes" />
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-fg-subtle"><Info className="size-3" />In-app only. No emails or push notifications are sent.</p>
    </Section>
  );
}

function ThresholdsSection() {
  const thresholds = useAppStore((s) => s.thresholds);
  const setThresholds = useAppStore((s) => s.setThresholds);
  const [t, setT] = useState<Thresholds>(thresholds);
  useEffect(() => setT(thresholds), [thresholds]);
  const errors: Partial<Record<keyof Thresholds, string>> = {};
  if (t.criticalDays < 1 || t.criticalDays > 14) errors.criticalDays = '1–14 days';
  if (t.warningDays <= t.criticalDays) errors.warningDays = 'Must exceed critical days';
  if (t.warningDays > 30) errors.warningDays = 'Max 30 days';
  if (t.targetCoverageDays < 7 || t.targetCoverageDays > 60) errors.targetCoverageDays = '7–60 days';
  if (t.forecastHorizon < 7 || t.forecastHorizon > 90) errors.forecastHorizon = '7–90 days';
  const dirty = JSON.stringify(t) !== JSON.stringify(thresholds);
  const fields: { k: keyof Thresholds; label: string; hint: string }[] = [
    { k: 'criticalDays', label: 'Critical stock level (days)', hint: 'Effective cover at or below this is fully urgent' },
    { k: 'warningDays', label: 'Warning stock level (days)', hint: 'Urgency tapers to zero at 1.5× this value' },
    { k: 'targetCoverageDays', label: 'Allocation target coverage (days)', hint: 'Allocations aim to restore this many days of stock' },
    { k: 'forecastHorizon', label: 'Default forecast horizon (days)', hint: 'Used by dashboard and prediction charts' },
  ];
  return (
    <Section id="thresholds" title="Operational thresholds" subtitle="Drive risk scoring, forecasts and allocation requirements" icon={<Gauge className="size-4" />}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {fields.map((f) => (
          <Field key={f.k} label={f.label} htmlFor={f.k} hint={f.hint} error={errors[f.k]}>
            <TextInput id={f.k} type="number" value={t[f.k]} invalid={!!errors[f.k]} onChange={(e) => setT({ ...t, [f.k]: Number(e.target.value) })} />
          </Field>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <Button size="sm" icon={<Save className="size-3.5" />} disabled={!dirty || Object.keys(errors).length > 0} onClick={() => { setThresholds(t); toast.success('Thresholds applied', 'Risk scores and recommendations recalculated.'); }}>Apply thresholds</Button>
        <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => { setThresholds(DEFAULT_THRESHOLDS); toast.info('Thresholds restored to defaults'); }}>Restore defaults</Button>
      </div>
    </Section>
  );
}

function Categories() {
  const categories = useAppStore((s) => s.categories);
  const updateCategory = useAppStore((s) => s.updateCategory);
  return (
    <Section id="categories" title="Resource categories" subtitle="Criticality weights risk scores. Disabled categories are excluded from forecasts and allocation." icon={<Boxes className="size-4" />}>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wider text-fg-subtle"><th className="py-2 text-left">Category</th><th className="py-2 text-left">Unit</th><th className="py-2 text-left">Criticality (1–5)</th><th className="py-2 text-right">Enabled</th></tr></thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.key} className="border-b border-line/60">
                <td className="py-2.5 font-medium text-fg">{c.name}</td>
                <td className="mono py-2.5 text-fg-subtle">{c.unit}</td>
                <td className="py-2.5">
                  <div className="flex gap-1" role="radiogroup" aria-label={`${c.name} criticality`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button key={n} type="button" role="radio" aria-checked={c.criticality === n} onClick={() => updateCategory(c.key, { criticality: n })} className={cn('grid size-7 place-items-center rounded text-xs font-bold transition-colors', n <= c.criticality ? 'bg-brand/20 text-brand-bright ring-1 ring-brand/30' : 'bg-elevated text-fg-subtle hover:text-fg')}>{n}</button>
                    ))}
                  </div>
                </td>
                <td className="py-2.5 text-right">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={c.enabled}
                    aria-label={`Enable ${c.name}`}
                    onClick={() => { if (c.enabled && categories.filter((x) => x.enabled).length <= 1) return toast.error('At least one category must stay enabled'); updateCategory(c.key, { enabled: !c.enabled }); }}
                    className={cn('relative inline-block h-5 w-9 rounded-full transition-colors', c.enabled ? 'bg-brand' : 'bg-elevated ring-1 ring-line-strong')}
                  >
                    <span className={cn('absolute top-0.5 size-4 rounded-full bg-fg transition-transform', c.enabled ? 'translate-x-[18px]' : 'translate-x-0.5')} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Model() {
  const coefficients = useAppStore((s) => s.coefficients);
  const categories = useAppStore((s) => s.categories);
  const setCoefficient = useAppStore((s) => s.setCoefficient);
  const resetCoefficients = useAppStore((s) => s.resetCoefficients);
  const groups: DemographicGroup[] = [...AGE_GROUP_KEYS, ...NEED_GROUP_KEYS];
  return (
    <Section
      id="model"
      title="Requirement model"
      subtitle="Per person, per day, in each category's unit. Need-group rows add to the age-group base."
      icon={<Calculator className="size-4" />}
      actions={<><Badge tone="warning">Demo assumptions</Badge><Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => { resetCoefficients(); toast.info('Coefficients restored to demo defaults'); }}>Reset</Button></>}
    >
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[760px] text-[12px]">
          <thead><tr className="text-[10px] uppercase tracking-wider text-fg-subtle"><th className="py-2 pr-2 text-left">Group</th>{categories.map((c) => <th key={c.key} className="px-1 py-2 text-right">{c.shortName}<span className="block font-normal normal-case text-fg-subtle">{c.unit}</span></th>)}</tr></thead>
          <tbody>
            {groups.map((g, i) => (
              <tr key={g} className={cn('border-t border-line/60', i === 3 && 'border-t-2 border-t-line-strong')}>
                <td className="whitespace-nowrap py-1.5 pr-2 font-medium text-fg-muted">{i >= 3 && <span className="text-brand">+ </span>}{DEMOGRAPHIC_LABELS[g]}</td>
                {categories.map((c) => (
                  <td key={c.key} className="px-1 py-1">
                    <label className="sr-only" htmlFor={`co-${g}-${c.key}`}>{DEMOGRAPHIC_LABELS[g]} {c.name}</label>
                    <input id={`co-${g}-${c.key}`} type="number" step="0.005" min={0} value={coefficients[g][c.key]} onChange={(e) => setCoefficient(g, c.key, Number(e.target.value))} className="field mono h-8 w-full min-w-[64px] px-2 py-0 text-right text-[12px]" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 flex gap-1.5 text-[11px] text-fg-subtle"><Info className="mt-px size-3 shrink-0" />Changes recalculate demand, forecasts, risk scores and recommendations live. They are illustrative assumptions, not medical or humanitarian standards.</p>
    </Section>
  );
}

function Demo() {
  const advanceDays = useAppStore((s) => s.advanceDays);
  const resetDemo = useAppStore((s) => s.resetDemo);
  const clearEvents = useAppStore((s) => s.clearEvents);
  const simulatedDays = useAppStore((s) => s.simulatedDays);
  const [confirm, setConfirm] = useState(false);
  const exportState = () => {
    const s = useAppStore.getState();
    const data = { exportedAt: new Date().toISOString(), note: 'AEGIS demo state (simulated data)', communities: s.communities, centralStock: s.centralStock, allocations: s.allocations, deliveries: s.deliveries, reports: s.reports, thresholds: s.thresholds, coefficients: s.coefficients, categories: s.categories };
    downloadFile(`aegis-demo-state-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
    toast.success('Demo state exported', 'JSON snapshot downloaded.');
  };
  return (
    <Section id="demo" title="Demo configuration" subtitle="Control the simulation for presentations" icon={<SlidersHorizontal className="size-4" />}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Action icon={<FastForward className="size-4" />} title="Advance simulation clock" desc={`Consume local stock at modelled demand. Current offset: +${simulatedDays} d.`}>
          <Button size="sm" variant="secondary" onClick={() => { advanceDays(1); toast.info('Advanced 1 day'); }}>+1 day</Button>
          <Button size="sm" variant="secondary" onClick={() => { advanceDays(7); toast.info('Advanced 7 days'); }}>+7 days</Button>
        </Action>
        <Action icon={<Download className="size-4" />} title="Export demo state" desc="Download a JSON snapshot of all current data, ready for a future backend.">
          <Button size="sm" variant="secondary" onClick={exportState}>Export JSON</Button>
        </Action>
        <Action icon={<Trash2 className="size-4" />} title="Clear notifications" desc="Empty the notification panel.">
          <Button size="sm" variant="secondary" onClick={() => { clearEvents(); toast.info('Notifications cleared'); }}>Clear</Button>
        </Action>
        <Action icon={<RotateCcw className="size-4" />} title="Reset demo" desc="Restore all data, settings and coefficients to the initial simulated state." danger>
          <Button size="sm" variant="danger" onClick={() => setConfirm(true)}>Reset demo</Button>
        </Action>
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} tone="danger" title="Reset demo data?" confirmLabel="Reset everything" message="All allocations, deliveries, verifications, population edits and settings made in this browser will be discarded. Your demo session stays signed in." onConfirm={() => { resetDemo(); toast.success('Demo reset', 'All modules restored to the initial simulated state.'); }} />
    </Section>
  );
}

function Action({ icon, title, desc, children, danger }: { icon: ReactNode; title: string; desc: string; children: ReactNode; danger?: boolean }) {
  return (
    <div className={cn('rounded-lg border p-4', danger ? 'border-critical/25 bg-critical/[0.04]' : 'border-line bg-surface')}>
      <div className="flex items-start gap-3">
        <span className={cn('grid size-8 shrink-0 place-items-center rounded-md', danger ? 'bg-critical/12 text-critical' : 'bg-brand/10 text-brand')}>{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-fg">{title}</p>
          <p className="mt-0.5 text-xs text-fg-subtle">{desc}</p>
          <div className="mt-3 flex flex-wrap gap-2">{children}</div>
        </div>
      </div>
    </div>
  );
}
