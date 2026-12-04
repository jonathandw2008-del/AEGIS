import type { FieldReport, HydrologicalRisk, ReportStatus, RoadState } from '../types/index';

export const VERIFY_ACTIONS: Record<Exclude<ReportStatus, 'pending'>, { label: string; past: string }> = {
  verified: { label: 'Verify report', past: 'Verified' },
  rejected: { label: 'Reject report', past: 'Rejected' },
  needs_evidence: { label: 'Request evidence', past: 'Additional evidence requested' },
};

/** Illustrative confidence band (demo values, not a calibrated model). */
export function confidenceBand(c: number): { label: string; tone: 'success' | 'warning' | 'critical' } {
  if (c >= 75) return { label: 'High', tone: 'success' };
  if (c >= 50) return { label: 'Moderate', tone: 'warning' };
  return { label: 'Low', tone: 'critical' };
}

/** Suggests a next action for the verifier — never auto-applies it. */
export function suggestedAction(r: FieldReport, onHandDays: number | null): { action: ReportStatus; why: string } {
  if (r.evidence.length === 0) return { action: 'needs_evidence', why: 'No supporting evidence attached.' };
  if (onHandDays !== null && onHandDays > 14 && r.resource) return { action: 'rejected', why: `Inventory shows ${onHandDays.toFixed(0)} days of stock, which contradicts the report.` };
  if (r.confidence >= 70 && r.evidence.length >= 1) return { action: 'verified', why: 'High source confidence with corroborating evidence.' };
  return { action: 'needs_evidence', why: 'Moderate confidence — corroboration recommended.' };
}

export function applyVerification(r: FieldReport, status: ReportStatus, by: string, note: string): FieldReport {
  return { ...r, status, history: [...r.history, { status, at: new Date().toISOString(), by, note }] };
}

export interface ReliabilityCheck { label: string; pass: boolean | null; detail: string; weight: number }

/**
 * Rule-based reliability assessment shown to the verifier. It never verifies automatically:
 * it lists corroborating and contradicting signals so a human can decide.
 */
export function reliabilityAssessment(
  r: FieldReport,
  ctx: { reports: FieldReport[]; onHandDays: number | null; hydro?: HydrologicalRisk; gaugeWarningM?: number; road?: RoadState },
): { score: number; checks: ReliabilityCheck[] } {
  const checks: ReliabilityCheck[] = [];
  checks.push({ label: 'Evidence attached', pass: r.evidence.length > 0, detail: r.evidence.length ? `${r.evidence.length} item(s): ${r.evidence.map((e) => e.kind).join(', ')}` : 'No evidence attached', weight: 25 });
  checks.push({ label: 'Location evidence', pass: r.evidence.some((e) => e.kind === 'gps') ? true : null, detail: r.evidence.some((e) => e.kind === 'gps') ? 'Geotag present' : 'No GPS/geotag — not required', weight: 10 });
  const sameSource = ctx.reports.filter((x) => x.source === r.source && x.id !== r.id && x.status !== 'pending');
  const okRatio = sameSource.length ? sameSource.filter((x) => x.status === 'verified').length / sameSource.length : null;
  checks.push({ label: 'Source track record', pass: okRatio === null ? null : okRatio >= 0.5, detail: okRatio === null ? 'No prior decided reports from this source' : `${Math.round(okRatio * 100)}% of ${sameSource.length} prior report(s) verified`, weight: 15 });
  const recent = ctx.reports.filter((x) => x.id !== r.id && x.communityId === r.communityId && x.status !== 'rejected'
    && Math.abs(+new Date(x.submittedAt) - +new Date(r.submittedAt)) < 72 * 3_600_000
    && ((r.resource && x.resource === r.resource) || x.category === r.category || (r.payload?.roadId && x.payload?.roadId === r.payload.roadId)));
  checks.push({ label: 'Corroborating reports (72 h)', pass: recent.length > 0 ? true : null, detail: recent.length ? recent.map((x) => x.id).join(', ') : 'None found', weight: 15 });
  if (r.resource && ctx.onHandDays !== null && (r.category.endsWith('shortage') || r.category === 'medical_emergency')) {
    checks.push({ label: 'Consistent with inventory', pass: ctx.onHandDays <= 14, detail: `Inventory shows ${ctx.onHandDays.toFixed(1)} days on hand`, weight: 20 });
  }
  if (r.payload?.gaugeId && ctx.hydro) {
    const consistent = ctx.hydro.levelM >= (ctx.gaugeWarningM ?? 0) * 0.85 || ctx.hydro.peakM >= (ctx.gaugeWarningM ?? 0);
    checks.push({ label: 'Consistent with river gauge', pass: consistent, detail: `Gauge reads ${ctx.hydro.levelM} m (warning ${ctx.gaugeWarningM} m), forecast peak ${ctx.hydro.peakM} m`, weight: 20 });
  }
  if (r.payload?.roadId && ctx.road && !r.payload.gaugeId) {
    checks.push({ label: 'Consistent with road conditions', pass: ctx.road.status !== 'open' || ctx.road.forecastStatus !== 'open' || ctx.road.condition < 60, detail: `${ctx.road.name}: modelled ${ctx.road.status}, condition ${ctx.road.condition}/100`, weight: 15 });
  }
  checks.push({ label: 'Source confidence', pass: r.confidence >= 60, detail: `${r.confidence}/100 (illustrative)`, weight: 15 });
  const decided = checks.filter((c) => c.pass !== null);
  const total = decided.reduce((s, c) => s + c.weight, 0) || 1;
  const score = Math.round((decided.filter((c) => c.pass).reduce((s, c) => s + c.weight, 0) / total) * 100);
  return { score, checks };
}
