import { NextResponse } from "next/server";
import {
  buildAdminAlerts,
  type AlertInventoryBalanceRow,
  type AlertOrderPaymentRow,
  type AlertOrderRow,
  type AlertProductRow,
  type AlertPurchaseRow,
  type AlertReservationRow,
  type AlertSupplierRow,
} from "@/lib/alerts/engine";
import { requireAdmin } from "@/lib/auth/admin";
import { getEmailNotificationStatus } from "@/lib/notifications/email";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

export async function GET() {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const orgId = identity.organizationId;

  const [
    ordersRes,
    orderPaymentsRes,
    reservationsRes,
    productsRes,
    balancesRes,
    suppliersRes,
    purchasesRes,
  ] = await Promise.all([
    admin
      .from("orders")
      .select("id, order_number, customer_name_snapshot, channel, status, total, created_at, confirmed_at, updated_at")
      .eq("organization_id", orgId)
      .in("status", ["pending_confirmation", "confirmed", "ready"]),
    admin
      .from("payments")
      .select("order_id, amount, status, reversed_at")
      .eq("organization_id", orgId),
    admin
      .from("inventory_reservations")
      .select("id, order_id, status, expires_at")
      .eq("organization_id", orgId)
      .eq("status", "active"),
    admin
      .from("products")
      .select("id, sku, name, active, track_inventory, image_url")
      .eq("organization_id", orgId)
      .eq("active", true),
    admin
      .from("inventory_balances")
      .select("product_id, on_hand, reserved, updated_at")
      .eq("organization_id", orgId),
    admin
      .from("suppliers")
      .select("id, name, credit_limit, active, created_at, updated_at")
      .eq("organization_id", orgId),
    admin
      .from("purchases")
      .select("id, supplier_id, status, total, paid_total, due_at, purchased_at")
      .eq("organization_id", orgId)
      .eq("status", "received"),
  ]);

  if (
    ordersRes.error ||
    orderPaymentsRes.error ||
    reservationsRes.error ||
    productsRes.error ||
    balancesRes.error ||
    suppliersRes.error ||
    purchasesRes.error
  ) {
    const diagnosticId = `alrt_${crypto.randomUUID().slice(0, 8)}`;
    console.error("[admin/alerts GET] query failed", {
      diagnosticId,
      ordersErr: ordersRes.error?.code ?? null,
      paymentsErr: orderPaymentsRes.error?.code ?? null,
      reservationsErr: reservationsRes.error?.code ?? null,
      productsErr: productsRes.error?.code ?? null,
      balancesErr: balancesRes.error?.code ?? null,
      suppliersErr: suppliersRes.error?.code ?? null,
      purchasesErr: purchasesRes.error?.code ?? null,
    });
    return NextResponse.json(
      { error: "ALERTS_FETCH_FAILED", diagnosticId },
      { status: 500, ...NO_STORE }
    );
  }

  const { alerts, counts } = buildAdminAlerts({
    orders: (ordersRes.data ?? []) as AlertOrderRow[],
    orderPayments: (orderPaymentsRes.data ?? []) as AlertOrderPaymentRow[],
    reservations: (reservationsRes.data ?? []) as AlertReservationRow[],
    products: (productsRes.data ?? []) as AlertProductRow[],
    inventoryBalances: (balancesRes.data ?? []) as AlertInventoryBalanceRow[],
    suppliers: (suppliersRes.data ?? []) as AlertSupplierRow[],
    purchases: (purchasesRes.data ?? []) as AlertPurchaseRow[],
  });

  const emailStatus = getEmailNotificationStatus();

  return NextResponse.json(
    {
      alerts,
      counts,
      emailStatus: {
        configured: emailStatus.configured,
        label: emailStatus.label,
      },
      generatedAt: new Date().toISOString(),
    },
    NO_STORE
  );
}
