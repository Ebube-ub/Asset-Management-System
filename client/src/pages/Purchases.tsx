import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Building2, History, PencilLine, Plus, Power, Receipt, ShoppingCart } from 'lucide-react';
import { api } from '../lib/api';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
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
import { PriorityBadge } from '../components/badges';
import { dateTime, naira } from '../lib/format';

export function PurchasesPage() {
  const { push } = useToast();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['purchases'], queryFn: () => api<any>('/purchases') });
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api<any>('/meta') });

  const [target, setTarget] = useState<any | null>(null);
  const [vendorId, setVendorId] = useState('');
  const [vendor, setVendor] = useState('');
  const [cost, setCost] = useState('');
  const [doc, setDoc] = useState<{ url: string; name: string } | null>(null);
  const [photo, setPhoto] = useState<{ url: string; name: string } | null>(null);
  const [units, setUnits] = useState<{ serialNumber: string; photo: { url: string; name: string } | null }[]>([]);
  const [note, setNote] = useState('');

  const vendors = useQuery({ queryKey: ['vendors'], queryFn: () => api<any>('/vendors') });
  const activeVendors = (vendors.data?.rows ?? []).filter((v: any) => v.status === 'active');
  const [vendorOpen, setVendorOpen] = useState(false);
  const [vendorEditing, setVendorEditing] = useState<any | null>(null);
  const [vendorForm, setVendorForm] = useState({
    name: '',
    code: '',
    contactName: '',
    email: '',
    phone: '',
    address: '',
    category: '',
    taxId: '',
    status: 'active',
    notes: '',
  });
  const [vendorHistoryId, setVendorHistoryId] = useState<string | null>(null);
  const vendorHistory = useQuery({
    queryKey: ['vendor', vendorHistoryId],
    queryFn: () => api<any>(`/vendors/${vendorHistoryId}`),
    enabled: !!vendorHistoryId,
  });

  const saveVendor = useMutation({
    mutationFn: () =>
      vendorEditing
        ? api<any>(`/vendors/${vendorEditing.id}`, { method: 'PATCH', body: vendorForm })
        : api<any>('/vendors', { method: 'POST', body: vendorForm }),
    onSuccess: () => {
      push(vendorEditing ? 'Vendor updated.' : 'Vendor added to the master list.', 'success');
      setVendorOpen(false);
      setVendorEditing(null);
      void qc.invalidateQueries({ queryKey: ['vendors'] });
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const setVendorStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'inactive' }) =>
      api<any>(`/vendors/${id}/status`, { method: 'POST', body: { status } }),
    onSuccess: (_res, vars) => {
      push(vars.status === 'inactive' ? 'Vendor deactivated. History is kept.' : 'Vendor reactivated.', 'success');
      void qc.invalidateQueries({ queryKey: ['vendors'] });
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const openVendor = (v?: any) => {
    setVendorEditing(v ?? null);
    setVendorForm({
      name: v?.name ?? '',
      code: v?.code ?? '',
      contactName: v?.contactName ?? '',
      email: v?.email ?? '',
      phone: v?.phone ?? '',
      address: v?.address ?? '',
      category: v?.category ?? '',
      taxId: v?.taxId ?? '',
      status: v?.status ?? 'active',
      notes: v?.notes ?? '',
    });
    setVendorOpen(true);
  };

  const record = useMutation({
    mutationFn: (payload: any) => api<any>('/purchases', { method: 'POST', body: payload }),
    onSuccess: (res) => {
      push(
        res.overBudget
          ? `Purchase recorded. Warning: ${naira(res.cost - res.approvedAmount)} over the approved amount.`
          : 'Purchase recorded and the items entered the register.',
        res.overBudget ? 'error' : 'success',
      );
      setTarget(null);
      setDoc(null);
      setPhoto(null);
      setUnits([]);
      setNote('');
      void qc.invalidateQueries({ queryKey: ['purchases'] });
      void qc.invalidateQueries({ queryKey: ['stock'] });
      void qc.invalidateQueries({ queryKey: ['assets'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['requests'] });
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  if (query.isLoading) return <Spinner />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;
  const awaiting = query.data.awaiting.rows;
  const rows = query.data.rows;
  const overBudgetCost = rows
    .filter((r: any) => r.overBudget)
    .reduce((sum: number, r: any) => sum + (r.difference ?? 0), 0);
  const previewOver = target && cost && Number(cost) > Number(target.approvedAmount ?? 0);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight text-ink">Purchases</h1>
        <p className="mt-1 text-sm text-slate-500">
          Buying stays manual and outside the system. The stock manager records the outcome: vendor, actual cost and receipt.
        </p>
      </div>

      {overBudgetCost > 0 ? (
        <Callout tone="danger" title="Over-budget purchases recorded">
          Recorded costs exceed approved amounts by {naira(overBudgetCost)}. Approved amounts are never changed silently —
          review these purchases and escalate if needed.
        </Callout>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">Approved, awaiting purchase</p>
          <p className="mt-1 text-2xl font-bold text-ink">{awaiting.length}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">Purchases recorded</p>
          <p className="mt-1 text-2xl font-bold text-ink">{rows.length}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">Over-budget purchases</p>
          <p className="mt-1 text-2xl font-bold text-red-600">{rows.filter((r: any) => r.overBudget).length}</p>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Awaiting purchase recording"
          subtitle="Approved items with a manual purchase outstanding"
          action={<Badge className="bg-brand-50 text-brand-600 ring-brand-200">{awaiting.length} line(s)</Badge>}
        />
        {awaiting.length === 0 ? (
          <EmptyState icon={<ShoppingCart className="h-6 w-6" />} title="Nothing to record" message="Approved lines appear here once the financial executive approves them." />
        ) : (
          <div className="divide-y divide-slate-50">
            {awaiting.map((a: any) => (
              <div key={a.lineId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/requests/${a.requestId}`} className="text-xs font-semibold text-brand-600 hover:underline">
                      {a.ref}
                    </Link>
                    <PriorityBadge priority={a.priority} />
                  </div>
                  <p className="mt-0.5 text-[13px] font-medium text-ink">{a.assetTypeName}</p>
                  <p className="text-[11px] text-slate-500">
                    {a.approvedCount} item(s) · for {a.raisedForName} · approved {naira(a.approvedAmount)}
                    {a.vendorName ? ` · quote from ${a.vendorName}` : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    setTarget(a);
                    setVendorId(activeVendors.find((v: any) => v.name === a.vendorName)?.id ?? '');
                    setVendor(a.vendorName ?? '');
                    setCost(String(a.approvedAmount ?? ''));
                    setDoc(null);
                    setPhoto(null);
                    setUnits(Array.from({ length: a.approvedCount }, () => ({ serialNumber: '', photo: null })));
                    setNote('');
                  }}
                  icon={<Receipt className="h-3.5 w-3.5" />}
                >
                  Record purchase
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Recorded purchases" subtitle="Actual costs against the approved amount" />
        {rows.length === 0 ? (
          <EmptyState title="No purchases recorded yet" />
        ) : (
          <div className="table-scroll">
            <table className="w-full min-w-[880px] text-xs">
              <thead>
                <tr>
                  {['Request', 'Asset type', 'Vendor', 'Actual cost', 'Approved', 'Difference', 'Assets', 'Receipt', 'Recorded'].map((h) => (
                    <th key={h} className="border-b border-slate-100 bg-slate-50/60 px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r: any) => (
                  <tr key={r.id}>
                    <td className="border-b border-slate-50 px-3 py-2.5">
                      <Link to={`/requests/${r.requestId}`} className="font-semibold text-brand-600 hover:underline">
                        {r.ref}
                      </Link>
                    </td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-slate-600">{r.assetTypeName}</td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-slate-600">{r.vendorName}</td>
                    <td className="border-b border-slate-50 px-3 py-2.5 font-medium text-ink">{naira(r.cost)}</td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-slate-600">{r.approvedAmount != null ? naira(r.approvedAmount) : '—'}</td>
                    <td className="border-b border-slate-50 px-3 py-2.5">
                      {r.overBudget ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 ring-1 ring-red-200">
                          <AlertTriangle className="h-3 w-3" /> +{naira(r.difference)}
                        </span>
                      ) : (
                        <span className="text-emerald-600">Within budget</span>
                      )}
                    </td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-slate-600">{r.assetCount}</td>
                    <td className="border-b border-slate-50 px-3 py-2.5">
                      {r.receiptUrl ? (
                        <a href={r.receiptUrl} target="_blank" rel="noreferrer" className="text-brand-600 underline">
                          {r.receiptName ?? 'Receipt'}
                        </a>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-slate-500">
                      {dateTime(r.recordedAt)}
                      <span className="block text-[10px] text-slate-400">{r.recordedByName}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Vendor Master List"
          subtitle="One record per supplier, shared by quotations and purchases"
          action={
            <div className="flex gap-2">
              <Button size="sm" onClick={() => openVendor()} icon={<Plus className="h-3.5 w-3.5" />}>
                Add vendor
              </Button>
            </div>
          }
        />
        {vendors.isLoading ? (
          <Spinner />
        ) : !vendors.data?.rows?.length ? (
          <EmptyState
            icon={<Building2 className="h-6 w-6" />}
            title="No vendors yet"
            message="Add the suppliers you buy from, then choose them when recording quotations and purchases."
            action={<Button size="sm" onClick={() => openVendor()}>Add the first vendor</Button>}
          />
        ) : (
          <div className="table-scroll">
            <table className="w-full min-w-[900px] text-xs">
              <thead>
                <tr>
                  {['Vendor', 'Code', 'Contact', 'Category', 'Status', 'Used', ''].map((h) => (
                    <th
                      key={h}
                      className="border-b border-slate-100 bg-slate-50/60 px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {vendors.data.rows.map((v: any) => (
                  <tr key={v.id}>
                    <td className="border-b border-slate-50 px-3 py-2.5">
                      <p className="font-semibold text-ink">{v.name}</p>
                      <p className="text-[10px] text-slate-400">{v.email ?? 'No email'}</p>
                    </td>
                    <td className="border-b border-slate-50 px-3 py-2.5 font-mono text-[11px] text-slate-600">{v.code}</td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-slate-600">
                      {v.contactName ?? '—'}
                      {v.phone ? <span className="block text-[10px] text-slate-400">{v.phone}</span> : null}
                    </td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-slate-600">{v.category ?? '—'}</td>
                    <td className="border-b border-slate-50 px-3 py-2.5">
                      <Badge
                        className={
                          v.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                            : 'bg-slate-100 text-slate-500 ring-slate-200'
                        }
                      >
                        {v.status === 'active' ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className="border-b border-slate-50 px-3 py-2.5 text-[11px] text-slate-500">
                      {v.quoteCount} quote(s) · {v.purchaseCount} purchase(s)
                    </td>
                    <td className="border-b border-slate-50 px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setVendorHistoryId(v.id)} title="History">
                          <History className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openVendor(v)} title="Edit">
                          <PencilLine className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={setVendorStatus.isPending}
                          onClick={() =>
                            setVendorStatus.mutate({
                              id: v.id,
                              status: v.status === 'active' ? 'inactive' : 'active',
                            })
                          }
                          title={v.status === 'active' ? 'Deactivate' : 'Reactivate'}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-slate-100 px-5 py-3 text-[11px] text-slate-500">
          Inactive vendors cannot be chosen for new quotations or purchases. Their history stays on every record they
          already appear on.
        </p>
      </Card>

      <Modal
        open={vendorOpen}
        onClose={() => setVendorOpen(false)}
        title={vendorEditing ? 'Edit vendor' : 'Add a vendor'}
        description="A vendor code and name must be unique — duplicates are refused."
        width="max-w-2xl"
        footer={
          <>
            <Button variant="outline" onClick={() => setVendorOpen(false)} disabled={saveVendor.isPending}>
              Cancel
            </Button>
            <Button
              loading={saveVendor.isPending}
              disabled={!vendorForm.name.trim() || !vendorForm.code.trim()}
              onClick={() => saveVendor.mutate()}
            >
              {vendorEditing ? 'Save changes' : 'Add vendor'}
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vendor name" required>
            <Input value={vendorForm.name} onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} />
          </Field>
          <Field label="Vendor code" required hint="A short unique code, e.g. TSK-001">
            <Input value={vendorForm.code} onChange={(e) => setVendorForm({ ...vendorForm, code: e.target.value })} />
          </Field>
          <Field label="Contact person">
            <Input value={vendorForm.contactName} onChange={(e) => setVendorForm({ ...vendorForm, contactName: e.target.value })} />
          </Field>
          <Field label="Email">
            <Input type="email" value={vendorForm.email} onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })} />
          </Field>
          <Field label="Phone">
            <Input value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} />
          </Field>
          <Field label="Vendor category">
            <Input
              value={vendorForm.category}
              onChange={(e) => setVendorForm({ ...vendorForm, category: e.target.value })}
              placeholder="e.g. IT hardware"
            />
          </Field>
          <Field label="Business address">
            <Input value={vendorForm.address} onChange={(e) => setVendorForm({ ...vendorForm, address: e.target.value })} />
          </Field>
          <Field label="Tax or registration details">
            <Input value={vendorForm.taxId} onChange={(e) => setVendorForm({ ...vendorForm, taxId: e.target.value })} />
          </Field>
          <Field label="Status">
            <Select value={vendorForm.status} onChange={(e) => setVendorForm({ ...vendorForm, status: e.target.value })}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </Field>
          <Field label="Notes" hint="Optional internal note">
            <Textarea
              value={vendorForm.notes}
              onChange={(e) => setVendorForm({ ...vendorForm, notes: e.target.value })}
              className="min-h-[60px]"
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!vendorHistoryId}
        onClose={() => setVendorHistoryId(null)}
        title={vendorHistory.data ? `${vendorHistory.data.vendor.name} — history` : 'Vendor history'}
        description={vendorHistory.data ? `${vendorHistory.data.vendor.code} · ${vendorHistory.data.vendor.status}` : undefined}
        width="max-w-2xl"
        footer={
          <Button variant="outline" onClick={() => setVendorHistoryId(null)}>
            Close
          </Button>
        }
      >
        {vendorHistory.isLoading ? (
          <Spinner />
        ) : vendorHistory.data ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600">
              <p>
                <span className="font-semibold text-ink">Contact:</span> {vendorHistory.data.vendor.contactName ?? '—'}
                {vendorHistory.data.vendor.email ? ` · ${vendorHistory.data.vendor.email}` : ''}
                {vendorHistory.data.vendor.phone ? ` · ${vendorHistory.data.vendor.phone}` : ''}
              </p>
              <p className="mt-1">
                <span className="font-semibold text-ink">Address:</span> {vendorHistory.data.vendor.address ?? '—'}
              </p>
              <p className="mt-1">
                <span className="font-semibold text-ink">Tax / registration:</span>{' '}
                {vendorHistory.data.vendor.taxId ?? '—'}
              </p>
              {vendorHistory.data.vendor.notes ? (
                <p className="mt-1">
                  <span className="font-semibold text-ink">Notes:</span> {vendorHistory.data.vendor.notes}
                </p>
              ) : null}
            </div>
            <div>
              <p className="text-xs font-semibold text-ink">Quotations ({vendorHistory.data.quotes.length})</p>
              {vendorHistory.data.quotes.length === 0 ? (
                <p className="text-[11px] text-slate-500">No quotations recorded.</p>
              ) : (
                <ul className="mt-1 space-y-1 text-[11px] text-slate-600">
                  {vendorHistory.data.quotes.map((q: any) => (
                    <li key={q.id}>
                      {q.ref} · {q.assetTypeName} · {naira(q.amount)} · {dateTime(q.recordedAt)}
                      {q.reference ? ` · ref ${q.reference}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="text-xs font-semibold text-ink">Purchases ({vendorHistory.data.purchases.length})</p>
              {vendorHistory.data.purchases.length === 0 ? (
                <p className="text-[11px] text-slate-500">No purchases recorded.</p>
              ) : (
                <ul className="mt-1 space-y-1 text-[11px] text-slate-600">
                  {vendorHistory.data.purchases.map((p: any) => (
                    <li key={p.id}>
                      {p.ref} · {p.assetTypeName} · {naira(p.cost)} · {dateTime(p.recordedAt)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={!!target}
        onClose={() => setTarget(null)}
        title="Record a purchase"
        description={target ? `${target.ref} · ${target.assetTypeName}` : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={record.isPending}>
              Cancel
            </Button>
            <Button
              loading={record.isPending}
              onClick={() =>
                record.mutate({
                  lineId: target.lineId,
                  vendorId: vendorId || null,
                  vendorName: vendorId
                    ? activeVendors.find((v: any) => v.id === vendorId)?.name ?? vendor
                    : vendor,
                  cost: Number(cost),
                  receiptUrl: doc?.url ?? null,
                  receiptName: doc?.name ?? null,
                  photoUrl: photo?.url ?? null,
                  note: note.trim() || null,
                  units: units.map((u) => ({ serialNumber: u.serialNumber || null, photoUrl: u.photo?.url ?? null })),
                })
              }
            >
              Save purchase
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600">
            Approved amount: <span className="font-semibold text-ink">{naira(target?.approvedAmount ?? 0)}</span> ·{' '}
            {target?.approvedCount} item(s)
          </div>
          <Field label="Vendor" required hint="Active vendors from the Vendor Master List only.">
            <Select
              value={vendorId}
              onChange={(e) => {
                const id = e.target.value;
                setVendorId(id);
                setVendor(id ? activeVendors.find((v: any) => v.id === id)?.name ?? '' : '');
              }}
            >
              <option value="">Choose a vendor…</option>
              {activeVendors.map((v: any) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.code}
                </option>
              ))}
            </Select>
            {!vendorId ? (
              <Input
                className="mt-2"
                value={vendor}
                onChange={(e) => setVendor(e.target.value)}
                placeholder="Or type the vendor name if it is not in the master list"
              />
            ) : null}
          </Field>
          <Field label="Actual cost (₦)" required>
            <Input type="number" min={1} value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
          {previewOver ? (
            <Callout tone="danger" title="This exceeds the approved amount">
              {naira(Number(cost) - Number(target.approvedAmount))} over the approved amount. The purchase will still be
              recorded and flagged; the approved amount will not change.
            </Callout>
          ) : null}
          <FileField value={doc} onChange={setDoc} label="Receipt document" />
          <FileField
            value={photo}
            onChange={setPhoto}
            label="Photo of the delivered items"
            hint="Take a picture or upload one · PNG, JPEG or WebP · up to 5 MB"
          />
          {units.length ? (
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs font-semibold text-slate-600">Each purchased item</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Every unit gets its own asset record. Add a serial number and a photo now, or complete them later in the
                asset register.
              </p>
              <div className="mt-2 space-y-2">
                {units.map((unit, index) => (
                  <div key={index} className="grid gap-2 rounded-lg bg-slate-50/70 p-2.5 sm:grid-cols-[auto_1fr] sm:items-end">
                    <span className="text-[11px] font-semibold text-slate-500">#{index + 1}</span>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Field label="Serial number">
                        <Input
                          value={unit.serialNumber}
                          onChange={(e) => {
                            const next = [...units];
                            next[index] = { ...unit, serialNumber: e.target.value };
                            setUnits(next);
                          }}
                          placeholder="Optional"
                        />
                      </Field>
                      <FileField
                        value={unit.photo}
                        onChange={(value) => {
                          const next = [...units];
                          next[index] = { ...unit, photo: value };
                          setUnits(next);
                        }}
                        label="Photo"
                        hint="Optional photo of this item"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <Field label="Note">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note for the audit trail" />
          </Field>
          <p className="text-[11px] text-slate-400">
            Saving registers one asset per purchased item so the stock manager can issue them individually.
          </p>
        </div>
      </Modal>
    </div>
  );
}
