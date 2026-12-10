const fs = require("fs");
const c = fs.readFileSync("src/server/supabase-admin.server.ts", "utf8");
console.log(JSON.stringify(c.substring(0, 600)));
