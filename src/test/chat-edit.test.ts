import { describe, expect, it, vi } from "vitest";

import type {
  ChatEditDependencies,
  ChatProposal,
  ChatStudentContext,
  PendingChange,
} from "../../supabase/functions/_shared/chat-edit";
import {
  handleChatEditRequest,
  normalizeChatProposal,
} from "../../supabase/functions/_shared/chat-edit";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const SUBJECT_ID = "22222222-2222-4222-8222-222222222222";
const RULE_ID = "33333333-3333-4333-8333-333333333333";
const INSTANCE_ID = "44444444-4444-4444-8444-444444444444";
const PENDING_ID = "55555555-5555-4555-8555-555555555555";

const context: ChatStudentContext = {
  current_date: "2026-12-11",
  subjects: [{
    id: SUBJECT_ID,
    code: "CS101",
    name: "Computer Science",
    type: "theory",
    is_mandatory: true,
    counts_as: 1,
    color: "sky",
    teachers: ["Dr. Sharma"],
    baseline_held: 0,
    baseline_attended: 0,
  }],
  timetable_rules: [{
    id: RULE_ID,
    subject_id: SUBJECT_ID,
    day_of_week: 5,
    start_time: "09:00:00",
    end_time: "10:00:00",
    location: "Room 1",
    teachers: ["Dr. Sharma"],
    recurrence: "every_week",
    anchor_week_start: "2026-12-07",
    valid_from: "2026-12-07",
    valid_to: null,
  }],
  class_instances: [{
    id: INSTANCE_ID,
    rule_id: RULE_ID,
    subject_id: SUBJECT_ID,
    date: "2026-12-11",
    start_time: "09:00:00",
    end_time: "10:00:00",
    status: "pending",
  }],
  calendar_events: [],
  exceptions: [],
};

function pending(proposal: ChatProposal): PendingChange {
  return { id: PENDING_ID, user_id: USER_ID, proposal, created_at: "2026-12-11T10:00:00.000Z" };
}

function validProposal(): ChatProposal {
  return {
    summary: "Mark CS101 present.",
    actions: [{ type: "mark_attendance", instance_id: INSTANCE_ID, status: "present" }],
    warnings: [],
  };
}

function request(authorization = "Bearer valid"): Request {
  return new Request("https://example.supabase.co/functions/v1/chat-edit", {
    method: "POST",
    headers: { Authorization: authorization, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Mark CS101 present today", context }),
  });
}

function dependencies(overrides: Partial<ChatEditDependencies> = {}): ChatEditDependencies {
  return {
    authenticate: (authorization) => Promise.resolve(authorization === "Bearer valid" ? { id: USER_ID } : null),
    consumeRateLimit: () => Promise.resolve(true),
    generateProposal: () => Promise.resolve(validProposal()),
    savePendingChange: (_userId, proposal) => Promise.resolve(pending(proposal)),
    ...overrides,
  };
}

describe("chat proposal normalization", () => {
  it("matches a class and normalizes exception and calendar times and dates", () => {
    const result = normalizeChatProposal({
      summary: "Apply schedule edits",
      warnings: [],
      actions: [
        {
          type: "mark_attendance",
          target_id: null,
          input: { subject_code: "CS101", date: "2026-12-11", start_time: "09:00:00", status: "present" },
        },
        {
          type: "create_exception",
          target_id: null,
          input: {
            date: "2026-12-11",
            rule_id: RULE_ID,
            action: "move",
            payload: { date: "2026-12-12", start_time: "11:00:00", end_time: "12:00:00" },
            note: null,
          },
        },
        {
          type: "create_calendar_event",
          target_id: null,
          input: {
            type: "exam",
            title: "Math exam",
            start_date: "2026-12-11",
            scope: "single_slot",
            scope_target: { subject_codes: ["cs101"], start_time: "09:00:00", end_time: "10:00:00" },
          },
        },
      ],
    }, context);
    expect(result.actions).toHaveLength(3);
    expect(result.actions[0]).toEqual({ type: "mark_attendance", instance_id: INSTANCE_ID, status: "present" });
    expect(result.actions[1]).toMatchObject({
      input: { source: "chat", payload: { date: "2026-12-12", start_time: "11:00", end_time: "12:00" } },
    });
    expect(result.actions[2]).toMatchObject({
      input: { scope_target: { date: "2026-12-11", subject_codes: ["CS101"], start_time: "09:00", end_time: "10:00" } },
    });
    expect(result.warnings).toEqual([]);
  });

  it("normalizes full-period and single-day calendar scopes", () => {
    const result = normalizeChatProposal({
      summary: "Calendar changes",
      actions: [
        {
          type: "create_calendar_event",
          input: { type: "exam", title: "Exams", start_date: "2026-12-01", end_tbd: true, scope: "full_period" },
        },
        {
          type: "create_calendar_event",
          input: { type: "holiday", title: "Holiday", start_date: "2026-12-25", scope: "single_day" },
        },
      ],
    }, context);
    expect(result.actions[0]).toMatchObject({ input: { end_date: null, end_tbd: true, scope_target: null } });
    expect(result.actions[1]).toMatchObject({ input: { end_date: null, end_tbd: false, scope_target: { date: "2026-12-25" } } });
  });

  it("drops invalid or ambiguous actions with explicit warnings", () => {
    const firstInstance = context.class_instances[0];
    if (firstInstance === undefined) { throw new Error("Expected test instance"); }
    const twoInstances: ChatStudentContext = {
      ...context,
      class_instances: [...context.class_instances, {
        ...firstInstance,
        id: "66666666-6666-4666-8666-666666666666",
        start_time: "11:00:00",
        end_time: "12:00:00",
      }],
    };
    const result = normalizeChatProposal({
      summary: "Ambiguous edits",
      actions: [
        { type: "mark_attendance", input: { date: "2026-12-11", status: "present" } },
        { type: "update_subject", target_id: SUBJECT_ID, input: { baseline_held: 2, baseline_attended: 3 } },
        {
          type: "create_calendar_event",
          input: { type: "event", title: "Invalid", start_date: "2026-02-30", scope: "single_day" },
        },
      ],
    }, twoInstances);
    expect(result.actions).toEqual([]);
    expect(result.warnings.join(" ")).toContain("More than one class");
    expect(result.warnings.join(" ")).toContain("baseline_attended");
    expect(result.warnings.join(" ")).toContain("real YYYY-MM-DD date");
  });

  it("rejects invalid enums and selectors instead of applying defaults", () => {
    const result = normalizeChatProposal({
      summary: "Invalid edits",
      actions: [
        { type: "create_exception", input: { date: "2026-12-11", rule_id: RULE_ID, action: "remove" } },
        { type: "mark_attendance", input: { subject_code: "CS101", date: "yesterday", status: "present" } },
        { type: "mark_attendance", input: { status: "present" } },
        { type: "update_subject", target_id: SUBJECT_ID, input: { baseline_held: 1.5 } },
        { type: "create_calendar_event", input: { type: 7, title: "Invalid", start_date: "2026-12-11" } },
      ],
    }, context);
    expect(result.actions).toEqual([]);
    expect(result.warnings.join(" ")).toContain("Unsupported value");
    expect(result.warnings.join(" ")).toContain("date must be a real YYYY-MM-DD date");
    expect(result.warnings.join(" ")).toContain("Provide a subject_code, date, or start_time");
    expect(result.warnings.join(" ")).toContain("Expected an integer value");
  });

  it("allows opposite alternate-week rules but rejects actual recurrence conflicts", () => {
    const existingRule = context.timetable_rules[0];
    if (existingRule === undefined) { throw new Error("Expected test rule"); }
    const alternateContext: ChatStudentContext = {
      ...context,
      timetable_rules: [{ ...existingRule, recurrence: "alternate", anchor_week_start: "2026-12-07" }],
    };
    const input = {
      subject_id: SUBJECT_ID,
      day_of_week: 5,
      start_time: "09:30",
      end_time: "10:30",
      recurrence: "alternate",
      anchor_week_start: "2026-12-16",
      valid_from: "2026-12-07",
    };
    const allowed = normalizeChatProposal({
      summary: "Add alternate class",
      actions: [{ type: "create_timetable_rule", input }],
    }, alternateContext);
    expect(allowed.actions).toHaveLength(1);
    expect(allowed.actions[0]).toMatchObject({ input: { anchor_week_start: "2026-12-14" } });
    const conflicting = normalizeChatProposal({
      summary: "Add conflicting class",
      actions: [{ type: "create_timetable_rule", input: { ...input, anchor_week_start: "2026-12-07" } }],
    }, alternateContext);
    expect(conflicting.actions).toEqual([]);
    expect(conflicting.warnings.join(" ")).toContain("overlaps");
    const clearedLocation = normalizeChatProposal({
      summary: "Clear room",
      actions: [{ type: "update_timetable_rule", target_id: RULE_ID, input: { location: "" } }],
    }, context);
    expect(clearedLocation.actions[0]).toMatchObject({ input: { location: "" } });
  });

  it("rejects conflicts between actions in the same proposal", () => {
    const result = normalizeChatProposal({
      summary: "Conflicting edits",
      actions: [
        { type: "mark_attendance", target_id: INSTANCE_ID, input: { status: "present" } },
        { type: "mark_attendance", target_id: INSTANCE_ID, input: { status: "absent" } },
        {
          type: "create_timetable_rule",
          input: { subject_id: SUBJECT_ID, day_of_week: 1, start_time: "11:00", end_time: "12:00" },
        },
        {
          type: "create_timetable_rule",
          input: { subject_id: SUBJECT_ID, day_of_week: 1, start_time: "11:30", end_time: "12:30" },
        },
      ],
    }, context);
    expect(result.actions).toHaveLength(2);
    expect(result.warnings.join(" ")).toContain("same class");
    expect(result.warnings.join(" ")).toContain("another proposed rule");
  });
});

describe("chat-edit request handling", () => {
  it("returns 401 before rate limiting or generating a proposal", async () => {
    const consumeRateLimit = vi.fn<() => Promise<boolean>>();
    const generateProposal = vi.fn<() => Promise<ChatProposal>>();
    const response = await handleChatEditRequest(request(""), dependencies({ consumeRateLimit, generateProposal }));
    expect(response.status).toBe(401);
    expect(consumeRateLimit).not.toHaveBeenCalled();
    expect(generateProposal).not.toHaveBeenCalled();
  });

  it("returns a retryable 429 without calling AI when the user is rate limited", async () => {
    const generateProposal = vi.fn<() => Promise<ChatProposal>>();
    const response = await handleChatEditRequest(request(), dependencies({
      consumeRateLimit: () => Promise.resolve(false),
      generateProposal,
    }));
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({ retryable: true });
    expect(generateProposal).not.toHaveBeenCalled();
  });

  it("persists and returns a validated pending proposal", async () => {
    const savePendingChange = vi.fn<(userId: string, proposal: ChatProposal) => Promise<PendingChange>>()
      .mockImplementation((_userId, proposal) => Promise.resolve(pending(proposal)));
    const response = await handleChatEditRequest(request(), dependencies({ savePendingChange }));
    expect(response.status).toBe(200);
    expect(savePendingChange).toHaveBeenCalledWith(USER_ID, validProposal());
    await expect(response.json()).resolves.toMatchObject({ id: PENDING_ID, proposal: validProposal() });
  });

  it("returns 422 and does not persist an empty or ambiguous proposal", async () => {
    const savePendingChange = vi.fn<(userId: string, proposal: ChatProposal) => Promise<PendingChange>>();
    const response = await handleChatEditRequest(request(), dependencies({
      generateProposal: () => Promise.resolve({ summary: "No edits", actions: [], warnings: ["Which class?"] }),
      savePendingChange,
    }));
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ warnings: ["Which class?"], retryable: false });
    expect(savePendingChange).not.toHaveBeenCalled();
  });
});
