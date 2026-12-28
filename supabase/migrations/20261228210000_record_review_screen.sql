-- The administrator's screen for the record curator: read the queue, decide, and put a merged record back.
-- Only the account service can call these, and it checks for an administrator first.
-- snapshot: none (adds three functions; no existing row is changed by this file)

create function public.curator_queue(p_kind text default 'duplicate') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind not in ('duplicate','listing_link','retraction') then raise exception 'Invalid queue' using errcode='22023'; end if;
  return jsonb_build_object(
    'counts', (select coalesce(jsonb_object_agg(kind,n),'{}') from (
        select f.kind, count(*) n from private.record_findings f
         where f.status='open' and f.certainty='review'
           and exists (select 1 from public.research_records a where a.id=f.record_id)
           and (f.other_id='' or exists (select 1 from public.research_records b where b.id=f.other_id))
         group by f.kind) c),
    'items', (select coalesce(jsonb_agg(item order by fid),'[]') from (
        select f.id fid, jsonb_build_object('id',f.id,'kind',f.kind,'why',f.detail->>'why',
          'first', (select jsonb_build_object('id',r.id,'title',r.title,'authors',r.authors,'year',r.year,'source',r.source,'url',r.url,'doi',r.doi) from public.research_records r where r.id=f.record_id),
          'second', (select jsonb_build_object('id',r.id,'title',r.title,'authors',r.authors,'year',r.year,'source',r.source,'url',r.url,'doi',r.doi) from public.research_records r where r.id=f.other_id)) item
          from private.record_findings f
         where f.kind=p_kind and f.status='open' and f.certainty='review'
           and exists (select 1 from public.research_records a where a.id=f.record_id)
           and (f.other_id='' or exists (select 1 from public.research_records b where b.id=f.other_id))
         order by f.id limit 10) q),
    'removed', (select coalesce(jsonb_agg(jsonb_build_object('id',m.record_id,'keptId',m.kept_id,'title',m.record->>'title','reason',m.reason) order by m.removed_at desc),'[]')
        from (select * from private.removed_records order by removed_at desc limit 10) m));
end $$;

-- Duplicates: 'keep-first', 'keep-second' or 'different'. List-page links: 'new-link' with the address, or 'leave'.
-- Retractions: 'retracted' or 'leave'.
create function public.curator_decide(p_id bigint, p_decision text, p_url text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f private.record_findings; outcome text := 'done';
begin
  select * into f from private.record_findings where id=p_id for update;
  if not found then raise exception 'Not found' using errcode='P0002'; end if;
  if f.status<>'open' then raise exception 'Already decided' using errcode='23505'; end if;
  if f.kind='duplicate' and p_decision in ('keep-first','keep-second') then
    if p_decision='keep-first' then perform private.record_merge(f.other_id, f.record_id, 'Judged a duplicate');
    else perform private.record_merge(f.record_id, f.other_id, 'Judged a duplicate'); end if;
  elsif f.kind='duplicate' and p_decision='different' then outcome := 'dismissed';
  elsif f.kind='listing_link' and p_decision='new-link' then
    if p_url is null or length(p_url)>2048 or p_url !~* '^https://[^\s/]+\.[^\s]+$' then raise exception 'Invalid link' using errcode='22023'; end if;
    update public.research_records set url=p_url where id=f.record_id;
  elsif f.kind='retraction' and p_decision='retracted' then
    insert into public.research_notices(record_id,notice,evidence) select id,'retracted','Checked by an administrator' from public.research_records where id=f.record_id
      on conflict do nothing;
  elsif f.kind in ('listing_link','retraction') and p_decision='leave' then outcome := 'dismissed';
  else raise exception 'Invalid decision' using errcode='22023';
  end if;
  update private.record_findings set status=outcome, decided_at=now() where id=p_id;
  return jsonb_build_object('id',p_id,'status',outcome);
end $$;

create function public.curator_restore(p_record text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.removed_records where record_id=p_record) then raise exception 'Not found' using errcode='P0002'; end if;
  perform private.record_restore(p_record);
  return jsonb_build_object('restored',p_record);
end $$;

revoke all on function public.curator_queue(text), public.curator_decide(bigint,text,text), public.curator_restore(text) from public, anon, authenticated;
grant execute on function public.curator_queue(text), public.curator_decide(bigint,text,text), public.curator_restore(text) to service_role;
