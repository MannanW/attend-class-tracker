const fs=require("fs");
const p="src/lib/domain.ts";
let c=fs.readFileSync(p,"utf8").replace(/\r\n/g,"\n");
const i=c.indexOf("export function normalizeParsedCalendar");
const j=c.indexOf("\nexport function", i+1);
const before=c.slice(0,i);
const after=c.slice(j);
const middle=`export function normalizeParsedCalendar(input: z.input<typeof ParsedCalendarResultSchema>): ParsedCalendarResult {
  const parsed = ParsedCalendarResultSchema.parse(input);
  const normalized = parsed.events.map((event) => {
    // end_tbd exams run until explicitly ended: end_date null, suppress_classes true.
    let next = event;
    if (next.type === "exam" && next.end_tbd) {
      next = { ...next, end_date: null, end_tbd: true, suppress_classes: true };
    }
    // scope_target is normalized per scope: single_day syncs date to start_date;
    // single_slot requires subject_codes or a valid time range; full_period
    // allows null or an object.
    let scopeTarget: z.infer<typeof ScopeTargetSchema> | null = null;
    if (next.scope === "single_day") {
      scopeTarget = ScopeTargetSchema.parse({ date: next.start_date });
    } else if (next.scope === "single_slot") {
      const parsedTarget = ScopeTargetSchema.safeParse(next.scope_target);
      if (!parsedTarget.success) {
        throw new Error("single_slot calendar event needs subject_codes or a valid start_time/end_time in scope_target.");
      }
      const hasSubjects = parsedTarget.data.subject_codes !== undefined && parsedTarget.data.subject_codes.length > 0;
      const hasTime =
        parsedTarget.data.start_time !== undefined &&
        parsedTarget.data.end_time !== undefined &&
        parsedTarget.data.end_time > parsedTarget.data.start_time;
      if (!hasSubjects && !hasTime) {
        throw new Error("single_slot calendar event needs subject_codes or a valid start_time/end_time in scope_target.");
      }
      scopeTarget = ScopeTargetSchema.parse({
        ...(parsedTarget.data ?? {}),
        date: parsedTarget.data?.date ?? next.start_date,
      });
    } else if (next.scope_target !== null) {
      // full_period: scope_target may be null or an object.
      const parsedTarget = ScopeTargetSchema.safeParse(next.scope_target);
      if (!parsedTarget.success) {
        throw new Error("full_period calendar event scope_target must be null or an object.");
      }
      scopeTarget = parsedTarget.data;
    }
    return { ...next, scope_target: scopeTarget };
  });
  return { ...parsed, events: normalized };
}`;
fs.writeFileSync(p,before+middle+after);
console.log("domain.ts normalizeParsedCalendar rewritten");
