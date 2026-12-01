import "server-only";
import { cookies } from "next/headers";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { hashInvitationToken, isValidTokenFormat } from "@/lib/invitations/tokens";

export const PORTAL_COOKIE = "atem_portal_session";

export type PortalChannel = "retail" | "wholesale";

export type PortalSession = {
  id: string;
  organizationId: string;
  customerId: string;
  channel: PortalChannel;
  expiresAt: string;
  customerName: string;
};

type PortalSessionRow = {
  id: string;
  organization_id: string;
  customer_id: string;
  channel: PortalChannel;
  expires_at: string;
  revoked_at: string | null;
  customers: { full_name: string; active: boolean } | { full_name: string; active: boolean }[] | null;
};

export async function getPortalSession(): Promise<PortalSession | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(PORTAL_COOKIE)?.value;
  if (!rawToken || !isValidTokenFormat(rawToken)) return null;

  let tokenHash: string;
  let admin;
  try {
    tokenHash = hashInvitationToken(rawToken);
    admin = createAdminSupabaseClient();
  } catch {
    return null;
  }

  const { data, error } = await admin
    .from("customer_portal_sessions")
    .select("id, organization_id, customer_id, channel, expires_at, revoked_at, customers(full_name, active)")
    .eq("token_hash", tokenHash)
    .maybeSingle<PortalSessionRow>();

  if (error || !data || data.revoked_at || new Date(data.expires_at) <= new Date()) return null;

  const customer = Array.isArray(data.customers) ? data.customers[0] : data.customers;
  if (!customer || !customer.active) return null;

  return {
    id: data.id,
    organizationId: data.organization_id,
    customerId: data.customer_id,
    channel: data.channel,
    expiresAt: data.expires_at,
    customerName: customer.full_name,
  };
}
