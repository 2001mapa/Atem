import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { parseUuid } from "@/lib/http/validation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const RPC_ERRORS: Record<string, number> = {
  INVALID_ORDER_PARAMS: 400,
  ORDER_NOT_FOUND: 404,
  ORDER_NOT_REVIEWABLE: 409,
};

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  const { id } = await context.params;
  const orderId = parseUuid(id);
  if (!orderId) {
    return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error: rpcError } = await admin.rpc("review_admin_order", {
    p_organization_id: identity.organizationId,
    p_order_id: orderId,
    p_actor_id: identity.profileId,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    return NextResponse.json(
      { error: code ?? "ORDER_REVIEW_FAILED" },
      { status: code ? RPC_ERRORS[code] : 500 }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return NextResponse.json({ error: "ORDER_REVIEW_FAILED" }, { status: 500 });
  }

  return NextResponse.json({
    order: {
      id: row.order_id,
      orderNumber: Number(row.order_number),
      channel: row.channel,
      status: row.status,
      reviewedAt: row.reviewed_at,
    },
  });
}
