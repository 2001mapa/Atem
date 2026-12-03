import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, UUID_REGEX } from "@/lib/http/validation";
import { parseInvitationExpiration } from "@/lib/invitations/expiration";
import {
  createInvitationToken,
  hashInvitationToken,
  invitationUrl,
} from "@/lib/invitations/tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const NO_STORE = { headers: { "cache-control": "no-store" } };

const RPC_ERROR_STATUS: Record<string, number> = {
  INVALID_TOKEN_HASH: 400,
  INVALID_EXPIRATION: 400,
  RECIPIENT_CONTACT_REQUIRED: 400,
  FORBIDDEN_ACTOR: 403,
  CUSTOMER_NOT_FOUND: 404,
  CUSTOMER_INACTIVE: 409,
  CHANNEL_CHANGE_CONFIRMATION_REQUIRED: 409,
  REPLACE_INVITATION_INVALID: 409,
};

function authErrorStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) {
    return NextResponse.json({ error }, { status: authErrorStatus(error), ...NO_STORE });
  }

  const { id: customerId } = await context.params;
  if (!UUID_REGEX.test(customerId)) {
    return NextResponse.json({ error: "INVALID_CUSTOMER_ID" }, { status: 400, ...NO_STORE });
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
  if (!isPlainObject(rawBody)) {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400, ...NO_STORE });
  }

  const expiration = parseInvitationExpiration({
    expiresInDays: rawBody.expiresInDays,
    neverExpires: rawBody.neverExpires,
  });
  if (!expiration.ok) {
    return NextResponse.json({ error: "INVALID_EXPIRATION" }, { status: 400, ...NO_STORE });
  }

  const requestedChannel = rawBody.channel;
  if (
    requestedChannel !== undefined &&
    requestedChannel !== "retail" &&
    requestedChannel !== "wholesale"
  ) {
    return NextResponse.json({ error: "INVALID_CHANNEL" }, { status: 400, ...NO_STORE });
  }

  const confirmChannelChange = rawBody.confirmChannelChange === true;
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
  let tokenHash: string;
  let admin;
  try {
    generatedUrl = invitationUrl(rawToken, requestOrigin);
    tokenHash = hashInvitationToken(rawToken);
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, ...NO_STORE });
  }

  // Una única RPC transaccional atómica: valida actor/cliente, cambia canal si se confirmó,
  // revoca pendientes/reemplazada, inserta nueva invitación y registra audit_log.
  const { data, error: rpcError } = await admin.rpc("issue_customer_invitation", {
    p_organization_id: identity.organizationId,
    p_customer_id: customerId,
    p_actor_id: identity.profileId,
    p_channel: requestedChannel ?? null,
    p_token_hash: tokenHash,
    p_expires_at: expiration.expiresAt,
    p_confirm_channel_change: confirmChannelChange,
    p_replace_invitation_id: replaceInvitationId,
  });

  if (rpcError) {
    const knownCode = Object.keys(RPC_ERROR_STATUS).find((code) =>
      rpcError.message.includes(code)
    );
    if (knownCode) {
      return NextResponse.json(
        { error: knownCode },
        { status: RPC_ERROR_STATUS[knownCode], ...NO_STORE }
      );
    }

    const diagnosticId = `invissue_${crypto.randomUUID().slice(0, 8)}`;
    console.error("[admin/customers/invitations] Atomic RPC failed", {
      diagnosticId,
      rpcCode: rpcError.code ?? null,
    });
    return NextResponse.json(
      { error: "INVITATION_ISSUE_FAILED", diagnosticId },
      { status: 500, ...NO_STORE }
    );
  }

  const created = Array.isArray(data) ? data[0] : data;
  if (!created?.id) {
    const diagnosticId = `invissue_${crypto.randomUUID().slice(0, 8)}`;
    console.error("[admin/customers/invitations] RPC returned empty result", { diagnosticId });
    return NextResponse.json(
      { error: "INVITATION_ISSUE_FAILED", diagnosticId },
      { status: 500, ...NO_STORE }
    );
  }

  return NextResponse.json(
    {
      invitation: {
        id: created.id,
        customer_id: created.customer_id,
        channel: created.channel,
        status: created.status,
        recipient_name: created.recipient_name,
        recipient_phone: created.recipient_phone,
        recipient_email: created.recipient_email,
        expires_at: created.expires_at,
        created_at: created.created_at,
      },
      url: generatedUrl,
      channelChanged: Boolean(created.channel_changed),
      expirationLabel: expiration.label,
    },
    { status: 201, ...NO_STORE }
  );
}
