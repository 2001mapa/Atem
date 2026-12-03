import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseOptionalString, parseUuid } from "@/lib/http/validation";
import {
  parseOptionalIsoDate,
  parseRequiredIdempotencyKey,
  validateSupplierAllocations,
} from "@/lib/suppliers/domain";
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
  OBLIGATION_NOT_FOUND: 404,
  ACCOUNT_NOT_FOUND: 404,
  ACCOUNT_INACTIVE: 409,
  PAYMENT_EXCEEDS_BALANCE: 409,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  IDEMPOTENCY_PAYLOAD_CONFLICT: 409,
  OBLIGATION_ALREADY_PAID: 409,
  OBLIGATION_NOT_PAYABLE: 409,
  INVALID_OBLIGATION_TOTAL: 409,
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const { id } = await context.params;
  const purchaseId = parseUuid(id);
  if (!purchaseId) {
    return NextResponse.json({ error: "INVALID_OBLIGATION_ID" }, { status: 400, ...NO_STORE });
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

  const allocationsResult = validateSupplierAllocations(rawBody.allocations);
  if (!allocationsResult.ok) {
    return NextResponse.json({ error: allocationsResult.code }, { status: 400, ...NO_STORE });
  }

  const paidAtResult = parseOptionalIsoDate(rawBody.paidAt, "INVALID_PAID_AT");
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

  const { data, error: rpcError } = await admin.rpc("record_supplier_payments", {
    p_organization_id: identity.organizationId,
    p_purchase_id: purchaseId,
    p_actor_id: identity.profileId,
    p_allocations: allocationsResult.allocations,
    p_paid_at: paidAtResult.value,
    p_note: noteResult.value,
    p_idempotency_key: idempotencyResult.value,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `spay_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/purchases/pay] unexpected RPC error", {
        diagnosticId,
        purchaseId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "SUPPLIER_PAYMENT_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: RPC_ERRORS[code], ...NO_STORE });
  }

  if (!data || typeof data !== "object") {
    return NextResponse.json({ error: "SUPPLIER_PAYMENT_FAILED" }, { status: 500, ...NO_STORE });
  }

  const payload = data as Record<string, unknown>;
  return NextResponse.json(
    {
      result: {
        purchaseId: payload.purchaseId,
        supplierId: payload.supplierId,
        status: payload.status,
        obligationTotal: Number(payload.obligationTotal || 0),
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
