export type PortalOrderChannel = "retail" | "wholesale";

export type PortalOrderStatus =
  | "pending_confirmation"
  | "confirmed"
  | "preparing"
  | "ready"
  | "delivered"
  | "cancelled"
  | "expired";

export type PortalOrderScope = {
  organizationId: string;
  customerId: string;
  channel: PortalOrderChannel;
};

export type PortalOrderCandidate = {
  id: string;
  organizationId: string;
  customerId: string | null;
  channel: PortalOrderChannel;
  status: string;
};

const CUSTOMER_STATUS_LABELS: Record<PortalOrderStatus, string> = {
  pending_confirmation: "Pendiente de confirmación y pago",
  confirmed: "Pago confirmado",
  preparing: "En preparación",
  ready: "Listo",
  delivered: "Entregado",
  cancelled: "Cancelado",
  expired: "Reserva vencida",
};

export function formatCustomerOrderStatus(status: string): string {
  return CUSTOMER_STATUS_LABELS[status as PortalOrderStatus] ?? "En seguimiento";
}

export function canCustomerAccessOrder(
  order: PortalOrderCandidate,
  session: PortalOrderScope
): boolean {
  if (!order.customerId) return false;
  if (order.status === "draft") return false;
  return (
    order.organizationId === session.organizationId &&
    order.customerId === session.customerId &&
    order.channel === session.channel
  );
}

export function filterCustomerPortalOrders<T extends PortalOrderCandidate>(
  orders: T[],
  session: PortalOrderScope
): T[] {
  return orders.filter((order) => canCustomerAccessOrder(order, session));
}
