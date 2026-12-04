import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronRight, LogOut, Menu, RotateCcw, Settings, CheckCheck, Trash2, ExternalLink, Repeat } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { IconButton, ConfirmDialog, toneBg } from '@/components/common';
import { toast } from '@/store/useToastStore';
import { timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import { GlobalSearch } from './GlobalSearch';
import { Popover } from './Popover';
import { navForRole } from './nav';
import { useAuth } from '@/hooks/useAuth';
import { ROLES } from '@/auth/roles';
import { ConnectionPill } from './ConnectionPill';
import { SERVER_MODE, apiFetch } from '@/services/api';
import { SwitchAccountModal, type SwitchAccount } from './SwitchAccountModal';

export function Breadcrumbs() {
  const { pathname } = useLocation();
  const { role } = useAuth();
  const item = navForRole(role.id).find((n) => n.to === pathname);
  return (
    <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 text-xs text-fg-subtle md:flex">
      <Link to="/dashboard" className="hover:text-fg">{role.portal}</Link>
      {item && item.to !== '/dashboard' && (
        <>
          <ChevronRight className="size-3" />
          <span className="font-semibold text-fg-muted" aria-current="page">{item.short}</span>
        </>
      )}
    </nav>
  );
}

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const navigate = useNavigate();
  const session = useAppStore((s) => s.session);
  const events = useAppStore((s) => s.events);
  const prefs = useAppStore((s) => s.preferences);
  const operators = useAppStore((s) => s.operators);
  const { markAllRead, markEventRead, clearEvents, logout, resetDemo } = useAppStore.getState();
  const { role, scope, can } = useAuth();
  // Accounts offered for switching: the server's default accounts (server mode) or the local demo directory.
  const [serverAccounts, setServerAccounts] = useState<SwitchAccount[] | null>(null);
  const [switchTarget, setSwitchTarget] = useState<SwitchAccount | null>(null);
  useEffect(() => {
    if (!SERVER_MODE || !profileOpen) return;
    let live = true;
    apiFetch<{ accounts: SwitchAccount[] }>('/auth/switch-accounts').then((r) => live && setServerAccounts(r.accounts)).catch(() => live && setServerAccounts([]));
    return () => { live = false; };
  }, [profileOpen, session?.operatorId]);
  const switchable: SwitchAccount[] = SERVER_MODE ? (serverAccounts ?? []).filter((o) => o.id !== session?.operatorId)
    : operators.filter((o) => o.status === 'active' && o.id !== session?.operatorId);
  const switchTo = (o: SwitchAccount) => { setProfileOpen(false); setSwitchTarget(o); };
  const switched = () => {
    const op = switchTarget!;
    setSwitchTarget(null);
    navigate('/dashboard');
    toast.success(`Switched to ${ROLES[op.roleId].portal}`, `Signed in as ${op.name}${op.zones.length ? ` · ${op.zones.join(', ')}` : ''}.`);
  };

  const visible = events.filter((e) => {
    if (e.kind === 'alert' && !prefs.notifyCritical) return false;
    if (e.kind === 'verification' && !prefs.notifyReports) return false;
    if (e.kind === 'delivery' && !prefs.notifyDeliveries) return false;
    return true;
  });
  const unread = visible.filter((e) => !e.read).length;

  return (
    <header className="sticky top-0 z-[700] flex h-[var(--topbar-height)] items-center gap-3 border-b border-line bg-canvas/85 px-4 backdrop-blur-md sm:px-6">
      <IconButton label="Open menu" onClick={onMenu} className="lg:hidden"><Menu className="size-5" /></IconButton>
      <Breadcrumbs />
      <div className="flex flex-1 justify-center px-2"><GlobalSearch /></div>
      <ConnectionPill />

      <div className="relative">
        <IconButton label="Notifications" badge={unread} active={notifOpen} onClick={() => setNotifOpen((o) => !o)}><Bell className="size-[18px]" /></IconButton>
        <Popover open={notifOpen} onClose={() => setNotifOpen(false)} className="w-[min(380px,calc(100vw-2rem))]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-fg">Notifications</p>
              <p className="text-[11px] text-fg-subtle">{unread} unread · generated from demo activity</p>
            </div>
            <div className="flex gap-1">
              <IconButton label="Mark all read" onClick={markAllRead} className="size-8"><CheckCheck className="size-4" /></IconButton>
              <IconButton label="Clear all" onClick={() => { clearEvents(); toast.info('Notifications cleared'); }} className="size-8"><Trash2 className="size-4" /></IconButton>
            </div>
          </div>
          <ul className="max-h-[420px] overflow-y-auto">
            {visible.length === 0 && <li className="px-4 py-10 text-center text-xs text-fg-subtle">You're all caught up.</li>}
            {visible.slice(0, 30).map((e) => (
              <li key={e.id} className="border-b border-line/60 last:border-0">
                <button
                  type="button"
                  className="flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-elevated/60"
                  onClick={() => { markEventRead(e.id); if (e.link) { navigate(e.link); setNotifOpen(false); } }}
                >
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', e.read ? 'bg-elevated' : toneBg[e.tone ?? 'brand'])} />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-[13px] font-semibold', e.read ? 'text-fg-muted' : 'text-fg')}>{e.title}</span>
                    <span className="mt-0.5 block text-xs text-fg-subtle">{e.detail}</span>
                    <span className="mt-1 block text-[10px] uppercase tracking-wider text-fg-subtle">{timeAgo(e.at)}</span>
                  </span>
                  {e.link && <ExternalLink className="mt-1 size-3.5 shrink-0 text-fg-subtle" />}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      </div>

      <div className="relative">
        <button type="button" onClick={() => setProfileOpen((o) => !o)} className="flex items-center gap-2.5 rounded-md p-1 pr-2 transition-colors hover:bg-elevated" aria-label="Profile menu" aria-expanded={profileOpen}>
          <span className="grid size-8 place-items-center rounded-md bg-gradient-to-br from-brand to-amber text-xs font-bold text-canvas">{session?.initials ?? 'DM'}</span>
          <span className="hidden text-left leading-tight xl:block">
            <span className="block text-[13px] font-semibold text-fg">{session?.name ?? 'Demo user'}</span>
            <span className="block text-[11px] text-fg-subtle">{role.title}</span>
          </span>
        </button>
        <Popover open={profileOpen} onClose={() => setProfileOpen(false)} className="w-72">
          <div className="border-b border-line px-4 py-3">
            <p className="text-sm font-semibold text-fg">{session?.name}</p>
            <p className="mono truncate text-[11px] text-fg-subtle">{session?.email}</p>
            <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-wider text-brand">{role.portal}</p>
            <p className="text-[11px] text-fg-subtle">{role.title}{scope.global ? ' · all regions' : ` · ${scope.zones.join(', ')}`}{role.readOnly ? ' · read-only' : ''}</p>
            <p className="mt-1 text-[10px] text-fg-subtle">{SERVER_MODE ? 'Single sign-on · permissions enforced by the AEGIS server' : 'Simulated sign-in · client-side permissions'}</p>
          </div>
          {switchable.length > 0 && <div className="border-b border-line p-1.5">
            <p className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Switch demo account</p>
            {switchable.map((o) => (
              <MenuItem key={o.id} icon={<Repeat className="size-4" />} onClick={() => switchTo(o)}>
                <span className="block leading-tight">{ROLES[o.roleId].label} · {o.name}<span className="block text-[10px] text-fg-subtle">{o.roleId === 'coordinator' ? o.zones.join(', ') : ROLES[o.roleId].portal}</span></span>
              </MenuItem>
            ))}
          </div>}
          <div className="p-1.5">
            <MenuItem icon={<Settings className="size-4" />} onClick={() => { navigate('/dashboard/settings'); setProfileOpen(false); }}>{can('settings.system') ? 'Settings & profile' : 'Profile & preferences'}</MenuItem>
            {can('demo.reset') && <MenuItem icon={<RotateCcw className="size-4" />} onClick={() => { setConfirmReset(true); setProfileOpen(false); }}>Reset demo data</MenuItem>}
            <MenuItem icon={<LogOut className="size-4" />} onClick={() => { logout(); if (!SERVER_MODE) { navigate('/access'); toast.info('Signed out of demo session'); } }}>{SERVER_MODE ? 'Sign out (switch account)' : 'Sign out'}</MenuItem>
          </div>
        </Popover>
      </div>

      {switchTarget && <SwitchAccountModal account={switchTarget} onClose={() => setSwitchTarget(null)} onSwitched={switched} />}
      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => { resetDemo(); toast.success('Demo reset', SERVER_MODE ? 'The shared server world was restored to the demo seed for every operator.' : 'All modules restored to the initial simulated state.'); }}
        title="Reset demo data?"
        message="All allocations, deliveries, verifications and settings changes made in this browser will be discarded."
        confirmLabel="Reset demo"
        tone="danger"
      />
    </header>
  );
}

function MenuItem({ icon, children, onClick }: { icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] font-medium text-fg-muted hover:bg-elevated hover:text-fg">
      <span className="text-fg-subtle">{icon}</span>{children}
    </button>
  );
}
