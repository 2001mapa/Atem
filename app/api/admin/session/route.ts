import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";

export async function GET() {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator", "viewer"]);

  if (error === "SUPABASE_NOT_CONFIGURED") {
    return NextResponse.json(
      { authenticated: false, fullName: null, role: null, organizationId: null },
      { status: 503 }
    );
  }

  if (!identity) {
    return NextResponse.json({
      authenticated: false,
      fullName: null,
      role: null,
      organizationId: null,
    });
  }

  return NextResponse.json({
    authenticated: true,
    fullName: identity.fullName,
    role: identity.role,
    organizationId: identity.organizationId,
  });
}
