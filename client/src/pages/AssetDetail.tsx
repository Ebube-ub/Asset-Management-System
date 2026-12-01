import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowLeftRight,
  BadgeCheck,
  Building2,
  Download,
  HandCoins,
  History,
  ImageIcon,
  PackageCheck,
  PencilLine,
  Printer,
  QrCode,
  ShieldOff,
  User,
  Undo2,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  FileField,
  Input,
  Modal,
  Select,
  Spinner,
  Textarea,
  useToast,
} from '../components/ui';
import { AssetStatusBadge } from '../components/badges';
import { dateTime, humanise, naira, shortDate } from '../lib/format';
import { DISPOSAL_METHOD_LABELS, HANDOVER_LABELS, assetLifecycleLabel } from '@shared/domain';

export function AssetDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can, hasRole } = useAuth();
  const { push } = useToast();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['asset', id], queryFn: () => api<any>(`/assets/${id}`) });
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api<any>('/meta') });

  const [assignOpen, setAssignOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [disposalOpen, setDisposalOpen] = useState(false);
  const [destination, setDestination] = useState({ holderStaffId: '', roomId: '', note: '' });
  const [disposal, setDisposal] = useState({ method: 'sale', reason: '' });
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<{
    serialNumber: string;
    condition: string;
    notes: string;
    photo: { url: string; name: string } | null;
    attributes: Record<string, string>;
  }>({ serialNumber: '', condition: 'good', notes: '', photo: null, attributes: {} });

  const isStock = hasRole('stock_manager') || hasRole('administrator');
  const isAdmin = hasRole('administrator');

  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['asset', id] });
    void qc.invalidateQueries({ queryKey: ['assets'] });
    void qc.invalidateQueries({ queryKey: ['movements'] });
    void qc.invalidateQueries({ queryKey: ['disposals'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const handover = useMutation({
    mutationFn: (method: 'handed_over' | 'collected') =>
      api(`/assets/${id}/handover`, { method: 'POST', body: { method } }),
    onSuccess: (_res, method) => {
      push(method === 'collected' ? 'Recorded as collected.' : 'Recorded as handed over.', 'success');
      reload();
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const saveDetails = useMutation({
    mutationFn: () =>
      api(`/assets/${id}`, {
        method: 'PATCH',
        body: {
          serialNumber: editForm.serialNumber || null,
          condition: editForm.condition,
          notes: editForm.notes || null,
          photoUrl: editForm.photo?.url ?? null,
          attributes: editForm.attributes,
        },
      }),
    onSuccess: () => {
      push('Asset details updated.', 'success');
      setEditOpen(false);
      reload();
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api<any>(path, { method: 'POST', body: body ?? {} }),
    onSuccess: (_res, vars) => {
      push(
        vars.path.endsWith('/assign')
          ? 'Asset assigned.'
          : vars.path.endsWith('/transfer')
            ? 'Transfer requested. The stock manager must confirm it.'
            : vars.path.endsWith('/return')
              ? 'Return requested. The stock manager must confirm it.'
              : 'Disposal proposed and sent to the stock manager.',
        'success',
      );
      setAssignOpen(false);
      setTransferOpen(false);
      setReturnOpen(false);
      setDisposalOpen(false);
      setDestination({ holderStaffId: '', roomId: '', note: '' });
      setDisposal({ method: 'sale', reason: '' });
      reload();
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  if (query.isLoading) return <Spinner />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;
  const { asset, history, movements, disposal: activeDisposal } = query.data;
  const isPerson = asset.custodyKind === 'person';

  const destinationPayload = {
    holderStaffId: isPerson ? destination.holderStaffId || null : null,
    roomId: !isPerson ? destination.roomId || null : null,
    note: destination.note || null,
  };

  return (
    <div className="space-y-4">
      <div>
        <button onClick={() => navigate('/assets')} className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-brand-600">
          <ArrowLeft className="h-3 w-3" /> Back to assets
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] font-bold tracking-tight text-ink">{asset.ref}</h1>
              <AssetStatusBadge status={asset.status} />
            </div>
            <p className="mt-1 text-sm text-slate-500">
              <span className="font-medium text-slate-600">{asset.assetClassName}</span> ›{' '}
              <span className="font-medium text-slate-600">{asset.categoryName}</span> › {asset.assetTypeName} ·{' '}
              {isPerson ? 'assigned to a person' : 'assigned to a location'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isStock ? (
              <Button
                variant="outline"
                onClick={() => {
                  const values: Record<string, string> = {};
                  for (const a of query.data.attributes) if (a.value != null) values[a.key] = String(a.value);
                  setEditForm({
                    serialNumber: asset.serialNumber ?? '',
                    condition: asset.condition,
                    notes: asset.notes ?? '',
                    photo: asset.photoUrl ? { url: asset.photoUrl, name: 'Current photo' } : null,
                    attributes: values,
                  });
                  setEditOpen(true);
                }}
                icon={<PencilLine className="h-4 w-4" />}
              >
                Edit details
              </Button>
            ) : null}
            {isStock && asset.status === 'assigned' && asset.handoverStatus === 'awaiting_handover' ? (
              <>
                <Button loading={handover.isPending} onClick={() => handover.mutate('handed_over')} icon={<HandCoins className="h-4 w-4" />}>
                  Handed over
                </Button>
                <Button variant="outline" loading={handover.isPending} onClick={() => handover.mutate('collected')} icon={<BadgeCheck className="h-4 w-4" />}>
                  Collected
                </Button>
              </>
            ) : null}
            {isStock && asset.status === 'available' ? (
              <Button onClick={() => setAssignOpen(true)} icon={<PackageCheck className="h-4 w-4" />}>Assign</Button>
            ) : null}
            {asset.status === 'assigned' ? (
              <>
                <Button variant="outline" onClick={() => setTransferOpen(true)} icon={<ArrowLeftRight className="h-4 w-4" />}>Transfer</Button>
                <Button variant="outline" onClick={() => setReturnOpen(true)} icon={<Undo2 className="h-4 w-4" />}>Return to stock</Button>
              </>
            ) : null}
            {isAdmin && asset.status === 'available' ? (
              <Button variant="danger" onClick={() => setDisposalOpen(true)} icon={<ShieldOff className="h-4 w-4" />}>Propose disposal</Button>
            ) : null}
          </div>
        </div>
      </div>

      {asset.status === 'disposed' ? (
        <Callout tone="warning" title="This asset has been disposed of">
          A disposed asset cannot be assigned or transferred. Its history is kept in full.
        </Callout>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Asset photo"
              subtitle="Attached when the asset was registered or purchased"
              action={
                asset.photoUrl ? (
                  <a href={asset.photoUrl} target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-brand-600 hover:underline">
                    View larger
                  </a>
                ) : null
              }
            />
            <div className="p-4">
              {asset.photoUrl ? (
                <a href={asset.photoUrl} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl ring-1 ring-slate-200">
                  <img src={asset.photoUrl} alt={`${asset.assetTypeName} (${asset.ref})`} className="max-h-72 w-full object-cover" />
                </a>
              ) : (
                <div className="flex h-32 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 text-slate-400">
                  <ImageIcon className="h-6 w-6" />
                  <p className="text-[11px] font-medium">No photo yet</p>
                  <p className="text-[10.5px]">The stock manager can add one with “Edit details”.</p>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Asset details" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Detail label="Asset ID" value={asset.ref} />
              <Detail label="Asset type" value={asset.assetTypeName} />
              <Detail label="Serial number" value={asset.serialNumber ?? '—'} mono />
              <Detail label="Condition" value={humanise(asset.condition)} />
              <Detail label="Status" value={<AssetStatusBadge status={asset.status} />} />
              <Detail
                label="Lifecycle"
                value={assetLifecycleLabel({ status: asset.status, handoverStatus: asset.handoverStatus, custodyKind: asset.custodyKind })}
              />
              <Detail label="Custody" value={isPerson ? 'Person-based' : 'Location-based'} />
              <Detail
                label={isPerson ? 'Current holder' : 'Current location'}
                value={
                  isPerson ? (
                    asset.holderName ? (
                      <span className="inline-flex items-center gap-1.5"><User className="h-3.5 w-3.5 text-slate-400" />{asset.holderName}</span>
                    ) : (
                      'In stock'
                    )
                  ) : asset.roomName ? (
                    <span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5 text-slate-400" />{asset.roomName}</span>
                  ) : (
                    'In stock'
                  )
                }
              />
              <Detail label="Registered" value={`${shortDate(asset.registeredAt)} · ${asset.registeredByName ?? '—'}`} />
              <Detail
                label="Purchase reference"
                value={
                  asset.requestRef ? (
                    <Link to={`/requests/${asset.requestId}`} className="text-brand-600 hover:underline">
                      {asset.requestRef}
                    </Link>
                  ) : (
                    'Registered directly — no request'
                  )
                }
              />
              <Detail
                label="Purchase cost"
                value={
                  asset.purchaseCost != null
                    ? `${naira(asset.purchaseCost)} · ${asset.purchaseVendor}`
                    : '—'
                }
              />
            </div>
            {query.data.attributes.length ? (
              <div className="border-t border-slate-100 px-5 py-4">
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {asset.assetTypeName} details
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {query.data.attributes.map((a: any) => (
                    <div key={a.id}>
                      <p className="text-[10px] text-slate-400">{a.label}</p>
                      <p className="text-xs font-medium text-ink">
                        {a.value == null || a.value === ''
                          ? '—'
                          : a.fieldType === 'checkbox'
                            ? a.value === 'true'
                              ? 'Yes'
                              : 'No'
                            : String(a.value)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {asset.notes ? (
              <div className="border-t border-slate-100 px-5 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Notes</p>
                <p className="mt-0.5 text-xs text-slate-600">{asset.notes}</p>
              </div>
            ) : null}
            {asset.receiptUrl ? (
              <div className="border-t border-slate-100 px-5 py-3 text-xs">
                <a href={asset.receiptUrl} target="_blank" rel="noreferrer" className="text-brand-600 underline">
                  View purchase receipt
                </a>
              </div>
            ) : null}
          </Card>

          <Card>
            <CardHeader title="Movements" subtitle="Transfers and returns for this asset" />
            {movements.length === 0 ? (
              <EmptyState title="No movements yet" message="Transfers and returns appear here once requested." />
            ) : (
              <div className="divide-y divide-slate-50">
                {movements.map((m: any) => (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                    <div>
                      <p className="font-medium text-ink">
                        {humanise(m.kind)} → {m.toStaffName ?? m.toRoomName ?? 'Stock'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Requested by {m.requestedByName} · {dateTime(m.requestedAt)}
                        {m.confirmedByName ? ` · confirmed by ${m.confirmedByName}` : ''}
                      </p>
                      {m.note ? <p className="text-[11px] text-slate-400">{m.note}</p> : null}
                    </div>
                    <Badge
                      className={
                        m.status === 'confirmed'
                          ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                          : m.status === 'rejected'
                            ? 'bg-red-50 text-red-700 ring-red-200'
                            : 'bg-amber-50 text-amber-700 ring-amber-200'
                      }
                    >
                      {humanise(m.status)}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Asset QR code"
              subtitle="Unique to this individual asset"
              action={<QrCode className="h-4 w-4 text-slate-400" />}
            />
            <div className="flex flex-col items-center gap-3 p-5 text-center">
              <img
                src={`/api/assets/${asset.id}/qr.png`}
                alt={`QR code for ${asset.ref}`}
                className="h-40 w-40 rounded-xl border border-slate-200 bg-white p-2"
              />
              <p className="text-[13px] font-semibold text-ink">{asset.ref}</p>
              <p className="text-[11px] leading-relaxed text-slate-500">
                Each asset has its own code, so two items of the same type scan differently. Scanning opens this asset
                record and asks the person to sign in; they only see what their role allows.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <a
                  href={`/api/assets/${asset.id}/qr.png?download=1`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-surface px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" /> Download PNG
                </a>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  icon={<Printer className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const label = window.open('', '_blank', 'width=460,height=560');
                    if (!label) {
                      push('Allow pop-ups to print the QR label.', 'error');
                      return;
                    }
                    label.document.write(
                      `<html><head><title>${asset.ref} QR label</title></head>` +
                        '<body style="font-family:system-ui,sans-serif;text-align:center;padding:32px">' +
                        `<img src="/api/assets/${asset.id}/qr.png" style="width:280px;height:280px" />` +
                        `<h2 style="margin:8px 0 2px">${asset.ref}</h2>` +
                        `<p style="margin:0;color:#475569">${asset.assetTypeName}</p>` +
                        '<p style="margin:4px 0 0;color:#94a3b8;font-size:11px">I4nnova Asset Management</p>' +
                        '</body></html>',
                    );
                    label.document.close();
                    label.focus();
                    label.print();
                  }}
                >
                  Print label
                </Button>
              </div>
            </div>
          </Card>

          {activeDisposal ? (
            <Card>
              <CardHeader title="Disposal" subtitle={humanise(activeDisposal.status)} />
              <div className="space-y-2 p-5 text-xs text-slate-600">
                <p><span className="font-semibold text-ink">{humanise(activeDisposal.method)}</span> · proposed by {activeDisposal.proposedByName}</p>
                <p>{activeDisposal.reason}</p>
                <p className="text-[11px] text-slate-500">Proposed {shortDate(activeDisposal.proposedAt)}</p>
                {activeDisposal.decidedByName ? (
                  <p className="text-[11px] text-slate-500">
                    {humanise(activeDisposal.status)} by {activeDisposal.decidedByName} · {shortDate(activeDisposal.decidedAt)}
                  </p>
                ) : null}
                {activeDisposal.buyer ? (
                  <p className="text-[11px] text-slate-500">Buyer: {activeDisposal.buyer} · {naira(activeDisposal.proceeds ?? 0)}</p>
                ) : null}
                {can('disposals') ? (
                  <Link to="/disposals" className="inline-block text-[11px] font-semibold text-brand-600 hover:underline">
                    Open disposal register
                  </Link>
                ) : null}
              </div>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Releases and handovers"
              subtitle="Who authorised the release, who issued it and how it reached the holder"
            />
            {query.data.releases.length === 0 ? (
              <EmptyState
                title="No release recorded"
                message="A release is recorded when the asset is issued from stock."
              />
            ) : (
              <div className="divide-y divide-slate-50">
                {query.data.releases.map((r: any) => (
                  <div key={r.id} className="px-5 py-3 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-ink">Released {shortDate(r.releasedAt)}</p>
                      <Badge className="bg-slate-100 text-slate-600 ring-slate-200">
                        {HANDOVER_LABELS[r.handoverStatus as keyof typeof HANDOVER_LABELS] ?? r.handoverStatus}
                      </Badge>
                    </div>
                    <p className="mt-1 text-slate-600">
                      To {r.recipientName ?? r.roomName ?? 'the holder'} · issued by {r.issuedByName ?? '—'}
                    </p>
                    <p className="text-slate-500">Authorised by {r.authorizedName ?? '—'}</p>
                    {r.handoverAt ? (
                      <p className="text-slate-500">
                        {r.handoverStatus === 'collected' ? 'Collected' : 'Handed over'} {shortDate(r.handoverAt)}
                        {r.handoverByName ? ` · recorded by ${r.handoverByName}` : ''}
                      </p>
                    ) : (
                      <p className="text-amber-700">Awaiting handover or collection.</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Asset history" subtitle="Every recorded change" />
            <div className="max-h-[480px] overflow-y-auto px-5 py-4">
              {history.length === 0 ? (
                <EmptyState icon={<History className="h-5 w-5" />} title="No history yet" />
              ) : (
                <ol className="relative space-y-4 border-l border-slate-200 pl-4">
                  {history.map((h: any) => (
                    <li key={h.id} className="relative">
                      <span className="absolute -left-[22px] top-1 h-3 w-3 rounded-full border-2 border-white bg-brand-400" />
                      <p className="text-[11.5px] font-semibold text-ink">{humanise(h.event.replace(/([A-Z])/g, ' $1'))}</p>
                      {h.fromHolder || h.toHolder ? (
                        <p className="text-[11px] text-slate-500">
                          {h.fromHolder ?? 'Stock'} → {h.toHolder ?? 'Stock'}
                        </p>
                      ) : null}
                      <p className="text-[11px] text-slate-600">{h.note}</p>
                      <p className="text-[10px] text-slate-400">{h.byName ?? 'System'} · {dateTime(h.at)}</p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Assign this asset"
        footer={
          <>
            <Button variant="outline" onClick={() => setAssignOpen(false)} disabled={act.isPending}>Cancel</Button>
            <Button loading={act.isPending} onClick={() => act.mutate({ path: `/assets/${id}/assign`, body: destinationPayload })}>
              Assign asset
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {isPerson ? (
            <Field label="Assign to staff member" required>
              <Select value={destination.holderStaffId} onChange={(e) => setDestination({ ...destination, holderStaffId: e.target.value })}>
                <option value="">Select a staff member…</option>
                {(meta.data?.staff ?? []).map((s: any) => (
                  <option key={s.id} value={s.id}>{s.name} — {s.jobTitle ?? 'Staff'}</option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="Place in room" required>
              <Select value={destination.roomId} onChange={(e) => setDestination({ ...destination, roomId: e.target.value })}>
                <option value="">Select a room…</option>
                {(meta.data?.rooms ?? []).map((r: any) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Note">
            <Input value={destination.note} onChange={(e) => setDestination({ ...destination, note: e.target.value })} />
          </Field>
          <Callout tone="info">An already assigned asset cannot be assigned again — use a transfer instead.</Callout>
        </div>
      </Modal>

      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title="Transfer this asset"
        description="The stock manager must confirm every transfer."
        footer={
          <>
            <Button variant="outline" onClick={() => setTransferOpen(false)} disabled={act.isPending}>Cancel</Button>
            <Button loading={act.isPending} onClick={() => act.mutate({ path: `/assets/${id}/transfer`, body: destinationPayload })}>
              Request transfer
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {isPerson ? (
            <Field label="New holder" required>
              <Select value={destination.holderStaffId} onChange={(e) => setDestination({ ...destination, holderStaffId: e.target.value })}>
                <option value="">Select a staff member…</option>
                {(meta.data?.staff ?? []).map((s: any) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="New room" required>
              <Select value={destination.roomId} onChange={(e) => setDestination({ ...destination, roomId: e.target.value })}>
                <option value="">Select a room…</option>
                {(meta.data?.rooms ?? []).map((r: any) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Reason / note">
            <Textarea value={destination.note} onChange={(e) => setDestination({ ...destination, note: e.target.value })} className="min-h-[70px]" />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={returnOpen}
        onClose={() => setReturnOpen(false)}
        onConfirm={() => act.mutate({ path: `/assets/${id}/return`, body: { note: 'Returned to stock.' } })}
        title="Return this asset to stock?"
        message="The return is recorded as pending until the stock manager confirms it. Once confirmed the asset is available for issue again."
        confirmLabel="Request return"
        tone="primary"
        loading={act.isPending}
      />

      <Modal
        open={disposalOpen}
        onClose={() => setDisposalOpen(false)}
        title="Propose a disposal"
        description="The stock manager must approve before the asset can be disposed of."
        footer={
          <>
            <Button variant="outline" onClick={() => setDisposalOpen(false)} disabled={act.isPending}>Cancel</Button>
            <Button variant="danger" loading={act.isPending} onClick={() => act.mutate({ path: '/disposals', body: { assetId: id, method: disposal.method, reason: disposal.reason } })}>
              Propose disposal
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Disposal method" required>
            <Select value={disposal.method} onChange={(e) => setDisposal({ ...disposal, method: e.target.value })}>
              {Object.entries(DISPOSAL_METHOD_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          </Field>
          <Field label="Reason" required>
            <Textarea value={disposal.reason} onChange={(e) => setDisposal({ ...disposal, reason: e.target.value })} placeholder="Why should this asset be disposed of?" />
          </Field>
          <Callout tone="warning">Only an available asset can be proposed. An assigned asset must be returned first.</Callout>
        </div>
      </Modal>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit asset details"
        description="Complete the serial number, condition, photo and the fields set up for this asset type."
        width="max-w-xl"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditOpen(false)} disabled={saveDetails.isPending}>
              Cancel
            </Button>
            <Button loading={saveDetails.isPending} onClick={() => saveDetails.mutate()}>
              Save details
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Serial number">
            <Input
              value={editForm.serialNumber}
              onChange={(e) => setEditForm({ ...editForm, serialNumber: e.target.value })}
            />
          </Field>
          <Field label="Condition" required>
            <Select value={editForm.condition} onChange={(e) => setEditForm({ ...editForm, condition: e.target.value })}>
              <option value="new">New</option>
              <option value="good">Good</option>
              <option value="fair">Fair</option>
              <option value="poor">Poor</option>
            </Select>
          </Field>
          <FileField
            value={editForm.photo}
            onChange={(photo) => setEditForm({ ...editForm, photo })}
            label="Asset photo"
            hint="Take a picture or upload one · PNG, JPEG or WebP · up to 5 MB"
          />
          {query.data.attributes.map((a: any) => (
            <Field key={a.id} label={a.label} required={a.required}>
              {a.fieldType === 'select' ? (
                <Select
                  value={editForm.attributes[a.key] ?? ''}
                  onChange={(e) => setEditForm({ ...editForm, attributes: { ...editForm.attributes, [a.key]: e.target.value } })}
                >
                  <option value="">Choose…</option>
                  {(a.options ?? []).map((option: string) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </Select>
              ) : a.fieldType === 'checkbox' ? (
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={editForm.attributes[a.key] === 'true'}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        attributes: { ...editForm.attributes, [a.key]: String(e.target.checked) },
                      })
                    }
                  />
                  Yes
                </label>
              ) : (
                <Input
                  type={a.fieldType === 'number' ? 'number' : a.fieldType === 'date' ? 'date' : 'text'}
                  value={editForm.attributes[a.key] ?? ''}
                  onChange={(e) => setEditForm({ ...editForm, attributes: { ...editForm.attributes, [a.key]: e.target.value } })}
                />
              )}
            </Field>
          ))}
          <Field label="Notes">
            <Textarea value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function Detail({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={`mt-0.5 text-[13px] font-medium text-ink ${mono ? 'font-mono text-xs' : ''}`}>{value}</p>
    </div>
  );
}
