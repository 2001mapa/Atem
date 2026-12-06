import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { parseOptionalString, parseUuid } from "@/lib/http/validation";
import { MAX_XLSX_BYTES, parseXlsxBuffer } from "@/lib/inventory/xlsx";
import { parseOptionalIsoDate } from "@/lib/suppliers/domain";
import {
  validateInvoiceReceptionWorkbook,
  type ExistingProductSnapshot,
} from "@/lib/suppliers/invoice-reception";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

const RPC_ERRORS: Record<string, number> = {
  INVALID_INVOICE_PARAMS: 400,
  INVALID_INVOICE_NUMBER: 400,
  INVALID_IDEMPOTENCY_KEY: 400,
  INVALID_INVOICE_ITEMS: 400,
  TOO_MANY_INVOICE_ITEMS: 400,
  INVALID_NOTE_LENGTH: 400,
  DUE_DATE_BEFORE_INVOICE_DATE: 400,
  INVALID_SKU: 400,
  DUPLICATE_SKU_IN_INVOICE: 400,
  INVALID_LINE_QUANTITY: 400,
  INVALID_LINE_UNIT_COST: 400,
  INVALID_LINE_PRICE_PARAMS: 400,
  INVOICE_TOTAL_EXCEEDS_LIMIT: 400,
  NEW_PRODUCT_DATA_INCOMPLETE: 400,
  ACTOR_NOT_IN_ORGANIZATION: 403,
  ACTOR_INACTIVE: 403,
  INSUFFICIENT_ROLE: 403,
  SUPPLIER_NOT_FOUND: 404,
  SUPPLIER_INACTIVE: 409,
  DUPLICATE_SUPPLIER_INVOICE: 409,
  IDEMPOTENCY_KEY_CONFLICT: 409,
};

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "INVALID_UPLOAD" }, { status: 400, ...NO_STORE });
  }

  const supplierId = parseUuid(formData.get("supplierId"));
  if (!supplierId) {
    return NextResponse.json({ error: "INVALID_SUPPLIER_ID" }, { status: 400, ...NO_STORE });
  }

  const invoiceRes = parseOptionalString(formData.get("invoiceNumber"), { max: 80 });
  if (!invoiceRes.ok || !invoiceRes.value) {
    return NextResponse.json({ error: "INVALID_INVOICE_NUMBER" }, { status: 400, ...NO_STORE });
  }
  const invoiceNumber = invoiceRes.value;

  const invoiceDateRes = parseOptionalIsoDate(formData.get("invoiceDate"), "INVALID_INVOICE_DATE");
  if (!invoiceDateRes.ok || !invoiceDateRes.value) {
    return NextResponse.json({ error: "INVALID_INVOICE_DATE" }, { status: 400, ...NO_STORE });
  }
  const invoiceDateOnly = invoiceDateRes.value.slice(0, 10);

  const dueAtRaw = formData.get("dueAt");
  let dueAt: string | null = null;
  if (dueAtRaw !== null && dueAtRaw !== undefined && String(dueAtRaw).trim() !== "") {
    const dueRes = parseOptionalIsoDate(dueAtRaw, "INVALID_DUE_DATE");
    if (!dueRes.ok || !dueRes.value) {
      return NextResponse.json({ error: "INVALID_DUE_DATE" }, { status: 400, ...NO_STORE });
    }
    dueAt = dueRes.value;
  }

  const noteRes = parseOptionalString(formData.get("note"), { max: 500 });
  if (!noteRes.ok) {
    return NextResponse.json({ error: "INVALID_NOTE" }, { status: 400, ...NO_STORE });
  }

  const idemRes = parseOptionalString(formData.get("idempotencyKey"), { max: 120 });
  if (!idemRes.ok || !idemRes.value || idemRes.value.length < 8) {
    return NextResponse.json({ error: "INVALID_IDEMPOTENCY_KEY" }, { status: 400, ...NO_STORE });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "FILE_REQUIRED" }, { status: 400, ...NO_STORE });
  }
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    return NextResponse.json({ error: "ONLY_XLSX_ALLOWED" }, { status: 400, ...NO_STORE });
  }
  if (file.size === 0 || file.size > MAX_XLSX_BYTES) {
    return NextResponse.json({ error: "INVALID_FILE_SIZE" }, { status: 400, ...NO_STORE });
  }

  let workbook;
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    workbook = parseXlsxBuffer(buffer);
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "INVALID_XLSX_FORMAT";
    return NextResponse.json(
      { error: code === "XLSX_MACROS_NOT_ALLOWED" ? code : "INVALID_XLSX_FORMAT" },
      { status: 400, ...NO_STORE }
    );
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const { data: productsData, error: productsError } = await admin
    .from("products")
    .select(
      "id, sku, name, description, cost, retail_price, wholesale_price, wholesale_minimum, active, categories(name), inventory_balances(on_hand, reserved, average_cost)"
    )
    .eq("organization_id", identity.organizationId);

  if (productsError) {
    return NextResponse.json({ error: "INVOICE_RECEPTION_QUERY_FAILED" }, { status: 500, ...NO_STORE });
  }

  const existingBySku = new Map<string, ExistingProductSnapshot>();
  for (const row of productsData ?? []) {
    const cat = Array.isArray(row.categories) ? row.categories[0] : row.categories;
    const bal = Array.isArray(row.inventory_balances)
      ? row.inventory_balances[0]
      : row.inventory_balances;
    const sku = String(row.sku).toUpperCase();
    existingBySku.set(sku, {
      id: row.id,
      sku,
      name: row.name,
      category: cat?.name ?? "General",
      description: row.description ?? "",
      cost: Number(row.cost || 0),
      averageCost: Number(bal?.average_cost || 0),
      retailPrice: Number(row.retail_price || 0),
      wholesalePrice: Number(row.wholesale_price || 0),
      wholesaleMinimum: Number(row.wholesale_minimum || 1),
      onHand: Number(bal?.on_hand || 0),
      reserved: Number(bal?.reserved || 0),
      active: Boolean(row.active),
      hasLots: false,
    });
  }

  const preview = validateInvoiceReceptionWorkbook(workbook, existingBySku);
  if (!preview.canConfirm) {
    return NextResponse.json(
      { error: "INVOICE_VALIDATION_FAILED", preview },
      { status: 400, ...NO_STORE }
    );
  }

  const rpcItems = preview.lines.map((line) => ({
    sku: line.sku,
    quantity: line.quantity,
    unitCost: line.unitCost,
    name: line.name,
    category: line.category,
    description: line.description,
    retailPrice: line.retailPrice,
    wholesalePrice: line.wholesalePrice,
    wholesaleMinimum: line.wholesaleMinimum,
    active: line.active,
  }));

  const { data, error: rpcError } = await admin.rpc("receive_supplier_invoice", {
    p_organization_id: identity.organizationId,
    p_actor_id: identity.profileId,
    p_supplier_id: supplierId,
    p_invoice_number: invoiceNumber,
    p_invoice_date: invoiceDateOnly,
    p_due_at: dueAt,
    p_note: noteRes.value,
    p_idempotency_key: idemRes.value,
    p_items: rpcItems,
  });

  if (rpcError) {
    const code = Object.keys(RPC_ERRORS).find((key) => rpcError.message.includes(key));
    if (!code) {
      const diagnosticId = `inv_rec_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/suppliers/invoices/receive] unexpected RPC error", {
        diagnosticId,
        supplierId,
        rpcCode: rpcError.code ?? null,
        rpcMessage: rpcError.message ?? null,
      });
      return NextResponse.json(
        { error: "INVOICE_RECEPTION_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    return NextResponse.json({ error: code }, { status: RPC_ERRORS[code], ...NO_STORE });
  }

  return NextResponse.json({ reception: data }, { status: 201, ...NO_STORE });
}
