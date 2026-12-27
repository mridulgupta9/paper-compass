import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseEnv } from "./env";

export function createSupabaseBrowserClient() {
  const { url, anonKey, urlIssue } = getSupabaseEnv();
  if (!url || !anonKey) {
    throw new Error(urlIssue || "Supabase environment variables are not configured.");
  }
  return createBrowserClient(url, anonKey);
}
