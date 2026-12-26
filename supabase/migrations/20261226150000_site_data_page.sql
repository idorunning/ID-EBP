-- snapshot: none (adds two new tables, read-only functions and an hourly job; changes no existing rows)

-- Figures for /site-data. Counting everything takes a few seconds, so an hourly job stores one ready-made
-- copy and the page reads that. It holds counts and codes only: no titles, links or record ids.
create table public.site_data_snapshot(
  id boolean primary key default true check (id),
  data text not null,
  built_at timestamptz not null default now()
);
create table public.site_data_history(
  day date primary key,
  total integer not null, summaries integer not null, translated_summaries integer not null,
  english_titles integer not null, not_english integer not null, tagged integer not null, study_types integer not null,
  episodes integer not null, media_hours integer not null
);
alter table public.site_data_snapshot enable row level security;
alter table public.site_data_history enable row level security;
revoke all on public.site_data_snapshot, public.site_data_history from public, anon, authenticated;
grant select on public.site_data_snapshot, public.site_data_history to anon, authenticated;
create policy "Site figures are readable" on public.site_data_snapshot for select to anon, authenticated using (true);
create policy "Site figures history is readable" on public.site_data_history for select to anon, authenticated using (true);

-- Where the December 2026 enrichment work started, counted from that day's saved copy.
insert into public.site_data_history values ('2026-12-14',29707,16056,0,0,0,16805,0,0,0) on conflict (day) do nothing;

-- The 14 themes, grouped from the directory's own tags. public/site-data-model.js holds the matching names, in this order.
create or replace function public.site_data_theme_tags() returns table(theme integer, tag text)
language sql immutable set search_path='' as $$
 select g.theme, t.tag from (values
 (0,array['criminal investigation','investigation','investigations','forensic science','forensics','interviewing','investigative interviewing','interrogation','digital evidence','eyewitness evidence']),
 (1,array['police wellbeing','police occupational stress','occupational health','occupational health and safety','police job satisfaction']),
 (2,array['crime prevention','situational crime prevention']),
 (3,array['legitimacy and trust','police legitimacy','police-community relations','police–public relations','public perceptions of policing','procedural justice','public trust']),
 (4,array['drugs','alcohol','drug use','drug markets','drug law enforcement','alcohol and drug therapy/treatment','alcohol and drug prevention','alcohol and other drug (aod) offenders']),
 (5,array['domestic abuse','domestic violence','intimate partner violence','family and domestic violence','sexual violence','sexual offences','violence against women','gender-based violence','child sexual abuse']),
 (6,array['police training','training','police education']),
 (7,array['technology','police technology','artificial intelligence','body-worn cameras','cctv','surveillance']),
 (8,array['community policing','neighbourhood policing','community-oriented policing']),
 (9,array['use of force','police use of force']),
 (10,array['terrorism','violent extremism','radicalisation']),
 (11,array['cybercrime','fraud','financial crime']),
 (12,array['organised crime','organized crime','transnational crime','human trafficking','organised and transnational crime','gangs']),
 (13,array['mental health'])
 ) g(theme,tags), unnest(g.tags) t(tag);
$$;
revoke all on function public.site_data_theme_tags() from public;
grant execute on function public.site_data_theme_tags() to anon, authenticated;

create or replace function private.site_data_words(value text) returns integer
language sql immutable set search_path='' as $$
 select case when btrim(coalesce(value,''))='' then 0 else length(btrim(value))-length(replace(btrim(value),' ',''))+1 end;
$$;
revoke all on function private.site_data_words(text) from public;

create or replace function private.refresh_site_data() returns void
language plpgsql security invoker set search_path='' as $$
declare result text;
begin
 -- One small row per record. Codes: i = position in the sources, languages, kinds and study type lists; -1 = not recorded.
 create temporary table site_rows on commit drop as
 with tagged as (
  select r.id, bit_or(1 << g.theme) as mask
  from public.research_records r, unnest(r.tags) x(tag) join public.site_data_theme_tags() g on g.tag=lower(x.tag)
  group by r.id
 )
 select s.slug, s.country_code, r.source_slug, r.year, r.kind_std as kind, r.study_type as study,
  case when lower(r.language) in ('nb','nn','no') then 'no' else nullif(lower(r.language),'') end as lang,
  coalesce(g.mask,0) as themes, cardinality(coalesce(r.tags,'{}')) as tags,
  (case when v.has_summary then 1 else 0 end)
  +(case when coalesce(t.fr,'')<>'' then 2 else 0 end)
  +(case when coalesce(t.es,'')<>'' then 4 else 0 end)
  +(case when coalesce(r.title_en,'')<>'' then 8 else 0 end)
  +(case when coalesce(r.title_translations->>'fr','')<>'' then 16 else 0 end)
  +(case when coalesce(r.title_translations->>'es','')<>'' then 32 else 0 end)
  +(case when btrim(coalesce(r.authors,''))<>'' then 64 else 0 end)
  +(case when btrim(coalesce(r.publication,''))<>'' then 128 else 0 end)
  +(case when btrim(coalesce(r.doi,''))<>'' then 256 else 0 end)
  +(case when r.access_std='open' then 512 else 0 end)
  +(case when cardinality(coalesce(r.tags,'{}'))>0 then 1024 else 0 end)
  +(case when r.title_en_source='publisher' then 2048 else 0 end)
  +(case when btrim(coalesce(r.url,''))<>'' then 4096 else 0 end) as flags,
  case when v.has_summary then private.site_data_words(r.summary) else 0 end as en_words,
  private.site_data_words(t.fr) as fr_words, private.site_data_words(t.es) as es_words
 from public.research_records r
 left join public.sources s on s.slug=r.source_slug and s.status='published'
 left join public.research_summary_translations t on t.record_id=r.id
 left join tagged g on g.id=r.id
 cross join lateral (select btrim(coalesce(r.summary,''))<>'' and r.summary !~ '^(Public repository metadata entry\.|Resource identified in the official source listing\.|Publisher-listed resource\. Metadata recorded|Stage 2 inventory record:)' as has_summary) v
 where r.kind_std is distinct from 'not-research';

 create temporary table site_episodes on commit drop as
 select e.*, c.slug from public.media_episodes e join public.media_channels c on c.id=e.channel_id
 where e.status='published' and c.status='published';

 with src as (select s.*, row_number() over (order by s.slug)-1 as i from public.sources s where s.status='published'),
 lng as (select lang, row_number() over (order by count(*) desc, lang)-1 as i, count(*) n, sum(en_words) en, sum(fr_words) fr, sum(es_words) es from site_rows where lang is not null group by lang),
 knd as (select kind, row_number() over (order by count(*) desc, kind)-1 as i from site_rows where kind is not null group by kind),
 std as (select study, row_number() over (order by count(*) desc, study)-1 as i from site_rows where study is not null group by study),
 coded as (
  select coalesce(src.i,-1) s, coalesce(r.year,0) y, coalesce(lng.i,-1) l, coalesce(knd.i,-1) k, coalesce(std.i,-1) t, r.themes m, r.flags f
  from site_rows r left join src on src.slug=r.slug left join lng on lng.lang=r.lang left join knd on knd.kind=r.kind left join std on std.study=r.study
 ),
 chn as (select c.*, row_number() over (order by c.slug)-1 as i from public.media_channels c where c.status='published'),
 mln as (select language, row_number() over (order by count(*) desc, language)-1 as i from site_episodes group by language),
 tpc as (select topic, row_number() over (order by count(*) desc, topic)-1 as i from (select distinct e.id, x.topic from site_episodes e, unnest(e.topics) x(topic)) d group by topic),
 eps as (
  select chn.i c, case when e.kind='video' then 1 else 0 end v, coalesce(e.duration_seconds,-1) d, coalesce(extract(year from e.published_on)::integer,0) y, coalesce(mln.i,-1) l,
   (case when coalesce(e.title_en,'')<>'' then 1 else 0 end)+(case when cardinality(coalesce(e.people,'{}'))>0 then 2 else 0 end)+(case when coalesce(e.player,'none')<>'none' then 4 else 0 end)+(case when coalesce(e.summary,'')<>'' then 8 else 0 end) f,
   coalesce((select json_agg(distinct tpc.i) from unnest(e.topics) x(topic) join tpc on tpc.topic=x.topic),'[]'::json) p, e.id
  from site_episodes e join chn on chn.id=e.channel_id left join mln on mln.language is not distinct from e.language
 )
 select json_build_object(
  'version',1,
  'sources',(select coalesce(json_agg(json_build_array(slug,name,country_code,kinds) order by i),'[]') from src),
  'languages',(select coalesce(json_agg(json_build_array(lang,en,fr,es) order by i),'[]') from lng),
  'unknownLanguageWords',(select json_build_array(coalesce(sum(en_words),0),coalesce(sum(fr_words),0),coalesce(sum(es_words),0)) from site_rows where lang is null),
  'kinds',(select coalesce(json_agg(kind order by i),'[]') from knd),
  'studies',(select coalesce(json_agg(study order by i),'[]') from std),
  'records',(select json_build_object('s',coalesce(json_agg(s order by s,y,l,k,t,m,f),'[]'),'y',coalesce(json_agg(y order by s,y,l,k,t,m,f),'[]'),'l',coalesce(json_agg(l order by s,y,l,k,t,m,f),'[]'),'k',coalesce(json_agg(k order by s,y,l,k,t,m,f),'[]'),'t',coalesce(json_agg(t order by s,y,l,k,t,m,f),'[]'),'m',coalesce(json_agg(m order by s,y,l,k,t,m,f),'[]'),'f',coalesce(json_agg(f order by s,y,l,k,t,m,f),'[]')) from coded),
  'tagTotal',(select coalesce(sum(tags),0) from site_rows),
  'topTags',(select coalesce(json_agg(json_build_array(tag,n) order by n desc,tag),'[]') from (
    select lower(x.tag) tag, count(distinct r.id) n from public.research_records r, unnest(r.tags) x(tag) where r.kind_std is distinct from 'not-research' group by 1 order by 2 desc,1 limit 80) d),
  'channels',(select coalesce(json_agg(json_build_array(slug,name,platform,country_code) order by i),'[]') from chn),
  'mediaLanguages',(select coalesce(json_agg(language order by i),'[]') from mln),
  'mediaTopics',(select coalesce(json_agg(topic order by i),'[]') from tpc),
  'episodes',(select json_build_object('c',coalesce(json_agg(c order by c,id),'[]'),'v',coalesce(json_agg(v order by c,id),'[]'),'d',coalesce(json_agg(d order by c,id),'[]'),'y',coalesce(json_agg(y order by c,id),'[]'),'l',coalesce(json_agg(l order by c,id),'[]'),'f',coalesce(json_agg(f order by c,id),'[]'),'p',coalesce(json_agg(p order by c,id),'[]')) from eps),
  'mediaPeople',(select count(distinct p) from site_episodes e, unnest(e.people) p),
  'mediaWords',(select coalesce(sum(private.site_data_words(summary)),0) from site_episodes),
  'practice',(select count(*) from public.research_practice),
  'events',(select json_build_array(count(*),count(distinct country_code)) from public.events)
 )::text into result;

 insert into public.site_data_snapshot(id,data,built_at) values (true,result,now())
 on conflict (id) do update set data=excluded.data,built_at=excluded.built_at;

 insert into public.site_data_history
 select (now() at time zone 'Europe/London')::date, count(*), count(*) filter(where flags&1>0), count(*) filter(where flags&2>0 and flags&4>0),
  count(*) filter(where flags&8>0 and lang<>'en'), count(*) filter(where lang<>'en'), count(*) filter(where flags&1024>0), count(study),
  (select count(*) from site_episodes), (select coalesce(sum(duration_seconds),0)/3600 from site_episodes)
 from site_rows
 on conflict (day) do update set total=excluded.total,summaries=excluded.summaries,translated_summaries=excluded.translated_summaries,english_titles=excluded.english_titles,
  not_english=excluded.not_english,tagged=excluded.tagged,study_types=excluded.study_types,episodes=excluded.episodes,media_hours=excluded.media_hours;
 drop table site_rows; drop table site_episodes;
end $$;
revoke all on function private.refresh_site_data() from public;

create or replace function public.site_data() returns json
language sql stable security invoker set search_path='' as $$
 select json_build_object('builtAt',s.built_at,'data',s.data::json,
  'history',(select json_agg(json_build_array(day,total,summaries,translated_summaries,english_titles,not_english,tagged,study_types,episodes,media_hours) order by day) from public.site_data_history))
 from public.site_data_snapshot s;
$$;
revoke all on function public.site_data() from public;
grant execute on function public.site_data() to anon, authenticated;

-- The records behind a choice on the page, newest first. Shows what research search already shows.
create or replace function public.site_data_records(p_filters jsonb default '{}', p_page integer default 1) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 c text := 'r.kind_std is distinct from ''not-research'''; k text; v text; result jsonb;
 size constant integer := 12; page integer := least(greatest(coalesce(p_page,1),1),200);
 tests constant jsonb := jsonb_build_object(
  'summary',$t$(btrim(coalesce(r.summary,''))<>'' and r.summary !~ '^(Public repository metadata entry\.|Resource identified in the official source listing\.|Publisher-listed resource\. Metadata recorded|Stage 2 inventory record:)')$t$,
  'translated',$t$exists(select 1 from public.research_summary_translations t where t.record_id=r.id and coalesce(t.fr,'')<>'' and coalesce(t.es,'')<>'')$t$,
  'englishTitle',$t$(coalesce(r.title_en,'')<>'')$t$,
  'authors',$t$(btrim(coalesce(r.authors,''))<>'')$t$,
  'year',$t$(r.year is not null)$t$,
  'publication',$t$(btrim(coalesce(r.publication,''))<>'')$t$,
  'doi',$t$(btrim(coalesce(r.doi,''))<>'')$t$,
  'open',$t$(r.access_std is not distinct from 'open')$t$,
  'study',$t$(r.study_type is not null)$t$,
  'language',$t$(coalesce(r.language,'')<>'')$t$);
begin
 for k,v in select key,value from jsonb_each_text(coalesce(p_filters,'{}'::jsonb)) loop
  if v is null or length(v)>600 then raise exception 'Invalid filter'; end if;
  c := c||' and '||case k
   when 'language' then case when v='none' then 'coalesce(r.language,'''')=''''' when v='no' then 'lower(r.language) in (''no'',''nb'',''nn'')' else format('lower(r.language)=%L',v) end
   when 'source' then format('r.source_slug=%L',v)
   when 'country' then format('r.source_slug in (select s.slug from public.sources s where s.country_code=%L)',v)
   when 'yearFrom' then format('r.year>=%s',v::integer)
   when 'yearTo' then format('r.year<=%s',v::integer)
   when 'noYear' then 'r.year is null'
   when 'study' then format('r.study_type=%L',v)
   when 'theme' then format('public.research_lower_tags(r.tags) && %L::text[]',(select array_agg(g.tag) from public.site_data_theme_tags() g where g.theme=v::integer))
   when 'has' then tests->>v
   when 'missing' then 'not '||(tests->>v)
   when 'kinds' then format('r.kind_std = any(string_to_array(%L,'',''))',v)
   when 'notKinds' then format('(r.kind_std is null or r.kind_std <> all(string_to_array(%L,'','')))',v)
   else null end;
  if c is null then raise exception 'Invalid filter'; end if;
 end loop;
 execute format($q$
  with found as (
   select r.id,r.title,r.title_en,r.url,r.authors,r.publication,r.year,r.source_slug,r.language,r.study_type,r.access_std,r.summary, %s as has_summary
   from public.research_records r where %s order by r.year desc nulls last, r.id limit %s offset %s)
  select jsonb_build_object('page',%s,'more',count(*)>%s,'items',coalesce(jsonb_agg(jsonb_build_object(
   'title',f.title,'titleEn',f.title_en,'url',f.url,'authors',left(f.authors,300),'publication',left(f.publication,200),'year',f.year,'source',s.name,'sourceSlug',s.slug,
   'language',f.language,'study',f.study_type,'open',f.access_std='open','summary',case when f.has_summary then f.summary end) order by f.n) filter (where f.n<=%s),'[]'))
  from (select found.*, row_number() over (order by year desc nulls last, id) n from found) f left join public.sources s on s.slug=f.source_slug$q$,
  tests->>'summary', c, size+1, (page-1)*size, page, size, size) into result;
 return result;
end $$;
revoke all on function public.site_data_records(jsonb,integer) from public;
grant execute on function public.site_data_records(jsonb,integer) to anon, authenticated;

select private.refresh_site_data();
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('site-data-hourly', '35 * * * *', 'select private.refresh_site_data()');
  end if;
end $$;
