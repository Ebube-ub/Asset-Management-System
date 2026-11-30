import { query } from '../db/index.js';
import type { CurrentUser } from '../lib/auth.js';
import { iso } from '../lib/repo.js';

/** Short, plain action titles for the activity feed. */
const ACTIVITY_LABELS: Record<string, string> = {
  RequestRaised: 'Request raised',
  RequestPassedReview: 'Passed to the next reviewer',
  RequestReturned: 'Returned for editing',
  RequestResubmitted: 'Request resubmitted',
  RequestEdited: 'Request edited',
  ApprovalRequested: 'Approval requested',
  ApprovalPassed: 'Approval given',
  RequestRejected: 'Request rejected',
  RequestCancelled: 'Request cancelled',
  RequestCompleted: 'Request completed',
  StockChecked: 'Stock checked',
  ItemIssued: 'Items issued',
  ItemClosed: 'Item closed',
  ItemRequoted: 'Item sent back for quotations',
  QuoteRecorded: 'Quotations recorded',
  QuoteChosen: 'Quotation chosen',
  FinancialDecisionRecorded: 'Financial decision recorded',
  PurchaseRecorded: 'Purchase recorded',
  AssetRegistered: 'Asset registered',
  AssetAssigned: 'Asset assigned',
  AssetIssued: 'Asset issued from stock',
  AssetHandedOver: 'Asset handed over',
  AssetCollected: 'Asset collected',
  AssetDetailsUpdated: 'Asset details updated',
  AssetTransferred: 'Asset transferred',
  AssetReturned: 'Asset returned',
  AssetReturnedToStock: 'Asset returned to stock',
  ItemReturned: 'Item returned by the holder',
  ReturnRequested: 'Return requested',
  TransferRequested: 'Transfer requested',
  DisposalProposed: 'Disposal proposed',
  DisposalApproved: 'Disposal approved',
  DisposalRejected: 'Disposal rejected',
  AssetDisposed: 'Asset disposed',
};

type FeedRow = {
  id: string;
  kind: 'request' | 'asset';
  event: string;
  at: string;
  note: string | null;
  actor: string | null;
  ref: string | null;
  requestId: string | null;
  assetId: string | null;
};

export async function activityFeed(
  user: CurrentUser,
  options: { scope?: 'mine' | 'all'; q?: string } = {},
) {
  // Working across the whole organisation is limited to the roles that already
  // see org-wide activity in the dashboard and the notification bell.
  const wide = user.roles.some(
    (r) => r === 'administrator' || r === 'stock_manager' || r === 'financial_executive',
  );
  const scope = options.scope === 'all' && wide ? 'all' : 'mine';

  // "My actions" covers what the person recorded, plus the events on their own
  // requests and the assets they hold — the footprint they are accountable for.
  const rows = await query<FeedRow>(
    `select * from (
       select h.id, 'request' as kind, h.event, h.at, h.note,
              s.name as actor, r.ref, r.id as "requestId", null::uuid as "assetId"
         from request_history h
         join request r on r.id = h.request_id
         left join staff s on s.id = h.by_staff_id
        where $2 or h.by_staff_id = $1 or r.raised_by = $1 or r.raised_for = $1
       union all
       select h.id, 'asset' as kind, h.event, h.at, h.note,
              s.name as actor, a.ref, null::uuid as "requestId", a.id as "assetId"
         from asset_history h
         join asset a on a.id = h.asset_id
         left join staff s on s.id = h.by_staff_id
        where $2 or h.by_staff_id = $1 or a.holder_staff_id = $1
     ) e
     order by e.at desc
     limit 200`,
    [user.id, scope === 'all'],
  );

  const needle = options.q?.trim().toLowerCase() ?? '';
  const items = rows
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      event: r.event,
      title: ACTIVITY_LABELS[r.event] ?? r.event,
      note: r.note,
      actor: r.actor,
      ref: r.ref,
      at: iso(r.at),
      href: r.requestId ? `/requests/${r.requestId}` : r.assetId ? `/assets/${r.assetId}` : '/dashboard',
    }))
    .filter((item) => {
      if (!needle) return true;
      // The stored event is a code (RequestRaised); match the readable title too.
      return [item.title, item.event, item.note, item.ref, item.actor]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });

  return { items, scope, canSeeAll: wide };
}
