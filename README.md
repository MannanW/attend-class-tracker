# Attend Class Tracker

Attend is a mobile-first, dark-mode attendance tracker built with TanStack Start, React, TypeScript, Tailwind v4, shadcn/ui, and Supabase. Phases 1-3 are implemented: authentication and recovery, onboarding and attendance tracking, calendar events and exceptions, baselines and audit Undo, plus OCR timetable/calendar imports with editable review screens.

AUTH
- Username + password. Map username to the internal email username@users.invalid (lowercased). I will disable email confirmation in the Supabase dashboard myself.
- profiles.username is citext and unique (case-insensitive). Add a live availability check on signup.
- At signup, generate a one-time recovery code, show it once with an "I saved it" checkbox, and store only a bcrypt hash (never plain text). Password reset verifies and rotates the code server-side.

ONBOARDING
Program, semester (1-8), section, semester start date, optional end date.

DATA (RLS on every table; users access only their own rows; include migrations)
profiles(id, username, recovery_code_hash, program, section, semester, sem_start, sem_end, threshold default 75, danger_margin default 2)
subjects(id, user_id, code, name, type theory|lab, is_mandatory default true, counts_as default 1, color)
subject_teachers(id, subject_id, name)
timetable_rules(id, user_id, subject_id, day_of_week 1-5, start_time, end_time, location, teachers text[], recurrence every_week|alternate, anchor_week_start date, valid_from, valid_to)
class_instances(id, user_id, rule_id, subject_id, date, start_time, end_time, location, teachers text[], status pending|present|absent|proxy|cancelled, unique(user_id, rule_id, date))

DATES
All class dates are DATE in Asia/Kolkata, never converted through UTC. Weeks start on Monday. A rule with alternate recurrence occurs when the whole-week difference between the Monday of anchor_week_start and the Monday of the target date is even.

WINDOW
On app open, ensure class_instances exist for the current and next week from the active rules (respect valid_from/valid_to and recurrence). Never delete past instances.

MATH (per subject; A = present + proxy, weighted by counts_as; H = held, excluding cancelled and pending)
percentage = A/H*100; safeMisses = max(0, floor(4A/3 - H)); recover = max(0, ceil(3H - 4A)); if H = 0 show "No classes yet".

SCREENS
Home: only today's classes by time (time, subject, location, all teacher names, Present/Absent/Proxy/Cancelled buttons, "Now" badge, unmarked past classes remain visible). Before sem_start show "Semester starts in N days".
Attendance: one card per subject with percentage, counts, "You can miss N more" or "Attend next N to reach 75%". Non-mandatory subjects are muted with no warnings. Danger zone when safeMisses <= danger_margin.
Subjects: add/edit code, name, type, mandatory flag, teachers.
Timetable: manual weekly rule editor with recurrence and anchor week.

TESTS (must pass)
Attendance formulas (A=9,H=12 gives 75% and 0 misses; A=6,H=10 gives 6 to recover; A=18,H=20 gives 4 misses), alternate-week generation, valid_from/valid_to, and the H=0 case.

This project was built with [Lovable](https://lovable.dev).

## Phase 2 and Phase 3

- Calendar events support full-period, single-day, and single-slot suppression, open-ended exam review, and PDF import.
- One-off exceptions support cancellation, moves, extra classes, room changes, and teacher changes.
- Mid-semester baselines and section changes preserve historical attendance without double counting.
- Append-only audit history supports Undo for reversible calendar, exception, and subject edits.
- Timetable screenshots support canvas crop/downscale, OCR parsing, editable review, retry, and manual fallback.

Database schema changes are managed through Lovable. Do not hand-edit `supabase/migrations/`; apply reviewed incremental SQL through Lovable or the Supabase SQL Editor.

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/d52d6136-2f26-4d02-a4f9-9f0287c398de).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
