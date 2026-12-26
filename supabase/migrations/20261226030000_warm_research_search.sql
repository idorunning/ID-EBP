-- snapshot: none (adds one extension, one read-only function and one scheduled job; changes no rows)

-- After a quiet spell the search data has been pushed out of memory and the first
-- searches read it back from disk, which can take longer than the site waits.
-- This job re-reads the data every few minutes so that it stays in memory.
-- See docs/research-search-speed.md.

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_prewarm') then
    create schema if not exists extensions;
    create extension if not exists pg_prewarm with schema extensions;
  end if;
end $$;

-- Reads the search table, its stored vectors and the search indexes. Returns the megabytes read.
-- 'read' goes through the operating system's cache. It does not push other data out of
-- Postgres's own, smaller, memory. The most important parts are read last, so they are
-- the last to be dropped if memory runs short.
create or replace function private.warm_research_search() returns integer
language plpgsql set search_path to '' set lock_timeout to '2s' as $f$
declare
  target regclass;
  blocks bigint := 0;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtext('warm_research_search')) then return 0; end if;
  for target in
    select x.rel from (
      select c.reltoastrelid::regclass as rel, 1 as step
        from pg_catalog.pg_class c where c.oid = 'public.research_search_documents'::regclass and c.reltoastrelid <> 0
      union all
      select i.indexrelid::regclass, 2
        from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid = i.indexrelid
        where i.indisvalid and c.relname in ('research_records_pkey', 'research_records_title_id_idx',
          'research_records_lower_tags_idx', 'research_source_idx', 'research_records_study_type_idx')
      union all
      select i.indexrelid::regclass, case when c.relname = 'research_embeddings_idx' then 4 else 3 end
        from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid = i.indexrelid
        where i.indisvalid and i.indrelid = 'public.research_search_documents'::regclass
      union all
      select 'public.research_search_documents'::regclass, 5
    ) x order by x.step, x.rel::oid
  loop
    blocks := blocks + extensions.pg_prewarm(target, 'read');
  end loop;
  return (blocks / 128)::integer;
end $f$;

revoke all on function private.warm_research_search() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_prewarm') then
    perform cron.schedule('warm-research-search', '3-59/5 * * * *', 'select private.warm_research_search()');
  end if;
end $$;
