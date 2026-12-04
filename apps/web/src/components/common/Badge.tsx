import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';
import type { AlertSeverity, DataSource, DeliveryStatus, Priority, ReportStatus, RiskLevel, RoadStatus } from '@/types';
import { deliveryLabel, deliveryTone, priorityTone, reportLabel, reportTone, riskLabel, riskTone, roadTone, severityTone, sourceTone, toneBg, toneSoft, type Tone } from './tone';

export function Badge({ tone = 'neutral', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset whitespace-nowrap', toneSoft[tone], className)}>
      {dot && <span className={cn('size-1.5 rounded-full', toneBg[tone])} />}
      {children}
    </span>
  );
}

export const RiskBadge = ({ risk }: { risk: RiskLevel }) => <Badge tone={riskTone[risk]} dot>{riskLabel[risk]}</Badge>;
export const PriorityBadge = ({ priority }: { priority: Priority }) => <Badge tone={priorityTone[priority]}>{priority.charAt(0).toUpperCase() + priority.slice(1)}</Badge>;
export const DeliveryBadge = ({ status }: { status: DeliveryStatus }) => <Badge tone={deliveryTone[status]} dot>{deliveryLabel[status]}</Badge>;
export const ReportBadge = ({ status }: { status: ReportStatus }) => <Badge tone={reportTone[status]} dot>{reportLabel[status]}</Badge>;
export const DemoTag = ({ children = 'Demo data' }: { children?: ReactNode }) => (
  <span className="inline-flex items-center gap-1 rounded-sm border border-dashed border-line-strong px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{children}</span>
);

const SOURCE_HINT: Record<DataSource, string> = {
  LIVE: 'Live feed',
  SIMULATED: 'Simulated demo data — not a live feed',
  CACHED: 'Served from the local offline cache',
  MANUAL: 'Entered or verified by an operator',
  STALE: 'Older than the freshness window',
  PROVISIONAL: 'Calculated offline — will be confirmed after sync',
  DATABASE: 'Stored in the AEGIS PostgreSQL database',
  MODELLED: 'Computed by the AEGIS rule-based model from database and feed inputs — not an external live feed',
  UNAVAILABLE: 'No source configured or the feed has not succeeded — no value is shown',
};
/** Data-provenance label used on every data panel. */
export const SourceTag = ({ source, className }: { source: DataSource; className?: string }) => (
  <span title={SOURCE_HINT[source]} className={cn('inline-flex items-center rounded-sm px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] ring-1 ring-inset', toneSoft[sourceTone[source]], className)}>{source}</span>
);
export const SeverityBadge = ({ severity }: { severity: AlertSeverity }) => <Badge tone={severityTone[severity]} dot>{severity.charAt(0).toUpperCase() + severity.slice(1)}</Badge>;
export const RoadBadge = ({ status }: { status: RoadStatus }) => <Badge tone={roadTone[status]} dot>{status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
