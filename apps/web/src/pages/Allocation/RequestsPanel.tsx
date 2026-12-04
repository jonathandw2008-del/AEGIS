import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Inbox, Undo2, XCircle } from 'lucide-react';
import { Card, CardHeader, Badge, Button, Modal, Field, TextInput, PriorityBadge, RiskBadge, EmptyState } from '@/components/common';
import { useAppStore } from '@/store/useAppStore';
import { useModel, useCategory, useCommunityName } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/store/useToastStore';
import { routeOptions, cargoKg } from '@/services/routeService';
import { DEPOTS, VEHICLES } from '@/data/depots';
import type { AllocationRequest } from '@/types';
import { fmt, fmtDays, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';

/**
 * Coordinator → administrator supply requests. Shared records: coordinators see their zones' requests
 * (and can withdraw their own); administrators approve (creating a real allocation + delivery) or decline.
 */
export function RequestsPanel({ requests, highlight }: { requests: AllocationRequest[]; highlight: string | null }) {
  const { can } = useAuth();
  const session = useAppStore((s) => s.session);
  const centralStock = useAppStore((s) => s.centralStock);
  const depotStock = useAppStore((s) => s.depotStock);
  const communities = useAppStore((s) => s.communities);
  const { byId, env, telemetry } = useModel();
  const { reviewAllocationRequest, withdrawAllocationRequest } = useAppStore.getState();
  const cat = useCategory();
  const name = useCommunityName();
  const approve = can('allocation.approve');
  const [review, setReview] = useState<{ r: AllocationRequest; decision: 'approved' | 'declined' } | null>(null);
  const [note, setNote] = useState('');
  const [qty, setQty] = useState('');

  const sorted = [...requests].sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || +new Date(b.requestedAt) - +new Date(a.requestedAt));

  const openReview = (r: AllocationRequest, decision: 'approved' | 'declined') => { setReview({ r, decision }); setNote(''); setQty(String(r.quantity)); };
  const submit = () => {
    if (!review) return;
    const { r, decision } = review;
    let opts = {};
    if (decision === 'approved') {
      const free = VEHICLES.filter((v) => telemetry.find((t) => t.vehicleId === v.id)?.status === 'available');
      const best = routeOptions(env.roadsByCommunity.get(r.communityId) ?? [], { weather: env.weather.get(r.communityId), cargoKg: cargoKg(r.resource, Number(qty)), priority: r.priority, vehicle: null, vehicles: free }).find((o) => o.recommended && o.feasible);
      const f = byId.get(r.communityId)?.forecasts[r.resource];
      opts = { quantity: Math.round(Number(qty)), score: f?.riskScore, risk: f?.risk, ...(best ? { routeId: best.road.id, etaHours: best.hours } : {}) };
    }
    const res = reviewAllocationRequest(r.id, decision, note, opts);
    if (res.ok) {
      toast.success(decision === 'approved' ? `Request ${r.id} approved` : `Request ${r.id} declined`, decision === 'approved' ? 'Allocation and delivery created; the coordinator sees the update in their portal.' : 'The coordinator sees your reason in their portal.');
      setReview(null);
    } else toast.error('Cannot complete review', res.error);
  };

  const qtyNum = Number(qty);
  const reviewDepot = review ? communities.find((c) => c.id === review.r.communityId)?.depotId : undefined;
  const stock = review ? depotStock.find((d) => d.depotId === reviewDepot && d.resource === review.r.resource) ?? centralStock.find((c) => c.key === review.r.resource) : null;
  const depotLabel = DEPOTS.find((d) => d.id === reviewDepot)?.name ?? 'depot';
  const qtyError = review?.decision === 'approved' ? (!Number.isFinite(qtyNum) || qtyNum <= 0 ? 'Quantity must be greater than zero.' : stock && qtyNum > stock.available ? `Only ${fmt(stock.available)} available at ${depotLabel}.` : null) : null;

  return (
    <Card className="mt-4" data-testid="requests-panel">
      <CardHeader title={approve ? 'Coordinator supply requests' : 'Supply requests for your zones'} subtitle={approve ? 'Approve into an allocation and delivery, or decline with a reason. Decisions are audited.' : 'Requests you and other coordinators raised for your zones, and their outcome.'} icon={<Inbox className="size-4" />} />
      {sorted.length === 0 ? <EmptyState title="No requests" description={approve ? 'Coordinators have not raised any supply requests.' : 'Raise a request from the Recommendations tab.'} icon={<Inbox className="size-5" />} /> : (
        <ul className="mt-3 divide-y divide-line/60">
          {sorted.map((r) => {
            const a = byId.get(r.communityId);
            const f = a?.forecasts[r.resource];
            const mine = r.requestedById === session?.operatorId;
            return (
              <li key={r.id} className={cn('flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center', highlight === r.id && 'bg-brand/[0.06]')}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono text-[11px] text-fg-subtle">{r.id}</span>
                    <PriorityBadge priority={r.priority} />
                    {a && <RiskBadge risk={a.risk} />}
                    <Badge tone={r.status === 'approved' ? 'success' : r.status === 'declined' ? 'critical' : 'warning'}>{r.status}</Badge>
                  </div>
                  <p className="mt-1 text-[14px] font-semibold text-fg">{fmt(r.quantity)} {cat(r.resource).unit} {cat(r.resource).name.toLowerCase()} → {name(r.communityId)}</p>
                  <p className="text-[12px] text-fg-muted">“{r.reason}”</p>
                  <p className="mt-0.5 text-[11px] text-fg-subtle">
                    {r.requestedBy}{mine ? ' (you)' : ''} · {timeAgo(r.requestedAt)}{f ? ` · current cover ${fmtDays(f.daysRemaining)}` : ''}
                    {r.status !== 'pending' && <> · {r.status} by {r.reviewedBy}{r.reviewNote ? `: ${r.reviewNote}` : ''}</>}
                    {r.allocationId && <> · <Link to="/dashboard/routes" className="text-brand hover:text-brand-bright">allocation {r.allocationId}</Link></>}
                  </p>
                </div>
                {r.status === 'pending' && (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {approve && <Button size="sm" variant="success" icon={<CheckCircle2 className="size-3.5" />} onClick={() => openReview(r, 'approved')}>Approve</Button>}
                    {approve && <Button size="sm" variant="secondary" icon={<XCircle className="size-3.5" />} onClick={() => openReview(r, 'declined')}>Decline</Button>}
                    {(mine || approve) && <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={() => { const res = withdrawAllocationRequest(r.id); if (res.ok) toast.info(`Request ${r.id} withdrawn`); }}>Withdraw</Button>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Modal
        open={!!review}
        onClose={() => setReview(null)}
        size="sm"
        title={review?.decision === 'approved' ? `Approve ${review?.r.id}` : `Decline ${review?.r.id}`}
        description={review ? `${name(review.r.communityId)} · ${cat(review.r.resource).name} · requested by ${review.r.requestedBy}` : ''}
        footer={<><Button variant="ghost" onClick={() => setReview(null)}>Cancel</Button><Button variant={review?.decision === 'approved' ? 'success' : 'danger'} disabled={review?.decision === 'declined' ? !note.trim() : !!qtyError} onClick={submit}>{review?.decision === 'approved' ? 'Approve & allocate' : 'Decline'}</Button></>}
      >
        <div className="space-y-3">
          {review?.decision === 'approved' && (
            <Field label={`Quantity (${cat(review.r.resource).unit})`} htmlFor="rq-q" error={qtyError ?? undefined} hint={stock ? `${depotLabel} available: ${fmt(stock.available)}` : undefined}>
              <TextInput id="rq-q" type="number" value={qty} invalid={!!qtyError} onChange={(e) => setQty(e.target.value)} />
            </Field>
          )}
          <Field label={review?.decision === 'declined' ? 'Reason (required)' : 'Approval note (optional)'} htmlFor="rq-n" error={review?.decision === 'declined' && !note.trim() ? 'The coordinator will see this reason.' : undefined}>
            <textarea id="rq-n" className="field min-h-20" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {review?.decision === 'approved' && <p className="text-[11px] text-fg-subtle">Approval reduces depot stock and creates a delivery on the best feasible route (vehicle assigned later in Routes & Fleet).</p>}
        </div>
      </Modal>
    </Card>
  );
}
