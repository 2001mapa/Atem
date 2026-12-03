-- Migración 016 (endurecida): Reinicio comercial completo de datos de prueba para ATEM
-- Organización objetivo: 00000000-0000-4000-8000-000000000001
--
-- REGLAS DE SEGURIDAD:
--   - Ejecución en una sola transacción (BEGIN ... COMMIT). Cualquier fallo aborta con ROLLBACK.
--   - Sin TRUNCATE ni DROP.
--   - No modifica storage.objects (la imagen de ANILLO DAMA se elimina aparte por Storage API/panel).
--   - Valida igualdad exacta de conjuntos (UUID y SKU) antes de eliminar.
--   - Captura arrays de IDs antes de borrar y verifica postcondiciones directamente sobre esos arrays.
--   - Preserva obligatoriamente: organizations, auth.users, profiles (owner), financial_accounts (5),
--     categories (5), políticas RLS, funciones/RPC, índices, constraints y bucket product-images.

begin;

do $$
declare
  v_org_id constant uuid := '00000000-0000-4000-8000-000000000001';
  v_owner_id constant uuid := '3b359791-d5f2-44d3-9495-73bff064ff6f';

  -- Conjuntos exactos auditados (ordenados por texto para comparación estricta de igualdad)
  v_expected_customer_ids constant uuid[] := array[
    'ae18d84f-ea81-43e2-902e-cbcd1e1c8f9a'::uuid,
    'b468f3df-be35-4b4f-887a-f1586b6e939f'::uuid
  ];
  v_expected_order_ids constant uuid[] := array[
    '54976fb7-0fe5-43c8-ae53-facd0241dd27'::uuid,
    '556567ac-969f-4686-b84c-0074e73737ce'::uuid,
    '8c5045aa-e6f7-42d0-aae6-d7685a591c12'::uuid,
    'dca063a5-d34e-4c77-aafa-b9afcc746fdc'::uuid
  ];
  v_expected_payment_ids constant uuid[] := array[
    '42ee444e-229b-4742-8314-b9f3412dbe01'::uuid,
    '57ffcc6b-dc32-4164-8f5e-43fe234b3192'::uuid,
    '84f7c741-78e1-4c45-8f03-ba82522646ed'::uuid,
    'a67e7034-f612-499b-8684-08a23aa54245'::uuid
  ];
  v_expected_supplier_ids constant uuid[] := array[
    'e668b10f-ab97-483d-be0d-77a7a42fe221'::uuid
  ];
  v_expected_purchase_ids constant uuid[] := array[
    '74e633c9-e04a-4534-81dc-fa6954e6c30e'::uuid,
    '928ce5b2-cf6a-4177-9d5f-dee1763407d5'::uuid
  ];
  v_expected_supplier_payment_ids constant uuid[] := array[
    '09a4b90a-ae8d-474e-84b7-0073a9c6bf7b'::uuid,
    '108b32ce-e54a-439b-94b8-b32787e9253c'::uuid,
    '9f4ae058-4792-4dc9-bff2-f9e8436f33c9'::uuid,
    'cc99a57a-f853-4bcd-a24b-b84f75a52739'::uuid
  ];
  v_expected_product_pairs constant text[] := array[
    '295abdbe-f634-4935-9dc1-36428a56a1ca:TOP-0184',
    '42484ba9-6409-4970-93da-67d14251185d:ARR-0241',
    'e973972e-5118-42c0-ab56-5fcd136c4d96:BAL-0400',
    'f54d2b62-531f-46b2-8a03-9a133c6be380:CAD-0148',
    'fa35a0cc-6f1f-4193-8272-7d03e03c6516:ANI-001'
  ];

  -- Arrays capturados antes de cualquier eliminación (para borrar y validar postcondiciones reales)
  v_customer_ids uuid[];
  v_order_ids uuid[];
  v_payment_ids uuid[];
  v_supplier_ids uuid[];
  v_purchase_ids uuid[];
  v_supplier_payment_ids uuid[];
  v_product_ids uuid[];
  v_actual_product_pairs text[];

  -- Conteos de precondición
  v_org_count integer;
  v_owner_count integer;
  v_auth_user_count integer;
  v_accounts_total integer;
  v_accounts_expected integer;
  v_categories_expected integer;
  v_invitations_count integer;
  v_sessions_count integer;
  v_order_items_count integer;
  v_reservations_count integer;
  v_inv_movements_count integer;
  v_price_tiers_count integer;
  v_inv_balances_count integer;
  v_fin_movements_count integer;
  v_expenses_count integer;
  v_audit_log_count integer;

  -- Postcondiciones y secuencia
  v_remaining integer;
  v_global_orgs_count integer;
  v_global_orders_count integer;
  v_seq_name text;
begin
  -- ==========================================================================
  -- 1. VALIDACIONES PREVIAS DE CONFIGURACIÓN BASE
  -- ==========================================================================
  select count(*) into v_org_count
  from public.organizations
  where id = v_org_id;

  if v_org_count <> 1 then
    raise exception 'PRECONDITION_FAILED: organización objetivo % no encontrada (count=%).', v_org_id, v_org_count;
  end if;

  select count(*) into v_owner_count
  from public.profiles
  where id = v_owner_id
    and organization_id = v_org_id
    and role = 'owner'::public.app_role
    and active = true;

  if v_owner_count <> 1 then
    raise exception 'PRECONDITION_FAILED: perfil owner % ausente o inactivo.', v_owner_id;
  end if;

  select count(*) into v_auth_user_count
  from auth.users
  where id = v_owner_id;

  if v_auth_user_count <> 1 then
    raise exception 'PRECONDITION_FAILED: usuario auth.users % no encontrado.', v_owner_id;
  end if;

  select count(*) into v_accounts_total
  from public.financial_accounts
  where organization_id = v_org_id;

  select count(*) into v_accounts_expected
  from public.financial_accounts
  where organization_id = v_org_id
    and name in ('Efectivo', 'Nequi', 'Bancolombia', 'Bold', 'Nu Bank');

  if v_accounts_total <> 5 or v_accounts_expected <> 5 then
    raise exception 'PRECONDITION_FAILED: cuentas financieras no coinciden con las 5 esperadas (total=%, esperadas=%).',
      v_accounts_total, v_accounts_expected;
  end if;

  select count(*) into v_categories_expected
  from public.categories
  where organization_id = v_org_id
    and name in ('Anillos', 'Aretes', 'Cadenas', 'Tops', 'Insumos');

  if v_categories_expected < 5 then
    raise exception 'PRECONDITION_FAILED: faltan categorías auditadas (encontradas=%).', v_categories_expected;
  end if;

  -- ==========================================================================
  -- 2. CAPTURA DE IDS Y VALIDACIÓN DE IGUALDAD EXACTA DE CONJUNTOS (UUID + SKU)
  -- ==========================================================================
  select coalesce(array_agg(id order by id::text), array[]::uuid[])
    into v_customer_ids
  from public.customers
  where organization_id = v_org_id;

  if v_customer_ids <> v_expected_customer_ids then
    raise exception 'PRECONDITION_FAILED: el conjunto exacto de clientes no coincide con la auditoría (actual=%).', v_customer_ids;
  end if;

  select coalesce(array_agg(id order by id::text), array[]::uuid[])
    into v_order_ids
  from public.orders
  where organization_id = v_org_id;

  if v_order_ids <> v_expected_order_ids then
    raise exception 'PRECONDITION_FAILED: el conjunto exacto de pedidos no coincide con la auditoría (actual=%).', v_order_ids;
  end if;

  select coalesce(array_agg(id order by id::text), array[]::uuid[])
    into v_payment_ids
  from public.payments
  where organization_id = v_org_id;

  if v_payment_ids <> v_expected_payment_ids then
    raise exception 'PRECONDITION_FAILED: el conjunto exacto de pagos de clientes no coincide con la auditoría (actual=%).', v_payment_ids;
  end if;

  select coalesce(array_agg(id order by id::text), array[]::uuid[])
    into v_supplier_ids
  from public.suppliers
  where organization_id = v_org_id;

  if v_supplier_ids <> v_expected_supplier_ids then
    raise exception 'PRECONDITION_FAILED: el conjunto exacto de proveedores no coincide con la auditoría (actual=%).', v_supplier_ids;
  end if;

  select coalesce(array_agg(id order by id::text), array[]::uuid[])
    into v_purchase_ids
  from public.purchases
  where organization_id = v_org_id;

  if v_purchase_ids <> v_expected_purchase_ids then
    raise exception 'PRECONDITION_FAILED: el conjunto exacto de obligaciones no coincide con la auditoría (actual=%).', v_purchase_ids;
  end if;

  select coalesce(array_agg(id order by id::text), array[]::uuid[])
    into v_supplier_payment_ids
  from public.supplier_payments
  where organization_id = v_org_id;

  if v_supplier_payment_ids <> v_expected_supplier_payment_ids then
    raise exception 'PRECONDITION_FAILED: el conjunto exacto de pagos a proveedor no coincide con la auditoría (actual=%).', v_supplier_payment_ids;
  end if;

  select
    coalesce(array_agg(id order by id::text), array[]::uuid[]),
    coalesce(array_agg((id::text || ':' || sku) order by id::text), array[]::text[])
    into v_product_ids, v_actual_product_pairs
  from public.products
  where organization_id = v_org_id;

  if v_actual_product_pairs <> v_expected_product_pairs then
    raise exception 'PRECONDITION_FAILED: el conjunto exacto de productos (UUID:SKU) no coincide con la auditoría (actual=%).', v_actual_product_pairs;
  end if;

  -- ==========================================================================
  -- 3. VALIDACIÓN COMPLETA DE CONTEOS AUDITADOS EN TABLAS RELACIONADAS
  -- ==========================================================================
  select count(*) into v_invitations_count from public.customer_invitations where organization_id = v_org_id;
  select count(*) into v_sessions_count from public.customer_portal_sessions where organization_id = v_org_id;
  select count(*) into v_order_items_count from public.order_items where order_id = any(v_order_ids);
  select count(*) into v_reservations_count from public.inventory_reservations where organization_id = v_org_id and order_id = any(v_order_ids);
  select count(*) into v_inv_movements_count from public.inventory_movements where organization_id = v_org_id and product_id = any(v_product_ids);
  select count(*) into v_price_tiers_count from public.product_price_tiers where product_id = any(v_product_ids);
  select count(*) into v_inv_balances_count from public.inventory_balances where organization_id = v_org_id and product_id = any(v_product_ids);
  select count(*) into v_fin_movements_count from public.financial_movements where organization_id = v_org_id;
  select count(*) into v_expenses_count from public.expenses where organization_id = v_org_id;
  select count(*) into v_audit_log_count from public.audit_log where organization_id = v_org_id;

  if v_invitations_count <> 3
     or v_sessions_count <> 2
     or v_order_items_count <> 3
     or v_reservations_count <> 4
     or v_inv_movements_count <> 4
     or v_price_tiers_count <> 3
     or v_inv_balances_count <> 5
     or v_fin_movements_count <> 10
     or v_expenses_count <> 0
     or v_audit_log_count <> 20 then
    raise exception
      'PRECONDITION_FAILED: conteos relacionados no coinciden con la auditoría (invitations=%, sessions=%, order_items=%, reservations=%, inv_movements=%, price_tiers=%, inv_balances=%, fin_movements=%, expenses=%, audit_log=%).',
      v_invitations_count, v_sessions_count, v_order_items_count, v_reservations_count,
      v_inv_movements_count, v_price_tiers_count, v_inv_balances_count, v_fin_movements_count,
      v_expenses_count, v_audit_log_count;
  end if;

  -- ==========================================================================
  -- 4. ELIMINACIÓN EXPLÍCITA EN ORDEN SEGURO (respetando FKs y reversal_of)
  -- ==========================================================================

  -- Paso 1: Movimientos financieros con reversal_of (hijos autorreferenciados)
  delete from public.financial_movements
  where organization_id = v_org_id
    and reversal_of is not null;

  -- Paso 2: Demás movimientos financieros de la organización
  delete from public.financial_movements
  where organization_id = v_org_id;

  -- Paso 3: Pagos a proveedores y pagos de clientes (por IDs capturados + organización)
  delete from public.supplier_payments
  where organization_id = v_org_id
    and id = any(v_supplier_payment_ids);

  delete from public.payments
  where organization_id = v_org_id
    and id = any(v_payment_ids);

  -- Paso 4: Movimientos de inventario con reversal_of (hijos autorreferenciados)
  delete from public.inventory_movements
  where organization_id = v_org_id
    and product_id = any(v_product_ids)
    and reversal_of is not null;

  -- Paso 5: Demás movimientos de inventario de la organización
  delete from public.inventory_movements
  where organization_id = v_org_id
    and product_id = any(v_product_ids);

  -- Paso 6: Reservas e ítems de pedidos (por v_order_ids)
  delete from public.inventory_reservations
  where organization_id = v_org_id
    and order_id = any(v_order_ids);

  delete from public.order_items
  where order_id = any(v_order_ids);

  -- Paso 7: Pedidos (#1, #2, #3, #4 draft)
  delete from public.orders
  where organization_id = v_org_id
    and id = any(v_order_ids);

  -- Paso 8: Gastos operativos (antes de purchases/suppliers porque expenses referencia supplier_id)
  delete from public.expenses
  where organization_id = v_org_id;

  -- Paso 9: Obligaciones / compras de proveedores
  delete from public.purchases
  where organization_id = v_org_id
    and id = any(v_purchase_ids);

  -- Paso 10: Proveedores
  delete from public.suppliers
  where organization_id = v_org_id
    and id = any(v_supplier_ids);

  -- Paso 11: Sesiones del portal de clientes
  delete from public.customer_portal_sessions
  where organization_id = v_org_id;

  -- Paso 12: Invitaciones de clientes
  delete from public.customer_invitations
  where organization_id = v_org_id;

  -- Paso 13: Clientes
  delete from public.customers
  where organization_id = v_org_id
    and id = any(v_customer_ids);

  -- Paso 14: Escalas de precios de productos (por v_product_ids)
  delete from public.product_price_tiers
  where product_id = any(v_product_ids);

  -- Paso 15: Balances de inventario (por v_product_ids)
  delete from public.inventory_balances
  where organization_id = v_org_id
    and product_id = any(v_product_ids);

  -- Paso 16: Productos (ARR-0241, BAL-0400, CAD-0148, TOP-0184, ANI-001)
  delete from public.products
  where organization_id = v_org_id
    and id = any(v_product_ids);

  -- Paso 17: audit_log de la organización (los 20 eventos auditados son de pruebas)
  delete from public.audit_log
  where organization_id = v_org_id;

  -- ==========================================================================
  -- 5. REINICIO SEGURO DE NUMERACIÓN orders.order_number (SOLO SI ES MULTI-TENANT SEGURO)
  -- ==========================================================================
  select count(*) into v_global_orgs_count from public.organizations;
  select count(*) into v_global_orders_count from public.orders;
  v_seq_name := pg_get_serial_sequence('public.orders', 'order_number');

  if v_seq_name is null then
    raise exception 'POSTCONDITION_FAILED: no se pudo resolver la secuencia de public.orders.order_number.';
  end if;

  if v_global_orders_count = 0 or v_global_orgs_count = 1 then
    if v_global_orders_count = 0 then
      -- Con is_called = false, el siguiente nextval() entregará exactamente 1.
      perform setval(v_seq_name, 1, false);
    end if;
  else
    raise notice 'order_number sequence NOT reset: existen % pedidos en % organizaciones.',
      v_global_orders_count, v_global_orgs_count;
  end if;

  -- ==========================================================================
  -- 6. POSTCONDICIONES REALES SOBRE ARRAYS CAPTURADOS Y ORGANIZACIÓN
  -- ==========================================================================
  select
    -- Verificación directa sobre los arrays capturados (sin consultar padres ya eliminados)
    (select count(*) from public.order_items where order_id = any(v_order_ids)) +
    (select count(*) from public.inventory_reservations where order_id = any(v_order_ids)) +
    (select count(*) from public.payments where order_id = any(v_order_ids) or id = any(v_payment_ids)) +
    (select count(*) from public.product_price_tiers where product_id = any(v_product_ids)) +
    (select count(*) from public.inventory_balances where product_id = any(v_product_ids)) +
    (select count(*) from public.inventory_movements where product_id = any(v_product_ids)) +
    (select count(*) from public.purchases where supplier_id = any(v_supplier_ids) or id = any(v_purchase_ids)) +
    (select count(*) from public.supplier_payments where purchase_id = any(v_purchase_ids) or supplier_id = any(v_supplier_ids) or id = any(v_supplier_payment_ids)) +
    (select count(*) from public.customer_invitations where customer_id = any(v_customer_ids) or organization_id = v_org_id) +
    (select count(*) from public.customer_portal_sessions where customer_id = any(v_customer_ids) or organization_id = v_org_id) +
    (select count(*) from public.financial_movements where source_id = any(v_payment_ids) or source_id = any(v_supplier_payment_ids) or organization_id = v_org_id) +
    -- Verificación global de cero datos comerciales para la organización
    (select count(*) from public.customers where organization_id = v_org_id) +
    (select count(*) from public.orders where organization_id = v_org_id) +
    (select count(*) from public.suppliers where organization_id = v_org_id) +
    (select count(*) from public.products where organization_id = v_org_id) +
    (select count(*) from public.expenses where organization_id = v_org_id) +
    (select count(*) from public.audit_log where organization_id = v_org_id)
  into v_remaining;

  if v_remaining <> 0 then
    raise exception 'POSTCONDITION_FAILED: quedaron % registros comerciales sin eliminar.', v_remaining;
  end if;

  -- Verificar preservación obligatoria
  if (select count(*) from public.organizations where id = v_org_id) <> 1 then
    raise exception 'POSTCONDITION_FAILED: organización no preservada.';
  end if;

  if (select count(*) from public.profiles where id = v_owner_id and organization_id = v_org_id and role = 'owner'::public.app_role) <> 1 then
    raise exception 'POSTCONDITION_FAILED: perfil owner no preservado.';
  end if;

  if (select count(*) from auth.users where id = v_owner_id) <> 1 then
    raise exception 'POSTCONDITION_FAILED: usuario auth.users no preservado.';
  end if;

  if (select count(*) from public.financial_accounts where organization_id = v_org_id) <> 5 then
    raise exception 'POSTCONDITION_FAILED: las 5 cuentas financieras no fueron preservadas.';
  end if;

  if (select count(*) from public.categories where organization_id = v_org_id) < 5 then
    raise exception 'POSTCONDITION_FAILED: las categorías no fueron preservadas.';
  end if;
end $$;

commit;
