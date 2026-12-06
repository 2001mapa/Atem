import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject } from "@/lib/http/validation";
import { validateSingleProductInput } from "@/lib/inventory/import-validator";
import { computeInventorySummary } from "@/lib/inventory/valuation";
import {
  computeProductLotOriginSummary,
  type RawLotOriginEntry,
} from "@/lib/suppliers/invoice-reception";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const RPC_ERRORS: Record<string, number> = {
  INVALID_PRODUCT_PARAMS: 400,
  INVALID_SKU: 400,
  INVALID_PRODUCT_NAME: 400,
  INVALID_PRODUCT_DESCRIPTION: 400,
  INVALID_CATEGORY: 400,
  INVALID_COST: 400,
  INVALID_RETAIL_PRICE: 400,
  INVALID_WHOLESALE_PRICE: 400,
  INVALID_WHOLESALE_MINIMUM: 400,
  INVALID_INITIAL_STOCK: 400,
  INVALID_TIERS: 400,
  INVALID_TIER_QUANTITY: 400,
  INVALID_TIER_PRICE: 400,
  DUPLICATE_TIER_QUANTITY: 400,
  INVALID_TIER_PRICE_ORDER: 400,
  PRODUCT_SKU_EXISTS: 409,
};

export async function GET() {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  // Libera reservas vencidas antes de reportar disponible real.
  await admin
    .rpc("release_expired_inventory_reservations", {
      p_organization_id: identity.organizationId,
    })
    .then(
      () => undefined,
      () => undefined
    );

  const [productsRes, categoriesRes, lotsRes] = await Promise.all([
    admin
      .from("products")
      .select(
        "id, sku, name, description, image_url, cost, retail_price, wholesale_price, wholesale_minimum, track_inventory, active, created_at, updated_at, categories(id, name), inventory_balances(on_hand, reserved), product_price_tiers(channel, minimum_quantity, unit_price)"
      )
      .eq("organization_id", identity.organizationId)
      .order("created_at", { ascending: false }),
    admin
      .from("categories")
      .select("id, name, slug")
      .eq("organization_id", identity.organizationId)
      .eq("active", true)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
    admin
      .from("inventory_lots")
      .select(
        "id, product_id, lot_code, initial_quantity, remaining_quantity, unit_cost, received_at, purchases(id, invoice_number, invoice_date, purchased_at, suppliers(id, name))"
      )
      .eq("organization_id", identity.organizationId)
      .order("received_at", { ascending: false }),
  ]);

  if (productsRes.error || categoriesRes.error) {
    return NextResponse.json({ error: "PRODUCTS_QUERY_FAILED" }, { status: 500 });
  }

  const lotsByProduct = new Map<string, RawLotOriginEntry[]>();

  if (!lotsRes.error && Array.isArray(lotsRes.data)) {
    for (const lot of lotsRes.data) {
      const purchase = Array.isArray(lot.purchases) ? lot.purchases[0] : lot.purchases;
      const supplier = purchase
        ? Array.isArray(purchase.suppliers)
          ? purchase.suppliers[0]
          : purchase.suppliers
        : null;
      const list = lotsByProduct.get(lot.product_id) ?? [];
      list.push({
        id: lot.id,
        lotCode: lot.lot_code,
        supplierName: supplier?.name ?? null,
        invoiceNumber: purchase?.invoice_number ?? null,
        receivedAt: lot.received_at,
        initialQuantity: Number(lot.initial_quantity || 0),
        remainingQuantity: Number(lot.remaining_quantity || 0),
        unitCost: Number(lot.unit_cost || 0),
      });
      lotsByProduct.set(lot.product_id, list);
    }
  }

  const valuationInputs: Array<{
    active: boolean;
    trackInventory: boolean;
    onHand: number;
    reserved: number;
    cost: number;
    retailPrice: number;
    wholesalePrice: number;
  }> = [];

  const products = (productsRes.data ?? []).map((row) => {
    const category = Array.isArray(row.categories) ? row.categories[0] : row.categories;
    const balance = Array.isArray(row.inventory_balances)
      ? row.inventory_balances[0]
      : row.inventory_balances;
    const onHand = balance?.on_hand ?? 0;
    const reserved = balance?.reserved ?? 0;
    const available = Math.max(0, onHand - reserved);
    const cost = Number(row.cost || 0);
    const retailPrice = Number(row.retail_price || 0);
    const wholesalePrice = Number(row.wholesale_price || 0);
    const trackInventory = row.track_inventory !== false;

    valuationInputs.push({
      active: Boolean(row.active),
      trackInventory,
      onHand,
      reserved,
      cost,
      retailPrice,
      wholesalePrice,
    });

    const rawTiers = Array.isArray(row.product_price_tiers) ? row.product_price_tiers : [];
    const tiers = rawTiers
      .filter((t) => t.channel === "wholesale")
      .sort((a, b) => a.minimum_quantity - b.minimum_quantity)
      .map((t) => ({
        minimumQuantity: t.minimum_quantity,
        unitPrice: Number(t.unit_price || 0),
      }));

    const lotSummary = computeProductLotOriginSummary(onHand, lotsByProduct.get(row.id) ?? []);

    return {
      id: row.id,
      sku: row.sku,
      name: row.name,
      description: row.description ?? "",
      category: category?.name ?? "General",
      imageUrl: row.image_url ?? null,
      cost,
      retailPrice,
      wholesalePrice,
      wholesaleMinimum: row.wholesale_minimum,
      onHand,
      reserved,
      available,
      active: row.active,
      tiers,
      lots: lotSummary.lots,
      untrackedLegacyUnits: lotSummary.untrackedLegacyUnits,
      hasLotOverflowAnomaly: lotSummary.hasLotOverflowAnomaly,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const summary = computeInventorySummary(valuationInputs);

  return NextResponse.json(
    {
      products,
      categories: (categoriesRes.data ?? []).map((c) => c.name),
      summary,
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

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

  const validated = validateSingleProductInput({
    sku: rawBody.sku,
    name: rawBody.name,
    description: rawBody.description,
    category: rawBody.category,
    cost: rawBody.cost,
    retailPrice: rawBody.retailPrice,
    wholesalePrice: rawBody.wholesalePrice,
    wholesaleMinimum: rawBody.wholesaleMinimum,
    initialStock: rawBody.initialStock,
    imageUrl: rawBody.imageUrl,
    active: rawBody.active,
    tiers: rawBody.tiers,
    isEdit: false,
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
    p_product_id: null,
    p_sku: item.sku,
    p_name: item.name,
    p_description: item.description,
    p_category_name: item.category,
    p_cost: item.cost,
    p_retail_price: item.retailPrice,
    p_wholesale_price: item.wholesalePrice,
    p_wholesale_minimum: item.wholesaleMinimum,
    p_initial_stock: item.initialStock,
    p_image_url: item.imageUrl,
    p_active: item.active,
    p_tiers: item.tiers,
    p_allow_update_by_sku: false,
    p_movement_note: "Carga inicial",
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    return NextResponse.json(
      { error: code ?? "PRODUCT_SAVE_FAILED" },
      { status: code ? RPC_ERRORS[code] : 500 }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  return NextResponse.json(
    {
      product: {
        id: row?.product_id,
        sku: row?.sku ?? item.sku,
        created: Boolean(row?.created),
      },
    },
    { status: 201 }
  );
}
