const fs = require("fs");
const c = fs.readFileSync("src/server.ts", "utf8");
const lines = c.split("\n");
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes("error-capture") || lines[i].includes("consumeLastCapturedError") || lines[i].includes("describeError")) {
    console.log((i+1) + ": " + lines[i].replace(/\r$/,""));
  }
}
