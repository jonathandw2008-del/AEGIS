import { NavLink } from 'react-router-dom';
import { motion } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { Logo, IconButton } from '@/components/common';
import { useAppStore } from '@/store/useAppStore';
import { useModel } from '@/hooks/useModel';
import { cn } from '@/utils/cn';
import { navForRole } from './nav';
import { useSyncStatus } from '@/hooks/useConnectivity';
import { useAuth } from '@/hooks/useAuth';
import { SERVER_MODE } from '@/services/api';
import { timeAgo } from '@/utils/format';

export function Sidebar({ onNavigate, onClose, mobile }: { onNavigate?: () => void; onClose?: () => void; mobile?: boolean }) {
  const reports = useAppStore((s) => s.reports);
  const pendingRequests = useAppStore((s) => s.allocationRequests.filter((r) => r.status === 'pending').length);
  const { assessments, alerts, telemetry } = useModel();
  const { role, scope } = useAuth();
  const NAV_ITEMS = navForRole(role.id);
  const sync = useSyncStatus();
  const counts: Record<string, number> = {
    '/dashboard/verification': reports.filter((r) => r.status === 'pending' && scope.inScope(r.communityId)).length,
    '/dashboard/allocation': role.id === 'admin' ? pendingRequests : 0,
    '/dashboard/routes': telemetry.filter((t) => t.status === 'delayed').length,
    '/dashboard/prediction': assessments.filter((a) => a.risk === 'critical').length,
    '/dashboard/alerts': alerts.filter((a) => a.status === 'active' && (a.severity === 'critical' || a.severity === 'high')).length,
    '/dashboard/sync': sync.conflicts || sync.pending,
  };
  const infoBadge = (to: string) => to === '/dashboard/verification' || to === '/dashboard/allocation' || (to === '/dashboard/sync' && !sync.conflicts);

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex h-[var(--topbar-height)] items-center justify-between border-b border-line px-5">
        <NavLink to="/" onClick={onNavigate} aria-label="AEGIS home"><Logo /></NavLink>
        {mobile && <IconButton label="Close menu" onClick={onClose}><X className="size-4" /></IconButton>}
      </div>
      <div className="border-b border-line px-4 py-3" data-testid="portal-badge">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-bright">{role.portal}</p>
        <p className="mt-0.5 text-[11px] text-fg-subtle">
          {role.label}{scope.global ? ' · all regions' : ` · ${scope.zones.join(' & ')}`}{role.readOnly && ' · read-only'}
        </p>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Primary">
        <ul className="space-y-0.5">
          {NAV_ITEMS.map((item, i) => (
            <li key={item.to}>
              {(i === 0 || NAV_ITEMS[i - 1].group !== item.group) && <p className={cn('eyebrow px-3 pb-2', i > 0 && 'pt-4')}>{item.group}</p>}
              <NavLink
                to={item.to}
                end={item.to === '/dashboard'}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'group relative flex items-center gap-3 rounded-md px-3 py-[7px] text-[13px] font-medium transition-colors',
                    isActive ? 'text-fg' : 'text-fg-muted hover:bg-elevated/60 hover:text-fg',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span layoutId={mobile ? 'nav-active-m' : 'nav-active'} className="absolute inset-0 rounded-md bg-brand/10 ring-1 ring-inset ring-brand/25" transition={{ type: 'spring', duration: 0.45, bounce: 0.12 }}>
                        <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-brand" />
                      </motion.span>
                    )}
                    <item.icon className={cn('relative size-[18px] shrink-0', isActive ? 'text-brand' : 'text-fg-subtle group-hover:text-fg-muted')} />
                    <span className="relative flex-1 truncate">{item.label}</span>
                    {!!counts[item.to] && (
                      <span className={cn('relative rounded-full px-1.5 text-[10px] font-bold tabular-nums', infoBadge(item.to) ? 'bg-info/15 text-info' : 'bg-critical/15 text-critical')}>{counts[item.to]}</span>
                    )}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <SidebarFooter />
    </div>
  );
}

function SidebarFooter() {
  const simulatedDays = useAppStore((s) => s.simulatedDays);
  const backendMode = useAppStore((s) => s.backendMode);
  const pullError = useAppStore((s) => s.pullError);
  const serverLoadedAt = useAppStore((s) => s.serverLoadedAt);
  const { can } = useAuth();
  // Demo controls exist only in the browser demo or when the backend runs with AEGIS_MODE=demo.
  const demoControls = can('demo.reset') && (!SERVER_MODE || backendMode === 'demo');
  return (
    <div className="border-t border-line p-4" data-testid="environment-footer">
      <div className="rounded-lg border border-dashed border-brand/25 bg-brand/[0.04] p-3">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-brand-bright">
          <span className="relative flex size-2"><span className="absolute inset-0 animate-ping rounded-full bg-brand opacity-60" /><span className="relative size-2 rounded-full bg-brand" /></span>
          {SERVER_MODE ? 'Server mode' : 'Demo environment'}
        </div>
        {SERVER_MODE ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-fg-subtle">
            Records from PostgreSQL via the AEGIS API · Keycloak sign-in. Risk, forecasts and alerts are MODELLED; feeds are LIVE only when fetched.
            {pullError ? <span className="block text-critical" data-testid="pull-error">Server data not refreshed: {pullError}{serverLoadedAt ? ` · last loaded ${timeAgo(serverLoadedAt)}` : ' · no server data loaded yet'}.</span>
              : serverLoadedAt ? <span className="block">Database loaded {timeAgo(serverLoadedAt)}.</span> : <span className="block">Loading from the server…</span>}
            {backendMode === 'demo' && <span className="block">Backend AEGIS_MODE=demo: simulation controls enabled{simulatedDays > 0 ? <> · clock <span className="mono text-fg-muted">+{simulatedDays}d</span></> : ''}.</span>}
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] leading-relaxed text-fg-subtle">Four Assam districts · real localities, simulated operational data. {simulatedDays > 0 && <>Simulation clock: <span className="mono text-fg-muted">+{simulatedDays}d</span>.</>}</p>
        )}
        {demoControls && (
          <NavLink to="/dashboard/settings#demo" className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-fg-muted hover:text-brand">
            <RotateCcw className="size-3" /> Demo controls
          </NavLink>
        )}
      </div>
    </div>
  );
}
