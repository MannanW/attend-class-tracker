const fs = require("fs");
const lines = fs.readFileSync("src/server/supabase-admin.server.ts", "utf8").split("\n");
for (let i = 18; i < 26; i++) {
  console.log((i+1) + ": " + JSON.stringify(lines[i]));
}
