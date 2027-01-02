-- Saving a meaning vector updates every index on the search table. With two sets of vectors, a full
-- batch now takes longer than the database allows, so the whole batch is lost and tried again.
-- Both indexers are given at most 16 records at a time.
-- snapshot: none (only replaces two functions)
create or replace function public.research_index_take(batch_size integer default 64) returns jsonb
 language sql security invoker set search_path='' as $$
 with chosen as (
  select j.record_id from private.research_index_jobs j join public.research_search_documents d using(record_id)
  where d.embedding is null and (j.leased_until is null or j.leased_until<now())
  order by j.attempts,j.record_id limit greatest(1,least(batch_size,16)) for update of j skip locked
 ), leased as (
  update private.research_index_jobs j set lease=gen_random_uuid(),leased_until=now()+interval '10 minutes',attempts=attempts+1
  from chosen where j.record_id=chosen.record_id returning j.record_id,j.lease
 ) select jsonb_build_object('jobs',coalesce(jsonb_agg(jsonb_build_object('id',d.record_id,'text',d.embedding_text,'hash',d.content_hash,'lease',l.lease)),'[]'))
 from leased l join public.research_search_documents d using(record_id);
$$;

create or replace function public.research_multilingual_take(batch_size integer default 32) returns jsonb
 language plpgsql volatile security invoker set search_path='' as $$
 begin
 return (select jsonb_build_object('jobs',coalesce(jsonb_agg(jsonb_build_object('id',x.record_id,'text',x.embedding_text,'hash',x.content_hash)),'[]'))
  from (select record_id,embedding_text,content_hash from public.research_search_documents
   where embedding_m3 is null order by record_id limit greatest(1,least(batch_size,16))) x);
 end;
$$;
