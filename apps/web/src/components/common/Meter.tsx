import { cn } from '@/utils/cn';
import { toneBg, type Tone } from './tone';

export function Meter({ value, max = 1, tone = 'brand', className, label }: { value: number; max?: number; tone?: Tone; className?: string; label?: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-elevated', className)} role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cn('h-full rounded-full transition-[width] duration-700 ease-out-expo', toneBg[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function ScoreRing({ score, size = 56, tone = 'brand', label }: { score: number; size?: number; tone?: Tone; label?: string }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const color = { brand: 'var(--color-brand)', critical: 'var(--color-critical)', warning: 'var(--color-warning)', success: 'var(--color-success)', info: 'var(--color-info)', neutral: 'var(--color-fg-subtle)' }[tone];
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }} aria-label={label ?? `Score ${score}`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={4} style={{ stroke: 'var(--color-elevated)' }} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={4} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, score) / 100)} style={{ stroke: color, transition: 'stroke-dashoffset .8s cubic-bezier(.16,1,.3,1)' }} />
      </svg>
      <span className="absolute text-sm font-bold tabular-nums text-fg">{Math.round(score)}</span>
    </div>
  );
}
