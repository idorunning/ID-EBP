-- Channels and audio (23 Dec 2026): YouTube channels, podcasts, blogs and
-- newsletters about policing research, with each video or episode playable on the page.
-- Additive only: new tables, functions and nullable staging columns. No existing row changes.
-- ID-EBP signposts: media stays with its owner and is streamed from the owner's host.
-- Summaries are ID-EBP's own words, never the publisher's description.

-- 1. Public tables ----------------------------------------------------------

create table public.media_channels (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 2 and 80),
  name text not null check (length(name) between 2 and 200),
  platform text not null check (platform in ('youtube','vimeo','podcast','blog','newsletter')),
  url text not null unique check (url ~ '^https?://'),
  feed_url text check (feed_url is null or feed_url ~ '^https?://'),
  owner_name text not null check (length(owner_name) between 2 and 200),
  owner_type text,
  source_slug text references public.sources(slug) on update cascade on delete set null,
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  languages text[] not null default '{}',
  topics text[] not null default '{}' check (cardinality(topics) <= 12),
  people text[] not null default '{}' check (cardinality(people) <= 20),
  about text not null check (length(about) between 20 and 450 and about !~* '(https?://|www\.|doi\.org/)'),
  artwork_url text check (artwork_url is null or artwork_url ~ '^https://'),
  checked_on date,
  status text not null default 'published' check (status in ('published','hidden')),
  candidate_id bigint unique,
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.media_channels is 'Video channels, podcasts, blogs and newsletters about policing research. Set status to hidden if an owner asks for removal; publishing never un-hides a row.';

create table public.media_episodes (
  id bigint generated always as identity primary key,
  channel_id bigint not null references public.media_channels(id) on delete cascade,
  kind text not null check (kind in ('video','audio')),
  title text not null check (length(title) between 2 and 400),
  title_en text check (title_en is null or length(title_en) between 2 and 400),
  url text not null unique check (url ~ '^https?://'),
  player text not null check (player in ('youtube','vimeo','spotify','apple','audio','none')),
  player_id text,
  audio_url text,
  published_on date,
  duration_seconds integer check (duration_seconds is null or duration_seconds between 1 and 86400),
  language text not null default 'en' check (language ~ '^[a-z]{2,3}$'),
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  summary text check (summary is null or (length(summary) between 20 and 450 and summary !~* '(https?://|www\.|doi\.org/)')),
  topics text[] not null default '{}' check (cardinality(topics) <= 12),
  people text[] not null default '{}' check (cardinality(people) <= 20),
  related_record_ids text[] not null default '{}' check (cardinality(related_record_ids) <= 10),
  status text not null default 'published' check (status in ('published','hidden')),
  candidate_id bigint unique,
  search_vector tsvector,
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint media_player_valid check (case player
    when 'youtube' then coalesce(player_id ~ '^[A-Za-z0-9_-]{11}$', false)
    when 'vimeo' then coalesce(player_id ~ '^[0-9]{5,12}$', false)
    when 'spotify' then coalesce(player_id ~ '^episode/[A-Za-z0-9]{22}$', false)
    when 'apple' then coalesce(player_id ~ '^[a-z]{2}/id[0-9]{5,12}\?i=[0-9]{5,16}$', false)
    when 'audio' then coalesce(audio_url ~ '^https://', false)
    else true end)
);
comment on table public.media_episodes is 'One video or podcast episode. player says how it plays on the page; none means the owner does not allow embedding, so it is a link only.';
create index media_episodes_channel on public.media_episodes (channel_id, published_on desc nulls last);
create index media_episodes_recent on public.media_episodes (published_on desc nulls last, id desc) where status = 'published';
create index media_episodes_search on public.media_episodes using gin (search_vector);
create index media_episodes_topics on public.media_episodes using gin (topics);
create index media_channels_source on public.media_channels (source_slug);

create or replace function public.media_episode_search() returns trigger
language plpgsql set search_path to '' as $$
declare ch text; words text;
begin
  select c.name || ' ' || c.owner_name into ch from public.media_channels c where c.id = new.channel_id;
  words := concat_ws(' ', array_to_string(new.topics,' '), array_to_string(new.people,' '));
  new.search_vector :=
    setweight(to_tsvector('pg_catalog.english', concat_ws(' ', new.title_en, new.title)), 'A') ||
    setweight(to_tsvector('pg_catalog.simple', concat_ws(' ', new.title_en, new.title)), 'A') ||
    setweight(to_tsvector('pg_catalog.english', words), 'B') ||
    setweight(to_tsvector('pg_catalog.simple', words), 'B') ||
    setweight(to_tsvector('pg_catalog.english', coalesce(new.summary,'')), 'C') ||
    setweight(to_tsvector('pg_catalog.simple', coalesce(ch,'')), 'D');
  new.updated_at := now();
  return new;
end $$;
create trigger media_episode_search before insert or update on public.media_episodes
  for each row execute function public.media_episode_search();
revoke all on function public.media_episode_search() from public, anon, authenticated;

alter table public.media_channels enable row level security;
alter table public.media_episodes enable row level security;
create policy "Published channels are readable" on public.media_channels for select to anon, authenticated using (status = 'published');
create policy "Published episodes are readable" on public.media_episodes for select to anon, authenticated using (status = 'published');
revoke all on public.media_channels, public.media_episodes from public, anon, authenticated;
grant select on public.media_channels, public.media_episodes to anon, authenticated;

-- 2. Staging: where finds are written before they are published ---------------

-- Already present on the live database (created by a live-only migration on 16 Nov 2026).
create schema if not exists staging;
create table if not exists staging.candidate_channels (
  id bigint generated always as identity primary key, run_id bigint, name text not null, platform text not null, url text not null,
  canonical_url text not null unique, feed_url text, owner_org text not null, owner_type text, linked_source_id uuid, candidate_source_id bigint,
  country_code text, languages text[] not null default '{}', tags text[] not null default '{}', about text, last_active_on date, still_active boolean,
  evidence_url text not null, completeness numeric, verifier_status text not null default 'unchecked', review_status text not null default 'pending',
  injection_flag boolean not null default false, check_note text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table staging.candidate_channels enable row level security;
alter table staging.candidate_channels
  add column if not exists people text[] not null default '{}',
  add column if not exists artwork_url text,
  add column if not exists source_slug text,
  add column if not exists published_id bigint,
  add column if not exists publish_error text;

create table staging.candidate_episodes (
  id bigint generated always as identity primary key,
  run_id bigint,
  channel_candidate_id bigint not null references staging.candidate_channels(id) on delete cascade,
  kind text not null check (kind in ('video','audio')),
  title text not null,
  title_en text,
  url text not null,
  canonical_url text not null unique,
  guid text,
  player text not null check (player in ('youtube','vimeo','spotify','apple','audio','none')),
  player_id text,
  audio_url text,
  published_on date,
  duration_seconds integer,
  language text,
  country_code text,
  source_description text,          -- publisher's text, for enrichment only; never shown
  summary text,                    -- own words
  topics text[] not null default '{}',
  people text[] not null default '{}',
  related_record_ids text[] not null default '{}',
  verifier_status text not null default 'unchecked' check (verifier_status in ('unchecked','passed','failed')),
  review_status text not null default 'pending' check (review_status in ('pending','approved','rejected')),
  injection_flag boolean not null default false,
  check_note text,
  published_id bigint,
  publish_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index candidate_episodes_state on staging.candidate_episodes (review_status, verifier_status);
create index candidate_episodes_channel on staging.candidate_episodes (channel_candidate_id);
alter table staging.candidate_episodes enable row level security;
revoke all on staging.candidate_episodes from public, anon, authenticated;

-- Page address for a channel: accents become plain letters; a name in another script uses
-- the owner's name, or the platform and number when that is in another script too.
create or replace function staging.media_slug(p_name text, p_owner text, p_fallback text) returns text
language sql immutable set search_path to 'pg_catalog' as $$
  select coalesce((select v from (select k, trim(both '-' from left(regexp_replace(lower(t),'[^a-z0-9]+','-','g'),70)) v, t
      from (select k, regexp_replace(normalize(x,NFKD),'[\u0300-\u036f]','','g') t from (values (1,p_name),(2,p_owner)) a(k,x)) b) d
    where length(v) >= 3 and length(regexp_replace(t,'[^A-Za-z0-9]','','g')) * 2 > length(regexp_replace(t,'[[:space:][:punct:]]','','g')) order by k limit 1), p_fallback)
$$;
revoke all on function staging.media_slug(text,text,text) from public, anon, authenticated;

-- Publishes every channel and episode that is verifier_status 'passed' and review_status
-- 'approved'. Safe to run again: a changed row updates its public copy, a hidden row stays
-- hidden. A row that breaks a rule is skipped and the reason is kept in publish_error.
create or replace function staging.media_publish() returns jsonb
language plpgsql security definer set search_path to 'pg_catalog', 'staging', 'public' as $$
declare c record; e record; pid bigint; base text; s text; k int; n_ch int := 0; n_ep int := 0; bad int := 0;
begin
  for c in select * from staging.candidate_channels
    where verifier_status='passed' and review_status='approved' and not injection_flag
      and (published_id is null or publish_error is not null or updated_at > (select m.updated_at from public.media_channels m where m.id=published_id))
    order by id loop
    begin
      if c.published_id is null then
        base := staging.media_slug(c.name, c.owner_org, c.platform||'-'||c.id);
        s := base; k := 1;
        while exists (select 1 from public.media_channels where slug=s and candidate_id is distinct from c.id) loop k := k+1; s := base||'-'||k; end loop;
      end if;
      insert into public.media_channels as m (slug,name,platform,url,feed_url,owner_name,owner_type,source_slug,country_code,languages,topics,people,about,artwork_url,checked_on,candidate_id)
      values (coalesce(s,(select slug from public.media_channels where id=c.published_id)),c.name,c.platform,c.url,c.feed_url,c.owner_org,c.owner_type,
        coalesce((select slug from public.sources where slug=c.source_slug),(select slug from public.sources where id=c.linked_source_id)),
        c.country_code,c.languages,c.tags,c.people,c.about,c.artwork_url,current_date,c.id)
      on conflict (candidate_id) do update set name=excluded.name,platform=excluded.platform,url=excluded.url,feed_url=excluded.feed_url,owner_name=excluded.owner_name,
        owner_type=excluded.owner_type,source_slug=excluded.source_slug,country_code=excluded.country_code,languages=excluded.languages,topics=excluded.topics,
        people=excluded.people,about=excluded.about,artwork_url=excluded.artwork_url,checked_on=excluded.checked_on,updated_at=now()
      returning m.id into pid;
      update staging.candidate_channels set published_id=pid,publish_error=null where id=c.id;
      n_ch := n_ch+1;
    exception when others then
      bad := bad+1; update staging.candidate_channels set publish_error=left(sqlerrm,300) where id=c.id;
    end;
    s := null;
  end loop;

  for e in select x.*, ch.published_id as channel_pub, ch.languages as channel_languages from staging.candidate_episodes x
    join staging.candidate_channels ch on ch.id=x.channel_candidate_id
    where x.verifier_status='passed' and x.review_status='approved' and not x.injection_flag and ch.published_id is not null
      and (x.published_id is null or x.publish_error is not null or x.updated_at > (select m.updated_at from public.media_episodes m where m.id=x.published_id))
    order by x.id loop
    begin
      insert into public.media_episodes as m (channel_id,kind,title,title_en,url,player,player_id,audio_url,published_on,duration_seconds,language,country_code,summary,topics,people,related_record_ids,candidate_id)
      values (e.channel_pub,e.kind,e.title,e.title_en,e.url,e.player,e.player_id,e.audio_url,e.published_on,e.duration_seconds,
        coalesce(e.language,e.channel_languages[1],'en'),e.country_code,e.summary,e.topics,e.people,
        coalesce((select array_agg(r.id order by r.id) from public.research_records r where r.id=any(e.related_record_ids)),'{}'),e.id)
      on conflict (candidate_id) do update set channel_id=excluded.channel_id,kind=excluded.kind,title=excluded.title,title_en=excluded.title_en,url=excluded.url,
        player=excluded.player,player_id=excluded.player_id,audio_url=excluded.audio_url,published_on=excluded.published_on,duration_seconds=excluded.duration_seconds,
        language=excluded.language,country_code=excluded.country_code,summary=excluded.summary,topics=excluded.topics,people=excluded.people,related_record_ids=excluded.related_record_ids
      returning m.id into pid;
      update staging.candidate_episodes set published_id=pid,publish_error=null where id=e.id;
      n_ep := n_ep+1;
    exception when others then
      bad := bad+1; update staging.candidate_episodes set publish_error=left(sqlerrm,300) where id=e.id;
    end;
  end loop;
  return jsonb_build_object('channels',n_ch,'episodes',n_ep,'skipped',bad);
end $$;
revoke all on function staging.media_publish() from public, anon, authenticated;

-- updated_at must move when a candidate is edited, or media_publish cannot see the change.
create or replace function staging.media_touch() returns trigger language plpgsql set search_path to '' as $$
begin
  if (to_jsonb(new) - array['updated_at','published_id','publish_error']) is distinct from (to_jsonb(old) - array['updated_at','published_id','publish_error'])
  then new.updated_at := clock_timestamp(); end if;
  return new;
end $$;
revoke all on function staging.media_touch() from public, anon, authenticated;
create trigger media_touch before update on staging.candidate_episodes for each row execute function staging.media_touch();
create trigger media_touch before update on staging.candidate_channels for each row execute function staging.media_touch();

-- 3. Read functions for the website -------------------------------------------

create or replace function public.media_episode_json(e public.media_episodes, c public.media_channels) returns jsonb
language sql stable set search_path to '' as $$
  select jsonb_build_object('id',e.id,'kind',e.kind,'title',e.title,'titleEn',e.title_en,'url',e.url,'player',e.player,'playerId',e.player_id,
    'audioUrl',e.audio_url,'publishedOn',e.published_on,'duration',e.duration_seconds,'language',e.language,'country',coalesce(e.country_code,c.country_code),
    'summary',e.summary,'topics',e.topics,'people',e.people,
    'channel',jsonb_build_object('slug',c.slug,'name',c.name,'platform',c.platform,'owner',c.owner_name),
    'related',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'url',r.url,'year',r.year) order by r.id)
      from public.research_records r where r.id = any(e.related_record_ids)),'[]'::jsonb))
$$;

create or replace function public.explore_media(p_q text default '', p_topics text[] default '{}', p_kind text default '', p_topic text default '',
  p_language text default '', p_channel text default '', p_page integer default 1, p_size integer default 24) returns jsonb
language sql stable set search_path to '' as $$
  with q as (
    select left(btrim(coalesce(p_q,'')),200) as t, greatest(1,least(coalesce(p_page,1),1000)) as pg, greatest(1,least(coalesce(p_size,24),48)) as sz
  ), tq as (
    select q.*, websearch_to_tsquery('pg_catalog.english',q.t) || websearch_to_tsquery('pg_catalog.simple',q.t) as query from q
  ), base as (
    select e.id, e.kind, e.topics, e.language, e.published_on, c.slug,
      case when tq.t='' then 0 else ts_rank_cd(e.search_vector,tq.query) + case when e.topics && coalesce(p_topics,'{}') then 0.4 else 0 end end as score
    from public.media_episodes e join public.media_channels c on c.id=e.channel_id cross join tq
    where e.status='published' and c.status='published'
      and (tq.t='' or e.search_vector @@ tq.query or e.topics && coalesce(p_topics,'{}'))
      and (coalesce(p_channel,'')='' or c.slug=p_channel)
  ), hits as (
    select * from base where (coalesce(p_kind,'')='' or kind=p_kind) and (coalesce(p_topic,'')='' or p_topic=any(topics))
      and (coalesce(p_language,'')='' or language=p_language)
  ), shown as (
    select h.id, row_number() over (order by h.score desc, h.published_on desc nulls last, h.id desc) rn from hits h
    order by rn limit (select sz from q) offset (select (pg-1)*sz from q)
  )
  select jsonb_build_object('total',(select count(*) from hits),'page',(select pg from q),'size',(select sz from q),
    'items',coalesce((select jsonb_agg(public.media_episode_json(e,c) order by s.rn) from shown s
      join public.media_episodes e on e.id=s.id join public.media_channels c on c.id=e.channel_id),'[]'::jsonb),
    'facets',jsonb_build_object(
      'kinds',(select coalesce(jsonb_object_agg(kind,n),'{}'::jsonb) from (select kind,count(*) n from base group by 1) k),
      'languages',(select coalesce(jsonb_object_agg(language,n),'{}'::jsonb) from (select language,count(*) n from base group by 1) l),
      'topics',(select coalesce(jsonb_agg(jsonb_build_object('topic',t,'n',n) order by n desc,t),'[]'::jsonb)
        from (select t,count(*) n from base, unnest(topics) t group by 1 order by 2 desc,1 limit 40) x)))
$$;

create or replace function public.explore_media_channels(p_slug text default '') returns jsonb
language sql stable set search_path to '' as $$
  select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('slug',c.slug,'name',c.name,'platform',c.platform,'url',c.url,'owner',c.owner_name,
      'ownerType',c.owner_type,'sourceSlug',(select s.slug from public.sources s where s.slug=c.source_slug and s.status='published'),
      'country',c.country_code,'languages',c.languages,'topics',c.topics,'people',c.people,'about',c.about,'artwork',c.artwork_url is not null,
      'checkedOn',c.checked_on,'episodes',coalesce(x.n,0),'latestOn',x.latest) order by coalesce(x.n,0)=0, x.latest desc nulls last, c.name),'[]'::jsonb))
  from public.media_channels c
  left join lateral (select count(*) n, max(e.published_on) latest from public.media_episodes e where e.channel_id=c.id and e.status='published') x on true
  where c.status='published' and (coalesce(p_slug,'')='' or c.slug=p_slug)
$$;

create or replace function public.explore_media_episode(p_id bigint) returns jsonb
language sql stable set search_path to '' as $$
  select public.media_episode_json(e,c) from public.media_episodes e join public.media_channels c on c.id=e.channel_id
  where e.id=p_id and e.status='published' and c.status='published'
$$;

revoke all on function public.media_episode_json(public.media_episodes,public.media_channels), public.explore_media(text,text[],text,text,text,text,integer,integer),
  public.explore_media_channels(text), public.explore_media_episode(bigint) from public;
grant execute on function public.media_episode_json(public.media_episodes,public.media_channels), public.explore_media(text,text[],text,text,text,text,integer,integer),
  public.explore_media_channels(text), public.explore_media_episode(bigint) to anon, authenticated;
