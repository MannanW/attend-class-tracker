const fs = require("fs");
const c = fs.readFileSync("src/lib/attend-repository.ts", "utf8");
const lines = c.split("\n");
for (let i = 0; i < lines.length; i++) {
  const l = lines[i].replace(/\r$/,"");
  if (l.includes("interface AttendDataBackend") || l.includes("class ") || l.includes("export function createSupabaseAttendBackend") || l.includes("export type AttendDataBackend")) {
    console.log((i+1) + ": " + l);
  }
}
