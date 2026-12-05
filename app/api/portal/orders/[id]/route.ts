import { NextResponse } from "next/server";
import { parseUuid } from "@/lib/http/validation";
import { getPortalSession } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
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

  const { id } = await context.params;
  const orderId = parseUuid(id);
  if (!orderId) {
    return NextResponse.json(
      { error: "INVALID_ORDER_ID" },
      { status: 400, headers: NO_STORE }
    );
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

  // Aislamiento estricto: id + organization_id + customer_id + channel y sin draft.
  const { data: order, error: orderError } = await admin
    .from("orders")
    .select(
      "id, order_number, channel, status, customer_name_snapshot, subtotal, shipping_total, total, created_at, confirmed_at, cancelled_at"
    )
    .eq("id", orderId)
    .eq("organization_id", session.organizationId)
    .eq("customer_id", session.customerId)
    .eq("channel", session.channel)
    .neq("status", "draft")
    .maybeSingle();

  if (orderError) {
    return NextResponse.json(
      { error: "PORTAL_ORDER_QUERY_FAILED" },
      { status: 500, headers: NO_STORE }
    );
  }

  if (!order) {
    return NextResponse.json(
      { error: "ORDER_NOT_FOUND" },
      { status: 404, headers: NO_STORE }
    );
  }

  const [itemsRes, reservationsRes, paymentsRes] = await Promise.all([
    admin
      .from("order_items")
      .select("id, name_snapshot, quantity, unit_price, line_total")
      .eq("order_id", order.id)
      .order("name_snapshot", { ascending: true }),
    admin
      .from("inventory_reservations")
      .select("status, expires_at")
      .eq("organization_id", session.organizationId)
      .eq("order_id", order.id),
    admin
      .from("payments")
      .select("amount, paid_at")
      .eq("organization_id", session.organizationId)
      .eq("order_id", order.id)
      .order("paid_at", { ascending: false }),
  ]);

  if (itemsRes.error || reservationsRes.error || paymentsRes.error) {
    return NextResponse.json(
      { error: "PORTAL_ORDER_QUERY_FAILED" },
      { status: 500, headers: NO_STORE }
    );
  }

  const activeReservations = (reservationsRes.data ?? []).filter((r) => r.status === "active");
  const earliestExpiry = activeReservations.reduce<string | null>((min, r) => {
    if (!min || new Date(r.expires_at) < new Date(min)) return r.expires_at;
    return min;
  }, null);

  const payments = (paymentsRes.data ?? []).map((pay) => ({
    amount: Number(pay.amount || 0),
    paidAt: pay.paid_at,
  }));

  const total = Number(order.total || 0);
  const paidAmount = payments.reduce((sum, pay) => sum + pay.amount, 0);
  const isPaid =
    (paidAmount >= total && total > 0) ||
    order.status === "confirmed" ||
    order.status === "preparing" ||
    order.status === "ready" ||
    order.status === "delivered";

  return NextResponse.json(
    {
      order: {
        id: order.id,
        orderNumber: Number(order.order_number),
        customerName: order.customer_name_snapshot || session.customerName,
        channel: order.channel,
        status: order.status,
        paymentStatus: isPaid ? "paid" : "unpaid",
        subtotal: Number(order.subtotal || 0),
        shipping: Number(order.shipping_total || 0),
        total,
        createdAt: order.created_at,
        confirmedAt: order.confirmed_at,
        cancelledAt: order.cancelled_at,
        reservationExpiresAt: earliestExpiry,
      },
      items: (itemsRes.data ?? []).map((item) => ({
        id: item.id,
        name: item.name_snapshot,
        quantity: item.quantity,
        unitPrice: Number(item.unit_price || 0),
        lineTotal: Number(item.line_total || 0),
      })),
      payments,
    },
    { headers: NO_STORE }
  );
}
