const fs = require("fs");
let lines = fs.readFileSync("src/server/supabase-admin.server.ts", "utf8").split("\n");
// Replace lines 14-19 (index 13-18) with correct block
lines.splice(13, 6,
  "  const key = isAdmin ? config.serviceRoleKey! : config.anonKey;",
  "  return createClient(config.url, key, {",
  "    auth: {",
  "      persistSession: false,",
  "      autoRefreshToken: false,",
  "    },",
  "  });",
  "}"
);
fs.writeFileSync("src/server/supabase-admin.server.ts", lines.join("\n"));
console.log("Done");
