-- The Practitioner-led list timed out (about 12 s). With "order by x.id limit 1"
-- the planner walked the whole primary key for each practitioner DOI instead
-- of using the lower(doi) index. Ordering by id||'' gives the same order (id is
-- text) but stops the planner from choosing the primary key, so the DOI index
-- is used and the call takes milliseconds. Grants are kept by create or replace.
create or replace function public.explore_practitioner(p_page integer default 1, p_q text default '')
returns jsonb language sql stable security invoker set search_path='' as $$
  with matches as (
    select p.doi,p.organisations,r.id,r.title,r.url,r.authors,r.year,r.publication,r.source,r.access_std
    from public.research_practitioner p
    join lateral (select * from public.research_records x where lower(x.doi)=p.doi order by x.id||'' limit 1) r on true
    where coalesce(p_q,'')='' or r.title ilike '%'||left(p_q,100)||'%' or array_to_string(p.organisations,' ') ilike '%'||left(p_q,100)||'%'
  ), page as (
    select * from matches order by year desc nulls last, title
    limit 24 offset (greatest(1,least(coalesce(p_page,1),500))-1)*24
  )
  select jsonb_build_object('total',(select count(*) from matches),'page',greatest(1,least(coalesce(p_page,1),500)),
    'organisations',(select count(distinct o) from public.research_practitioner, unnest(organisations) o),
    'items',coalesce((select jsonb_agg(jsonb_build_object('recordId',id,'title',title,'url',url,'authors',authors,'year',year,'publication',publication,'source',source,'access',access_std,'organisations',organisations) order by year desc nulls last,title) from page),'[]'::jsonb));
$$;
