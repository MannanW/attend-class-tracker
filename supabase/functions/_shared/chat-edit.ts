export type ChatAttendanceStatus = "present" | "absent" | "proxy" | "cancelled";
export type ChatExceptionAction = "cancel" | "move" | "extra" | "room_change" | "teacher_change";
export type ChatCalendarType = "holiday" | "break" | "exam" | "event";
export type ChatCalendarScope = "full_period" | "single_day" | "single_slot";
export type ChatSubjectColor = "sky" | "emerald" | "amber" | "violet" | "rose" | "cyan" | "indigo" | "lime";

export type ChatExceptionPayload = {
  readonly date?: string | undefined;
  readonly start_time?: string | undefined;
  readonly end_time?: string | undefined;
  readonly location?: string | undefined;
  readonly teachers?: ReadonlyArray<string> | undefined;
};

export type ChatExceptionInput = {
  readonly date: string;
  readonly rule_id: string;
  readonly action: ChatExceptionAction;
  readonly payload: ChatExceptionPayload;
  readonly note: string | null;
  readonly source: "chat";
};

export type ChatCalendarScopeTarget = {
  readonly date?: string | undefined;
  readonly subject_codes?: ReadonlyArray<string> | undefined;
  readonly start_time?: string | undefined;
  readonly end_time?: string | undefined;
};

export type ChatCalendarInput = {
  readonly type: ChatCalendarType;
  readonly title: string;
  readonly start_date: string;
  readonly end_date: string | null;
  readonly end_tbd: boolean;
  readonly suppress_classes: boolean;
  readonly scope: ChatCalendarScope;
  readonly scope_target: ChatCalendarScopeTarget | null;
};

export type ChatSubjectInput = {
  readonly code: string;
  readonly name: string;
  readonly type: "theory" | "lab";
  readonly is_mandatory: boolean;
  readonly counts_as: number;
  readonly color: ChatSubjectColor;
  readonly teachers: ReadonlyArray<string>;
  readonly baseline_held: number;
  readonly baseline_attended: number;
};

export type ChatRuleInput = {
  readonly subject_id: string;
  readonly day_of_week: number;
  readonly start_time: string;
  readonly end_time: string;
  readonly location: string;
  readonly teachers: ReadonlyArray<string>;
  readonly recurrence: "every_week" | "alternate";
  readonly anchor_week_start: string;
  readonly valid_from: string;
  readonly valid_to: string | null;
};

export type ChatAction =
  | { readonly type: "mark_attendance"; readonly instance_id: string; readonly status: ChatAttendanceStatus }
  | { readonly type: "create_exception"; readonly input: ChatExceptionInput }
  | { readonly type: "update_exception"; readonly exception_id: string; readonly input: ChatExceptionInput }
  | { readonly type: "delete_exception"; readonly exception_id: string }
  | { readonly type: "create_calendar_event"; readonly input: ChatCalendarInput }
  | { readonly type: "update_calendar_event"; readonly event_id: string; readonly input: ChatCalendarInput }
  | { readonly type: "update_subject"; readonly subject_id: string; readonly input: ChatSubjectInput }
  | { readonly type: "create_timetable_rule"; readonly input: ChatRuleInput }
  | { readonly type: "update_timetable_rule"; readonly rule_id: string; readonly input: ChatRuleInput };

export type ChatProposal = {
  readonly summary: string;
  readonly actions: ReadonlyArray<ChatAction>;
  readonly warnings: ReadonlyArray<string>;
};

export type PendingChange = {
  readonly id: string;
  readonly user_id: string;
  readonly proposal: ChatProposal;
  readonly created_at: string;
};

export type ChatSubjectContext = ChatSubjectInput & { readonly id: string };
export type ChatRuleContext = ChatRuleInput & { readonly id: string };
export type ChatCalendarContext = ChatCalendarInput & { readonly id: string };
export type ChatExceptionContext = Omit<ChatExceptionInput, "source" | "rule_id"> & {
  readonly id: string;
  readonly rule_id: string | null;
  readonly source: "manual" | "chat" | "ocr";
};

export type ChatInstanceContext = {
  readonly id: string;
  readonly rule_id: string | null;
  readonly subject_id: string;
  readonly date: string;
  readonly start_time: string;
  readonly end_time: string;
  readonly status: "pending" | ChatAttendanceStatus;
};

export type ChatStudentContext = {
  readonly current_date: string;
  readonly subjects: ReadonlyArray<ChatSubjectContext>;
  readonly timetable_rules: ReadonlyArray<ChatRuleContext>;
  readonly class_instances: ReadonlyArray<ChatInstanceContext>;
  readonly calendar_events: ReadonlyArray<ChatCalendarContext>;
  readonly exceptions: ReadonlyArray<ChatExceptionContext>;
};

export type ChatEditDependencies = {
  readonly authenticate: (authorization: string | null) => Promise<{ readonly id: string } | null>;
  readonly consumeRateLimit: (userId: string) => Promise<boolean>;
  readonly generateProposal: (prompt: string, context: ChatStudentContext) => Promise<unknown>;
  readonly savePendingChange: (userId: string, proposal: ChatProposal) => Promise<PendingChange>;
};

const ACTION_TYPES = new Set([
  "mark_attendance", "create_exception", "update_exception", "delete_exception",
  "create_calendar_event", "update_calendar_event", "update_subject",
  "create_timetable_rule", "update_timetable_rule",
]);

const DAY_MS = 24 * 60 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function bool(value: unknown, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value === "boolean") {
    return value;
  }
  throw new Error("Expected a boolean value.");
}

function integer(value: unknown, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value === "number" && Number.isInteger(value)) {
    return value;
  }
  throw new Error("Expected an integer value.");
}

function strings(value: unknown, fallback: ReadonlyArray<string> = []): ReadonlyArray<string> {
  if (!Array.isArray(value)) {
    return fallback;
  }
  return value.filter((item): item is string => typeof item === "string")
    .map((item) => item.trim()).filter((item) => item.length > 0);
}

function date(value: unknown): string | null {
  const candidate = text(value);
  if (candidate === null || !/^\d{4}-\d{2}-\d{2}$/u.test(candidate)) {
    return null;
  }
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate ? candidate : null;
}

function requiredDate(value: unknown, label: string): string {
  const parsed = date(value);
  if (parsed === null) {
    throw new Error(`${label} must be a real YYYY-MM-DD date.`);
  }
  return parsed;
}

function optionalDate(input: Record<string, unknown>, key: string, fallback: string | null): string | null {
  if (!(key in input) || input[key] === undefined) {
    return fallback;
  }
  if (input[key] === null) {
    return null;
  }
  return requiredDate(input[key], key);
}

function time(value: unknown): string | null {
  const candidate = text(value);
  const match = candidate === null ? null : /^(\d{2}):(\d{2})(?::\d{2})?$/u.exec(candidate);
  if (match === null) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? `${match[1]}:${match[2]}` : null;
}

function optionalTime(input: Record<string, unknown>, key: string): string | undefined {
  if (!(key in input) || input[key] === undefined || input[key] === null || input[key] === "") {
    return undefined;
  }
  const normalized = time(input[key]);
  if (normalized === null) {
    throw new Error(`${key} must be a valid HH:MM time.`);
  }
  return normalized;
}

function requiredTime(value: unknown, label: string): string {
  const normalized = time(value);
  if (normalized === null) {
    throw new Error(`${label} must be a valid HH:MM time.`);
  }
  return normalized;
}

function inputRecord(action: Record<string, unknown>): Record<string, unknown> {
  const input = action["input"];
  if (input === undefined) {
    return action;
  }
  if (!isRecord(input)) {
    throw new Error("Action input must be an object.");
  }
  return input;
}

function targetId(action: Record<string, unknown>, input: Record<string, unknown>, key: string): string | null {
  return text(action["target_id"]) ?? text(action[key]) ?? text(input[key]);
}

function enumValue<T extends string>(value: unknown, allowed: ReadonlyArray<T>, fallback: T): T {
  if (value === undefined) {
    return fallback;
  }
  const candidate = text(value);
  if (candidate === null) {
    throw new Error("Unsupported enum value.");
  }
  const match = allowed.find((item) => item === candidate);
  if (match === undefined) {
    throw new Error(`Unsupported value "${candidate}".`);
  }
  return match;
}

function monday(value: string): string {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  const weekday = parsed.getUTCDay() === 0 ? 7 : parsed.getUTCDay();
  parsed.setUTCDate(parsed.getUTCDate() - weekday + 1);
  return parsed.toISOString().slice(0, 10);
}

function dayNumber(value: string): number {
  return Date.parse(`${value}T00:00:00.000Z`) / DAY_MS;
}

function isoWeekday(value: number): number {
  return ((value + 3) % 7 + 7) % 7 + 1;
}

function hasMatchingDate(rule: ChatRuleInput, rangeStart: string, rangeEnd: string): boolean {
  const start = dayNumber(rangeStart);
  let candidate = start + (rule.day_of_week - isoWeekday(start) + 7) % 7;
  if (rule.recurrence === "alternate") {
    const candidateMonday = candidate - isoWeekday(candidate) + 1;
    const anchorMonday = dayNumber(monday(rule.anchor_week_start));
    if (Math.abs((candidateMonday - anchorMonday) / 7) % 2 !== 0) {
      candidate += 7;
    }
  }
  return candidate <= dayNumber(rangeEnd);
}

function rulesOverlap(ruleA: ChatRuleInput, ruleB: ChatRuleInput): boolean {
  if (ruleA.day_of_week !== ruleB.day_of_week ||
    !(ruleA.start_time.slice(0, 5) < ruleB.end_time.slice(0, 5) &&
      ruleB.start_time.slice(0, 5) < ruleA.end_time.slice(0, 5))) {
    return false;
  }
  const rangeStart = ruleA.valid_from >= ruleB.valid_from ? ruleA.valid_from : ruleB.valid_from;
  const rangeEndA = ruleA.valid_to ?? "9999-12-31";
  const rangeEndB = ruleB.valid_to ?? "9999-12-31";
  const rangeEnd = rangeEndA <= rangeEndB ? rangeEndA : rangeEndB;
  if (rangeStart > rangeEnd) {
    return false;
  }
  if (ruleA.recurrence === "alternate" && ruleB.recurrence === "alternate" &&
    Math.abs((dayNumber(monday(ruleA.anchor_week_start)) - dayNumber(monday(ruleB.anchor_week_start))) / 7) % 2 !== 0) {
    return false;
  }
  return hasMatchingDate(ruleA.recurrence === "alternate" ? ruleA : ruleB, rangeStart, rangeEnd);
}

function normalizeException(
  input: Record<string, unknown>,
  context: ChatStudentContext,
  existing: ChatExceptionContext | undefined,
): ChatExceptionInput {
  const exceptionDate = requiredDate(input["date"] ?? existing?.date, "Exception date");
  const ruleId = text(input["rule_id"]) ?? existing?.rule_id ?? null;
  if (ruleId === null || !context.timetable_rules.some((rule) => rule.id === ruleId)) {
    throw new Error("Choose an existing timetable rule for the exception.");
  }
  if (existing === undefined && text(input["action"]) === null) {
    throw new Error("Exception action is required.");
  }
  const action = enumValue(input["action"], ["cancel", "move", "extra", "room_change", "teacher_change"] as const,
    existing?.action ?? "cancel");
  const rawPayload = input["payload"];
  if (rawPayload !== undefined && !isRecord(rawPayload)) {
    throw new Error("Exception payload must be an object.");
  }
  const payloadInput = isRecord(rawPayload) ? rawPayload : {};
  const previousPayload = existing?.payload ?? {};
  const movedDate = optionalDate(payloadInput, "date", previousPayload.date ?? null) ?? undefined;
  const startTime = optionalTime(payloadInput, "start_time") ?? previousPayload.start_time;
  const endTime = optionalTime(payloadInput, "end_time") ?? previousPayload.end_time;
  const locationValue = text(payloadInput["location"]) ?? previousPayload.location;
  const teachers = Array.isArray(payloadInput["teachers"])
    ? strings(payloadInput["teachers"])
    : previousPayload.teachers;
  if ((startTime === undefined) !== (endTime === undefined)) {
    throw new Error("Exception time ranges need both start_time and end_time.");
  }
  if (startTime !== undefined && endTime !== undefined && endTime <= startTime) {
    throw new Error("Exception end_time must be after start_time.");
  }
  if (action === "move" && (movedDate === undefined || movedDate === exceptionDate)) {
    throw new Error("Moved classes need a different target date.");
  }
  if (action === "room_change" && locationValue === undefined) {
    throw new Error("Room changes need a location.");
  }
  if (action === "teacher_change" && teachers === undefined) {
    throw new Error("Teacher changes need a teacher list.");
  }
  const payload: ChatExceptionPayload = {
    ...(movedDate === undefined ? {} : { date: movedDate }),
    ...(startTime === undefined ? {} : { start_time: startTime }),
    ...(endTime === undefined ? {} : { end_time: endTime }),
    ...(locationValue === undefined ? {} : { location: locationValue }),
    ...(teachers === undefined ? {} : { teachers }),
  };
  const note = input["note"] === null ? null : text(input["note"]) ?? existing?.note ?? null;
  return { date: exceptionDate, rule_id: ruleId, action, payload, note, source: "chat" };
}

function normalizeCalendar(
  input: Record<string, unknown>,
  context: ChatStudentContext,
  existing: ChatCalendarContext | undefined,
): ChatCalendarInput {
  const type = enumValue(input["type"], ["holiday", "break", "exam", "event"] as const,
    existing?.type ?? "event");
  const title = text(input["title"]) ?? existing?.title ?? null;
  if (title === null) {
    throw new Error("Calendar event title is required.");
  }
  const startDate = requiredDate(input["start_date"] ?? existing?.start_date, "Calendar start_date");
  const scope = enumValue(input["scope"], ["full_period", "single_day", "single_slot"] as const,
    existing?.scope ?? "single_day");
  const endTbd = bool(input["end_tbd"], existing?.end_tbd ?? false);
  let endDate = optionalDate(input, "end_date", existing?.end_date ?? null);
  if (endDate !== null && endDate < startDate) {
    throw new Error("Calendar end_date cannot precede start_date.");
  }
  if (endTbd || scope !== "full_period") {
    endDate = null;
  }
  let scopeTarget: ChatCalendarScopeTarget | null = null;
  if (scope === "single_day") {
    scopeTarget = { date: startDate };
  }
  if (scope === "single_slot") {
    const rawTarget = input["scope_target"] ?? existing?.scope_target ?? {};
    if (!isRecord(rawTarget)) {
      throw new Error("Calendar scope_target must be an object.");
    }
    const requestedCodes = strings(rawTarget["subject_codes"], existing?.scope_target?.subject_codes ?? []);
    const knownCodes = new Map(context.subjects.map((subject) => [subject.code.toLowerCase(), subject.code]));
    if (requestedCodes.some((code) => !knownCodes.has(code.toLowerCase()))) {
      throw new Error("Calendar scope_target contains an unknown subject code.");
    }
    const subjectCodes = [...new Set(requestedCodes.map((code) => knownCodes.get(code.toLowerCase()) ?? code))];
    const startTime = optionalTime(rawTarget, "start_time");
    const endTime = optionalTime(rawTarget, "end_time");
    if ((startTime === undefined) !== (endTime === undefined)) {
      throw new Error("single_slot events need both start_time and end_time.");
    }
    if (startTime !== undefined && endTime !== undefined && endTime <= startTime) {
      throw new Error("single_slot end_time must be after start_time.");
    }
    if (subjectCodes.length === 0 && startTime === undefined) {
      throw new Error("single_slot events need subject_codes or a time range.");
    }
    scopeTarget = {
      date: startDate,
      ...(subjectCodes.length === 0 ? {} : { subject_codes: subjectCodes }),
      ...(startTime === undefined || endTime === undefined ? {} : { start_time: startTime, end_time: endTime }),
    };
  }
  return {
    type,
    title,
    start_date: startDate,
    end_date: endDate,
    end_tbd: scope === "full_period" && endTbd,
    suppress_classes: bool(input["suppress_classes"], existing?.suppress_classes ?? true),
    scope,
    scope_target: scopeTarget,
  };
}

function normalizeSubject(input: Record<string, unknown>, existing: ChatSubjectContext): ChatSubjectInput {
  const color = enumValue(input["color"], ["sky", "emerald", "amber", "violet", "rose", "cyan", "indigo", "lime"] as const,
    existing.color);
  const baselineHeld = integer(input["baseline_held"], existing.baseline_held);
  const baselineAttended = integer(input["baseline_attended"], existing.baseline_attended);
  const countsAs = integer(input["counts_as"], existing.counts_as);
  if (baselineHeld < 0 || baselineAttended < 0 || baselineAttended > baselineHeld) {
    throw new Error("baseline_attended must be between 0 and baseline_held.");
  }
  if (countsAs < 1) {
    throw new Error("counts_as must be at least 1.");
  }
  return {
    code: text(input["code"]) ?? existing.code,
    name: text(input["name"]) ?? existing.name,
    type: enumValue(input["type"], ["theory", "lab"] as const, existing.type),
    is_mandatory: bool(input["is_mandatory"], existing.is_mandatory),
    counts_as: countsAs,
    color,
    teachers: strings(input["teachers"], existing.teachers),
    baseline_held: baselineHeld,
    baseline_attended: baselineAttended,
  };
}

function normalizeRule(
  input: Record<string, unknown>,
  context: ChatStudentContext,
  existing: ChatRuleContext | undefined,
  ruleId: string | null,
): ChatRuleInput {
  const subjectId = text(input["subject_id"]) ?? existing?.subject_id ?? null;
  if (subjectId === null || !context.subjects.some((subject) => subject.id === subjectId)) {
    throw new Error("Choose an existing subject for the timetable rule.");
  }
  const validFrom = requiredDate(input["valid_from"] ?? existing?.valid_from ?? context.current_date, "valid_from");
  const validTo = optionalDate(input, "valid_to", existing?.valid_to ?? null);
  if (validTo !== null && validTo < validFrom) {
    throw new Error("valid_to cannot precede valid_from.");
  }
  const startTime = requiredTime(input["start_time"] ?? existing?.start_time, "Rule start_time");
  const endTime = requiredTime(input["end_time"] ?? existing?.end_time, "Rule end_time");
  if (endTime <= startTime) {
    throw new Error("Rule end_time must be after start_time.");
  }
  const dayOfWeek = integer(input["day_of_week"], existing?.day_of_week ?? 0);
  if (dayOfWeek < 1 || dayOfWeek > 5) {
    throw new Error("day_of_week must be between Monday (1) and Friday (5).");
  }
  const anchorWeekStart = monday(requiredDate(
    input["anchor_week_start"] ?? existing?.anchor_week_start ?? monday(validFrom),
    "anchor_week_start",
  ));
  const location = input["location"] === undefined ? existing?.location ?? "" : input["location"];
  if (typeof location !== "string") {
    throw new Error("Rule location must be text.");
  }
  const normalized: ChatRuleInput = {
    subject_id: subjectId,
    day_of_week: dayOfWeek,
    start_time: startTime,
    end_time: endTime,
    location: location.trim(),
    teachers: strings(input["teachers"], existing?.teachers ?? []),
    recurrence: enumValue(input["recurrence"], ["every_week", "alternate"] as const,
      existing?.recurrence ?? "every_week"),
    anchor_week_start: anchorWeekStart,
    valid_from: validFrom,
    valid_to: validTo,
  };
  const conflict = context.timetable_rules.find((rule) => rule.id !== ruleId && rulesOverlap(normalized, rule));
  if (conflict !== undefined) {
    throw new Error(`Timetable rule overlaps ${conflict.start_time}-${conflict.end_time} on weekday ${conflict.day_of_week}.`);
  }
  return normalized;
}

function normalizeAttendance(
  action: Record<string, unknown>,
  input: Record<string, unknown>,
  context: ChatStudentContext,
): ChatAction {
  let instanceId = targetId(action, input, "instance_id");
  if (instanceId === null) {
    const requestedDate = optionalDate(input, "date", null);
    const requestedTime = optionalTime(input, "start_time") ?? null;
    const requestedCode = text(input["subject_code"])?.toLowerCase();
    if (requestedDate === null && requestedTime === null && requestedCode === undefined) {
      throw new Error("Provide a subject_code, date, or start_time to identify the class.");
    }
    const matches = context.class_instances.filter((instance) => {
      const subject = context.subjects.find((item) => item.id === instance.subject_id);
      return (requestedDate === null || instance.date === requestedDate) &&
        (requestedTime === null || instance.start_time.startsWith(requestedTime)) &&
        (requestedCode === undefined || subject?.code.toLowerCase() === requestedCode);
    });
    if (matches.length !== 1) {
      throw new Error(matches.length === 0
        ? "No class matches that subject/date/time."
        : "More than one class matches; provide the instance_id.");
    }
    instanceId = matches[0]?.id ?? null;
  }
  const instance = context.class_instances.find((item) => item.id === instanceId);
  if (instance === undefined) {
    throw new Error("The class instance no longer exists.");
  }
  const status = text(input["status"] ?? action["status"]);
  if (status !== "present" && status !== "absent" && status !== "proxy" && status !== "cancelled") {
    throw new Error("Attendance status must be present, absent, proxy, or cancelled.");
  }
  if (instance.status === status) {
    throw new Error(`That class is already marked ${status}.`);
  }
  if (instance.status === "cancelled" && status !== "cancelled") {
    throw new Error("A cancelled class cannot be marked as attendance.");
  }
  return { type: "mark_attendance", instance_id: instance.id, status };
}

function normalizeAction(raw: unknown, context: ChatStudentContext): ChatAction {
  if (!isRecord(raw)) {
    throw new Error("Action must be an object.");
  }
  const actionType = text(raw["type"]);
  const input = inputRecord(raw);
  switch (actionType) {
    case "mark_attendance":
      return normalizeAttendance(raw, input, context);
    case "create_exception":
      return { type: actionType, input: normalizeException(input, context, undefined) };
    case "update_exception": {
      const id = targetId(raw, input, "exception_id");
      const existing = context.exceptions.find((item) => item.id === id);
      if (existing === undefined) {
        throw new Error("The exception no longer exists.");
      }
      return { type: actionType, exception_id: existing.id, input: normalizeException(input, context, existing) };
    }
    case "delete_exception": {
      const id = targetId(raw, input, "exception_id");
      if (id === null || !context.exceptions.some((item) => item.id === id)) {
        throw new Error("The exception no longer exists.");
      }
      return { type: actionType, exception_id: id };
    }
    case "create_calendar_event":
      return { type: actionType, input: normalizeCalendar(input, context, undefined) };
    case "update_calendar_event": {
      const id = targetId(raw, input, "event_id");
      const existing = context.calendar_events.find((item) => item.id === id);
      if (existing === undefined) {
        throw new Error("The calendar event no longer exists.");
      }
      return { type: actionType, event_id: existing.id, input: normalizeCalendar(input, context, existing) };
    }
    case "update_subject": {
      const id = targetId(raw, input, "subject_id");
      const existing = context.subjects.find((item) => item.id === id);
      if (existing === undefined) {
        throw new Error("The subject no longer exists.");
      }
      return { type: actionType, subject_id: existing.id, input: normalizeSubject(input, existing) };
    }
    case "create_timetable_rule":
      return { type: actionType, input: normalizeRule(input, context, undefined, null) };
    case "update_timetable_rule": {
      const id = targetId(raw, input, "rule_id");
      const existing = context.timetable_rules.find((item) => item.id === id);
      if (existing === undefined) {
        throw new Error("The timetable rule no longer exists.");
      }
      return { type: actionType, rule_id: existing.id, input: normalizeRule(input, context, existing, existing.id) };
    }
    default:
      throw new Error("Unsupported or missing action type.");
  }
}

export function normalizeChatProposal(raw: unknown, context: ChatStudentContext): ChatProposal {
  if (!isRecord(raw)) {
    return { summary: "No valid changes found.", actions: [], warnings: ["AI returned an invalid proposal."] };
  }
  const rawActions = Array.isArray(raw["actions"]) ? raw["actions"] : [];
  const actions: Array<ChatAction> = [];
  const warnings = strings(raw["warnings"]).slice(0, 20);
  if (!Array.isArray(raw["actions"])) {
    warnings.push("AI did not return an actions array.");
  }
  if (rawActions.length > 25) {
    warnings.push("Only the first 25 actions were kept.");
  }
  let effectiveRules = [...context.timetable_rules];
  const attendanceTargets = new Set<string>();
  rawActions.slice(0, 25).forEach((action, index) => {
    try {
      const normalized = normalizeAction(action, context);
      if (normalized.type === "mark_attendance") {
        if (attendanceTargets.has(normalized.instance_id)) {
          throw new Error("Conflicting attendance actions target the same class.");
        }
        attendanceTargets.add(normalized.instance_id);
      }
      if (normalized.type === "create_timetable_rule" || normalized.type === "update_timetable_rule") {
        const ruleId = normalized.type === "update_timetable_rule" ? normalized.rule_id : null;
        const conflict = effectiveRules.find((rule) => rule.id !== ruleId && rulesOverlap(normalized.input, rule));
        if (conflict !== undefined) {
          throw new Error(`Timetable rule overlaps another proposed rule on weekday ${conflict.day_of_week}.`);
        }
        effectiveRules = normalized.type === "create_timetable_rule"
          ? [...effectiveRules, { ...normalized.input, id: `proposed-${index}` }]
          : effectiveRules.map((rule) => rule.id === ruleId ? { ...normalized.input, id: rule.id } : rule);
      }
      actions.push(normalized);
    } catch (error) {
      warnings.push(`Action ${index + 1}: ${error instanceof Error ? error.message : "Invalid action."}`);
    }
  });
  const summary = text(raw["summary"]) ??
    (actions.length > 0 ? `${actions.length} proposed change${actions.length === 1 ? "" : "s"}.` : "No valid changes found.");
  return { summary: summary.slice(0, 500), actions, warnings: [...new Set(warnings)].slice(0, 25) };
}

export function isChatProposal(value: unknown): value is ChatProposal {
  return isRecord(value) && typeof value["summary"] === "string" && Array.isArray(value["actions"]) &&
    value["actions"].every((action) => isRecord(action) && typeof action["type"] === "string" &&
      ACTION_TYPES.has(action["type"])) && Array.isArray(value["warnings"]) &&
    value["warnings"].every((warning) => typeof warning === "string");
}

export function isChatStudentContext(value: unknown): value is ChatStudentContext {
  return isRecord(value) && date(value["current_date"]) !== null &&
    ["subjects", "timetable_rules", "class_instances", "calendar_events", "exceptions"]
      .every((key) => Array.isArray(value[key]));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Content-Type": "application/json",
    },
  });
}

function providerError(error: unknown): Response {
  const status = isRecord(error) && typeof error["status"] === "number" ? error["status"] : 500;
  const safeStatus = [402, 429, 500, 502, 503].includes(status) ? status : 500;
  const message = error instanceof Error ? error.message : "Could not generate a proposal. Retry or edit your request.";
  return jsonResponse({ error: message, retryable: safeStatus === 429 || safeStatus >= 500 }, safeStatus);
}

export async function handleChatEditRequest(
  request: Request,
  dependencies: ChatEditDependencies,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return jsonResponse("ok");
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  let user: { readonly id: string } | null = null;
  try {
    user = await dependencies.authenticate(request.headers.get("Authorization"));
  } catch {
    user = null;
  }
  if (user === null) {
    return jsonResponse({ error: "Invalid or expired session. Sign in again." }, 401);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }
  if (!isRecord(body)) {
    return jsonResponse({ error: "Request body must be an object." }, 400);
  }
  const prompt = text(body["prompt"]);
  if (prompt === null || prompt.length > 4000) {
    return jsonResponse({ error: "Prompt must contain 1-4000 characters." }, 400);
  }
  if (!isChatStudentContext(body["context"])) {
    return jsonResponse({ error: "Student context is missing or has an invalid current_date." }, 400);
  }
  const context = body["context"];
  try {
    if (await dependencies.consumeRateLimit(user.id) !== true) {
      return jsonResponse({ error: "Rate limit exceeded. Try again later.", retryable: true }, 429);
    }
  } catch {
    return jsonResponse({ error: "Rate-limit tracking is unavailable. Retry after configuration." }, 503);
  }
  let proposal: ChatProposal;
  try {
    proposal = normalizeChatProposal(await dependencies.generateProposal(prompt, context), context);
  } catch (error) {
    return providerError(error);
  }
  if (proposal.actions.length === 0) {
    return jsonResponse({
      error: "No unambiguous changes found. Edit your request and retry.",
      warnings: proposal.warnings,
      retryable: false,
    }, 422);
  }
  try {
    return jsonResponse(await dependencies.savePendingChange(user.id, proposal), 200);
  } catch {
    return jsonResponse({ error: "Could not save the proposal. Apply the pending_changes SQL and retry." }, 500);
  }
}
