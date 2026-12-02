import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type {
  AttendanceStatus,
  ClassInstance,
  NewClassInstance,
  OnboardingInput,
  Profile,
  Subject,
  SubjectMutationInput,
  SubjectTeacher,
  SubjectWithTeachers,
  TimetableRule,
  TimetableRuleMutationInput,
} from "./domain";
import {
  ClassInstanceSchema,
  ProfileSchema,
  SubjectSchema,
  SubjectTeacherSchema,
  TimetableRuleSchema,
} from "./domain";
import type { KolkataNowParts } from "./kolkata-date";
import { normalizeTimeString } from "./kolkata-date";
import {
  findOverlappingRule,
  isFuturePendingInstance,
  planWindowInstances,
  validateRuleScheduleInput,
} from "./timetable";

export interface AttendDataBackend {
  getProfile(userId: string): Promise<Profile | null>;
  saveOnboarding(
    userId: string,
    username: string,
    input: OnboardingInput,
  ): Promise<Profile>;
  listSubjectsWithTeachers(userId: string): Promise<ReadonlyArray<SubjectWithTeachers>>;
  createSubject(userId: string, input: SubjectMutationInput): Promise<SubjectWithTeachers>;
  updateSubject(
    userId: string,
    subjectId: string,
    input: SubjectMutationInput,
  ): Promise<SubjectWithTeachers>;
  deleteSubject(userId: string, subjectId: string): Promise<void>;
  listTimetableRules(userId: string): Promise<ReadonlyArray<TimetableRule>>;
  insertTimetableRule(userId: string, input: TimetableRuleMutationInput): Promise<TimetableRule>;
  updateTimetableRule(
    userId: string,
    ruleId: string,
    input: TimetableRuleMutationInput,
  ): Promise<TimetableRule>;
  deleteTimetableRule(userId: string, ruleId: string): Promise<void>;
  listClassInstances(userId: string): Promise<ReadonlyArray<ClassInstance>>;
  listInstancesForRule(userId: string, ruleId: string): Promise<ReadonlyArray<ClassInstance>>;
  upsertInstancesIgnoreDuplicates(instances: ReadonlyArray<NewClassInstance>): Promise<void>;
  deleteInstancesByIds(userId: string, instanceIds: ReadonlyArray<string>): Promise<void>;
  updateInstanceStatus(
    userId: string,
    instanceId: string,
    status: AttendanceStatus,
  ): Promise<ClassInstance>;
}

const ProfileArraySchema = z.array(ProfileSchema);
const SubjectArraySchema = z.array(SubjectSchema);
const SubjectTeacherArraySchema = z.array(SubjectTeacherSchema);
const TimetableRuleArraySchema = z.array(TimetableRuleSchema);
const ClassInstanceArraySchema = z.array(ClassInstanceSchema);

function dedupeTeacherNames(names: ReadonlyArray<string>): Array<string> {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const rawName of names) {
    const trimmed = rawName.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function attachTeachersToSubjects(
  subjects: ReadonlyArray<Subject>,
  teachers: ReadonlyArray<SubjectTeacher>,
): Array<SubjectWithTeachers> {
  const bySubjectId = new Map<string, Array<SubjectTeacher>>();
  for (const teacher of teachers) {
    const existing = bySubjectId.get(teacher.subject_id) ?? [];
    existing.push(teacher);
    bySubjectId.set(teacher.subject_id, existing);
  }
  return subjects.map((subject) => ({
    ...subject,
    teachers: bySubjectId.get(subject.id) ?? [],
  }));
}

export function createSupabaseAttendBackend(client: SupabaseClient): AttendDataBackend {
  return {
    async getProfile(userId: string): Promise<Profile | null> {
      const { data, error } = await client
        .from("profiles")
        .select(
          "id, username, program, section, semester, sem_start, sem_end, threshold, danger_margin, onboarding_completed",
        )
        .eq("id", userId)
        .maybeSingle();

      if (error !== null) {
        throw new Error(`Failed to load profile: ${error.message}`);
      }
      if (data === null) {
        return null;
      }
      return ProfileSchema.parse(data);
    },

    async saveOnboarding(
      userId: string,
      username: string,
      input: OnboardingInput,
    ): Promise<Profile> {
      const { data, error } = await client
        .from("profiles")
        .upsert(
          {
            id: userId,
            username,
            program: input.program.trim(),
            semester: input.semester,
            section: input.section.trim(),
            sem_start: input.sem_start,
            sem_end: input.sem_end,
            onboarding_completed: true,
          },
          { onConflict: "id" },
        )
        .select(
          "id, username, program, section, semester, sem_start, sem_end, threshold, danger_margin, onboarding_completed",
        )
        .single();

      if (error !== null) {
        throw new Error(`Failed to save onboarding details: ${error.message}`);
      }
      return ProfileSchema.parse(data);
    },

    async listSubjectsWithTeachers(userId: string): Promise<ReadonlyArray<SubjectWithTeachers>> {
      const [subjectsRes, teachersRes] = await Promise.all([
        client
          .from("subjects")
          .select("id, user_id, code, name, type, is_mandatory, counts_as, color")
          .eq("user_id", userId)
          .order("code", { ascending: true }),
        client
          .from("subject_teachers")
          .select("id, user_id, subject_id, name")
          .eq("user_id", userId)
          .order("name", { ascending: true }),
      ]);

      if (subjectsRes.error !== null) {
        throw new Error(`Failed to load subjects: ${subjectsRes.error.message}`);
      }
      if (teachersRes.error !== null) {
        throw new Error(`Failed to load subject teachers: ${teachersRes.error.message}`);
      }

      const subjects = SubjectArraySchema.parse(subjectsRes.data);
      const teachers = SubjectTeacherArraySchema.parse(teachersRes.data);
      return attachTeachersToSubjects(subjects, teachers);
    },

    async createSubject(
      userId: string,
      input: SubjectMutationInput,
    ): Promise<SubjectWithTeachers> {
      const { data, error } = await client
        .from("subjects")
        .insert({
          user_id: userId,
          code: input.code.trim(),
          name: input.name.trim(),
          type: input.type,
          is_mandatory: input.is_mandatory,
          counts_as: input.counts_as,
          color: input.color,
        })
        .select("id, user_id, code, name, type, is_mandatory, counts_as, color")
        .single();

      if (error !== null) {
        throw new Error(`Failed to create subject: ${error.message}`);
      }
      const subject = SubjectSchema.parse(data);
      const teacherNames = dedupeTeacherNames(input.teachers);
      let insertedTeachers: Array<SubjectTeacher> = [];

      if (teacherNames.length > 0) {
        const teachersRes = await client
          .from("subject_teachers")
          .insert(
            teacherNames.map((name) => ({
              user_id: userId,
              subject_id: subject.id,
              name,
            })),
          )
          .select("id, user_id, subject_id, name");

        if (teachersRes.error !== null) {
          throw new Error(`Failed to save subject teachers: ${teachersRes.error.message}`);
        }
        insertedTeachers = SubjectTeacherArraySchema.parse(teachersRes.data);
      }

      return { ...subject, teachers: insertedTeachers };
    },

    async updateSubject(
      userId: string,
      subjectId: string,
      input: SubjectMutationInput,
    ): Promise<SubjectWithTeachers> {
      const { data, error } = await client
        .from("subjects")
        .update({
          code: input.code.trim(),
          name: input.name.trim(),
          type: input.type,
          is_mandatory: input.is_mandatory,
          counts_as: input.counts_as,
          color: input.color,
        })
        .eq("id", subjectId)
        .eq("user_id", userId)
        .select("id, user_id, code, name, type, is_mandatory, counts_as, color")
        .single();

      if (error !== null) {
        throw new Error(`Failed to update subject: ${error.message}`);
      }
      const subject = SubjectSchema.parse(data);

      const deleteRes = await client
        .from("subject_teachers")
        .delete()
        .eq("subject_id", subjectId)
        .eq("user_id", userId);
      if (deleteRes.error !== null) {
        throw new Error(`Failed to update subject teachers: ${deleteRes.error.message}`);
      }

      const teacherNames = dedupeTeacherNames(input.teachers);
      let updatedTeachers: Array<SubjectTeacher> = [];
      if (teacherNames.length > 0) {
        const insertRes = await client
          .from("subject_teachers")
          .insert(
            teacherNames.map((name) => ({
              user_id: userId,
              subject_id: subjectId,
              name,
            })),
          )
          .select("id, user_id, subject_id, name");
        if (insertRes.error !== null) {
          throw new Error(`Failed to save subject teachers: ${insertRes.error.message}`);
        }
        updatedTeachers = SubjectTeacherArraySchema.parse(insertRes.data);
      }

      return { ...subject, teachers: updatedTeachers };
    },

    async deleteSubject(userId: string, subjectId: string): Promise<void> {
      const { error } = await client
        .from("subjects")
        .delete()
        .eq("id", subjectId)
        .eq("user_id", userId);
      if (error !== null) {
        throw new Error(`Failed to delete subject: ${error.message}`);
      }
    },

    async listTimetableRules(userId: string): Promise<ReadonlyArray<TimetableRule>> {
      const { data, error } = await client
        .from("timetable_rules")
        .select(
          "id, user_id, subject_id, day_of_week, start_time, end_time, location, teachers, recurrence, anchor_week_start, valid_from, valid_to",
        )
        .eq("user_id", userId)
        .order("day_of_week", { ascending: true })
        .order("start_time", { ascending: true });

      if (error !== null) {
        throw new Error(`Failed to load timetable rules: ${error.message}`);
      }
      return TimetableRuleArraySchema.parse(data);
    },

    async insertTimetableRule(
      userId: string,
      input: TimetableRuleMutationInput,
    ): Promise<TimetableRule> {
      const { data, error } = await client
        .from("timetable_rules")
        .insert({
          user_id: userId,
          subject_id: input.subject_id,
          day_of_week: input.day_of_week,
          start_time: normalizeTimeString(input.start_time),
          end_time: normalizeTimeString(input.end_time),
          location: input.location.trim(),
          teachers: dedupeTeacherNames(input.teachers),
          recurrence: input.recurrence,
          anchor_week_start: input.anchor_week_start,
          valid_from: input.valid_from,
          valid_to: input.valid_to,
        })
        .select(
          "id, user_id, subject_id, day_of_week, start_time, end_time, location, teachers, recurrence, anchor_week_start, valid_from, valid_to",
        )
        .single();

      if (error !== null) {
        throw new Error(`Failed to create timetable rule: ${error.message}`);
      }
      return TimetableRuleSchema.parse(data);
    },

    async updateTimetableRule(
      userId: string,
      ruleId: string,
      input: TimetableRuleMutationInput,
    ): Promise<TimetableRule> {
      const { data, error } = await client
        .from("timetable_rules")
        .update({
          subject_id: input.subject_id,
          day_of_week: input.day_of_week,
          start_time: normalizeTimeString(input.start_time),
          end_time: normalizeTimeString(input.end_time),
          location: input.location.trim(),
          teachers: dedupeTeacherNames(input.teachers),
          recurrence: input.recurrence,
          anchor_week_start: input.anchor_week_start,
          valid_from: input.valid_from,
          valid_to: input.valid_to,
        })
        .eq("id", ruleId)
        .eq("user_id", userId)
        .select(
          "id, user_id, subject_id, day_of_week, start_time, end_time, location, teachers, recurrence, anchor_week_start, valid_from, valid_to",
        )
        .single();

      if (error !== null) {
        throw new Error(`Failed to update timetable rule: ${error.message}`);
      }
      return TimetableRuleSchema.parse(data);
    },

    async deleteTimetableRule(userId: string, ruleId: string): Promise<void> {
      const { error } = await client
        .from("timetable_rules")
        .delete()
        .eq("id", ruleId)
        .eq("user_id", userId);
      if (error !== null) {
        throw new Error(`Failed to delete timetable rule: ${error.message}`);
      }
    },

    async listClassInstances(userId: string): Promise<ReadonlyArray<ClassInstance>> {
      const { data, error } = await client
        .from("class_instances")
        .select(
          "id, user_id, rule_id, subject_id, date, start_time, end_time, location, teachers, status, source",
        )
        .eq("user_id", userId)
        .order("date", { ascending: true })
        .order("start_time", { ascending: true });

      if (error !== null) {
        throw new Error(`Failed to load class instances: ${error.message}`);
      }
      return ClassInstanceArraySchema.parse(data);
    },

    async listInstancesForRule(
      userId: string,
      ruleId: string,
    ): Promise<ReadonlyArray<ClassInstance>> {
      const { data, error } = await client
        .from("class_instances")
        .select(
          "id, user_id, rule_id, subject_id, date, start_time, end_time, location, teachers, status, source",
        )
        .eq("user_id", userId)
        .eq("rule_id", ruleId);

      if (error !== null) {
        throw new Error(`Failed to load rule instances: ${error.message}`);
      }
      return ClassInstanceArraySchema.parse(data);
    },

    async upsertInstancesIgnoreDuplicates(
      instances: ReadonlyArray<NewClassInstance>,
    ): Promise<void> {
      if (instances.length === 0) {
        return;
      }
      const { error } = await client.from("class_instances").upsert(
        instances.map((item) => ({
          user_id: item.user_id,
          rule_id: item.rule_id,
          subject_id: item.subject_id,
          date: item.date,
          start_time: item.start_time,
          end_time: item.end_time,
          location: item.location,
          teachers: [...item.teachers],
          status: item.status,
          source: item.source,
        })),
        {
          onConflict: "user_id,rule_id,date",
          ignoreDuplicates: true,
        },
      );
      if (error !== null) {
        throw new Error(`Failed to generate class instances: ${error.message}`);
      }
    },

    async deleteInstancesByIds(
      userId: string,
      instanceIds: ReadonlyArray<string>,
    ): Promise<void> {
      if (instanceIds.length === 0) {
        return;
      }
      const { error } = await client
        .from("class_instances")
        .delete()
        .eq("user_id", userId)
        .in("id", [...instanceIds]);
      if (error !== null) {
        throw new Error(`Failed to delete future pending instances: ${error.message}`);
      }
    },

    async updateInstanceStatus(
      userId: string,
      instanceId: string,
      status: AttendanceStatus,
    ): Promise<ClassInstance> {
      const { data, error } = await client
        .from("class_instances")
        .update({ status })
        .eq("id", instanceId)
        .eq("user_id", userId)
        .select(
          "id, user_id, rule_id, subject_id, date, start_time, end_time, location, teachers, status, source",
        )
        .single();

      if (error !== null) {
        throw new Error(`Failed to update attendance status: ${error.message}`);
      }
      return ClassInstanceSchema.parse(data);
    },
  };
}

// Keep unused ProfileArraySchema clean if needed or remove; wait: oxlint checks unused vars!
export function parseProfilesList(raw: ReadonlyArray<Profile>): ReadonlyArray<Profile> {
  return ProfileArraySchema.parse(raw);
}

const inFlightWindowSyncs = new Map<string, Promise<ReadonlyArray<NewClassInstance>>>();

/**
 * Ensures the 2-week (current + next Monday-based week) class instances exist idempotently.
 *
 * @param backend Data backend to read rules from and upsert instances into.
 * @param params Sync window parameters including user ID, semester bounds, and Kolkata date.
 * @returns The planned class instances for the active window.
 */
export function syncWindowInstances(
  backend: AttendDataBackend,
  params: {
    readonly userId: string;
    readonly semStart: string;
    readonly semEnd: string | null;
    readonly todayKolkata: string;
    readonly rulesOverride?: ReadonlyArray<TimetableRule>;
  },
): Promise<ReadonlyArray<NewClassInstance>> {
  const dedupeKey = `${params.userId}:${params.todayKolkata}:${params.semStart}:${params.semEnd ?? "none"}`;
  const existingPromise = inFlightWindowSyncs.get(dedupeKey);
  if (existingPromise !== undefined && params.rulesOverride === undefined) {
    return existingPromise;
  }

  const runSync = async (): Promise<ReadonlyArray<NewClassInstance>> => {
    const rules =
      params.rulesOverride ?? (await backend.listTimetableRules(params.userId));
    const planned = planWindowInstances({
      userId: params.userId,
      rules,
      semStart: params.semStart,
      semEnd: params.semEnd,
      todayKolkata: params.todayKolkata,
    });
    await backend.upsertInstancesIgnoreDuplicates(planned);
    return planned;
  };

  const promise = runSync().finally(() => {
    if (inFlightWindowSyncs.get(dedupeKey) === promise) {
      inFlightWindowSyncs.delete(dedupeKey);
    }
  });

  if (params.rulesOverride === undefined) {
    inFlightWindowSyncs.set(dedupeKey, promise);
  }

  return promise;
}

export async function createTimetableRuleAndSync(
  backend: AttendDataBackend,
  params: {
    readonly userId: string;
    readonly input: TimetableRuleMutationInput;
    readonly semStart: string;
    readonly semEnd: string | null;
    readonly nowParts: KolkataNowParts;
  },
): Promise<TimetableRule> {
  const scheduleError = validateRuleScheduleInput(params.input);
  if (scheduleError !== null) {
    throw new Error(scheduleError);
  }
  const existingRules = await backend.listTimetableRules(params.userId);
  const overlapping = findOverlappingRule(params.input, existingRules);
  if (overlapping !== null) {
    throw new Error(
      "This class overlaps an existing rule on the same weekday, time slot, validity window, and recurrence schedule.",
    );
  }

  const created = await backend.insertTimetableRule(params.userId, params.input);
  await syncWindowInstances(backend, {
    userId: params.userId,
    semStart: params.semStart,
    semEnd: params.semEnd,
    todayKolkata: params.nowParts.date,
    rulesOverride: [...existingRules, created],
  });
  return created;
}

export async function updateTimetableRuleAndSync(
  backend: AttendDataBackend,
  params: {
    readonly userId: string;
    readonly ruleId: string;
    readonly input: TimetableRuleMutationInput;
    readonly semStart: string;
    readonly semEnd: string | null;
    readonly nowParts: KolkataNowParts;
  },
): Promise<TimetableRule> {
  const scheduleError = validateRuleScheduleInput(params.input);
  if (scheduleError !== null) {
    throw new Error(scheduleError);
  }
  const existingRules = await backend.listTimetableRules(params.userId);
  const overlapping = findOverlappingRule(params.input, existingRules, params.ruleId);
  if (overlapping !== null) {
    throw new Error(
      "This class overlaps an existing rule on the same weekday, time slot, validity window, and recurrence schedule.",
    );
  }

  const ruleInstances = await backend.listInstancesForRule(params.userId, params.ruleId);
  const futurePendingIds = ruleInstances
    .filter((instance) => isFuturePendingInstance(instance, params.nowParts))
    .map((instance) => instance.id);

  await backend.deleteInstancesByIds(params.userId, futurePendingIds);
  const updated = await backend.updateTimetableRule(params.userId, params.ruleId, params.input);
  const nextRules = existingRules.map((rule) => (rule.id === params.ruleId ? updated : rule));

  await syncWindowInstances(backend, {
    userId: params.userId,
    semStart: params.semStart,
    semEnd: params.semEnd,
    todayKolkata: params.nowParts.date,
    rulesOverride: nextRules,
  });
  return updated;
}

export async function deleteTimetableRuleAndCleanup(
  backend: AttendDataBackend,
  params: {
    readonly userId: string;
    readonly ruleId: string;
    readonly nowParts: KolkataNowParts;
  },
): Promise<void> {
  const ruleInstances = await backend.listInstancesForRule(params.userId, params.ruleId);
  const futurePendingIds = ruleInstances
    .filter((instance) => isFuturePendingInstance(instance, params.nowParts))
    .map((instance) => instance.id);

  await backend.deleteInstancesByIds(params.userId, futurePendingIds);
  await backend.deleteTimetableRule(params.userId, params.ruleId);
}
