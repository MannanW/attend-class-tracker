# Attend — Phase 1

## Deliverable
Build the first usable release of Attend: a mobile-first, dark-only attendance tracker with username sign-in, onboarding, subject setup, weekly timetable rules, generated class instances, and attendance tracking. Replace the starter page with the actual app; do not add placeholder screens for deferred features.

## Work
1. **Cloud and account flow**
   - Enable Lovable Cloud for accounts and persistent data.
   - Use normalized lowercase usernames mapped to the requested internal `@users.invalid` address, with username/password sign-up and sign-in.
   - Add a live username-availability result that reveals only whether the requested name is available.
   - Generate a recovery code at sign-up and show it once with an “I saved it” acknowledgment. Hash it only server-side, and store the hash in a separate recovery-code table with no user SELECT policy. Do not add a recovery/reset flow. Email-confirmation settings remain under the user's control in the Cloud dashboard.
2. **Onboarding and private data**
   - Collect program, semester 1–8, section, semester start, and optional end date.
   - Create the requested profile, subject, teacher, timetable-rule, class-instance, and recovery-code records with ownership constraints and row-level access limited to the owning account. Keep the recovery-code hash inaccessible through user reads. Preserve requested defaults, enumerations, and the unique class-instance key.
   - Apply database changes using Lovable-managed schema tooling. The repository's `AGENTS.md` prohibits hand-editing migration files, so this plan does not add files under `supabase/migrations/`.
3. **Timetable and date generation**
   - Add a manual weekly timetable editor for weekdays, times, location, teachers, recurrence, anchor week, and validity dates.
   - On app open, ensure instances only between `sem_start` and `sem_end` when present, for the current and next Monday-based week. Apply alternate-week parity against the anchor Monday and respect `valid_from`/`valid_to`.
   - Make generation idempotent with insert-on-conflict-do-nothing using the unique `(user_id, rule_id, date)` key. Never delete past instances.
   - On rule edit or deletion, remove only future pending instances for that rule; preserve past instances and all instances with attendance marked. Regenerate future pending instances from the edited rule; on deletion, remove them without replacement.
   - Validate that each rule ends after it starts and that same-weekday rules cannot overlap in time when their validity periods and recurrence schedules overlap.
   - Treat class dates as Asia/Kolkata calendar dates, avoiding UTC date conversion. Use Monday week starts and order today's classes by time.
4. **Attendance screens**
   - Home shows only today's classes, with location, every teacher name, a “Now” badge, and Present/Absent/Proxy/Cancelled actions. Keep unmarked past classes visible. Before the semester begins, show the days remaining.
   - Attendance shows one card per subject with percentage and weighted counts. Exclude cancelled and pending classes from held totals; count present and proxy toward attendance. Show “No classes yet” for zero held classes, actionable miss/recovery guidance for mandatory subjects, and a danger state when safe misses are at or below the profile's danger margin. Keep non-mandatory subjects muted without warnings.
   - Subjects supports add/edit for code, name, theory/lab type, mandatory status, and teachers.
5. **Appearance and navigation**
   - Use a compact, polished, dark-only interface, with mobile-first navigation across Home, Attendance, Subjects, and Timetable. Keep all colors in the app's semantic design tokens.
6. **Tests and verification**
   - Add and run focused tests for the specified formula examples (9/12 = 75% and 0 misses; 6/10 = 6 classes to recover; 18/20 = 4 misses), zero held classes, alternate-week generation, and validity-date boundaries.
   - Also test that a 00:30 Asia/Kolkata “today” resolves to the correct Kolkata calendar date, concurrent window generation cannot duplicate instances, unsafe overlaps are rejected, and one user cannot read another user's rows.
   - Run the project's lint and relevant tests, check the latest build diagnostics, and verify the core account-to-attendance flow in the preview.

## Later phases (not included in this approval)
1. **Phase 1 — this plan:** Auth, onboarding, subjects, manual timetable, window generation, Home, Attendance, and the tests listed above.
2. **Phase 2:** Calendar, exceptions, exam scopes, baselines, audit history/undo, and recovery-code reset.
3. **Phase 3:** Timetable screenshot and academic-calendar PDF parsing with editable review screens and manual-entry fallbacks.
4. **Phase 4:** Chat proposals with explicit confirm/discard before any changes are saved.
5. **Phase 5:** Public section templates and cloning.
6. **Phase 6:** Reports, backup/restore, and semester reset.
7. **Phase 7:** PWA installability, offline cache/queue, and sync-conflict handling.
8. **Phase 8:** Strict CSP and final security review.

## Explicitly out of scope for Phase 1
Edge Functions, OCR, chat, offline sync, PWA support, exams, baselines, reports, and any placeholder UI for those features.

## Technical notes
- Keep the existing TanStack Start, React, TypeScript, Tailwind v4, and shadcn foundation.
- Put signed-in screens behind the Cloud-managed authenticated area; keep the sign-in/onboarding entry public.
- Use Asia/Kolkata date-only values and Monday week starts consistently from generation through display.
