# Guía de Verificación Real de Concurrencia SQL — Migración 012

> **ADVERTENCIA:** Ejecutar **únicamente** en una base de datos de pruebas/staging tras aplicar `supabase/migrations/202612020012_partial_and_split_order_payments.sql`. Nunca ejecutar contra datos reales de producción.

Reemplazar en todos los escenarios los placeholders:
- `:ORG_ID` — UUID de la organización de pruebas
- `:ACTOR_ID` — UUID de un `profiles.id` activo (`active = true`) de `:ORG_ID`
- `:ORDER_A`, `:ORDER_B` — UUIDs de dos pedidos `pending_confirmation` con reservas activas y saldo `$80.000`
- `:ACC_CASH`, `:ACC_BANK` — UUIDs de dos `financial_accounts` activas de `:ORG_ID`

---

## Escenario 1 — Dos pagos concurrentes por el saldo final del mismo pedido

**Objetivo:** Comprobar que `SELECT ... FROM public.orders FOR UPDATE` serializa dos sesiones simultáneas con claves distintas compitiendo por los últimos `$30.000` de `:ORDER_A` (después de un abono inicial de `$50.000`).

1. **Sesión A** (abrir transacción y no hacer commit aún):
```sql
BEGIN;
SELECT public.record_order_payments(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':ACTOR_ID'::uuid,
  jsonb_build_array(jsonb_build_object('accountId', ':ACC_BANK', 'amount', 30000)),
  now(),
  'Cierre Sesión A',
  'test_conc_final_A_001'
);
-- Mantener abierta sin COMMIT
```

2. **Sesión B** (ejecutar mientras Sesión A sigue abierta):
```sql
BEGIN;
SELECT public.record_order_payments(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':ACTOR_ID'::uuid,
  jsonb_build_array(jsonb_build_object('accountId', ':ACC_BANK', 'amount', 30000)),
  now(),
  'Cierre Sesión B',
  'test_conc_final_B_001'
);
-- Debe quedar bloqueada esperando el lock FOR UPDATE de :ORDER_A
```

3. **Sesión A:** ejecutar `COMMIT;`.
4. **Resultado esperado en Sesión B:** inmediatamente despierta y falla con `ERROR: ORDER_ALREADY_PAID`. Verificar que `inventory_balances.on_hand` solo se descontó **una vez** y que solo existe **1** `inventory_movements` tipo `sale` para `:ORDER_A`.

---

## Escenario 2 — Misma `idempotency_key` compitiendo en dos pedidos distintos

**Objetivo:** Comprobar que `pg_advisory_xact_lock(organization_id + idempotency_key)` serializa la misma clave incluso cuando apunta a dos filas distintas de `orders` (`:ORDER_A` y `:ORDER_B`).

1. **Sesión A:**
```sql
BEGIN;
SELECT public.record_order_payments(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':ACTOR_ID'::uuid,
  jsonb_build_array(jsonb_build_object('accountId', ':ACC_CASH', 'amount', 20000)),
  now(),
  NULL,
  'test_shared_key_001'
);
-- Mantener abierta sin COMMIT
```

2. **Sesión B** (misma clave `'test_shared_key_001'`, pedido `:ORDER_B`):
```sql
BEGIN;
SELECT public.record_order_payments(
  ':ORG_ID'::uuid,
  ':ORDER_B'::uuid,
  ':ACTOR_ID'::uuid,
  jsonb_build_array(jsonb_build_object('accountId', ':ACC_CASH', 'amount', 20000)),
  now(),
  NULL,
  'test_shared_key_001'
);
-- Debe quedar bloqueada en pg_advisory_xact_lock ANTES de consultar payments
```

3. **Sesión A:** ejecutar `COMMIT;`.
4. **Resultado esperado en Sesión B:** falla con `ERROR: IDEMPOTENCY_KEY_CONFLICT` y no inserta ningún pago en `:ORDER_B`.

---

## Escenario 3 — Misma `idempotency_key` en el mismo pedido con payload diferente

**Objetivo:** Comprobar que el `idempotency_fingerprint` SHA-256 rechaza cambios de monto, cuenta, referencia, nota o `p_paid_at`.

```sql
-- Suponiendo que 'test_shared_key_001' ya se registró en :ORDER_A con :ACC_CASH por 20000:
SELECT public.record_order_payments(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':ACTOR_ID'::uuid,
  jsonb_build_array(jsonb_build_object('accountId', ':ACC_CASH', 'amount', 25000)),
  now(),
  NULL,
  'test_shared_key_001'
);
-- Resultado esperado: ERROR: IDEMPOTENCY_PAYLOAD_CONFLICT
```

Repetir cambiando `:ACC_CASH` por `:ACC_BANK` con el mismo monto `20000`:
- **Resultado esperado:** `ERROR: IDEMPOTENCY_PAYLOAD_CONFLICT`.

---

## Escenario 4 — Misma `idempotency_key` y mismo payload (Replay idempotente)

```sql
-- Enviar exactamente los mismos parámetros (incluyendo p_paid_at = NULL si el original fue NULL):
SELECT public.record_order_payments(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':ACTOR_ID'::uuid,
  jsonb_build_array(jsonb_build_object('accountId', ':ACC_CASH', 'amount', 20000)),
  NULL,
  NULL,
  'test_replay_key_001'
);
-- Repetir exactamente la misma llamada:
SELECT public.record_order_payments(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':ACTOR_ID'::uuid,
  jsonb_build_array(jsonb_build_object('accountId', ':ACC_CASH', 'amount', 20000)),
  NULL,
  NULL,
  'test_replay_key_001'
);
-- Resultado esperado: segunda llamada devuelve idempotentReplay = true, sin duplicar filas en payments ni financial_movements.
```

---

## Escenario 5 — Reversión simultánea del mismo pago

**Objetivo:** Comprobar que `payments FOR UPDATE` + `financial_movements_reversal_of_uidx` impiden crear dos contra-movimientos para un mismo pago `:PAYMENT_ID`.

1. **Sesión A:**
```sql
BEGIN;
SELECT public.reverse_order_payment(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':PAYMENT_ID'::uuid,
  ':ACTOR_ID'::uuid,
  'Reversión concurrente A'
);
-- Mantener abierta sin COMMIT
```

2. **Sesión B** (simultánea sobre el mismo `:PAYMENT_ID`):
```sql
BEGIN;
SELECT public.reverse_order_payment(
  ':ORG_ID'::uuid,
  ':ORDER_A'::uuid,
  ':PAYMENT_ID'::uuid,
  ':ACTOR_ID'::uuid,
  'Reversión concurrente B'
);
-- Bloqueada esperando orders/payments FOR UPDATE
```

3. **Sesión A:** ejecutar `COMMIT;`.
4. **Resultado esperado en Sesión B:** falla con `ERROR: PAYMENT_ALREADY_REVERSED`. Verificar:
```sql
SELECT count(*) AS reversiones
FROM public.financial_movements
WHERE source_table = 'payments'
  AND source_id = ':PAYMENT_ID'::uuid
  AND reversal_of IS NOT NULL;
-- Debe devolver exactamente 1.
```
