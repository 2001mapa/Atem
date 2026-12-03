import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import {
  ACTIVE_CUSTOMER_ORDER_STATUSES,
  computeCustomerFinancials,
  computeOrderBalance,
  sumPaymentsByOrder,
} from "@/lib/customers/metrics";
import { resolveOrderPaymentStatus } from "@/lib/orders/payments";
import { isJsonContentType } from "@/lib/http/request-security";
import {
  isPlainObject,
  parseOptionalEmail,
  parseOptionalString,
  parseRequiredString,
  UUID_REGEX,
} from "@/lib/http/validation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "INVALID_CUSTOMER_ID" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data: customer, error: customerError } = await admin
    .from("customers")
    .select(
      "id, channel, full_name, phone, email, notes, active, last_purchase_at, created_at, updated_at"
    )
    .eq("id", id)
    .eq("organization_id", identity.organizationId)
    .maybeSingle();

  if (customerError) {
    return NextResponse.json({ error: "CUSTOMER_QUERY_FAILED" }, { status: 500 });
  }
  if (!customer) {
    return NextResponse.json({ error: "CUSTOMER_NOT_FOUND" }, { status: 404 });
  }

  const nowIso = new Date().toISOString();
  const [ordersRes, invitationsRes, sessionsRes] = await Promise.all([
    admin
      .from("orders")
      .select("id, order_number, channel, source, status, total, created_at")
      .eq("organization_id", identity.organizationId)
      .eq("customer_id", id)
      .in("status", [...ACTIVE_CUSTOMER_ORDER_STATUSES])
      .order("created_at", { ascending: false }),
    admin
      .from("customer_invitations")
      .select("id, channel, status, recipient_name, recipient_phone, recipient_email, use_count, max_uses, expires_at, created_at, revoked_at")
      .eq("organization_id", identity.organizationId)
      .eq("customer_id", id)
      .order("created_at", { ascending: false })
      .limit(10),
    admin
      .from("customer_portal_sessions")
      .select("id, invitation_id, channel, expires_at, last_seen_at, created_at")
      .eq("organization_id", identity.organizationId)
      .eq("customer_id", id)
      .is("revoked_at", null)
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
      .order("created_at", { ascending: false }),
  ]);

  if (ordersRes.error || invitationsRes.error || sessionsRes.error) {
    return NextResponse.json({ error: "CUSTOMER_DETAIL_QUERY_FAILED" }, { status: 500 });
  }

  const activeOrders = ordersRes.data ?? [];
  const orderIds = activeOrders.map((order) => order.id);

  let paidByOrder = new Map<string, number>();
  if (orderIds.length > 0) {
    const fullPayments = await admin
      .from("payments")
      .select("order_id, amount, status, reversed_at")
      .eq("organization_id", identity.organizationId)
      .in("order_id", orderIds);

    const paymentsRes = fullPayments.error
      ? await admin
          .from("payments")
          .select("order_id, amount")
          .eq("organization_id", identity.organizationId)
          .in("order_id", orderIds)
      : fullPayments;

    if (paymentsRes.error) {
      return NextResponse.json({ error: "CUSTOMER_DETAIL_QUERY_FAILED" }, { status: 500 });
    }

    paidByOrder = sumPaymentsByOrder(paymentsRes.data ?? []);
  }

  const financials = computeCustomerFinancials(
    activeOrders,
    paidByOrder,
    customer.last_purchase_at
  );

  return NextResponse.json({
    customer,
    stats: {
      confirmedOrdersCount: financials.confirmedOrdersCount,
      confirmedSalesTotal: financials.confirmedSalesTotal,
      pendingOrdersCount: financials.pendingOrdersCount,
      pendingOrdersTotal: financials.pendingOrdersTotal,
      outstandingBalance: financials.outstandingBalance,
      totalPaid: financials.totalPaid,
      averageTicket: financials.averageTicket,
      lastConfirmedPurchaseAt: financials.lastConfirmedPurchaseAt,
      // Alias compatibles
      ordersCount: financials.confirmedOrdersCount,
      totalPurchased: financials.confirmedSalesTotal,
      lastPurchaseAt: financials.lastConfirmedPurchaseAt,
      receivable: financials.outstandingBalance,
    },
    recentOrders: activeOrders.slice(0, 10).map((order) => {
      const orderTotal = Number(order.total || 0);
      const paidAmount = paidByOrder.get(order.id) ?? 0;
      const outstandingBalance = computeOrderBalance(orderTotal, paidAmount);
      return {
        id: order.id,
        order_number: order.order_number,
        channel: order.channel,
        source: order.source,
        status: order.status,
        paymentStatus: resolveOrderPaymentStatus({
          orderTotal,
          paidTotal: paidAmount,
          status: order.status,
        }),
        total: orderTotal,
        paidAmount,
        outstandingBalance,
        created_at: order.created_at,
      };
    }),
    recentInvitations: invitationsRes.data ?? [],
    activeSessions: sessionsRes.data ?? [],
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "INVALID_CUSTOMER_ID" }, { status: 400 });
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

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data: existing, error: fetchError } = await admin
    .from("customers")
    .select("id, channel, full_name, phone, email, notes, active")
    .eq("id", id)
    .eq("organization_id", identity.organizationId)
    .maybeSingle();

  if (fetchError) {
    return NextResponse.json({ error: "CUSTOMER_QUERY_FAILED" }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: "CUSTOMER_NOT_FOUND" }, { status: 404 });
  }

  let nextFullName = existing.full_name;
  if (rawBody.full_name !== undefined || rawBody.fullName !== undefined) {
    const rawName = rawBody.full_name !== undefined ? rawBody.full_name : rawBody.fullName;
    const nameResult = parseRequiredString(rawName, { min: 2, max: 120 });
    if (!nameResult.ok) {
      return NextResponse.json({ error: "CUSTOMER_NAME_REQUIRED" }, { status: 400 });
    }
    nextFullName = nameResult.value;
  }

  let nextPhone = existing.phone;
  if (rawBody.phone !== undefined) {
    const phoneResult = parseOptionalString(rawBody.phone, { max: 30 });
    if (!phoneResult.ok) {
      return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
    }
    nextPhone = phoneResult.value;
  }

  let nextEmail = existing.email;
  if (rawBody.email !== undefined) {
    const emailResult = parseOptionalEmail(rawBody.email, 160);
    if (!emailResult.ok) {
      return NextResponse.json({ error: "INVALID_EMAIL" }, { status: 400 });
    }
    nextEmail = emailResult.value;
  }

  const nextChannel = rawBody.channel !== undefined ? rawBody.channel : existing.channel;
  if (nextChannel !== "retail" && nextChannel !== "wholesale") {
    return NextResponse.json({ error: "INVALID_CHANNEL" }, { status: 400 });
  }

  let nextNotes = existing.notes;
  if (rawBody.notes !== undefined) {
    const notesResult = parseOptionalString(rawBody.notes, { max: 1000 });
    if (!notesResult.ok) {
      return NextResponse.json({ error: "NOTES_TOO_LONG" }, { status: 400 });
    }
    nextNotes = notesResult.value;
  }

  const nextActive = rawBody.active !== undefined ? rawBody.active : existing.active;
  if (typeof nextActive !== "boolean") {
    return NextResponse.json({ error: "INVALID_ACTIVE_FLAG" }, { status: 400 });
  }

  if (!nextPhone && !nextEmail) {
    return NextResponse.json({ error: "CUSTOMER_CONTACT_REQUIRED" }, { status: 400 });
  }

  const channelChanged = existing.channel !== nextChannel;
  let revokedSessionsCount = 0;
  let sessionsRevokedAt: string | null = null;

  if (channelChanged) {
    // Nunca eleva ni muta el canal de una sesión existente: revoca todas las sesiones
    // activas para exigir una invitación nueva del canal autorizado.
    sessionsRevokedAt = new Date().toISOString();
    const { data: revokedSessions, error: revokeError } = await admin
      .from("customer_portal_sessions")
      .update({ revoked_at: sessionsRevokedAt })
      .eq("customer_id", id)
      .eq("organization_id", identity.organizationId)
      .is("revoked_at", null)
      .select("id");

    if (revokeError) {
      return NextResponse.json({ error: "SESSION_REVOKE_FAILED" }, { status: 500 });
    }
    revokedSessionsCount = revokedSessions?.length ?? 0;
  }

  const { data: updated, error: updateError } = await admin
    .from("customers")
    .update({
      full_name: nextFullName,
      phone: nextPhone,
      email: nextEmail,
      channel: nextChannel,
      notes: nextNotes,
      active: nextActive,
    })
    .eq("id", id)
    .eq("organization_id", identity.organizationId)
    .select(
      "id, channel, full_name, phone, email, notes, active, last_purchase_at, created_at, updated_at"
    )
    .single();

  if (updateError) {
    if (updateError.code === "23505") {
      return NextResponse.json({ error: "CUSTOMER_CONTACT_CONFLICT" }, { status: 409 });
    }
    return NextResponse.json({ error: "CUSTOMER_UPDATE_FAILED" }, { status: 500 });
  }

  await admin.from("audit_log").insert({
    organization_id: identity.organizationId,
    actor_id: identity.profileId,
    action: channelChanged ? "customer.channel_changed" : "customer.updated",
    entity_table: "customers",
    entity_id: id,
    before_data: existing,
    after_data: {
      full_name: updated.full_name,
      phone: updated.phone,
      email: updated.email,
      channel: updated.channel,
      notes: updated.notes,
      active: updated.active,
      ...(channelChanged
        ? {
            sessions_revoked: true,
            revoked_sessions_count: revokedSessionsCount,
            sessions_revoked_at: sessionsRevokedAt,
          }
        : {}),
    },
  });

  return NextResponse.json({
    customer: updated,
    channelChanged,
    sessionsRevoked: revokedSessionsCount,
  });
}
