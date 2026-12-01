import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Mail, Monitor, Moon, Save, Scale, Settings2, Sun } from 'lucide-react';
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
  Select,
  Spinner,
  Table,
  Td,
  Textarea,
  Th,
  useToast,
} from '../components/ui';
import { dateTime } from '../lib/format';
import { useTheme, type ThemeMode } from '../lib/theme';

const DELIVERY_STYLES: Record<string, string> = {
  sent: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  failed: 'bg-red-50 text-red-700 ring-red-200',
  queued: 'bg-amber-50 text-amber-700 ring-amber-200',
  skipped: 'bg-slate-100 text-slate-600 ring-slate-200',
  duplicate: 'bg-slate-100 text-slate-600 ring-slate-200',
  invalid: 'bg-red-50 text-red-700 ring-red-200',
};

const APPEARANCE: { mode: ThemeMode; label: string; copy: string; icon: React.ReactNode }[] = [
  { mode: 'light', label: 'Light', copy: 'Bright canvas, dark text', icon: <Sun className="h-4 w-4" /> },
  { mode: 'dark', label: 'Dark', copy: 'Dimmed canvas, light text', icon: <Moon className="h-4 w-4" /> },
  { mode: 'system', label: 'System', copy: 'Follow this device', icon: <Monitor className="h-4 w-4" /> },
];

export function SettingsPage() {
  const { push } = useToast();
  const { mode, resolved, setMode } = useTheme();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['settings'], queryFn: () => api<any>('/settings') });
  const [weights, setWeights] = useState({ price: 40, quality: 30, delivery: 15, warranty: 15 });
  const [days, setDays] = useState('7');
  const [approver, setApprover] = useState('');
  const [template, setTemplate] = useState({ subjectPrefix: '', intro: '', footer: '' });

  useEffect(() => {
    if (query.data) {
      setWeights(query.data.weights);
      setDays(String(query.data.parkedReviewDays));
      setApprover(query.data.secondApproverId ?? '');
      const saved = query.data.mailTemplate;
      if (saved) {
        setTemplate({
          subjectPrefix: saved.subjectPrefix ?? '',
          intro: saved.intro ?? '',
          footer: saved.footer ?? '',
        });
      }
    }
  }, [query.data]);

  const total = weights.price + weights.quality + weights.delivery + weights.warranty;

  const email = useQuery({ queryKey: ['email-status'], queryFn: () => api<any>('/email/status') });

  const sendTest = useMutation({
    mutationFn: () => api<any>('/email/test', { method: 'POST', body: {} }),
    onSuccess: (result: any) => {
      if (result.result === 'sent') {
        push(`Test email sent to ${result.deliveredTo}. Check that inbox.`, 'success');
      } else {
        push(
          `The test was not delivered (${result.result}). ${result.log?.error ?? 'See the delivery log below.'}`,
          'error',
        );
      }
      void qc.invalidateQueries({ queryKey: ['email-status'] });
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  const save = useMutation({
    mutationFn: (payload: any) => api<any>('/settings', { method: 'PUT', body: payload }),
    onSuccess: () => {
      push('Settings saved.', 'success');
      void qc.invalidateQueries({ queryKey: ['settings'] });
      void qc.invalidateQueries({ queryKey: ['meta'] });
      void qc.invalidateQueries({ queryKey: ['financial'] });
      void qc.invalidateQueries({ queryKey: ['quotations'] });
    },
    onError: (e: Error) => push(e.message, 'error'),
  });

  if (query.isLoading) return <Spinner />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;

  const setWeight = (key: keyof typeof weights, value: number) => setWeights({ ...weights, [key]: Math.max(0, Math.min(100, value)) });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight text-ink">Settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Configure quotation scoring, the parked-item review period, the second financial approver and the wording of
          outgoing email.
        </p>
      </div>

      <Card>
        <CardHeader
          title="Appearance"
          subtitle="Saved on this device — everyone can change their own theme from their profile menu"
          action={
            <Badge className="bg-slate-100 text-slate-600 ring-slate-200">
              {mode === 'system' ? `System · ${resolved}` : mode === 'dark' ? 'Dark' : 'Light'}
            </Badge>
          }
        />
        <div className="grid gap-2.5 p-5 sm:grid-cols-3">
          {APPEARANCE.map((option) => (
            <button
              key={option.mode}
              onClick={() => setMode(option.mode)}
              className={
                mode === option.mode
                  ? 'rounded-xl border-2 border-brand-400 bg-brand-50/60 p-3.5 text-left'
                  : 'rounded-xl border border-slate-200 p-3.5 text-left hover:border-brand-200 hover:bg-slate-50'
              }
            >
              <span className={mode === option.mode ? 'flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500 text-white' : 'flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-500'}>
                {option.icon}
              </span>
              <p className="mt-2 text-[13px] font-semibold text-ink">{option.label}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">{option.copy}</p>
            </button>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader
            title="Quotation scoring weights"
            subtitle="Each recommendation keeps the weights it used"
            action={
              <Badge className={total === 100 ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-700 ring-red-200'}>
                Total {total}%
              </Badge>
            }
          />
          <div className="space-y-4 p-5">
            {(['price', 'quality', 'delivery', 'warranty'] as const).map((key) => (
              <div key={key}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold capitalize text-slate-700">{key}</span>
                  <span className="font-semibold text-brand-600">{weights[key]}%</span>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={weights[key]}
                    onChange={(e) => setWeight(key, Number(e.target.value))}
                    className="h-2 flex-1 cursor-pointer accent-brand-500"
                  />
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={weights[key]}
                    onChange={(e) => setWeight(key, Number(e.target.value))}
                    className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                  />
                </div>
              </div>
            ))}

            {total !== 100 ? (
              <Callout tone="danger" title="The weights must total 100%">
                They currently total {total}%. Adjust them before saving — the server rejects any other total.
              </Callout>
            ) : (
              <Callout tone="info">
                Price score = cheapest ÷ this quote. Quality = rating ÷ 5. Delivery = fastest ÷ this quote (minimum one
                day). Warranty = this quote ÷ longest, and zero for everyone when no quote offers a warranty.
              </Callout>
            )}
            <Button
              loading={save.isPending}
              disabled={total !== 100}
              onClick={() => save.mutate({ weights })}
              icon={<Save className="h-4 w-4" />}
            >
              Save weights
            </Button>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Parked items" subtitle="How long before a deferred item is due for review" />
            <div className="space-y-3 p-5">
              <Field label="Review period (days)" hint="Default 7 days. Due items appear first in pending approvals.">
                <Input type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} />
              </Field>
              <Button
                variant="outline"
                loading={save.isPending}
                onClick={() => save.mutate({ parkedReviewDays: Number(days) })}
              >
                Save review period
              </Button>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Stock release authorisation"
              subtitle="Who must authorise an asset leaving stock"
            />
            <div className="space-y-3 p-5">
              <Field label="Authorisation" hint="The person issuing an asset cannot authorise their own release.">
                <Select
                  value={query.data.stockReleaseAuthorization ?? 'required'}
                  onChange={(e) =>
                    save.mutate({ stockReleaseAuthorization: e.target.value as 'required' | 'not_required' })
                  }
                >
                  <option value="required">Required — name an authoriser for every release</option>
                  <option value="not_required">Not required — the issuer records the release alone</option>
                </Select>
              </Field>
              <Callout tone="info">
                Every release still records who issued it, who authorised it, the recipient, the date and the handover
                state, whichever option is chosen.
              </Callout>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Second financial approver"
              subtitle="Decides the financial executive's own requests"
              action={<Scale className="h-4 w-4 text-slate-400" />}
            />
            <div className="space-y-3 p-5">
              <Field label="Approver" hint="The financial executive cannot approve their own request.">
                <Select value={approver} onChange={(e) => setApprover(e.target.value)}>
                  <option value="">No second approver configured</option>
                  {(query.data.staff ?? []).map((s: any) => (
                    <option key={s.id} value={s.id}>{s.name} — {s.jobTitle ?? 'Staff'}</option>
                  ))}
                </Select>
              </Field>
              <Button variant="outline" loading={save.isPending} onClick={() => save.mutate({ secondApproverId: approver || null })}>
                Save approver
              </Button>
              <Callout tone="warning" title="Awaiting confirmation">
                The PRD lists the names and roles of the executives as an open business decision. This setting keeps the
                second approver configurable rather than hard-coded.
              </Callout>
            </div>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader title="Weights history" subtitle="Every weight set is kept with who set it and when" action={<Badge className="bg-slate-100 text-slate-600 ring-slate-200">{(query.data.weightsHistory ?? []).length}</Badge>} />
        {(query.data.weightsHistory ?? []).length === 0 ? (
          <EmptyState title="No weight changes yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Effective from</Th>
                <Th>Price</Th>
                <Th>Quality</Th>
                <Th>Delivery</Th>
                <Th>Warranty</Th>
                <Th>Set by</Th>
              </tr>
            </thead>
            <tbody>
              {query.data.weightsHistory.map((w: any) => (
                <tr key={w.id}>
                  <Td className="text-xs text-slate-600">{dateTime(w.effectiveFrom)}</Td>
                  <Td className="text-xs">{w.price}%</Td>
                  <Td className="text-xs">{w.quality}%</Td>
                  <Td className="text-xs">{w.delivery}%</Td>
                  <Td className="text-xs">{w.warranty}%</Td>
                  <Td className="text-xs text-slate-600">{w.setByName ?? 'System'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Email template"
          subtitle="The wording wrapped around every notification the system sends"
          action={<Badge className="bg-brand-50 text-brand-600 ring-brand-200">Applies to all mail</Badge>}
        />
        <div className="space-y-4 p-5">
          <Field label="Subject prefix" hint="Added in front of every subject line. Leave it empty to change nothing.">
            <Input
              value={template.subjectPrefix}
              placeholder="[I4nnova] "
              onChange={(e) => setTemplate({ ...template, subjectPrefix: e.target.value })}
            />
          </Field>
          <Field
            label="Opening lines"
            hint="The first block of every message — the organisation name, or a greeting to the reader."
          >
            <Textarea
              rows={3}
              value={template.intro}
              onChange={(e) => setTemplate({ ...template, intro: e.target.value })}
            />
          </Field>
          <Field
            label="Closing lines"
            hint="The last block of every message — sign-off, contact details or a confidentiality note."
          >
            <Textarea
              rows={3}
              value={template.footer}
              onChange={(e) => setTemplate({ ...template, footer: e.target.value })}
            />
          </Field>
          <div className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600">
            <p className="font-semibold text-ink">Subject line as it will be sent</p>
            <p className="mt-1 break-words font-mono">{template.subjectPrefix}REQ-2026-0001 — request submitted</p>
            <p className="mt-2 text-slate-500">
              The body of each message keeps its own facts — the request reference, totals and links. Only the opening and
              closing above are replaced, and an empty one is left out completely.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              loading={save.isPending}
              onClick={() =>
                save.mutate({
                  mailSubjectPrefix: template.subjectPrefix,
                  mailIntro: template.intro,
                  mailFooter: template.footer,
                })
              }
              icon={<Save className="h-4 w-4" />}
            >
              Save template
            </Button>
            <Button
              variant="outline"
              loading={sendTest.isPending}
              disabled={!email.data?.provider}
              onClick={() => sendTest.mutate()}
              icon={<Mail className="h-4 w-4" />}
            >
              Send a test with this wording
            </Button>
          </div>
          <p className="text-[11px] text-slate-500">
            Save first, then the test uses the saved wording. It goes to the address shown under Email delivery below.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Email delivery"
          subtitle="The server sends every notification — this is where delivery is configured"
          action={
            <Badge
              className={
                email.data?.provider
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                  : 'bg-amber-50 text-amber-700 ring-amber-200'
              }
            >
              {email.data?.provider === 'resend' ? 'Resend' : email.data?.provider === 'webhook' ? 'Webhook relay' : 'Not configured'}
            </Badge>
          }
        />
        <div className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Sender</p>
              <p className="mt-1 break-all text-xs text-slate-700">{email.data?.from ?? '—'}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Test redirect</p>
              <p className="mt-1 break-all text-xs text-slate-700">
                {email.data?.testTo ?? 'Off — each message goes to its real recipient'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Links point to</p>
              <p className="mt-1 break-all text-xs text-slate-700">{email.data?.appUrl ?? '—'}</p>
            </div>
          </div>

          {!email.data?.provider ? (
            <Callout tone="warning" title="No email provider configured">
              Add <code className="font-mono text-[11px]">RESEND_API_KEY</code> to the server's{' '}
              <code className="font-mono text-[11px]">.env</code> file and restart the server. Until then every notice is
              recorded as <em>skipped</em> and nothing leaves the machine.
            </Callout>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              loading={sendTest.isPending}
              disabled={!email.data?.provider}
              onClick={() => sendTest.mutate()}
              icon={<Mail className="h-4 w-4" />}
            >
              Send test email
            </Button>
            <span className="text-[11px] text-slate-500">
              Uses the same delivery code as every notification, so a delivered test means the workflow notices work too.
            </span>
          </div>

          {(email.data?.recent ?? []).length === 0 ? (
            <EmptyState title="No messages recorded yet" message="Every attempt appears here, including skipped ones." />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>To</Th>
                  <Th>Subject</Th>
                  <Th>Status</Th>
                  <Th>Detail</Th>
                </tr>
              </thead>
              <tbody>
                {email.data.recent.map((row: any) => (
                  <tr key={row.id}>
                    <Td className="whitespace-nowrap text-xs text-slate-600">{dateTime(row.createdAt)}</Td>
                    <Td className="text-xs text-slate-600">{row.toEmail}</Td>
                    <Td className="max-w-[260px] truncate text-xs text-slate-700">{row.subject}</Td>
                    <Td>
                      <Badge className={DELIVERY_STYLES[row.status] ?? DELIVERY_STYLES.skipped}>{row.status}</Badge>
                    </Td>
                    <Td className="max-w-[260px] text-xs text-slate-500">{row.error ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </Card>

      <Card className="p-4">
        <p className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-500">
          <Settings2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          Release 1 scope: no purchase orders, automated funds release, goods-received checks, depreciation, barcode or QR
          scanning, or maintenance management. Purchasing stays manual and the system records the outcome. Email delivery
          is configured on the server with environment variables (see README).
        </p>
        <p className="mt-2 flex items-start gap-2 text-[11px] leading-relaxed text-slate-400">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Assumptions awaiting sign-off are documented in the README: disposal pre-marking, whole-line financial approval,
          re-quoting parked items, and whether the disposal approver must differ from the proposer.
        </p>
      </Card>
    </div>
  );
}
