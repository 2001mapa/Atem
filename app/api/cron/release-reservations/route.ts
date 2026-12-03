import { NextResponse } from "next/server";
import { extractCronToken, verifyCronSecret } from "@/lib/cron/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const NO_STORE = { headers: { "cache-control": "no-store" } };

export async function POST(request: Request) {
  const provided = extractCronToken({
    authorization: request.headers.get("authorization"),
    cronSecretHeader: request.headers.get("x-cron-secret"),
  });

  if (!verifyCronSecret(provided, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, ...NO_STORE });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  const timestamp = new Date().toISOString();

  // Conteo previo solo para reportar métricas limpias (sin datos privados)
  const [candidatesRes, expiredBeforeRes] = await Promise.all([
    admin
      .from("inventory_reservations")
      .select("order_id")
      .eq("status", "active")
      .lte("expires_at", timestamp),
    admin
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "expired"),
  ]);

  const candidateOrderIds = new Set(
    (candidatesRes.data ?? []).map((row) => String(row.order_id))
  );
  const expiredBefore = expiredBeforeRes.count ?? 0;

  // Ejecuta la RPC existente (protege pedidos pending_confirmation con abonos válidos)
  const { data: releasedCountRaw, error: rpcError } = await admin.rpc(
    "release_expired_inventory_reservations",
    { p_organization_id: null }
  );

  if (rpcError) {
    const diagnosticId = `cron_${crypto.randomUUID().slice(0, 8)}`;
    console.error("[cron/release-reservations] RPC error", {
      diagnosticId,
      rpcCode: rpcError.code ?? null,
    });
    return NextResponse.json(
      { error: "RESERVATION_RELEASE_FAILED", diagnosticId },
      { status: 500, ...NO_STORE }
    );
  }

  const { count: expiredAfter } = await admin
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("status", "expired");

  const reservationsReleased = Number(releasedCountRaw ?? 0);
  const ordersExpired = Math.max(0, (expiredAfter ?? expiredBefore) - expiredBefore);
  const ordersProcessed = reservationsReleased > 0 ? Math.max(ordersExpired, candidateOrderIds.size) : 0;

  return NextResponse.json(
    {
      ordersProcessed,
      reservationsReleased,
      ordersExpired,
      timestamp: new Date().toISOString(),
    },
    NO_STORE
  );
}
