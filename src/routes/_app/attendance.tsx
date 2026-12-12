import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";
import type { ReactElement } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { calculateSubjectAttendance } from "@/lib/attendance-math";
import { useAuth } from "@/lib/auth-context";
import type { AttendanceStatus } from "@/lib/domain";
import { getSubjectColorToken } from "@/lib/domain";
import { useClassInstancesQuery, useSubjectsQuery } from "@/lib/use-attend-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/attendance")({
  component: AttendancePage,
});

function formatPercentage(percentage: number): string {
  return Number.isInteger(percentage) ? `${percentage}%` : `${percentage.toFixed(1)}%`;
}

function AttendancePage(): ReactElement {
  const { user, profile } = useAuth();
  const subjectsQuery = useSubjectsQuery(user?.id);
  const instancesQuery = useClassInstancesQuery(user?.id);

  const dangerMargin = profile?.danger_margin ?? 2;
  const subjects = subjectsQuery.data ?? [];
  const instances = instancesQuery.data ?? [];
  const trackingStart = profile?.tracking_start_date ?? profile?.sem_start ?? null;

  const statusesBySubject = new Map<string, Array<AttendanceStatus>>();
  for (const instance of instances) {
    if (trackingStart !== null && instance.date < trackingStart) {
      continue;
    }
    const existing = statusesBySubject.get(instance.subject_id) ?? [];
    existing.push(instance.status);
    statusesBySubject.set(instance.subject_id, existing);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-foreground">Attendance</h1>
        <p className="text-xs text-muted-foreground">
          75% target · danger margin {dangerMargin}{" "}
          {dangerMargin === 1 ? "class" : "classes"}
        </p>
      </div>

      {subjectsQuery.isLoading || instancesQuery.isLoading ? (
        <Card className="bg-card">
          <CardContent className="p-4 text-xs text-muted-foreground">
            Calculating attendance…
          </CardContent>
        </Card>
      ) : subjects.length === 0 ? (
        <Card className="bg-card">
          <CardContent className="space-y-2 p-6 text-center">
            <p className="text-sm font-medium text-foreground">No subjects added yet</p>
            <p className="text-xs text-muted-foreground">
              Add your subjects to begin tracking attendance.
            </p>
            <Button asChild size="sm" className="mt-2">
              <Link to="/subjects">Add subjects</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {subjects.map((subject) => {
            const summary = calculateSubjectAttendance(
              subject,
              statusesBySubject.get(subject.id) ?? [],
              dangerMargin,
            );
            const colorToken = getSubjectColorToken(subject.color);
            const isMuted = !subject.is_mandatory;

            return (
              <Card
                key={subject.id}
                className={cn(
                  "border-l-4 transition-colors",
                  colorToken.borderClass,
                  isMuted && "bg-card/60 opacity-80",
                  !isMuted && summary.isDanger && "border-danger/60 bg-danger/5",
                )}
              >
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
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
                        {subject.counts_as > 1 ? (
                          <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                            ×{subject.counts_as}
                          </Badge>
                        ) : null}
                        {subject.is_mandatory ? null : (
                          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                            Optional
                          </Badge>
                        )}
                        {!isMuted && summary.isDanger ? (
                          <Badge className="h-5 gap-1 bg-danger/20 px-1.5 text-[10px] text-danger border border-danger/40">
                            <AlertTriangle className="h-3 w-3" />
                            Danger zone
                          </Badge>
                        ) : null}
                      </div>
                      <h2 className="truncate text-sm font-semibold text-foreground">
                        {subject.name}
                      </h2>
                    </div>

                    <div className="shrink-0 text-right">
                      {summary.percentage === null ? (
                        <p className="text-xs font-medium text-muted-foreground">No classes yet</p>
                      ) : (
                        <>
                          <p
                            className={cn(
                              "text-xl font-bold tabular-nums leading-none",
                              isMuted
                                ? "text-muted-foreground"
                                : summary.isBelowThreshold
                                  ? "text-danger"
                                  : summary.isDanger
                                    ? "text-warning"
                                    : "text-success",
                            )}
                          >
                            {formatPercentage(summary.percentage)}
                          </p>
                          <p className="mt-1 font-mono text-xs text-muted-foreground">
                            {summary.attendedWeighted} / {summary.heldWeighted}
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {summary.percentage === null ? null : (
                    <Progress
                      value={Math.min(100, Math.max(0, summary.percentage))}
                      className="h-1.5"
                    />
                  )}

                  <div className="flex items-center justify-between text-xs">
                    <span
                      className={cn(
                        isMuted
                          ? "text-muted-foreground"
                          : summary.isBelowThreshold
                            ? "font-medium text-danger"
                            : summary.isDanger
                              ? "font-medium text-warning"
                              : "text-muted-foreground",
                      )}
                    >
                      {summary.statusMessage}
                    </span>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
