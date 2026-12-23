-- Titles in the site's other interface languages (French, Spanish), so a
-- visitor who chose one sees research headings in it. Keys are ISO 639-1
-- codes; values are meaning-led translations of the original title.
alter table public.research_records add column if not exists title_translations jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='research_records_title_translations_check') then
    alter table public.research_records add constraint research_records_title_translations_check
      check (title_translations is null or jsonb_typeof(title_translations)='object');
  end if;
end $$;
comment on column public.research_records.title_translations is 'Titles in other interface languages, e.g. {"fr": "...", "es": "..."}.';

-- Let words typed in those languages find the record (plain-word index only).
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.research_refresh_document(public.research_records)'::regprocedure);
  if position('title_translations' in d) > 0 then return; end if;
  n := replace(d, 'to_tsvector(''simple'',body||'' ''||r.authors||'' ''||r.source))',
    'to_tsvector(''simple'',body||'' ''||r.authors||'' ''||r.source||'' ''||coalesce((select string_agg(value,'' '') from jsonb_each_text(case when jsonb_typeof(r.title_translations)=''object'' then r.title_translations else ''{}''::jsonb end)),'''')))');
  if n = d then raise exception 'research_refresh_document did not match the expected text'; end if;
  execute n;
end $$;

drop trigger if exists research_search_refresh on public.research_records;
create trigger research_search_refresh after insert or update of title, title_en, title_translations, summary, tags, related_terms, authors, source
  on public.research_records for each row execute function public.research_document_changed();

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.search_research_v2(text,text[],integer,text,jsonb,extensions.vector,boolean)'::regprocedure);
  if position('title_translations' in d) > 0 then return; end if;
  n := replace(d, 'title,title_en,title_en_source,language,url,', 'title,title_en,title_en_source,title_translations,language,url,');
  if n = d then raise exception 'search_research_v2 did not match the expected text'; end if;
  execute n;
end $$;
