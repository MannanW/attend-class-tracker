import { describe, expect, it } from "vitest";

import type { TimetableRule } from "@/lib/domain";
import {
  daysBetween,
  getKolkataNowParts,
  getMondayOfWeek,
  isClassNow,
} from "@/lib/kolkata-date";
import {
  doRulesOverlap,
  planWindowInstances,
  validateRuleScheduleInput,
} from "@/lib/timetable";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const SUBJECT_ID = "22222222-2222-4222-8222-222222222222";

function makeRule(overrides: Partial<TimetableRule>): TimetableRule {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    user_id: USER_ID,
    subject_id: SUBJECT_ID,
    day_of_week: 1,
    start_time: "09:00:00",
    end_time: "10:00:00",
    location: "LT-1",
    teachers: ["Dr. Rao"],
    recurrence: "every_week",
    anchor_week_start: "2026-08-31",
    valid_from: "2026-08-31",
    valid_to: null,
    ...overrides,
  };
}

describe("Asia/Kolkata dates and Now detection", () => {
  it("resolves 00:30 Asia/Kolkata to the local Kolkata calendar date instead of previous UTC date", () => {
    const instant = new Date("2026-09-01T00:30:00+05:30");
    expect(instant.toISOString()).toBe("2026-08-31T19:00:00.000Z");

    const kolkata = getKolkataNowParts(instant);
    expect(kolkata.date).toBe("2026-09-01");
    expect(kolkata.time).toBe("00:30:00");
    expect(getMondayOfWeek(kolkata.date)).toBe("2026-08-31");
  });

  it("computes days remaining before sem_start and detects Now class", () => {
    expect(daysBetween("2026-08-29", "2026-09-01")).toBe(3);

    const active = isClassNow(
      {
        date: "2026-09-01",
        start_time: "09:00:00",
        end_time: "10:00:00",
        status: "pending",
      },
      { date: "2026-09-01", time: "09:15:00" },
    );
    expect(active).toBe(true);

    const cancelled = isClassNow(
      {
        date: "2026-09-01",
        start_time: "09:00:00",
        end_time: "10:00:00",
        status: "cancelled",
      },
      { date: "2026-09-01", time: "09:15:00" },
    );
    expect(cancelled).toBe(false);
  });
});

describe("Timetable window generation and overlap rules", () => {
  it("generates alternate-week instances only on even whole-week differences from anchor Monday", () => {
    const alternateRule = makeRule({
      day_of_week: 3,
      recurrence: "alternate",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });

    // Week of 2026-08-31 (week diff 0) -> Wednesday 2026-09-02 included
    // Week of 2026-09-07 (week diff 1) -> Wednesday 2026-09-09 skipped
    const week1Instances = planWindowInstances({
      userId: USER_ID,
      rules: [alternateRule],
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
    });
    expect(week1Instances.map((item) => item.date)).toEqual(["2026-09-02"]);

    // From 2026-09-08: current week 2026-09-07 (diff 1, skipped) + next week 2026-09-14 (diff 2, included)
    const week2Instances = planWindowInstances({
      userId: USER_ID,
      rules: [alternateRule],
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-08",
    });
    expect(week2Instances.map((item) => item.date)).toEqual(["2026-09-16"]);
  });

  it("enforces valid_from, valid_to, sem_start, and sem_end boundaries", () => {
    const rule = makeRule({
      day_of_week: 2,
      valid_from: "2026-09-05",
      valid_to: "2026-09-10",
    });

    // Window for 2026-09-01 is 2026-08-31 .. 2026-09-13.
    // Tuesday 2026-09-01 is before valid_from (2026-09-05); Tuesday 2026-09-08 is inside [2026-09-05, 2026-09-10].
    const planned = planWindowInstances({
      userId: USER_ID,
      rules: [rule],
      semStart: "2026-09-02",
      semEnd: "2026-09-09",
      todayKolkata: "2026-09-01",
    });
    expect(planned.map((item) => item.date)).toEqual(["2026-09-08"]);

    // Clamped by semEnd earlier than Tuesday 2026-09-08
    const clampedOut = planWindowInstances({
      userId: USER_ID,
      rules: [rule],
      semStart: "2026-09-02",
      semEnd: "2026-09-07",
      todayKolkata: "2026-09-01",
    });
    expect(clampedOut).toEqual([]);
  });

  it("rejects unsafe overlaps and invalid time ranges, while allowing non-overlapping schedules", () => {
    expect(
      validateRuleScheduleInput({
        day_of_week: 1,
        start_time: "10:00",
        end_time: "10:00",
        recurrence: "every_week",
        anchor_week_start: "2026-08-31",
        valid_from: "2026-08-31",
        valid_to: null,
      }),
    ).toBe("End time must be after start time.");

    const morningA = makeRule({
      day_of_week: 1,
      start_time: "09:00:00",
      end_time: "10:30:00",
      recurrence: "every_week",
      valid_from: "2026-09-01",
      valid_to: "2026-10-01",
    });

    const overlappingMorning = makeRule({
      id: "44444444-4444-4444-8444-444444444444",
      day_of_week: 1,
      start_time: "10:00:00",
      end_time: "11:00:00",
      recurrence: "every_week",
      valid_from: "2026-09-15",
      valid_to: null,
    });
    expect(doRulesOverlap(morningA, overlappingMorning)).toBe(true);

    const adjacentMorning = makeRule({
      id: "55555555-5555-4555-8555-555555555555",
      day_of_week: 1,
      start_time: "10:30:00",
      end_time: "11:30:00",
    });
    expect(doRulesOverlap(morningA, adjacentMorning)).toBe(false);

    const altWeekEven = makeRule({
      day_of_week: 4,
      start_time: "14:00:00",
      end_time: "16:00:00",
      recurrence: "alternate",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    const altWeekOdd = makeRule({
      id: "66666666-6666-4666-8666-666666666666",
      day_of_week: 4,
      start_time: "14:00:00",
      end_time: "16:00:00",
      recurrence: "alternate",
      anchor_week_start: "2026-09-07",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    expect(doRulesOverlap(altWeekEven, altWeekOdd)).toBe(false);
  });
});
