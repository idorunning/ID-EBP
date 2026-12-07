-- Events calendar (7 December 2026). Additive only:
--  * five new nullable columns on public.events (no default, so no existing row is rewritten);
--  * a new read function, public.explore_events_calendar();
--  * a staging table and two functions for a weekly link check that only ever writes
--    to staging.event_link_checks.
-- No existing row, column, constraint, function, policy or cron job is changed.

-- Give up rather than queue behind live traffic if public.events is busy.
set local lock_timeout = '5s';

alter table public.events
  add column if not exists description text,
  add column if not exists format text,
  add column if not exists cost text,
  add column if not exists cfp_deadline date,
  add column if not exists language text;

comment on column public.events.description is 'Original, neutral summary in ID-EBP''s own words (20-450 characters, no links).';
comment on column public.events.format is 'in person | online | hybrid. Null on older rows: the page works it out from online and city.';
comment on column public.events.cost is 'Cost as stated by the organiser, in a few words (for example "Free" or "From AUD 440"). Null when not stated.';
comment on column public.events.cfp_deadline is 'Closing date of an open call for papers or abstracts, when the organiser states one.';
comment on column public.events.language is 'Main language of the event (ISO 639-1), when it is not English.';

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.events'::regclass and conname='events_description_check') then
    alter table public.events add constraint events_description_check
      check (description is null or (length(description) between 20 and 450 and description !~* '(https?://|www\.)'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.events'::regclass and conname='events_format_check') then
    alter table public.events add constraint events_format_check
      check (format is null or format in ('in person','online','hybrid'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.events'::regclass and conname='events_cost_check') then
    alter table public.events add constraint events_cost_check
      check (cost is null or length(cost) between 2 and 120);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.events'::regclass and conname='events_language_check') then
    alter table public.events add constraint events_language_check
      check (language is null or language ~ '^[a-z]{2}$');
  end if;
end $$;

-- Upcoming events (ends today or later), past events (last two years, newest first),
-- or one event by id (used for the .ics download).
create or replace function public.explore_events_calendar(p_scope text default 'upcoming', p_id bigint default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'today', current_date,
    'scope', case when p_id is not null then 'one' when p_scope='past' then 'past' else 'upcoming' end,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',e.id,'name',e.name,'organiser',e.organiser,'sourceSlug',e.source_slug,
        'startsOn',e.starts_on,'endsOn',e.ends_on,'city',e.city,'country',e.country_code,
        'online',e.online,'kind',e.kind,'url',e.url,'description',e.description,
        'format',coalesce(e.format,case when e.online and e.city is null then 'online' when e.online then 'hybrid' else 'in person' end),
        'cost',e.cost,'cfpDeadline',e.cfp_deadline,'language',e.language)
        order by case when p_scope='past' and p_id is null then current_date-e.starts_on else e.starts_on-current_date end, e.name)
      from public.events e
      where case
        when p_id is not null then e.id=p_id
        when p_scope='past' then e.ends_on<current_date and e.ends_on>=current_date-730
        else e.ends_on>=current_date end
    ),'[]'::jsonb));
$$;
revoke all on function public.explore_events_calendar(text,bigint) from public;
grant execute on function public.explore_events_calendar(text,bigint) to anon, authenticated;

-- Weekly link check. Requests go out through pg_net; responses are matched later.
-- Results are flags for an editor to review; nothing here edits a public row.
create table if not exists staging.event_link_checks (
  id bigint generated always as identity primary key,
  event_id bigint not null,
  url text not null,
  request_id bigint,
  requested_at timestamptz not null default now(),
  status_code integer,
  error text,
  checked_at timestamptz,
  flagged boolean not null default false
);
create index if not exists event_link_checks_open_idx on staging.event_link_checks(request_id) where checked_at is null;
alter table staging.event_link_checks enable row level security;
revoke all on staging.event_link_checks from anon, authenticated;
comment on table staging.event_link_checks is 'Weekly link checks for upcoming events. flagged = no response or HTTP 4xx/5xx. Review only; public.events is never changed by this job.';

-- Only public https pages are requested: no localhost, IP literals or internal host
-- names, at most 200 per run, and one failed request never stops the others.
create or replace function staging.event_links_dispatch(p_limit integer default 200)
returns integer language plpgsql security definer set search_path='' as $$
declare r record; n integer := 0; host text;
begin
  for r in select id, url from public.events where ends_on >= current_date order by id
           limit greatest(0, least(coalesce(p_limit, 200), 500)) loop
    host := lower(substring(r.url from '^https://([^/:?#@]+)'));
    if host is null
       or r.url ~ '^https://[^/?#]*@'
       or host !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
       or host ~ '^[0-9.]+$'
       or host ~ '(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$'
       or host ~ '\.(supabase\.co|supabase\.in)$' then
      insert into staging.event_link_checks(event_id, url, checked_at, flagged, error)
      values (r.id, r.url, now(), true, 'not checked: only public https addresses are requested');
      continue;
    end if;
    begin
      insert into staging.event_link_checks(event_id, url, request_id)
      values (r.id, r.url, net.http_get(
        url := r.url,
        headers := jsonb_build_object('User-Agent','Mozilla/5.0 (compatible; ID-EBP link check; +https://www.id-ebp.org)'),
        timeout_milliseconds := 20000));
      n := n + 1;
    exception when others then
      insert into staging.event_link_checks(event_id, url, checked_at, flagged, error)
      values (r.id, r.url, now(), true, left('request not sent: ' || sqlerrm, 300));
    end;
  end loop;
  return n;
end $$;

create or replace function staging.event_links_collect()
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  update staging.event_link_checks c
     set status_code = r.status_code,
         error = case when r.timed_out then 'timed out' else left(r.error_msg,300) end,
         checked_at = now(),
         flagged = (r.status_code is null or r.status_code >= 400)
    from net._http_response r
   where r.id = c.request_id and c.checked_at is null;
  get diagnostics n = row_count;
  update staging.event_link_checks
     set checked_at = now(), flagged = true, error = coalesce(error,'no response')
   where checked_at is null and requested_at < now() - interval '2 hours';
  delete from staging.event_link_checks where requested_at < now() - interval '180 days';
  return n;
end $$;
revoke all on function staging.event_links_dispatch(integer), staging.event_links_collect() from public, anon, authenticated;

-- Latest result per upcoming event, problems only.
create or replace view staging.event_link_problems as
  select event_id, name, url, status_code, error, checked_at from (
    select distinct on (c.event_id) c.event_id, e.name, c.url, c.status_code, c.error, c.checked_at, c.flagged
      from staging.event_link_checks c join public.events e on e.id = c.event_id
     where c.checked_at is not null and e.ends_on >= current_date
     order by c.event_id, c.checked_at desc) latest
  where flagged;
revoke all on staging.event_link_problems from anon, authenticated;
