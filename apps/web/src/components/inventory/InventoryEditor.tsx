import { useMemo, useState } from 'react';
import { Boxes, History, PencilLine } from 'lucide-react';
import { Modal, Button, Field, TextInput } from '@/components/common';
import { useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/hooks/useAuth';
import { useCategory } from '@/hooks/useModel';
import { toast } from '@/store/useToastStore';
import { depotCommitments, editableDepots, type InventoryAdjustKind } from '@aegis/core/engine/engine';
import { DEPOTS } from '@aegis/core/data/depots';
import type { InventoryChangeKind, InventoryLedgerEntry, ResourceKey } from '@/types';
import { fmt, fmtDateTime, timeAgo } from '@/utils/format';
import { cn } from '@/utils/cn';

export const CHANGE_LABELS: Record<InventoryChangeKind, string> = {
  increase: 'Stock increased', decrease: 'Stock decreased', count: 'Stock count', incoming: 'Incoming supply recorded', receive_incoming: 'Incoming supply received',
  damaged: 'Damaged stock', expired: 'Expired stock', lost: 'Lost stock', threshold: 'Minimum threshold', allocation: 'Allocated',
  allocation_cancelled: 'Allocation cancelled', delivery_received: 'Delivery received', report_applied: 'Verified field report',
};
const FIELD_LABEL: Record<InventoryLedgerEntry['field'], string> = { available: 'available', incoming: 'incoming', minThreshold: 'minimum', onHand: 'on hand' };

const DEPOT_KINDS: InventoryAdjustKind[] = ['increase', 'decrease', 'incoming', 'receive_incoming', 'damaged', 'expired', 'lost', 'count'];
const COMMUNITY_KINDS: InventoryAdjustKind[] = ['increase', 'decrease', 'damaged', 'expired', 'lost', 'count'];
const KIND_LABEL: Record<InventoryAdjustKind, string> = {
  increase: 'Increase available stock', decrease: 'Decrease available stock', incoming: 'Record incoming supply (in transit to depot)', receive_incoming: 'Receive incoming supply into stock',
  damaged: 'Write off damaged stock', expired: 'Write off expired stock', lost: 'Write off lost stock', count: 'Correct to physical count (discrepancy)',
};
const depotName = (id: string | null | undefined) => DEPOTS.find((d) => d.id === id)?.name ?? 'Depot';

/** District depots the signed-in operator may edit (administrators: all four; field operators: their district's). */
export function useEditableDepots() {
  const { role, zones } = useAuth();
  return useMemo(() => editableDepots(role.id, zones), [role.id, zones]);
}

export type InventoryTarget = { location: 'depot'; depotId?: string; resource: ResourceKey } | { location: 'community'; communityId: string; resource: ResourceKey };

/**
 * Inventory editor for one resource at a district depot (administrators: any depot; field operators: their district's
 * depot) or at a community (administrators). Every change needs a reason and is validated by the shared engine (no negative
 * stock, reserved stock protected, no receiving more than is incoming) and, in server mode, again by the API.
 */
export function InventoryEditor({ target, onClose }: { target: InventoryTarget; onClose: () => void }) {
  const cat = useCategory();
  const depots = useEditableDepots();
  const [depotId, setDepotId] = useState(target.location === 'depot' ? target.depotId ?? depots[0]?.id ?? '' : '');
  const stock = useAppStore((s) => s.depotStock.find((d) => d.depotId === depotId && d.resource === target.resource));
  const deliveries = useAppStore((s) => s.deliveries);
  const { reserved } = useMemo(() => depotCommitments(deliveries, depotId, target.resource), [deliveries, depotId, target.resource]);
  const community = useAppStore((s) => (target.location === 'community' ? s.communities.find((c) => c.id === target.communityId) : undefined));
  const adjustInventory = useAppStore((s) => s.adjustInventory);
  const setStockThreshold = useAppStore((s) => s.setStockThreshold);
  const kinds = target.location === 'depot' ? DEPOT_KINDS : COMMUNITY_KINDS;
  const [kind, setKind] = useState<InventoryAdjustKind>(kinds[0]);
  const [qty, setQty] = useState('');
  const [min, setMin] = useState(String(stock?.minThreshold ?? 0));
  const [minFor, setMinFor] = useState(depotId);
  if (minFor !== depotId) { setMinFor(depotId); setMin(String(stock?.minThreshold ?? 0)); }
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const unit = cat(target.resource).unit;

  const current = target.location === 'depot' ? stock?.available ?? 0 : community?.inventory[target.resource] ?? 0;
  const incoming = target.location === 'depot' ? stock?.incoming ?? 0 : 0;
  const q = qty.trim() === '' ? NaN : Number(qty);
  const removes = kind === 'decrease' || kind === 'damaged' || kind === 'expired' || kind === 'lost';
  const qtyError = !Number.isInteger(q) ? 'Enter a whole number.'
    : q < 0 ? 'Quantity cannot be negative.'
      : kind !== 'count' && q === 0 ? 'Enter a quantity greater than zero.'
        : removes && q > current ? `Only ${fmt(current)} ${unit} available — stock cannot go negative.`
          : kind === 'receive_incoming' && q > incoming ? `Only ${fmt(incoming)} ${unit} recorded as incoming.`
            : kind === 'count' && target.location === 'depot' && q < reserved ? `${fmt(reserved)} ${unit} are reserved for active allocations — the count cannot be lower.` : '';
  // A depot's physical count includes stock reserved for allocations that has not left yet.
  const after = !qtyError ? (kind === 'count' ? (target.location === 'depot' ? q - reserved : q) : kind === 'increase' || kind === 'receive_incoming' ? current + q : kind === 'incoming' ? current : current - q) : null;
  const reasonError = reason.trim().length < 3 ? 'A reason is required (recorded in the inventory history).' : '';
  const minNum = Number(min);
  const minChanged = target.location === 'depot' && min.trim() !== '' && Number.isInteger(minNum) && minNum >= 0 && minNum !== stock?.minThreshold;
  const minError = target.location === 'depot' && (min.trim() === '' || !Number.isInteger(minNum) || minNum < 0) ? 'Enter a whole number of 0 or more.' : '';
  const hasQty = qty.trim() !== '';

  const save = () => {
    setError('');
    if (!hasQty && !minChanged) return setError('Enter a quantity or change the minimum threshold.');
    if (reasonError) return setError(reasonError);
    if (hasQty) {
      if (qtyError) return setError(qtyError);
      const res = adjustInventory({ location: target.location, depotId: target.location === 'depot' ? depotId : null, communityId: target.location === 'community' ? target.communityId : null, resource: target.resource, kind, quantity: q, reason: reason.trim() });
      if (!res.ok) return setError(res.error);
    }
    if (minChanged) {
      const res = setStockThreshold(depotId, target.resource, minNum, reason.trim());
      if (!res.ok) return setError(res.error);
    }
    toast.success('Inventory updated', `${cat(target.resource).name}${community ? ` · ${community.name}` : ` · ${depotName(depotId)}`}${after !== null && hasQty ? `: ${fmt(current)} → ${fmt(after)} ${unit}` : ''}${minChanged ? ` · minimum ${fmt(minNum)}` : ''}. Forecasts and recommendations recalculated.`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={`Edit inventory — ${cat(target.resource).name}`}
      description={target.location === 'depot' ? `${depotName(depotId)} · ${DEPOTS.find((d) => d.id === depotId)?.region ?? ''} — stock used for allocations to this district` : `${community?.name} · ${community?.region} — local stock on hand`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} data-testid="inv-save">Save adjustment</Button></>}
    >
      <div className="space-y-4">
        {target.location === 'depot' && (depots.length > 1 ? (
          <Field label="District depot" htmlFor="inv-depot">
            <select id="inv-depot" className="field" value={depotId} onChange={(e) => setDepotId(e.target.value)}>
              {depots.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.region}</option>)}
            </select>
          </Field>
        ) : !depots.length ? <p role="alert" className="text-xs text-critical">No district depot is assigned to your account.</p> : null)}
        <div className={cn('grid gap-2 text-center', target.location === 'depot' ? 'grid-cols-4' : 'grid-cols-3')}>
          <div className="rounded-md border border-line bg-surface px-2 py-2"><p className="text-[10px] uppercase tracking-wider text-fg-subtle">{target.location === 'depot' ? 'Available' : 'On hand'}</p><p className="mono text-sm font-semibold text-fg" data-testid="inv-current">{fmt(current)}</p></div>
          {target.location === 'depot' ? <>
            <div className="rounded-md border border-line bg-surface px-2 py-2" title="Committed to active allocations, still in the depot"><p className="text-[10px] uppercase tracking-wider text-fg-subtle">Reserved</p><p className="mono text-sm font-semibold text-fg" data-testid="inv-reserved">{fmt(reserved)}</p></div>
            <div className="rounded-md border border-line bg-surface px-2 py-2"><p className="text-[10px] uppercase tracking-wider text-fg-subtle">Incoming</p><p className="mono text-sm font-semibold text-fg">{fmt(incoming)}</p></div>
            <div className="rounded-md border border-line bg-surface px-2 py-2"><p className="text-[10px] uppercase tracking-wider text-fg-subtle">Minimum</p><p className={cn('mono text-sm font-semibold', current < (stock?.minThreshold ?? 0) ? 'text-critical' : 'text-fg')}>{fmt(stock?.minThreshold ?? 0)}</p></div>
          </> : <div className="col-span-2 rounded-md border border-line bg-surface px-2 py-2 text-left text-[11px] text-fg-subtle">Unit: {unit}. Field operators report counts, damage and receipts; you apply official changes here.</div>}
        </div>
        <Field label="Adjustment" htmlFor="inv-kind">
          <select id="inv-kind" className="field" value={kind} onChange={(e) => setKind(e.target.value as InventoryAdjustKind)}>
            {kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label={kind === 'count' ? `Counted stock (${unit})${target.location === 'depot' ? ', including reserved' : ''}` : `Quantity (${unit})`} htmlFor="inv-qty" error={hasQty ? qtyError || undefined : undefined}
          hint={after !== null && hasQty ? (kind === 'incoming' ? `Incoming ${fmt(incoming)} → ${fmt(incoming + q)}` : `${target.location === 'depot' ? 'Available' : 'On hand'} ${fmt(current)} → ${fmt(after)}`) : target.location === 'depot' ? 'Leave empty to change only the minimum threshold.' : undefined}>
          <TextInput id="inv-qty" type="number" min={0} step={1} inputMode="numeric" value={qty} invalid={hasQty && !!qtyError} onChange={(e) => setQty(e.target.value)} />
        </Field>
        {target.location === 'depot' && (
          <Field label={`Minimum stock threshold (${unit})`} htmlFor="inv-min" error={minError || undefined} hint="Stock below this level is flagged in depot inventory.">
            <TextInput id="inv-min" type="number" min={0} step={1} value={min} invalid={!!minError} onChange={(e) => setMin(e.target.value)} />
          </Field>
        )}
        <Field label="Reason (required)" htmlFor="inv-reason">
          <textarea id="inv-reason" className="field min-h-20" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Pallets water-damaged in Dhemaji store, written off after inspection" maxLength={500} />
        </Field>
        {error && <p role="alert" className="rounded-md border border-critical/30 bg-critical/10 px-3 py-2 text-xs text-critical">{error}</p>}
        <InventoryHistoryList filter={(e) => e.resource === target.resource && (target.location === 'depot' ? e.location === 'depot' && e.depotId === depotId : e.communityId === target.communityId)} limit={5} compact />
      </div>
    </Modal>
  );
}

/** Inventory history entries visible to the signed-in user (district-scoped for field operators), newest first. */
export function InventoryHistoryList({ filter, limit = 50, compact }: { filter?: (e: InventoryLedgerEntry) => boolean; limit?: number; compact?: boolean }) {
  const ledger = useAppStore((s) => s.inventoryLedger);
  const communities = useAppStore((s) => s.communities);
  const { scope, zones } = useAuth();
  const cat = useCategory();
  const visible = (e: InventoryLedgerEntry) => {
    if (scope.global) return true;
    if (e.depotId) return zones.includes(DEPOTS.find((d) => d.id === e.depotId)?.region ?? '');
    return e.communityId ? scope.inScope(e.communityId) : false;
  };
  const rows = useMemo(() => ledger.filter((e) => visible(e) && (!filter || filter(e))).slice(0, limit), [ledger, scope, zones, filter, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  const place = (e: InventoryLedgerEntry) => (e.location === 'depot' ? (e.depotId ? depotName(e.depotId) : 'Depot network') : communities.find((c) => c.id === e.communityId)?.name ?? e.communityId);
  return (
    <div data-testid="inventory-history">
      <p className="eyebrow mb-2 flex items-center gap-1.5"><History className="size-3" />{compact ? 'Recent changes' : 'Inventory history'}</p>
      {rows.length === 0 ? <p className="text-[11px] text-fg-subtle">No inventory changes recorded yet.</p> : (
        <ul className="divide-y divide-line/60 rounded-md border border-line">
          {rows.map((e) => (
            <li key={e.id} className="px-3 py-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-fg">{CHANGE_LABELS[e.kind]} · {cat(e.resource).shortName}{!compact && <span className="font-normal text-fg-subtle"> · {place(e)}</span>}</span>
                <span className={cn('mono', e.after > e.before ? 'text-success' : e.after < e.before ? 'text-critical' : 'text-fg-muted')}>{fmt(e.before)} → {fmt(e.after)} <span className="text-fg-subtle">{FIELD_LABEL[e.field]}</span></span>
              </div>
              <p className="text-fg-muted">{e.reason}{e.ref && <span className="mono text-fg-subtle"> · {e.ref}</span>}</p>
              <p className="text-[10px] text-fg-subtle" title={fmtDateTime(e.at)}>{e.by} · {timeAgo(e.at)}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Small "Edit" trigger: depot stock for operators who may edit a depot (district-scoped), community stock for administrators. */
export function EditInventoryButton({ target, label = 'Edit' }: { target: InventoryTarget; label?: string }) {
  const { can } = useAuth();
  const depots = useEditableDepots();
  const [open, setOpen] = useState(false);
  const allowed = target.location === 'depot' ? (target.depotId ? can('inventory.depot', { depotId: target.depotId }) : depots.length > 0) : can('inventory.central') && can('inventory.edit', { communityId: target.communityId });
  if (!allowed) return null;
  return (
    <>
      <button type="button" className="inline-flex items-center gap-1 font-semibold text-brand hover:text-brand-bright" onClick={() => setOpen(true)} data-testid={`edit-inv-${target.location === 'depot' ? target.depotId ?? 'depot' : target.communityId}-${target.resource}`}>
        <PencilLine className="size-3" />{label}
      </button>
      {open && <InventoryEditor target={target} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * District depot inventory: available, reserved, in-transit, incoming and minimum stock per resource, an Edit action per
 * resource and the depot's adjustment history. Field operators see only their district's depot; administrators switch
 * between all four.
 */
export function DepotInventoryPanel({ onClose, initialDepotId }: { onClose: () => void; initialDepotId?: string }) {
  const depots = useEditableDepots();
  const [depotId, setDepotId] = useState(initialDepotId ?? depots[0]?.id ?? '');
  const rows = useAppStore((s) => s.depotStock);
  const categories = useAppStore((s) => s.categories);
  const deliveries = useAppStore((s) => s.deliveries);
  const [editing, setEditing] = useState<ResourceKey | null>(null);
  const depot = DEPOTS.find((d) => d.id === depotId);
  const stock = categories.filter((c) => c.enabled).map((c) => ({ c, row: rows.find((r) => r.depotId === depotId && r.resource === c.key), ...depotCommitments(deliveries, depotId, c.key) }));
  return (
    <Modal open onClose={onClose} size="lg" title="Edit depot inventory" description={depot ? `${depot.name} · ${depot.region} — every change needs a reason and is recorded in the depot history` : 'No district depot is assigned to your account.'}
      footer={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      {depots.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="District depot">
          {depots.map((d) => (
            <button key={d.id} type="button" role="tab" aria-selected={d.id === depotId} data-testid={`depot-tab-${d.id}`} onClick={() => setDepotId(d.id)}
              className={cn('rounded-md border px-2.5 py-1 text-[11px] font-semibold', d.id === depotId ? 'border-brand bg-brand/10 text-brand' : 'border-line text-fg-muted hover:text-fg')}>
              {d.region}
            </button>
          ))}
        </div>
      )}
      {depot && (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="w-full min-w-[560px] text-[12px]" data-testid="depot-stock-table">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-fg-subtle">
                <th className="px-3 py-2 font-semibold">Resource</th><th className="px-3 py-2 text-right font-semibold">Available</th>
                <th className="px-3 py-2 text-right font-semibold" title="Committed to active allocations, still in the depot">Reserved</th>
                <th className="px-3 py-2 text-right font-semibold">In transit</th><th className="px-3 py-2 text-right font-semibold">Incoming</th>
                <th className="px-3 py-2 text-right font-semibold">Minimum</th><th className="px-3 py-2" />
              </tr></thead>
              <tbody>
                {stock.map(({ c, row, reserved, inTransit }) => {
                  const below = !!row && row.available < row.minThreshold;
                  return (
                    <tr key={c.key} className="border-t border-line/60" data-testid={`depot-row-${c.key}`}>
                      <td className="px-3 py-2 font-semibold text-fg">{c.name} <span className="font-normal text-fg-subtle">({c.unit})</span></td>
                      <td className={cn('mono px-3 py-2 text-right', below ? 'text-critical' : 'text-fg')} data-testid={`depot-available-${c.key}`}>{row ? fmt(row.available) : '—'}</td>
                      <td className="mono px-3 py-2 text-right text-fg-muted">{fmt(reserved)}</td>
                      <td className="mono px-3 py-2 text-right text-fg-muted">{fmt(inTransit)}</td>
                      <td className="mono px-3 py-2 text-right text-fg-muted">{row ? fmt(row.incoming) : '—'}</td>
                      <td className="mono px-3 py-2 text-right text-fg-muted">{row ? fmt(row.minThreshold) : '—'}{below && <span className="ml-1 text-critical">↓</span>}</td>
                      <td className="px-3 py-2 text-right text-[11px]">
                        {row && <button type="button" className="inline-flex items-center gap-1 font-semibold text-brand hover:text-brand-bright" onClick={() => setEditing(c.key)} data-testid={`edit-inv-${depotId}-${c.key}`}><PencilLine className="size-3" />Edit</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-fg-subtle">Reserved and in-transit stock is committed to active allocations and already excluded from available stock; it cannot be adjusted away. Allocations to {depot.region} draw on this depot.</p>
          <InventoryHistoryList filter={(e) => e.location === 'depot' && e.depotId === depotId} limit={30} />
        </div>
      )}
      {editing && <InventoryEditor key={`${depotId}:${editing}`} target={{ location: 'depot', depotId, resource: editing }} onClose={() => setEditing(null)} />}
    </Modal>
  );
}

/** "Edit inventory" trigger for district depot stock, shown only to operators who may edit at least one depot. */
export function DepotInventoryButton({ label = 'Edit inventory', className }: { label?: string; className?: string }) {
  const depots = useEditableDepots();
  const [open, setOpen] = useState(false);
  if (!depots.length) return null;
  return (
    <>
      <button type="button" className={cn('inline-flex items-center gap-1 text-xs font-semibold text-brand hover:text-brand-bright', className)} onClick={() => setOpen(true)} data-testid="depot-inventory-open">
        <Boxes className="size-3.5" />{label}
      </button>
      {open && <DepotInventoryPanel onClose={() => setOpen(false)} />}
    </>
  );
}
