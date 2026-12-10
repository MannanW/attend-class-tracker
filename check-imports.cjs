const fs = require("fs");
function findImports(dir, pattern) {
  const files = [];
  function walk(d) {
    const entries = fs.readdirSync(d, { withFileTypes: true });
    for (const e of entries) {
      const p = d + "/" + e.name;
      if (e.isDirectory()) { walk(p); }
      else if (e.name.endsWith(".ts") || e.name.endsWith(".tsx")) {
        const c = fs.readFileSync(p, "utf8");
        if (c.includes(pattern)) files.push(p);
      }
    }
  }
  walk(dir);
  return files;
}
console.log("error-capture imports:", findImports("src", "error-capture").join(", "));
console.log("AttendDataBackend imports:", findImports("src", "AttendDataBackend").join(", "));
console.log("use-attend-data imports:", findImports("src", "use-attend-data").join(", "));
console.log("supabase-admin imports:", findImports("src", "supabase-admin.server").join(", "));
console.log("auth-rpc imports:", findImports("src", "auth-rpc").join(", "));
