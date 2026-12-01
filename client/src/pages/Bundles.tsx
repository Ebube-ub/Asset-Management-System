import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  FileSpreadsheet,
  Layers,
  ListPlus,
  PackageCheck,
  Pencil,
  Send,
  Trash2,
  Wallet,
} from 'lucide-react';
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
  Input,
  Modal,
  Select,
  Spinner,
  useToast,
} from '../components/ui';
import { PriorityBadge } from '../components/badges';
import { ROLE_LABELS, type Role } from '@shared/domain';
import { dateTime, naira, relativeTime } from '../lib/format';

function BundleTable({ lines }: { lines: any[] }) {
  return (
    <div className="table-scroll rounded-xl border border-slate-200">
      <table className="w-full min-w-[620px] text-[11px]">
        <thead>
          <tr className="bg-slate-50 text-left text-[10px] uppercase tracking-wide text-slate-500">
            {['Source', 'Category', 'Item', 'Qty', 'Unit price', 'Line total'].map((h) => (
              <th key={h} className="px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l: any, index: number) => (
            <tr key={`${l.requestRef}-${l.assetTypeName}-${index}`} className="border-t border-slate-100">
              <td className="px-3 py-2 font-medium text-ink">
                {l.kind === 'item' ? <span className="text-slate-500">List item</span> : l.requestRef}
              </td>
              <td className="px-3 py-2 text-slate-600">{l.assetCategory}</td>
              <td className="px-3 py-2 text-slate-600">{l.assetTypeName}</td>
              <td className="px-3 py-2 text-slate-600">{l.quantity}</td>
              <td className="px-3 py-2 text-slate-600">{naira(l.unitPrice)}</td>
              <td className="px-3 py-2 font-semibold text-ink">{naira(l.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const EMPTY_ITEM = { name: '', category: '', quantity: '1', unitPrice: '0', note: '' };

export function BundlesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { push } = useToast();
  const query = useQuery({ queryKey: ['stock'], queryFn: () => api<any>('/stock') });
  const items = useQuery({ queryKey: ['bundle-items'], queryFn: () => api<any>('/stock/bundle-items') });
  const reviewers = useQuery({ queryKey: ['reviewers'], queryFn: () => api<any>('/reviewers') });
  const bundles = useQuery({ queryKey: ['bundles'], queryFn: () => api<any>('/stock/bundles') });

  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [bundleOpen, setBundleOpen] = useState(false);
  const [bundleRecipient, setBundleRecipient] = useState('');
  const [bundleExpenses, setBundleExpenses] = useState('0');
  const [bundleNote, setBundleNote] = useState('');
  const [sentBundle, setSentBundle] = useState<any | null>(null);
  const [itemModal, setItemModal] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const [itemForm, setItemForm] = useState({ ...EMPTY_ITEM });
  const bundleParam = params.get('bundle');

  const viewing = useQuery({
    queryKey: ['bundle', bundleParam],
    queryFn: () => api<any>(`/stock/bundles/${bundleParam}`),
    enabled: !!bundleParam,
  });
  const preview = useQuery({
    queryKey: ['bundle-preview', selected, selectedItems],
    queryFn: () =>
      api<any>('/stock/bundles/preview', { method: 'POST', body: { lineIds: selected, itemIds: selectedItems } }),
    enabled: bundleOpen && selected.length + selectedItems.length > 0 && !sentBundle,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['stock'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['requests'] });
    void qc.invalidateQueries({ queryKey: ['assets'] });
    void qc.invalidateQueries({ queryKey: ['bundle-preview'] });
  };

  const sendBundle = useMutation({
    mutationFn: () =>
      api<any>('/stock/bundles/forward', {
        method: 'POST',
        body: {
          lineIds: selected,
          itemIds: selectedItems,
          recipientId: bundleRecipient,
          operationalExpenses: Number(bundleExpenses) || 0,
          note: bundleNote.trim() || null,
        },
      }),
    onSuccess: (data: any) => {
      setSentBundle(data);
      setSelected([]);
      setSelectedItems([]);
      setBundleRecipient('');
      setBundleExpenses('0');
      setBundleNote('');
      push(`${data.bundle.ref} forwarded to ${data.bundle.recipientName} with the bundle document attached.`, 'success');
      void qc.invalidateQueries({ queryKey: ['bundles'] });
      refresh();
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const saveItem = useMutation({
    mutationFn: (payload: any) =>
      itemModal.id
        ? api<any>(`/stock/bundle-items/${itemModal.id}`, { method: 'PATCH', body: payload })
        : api<any>('/stock/bundle-items', { method: 'POST', body: payload }),
    onSuccess: (data: any) => {
      push(itemModal.id ? 'List item updated.' : 'Item added to your list.', 'success');
      setItemModal({ open: false, id: null });
      setItemForm({ ...EMPTY_ITEM });
      qc.setQueryData(['bundle-items'], data);
      refresh();
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const removeItem = useMutation({
    mutationFn: (id: string) => api<any>(`/stock/bundle-items/${id}`, { method: 'DELETE' }),
    onSuccess: (data: any, id: string) => {
      push('Item removed from the list.', 'success');
      setSelectedItems((current) => current.filter((value) => value !== id));
      qc.setQueryData(['bundle-items'], data);
      refresh();
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const toggleSelected = (lineId: string) =>
    setSelected((current) =>
      current.includes(lineId) ? current.filter((id) => id !== lineId) : [...current, lineId],
    );

  const toggleSelectedItem = (itemId: string) =>
    setSelectedItems((current) =>
      current.includes(itemId) ? current.filter((id) => id !== itemId) : [...current, itemId],
    );

  const openNewItem = () => {
    setItemForm({ ...EMPTY_ITEM });
    setItemModal({ open: true, id: null });
  };

  const openEditItem = (item: any) => {
    setItemForm({
      name: item.name ?? '',
      category: item.category ?? '',
      quantity: String(item.quantity ?? 1),
      unitPrice: String(item.unitPrice ?? 0),
      note: item.note ?? '',
    });
    setItemModal({ open: true, id: item.id });
  };

  const closeItemModal = () => {
    setItemModal({ open: false, id: null });
    setItemForm({ ...EMPTY_ITEM });
  };

  const rows: any[] = query.data?.rows ?? [];
  const listItems: any[] = items.data?.rows ?? [];
  const forwarded: any[] = bundles.data?.rows ?? [];
  const chosenCount = selected.length + selectedItems.length;
  const listTotal = listItems.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight text-ink">Bundle Requests</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Write down the things that need to be gotten, price them, and forward the list as one document to a lead.
            The list stays here, so next time you edit it instead of writing it again.
          </p>
        </div>
        <Button variant="outline" onClick={() => navigate('/stock')} icon={<PackageCheck className="h-4 w-4" />}>
          Go to stock checks
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Items on your list', value: listItems.length, icon: <ListPlus className="h-4 w-4" />, tone: 'bg-brand-50 text-brand-600' },
          { label: 'Request items waiting', value: rows.length, icon: <PackageCheck className="h-4 w-4" />, tone: 'bg-amber-50 text-amber-600' },
          { label: 'Chosen for this bundle', value: chosenCount, icon: <Layers className="h-4 w-4" />, tone: 'bg-violet-50 text-violet-600' },
          { label: 'Bundles forwarded', value: forwarded.length, icon: <FileSpreadsheet className="h-4 w-4" />, tone: 'bg-emerald-50 text-emerald-600' },
        ].map((s) => (
          <Card key={s.label} className="flex items-center gap-3 p-4">
            <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${s.tone}`}>{s.icon}</span>
            <div>
              <p className="text-xl font-bold text-ink">{s.value}</p>
              <p className="text-[11px] text-slate-500">{s.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <Callout tone="info" title="Write the list, then forward it">
        This is the list you would otherwise write by hand: what has to be gotten, how many, and the price of each. It is
        kept between bundles, so next month you edit the quantities and prices or add a row, rather than starting again.
        Request items that are still at the stock check can be added to the same bundle, and their prices come from the
        quotations already recorded.
      </Callout>

      <Card>
        <CardHeader
          title="Your purchase list"
          subtitle="Kept between bundles — edit a row instead of writing it again"
          action={
            <Button size="sm" onClick={openNewItem} icon={<ListPlus className="h-3.5 w-3.5" />}>
              Add item
            </Button>
          }
        />
        {items.isLoading ? (
          <div className="p-5">
            <Spinner />
          </div>
        ) : items.isError ? (
          <ErrorState message={(items.error as Error).message} onRetry={() => items.refetch()} />
        ) : listItems.length === 0 ? (
          <EmptyState
            icon={<FileSpreadsheet className="h-6 w-6" />}
            title="Your list is empty"
            message="Add the first thing you need to get: its name, how many, and the price you expect. It will be here next time."
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="w-full min-w-[760px] text-xs">
                <thead>
                  <tr>
                    {['', 'Item', 'Category', 'Qty', 'Unit price', 'Line total', ''].map((h, index) => (
                      <th
                        key={`${h}-${index}`}
                        className="border-b border-slate-100 bg-slate-50/60 px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {listItems.map((item: any) => (
                    <tr key={item.id}>
                      <td className="border-b border-slate-50 px-4 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedItems.includes(item.id)}
                          onChange={() => toggleSelectedItem(item.id)}
                          aria-label={`Include ${item.name} in this bundle`}
                          className="h-3.5 w-3.5"
                        />
                      </td>
                      <td className="border-b border-slate-50 px-4 py-2.5">
                        <p className="text-[12px] font-medium text-ink">{item.name}</p>
                        {item.note ? <p className="text-[10.5px] text-slate-500">{item.note}</p> : null}
                      </td>
                      <td className="border-b border-slate-50 px-4 py-2.5 text-slate-600">{item.category || '—'}</td>
                      <td className="border-b border-slate-50 px-4 py-2.5 text-slate-600">{item.quantity}</td>
                      <td className="border-b border-slate-50 px-4 py-2.5 text-slate-600">{naira(item.unitPrice)}</td>
                      <td className="border-b border-slate-50 px-4 py-2.5 font-semibold text-ink">
                        {naira(Number(item.quantity) * Number(item.unitPrice))}
                      </td>
                      <td className="border-b border-slate-50 px-4 py-2.5">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openEditItem(item)}
                            icon={<Pencil className="h-3.5 w-3.5" />}
                            aria-label={`Edit ${item.name}`}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={removeItem.isPending && removeItem.variables === item.id}
                            onClick={() => removeItem.mutate(item.id)}
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            aria-label={`Remove ${item.name}`}
                          >
                            Remove
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-5 py-3 text-xs text-slate-600">
              List total <span className="font-semibold text-ink">{naira(listTotal)}</span> — tick the rows you want in
              this bundle, or edit them first.
            </p>
          </>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-surface px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Layers className="h-4 w-4 text-brand-500" />
          <span>
            <strong className="font-semibold text-ink">{chosenCount}</strong> item(s) chosen for this bundle
            <span className="ml-1 text-slate-400">
              ({selectedItems.length} from your list, {selected.length} from requests)
            </span>
          </span>
        </div>
        <div className="flex gap-2">
          {chosenCount ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelectedItems([]);
                setSelected([]);
              }}
            >
              Clear
            </Button>
          ) : null}
          <Button
            size="sm"
            disabled={!chosenCount}
            onClick={() => {
              setSentBundle(null);
              setBundleOpen(true);
            }}
            icon={<Layers className="h-3.5 w-3.5" />}
          >
            Review and forward bundle
          </Button>
        </div>
      </div>

      {rows.length ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-ink">Request items waiting at the stock check</h2>
            <Badge className="bg-slate-100 text-slate-600 ring-slate-200">{rows.length}</Badge>
            <span className="text-[11px] text-slate-500">Optional — add them to the same bundle if they belong with it.</span>
          </div>

          {rows.map((line: any) => (
            <Card key={line.lineId}>
              <div className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selected.includes(line.lineId)}
                        onChange={() => toggleSelected(line.lineId)}
                        aria-label={`Include ${line.ref} in a bundle`}
                        className="h-3.5 w-3.5"
                      />
                      <Link to={`/requests/${line.requestId}`} className="text-sm font-semibold text-brand-600 hover:underline">
                        {line.ref}
                      </Link>
                      <PriorityBadge priority={line.priority} />
                      {line.isGroup ? (
                        <Badge className="bg-violet-50 text-violet-700 ring-violet-200">Group request</Badge>
                      ) : null}
                      <Badge className="bg-slate-100 text-slate-600 ring-slate-200">{relativeTime(line.raisedAt)}</Badge>
                    </div>
                    <p className="mt-1 text-[13px] font-medium text-ink">
                      {line.quantity} × {line.assetTypeName}
                      <span className="ml-1 text-[11px] font-normal text-slate-500">
                        for {line.raisedForName}
                        {line.custodyKind === 'location' ? ` · ${line.roomName}` : ' · assigned to the person'}
                      </span>
                    </p>
                    <p className="mt-0.5 max-w-xl text-[11px] leading-relaxed text-slate-500">{line.justification}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <Badge
                      className={
                        line.availableCount > 0
                          ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                          : 'bg-red-50 text-red-700 ring-red-200'
                      }
                    >
                      {line.availableCount} available in stock
                    </Badge>
                    <span className="text-[10.5px] text-slate-400">
                      {line.requestedCount} requested · {line.purchasedCount} purchased
                    </span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {line.items.map((item: any) => (
                    <Badge
                      key={item.id}
                      className={
                        item.status === 'purchased'
                          ? 'bg-cyan-50 text-cyan-700 ring-cyan-200'
                          : 'bg-slate-100 text-slate-600 ring-slate-200'
                      }
                    >
                      #{item.seq} {item.status === 'purchased' ? 'purchased' : 'requested'}
                      {item.recipientName ? ` · ${item.recipientName}` : ''}
                    </Badge>
                  ))}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-500">
                    {line.items.filter((i: any) => i.status === 'requested').length
                      ? `${line.items.filter((i: any) => i.status === 'requested').length} unit(s) still to be provided on this line.`
                      : 'Every unit on this line has already been purchased — it can still go on the expense list.'}
                  </p>
                  <Button size="sm" variant="ghost" onClick={() => navigate(`/requests/${line.requestId}`)}>
                    Open request
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={<PackageCheck className="h-6 w-6" />}
            title="No request items are waiting"
            message="Approved requests appear here once they reach the stock check. You can still forward your own list above."
          />
        </Card>
      )}

      <Card>
        <CardHeader
          title="Forwarded bundles"
          subtitle="Sent as one document with a tracking reference"
          action={<Layers className="h-4 w-4 text-slate-400" />}
        />
        {bundles.isLoading ? (
          <div className="p-5">
            <Spinner />
          </div>
        ) : forwarded.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState
              icon={<FileSpreadsheet className="h-6 w-6" />}
              title="No bundle forwarded yet"
              message="Once you forward a bundle it is listed here with its total, recipient and tracking reference."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-50">
            {forwarded.map((b: any) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setParams({ bundle: b.id })}
                className="flex w-full flex-wrap items-center justify-between gap-2 px-5 py-3 text-left hover:bg-slate-50"
              >
                <div>
                  <p className="text-xs font-semibold text-ink">
                    {b.ref} · {b.lineCount} item line(s)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {b.forwardedByName} → {b.recipientName} · {relativeTime(b.createdAt)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold text-ink">{naira(b.total)}</p>
                  <p className="font-mono text-[10px] text-slate-400">{b.token}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={itemModal.open}
        onClose={closeItemModal}
        title={itemModal.id ? 'Edit list item' : 'Add to your purchase list'}
        description="Write it the way you would on paper: what it is, how many, and what you expect to pay."
        width="max-w-xl"
        footer={
          <>
            <Button variant="outline" onClick={closeItemModal} disabled={saveItem.isPending}>
              Cancel
            </Button>
            <Button
              loading={saveItem.isPending}
              onClick={() => {
                if (itemForm.name.trim().length < 2) {
                  push('Name the item first.', 'error');
                  return;
                }
                saveItem.mutate({
                  name: itemForm.name.trim(),
                  category: itemForm.category.trim() || null,
                  quantity: Number(itemForm.quantity) || 1,
                  unitPrice: Number(itemForm.unitPrice) || 0,
                  note: itemForm.note.trim() || null,
                });
              }}
            >
              {itemModal.id ? 'Save changes' : 'Add item'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Item" required hint="What needs to be gotten.">
            <Input
              value={itemForm.name}
              onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
              placeholder="e.g. HDMI cables"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Quantity" required>
              <Input
                type="number"
                min={1}
                step="1"
                value={itemForm.quantity}
                onChange={(e) => setItemForm({ ...itemForm, quantity: e.target.value })}
              />
            </Field>
            <Field label="Unit price (₦)" hint="What one of them costs. Leave 0 if the price is not known yet.">
              <Input
                type="number"
                min={0}
                step="0.01"
                value={itemForm.unitPrice}
                onChange={(e) => setItemForm({ ...itemForm, unitPrice: e.target.value })}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Category" hint="Optional — Delivery, Installation, IT, Stationery…">
              <Input
                value={itemForm.category}
                onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}
                placeholder="e.g. Installation"
              />
            </Field>
            <Field label="Note" hint="Optional — brand, size or supplier.">
              <Input
                value={itemForm.note}
                onChange={(e) => setItemForm({ ...itemForm, note: e.target.value })}
              />
            </Field>
          </div>
          <div className="rounded-xl bg-slate-50 p-3 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-600">Line total</span>
              <span className="font-semibold text-ink">
                {naira((Number(itemForm.quantity) || 0) * (Number(itemForm.unitPrice) || 0))}
              </span>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={bundleOpen}
        onClose={() => {
          setBundleOpen(false);
          setSentBundle(null);
        }}
        title={sentBundle ? 'Bundle forwarded' : 'Review and forward a bundle'}
        description={
          sentBundle
            ? `${sentBundle.bundle.ref} was sent to ${sentBundle.bundle.recipientName} with the PDF attached and a link to sign in.`
            : 'Check every item and price before sending. The recipient receives one PDF document and a system link.'
        }
        width="max-w-3xl"
        footer={
          sentBundle ? (
            <>
              <a
                href={`/api/stock/bundles/${sentBundle.bundle.id}/pdf`}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-surface px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-4 w-4" /> Download PDF
              </a>
              <Button
                onClick={() => {
                  setBundleOpen(false);
                  setSentBundle(null);
                  setParams({ bundle: sentBundle.bundle.id });
                }}
              >
                View the bundle
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setBundleOpen(false)} disabled={sendBundle.isPending}>
                Cancel
              </Button>
              <Button
                loading={sendBundle.isPending}
                disabled={!bundleRecipient || !chosenCount || !!preview.data?.blocking?.length}
                onClick={() => sendBundle.mutate()}
                icon={<Send className="h-4 w-4" />}
              >
                Forward bundle
              </Button>
            </>
          )
        }
      >
        {sentBundle ? (
          <div className="space-y-3">
            <Callout tone="success" title={`${sentBundle.bundle.ref} sent`}>
              To {sentBundle.bundle.recipientName} ({sentBundle.bundle.recipientRole}) ·{' '}
              {dateTime(sentBundle.bundle.createdAt)}
              <br />
              Tracking reference <span className="font-mono">{sentBundle.bundle.token}</span>
            </Callout>
            <BundleTable lines={sentBundle.lines} />
            <div className="flex justify-end">
              <p className="text-sm font-semibold text-ink">Bundle total: {naira(sentBundle.bundle.total)}</p>
            </div>
          </div>
        ) : preview.isLoading ? (
          <Spinner />
        ) : preview.isError ? (
          <ErrorState message={(preview.error as Error).message} onRetry={() => preview.refetch()} />
        ) : (
          <div className="space-y-3">
            {preview.data?.blocking?.length ? (
              <Callout tone="warning" title="Some selected request lines cannot be bundled">
                Only items still being worked at the stock check can be forwarded. Remove{' '}
                {preview.data.blocking.join(', ')}.
              </Callout>
            ) : null}
            <BundleTable lines={preview.data?.lines ?? []} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Send to" required hint="Team leads, line managers and administrators.">
                <Select value={bundleRecipient} onChange={(e) => setBundleRecipient(e.target.value)}>
                  <option value="">Choose the recipient…</option>
                  {(reviewers.data?.rows ?? []).map((r: any) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                      {r.jobTitle ? ` — ${r.jobTitle}` : ''}
                      {' · '}
                      {String(r.reviewerRoles ?? '')
                        .split(',')
                        .map((role) => ROLE_LABELS[role.trim() as Role] ?? role.trim())
                        .join(', ')}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Operational expenses"
                hint="Delivery, installation, transport — kept separate from the items subtotal."
              >
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={bundleExpenses}
                  onChange={(e) => setBundleExpenses(e.target.value)}
                />
              </Field>
            </div>
            <Field label="Note (optional)" hint="Included in the email, the PDF and in every request's history.">
              <Input value={bundleNote} onChange={(e) => setBundleNote(e.target.value)} />
            </Field>
            <div className="rounded-xl bg-slate-50 p-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Items subtotal</span>
                <span className="font-semibold text-ink">{naira(preview.data?.subtotal ?? 0)}</span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="flex items-center gap-1 text-slate-600">
                  <Wallet className="h-3 w-3" /> Operational expenses
                </span>
                <span className="font-semibold text-ink">{naira(Number(bundleExpenses) || 0)}</span>
              </div>
              <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-sm">
                <span className="font-semibold text-ink">Bundle total</span>
                <span className="font-bold text-ink">
                  {naira((preview.data?.subtotal ?? 0) + (Number(bundleExpenses) || 0))}
                </span>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!bundleParam}
        onClose={() => {
          const next = new URLSearchParams(params);
          next.delete('bundle');
          setParams(next, { replace: true });
        }}
        title={viewing.data ? `${viewing.data.bundle.ref} — forwarded bundle` : 'Forwarded bundle'}
        description={
          viewing.data
            ? `${viewing.data.bundle.forwardedByName} → ${viewing.data.bundle.recipientName} · ${dateTime(viewing.data.bundle.createdAt)}`
            : undefined
        }
        width="max-w-3xl"
        footer={
          viewing.data ? (
            <>
              <a
                href={`/api/stock/bundles/${viewing.data.bundle.id}/pdf`}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-surface px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-4 w-4" /> Download PDF
              </a>
              <Button
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.delete('bundle');
                  setParams(next, { replace: true });
                }}
              >
                Close
              </Button>
            </>
          ) : null
        }
      >
        {viewing.isLoading ? (
          <Spinner />
        ) : viewing.isError ? (
          <ErrorState message={(viewing.error as Error).message} onRetry={() => viewing.refetch()} />
        ) : viewing.data ? (
          <div className="space-y-3">
            <div className="grid gap-2 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600 sm:grid-cols-2">
              <p>
                <span className="font-semibold text-ink">Tracking</span>{' '}
                <span className="font-mono">{viewing.data.bundle.token}</span>
              </p>
              <p>
                <span className="font-semibold text-ink">Recipient</span> {viewing.data.bundle.recipientName} ·{' '}
                {viewing.data.bundle.recipientRole}
              </p>
              <p>
                <span className="font-semibold text-ink">Forwarded by</span> {viewing.data.bundle.forwardedByName} ·{' '}
                {viewing.data.bundle.forwardedByRole}
              </p>
              <p>
                <span className="font-semibold text-ink">Operational expenses</span>{' '}
                {naira(viewing.data.bundle.operationalExpenses)}
              </p>
            </div>
            {viewing.data.bundle.note ? <p className="text-xs text-slate-600">“{viewing.data.bundle.note}”</p> : null}
            <BundleTable lines={viewing.data.lines} />
            <div className="flex justify-end">
              <p className="text-sm font-semibold text-ink">Bundle total: {naira(viewing.data.bundle.total)}</p>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
