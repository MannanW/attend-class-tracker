const fs=require("fs");
const p="src/routes/_app/calendar-import.tsx";
let c=fs.readFileSync(p,"utf8");
const hadCRLF=c.includes("\r\n");
c=c.replace(/\r\n/g,"\n");
const nl=hadCRLF?"\r\n":"\n";

// Patch A: EditableEvent gains scope_target
const aOld=`type EditableEvent = {
  readonly title: string;
  readonly type: "holiday" | "break" | "exam" | "event";
  readonly start_date: string;
  readonly end_date: string | null;
  readonly end_tbd: boolean;
  readonly suppress_classes: boolean;
  readonly scope: "full_period" | "single_day" | "single_slot";
};`;
const aNew=`type EditableEvent = {
  readonly title: string;
  readonly type: "holiday" | "break" | "exam" | "event";
  readonly start_date: string;
  readonly end_date: string | null;
  readonly end_tbd: boolean;
  readonly suppress_classes: boolean;
  readonly scope: "full_period" | "single_day" | "single_slot";
  readonly scope_target: { readonly date?: string; readonly subject_codes?: string; readonly start_time?: string; readonly end_time?: string } | null;
};`;
if(!c.includes(aOld)){throw new Error("Patch A anchor missing");}
c=c.replace(aOld,aNew);

// Patch B: initializeFromParsed maps scope_target
const bOld=`      result.events.map((e) => ({
        title: e.title,
        type: e.type,
        start_date: e.start_date,
        end_date: e.end_date,
        end_tbd: e.end_tbd,
        suppress_classes: e.suppress_classes,
        scope: e.scope,
      })),`;
const bNew=`      result.events.map((e) => {
        const target = e.scope_target ?? {};
        return {
          title: e.title,
          type: e.type,
          start_date: e.start_date,
          end_date: e.end_date,
          end_tbd: e.end_tbd,
          suppress_classes: e.suppress_classes,
          scope: e.scope,
          scope_target: {
            date: target.date ?? null,
            subject_codes: Array.isArray(target.subject_codes) ? target.subject_codes.join(", ") : null,
            start_time: target.start_time ?? null,
            end_time: target.end_time ?? null,
          },
        };
      }),`;
if(!c.includes(bOld)){throw new Error("Patch B anchor missing");}
c=c.replace(bOld,bNew);

// Patch C: confirm handler computes scope_target per scope
const cOld=`      const eventIds: Array<string> = [];
      await Promise.all(
        events.map(async (event) => {
          const created = await createEventMutation.mutateAsync({
            type: event.type,
            title: event.title.trim(),
            start_date: event.start_date,
            end_date: event.end_date,
            end_tbd: event.end_tbd,
            suppress_classes: event.suppress_classes,
            scope: event.scope,
            scope_target: null,
          });
          eventIds.push(created.id);
        }),
      );`;
const cNew=`      const eventIds: Array<string> = [];
      await Promise.all(
        events.map(async (event) => {
          let scopeTarget: { readonly date?: string; readonly subject_codes?: string[]; readonly start_time?: string; readonly end_time?: string } | null = null;
          if (event.scope === "single_day") {
            scopeTarget = { date: event.start_date };
          } else if (event.scope === "single_slot") {
            const target = event.scope_target ?? {};
            const codes = (target.subject_codes ?? "")
              .split(",")
              .map((code) => code.trim())
              .filter((code) => code.length > 0);
            const hasTime =
              target.start_time !== null &&
              target.start_time !== undefined &&
              target.end_time !== null &&
              target.end_time !== undefined &&
              target.end_time > target.start_time;
            if (codes.length === 0 && !hasTime) {
              throw new Error("Single slot event \"" + event.title + "\" needs subject codes or a valid time range.");
            }
            scopeTarget = {
              date: target.date ?? event.start_date,
              ...(codes.length > 0 ? { subject_codes: codes } : {}),
              ...(hasTime ? { start_time: target.start_time, end_time: target.end_time } : {}),
            };
          } else {
            scopeTarget = event.scope_target ?? null;
          }
          const created = await createEventMutation.mutateAsync({
            type: event.type,
            title: event.title.trim(),
            start_date: event.start_date,
            end_date: event.end_date,
            end_tbd: event.end_tbd,
            suppress_classes: event.suppress_classes,
            scope: event.scope,
            scope_target: scopeTarget,
          });
          eventIds.push(created.id);
        }),
      );`;
if(!c.includes(cOld)){throw new Error("Patch C anchor missing");}
c=c.replace(cOld,cNew);

// Patch D: JSX inputs for scope_target (insert after scope Select wrapper close, before event-card div close)
const dOld=`                  </Select>
                </div>
              </div>
            ))`;
const dNew=`                  </Select>
                </div>
                {event.scope === "single_day" && (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={"event-slot-date-" + index}>Applies on date</Label>
                    <Input
                      id={"event-slot-date-" + index}
                      type="date"
                      value={event.scope_target?.date ?? event.start_date}
                      onChange={(eventTarget) => {
                        const next = [...events];
                        next[index] = {
                          ...next[index],
                          scope_target: { ...(next[index].scope_target ?? {}), date: eventTarget.currentTarget.value },
                        };
                        setEvents(next);
                      }}
                    />
                    <p className="text-xs text-muted-foreground">Defaults to the event start date.</p>
                  </div>
                )}
                {event.scope === "single_slot" && (
                  <div className="grid grid-cols-3 gap-3">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={"event-subjects-" + index}>Subject codes (comma separated)</Label>
                      <Input
                        id={"event-subjects-" + index}
                        value={event.scope_target?.subject_codes ?? ""}
                        onChange={(eventTarget) => {
                          const next = [...events];
                          next[index] = {
                            ...next[index],
                            scope_target: { ...(next[index].scope_target ?? {}), subject_codes: eventTarget.currentTarget.value },
                          };
                          setEvents(next);
                        }}
                      />
                      <p className="text-xs text-muted-foreground">Leave empty to block all subjects on this date.</p>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={"event-slot-start-" + index}>Start time</Label>
                      <Input
                        id={"event-slot-start-" + index}
                        type="time"
                        value={event.scope_target?.start_time ?? ""}
                        onChange={(eventTarget) => {
                          const next = [...events];
                          next[index] = {
                            ...next[index],
                            scope_target: { ...(next[index].scope_target ?? {}), start_time: eventTarget.currentTarget.value },
                          };
                          setEvents(next);
                        }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={"event-slot-end-" + index}>End time</Label>
                      <Input
                        id={"event-slot-end-" + index}
                        type="time"
                        value={event.scope_target?.end_time ?? ""}
                        onChange={(eventTarget) => {
                          const next = [...events];
                          next[index] = {
                            ...next[index],
                            scope_target: { ...(next[index].scope_target ?? {}), end_time: eventTarget.currentTarget.value },
                          };
                          setEvents(next);
                        }}
                      />
                    </div>
                  </div>
                )}
                </div>
              </div>
            ))`;
if(!c.includes(dOld)){throw new Error("Patch D anchor missing");}
c=c.replace(dOld,dNew);

fs.writeFileSync(p, c.split("\n").join(nl));
console.log("calendar-import patched");
