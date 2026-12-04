/**
 * Reads design tokens from the root stylesheet at runtime so charts and map
 * layers (which need literal colour strings) stay in sync with globals.css.
 */
const cache = new Map<string, string>();

export function token(name: string, fallback = '#F97316'): string {
  if (cache.has(name)) return cache.get(name)!;
  if (typeof window === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  cache.set(name, v);
  return v;
}

export const C = {
  get base() { return token('--color-canvas', '#090A0D'); },
  get surface() { return token('--color-surface', '#111318'); },
  get card() { return token('--color-card', '#171A20'); },
  get elevated() { return token('--color-elevated', '#20242C'); },
  get brand() { return token('--color-brand', '#F97316'); },
  get brandBright() { return token('--color-brand-bright', '#FF8A32'); },
  get amber() { return token('--color-amber', '#FBBF24'); },
  get fg() { return token('--color-fg', '#F5F5F5'); },
  get fgMuted() { return token('--color-fg-muted', '#9CA3AF'); },
  get fgSubtle() { return token('--color-fg-subtle', '#6B7280'); },
  get success() { return token('--color-success', '#22C55E'); },
  get warning() { return token('--color-warning', '#F59E0B'); },
  get critical() { return token('--color-critical', '#EF4444'); },
  get info() { return token('--color-info', '#3B82F6'); },
  get line() { return token('--color-line', 'rgba(255,255,255,0.08)'); },
};

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

/** Mix two token colours (t = share of b). Used to derive tints without new hues. */
export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
  return `#${m(r1, r2)}${m(g1, g2)}${m(b1, b2)}`;
}

/** Ordered categorical ramp derived only from brand + neutral tokens (no unrelated hues). */
export function seriesColors(): string[] {
  return [
    C.brand,
    C.amber,
    C.fgMuted,
    mix(C.brand, C.base, 0.4),
    mix(C.amber, C.fg, 0.45),
    C.fgSubtle,
    C.brandBright,
    mix(C.amber, C.base, 0.5),
  ];
}
