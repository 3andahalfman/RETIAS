-- One counter per user and service. Only the Edge Function can consume quota.
create table public.retias_ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  service text not null check (service in ('text', 'speech')),
  minute_start timestamptz not null,
  minute_count integer not null,
  day_start date not null,
  day_count integer not null,
  primary key (user_id, service)
);
alter table public.retias_ai_usage enable row level security;
revoke all on public.retias_ai_usage from public, anon, authenticated;
grant select, insert, update on public.retias_ai_usage to service_role;

create function public.consume_retias_ai_quota(
  p_user_id uuid, p_service text, p_per_minute integer, p_per_day integer
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  bucket timestamptz := date_trunc('minute', now());
  today date := (now() at time zone 'UTC')::date;
begin
  insert into public.retias_ai_usage as usage
    (user_id, service, minute_start, minute_count, day_start, day_count)
  values (p_user_id, p_service, bucket, 1, today, 1)
  on conflict (user_id, service) do update set
    minute_count = case when usage.minute_start = bucket then usage.minute_count + 1 else 1 end,
    minute_start = bucket,
    day_count = case when usage.day_start = today then usage.day_count + 1 else 1 end,
    day_start = today
  where (usage.minute_start <> bucket or usage.minute_count < p_per_minute)
    and (usage.day_start <> today or usage.day_count < p_per_day);
  return found;
end;
$$;
revoke all on function public.consume_retias_ai_quota(uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_retias_ai_quota(uuid, text, integer, integer)
  to service_role;
notify pgrst, 'reload schema';
