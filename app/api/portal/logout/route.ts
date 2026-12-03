import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hashInvitationToken, isValidTokenFormat } from "@/lib/invitations/tokens";
import { executePortalLogout } from "@/lib/portal/logout";
import { PORTAL_COOKIE } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const NO_STORE = { headers: { "cache-control": "no-store" } };

export async function POST() {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(PORTAL_COOKIE)?.value;

  const outcome = await executePortalLogout({
    rawToken,
    isValidToken: isValidTokenFormat,
    hashToken: hashInvitationToken,
    revokeByHash: async (tokenHash, revokedAtIso) => {
      const admin = createAdminSupabaseClient();
      const { data, error } = await admin
        .from("customer_portal_sessions")
        .update({ revoked_at: revokedAtIso })
        .eq("token_hash", tokenHash)
        .is("revoked_at", null)
        .select("id, revoked_at")
        .maybeSingle();

      return { data, error };
    },
  });

  if (!outcome.ok) {
    console.error("[portal/logout] Failed to revoke portal session", outcome.logContext);
    return NextResponse.json(outcome.body, {
      status: outcome.status,
      ...NO_STORE,
    });
  }

  const response = NextResponse.json(outcome.body, {
    status: outcome.status,
    ...NO_STORE,
  });

  if (outcome.clearCookie) {
    response.cookies.set({
      name: PORTAL_COOKIE,
      value: "",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
  }

  return response;
}
