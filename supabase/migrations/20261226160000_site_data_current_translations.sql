-- snapshot: none (changes two read functions; no table rows are changed)

-- A summary translation is shown only while it matches the current summary. Count it the same way on /site-data.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('private.refresh_site_data()'::regprocedure);
  n := replace(d,'on t.record_id=r.id','on t.record_id=r.id and t.source_md5=md5(r.summary)');
  if n = d then raise exception 'refresh_site_data did not match the expected text'; end if;
  execute n;
  d := pg_get_functiondef('public.site_data_records(jsonb,integer)'::regprocedure);
  n := replace(d,'where t.record_id=r.id','where t.record_id=r.id and t.source_md5=md5(r.summary)');
  if n = d then raise exception 'site_data_records did not match the expected text'; end if;
  execute n;
end $$;
