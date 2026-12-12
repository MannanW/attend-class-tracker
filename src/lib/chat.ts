import { FunctionsError, FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js";
import { z } from "zod";

import type {
  ChatAction,
  ChatCalendarInput,
  ChatExceptionInput,
  ChatStudentContext,
  PendingChange,
} from "../../supabase/functions/_shared/chat-edit";
import { normalizeChatProposal } from "../../supabase/functions/_shared/chat-edit";
import type { AttendBackend } from "./attend-repository";
import {
  createTimetableRuleAndSync,
  PendingChangeSchema,
  syncWindowInstances,
  updateTimetableRuleAndSync,
} from "./attend-repository";
import type {
  CalendarEvent,
  CalendarEventMutationInput,
  ClassInstance,
  Exception,
  ExceptionMutationInput,
  SubjectWithTeachers,
  TimetableRule,
  TimetableRuleMutationInput,
} from "./domain";
import { SubjectColorSchema } from "./domain";
import type { KolkataNowParts } from "./kolkata-date";
import { formatWeekdayName } from "./kolkata-date";
import { getSupabaseBrowserClient } from "./supabase/client";

const ChatFunctionErrorSchema = z.object({
  error: z.string(),
  warnings: z.array(z.string()).default([]),
});

async function functionError(error: FunctionsError, response: Response | undefined): Promise<Error> {
  if (error instanceof FunctionsHttpError) {
    if (response === undefined) {
      return error;
    }
    let message: string;
    let warnings: ReadonlyArray<string> = [];
    try {
      const body = ChatFunctionErrorSchema.parse(await response.clone().json());
      message = body.error;
      warnings = body.warnings;
    } catch {
      message = error.message;
    }
    const prefix = response.status === 401
      ? "Your session expired. Sign in again. "
      : response.status === 429 ? "Chat is temporarily rate limited. " : "";
    return new Error([prefix + message, ...warnings].join(" "));
  }
  if (error instanceof FunctionsFetchError) {
    return new Error("Network unavailable. Check your connection and retry.");
  }
  return error instanceof Error ? error : new Error("Chat request failed. Retry or edit your request.");
}

export async function requestChatProposal(
  prompt: string,
  context: ChatStudentContext,
): Promise<PendingChange> {
  const client = getSupabaseBrowserClient();
  if (client === null) {
    throw new Error("Supabase is not configured.");
  }
  const result = await client.functions.invoke<PendingChange>("chat-edit", {
    body: { prompt, context },
  });
  const error: unknown = result.error;
  if (error !== null) {
    if (error instanceof FunctionsError) {
      throw await functionError(error, result.response);
    }
    throw new Error("Chat request failed. Retry or edit your request.");
  }
  return PendingChangeSchema.parse(result.data);
}

export function buildChatContext(params: {
  readonly currentDate: string;
  readonly subjects: ReadonlyArray<SubjectWithTeachers>;
  readonly timetableRules: ReadonlyArray<TimetableRule>;
  readonly classInstances: ReadonlyArray<ClassInstance>;
  readonly calendarEvents: ReadonlyArray<CalendarEvent>;
  readonly exceptions: ReadonlyArray<Exception>;
}): ChatStudentContext {
  return {
    current_date: params.currentDate,
    subjects: params.subjects.map((subject) => ({
      id: subject.id,
      code: subject.code,
      name: subject.name,
      type: subject.type,
      is_mandatory: subject.is_mandatory,
      counts_as: subject.counts_as,
      color: SubjectColorSchema.parse(subject.color),
      teachers: subject.teachers.map((teacher) => teacher.name),
      baseline_held: subject.baseline_held,
      baseline_attended: subject.baseline_attended,
    })),
    timetable_rules: params.timetableRules.map((rule) => ({
      id: rule.id,
      subject_id: rule.subject_id,
      day_of_week: rule.day_of_week,
      start_time: rule.start_time,
      end_time: rule.end_time,
      location: rule.location,
      teachers: [...rule.teachers],
      recurrence: rule.recurrence,
      anchor_week_start: rule.anchor_week_start,
      valid_from: rule.valid_from,
      valid_to: rule.valid_to,
    })),
    class_instances: params.classInstances.map((instance) => ({
      id: instance.id,
      rule_id: instance.rule_id,
      subject_id: instance.subject_id,
      date: instance.date,
      start_time: instance.start_time,
      end_time: instance.end_time,
      status: instance.status,
    })),
    calendar_events: params.calendarEvents.map((event) => ({
      id: event.id,
      type: event.type,
      title: event.title,
      start_date: event.start_date,
      end_date: event.end_date,
      end_tbd: event.end_tbd,
      suppress_classes: event.suppress_classes,
      scope: event.scope,
      scope_target: event.scope_target,
    })),
    exceptions: params.exceptions.map((exception) => ({
      id: exception.id,
      date: exception.date,
      rule_id: exception.rule_id,
      action: exception.action,
      payload: exception.payload,
      note: exception.note,
      source: exception.source,
    })),
  };
}

function exceptionInput(input: ChatExceptionInput): ExceptionMutationInput {
  const teachers = input.payload.teachers;
  return {
    ...input,
    payload: {
      date: input.payload.date,
      start_time: input.payload.start_time,
      end_time: input.payload.end_time,
      location: input.payload.location,
      teachers: teachers === undefined ? undefined : [...teachers],
    },
  };
}

function calendarInput(input: ChatCalendarInput): CalendarEventMutationInput {
  const target = input.scope_target;
  return {
    ...input,
    scope_target: target === null ? null : {
      date: target.date,
      subject_codes: target.subject_codes === undefined ? undefined : [...target.subject_codes],
      start_time: target.start_time,
      end_time: target.end_time,
    },
  };
}

function ruleAuditData(input: TimetableRuleMutationInput): TimetableRuleMutationInput {
  return {
    subject_id: input.subject_id,
    day_of_week: input.day_of_week,
    start_time: input.start_time,
    end_time: input.end_time,
    location: input.location,
    teachers: [...input.teachers],
    recurrence: input.recurrence,
    anchor_week_start: input.anchor_week_start,
    valid_from: input.valid_from,
    valid_to: input.valid_to,
  };
}

export async function applyChatProposal(params: {
  readonly backend: AttendBackend;
  readonly userId: string;
  readonly pending: PendingChange;
  readonly context: ChatStudentContext;
  readonly semStart: string;
  readonly semEnd: string | null;
  readonly nowParts: KolkataNowParts;
}): Promise<void> {
  const savedProposals = await params.backend.listPendingChanges(params.userId);
  if (!savedProposals.some((proposal) => proposal.id === params.pending.id)) {
    throw new Error("This proposal was already resolved. Refresh and generate a fresh one.");
  }
  const validated = normalizeChatProposal(params.pending.proposal, params.context);
  if (validated.actions.length !== params.pending.proposal.actions.length) {
    throw new Error("Your schedule changed since this proposal was created. Discard it and generate a fresh one.");
  }
  let attempted = false;
  let completed = 0;
  try {
    const applyNext = async (index: number): Promise<void> => {
      const action = validated.actions[index];
      if (action === undefined) {
        return;
      }
      attempted = true;
      switch (action.type) {
        case "mark_attendance": {
          const previous = params.context.class_instances.find((instance) => instance.id === action.instance_id);
          if (previous === undefined) {
            throw new Error("Class instance not found.");
          }
          const updated = await params.backend.updateInstanceStatus(
            params.userId,
            action.instance_id,
            action.status,
          );
          await params.backend.writeAuditLog(params.userId, "class_instances", updated.id,
            { status: previous.status }, { status: updated.status }, "chat");
          break;
        }
        case "create_exception":
          await params.backend.createException(params.userId, exceptionInput(action.input), "chat");
          break;
        case "update_exception":
          await params.backend.updateException(params.userId, action.exception_id, exceptionInput(action.input), "chat");
          break;
        case "delete_exception":
          await params.backend.deleteException(params.userId, action.exception_id, "chat");
          break;
        case "create_calendar_event":
          await params.backend.createCalendarEvent(params.userId, calendarInput(action.input), "chat");
          break;
        case "update_calendar_event":
          await params.backend.updateCalendarEvent(params.userId, action.event_id, calendarInput(action.input), "chat");
          break;
        case "update_subject":
          await params.backend.updateSubject(params.userId, action.subject_id, action.input, "chat");
          break;
        case "create_timetable_rule": {
          const created = await createTimetableRuleAndSync(params.backend, {
            userId: params.userId,
            input: action.input,
            semStart: params.semStart,
            semEnd: params.semEnd,
            nowParts: params.nowParts,
          });
          await params.backend.writeAuditLog(params.userId, "timetable_rules", created.id,
            null, ruleAuditData(created), "chat");
          break;
        }
        case "update_timetable_rule": {
          const previous = params.context.timetable_rules.find((rule) => rule.id === action.rule_id);
          if (previous === undefined) {
            throw new Error("Timetable rule not found.");
          }
          const updated = await updateTimetableRuleAndSync(params.backend, {
            userId: params.userId,
            ruleId: action.rule_id,
            input: action.input,
            semStart: params.semStart,
            semEnd: params.semEnd,
            nowParts: params.nowParts,
          });
          await params.backend.writeAuditLog(params.userId, "timetable_rules", updated.id,
            ruleAuditData(previous), ruleAuditData(updated), "chat");
          break;
        }
      }
      completed += 1;
      await applyNext(index + 1);
    };
    await applyNext(0);
    await syncWindowInstances(params.backend, {
      userId: params.userId,
      semStart: params.semStart,
      semEnd: params.semEnd,
      todayKolkata: params.nowParts.date,
      nowParts: params.nowParts,
      refreshAfterPending: true,
    });
    await params.backend.deletePendingChange(params.userId, params.pending.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown apply error.";
    let cleanupFailed = false;
    if (attempted) {
      try {
        await params.backend.deletePendingChange(params.userId, params.pending.id);
      } catch {
        cleanupFailed = true;
      }
    }
    const recovery = attempted
      ? cleanupFailed
        ? "Do not confirm this proposal again. Discard it, review Audit History, and generate a fresh proposal for remaining changes."
        : "The proposal was cleared to prevent duplicate writes. Review Audit History and generate a fresh proposal for remaining changes."
      : "No actions were started. Discard this proposal and generate a fresh one.";
    throw new Error(`Stopped after ${completed} of ${validated.actions.length} actions fully completed. Writes from completed or interrupted steps may already exist. ${recovery} ${message}`, { cause: error });
  }
}

export async function discardChatProposal(
  backend: AttendBackend,
  userId: string,
  pendingId: string,
): Promise<void> {
  await backend.deletePendingChange(userId, pendingId);
}

export function formatChatAction(action: ChatAction, context: ChatStudentContext): string {
  switch (action.type) {
    case "mark_attendance": {
      const instance = context.class_instances.find((item) => item.id === action.instance_id);
      const subject = context.subjects.find((item) => item.id === instance?.subject_id);
      return `Mark ${subject?.code ?? "class"} ${instance?.date ?? "unknown date"} ${instance?.start_time.slice(0, 5) ?? "unknown time"} as ${action.status}.`;
    }
    case "create_exception":
      return `Create a ${action.input.action} exception on ${action.input.date}.`;
    case "update_exception":
      return `Update exception to ${action.input.action} on ${action.input.date}.`;
    case "delete_exception":
      return "Delete the selected schedule exception.";
    case "create_calendar_event":
      return `Create ${action.input.type} "${action.input.title}" from ${action.input.start_date}.`;
    case "update_calendar_event":
      return `Update calendar event "${action.input.title}".`;
    case "update_subject":
      return `Update ${action.input.code}; baseline ${action.input.baseline_attended}/${action.input.baseline_held}.`;
    case "create_timetable_rule":
      return `Add ${formatWeekdayName(action.input.day_of_week)} ${action.input.start_time}-${action.input.end_time}.`;
    case "update_timetable_rule":
      return `Change rule to ${formatWeekdayName(action.input.day_of_week)} ${action.input.start_time}-${action.input.end_time}.`;
    default:
      return "Review the proposed change.";
  }
}
