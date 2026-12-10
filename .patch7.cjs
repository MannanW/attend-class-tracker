const fs=require("fs");
const p="src/routes/onboarding.tsx";
let c=fs.readFileSync(p,"utf8");
const hadCRLF=c.includes("\r\n");
c=c.replace(/\r\n/g,"\n");
const nl=hadCRLF?"\r\n":"\n";
const old=`            </form>
          </CardContent>`;
const newText=`            </form>
            <div className="space-y-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigate({ to: "/timetable" });
                }}
                className="w-full"
              >
                Import timetable from screenshot
              </Button>
              <p className="text-xs text-muted-foreground">
                Opens Timetable, where you can upload a screenshot and review parsed rules before saving.
              </p>
            </div>
          </CardContent>`;
if(!c.includes(old)){throw new Error("onboarding anchor missing");}
c=c.replace(old,newText);
fs.writeFileSync(p, c.split("\n").join(nl));
console.log("onboarding patched");
