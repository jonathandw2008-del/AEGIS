import { Link } from 'react-router-dom';
import { ClipboardPen, History, Info } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardHeader, ReportBadge, Badge, SourceTag, EmptyState } from '@/components/common';
import { FieldReportForm } from '@/components/field/FieldReportForm';
import { useAuth } from '@/hooks/useAuth';
import { useAppStore } from '@/store/useAppStore';
import { useCommunityName } from '@/hooks/useModel';
import { REPORT_CATEGORY_LABELS } from '@/data/reports';
import { timeAgo } from '@/utils/format';
import { DEMO_MODE } from '@/services/provenance';

export default function FieldPage() {
  const { scope, canOpen } = useAuth();
  const reports = useAppStore((s) => s.reports).filter((r) => scope.inScope(r.communityId));
  const queue = useAppStore((s) => s.syncQueue);
  const name = useCommunityName();
  const recent = [...reports].sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt)).slice(0, 10);
  const syncState = (id: string) => {
    const evs = queue.filter((e) => e.entityKey === `report:${id}`);
    if (evs.some((e) => e.status === 'conflict')) return { label: 'Conflict', tone: 'critical' as const };
    if (evs.some((e) => e.status === 'pending' || e.status === 'syncing' || e.status === 'failed')) return { label: 'Queued', tone: 'warning' as const };
    if (evs.length) return { label: 'Synced', tone: 'success' as const };
    return null;
  };

  return (
    <>
      <PageHeader
        eyebrow={scope.global ? 'Field Reporting' : `Field Reporting · ${scope.zones.join(' & ')}`}
        title="Submit a field report"
        description="Structured reports for inventory counts, population changes, resource requirements, infrastructure damage, weather observations and floods. Works offline — reports are stored locally and synced later."
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader title="New report" subtitle="Fields adapt to the report type. All values are validated before submission." icon={<ClipboardPen className="size-4" />} />
          <div className="px-5 pb-5 pt-4"><FieldReportForm /></div>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Recent reports" subtitle="Latest submissions and their verification and sync status" icon={<History className="size-4" />} />
            {recent.length === 0 ? <EmptyState title="No reports yet" /> : (
              <ul className="divide-y divide-line px-2 py-2">
                {recent.map((r) => {
                  const sync = syncState(r.id);
                  return (
                    <li key={r.id}>
                      <Link to={canOpen('verification') ? `/dashboard/verification?r=${r.id}` : '/dashboard/field'} className="block rounded-md px-3 py-2.5 hover:bg-elevated">
                        <div className="flex items-center justify-between gap-2">
                          <span className="mono text-[11px] text-fg-subtle">{r.id}</span>
                          <span className="flex items-center gap-1.5">{r.origin === 'offline' && <SourceTag source="PROVISIONAL" />}{sync && <Badge tone={sync.tone}>{sync.label}</Badge>}<ReportBadge status={r.status} /></span>
                        </div>
                        <p className="mt-1 truncate text-[13px] font-semibold text-fg">{r.title}</p>
                        <p className="text-[11px] text-fg-subtle">{REPORT_CATEGORY_LABELS[r.category]} · {name(r.communityId)} · {timeAgo(r.submittedAt)}</p>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card className="flex gap-3 p-4 text-xs leading-relaxed text-fg-muted">
            <Info className="mt-0.5 size-4 shrink-0 text-brand" />
            <div className="space-y-1.5">
              <p><span className="font-semibold text-fg">What happens next.</span> Every report enters the verification queue with a timestamp, source and evidence.</p>
              <p>When verified: inventory counts replace system stock; population changes update demographics; road and flood reports close or restrict routes; weather observations override {DEMO_MODE ? 'simulated' : 'feed'} readings. Forecasts, allocations, routes and alerts recalculate automatically.</p>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
