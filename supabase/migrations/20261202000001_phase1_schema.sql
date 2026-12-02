-- Attend Phase 1 Schema: Auth profiles, recovery codes, subjects, teachers, timetable rules, class instances, and strict RLS.

create extension if not exists citext;
create extension if not exists pgcrypto;

-- Enumerations
do $$
begin
  if not exists (select 1 from pg_type where typname = 'subject_type' and typnamespace = 'public'::regnamespace) then
    create type public.subject_type as enum ('theory', 'lab');
  end if;

  if not exists (select 1 from pg_type where typname = 'recurrence_type' and typnamespace = 'public'::regnamespace) then
    create type public.recurrence_type as enum ('every_week', 'alternate');
  end if;

  if not exists (select 1 from pg_type where typname = 'attendance_status' and typnamespace = 'public'::regnamespace) then
    create type public.attendance_status as enum ('pending', 'present', 'absent', 'proxy', 'cancelled');
  end if;

  if not exists (select 1 from pg_type where typname = 'instance_source' and typnamespace = 'public'::regnamespace) then
    create type public.instance_source as enum ('rule', 'extra', 'moved');
  end if;
end
$$;

-- Shared updated_at trigger
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- 1. Profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username citext not null unique,
  program text,
  section text,
  semester integer check (semester is null or (semester >= 1 and semester <= 8)),
  sem_start date,
  sem_end date,
  threshold integer not null default 75 check (threshold >= 1 and threshold <= 100),
  danger_margin integer not null default 2 check (danger_margin >= 0),
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_lowercase check (username::text = lower(username::text)),
  constraint profiles_username_format check (username::text ~ '^[a-z0-9_.-]{3,32}$'),
  constraint profiles_sem_dates_valid check (sem_end is null or sem_start is null or sem_end >= sem_start)
);

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- 2. Recovery codes (server-side hash only, no user SELECT policy)
create table if not exists public.recovery_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code_hash text not null,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);

-- 3. Subjects
create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code text not null check (char_length(trim(code)) > 0),
  name text not null check (char_length(trim(name)) > 0),
  type public.subject_type not null default 'theory',
  is_mandatory boolean not null default true,
  counts_as integer not null default 1 check (counts_as >= 1),
  color text not null default 'sky',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subjects_id_user_unique unique (id, user_id)
);

create unique index if not exists subjects_user_code_uidx
  on public.subjects (user_id, lower(trim(code)));

drop trigger if exists subjects_touch_updated_at on public.subjects;
create trigger subjects_touch_updated_at
  before update on public.subjects
  for each row execute function public.touch_updated_at();

-- 4. Subject teachers
create table if not exists public.subject_teachers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null,
  name text not null check (char_length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  constraint subject_teachers_subject_owner_fk
    foreign key (subject_id, user_id)
    references public.subjects(id, user_id)
    on delete cascade
);

create unique index if not exists subject_teachers_unique_name_uidx
  on public.subject_teachers (subject_id, lower(trim(name)));

-- 5. Timetable rules
create table if not exists public.timetable_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null,
  day_of_week integer not null check (day_of_week >= 1 and day_of_week <= 5),
  start_time time not null,
  end_time time not null,
  location text not null default '',
  teachers text[] not null default '{}',
  recurrence public.recurrence_type not null default 'every_week',
  anchor_week_start date not null,
  valid_from date not null,
  valid_to date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint timetable_rules_subject_owner_fk
    foreign key (subject_id, user_id)
    references public.subjects(id, user_id)
    on delete cascade,
  constraint timetable_rules_time_valid check (end_time > start_time),
  constraint timetable_rules_validity_dates check (valid_to is null or valid_to >= valid_from)
);

drop trigger if exists timetable_rules_touch_updated_at on public.timetable_rules;
create trigger timetable_rules_touch_updated_at
  before update on public.timetable_rules
  for each row execute function public.touch_updated_at();

-- Overlap guard for same-weekday timetable rules whose validity periods and recurrence schedules overlap
create or replace function public.validate_timetable_rule_overlap()
returns trigger
language plpgsql
as $$
declare
  conflict_record record;
  overlap_start date;
  overlap_end date;
  new_anchor_monday date;
  existing_anchor_monday date;
  week_diff integer;
  first_matching_date date;
  delta_days integer;
begin
  new_anchor_monday := new.anchor_week_start - ((extract(isodow from new.anchor_week_start)::integer) - 1);

  for conflict_record in
    select id, start_time, end_time, recurrence, anchor_week_start, valid_from, valid_to
    from public.timetable_rules
    where user_id = new.user_id
      and day_of_week = new.day_of_week
      and id <> new.id
      and start_time < new.end_time
      and new.start_time < end_time
  loop
    overlap_start := greatest(new.valid_from, conflict_record.valid_from);
    overlap_end := least(
      coalesce(new.valid_to, '9999-12-31'::date),
      coalesce(conflict_record.valid_to, '9999-12-31'::date)
    );

    if overlap_start <= overlap_end then
      if new.recurrence = 'alternate' and conflict_record.recurrence = 'alternate' then
        existing_anchor_monday :=
          conflict_record.anchor_week_start - ((extract(isodow from conflict_record.anchor_week_start)::integer) - 1);
        week_diff := ((new_anchor_monday - existing_anchor_monday) / 7);
        if abs(week_diff) % 2 <> 0 then
          continue;
        end if;
      end if;

      delta_days := (new.day_of_week - extract(isodow from overlap_start)::integer + 7) % 7;
      first_matching_date := overlap_start + delta_days;

      if first_matching_date <= overlap_end then
        if new.recurrence = 'alternate' and conflict_record.recurrence = 'every_week' then
          -- Verify at least one matching alternate week falls inside [overlap_start, overlap_end]
          if abs(((first_matching_date - ((extract(isodow from first_matching_date)::integer) - 1)) - new_anchor_monday) / 7) % 2 <> 0 then
            first_matching_date := first_matching_date + 7;
          end if;
        elsif new.recurrence = 'every_week' and conflict_record.recurrence = 'alternate' then
          existing_anchor_monday :=
            conflict_record.anchor_week_start - ((extract(isodow from conflict_record.anchor_week_start)::integer) - 1);
          if abs(((first_matching_date - ((extract(isodow from first_matching_date)::integer) - 1)) - existing_anchor_monday) / 7) % 2 <> 0 then
            first_matching_date := first_matching_date + 7;
          end if;
        elsif new.recurrence = 'alternate' and conflict_record.recurrence = 'alternate' then
          if abs(((first_matching_date - ((extract(isodow from first_matching_date)::integer) - 1)) - new_anchor_monday) / 7) % 2 <> 0 then
            first_matching_date := first_matching_date + 7;
          end if;
        end if;

        if first_matching_date <= overlap_end then
          raise exception 'Timetable rule overlaps an existing rule on the same weekday, time range, validity window, and recurrence schedule';
        end if;
      end if;
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists timetable_rules_overlap_guard on public.timetable_rules;
create trigger timetable_rules_overlap_guard
  before insert or update on public.timetable_rules
  for each row execute function public.validate_timetable_rule_overlap();

-- 6. Class instances
create table if not exists public.class_instances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  rule_id uuid references public.timetable_rules(id) on delete set null,
  subject_id uuid not null,
  date date not null,
  start_time time not null,
  end_time time not null,
  location text not null default '',
  teachers text[] not null default '{}',
  status public.attendance_status not null default 'pending',
  source public.instance_source not null default 'rule',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint class_instances_subject_owner_fk
    foreign key (subject_id, user_id)
    references public.subjects(id, user_id)
    on delete cascade,
  constraint class_instances_time_valid check (end_time > start_time),
  constraint class_instances_user_rule_date_unique unique (user_id, rule_id, date)
);

create index if not exists class_instances_user_date_idx
  on public.class_instances (user_id, date, start_time);

create index if not exists class_instances_rule_status_date_idx
  on public.class_instances (rule_id, status, date);

drop trigger if exists class_instances_touch_updated_at on public.class_instances;
create trigger class_instances_touch_updated_at
  before update on public.class_instances
  for each row execute function public.touch_updated_at();

-- Username availability RPC (reveals only boolean availability)
create or replace function public.is_username_available(candidate text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized text;
begin
  normalized := lower(trim(coalesce(candidate, '')));
  if normalized !~ '^[a-z0-9_.-]{3,32}$' then
    return false;
  end if;
  return not exists (
    select 1
    from public.profiles
    where username = normalized::citext
  );
end;
$$;

revoke all on function public.is_username_available(text) from public;
grant execute on function public.is_username_available(text) to anon, authenticated;

-- Row Level Security
alter table public.profiles enable row level security;
alter table public.profiles force row level security;

alter table public.recovery_codes enable row level security;
alter table public.recovery_codes force row level security;

alter table public.subjects enable row level security;
alter table public.subjects force row level security;

alter table public.subject_teachers enable row level security;
alter table public.subject_teachers force row level security;

alter table public.timetable_rules enable row level security;
alter table public.timetable_rules force row level security;

alter table public.class_instances enable row level security;
alter table public.class_instances force row level security;

-- Lock down recovery_codes completely for anon and authenticated clients
revoke all on table public.recovery_codes from anon, authenticated;

-- Profiles policies
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists profiles_delete_own on public.profiles;
create policy profiles_delete_own on public.profiles
  for delete to authenticated
  using ((select auth.uid()) = id);

-- Subjects policies
drop policy if exists subjects_select_own on public.subjects;
create policy subjects_select_own on public.subjects
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists subjects_insert_own on public.subjects;
create policy subjects_insert_own on public.subjects
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists subjects_update_own on public.subjects;
create policy subjects_update_own on public.subjects
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists subjects_delete_own on public.subjects;
create policy subjects_delete_own on public.subjects
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Subject teachers policies
drop policy if exists subject_teachers_select_own on public.subject_teachers;
create policy subject_teachers_select_own on public.subject_teachers
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists subject_teachers_insert_own on public.subject_teachers;
create policy subject_teachers_insert_own on public.subject_teachers
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists subject_teachers_update_own on public.subject_teachers;
create policy subject_teachers_update_own on public.subject_teachers
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists subject_teachers_delete_own on public.subject_teachers;
create policy subject_teachers_delete_own on public.subject_teachers
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Timetable rules policies
drop policy if exists timetable_rules_select_own on public.timetable_rules;
create policy timetable_rules_select_own on public.timetable_rules
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists timetable_rules_insert_own on public.timetable_rules;
create policy timetable_rules_insert_own on public.timetable_rules
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists timetable_rules_update_own on public.timetable_rules;
create policy timetable_rules_update_own on public.timetable_rules
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists timetable_rules_delete_own on public.timetable_rules;
create policy timetable_rules_delete_own on public.timetable_rules
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Class instances policies
drop policy if exists class_instances_select_own on public.class_instances;
create policy class_instances_select_own on public.class_instances
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists class_instances_insert_own on public.class_instances;
create policy class_instances_insert_own on public.class_instances
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists class_instances_update_own on public.class_instances;
create policy class_instances_update_own on public.class_instances
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists class_instances_delete_own on public.class_instances;
create policy class_instances_delete_own on public.class_instances
  for delete to authenticated
  using ((select auth.uid()) = user_id);
