-- Multilingual meaning search, first step (30 Dec 2026): a second set of meaning vectors from
-- @cf/baai/bge-m3 is filled in beside the current one. Search does not read it yet.
-- snapshot: public.research_search_documents

-- Half-precision vectors take half the space. They need pgvector 0.7 or later.
do $$ begin
 if (select string_to_array(extversion,'.')::integer[] from pg_extension where extname='vector')>=array[0,7] then
  alter table public.research_search_documents add column embedding_m3 extensions.halfvec(1024);
  create index research_embeddings_m3_idx on public.research_search_documents using hnsw(embedding_m3 extensions.halfvec_cosine_ops);

  -- A record whose wording changes is indexed again.
  create function public.research_multilingual_stale() returns trigger language plpgsql security invoker set search_path='' as $f$
  begin new.embedding_m3:=null; return new; end $f$;
  revoke all on function public.research_multilingual_stale() from public,anon,authenticated;
  grant execute on function public.research_multilingual_stale() to service_role;
  create trigger research_multilingual_stale before update of content_hash on public.research_search_documents
   for each row when (old.content_hash is distinct from new.content_hash) execute function public.research_multilingual_stale();
 end if;
end $$;

create function public.research_multilingual_take(batch_size integer default 32) returns jsonb
 language plpgsql volatile security invoker set search_path='' as $$
 begin
 return (select jsonb_build_object('jobs',coalesce(jsonb_agg(jsonb_build_object('id',x.record_id,'text',x.embedding_text,'hash',x.content_hash)),'[]'))
  from (select record_id,embedding_text,content_hash from public.research_search_documents
   where embedding_m3 is null order by record_id limit greatest(1,least(batch_size,32))) x);
 end;
$$;
create function public.research_multilingual_complete(items jsonb) returns jsonb
 language plpgsql volatile security invoker set search_path='' as $$
 declare entry jsonb; n integer:=0; changed integer;
 begin
 if jsonb_typeof(items)<>'array' or jsonb_array_length(items)>32 then raise exception 'Invalid embedding batch';end if;
 for entry in select value from jsonb_array_elements(items) loop
  if jsonb_typeof(entry->'embedding')<>'array' or jsonb_array_length(entry->'embedding')<>1024 then raise exception 'Invalid embedding dimension';end if;
  update public.research_search_documents set embedding_m3=(entry->>'embedding')::extensions.halfvec(1024)
   where record_id=entry->>'id' and content_hash=entry->>'hash';
  get diagnostics changed=row_count;n:=n+changed;
 end loop;
 return jsonb_build_object('completed',n);end;
$$;
revoke all on function public.research_multilingual_take(integer),public.research_multilingual_complete(jsonb) from public,anon,authenticated;
grant execute on function public.research_multilingual_take(integer),public.research_multilingual_complete(jsonb) to service_role;
