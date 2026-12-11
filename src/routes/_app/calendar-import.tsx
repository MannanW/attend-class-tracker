import type { ReactElement } from "react";
import { useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/lib/auth-context";
import type { CalendarEventMutationInput, CalendarEventScope, CalendarEventScopeTarget, CalendarEventType, ParsedCalendarResult } from "@/lib/domain";
import { normalizeCalendarEventInput, normalizeParsedCalendar } from "@/lib/domain";
import { CalendarParserResponseSchema, clearOcrDraft, getOcrDraft, setOcrDraft } from "@/lib/ocr-draft";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { getRequiredBackend, useCreateCalendarEventMutation } from "@/lib/use-attend-data";

export const Route = createFileRoute("/_app/calendar-import")({
  component: CalendarImportPage,
});

type EditableTarget = {
  readonly subject_codes: string;
  readonly start_time: string;
  readonly end_time: string;
};

type EditableEvent = {
  readonly title: string;
  readonly type: CalendarEventType;
  readonly start_date: string;
  readonly end_date: string;
  readonly end_tbd: boolean;
  readonly suppress_classes: boolean;
  readonly scope: CalendarEventScope;
  readonly target: EditableTarget;
};

function editableEvents(result: ParsedCalendarResult): ReadonlyArray<EditableEvent> {
  return result.events.map((event) => ({
    title: event.title,
    type: event.type,
    start_date: event.start_date,
    end_date: event.end_date ?? "",
    end_tbd: event.end_tbd,
    suppress_classes: event.suppress_classes,
    scope: event.scope,
    target: {
      subject_codes: event.scope_target?.subject_codes?.join(", ") ?? "",
      start_time: event.scope_target?.start_time ?? "",
      end_time: event.scope_target?.end_time ?? "",
    },
  }));
}

function eventInput(event: EditableEvent): CalendarEventMutationInput {
  if (event.title.trim().length === 0 || event.start_date.length === 0) { throw new Error("Every event needs a title and start date."); }
  if (event.end_date.length > 0 && event.end_date < event.start_date) { throw new Error("Event end date cannot precede its start date."); }
  let scopeTarget: CalendarEventScopeTarget | null = null;
  if (event.scope === "single_day") {
    scopeTarget = { date: event.start_date };
  } else if (event.scope === "single_slot") {
    const codes = event.target.subject_codes.split(",").map((code) => code.trim()).filter((code) => code.length > 0);
    const hasTime = event.target.start_time.length > 0 && event.target.end_time.length > 0 && event.target.end_time > event.target.start_time;
    if (codes.length === 0 && !hasTime) { throw new Error("Single-slot events need subject codes or a valid time range."); }
    scopeTarget = { date: event.start_date };
    if (codes.length > 0) { scopeTarget.subject_codes = codes; }
    if (hasTime) {
      scopeTarget.start_time = event.target.start_time;
      scopeTarget.end_time = event.target.end_time;
    }
  }
  return {
    title: event.title.trim(),
    type: event.type,
    start_date: event.start_date,
    end_date: event.end_tbd || event.end_date.length === 0 ? null : event.end_date,
    end_tbd: event.end_tbd,
    suppress_classes: event.suppress_classes,
    scope: event.scope,
    scope_target: scopeTarget,
  };
}

function CalendarImportPage(): ReactElement {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [draft, setDraft] = useState(() => getOcrDraft("calendar"));
  const [events, setEvents] = useState<ReadonlyArray<EditableEvent>>(() => {
    const current = getOcrDraft("calendar");
    return current === null ? [] : editableEvents(current.parsed);
  });
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const [loading, setLoading] = useState(false);
  const ownerId = user?.id;
  const schedule = ownerId === undefined || profile?.sem_start === null || profile?.sem_start === undefined
    ? undefined
    : { userId: ownerId, semStart: profile.sem_start, semEnd: profile.sem_end };
  const createEvent = useCreateCalendarEventMutation(ownerId, schedule);

  const handleRetry = async (): Promise<void> => {
    if (draft === null) { return; }
    setLoading(true);
    setErrors([]);
    try {
      const client = getSupabaseBrowserClient();
      if (client === null) { throw new Error("Supabase is not configured."); }
      const response = CalendarParserResponseSchema.parse(await client.functions.invoke("parse-calendar-pdf", {
        body: { pdf_base64: draft.base64 },
      }));
      if (response.error !== null) { throw new Error(response.error.message); }
      if (response.data === null) { throw new Error("The parser returned no calendar events."); }
      const parsed = normalizeParsedCalendar(response.data);
      const next = { kind: "calendar", parsed, base64: draft.base64 } as const;
      setOcrDraft(next);
      setDraft(next);
      setEvents(editableEvents(parsed));
      toast.success("Calendar parsed again");
    } catch (error) {
      setErrors([error instanceof Error ? error.message : "Retry failed."]);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (): Promise<void> => {
    if (ownerId === undefined) { setErrors(["Sign in required."]); return; }
    setLoading(true);
    setErrors([]);
    try {
      const inputs = events.map((event) => normalizeCalendarEventInput(eventInput(event)));
      const backend = getRequiredBackend();
      const existing = await backend.listCalendarEvents(ownerId);
      const keys = new Set(existing.map((event) => [event.type, event.title, event.start_date, event.scope].join("|")));
      const eventIds: Array<string> = [];
      const pendingInputs = inputs.filter((input) => {
        const key = [input.type, input.title, input.start_date, input.scope].join("|");
        if (keys.has(key)) { return false; }
        keys.add(key);
        return true;
      });
      const eventResults = await Promise.allSettled(pendingInputs.map((input) => createEvent.mutateAsync(input)));
      for (const result of eventResults) {
        if (result.status === "fulfilled") { eventIds.push(result.value.id); }
      }
      const failedEvent = eventResults.find((result) => result.status === "rejected");
      if (failedEvent !== undefined) { throw failedEvent.reason; }
      await backend.writeAuditLog(ownerId, "calendar_pdf_import", crypto.randomUUID(), null, {
        counts: { events: eventIds.length },
        item_ids: { event_ids: eventIds },
      }, "ocr");
      clearOcrDraft();
      toast.success("Calendar events imported");
      await navigate({ to: "/calendar" });
    } catch (error) {
      setErrors([
        error instanceof Error ? error.message : "Import failed.",
        "Events already saved are kept. Fix the error and confirm again to resume without duplicating them.",
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (draft === null) {
    return (
      <Card><CardContent className="space-y-3 p-5">
        <p className="text-sm">No calendar import is available. Choose a PDF again or use manual entry.</p>
        <Button type="button" onClick={() => { void navigate({ to: "/calendar" }); }}>Back to calendar</Button>
      </CardContent></Card>
    );
  }

  return (
    <div className="space-y-4 pb-20">
      <div className="flex items-center justify-between">
        <div><h1 className="text-lg font-semibold">Review calendar import</h1><p className="text-xs text-muted-foreground">Edit parsed events before saving.</p></div>
        <Button type="button" variant="outline" size="sm" onClick={() => { void navigate({ to: "/calendar" }); }}>Manual entry</Button>
      </div>
      {errors.map((message) => <p key={message} className="text-sm text-destructive">{message}</p>)}
      {events.map((event, index) => (
        <Card key={index}>
          <CardHeader><CardTitle>Event {index + 1}</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Title</Label><Input value={event.title} onChange={(change) => { const next = [...events]; next[index] = { ...event, title: change.target.value }; setEvents(next); }} /></div>
            <div><Label>Type</Label><Select value={event.type} onValueChange={(value) => { if (value !== "holiday" && value !== "break" && value !== "exam" && value !== "event") { return; } const next = [...events]; next[index] = { ...event, type: value }; setEvents(next); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="holiday">Holiday</SelectItem><SelectItem value="break">Break</SelectItem><SelectItem value="exam">Exam</SelectItem><SelectItem value="event">Event</SelectItem></SelectContent></Select></div>
            <div><Label>Scope</Label><Select value={event.scope} onValueChange={(value) => { if (value !== "full_period" && value !== "single_day" && value !== "single_slot") { return; } const next = [...events]; next[index] = { ...event, scope: value }; setEvents(next); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="full_period">Full period</SelectItem><SelectItem value="single_day">Single day</SelectItem><SelectItem value="single_slot">Single slot</SelectItem></SelectContent></Select></div>
            <div><Label>Start date</Label><Input type="date" value={event.start_date} onChange={(change) => { const next = [...events]; next[index] = { ...event, start_date: change.target.value }; setEvents(next); }} /></div>
            <div><Label>End date</Label><Input type="date" disabled={event.end_tbd} value={event.end_date} onChange={(change) => { const next = [...events]; next[index] = { ...event, end_date: change.target.value }; setEvents(next); }} /></div>
            <Label className="flex items-center gap-2"><Checkbox checked={event.end_tbd} onCheckedChange={(checked) => { const next = [...events]; next[index] = { ...event, end_tbd: checked === true }; setEvents(next); }} />End to be decided</Label>
            <Label className="flex items-center gap-2"><Checkbox checked={event.suppress_classes} onCheckedChange={(checked) => { const next = [...events]; next[index] = { ...event, suppress_classes: checked === true }; setEvents(next); }} />Suppress classes</Label>
            {event.scope === "single_slot" ? <div className="col-span-2 grid grid-cols-2 gap-2"><div className="col-span-2"><Label>Subject codes</Label><Input value={event.target.subject_codes} onChange={(change) => { const next = [...events]; next[index] = { ...event, target: { ...event.target, subject_codes: change.target.value } }; setEvents(next); }} /></div><div><Label>Start time</Label><Input type="time" value={event.target.start_time} onChange={(change) => { const next = [...events]; next[index] = { ...event, target: { ...event.target, start_time: change.target.value } }; setEvents(next); }} /></div><div><Label>End time</Label><Input type="time" value={event.target.end_time} onChange={(change) => { const next = [...events]; next[index] = { ...event, target: { ...event.target, end_time: change.target.value } }; setEvents(next); }} /></div></div> : null}
          </CardContent>
        </Card>
      ))}
      <div className="flex justify-between">
        <Button type="button" variant="outline" disabled={loading} onClick={() => { void handleRetry(); }}>Retry</Button>
        <Button type="button" disabled={loading || events.length === 0} onClick={() => { void handleConfirm(); }}>{loading ? "Working..." : "Confirm import"}</Button>
      </div>
    </div>
  );
}

