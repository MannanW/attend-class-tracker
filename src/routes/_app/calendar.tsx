import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Upload } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/lib/auth-context";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { fileToBase64, validatePdfFile } from "@/lib/image-utils";
import { CalendarParserResponseSchema, setOcrDraft } from "@/lib/ocr-draft";
import type {
  AttendanceStatus,
  AuditLogData,
  CalendarEvent,
  CalendarEventMutationInput,
  CalendarEventScope,
  CalendarEventScopeTarget,
  CalendarEventType,
  ClassInstance,
  SubjectWithTeachers,
} from "@/lib/domain";
import { getSubjectColorToken, normalizeParsedCalendar } from "@/lib/domain";
import {
  addDays,
  daysBetween,
  formatShortDate,
  formatTimeLabel,
  getMondayOfWeek,
  getTodayKolkataDate,
  parseDateOnly,
} from "@/lib/kolkata-date";
import { getOpenEndedExamsDueForReview } from "@/lib/timetable";
import {
  useCalendarEventsQuery,
  useClassInstancesQuery,
  useCreateCalendarEventMutation,
  useDeleteCalendarEventMutation,
  useMarkAttendanceMutation,
  useSubjectsQuery,
  useUpdateCalendarEventMutation,
} from "@/lib/use-attend-data";
import { cn, formatError } from "@/lib/utils";

export const Route = createFileRoute("/_app/calendar")({
  component: CalendarPage,
});

const WEEKDAY_LABELS: ReadonlyArray<string> = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ATTENDANCE_ACTIONS: ReadonlyArray<Exclude<AttendanceStatus, "pending">> = ["present", "absent", "proxy", "cancelled"];
const MONTH_NAMES: ReadonlyArray<string> = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function firstOfMonth(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`;
}

export function prevMonth(month: string): string {
  return firstOfMonth(addDays(month, -1));
}

export function nextMonth(month: string): string {
  return firstOfMonth(addDays(month, 35));
}

export function buildGrid(month: string): ReadonlyArray<string> {
  const first = firstOfMonth(month);
  const start = getMondayOfWeek(first);
  const grid: Array<string> = [];
  let cursor = start;
  for (let i = 0; i < 42; i += 1) {
    grid.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return grid;
}

function monthLabel(month: string): string {
  const { year, month: monthNumber } = parseDateOnly(month);
  return `${MONTH_NAMES[monthNumber - 1] ?? "Month"} ${year}`;
}

function eventActiveOnDate(event: CalendarEvent, date: string): boolean {
  if (event.scope === "single_day") {
    return event.start_date === date;
  }
  if (event.scope === "full_period") {
    const end = event.end_tbd || event.end_date === null ? null : event.end_date;
    return date >= event.start_date && (end === null || date <= end);
  }
  if (event.scope === "single_slot") {
    return event.start_date === date;
  }
  return false;
}

function isCalendarEventType(value: string): value is CalendarEventType {
  return value === "holiday" || value === "break" || value === "exam" || value === "event";
}

function isCalendarEventScope(value: string): value is CalendarEventScope {
  return value === "full_period" || value === "single_day" || value === "single_slot";
}

function isAuditLogData(value: unknown): value is AuditLogData {
  return value === null || typeof value === "object";
}

type CalendarEventDraft = {
  readonly title: string;
  readonly type: CalendarEventType;
  readonly start_date: string;
  readonly end_date: string;
  readonly end_tbd: boolean;
  readonly suppress_classes: boolean;
  readonly scope: CalendarEventScope;
  readonly subject_codes: string;
  readonly start_time: string;
  readonly end_time: string;
};

function blankEventDraft(date: string): CalendarEventDraft {
  return {
    title: "",
    type: "event",
    start_date: date,
    end_date: "",
    end_tbd: false,
    suppress_classes: true,
    scope: "full_period",
    subject_codes: "",
    start_time: "",
    end_time: "",
  };
}

function statusChipClass(status: AttendanceStatus): string {
  if (status === "present") {
    return "border-success/50 bg-success/20 text-success";
  }
  if (status === "absent") {
    return "border-danger/50 bg-danger/20 text-danger";
  }
  if (status === "proxy") {
    return "border-warning/50 bg-warning/20 text-warning";
  }
  return "border-muted-foreground/40 bg-muted text-muted-foreground";
}

function CalendarPage(): ReactElement {
  const { user, profile } = useAuth();
  const today = getTodayKolkataDate();
  const [month, setMonth] = useState<string>(today.replace(/-\d{2}$/u, "-01"));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [importing, setImporting] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [createDraft, setCreateDraft] = useState<CalendarEventDraft>(() => blankEventDraft(today));
  const [pendingEndDates, setPendingEndDates] = useState<Readonly<Record<string, string>>>({});

  const eventsQuery = useCalendarEventsQuery(user?.id);
  const instancesQuery = useClassInstancesQuery(user?.id);
  const subjectsQuery = useSubjectsQuery(user?.id);
  const schedule = {
    userId: user?.id,
    semStart: profile?.sem_start ?? null,
    semEnd: profile?.sem_end ?? null,
  };
  const createEventMutation = useCreateCalendarEventMutation(user?.id, schedule);
  const updateEventMutation = useUpdateCalendarEventMutation(user?.id, schedule);
  const deleteEventMutation = useDeleteCalendarEventMutation(user?.id, schedule);
  const markAttendanceMutation = useMarkAttendanceMutation(user?.id);

  const events = eventsQuery.data ?? [];
  const instances = instancesQuery.data ?? [];
  const subjects = subjectsQuery.data ?? [];

  const subjectById = new Map<string, SubjectWithTeachers>();
  for (const subject of subjects) {
    subjectById.set(subject.id, subject);
  }

  const sortedInstances = [...instances].toSorted(
    (a, b) => (a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0),
  );

  const classesByDate = new Map<string, ReadonlyArray<ClassInstance>>();
  for (const instance of sortedInstances) {
    const existing = classesByDate.get(instance.date) ?? [];
    classesByDate.set(instance.date, [...existing, instance]);
  }

  const grid = buildGrid(month);
  const dueExams = getOpenEndedExamsDueForReview(events, today);

  const dayClasses =
    selectedDate === null ? [] : (classesByDate.get(selectedDate) ?? []);
  const dayEvents =
    selectedDate === null ? [] : events.filter((event) => eventActiveOnDate(event, selectedDate));

  const handleMarkAttendance = async (
    instanceId: string,
    status: Exclude<AttendanceStatus, "pending">,
  ): Promise<void> => {
    try {
      await markAttendanceMutation.mutateAsync({ instanceId, status });
      toast.success("Attendance updated");
    } catch (error) {
      toast.error(formatError(error instanceof Error ? error : { message: String(error) }));
    }
  };

  const handleCreateEvent = async (): Promise<void> => {
    if (createDraft.title.trim().length === 0) {
      return;
    }
    const subjectCodes = createDraft.subject_codes.split(",").map((code) => code.trim()).filter((code) => code.length > 0);
    const hasTimeRange = createDraft.start_time.length > 0 && createDraft.end_time.length > 0;
    let scopeTarget: CalendarEventScopeTarget | null = null;
    if (createDraft.scope === "single_slot") {
      scopeTarget = { date: createDraft.start_date };
      if (subjectCodes.length > 0) { scopeTarget.subject_codes = subjectCodes; }
      if (hasTimeRange) {
        scopeTarget.start_time = createDraft.start_time;
        scopeTarget.end_time = createDraft.end_time;
      }
    }
    const input: CalendarEventMutationInput = {
      type: createDraft.type,
      title: createDraft.title.trim(),
      start_date: createDraft.start_date,
      end_date: createDraft.scope === "full_period" && !createDraft.end_tbd && createDraft.end_date.length > 0 ? createDraft.end_date : null,
      end_tbd: createDraft.scope === "full_period" && createDraft.end_tbd,
      suppress_classes: createDraft.suppress_classes,
      scope: createDraft.scope,
      scope_target: scopeTarget,
    };
    try {
      const ownerId = user?.id ?? "";
      if (ownerId.length === 0) {
        return;
      }
        const wasEditing = editingEventId !== null;
        if (editingEventId === null) {
          await createEventMutation.mutateAsync(input);
        } else {
          await updateEventMutation.mutateAsync({ eventId: editingEventId, input });
        }
        setCreateDraft(blankEventDraft(today));
        setEditingEventId(null);
        setCreateOpen(false);
        toast.success(wasEditing ? "Event updated" : "Event created");
    } catch (error) {
      toast.error(formatError(error instanceof Error ? error : { message: String(error) }));
    }
  };

  const handleEditEvent = (event: CalendarEvent): void => {
    setEditingEventId(event.id);
    setCreateDraft({
      title: event.title,
      type: event.type,
      start_date: event.start_date,
      end_date: event.end_date ?? "",
      end_tbd: event.end_tbd,
      suppress_classes: event.suppress_classes,
      scope: event.scope,
      subject_codes: event.scope_target?.subject_codes?.join(", ") ?? "",
      start_time: event.scope_target?.start_time?.slice(0, 5) ?? "",
      end_time: event.scope_target?.end_time?.slice(0, 5) ?? "",
    });
    setCreateOpen(true);
  };

  const handleMarkExamEnded = async (event: CalendarEvent, endDate: string): Promise<void> => {
    setPendingEndDates({ ...pendingEndDates, [event.id]: endDate });
    try {
      const ownerId = user?.id ?? "";
      if (ownerId.length === 0) {
        return;
      }
        const input: CalendarEventMutationInput = {
        type: event.type,
        title: event.title,
        start_date: event.start_date,
        end_date: endDate,
        end_tbd: false,
        suppress_classes: event.suppress_classes,
        scope: event.scope,
        scope_target: isAuditLogData(event.scope_target) ? event.scope_target : null,
        };
        await updateEventMutation.mutateAsync({ eventId: event.id, input });
        setPendingEndDates(
        Object.fromEntries(Object.entries(pendingEndDates).filter(([key]) => key !== event.id)),
        );
        toast.success("Exam period ended");
    } catch (error) {
      setPendingEndDates(
        Object.fromEntries(Object.entries(pendingEndDates).filter(([key]) => key !== event.id)),
      );
      toast.error(formatError(error instanceof Error ? error : { message: String(error) }));
    }
  };



  const handleImportCalendar = async (file: File): Promise<void> => {
    setImporting(true);
    try {
      validatePdfFile(file);
      const client = getSupabaseBrowserClient();
      if (client === null) { throw new Error("Supabase is not configured."); }
      const base64 = await fileToBase64(file);
      const response = CalendarParserResponseSchema.parse(await client.functions.invoke("parse-calendar-pdf", {
        body: { pdf_base64: base64 },
      }));
      if (response.error !== null) { throw new Error(response.error.message); }
      if (response.data === null) { throw new Error("The parser returned no calendar events."); }
      const parsed = normalizeParsedCalendar(response.data);
      setOcrDraft({ kind: "calendar", parsed, base64 });
      await navigate({ to: "/calendar-import" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed.";
      toast.error(message + " Use manual entry instead.");
    } finally {
      setImporting(false);
    }
  };
  const handleDeleteEvent = async (event: CalendarEvent): Promise<void> => {
    if (!window.confirm(`Delete "${event.title}"?`)) {
      return;
    }
    try {
      const ownerId = user?.id ?? "";
      if (ownerId.length === 0) {
        return;
      }
        await deleteEventMutation.mutateAsync(event.id);
        toast.success("Event deleted");
    } catch (error) {
      toast.error(formatError(error instanceof Error ? error : { message: String(error) }));
    }
  };

  return (
    <div className="space-y-4">
      <input
        type="file"
        accept="application/pdf"
        ref={fileInputRef}
        hidden
        onChange={(eventTarget) => {
          const file = eventTarget.currentTarget.files?.[0];
          if (file !== undefined) {
            void handleImportCalendar(file);
          }
          eventTarget.currentTarget.value = "";
        }}
      />
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-foreground">Calendar</h1>
        <p className="text-xs text-muted-foreground">
          Class instances and calendar events in Asia/Kolkata dates.
        </p>
      </div>

      {dueExams.length > 0 && (
        <Card className="bg-warning/10 border-warning/20">
          <CardContent className="p-3 space-y-2">
            <p className="text-sm font-medium text-warning-foreground">
              Has the exam period ended?
            </p>
            {dueExams.map((exam) => {
              const daysActive = daysBetween(exam.start_date, today);
              const pendingValue = pendingEndDates[exam.id];
              return (
                <div key={exam.id} className="flex flex-col gap-2 sm:flex-row sm:items-end sm:gap-3">
                  <div className="flex-1">
                    <p className="text-xs">{exam.title}</p>
                    <p className="text-[10px] text-muted-foreground">
                      Started {formatShortDate(exam.start_date)} · {daysActive} days ago
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="date"
                      value={pendingValue ?? today}
                      onChange={(eventTarget) => {
                        setPendingEndDates({ ...pendingEndDates, [exam.id]: eventTarget.currentTarget.value });
                      }}
                      disabled={updateEventMutation.isPending}
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => { void handleMarkExamEnded(exam, pendingValue ?? today); }}
                      disabled={updateEventMutation.isPending}
                    >
                      Mark ended
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" onClick={() => {
            setEditingEventId(null);
            setCreateDraft(blankEventDraft(selectedDate ?? today));
            setCreateOpen(true);
          }}>
            Add event
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={importing}
            onClick={() => { fileInputRef.current?.click(); }}
            className="gap-1.5"
          >
            <Upload className="h-4 w-4" />
            <span>Import (AI)</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => { setMonth(prevMonth(month)); }}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => { setMonth(nextMonth(month)); }}>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
        <span className="text-sm font-semibold">{monthLabel(month)}</span>
      </div>

      <div className="grid grid-cols-7 gap-1 border border-border/60 rounded-lg bg-card/50">
        {WEEKDAY_LABELS.map((label) => (
          <div key={label} className="text-[10px] font-semibold text-muted-foreground text-center py-2">
            {label}
          </div>
        ))}
        {grid.map((date) => {
          const inMonth = date.slice(0, 7) === month.slice(0, 7);
          const classesForDate = classesByDate.get(date) ?? [];
          const eventsForDate = events.filter((event) => eventActiveOnDate(event, date));
          const selected = selectedDate !== null && date === selectedDate;
          const isToday = date === today;
          const firstClass = classesForDate[0];
          const colorToken = firstClass === undefined ? undefined : getSubjectColorToken(subjectById.get(firstClass.subject_id)?.color ?? "sky");
          return (
            <Button
              key={date}
              type="button"
              variant={selected ? "default" : "ghost"}
              onClick={() => { setSelectedDate(date); }}
              className={cn(
                "aspect-square rounded-lg border-transparent p-0 text-xs leading-none",
                inMonth ? "" : "text-muted-foreground/40",
                isToday ? "border ring-1 ring-inset ring-primary" : "",
                selected ? "bg-primary text-primary-foreground" : "",
                colorToken === undefined ? "" : `border-l-2 ${colorToken.borderClass}`,
              )}
              disabled={!inMonth}
            >
              <span className="block text-center">{Number(date.slice(8, 10))}</span>
              <div className="flex justify-center gap-0.5 mt-1">
                {classesForDate.slice(0, 3).map((instance) => {
                  const subject = subjectById.get(instance.subject_id);
                  const token = getSubjectColorToken(subject?.color ?? "sky");
                  return (
                    <span
                      key={instance.id}
                      className={cn(token.dotClass, "h-1.5 w-1.5 rounded-full")}
                      title={subject?.name ?? "Class"}
                    />
                  );
                })}
                {classesForDate.length > 3 ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-muted text-[10px] leading-none flex items-center justify-center">
                    +{classesForDate.length - 3}
                  </span>
                ) : null}
                {eventsForDate.length > 0 && classesForDate.length === 0 ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-border text-[10px] leading-none flex items-center justify-center text-muted-foreground">
                    ·
                  </span>
                ) : null}
              </div>
            </Button>
          );
        })}
      </div>

      {selectedDate === null && (
        <Card className="mt-4 bg-card/50">
          <CardContent className="p-8 text-center">
            <p className="text-xs text-muted-foreground">Tap a day to view its classes and events.</p>
          </CardContent>
        </Card>
      )}

      {selectedDate !== null && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{formatShortDate(selectedDate)}</CardTitle>
            {selectedDate === today && <p className="text-xs text-muted-foreground">Today</p>}
          </CardHeader>
          <CardContent className="space-y-3">
            <section>
              <h2 className="text-xs font-semibold text-muted-foreground">Classes</h2>
              {dayClasses.length === 0 ? (
                <p className="text-xs text-muted-foreground">No classes</p>
              ) : (
                dayClasses.map((instance) => {
                  const subject = subjectById.get(instance.subject_id);
                  return (
                    <div
                      key={instance.id}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg border bg-background/50"
                    >
                      <span className="text-xs font-medium">
                        {formatTimeLabel(instance.start_time)}-{formatTimeLabel(instance.end_time)}
                      </span>
                      <span className="flex-1 text-xs">{subject?.name ?? "Subject"}</span>
                      <span className="text-xs text-muted-foreground">{instance.location}</span>
                      <span className="text-xs text-muted-foreground">
                        {instance.teachers.join(", ") || "—"}
                      </span>
                      <span className={cn("text-xs border rounded-full px-2 py-0.5", statusChipClass(instance.status))}>
                        {instance.status}
                      </span>
                      <div className="flex gap-1">
                        {ATTENDANCE_ACTIONS.map((status) => (
                          <Button
                            key={status}
                            type="button"
                            size="sm"
                            disabled={markAttendanceMutation.isPending || instance.status === status}
                            onClick={() => { void handleMarkAttendance(instance.id, status); }}
                          >
                            {status.charAt(0).toUpperCase() + status.slice(1)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </section>

            <section>
              <h2 className="text-xs font-semibold text-muted-foreground">Events</h2>
              {dayEvents.length === 0 ? (
                <p className="text-xs text-muted-foreground">No events</p>
              ) : (
                dayEvents.map((event) => (
                  <div
                    key={event.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border bg-background/50"
                  >
                    <div>
                      <p className="text-sm">{event.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {event.type}
                        {event.end_date === null ? "" : ` · ${formatShortDate(event.end_date)}`}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button type="button" size="sm" variant="outline" onClick={() => { handleEditEvent(event); }}>Edit</Button>
                      <Button type="button" size="sm" variant="destructive" onClick={() => { void handleDeleteEvent(event); }}>Delete</Button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </CardContent>
        </Card>
      )}

      {createOpen && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{editingEventId === null ? "Add calendar event" : "Edit calendar event"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="event-title">Title</Label>
                <Input
                  id="event-title"
                  value={createDraft.title}
                  onChange={(eventTarget) =>
                    { setCreateDraft({ ...createDraft, title: eventTarget.currentTarget.value }); }
                  }
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="event-type">Type</Label>
                <Select
                  value={createDraft.type}
                  onValueChange={(value) => {
                    if (isCalendarEventType(value)) {
                      setCreateDraft({ ...createDraft, type: value });
                    }
                  }}
                >
                  <SelectTrigger id="event-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="holiday">Holiday</SelectItem>
                    <SelectItem value="break">Break</SelectItem>
                    <SelectItem value="exam">Exam</SelectItem>
                    <SelectItem value="event">Event</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="event-date">Date</Label>
                <Input
                  id="event-date"
                  type="date"
                  value={createDraft.start_date}
                  onChange={(eventTarget) =>
                    { setCreateDraft({ ...createDraft, start_date: eventTarget.currentTarget.value }); }
                  }
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="event-scope">Scope</Label>
                <Select
                  value={createDraft.scope}
                  onValueChange={(value) => {
                    if (isCalendarEventScope(value)) {
                      setCreateDraft({ ...createDraft, scope: value });
                    }
                  }}
                >
                  <SelectTrigger id="event-scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="full_period">Full period</SelectItem>
                    <SelectItem value="single_day">Single day</SelectItem>
                    <SelectItem value="single_slot">Single slot</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {createDraft.scope === "full_period" ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="event-end-date">End date (optional)</Label>
                  <Input id="event-end-date" type="date" value={createDraft.end_date} disabled={createDraft.end_tbd} onChange={(eventTarget) => { setCreateDraft({ ...createDraft, end_date: eventTarget.currentTarget.value }); }} />
                </div>
                <label className="flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={createDraft.end_tbd} onChange={(eventTarget) => { setCreateDraft({ ...createDraft, end_tbd: eventTarget.currentTarget.checked }); }} />End date to be decided</label>
              </div>
            ) : null}
            {createDraft.scope === "single_slot" ? (
              <div className="space-y-3">
                <div className="flex flex-col gap-1"><Label htmlFor="event-subjects">Subject codes (comma-separated)</Label><Input id="event-subjects" value={createDraft.subject_codes} onChange={(eventTarget) => { setCreateDraft({ ...createDraft, subject_codes: eventTarget.currentTarget.value }); }} /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1"><Label htmlFor="event-start-time">Start time</Label><Input id="event-start-time" type="time" value={createDraft.start_time} onChange={(eventTarget) => { setCreateDraft({ ...createDraft, start_time: eventTarget.currentTarget.value }); }} /></div>
                  <div className="flex flex-col gap-1"><Label htmlFor="event-end-time">End time</Label><Input id="event-end-time" type="time" value={createDraft.end_time} onChange={(eventTarget) => { setCreateDraft({ ...createDraft, end_time: eventTarget.currentTarget.value }); }} /></div>
                </div>
                <p className="text-[11px] text-muted-foreground">Provide subject codes, a time range, or both.</p>
              </div>
            ) : null}
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={createDraft.suppress_classes} onChange={(eventTarget) => { setCreateDraft({ ...createDraft, suppress_classes: eventTarget.currentTarget.checked }); }} />Suppress matching classes</label>
            <div className="flex items-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => { setCreateOpen(false); setEditingEventId(null); }}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={createEventMutation.isPending || updateEventMutation.isPending || createDraft.title.trim().length === 0}
                onClick={() => { void handleCreateEvent(); }}
              >
                {editingEventId === null ? "Create" : "Save changes"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
