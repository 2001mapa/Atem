import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseOptionalString, parseUuid } from "@/lib/http/validation";
import {
  parseOptionalPaidAt,
  parseRequiredIdempotencyKey,
  validatePaymentAllocations,
} from "@/lib/orders/payments";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

const RPC_ERRORS: Record<string, number> = {
  INVALID_PAYMENT_PARAMS: 400,
  INVALID_PAYMENT_ALLOCATIONS: 400,
  INVALID_ACCOUNT_ID: 400,
  INVALID_PAYMENT_AMOUNT: 400,
  DUPLICATE_PAYMENT_ACCOUNT: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  ACTOR_NOT_IN_ORGANIZATION: 403,
  ACTOR_INACTIVE: 403,
  ORDER_NOT_FOUND: 404,
  ACCOUNT_NOT_FOUND: 404,
  PRODUCT_NOT_FOUND: 404,
  ACCOUNT_INACTIVE: 409,
  PAYMENT_EXCEEDS_BALANCE: 409,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  IDEMPOTENCY_PAYLOAD_CONFLICT: 409,
  ORDER_ALREADY_PAID: 409,
  ORDER_NOT_PAYABLE: 409,
  ORDER_INVALID_TOTAL: 409,
  ORDER_EMPTY: 409,
  RESERVATION_EXPIRED: 409,
  INSUFFICIENT_STOCK: 409,
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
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

  const allocationsResult = validatePaymentAllocations(rawBody.allocations);
  if (!allocationsResult.ok) {
    return NextResponse.json({ error: allocationsResult.code }, { status: 400, ...NO_STORE });
  }

  const paidAtResult = parseOptionalPaidAt(rawBody.paidAt);
  if (!paidAtResult.ok) {
    return NextResponse.json({ error: paidAtResult.code }, { status: 400, ...NO_STORE });
  }

  const noteResult = parseOptionalString(rawBody.note, { max: 500 });
  if (!noteResult.ok) {
    return NextResponse.json({ error: "INVALID_NOTE" }, { status: 400, ...NO_STORE });
  }

  const rawIdempotency = rawBody.idempotencyKey ?? request.headers.get("idempotency-key");
  const idempotencyResult = parseRequiredIdempotencyKey(rawIdempotency);
  if (!idempotencyResult.ok) {
    return NextResponse.json({ error: idempotencyResult.code }, { status: 400, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const { data, error: rpcError } = await admin.rpc("record_order_payments", {
    p_organization_id: identity.organizationId,
    p_order_id: orderId,
    p_actor_id: identity.profileId,
    p_allocations: allocationsResult.allocations,
    p_paid_at: paidAtResult.value,
    p_note: noteResult.value,
    p_idempotency_key: idempotencyResult.value,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `payerr_${crypto.randomUUID().slice(0, 8)}`;
      // Log sanitizado en servidor únicamente (sin montos, referencias, notas, claves ni secretos)
      console.error("[admin/orders/pay] unexpected RPC error", {
        diagnosticId,
        orderId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "ORDER_PAYMENT_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: RPC_ERRORS[code], ...NO_STORE });
  }

  if (!data || typeof data !== "object") {
    return NextResponse.json({ error: "ORDER_PAYMENT_FAILED" }, { status: 500, ...NO_STORE });
  }

  const payload = data as Record<string, unknown>;
  return NextResponse.json(
    {
      result: {
        orderId: payload.orderId,
        orderNumber: Number(payload.orderNumber),
        channel: payload.channel,
        status: payload.status,
        confirmedAt: payload.confirmedAt ?? null,
        orderTotal: Number(payload.orderTotal || 0),
        previousPaid: Number(payload.previousPaid || 0),
        registeredAmount: Number(payload.registeredAmount || 0),
        paidTotal: Number(payload.paidTotal || 0),
        remainingBalance: Number(payload.remainingBalance || 0),
        fullyPaid: Boolean(payload.fullyPaid),
        idempotentReplay: Boolean(payload.idempotentReplay),
        payments: Array.isArray(payload.payments) ? payload.payments : [],
      },
    },
    NO_STORE
  );
}
