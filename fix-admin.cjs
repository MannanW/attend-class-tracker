const fs = require("fs");
let c = fs.readFileSync("src/server/supabase-admin.server.ts", "utf8");
// Merge the two client-creation functions into one parameterized function
const old = `export function createSupabaseServerAnonClient(): SupabaseClient | null {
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
}`;
const n1 = `export function createSupabaseClient(isAdmin: boolean): SupabaseClient | null {
  const config = getSupabaseServerConfig();
  if (config === null) {
    return null;
  }
  if (isAdmin && config.serviceRoleKey === null) {
    return null;
  }
  return createClient(config.url, isAdmin ? config.serviceRoleKey : config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export const createSupabaseServerAnonClient = () => createSupabaseClient(false);
export const createSupabaseAdminClient = () => createSupabaseClient(true);`;
if (c.includes(old)) { c = c.replace(old, n1); console.log("OK merged"); } else { console.log("FAIL pattern"); }
fs.writeFileSync("src/server/supabase-admin.server.ts", c);
console.log("Done");
