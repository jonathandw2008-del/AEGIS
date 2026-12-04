import { useState } from 'react';
import { CheckCircle2, KeyRound, Lock, ShieldCheck, UserCog, Users, Ban } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, KpiCard, Badge, Button, Modal, Field, DemoTag } from '@/components/common';
import { useAppStore } from '@/store/useAppStore';
import { useModel } from '@/hooks/useModel';
import { toast } from '@/store/useToastStore';
import { PERMISSION_LABELS, REGIONS, ROLES, ROLE_IDS, type Operator, type Permission, type RoleId } from '@/auth/roles';
import { timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import type { Region } from '@/types';

const ROLE_TONE: Record<RoleId, 'brand' | 'info' | 'success'> = { admin: 'brand', coordinator: 'info', analyst: 'success' };

/** Administrator-only: demo operator accounts, roles, zones and access status. */
export default function OperatorsPage() {
  const operators = useAppStore((s) => s.operators);
  const session = useAppStore((s) => s.session);
  const audit = useAppStore((s) => s.audit);
  const communities = useAppStore((s) => s.communities);
  const { all } = useModel();
  const [editing, setEditing] = useState<Operator | null>(null);
  const accessLog = audit.filter((a) => a.entityType === 'access' || a.entityType === 'operator').slice(0, 12);
  const covered = new Set(operators.filter((o) => o.roleId === 'coordinator' && o.status === 'active').flatMap((o) => o.zones));
  const uncovered = REGIONS.filter((r) => !covered.has(r));

  return (
    <>
      <PageHeader
        eyebrow="Operators & Access"
        title="Operator and access management"
        description="Assign roles and operational zones, and suspend or reactivate demo accounts. Changes apply immediately to the affected portal. Simulated authentication — permissions are enforced client-side only."
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard index={0} label="Active operators" value={operators.filter((o) => o.status === 'active').length} icon={<Users className="size-4" />} hint={`${operators.length} accounts`} />
        <KpiCard index={1} label="Coordinators" value={operators.filter((o) => o.roleId === 'coordinator').length} icon={<UserCog className="size-4" />} tone="info" />
        <KpiCard index={2} label="Zones without coordinator" value={uncovered.length} icon={<ShieldCheck className="size-4" />} tone={uncovered.length ? 'warning' : 'success'} hint={uncovered.join(', ') || 'All regions covered'} />
        <KpiCard index={3} label="Denied attempts" value={audit.filter((a) => a.action === 'Access denied').length} icon={<Lock className="size-4" />} tone="critical" hint="Logged to audit trail" />
      </div>

      <Card className="mt-4">
        <CardHeader title="Operators" subtitle="Each account opens a different portal over the same shared data" icon={<Users className="size-4" />} actions={<DemoTag>Demo accounts</DemoTag>} />
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-fg-subtle">
                <th className="px-5 py-2.5 font-semibold">Operator</th>
                <th className="px-3 py-2.5 font-semibold">Role / portal</th>
                <th className="px-3 py-2.5 font-semibold">Scope</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold">Last sign-in</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {operators.map((o) => {
                const scoped = o.roleId === 'coordinator' ? communities.filter((c) => o.zones.includes(c.region)) : communities;
                const critical = scoped.filter((c) => all.byId.get(c.id)?.risk === 'critical').length;
                return (
                  <tr key={o.id} className="border-b border-line/60 last:border-0" data-testid={`op-${o.id}`}>
                    <td className="px-5 py-3">
                      <p className="font-semibold text-fg">{o.name}{o.id === session?.operatorId && <span className="ml-2 text-[10px] font-semibold uppercase text-brand">you</span>}</p>
                      <p className="mono text-[11px] text-fg-subtle">{o.email}</p>
                    </td>
                    <td className="px-3 py-3"><Badge tone={ROLE_TONE[o.roleId]}>{ROLES[o.roleId].label}</Badge><p className="mt-1 text-[11px] text-fg-subtle">{ROLES[o.roleId].portal}</p></td>
                    <td className="px-3 py-3 text-[12px] text-fg-muted">
                      {o.roleId === 'coordinator' ? o.zones.join(', ') : 'All regions'}
                      <p className="text-[11px] text-fg-subtle">{scoped.length} communities · {critical} critical{ROLES[o.roleId].readOnly ? ' · read-only' : ''}</p>
                    </td>
                    <td className="px-3 py-3">{o.status === 'active' ? <Badge tone="success" dot>Active</Badge> : <Badge tone="critical" dot>Suspended</Badge>}</td>
                    <td className="px-3 py-3 text-[12px] text-fg-subtle">{o.lastSignInAt ? timeAgo(o.lastSignInAt) : 'Never'}</td>
                    <td className="px-5 py-3 text-right"><Button size="sm" variant="secondary" onClick={() => setEditing(o)}>Manage</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Permission matrix" subtitle="Central role configuration (src/auth/roles.ts)" icon={<KeyRound className="size-4" />} />
          <div className="relative overflow-x-auto px-2 pb-3">
            <table className="w-full min-w-[520px] text-[12px]">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-fg-subtle">
                  <th className="px-3 py-2 font-semibold">Permission</th>
                  {ROLE_IDS.map((r) => <th key={r} className="px-3 py-2 text-center font-semibold">{ROLES[r].label}</th>)}
                </tr>
              </thead>
              <tbody>
                {(Object.keys(PERMISSION_LABELS) as Permission[]).map((p) => (
                  <tr key={p} className="border-t border-line/60">
                    <td className="px-3 py-1.5 text-fg-muted">{PERMISSION_LABELS[p]}</td>
                    {ROLE_IDS.map((r) => {
                      const has = ROLES[r].permissions.includes(p);
                      const zoned = has && ROLES[r].scope === 'zones' && p !== 'sync.manage' && p !== 'simulation.run' && p !== 'export.data';
                      return <td key={r} className="px-3 py-1.5 text-center">{has ? <span className={cn('inline-flex items-center gap-1', zoned ? 'text-info' : 'text-success')}><CheckCircle2 className="size-3.5" />{zoned && <span className="text-[10px]">zones</span>}</span> : <span className="text-fg-subtle">—</span>}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardHeader title="Access log" subtitle="Sign-ins, role changes and denied actions" icon={<Lock className="size-4" />} />
          <ul className="divide-y divide-line px-5 pb-4">
            {accessLog.length === 0 && <li className="py-6 text-center text-xs text-fg-subtle">No access events yet.</li>}
            {accessLog.map((a) => (
              <li key={a.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2"><span className={cn('text-[12px] font-semibold', a.action === 'Access denied' ? 'text-critical' : 'text-fg')}>{a.action}</span><span className="text-[11px] text-fg-subtle">{timeAgo(a.at)}</span></div>
                <p className="text-[11px] text-fg-muted">{a.actor} · {a.summary}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {editing && <EditOperator op={editing} self={editing.id === session?.operatorId} onClose={() => setEditing(null)} />}
    </>
  );
}

function EditOperator({ op, self, onClose }: { op: Operator; self: boolean; onClose: () => void }) {
  const updateOperator = useAppStore((s) => s.updateOperator);
  const [roleId, setRoleId] = useState<RoleId>(op.roleId);
  const [zones, setZones] = useState<Region[]>(op.zones);
  const [status, setStatus] = useState(op.status);
  const [error, setError] = useState('');
  const zoneError = roleId === 'coordinator' && !zones.length ? 'Select at least one zone.' : '';
  const save = () => {
    const res = updateOperator(op.id, { roleId, zones: roleId === 'coordinator' ? zones : [], status });
    if (!res.ok) return setError(res.error);
    toast.success('Access updated', `${op.name} → ${ROLES[roleId].label}${roleId === 'coordinator' ? ` (${zones.join(', ')})` : ''}, ${status}.`);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Manage ${op.name}`}
      description={op.email}
      size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={!!zoneError}>Save access</Button></>}
    >
      <div className="space-y-4">
        <Field label="Role" htmlFor="op-role" hint={self ? 'You cannot change your own role.' : ROLES[roleId].tagline}>
          <select id="op-role" className="field" value={roleId} disabled={self} onChange={(e) => setRoleId(e.target.value as RoleId)}>
            {ROLE_IDS.map((r) => <option key={r} value={r}>{ROLES[r].label} — {ROLES[r].portal}</option>)}
          </select>
        </Field>
        {roleId === 'coordinator' && (
          <fieldset>
            <legend className="mb-2 text-xs font-semibold text-fg-muted">Assigned operational zones</legend>
            <div className="grid grid-cols-2 gap-2">
              {REGIONS.map((r) => {
                const on = zones.includes(r);
                return (
                  <button key={r} type="button" aria-pressed={on} onClick={() => setZones((z) => (on ? z.filter((x) => x !== r) : [...z, r]))} className={cn('rounded-md border px-3 py-2 text-left text-[12px] font-medium', on ? 'border-brand/50 bg-brand/[0.08] text-brand-bright' : 'border-line bg-surface text-fg-muted hover:border-line-strong')}>{r}</button>
                );
              })}
            </div>
            {zoneError && <p className="mt-1.5 text-[11px] text-critical">{zoneError}</p>}
          </fieldset>
        )}
        <Field label="Account status" htmlFor="op-status" hint={self ? 'You cannot suspend your own account.' : 'Suspended accounts cannot sign in.'}>
          <select id="op-status" className="field" value={status} disabled={self} onChange={(e) => setStatus(e.target.value as Operator['status'])}>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </Field>
        {status === 'suspended' && !self && <p className="flex items-center gap-2 text-[11px] text-warning"><Ban className="size-3.5" />The operator will be unable to sign in or perform actions.</p>}
        {error && <p role="alert" className="rounded-md border border-critical/30 bg-critical/10 px-3 py-2 text-xs text-critical">{error}</p>}
      </div>
    </Modal>
  );
}
