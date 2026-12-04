import { Database, Siren } from 'lucide-react';
import { Badge, Card, CardHeader, SourceTag, type Tone } from '@/components/common';
import { useCwc, useFeedSources, useImd, type FeedState } from '@/services/externalData';
import { timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';

const STATE: Record<FeedState, { label: string; tone: Tone }> = {
  ok: { label: 'Connected', tone: 'success' },
  error: { label: 'Error', tone: 'critical' },
  credentials_required: { label: 'Credentials required', tone: 'warning' },
  not_configured: { label: 'Not configured', tone: 'neutral' },
  unavailable: { label: 'Unavailable', tone: 'neutral' },
};
const CATEGORY_ORDER = ['weather', 'hydrology', 'gis', 'routing'];

/** Every real-world data source with its verified state, last successful fetch and the reason when unavailable. */
export function DataSourcesCard({ categories, className }: { categories?: string[]; className?: string }) {
  const { data, error, unavailable } = useFeedSources();
  const rows = (data?.sources ?? []).filter((s) => !categories || categories.includes(s.category))
    .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.feed.localeCompare(b.feed));
  return (
    <Card className={className} data-testid="data-sources">
      <CardHeader title="Data sources" subtitle="Fetched by the AEGIS server. LIVE only after real data was fetched and validated." icon={<Database className="size-4" />} />
      <ul className="divide-y divide-line px-5 py-2">
        {unavailable && <li className="py-4 text-xs text-fg-muted">Browser demo mode: no server, so no external feeds are connected. Everything on this page is SIMULATED.</li>}
        {error && <li className="py-4 text-xs text-critical">Could not load source status: {error}</li>}
        {!unavailable && !error && !data && <li className="py-4 text-xs text-fg-subtle">Loading…</li>}
        {rows.map((s) => {
          const st = STATE[s.state] ?? STATE.unavailable;
          return (
            <li key={s.feed} className="py-2.5" data-testid={`source-${s.feed}`}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 text-[13px] font-semibold text-fg">{s.provider}</p>
                {s.state === 'ok' && s.last_success_at && s.category !== 'gis' && <SourceTag source="LIVE" />}
                <Badge tone={st.tone} dot>{st.label}</Badge>
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-fg-muted">{s.message}</p>
              {(s.last_success_at || s.last_attempt_at) && (
                <p className="mt-0.5 text-[10px] text-fg-subtle">
                  {s.last_success_at ? `Last success ${timeAgo(s.last_success_at)}` : 'Never succeeded'}{s.last_attempt_at ? ` · last attempt ${timeAgo(s.last_attempt_at)}` : ''}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const CWC_TONE = { WARNING: 'warning', DANGER: 'critical', EXTREME: 'critical' } as const;
const IMD_TONE: Record<string, Tone> = { red: 'critical', orange: 'warning', yellow: 'warning', green: 'success' };

/** Authoritative warnings for the caller's districts: CWC river levels above warning and IMD district warnings. */
export function AuthoritativeWarningsCard({ regions, className }: { regions: readonly string[]; className?: string }) {
  const cwc = useCwc();
  const imd = useImd();
  if (cwc.unavailable) return null;
  const c = cwc.data;
  const mine = (c?.stations ?? []).filter((s) => s.region && regions.includes(s.region));
  const unmapped = (c?.stations ?? []).filter((s) => !s.region);
  const warnings = (imd.data?.records ?? []).filter((r) => r.kind === 'district_warning' && regions.includes(r.region));
  return (
    <Card className={className} data-testid="authoritative-warnings">
      <CardHeader title="Authoritative warnings" subtitle="Central Water Commission river levels and IMD district warnings, fetched by the server." icon={<Siren className="size-4" />}
        actions={c?.available ? <SourceTag source="LIVE" /> : undefined} />
      <div className="space-y-3 px-5 py-4 text-xs">
        <section>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">CWC flood forecasting — stations above warning level</p>
          {!c ? <p className="mt-1 text-fg-subtle">{cwc.error ? `Unavailable: ${cwc.error}` : 'Loading…'}</p>
            : !c.available ? <p className="mt-1 text-fg-muted" data-testid="cwc-unavailable">Not available: {c.message ?? 'feed has not succeeded yet'}.</p>
            : (
              <div className="mt-1 space-y-1" data-testid="cwc-summary">
                <p className={cn('font-semibold', c.nationalAboveWarning ? 'text-warning' : 'text-success')}>
                  {c.nationalAboveWarning === 0 ? 'No CWC station anywhere in India is above warning level' : `${c.nationalAboveWarning} CWC station(s) above warning level nationwide`}
                  <span className="font-normal text-fg-subtle"> · snapshot {c.snapshotAt ? timeAgo(c.snapshotAt) : 'n/a'}</span>
                </p>
                {mine.map((s) => <p key={s.station_code} className="flex items-center gap-2"><Badge tone={CWC_TONE[s.payload.status]}>{s.payload.status}</Badge><span className="mono">{s.station_code}</span>{s.region} · {s.payload.levelM} m · trend {s.payload.trend ?? 'n/a'}</p>)}
                {c.nationalAboveWarning > 0 && !mine.length && <p className="text-fg-muted">None of them is mapped to your districts{c.mappedStations ? '' : ' (no station codes are mapped yet: CWC does not publish station locations openly)'}.{unmapped.length ? ` Unmapped codes: ${unmapped.slice(0, 12).map((s) => s.station_code).join(', ')}${unmapped.length > 12 ? '…' : ''}` : ''}</p>}
                {c.nationalAboveWarning === 0 && <p className="text-fg-subtle">CWC publishes no station positions or thresholds openly, so district gauge levels are not available from CWC.</p>}
              </div>
            )}
        </section>
        <section className="border-t border-line pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">IMD district warnings &amp; heavy-rainfall alerts</p>
          {!imd.data ? <p className="mt-1 text-fg-subtle">{imd.error ? `Unavailable: ${imd.error}` : 'Loading…'}</p>
            : imd.data.state !== 'ok' ? <p className="mt-1 text-fg-muted" data-testid="imd-status"><Badge tone={STATE[imd.data.state]?.tone ?? 'neutral'}>{STATE[imd.data.state]?.label ?? imd.data.state}</Badge> <span className="ml-1">{imd.data.message}</span></p>
            : warnings.length === 0 ? <p className="mt-1 text-fg-muted">IMD returned no warning rows for your districts.</p>
            : warnings.map((w) => (
              <div key={w.region} className="mt-1.5">
                <p className="font-semibold text-fg">{w.region} <span className="font-normal text-fg-subtle">· issued {timeAgo(w.observed_at)}</span></p>
                <div className="mt-1 flex flex-wrap gap-1.5">{(w.payload.days ?? []).map((d) => <Badge key={d.day} tone={d.color ? IMD_TONE[d.color] ?? 'neutral' : 'neutral'}>D{d.day}: {d.labels.join(', ') || 'n/a'}</Badge>)}</div>
              </div>
            ))}
        </section>
      </div>
    </Card>
  );
}
