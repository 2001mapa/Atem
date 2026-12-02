import { NextResponse } from "next/server";
import { getPortalSession } from "@/lib/portal/session";
import { loadPortalCart, mapPortalRpcError } from "@/lib/portal/cart";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type UpsertCartItemBody = {
  productId?: string;
  quantity?: number;
};

export async function POST(request: Request) {
  const session = await getPortalSession();
  if (!session) {
    return NextResponse.json({ error: "PORTAL_SESSION_REQUIRED" }, { status: 401 });
  }

  let body: UpsertCartItemBody;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const productId = body.productId?.trim();
  const quantity = Number(body.quantity);

  if (!productId || !UUID_REGEX.test(productId)) {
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
