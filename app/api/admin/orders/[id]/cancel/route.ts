import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isAllowedJsonRequest } from "@/lib/http/request-security";
import { isPlainObject, parseOptionalString, parseUuid } from "@/lib/http/validation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const RPC_ERRORS: Record<string, number> = {
  INVALID_CANCEL_PARAMS: 400,
  ORDER_NOT_FOUND: 404,
  ORDER_NOT_CANCELLABLE: 409,
  ORDER_HAS_ACTIVE_PAYMENTS: 409,
  ORDER_ALREADY_PAID: 409,
  INVENTORY_RESERVATION_MISMATCH: 409,
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  const { id } = await context.params;
  const orderId = parseUuid(id);
  if (!orderId) {
    return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400 });
  }

  let reason: string | null = null;
  try {
    const rawText = await request.text();
    const hasBody = rawText.trim().length > 0;
    // Permite cancelación con body vacío; si se envía motivo, exige application/json.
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
      const reasonResult = parseOptionalString(parsed.reason, { max: 300 });
      if (!reasonResult.ok) {
        return NextResponse.json({ error: "INVALID_REASON" }, { status: 400 });
      }
      reason = reasonResult.value;
    }
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error: rpcError } = await admin.rpc("cancel_admin_order", {
    p_organization_id: identity.organizationId,
    p_order_id: orderId,
    p_actor_id: identity.profileId,
    p_reason: reason,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    return NextResponse.json(
      { error: code ?? "ORDER_CANCEL_FAILED" },
      { status: code ? RPC_ERRORS[code] : 500 }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return NextResponse.json({ error: "ORDER_CANCEL_FAILED" }, { status: 500 });
  }

  return NextResponse.json({
    order: {
      id: row.order_id,
      orderNumber: Number(row.order_number),
      channel: row.channel,
      status: row.status,
      cancelledAt: row.cancelled_at,
    },
  });
}
