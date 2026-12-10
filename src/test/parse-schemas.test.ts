import { describe, expect, it } from "vitest";
import {
  normalizeParsedCalendar,
  normalizeParsedTimetable,
  ParsedCalendarResultSchema,
  ParsedTimetableResultSchema,
} from "@/lib/domain";

describe("parse-timetable schema validation", () => {
  it("accepts valid slots with merged multi-period cells", () => {
    const input = {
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
    expect(result.subjects[0].code).toBe("CS101");
  });

  it("rejects end_time not after start_time", () => {
    const input = {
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
    const input = {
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
    const input = {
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
    const input = {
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
    expect(result.events[0].end_tbd).toBe(true);
    expect(result.events[0].end_date).toBeNull();
  });

  it("rejects invalid event type", () => {
    const input = {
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
    };
    expect(() => normalizeParsedCalendar(input)).toThrow();
  });

  it("round-trips through the calendar result schema", () => {
    const input = { events: [] };
    const parsed = ParsedCalendarResultSchema.parse(input);
    expect(parsed.events).toEqual([]);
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
