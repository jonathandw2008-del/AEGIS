import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, BellRing, CheckCircle2, CloudRain, Droplets, Download, Eye, Radio, Route as RouteIcon, Truck, Users, PackageX } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, KpiCard, FilterSelect, SearchInput, SeverityBadge, SourceTag, Badge, Button, EmptyState } from '@/components/common';
import { useModel, useCommunityName } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { AuthoritativeWarningsCard } from '@/components/dashboard/DataSources';
import { REGION_NAMES } from '@aegis/core/data/regions';
import { downloadCSV } from '@/utils/csv';
import { fmtDateTime, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';
import type { AlertKind, AlertSeverity, EmergencyAlert } from '@/types';
import { MODEL_SOURCE } from '@/services/provenance';

export const ALERT_KIND_LABEL: Record<AlertKind, string> = {
  shortage: 'Resource shortage', flood: 'Flood', road_closure: 'Road closure', delivery_delay: 'Delivery delay',
  displacement: 'Displacement', connectivity: 'Connectivity', weather: 'Severe weather',
};
const KIND_ICON: Record<AlertKind, typeof AlertTriangle> = {
  shortage: PackageX, flood: Droplets, road_closure: RouteIcon, delivery_delay: Truck, displacement: Users, connectivity: Radio, weather: CloudRain,
};

export default function AlertsPage() {
  const { alerts, offline } = useModel();
  const name = useCommunityName();
  const { acknowledgeAlert, resolveAlert } = useAppStore.getState();
  const { can, scope, role } = useAuth();
  const manage = can('alert.manage');
  const [q, setQ] = useState('');
  const [sev, setSev] = useState<AlertSeverity | 'all'>('all');
  const [kind, setKind] = useState<AlertKind | 'all'>('all');
  const [status, setStatus] = useState<EmergencyAlert['status'] | 'open' | 'all'>('open');

  const rows = alerts.filter((a) =>
    (sev === 'all' || a.severity === sev) && (kind === 'all' || a.kind === kind) &&
    (status === 'all' || (status === 'open' ? a.status !== 'resolved' : a.status === status)) &&
    (!q || `${a.title} ${a.detail} ${a.communityIds.map(name).join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  const active = alerts.filter((a) => a.status === 'active');
  const count = (s: AlertSeverity) => alerts.filter((a) => a.severity === s && a.status !== 'resolved').length;

  const exportCsv = () => {
    downloadCSV(`aegis-alerts-${new Date().toISOString().slice(0, 10)}.csv`, rows.map((a) => ({
      id: a.id, kind: a.kind, severity: a.severity, status: a.status, title: a.title, detail: a.detail, communities: a.communityIds.map(name).join('; '),
      recommended_action: a.recommendedAction, first_seen: a.at, source: a.source,
    })));
    toast.success('Alerts exported', `${rows.length} alert(s) saved as CSV.`);
  };

  return (
    <>
      <PageHeader
        eyebrow={role.id === 'coordinator' ? `Zone alerts · ${scope.zones.join(' & ')}` : role.readOnly ? 'Alert history · read-only' : 'Emergency Alerts'}
        title={role.readOnly ? 'Alert history & patterns' : 'Alert centre'}
        description="Rule-based alerts derived from forecasts, river levels, road status, fleet telemetry, verified reports and comms status. Alerts clear automatically when their condition no longer applies."
        actions={<Button variant="secondary" size="sm" onClick={exportCsv} disabled={!rows.length}><Download className="size-3.5" />Export CSV</Button>}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard index={0} label="Critical" value={count('critical')} icon={<AlertTriangle className="size-4" />} tone="critical" />
        <KpiCard index={1} label="High" value={count('high')} icon={<BellRing className="size-4" />} tone="brand" />
        <KpiCard index={2} label="Medium / low" value={count('medium') + count('low')} icon={<Eye className="size-4" />} tone="warning" />
        <KpiCard index={3} label="Unacknowledged" value={active.length} icon={<CheckCircle2 className="size-4" />} tone="info" hint={`${alerts.length} total`} />
      </div>

      <AuthoritativeWarningsCard className="mt-4" regions={scope.global ? REGION_NAMES : scope.zones} />

      <Card className="mt-4 flex flex-wrap items-center gap-2 p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search alerts…" className="w-full sm:w-60" />
        <FilterSelect label="Severity" value={sev} onChange={setSev} options={[{ value: 'all', label: 'All severities' }, { value: 'critical', label: 'Critical' }, { value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} />
        <FilterSelect label="Type" value={kind} onChange={setKind} options={[{ value: 'all', label: 'All types' }, ...(Object.keys(ALERT_KIND_LABEL) as AlertKind[]).map((k) => ({ value: k, label: ALERT_KIND_LABEL[k] }))]} />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open (active + acknowledged)' }, { value: 'active', label: 'Active' }, { value: 'acknowledged', label: 'Acknowledged' }, { value: 'resolved', label: 'Resolved' }, { value: 'all', label: 'All' }]} />
        <span className="ml-auto flex items-center gap-2 text-xs text-fg-subtle"><SourceTag source={offline ? 'PROVISIONAL' : MODEL_SOURCE} />{rows.length} shown</span>
      </Card>

      <div className="mt-4 space-y-3">
        {rows.length === 0 && <Card><EmptyState title="No alerts match" description="Adjust the filters, or everything is under control." icon={<CheckCircle2 className="size-5" />} /></Card>}
        <AnimatePresence initial={false}>
          {rows.map((a) => {
            const Icon = KIND_ICON[a.kind];
            return (
              <motion.div key={a.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <Card className={cn('flex flex-col gap-3 p-4 sm:flex-row sm:items-start', a.status === 'resolved' && 'opacity-60')}>
                  <div className={cn('grid size-10 shrink-0 place-items-center rounded-md ring-1', a.severity === 'critical' ? 'bg-critical/10 text-critical ring-critical/25' : a.severity === 'high' ? 'bg-brand/10 text-brand ring-brand/25' : 'bg-warning/10 text-warning ring-warning/25')}>
                    <Icon className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={a.severity} />
                      <Badge>{ALERT_KIND_LABEL[a.kind]}</Badge>
                      {a.status !== 'active' && <Badge tone={a.status === 'resolved' ? 'success' : 'info'}>{a.status}</Badge>}
                      <span className="text-[11px] text-fg-subtle" title={fmtDateTime(a.at)}>first seen {timeAgo(a.at)}</span>
                    </div>
                    <p className="mt-1.5 text-[15px] font-semibold text-fg">{a.title}</p>
                    <p className="mt-0.5 text-[13px] text-fg-muted">{a.detail}</p>
                    <p className="mt-2 text-xs text-fg-subtle">
                      <span className="font-semibold text-fg-muted">Locations: </span>
                      {a.communityIds.map((id, i) => <span key={id}>{i > 0 && ', '}<Link to={`/dashboard/map?c=${id}`} className="hover:text-brand">{name(id)}</Link></span>)}
                    </p>
                    <p className="mt-1.5 rounded-md border border-brand/20 bg-brand/[0.05] px-3 py-1.5 text-xs text-fg-muted"><span className="font-semibold text-brand-bright">Recommended action: </span>{a.recommendedAction}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2 sm:flex-col">
                    <Link to={a.link} className="inline-flex h-8 items-center justify-center rounded-md bg-brand px-3 text-xs font-semibold text-canvas hover:bg-brand-bright">{manage ? 'Take action' : 'View detail'}</Link>
                    {manage && a.status === 'active' && <Button size="sm" variant="secondary" onClick={() => { acknowledgeAlert(a.id, a.title); toast.info('Alert acknowledged'); }}>Acknowledge</Button>}
                    {manage && a.status !== 'resolved' && <Button size="sm" variant="ghost" onClick={() => { resolveAlert(a.id, a.title); toast.success('Alert resolved', 'Recorded in the audit trail.'); }}>Resolve</Button>}
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </>
  );
}
