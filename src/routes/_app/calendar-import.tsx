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
import { getRequiredBackend } from "@/lib/use-attend-data";
import type { ParsedCalendarResult } from "@/lib/domain";
import { ParsedCalendarResultSchema } from "@/lib/domain";
import { useCreateCalendarEventMutation } from "@/lib/use-attend-data";
import { formatShortDate } from "@/lib/kolkata-date";

const ImportStateSchema = z.object({ parsed: ParsedCalendarResultSchema });

type EditableEvent = {
  readonly title: string;
  readonly type: "holiday" | "break" | "exam" | "event";
  readonly start_date: string;
  readonly end_date: string | null;
  readonly end_tbd: boolean;
  readonly suppress_classes: boolean;
  readonly scope: "full_period" | "single_day" | "single_slot";
};

function emptyEvent(): EditableEvent {
  return {
    title: "",
    type: "event",
    start_date: "",
    end_date: null,
    end_tbd: false,
    suppress_classes: true,
    scope: "full_period",
  };
}

export const Route = createFileRoute("/_app/calendar-import")({
  component: CalendarImportPage,
});

function CalendarImportPage(): ReactElement {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [events, setEvents] = useState<ReadonlyArray<EditableEvent>>([]);
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const [loading, setLoading] = useState<boolean>(false);

  const ownerId = user?.id ?? "";

  const createEventMutation = useCreateCalendarEventMutation(ownerId.length > 0 ? ownerId : undefined);

  const stateResult = ImportStateSchema.safeParse(location.state);
  if (!stateResult.success) {
    toast.error("No import data to review.");
    navigate({ to: "/calendar" });
  } else {
    initializeFromParsed(stateResult.data.parsed);
  }

  function initializeFromParsed(result: ParsedCalendarResult): void {
    setEvents(
      result.events.map((e) => ({
        title: e.title,
        type: e.type,
        start_date: e.start_date,
        end_date: e.end_date,
        end_tbd: e.end_tbd,
        suppress_classes: e.suppress_classes,
        scope: e.scope,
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
      for (const event of events) {
        if (event.title.trim().length === 0) {
          throw new Error("Every event needs a title.");
        }
        const created = await createEventMutation.mutateAsync({
          type: event.type,
          title: event.title.trim(),
          start_date: event.start_date,
          end_date: event.end_date,
          end_tbd: event.end_tbd,
          suppress_classes: event.suppress_classes,
          scope: event.scope,
          scope_target: null,
        });
        await getRequiredBackend().writeAuditLog(
          ownerId,
          "calendar_events",
          created.id,
          null,
          { title: created.title, type: created.type, start_date: created.start_date, scope: created.scope },
          "manual",
        );
      }
      toast.success("Calendar events imported.");
      navigate({ to: "/calendar" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed.";
      setErrors([message]);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = (): void => {
    navigate({ to: "/calendar" });
  };

  const handleManual = (): void => {
    navigate({ to: "/calendar" });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold tracking-tight text-foreground">Review calendar import</h1>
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
          <CardTitle>Events</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {events.length === 0 ? (
            <p className="text-xs text-muted-foreground">No events parsed.</p>
          ) : (
            events.map((event, index) => (
              <div key={index} className="grid grid-cols-4 gap-3 items-end">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"event-title-" + index}>Title</Label>
                  <Input
                    id={"event-title-" + index}
                    value={event.title}
                    onChange={(eventTarget) => {
                      const next = [...events];
                      next[index] = { ...next[index], title: eventTarget.currentTarget.value };
                      setEvents(next);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"event-type-" + index}>Type</Label>
                  <Select
                    value={event.type}
                    onValueChange={(value) => {
                      const next = [...events];
                      next[index] = { ...next[index], type: value };
                      setEvents(next);
                    }}
                  >
                    <SelectTrigger id={"event-type-" + index}>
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
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"event-date-" + index}>Date</Label>
                  <Input
                    id={"event-date-" + index}
                    type="date"
                    value={event.start_date}
                    onChange={(eventTarget) => {
                      const next = [...events];
                      next[index] = { ...next[index], start_date: eventTarget.currentTarget.value };
                      setEvents(next);
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={"event-scope-" + index}>Scope</Label>
                  <Select
                    value={event.scope}
                    onValueChange={(value) => {
                      const next = [...events];
                      next[index] = { ...next[index], scope: value };
                      setEvents(next);
                    }}
                  >
                    <SelectTrigger id={"event-scope-" + index}>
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
            ))
          )}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Exams with unknown end date: leave end date empty and enable "End TBD".
        </p>
        <Button type="button" variant="outline" size="sm" onClick={handleRetry} disabled={loading}>
          Retry
        </Button>
        <Button type="button" disabled={loading} onClick={handleConfirm}>
          {loading ? "Importing..." : "Confirm import"}
        </Button>
      </div>
    </div>
  );
}
