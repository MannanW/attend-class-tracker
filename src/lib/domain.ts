import { z } from "zod";















export const SubjectTypeSchema = z.enum(["theory", "lab"]);







export type SubjectType = z.infer<typeof SubjectTypeSchema>;















export const RecurrenceTypeSchema = z.enum(["every_week", "alternate"]);







export type RecurrenceType = z.infer<typeof RecurrenceTypeSchema>;















export const AttendanceStatusSchema = z.enum(["pending", "present", "absent", "proxy", "cancelled"]);







export type AttendanceStatus = z.infer<typeof AttendanceStatusSchema>;















export const InstanceSourceSchema = z.enum(["rule", "extra", "moved"]);







export type InstanceSource = z.infer<typeof InstanceSourceSchema>;















export const SubjectColorSchema = z.enum([







  "sky",







  "emerald",







  "amber",







  "violet",







  "rose",







  "cyan",







  "indigo",







  "lime",







]);







export type SubjectColor = z.infer<typeof SubjectColorSchema>;















export type SubjectColorToken = {







  readonly id: SubjectColor;







  readonly label: string;







  readonly dotClass: string;







  readonly badgeClass: string;







  readonly borderClass: string;







};















export const SUBJECT_COLOR_PALETTE: ReadonlyArray<SubjectColorToken> = [







  {







    id: "sky",







    label: "Sky",







    dotClass: "bg-subject-sky",







    badgeClass: "border-subject-sky/35 bg-subject-sky/15 text-subject-sky",







    borderClass: "border-l-subject-sky",







  },







  {







    id: "emerald",







    label: "Emerald",







    dotClass: "bg-subject-emerald",







    badgeClass: "border-subject-emerald/35 bg-subject-emerald/15 text-subject-emerald",







    borderClass: "border-l-subject-emerald",







  },







  {







    id: "amber",







    label: "Amber",







    dotClass: "bg-subject-amber",







    badgeClass: "border-subject-amber/35 bg-subject-amber/15 text-subject-amber",







    borderClass: "border-l-subject-amber",







  },







  {







    id: "violet",







    label: "Violet",







    dotClass: "bg-subject-violet",







    badgeClass: "border-subject-violet/35 bg-subject-violet/15 text-subject-violet",







    borderClass: "border-l-subject-violet",







  },







  {







    id: "rose",







    label: "Rose",







    dotClass: "bg-subject-rose",







    badgeClass: "border-subject-rose/35 bg-subject-rose/15 text-subject-rose",







    borderClass: "border-l-subject-rose",







  },







  {







    id: "cyan",







    label: "Cyan",







    dotClass: "bg-subject-cyan",







    badgeClass: "border-subject-cyan/35 bg-subject-cyan/15 text-subject-cyan",







    borderClass: "border-l-subject-cyan",







  },







  {







    id: "indigo",







    label: "Indigo",







    dotClass: "bg-subject-indigo",







    badgeClass: "border-subject-indigo/35 bg-subject-indigo/15 text-subject-indigo",







    borderClass: "border-l-subject-indigo",







  },







  {







    id: "lime",







    label: "Lime",







    dotClass: "bg-subject-lime",







    badgeClass: "border-subject-lime/35 bg-subject-lime/15 text-subject-lime",







    borderClass: "border-l-subject-lime",







  },







];















export function getSubjectColorToken(color: string): SubjectColorToken {







  const matched = SUBJECT_COLOR_PALETTE.find((token) => token.id === color);







  if (matched !== undefined) {







    return matched;







  }







  const fallback = SUBJECT_COLOR_PALETTE[0];







  if (fallback === undefined) {







    throw new Error("SUBJECT_COLOR_PALETTE must contain at least one token");







  }







  return fallback;







}















export const USERNAME_REGEX = /^[a-z0-9_.-]{3,32}$/u;















export function normalizeUsername(raw: string): string {







  return raw.trim().toLowerCase();







}















export function isValidUsername(raw: string): boolean {







  return USERNAME_REGEX.test(normalizeUsername(raw));







}















export function usernameToInternalEmail(rawUsername: string): string {







  const normalized = normalizeUsername(rawUsername);







  if (!USERNAME_REGEX.test(normalized)) {







    throw new Error("Username must be 3-32 characters of letters, numbers, '.', '_' or '-'");







  }







  return `${normalized}@users.invalid`;







}















export const DateOnlyStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);







export const TimeStringSchema = z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/u);















export const ProfileSchema = z.object({







  id: z.uuid(),







  username: z.string(),







  program: z.string().nullable(),







  section: z.string().nullable(),







  semester: z.number().int().min(1).max(8).nullable(),







  sem_start: DateOnlyStringSchema.nullable(),







  sem_end: DateOnlyStringSchema.nullable(),







  threshold: z.number().int().min(1).max(100),







  danger_margin: z.number().int().min(0),







  onboarding_completed: z.boolean(),







  tracking_start_date: DateOnlyStringSchema.nullable(),







});







export type Profile = z.infer<typeof ProfileSchema>;















export const SubjectSchema = z.object({







  id: z.uuid(),







  user_id: z.uuid(),







  code: z.string(),







  name: z.string(),







  type: SubjectTypeSchema,







  is_mandatory: z.boolean(),







  counts_as: z.number().int().min(1),







  color: z.string(),







  baseline_held: z.number().int().min(0).default(0),







  baseline_attended: z.number().int().min(0).default(0),







});







export type Subject = z.infer<typeof SubjectSchema>;















export const SubjectTeacherSchema = z.object({







  id: z.uuid(),







  user_id: z.uuid(),







  subject_id: z.uuid(),







  name: z.string(),







});







export type SubjectTeacher = z.infer<typeof SubjectTeacherSchema>;















export type SubjectWithTeachers = Subject & {







  readonly teachers: ReadonlyArray<SubjectTeacher>;







};















export const TimetableRuleSchema = z.object({







  id: z.uuid(),







  user_id: z.uuid(),







  subject_id: z.uuid(),







  day_of_week: z.number().int().min(1).max(5),







  start_time: TimeStringSchema,







  end_time: TimeStringSchema,







  location: z.string(),







  teachers: z.array(z.string()),







  recurrence: RecurrenceTypeSchema,







  anchor_week_start: DateOnlyStringSchema,







  valid_from: DateOnlyStringSchema,







  valid_to: DateOnlyStringSchema.nullable(),







});







export type TimetableRule = z.infer<typeof TimetableRuleSchema>;















export const ClassInstanceSchema = z.object({







  id: z.uuid(),







  user_id: z.uuid(),







  rule_id: z.uuid().nullable(),







  subject_id: z.uuid(),







  date: DateOnlyStringSchema,







  start_time: TimeStringSchema,







  end_time: TimeStringSchema,







  location: z.string(),







  teachers: z.array(z.string()),







  status: AttendanceStatusSchema,







  source: InstanceSourceSchema,







});







export type ClassInstance = z.infer<typeof ClassInstanceSchema>;















export type NewClassInstance = Omit<ClassInstance, "id">;















export type OnboardingInput = {







  readonly program: string;







  readonly semester: number;







  readonly section: string;







  readonly sem_start: string;







  readonly sem_end: string | null;







};















export type SubjectMutationInput = {







  readonly code: string;







  readonly name: string;







  readonly type: SubjectType;







  readonly is_mandatory: boolean;







  readonly counts_as: number;







  readonly color: SubjectColor;







  readonly teachers: ReadonlyArray<string>;
  readonly baseline_held?: number;
  readonly baseline_attended?: number;







};















export type TimetableRuleMutationInput = {







  readonly subject_id: string;







  readonly day_of_week: number;







  readonly start_time: string;







  readonly end_time: string;







  readonly location: string;







  readonly teachers: ReadonlyArray<string>;







  readonly recurrence: RecurrenceType;







  readonly anchor_week_start: string;







  readonly valid_from: string;







  readonly valid_to: string | null;







};







export const CalendarEventTypeSchema = z.enum(["holiday", "break", "exam", "event"]);



export type CalendarEventType = z.infer<typeof CalendarEventTypeSchema>;







export const CalendarEventScopeSchema = z.enum(["full_period", "single_day", "single_slot"]);



export type CalendarEventScope = z.infer<typeof CalendarEventScopeSchema>;







export const ExceptionActionSchema = z.enum(["cancel", "move", "extra", "room_change", "teacher_change"]);



export type ExceptionAction = z.infer<typeof ExceptionActionSchema>;







export const ExceptionSourceSchema = z.enum(["manual", "chat", "ocr"]);







export type AuditLogData = Readonly<Record<string, string | number | boolean | null | Array<string>>>;



export type ExceptionSource = z.infer<typeof ExceptionSourceSchema>;







export const CalendarEventSchema = z.object({



  id: z.uuid(),



  user_id: z.uuid(),



  type: CalendarEventTypeSchema,



  title: z.string(),



  start_date: DateOnlyStringSchema,



  end_date: DateOnlyStringSchema.nullable(),



  end_tbd: z.boolean(),



  suppress_classes: z.boolean(),



  scope: CalendarEventScopeSchema,



  scope_target: z.unknown().nullable(),



});



export const CalendarEventSingleSlotSubjectIdsSchema = z.object({
  subject_ids: z.array(z.string()),
});
export type CalendarEventSingleSlotSubjectIds = z.infer<typeof CalendarEventSingleSlotSubjectIdsSchema>;



export const CalendarEventSingleSlotTimeRangeSchema = z.object({
  start_time: TimeStringSchema,
  end_time: TimeStringSchema,
});
export type CalendarEventSingleSlotTimeRange = z.infer<typeof CalendarEventSingleSlotTimeRangeSchema>;



export type CalendarEvent = z.infer<typeof CalendarEventSchema>;







export const ExceptionSchema = z.object({



  id: z.uuid(),



  user_id: z.uuid(),



  date: DateOnlyStringSchema,



  rule_id: z.uuid().nullable(),



  action: ExceptionActionSchema,



  payload: z.unknown(),



  note: z.string().nullable(),



  source: ExceptionSourceSchema,



});



export type Exception = z.infer<typeof ExceptionSchema> & {
  readonly payload: { date?: string; location?: string; teachers?: Array<string> };
};







export const AuditLogEntrySchema = z.object({



  id: z.uuid(),



  user_id: z.uuid(),



  entity: z.string(),



  entity_id: z.uuid(),



  old_data: z.unknown().nullable(),



  new_data: z.unknown().nullable(),



  source: z.string(),



  created_at: z.string(),



});



export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;







export type CalendarEventMutationInput = {



  readonly type: CalendarEventType;



  readonly title: string;



  readonly start_date: string;



  readonly end_date: string | null;



  readonly end_tbd: boolean;



  readonly suppress_classes: boolean;



  readonly scope: CalendarEventScope;



  readonly scope_target: AuditLogData | null;



};







export type ExceptionMutationInput = {



  readonly date: string;



  readonly rule_id: string | null;



  readonly action: ExceptionAction;



  readonly payload: unknown;



  readonly note: string | null;



  readonly source: ExceptionSource;



};

export const ParsedTimetableSlotSchema = z.object({
  day: z.number().int().min(1).max(5),
  start_time: TimeStringSchema,
  end_time: TimeStringSchema,
  subject_code: z.string().min(1),
  subject_name: z.string().min(1),
  location: z.string().min(1),
  teachers: z.array(z.string()).min(1),
  recurrence: z.enum(["every_week", "alternate"]).default("every_week"),
  anchor_week_start: DateOnlyStringSchema.nullable().default(null),
  merged_periods: z.number().int().min(1).default(1),
});
export type ParsedTimetableSlot = z.infer<typeof ParsedTimetableSlotSchema>;

export const ParsedTimetableSubjectSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  type: SubjectTypeSchema,
  teachers: z.array(z.string()).min(1),
  counts_as: z.number().int().min(1).default(1),
});
export type ParsedTimetableSubject = z.infer<typeof ParsedTimetableSubjectSchema>;

export const ParsedTimetableResultSchema = z.object({
  slots: z.array(ParsedTimetableSlotSchema),
  subjects: z.array(ParsedTimetableSubjectSchema),
});
export type ParsedTimetableResult = z.infer<typeof ParsedTimetableResultSchema>;

export const ParsedCalendarEventSchema = z.object({
  type: CalendarEventTypeSchema,
  title: z.string().min(1),
  start_date: DateOnlyStringSchema,
  end_date: DateOnlyStringSchema.nullable(),
  end_tbd: z.boolean(),
  suppress_classes: z.boolean(),
  scope: CalendarEventScopeSchema,
  scope_target: z.unknown().nullable(),
});
export type ParsedCalendarEvent = z.infer<typeof ParsedCalendarEventSchema>;

export const ParsedCalendarResultSchema = z.object({
  events: z.array(ParsedCalendarEventSchema),
});
export type ParsedCalendarResult = z.infer<typeof ParsedCalendarResultSchema>;

/**
 * Validates and normalizes a parsed timetable result from an Edge Function.
 * Enforces end_time > start_time per slot and Asia/Kolkata YYYY-MM-DD dates.
 */
/**
 * Converts an HH:mm[:ss] time string to total seconds.
 *
 * @param timeStr Time string in HH:mm or HH:mm:ss format.
 * @returns Total seconds since midnight.
 */
function timeToSeconds(timeStr: string): number {
  const parts = timeStr.split(":");
  return (
    Number(parts[0]) * 3600 +
    Number(parts[1]) * 60 +
    (Number(parts[2]) || 0)
  );
}

/**
 * Validates and normalizes a parsed timetable result from an Edge Function.
 * Enforces end_time > start_time per slot and Asia/Kolkata YYYY-MM-DD dates.
 *
 * @param input Raw parsed timetable payload.
 * @returns Validated and normalized timetable result.
 */
export function normalizeParsedTimetable(input: z.input<typeof ParsedTimetableResultSchema>): ParsedTimetableResult {
  const parsed = ParsedTimetableResultSchema.parse(input);
  for (const slot of parsed.slots) {
    const start = timeToSeconds(slot.start_time);
    const end = timeToSeconds(slot.end_time);
    if (end <= start) {
      throw new Error(
        "Timetable slot " + slot.subject_name + " on day " + slot.day +
        " has end_time not after start_time.",
      );
    }
  }
  return parsed;
}

/**
 * Validates and normalizes a parsed calendar result from an Edge Function.
 * Dates are Asia/Kolkata YYYY-MM-DD calendar dates.
 *
 * @param input Raw parsed calendar payload.
 * @returns Validated and normalized calendar result.
 */
const ScopeTargetSchema = z.object({
  date: DateOnlyStringSchema.optional(),
  subject_codes: z.array(z.string()).optional(),
  start_time: TimeStringSchema.optional(),
  end_time: TimeStringSchema.optional(),
});

/**
 * Validates and normalizes a parsed calendar result from an Edge Function.
 * Dates are Asia/Kolkata YYYY-MM-DD calendar dates.
 * end_tbd exams run until explicitly ended.
 * scope_target is normalized per scope: single_day syncs date to start_date;
 * single_slot requires subject_codes or a valid time range; full_period
 * allows null or an object.
 *
 * @param input Raw parsed calendar payload.
 * @returns Validated and normalized calendar result.
 */
export function normalizeParsedCalendar(input: z.input<typeof ParsedCalendarResultSchema>): ParsedCalendarResult {
  const parsed = ParsedCalendarResultSchema.parse(input);
  const normalized = parsed.events.map((event) => {
    // end_tbd exams run until explicitly ended: end_date null, suppress_classes true.
    let next = event;
    if (next.type === "exam" && next.end_tbd) {
      next = { ...next, end_date: null, end_tbd: true, suppress_classes: true };
    }
    // scope_target is normalized per scope: single_day syncs date to start_date;
    // single_slot requires subject_codes or a valid time range; full_period
    // allows null or an object.
    let scopeTarget: z.infer<typeof ScopeTargetSchema> | null = null;
    if (next.scope === "single_day") {
      scopeTarget = ScopeTargetSchema.parse({ date: next.start_date });
    } else if (next.scope === "single_slot") {
      const parsedTarget = ScopeTargetSchema.safeParse(next.scope_target);
      if (!parsedTarget.success) {
        throw new Error("single_slot calendar event needs subject_codes or a valid start_time/end_time in scope_target.");
      }
      const hasSubjects = parsedTarget.data.subject_codes !== undefined && parsedTarget.data.subject_codes.length > 0;
      const hasTime =
        parsedTarget.data.start_time !== undefined &&
        parsedTarget.data.end_time !== undefined &&
        parsedTarget.data.end_time > parsedTarget.data.start_time;
      if (!hasSubjects && !hasTime) {
        throw new Error("single_slot calendar event needs subject_codes or a valid start_time/end_time in scope_target.");
      }
      scopeTarget = ScopeTargetSchema.parse({
        ...(parsedTarget.data ?? {}),
        date: parsedTarget.data?.date ?? next.start_date,
      });
    } else if (next.scope_target !== null) {
      // full_period: scope_target may be null or an object.
      const parsedTarget = ScopeTargetSchema.safeParse(next.scope_target);
      if (!parsedTarget.success) {
        throw new Error("full_period calendar event scope_target must be null or an object.");
      }
      scopeTarget = parsedTarget.data;
    }
    return { ...next, scope_target: scopeTarget };
  });
  return { ...parsed, events: normalized };
}
