const fs = require("fs");
// Delete error-capture.ts
try { fs.unlinkSync("src/lib/error-capture.ts"); console.log("Deleted error-capture.ts"); } catch(e) { console.log("Could not delete: " + e.message); }

// Update server.ts
let c = fs.readFileSync("src/server.ts", "utf8");
c = c.split('import "./lib/error-capture";\r\n').join("");
c = c.split('import { consumeLastCapturedError } from "./lib/error-capture";\r\n').join("");
c = c.split('console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));').join('console.error(new Error(`h3 swallowed SSR error: ${body}`));');
fs.writeFileSync("src/server.ts", c);
console.log("Updated server.ts");
console.log("Done");
