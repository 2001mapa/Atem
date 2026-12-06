import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { parseOptionalString, parseUuid } from "@/lib/http/validation";
import { MAX_XLSX_BYTES, parseXlsxBuffer } from "@/lib/inventory/xlsx";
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

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    Boolean(error.message?.includes("does not exist")) ||
    Boolean(error.message?.includes("Could not find the"))
  );
}

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "INVALID_UPLOAD" }, { status: 400, ...NO_STORE });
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

  const rawSupplierId = formData.get("supplierId");
  const supplierId = typeof rawSupplierId === "string" ? parseUuid(rawSupplierId) : null;
  if (rawSupplierId && !supplierId) {
    return NextResponse.json({ error: "INVALID_SUPPLIER_ID" }, { status: 400, ...NO_STORE });
  }

  const invoiceRes = parseOptionalString(formData.get("invoiceNumber"), { max: 80 });
  const invoiceNumber = invoiceRes.ok ? invoiceRes.value : null;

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

  const [{ data: productsData, error: productsError }, { data: lotRows, error: lotsError }] =
    await Promise.all([
      admin
        .from("products")
        .select(
          "id, sku, name, description, cost, retail_price, wholesale_price, wholesale_minimum, active, categories(name), inventory_balances(on_hand, reserved, average_cost)"
        )
        .eq("organization_id", identity.organizationId),
      admin
        .from("inventory_lots")
        .select("product_id")
        .eq("organization_id", identity.organizationId),
    ]);

  if (productsError) {
    return NextResponse.json({ error: "PREVIEW_QUERY_FAILED" }, { status: 500, ...NO_STORE });
  }

  const productIdsWithLots = new Set<string>(
    !lotsError && Array.isArray(lotRows)
      ? lotRows.map((l) => String(l.product_id))
      : []
  );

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
      hasLots: productIdsWithLots.has(row.id),
    });
  }

  let duplicateInvoice = false;
  if (supplierId && invoiceNumber) {
    const { data: dupRows, error: dupErr } = await admin
      .from("purchases")
      .select("id, invoice_number, status")
      .eq("organization_id", identity.organizationId)
      .eq("supplier_id", supplierId)
      .neq("status", "cancelled")
      .not("invoice_number", "is", null);

    if (!dupErr && Array.isArray(dupRows)) {
      const targetNorm = invoiceNumber.trim().toLowerCase();
      duplicateInvoice = dupRows.some(
        (r) => String(r.invoice_number ?? "").trim().toLowerCase() === targetNorm
      );
    } else if (dupErr && !isMissingColumnError(dupErr)) {
      return NextResponse.json({ error: "PREVIEW_QUERY_FAILED" }, { status: 500, ...NO_STORE });
    }
  }

  const preview = validateInvoiceReceptionWorkbook(workbook, existingBySku);
  if (duplicateInvoice) {
    preview.errors.unshift({
      sheet: "Archivo",
      row: 1,
      sku: null,
      message: `Ya existe una factura activa con el número "${invoiceNumber}" para este proveedor.`,
    });
    preview.canConfirm = false;
  }

  return NextResponse.json({ preview, duplicateInvoice }, NO_STORE);
}
