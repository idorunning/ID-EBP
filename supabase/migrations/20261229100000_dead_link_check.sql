-- Dead link check (29 Dec 2026): record links are opened in turn, and one that fails twice, at least two
-- days apart, joins the review list. The checking itself is the edge function link-check.
-- snapshot: private.record_findings

alter table private.record_findings drop constraint record_findings_kind_check;
alter table private.record_findings add constraint record_findings_kind_check check (kind in ('duplicate','listing_link','retraction','dead_link'));

create table staging.link_checks (url text primary key, checked_at timestamptz not null, status int not null, misses int not null default 0, missed_at timestamptz);
alter table staging.link_checks enable row level security;
revoke all on staging.link_checks from public, anon, authenticated;

-- Links not opened for a month, then any that failed once three days ago. At most ten from one site at a time.
create function staging.link_due(p_limit int) returns table(url text) language sql stable set search_path = '' as $$
  with due as (
    select d.url, c.checked_at, coalesce(c.misses,0) misses, lower(split_part(d.url,'/',3)) host
      from (select distinct r.url from public.research_records r where r.url ~* '^https?://') d
      left join staging.link_checks c on c.url=d.url
     where c.url is null or c.checked_at < now() - interval '30 days' or (c.misses=1 and c.checked_at < now() - interval '3 days')
  ), ranked as (
    select due.*, row_number() over (partition by host order by misses desc, checked_at nulls first, due.url) n from due
  )
  select ranked.url from ranked where n<=10 order by misses desc, checked_at nulls first, n, ranked.url limit p_limit
$$;

-- p_results is [{url,status}]: 404, 410 or -1 (no such site) is a miss, 200 to 399 is fine, 0 is no answer.
create function staging.link_record(p_results jsonb) returns int language plpgsql set search_path = '' as $$
declare r record; added int := 0; n int;
begin
  for r in select x.url, x.status, x.status in (404,410,-1) miss from jsonb_to_recordset(p_results) x(url text, status int) loop
    insert into staging.link_checks as c (url,checked_at,status,misses,missed_at)
      values (r.url, now(), r.status, r.miss::int, case when r.miss then now() end)
    on conflict (url) do update set checked_at=now(), status=excluded.status,
      -- A second miss counts only when it comes at least two days after the first.
      misses = case when r.miss then case when c.misses=0 then 1 when c.missed_at < now() - interval '2 days' then 2 else c.misses end
                    when r.status=0 then c.misses else 0 end,
      missed_at = case when r.miss and c.misses=0 then now() when not r.miss and r.status<>0 then null else c.missed_at end;
    if r.status between 200 and 399 then
      delete from private.record_findings where kind='dead_link' and status='open' and detail->>'url'=r.url;
    end if;
  end loop;
  insert into private.record_findings as f (kind,record_id,certainty,detail)
    select 'dead_link', a.id, 'review', jsonb_build_object('url',a.url,'why',case c.status when -1 then 'The site no longer exists' else 'The page is not found ('||c.status||')' end)
      from staging.link_checks c join public.research_records a on a.url=c.url
     where c.misses>=2 and c.url in (select x.url from jsonb_to_recordset(p_results) x(url text))
  -- A record judged before comes back only if its link has changed since.
  on conflict (kind,record_id,other_id) do update set status='open', certainty='review', detail=excluded.detail, decided_at=null
    where f.status<>'open' and f.detail->>'url' is distinct from excluded.detail->>'url';
  get diagnostics n = row_count; added := n;
  return added;
end $$;

revoke all on function staging.link_due(int), staging.link_record(jsonb) from public, anon, authenticated;

create or replace function public.curator_queue(p_kind text default 'duplicate') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind not in ('duplicate','listing_link','retraction','dead_link') then raise exception 'Invalid queue' using errcode='22023'; end if;
  return jsonb_build_object(
    'counts', (select coalesce(jsonb_object_agg(kind,n),'{}') from (
        select f.kind, count(*) n from private.record_findings f
         where f.status='open' and f.certainty='review'
           and exists (select 1 from public.research_records a where a.id=f.record_id)
           and (f.other_id='' or exists (select 1 from public.research_records b where b.id=f.other_id))
         group by f.kind) c),
    'items', (select coalesce(jsonb_agg(item order by fid),'[]') from (
        select f.id fid, jsonb_build_object('id',f.id,'kind',f.kind,'why',f.detail->>'why',
          'first', (select jsonb_build_object('id',r.id,'title',r.title,'authors',r.authors,'year',r.year,'source',r.source,'url',r.url,'doi',r.doi) from public.research_records r where r.id=f.record_id),
          'second', (select jsonb_build_object('id',r.id,'title',r.title,'authors',r.authors,'year',r.year,'source',r.source,'url',r.url,'doi',r.doi) from public.research_records r where r.id=f.other_id)) item
          from private.record_findings f
         where f.kind=p_kind and f.status='open' and f.certainty='review'
           and exists (select 1 from public.research_records a where a.id=f.record_id)
           and (f.other_id='' or exists (select 1 from public.research_records b where b.id=f.other_id))
         order by f.id limit 10) q),
    'removed', (select coalesce(jsonb_agg(jsonb_build_object('id',m.record_id,'keptId',m.kept_id,'title',m.record->>'title','reason',m.reason) order by m.removed_at desc),'[]')
        from (select * from private.removed_records order by removed_at desc limit 10) m));
end $$;

create or replace function public.curator_decide(p_id bigint, p_decision text, p_url text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f private.record_findings; outcome text := 'done';
begin
  select * into f from private.record_findings where id=p_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if f.status<>'open' then raise exception 'Already decided' using errcode='23505'; end if;
  if f.kind='duplicate' and p_decision in ('keep-first','keep-second') then
    if p_decision='keep-first' then perform private.record_merge(f.other_id, f.record_id, 'Judged a duplicate');
    else perform private.record_merge(f.record_id, f.other_id, 'Judged a duplicate'); end if;
  elsif f.kind='duplicate' and p_decision='different' then outcome := 'dismissed';
  elsif f.kind in ('listing_link','dead_link') and p_decision='new-link' then
    if p_url is null or length(p_url)>2048 or p_url !~* '^https://[^\s/]+\.[^\s]+$' then raise exception 'Invalid link' using errcode='22023'; end if;
    update public.research_records set url=p_url where id=f.record_id;
  elsif f.kind='retraction' and p_decision='retracted' then
    insert into public.research_notices(record_id,notice,evidence) select id,'retracted','Checked by an administrator' from public.research_records where id=f.record_id
      on conflict do nothing;
  elsif f.kind in ('listing_link','retraction','dead_link') and p_decision='leave' then outcome := 'dismissed';
  else raise exception 'Invalid decision' using errcode='22023';
  end if;
  update private.record_findings set status=outcome, decided_at=now() where id=p_id;
  return jsonb_build_object('id',p_id,'status',outcome);
end $$;

do $$ begin
  if to_regnamespace('cron') is null then raise notice 'No scheduler here'; return; end if;
  -- Every five minutes from 00:00 to 01:55 UTC, so up to 2,880 links a night, clear of the 02:23 backup.
  perform cron.schedule('link-check', '*/5 0-1 * * *', '
 select net.http_post(url:=''https://hvwmystbqlocjixvwgfl.supabase.co/functions/v1/link-check'',
  headers:=jsonb_build_object(''Content-Type'',''application/json'',''x-cron-token'',(select decrypted_secret from vault.decrypted_secrets where name=''openalex_cron_token'')),
  body:=''{}''::jsonb, timeout_milliseconds:=140000) ');
end $$;
