-- Migración 014: Módulo real de Proveedores y Cuentas por Pagar (obligaciones,
-- abonos parciales, pagos divididos entre cuentas financieras, idempotencia estricta,
-- reversión trazable y cancelación controlada).
-- No modifica inventario ni migraciones anteriores (001-013).
-- Todas las funciones son SECURITY DEFINER con SET search_path = public y ejecutables solo por service_role.

-- ============================================================================
-- 1. Extensiones aditivas e idempotentes en suppliers, purchases y supplier_payments
-- ============================================================================
alter table public.suppliers
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'suppliers_credit_limit_nonneg_check'
      and conrelid = 'public.suppliers'::regclass
  ) then
    alter table public.suppliers
      add constraint suppliers_credit_limit_nonneg_check
      check (credit_limit >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'suppliers_payment_terms_nonneg_check'
      and conrelid = 'public.suppliers'::regclass
  ) then
    alter table public.suppliers
      add constraint suppliers_payment_terms_nonneg_check
      check (payment_terms_days >= 0);
  end if;
end $$;

create unique index if not exists suppliers_org_normalized_name_uidx
  on public.suppliers (organization_id, lower(trim(name)));

alter table public.purchases
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.profiles(id),
  add column if not exists cancel_reason text;

create index if not exists purchases_org_supplier_status_idx
  on public.purchases (organization_id, supplier_id, status);

alter table public.supplier_payments
  add column if not exists reference text,
  add column if not exists idempotency_key text,
  add column if not exists idempotency_fingerprint text,
  add column if not exists status text not null default 'valid',
  add column if not exists reversed_at timestamptz,
  add column if not exists reversed_by uuid references public.profiles(id),
  add column if not exists reversal_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'supplier_payments_status_check'
      and conrelid = 'public.supplier_payments'::regclass
  ) then
    alter table public.supplier_payments
      add constraint supplier_payments_status_check
      check (status in ('valid', 'reversed'));
  end if;
end $$;

create index if not exists supplier_payments_org_purchase_status_idx
  on public.supplier_payments (organization_id, purchase_id, status);

create index if not exists supplier_payments_org_idempotency_idx
  on public.supplier_payments (organization_id, idempotency_key)
  where idempotency_key is not null;

create unique index if not exists supplier_payments_org_purchase_idem_acc_uidx
  on public.supplier_payments (organization_id, purchase_id, idempotency_key, account_id)
  where idempotency_key is not null;

-- Garantiza índice único de reversión en financial_movements (idempotente con 012)
create unique index if not exists financial_movements_reversal_of_uidx
  on public.financial_movements (reversal_of)
  where reversal_of is not null;

-- ============================================================================
-- 2. RPC: public.upsert_admin_supplier
--    Crea o actualiza un proveedor evitando duplicados por nombre normalizado
--    dentro de la organización. Nunca borra filas (usa active).
-- ============================================================================
create or replace function public.upsert_admin_supplier(
  p_organization_id uuid,
  p_actor_id uuid,
  p_supplier_id uuid default null,
  p_name text default null,
  p_contact_name text default null,
  p_phone text default null,
  p_credit_limit numeric default 0,
  p_payment_terms_days integer default 0,
  p_active boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_active boolean;
  v_clean_name text := nullif(trim(p_name), '');
  v_clean_contact text := nullif(trim(p_contact_name), '');
  v_clean_phone text := nullif(trim(p_phone), '');
  v_credit_limit numeric(14,2) := coalesce(p_credit_limit, 0);
  v_terms integer := coalesce(p_payment_terms_days, 0);
  v_now timestamptz := now();
  v_supplier public.suppliers%rowtype;
  v_is_create boolean := (p_supplier_id is null);
begin
  if p_organization_id is null or p_actor_id is null then
    raise exception 'INVALID_SUPPLIER_PARAMS';
  end if;

  if v_clean_name is null or char_length(v_clean_name) < 2 then
    raise exception 'SUPPLIER_NAME_REQUIRED';
  end if;

  if v_credit_limit < 0 then
    raise exception 'INVALID_CREDIT_LIMIT';
  end if;

  if v_terms < 0 or v_terms > 365 then
    raise exception 'INVALID_PAYMENT_TERMS';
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

  if exists (
    select 1
    from public.suppliers as s
    where s.organization_id = p_organization_id
      and lower(trim(s.name)) = lower(v_clean_name)
      and (p_supplier_id is null or s.id <> p_supplier_id)
  ) then
    raise exception 'SUPPLIER_NAME_DUPLICATE';
  end if;

  if v_is_create then
    insert into public.suppliers (
      organization_id,
      name,
      contact_name,
      phone,
      credit_limit,
      payment_terms_days,
      active,
      updated_at
    ) values (
      p_organization_id,
      v_clean_name,
      v_clean_contact,
      v_clean_phone,
      v_credit_limit,
      v_terms,
      coalesce(p_active, true),
      v_now
    ) returning * into v_supplier;
  else
    select s.* into v_supplier
    from public.suppliers as s
    where s.id = p_supplier_id
      and s.organization_id = p_organization_id
    for update;

    if v_supplier.id is null then
      raise exception 'SUPPLIER_NOT_FOUND';
    end if;

    update public.suppliers as s
    set name = v_clean_name,
        contact_name = v_clean_contact,
        phone = v_clean_phone,
        credit_limit = v_credit_limit,
        payment_terms_days = v_terms,
        active = coalesce(p_active, s.active),
        updated_at = v_now
    where s.id = v_supplier.id
      and s.organization_id = p_organization_id
    returning * into v_supplier;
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
    case when v_is_create then 'supplier.created' else 'supplier.updated' end,
    'suppliers',
    v_supplier.id,
    jsonb_build_object(
      'name', v_supplier.name,
      'credit_limit', v_supplier.credit_limit,
      'payment_terms_days', v_supplier.payment_terms_days,
      'active', v_supplier.active
    )
  );

  return jsonb_build_object(
    'id', v_supplier.id,
    'organizationId', v_supplier.organization_id,
    'name', v_supplier.name,
    'contactName', v_supplier.contact_name,
    'phone', v_supplier.phone,
    'creditLimit', v_supplier.credit_limit,
    'paymentTermsDays', v_supplier.payment_terms_days,
    'active', v_supplier.active,
    'createdAt', v_supplier.created_at,
    'updatedAt', v_supplier.updated_at
  );
end;
$$;

revoke all on function public.upsert_admin_supplier(uuid, uuid, uuid, text, text, text, numeric, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.upsert_admin_supplier(uuid, uuid, uuid, text, text, text, numeric, integer, boolean)
  to service_role;

-- ============================================================================
-- 3. RPC: public.create_supplier_obligation
--    Crea una obligación/compra a crédito para un proveedor activo.
--    No modifica inventario físico (la entrada de mercancía es flujo separado).
-- ============================================================================
create or replace function public.create_supplier_obligation(
  p_organization_id uuid,
  p_actor_id uuid,
  p_supplier_id uuid,
  p_total numeric,
  p_purchased_at timestamptz default null,
  p_due_at timestamptz default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_active boolean;
  v_supplier public.suppliers%rowtype;
  v_now timestamptz := now();
  v_purchased_at timestamptz := coalesce(p_purchased_at, now());
  v_due_at timestamptz;
  v_clean_note text := nullif(trim(p_note), '');
  v_purchase public.purchases%rowtype;
begin
  if p_organization_id is null or p_actor_id is null or p_supplier_id is null then
    raise exception 'INVALID_OBLIGATION_PARAMS';
  end if;

  if p_total is null or p_total <= 0 then
    raise exception 'INVALID_OBLIGATION_TOTAL';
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

  select s.* into v_supplier
  from public.suppliers as s
  where s.id = p_supplier_id
    and s.organization_id = p_organization_id
  for share;

  if v_supplier.id is null then
    raise exception 'SUPPLIER_NOT_FOUND';
  end if;

  if not v_supplier.active then
    raise exception 'SUPPLIER_INACTIVE';
  end if;

  if p_due_at is not null then
    v_due_at := p_due_at;
  elsif v_supplier.payment_terms_days > 0 then
    v_due_at := v_purchased_at + make_interval(days => v_supplier.payment_terms_days);
  else
    v_due_at := null;
  end if;

  insert into public.purchases (
    organization_id,
    supplier_id,
    status,
    total,
    paid_total,
    purchased_at,
    due_at,
    note,
    created_by,
    updated_at
  ) values (
    p_organization_id,
    v_supplier.id,
    'received'::public.purchase_status,
    p_total::numeric(14,2),
    0,
    v_purchased_at,
    v_due_at,
    v_clean_note,
    p_actor_id,
    v_now
  ) returning * into v_purchase;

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
    'supplier_obligation.created',
    'purchases',
    v_purchase.id,
    jsonb_build_object(
      'supplier_id', v_supplier.id,
      'supplier_name', v_supplier.name,
      'total', v_purchase.total,
      'purchased_at', v_purchase.purchased_at,
      'due_at', v_purchase.due_at
    )
  );

  return jsonb_build_object(
    'id', v_purchase.id,
    'supplierId', v_purchase.supplier_id,
    'status', v_purchase.status,
    'total', v_purchase.total,
    'paidTotal', v_purchase.paid_total,
    'remainingBalance', v_purchase.total,
    'purchasedAt', v_purchase.purchased_at,
    'dueAt', v_purchase.due_at,
    'note', v_purchase.note,
    'createdAt', v_purchase.created_at
  );
end;
$$;

revoke all on function public.create_supplier_obligation(uuid, uuid, uuid, numeric, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.create_supplier_obligation(uuid, uuid, uuid, numeric, timestamptz, timestamptz, text)
  to service_role;

-- ============================================================================
-- 4. RPC: public.record_supplier_payments
--    Registra abono parcial, pago completo o pago dividido entre cuentas
--    financieras en una única transacción con idempotencia obligatoria,
--    pg_advisory_xact_lock(hashtextextended), fingerprint SHA-256 y
--    movimientos outflow/supplier_payment. No toca inventario.
-- ============================================================================
create or replace function public.record_supplier_payments(
  p_organization_id uuid,
  p_purchase_id uuid,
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
  v_actor_active boolean;
  v_purchase public.purchases%rowtype;
  v_supplier_name text;
  v_now timestamptz := now();
  v_paid_at timestamptz := coalesce(p_paid_at, now());
  v_clean_note text := nullif(trim(p_note), '');
  v_idem_key text := nullif(trim(p_idempotency_key), '');
  v_lock_key bigint;
  v_canonical_allocations jsonb;
  v_canonical_payload text;
  v_fingerprint text;
  v_existing_purchase_id uuid;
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
  v_payment_id uuid;
  v_replay_payments jsonb := '[]'::jsonb;
  v_created_payments jsonb := '[]'::jsonb;
  v_audit_allocations jsonb := '[]'::jsonb;
begin
  if p_organization_id is null or p_purchase_id is null or p_actor_id is null then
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
    'purchaseId', lower(p_purchase_id::text),
    'allocations', v_canonical_allocations,
    'note', coalesce(v_clean_note, ''),
    'paidAt', coalesce(to_char(p_paid_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'null')
  )::text;

  v_fingerprint := encode(pg_catalog.sha256(convert_to(v_canonical_payload, 'UTF8')), 'hex');

  v_lock_key := hashtextextended(
    'sp:' || lower(p_organization_id::text) || ':' || v_idem_key,
    0
  );
  perform pg_advisory_xact_lock(v_lock_key);

  select sp.purchase_id, sp.idempotency_fingerprint, min(sp.created_at)
    into v_existing_purchase_id, v_existing_fingerprint, v_first_idem_created_at
  from public.supplier_payments as sp
  where sp.organization_id = p_organization_id
    and sp.idempotency_key = v_idem_key
  group by sp.purchase_id, sp.idempotency_fingerprint
  limit 1;

  if v_existing_purchase_id is not null then
    if v_existing_purchase_id <> p_purchase_id then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT';
    end if;

    if v_existing_fingerprint is distinct from v_fingerprint then
      raise exception 'IDEMPOTENCY_PAYLOAD_CONFLICT';
    end if;

    select pu.* into v_purchase
    from public.purchases as pu
    where pu.id = p_purchase_id
      and pu.organization_id = p_organization_id
    for update;

    if v_purchase.id is null then
      raise exception 'OBLIGATION_NOT_FOUND';
    end if;

    select coalesce(sum(sp.amount), 0) into v_registered_amount
    from public.supplier_payments as sp
    where sp.organization_id = p_organization_id
      and sp.purchase_id = v_purchase.id
      and sp.idempotency_key = v_idem_key;

    select coalesce(sum(sp.amount), 0) into v_previous_paid
    from public.supplier_payments as sp
    where sp.organization_id = p_organization_id
      and sp.purchase_id = v_purchase.id
      and sp.status = 'valid'
      and sp.idempotency_key is distinct from v_idem_key
      and sp.created_at <= v_first_idem_created_at;

    select coalesce(sum(sp.amount), 0) into v_new_paid_total
    from public.supplier_payments as sp
    where sp.organization_id = p_organization_id
      and sp.purchase_id = v_purchase.id
      and sp.status = 'valid';

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', sp.id,
          'accountId', sp.account_id,
          'accountName', fa.name,
          'amount', sp.amount,
          'paidAt', sp.paid_at,
          'reference', sp.reference,
          'note', sp.note,
          'reversed', (sp.status = 'reversed'),
          'reversedAt', sp.reversed_at,
          'reversalReason', sp.reversal_reason
        )
        order by sp.created_at, sp.id
      ),
      '[]'::jsonb
    ) into v_replay_payments
    from public.supplier_payments as sp
    join public.financial_accounts as fa
      on fa.id = sp.account_id
     and fa.organization_id = p_organization_id
    where sp.organization_id = p_organization_id
      and sp.purchase_id = v_purchase.id
      and sp.idempotency_key = v_idem_key;

    v_remaining_balance := greatest(0, v_purchase.total - v_new_paid_total);

    return jsonb_build_object(
      'purchaseId', v_purchase.id,
      'supplierId', v_purchase.supplier_id,
      'status', v_purchase.status,
      'obligationTotal', v_purchase.total,
      'previousPaid', greatest(0, v_previous_paid),
      'registeredAmount', v_registered_amount,
      'paidTotal', v_new_paid_total,
      'remainingBalance', v_remaining_balance,
      'fullyPaid', (v_remaining_balance = 0),
      'idempotentReplay', true,
      'payments', v_replay_payments
    );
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
    raise exception 'OBLIGATION_NOT_PAYABLE';
  end if;

  if v_purchase.total <= 0 then
    raise exception 'INVALID_OBLIGATION_TOTAL';
  end if;

  select s.name into v_supplier_name
  from public.suppliers as s
  where s.id = v_purchase.supplier_id
    and s.organization_id = p_organization_id;

  select coalesce(sum(sp.amount), 0) into v_previous_paid
  from public.supplier_payments as sp
  where sp.organization_id = p_organization_id
    and sp.purchase_id = v_purchase.id
    and sp.status = 'valid';

  v_current_balance := greatest(0, v_purchase.total - v_previous_paid);
  if v_current_balance <= 0 then
    raise exception 'OBLIGATION_ALREADY_PAID';
  end if;

  if v_registered_amount > v_current_balance then
    raise exception 'PAYMENT_EXCEEDS_BALANCE';
  end if;

  -- Valida y bloquea cuentas en orden determinístico por id.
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
  v_remaining_balance := greatest(0, v_purchase.total - v_new_paid_total);
  v_fully_paid := (v_remaining_balance = 0);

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

    insert into public.supplier_payments (
      organization_id,
      purchase_id,
      supplier_id,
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
      v_purchase.id,
      v_purchase.supplier_id,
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
      'outflow'::public.financial_direction,
      'supplier_payment'::public.financial_source,
      v_alloc.amount,
      v_paid_at,
      'supplier_payments',
      v_payment_id,
      case
        when v_fully_paid then 'Pago completo proveedor ' || coalesce(v_supplier_name, '')
        else 'Abono proveedor ' || coalesce(v_supplier_name, '')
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

  update public.purchases as pu
  set paid_total = v_new_paid_total,
      updated_at = v_now
  where pu.id = v_purchase.id
    and pu.organization_id = p_organization_id;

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
    case when v_fully_paid then 'supplier_payment.completed' else 'supplier_payment.partial_recorded' end,
    'purchases',
    v_purchase.id,
    jsonb_build_object(
      'supplier_id', v_purchase.supplier_id,
      'obligation_total', v_purchase.total,
      'previous_paid', v_previous_paid,
      'registered_amount', v_registered_amount,
      'paid_total', v_new_paid_total,
      'remaining_balance', v_remaining_balance,
      'fully_paid', v_fully_paid,
      'allocations', v_audit_allocations
    )
  );

  return jsonb_build_object(
    'purchaseId', v_purchase.id,
    'supplierId', v_purchase.supplier_id,
    'status', v_purchase.status,
    'obligationTotal', v_purchase.total,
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

revoke all on function public.record_supplier_payments(uuid, uuid, uuid, jsonb, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.record_supplier_payments(uuid, uuid, uuid, jsonb, timestamptz, text, text)
  to service_role;

-- ============================================================================
-- 5. RPC: public.reverse_supplier_payment
--    Reversión trazable de un abono a proveedor (sin borrar filas).
--    Crea contra-movimiento inflow / refund ligado vía reversal_of y actualiza
--    purchases.paid_total en la misma transacción.
-- ============================================================================
create or replace function public.reverse_supplier_payment(
  p_organization_id uuid,
  p_purchase_id uuid,
  p_payment_id uuid,
  p_actor_id uuid,
  p_reason text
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
  v_payment public.supplier_payments%rowtype;
  v_orig_movement_id uuid;
  v_orig_count integer := 0;
  v_now timestamptz := now();
  v_clean_reason text := nullif(trim(p_reason), '');
  v_paid_total numeric(14,2) := 0;
  v_remaining_balance numeric(14,2) := 0;
begin
  if p_organization_id is null or p_purchase_id is null or p_payment_id is null or p_actor_id is null then
    raise exception 'INVALID_REVERSAL_PARAMS';
  end if;

  if v_clean_reason is null or char_length(v_clean_reason) < 3 then
    raise exception 'REVERSAL_REASON_REQUIRED';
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
    raise exception 'OBLIGATION_NOT_PAYABLE';
  end if;

  select sp.* into v_payment
  from public.supplier_payments as sp
  where sp.id = p_payment_id
    and sp.purchase_id = v_purchase.id
    and sp.organization_id = p_organization_id
  for update;

  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;

  if v_payment.status = 'reversed' or v_payment.reversed_at is not null then
    raise exception 'PAYMENT_ALREADY_REVERSED';
  end if;

  for v_orig_movement_id in
    select fm.id
    from public.financial_movements as fm
    where fm.organization_id = p_organization_id
      and fm.source_table = 'supplier_payments'
      and fm.source_id = v_payment.id
      and fm.direction = 'outflow'::public.financial_direction
      and fm.source = 'supplier_payment'::public.financial_source
      and fm.account_id = v_payment.account_id
      and fm.amount = v_payment.amount
      and fm.reversal_of is null
    order by fm.id
    for update
  loop
    v_orig_count := v_orig_count + 1;
  end loop;

  if v_orig_count <> 1 or v_orig_movement_id is null then
    raise exception 'PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND';
  end if;

  update public.supplier_payments as sp
  set status = 'reversed',
      reversed_at = v_now,
      reversed_by = p_actor_id,
      reversal_reason = v_clean_reason
  where sp.id = v_payment.id
    and sp.organization_id = p_organization_id;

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
    'inflow'::public.financial_direction,
    'refund'::public.financial_source,
    v_payment.amount,
    v_now,
    'supplier_payments',
    v_payment.id,
    v_orig_movement_id,
    'Reversión pago a proveedor: ' || v_clean_reason,
    p_actor_id
  );

  select coalesce(sum(sp.amount), 0) into v_paid_total
  from public.supplier_payments as sp
  where sp.organization_id = p_organization_id
    and sp.purchase_id = v_purchase.id
    and sp.status = 'valid';

  v_remaining_balance := greatest(0, v_purchase.total - v_paid_total);

  update public.purchases as pu
  set paid_total = v_paid_total,
      updated_at = v_now
  where pu.id = v_purchase.id
    and pu.organization_id = p_organization_id;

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
    'supplier_payment.reversed',
    'purchases',
    v_purchase.id,
    jsonb_build_object(
      'supplier_id', v_purchase.supplier_id,
      'payment_id', v_payment.id,
      'reversed_amount', v_payment.amount,
      'original_movement_id', v_orig_movement_id,
      'reason', v_clean_reason,
      'paid_total', v_paid_total,
      'remaining_balance', v_remaining_balance
    )
  );

  return jsonb_build_object(
    'purchaseId', v_purchase.id,
    'paymentId', v_payment.id,
    'obligationTotal', v_purchase.total,
    'paidTotal', v_paid_total,
    'remainingBalance', v_remaining_balance,
    'reversedAt', v_now,
    'reversalReason', v_clean_reason
  );
end;
$$;

revoke all on function public.reverse_supplier_payment(uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.reverse_supplier_payment(uuid, uuid, uuid, uuid, text)
  to service_role;

-- ============================================================================
-- 6. RPC: public.cancel_supplier_obligation
--    Cancela una obligación únicamente si no tiene pagos válidos.
--    Nunca borra historial.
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
