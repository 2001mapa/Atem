import { createBrowserClient } from "@supabase/ssr";
import { publicSupabaseEnv } from "./env";

export function createBrowserSupabaseClient() {
  const { url, anonKey } = publicSupabaseEnv();
  return createBrowserClient(url, anonKey);
}
