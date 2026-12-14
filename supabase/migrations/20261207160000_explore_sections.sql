-- Explore sections (7 Dec 2026): research in practice, widely discussed research,
-- practitioner-led research, This week in EBP (news), trials in progress,
-- evidence gaps, events and country profiles.
-- Additive only: new tables and functions. No existing table or row is changed.
-- ID-EBP signposts: every row links to the original publisher; summaries are
-- original and short; registry and news text is never copied.

-- ---------------------------------------------------------------------------
-- 1. Public tables (read-only to visitors)
-- ---------------------------------------------------------------------------

create table if not exists public.research_practice (
  id bigint generated always as identity primary key,
  record_id text references public.research_records(id) on delete set null,
  research_title text not null check (length(research_title) between 3 and 400),
  research_url text not null check (research_url ~ '^https?://'),
  stage text not null check (stage in ('field-tested','adopted','scaled','policy')),
  organisation text not null check (length(organisation) between 2 and 200),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  summary text not null check (length(summary) between 20 and 450 and summary !~* '(https?://|www\.|doi\.org/)'),
  evidence_title text not null check (length(evidence_title) between 3 and 300),
  evidence_url text not null check (evidence_url ~ '^https?://'),
  evidence_kind text not null check (evidence_kind in ('agency document','government document','inspection report','evaluation','news report','professional publication','other')),
  evidence_date date,
  added_by text not null check (added_by in ('editor','crawler','source-owner')),
  reviewed_by text not null,
  published_at timestamptz not null default now(),
  unique (research_url, evidence_url)
);
comment on table public.research_practice is 'Evidence that a piece of research was tested, adopted, scaled up or written into policy. Every row links to the research and to the evidence of use. Inclusion is not an endorsement.';

-- Citation attention from OpenAlex, one row per DOI (records can share a DOI).
create table if not exists public.research_attention (
  doi text primary key check (doi = lower(doi)),
  openalex_id text,
  cited_by_total integer not null default 0,
  cited_recent integer not null default 0,   -- this year and last year
  cited_prior integer not null default 0,    -- the two years before that
  counts_by_year jsonb not null default '[]'::jsonb,
  refreshed_at timestamptz not null default now()
);
comment on table public.research_attention is 'Citation counts from OpenAlex (CC0). Used only to list research that is being cited now; not a quality measure.';

-- Research with at least one author affiliated with a police or law
-- enforcement organisation, according to OpenAlex affiliation data.
create table if not exists public.research_practitioner (
  doi text primary key check (doi = lower(doi)),
  organisations text[] not null check (cardinality(organisations) between 1 and 12),
  basis text not null default 'OpenAlex author affiliation',
  detected_at timestamptz not null default now()
);

create table if not exists public.news_items (
  id bigint generated always as identity primary key,
  title text not null,
  title_en text,
  url text not null unique check (url ~ '^https?://'),
  outlet text not null,
  published_on date not null,
  language text not null default 'en',
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  summary text check (summary is null or (length(summary) <= 300 and summary !~* '(https?://|www\.|doi\.org/)')),
  cited_research_title text,
  cited_url text check (cited_url is null or cited_url ~ '^https?://'),
  cited_record_id text references public.research_records(id) on delete set null,
  candidate_id bigint unique,
  published_at timestamptz not null default now(),
  check (cited_research_title is not null or cited_url is not null or cited_record_id is not null)
);
comment on table public.news_items is 'News and magazine articles that cite a specific study. Headline, outlet and link only, plus an original summary.';

create table if not exists public.trials (
  id bigint generated always as identity primary key,
  registry text not null check (registry in ('ClinicalTrials.gov','OSF Registries','ISRCTN','AEA RCT Registry','Other')),
  registry_id text not null,
  title text not null check (length(title) between 5 and 500),
  url text not null check (url ~ '^https?://'),
  organisation text,
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  status text not null check (status in ('not yet recruiting','recruiting','active','enrolling by invitation','registered')),
  registered_on date,
  start_on date,
  expected_end_on date,
  topic text,
  added_by text not null check (added_by in ('editor','harvester','crawler')),
  refreshed_at timestamptz not null default now(),
  unique (registry, registry_id)
);
comment on table public.trials is 'Registered policing trials and studies that have not reported yet. Metadata from public registries; no registry text is copied.';

create table if not exists public.events (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 3 and 250),
  organiser text not null,
  source_slug text,
  starts_on date not null,
  ends_on date not null,
  city text,
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  online boolean not null default false,
  kind text not null check (kind in ('conference','symposium','webinar','seminar','workshop','other')),
  url text not null check (url ~ '^https?://'),
  evidence_url text not null check (evidence_url ~ '^https?://'),
  added_by text not null check (added_by in ('editor','crawler','source-owner')),
  published_at timestamptz not null default now(),
  check (ends_on >= starts_on),
  unique (name, starts_on)
);

-- Refreshed nightly from the catalogue: how much research covers each search topic.
create table if not exists public.evidence_gap_topics (
  topic_id text primary key,
  label text not null,
  records integer not null,
  recent integer not null,
  evaluations integer not null,
  sources integer not null,
  countries integer not null,
  refreshed_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['research_practice','research_attention','research_practitioner','news_items','trials','events','evidence_gap_topics'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Public explore data is readable" on public.%I', t);
    execute format('create policy "Public explore data is readable" on public.%I for select to anon, authenticated using (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
end $$;

revoke all on sequence public.research_practice_id_seq, public.news_items_id_seq, public.trials_id_seq, public.events_id_seq from anon, authenticated;

create index if not exists research_practice_record_idx on public.research_practice(record_id);
create index if not exists research_practice_country_idx on public.research_practice(country_code);
create index if not exists research_attention_recent_idx on public.research_attention(cited_recent desc);
create index if not exists news_items_published_idx on public.news_items(published_on desc);
create index if not exists events_dates_idx on public.events(ends_on, starts_on);
create index if not exists research_records_doi_lower_idx on public.research_records(lower(doi)) where doi is not null;

-- ---------------------------------------------------------------------------
-- 2. Read functions for the public pages (security invoker, read-only)
-- ---------------------------------------------------------------------------

-- One visible record per DOI.
create or replace function public.explore_record_for_doi(p_doi text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select to_jsonb(r) from (
    select id, title, url, authors, publication, year, source, source_slug, access_std as access
    from public.research_records where lower(doi)=p_doi order by id limit 1) r;
$$;

create or replace function public.explore_practice(p_stage text default '', p_country text default '')
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'total',(select count(*) from public.research_practice),
    'stages',(select coalesce(jsonb_object_agg(stage,n),'{}'::jsonb) from (select stage,count(*) n from public.research_practice group by stage) s),
    'countries',(select coalesce(jsonb_agg(country_code order by country_code),'[]'::jsonb) from (select distinct country_code from public.research_practice) c),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'stage',p.stage,'organisation',p.organisation,'country',p.country_code,'summary',p.summary,
      'researchTitle',coalesce(r.title,p.research_title),'researchUrl',coalesce(r.url,p.research_url),'recordId',p.record_id,
      'year',r.year,'authors',r.authors,'source',r.source,
      'evidenceTitle',p.evidence_title,'evidenceUrl',p.evidence_url,'evidenceKind',p.evidence_kind,'evidenceDate',p.evidence_date,
      'reviewedBy',p.reviewed_by,'publishedAt',p.published_at)
      order by array_position(array['policy','scaled','adopted','field-tested'],p.stage),p.published_at desc)
      from public.research_practice p left join public.research_records r on r.id=p.record_id
      where (coalesce(p_stage,'')='' or p.stage=p_stage) and (coalesce(p_country,'')='' or p.country_code=upper(p_country))),'[]'::jsonb));
$$;

create or replace function public.explore_discussed(p_limit integer default 40)
returns jsonb language sql stable security invoker set search_path='' as $$
  with ranked as (
    select a.doi,a.cited_recent,a.cited_prior,a.cited_by_total,a.refreshed_at,
      (select count(*) from public.news_items n join public.research_records rr on rr.id=n.cited_record_id
        where lower(rr.doi)=a.doi and n.published_on>=current_date-365) news
    from public.research_attention a where a.cited_recent>0
    order by a.cited_recent desc, a.cited_by_total desc limit greatest(1,least(coalesce(p_limit,40),100))
  )
  select jsonb_build_object(
    'checked',(select max(refreshed_at) from public.research_attention),
    'tracked',(select count(*) from public.research_attention),
    'years',jsonb_build_array(extract(year from current_date)::int-1,extract(year from current_date)::int),
    'items',coalesce((select jsonb_agg(jsonb_build_object('doi',k.doi,'citedRecent',k.cited_recent,'citedPrior',k.cited_prior,'citedTotal',k.cited_by_total,'news',k.news,'record',public.explore_record_for_doi(k.doi)) order by k.cited_recent desc,k.cited_by_total desc) from ranked k),'[]'::jsonb));
$$;

create or replace function public.explore_practitioner(p_page integer default 1, p_q text default '')
returns jsonb language sql stable security invoker set search_path='' as $$
  with matches as (
    select p.doi,p.organisations,r.id,r.title,r.url,r.authors,r.year,r.publication,r.source,r.access_std
    from public.research_practitioner p
    join lateral (select * from public.research_records x where lower(x.doi)=p.doi order by x.id limit 1) r on true
    where coalesce(p_q,'')='' or r.title ilike '%'||left(p_q,100)||'%' or array_to_string(p.organisations,' ') ilike '%'||left(p_q,100)||'%'
  ), page as (
    select * from matches order by year desc nulls last, title
    limit 24 offset (greatest(1,least(coalesce(p_page,1),500))-1)*24
  )
  select jsonb_build_object('total',(select count(*) from matches),'page',greatest(1,least(coalesce(p_page,1),500)),
    'organisations',(select count(distinct o) from public.research_practitioner, unnest(organisations) o),
    'items',coalesce((select jsonb_agg(jsonb_build_object('recordId',id,'title',title,'url',url,'authors',authors,'year',year,'publication',publication,'source',source,'access',access_std,'organisations',organisations) order by year desc nulls last,title) from page),'[]'::jsonb));
$$;

create or replace function public.explore_news(p_weeks integer default 8, p_language text default '')
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'languages',(select coalesce(jsonb_agg(distinct language),'[]'::jsonb) from public.news_items),
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'titleEn',n.title_en,'url',n.url,'outlet',n.outlet,'publishedOn',n.published_on,
      'week',to_char(date_trunc('week',n.published_on),'YYYY-MM-DD'),'language',n.language,'country',n.country_code,'summary',n.summary,
      'citedTitle',coalesce(r.title,n.cited_research_title),'citedUrl',coalesce(r.url,n.cited_url),'citedRecordId',n.cited_record_id) order by n.published_on desc,n.id desc)
      from public.news_items n left join public.research_records r on r.id=n.cited_record_id
      where n.published_on>=current_date-7*greatest(1,least(coalesce(p_weeks,8),52)) and (coalesce(p_language,'')='' or n.language=p_language)),'[]'::jsonb));
$$;

create or replace function public.explore_trials()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('checked',(select max(refreshed_at) from public.trials),
    'items',coalesce((select jsonb_agg(jsonb_build_object('registry',registry,'registryId',registry_id,'title',title,'url',url,'organisation',organisation,'country',country_code,'status',status,'registeredOn',registered_on,'startOn',start_on,'expectedEndOn',expected_end_on,'topic',topic)
      order by array_position(array['recruiting','not yet recruiting','enrolling by invitation','active','registered'],status),coalesce(start_on,registered_on) desc nulls last) from public.trials),'[]'::jsonb));
$$;

create or replace function public.explore_events()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('name',name,'organiser',organiser,'sourceSlug',source_slug,'startsOn',starts_on,'endsOn',ends_on,'city',city,'country',country_code,'online',online,'kind',kind,'url',url) order by starts_on,name)
    from public.events where ends_on>=current_date),'[]'::jsonb));
$$;

create or replace function public.explore_gaps()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('checked',(select max(refreshed_at) from public.evidence_gap_topics),
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',topic_id,'label',label,'records',records,'recent',recent,'evaluations',evaluations,'sources',sources,'countries',countries) order by records,label) from public.evidence_gap_topics),'[]'::jsonb));
$$;

-- Country profile and country overview. Research is counted by the country of the
-- listing source, which is stated on the page.
create or replace function public.explore_countries()
returns jsonb language sql stable security invoker set search_path='' as $$
  with s as (select country_code code,count(*) n from public.sources where status='published' and country_code is not null group by 1),
  r as (select x.country_code code,count(*) n from public.research_records rr join public.sources x on x.slug=rr.source_slug group by 1),
  p as (select country_code code,count(*) n from public.research_practice group by 1),
  e as (select country_code code,count(*) n from public.events where ends_on>=current_date and country_code is not null group by 1),
  t as (select country_code code,count(*) n from public.trials where country_code is not null group by 1),
  c as (select code from s union select code from p union select code from e union select code from t)
  select coalesce(jsonb_object_agg(c.code,jsonb_build_object('sources',coalesce(s.n,0),'research',coalesce(r.n,0),'practice',coalesce(p.n,0),'events',coalesce(e.n,0),'trials',coalesce(t.n,0))),'{}'::jsonb)
  from c left join s using(code) left join r using(code) left join p using(code) left join e using(code) left join t using(code);
$$;

create or replace function public.explore_country(p_code text)
returns jsonb language sql stable security invoker set search_path='' as $$
  with c as (select upper(left(coalesce(p_code,''),2)) code),
  recs as (select rr.* from public.research_records rr join public.sources x on x.slug=rr.source_slug, c where x.country_code=c.code)
  select jsonb_build_object(
    'code',(select code from c),
    'research',(select count(*) from recs),
    'recent',(select count(*) from recs where year>=extract(year from current_date)::int-4),
    'byKind',(select coalesce(jsonb_object_agg(k,n),'{}'::jsonb) from (select coalesce(kind_std,'other') k,count(*) n from recs group by 1 order by 2 desc limit 8) q),
    'latest',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'url',url,'year',year,'source',source) order by year desc nulls last,id desc),'[]'::jsonb) from (select * from recs where year is not null order by year desc,id desc limit 6) l),
    'topTags',(select coalesce(jsonb_agg(tag order by n desc),'[]'::jsonb) from (select lower(t) tag,count(*) n from recs, unnest(tags) t where length(t)<60 group by 1 order by 2 desc limit 10) g),
    'practice',(select count(*) from public.research_practice p, c where p.country_code=c.code),
    'events',(select coalesce(jsonb_agg(jsonb_build_object('name',name,'startsOn',starts_on,'endsOn',ends_on,'city',city,'url',url) order by starts_on),'[]'::jsonb) from public.events e, c where e.country_code=c.code and e.ends_on>=current_date),
    'trials',(select count(*) from public.trials t, c where t.country_code=c.code));
$$;

do $$
declare f text;
begin
  foreach f in array array['explore_record_for_doi(text)','explore_practice(text,text)','explore_discussed(integer)','explore_practitioner(integer,text)','explore_news(integer,text)','explore_trials()','explore_events()','explore_gaps()','explore_countries()','explore_country(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Nightly refresh of evidence gaps (service only)
-- ---------------------------------------------------------------------------

create or replace function staging.refresh_evidence_gaps()
returns integer language plpgsql security definer set search_path to 'pg_catalog','staging','public' as $$
declare n integer;
begin
  drop table if exists pg_temp.tmp_gap_text;
  create temporary table tmp_gap_text on commit drop as
    select r.id, r.year, r.kind_std, r.source_slug,
      ' '||regexp_replace(lower(r.title||' '||coalesce(r.related_terms,'')||' '||array_to_string(r.tags,' ')),'[^a-z0-9]+',' ','g')||' ' txt,
      lower(r.title) ~ '(randomi[sz]ed|experiment|evaluation|systematic review|meta.analys|controlled trial|field trial)' or r.kind_std in ('evaluation','systematic-review') as evaluative
    from public.research_records r;
  insert into public.evidence_gap_topics(topic_id,label,records,recent,evaluations,sources,countries,refreshed_at)
  select t.id,t.label,count(g.id),count(g.id) filter (where g.year>=extract(year from current_date)::int-4),
    count(g.id) filter (where g.evaluative),count(distinct g.source_slug),count(distinct s.country_code),now()
  from public.research_search_topics t
  left join tmp_gap_text g on g.txt ~ t.pattern
  left join public.sources s on s.slug=g.source_slug
  group by t.id,t.label
  on conflict (topic_id) do update set label=excluded.label,records=excluded.records,recent=excluded.recent,
    evaluations=excluded.evaluations,sources=excluded.sources,countries=excluded.countries,refreshed_at=excluded.refreshed_at;
  get diagnostics n = row_count;
  delete from public.evidence_gap_topics e where not exists (select 1 from public.research_search_topics t where t.id=e.topic_id);
  return n;
end $$;
revoke all on function staging.refresh_evidence_gaps() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Staging for the nightly crawler's extra finds (never public until verified)
-- ---------------------------------------------------------------------------

-- staging.swarm_runs is created by the crawler setup on the live project; this
-- keeps a fresh database (tests, restores) able to run the migration.
create schema if not exists staging;
create table if not exists staging.swarm_runs (id bigserial primary key);

create table if not exists staging.candidate_practice (
  id bigint generated always as identity primary key,
  run_id bigint references staging.swarm_runs(id),
  record_id text, research_title text not null, research_url text not null,
  stage text not null check (stage in ('field-tested','adopted','scaled','policy')),
  organisation text not null, country_code text not null,
  summary text not null, evidence_title text not null, evidence_url text not null, evidence_kind text not null,
  evidence_date date, verifier_status text not null default 'unchecked' check (verifier_status in ('unchecked','passed','failed')),
  verifier_note text, published_id bigint, created_at timestamptz not null default now(),
  unique (research_url, evidence_url)
);
create table if not exists staging.candidate_events (
  id bigint generated always as identity primary key,
  run_id bigint references staging.swarm_runs(id),
  name text not null, organiser text not null, source_slug text, starts_on date not null, ends_on date not null,
  city text, country_code text, online boolean not null default false, kind text not null, url text not null, evidence_url text not null,
  verifier_status text not null default 'unchecked' check (verifier_status in ('unchecked','passed','failed')),
  verifier_note text, published_id bigint, created_at timestamptz not null default now(),
  unique (name, starts_on)
);
create table if not exists staging.candidate_trials (
  id bigint generated always as identity primary key,
  run_id bigint references staging.swarm_runs(id),
  registry text not null, registry_id text not null, title text not null, url text not null, organisation text,
  country_code text, status text not null, registered_on date, start_on date, expected_end_on date, topic text,
  found_via text not null default 'crawler' check (found_via in ('crawler','harvester')),
  verifier_status text not null default 'unchecked' check (verifier_status in ('unchecked','passed','failed')),
  verifier_note text, published_id bigint, created_at timestamptz not null default now(),
  unique (registry, registry_id)
);
alter table staging.candidate_practice enable row level security;
alter table staging.candidate_events enable row level security;
alter table staging.candidate_trials enable row level security;
revoke all on staging.candidate_practice, staging.candidate_events, staging.candidate_trials from anon, authenticated;

create table if not exists staging.insights_state (
  key text primary key, value jsonb not null, updated_at timestamptz not null default now()
);
alter table staging.insights_state enable row level security;
revoke all on staging.insights_state from anon, authenticated;

create or replace function staging.mcrawl_add_extras(p_run bigint, p jsonb)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog','staging','public' as $$
declare x jsonb; added jsonb := '{"practice":0,"news":0,"events":0,"trials":0}'::jsonb; skipped int := 0; k text;
begin
  for x in select * from jsonb_array_elements(coalesce(p,'[]'::jsonb)) loop
    k := x->>'type';
    if coalesce(x->>'url_ok','false')<>'true' or coalesce(x->>'injection_flag','false')='true' then skipped:=skipped+1; continue; end if;
    begin
      if k='practice' then
        insert into staging.candidate_practice(run_id,record_id,research_title,research_url,stage,organisation,country_code,summary,evidence_title,evidence_url,evidence_kind,evidence_date)
        values(p_run,nullif(x->>'record_id',''),x->>'research_title',x->>'research_url',x->>'stage',x->>'organisation',upper(x->>'country_code'),
          left(x->>'summary',450),x->>'evidence_title',x->>'evidence_url',coalesce(nullif(x->>'evidence_kind',''),'other'),nullif(x->>'evidence_date','')::date)
        on conflict do nothing;
      elsif k='news' then
        insert into staging.candidate_news(run_id,title,title_en,title_en_machine,url,canonical_url,outlet,outlet_domain,kind,published_on,language,source_country,found_via,triage_status,cited_research_title,cited_doi,cited_url,cited_record_id,summary,access,verifier_status,review_status,injection_flag)
        values(p_run,x->>'title',nullif(x->>'title_en',''),coalesce((x->>'title_en_machine')::boolean,false),x->>'url',staging.mcrawl_canon(x->>'url'),x->>'outlet',nullif(x->>'outlet_domain',''),
          case when x->>'kind'='magazine' then 'magazine' else 'news' end,(x->>'published_on')::date,coalesce(nullif(x->>'language',''),'en'),upper(nullif(x->>'country_code','')),'agent','kept',
          nullif(x->>'cited_research_title',''),nullif(x->>'cited_doi',''),nullif(x->>'cited_url',''),nullif(x->>'cited_record_id',''),nullif(x->>'summary',''),'unknown','unchecked','pending',false)
        on conflict do nothing;
      elsif k='event' then
        insert into staging.candidate_events(run_id,name,organiser,source_slug,starts_on,ends_on,city,country_code,online,kind,url,evidence_url)
        values(p_run,x->>'name',x->>'organiser',nullif(x->>'source_slug',''),(x->>'starts_on')::date,coalesce(nullif(x->>'ends_on',''),x->>'starts_on')::date,
          nullif(x->>'city',''),upper(nullif(x->>'country_code','')),coalesce((x->>'online')::boolean,false),coalesce(nullif(x->>'kind',''),'conference'),x->>'url',coalesce(nullif(x->>'evidence_url',''),x->>'url'))
        on conflict do nothing;
      elsif k='trial' then
        insert into staging.candidate_trials(run_id,registry,registry_id,title,url,organisation,country_code,status,registered_on,start_on,expected_end_on,topic,found_via)
        values(p_run,x->>'registry',x->>'registry_id',x->>'title',x->>'url',nullif(x->>'organisation',''),upper(nullif(x->>'country_code','')),coalesce(nullif(x->>'status',''),'registered'),
          nullif(x->>'registered_on','')::date,nullif(x->>'start_on','')::date,nullif(x->>'expected_end_on','')::date,nullif(x->>'topic',''),'crawler')
        on conflict do nothing;
      else skipped:=skipped+1; continue;
      end if;
      if found then added := jsonb_set(added, array[case k when 'event' then 'events' when 'trial' then 'trials' else k end], to_jsonb(((added->>(case k when 'event' then 'events' when 'trial' then 'trials' else k end))::int)+1)); else skipped:=skipped+1; end if;
    exception when others then skipped:=skipped+1;
    end;
  end loop;
  return jsonb_build_object('added',added,'skipped',skipped);
end $$;

-- Everything the crawler added this run, for the verifier to check in full.
create or replace function staging.mcrawl_extras_list(p_run bigint)
returns jsonb language plpgsql stable security definer set search_path to 'pg_catalog','staging','public' as $$
begin
  return jsonb_build_object(
    'practice',(select coalesce(jsonb_agg(to_jsonb(c) - 'published_id' - 'created_at'),'[]'::jsonb) from staging.candidate_practice c where run_id=p_run and verifier_status='unchecked'),
    'news',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'url',url,'outlet',outlet,'published_on',published_on,'language',language,'cited_research_title',cited_research_title,'cited_doi',cited_doi,'cited_url',cited_url,'summary',summary)),'[]'::jsonb) from staging.candidate_news where run_id=p_run and found_via='agent' and verifier_status='unchecked'),
    'events',(select coalesce(jsonb_agg(to_jsonb(c) - 'published_id' - 'created_at'),'[]'::jsonb) from staging.candidate_events c where run_id=p_run and verifier_status='unchecked'),
    -- The crawler's own trials, plus at most 15 harvested OSF registrations a night, oldest first.
    'trials',(select coalesce(jsonb_agg(to_jsonb(c) - 'published_id' - 'created_at'),'[]'::jsonb) from (
      select * from staging.candidate_trials where run_id=p_run and verifier_status='unchecked'
      union all
      (select * from staging.candidate_trials where run_id is null and found_via='harvester' and verifier_status='unchecked' order by created_at, id limit 15)) c));
end $$;

-- Verdicts: [{type, id, verdict: correct|wrong, note}]
create or replace function staging.mcrawl_extras_verify(p_run bigint, p jsonb)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog','staging','public' as $$
declare x jsonb; n int := 0; st text;
begin
  for x in select * from jsonb_array_elements(coalesce(p,'[]'::jsonb)) loop
    st := case when x->>'verdict'='correct' then 'passed' else 'failed' end;
    if x->>'type'='practice' then update staging.candidate_practice set verifier_status=st, verifier_note=left(x->>'note',600) where id=(x->>'id')::bigint and run_id=p_run;
    elsif x->>'type'='news' then update staging.candidate_news set verifier_status=st, review_status=case when st='passed' then 'approved' else 'rejected' end where id=(x->>'id')::bigint and run_id=p_run and found_via='agent';
    elsif x->>'type'='event' then update staging.candidate_events set verifier_status=st, verifier_note=left(x->>'note',600) where id=(x->>'id')::bigint and run_id=p_run;
    elsif x->>'type'='trial' then update staging.candidate_trials set verifier_status=st, verifier_note=left(x->>'note',600) where id=(x->>'id')::bigint and (run_id=p_run or (run_id is null and found_via='harvester'));
    end if;
    if found then n:=n+1; end if;
  end loop;
  return jsonb_build_object('updated',n);
end $$;

-- Publish every passed extra. Safe to run repeatedly.
create or replace function staging.extras_publish()
returns jsonb language plpgsql security definer set search_path to 'pg_catalog','staging','public' as $$
declare n_practice int; n_news int; n_events int; n_trials int;
begin
  with ins as (
    insert into public.research_practice(record_id,research_title,research_url,stage,organisation,country_code,summary,evidence_title,evidence_url,evidence_kind,evidence_date,added_by,reviewed_by)
    select case when exists(select 1 from public.research_records r where r.id=c.record_id) then c.record_id end,c.research_title,c.research_url,c.stage,c.organisation,c.country_code,c.summary,c.evidence_title,c.evidence_url,
      case when c.evidence_kind in ('agency document','government document','inspection report','evaluation','news report','professional publication','other') then c.evidence_kind else 'other' end,
      c.evidence_date,'crawler','Claude (automated evidence review)'
    from staging.candidate_practice c where c.verifier_status='passed' and c.published_id is null
      and length(c.research_title) between 3 and 400 and c.research_url ~ '^https?://' and c.evidence_url ~ '^https?://'
      and length(c.organisation) between 2 and 200 and c.country_code ~ '^[A-Z]{2}$' and length(c.evidence_title) between 3 and 300
      and length(c.summary) between 20 and 450 and c.summary !~* '(https?://|www\.|doi\.org/)'
    on conflict (research_url,evidence_url) do nothing returning id, research_url, evidence_url)
  update staging.candidate_practice c set published_id=ins.id from ins where c.research_url=ins.research_url and c.evidence_url=ins.evidence_url;
  get diagnostics n_practice = row_count;

  with ins as (
    insert into public.news_items(title,title_en,url,outlet,published_on,language,country_code,summary,cited_research_title,cited_url,cited_record_id,candidate_id)
    select n.title,n.title_en,n.url,n.outlet,n.published_on,n.language,n.source_country,n.summary,n.cited_research_title,
      coalesce(n.cited_url,case when n.cited_doi is not null then 'https://doi.org/'||n.cited_doi end),
      case when exists(select 1 from public.research_records r where r.id=n.cited_record_id) then n.cited_record_id end, n.id
    from staging.candidate_news n where n.found_via='agent' and n.verifier_status='passed' and n.review_status='approved' and n.published_on is not null
      and n.title is not null and n.outlet is not null and n.url ~ '^https?://' and (n.source_country is null or n.source_country ~ '^[A-Z]{2}$')
      and (n.summary is null or (length(n.summary)<=300 and n.summary !~* '(https?://|www\.|doi\.org/)'))
      and (n.cited_url is null or n.cited_url ~ '^https?://')
      and (n.cited_research_title is not null or n.cited_url is not null or n.cited_doi is not null)
    on conflict do nothing returning candidate_id)
  select count(*) into n_news from ins;

  with ins as (
    insert into public.events(name,organiser,source_slug,starts_on,ends_on,city,country_code,online,kind,url,evidence_url,added_by)
    select name,organiser,source_slug,starts_on,ends_on,city,country_code,online,
      case when kind in ('conference','symposium','webinar','seminar','workshop','other') then kind else 'other' end,url,evidence_url,'crawler'
    from staging.candidate_events where verifier_status='passed' and published_id is null and ends_on>=current_date
      and ends_on>=starts_on and length(name) between 3 and 250 and url ~ '^https?://' and evidence_url ~ '^https?://' and (country_code is null or country_code ~ '^[A-Z]{2}$')
    on conflict (name,starts_on) do nothing returning id,name,starts_on)
  update staging.candidate_events c set published_id=ins.id from ins where c.name=ins.name and c.starts_on=ins.starts_on;
  get diagnostics n_events = row_count;

  with ins as (
    insert into public.trials(registry,registry_id,title,url,organisation,country_code,status,registered_on,start_on,expected_end_on,topic,added_by)
    select case when registry in ('ClinicalTrials.gov','OSF Registries','ISRCTN','AEA RCT Registry') then registry else 'Other' end,registry_id,title,url,organisation,country_code,
      case when status in ('not yet recruiting','recruiting','active','enrolling by invitation','registered') then status else 'registered' end,
      registered_on,start_on,expected_end_on,topic,case when found_via='harvester' then 'harvester' else 'crawler' end
    from staging.candidate_trials where verifier_status='passed' and published_id is null
      and length(title) between 5 and 500 and url ~ '^https?://' and (country_code is null or country_code ~ '^[A-Z]{2}$')
    on conflict (registry,registry_id) do nothing
    returning id,registry,registry_id)
  update staging.candidate_trials c set published_id=ins.id from ins where c.registry=ins.registry and c.registry_id=ins.registry_id;
  get diagnostics n_trials = row_count;

  return jsonb_build_object('practice',n_practice,'news',n_news,'events',n_events,'trials',n_trials);
end $$;

revoke all on function staging.mcrawl_add_extras(bigint,jsonb), staging.mcrawl_extras_list(bigint), staging.mcrawl_extras_verify(bigint,jsonb), staging.extras_publish() from public, anon, authenticated;
