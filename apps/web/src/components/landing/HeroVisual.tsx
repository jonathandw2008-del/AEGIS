import { useMemo, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Activity, AlertTriangle, Truck, Users } from 'lucide-react';
import { mulberry32 } from '@/utils/random';

/** Stylised geospatial scene: contour terrain, remote sites, animated supply routes. Pure SVG. */
const W = 800;
const H = 620;
const HUB = { x: 400, y: 330 };
const SITES = [
  { x: 170, y: 150, s: 'critical' }, { x: 300, y: 95, s: 'stable' }, { x: 560, y: 120, s: 'warning' },
  { x: 680, y: 240, s: 'critical' }, { x: 640, y: 450, s: 'stable' }, { x: 470, y: 530, s: 'warning' },
  { x: 230, y: 490, s: 'stable' }, { x: 110, y: 330, s: 'warning' }, { x: 300, y: 270, s: 'stable' },
] as const;
const color = { critical: 'var(--color-critical)', warning: 'var(--color-warning)', stable: 'var(--color-success)' };

function contour(cx: number, cy: number, r: number, seed: number) {
  const rand = mulberry32(seed);
  const n = 48;
  const amps = [rand() * 0.18, rand() * 0.12, rand() * 0.08];
  const ph = [rand() * 6, rand() * 6, rand() * 6];
  let d = '';
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + amps[0] * Math.sin(a * 2 + ph[0]) + amps[1] * Math.sin(a * 3 + ph[1]) + amps[2] * Math.sin(a * 5 + ph[2]);
    const x = cx + Math.cos(a) * r * k * 1.25;
    const y = cy + Math.sin(a) * r * k * 0.8;
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d + 'Z';
}

export function HeroVisual() {
  const contours = useMemo(() => {
    const out: { d: string; o: number }[] = [];
    [[250, 220, 1], [560, 400, 7], [620, 160, 13]].forEach(([cx, cy, seed]) => {
      for (let i = 1; i <= 8; i++) out.push({ d: contour(cx, cy, i * 26, seed * 10 + i), o: 0.05 + (8 - i) * 0.012 });
    });
    return out;
  }, []);

  const routes = SITES.map((s, i) => {
    const mx = (HUB.x + s.x) / 2 + (i % 2 ? 40 : -40);
    const my = (HUB.y + s.y) / 2 + (i % 3 ? -30 : 30);
    return `M${HUB.x},${HUB.y} Q${mx},${my} ${s.x},${s.y}`;
  });

  return (
    <div className="relative mx-auto aspect-[800/620] w-full max-w-[760px]">
      <div className="absolute inset-[8%] rounded-full bg-brand/10 blur-[90px]" />
      <svg viewBox={`0 0 ${W} ${H}`} className="relative h-full w-full" aria-hidden>
        <defs>
          <radialGradient id="hv-fade" cx="50%" cy="50%" r="55%">
            <stop offset="60%" stopColor="#fff" />
            <stop offset="100%" stopColor="#000" />
          </radialGradient>
          <mask id="hv-mask"><rect width={W} height={H} fill="url(#hv-fade)" /></mask>
          <linearGradient id="hv-route" x1="0" x2="1">
            <stop offset="0%" stopColor="var(--color-brand)" stopOpacity="0.15" />
            <stop offset="100%" stopColor="var(--color-brand-bright)" stopOpacity="0.95" />
          </linearGradient>
        </defs>
        <g mask="url(#hv-mask)">
          {Array.from({ length: 17 }).map((_, i) => <line key={`v${i}`} x1={i * 50} y1={0} x2={i * 50} y2={H} stroke="rgba(255,255,255,0.04)" />)}
          {Array.from({ length: 13 }).map((_, i) => <line key={`h${i}`} x1={0} y1={i * 50} x2={W} y2={i * 50} stroke="rgba(255,255,255,0.04)" />)}
          {contours.map((c, i) => <path key={i} d={c.d} fill="none" stroke="var(--color-brand)" strokeOpacity={c.o} strokeWidth={1} />)}
        </g>

        {routes.map((d, i) => (
          <g key={i}>
            <path d={d} fill="none" stroke="var(--color-brand)" strokeOpacity={0.12} strokeWidth={6} />
            <motion.path
              d={d}
              fill="none"
              stroke="url(#hv-route)"
              strokeWidth={1.6}
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ delay: 0.6 + i * 0.12, duration: 1.4, ease: [0.65, 0, 0.35, 1] }}
            />
            <path d={d} fill="none" stroke="var(--color-amber)" strokeWidth={2} strokeDasharray="2 22" className="aegis-route-anim" style={{ animationDuration: `${1.6 + (i % 3) * 0.5}s` }} />
          </g>
        ))}

        {SITES.map((s, i) => (
          <motion.g key={i} initial={{ opacity: 0, scale: 0 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 1 + i * 0.08, type: 'spring', bounce: 0.4 }} style={{ transformOrigin: `${s.x}px ${s.y}px` }}>
            {s.s === 'critical' && (
              <circle cx={s.x} cy={s.y} r={8} fill="none" stroke={color[s.s]} strokeWidth={1.5}>
                <animate attributeName="r" from="8" to="26" dur="2s" repeatCount="indefinite" />
                <animate attributeName="opacity" from="0.9" to="0" dur="2s" repeatCount="indefinite" />
              </circle>
            )}
            <circle cx={s.x} cy={s.y} r={10} fill={color[s.s]} fillOpacity={0.15} />
            <circle cx={s.x} cy={s.y} r={4.5} fill={color[s.s]} stroke="var(--color-canvas)" strokeWidth={2} />
          </motion.g>
        ))}

        <g>
          <circle cx={HUB.x} cy={HUB.y} r={34} fill="var(--color-brand)" fillOpacity={0.08} stroke="var(--color-brand)" strokeOpacity={0.3} strokeDasharray="3 5">
            <animateTransform attributeName="transform" type="rotate" from={`0 ${HUB.x} ${HUB.y}`} to={`360 ${HUB.x} ${HUB.y}`} dur="24s" repeatCount="indefinite" />
          </circle>
          <rect x={HUB.x - 13} y={HUB.y - 13} width={26} height={26} rx={7} fill="var(--color-elevated)" stroke="var(--color-brand)" strokeWidth={1.6} />
          <path d={`M${HUB.x - 5},${HUB.y + 5} L${HUB.x},${HUB.y - 6} L${HUB.x + 5},${HUB.y + 5}`} fill="none" stroke="var(--color-brand-bright)" strokeWidth={2} strokeLinecap="round" />
        </g>
      </svg>

      <FloatPanel className="left-[-2%] top-[6%]" delay={1.4} float={8}>
        <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-critical"><AlertTriangle className="size-3" /> Shortage predicted</div>
        <p className="mt-1 text-[13px] font-semibold text-fg">Water · Site K-07</p>
        <p className="mono text-[11px] text-fg-subtle">2.9 days cover · lead 4 d</p>
      </FloatPanel>
      <FloatPanel className="right-[-3%] top-[30%]" delay={1.7} float={10}>
        <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-brand-bright"><Users className="size-3" /> Population profile</div>
        <div className="mt-2 flex h-1.5 w-40 overflow-hidden rounded-full">
          <span className="w-[35%] bg-brand" /><span className="w-[44%] bg-fg-subtle" /><span className="w-[21%] bg-amber" />
        </div>
        <p className="mt-1.5 text-[11px] text-fg-muted">Children 35% · Elderly 21%</p>
      </FloatPanel>
      <FloatPanel className="bottom-[8%] left-[4%]" delay={2} float={7}>
        <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-success"><Truck className="size-3" /> Convoy in transit</div>
        <p className="mt-1 text-[13px] font-semibold text-fg">ETA 3h 40m</p>
        <div className="mt-1.5 h-1 w-36 rounded-full bg-elevated"><div className="h-full w-[62%] rounded-full bg-brand" /></div>
      </FloatPanel>
      <FloatPanel className="bottom-[2%] right-[6%]" delay={2.3} float={9}>
        <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-amber"><Activity className="size-3" /> Priority score</div>
        <p className="mono mt-1 text-xl font-bold text-fg">87<span className="text-xs text-fg-subtle">/100</span></p>
      </FloatPanel>
    </div>
  );
}

function FloatPanel({ children, className, delay, float }: { children: ReactNode; className: string; delay: number; float: number }) {
  return (
    <motion.div
      className={`absolute hidden rounded-lg border border-line-strong bg-card/80 px-3.5 py-3 shadow-elevated backdrop-blur-md sm:block ${className}`}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: [0, -float, 0] }}
      transition={{ opacity: { delay, duration: 0.6 }, y: { delay, duration: 6 + float / 4, repeat: Infinity, ease: 'easeInOut' } }}
    >
      {children}
    </motion.div>
  );
}
