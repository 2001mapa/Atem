-- Migración 015: Anulación atómica de venta pagada y reembolso completo
-- (void_paid_order_and_refund).
-- - Aditiva e idempotente: no modifica migraciones 001-014 ni usa DELETE/TRUNCATE/DROP.
-- - Reutiliza enums existentes sin alterarlos:
--     * inventory_reservations.status = 'released' (liberación por anulación de venta)
--     * inventory_movements.movement_type = 'return_in' (reposición positiva con reversal_of)
--     * financial_movements: direction = 'outflow', source = 'refund' con reversal_of
-- - Protege contra doble reembolso y doble reposición mediante índices únicos parciales
--   en reversal_of y bloqueo transaccional pg_advisory_xact_lock(hashtextextended(...)).
-- - SECURITY DEFINER con SET search_path = public, ejecutable solo por service_role.

-- ============================================================================
-- 1. Columnas mínimas en public.orders e índices únicos contra duplicación
-- ============================================================================
alter table public.orders
  add column if not exists cancelled_by uuid references public.profiles(id),
  add column if not exists cancel_reason text,
  add column if not exists void_idempotency_key text,
  add column if not exists void_idempotency_fingerprint text,
  add column if not exists void_refunded_total numeric(14,2),
  add column if not exists void_reversed_payments_count integer,
  add column if not exists void_restored_units integer;

create unique index if not exists orders_org_void_idempotency_uidx
  on public.orders (organization_id, void_idempotency_key)
  where void_idempotency_key is not null;

-- Garantiza integridad previa antes de crear índice único en inventory_movements.reversal_of
do $$
begin
  if exists (
    select 1
    from public.inventory_movements
    where reversal_of is not null
    group by reversal_of
    having count(*) > 1
  ) then
    raise exception 'DUPLICATE_INVENTORY_REVERSALS_DETECTED';
  end if;
end $$;

create unique index if not exists inventory_movements_reversal_of_uidx
  on public.inventory_movements (reversal_of)
  where reversal_of is not null;

-- Asegura existencia idempotente del índice único en financial_movements.reversal_of
create unique index if not exists financial_movements_reversal_of_uidx
  on public.financial_movements (reversal_of)
  where reversal_of is not null;

-- ============================================================================
-- 2. RPC atómica: public.void_paid_order_and_refund
--    Anula un pedido pagado (confirmed, preparing o ready; nunca delivered) en
--    una sola transacción:
--      1. Marca todos los pagos válidos como 'reversed' (sin borrarlos).
--      2. Inserta contra-movimiento outflow/refund por cada pago con reversal_of.
--      3. Repone inventory_balances.on_hand += cantidad vendida (sin subir reserved)
--         e inserta movimiento return_in (+cantidad) con reversal_of al sale original.
--      4. Cambia reservas converted a 'released' (sin reactivarlas como 'active').
--      5. Cambia el pedido a 'cancelled' conservando totales y snapshots históricos.
--      6. Recalcula customers.last_purchase_at con la última compra válida no cancelada.
--      7. Registra auditoría order.paid_order_voided_and_refunded.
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

  -- 1. Valida actor activo y rol autorizado (owner / admin) dentro de la organización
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

  -- 2. Fingerprint determinístico + bloqueo transaccional seguro con hashtextextended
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

  -- 3. Verifica idempotencia exacta antes de mutar cualquier dato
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

  -- 4. Bloquea el pedido objetivo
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

  -- 5. Verifica pagos válidos y saldo en cero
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

  -- 6. Revierte todos los pagos válidos (sin borrar) y crea outflow/refund con reversal_of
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

  -- 7. Repone inventario exactamente una vez por cada movimiento 'sale' del pedido
  --    (on_hand += cantidad vendida; reserved NO se aumenta; return_in con reversal_of)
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

    insert into public.inventory_movements (
      organization_id,
      product_id,
      movement_type,
      quantity,
      unit_cost,
      source_table,
      source_id,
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
      v_sale_mov.id,
      'Reposición por anulación Pedido #' || v_order.order_number,
      p_actor_id
    );

    v_restored_units := v_restored_units + abs(v_sale_mov.quantity);
  end loop;

  if v_sale_count = 0 then
    raise exception 'SALE_INVENTORY_MOVEMENT_NOT_FOUND';
  end if;

  -- 8. Cambia reservas convertidas a 'released' (nunca las reactiva como 'active')
  update public.inventory_reservations as ir
  set status = 'released'::public.reservation_status,
      released_at = coalesce(ir.released_at, v_now)
  where ir.organization_id = p_organization_id
    and ir.order_id = v_order.id
    and ir.status = 'converted'::public.reservation_status;

  -- 9. Cambia el pedido a 'cancelled' conservando total, productos y snapshots históricos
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

  -- 10. Recalcula customers.last_purchase_at con la última compra válida no cancelada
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

  -- 11. Registra auditoría trazable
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
