-- Record curator, first part (28 Dec 2026): finds duplicates, shared list-page links and retracted research,
-- merges exact duplicate copies with a way to undo each one, and marks retracted work for readers.
-- snapshot: none (new tables, functions and jobs; no existing row is changed by this file)

-- Every problem the curator finds. 'safe' findings may be acted on automatically, 'review' ones wait for a person.
create table private.record_findings (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('duplicate','listing_link','retraction')),
  record_id text not null,
  other_id text not null default '',
  certainty text not null check (certainty in ('safe','review')),
  detail jsonb not null default '{}',
  status text not null default 'open' check (status in ('open','done','dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (kind, record_id, other_id)
);
create index record_findings_open_idx on private.record_findings (kind, certainty) where status='open';

-- A record taken out of the catalogue, kept whole so it can be put back.
create table private.removed_records (
  record_id text primary key,
  kept_id text not null,
  reason text not null,
  record jsonb not null,
  related jsonb not null,
  kept_before jsonb not null,
  kept_after jsonb not null,
  removed_at timestamptz not null default now()
);

create table private.curator_settings (
  id boolean primary key default true check (id),
  auto_merge boolean not null default true,
  merge_limit int not null default 100 check (merge_limit between 0 and 500),
  check_limit int not null default 2000 check (check_limit between 0 and 5000)
);
insert into private.curator_settings default values;

alter table private.record_findings enable row level security;
alter table private.removed_records enable row level security;
alter table private.curator_settings enable row level security;
revoke all on private.record_findings, private.removed_records, private.curator_settings from public, anon, authenticated;

-- What readers are told about a record.
create table public.research_notices (
  record_id text primary key references public.research_records(id) on delete cascade,
  notice text not null check (notice in ('retracted','retraction-notice')),
  evidence text not null,
  found_at timestamptz not null default now()
);
alter table public.research_notices enable row level security;
create policy "Notices are public" on public.research_notices for select using (true);
revoke all on public.research_notices from public, anon, authenticated;
grant select on public.research_notices to anon, authenticated, service_role;

-- Looks for problems. Adds only findings it has not recorded before, so a dismissed one stays dismissed.
create function private.curator_find() returns int language plpgsql set search_path = '' as $$
declare added int := 0; n int;
begin
  -- Same DOI, same title and no disagreement about the year: copies of one item. The fullest copy is kept.
  with r as (
    select id, lower(btrim(doi)) doi, regexp_replace(lower(title),'[^[:alnum:]]','','g') t, year,
      (case when coalesce(btrim(summary),'')<>'' and summary !~* '^(Public repository metadata entry|Resource identified in the official source listing|Publisher-listed resource)' and summary !~* 'Stage 2 inventory' then 8 else 0 end)
      + (coalesce(btrim(authors),'')<>'')::int + (year is not null)::int + (coalesce(btrim(publication),'')<>'')::int
      + (coalesce(access_std,'')='open')::int
      + (case when source in ('Global Policing Database','Center for Evidence-Based Crime Policy') then 0 else 2 end) as score
    from public.research_records where coalesce(btrim(doi),'')<>''
  ), g as (
    select doi, t, array_agg(id order by score desc, id) ids from r where length(t)>30
    group by doi, t having count(*)>1 and count(distinct year)<=1
  ), pairs as (
    select u.id record_id, g.ids[1] other_id, g.doi from g cross join lateral unnest(g.ids[2:]) u(id)
  )
  insert into private.record_findings(kind,record_id,other_id,certainty,detail)
    select 'duplicate', p.record_id, p.other_id, 'safe', jsonb_build_object('why','Same DOI and title','doi',p.doi) from pairs p
     where not exists (select 1 from private.record_findings f where f.kind='duplicate'
       and ((f.record_id=p.record_id and f.other_id=p.other_id) or (f.record_id=p.other_id and f.other_id=p.record_id)))
  on conflict do nothing;
  get diagnostics n = row_count; added := added+n;

  -- Likely copies that a person should judge.
  with r as (
    select id, lower(btrim(coalesce(doi,''))) doi, regexp_replace(lower(title),'[^[:alnum:]]','','g') t, year, lower(btrim(authors)) a
    from public.research_records
  ), g as (
    select array_agg(id order by id) ids, 'Same DOI, different title or year' why from r where doi<>'' group by doi having count(*)>1
    union all
    select array_agg(id order by id), 'Same title, year and authors' from r where length(t)>30 and year is not null and a<>'' group by t, year, a having count(*)>1
  ), pairs as (
    select distinct on (u.id, g.ids[1]) u.id record_id, g.ids[1] other_id, g.why from g cross join lateral unnest(g.ids[2:]) u(id)
  )
  insert into private.record_findings(kind,record_id,other_id,certainty,detail)
    select 'duplicate', p.record_id, p.other_id, 'review', jsonb_build_object('why',p.why) from pairs p
     where not exists (select 1 from private.record_findings f where f.kind='duplicate'
       and ((f.record_id=p.record_id and f.other_id=p.other_id) or (f.record_id=p.other_id and f.other_id=p.record_id)))
  on conflict do nothing;
  get diagnostics n = row_count; added := added+n;

  -- Several different items pointing at one address: the link reaches a list, not the item.
  with g as (
    select url from public.research_records where coalesce(url,'')<>'' group by url having count(*)>=3 and count(distinct lower(title))>=2
  )
  insert into private.record_findings(kind,record_id,certainty,detail)
    select 'listing_link', r.id, 'review', jsonb_build_object('url',r.url) from public.research_records r join g on g.url=r.url
  on conflict do nothing;
  get diagnostics n = row_count; added := added+n;

  -- Publishers put the retraction in the title.
  insert into public.research_notices(record_id,notice,evidence)
    select id, case when title ~* '^\W*retracted' then 'retracted' else 'retraction-notice' end, 'Title'
      from public.research_records where title ~* '^\W*(retracted( article)?\s*:|retraction( note| notice)?(\s*:| to\y|$))'
  on conflict do nothing;
  get diagnostics n = row_count; added := added+n;
  return added;
end $$;

-- Takes one duplicate out of the catalogue and moves what it adds onto the copy that stays.
create function private.record_merge(p_drop text, p_keep text, p_reason text) returns void language plpgsql set search_path = '' as $$
declare gone public.research_records; keep public.research_records; after public.research_records; extra jsonb;
  placeholder constant text := '^(Public repository metadata entry|Resource identified in the official source listing|Publisher-listed resource)|Stage 2 inventory';
begin
  if p_drop = p_keep then raise exception 'ID-EBP curator: a record cannot be merged into itself'; end if;
  select * into gone from public.research_records where id=p_drop for update;
  if not found then raise exception 'ID-EBP curator: record % not found', p_drop; end if;
  select * into keep from public.research_records where id=p_keep for update;
  if not found then raise exception 'ID-EBP curator: record % not found', p_keep; end if;

  extra := jsonb_build_object(
    'verification_items', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from private.verification_items x where x.record_id=p_drop),
    'research_enrichment_evidence', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from private.research_enrichment_evidence x where x.record_id=p_drop),
    'research_summary_translations', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from public.research_summary_translations x where x.record_id=p_drop),
    'study_type_items', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from staging.study_type_items x where x.record_id=p_drop),
    'haiku_summaries', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from staging.haiku_summaries x where x.record_id=p_drop),
    'practice', (select coalesce(jsonb_agg(x.id),'[]') from public.research_practice x where x.record_id=p_drop),
    'news', (select coalesce(jsonb_agg(x.id),'[]') from public.news_items x where x.cited_record_id=p_drop));

  update public.research_records k set
    authors = case when coalesce(btrim(k.authors),'')='' then gone.authors else k.authors end,
    year = coalesce(k.year, gone.year),
    publication = case when coalesce(btrim(k.publication),'')='' then gone.publication else k.publication end,
    summary = case when (coalesce(btrim(k.summary),'')='' or k.summary ~* placeholder) and coalesce(btrim(gone.summary),'')<>'' and gone.summary !~* placeholder then gone.summary else k.summary end,
    language = coalesce(k.language, gone.language),
    study_type = coalesce(k.study_type, gone.study_type),
    tags = case when coalesce(cardinality(k.tags),0)=0 then gone.tags else k.tags end
   where k.id=p_keep returning * into after;

  update public.research_practice set record_id=p_keep where record_id=p_drop;
  update public.news_items set cited_record_id=p_keep where cited_record_id=p_drop;
  delete from private.verification_items where record_id=p_drop;

  insert into private.removed_records(record_id,kept_id,reason,record,related,kept_before,kept_after)
    values (p_drop, p_keep, p_reason, to_jsonb(gone)-'search_vector', extra, to_jsonb(keep)-'search_vector', to_jsonb(after)-'search_vector');
  delete from public.research_records where id=p_drop;
end $$;

-- Puts rows back into a table from their saved JSON, leaving out columns the database works out itself.
create function private.curator_put_back(p_table regclass, p_rows jsonb) returns void language plpgsql set search_path = '' as $$
declare cols text;
begin
  select string_agg(quote_ident(attname), ',' order by attnum) into cols from pg_catalog.pg_attribute
   where attrelid=p_table and attnum>0 and not attisdropped and attgenerated='';
  execute format('insert into %s (%s) overriding system value select %s from jsonb_populate_recordset(null::%s,$1) on conflict do nothing', p_table, cols, cols, p_table) using p_rows;
end $$;

-- Undoes one merge, and remembers not to merge that pair again.
create function private.record_restore(p_id text) returns void language plpgsql set search_path = '' as $$
declare m private.removed_records; t text; now_keep jsonb; field text;
begin
  select * into m from private.removed_records where record_id=p_id for update;
  if not found then raise exception 'ID-EBP curator: % was not removed', p_id; end if;
  perform private.curator_put_back('public.research_records', jsonb_build_array(m.record));
  foreach t in array array['private.verification_items','private.research_enrichment_evidence','public.research_summary_translations','staging.study_type_items','staging.haiku_summaries'] loop
    perform private.curator_put_back(t::regclass, m.related->(split_part(t,'.',2)));
  end loop;
  update public.research_practice set record_id=p_id where to_jsonb(id) <@ (m.related->'practice');
  update public.news_items set cited_record_id=p_id where to_jsonb(id) <@ (m.related->'news');
  -- Fields the merge filled go back, unless someone has changed them since.
  select to_jsonb(k) into now_keep from public.research_records k where k.id=m.kept_id;
  foreach field in array array['authors','year','publication','summary','language','study_type','tags'] loop
    if now_keep->field = m.kept_after->field and m.kept_after->field is distinct from m.kept_before->field then
      execute format('update public.research_records set %I=(jsonb_populate_record(null::public.research_records,$1)).%I where id=$2', field, field)
        using m.kept_before, m.kept_id;
    end if;
  end loop;
  delete from private.removed_records where record_id=p_id;
  update private.record_findings set status='dismissed', decided_at=now() where kind='duplicate' and record_id=p_id and other_id=m.kept_id;
end $$;

-- Each night: look for problems, then merge a limited number of exact copies after copying the rows.
create function private.curator_nightly() returns int language plpgsql set search_path = '' as $$
declare s private.curator_settings; f record; ids text[]; done int := 0;
begin
  perform private.curator_find();
  select * into s from private.curator_settings;
  if not s.auto_merge then return 0; end if;
  select array_agg(x.id) into ids from (
    select d.id from private.record_findings d
      join public.research_records a on a.id=d.record_id
      join public.research_records b on b.id=d.other_id
     where d.kind='duplicate' and d.certainty='safe' and d.status='open'
     order by d.id limit s.merge_limit) x;
  if ids is null then return 0; end if;
  perform private.snapshot_before_change(array['public.research_records'], 'Nightly merge of duplicate records',
    format('id in (select record_id from private.record_findings where id=any(%1$L::bigint[]) union select other_id from private.record_findings where id=any(%1$L::bigint[]))', ids));
  perform private.allow_bulk_change('Nightly merge of duplicate records');
  for f in select * from private.record_findings where id=any(ids::bigint[]) order by id loop
    -- An earlier merge in this run may already have removed one of the pair.
    if exists (select 1 from public.research_records where id=f.record_id) and exists (select 1 from public.research_records where id=f.other_id) then
      perform private.record_merge(f.record_id, f.other_id, 'Same DOI and title');
      update private.record_findings set status='done', decided_at=now() where id=f.id;
      done := done+1;
    end if;
  end loop;
  return done;
end $$;

-- Retraction check. OpenAlex names possible retractions, then Crossref (which carries Retraction Watch) must agree.
create table staging.retraction_checks (doi text primary key, checked_at timestamptz not null);
create table staging.retraction_requests (request_id bigint primary key, service text not null check (service in ('openalex','crossref')), dois text[] not null, sent_at timestamptz not null default now());
alter table staging.retraction_checks enable row level security;
alter table staging.retraction_requests enable row level security;
revoke all on staging.retraction_checks, staging.retraction_requests from public, anon, authenticated;

create function staging.retraction_start() returns int language plpgsql set search_path = '' as $$
declare batch text[]; api_key text; sent int := 0;
begin
  select decrypted_secret into api_key from vault.decrypted_secrets where name='openalex_api_key';
  for batch in
    select array_agg(doi) from (
      select d.doi, (row_number() over (order by c.checked_at nulls first, d.doi)-1)/50 as part
        from (select distinct lower(btrim(doi)) doi from public.research_records where lower(btrim(doi)) ~ '^10\.[0-9]+/[a-z0-9._;()/:-]+$') d
        left join staging.retraction_checks c on c.doi=d.doi
       order by c.checked_at nulls first, d.doi
       limit (select check_limit from private.curator_settings)) x
    group by part
  loop
    insert into staging.retraction_requests(request_id,service,dois) values (
      net.http_get(url := 'https://api.openalex.org/works?filter=doi:'||array_to_string(batch,'%7C')||',is_retracted:true&per-page=50&select=doi'||coalesce('&api_key='||api_key,''),
        headers := '{"User-Agent":"ID-EBP record check (+https://www.id-ebp.org)"}'::jsonb, timeout_milliseconds := 30000), 'openalex', batch);
    sent := sent+1;
  end loop;
  return sent;
end $$;

create function staging.retraction_collect() returns int language plpgsql set search_path = '' as $$
declare q record; body jsonb; hit text; agreed boolean; marked int := 0;
begin
  for q in select r.*, h.status_code, h.content from staging.retraction_requests r join net._http_response h on h.id=r.request_id order by r.request_id loop
    delete from staging.retraction_requests where request_id=q.request_id;
    -- Anything but a clear answer leaves the DOI due, so it is asked again another night.
    continue when q.status_code is distinct from 200;
    body := q.content::jsonb;
    if q.service='openalex' then
      insert into staging.retraction_checks(doi,checked_at) select unnest(q.dois), now() on conflict (doi) do update set checked_at=excluded.checked_at;
      for hit in select regexp_replace(lower(w->>'doi'),'^https?://(dx\.)?doi\.org/','') from jsonb_array_elements(coalesce(body->'results','[]')) w loop
        continue when hit is null or not hit = any(q.dois);
        insert into staging.retraction_requests(request_id,service,dois) values (
          net.http_get(url := 'https://api.crossref.org/works/'||hit,
            headers := '{"User-Agent":"ID-EBP record check (+https://www.id-ebp.org)"}'::jsonb, timeout_milliseconds := 30000), 'crossref', array[hit]);
      end loop;
    else
      agreed := exists (select 1 from jsonb_array_elements(coalesce(body->'message'->'updated-by','[]')) u where u->>'type' in ('retraction','withdrawal','removal'));
      if agreed then
        insert into public.research_notices(record_id,notice,evidence)
          select id, case when title ~* '^\W*retraction' then 'retraction-notice' else 'retracted' end, 'OpenAlex and Crossref'
            from public.research_records where lower(btrim(doi))=q.dois[1]
        on conflict do nothing;
      end if;
      insert into private.record_findings(kind,record_id,certainty,status,detail)
        select 'retraction', id, case when agreed then 'safe' else 'review' end, case when agreed then 'done' else 'open' end,
          jsonb_build_object('doi',q.dois[1],'why',case when agreed then 'OpenAlex and Crossref agree' else 'OpenAlex says retracted, Crossref does not' end)
          from public.research_records where lower(btrim(doi))=q.dois[1]
      on conflict do nothing;
      marked := marked + agreed::int;
    end if;
  end loop;
  delete from staging.retraction_requests where sent_at < now() - interval '2 hours';
  return marked;
end $$;

revoke all on function private.curator_find(), private.record_merge(text,text,text), private.curator_put_back(regclass,jsonb),
  private.record_restore(text), private.curator_nightly(), staging.retraction_start(), staging.retraction_collect() from public, anon, authenticated;

-- A first look, which writes only findings and notices.
select private.curator_find();

do $$
begin
  if to_regnamespace('cron') is null then raise notice 'No scheduler here'; return; end if;
  perform cron.schedule('curator-nightly','20 3 * * *','select private.curator_nightly()');
  perform cron.schedule('retraction-check-start','40 3 * * *','select staging.retraction_start()');
  perform cron.schedule('retraction-check-collect','*/5 4-5 * * *','select staging.retraction_collect()');
end $$;
