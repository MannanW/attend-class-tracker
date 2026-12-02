import type { ReactElement } from "react";
import { Outlet, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect } from "react";

import { AppShell } from "@/components/app-shell";
import { useAuth } from "@/lib/auth-context";
import { useWindowSyncOnOpen } from "@/lib/use-attend-data";

export const Route = createFileRoute("/_app")({
  component: AuthenticatedAppLayout,
});

function AuthenticatedAppLayout(): ReactElement {
  const navigate = useNavigate();
  const { configured, loading, session, user, profile, profileError } = useAuth();

  const isReady =
    configured &&
    !loading &&
    session !== null &&
    user !== null &&
    profile !== null &&
    profile.onboarding_completed;

  useEffect(() => {
    if (loading) {
      return;
    }
    if (!configured || session === null || user === null) {
      void navigate({ to: "/auth", replace: true });
      return;
    }
    if ((profile === null || !profile.onboarding_completed) && profileError === null) {
      void navigate({ to: "/onboarding", replace: true });
    }
  }, [configured, loading, navigate, profile, profileError, session, user]);

  useWindowSyncOnOpen({
    userId: user?.id,
    semStart: profile?.sem_start ?? null,
    semEnd: profile?.sem_end ?? null,
    enabled: isReady,
  });

  if (loading || !isReady) {
    if (profileError !== null) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background px-4">
          <div className="max-w-sm rounded-lg border border-border bg-card p-5 text-center">
            <p className="text-sm font-medium text-danger">Could not load your profile</p>
            <p className="mt-1 text-xs text-muted-foreground">{profileError}</p>
          </div>
        </div>
      );
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
