const fs = require("fs");
const c = fs.readFileSync("src/lib/auth-rpc.ts", "utf8");
console.log(JSON.stringify(c.substring(0, 800)));
