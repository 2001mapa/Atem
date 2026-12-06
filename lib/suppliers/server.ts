import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildSuppliersOverview,
  type RawPurchaseItemRow,
  type RawPurchaseRow,
  type RawSupplierPaymentRow,
  type RawSupplierRow,
  type SupplierSummaryItem,
  type SuppliersKpiSummary,
} from "@/lib/suppliers/domain";

export interface FinancialAccountOption {
  id: string;
  name: string;
  accountType: string;
  active: boolean;
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    Boolean(error.message?.includes("does not exist")) ||
    Boolean(error.message?.includes("Could not find the"))
  );
}

export async function loadSuppliersWorkspace(
  admin: SupabaseClient,
  organizationId: string,
  options?: { supplierId?: string; includeInactive?: boolean }
): Promise<
  | {
      ok: true;
      suppliers: SupplierSummaryItem[];
      kpis: SuppliersKpiSummary;
      accounts: FinancialAccountOption[];
    }
  | { ok: false; error: string }
> {
  // 1. Suppliers
  let suppliersQuery = admin
    .from("suppliers")
    .select(
      "id, name, contact_name, phone, credit_limit, payment_terms_days, active, created_at, updated_at"
    )
    .eq("organization_id", organizationId)
    .order("active", { ascending: false })
    .order("name", { ascending: true });

  if (options?.supplierId) {
    suppliersQuery = suppliersQuery.eq("id", options.supplierId);
  }
  if (options?.includeInactive === false) {
    suppliersQuery = suppliersQuery.eq("active", true);
  }

  let { data: suppliersData, error: suppliersError } = await suppliersQuery;
  if (isMissingColumnError(suppliersError)) {
    let fallback = admin
      .from("suppliers")
      .select("id, name, contact_name, phone, credit_limit, payment_terms_days, active, created_at")
      .eq("organization_id", organizationId)
      .order("active", { ascending: false })
      .order("name", { ascending: true });
    if (options?.supplierId) fallback = fallback.eq("id", options.supplierId);
    if (options?.includeInactive === false) fallback = fallback.eq("active", true);
    const res = await fallback;
    suppliersData = res.data as typeof suppliersData;
    suppliersError = res.error;
  }

  if (suppliersError) {
    return { ok: false, error: "SUPPLIERS_FETCH_FAILED" };
  }

  const supplierRows = (suppliersData ?? []) as RawSupplierRow[];

  // 2. Financial accounts (active accounts for payment forms + all names for history)
  const { data: accountsData, error: accountsError } = await admin
    .from("financial_accounts")
    .select("id, name, account_type, active")
    .eq("organization_id", organizationId)
    .order("name", { ascending: true });

  if (accountsError) {
    return { ok: false, error: "ACCOUNTS_FETCH_FAILED" };
  }

  const allAccounts: FinancialAccountOption[] = (
    (accountsData ?? []) as Array<{
      id: string;
      name: string;
      account_type: string;
      active: boolean;
    }>
  ).map((acc) => ({
    id: acc.id,
    name: acc.name,
    accountType: acc.account_type,
    active: acc.active,
  }));
  const accountNames: Record<string, string> = {};
  for (const acc of allAccounts) {
    accountNames[acc.id] = acc.name;
  }

  // 3. Purchases / obligations
  let purchasesQuery = admin
    .from("purchases")
    .select(
      "id, supplier_id, status, total, paid_total, purchased_at, due_at, note, invoice_number, invoice_date, received_at, created_at, updated_at, cancelled_at, cancel_reason"
    )
    .eq("organization_id", organizationId)
    .order("purchased_at", { ascending: false });

  if (options?.supplierId) {
    purchasesQuery = purchasesQuery.eq("supplier_id", options.supplierId);
  }

  let { data: purchasesData, error: purchasesError } = await purchasesQuery;
  if (isMissingColumnError(purchasesError)) {
    let fallback = admin
      .from("purchases")
      .select("id, supplier_id, status, total, paid_total, purchased_at, due_at, note, created_at")
      .eq("organization_id", organizationId)
      .order("purchased_at", { ascending: false });
    if (options?.supplierId) fallback = fallback.eq("supplier_id", options.supplierId);
    const res = await fallback;
    purchasesData = res.data as typeof purchasesData;
    purchasesError = res.error;
  }

  if (purchasesError) {
    return { ok: false, error: "PURCHASES_FETCH_FAILED" };
  }

  const purchaseRows = (purchasesData ?? []) as RawPurchaseRow[];

  // 4. Supplier payments
  let paymentsQuery = admin
    .from("supplier_payments")
    .select(
      "id, purchase_id, supplier_id, account_id, amount, paid_at, reference, note, status, reversed_at, reversal_reason, created_at"
    )
    .eq("organization_id", organizationId)
    .order("paid_at", { ascending: false });

  if (options?.supplierId) {
    paymentsQuery = paymentsQuery.eq("supplier_id", options.supplierId);
  }

  let { data: paymentsData, error: paymentsError } = await paymentsQuery;
  if (isMissingColumnError(paymentsError)) {
    let fallback = admin
      .from("supplier_payments")
      .select("id, purchase_id, supplier_id, account_id, amount, paid_at, note, created_at")
      .eq("organization_id", organizationId)
      .order("paid_at", { ascending: false });
    if (options?.supplierId) fallback = fallback.eq("supplier_id", options.supplierId);
    const res = await fallback;
    paymentsData = res.data as typeof paymentsData;
    paymentsError = res.error;
  }

  if (paymentsError) {
    return { ok: false, error: "SUPPLIER_PAYMENTS_FETCH_FAILED" };
  }

  const paymentRows = (paymentsData ?? []) as RawSupplierPaymentRow[];

  // 5. Purchase items (trazabilidad de facturas; fallback seguro si migración 023 aún no se ejecuta)
  let purchaseItemRows: RawPurchaseItemRow[] = [];
  if (purchaseRows.length > 0) {
    const purchaseIds = purchaseRows.map((p) => p.id);
    const { data: itemsData, error: itemsError } = await admin
      .from("purchase_items")
      .select("id, purchase_id, product_id, sku_snapshot, name_snapshot, quantity, unit_cost, line_total")
      .eq("organization_id", organizationId)
      .in("purchase_id", purchaseIds)
      .order("created_at", { ascending: true });

    if (!itemsError && Array.isArray(itemsData)) {
      purchaseItemRows = itemsData as RawPurchaseItemRow[];
    }
  }

  const overview = buildSuppliersOverview({
    suppliers: supplierRows,
    purchases: purchaseRows,
    purchaseItems: purchaseItemRows,
    payments: paymentRows,
    accountNames,
  });

  return {
    ok: true,
    suppliers: overview.suppliers,
    kpis: overview.kpis,
    accounts: allAccounts.filter((acc) => acc.active),
  };
}
