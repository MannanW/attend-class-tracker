const fs = require("fs");
let c = fs.readFileSync("src/server/supabase-admin.server.ts", "utf8");
const old = `  if (isAdmin && config.serviceRoleKey === null) {
    return null;
  }
  return createClient(config.url, isAdmin ? config.serviceRoleKey : config.anonKey, {`;
const n1 = `  if (isAdmin && config.serviceRoleKey === null) {
    return null;
  }
  const key = isAdmin ? config.serviceRoleKey! : config.anonKey;
  return createClient(config.url, key, {`;
if (c.includes(old)) { c = c.replace(old, n1); console.log("OK fixed"); } else { console.log("FAIL pattern"); }
fs.writeFileSync("src/server/supabase-admin.server.ts", c);
console.log("Done");
