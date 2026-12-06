-- Migración 023 (corregida): Recepción transaccional de facturas de proveedor,
-- lotes de inventario con costo histórico inmutable, consumo FIFO real al completar
-- pago de pedidos, reposición exacta de lotes en anulación/reembolso y protección
-- de cancelación para compras que ingresaron existencias.
-- Aditiva e idempotente. No modifica migraciones anteriores (001-022).
-- Todas las funciones son SECURITY DEFINER con SET search_path = public y ejecutables solo por service_role.

-- ============================================================================
-- 1. Ampliación idempotente de public.purchases
-- ============================================================================
alter table public.purchases
  add column if not exists invoice_number text,
  add column if not exists invoice_date date,
  add column if not exists received_at timestamptz,
  add column if not exists received_by uuid references public.profiles(id),
  add column if not exists reception_idempotency_key text,
  add column if not exists reception_fingerprint text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'purchases_invoice_number_len_check'
      and conrelid = 'public.purchases'::regclass
  ) then
    alter table public.purchases
      add constraint purchases_invoice_number_len_check
      check (
        invoice_number is null
        or (char_length(trim(invoice_number)) >= 1 and char_length(trim(invoice_number)) <= 80)
      );
  end if;
end $$;

create unique index if not exists purchases_org_supplier_invoice_uidx
  on public.purchases (organization_id, supplier_id, lower(trim(invoice_number)))
  where invoice_number is not null and status <> 'cancelled'::public.purchase_status;

create unique index if not exists purchases_org_reception_idem_uidx
  on public.purchases (organization_id, reception_idempotency_key)
  where reception_idempotency_key is not null;

-- ============================================================================
-- 2. Nueva tabla public.purchase_items (histórico exacto de cada factura)
-- ============================================================================
create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  purchase_id uuid not null references public.purchases(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  sku_snapshot text not null,
  name_snapshot text not null,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  line_total numeric(14,2) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);

create unique index if not exists purchase_items_purchase_product_uidx
  on public.purchase_items (purchase_id, product_id);

create index if not exists purchase_items_org_purchase_idx
  on public.purchase_items (organization_id, purchase_id);

create index if not exists purchase_items_org_product_idx
  on public.purchase_items (organization_id, product_id);

alter table public.purchase_items enable row level security;

-- ============================================================================
-- 3. Nueva tabla public.inventory_lots (lotes con costo histórico inmutable)
-- ============================================================================
create table if not exists public.inventory_lots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  purchase_id uuid references public.purchases(id) on delete restrict,
  purchase_item_id uuid references public.purchase_items(id) on delete restrict,
  lot_code text not null,
  initial_quantity integer not null check (initial_quantity > 0),
  remaining_quantity integer not null check (remaining_quantity >= 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (remaining_quantity <= initial_quantity)
);

create unique index if not exists inventory_lots_org_lot_code_uidx
  on public.inventory_lots (organization_id, lot_code);

create index if not exists inventory_lots_org_product_received_idx
  on public.inventory_lots (organization_id, product_id, received_at asc, id asc);

create index if not exists inventory_lots_org_purchase_idx
  on public.inventory_lots (organization_id, purchase_id)
  where purchase_id is not null;

alter table public.inventory_lots enable row level security;

-- ============================================================================
-- 4. Ampliación de public.inventory_movements y tabla de asignaciones FIFO
-- ============================================================================
alter table public.inventory_movements
  add column if not exists lot_id uuid references public.inventory_lots(id) on delete restrict;

create index if not exists inventory_movements_org_lot_idx
  on public.inventory_movements (organization_id, lot_id)
  where lot_id is not null;

create table if not exists public.inventory_lot_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete restrict,
  order_item_id uuid not null references public.order_items(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  lot_id uuid references public.inventory_lots(id) on delete restrict,
  sale_movement_id uuid unique references public.inventory_movements(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  unit_cost_snapshot numeric(14,2) not null check (unit_cost_snapshot >= 0),
  restored_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists inventory_lot_allocations_item_lot_uidx
  on public.inventory_lot_allocations (order_item_id, lot_id)
  where lot_id is not null;

create unique index if not exists inventory_lot_allocations_item_legacy_uidx
  on public.inventory_lot_allocations (order_item_id)
  where lot_id is null;

create index if not exists inventory_lot_allocations_org_order_idx
  on public.inventory_lot_allocations (organization_id, order_id);

alter table public.inventory_lot_allocations enable row level security;

-- ============================================================================
-- 5. RPC transaccional: public.receive_supplier_invoice
-- ============================================================================
create or replace function public.receive_supplier_invoice(
  p_organization_id uuid,
  p_actor_id uuid,
  p_supplier_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_due_at timestamptz default null,
  p_note text default null,
  p_idempotency_key text default null,
  p_items jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  c_max_money constant numeric(14,2) := 999999999999.99;
  c_max_lines constant integer := 2000;
  c_max_qty constant integer := 1000000;
  v_actor public.profiles%rowtype;
  v_supplier public.suppliers%rowtype;
  v_clean_invoice text := nullif(trim(coalesce(p_invoice_number, '')), '');
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_clean_idem text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_now timestamptz := now();
  v_due_at timestamptz;
  v_fingerprint text;
  v_existing_purchase public.purchases%rowtype;
  v_existing_items_count integer := 0;
  v_existing_lots_count integer := 0;
  v_existing_units integer := 0;
  v_canonical_items jsonb := '[]'::jsonb;
  v_seen_skus text[] := array[]::text[];
  v_line record;
  v_sku text;
  v_qty integer;
  v_unit_cost numeric(14,2);
  v_line_total numeric(14,2);
  v_computed_total numeric(14,2) := 0;
  v_total_units integer := 0;
  v_items_count integer := 0;
  v_new_products_count integer := 0;
  v_restocked_count integer := 0;
  v_prod public.products%rowtype;
  v_balance public.inventory_balances%rowtype;
  v_has_lots boolean := false;
  v_cat_name text;
  v_cat_slug text;
  v_cat_id uuid;
  v_name text;
  v_desc text;
  v_retail_price numeric(14,2);
  v_wholesale_price numeric(14,2);
  v_wholesale_min integer;
  v_active boolean;
  v_prev_on_hand integer;
  v_prev_avg numeric(14,2);
  v_new_on_hand integer;
  v_new_avg numeric(14,2);
  v_purchase public.purchases%rowtype;
  v_purchase_item_id uuid;
  v_lot_id uuid;
  v_lot_code text;
begin
  -- 1. Validar parámetros obligatorios de cabecera
  if p_organization_id is null or p_actor_id is null or p_supplier_id is null or p_invoice_date is null then
    raise exception 'INVALID_INVOICE_PARAMS';
  end if;

  if v_clean_invoice is null or char_length(v_clean_invoice) < 1 or char_length(v_clean_invoice) > 80 then
    raise exception 'INVALID_INVOICE_NUMBER';
  end if;

  if v_clean_note is not null and char_length(v_clean_note) > 500 then
    raise exception 'INVALID_NOTE_LENGTH';
  end if;

  if p_due_at is not null and (p_due_at::date < p_invoice_date) then
    raise exception 'DUE_DATE_BEFORE_INVOICE_DATE';
  end if;

  if v_clean_idem is null or char_length(v_clean_idem) < 8 or char_length(v_clean_idem) > 120 then
    raise exception 'INVALID_IDEMPOTENCY_KEY';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_INVOICE_ITEMS';
  end if;

  if jsonb_array_length(p_items) > c_max_lines then
    raise exception 'TOO_MANY_INVOICE_ITEMS';
  end if;

  -- 2. Validar actor, organización y rol autorizado (owner, admin, operator)
  select pr.* into v_actor
  from public.profiles as pr
  where pr.id = p_actor_id
    and pr.organization_id = p_organization_id;

  if not found then
    raise exception 'ACTOR_NOT_IN_ORGANIZATION';
  end if;

  if not v_actor.active then
    raise exception 'ACTOR_INACTIVE';
  end if;

  if v_actor.role not in ('owner'::public.app_role, 'admin'::public.app_role, 'operator'::public.app_role) then
    raise exception 'INSUFFICIENT_ROLE';
  end if;

  -- 3. Validar proveedor perteneciente a la organización y activo
  select s.* into v_supplier
  from public.suppliers as s
  where s.id = p_supplier_id
    and s.organization_id = p_organization_id;

  if not found then
    raise exception 'SUPPLIER_NOT_FOUND';
  end if;

  if not v_supplier.active then
    raise exception 'SUPPLIER_INACTIVE';
  end if;

  -- 4. Resolver fecha de vencimiento antes de construir fingerprint
  if p_due_at is not null then
    v_due_at := p_due_at;
  elsif coalesce(v_supplier.payment_terms_days, 0) > 0 then
    v_due_at := (p_invoice_date::timestamptz + make_interval(days => v_supplier.payment_terms_days));
  else
    v_due_at := p_invoice_date::timestamptz;
  end if;

  -- 5. Validar TODAS las líneas ordenadas por SKU normalizado y construir payload canónico completo
  for v_line in
    select value as elem
    from jsonb_array_elements(p_items)
    order by upper(trim(coalesce(value ->> 'sku', ''))) asc
  loop
    if jsonb_typeof(v_line.elem) <> 'object' then
      raise exception 'INVALID_INVOICE_ITEMS';
    end if;

    v_sku := upper(trim(coalesce(v_line.elem ->> 'sku', '')));
    if char_length(v_sku) < 1 or char_length(v_sku) > 64 then
      raise exception 'INVALID_SKU';
    end if;

    if v_sku = any(v_seen_skus) then
      raise exception 'DUPLICATE_SKU_IN_INVOICE';
    end if;
    v_seen_skus := array_append(v_seen_skus, v_sku);

    begin
      v_qty := (v_line.elem ->> 'quantity')::integer;
    exception when others then
      raise exception 'INVALID_LINE_QUANTITY';
    end;
    if v_qty is null or v_qty <= 0 or v_qty > c_max_qty then
      raise exception 'INVALID_LINE_QUANTITY';
    end if;

    begin
      v_unit_cost := round((v_line.elem ->> 'unitCost')::numeric, 2);
    exception when others then
      raise exception 'INVALID_LINE_UNIT_COST';
    end;
    if v_unit_cost is null or v_unit_cost < 0 or v_unit_cost > c_max_money then
      raise exception 'INVALID_LINE_UNIT_COST';
    end if;

    if (v_qty::numeric * v_unit_cost) > c_max_money then
      raise exception 'INVOICE_TOTAL_EXCEEDS_LIMIT';
    end if;
    v_line_total := round(v_qty::numeric * v_unit_cost, 2);
    if (v_computed_total + v_line_total) > c_max_money then
      raise exception 'INVOICE_TOTAL_EXCEEDS_LIMIT';
    end if;
    v_computed_total := round(v_computed_total + v_line_total, 2);
    v_total_units := v_total_units + v_qty;
    v_items_count := v_items_count + 1;

    v_name := trim(coalesce(v_line.elem ->> 'name', ''));
    v_cat_name := trim(coalesce(v_line.elem ->> 'category', ''));
    v_desc := trim(coalesce(v_line.elem ->> 'description', ''));

    begin
      v_retail_price := round(coalesce((v_line.elem ->> 'retailPrice')::numeric, 0), 2);
      v_wholesale_price := round(coalesce((v_line.elem ->> 'wholesalePrice')::numeric, 0), 2);
      v_wholesale_min := coalesce((v_line.elem ->> 'wholesaleMinimum')::integer, 1);
    exception when others then
      raise exception 'INVALID_LINE_PRICE_PARAMS';
    end;

    if v_retail_price < 0 or v_retail_price > c_max_money
       or v_wholesale_price < 0 or v_wholesale_price > c_max_money
       or v_wholesale_min < 1 then
      raise exception 'INVALID_LINE_PRICE_PARAMS';
    end if;

    v_active := coalesce((v_line.elem ->> 'active')::boolean, true);

    v_canonical_items := v_canonical_items || jsonb_build_array(
      jsonb_build_object(
        'sku', v_sku,
        'quantity', v_qty,
        'unitCost', to_char(v_unit_cost, 'FM999999999990.00'),
        'name', v_name,
        'category', v_cat_name,
        'description', v_desc,
        'retailPrice', to_char(v_retail_price, 'FM999999999990.00'),
        'wholesalePrice', to_char(v_wholesale_price, 'FM999999999990.00'),
        'wholesaleMinimum', v_wholesale_min,
        'active', v_active
      )
    );
  end loop;

  v_fingerprint := encode(
    pg_catalog.sha256(
      convert_to(
        jsonb_build_object(
          'organizationId', lower(p_organization_id::text),
          'supplierId', lower(p_supplier_id::text),
          'invoiceNumber', lower(v_clean_invoice),
          'invoiceDate', p_invoice_date::text,
          'dueAt', coalesce(to_char(p_due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'auto'),
          'note', coalesce(v_clean_note, ''),
          'items', v_canonical_items
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  -- 6. Bloqueos transaccionales determinísticos (idempotencia + factura por proveedor)
  perform pg_advisory_xact_lock(
    hashtextextended('receive_idem:' || lower(p_organization_id::text) || ':' || v_clean_idem, 0)
  );
  perform pg_advisory_xact_lock(
    hashtextextended(
      'receive_inv:' || lower(p_organization_id::text) || ':' || lower(p_supplier_id::text) || ':' || lower(v_clean_invoice),
      0
    )
  );

  -- 7. Verificar replay idempotente
  select pu.* into v_existing_purchase
  from public.purchases as pu
  where pu.organization_id = p_organization_id
    and pu.reception_idempotency_key = v_clean_idem;

  if found then
    if coalesce(v_existing_purchase.reception_fingerprint, '') <> v_fingerprint then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT';
    end if;

    select
      count(*)::integer,
      coalesce(sum(pi.quantity), 0)::integer
    into v_existing_items_count, v_existing_units
    from public.purchase_items as pi
    where pi.purchase_id = v_existing_purchase.id
      and pi.organization_id = p_organization_id;

    select count(*)::integer
    into v_existing_lots_count
    from public.inventory_lots as il
    where il.purchase_id = v_existing_purchase.id
      and il.organization_id = p_organization_id;

    return jsonb_build_object(
      'purchaseId', v_existing_purchase.id,
      'supplierId', v_existing_purchase.supplier_id,
      'invoiceNumber', v_existing_purchase.invoice_number,
      'invoiceDate', v_existing_purchase.invoice_date,
      'dueAt', v_existing_purchase.due_at,
      'total', v_existing_purchase.total,
      'itemsCount', v_existing_items_count,
      'lotsCount', v_existing_lots_count,
      'totalUnits', v_existing_units,
      'newProductsCount', 0,
      'restockedProductsCount', v_existing_items_count,
      'idempotentReplay', true
    );
  end if;

  -- 8. Rechazar factura duplicada para el mismo proveedor y organización
  if exists (
    select 1
    from public.purchases as pu
    where pu.organization_id = p_organization_id
      and pu.supplier_id = p_supplier_id
      and pu.invoice_number is not null
      and lower(trim(pu.invoice_number)) = lower(v_clean_invoice)
      and pu.status <> 'cancelled'::public.purchase_status
  ) then
    raise exception 'DUPLICATE_SUPPLIER_INVOICE';
  end if;

  -- 9. Crear cabecera de compra / cuenta por pagar
  insert into public.purchases (
    organization_id,
    supplier_id,
    status,
    total,
    paid_total,
    purchased_at,
    due_at,
    note,
    invoice_number,
    invoice_date,
    received_at,
    received_by,
    reception_idempotency_key,
    reception_fingerprint,
    created_by,
    updated_at
  ) values (
    p_organization_id,
    p_supplier_id,
    'received'::public.purchase_status,
    v_computed_total,
    0,
    p_invoice_date::timestamptz,
    v_due_at,
    v_clean_note,
    v_clean_invoice,
    p_invoice_date,
    v_now,
    p_actor_id,
    v_clean_idem,
    v_fingerprint,
    p_actor_id,
    v_now
  ) returning * into v_purchase;

  -- 10. Procesar líneas ordenadas por SKU
  for v_line in
    select value as elem
    from jsonb_array_elements(p_items)
    order by upper(trim(coalesce(value ->> 'sku', ''))) asc
  loop
    v_sku := upper(trim(coalesce(v_line.elem ->> 'sku', '')));
    v_qty := (v_line.elem ->> 'quantity')::integer;
    v_unit_cost := round((v_line.elem ->> 'unitCost')::numeric, 2);
    v_line_total := round(v_qty::numeric * v_unit_cost, 2);

    select p.* into v_prod
    from public.products as p
    where p.organization_id = p_organization_id
      and upper(p.sku) = v_sku
    for update;

    if found then
      select ib.* into v_balance
      from public.inventory_balances as ib
      where ib.product_id = v_prod.id
        and ib.organization_id = p_organization_id
      for update;

      if not found then
        insert into public.inventory_balances (
          product_id,
          organization_id,
          on_hand,
          reserved,
          average_cost,
          updated_at
        ) values (
          v_prod.id,
          p_organization_id,
          0,
          0,
          coalesce(v_prod.cost, 0),
          v_now
        ) returning * into v_balance;
      end if;

      -- Costo base de unidades anteriores:
      -- Si ya existen lotes reales en inventory_lots, usa inventory_balances.average_cost;
      -- si todavía no hay lotes, usa products.cost como fuente histórica vigente.
      select exists (
        select 1
        from public.inventory_lots as il
        where il.organization_id = p_organization_id
          and il.product_id = v_prod.id
      ) into v_has_lots;

      v_prev_on_hand := coalesce(v_balance.on_hand, 0);
      v_new_on_hand := v_prev_on_hand + v_qty;

      if v_prev_on_hand <= 0 then
        v_new_avg := v_unit_cost;
      else
        if v_has_lots then
          v_prev_avg := coalesce(v_balance.average_cost, 0);
        else
          v_prev_avg := coalesce(v_prod.cost, 0);
        end if;
        v_new_avg := round(
          ((v_prev_on_hand::numeric * v_prev_avg) + (v_qty::numeric * v_unit_cost))
          / v_new_on_hand::numeric,
          2
        );
      end if;

      update public.inventory_balances as ib
      set on_hand = v_new_on_hand,
          average_cost = v_new_avg,
          updated_at = v_now
      where ib.product_id = v_prod.id
        and ib.organization_id = p_organization_id;

      update public.products as p
      set cost = v_new_avg,
          updated_at = v_now
      where p.id = v_prod.id
        and p.organization_id = p_organization_id;

      v_restocked_count := v_restocked_count + 1;
    else
      v_name := trim(coalesce(v_line.elem ->> 'name', ''));
      v_cat_name := trim(coalesce(v_line.elem ->> 'category', ''));
      v_desc := trim(coalesce(v_line.elem ->> 'description', ''));
      v_retail_price := round((v_line.elem ->> 'retailPrice')::numeric, 2);
      v_wholesale_price := round((v_line.elem ->> 'wholesalePrice')::numeric, 2);
      v_wholesale_min := coalesce((v_line.elem ->> 'wholesaleMinimum')::integer, 1);
      v_active := coalesce((v_line.elem ->> 'active')::boolean, true);

      if char_length(v_name) < 2 or char_length(v_name) > 160
         or char_length(v_cat_name) < 1 or char_length(v_cat_name) > 80
         or char_length(v_desc) < 1 or char_length(v_desc) > 800
         or v_retail_price is null or v_retail_price <= 0
         or v_wholesale_price is null or v_wholesale_price <= 0
         or v_wholesale_min is null or v_wholesale_min < 1 then
        raise exception 'NEW_PRODUCT_DATA_INCOMPLETE';
      end if;

      v_cat_slug := trim(both '-' from regexp_replace(lower(v_cat_name), '[^a-z0-9]+', '-', 'g'));
      if v_cat_slug = '' then
        v_cat_slug := 'categoria';
      end if;

      insert into public.categories (organization_id, name, slug, active)
      values (p_organization_id, v_cat_name, v_cat_slug, true)
      on conflict (organization_id, slug) do update
        set active = true
      returning id into v_cat_id;

      insert into public.products (
        organization_id,
        category_id,
        sku,
        name,
        description,
        cost,
        retail_price,
        wholesale_price,
        wholesale_minimum,
        track_inventory,
        active
      ) values (
        p_organization_id,
        v_cat_id,
        v_sku,
        v_name,
        v_desc,
        v_unit_cost,
        v_retail_price,
        v_wholesale_price,
        v_wholesale_min,
        true,
        v_active
      ) returning * into v_prod;

      insert into public.inventory_balances (
        product_id,
        organization_id,
        on_hand,
        reserved,
        average_cost,
        updated_at
      ) values (
        v_prod.id,
        p_organization_id,
        v_qty,
        0,
        v_unit_cost,
        v_now
      );

      v_new_products_count := v_new_products_count + 1;
    end if;

    insert into public.purchase_items (
      organization_id,
      purchase_id,
      product_id,
      sku_snapshot,
      name_snapshot,
      quantity,
      unit_cost,
      line_total
    ) values (
      p_organization_id,
      v_purchase.id,
      v_prod.id,
      v_prod.sku,
      v_prod.name,
      v_qty,
      v_unit_cost,
      v_line_total
    ) returning id into v_purchase_item_id;

    v_lot_id := gen_random_uuid();
    v_lot_code := 'LOT-' || to_char(v_now, 'YYYYMMDD') || '-' || upper(substr(replace(v_lot_id::text, '-', ''), 1, 8));

    insert into public.inventory_lots (
      id,
      organization_id,
      product_id,
      purchase_id,
      purchase_item_id,
      lot_code,
      initial_quantity,
      remaining_quantity,
      unit_cost,
      received_at
    ) values (
      v_lot_id,
      p_organization_id,
      v_prod.id,
      v_purchase.id,
      v_purchase_item_id,
      v_lot_code,
      v_qty,
      v_qty,
      v_unit_cost,
      v_now
    );

    insert into public.inventory_movements (
      organization_id,
      product_id,
      movement_type,
      quantity,
      unit_cost,
      source_table,
      source_id,
      lot_id,
      note,
      created_by
    ) values (
      p_organization_id,
      v_prod.id,
      'purchase'::public.stock_movement_type,
      v_qty,
      v_unit_cost,
      'purchases',
      v_purchase.id,
      v_lot_id,
      'Recepción factura ' || v_clean_invoice,
      p_actor_id
    );
  end loop;

  insert into public.audit_log (
    organization_id,
    actor_id,
    action,
    entity_table,
    entity_id,
    after_data
  ) values (
    p_organization_id,
    p_actor_id,
    'supplier_invoice.received',
    'purchases',
    v_purchase.id,
    jsonb_build_object(
      'supplier_id', p_supplier_id,
      'invoice_number', v_clean_invoice,
      'invoice_date', p_invoice_date,
      'total', v_computed_total,
      'items_count', v_items_count,
      'total_units', v_total_units,
      'new_products_count', v_new_products_count,
      'restocked_products_count', v_restocked_count
    )
  );

  return jsonb_build_object(
    'purchaseId', v_purchase.id,
    'supplierId', v_purchase.supplier_id,
    'invoiceNumber', v_purchase.invoice_number,
    'invoiceDate', v_purchase.invoice_date,
    'dueAt', v_purchase.due_at,
    'total', v_purchase.total,
    'itemsCount', v_items_count,
    'lotsCount', v_items_count,
    'totalUnits', v_total_units,
    'newProductsCount', v_new_products_count,
    'restockedProductsCount', v_restocked_count,
    'idempotentReplay', false
  );
end;
$$;

revoke all on function public.receive_supplier_invoice(uuid, uuid, uuid, text, date, timestamptz, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.receive_supplier_invoice(uuid, uuid, uuid, text, date, timestamptz, text, text, jsonb)
  to service_role;

-- ============================================================================
-- 6. Redefinición de public.record_order_payments (consumo FIFO real de lotes)
--    Conserva firma, permisos, idempotencia y comportamiento de abonos parciales.
-- ============================================================================
create or replace function public.record_order_payments(
  p_organization_id uuid,
  p_order_id uuid,
  p_actor_id uuid,
  p_allocations jsonb,
  p_paid_at timestamptz default null,
  p_note text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_order public.orders%rowtype;
  v_actor_active boolean;
  v_now timestamptz := now();
  v_paid_at timestamptz := coalesce(p_paid_at, now());
  v_clean_note text := nullif(trim(p_note), '');
  v_idem_key text := nullif(trim(p_idempotency_key), '');
  v_lock_key bigint;
  v_canonical_allocations jsonb;
  v_canonical_payload text;
  v_fingerprint text;
  v_existing_order_id uuid;
  v_existing_fingerprint text;
  v_first_idem_created_at timestamptz;
  v_previous_paid numeric(14,2) := 0;
  v_current_balance numeric(14,2) := 0;
  v_registered_amount numeric(14,2) := 0;
  v_new_paid_total numeric(14,2) := 0;
  v_remaining_balance numeric(14,2) := 0;
  v_fully_paid boolean := false;
  v_alloc_count integer := 0;
  v_distinct_accounts integer := 0;
  v_alloc record;
  v_account public.financial_accounts%rowtype;
  v_item record;
  v_item_count integer := 0;
  v_reservation public.inventory_reservations%rowtype;
  v_balance public.inventory_balances%rowtype;
  v_lot public.inventory_lots%rowtype;
  v_lots_available integer := 0;
  v_legacy_available integer := 0;
  v_legacy_consume integer := 0;
  v_to_consume integer := 0;
  v_take integer := 0;
  v_sale_mov_id uuid;
  v_payment_id uuid;
  v_replay_payments jsonb := '[]'::jsonb;
  v_created_payments jsonb := '[]'::jsonb;
  v_audit_allocations jsonb := '[]'::jsonb;
begin
  if p_organization_id is null or p_order_id is null or p_actor_id is null then
    raise exception 'INVALID_PAYMENT_PARAMS';
  end if;

  if v_idem_key is null then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;

  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'INVALID_PAYMENT_ALLOCATIONS';
  end if;

  v_alloc_count := jsonb_array_length(p_allocations);
  if v_alloc_count < 1 or v_alloc_count > 10 then
    raise exception 'INVALID_PAYMENT_ALLOCATIONS';
  end if;

  select pr.active into v_actor_active
  from public.profiles as pr
  where pr.id = p_actor_id
    and pr.organization_id = p_organization_id;

  if not found then
    raise exception 'ACTOR_NOT_IN_ORGANIZATION';
  end if;

  if not v_actor_active then
    raise exception 'ACTOR_INACTIVE';
  end if;

  for v_alloc in
    select
      nullif(trim(elem->>'accountId'), '') as raw_account_id,
      nullif(trim(elem->>'amount'), '') as raw_amount,
      nullif(trim(elem->>'reference'), '') as raw_reference
    from jsonb_array_elements(p_allocations) as elem
  loop
    if v_alloc.raw_account_id is null
       or v_alloc.raw_account_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'INVALID_ACCOUNT_ID';
    end if;

    if v_alloc.raw_amount is null
       or v_alloc.raw_amount !~ '^[0-9]+(\.[0-9]{1,2})?$' then
      raise exception 'INVALID_PAYMENT_AMOUNT';
    end if;

    if (v_alloc.raw_amount)::numeric <= 0 then
      raise exception 'INVALID_PAYMENT_AMOUNT';
    end if;

    v_registered_amount := v_registered_amount + (v_alloc.raw_amount)::numeric(14,2);
  end loop;

  select count(distinct (elem->>'accountId')::uuid) into v_distinct_accounts
  from jsonb_array_elements(p_allocations) as elem;

  if v_distinct_accounts <> v_alloc_count then
    raise exception 'DUPLICATE_PAYMENT_ACCOUNT';
  end if;

  if v_registered_amount <= 0 then
    raise exception 'INVALID_PAYMENT_AMOUNT';
  end if;

  select jsonb_agg(
    jsonb_build_object(
      'accountId', lower((elem->>'accountId')::uuid::text),
      'amount', to_char((elem->>'amount')::numeric(14,2), 'FM999999999990.00'),
      'reference', coalesce(nullif(trim(elem->>'reference'), ''), '')
    )
    order by lower((elem->>'accountId')::uuid::text)
  ) into v_canonical_allocations
  from jsonb_array_elements(p_allocations) as elem;

  v_canonical_payload := jsonb_build_object(
    'organizationId', lower(p_organization_id::text),
    'orderId', lower(p_order_id::text),
    'allocations', v_canonical_allocations,
    'note', coalesce(v_clean_note, ''),
    'paidAt', coalesce(to_char(p_paid_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'null')
  )::text;

  v_fingerprint := encode(pg_catalog.sha256(convert_to(v_canonical_payload, 'UTF8')), 'hex');

  v_lock_key := hashtextextended(
    lower(p_organization_id::text) || ':' || v_idem_key,
    0
  );
  perform pg_advisory_xact_lock(v_lock_key);

  select pay.order_id, pay.idempotency_fingerprint, min(pay.created_at)
    into v_existing_order_id, v_existing_fingerprint, v_first_idem_created_at
  from public.payments as pay
  where pay.organization_id = p_organization_id
    and pay.idempotency_key = v_idem_key
  group by pay.order_id, pay.idempotency_fingerprint
  limit 1;

  if v_existing_order_id is not null then
    if v_existing_order_id <> p_order_id then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT';
    end if;

    if v_existing_fingerprint is distinct from v_fingerprint then
      raise exception 'IDEMPOTENCY_PAYLOAD_CONFLICT';
    end if;

    select o.* into v_order
    from public.orders as o
    where o.id = p_order_id
      and o.organization_id = p_organization_id
    for update;

    if v_order.id is null then
      raise exception 'ORDER_NOT_FOUND';
    end if;

    select coalesce(sum(pay.amount), 0) into v_registered_amount
    from public.payments as pay
    where pay.organization_id = p_organization_id
      and pay.order_id = v_order.id
      and pay.idempotency_key = v_idem_key;

    select coalesce(sum(pay.amount), 0) into v_previous_paid
    from public.payments as pay
    where pay.organization_id = p_organization_id
      and pay.order_id = v_order.id
      and pay.status = 'valid'
      and pay.idempotency_key is distinct from v_idem_key
      and pay.created_at <= v_first_idem_created_at;

    select coalesce(sum(pay.amount), 0) into v_new_paid_total
    from public.payments as pay
    where pay.organization_id = p_organization_id
      and pay.order_id = v_order.id
      and pay.status = 'valid';

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', pay.id,
          'accountId', pay.account_id,
          'accountName', fa.name,
          'amount', pay.amount,
          'paidAt', pay.paid_at,
          'reference', pay.reference,
          'note', pay.note,
          'reversed', (pay.status = 'reversed'),
          'reversedAt', pay.reversed_at,
          'reversalReason', pay.reversal_reason
        )
        order by pay.created_at, pay.id
      ),
      '[]'::jsonb
    ) into v_replay_payments
    from public.payments as pay
    join public.financial_accounts as fa
      on fa.id = pay.account_id
     and fa.organization_id = p_organization_id
    where pay.organization_id = p_organization_id
      and pay.order_id = v_order.id
      and pay.idempotency_key = v_idem_key;

    v_remaining_balance := greatest(0, v_order.total - v_new_paid_total);

    return jsonb_build_object(
      'orderId', v_order.id,
      'orderNumber', v_order.order_number,
      'channel', v_order.channel,
      'status', v_order.status,
      'confirmedAt', v_order.confirmed_at,
      'orderTotal', v_order.total,
      'previousPaid', greatest(0, v_previous_paid),
      'registeredAmount', v_registered_amount,
      'paidTotal', v_new_paid_total,
      'remainingBalance', v_remaining_balance,
      'fullyPaid', (v_remaining_balance = 0),
      'idempotentReplay', true,
      'payments', v_replay_payments
    );
  end if;

  select o.* into v_order
  from public.orders as o
  where o.id = p_order_id
    and o.organization_id = p_organization_id
  for update;

  if v_order.id is null then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status in (
    'confirmed'::public.order_status,
    'preparing'::public.order_status,
    'ready'::public.order_status,
    'delivered'::public.order_status
  ) then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  if v_order.status <> 'pending_confirmation'::public.order_status then
    raise exception 'ORDER_NOT_PAYABLE';
  end if;

  if v_order.total <= 0 then
    raise exception 'ORDER_INVALID_TOTAL';
  end if;

  select coalesce(sum(pay.amount), 0) into v_previous_paid
  from public.payments as pay
  where pay.organization_id = p_organization_id
    and pay.order_id = v_order.id
    and pay.status = 'valid';

  v_current_balance := greatest(0, v_order.total - v_previous_paid);
  if v_current_balance <= 0 then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  if v_registered_amount > v_current_balance then
    raise exception 'PAYMENT_EXCEEDS_BALANCE';
  end if;

  for v_alloc in
    select
      (elem->>'accountId')::uuid as account_id,
      (elem->>'amount')::numeric(14,2) as amount,
      nullif(trim(elem->>'reference'), '') as reference
    from jsonb_array_elements(p_allocations) as elem
    order by (elem->>'accountId')::uuid
  loop
    select fa.* into v_account
    from public.financial_accounts as fa
    where fa.id = v_alloc.account_id
      and fa.organization_id = p_organization_id
    for share;

    if v_account.id is null then
      raise exception 'ACCOUNT_NOT_FOUND';
    end if;

    if not v_account.active then
      raise exception 'ACCOUNT_INACTIVE';
    end if;
  end loop;

  v_new_paid_total := v_previous_paid + v_registered_amount;
  v_remaining_balance := greatest(0, v_order.total - v_new_paid_total);
  v_fully_paid := (v_remaining_balance = 0);

  -- Abono parcial: conserva reservas y NO consume inventario ni lotes.
  -- Pago completo: descuenta inventario y consume lotes en estricto orden FIFO.
  for v_item in
    select oi.id, oi.product_id, oi.quantity, oi.unit_cost_snapshot
    from public.order_items as oi
    where oi.order_id = v_order.id
    order by oi.product_id, oi.id
  loop
    v_item_count := v_item_count + 1;

    if v_item.product_id is null then
      raise exception 'PRODUCT_NOT_FOUND';
    end if;

    select ir.* into v_reservation
    from public.inventory_reservations as ir
    where ir.order_id = v_order.id
      and ir.product_id = v_item.product_id
      and ir.organization_id = p_organization_id
      and ir.status = 'active'::public.reservation_status
    for update;

    if v_reservation.id is null or v_reservation.quantity <> v_item.quantity then
      raise exception 'RESERVATION_EXPIRED';
    end if;

    if v_previous_paid = 0 and v_reservation.expires_at <= v_now then
      raise exception 'RESERVATION_EXPIRED';
    end if;

    if v_fully_paid then
      if exists (
        select 1
        from public.inventory_lot_allocations as ila
        where ila.organization_id = p_organization_id
          and ila.order_id = v_order.id
          and ila.order_item_id = v_item.id
      ) then
        raise exception 'INVENTORY_ALREADY_ALLOCATED';
      end if;

      select ib.* into v_balance
      from public.inventory_balances as ib
      where ib.product_id = v_item.product_id
        and ib.organization_id = p_organization_id
      for update;

      if v_balance.product_id is null
         or v_balance.on_hand < v_item.quantity
         or v_balance.reserved < v_item.quantity then
        raise exception 'INSUFFICIENT_STOCK';
      end if;

      -- Con inventory_balances bloqueado FOR UPDATE, calcula lotes disponibles
      -- y existencia legada (anterior a lotes) antes de descontar on_hand.
      select coalesce(sum(il.remaining_quantity), 0)::integer
        into v_lots_available
      from public.inventory_lots as il
      where il.organization_id = p_organization_id
        and il.product_id = v_item.product_id
        and il.remaining_quantity > 0;

      v_legacy_available := greatest(v_balance.on_hand - v_lots_available, 0);
      v_legacy_consume := least(v_item.quantity, v_legacy_available);
      v_to_consume := v_item.quantity - v_legacy_consume;

      update public.inventory_balances as ib
      set on_hand = ib.on_hand - v_item.quantity,
          reserved = ib.reserved - v_item.quantity,
          updated_at = v_now
      where ib.product_id = v_item.product_id
        and ib.organization_id = p_organization_id
        and ib.on_hand >= v_item.quantity
        and ib.reserved >= v_item.quantity;

      if not found then
        raise exception 'INSUFFICIENT_STOCK';
      end if;

      update public.inventory_reservations as ir
      set status = 'converted'::public.reservation_status,
          converted_at = v_now,
          released_at = v_now
      where ir.id = v_reservation.id;

      -- 1) Consumir primero la existencia legada sin lote (lot_id = null)
      if v_legacy_consume > 0 then
        insert into public.inventory_movements (
          organization_id,
          product_id,
          movement_type,
          quantity,
          unit_cost,
          source_table,
          source_id,
          lot_id,
          note,
          created_by
        ) values (
          p_organization_id,
          v_item.product_id,
          'sale'::public.stock_movement_type,
          -v_legacy_consume,
          v_item.unit_cost_snapshot,
          'orders',
          v_order.id,
          null,
          'Venta confirmada pedido #' || v_order.order_number || ' (Existencia sin lote)',
          p_actor_id
        ) returning id into v_sale_mov_id;

        insert into public.inventory_lot_allocations (
          organization_id,
          order_id,
          order_item_id,
          product_id,
          lot_id,
          sale_movement_id,
          quantity,
          unit_cost_snapshot
        ) values (
          p_organization_id,
          v_order.id,
          v_item.id,
          v_item.product_id,
          null,
          v_sale_mov_id,
          v_legacy_consume,
          v_item.unit_cost_snapshot
        );
      end if;

      -- 2) Consumir el remanente desde lotes reales en orden FIFO (received_at ASC, id ASC)
      if v_to_consume > 0 then
        for v_lot in
          select il.*
          from public.inventory_lots as il
          where il.organization_id = p_organization_id
            and il.product_id = v_item.product_id
            and il.remaining_quantity > 0
          order by il.received_at asc, il.id asc
          for update
        loop
          exit when v_to_consume <= 0;

          v_take := least(v_to_consume, v_lot.remaining_quantity);

          update public.inventory_lots as il
          set remaining_quantity = il.remaining_quantity - v_take
          where il.id = v_lot.id
            and il.organization_id = p_organization_id
            and il.remaining_quantity >= v_take;

          if not found then
            raise exception 'INSUFFICIENT_LOT_STOCK';
          end if;

          insert into public.inventory_movements (
            organization_id,
            product_id,
            movement_type,
            quantity,
            unit_cost,
            source_table,
            source_id,
            lot_id,
            note,
            created_by
          ) values (
            p_organization_id,
            v_item.product_id,
            'sale'::public.stock_movement_type,
            -v_take,
            v_lot.unit_cost,
            'orders',
            v_order.id,
            v_lot.id,
            'Venta confirmada pedido #' || v_order.order_number || ' (Lote ' || v_lot.lot_code || ')',
            p_actor_id
          ) returning id into v_sale_mov_id;

          insert into public.inventory_lot_allocations (
            organization_id,
            order_id,
            order_item_id,
            product_id,
            lot_id,
            sale_movement_id,
            quantity,
            unit_cost_snapshot
          ) values (
            p_organization_id,
            v_order.id,
            v_item.id,
            v_item.product_id,
            v_lot.id,
            v_sale_mov_id,
            v_take,
            v_lot.unit_cost
          );

          v_to_consume := v_to_consume - v_take;
        end loop;
      end if;

      -- 3) Si queda cantidad sin asignar tras legado + lotes, abortar por integridad
      if v_to_consume <> 0 then
        raise exception 'INVENTORY_ALLOCATION_MISMATCH';
      end if;
    end if;
  end loop;

  if v_item_count = 0 then
    raise exception 'ORDER_EMPTY';
  end if;

  for v_alloc in
    select
      (elem->>'accountId')::uuid as account_id,
      (elem->>'amount')::numeric(14,2) as amount,
      nullif(trim(elem->>'reference'), '') as reference
    from jsonb_array_elements(p_allocations) as elem
    order by (elem->>'accountId')::uuid
  loop
    select fa.* into v_account
    from public.financial_accounts as fa
    where fa.id = v_alloc.account_id
      and fa.organization_id = p_organization_id;

    insert into public.payments (
      organization_id,
      order_id,
      account_id,
      amount,
      paid_at,
      reference,
      note,
      created_by,
      idempotency_key,
      idempotency_fingerprint,
      status
    ) values (
      p_organization_id,
      v_order.id,
      v_account.id,
      v_alloc.amount,
      v_paid_at,
      v_alloc.reference,
      v_clean_note,
      p_actor_id,
      v_idem_key,
      v_fingerprint,
      'valid'
    ) returning id into v_payment_id;

    insert into public.financial_movements (
      organization_id,
      account_id,
      direction,
      source,
      amount,
      occurred_at,
      source_table,
      source_id,
      note,
      created_by
    ) values (
      p_organization_id,
      v_account.id,
      'inflow'::public.financial_direction,
      'sale_payment'::public.financial_source,
      v_alloc.amount,
      v_paid_at,
      'payments',
      v_payment_id,
      case
        when v_fully_paid then 'Pago pedido #' || v_order.order_number
        else 'Abono parcial pedido #' || v_order.order_number
      end,
      p_actor_id
    );

    v_created_payments := v_created_payments || jsonb_build_array(
      jsonb_build_object(
        'id', v_payment_id,
        'accountId', v_account.id,
        'accountName', v_account.name,
        'amount', v_alloc.amount,
        'paidAt', v_paid_at,
        'reference', v_alloc.reference,
        'note', v_clean_note,
        'reversed', false,
        'reversedAt', null,
        'reversalReason', null
      )
    );

    v_audit_allocations := v_audit_allocations || jsonb_build_array(
      jsonb_build_object(
        'payment_id', v_payment_id,
        'account_id', v_account.id,
        'account_name', v_account.name,
        'amount', v_alloc.amount,
        'reference', v_alloc.reference
      )
    );
  end loop;

  if v_fully_paid then
    update public.orders as o
    set status = 'confirmed'::public.order_status,
        confirmed_at = v_now,
        reviewed_at = coalesce(o.reviewed_at, v_now),
        reviewed_by = coalesce(o.reviewed_by, p_actor_id),
        updated_at = v_now
    where o.id = v_order.id
      and o.organization_id = p_organization_id
    returning o.* into v_order;

    if v_order.customer_id is not null then
      update public.customers as c
      set last_purchase_at = v_now
      where c.id = v_order.customer_id
        and c.organization_id = p_organization_id;
    end if;
  else
    update public.orders as o
    set reviewed_at = coalesce(o.reviewed_at, v_now),
        reviewed_by = coalesce(o.reviewed_by, p_actor_id),
        updated_at = v_now
    where o.id = v_order.id
      and o.organization_id = p_organization_id
    returning o.* into v_order;
  end if;

  insert into public.audit_log (
    organization_id,
    actor_id,
    action,
    entity_table,
    entity_id,
    after_data
  ) values (
    p_organization_id,
    p_actor_id,
    case when v_fully_paid then 'order.payment_completed' else 'order.partial_payment_recorded' end,
    'orders',
    v_order.id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'channel', v_order.channel,
      'order_total', v_order.total,
      'previous_paid', v_previous_paid,
      'registered_amount', v_registered_amount,
      'paid_total', v_new_paid_total,
      'remaining_balance', v_remaining_balance,
      'fully_paid', v_fully_paid,
      'allocations', v_audit_allocations
    )
  );

  return jsonb_build_object(
    'orderId', v_order.id,
    'orderNumber', v_order.order_number,
    'channel', v_order.channel,
    'status', v_order.status,
    'confirmedAt', v_order.confirmed_at,
    'orderTotal', v_order.total,
    'previousPaid', v_previous_paid,
    'registeredAmount', v_registered_amount,
    'paidTotal', v_new_paid_total,
    'remainingBalance', v_remaining_balance,
    'fullyPaid', v_fully_paid,
    'idempotentReplay', false,
    'payments', v_created_payments
  );
end;
$$;

revoke all on function public.record_order_payments(uuid, uuid, uuid, jsonb, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.record_order_payments(uuid, uuid, uuid, jsonb, timestamptz, text, text)
  to service_role;

-- ============================================================================
-- 7. Redefinición de public.void_paid_order_and_refund (reposición exacta de lotes)
--    Conserva firma, permisos, idempotencia y reversión financiera vigente.
-- ============================================================================
create or replace function public.void_paid_order_and_refund(
  p_organization_id uuid,
  p_order_id uuid,
  p_actor_id uuid,
  p_reason text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor public.profiles%rowtype;
  v_order public.orders%rowtype;
  v_existing_void_order public.orders%rowtype;
  v_now timestamptz := now();
  v_clean_reason text := nullif(trim(p_reason), '');
  v_idem_key text := nullif(trim(p_idempotency_key), '');
  v_lock_key bigint;
  v_canonical_payload text;
  v_fingerprint text;
  v_paid_total numeric(14,2) := 0;
  v_valid_payments_count integer := 0;
  v_remaining_balance numeric(14,2) := 0;
  v_payment record;
  v_orig_fin_mov_id uuid;
  v_orig_fin_count integer := 0;
  v_refunded_total numeric(14,2) := 0;
  v_reversed_payments_count integer := 0;
  v_sale_mov record;
  v_lot public.inventory_lots%rowtype;
  v_sale_count integer := 0;
  v_restored_units integer := 0;
  v_last_purchase timestamptz;
begin
  if p_organization_id is null or p_order_id is null or p_actor_id is null then
    raise exception 'INVALID_VOID_PARAMS';
  end if;

  if v_idem_key is null or char_length(v_idem_key) < 8 or char_length(v_idem_key) > 128 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;

  if v_clean_reason is null or char_length(v_clean_reason) < 5 then
    raise exception 'VOID_REASON_REQUIRED';
  end if;

  select pr.* into v_actor
  from public.profiles as pr
  where pr.id = p_actor_id
    and pr.organization_id = p_organization_id;

  if v_actor.id is null then
    raise exception 'ACTOR_NOT_IN_ORGANIZATION';
  end if;

  if not v_actor.active then
    raise exception 'ACTOR_INACTIVE';
  end if;

  if v_actor.role not in ('owner'::public.app_role, 'admin'::public.app_role) then
    raise exception 'ACTOR_ROLE_NOT_ALLOWED';
  end if;

  v_canonical_payload := jsonb_build_object(
    'organizationId', lower(p_organization_id::text),
    'orderId', lower(p_order_id::text),
    'reason', v_clean_reason
  )::text;

  v_fingerprint := encode(pg_catalog.sha256(convert_to(v_canonical_payload, 'UTF8')), 'hex');

  v_lock_key := hashtextextended(
    'void_order:' || lower(p_organization_id::text) || ':' || v_idem_key,
    0
  );
  perform pg_advisory_xact_lock(v_lock_key);

  select o.* into v_existing_void_order
  from public.orders as o
  where o.organization_id = p_organization_id
    and o.void_idempotency_key = v_idem_key
  limit 1;

  if v_existing_void_order.id is not null then
    if v_existing_void_order.id <> p_order_id then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT';
    end if;

    if v_existing_void_order.void_idempotency_fingerprint is distinct from v_fingerprint then
      raise exception 'IDEMPOTENCY_PAYLOAD_CONFLICT';
    end if;

    return jsonb_build_object(
      'orderId', v_existing_void_order.id,
      'orderNumber', v_existing_void_order.order_number,
      'status', v_existing_void_order.status,
      'refundedTotal', coalesce(v_existing_void_order.void_refunded_total, 0),
      'reversedPaymentsCount', coalesce(v_existing_void_order.void_reversed_payments_count, 0),
      'restoredUnits', coalesce(v_existing_void_order.void_restored_units, 0),
      'idempotentReplay', true
    );
  end if;

  select o.* into v_order
  from public.orders as o
  where o.id = p_order_id
    and o.organization_id = p_organization_id
  for update;

  if v_order.id is null then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status = 'delivered'::public.order_status then
    raise exception 'ORDER_ALREADY_DELIVERED';
  end if;

  if v_order.status = 'cancelled'::public.order_status then
    raise exception 'ORDER_ALREADY_CANCELLED';
  end if;

  if v_order.status not in (
    'confirmed'::public.order_status,
    'preparing'::public.order_status,
    'ready'::public.order_status
  ) then
    raise exception 'ORDER_NOT_VOIDABLE';
  end if;

  select
    coalesce(sum(pay.amount), 0),
    count(*)
  into v_paid_total, v_valid_payments_count
  from public.payments as pay
  where pay.organization_id = p_organization_id
    and pay.order_id = v_order.id
    and pay.status = 'valid';

  v_remaining_balance := greatest(0, v_order.total - v_paid_total);
  if v_valid_payments_count <= 0 or v_remaining_balance > 0 then
    raise exception 'ORDER_PAYMENT_INCOMPLETE';
  end if;

  for v_payment in
    select pay.*
    from public.payments as pay
    where pay.organization_id = p_organization_id
      and pay.order_id = v_order.id
      and pay.status = 'valid'
    order by pay.created_at, pay.id
    for update
  loop
    v_orig_fin_mov_id := null;
    v_orig_fin_count := 0;

    for v_orig_fin_mov_id in
      select fm.id
      from public.financial_movements as fm
      where fm.organization_id = p_organization_id
        and fm.source_table = 'payments'
        and fm.source_id = v_payment.id
        and fm.direction = 'inflow'::public.financial_direction
        and fm.source = 'sale_payment'::public.financial_source
        and fm.account_id = v_payment.account_id
        and fm.amount = v_payment.amount
        and fm.reversal_of is null
      order by fm.id
      for update
    loop
      v_orig_fin_count := v_orig_fin_count + 1;
    end loop;

    if v_orig_fin_count <> 1 or v_orig_fin_mov_id is null then
      raise exception 'PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND';
    end if;

    if exists (
      select 1
      from public.financial_movements as fm_rev
      where fm_rev.reversal_of = v_orig_fin_mov_id
    ) then
      raise exception 'PAYMENT_ALREADY_REVERSED';
    end if;

    update public.payments as pay
    set status = 'reversed',
        reversed_at = v_now,
        reversed_by = p_actor_id,
        reversal_reason = v_clean_reason
    where pay.id = v_payment.id
      and pay.organization_id = p_organization_id;

    insert into public.financial_movements (
      organization_id,
      account_id,
      direction,
      source,
      amount,
      occurred_at,
      source_table,
      source_id,
      reversal_of,
      note,
      created_by
    ) values (
      p_organization_id,
      v_payment.account_id,
      'outflow'::public.financial_direction,
      'refund'::public.financial_source,
      v_payment.amount,
      v_now,
      'payments',
      v_payment.id,
      v_orig_fin_mov_id,
      'Reembolso por anulación Pedido #' || v_order.order_number || ': ' || v_clean_reason,
      p_actor_id
    );

    v_refunded_total := v_refunded_total + v_payment.amount;
    v_reversed_payments_count := v_reversed_payments_count + 1;
  end loop;

  -- Repone inventario y lotes exactos por cada movimiento 'sale' del pedido
  for v_sale_mov in
    select im.*
    from public.inventory_movements as im
    where im.organization_id = p_organization_id
      and im.source_table = 'orders'
      and im.source_id = v_order.id
      and im.movement_type = 'sale'::public.stock_movement_type
      and im.reversal_of is null
    order by im.product_id, im.id
    for update
  loop
    v_sale_count := v_sale_count + 1;

    if exists (
      select 1
      from public.inventory_movements as im_rev
      where im_rev.reversal_of = v_sale_mov.id
    ) then
      raise exception 'INVENTORY_ALREADY_RESTORED';
    end if;

    update public.inventory_balances as ib
    set on_hand = ib.on_hand + abs(v_sale_mov.quantity),
        updated_at = v_now
    where ib.organization_id = p_organization_id
      and ib.product_id = v_sale_mov.product_id;

    if not found then
      raise exception 'INVENTORY_BALANCE_NOT_FOUND';
    end if;

    if v_sale_mov.lot_id is not null then
      select il.* into v_lot
      from public.inventory_lots as il
      where il.id = v_sale_mov.lot_id
        and il.organization_id = p_organization_id
      for update;

      if not found then
        raise exception 'INVENTORY_LOT_NOT_FOUND';
      end if;

      if (v_lot.remaining_quantity + abs(v_sale_mov.quantity)) > v_lot.initial_quantity then
        raise exception 'LOT_RESTORE_EXCEEDS_INITIAL';
      end if;

      update public.inventory_lots as il
      set remaining_quantity = il.remaining_quantity + abs(v_sale_mov.quantity)
      where il.id = v_lot.id
        and il.organization_id = p_organization_id
        and (il.remaining_quantity + abs(v_sale_mov.quantity)) <= il.initial_quantity;

      if not found then
        raise exception 'LOT_RESTORE_EXCEEDS_INITIAL';
      end if;
    end if;

    update public.inventory_lot_allocations as ila
    set restored_at = v_now
    where ila.sale_movement_id = v_sale_mov.id
      and ila.organization_id = p_organization_id
      and ila.restored_at is null;

    insert into public.inventory_movements (
      organization_id,
      product_id,
      movement_type,
      quantity,
      unit_cost,
      source_table,
      source_id,
      lot_id,
      reversal_of,
      note,
      created_by
    ) values (
      p_organization_id,
      v_sale_mov.product_id,
      'return_in'::public.stock_movement_type,
      abs(v_sale_mov.quantity),
      v_sale_mov.unit_cost,
      'orders',
      v_order.id,
      v_sale_mov.lot_id,
      v_sale_mov.id,
      'Reposición por anulación Pedido #' || v_order.order_number,
      p_actor_id
    );

    v_restored_units := v_restored_units + abs(v_sale_mov.quantity);
  end loop;

  if v_sale_count = 0 then
    raise exception 'SALE_INVENTORY_MOVEMENT_NOT_FOUND';
  end if;

  update public.inventory_reservations as ir
  set status = 'released'::public.reservation_status,
      released_at = coalesce(ir.released_at, v_now)
  where ir.organization_id = p_organization_id
    and ir.order_id = v_order.id
    and ir.status = 'converted'::public.reservation_status;

  update public.orders as o
  set status = 'cancelled'::public.order_status,
      cancelled_at = v_now,
      cancelled_by = p_actor_id,
      cancel_reason = v_clean_reason,
      void_idempotency_key = v_idem_key,
      void_idempotency_fingerprint = v_fingerprint,
      void_refunded_total = v_refunded_total,
      void_reversed_payments_count = v_reversed_payments_count,
      void_restored_units = v_restored_units,
      updated_at = v_now
  where o.id = v_order.id
    and o.organization_id = p_organization_id
  returning o.* into v_order;

  if v_order.customer_id is not null then
    select max(coalesce(co.confirmed_at, co.created_at))
      into v_last_purchase
    from public.orders as co
    where co.organization_id = p_organization_id
      and co.customer_id = v_order.customer_id
      and co.id <> v_order.id
      and co.status in (
        'confirmed'::public.order_status,
        'preparing'::public.order_status,
        'ready'::public.order_status,
        'delivered'::public.order_status
      );

    update public.customers as c
    set last_purchase_at = v_last_purchase,
        updated_at = v_now
    where c.id = v_order.customer_id
      and c.organization_id = p_organization_id;
  end if;

  insert into public.audit_log (
    organization_id,
    actor_id,
    action,
    entity_table,
    entity_id,
    after_data
  ) values (
    p_organization_id,
    p_actor_id,
    'order.paid_order_voided_and_refunded',
    'orders',
    v_order.id,
    jsonb_build_object(
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'actor_id', p_actor_id,
      'reason', v_clean_reason,
      'refunded_total', v_refunded_total,
      'reversed_payments_count', v_reversed_payments_count,
      'restored_units', v_restored_units,
      'idempotency_key', v_idem_key
    )
  );

  return jsonb_build_object(
    'orderId', v_order.id,
    'orderNumber', v_order.order_number,
    'status', v_order.status,
    'refundedTotal', v_refunded_total,
    'reversedPaymentsCount', v_reversed_payments_count,
    'restoredUnits', v_restored_units,
    'idempotentReplay', false
  );
end;
$$;

revoke all on function public.void_paid_order_and_refund(uuid, uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.void_paid_order_and_refund(uuid, uuid, uuid, text, text)
  to service_role;

-- ============================================================================
-- 8. Protección en cancel_supplier_obligation para compras con inventario recibido
-- ============================================================================
create or replace function public.cancel_supplier_obligation(
  p_organization_id uuid,
  p_purchase_id uuid,
  p_actor_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_active boolean;
  v_purchase public.purchases%rowtype;
  v_now timestamptz := now();
  v_clean_reason text := nullif(trim(p_reason), '');
begin
  if p_organization_id is null or p_purchase_id is null or p_actor_id is null then
    raise exception 'INVALID_CANCEL_PARAMS';
  end if;

  select pr.active into v_actor_active
  from public.profiles as pr
  where pr.id = p_actor_id
    and pr.organization_id = p_organization_id;

  if not found then
    raise exception 'ACTOR_NOT_IN_ORGANIZATION';
  end if;

  if not v_actor_active then
    raise exception 'ACTOR_INACTIVE';
  end if;

  select pu.* into v_purchase
  from public.purchases as pu
  where pu.id = p_purchase_id
    and pu.organization_id = p_organization_id
  for update;

  if v_purchase.id is null then
    raise exception 'OBLIGATION_NOT_FOUND';
  end if;

  if v_purchase.status <> 'received'::public.purchase_status then
    raise exception 'OBLIGATION_NOT_CANCELLABLE';
  end if;

  if v_purchase.received_at is not null
     or exists (
       select 1
       from public.inventory_lots as il
       where il.purchase_id = v_purchase.id
         and il.organization_id = p_organization_id
     )
     or exists (
       select 1
       from public.purchase_items as pi
       where pi.purchase_id = v_purchase.id
         and pi.organization_id = p_organization_id
     ) then
    raise exception 'PURCHASE_HAS_RECEIVED_INVENTORY';
  end if;

  if exists (
    select 1
    from public.supplier_payments as sp
    where sp.purchase_id = v_purchase.id
      and sp.organization_id = p_organization_id
      and sp.status = 'valid'
  ) then
    raise exception 'OBLIGATION_HAS_ACTIVE_PAYMENTS';
  end if;

  update public.purchases as pu
  set status = 'cancelled'::public.purchase_status,
      cancelled_at = v_now,
      cancelled_by = p_actor_id,
      cancel_reason = v_clean_reason,
      updated_at = v_now
  where pu.id = v_purchase.id
    and pu.organization_id = p_organization_id
  returning * into v_purchase;

  insert into public.audit_log (
    organization_id,
    actor_id,
    action,
    entity_table,
    entity_id,
    after_data
  ) values (
    p_organization_id,
    p_actor_id,
    'supplier_obligation.cancelled',
    'purchases',
    v_purchase.id,
    jsonb_build_object(
      'supplier_id', v_purchase.supplier_id,
      'total', v_purchase.total,
      'reason', v_clean_reason
    )
  );

  return jsonb_build_object(
    'id', v_purchase.id,
    'supplierId', v_purchase.supplier_id,
    'status', v_purchase.status,
    'cancelledAt', v_purchase.cancelled_at,
    'cancelReason', v_purchase.cancel_reason
  );
end;
$$;

revoke all on function public.cancel_supplier_obligation(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.cancel_supplier_obligation(uuid, uuid, uuid, text)
  to service_role;
