import type { ReactElement } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, Copy, KeyRound, Loader2, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/auth-context";
import { isValidUsername, normalizeUsername, usernameToInternalEmail } from "@/lib/domain";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  acknowledgeRecoveryCodeFn,
  checkUsernameAvailabilityFn,
  issueRecoveryCodeFn,
} from "@/lib/auth-rpc";

export const Route = createFileRoute("/auth")({
  component: AuthPage,
});

type AvailabilityState =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "invalid" }
  | { readonly kind: "available" }
  | { readonly kind: "taken" }
  | { readonly kind: "error"; readonly message: string };

async function queryUsernameAvailability(username: string): Promise<AvailabilityState> {
  try {
    const res = await checkUsernameAvailabilityFn({ data: { username } });
    if (!res.configured) {
      return {
        kind: "error",
        message: "Supabase is not configured on the server.",
      };
    }
    if (!res.valid) {
      return { kind: "invalid" };
    }
    return { kind: res.available ? "available" : "taken" };
  } catch {
    return {
      kind: "error",
      message: "Could not verify username availability right now.",
    };
  }
}

function AuthPage(): ReactElement {
  const navigate = useNavigate();
  const { configured, loading, session, profile, refreshProfile } = useAuth();

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [usernameInput, setUsernameInput] = useState<string>("");
  const [passwordInput, setPasswordInput] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<AvailabilityState>({ kind: "idle" });

  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [savedChecked, setSavedChecked] = useState<boolean>(false);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [acknowledging, setAcknowledging] = useState<boolean>(false);

  const normalizedUsername = normalizeUsername(usernameInput);

  useEffect(() => {
    if (loading || session === null || recoveryCode !== null) {
      return;
    }
    if (profile !== null && profile.onboarding_completed) {
      void navigate({ to: "/", replace: true });
      return;
    }
    void navigate({ to: "/onboarding", replace: true });
  }, [loading, navigate, profile, recoveryCode, session]);

  useEffect(() => {
    if (mode !== "signup" || !configured) {
      setAvailability({ kind: "idle" });
      return () => {};
    }
    if (normalizedUsername.length === 0) {
      setAvailability({ kind: "idle" });
      return () => {};
    }
    if (!isValidUsername(normalizedUsername)) {
      setAvailability({ kind: "invalid" });
      return () => {};
    }

    let active = true;
    setAvailability({ kind: "checking" });
    const timer = setTimeout(() => {
      void queryUsernameAvailability(normalizedUsername).then((nextState) => {
        if (active) {
          setAvailability(nextState);
        }
        return nextState;
      });
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [configured, mode, normalizedUsername]);

  const handleSignIn = async (event: { readonly preventDefault: () => void }): Promise<void> => {
    event.preventDefault();
    setFormError(null);

    const client = getSupabaseBrowserClient();
    if (client === null) {
      setFormError("Supabase client environment variables are not configured.");
      return;
    }
    if (!isValidUsername(normalizedUsername)) {
      setFormError("Enter a valid username (3-32 chars: letters, numbers, '.', '_' or '-').");
      return;
    }
    if (passwordInput.length < 6) {
      setFormError("Password must be at least 6 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const email = usernameToInternalEmail(normalizedUsername);
      const password = passwordInput;
      setPasswordInput("");

      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error !== null || data.session === null) {
        setFormError(error?.message ?? "Invalid username or password.");
        return;
      }

      const loadedProfile = await refreshProfile();
      if (loadedProfile !== null && loadedProfile.onboarding_completed) {
        await navigate({ to: "/", replace: true });
      } else {
        await navigate({ to: "/onboarding", replace: true });
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not sign in.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUp = async (event: { readonly preventDefault: () => void }): Promise<void> => {
    event.preventDefault();
    setFormError(null);

    const client = getSupabaseBrowserClient();
    if (client === null) {
      setFormError("Supabase client environment variables are not configured.");
      return;
    }
    if (!isValidUsername(normalizedUsername)) {
      setFormError("Username must be 3-32 characters of letters, numbers, '.', '_' or '-'.");
      return;
    }
    if (passwordInput.length < 6) {
      setFormError("Choose a password with at least 6 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const availabilityResult = await checkUsernameAvailabilityFn({
        data: { username: normalizedUsername },
      });
      if (!availabilityResult.available) {
        setAvailability({ kind: "taken" });
        setFormError("That username is already taken.");
        return;
      }

      const email = usernameToInternalEmail(normalizedUsername);
      const password = passwordInput;
      setPasswordInput("");

      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          data: { username: normalizedUsername },
        },
      });
      if (error !== null) {
        setFormError(error.message);
        return;
      }
      if (data.session === null) {
        setFormError(
          "Account created, but no active session was returned. Disable email confirmation in Supabase Auth settings for @users.invalid usernames.",
        );
        return;
      }

      const issued = await issueRecoveryCodeFn({
        data: {
          accessToken: data.session.access_token,
          username: normalizedUsername,
        },
      });
      setRecoveryCode(issued.recoveryCode);
      setSavedChecked(false);
      await refreshProfile();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not create account.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecoveryCode = async (): Promise<void> => {
    if (recoveryCode === null) {
      return;
    }
    try {
      await navigator.clipboard.writeText(recoveryCode);
      setCopiedCode(true);
      toast.success("Recovery code copied");
    } catch {
      toast.error("Copy failed — please write the code down manually");
    }
  };

  const handleConfirmSaved = async (): Promise<void> => {
    if (!savedChecked || session === null) {
      return;
    }
    setAcknowledging(true);
    try {
      await acknowledgeRecoveryCodeFn({ data: { accessToken: session.access_token } });
      setRecoveryCode(null);
      await navigate({ to: "/onboarding", replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not continue");
    } finally {
      setAcknowledging(false);
    }
  };

  if (recoveryCode !== null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
        <Card className="w-full max-w-md border-border bg-card">
          <CardHeader className="space-y-1.5">
            <div className="flex items-center gap-2 text-warning">
              <KeyRound className="h-5 w-5" />
              <CardTitle className="text-lg">Save your recovery code</CardTitle>
            </div>
            <CardDescription>
              This code is shown once and stored only as a server-side hash. Save it somewhere safe
              before continuing.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-3">
              <code className="font-mono text-sm font-semibold tracking-wider text-foreground">
                {recoveryCode}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void handleCopyRecoveryCode();
                }}
              >
                {copiedCode ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                <span>{copiedCode ? "Copied" : "Copy"}</span>
              </Button>
            </div>

            <div className="flex items-start gap-2.5 rounded-md border border-border/70 bg-muted/40 p-3">
              <Checkbox
                id="recovery-saved"
                checked={savedChecked}
                onCheckedChange={(checked) => {
                  setSavedChecked(checked === true);
                }}
              />
              <Label htmlFor="recovery-saved" className="text-xs leading-relaxed text-foreground">
                I saved it — I understand this recovery code will not be shown again.
              </Label>
            </div>

            <Button
              type="button"
              className="w-full"
              disabled={!savedChecked || acknowledging}
              onClick={() => {
                void handleConfirmSaved();
              }}
            >
              {acknowledging ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>Continue to setup</span>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-base font-bold text-primary ring-1 ring-primary/30">
            A
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Attend</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Track classes, stay above 75%, zero clutter.
          </p>
        </div>

        {configured ? null : (
          <Alert variant="destructive">
            <ShieldAlert className="h-4 w-4" />
            <AlertTitle>Supabase not configured</AlertTitle>
            <AlertDescription className="text-xs">
              Add <code>VITE_SUPABASE_URL</code>, <code>VITE_SUPABASE_ANON_KEY</code>, and{" "}
              <code>SUPABASE_SERVICE_ROLE_KEY</code> to <code>.env</code> (see{" "}
              <code>.env.example</code>) and apply the SQL migration in{" "}
              <code>supabase/migrations/</code>.
            </AlertDescription>
          </Alert>
        )}

        <Card className="border-border bg-card">
          <CardHeader className="pb-3">
            <Tabs
              value={mode}
              onValueChange={(nextValue) => {
                setMode(nextValue === "signup" ? "signup" : "signin");
                setFormError(null);
              }}
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="signin">Sign in</TabsTrigger>
                <TabsTrigger value="signup">Create account</TabsTrigger>
              </TabsList>

              <TabsContent value="signin" className="mt-4">
                <form
                  onSubmit={(event) => {
                    void handleSignIn(event);
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="signin-username">Username</Label>
                    <Input
                      id="signin-username"
                      autoComplete="username"
                      placeholder="e.g. mannan"
                      value={usernameInput}
                      onChange={(event) => {
                        setUsernameInput(event.target.value);
                      }}
                      disabled={submitting || !configured}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="signin-password">Password</Label>
                    <Input
                      id="signin-password"
                      type="password"
                      autoComplete="current-password"
                      value={passwordInput}
                      onChange={(event) => {
                        setPasswordInput(event.target.value);
                      }}
                      disabled={submitting || !configured}
                    />
                  </div>

                  {formError === null ? null : (
                    <p className="text-xs font-medium text-danger">{formError}</p>
                  )}

                  <Button type="submit" className="w-full" disabled={submitting || !configured}>
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    <span>Sign in</span>
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="signup" className="mt-4">
                <form
                  onSubmit={(event) => {
                    void handleSignUp(event);
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="signup-username">Username</Label>
                    <Input
                      id="signup-username"
                      autoComplete="username"
                      placeholder="e.g. mannan"
                      value={usernameInput}
                      onChange={(event) => {
                        setUsernameInput(event.target.value);
                      }}
                      disabled={submitting || !configured}
                    />
                    {availability.kind === "checking" ? (
                      <p className="text-xs text-muted-foreground">Checking availability…</p>
                    ) : null}
                    {availability.kind === "invalid" ? (
                      <p className="text-xs text-muted-foreground">
                        3–32 characters using letters, numbers, <code>.</code>, <code>_</code>, or{" "}
                        <code>-</code>.
                      </p>
                    ) : null}
                    {availability.kind === "available" ? (
                      <p className="text-xs font-medium text-success">
                        @{normalizedUsername} is available
                      </p>
                    ) : null}
                    {availability.kind === "taken" ? (
                      <p className="text-xs font-medium text-danger">
                        @{normalizedUsername} is unavailable
                      </p>
                    ) : null}
                    {availability.kind === "error" ? (
                      <p className="text-xs text-warning">{availability.message}</p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="signup-password">Password</Label>
                    <Input
                      id="signup-password"
                      type="password"
                      autoComplete="new-password"
                      value={passwordInput}
                      onChange={(event) => {
                        setPasswordInput(event.target.value);
                      }}
                      disabled={submitting || !configured}
                    />
                  </div>

                  {formError === null ? null : (
                    <p className="text-xs font-medium text-danger">{formError}</p>
                  )}

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={
                      submitting ||
                      !configured ||
                      availability.kind === "taken" ||
                      availability.kind === "invalid"
                    }
                  >
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    <span>Create account</span>
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          </CardHeader>
        </Card>
      </div>
    </div>
  );
}
