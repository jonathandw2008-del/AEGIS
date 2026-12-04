import { useId } from 'react';
import { CalendarDays } from 'lucide-react';
import { isoDate } from '@/utils/dates';

export interface DateRangeValue { from: string | null; to: string | null }

const PRESETS: { label: string; days: number | null }[] = [
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
  { label: 'Last 90 days', days: 90 },
  { label: 'Last 6 months', days: 182 },
  { label: 'All time', days: null },
];

export function DateRange({ value, onChange }: { value: DateRangeValue; onChange: (v: DateRangeValue) => void }) {
  const id = useId();
  const preset = PRESETS.find((p) => {
    if (p.days === null) return !value.from && !value.to;
    return value.from === isoDate(new Date(Date.now() - p.days * 86400000)) && !value.to;
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <CalendarDays className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
        <label htmlFor={`${id}-p`} className="sr-only">Date range preset</label>
        <select
          id={`${id}-p`}
          className="field h-9 cursor-pointer py-0 pl-8 text-[13px]"
          value={preset?.label ?? 'Custom'}
          onChange={(e) => {
            const p = PRESETS.find((x) => x.label === e.target.value);
            if (!p) return;
            onChange(p.days === null ? { from: null, to: null } : { from: isoDate(new Date(Date.now() - p.days * 86400000)), to: null });
          }}
        >
          {PRESETS.map((p) => <option key={p.label}>{p.label}</option>)}
          {!preset && <option>Custom</option>}
        </select>
      </div>
      <label htmlFor={`${id}-f`} className="sr-only">From date</label>
      <input id={`${id}-f`} type="date" className="field h-9 w-[140px] py-0 text-[13px]" value={value.from ?? ''} max={value.to ?? undefined} onChange={(e) => onChange({ ...value, from: e.target.value || null })} />
      <span className="text-xs text-fg-subtle">to</span>
      <label htmlFor={`${id}-t`} className="sr-only">To date</label>
      <input id={`${id}-t`} type="date" className="field h-9 w-[140px] py-0 text-[13px]" value={value.to ?? ''} min={value.from ?? undefined} onChange={(e) => onChange({ ...value, to: e.target.value || null })} />
    </div>
  );
}
