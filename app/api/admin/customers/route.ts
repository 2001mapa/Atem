import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import {
  ACTIVE_CUSTOMER_ORDER_STATUSES,
  computeCustomerFinancials,
  sumPaymentsByOrder,
} from "@/lib/customers/metrics";
import { isJsonContentType } from "@/lib/http/request-security";
import {
  isPlainObject,
  parseOptionalEmail,
  parseOptionalString,
  parseRequiredString,
} from "@/lib/http/validation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

type CustomerRow = {
  id: string;
  organization_id: string;
  channel: "retail" | "wholesale";
  full_name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  active: boolean;
  last_purchase_at: string | null;
  created_at: string;
  updated_at: string;
};

type OrderRow = {
  id: string;
  customer_id: string | null;
  status: string;
  total: number | string;
  created_at: string;
};

type PaymentRow = {
  order_id: string;
  amount: number | string;
  status?: string | null;
  reversed_at?: string | null;
};

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function GET(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search")?.trim().toLowerCase() ?? "";
  const channelParam = searchParams.get("channel");
  const statusParam = searchParams.get("status");
  const rawLimit = Number(searchParams.get("limit") ?? "50");
  const rawOffset = Number(searchParams.get("offset") ?? "0");

  if (channelParam && channelParam !== "retail" && channelParam !== "wholesale") {
    return NextResponse.json({ error: "INVALID_CHANNEL_FILTER" }, { status: 400 });
  }
  if (statusParam && statusParam !== "active" && statusParam !== "inactive") {
    return NextResponse.json({ error: "INVALID_STATUS_FILTER" }, { status: 400 });
  }

  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 50;
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  const [customersRes, ordersRes, paymentsRes] = await Promise.all([
    admin
      .from("customers")
      .select(
        "id, organization_id, channel, full_name, phone, email, notes, active, last_purchase_at, created_at, updated_at"
      )
      .eq("organization_id", identity.organizationId)
      .order("created_at", { ascending: false }),
    admin
      .from("orders")
      .select("id, customer_id, status, total, created_at")
      .eq("organization_id", identity.organizationId)
      .in("status", [...ACTIVE_CUSTOMER_ORDER_STATUSES]),
    (async () => {
      const full = await admin
        .from("payments")
        .select("order_id, amount, status, reversed_at")
        .eq("organization_id", identity.organizationId);
      if (!full.error) return full;
      return admin
        .from("payments")
        .select("order_id, amount")
        .eq("organization_id", identity.organizationId);
    })(),
  ]);

  if (customersRes.error || ordersRes.error || paymentsRes.error) {
    return NextResponse.json({ error: "CUSTOMERS_QUERY_FAILED" }, { status: 500 });
  }

  const allCustomers = (customersRes.data ?? []) as CustomerRow[];
  const allOrders = (ordersRes.data ?? []) as OrderRow[];
  const allPayments = (paymentsRes.data ?? []) as PaymentRow[];

  const paidByOrder = sumPaymentsByOrder(allPayments);

  const ordersByCustomer = new Map<string, OrderRow[]>();
  for (const order of allOrders) {
    if (!order.customer_id) continue;
    const list = ordersByCustomer.get(order.customer_id);
    if (list) list.push(order);
    else ordersByCustomer.set(order.customer_id, [order]);
  }

  const thirtyDaysAgo = Date.now() - 30 * 86_400_000;
  let retailCustomers = 0;
  let wholesaleCustomers = 0;
  let activeCustomers = 0;
  let newThisPeriod = 0;
  let repeatCustomers = 0;
  let identifiedSales = 0;
  let identifiedOrderCount = 0;
  let pendingReceivable = 0;
  let pendingOrdersCount = 0;
  let pendingOrdersTotal = 0;
  let totalPaid = 0;

  const enriched = allCustomers.map((customer) => {
    if (customer.channel === "retail") retailCustomers += 1;
    else wholesaleCustomers += 1;
    if (customer.active) activeCustomers += 1;
    if (new Date(customer.created_at).getTime() >= thirtyDaysAgo) newThisPeriod += 1;

    const financials = computeCustomerFinancials(
      ordersByCustomer.get(customer.id) ?? [],
      paidByOrder,
      customer.last_purchase_at
    );

    identifiedSales += financials.confirmedSalesTotal;
    identifiedOrderCount += financials.confirmedOrdersCount;
    pendingReceivable += financials.outstandingBalance;
    pendingOrdersCount += financials.pendingOrdersCount;
    pendingOrdersTotal += financials.pendingOrdersTotal;
    totalPaid += financials.totalPaid;

    if (financials.confirmedOrdersCount >= 2) repeatCustomers += 1;

    return {
      id: customer.id,
      channel: customer.channel,
      full_name: customer.full_name,
      phone: customer.phone,
      email: customer.email,
      notes: customer.notes,
      active: customer.active,
      created_at: customer.created_at,
      updated_at: customer.updated_at,
      // Campos explícitos separados (Fase A)
      confirmedOrdersCount: financials.confirmedOrdersCount,
      confirmedSalesTotal: financials.confirmedSalesTotal,
      pendingOrdersCount: financials.pendingOrdersCount,
      pendingOrdersTotal: financials.pendingOrdersTotal,
      outstandingBalance: financials.outstandingBalance,
      totalPaid: financials.totalPaid,
      lastConfirmedPurchaseAt: financials.lastConfirmedPurchaseAt,
      // Alias compatibles
      orders_count: financials.confirmedOrdersCount,
      total_purchased: financials.confirmedSalesTotal,
      average_ticket: financials.averageTicket,
      last_purchase_at: financials.lastConfirmedPurchaseAt,
      receivable: financials.outstandingBalance,
    };
  });

  const filtered = enriched.filter((customer) => {
    if (channelParam && customer.channel !== channelParam) return false;
    if (statusParam === "active" && !customer.active) return false;
    if (statusParam === "inactive" && customer.active) return false;
    if (search) {
      const haystack = `${customer.full_name} ${customer.phone ?? ""} ${customer.email ?? ""}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  const paged = filtered.slice(offset, offset + limit);

  return NextResponse.json({
    customers: paged,
    total: filtered.length,
    limit,
    offset,
    metrics: {
      totalCustomers: allCustomers.length,
      retailCustomers,
      wholesaleCustomers,
      activeCustomers,
      newThisPeriod,
      repeatCustomers,
      identifiedSales,
      averageTicket: identifiedOrderCount > 0 ? Math.round(identifiedSales / identifiedOrderCount) : 0,
      pendingReceivable,
      pendingOrdersCount,
      pendingOrdersTotal,
      totalPaid,
    },
  });
}

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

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

  const rawName = rawBody.full_name !== undefined ? rawBody.full_name : rawBody.fullName;
  const nameResult = parseRequiredString(rawName, { min: 2, max: 120 });
  if (!nameResult.ok) {
    return NextResponse.json({ error: "CUSTOMER_NAME_REQUIRED" }, { status: 400 });
  }

  const channel = rawBody.channel;
  if (channel !== "retail" && channel !== "wholesale") {
    return NextResponse.json({ error: "INVALID_CHANNEL" }, { status: 400 });
  }

  const phoneResult = parseOptionalString(rawBody.phone, { max: 30 });
  if (!phoneResult.ok) {
    return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
  }

  const emailResult = parseOptionalEmail(rawBody.email, 160);
  if (!emailResult.ok) {
    return NextResponse.json({ error: "INVALID_EMAIL" }, { status: 400 });
  }

  const notesResult = parseOptionalString(rawBody.notes, { max: 1000 });
  if (!notesResult.ok) {
    return NextResponse.json({ error: "NOTES_TOO_LONG" }, { status: 400 });
  }

  const fullName = nameResult.value;
  const phone = phoneResult.value;
  const email = emailResult.value;
  const notes = notesResult.value;

  if (!phone && !email) {
    return NextResponse.json({ error: "CUSTOMER_CONTACT_REQUIRED" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error: insertError } = await admin
    .from("customers")
    .insert({
      organization_id: identity.organizationId,
      full_name: fullName,
      phone,
      email,
      channel,
      notes,
      active: true,
    })
    .select(
      "id, channel, full_name, phone, email, notes, active, last_purchase_at, created_at, updated_at"
    )
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      return NextResponse.json({ error: "CUSTOMER_ALREADY_EXISTS" }, { status: 409 });
    }
    return NextResponse.json({ error: "CUSTOMER_CREATE_FAILED" }, { status: 500 });
  }

  await admin.from("audit_log").insert({
    organization_id: identity.organizationId,
    actor_id: identity.profileId,
    action: "customer.created",
    entity_table: "customers",
    entity_id: data.id,
    after_data: {
      full_name: data.full_name,
      phone: data.phone,
      email: data.email,
      channel: data.channel,
      active: data.active,
    },
  });

  return NextResponse.json({ customer: data }, { status: 201 });
}
