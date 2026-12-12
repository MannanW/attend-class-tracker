import type {

  ClassInstance,

  NewClassInstance,

  RecurrenceType,

  TimetableRule,
  CalendarEvent,
  Exception,
} from "./domain";

import {

  CalendarEventScopeTargetSchema,


} from "./domain";

import type { KolkataNowParts } from "./kolkata-date";

import {

  addDays,

  getIsoWeekday,

  getMondayOfWeek,

  getWholeWeekDifference,
  daysBetween,
  normalizeTimeString,

} from "./kolkata-date";



export type TimetableRuleSchedule = {

  readonly day_of_week: number;

  readonly start_time: string;

  readonly end_time: string;

  readonly recurrence: RecurrenceType;

  readonly anchor_week_start: string;

  readonly valid_from: string;

  readonly valid_to: string | null;

};



export type WindowBounds = {

  readonly windowStart: string;

  readonly windowEnd: string;

};



export function validateRuleScheduleInput(rule: TimetableRuleSchedule): string | null {

  if (rule.day_of_week < 1 || rule.day_of_week > 5) {

    return "Weekday must be between Monday (1) and Friday (5).";

  }

  const start = normalizeTimeString(rule.start_time);

  const end = normalizeTimeString(rule.end_time);

  if (end <= start) {

    return "End time must be after start time.";

  }

  if (rule.valid_to !== null && rule.valid_to < rule.valid_from) {

    return "Valid-to date cannot be earlier than valid-from date.";

  }

  return null;

}



export function doesRuleMatchDate(rule: TimetableRuleSchedule, dateStr: string): boolean {

  if (getIsoWeekday(dateStr) !== rule.day_of_week) {

    return false;

  }

  if (dateStr < rule.valid_from) {

    return false;

  }

  if (rule.valid_to !== null && dateStr > rule.valid_to) {

    return false;

  }

  if (rule.recurrence === "every_week") {

    return true;

  }

  const anchorMonday = getMondayOfWeek(rule.anchor_week_start);

  const targetMonday = getMondayOfWeek(dateStr);

  const weekDiff = getWholeWeekDifference(anchorMonday, targetMonday);

  return Math.abs(weekDiff) % 2 === 0;

}



function findFirstMatchingDateInRange(

  rule: TimetableRuleSchedule,

  rangeStart: string,

  rangeEnd: string,

): string | null {

  const startWeekday = getIsoWeekday(rangeStart);

  const deltaDays = (rule.day_of_week - startWeekday + 7) % 7;

  let candidate = addDays(rangeStart, deltaDays);



  if (candidate > rangeEnd) {

    return null;

  }

  if (rule.recurrence === "alternate" && !doesRuleMatchDate(rule, candidate)) {

    candidate = addDays(candidate, 7);

  }

  if (candidate > rangeEnd) {

    return null;

  }

  return candidate;

}



/**

 * Returns whether two timetable rules on the same weekday overlap in time, validity window, and recurrence parity.

 *

 * @param ruleA First timetable rule schedule.

 * @param ruleB Second timetable rule schedule.

 * @returns True when both rules can collide on at least one calendar date and time interval.

 */

export function doRulesOverlap(

  ruleA: TimetableRuleSchedule,

  ruleB: TimetableRuleSchedule,

): boolean {

  if (ruleA.day_of_week !== ruleB.day_of_week) {

    return false;

  }



  const startA = normalizeTimeString(ruleA.start_time);

  const endA = normalizeTimeString(ruleA.end_time);

  const startB = normalizeTimeString(ruleB.start_time);

  const endB = normalizeTimeString(ruleB.end_time);



  if (!(startA < endB && startB < endA)) {

    return false;

  }



  const overlapStart = ruleA.valid_from >= ruleB.valid_from ? ruleA.valid_from : ruleB.valid_from;

  const endLimitA = ruleA.valid_to ?? "9999-12-31";

  const endLimitB = ruleB.valid_to ?? "9999-12-31";

  const overlapEnd = endLimitA <= endLimitB ? endLimitA : endLimitB;



  if (overlapStart > overlapEnd) {

    return false;

  }



  if (ruleA.recurrence === "alternate" && ruleB.recurrence === "alternate") {

    const weekDiff = getWholeWeekDifference(

      getMondayOfWeek(ruleA.anchor_week_start),

      getMondayOfWeek(ruleB.anchor_week_start),

    );

    if (Math.abs(weekDiff) % 2 !== 0) {

      return false;

    }

    return findFirstMatchingDateInRange(ruleA, overlapStart, overlapEnd) !== null;

  }



  if (ruleA.recurrence === "alternate") {

    return findFirstMatchingDateInRange(ruleA, overlapStart, overlapEnd) !== null;

  }



  if (ruleB.recurrence === "alternate") {

    return findFirstMatchingDateInRange(ruleB, overlapStart, overlapEnd) !== null;

  }



  return findFirstMatchingDateInRange(ruleA, overlapStart, overlapEnd) !== null;

}



export function findOverlappingRule(

  candidate: TimetableRuleSchedule,

  existingRules: ReadonlyArray<TimetableRule>,

  ignoreRuleId?: string,

): TimetableRule | null {

  for (const existing of existingRules) {

    if (ignoreRuleId !== undefined && existing.id === ignoreRuleId) {

      continue;

    }

    if (doRulesOverlap(candidate, existing)) {

      return existing;

    }

  }

  return null;

}



/**

 * Computes the clamped current + next Monday-based week window within `[semStart, semEnd]`.

 *

 * @param todayKolkata Current Kolkata date (`YYYY-MM-DD`).

 * @param semStart Semester start date (`YYYY-MM-DD`).

 * @param semEnd Optional semester end date (`YYYY-MM-DD`).

 * @returns Inclusive window bounds, or null when the window lies outside the semester.

 */

export function getTwoWeekWindowBounds(

  todayKolkata: string,

  semStart: string,

  semEnd: string | null,

): WindowBounds | null {

  const currentWeekMonday = getMondayOfWeek(todayKolkata);

  const nextWeekSunday = addDays(currentWeekMonday, 13);



  const windowStart = currentWeekMonday >= semStart ? currentWeekMonday : semStart;

  const windowEnd = semEnd !== null && semEnd < nextWeekSunday ? semEnd : nextWeekSunday;



  if (windowStart > windowEnd) {

    return null;

  }



  return { windowStart, windowEnd };

}



/**

 * Generates deterministic class instances for the current and next Monday-based weeks

 * clamped to `[semStart, semEnd]` and filtered by rule validity and alternate-week parity.

 *

 * @param params Generation parameters including user ID, active rules, semester bounds, and Kolkata date.

 * @returns Candidate pending class instances ready for idempotent upsert.

 */

export function planWindowInstances(params: {

  readonly userId: string;

  readonly rules: ReadonlyArray<TimetableRule>;

  readonly semStart: string;

  readonly semEnd: string | null;

  readonly todayKolkata: string;

}): ReadonlyArray<NewClassInstance> {

  const bounds = getTwoWeekWindowBounds(params.todayKolkata, params.semStart, params.semEnd);

  if (bounds === null || params.rules.length === 0) {

    return [];

  }



  const planned: Array<NewClassInstance> = [];

  let cursorDate = bounds.windowStart;



  while (cursorDate <= bounds.windowEnd) {

    for (const rule of params.rules) {

      if (doesRuleMatchDate(rule, cursorDate)) {

        planned.push({

          user_id: params.userId,

          rule_id: rule.id,

          subject_id: rule.subject_id,

          date: cursorDate,

          start_time: normalizeTimeString(rule.start_time),

          end_time: normalizeTimeString(rule.end_time),

          location: rule.location,

          teachers: [...rule.teachers],

          status: "pending",

          source: "rule",

        });

      }

    }

    cursorDate = addDays(cursorDate, 1);

  }



  return planned;

}



/**

 * Future pending rule instances are removed on rule edit or deletion; past or marked instances are preserved.

 *

 * @param instance Class instance candidate to inspect.

 * @param nowParts Current Kolkata date and time parts.

 * @returns True if the instance is pending and starts strictly in the future.

 */

export function isFuturePendingInstance(

  instance: Pick<ClassInstance, "date" | "start_time" | "status">,

  nowParts: KolkataNowParts,

): boolean {

  if (instance.status !== "pending") {

    return false;

  }

  if (instance.date > nowParts.date) {

    return true;

  }

  if (instance.date < nowParts.date) {

    return false;

  }

  return normalizeTimeString(instance.start_time) > normalizeTimeString(nowParts.time);

}







/**

 * Determines whether a date is suppressed by calendar events.

 *

 * @param events Calendar events for the user.

 * @param dateStr Date to check (YYYY-MM-DD).

 * @returns True when classes should be suppressed on this date.

 */

export function isDateSuppressed(events: ReadonlyArray<CalendarEvent>, dateStr: string): boolean {
  for (const event of events) {
    if (!event.suppress_classes) { continue; }
    if (event.scope === "single_day" && event.start_date === dateStr) { return true; }
    if (event.scope === "full_period") {
      const end = event.end_tbd || event.end_date === null ? null : event.end_date;
      if ((end === null || dateStr <= end) && dateStr >= event.start_date) { return true; }
    }
  }
  return false;
}



/**
 * Determines whether a single class instance is suppressed by calendar events.
 *
 * Unlike isDateSuppressed (whole-date suppression), this evaluates single_slot
 * events against the instance subject and/or time range on start_date. scope_target
 * for single_slot is either { subject_ids: string[] } or { start_time, end_time }.
 *
 * @param events Calendar events for the user.
 * @param instance Class instance to check (date, start_time, end_time, subject_id).
 * @param subjects Subjects used to resolve a subject code from subject_id.
 * @returns True when this instance should not occur on its date.
 */
export function isInstanceSuppressedByCalendar(
  events: ReadonlyArray<CalendarEvent>,
  instance: Pick<ClassInstance, "date" | "start_time" | "end_time" | "subject_id"> & {
    readonly subject_code?: string;
  },
  subjects: ReadonlyArray<{ readonly id: string; readonly code: string }> = [],
): boolean {
  for (const event of events) {
    if (!event.suppress_classes) {
      continue;
    }

    if (event.scope === "single_day" && event.start_date === instance.date) {
      return true;
    }

    if (event.scope === "full_period") {
      const end = event.end_tbd || event.end_date === null ? null : event.end_date;
      if ((end === null || instance.date <= end) && instance.date >= event.start_date) {
        return true;
      }
    }

    if (event.scope === "single_slot" && event.start_date === instance.date) {
      const target = CalendarEventScopeTargetSchema.safeParse(event.scope_target);
      if (!target.success) { continue; }
      const subjectCode = instance.subject_code ?? subjects.find((subject) => subject.id === instance.subject_id)?.code;
      if (subjectCode !== undefined && target.data.subject_codes?.includes(subjectCode) === true) {
        return true;
      }
      if (target.data.start_time === undefined || target.data.end_time === undefined) { continue; }
      const eventStart = normalizeTimeString(target.data.start_time);
      const eventEnd = normalizeTimeString(target.data.end_time);
      const instanceStart = normalizeTimeString(instance.start_time);
      const instanceEnd = normalizeTimeString(instance.end_time);
      if (eventStart < instanceEnd && instanceStart < eventEnd) {
        return true;
      }
    }

  }
  return false;
}


/**

 * Applies schedule exceptions to planned instances.

 * - cancel: removes the matching instance for that date.

 * - extra: adds a new instance on that date.

 * - move: shifts the matching instance to a new date.

 * - room_change / teacher_change: updates location or teachers.

 *

 * @param planned Planned instances from planWindowInstances.

 * @param exceptions Schedule exceptions for the user.

 * @param rules Timetable rules (for looking up subject/location/teachers).

 * @returns Adjusted instances after applying exceptions.

 */

/**
 * Updates a matched instance by index.
 * @param result - The array of instances.
 * @param matchingIndex - The index of the instance to update.
 * @param updater - Function to produce the updated instance.
 */
function updateMatchedInstance(
  result: Array<NewClassInstance>,
  matchingIndex: number,
  updater: (instance: NewClassInstance) => NewClassInstance,
): void {
  if (matchingIndex === -1) { return; }
  const existing = result[matchingIndex];
  if (existing === undefined) { return; }
  result[matchingIndex] = updater(existing);
}

export function applyExceptionsToPlanned(

  planned: ReadonlyArray<NewClassInstance>,

  exceptions: ReadonlyArray<Exception>,

  rules: ReadonlyArray<TimetableRule>,

): ReadonlyArray<NewClassInstance> {

  const ruleById = new Map<string, TimetableRule>();

  for (const rule of rules) { ruleById.set(rule.id, rule); }



  const result: Array<NewClassInstance> = [...planned];



  for (const exception of exceptions) {

    let matchingIndex = result.findIndex(

      (instance) => instance.date === exception.date && instance.rule_id === exception.rule_id

    );

    if (matchingIndex === -1 && exception.action !== "extra") {
      matchingIndex = result.findIndex((instance) =>
        instance.rule_id === exception.rule_id &&
        instance.source === "moved" &&
        exceptions.some((moveException) =>
          moveException.action === "move" &&
          moveException.date === exception.date &&
          moveException.rule_id === exception.rule_id &&
          moveException.payload.date === instance.date
        )
      );
    }



    switch (exception.action) {

      case "cancel":

        if (matchingIndex !== -1) { result.splice(matchingIndex, 1); }

        break;



      case "extra": {
        const rule = exception.rule_id === null ? undefined : ruleById.get(exception.rule_id);
        if (rule !== undefined) {
          const startTime = exception.payload.start_time ?? rule.start_time;
          const endTime = exception.payload.end_time ?? rule.end_time;
          if (normalizeTimeString(endTime) <= normalizeTimeString(startTime)) { break; }
          result.push({
            user_id: exception.user_id,
            rule_id: exception.rule_id,
            subject_id: rule.subject_id,
            date: exception.date,
            start_time: normalizeTimeString(startTime),
            end_time: normalizeTimeString(endTime),
            location: exception.payload.location ?? rule.location,
            teachers: [...(exception.payload.teachers ?? rule.teachers)],
            status: "pending",
            source: "extra",
          });
        }
        break;
      }
      case "move": {
        if (matchingIndex === -1) { break; }
        const payload = exception.payload;
        if (payload.date === undefined) { break; }
        updateMatchedInstance(result, matchingIndex, (existing) => {
          const startTime = payload.start_time ?? existing.start_time;
          const endTime = payload.end_time ?? existing.end_time;
          if (normalizeTimeString(endTime) <= normalizeTimeString(startTime)) { return existing; }
          return {
            ...existing,
            date: payload.date ?? existing.date,
            start_time: normalizeTimeString(startTime),
            end_time: normalizeTimeString(endTime),
            source: "moved",
          };
        });
        break;
      }
      case "room_change": {

        if (matchingIndex === -1) { break; }

        const payload = exception.payload;

        if (payload?.location === undefined) { break; }

        const roomLocation = payload.location;
        updateMatchedInstance(result, matchingIndex, (existing) => ({ ...existing, location: roomLocation }));

        break;

      }



      case "teacher_change": {

        if (matchingIndex === -1) { break; }

        const payload = exception.payload;

        if (payload?.teachers === undefined) { break; }

        const moveTeachers = payload.teachers;
        updateMatchedInstance(result, matchingIndex, (existing) => ({ ...existing, teachers: [...moveTeachers] }));

        break;

      }

    }

  }



  return result;

}




/**
 * Returns calendar events that should prompt "Has the exam period ended?"
 *
 * An open-ended exam is a full_period `exam` with no fixed end (`end_date` is
 * null or `end_tbd` is true) that has been active for more than 21 days in
 * `Asia/Kolkata` calendar time.
 *
 * @param events Calendar events for the user.
 * @param nowDate Current Kolkata date (`YYYY-MM-DD`).
 * @returns Open-ended exam events past the 21-day review threshold.
 */
export function getOpenEndedExamsDueForReview(
  events: ReadonlyArray<CalendarEvent>,
  nowDate: string,
): ReadonlyArray<CalendarEvent> {
  const due: Array<CalendarEvent> = [];

  for (const event of events) {
    if (event.type !== "exam" || event.scope !== "full_period") {
      continue;
    }
    if (event.end_date !== null && !event.end_tbd) {
      continue;
    }
    if (daysBetween(event.start_date, nowDate) > 21) {
      due.push(event);
    }
  }

  return due;
}

export type { CalendarEvent, Exception } from "./domain";





