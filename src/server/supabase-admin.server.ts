import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";

import { getSupabaseServerConfig } from "@/lib/supabase/config";

export function createSupabaseClient(isAdmin: boolean): SupabaseClient | null {
  const config = getSupabaseServerConfig();
  if (config === null) {
    return null;
  }
  if (isAdmin && config.serviceRoleKey === null) {
    return null;
  }
  const key = isAdmin ? config.serviceRoleKey ?? config.anonKey : config.anonKey;
  return createClient(config.url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export const createSupabaseServerAnonClient = (): SupabaseClient | null => createSupabaseClient(false);
export const createSupabaseAdminClient = (): SupabaseClient | null => createSupabaseClient(true);
