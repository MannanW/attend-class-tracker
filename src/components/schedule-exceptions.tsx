import type { ReactElement } from "react";
import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Exception, ExceptionAction, ExceptionMutationInput, ExceptionPayload } from "@/lib/domain";
import { ExceptionActionSchema } from "@/lib/domain";
import { formatShortDate, getTodayKolkataDate } from "@/lib/kolkata-date";
import { doesRuleMatchDate } from "@/lib/timetable";
import {
  useCreateExceptionMutation,
  useDeleteExceptionMutation,
  useExceptionsQuery,
  useSubjectsQuery,
  useTimetableRulesQuery,
  useUpdateExceptionMutation,
} from "@/lib/use-attend-data";

const ACTION_LABELS: Readonly<Record<ExceptionAction, string>> = {
  cancel: "Cancel class",
  move: "Move class",
  extra: "Extra class",
  room_change: "Room change",
  teacher_change: "Teacher change",
};

const DAY_LABELS = ["", "Mon", "Tue", "Wed", "Thu", "Fri"];

function dateInSemester(value: string, semStart: string | null, semEnd: string | null): boolean {
  return (semStart === null || value >= semStart) && (semEnd === null || value <= semEnd);
}

function teacherNames(value: string): ReadonlyArray<string> {
  return value.split(",").map((name) => name.trim()).filter((name) => name.length > 0);
}

export function ScheduleExceptions(props: {
  readonly userId: string | undefined;
  readonly semStart: string | null;
  readonly semEnd: string | null;
}): ReactElement {
  const schedule = { userId: props.userId, semStart: props.semStart, semEnd: props.semEnd };
  const exceptionsQuery = useExceptionsQuery(props.userId);
  const rulesQuery = useTimetableRulesQuery(props.userId);
  const subjectsQuery = useSubjectsQuery(props.userId);
  const createMutation = useCreateExceptionMutation(props.userId, schedule);
  const updateMutation = useUpdateExceptionMutation(props.userId, schedule);
  const deleteMutation = useDeleteExceptionMutation(props.userId, schedule);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState(getTodayKolkataDate());
  const [ruleId, setRuleId] = useState("");
  const [action, setAction] = useState<ExceptionAction>("cancel");
  const [targetDate, setTargetDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [location, setLocation] = useState("");
  const [teachers, setTeachers] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const saving = createMutation.isPending || updateMutation.isPending;
  const rules = rulesQuery.data ?? [];
  const subjects = subjectsQuery.data ?? [];
  const ruleById = new Map(rules.map((rule) => [rule.id, rule]));
  const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));

  const resetForm = (): void => {
    setEditingId(null);
    setDate(getTodayKolkataDate());
    setRuleId("");
    setAction("cancel");
    setTargetDate("");
    setStartTime("");
    setEndTime("");
    setLocation("");
    setTeachers("");
    setNote("");
    setError(null);
  };

  const editException = (exception: Exception): void => {
    setEditingId(exception.id);
    setDate(exception.date);
    setRuleId(exception.rule_id ?? "");
    setAction(exception.action);
    setTargetDate(exception.payload.date ?? "");
    setStartTime(exception.payload.start_time?.slice(0, 5) ?? "");
    setEndTime(exception.payload.end_time?.slice(0, 5) ?? "");
    setLocation(exception.payload.location ?? "");
    setTeachers((exception.payload.teachers ?? []).join(", "));
    setNote(exception.note ?? "");
    setError(null);
  };

  const save = async (): Promise<void> => {
    if (ruleId.length === 0 || date.length === 0) {
      setError("Choose a class date and timetable rule.");
      return;
    }
    const selectedRule = ruleById.get(ruleId);
    if (selectedRule === undefined) {
      setError("Choose an existing timetable rule.");
      return;
    }
    if (!dateInSemester(date, props.semStart, props.semEnd) ||
      (action === "move" && !dateInSemester(targetDate, props.semStart, props.semEnd))) {
      setError("Exception dates must stay within the semester.");
      return;
    }
    if (action === "extra" && doesRuleMatchDate(selectedRule, date)) {
      setError("This rule already has a class on that date. Edit that class or choose another date.");
      return;
    }
    if (action === "move" && targetDate.length > 0 && doesRuleMatchDate(selectedRule, targetDate)) {
      setError("This rule already has a class on the target date. Choose another date.");
      return;
    }
    const payload: ExceptionPayload = {};
    if (action === "move") { payload.date = targetDate; }
    if ((action === "move" || action === "extra") && startTime.length > 0) {
      payload.start_time = startTime;
      payload.end_time = endTime;
    }
    if ((action === "extra" || action === "room_change") && location.trim().length > 0) {
      payload.location = location.trim();
    }
    if (action === "extra" || action === "teacher_change") { payload.teachers = [...teacherNames(teachers)]; }
    const input: ExceptionMutationInput = {
      date,
      rule_id: ruleId,
      action,
      payload,
      note: note.trim().length === 0 ? null : note.trim(),
      source: "manual",
    };
    setError(null);
    try {
      if (editingId === null) {
        await createMutation.mutateAsync(input);
      } else {
        await updateMutation.mutateAsync({ exceptionId: editingId, input });
      }
      resetForm();
    } catch (error_) {
      setError(error_ instanceof Error ? error_.message : "Could not save exception.");
    }
  };

  const removeException = async (exceptionId: string): Promise<void> => {
    try {
      await deleteMutation.mutateAsync(exceptionId);
    } catch (error_) {
      setError(error_ instanceof Error ? error_.message : "Could not delete exception.");
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">One-off schedule exceptions</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <div><Label>Class date</Label><Input type="date" value={date} onChange={(event) => { setDate(event.target.value); }} /></div>
          <div><Label>Action</Label><Select value={action} onValueChange={(value) => { const parsed = ExceptionActionSchema.safeParse(value); if (parsed.success) { setAction(parsed.data); } }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(ACTION_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>
          <div className="col-span-2"><Label>Timetable rule</Label><Select value={ruleId} onValueChange={setRuleId}><SelectTrigger><SelectValue placeholder="Choose class" /></SelectTrigger><SelectContent>{rules.map((rule) => <SelectItem key={rule.id} value={rule.id}>{subjectById.get(rule.subject_id)?.code ?? "Class"} · {DAY_LABELS[rule.day_of_week]} {rule.start_time.slice(0, 5)}</SelectItem>)}</SelectContent></Select></div>
          {action === "move" ? <div className="col-span-2"><Label>New date</Label><Input type="date" value={targetDate} onChange={(event) => { setTargetDate(event.target.value); }} /></div> : null}
          {action === "move" || action === "extra" ? <><div><Label>New start {action === "extra" ? "(optional)" : ""}</Label><Input type="time" value={startTime} onChange={(event) => { setStartTime(event.target.value); }} /></div><div><Label>New end {action === "extra" ? "(optional)" : ""}</Label><Input type="time" value={endTime} onChange={(event) => { setEndTime(event.target.value); }} /></div></> : null}
          {action === "extra" || action === "room_change" ? <div className="col-span-2"><Label>Location</Label><Input value={location} onChange={(event) => { setLocation(event.target.value); }} /></div> : null}
          {action === "extra" || action === "teacher_change" ? <div className="col-span-2"><Label>Teachers (comma-separated)</Label><Input value={teachers} onChange={(event) => { setTeachers(event.target.value); }} /></div> : null}
          <div className="col-span-2"><Label>Note (optional)</Label><Input value={note} onChange={(event) => { setNote(event.target.value); }} /></div>
        </div>
        {error === null ? null : <p className="text-xs text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button type="button" size="sm" disabled={saving || rules.length === 0} onClick={() => { void save(); }}>{editingId === null ? "Add exception" : "Save exception"}</Button>
          {editingId === null ? null : <Button type="button" size="sm" variant="outline" onClick={resetForm}>Cancel edit</Button>}
        </div>
        <div className="space-y-2">
          {(exceptionsQuery.data ?? []).map((exception) => {
            const rule = exception.rule_id === null ? undefined : ruleById.get(exception.rule_id);
            const subjectCode = rule === undefined ? "Removed rule" : subjectById.get(rule.subject_id)?.code ?? "Class";
            return (
              <div key={exception.id} className="flex items-center gap-2 rounded-md border border-border p-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{ACTION_LABELS[exception.action]} · {subjectCode}</p>
                  <p className="text-muted-foreground">{formatShortDate(exception.date)}{exception.note === null ? "" : ` · ${exception.note}`}</p>
                </div>
                <Button type="button" size="icon" variant="ghost" aria-label="Edit exception" onClick={() => { editException(exception); }}><Pencil className="h-3.5 w-3.5" /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label="Delete exception" disabled={deleteMutation.isPending} onClick={() => { void removeException(exception.id); }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
