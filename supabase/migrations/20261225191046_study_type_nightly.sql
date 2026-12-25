-- Labels newly added records with a study type every night. Start queues and submits; finish collects, backs up and publishes.
alter table staging.study_type_batches add column if not exists nightly boolean not null default false;

-- p_limit: records a night. p_cap: US dollars of nightly spend a calendar month, after which nothing is sent until the next month.
create or replace function staging.study_type_nightly_start(p_limit int default 500, p_cap numeric default 3) returns int
language plpgsql set search_path to '' as $f$
declare r record; spent numeric; last_batch bigint; n int;
begin
  if exists (select 1 from staging.study_type_batches where collected_at is null) then return 0; end if;
  select coalesce(sum(coalesce(usage_in,0)*2 + coalesce(usage_cache_write,0)*2.5 + coalesce(usage_cache_read,0)*0.1 + coalesce(usage_out,0)*10)/1000000,0) into spent
    from staging.study_type_batches where nightly and created_at >= date_trunc('month', now());
  if spent >= p_cap then return 0; end if;
  -- A submission that got no reply may have been lost or may have been accepted. Send its records again once only.
  update staging.study_type_items i set status='ready', batch_local=null, note='resent once', updated_at=now()
    from staging.study_type_batches b where b.local_id=i.batch_local and b.nightly and b.status='failed' and i.status='submitted' and i.note is distinct from 'resent once';
  perform staging.study_type_queue();
  -- One record with broken characters would stop the whole batch, and a login page has nothing to label.
  for r in select record_id, content from staging.study_type_items where status='ready' loop
    begin
      perform convert_from(convert_to(jsonb_build_object('c',r.content)::text,'UTF8'),'UTF8');
      if r.content ~* 'Page title: (Login|Sign in|Just a moment|Access denied)' and split_part(r.content,E'\nRecord type',1) !~* 'random|trial|experiment|systematic|meta-?analy|review|evaluat' then
        update staging.study_type_items set status='error', note='skipped: text is only a login page', updated_at=now() where record_id=r.record_id;
      end if;
    exception when others then
      update staging.study_type_items set status='error', note='skipped: broken characters in text', updated_at=now() where record_id=r.record_id;
    end;
  end loop;
  select coalesce(max(local_id),0) into last_batch from staging.study_type_batches;
  n := staging.study_type_submit(least(p_limit,500));
  update staging.study_type_batches set nightly=true where local_id > last_batch;
  return n;
end $f$;

-- The snapshot raises an error if its copy does not match, which cancels the update with it.
create or replace function staging.study_type_nightly_finish() returns int
language plpgsql set search_path to '' as $f$
begin
  perform staging.study_type_poll();
  if exists (select 1 from staging.study_type_batches where collected_at is null) then return 0; end if;
  if not exists (select 1 from staging.study_type_items i join public.research_records r on r.id=i.record_id
    where i.status='labelled' and i.confidence in ('high','medium') and i.study_type not in ('not-a-study','unclear') and r.kind_std is distinct from 'not-research') then return 0; end if;
  perform private.snapshot_before_change(array['public.research_records'], 'Nightly study type labels',
    'id in (select record_id from staging.study_type_items where status=''labelled'')');
  return staging.study_type_apply(500);
end $f$;

revoke all on function staging.study_type_nightly_start(int,numeric), staging.study_type_nightly_finish() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('study-type-nightly-start', '20 5 * * *', 'select staging.study_type_nightly_start()');
    perform cron.schedule('study-type-nightly-finish', '*/5 * * * *', 'select staging.study_type_nightly_finish()');
  end if;
end $$;
