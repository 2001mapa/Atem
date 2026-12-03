import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { extractCronToken, verifyCronSecret } from "../cron/auth.ts";
import { getEmailNotificationStatus, sendOptionalEmail } from "../notifications/email.ts";
import { buildPaymentReminderWhatsAppMessage } from "../orders/receipt.ts";
import { buildAdminAlerts } from "./engine.ts";

const ROOT = process.cwd();
const CRON_ROUTE_SRC = fs.readFileSync(
  path.join(ROOT, "app", "api", "cron", "release-reservations", "route.ts"),
  "utf8"
);
const ALERTS_ROUTE_SRC = fs.readFileSync(
  path.join(ROOT, "app", "api", "admin", "alerts", "route.ts"),
  "utf8"
);
const BELL_SRC = fs.readFileSync(
  path.join(ROOT, "app", "components", "admin", "AdminAlertsBell.tsx"),
  "utf8"
);
const INTEL_VIEW_SRC = fs.readFileSync(
  path.join(ROOT, "app", "components", "admin", "IntelligenceView.tsx"),
  "utf8"
);
const MIGRATION_012_SRC = fs.readFileSync(
  path.join(ROOT, "supabase", "migrations", "202612020012_partial_and_split_order_payments.sql"),
  "utf8"
);

// 1. CRON_SECRET missing / wrong / valid
test("1. verifyCronSecret rejects missing/wrong secrets and accepts exact Bearer token", () => {
  assert.equal(verifyCronSecret(null, "super-secret-123"), false);
  assert.equal(verifyCronSecret("", "super-secret-123"), false);
  assert.equal(verifyCronSecret("wrong-secret", "super-secret-123"), false);
  assert.equal(verifyCronSecret("super-secret-123", ""), false);
  assert.equal(verifyCronSecret("super-secret-123", undefined), false);
  assert.equal(verifyCronSecret("super-secret-123", "super-secret-123"), true);

  assert.equal(
    extractCronToken({ authorization: "Bearer my-token-999" }),
    "my-token-999"
  );
  assert.equal(extractCronToken({ cronSecretHeader: "alt-token" }), "alt-token");
  assert.equal(extractCronToken({}), null);
});

// 2-3. Cron route idempotency, 401 protection, and partial-payment protection in RPC
test("2-3. Cron route enforces 401 + no-store and RPC protects partial-payment orders", () => {
  assert.ok(CRON_ROUTE_SRC.includes("verifyCronSecret("));
  assert.ok(CRON_ROUTE_SRC.includes("status: 401"));
  assert.ok(CRON_ROUTE_SRC.includes('"cache-control": "no-store"'));
  assert.ok(CRON_ROUTE_SRC.includes("release_expired_inventory_reservations"));
  // Migration 012 protects pending_confirmation orders with valid payments
  assert.ok(MIGRATION_012_SRC.includes("Protege reservas de pedidos que ya tienen al menos un abono válido"));
  assert.ok(MIGRATION_012_SRC.includes("and pay.status = 'valid'"));
});

// 4-5. Stock available = on_hand - reserved & reserved > on_hand critical inconsistency
test("4-5. buildAdminAlerts computes available = on_hand - reserved and flags reserved > on_hand as critical", () => {
  const { alerts } = buildAdminAlerts({
    nowMs: Date.parse("2026-12-02T20:00:00Z"),
    orders: [],
    orderPayments: [],
    reservations: [],
    products: [
      { id: "p-inconsistent", sku: "INC-1", name: "Cadena Error", active: true, track_inventory: true, image_url: "https://x/1.jpg" },
      { id: "p-out", sku: "OUT-1", name: "Aretes Agotados", active: true, track_inventory: true, image_url: "https://x/2.jpg" },
      { id: "p-low", sku: "LOW-1", name: "Tops Bajos", active: true, track_inventory: true, image_url: "https://x/3.jpg", low_stock_threshold: 4 },
      { id: "p-ok", sku: "OK-1", name: "Pulsera OK", active: true, track_inventory: true, image_url: null },
    ],
    inventoryBalances: [
      { product_id: "p-inconsistent", on_hand: 2, reserved: 5 },
      { product_id: "p-out", on_hand: 2, reserved: 2 },
      { product_id: "p-low", on_hand: 5, reserved: 2 }, // available = 3 <= 4 -> warning
      { product_id: "p-ok", on_hand: 20, reserved: 0 }, // available = 20 -> only missing image info
    ],
    suppliers: [],
    purchases: [],
  });

  const inc = alerts.find((a) => a.entityId === "p-inconsistent");
  assert.equal(inc?.type, "inventory_reserved_exceeds_on_hand");
  assert.equal(inc?.severity, "critical");

  const out = alerts.find((a) => a.entityId === "p-out");
  assert.equal(out?.type, "inventory_out_of_stock");
  assert.equal(out?.severity, "critical");

  const low = alerts.find((a) => a.entityId === "p-low");
  assert.equal(low?.type, "inventory_low_stock");
  assert.equal(low?.severity, "warning");

  const noImg = alerts.find((a) => a.entityId === "p-ok");
  assert.equal(noImg?.type, "inventory_missing_image");
  assert.equal(noImg?.severity, "info");
});

// 6-7. Supplier overdue/due-today/due-soon alerts, inactive debt, credit exceeded & severity sort order
test("6-7. buildAdminAlerts flags supplier obligations and sorts critical -> warning -> info -> date", () => {
  const nowMs = Date.parse("2026-12-02T20:00:00Z"); // 2026-12-02 15:00 Bogota
  const { alerts, counts } = buildAdminAlerts({
    nowMs,
    orders: [
      {
        id: "o-conf",
        order_number: 3,
        customer_name_snapshot: "Ana",
        channel: "retail",
        status: "confirmed",
        total: 80000,
        created_at: "2026-12-02T15:00:00Z",
        confirmed_at: "2026-12-02T19:00:00Z",
      },
      {
        id: "o-pend",
        order_number: 1,
        customer_name_snapshot: "Luis",
        channel: "wholesale",
        status: "pending_confirmation",
        total: 200000,
        created_at: "2026-12-02T16:00:00Z",
      },
    ],
    orderPayments: [],
    reservations: [],
    products: [],
    inventoryBalances: [],
    suppliers: [
      { id: "s-1", name: "Taller Oro", credit_limit: 500000, active: false, created_at: "2026-11-01T00:00:00Z" },
    ],
    purchases: [
      { id: "pu-overdue", supplier_id: "s-1", status: "received", total: 400000, paid_total: 0, due_at: "2026-11-30T23:59:59Z", purchased_at: "2026-11-01T00:00:00Z" },
      { id: "pu-today", supplier_id: "s-1", status: "received", total: 200000, paid_total: 0, due_at: "2026-12-02T23:00:00Z", purchased_at: "2026-11-15T00:00:00Z" },
      { id: "pu-soon", supplier_id: "s-1", status: "received", total: 100000, paid_total: 0, due_at: "2026-12-04T20:00:00Z", purchased_at: "2026-11-20T00:00:00Z" },
    ],
  });

  assert.ok(alerts.some((a) => a.type === "supplier_obligation_overdue" && a.severity === "critical"));
  assert.ok(alerts.some((a) => a.type === "supplier_obligation_due_today" && a.severity === "warning"));
  assert.ok(alerts.some((a) => a.type === "supplier_obligation_due_soon" && a.severity === "warning"));
  assert.ok(alerts.some((a) => a.type === "supplier_inactive_with_debt" && a.severity === "warning"));
  assert.ok(alerts.some((a) => a.type === "supplier_credit_exceeded" && a.severity === "warning"));
  assert.ok(alerts.some((a) => a.type === "order_pending_over_2h" && a.channel === "Mayorista"));
  assert.ok(alerts.some((a) => a.type === "order_confirmed_not_preparing" && a.severity === "info"));

  // Strict severity ordering: all critical before warning before info
  const ranks = alerts.map((a) => (a.severity === "critical" ? 0 : a.severity === "warning" ? 1 : 2));
  for (let i = 1; i < ranks.length; i++) {
    assert.ok(ranks[i] >= ranks[i - 1], "Alerts must be sorted critical -> warning -> info");
  }
  assert.equal(counts.total, alerts.length);
});

// 8-9. Alerts route org isolation & zero mock data in AdminAlertsBell
test("8-9. Alerts API enforces session organization isolation and Bell UI has zero mock data", () => {
  assert.ok(ALERTS_ROUTE_SRC.includes('requireAdmin(["owner", "admin", "operator", "viewer"])'));
  assert.ok(ALERTS_ROUTE_SRC.includes("identity.organizationId"));
  assert.ok(ALERTS_ROUTE_SRC.includes('"cache-control": "no-store"'));
  assert.equal(ALERTS_ROUTE_SRC.includes('searchParams.get("organizationId")'), false);

  assert.ok(BELL_SRC.includes("/api/admin/alerts"));
  assert.ok(BELL_SRC.includes("Todo está al día"));
  assert.equal(/mockAlerts|demoAlerts/i.test(BELL_SRC), false);
});

// 10. Optional email notifier behaves safely when unconfigured
test("10. Optional email notifier reports unconfigured status and skips without throwing", async () => {
  const status = getEmailNotificationStatus({});
  assert.equal(status.configured, false);
  assert.equal(status.label, "Correo automático no configurado");
  assert.deepEqual(status.missingVars, ["EMAIL_PROVIDER", "EMAIL_API_KEY", "EMAIL_FROM"]);

  const sendResult = await sendOptionalEmail(
    { to: "cliente@atem.test", subject: "Prueba", text: "Hola" },
    {}
  );
  assert.deepEqual(sendResult, {
    sent: false,
    skipped: true,
    reason: "EMAIL_NOT_CONFIGURED",
  });
});

// 11. Honest gross margin label in Intelligence + manual payment reminder message
test("11. Intelligence uses honest gross margin labels and payment reminder includes required fields", () => {
  assert.ok(INTEL_VIEW_SRC.includes("Margen bruto antes de gastos"));
  assert.ok(INTEL_VIEW_SRC.includes("Venta de productos"));
  assert.ok(INTEL_VIEW_SRC.includes("Envío cobrado"));
  assert.ok(INTEL_VIEW_SRC.includes("Costo histórico de mercancía"));
  assert.ok(INTEL_VIEW_SRC.includes("No incluye gastos operativos ni costo real de envío."));
  assert.equal(/Ganancia neta/i.test(INTEL_VIEW_SRC), false);

  const msg = buildPaymentReminderWhatsAppMessage({
    customerName: "Cliente Prueba 1",
    orderNumber: 1,
    total: 101000,
    remainingBalance: 101000,
    paymentStatus: "unpaid",
  });
  assert.ok(msg.includes("Cliente Prueba 1"));
  assert.ok(msg.includes("Pedido #1"));
  assert.ok(msg.includes("$101.000"));
  assert.ok(msg.includes("Pago pendiente"));
  assert.ok(msg.includes("ATEM Oro Laminado"));
});
