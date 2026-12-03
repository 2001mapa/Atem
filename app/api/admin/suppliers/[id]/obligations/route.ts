import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseOptionalString, parseUuid } from "@/lib/http/validation";
import { parseOptionalIsoDate, parsePositiveNumber } from "@/lib/suppliers/domain";
import { loadSuppliersWorkspace } from "@/lib/suppliers/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

const OBLIGATION_RPC_ERRORS: Record<string, number> = {
  INVALID_OBLIGATION_PARAMS: 400,
  INVALID_OBLIGATION_TOTAL: 400,
  ACTOR_NOT_IN_ORGANIZATION: 403,
  ACTOR_INACTIVE: 403,
  SUPPLIER_NOT_FOUND: 404,
  SUPPLIER_INACTIVE: 409,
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

  return NextResponse.json({ obligations: supplier.obligations }, NO_STORE);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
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

  const totalResult = parsePositiveNumber(rawBody.total);
  if (!totalResult.ok) {
    return NextResponse.json({ error: "INVALID_OBLIGATION_TOTAL" }, { status: 400, ...NO_STORE });
  }

  const purchasedAtResult = parseOptionalIsoDate(rawBody.purchasedAt, "INVALID_PURCHASED_AT");
  if (!purchasedAtResult.ok) {
    return NextResponse.json({ error: purchasedAtResult.code }, { status: 400, ...NO_STORE });
  }

  const dueAtResult = parseOptionalIsoDate(rawBody.dueAt, "INVALID_DUE_AT");
  if (!dueAtResult.ok) {
    return NextResponse.json({ error: dueAtResult.code }, { status: 400, ...NO_STORE });
  }

  const noteResult = parseOptionalString(rawBody.note, { max: 500 });
  if (!noteResult.ok) {
    return NextResponse.json({ error: "INVALID_NOTE" }, { status: 400, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const { data, error: rpcError } = await admin.rpc("create_supplier_obligation", {
    p_organization_id: identity.organizationId,
    p_actor_id: identity.profileId,
    p_supplier_id: supplierId,
    p_total: totalResult.value,
    p_purchased_at: purchasedAtResult.value,
    p_due_at: dueAtResult.value,
    p_note: noteResult.value,
  });

  if (rpcError) {
    const code = Object.keys(OBLIGATION_RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `obl_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/suppliers/obligations POST] unexpected RPC error", {
        diagnosticId,
        supplierId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "OBLIGATION_CREATE_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: OBLIGATION_RPC_ERRORS[code], ...NO_STORE });
  }

  return NextResponse.json({ obligation: data }, { status: 201, ...NO_STORE });
}
