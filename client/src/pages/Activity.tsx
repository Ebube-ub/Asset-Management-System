import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Boxes, ChevronRight, ClipboardList } from 'lucide-react';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { Card, EmptyState, ErrorState, PageHeader, SearchInput, Spinner, cn } from '../components/ui';

type Item = {
  id: string;
  kind: 'request' | 'asset';
  event: string;
  title: string;
  note: string | null;
  actor: string | null;
  ref: string | null;
  at: string;
  href: string;
};

type Feed = { items: Item[]; scope: 'mine' | 'all'; canSeeAll: boolean };

function dayLabel(value: string): string {
  const date = new Date(value);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return format(date, 'd MMMM yyyy');
}

export function ActivityPage() {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [search, setSearch] = useState('');

  const query = useQuery({
    queryKey: ['activity', scope, search],
    queryFn: () =>
      api<Feed>(`/activity?scope=${scope}&q=${encodeURIComponent(search.trim())}`),
    staleTime: 15_000,
  });

  const canSeeAll = query.data?.canSeeAll ?? false;
  const items = query.data?.items ?? [];

  const groups = useMemo(() => {
    const out: { day: string; items: Item[] }[] = [];
    for (const item of items) {
      const day = dayLabel(item.at);
      const current = out[out.length - 1];
      if (current && current.day === day) current.items.push(item);
      else out.push({ day, items: [item] });
    }
    return out;
  }, [items]);

  const emptyTitle = search
    ? 'No activity matches your search'
    : scope === 'mine'
      ? 'You have not recorded any actions yet'
      : 'No activity yet';
  const emptyMessage = search
    ? 'Try a different word, reference or name.'
    : 'Request and asset events appear here as they happen.';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Activity"
        subtitle="Every recorded action across requests and the asset register."
      />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          {canSeeAll ? (
            <div className="flex rounded-xl bg-slate-100 p-0.5">
              {(
                [
                  { key: 'mine', label: 'My actions' },
                  { key: 'all', label: 'All activity' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setScope(tab.key)}
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition-colors',
                    scope === tab.key
                      ? 'bg-surface text-ink shadow-sm'
                      : 'text-slate-500 hover:text-slate-700',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs font-semibold text-slate-600">My actions</p>
          )}
          <div className="w-full sm:w-72">
            <SearchInput value={search} onChange={setSearch} placeholder="Search activity…" />
          </div>
        </div>

        {query.isLoading ? (
          <Spinner label="Loading activity…" />
        ) : query.isError ? (
          <div className="p-4">
            <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <div className="p-4">
            <EmptyState title={emptyTitle} message={emptyMessage} />
          </div>
        ) : (
          <div>
            {groups.map((group) => (
              <section key={group.day}>
                <p className="border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                  {group.day}
                </p>
                <div className="divide-y divide-slate-50">
                  {group.items.map((item) => (
                    <Link
                      key={`${item.kind}-${item.id}`}
                      to={item.href}
                      className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-slate-50"
                    >
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                        {item.kind === 'asset' ? (
                          <Boxes className="h-4 w-4" />
                        ) : (
                          <ClipboardList className="h-4 w-4" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-[13px] font-semibold text-ink">{item.title}</span>
                          {item.ref ? (
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600">
                              {item.ref}
                            </span>
                          ) : null}
                        </span>
                        {item.note ? (
                          <span className="mt-0.5 block text-xs text-slate-600">{item.note}</span>
                        ) : null}
                        <span className="mt-0.5 block text-[11px] text-slate-400">
                          {item.actor ?? 'System'} · {relativeTime(item.at)}
                        </span>
                      </span>
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-300" />
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
