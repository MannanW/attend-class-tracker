import { describe, expect, it } from "vitest";

import type { ExceptionAction, ExceptionPayload, NewClassInstance } from "@/lib/domain";
import { ExceptionSchema, TimetableRuleSchema } from "@/lib/domain";
import { applyExceptionsToPlanned } from "@/lib/timetable";

const USER_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const RULE_ID = "bbbbbbbb-2222-4222-8222-222222222222";
const SUBJECT_ID = "cccccccc-3333-4333-8333-333333333333";

const rule = TimetableRuleSchema.parse({
  id: RULE_ID,
  user_id: USER_ID,
  subject_id: SUBJECT_ID,
  day_of_week: 2,
  start_time: "09:00:00",
  end_time: "10:00:00",
  location: "Room 101",
  teachers: ["Dr. Rao"],
  recurrence: "every_week",
  anchor_week_start: "2026-08-31",
  valid_from: "2026-08-31",
  valid_to: null,
});

const planned: NewClassInstance = {
  user_id: USER_ID,
  rule_id: RULE_ID,
  subject_id: SUBJECT_ID,
  date: "2026-09-01",
  start_time: "09:00:00",
  end_time: "10:00:00",
  location: "Room 101",
  teachers: ["Dr. Rao"],
  status: "pending",
  source: "rule",
};

function exception(action: ExceptionAction, payload: ExceptionPayload, date = "2026-09-01") {
  return ExceptionSchema.parse({
    id: "dddddddd-4444-4444-8444-444444444444",
    user_id: USER_ID,
    date,
    rule_id: RULE_ID,
    action,
    payload,
    note: null,
    source: "manual",
  });
}

describe("schedule exception actions", () => {
  it("cancels the matching class", () => {
    expect(applyExceptionsToPlanned([planned], [exception("cancel", {})], [rule])).toEqual([]);
  });

  it("moves the matching class and its time", () => {
    expect(applyExceptionsToPlanned([planned], [exception("move", {
      date: "2026-09-03",
      start_time: "11:00",
      end_time: "12:00",
    })], [rule])).toMatchObject([{ date: "2026-09-03", start_time: "11:00:00", end_time: "12:00:00", source: "moved" }]);
  });

  it("adds an extra class from its rule and overrides", () => {
    expect(applyExceptionsToPlanned([], [exception("extra", {
      start_time: "13:00",
      end_time: "14:00",
      location: "Lab 2",
      teachers: ["Dr. Menon"],
    }, "2026-09-02")], [rule])).toMatchObject([{
      date: "2026-09-02",
      subject_id: SUBJECT_ID,
      location: "Lab 2",
      teachers: ["Dr. Menon"],
      source: "extra",
    }]);
  });

  it("changes only the room", () => {
    expect(applyExceptionsToPlanned([planned], [exception("room_change", { location: "Room 404" })], [rule]))
      .toMatchObject([{ location: "Room 404", teachers: ["Dr. Rao"] }]);
  });

  it("changes only the teachers", () => {
    expect(applyExceptionsToPlanned([planned], [exception("teacher_change", { teachers: ["Dr. Menon"] })], [rule]))
      .toMatchObject([{ location: "Room 101", teachers: ["Dr. Menon"] }]);
  });

  it("composes moves with room, teacher, and cancellation exceptions regardless of order", () => {
    const move = exception("move", { date: "2026-09-03", start_time: "11:00", end_time: "12:00" });
    const resolved = applyExceptionsToPlanned([planned], [
      move,
      exception("room_change", { location: "Room 404" }),
      exception("teacher_change", { teachers: ["Dr. Menon"] }),
    ], [rule]);
    expect(resolved).toMatchObject([{
      date: "2026-09-03",
      location: "Room 404",
      teachers: ["Dr. Menon"],
      source: "moved",
    }]);
    expect(applyExceptionsToPlanned([planned], [move, exception("cancel", {})], [rule])).toEqual([]);
  });
});
