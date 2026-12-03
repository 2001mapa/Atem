import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import {
  isPlainObject,
  parseOptionalString,
  parseRequiredString,
  parseUuid,
} from "@/lib/http/validation";
import { parseNonNegativeNumber, parsePaymentTermsDays } from "@/lib/suppliers/domain";
import { loadSuppliersWorkspace } from "@/lib/suppliers/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

const UPSERT_RPC_ERRORS: Record<string, number> = {
  INVALID_SUPPLIER_PARAMS: 400,
  SUPPLIER_NAME_REQUIRED: 400,
  INVALID_CREDIT_LIMIT: 400,
  INVALID_PAYMENT_TERMS: 400,
  ACTOR_NOT_IN_ORGANIZATION: 403,
  ACTOR_INACTIVE: 403,
  SUPPLIER_NOT_FOUND: 404,
  SUPPLIER_NAME_DUPLICATE: 409,
};

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const { id } = await context.params;
  const supplierId = parseUuid(id);
  if (!supplierId) {
    return NextResponse.json({ error: "INVALID_SUPPLIER_ID" }, { status: 400, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const workspace = await loadSuppliersWorkspace(admin, identity.organizationId, {
    supplierId,
  });

  if (!workspace.ok) {
    return NextResponse.json({ error: workspace.error }, { status: 500, ...NO_STORE });
  }

  const supplier = workspace.suppliers[0] ?? null;
  if (!supplier) {
    return NextResponse.json({ error: "SUPPLIER_NOT_FOUND" }, { status: 404, ...NO_STORE });
  }

  return NextResponse.json(
    {
      supplier,
      accounts: workspace.accounts,
    },
    NO_STORE
  );
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const { id } = await context.params;
  const supplierId = parseUuid(id);
  if (!supplierId) {
    return NextResponse.json({ error: "INVALID_SUPPLIER_ID" }, { status: 400, ...NO_STORE });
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

  const nameResult = parseRequiredString(rawBody.name, { min: 2, max: 140 });
  if (!nameResult.ok) {
    return NextResponse.json({ error: "SUPPLIER_NAME_REQUIRED" }, { status: 400, ...NO_STORE });
  }

  const contactResult = parseOptionalString(rawBody.contactName, { max: 140 });
  if (!contactResult.ok) {
    return NextResponse.json({ error: "INVALID_CONTACT_NAME" }, { status: 400, ...NO_STORE });
  }

  const phoneResult = parseOptionalString(rawBody.phone, { max: 40 });
  if (!phoneResult.ok) {
    return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400, ...NO_STORE });
  }

  const creditResult = parseNonNegativeNumber(rawBody.creditLimit, 0);
  if (!creditResult.ok) {
    return NextResponse.json({ error: "INVALID_CREDIT_LIMIT" }, { status: 400, ...NO_STORE });
  }

  const termsResult = parsePaymentTermsDays(rawBody.paymentTermsDays, 0);
  if (!termsResult.ok) {
    return NextResponse.json({ error: "INVALID_PAYMENT_TERMS" }, { status: 400, ...NO_STORE });
  }

  if (rawBody.active !== undefined && typeof rawBody.active !== "boolean") {
    return NextResponse.json({ error: "INVALID_ACTIVE_FLAG" }, { status: 400, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const { data, error: rpcError } = await admin.rpc("upsert_admin_supplier", {
    p_organization_id: identity.organizationId,
    p_actor_id: identity.profileId,
    p_supplier_id: supplierId,
    p_name: nameResult.value,
    p_contact_name: contactResult.value,
    p_phone: phoneResult.value,
    p_credit_limit: creditResult.value,
    p_payment_terms_days: termsResult.value,
    p_active: rawBody.active ?? null,
  });

  if (rpcError) {
    const code = Object.keys(UPSERT_RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `supupd_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/suppliers PATCH] unexpected RPC error", {
        diagnosticId,
        supplierId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "SUPPLIER_UPDATE_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: UPSERT_RPC_ERRORS[code], ...NO_STORE });
  }

  return NextResponse.json({ supplier: data }, NO_STORE);
}
