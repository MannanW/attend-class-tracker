import type { SupabaseClient } from "@supabase/supabase-js";

import { z } from "zod";







import type {



  AuditLogData,
  AuditLogEntry,

  AttendanceStatus,



  CalendarEvent,



  CalendarEventMutationInput,



  ClassInstance,

  Exception,






  ExceptionMutationInput,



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



  AuditLogEntrySchema,
  CalendarEventTypeSchema,
  CalendarEventScopeSchema,
  CalendarEventScopeTargetSchema,
  ExceptionActionSchema,
  ExceptionSourceSchema,
  ExceptionPayloadSchema,
  SubjectTypeSchema,
  SubjectColorSchema,
  normalizeCalendarEventInput,



  CalendarEventSchema,



  ClassInstanceSchema,



  ExceptionSchema,



  ProfileSchema,



  SubjectSchema,



  SubjectTeacherSchema,



  TimetableRuleSchema,



} from "./domain";



import type { KolkataNowParts } from "./kolkata-date";



import { normalizeTimeString } from "./kolkata-date";
import { calculateSubjectAttendance } from "./attendance-math";
import type { PendingChange } from "../../supabase/functions/_shared/chat-edit";
import { isChatProposal } from "../../supabase/functions/_shared/chat-edit";



import {



  findOverlappingRule,



  isFuturePendingInstance,



  planWindowInstances,



  validateRuleScheduleInput,
  isInstanceSuppressedByCalendar,
  applyExceptionsToPlanned,
  getTwoWeekWindowBounds,



} from "./timetable";







export type AttendBackend = {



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
    auditSource?: string,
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



  updatePendingInstance(
    userId: string,
    instanceId: string,
    input: NewClassInstance,
  ): Promise<ClassInstance>;

  listCalendarEvents(userId: string): Promise<ReadonlyArray<CalendarEvent>>;



  createCalendarEvent(
    userId: string,
    rawInput: CalendarEventMutationInput,
    auditSource?: string,
  ): Promise<CalendarEvent>;



  updateCalendarEvent(
    userId: string,
    eventId: string,
    rawInput: CalendarEventMutationInput,
    auditSource?: string,
  ): Promise<CalendarEvent>;



  deleteCalendarEvent(userId: string, eventId: string, auditSource?: string): Promise<void>;



  listExceptions(userId: string): Promise<ReadonlyArray<z.infer<typeof ExceptionSchema>>>;



  createException(
    userId: string,
    input: ExceptionMutationInput,
    auditSource?: string,
  ): Promise<z.infer<typeof ExceptionSchema>>;



  updateException(
    userId: string,
    exceptionId: string,
    input: ExceptionMutationInput,
    auditSource?: string,
  ): Promise<z.infer<typeof ExceptionSchema>>;



  deleteException(userId: string, exceptionId: string, auditSource?: string): Promise<void>;



  listAuditLog(userId: string): Promise<ReadonlyArray<AuditLogEntry>>;



  listPendingChanges(userId: string): Promise<ReadonlyArray<PendingChange>>;

  deletePendingChange(userId: string, pendingId: string): Promise<void>;

  writeAuditLog(



    userId: string,



    entity: string,



    entityId: string,



    oldData: AuditLogData | null,



    newData: AuditLogData | null,



    source: string,



  ): Promise<void>;



}







const ProfileArraySchema = z.array(ProfileSchema);



const SubjectArraySchema = z.array(SubjectSchema);



const SubjectTeacherArraySchema = z.array(SubjectTeacherSchema);



const TimetableRuleArraySchema = z.array(TimetableRuleSchema);



const ClassInstanceArraySchema = z.array(ClassInstanceSchema);



const CalendarEventArraySchema = z.array(CalendarEventSchema);



const ExceptionArraySchema = z.array(ExceptionSchema);



const AuditLogEntryArraySchema = z.array(AuditLogEntrySchema);
export const PendingChangeSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  proposal: z.custom<PendingChange["proposal"]>((value) => isChatProposal(value)),
  created_at: z.string(),
});
const PendingChangeArraySchema = z.array(PendingChangeSchema);







function validateSubjectBaselines(input: SubjectMutationInput): void {
  const held = input.baseline_held ?? 0;
  const attended = input.baseline_attended ?? 0;
  if (!Number.isInteger(held) || !Number.isInteger(attended) || held < 0 || attended < 0 || attended > held) {
    throw new Error("Baseline attended must be an integer between 0 and baseline held.");
  }
}

function validateExceptionInput(input: ExceptionMutationInput): void {
  z.iso.date().parse(input.date);
  if (input.rule_id === null) {
    throw new Error("Choose a timetable rule for this exception.");
  }
  if (input.action === "move") {
    if (input.payload.date === undefined || input.payload.date === input.date) {
      throw new Error("Moved classes need a different target date.");
    }
    z.iso.date().parse(input.payload.date);
  }
  if (input.action === "room_change" && (input.payload.location === undefined || input.payload.location.trim().length === 0)) {
    throw new Error("Room changes need a location.");
  }
  if (input.action === "teacher_change" && input.payload.teachers === undefined) {
    throw new Error("Teacher changes need a teacher list.");
  }
  const start = input.payload.start_time;
  const end = input.payload.end_time;
  if ((start === undefined) !== (end === undefined)) {
    throw new Error("Exception time ranges need both start and end times.");
  }
  if (start !== undefined && end !== undefined && normalizeTimeString(end) <= normalizeTimeString(start)) {
    throw new Error("Exception end time must be after its start time.");
  }
}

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







export function createSupabaseAttendBackend(client: SupabaseClient): AttendBackend {



  return {



    async getProfile(userId: string): Promise<Profile | null> {



      const { data, error } = await client



        .from("profiles")



        .select(



          "id, username, program, section, semester, sem_start, sem_end, threshold, danger_margin, onboarding_completed, tracking_start_date",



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



          tracking_start_date: input.tracking_start_date ?? input.sem_start,



          },



          { onConflict: "id" },



        )



        .select(



          "id, username, program, section, semester, sem_start, sem_end, threshold, danger_margin, onboarding_completed, tracking_start_date",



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



          .select("id, user_id, code, name, type, is_mandatory, counts_as, color, baseline_held, baseline_attended")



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



      validateSubjectBaselines(input);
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



        baseline_held: input.baseline_held ?? 0,



        baseline_attended: input.baseline_attended ?? 0,



        })



        .select("id, user_id, code, name, type, is_mandatory, counts_as, color, baseline_held, baseline_attended")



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







      const created = { ...subject, teachers: insertedTeachers };
      await this.writeAuditLog(userId, "subjects", subject.id, null, subjectAuditData(created), "manual");
      return created;



    },







    async updateSubject(
      userId: string,
      subjectId: string,
      input: SubjectMutationInput,
      auditSource = "manual",
    ): Promise<SubjectWithTeachers> {



      validateSubjectBaselines(input);
      const oldSubject = (await this.listSubjectsWithTeachers(userId)).find((subject) => subject.id === subjectId);
      if (oldSubject === undefined) { throw new Error("Subject not found."); }
      const { data, error } = await client



        .from("subjects")



        .update({



          code: input.code.trim(),



          name: input.name.trim(),



          type: input.type,



          is_mandatory: input.is_mandatory,



          counts_as: input.counts_as,



          color: input.color,



        baseline_held: input.baseline_held ?? 0,



        baseline_attended: input.baseline_attended ?? 0,



        })



        .eq("id", subjectId)



        .eq("user_id", userId)



        .select("id, user_id, code, name, type, is_mandatory, counts_as, color, baseline_held, baseline_attended")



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







      const updated = { ...subject, teachers: updatedTeachers };
      await this.writeAuditLog(userId, "subjects", subject.id, subjectAuditData(oldSubject), subjectAuditData(updated), auditSource);
      return updated;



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



    async updatePendingInstance(
      userId: string,
      instanceId: string,
      input: NewClassInstance,
    ): Promise<ClassInstance> {
      const { data, error } = await client
        .from("class_instances")
        .update({
          rule_id: input.rule_id,
          subject_id: input.subject_id,
          date: input.date,
          start_time: input.start_time,
          end_time: input.end_time,
          location: input.location,
          teachers: [...input.teachers],
          source: input.source,
        })
        .eq("id", instanceId)
        .eq("user_id", userId)
        .eq("status", "pending")
        .select("id, user_id, rule_id, subject_id, date, start_time, end_time, location, teachers, status, source")
        .single();
      if (error !== null) {
        throw new Error(`Failed to update pending class instance: ${error.message}`);
      }
      return ClassInstanceSchema.parse(data);
    },

    async listCalendarEvents(userId: string): Promise<ReadonlyArray<CalendarEvent>> {



      const { data, error } = await client



        .from("calendar_events")



        .select("id, user_id, type, title, start_date, end_date, end_tbd, suppress_classes, scope, scope_target, created_at, updated_at")



        .eq("user_id", userId)



        .order("start_date", { ascending: true });







      if (error !== null) { throw new Error("Failed to load calendar events: " + error.message); }



      return CalendarEventArraySchema.parse(data);



    },







    async createCalendarEvent(
      userId: string,
      rawInput: CalendarEventMutationInput,
      auditSource = "manual",
    ): Promise<CalendarEvent> {
      const input = normalizeCalendarEventInput(rawInput);



      const { data, error } = await client



        .from("calendar_events")



        .insert({



          user_id: userId,



          type: input.type,



          title: input.title.trim(),



          start_date: input.start_date,



          end_date: input.end_date,



          end_tbd: input.end_tbd,



          suppress_classes: input.suppress_classes,



          scope: input.scope,



          scope_target: input.scope_target,



        })



        .select("id, user_id, type, title, start_date, end_date, end_tbd, suppress_classes, scope, scope_target, created_at, updated_at").single();



      if (error !== null) { throw new Error("Failed to create calendar event: " + error.message); }



      const created = CalendarEventSchema.parse(data);
      await this.writeAuditLog(userId, "calendar_events", created.id, null, {
        type: created.type,
        title: created.title,
        start_date: created.start_date,
        end_date: created.end_date ?? null,
        end_tbd: created.end_tbd,
        suppress_classes: created.suppress_classes,
        scope: created.scope,
        scope_target: created.scope_target === null ? null : JSON.stringify(created.scope_target),
      }, auditSource);

      return created;



    },







    async updateCalendarEvent(
      userId: string,
      eventId: string,
      rawInput: CalendarEventMutationInput,
      auditSource = "manual",
    ): Promise<CalendarEvent> {
      const input = normalizeCalendarEventInput(rawInput);



      const { data: oldData, error: oldError } = await client
        .from("calendar_events")
        .select("id, user_id, type, title, start_date, end_date, end_tbd, suppress_classes, scope, scope_target, created_at, updated_at")
        .eq("id", eventId).eq("user_id", userId)
        .maybeSingle();
      if (oldError !== null) { throw new Error("Failed to load calendar event: " + oldError.message); }
      const oldEvent = oldData === null ? null : CalendarEventSchema.parse(oldData);

      const { data, error } = await client



        .from("calendar_events")



        .update({



          type: input.type,



          title: input.title.trim(),



          start_date: input.start_date,



          end_date: input.end_date,



          end_tbd: input.end_tbd,



          suppress_classes: input.suppress_classes,



          scope: input.scope,



          scope_target: input.scope_target,



        })



        .eq("id", eventId).eq("user_id", userId)



        .select("id, user_id, type, title, start_date, end_date, end_tbd, suppress_classes, scope, scope_target, created_at, updated_at").single();



      if (error !== null) { throw new Error("Failed to update calendar event: " + error.message); }



      const updated = CalendarEventSchema.parse(data);
      await this.writeAuditLog(userId, "calendar_events", updated.id, oldEvent === null ? null : calendarEventAuditData(oldEvent), calendarEventAuditData(updated), auditSource);

      return updated;



    },







    async deleteCalendarEvent(userId: string, eventId: string, auditSource = "manual"): Promise<void> {



      const { data: oldData, error: oldError } = await client.from("calendar_events").select("id, user_id, type, title, start_date, end_date, end_tbd, suppress_classes, scope, scope_target, created_at, updated_at").eq("id", eventId).eq("user_id", userId).maybeSingle();
      if (oldError !== null) { throw new Error("Failed to load calendar event: " + oldError.message); }
      const oldEvent = oldData === null ? null : CalendarEventSchema.parse(oldData);

      const { error } = await client.from("calendar_events").delete().eq("id", eventId).eq("user_id", userId);



      if (error !== null) { throw new Error("Failed to delete calendar event: " + error.message); }

      if (oldEvent !== null) { await this.writeAuditLog(userId, "calendar_events", oldEvent.id, calendarEventAuditData(oldEvent), null, auditSource); }



    },







    async listExceptions(userId: string): Promise<ReadonlyArray<z.infer<typeof ExceptionSchema>>> {



      const { data, error } = await client.from("exceptions").select("id, user_id, date, rule_id, action, payload, note, source, created_at").eq("user_id", userId).order("date", { ascending: true });



      if (error !== null) { throw new Error("Failed to load exceptions: " + error.message); }



      return ExceptionArraySchema.parse(data);



    },







    async createException(
      userId: string,
      input: ExceptionMutationInput,
      auditSource = "manual",
    ): Promise<z.infer<typeof ExceptionSchema>> {
      validateExceptionInput(input);



      const { data, error } = await client



        .from("exceptions")



        .insert({



          user_id: userId,



          date: input.date,



          rule_id: input.rule_id,



          action: input.action,



          payload: input.payload,



          note: input.note,



          source: input.source,



        })



        .select("id, user_id, date, rule_id, action, payload, note, source, created_at").single();



      if (error !== null) { throw new Error("Failed to create exception: " + error.message); }



      const created = ExceptionSchema.parse(data);
      await this.writeAuditLog(userId, "exceptions", created.id, null, {
        date: created.date,
        rule_id: created.rule_id,
        action: created.action,
        payload: JSON.stringify(created.payload),
        note: created.note,
        source: created.source,
      }, auditSource);

      return created;



    },







    async updateException(
      userId: string,
      exceptionId: string,
      input: ExceptionMutationInput,
      auditSource = "manual",
    ): Promise<z.infer<typeof ExceptionSchema>> {



      validateExceptionInput(input);
      const { data: oldData, error: oldError } = await client
        .from("exceptions")
        .select("id, user_id, date, rule_id, action, payload, note, source, created_at")
        .eq("id", exceptionId).eq("user_id", userId)
        .maybeSingle();
      if (oldError !== null) { throw new Error("Failed to load exception: " + oldError.message); }
      const oldException = oldData === null ? null : ExceptionSchema.parse(oldData);

      const { data, error } = await client



        .from("exceptions")



        .update({



          date: input.date,



          rule_id: input.rule_id,



          action: input.action,



          payload: input.payload,



          note: input.note,



          source: input.source,



        })



        .eq("id", exceptionId).eq("user_id", userId)



        .select("id, user_id, date, rule_id, action, payload, note, source, created_at").single();



      if (error !== null) { throw new Error("Failed to update exception: " + error.message); }



      const updated = ExceptionSchema.parse(data);
      await this.writeAuditLog(userId, "exceptions", updated.id, oldException === null ? null : exceptionAuditData(oldException), exceptionAuditData(updated), auditSource);

      return updated;



    },







    async deleteException(userId: string, exceptionId: string, auditSource = "manual"): Promise<void> {



      const { data: oldData, error: oldError } = await client.from("exceptions").select("id, user_id, date, rule_id, action, payload, note, source, created_at").eq("id", exceptionId).eq("user_id", userId).maybeSingle();
      if (oldError !== null) { throw new Error("Failed to load exception: " + oldError.message); }
      const oldException = oldData === null ? null : ExceptionSchema.parse(oldData);

      const { error } = await client.from("exceptions").delete().eq("id", exceptionId).eq("user_id", userId);



      if (error !== null) { throw new Error("Failed to delete exception: " + error.message); }

      if (oldException !== null) { await this.writeAuditLog(userId, "exceptions", oldException.id, exceptionAuditData(oldException), null, auditSource); }



    },







    async listPendingChanges(userId: string): Promise<ReadonlyArray<PendingChange>> {
      const { data, error } = await client.from("pending_changes")
        .select("id, user_id, proposal, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (error !== null) {
        throw new Error("Failed to load pending chat proposals: " + error.message);
      }
      return PendingChangeArraySchema.parse(data);
    },

    async deletePendingChange(userId: string, pendingId: string): Promise<void> {
      const { error } = await client.from("pending_changes").delete()
        .eq("id", pendingId)
        .eq("user_id", userId);
      if (error !== null) {
        throw new Error("Failed to clear chat proposal: " + error.message);
      }
    },

    async listAuditLog(userId: string): Promise<ReadonlyArray<AuditLogEntry>> {



      const { data, error } = await client.from("audit_log").select("id, user_id, entity, entity_id, old_data, new_data, source, created_at").eq("user_id", userId).order("created_at", { ascending: false });



      if (error !== null) { throw new Error("Failed to load audit log: " + error.message); }



      return AuditLogEntryArraySchema.parse(data);



    },







    async writeAuditLog(



      userId: string,



      entity: string,



      entityId: string,



      oldData: AuditLogData | null,



      newData: AuditLogData | null,



      source: string,



    ): Promise<void> {



      const { error } = await client



        .from("audit_log")



        .insert({



          user_id: userId,



          entity,



          entity_id: entityId,



          old_data: oldData,



          new_data: newData,



          source,



        });



      if (error !== null) { throw new Error("Failed to write audit log: " + error.message); }



    },



  };



}







// Keep unused ProfileArraySchema clean if needed or remove; wait: oxlint checks unused vars!



export function parseProfilesList(raw: ReadonlyArray<Profile>): ReadonlyArray<Profile> {



  return ProfileArraySchema.parse(raw);



}







const inFlightWindowSyncs = new Map<string, Promise<ReadonlyArray<NewClassInstance>>>();

function instanceKey(instance: { readonly rule_id: string | null; readonly date: string }): string {
  return (instance.rule_id ?? "none") + ":" + instance.date;
}







/**



 * Ensures the 2-week (current + next Monday-based week) class instances exist idempotently.



 *



 * @param backend Data backend to read rules from and upsert instances into.



 * @param params Sync window parameters including user ID, semester bounds, and Kolkata date.



 * @returns The planned class instances for the active window.



 */



export function syncWindowInstances(



  backend: AttendBackend,



  params: {



    readonly userId: string;



    readonly semStart: string;



    readonly semEnd: string | null;



    readonly todayKolkata: string;
    readonly nowParts?: KolkataNowParts;



    readonly refreshAfterPending?: boolean;



  },



): Promise<ReadonlyArray<NewClassInstance>> {



  const dedupeKey = `${params.userId}:${params.todayKolkata}:${params.semStart}:${params.semEnd ?? "none"}`;



  const existingPromise = inFlightWindowSyncs.get(dedupeKey);



  if (existingPromise !== undefined && params.refreshAfterPending === true) {
    return existingPromise.catch(() => []).then(() => syncWindowInstances(backend, {
      ...params,
      refreshAfterPending: false,
    }));
  }

  if (existingPromise !== undefined) {



    return existingPromise;



  }







  const runSync = async (): Promise<ReadonlyArray<NewClassInstance>> => {
    const rules = await backend.listTimetableRules(params.userId);
    const planned = planWindowInstances({
      userId: params.userId,
      rules,
      semStart: params.semStart,
      semEnd: params.semEnd,
      todayKolkata: params.todayKolkata,
    });
    const [calendarEvents, exceptions, subjects, existingInstances] = await Promise.all([
      backend.listCalendarEvents(params.userId),
      backend.listExceptions(params.userId),
      backend.listSubjectsWithTeachers(params.userId),
      backend.listClassInstances(params.userId),
    ]);
    const activeExceptions = exceptions.filter((exception) => {
      if (exception.action === "extra") { return true; }
      return !existingInstances.some((instance) =>
        instance.date === exception.date &&
        instance.rule_id === exception.rule_id &&
        instance.status !== "pending"
      );
    });
    const resolved = applyExceptionsToPlanned(planned, activeExceptions, rules);
    const upsertable = resolved.filter(
      (instance) => !isInstanceSuppressedByCalendar(calendarEvents, instance, subjects),
    );
    const nowParts = params.nowParts ?? { date: params.todayKolkata, time: "23:59:59" };
    const bounds = getTwoWeekWindowBounds(params.todayKolkata, params.semStart, params.semEnd);
    const desiredKeys = new Set(upsertable.map((instance) => instanceKey(instance)));
    const exceptionUpdates: Array<Promise<ClassInstance>> = [];
    const pastExceptionGroups = new Map<string, { readonly original: ClassInstance; readonly exceptions: Array<Exception> }>();
    for (const exception of activeExceptions) {
      if (exception.action === "extra") { continue; }
      const original = existingInstances.find((instance) =>
        instance.rule_id === exception.rule_id &&
        instance.status === "pending" &&
        !isFuturePendingInstance(instance, nowParts) &&
        (instance.date === exception.date || (instance.source === "moved" && activeExceptions.some((moveException) =>
          moveException.action === "move" &&
          moveException.date === exception.date &&
          moveException.rule_id === exception.rule_id &&
          moveException.payload.date === instance.date
        )))
      );
      if (original === undefined) { continue; }
      const group = pastExceptionGroups.get(original.id);
      if (group === undefined) {
        pastExceptionGroups.set(original.id, { original, exceptions: [exception] });
      } else {
        group.exceptions.push(exception);
      }
    }
    for (const group of pastExceptionGroups.values()) {
      const original = group.original;
      if (group.exceptions.some((exception) => exception.action === "cancel")) {
        exceptionUpdates.push(backend.updateInstanceStatus(params.userId, original.id, "cancelled"));
        continue;
      }
      const originalDate = group.exceptions.find((exception) =>
        exception.action === "move" && exception.payload.date === original.date
      )?.date ?? original.date;
      const resolvedOriginal = applyExceptionsToPlanned([{
        user_id: original.user_id,
        rule_id: original.rule_id,
        subject_id: original.subject_id,
        date: originalDate,
        start_time: original.start_time,
        end_time: original.end_time,
        location: original.location,
        teachers: original.teachers,
        status: original.status,
        source: original.source,
      }], group.exceptions, rules)[0];
      if (resolvedOriginal !== undefined) {
        exceptionUpdates.push(backend.updatePendingInstance(params.userId, original.id, resolvedOriginal));
      }
    }
    for (const existing of existingInstances) {
      if (existing.status !== "pending" || !isFuturePendingInstance(existing, nowParts)) { continue; }
      const desired = upsertable.find((instance) => instanceKey(instance) === instanceKey(existing));
      if (desired === undefined) { continue; }
      const teachersChanged = desired.teachers.length !== existing.teachers.length || desired.teachers.some((teacher, index) => teacher !== existing.teachers[index]);
      if (
        desired.subject_id !== existing.subject_id ||
        desired.start_time !== existing.start_time ||
        desired.end_time !== existing.end_time ||
        desired.location !== existing.location ||
        desired.source !== existing.source ||
        teachersChanged
      ) {
        exceptionUpdates.push(backend.updatePendingInstance(params.userId, existing.id, desired));
      }
    }
    await Promise.all(exceptionUpdates);
    const stalePendingIds = existingInstances
      .filter((instance) => {
        if (!isFuturePendingInstance(instance, nowParts)) { return false; }
        const insideWindow = bounds !== null && instance.date >= bounds.windowStart && instance.date <= bounds.windowEnd;
        if (!insideWindow && instance.source === "rule") { return false; }
        const backingMove = instance.source === "moved" ? activeExceptions.find((exception) =>
          exception.action === "move" &&
          exception.rule_id === instance.rule_id &&
          exception.payload.date === instance.date
        ) : undefined;
        const moveCancelled = backingMove !== undefined && activeExceptions.some((exception) =>
          exception.action === "cancel" &&
          exception.rule_id === backingMove.rule_id &&
          exception.date === backingMove.date
        );
        if (backingMove !== undefined && !moveCancelled && !isInstanceSuppressedByCalendar(calendarEvents, instance, subjects)) {
          return false;
        }
        const key = instanceKey(instance);
        return !desiredKeys.has(key);
      })
      .map((instance) => instance.id);
    await backend.deleteInstancesByIds(params.userId, stalePendingIds);
    await backend.upsertInstancesIgnoreDuplicates(upsertable);
    return upsertable;
  };

  const promise = runSync().finally(() => {



    if (inFlightWindowSyncs.get(dedupeKey) === promise) {



      inFlightWindowSyncs.delete(dedupeKey);



    }



  });







  inFlightWindowSyncs.set(dedupeKey, promise);







  return promise;



}







export async function createTimetableRuleAndSync(



  backend: AttendBackend,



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
    nowParts: params.nowParts,



    refreshAfterPending: true,



  });



  return created;



}







export async function updateTimetableRuleAndSync(



  backend: AttendBackend,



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







  const updated = await backend.updateTimetableRule(params.userId, params.ruleId, params.input);
  await backend.deleteInstancesByIds(params.userId, futurePendingIds);










  await syncWindowInstances(backend, {



    userId: params.userId,



    semStart: params.semStart,



    semEnd: params.semEnd,



    todayKolkata: params.nowParts.date,
    nowParts: params.nowParts,



    refreshAfterPending: true,



  });



  return updated;



}







export async function deleteTimetableRuleAndCleanup(



  backend: AttendBackend,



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







  await backend.deleteTimetableRule(params.userId, params.ruleId);
  await backend.deleteInstancesByIds(params.userId, futurePendingIds);



}



function subjectAuditData(subject: SubjectWithTeachers | null): AuditLogData | null {
  if (subject === null) { return null; }
  return {
    code: subject.code,
    name: subject.name,
    type: subject.type,
    is_mandatory: subject.is_mandatory,
    counts_as: subject.counts_as,
    color: subject.color,
    baseline_held: subject.baseline_held,
    baseline_attended: subject.baseline_attended,
    teachers: subject.teachers.map((teacher) => teacher.name),
  };
}

const CalendarEventAuditSchema = z.object({
  type: CalendarEventTypeSchema,
  title: z.string().min(1),
  start_date: z.iso.date(),
  end_date: z.iso.date().nullable(),
  end_tbd: z.boolean(),
  suppress_classes: z.boolean(),
  scope: CalendarEventScopeSchema,
  scope_target: z.string().nullable(),
});

const ExceptionAuditSchema = z.object({
  date: z.iso.date(),
  rule_id: z.uuid().nullable(),
  action: ExceptionActionSchema,
  payload: z.string().nullable(),
  note: z.string().nullable(),
  source: ExceptionSourceSchema,
});

const SubjectAuditSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  type: SubjectTypeSchema,
  is_mandatory: z.boolean(),
  counts_as: z.number().int().min(1),
  color: SubjectColorSchema,
  baseline_held: z.number().int().min(0),
  baseline_attended: z.number().int().min(0),
  teachers: z.array(z.string()),
});

function parseCalendarEventAudit(data: AuditLogData): CalendarEventMutationInput {
  const parsed = CalendarEventAuditSchema.parse(data);
  const rawTarget: unknown = parsed.scope_target === null ? null : JSON.parse(parsed.scope_target);
  return {
    type: parsed.type,
    title: parsed.title,
    start_date: parsed.start_date,
    end_date: parsed.end_date,
    end_tbd: parsed.end_tbd,
    suppress_classes: parsed.suppress_classes,
    scope: parsed.scope,
    scope_target: rawTarget === null ? null : CalendarEventScopeTargetSchema.parse(rawTarget),
  };
}

function parseExceptionAudit(data: AuditLogData): ExceptionMutationInput {
  const parsed = ExceptionAuditSchema.parse(data);
  const rawPayload: unknown = parsed.payload === null ? {} : JSON.parse(parsed.payload);
  return {
    date: parsed.date,
    rule_id: parsed.rule_id,
    action: parsed.action,
    payload: ExceptionPayloadSchema.parse(rawPayload),
    note: parsed.note,
    source: parsed.source,
  };
}

export async function undoAuditEntry(
  backend: AttendBackend,
  userId: string,
  entry: AuditLogEntry,
): Promise<void> {
  if (entry.entity === "calendar_events") {
    if (entry.old_data === null) {
      if (entry.new_data === null) { throw new Error("This audit entry has nothing to undo."); }
      await backend.deleteCalendarEvent(userId, entry.entity_id);
      return;
    }
    const input = parseCalendarEventAudit(entry.old_data);
    if (entry.new_data === null) {
      await backend.createCalendarEvent(userId, input);
    } else {
      await backend.updateCalendarEvent(userId, entry.entity_id, input);
    }
    return;
  }
  if (entry.entity === "exceptions") {
    if (entry.old_data === null) {
      if (entry.new_data === null) { throw new Error("This audit entry has nothing to undo."); }
      await backend.deleteException(userId, entry.entity_id);
      return;
    }
    const input = parseExceptionAudit(entry.old_data);
    if (entry.new_data === null) {
      await backend.createException(userId, input);
    } else {
      await backend.updateException(userId, entry.entity_id, input);
    }
    return;
  }
  if (entry.entity === "subjects" && entry.old_data !== null) {
    await backend.updateSubject(userId, entry.entity_id, SubjectAuditSchema.parse(entry.old_data));
    return;
  }
  throw new Error("Undo is not supported for this audit entry.");
}

export async function changeSectionWithBaselines(
  backend: AttendBackend,
  params: {
    readonly userId: string;
    readonly username: string;
    readonly section: string;
    readonly trackingStartDate: string;
  },
): Promise<Profile> {
  const profile = await backend.getProfile(params.userId);
  if (profile === null) { throw new Error("Profile not found."); }
  z.iso.date().parse(params.trackingStartDate);
  if (params.section.trim().length === 0) { throw new Error("Section is required."); }
  const previousTrackingStart = profile.tracking_start_date ?? profile.sem_start;
  if (
    (previousTrackingStart !== null && params.trackingStartDate < previousTrackingStart) ||
    (profile.sem_start !== null && params.trackingStartDate < profile.sem_start) ||
    (profile.sem_end !== null && params.trackingStartDate > profile.sem_end)
  ) {
    throw new Error("The new tracking date must stay within the semester and after the previous tracking start.");
  }
  const [subjects, instances] = await Promise.all([
    backend.listSubjectsWithTeachers(params.userId),
    backend.listClassInstances(params.userId),
  ]);
  const updates = subjects.map((subject) => {
    const statuses = instances
      .filter((instance) =>
        instance.subject_id === subject.id &&
        (previousTrackingStart === null || instance.date >= previousTrackingStart) &&
        instance.date < params.trackingStartDate
      )
      .map((instance) => instance.status);
    const summary = calculateSubjectAttendance(subject, statuses, profile.danger_margin);
    const input: SubjectMutationInput = {
      code: subject.code,
      name: subject.name,
      type: subject.type,
      is_mandatory: subject.is_mandatory,
      counts_as: subject.counts_as,
      color: SubjectColorSchema.parse(subject.color),
      teachers: subject.teachers.map((teacher) => teacher.name),
      baseline_held: summary.heldWeighted,
      baseline_attended: summary.attendedWeighted,
    };
    const oldInput: SubjectMutationInput = {
      ...input,
      baseline_held: subject.baseline_held,
      baseline_attended: subject.baseline_attended,
    };
    return { subject, input, oldInput };
  });
  const completed: Array<(typeof updates)[number]> = [];
  let profileChanged = false;
  try {
    const updateResults = await Promise.allSettled(updates.map(async (update) => {
      completed.push(update);
      await backend.updateSubject(params.userId, update.subject.id, update.input);
    }));
    const failedUpdate = updateResults.find((result) => result.status === "rejected");
    if (failedUpdate !== undefined) { throw failedUpdate.reason; }
    const saved = await backend.saveOnboarding(params.userId, params.username, {
      program: profile.program ?? "",
      semester: profile.semester ?? 1,
      section: params.section,
      sem_start: profile.sem_start ?? params.trackingStartDate,
      sem_end: profile.sem_end,
      tracking_start_date: params.trackingStartDate,
    });
    profileChanged = true;
    await backend.writeAuditLog(params.userId, "profiles", params.userId, {
      section: profile.section,
      tracking_start_date: profile.tracking_start_date,
    }, {
      section: saved.section,
      tracking_start_date: saved.tracking_start_date,
    }, "manual");
    return saved;
  } catch (error) {
    const rollbacks: Array<Promise<unknown>> = completed.map((update) =>
      backend.updateSubject(params.userId, update.subject.id, update.oldInput)
    );
    if (profileChanged) {
      rollbacks.push(backend.saveOnboarding(params.userId, params.username, {
        program: profile.program ?? "",
        semester: profile.semester ?? 1,
        section: profile.section ?? "",
        sem_start: profile.sem_start ?? params.trackingStartDate,
        sem_end: profile.sem_end,
        tracking_start_date: profile.tracking_start_date ?? profile.sem_start ?? params.trackingStartDate,
      }));
    }
    await Promise.allSettled(rollbacks);
    throw error;
  }
}

function calendarEventAuditData(e: CalendarEvent | null): AuditLogData | null {
  if (e === null) { return null; }
  return {
    type: e.type,
    title: e.title,
    start_date: e.start_date,
    end_date: e.end_date ?? null,
    end_tbd: e.end_tbd,
    suppress_classes: e.suppress_classes,
    scope: e.scope,
    scope_target: e.scope_target === null ? null : JSON.stringify(e.scope_target),
  };
}

function exceptionAuditData(e: z.infer<typeof ExceptionSchema> | null): AuditLogData | null {
  if (e === null) { return null; }
  return {
    date: e.date,
    rule_id: e.rule_id,
    action: e.action,
    payload: JSON.stringify(e.payload),
    note: e.note,
    source: e.source,
  };
}
