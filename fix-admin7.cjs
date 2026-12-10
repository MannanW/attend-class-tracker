const fs = require("fs");
let lines = fs.readFileSync("src/server/supabase-admin.server.ts", "utf8").split("\n");
// Remove extra closing brace - find line 22 (index 21) which is "}\r"
if (lines[21] && lines[21].trim() === "}") { lines.splice(21, 1); console.log("Removed extra brace"); }
fs.writeFileSync("src/server/supabase-admin.server.ts", lines.join("\n"));
console.log("Done");
