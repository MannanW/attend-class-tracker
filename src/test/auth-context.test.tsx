import type { AuthChangeEvent, Session, SupabaseClient, User } from "@supabase/supabase-js";
import { act, render, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AuthContextValue } from "@/lib/auth-context";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import type { Profile } from "@/lib/domain";
import { getOcrDraft, setOcrDraft } from "@/lib/ocr-draft";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

let latestAuth: AuthContextValue | null = null;
let authListener: ((event: AuthChangeEvent, session: Session | null) => void) | null = null;
let client: SupabaseClient;

function session(userId: string): Session {
  const user: User = {
    id: userId,
    aud: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00.000Z",
  };
  return { access_token: "access", refresh_token: "refresh", expires_in: 3600, token_type: "bearer", user };
}

function profile(userId: string, username: string): Profile {
  return {
    id: userId,
    username,
    program: "B.Tech",
    section: "A",
    semester: 3,
    sem_start: "2026-08-31",
    sem_end: null,
    threshold: 75,
    danger_margin: 2,
    onboarding_completed: true,
    tracking_start_date: "2026-08-31",
  };
}

function Probe(): ReactElement {
  latestAuth = useAuth();
  return <span>{latestAuth.profile?.username ?? "none"}</span>;
}

beforeEach(() => {
  latestAuth = null;
  authListener = null;
  vi.stubEnv("VITE_SUPABASE_URL", "https://attend.test");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-test-key");
  const configuredClient = getSupabaseBrowserClient();
  if (configuredClient === null) { throw new Error("Expected Supabase client"); }
  client = configuredClient;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Auth account switching", () => {
  it("ignores stale profile reads and clears raw OCR drafts on sign-out", async () => {
    const profileA = profile(USER_A, "student-a");
    const profileB = profile(USER_B, "student-b");
    let resolveA: ((value: Response) => void) | null = null;
    const pendingA = new Promise<Response>((resolve) => { resolveA = resolve; });
    vi.stubGlobal("fetch", vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = new URL(z.string().parse(input));
        if (url.pathname !== "/rest/v1/profiles") {
          return Promise.resolve(Response.json({ message: "Not found" }, { status: 404 }));
        }
        return url.searchParams.get("id") === `eq.${USER_A}` ? pendingA : Promise.resolve(Response.json(profileB));
      }));
    vi.spyOn(client.auth, "getSession").mockResolvedValue({ data: { session: session(USER_A) }, error: null });
    vi.spyOn(client.auth, "signOut").mockResolvedValue({ error: null });
    vi.spyOn(client.auth, "onAuthStateChange").mockImplementation((callback) => {
      const listener = (event: AuthChangeEvent, nextSession: Session | null): void => { void callback(event, nextSession); };
      authListener = listener;
      return { data: { subscription: { id: "test", callback: listener, unsubscribe: vi.fn<() => void>() } } };
    });

    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => { expect(latestAuth?.session?.user.id).toBe(USER_A); });
    act(() => {
      if (authListener === null) { throw new Error("Expected auth listener"); }
      authListener("SIGNED_IN", session(USER_B));
    });
    await waitFor(() => { expect(latestAuth?.profile?.username).toBe("student-b"); });
    await act(async () => {
      if (resolveA === null) { throw new Error("Expected pending profile read"); }
      resolveA(Response.json(profileA));
      await pendingA;
    });
    expect(latestAuth?.profile?.username).toBe("student-b");

    setOcrDraft({ kind: "timetable", parsed: { subjects: [], slots: [] }, base64: "raw-image" });
    await act(async () => {
      if (latestAuth === null) { throw new Error("Expected auth state"); }
      await latestAuth.signOut();
    });
    expect(getOcrDraft("timetable")).toBeNull();
    expect(latestAuth?.session).toBeNull();

    setOcrDraft({ kind: "timetable", parsed: { subjects: [], slots: [] }, base64: "raw-image" });
    act(() => {
      if (authListener === null) { throw new Error("Expected auth listener"); }
      authListener("SIGNED_OUT", null);
    });
    expect(getOcrDraft("timetable")).toBeNull();
  });
});
