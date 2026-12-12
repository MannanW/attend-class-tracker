import type { QueryClient, UseMutationResult, UseQueryResult } from "@tanstack/react-query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import type { AttendBackend } from "./attend-repository";
import {
  changeSectionWithBaselines,
  createSupabaseAttendBackend,
  createTimetableRuleAndSync,
  deleteTimetableRuleAndCleanup,
  syncWindowInstances,
  undoAuditEntry,
  updateTimetableRuleAndSync,
} from "./attend-repository";
import type {
  AttendanceStatus,
  ClassInstance,
  SubjectMutationInput,
  SubjectWithTeachers,
  TimetableRule,
  TimetableRuleMutationInput,
  CalendarEvent,
  CalendarEventMutationInput,
  Exception,
  ExceptionMutationInput,
  AuditLogEntry,
  Profile,
} from "./domain";
import { getKolkataNowParts } from "./kolkata-date";
import { getSupabaseBrowserClient } from "./supabase/client";

export function getRequiredBackend(): AttendBackend {
  const client = getSupabaseBrowserClient();
  if (client === null) {
    throw new Error("Supabase environment variables are not configured.");
  }
  return createSupabaseAttendBackend(client);
}

type WindowMutationSchedule = {
  readonly userId: string | undefined;
  readonly semStart: string | null;
  readonly semEnd: string | null;
};

async function syncAfterMutation(
  queryClient: QueryClient,
  schedule: WindowMutationSchedule | undefined,
): Promise<void> {
  if (schedule?.userId === undefined || schedule.semStart === null) { return; }
  const nowParts = getKolkataNowParts();
  await syncWindowInstances(getRequiredBackend(), {
    userId: schedule.userId,
    semStart: schedule.semStart,
    semEnd: schedule.semEnd,
    todayKolkata: nowParts.date,
    nowParts,
    refreshAfterPending: true,
  });
  await queryClient.invalidateQueries({ queryKey: ["class_instances", schedule.userId] });
}

export function useSubjectsQuery(
  userId: string | undefined,
): UseQueryResult<ReadonlyArray<SubjectWithTeachers>> {
  return useQuery({
    queryKey: ["subjects", userId],
    enabled: userId !== undefined,
    queryFn: () => {
      if (userId === undefined) {
        return Promise.resolve([]);
      }
      return getRequiredBackend().listSubjectsWithTeachers(userId);
    },
  });
}

export function useTimetableRulesQuery(
  userId: string | undefined,
): UseQueryResult<ReadonlyArray<TimetableRule>> {
  return useQuery({
    queryKey: ["timetable_rules", userId],
    enabled: userId !== undefined,
    queryFn: () => {
      if (userId === undefined) {
        return Promise.resolve([]);
      }
      return getRequiredBackend().listTimetableRules(userId);
    },
  });
}

export function useClassInstancesQuery(
  userId: string | undefined,
): UseQueryResult<ReadonlyArray<ClassInstance>> {
  return useQuery({
    queryKey: ["class_instances", userId],
    enabled: userId !== undefined,
    queryFn: () => {
      if (userId === undefined) {
        return Promise.resolve([]);
      }
      return getRequiredBackend().listClassInstances(userId);
    },
  });
}

export function useWindowSyncOnOpen(params: {
  readonly userId: string | undefined;
  readonly semStart: string | null;
  readonly semEnd: string | null;
  readonly enabled: boolean;
}): void {
  const queryClient = useQueryClient();
  const syncedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!params.enabled || params.userId === undefined || params.semStart === null) {
      return;
    }
    const nowParts = getKolkataNowParts();
    const todayKolkata = nowParts.date;
    const key = `${params.userId}:${todayKolkata}:${params.semStart}:${params.semEnd ?? "none"}`;
    if (syncedKeyRef.current === key) {
      return;
    }
    syncedKeyRef.current = key;

    const backend = getRequiredBackend();
    const userId = params.userId;
    const semStart = params.semStart;
    const semEnd = params.semEnd;

    const run = async (): Promise<void> => {
      await syncWindowInstances(backend, {
        userId,
        semStart,
        semEnd,
        todayKolkata,
        nowParts,
      });
      await queryClient.invalidateQueries({ queryKey: ["class_instances", userId] });
    };
    void run();
  }, [params.enabled, params.semEnd, params.semStart, params.userId, queryClient]);
}

export function useCreateSubjectMutation(
  userId: string | undefined,
): UseMutationResult<SubjectWithTeachers, Error, SubjectMutationInput> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SubjectMutationInput) => {
      if (userId === undefined) {
        return Promise.reject(new Error("Sign in required."));
      }
      return getRequiredBackend().createSubject(userId, input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["subjects", userId] });
    },
  });
}

export function useUpdateSubjectMutation(
  userId: string | undefined,
): UseMutationResult<
  SubjectWithTeachers,
  Error,
  { readonly subjectId: string; readonly input: SubjectMutationInput }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars) => {
      if (userId === undefined) {
        return Promise.reject(new Error("Sign in required."));
      }
      return getRequiredBackend().updateSubject(userId, vars.subjectId, vars.input);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["subjects", userId] }),
        queryClient.invalidateQueries({ queryKey: ["class_instances", userId] }),
      ]);
    },
  });
}

export function useDeleteSubjectMutation(
  userId: string | undefined,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (subjectId: string) => {
      if (userId === undefined) {
        throw new Error("Sign in required.");
      }
      await getRequiredBackend().deleteSubject(userId, subjectId);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["subjects", userId] }),
        queryClient.invalidateQueries({ queryKey: ["timetable_rules", userId] }),
        queryClient.invalidateQueries({ queryKey: ["class_instances", userId] }),
      ]);
    },
  });
}

export function useCreateTimetableRuleMutation(params: {
  readonly userId: string | undefined;
  readonly semStart: string | null;
  readonly semEnd: string | null;
}): UseMutationResult<TimetableRule, Error, TimetableRuleMutationInput> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TimetableRuleMutationInput) => {
      if (params.userId === undefined || params.semStart === null) {
        return Promise.reject(new Error("Complete onboarding before adding timetable rules."));
      }
      return createTimetableRuleAndSync(getRequiredBackend(), {
        userId: params.userId,
        input,
        semStart: params.semStart,
        semEnd: params.semEnd,
        nowParts: getKolkataNowParts(),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["timetable_rules", params.userId] }),
        queryClient.invalidateQueries({ queryKey: ["class_instances", params.userId] }),
      ]);
    },
  });
}

export function useUpdateTimetableRuleMutation(params: {
  readonly userId: string | undefined;
  readonly semStart: string | null;
  readonly semEnd: string | null;
}): UseMutationResult<
  TimetableRule,
  Error,
  { readonly ruleId: string; readonly input: TimetableRuleMutationInput }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars) => {
      if (params.userId === undefined || params.semStart === null) {
        return Promise.reject(new Error("Complete onboarding before updating timetable rules."));
      }
      return updateTimetableRuleAndSync(getRequiredBackend(), {
        userId: params.userId,
        ruleId: vars.ruleId,
        input: vars.input,
        semStart: params.semStart,
        semEnd: params.semEnd,
        nowParts: getKolkataNowParts(),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["timetable_rules", params.userId] }),
        queryClient.invalidateQueries({ queryKey: ["class_instances", params.userId] }),
      ]);
    },
  });
}

export function useDeleteTimetableRuleMutation(
  userId: string | undefined,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ruleId: string) => {
      if (userId === undefined) {
        throw new Error("Sign in required.");
      }
      await deleteTimetableRuleAndCleanup(getRequiredBackend(), {
        userId,
        ruleId,
        nowParts: getKolkataNowParts(),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["timetable_rules", userId] }),
        queryClient.invalidateQueries({ queryKey: ["class_instances", userId] }),
      ]);
    },
  });
}

export function useMarkAttendanceMutation(
  userId: string | undefined,
): UseMutationResult<
  ClassInstance,
  Error,
  { readonly instanceId: string; readonly status: AttendanceStatus }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars) => {
      if (userId === undefined) {
        return Promise.reject(new Error("Sign in required."));
      }
      return getRequiredBackend().updateInstanceStatus(userId, vars.instanceId, vars.status);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["class_instances", userId] });
    },
  });
}


export function useCalendarEventsQuery(
  userId: string | undefined,
): UseQueryResult<ReadonlyArray<CalendarEvent>> {
  return useQuery({
    queryKey: ["calendar_events", userId],
    enabled: userId !== undefined,
    queryFn: () => {
      if (userId === undefined) {
        return Promise.resolve([]);
      }
      return getRequiredBackend().listCalendarEvents(userId);
    },
  });
}

export function useCreateCalendarEventMutation(
  userId: string | undefined,
  schedule?: WindowMutationSchedule,
): UseMutationResult<CalendarEvent, Error, CalendarEventMutationInput> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CalendarEventMutationInput) => {
      if (userId === undefined) {
        return Promise.reject(new Error("Sign in required."));
      }
      return getRequiredBackend().createCalendarEvent(userId, input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["calendar_events", userId] });
      await syncAfterMutation(queryClient, schedule);
    },
  });
}

export function useUpdateCalendarEventMutation(
  userId: string | undefined,
  schedule?: WindowMutationSchedule,
): UseMutationResult<CalendarEvent, Error, { readonly eventId: string; readonly input: CalendarEventMutationInput }> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars) => {
      if (userId === undefined) {
        return Promise.reject(new Error("Sign in required."));
      }
      return getRequiredBackend().updateCalendarEvent(userId, vars.eventId, vars.input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["calendar_events", userId] });
      await syncAfterMutation(queryClient, schedule);
    },
  });
}

export function useDeleteCalendarEventMutation(
  userId: string | undefined,
  schedule?: WindowMutationSchedule,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (eventId: string) => {
      if (userId === undefined) {
        throw new Error("Sign in required.");
      }
      await getRequiredBackend().deleteCalendarEvent(userId, eventId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["calendar_events", userId] });
      await syncAfterMutation(queryClient, schedule);
    },
  });
}


export function useExceptionsQuery(
  userId: string | undefined,
): UseQueryResult<ReadonlyArray<Exception>> {
  return useQuery({
    queryKey: ["exceptions", userId],
    enabled: userId !== undefined,
    queryFn: () => {
      if (userId === undefined) { return Promise.resolve([]); }
      return getRequiredBackend().listExceptions(userId);
    },
  });
}

export function useCreateExceptionMutation(
  userId: string | undefined,
  schedule?: WindowMutationSchedule,
): UseMutationResult<Exception, Error, ExceptionMutationInput> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => {
      if (userId === undefined) { return Promise.reject(new Error("Sign in required.")); }
      return getRequiredBackend().createException(userId, input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["exceptions", userId] });
      await syncAfterMutation(queryClient, schedule);
    },
  });
}

export function useUpdateExceptionMutation(
  userId: string | undefined,
  schedule?: WindowMutationSchedule,
): UseMutationResult<Exception, Error, { readonly exceptionId: string; readonly input: ExceptionMutationInput }> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ exceptionId, input }) => {
      if (userId === undefined) { return Promise.reject(new Error("Sign in required.")); }
      return getRequiredBackend().updateException(userId, exceptionId, input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["exceptions", userId] });
      await syncAfterMutation(queryClient, schedule);
    },
  });
}

export function useDeleteExceptionMutation(
  userId: string | undefined,
  schedule?: WindowMutationSchedule,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (exceptionId) => {
      if (userId === undefined) { throw new Error("Sign in required."); }
      await getRequiredBackend().deleteException(userId, exceptionId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["exceptions", userId] });
      await syncAfterMutation(queryClient, schedule);
    },
  });
}

export function useAuditLogQuery(
  userId: string | undefined,
): UseQueryResult<ReadonlyArray<AuditLogEntry>> {
  return useQuery({
    queryKey: ["audit_log", userId],
    enabled: userId !== undefined,
    queryFn: () => {
      if (userId === undefined) { return Promise.resolve([]); }
      return getRequiredBackend().listAuditLog(userId);
    },
  });
}

export function useUndoAuditMutation(
  userId: string | undefined,
  schedule?: WindowMutationSchedule,
): UseMutationResult<void, Error, AuditLogEntry> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (entry) => {
      if (userId === undefined) { throw new Error("Sign in required."); }
      await undoAuditEntry(getRequiredBackend(), userId, entry);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["audit_log", userId] }),
        queryClient.invalidateQueries({ queryKey: ["calendar_events", userId] }),
        queryClient.invalidateQueries({ queryKey: ["exceptions", userId] }),
        queryClient.invalidateQueries({ queryKey: ["subjects", userId] }),
      ]);
      await syncAfterMutation(queryClient, schedule);
    },
  });
}

export function useChangeSectionMutation(
  userId: string | undefined,
  username: string | undefined,
): UseMutationResult<Profile, Error, { readonly section: string; readonly trackingStartDate: string }> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => {
      if (userId === undefined || username === undefined) { return Promise.reject(new Error("Sign in required.")); }
      return changeSectionWithBaselines(getRequiredBackend(), {
        userId,
        username,
        section: input.section,
        trackingStartDate: input.trackingStartDate,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["subjects", userId] }),
        queryClient.invalidateQueries({ queryKey: ["class_instances", userId] }),
        queryClient.invalidateQueries({ queryKey: ["audit_log", userId] }),
      ]);
    },
  });
}
