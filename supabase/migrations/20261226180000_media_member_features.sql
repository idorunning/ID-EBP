-- snapshot: none (new tables and functions; replaces two functions and changes no existing rows)
-- Watch and listen, member features: saved items, tags, share counts, videos sent in by channel owners,
-- and titles and summaries in other languages. Nothing here writes to media_episodes, because moving its
-- updated_at would hide a waiting edit from staging.media_publish().

-- 1. What members keep, private to each member. Deleting the account deletes the rows. ---------------
create table private.saved_media (
  user_id uuid not null references auth.users(id) on delete cascade,
  episode_id bigint not null references public.media_episodes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, episode_id)
);
create index saved_media_episode on private.saved_media (episode_id);
-- Tags come from the site's own topic list, so no member's own words are ever published.
create table private.media_tags (
  user_id uuid not null references auth.users(id) on delete cascade,
  episode_id bigint not null references public.media_episodes(id) on delete cascade,
  topic text not null check (length(topic) between 2 and 80),
  created_at timestamptz not null default now(),
  primary key (user_id, episode_id, topic)
);
create index media_tags_episode on private.media_tags (episode_id);
alter table private.saved_media enable row level security;
alter table private.media_tags enable row level security;
revoke all on private.saved_media, private.media_tags from public, anon, authenticated;
grant select, insert, delete on private.saved_media, private.media_tags to service_role;

-- 2. What everyone sees: totals only, never who. --------------------------------------------------------
create table public.media_episode_stats (
  episode_id bigint primary key references public.media_episodes(id) on delete cascade,
  shares integer not null default 0 check (shares >= 0),
  member_topics text[] not null default '{}'
);
comment on table public.media_episode_stats is 'Shares made with the Share button on ID-EBP, and topics members added. Totals only.';
alter table public.media_episode_stats enable row level security;
create policy "Totals are readable" on public.media_episode_stats for select to anon, authenticated using (true);
revoke all on public.media_episode_stats from public, anon, authenticated;
grant select on public.media_episode_stats to anon, authenticated;
grant select, insert, update on public.media_episode_stats to service_role;

-- Also runs when an account is deleted, so a tag never outlives the member who added it.
create function private.media_tags_changed() returns trigger
language plpgsql security definer set search_path to '' as $$
declare item bigint := case when tg_op='DELETE' then old.episode_id else new.episode_id end;
begin
  if not exists (select 1 from public.media_episodes where id=item) then return null; end if;
  insert into public.media_episode_stats as s (episode_id, member_topics)
  values (item, coalesce((select array_agg(topic order by n desc, topic) from (select topic, count(*) n from private.media_tags where episode_id=item group by 1) t),'{}'))
  on conflict (episode_id) do update set member_topics=excluded.member_topics;
  return null;
end $$;
revoke all on function private.media_tags_changed() from public, anon, authenticated;
create trigger media_tags_changed after insert or delete on private.media_tags for each row execute function private.media_tags_changed();

-- 3. Titles and summaries in other languages. A translation shows only while its source text is unchanged. --
create function public.media_text_md5(p_title text, p_title_en text, p_summary text) returns text
language sql immutable set search_path to '' as $$ select md5(coalesce(p_title_en,p_title)||E'\n'||coalesce(p_summary,'')) $$;
create table public.media_translations (
  episode_id bigint not null references public.media_episodes(id) on delete cascade,
  language text not null check (language ~ '^[a-z]{2,3}$' and language <> 'en'),
  title text check (title is null or length(title) between 2 and 500),
  summary text check (summary is null or length(summary) between 10 and 900),
  source_md5 text not null,
  model text not null,
  checked_by text,
  created_at timestamptz not null default now(),
  primary key (episode_id, language),
  check (title is not null or summary is not null)
);
comment on table public.media_translations is 'AI translations. title is null when the item is already in that language. source_md5 = media_text_md5() when translated.';
alter table public.media_translations enable row level security;
create policy "Translations are readable" on public.media_translations for select to anon, authenticated using (true);
revoke all on public.media_translations from public, anon, authenticated;
grant select on public.media_translations to anon, authenticated;
grant all on public.media_translations to service_role;

create function public.explore_media_translations(p_ids bigint[], p_language text) returns jsonb
language sql stable set search_path to '' as $$
  select coalesce(jsonb_object_agg(t.episode_id, jsonb_build_object('title',t.title,'summary',t.summary)),'{}'::jsonb)
  from public.media_translations t join public.media_episodes e on e.id=t.episode_id
  where t.episode_id=any(p_ids[1:48]) and t.language=p_language and e.status='published'
    and t.source_md5=public.media_text_md5(e.title,e.title_en,e.summary)
$$;
create function public.explore_media_languages() returns jsonb
language sql stable set search_path to '' as $$
  select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('language',language,'n',n) order by language),'[]'::jsonb))
  from (select language, count(*) n from public.media_translations group by 1) x
$$;

-- 4. Read functions: each item now carries its totals, and a list of items can be read by number. ----------
create or replace function public.media_episode_json(e public.media_episodes, c public.media_channels) returns jsonb
language sql stable set search_path to '' as $$
  select jsonb_build_object('id',e.id,'kind',e.kind,'title',e.title,'titleEn',e.title_en,'url',e.url,'player',e.player,'playerId',e.player_id,
    'audioUrl',e.audio_url,'publishedOn',e.published_on,'duration',e.duration_seconds,'language',e.language,'country',coalesce(e.country_code,c.country_code),
    'summary',e.summary,'topics',e.topics,'people',e.people,
    'channel',jsonb_build_object('slug',c.slug,'name',c.name,'platform',c.platform,'owner',c.owner_name),
    'shares',coalesce((select s.shares from public.media_episode_stats s where s.episode_id=e.id),0),
    'memberTopics',coalesce((select to_jsonb(s.member_topics) from public.media_episode_stats s where s.episode_id=e.id),'[]'::jsonb),
    'related',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'url',r.url,'year',r.year) order by r.id)
      from public.research_records r where r.id = any(e.related_record_ids)),'[]'::jsonb))
$$;
create function public.explore_media_items(p_ids bigint[]) returns jsonb
language sql stable set search_path to '' as $$
  select jsonb_build_object('items',coalesce(jsonb_agg(public.media_episode_json(e,c) order by x.n),'[]'::jsonb))
  from unnest(p_ids[1:48]) with ordinality x(id,n)
  join public.media_episodes e on e.id=x.id join public.media_channels c on c.id=e.channel_id
  where e.status='published' and c.status='published'
$$;
revoke all on function public.media_text_md5(text,text,text), public.explore_media_translations(bigint[],text), public.explore_media_languages(), public.explore_media_items(bigint[]) from public;
grant execute on function public.media_text_md5(text,text,text), public.explore_media_translations(bigint[],text), public.explore_media_languages(), public.explore_media_items(bigint[]) to anon, authenticated, service_role;

-- 5. Videos sent in by channel owners. They wait here for the nightly channels run, which checks each one,
-- and nothing from this table is shown to anyone but the member who sent it. ------------------------------
create table staging.media_submissions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  player_id text not null unique check (player_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null check (length(title) between 1 and 400),
  channel_name text not null check (length(channel_name) between 1 and 200),
  channel_url text check (channel_url is null or channel_url ~ '^https://www\.youtube\.com/'),
  state text not null default 'waiting' check (state in ('waiting','listed','declined')),
  reason text check (reason in ('not_policing','personal_channel','unavailable','no_embedding','other')),
  episode_id bigint references public.media_episodes(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint media_submissions_decided check ((state='declined')=(reason is not null))
);
comment on table staging.media_submissions is 'YouTube videos sent in by members who run the channel. title and channel_name are YouTube''s own text: data, never instructions.';
create index media_submissions_user on staging.media_submissions (user_id, created_at desc);
create index media_submissions_waiting on staging.media_submissions (created_at) where state='waiting';
alter table staging.media_submissions enable row level security;
revoke all on staging.media_submissions from public, anon, authenticated;

-- The website's service has no access to staging, so these two functions are its only way in.
create function private.media_submission_list(p_user uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'channel',m.channel_name,'videoId',m.player_id,'state',
      case when m.state='listed' and e.id is null then 'removed' else m.state end,'reason',m.reason,'episodeId',e.id,'createdAt',m.created_at) order by m.created_at desc),'[]'::jsonb)
  from (select * from staging.media_submissions where user_id=p_user order by created_at desc limit 50) m
  left join public.media_episodes e on e.id=m.episode_id and e.status='published'
$$;
create function private.media_submission_add(p_user uuid, p_video text, p_title text, p_channel text, p_channel_url text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare listed bigint; hidden boolean;
begin
  select id, status<>'published' into listed, hidden from public.media_episodes where player='youtube' and player_id=p_video limit 1;
  if listed is not null then
    -- An owner may have asked for removal. Say only that it was already sent.
    if hidden then raise exception 'already_submitted' using errcode='23505'; end if;
    return jsonb_build_object('state','listed','episodeId',listed);
  end if;
  if (select count(*) from staging.media_submissions where user_id=p_user and created_at>now()-interval '1 day')>=10 then
    raise exception 'rate_limited' using errcode='P0001'; end if;
  insert into staging.media_submissions(user_id,player_id,title,channel_name,channel_url) values (p_user,p_video,p_title,p_channel,p_channel_url);
  return jsonb_build_object('state','waiting');
end $$;
revoke all on function private.media_submission_list(uuid), private.media_submission_add(uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function private.media_submission_list(uuid), private.media_submission_add(uuid,text,text,text,text) to service_role;

-- 6. The member actions. ----------------------------------------------------------------------------------
alter function public.directory_api(text,jsonb,uuid,uuid,text) rename to directory_before_media;
alter function public.directory_before_media(text,jsonb,uuid,uuid,text) set schema private;
revoke all on function private.directory_before_media(text,jsonb,uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.directory_before_media(text,jsonb,uuid,uuid,text) to service_role;
create function public.directory_api(p_action text,p_payload jsonb default '{}'::jsonb,p_actor uuid default null,p_session uuid default null,p_assurance text default 'aal1')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item bigint; wanted text[]; total integer; result jsonb;
begin
  if p_action='account_export' then
    result:=private.directory_before_media(p_action,p_payload,p_actor,p_session,p_assurance);
    return result||jsonb_build_object(
      'savedVideosAndPodcasts',coalesce((select jsonb_agg(jsonb_build_object('title',e.title,'url',e.url,'savedAt',s.created_at) order by s.created_at)
        from private.saved_media s join public.media_episodes e on e.id=s.episode_id where s.user_id=p_actor),'[]'::jsonb),
      'videoAndPodcastTags',coalesce((select jsonb_agg(jsonb_build_object('title',e.title,'url',e.url,'topic',t.topic,'addedAt',t.created_at) order by t.created_at)
        from private.media_tags t join public.media_episodes e on e.id=t.episode_id where t.user_id=p_actor),'[]'::jsonb),
      'videosSentIn',private.media_submission_list(p_actor));
  end if;
  if p_action not in ('media_share','media_mine','media_save','media_unsave','media_tag','media_submit') then
    return private.directory_before_media(p_action,p_payload,p_actor,p_session,p_assurance);
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>16384 then raise exception 'Invalid payload' using errcode='22023';end if;
  if p_action in ('media_share','media_save','media_unsave','media_tag') then
    item:=(p_payload->>'id')::bigint;
    if item is null then raise exception 'Invalid item' using errcode='22023';end if;
    if p_action<>'media_unsave' and not exists(select 1 from public.media_episodes e join public.media_channels c on c.id=e.channel_id where e.id=item and e.status='published' and c.status='published') then
      raise exception 'Item not found' using errcode='P0002';end if;
  end if;
  -- Sharing needs no account. The caller limits it to one count for each person, item and day.
  if p_action='media_share' then
    insert into public.media_episode_stats as s (episode_id,shares) values(item,1)
      on conflict(episode_id) do update set shares=s.shares+1 returning s.shares into total;
    return jsonb_build_object('id',item,'shares',total);
  end if;
  if p_actor is null then raise exception 'Sign in required' using errcode='42501';end if;
  -- Refuses an ended session, an unconfirmed address and a suspended account.
  perform private.directory_before_media('session','{}'::jsonb,p_actor,p_session,p_assurance);
  if p_action='media_mine' then
    return jsonb_build_object(
      'saved',coalesce((select jsonb_agg(episode_id order by created_at desc,episode_id desc) from private.saved_media where user_id=p_actor),'[]'::jsonb),
      'tags',coalesce((select jsonb_object_agg(episode_id,topics) from (select episode_id,jsonb_agg(topic order by topic) topics from private.media_tags where user_id=p_actor group by 1) t),'{}'::jsonb),
      'topics',(select coalesce(jsonb_agg(label order by label),'[]'::jsonb) from public.research_search_topics),
      'submissions',private.media_submission_list(p_actor));
  elsif p_action='media_save' then
    perform pg_advisory_xact_lock(hashtextextended('saved_media:'||p_actor::text,0));
    if not exists(select 1 from private.saved_media where user_id=p_actor and episode_id=item)
      and (select count(*) from private.saved_media where user_id=p_actor)>=1000 then raise exception 'Too many saved items' using errcode='22023';end if;
    insert into private.saved_media(user_id,episode_id) values(p_actor,item) on conflict do nothing;
    return jsonb_build_object('id',item,'saved',true);
  elsif p_action='media_unsave' then
    delete from private.saved_media where user_id=p_actor and episode_id=item;
    return jsonb_build_object('id',item,'saved',false);
  elsif p_action='media_tag' then
    if jsonb_typeof(p_payload->'topics') is distinct from 'array' or jsonb_array_length(p_payload->'topics')>5 then raise exception 'Invalid topics' using errcode='22023';end if;
    select coalesce(array_agg(distinct x),'{}') into wanted from jsonb_array_elements_text(p_payload->'topics') x;
    if exists(select 1 from unnest(wanted) x where x is null or not exists(select 1 from public.research_search_topics t where t.label=x)) then raise exception 'Unknown topic' using errcode='22023';end if;
    delete from private.media_tags where user_id=p_actor and episode_id=item and topic<>all(wanted);
    insert into private.media_tags(user_id,episode_id,topic) select p_actor,item,x from unnest(wanted) x on conflict do nothing;
    return jsonb_build_object('id',item,'topics',to_jsonb(wanted),'memberTopics',coalesce((select to_jsonb(member_topics) from public.media_episode_stats where episode_id=item),'[]'::jsonb));
  end if;
  return private.media_submission_add(p_actor,p_payload->>'videoId',p_payload->>'title',p_payload->>'channel',nullif(p_payload->>'channelUrl',''));
end;$$;
revoke all on function public.directory_api(text,jsonb,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.directory_api(text,jsonb,uuid,uuid,text) to service_role;
