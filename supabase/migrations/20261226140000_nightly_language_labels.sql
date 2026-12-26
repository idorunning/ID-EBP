-- The nightly labelling also records the language of the original research, so new records no longer arrive without one.
-- Only blanks are filled. A label with no clear language leaves the record blank.
-- snapshot: staging.label_suggestions
alter table staging.label_suggestions add column if not exists language text check (language ~ '^[a-z]{2,3}$');

-- One place for tidying a language code: null when missing, unclear or not a code. Norwegian is stored as 'nb', as elsewhere.
create or replace function staging.label_language(p text) returns text
language sql immutable set search_path to '' as $f$
  select case when c in ('und','mul','zxx','mis') then null when c = 'no' then 'nb' when c ~ '^[a-z]{2,3}$' then c end
    from (select lower(btrim(p)) c) x
$f$;
revoke all on function staging.label_language(text) from public, anon, authenticated;

create or replace function staging.label_claim(p_agent text, p_n integer default 50) returns jsonb
language plpgsql set search_path to 'staging', 'public', 'private', 'extensions', 'pg_catalog' as $f$
declare res jsonb;
begin
  delete from staging.label_claims c where c.claimed_at < now() - interval '2 hours'
    and not exists (select 1 from staging.label_suggestions s where s.record_id = c.record_id);
  with pick as (
    select r.id from public.research_records r
    where not exists (select 1 from staging.label_suggestions s where s.record_id = r.id)
      and not exists (select 1 from staging.label_claims c where c.record_id = r.id)
    order by r.id limit least(p_n, 60) for update skip locked
  ), ins as (insert into staging.label_claims (record_id, agent) select id, p_agent from pick returning record_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'source', r.source, 'publication', r.publication,
      'old_kind', r.kind, 'old_access', r.access, 'summary', left(r.summary, 400), 'url', r.url, 'existing_tags', r.tags,
      'known_language', r.language,
      'source_languages', (select o.research_languages from public.sources o where o.slug = r.source_slug limit 1))), '[]'::jsonb)
    into res from ins join public.research_records r on r.id = ins.record_id;
  return res;
end $f$;

create or replace function staging.label_save(p_agent text, p_model text, p_rows jsonb) returns jsonb
language plpgsql set search_path to 'staging', 'public', 'private', 'extensions', 'pg_catalog' as $f$
declare ok int; bad int;
begin
  with x as (
    select * from jsonb_to_recordset(p_rows) as x(id text, kind text, access text, tags text[], confidence numeric, language text)
  ), v as (
    select x.id, x.kind, x.access, staging.label_language(x.language) lang,
      coalesce((select array_agg(distinct t) from unnest(x.tags) t where exists (select 1 from staging.label_vocab where kind='tag' and value=t)), '{}') tags,
      least(greatest(coalesce(x.confidence,0),0),1) conf
    from x
    where exists (select 1 from public.research_records r where r.id = x.id)
      and exists (select 1 from staging.label_vocab where kind='kind' and value=x.kind)
      and exists (select 1 from staging.label_vocab where kind='access' and value=x.access)
  ), ins as (
    insert into staging.label_suggestions (record_id, kind_std, access_std, tags, confidence, needs_review, model, agent, language)
    select id, kind, access, tags[1:4], conf, (conf < 0.7 or cardinality(tags) = 0), p_model, p_agent, lang from v
    on conflict (record_id) do nothing returning 1)
  select count(*) into ok from ins;
  bad := jsonb_array_length(p_rows) - ok;
  return jsonb_build_object('saved', ok, 'rejected', bad);
end $f$;

-- A reviewer that sends "language" replaces the first answer, and "und" clears it. Leaving it out keeps the first answer.
create or replace function staging.label_review(p_rows jsonb) returns integer
language plpgsql set search_path to 'staging', 'public', 'private', 'extensions', 'pg_catalog' as $f$
declare n int;
begin
  update staging.label_suggestions s set kind_std = x.kind, access_std = x.access,
    tags = coalesce((select array_agg(distinct t) from unnest(x.tags) t where exists (select 1 from staging.label_vocab where kind='tag' and value=t)), s.tags),
    language = case when x.language is null then s.language else staging.label_language(x.language) end,
    needs_review = false, reviewed_by = 'sonnet', confidence = 0.9
  from jsonb_to_recordset(p_rows) as x(id text, kind text, access text, tags text[], language text)
  where s.record_id = x.id and exists (select 1 from staging.label_vocab where kind='kind' and value=x.kind)
    and exists (select 1 from staging.label_vocab where kind='access' and value=x.access);
  get diagnostics n = row_count; return n;
end $f$;

create or replace function staging.label_promote() returns jsonb
language plpgsql set search_path to 'staging', 'public', 'private', 'extensions', 'pg_catalog' as $f$
declare n int; langs int; queued int;
begin
  insert into private.promotion_log (batch, table_name, row_id, field, old_value, new_value)
  select 'labels-' || to_char(now(),'YYYYMMDD'), 'research_records', r.id, 'labels',
         coalesce(r.kind_std,'') || '/' || coalesce(r.access_std,'') || '/' || array_to_string(r.tags,'|'),
         s.kind_std || '/' || s.access_std || '/' || array_to_string(s.tags,'|')
  from staging.label_suggestions s join public.research_records r on r.id = s.record_id
  where s.verifier_status = 'passed' and not s.needs_review and not s.promoted;
  insert into private.promotion_log (batch, table_name, row_id, field, old_value, new_value)
  select 'labels-' || to_char(now(),'YYYYMMDD'), 'research_records', r.id, 'language', null, s.language
  from staging.label_suggestions s join public.research_records r on r.id = s.record_id
  where s.verifier_status = 'passed' and not s.needs_review and not s.promoted and r.language is null and s.language is not null;
  get diagnostics langs = row_count;
  -- The title translation job only looks for records with no language, so other languages are queued here.
  insert into staging.titletr_items (record_id)
  select r.id from staging.label_suggestions s join public.research_records r on r.id = s.record_id
  where s.verifier_status = 'passed' and not s.needs_review and not s.promoted
    and r.language is null and r.title_en is null and s.language <> 'en'
  on conflict do nothing;
  get diagnostics queued = row_count;
  update public.research_records r set kind_std = s.kind_std, access_std = s.access_std,
    tags = case when cardinality(r.tags) = 0 and cardinality(s.tags) > 0 then s.tags else r.tags end,
    language = coalesce(r.language, s.language)
  from staging.label_suggestions s
  where s.record_id = r.id and s.verifier_status = 'passed' and not s.needs_review and not s.promoted;
  get diagnostics n = row_count;
  update staging.label_suggestions set promoted = true where verifier_status = 'passed' and not needs_review and not promoted;
  return jsonb_build_object('promoted', n, 'languages', langs, 'titles_queued', queued);
end $f$;
