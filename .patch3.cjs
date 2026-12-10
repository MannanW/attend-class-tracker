const fs=require("fs");
const p="src/routes/_app/timetable-import.tsx";
let c=fs.readFileSync(p,"utf8");
const newline=c.includes("\r\n")?"\r\n":"\n";
const lines=c.split(newline);
const idx=lines.findIndex((l)=>l.trim()==="// Then create timetable rules referencing the created subjects.");
if(idx<0){throw new Error("anchor not found");}
const overlapBlock=["","      // Reject same-day overlapping slots before writing anything to Postgres.","      for (let i = 0; i < slots.length; i += 1) {","        for (let j = i + 1; j < slots.length; j += 1) {","          const first = slots[i];","          const second = slots[j];","          if (first.day === second.day && first.start_time < second.end_time && second.start_time < first.end_time) {","            throw new Error(\"Slots \" + first.subject_name + \" and \" + second.subject_name + \" overlap on day \" + first.day + \".\");","          }","        }","      }",""];
const ruleDecl="      const ruleIds: Array<string> = [];";
lines.splice(idx,0,...overlapBlock,ruleDecl);
fs.writeFileSync(p,lines.join(newline));
console.log("patched");
