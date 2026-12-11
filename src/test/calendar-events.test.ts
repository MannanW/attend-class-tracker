import { isInstanceSuppressedByCalendar, isDateSuppressed, getOpenEndedExamsDueForReview } from "@/lib/timetable";

import type { CalendarEvent, CalendarEventScopeTarget } from "@/lib/domain";

const SUBJECT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SUBJECT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeEvent(overrides: {
  readonly type?: "holiday" | "break" | "exam" | "event";
  readonly scope?: "full_period" | "single_day" | "single_slot";
  readonly start_date?: string;
  readonly end_date?: string | null;
  readonly end_tbd?: boolean;
  readonly suppress_classes?: boolean;
  readonly scope_target?: CalendarEventScopeTarget | null;
}): CalendarEvent {
  return {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    user_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    title: "Exam",
    type: "exam",
    scope: "full_period",
    start_date: "2026-09-01",
    end_date: null,
    end_tbd: false,
    suppress_classes: true,
    scope_target: null,
    ...overrides,
  };
}

function makeInstance(overrides: {
  readonly date?: string;
  readonly start_time?: string;
  readonly end_time?: string;
  readonly subject_id?: string;
}) {
  return {
    date: "2026-09-02",
    start_time: "09:00:00",
    end_time: "10:00:00",
    subject_id: SUBJECT_A,
    ...overrides,
  };
}

describe("Calendar event suppression", () => {
  it("single_day suppresses every instance on that date", () => {
    const events = [makeEvent({ scope: "single_day", start_date: "2026-09-02", suppress_classes: true })];
    const instance = makeInstance({ date: "2026-09-02", subject_id: SUBJECT_A });
    expect(isInstanceSuppressedByCalendar(events, instance)).toBe(true);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-03", subject_id: SUBJECT_A }))).toBe(false);
    expect(isDateSuppressed(events, "2026-09-02")).toBe(true);
    expect(isDateSuppressed(events, "2026-09-03")).toBe(false);
  });

  it("full_period suppresses dates within the range", () => {
    const events = [makeEvent({ scope: "full_period", start_date: "2026-09-05", end_date: "2026-09-07", suppress_classes: true })];
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-06", subject_id: SUBJECT_A }))).toBe(true);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-04", subject_id: SUBJECT_A }))).toBe(false);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-08", subject_id: SUBJECT_A }))).toBe(false);
  });

  it("full_period with no end date suppresses indefinitely", () => {
    const events = [makeEvent({ scope: "full_period", start_date: "2026-09-01", end_date: null, suppress_classes: true })];
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2027-01-15", subject_id: SUBJECT_A }))).toBe(true);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-08-31", subject_id: SUBJECT_A }))).toBe(false);
  });

  it("single_slot suppresses matching subject codes on start_date", () => {
    const events = [makeEvent({
      scope: "single_slot",
      start_date: "2026-09-03",
      suppress_classes: true,
      scope_target: { subject_codes: ["CS101"] },
    })];
    const subjects = [
      { id: SUBJECT_A, code: "CS101" },
      { id: SUBJECT_B, code: "CS102" },
    ];
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-03", subject_id: SUBJECT_A }), subjects)).toBe(true);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-03", subject_id: SUBJECT_B }), subjects)).toBe(false);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-04", subject_id: SUBJECT_A }), subjects)).toBe(false);
  });

  it("single_slot suppresses overlapping time ranges on start_date", () => {
    const events = [makeEvent({
      scope: "single_slot",
      start_date: "2026-09-03",
      suppress_classes: true,
      scope_target: { start_time: "09:30:00", end_time: "11:00:00" },
    })];
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-03", start_time: "10:00:00", end_time: "11:00:00", subject_id: SUBJECT_A }))).toBe(true);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-03", start_time: "09:00:00", end_time: "09:30:00", subject_id: SUBJECT_A }))).toBe(false);
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-04", start_time: "10:00:00", end_time: "11:00:00", subject_id: SUBJECT_A }))).toBe(false);
  });

  it("does not suppress when suppress_classes is false", () => {
    const events = [makeEvent({ scope: "single_day", start_date: "2026-09-02", suppress_classes: false })];
    expect(isInstanceSuppressedByCalendar(events, makeInstance({ date: "2026-09-02", subject_id: SUBJECT_A }))).toBe(false);
  });
});

describe("Open-ended exam 21-day prompt", () => {
  const now = "2026-10-10";

  it("prompts when an open-ended exam ran for more than 21 days", () => {
    const events = [makeEvent({ scope: "full_period", start_date: "2026-09-15", end_date: null, suppress_classes: true })];
    expect(getOpenEndedExamsDueForReview(events, now).length).toBe(1);
  });

  it("does not prompt at exactly 21 days", () => {
    const events = [makeEvent({ scope: "full_period", start_date: "2026-09-19", end_date: null, suppress_classes: true })];
    expect(getOpenEndedExamsDueForReview(events, now).length).toBe(0);
  });

  it("prompts when end_tbd is true even with an end date set", () => {
    const events = [makeEvent({ scope: "full_period", start_date: "2026-09-01", end_date: "2026-10-01", end_tbd: true, suppress_classes: true })];
    expect(getOpenEndedExamsDueForReview(events, now).length).toBe(1);
  });

  it("does not prompt for a closed exam with a fixed end date", () => {
    const events = [makeEvent({ scope: "full_period", start_date: "2026-09-01", end_date: "2026-09-30", end_tbd: false, suppress_classes: true })];
    expect(getOpenEndedExamsDueForReview(events, now).length).toBe(0);
  });

  it("ignores non-exam events but includes open exams without class suppression", () => {
    const events = [
      makeEvent({ type: "holiday", scope: "full_period", start_date: "2026-09-01", end_date: null, suppress_classes: true }),
      makeEvent({ type: "exam", scope: "single_day", start_date: "2026-09-01", suppress_classes: true }),
      makeEvent({ type: "exam", scope: "full_period", start_date: "2026-09-01", end_date: null, suppress_classes: false }),
    ];
    expect(getOpenEndedExamsDueForReview(events, now).length).toBe(1);
  });

  it("single_slot and single_day exams are ignored by the prompt", () => {
    const events = [
      makeEvent({ scope: "single_day", start_date: "2026-09-01", end_date: null, suppress_classes: true }),
      makeEvent({ scope: "single_slot", start_date: "2026-09-01", end_date: null, suppress_classes: true }),
    ];
    expect(getOpenEndedExamsDueForReview(events, now).length).toBe(0);
  });
});
