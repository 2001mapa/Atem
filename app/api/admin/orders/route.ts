import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import {
  computeAdminOrdersSummary,
  filterAdminOrders,
  type AdminOrderListItem,
  type OrderChannel,
  type OrderStatus,
} from "@/lib/orders/domain";
import { isValidPaymentRow, resolveOrderPaymentStatus } from "@/lib/orders/payments";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const VALID_STATUSES = new Set<OrderStatus>([
  "pending_confirmation",
  "confirmed",
  "preparing",
  "ready",
  "delivered",
  "cancelled",
  "expired",
]);

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

type RawOrderRow = {
  id: string;
  organization_id: string;
  order_number: number | string;
  channel: OrderChannel;
  status: OrderStatus;
  customer_id: string | null;
  customer_name_snapshot: string;
  customer_phone_snapshot: string | null;
  subtotal: number | string;
  discount_total: number | string;
  shipping_total: number | string;
  total: number | string;
  created_at: string;
  reviewed_at?: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
};

type RawPaymentRow = {
  order_id: string;
  amount: number | string;
  status?: string | null;
  reversed_at?: string | null;
};

type RawReservationRow = {
  order_id: string;
  expires_at: string;
};

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function GET(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const channelParam = searchParams.get("channel") ?? "all";
  const statusParam = searchParams.get("status") ?? "all";
  const fromParam = searchParams.get("from")?.trim() || null;
  const toParam = searchParams.get("to")?.trim() || null;
  const searchParam = searchParams.get("search")?.trim() || null;

  if (channelParam !== "all" && channelParam !== "retail" && channelParam !== "wholesale") {
    return NextResponse.json({ error: "INVALID_CHANNEL_FILTER" }, { status: 400 });
  }
  if (statusParam !== "all" && !VALID_STATUSES.has(statusParam as OrderStatus)) {
    return NextResponse.json({ error: "INVALID_STATUS_FILTER" }, { status: 400 });
  }
  if (fromParam && !DATE_REGEX.test(fromParam)) {
    return NextResponse.json({ error: "INVALID_DATE_FILTER" }, { status: 400 });
  }
  if (toParam && !DATE_REGEX.test(toParam)) {
    return NextResponse.json({ error: "INVALID_DATE_FILTER" }, { status: 400 });
  }

  // Libera reservas vencidas antes de calcular pedidos pendientes y valor reservado.
  await admin
    .rpc("release_expired_inventory_reservations", {
      p_organization_id: identity.organizationId,
    })
    .then(
      () => undefined,
      () => undefined
    );

  // Intenta leer reviewed_at (añadido por migración 009); si aún no se aplicó 009, degrada sin fallar.
  let ordersData: RawOrderRow[] = [];
  const ordersWithReview = await admin
    .from("orders")
    .select(
      "id, organization_id, order_number, channel, status, customer_id, customer_name_snapshot, customer_phone_snapshot, subtotal, discount_total, shipping_total, total, created_at, reviewed_at, confirmed_at, cancelled_at"
    )
    .eq("organization_id", identity.organizationId)
    .neq("status", "draft")
    .order("created_at", { ascending: false })
    .limit(200);

  if (ordersWithReview.error) {
    const fallbackOrders = await admin
      .from("orders")
      .select(
        "id, organization_id, order_number, channel, status, customer_id, customer_name_snapshot, customer_phone_snapshot, subtotal, discount_total, shipping_total, total, created_at, confirmed_at, cancelled_at"
      )
      .eq("organization_id", identity.organizationId)
      .neq("status", "draft")
      .order("created_at", { ascending: false })
      .limit(200);

    if (fallbackOrders.error) {
      return NextResponse.json({ error: "ORDERS_QUERY_FAILED" }, { status: 500 });
    }
    ordersData = (fallbackOrders.data ?? []) as RawOrderRow[];
  } else {
    ordersData = (ordersWithReview.data ?? []) as RawOrderRow[];
  }

  const orderIds = ordersData.map((o) => o.id);

  const [paymentsRes, reservationsRes, accountsRes] = await Promise.all([
    orderIds.length > 0
      ? (async () => {
          const full = await admin
            .from("payments")
            .select("order_id, amount, status, reversed_at")
            .eq("organization_id", identity.organizationId)
            .in("order_id", orderIds);
          if (!full.error) return full;
          return admin
            .from("payments")
            .select("order_id, amount")
            .eq("organization_id", identity.organizationId)
            .in("order_id", orderIds);
        })()
      : Promise.resolve({ data: [] as RawPaymentRow[], error: null }),
    orderIds.length > 0
      ? admin
          .from("inventory_reservations")
          .select("order_id, expires_at")
          .eq("organization_id", identity.organizationId)
          .eq("status", "active")
          .in("order_id", orderIds)
      : Promise.resolve({ data: [] as RawReservationRow[], error: null }),
    admin
      .from("financial_accounts")
      .select("id, name, account_type")
      .eq("organization_id", identity.organizationId)
      .eq("active", true)
      .order("name", { ascending: true }),
  ]);

  if (paymentsRes.error || reservationsRes.error || accountsRes.error) {
    return NextResponse.json({ error: "ORDERS_QUERY_FAILED" }, { status: 500 });
  }

  const paidByOrder = new Map<string, number>();
  for (const pay of (paymentsRes.data ?? []) as RawPaymentRow[]) {
    if (!isValidPaymentRow(pay)) continue;
    paidByOrder.set(pay.order_id, (paidByOrder.get(pay.order_id) ?? 0) + Number(pay.amount || 0));
  }

  const expiryByOrder = new Map<string, string>();
  for (const res of (reservationsRes.data ?? []) as RawReservationRow[]) {
    const existing = expiryByOrder.get(res.order_id);
    if (!existing || new Date(res.expires_at) < new Date(existing)) {
      expiryByOrder.set(res.order_id, res.expires_at);
    }
  }

  const normalized: AdminOrderListItem[] = ordersData.map((row) => {
    const total = Number(row.total || 0);
    const paidTotal = paidByOrder.get(row.id) ?? 0;
    const remainingBalance = Math.max(0, total - paidTotal);
    const paymentStatus = resolveOrderPaymentStatus({
      orderTotal: total,
      paidTotal,
      status: row.status,
    });

    return {
      id: row.id,
      organizationId: row.organization_id,
      orderNumber: Number(row.order_number),
      channel: row.channel,
      status: row.status,
      paymentStatus,
      customerId: row.customer_id,
      customerName: row.customer_name_snapshot,
      customerPhone: row.customer_phone_snapshot,
      subtotal: Number(row.subtotal || 0),
      discount: Number(row.discount_total || 0),
      shipping: Number(row.shipping_total || 0),
      total,
      paidAmount: paidTotal,
      paidTotal,
      remainingBalance,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at ?? null,
      confirmedAt: row.confirmed_at,
      cancelledAt: row.cancelled_at,
      reservationExpiresAt: expiryByOrder.get(row.id) ?? null,
    };
  });

  // Las métricas de resumen respetan rango de fechas pero mantienen Detal y Mayorista siempre separados.
  const periodOrders = filterAdminOrders(normalized, {
    from: fromParam,
    to: toParam,
  });
  const summary = computeAdminOrdersSummary(periodOrders);

  const filtered = filterAdminOrders(normalized, {
    channel: channelParam,
    status: statusParam as "all" | OrderStatus,
    from: fromParam,
    to: toParam,
    search: searchParam,
  });

  return NextResponse.json(
    {
      orders: filtered,
      summary,
      accounts: (accountsRes.data ?? []).map((acc) => ({
        id: acc.id,
        name: acc.name,
        accountType: acc.account_type,
      })),
    },
    { headers: { "cache-control": "no-store" } }
  );
}
