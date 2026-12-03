import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseUuid } from "@/lib/http/validation";
import {
  validateOperationalStatusTransition,
  type OperationalOrderStatus,
} from "@/lib/orders/receipt";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

const NO_STORE = { headers: { "cache-control": "no-store" } };

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error), ...NO_STORE });

  const { id } = await context.params;
  const orderId = parseUuid(id);
  if (!orderId) {
    return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400, ...NO_STORE });
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415, ...NO_STORE });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400, ...NO_STORE });
  }
  if (!isPlainObject(rawBody) || typeof rawBody.status !== "string") {
    return NextResponse.json({ error: "INVALID_TARGET_STATUS" }, { status: 400, ...NO_STORE });
  }

  const targetStatus = rawBody.status.trim();

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  // 1. Verificar perfil activo del actor dentro de la organización
  const { data: actor, error: actorError } = await admin
    .from("profiles")
    .select("active")
    .eq("id", identity.profileId)
    .eq("organization_id", identity.organizationId)
    .maybeSingle();

  if (actorError || !actor) {
    return NextResponse.json({ error: "ACTOR_NOT_IN_ORGANIZATION" }, { status: 403, ...NO_STORE });
  }
  if (!actor.active) {
    return NextResponse.json({ error: "ACTOR_INACTIVE" }, { status: 403, ...NO_STORE });
  }

  // 2. Leer pedido autoritativo dentro de la organización de la sesión
  const { data: orderRow, error: orderError } = await admin
    .from("orders")
    .select("id, order_number, channel, status, total")
    .eq("id", orderId)
    .eq("organization_id", identity.organizationId)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json({ error: "ORDER_STATUS_UPDATE_FAILED" }, { status: 500, ...NO_STORE });
  }
  if (!orderRow) {
    return NextResponse.json({ error: "ORDER_NOT_FOUND" }, { status: 404, ...NO_STORE });
  }

  // 3. Verificar pagos válidos acumulados (nunca permitir avanzar con saldo pendiente)
  let paymentsQuery = await admin
    .from("payments")
    .select("amount, status, reversed_at")
    .eq("organization_id", identity.organizationId)
    .eq("order_id", orderId);

  if (paymentsQuery.error) {
    paymentsQuery = await admin
      .from("payments")
      .select("amount")
      .eq("organization_id", identity.organizationId)
      .eq("order_id", orderId) as typeof paymentsQuery;
  }
  if (paymentsQuery.error) {
    return NextResponse.json({ error: "ORDER_STATUS_UPDATE_FAILED" }, { status: 500, ...NO_STORE });
  }

  const validPayments = (paymentsQuery.data ?? []).filter(
    (p) => p.status !== "reversed" && !p.reversed_at
  );
  const paidTotal = validPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const check = validateOperationalStatusTransition({
    currentStatus: String(orderRow.status) as OperationalOrderStatus,
    nextStatus: targetStatus,
    orderTotal: Number(orderRow.total || 0),
    paidTotal,
    validPaymentsCount: validPayments.length,
  });

  if (!check.ok) {
    return NextResponse.json({ error: check.code }, { status: check.httpStatus, ...NO_STORE });
  }

  // 4. Actualización condicional atómica (no toca canal, precios ni inventario)
  const nowIso = new Date().toISOString();
  const { data: updated, error: updateError } = await admin
    .from("orders")
    .update({ status: check.nextStatus, updated_at: nowIso })
    .eq("id", orderId)
    .eq("organization_id", identity.organizationId)
    .eq("status", orderRow.status)
    .select("id, order_number, channel, status, updated_at")
    .maybeSingle();

  if (updateError) {
    return NextResponse.json({ error: "ORDER_STATUS_UPDATE_FAILED" }, { status: 500, ...NO_STORE });
  }
  if (!updated) {
    return NextResponse.json({ error: "INVALID_STATUS_TRANSITION" }, { status: 409, ...NO_STORE });
  }

  // 5. Registro trazable en audit_log (sin tocar inventario)
  await admin.from("audit_log").insert({
    organization_id: identity.organizationId,
    actor_id: identity.profileId,
    action: "order.status_updated",
    entity_table: "orders",
    entity_id: orderId,
    after_data: {
      previous_status: orderRow.status,
      status: updated.status,
      order_number: Number(updated.order_number),
    },
  });

  return NextResponse.json(
    {
      order: {
        id: updated.id,
        orderNumber: Number(updated.order_number),
        channel: updated.channel,
        status: updated.status,
        updatedAt: updated.updated_at,
      },
    },
    NO_STORE
  );
}
