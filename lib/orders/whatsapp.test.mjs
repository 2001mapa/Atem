import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCustomerWhatsAppUrl,
  buildOrderWhatsAppMessage,
  buildWhatsAppOrderUrl,
  isValidWhatsAppNumber,
} from "./whatsapp.ts";

const RETAIL_ORDER = {
  orderNumber: 3,
  customerName: "Cliente Prueba 1",
  channel: "retail",
  items: [{ name: "Tops Corazón", quantity: 1, unitPrice: 68000, lineTotal: 68000 }],
  subtotal: 68000,
  shipping: 12000,
  total: 80000,
};

const WHOLESALE_ORDER = {
  orderNumber: 12,
  customerName: "Joyería El Sol",
  channel: "wholesale",
  items: [
    { name: "Balín Liso 4 mm", quantity: 200, unitPrice: 700, lineTotal: 140000 },
    { name: "Aretes Aura", quantity: 2, unitPrice: 69000, lineTotal: 138000 },
  ],
  subtotal: 278000,
  shipping: 0,
  total: 278000,
};

test("isValidWhatsAppNumber accepts digits only with country code and rejects +, spaces, dashes", () => {
  assert.equal(isValidWhatsAppNumber("573001234567"), true);
  assert.equal(isValidWhatsAppNumber("+573001234567"), false);
  assert.equal(isValidWhatsAppNumber("57 300 123 4567"), false);
  assert.equal(isValidWhatsAppNumber("57-300-1234567"), false);
  assert.equal(isValidWhatsAppNumber("abc1234567"), false);
  assert.equal(isValidWhatsAppNumber("12345"), false);
  assert.equal(isValidWhatsAppNumber(undefined), false);
  assert.equal(isValidWhatsAppNumber(""), false);
});

test("builds exact professional retail WhatsApp message with unitPrice, lineTotal, subtotal, and shipping", () => {
  const expected = [
    "✨ NUEVO PEDIDO ATEM",
    "",
    "Pedido #3 · Detal",
    "Cliente: Cliente Prueba 1",
    "",
    "PRODUCTOS",
    "• Tops Corazón",
    "  1 × $68.000 = $68.000",
    "",
    "Subtotal: $68.000",
    "Envío: $12.000",
    "────────────────",
    "TOTAL: $80.000",
    "",
    "⏳ Pendiente de confirmación y pago",
  ].join("\n");

  const actual = buildOrderWhatsAppMessage(RETAIL_ORDER);
  assert.equal(actual, expected);

  const url = buildWhatsAppOrderUrl("573001234567", RETAIL_ORDER);
  assert.equal(url, `https://wa.me/573001234567?text=${encodeURIComponent(expected)}`);
});

test("builds exact professional wholesale WhatsApp message with Mayorista and free shipping", () => {
  const expected = [
    "✨ NUEVO PEDIDO ATEM",
    "",
    "Pedido #12 · Mayorista",
    "Cliente: Joyería El Sol",
    "",
    "PRODUCTOS",
    "• Balín Liso 4 mm",
    "  200 × $700 = $140.000",
    "• Aretes Aura",
    "  2 × $69.000 = $138.000",
    "",
    "Subtotal: $278.000",
    "Envío: Gratis",
    "────────────────",
    "TOTAL: $278.000",
    "",
    "⏳ Pendiente de confirmación y pago",
  ].join("\n");

  assert.equal(buildOrderWhatsAppMessage(WHOLESALE_ORDER), expected);
});

test("missing or invalid WhatsApp number returns null without throwing", () => {
  assert.equal(buildWhatsAppOrderUrl(undefined, RETAIL_ORDER), null);
  assert.equal(buildWhatsAppOrderUrl("", RETAIL_ORDER), null);
  assert.equal(buildWhatsAppOrderUrl("+57 300 123 4567", RETAIL_ORDER), null);
});

test("buildCustomerWhatsAppUrl normalizes 10-digit Colombian mobile numbers safely", () => {
  const url = buildCustomerWhatsAppUrl("300 123-4567", "Hola");
  assert.equal(url, "https://wa.me/573001234567?text=Hola");
  assert.equal(buildCustomerWhatsAppUrl(null), null);
});
