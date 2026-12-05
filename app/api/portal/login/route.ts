import { NextResponse } from "next/server";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject } from "@/lib/http/validation";
import { computePortalCookieMaxAge } from "@/lib/invitations/expiration";
import { createInvitationToken, hashInvitationToken } from "@/lib/invitations/tokens";
import { isValidPortalPin, normalizePortalPhone } from "@/lib/portal/pin";
import { PORTAL_COOKIE } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 });
  }
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  if (!isPlainObject(body)) return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });

  const phone = normalizePortalPhone(body.phone);
  if (!phone) return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
  if (!isValidPortalPin(body.pin)) return NextResponse.json({ error: "INVALID_PIN" }, { status: 400 });

  const rawSessionToken = createInvitationToken();
  let admin;
  try { admin = createAdminSupabaseClient(); } catch {
    return NextResponse.json({ error: "PORTAL_NOT_CONFIGURED" }, { status: 503 });
  }
  const { data, error } = await admin.rpc("authenticate_customer_portal_pin", {
    p_organization_id: "00000000-0000-4000-8000-000000000001",
    p_phone: phone,
    p_pin: body.pin,
    p_session_token_hash: hashInvitationToken(rawSessionToken),
  });
  if (error) return NextResponse.json({ error: "CUSTOMER_LOGIN_FAILED" }, { status: 500 });
  const result = Array.isArray(data) ? data[0] : data;
  if (!result || result.login_status !== "OK") {
    const status = result?.login_status === "PIN_LOCKED" ? 429 : 401;
    return NextResponse.json({ error: result?.login_status ?? "INVALID_CREDENTIALS" }, { status });
  }

  const response = NextResponse.json({ redirectTo: "/catalogo" }, { headers: { "cache-control": "no-store" } });
  response.cookies.set(PORTAL_COOKIE, rawSessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: computePortalCookieMaxAge(result.expires_at ?? null),
  });
  return response;
}
