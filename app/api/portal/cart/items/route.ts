import { NextResponse } from "next/server";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseUuid } from "@/lib/http/validation";
import { getPortalSession } from "@/lib/portal/session";
import { loadPortalCart, mapPortalRpcError } from "@/lib/portal/cart";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const session = await getPortalSession();
  if (!session) {
    return NextResponse.json({ error: "PORTAL_SESSION_REQUIRED" }, { status: 401 });
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  if (!isPlainObject(rawBody)) {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const productId = parseUuid(rawBody.productId);
  const quantity = typeof rawBody.quantity === "number" ? rawBody.quantity : Number.NaN;

  if (!productId) {
    return NextResponse.json({ error: "INVALID_PRODUCT_ID" }, { status: 400 });
  }
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100000) {
    return NextResponse.json({ error: "INVALID_QUANTITY" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "PORTAL_NOT_CONFIGURED" }, { status: 503 });
  }

  const { error: rpcError } = await admin.rpc("upsert_cart_item", {
    p_portal_session_id: session.id,
    p_product_id: productId,
    p_quantity: quantity,
  });

  if (rpcError) {
    const mapped = mapPortalRpcError(rpcError.message);
    return NextResponse.json({ error: mapped.code }, { status: mapped.status });
  }

  try {
    const cart = await loadPortalCart(session);
    return NextResponse.json({ cart });
  } catch (cause) {
    const mapped = mapPortalRpcError(cause instanceof Error ? cause.message : undefined);
    return NextResponse.json({ error: mapped.code }, { status: mapped.status });
  }
}
