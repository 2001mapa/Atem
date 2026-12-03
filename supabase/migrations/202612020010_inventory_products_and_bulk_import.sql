-- Migración 010: Gestión transaccional de productos individuales, escalas mayoristas,
-- balance/movimiento inicial de inventario e importación masiva atómica desde Excel.
-- Todas las funciones son SECURITY DEFINER con search_path = public y ejecutables únicamente por service_role.

create or replace function public.upsert_admin_product(
  p_organization_id uuid,
  p_actor_id uuid,
  p_product_id uuid,
  p_sku text,
  p_name text,
  p_description text,
  p_category_name text,
  p_cost numeric,
  p_retail_price numeric,
  p_wholesale_price numeric,
  p_wholesale_minimum integer,
  p_initial_stock integer,
  p_image_url text,
  p_active boolean,
  p_tiers jsonb default '[]'::jsonb,
  p_allow_update_by_sku boolean default false,
  p_movement_note text default 'Carga inicial'
)
returns table (
  product_id uuid,
  sku text,
  created boolean,
  tiers_count integer
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_sku text := upper(trim(coalesce(p_sku, '')));
  v_name text := trim(coalesce(p_name, ''));
  v_desc text := trim(coalesce(p_description, ''));
  v_cat_name text := trim(coalesce(p_category_name, ''));
  v_cat_slug text;
  v_cat_id uuid;
  v_image_url text := nullif(trim(coalesce(p_image_url, '')), '');
  v_existing public.products%rowtype;
  v_product public.products%rowtype;
  v_created boolean := false;
  v_tier record;
  v_prev_min integer := 0;
  v_prev_price numeric := null;
  v_tiers_count integer := 0;
  v_now timestamptz := now();
begin
  if p_organization_id is null or p_actor_id is null then
    raise exception 'INVALID_PRODUCT_PARAMS';
  end if;
  if length(v_sku) < 1 or length(v_sku) > 64 then
    raise exception 'INVALID_SKU';
  end if;
  if length(v_name) < 2 or length(v_name) > 160 then
    raise exception 'INVALID_PRODUCT_NAME';
  end if;
  if length(v_desc) < 1 or length(v_desc) > 800 then
    raise exception 'INVALID_PRODUCT_DESCRIPTION';
  end if;
  if length(v_cat_name) < 1 or length(v_cat_name) > 80 then
    raise exception 'INVALID_CATEGORY';
  end if;
  if p_cost is null or p_cost < 0 then
    raise exception 'INVALID_COST';
  end if;
  if p_retail_price is null or p_retail_price <= 0 then
    raise exception 'INVALID_RETAIL_PRICE';
  end if;
  if p_wholesale_price is null or p_wholesale_price <= 0 then
    raise exception 'INVALID_WHOLESALE_PRICE';
  end if;
  if p_wholesale_minimum is null or p_wholesale_minimum < 1 then
    raise exception 'INVALID_WHOLESALE_MINIMUM';
  end if;
  if p_initial_stock is null or p_initial_stock < 0 then
    raise exception 'INVALID_INITIAL_STOCK';
  end if;
  if p_tiers is not null and jsonb_typeof(p_tiers) <> 'array' then
    raise exception 'INVALID_TIERS';
  end if;

  -- Valida escalas mayoristas ordenadas de menor a mayor sin duplicados ni incrementos de precio.
  for v_tier in
    select
      (elem ->> 'minimumQuantity')::integer as min_qty,
      (elem ->> 'unitPrice')::numeric as unit_price
    from jsonb_array_elements(coalesce(p_tiers, '[]'::jsonb)) as elem
    order by (elem ->> 'minimumQuantity')::integer asc
  loop
    if v_tier.min_qty is null or v_tier.min_qty < 1 then
      raise exception 'INVALID_TIER_QUANTITY';
    end if;
    if v_tier.unit_price is null or v_tier.unit_price <= 0 then
      raise exception 'INVALID_TIER_PRICE';
    end if;
    if v_tier.min_qty = v_prev_min then
      raise exception 'DUPLICATE_TIER_QUANTITY';
    end if;
    if v_prev_price is not null and v_tier.unit_price > v_prev_price then
      raise exception 'INVALID_TIER_PRICE_ORDER';
    end if;
    v_prev_min := v_tier.min_qty;
    v_prev_price := v_tier.unit_price;
    v_tiers_count := v_tiers_count + 1;
  end loop;

  -- Resuelve o crea la categoría de la organización de forma segura.
  v_cat_slug := trim(both '-' from regexp_replace(lower(v_cat_name), '[^a-z0-9]+', '-', 'g'));
  if v_cat_slug = '' then
    v_cat_slug := 'categoria';
  end if;

  insert into public.categories (organization_id, name, slug, active)
  values (p_organization_id, v_cat_name, v_cat_slug, true)
  on conflict (organization_id, slug) do update
    set active = true
  returning id into v_cat_id;

  if p_product_id is not null then
    select p.* into v_existing
    from public.products as p
    where p.id = p_product_id
      and p.organization_id = p_organization_id
    for update;

    if v_existing.id is null then
      raise exception 'PRODUCT_NOT_FOUND';
    end if;
  else
    select p.* into v_existing
    from public.products as p
    where p.organization_id = p_organization_id
      and upper(p.sku) = v_sku
    for update;

    if v_existing.id is not null and not p_allow_update_by_sku then
      raise exception 'PRODUCT_SKU_EXISTS';
    end if;
  end if;

  if v_existing.id is null then
    -- Referencia nueva: crea producto, escalas, balance e historial de carga inicial.
    insert into public.products (
      organization_id,
      category_id,
      sku,
      name,
      description,
      image_url,
      cost,
      retail_price,
      wholesale_price,
      wholesale_minimum,
      active
    ) values (
      p_organization_id,
      v_cat_id,
      v_sku,
      v_name,
      v_desc,
      v_image_url,
      p_cost,
      p_retail_price,
      p_wholesale_price,
      p_wholesale_minimum,
      coalesce(p_active, true)
    ) returning * into v_product;

    v_created := true;

    insert into public.inventory_balances (
      product_id,
      organization_id,
      on_hand,
      reserved,
      average_cost,
      updated_at
    ) values (
      v_product.id,
      p_organization_id,
      p_initial_stock,
      0,
      p_cost,
      v_now
    );

    if p_initial_stock > 0 then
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
        v_product.id,
        'adjustment_in'::public.stock_movement_type,
        p_initial_stock,
        p_cost,
        'products',
        v_product.id,
        coalesce(nullif(trim(p_movement_note), ''), 'Carga inicial'),
        p_actor_id
      );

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
        'inventory.initialized',
        'inventory_balances',
        v_product.id,
        jsonb_build_object(
          'sku', v_product.sku,
          'on_hand', p_initial_stock,
          'average_cost', p_cost,
          'note', coalesce(nullif(trim(p_movement_note), ''), 'Carga inicial')
        )
      );
    end if;
  else
    -- Referencia existente: actualiza información y precios sin tocar inventory_balances.
    update public.products as p
    set category_id = v_cat_id,
        sku = v_sku,
        name = v_name,
        description = v_desc,
        image_url = v_image_url,
        cost = p_cost,
        retail_price = p_retail_price,
        wholesale_price = p_wholesale_price,
        wholesale_minimum = p_wholesale_minimum,
        active = coalesce(p_active, p.active),
        updated_at = v_now
    where p.id = v_existing.id
      and p.organization_id = p_organization_id
    returning p.* into v_product;
  end if;

  -- Reemplaza escalas mayoristas de forma atómica después de validar todas las nuevas.
  delete from public.product_price_tiers as ppt
  where ppt.product_id = v_product.id
    and ppt.channel = 'wholesale'::public.customer_channel;

  if v_tiers_count > 0 then
    insert into public.product_price_tiers (product_id, channel, minimum_quantity, unit_price)
    select
      v_product.id,
      'wholesale'::public.customer_channel,
      (elem ->> 'minimumQuantity')::integer,
      (elem ->> 'unitPrice')::numeric
    from jsonb_array_elements(coalesce(p_tiers, '[]'::jsonb)) as elem
    order by (elem ->> 'minimumQuantity')::integer asc;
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
    case when v_created then 'product.created' else 'product.updated' end,
    'products',
    v_product.id,
    jsonb_build_object(
      'sku', v_product.sku,
      'name', v_product.name,
      'retail_price', v_product.retail_price,
      'wholesale_price', v_product.wholesale_price,
      'wholesale_minimum', v_product.wholesale_minimum,
      'active', v_product.active,
      'tiers_count', v_tiers_count
    )
  );

  return query select
    v_product.id,
    v_product.sku,
    v_created,
    v_tiers_count;
end;
$$;

revoke all on function public.upsert_admin_product(
  uuid, uuid, uuid, text, text, text, text, numeric, numeric, numeric, integer, integer, text, boolean, jsonb, boolean, text
) from public, anon, authenticated;
grant execute on function public.upsert_admin_product(
  uuid, uuid, uuid, text, text, text, text, numeric, numeric, numeric, integer, integer, text, boolean, jsonb, boolean, text
) to service_role;

-- Importación masiva transaccional: si cualquier fila falla, revierte toda la carga.
create or replace function public.bulk_import_admin_products(
  p_organization_id uuid,
  p_actor_id uuid,
  p_items jsonb
)
returns table (
  total_count integer,
  created_count integer,
  updated_count integer,
  tiers_count integer
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_item jsonb;
  v_res record;
  v_total integer := 0;
  v_created integer := 0;
  v_updated integer := 0;
  v_tiers integer := 0;
begin
  if p_organization_id is null or p_actor_id is null then
    raise exception 'INVALID_IMPORT_PARAMS';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'EMPTY_IMPORT_BATCH';
  end if;
  if jsonb_array_length(p_items) > 5000 then
    raise exception 'IMPORT_ROW_LIMIT_EXCEEDED';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select * into v_res
    from public.upsert_admin_product(
      p_organization_id => p_organization_id,
      p_actor_id => p_actor_id,
      p_product_id => null,
      p_sku => v_item ->> 'sku',
      p_name => v_item ->> 'name',
      p_description => v_item ->> 'description',
      p_category_name => v_item ->> 'category',
      p_cost => (v_item ->> 'cost')::numeric,
      p_retail_price => (v_item ->> 'retailPrice')::numeric,
      p_wholesale_price => (v_item ->> 'wholesalePrice')::numeric,
      p_wholesale_minimum => (v_item ->> 'wholesaleMinimum')::integer,
      p_initial_stock => (v_item ->> 'initialStock')::integer,
      p_image_url => v_item ->> 'imageUrl',
      p_active => (v_item ->> 'active')::boolean,
      p_tiers => coalesce(v_item -> 'tiers', '[]'::jsonb),
      p_allow_update_by_sku => true,
      p_movement_note => 'Carga masiva inicial'
    );

    v_total := v_total + 1;
    if v_res.created then
      v_created := v_created + 1;
    else
      v_updated := v_updated + 1;
    end if;
    v_tiers := v_tiers + coalesce(v_res.tiers_count, 0);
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
    'product.bulk_imported',
    'products',
    null,
    jsonb_build_object(
      'total_count', v_total,
      'created_count', v_created,
      'updated_count', v_updated,
      'tiers_count', v_tiers
    )
  );

  return query select v_total, v_created, v_updated, v_tiers;
end;
$$;

revoke all on function public.bulk_import_admin_products(uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.bulk_import_admin_products(uuid, uuid, jsonb)
  to service_role;
