import type { ParsedCalendarResult, ParsedTimetableResult } from "./domain";

type TimetableDraft = {
  readonly kind: "timetable";
  readonly parsed: ParsedTimetableResult;
  readonly base64: string;
};

type CalendarDraft = {
  readonly kind: "calendar";
  readonly parsed: ParsedCalendarResult;
  readonly base64: string;
};

export type OcrDraft = TimetableDraft | CalendarDraft;

let activeDraft: OcrDraft | null = null;

export function setOcrDraft(draft: OcrDraft): void {
  activeDraft = draft;
}

export function getOcrDraft(kind: "timetable"): TimetableDraft | null;
export function getOcrDraft(kind: "calendar"): CalendarDraft | null;
export function getOcrDraft(kind: OcrDraft["kind"]): OcrDraft | null {
  return activeDraft?.kind === kind ? activeDraft : null;
}

export function clearOcrDraft(): void {
  activeDraft = null;
}

// __APPLY_PATCH_WRITE_MARKER__
