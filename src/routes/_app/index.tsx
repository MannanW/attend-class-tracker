import type { ReactElement } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Calendar, Clock, MapPin, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/lib/auth-context";
import type {
  AttendanceStatus,
  ClassInstance,
  SubjectWithTeachers,
} from "@/lib/domain";
import { getSubjectColorToken } from "@/lib/domain";
import type { KolkataNowParts } from "@/lib/kolkata-date";
import {
  daysBetween,
  formatShortDate,
  formatTimeLabel,
  getKolkataNowParts,
  isClassNow,
} from "@/lib/kolkata-date";
import {
  useClassInstancesQuery,
  useMarkAttendanceMutation,
  useSubjectsQuery,
} from "@/lib/use-attend-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/")({
  component: HomePage,
});

type ActionOption = {
  readonly status: Exclude<AttendanceStatus, "pending">;
  readonly label: string;
  readonly activeClass: string;
};

const ATTENDANCE_ACTIONS: ReadonlyArray<ActionOption> = [
  {
    status: "present",
    label: "Present",
    activeClass: "border-success/50 bg-success/20 text-success hover:bg-success/25",
  },
  {
    status: "absent",
    label: "Absent",
    activeClass: "border-danger/50 bg-danger/20 text-danger hover:bg-danger/25",
  },
  {
    status: "proxy",
    label: "Proxy",
    activeClass: "border-warning/50 bg-warning/20 text-warning hover:bg-warning/25",
  },
  {
    status: "cancelled",
    label: "Cancelled",
    activeClass:
      "border-muted-foreground/40 bg-muted text-muted-foreground hover:bg-muted/80",
  },
];

function ClassCard({
  instance,
  subject,
  isNow,
  showDate,
  isPendingMutation,
  onMark,
}: {
  readonly instance: ClassInstance;
  readonly subject: SubjectWithTeachers | undefined;
  readonly isNow: boolean;
  readonly showDate: boolean;
  readonly isPendingMutation: boolean;
  readonly onMark: (status: Exclude<AttendanceStatus, "pending">) => void;
}): ReactElement {
  const colorToken = getSubjectColorToken(subject?.color ?? "sky");
  const teachersText =
    instance.teachers.length > 0 ? instance.teachers.join(", ") : "No teachers assigned";

  return (
    <Card
      className={cn(
        "border-l-4 bg-card transition-colors",
        colorToken.borderClass,
        isNow && "ring-1 ring-info/50",
      )}
    >
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-xs font-semibold text-muted-foreground">
                {subject?.code ?? "CLASS"}
              </span>
              {subject === undefined ? null : (
                <Badge variant="outline" className={cn("h-5 px-1.5 text-[10px]", colorToken.badgeClass)}>
                  {subject.type === "lab" ? "Lab" : "Theory"}
                </Badge>
              )}
              {isNow ? (
                <Badge className="h-5 bg-info px-1.5 text-[10px] font-semibold text-info-foreground">
                  Now
                </Badge>
              ) : null}
            </div>
            <h3 className="truncate text-sm font-semibold text-foreground">
              {subject?.name ?? "Unknown subject"}
            </h3>
          </div>

          <div className="shrink-0 text-right">
            <p className="flex items-center justify-end gap-1 text-xs font-medium text-foreground">
              <Clock className="h-3 w-3 text-muted-foreground" />
              <span>
                {formatTimeLabel(instance.start_time)} – {formatTimeLabel(instance.end_time)}
              </span>
            </p>
            {showDate ? (
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {formatShortDate(instance.date)}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span>{instance.location.length > 0 ? instance.location : "Location unset"}</span>
          </span>
          <span className="flex items-center gap-1">
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span>{teachersText}</span>
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {ATTENDANCE_ACTIONS.map((action) => {
            const isSelected = instance.status === action.status;
            return (
              <Button
                key={action.status}
                type="button"
                size="sm"
                variant="outline"
                disabled={isPendingMutation}
                onClick={() => {
                  onMark(action.status);
                }}
                className={cn(
                  "h-8 px-2 text-xs font-medium",
                  isSelected
                    ? action.activeClass
                    : "border-border/80 bg-background/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {action.label}
              </Button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function HomePage(): ReactElement {
  const { user, profile } = useAuth();
  const [nowParts, setNowParts] = useState<KolkataNowParts>(() => getKolkataNowParts());

  useEffect(() => {
    const interval = setInterval(() => {
      setNowParts(getKolkataNowParts());
    }, 30_000);
    return () => {
      clearInterval(interval);
    };
  }, []);

  const subjectsQuery = useSubjectsQuery(user?.id);
  const instancesQuery = useClassInstancesQuery(user?.id);
  const markMutation = useMarkAttendanceMutation(user?.id);

  const subjectById = new Map<string, SubjectWithTeachers>();
  for (const subject of subjectsQuery.data ?? []) {
    subjectById.set(subject.id, subject);
  }

  const allInstances = instancesQuery.data ?? [];
  const todaysClasses = [...allInstances]
    .filter((item) => item.date === nowParts.date)
    .toSorted((a, b) => a.start_time.localeCompare(b.start_time));

  const unmarkedPastClasses = [...allInstances]
    .filter((item) => item.date < nowParts.date && item.status === "pending")
    .toSorted((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      return dateCmp === 0 ? a.start_time.localeCompare(b.start_time) : dateCmp;
    });

  const semStart = profile?.sem_start ?? null;
  const isBeforeSemesterStart = semStart !== null && nowParts.date < semStart;
  const daysUntilStart =
    semStart !== null && isBeforeSemesterStart ? daysBetween(nowParts.date, semStart) : 0;

  const handleMark = (
    instanceId: string,
    status: Exclude<AttendanceStatus, "pending">,
  ): void => {
    markMutation.mutate(
      { instanceId, status },
      {
        onError: (error) => {
          toast.error(error.message);
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Today</h1>
          <p className="text-xs text-muted-foreground">{formatShortDate(nowParts.date)} · IST</p>
        </div>
        <div className="text-right">
          <span className="rounded-md border border-border bg-card px-2 py-1 font-mono text-xs text-muted-foreground">
            {formatTimeLabel(nowParts.time)}
          </span>
        </div>
      </div>

      {isBeforeSemesterStart && semStart !== null ? (
        <Card className="border-primary/30 bg-card">
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Calendar className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">
                Semester starts in {daysUntilStart} {daysUntilStart === 1 ? "day" : "days"}
              </p>
              <p className="text-xs text-muted-foreground">
                Starts on {formatShortDate(semStart)}. You can still set up subjects and your
                timetable now.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <section className="space-y-3" aria-label="Today's classes">
        {instancesQuery.isLoading ? (
          <Card className="bg-card">
            <CardContent className="p-4 text-xs text-muted-foreground">
              Loading today&apos;s schedule…
            </CardContent>
          </Card>
        ) : todaysClasses.length === 0 ? (
          <Card className="bg-card">
            <CardContent className="space-y-2 p-5 text-center">
              <p className="text-sm font-medium text-foreground">No classes scheduled today</p>
              <p className="text-xs text-muted-foreground">
                {(subjectsQuery.data?.length ?? 0) === 0
                  ? "Start by adding your subjects and weekly timetable rules."
                  : "Enjoy the break or review your weekly timetable rules."}
              </p>
              <div className="flex justify-center gap-2 pt-1">
                <Button asChild size="sm" variant="outline">
                  <Link to="/subjects">Subjects</Link>
                </Button>
                <Button asChild size="sm">
                  <Link to="/timetable">Timetable</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          todaysClasses.map((instance) => (
            <ClassCard
              key={instance.id}
              instance={instance}
              subject={subjectById.get(instance.subject_id)}
              isNow={isClassNow(instance, nowParts)}
              showDate={false}
              isPendingMutation={markMutation.isPending}
              onMark={(status) => {
                handleMark(instance.id, status);
              }}
            />
          ))
        )}
      </section>

      {unmarkedPastClasses.length > 0 ? (
        <section className="space-y-3" aria-label="Unmarked past classes">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Unmarked past classes</h2>
            <Badge variant="outline" className="text-[11px] text-warning border-warning/40">
              {unmarkedPastClasses.length} pending
            </Badge>
          </div>
          <div className="space-y-3">
            {unmarkedPastClasses.map((instance) => (
              <ClassCard
                key={instance.id}
                instance={instance}
                subject={subjectById.get(instance.subject_id)}
                isNow={false}
                showDate={true}
                isPendingMutation={markMutation.isPending}
                onMark={(status) => {
                  handleMark(instance.id, status);
                }}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
