import type { ReactElement } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, Copy, KeyRound, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/auth-context";
import { isValidUsername, normalizeUsername, usernameToInternalEmail } from "@/lib/domain";
import { formatError } from "@/lib/utils";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  acknowledgeRecoveryCodeFn,
  checkUsernameAvailabilityFn,
  issueRecoveryCodeFn,
  resetPasswordWithRecoveryCodeFn,
  verifyRecoveryCodeFn,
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
  } catch (error) {
    return {
      kind: "error",
      message: error instanceof Error ? formatError(error) : String(error),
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
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryVerified, setRecoveryVerified] = useState(false);
  const [recoveryUsername, setRecoveryUsername] = useState("");
  const [recoveryCodeInput, setRecoveryCodeInput] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryPasswordConfirm, setRecoveryPasswordConfirm] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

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
      let availabilityResult: { readonly available: boolean };
      try {
        availabilityResult = await checkUsernameAvailabilityFn({
          data: { username: normalizedUsername },
        });
      } catch (error) {
        setFormError(error instanceof Error ? formatError(error) : String(error));
        return;
      }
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

  const handleVerifyRecovery = async (event: { readonly preventDefault: () => void }): Promise<void> => {
    event.preventDefault();
    setRecoveryError(null);
    const username = normalizeUsername(recoveryUsername);
    if (!isValidUsername(username) || recoveryCodeInput.trim().length === 0) {
      setRecoveryError("Enter your username and recovery code.");
      return;
    }
    setRecoveryBusy(true);
    try {
      const result = await verifyRecoveryCodeFn({
        data: { username, recoveryCode: recoveryCodeInput.trim() },
      });
      if (!result.valid) {
        setRecoveryError("Invalid username or recovery code.");
        return;
      }
      setRecoveryVerified(true);
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : "Could not verify recovery code.");
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleResetPassword = async (event: { readonly preventDefault: () => void }): Promise<void> => {
    event.preventDefault();
    setRecoveryError(null);
    if (recoveryPassword.length < 6) {
      setRecoveryError("Password must be at least 6 characters.");
      return;
    }
    if (recoveryPassword !== recoveryPasswordConfirm) {
      setRecoveryError("Passwords do not match.");
      return;
    }
    setRecoveryBusy(true);
    try {
      const username = normalizeUsername(recoveryUsername);
      await resetPasswordWithRecoveryCodeFn({
        data: { username, recoveryCode: recoveryCodeInput.trim(), newPassword: recoveryPassword },
      });
      setUsernameInput(username);
      setRecoveryPassword("");
      setRecoveryPasswordConfirm("");
      setRecoveryCodeInput("");
      setRecoveryVerified(false);
      setRecoveryOpen(false);
      setMode("signin");
      toast.success("Password reset. Sign in with your new password.");
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : "Could not reset password.");
    } finally {
      setRecoveryBusy(false);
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
              <span>Continue</span>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (recoveryOpen) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
        <Card className="w-full max-w-md border-border bg-card">
          <CardHeader>
            <CardTitle className="text-lg">Reset password</CardTitle>
            <CardDescription>
              {recoveryVerified ? "Recovery code verified. Choose a new password." : "Verify your username and one-time recovery code."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {recoveryVerified ? (
              <form onSubmit={(event) => { void handleResetPassword(event); }} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="recovery-new-password">New password</Label>
                  <Input
                    id="recovery-new-password"
                    type="password"
                    autoComplete="new-password"
                    value={recoveryPassword}
                    onChange={(event) => { setRecoveryPassword(event.target.value); }}
                    disabled={recoveryBusy}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recovery-confirm-password">Confirm new password</Label>
                  <Input
                    id="recovery-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={recoveryPasswordConfirm}
                    onChange={(event) => { setRecoveryPasswordConfirm(event.target.value); }}
                    disabled={recoveryBusy}
                  />
                </div>
                {recoveryError === null ? null : <p className="text-xs font-medium text-destructive">{recoveryError}</p>}
                <Button type="submit" className="w-full" disabled={recoveryBusy || !configured}>
                  {recoveryBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <span>Set new password</span>
                </Button>
              </form>
            ) : (
              <form onSubmit={(event) => { void handleVerifyRecovery(event); }} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="recovery-username">Username</Label>
                  <Input
                    id="recovery-username"
                    autoComplete="username"
                    value={recoveryUsername}
                    onChange={(event) => { setRecoveryUsername(event.target.value); }}
                    disabled={recoveryBusy}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recovery-code">Recovery code</Label>
                  <Input
                    id="recovery-code"
                    autoComplete="one-time-code"
                    placeholder="ATTEND-XXXX-XXXX-XXXX"
                    value={recoveryCodeInput}
                    onChange={(event) => { setRecoveryCodeInput(event.target.value); }}
                    disabled={recoveryBusy}
                  />
                </div>
                {recoveryError === null ? null : <p className="text-xs font-medium text-destructive">{recoveryError}</p>}
                <Button type="submit" className="w-full" disabled={recoveryBusy || !configured}>
                  {recoveryBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <span>Verify recovery code</span>
                </Button>
              </form>
            )}
            <Button
              type="button"
              variant="link"
              className="mt-3 w-full"
              disabled={recoveryBusy}
              onClick={() => {
                setRecoveryOpen(false);
                setRecoveryVerified(false);
                setRecoveryError(null);
                setRecoveryPassword("");
                setRecoveryPasswordConfirm("");
              }}
            >
              Back to sign in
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
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-base font-bold text-primary ring-1 ring-primary/30">A</div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Attend</h1>
          <p className="mt-1 text-sm text-muted-foreground">Track classes, stay above 75%, zero clutter.</p>
        </div>
        <div className="rounded-xl border text-card-foreground shadow border-border bg-card">
          <div className="flex flex-col space-y-1.5 p-6 pb-3">
            <Tabs value={mode} onValueChange={(value) => {
              setMode(value === "signin" ? "signin" : "signup");
            }}>
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="signin" className="text-sm font-medium">
                  Sign in
                </TabsTrigger>
                <TabsTrigger value="signup" className="text-sm font-medium">
                  Create account
                </TabsTrigger>
              </TabsList>
              <TabsContent value="signin" className="mt-4 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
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
                    <p className="text-xs font-medium text-destructive">{formError}</p>
                  )}

                  <Button type="submit" className="w-full" disabled={submitting || !configured}>
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    <span>Sign in</span>
                  </Button>
                  <Button
                    type="button"
                    variant="link"
                    className="w-full text-xs"
                    onClick={() => {
                      setRecoveryUsername(usernameInput);
                      setRecoveryError(null);
                      setRecoveryOpen(true);
                    }}
                  >
                    Forgot password? Use recovery code
                  </Button>
                </form>
              </TabsContent>
              <TabsContent value="signup" className="mt-4 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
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
                      <p className="text-xs font-medium text-destructive">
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
                    <p className="text-xs font-medium text-destructive">{formError}</p>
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
          </div>
        </div>
      </div>
    </div>
  );
}
