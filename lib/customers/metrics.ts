export const CONFIRMED_SALE_STATUSES = [
  "confirmed",
  "preparing",
  "ready",
  "delivered",
] as const;

export const PENDING_ORDER_STATUS = "pending_confirmation" as const;

export const EXCLUDED_ORDER_STATUSES = ["draft", "cancelled", "expired"] as const;

export const ACTIVE_CUSTOMER_ORDER_STATUSES = [
  ...CONFIRMED_SALE_STATUSES,
  PENDING_ORDER_STATUS,
] as const;

const CONFIRMED_SET = new Set<string>(CONFIRMED_SALE_STATUSES);

export type CustomerOrderInput = {
  id: string;
  customer_id?: string | null;
  status: string;
  total: number | string;
  created_at: string;
};

export type CustomerPaymentInput = {
  order_id: string;
  amount: number | string;
  status?: string | null;
  reversed_at?: string | null;
};

export type CustomerFinancialMetrics = {
  confirmedOrdersCount: number;
  confirmedSalesTotal: number;
  pendingOrdersCount: number;
  pendingOrdersTotal: number;
  outstandingBalance: number;
  totalPaid: number;
  averageTicket: number;
  lastConfirmedPurchaseAt: string | null;
};

export function isConfirmedSaleStatus(status: string): boolean {
  return CONFIRMED_SET.has(status);
}

export function isPendingOrderStatus(status: string): boolean {
  return status === PENDING_ORDER_STATUS;
}

export function isExcludedOrderStatus(status: string): boolean {
  return !isConfirmedSaleStatus(status) && !isPendingOrderStatus(status);
}

/**
 * Calcula el saldo pendiente de un pedido soportando múltiples pagos válidos.
 * Nunca devuelve un valor negativo.
 */
export function computeOrderBalance(orderTotal: number, paidAmount: number): number {
  const safeTotal = Number.isFinite(orderTotal) ? orderTotal : 0;
  const safePaid = Number.isFinite(paidAmount) ? paidAmount : 0;
  return Math.max(0, safeTotal - safePaid);
}

/**
 * Suma todos los pagos válidos (no revertidos) por order_id (soporta 0, 1 o N pagos por pedido).
 */
export function sumPaymentsByOrder(payments: readonly CustomerPaymentInput[]): Map<string, number> {
  const paidByOrder = new Map<string, number>();
  for (const payment of payments) {
    if (payment.status === "reversed" || payment.reversed_at) continue;
    const amount = Number(payment.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    paidByOrder.set(payment.order_id, (paidByOrder.get(payment.order_id) ?? 0) + amount);
  }
  return paidByOrder;
}

/**
 * Calcula métricas financieras por cliente separando:
 * - Compras confirmadas: confirmed, preparing, ready, delivered
 * - Pedidos pendientes: pending_confirmation
 * - Excluidos: draft, cancelled, expired (no cuentan en compra, venta, cartera ni recompra)
 */
export function computeCustomerFinancials(
  orders: readonly CustomerOrderInput[],
  paidByOrder: ReadonlyMap<string, number>,
  fallbackLastPurchaseAt: string | null = null
): CustomerFinancialMetrics {
  let confirmedOrdersCount = 0;
  let confirmedSalesTotal = 0;
  let pendingOrdersCount = 0;
  let pendingOrdersTotal = 0;
  let outstandingBalance = 0;
  let totalPaid = 0;
  let lastConfirmedPurchaseAt: string | null = null;

  for (const order of orders) {
    if (isExcludedOrderStatus(order.status)) continue;

    const orderTotal = Math.max(0, Number(order.total || 0));
    const paid = paidByOrder.get(order.id) ?? 0;
    const balance = computeOrderBalance(orderTotal, paid);

    totalPaid += paid;
    outstandingBalance += balance;

    if (isConfirmedSaleStatus(order.status)) {
      confirmedOrdersCount += 1;
      confirmedSalesTotal += orderTotal;
      if (
        !lastConfirmedPurchaseAt ||
        new Date(order.created_at) > new Date(lastConfirmedPurchaseAt)
      ) {
        lastConfirmedPurchaseAt = order.created_at;
      }
    } else if (isPendingOrderStatus(order.status)) {
      pendingOrdersCount += 1;
      pendingOrdersTotal += orderTotal;
    }
  }

  return {
    confirmedOrdersCount,
    confirmedSalesTotal,
    pendingOrdersCount,
    pendingOrdersTotal,
    outstandingBalance,
    totalPaid,
    averageTicket:
      confirmedOrdersCount > 0 ? Math.round(confirmedSalesTotal / confirmedOrdersCount) : 0,
    lastConfirmedPurchaseAt: lastConfirmedPurchaseAt ?? fallbackLastPurchaseAt,
  };
}
