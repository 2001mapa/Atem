-- Migración 013: Corrección puntual de v_lock_key en public.record_order_payments.
-- Reemplaza el casteo inválido de texto hexadecimal a bit por
-- hashtextextended(lower(p_organization_id::text) || ':' || v_idem_key, 0),
-- que devuelve bigint directamente para pg_advisory_xact_lock.
-- No modifica tablas, datos ni migraciones anteriores.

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

  -- Verifica que el actor pertenezca a la organización y esté activo.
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

  -- Valida sintácticamente todas las asignaciones (tipos, montos > 0, cuentas únicas)
  -- antes de construir el fingerprint determinístico.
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

  -- Construye el fingerprint determinístico SHA-256 de la solicitud normalizada.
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

  -- Bloqueo transaccional determinístico por (organization_id, idempotency_key)
  -- usando hashtextextended directamente a bigint (sin conversión hexadecimal a bit).
  v_lock_key := hashtextextended(
    lower(p_organization_id::text) || ':' || v_idem_key,
    0
  );
  perform pg_advisory_xact_lock(v_lock_key);

  -- Verifica si la clave de idempotencia ya existe en la organización.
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

  -- Bloqueo exclusivo del pedido para serializar pagos concurrentes sobre el mismo saldo.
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

  -- Calcula pagos válidos previos y saldo real actual.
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

  -- Bloquea y valida todas las cuentas financieras en orden determinístico por id.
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

  -- Valida reservas en orden determinístico por product_id.
  -- Si el pago completa el saldo (v_fully_paid = true), convierte reservas y descuenta inventario.
  -- Si queda saldo pendiente, conserva reservas activas y NO toca inventory_balances.on_hand.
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

      insert into public.inventory_movements (
        organization_id,
        product_id,
        movement_type,
        quantity,
        unit_cost,
        source_table,
        source_id,
        note,
        created_by
      ) values (
        p_organization_id,
        v_item.product_id,
        'sale'::public.stock_movement_type,
        -v_item.quantity,
        v_item.unit_cost_snapshot,
        'orders',
        v_order.id,
        'Venta confirmada pedido #' || v_order.order_number,
        p_actor_id
      );
    end if;
  end loop;

  if v_item_count = 0 then
    raise exception 'ORDER_EMPTY';
  end if;

  -- Inserta 1 pago (con mismo idempotency_key e idempotency_fingerprint) + 1 financial_movement por asignación.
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
