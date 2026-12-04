import { Link, useLocation } from 'react-router-dom';
import { SERVER_MODE } from '@/services/api';
import { Lock, ArrowLeft } from 'lucide-react';
import { Card, DemoTag } from '@/components/common';
import { useAuth } from '@/hooks/useAuth';
import { NAV_ITEMS } from '@/components/layout/nav';

/** Shown when a role opens a module outside its portal (e.g. via a shared link or typed URL). */
export function AccessDenied({ title }: { title?: string }) {
  const { role } = useAuth();
  const { pathname } = useLocation();
  const item = NAV_ITEMS.find((n) => n.to === pathname);
  return (
    <div className="mx-auto max-w-xl py-16">
      <Card className="p-8 text-center">
        <span className="mx-auto grid size-12 place-items-center rounded-full bg-critical/10 text-critical ring-1 ring-critical/25"><Lock className="size-5" /></span>
        <p className="eyebrow mt-5 text-critical">Access denied</p>
        <h1 className="mt-2 text-xl font-bold text-fg">{title ?? `${item?.label ?? 'This module'} is not part of the ${role.portal} portal`}</h1>
        <p className="mt-2 text-sm text-fg-muted">
          You are signed in as <span className="font-semibold text-fg">{role.title}</span>. {role.tagline}. Ask an administrator to change your role in Operators &amp; Access if you need this module.
        </p>
        <Link to="/dashboard" className="mt-6 inline-flex h-9 items-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-canvas hover:bg-brand-bright"><ArrowLeft className="size-4" />Back to {role.portal}</Link>
        <p className="mt-6 flex items-center justify-center gap-2 text-[11px] text-fg-subtle">{SERVER_MODE ? <><DemoTag>Server enforced</DemoTag>The AEGIS API and database apply the same rule to every request.</> : <><DemoTag>Client-side check</DemoTag>Permissions are enforced in the browser for this demo, not by a server.</>}</p>
      </Card>
    </div>
  );
}

/** Lock notice for a restricted action area inside an allowed page. */
export function RestrictedNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md border border-line-strong bg-elevated/60 px-3 py-2 text-[11px] leading-relaxed text-fg-muted">
      <Lock className="mt-0.5 size-3.5 shrink-0 text-fg-subtle" />
      <span>{children}</span>
    </p>
  );
}
