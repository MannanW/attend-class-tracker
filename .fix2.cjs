const fs=require("fs");
const p="C:/Users/Vineet Thakur/Desktop/attendence app/attend-class-tracker/src/routes/_app/calendar-import.tsx";
let c=fs.readFileSync(p,"utf8").replace(/\r\n/g,"\n");
const bad="                )}\n                </div>\n              </div>\n            ))";
const good="                )}\n              </div>\n            ))";
if(!c.includes(bad)){console.log("anchor missing");}else{c=c.replace(bad,good);fs.writeFileSync(p,c);console.log("fixed");}
