-- Fetches podcast feeds and video lists into staging, then enriches episodes with the Batches API.
create table if not exists staging.media_fetch (
  id bigint generated always as identity primary key,
  channel_candidate_id bigint references staging.candidate_channels(id) on delete cascade,
  kind text not null check (kind in ('rss','youtube-export')),
  url text not null,
  request_id bigint,
  status text not null default 'queued' check (status in ('queued','sent','parsed','failed')),
  note text,
  items int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists staging.media_ai_batches (
  id bigint generated always as identity primary key,
  submit_request bigint, batch_id text, status_request bigint, results_url text, results_request bigint,
  status text, counts jsonb, note text, n int,
  created_at timestamptz not null default now(), collected_at timestamptz
);
-- One row per candidate episode found, before it is judged relevant.
create table if not exists staging.media_items (
  id bigint generated always as identity primary key,
  channel_candidate_id bigint not null references staging.candidate_channels(id) on delete cascade,
  canonical_url text not null unique,
  item jsonb not null,
  status text not null default 'new' check (status in ('new','submitted','answered','relevant','not_relevant','error','loaded')),
  batch bigint references staging.media_ai_batches(id),
  output text, result jsonb, note text, tries int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists media_items_status_idx on staging.media_items(status);
create index if not exists media_items_channel_candidate_id_idx on staging.media_items(channel_candidate_id);
create index if not exists media_items_batch_idx on staging.media_items(batch);
alter table staging.media_fetch enable row level security;
alter table staging.media_ai_batches enable row level security;
alter table staging.media_items enable row level security;
revoke all on staging.media_fetch, staging.media_ai_batches, staging.media_items from anon, authenticated;

create or replace function staging.media_clean(t text) returns text language sql immutable set search_path to 'pg_catalog' as $$
  select btrim(regexp_replace(regexp_replace(
    replace(replace(replace(replace(replace(replace(replace(replace(
      regexp_replace(regexp_replace(coalesce(t,''),'<(br|/p|/li|/div)[^>]*>',E'\n','gi'),'<[^>]+>',' ','g'),
      '&nbsp;',' '),'&#39;',''''),'&apos;',''''),'&quot;','"'),'&rsquo;','’'),'&lt;','<'),'&gt;','>'),'&amp;','&'),
    '[ \t\u00a0]+',' ','g'),E'\\s*\n\\s*',E'\n','g'))
$$;

create or replace function staging.media_dur(t text) returns int language plpgsql immutable set search_path to 'pg_catalog' as $$
declare p text; v numeric := 0;
begin
  if t is null or btrim(t) !~ '^[0-9]+(\.[0-9]+)?(:[0-9]+(\.[0-9]+)?){0,2}$' then return null; end if;
  foreach p in array string_to_array(btrim(t),':') loop v := v*60 + p::numeric; end loop;
  return nullif(round(v)::int,0);
end $$;

create or replace function staging.media_fetch_send() returns int language plpgsql set search_path to 'public','extensions' as $$
declare r record; n int := 0;
begin
  for r in select * from staging.media_fetch where status='queued' order by id limit 40 loop
    update staging.media_fetch set request_id = net.http_get(url := r.url, headers := '{"user-agent":"Mozilla/5.0 (compatible; podcast-feed-reader)"}'::jsonb, timeout_milliseconds := 90000),
      status='sent', updated_at=now() where id=r.id;
    n := n+1;
  end loop;
  return n;
end $$;

create or replace function staging.media_fetch_parse() returns int language plpgsql set search_path to 'public','extensions' as $$
declare r record; resp record; x xml; it xml; n int; tot int := 0; l text; j jsonb; v jsonb; k text; au text; ttl text; lk text; g text; d date;
  ns text[] := array[array['itunes','http://www.itunes.com/dtds/podcast-1.0.dtd'],array['content','http://purl.org/rss/1.0/modules/content/']];
  function_note text;
begin
  for r in select * from staging.media_fetch where status='sent' order by id loop
    select status_code, content, error_msg into resp from net._http_response where id=r.request_id;
    if not found then
      if r.updated_at < now() - interval '15 minutes' then update staging.media_fetch set status='failed', note='no response' where id=r.id; end if;
      continue;
    end if;
    if resp.status_code is distinct from 200 then
      update staging.media_fetch set status='failed', note=left(coalesce('HTTP '||resp.status_code,'')||' '||coalesce(resp.error_msg,''),300), updated_at=now() where id=r.id; continue;
    end if;
    n := 0;
    begin
      if r.kind='rss' then
        x := regexp_replace(resp.content,'^\s*(\ufeff)?\s*','')::xml;
        for it in select unnest(xpath('/rss/channel/item',x)) loop
          ttl := staging.media_clean((xpath('string(/item/title)',it))[1]::text);
          au := replace((xpath('string(/item/enclosure/@url)',it))[1]::text,'&amp;','&');
          lk := btrim(replace((xpath('string(/item/link)',it))[1]::text,'&amp;','&'));
          g := btrim(replace((xpath('string(/item/guid)',it))[1]::text,'&amp;','&'));
          d := null; begin d := ((xpath('string(/item/pubDate)',it))[1]::text)::timestamptz::date; exception when others then d := null; end;
          if coalesce(au,'')='' or coalesce(ttl,'')='' then continue; end if;
          k := 'rss:'||r.channel_candidate_id||':'||md5(coalesce(nullif(g,''),au));
          insert into staging.media_items(channel_candidate_id,canonical_url,item) values (r.channel_candidate_id,k,jsonb_strip_nulls(jsonb_build_object(
            'kind','audio','title',ttl,'url',case when lk ~ '^https?://' then lk end,'guid',nullif(g,''),'audio_url',regexp_replace(au,'^http://','https://'),
            'published_on',d,'duration',staging.media_dur((xpath('string(/item/itunes:duration)',it,ns))[1]::text),
            'desc',left((select t from (values (staging.media_clean(replace(replace((xpath('string(/item/description)',it))[1]::text,'&lt;','<'),'&gt;','>'))),
                (staging.media_clean(replace(replace((xpath('string(/item/content:encoded)',it,ns))[1]::text,'&lt;','<'),'&gt;','>'))),
                (staging.media_clean(replace(replace((xpath('string(/item/itunes:summary)',it,ns))[1]::text,'&lt;','<'),'&gt;','>')))) q(t) order by length(t) desc limit 1),6000))))
          on conflict (canonical_url) do nothing;
          n := n+1;
        end loop;
      else
        for l in select t from regexp_split_to_table(resp.content,E'\n') t where btrim(t)<>'' loop
          j := (l::jsonb->>'content')::jsonb;
          for v in select e from jsonb_array_elements(coalesce(j#>'{results,0,data,videos}','[]')) e loop
            insert into staging.media_items(channel_candidate_id,canonical_url,item)
            select c.id,'youtube:'||(v->>'id'),jsonb_strip_nulls(jsonb_build_object('kind','video','title',v->>'title','url','https://www.youtube.com/watch?v='||(v->>'id'),
              'player_id',v->>'id','published_on',coalesce(v->>'publishDate',v->>'publishedTime')::timestamptz::date,'date_exact',(v->>'publishDate') is not null,'duration',(v->>'lengthSeconds')::int,'desc',left(v->>'description',6000)))
            from staging.candidate_channels c where c.yt_channel_id=v#>>'{channel,id}'
            on conflict (canonical_url) do nothing;
            n := n+1;
          end loop;
        end loop;
      end if;
      update staging.media_fetch set status='parsed', items=n, updated_at=now() where id=r.id;
      tot := tot+n;
    exception when others then
      update staging.media_fetch set status='failed', note=left(sqlerrm,300), updated_at=now() where id=r.id;
    end;
  end loop;
  return tot;
end $$;
alter table staging.candidate_channels add column if not exists yt_channel_id text;
revoke all on function staging.media_fetch_send(), staging.media_fetch_parse(), staging.media_clean(text), staging.media_dur(text) from public, anon, authenticated;
