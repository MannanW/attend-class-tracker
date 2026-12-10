import type { ReactElement } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

    setSaving(true);
    try {
      const backend = createSupabaseAttendBackend(client);
      const parsedMeta = SessionMetadataSchema.safeParse(user.user_metadata);
      const username =
        profile?.username ??
        resolveOnboardingUsername(
          parsedMeta.success ? parsedMeta.data.username : undefined,
          user.email,
        );
      const savedProfile = await backend.saveOnboarding(user.id, username, {
        program: program.trim(),
        semester: parsedSemester,
        section: section.trim(),
        sem_start: semStart,
        sem_end: semEnd.length > 0 ? semEnd : null,
      });
      setProfileState(savedProfile);
      toast.success("Semester setup complete");
      await navigate({ to: "/", replace: true });
    } catch (error) {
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

              {errorMsg === null ? null : (
                <p className="text-xs font-medium text-danger">{errorMsg}</p>
              )}

              <Button type="submit" className="w-full" disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                <span>Start tracking</span>
              </Button>
            </form>
            <div className="space-y-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigate({ to: "/timetable" });
                }}
                className="w-full"
              >
                Import timetable from screenshot
              </Button>
              <p className="text-xs text-muted-foreground">
                Opens Timetable, where you can upload a screenshot and review parsed rules before saving.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
