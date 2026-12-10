const fs = require("fs");
const c = fs.readFileSync("src/server.ts", "utf8");
console.log(c);
