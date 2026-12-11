import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Trash2, Users } from "lucide-react";
import { useState } from "react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/lib/auth-context";
import type {
  SubjectColor,
  SubjectType,
  SubjectWithTeachers,
} from "@/lib/domain";
import {
  getSubjectColorToken,
  SUBJECT_COLOR_PALETTE,
} from "@/lib/domain";
import {
  useCreateSubjectMutation,
  useDeleteSubjectMutation,
  useSubjectsQuery,
  useUpdateSubjectMutation,
} from "@/lib/use-attend-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/subjects")({
  component: SubjectsPage,
});

function parseTeachersInput(raw: string): Array<string> {
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function SubjectsPage(): ReactElement {
  const { user } = useAuth();
  const subjectsQuery = useSubjectsQuery(user?.id);
  const createMutation = useCreateSubjectMutation(user?.id);
  const updateMutation = useUpdateSubjectMutation(user?.id);
  const deleteMutation = useDeleteSubjectMutation(user?.id);

  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [editingSubject, setEditingSubject] = useState<SubjectWithTeachers | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SubjectWithTeachers | null>(null);

  const [code, setCode] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [type, setType] = useState<SubjectType>("theory");
  const [isMandatory, setIsMandatory] = useState<boolean>(true);
  const [countsAs, setCountsAs] = useState<string>("1");
  const [baselineHeld, setBaselineHeld] = useState<string>("0");
  const [baselineAttended, setBaselineAttended] = useState<string>("0");
  const [color, setColor] = useState<SubjectColor>("sky");
  const [teachersInput, setTeachersInput] = useState<string>("");
  const [formError, setFormError] = useState<string | null>(null);

  const openCreateDialog = (): void => {
    setEditingSubject(null);
    setCode("");
    setName("");
    setType("theory");
    setIsMandatory(true);
    setCountsAs("1");
    setBaselineHeld("0");
    setBaselineAttended("0");
    setColor("sky");
    setTeachersInput("");
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (subject: SubjectWithTeachers): void => {
    setEditingSubject(subject);
    setCode(subject.code);
    setName(subject.name);
    setType(subject.type);
    setIsMandatory(subject.is_mandatory);
    setCountsAs(String(subject.counts_as));
    setBaselineHeld(String(subject.baseline_held));
    setBaselineAttended(String(subject.baseline_attended));
    const matchedColor = getSubjectColorToken(subject.color).id;
    setColor(matchedColor);
    setTeachersInput(subject.teachers.map((teacher) => teacher.name).join(", "));
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSave = async (event: { readonly preventDefault: () => void }): Promise<void> => {
    event.preventDefault();
    setFormError(null);

    if (code.trim().length === 0) {
      setFormError("Subject code is required.");
      return;
    }
    if (name.trim().length === 0) {
      setFormError("Subject name is required.");
      return;
    }
    const parsedWeight = Number(countsAs);
    if (!Number.isInteger(parsedWeight) || parsedWeight < 1) {
      setFormError("Weight (counts_as) must be an integer >= 1.");
      return;
    }

    const held = Number(baselineHeld);
    const attended = Number(baselineAttended);
    if (!Number.isInteger(held) || !Number.isInteger(attended) || held < 0 || attended < 0 || attended > held) {
      setFormError("Baseline attended must be an integer between 0 and baseline held.");
      return;
    }

    const payload = {
      code: code.trim(),
      name: name.trim(),
      type,
      is_mandatory: isMandatory,
      counts_as: parsedWeight,
      baseline_held: held,
      baseline_attended: attended,
      color,
      teachers: parseTeachersInput(teachersInput),
    };

    try {
      if (editingSubject === null) {
        await createMutation.mutateAsync(payload);
        toast.success("Subject added");
      } else {
        await updateMutation.mutateAsync({
          subjectId: editingSubject.id,
          input: payload,
        });
        toast.success("Subject updated");
      }
      setDialogOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not save subject.");
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    try {
      await deleteMutation.mutateAsync(deleteTarget.id);
      toast.success("Subject deleted");
      setDeleteTarget(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete subject.");
    }
  };

  const subjects = subjectsQuery.data ?? [];
  const saving = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Subjects</h1>
          <p className="text-xs text-muted-foreground">
            Manage courses, weights, mandatory status, and teachers.
          </p>
        </div>
        <Button type="button" size="sm" onClick={openCreateDialog} className="gap-1.5">
          <Plus className="h-4 w-4" />
          <span>Add subject</span>
        </Button>
      </div>

      {subjectsQuery.isLoading ? (
        <Card className="bg-card">
          <CardContent className="p-4 text-xs text-muted-foreground">Loading subjects…</CardContent>
        </Card>
      ) : subjects.length === 0 ? (
        <Card className="bg-card">
          <CardContent className="space-y-2 p-6 text-center">
            <p className="text-sm font-medium text-foreground">No subjects yet</p>
            <p className="text-xs text-muted-foreground">
              Add your theory and lab courses to build your weekly timetable.
            </p>
            <Button type="button" size="sm" onClick={openCreateDialog} className="mt-2 gap-1.5">
              <Plus className="h-4 w-4" />
              <span>Add your first subject</span>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {subjects.map((subject) => {
            const colorToken = getSubjectColorToken(subject.color);
            return (
              <Card key={subject.id} className={cn("border-l-4 bg-card", colorToken.borderClass)}>
                <CardContent className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-muted-foreground">
                        {subject.code}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn("h-5 px-1.5 text-[10px]", colorToken.badgeClass)}
                      >
                        {subject.type === "lab" ? "Lab" : "Theory"}
                      </Badge>
                      <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                        {subject.is_mandatory ? "Mandatory" : "Optional"}
                      </Badge>
                      {subject.counts_as > 1 ? (
                        <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                          Counts as {subject.counts_as}
                        </Badge>
                      ) : null}
                    </div>
                    <h2 className="truncate text-sm font-semibold text-foreground">{subject.name}</h2>
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Users className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {subject.teachers.length > 0
                          ? subject.teachers.map((teacher) => teacher.name).join(", ")
                          : "No teachers added"}
                      </span>
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Edit ${subject.code}`}
                      onClick={() => {
                        openEditDialog(subject);
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Delete ${subject.code}`}
                      className="text-muted-foreground hover:text-danger"
                      onClick={() => {
                        setDeleteTarget(subject);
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

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle>{editingSubject === null ? "Add subject" : "Edit subject"}</DialogTitle>
            <DialogDescription className="text-xs">
              Configure course metadata, attendance weight, and teachers.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(event) => {
              void handleSave(event);
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="subject-code">Code</Label>
                <Input
                  id="subject-code"
                  placeholder="CS301"
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value);
                  }}
                />
              </div>
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor="subject-name">Full name</Label>
                <Input
                  id="subject-name"
                  placeholder="Operating Systems"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="subject-type">Type</Label>
                <Select
                  value={type}
                  onValueChange={(value) => {
                    setType(value === "lab" ? "lab" : "theory");
                  }}
                >
                  <SelectTrigger id="subject-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="theory">Theory</SelectItem>
                    <SelectItem value="lab">Lab</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="subject-weight">Counts as (weight)</Label>
                <Input
                  id="subject-weight"
                  type="number"
                  min={1}
                  max={10}
                  value={countsAs}
                  onChange={(event) => {
                    setCountsAs(event.target.value);
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="subject-baseline-held">Baseline held</Label>
                <Input id="subject-baseline-held" type="number" min={0} value={baselineHeld} onChange={(event) => { setBaselineHeld(event.target.value); }} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="subject-baseline-attended">Baseline attended</Label>
                <Input id="subject-baseline-attended" type="number" min={0} value={baselineAttended} onChange={(event) => { setBaselineAttended(event.target.value); }} />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border bg-background/50 px-3 py-2.5">
              <div>
                <Label htmlFor="subject-mandatory" className="text-sm font-medium">
                  Mandatory 75% requirement
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Show safe misses, recovery targets, and danger alerts.
                </p>
              </div>
              <Switch
                id="subject-mandatory"
                checked={isMandatory}
                onCheckedChange={setIsMandatory}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Color</Label>
              <div className="flex flex-wrap gap-2">
                {SUBJECT_COLOR_PALETTE.map((token) => (
                  <button
                    key={token.id}
                    type="button"
                    aria-label={token.label}
                    onClick={() => {
                      setColor(token.id);
                    }}
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full border transition-transform",
                      color === token.id
                        ? "scale-110 border-foreground ring-2 ring-ring"
                        : "border-border opacity-75 hover:opacity-100",
                    )}
                  >
                    <span className={cn("h-4 w-4 rounded-full", token.dotClass)} />
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="subject-teachers">Teachers (comma-separated)</Label>
              <Input
                id="subject-teachers"
                placeholder="Dr. Sharma, Prof. Iyer"
                value={teachersInput}
                onChange={(event) => {
                  setTeachersInput(event.target.value);
                }}
              />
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
                {saving ? "Saving…" : editingSubject === null ? "Add subject" : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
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
            <AlertDialogTitle>Delete {deleteTarget?.code ?? "subject"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the subject along with its timetable rules and class records.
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
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
