import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Info, KeyRound, Lock, Mail, ShieldCheck, Zap } from 'lucide-react';
import { Button, Field, Logo, TextInput, DemoTag } from '@/components/common';
import { useAppStore } from '@/store/useAppStore';
import { verifyDemoPassword } from '@/auth/demoHash';
import { toast } from '@/store/useToastStore';
import { cn } from '@/utils/cn';
import { mulberry32 } from '@/utils/random';
import { ROLES, canOpenRoute, type Operator } from '@/auth/roles';
import { SERVER_MODE } from '@/services/api';
import { signInRedirect, ssoEnabled } from '@/services/authClient';

/**
 * FRONTEND DEMO ACCESS — simulated authentication. Credentials are checked locally against public demo
 * operator records; the role then drives client-side permissions. Not production security.
 */
const QUICK_IDS = ['op-admin', 'op-kamrup', 'op-analyst'];

export default function AccessPage() {
  return SERVER_MODE ? <ServerAccess /> : <DemoAccess />;
}

/** Server mode: real single sign-on through the identity provider; the API enforces every permission. */
function ServerAccess() {
  const [params] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const go = async () => {
    setLoading(true);
    try { await signInRedirect(params.get('next') || '/dashboard'); }
    catch { setLoading(false); toast.error('Identity provider unavailable', 'Check that the AEGIS sign-in service is running.'); }
  };
  return (
    <div className="grid min-h-dvh grid-cols-1 bg-canvas lg:grid-cols-[1.1fr_1fr]">
      <AccessVisual />
      <div className="relative flex flex-col px-5 py-8 sm:px-10">
        <div className="flex items-center justify-between">
          <Link to="/" className="flex items-center gap-1.5 text-xs font-semibold text-fg-muted hover:text-fg"><ArrowLeft className="size-3.5" />Back to home</Link>
          <div className="lg:hidden"><Logo compact /></div>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
          <span className="eyebrow mb-2 text-brand">Secure access</span>
          <h1 className="text-3xl font-bold tracking-tight text-fg">Sign in to AEGIS</h1>
          <p className="mt-2 text-sm text-fg-muted">Your account decides your portal: Global Command Centre, Field Operations or Intelligence &amp; Analytics. Role, zones and suspension are checked by the AEGIS server on every request.</p>
          <Button size="lg" className="mt-6 w-full" icon={<ShieldCheck className="size-4" />} loading={loading} disabled={!ssoEnabled()} onClick={() => void go()}>Continue with single sign-on</Button>
          {!ssoEnabled() && <p role="alert" className="mt-3 text-xs text-critical">Single sign-on is not configured (set VITE_OIDC_AUTHORITY).</p>}
          <p className="mt-4 flex gap-2 text-[11px] leading-relaxed text-fg-subtle"><Info className="mt-0.5 size-3 shrink-0" />Local development stack: default accounts (for example operator.kamrup@aegis.demo) are provisioned in the identity provider by npm run demo:accounts; development passwords are set in .env (see README). Data comes from the AEGIS database; feeds are labelled SIMULATED unless a real external source is configured.</p>
        </div>
      </div>
    </div>
  );
}

function DemoAccess() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const login = useAppStore((s) => s.login);
  const operators = useAppStore((s) => s.operators);
  const quick = QUICK_IDS.map((id) => operators.find((o) => o.id === id)).filter((o): o is Operator => !!o);
  const [selected, setSelected] = useState(0);
  const [email, setEmail] = useState(quick[0]?.email ?? '');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({});
  const [loading, setLoading] = useState(false);
  const sel = quick[selected];

  const choose = (i: number) => { setSelected(i); setEmail(quick[i].email); setPassword(''); setErrors({}); };

  const enter = (op: Operator) => {
    setLoading(true);
    setTimeout(() => {
      const res = login(op.id);
      setLoading(false);
      if (!res.ok) { setErrors({ form: res.error }); return; }
      const next = params.get('next') || '/dashboard';
      const key = next.replace(/^\/dashboard\/?/, '').split(/[?/]/)[0];
      const target = next.startsWith('/dashboard') && canOpenRoute(op.roleId, key) ? next : '/dashboard';
      toast.success(`Welcome, ${op.name.split(' ')[0]}`, `${ROLES[op.roleId].portal} portal. Simulated sign-in; all data is simulated.`);
      navigate(target, { replace: true });
    }, 450);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: typeof errors = {};
    if (!email.trim()) errs.email = 'Email is required.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = 'Enter a valid email address.';
    if (!password) errs.password = 'Password is required.';
    else if (password.length < 6) errs.password = 'Password must be at least 6 characters.';
    if (Object.keys(errs).length) return setErrors(errs);
    setLoading(true);
    const valid = await verifyDemoPassword(email, password);
    const op = valid ? operators.find((a) => a.email === email.trim().toLowerCase()) : undefined;
    if (!op) { setLoading(false); return setErrors({ form: 'These credentials do not match a demo account.' }); }
    setErrors({});
    enter(op);
  };

  return (
    <div className="grid min-h-dvh grid-cols-1 bg-canvas lg:grid-cols-[1.1fr_1fr]">
      <AccessVisual />
      <div className="relative flex flex-col px-5 py-8 sm:px-10">
        <div className="flex items-center justify-between">
          <Link to="/" className="flex items-center gap-1.5 text-xs font-semibold text-fg-muted hover:text-fg"><ArrowLeft className="size-3.5" />Back to home</Link>
          <div className="lg:hidden"><Logo compact /></div>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}>
            <div className="mb-2 flex items-center gap-2"><span className="eyebrow text-brand">Demo access portal</span><DemoTag>No real auth</DemoTag></div>
            <h1 className="text-3xl font-bold tracking-tight text-fg">Choose your portal</h1>
            <p className="mt-2 text-sm text-fg-muted">Each role opens a different portal over the same shared operational data. This is a frontend simulation: nothing is sent to a server.</p>

            {errors.form && <p role="alert" className="mt-4 rounded-md border border-critical/30 bg-critical/10 px-3 py-2 text-xs text-critical">{errors.form}</p>}
            {sel && (
              <Button size="lg" className="mt-6 w-full" icon={<Zap className="size-4" />} loading={loading} onClick={() => enter(sel)}>
                Quick access · {ROLES[sel.roleId].portal}
              </Button>
            )}

            <div className="my-6 flex items-center gap-3 text-[11px] uppercase tracking-wider text-fg-subtle"><span className="h-px flex-1 bg-line" />or sign in with demo credentials<span className="h-px flex-1 bg-line" /></div>

            <fieldset>
              <legend className="mb-2 text-xs font-semibold text-fg-muted">Demo role</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {quick.map((a, i) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => choose(i)}
                    aria-pressed={selected === i}
                    className={cn('rounded-md border p-3 text-left transition-all', selected === i ? 'border-brand/50 bg-brand/[0.07] shadow-glow-soft' : 'border-line bg-card hover:border-line-strong')}
                  >
                    <p className={cn('text-[12px] font-semibold', selected === i ? 'text-brand-bright' : 'text-fg')}>{ROLES[a.roleId].label}</p>
                    <p className="mt-0.5 text-[10px] font-semibold text-fg-muted">{ROLES[a.roleId].portal}</p>
                    <p className="mt-0.5 text-[10px] leading-snug text-fg-subtle">{a.roleId === 'coordinator' ? `District: ${a.zones.join(', ')}` : ROLES[a.roleId].tagline}</p>
                  </button>
                ))}
              </div>
            </fieldset>

            <form onSubmit={(e) => void submit(e)} noValidate className="mt-5 space-y-4">
              <Field label="Email" htmlFor="email" error={errors.email}>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
                  <TextInput id="email" type="email" autoComplete="username" value={email} invalid={!!errors.email} onChange={(e) => setEmail(e.target.value)} className="h-11 pl-9" placeholder="you@aegis.demo" />
                </div>
              </Field>
              <Field label="Password" htmlFor="password" error={errors.password}>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
                  <TextInput id="password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} invalid={!!errors.password} onChange={(e) => setPassword(e.target.value)} className="h-11 pl-9 pr-10" placeholder="••••••••" />
                  <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded text-fg-subtle hover:text-fg">
                    {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </Field>
              <Button type="submit" variant="secondary" size="lg" className="w-full" loading={loading} iconRight={<ArrowRight className="size-4" />}>Sign in</Button>
            </form>

            <div className="mt-6 rounded-lg border border-dashed border-line-strong bg-card/60 p-4">
              <p className="flex items-center gap-2 text-xs font-semibold text-fg"><KeyRound className="size-3.5 text-brand" />Demo accounts</p>
              <p className="mt-1 text-[11px] text-fg-subtle">Development passwords are listed in the README and set in .env; only salted hashes are bundled with the app.</p>
              <ul className="mt-2 space-y-1.5">
                {operators.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="min-w-0"><span className="mono text-fg-muted">{a.email}</span> <span className="text-fg-subtle">· {ROLES[a.roleId].label}{a.zones.length ? ` · ${a.zones.join(', ')}` : ''}{a.status === 'suspended' ? ' · suspended' : ''}</span></span>
                    <button type="button" className="font-semibold text-brand hover:text-brand-bright" onClick={() => { const i = quick.findIndex((q) => q.id === a.id); if (i >= 0) setSelected(i); setEmail(a.email); setPassword(''); setErrors({}); }}>Use</button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 flex gap-2 text-[11px] leading-relaxed text-fg-subtle"><Info className="mt-0.5 size-3 shrink-0" />Simulated authentication with client-side permissions. Roles genuinely change what you can see and do in this demo, but they are enforced in the browser only — a production system must enforce them on the server. Session state is kept only in this browser.</p>
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

function AccessVisual() {
  const nodes = useMemo(() => {
    const r = mulberry32(7);
    return Array.from({ length: 26 }, () => ({ x: 6 + r() * 88, y: 8 + r() * 84, s: r() }));
  }, []);
  const edges = useMemo(() => nodes.flatMap((a, i) => nodes.slice(i + 1).filter((b) => Math.hypot(a.x - b.x, a.y - b.y) < 20).map((b) => [a, b] as const)), [nodes]);
  return (
    <div className="relative hidden overflow-hidden border-r border-line bg-surface lg:block">
      <div className="absolute inset-0 grid-bg opacity-70" />
      <div className="absolute left-1/3 top-1/3 size-[520px] rounded-full bg-brand/[0.12] blur-[120px]" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
        {edges.map(([a, b], i) => (
          <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--color-brand)" strokeOpacity={0.18} strokeWidth={0.12} />
        ))}
      </svg>
      {nodes.map((n, i) => (
        <motion.span
          key={i}
          className={cn('absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full', n.s > 0.85 ? 'bg-critical' : n.s > 0.65 ? 'bg-warning' : 'bg-brand')}
          style={{ left: `${n.x}%`, top: `${n.y}%` }}
          animate={{ opacity: [0.35, 1, 0.35], scale: [1, 1.5, 1] }}
          transition={{ duration: 2.5 + n.s * 3, repeat: Infinity, delay: n.s * 2 }}
        />
      ))}
      <div className="relative flex h-full flex-col justify-between p-12">
        <Link to="/" aria-label="AEGIS home"><Logo /></Link>
        <div className="max-w-md">
          <ShieldCheck className="size-10 text-brand" />
          <h2 className="mt-6 text-4xl font-bold leading-tight tracking-tight text-fg">Every community. <span className="text-gradient-brand">Every need.</span> One picture.</h2>
          <p className="mt-4 text-fg-muted">Population-aware forecasting, verified field intelligence and urgency-weighted allocation, connected in a single operational view.</p>
        </div>
        <div className="mono flex gap-6 text-[11px] text-fg-subtle">
          <span>SYS · ONLINE</span><span>MODE · DEMO</span><span>DATA · SIMULATED</span>
        </div>
      </div>
    </div>
  );
}
