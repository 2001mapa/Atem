import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  isValidPaymentRow,
  parseOptionalIdempotencyKey,
  parseOptionalPaidAt,
  parseRequiredIdempotencyKey,
  resolveOrderPaymentStatus,
  validatePaymentAllocations,
} from "./payments.ts";
import { canAccessOrganizationOrder, canManageOrders } from "./domain.ts";
import { computeCustomerFinancials, sumPaymentsByOrder } from "../customers/metrics.ts";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ACC_CASH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const ACC_BANK = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const ACC_INACTIVE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const ACC_OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const ORDER_1 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";

// Modelo transaccional espejo de public.record_order_payments / reverse_order_payment /
// cancel_admin_order / release_expired_inventory_reservations (migración 012)
function createLedger(overrides = {}) {
  return {
    accounts: [
      { id: ACC_CASH, organizationId: ORG_A, name: "Efectivo", active: true },
      { id: ACC_BANK, organizationId: ORG_A, name: "Bancolombia", active: true },
      { id: ACC_INACTIVE, organizationId: ORG_A, name: "Cuenta Inactiva", active: false },
      { id: ACC_OTHER_ORG, organizationId: ORG_B, name: "Banco Ajeno", active: true },
    ],
    order: {
      id: ORDER_1,
      organizationId: ORG_A,
      status: "pending_confirmation",
      total: 80_000,
      quantity: 2,
      reservationStatus: "active",
      reservationExpired: false,
      onHand: 10,
      reserved: 2,
      ...overrides,
    },
    payments: [],
    financialMovements: [],
    inventoryMovements: [],
    auditLog: [],
  };
}

function recordPayments(ledger, { orgId, orderId, allocations, idempotencyKey = null }) {
  const snapshot = structuredClone(ledger);
  try {
    if (ledger.order.id !== orderId || ledger.order.organizationId !== orgId) {
      throw new Error("ORDER_NOT_FOUND");
    }

    if (idempotencyKey) {
      const existing = ledger.payments.filter(
        (p) => p.organizationId === orgId && p.idempotencyKey === idempotencyKey
      );
      if (existing.length > 0) {
        if (existing[0].orderId !== orderId) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
        const paidTotal = ledger.payments
          .filter((p) => p.status === "valid")
          .reduce((s, p) => s + p.amount, 0);
        return {
          ok: true,
          idempotentReplay: true,
          paidTotal,
          remainingBalance: Math.max(0, ledger.order.total - paidTotal),
          fullyPaid: ledger.order.total - paidTotal <= 0,
        };
      }
    }

    if (["confirmed", "preparing", "ready", "delivered"].includes(ledger.order.status)) {
      throw new Error("ORDER_ALREADY_PAID");
    }
    if (ledger.order.status !== "pending_confirmation") {
      throw new Error("ORDER_NOT_PAYABLE");
    }

    const valid = validatePaymentAllocations(allocations);
    if (!valid.ok) throw new Error(valid.code);

    const previousPaid = ledger.payments
      .filter((p) => p.status === "valid")
      .reduce((s, p) => s + p.amount, 0);
    const currentBalance = Math.max(0, ledger.order.total - previousPaid);
    if (currentBalance <= 0) throw new Error("ORDER_ALREADY_PAID");
    if (valid.totalAmount > currentBalance) throw new Error("PAYMENT_EXCEEDS_BALANCE");

    for (const a of valid.allocations) {
      const acc = ledger.accounts.find((x) => x.id === a.accountId && x.organizationId === orgId);
      if (!acc) throw new Error("ACCOUNT_NOT_FOUND");
      if (!acc.active) throw new Error("ACCOUNT_INACTIVE");
    }

    if (previousPaid === 0 && ledger.order.reservationExpired) {
      throw new Error("RESERVATION_EXPIRED");
    }

    const newPaid = previousPaid + valid.totalAmount;
    const remaining = Math.max(0, ledger.order.total - newPaid);
    const fullyPaid = remaining === 0;

    if (fullyPaid) {
      if (
        ledger.order.reservationStatus !== "active" ||
        ledger.order.onHand < ledger.order.quantity ||
        ledger.order.reserved < ledger.order.quantity
      ) {
        throw new Error("INSUFFICIENT_STOCK");
      }
      ledger.order.onHand -= ledger.order.quantity;
      ledger.order.reserved -= ledger.order.quantity;
      ledger.order.reservationStatus = "converted";
      ledger.order.status = "confirmed";
      ledger.inventoryMovements.push({ type: "sale", quantity: -ledger.order.quantity });
    }

    for (const a of valid.allocations) {
      const paymentId = `pay-${ledger.payments.length + 1}`;
      ledger.payments.push({
        id: paymentId,
        organizationId: orgId,
        orderId,
        accountId: a.accountId,
        amount: a.amount,
        status: "valid",
        idempotencyKey,
        reversedAt: null,
        reversalReason: null,
      });
      ledger.financialMovements.push({
        id: `fm-${ledger.financialMovements.length + 1}`,
        paymentId,
        accountId: a.accountId,
        direction: "inflow",
        amount: a.amount,
        reversalOf: null,
      });
    }

    ledger.auditLog.push(fullyPaid ? "order.payment_completed" : "order.partial_payment_recorded");
    return {
      ok: true,
      idempotentReplay: false,
      paidTotal: newPaid,
      remainingBalance: remaining,
      fullyPaid,
    };
  } catch (err) {
    // Rollback atómico completo ante cualquier fallo
    Object.assign(ledger, snapshot);
    return { ok: false, code: err instanceof Error ? err.message : "UNKNOWN" };
  }
}

function reversePayment(ledger, { orgId, orderId, paymentId, reason }) {
  if (!reason || reason.trim().length < 3) return { ok: false, code: "REVERSAL_REASON_REQUIRED" };
  if (ledger.order.id !== orderId || ledger.order.organizationId !== orgId) {
    return { ok: false, code: "ORDER_NOT_FOUND" };
  }
  if (["confirmed", "preparing", "ready", "delivered"].includes(ledger.order.status)) {
    return { ok: false, code: "COMPLETED_ORDER_REQUIRES_RETURN_PROCESS" };
  }
  const payment = ledger.payments.find((p) => p.id === paymentId && p.organizationId === orgId);
  if (!payment) return { ok: false, code: "PAYMENT_NOT_FOUND" };
  if (payment.status === "reversed") return { ok: false, code: "PAYMENT_ALREADY_REVERSED" };

  payment.status = "reversed";
  payment.reversedAt = new Date().toISOString();
  payment.reversalReason = reason.trim();
  const origFm = ledger.financialMovements.find((m) => m.paymentId === payment.id && !m.reversalOf);
  ledger.financialMovements.push({
    id: `fm-${ledger.financialMovements.length + 1}`,
    paymentId: payment.id,
    accountId: payment.accountId,
    direction: "outflow",
    amount: payment.amount,
    reversalOf: origFm?.id ?? null,
  });
  ledger.auditLog.push("order.payment_reversed");
  const paidTotal = ledger.payments
    .filter((p) => p.status === "valid")
    .reduce((s, p) => s + p.amount, 0);
  return { ok: true, paidTotal, remainingBalance: Math.max(0, ledger.order.total - paidTotal) };
}

function cancelOrder(ledger) {
  if (ledger.order.status !== "pending_confirmation") return { ok: false, code: "ORDER_NOT_CANCELLABLE" };
  if (ledger.payments.some((p) => p.status === "valid")) {
    return { ok: false, code: "ORDER_HAS_ACTIVE_PAYMENTS" };
  }
  ledger.order.reserved -= ledger.order.quantity;
  ledger.order.reservationStatus = "released";
  ledger.order.status = "cancelled";
  return { ok: true };
}

function runAutoExpire(ledger) {
  if (ledger.order.status !== "pending_confirmation" || !ledger.order.reservationExpired) return false;
  if (ledger.payments.some((p) => p.status === "valid")) return false;
  ledger.order.reserved -= ledger.order.quantity;
  ledger.order.reservationStatus = "expired";
  ledger.order.status = "expired";
  return true;
}

test("1-4, 13-16: partial payment, sequential completion, split cash+bank, exact balance, stock & financial movements", () => {
  // Caso A: dos abonos sucesivos ($50k Efectivo -> $30k Bancolombia)
  const l1 = createLedger();
  const p1 = recordPayments(l1, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_CASH, amount: 50_000 }],
  });
  assert.equal(p1.ok, true);
  assert.equal(p1.paidTotal, 50_000);
  assert.equal(p1.remainingBalance, 30_000);
  assert.equal(p1.fullyPaid, false);
  // 13 & 14: stock onHand no cambia y reserva sigue activa
  assert.equal(l1.order.status, "pending_confirmation");
  assert.equal(l1.order.onHand, 10);
  assert.equal(l1.order.reserved, 2);
  assert.equal(l1.order.reservationStatus, "active");
  assert.equal(l1.inventoryMovements.length, 0);
  assert.equal(l1.financialMovements.length, 1);

  const p2 = recordPayments(l1, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_BANK, amount: 30_000 }],
  });
  assert.equal(p2.ok, true);
  assert.equal(p2.paidTotal, 80_000);
  assert.equal(p2.remainingBalance, 0);
  assert.equal(p2.fullyPaid, true);
  // 15 & 16: stock descontado 1 sola vez y 1 financial_movement por pago
  assert.equal(l1.order.status, "confirmed");
  assert.equal(l1.order.onHand, 8);
  assert.equal(l1.order.reserved, 0);
  assert.equal(l1.order.reservationStatus, "converted");
  assert.equal(l1.inventoryMovements.length, 1);
  assert.equal(l1.financialMovements.length, 2);

  // Caso B: pago dividido Efectivo + Bancolombia en una sola operación
  const l2 = createLedger();
  const split = recordPayments(l2, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [
      { accountId: ACC_CASH, amount: 50_000, reference: "Caja 1" },
      { accountId: ACC_BANK, amount: 30_000, reference: "TRX-99" },
    ],
  });
  assert.equal(split.ok, true);
  assert.equal(split.fullyPaid, true);
  assert.equal(l2.payments.length, 2);
  assert.equal(l2.financialMovements.length, 2);
  assert.equal(l2.order.onHand, 8);
  assert.equal(l2.inventoryMovements.length, 1);
});

test("5-10: rejects overpayment, zero/negative, duplicate account, inactive/cross-org account, cross-org order, and draft/cancelled/expired", () => {
  const l = createLedger();

  // 5: sobrepago
  assert.equal(
    recordPayments(l, {
      orgId: ORG_A,
      orderId: ORDER_1,
      allocations: [{ accountId: ACC_CASH, amount: 80_001 }],
    }).code,
    "PAYMENT_EXCEEDS_BALANCE"
  );

  // 6: cero o negativo
  assert.equal(
    validatePaymentAllocations([{ accountId: ACC_CASH, amount: 0 }]).code,
    "INVALID_PAYMENT_AMOUNT"
  );
  assert.equal(
    validatePaymentAllocations([{ accountId: ACC_CASH, amount: -5000 }]).code,
    "INVALID_PAYMENT_AMOUNT"
  );
  // cuenta duplicada
  assert.equal(
    validatePaymentAllocations([
      { accountId: ACC_CASH, amount: 20_000 },
      { accountId: ACC_CASH, amount: 10_000 },
    ]).code,
    "DUPLICATE_PAYMENT_ACCOUNT"
  );

  // 7: cuenta inactiva
  assert.equal(
    recordPayments(l, {
      orgId: ORG_A,
      orderId: ORDER_1,
      allocations: [{ accountId: ACC_INACTIVE, amount: 10_000 }],
    }).code,
    "ACCOUNT_INACTIVE"
  );

  // 8: cuenta de otra organización
  assert.equal(
    recordPayments(l, {
      orgId: ORG_A,
      orderId: ORDER_1,
      allocations: [{ accountId: ACC_OTHER_ORG, amount: 10_000 }],
    }).code,
    "ACCOUNT_NOT_FOUND"
  );

  // 9: pedido de otra organización
  assert.equal(
    recordPayments(l, {
      orgId: ORG_B,
      orderId: ORDER_1,
      allocations: [{ accountId: ACC_OTHER_ORG, amount: 10_000 }],
    }).code,
    "ORDER_NOT_FOUND"
  );

  // 10: cancelled, expired y draft
  for (const st of ["cancelled", "expired", "draft"]) {
    const lBad = createLedger({ status: st });
    assert.equal(
      recordPayments(lBad, {
        orgId: ORG_A,
        orderId: ORDER_1,
        allocations: [{ accountId: ACC_CASH, amount: 10_000 }],
      }).code,
      "ORDER_NOT_PAYABLE"
    );
  }
});

test("11-12, 17: idempotency key replay, concurrent final-balance race, and atomic rollback on inventory failure", () => {
  // 11: doble idempotency key no duplica pagos
  const l1 = createLedger();
  const first = recordPayments(l1, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_CASH, amount: 50_000 }],
    idempotencyKey: "pay_idem_12345678",
  });
  const replay = recordPayments(l1, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_CASH, amount: 50_000 }],
    idempotencyKey: "pay_idem_12345678",
  });
  assert.equal(first.ok, true);
  assert.equal(replay.ok, true);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(l1.payments.length, 1);

  // 12: dos pagos concurrentes por el saldo final (el segundo se rechaza)
  const finish1 = recordPayments(l1, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_BANK, amount: 30_000 }],
    idempotencyKey: "pay_finish_0001",
  });
  const finish2 = recordPayments(l1, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_BANK, amount: 30_000 }],
    idempotencyKey: "pay_finish_0002",
  });
  assert.equal(finish1.ok, true);
  assert.equal(finish2.ok, false);
  assert.equal(finish2.code, "ORDER_ALREADY_PAID");
  assert.equal(l1.order.onHand, 8);

  // 17: fallo de inventario revierte pagos y movimientos financieros completos
  const lFail = createLedger({ onHand: 1, reserved: 1, quantity: 2 });
  const failed = recordPayments(lFail, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_CASH, amount: 80_000 }],
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "INSUFFICIENT_STOCK");
  assert.equal(lFail.payments.length, 0);
  assert.equal(lFail.financialMovements.length, 0);
  assert.equal(lFail.order.status, "pending_confirmation");
});

test("18-22: reversal, duplicate reversal, cancel blocked with payments, auto-expiration protection, and Clients real balance", () => {
  const l = createLedger();
  recordPayments(l, {
    orgId: ORG_A,
    orderId: ORDER_1,
    allocations: [{ accountId: ACC_CASH, amount: 50_000 }],
  });

  // 20: cancelación bloqueada mientras haya pagos válidos
  assert.deepEqual(cancelOrder(l), { ok: false, code: "ORDER_HAS_ACTIVE_PAYMENTS" });

  // 21: pedido con abono válido NO expira automáticamente
  l.order.reservationExpired = true;
  assert.equal(runAutoExpire(l), false);
  assert.equal(l.order.status, "pending_confirmation");
  assert.equal(l.order.reservationStatus, "active");

  // 22: Clientes refleja saldo real ($30.000)
  const paidMapBefore = sumPaymentsByOrder([
    { order_id: ORDER_1, amount: 50_000, status: "valid" },
  ]);
  const clientBefore = computeCustomerFinancials(
    [{ id: ORDER_1, status: "pending_confirmation", total: 80_000, created_at: "2026-12-02T12:00:00Z" }],
    paidMapBefore
  );
  assert.equal(clientBefore.totalPaid, 50_000);
  assert.equal(clientBefore.outstandingBalance, 30_000);

  // 18: reversión de abono parcial
  const rev1 = reversePayment(l, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    reason: "Transferencia devuelta",
  });
  assert.equal(rev1.ok, true);
  assert.equal(rev1.paidTotal, 0);
  assert.equal(rev1.remainingBalance, 80_000);
  assert.equal(l.financialMovements.length, 2);
  assert.equal(l.financialMovements[1].direction, "outflow");
  assert.equal(l.financialMovements[1].reversalOf, "fm-1");

  // 19: reversión duplicada rechazada
  const rev2 = reversePayment(l, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    reason: "Segundo intento",
  });
  assert.deepEqual(rev2, { ok: false, code: "PAYMENT_ALREADY_REVERSED" });

  // Clientes excluye pagos revertidos del total pagado y restaura saldo $80.000
  const paidMapAfter = sumPaymentsByOrder([
    { order_id: ORDER_1, amount: 50_000, status: "reversed", reversed_at: "2026-12-02T13:00:00Z" },
  ]);
  const clientAfter = computeCustomerFinancials(
    [{ id: ORDER_1, status: "pending_confirmation", total: 80_000, created_at: "2026-12-02T12:00:00Z" }],
    paidMapAfter
  );
  assert.equal(clientAfter.totalPaid, 0);
  assert.equal(clientAfter.outstandingBalance, 80_000);

  // Ahora que no hay pagos válidos, sí permite cancelar
  assert.deepEqual(cancelOrder(l), { ok: true });
  assert.equal(l.order.status, "cancelled");
});

test("23-24: viewer blocked, org isolation, status helpers, and migration 012 SQL security invariants", () => {
  assert.equal(canManageOrders("viewer"), false);
  assert.equal(canManageOrders("operator"), true);
  assert.equal(canAccessOrganizationOrder(ORG_A, ORG_B), false);

  assert.equal(
    resolveOrderPaymentStatus({ orderTotal: 80_000, paidTotal: 0, status: "pending_confirmation" }),
    "unpaid"
  );
  assert.equal(
    resolveOrderPaymentStatus({ orderTotal: 80_000, paidTotal: 50_000, status: "pending_confirmation" }),
    "partially_paid"
  );
  assert.equal(
    resolveOrderPaymentStatus({ orderTotal: 80_000, paidTotal: 80_000, status: "confirmed" }),
    "paid"
  );
  assert.equal(isValidPaymentRow({ status: "valid", reversed_at: null }), true);
  assert.equal(isValidPaymentRow({ status: "reversed", reversed_at: null }), false);
  assert.equal(parseOptionalIdempotencyKey("pay_valid-key.01").ok, true);
  assert.equal(parseOptionalIdempotencyKey("bad key!").ok, false);
  assert.equal(parseOptionalPaidAt("2026-12-02T15:00:00Z").ok, true);
  assert.equal(parseOptionalPaidAt("not-a-date").ok, false);

  const sql = readFileSync(
    "supabase/migrations/202612020012_partial_and_split_order_payments.sql",
    "utf8"
  );
  assert.equal(sql.includes("create or replace function public.record_order_payments"), true);
  assert.equal(sql.includes("create or replace function public.reverse_order_payment"), true);
  assert.equal(sql.includes("idempotency_fingerprint text"), true);
  assert.equal(sql.includes("pg_advisory_xact_lock"), true);
  assert.equal(sql.includes("IDEMPOTENCY_KEY_REQUIRED"), true);
  assert.equal(sql.includes("IDEMPOTENCY_PAYLOAD_CONFLICT"), true);
  assert.equal(sql.includes("PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND"), true);
  assert.equal(sql.includes("financial_movements_reversal_of_uidx"), true);
  assert.equal(sql.includes("ACTOR_INACTIVE"), true);
  assert.equal(sql.includes("ORDER_HAS_ACTIVE_PAYMENTS"), true);
  assert.equal(sql.includes("COMPLETED_ORDER_REQUIRES_RETURN_PROCESS"), true);
  assert.equal(sql.includes("security definer"), true);
  assert.equal(sql.includes("set search_path = public"), true);
  assert.equal(sql.includes("revoke all on function public.record_order_full_payment"), true);
});

// ============================================================================
// Nuevas pruebas de endurecimiento (10 escenarios obligatorios)
// ============================================================================
function buildFingerprint({ orgId, orderId, allocations, note = null, paidAt = null }) {
  const sorted = [...allocations]
    .sort((a, b) => a.accountId.toLowerCase().localeCompare(b.accountId.toLowerCase()))
    .map((a) => ({
      accountId: a.accountId.toLowerCase(),
      amount: Number(a.amount).toFixed(2),
      reference: (a.reference ?? "").trim(),
    }));
  const canonical = JSON.stringify({
    organizationId: orgId.toLowerCase(),
    orderId: orderId.toLowerCase(),
    allocations: sorted,
    note: (note ?? "").trim(),
    paidAt: paidAt ?? "null",
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function createHardenedLedger() {
  const ORDER_2 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
  const ACTOR_ACTIVE = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
  const ACTOR_INACTIVE = "dddddddd-dddd-4ddd-8ddd-ddddddddddd2";
  return {
    ACTOR_ACTIVE,
    ACTOR_INACTIVE,
    ORDER_2,
    profiles: [
      { id: ACTOR_ACTIVE, organizationId: ORG_A, active: true },
      { id: ACTOR_INACTIVE, organizationId: ORG_A, active: false },
    ],
    orders: new Map([
      [ORDER_1, { id: ORDER_1, organizationId: ORG_A, status: "pending_confirmation", total: 80_000 }],
      [ORDER_2, { id: ORDER_2, organizationId: ORG_A, status: "pending_confirmation", total: 90_000 }],
    ]),
    payments: [],
    financialMovements: [],
    tick: 1,
  };
}

function hardenedRecord(db, { orgId, orderId, actorId, allocations, note = null, paidAt = null, idempotencyKey }) {
  const keyRes = parseRequiredIdempotencyKey(idempotencyKey);
  if (!keyRes.ok) return { ok: false, code: keyRes.code };

  const actor = db.profiles.find((p) => p.id === actorId && p.organizationId === orgId);
  if (!actor) return { ok: false, code: "ACTOR_NOT_IN_ORGANIZATION" };
  if (!actor.active) return { ok: false, code: "ACTOR_INACTIVE" };

  const valid = validatePaymentAllocations(allocations);
  if (!valid.ok) return { ok: false, code: valid.code };

  const fingerprint = buildFingerprint({
    orgId,
    orderId,
    allocations: valid.allocations,
    note,
    paidAt,
  });

  const existing = db.payments.filter(
    (p) => p.organizationId === orgId && p.idempotencyKey === keyRes.value
  );
  if (existing.length > 0) {
    if (existing[0].orderId !== orderId) return { ok: false, code: "IDEMPOTENCY_KEY_CONFLICT" };
    if (existing[0].fingerprint !== fingerprint) {
      return { ok: false, code: "IDEMPOTENCY_PAYLOAD_CONFLICT" };
    }
    const order = db.orders.get(orderId);
    const firstCreated = Math.min(...existing.map((p) => p.createdSeq));
    const registeredAmount = existing.reduce((s, p) => s + p.amount, 0);
    const previousPaid = db.payments
      .filter(
        (p) =>
          p.orderId === orderId &&
          p.status === "valid" &&
          p.idempotencyKey !== keyRes.value &&
          p.createdSeq <= firstCreated
      )
      .reduce((s, p) => s + p.amount, 0);
    const paidTotal = db.payments
      .filter((p) => p.orderId === orderId && p.status === "valid")
      .reduce((s, p) => s + p.amount, 0);
    return {
      ok: true,
      idempotentReplay: true,
      previousPaid: Math.max(0, previousPaid),
      registeredAmount,
      paidTotal,
      remainingBalance: Math.max(0, order.total - paidTotal),
      fullyPaid: order.total - paidTotal <= 0,
      payments: existing,
    };
  }

  const order = db.orders.get(orderId);
  if (!order || order.organizationId !== orgId) return { ok: false, code: "ORDER_NOT_FOUND" };
  const seq = db.tick++;
  for (const a of valid.allocations) {
    const id = `pay-${db.payments.length + 1}`;
    db.payments.push({
      id,
      organizationId: orgId,
      orderId,
      accountId: a.accountId,
      amount: a.amount,
      status: "valid",
      idempotencyKey: keyRes.value,
      fingerprint,
      createdSeq: seq,
    });
    db.financialMovements.push({
      id: `fm-${db.financialMovements.length + 1}`,
      organizationId: orgId,
      sourceTable: "payments",
      sourceId: id,
      direction: "inflow",
      source: "sale_payment",
      accountId: a.accountId,
      amount: a.amount,
      reversalOf: null,
    });
  }
  const paidTotal = db.payments
    .filter((p) => p.orderId === orderId && p.status === "valid")
    .reduce((s, p) => s + p.amount, 0);
  return {
    ok: true,
    idempotentReplay: false,
    previousPaid: Math.max(0, paidTotal - valid.totalAmount),
    registeredAmount: valid.totalAmount,
    paidTotal,
    remainingBalance: Math.max(0, order.total - paidTotal),
    fullyPaid: order.total - paidTotal <= 0,
  };
}

function hardenedReverse(db, { orgId, orderId, paymentId, actorId, reason }) {
  if (!reason || reason.trim().length < 3) return { ok: false, code: "REVERSAL_REASON_REQUIRED" };
  const actor = db.profiles.find((p) => p.id === actorId && p.organizationId === orgId);
  if (!actor) return { ok: false, code: "ACTOR_NOT_IN_ORGANIZATION" };
  if (!actor.active) return { ok: false, code: "ACTOR_INACTIVE" };

  const pay = db.payments.find(
    (p) => p.id === paymentId && p.orderId === orderId && p.organizationId === orgId
  );
  if (!pay) return { ok: false, code: "PAYMENT_NOT_FOUND" };
  if (pay.status === "reversed") return { ok: false, code: "PAYMENT_ALREADY_REVERSED" };

  const matches = db.financialMovements.filter(
    (fm) =>
      fm.organizationId === orgId &&
      fm.sourceTable === "payments" &&
      fm.sourceId === pay.id &&
      fm.direction === "inflow" &&
      fm.source === "sale_payment" &&
      fm.accountId === pay.accountId &&
      fm.amount === pay.amount &&
      fm.reversalOf === null
  );
  if (matches.length !== 1) return { ok: false, code: "PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND" };

  // Simula UNIQUE(reversal_of) WHERE reversal_of IS NOT NULL
  const alreadyHasReversal = db.financialMovements.some((fm) => fm.reversalOf === matches[0].id);
  if (alreadyHasReversal) return { ok: false, code: "DUPLICATE_FINANCIAL_REVERSAL" };

  pay.status = "reversed";
  db.financialMovements.push({
    id: `fm-${db.financialMovements.length + 1}`,
    organizationId: orgId,
    sourceTable: "payments",
    sourceId: pay.id,
    direction: "outflow",
    source: "refund",
    accountId: pay.accountId,
    amount: pay.amount,
    reversalOf: matches[0].id,
  });
  return { ok: true };
}

test("hardening 1-6: mandatory idempotencyKey, same-payload replay, cross-order conflict, payload conflicts, and post-reversal non-negative replay", () => {
  // 1. idempotencyKey obligatoria
  assert.deepEqual(parseRequiredIdempotencyKey(undefined), { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" });
  assert.deepEqual(parseRequiredIdempotencyKey("   "), { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" });

  const db = createHardenedLedger();
  const baseAlloc = [{ accountId: ACC_CASH, amount: 50_000, reference: "REF-1" }];

  // Primer abono válido
  const r1 = hardenedRecord(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    actorId: db.ACTOR_ACTIVE,
    allocations: baseAlloc,
    idempotencyKey: "pay_hardened_0001",
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.idempotentReplay, false);

  // 2. Misma clave + mismo pedido/payload -> replay sin duplicar
  const rReplay = hardenedRecord(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    actorId: db.ACTOR_ACTIVE,
    allocations: baseAlloc,
    idempotencyKey: "pay_hardened_0001",
  });
  assert.equal(rReplay.ok, true);
  assert.equal(rReplay.idempotentReplay, true);
  assert.equal(rReplay.registeredAmount, 50_000);
  assert.equal(rReplay.previousPaid, 0);
  assert.equal(db.payments.length, 1);

  // 3. Misma clave en otro pedido -> IDEMPOTENCY_KEY_CONFLICT
  const rOtherOrder = hardenedRecord(db, {
    orgId: ORG_A,
    orderId: db.ORDER_2,
    actorId: db.ACTOR_ACTIVE,
    allocations: baseAlloc,
    idempotencyKey: "pay_hardened_0001",
  });
  assert.deepEqual(rOtherOrder, { ok: false, code: "IDEMPOTENCY_KEY_CONFLICT" });

  // 4. Misma clave con monto diferente -> IDEMPOTENCY_PAYLOAD_CONFLICT
  const rDiffAmount = hardenedRecord(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    actorId: db.ACTOR_ACTIVE,
    allocations: [{ accountId: ACC_CASH, amount: 40_000, reference: "REF-1" }],
    idempotencyKey: "pay_hardened_0001",
  });
  assert.deepEqual(rDiffAmount, { ok: false, code: "IDEMPOTENCY_PAYLOAD_CONFLICT" });

  // 5. Misma clave con cuenta diferente -> IDEMPOTENCY_PAYLOAD_CONFLICT
  const rDiffAccount = hardenedRecord(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    actorId: db.ACTOR_ACTIVE,
    allocations: [{ accountId: ACC_BANK, amount: 50_000, reference: "REF-1" }],
    idempotencyKey: "pay_hardened_0001",
  });
  assert.deepEqual(rDiffAccount, { ok: false, code: "IDEMPOTENCY_PAYLOAD_CONFLICT" });

  // 6. Replay después de revertir el pago: previousPaid nunca negativo, paidTotal = 0, remainingBalance = 80.000
  const rev = hardenedReverse(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    actorId: db.ACTOR_ACTIVE,
    reason: "Error en comprobante",
  });
  assert.equal(rev.ok, true);

  const rAfterRev = hardenedRecord(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    actorId: db.ACTOR_ACTIVE,
    allocations: baseAlloc,
    idempotencyKey: "pay_hardened_0001",
  });
  assert.equal(rAfterRev.ok, true);
  assert.equal(rAfterRev.idempotentReplay, true);
  assert.equal(rAfterRev.previousPaid, 0);
  assert.equal(rAfterRev.registeredAmount, 50_000);
  assert.equal(rAfterRev.paidTotal, 0);
  assert.equal(rAfterRev.remainingBalance, 80_000);
});

test("hardening 7-10: missing/mismatched original movement rejected, single reversal per movement, inactive actor rejected", () => {
  const db = createHardenedLedger();

  // 10. Actor inactivo rechazado en record_order_payments
  const inactivePay = hardenedRecord(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    actorId: db.ACTOR_INACTIVE,
    allocations: [{ accountId: ACC_CASH, amount: 20_000 }],
    idempotencyKey: "pay_inactive_actor_01",
  });
  assert.deepEqual(inactivePay, { ok: false, code: "ACTOR_INACTIVE" });

  // Registrar pago válido con actor activo
  hardenedRecord(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    actorId: db.ACTOR_ACTIVE,
    allocations: [{ accountId: ACC_CASH, amount: 20_000 }],
    idempotencyKey: "pay_valid_for_rev_01",
  });

  // 10b. Actor inactivo rechazado en reverse_order_payment
  const inactiveRev = hardenedReverse(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    actorId: db.ACTOR_INACTIVE,
    reason: "Intento inactivo",
  });
  assert.deepEqual(inactiveRev, { ok: false, code: "ACTOR_INACTIVE" });

  // 8. Movimiento original con cuenta o monto incorrecto -> PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND
  db.financialMovements[0].amount = 19_999;
  const wrongAmountRev = hardenedReverse(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    actorId: db.ACTOR_ACTIVE,
    reason: "Monto alterado",
  });
  assert.deepEqual(wrongAmountRev, { ok: false, code: "PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND" });
  assert.equal(db.payments[0].status, "valid");

  db.financialMovements[0].amount = 20_000;
  db.financialMovements[0].accountId = ACC_BANK;
  const wrongAccountRev = hardenedReverse(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    actorId: db.ACTOR_ACTIVE,
    reason: "Cuenta alterada",
  });
  assert.deepEqual(wrongAccountRev, { ok: false, code: "PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND" });
  assert.equal(db.payments[0].status, "valid");

  // 7. Sin movimiento financiero original -> PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND
  const savedFm = db.financialMovements.pop();
  const missingFmRev = hardenedReverse(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    actorId: db.ACTOR_ACTIVE,
    reason: "Sin movimiento original",
  });
  assert.deepEqual(missingFmRev, { ok: false, code: "PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND" });
  assert.equal(db.payments[0].status, "valid");

  // 9. Restaurar movimiento correcto -> 1 sola reversión permitida
  savedFm.accountId = ACC_CASH;
  db.financialMovements.push(savedFm);
  const okRev = hardenedReverse(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    actorId: db.ACTOR_ACTIVE,
    reason: "Reversión válida",
  });
  assert.equal(okRev.ok, true);
  assert.equal(db.financialMovements.filter((fm) => fm.reversalOf === savedFm.id).length, 1);

  const dupRev = hardenedReverse(db, {
    orgId: ORG_A,
    orderId: ORDER_1,
    paymentId: "pay-1",
    actorId: db.ACTOR_ACTIVE,
    reason: "Segunda reversión",
  });
  assert.deepEqual(dupRev, { ok: false, code: "PAYMENT_ALREADY_REVERSED" });
});

test("migration 013 fixes advisory lock with hashtextextended, forbids ::bit(64)::bigint, and only redefines record_order_payments", () => {
  const sql013 = readFileSync(
    "supabase/migrations/202612020013_fix_payment_advisory_lock.sql",
    "utf8"
  );
  const lower = sql013.toLowerCase();

  // Debe rechazar expresamente el patrón inválido ::bit(64)::bigint
  assert.equal(lower.includes("::bit(64)::bigint"), false);
  // Debe usar hashtextextended + pg_advisory_xact_lock
  assert.equal(lower.includes("hashtextextended("), true);
  assert.equal(lower.includes("pg_advisory_xact_lock(v_lock_key)"), true);
  // Seguridad y permisos intactos
  assert.equal(lower.includes("create or replace function public.record_order_payments"), true);
  assert.equal(lower.includes("security definer"), true);
  assert.equal(lower.includes("set search_path = public"), true);
  assert.equal(
    lower.includes(
      "revoke all on function public.record_order_payments(uuid, uuid, uuid, jsonb, timestamptz, text, text)"
    ),
    true
  );
  assert.equal(lower.includes("to service_role"), true);
  // No modifica tablas, no borra pagos, no cambia datos ni toca otras funciones
  assert.equal(lower.includes("alter table"), false);
  assert.equal(lower.includes("delete from"), false);
  assert.equal(lower.includes("drop "), false);
  assert.equal(lower.includes("reverse_order_payment"), false);
  assert.equal(lower.includes("cancel_admin_order"), false);
});
