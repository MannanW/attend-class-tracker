import type { ReactElement } from "react";
import { useState } from "react";
import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";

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
import { getRequiredBackend, useCreateSubjectMutation, useCreateTimetableRuleMutation } from "@/lib/use-attend-data";
import type { ParsedTimetableResult } from "@/lib/domain";
import { ParsedTimetableResultSchema } from "@/lib/domain";
import { getMondayOfWeek } from "@/lib/kolkata-date";

const WEEKDAY_OPTIONS: ReadonlyArray<{ readonly label: string; readonly value: number }> = [
  { label: "Monday", value: 1 },
  { label: "Tuesday", value: 2 },
  { label: "Wednesday", value: 3 },
  { label: "Thursday", value: 4 },
  { label: "Friday", value: 5 },
];

type EditableSubject = {
  readonly code: string;
  readonly name: string;
  readonly type: "theory" | "lab";
  readonly teachers: string;
  readonly counts_as: number;
};

type EditableSlot = {
  readonly day: number;
  readonly start_time: string;
  readonly end_time: string;
  readonly subject_code: string;
  readonly subject_name: string;
  readonly location: string;
  readonly teachers: string;
  readonly recurrence: "every_week" | "alternate";
  readonly anchor_week_start: string | null;
};



const ImportStateSchema = z.object({ parsed: ParsedTimetableResultSchema });

export const Route = createFileRoute("/_app/timetable-import")({
  component: TimetableImportPage,
});

function TimetableImportPage(): ReactElement {
  const { user, profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [subjects, setSubjects] = useState<ReadonlyArray<EditableSubject>>([]);
  const [slots, setSlots] = useState<ReadonlyArray<EditableSlot>>([]);
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const [loading, setLoading] = useState<boolean>(false);

  const ownerId = user?.id ?? "";
  const semStart = profile?.sem_start ?? null;
  const semEnd = profile?.sem_end ?? null;

  const createSubjectMutation = useCreateSubjectMutation(ownerId.length > 0 ? ownerId : undefined);
  const createRuleMutation = useCreateTimetableRuleMutation({
    userId: ownerId.length > 0 ? ownerId : undefined,
    semStart,
    semEnd,
  });

  const stateResult = ImportStateSchema.safeParse(location.state);
  if (stateResult.success) {
    initializeFromParsed(stateResult.data);
  } else {
    toast.error("No import data to review.");
    void void navigate({ to: "/timetable" });
  }

  function initializeFromParsed(result: ParsedTimetableResult): void {
    setSubjects(
      result.subjects.map((s) => ({
        code: s.code,
        name: s.name,
        type: s.type,
        teachers: s.teachers.join(", "),
        counts_as: s.counts_as,
      })),
    );
    setSlots(
      result.slots.map((s) => ({
        day: s.day,
        start_time: s.start_time.slice(0, 5),
        end_time: s.end_time.slice(0, 5),
        subject_code: s.subject_code,
        subject_name: s.subject_name,
        location: s.location,
        teachers: s.teachers.join(", "),
        recurrence: s.recurrence,
        anchor_week_start: s.anchor_week_start ?? null,
      })),
    );
  }

  const handleConfirm = async (): Promise<void> => {
    setErrors([]);
    setLoading(true);
    try {
      if (ownerId.length === 0) {
        throw new Error("Sign in required.");
      }
      if (semStart === null) {
        throw new Error("Complete onboarding before importing a timetable.");
      }

      const subjectIdByCode = new Map<string, string>();
      for (const subject of subjects) {
        if (subject.code.trim().length === 0 || subject.name.trim().length === 0) {
          throw new Error("Every subject needs a code and name.");
        }
      }

      // Create subjects first, then build the code -> id lookup.
      await Promise.all(
        subjects.map(async (subject) => {
          const created = await createSubjectMutation.mutateAsync({
            code: subject.code.trim(),
            name: subject.name.trim(),
            type: subject.type,
            teachers: subject.teachers.split(",").map((t) => t.trim()).filter((t) => t.length > 0),
            is_mandatory: true,
            counts_as: subject.counts_as,
            color: "sky",
          });
          subjectIdByCode.set(created.code, created.id);
        }),
      );


      // Reject same-day overlapping slots before writing anything to Postgres.
      for (let i = 0; i < slots.length; i += 1) {
        for (let j = i + 1; j < slots.length; j += 1) {
          const first = slots[i];
          const second = slots[j];
          if (first.day === second.day && first.start_time < second.end_time && second.start_time < first.end_time) {
            throw new Error("Slots " + first.subject_name + " and " + second.subject_name + " overlap on day " + first.day + ".");
          }
        }
      }

      const ruleIds: Array<string> = [];
      // Then create timetable rules referencing the created subjects.
      await Promise.all(
        slots.map(async (slot) => {
          const subjectId = subjectIdByCode.get(slot.subject_code.trim());
          if (subjectId === undefined) {
            throw new Error("Slot references unknown subject " + slot.subject_code + ".");
          }
          const recurrence = slot.recurrence ?? "every_week";
          const anchorWeekStart =
            slot.anchor_week_start ??
            (recurrence === "alternate" ? getMondayOfWeek(semStart) : semStart);
          const createdRule = await createRuleMutation.mutateAsync({
            subject_id: subjectId,
            day_of_week: slot.day,
            start_time: slot.start_time,
            end_time: slot.end_time,
            location: slot.location,
            teachers: slot.teachers.split(",").map((t) => t.trim()).filter((t) => t.length > 0),
            recurrence,
            anchor_week_start: anchorWeekStart,
            valid_from: semStart,
            valid_to: semEnd,
          });
          ruleIds.push(createdRule.id);
        }),
      );

        const allSubjectIds = Array.from(subjectIdByCode.values());
        await getRequiredBackend().writeAuditLog(
          ownerId,
          "timetable_import",
          crypto.randomUUID(),
          null,
          {
            counts: { subjects: allSubjectIds.length, rules: ruleIds.length },
            warnings: [],
            item_ids: { subject_ids: allSubjectIds, rule_ids: ruleIds },
          },
          "ocr",
        );

        toast.success("Timetable imported.");
        void void navigate({ to: "/timetable" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed.";
      setErrors([message]);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = (): void => {
    void void navigate({ to: "/timetable" });
  };

  const handleManual = (): void => {
    void void navigate({ to: "/timetable" });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold tracking-tight text-foreground">Review timetable import</h1>
        <Button type="button" variant="outline" size="sm" onClick={handleManual}>
          Manual entry
        </Button>
      </div>

      {errors.length > 0 && (
        <Card className="bg-destructive/10 border-destructive/20">
          <CardContent className="p-3">
            {errors.map((message) => (
              <p key={message} className="text-sm text-destructive">{message}</p>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Subjects</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {subjects.length === 0 ? (
            <p className="text-xs text-muted-foreground">No subjects parsed.</p>
          ) : (
            subjects.map((subject, index) => (
              <div key={index} className="grid grid-cols-4 gap-3 items-end">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"subject-code-" + index}>Code</Label>
                  <Input
                    id={"subject-code-" + index}
                    value={subject.code}
                    onChange={(eventTarget) => {
                      const next = [...subjects];
                      next[index] = { ...next[index], code: eventTarget.currentTarget.value };
                      setSubjects(next);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"subject-name-" + index}>Name</Label>
                  <Input
                    id={"subject-name-" + index}
                    value={subject.name}
                    onChange={(eventTarget) => {
                      const next = [...subjects];
                      next[index] = { ...next[index], name: eventTarget.currentTarget.value };
                      setSubjects(next);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"subject-type-" + index}>Type</Label>
                  <Select
                    value={subject.type}
                    onValueChange={(value) => {
                      const next = [...subjects];
                      next[index] = { ...next[index], type: value };
                      setSubjects(next);
                    }}
                  >
                    <SelectTrigger id={"subject-type-" + index}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="theory">Theory</SelectItem>
                      <SelectItem value="lab">Lab</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"subject-teachers-" + index}>Teachers (comma separated)</Label>
                  <Input
                    id={"subject-teachers-" + index}
                    value={subject.teachers}
                    onChange={(eventTarget) => {
                      const next = [...subjects];
                      next[index] = { ...next[index], teachers: eventTarget.currentTarget.value };
                      setSubjects(next);
                    }}
                  />
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Class slots</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {slots.length === 0 ? (
            <p className="text-xs text-muted-foreground">No slots parsed.</p>
          ) : (
            slots.map((slot, index) => (
              <div key={slot.subject_code + "-" + index} className="grid grid-cols-7 gap-2 items-end">
                <div className="flex flex-col gap-1">
                  <Label>Day</Label>
                  <Select
                    value={slot.day}
                    onValueChange={(value) => {
                      const next = [...slots];
                      next[index] = { ...next[index], day: Number(value) };
                      setSlots(next);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WEEKDAY_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label>Start</Label>
                  <Input
                    type="time"
                    value={slot.start_time}
                    onChange={(eventTarget) => {
                      const next = [...slots];
                      next[index] = { ...next[index], start_time: eventTarget.currentTarget.value };
                      setSlots(next);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label>End</Label>
                  <Input
                    type="time"
                    value={slot.end_time}
                    onChange={(eventTarget) => {
                      const next = [...slots];
                      next[index] = { ...next[index], end_time: eventTarget.currentTarget.value };
                      setSlots(next);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label>Subject</Label>
                  <Select
                    value={slot.subject_code}
                    onValueChange={(value) => {
                      const next = [...slots];
                      const subject = subjects.find((s) => s.code === value);
                      next[index] = {
                        ...next[index],
                        subject_code: value,
                        subject_name: subject === undefined ? "" : subject.name,
                      };
                      setSlots(next);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {subjects.map((s) => (
                        <SelectItem key={s.code} value={s.code}>
                          {s.code} - {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label>Location</Label>
                  <Input
                    value={slot.location}
                    onChange={(eventTarget) => {
                      const next = [...slots];
                      next[index] = { ...next[index], location: eventTarget.currentTarget.value };
                      setSlots(next);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label>Teachers (comma separated)</Label>
                  <Input
                    value={slot.teachers}
                    onChange={(eventTarget) => {
                      const next = [...slots];
                      next[index] = { ...next[index], teachers: eventTarget.currentTarget.value };
                      setSlots(next);
                    }}
                  />
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <Button type="button" variant="outline" size="sm" onClick={() => { handleRetry(); }} disabled={loading}>
          Retry
        </Button>
        <Button type="button" disabled={loading} onClick={() => { void handleConfirm(); }}>
          {loading ? "Importing..." : "Confirm import"}
        </Button>
      </div>
    </div>
  );
}


