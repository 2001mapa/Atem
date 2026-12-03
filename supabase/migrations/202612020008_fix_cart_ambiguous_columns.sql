-- Migración 008: Corrige error 42702 (column reference "order_id" is ambiguous) en public.upsert_cart_item.
-- Causa: RETURNS TABLE expone variables de salida llamadas order_id y product_id que entran en conflicto
-- con la cláusula ON CONFLICT (order_id, product_id) WHERE product_id IS NOT NULL (índice order_items_order_product_uidx).
-- Todas las variables internas de la función usan prefijos p_/v_, por lo que #variable_conflict use_column
-- resuelve de forma explícita y segura las referencias no calificadas hacia las columnas SQL.

create or replace function public.upsert_cart_item(
  p_portal_session_id uuid,
  p_product_id uuid,
  p_quantity integer
)
returns table (
  order_id uuid,
  order_number bigint,
  product_id uuid,
  quantity integer,
  unit_price numeric,
  line_total numeric,
  available_stock integer,
  subtotal numeric,
  discount_total numeric,
  shipping_total numeric,
  total numeric,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_session public.customer_portal_sessions%rowtype;
  v_customer public.customers%rowtype;
  v_order public.orders%rowtype;
  v_product public.products%rowtype;
  v_balance public.inventory_balances%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_existing_qty integer := 0;
  v_available_for_order integer := 0;
  v_delta integer := 0;
  v_unit_price numeric(14,2);
  v_tier_price numeric(14,2);
  v_line_total numeric(14,2);
  v_subtotal numeric(14,2);
  v_shipping numeric(14,2);
  v_total numeric(14,2);
  v_expires_at timestamptz := now() + interval '20 minutes';
begin
  if p_quantity is null or p_quantity <= 0 or p_quantity > 100000 then
    raise exception 'INVALID_QUANTITY';
  end if;

  -- Serializa modificaciones concurrentes de la misma sesión de portal.
  select cps.* into v_session
  from public.customer_portal_sessions as cps
  where cps.id = p_portal_session_id
  for update;

  if v_session.id is null or v_session.revoked_at is not null or v_session.expires_at <= now() then
    raise exception 'PORTAL_SESSION_REQUIRED';
  end if;

  select c.* into v_customer
  from public.customers as c
  where c.id = v_session.customer_id
    and c.organization_id = v_session.organization_id
    and c.active = true;

  if v_customer.id is null then
    raise exception 'PORTAL_SESSION_REQUIRED';
  end if;

  perform public.release_expired_inventory_reservations(v_session.organization_id);

  -- Verifica que el producto pertenezca a la organización y esté activo.
  select p.* into v_product
  from public.products as p
  where p.id = p_product_id
    and p.organization_id = v_session.organization_id
    and p.active = true;

  if v_product.id is null then
    raise exception 'PRODUCT_NOT_FOUND';
  end if;

  -- Resuelve precio unitario exclusivamente en el servidor según el canal de la sesión.
  if v_session.channel = 'retail' then
    v_unit_price := v_product.retail_price;
  else
    if p_quantity < v_product.wholesale_minimum then
      raise exception 'WHOLESALE_MINIMUM_NOT_MET';
    end if;

    select ppt.unit_price into v_tier_price
    from public.product_price_tiers as ppt
    where ppt.product_id = v_product.id
      and ppt.channel = 'wholesale'::public.customer_channel
      and ppt.minimum_quantity <= p_quantity
    order by ppt.minimum_quantity desc
    limit 1;

    v_unit_price := coalesce(v_tier_price, v_product.wholesale_price);
  end if;

  -- Obtiene o crea el borrador activo de la sesión.
  select o.* into v_order
  from public.orders as o
  where o.portal_session_id = v_session.id
    and o.organization_id = v_session.organization_id
    and o.status = 'draft'
  for update;

  if v_order.id is null then
    insert into public.orders as o (
      organization_id,
      customer_id,
      portal_session_id,
      channel,
      source,
      status,
      customer_name_snapshot,
      customer_phone_snapshot,
      subtotal,
      discount_total,
      shipping_total,
      total
    ) values (
      v_session.organization_id,
      v_customer.id,
      v_session.id,
      v_session.channel,
      'catalog'::public.order_source,
      'draft'::public.order_status,
      v_customer.full_name,
      v_customer.phone,
      0,
      0,
      0,
      0
    ) returning o.* into v_order;
  end if;

  -- Bloquea el saldo de inventario del producto para impedir sobreventa concurrente.
  select ib.* into v_balance
  from public.inventory_balances as ib
  where ib.product_id = v_product.id
    and ib.organization_id = v_session.organization_id
  for update;

  if v_balance.product_id is null then
    raise exception 'INSUFFICIENT_STOCK';
  end if;

  select ir.* into v_reservation
  from public.inventory_reservations as ir
  where ir.order_id = v_order.id
    and ir.product_id = v_product.id
    and ir.status = 'active'
  for update;

  if v_reservation.id is not null then
    v_existing_qty := v_reservation.quantity;
  end if;

  v_available_for_order := (v_balance.on_hand - v_balance.reserved) + v_existing_qty;
  if p_quantity > v_available_for_order then
    raise exception 'INSUFFICIENT_STOCK';
  end if;

  v_delta := p_quantity - v_existing_qty;

  update public.inventory_balances as ib
  set reserved = ib.reserved + v_delta,
      updated_at = now()
  where ib.product_id = v_product.id
    and ib.organization_id = v_session.organization_id
    and ib.reserved + v_delta >= 0
    and ib.reserved + v_delta <= ib.on_hand
  returning ib.* into v_balance;

  if not found then
    raise exception 'INVENTORY_RESERVATION_MISMATCH';
  end if;

  if v_reservation.id is not null then
    update public.inventory_reservations as ir
    set quantity = p_quantity,
        expires_at = v_expires_at
    where ir.id = v_reservation.id;
  else
    insert into public.inventory_reservations (
      organization_id,
      order_id,
      product_id,
      quantity,
      status,
      expires_at
    ) values (
      v_session.organization_id,
      v_order.id,
      v_product.id,
      p_quantity,
      'active'::public.reservation_status,
      v_expires_at
    );
  end if;

  -- Renueva el vencimiento de 20 minutos para todas las reservas activas del mismo carrito draft.
  update public.inventory_reservations as ir
  set expires_at = v_expires_at
  where ir.order_id = v_order.id
    and ir.status = 'active';

  v_line_total := round(v_unit_price * p_quantity, 2);

  insert into public.order_items (
    order_id,
    product_id,
    sku_snapshot,
    name_snapshot,
    quantity,
    unit_price,
    unit_cost_snapshot,
    discount,
    line_total
  ) values (
    v_order.id,
    v_product.id,
    v_product.sku,
    v_product.name,
    p_quantity,
    v_unit_price,
    v_product.cost,
    0,
    v_line_total
  )
  on conflict (order_id, product_id) where product_id is not null
  do update set
    sku_snapshot = excluded.sku_snapshot,
    name_snapshot = excluded.name_snapshot,
    quantity = excluded.quantity,
    unit_price = excluded.unit_price,
    unit_cost_snapshot = excluded.unit_cost_snapshot,
    discount = excluded.discount,
    line_total = excluded.line_total;

  select coalesce(sum(oi.line_total), 0) into v_subtotal
  from public.order_items as oi
  where oi.order_id = v_order.id;

  v_shipping := case
    when v_session.channel = 'retail' and v_subtotal > 0 and v_subtotal < 250000 then 12000
    else 0
  end;
  v_total := v_subtotal + v_shipping;

  update public.orders as o
  set subtotal = v_subtotal,
      discount_total = 0,
      shipping_total = v_shipping,
      total = v_total,
      updated_at = now()
  where o.id = v_order.id;

  return query select
    v_order.id,
    v_order.order_number,
    v_product.id,
    p_quantity,
    v_unit_price,
    v_line_total,
    (v_balance.on_hand - v_balance.reserved),
    v_subtotal,
    0::numeric,
    v_shipping,
    v_total,
    v_expires_at;
end;
$$;

revoke all on function public.upsert_cart_item(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.upsert_cart_item(uuid, uuid, integer)
  to service_role;
