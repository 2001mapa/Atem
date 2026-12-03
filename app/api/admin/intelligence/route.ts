import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import {
  buildIntelligenceReport,
  resolveBogotaPeriod,
  type RawIntelligenceAccount,
  type RawIntelligenceCustomer,
  type RawIntelligenceInventoryBalance,
  type RawIntelligenceMovement,
  type RawIntelligenceOrder,
  type RawIntelligenceOrderItem,
  type RawIntelligenceProduct,
  type RawIntelligencePurchase,
  type RawIntelligenceSupplier,
  type RawIntelligenceSupplierPayment,
} from "@/lib/intelligence/metrics";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

export async function GET(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const url = new URL(request.url);
  const periodResult = resolveBogotaPeriod({
    period: url.searchParams.get("period"),
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
  });

  if (!periodResult.ok) {
    return NextResponse.json({ error: periodResult.code }, { status: 400, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const orgId = identity.organizationId;
  const range = periodResult.range;

  // Consultas paralelas de solo lectura, sin N+1 y estrictamente filtradas por organization_id de sesión
  const [
    ordersRes,
    movementsRes,
    accountsRes,
    customersRes,
    productsRes,
    balancesRes,
    suppliersRes,
    purchasesRes,
    supplierPaymentsRes,
  ] = await Promise.all([
    admin
      .from("orders")
      .select(
        "id, order_number, customer_id, customer_name_snapshot, channel, status, subtotal, discount_total, shipping_total, total, confirmed_at, created_at"
      )
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false }),
    admin
      .from("financial_movements")
      .select(
        "id, account_id, direction, source, amount, occurred_at, source_table, source_id, reversal_of"
      )
      .eq("organization_id", orgId)
      .gte("occurred_at", range.startUtcIso)
      .lte("occurred_at", range.endUtcIso)
      .order("occurred_at", { ascending: false }),
    admin
      .from("financial_accounts")
      .select("id, name, account_type, active")
      .eq("organization_id", orgId)
      .order("name", { ascending: true }),
    admin
      .from("customers")
      .select("id, full_name, channel, active, created_at")
      .eq("organization_id", orgId),
    admin
      .from("products")
      .select("id, sku, name, active, track_inventory")
      .eq("organization_id", orgId),
    admin
      .from("inventory_balances")
      .select("product_id, on_hand, reserved")
      .eq("organization_id", orgId),
    admin
      .from("suppliers")
      .select("id, name, active")
      .eq("organization_id", orgId),
    admin
      .from("purchases")
      .select("id, supplier_id, status, total, paid_total, due_at")
      .eq("organization_id", orgId),
    admin
      .from("supplier_payments")
      .select("id, supplier_id, amount, paid_at, status, reversed_at")
      .eq("organization_id", orgId)
      .gte("paid_at", range.startUtcIso)
      .lte("paid_at", range.endUtcIso),
  ]);

  if (
    ordersRes.error ||
    movementsRes.error ||
    accountsRes.error ||
    customersRes.error ||
    productsRes.error ||
    balancesRes.error ||
    suppliersRes.error ||
    purchasesRes.error ||
    supplierPaymentsRes.error
  ) {
    const diagnosticId = `intel_${crypto.randomUUID().slice(0, 8)}`;
    console.error("[admin/intelligence GET] query failed", {
      diagnosticId,
      ordersErr: ordersRes.error?.code ?? null,
      movementsErr: movementsRes.error?.code ?? null,
      accountsErr: accountsRes.error?.code ?? null,
      customersErr: customersRes.error?.code ?? null,
      productsErr: productsRes.error?.code ?? null,
      balancesErr: balancesRes.error?.code ?? null,
      suppliersErr: suppliersRes.error?.code ?? null,
      purchasesErr: purchasesRes.error?.code ?? null,
      supplierPaymentsErr: supplierPaymentsRes.error?.code ?? null,
    });
    return NextResponse.json(
      { error: "INTELLIGENCE_FETCH_FAILED", diagnosticId },
      { status: 500, ...NO_STORE }
    );
  }

  const orders = (ordersRes.data ?? []) as RawIntelligenceOrder[];

  // Solo consulta order_items de los pedidos confirmados (una única query .in(...), sin N+1)
  const confirmedOrderIds = orders
    .filter(
      (o) =>
        o.status === "confirmed" ||
        o.status === "preparing" ||
        o.status === "ready" ||
        o.status === "delivered"
    )
    .map((o) => o.id);

  let orderItems: RawIntelligenceOrderItem[] = [];
  if (confirmedOrderIds.length > 0) {
    const itemsRes = await admin
      .from("order_items")
      .select(
        "order_id, product_id, sku_snapshot, name_snapshot, quantity, unit_price, unit_cost_snapshot, line_total"
      )
      .in("order_id", confirmedOrderIds);

    if (itemsRes.error) {
      const diagnosticId = `intel_items_${crypto.randomUUID().slice(0, 8)}`;
      console.error("[admin/intelligence GET] order_items query failed", {
        diagnosticId,
        code: itemsRes.error.code ?? null,
      });
      return NextResponse.json(
        { error: "INTELLIGENCE_FETCH_FAILED", diagnosticId },
        { status: 500, ...NO_STORE }
      );
    }
    orderItems = (itemsRes.data ?? []) as RawIntelligenceOrderItem[];
  }

  const report = buildIntelligenceReport({
    period: range,
    orders,
    orderItems,
    movements: (movementsRes.data ?? []) as RawIntelligenceMovement[],
    accounts: (accountsRes.data ?? []) as RawIntelligenceAccount[],
    customers: (customersRes.data ?? []) as RawIntelligenceCustomer[],
    products: (productsRes.data ?? []) as RawIntelligenceProduct[],
    inventoryBalances: (balancesRes.data ?? []) as RawIntelligenceInventoryBalance[],
    suppliers: (suppliersRes.data ?? []) as RawIntelligenceSupplier[],
    purchases: (purchasesRes.data ?? []) as RawIntelligencePurchase[],
    supplierPayments: (supplierPaymentsRes.data ?? []) as RawIntelligenceSupplierPayment[],
  });

  return NextResponse.json(report, NO_STORE);
}
