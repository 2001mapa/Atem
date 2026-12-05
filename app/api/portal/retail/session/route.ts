import { NextResponse } from "next/server";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseRequiredString } from "@/lib/http/validation";
import { computePortalCookieMaxAge } from "@/lib/invitations/expiration";
import { createInvitationToken, hashInvitationToken } from "@/lib/invitations/tokens";
import { ATEM_ORGANIZATION_ID } from "@/lib/portal/access-mode";
import { normalizePortalPhone } from "@/lib/portal/pin";
import { PORTAL_COOKIE } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const ERROR_STATUS: Record<string, number> = {
  INVALID_PHONE: 400,
  CUSTOMER_NAME_REQUIRED: 400,
  PUBLIC_RETAIL_DISABLED: 403,
  CUSTOMER_INACTIVE: 403,
  WHOLESALE_CUSTOMER_USE_INVITATION: 409,
  CUSTOMER_CONTACT_CONFLICT: 409,
};

export async function POST(request: Request) {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 });
  }
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  if (!isPlainObject(body)) return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });

  const name = parseRequiredString(body.fullName, { min: 2, max: 120 });
  const phone = normalizePortalPhone(body.phone);
  if (!name.ok) return NextResponse.json({ error: "CUSTOMER_NAME_REQUIRED" }, { status: 400 });
  if (!phone) return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });

  const rawSessionToken = createInvitationToken();
  let admin;
  try { admin = createAdminSupabaseClient(); } catch {
    return NextResponse.json({ error: "PORTAL_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error } = await admin.rpc("start_public_retail_session", {
    p_organization_id: ATEM_ORGANIZATION_ID,
    p_session_token_hash: hashInvitationToken(rawSessionToken),
    p_full_name: name.value,
    p_phone: phone,
  });
  if (error) {
    const code = Object.keys(ERROR_STATUS).find((key) => error.message.includes(key));
    return NextResponse.json(
      { error: code ?? "PUBLIC_RETAIL_SESSION_FAILED" },
      { status: code ? ERROR_STATUS[code] : 500, headers: { "cache-control": "no-store" } }
    );
  }
  const result = Array.isArray(data) ? data[0] : data;
  if (!result?.session_id) {
    return NextResponse.json({ error: "PUBLIC_RETAIL_SESSION_FAILED" }, { status: 500 });
  }

  const response = NextResponse.json(
    { ok: true, channel: "retail" },
    { headers: { "cache-control": "no-store" } }
  );
  response.cookies.set(PORTAL_COOKIE, rawSessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: computePortalCookieMaxAge(null),
  });
  return response;
}
