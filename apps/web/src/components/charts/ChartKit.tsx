import type { ReactElement, ReactNode } from 'react';
import { ResponsiveContainer } from 'recharts';
import { Card, CardHeader } from '@/components/common';
import { C } from '@/utils/tokens';
import { cn } from '@/utils/cn';

/** Shared chart container: one visual treatment for every chart in AEGIS. */
export function ChartCard({ title, subtitle, icon, actions, height = 260, children, className, footer }: { title: ReactNode; subtitle?: ReactNode; icon?: ReactNode; actions?: ReactNode; height?: number; children: ReactNode; className?: string; footer?: ReactNode }) {
  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader title={title} subtitle={subtitle} icon={icon} actions={actions} />
      <div className="min-w-0 px-2 pb-4 pt-4 sm:px-3" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">{children as ReactElement}</ResponsiveContainer>
      </div>
      {footer && <div className="border-t border-line px-5 py-3 text-[11px] text-fg-subtle">{footer}</div>}
    </Card>
  );
}

interface TooltipEntry { name?: string | number; value?: number | string; color?: string; dataKey?: string | number; payload?: Record<string, unknown> }

export function ChartTooltip({ active, payload, label, unit, formatter }: { active?: boolean; payload?: TooltipEntry[]; label?: string | number; unit?: string; formatter?: (v: number, name: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line-strong bg-elevated/95 px-3 py-2 text-xs shadow-elevated backdrop-blur">
      {label !== undefined && label !== '' && <p className="mb-1.5 font-semibold text-fg">{label}</p>}
      <ul className="space-y-1">
        {payload.map((p, i) => (
          <li key={i} className="flex items-center gap-2 text-fg-muted">
            <span className="size-2 rounded-full" style={{ background: p.color }} />
            <span className="flex-1">{p.name}</span>
            <span className="font-semibold tabular-nums text-fg">
              {typeof p.value === 'number' ? (formatter ? formatter(p.value, String(p.name)) : p.value.toLocaleString(undefined, { maximumFractionDigits: 1 })) : p.value}
              {unit ? ` ${unit}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const axisProps = {
  stroke: 'transparent',
  tickLine: false,
  axisLine: false,
  tick: { fill: 'var(--color-fg-subtle)', fontSize: 11 },
} as const;

export const gridProps = { strokeDasharray: '3 6', vertical: false, stroke: 'var(--color-line)' } as const;
export const cursorStyle = { fill: 'rgba(255,255,255,0.03)' };
export const lineCursor = { stroke: 'var(--color-line-strong)', strokeWidth: 1 };

export function riskColor(risk: 'critical' | 'warning' | 'stable') {
  return risk === 'critical' ? C.critical : risk === 'warning' ? C.warning : C.success;
}

export function GradientDefs({ id, color }: { id: string; color: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={color} stopOpacity={0.35} />
        <stop offset="100%" stopColor={color} stopOpacity={0} />
      </linearGradient>
    </defs>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5 text-[11px] text-fg-muted">
          <span className={cn('h-0.5 w-3.5 rounded', i.dashed && 'border-t border-dashed bg-transparent')} style={i.dashed ? { borderColor: i.color } : { background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}
