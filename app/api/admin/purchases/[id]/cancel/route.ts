import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseOptionalString, parseUuid } from "@/lib/http/validation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

const RPC_ERRORS: Record<string, number> = {
  INVALID_CANCEL_PARAMS: 400,
  ACTOR_NOT_IN_ORGANIZATION: 403,
  ACTOR_INACTIVE: 403,
  OBLIGATION_NOT_FOUND: 404,
  OBLIGATION_NOT_CANCELLABLE: 409,
  OBLIGATION_HAS_ACTIVE_PAYMENTS: 409,
  PURCHASE_HAS_RECEIVED_INVENTORY: 409,
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const { id } = await context.params;
  const purchaseId = parseUuid(id);
  if (!purchaseId) {
    return NextResponse.json({ error: "INVALID_OBLIGATION_ID" }, { status: 400, ...NO_STORE });
  }

  let reason: string | null = null;
  const contentType = request.headers.get("content-type");
  if (contentType) {
    if (!isJsonContentType(contentType)) {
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
    const reasonResult = parseOptionalString(rawBody.reason, { max: 300 });
    if (!reasonResult.ok) {
      return NextResponse.json({ error: "INVALID_CANCEL_REASON" }, { status: 400, ...NO_STORE });
    }
    reason = reasonResult.value;
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const { data, error: rpcError } = await admin.rpc("cancel_supplier_obligation", {
    p_organization_id: identity.organizationId,
    p_purchase_id: purchaseId,
    p_actor_id: identity.profileId,
    p_reason: reason,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `scan_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/purchases/cancel] unexpected RPC error", {
        diagnosticId,
        purchaseId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "OBLIGATION_CANCEL_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: RPC_ERRORS[code], ...NO_STORE });
  }

  return NextResponse.json({ cancelled: data }, NO_STORE);
}
