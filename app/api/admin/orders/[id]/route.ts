import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { parseUuid } from "@/lib/http/validation";
import { resolveOrderPaymentStatus } from "@/lib/orders/payments";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  const { id } = await context.params;
  const orderId = parseUuid(id);
  if (!orderId) {
    return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  let orderRow: Record<string, unknown> | null = null;
  const withReview = await admin
    .from("orders")
    .select(
      "id, organization_id, order_number, channel, source, status, customer_id, customer_name_snapshot, customer_phone_snapshot, subtotal, discount_total, shipping_total, total, notes, created_at, reviewed_at, reviewed_by, confirmed_at, cancelled_at"
    )
    .eq("id", orderId)
    .eq("organization_id", identity.organizationId)
    .neq("status", "draft")
    .maybeSingle();

  if (withReview.error) {
    const fallback = await admin
      .from("orders")
      .select(
        "id, organization_id, order_number, channel, source, status, customer_id, customer_name_snapshot, customer_phone_snapshot, subtotal, discount_total, shipping_total, total, notes, created_at, confirmed_at, cancelled_at"
      )
      .eq("id", orderId)
      .eq("organization_id", identity.organizationId)
      .neq("status", "draft")
      .maybeSingle();

    if (fallback.error) {
      return NextResponse.json({ error: "ORDER_QUERY_FAILED" }, { status: 500 });
    }
    orderRow = fallback.data as Record<string, unknown> | null;
  } else {
    orderRow = withReview.data as Record<string, unknown> | null;
  }

  if (!orderRow) {
    return NextResponse.json({ error: "ORDER_NOT_FOUND" }, { status: 404 });
  }

  const [itemsRes, reservationsRes, paymentsRes, auditRes, accountsRes] = await Promise.all([
    admin
      .from("order_items")
      .select("id, product_id, sku_snapshot, name_snapshot, quantity, unit_price, line_total")
      .eq("order_id", orderId)
      .order("name_snapshot", { ascending: true }),
    admin
      .from("inventory_reservations")
      .select("id, product_id, quantity, status, expires_at, converted_at, released_at, created_at")
      .eq("organization_id", identity.organizationId)
      .eq("order_id", orderId)
      .order("created_at", { ascending: true }),
    (async () => {
      const full = await admin
        .from("payments")
        .select(
          "id, account_id, amount, paid_at, reference, note, status, reversed_at, reversal_reason, financial_accounts(name, account_type)"
        )
        .eq("organization_id", identity.organizationId)
        .eq("order_id", orderId)
        .order("paid_at", { ascending: false });
      if (!full.error) return full;
      return admin
        .from("payments")
        .select("id, account_id, amount, paid_at, reference, note, financial_accounts(name, account_type)")
        .eq("organization_id", identity.organizationId)
        .eq("order_id", orderId)
        .order("paid_at", { ascending: false });
    })(),
    admin
      .from("audit_log")
      .select("id, action, actor_id, after_data, created_at")
      .eq("organization_id", identity.organizationId)
      .eq("entity_table", "orders")
      .eq("entity_id", orderId)
      .order("created_at", { ascending: false })
      .limit(20),
    admin
      .from("financial_accounts")
      .select("id, name, account_type")
      .eq("organization_id", identity.organizationId)
      .eq("active", true)
      .order("name", { ascending: true }),
  ]);

  if (itemsRes.error || reservationsRes.error || paymentsRes.error || auditRes.error || accountsRes.error) {
    return NextResponse.json({ error: "ORDER_DETAIL_QUERY_FAILED" }, { status: 500 });
  }

  type RawDetailPayment = {
    id: string;
    account_id: string;
    amount: number | string;
    paid_at: string;
    reference: string | null;
    note: string | null;
    status?: string | null;
    reversed_at?: string | null;
    reversal_reason?: string | null;
    financial_accounts?:
      | { name?: string; account_type?: string }
      | Array<{ name?: string; account_type?: string }>
      | null;
  };

  const payments = ((paymentsRes.data ?? []) as RawDetailPayment[]).map((pay) => {
    const account = Array.isArray(pay.financial_accounts)
      ? pay.financial_accounts[0]
      : pay.financial_accounts;
    const reversed = pay.status === "reversed" || Boolean(pay.reversed_at);
    return {
      id: pay.id,
      accountId: pay.account_id,
      accountName: account?.name ?? "Cuenta",
      accountType: account?.account_type ?? "other",
      amount: Number(pay.amount || 0),
      paidAt: pay.paid_at,
      reference: pay.reference,
      note: pay.note,
      reversed,
      reversedAt: pay.reversed_at ?? null,
      reversalReason: pay.reversal_reason ?? null,
    };
  });

  const total = Number(orderRow.total || 0);
  const paidTotal = payments.reduce((sum, p) => (p.reversed ? sum : sum + p.amount), 0);
  const remainingBalance = Math.max(0, total - paidTotal);
  const status = String(orderRow.status);
  const paymentStatus = resolveOrderPaymentStatus({
    orderTotal: total,
    paidTotal,
    status,
  });

  const activeReservations = (reservationsRes.data ?? []).filter((r) => r.status === "active");
  const earliestExpiry = activeReservations.reduce<string | null>((min, r) => {
    if (!min || new Date(r.expires_at) < new Date(min)) return r.expires_at;
    return min;
  }, null);

  return NextResponse.json(
    {
      order: {
        id: orderRow.id,
        orderNumber: Number(orderRow.order_number),
        channel: orderRow.channel,
        source: orderRow.source,
        status,
        paymentStatus,
        customerId: orderRow.customer_id,
        customerName: orderRow.customer_name_snapshot,
        customerPhone: orderRow.customer_phone_snapshot,
        subtotal: Number(orderRow.subtotal || 0),
        discount: Number(orderRow.discount_total || 0),
        shipping: Number(orderRow.shipping_total || 0),
        total,
        paidAmount: paidTotal,
        paidTotal,
        remainingBalance,
        notes: orderRow.notes ?? null,
        createdAt: orderRow.created_at,
        reviewedAt: orderRow.reviewed_at ?? null,
        confirmedAt: orderRow.confirmed_at ?? null,
        cancelledAt: orderRow.cancelled_at ?? null,
        reservationExpiresAt: earliestExpiry,
      },
      items: (itemsRes.data ?? []).map((item) => ({
        id: item.id,
        productId: item.product_id,
        sku: item.sku_snapshot,
        name: item.name_snapshot,
        quantity: item.quantity,
        unitPrice: Number(item.unit_price || 0),
        lineTotal: Number(item.line_total || 0),
      })),
      reservations: reservationsRes.data ?? [],
      payments,
      history: (auditRes.data ?? []).map((entry) => ({
        id: entry.id,
        action: entry.action,
        actorId: entry.actor_id,
        afterData: entry.after_data,
        createdAt: entry.created_at,
      })),
      accounts: (accountsRes.data ?? []).map((acc) => ({
        id: acc.id,
        name: acc.name,
        accountType: acc.account_type,
      })),
    },
    { headers: { "cache-control": "no-store" } }
  );
}
