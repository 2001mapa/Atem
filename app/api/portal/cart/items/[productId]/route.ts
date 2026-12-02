import { NextResponse } from "next/server";
import { getPortalSession } from "@/lib/portal/session";
import { loadPortalCart, mapPortalRpcError } from "@/lib/portal/cart";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ productId: string }> }
) {
  const session = await getPortalSession();
  if (!session) {
    return NextResponse.json({ error: "PORTAL_SESSION_REQUIRED" }, { status: 401 });
  }

  const { productId } = await context.params;
  if (!productId || !UUID_REGEX.test(productId)) {
    return NextResponse.json({ error: "INVALID_PRODUCT_ID" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "PORTAL_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data: removedData, error: rpcError } = await admin.rpc("remove_cart_item", {
    p_portal_session_id: session.id,
    p_product_id: productId,
  });

  if (rpcError) {
    const mapped = mapPortalRpcError(rpcError.message);
    return NextResponse.json({ error: mapped.code }, { status: mapped.status });
  }

  const removedRow = (Array.isArray(removedData) ? removedData[0] : removedData) as
    | { available_stock?: number }
    | undefined;

  try {
    const cart = await loadPortalCart(session);
    return NextResponse.json({
      cart,
      releasedProductId: productId,
      availableStock:
        typeof removedRow?.available_stock === "number" ? removedRow.available_stock : null,
    });
  } catch (cause) {
    const mapped = mapPortalRpcError(cause instanceof Error ? cause.message : undefined);
    return NextResponse.json({ error: mapped.code }, { status: mapped.status });
  }
}
