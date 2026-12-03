-- ============================================================================
-- Script operativo (ejecución manual única): Limpieza exacta de QA Visual + QA018
-- Archivo: supabase/scripts/cleanup_visual_qa.sql
--
-- NO es una migración permanente ni forma parte de supabase/migrations/.
-- Ejecutar manualmente UNA sola vez en el SQL Editor de Supabase tras
-- revisar todas las precondiciones y postcondiciones.
--
-- Elimina exclusivamente los registros QA Visual y QA018 auditados de la
-- organización 00000000-0000-4000-8000-000000000001 en una única transacción
-- (incluye 1 reserva histórica `released` ya liberada con reserved = 0; antes: 1, después: 0).
-- Si cualquier precondición o postcondición falla, toda la transacción aborta.
--
-- Preserva intactos: organización, owner/perfil, auth.users, 5 cuentas
-- financieras, 5 categorías, job cron atem-release-expired-reservations,
-- bucket product-images (y .emptyFolderPlaceholder), migraciones 001-018,
-- assets locales /products/*.png y toda la configuración.
-- ============================================================================

begin;

do $$
declare
  v_org_id constant uuid := '00000000-0000-4000-8000-000000000001'::uuid;

  -- Conjuntos exactos auditados (ordenados por id::text)
  v_expected_product_pairs constant text[] := array[
    '26c9a97b-4cda-4bfb-a592-134a1a1b0ab1:QA-VIS-CADENA',
    '899e2e9c-d7bf-474e-a112-707e37468db1:QA-VIS-BALIN',
    '9489b4c4-ae64-4304-9ad4-d600881ec1e4:QA-VIS-ARETE',
    'f567feeb-bf6d-4ef6-8313-9efda7fbfb72:QA-VIS-ANILLO'
  ];
  v_expected_customer_triples constant text[] := array[
    '05a5df15-38bc-4904-be8f-f08b46d118c7:QA018 Temporal 24h:retail',
    '1c15e181-b14d-4f43-aa51-d40b57aeddd4:QA Visual Mayorista:wholesale',
    '2bf12fa8-16c2-4175-9f45-8250a4e731ef:QA018 Sin Vencimiento:wholesale',
    'cedafd30-5850-47c4-889e-4a546010e672:QA Visual Detal:retail'
  ];
  v_expected_invitation_ids constant uuid[] := array[
    '1ee4da32-cc1a-4b7c-9393-2491b3519d58'::uuid,
    '58aade3f-810a-491c-9af4-ddb94c19d7c1'::uuid,
    '5de5bc9a-6f3a-4b57-a476-b4f44f8c1f00'::uuid,
    '8598a47b-c6b6-4528-b966-f62523a090ff'::uuid,
    'b59d7020-a35f-48ee-9ebf-8eea7cbadb90'::uuid,
    'd3c584e0-d618-43a6-8c56-ef13edba755b'::uuid
  ];
  v_expected_session_ids constant uuid[] := array[
    '1b1af7ba-e180-46a5-b2bc-448ed1d56350'::uuid,
    '49191a0a-56e4-444e-8a1f-7c19269555bb'::uuid,
    '597a76e0-e104-48d2-80f3-f736090b8913'::uuid,
    '90330636-f678-46a8-b126-63e1864ce3db'::uuid
  ];
  v_expected_draft_order_ids constant uuid[] := array[
    '6dd8da39-5bc6-48b8-af6b-1b9268ff8fa2'::uuid,
    '87da7616-8619-457c-a72b-326e2accbe64'::uuid,
    'a0389348-2e61-4f69-837b-8e8d2a9f7d1e'::uuid,
    'eedaaec4-1032-4ea0-b078-929b66f66622'::uuid
  ];
  v_expected_reservation_ids constant uuid[] := array[
    'b44af057-5e04-475a-8348-14862399d1fb'::uuid
  ];
  v_expected_tier_ids constant uuid[] := array[
    '5478759a-3c69-442e-8e64-f4f8bf49d4b1'::uuid,
    '5cc0dc70-ff48-4013-8888-1c1fc31cf9c2'::uuid,
    'd3cdc215-f2e6-4278-bf3f-a31070c64ef6'::uuid
  ];
  v_expected_inv_mov_ids constant uuid[] := array[
    '4406363a-efb9-4bc5-8690-343351a013fe'::uuid,
    '4e8dd2f4-1494-4790-91bd-fc36909d1407'::uuid,
    'a196f156-efe0-4080-b0ef-b533de1d86bb'::uuid,
    'bd9e263d-7808-4d97-961b-bf901ef5e858'::uuid
  ];
  v_expected_audit_ids constant bigint[] := array[
    21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35
  ]::bigint[];

  -- Arrays capturados antes de borrar
  v_product_ids uuid[];
  v_customer_ids uuid[];
  v_invitation_ids uuid[];
  v_session_ids uuid[];
  v_draft_order_ids uuid[];
  v_reservation_ids uuid[];
  v_tier_ids uuid[];
  v_inv_mov_ids uuid[];
  v_audit_ids bigint[];

  -- Variables de verificación
  v_actual_product_pairs text[];
  v_actual_customer_triples text[];
  v_all_audit_ids bigint[];
  v_count bigint;
  v_cron_total bigint;
  v_cron_active bigint;
  v_global_orders bigint;
  v_other_org_orders bigint;
  v_seq_name text;
  v_seq_last_value bigint;
  v_seq_is_called boolean;
begin
  -- ==========================================================================
  -- 1. PRECONDICIONES ESTRICTAS (aborta si cualquier identidad o conteo difiere)
  -- ==========================================================================

  select count(*) into v_count from public.organizations where id = v_org_id;
  if v_count <> 1 then
    raise exception 'PRECONDITION_FAILED: organization % not found', v_org_id;
  end if;

  -- 4 productos QA Visual exactos (UUID + SKU) y sin otros productos en la org
  select array_agg((id::text || ':' || sku) order by id::text),
         array_agg(id order by id::text)
    into v_actual_product_pairs, v_product_ids
  from public.products
  where organization_id = v_org_id;

  if coalesce(v_actual_product_pairs, array[]::text[]) <> v_expected_product_pairs then
    raise exception 'PRECONDITION_FAILED: products set mismatch (%)', v_actual_product_pairs;
  end if;

  -- Confirmar que todos los productos QA usan rutas locales /products/* (no Storage)
  select count(*) into v_count
  from public.products
  where organization_id = v_org_id
    and (image_url is null or image_url not like '/products/%');
  if v_count <> 0 then
    raise exception 'PRECONDITION_FAILED: unexpected non-local image_url on QA products';
  end if;

  -- 4 clientes QA exactos (2 QA Visual + 2 QA018) y sin otros clientes en la org
  select array_agg((id::text || ':' || full_name || ':' || channel::text) order by id::text),
         array_agg(id order by id::text)
    into v_actual_customer_triples, v_customer_ids
  from public.customers
  where organization_id = v_org_id;

  if coalesce(v_actual_customer_triples, array[]::text[]) <> v_expected_customer_triples then
    raise exception 'PRECONDITION_FAILED: customers set mismatch (%)', v_actual_customer_triples;
  end if;

  -- 6 invitaciones QA exactas (2 QA Visual + 4 QA018)
  select array_agg(id order by id::text) into v_invitation_ids
  from public.customer_invitations
  where organization_id = v_org_id;

  if coalesce(v_invitation_ids, array[]::uuid[]) <> v_expected_invitation_ids then
    raise exception 'PRECONDITION_FAILED: invitations set mismatch (%)', v_invitation_ids;
  end if;

  -- 4 sesiones de portal QA exactas (2 QA Visual + 2 QA018)
  select array_agg(id order by id::text) into v_session_ids
  from public.customer_portal_sessions
  where organization_id = v_org_id;

  if coalesce(v_session_ids, array[]::uuid[]) <> v_expected_session_ids then
    raise exception 'PRECONDITION_FAILED: portal sessions set mismatch (%)', v_session_ids;
  end if;

  -- 4 pedidos draft vacíos exactos (order_number 1, 2, 3 y 4)
  select array_agg(id order by id::text) into v_draft_order_ids
  from public.orders
  where organization_id = v_org_id;

  if coalesce(v_draft_order_ids, array[]::uuid[]) <> v_expected_draft_order_ids then
    raise exception 'PRECONDITION_FAILED: orders set mismatch (%)', v_draft_order_ids;
  end if;

  -- Validación individual Draft #1 (QA Visual Detal)
  select count(*) into v_count
  from public.orders o
  where o.id = '6dd8da39-5bc6-48b8-af6b-1b9268ff8fa2'::uuid
    and o.order_number = 1
    and o.organization_id = v_org_id
    and o.customer_id = 'cedafd30-5850-47c4-889e-4a546010e672'::uuid
    and o.channel = 'retail'::public.customer_channel
    and o.status = 'draft'::public.order_status
    and o.subtotal = 0
    and o.shipping_total = 0
    and o.total = 0
    and not exists (select 1 from public.order_items oi where oi.order_id = o.id)
    and not exists (select 1 from public.inventory_reservations ir where ir.order_id = o.id)
    and not exists (select 1 from public.payments p where p.order_id = o.id);
  if v_count <> 1 then
    raise exception 'PRECONDITION_FAILED: draft #1 (6dd8da39-5bc6-48b8-af6b-1b9268ff8fa2) failed validation';
  end if;

  -- Validación individual Draft #2 (QA Visual Mayorista): acepta únicamente la 1 reserva histórica released
  select count(*) into v_count
  from public.orders o
  where o.id = 'eedaaec4-1032-4ea0-b078-929b66f66622'::uuid
    and o.order_number = 2
    and o.organization_id = v_org_id
    and o.customer_id = '1c15e181-b14d-4f43-aa51-d40b57aeddd4'::uuid
    and o.channel = 'wholesale'::public.customer_channel
    and o.status = 'draft'::public.order_status
    and o.subtotal = 0
    and o.shipping_total = 0
    and o.total = 0
    and not exists (select 1 from public.order_items oi where oi.order_id = o.id)
    and (
      select count(*)
      from public.inventory_reservations ir
      where ir.order_id = o.id
        and ir.id = 'b44af057-5e04-475a-8348-14862399d1fb'::uuid
        and ir.status = 'released'::public.reservation_status
        and ir.released_at is not null
    ) = 1
    and not exists (
      select 1
      from public.inventory_reservations ir
      where ir.order_id = o.id
        and (
          ir.id <> 'b44af057-5e04-475a-8348-14862399d1fb'::uuid
          or ir.status = 'active'::public.reservation_status
        )
    )
    and not exists (select 1 from public.payments p where p.order_id = o.id);
  if v_count <> 1 then
    raise exception 'PRECONDITION_FAILED: draft #2 (eedaaec4-1032-4ea0-b078-929b66f66622) failed validation';
  end if;

  -- Validación individual Draft #3 (QA018 Temporal 24h)
  select count(*) into v_count
  from public.orders o
  where o.id = '87da7616-8619-457c-a72b-326e2accbe64'::uuid
    and o.order_number = 3
    and o.organization_id = v_org_id
    and o.customer_id = '05a5df15-38bc-4904-be8f-f08b46d118c7'::uuid
    and o.channel = 'retail'::public.customer_channel
    and o.status = 'draft'::public.order_status
    and o.subtotal = 0
    and o.shipping_total = 0
    and o.total = 0
    and not exists (select 1 from public.order_items oi where oi.order_id = o.id)
    and not exists (select 1 from public.inventory_reservations ir where ir.order_id = o.id)
    and not exists (select 1 from public.payments p where p.order_id = o.id);
  if v_count <> 1 then
    raise exception 'PRECONDITION_FAILED: draft #3 (87da7616-8619-457c-a72b-326e2accbe64) failed validation';
  end if;

  -- Validación individual Draft #4 (QA018 Sin Vencimiento)
  select count(*) into v_count
  from public.orders o
  where o.id = 'a0389348-2e61-4f69-837b-8e8d2a9f7d1e'::uuid
    and o.order_number = 4
    and o.organization_id = v_org_id
    and o.customer_id = '2bf12fa8-16c2-4175-9f45-8250a4e731ef'::uuid
    and o.channel = 'wholesale'::public.customer_channel
    and o.status = 'draft'::public.order_status
    and o.subtotal = 0
    and o.shipping_total = 0
    and o.total = 0
    and not exists (select 1 from public.order_items oi where oi.order_id = o.id)
    and not exists (select 1 from public.inventory_reservations ir where ir.order_id = o.id)
    and not exists (select 1 from public.payments p where p.order_id = o.id);
  if v_count <> 1 then
    raise exception 'PRECONDITION_FAILED: draft #4 (a0389348-2e61-4f69-837b-8e8d2a9f7d1e) failed validation';
  end if;

  -- Confirmar cero actividad comercial, financiera ni de proveedores
  select count(*) into v_count from public.order_items where order_id = any(v_draft_order_ids);
  if v_count <> 0 then raise exception 'PRECONDITION_FAILED: order_items not zero'; end if;

  -- Reserva histórica QA exacta (antes: 1 released, 0 active; después: 0)
  select array_agg(id order by id::text) into v_reservation_ids
  from public.inventory_reservations
  where organization_id = v_org_id;

  if coalesce(v_reservation_ids, array[]::uuid[]) <> v_expected_reservation_ids then
    raise exception 'PRECONDITION_FAILED: inventory_reservations set mismatch (%)', v_reservation_ids;
  end if;

  select count(*) into v_count
  from public.inventory_reservations
  where organization_id = v_org_id
    and status = 'active'::public.reservation_status;
  if v_count <> 0 then
    raise exception 'PRECONDITION_FAILED: active inventory_reservations must be 0, got %', v_count;
  end if;

  select count(*) into v_count
  from public.inventory_reservations
  where id = 'b44af057-5e04-475a-8348-14862399d1fb'::uuid
    and organization_id = v_org_id
    and order_id = 'eedaaec4-1032-4ea0-b078-929b66f66622'::uuid
    and product_id = 'f567feeb-bf6d-4ef6-8313-9efda7fbfb72'::uuid
    and quantity = 3
    and status = 'released'::public.reservation_status
    and released_at is not null;
  if v_count <> 1 then
    raise exception 'PRECONDITION_FAILED: historical released reservation b44af057-5e04-475a-8348-14862399d1fb failed exact validation';
  end if;

  select count(*) into v_count from public.payments where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'PRECONDITION_FAILED: payments not zero'; end if;

  select count(*) into v_count from public.financial_movements where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'PRECONDITION_FAILED: financial_movements not zero'; end if;

  select count(*) into v_count from public.suppliers where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'PRECONDITION_FAILED: suppliers not zero'; end if;

  select count(*) into v_count from public.purchases where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'PRECONDITION_FAILED: purchases not zero'; end if;

  select count(*) into v_count from public.supplier_payments where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'PRECONDITION_FAILED: supplier_payments not zero'; end if;

  select count(*) into v_count from public.expenses where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'PRECONDITION_FAILED: expenses not zero'; end if;

  -- 3 escalas exactas del balín QA-VIS-BALIN
  select array_agg(id order by id::text) into v_tier_ids
  from public.product_price_tiers
  where product_id = any(v_product_ids);

  if coalesce(v_tier_ids, array[]::uuid[]) <> v_expected_tier_ids then
    raise exception 'PRECONDITION_FAILED: product_price_tiers set mismatch (%)', v_tier_ids;
  end if;

  -- 4 balances exactos (reserved = 0)
  select count(*) into v_count
  from public.inventory_balances
  where organization_id = v_org_id
    and product_id = any(v_product_ids)
    and reserved = 0;
  if v_count <> 4 then
    raise exception 'PRECONDITION_FAILED: inventory_balances count/reserved mismatch (%)', v_count;
  end if;

  -- 4 movimientos iniciales de inventario exactos (adjustment_in + Carga inicial)
  select array_agg(id order by id::text) into v_inv_mov_ids
  from public.inventory_movements
  where organization_id = v_org_id
    and product_id = any(v_product_ids)
    and movement_type = 'adjustment_in'::public.stock_movement_type
    and note = 'Carga inicial';

  if coalesce(v_inv_mov_ids, array[]::uuid[]) <> v_expected_inv_mov_ids then
    raise exception 'PRECONDITION_FAILED: inventory_movements set mismatch (%)', v_inv_mov_ids;
  end if;

  select count(*) into v_count from public.inventory_movements where organization_id = v_org_id;
  if v_count <> 4 then
    raise exception 'PRECONDITION_FAILED: unexpected extra inventory_movements (%)', v_count;
  end if;

  -- 15 eventos audit_log estrictos: total = 15 y conjunto completo = IDs 21-35
  select count(*), array_agg(id order by id)
    into v_count, v_all_audit_ids
  from public.audit_log
  where organization_id = v_org_id;

  if v_count <> 15 then
    raise exception 'PRECONDITION_FAILED: expected total audit_log count 15, got %', v_count;
  end if;

  if coalesce(v_all_audit_ids, array[]::bigint[]) <> v_expected_audit_ids then
    raise exception 'PRECONDITION_FAILED: complete audit_log ID set mismatch (%)', v_all_audit_ids;
  end if;

  select array_agg(id order by id) into v_audit_ids
  from public.audit_log
  where organization_id = v_org_id
    and id = any(v_expected_audit_ids)
    and (entity_id = any(v_product_ids) or entity_id = any(v_invitation_ids));

  if coalesce(v_audit_ids, array[]::bigint[]) <> v_expected_audit_ids then
    raise exception 'PRECONDITION_FAILED: audit_log IDs 21-35 entity_id mismatch (%)', v_audit_ids;
  end if;

  -- ==========================================================================
  -- 2. ELIMINACIÓN EN ORDEN SEGURO (sin TRUNCATE, sin DROP, sin CASCADE, sin Storage)
  --    No se actualiza inventory_balances: la reserva ya está released y reserved = 0.
  -- ==========================================================================

  -- 2.1 La reserva histórica released exacta
  delete from public.inventory_reservations
  where organization_id = v_org_id
    and id = any(v_reservation_ids)
    and status = 'released'::public.reservation_status
    and released_at is not null;

  -- 2.2 Los cuatro pedidos draft vacíos
  delete from public.orders
  where organization_id = v_org_id
    and id = any(v_draft_order_ids)
    and status = 'draft'::public.order_status
    and total = 0;

  -- 2.2 Las cuatro sesiones del portal QA
  delete from public.customer_portal_sessions
  where organization_id = v_org_id
    and id = any(v_session_ids);

  -- 2.3 Las seis invitaciones QA
  delete from public.customer_invitations
  where organization_id = v_org_id
    and id = any(v_invitation_ids);

  -- 2.4 Los cuatro clientes QA
  delete from public.customers
  where organization_id = v_org_id
    and id = any(v_customer_ids);

  -- 2.5 Los cuatro movimientos iniciales de inventario QA
  delete from public.inventory_movements
  where organization_id = v_org_id
    and id = any(v_inv_mov_ids);

  -- 2.6 Las tres escalas mayoristas del balín QA
  delete from public.product_price_tiers
  where id = any(v_tier_ids)
    and product_id = any(v_product_ids);

  -- 2.7 Los cuatro balances de inventario QA
  delete from public.inventory_balances
  where organization_id = v_org_id
    and product_id = any(v_product_ids);

  -- 2.8 Los cuatro productos QA
  delete from public.products
  where organization_id = v_org_id
    and id = any(v_product_ids);

  -- 2.9 Únicamente los 15 eventos audit_log IDs 21-35
  delete from public.audit_log
  where organization_id = v_org_id
    and id = any(v_audit_ids);

  -- ==========================================================================
  -- 3. REINICIO CONDICIONAL Y DINÁMICO DE orders.order_number A (1, false)
  -- ==========================================================================

  select count(*) into v_global_orders from public.orders;
  select count(*) into v_other_org_orders from public.orders where organization_id <> v_org_id;

  if v_global_orders <> 0 or v_other_org_orders <> 0 then
    raise exception 'POSTCONDITION_FAILED: cannot reset sequence while global orders exist (global=%, other_org=%)',
      v_global_orders, v_other_org_orders;
  end if;

  v_seq_name := pg_get_serial_sequence('public.orders', 'order_number');
  if v_seq_name is null then
    raise exception 'POSTCONDITION_FAILED: pg_get_serial_sequence returned null for public.orders.order_number';
  end if;

  perform setval(v_seq_name, 1, false);

  -- ==========================================================================
  -- 4. POSTCONDICIONES ESTRICTAS ANTES DE COMMIT
  -- ==========================================================================

  select count(*) into v_count from public.products where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: products remaining (%)', v_count; end if;

  select count(*) into v_count from public.inventory_balances where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: inventory_balances remaining (%)', v_count; end if;

  select count(*) into v_count from public.product_price_tiers where id = any(v_tier_ids) or product_id = any(v_product_ids);
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: product_price_tiers remaining (%)', v_count; end if;

  select count(*) into v_count from public.inventory_movements where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: inventory_movements remaining (%)', v_count; end if;

  select count(*) into v_count from public.customers where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: customers remaining (%)', v_count; end if;

  select count(*) into v_count from public.customer_invitations where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: customer_invitations remaining (%)', v_count; end if;

  select count(*) into v_count from public.customer_portal_sessions where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: customer_portal_sessions remaining (%)', v_count; end if;

  select count(*) into v_count from public.orders where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: orders remaining (%)', v_count; end if;

  select count(*) into v_count from public.audit_log where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: audit_log remaining (%)', v_count; end if;

  select count(*) into v_count from public.inventory_reservations where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: inventory_reservations remaining (%)', v_count; end if;

  select count(*) into v_count from public.payments where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: payments remaining (%)', v_count; end if;

  select count(*) into v_count from public.financial_movements where organization_id = v_org_id;
  if v_count <> 0 then raise exception 'POSTCONDITION_FAILED: financial_movements remaining (%)', v_count; end if;

  -- Secuencia preparada para pedido #1 sin consumirlo
  execute format('select last_value, is_called from %s', v_seq_name)
    into v_seq_last_value, v_seq_is_called;
  if v_seq_last_value <> 1 or v_seq_is_called <> false then
    raise exception 'POSTCONDITION_FAILED: sequence not at (1, false) (last_value=%, is_called=%)',
      v_seq_last_value, v_seq_is_called;
  end if;

  -- Cron 017 intacto, activo y sin duplicados (total = 1 y activos = 1)
  select count(*), count(*) filter (where active = true)
    into v_cron_total, v_cron_active
  from cron.job
  where jobname = 'atem-release-expired-reservations';
  if v_cron_total <> 1 or v_cron_active <> 1 then
    raise exception 'POSTCONDITION_FAILED: cron job atem-release-expired-reservations invalid (total=%, active=%)',
      v_cron_total, v_cron_active;
  end if;

  -- Configuración base intacta
  select count(*) into v_count from public.organizations where id = v_org_id;
  if v_count <> 1 then raise exception 'POSTCONDITION_FAILED: organization missing'; end if;

  select count(*) into v_count from public.profiles where organization_id = v_org_id and role = 'owner' and active = true;
  if v_count <> 1 then raise exception 'POSTCONDITION_FAILED: active owner profile missing'; end if;

  select count(*) into v_count from public.financial_accounts where organization_id = v_org_id;
  if v_count <> 5 then raise exception 'POSTCONDITION_FAILED: expected 5 financial_accounts, got %', v_count; end if;

  select count(*) into v_count from public.categories where organization_id = v_org_id;
  if v_count <> 5 then raise exception 'POSTCONDITION_FAILED: expected 5 categories, got %', v_count; end if;
end;
$$;

commit;
