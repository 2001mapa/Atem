import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computeCustomerFinancials,
  computeOrderBalance,
  sumPaymentsByOrder,
} from "./metrics.ts";

test("separates confirmed purchases from pending_confirmation orders and excludes draft, cancelled, expired", () => {
  const orders = [
    { id: "o-pending", status: "pending_confirmation", total: 140_000, created_at: "2026-12-02T12:00:00Z" },
    { id: "o-confirmed", status: "confirmed", total: 100_000, created_at: "2026-12-01T10:00:00Z" },
    { id: "o-preparing", status: "preparing", total: 80_000, created_at: "2026-12-01T12:00:00Z" },
    { id: "o-ready", status: "ready", total: 60_000, created_at: "2026-12-01T14:00:00Z" },
    { id: "o-delivered", status: "delivered", total: 160_000, created_at: "2026-12-02T09:00:00Z" },
    { id: "o-draft", status: "draft", total: 500_000, created_at: "2026-12-02T15:00:00Z" },
    { id: "o-cancelled", status: "cancelled", total: 300_000, created_at: "2026-12-02T15:00:00Z" },
    { id: "o-expired", status: "expired", total: 200_000, created_at: "2026-12-02T15:00:00Z" },
  ];

  const payments = [
    { order_id: "o-confirmed", amount: 100_000 },
    { order_id: "o-preparing", amount: 50_000 },
    { order_id: "o-preparing", amount: 30_000 }, // Múltiples pagos sumados
    { order_id: "o-ready", amount: 60_000 },
    { order_id: "o-delivered", amount: 160_000 },
  ];

  const paidByOrder = sumPaymentsByOrder(payments);
  const res = computeCustomerFinancials(orders, paidByOrder);

  // Compras confirmadas: 4 pedidos (100k + 80k + 60k + 160k = 400k)
  assert.equal(res.confirmedOrdersCount, 4);
  assert.equal(res.confirmedSalesTotal, 400_000);
  assert.equal(res.averageTicket, 100_000);
  assert.equal(res.lastConfirmedPurchaseAt, "2026-12-02T09:00:00Z");

  // Pedidos pendientes: 1 pedido (140k)
  assert.equal(res.pendingOrdersCount, 1);
  assert.equal(res.pendingOrdersTotal, 140_000);

  // Pagado vs saldo pendiente (draft/cancelled/expired excluidos)
  assert.equal(res.totalPaid, 400_000);
  assert.equal(res.outstandingBalance, 140_000);
});

test("balance equals total minus sum of valid payments and is never negative", () => {
  const paidByOrder = sumPaymentsByOrder([
    { order_id: "o-1", amount: 50_000 },
    { order_id: "o-1", amount: 30_000 },
    { order_id: "o-2", amount: 120_000 },
  ]);

  assert.equal(computeOrderBalance(100_000, paidByOrder.get("o-1") ?? 0), 20_000);
  assert.equal(computeOrderBalance(80_000, paidByOrder.get("o-1") ?? 0), 0);
  // Sobrepago hipotético nunca produce saldo negativo
  assert.equal(computeOrderBalance(100_000, paidByOrder.get("o-2") ?? 0), 0);
});

test("empty customer history produces zero metrics cleanly", () => {
  const res = computeCustomerFinancials([], new Map(), null);
  assert.deepEqual(res, {
    confirmedOrdersCount: 0,
    confirmedSalesTotal: 0,
    pendingOrdersCount: 0,
    pendingOrdersTotal: 0,
    outstandingBalance: 0,
    totalPaid: 0,
    averageTicket: 0,
    lastConfirmedPurchaseAt: null,
  });
});

test("Clients.tsx has no demo mode fallback and exposes honest error and empty states", () => {
  const src = readFileSync("app/components/Clients.tsx", "utf8");
  assert.equal(src.includes("demoCustomers"), false);
  assert.equal(src.includes("initialDemoInvitations"), false);
  assert.equal(src.includes("DemoCustomerDetail"), false);
  assert.equal(src.includes("DemoInvitationsPanel"), false);
  assert.equal(src.includes("DemoInvitationModal"), false);
  assert.equal(src.includes('mode === "demo"'), false);
  assert.equal(src.includes("Simulado"), false);

  assert.equal(src.includes("No pudimos cargar los clientes."), true);
  assert.equal(src.includes("Reintentar"), true);
  assert.equal(src.includes("Aún no tienes clientes registrados."), true);
  assert.equal(src.includes("Pendiente de confirmación y pago"), true);
});

test("IntelligenceView.tsx contains zero mock data and connects to real /api/admin/intelligence", () => {
  const src = readFileSync("app/components/admin/IntelligenceView.tsx", "utf8");
  for (const forbidden of [
    "PERIODS",
    "30000000",
    "4850000",
    "Joyería Valentina",
    "Accesorios Luna",
    "Tops Corazón",
    "Crear promo",
    "Simulado",
  ]) {
    assert.equal(src.includes(forbidden), false, `Found forbidden mock string: ${forbidden}`);
  }
  assert.equal(src.includes("/api/admin/intelligence"), true);
  assert.equal(src.includes("Flujo neto registrado"), true);
});

test("SuppliersView.tsx contains zero mock data and connects to real suppliers APIs", () => {
  const src = readFileSync("app/components/admin/SuppliersView.tsx", "utf8");
  for (const forbidden of [
    "initialSuppliers",
    "Oro Laminado Medellín",
    "Insumos del Caribe",
    "Empaques Bonitos",
    "3350000",
    "01 dic",
    "5000000",
    "AddSupplierModal",
  ]) {
    assert.equal(src.includes(forbidden), false, `Found forbidden mock string: ${forbidden}`);
  }
  assert.equal(src.includes("Aún no tienes proveedores registrados."), true);
  assert.equal(src.includes("/api/admin/suppliers"), true);
  assert.equal(src.includes("/api/admin/purchases/"), true);
});
