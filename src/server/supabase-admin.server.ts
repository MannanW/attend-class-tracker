import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";

import { getSupabaseServerConfig } from "@/lib/supabase/config";

export function createSupabaseServerAnonClient(): SupabaseClient | null {
  const config = getSupabaseServerConfig();
  if (config === null) {
    return null;
  }
  return createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export function createSupabaseAdminClient(): SupabaseClient | null {
  const config = getSupabaseServerConfig();
  if (config === null || config.serviceRoleKey === null) {
    return null;
  }
  return createClient(config.url, config.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
