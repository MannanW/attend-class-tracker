import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSupabaseAttendBackend } from "@/lib/attend-repository";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const EXCEPTION_ID = "33333333-3333-4333-8333-333333333333";
const RULE_ID = "44444444-4444-4444-8444-444444444444";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("repository audit pre-read failures", () => {
  it("aborts calendar and exception mutations before writing when old data cannot be read", async () => {
    const methods: Array<string> = [];
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockImplementation((_input, init) => {
        methods.push(init?.method ?? "GET");
        return Promise.resolve(Response.json({ message: "read failed" }, { status: 500 }));
      });
    vi.stubGlobal("fetch", fetchMock);
    const client = createClient("https://attend.test", "anon-test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const backend = createSupabaseAttendBackend(client);
    const eventInput = {
      type: "exam",
      title: "Mid semester",
      start_date: "2026-12-01",
      end_date: null,
      end_tbd: true,
      suppress_classes: true,
      scope: "full_period",
      scope_target: null,
    } as const;
    const exceptionInput = {
      date: "2026-12-01",
      rule_id: RULE_ID,
      action: "room_change",
      payload: { location: "Room 2" },
      note: null,
      source: "manual",
    } as const;
    const mutations: ReadonlyArray<() => Promise<unknown>> = [
      () => backend.updateCalendarEvent(USER_ID, EVENT_ID, eventInput),
      () => backend.deleteCalendarEvent(USER_ID, EVENT_ID),
      () => backend.updateException(USER_ID, EXCEPTION_ID, exceptionInput),
      () => backend.deleteException(USER_ID, EXCEPTION_ID),
    ];

    for (const mutate of mutations) {
      await expect(mutate()).rejects.toThrow("Failed to load");
    }
    expect(methods).toEqual(["GET", "GET", "GET", "GET"]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
