import type { AlertSeverity, DataSource, DeliveryStatus, Priority, ReportStatus, RiskLevel, RoadStatus } from '@/types';

export type Tone = 'brand' | 'success' | 'warning' | 'critical' | 'info' | 'neutral';

export const toneText: Record<Tone, string> = {
  brand: 'text-brand', success: 'text-success', warning: 'text-warning', critical: 'text-critical', info: 'text-info', neutral: 'text-fg-muted',
};
export const toneBg: Record<Tone, string> = {
  brand: 'bg-brand', success: 'bg-success', warning: 'bg-warning', critical: 'bg-critical', info: 'bg-info', neutral: 'bg-fg-subtle',
};
export const toneSoft: Record<Tone, string> = {
  brand: 'bg-brand/12 text-brand-bright ring-brand/25',
  success: 'bg-success/12 text-success ring-success/25',
  warning: 'bg-warning/12 text-warning ring-warning/25',
  critical: 'bg-critical/12 text-critical ring-critical/25',
  info: 'bg-info/12 text-info ring-info/25',
  neutral: 'bg-elevated text-fg-muted ring-line-strong',
};

export const riskTone: Record<RiskLevel, Tone> = { critical: 'critical', warning: 'warning', stable: 'success' };
export const priorityTone: Record<Priority, Tone> = { critical: 'critical', high: 'brand', medium: 'warning', low: 'neutral' };
export const deliveryTone: Record<DeliveryStatus, Tone> = { pending: 'neutral', assigned: 'info', in_transit: 'brand', delayed: 'critical', completed: 'success' };
export const reportTone: Record<ReportStatus, Tone> = { pending: 'info', verified: 'success', rejected: 'critical', needs_evidence: 'warning' };

export const deliveryLabel: Record<DeliveryStatus, string> = { pending: 'Pending', assigned: 'Assigned', in_transit: 'In transit', delayed: 'Delayed', completed: 'Completed' };
export const reportLabel: Record<ReportStatus, string> = { pending: 'Awaiting review', verified: 'Verified', rejected: 'Rejected', needs_evidence: 'Needs evidence' };
export const riskLabel: Record<RiskLevel, string> = { critical: 'Critical', warning: 'Warning', stable: 'Stable' };

export const severityTone: Record<AlertSeverity, Tone> = { critical: 'critical', high: 'brand', medium: 'warning', low: 'neutral' };
export const roadTone: Record<RoadStatus, Tone> = { open: 'success', restricted: 'warning', closed: 'critical' };
export const sourceTone: Record<DataSource, Tone> = { LIVE: 'success', SIMULATED: 'neutral', CACHED: 'info', MANUAL: 'brand', STALE: 'warning', PROVISIONAL: 'warning', DATABASE: 'info', MODELLED: 'brand', UNAVAILABLE: 'neutral' };
