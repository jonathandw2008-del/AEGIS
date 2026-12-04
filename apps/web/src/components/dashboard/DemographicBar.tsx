import type { Community } from '@/types';
import { fmt } from '@/utils/format';

export const AGE_COLORS = { children: 'var(--color-brand)', adults: 'var(--color-fg-subtle)', elderly: 'var(--color-amber)' } as const;

export function DemographicBar({ community, showLegend = true }: { community: Pick<Community, 'ageGroups' | 'population'>; showLegend?: boolean }) {
  const { children, adults, elderly } = community.ageGroups;
  const p = community.population || 1;
  const parts = [
    { k: 'children', label: 'Children', v: children },
    { k: 'adults', label: 'Adults', v: adults },
    { k: 'elderly', label: 'Elderly', v: elderly },
  ] as const;
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-elevated">
        {parts.map((x) => <span key={x.k} title={`${x.label}: ${fmt(x.v)}`} style={{ width: `${(x.v / p) * 100}%`, background: AGE_COLORS[x.k] }} className="transition-[width] duration-700" />)}
      </div>
      {showLegend && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
          {parts.map((x) => (
            <span key={x.k} className="flex items-center gap-1.5 text-fg-muted">
              <span className="size-2 rounded-full" style={{ background: AGE_COLORS[x.k] }} />
              {x.label} <span className="mono text-fg-subtle">{Math.round((x.v / p) * 100)}%</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
