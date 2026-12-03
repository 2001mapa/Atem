import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { validateWorkbookImport } from "@/lib/inventory/import-validator";
import { MAX_XLSX_BYTES, parseXlsxBuffer } from "@/lib/inventory/xlsx";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "INVALID_UPLOAD" }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "FILE_REQUIRED" }, { status: 400 });
  }
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    return NextResponse.json({ error: "ONLY_XLSX_ALLOWED" }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_XLSX_BYTES) {
    return NextResponse.json({ error: "INVALID_FILE_SIZE" }, { status: 400 });
  }

  let workbook;
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    workbook = parseXlsxBuffer(buffer);
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "INVALID_XLSX_FORMAT";
    return NextResponse.json(
      { error: code === "XLSX_MACROS_NOT_ALLOWED" ? code : "INVALID_XLSX_FORMAT" },
      { status: 400 }
    );
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data: existingRows, error: queryError } = await admin
    .from("products")
    .select("sku")
    .eq("organization_id", identity.organizationId);

  if (queryError) {
    return NextResponse.json({ error: "PREVIEW_QUERY_FAILED" }, { status: 500 });
  }

  const existingSkus = new Set((existingRows ?? []).map((row) => String(row.sku).toUpperCase()));
  const preview = validateWorkbookImport(workbook, existingSkus);

  return NextResponse.json(
    {
      preview: {
        totalRows: preview.totalRows,
        validProducts: preview.validProducts,
        newCount: preview.newCount,
        updateCount: preview.updateCount,
        errorRowsCount: preview.errorRowsCount,
        validTiersCount: preview.validTiersCount,
        errors: preview.errors,
        warnings: preview.warnings,
        canImport: preview.errors.length === 0 && preview.items.length > 0,
      },
    },
    { headers: { "cache-control": "no-store" } }
  );
}
