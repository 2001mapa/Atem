import "server-only";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const ATEM_ORGANIZATION_ID = "00000000-0000-4000-8000-000000000001";

export type PortalAccessMode = {
  publicRetailEnabled: boolean;
  seasonalWholesaleFastAccess: boolean;
};

export async function getPortalAccessMode(): Promise<PortalAccessMode> {
  const fallback: PortalAccessMode = {
    publicRetailEnabled: true,
    seasonalWholesaleFastAccess: false,
  };

  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin
      .from("organizations")
      .select("public_retail_catalog_enabled, seasonal_wholesale_fast_access")
      .eq("id", ATEM_ORGANIZATION_ID)
      .maybeSingle();

    if (error || !data) return fallback;
    return {
      publicRetailEnabled: data.public_retail_catalog_enabled !== false,
      seasonalWholesaleFastAccess: data.seasonal_wholesale_fast_access === true,
    };
  } catch {
    return fallback;
  }
}

export async function invitationRequiresPin(tokenHash: string): Promise<boolean> {
  try {
    const admin = createAdminSupabaseClient();
    const { data: invitation, error } = await admin
      .from("customer_invitations")
      .select("organization_id, channel")
      .eq("token_hash", tokenHash)
      .maybeSingle();
    if (error || !invitation || invitation.channel !== "wholesale") return true;

    const { data: organization } = await admin
      .from("organizations")
      .select("seasonal_wholesale_fast_access")
      .eq("id", invitation.organization_id)
      .maybeSingle();
    return organization?.seasonal_wholesale_fast_access !== true;
  } catch {
    return true;
  }
}
