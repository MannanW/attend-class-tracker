const fs=require("fs");
const p="src/routes/_app/calendar-import.tsx";
let c=fs.readFileSync(p,"utf8");
const bad="throw new Error(\"Single slot event \"\" + event.title + \"\" needs subject codes or a valid time range.\");";
const good="throw new Error(\"Single slot event \" + event.title + \" needs subject codes or a valid time range.\");";
if(!c.includes(bad)){console.log("already fixed or anchor missing");}else{c=c.replace(bad,good);fs.writeFileSync(p,c);console.log("fixed");}
