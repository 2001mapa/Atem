import { NextResponse } from "next/server";
import { createInvitationToken, hashInvitationToken, isValidTokenFormat } from "@/lib/invitations/tokens";
import { PORTAL_COOKIE } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

type RedeemBody = { token?: string; fullName?: string; phone?: string; email?: string };

const knownErrors: Record<string, number> = {
  INVALID_INVITATION: 400,
  INVITATION_NOT_FOUND: 404,
  INVITATION_REVOKED: 410,
  INVITATION_EXPIRED: 410,
  INVITATION_ALREADY_USED: 409,
  CUSTOMER_NAME_REQUIRED: 400,
  CUSTOMER_CONTACT_REQUIRED: 400,
};

export async function POST(request: Request) {
  let body: RedeemBody;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 }); }

  const token = body.token?.trim();
  const fullName = body.fullName?.trim();
  const phone = body.phone?.trim() || null;
  const email = body.email?.trim().toLowerCase() || null;

  if (!token || !isValidTokenFormat(token)) return NextResponse.json({ error: "INVALID_INVITATION" }, { status: 400 });
  if (!fullName || fullName.length < 2) return NextResponse.json({ error: "CUSTOMER_NAME_REQUIRED" }, { status: 400 });
  if (!phone && !email) return NextResponse.json({ error: "CUSTOMER_CONTACT_REQUIRED" }, { status: 400 });

  const rawSessionToken = createInvitationToken();
  let tokenHash: string;
  let sessionTokenHash: string;
  let admin;
  try {
    tokenHash = hashInvitationToken(token);
    sessionTokenHash = hashInvitationToken(rawSessionToken);
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "PORTAL_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error } = await admin.rpc("redeem_customer_invitation", {
    p_token_hash: tokenHash,
    p_session_token_hash: sessionTokenHash,
    p_full_name: fullName,
    p_phone: phone,
    p_email: email,
  });

  if (error) {
    const code = Object.keys(knownErrors).find((key) => error.message.includes(key));
    if (code === "INVITATION_EXPIRED") {
      await admin
        .from("customer_invitations")
        .update({ status: "expired" })
        .eq("token_hash", tokenHash)
        .eq("status", "pending");
    }
    return NextResponse.json({ error: code ?? "INVITATION_REDEEM_FAILED" }, { status: code ? knownErrors[code] : 500 });
  }

  const redeemed = Array.isArray(data) ? data[0] : data;
  if (!redeemed?.channel) {
    return NextResponse.json({ error: "INVITATION_REDEEM_FAILED" }, { status: 500 });
  }

  const response = NextResponse.json({ channel: redeemed.channel, redirectTo: "/catalogo" });
  response.cookies.set(PORTAL_COOKIE, rawSessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
