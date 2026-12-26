-- Records the language of the original research where it was blank (26 Dec 2026).
-- The reviewed values are in staging.langfill_items, one row per record. 'und' means the evidence did not settle it, so the record stays blank.
-- snapshot: public.research_records, staging.titletr_items, private.promotion_log
do $$
declare found_hash text; filled int; queued int;
begin
  -- The working table exists only on the live project.
  if to_regclass('staging.langfill_items') is null then
    raise notice 'No reviewed languages here, nothing to fill';
    return;
  end if;

  -- Stop if the reviewed values are not the ones that were approved.
  select md5(string_agg(record_id||':'||language, ',' order by record_id collate "C")) into found_hash
    from staging.langfill_items where model='claude-haiku-5-5' and language<>'und';
  if found_hash is distinct from '4e975bd092e7f53a3312420e20dc9e2b' then
    raise exception 'The reviewed languages have changed since they were approved';
  end if;

  perform private.allow_bulk_change('Fill blank research languages, reviewed 26 Dec 2026');

  -- Only blanks are filled. A language recorded since the review is kept.
  with done as (
    update public.research_records r set language=i.language
      from staging.langfill_items i
     where i.record_id=r.id and i.model='claude-haiku-5-5' and i.language<>'und' and r.language is null
    returning r.id, r.language
  )
  insert into private.promotion_log(batch,table_name,row_id,field,old_value,new_value)
    select 'language-fill-20261226','research_records',id,'language',null,language from done;
  get diagnostics filled = row_count;
  if filled = 0 then raise exception 'No languages were filled'; end if;

  -- The title translation job only finds records with no language, so these are queued here.
  insert into staging.titletr_items(record_id)
    select r.id from public.research_records r
      join private.promotion_log l on l.row_id=r.id and l.batch='language-fill-20261226'
     where r.language<>'en' and r.title_en is null
  on conflict do nothing;
  get diagnostics queued = row_count;
  raise notice 'Filled % languages, queued % titles for translation', filled, queued;
end $$;
