-- The first nightly merge stopped because verification exceptions hang off the verification rows (29 Dec 2026).
-- A merge now keeps and moves those too, and one pair that fails no longer stops the rest.
-- snapshot: none (replaces three functions; no row is changed by this file)

create or replace function private.record_merge(p_drop text, p_keep text, p_reason text) returns void language plpgsql set search_path = '' as $$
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
    'verification_exceptions', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from private.verification_exceptions x where x.record_id=p_drop),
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
  delete from private.verification_exceptions where record_id=p_drop;
  delete from private.verification_items where record_id=p_drop;

  insert into private.removed_records(record_id,kept_id,reason,record,related,kept_before,kept_after)
    values (p_drop, p_keep, p_reason, to_jsonb(gone)-'search_vector', extra, to_jsonb(keep)-'search_vector', to_jsonb(after)-'search_vector');
  delete from public.research_records where id=p_drop;
end $$;

create or replace function private.record_restore(p_id text) returns void language plpgsql set search_path = '' as $$
declare m private.removed_records; t text; now_keep jsonb; field text;
begin
  select * into m from private.removed_records where record_id=p_id for update;
  if not found then raise exception 'ID-EBP curator: % was not removed', p_id; end if;
  perform private.curator_put_back('public.research_records', jsonb_build_array(m.record));
  -- Exceptions hang off the verification rows, so the order below matters.
  foreach t in array array['private.verification_items','private.verification_exceptions','private.research_enrichment_evidence','public.research_summary_translations','staging.study_type_items','staging.haiku_summaries'] loop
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

create or replace function private.curator_nightly() returns int language plpgsql set search_path = '' as $$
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
      -- A pair that cannot be merged is noted and left, so it does not stop the others.
      begin
        perform private.record_merge(f.record_id, f.other_id, 'Same DOI and title');
        update private.record_findings set status='done', decided_at=now() where id=f.id;
        done := done+1;
      exception when others then
        update private.record_findings set certainty='review', detail=detail||jsonb_build_object('why','Could not be merged automatically','error',sqlstate) where id=f.id;
      end;
    end if;
  end loop;
  return done;
end $$;
