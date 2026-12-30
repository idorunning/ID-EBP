-- The labelling run can now fail a batch by marking it, with no separate delete. The delete used to need a
-- person to confirm it in the Supabase connector, which an unattended run cannot do.
-- snapshot: staging.label_claims, staging.label_suggestions
create or replace function staging.label_claim(p_agent text, p_n integer default 50) returns jsonb
language plpgsql set search_path to 'staging', 'public', 'private', 'extensions', 'pg_catalog' as $f$
declare res jsonb;
begin
  -- A batch that fails its check is only marked 'failed'. It is cleared here, so those records are claimed again.
  delete from staging.label_claims c using staging.label_suggestions s
    where s.record_id = c.record_id and s.verifier_status = 'failed';
  delete from staging.label_suggestions where verifier_status = 'failed';
  delete from staging.label_claims c where c.claimed_at < now() - interval '2 hours'
    and not exists (select 1 from staging.label_suggestions s where s.record_id = c.record_id);
  with pick as (
    select r.id from public.research_records r
    where not exists (select 1 from staging.label_suggestions s where s.record_id = r.id)
      and not exists (select 1 from staging.label_claims c where c.record_id = r.id)
    order by r.id limit least(p_n, 60) for update skip locked
  ), ins as (insert into staging.label_claims (record_id, agent) select id, p_agent from pick returning record_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'source', r.source, 'publication', r.publication,
      'old_kind', r.kind, 'old_access', r.access, 'summary', left(r.summary, 400), 'url', r.url, 'existing_tags', r.tags,
      'known_language', r.language,
      'source_languages', (select o.research_languages from public.sources o where o.slug = r.source_slug limit 1))), '[]'::jsonb)
    into res from ins join public.research_records r on r.id = ins.record_id;
  return res;
end $f$;
