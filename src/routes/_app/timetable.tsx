import type { ReactElement } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Clock, MapPin, Pencil, Plus, Repeat, Trash2, Upload, Users } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ScheduleExceptions } from "@/components/schedule-exceptions";
import { ImageCropDialog } from "@/components/image-crop-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { validateImageFile, downscaleImageFile } from "@/lib/image-utils";
import type { ImageCrop } from "@/lib/image-utils";
import { setOcrDraft, TimetableParserResponseSchema } from "@/lib/ocr-draft";
import type {
  RecurrenceType,
  SubjectWithTeachers,
  TimetableRule,
} from "@/lib/domain";
import { getSubjectColorToken, normalizeParsedTimetable } from "@/lib/domain";
import {
  formatShortDate,
  formatTimeInput,
  formatTimeLabel,
  formatWeekdayName,
  getMondayOfWeek,
  getTodayKolkataDate,
} from "@/lib/kolkata-date";
import {
  useChangeSectionMutation,
  useCreateTimetableRuleMutation,
  useDeleteTimetableRuleMutation,
  useSubjectsQuery,
  useTimetableRulesQuery,
  useUpdateTimetableRuleMutation,
} from "@/lib/use-attend-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/timetable")({
  component: TimetablePage,
});

const WEEKDAYS: ReadonlyArray<number> = [1, 2, 3, 4, 5];

function parseTeacherList(raw: string): Array<string> {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function TimetablePage(): ReactElement {
  const { user, profile, setProfileState } = useAuth();
  const subjectsQuery = useSubjectsQuery(user?.id);
  const rulesQuery = useTimetableRulesQuery(user?.id);

  const semStart = profile?.sem_start ?? getTodayKolkataDate();
  const semEnd = profile?.sem_end ?? null;

  const createRuleMutation = useCreateTimetableRuleMutation({
    userId: user?.id,
    semStart,
    semEnd,
  });
  const updateRuleMutation = useUpdateTimetableRuleMutation({
    userId: user?.id,
    semStart,
    semEnd,
  });
  const deleteRuleMutation = useDeleteTimetableRuleMutation(user?.id);
  const changeSectionMutation = useChangeSectionMutation(user?.id, profile?.username);

  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [editingRule, setEditingRule] = useState<TimetableRule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TimetableRule | null>(null);

  const [subjectId, setSubjectId] = useState<string>("");
  const [dayOfWeek, setDayOfWeek] = useState<string>("1");
  const [startTime, setStartTime] = useState<string>("09:00");
  const [endTime, setEndTime] = useState<string>("10:00");
  const [location, setLocation] = useState<string>("");
  const [selectedTeachers, setSelectedTeachers] = useState<Array<string>>([]);
  const [extraTeachersInput, setExtraTeachersInput] = useState<string>("");
  const [recurrence, setRecurrence] = useState<RecurrenceType>("every_week");
  const [anchorWeekStart, setAnchorWeekStart] = useState<string>(() =>
    getMondayOfWeek(semStart),
  );
  const [validFrom, setValidFrom] = useState<string>(() => semStart);
  const [validTo, setValidTo] = useState<string>(() => semEnd ?? "");
  const [formError, setFormError] = useState<string | null>(null);
  const [sectionDialogOpen, setSectionDialogOpen] = useState(false);
  const [nextSection, setNextSection] = useState("");
  const [trackingStartDate, setTrackingStartDate] = useState(getTodayKolkataDate());
  const [sectionError, setSectionError] = useState<string | null>(null);

  const subjects = subjectsQuery.data ?? [];
  const rules = rulesQuery.data ?? [];

  const subjectById = new Map<string, SubjectWithTeachers>();
  for (const subject of subjects) {
    subjectById.set(subject.id, subject);
  }

  const syncSubjectTeachersForSelection = (nextSubjectId: string): void => {
    setSubjectId(nextSubjectId);
    const chosen = subjectById.get(nextSubjectId);
    if (chosen === undefined) {
      setSelectedTeachers([]);
    } else {
      setSelectedTeachers(chosen.teachers.map((teacher) => teacher.name));
    }
  };

  const openCreateDialog = (): void => {
    const firstSubject = subjects[0];
    setEditingRule(null);
    const defaultSubjectId = firstSubject?.id ?? "";
    setSubjectId(defaultSubjectId);
    setDayOfWeek("1");
    setStartTime("09:00");
    setEndTime("10:00");
    setLocation("");
    setSelectedTeachers(
      firstSubject === undefined ? [] : firstSubject.teachers.map((teacher) => teacher.name),
    );
    setExtraTeachersInput("");
    setRecurrence("every_week");
    setAnchorWeekStart(getMondayOfWeek(semStart));
    setValidFrom(semStart);
    setValidTo(semEnd ?? "");
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (rule: TimetableRule): void => {
    setEditingRule(rule);
    setSubjectId(rule.subject_id);
    setDayOfWeek(String(rule.day_of_week));
    setStartTime(formatTimeInput(rule.start_time));
    setEndTime(formatTimeInput(rule.end_time));
    setLocation(rule.location);

    const subjectTeachers = new Set(
      (subjectById.get(rule.subject_id)?.teachers ?? []).map((teacher) => teacher.name),
    );
    const matchedSubjectTeachers = rule.teachers.filter((name) => subjectTeachers.has(name));
    const extraNames = rule.teachers.filter((name) => !subjectTeachers.has(name));
    setSelectedTeachers(matchedSubjectTeachers);
    setExtraTeachersInput(extraNames.join(", "));

    setRecurrence(rule.recurrence);
    setAnchorWeekStart(getMondayOfWeek(rule.anchor_week_start));
    setValidFrom(rule.valid_from);
    setValidTo(rule.valid_to ?? "");
    setFormError(null);
    setDialogOpen(true);
  };

  const toggleTeacherSelection = (teacherName: string, checked: boolean): void => {
    if (checked) {
      if (!selectedTeachers.includes(teacherName)) {
        setSelectedTeachers([...selectedTeachers, teacherName]);
      }
      return;
    }
    setSelectedTeachers(selectedTeachers.filter((name) => name !== teacherName));
  };

  const handleSave = async (event: { readonly preventDefault: () => void }): Promise<void> => {
    event.preventDefault();
    setFormError(null);

    if (subjectId.length === 0) {
      setFormError("Select a subject.");
      return;
    }
    const parsedWeekday = Number(dayOfWeek);
    if (!Number.isInteger(parsedWeekday) || parsedWeekday < 1 || parsedWeekday > 5) {
      setFormError("Weekday must be Monday–Friday.");
      return;
    }
    if (startTime.length === 0 || endTime.length === 0) {
      setFormError("Start and end times are required.");
      return;
    }
    if (validFrom.length === 0) {
      setFormError("Valid-from date is required.");
      return;
    }

    const normalizedAnchorMonday = getMondayOfWeek(anchorWeekStart);
    const mergedTeachers = [...selectedTeachers, ...parseTeacherList(extraTeachersInput)];

    const payload = {
      subject_id: subjectId,
      day_of_week: parsedWeekday,
      start_time: startTime,
      end_time: endTime,
      location: location.trim(),
      teachers: mergedTeachers,
      recurrence,
      anchor_week_start: normalizedAnchorMonday,
      valid_from: validFrom,
      valid_to: validTo.length > 0 ? validTo : null,
    };

    try {
      if (editingRule === null) {
        await createRuleMutation.mutateAsync(payload);
        toast.success("Timetable rule added");
      } else {
        await updateRuleMutation.mutateAsync({
          ruleId: editingRule.id,
          input: payload,
        });
        toast.success("Timetable rule updated (future pending classes refreshed)");
      }
      setDialogOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not save rule.");
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    try {
      await deleteRuleMutation.mutateAsync(deleteTarget.id);
      toast.success("Rule deleted (past & marked classes preserved)");
      setDeleteTarget(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete rule.");
    }
  };

  const handleImportTimetable = async (file: File, crop?: ImageCrop): Promise<void> => {
    setImporting(true);
    try {
      validateImageFile(file);
      const client = getSupabaseBrowserClient();
      if (client === null) { throw new Error("Supabase is not configured."); }
      const base64 = await downscaleImageFile(file, crop);
      const response = TimetableParserResponseSchema.parse(await client.functions.invoke("parse-timetable", {
        body: { image_base64: base64 },
      }));
      if (response.error !== null) { throw new Error(response.error.message); }
      if (response.data === null) { throw new Error("The parser returned no timetable."); }
      const parsed = normalizeParsedTimetable(response.data);
      setOcrDraft({ kind: "timetable", parsed, base64 });
      await navigate({ to: "/timetable-import" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed.";
      toast.error(message + " Use manual entry instead.");
    } finally {
      setImporting(false);
    }
  };

  const selectedSubjectTeachers = subjectById.get(subjectId)?.teachers ?? [];
  const saving = createRuleMutation.isPending || updateRuleMutation.isPending;

  const saveSectionChange = async (): Promise<void> => {
    const previousStart = profile?.tracking_start_date ?? semStart;
    if (nextSection.trim().length === 0) {
      setSectionError("Enter your new section.");
      return;
    }
    if (trackingStartDate < previousStart || trackingStartDate < semStart || (semEnd !== null && trackingStartDate > semEnd)) {
      setSectionError("Choose a tracking date within this semester and after the previous tracking start.");
      return;
    }
    setSectionError(null);
    try {
      const saved = await changeSectionMutation.mutateAsync({
        section: nextSection.trim(),
        trackingStartDate,
      });
      setProfileState(saved);
      setSectionDialogOpen(false);
      toast.success("Section updated. Review and replace the timetable rules for your new section.");
    } catch (error) {
      setSectionError(error instanceof Error ? error.message : "Could not change section.");
    }
  };

  return (
    <div className="space-y-4">
      <input
        type="file"
        accept="image/*"
        ref={fileInputRef}
        hidden
        onChange={(eventTarget) => {
          const file = eventTarget.currentTarget.files?.[0];
          if (file !== undefined) {
            try {
              validateImageFile(file);
              setCropFile(file);
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Could not read image.");
            }
          }
          eventTarget.currentTarget.value = "";
        }}
      />
      {cropFile === null ? null : (
        <ImageCropDialog
          file={cropFile}
          onCancel={() => { setCropFile(null); }}
          onConfirm={(crop) => {
            const file = cropFile;
            setCropFile(null);
            void handleImportTimetable(file, crop);
          }}
        />
      )}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Timetable</h1>
          <p className="text-xs text-muted-foreground">
            Monday–Friday weekly rules with alternate-week and validity ranges.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={subjects.length === 0}
          onClick={openCreateDialog}
          className="gap-1.5"
        >
          <Plus className="h-4 w-4" />
          <span>Add rule</span>
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={importing || subjects.length === 0}
          onClick={() => { fileInputRef.current?.click(); }}
          className="gap-1.5"
        >
          <Upload className="h-4 w-4" />
          <span>Import (AI)</span>
        </Button>
      </div>

      <Card className="bg-card">
        <CardContent className="flex items-center justify-between gap-3 p-3">
          <div>
            <p className="text-sm font-medium">Section {profile?.section ?? "—"}</p>
            <p className="text-xs text-muted-foreground">Changing sections saves current totals as baselines.</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => {
            setNextSection(profile?.section ?? "");
            setTrackingStartDate(getTodayKolkataDate());
            setSectionError(null);
            setSectionDialogOpen(true);
          }}>Change section</Button>
        </CardContent>
      </Card>

      {subjects.length === 0 ? (
        <Card className="bg-card">
          <CardContent className="space-y-2 p-6 text-center">
            <p className="text-sm font-medium text-foreground">Add subjects first</p>
            <p className="text-xs text-muted-foreground">
              Create at least one subject before adding weekly timetable slots.
            </p>
            <Button asChild size="sm" className="mt-2">
              <Link to="/subjects">Go to Subjects</Link>
            </Button>
          </CardContent>
        </Card>
      ) : rulesQuery.isLoading ? (
        <Card className="bg-card">
          <CardContent className="p-4 text-xs text-muted-foreground">
            Loading timetable rules…
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-5">
          {WEEKDAYS.map((weekday) => {
            const dayRules = rules
              .filter((rule) => rule.day_of_week === weekday)
              .toSorted((a, b) => a.start_time.localeCompare(b.start_time));

            return (
              <section key={weekday} className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {formatWeekdayName(weekday)}
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    {dayRules.length} {dayRules.length === 1 ? "slot" : "slots"}
                  </span>
                </div>

                {dayRules.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
                    No classes scheduled
                  </div>
                ) : (
                  <div className="space-y-2">
                    {dayRules.map((rule) => {
                      const subject = subjectById.get(rule.subject_id);
                      const colorToken = getSubjectColorToken(subject?.color ?? "sky");

                      return (
                        <Card
                          key={rule.id}
                          className={cn("border-l-4 bg-card", colorToken.borderClass)}
                        >
                          <CardContent className="flex items-start justify-between gap-3 p-3.5">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-semibold text-muted-foreground">
                                  {subject?.code ?? "CLASS"}
                                </span>
                                <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
                                  <Repeat className="h-2.5 w-2.5" />
                                  {rule.recurrence === "alternate"
                                    ? "Alternate weeks"
                                    : "Every week"}
                                </Badge>
                              </div>
                              <p className="truncate text-sm font-semibold text-foreground">
                                {subject?.name ?? "Unknown subject"}
                              </p>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                <span className="flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {formatTimeLabel(rule.start_time)} –{" "}
                                  {formatTimeLabel(rule.end_time)}
                                </span>
                                {rule.location.length > 0 ? (
                                  <span className="flex items-center gap-1">
                                    <MapPin className="h-3 w-3" />
                                    {rule.location}
                                  </span>
                                ) : null}
                                {rule.teachers.length > 0 ? (
                                  <span className="flex items-center gap-1">
                                    <Users className="h-3 w-3" />
                                    {rule.teachers.join(", ")}
                                  </span>
                                ) : null}
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                Valid {formatShortDate(rule.valid_from)}
                                {rule.valid_to === null
                                  ? " onward"
                                  : ` → ${formatShortDate(rule.valid_to)}`}
                                {rule.recurrence === "alternate"
                                  ? ` · Anchor Mon ${rule.anchor_week_start}`
                                  : ""}
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                aria-label="Edit rule"
                                onClick={() => {
                                  openEditDialog(rule);
                                }}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                aria-label="Delete rule"
                                className="text-muted-foreground hover:text-danger"
                                onClick={() => {
                                  setDeleteTarget(rule);
                                }}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {subjects.length === 0 ? null : (
        <ScheduleExceptions userId={user?.id} semStart={semStart} semEnd={semEnd} />
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto border-border bg-card">
          <DialogHeader>
            <DialogTitle>{editingRule === null ? "Add timetable rule" : "Edit rule"}</DialogTitle>
            <DialogDescription className="text-xs">
              Editing a rule replaces only future pending classes; past and marked classes stay
              intact.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(event) => {
              void handleSave(event);
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="rule-subject">Subject</Label>
              <Select value={subjectId} onValueChange={syncSubjectTeachersForSelection}>
                <SelectTrigger id="rule-subject">
                  <SelectValue placeholder="Choose subject" />
                </SelectTrigger>
                <SelectContent>
                  {subjects.map((subject) => (
                    <SelectItem key={subject.id} value={subject.id}>
                      {subject.code} — {subject.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="rule-weekday">Weekday</Label>
                <Select value={dayOfWeek} onValueChange={setDayOfWeek}>
                  <SelectTrigger id="rule-weekday">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAYS.map((day) => (
                      <SelectItem key={day} value={String(day)}>
                        {formatWeekdayName(day)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rule-start-time">Start</Label>
                <Input
                  id="rule-start-time"
                  type="time"
                  value={startTime}
                  onChange={(event) => {
                    setStartTime(event.target.value);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rule-end-time">End</Label>
                <Input
                  id="rule-end-time"
                  type="time"
                  value={endTime}
                  onChange={(event) => {
                    setEndTime(event.target.value);
                  }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rule-location">Location / Room</Label>
              <Input
                id="rule-location"
                placeholder="e.g. LT-2"
                value={location}
                onChange={(event) => {
                  setLocation(event.target.value);
                }}
              />
            </div>

            {selectedSubjectTeachers.length > 0 ? (
              <div className="space-y-1.5">
                <Label>Subject teachers</Label>
                <div className="flex flex-wrap gap-2 rounded-md border border-border bg-background/50 p-2.5">
                  {selectedSubjectTeachers.map((teacher) => {
                    const checked = selectedTeachers.includes(teacher.name);
                    return (
                      <label
                        key={teacher.id}
                        className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(state) => {
                            toggleTeacherSelection(teacher.name, state === true);
                          }}
                        />
                        <span>{teacher.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="rule-extra-teachers">Additional teachers (comma-separated)</Label>
              <Input
                id="rule-extra-teachers"
                placeholder="Optional extra teacher names"
                value={extraTeachersInput}
                onChange={(event) => {
                  setExtraTeachersInput(event.target.value);
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="rule-recurrence">Recurrence</Label>
                <Select
                  value={recurrence}
                  onValueChange={(value) => {
                    setRecurrence(value === "alternate" ? "alternate" : "every_week");
                  }}
                >
                  <SelectTrigger id="rule-recurrence">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="every_week">Every week</SelectItem>
                    <SelectItem value="alternate">Alternate weeks</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rule-anchor-week">Anchor week (Monday)</Label>
                <Input
                  id="rule-anchor-week"
                  type="date"
                  value={anchorWeekStart}
                  onChange={(event) => {
                    const rawDate = event.target.value;
                    if (rawDate.length === 10) {
                      setAnchorWeekStart(getMondayOfWeek(rawDate));
                    } else {
                      setAnchorWeekStart(rawDate);
                    }
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="rule-valid-from">Valid from</Label>
                <Input
                  id="rule-valid-from"
                  type="date"
                  value={validFrom}
                  onChange={(event) => {
                    setValidFrom(event.target.value);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rule-valid-to">Valid to (optional)</Label>
                <Input
                  id="rule-valid-to"
                  type="date"
                  value={validTo}
                  onChange={(event) => {
                    setValidTo(event.target.value);
                  }}
                />
              </div>
            </div>

            {formError === null ? null : (
              <p className="text-xs font-medium text-danger">{formError}</p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDialogOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : editingRule === null ? "Add rule" : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={sectionDialogOpen} onOpenChange={setSectionDialogOpen}>
        <DialogContent className="border-border bg-card">
          <DialogHeader>
            <DialogTitle>Change section mid-semester?</DialogTitle>
            <DialogDescription>
              Current subject totals become baselines before the new tracking date. Then update the timetable below for your new section.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-section">New section</Label>
              <Input id="new-section" value={nextSection} onChange={(event) => { setNextSection(event.target.value); }} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="section-tracking-start">Start tracking new section from</Label>
              <Input id="section-tracking-start" type="date" value={trackingStartDate} onChange={(event) => { setTrackingStartDate(event.target.value); }} />
            </div>
            {sectionError === null ? null : <p className="text-xs text-destructive">{sectionError}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { setSectionDialogOpen(false); }}>Cancel</Button>
            <Button type="button" disabled={changeSectionMutation.isPending} onClick={() => { void saveSectionChange(); }}>Save and update timetable</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
      >
        <AlertDialogContent className="border-border bg-card">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this timetable rule?</AlertDialogTitle>
            <AlertDialogDescription>
              Future pending classes for this rule will be removed. Past and marked attendance
              records will be preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void handleConfirmDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete rule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
