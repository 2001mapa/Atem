export type OrderChannel = "retail" | "wholesale";

export type OrderStatus =
  | "draft"
  | "pending_confirmation"
  | "confirmed"
  | "preparing"
  | "ready"
  | "delivered"
  | "cancelled"
  | "expired";

export type OrderPaymentStatus = "unpaid" | "partially_paid" | "paid";

export type OrderActorRole = "owner" | "admin" | "operator" | "viewer";

export type AdminOrderListItem = {
  id: string;
  organizationId: string;
  orderNumber: number;
  channel: OrderChannel;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  paidAmount: number;
  paidTotal?: number;
  remainingBalance?: number;
  createdAt: string;
  reviewedAt: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  reservationExpiresAt: string | null;
};

export type OrderChannelBreakdown = {
  count: number;
  total: number;
};

export type AdminOrdersSummary = {
  pendingCount: number;
  pendingRetailCount: number;
  pendingWholesaleCount: number;
  reservedValue: number;
  reservedRetailValue: number;
  reservedWholesaleValue: number;
  retailOrders: OrderChannelBreakdown;
  wholesaleOrders: OrderChannelBreakdown;
  paidInPeriod: OrderChannelBreakdown;
  paidRetailInPeriod: OrderChannelBreakdown;
  paidWholesaleInPeriod: OrderChannelBreakdown;
};

export type OrderFilterInput = {
  channel?: "all" | OrderChannel;
  status?: "all" | OrderStatus;
  from?: string | null;
  to?: string | null;
  search?: string | null;
};

const PAID_STATUSES = new Set<OrderStatus>(["confirmed", "preparing", "ready", "delivered"]);
const EXCLUDED_COMMERCIAL_STATUSES = new Set<OrderStatus>(["draft", "cancelled", "expired"]);

export function canManageOrders(role: OrderActorRole): boolean {
  return role === "owner" || role === "admin" || role === "operator";
}

export function canAccessOrganizationOrder(
  actorOrganizationId: string,
  orderOrganizationId: string
): boolean {
  return Boolean(actorOrganizationId) && actorOrganizationId === orderOrganizationId;
}

export function filterAdminOrders(
  orders: AdminOrderListItem[],
  filters: OrderFilterInput
): AdminOrderListItem[] {
  const channel = filters.channel && filters.channel !== "all" ? filters.channel : null;
  const status = filters.status && filters.status !== "all" ? filters.status : null;
  const search = filters.search?.trim().toLowerCase() ?? "";
  const fromMs = filters.from ? Date.parse(`${filters.from}T00:00:00.000Z`) : Number.NaN;
  const toMs = filters.to ? Date.parse(`${filters.to}T23:59:59.999Z`) : Number.NaN;

  return orders.filter((order) => {
    if (channel && order.channel !== channel) return false;
    if (status && order.status !== status) return false;

    const createdMs = Date.parse(order.createdAt);
    if (!Number.isNaN(fromMs) && !Number.isNaN(createdMs) && createdMs < fromMs) return false;
    if (!Number.isNaN(toMs) && !Number.isNaN(createdMs) && createdMs > toMs) return false;

    if (search) {
      const normalizedSearch = search.replace(/^#/, "");
      const haystack =
        `${order.orderNumber} ${order.customerName} ${order.customerPhone ?? ""}`.toLowerCase();
      if (!haystack.includes(normalizedSearch) && !haystack.includes(search)) {
        return false;
      }
    }

    return true;
  });
}

export function computeAdminOrdersSummary(orders: AdminOrderListItem[]): AdminOrdersSummary {
  const summary: AdminOrdersSummary = {
    pendingCount: 0,
    pendingRetailCount: 0,
    pendingWholesaleCount: 0,
    reservedValue: 0,
    reservedRetailValue: 0,
    reservedWholesaleValue: 0,
    retailOrders: { count: 0, total: 0 },
    wholesaleOrders: { count: 0, total: 0 },
    paidInPeriod: { count: 0, total: 0 },
    paidRetailInPeriod: { count: 0, total: 0 },
    paidWholesaleInPeriod: { count: 0, total: 0 },
  };

  for (const order of orders) {
    if (EXCLUDED_COMMERCIAL_STATUSES.has(order.status)) {
      continue;
    }

    if (order.channel === "retail") {
      summary.retailOrders.count += 1;
      summary.retailOrders.total += order.total;
    } else {
      summary.wholesaleOrders.count += 1;
      summary.wholesaleOrders.total += order.total;
    }

    if (order.status === "pending_confirmation") {
      summary.pendingCount += 1;
      summary.reservedValue += order.total;
      if (order.channel === "retail") {
        summary.pendingRetailCount += 1;
        summary.reservedRetailValue += order.total;
      } else {
        summary.pendingWholesaleCount += 1;
        summary.reservedWholesaleValue += order.total;
      }
    }

    if (PAID_STATUSES.has(order.status)) {
      summary.paidInPeriod.count += 1;
      summary.paidInPeriod.total += order.total;
      if (order.channel === "retail") {
        summary.paidRetailInPeriod.count += 1;
        summary.paidRetailInPeriod.total += order.total;
      } else {
        summary.paidWholesaleInPeriod.count += 1;
        summary.paidWholesaleInPeriod.total += order.total;
      }
    }
  }

  return summary;
}

/**
 * Modelo de transición de inventario para verificación unitaria de reglas de negocio:
 * - Pago completo: descuenta on_hand y reserved exactamente, impide doble pago y negativos.
 * - Cancelación: libera reserved sin tocar on_hand, solo en pending_confirmation sin pago.
 */
export type SimulatedOrderInventoryState = {
  status: OrderStatus;
  paid: boolean;
  onHand: number;
  reserved: number;
  orderQuantity: number;
};

export function applyFullPaymentTransition(
  state: SimulatedOrderInventoryState
): { ok: true; next: SimulatedOrderInventoryState } | { ok: false; code: string } {
  if (state.paid || state.status === "confirmed") {
    return { ok: false, code: "ORDER_ALREADY_PAID" };
  }
  if (state.status !== "pending_confirmation") {
    return { ok: false, code: "ORDER_NOT_PAYABLE" };
  }
  if (state.onHand < state.orderQuantity || state.reserved < state.orderQuantity) {
    return { ok: false, code: "INSUFFICIENT_STOCK" };
  }
  return {
    ok: true,
    next: {
      ...state,
      status: "confirmed",
      paid: true,
      onHand: state.onHand - state.orderQuantity,
      reserved: state.reserved - state.orderQuantity,
    },
  };
}

export function applyCancelOrderTransition(
  state: SimulatedOrderInventoryState
): { ok: true; next: SimulatedOrderInventoryState } | { ok: false; code: string } {
  if (state.paid) {
    return { ok: false, code: "ORDER_ALREADY_PAID" };
  }
  if (state.status !== "pending_confirmation") {
    return { ok: false, code: "ORDER_NOT_CANCELLABLE" };
  }
  if (state.reserved < state.orderQuantity) {
    return { ok: false, code: "INVENTORY_RESERVATION_MISMATCH" };
  }
  return {
    ok: true,
    next: {
      ...state,
      status: "cancelled",
      onHand: state.onHand,
      reserved: state.reserved - state.orderQuantity,
    },
  };
}
