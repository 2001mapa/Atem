import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { createInvitationToken, hashInvitationToken, invitationUrl } from "@/lib/invitations/tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

type CreateInvitationBody = {
  channel?: "retail" | "wholesale";
  recipientName?: string;
  recipientPhone?: string;
  recipientEmail?: string;
  expiresInDays?: number;
};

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

  if (queryError) return NextResponse.json({ error: "INVITATIONS_QUERY_FAILED" }, { status: 500 });
  return NextResponse.json({ invitations: data });
}

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin();
  if (!identity) return NextResponse.json({ error }, { status: authErrorStatus(error) });

  let body: CreateInvitationBody;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 }); }

  const channel = body.channel;
  const recipientName = body.recipientName?.trim();
  const recipientPhone = body.recipientPhone?.trim() || null;
  const recipientEmail = body.recipientEmail?.trim().toLowerCase() || null;
  const expiresInDays = Number(body.expiresInDays ?? 7);

  if (!channel || !["retail", "wholesale"].includes(channel)) return NextResponse.json({ error: "INVALID_CHANNEL" }, { status: 400 });
  if (!recipientName || recipientName.length < 2) return NextResponse.json({ error: "RECIPIENT_NAME_REQUIRED" }, { status: 400 });
  if (!recipientPhone && !recipientEmail) return NextResponse.json({ error: "RECIPIENT_CONTACT_REQUIRED" }, { status: 400 });
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 30) return NextResponse.json({ error: "INVALID_EXPIRATION" }, { status: 400 });

  const rawToken = createInvitationToken();
  let tokenHash: string;
  let admin;
  try {
    tokenHash = hashInvitationToken(rawToken);
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000).toISOString();
  const { data, error: insertError } = await admin.from("customer_invitations").insert({
    organization_id: identity.organizationId,
    channel,
    token_hash: tokenHash,
    recipient_name: recipientName,
    recipient_phone: recipientPhone,
    recipient_email: recipientEmail,
    expires_at: expiresAt,
    created_by: identity.profileId,
  }).select("id, channel, status, recipient_name, recipient_phone, recipient_email, expires_at, created_at").single();

  if (insertError) return NextResponse.json({ error: "INVITATION_CREATE_FAILED" }, { status: 500 });
  const requestOrigin = new URL(request.url).origin;
  return NextResponse.json(
    { invitation: data, url: invitationUrl(rawToken, requestOrigin) },
    { status: 201 }
  );
}
