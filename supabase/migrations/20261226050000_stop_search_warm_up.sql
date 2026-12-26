-- snapshot: none (removes one scheduled job and one read-only function; changes no rows)

-- The warm-up made no useful difference: this database size has too little memory, so the search data
-- was pushed out again within minutes. The website keeps ready-made results for common searches instead.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'warm-research-search';
  end if;
end $$;
drop function if exists private.warm_research_search();
