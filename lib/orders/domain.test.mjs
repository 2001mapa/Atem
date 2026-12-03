import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCancelOrderTransition,
  applyFullPaymentTransition,
  canAccessOrganizationOrder,
  canManageOrders,
  computeAdminOrdersSummary,
  filterAdminOrders,
} from "./domain.ts";

const ORG_A = "00000000-0000-4000-8000-000000000001";
const ORG_B = "00000000-0000-4000-8000-000000000002";

const SAMPLE_ORDERS = [
  {
    id: "ord-1",
    organizationId: ORG_A,
    orderNumber: 101,
    channel: "retail",
    status: "pending_confirmation",
    paymentStatus: "unpaid",
    customerId: "cust-1",
    customerName: "Ana Detal",
    customerPhone: "3001112233",
    subtotal: 89000,
    discount: 0,
    shipping: 12000,
    total: 101000,
    paidAmount: 0,
    createdAt: "2026-12-01T15:00:00.000Z",
    reviewedAt: null,
    confirmedAt: null,
    cancelledAt: null,
    reservationExpiresAt: "2026-12-02T15:00:00.000Z",
  },
  {
    id: "ord-2",
    organizationId: ORG_A,
    orderNumber: 102,
    channel: "wholesale",
    status: "confirmed",
    paymentStatus: "paid",
    customerId: "cust-2",
    customerName: "Comercializadora Oro",
    customerPhone: "3109998877",
    subtotal: 700000,
    discount: 0,
    shipping: 0,
    total: 700000,
    paidAmount: 700000,
    createdAt: "2026-12-02T10:00:00.000Z",
    reviewedAt: "2026-12-02T10:15:00.000Z",
    confirmedAt: "2026-12-02T10:30:00.000Z",
    cancelledAt: null,
    reservationExpiresAt: null,
  },
];

test("retail and wholesale orders preserve their channels and summary separates subtotals", () => {
  const summary = computeAdminOrdersSummary(SAMPLE_ORDERS);
  assert.equal(summary.retailOrders.count, 1);
  assert.equal(summary.retailOrders.total, 101000);
  assert.equal(summary.wholesaleOrders.count, 1);
  assert.equal(summary.wholesaleOrders.total, 700000);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.pendingRetailCount, 1);
  assert.equal(summary.pendingWholesaleCount, 0);
  assert.equal(summary.reservedValue, 101000);
  assert.equal(summary.reservedRetailValue, 101000);
  assert.equal(summary.reservedWholesaleValue, 0);
  assert.equal(summary.paidInPeriod.count, 1);
  assert.equal(summary.paidWholesaleInPeriod.total, 700000);
  assert.equal(summary.paidRetailInPeriod.total, 0);
});

test("filterAdminOrders filters strictly by channel, status, and search", () => {
  const retailOnly = filterAdminOrders(SAMPLE_ORDERS, { channel: "retail" });
  assert.equal(retailOnly.length, 1);
  assert.equal(retailOnly[0].channel, "retail");

  const wholesaleOnly = filterAdminOrders(SAMPLE_ORDERS, { channel: "wholesale" });
  assert.equal(wholesaleOnly.length, 1);
  assert.equal(wholesaleOnly[0].channel, "wholesale");

  const byNumber = filterAdminOrders(SAMPLE_ORDERS, { search: "#102" });
  assert.equal(byNumber.length, 1);
  assert.equal(byNumber[0].id, "ord-2");
});

test("full payment converts reserved inventory into sale (decrements both onHand and reserved)", () => {
  const result = applyFullPaymentTransition({
    status: "pending_confirmation",
    paid: false,
    onHand: 10,
    reserved: 3,
    orderQuantity: 3,
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.next.status, "confirmed");
    assert.equal(result.next.paid, true);
    assert.equal(result.next.onHand, 7);
    assert.equal(result.next.reserved, 0);
  }
});

test("order cannot be paid twice", () => {
  const first = applyFullPaymentTransition({
    status: "pending_confirmation",
    paid: false,
    onHand: 10,
    reserved: 2,
    orderQuantity: 2,
  });
  assert.equal(first.ok, true);
  if (first.ok) {
    const second = applyFullPaymentTransition(first.next);
    assert.deepEqual(second, { ok: false, code: "ORDER_ALREADY_PAID" });
  }
});

test("cancellation releases reserved stock without touching onHand", () => {
  const result = applyCancelOrderTransition({
    status: "pending_confirmation",
    paid: false,
    onHand: 10,
    reserved: 4,
    orderQuantity: 4,
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.next.status, "cancelled");
    assert.equal(result.next.onHand, 10);
    assert.equal(result.next.reserved, 0);
  }
});

test("viewer cannot mutate orders while operator, admin, and owner can", () => {
  assert.equal(canManageOrders("viewer"), false);
  assert.equal(canManageOrders("operator"), true);
  assert.equal(canManageOrders("admin"), true);
  assert.equal(canManageOrders("owner"), true);
});

test("orders from another organization are not accessible", () => {
  assert.equal(canAccessOrganizationOrder(ORG_A, ORG_A), true);
  assert.equal(canAccessOrganizationOrder(ORG_A, ORG_B), false);
});

test("computeAdminOrdersSummary excludes draft, cancelled, and expired from all commercial KPIs and includes all paid statuses", () => {
  const base = SAMPLE_ORDERS[0];
  const allStatuses = [
    { ...base, id: "s-draft", status: "draft", paymentStatus: "unpaid", channel: "retail", total: 999_000 },
    { ...base, id: "s-cancelled", status: "cancelled", paymentStatus: "unpaid", channel: "retail", total: 888_000 },
    { ...base, id: "s-expired", status: "expired", paymentStatus: "unpaid", channel: "wholesale", total: 777_000 },
    { ...base, id: "s-pending", status: "pending_confirmation", paymentStatus: "unpaid", channel: "retail", total: 100_000 },
    { ...base, id: "s-confirmed", status: "confirmed", paymentStatus: "paid", channel: "retail", total: 200_000 },
    { ...base, id: "s-preparing", status: "preparing", paymentStatus: "paid", channel: "wholesale", total: 300_000 },
    { ...base, id: "s-ready", status: "ready", paymentStatus: "paid", channel: "wholesale", total: 400_000 },
    { ...base, id: "s-delivered", status: "delivered", paymentStatus: "paid", channel: "retail", total: 500_000 },
  ];

  const summary = computeAdminOrdersSummary(allStatuses);

  // Solo pending_confirmation cuenta como pendiente y valor reservado
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.pendingRetailCount, 1);
  assert.equal(summary.pendingWholesaleCount, 0);
  assert.equal(summary.reservedValue, 100_000);

  // Retail activos: pending(100k) + confirmed(200k) + delivered(500k) = 3 pedidos, 800k (sin draft ni cancelled)
  assert.deepEqual(summary.retailOrders, { count: 3, total: 800_000 });

  // Wholesale activos: preparing(300k) + ready(400k) = 2 pedidos, 700k (sin expired)
  assert.deepEqual(summary.wholesaleOrders, { count: 2, total: 700_000 });

  // Pagados: confirmed + preparing + ready + delivered = 4 pedidos, 1.400.000
  assert.deepEqual(summary.paidInPeriod, { count: 4, total: 1_400_000 });
  assert.deepEqual(summary.paidRetailInPeriod, { count: 2, total: 700_000 });
  assert.deepEqual(summary.paidWholesaleInPeriod, { count: 2, total: 700_000 });
});
