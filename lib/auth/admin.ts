import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type AdminRole = "owner" | "admin" | "operator" | "viewer";

export type AdminIdentity = {
  userId: string;
  profileId: string;
  organizationId: string;
  role: AdminRole;
  fullName: string;
};

export async function requireAdmin(allowed: AdminRole[] = ["owner", "admin"]) {
  let supabase;
  try {
    supabase = await createServerSupabaseClient();
  } catch {
    return { identity: null, error: "SUPABASE_NOT_CONFIGURED" } as const;
  }

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return { identity: null, error: "AUTH_REQUIRED" } as const;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, organization_id, role, full_name, active")
    .eq("id", user.id)
    .single();

  if (profileError || !profile?.active || !allowed.includes(profile.role as AdminRole)) {
    return { identity: null, error: "FORBIDDEN" } as const;
  }

  return {
    identity: {
      userId: user.id,
      profileId: profile.id,
      organizationId: profile.organization_id,
      role: profile.role as AdminRole,
      fullName: profile.full_name,
    },
    error: null,
  } as const;
}
