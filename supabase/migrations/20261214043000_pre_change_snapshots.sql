-- Pre-change snapshots (14 December 2026).
-- Every session that changes data must first copy the tables (or the rows) it will touch:
--   select * from private.snapshot_before_change(array['public.research_records'], 'Fill title_en for batch 7');
-- and paste the returned "SNAPSHOT OK" line before running the write SQL.
-- The safety catch now also refuses an approved bulk change (private.allow_bulk_change) on
-- public.sources or public.research_records unless that table has a snapshot from the last 24 hours.
-- Snapshot tables are named private.snapshot_chg_*, are kept 14 days by default, and are left out of the
-- nightly off-site backup (which already holds the same rows).

create table if not exists private.change_snapshots (
  id bigint generated always as identity primary key,
  taken_at timestamptz not null default now(),
  taken_by text not null default current_user,
  reason text not null,
  source_table text not null,
  snapshot_table text not null unique,
  filter text,
  row_count bigint not null,
  checksum text not null,
  bytes bigint,
  keep_until timestamptz not null,
  dropped_at timestamptz
);
create index if not exists change_snapshots_source_idx on private.change_snapshots (source_table, taken_at desc);
alter table private.change_snapshots enable row level security;
revoke all on private.change_snapshots from public, anon, authenticated;

create or replace function private.snapshot_before_change(p_tables text[], p_reason text, p_filter text default null, p_keep_days integer default 14)
returns table(snapshot_id bigint, source_table text, snapshot_table text, row_count bigint, checksum text, size text, confirmation text)
language plpgsql security definer set search_path = '' as $$
declare
  t text; fq text; rel regclass; snap text; n bigint; readback bigint; chk text; sid bigint; i integer := 0;
  ts text := to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDD_HH24MISS') || '_' || substr(md5(random()::text), 1, 4);
begin
  if p_reason is null or length(btrim(p_reason)) < 10 then
    raise exception 'ID-EBP snapshot: a reason of at least 10 characters is required' using errcode = 'P0001';
  end if;
  if p_tables is null or cardinality(p_tables) = 0 then
    raise exception 'ID-EBP snapshot: name at least one table' using errcode = 'P0001';
  end if;
  if p_keep_days is null or p_keep_days < 1 or p_keep_days > 90 then
    raise exception 'ID-EBP snapshot: keep_days must be 1-90' using errcode = 'P0001';
  end if;
  foreach t in array p_tables loop
    i := i + 1;
    rel := to_regclass(t);
    if rel is null then raise exception 'ID-EBP snapshot: table % not found (write it as schema.table)', t using errcode = 'P0001'; end if;
    select n2.nspname || '.' || c.relname into fq
      from pg_class c join pg_namespace n2 on n2.oid = c.relnamespace where c.oid = rel and c.relkind in ('r', 'p');
    if fq is null then raise exception 'ID-EBP snapshot: % is not a table', t using errcode = 'P0001'; end if;
    snap := left(format('snapshot_chg_%s_%s_%s', ts, i, replace(fq, '.', '_')), 63);
    execute format('create table private.%I as select * from %s%s', snap, rel::text,
      coalesce(' where ' || nullif(btrim(p_filter), ''), ''));
    get diagnostics n = row_count;
    execute format('alter table private.%I enable row level security', snap);
    execute format('revoke all on private.%I from public, anon, authenticated', snap);
    execute format('select count(*), md5(coalesce(string_agg(h, '''' order by h), '''')) from (select md5(s::text) h from private.%I s) x', snap)
      into readback, chk;
    if readback <> n then
      raise exception 'ID-EBP snapshot: check failed for % (wrote % rows, read back %)', fq, n, readback using errcode = 'P0001';
    end if;
    insert into private.change_snapshots (reason, source_table, snapshot_table, filter, row_count, checksum, bytes, keep_until)
      values (btrim(p_reason), fq, 'private.' || snap, nullif(btrim(p_filter), ''), n, chk,
              pg_total_relation_size(format('private.%I', snap)::regclass), now() + make_interval(days => p_keep_days))
      returning id into sid;
    snapshot_id := sid; source_table := fq; snapshot_table := 'private.' || snap; row_count := n; checksum := chk;
    size := pg_size_pretty(pg_total_relation_size(format('private.%I', snap)::regclass));
    confirmation := format('SNAPSHOT OK #%s: %s rows of %s copied to private.%s (checksum %s, kept until %s)',
      sid, n, fq, snap, left(chk, 12), to_char(now() + make_interval(days => p_keep_days), 'YYYY-MM-DD'));
    return next;
  end loop;
end $$;

-- Re-reads a snapshot and confirms it still matches what was recorded.
create or replace function private.verify_snapshot(p_id bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare s private.change_snapshots; n bigint; chk text;
begin
  select * into s from private.change_snapshots where id = p_id;
  if not found then raise exception 'ID-EBP snapshot % not found', p_id; end if;
  if s.dropped_at is not null then return format('snapshot #%s was dropped on %s', p_id, s.dropped_at); end if;
  execute format('select count(*), md5(coalesce(string_agg(h, '''' order by h), '''')) from (select md5(x::text) h from %s x) y', s.snapshot_table)
    into n, chk;
  return case when n = s.row_count and chk = s.checksum
    then format('VERIFIED #%s: %s rows, checksum matches', p_id, n)
    else format('MISMATCH #%s: recorded %s rows / %s, now %s rows / %s', p_id, s.row_count, left(s.checksum, 12), n, left(chk, 12)) end;
end $$;

-- Drops snapshot tables past their keep_until date (only ones made by snapshot_before_change).
create or replace function private.drop_expired_snapshots()
returns integer language plpgsql security definer set search_path = '' as $$
declare s record; k integer := 0;
begin
  for s in select id, snapshot_table from private.change_snapshots where dropped_at is null and keep_until < now() loop
    execute format('drop table if exists %s', s.snapshot_table);
    update private.change_snapshots set dropped_at = now() where id = s.id;
    k := k + 1;
  end loop;
  return k;
end $$;

revoke all on function private.snapshot_before_change(text[], text, text, integer) from public, anon, authenticated;
revoke all on function private.verify_snapshot(bigint) from public, anon, authenticated;
revoke all on function private.drop_expired_snapshots() from public, anon, authenticated;
grant execute on function private.snapshot_before_change(text[], text, text, integer) to service_role;
grant execute on function private.verify_snapshot(bigint) to service_role;

-- Safety catch: an approved bulk change also needs a recent snapshot of the table.
create or replace function private.safety_catch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n integer; total integer; max_rows integer;
  counter text := 'idebp.tx_' || tg_table_name || '_' || lower(tg_op);
  reason text := nullif(btrim(current_setting('idebp.bulk_change_reason', true)), '');
  approved boolean;
begin
  approved := coalesce(reason is not null and length(reason) >= 10
    and current_setting('idebp.bulk_change_txid', true) = txid_current()::text, false);
  if tg_op = 'INSERT' then
    select count(*) into n from new_rows;
    if n > 500 then
      insert into private.bulk_change_audit(table_name, operation, row_count, reason)
        values (tg_table_name, tg_op, n, case when approved then reason end);
    end if;
    return null;
  end if;
  select count(*) into n from old_rows;
  if n = 0 then return null; end if;
  total := coalesce(nullif(current_setting(counter, true), ''), '0')::integer + n;
  perform set_config(counter, total::text, true);
  max_rows := case
    when tg_table_name = 'sources' and tg_op = 'DELETE' then 1
    when tg_table_name = 'sources' then 25
    when tg_table_name = 'research_records' and tg_op = 'DELETE' then 25
    else 500 end;
  if total > max_rows then
    if approved is not true then
      raise exception 'ID-EBP safety catch: % of % rows in %.% this transaction blocked (limit %). If intended, first run: select * from private.snapshot_before_change(array[''%.%''], ''<reason>''); then select private.allow_bulk_change(''<reason>'');',
        tg_op, total, tg_table_schema, tg_table_name, max_rows, tg_table_schema, tg_table_name using errcode = 'P0001';
    end if;
    if not exists (select 1 from private.change_snapshots s
                   where s.source_table = tg_table_schema || '.' || tg_table_name
                     and s.taken_at > now() - interval '24 hours' and s.dropped_at is null) then
      raise exception 'ID-EBP safety catch: bulk % on %.% needs a pre-change snapshot from the last 24 hours. First run: select * from private.snapshot_before_change(array[''%.%''], ''<reason>'');',
        tg_op, tg_table_schema, tg_table_name, tg_table_schema, tg_table_name using errcode = 'P0001';
    end if;
    insert into private.bulk_change_audit(table_name, operation, row_count, reason) values (tg_table_name, tg_op, n, reason);
  end if;
  if tg_table_name = 'sources' then
    insert into private.source_history(source_id, operation, old_row, reason)
      select o.id, tg_op, to_jsonb(o), case when approved then reason end from old_rows o;
  else
    insert into private.research_record_history(record_id, operation, old_row, reason)
      select o.id, tg_op, to_jsonb(o) - 'search_vector', case when approved then reason end from old_rows o;
  end if;
  return null;
end $$;
revoke all on function private.safety_catch() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('drop-expired-snapshots-daily', '50 4 * * *', 'select private.drop_expired_snapshots()');
  end if;
end $$;
