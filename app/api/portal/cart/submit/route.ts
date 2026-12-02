import { NextResponse } from "next/server";
import { getPortalSession } from "@/lib/portal/session";
import { mapPortalRpcError } from "@/lib/portal/cart";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SubmitBody = {
  orderId?: string;
};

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
    if (rawText.trim()) {
      const body = JSON.parse(rawText) as SubmitBody;
      if (body.orderId) {
        if (!UUID_REGEX.test(body.orderId)) {
          return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400 });
        }
        expectedOrderId = body.orderId;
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

  return NextResponse.json({
    order: {
      id: submitted.order_id,
      orderNumber: Number(submitted.order_number),
      channel: submitted.channel,
      status: submitted.status,
      subtotal: Number(submitted.subtotal),
      discount: Number(submitted.discount_total),
      shipping: Number(submitted.shipping_total),
      total: Number(submitted.total),
      reservationExpiresAt: submitted.reservation_expires_at,
    },
  });
}
