import { z } from 'zod';
import { one, query } from '../db/index.js';
import { ApiError, parseBody } from '../lib/http.js';
import type { CurrentUser } from '../lib/auth.js';
import { iso, uid } from '../lib/repo.js';

/**
 * Vendor Master List.
 *
 * One vendor record is shared by quotations and purchases. Deactivating a vendor
 * keeps it on historical records but removes it from every "choose a vendor"
 * list, so nobody can start new work with a retired supplier.
 */
export const vendorSchema = z.object({
  name: z.string().trim().min(2, 'Enter the vendor name.').max(160),
  code: z.string().trim().min(1, 'Enter a vendor code.').max(40),
  contactName: z.string().trim().max(120).optional().nullable(),
  email: z
    .string()
    .trim()
    .max(200)
    .email('Enter a valid vendor email address.')
    .optional()
    .nullable()
    .or(z.literal('')),
  phone: z.string().trim().max(40).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  category: z.string().trim().max(120).optional().nullable(),
  taxId: z.string().trim().max(120).optional().nullable(),
  status: z.enum(['active', 'inactive']).default('active'),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export async function listVendors(includeInactive = true) {
  const rows = await query<Record<string, unknown>>(
    `select v.id, v.name, v.code, v.contact_name as "contactName", v.email, v.phone, v.address,
            v.category, v.tax_id as "taxId", v.status, v.notes,
            v.created_at as "createdAt", v.updated_at as "updatedAt",
            (select count(*) from quote q where q.vendor_id = v.id)::int as "quoteCount",
            (select count(*) from purchase p where p.vendor_id = v.id)::int as "purchaseCount"
       from vendor v
      ${includeInactive ? '' : `where v.status = 'active'`}
      order by v.status, lower(v.name)`,
  );
  return {
    rows: rows.map((r) => ({ ...r, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt) })),
  };
}

/** Active vendors only: the list used by quotation and purchase forms. */
export async function activeVendors() {
  return listVendors(false);
}

/** Text comparison that ignores case, spacing and punctuation, to catch duplicates. */
function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export async function createVendor(user: CurrentUser, body: unknown) {
  const input = parseBody(vendorSchema, body);
  const existing = await query<{ id: string; name: string; code: string }>(
    `select id, name, code from vendor`,
  );
  const clash = existing.find(
    (v) => normalise(v.name) === normalise(input.name) || normalise(v.code) === normalise(input.code),
  );
  if (clash) {
    throw new ApiError(409, `${clash.name} already uses that name or code (${clash.code}). Edit the existing vendor instead.`);
  }
  const id = uid();
  await query(
    `insert into vendor (id, name, code, contact_name, email, phone, address, category, tax_id, status, notes, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id,
      input.name,
      input.code,
      input.contactName ?? null,
      input.email ? input.email : null,
      input.phone ?? null,
      input.address ?? null,
      input.category ?? null,
      input.taxId ?? null,
      input.status,
      input.notes ?? null,
      user.id,
    ],
  );
  return one(`select id, name, code, status from vendor where id = $1`, [id]);
}

export async function updateVendor(vendorId: string, body: unknown) {
  const input = parseBody(vendorSchema.partial(), body);
  const current = await one<{ id: string; name: string; code: string }>(
    `select id, name, code from vendor where id = $1`,
    [vendorId],
  );
  if (!current) throw new ApiError(404, 'Vendor not found.');

  if (input.name || input.code) {
    const others = await query<{ id: string; name: string; code: string }>(
      `select id, name, code from vendor where id <> $1`,
      [vendorId],
    );
    const name = input.name ?? current.name;
    const code = input.code ?? current.code;
    const clash = others.find(
      (v) => normalise(v.name) === normalise(name) || normalise(v.code) === normalise(code),
    );
    if (clash) throw new ApiError(409, `${clash.name} already uses that name or code (${clash.code}).`);
  }

  await query(
    `update vendor set
       name = coalesce($2, name),
       code = coalesce($3, code),
       contact_name = coalesce($4, contact_name),
       email = coalesce($5, email),
       phone = coalesce($6, phone),
       address = coalesce($7, address),
       category = coalesce($8, category),
       tax_id = coalesce($9, tax_id),
       status = coalesce($10, status),
       notes = coalesce($11, notes),
       updated_at = now()
     where id = $1`,
    [
      vendorId,
      input.name ?? null,
      input.code ?? null,
      input.contactName ?? null,
      input.email === '' ? null : input.email ?? null,
      input.phone ?? null,
      input.address ?? null,
      input.category ?? null,
      input.taxId ?? null,
      input.status ?? null,
      input.notes ?? null,
    ],
  );
  return one(
    `select id, name, code, contact_name as "contactName", email, phone, address, category,
            tax_id as "taxId", status, notes, updated_at as "updatedAt" from vendor where id = $1`,
    [vendorId],
  );
}

export async function setVendorStatus(vendorId: string, body: unknown) {
  const input = parseBody(z.object({ status: z.enum(['active', 'inactive']) }), body);
  const current = await one<{ id: string }>(`select id from vendor where id = $1`, [vendorId]);
  if (!current) throw new ApiError(404, 'Vendor not found.');
  await query(`update vendor set status = $2, updated_at = now() where id = $1`, [vendorId, input.status]);
  return one(`select id, name, code, status from vendor where id = $1`, [vendorId]);
}

/** Validate the vendor chosen for a new quotation or purchase. */
export async function requireActiveVendor(vendorId: string) {
  const vendor = await one<{ id: string; name: string; code: string; status: string }>(
    `select id, name, code, status from vendor where id = $1`,
    [vendorId],
  );
  if (!vendor) throw new ApiError(400, 'Choose a vendor from the Vendor Master List.');
  if (vendor.status !== 'active') {
    throw new ApiError(400, `${vendor.name} is inactive and cannot be used for new purchasing activity.`);
  }
  return vendor;
}

/** Vendor history for the detail drawer: every quotation and purchase on record. */
export async function vendorHistory(vendorId: string) {
  const vendor = await one<Record<string, unknown>>(
    `select id, name, code, contact_name as "contactName", email, phone, address, category,
            tax_id as "taxId", status, notes, created_at as "createdAt", updated_at as "updatedAt"
       from vendor where id = $1`,
    [vendorId],
  );
  if (!vendor) throw new ApiError(404, 'Vendor not found.');
  const quotes = await query<Record<string, unknown>>(
    `select q.id, q.amount::float8 as amount, q.recorded_at as "recordedAt", q.reference,
            r.ref, rl.id as "lineId", at.name as "assetTypeName"
       from quote q
       join request_line rl on rl.id = q.request_line_id
       join request r on r.id = rl.request_id
       join asset_type at on at.id = rl.asset_type_id
      where q.vendor_id = $1
      order by q.recorded_at desc`,
    [vendorId],
  );
  const purchases = await query<Record<string, unknown>>(
    `select p.id, p.cost::float8 as cost, p.recorded_at as "recordedAt", r.ref, at.name as "assetTypeName"
       from purchase p
       join request_line rl on rl.id = p.request_line_id
       join request r on r.id = rl.request_id
       join asset_type at on at.id = rl.asset_type_id
      where p.vendor_id = $1
      order by p.recorded_at desc`,
    [vendorId],
  );
  return {
    vendor: { ...vendor, createdAt: iso(vendor.createdAt), updatedAt: iso(vendor.updatedAt) },
    quotes: quotes.map((q) => ({ ...q, recordedAt: iso(q.recordedAt) })),
    purchases: purchases.map((p) => ({ ...p, recordedAt: iso(p.recordedAt) })),
  };
}
