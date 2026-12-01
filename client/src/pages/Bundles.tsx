import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Layers, PackageCheck, Send, Wallet } from 'lucide-react';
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
            {['Request', 'Category', 'Asset type', 'Qty', 'Unit price', 'Line total'].map((h) => (
              <th key={h} className="px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l: any, index: number) => (
            <tr key={`${l.requestRef}-${l.assetTypeName}-${index}`} className="border-t border-slate-100">
              <td className="px-3 py-2 font-medium text-ink">{l.requestRef}</td>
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

export function BundlesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { push } = useToast();
  const query = useQuery({ queryKey: ['stock'], queryFn: () => api<any>('/stock') });
  const reviewers = useQuery({ queryKey: ['reviewers'], queryFn: () => api<any>('/reviewers') });
  const bundles = useQuery({ queryKey: ['bundles'], queryFn: () => api<any>('/stock/bundles') });

  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string[]>([]);
  const [bundleOpen, setBundleOpen] = useState(false);
  const [bundleRecipient, setBundleRecipient] = useState('');
  const [bundleExpenses, setBundleExpenses] = useState('0');
  const [bundleNote, setBundleNote] = useState('');
  const [sentBundle, setSentBundle] = useState<any | null>(null);
  const bundleParam = params.get('bundle');

  const viewing = useQuery({
    queryKey: ['bundle', bundleParam],
    queryFn: () => api<any>(`/stock/bundles/${bundleParam}`),
    enabled: !!bundleParam,
  });
  const preview = useQuery({
    queryKey: ['bundle-preview', selected],
    queryFn: () => api<any>('/stock/bundles/preview', { method: 'POST', body: { lineIds: selected } }),
    enabled: bundleOpen && selected.length > 0 && !sentBundle,
  });

  const sendBundle = useMutation({
    mutationFn: () =>
      api<any>('/stock/bundles/forward', {
        method: 'POST',
        body: {
          lineIds: selected,
          recipientId: bundleRecipient,
          operationalExpenses: Number(bundleExpenses) || 0,
          note: bundleNote.trim() || null,
        },
      }),
    onSuccess: (data: any) => {
      setSentBundle(data);
      setSelected([]);
      setBundleRecipient('');
      setBundleExpenses('0');
      setBundleNote('');
      push(`${data.bundle.ref} forwarded to ${data.bundle.recipientName} with the bundle document attached.`, 'success');
      void qc.invalidateQueries({ queryKey: ['bundles'] });
      refresh();
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const toggleSelected = (lineId: string) =>
    setSelected((current) =>
      current.includes(lineId) ? current.filter((id) => id !== lineId) : [...current, lineId],
    );

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['stock'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['requests'] });
    void qc.invalidateQueries({ queryKey: ['assets'] });
  };

  const rows: any[] = query.data?.rows ?? [];
  const forwarded: any[] = bundles.data?.rows ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight text-ink">Bundle Requests</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Gather the things still waiting at the stock check into one list, add the operational expenses that go with them,
            and forward the list as a single document.
          </p>
        </div>
        <Button variant="outline" onClick={() => navigate('/stock')} icon={<PackageCheck className="h-4 w-4" />}>
          Go to stock checks
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: 'Item lines waiting', value: rows.length, icon: <PackageCheck className="h-4 w-4" />, tone: 'bg-brand-50 text-brand-600' },
          { label: 'Selected for a bundle', value: selected.length, icon: <Layers className="h-4 w-4" />, tone: 'bg-violet-50 text-violet-600' },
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

      <Callout tone="info" title="What a bundle is for">
        A bundle is the list you write when the things needed have to be bought or paid for. Tick the item lines that belong
        together, then enter the operational expenses that sit beside them — delivery, installation, transport — so the
        recipient sees one total instead of several. Prices come from the quotations already attached to each item line, and
        the bundle keeps its own reference and tracking token.
      </Callout>

      {query.isLoading ? (
        <Spinner />
      ) : query.isError ? (
        <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Layers className="h-6 w-6" />}
            title="Nothing is waiting for a bundle"
            message="Item lines appear here once a request has cleared its reviews and approvals and reached the stock check."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-surface px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Layers className="h-4 w-4 text-brand-500" />
              <span>
                <strong className="font-semibold text-ink">{selected.length}</strong> item line(s) selected for a bundle
              </span>
            </div>
            <div className="flex gap-2">
              {selected.length ? (
                <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                  Clear
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={!selected.length}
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

          {rows.map((line: any) => {
            const requested = line.items.filter((i: any) => i.status === 'requested');
            return (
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
                      {requested.length
                        ? `${requested.length} unit(s) still to be provided on this line.`
                        : 'Every unit on this line has already been purchased — it can still go on the expense list.'}
                    </p>
                    <Button size="sm" variant="ghost" onClick={() => navigate(`/requests/${line.requestId}`)}>
                      Open request
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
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
        open={bundleOpen}
        onClose={() => {
          setBundleOpen(false);
          setSentBundle(null);
        }}
        title={sentBundle ? 'Bundle forwarded' : 'Review and forward a stock bundle'}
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
                disabled={!bundleRecipient || !selected.length || !!preview.data?.blocking?.length}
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
              <Callout tone="warning" title="Some selected lines cannot be bundled">
                Only items still being worked at the stock check can be forwarded. Remove {preview.data.blocking.join(', ')}.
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
