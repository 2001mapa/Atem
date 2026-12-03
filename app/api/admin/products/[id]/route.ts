import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseUuid } from "@/lib/http/validation";
import { validateSingleProductInput } from "@/lib/inventory/import-validator";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const RPC_ERRORS: Record<string, number> = {
  PRODUCT_NOT_FOUND: 404,
  INVALID_SKU: 400,
  INVALID_PRODUCT_NAME: 400,
  INVALID_PRODUCT_DESCRIPTION: 400,
  INVALID_CATEGORY: 400,
  INVALID_COST: 400,
  INVALID_RETAIL_PRICE: 400,
  INVALID_WHOLESALE_PRICE: 400,
  INVALID_WHOLESALE_MINIMUM: 400,
  INVALID_TIERS: 400,
  DUPLICATE_TIER_QUANTITY: 400,
  INVALID_TIER_PRICE_ORDER: 400,
};

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  const { id } = await context.params;
  const productId = parseUuid(id);
  if (!productId) {
    return NextResponse.json({ error: "INVALID_PRODUCT_ID" }, { status: 400 });
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  if (!isPlainObject(rawBody)) {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  // En edición nunca se sobrescribe el inventario actual con stock_inicial.
  const validated = validateSingleProductInput({
    sku: rawBody.sku,
    name: rawBody.name,
    description: rawBody.description,
    category: rawBody.category,
    cost: rawBody.cost,
    retailPrice: rawBody.retailPrice,
    wholesalePrice: rawBody.wholesalePrice,
    wholesaleMinimum: rawBody.wholesaleMinimum,
    initialStock: 0,
    imageUrl: rawBody.imageUrl,
    active: rawBody.active,
    tiers: rawBody.tiers,
    isEdit: true,
  });

  if (!validated.ok) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: validated.error, fieldErrors: validated.fieldErrors },
      { status: 400 }
    );
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const item = validated.item;
  const { data, error: rpcError } = await admin.rpc("upsert_admin_product", {
    p_organization_id: identity.organizationId,
    p_actor_id: identity.profileId,
    p_product_id: productId,
    p_sku: item.sku,
    p_name: item.name,
    p_description: item.description,
    p_category_name: item.category,
    p_cost: item.cost,
    p_retail_price: item.retailPrice,
    p_wholesale_price: item.wholesalePrice,
    p_wholesale_minimum: item.wholesaleMinimum,
    p_initial_stock: 0,
    p_image_url: item.imageUrl,
    p_active: item.active,
    p_tiers: item.tiers,
    p_allow_update_by_sku: false,
    p_movement_note: "Actualización",
  });

  if (rpcError) {
    if (rpcError.code === "23505") {
      return NextResponse.json({ error: "PRODUCT_SKU_EXISTS" }, { status: 409 });
    }
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    return NextResponse.json(
      { error: code ?? "PRODUCT_UPDATE_FAILED" },
      { status: code ? RPC_ERRORS[code] : 500 }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  return NextResponse.json({
    product: {
      id: row?.product_id ?? productId,
      sku: row?.sku ?? item.sku,
      updated: true,
    },
  });
}
