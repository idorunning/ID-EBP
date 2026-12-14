-- Live catalogue totals for the public site (homepage, map, research assistant, about copy).
-- Records that enrichment has excluded as not policing research (kind_std = 'not-research')
-- are left out of every count, so totals fall as well as rise while enrichment runs.
-- Keys 'total' and 'sources' keep their meaning for existing callers.
create or replace function public.research_stats() returns jsonb
language sql stable security invoker set search_path='' as $$
 with visible as (
  select r.source_slug from public.research_records r
  where r.kind_std is distinct from 'not-research'
 ), by_source as (
  select source_slug, count(*) n from visible where source_slug is not null group by 1
 ), published as (
  select s.country_code, s.research_languages from public.sources s where s.status='published'
 )
 select jsonb_build_object(
  'total',(select count(*) from visible),
  'sources',(select count(*) from by_source),
  'publishedSources',(select count(*) from published),
  'countries',(select count(distinct country_code) from published where country_code ~ '^[A-Z]{2}$'),
  'languages',(select count(distinct lower(l)) from published p, unnest(p.research_languages) l where l ~ '^[A-Za-z]{2,3}$'),
  'hidden',(select count(*) from public.research_records where kind_std='not-research'),
  'bySource',(select coalesce(jsonb_object_agg(source_slug,n),'{}'::jsonb) from by_source),
  'checkedAt',now()
 );
$$;
revoke all on function public.research_stats() from public;
grant execute on function public.research_stats() to anon,authenticated;
