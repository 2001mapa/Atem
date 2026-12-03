import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  canVoidPaidOrderRole,
  computeRecalculatedLastPurchaseAt,
  isOrderEligibleForVoidAndRefund,
  isOrderVoidedAndRefunded,
  simulateVoidPaidOrderAndRefund,
  validateVoidAndRefundInput,
} from "./void-refund.ts";

const ROOT = process.cwd();
const MIGRATION_015_SQL = fs.readFileSync(
  path.join(ROOT, "supabase", "migrations", "202612020015_void_paid_order_and_refund.sql"),
  "utf8"
);
const ROUTE_SRC = fs.readFileSync(
  path.join(ROOT, "app", "api", "admin", "orders", "[id]", "void-and-refund", "route.ts"),
  "utf8"
);

function makeConfirmedOrderState() {
  return {
    orderId: "54976fb7-0fe5-43c8-ae53-facd0241dd27",
    orderNumber: 2,
    status: "confirmed",
    total: 140000,
    voidIdempotencyKey: null,
    voidReason: null,
    payments: [
      {
        id: "pay-1",
        accountId: "acc-bank",
        amount: 90000,
        status: "valid",
        originalMovementId: "fm-1",
      },
      {
        id: "pay-2",
        accountId: "acc-nequi",
        amount: 50000,
        status: "valid",
        originalMovementId: "fm-2",
      },
    ],
    financialMovements: [
      {
        id: "fm-1",
        direction: "inflow",
        source: "sale_payment",
        accountId: "acc-bank",
        amount: 90000,
        reversalOf: null,
      },
      {
        id: "fm-2",
        direction: "inflow",
        source: "sale_payment",
        accountId: "acc-nequi",
        amount: 50000,
        reversalOf: null,
      },
    ],
    inventoryBalances: {
      "prod-1": { onHand: 7, reserved: 0 },
    },
    inventoryMovements: [
      {
        id: "im-sale-1",
        productId: "prod-1",
        movementType: "sale",
        quantity: -1,
        reversalOf: null,
      },
    ],
    reservations: [
      {
        id: "res-1",
        productId: "prod-1",
        quantity: 1,
        status: "converted",
      },
    ],
  };
}

// 1. Confirmed order is eligible
test("1. confirmed, preparing, and ready paid orders are eligible for void and refund", () => {
  assert.equal(
    isOrderEligibleForVoidAndRefund({ status: "confirmed", remainingBalance: 0, validPaymentsCount: 1 }),
    true
  );
  assert.equal(
    isOrderEligibleForVoidAndRefund({ status: "preparing", remainingBalance: 0, validPaymentsCount: 1 }),
    true
  );
  assert.equal(
    isOrderEligibleForVoidAndRefund({ status: "ready", remainingBalance: 0, validPaymentsCount: 1 }),
    true
  );
});

// 2. Delivered order is rejected
test("2. delivered order is rejected", () => {
  assert.equal(
    isOrderEligibleForVoidAndRefund({ status: "delivered", remainingBalance: 0, validPaymentsCount: 1 }),
    false
  );
  const state = { ...makeConfirmedOrderState(), status: "delivered" };
  const res = simulateVoidPaidOrderAndRefund(state, {
    actorRole: "owner",
    reason: "Intento sobre entregado",
    idempotencyKey: "void_test_key_001",
  });
  assert.deepEqual(res, { ok: false, code: "ORDER_ALREADY_DELIVERED" });
});

// 3. Pending order is rejected
test("3. pending_confirmation order is rejected", () => {
  const state = { ...makeConfirmedOrderState(), status: "pending_confirmation" };
  const res = simulateVoidPaidOrderAndRefund(state, {
    actorRole: "admin",
    reason: "Intento sobre pendiente",
    idempotencyKey: "void_test_key_002",
  });
  assert.deepEqual(res, { ok: false, code: "ORDER_NOT_VOIDABLE" });
});

// 4. Already cancelled order is rejected
test("4. already cancelled order is rejected", () => {
  const state = { ...makeConfirmedOrderState(), status: "cancelled" };
  const res = simulateVoidPaidOrderAndRefund(state, {
    actorRole: "owner",
    reason: "Intento sobre cancelado",
    idempotencyKey: "void_test_key_003",
  });
  assert.deepEqual(res, { ok: false, code: "ORDER_ALREADY_CANCELLED" });
});

// 5. Empty or short reason is rejected
test("5. empty or <5 char reason is rejected", () => {
  assert.deepEqual(validateVoidAndRefundInput({ reason: "", idempotencyKey: "void_key_001" }), {
    ok: false,
    code: "VOID_REASON_REQUIRED",
  });
  assert.deepEqual(validateVoidAndRefundInput({ reason: "abc", idempotencyKey: "void_key_001" }), {
    ok: false,
    code: "VOID_REASON_REQUIRED",
  });
});

// 6. Unauthorized roles (operator, viewer) are rejected
test("6. only owner and admin are allowed; operator and viewer are rejected", () => {
  assert.equal(canVoidPaidOrderRole("owner"), true);
  assert.equal(canVoidPaidOrderRole("admin"), true);
  assert.equal(canVoidPaidOrderRole("operator"), false);
  assert.equal(canVoidPaidOrderRole("viewer"), false);

  const resViewer = simulateVoidPaidOrderAndRefund(makeConfirmedOrderState(), {
    actorRole: "viewer",
    reason: "Motivo válido de prueba",
    idempotencyKey: "void_test_key_004",
  });
  assert.deepEqual(resViewer, { ok: false, code: "ACTOR_ROLE_NOT_ALLOWED" });

  const resOperator = simulateVoidPaidOrderAndRefund(makeConfirmedOrderState(), {
    actorRole: "operator",
    reason: "Motivo válido de prueba",
    idempotencyKey: "void_test_key_005",
  });
  assert.deepEqual(resOperator, { ok: false, code: "ACTOR_ROLE_NOT_ALLOWED" });
});

// 7-10. Refund per original payment, exact inventory restoration, reserved unchanged, return_in with reversal_of
test("7-10. refunds each original payment, restores on_hand without raising reserved, creates return_in with reversal_of, releases reservation", () => {
  const initial = makeConfirmedOrderState();
  const res = simulateVoidPaidOrderAndRefund(initial, {
    actorRole: "owner",
    reason: "Anulación de prueba controlada",
    idempotencyKey: "void_test_key_006",
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.result.status, "cancelled");
  assert.equal(res.result.refundedTotal, 140000);
  assert.equal(res.result.reversedPaymentsCount, 2);
  assert.equal(res.result.restoredUnits, 1);
  assert.equal(res.result.idempotentReplay, false);

  // All payments reversed, none deleted
  assert.equal(res.next.payments.length, 2);
  assert.ok(res.next.payments.every((p) => p.status === "reversed"));

  // Outflow/refund created per payment pointing to original movement
  const refunds = res.next.financialMovements.filter((m) => m.direction === "outflow");
  assert.equal(refunds.length, 2);
  assert.equal(refunds[0].source, "refund");
  assert.equal(refunds[0].reversalOf, "fm-1");
  assert.equal(refunds[1].reversalOf, "fm-2");

  // Inventory restored: on_hand 7 -> 8, reserved stays 0
  assert.equal(res.next.inventoryBalances["prod-1"].onHand, 8);
  assert.equal(res.next.inventoryBalances["prod-1"].reserved, 0);

  // Compensatory return_in movement with reversal_of pointing to sale movement
  const returnMov = res.next.inventoryMovements.find((m) => m.movementType === "return_in");
  assert.ok(returnMov);
  assert.equal(returnMov.quantity, 1);
  assert.equal(returnMov.reversalOf, "im-sale-1");

  // Reservation transitioned converted -> released (NOT active)
  assert.equal(res.next.reservations[0].status, "released");

  // Voided & refunded flag for UI
  assert.equal(
    isOrderVoidedAndRefunded({
      status: res.next.status,
      payments: res.next.payments.map((p) => ({ reversed: p.status === "reversed" })),
    }),
    true
  );
});

// 11-12. Idempotency replay & payload conflict
test("11-12. idempotency replays cleanly without duplicating and rejects conflicting payload", () => {
  const first = simulateVoidPaidOrderAndRefund(makeConfirmedOrderState(), {
    actorRole: "owner",
    reason: "Anulación idempotente",
    idempotencyKey: "void_idem_001",
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;

  // Exact replay
  const replay = simulateVoidPaidOrderAndRefund(first.next, {
    actorRole: "owner",
    reason: "Anulación idempotente",
    idempotencyKey: "void_idem_001",
  });
  assert.equal(replay.ok, true);
  if (replay.ok) {
    assert.equal(replay.result.idempotentReplay, true);
    assert.equal(replay.next.financialMovements.length, first.next.financialMovements.length);
    assert.equal(replay.next.inventoryMovements.length, first.next.inventoryMovements.length);
    assert.equal(replay.next.inventoryBalances["prod-1"].onHand, 8);
  }

  // Conflicting payload with same key
  const conflict = simulateVoidPaidOrderAndRefund(first.next, {
    actorRole: "owner",
    reason: "Otro motivo distinto",
    idempotencyKey: "void_idem_001",
  });
  assert.deepEqual(conflict, { ok: false, code: "IDEMPOTENCY_PAYLOAD_CONFLICT" });
});

// 13-14. Double refund & double restock are impossible
test("13-14. double refund and double restock are blocked", () => {
  const stateAlreadyRefunded = makeConfirmedOrderState();
  stateAlreadyRefunded.financialMovements.push({
    id: "fm-rev-existing",
    direction: "outflow",
    source: "refund",
    accountId: "acc-bank",
    amount: 90000,
    reversalOf: "fm-1",
  });
  assert.deepEqual(
    simulateVoidPaidOrderAndRefund(stateAlreadyRefunded, {
      actorRole: "owner",
      reason: "Intento doble reembolso",
      idempotencyKey: "void_double_fin_01",
    }),
    { ok: false, code: "PAYMENT_ALREADY_REVERSED" }
  );

  const stateAlreadyRestocked = makeConfirmedOrderState();
  stateAlreadyRestocked.inventoryMovements.push({
    id: "im-rev-existing",
    productId: "prod-1",
    movementType: "return_in",
    quantity: 1,
    reversalOf: "im-sale-1",
  });
  assert.deepEqual(
    simulateVoidPaidOrderAndRefund(stateAlreadyRestocked, {
      actorRole: "owner",
      reason: "Intento doble reposición",
      idempotencyKey: "void_double_inv_01",
    }),
    { ok: false, code: "INVENTORY_ALREADY_RESTORED" }
  );
});

// 15. Recalculation of customers.last_purchase_at
test("15. computeRecalculatedLastPurchaseAt selects latest remaining valid purchase or null", () => {
  const latest = computeRecalculatedLastPurchaseAt(
    [
      { id: "o-2", status: "confirmed", confirmedAt: "2026-12-02T23:26:02Z", createdAt: "2026-12-02T18:00:00Z" },
      { id: "o-3", status: "confirmed", confirmedAt: "2026-12-02T22:41:26Z", createdAt: "2026-12-02T19:00:00Z" },
      { id: "o-4", status: "cancelled", confirmedAt: "2026-12-02T23:59:00Z", createdAt: "2026-12-02T23:50:00Z" },
    ],
    "o-2"
  );
  assert.equal(latest, "2026-12-02T22:41:26Z");

  const noneLeft = computeRecalculatedLastPurchaseAt(
    [{ id: "o-2", status: "confirmed", confirmedAt: "2026-12-02T23:26:02Z", createdAt: "2026-12-02T18:00:00Z" }],
    "o-2"
  );
  assert.equal(noneLeft, null);
});

// 16-17. Migration 015 SQL safety (no DELETE/TRUNCATE/DROP, hashtextextended, SECURITY DEFINER, service_role only) & route security
test("16-17. Migration 015 has no DELETE/TRUNCATE/DROP, uses hashtextextended, and enforces service_role & owner/admin permissions", () => {
  const sqlWithoutComments = MIGRATION_015_SQL.replace(/--.*$/gm, "");
  assert.equal(/\bdelete\s+from\b/i.test(sqlWithoutComments), false);
  assert.equal(/\btruncate\b/i.test(sqlWithoutComments), false);
  assert.equal(/\bdrop\s+(table|function|index|type|constraint)\b/i.test(sqlWithoutComments), false);
  assert.equal(MIGRATION_015_SQL.includes("::bit(64)::bigint"), false);

  assert.ok(MIGRATION_015_SQL.includes("create or replace function public.void_paid_order_and_refund"));
  assert.ok(MIGRATION_015_SQL.includes("security definer"));
  assert.ok(MIGRATION_015_SQL.includes("set search_path = public"));
  assert.ok(MIGRATION_015_SQL.includes("hashtextextended("));
  assert.ok(MIGRATION_015_SQL.includes("pg_advisory_xact_lock("));
  assert.ok(MIGRATION_015_SQL.includes("inventory_movements_reversal_of_uidx"));
  assert.ok(MIGRATION_015_SQL.includes("financial_movements_reversal_of_uidx"));
  assert.ok(MIGRATION_015_SQL.includes("order.paid_order_voided_and_refunded"));
  assert.ok(MIGRATION_015_SQL.includes("revoke all on function public.void_paid_order_and_refund"));
  assert.ok(MIGRATION_015_SQL.includes("grant execute on function public.void_paid_order_and_refund"));
  assert.ok(MIGRATION_015_SQL.includes("to service_role"));

  assert.ok(ROUTE_SRC.includes('requireAdmin(["owner", "admin"])'));
  assert.ok(ROUTE_SRC.includes('"cache-control": "no-store"'));
});
