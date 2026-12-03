export type AlertSeverity = "critical" | "warning" | "info";
export type AlertCategory = "orders" | "inventory" | "suppliers";

export interface AdminAlertItem {
  id: string;
  category: AlertCategory;
  type: string;
  severity: AlertSeverity;
  title: string;
  description: string;
  date: string;
  href: string;
  entity: "order" | "product" | "supplier" | "purchase";
  entityId: string;
  channel: "Detal" | "Mayorista" | null;
}

export interface AlertsSummaryCounts {
  total: number;
  critical: number;
  warning: number;
  info: number;
  actionable: number; // critical + warning
}

export interface AlertOrderRow {
  id: string;
  order_number: number | string;
  customer_name_snapshot: string;
  channel: "retail" | "wholesale";
  status: string;
  total: number | string;
  created_at: string;
  confirmed_at?: string | null;
  updated_at?: string | null;
}

export interface AlertOrderPaymentRow {
  order_id: string;
  amount: number | string;
  status?: string | null;
  reversed_at?: string | null;
}

export interface AlertReservationRow {
  id: string;
  order_id: string;
  status: string;
  expires_at: string;
}

export interface AlertProductRow {
  id: string;
  sku: string;
  name: string;
  active: boolean;
  track_inventory: boolean;
  image_url?: string | null;
  low_stock_threshold?: number | null;
}

export interface AlertInventoryBalanceRow {
  product_id: string;
  on_hand: number | string;
  reserved: number | string;
  updated_at?: string | null;
}

export interface AlertSupplierRow {
  id: string;
  name: string;
  credit_limit: number | string;
  active: boolean;
  updated_at?: string | null;
  created_at: string;
}

export interface AlertPurchaseRow {
  id: string;
  supplier_id: string;
  status: string;
  total: number | string;
  paid_total: number | string;
  due_at: string | null;
  purchased_at: string;
}

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DEFAULT_LOW_STOCK_THRESHOLD = 5;

function formatCop(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return `$${new Intl.NumberFormat("es-CO", { maximumFractionDigits: 0 }).format(safe)}`;
}

function toBogotaDayKey(ms: number): string {
  return new Date(ms - BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
}

function channelLabel(ch: "retail" | "wholesale"): "Detal" | "Mayorista" {
  return ch === "wholesale" ? "Mayorista" : "Detal";
}

export function sortAlertsByPriority(alerts: AdminAlertItem[]): AdminAlertItem[] {
  return [...alerts].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    const dateDiff = Date.parse(b.date) - Date.parse(a.date);
    if (Number.isFinite(dateDiff) && dateDiff !== 0) return dateDiff;
    return a.id.localeCompare(b.id);
  });
}

export function buildAdminAlerts(input: {
  orders: AlertOrderRow[];
  orderPayments: AlertOrderPaymentRow[];
  reservations: AlertReservationRow[];
  products: AlertProductRow[];
  inventoryBalances: AlertInventoryBalanceRow[];
  suppliers: AlertSupplierRow[];
  purchases: AlertPurchaseRow[];
  nowMs?: number;
}): {
  alerts: AdminAlertItem[];
  counts: AlertsSummaryCounts;
} {
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const todayBogota = toBogotaDayKey(nowMs);
  const alerts: AdminAlertItem[] = [];

  // Index valid payments per order
  const validPaidByOrder = new Map<string, number>();
  for (const pay of input.orderPayments) {
    if (pay.status === "reversed" || pay.reversed_at) continue;
    const amt = Number(pay.amount || 0);
    if (amt > 0) {
      validPaidByOrder.set(pay.order_id, (validPaidByOrder.get(pay.order_id) ?? 0) + amt);
    }
  }

  // Index active reservations per order (earliest expiry)
  const earliestActiveResByOrder = new Map<string, AlertReservationRow>();
  for (const res of input.reservations) {
    if (res.status !== "active") continue;
    const prev = earliestActiveResByOrder.get(res.order_id);
    if (!prev || Date.parse(res.expires_at) < Date.parse(prev.expires_at)) {
      earliestActiveResByOrder.set(res.order_id, res);
    }
  }

  // A. PEDIDOS
  for (const order of input.orders) {
    const num = Number(order.order_number);
    const total = Number(order.total || 0);
    const ch = channelLabel(order.channel);
    const orderLink = `/admin/pedidos?search=${encodeURIComponent(String(num))}`;
    const validPaid = validPaidByOrder.get(order.id) ?? 0;
    const activeRes = earliestActiveResByOrder.get(order.id);

    if (order.status === "pending_confirmation") {
      if (activeRes) {
        const expMs = Date.parse(activeRes.expires_at);
        if (Number.isFinite(expMs) && expMs <= nowMs && validPaid === 0) {
          alerts.push({
            id: `order-res-expired-${order.id}`,
            category: "orders",
            type: "order_reservation_expired",
            severity: "critical",
            title: `Reserva vencida · Pedido #${num}`,
            description: `${order.customer_name_snapshot} · ${formatCop(total)} pendiente de liberar.`,
            date: activeRes.expires_at,
            href: orderLink,
            entity: "order",
            entityId: order.id,
            channel: ch,
          });
        } else if (Number.isFinite(expMs) && expMs > nowMs && expMs - nowMs <= 2 * HOUR_MS && validPaid === 0) {
          alerts.push({
            id: `order-res-expiring-${order.id}`,
            category: "orders",
            type: "order_reservation_expiring_soon",
            severity: "warning",
            title: `Reserva por vencer · Pedido #${num}`,
            description: `${order.customer_name_snapshot} · ${formatCop(total)} sin pago.`,
            date: activeRes.expires_at,
            href: orderLink,
            entity: "order",
            entityId: order.id,
            channel: ch,
          });
        }
      }

      const createdMs = Date.parse(order.created_at);
      if (validPaid === 0 && Number.isFinite(createdMs) && nowMs - createdMs >= 2 * HOUR_MS) {
        alerts.push({
          id: `order-pending-2h-${order.id}`,
          category: "orders",
          type: "order_pending_over_2h",
          severity: "warning",
          title: `Pedido #${num} sin pago (+2h)`,
          description: `${order.customer_name_snapshot} · ${formatCop(total)}.`,
          date: order.created_at,
          href: orderLink,
          entity: "order",
          entityId: order.id,
          channel: ch,
        });
      }
    } else if (order.status === "confirmed") {
      alerts.push({
        id: `order-confirmed-wait-${order.id}`,
        category: "orders",
        type: "order_confirmed_not_preparing",
        severity: "info",
        title: `Pedido #${num} pagado sin iniciar preparación`,
        description: `${order.customer_name_snapshot} · ${formatCop(total)}.`,
        date: order.confirmed_at || order.created_at,
        href: orderLink,
        entity: "order",
        entityId: order.id,
        channel: ch,
      });
    } else if (order.status === "ready") {
      alerts.push({
        id: `order-ready-delivery-${order.id}`,
        category: "orders",
        type: "order_ready_pending_delivery",
        severity: "warning",
        title: `Pedido #${num} listo pendiente de entrega`,
        description: `${order.customer_name_snapshot} · ${formatCop(total)}.`,
        date: order.updated_at || order.confirmed_at || order.created_at,
        href: orderLink,
        entity: "order",
        entityId: order.id,
        channel: ch,
      });
    }
  }

  // B. INVENTARIO
  const balanceByProduct = new Map<string, AlertInventoryBalanceRow>();
  for (const bal of input.inventoryBalances) {
    balanceByProduct.set(bal.product_id, bal);
  }

  for (const prod of input.products) {
    if (!prod.active) continue;
    const bal = balanceByProduct.get(prod.id);
    const onHand = Number(bal?.on_hand ?? 0);
    const reserved = Number(bal?.reserved ?? 0);
    const available = onHand - reserved;
    const threshold =
      typeof prod.low_stock_threshold === "number" && prod.low_stock_threshold > 0
        ? prod.low_stock_threshold
        : DEFAULT_LOW_STOCK_THRESHOLD;
    const balDate = bal?.updated_at || nowIso;

    if (prod.track_inventory) {
      if (reserved > onHand) {
        alerts.push({
          id: `inv-inconsistency-${prod.id}`,
          category: "inventory",
          type: "inventory_reserved_exceeds_on_hand",
          severity: "critical",
          title: `Inconsistencia de stock · ${prod.sku}`,
          description: `${prod.name}: reservado (${reserved}) supera físico (${onHand}).`,
          date: balDate,
          href: "/admin/inventario",
          entity: "product",
          entityId: prod.id,
          channel: null,
        });
      } else if (available <= 0) {
        alerts.push({
          id: `inv-out-${prod.id}`,
          category: "inventory",
          type: "inventory_out_of_stock",
          severity: "critical",
          title: `Agotado · ${prod.name}`,
          description: `${prod.sku} · 0 disponibles (físico ${onHand}, reservado ${reserved}).`,
          date: balDate,
          href: "/admin/inventario",
          entity: "product",
          entityId: prod.id,
          channel: null,
        });
      } else if (available <= threshold) {
        const isCritical = available <= 2;
        alerts.push({
          id: `inv-low-${prod.id}`,
          category: "inventory",
          type: isCritical ? "inventory_critical_stock" : "inventory_low_stock",
          severity: isCritical ? "critical" : "warning",
          title: `${isCritical ? "Stock crítico" : "Stock bajo"} · ${prod.name}`,
          description: `${prod.sku} · ${available} disponibles (umbral ${threshold}).`,
          date: balDate,
          href: "/admin/inventario",
          entity: "product",
          entityId: prod.id,
          channel: null,
        });
      }
    }

    if (!prod.image_url || prod.image_url.trim().length === 0) {
      alerts.push({
        id: `inv-no-image-${prod.id}`,
        category: "inventory",
        type: "inventory_missing_image",
        severity: "info",
        title: `Sin imagen · ${prod.name}`,
        description: `${prod.sku} está activo sin foto en catálogo.`,
        date: balDate,
        href: "/admin/inventario",
        entity: "product",
        entityId: prod.id,
        channel: null,
      });
    }
  }

  // C. PROVEEDORES
  const supplierById = new Map<string, AlertSupplierRow>();
  for (const sup of input.suppliers) {
    supplierById.set(sup.id, sup);
  }

  const debtBySupplier = new Map<string, number>();

  for (const pu of input.purchases) {
    if (pu.status !== "received") continue;
    const balance = Math.max(0, Math.round((Number(pu.total || 0) - Number(pu.paid_total || 0)) * 100) / 100);
    if (balance <= 0) continue;

    debtBySupplier.set(pu.supplier_id, (debtBySupplier.get(pu.supplier_id) ?? 0) + balance);
    const supName = supplierById.get(pu.supplier_id)?.name ?? "Proveedor";

    if (pu.due_at) {
      const dueMs = Date.parse(pu.due_at);
      if (Number.isFinite(dueMs)) {
        const dueDayBogota = toBogotaDayKey(dueMs);
        if (dueMs < nowMs && dueDayBogota < todayBogota) {
          alerts.push({
            id: `sup-overdue-${pu.id}`,
            category: "suppliers",
            type: "supplier_obligation_overdue",
            severity: "critical",
            title: `Obligación vencida · ${supName}`,
            description: `Saldo pendiente ${formatCop(balance)}.`,
            date: pu.due_at,
            href: "/admin/proveedores",
            entity: "purchase",
            entityId: pu.id,
            channel: null,
          });
        } else if (dueDayBogota === todayBogota) {
          alerts.push({
            id: `sup-due-today-${pu.id}`,
            category: "suppliers",
            type: "supplier_obligation_due_today",
            severity: "warning",
            title: `Vence hoy · ${supName}`,
            description: `Saldo pendiente ${formatCop(balance)}.`,
            date: pu.due_at,
            href: "/admin/proveedores",
            entity: "purchase",
            entityId: pu.id,
            channel: null,
          });
        } else if (dueMs > nowMs && dueMs - nowMs <= 3 * DAY_MS) {
          alerts.push({
            id: `sup-due-soon-${pu.id}`,
            category: "suppliers",
            type: "supplier_obligation_due_soon",
            severity: "warning",
            title: `Próxima a vencer · ${supName}`,
            description: `Saldo ${formatCop(balance)} (vence en ≤3 días).`,
            date: pu.due_at,
            href: "/admin/proveedores",
            entity: "purchase",
            entityId: pu.id,
            channel: null,
          });
        }
      }
    }
  }

  for (const [supplierId, debt] of debtBySupplier.entries()) {
    const sup = supplierById.get(supplierId);
    if (!sup || debt <= 0) continue;

    if (!sup.active) {
      alerts.push({
        id: `sup-inactive-debt-${sup.id}`,
        category: "suppliers",
        type: "supplier_inactive_with_debt",
        severity: "warning",
        title: `Proveedor inactivo con deuda · ${sup.name}`,
        description: `Deuda vigente ${formatCop(debt)}.`,
        date: sup.updated_at || sup.created_at,
        href: "/admin/proveedores",
        entity: "supplier",
        entityId: sup.id,
        channel: null,
      });
    }

    const limit = Number(sup.credit_limit || 0);
    if (limit > 0 && debt > limit) {
      alerts.push({
        id: `sup-credit-exceeded-${sup.id}`,
        category: "suppliers",
        type: "supplier_credit_exceeded",
        severity: "warning",
        title: `Cupo excedido · ${sup.name}`,
        description: `Deuda ${formatCop(debt)} supera cupo ${formatCop(limit)}.`,
        date: sup.updated_at || sup.created_at,
        href: "/admin/proveedores",
        entity: "supplier",
        entityId: sup.id,
        channel: null,
      });
    }
  }

  const sorted = sortAlertsByPriority(alerts);
  const critical = sorted.filter((a) => a.severity === "critical").length;
  const warning = sorted.filter((a) => a.severity === "warning").length;
  const info = sorted.filter((a) => a.severity === "info").length;

  return {
    alerts: sorted,
    counts: {
      total: sorted.length,
      critical,
      warning,
      info,
      actionable: critical + warning,
    },
  };
}
