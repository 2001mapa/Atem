import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicSupabaseEnv, serviceRoleKey } from "./env";

export function createAdminSupabaseClient() {
  const { url } = publicSupabaseEnv();
  return createClient(url, serviceRoleKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
