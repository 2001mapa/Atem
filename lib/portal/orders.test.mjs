import test from "node:test";
import assert from "node:assert/strict";
import {
  canCustomerAccessOrder,
  filterCustomerPortalOrders,
  formatCustomerOrderStatus,
} from "./orders.ts";

const ORG_A = "00000000-0000-4000-8000-000000000001";
const ORG_B = "00000000-0000-4000-8000-000000000002";

const RETAIL_SESSION = {
  organizationId: ORG_A,
  customerId: "cust-1",
  channel: "retail",
};

const ORDERS = [
  { id: "o-own-retail", organizationId: ORG_A, customerId: "cust-1", channel: "retail", status: "pending_confirmation" },
  { id: "o-own-draft", organizationId: ORG_A, customerId: "cust-1", channel: "retail", status: "draft" },
  { id: "o-own-wholesale", organizationId: ORG_A, customerId: "cust-1", channel: "wholesale", status: "confirmed" },
  { id: "o-other-customer", organizationId: ORG_A, customerId: "cust-2", channel: "retail", status: "confirmed" },
  { id: "o-other-org", organizationId: ORG_B, customerId: "cust-1", channel: "retail", status: "confirmed" },
];

test("isolates orders by customerId, organizationId, and channel while excluding draft", () => {
  const visible = filterCustomerPortalOrders(ORDERS, RETAIL_SESSION);
  assert.deepEqual(
    visible.map((o) => o.id),
    ["o-own-retail"]
  );
});

test("customer cannot access another customer's order, another organization's order, another channel, or draft", () => {
  assert.equal(canCustomerAccessOrder(ORDERS[0], RETAIL_SESSION), true);
  assert.equal(canCustomerAccessOrder(ORDERS[1], RETAIL_SESSION), false);
  assert.equal(canCustomerAccessOrder(ORDERS[2], RETAIL_SESSION), false);
  assert.equal(canCustomerAccessOrder(ORDERS[3], RETAIL_SESSION), false);
  assert.equal(canCustomerAccessOrder(ORDERS[4], RETAIL_SESSION), false);
});

test("maps technical statuses to friendly customer labels", () => {
  assert.equal(formatCustomerOrderStatus("pending_confirmation"), "Pendiente de confirmación y pago");
  assert.equal(formatCustomerOrderStatus("confirmed"), "Pago confirmado");
  assert.equal(formatCustomerOrderStatus("preparing"), "En preparación");
  assert.equal(formatCustomerOrderStatus("ready"), "Listo");
  assert.equal(formatCustomerOrderStatus("delivered"), "Entregado");
  assert.equal(formatCustomerOrderStatus("cancelled"), "Cancelado");
  assert.equal(formatCustomerOrderStatus("expired"), "Reserva vencida");
});
