export type OperationalOrderStatus =
  | "draft"
  | "pending_confirmation"
  | "confirmed"
  | "preparing"
  | "ready"
  | "delivered"
  | "cancelled"
  | "expired";

export type ReceiptOrderChannel = "retail" | "wholesale";
export type ReceiptPaymentStatus = "unpaid" | "partially_paid" | "paid";

export type NextOperationalStatus = "preparing" | "ready" | "delivered";

export interface OperationalTransitionAction {
  nextStatus: NextOperationalStatus;
  label: string;
  confirmTitle: string;
  confirmBody: string;
}

export interface OrderProgressStep {
  key: "received" | "paid" | "preparing" | "ready" | "delivered";
  label: string;
  state: "completed" | "current" | "upcoming";
}

export interface ReceiptLineItem {
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface ReceiptPaymentMethod {
  accountName: string;
  amount: number;
  reference: string | null;
}

export interface OrderReceiptData {
  orderNumber: number;
  verificationCode: string;
  issuedAt: string;
  customerName: string;
  channelLabel: "Detal" | "Mayorista";
  items: ReceiptLineItem[];
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  paidTotal: number;
  remainingBalance: number;
  paymentMethods: ReceiptPaymentMethod[];
  status: OperationalOrderStatus;
  statusLabel: string;
  closingNote: string;
  footerNote: string;
}

const ALLOWED_NEXT_STATUS: Partial<Record<OperationalOrderStatus, NextOperationalStatus>> = {
  confirmed: "preparing",
  preparing: "ready",
  ready: "delivered",
};

const STRICT_WA_DIGITS = /^\d{8,15}$/;

export function formatCopAmount(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  const formatted = new Intl.NumberFormat("es-CO", {
    maximumFractionDigits: 0,
  }).format(safe);
  return `$${formatted}`;
}

/**
 * Etiquetas operativas consistentes con la regla de terminología ATEM:
 * - Nunca usa "Cancelado" para indicar pago.
 * - "Pagado" = saldo 0; "Cancelado" = pedido anulado.
 */
export function getOperationalStatusLabel(
  status: OperationalOrderStatus,
  paymentStatus?: ReceiptPaymentStatus
): string {
  switch (status) {
    case "pending_confirmation":
      return paymentStatus === "partially_paid" ? "Abono parcial" : "Pago pendiente";
    case "confirmed":
      return "Pagado";
    case "preparing":
      return "En preparación";
    case "ready":
      return "Listo para entregar/enviar";
    case "delivered":
      return "Entregado";
    case "cancelled":
      return "Cancelado";
    case "expired":
      return "Vencido";
    default:
      return "Borrador";
  }
}

export function getShortOperationalStatusLabel(status: OperationalOrderStatus): string {
  switch (status) {
    case "pending_confirmation":
      return "Pago pendiente";
    case "confirmed":
      return "Pagado";
    case "preparing":
      return "En preparación";
    case "ready":
      return "Listo";
    case "delivered":
      return "Entregado";
    case "cancelled":
      return "Cancelado";
    case "expired":
      return "Vencido";
    default:
      return "Borrador";
  }
}

export function getFinancialStatusLabel(paymentStatus: ReceiptPaymentStatus): string {
  switch (paymentStatus) {
    case "paid":
      return "Pagado";
    case "partially_paid":
      return "Abono parcial";
    default:
      return "Pago pendiente";
  }
}

export function validateOperationalStatusTransition(input: {
  currentStatus: OperationalOrderStatus;
  nextStatus: string;
  orderTotal: number;
  paidTotal: number;
  validPaymentsCount: number;
}):
  | { ok: true; nextStatus: NextOperationalStatus; inventoryDelta: 0 }
  | { ok: false; code: string; httpStatus: number } {
  const { currentStatus, nextStatus, orderTotal, paidTotal, validPaymentsCount } = input;

  if (nextStatus !== "preparing" && nextStatus !== "ready" && nextStatus !== "delivered") {
    return { ok: false, code: "INVALID_TARGET_STATUS", httpStatus: 400 };
  }

  if (currentStatus === "cancelled" || currentStatus === "expired" || currentStatus === "draft") {
    return { ok: false, code: "ORDER_STATUS_LOCKED", httpStatus: 409 };
  }

  if (currentStatus === "delivered") {
    return { ok: false, code: "ORDER_ALREADY_DELIVERED", httpStatus: 409 };
  }

  const remainingBalance = Math.max(0, Math.round((orderTotal - paidTotal) * 100) / 100);
  if (currentStatus === "pending_confirmation" || remainingBalance > 0 || validPaymentsCount <= 0) {
    return { ok: false, code: "ORDER_PAYMENT_INCOMPLETE", httpStatus: 409 };
  }

  const expectedNext = ALLOWED_NEXT_STATUS[currentStatus];
  if (!expectedNext || expectedNext !== nextStatus) {
    return { ok: false, code: "INVALID_STATUS_TRANSITION", httpStatus: 409 };
  }

  return { ok: true, nextStatus, inventoryDelta: 0 };
}

export function getNextOperationalAction(
  status: OperationalOrderStatus,
  remainingBalance: number,
  validPaymentsCount: number
): OperationalTransitionAction | null {
  if (remainingBalance > 0 || validPaymentsCount <= 0) return null;

  switch (status) {
    case "confirmed":
      return {
        nextStatus: "preparing",
        label: "Iniciar preparación",
        confirmTitle: "Iniciar preparación",
        confirmBody:
          "El pedido pasará a En preparación. El inventario ya fue descontado al completar el pago.",
      };
    case "preparing":
      return {
        nextStatus: "ready",
        label: "Marcar como listo",
        confirmTitle: "Marcar como listo",
        confirmBody:
          "El pedido quedará Listo para entregar/enviar y podrás avisar al cliente por WhatsApp.",
      };
    case "ready":
      return {
        nextStatus: "delivered",
        label: "Marcar como entregado",
        confirmTitle: "Confirmar entrega",
        confirmBody: "El pedido pasará a estado final Entregado y no podrá volver a estados previos.",
      };
    default:
      return null;
  }
}

export function getOrderProgressSteps(status: OperationalOrderStatus): OrderProgressStep[] {
  const ordered: Array<{ key: OrderProgressStep["key"]; label: string }> = [
    { key: "received", label: "Pedido recibido" },
    { key: "paid", label: "Pago confirmado" },
    { key: "preparing", label: "En preparación" },
    { key: "ready", label: "Listo" },
    { key: "delivered", label: "Entregado" },
  ];

  const rankByStatus: Record<OperationalOrderStatus, number> = {
    draft: 0,
    pending_confirmation: 0,
    confirmed: 1,
    preparing: 2,
    ready: 3,
    delivered: 4,
    cancelled: -1,
    expired: -1,
  };

  const activeRank = rankByStatus[status] ?? 0;

  return ordered.map((step, index) => {
    if (activeRank < 0) {
      return { ...step, state: index === 0 ? "completed" : "upcoming" };
    }
    if (index < activeRank) return { ...step, state: "completed" };
    if (index === activeRank) {
      return { ...step, state: status === "delivered" ? "completed" : "current" };
    }
    return { ...step, state: "upcoming" };
  });
}

export function canGenerateOrderReceipt(input: {
  status: OperationalOrderStatus;
  remainingBalance: number;
  validPaymentsCount: number;
}): boolean {
  if (input.remainingBalance !== 0) return false;
  if (input.validPaymentsCount <= 0) return false;
  return (
    input.status === "confirmed" ||
    input.status === "preparing" ||
    input.status === "ready" ||
    input.status === "delivered"
  );
}

export function buildReceiptFileName(orderNumber: number): string {
  const safeNum = Number.isFinite(orderNumber) && orderNumber > 0 ? Math.floor(orderNumber) : 0;
  return `ATEM-Pedido-${safeNum}-Comprobante.png`;
}

export function buildReceiptVerificationCode(orderNumber: number, orderId: string): string {
  const safeNum = Number.isFinite(orderNumber) && orderNumber > 0 ? Math.floor(orderNumber) : 0;
  const cleanHex = orderId.replace(/[^a-fA-F0-9]/g, "").slice(0, 6).toUpperCase() || "000000";
  return `ATEM-${safeNum}-${cleanHex}`;
}

export function getReceiptClosingNote(status: OperationalOrderStatus): string {
  if (status === "delivered") return "Pedido entregado.";
  if (status === "ready") return "Tu pedido está listo.";
  return "Pago recibido correctamente.";
}

export function formatReceiptPaymentMethod(method: ReceiptPaymentMethod): string {
  const base = `${method.accountName}: ${formatCopAmount(method.amount)}`;
  return method.reference ? `${base} (Ref. ${method.reference})` : base;
}

export function buildOrderReceiptData(input: {
  order: {
    id: string;
    orderNumber: number;
    channel: ReceiptOrderChannel;
    status: OperationalOrderStatus;
    customerName: string;
    subtotal: number;
    discount: number;
    shipping: number;
    total: number;
    paidTotal: number;
    remainingBalance: number;
    confirmedAt: string | null;
    createdAt: string;
  };
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  payments: Array<{
    accountName: string;
    amount: number;
    reference: string | null;
    reversed: boolean;
  }>;
}): OrderReceiptData | null {
  const validPayments = input.payments
    .filter((p) => !p.reversed && Number.isFinite(p.amount) && p.amount > 0)
    .map((p) => ({
      accountName: p.accountName.trim() || "Pago",
      amount: Math.round(p.amount * 100) / 100,
      reference: p.reference?.trim() || null,
    }));

  if (
    !canGenerateOrderReceipt({
      status: input.order.status,
      remainingBalance: input.order.remainingBalance,
      validPaymentsCount: validPayments.length,
    })
  ) {
    return null;
  }

  return {
    orderNumber: input.order.orderNumber,
    verificationCode: buildReceiptVerificationCode(input.order.orderNumber, input.order.id),
    issuedAt: input.order.confirmedAt || input.order.createdAt,
    customerName: input.order.customerName.trim() || "Cliente",
    channelLabel: input.order.channel === "wholesale" ? "Mayorista" : "Detal",
    items: input.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    subtotal: input.order.subtotal,
    discount: Math.max(0, input.order.discount),
    shipping: Math.max(0, input.order.shipping),
    total: input.order.total,
    paidTotal: input.order.paidTotal,
    remainingBalance: 0,
    paymentMethods: validPayments,
    status: input.order.status,
    statusLabel: getShortOperationalStatusLabel(input.order.status),
    closingNote: getReceiptClosingNote(input.order.status),
    footerNote: `Este comprobante corresponde al Pedido #${input.order.orderNumber} registrado en ATEM.`,
  };
}

export function buildCustomerStatusWhatsAppMessage(input: {
  customerName: string;
  orderNumber: number;
  total: number;
  status: OperationalOrderStatus;
}): string {
  const name = input.customerName.trim() || "Cliente";
  const header = `Hola, ${name}. Confirmamos el pago de tu Pedido #${input.orderNumber} por ${formatCopAmount(input.total)}.`;

  let statusLine = "Tu pago fue recibido y comenzaremos a preparar tu pedido.";
  if (input.status === "preparing") {
    statusLine = "Tu pedido se encuentra en preparación.";
  } else if (input.status === "ready") {
    statusLine = "Tu pedido ya está listo para entrega o envío.";
  } else if (input.status === "delivered") {
    statusLine = "Tu pedido fue entregado. Gracias por comprar en ATEM.";
  }

  return `${header}\n\n${statusLine}\n\nATEM Oro Laminado`;
}

export function buildPaymentReminderWhatsAppMessage(input: {
  customerName: string;
  orderNumber: number;
  total: number;
  remainingBalance: number;
  paymentStatus: ReceiptPaymentStatus;
}): string {
  const name = input.customerName.trim() || "Cliente";
  const stateLabel =
    input.paymentStatus === "partially_paid" ? "Abono parcial" : "Pago pendiente";
  const amountLine =
    input.paymentStatus === "partially_paid"
      ? `Saldo pendiente: ${formatCopAmount(input.remainingBalance)} (Total: ${formatCopAmount(input.total)}).`
      : `Total pendiente: ${formatCopAmount(input.total)}.`;

  return [
    `Hola, ${name}. Te recordamos el pago de tu Pedido #${input.orderNumber} (${stateLabel}).`,
    amountLine,
    "ATEM Oro Laminado",
  ].join("\n\n");
}

export function normalizeCustomerPhoneForWhatsApp(rawPhone: string | null | undefined): string | null {
  if (!rawPhone || typeof rawPhone !== "string") return null;
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return null;
  const normalized = digits.length === 10 ? `57${digits}` : digits;
  if (!STRICT_WA_DIGITS.test(normalized)) return null;
  return normalized;
}

export function buildValidatedWhatsAppUrl(
  rawPhone: string | null | undefined,
  message: string
): string | null {
  const phone = normalizeCustomerPhoneForWhatsApp(rawPhone);
  if (!phone) return null;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}
