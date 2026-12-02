import type { AttendanceStatus } from "./domain";

export const KOLKATA_TIME_ZONE = "Asia/Kolkata";

const MS_PER_DAY = 86_400_000;

export type KolkataNowParts = {
  readonly date: string;
  readonly time: string;
};

export type CalendarDateParts = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
};

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;
const TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?$/u;

const kolkataDateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: KOLKATA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function padFour(value: number): string {
  return String(value).padStart(4, "0");
}

/**
 * Extracts calendar date (`YYYY-MM-DD`) and 24-hour time (`HH:mm:ss`) in `Asia/Kolkata`.
 *
 * @param now Instant to convert to `Asia/Kolkata` parts.
 * @returns Kolkata calendar date and 24-hour time strings.
 */
export function getKolkataNowParts(now: Date = new Date()): KolkataNowParts {
  const parts = kolkataDateTimeFormatter.formatToParts(now);
  const lookup = new Map<string, string>();
  for (const part of parts) {
    lookup.set(part.type, part.value);
  }
  const year = lookup.get("year") ?? "1970";
  const month = lookup.get("month") ?? "01";
  const day = lookup.get("day") ?? "01";
  const hour = lookup.get("hour") ?? "00";
  const minute = lookup.get("minute") ?? "00";
  const second = lookup.get("second") ?? "00";

  return {
    date: `${year}-${month}-${day}`,
    time: `${hour}:${minute}:${second}`,
  };
}

export function getTodayKolkataDate(now: Date = new Date()): string {
  return getKolkataNowParts(now).date;
}

export function parseDateOnly(dateStr: string): CalendarDateParts {
  const match = DATE_PATTERN.exec(dateStr);
  if (match === null) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${dateStr}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: "${dateStr}"`);
  }
  return { year, month, day };
}

export function formatDateOnly(year: number, month: number, day: number): string {
  return `${padFour(year)}-${padTwo(month)}-${padTwo(day)}`;
}

function toEpochDay(dateStr: string): number {
  const { year, month, day } = parseDateOnly(dateStr);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

function fromEpochDay(epochDay: number): string {
  const utcDate = new Date(epochDay * MS_PER_DAY);
  return formatDateOnly(
    utcDate.getUTCFullYear(),
    utcDate.getUTCMonth() + 1,
    utcDate.getUTCDate(),
  );
}

export function addDays(dateStr: string, days: number): string {
  return fromEpochDay(toEpochDay(dateStr) + days);
}

/**
 * Returns ISO weekday (1 = Monday, ..., 7 = Sunday) for a calendar date without local-TZ drift.
 *
 * @param dateStr Calendar date in `YYYY-MM-DD`.
 * @returns ISO weekday number between 1 and 7.
 */
export function getIsoWeekday(dateStr: string): number {
  const { year, month, day } = parseDateOnly(dateStr);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

/**
 * Returns the Monday (`YYYY-MM-DD`) of the Monday-based week containing `dateStr`.
 *
 * @param dateStr Calendar date in `YYYY-MM-DD`.
 * @returns Monday date string (`YYYY-MM-DD`) of that week.
 */
export function getMondayOfWeek(dateStr: string): string {
  const weekday = getIsoWeekday(dateStr);
  return addDays(dateStr, -(weekday - 1));
}

export function getWholeWeekDifference(anchorMonday: string, targetMonday: string): number {
  const anchorDay = toEpochDay(getMondayOfWeek(anchorMonday));
  const targetDay = toEpochDay(getMondayOfWeek(targetMonday));
  return Math.trunc((targetDay - anchorDay) / 7);
}

export function daysBetween(fromDateStr: string, toDateStr: string): number {
  return toEpochDay(toDateStr) - toEpochDay(fromDateStr);
}

export function normalizeTimeString(timeStr: string): string {
  const match = TIME_PATTERN.exec(timeStr.trim());
  if (match === null) {
    throw new Error(`Invalid time string: "${timeStr}"`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] === undefined ? 0 : Number(match[3]);
  if (hours > 23 || minutes > 59 || seconds > 59) {
    throw new Error(`Out-of-range time string: "${timeStr}"`);
  }
  return `${padTwo(hours)}:${padTwo(minutes)}:${padTwo(seconds)}`;
}

export function formatTimeInput(timeStr: string): string {
  const normalized = normalizeTimeString(timeStr);
  return normalized.slice(0, 5);
}

export function formatTimeLabel(timeStr: string): string {
  const normalized = normalizeTimeString(timeStr);
  const hours24 = Number(normalized.slice(0, 2));
  const minutes = normalized.slice(3, 5);
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${minutes} ${suffix}`;
}

const WEEKDAY_NAMES: ReadonlyArray<string> = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const WEEKDAY_SHORT_NAMES: ReadonlyArray<string> = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
];

const MONTH_SHORT_NAMES: ReadonlyArray<string> = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatWeekdayName(isoWeekday: number): string {
  return WEEKDAY_NAMES[isoWeekday - 1] ?? "Day";
}

export function formatShortDate(dateStr: string): string {
  const { year, month, day } = parseDateOnly(dateStr);
  const weekdayIndex = getIsoWeekday(dateStr) - 1;
  const weekdayLabel = WEEKDAY_SHORT_NAMES[weekdayIndex] ?? "";
  const monthLabel = MONTH_SHORT_NAMES[month - 1] ?? "";
  return `${weekdayLabel}, ${day} ${monthLabel} ${year}`;
}

export function isClassNow(
  instance: {
    readonly date: string;
    readonly start_time: string;
    readonly end_time: string;
    readonly status: AttendanceStatus;
  },
  nowParts: KolkataNowParts,
): boolean {
  if (instance.status === "cancelled") {
    return false;
  }
  if (instance.date !== nowParts.date) {
    return false;
  }
  const start = normalizeTimeString(instance.start_time);
  const end = normalizeTimeString(instance.end_time);
  const current = normalizeTimeString(nowParts.time);
  return start <= current && current < end;
}
