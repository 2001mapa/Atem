import { NextResponse } from "next/server";
import { getPortalSession } from "@/lib/portal/session";
import { loadPortalCart, mapPortalRpcError } from "@/lib/portal/cart";

export async function GET() {
  const session = await getPortalSession();
  if (!session) {
    return NextResponse.json({ error: "PORTAL_SESSION_REQUIRED" }, { status: 401 });
  }

  try {
    const cart = await loadPortalCart(session);
    return NextResponse.json({ cart });
  } catch (cause) {
    const mapped = mapPortalRpcError(cause instanceof Error ? cause.message : undefined);
    return NextResponse.json({ error: mapped.code }, { status: mapped.status });
  }
}
