import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseRequiredString, parseUuid } from "@/lib/http/validation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

const RPC_ERRORS: Record<string, number> = {
  INVALID_REVERSAL_PARAMS: 400,
  REVERSAL_REASON_REQUIRED: 400,
  ACTOR_NOT_IN_ORGANIZATION: 403,
  ACTOR_INACTIVE: 403,
  OBLIGATION_NOT_FOUND: 404,
  PAYMENT_NOT_FOUND: 404,
  PAYMENT_ALREADY_REVERSED: 409,
  PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND: 409,
  OBLIGATION_NOT_PAYABLE: 409,
};

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; paymentId: string }> }
) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const { id, paymentId: rawPaymentId } = await context.params;
  const purchaseId = parseUuid(id);
  if (!purchaseId) {
    return NextResponse.json({ error: "INVALID_OBLIGATION_ID" }, { status: 400, ...NO_STORE });
  }
  const paymentId = parseUuid(rawPaymentId);
  if (!paymentId) {
    return NextResponse.json({ error: "INVALID_PAYMENT_ID" }, { status: 400, ...NO_STORE });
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

  const reasonResult = parseRequiredString(rawBody.reason, { min: 3, max: 300 });
  if (!reasonResult.ok) {
    return NextResponse.json({ error: "REVERSAL_REASON_REQUIRED" }, { status: 400, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const { data, error: rpcError } = await admin.rpc("reverse_supplier_payment", {
    p_organization_id: identity.organizationId,
    p_purchase_id: purchaseId,
    p_payment_id: paymentId,
    p_actor_id: identity.profileId,
    p_reason: reasonResult.value,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `srev_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/purchases/payments/reverse] unexpected RPC error", {
        diagnosticId,
        purchaseId,
        paymentId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "SUPPLIER_PAYMENT_REVERSAL_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: RPC_ERRORS[code], ...NO_STORE });
  }

  if (!data || typeof data !== "object") {
    return NextResponse.json(
      { error: "SUPPLIER_PAYMENT_REVERSAL_FAILED" },
      { status: 500, ...NO_STORE }
    );
  }

  const payload = data as Record<string, unknown>;
  return NextResponse.json(
    {
      reversal: {
        purchaseId: payload.purchaseId,
        paymentId: payload.paymentId,
        obligationTotal: Number(payload.obligationTotal || 0),
        paidTotal: Number(payload.paidTotal || 0),
        remainingBalance: Number(payload.remainingBalance || 0),
        reversedAt: payload.reversedAt,
        reversalReason: payload.reversalReason,
      },
    },
    NO_STORE
  );
}
