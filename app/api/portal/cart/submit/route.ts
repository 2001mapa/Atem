import { NextResponse } from "next/server";
import { isAllowedJsonRequest } from "@/lib/http/request-security";
import { isPlainObject, parseUuid } from "@/lib/http/validation";
import { getPortalSession } from "@/lib/portal/session";
import { loadPortalCart, mapPortalRpcError } from "@/lib/portal/cart";
import { WHOLESALE_CART_MINIMUM_UNITS } from "@/lib/portal/pricing";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

type SubmittedOrderRow = {
  order_id: string;
  order_number: number | string;
  channel: "retail" | "wholesale";
  status: string;
  subtotal: number | string;
  discount_total: number | string;
  shipping_total: number | string;
  total: number | string;
  reservation_expires_at: string;
};

export async function POST(request: Request) {
  const session = await getPortalSession();
  if (!session) {
    return NextResponse.json({ error: "PORTAL_SESSION_REQUIRED" }, { status: 401 });
  }

  let expectedOrderId: string | null = null;
  try {
    const rawText = await request.text();
    const hasBody = rawText.trim().length > 0;
    // Este endpoint permite envío con body vacío (sin Content-Type obligatorio) para confirmar
    // el carrito activo de la sesión; si el cliente incluye body (ej. { orderId }), exige application/json.
    if (
      !isAllowedJsonRequest(request.headers.get("content-type"), {
        allowEmptyBody: true,
        hasBody,
      })
    ) {
      return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 });
    }
    if (hasBody) {
      const parsed: unknown = JSON.parse(rawText);
      if (!isPlainObject(parsed)) {
        return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
      }
      if (parsed.orderId !== undefined && parsed.orderId !== null && parsed.orderId !== "") {
        const validOrderId = parseUuid(parsed.orderId);
        if (!validOrderId) {
          return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400 });
        }
        expectedOrderId = validOrderId;
      }
    }
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "PORTAL_NOT_CONFIGURED" }, { status: 503 });
  }

  if (session.channel === "wholesale") {
    try {
      const cart = await loadPortalCart(session);
      const totalUnits = cart.items.reduce((sum, item) => sum + item.quantity, 0);
      if (totalUnits < WHOLESALE_CART_MINIMUM_UNITS) {
        return NextResponse.json({ error: "WHOLESALE_CART_MINIMUM_NOT_MET" }, { status: 400 });
      }
    } catch {
      return NextResponse.json({ error: "PORTAL_CART_ERROR" }, { status: 500 });
    }
  }

  const { data, error: rpcError } = await admin.rpc("submit_portal_order", {
    p_portal_session_id: session.id,
    p_expected_order_id: expectedOrderId,
  });

  if (rpcError) {
    const mapped = mapPortalRpcError(rpcError.message);
    return NextResponse.json({ error: mapped.code }, { status: mapped.status });
  }

  const submitted = (Array.isArray(data) ? data[0] : data) as SubmittedOrderRow | undefined;
  if (!submitted) {
    return NextResponse.json({ error: "PORTAL_CART_ERROR" }, { status: 500 });
  }

  const { data: orderItems } = await admin
    .from("order_items")
    .select("sku_snapshot, name_snapshot, quantity, unit_price, line_total")
    .eq("order_id", submitted.order_id)
    .order("name_snapshot", { ascending: true });

  return NextResponse.json({
    order: {
      id: submitted.order_id,
      orderNumber: Number(submitted.order_number),
      customerName: session.customerName,
      channel: submitted.channel,
      status: submitted.status,
      subtotal: Number(submitted.subtotal),
      discount: Number(submitted.discount_total),
      shipping: Number(submitted.shipping_total),
      total: Number(submitted.total),
      reservationExpiresAt: submitted.reservation_expires_at,
      items: (orderItems ?? []).map((item) => ({
        sku: item.sku_snapshot,
        name: item.name_snapshot,
        quantity: item.quantity,
        unitPrice: Number(item.unit_price),
        lineTotal: Number(item.line_total),
      })),
    },
  });
}
