const fs = require("fs");
const c = fs.readFileSync("src/lib/attend-repository.ts", "utf8");
const lines = c.split("\n");
// Show interface (lines 159-400 roughly) and class start (591)
for (let i = 158; i < 410; i++) {
  console.log((i+1) + ": " + lines[i].replace(/\r$/,""));
}
