drop function if exists public.is_username_available(public.citext);
drop function if exists public.is_username_available(text);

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

notify pgrst, 'reload schema';