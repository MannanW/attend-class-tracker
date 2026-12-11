# Routes

TanStack Start uses **file-based routing**. The root layout is `__root.tsx`;
the `_app.tsx` layout protects authenticated screens and renders `AppShell`.

## Conventions

| File | URL |
| --- | --- |
| `auth.tsx` | `/auth` |
| `onboarding.tsx` | `/onboarding` |
| `_app/index.tsx` | `/` |
| `_app/attendance.tsx` | `/attendance` |
| `_app/subjects.tsx` | `/subjects` |
| `_app/timetable.tsx` | `/timetable` |
| `_app/calendar.tsx` | `/calendar` |
| `_app/audit.tsx` | `/audit` |
| `_app/timetable-import.tsx` | `/timetable-import` |
| `_app/calendar-import.tsx` | `/calendar-import` |

`routeTree.gen.ts` is auto-generated. Don't edit it by hand.
