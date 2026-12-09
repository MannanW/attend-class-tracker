-- Fix: add is_username_available RPC so the username availability check
-- works when the service-role admin client is not available in server functions.
create or replace function public.is_username_available(candidate public.citext)
returns boolean
language plpgsql
as 
begin
  return not exists (select 1 from public.profiles where username = candidate);
end;
;
