import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_SALE_STATUSES = ["confirmed", "preparing", "ready", "delivered"] as const;

type PatchCustomerBody = {
  full_name?: string;
  fullName?: string;
  phone?: string | null;
  email?: string | null;
  channel?: "retail" | "wholesale";
  notes?: string | null;
  active?: boolean;
};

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
      .in("status", [...VALID_SALE_STATUSES])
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
      .gt("expires_at", nowIso)
      .order("created_at", { ascending: false }),
  ]);

  if (ordersRes.error || invitationsRes.error || sessionsRes.error) {
    return NextResponse.json({ error: "CUSTOMER_DETAIL_QUERY_FAILED" }, { status: 500 });
  }

  const validOrders = ordersRes.data ?? [];
  const orderIds = validOrders.map((order) => order.id);

  let paidByOrder = new Map<string, number>();
  if (orderIds.length > 0) {
    const { data: paymentsData, error: paymentsError } = await admin
      .from("payments")
      .select("order_id, amount")
      .eq("organization_id", identity.organizationId)
      .in("order_id", orderIds);

    if (paymentsError) {
      return NextResponse.json({ error: "CUSTOMER_DETAIL_QUERY_FAILED" }, { status: 500 });
    }

    paidByOrder = new Map<string, number>();
    for (const payment of paymentsData ?? []) {
      paidByOrder.set(
        payment.order_id,
        (paidByOrder.get(payment.order_id) ?? 0) + Number(payment.amount || 0)
      );
    }
  }

  let totalPurchased = 0;
  let receivable = 0;
  for (const order of validOrders) {
    const orderTotal = Number(order.total || 0);
    const paid = paidByOrder.get(order.id) ?? 0;
    totalPurchased += orderTotal;
    receivable += Math.max(0, orderTotal - paid);
  }

  const ordersCount = validOrders.length;
  const averageTicket = ordersCount > 0 ? Math.round(totalPurchased / ordersCount) : 0;
  const lastPurchaseAt = validOrders[0]?.created_at ?? customer.last_purchase_at;

  return NextResponse.json({
    customer,
    stats: {
      ordersCount,
      totalPurchased,
      averageTicket,
      lastPurchaseAt,
      receivable,
    },
    recentOrders: validOrders.slice(0, 10).map((order) => ({
      id: order.id,
      order_number: order.order_number,
      channel: order.channel,
      source: order.source,
      status: order.status,
      total: Number(order.total || 0),
      created_at: order.created_at,
    })),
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

  let body: PatchCustomerBody;
  try {
    body = await request.json();
  } catch {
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

  const nextFullName =
    body.full_name !== undefined || body.fullName !== undefined
      ? (body.full_name ?? body.fullName ?? "").trim()
      : existing.full_name;
  const nextPhone = body.phone !== undefined ? body.phone?.trim() || null : existing.phone;
  const nextEmail =
    body.email !== undefined ? body.email?.trim().toLowerCase() || null : existing.email;
  const nextChannel = body.channel !== undefined ? body.channel : existing.channel;
  const nextNotes = body.notes !== undefined ? body.notes?.trim() || null : existing.notes;
  const nextActive = body.active !== undefined ? body.active : existing.active;

  if (nextFullName.length < 2 || nextFullName.length > 120) {
    return NextResponse.json({ error: "CUSTOMER_NAME_REQUIRED" }, { status: 400 });
  }
  if (nextChannel !== "retail" && nextChannel !== "wholesale") {
    return NextResponse.json({ error: "INVALID_CHANNEL" }, { status: 400 });
  }
  if (!nextPhone && !nextEmail) {
    return NextResponse.json({ error: "CUSTOMER_CONTACT_REQUIRED" }, { status: 400 });
  }
  if (nextPhone && nextPhone.length > 30) {
    return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
  }
  if (nextEmail && (nextEmail.length > 160 || !EMAIL_REGEX.test(nextEmail))) {
    return NextResponse.json({ error: "INVALID_EMAIL" }, { status: 400 });
  }
  if (nextNotes && nextNotes.length > 1000) {
    return NextResponse.json({ error: "NOTES_TOO_LONG" }, { status: 400 });
  }
  if (typeof nextActive !== "boolean") {
    return NextResponse.json({ error: "INVALID_ACTIVE_FLAG" }, { status: 400 });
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
