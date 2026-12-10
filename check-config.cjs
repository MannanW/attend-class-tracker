const fs = require("fs");
const c = fs.readFileSync("src/lib/supabase/config.ts", "utf8");
console.log(c);
