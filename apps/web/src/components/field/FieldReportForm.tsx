import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Camera, FileText, MapPin, Trash2, WifiOff } from 'lucide-react';
import { useAppStore, isOnline } from '@/store/useAppStore';
import { useAuth } from '@/hooks/useAuth';
import { Field, TextInput, Button, Badge } from '@/components/common';
import { toast } from '@/store/useToastStore';
import { REPORT_CATEGORY_LABELS } from '@/data/reports';
import { RIVER_GAUGES } from '@/data/environment';
import { roadNetwork } from '@/services/environmentService';
import type { Evidence, FieldReport, ReportLocation, Priority, ReportCategory, ReportPayload, ResourceKey, RoadStatus } from '@/types';
import { fmt } from '@/utils/format';
import { SERVER_MODE } from '@/services/api';
import { queueEvidence } from '@/services/evidenceUpload';
import { inRegion } from '@aegis/core/services/locationService';

const SOURCES = ['Field Officer', 'Community Health Worker', 'Village Council', 'SMS Hotline', 'Partner Relief Organisation', 'Drone survey'];
const ORDER: ReportCategory[] = ['inventory_update', 'stock_damage', 'supply_receipt', 'population_change', 'resource_requirement', 'infrastructure', 'accessibility', 'weather_observation', 'flood', 'food_shortage', 'water_shortage', 'medical_emergency', 'delivery_failure'];
const RESOURCE_CATS: ReportCategory[] = ['inventory_update', 'stock_damage', 'supply_receipt', 'resource_requirement', 'food_shortage', 'water_shortage', 'medical_emergency', 'delivery_failure'];
const ROAD_CATS: ReportCategory[] = ['infrastructure', 'accessibility', 'flood'];
const STOCK_CATS: ReportCategory[] = ['stock_damage', 'supply_receipt'];

interface Form {
  communityId: string; category: ReportCategory; resource: ResourceKey | ''; title: string; description: string; source: string; priority: Priority; confidence: number;
  quantity: string; cause: 'damaged' | 'expired' | 'lost'; populationDelta: string; roadId: string; roadStatus: RoadStatus | ''; bridgeDamaged: boolean; gaugeId: string; waterRise: string;
  rain: string; temp: string; wind: string; vis: string;
}

/** Downscale an image to a small JPEG thumbnail so it can be stored offline. */
async function thumbnail(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 240 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * k); canvas.height = Math.round(img.height * k);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } finally { URL.revokeObjectURL(url); }
}

export function FieldReportForm({ onSubmitted, compact }: { onSubmitted?: (r: FieldReport) => void; compact?: boolean }) {
  const allCommunities = useAppStore((s) => s.communities);
  const { scope } = useAuth();
  // Coordinators report only for communities in their assigned zones.
  const reportable = useMemo(() => allCommunities.filter((c) => scope.inScope(c.id)), [allCommunities, scope]);
  const communities = allCommunities;
  const categories = useAppStore((s) => s.categories);
  const session = useAppStore((s) => s.session);
  const online = useAppStore((s) => isOnline(s));
  const submitReport = useAppStore((s) => s.submitReport);
  const blank = (): Form => ({
    communityId: reportable[0]?.id ?? communities[0].id, category: 'inventory_update', resource: 'food', title: '', description: '', source: 'Field Officer', priority: 'medium', confidence: 70,
    quantity: '', cause: 'damaged', populationDelta: '', roadId: '', roadStatus: '', bridgeDamaged: false, gaugeId: '', waterRise: '', rain: '', temp: '', wind: '', vis: '',
  });
  const [form, setForm] = useState<Form>(blank);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const community = communities.find((c) => c.id === form.communityId)!;
  const roads = useMemo(() => roadNetwork(communities).filter((r) => r.communityId === form.communityId), [communities, form.communityId]);
  const gauges = RIVER_GAUGES.filter((g) => g.communityIds.includes(form.communityId));
  const cat = form.category;
  const needsResource = RESOURCE_CATS.includes(cat);
  const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

  const errs: Partial<Record<keyof Form, string>> = {};
  if (form.title.trim().length < 6) errs.title = 'Title must be at least 6 characters.';
  if (form.description.trim().length < 15) errs.description = 'Describe the situation (15+ characters).';
  if (needsResource && !form.resource) errs.resource = 'Select the resource.';
  if (cat === 'inventory_update' || cat === 'resource_requirement') {
    const q = num(form.quantity);
    if (!Number.isFinite(q) || q < 0) errs.quantity = 'Enter a quantity of 0 or more.';
    else if (cat === 'resource_requirement' && q === 0) errs.quantity = 'Requirement must be greater than zero.';
  }
  if (STOCK_CATS.includes(cat)) {
    const q = num(form.quantity);
    const onHand = form.resource ? community.inventory[form.resource as ResourceKey] : 0;
    if (!Number.isInteger(q) || q <= 0) errs.quantity = 'Enter a whole quantity greater than zero.';
    else if (cat === 'stock_damage' && q > onHand) errs.quantity = `System shows only ${fmt(onHand)} on hand — check the figure.`;
  }
  if (cat === 'population_change') {
    const d = num(form.populationDelta);
    if (!Number.isInteger(d) || d === 0) errs.populationDelta = 'Enter a whole, non-zero number (negative for departures).';
    else if (d < 0 && -d >= community.population) errs.populationDelta = `Cannot remove ${fmt(-d)} from a population of ${fmt(community.population)}.`;
    else if (Math.abs(d) > community.population * 2) errs.populationDelta = 'Change looks implausibly large — check the figure.';
  }
  if ((cat === 'infrastructure' || cat === 'accessibility') && !form.roadId) errs.roadId = 'Select the affected road.';
  if ((cat === 'infrastructure' || cat === 'accessibility') && form.roadId && !form.roadStatus && !form.bridgeDamaged) errs.roadStatus = 'Set the observed road status.';
  if (cat === 'flood') {
    const r = num(form.waterRise);
    if (!form.gaugeId && !form.roadId) errs.gaugeId = 'Select a river gauge or affected road.';
    if (form.waterRise && (!Number.isFinite(r) || r < 0 || r > 6)) errs.waterRise = 'Rise must be between 0 and 6 m.';
  }
  if (cat === 'weather_observation') {
    const checks: [keyof Form, number, number, string][] = [['rain', 0, 500, 'Rainfall 0–500 mm'], ['temp', -50, 55, 'Temperature −50–55 °C'], ['wind', 0, 250, 'Wind 0–250 km/h'], ['vis', 0, 50, 'Visibility 0–50 km']];
    checks.forEach(([k, lo, hi, msg]) => { const v = num(form[k] as string); if (!Number.isFinite(v) || v < lo || v > hi) errs[k] = msg; });
  }
  const invalid = Object.keys(errs).length > 0;
  const err = (k: keyof Form) => (touched ? errs[k] : undefined);

  /** Server mode: original files, uploaded to evidence storage during sync. */
  const files_ = useRef(new Map<string, File>());
  const addFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, 4);
    e.target.value = '';
    for (const f of files) {
      const isImg = f.type.startsWith('image/');
      if (f.size > 15 * 1024 * 1024) { toast.error('File too large', `${f.name} exceeds 15 MB.`); continue; }
      const thumb = isImg ? await thumbnail(f).catch(() => undefined) : undefined;
      const id = `EV-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      files_.current.set(id, f);
      setEvidence((ev) => [...ev, { id, kind: isImg ? 'photo' : 'document', label: f.name, thumbnail: thumb, sizeKb: Math.round(f.size / 1024) }]);
    }
  };
  // Real device GPS only. If the device gives no fix, the report carries no position and is shown at its locality.
  const [location, setLocation] = useState<ReportLocation | null>(null);
  const [locating, setLocating] = useState(false);
  const addGeotag = () => {
    if (location || locating) return;
    if (!('geolocation' in navigator)) { toast.error('GPS unavailable', 'This device does not provide a location. The report will be placed at its locality.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const loc: ReportLocation = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6), accuracyM: Math.round(pos.coords.accuracy), capturedAt: new Date(pos.timestamp || Date.now()).toISOString(), source: 'device_gps' };
        setLocation(loc);
        const inside = inRegion(community.region, [loc.lat, loc.lng]);
        if (!inside) toast.error('Outside the district', `The device position is outside ${community.region}. It will be attached but marked unverified.`);
      },
      (err) => { setLocating(false); toast.error('No GPS fix', err.code === err.PERMISSION_DENIED ? 'Location permission was denied. The report will be placed at its locality.' : 'The device could not determine a position. The report will be placed at its locality.'); },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  };

  const submit = () => {
    setTouched(true);
    if (invalid) { toast.error('Check the form', 'Some fields need attention.'); return; }
    setBusy(true);
    const payload: ReportPayload = {};
    if (cat === 'inventory_update' && form.resource) payload.inventory = { resource: form.resource, quantity: Math.round(num(form.quantity)) };
    if (cat === 'resource_requirement' && form.resource) payload.requirement = { resource: form.resource, quantity: Math.round(num(form.quantity)) };
    if (cat === 'stock_damage' && form.resource) payload.stockAdjustment = { resource: form.resource, delta: -Math.round(num(form.quantity)), cause: form.cause };
    if (cat === 'supply_receipt' && form.resource) payload.stockAdjustment = { resource: form.resource, delta: Math.round(num(form.quantity)), cause: 'received' };
    if (cat === 'population_change') payload.populationDelta = Math.round(num(form.populationDelta));
    if (ROAD_CATS.includes(cat) && form.roadId) { payload.roadId = form.roadId; if (form.roadStatus) payload.roadStatus = form.roadStatus; if (form.bridgeDamaged) payload.bridgeDamaged = true; }
    if (cat === 'flood') { if (form.gaugeId) payload.gaugeId = form.gaugeId; if (form.waterRise) payload.waterLevelRiseM = num(form.waterRise); if (form.roadId && !form.roadStatus) payload.roadStatus = 'closed'; }
    if (cat === 'weather_observation') payload.weather = { rainfallMm: num(form.rain), tempC: num(form.temp), windKph: num(form.wind), visibilityKm: num(form.vis) };
    // Server mode: keep the original files (IndexedDB) so they upload with the next sync — works offline too.
    if (SERVER_MODE) for (const e of evidence) { const f = files_.current.get(e.id); if (f) void queueEvidence(e.id, form.communityId, f); }
    const r = submitReport({
      communityId: form.communityId, category: cat, resource: needsResource && form.resource ? form.resource : null, title: form.title.trim(), description: form.description.trim(),
      source: form.source === 'Field Officer' && session ? `Field Officer · ${session.name}` : form.source, priority: form.priority, confidence: form.confidence, evidence, payload,
      ...(location ? { location } : {}),
    });
    if (!r) { setBusy(false); return; }
    toast.success(`Report ${r.id} ${online ? 'submitted' : 'saved offline'}`, online ? 'Added to the verification queue. It affects decisions only after verification.' : 'Queued with a timestamp; it will sync when connectivity returns.');
    setForm((f) => ({ ...blank(), communityId: f.communityId, category: f.category, source: f.source }));
    setEvidence([]);
    setLocation(null);
    files_.current.clear();
    setTouched(false);
    setBusy(false);
    onSubmitted?.(r);
  };

  const grid = compact ? 'grid grid-cols-1 gap-4 sm:grid-cols-2' : 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3';
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate className="space-y-5">
      {!online && <p className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/[0.07] px-3 py-2 text-xs text-warning"><WifiOff className="size-3.5" />Offline: the report is stored locally with a timestamp and queued for sync.</p>}
      <div className={grid}>
        <Field label="Report type" htmlFor="fr-cat"><select id="fr-cat" className="field" value={cat} onChange={(e) => set('category', e.target.value as ReportCategory)}>{ORDER.map((k) => <option key={k} value={k}>{REPORT_CATEGORY_LABELS[k]}</option>)}</select></Field>
        <Field label="Location" htmlFor="fr-c"><select id="fr-c" className="field" value={form.communityId} onChange={(e) => setForm((f) => ({ ...f, communityId: e.target.value, roadId: '', gaugeId: '' }))}>{reportable.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.region}</option>)}</select></Field>
        <Field label="Source" htmlFor="fr-s"><select id="fr-s" className="field" value={form.source} onChange={(e) => set('source', e.target.value)}>{SOURCES.map((s) => <option key={s}>{s}</option>)}</select></Field>

        {needsResource && (
          <Field label="Resource" htmlFor="fr-r" error={err('resource')}><select id="fr-r" className="field" value={form.resource} onChange={(e) => set('resource', e.target.value as ResourceKey | '')}><option value="">Select…</option>{categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}</select></Field>
        )}
        {(cat === 'inventory_update' || cat === 'resource_requirement') && (
          <Field label={cat === 'inventory_update' ? 'Counted stock on hand' : 'Additional quantity required'} htmlFor="fr-q" error={err('quantity')} hint={form.resource ? `${categories.find((c) => c.key === form.resource)?.unit}${cat === 'inventory_update' ? ` · system shows ${fmt(community.inventory[form.resource as ResourceKey])}` : ''}` : undefined}>
            <TextInput id="fr-q" inputMode="numeric" value={form.quantity} invalid={!!err('quantity')} onChange={(e) => set('quantity', e.target.value)} placeholder="0" />
          </Field>
        )}
        {STOCK_CATS.includes(cat) && (
          <Field label={cat === 'stock_damage' ? 'Quantity damaged / expired / lost' : 'Quantity received'} htmlFor="fr-q" error={err('quantity')} hint={form.resource ? `${categories.find((c) => c.key === form.resource)?.unit} · system shows ${fmt(community.inventory[form.resource as ResourceKey])} on hand · applied after administrator verification` : undefined}>
            <TextInput id="fr-q" inputMode="numeric" value={form.quantity} invalid={!!err('quantity')} onChange={(e) => set('quantity', e.target.value)} placeholder="0" />
          </Field>
        )}
        {cat === 'stock_damage' && (
          <Field label="Cause" htmlFor="fr-cause"><select id="fr-cause" className="field" value={form.cause} onChange={(e) => set('cause', e.target.value as Form['cause'])}><option value="damaged">Damaged</option><option value="expired">Expired</option><option value="lost">Lost / missing</option></select></Field>
        )}
        {cat === 'population_change' && (
          <Field label="Change in population" htmlFor="fr-p" error={err('populationDelta')} hint={`Current ${fmt(community.population)} · negative for departures`}>
            <TextInput id="fr-p" inputMode="numeric" value={form.populationDelta} invalid={!!err('populationDelta')} onChange={(e) => set('populationDelta', e.target.value)} placeholder="+120" />
          </Field>
        )}
        {ROAD_CATS.includes(cat) && (
          <>
            <Field label="Affected road / corridor" htmlFor="fr-road" error={err('roadId')}><select id="fr-road" className="field" value={form.roadId} onChange={(e) => set('roadId', e.target.value)}><option value="">{cat === 'flood' ? 'None / unknown' : 'Select…'}</option>{roads.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.kind})</option>)}</select></Field>
            <Field label="Observed status" htmlFor="fr-rs" error={err('roadStatus')}><select id="fr-rs" className="field" value={form.roadStatus} onChange={(e) => set('roadStatus', e.target.value as RoadStatus | '')}><option value="">{cat === 'flood' ? 'Closed (default for floods)' : 'Select…'}</option><option value="open">Open</option><option value="restricted">Restricted</option><option value="closed">Closed</option></select></Field>
            {roads.find((r) => r.id === form.roadId)?.bridge && (
              <label className="flex items-center gap-2 self-end pb-2.5 text-[13px] text-fg-muted"><input type="checkbox" checked={form.bridgeDamaged} onChange={(e) => set('bridgeDamaged', e.target.checked)} />Bridge damaged / unsafe</label>
            )}
          </>
        )}
        {cat === 'flood' && (
          <>
            <Field label="River gauge" htmlFor="fr-g" error={err('gaugeId')}><select id="fr-g" className="field" value={form.gaugeId} onChange={(e) => set('gaugeId', e.target.value)}><option value="">{gauges.length ? 'Select…' : 'No gauge for this post'}</option>{gauges.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
            <Field label="Observed rise (m)" htmlFor="fr-w" error={err('waterRise')}><TextInput id="fr-w" inputMode="decimal" value={form.waterRise} invalid={!!err('waterRise')} onChange={(e) => set('waterRise', e.target.value)} placeholder="0.8" /></Field>
          </>
        )}
        {cat === 'weather_observation' && (
          <>
            <Field label="Rainfall (mm, 24 h)" htmlFor="fr-rain" error={err('rain')}><TextInput id="fr-rain" inputMode="decimal" value={form.rain} invalid={!!err('rain')} onChange={(e) => set('rain', e.target.value)} /></Field>
            <Field label="Temperature (°C)" htmlFor="fr-temp" error={err('temp')}><TextInput id="fr-temp" inputMode="decimal" value={form.temp} invalid={!!err('temp')} onChange={(e) => set('temp', e.target.value)} /></Field>
            <Field label="Wind (km/h)" htmlFor="fr-wind" error={err('wind')}><TextInput id="fr-wind" inputMode="decimal" value={form.wind} invalid={!!err('wind')} onChange={(e) => set('wind', e.target.value)} /></Field>
            <Field label="Visibility (km)" htmlFor="fr-vis" error={err('vis')}><TextInput id="fr-vis" inputMode="decimal" value={form.vis} invalid={!!err('vis')} onChange={(e) => set('vis', e.target.value)} /></Field>
          </>
        )}

        <Field label="Title" htmlFor="fr-t" className="sm:col-span-2 xl:col-span-3" error={err('title')}><TextInput id="fr-t" value={form.title} invalid={!!err('title')} onChange={(e) => set('title', e.target.value)} placeholder="Short summary of the situation" /></Field>
        <Field label="Description" htmlFor="fr-d" className="sm:col-span-2 xl:col-span-3" error={err('description')}><textarea id="fr-d" className="field min-h-24" aria-invalid={!!err('description') || undefined} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="What was observed, how many people are affected, since when…" /></Field>
        <Field label="Priority" htmlFor="fr-pr"><select id="fr-pr" className="field" value={form.priority} onChange={(e) => set('priority', e.target.value as Priority)}>{['critical', 'high', 'medium', 'low'].map((p) => <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>)}</select></Field>
        <Field label={`Source confidence (illustrative): ${form.confidence}`} htmlFor="fr-conf"><input id="fr-conf" type="range" min={0} max={100} value={form.confidence} onChange={(e) => set('confidence', Number(e.target.value))} className="w-full accent-[var(--color-brand)]" /></Field>
      </div>

      <fieldset>
        <legend className="mb-2 text-xs font-semibold text-fg-muted">Evidence <span className="font-normal text-fg-subtle">· images are downscaled and stored locally</span></legend>
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={addFiles} aria-label="Attach evidence files" />
          <Button type="button" size="sm" variant="secondary" onClick={() => fileRef.current?.click()}><Camera className="size-3.5" />Attach photo / file</Button>
          <Button type="button" size="sm" variant="secondary" onClick={addGeotag} disabled={!!location} loading={locating} data-testid="fr-gps"><MapPin className="size-3.5" />Attach device GPS</Button>
        </div>
        {location && (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-muted" data-testid="fr-gps-fix">
            <MapPin className="size-3.5 text-success" />Device GPS {location.lat.toFixed(5)}, {location.lng.toFixed(5)}{location.accuracyM !== undefined ? ` ±${location.accuracyM} m` : ''}
            <Badge tone={inRegion(community.region, [location.lat, location.lng]) ? 'success' : 'warning'}>{inRegion(community.region, [location.lat, location.lng]) ? `inside ${community.region}` : 'outside district · unverified'}</Badge>
            <button type="button" className="text-fg-subtle hover:text-critical" aria-label="Remove GPS position" onClick={() => setLocation(null)}><Trash2 className="size-3.5" /></button>
          </p>
        )}
        {evidence.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {evidence.map((e) => (
              <li key={e.id} className="flex items-center gap-2 rounded-md border border-line bg-surface py-1 pl-1 pr-2 text-xs text-fg-muted">
                {e.thumbnail ? <img src={e.thumbnail} alt="" className="size-8 rounded object-cover" /> : <span className="grid size-8 place-items-center rounded bg-elevated">{e.kind === 'gps' ? <MapPin className="size-3.5" /> : <FileText className="size-3.5" />}</span>}
                <span className="max-w-[180px] truncate">{e.label}</span>
                {e.sizeKb !== undefined && <Badge>{e.sizeKb} KB</Badge>}
                <button type="button" aria-label={`Remove ${e.label}`} className="text-fg-subtle hover:text-critical" onClick={() => setEvidence((ev) => ev.filter((x) => x.id !== e.id))}><Trash2 className="size-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-[11px] text-fg-subtle">Reports never change data directly. A verifier must confirm them first; verified inventory, population, road and flood reports then update every module.</p>
        <Button type="submit" disabled={busy}>{online ? 'Submit report' : 'Save offline & queue'}</Button>
      </div>
    </form>
  );
}
