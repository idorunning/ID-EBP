-- The kind of study a record reports, for the study type filter in search. Null means not labelled yet.
alter table public.research_records add column if not exists study_type text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='research_records_study_type_check') then
    alter table public.research_records add constraint research_records_study_type_check
      check (study_type is null or study_type in ('randomised-trial','comparison-study','evaluation','systematic-review','evidence-review','other-research'));
  end if;
end $$;
create index if not exists research_records_study_type_idx on public.research_records(study_type) where study_type is not null;
comment on column public.research_records.study_type is 'Kind of study, labelled automatically from the title, summary and abstract. Null: not labelled.';

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.search_research_v2(text,text[],integer,text,jsonb,extensions.vector,boolean)'::regprocedure);
  if position('studyType' in d) > 0 then return; end if;
  n := replace(d, ' if year_from>year_to then', $r$ if filters->>'studyType' is not null and filters->>'studyType' not in ('randomised-trial','comparison-study','evaluation','systematic-review','evidence-review') then raise exception 'Invalid study type';end if;
 if year_from>year_to then$r$);
  if n = d then raise exception 'search_research_v2 did not match the expected text (check)'; end if;
  d := n;
  n := replace(d, $r$ where (source_filter='' or r.source_slug=source_filter)$r$, $r$ where (source_filter='' or r.source_slug=source_filter)
 and (filters->>'studyType' is null or r.study_type=filters->>'studyType')$r$);
  if n = d then raise exception 'search_research_v2 did not match the expected text (filter)'; end if;
  d := n;
  n := replace(d, 'authors,publication,kind,summary,access,status,checked,tags,', 'authors,publication,kind,study_type,summary,access,status,checked,tags,');
  if n = d then raise exception 'search_research_v2 did not match the expected text (columns)'; end if;
  execute n;
end $$;

create or replace function public.research_filters() returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.name,s.id) from
 (select source_slug as id,min(source) as name,count(*) as count from public.research_records where source_slug<>'' group by source_slug) s),'[]'),
 'studyTypes',coalesce((select jsonb_object_agg(study_type,n) from
 (select study_type,count(*) n from public.research_records where study_type is not null group by study_type) t),'{}'),
 'years',(select jsonb_build_object('min',min(year),'max',max(year),'unknownCount',count(*) filter(where year is null))
 from (select public.research_publication_year(publication) as year from public.research_records) y));
$$;
