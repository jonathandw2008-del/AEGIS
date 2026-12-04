import { motion } from 'framer-motion';
import { useId, type ReactNode } from 'react';
import { cn } from '@/utils/cn';

export function Tabs<V extends string>({ value, onChange, tabs, className }: { value: V; onChange: (v: V) => void; tabs: { value: V; label: ReactNode; count?: number }[]; className?: string }) {
  const id = useId();
  return (
    <div role="tablist" className={cn('inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-md bg-surface p-1 ring-1 ring-line', className)}>
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(t.value)}
            className={cn('relative flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-xs font-semibold transition-colors', active ? 'text-fg' : 'text-fg-subtle hover:text-fg-muted')}
          >
            {active && <motion.span layoutId={`tab-${id}`} className="absolute inset-0 rounded-[7px] bg-elevated ring-1 ring-line-strong" transition={{ type: 'spring', duration: 0.4, bounce: 0.15 }} />}
            <span className="relative">{t.label}</span>
            {t.count !== undefined && <span className={cn('relative rounded-full px-1.5 text-[10px] tabular-nums', active ? 'bg-brand/15 text-brand' : 'bg-elevated text-fg-subtle')}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
