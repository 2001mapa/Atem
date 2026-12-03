-- Migración 009: Gestión administrativa de pedidos, revisión previa al pago,
-- registro transaccional de pago completo (conversión de reserva a venta) y cancelación.
-- Todas las funciones son SECURITY DEFINER con search_path = public y ejecutables solo por service_role.

alter table public.orders
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references public.profiles(id);

-- Garantiza a nivel de base de datos que el canal de un pedido (retail/wholesale)
-- nunca pueda modificarse después de su creación.
create or replace function public.prevent_order_channel_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.channel is distinct from old.channel then
    raise exception 'ORDER_CHANNEL_IMMUTABLE';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_order_channel_mutation()
  from public, anon, authenticated;
grant execute on function public.prevent_order_channel_mutation()
  to service_role;

drop trigger if exists orders_prevent_channel_mutation on public.orders;
create trigger orders_prevent_channel_mutation
  before update on public.orders
  for each row
  execute function public.prevent_order_channel_mutation();

-- 1. Marcar un pedido pending_confirmation como revisado (sin cambiar status a confirmed).
create or replace function public.review_admin_order(
  p_organization_id uuid,
  p_order_id uuid,
  p_actor_id uuid
)
returns table (
  order_id uuid,
  order_number bigint,
  channel public.customer_channel,
  status public.order_status,
  reviewed_at timestamptz,
  reviewed_by uuid
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_order public.orders%rowtype;
  v_now timestamptz := now();
begin
  if p_organization_id is null or p_order_id is null or p_actor_id is null then
    raise exception 'INVALID_ORDER_PARAMS';
  end if;

  select o.* into v_order
  from public.orders as o
  where o.id = p_order_id
    and o.organization_id = p_organization_id
  for update;

  if v_order.id is null then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status <> 'pending_confirmation'::public.order_status then
    raise exception 'ORDER_NOT_REVIEWABLE';
  end if;

  if v_order.reviewed_at is null then
    update public.orders as o
    set reviewed_at = v_now,
        reviewed_by = p_actor_id,
        updated_at = v_now
    where o.id = v_order.id
      and o.organization_id = p_organization_id
    returning o.* into v_order;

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
      'order.reviewed',
      'orders',
      v_order.id,
      jsonb_build_object(
        'order_number', v_order.order_number,
        'channel', v_order.channel,
        'status', v_order.status,
        'reviewed_at', v_order.reviewed_at
      )
    );
  end if;

  return query select
    v_order.id,
    v_order.order_number,
    v_order.channel,
    v_order.status,
    v_order.reviewed_at,
    v_order.reviewed_by;
end;
$$;

revoke all on function public.review_admin_order(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.review_admin_order(uuid, uuid, uuid)
  to service_role;

-- 2. Registrar pago completo de un pedido pending_confirmation:
--    - Verifica pertenencia a la organización, estado pending_confirmation y reserva vigente.
--    - Bloquea reservas e inventory_balances en orden determinístico por product_id.
--    - Descuenta on_hand y reserved exactamente, marca reservas como converted y crea inventory_movements (sale).
--    - Inserta payment + financial_movement (inflow / sale_payment), cambia status a confirmed y registra audit_log.
create or replace function public.record_order_full_payment(
  p_organization_id uuid,
  p_order_id uuid,
  p_actor_id uuid,
  p_account_id uuid,
  p_reference text default null,
  p_note text default null
)
returns table (
  order_id uuid,
  order_number bigint,
  channel public.customer_channel,
  status public.order_status,
  total numeric,
  payment_id uuid,
  confirmed_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_order public.orders%rowtype;
  v_account public.financial_accounts%rowtype;
  v_item record;
  v_reservation public.inventory_reservations%rowtype;
  v_balance public.inventory_balances%rowtype;
  v_item_count integer := 0;
  v_payment_id uuid;
  v_now timestamptz := now();
  v_clean_ref text := nullif(trim(p_reference), '');
  v_clean_note text := nullif(trim(p_note), '');
begin
  if p_organization_id is null or p_order_id is null or p_actor_id is null or p_account_id is null then
    raise exception 'INVALID_PAYMENT_PARAMS';
  end if;

  select o.* into v_order
  from public.orders as o
  where o.id = p_order_id
    and o.organization_id = p_organization_id
  for update;

  if v_order.id is null then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status = 'confirmed'::public.order_status then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  if v_order.status <> 'pending_confirmation'::public.order_status then
    raise exception 'ORDER_NOT_PAYABLE';
  end if;

  if v_order.total <= 0 then
    raise exception 'ORDER_INVALID_TOTAL';
  end if;

  if exists (
    select 1
    from public.payments as pay
    where pay.order_id = v_order.id
      and pay.organization_id = p_organization_id
  ) then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  select fa.* into v_account
  from public.financial_accounts as fa
  where fa.id = p_account_id
    and fa.organization_id = p_organization_id
    and fa.active = true;

  if v_account.id is null then
    raise exception 'ACCOUNT_NOT_FOUND';
  end if;

  -- Bloquea reservas y saldos de inventario en orden determinístico por product_id.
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

    if v_reservation.id is null
       or v_reservation.expires_at <= v_now
       or v_reservation.quantity <> v_item.quantity then
      raise exception 'RESERVATION_EXPIRED';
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
  end loop;

  if v_item_count = 0 then
    raise exception 'ORDER_EMPTY';
  end if;

  insert into public.payments (
    organization_id,
    order_id,
    account_id,
    amount,
    paid_at,
    reference,
    note,
    created_by
  ) values (
    p_organization_id,
    v_order.id,
    v_account.id,
    v_order.total,
    v_now,
    v_clean_ref,
    v_clean_note,
    p_actor_id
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
    v_order.total,
    v_now,
    'payments',
    v_payment_id,
    'Pago completo pedido #' || v_order.order_number,
    p_actor_id
  );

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
    'order.payment_recorded',
    'orders',
    v_order.id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'channel', v_order.channel,
      'total', v_order.total,
      'payment_id', v_payment_id,
      'account_id', v_account.id,
      'account_name', v_account.name,
      'reference', v_clean_ref
    )
  );

  return query select
    v_order.id,
    v_order.order_number,
    v_order.channel,
    v_order.status,
    v_order.total,
    v_payment_id,
    v_order.confirmed_at;
end;
$$;

revoke all on function public.record_order_full_payment(uuid, uuid, uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.record_order_full_payment(uuid, uuid, uuid, uuid, text, text)
  to service_role;

-- 3. Cancelar un pedido pending_confirmation no pagado:
--    - Libera reserved exactamente sin modificar on_hand.
--    - Marca reservas como released, cambia pedido a cancelled y registra audit_log.
create or replace function public.cancel_admin_order(
  p_organization_id uuid,
  p_order_id uuid,
  p_actor_id uuid,
  p_reason text default null
)
returns table (
  order_id uuid,
  order_number bigint,
  channel public.customer_channel,
  status public.order_status,
  cancelled_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_order public.orders%rowtype;
  v_res record;
  v_now timestamptz := now();
  v_clean_reason text := nullif(trim(p_reason), '');
begin
  if p_organization_id is null or p_order_id is null or p_actor_id is null then
    raise exception 'INVALID_CANCEL_PARAMS';
  end if;

  select o.* into v_order
  from public.orders as o
  where o.id = p_order_id
    and o.organization_id = p_organization_id
  for update;

  if v_order.id is null then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status <> 'pending_confirmation'::public.order_status then
    raise exception 'ORDER_NOT_CANCELLABLE';
  end if;

  if exists (
    select 1
    from public.payments as pay
    where pay.order_id = v_order.id
      and pay.organization_id = p_organization_id
  ) then
    raise exception 'ORDER_ALREADY_PAID';
  end if;

  -- Libera reservas activas en orden determinístico por product_id (on_hand no se modifica).
  for v_res in
    select ir.id, ir.product_id, ir.quantity
    from public.inventory_reservations as ir
    where ir.order_id = v_order.id
      and ir.organization_id = p_organization_id
      and ir.status = 'active'::public.reservation_status
    order by ir.product_id, ir.id
    for update
  loop
    update public.inventory_balances as ib
    set reserved = ib.reserved - v_res.quantity,
        updated_at = v_now
    where ib.product_id = v_res.product_id
      and ib.organization_id = p_organization_id
      and ib.reserved >= v_res.quantity;

    if not found then
      raise exception 'INVENTORY_RESERVATION_MISMATCH';
    end if;

    update public.inventory_reservations as ir
    set status = 'released'::public.reservation_status,
        released_at = v_now
    where ir.id = v_res.id;
  end loop;

  update public.orders as o
  set status = 'cancelled'::public.order_status,
      cancelled_at = v_now,
      updated_at = v_now
  where o.id = v_order.id
    and o.organization_id = p_organization_id
  returning o.* into v_order;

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
    'order.cancelled',
    'orders',
    v_order.id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'channel', v_order.channel,
      'total', v_order.total,
      'reason', v_clean_reason
    )
  );

  return query select
    v_order.id,
    v_order.order_number,
    v_order.channel,
    v_order.status,
    v_order.cancelled_at;
end;
$$;

revoke all on function public.cancel_admin_order(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.cancel_admin_order(uuid, uuid, uuid, text)
  to service_role;
