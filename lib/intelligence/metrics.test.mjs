import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildIntelligenceReport,
  resolveBogotaPeriod,
  toBogotaDateKey,
} from "./metrics.ts";

const ROOT = process.cwd();
const ROUTE_SRC = fs.readFileSync(
  path.join(ROOT, "app", "api", "admin", "intelligence", "route.ts"),
  "utf8"
);
const VIEW_SRC = fs.readFileSync(
  path.join(ROOT, "app", "components", "admin", "IntelligenceView.tsx"),
  "utf8"
);

// 1. America/Bogota timezone mapping (UTC Dec 3 00:24:47Z is still Dec 2 in Colombia)
test("1. resolveBogotaPeriod and toBogotaDateKey handle America/Bogota UTC-5 boundaries accurately", () => {
  assert.equal(toBogotaDateKey("2026-12-03T00:24:47.434431+00:00"), "2026-12-02");
  assert.equal(toBogotaDateKey("2026-12-03T04:59:59.999Z"), "2026-12-02");
  assert.equal(toBogotaDateKey("2026-12-03T05:00:00.000Z"), "2026-12-03");

  const thisMonth = resolveBogotaPeriod({
    period: "this_month",
    now: new Date("2026-12-03T01:00:00.000Z"), // Dec 2 20:00 Bogota
  });
  assert.equal(thisMonth.ok, true);
  if (thisMonth.ok) {
    assert.equal(thisMonth.range.fromDate, "2026-12-01");
    assert.equal(thisMonth.range.toDate, "2026-12-02");
    assert.equal(thisMonth.range.startUtcIso, "2026-12-01T05:00:00.000Z");
    assert.equal(thisMonth.range.endUtcIso, "2026-12-03T04:59:59.999Z");
    assert.equal(thisMonth.range.previousFromDate, "2026-11-29");
    assert.equal(thisMonth.range.previousToDate, "2026-11-30");
  }

  // Custom range validation (> 366 days rejected, reversed dates rejected)
  assert.deepEqual(
    resolveBogotaPeriod({ period: "custom", from: "2026-12-10", to: "2026-12-01" }),
    { ok: false, code: "INVALID_DATE_RANGE" }
  );
  assert.deepEqual(
    resolveBogotaPeriod({ period: "custom", from: "2025-01-01", to: "2026-12-31" }),
    { ok: false, code: "DATE_RANGE_TOO_LARGE" }
  );
  assert.deepEqual(resolveBogotaPeriod({ period: "unknown" }), {
    ok: false,
    code: "INVALID_PERIOD",
  });
});

// 2. Confirmed sales vs excluded statuses, Detal vs Mayorista, customer refunds, supplier reversals, net flow
test("2. buildIntelligenceReport reproduces exact ATEM figures (Pedido #3, voided Pedido #2, pending Pedido #1, supplier net $1.2M)", () => {
  const pRes = resolveBogotaPeriod({
    period: "this_month",
    now: new Date("2026-12-03T04:00:00.000Z"), // Dec 2 23:00 Bogota
  });
  assert.equal(pRes.ok, true);
  if (!pRes.ok) return;

  const report = buildIntelligenceReport({
    period: pRes.range,
    nowMs: Date.parse("2026-12-03T04:00:00.000Z"),
    accounts: [
      { id: "acc-bank", name: "Bancolombia", account_type: "bank", active: true },
      { id: "acc-nequi", name: "Nequi", account_type: "wallet", active: true },
      { id: "acc-cash", name: "Efectivo", account_type: "cash", active: true },
    ],
    orders: [
      // Pedido #3: confirmed Detal $80.000
      {
        id: "ord-3",
        order_number: 3,
        customer_id: "cust-1",
        customer_name_snapshot: "Cliente Prueba 1",
        channel: "retail",
        status: "confirmed",
        subtotal: 68000,
        discount_total: 0,
        shipping_total: 12000,
        total: 80000,
        confirmed_at: "2026-12-02T22:41:26.000Z",
        created_at: "2026-12-02T18:04:00.000Z",
      },
      // Pedido #2: cancelled (voided & refunded) — must NOT count as confirmed sale
      {
        id: "ord-2",
        order_number: 2,
        customer_id: "cust-1",
        customer_name_snapshot: "Cliente Prueba 1",
        channel: "retail",
        status: "cancelled",
        subtotal: 128000,
        discount_total: 0,
        shipping_total: 12000,
        total: 140000,
        confirmed_at: "2026-12-02T23:26:02.000Z",
        created_at: "2026-12-02T17:58:11.000Z",
      },
      // Pedido #1: pending_confirmation $101.000 — pending only
      {
        id: "ord-1",
        order_number: 1,
        customer_id: "cust-1",
        customer_name_snapshot: "Cliente Prueba 1",
        channel: "retail",
        status: "pending_confirmation",
        subtotal: 89000,
        discount_total: 0,
        shipping_total: 12000,
        total: 101000,
        confirmed_at: null,
        created_at: "2026-12-02T17:00:00.000Z",
      },
      // Previous period confirmed order (for variation test)
      {
        id: "ord-prev",
        order_number: 99,
        customer_id: "cust-2",
        customer_name_snapshot: "Mayorista Norte",
        channel: "wholesale",
        status: "delivered",
        subtotal: 40000,
        discount_total: 0,
        shipping_total: 0,
        total: 40000,
        confirmed_at: "2026-11-30T15:00:00.000Z",
        created_at: "2026-11-30T14:00:00.000Z",
      },
    ],
    orderItems: [
      {
        order_id: "ord-3",
        product_id: "prod-top",
        sku_snapshot: "TOP-0184",
        name_snapshot: "Tops Corazón",
        quantity: 1,
        unit_price: 68000,
        unit_cost_snapshot: 28000,
        line_total: 68000,
      },
    ],
    movements: [
      // Pedido #3 payments ($80.000 total)
      { id: "m1", account_id: "acc-cash", direction: "inflow", source: "sale_payment", amount: 20000, occurred_at: "2026-12-02T20:00:00Z", source_table: "payments", source_id: "p1", reversal_of: null },
      { id: "m2", account_id: "acc-nequi", direction: "inflow", source: "sale_payment", amount: 30000, occurred_at: "2026-12-02T22:41:26Z", source_table: "payments", source_id: "p2", reversal_of: null },
      { id: "m3", account_id: "acc-bank", direction: "inflow", source: "sale_payment", amount: 30000, occurred_at: "2026-12-02T22:41:26Z", source_table: "payments", source_id: "p3", reversal_of: null },
      // Pedido #2 accidental payment + refund ($140.000 inflow + $140.000 outflow refund on Dec 3 UTC = Dec 2 Bogota)
      { id: "m4", account_id: "acc-bank", direction: "inflow", source: "sale_payment", amount: 140000, occurred_at: "2026-12-02T23:26:02Z", source_table: "payments", source_id: "p4", reversal_of: null },
      { id: "m5", account_id: "acc-bank", direction: "outflow", source: "refund", amount: 140000, occurred_at: "2026-12-03T00:24:47Z", source_table: "payments", source_id: "p4", reversal_of: "m4" },
      // Supplier payments ($1.400.000 gross outflow - $200.000 inflow reversal = $1.200.000 net)
      { id: "m6", account_id: "acc-nequi", direction: "outflow", source: "supplier_payment", amount: 200000, occurred_at: "2026-12-02T23:02:00Z", source_table: "supplier_payments", source_id: "sp1", reversal_of: null },
      { id: "m7", account_id: "acc-bank", direction: "outflow", source: "supplier_payment", amount: 600000, occurred_at: "2026-12-02T23:03:00Z", source_table: "supplier_payments", source_id: "sp2", reversal_of: null },
      { id: "m8", account_id: "acc-cash", direction: "outflow", source: "supplier_payment", amount: 400000, occurred_at: "2026-12-02T23:03:00Z", source_table: "supplier_payments", source_id: "sp3", reversal_of: null },
      { id: "m9", account_id: "acc-nequi", direction: "inflow", source: "refund", amount: 200000, occurred_at: "2026-12-02T23:07:47Z", source_table: "supplier_payments", source_id: "sp1", reversal_of: "m6" },
      { id: "m10", account_id: "acc-nequi", direction: "outflow", source: "supplier_payment", amount: 200000, occurred_at: "2026-12-02T23:08:30Z", source_table: "supplier_payments", source_id: "sp4", reversal_of: null },
    ],
    customers: [
      { id: "cust-1", full_name: "Cliente Prueba 1", channel: "retail", active: true, created_at: "2026-12-02T15:00:00Z" },
    ],
    products: [
      { id: "prod-top", sku: "TOP-0184", name: "Tops Corazón", active: true, track_inventory: true },
      { id: "prod-low", sku: "LOW-01", name: "Anillo Mini", active: true, track_inventory: true },
      { id: "prod-out", sku: "OUT-01", name: "Pulsera Agotada", active: true, track_inventory: true },
    ],
    inventoryBalances: [
      { product_id: "prod-top", on_hand: 9, reserved: 0 },
      { product_id: "prod-low", on_hand: 3, reserved: 0 },
      { product_id: "prod-out", on_hand: 0, reserved: 0 },
    ],
    suppliers: [{ id: "sup-1", name: "Proveedor Validación ATEM", active: true }],
    purchases: [
      { id: "pu-1", supplier_id: "sup-1", status: "received", total: 1200000, paid_total: 1200000, due_at: "2027-01-01T17:00:00Z" },
      { id: "pu-2", supplier_id: "sup-1", status: "cancelled", total: 350000, paid_total: 0, due_at: "2027-01-01T17:00:00Z" },
    ],
    supplierPayments: [
      { id: "sp1", supplier_id: "sup-1", amount: 200000, paid_at: "2026-12-02T23:02:00Z", status: "reversed", reversed_at: "2026-12-02T23:07:47Z" },
      { id: "sp2", supplier_id: "sup-1", amount: 600000, paid_at: "2026-12-02T23:03:00Z", status: "valid" },
      { id: "sp3", supplier_id: "sup-1", amount: 400000, paid_at: "2026-12-02T23:03:00Z", status: "valid" },
      { id: "sp4", supplier_id: "sup-1", amount: 200000, paid_at: "2026-12-02T23:08:30Z", status: "valid" },
    ],
  });

  // Confirmed sales: only Pedido #3 ($80.000 Detal), variation vs previous ($40.000) = +100%
  assert.equal(report.sales.confirmedTotal, 80000);
  assert.equal(report.sales.retailTotal, 80000);
  assert.equal(report.sales.wholesaleTotal, 0);
  assert.equal(report.sales.confirmedOrdersCount, 1);
  assert.equal(report.sales.previousConfirmedTotal, 40000);
  assert.equal(report.sales.variationPercent, 100);
  assert.equal(report.sales.channelDistribution.retailPercent, 100);
  assert.equal(report.sales.channelDistribution.wholesalePercent, 0);

  // Pending orders: Pedido #1 only ($101.000)
  assert.equal(report.pendingOrders.count, 1);
  assert.equal(report.pendingOrders.total, 101000);

  // Cashflow: customer gross $220k - customer refund $140k = $80k net
  // Supplier gross $1.4M - supplier reversal $200k = $1.2M net
  // Registered net flow = $80k - $1.2M = -$1.120.000
  assert.equal(report.cashflow.customerGrossInflow, 220000);
  assert.equal(report.cashflow.customerRefunds, 140000);
  assert.equal(report.cashflow.customerNetCollected, 80000);
  assert.equal(report.cashflow.supplierGrossOutflow, 1400000);
  assert.equal(report.cashflow.supplierReversals, 200000);
  assert.equal(report.cashflow.supplierNetPaid, 1200000);
  assert.equal(report.cashflow.registeredNetFlow, -1120000);

  // Inventory alerts
  assert.equal(report.products.lowStockCount, 1);
  assert.equal(report.products.outOfStockCount, 1);
  assert.equal(report.suppliers.currentDebt, 0);
  assert.equal(report.suppliers.netPaidInPeriod, 1200000);
});

// 3. Division by zero safety & unavailable gross margin when unit_cost_snapshot is 0
test("3. handles zero sales without division by zero and marks gross margin unavailable without historical costs", () => {
  const pRes = resolveBogotaPeriod({
    period: "last_30_days",
    now: new Date("2026-12-02T18:00:00Z"),
  });
  assert.equal(pRes.ok, true);
  if (!pRes.ok) return;

  const empty = buildIntelligenceReport({
    period: pRes.range,
    orders: [],
    orderItems: [],
    movements: [],
    accounts: [],
    customers: [],
    products: [],
    inventoryBalances: [],
    suppliers: [],
    purchases: [],
    supplierPayments: [],
  });

  assert.equal(empty.sales.confirmedTotal, 0);
  assert.equal(empty.sales.variationPercent, null);
  assert.equal(empty.sales.channelDistribution.retailPercent, 0);
  assert.equal(empty.sales.channelDistribution.wholesalePercent, 0);
  assert.equal(empty.sales.grossMargin.available, false);
  assert.equal(empty.cashflow.registeredNetFlow, 0);
});

// 4. Security, organization isolation, read-only route, and honest labeling (no "ganancia neta" / no "saldo bancario")
test("4. API enforces session org isolation & read-only, and UI avoids misleading profit/bank-balance labels", () => {
  assert.ok(ROUTE_SRC.includes('requireAdmin(["owner", "admin", "operator", "viewer"])'));
  assert.ok(ROUTE_SRC.includes('"cache-control": "no-store"'));
  assert.ok(ROUTE_SRC.includes("identity.organizationId"));
  assert.equal(ROUTE_SRC.includes('searchParams.get("organizationId")'), false);
  assert.equal(ROUTE_SRC.includes(".insert("), false);
  assert.equal(ROUTE_SRC.includes(".update("), false);
  assert.equal(ROUTE_SRC.includes(".delete("), false);

  assert.equal(/Ganancia neta/i.test(VIEW_SRC), false);
  assert.ok(VIEW_SRC.includes("no representa saldo bancario conciliado"));
  assert.ok(VIEW_SRC.includes("Flujo neto registrado"));
  assert.ok(VIEW_SRC.includes("Sin registros / módulo pendiente"));
});
