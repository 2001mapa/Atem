import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildCustomerStatusWhatsAppMessage,
  buildOrderReceiptData,
  buildReceiptFileName,
  buildReceiptVerificationCode,
  buildValidatedWhatsAppUrl,
  canGenerateOrderReceipt,
  formatReceiptPaymentMethod,
  getFinancialStatusLabel,
  getNextOperationalAction,
  getOperationalStatusLabel,
  getOrderProgressSteps,
  validateOperationalStatusTransition,
} from "./receipt.ts";

const STATUS_ROUTE_SRC = fs.readFileSync(
  path.join(process.cwd(), "app", "api", "admin", "orders", "[id]", "status", "route.ts"),
  "utf8"
);

// 1. Receipt visibility strictly requires full payment, valid payment, and non-cancelled/expired status
test("canGenerateOrderReceipt returns true only when fully paid with valid payment and active status", () => {
  assert.equal(
    canGenerateOrderReceipt({ status: "confirmed", remainingBalance: 0, validPaymentsCount: 1 }),
    true
  );
  assert.equal(
    canGenerateOrderReceipt({ status: "preparing", remainingBalance: 0, validPaymentsCount: 2 }),
    true
  );
  assert.equal(
    canGenerateOrderReceipt({ status: "ready", remainingBalance: 0, validPaymentsCount: 1 }),
    true
  );
  assert.equal(
    canGenerateOrderReceipt({ status: "delivered", remainingBalance: 0, validPaymentsCount: 1 }),
    true
  );
  // Blocked cases
  assert.equal(
    canGenerateOrderReceipt({ status: "pending_confirmation", remainingBalance: 0, validPaymentsCount: 1 }),
    false
  );
  assert.equal(
    canGenerateOrderReceipt({ status: "confirmed", remainingBalance: 1000, validPaymentsCount: 1 }),
    false
  );
  assert.equal(
    canGenerateOrderReceipt({ status: "confirmed", remainingBalance: 0, validPaymentsCount: 0 }),
    false
  );
  assert.equal(
    canGenerateOrderReceipt({ status: "cancelled", remainingBalance: 0, validPaymentsCount: 1 }),
    false
  );
  assert.equal(
    canGenerateOrderReceipt({ status: "expired", remainingBalance: 0, validPaymentsCount: 1 }),
    false
  );
});

// 2. WhatsApp status messages per operational state
test("buildCustomerStatusWhatsAppMessage builds exact copy per operational state", () => {
  const confirmed = buildCustomerStatusWhatsAppMessage({
    customerName: "María Pérez",
    orderNumber: 12,
    total: 80000,
    status: "confirmed",
  });
  assert.ok(confirmed.includes("Hola, María Pérez. Confirmamos el pago de tu Pedido #12 por $80.000."));
  assert.ok(confirmed.includes("Tu pago fue recibido y comenzaremos a preparar tu pedido."));
  assert.ok(confirmed.endsWith("ATEM Oro Laminado"));

  const preparing = buildCustomerStatusWhatsAppMessage({
    customerName: "María Pérez",
    orderNumber: 12,
    total: 80000,
    status: "preparing",
  });
  assert.ok(preparing.includes("Tu pedido se encuentra en preparación."));

  const ready = buildCustomerStatusWhatsAppMessage({
    customerName: "María Pérez",
    orderNumber: 12,
    total: 80000,
    status: "ready",
  });
  assert.ok(ready.includes("Tu pedido ya está listo para entrega o envío."));

  const delivered = buildCustomerStatusWhatsAppMessage({
    customerName: "María Pérez",
    orderNumber: 12,
    total: 80000,
    status: "delivered",
  });
  assert.ok(delivered.includes("Tu pedido fue entregado. Gracias por comprar en ATEM."));
});

// 3. Payment method formatting
test("formatReceiptPaymentMethod formats with and without reference", () => {
  assert.equal(
    formatReceiptPaymentMethod({ accountName: "Nequi", amount: 30000, reference: "REF-01" }),
    "Nequi: $30.000 (Ref. REF-01)"
  );
  assert.equal(
    formatReceiptPaymentMethod({ accountName: "Efectivo", amount: 50000, reference: null }),
    "Efectivo: $50.000"
  );
});

// 4. Allowed and rejected operational status transitions
test("validateOperationalStatusTransition allows confirmed -> preparing -> ready -> delivered only", () => {
  const t1 = validateOperationalStatusTransition({
    currentStatus: "confirmed",
    nextStatus: "preparing",
    orderTotal: 80000,
    paidTotal: 80000,
    validPaymentsCount: 2,
  });
  assert.deepEqual(t1, { ok: true, nextStatus: "preparing", inventoryDelta: 0 });

  const t2 = validateOperationalStatusTransition({
    currentStatus: "preparing",
    nextStatus: "ready",
    orderTotal: 80000,
    paidTotal: 80000,
    validPaymentsCount: 2,
  });
  assert.deepEqual(t2, { ok: true, nextStatus: "ready", inventoryDelta: 0 });

  const t3 = validateOperationalStatusTransition({
    currentStatus: "ready",
    nextStatus: "delivered",
    orderTotal: 80000,
    paidTotal: 80000,
    validPaymentsCount: 2,
  });
  assert.deepEqual(t3, { ok: true, nextStatus: "delivered", inventoryDelta: 0 });

  // Reject skipping steps
  assert.equal(
    validateOperationalStatusTransition({
      currentStatus: "confirmed",
      nextStatus: "ready",
      orderTotal: 80000,
      paidTotal: 80000,
      validPaymentsCount: 1,
    }).ok,
    false
  );

  // Reject unpaid or partially paid
  const unpaid = validateOperationalStatusTransition({
    currentStatus: "confirmed",
    nextStatus: "preparing",
    orderTotal: 80000,
    paidTotal: 50000,
    validPaymentsCount: 1,
  });
  assert.equal(unpaid.ok, false);
  if (!unpaid.ok) assert.equal(unpaid.code, "ORDER_PAYMENT_INCOMPLETE");

  // Reject reversing from delivered
  const fromDelivered = validateOperationalStatusTransition({
    currentStatus: "delivered",
    nextStatus: "ready",
    orderTotal: 80000,
    paidTotal: 80000,
    validPaymentsCount: 1,
  });
  assert.equal(fromDelivered.ok, false);
  if (!fromDelivered.ok) assert.equal(fromDelivered.code, "ORDER_ALREADY_DELIVERED");

  // Reject cancelled or expired
  assert.equal(
    validateOperationalStatusTransition({
      currentStatus: "cancelled",
      nextStatus: "preparing",
      orderTotal: 80000,
      paidTotal: 80000,
      validPaymentsCount: 1,
    }).ok,
    false
  );
  assert.equal(
    validateOperationalStatusTransition({
      currentStatus: "expired",
      nextStatus: "preparing",
      orderTotal: 80000,
      paidTotal: 80000,
      validPaymentsCount: 1,
    }).ok,
    false
  );
});

// 5. Invalid phone handling for WhatsApp URL
test("buildValidatedWhatsAppUrl rejects invalid phones and normalizes Colombian 10-digit numbers", () => {
  assert.equal(buildValidatedWhatsAppUrl(null, "Hola"), null);
  assert.equal(buildValidatedWhatsAppUrl("", "Hola"), null);
  assert.equal(buildValidatedWhatsAppUrl("abc", "Hola"), null);
  assert.equal(buildValidatedWhatsAppUrl("12345", "Hola"), null);
  assert.equal(buildValidatedWhatsAppUrl("123456789012345678", "Hola"), null);

  const valid = buildValidatedWhatsAppUrl("300 123-4567", "Hola");
  assert.equal(valid, "https://wa.me/573001234567?text=Hola");
});

// 6. Safe receipt filename & short verification code
test("buildReceiptFileName and buildReceiptVerificationCode produce safe customer-facing values", () => {
  assert.equal(buildReceiptFileName(42), "ATEM-Pedido-42-Comprobante.png");
  assert.equal(buildReceiptFileName(-5), "ATEM-Pedido-0-Comprobante.png");

  const code = buildReceiptVerificationCode(42, "8c5045aa-e6f7-42d0-aae6-d7685a591c12");
  assert.equal(code, "ATEM-42-8C5045");
  assert.equal(code.includes("8c5045aa-e6f7-42d0-aae6-d7685a591c12"), false);
});

// 7. Receipt excludes internal costs, margins, org IDs, full UUIDs, admin notes, and reversed payments
test("buildOrderReceiptData excludes internal costs, org IDs, full UUIDs, admin notes, and reversed payments", () => {
  const fullUuid = "8c5045aa-e6f7-42d0-aae6-d7685a591c12";
  const receipt = buildOrderReceiptData({
    order: {
      id: fullUuid,
      orderNumber: 3,
      channel: "retail",
      status: "ready",
      customerName: "Cliente Prueba 1",
      subtotal: 80000,
      discount: 0,
      shipping: 0,
      total: 80000,
      paidTotal: 80000,
      remainingBalance: 0,
      confirmedAt: "2026-12-02T22:41:26Z",
      createdAt: "2026-12-02T20:00:00Z",
    },
    items: [
      {
        name: "Tops Corazón",
        quantity: 1,
        unitPrice: 80000,
        lineTotal: 80000,
        // Extra internal fields should never leak
        unitCost: 22000,
        margin: 58000,
      },
    ],
    payments: [
      { accountName: "Efectivo", amount: 20000, reference: null, reversed: false },
      { accountName: "Nequi", amount: 30000, reference: "CIERRE-NEQUI-P3", reversed: false },
      { accountName: "Bancolombia", amount: 30000, reference: "CIERRE-BANCO-P3", reversed: false },
      { accountName: "Nequi", amount: 10000, reference: "REV-01", reversed: true },
    ],
  });

  assert.ok(receipt);
  const serialized = JSON.stringify(receipt);
  assert.equal(serialized.includes("unitCost"), false);
  assert.equal(serialized.includes("margin"), false);
  assert.equal(serialized.includes("organizationId"), false);
  assert.equal(serialized.includes(fullUuid), false);
  assert.equal(serialized.includes("REV-01"), false);
  assert.equal(receipt.paymentMethods.length, 3);
  assert.equal(receipt.closingNote, "Tu pedido está listo.");
  assert.equal(receipt.remainingBalance, 0);
});

// 8. Operational status endpoint never touches inventory tables or modifies channel/prices
test("Operational status route never touches inventory tables and requires admin roles", () => {
  assert.equal(STATUS_ROUTE_SRC.includes("inventory_balances"), false);
  assert.equal(STATUS_ROUTE_SRC.includes("inventory_movements"), false);
  assert.equal(STATUS_ROUTE_SRC.includes("inventory_reservations"), false);
  assert.ok(STATUS_ROUTE_SRC.includes('requireAdmin(["owner", "admin", "operator"])'));
  assert.ok(STATUS_ROUTE_SRC.includes('"cache-control": "no-store"'));
});

// 9. Terminology rule & progress stepper never mark future steps as completed
test("Terminology distinguishes Pagado from Cancelado and stepper never marks future steps completed", () => {
  assert.equal(getOperationalStatusLabel("confirmed", "paid"), "Pagado");
  assert.equal(getOperationalStatusLabel("cancelled", "unpaid"), "Cancelado");
  assert.equal(getFinancialStatusLabel("paid"), "Pagado");
  assert.equal(getNextOperationalAction("delivered", 0, 1), null);

  const steps = getOrderProgressSteps("preparing");
  assert.deepEqual(
    steps.map((s) => s.state),
    ["completed", "completed", "current", "upcoming", "upcoming"]
  );
});
