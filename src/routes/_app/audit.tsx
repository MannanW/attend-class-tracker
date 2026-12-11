import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/lib/auth-context";
import type { AuditLogEntry } from "@/lib/domain";
import { useAuditLogQuery, useUndoAuditMutation } from "@/lib/use-attend-data";

export const Route = createFileRoute("/_app/audit")({
  component: AuditPage,
});

function actionLabel(entry: AuditLogEntry): string {
  if (entry.old_data === null) { return "Created"; }
  if (entry.new_data === null) { return "Deleted"; }
  return "Updated";
}

function supportsUndo(entry: AuditLogEntry): boolean {
  if (entry.entity === "subjects") {
    return entry.old_data !== null;
  }
  return (entry.entity === "calendar_events" || entry.entity === "exceptions") &&
    (entry.old_data !== null || entry.new_data !== null);
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

function AuditPage(): ReactElement {
  const { user, profile } = useAuth();
  const auditQuery = useAuditLogQuery(user?.id);
  const undoMutation = useUndoAuditMutation(user?.id, {
    userId: user?.id,
    semStart: profile?.sem_start ?? null,
    semEnd: profile?.sem_end ?? null,
  });

  const undo = async (entry: AuditLogEntry): Promise<void> => {
    try {
      await undoMutation.mutateAsync(entry);
      toast.success("Change undone");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not undo this change.");
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Audit History</h1>
        <p className="text-xs text-muted-foreground">Review recent changes and undo supported edits.</p>
      </div>
      {auditQuery.isLoading ? (
        <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : auditQuery.error === null ? (
        (auditQuery.data ?? []).length === 0 ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">No audit entries yet.</CardContent></Card>
        ) : (
          <div className="space-y-2">
            {(auditQuery.data ?? []).map((entry) => (
              <Card key={entry.id}>
                <CardContent className="flex items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{actionLabel(entry)} {entry.entity.replaceAll("_", " ")}</p>
                    <p className="text-xs text-muted-foreground">{formatTimestamp(entry.created_at)} · {entry.source}</p>
                  </div>
                  {supportsUndo(entry) ? (
                    <Button type="button" size="sm" variant="outline" disabled={undoMutation.isPending} onClick={() => { void undo(entry); }}>
                      <Undo2 className="h-3.5 w-3.5" /> Undo
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        )
      ) : (
        <Card><CardContent className="p-4 text-sm text-destructive">{auditQuery.error.message}</CardContent></Card>
      )}
    </div>
  );
}
