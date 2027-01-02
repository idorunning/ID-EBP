-- A health score out of 100 for every record, worked out each night from what the record already says:
-- a real summary 30, a working link to the item itself 20, authors 15, year 15, topics 10,
-- access known 5, language known 5. Each missing part is listed as a gap.
-- snapshot: none (new tables of worked-out figures only; no existing row is changed)

create table private.record_health(
 record_id text primary key,
 score smallint not null check (score between 0 and 100),
 gaps text[] not null default '{}'
);
create table private.health_history(
 day date primary key,
 records int not null,
 average numeric(5,1) not null,
 gaps jsonb not null
);
alter table private.record_health enable row level security;
alter table private.health_history enable row level security;
revoke all on private.record_health, private.health_history from public, anon, authenticated;

create function private.health_check() returns numeric language plpgsql set search_path = '' as $$
declare result numeric;
begin
 with facts as (
  select r.id,
   -- Stock lines written when a record was first listed say nothing about the research.
   coalesce(r.summary,'')='' or r.summary ~* '^(public repository metadata entry\.|resource identified in the official source listing\.|publisher-listed resource\. metadata recorded|stage 2 (source )?inventory record)' as no_summary,
   coalesce(r.authors,'')='' as no_authors,
   r.year is null as no_year,
   exists(select 1 from private.record_findings f where f.record_id=r.id and f.status='open' and f.kind='dead_link') as dead_link,
   exists(select 1 from private.record_findings f where f.record_id=r.id and f.status='open' and f.kind='listing_link') as list_link,
   coalesce(cardinality(r.tags),0)=0 as no_topics,
   coalesce(r.access_std,'unknown')='unknown' as no_access,
   coalesce(r.language,'') in ('','und') as no_language,
   exists(select 1 from private.record_findings f where f.status='open' and f.kind='duplicate' and (f.record_id=r.id or f.other_id=r.id)) as duplicate
  from public.research_records r
 )
 insert into private.record_health(record_id,score,gaps)
 select id,
  100 - case when no_summary then 30 else 0 end - case when dead_link or list_link then 20 else 0 end
      - case when no_authors then 15 else 0 end - case when no_year then 15 else 0 end
      - case when no_topics then 10 else 0 end - case when no_access then 5 else 0 end - case when no_language then 5 else 0 end,
  array_remove(array[
   case when no_summary then 'summary' end, case when dead_link then 'broken-link' end, case when list_link then 'list-page-link' end,
   case when no_authors then 'authors' end, case when no_year then 'year' end, case when no_topics then 'topics' end,
   case when no_access then 'access' end, case when no_language then 'language' end, case when duplicate then 'possible-duplicate' end],null)
 from facts
 on conflict (record_id) do update set score=excluded.score, gaps=excluded.gaps
  where (private.record_health.score, private.record_health.gaps) is distinct from (excluded.score, excluded.gaps);

 delete from private.record_health h where not exists(select 1 from public.research_records r where r.id=h.record_id);

 insert into private.health_history(day,records,average,gaps)
 select current_date, count(*), coalesce(round(avg(score),1),0),
  coalesce((select jsonb_object_agg(g,n) from (select g, count(*) n from private.record_health, unnest(gaps) g group by g) x),'{}')
 from private.record_health
 on conflict (day) do update set records=excluded.records, average=excluded.average, gaps=excluded.gaps
 returning average into result;
 return result;
end $$;

-- The administrator's view: today's figures, the figures a week or so earlier, and the sources with most to fill in.
create function public.curator_health() returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'now', (select to_jsonb(h) from private.health_history h order by day desc limit 1),
  'before', (select to_jsonb(h) from private.health_history h
              where h.day <= (select max(day) - 7 from private.health_history) order by day desc limit 1),
  'sources', (select coalesce(jsonb_agg(to_jsonb(s) order by s.average, s.source),'[]') from (
      select r.source, count(*) records, round(avg(h.score),1) average,
        (select g from private.record_health h2 join public.research_records r2 on r2.id=h2.record_id, unnest(h2.gaps) g
          where r2.source=r.source group by g order by count(*) desc, g limit 1) as "mainGap"
      from private.record_health h join public.research_records r on r.id=h.record_id
      group by r.source having count(*)>=20 order by 3, 1 limit 10) s));
$$;

revoke all on function private.health_check(), public.curator_health() from public, anon, authenticated;
grant execute on function public.curator_health() to service_role;

select private.health_check();

do $$
begin
 if to_regnamespace('cron') is null then raise notice 'No scheduler here'; return; end if;
 perform cron.schedule('record-health','50 5 * * *','select private.health_check()');
end $$;
