import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseUuid } from "@/lib/http/validation";
import { validateVoidAndRefundInput } from "@/lib/orders/void-refund";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

const RPC_ERRORS: Record<string, number> = {
  INVALID_VOID_PARAMS: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  VOID_REASON_REQUIRED: 400,
  ACTOR_NOT_IN_ORGANIZATION: 403,
  ACTOR_INACTIVE: 403,
  ACTOR_ROLE_NOT_ALLOWED: 403,
  ORDER_NOT_FOUND: 404,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  IDEMPOTENCY_PAYLOAD_CONFLICT: 409,
  ORDER_ALREADY_DELIVERED: 409,
  ORDER_ALREADY_CANCELLED: 409,
  ORDER_NOT_VOIDABLE: 409,
  ORDER_PAYMENT_INCOMPLETE: 409,
  PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND: 409,
  PAYMENT_ALREADY_REVERSED: 409,
  INVENTORY_ALREADY_RESTORED: 409,
  INVENTORY_BALANCE_NOT_FOUND: 409,
  SALE_INVENTORY_MOVEMENT_NOT_FOUND: 409,
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  // Por seguridad, solo owner y admin pueden anular ventas pagadas y reembolsar.
  const { identity, error } = await requireAdmin(["owner", "admin"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const { id } = await context.params;
  const orderId = parseUuid(id);
  if (!orderId) {
    return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400, ...NO_STORE });
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415, ...NO_STORE });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400, ...NO_STORE });
  }
  if (!isPlainObject(rawBody)) {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400, ...NO_STORE });
  }

  const rawIdempotency = rawBody.idempotencyKey ?? request.headers.get("idempotency-key");
  const validated = validateVoidAndRefundInput({
    reason: rawBody.reason,
    idempotencyKey: rawIdempotency,
  });
  if (!validated.ok) {
    return NextResponse.json({ error: validated.code }, { status: 400, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  // No se aceptan montos ni cuentas desde el navegador: la RPC reembolsa exactamente los pagos originales.
  const { data, error: rpcError } = await admin.rpc("void_paid_order_and_refund", {
    p_organization_id: identity.organizationId,
    p_order_id: orderId,
    p_actor_id: identity.profileId,
    p_reason: validated.reason,
    p_idempotency_key: validated.idempotencyKey,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `void_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/orders/void-and-refund] unexpected RPC error", {
        diagnosticId,
        orderId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "ORDER_VOID_REFUND_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: RPC_ERRORS[code], ...NO_STORE });
  }

  if (!data || typeof data !== "object") {
    return NextResponse.json({ error: "ORDER_VOID_REFUND_FAILED" }, { status: 500, ...NO_STORE });
  }

  const payload = data as Record<string, unknown>;
  return NextResponse.json(
    {
      result: {
        orderId: payload.orderId,
        orderNumber: Number(payload.orderNumber),
        status: payload.status,
        refundedTotal: Number(payload.refundedTotal || 0),
        reversedPaymentsCount: Number(payload.reversedPaymentsCount || 0),
        restoredUnits: Number(payload.restoredUnits || 0),
        idempotentReplay: Boolean(payload.idempotentReplay),
      },
    },
    NO_STORE
  );
}
