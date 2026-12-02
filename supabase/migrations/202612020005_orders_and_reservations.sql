-- Migración 005: Carrito de portal, reservas atómicas de inventario y envío de pedidos.
-- Todas las funciones son SECURITY DEFINER y ejecutables únicamente por service_role.

alter table public.orders
  add column if not exists portal_session_id uuid
  references public.customer_portal_sessions(id) on delete set null;

create index if not exists orders_portal_session_status_idx
  on public.orders (portal_session_id, status);

-- Impide tener más de un carrito draft activo simultáneamente por sesión de portal.
create unique index if not exists orders_one_draft_per_portal_session_uidx
  on public.orders (portal_session_id)
  where status = 'draft' and portal_session_id is not null;

-- Impide reservas activas duplicadas para el mismo producto dentro del mismo pedido.
create unique index if not exists inventory_reservations_one_active_per_order_product_uidx
  on public.inventory_reservations (order_id, product_id)
  where status = 'active';

-- Impide líneas duplicadas del mismo producto dentro de un mismo carrito/pedido.
create unique index if not exists order_items_order_product_uidx
  on public.order_items (order_id, product_id)
  where product_id is not null;

-- Acelera la liberación de reservas vencidas.
create index if not exists inventory_reservations_active_expires_idx
  on public.inventory_reservations (expires_at)
  where status = 'active';

-- 1. Liberar reservas vencidas de forma idempotente, exacta y segura ante concurrencia.
create or replace function public.release_expired_inventory_reservations(
  p_organization_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_ref record;
  v_order public.orders%rowtype;
  v_res record;
  v_new_reserved integer;
  v_released_count integer := 0;
  v_subtotal numeric(14,2);
  v_shipping numeric(14,2);
begin
  -- Recorre en orden determinístico los pedidos que tengan al menos una reserva activa vencida.
  for v_order_ref in
    select distinct ir.order_id
    from public.inventory_reservations as ir
    where ir.status = 'active'
      and ir.expires_at <= now()
      and (p_organization_id is null or ir.organization_id = p_organization_id)
    order by ir.order_id
  loop
    select o.* into v_order
    from public.orders as o
    where o.id = v_order_ref.order_id
    for update skip locked;

    if v_order.id is null then
      continue;
    end if;

    if v_order.status = 'draft' then
      -- En borradores, libera únicamente las reservas vencidas en orden determinístico por product_id.
      for v_res in
        select ir.id, ir.organization_id, ir.product_id, ir.quantity
        from public.inventory_reservations as ir
        where ir.order_id = v_order.id
          and ir.status = 'active'
          and ir.expires_at <= now()
        order by ir.product_id, ir.id
        for update
      loop
        update public.inventory_balances as ib
        set reserved = ib.reserved - v_res.quantity,
            updated_at = now()
        where ib.product_id = v_res.product_id
          and ib.organization_id = v_res.organization_id
          and ib.reserved >= v_res.quantity
        returning ib.reserved into v_new_reserved;

        if not found then
          raise exception 'INVENTORY_RESERVATION_MISMATCH';
        end if;

        update public.inventory_reservations as ir
        set status = 'expired'::public.reservation_status,
            released_at = now()
        where ir.id = v_res.id;

        delete from public.order_items as oi
        where oi.order_id = v_order.id
          and oi.product_id = v_res.product_id;

        v_released_count := v_released_count + 1;
      end loop;

      select coalesce(sum(oi.line_total), 0) into v_subtotal
      from public.order_items as oi
      where oi.order_id = v_order.id;

      v_shipping := case
        when v_order.channel = 'retail' and v_subtotal > 0 and v_subtotal < 250000 then 12000
        else 0
      end;

      update public.orders as o
      set subtotal = v_subtotal,
          discount_total = 0,
          shipping_total = v_shipping,
          total = v_subtotal + v_shipping,
          updated_at = now()
      where o.id = v_order.id;

    elsif v_order.status = 'pending_confirmation' then
      -- En pedidos pendientes de confirmación, si vence al menos una reserva expira el pedido completo.
      if exists (
        select 1
        from public.inventory_reservations as ir
        where ir.order_id = v_order.id
          and ir.status = 'active'
          and ir.expires_at <= now()
      ) then
        -- Bloquea y libera TODAS las reservas activas restantes del pedido en orden determinístico.
        for v_res in
          select ir.id, ir.organization_id, ir.product_id, ir.quantity
          from public.inventory_reservations as ir
          where ir.order_id = v_order.id
            and ir.status = 'active'
          order by ir.product_id, ir.id
          for update
        loop
          update public.inventory_balances as ib
          set reserved = ib.reserved - v_res.quantity,
              updated_at = now()
          where ib.product_id = v_res.product_id
            and ib.organization_id = v_res.organization_id
            and ib.reserved >= v_res.quantity
          returning ib.reserved into v_new_reserved;

          if not found then
            raise exception 'INVENTORY_RESERVATION_MISMATCH';
          end if;

          update public.inventory_reservations as ir
          set status = 'expired'::public.reservation_status,
              released_at = now()
          where ir.id = v_res.id;

          v_released_count := v_released_count + 1;
        end loop;

        -- Conserva order_items como histórico y marca el pedido completo como expired.
        update public.orders as o
        set status = 'expired'::public.order_status,
            updated_at = now()
        where o.id = v_order.id;
      end if;

    else
      -- Salvaguarda para cualquier reserva activa vencida asociada a otros estados.
      for v_res in
        select ir.id, ir.organization_id, ir.product_id, ir.quantity
        from public.inventory_reservations as ir
        where ir.order_id = v_order.id
          and ir.status = 'active'
          and ir.expires_at <= now()
        order by ir.product_id, ir.id
        for update
      loop
        update public.inventory_balances as ib
        set reserved = ib.reserved - v_res.quantity,
            updated_at = now()
        where ib.product_id = v_res.product_id
          and ib.organization_id = v_res.organization_id
          and ib.reserved >= v_res.quantity
        returning ib.reserved into v_new_reserved;

        if not found then
          raise exception 'INVENTORY_RESERVATION_MISMATCH';
        end if;

        update public.inventory_reservations as ir
        set status = 'expired'::public.reservation_status,
            released_at = now()
        where ir.id = v_res.id;

        v_released_count := v_released_count + 1;
      end loop;
    end if;
  end loop;

  return v_released_count;
end;
$$;

revoke all on function public.release_expired_inventory_reservations(uuid)
  from public, anon, authenticated;
grant execute on function public.release_expired_inventory_reservations(uuid)
  to service_role;

-- 2. Obtener o crear el carrito draft activo de una sesión de portal.
create or replace function public.get_or_create_portal_cart(
  p_portal_session_id uuid
)
returns table (
  order_id uuid,
  order_number bigint,
  organization_id uuid,
  customer_id uuid,
  channel public.customer_channel,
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
declare
  v_session public.customer_portal_sessions%rowtype;
  v_customer public.customers%rowtype;
  v_order public.orders%rowtype;
  v_expires_at timestamptz;
begin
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

  select min(ir.expires_at) into v_expires_at
  from public.inventory_reservations as ir
  where ir.order_id = v_order.id
    and ir.status = 'active';

  return query select
    v_order.id,
    v_order.order_number,
    v_order.organization_id,
    v_order.customer_id,
    v_order.channel,
    v_order.subtotal,
    v_order.discount_total,
    v_order.shipping_total,
    v_order.total,
    v_expires_at;
end;
$$;

revoke all on function public.get_or_create_portal_cart(uuid)
  from public, anon, authenticated;
grant execute on function public.get_or_create_portal_cart(uuid)
  to service_role;

-- 3. Agregar o reemplazar la cantidad absoluta de un producto en el carrito,
--    calculando precios en el servidor y reservando stock atómicamente por 20 minutos.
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

-- 4. Eliminar un producto del carrito draft y liberar exactamente su reserva.
create or replace function public.remove_cart_item(
  p_portal_session_id uuid,
  p_product_id uuid
)
returns table (
  order_id uuid,
  subtotal numeric,
  discount_total numeric,
  shipping_total numeric,
  total numeric,
  remaining_items integer,
  available_stock integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.customer_portal_sessions%rowtype;
  v_order public.orders%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_balance public.inventory_balances%rowtype;
  v_available integer := 0;
  v_subtotal numeric(14,2);
  v_shipping numeric(14,2);
  v_total numeric(14,2);
  v_remaining integer;
begin
  select cps.* into v_session
  from public.customer_portal_sessions as cps
  where cps.id = p_portal_session_id
  for update;

  if v_session.id is null or v_session.revoked_at is not null or v_session.expires_at <= now() then
    raise exception 'PORTAL_SESSION_REQUIRED';
  end if;

  perform public.release_expired_inventory_reservations(v_session.organization_id);

  select o.* into v_order
  from public.orders as o
  where o.portal_session_id = v_session.id
    and o.organization_id = v_session.organization_id
    and o.status = 'draft'
  for update;

  if v_order.id is null then
    raise exception 'CART_EMPTY';
  end if;

  select ir.* into v_reservation
  from public.inventory_reservations as ir
  where ir.order_id = v_order.id
    and ir.product_id = p_product_id
    and ir.status = 'active'
  for update;

  if v_reservation.id is not null then
    update public.inventory_balances as ib
    set reserved = ib.reserved - v_reservation.quantity,
        updated_at = now()
    where ib.product_id = p_product_id
      and ib.organization_id = v_session.organization_id
      and ib.reserved >= v_reservation.quantity
    returning ib.* into v_balance;

    if not found then
      raise exception 'INVENTORY_RESERVATION_MISMATCH';
    end if;

    v_available := v_balance.on_hand - v_balance.reserved;

    update public.inventory_reservations as ir
    set status = 'released'::public.reservation_status,
        released_at = now()
    where ir.id = v_reservation.id;
  else
    select ib.* into v_balance
    from public.inventory_balances as ib
    where ib.product_id = p_product_id
      and ib.organization_id = v_session.organization_id;

    if v_balance.product_id is not null then
      v_available := v_balance.on_hand - v_balance.reserved;
    end if;
  end if;

  delete from public.order_items as oi
  where oi.order_id = v_order.id
    and oi.product_id = p_product_id;

  select coalesce(sum(oi.line_total), 0), count(*)::integer
    into v_subtotal, v_remaining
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
    v_subtotal,
    0::numeric,
    v_shipping,
    v_total,
    v_remaining,
    v_available;
end;
$$;

revoke all on function public.remove_cart_item(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.remove_cart_item(uuid, uuid)
  to service_role;

-- 5. Enviar el carrito draft como pedido pendiente de confirmación (extiende reservas a 24 horas).
create or replace function public.submit_portal_order(
  p_portal_session_id uuid,
  p_expected_order_id uuid default null
)
returns table (
  order_id uuid,
  order_number bigint,
  channel public.customer_channel,
  status public.order_status,
  subtotal numeric,
  discount_total numeric,
  shipping_total numeric,
  total numeric,
  reservation_expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.customer_portal_sessions%rowtype;
  v_customer public.customers%rowtype;
  v_order public.orders%rowtype;
  v_expected public.orders%rowtype;
  v_item record;
  v_product public.products%rowtype;
  v_balance public.inventory_balances%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_unit_price numeric(14,2);
  v_tier_price numeric(14,2);
  v_line_total numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_shipping numeric(14,2) := 0;
  v_total numeric(14,2) := 0;
  v_item_count integer := 0;
  v_hold_until timestamptz := now() + interval '24 hours';
begin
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

  -- Si el cliente reenvía un order_id específico que ya fue enviado, rechaza con CART_ALREADY_SUBMITTED.
  if p_expected_order_id is not null then
    select o.* into v_expected
    from public.orders as o
    where o.id = p_expected_order_id
      and o.portal_session_id = v_session.id
      and o.organization_id = v_session.organization_id;

    if v_expected.id is not null and v_expected.status <> 'draft' then
      raise exception 'CART_ALREADY_SUBMITTED';
    end if;
  end if;

  select o.* into v_order
  from public.orders as o
  where o.portal_session_id = v_session.id
    and o.organization_id = v_session.organization_id
    and o.status = 'draft'
  for update;

  if v_order.id is null then
    if p_expected_order_id is not null then
      raise exception 'CART_MISMATCH';
    end if;
    raise exception 'CART_EMPTY';
  end if;

  -- Exige coincidencia exacta cuando el cliente envía el ID del carrito que confirmó.
  if p_expected_order_id is not null and v_order.id <> p_expected_order_id then
    raise exception 'CART_MISMATCH';
  end if;

  -- Recorre todos los ítems en orden determinístico por product_id para evitar interbloqueos.
  for v_item in
    select oi.id, oi.product_id, oi.quantity
    from public.order_items as oi
    where oi.order_id = v_order.id
    order by oi.product_id
  loop
    v_item_count := v_item_count + 1;

    select p.* into v_product
    from public.products as p
    where p.id = v_item.product_id
      and p.organization_id = v_session.organization_id
      and p.active = true;

    if v_product.id is null then
      raise exception 'PRODUCT_NOT_FOUND';
    end if;

    select ib.* into v_balance
    from public.inventory_balances as ib
    where ib.product_id = v_product.id
      and ib.organization_id = v_session.organization_id
    for update;

    if v_balance.product_id is null or v_balance.on_hand < v_item.quantity or v_balance.reserved > v_balance.on_hand then
      raise exception 'INSUFFICIENT_STOCK';
    end if;

    select ir.* into v_reservation
    from public.inventory_reservations as ir
    where ir.order_id = v_order.id
      and ir.product_id = v_product.id
      and ir.status = 'active'
      and ir.expires_at > now()
    for update;

    if v_reservation.id is null or v_reservation.quantity <> v_item.quantity then
      raise exception 'RESERVATION_EXPIRED';
    end if;

    -- Recalcula precio oficial en el servidor antes de confirmar el envío.
    if v_session.channel = 'retail' then
      v_unit_price := v_product.retail_price;
    else
      if v_item.quantity < v_product.wholesale_minimum then
        raise exception 'WHOLESALE_MINIMUM_NOT_MET';
      end if;

      select ppt.unit_price into v_tier_price
      from public.product_price_tiers as ppt
      where ppt.product_id = v_product.id
        and ppt.channel = 'wholesale'::public.customer_channel
        and ppt.minimum_quantity <= v_item.quantity
      order by ppt.minimum_quantity desc
      limit 1;

      v_unit_price := coalesce(v_tier_price, v_product.wholesale_price);
    end if;

    v_line_total := round(v_unit_price * v_item.quantity, 2);
    v_subtotal := v_subtotal + v_line_total;

    update public.order_items as oi
    set sku_snapshot = v_product.sku,
        name_snapshot = v_product.name,
        unit_price = v_unit_price,
        unit_cost_snapshot = v_product.cost,
        line_total = v_line_total
    where oi.id = v_item.id;

    -- Mantiene la reserva activa y la extiende a 24 horas (on_hand no se descuenta todavía).
    update public.inventory_reservations as ir
    set expires_at = v_hold_until
    where ir.id = v_reservation.id;
  end loop;

  if v_item_count = 0 then
    raise exception 'CART_EMPTY';
  end if;

  v_shipping := case
    when v_session.channel = 'retail' and v_subtotal > 0 and v_subtotal < 250000 then 12000
    else 0
  end;
  v_total := v_subtotal + v_shipping;

  update public.orders as o
  set status = 'pending_confirmation'::public.order_status,
      subtotal = v_subtotal,
      discount_total = 0,
      shipping_total = v_shipping,
      total = v_total,
      customer_name_snapshot = v_customer.full_name,
      customer_phone_snapshot = v_customer.phone,
      updated_at = now()
  where o.id = v_order.id
  returning o.* into v_order;

  -- Registra el envío del pedido en audit_log (actor_id es NULL porque proviene de sesión de cliente).
  insert into public.audit_log (
    organization_id,
    actor_id,
    action,
    entity_table,
    entity_id,
    after_data
  ) values (
    v_order.organization_id,
    null,
    'order.submitted_by_portal',
    'orders',
    v_order.id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'customer_id', v_order.customer_id,
      'channel', v_order.channel,
      'items_count', v_item_count,
      'total', v_order.total,
      'reservation_expires_at', v_hold_until
    )
  );

  return query select
    v_order.id,
    v_order.order_number,
    v_order.channel,
    v_order.status,
    v_order.subtotal,
    v_order.discount_total,
    v_order.shipping_total,
    v_order.total,
    v_hold_until;
end;
$$;

revoke all on function public.submit_portal_order(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.submit_portal_order(uuid, uuid)
  to service_role;
