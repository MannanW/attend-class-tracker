import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Check, Loader2, Send, Trash2, TriangleAlert } from "lucide-react";
import type { ReactElement, SyntheticEvent } from "react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import type { PendingChange } from "../../../supabase/functions/_shared/chat-edit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/lib/auth-context";
import {
  applyChatProposal,
  buildChatContext,
  discardChatProposal,
  formatChatAction,
  requestChatProposal,
} from "@/lib/chat";
import { getKolkataNowParts, getTodayKolkataDate } from "@/lib/kolkata-date";
import {
  getRequiredBackend,
  useCalendarEventsQuery,
  useClassInstancesQuery,
  useExceptionsQuery,
  useSubjectsQuery,
  useTimetableRulesQuery,
} from "@/lib/use-attend-data";

export const Route = createFileRoute("/_app/chat")({
  component: ChatPage,
});

const DATA_QUERY_KEYS = [
  "subjects",
  "timetable_rules",
  "class_instances",
  "calendar_events",
  "exceptions",
  "audit_log",
];

function formatCreatedAt(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

function ChatPage(): ReactElement {
  const queryClient = useQueryClient();
  const { user, profile } = useAuth();
  const userId = user?.id;
  const subjectsQuery = useSubjectsQuery(userId);
  const rulesQuery = useTimetableRulesQuery(userId);
  const instancesQuery = useClassInstancesQuery(userId);
  const eventsQuery = useCalendarEventsQuery(userId);
  const exceptionsQuery = useExceptionsQuery(userId);
  const pendingQuery = useQuery({
    queryKey: ["pending_changes", userId],
    enabled: userId !== undefined,
    queryFn: () => {
      if (userId === undefined) {
        return Promise.resolve([]);
      }
      return getRequiredBackend().listPendingChanges(userId);
    },
  });
  const [prompt, setPrompt] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmedSummary, setConfirmedSummary] = useState<string | null>(null);
  const context = useMemo(() => buildChatContext({
    currentDate: getTodayKolkataDate(),
    subjects: subjectsQuery.data ?? [],
    timetableRules: rulesQuery.data ?? [],
    classInstances: instancesQuery.data ?? [],
    calendarEvents: eventsQuery.data ?? [],
    exceptions: exceptionsQuery.data ?? [],
  }), [eventsQuery.data, exceptionsQuery.data, instancesQuery.data, rulesQuery.data, subjectsQuery.data]);
  const dataReady = subjectsQuery.data !== undefined && rulesQuery.data !== undefined &&
    instancesQuery.data !== undefined && eventsQuery.data !== undefined && exceptionsQuery.data !== undefined;
  const contextError = subjectsQuery.error ?? rulesQuery.error ?? instancesQuery.error ??
    eventsQuery.error ?? exceptionsQuery.error;

  const refreshDomainQueries = async (): Promise<void> => {
    await Promise.all([
      ...DATA_QUERY_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key, userId] })),
      queryClient.invalidateQueries({ queryKey: ["pending_changes", userId] }),
    ]);
  };

  const submit = async (): Promise<void> => {
    const cleanPrompt = prompt.trim();
    if (cleanPrompt.length === 0 || !dataReady) {
      return;
    }
    setBusyId("new");
    setError(null);
    setConfirmedSummary(null);
    try {
      await requestChatProposal(cleanPrompt, context);
      setPrompt("");
      await queryClient.invalidateQueries({ queryKey: ["pending_changes", userId] });
      toast.success("Proposal ready. Review it before confirming.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not create a proposal. Retry.");
    } finally {
      setBusyId(null);
    }
  };

  const confirm = async (pending: PendingChange): Promise<void> => {
    if (userId === undefined || profile?.sem_start === null || profile?.sem_start === undefined) {
      setError("Complete onboarding before confirming changes.");
      return;
    }
    setBusyId(pending.id);
    setError(null);
    setConfirmedSummary(null);
    try {
      await applyChatProposal({
        backend: getRequiredBackend(),
        userId,
        pending,
        context,
        semStart: profile.sem_start,
        semEnd: profile.sem_end,
        nowParts: getKolkataNowParts(),
      });
      setConfirmedSummary(pending.proposal.summary);
      toast.success("Changes confirmed and saved.");
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "Could not apply this proposal.");
    } finally {
      await refreshDomainQueries();
      setBusyId(null);
    }
  };

  const discard = async (pending: PendingChange): Promise<void> => {
    if (userId === undefined) {
      return;
    }
    setBusyId(pending.id);
    setError(null);
    setConfirmedSummary(null);
    try {
      await discardChatProposal(getRequiredBackend(), userId, pending.id);
      await queryClient.invalidateQueries({ queryKey: ["pending_changes", userId] });
      toast.success("Proposal discarded. No changes were saved.");
    } catch (discardError) {
      setError(discardError instanceof Error ? discardError.message : "Could not discard this proposal.");
    } finally {
      setBusyId(null);
    }
  };

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit();
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Chat</h1>
        <p className="text-xs text-muted-foreground">Describe a schedule or attendance edit. Nothing changes until you confirm.</p>
      </div>

      <Card>
        <CardContent className="p-4">
          <form className="space-y-3" onSubmit={onSubmit}>
            <label className="block text-xs font-medium" htmlFor="chat-prompt">What would you like to change?</label>
            <textarea
              id="chat-prompt"
              value={prompt}
              onChange={(event) => { setPrompt(event.target.value); }}
              placeholder="Example: Mark CS101 on 2026-12-11 at 09:00 as present"
              rows={3}
              maxLength={4000}
              disabled={busyId !== null || !dataReady}
              className="flex w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            />
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-muted-foreground">Uses your current subjects, timetable, calendar, and class window.</p>
              <Button type="submit" size="sm" disabled={busyId !== null || !dataReady || prompt.trim().length === 0}>
                {busyId === "new" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {busyId === "new" ? "Proposing?" : "Propose"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {!dataReady && contextError === null ? (
        <div className="flex justify-center p-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : null}
      {contextError instanceof Error ? (
        <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
          Could not load your current data: {contextError.message}
        </div>
      ) : null}
      {error === null ? null : (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-2">
            <p>{error}</p>
            {prompt.trim().length > 0 ? (
              <Button type="button" size="sm" variant="outline" disabled={busyId !== null || !dataReady} onClick={() => { void submit(); }}>
                Retry request
              </Button>
            ) : null}
          </div>
        </div>
      )}
      {confirmedSummary === null ? null : (
        <div className="rounded-md border border-success/30 bg-success/10 p-3 text-xs text-success">
          <p className="font-medium">Confirmed: {confirmedSummary}</p>
          <Link to="/audit" className="mt-1 inline-block underline underline-offset-2">Open Audit History to undo supported changes</Link>
        </div>
      )}

      <section className="space-y-3" aria-labelledby="pending-heading">
        <div>
          <h2 id="pending-heading" className="text-sm font-semibold">Pending proposals</h2>
          <p className="text-xs text-muted-foreground">These previews survive reloads until you confirm or discard them.</p>
        </div>
        {pendingQuery.isLoading ? (
          <div className="flex justify-center p-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : pendingQuery.error instanceof Error ? (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
            {pendingQuery.error.message}. Apply the pending_changes SQL in Lovable, then retry.
          </div>
        ) : (pendingQuery.data ?? []).length === 0 ? (
          <Card><CardContent className="p-4 text-sm text-muted-foreground">No pending proposals.</CardContent></Card>
        ) : (
          (pendingQuery.data ?? []).map((pending) => (
            <Card key={pending.id}>
              <CardHeader className="space-y-1 p-4 pb-2">
                <CardTitle className="text-sm leading-5">{pending.proposal.summary}</CardTitle>
                <p className="text-[11px] text-muted-foreground">Proposed {formatCreatedAt(pending.created_at)}</p>
              </CardHeader>
              <CardContent className="space-y-3 p-4 pt-1">
                <div className="space-y-2">
                  {pending.proposal.actions.map((action, index) => (
                    <div key={`${pending.id}:${index}`} className="rounded-md border border-border/70 bg-background/50 p-3">
                      <p className="text-xs font-medium">{index + 1}. {formatChatAction(action, context)}</p>
                      <details className="mt-1 text-[11px] text-muted-foreground">
                        <summary className="cursor-pointer select-none">Inspect action data</summary>
                        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded bg-muted/50 p-2 font-mono">{JSON.stringify(action, null, 2)}</pre>
                      </details>
                    </div>
                  ))}
                </div>
                {pending.proposal.warnings.length > 0 ? (
                  <div className="rounded-md border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
                    <p className="font-medium">Review warnings</p>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {pending.proposal.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  </div>
                ) : null}
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={busyId !== null} onClick={() => { void discard(pending); }}>
                    {busyId === pending.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    Discard
                  </Button>
                  <Button type="button" size="sm" disabled={busyId !== null || pending.proposal.actions.length === 0 || !dataReady} onClick={() => { void confirm(pending); }}>
                    {busyId === pending.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    Confirm
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </section>
    </div>
  );
}
