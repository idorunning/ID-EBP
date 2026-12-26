-- snapshot: none (replaces one read function, changes no rows)
-- Short videos: explore_media accepts p_kind = 'short' for videos of three minutes or less.
-- Everything else about the function is as it was in 20261223040000_channels_search_corrections.sql.

create or replace function public.explore_media(p_q text default '', p_topics text[] default '{}', p_kind text default '', p_topic text default '',
  p_language text default '', p_channel text default '', p_page integer default 1, p_size integer default 24) returns jsonb
language sql stable set search_path to '' as $$
  with q as (
    select left(btrim(coalesce(p_q,'')),200) as t, greatest(1,least(coalesce(p_page,1),1000)) as pg, greatest(1,least(coalesce(p_size,24),48)) as sz
  ), tq as (
    select q.*, websearch_to_tsquery('pg_catalog.english',q.t) || websearch_to_tsquery('pg_catalog.simple',q.t) as query from q
  ), base as (
    select e.id, e.kind, e.duration_seconds, e.topics, e.language, e.published_on, c.slug, c.topics as channel_topics,
      case when tq.t='' then 0 else ts_rank_cd(e.search_vector,tq.query) + case when e.topics && coalesce(p_topics,'{}') then 0.4 else 0 end end as score
    from public.media_episodes e join public.media_channels c on c.id=e.channel_id cross join tq
    where e.status='published' and c.status='published'
      and (tq.t='' or e.search_vector @@ tq.query or e.topics && coalesce(p_topics,'{}'))
      and (coalesce(p_channel,'')='' or c.slug=p_channel)
  ), hits as (
    select * from base where (coalesce(p_kind,'')='' or kind=p_kind or (p_kind='short' and kind='video' and duration_seconds<=180)) and (coalesce(p_topic,'')='' or p_topic=any(topics)
        -- A channel's own tag, used by no episode, shows that channel's episodes.
        or (p_topic=any(channel_topics) and not exists (select 1 from base b where p_topic=any(b.topics))))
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
