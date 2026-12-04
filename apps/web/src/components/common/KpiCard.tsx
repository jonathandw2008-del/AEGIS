import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useCountUp } from '@/hooks/useCountUp';
import { cn } from '@/utils/cn';
import { fmt } from '@/utils/format';
import { toneSoft, toneText, type Tone } from './tone';

export interface KpiCardProps {
  label: string;
  value: number;
  format?: (n: number) => string;
  icon: ReactNode;
  tone?: Tone;
  hint?: ReactNode;
  to?: string;
  index?: number;
}

export function KpiCard({ label, value, format = fmt, icon, tone = 'brand', hint, to, index = 0 }: KpiCardProps) {
  const v = useCountUp(value);
  const navigate = useNavigate();
  const Comp = to ? motion.button : motion.div;
  return (
    <Comp
      type={to ? 'button' : undefined}
      onClick={to ? () => navigate(to) : undefined}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        'surface-card group relative w-full overflow-hidden p-4 text-left',
        to && 'cursor-pointer transition-[border-color,box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:border-brand/35 hover:shadow-glow-soft',
      )}
    >
      <div className="pointer-events-none absolute -right-8 -top-8 size-24 rounded-full bg-brand/5 blur-2xl transition-opacity group-hover:bg-brand/10" />
      <div className="flex items-center justify-between">
        <span className={cn('grid size-8 place-items-center rounded-md ring-1 ring-inset', toneSoft[tone])}>{icon}</span>
        {to && <ArrowUpRight className="size-4 text-fg-subtle transition-colors group-hover:text-brand" />}
      </div>
      <div className="mt-4 text-[26px] font-bold leading-none tracking-tight text-fg tabular-nums">{format(v)}</div>
      <div className="mt-1.5 text-xs font-medium text-fg-muted">{label}</div>
      {hint && <div className={cn('mt-2 text-[11px] font-medium', toneText[tone === 'brand' ? 'neutral' : tone])}>{hint}</div>}
    </Comp>
  );
}
