-- English titles for non-English research records.
-- `title` stays the publisher's original. `title_en` is an English title:
-- the publisher's own English title where one exists, otherwise a checked
-- machine translation (see docs/research-translation.md).
alter table public.research_records
  add column if not exists language text,
  add column if not exists title_en text,
  add column if not exists title_en_source text,
  add column if not exists title_en_meta jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='research_records_title_en_source_check') then
    alter table public.research_records add constraint research_records_title_en_source_check
      check (title_en_source is null or title_en_source in ('publisher','ai'));
  end if;
  if not exists (select 1 from pg_constraint where conname='research_records_language_check') then
    alter table public.research_records add constraint research_records_language_check
      check (language is null or language ~ '^[a-z]{2,3}$');
  end if;
end $$;

comment on column public.research_records.language is 'ISO 639-1 (or 639-3) code of the original title.';
comment on column public.research_records.title_en is 'English title; null when the original title is English.';
comment on column public.research_records.title_en_source is 'publisher = the publisher''s own English title; ai = checked machine translation.';

-- Index the English title next to the original. The embedding (English model)
-- uses the English title where there is one.
create or replace function public.research_refresh_document(r public.research_records)
 returns void
 language plpgsql
 set search_path to ''
as $function$
 declare clean text; body text; normalised text; embed text; fingerprint text; concepts text[]; titles text;
 begin
 clean:=public.research_clean_summary(r.summary);
 titles:=concat_ws(' ',nullif(r.title_en,''),r.title);
 body:=concat_ws(' ',titles,array_to_string(r.tags,' '),r.related_terms,clean);
 normalised:=public.research_normalise(body);
 select coalesce(array_agg(id order by id),'{}') into concepts from public.research_search_topics where normalised ~ pattern;
 -- Keep metadata provenance out of the semantic representation. Bound model input.
 embed:=left(concat_ws('. ',coalesce(nullif(r.title_en,''),r.title),nullif(array_to_string(r.tags,', '),''),nullif(r.related_terms,''),nullif(clean,'')),1600);
 fingerprint:=md5(embed);
 insert into public.research_search_documents(record_id,title_text,search_text,embedding_text,content_hash,topic_ids,lexical,literal)
 values(r.id,public.research_normalise(titles),normalised,embed,fingerprint,concepts,
 setweight(to_tsvector('english',titles),'A')||setweight(to_tsvector('english',array_to_string(r.tags,' ')||' '||r.related_terms),'B')||setweight(to_tsvector('english',clean),'C')||setweight(to_tsvector('english',r.authors||' '||r.source),'D'),
 to_tsvector('simple',body||' '||r.authors||' '||r.source))
 on conflict(record_id) do update set title_text=excluded.title_text,search_text=excluded.search_text,embedding_text=excluded.embedding_text,content_hash=excluded.content_hash,topic_ids=excluded.topic_ids,lexical=excluded.lexical,literal=excluded.literal,
 embedding=case when research_search_documents.content_hash=excluded.content_hash then research_search_documents.embedding end,
 embedding_model=case when research_search_documents.content_hash=excluded.content_hash then research_search_documents.embedding_model end,
 embedded_at=case when research_search_documents.content_hash=excluded.content_hash then research_search_documents.embedded_at end;
 insert into private.research_index_jobs(record_id) select r.id where exists(select 1 from public.research_search_documents where record_id=r.id and embedding is null)
 on conflict(record_id) do update set lease=null,leased_until=null,attempts=0;
 end;
$function$;

drop trigger if exists research_search_refresh on public.research_records;
create trigger research_search_refresh after insert or update of title, title_en, summary, tags, related_terms, authors, source
  on public.research_records for each row execute function public.research_document_changed();

-- Return the English title and language with search results, and let
-- question-intent title boosts see the English title.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.search_research_v2(text,text[],integer,text,jsonb,extensions.vector,boolean)'::regprocedure);
  if position('title_en' in d) > 0 then return; end if;
  n := replace(d, 'select id,source,source_slug,title,url,', 'select id,source,source_slug,title,title_en,title_en_source,language,url,');
  n := replace(n, 'to_tsvector(''english'',title) @@ intent_query', 'to_tsvector(''english'',concat_ws('' '',title_en,title)) @@ intent_query');
  if n = d or position('title_en,title_en_source,language' in n) = 0 or position('concat_ws('' '',title_en,title)' in n) = 0 then
    raise exception 'search_research_v2 did not match the expected text';
  end if;
  execute n;
end $$;
