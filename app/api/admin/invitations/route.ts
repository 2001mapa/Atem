import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import {
  isPlainObject,
  parseOptionalEmail,
  parseOptionalString,
  parseRequiredString,
  UUID_REGEX,
} from "@/lib/http/validation";
import { parseInvitationExpiration } from "@/lib/invitations/expiration";
import { createInvitationToken, hashInvitationToken, invitationUrl } from "@/lib/invitations/tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { normalizePortalPhone } from "@/lib/portal/pin";

const NO_STORE = { headers: { "cache-control": "no-store" } };

function authErrorStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function GET() {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authErrorStatus(error) });

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error: queryError } = await admin
    .from("customer_invitations")
    .select("id, channel, status, recipient_name, recipient_phone, recipient_email, use_count, max_uses, expires_at, created_at, customer_id")
    .eq("organization_id", identity.organizationId)
    .order("created_at", { ascending: false });

  if (queryError) return NextResponse.json({ error: "INVITATIONS_QUERY_FAILED" }, { status: 500, ...NO_STORE });
  return NextResponse.json({ invitations: data }, NO_STORE);
}

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authErrorStatus(error), ...NO_STORE });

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

  const channel = rawBody.channel;
  if (channel !== "wholesale") {
    return NextResponse.json({ error: "INVALID_CHANNEL" }, { status: 400 });
  }

  const nameResult = parseRequiredString(rawBody.recipientName, { min: 2, max: 120 });
  if (!nameResult.ok) {
    return NextResponse.json({ error: "RECIPIENT_NAME_REQUIRED" }, { status: 400 });
  }

  const phoneResult = parseOptionalString(rawBody.recipientPhone, { max: 30 });
  if (!phoneResult.ok) {
    return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
  }

  const emailResult = parseOptionalEmail(rawBody.recipientEmail, 160);
  if (!emailResult.ok) {
    return NextResponse.json({ error: "INVALID_EMAIL" }, { status: 400 });
  }

  const recipientName = nameResult.value;
  const recipientPhone = normalizePortalPhone(phoneResult.value);
  const recipientEmail = emailResult.value;

  if (!recipientPhone) {
    return NextResponse.json({ error: "RECIPIENT_CONTACT_REQUIRED" }, { status: 400, ...NO_STORE });
  }

  const expiration = parseInvitationExpiration({
    expiresInDays: rawBody.expiresInDays,
    neverExpires: rawBody.neverExpires,
  });
  if (!expiration.ok) {
    return NextResponse.json({ error: "INVALID_EXPIRATION" }, { status: 400, ...NO_STORE });
  }

  const replaceInvitationId =
    typeof rawBody.replaceInvitationId === "string" && rawBody.replaceInvitationId.trim()
      ? rawBody.replaceInvitationId.trim()
      : null;
  if (replaceInvitationId && !UUID_REGEX.test(replaceInvitationId)) {
    return NextResponse.json({ error: "INVALID_INVITATION_ID" }, { status: 400, ...NO_STORE });
  }

  const rawToken = createInvitationToken();
  const requestOrigin = new URL(request.url).origin;
  let generatedUrl: string;
  try {
    generatedUrl = invitationUrl(rawToken, requestOrigin);
  } catch {
    return NextResponse.json({ error: "SITE_URL_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  let tokenHash: string;
  let admin;
  try {
    tokenHash = hashInvitationToken(rawToken);
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  if (replaceInvitationId) {
    const { error: revokeErr } = await admin
      .from("customer_invitations")
      .update({ status: "revoked", revoked_at: new Date().toISOString() })
      .eq("organization_id", identity.organizationId)
      .eq("id", replaceInvitationId)
      .eq("status", "pending");
    if (revokeErr) {
      return NextResponse.json({ error: "INVITATION_REPLACE_FAILED" }, { status: 500, ...NO_STORE });
    }
  }

  const { data, error: insertError } = await admin
    .from("customer_invitations")
    .insert({
      organization_id: identity.organizationId,
      channel,
      token_hash: tokenHash,
      recipient_name: recipientName,
      recipient_phone: recipientPhone,
      recipient_email: recipientEmail,
      expires_at: expiration.expiresAt,
      created_by: identity.profileId,
    })
    .select("id, channel, status, recipient_name, recipient_phone, recipient_email, expires_at, created_at")
    .single();

  if (insertError || !data) {
    return NextResponse.json({ error: "INVITATION_CREATE_FAILED" }, { status: 500, ...NO_STORE });
  }

  await admin
    .from("audit_log")
    .insert({
      organization_id: identity.organizationId,
      actor_id: identity.profileId,
      action: replaceInvitationId ? "invitation.replaced" : "invitation.created",
      entity_table: "customer_invitations",
      entity_id: data.id,
      after_data: {
        channel,
        never_expires: expiration.neverExpires,
        expires_at: data.expires_at,
        replaced_invitation_id: replaceInvitationId,
      },
    })
    .then(
      () => undefined,
      () => undefined
    );

  return NextResponse.json(
    { invitation: data, url: generatedUrl, expirationLabel: expiration.label },
    { status: 201, ...NO_STORE }
  );
}
