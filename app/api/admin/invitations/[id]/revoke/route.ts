import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { identity, error } = await requireAdmin();
  if (!identity) {
    const status = error === "SUPABASE_NOT_CONFIGURED" ? 503 : error === "AUTH_REQUIRED" ? 401 : 403;
    return NextResponse.json({ error }, { status });
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "INVALID_INVITATION_ID" }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error: rpcError } = await admin.rpc("revoke_customer_invitation", {
    p_invitation_id: id,
    p_organization_id: identity.organizationId,
  });

  if (rpcError) {
    if (rpcError.message.includes("INVITATION_NOT_FOUND")) {
      return NextResponse.json({ error: "INVITATION_NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ error: "INVITATION_REVOKE_FAILED" }, { status: 500 });
  }

  const revoked = Array.isArray(data) ? data[0] : data;
  if (!revoked?.id) {
    return NextResponse.json({ error: "INVITATION_REVOKE_FAILED" }, { status: 500 });
  }

  return NextResponse.json({ invitation: revoked });
}
