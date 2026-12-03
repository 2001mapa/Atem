import { NextResponse } from "next/server";
import { isJsonContentType } from "@/lib/http/request-security";
import {
  isPlainObject,
  parseOptionalEmail,
  parseOptionalString,
  parseRequiredString,
} from "@/lib/http/validation";
import { computePortalCookieMaxAge } from "@/lib/invitations/expiration";
import { createInvitationToken, hashInvitationToken, isValidTokenFormat } from "@/lib/invitations/tokens";
import { PORTAL_COOKIE } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const knownErrors: Record<string, number> = {
  INVALID_INVITATION: 400,
  INVALID_INVITATION_DURATION: 400,
  INVITATION_NOT_FOUND: 404,
  INVITATION_REVOKED: 410,
  INVITATION_EXPIRED: 410,
  INVITATION_ALREADY_USED: 409,
  INVITATION_RECIPIENT_MISMATCH: 403,
  INVITATION_CUSTOMER_NOT_FOUND: 404,
  CUSTOMER_CONTACT_CONFLICT: 409,
  CUSTOMER_INACTIVE: 403,
  CUSTOMER_NAME_REQUIRED: 400,
  CUSTOMER_CONTACT_REQUIRED: 400,
};

export async function POST(request: Request) {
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

  const tokenResult = parseRequiredString(rawBody.token, { min: 32, max: 128 });
  if (!tokenResult.ok || !isValidTokenFormat(tokenResult.value)) {
    return NextResponse.json({ error: "INVALID_INVITATION" }, { status: 400 });
  }

  const nameResult = parseRequiredString(rawBody.fullName, { min: 2, max: 120 });
  if (!nameResult.ok) {
    return NextResponse.json({ error: "CUSTOMER_NAME_REQUIRED" }, { status: 400 });
  }

  const phoneResult = parseOptionalString(rawBody.phone, { max: 30 });
  if (!phoneResult.ok) {
    return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
  }

  const emailResult = parseOptionalEmail(rawBody.email, 160);
  if (!emailResult.ok) {
    return NextResponse.json({ error: "INVALID_EMAIL" }, { status: 400 });
  }

  const token = tokenResult.value;
  const fullName = nameResult.value;
  const phone = phoneResult.value;
  const email = emailResult.value;

  if (!phone && !email) {
    return NextResponse.json({ error: "CUSTOMER_CONTACT_REQUIRED" }, { status: 400 });
  }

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

  const cookieMaxAge = computePortalCookieMaxAge(redeemed.expires_at ?? null);
  const response = NextResponse.json(
    { channel: redeemed.channel, redirectTo: "/catalogo" },
    { headers: { "cache-control": "no-store" } }
  );
  response.cookies.set(PORTAL_COOKIE, rawSessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: cookieMaxAge,
  });
  return response;
}
