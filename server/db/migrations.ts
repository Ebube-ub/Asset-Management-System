import { exec, one, query } from './index.js';

/**
 * Incremental, non-destructive migrations for databases created by Release 1.
 *
 * schema.sql only runs `create table if not exists`, so tables that already
 * exist keep their original columns and constraints. Everything that changes an
 * existing table lives here, is applied exactly once (tracked in _migration) and
 * never drops a row.
 */
type Migration = { id: string; sql: string };

const migrations: Migration[] = [
  {
    // Return-for-editing and category-level approval need two new request states.
    id: '2026-11-27-request-status',
    sql: `
      alter table request drop constraint if exists request_status_check;
      alter table request add constraint request_status_check
        check (status in ('raised','under_review','returned','awaiting_approval','rejected',
                          'in_progress','fulfilled','partly_fulfilled','closed','cancelled'));
    `,
  },
  {
    // Return-for-editing audit trail and the group-request marker.
    id: '2026-11-27-request-return-columns',
    sql: `
      alter table request add column if not exists is_group boolean not null default false;
      alter table request add column if not exists returned_by uuid references staff(id);
      alter table request add column if not exists returned_at timestamptz;
      alter table request add column if not exists return_reason text;
      alter table request add column if not exists resubmitted_at timestamptz;
    `,
  },
  {
    // Each unit on a group request can be addressed to a different person.
    id: '2026-11-27-request-item-recipient',
    sql: `alter table request_item add column if not exists recipient_staff_id uuid references staff(id);`,
  },
  {
    // Asset configuration: category link, hierarchy restriction, photo, handover.
    id: '2026-11-27-asset-configuration',
    sql: `
      alter table asset_type add column if not exists category_id uuid references asset_category(id);
      alter table asset add column if not exists photo_url text;
      alter table asset add column if not exists handover_status text;
      alter table asset drop constraint if exists asset_handover_status_check;
      alter table asset add constraint asset_handover_status_check
        check (handover_status in ('awaiting_handover','handed_over','collected','in_use','returned'));
      alter table purchase add column if not exists photo_url text;
    `,
  },
  {
    // Give every asset type a real category row, reusing the text it already had.
    id: '2026-11-27-backfill-categories',
    sql: `
      insert into asset_category (id, name, description)
      select gen_random_uuid(), c.name, null
        from (select distinct coalesce(nullif(trim(category), ''), 'General') as name from asset_type) c
       where not exists (select 1 from asset_category ac where lower(ac.name) = lower(c.name));

      update asset_type t
         set category_id = c.id
        from asset_category c
       where t.category_id is null and lower(c.name) = lower(coalesce(nullif(trim(t.category), ''), 'General'));
    `,
  },
  {
    // Approval levels that already exist in the business: air conditioners need
    // a head-of-department level sign-off, IT equipment is cleared by the line.
    id: '2026-11-27-seed-approval-defaults',
    sql: `
      update asset_category set approval_role = 'line_manager', min_request_role = null
       where name in ('IT Equipment', 'Furniture') and approval_role is null;
      update asset_category set approval_role = 'line_manager', min_request_role = 'line_manager'
       where name = 'Facilities Equipment' and approval_role is null;
      update asset_category set approval_role = 'line_manager'
       where approval_role is null and name not in ('Facilities Equipment');
    `,
  },
  {
    // Seed the common attributes so a laptop and an air conditioner capture
    // different fields straight away. Administrators can edit every one.
    id: '2026-11-27-seed-attributes',
    sql: `
      insert into asset_attribute (id, asset_type_id, key, label, field_type, options, required, position)
      select gen_random_uuid(), t.id, a.key, a.label, a.field_type, a.options, a.required, a.position
        from asset_type t
        join (
          select 'brand' as key, 'Brand' as label, 'text' as field_type, '{}'::text[] as options, true as required, 1 as position
          union all select 'model', 'Model', 'text', '{}'::text[], true, 2
          union all select 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 3
          union all select 'processor', 'Processor', 'text', '{}'::text[], false, 4
          union all select 'ram', 'RAM', 'text', '{}'::text[], false, 5
          union all select 'storage', 'Storage', 'text', '{}'::text[], false, 6
          union all select 'warranty', 'Warranty', 'text', '{}'::text[], false, 7
        ) a on lower(t.name) like '%laptop%'
       where not exists (select 1 from asset_attribute x where x.asset_type_id = t.id and x.key = a.key);

      insert into asset_attribute (id, asset_type_id, key, label, field_type, options, required, position)
      select gen_random_uuid(), t.id, a.key, a.label, a.field_type, a.options, a.required, a.position
        from asset_type t
        join (
          select 'brand' as key, 'Brand' as label, 'text' as field_type, '{}'::text[] as options, true as required, 1 as position
          union all select 'model', 'Model', 'text', '{}'::text[], true, 2
          union all select 'capacity', 'Capacity', 'text', '{}'::text[], false, 3
          union all select 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 4
          union all select 'installation_location', 'Installation location', 'text', '{}'::text[], false, 5
        ) a on lower(t.name) like '%air condition%'
       where not exists (select 1 from asset_attribute x where x.asset_type_id = t.id and x.key = a.key);

      insert into asset_attribute (id, asset_type_id, key, label, field_type, options, required, position)
      select gen_random_uuid(), t.id, 'brand', 'Brand', 'text', '{}'::text[], false, 1
        from asset_type t
       where not exists (select 1 from asset_attribute x where x.asset_type_id = t.id)
         and not exists (select 1 from asset_attribute y where y.asset_type_id = t.id);
    `,
  },
  {
    // Give the remaining seeded types fields that suit them rather than a single
    // "Brand". Only missing keys are added, so edits made in Asset Configuration win.
    id: '2026-11-27-seed-attributes-more',
    sql: `
      insert into asset_attribute (id, asset_type_id, key, label, field_type, options, required, position)
      select gen_random_uuid(), t.id, a.key, a.label, a.field_type, a.options, a.required, a.position
        from asset_type t
        join (values
          ('monitor', 'size', 'Screen size', 'text', '{}'::text[], false, 2),
          ('monitor', 'panel', 'Panel type', 'select', array['IPS','VA','TN','OLED'], false, 3),
          ('monitor', 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 4),
          ('monitor', 'warranty', 'Warranty', 'text', '{}'::text[], false, 5),
          ('ip phone', 'model', 'Model', 'text', '{}'::text[], true, 2),
          ('ip phone', 'extension', 'Extension', 'text', '{}'::text[], false, 3),
          ('ip phone', 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 4),
          ('switch', 'model', 'Model', 'text', '{}'::text[], true, 2),
          ('switch', 'ports', 'Ports', 'number', '{}'::text[], false, 3),
          ('switch', 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 4),
          ('switch', 'warranty', 'Warranty', 'text', '{}'::text[], false, 5),
          ('chair', 'material', 'Material', 'select', array['Mesh','Fabric','Leather'], false, 2),
          ('chair', 'colour', 'Colour', 'text', '{}'::text[], false, 3),
          ('chair', 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 4),
          ('chair', 'condition', 'Condition', 'select', array['New','Good','Fair','Poor'], false, 5),
          ('desk', 'size', 'Size', 'text', '{}'::text[], false, 2),
          ('desk', 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 3),
          ('desk', 'condition', 'Condition', 'select', array['New','Good','Fair','Poor'], false, 4),
          ('projector', 'model', 'Model', 'text', '{}'::text[], true, 2),
          ('projector', 'resolution', 'Resolution', 'text', '{}'::text[], false, 3),
          ('projector', 'ownership', 'Ownership', 'select', array['Owned','Leased','Donated'], true, 4),
          ('projector', 'warranty', 'Warranty', 'text', '{}'::text[], false, 5)
        ) as a(pattern, key, label, field_type, options, required, position)
          on lower(t.name) like '%' || a.pattern || '%'
       where not exists (select 1 from asset_attribute x where x.asset_type_id = t.id and x.key = a.key);
    `,
  },
  {
    // Asset Class becomes the top of the configuration hierarchy. Approval rules
    // can be set at class, category or type level; the most specific one wins.
    id: '2026-11-28-asset-class',
    sql: `
      create table if not exists asset_class (
        id uuid primary key,
        name text not null unique,
        description text,
        approval_role text check (approval_role in ('team_lead','line_manager','stock_manager','financial_executive','administrator')),
        approval_stage integer not null default 1,
        min_request_role text check (min_request_role in ('team_lead','line_manager','stock_manager','financial_executive','administrator')),
        active boolean not null default true,
        created_at timestamptz not null default now()
      );
      alter table asset_category add column if not exists class_id uuid references asset_class(id);
      alter table asset_type add column if not exists approval_role text;
      alter table asset_type add column if not exists approval_stage integer;
      alter table asset_type add column if not exists min_request_role text;
      create index if not exists asset_category_class_idx on asset_category(class_id);
      create index if not exists asset_type_category_idx on asset_type(category_id);
    `,
  },
  {
    // Place every existing category under a class without touching its rows, then
    // make the hierarchy mandatory. Existing assets and requests keep their type.
    id: '2026-11-28-asset-class-backfill',
    sql: `
      insert into asset_class (id, name, description)
      select gen_random_uuid(), v.name, v.description
        from (values
          ('IT Equipment', 'Computers, peripherals, networking and communications equipment.'),
          ('Office Equipment', 'General office machinery and presentation equipment.'),
          ('Furniture', 'Desks, seating and other workplace furniture.'),
          ('Facilities Equipment', 'Building services equipment such as air conditioning and power.'),
          ('Vehicles', 'Company vehicles and mobile plant.')
        ) as v(name, description)
       where not exists (select 1 from asset_class c where lower(c.name) = lower(v.name));

      update asset_category c
         set class_id = cl.id
        from asset_class cl
       where c.class_id is null
         and cl.name = case
           when lower(c.name) in ('it equipment','av equipment','computing devices','networking equipment') then 'IT Equipment'
           when lower(c.name) in ('furniture','office seating','desks and tables') then 'Furniture'
           when lower(c.name) in ('facilities','facilities equipment','air conditioning') then 'Facilities Equipment'
           when lower(c.name) = 'vehicles' then 'Vehicles'
           else 'Office Equipment'
         end;

      update asset_category
         set class_id = (select id from asset_class where name = 'Office Equipment')
       where class_id is null;

      -- Anything still without a category needs a home before the column is enforced.
      insert into asset_category (id, class_id, name, description)
      select gen_random_uuid(), (select id from asset_class where name = 'Office Equipment'),
             'Unclassified', 'Types migrated from the earlier flat configuration.'
       where exists (select 1 from asset_type where category_id is null)
         and not exists (select 1 from asset_category where name = 'Unclassified');

      update asset_type
         set category_id = (select id from asset_category where name = 'Unclassified')
       where category_id is null;

      alter table asset_category alter column class_id set not null;
      alter table asset_type alter column category_id set not null;
    `,
  },
  {
    // Requests gain a processor and a structured impact area; forwarding gets
    // its own audit table so every forward carries a unique tracking reference.
    id: '2026-12-01-request-processor-forwarding',
    sql: `
      alter table request add column if not exists processor_id uuid references staff(id);
      alter table request add column if not exists processor_assigned_by uuid references staff(id);
      alter table request add column if not exists processor_assigned_at timestamptz;
      alter table request add column if not exists impact_area text;

      create table if not exists request_forward (
        id uuid primary key,
        request_id uuid not null references request(id) on delete cascade,
        token text not null unique,
        from_staff_id uuid not null references staff(id),
        to_staff_id uuid not null references staff(id),
        note text,
        created_at timestamptz not null default now()
      );
      create index if not exists request_forward_request_idx on request_forward(request_id);
      create index if not exists request_forward_token_idx on request_forward(token);
    `,
  },
  {
    // Vendor master list, linked from quotations and purchases so history keeps
    // the vendor even when the record is later deactivated.
    id: '2026-12-01-vendor-master-list',
    sql: `
      create table if not exists vendor (
        id uuid primary key,
        name text not null,
        code text not null,
        contact_name text,
        email text,
        phone text,
        address text,
        category text,
        tax_id text,
        status text not null default 'active' check (status in ('active','inactive')),
        notes text,
        created_by uuid references staff(id),
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create unique index if not exists vendor_code_unique on vendor (lower(code));
      create unique index if not exists vendor_name_unique on vendor (lower(name));

      alter table quote add column if not exists vendor_id uuid references vendor(id);
      alter table quote add column if not exists reference text;
      alter table quote add column if not exists quoted_at date;
      alter table quote add column if not exists valid_until date;
      alter table purchase add column if not exists vendor_id uuid references vendor(id);
    `,
  },
  {
    // A stock manager can forward several request lines together as one bundle.
    id: '2026-12-01-bundle-forwarding',
    sql: `
      create table if not exists bundle_forward (
        id uuid primary key,
        ref text not null unique,
        token text not null unique,
        forwarded_by uuid not null references staff(id),
        recipient_id uuid not null references staff(id),
        note text,
        operational_expenses numeric(14,2) not null default 0,
        total numeric(14,2) not null default 0,
        created_at timestamptz not null default now()
      );
      create sequence if not exists bundle_ref_seq;
      create table if not exists bundle_forward_line (
        id uuid primary key,
        bundle_id uuid not null references bundle_forward(id) on delete cascade,
        line_id uuid not null references request_line(id),
        quantity integer not null,
        unit_price numeric(14,2) not null default 0,
        line_total numeric(14,2) not null default 0
      );
      create index if not exists bundle_forward_line_bundle_idx on bundle_forward_line(bundle_id);
    `,
  },
  {
    // The stock manager writes her own list of things to get, so the next bundle
    // starts from what was written last time instead of from approved requests
    // only. A forwarded bundle keeps a snapshot of the rows it carried.
    id: '2026-12-01-bundle-item-list',
    sql: `
      create table if not exists bundle_item (
        id uuid primary key,
        name text not null,
        category text,
        unit_price numeric(14,2) not null default 0,
        quantity integer not null default 1,
        note text,
        created_by uuid references staff(id),
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create unique index if not exists bundle_item_name_key on bundle_item (lower(name));
      create table if not exists bundle_forward_item (
        id uuid primary key,
        bundle_id uuid not null references bundle_forward(id) on delete cascade,
        name text not null,
        category text,
        quantity integer not null,
        unit_price numeric(14,2) not null default 0,
        line_total numeric(14,2) not null default 0
      );
      create index if not exists bundle_forward_item_bundle_idx on bundle_forward_item(bundle_id);
    `,
  },
  {
    // Specs are chosen when the item is requested, so a laptop request carries
    // its processor instead of the request carrying a person to process it.
    id: '2026-12-02-request-line-specs',
    sql: `
      create table if not exists request_line_attribute (
        request_line_id uuid not null references request_line(id) on delete cascade,
        attribute_id uuid not null references asset_attribute(id),
        value text,
        primary key (request_line_id, attribute_id)
      );
      create index if not exists request_line_attribute_line_idx on request_line_attribute(request_line_id);

      -- A processor is a fixed choice, not free text, so it can be picked from
      -- a list when a laptop is requested.
      update asset_attribute
         set field_type = 'select',
             options = array['Intel Core i3','Intel Core i5','Intel Core i7','Intel Core i9',
                            'AMD Ryzen 5','AMD Ryzen 7','AMD Ryzen 9','Apple M2','Apple M3']
       where key = 'processor'
         and asset_type_id in (select id from asset_type where lower(name) like '%laptop%');
    `,
  },
  {
    // Asset IDs follow i4/<type code>/<number>, e.g. i4/LP/0001 for a laptop.
    // Each type keeps its own counter so codes never collide across types.
    id: '2026-12-02-asset-ref-codes',
    sql: `
      alter table asset_type add column if not exists ref_code text;

      with base as (
        select t.id,
               coalesce(
                 case when lower(t.name) like '%laptop%' then 'LP'
                      when lower(t.name) like '%monitor%' then 'MN'
                      when lower(t.name) like '%phone%' then 'PH'
                      when lower(t.name) like '%chair%' then 'CH'
                      when lower(t.name) like '%desk%' then 'DK'
                      when lower(t.name) like '%projector%' then 'PJ'
                      when lower(t.name) like '%conditioner%' then 'AC'
                      when lower(t.name) like '%switch%' then 'SW'
                 end,
                 nullif(upper(substr(regexp_replace(t.name, '[^A-Za-z0-9]', '', 'g'), 1, 4)), ''),
                 'GEN'
               ) as code
          from asset_type t
      ),
      ranked as (
        select id, code, row_number() over (partition by code order by id) as dup from base
      )
      update asset_type t
         set ref_code = case when r.dup = 1 then r.code else r.code || r.dup::text end
        from ranked r
       where t.id = r.id and t.ref_code is null;

      alter table asset_type alter column ref_code set not null;
      create unique index if not exists asset_type_ref_code_key on asset_type (ref_code);

      create table if not exists asset_ref_counter (
        asset_type_id uuid primary key references asset_type(id) on delete cascade,
        next integer not null default 1
      );

      -- Renumber the assets already on the register into the new scheme, in the
      -- order they were registered, so the sequence stays meaningful.
      with numbered as (
        select a.id, t.ref_code as code,
               row_number() over (partition by a.asset_type_id order by a.registered_at, a.id) as n
          from asset a join asset_type t on t.id = a.asset_type_id
      )
      update asset a
         set ref = 'i4/' || numbered.code || '/' || lpad(numbered.n::text, 4, '0')
        from numbered
       where a.id = numbered.id;

      insert into asset_ref_counter (asset_type_id, next)
      select asset_type_id, count(*) + 1 from asset group by asset_type_id
      on conflict (asset_type_id) do update set next = excluded.next;
    `,
  },
  {
    // A type is the kind of asset, not a chosen model. A request picks the kind
    // (Laptop, Monitor, Chair…) and the type's spec fields (Brand, Model, …)
    // say exactly which system is wanted, so the catalogue types lose the model
    // from their names.
    id: '2026-12-02-generic-asset-kinds',
    sql: `
      with kind_map(old_name, kind) as (
        values ('Dell Latitude 7440 Laptop','Laptop'),
               ('HP EliteDisplay E24 Monitor','Monitor'),
               ('Cisco 8841 IP Phone','IP Phone'),
               ('Herman Miller Aeron Chair','Office Chair'),
               ('Motion Standing Desk','Standing Desk'),
               ('Epson EB-L200 Projector','Projector'),
               ('Split Air Conditioner 1.5HP','Air Conditioner'),
               ('Cisco Catalyst 24-Port Switch','Network Switch')
      )
      update asset_type t
         set name = m.kind
        from kind_map m
       where t.name = m.old_name
         and not exists (select 1 from asset_type x where x.name = m.kind and x.id <> t.id);

      -- Assets already on the register keep the model they were bought as: it
      -- moves from the type name into the asset's own Brand/Model fields.
      with kind_map(old_name, kind, brand, model) as (
        values ('Dell Latitude 7440 Laptop','Laptop','Dell','Latitude 7440'),
               ('HP EliteDisplay E24 Monitor','Monitor','HP','EliteDisplay E24'),
               ('Cisco 8841 IP Phone','IP Phone','Cisco','8841'),
               ('Herman Miller Aeron Chair','Office Chair','Herman Miller',null),
               ('Motion Standing Desk','Standing Desk','Motion',null),
               ('Epson EB-L200 Projector','Projector','Epson','EB-L200'),
               ('Split Air Conditioner 1.5HP','Air Conditioner',null,'Split 1.5HP'),
               ('Cisco Catalyst 24-Port Switch','Network Switch','Cisco','Catalyst 24-Port')
      )
      insert into asset_attribute_value (asset_id, attribute_id, value)
      select a.id, at.id, case at.key when 'brand' then m.brand else m.model end
        from kind_map m
        join asset_type t on t.name = m.kind
        join asset a on a.asset_type_id = t.id
        join asset_attribute at on at.asset_type_id = t.id and at.key in ('brand','model')
       where not exists (select 1 from asset_type x where x.name = m.old_name)
         and case at.key when 'brand' then m.brand else m.model end is not null
      on conflict (asset_id, attribute_id) do nothing;
    `,
  },
];

export async function applyMigrations(): Promise<string[]> {
  const applied: string[] = [];
  for (const migration of migrations) {
    const done = await one<{ id: string }>(`select id from _migration where id = $1`, [migration.id]);
    if (done) continue;
    await exec(migration.sql);
    await query(`insert into _migration (id) values ($1) on conflict do nothing`, [migration.id]);
    applied.push(migration.id);
  }
  return applied;
}

