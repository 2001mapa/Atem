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
    return NextResponse.json({ error: "IMPORT_QUERY_FAILED" }, { status: 500 });
  }

  const existingSkus = new Set((existingRows ?? []).map((row) => String(row.sku).toUpperCase()));
  // Revalida completamente en servidor antes de ejecutar la transacción.
  const validated = validateWorkbookImport(workbook, existingSkus);

  if (validated.errors.length > 0 || validated.items.length === 0) {
    return NextResponse.json(
      {
        error: "IMPORT_VALIDATION_FAILED",
        preview: {
          totalRows: validated.totalRows,
          validProducts: validated.validProducts,
          newCount: validated.newCount,
          updateCount: validated.updateCount,
          errorRowsCount: validated.errorRowsCount,
          validTiersCount: validated.validTiersCount,
          errors: validated.errors,
          warnings: validated.warnings,
          canImport: false,
        },
      },
      { status: 400 }
    );
  }

  const { data, error: rpcError } = await admin.rpc("bulk_import_admin_products", {
    p_organization_id: identity.organizationId,
    p_actor_id: identity.profileId,
    p_items: validated.items,
  });

  if (rpcError) {
    return NextResponse.json({ error: "BULK_IMPORT_FAILED" }, { status: 500 });
  }

  const row = Array.isArray(data) ? data[0] : data;
  return NextResponse.json(
    {
      result: {
        totalCount: Number(row?.total_count ?? validated.items.length),
        createdCount: Number(row?.created_count ?? validated.newCount),
        updatedCount: Number(row?.updated_count ?? validated.updateCount),
        tiersCount: Number(row?.tiers_count ?? validated.validTiersCount),
      },
    },
    { status: 201 }
  );
}
