-- 1. Enumerations
do $$
begin
  if not exists (
    select 1 from pg_type where typname = 'calendar_event_type' and typnamespace = 'public'::regnamespace
  ) then
    create type public.calendar_event_type as enum ('holiday', 'break', 'exam', 'event');
  end if;

  if not exists (
    select 1 from pg_type where typname = 'calendar_event_scope' and typnamespace = 'public'::regnamespace
  ) then
    create type public.calendar_event_scope as enum ('full_period', 'single_day', 'single_slot');
  end if;

  if not exists (
    select 1 from pg_type where typname = 'exception_action' and typnamespace = 'public'::regnamespace
  ) then
    create type public.exception_action as enum ('cancel', 'move', 'extra', 'room_change', 'teacher_change');
  end if;

  if not exists (
    select 1 from pg_type where typname = 'exception_source' and typnamespace = 'public'::regnamespace
  ) then
    create type public.exception_source as enum ('manual', 'chat', 'ocr');
  end if;
end
$$;

-- 2. Calendar events
create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type public.calendar_event_type not null,
  title text not null check (char_length(trim(title)) > 0),
  start_date date not null,
  end_date date,
  end_tbd boolean not null default false,
  suppress_classes boolean not null default true,
  scope public.calendar_event_scope not null default 'full_period',
  scope_target jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint calendar_events_dates_valid check (end_date is null or end_date >= start_date)
);

create index if not exists calendar_events_user_dates_idx
  on public.calendar_events (user_id, start_date, end_date);

drop trigger if exists calendar_events_touch_updated_at on public.calendar_events;
create trigger calendar_events_touch_updated_at
  before update on public.calendar_events
  for each row execute function public.touch_updated_at();

alter table public.calendar_events enable row level security;
alter table public.calendar_events force row level security;

drop policy if exists calendar_events_select_own on public.calendar_events;
create policy calendar_events_select_own on public.calendar_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists calendar_events_insert_own on public.calendar_events;
create policy calendar_events_insert_own on public.calendar_events
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists calendar_events_update_own on public.calendar_events;
create policy calendar_events_update_own on public.calendar_events
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists calendar_events_delete_own on public.calendar_events;
create policy calendar_events_delete_own on public.calendar_events
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Schedule exceptions
create table if not exists public.exceptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  rule_id uuid references public.timetable_rules(id) on delete set null,
  action public.exception_action not null default 'cancel',
  payload jsonb not null default '{}'::jsonb,
  note text,
  source public.exception_source not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists exceptions_user_date_idx
  on public.exceptions (user_id, date);

drop trigger if exists exceptions_touch_updated_at on public.exceptions;
create trigger exceptions_touch_updated_at
  before update on public.exceptions
  for each row execute function public.touch_updated_at();

alter table public.exceptions enable row level security;
alter table public.exceptions force row level security;

drop policy if exists exceptions_select_own on public.exceptions;
create policy exceptions_select_own on public.exceptions
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists exceptions_insert_own on public.exceptions;
create policy exceptions_insert_own on public.exceptions
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists exceptions_update_own on public.exceptions;
create policy exceptions_update_own on public.exceptions
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists exceptions_delete_own on public.exceptions;
create policy exceptions_delete_own on public.exceptions
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 4. Baselines on subjects
alter table public.subjects
  add column if not exists baseline_held integer not null default 0 check (baseline_held >= 0);

alter table public.subjects
  add column if not exists baseline_attended integer not null default 0 check (baseline_attended >= 0 and baseline_attended <= baseline_held);

-- 5. Tracking start date on profiles
alter table public.profiles
  add column if not exists tracking_start_date date;

-- 6. Audit log (append-only)
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entity text not null check (char_length(trim(entity)) > 0),
  entity_id uuid not null,
  old_data jsonb,
  new_data jsonb,
  source text not null default 'manual',
  created_at timestamptz not null default now()
);

create index if not exists audit_log_user_created_idx
  on public.audit_log (user_id, created_at desc);

alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;

drop policy if exists audit_log_select_own on public.audit_log;
create policy audit_log_select_own on public.audit_log
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists audit_log_insert_own on public.audit_log;
create policy audit_log_insert_own on public.audit_log
  for insert to authenticated
  with check ((select auth.uid()) = user_id);