import { z } from "zod";

import type { ParsedCalendarResult, ParsedTimetableResult } from "./domain";
import { ParsedCalendarResultSchema, ParsedTimetableResultSchema } from "./domain";

const ParserErrorSchema = z.object({ message: z.string() });

export const TimetableParserResponseSchema = z.object({
  data: ParsedTimetableResultSchema.nullable(),
  error: ParserErrorSchema.nullable(),
});

export const CalendarParserResponseSchema = z.object({
  data: ParsedCalendarResultSchema.nullable(),
  error: ParserErrorSchema.nullable(),
});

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
