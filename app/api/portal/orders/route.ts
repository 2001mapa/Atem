import { NextResponse } from "next/server";
import { getPortalSession } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

type OrderRow = {
  id: string;
  order_number: number | string;
  channel: "retail" | "wholesale";
  status: string;
  subtotal: number | string;
  shipping_total: number | string;
  total: number | string;
  created_at: string;
};

type ItemRow = {
  order_id: string;
  name_snapshot: string;
  quantity: number;
};

type ReservationRow = {
  order_id: string;
  expires_at: string;
};

type PaymentRow = {
  order_id: string;
  amount: number | string;
};

const NO_STORE = { "cache-control": "no-store" };

export async function GET() {
  const session = await getPortalSession();
  if (!session) {
    return NextResponse.json(
      { error: "PORTAL_SESSION_REQUIRED" },
      { status: 401, headers: NO_STORE }
    );
  }
  if (session.accessScope !== "full") {
    return NextResponse.json({ error: "PORTAL_HISTORY_REQUIRES_VERIFIED_ACCESS" }, { status: 403 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json(
      { error: "PORTAL_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE }
    );
  }

  // Libera reservas vencidas antes de listar pedidos pendientes.
  await admin
    .rpc("release_expired_inventory_reservations", {
      p_organization_id: session.organizationId,
    })
    .then(
      () => undefined,
      () => undefined
    );

  // Filtra estrictamente por organización, cliente y canal de la sesión, excluyendo drafts.
  const { data: orderRows, error: ordersError } = await admin
    .from("orders")
    .select("id, order_number, channel, status, subtotal, shipping_total, total, created_at")
    .eq("organization_id", session.organizationId)
    .eq("customer_id", session.customerId)
    .eq("channel", session.channel)
    .neq("status", "draft")
    .order("created_at", { ascending: false })
    .limit(100);

  if (ordersError) {
    return NextResponse.json(
      { error: "PORTAL_ORDERS_QUERY_FAILED" },
      { status: 500, headers: NO_STORE }
    );
  }

  const orders = (orderRows ?? []) as OrderRow[];
  const orderIds = orders.map((order) => order.id);

  const [itemsRes, reservationsRes, paymentsRes] = await Promise.all([
    orderIds.length > 0
      ? admin
          .from("order_items")
          .select("order_id, name_snapshot, quantity")
          .in("order_id", orderIds)
          .order("name_snapshot", { ascending: true })
      : Promise.resolve({ data: [] as ItemRow[], error: null }),
    orderIds.length > 0
      ? admin
          .from("inventory_reservations")
          .select("order_id, expires_at")
          .eq("organization_id", session.organizationId)
          .eq("status", "active")
          .in("order_id", orderIds)
      : Promise.resolve({ data: [] as ReservationRow[], error: null }),
    orderIds.length > 0
      ? admin
          .from("payments")
          .select("order_id, amount")
          .eq("organization_id", session.organizationId)
          .in("order_id", orderIds)
      : Promise.resolve({ data: [] as PaymentRow[], error: null }),
  ]);

  if (itemsRes.error || reservationsRes.error || paymentsRes.error) {
    return NextResponse.json(
      { error: "PORTAL_ORDERS_QUERY_FAILED" },
      { status: 500, headers: NO_STORE }
    );
  }

  const itemsByOrder = new Map<string, ItemRow[]>();
  for (const item of (itemsRes.data ?? []) as ItemRow[]) {
    const list = itemsByOrder.get(item.order_id) ?? [];
    list.push(item);
    itemsByOrder.set(item.order_id, list);
  }

  const expiryByOrder = new Map<string, string>();
  for (const res of (reservationsRes.data ?? []) as ReservationRow[]) {
    const existing = expiryByOrder.get(res.order_id);
    if (!existing || new Date(res.expires_at) < new Date(existing)) {
      expiryByOrder.set(res.order_id, res.expires_at);
    }
  }

  const paidByOrder = new Map<string, number>();
  for (const pay of (paymentsRes.data ?? []) as PaymentRow[]) {
    paidByOrder.set(pay.order_id, (paidByOrder.get(pay.order_id) ?? 0) + Number(pay.amount || 0));
  }

  return NextResponse.json(
    {
      customerName: session.customerName,
      channel: session.channel,
      orders: orders.map((order) => {
        const orderItems = itemsByOrder.get(order.id) ?? [];
        const total = Number(order.total || 0);
        const paidAmount = paidByOrder.get(order.id) ?? 0;
        const isPaid =
          (paidAmount >= total && total > 0) ||
          order.status === "confirmed" ||
          order.status === "preparing" ||
          order.status === "ready" ||
          order.status === "delivered";

        const summaryParts = orderItems
          .slice(0, 2)
          .map((item) => `${item.name_snapshot} ×${item.quantity}`);
        const extraCount = Math.max(0, orderItems.length - 2);
        const productsSummary =
          extraCount > 0 ? `${summaryParts.join(", ")} y ${extraCount} más` : summaryParts.join(", ");

        return {
          id: order.id,
          orderNumber: Number(order.order_number),
          channel: order.channel,
          status: order.status,
          paymentStatus: isPaid ? "paid" : "unpaid",
          subtotal: Number(order.subtotal || 0),
          shipping: Number(order.shipping_total || 0),
          total,
          itemsCount: orderItems.length,
          productsSummary,
          createdAt: order.created_at,
          reservationExpiresAt: expiryByOrder.get(order.id) ?? null,
        };
      }),
    },
    { headers: NO_STORE }
  );
}
