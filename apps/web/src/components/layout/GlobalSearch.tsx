import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MapPin, Route, Search, ShieldCheck, PackageCheck, CornerDownLeft } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { useCategory, useCommunityName } from '@/hooks/useModel';
import { REPORT_CATEGORY_LABELS } from '@/data/reports';
import { Popover } from './Popover';
import { cn } from '@/utils/cn';

interface Result { id: string; title: string; subtitle: string; to: string; kind: 'Community' | 'Field report' | 'Delivery' | 'Allocation' }
const kindIcon = { Community: MapPin, 'Field report': ShieldCheck, Delivery: Route, Allocation: PackageCheck };

export function GlobalSearch() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const communities = useAppStore((s) => s.communities);
  const reports = useAppStore((s) => s.reports);
  const deliveries = useAppStore((s) => s.deliveries);
  const allocations = useAppStore((s) => s.allocations);
  const { scope, canOpen } = useAuth();
  const name = useCommunityName();
  const cat = useCategory();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inputRef.current?.focus(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const results = useMemo<Result[]>(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const out: Result[] = [];
    communities.forEach((c) => {
      if (!scope.inScope(c.id)) return;
      if (`${c.name} ${c.region} ${c.id}`.toLowerCase().includes(s)) out.push({ id: c.id, kind: 'Community', title: c.name, subtitle: `${c.region} · ${c.population.toLocaleString()} people`, to: `/dashboard/map?c=${c.id}` });
    });
    reports.forEach((r) => {
      if (!scope.inScope(r.communityId)) return;
      if (`${r.id} ${r.title} ${name(r.communityId)} ${REPORT_CATEGORY_LABELS[r.category]}`.toLowerCase().includes(s)) out.push({ id: r.id, kind: 'Field report', title: `${r.id} · ${r.title}`, subtitle: `${name(r.communityId)} · ${REPORT_CATEGORY_LABELS[r.category]}`, to: canOpen('verification') ? `/dashboard/verification?r=${r.id}` : `/dashboard/map?c=${r.communityId}` });
    });
    deliveries.forEach((d) => {
      if (!scope.inScope(d.communityId)) return;
      if (`${d.id} ${name(d.communityId)} ${cat(d.resource).name}`.toLowerCase().includes(s)) out.push({ id: d.id, kind: 'Delivery', title: `${d.id} → ${name(d.communityId)}`, subtitle: `${cat(d.resource).shortName} · ${d.status.replace('_', ' ')}`, to: `/dashboard/routes?d=${d.id}` });
    });
    allocations.forEach((a) => {
      if (!scope.inScope(a.communityId)) return;
      if (a.id.toLowerCase().includes(s)) out.push({ id: a.id, kind: 'Allocation', title: a.id, subtitle: `${name(a.communityId)} · ${cat(a.resource).shortName} · ${a.status}`, to: `/dashboard/routes?d=${a.deliveryId}` });
    });
    return out.slice(0, 9);
  }, [q, communities, reports, deliveries, allocations, name, cat, scope, canOpen]);

  const go = (r: Result) => { navigate(r.to); setOpen(false); setQ(''); inputRef.current?.blur(); };

  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
      <label htmlFor="global-search" className="sr-only">Search communities, reports, deliveries</label>
      <input
        id="global-search"
        ref={inputRef}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          if (e.key === 'Enter' && results[active]) go(results[active]);
        }}
        placeholder="Search communities, reports, deliveries…"
        className="field h-9 pl-9 pr-14 text-[13px]"
        autoComplete="off"
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line-strong px-1.5 text-[10px] font-semibold text-fg-subtle sm:block">⌘K</kbd>
      <Popover open={open && q.trim().length > 0} onClose={() => setOpen(false)} align="left" className="w-full min-w-[300px]">
        {results.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-fg-subtle">No matches for “{q}”.</p>
        ) : (
          <ul className="max-h-96 overflow-y-auto p-1.5" role="listbox">
            {results.map((r, i) => {
              const Icon = kindIcon[r.kind];
              return (
                <li key={`${r.kind}-${r.id}`} role="option" aria-selected={i === active}>
                  <button type="button" onMouseEnter={() => setActive(i)} onClick={() => go(r)} className={cn('flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left', i === active && 'bg-elevated')}>
                    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-brand/10 text-brand"><Icon className="size-3.5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-fg">{r.title}</span>
                      <span className="block truncate text-[11px] text-fg-subtle">{r.kind} · {r.subtitle}</span>
                    </span>
                    {i === active && <CornerDownLeft className="size-3.5 text-fg-subtle" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Popover>
    </div>
  );
}
