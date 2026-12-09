-- Daily score history for Countries.COM.
-- Run in the Supabase SQL editor (or via `supabase db push`).
-- The FastAPI backend writes with the service role; clients never touch this table.

create table if not exists public.daily_scores (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  total integer not null check (total >= 0),
  rounds integer not null check (rounds > 0),
  user_id uuid references auth.users (id) on delete set null,
  anon_id text,
  created_at timestamptz not null default now(),
  check (user_id is not null or anon_id is not null)
);

create unique index if not exists daily_scores_user_day
  on public.daily_scores (date, user_id)
  where user_id is not null;

create unique index if not exists daily_scores_anon_day
  on public.daily_scores (date, anon_id)
  where user_id is null and anon_id is not null;

create index if not exists daily_scores_date on public.daily_scores (date);

alter table public.daily_scores enable row level security;
-- No policies: anon/authenticated cannot read or write. Service role bypasses RLS.

create or replace function public.upsert_daily_score(
  p_date date,
  p_total integer,
  p_rounds integer,
  p_user_id uuid default null,
  p_anon_id text default null
)
returns public.daily_scores
language plpgsql
security definer
set search_path = public
as $$
declare
  row public.daily_scores;
begin
  if p_total is null or p_rounds is null or p_rounds <= 0 then
    raise exception 'total and rounds are required';
  end if;

  if p_user_id is not null then
    insert into public.daily_scores as ds (date, total, rounds, user_id, anon_id)
    values (p_date, p_total, p_rounds, p_user_id, p_anon_id)
    on conflict (date, user_id) where user_id is not null
    do update set
      total = greatest(ds.total, excluded.total),
      rounds = excluded.rounds,
      anon_id = coalesce(excluded.anon_id, ds.anon_id)
    returning * into row;
  elsif p_anon_id is not null and length(p_anon_id) > 0 then
    insert into public.daily_scores as ds (date, total, rounds, anon_id)
    values (p_date, p_total, p_rounds, p_anon_id)
    on conflict (date, anon_id) where user_id is null and anon_id is not null
    do update set
      total = greatest(ds.total, excluded.total),
      rounds = excluded.rounds
    returning * into row;
  else
    raise exception 'user_id or anon_id required';
  end if;

  return row;
end;
$$;

revoke all on function public.upsert_daily_score(date, integer, integer, uuid, text) from public;
grant execute on function public.upsert_daily_score(date, integer, integer, uuid, text) to service_role;
