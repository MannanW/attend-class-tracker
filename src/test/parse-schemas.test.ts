import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  normalizeParsedCalendar,
  normalizeParsedTimetable,
  ParsedCalendarResultSchema,
  ParsedTimetableResultSchema,
} from "@/lib/domain";

describe("parse-timetable schema validation", () => {
  it("accepts valid slots with merged multi-period cells", () => {
    const input: z.input<typeof ParsedTimetableResultSchema> = {
      slots: [
        {
          day: 2,
          start_time: "09:00",
          end_time: "10:30",
          subject_code: "CS101",
          subject_name: "Programming",
          location: "Room 101",
          teachers: ["Dr. Smith"],
        },
        {
          day: 2,
          start_time: "10:30",
          end_time: "12:00",
          subject_code: "CS101",
          subject_name: "Programming",
          location: "Room 101",
          teachers: ["Dr. Smith"],
        },
      ],
      subjects: [
        { code: "CS101", name: "Programming", type: "theory", teachers: ["Dr. Smith"] },
      ],
    };
    const result = normalizeParsedTimetable(input);
    expect(result.slots.length).toBe(2);
    expect(result.subjects[0]?.code).toBe("CS101");
  });

  it("rejects end_time not after start_time", () => {
    const input: z.input<typeof ParsedTimetableResultSchema> = {
      slots: [
        {
          day: 1,
          start_time: "10:00",
          end_time: "09:00",
          subject_code: "CS101",
          subject_name: "Programming",
          location: "Room 101",
          teachers: ["Dr. Smith"],
        },
      ],
      subjects: [],
    };
    expect(() => normalizeParsedTimetable(input)).toThrow();
  });

  it("rejects day outside 1-5", () => {
    const input: z.input<typeof ParsedTimetableResultSchema> = {
      slots: [
        {
          day: 6,
          start_time: "09:00",
          end_time: "10:00",
          subject_code: "CS101",
          subject_name: "Programming",
          location: "Room 101",
          teachers: ["Dr. Smith"],
        },
      ],
      subjects: [],
    };
    expect(() => normalizeParsedTimetable(input)).toThrow();
  });

  it("requires subject_code and subject_name", () => {
    const input: z.input<typeof ParsedTimetableResultSchema> = {
      slots: [
        {
          day: 1,
          start_time: "09:00",
          end_time: "10:00",
          subject_code: "",
          subject_name: "Programming",
          location: "Room 101",
          teachers: ["Dr. Smith"],
        },
      ],
      subjects: [],
    };
    expect(() => normalizeParsedTimetable(input)).toThrow();
  });
});

describe("parse-calendar-pdf schema validation", () => {
  it("accepts valid events including end_tbd exam", () => {
    const input: z.input<typeof ParsedCalendarResultSchema> = {
      events: [
        {
          type: "exam",
          title: "Midterm",
          start_date: "2026-10-01",
          end_date: null,
          end_tbd: true,
          suppress_classes: true,
          scope: "full_period",
          scope_target: null,
        },
        {
          type: "holiday",
          title: "Diwali",
          start_date: "2026-11-01",
          end_date: "2026-11-01",
          end_tbd: false,
          suppress_classes: true,
          scope: "single_day",
          scope_target: null,
        },
      ],
    };
    const result = normalizeParsedCalendar(input);
    expect(result.events.length).toBe(2);
    expect(result.events[0]?.end_tbd).toBe(true);
    expect(result.events[0]?.end_date).toBeNull();
  });

  it("rejects invalid event type", () => {
    const result = ParsedCalendarResultSchema.safeParse({
      events: [
        {
          type: "lecture",
          title: "X",
          start_date: "2026-10-01",
          end_date: null,
          end_tbd: false,
          suppress_classes: false,
          scope: "single_day",
          scope_target: null,
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("round-trips through the calendar result schema", () => {
    const input = { events: [] };
    const parsed = ParsedCalendarResultSchema.parse(input);
    expect(parsed.events).toEqual([]);
  });
});


describe("parse-timetable merged multi-period & recurrence", () => {
  it("defaults merged_periods to 1 and recurrence to every_week", () => {
    const input: z.input<typeof ParsedTimetableResultSchema> = {
      slots: [
        {
          day: 3,
          start_time: "10:00",
          end_time: "11:00",
          subject_code: "CS101",
          subject_name: "Programming",
          location: "Room 1",
          teachers: ["Dr. Smith"],
        },
      ],
      subjects: [{ code: "CS101", name: "Programming", type: "theory", teachers: ["Dr. Smith"] }],
    };
    const result = normalizeParsedTimetable(input);
    expect(result.slots[0]?.merged_periods).toBe(1);
    expect(result.slots[0]?.recurrence).toBe("every_week");
    expect(result.slots[0]?.anchor_week_start).toBeNull();
  });

  it("preserves merged_periods >= 2 for a multi-period lab cell", () => {
    const input: z.input<typeof ParsedTimetableResultSchema> = {
      slots: [
        {
          day: 2,
          start_time: "14:00",
          end_time: "17:00",
          subject_code: "PH101",
          subject_name: "Physics Lab",
          location: "Lab 4",
          teachers: ["Dr. Lee"],
          recurrence: "alternate",
          anchor_week_start: "2026-01-05",
          merged_periods: 3,
        },
      ],
      subjects: [{ code: "PH101", name: "Physics Lab", type: "lab", teachers: ["Dr. Lee"] }],
    };
    const result = normalizeParsedTimetable(input);
    expect(result.slots.map((slot) => slot.merged_periods)).toEqual([3]);
    expect(result.slots.map((slot) => slot.recurrence)).toEqual(["alternate"]);
    expect(result.slots.map((slot) => slot.anchor_week_start)).toEqual(["2026-01-05"]);
  });
});

describe("parse-calendar-pdf scope_target validation", () => {
  it("preserves suppress_classes=false for an open-ended exam", () => {
    const result = normalizeParsedCalendar({ events: [{
      type: "exam",
      title: "Open exam",
      start_date: "2026-09-01",
      end_date: null,
      end_tbd: true,
      suppress_classes: false,
      scope: "full_period",
      scope_target: null,
    }] });
    expect(result.events[0]?.suppress_classes).toBe(false);
  });

  it("syncs single_day scope_target.date to start_date", () => {
    const input: z.input<typeof ParsedCalendarResultSchema> = {
      events: [
        {
          type: "holiday",
          title: "Diwali",
          start_date: "2026-11-01",
          end_date: "2026-11-01",
          end_tbd: false,
          suppress_classes: true,
          scope: "single_day",
          scope_target: null,
        },
      ],
    };
    const result = normalizeParsedCalendar(input);
    expect(result.events[0]?.scope_target).toEqual({ date: "2026-11-01" });
  });

  it("requires single_slot scope_target to have subjects or a time range", () => {
    const input: z.input<typeof ParsedCalendarResultSchema> = {
      events: [
        {
          type: "exam",
          title: "Midterm",
          start_date: "2026-10-01",
          end_date: null,
          end_tbd: true,
          suppress_classes: true,
          scope: "single_slot",
          scope_target: { date: "2026-10-01" },
        },
      ],
    };
    expect(() => normalizeParsedCalendar(input)).toThrow();
  });

  it("accepts single_slot with subject_codes", () => {
    const input: z.input<typeof ParsedCalendarResultSchema> = {
      events: [
        {
          type: "exam",
          title: "Midterm",
          start_date: "2026-10-01",
          end_date: null,
          end_tbd: true,
          suppress_classes: true,
          scope: "single_slot",
          scope_target: { date: "2026-10-01", subject_codes: ["CS101"] },
        },
      ],
    };
    const result = normalizeParsedCalendar(input);
    expect(result.events[0]?.scope_target).toEqual({ date: "2026-10-01", subject_codes: ["CS101"] });
  });

  it("accepts single_slot with a valid time range", () => {
    const input: z.input<typeof ParsedCalendarResultSchema> = {
      events: [
        {
          type: "exam",
          title: "Midterm",
          start_date: "2026-10-01",
          end_date: null,
          end_tbd: true,
          suppress_classes: true,
          scope: "single_slot",
          scope_target: { date: "2026-10-01", start_time: "09:00", end_time: "11:00" },
        },
      ],
    };
    const result = normalizeParsedCalendar(input);
    expect(result.events[0]?.end_tbd).toBe(false);
    expect(result.events[0]?.end_date).toBeNull();
    expect(result.events[0]?.suppress_classes).toBe(true);
  });

  it("keeps full_period scope_target null", () => {
    const input: z.input<typeof ParsedCalendarResultSchema> = {
      events: [
        {
          type: "break",
          title: "Winter break",
          start_date: "2026-12-20",
          end_date: "2027-01-05",
          end_tbd: false,
          suppress_classes: true,
          scope: "full_period",
          scope_target: null,
        },
      ],
    };
    const result = normalizeParsedCalendar(input);
    expect(result.events[0]?.scope_target).toBeNull();
  });
});


describe("timetable result schema round-trip", () => {
  it("parses an empty valid result", () => {
    const input = { slots: [], subjects: [] };
    const parsed = ParsedTimetableResultSchema.parse(input);
    expect(parsed.slots).toEqual([]);
    expect(parsed.subjects).toEqual([]);
  });
});
