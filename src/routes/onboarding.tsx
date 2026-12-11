import type { ReactElement } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createSupabaseAttendBackend } from "@/lib/attend-repository";
import { useAuth } from "@/lib/auth-context";
import { normalizeUsername } from "@/lib/domain";
import { getTodayKolkataDate } from "@/lib/kolkata-date";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export const Route = createFileRoute("/onboarding")({
  component: OnboardingPage,
});

const SEMESTERS: ReadonlyArray<number> = [1, 2, 3, 4, 5, 6, 7, 8];

type BaselineSubject = {
  readonly code: string;
  readonly name: string;
  readonly held: string;
  readonly attended: string;
};

const SessionMetadataSchema = z.object({
  username: z.string().optional(),
});

function resolveOnboardingUsername(
  metadataUsername: string | undefined,
  email: string | undefined,
): string {
  if (metadataUsername !== undefined && metadataUsername.trim().length > 0) {
    return normalizeUsername(metadataUsername);
  }
  if (email !== undefined && email.includes("@")) {
    const localPart = email.split("@")[0] ?? "student";
    return normalizeUsername(localPart);
  }
  return "student";
}

function OnboardingPage(): ReactElement {
  const navigate = useNavigate();
  const { loading, session, user, profile, setProfileState, signOut } = useAuth();

  const [program, setProgram] = useState<string>("");
  const [semester, setSemester] = useState<string>("1");
  const [section, setSection] = useState<string>("");
  const [semStart, setSemStart] = useState<string>(() => getTodayKolkataDate());
  const [semEnd, setSemEnd] = useState<string>("");
  const [joiningMidsemester, setJoiningMidsemester] = useState<boolean>(false);
  const [trackingStartDate, setTrackingStartDate] = useState<string>(() => getTodayKolkataDate());
  const [baselineSubjects, setBaselineSubjects] = useState<ReadonlyArray<BaselineSubject>>([]);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (loading) {
      return;
    }
    if (session === null || user === null) {
      void navigate({ to: "/auth", replace: true });
      return;
    }
    if (profile !== null && profile.onboarding_completed) {
      void navigate({ to: "/", replace: true });
    }
  }, [loading, navigate, profile, session, user]);

  const handleSubmit = async (event: { readonly preventDefault: () => void }): Promise<void> => {
    event.preventDefault();
    setErrorMsg(null);

    const client = getSupabaseBrowserClient();
    if (client === null || user === null) {
      setErrorMsg("Sign in required.");
      return;
    }
    if (program.trim().length === 0) {
      setErrorMsg("Program is required.");
      return;
    }
    if (section.trim().length === 0) {
      setErrorMsg("Section is required.");
      return;
    }
    if (semStart.length === 0) {
      setErrorMsg("Semester start date is required.");
      return;
    }
    if (semEnd.length > 0 && semEnd < semStart) {
      setErrorMsg("Semester end date cannot be earlier than start date.");
      return;
    }

    const parsedSemester = Number(semester);
    if (!Number.isInteger(parsedSemester) || parsedSemester < 1 || parsedSemester > 8) {
      setErrorMsg("Semester must be between 1 and 8.");
      return;
    }

    if (joiningMidsemester && (trackingStartDate < semStart || (semEnd.length > 0 && trackingStartDate > semEnd))) {
      setErrorMsg("Tracking start date must be within the semester.");
      return;
    }
    const baselines = baselineSubjects.map((subject) => ({
      code: subject.code.trim(),
      name: subject.name.trim(),
      held: Number(subject.held),
      attended: Number(subject.attended),
    }));
    if (joiningMidsemester) {
      for (const subject of baselines) {
        if (subject.code.length === 0 || subject.name.length === 0) {
          setErrorMsg("Every baseline subject needs a code and name.");
          return;
        }
        if (!Number.isInteger(subject.held) || !Number.isInteger(subject.attended) || subject.held < 0 || subject.attended < 0 || subject.attended > subject.held) {
          setErrorMsg("Baseline attended must be between 0 and baseline held for every subject.");
          return;
        }
      }
    }

    setSaving(true);
    const backend = createSupabaseAttendBackend(client);
    const createdSubjectIds: Array<string> = [];
    try {
      const parsedMeta = SessionMetadataSchema.safeParse(user.user_metadata);
      const username =
        profile?.username ??
        resolveOnboardingUsername(
          parsedMeta.success ? parsedMeta.data.username : undefined,
          user.email,
        );
      if (joiningMidsemester) {
        const subjectResults = await Promise.allSettled(baselines.map((subject) => backend.createSubject(user.id, {
            code: subject.code,
            name: subject.name,
            type: "theory",
            is_mandatory: true,
            counts_as: 1,
            color: "sky",
            teachers: [],
            baseline_held: subject.held,
            baseline_attended: subject.attended,
        })));
        for (const result of subjectResults) {
          if (result.status === "fulfilled") { createdSubjectIds.push(result.value.id); }
        }
        const failedSubject = subjectResults.find((result) => result.status === "rejected");
        if (failedSubject !== undefined) { throw failedSubject.reason; }
      }
      const savedProfile = await backend.saveOnboarding(user.id, username, {
        program: program.trim(),
        semester: parsedSemester,
        section: section.trim(),
        sem_start: semStart,
        sem_end: semEnd.length > 0 ? semEnd : null,
        tracking_start_date: joiningMidsemester ? trackingStartDate : semStart,
      });
      setProfileState(savedProfile);
      toast.success("Semester setup complete");
      await navigate({ to: "/", replace: true });
    } catch (error) {
      await Promise.allSettled(createdSubjectIds.map((subjectId) => backend.deleteSubject(user.id, subjectId)));
      setErrorMsg(error instanceof Error ? error.message : "Could not save setup.");
    } finally {
      setSaving(false);
    }
  };

  if (loading || session === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              Semester setup
            </h1>
            <p className="text-xs text-muted-foreground">
              Configure your term dates so Attend generates classes accurately.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              void signOut();
            }}
          >
            Sign out
          </Button>
        </div>

        <Card className="border-border bg-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Academic profile</CardTitle>
            <CardDescription className="text-xs">
              All calendar dates use Asia/Kolkata (IST) with Monday-based weeks.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(event) => {
                void handleSubmit(event);
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="onboard-program">Program</Label>
                <Input
                  id="onboard-program"
                  placeholder="e.g. B.Tech CSE"
                  value={program}
                  onChange={(event) => {
                    setProgram(event.target.value);
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="onboard-semester">Semester</Label>
                  <Select value={semester} onValueChange={setSemester}>
                    <SelectTrigger id="onboard-semester">
                      <SelectValue placeholder="Semester" />
                    </SelectTrigger>
                    <SelectContent>
                      {SEMESTERS.map((sem) => (
                        <SelectItem key={sem} value={String(sem)}>
                          Semester {sem}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="onboard-section">Section</Label>
                  <Input
                    id="onboard-section"
                    placeholder="e.g. A / CS-2"
                    value={section}
                    onChange={(event) => {
                      setSection(event.target.value);
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="onboard-sem-start">Semester start</Label>
                  <Input
                    id="onboard-sem-start"
                    type="date"
                    value={semStart}
                    onChange={(event) => {
                      setSemStart(event.target.value);
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="onboard-sem-end">End date (optional)</Label>
                  <Input
                    id="onboard-sem-end"
                    type="date"
                    value={semEnd}
                    onChange={(event) => {
                      setSemEnd(event.target.value);
                    }}
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-border p-3">
                <Label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={joiningMidsemester} onCheckedChange={(checked) => { setJoiningMidsemester(checked === true); }} />
                  Joining mid-semester?
                </Label>
                {joiningMidsemester ? (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="tracking-start">Track attendance from</Label>
                      <Input id="tracking-start" type="date" value={trackingStartDate} onChange={(event) => { setTrackingStartDate(event.target.value); }} />
                    </div>
                    {baselineSubjects.map((subject, index) => (
                      <div key={index} className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                        <Input aria-label="Subject code" placeholder="Code" value={subject.code} onChange={(event) => { const next = [...baselineSubjects]; next[index] = { ...subject, code: event.target.value }; setBaselineSubjects(next); }} />
                        <Input aria-label="Subject name" placeholder="Name" value={subject.name} onChange={(event) => { const next = [...baselineSubjects]; next[index] = { ...subject, name: event.target.value }; setBaselineSubjects(next); }} />
                        <Input aria-label="Baseline held" type="number" min={0} placeholder="Held" value={subject.held} onChange={(event) => { const next = [...baselineSubjects]; next[index] = { ...subject, held: event.target.value }; setBaselineSubjects(next); }} />
                        <Input aria-label="Baseline attended" type="number" min={0} placeholder="Attended" value={subject.attended} onChange={(event) => { const next = [...baselineSubjects]; next[index] = { ...subject, attended: event.target.value }; setBaselineSubjects(next); }} />
                        <Button type="button" variant="ghost" size="sm" className="col-span-2" onClick={() => { setBaselineSubjects(baselineSubjects.filter((_, itemIndex) => itemIndex !== index)); }}>Remove subject</Button>
                      </div>
                    ))}
                    <Button type="button" variant="outline" size="sm" onClick={() => { setBaselineSubjects([...baselineSubjects, { code: "", name: "", held: "0", attended: "0" }]); }}>Add baseline subject</Button>
                  </div>
                ) : null}
              </div>

              {errorMsg === null ? null : (
                <p className="text-xs font-medium text-danger">{errorMsg}</p>
              )}

              <Button type="submit" className="w-full" disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                <span>Start tracking</span>
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
