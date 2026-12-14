-- Backup of public.research_stats() as live on 14 Dec 2026 03:37 UTC, before PR 62.
-- Run this to roll back. The function only counts rows; it stores no data.
create or replace function public.research_stats() returns jsonb language sql stable security invoker set search_path='' as $$ select jsonb_build_object('total',count(*),'sources',count(distinct source_slug)) from public.research_records; $$;
revoke all on function public.research_stats() from public;
grant execute on function public.research_stats() to anon,authenticated;
