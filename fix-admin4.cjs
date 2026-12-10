const fs = require("fs");
let lines = fs.readFileSync("src/server/supabase-admin.server.ts", "utf8").split("\n");
lines[13] = "  const key = isAdmin ? config.serviceRoleKey! : config.anonKey;";
lines[14] = "  return createClient(config.url, key, {";
fs.writeFileSync("src/server/supabase-admin.server.ts", lines.join("\n"));
console.log("Done");
