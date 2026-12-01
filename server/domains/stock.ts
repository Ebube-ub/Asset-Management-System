import { z } from 'zod';
import { one, query, withTransaction } from '../db/index.js';
import { ApiError, parseBody } from '../lib/http.js';
import type { CurrentUser } from '../lib/auth.js';
import { addAssetHistory, addRequestHistory, iso, nextBundleRef, recomputeRequestStatus, uid } from '../lib/repo.js';
import { emailsForRoles, emailsForStaff, mailBody, sendMail, appUrl } from '../lib/mailer.js';
import { resolveReleaseAuthorization } from './assets.js';
import { buildBundlePdf, type BundleDocumentLine } from '../lib/bundleDocument.js';
import { ROLE_LABELS, type Role } from '../../shared/domain.js';

const priorityOrder = `case r.priority when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`;

export async function stockQueue() {
  const rows = await query<Record<string, unknown>>(
    `select rl.id as "lineId", r.id as "requestId", r.ref, r.priority, r.raised_at as "raisedAt", r.is_group as "isGroup",
            r.justification, rf.name as "raisedForName", rf.id as "raisedForId",
            at.id as "assetTypeId", at.name as "assetTypeName", at.custody_kind as "custodyKind", at.category,
            rm.name as "roomName", rm.id as "roomId",
            rl.quantity,
            (select count(*) from request_item ri where ri.request_line_id = rl.id and ri.status = 'requested')::int as "requestedCount",
            (select count(*) from request_item ri where ri.request_line_id = rl.id and ri.status = 'purchased')::int as "purchasedCount",
            (select count(*) from asset a where a.asset_type_id = rl.asset_type_id and a.status = 'available')::int as "availableCount"
       from request_line rl
       join request r on r.id = rl.request_id
       join asset_type at on at.id = rl.asset_type_id
       join staff rf on rf.id = r.raised_for
       left join room rm on rm.id = rl.recipient_room_id
      where r.status = 'in_progress'
        and exists (select 1 from request_item ri where ri.request_line_id = rl.id and ri.status in ('requested','purchased'))
      order by ${priorityOrder}, r.raised_at asc`,
  );

  const lineIds = rows.map((r) => String(r.lineId));
  const items = lineIds.length
    ? await query<Record<string, unknown>>(
        `select ri.id, ri.request_line_id as "lineId", ri.seq, ri.status, ri.recipient_staff_id as "recipientId",
                rec.name as "recipientName",
                (select count(*) from request_item x where x.request_line_id = ri.request_line_id and x.seq <= ri.seq)::int as "position"
           from request_item ri
           left join staff rec on rec.id = ri.recipient_staff_id
          where ri.request_line_id = any($1::uuid[]) and ri.status in ('requested','purchased')
          order by ri.request_line_id, ri.seq`,
        [lineIds],
      )
    : [];

  const available = rows.length
    ? await query<Record<string, unknown>>(
        `select a.id, a.ref, a.serial_number as "serialNumber", a.asset_type_id as "assetTypeId",
                a.condition, a.status, a.photo_url as "photoUrl"
           from asset a
          where a.status = 'available' and a.asset_type_id = any($1::uuid[])
          order by a.registered_at asc`,
        [[...new Set(rows.map((r) => String(r.assetTypeId)))]],
      )
    : [];

  return {
    rows: rows.map((r) => ({
      ...r,
      raisedAt: iso(r.raisedAt),
      items: items.filter((i) => i.lineId === r.lineId),
      availableAssets: available.filter((a) => a.assetTypeId === r.assetTypeId),
    })),
  };
}

const issueSchema = z.object({
  assignments: z
    .array(z.object({ itemId: z.string().uuid(), assetId: z.string().uuid() }))
    .min(1, 'Choose the stock item to issue for each unit.'),
  authorizedById: z.string().uuid({ message: 'Name the person who authorised this release.' }),
  note: z.string().trim().max(500).optional().nullable(),
});

export async function issueItems(user: CurrentUser, lineId: string, body: unknown) {
  const input = parseBody(issueSchema, body);
  const line = await one<Record<string, unknown>>(
    `select rl.id, rl.asset_type_id as "assetTypeId", rl.recipient_room_id as "roomId",
            r.id as "requestId", r.ref, r.raised_for as "raisedFor", r.priority, at.custody_kind as "custodyKind",
            at.name as "assetTypeName", rf.name as "recipientName", rm.name as "roomName"
       from request_line rl
       join request r on r.id = rl.request_id
       join asset_type at on at.id = rl.asset_type_id
       join staff rf on rf.id = r.raised_for
       left join room rm on rm.id = rl.recipient_room_id
      where rl.id = $1`,
    [lineId],
  );
  if (!line) throw new ApiError(404, 'Request line not found.');
  const requestStatus = await one<{ status: string }>(`select status from request where id = $1`, [line.requestId]);
  if (!requestStatus || requestStatus.status !== 'in_progress') {
    throw new ApiError(400, 'Only a request that has cleared its approvals can be issued from stock.');
  }

  // Only a stock manager or administrator reaches this endpoint, and a second
  // authorised person must approve the release itself.
  const authorization = await resolveReleaseAuthorization(user, input.authorizedById);
  // Resolved before the transaction opens: a nested query on the single PGlite
  // connection would wait on the transaction that is holding it.
  const authorizerName = await staffLabel(authorization.authorizedBy);

  const issued: { assetId: string; ref: string; recipientName: string }[] = [];
  await withTransaction(async (tx) => {
    for (const assignment of input.assignments) {
      const item = await tx.one<{
        id: string;
        status: string;
        lineId: string;
        requestId: string;
        recipientId: string | null;
      }>(
        `select ri.id, ri.status, ri.request_line_id as "lineId", rl.request_id as "requestId",
                ri.recipient_staff_id as "recipientId"
           from request_item ri join request_line rl on rl.id = ri.request_line_id
          where ri.id = $1`,
        [assignment.itemId],
      );
      if (!item || item.lineId !== lineId) throw new ApiError(400, 'That item is not on this request line.');
      if (!['requested', 'purchased'].includes(item.status)) {
        throw new ApiError(409, 'That item has already been issued or closed.');
      }
      const asset = await tx.one<Record<string, unknown>>(
        `select id, ref, status, asset_type_id as "assetTypeId", serial_number as "serialNumber"
           from asset where id = $1 for update`,
        [assignment.assetId],
      );
      if (!asset) throw new ApiError(404, 'Asset not found.');
      if (asset.assetTypeId !== line.assetTypeId) throw new ApiError(400, 'That asset is a different asset type.');
      if (asset.status !== 'available') {
        throw new ApiError(
          409,
          `${asset.ref} is no longer available (${String(asset.status).replace('_', ' ')}). It goes back to the stock check.`,
        );
      }

      // A group request issues each unit to the person it was allocated to.
      const holderId =
        line.custodyKind === 'person' ? (item.recipientId ?? String(line.raisedFor)) : null;
      const roomId = line.custodyKind === 'location' ? String(line.roomId) : null;
      if (line.custodyKind === 'location' && !roomId) {
        throw new ApiError(400, 'This request line needs a room before it can be issued.');
      }
      const holderName =
        holderId === null
          ? String(line.roomName)
          : ((await tx.one<{ name: string }>(`select name from staff where id = $1`, [holderId]))?.name ?? 'the holder');

      await tx.query(
        `update asset set status = 'assigned', holder_staff_id = $2, room_id = $3, request_item_id = $4,
                handover_status = 'awaiting_handover'
          where id = $1`,
        [assignment.assetId, holderId, roomId, item.id],
      );
      await tx.query(
        `insert into asset_release (id, asset_id, request_item_id, recipient_staff_id, room_id,
                                    authorized_by, issued_by, note)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          uid(),
          assignment.assetId,
          item.id,
          holderId,
          roomId,
          authorization.authorizedBy,
          user.id,
          input.note ?? null,
        ],
      );
      await tx.query(
        `update request_item set status = 'issued', issued_asset_id = $2, updated_at = now() where id = $1`,
        [item.id, assignment.assetId],
      );
      await tx.query(
        `insert into asset_history (id, asset_id, event, from_holder, to_holder, by_staff_id, note)
         values ($1,$2,'AssetIssued','Stock',$3,$4,$5)`,
        [
          uid(),
          assignment.assetId,
          holderName,
          user.id,
          `Issued on ${line.ref}. Release authorised by ${authorizerName}. Awaiting handover.`,
        ],
      );
      await tx.query(
        `insert into request_history (id, request_id, request_line_id, request_item_id, event, by_staff_id, note)
         values ($1,$2,$3,$4,'ItemIssued',$5,$6)`,
        [
          uid(),
          item.requestId,
          lineId,
          item.id,
          user.id,
          `Issued ${asset.ref} (${line.assetTypeName}) to ${holderName}.`,
        ],
      );
      issued.push({ assetId: assignment.assetId, ref: String(asset.ref), recipientName: holderName });
    }
  });

  await recomputeRequestStatus(String(line.requestId), user.id);

  // Everyone affected hears about the release; the stock manager sees the
  // movement in their feed automatically because it is on the asset history.
  const holderIds = await query<{ id: string }>(
    `select distinct holder_staff_id as id from asset where id = any($1::uuid[]) and holder_staff_id is not null`,
    [issued.map((i) => i.assetId)],
  );
  for (const to of await emailsForStaff([...holderIds.map((h) => h.id), String(line.raisedFor)])) {
    void sendMail({
      to,
      subject: `${line.ref} — asset issued, awaiting handover`,
      body: mailBody([
        `${issued.length} item(s) were issued on ${line.ref}.`,
        'The stock manager still has to record the handover or collection.',
        appUrl(`/requests/${line.requestId}`),
      ]),
      dedupeKey: `request:${line.requestId}:issued:${issued.map((i) => i.assetId).join('-')}`,
    });
  }
  for (const to of await emailsForRoles(['stock_manager'])) {
    void sendMail({
      to,
      subject: `${line.ref} — stock released`,
      body: mailBody([
        `${issued.length} item(s) left stock on ${line.ref}. Stock availability has been updated.`,
        appUrl('/stock'),
      ]),
      dedupeKey: `stock:${line.requestId}:released:${issued.map((i) => i.assetId).join('-')}`,
    });
  }

  return { issued: issued.length, requestId: line.requestId };
}

async function staffLabel(id: string): Promise<string> {
  const row = await one<{ name: string }>(`select name from staff where id = $1`, [id]);
  return row?.name ?? 'the authorised approver';
}

/** Move whatever is still requested on a line into the quotation workflow. */
export async function sendToQuotations(user: CurrentUser, lineId: string, itemIds?: string[]) {
  const line = await one<{ id: string; requestId: string; ref: string }>(
    `select rl.id, rl.request_id as "requestId", r.ref from request_line rl join request r on r.id = rl.request_id where rl.id = $1`,
    [lineId],
  );
  if (!line) throw new ApiError(404, 'Request line not found.');
  const params: unknown[] = [lineId];
  let filter = '';
  if (itemIds && itemIds.length) {
    params.push(itemIds);
    filter = ` and id = any($2::uuid[])`;
  }
  const rows = await query<{ id: string }>(
    `update request_item set status = 'awaiting_quotation', updated_at = now()
      where request_line_id = $1 and status = 'requested'${filter}
      returning id`,
    params,
  );
  if (!rows.length) throw new ApiError(400, 'No requested items are waiting for a quotation.');
  await addRequestHistory({
    requestId: line.requestId,
    lineId,
    event: 'StockChecked',
    byStaffId: user.id,
    note: `${rows.length} item(s) were not available in stock — sent for vendor quotations.`,
  });
  await recomputeRequestStatus(line.requestId, user.id);
  return { moved: rows.length };
}

const closeSchema = z.object({
  reason: z.enum(['unavailable']).default('unavailable'),
  note: z.string().trim().max(500).optional().nullable(),
});

export async function closeItem(user: CurrentUser, itemId: string, body: unknown) {
  const input = parseBody(closeSchema, body ?? {});
  const item = await one<Record<string, unknown>>(
    `select ri.id, ri.status, ri.request_line_id as "lineId", rl.request_id as "requestId"
       from request_item ri join request_line rl on rl.id = ri.request_line_id where ri.id = $1`,
    [itemId],
  );
  if (!item) throw new ApiError(404, 'Item not found.');
  if (!['approved', 'awaiting_quotation'].includes(String(item.status))) {
    throw new ApiError(400, 'Only an approved item that cannot be sourced can be closed as unavailable.');
  }
  await query(
    `update request_item set status = 'closed', closed_reason = 'unavailable', updated_at = now() where id = $1`,
    [itemId],
  );
  await addRequestHistory({
    requestId: String(item.requestId),
    lineId: String(item.lineId),
    itemId,
    event: 'ItemClosed',
    byStaffId: user.id,
    note: input.note || 'Closed as unavailable — no vendor could supply this item.',
  });
  await recomputeRequestStatus(String(item.requestId), user.id);
  return { ok: true };
}

/** While parked, the stock manager can send an item back for new quotes. */
export async function requoteItem(user: CurrentUser, itemId: string) {
  const item = await one<Record<string, unknown>>(
    `select ri.id, ri.status, ri.request_line_id as "lineId", rl.request_id as "requestId"
       from request_item ri join request_line rl on rl.id = ri.request_line_id where ri.id = $1`,
    [itemId],
  );
  if (!item) throw new ApiError(404, 'Item not found.');
  if (item.status !== 'parked') throw new ApiError(400, 'Only a parked item can go back for new quotations.');
  await withTransaction(async (tx) => {
    await tx.query(
      `update request_item set status = 'awaiting_quotation', review_due_at = null, updated_at = now() where id = $1`,
      [itemId],
    );
    await tx.query(`delete from quote_choice where request_line_id = $1`, [item.lineId]);
  });
  await addRequestHistory({
    requestId: String(item.requestId),
    lineId: String(item.lineId),
    itemId,
    event: 'QuoteRecorded',
    byStaffId: user.id,
    note: 'Parked item sent back for new vendor quotations; the previous choice was cleared.',
  });
  return { ok: true };
}

export async function stockSummary() {
  const row = await one<Record<string, unknown>>(
    `select
       (select count(*) from asset where status = 'available')::int as "available",
       (select count(*) from asset where status = 'assigned' and handover_status = 'awaiting_handover')::int as "awaitingHandover",
       (select count(*) from request_item where status = 'requested')::int as "awaitingCheck",
       (select count(*) from request_item where status = 'awaiting_quotation')::int as "awaitingQuote",
       (select count(*) from request_item where status = 'approved')::int as "awaitingPurchase",
       (select count(*) from request_item where status = 'purchased')::int as "awaitingIssue",
       (select count(*) from asset_movement where status = 'pending')::int as "pendingMovements",
       (select count(*) from disposal where status = 'pending')::int as "pendingDisposals"`,
  );
  return row;
}

/** Stock levels low enough for the stock manager to act on. */
export async function stockLevels() {
  const rows = await query<Record<string, unknown>>(
    `select t.id, t.name as "assetTypeName", t.category,
            c.name as "categoryName", cl.name as "assetClassName",
            count(a.id) filter (where a.status = 'available')::int as "available",
            count(a.id) filter (where a.status = 'assigned')::int as "assigned",
            count(a.id)::int as "total",
            (select count(*) from request_item ri join request_line rl on rl.id = ri.request_line_id
              where rl.asset_type_id = t.id and ri.status in ('requested','purchased'))::int as "demand"
       from asset_type t
       join asset_category c on c.id = t.category_id
       join asset_class cl on cl.id = c.class_id
       left join asset a on a.asset_type_id = t.id
      where t.active = true
      group by t.id, t.name, t.category, c.name, cl.name
      order by "available" asc, t.name`,
  );
  return {
    rows: rows.map((r) => ({ ...r, low: Number(r.available) === 0 && Number(r.demand) > 0 })),
  };
}

// ------------------------------------------------------------------
// Bundle forwarding
// ------------------------------------------------------------------

function roleText(roles: string | null): string {
  if (!roles) return 'Reviewer';
  return roles
    .split(',')
    .map((r) => ROLE_LABELS[r.trim() as Role] ?? r.trim())
    .join(', ');
}

type RequestBundleRow = {
  lineId: string;
  requestId: string;
  requestRef: string;
  requestStatus: string;
  assetTypeName: string;
  assetCategory: string;
  quantity: number;
  openCount: number;
  unitPrice: number;
  lineTotal: number;
};

type ItemBundleRow = {
  itemId: string;
  kind: 'item';
  requestRef: string;
  assetCategory: string;
  assetTypeName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

/**
 * The rows that make up a bundle, with the best known price for each line: the
 * chosen quotation, then the recorded purchase, then nothing (shown as 0).
 */
async function bundleRows(lineIds: string[]): Promise<RequestBundleRow[]> {
  if (!lineIds.length) return [];
  const rows = await query<Record<string, unknown>>(
    `select rl.id as "lineId", rl.quantity, r.id as "requestId", r.ref as "requestRef", r.status as "requestStatus",
            at.name as "assetTypeName", coalesce(c.name, at.category) as "assetCategory",
            (select count(*) from request_item ri where ri.request_line_id = rl.id and ri.status in ('requested','purchased'))::int as "openCount",
            coalesce(
              (select q.amount from quote_choice qc join quote q on q.id = qc.chosen_quote_id
                where qc.request_line_id = rl.id),
              (select p.cost from purchase p where p.request_line_id = rl.id order by p.recorded_at desc limit 1),
              0
            )::float8 as "costTotal"
       from request_line rl
       join request r on r.id = rl.request_id
       join asset_type at on at.id = rl.asset_type_id
       left join asset_category c on c.id = at.category_id
      where rl.id = any($1::uuid[])
      order by r.ref, at.name`,
    [lineIds],
  );
  if (rows.length !== lineIds.length) throw new ApiError(400, 'One of the chosen items is no longer available.');
  return rows.map((r) => {
    const quantity = Number(r.quantity);
    const costTotal = Number(r.costTotal);
    const unitPrice = quantity ? Math.round((costTotal / quantity) * 100) / 100 : 0;
    return {
      lineId: String(r.lineId),
      requestId: String(r.requestId),
      requestRef: String(r.requestRef),
      requestStatus: String(r.requestStatus),
      assetTypeName: String(r.assetTypeName),
      assetCategory: String(r.assetCategory ?? 'General'),
      quantity,
      openCount: Number(r.openCount),
      unitPrice,
      lineTotal: costTotal,
    };
  });
}

/**
 * The stock manager's own list of things to get. It is kept between bundles, so
 * next month's list starts from last month's and is edited rather than retyped.
 */
export async function listBundleItems() {
  const rows = await query<Record<string, unknown>>(
    `select i.id, i.name, coalesce(i.category, '') as category,
            i.unit_price::float8 as "unitPrice", i.quantity, i.note,
            i.created_at as "createdAt", i.updated_at as "updatedAt",
            s.name as "addedByName"
       from bundle_item i
       left join staff s on s.id = i.created_by
      order by lower(coalesce(i.category, '')), lower(i.name)`,
  );
  return { rows: rows.map((r) => ({ ...r, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt) })) };
}

const bundleItemSchema = z.object({
  name: z.string().trim().min(2, 'Name the item (at least 2 characters).').max(160),
  category: z.string().trim().max(80).optional().nullable(),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1.').max(999),
  unitPrice: z.coerce.number().min(0).max(100_000_000).default(0),
  note: z.string().trim().max(300).optional().nullable(),
});

function isDuplicateItem(error: unknown): boolean {
  return error instanceof Error && /duplicate key|unique/i.test(error.message);
}

/** Add one written item to the list. */
export async function createBundleItem(user: CurrentUser, body: unknown) {
  const input = parseBody(bundleItemSchema, body);
  try {
    await query(
      `insert into bundle_item (id, name, category, unit_price, quantity, note, created_by)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [uid(), input.name, input.category || null, input.unitPrice, input.quantity, input.note || null, user.id],
    );
  } catch (error) {
    if (isDuplicateItem(error)) {
      throw new ApiError(400, `"${input.name}" is already on the list — edit that row instead of adding it twice.`);
    }
    throw error;
  }
  return listBundleItems();
}

/** Edit the quantity or price of an item already written, or rename it. */
export async function updateBundleItem(itemId: string, body: unknown) {
  const input = parseBody(bundleItemSchema.partial(), body);
  const existing = await one<{ id: string }>(`select id from bundle_item where id = $1`, [itemId]);
  if (!existing) throw new ApiError(404, 'That list item no longer exists.');

  const fields: string[] = [];
  const values: unknown[] = [itemId];
  const set = (column: string, value: unknown) => {
    values.push(value);
    fields.push(`${column} = $${values.length}`);
  };
  if (input.name !== undefined) set('name', input.name);
  if (input.category !== undefined) set('category', input.category || null);
  if (input.quantity !== undefined) set('quantity', input.quantity);
  if (input.unitPrice !== undefined) set('unit_price', input.unitPrice);
  if (input.note !== undefined) set('note', input.note || null);
  if (!fields.length) return listBundleItems();

  try {
    await query(`update bundle_item set ${fields.join(', ')}, updated_at = now() where id = $1`, values);
  } catch (error) {
    if (isDuplicateItem(error)) {
      throw new ApiError(400, `Another list item is already called "${input.name}".`);
    }
    throw error;
  }
  return listBundleItems();
}

/** Take an item off the list. Bundles already forwarded keep their own copy. */
export async function deleteBundleItem(itemId: string) {
  const rows = await query<{ id: string }>(`delete from bundle_item where id = $1 returning id`, [itemId]);
  if (!rows.length) throw new ApiError(404, 'That list item no longer exists.');
  return listBundleItems();
}

/** Chosen list items, priced from what is written on them right now. */
async function bundleItemRows(itemIds: string[]): Promise<ItemBundleRow[]> {
  if (!itemIds.length) return [];
  const rows = await query<Record<string, unknown>>(
    `select id, name, coalesce(category, 'Purchase list') as category, quantity,
            unit_price::float8 as "unitPrice"
       from bundle_item
      where id = any($1::uuid[])
      order by lower(name)`,
    [itemIds],
  );
  if (rows.length !== new Set(itemIds).size) {
    throw new ApiError(400, 'One of the chosen list items no longer exists. Refresh the page and try again.');
  }
  return rows.map((r) => {
    const quantity = Number(r.quantity);
    const unitPrice = Number(r.unitPrice);
    return {
      itemId: String(r.id),
      kind: 'item' as const,
      requestRef: '—',
      assetCategory: String(r.category),
      assetTypeName: String(r.name),
      quantity,
      unitPrice,
      lineTotal: Math.round(quantity * unitPrice * 100) / 100,
    };
  });
}

export async function bundlePreview(lineIds: string[], itemIds: string[] = []) {
  const requestLines = await bundleRows(lineIds);
  const items = await bundleItemRows(itemIds);
  const blocking = requestLines.filter((l) => l.requestStatus !== 'in_progress' || l.openCount === 0);
  const lines = [...requestLines.map((l) => ({ ...l, kind: 'request' as const })), ...items];
  return {
    lines,
    subtotal: Math.round(lines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100,
    blocking: blocking.map((l) => l.requestRef),
  };
}

const bundleForwardSchema = z
  .object({
    lineIds: z.array(z.string().uuid()).max(50).default([]),
    itemIds: z.array(z.string().uuid()).max(50).default([]),
    recipientId: z.string().uuid({ message: 'Choose who receives the bundle.' }),
    operationalExpenses: z.coerce.number().min(0).max(10_000_000).default(0),
    note: z.string().trim().max(1000).optional().nullable(),
  })
  .refine((value) => value.lineIds.length + value.itemIds.length > 0, {
    message: 'Add at least one request line or list item to the bundle.',
    path: ['lineIds'],
  });

/** Send several request lines to a lead as one reviewed, priced bundle. */
export async function forwardBundle(user: CurrentUser, body: unknown) {
  const input = parseBody(bundleForwardSchema, body);
  const requestLines = await bundleRows([...new Set(input.lineIds)]);
  const itemLines = await bundleItemRows([...new Set(input.itemIds)]);
  const lines = [...requestLines, ...itemLines];
  const blocking = requestLines.filter((l) => l.requestStatus !== 'in_progress' || l.openCount === 0);
  if (blocking.length) {
    throw new ApiError(
      400,
      `Only items still being worked at the stock check can be bundled. Remove ${[...new Set(blocking.map((l) => l.requestRef))].join(', ')}.`,
    );
  }

  const recipient = await one<{ id: string; name: string; email: string; left_at: string | null; roles: string | null }>(
    `select s.id, s.name, s.email, s.left_at,
            (select string_agg(sr.role, ', ' order by sr.role) from staff_role sr
              where sr.staff_id = s.id and sr.role in ('team_lead','line_manager','administrator')) as roles
       from staff s where s.id = $1`,
    [input.recipientId],
  );
  if (!recipient) throw new ApiError(400, 'That recipient could not be found.');
  if (recipient.left_at) throw new ApiError(400, 'That recipient has left the organisation.');
  if (!recipient.roles) throw new ApiError(400, 'Choose a team lead, line manager or administrator.');

  const sender = await one<{ name: string; email: string; roles: string | null }>(
    `select s.name, s.email,
            (select string_agg(sr.role, ', ' order by sr.role) from staff_role sr where sr.staff_id = s.id) as roles
       from staff s where s.id = $1`,
    [user.id],
  );

  const ref = await nextBundleRef();
  const token = `BND-${new Date().getFullYear()}-${uid().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const id = uid();
  const subtotal = Math.round(lines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100;
  const operationalExpenses = Math.round(Number(input.operationalExpenses) * 100) / 100;
  const total = Math.round((subtotal + operationalExpenses) * 100) / 100;

  await withTransaction(async (tx) => {
    await tx.query(
      `insert into bundle_forward (id, ref, token, forwarded_by, recipient_id, note, operational_expenses, total)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, ref, token, user.id, recipient.id, input.note ?? null, operationalExpenses, total],
    );
    for (const line of requestLines) {
      await tx.query(
        `insert into bundle_forward_line (id, bundle_id, line_id, quantity, unit_price, line_total)
         values ($1,$2,$3,$4,$5,$6)`,
        [uid(), id, line.lineId, line.quantity, line.unitPrice, line.lineTotal],
      );
    }
    for (const item of itemLines) {
      await tx.query(
        `insert into bundle_forward_item (id, bundle_id, name, category, quantity, unit_price, line_total)
         values ($1,$2,$3,$4,$5,$6,$7)`,
        [uid(), id, item.assetTypeName, item.assetCategory, item.quantity, item.unitPrice, item.lineTotal],
      );
    }
  });

  for (const requestId of [...new Set(requestLines.map((l) => l.requestId))]) {
    await addRequestHistory({
      requestId,
      event: 'BundleForwarded',
      byStaffId: user.id,
      note:
        `${ref} — ${requestLines.filter((l) => l.requestId === requestId).length} item line(s) forwarded to ` +
        `${recipient.name} (${roleText(recipient.roles)}) as a stock bundle. Tracking ${token}.`,
    });
  }

  const viewUrl = appUrl(`/bundles?bundle=${id}`);
  const documentLines: BundleDocumentLine[] = lines.map((l) => ({
    requestRef: l.requestRef,
    assetCategory: l.assetCategory,
    assetTypeName: l.assetTypeName,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    lineTotal: l.lineTotal,
  }));
  const pdf = await buildBundlePdf({
    ref,
    token,
    createdAt: new Date(),
    forwardedByName: sender?.name ?? user.name,
    forwardedByRole: roleText(sender?.roles ?? user.roles.join(',')),
    forwardedByEmail: sender?.email ?? '',
    recipientName: recipient.name,
    recipientRole: roleText(recipient.roles),
    recipientEmail: recipient.email,
    note: input.note ?? null,
    operationalExpenses,
    lines: documentLines,
    viewUrl,
  });

  for (const to of await emailsForStaff([recipient.id])) {
    void sendMail({
      to,
      subject: `${ref} — stock bundle from ${sender?.name ?? user.name}`,
      body: mailBody([
        `${sender?.name ?? user.name} forwarded a bundle with ${lines.length} line(s): ` +
          `${requestLines.length} from requests and ${itemLines.length} from the purchase list.`,
        `Bundle reference: ${ref}`,
        `Tracking reference: ${token}`,
        `Bundle total: NGN ${total.toLocaleString()} (items ${subtotal.toLocaleString()} + operational expenses ${operationalExpenses.toLocaleString()}).`,
        input.note ? `Note: ${input.note}` : '',
        'The bundle document is attached. Sign in to review it in the system:',
        viewUrl,
      ]),
      attachments: [{ filename: `${ref}-bundle.pdf`, content: pdf }],
      dedupeKey: `bundle:${id}:sent:${recipient.id}`,
    });
  }

  return getBundle(id);
}

export async function listBundles() {
  const rows = await query<Record<string, unknown>>(
    `select b.id, b.ref, b.token, b.total::float8 as total, b.operational_expenses::float8 as "operationalExpenses",
            b.note, b.created_at as "createdAt",
            fs.name as "forwardedByName", ts.name as "recipientName",
            ((select count(*) from bundle_forward_line l where l.bundle_id = b.id)
             + (select count(*) from bundle_forward_item i where i.bundle_id = b.id))::int as "lineCount"
       from bundle_forward b
       join staff fs on fs.id = b.forwarded_by
       join staff ts on ts.id = b.recipient_id
      order by b.created_at desc
      limit 25`,
  );
  return { rows: rows.map((r) => ({ ...r, createdAt: iso(r.createdAt) })) };
}

export async function getBundle(bundleId: string) {
  const bundle = await one<{
    id: string;
    ref: string;
    token: string;
    total: number;
    operationalExpenses: number;
    note: string | null;
    createdAt: unknown;
    forwardedByName: string;
    forwardedByEmail: string;
    forwardedByRoles: string | null;
    recipientName: string;
    recipientEmail: string;
    recipientRoles: string | null;
  }>(
    `select b.id, b.ref, b.token, b.total::float8 as total, b.operational_expenses::float8 as "operationalExpenses",
            b.note, b.created_at as "createdAt",
            fs.name as "forwardedByName", fs.email as "forwardedByEmail",
            (select string_agg(sr.role, ', ' order by sr.role) from staff_role sr where sr.staff_id = fs.id) as "forwardedByRoles",
            ts.name as "recipientName", ts.email as "recipientEmail",
            (select string_agg(sr.role, ', ' order by sr.role) from staff_role sr where sr.staff_id = ts.id) as "recipientRoles"
       from bundle_forward b
       join staff fs on fs.id = b.forwarded_by
       join staff ts on ts.id = b.recipient_id
      where b.id = $1`,
    [bundleId],
  );
  if (!bundle) throw new ApiError(404, 'Bundle not found.');
  const requestLines = await query<Record<string, unknown>>(
    `select l.id, l.quantity, l.unit_price::float8 as "unitPrice", l.line_total::float8 as "lineTotal",
            r.id as "requestId", r.ref as "requestRef",
            at.name as "assetTypeName", coalesce(c.name, at.category) as "assetCategory"
       from bundle_forward_line l
       join request_line rl on rl.id = l.line_id
       join request r on r.id = rl.request_id
       join asset_type at on at.id = rl.asset_type_id
       left join asset_category c on c.id = at.category_id
      where l.bundle_id = $1
      order by r.ref, at.name`,
    [bundleId],
  );
  const itemLines = await query<Record<string, unknown>>(
    `select i.id, i.quantity, i.unit_price::float8 as "unitPrice", i.line_total::float8 as "lineTotal",
            '—'::text as "requestRef", i.name as "assetTypeName",
            coalesce(i.category, 'Purchase list') as "assetCategory"
       from bundle_forward_item i
      where i.bundle_id = $1
      order by lower(i.name)`,
    [bundleId],
  );
  return {
    bundle: {
      ...bundle,
      createdAt: iso(bundle.createdAt),
      forwardedByRole: roleText(bundle.forwardedByRoles),
      recipientRole: roleText(bundle.recipientRoles),
    },
    lines: [
      ...requestLines.map((l) => ({
        id: String(l.id),
        kind: 'request' as const,
        requestRef: String(l.requestRef),
        assetCategory: String(l.assetCategory),
        assetTypeName: String(l.assetTypeName),
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        lineTotal: Number(l.lineTotal),
      })),
      ...itemLines.map((l) => ({
        id: String(l.id),
        kind: 'item' as const,
        requestRef: String(l.requestRef),
        assetCategory: String(l.assetCategory),
        assetTypeName: String(l.assetTypeName),
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        lineTotal: Number(l.lineTotal),
      })),
    ],
  };
}

/** The generated PDF, rebuilt from the stored bundle so it can be re-downloaded. */
export async function bundlePdf(bundleId: string): Promise<{ filename: string; buffer: Buffer }> {
  const { bundle, lines } = await getBundle(bundleId);
  const viewUrl = appUrl(`/bundles?bundle=${bundleId}`);
  const buffer = await buildBundlePdf({
    ref: String(bundle.ref),
    token: String(bundle.token),
    createdAt: new Date(String(bundle.createdAt)),
    forwardedByName: String(bundle.forwardedByName),
    forwardedByRole: String(bundle.forwardedByRole),
    forwardedByEmail: String(bundle.forwardedByEmail),
    recipientName: String(bundle.recipientName),
    recipientRole: String(bundle.recipientRole),
    recipientEmail: String(bundle.recipientEmail),
    note: (bundle.note as string | null) ?? null,
    operationalExpenses: Number(bundle.operationalExpenses),
    lines: lines.map((l) => ({
      requestRef: String(l.requestRef),
      assetCategory: String(l.assetCategory),
      assetTypeName: String(l.assetTypeName),
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      lineTotal: Number(l.lineTotal),
    })),
    viewUrl,
  });
  return { filename: `${bundle.ref}-bundle.pdf`, buffer };
}
