export type OrderChannel = "retail" | "wholesale";

export type WhatsAppOrderItem = {
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type WhatsAppOrderPayload = {
  orderNumber: number;
  customerName: string;
  channel: OrderChannel;
  items: WhatsAppOrderItem[];
  subtotal: number;
  shipping: number;
  total: number;
};

const STRICT_WA_NUMBER_REGEX = /^\d{8,15}$/;

/**
 * Valida que el número configurado de WhatsApp de ATEM contenga únicamente
 * código de país y dígitos (8 a 15 dígitos), sin +, espacios ni guiones.
 */
export function isValidWhatsAppNumber(raw: string | undefined | null): raw is string {
  if (typeof raw !== "string") return false;
  return STRICT_WA_NUMBER_REGEX.test(raw);
}

export function formatOrderChannelLabel(channel: OrderChannel): "Detal" | "Mayorista" {
  return channel === "wholesale" ? "Mayorista" : "Detal";
}

function formatCop(value: number): string {
  const formatted = new Intl.NumberFormat("es-CO", {
    maximumFractionDigits: 0,
  }).format(Math.round(value));
  return `$${formatted}`;
}

export function buildOrderWhatsAppMessage(order: WhatsAppOrderPayload): string {
  const channelLabel = formatOrderChannelLabel(order.channel);
  const itemLines = order.items.map(
    (item) =>
      `• ${item.name}\n  ${item.quantity} × ${formatCop(item.unitPrice)} = ${formatCop(item.lineTotal)}`
  );
  const shippingText = order.shipping > 0 ? formatCop(order.shipping) : "Gratis";

  return [
    "✨ NUEVO PEDIDO ATEM",
    "",
    `Pedido #${order.orderNumber} · ${channelLabel}`,
    `Cliente: ${order.customerName}`,
    "",
    "PRODUCTOS",
    ...itemLines,
    "",
    `Subtotal: ${formatCop(order.subtotal)}`,
    `Envío: ${shippingText}`,
    "────────────────",
    `TOTAL: ${formatCop(order.total)}`,
    "",
    "⏳ Pendiente de confirmación y pago",
  ].join("\n");
}

/**
 * Construye el enlace gratuito https://wa.me/NUMERO?text=MENSAJE_CODIFICADO.
 * Retorna null si el número no está configurado o es inválido, sin lanzar error.
 */
export function buildWhatsAppOrderUrl(
  phoneNumber: string | undefined | null,
  order: WhatsAppOrderPayload
): string | null {
  if (!isValidWhatsAppNumber(phoneNumber)) {
    return null;
  }
  const message = buildOrderWhatsAppMessage(order);
  return `https://wa.me/${phoneNumber}?text=${encodeURIComponent(message)}`;
}

/**
 * Construye un enlace wa.me para contactar a un cliente desde el panel administrativo.
 * Limpia espacios/guiones/+ del teléfono almacenado y antepone 57 si es un celular colombiano de 10 dígitos.
 */
export function buildCustomerWhatsAppUrl(
  rawPhone: string | null | undefined,
  message?: string
): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, "");
  const normalized = digits.length === 10 ? `57${digits}` : digits;
  if (!STRICT_WA_NUMBER_REGEX.test(normalized)) {
    return null;
  }
  const suffix = message ? `?text=${encodeURIComponent(message)}` : "";
  return `https://wa.me/${normalized}${suffix}`;
}
