import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { AttendBackend } from "@/lib/attend-repository";
import type { PendingChange } from "../../supabase/functions/_shared/chat-edit";
import { applyChatProposal, buildChatContext, discardChatProposal } from "@/lib/chat";
import {
  changeSectionWithBaselines,
  deleteTimetableRuleAndCleanup,
  syncWindowInstances,
  undoAuditEntry,
  updateTimetableRuleAndSync,
} from "@/lib/attend-repository";
import type {
  AttendanceStatus,
  ClassInstance,
  NewClassInstance,
  OnboardingInput,
  Profile,
  SubjectMutationInput,
  SubjectWithTeachers,
  AuditLogData,
  AuditLogEntry,
  CalendarEvent,
  CalendarEventMutationInput,
  Exception,
  ExceptionMutationInput,
  ExceptionSchema,
  TimetableRule,
  TimetableRuleMutationInput,
} from "@/lib/domain";
function toPromise<T>(fn: () => T): Promise<T> {
  return Promise.resolve().then(fn);
}

class RlsInMemoryDatabase {
  private readonly profiles = new Map<string, Profile>();
  private readonly subjects = new Map<string, SubjectWithTeachers>();
  private readonly rules = new Map<string, TimetableRule>();
  private readonly instances = new Map<string, ClassInstance>();
  private readonly calendarEvents = new Map<string, CalendarEvent>();
  private readonly exceptions = new Map<string, z.infer<typeof ExceptionSchema>>();
  private readonly auditLog = new Map<string, AuditLogEntry>();
  private readonly pendingChanges = new Map<string, PendingChange>();
  private sequence = 0;

  private nextId(prefix: string): string {
    this.sequence += 1;
    const suffix = String(this.sequence).padStart(12, "0");
    return `${prefix}-0000-4000-8000-${suffix}`;
  }

  public stagePendingChange(pending: PendingChange): void {
    this.pendingChanges.set(pending.id, pending);
  }

  public stageProfile(profile: Profile): void {
    this.profiles.set(profile.id, profile);
  }

  public asUser(authUserId: string): AttendBackend {
    const assertOwner = (ownerId: string): void => {
      if (ownerId !== authUserId) {
        throw new Error("RLS violation: row belongs to another user");
      }
    };

    return {
      getProfile: (userId: string): Promise<Profile | null> =>
        toPromise(() => {
          assertOwner(userId);
          return this.profiles.get(authUserId) ?? null;
        }),

      saveOnboarding: (
        userId: string,
        username: string,
        input: OnboardingInput,
      ): Promise<Profile> =>
        toPromise(() => {
          assertOwner(userId);
          const profile: Profile = {
            id: authUserId,
            username,
            program: input.program,
            semester: input.semester,
            section: input.section,
            sem_start: input.sem_start,
            sem_end: input.sem_end,
            threshold: 75,
            danger_margin: 2,
            onboarding_completed: true,
            tracking_start_date: input.tracking_start_date ?? input.sem_start,
          };
          this.profiles.set(authUserId, profile);
          return profile;
        }),

      listSubjectsWithTeachers: (
        userId: string,
      ): Promise<ReadonlyArray<SubjectWithTeachers>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.subjects.values()].filter((item) => item.user_id === authUserId);
        }),

      createSubject: (
        userId: string,
        input: SubjectMutationInput,
      ): Promise<SubjectWithTeachers> =>
        toPromise(() => {
          assertOwner(userId);
          const id = this.nextId("aaaaaaaa");
          const created: SubjectWithTeachers = {
            id,
            user_id: authUserId,
            code: input.code,
            name: input.name,
            type: input.type,
            is_mandatory: input.is_mandatory,
            counts_as: input.counts_as,
            color: input.color,
            baseline_held: input.baseline_held ?? 0,
            baseline_attended: input.baseline_attended ?? 0,
            teachers: input.teachers.map((name) => ({
              id: this.nextId("bbbbbbbb"),
              user_id: authUserId,
              subject_id: id,
              name,
            })),
          };
          this.subjects.set(id, created);
          return created;
        }),

      updateSubject: (
        userId: string,
        subjectId: string,
        input: SubjectMutationInput,
      ): Promise<SubjectWithTeachers> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.subjects.get(subjectId);
          if (existing === undefined || existing.user_id !== authUserId) {
            throw new Error("RLS violation: subject not accessible");
          }
          const updated: SubjectWithTeachers = {
            ...existing,
            code: input.code,
            name: input.name,
            type: input.type,
            is_mandatory: input.is_mandatory,
            counts_as: input.counts_as,
            color: input.color,
            baseline_held: input.baseline_held ?? 0,
            baseline_attended: input.baseline_attended ?? 0,
            teachers: input.teachers.map((name) => ({
              id: this.nextId("bbbbbbbb"),
              user_id: authUserId,
              subject_id: subjectId,
              name,
            })),
          };
          this.subjects.set(subjectId, updated);
          return updated;
        }),

      deleteSubject: (userId: string, subjectId: string): Promise<void> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.subjects.get(subjectId);
          if (existing === undefined || existing.user_id !== authUserId) {
            throw new Error("RLS violation: subject not accessible");
          }
          this.subjects.delete(subjectId);
        }),

      listTimetableRules: (userId: string): Promise<ReadonlyArray<TimetableRule>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.rules.values()].filter((rule) => rule.user_id === authUserId);
        }),

      insertTimetableRule: (
        userId: string,
        input: TimetableRuleMutationInput,
      ): Promise<TimetableRule> =>
        toPromise(() => {
          assertOwner(userId);
          const subject = this.subjects.get(input.subject_id);
          if (subject === undefined || subject.user_id !== authUserId) {
            throw new Error("Ownership FK violation: subject belongs to another user");
          }
          const id = this.nextId("cccccccc");
          const created: TimetableRule = {
            id,
            user_id: authUserId,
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
          this.rules.set(id, created);
          return created;
        }),

      updateTimetableRule: (
        userId: string,
        ruleId: string,
        input: TimetableRuleMutationInput,
      ): Promise<TimetableRule> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.rules.get(ruleId);
          if (existing === undefined || existing.user_id !== authUserId) {
            throw new Error("RLS violation: rule not accessible");
          }
          const updated: TimetableRule = {
            ...existing,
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
          this.rules.set(ruleId, updated);
          return updated;
        }),

      deleteTimetableRule: (userId: string, ruleId: string): Promise<void> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.rules.get(ruleId);
          if (existing === undefined || existing.user_id !== authUserId) {
            throw new Error("RLS violation: rule not accessible");
          }
          this.rules.delete(ruleId);
          for (const [instanceId, instance] of this.instances.entries()) {
            if (instance.rule_id === ruleId) {
              this.instances.set(instanceId, { ...instance, rule_id: null });
            }
          }
        }),

      listClassInstances: (userId: string): Promise<ReadonlyArray<ClassInstance>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.instances.values()].filter((item) => item.user_id === authUserId);
        }),

      listInstancesForRule: (
        userId: string,
        ruleId: string,
      ): Promise<ReadonlyArray<ClassInstance>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.instances.values()].filter(
            (item) => item.user_id === authUserId && item.rule_id === ruleId,
          );
        }),

      upsertInstancesIgnoreDuplicates: (
        candidates: ReadonlyArray<NewClassInstance>,
      ): Promise<void> =>
        toPromise(() => {
          for (const candidate of candidates) {
            assertOwner(candidate.user_id);
            const duplicate = [...this.instances.values()].find(
              (item) =>
                item.user_id === candidate.user_id &&
                item.rule_id === candidate.rule_id &&
                item.date === candidate.date,
            );
            if (duplicate !== undefined) {
              continue;
            }
            const id = this.nextId("dddddddd");
            this.instances.set(id, { id, ...candidate });
          }
        }),

      deleteInstancesByIds: (
        userId: string,
        instanceIds: ReadonlyArray<string>,
      ): Promise<void> =>
        toPromise(() => {
          assertOwner(userId);
          for (const id of instanceIds) {
            const existing = this.instances.get(id);
            if (existing === undefined || existing.user_id !== authUserId) {
              throw new Error("RLS violation: class instance not accessible");
            }
            this.instances.delete(id);
          }
        }),

      updateInstanceStatus: (
        userId: string,
        instanceId: string,
        status: AttendanceStatus,
      ): Promise<ClassInstance> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.instances.get(instanceId);
          if (existing === undefined || existing.user_id !== authUserId) {
            throw new Error("RLS violation: class instance not accessible");
          }
          const updated: ClassInstance = { ...existing, status };
          this.instances.set(instanceId, updated);
          return updated;
        }),
      updatePendingInstance: (
        userId: string,
        instanceId: string,
        input: NewClassInstance,
      ): Promise<ClassInstance> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.instances.get(instanceId);
          if (existing === undefined || existing.user_id !== authUserId || existing.status !== "pending") {
            throw new Error("RLS violation: pending class instance not accessible");
          }
          const updated: ClassInstance = { id: instanceId, ...input };
          this.instances.set(instanceId, updated);
          return updated;
        }),

      listCalendarEvents: (userId: string): Promise<ReadonlyArray<CalendarEvent>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.calendarEvents.values()].filter((item) => item.user_id === authUserId);
        }),

      createCalendarEvent: (
        userId: string,
        input: CalendarEventMutationInput,
      ): Promise<CalendarEvent> =>
        toPromise(() => {
          assertOwner(userId);
          const id = this.nextId("aaaaaaaa");
          const created: CalendarEvent = {
            id,
            user_id: authUserId,
            type: input.type,
            title: input.title,
            start_date: input.start_date,
            end_date: input.end_date,
            end_tbd: input.end_tbd,
            suppress_classes: input.suppress_classes,
            scope: input.scope,
            scope_target: input.scope_target,
          };
          this.calendarEvents.set(id, created);
          return created;
        }),

      updateCalendarEvent: (
        userId: string,
        eventId: string,
        input: CalendarEventMutationInput,
      ): Promise<CalendarEvent> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.calendarEvents.get(eventId);
          if (existing === undefined || existing.user_id !== authUserId) {
            throw new Error("RLS violation: calendar event not accessible");
          }
          const updated: CalendarEvent = { ...existing, ...input };
          this.calendarEvents.set(eventId, updated);
          return updated;
        }),

      deleteCalendarEvent: (userId: string, eventId: string): Promise<void> =>
        toPromise(() => {
          assertOwner(userId);
          this.calendarEvents.delete(eventId);
        }),

      listExceptions: (userId: string): Promise<ReadonlyArray<z.infer<typeof ExceptionSchema>>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.exceptions.values()].filter((item) => item.user_id === authUserId);
        }),

      createException: (
        userId: string,
        input: ExceptionMutationInput,
      ): Promise<z.infer<typeof ExceptionSchema>> =>
        toPromise(() => {
          assertOwner(userId);
          const id = this.nextId("aaaaaaaa");
          const created: z.infer<typeof ExceptionSchema> = {
            id,
            user_id: authUserId,
            date: input.date,
            rule_id: input.rule_id,
            action: input.action,
            payload: input.payload,
            note: input.note,
            source: input.source,
          };
          this.exceptions.set(id, created);
          return created;
        }),

      updateException: (
        userId: string,
        exceptionId: string,
        input: ExceptionMutationInput,
      ): Promise<z.infer<typeof ExceptionSchema>> =>
        toPromise(() => {
          assertOwner(userId);
          const existing = this.exceptions.get(exceptionId);
          if (existing === undefined || existing.user_id !== authUserId) {
            throw new Error("RLS violation: exception not accessible");
          }
          const updated: z.infer<typeof ExceptionSchema> = { ...existing, ...input };
          this.exceptions.set(exceptionId, updated);
          return updated;
        }),

      deleteException: (userId: string, exceptionId: string): Promise<void> =>
        toPromise(() => {
          assertOwner(userId);
          this.exceptions.delete(exceptionId);
        }),

      listPendingChanges: (userId: string): Promise<ReadonlyArray<PendingChange>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.pendingChanges.values()].filter((item) => item.user_id === authUserId);
        }),

      deletePendingChange: (userId: string, pendingId: string): Promise<void> =>
        toPromise(() => {
          assertOwner(userId);
          this.pendingChanges.delete(pendingId);
        }),

      listAuditLog: (userId: string): Promise<ReadonlyArray<AuditLogEntry>> =>
        toPromise(() => {
          assertOwner(userId);
          return [...this.auditLog.values()].filter((item) => item.user_id === authUserId);
        }),

      writeAuditLog: (
        userId: string,
        entity: string,
        entityId: string,
        oldData: AuditLogData,
        newData: AuditLogData,
        source: string,
      ): Promise<void> =>
        toPromise(() => {
          assertOwner(userId);
          const id = this.nextId("aaaaaaaa");
          const entry: AuditLogEntry = {
            id,
            user_id: authUserId,
            entity,
            entity_id: entityId,
            old_data: oldData,
            new_data: newData,
            source,
            created_at: new Date().toISOString(),
          };
          this.auditLog.set(id, entry);
        }),
    };
  }
}


const USER_A = "aaaaaaaa-1111-4111-8111-111111111111";
const USER_B = "bbbbbbbb-2222-4222-8222-222222222222";

function unexpectedExceptionRelease(_value: ReadonlyArray<Exception>): void {
  throw new Error("Exception read was not started");
}

function unexpectedReadNotification(): void {
  throw new Error("Exception read was not started");
}

describe("Window generation idempotency, rule edit/delete, and RLS isolation", () => {
  it("deduplicates concurrent window generation calls without creating duplicate instances", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);

    const subject = await userA.createSubject(USER_A, {
      code: "CS301",
      name: "Operating Systems",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: ["Dr. Sharma"],
    });

    await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "LT-2",
      teachers: ["Dr. Sharma"],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });

    await Promise.all([
      syncWindowInstances(userA, {
        userId: USER_A,
        semStart: "2026-08-31",
        semEnd: null,
        todayKolkata: "2026-09-01",
      }),
      syncWindowInstances(userA, {
        userId: USER_A,
        semStart: "2026-08-31",
        semEnd: null,
        todayKolkata: "2026-09-01",
      }),
      syncWindowInstances(userA, {
        userId: USER_A,
        semStart: "2026-08-31",
        semEnd: null,
        todayKolkata: "2026-09-01",
      }),
    ]);

    const generated = await userA.listClassInstances(USER_A);
    expect(generated.map((item) => item.date)).toEqual(["2026-09-01", "2026-09-08"]);
  });

  it("queues a fresh mutation sync behind a stale in-flight window sync", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const subject = await userA.createSubject(USER_A, {
      code: "CS302",
      name: "Computer Networks",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: [],
    });
    await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 302",
      teachers: [],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    let releaseExceptions = unexpectedExceptionRelease;
    let notifyRead = unexpectedReadNotification;
    let blockFirstRead = true;
    const readStarted = new Promise<void>((resolve) => { notifyRead = resolve; });
    const blockedExceptions = new Promise<ReadonlyArray<Exception>>((resolve) => { releaseExceptions = resolve; });
    const blockingBackend: AttendBackend = {
      ...userA,
      listExceptions: (userId) => {
        if (!blockFirstRead) { return userA.listExceptions(userId); }
        blockFirstRead = false;
        notifyRead();
        return blockedExceptions;
      },
    };
    const params = { userId: USER_A, semStart: "2026-08-31", semEnd: null, todayKolkata: "2026-09-01" };
    const initialSync = syncWindowInstances(blockingBackend, params);
    await readStarted;
    await userA.createException(USER_A, {
      date: "2026-09-01",
      rule_id: (await userA.listTimetableRules(USER_A))[0]?.id ?? null,
      action: "cancel",
      payload: {},
      note: null,
      source: "manual",
    });
    const refreshedSync = syncWindowInstances(blockingBackend, { ...params, refreshAfterPending: true });
    releaseExceptions([]);
    await Promise.all([initialSync, refreshedSync]);
    expect((await userA.listClassInstances(USER_A)).find((instance) => instance.date === "2026-09-01")?.status)
      .toBe("cancelled");
  });

  it("removes only future pending instances on rule edit and deletion while preserving past and marked rows", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);

    const subject = await userA.createSubject(USER_A, {
      code: "CS302",
      name: "Databases",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "emerald",
      teachers: ["Prof. Iyer"],
    });

    const rule = await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 101",
      teachers: ["Prof. Iyer"],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });

    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
    });

    const initial = await userA.listClassInstances(USER_A);
    const firstTuesday = initial.find((item) => item.date === "2026-09-01");
    expect(firstTuesday).toBeDefined();
    if (firstTuesday === undefined) {
      return;
    }

    await userA.updateInstanceStatus(USER_A, firstTuesday.id, "present");

    await updateTimetableRuleAndSync(userA, {
      userId: USER_A,
      ruleId: rule.id,
      input: {
        subject_id: subject.id,
        day_of_week: 2,
        start_time: "11:00:00",
        end_time: "12:00:00",
        location: "Room 204",
        teachers: ["Prof. Iyer"],
        recurrence: "every_week",
        anchor_week_start: "2026-08-31",
        valid_from: "2026-08-31",
        valid_to: null,
      },
      semStart: "2026-08-31",
      semEnd: null,
      nowParts: { date: "2026-09-02", time: "10:00:00" },
    });

    const afterEdit = await userA.listClassInstances(USER_A);
    expect(afterEdit.find((item) => item.date === "2026-09-01")?.start_time).toBe("09:00:00");
    expect(afterEdit.find((item) => item.date === "2026-09-01")?.status).toBe("present");
    expect(afterEdit.find((item) => item.date === "2026-09-08")?.start_time).toBe("11:00:00");
    expect(afterEdit.find((item) => item.date === "2026-09-08")?.location).toBe("Room 204");

    await deleteTimetableRuleAndCleanup(userA, {
      userId: USER_A,
      ruleId: rule.id,
      nowParts: { date: "2026-09-02", time: "10:00:00" },
    });

    const afterDelete = await userA.listClassInstances(USER_A);
    expect(afterDelete.map((item) => item.date)).toEqual(["2026-09-01"]);
    expect(afterDelete[0]?.status).toBe("present");
  });

  it("isolates rows per user and locks down recovery_codes in SQL migration RLS", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const userB = db.asUser(USER_B);

    const subjectA = await userA.createSubject(USER_A, {
      code: "CS101",
      name: "Intro",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: [],
    });

    await expect(userB.listSubjectsWithTeachers(USER_A)).rejects.toThrow("RLS violation");
    await expect(
      userB.updateSubject(USER_B, subjectA.id, {
        code: "HACK",
        name: "Tampered",
        type: "theory",
        is_mandatory: true,
        counts_as: 1,
        color: "rose",
        teachers: [],
      }),
    ).rejects.toThrow("RLS violation");

    const migrationSql = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261202000001_phase1_schema.sql"),
      "utf8",
    );
    expect(migrationSql).toContain("alter table public.profiles force row level security");
    expect(migrationSql).toContain("alter table public.recovery_codes force row level security");
    expect(migrationSql).toContain("revoke all on table public.recovery_codes from anon, authenticated");
    expect(migrationSql).not.toContain("on public.recovery_codes\n  for select");
    expect(migrationSql).toContain("unique (user_id, rule_id, date)");
  });

  it("applies exceptions without replacing past pending instance rows", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const subject = await userA.createSubject(USER_A, {
      code: "CS303",
      name: "Computer Networks",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: ["Dr. Rao"],
    });
    const rule = await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 101",
      teachers: ["Dr. Rao"],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
    });
    const initial = await userA.listClassInstances(USER_A);
    const past = initial.find((item) => item.date === "2026-09-01");
    const future = initial.find((item) => item.date === "2026-09-08");
    expect(past).toBeDefined();
    expect(future).toBeDefined();
    if (past === undefined || future === undefined) {
      return;
    }
    await userA.createException(USER_A, {
      date: past.date,
      rule_id: rule.id,
      action: "move",
      payload: { date: "2026-09-03", start_time: "11:00:00", end_time: "12:00:00" },
      note: null,
      source: "manual",
    });
    await userA.createException(USER_A, {
      date: past.date,
      rule_id: rule.id,
      action: "room_change",
      payload: { location: "Room 505" },
      note: null,
      source: "manual",
    });
    await userA.createException(USER_A, {
      date: past.date,
      rule_id: rule.id,
      action: "teacher_change",
      payload: { teachers: ["Dr. Past"] },
      note: null,
      source: "manual",
    });
    const roomException = await userA.createException(USER_A, {
      date: future.date,
      rule_id: rule.id,
      action: "room_change",
      payload: { location: "Room 404" },
      note: null,
      source: "manual",
    });
    const teacherException = await userA.createException(USER_A, {
      date: future.date,
      rule_id: rule.id,
      action: "teacher_change",
      payload: { teachers: ["Dr. Menon"] },
      note: null,
      source: "manual",
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
      nowParts: { date: "2026-09-02", time: "10:00:00" },
    });
    const updated = await userA.listClassInstances(USER_A);
    expect(updated).toHaveLength(2);
    expect(updated.find((item) => item.id === past.id)).toMatchObject({
      date: "2026-09-03",
      start_time: "11:00:00",
      end_time: "12:00:00",
      status: "pending",
      source: "moved",
      location: "Room 505",
      teachers: ["Dr. Past"],
    });
    expect(updated.find((item) => item.date === future.date)).toMatchObject({
      date: "2026-09-08",
      location: "Room 404",
      teachers: ["Dr. Menon"],
      status: "pending",
    });

    await userA.deleteException(USER_A, roomException.id);
    await userA.deleteException(USER_A, teacherException.id);
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
      nowParts: { date: "2026-09-02", time: "10:00:00" },
    });
    expect((await userA.listClassInstances(USER_A)).find((item) => item.date === future.date)).toMatchObject({
      location: "Room 101",
      teachers: ["Dr. Rao"],
    });
  });

  it("keeps generated instances when a timetable rule update fails", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const subject = await userA.createSubject(USER_A, {
      code: "CS305",
      name: "Operating Systems",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: [],
    });
    const rule = await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 101",
      teachers: [],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
    });
    const failingBackend: AttendBackend = {
      ...userA,
      updateTimetableRule: () => Promise.reject(new Error("Simulated update failure")),
    };
    await expect(updateTimetableRuleAndSync(failingBackend, {
      userId: USER_A,
      ruleId: rule.id,
      input: {
        subject_id: subject.id,
        day_of_week: 2,
        start_time: "11:00:00",
        end_time: "12:00:00",
        location: "Room 404",
        teachers: [],
        recurrence: "every_week",
        anchor_week_start: "2026-08-31",
        valid_from: "2026-08-31",
        valid_to: null,
      },
      semStart: "2026-08-31",
      semEnd: null,
      nowParts: { date: "2026-09-02", time: "10:00:00" },
    })).rejects.toThrow("Simulated update failure");
    expect(await userA.listClassInstances(USER_A)).toHaveLength(2);
  });

  it("removes future extra instances outside the rolling window when their exception is deleted", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const subject = await userA.createSubject(USER_A, {
      code: "CS306",
      name: "Computer Networks",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: [],
    });
    const rule = await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 101",
      teachers: [],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    const exception = await userA.createException(USER_A, {
      date: "2026-10-07",
      rule_id: rule.id,
      action: "extra",
      payload: { start_time: "13:00", end_time: "14:00" },
      note: null,
      source: "manual",
    });
    const sync = async (): Promise<void> => {
      await syncWindowInstances(userA, {
        userId: USER_A,
        semStart: "2026-08-31",
        semEnd: null,
        todayKolkata: "2026-09-01",
        nowParts: { date: "2026-09-02", time: "10:00:00" },
      });
    };
    await sync();
    expect((await userA.listClassInstances(USER_A)).some((instance) => instance.date === exception.date)).toBe(true);
    await userA.deleteException(USER_A, exception.id);
    await sync();
    const remaining = await userA.listClassInstances(USER_A);
    expect(remaining).toHaveLength(2);
    expect(remaining.some((instance) => instance.date === exception.date)).toBe(false);
  });

  it("keeps an actively moved future instance after its original date leaves the rolling window", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const subject = await userA.createSubject(USER_A, {
      code: "CS307",
      name: "Distributed Systems",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: [],
    });
    const rule = await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 101",
      teachers: [],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
    });
    const original = (await userA.listClassInstances(USER_A)).find((instance) => instance.date === "2026-09-01");
    if (original === undefined) { throw new Error("Expected original class"); }
    await userA.createException(USER_A, {
      date: original.date,
      rule_id: rule.id,
      action: "move",
      payload: { date: "2026-10-07", start_time: "11:00", end_time: "12:00" },
      note: null,
      source: "manual",
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
      nowParts: { date: "2026-09-02", time: "10:00:00" },
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-15",
      nowParts: { date: "2026-09-15", time: "10:00:00" },
    });
    expect((await userA.listClassInstances(USER_A)).find((instance) => instance.id === original.id)).toMatchObject({
      date: "2026-10-07",
      source: "moved",
      status: "pending",
    });
  });

  it("pre-fills legacy section-change baselines from semester start, excluding earlier classes", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    await userA.saveOnboarding(USER_A, "student", {
      program: "B.Tech",
      semester: 3,
      section: "A",
      sem_start: "2026-08-31",
      sem_end: null,
      tracking_start_date: "2026-08-31",
    });
    const legacyProfile = await userA.getProfile(USER_A);
    if (legacyProfile === null) { throw new Error("Expected profile"); }
    db.stageProfile({ ...legacyProfile, tracking_start_date: null });
    const subject = await userA.createSubject(USER_A, {
      code: "CS304",
      name: "Software Engineering",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: [],
      baseline_held: 2,
      baseline_attended: 1,
    });
    const rule = await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 101",
      teachers: [],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
    });
    const instances = await userA.listClassInstances(USER_A);
    const before = instances.find((item) => item.date === "2026-09-01");
    const onStart = instances.find((item) => item.date === "2026-09-08");
    if (before === undefined || onStart === undefined) { throw new Error("Expected generated classes"); }
    await userA.updateInstanceStatus(USER_A, before.id, "present");
    await userA.updateInstanceStatus(USER_A, onStart.id, "absent");
    await userA.upsertInstancesIgnoreDuplicates([{
      user_id: USER_A,
      rule_id: rule.id,
      subject_id: subject.id,
      date: "2026-08-25",
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 101",
      teachers: [],
      status: "present",
      source: "rule",
    }]);

    const profile = await changeSectionWithBaselines(userA, {
      userId: USER_A,
      username: "student",
      section: "B",
      trackingStartDate: "2026-09-08",
    });
    const updated = (await userA.listSubjectsWithTeachers(USER_A))[0];
    expect(profile).toMatchObject({ section: "B", tracking_start_date: "2026-09-08" });
    expect(updated).toMatchObject({ baseline_held: 3, baseline_attended: 2 });
    expect((await userA.listAuditLog(USER_A)).some((entry) => entry.entity === "profiles")).toBe(true);
  });

  it("undoes exception edits and subject baseline edits", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const originalException = await userA.createException(USER_A, {
      date: "2026-09-01",
      rule_id: "bbbbbbbb-2222-4222-8222-222222222222",
      action: "cancel",
      payload: {},
      note: null,
      source: "manual",
    });
    const updatedException = await userA.updateException(USER_A, originalException.id, {
      date: originalException.date,
      rule_id: originalException.rule_id,
      action: "room_change",
      payload: { location: "Room 404" },
      note: null,
      source: "manual",
    });
    await userA.writeAuditLog(USER_A, "exceptions", originalException.id, {
      date: originalException.date,
      rule_id: originalException.rule_id,
      action: originalException.action,
      payload: JSON.stringify(originalException.payload),
      note: null,
      source: originalException.source,
    }, {
      date: updatedException.date,
      rule_id: updatedException.rule_id,
      action: updatedException.action,
      payload: JSON.stringify(updatedException.payload),
      note: null,
      source: updatedException.source,
    }, "manual");
    const exceptionEntry = (await userA.listAuditLog(USER_A))[0];
    if (exceptionEntry === undefined) { throw new Error("Expected exception audit entry"); }
    await undoAuditEntry(userA, USER_A, exceptionEntry);
    expect((await userA.listExceptions(USER_A))[0]).toMatchObject({ action: "cancel", payload: {} });

    const subject = await userA.createSubject(USER_A, {
      code: "CS307",
      name: "Software Engineering",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: [],
      baseline_held: 2,
      baseline_attended: 1,
    });
    const subjectInput: SubjectMutationInput = {
      code: subject.code,
      name: subject.name,
      type: subject.type,
      is_mandatory: subject.is_mandatory,
      counts_as: subject.counts_as,
      color: "sky",
      teachers: [],
      baseline_held: 2,
      baseline_attended: 1,
    };
    await userA.updateSubject(USER_A, subject.id, { ...subjectInput, baseline_held: 5, baseline_attended: 4 });
    await userA.writeAuditLog(USER_A, "subjects", subject.id, subjectInput, {
      ...subjectInput,
      baseline_held: 5,
      baseline_attended: 4,
    }, "manual");
    const auditEntries = await userA.listAuditLog(USER_A);
    const subjectEntry = auditEntries[1];
    if (subjectEntry === undefined) { throw new Error("Expected subject audit entry"); }
    await undoAuditEntry(userA, USER_A, subjectEntry);
    expect((await userA.listSubjectsWithTeachers(USER_A))[0]).toMatchObject({ baseline_held: 2, baseline_attended: 1 });
  });

  it("writes audit entries and undoes a calendar update", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const original: CalendarEventMutationInput = {
      type: "exam",
      title: "Mid semester",
      start_date: "2026-09-01",
      end_date: "2026-09-03",
      end_tbd: false,
      suppress_classes: true,
      scope: "full_period",
      scope_target: null,
    };
    const event = await userA.createCalendarEvent(USER_A, original);
    await userA.updateCalendarEvent(USER_A, event.id, { ...original, title: "Mid semester revised" });
    await userA.writeAuditLog(USER_A, "calendar_events", event.id, {
      ...original,
      scope_target: null,
    }, {
      ...original,
      title: "Mid semester revised",
      scope_target: null,
    }, "manual");
    const entry = (await userA.listAuditLog(USER_A))[0];
    if (entry === undefined) { throw new Error("Expected audit entry"); }
    await undoAuditEntry(userA, USER_A, entry);
    expect((await userA.listCalendarEvents(USER_A))[0]?.title).toBe("Mid semester");
  });
});

describe("Phase 4 chat proposal lifecycle", () => {
  it("confirm, discard, and partial failure protect the pending proposal lifecycle", async () => {
    const db = new RlsInMemoryDatabase();
    const userA = db.asUser(USER_A);
    const subject = await userA.createSubject(USER_A, {
      code: "CS401",
      name: "Distributed Systems",
      type: "theory",
      is_mandatory: true,
      counts_as: 1,
      color: "sky",
      teachers: ["Dr. Rao"],
    });
    await userA.insertTimetableRule(USER_A, {
      subject_id: subject.id,
      day_of_week: 2,
      start_time: "09:00:00",
      end_time: "10:00:00",
      location: "Room 401",
      teachers: ["Dr. Rao"],
      recurrence: "every_week",
      anchor_week_start: "2026-08-31",
      valid_from: "2026-08-31",
      valid_to: null,
    });
    await syncWindowInstances(userA, {
      userId: USER_A,
      semStart: "2026-08-31",
      semEnd: null,
      todayKolkata: "2026-09-01",
    });
    const instance = (await userA.listClassInstances(USER_A))[0];
    if (instance === undefined) { throw new Error("Expected generated class instance"); }
    const [subjects, timetableRules, classInstances, calendarEvents, exceptions] = await Promise.all([
      userA.listSubjectsWithTeachers(USER_A),
      userA.listTimetableRules(USER_A),
      userA.listClassInstances(USER_A),
      userA.listCalendarEvents(USER_A),
      userA.listExceptions(USER_A),
    ]);
    const context = buildChatContext({
      currentDate: "2026-09-01",
      subjects,
      timetableRules,
      classInstances,
      calendarEvents,
      exceptions,
    });
    const pending: PendingChange = {
      id: "99999999-9999-4999-8999-999999999999",
      user_id: USER_A,
      proposal: {
        summary: "Mark CS401 present.",
        actions: [{ type: "mark_attendance", instance_id: instance.id, status: "present" }],
        warnings: [],
      },
      created_at: "2026-09-01T09:00:00.000Z",
    };
    db.stagePendingChange(pending);
    await applyChatProposal({
      backend: userA,
      userId: USER_A,
      pending,
      context,
      semStart: "2026-08-31",
      semEnd: null,
      nowParts: { date: "2026-09-01", time: "10:00:00" },
    });
    expect((await userA.listClassInstances(USER_A))[0]?.status).toBe("present");
    expect(await userA.listPendingChanges(USER_A)).toEqual([]);
    const confirmedAudits = await userA.listAuditLog(USER_A);
    expect(confirmedAudits).toHaveLength(1);
    expect(confirmedAudits[0]).toMatchObject({
      entity: "class_instances",
      entity_id: instance.id,
      old_data: { status: "pending" },
      new_data: { status: "present" },
      source: "chat",
    });

    const discarded: PendingChange = {
      ...pending,
      id: "88888888-8888-4888-8888-888888888888",
      proposal: {
        ...pending.proposal,
        actions: [{ type: "mark_attendance", instance_id: instance.id, status: "absent" }],
      },
    };
    db.stagePendingChange(discarded);
    await discardChatProposal(userA, USER_A, discarded.id);
    expect(await userA.listPendingChanges(USER_A)).toEqual([]);
    expect((await userA.listClassInstances(USER_A))[0]?.status).toBe("present");
    expect(await userA.listAuditLog(USER_A)).toEqual(confirmedAudits);
    expect(await userA.listExceptions(USER_A)).toEqual([]);

    const partial: PendingChange = {
      ...pending,
      id: "77777777-7777-4777-8777-777777777777",
      proposal: {
        summary: "Add a holiday and mark CS401 absent.",
        actions: [
          {
            type: "create_calendar_event",
            input: {
              type: "holiday",
              title: "Founders Day",
              start_date: "2026-09-10",
              end_date: null,
              end_tbd: false,
              suppress_classes: true,
              scope: "single_day",
              scope_target: { date: "2026-09-10" },
            },
          },
          { type: "mark_attendance", instance_id: instance.id, status: "absent" },
        ],
        warnings: [],
      },
    };
    db.stagePendingChange(partial);
    const failingBackend: AttendBackend = {
      ...userA,
      updateInstanceStatus: () => Promise.reject(new Error("Simulated attendance failure")),
    };
    const partialParams = {
      backend: failingBackend,
      userId: USER_A,
      pending: partial,
      context,
      semStart: "2026-08-31",
      semEnd: null,
      nowParts: { date: "2026-09-01", time: "10:00:00" },
    };
    await expect(applyChatProposal(partialParams)).rejects.toThrow("cleared to prevent duplicate writes");
    expect(await userA.listPendingChanges(USER_A)).toEqual([]);
    expect(await userA.listCalendarEvents(USER_A)).toHaveLength(1);
    expect((await userA.listClassInstances(USER_A))[0]?.status).toBe("present");
    await expect(applyChatProposal(partialParams)).rejects.toThrow("already resolved");
    expect(await userA.listCalendarEvents(USER_A)).toHaveLength(1);
  });
});

