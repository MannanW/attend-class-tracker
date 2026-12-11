import type { ReactElement } from "react";
import { useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/lib/auth-context";
import type { ParsedTimetableResult, SubjectType } from "@/lib/domain";
import { normalizeParsedTimetable } from "@/lib/domain";
import { getMondayOfWeek, normalizeTimeString } from "@/lib/kolkata-date";
import { clearOcrDraft, getOcrDraft, setOcrDraft, TimetableParserResponseSchema } from "@/lib/ocr-draft";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { getRequiredBackend, useCreateSubjectMutation, useCreateTimetableRuleMutation } from "@/lib/use-attend-data";

export const Route = createFileRoute("/_app/timetable-import")({
  component: TimetableImportPage,
});

type EditableSubject = {
  readonly code: string;
  readonly name: string;
  readonly type: SubjectType;
  readonly teachers: string;
  readonly counts_as: number;
};

type EditableSlot = {
  readonly day: number;
  readonly start_time: string;
  readonly end_time: string;
  readonly subject_code: string;
  readonly location: string;
  readonly teachers: string;
  readonly recurrence: "every_week" | "alternate";
  readonly anchor_week_start: string | null;
};

function editableSubjects(result: ParsedTimetableResult): ReadonlyArray<EditableSubject> {
  return result.subjects.map((subject) => ({
    code: subject.code,
    name: subject.name,
    type: subject.type,
    teachers: subject.teachers.join(", "),
    counts_as: subject.counts_as,
  }));
}

function editableSlots(result: ParsedTimetableResult): ReadonlyArray<EditableSlot> {
  return result.slots.map((slot) => ({
    day: slot.day,
    start_time: slot.start_time.slice(0, 5),
    end_time: slot.end_time.slice(0, 5),
    subject_code: slot.subject_code,
    location: slot.location,
    teachers: slot.teachers.join(", "),
    recurrence: slot.recurrence,
    anchor_week_start: slot.anchor_week_start,
  }));
}

function teachers(value: string): ReadonlyArray<string> {
  return value.split(",").map((name) => name.trim()).filter((name) => name.length > 0);
}

function validateImportInputs(
  inputSubjects: ReadonlyArray<EditableSubject>,
  inputSlots: ReadonlyArray<EditableSlot>,
) {
  const seenCodes = new Set<string>();
  const validatedSubjects = inputSubjects.map((subject) => {
    const code = subject.code.trim();
    const name = subject.name.trim();
    const key = code.toLowerCase();
    if (code.length === 0 || name.length === 0) { throw new Error("Every subject needs a code and name."); }
    if (!Number.isInteger(subject.counts_as) || subject.counts_as < 1) { throw new Error("Every subject weight must be an integer of at least 1."); }
    if (seenCodes.has(key)) { throw new Error("Duplicate subject code: " + code); }
    seenCodes.add(key);
    return { ...subject, code, name };
  });
  const validatedSlots = inputSlots.map((slot) => {
    const subjectCode = slot.subject_code.trim().toLowerCase();
    if (!seenCodes.has(subjectCode)) { throw new Error("Slot has an unknown subject: " + slot.subject_code); }
    if (!Number.isInteger(slot.day) || slot.day < 1 || slot.day > 5) { throw new Error("Every slot day must be between 1 and 5."); }
    const startTime = normalizeTimeString(slot.start_time);
    const endTime = normalizeTimeString(slot.end_time);
    if (endTime <= startTime) { throw new Error("Every slot must end after it starts."); }
    return {
      ...slot,
      subject_code: slot.subject_code.trim(),
      start_time: startTime,
      end_time: endTime,
      anchor_week_start: slot.recurrence === "alternate" && slot.anchor_week_start !== null
        ? getMondayOfWeek(slot.anchor_week_start)
        : slot.anchor_week_start,
    };
  });
  return { subjects: validatedSubjects, slots: validatedSlots };
}

function TimetableImportPage(): ReactElement {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [draft, setDraft] = useState(() => getOcrDraft("timetable"));
  const [subjects, setSubjects] = useState<ReadonlyArray<EditableSubject>>(() => {
    const current = getOcrDraft("timetable");
    return current === null ? [] : editableSubjects(current.parsed);
  });
  const [slots, setSlots] = useState<ReadonlyArray<EditableSlot>>(() => {
    const current = getOcrDraft("timetable");
    return current === null ? [] : editableSlots(current.parsed);
  });
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const [loading, setLoading] = useState(false);
  const ownerId = user?.id;
  const semStart = profile?.sem_start ?? null;
  const semEnd = profile?.sem_end ?? null;
  const createSubject = useCreateSubjectMutation(ownerId);
  const createRule = useCreateTimetableRuleMutation({ userId: ownerId, semStart, semEnd });

  const handleRetry = async (): Promise<void> => {
    if (draft === null) { return; }
    setLoading(true);
    setErrors([]);
    try {
      const client = getSupabaseBrowserClient();
      if (client === null) { throw new Error("Supabase is not configured."); }
      const response = TimetableParserResponseSchema.parse(await client.functions.invoke("parse-timetable", {
        body: { image_base64: draft.base64 },
      }));
      if (response.error !== null) { throw new Error(response.error.message); }
      if (response.data === null) { throw new Error("The parser returned no timetable."); }
      const parsed = normalizeParsedTimetable(response.data);
      const next = { kind: "timetable", parsed, base64: draft.base64 } as const;
      setOcrDraft(next);
      setDraft(next);
      setSubjects(editableSubjects(parsed));
      setSlots(editableSlots(parsed));
      toast.success("Timetable parsed again");
    } catch (error) {
      setErrors([error instanceof Error ? error.message : "Retry failed."]);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (): Promise<void> => {
    if (ownerId === undefined || semStart === null) {
      setErrors(["Complete onboarding before importing."]);
      return;
    }
    setLoading(true);
    setErrors([]);
    try {
      const validated = validateImportInputs(subjects, slots);
      const backend = getRequiredBackend();
      const existingSubjects = await backend.listSubjectsWithTeachers(ownerId);
      const subjectIds = new Map(existingSubjects.map((subject) => [subject.code.trim().toLowerCase(), subject.id]));
      const subjectIdsCreated: Array<string> = [];
      const subjectsToCreate = validated.subjects.filter((subject) => !subjectIds.has(subject.code.trim().toLowerCase()));
      const subjectResults = await Promise.allSettled(subjectsToCreate.map(async (subject) => ({
        subject,
        created: await createSubject.mutateAsync({
            code: subject.code.trim(),
            name: subject.name.trim(),
            type: subject.type,
            teachers: teachers(subject.teachers),
            is_mandatory: true,
            counts_as: subject.counts_as,
            color: "sky",
        }),
      })));
      for (const result of subjectResults) {
        if (result.status === "fulfilled") {
          subjectIds.set(result.value.subject.code.trim().toLowerCase(), result.value.created.id);
          subjectIdsCreated.push(result.value.created.id);
        }
      }
      const failedSubject = subjectResults.find((result) => result.status === "rejected");
      if (failedSubject !== undefined) { throw failedSubject.reason; }
      const existingRules = await backend.listTimetableRules(ownerId);
      const ruleKeys = new Set(existingRules.map((rule) => [
        rule.subject_id,
        rule.day_of_week,
        normalizeTimeString(rule.start_time),
        normalizeTimeString(rule.end_time),
        rule.valid_from,
        rule.recurrence,
        rule.anchor_week_start,
      ].join("|")));
      const ruleIds: Array<string> = [];
      const pendingRules = validated.slots.flatMap((slot) => {
        const subjectId = subjectIds.get(slot.subject_code.trim().toLowerCase());
        if (subjectId === undefined) { throw new Error("Slot has an unknown subject: " + slot.subject_code); }
        const startTime = normalizeTimeString(slot.start_time);
        const endTime = normalizeTimeString(slot.end_time);
        if (endTime <= startTime) { throw new Error("Every slot must end after it starts."); }
        const anchor = slot.recurrence === "alternate"
          ? getMondayOfWeek(slot.anchor_week_start ?? semStart)
          : getMondayOfWeek(semStart);
        const key = [subjectId, slot.day, startTime, endTime, semStart, slot.recurrence, anchor].join("|");
        if (ruleKeys.has(key)) { return []; }
        ruleKeys.add(key);
        return [{
          subject_id: subjectId,
          day_of_week: slot.day,
          start_time: startTime,
          end_time: endTime,
          location: slot.location.trim(),
          teachers: teachers(slot.teachers),
          recurrence: slot.recurrence,
          anchor_week_start: anchor,
          valid_from: semStart,
          valid_to: semEnd,
        }];
      });
      const ruleResults = await Promise.allSettled(pendingRules.map((input) => createRule.mutateAsync(input)));
      for (const result of ruleResults) {
        if (result.status === "fulfilled") { ruleIds.push(result.value.id); }
      }
      const failedRule = ruleResults.find((result) => result.status === "rejected");
      if (failedRule !== undefined) { throw failedRule.reason; }
      await backend.writeAuditLog(ownerId, "timetable_image_import", crypto.randomUUID(), null, {
        counts: { subjects: subjectIdsCreated.length, rules: ruleIds.length },
        item_ids: { subject_ids: subjectIdsCreated, rule_ids: ruleIds },
      }, "ocr");
      clearOcrDraft();
      toast.success("Timetable imported");
      await navigate({ to: "/timetable" });
    } catch (error) {
      setErrors([
        error instanceof Error ? error.message : "Import failed.",
        "Rows already saved are kept. Fix the error and confirm again to resume without duplicating them.",
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (draft === null) {
    return (
      <Card><CardContent className="space-y-3 p-5">
        <p className="text-sm">No timetable import is available. Choose a screenshot again or use manual entry.</p>
        <Button type="button" onClick={() => { void navigate({ to: "/timetable" }); }}>Back to timetable</Button>
      </CardContent></Card>
    );
  }

  return (
    <div className="space-y-4 pb-20">
      <div className="flex items-center justify-between">
        <div><h1 className="text-lg font-semibold">Review timetable import</h1><p className="text-xs text-muted-foreground">Edit OCR results before saving.</p></div>
        <Button type="button" variant="outline" size="sm" onClick={() => { void navigate({ to: "/timetable" }); }}>Manual entry</Button>
      </div>
      {errors.map((message) => <p key={message} className="text-sm text-destructive">{message}</p>)}
      <Card>
        <CardHeader><CardTitle>Subjects</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {subjects.map((subject, index) => (
            <div key={index} className="grid grid-cols-2 gap-2 border-b border-border pb-4">
              <div><Label>Code</Label><Input value={subject.code} onChange={(event) => { const next = [...subjects]; next[index] = { ...subject, code: event.target.value }; setSubjects(next); }} /></div>
              <div><Label>Name</Label><Input value={subject.name} onChange={(event) => { const next = [...subjects]; next[index] = { ...subject, name: event.target.value }; setSubjects(next); }} /></div>
              <div><Label>Type</Label><Select value={subject.type} onValueChange={(value) => { if (value !== "theory" && value !== "lab") { return; } const next = [...subjects]; next[index] = { ...subject, type: value }; setSubjects(next); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="theory">Theory</SelectItem><SelectItem value="lab">Lab</SelectItem></SelectContent></Select></div>
              <div><Label>Weight</Label><Input type="number" min={1} value={subject.counts_as} onChange={(event) => { const next = [...subjects]; next[index] = { ...subject, counts_as: Number(event.target.value) }; setSubjects(next); }} /></div>
              <div className="col-span-2"><Label>Teachers</Label><Input value={subject.teachers} onChange={(event) => { const next = [...subjects]; next[index] = { ...subject, teachers: event.target.value }; setSubjects(next); }} /></div>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Class slots</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {slots.map((slot, index) => (
            <div key={index} className="grid grid-cols-2 gap-2 border-b border-border pb-4">
              <div><Label>Day (1-5)</Label><Input type="number" min={1} max={5} value={slot.day} onChange={(event) => { const next = [...slots]; next[index] = { ...slot, day: Number(event.target.value) }; setSlots(next); }} /></div>
              <div><Label>Subject</Label><Select value={slot.subject_code} onValueChange={(value) => { const next = [...slots]; next[index] = { ...slot, subject_code: value }; setSlots(next); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{subjects.map((subject) => <SelectItem key={subject.code} value={subject.code}>{subject.code}</SelectItem>)}</SelectContent></Select></div>
              <div><Label>Start</Label><Input type="time" value={slot.start_time} onChange={(event) => { const next = [...slots]; next[index] = { ...slot, start_time: event.target.value }; setSlots(next); }} /></div>
              <div><Label>End</Label><Input type="time" value={slot.end_time} onChange={(event) => { const next = [...slots]; next[index] = { ...slot, end_time: event.target.value }; setSlots(next); }} /></div>
              <div><Label>Location</Label><Input value={slot.location} onChange={(event) => { const next = [...slots]; next[index] = { ...slot, location: event.target.value }; setSlots(next); }} /></div>
              <div><Label>Teachers</Label><Input value={slot.teachers} onChange={(event) => { const next = [...slots]; next[index] = { ...slot, teachers: event.target.value }; setSlots(next); }} /></div>
              <div><Label>Recurrence</Label><Select value={slot.recurrence} onValueChange={(value) => { if (value !== "every_week" && value !== "alternate") { return; } const next = [...slots]; next[index] = { ...slot, recurrence: value }; setSlots(next); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="every_week">Every week</SelectItem><SelectItem value="alternate">Alternate</SelectItem></SelectContent></Select></div>
              {slot.recurrence === "alternate" ? <div><Label>Anchor week</Label><Input type="date" value={slot.anchor_week_start ?? getMondayOfWeek(semStart ?? "")} onChange={(event) => { const next = [...slots]; next[index] = { ...slot, anchor_week_start: event.target.value }; setSlots(next); }} /></div> : null}
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="flex justify-between">
        <Button type="button" variant="outline" disabled={loading} onClick={() => { void handleRetry(); }}>Retry</Button>
        <Button type="button" disabled={loading || subjects.length === 0 || slots.length === 0} onClick={() => { void handleConfirm(); }}>{loading ? "Working..." : "Confirm import"}</Button>
      </div>
    </div>
  );
}

