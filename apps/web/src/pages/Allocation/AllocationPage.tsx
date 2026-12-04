import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Boxes, CheckCircle2, ClipboardList, Inbox, Info, PackageCheck, PackagePlus, Scale, Sparkles, Truck, Undo2, Zap, XCircle, WifiOff, Route as RouteIcon, History, PencilLine } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import {
  Card, CardHeader, KpiCard, FilterSelect, PriorityBadge, RiskBadge, DataTable, Button, ConfirmDialog, Field, TextInput, Meter, Badge, Tabs, SearchInput, SourceTag, Modal, type Column,
} from '@/components/common';
import { useModel, useCategory, useCommunityName } from '@/hooks/useModel';
import { useAuth } from '@/hooks/useAuth';
import { RestrictedNotice } from '@/components/auth/AccessDenied';
import { RequestsPanel } from './RequestsPanel';
import { DepotInventoryPanel, EditInventoryButton, InventoryHistoryList, useEditableDepots } from '@/components/inventory/InventoryEditor';
import { depotCommitments } from '@aegis/core/engine/engine';
import { useAppStore } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { suggestVehicleType, priorityLevel } from '@/services/allocationService';
import { DEPOTS, VEHICLES } from '@/data/depots';
import { cargoKg, routeOptions } from '@/services/routeService';
import type { Allocation, Priority, Recommendation, ResourceKey } from '@/types';
import { fmt, fmtCompact, fmtDateTime, fmtDays } from '@/utils/format';
import { cn } from '@/utils/cn';

export default function AllocationPage() {
  const [params] = useSearchParams();
  const { assessments, byId, recommendations, networkDemand, env, telemetry, offline } = useModel();
  const decisions = useAppStore((s) => s.decisions);
  const centralStock = useAppStore((s) => s.centralStock);
  const depotStock = useAppStore((s) => s.depotStock);
  const { can, scope, role, canOpen } = useAuth();
  const approve = can('allocation.approve');
  const requestMode = !approve && can('allocation.request');
  const allocations = useAppStore((s) => s.allocations).filter((x) => scope.inScope(x.communityId));
  const requests = useAppStore((s) => s.allocationRequests).filter((x) => scope.inScope(x.communityId));
  const requestAllocation = useAppStore((s) => s.requestAllocation);
  const [tab, setTab] = useState<'recommendations' | 'requests'>(params.get('tab') === 'requests' ? 'requests' : 'recommendations');
  const [reqReason, setReqReason] = useState('');
  const [reqPriority, setReqPriority] = useState<Priority | ''>('');
  const categories = useAppStore((s) => s.categories).filter((c) => c.enabled);
  const thresholds = useAppStore((s) => s.thresholds);
  const { confirmAllocation, cancelAllocation, receiveCentralIncoming, decideRecommendation } = useAppStore.getState();
  const [routeId, setRouteId] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [approvalNote, setApprovalNote] = useState('');
  const cat = useCategory();
  const name = useCommunityName();

  const [communityId, setCommunityId] = useState(params.get('c') ?? recommendations[0]?.communityId ?? assessments[0].community.id);
  const [resource, setResource] = useState<ResourceKey>((params.get('r') as ResourceKey) ?? recommendations.find((r) => r.communityId === communityId)?.resource ?? 'water');
  const [qty, setQty] = useState('');
  const [vehicle, setVehicle] = useState<string>('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [qFilter, setQFilter] = useState('');
  const [resFilter, setResFilter] = useState<ResourceKey | 'all'>('all');
  const [prioFilter, setPrioFilter] = useState<Priority | 'all'>('all');
  const [histTab, setHistTab] = useState<'active' | 'all'>('active');

  useEffect(() => {
    if (params.get('tab') === 'requests') setTab('requests');
    const c = params.get('c');
    const r = params.get('r') as ResourceKey | null;
    if (c) setCommunityId(c);
    if (r) setResource(r);
    else if (c) {
      const first = recommendations.find((x) => x.communityId === c);
      if (first) setResource(first.resource);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const a = byId.get(communityId)!;
  const f = a.forecasts[resource];
  // Allocations draw on the district depot serving the community (network total as a fallback for older caches).
  const stock = depotStock.find((d) => d.depotId === a.community.depotId && d.resource === resource) ?? centralStock.find((s) => s.key === resource)!;
  const depotLabel = DEPOTS.find((d) => d.id === a.community.depotId)?.name ?? 'depot';
  const rec = recommendations.find((r) => r.communityId === communityId && r.resource === resource);
  const required = f ? Math.max(0, Math.round(f.dailyDemand * thresholds.targetCoverageDays - f.stock - f.incoming)) : 0;
  const recommended = rec?.recommended ?? 0;
  const priority: Priority = rec?.priority ?? priorityLevel(f?.riskScore ?? 0);

  useEffect(() => {
    setQty(recommended ? String(recommended) : '');
    const t = suggestVehicleType(a.community.accessibility, priority, resource);
    const free = new Set(telemetry.filter((x) => x.status === 'available').map((x) => x.vehicleId));
    setVehicle(VEHICLES.find((v) => v.type === t && free.has(v.id))?.id ?? '');
    setRouteId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [communityId, resource, recommended]);

  const qtyNum = Math.round(Number(qty));
  const qtyError = !qty ? 'Enter a quantity.' : !Number.isFinite(qtyNum) || qtyNum <= 0 ? 'Quantity must be greater than zero.' : !requestMode && qtyNum > stock.available ? `Exceeds ${depotLabel} stock (${fmt(stock.available)} ${cat(resource).unit}).` : null;
  const overRequired = !qtyError && qtyNum > required && required > 0;

  // Route & vehicle feasibility
  const tStatus = new Map(telemetry.map((t) => [t.vehicleId, t.status]));
  const vehicleObj = VEHICLES.find((v) => v.id === vehicle) ?? null;
  const kg = cargoKg(resource, Number.isFinite(qtyNum) ? qtyNum : 0);
  const options = routeOptions(env.roadsByCommunity.get(communityId) ?? [], {
    weather: env.weather.get(communityId), cargoKg: kg, priority,
    vehicle: vehicleObj, vehicles: vehicleObj ? undefined : VEHICLES.filter((v) => tStatus.get(v.id) === 'available'),
  });
  const chosen = options.find((o) => o.road.id === routeId) ?? options.find((o) => o.recommended) ?? options[0];
  const routeError = !chosen?.feasible ? (chosen?.infeasibleReason ?? 'No feasible route to this community right now.') : null;
  const vehicleError = vehicleObj && tStatus.get(vehicleObj.id) !== 'available' ? `${vehicleObj.callsign} is not available (${tStatus.get(vehicleObj.id)?.replace('_', ' ')}).` : null;
  const blockError = qtyError ?? vehicleError ?? routeError;

  const doConfirm = () => {
    const route = chosen?.feasible ? { routeId: chosen.road.id, etaHours: chosen.hours } : {};
    if (rec) {
      const r = decideRecommendation(rec, 'approved', approvalNote.trim(), { quantity: qtyNum, vehicleId: vehicle || null, ...route });
      if (r.ok) toast.success(offline ? 'Approved provisionally' : 'Recommendation approved', `${fmt(qtyNum)} ${cat(resource).unit} ${cat(resource).shortName} → ${a.community.name} via ${chosen?.road.name}.${offline ? ' Will sync when online.' : ''}`);
      else toast.error('Allocation blocked', r.error);
    } else {
      const res = confirmAllocation({ communityId, resource, quantity: qtyNum, priority, score: f?.riskScore ?? 0, risk: f?.risk ?? 'stable', rationale: approvalNote.trim() ? `Manual allocation: ${approvalNote.trim()}` : 'Manual allocation by operator.', vehicleId: vehicle || null, ...route });
      if (res.ok) toast.success(`Allocation ${res.allocation.id} ${offline ? 'saved provisionally' : 'confirmed'}`, `${fmt(qtyNum)} ${cat(resource).unit} ${cat(resource).shortName} → ${a.community.name}. Delivery ${res.allocation.deliveryId} created.`);
      else toast.error('Allocation blocked', res.error);
    }
    setApprovalNote('');
  };
  const doRequest = () => {
    const r = requestAllocation({ communityId, resource, quantity: qtyNum, priority: reqPriority || priority, reason: reqReason });
    if (r.ok) {
      toast.success('Request sent for approval', `${fmt(qtyNum)} ${cat(resource).unit} ${cat(resource).shortName} → ${a.community.name}. An administrator will approve or decline it.`);
      setReqReason('');
      setTab('requests');
    } else toast.error('Request not sent', r.error);
  };
  const doReject = () => {
    if (!rec) return;
    const r = decideRecommendation(rec, 'rejected', rejectReason);
    if (r.ok) { toast.info('Recommendation rejected', 'Reason recorded in Governance & Audit.'); setRejectOpen(false); setRejectReason(''); }
    else toast.error('Cannot reject', r.error);
  };
  const lastDecision = (id: string) => decisions.find((d) => d.recommendationId === id);

  const criticalRecs = recommendations.filter((r) => r.priority === 'critical' && r.recommended > 0);
  const doBatch = () => {
    let ok = 0;
    criticalRecs.forEach((r) => {
      const res = useAppStore.getState().decideRecommendation(r, 'approved', 'Batch approval of critical recommendations');
      if (res.ok) ok++;
    });
    toast.success(`${ok} critical allocations confirmed`, 'Deliveries created in Route Monitor (pending vehicle assignment).');
  };

  const queue = recommendations.filter(
    (r) =>
      (resFilter === 'all' || r.resource === resFilter) &&
      (prioFilter === 'all' || r.priority === prioFilter) &&
      (!qFilter || name(r.communityId).toLowerCase().includes(qFilter.toLowerCase())),
  );

  const totalRecommendedByRes = useMemo(() => {
    const m = {} as Record<string, number>;
    recommendations.forEach((r) => (m[r.resource] = (m[r.resource] ?? 0) + r.recommended));
    return m;
  }, [recommendations]);
  // Depot inventory card: field operators see their own district depot; global roles see the network totals of all four.
  const editable = useEditableDepots();
  const [depotPanel, setDepotPanel] = useState(false);
  const deliveries = useAppStore((s) => s.deliveries);
  const ownDepots = scope.global ? [] : DEPOTS.filter((d) => scope.zones.includes(d.region));
  const ownDepotIds = new Set(ownDepots.map((d) => d.id));
  const communitiesAll = useAppStore((s) => s.communities);
  const depotCardRows = scope.global
    ? centralStock.map((s) => ({ ...s, depotId: null as string | null, reserved: 0, recommended: totalRecommendedByRes[s.key] ?? 0 }))
    : depotStock.filter((d) => ownDepotIds.has(d.depotId)).sort((a, b) => centralStock.findIndex((c) => c.key === a.resource) - centralStock.findIndex((c) => c.key === b.resource)).map((d) => ({
      key: d.resource, available: d.available, incoming: d.incoming, minThreshold: d.minThreshold, depotId: d.depotId as string | null,
      reserved: depotCommitments(deliveries, d.depotId, d.resource).reserved + depotCommitments(deliveries, d.depotId, d.resource).inTransit,
      recommended: recommendations.filter((r) => r.resource === d.resource && communitiesAll.find((c) => c.id === r.communityId)?.depotId === d.depotId).reduce((n, r) => n + r.recommended, 0),
    }));
  const unallocShare = centralStock.reduce((s, c) => s + Math.max(0, 1 - (totalRecommendedByRes[c.key] ?? 0) / (c.available || 1)), 0) / centralStock.length;

  const queueCols: Column<Recommendation>[] = [
    { key: 'p', header: 'Priority', sortValue: (r) => r.score, cell: (r) => <PriorityBadge priority={r.priority} /> },
    { key: 'c', header: 'Community', sortValue: (r) => name(r.communityId), cell: (r) => <span className="font-semibold text-fg">{name(r.communityId)}</span> },
    { key: 'r', header: 'Resource', sortValue: (r) => r.resource, cell: (r) => cat(r.resource).shortName },
    { key: 'req', header: 'Required', align: 'right', sortValue: (r) => r.required, cell: (r) => <span className="mono">{fmt(r.required)}</span>, hideBelow: 'md' },
    { key: 'rec', header: 'Recommended', align: 'right', sortValue: (r) => r.recommended, cell: (r) => <span className="mono text-fg">{fmt(r.recommended)} <span className="text-fg-subtle">{cat(r.resource).unit}</span></span> },
    { key: 'cov', header: 'Coverage', align: 'right', sortValue: (r) => r.recommended / (r.required || 1), cell: (r) => <div className="ml-auto flex w-24 items-center gap-2"><Meter value={r.recommended} max={r.required || 1} tone={r.recommended >= r.required ? 'success' : 'warning'} /><span className="mono text-[10px]">{Math.round((r.recommended / (r.required || 1)) * 100)}%</span></div>, hideBelow: 'lg' },
    { key: 's', header: 'Score', align: 'right', sortValue: (r) => r.score, cell: (r) => { const d = lastDecision(r.id); return <span className="flex items-center justify-end gap-1.5">{d?.decision === 'rejected' && <Badge tone="critical">Rejected</Badge>}<span className="mono font-semibold">{r.score}</span></span>; } },
  ];

  const hist = allocations.filter((x) => (histTab === 'active' ? x.status === 'scheduled' || x.status === 'dispatched' : true));
  const histCols: Column<Allocation>[] = [
    { key: 'id', header: 'ID', sortValue: (x) => x.id, cell: (x) => <Link to={`/dashboard/routes?d=${x.deliveryId}`} className="mono whitespace-nowrap text-xs text-brand hover:text-brand-bright">{x.id}</Link> },
    { key: 'c', header: 'Community', sortValue: (x) => name(x.communityId), cell: (x) => <span className="text-fg">{name(x.communityId)}</span> },
    { key: 'r', header: 'Resource', cell: (x) => `${fmt(x.quantity)} ${cat(x.resource).unit} ${cat(x.resource).shortName}` },
    { key: 'p', header: 'Priority', sortValue: (x) => x.score, cell: (x) => <PriorityBadge priority={x.priority} />, hideBelow: 'md' },
    { key: 't', header: 'Created', sortValue: (x) => +new Date(x.createdAt), cell: (x) => <span className="text-xs">{fmtDateTime(x.createdAt)}</span>, hideBelow: 'lg' },
    { key: 's', header: 'Status', sortValue: (x) => x.status, cell: (x) => <span className="flex items-center gap-1.5">{x.provisional && <SourceTag source="PROVISIONAL" />}<Badge tone={x.status === 'delivered' ? 'success' : x.status === 'dispatched' ? 'brand' : x.status === 'cancelled' ? 'neutral' : 'info'} dot><span className="capitalize">{x.status}</span></Badge></span> },
    { key: 'a', header: '', align: 'right', cell: (x) => (x.status === 'scheduled' && approve ? <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={(e) => { e.stopPropagation(); setCancelId(x.id); }}>Cancel</Button> : null) },
  ];

  return (
    <>
      <PageHeader
        eyebrow={requestMode ? `Allocation Requests · ${scope.zones.join(' & ')}` : 'Smart Resource Allocation · approvals'}
        title={requestMode ? 'Request supplies' : 'Allocation engine'}
        description={requestMode
          ? 'Recommendations for your assigned zones. Raise a request with a justification; an administrator approves it into an allocation and delivery, or declines it with a reason.'
          : 'Distribute limited depot stock by urgency and actual need. Every recommendation explains its reasoning. Allocation is never based on population size alone.'}
        actions={approve ? <Button icon={<Zap className="size-4" />} onClick={() => setBatchOpen(true)} disabled={!criticalRecs.length}>Approve all critical ({criticalRecs.length})</Button> : undefined}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard index={0} label="Depot stock (avg cover)" value={centralStock.reduce((s, c) => s + c.available / (networkDemand[c.key] || 1), 0) / centralStock.length} format={(n) => `${n.toFixed(1)} d`} icon={<Boxes className="size-4" />} tone="info" hint="of network demand" />
        <KpiCard index={1} label={approve ? 'Coordinator requests' : 'My zone requests'} value={requests.filter((r) => r.status === 'pending').length} icon={<Inbox className="size-4" />} tone="warning" hint={`${recommendations.filter((r) => r.risk !== 'stable').length} warning / critical needs`} />
        <KpiCard index={2} label="Recommended allocations" value={recommendations.filter((r) => r.recommended > 0).length} icon={<Sparkles className="size-4" />} hint={`${criticalRecs.length} critical`} />
        <KpiCard index={3} label="Completed allocations" value={allocations.filter((x) => x.status === 'delivered').length} icon={<CheckCircle2 className="size-4" />} tone="success" to={canOpen('analytics') ? '/dashboard/analytics' : undefined} />
        <KpiCard index={4} label="Unallocated stock" value={unallocShare * 100} format={(n) => `${Math.round(n)}%`} icon={<PackagePlus className="size-4" />} tone="neutral" hint="Not covered by recommendations" />
      </div>

      <div className="mt-4"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'recommendations', label: 'Recommendations', count: recommendations.length }, { value: 'requests', label: approve ? 'Coordinator requests' : 'My requests', count: requests.filter((r) => r.status === 'pending').length }]} /></div>

      {tab === 'requests' && <RequestsPanel requests={requests} highlight={params.get('q')} />}

      {tab === 'recommendations' && <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHeader
            title="Recommendation queue"
            subtitle={`Need = demand × ${thresholds.targetCoverageDays}-day target − stock − incoming. Scarce stock is shared ∝ (risk score)² × need.`}
            icon={<ClipboardList className="size-4" />}
            actions={
              <>
                <SearchInput value={qFilter} onChange={setQFilter} placeholder="Community…" className="w-36" />
                <FilterSelect label="Resource" value={resFilter} onChange={setResFilter} options={[{ value: 'all', label: 'All resources' }, ...categories.map((c) => ({ value: c.key, label: c.shortName }))]} />
                <FilterSelect label="Priority" value={prioFilter} onChange={setPrioFilter} options={[{ value: 'all', label: 'All priorities' }, { value: 'critical', label: 'Critical' }, { value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} />
              </>
            }
          />
          <DataTable className="mt-3" rows={queue} columns={queueCols} rowKey={(r) => r.id} selectedKey={`${communityId}:${resource}`} onRowClick={(r) => { setCommunityId(r.communityId); setResource(r.resource); }} initialSort={{ key: 's', dir: 'desc' }} pageSize={10} />
        </Card>

        <Card className="xl:sticky xl:top-[calc(var(--topbar-height)+1rem)] xl:self-start">
          <CardHeader title={requestMode ? 'Request supplies' : 'Allocate resources'} subtitle={requestMode ? 'Requests go to an administrator for approval' : 'Review the recommendation, adjust, and confirm'} icon={<PackageCheck className="size-4" />} />
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Community" htmlFor="al-c">
                <select id="al-c" className="field" value={communityId} onChange={(e) => setCommunityId(e.target.value)}>
                  {assessments.map((x) => <option key={x.community.id} value={x.community.id}>{x.community.name}</option>)}
                </select>
              </Field>
              <Field label="Resource category" htmlFor="al-r">
                <select id="al-r" className="field" value={resource} onChange={(e) => setResource(e.target.value as ResourceKey)}>
                  {categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <Num label="Required" value={fmtCompact(required)} unit={cat(resource).unit} />
              <Num label={`${depotLabel.replace(' District Depot', '')} depot available`} value={fmtCompact(stock.available)} unit={cat(resource).unit} />
              <Num label="Recommended" value={fmtCompact(recommended)} unit={cat(resource).unit} accent />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <PriorityBadge priority={priority} />
              {f && <RiskBadge risk={f.risk} />}
              {f && <span className="text-[11px] text-fg-subtle">{fmtDays(f.daysRemaining)} cover · effective lead {a.effectiveLeadTime} d · vulnerability {a.vulnerability}</span>}
            </div>

            <div className="rounded-md border border-brand/25 bg-brand/[0.05] p-3">
              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-brand-bright"><Scale className="size-3" />Reason for recommendation</p>
              <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">{rec ? rec.reason : required === 0 ? `${a.community.name} already has ≥ ${thresholds.targetCoverageDays} days of ${cat(resource).shortName.toLowerCase()} including incoming deliveries. No allocation recommended.` : 'No depot stock is available for this category.'}</p>
              {f && (
                <ul className="mt-3 space-y-1.5">
                  {f.factors.map((x) => (
                    <li key={x.key} className="grid grid-cols-[1fr_80px_32px] items-center gap-2 text-[11px]">
                      <span className="truncate text-fg-subtle">{x.label}</span>
                      <Meter value={x.value} max={1} tone={x.value >= 0.75 ? 'critical' : x.value >= 0.45 ? 'warning' : 'brand'} />
                      <span className="mono text-right text-fg-muted">{x.contribution.toFixed(0)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {requestMode ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={`Quantity (${cat(resource).unit})`} htmlFor="al-q" error={qtyError ?? undefined} hint={qtyNum > stock.available ? `Depot holds ${fmt(stock.available)} — admin may reduce` : undefined}>
                    <TextInput id="al-q" type="number" min={1} value={qty} invalid={!!qtyError} onChange={(e) => setQty(e.target.value)} />
                  </Field>
                  <Field label="Priority" htmlFor="al-p">
                    <select id="al-p" className="field" value={reqPriority || priority} onChange={(e) => setReqPriority(e.target.value as Priority)}>
                      {(['critical', 'high', 'medium', 'low'] as const).map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
                    </select>
                  </Field>
                </div>
                <Field label="Justification (required)" htmlFor="al-why" error={!reqReason.trim() ? 'Explain the need for the approving administrator.' : undefined}>
                  <textarea id="al-why" className="field min-h-20" value={reqReason} onChange={(e) => setReqReason(e.target.value)} placeholder="e.g. Verified count shows 2 days of water; primary road closed by flooding" />
                </Field>
                <p className="text-[11px] text-fg-subtle">Best route now: {chosen?.feasible ? `${chosen.road.name} (${chosen.hours} h)` : routeError}. Vehicle and route are assigned by the administrator on approval.</p>
                {offline && <p className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/[0.07] px-3 py-2 text-[11px] text-warning"><WifiOff className="size-3.5" />Offline: the request is queued and synced when back online.</p>}
                <Button className="w-full" size="lg" icon={<PackagePlus className="size-4" />} disabled={!!qtyError || !reqReason.trim()} onClick={doRequest}>Submit request for approval</Button>
                <RestrictedNotice>Coordinators cannot approve allocations or draw depot stock directly — requests are reviewed by an administrator.</RestrictedNotice>
              </>
            ) : !approve ? (
              <RestrictedNotice>Read-only: the {role.label} role cannot approve or request allocations.</RestrictedNotice>
            ) : (<>
            <div className="grid grid-cols-2 gap-3">
              <Field label={`Quantity (${cat(resource).unit})`} htmlFor="al-q" error={qtyError ?? undefined} hint={overRequired ? 'Above computed requirement' : undefined}>
                <TextInput id="al-q" type="number" min={1} value={qty} invalid={!!qtyError} onChange={(e) => setQty(e.target.value)} />
              </Field>
              <Field label="Vehicle (optional)" htmlFor="al-v" error={vehicleError ?? undefined} hint={vehicleError ? undefined : vehicleObj && kg > vehicleObj.capacityKg ? `${fmt(kg)} kg cargo: ${Math.ceil(kg / vehicleObj.capacityKg)} trips` : `Suggested: ${suggestVehicleType(a.community.accessibility, priority, resource)}`}>
                <select id="al-v" className="field" value={vehicle} onChange={(e) => { setVehicle(e.target.value); setRouteId(''); }}>
                  <option value="">Assign later</option>
                  {VEHICLES.map((v) => { const st = tStatus.get(v.id); return <option key={v.id} value={v.id} disabled={st !== 'available'}>{v.callsign} · {v.type}{st !== 'available' ? ` · ${st?.replace('_', ' ')}` : ''}</option>; })}
                </select>
              </Field>
            </div>
            <Field label="Route" htmlFor="al-route" error={routeError ?? undefined} hint={chosen?.feasible ? `${fmtHoursShort(chosen.hours)} est. · score ${chosen.score}${chosen.recommended ? ' · recommended' : ''}` : undefined}>
              <select id="al-route" className="field" value={chosen?.road.id ?? ''} onChange={(e) => setRouteId(e.target.value)}>
                {options.map((o) => <option key={o.road.id} value={o.road.id} disabled={!o.feasible}>{o.road.name} · {o.road.status}{o.feasible ? ` · ${o.hours} h · score ${o.score}` : ` · ${o.infeasibleReason}`}</option>)}
              </select>
            </Field>
            {chosen?.feasible && chosen.penalties.length > 0 && <p className="-mt-2 flex flex-wrap gap-1"><RouteIcon className="size-3 text-fg-subtle" />{chosen.penalties.map((p) => <span key={p.label} className="rounded bg-elevated px-1.5 py-0.5 text-[10px] text-fg-muted">{p.label} +{p.value}</span>)}</p>}
            <Field label="Decision note (optional)" htmlFor="al-note"><TextInput id="al-note" value={approvalNote} onChange={(e) => setApprovalNote(e.target.value)} placeholder="Recorded in the audit trail" /></Field>
            <div className="flex gap-2">
              {recommended > 0 && <Button variant="ghost" size="sm" onClick={() => setQty(String(recommended))}>Use recommended</Button>}
              {required > 0 && <Button variant="ghost" size="sm" onClick={() => setQty(String(Math.min(required, stock.available)))}>Use full requirement</Button>}
            </div>
            {offline && <p className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/[0.07] px-3 py-2 text-[11px] text-warning"><WifiOff className="size-3.5" />Offline: approvals are saved as provisional and synced when back online.</p>}
            <div className="flex flex-wrap gap-2">
              <Button className="flex-1" size="lg" icon={<CheckCircle2 className="size-4" />} disabled={!!blockError} onClick={() => setConfirmOpen(true)}>{rec ? (offline ? 'Approve (provisional)' : 'Approve recommendation') : 'Confirm allocation'}</Button>
              {rec && <Button size="lg" variant="secondary" icon={<XCircle className="size-4" />} onClick={() => { setRejectReason(''); setRejectOpen(true); }}>Reject</Button>}
            </div>
            <p className="flex gap-1.5 text-[10px] text-fg-subtle"><Info className="mt-px size-3 shrink-0" />Approving reduces depot stock, creates a delivery on the chosen route, and updates forecasts, fleet plans, KPIs and analytics. Invalid quantities, unavailable vehicles and closed routes are blocked.</p>
            </>)}
          </div>
        </Card>
      </div>}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.5fr]">
        <Card>
          <CardHeader
            title="Depot inventory"
            subtitle={scope.global
              ? (editable.length ? 'Network totals of the four district depots · edit any depot' : 'Network totals of the four district depots')
              : ownDepots.length ? `${ownDepots.map((d) => `${d.name} · ${d.region}`).join(', ')} — your district depot` : 'No district depot assigned'}
            icon={<Boxes className="size-4" />}
            actions={<span className="flex items-center gap-2">
              {editable.length > 0 && <Button size="sm" variant="secondary" icon={<PencilLine className="size-3.5" />} onClick={() => setDepotPanel(true)} data-testid="depot-card-edit">Edit inventory</Button>}
              <Button size="sm" variant="ghost" icon={<History className="size-3.5" />} onClick={() => setHistoryOpen(true)}>History</Button>
            </span>} />
          <ul className="mt-3 divide-y divide-line/60" data-testid="depot-card">
            {depotCardRows.length === 0 && <li className="px-5 py-6 text-center text-xs text-fg-subtle">No depot stock is visible for your account.</li>}
            {depotCardRows.map((s) => {
              const recTotal = s.recommended;
              const below = s.available < s.minThreshold;
              return (
                <li key={`${s.depotId ?? 'all'}:${s.key}`} className="px-5 py-3" data-testid={`depot-card-row-${s.key}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-fg">{cat(s.key).name}</span>
                    <span className="flex items-center gap-3">
                      <span className={cn('mono text-[12px]', below ? 'text-critical' : 'text-fg-muted')} data-testid={`depot-card-available-${s.key}`}>{fmt(s.available)} {cat(s.key).unit}</span>
                      {s.depotId
                        ? <span className="text-[11px]"><EditInventoryButton target={{ location: 'depot', depotId: s.depotId, resource: s.key }} /></span>
                        : can('inventory.central') && <span className="text-[11px]"><EditInventoryButton target={{ location: 'depot', resource: s.key }} /></span>}
                    </span>
                  </div>
                  <Meter className="mt-1.5" value={recTotal} max={s.available || 1} tone={recTotal > s.available * 0.95 ? 'critical' : 'brand'} label={`${cat(s.key).name} recommended share`} />
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-fg-subtle">
                    <span>{fmt(recTotal)} recommended · min {fmt(s.minThreshold)}{s.depotId && s.reserved > 0 && <> · {fmt(s.reserved)} reserved for allocations</>}{below && <span className="text-critical"> · below minimum</span>}</span>
                    {!s.depotId && s.incoming > 0 && can('inventory.central') ? (
                      <button type="button" className="font-semibold text-brand hover:text-brand-bright" onClick={() => { receiveCentralIncoming(s.key); toast.success(`${cat(s.key).name} received`, `${fmt(s.incoming)} ${cat(s.key).unit} moved into available stock.`); }}>
                        Receive +{fmtCompact(s.incoming)} incoming
                      </button>
                    ) : <span>{s.incoming > 0 ? `+${fmtCompact(s.incoming)} incoming` : 'No incoming'}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
          {depotPanel && <DepotInventoryPanel onClose={() => setDepotPanel(false)} />}
        </Card>

        <Card>
 <CardHeader title="Allocation list" subtitle={approve ? 'Scheduled allocations can be cancelled. Stock returns to the depot.' : `Allocations to ${scope.global ? 'all communities' : 'your zones'}`} icon={<Truck className="size-4" />} actions={<Tabs value={histTab} onChange={setHistTab} tabs={[{ value: 'active', label: 'Active', count: allocations.filter((x) => x.status === 'scheduled' || x.status === 'dispatched').length }, { value: 'all', label: 'All', count: allocations.length }]} />} />
          <DataTable className="mt-3" rows={hist} columns={histCols} rowKey={(x) => x.id} initialSort={{ key: 't', dir: 'desc' }} pageSize={8} />
        </Card>
      </div>

      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} size="lg" title="Inventory history" description="Every change to depot and community stock: who, when, how much and why.">
        <InventoryHistoryList limit={200} />
      </Modal>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={doConfirm}
        title={rec ? 'Approve recommendation' : 'Confirm allocation'}
        confirmLabel={rec ? 'Approve' : 'Confirm allocation'}
        message={<>Allocate <span className="mono font-semibold text-fg">{fmt(qtyNum || 0)} {cat(resource).unit}</span> of {cat(resource).name.toLowerCase()} to <span className="font-semibold text-fg">{a.community.name}</span> ({priority} priority)?</>}
      >
        <p className="text-[12px]">{depotLabel} stock: {fmt(stock.available)} → <span className="mono text-fg">{fmt(stock.available - (qtyNum || 0))}</span> {cat(resource).unit}. {vehicle ? `Vehicle ${VEHICLES.find((v) => v.id === vehicle)?.callsign} will be assigned.` : 'Delivery will await vehicle assignment.'} {chosen?.feasible && `Route: ${chosen.road.name} (${chosen.hours} h).`}</p>
      </ConfirmDialog>
      <Modal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        size="sm"
        title="Reject recommendation"
        description={rec ? `${name(rec.communityId)} · ${cat(rec.resource).name} · score ${rec.score}` : ''}
        footer={<><Button variant="ghost" onClick={() => setRejectOpen(false)}>Cancel</Button><Button variant="danger" disabled={!rejectReason.trim()} onClick={doReject}>Reject</Button></>}
      >
        <Field label="Reason (required)" htmlFor="rej" error={!rejectReason.trim() ? 'A reason is required for the audit trail.' : undefined}>
          <textarea id="rej" className="field min-h-24" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Local partner delivering this week; re-assess Friday" />
        </Field>
      </Modal>
      <ConfirmDialog open={batchOpen} onClose={() => setBatchOpen(false)} onConfirm={doBatch} title="Confirm all critical recommendations" confirmLabel={`Confirm ${criticalRecs.length}`} message={`Approve ${criticalRecs.length} critical recommendations at recommended quantities. Each approval is logged; deliveries are created pending vehicle assignment.`} />
      <ConfirmDialog open={!!cancelId} onClose={() => setCancelId(null)} tone="danger" confirmLabel="Cancel allocation" title={`Cancel ${cancelId}?`} message="The scheduled delivery will be removed and the quantity returned to depot stock." onConfirm={() => { const r = cancelAllocation(cancelId!); r.ok ? toast.info(`${cancelId} cancelled`, 'Stock returned to depot.') : toast.error('Cannot cancel', r.error); }} />
    </>
  );
}

function Num({ label, value, unit, accent }: { label: string; value: string; unit: string; accent?: boolean }) {
  return (
    <div className={cn('rounded-md border px-3 py-2', accent ? 'border-brand/30 bg-brand/[0.06]' : 'border-line bg-surface')}>
      <p className="text-[10px] uppercase tracking-wider text-fg-subtle">{label}</p>
      <p className={cn('mono mt-0.5 text-base font-bold', accent ? 'text-brand-bright' : 'text-fg')}>{value}</p>
      <p className="text-[10px] text-fg-subtle">{unit}</p>
    </div>
  );
}

const fmtHoursShort = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`);
