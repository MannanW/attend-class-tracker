import type {
  ClassInstance,
  NewClassInstance,
  RecurrenceType,
  TimetableRule,
} from "./domain";
import type { KolkataNowParts } from "./kolkata-date";
import {
  addDays,
  getIsoWeekday,
  getMondayOfWeek,
  getWholeWeekDifference,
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
