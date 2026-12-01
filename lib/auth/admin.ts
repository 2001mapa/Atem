import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type AdminIdentity = {
  userId: string;
  profileId: string;
  organizationId: string;
  role: "owner" | "admin" | "operator" | "viewer";
};

export async function requireAdmin(allowed: AdminIdentity["role"][] = ["owner", "admin"]) {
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
    .select("id, organization_id, role, active")
    .eq("id", user.id)
    .single();

  if (profileError || !profile?.active || !allowed.includes(profile.role as AdminIdentity["role"])) {
    return { identity: null, error: "FORBIDDEN" } as const;
  }

  return {
    identity: {
      userId: user.id,
      profileId: profile.id,
      organizationId: profile.organization_id,
      role: profile.role as AdminIdentity["role"],
    },
    error: null,
  } as const;
}
