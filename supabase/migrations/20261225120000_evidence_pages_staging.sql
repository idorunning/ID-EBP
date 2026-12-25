-- Private staging objects used to write the "What the evidence says" pages
-- (docs/evidence-pages.md). The pages themselves are static files; nothing here is public.
-- Already applied to production on 25 December 2026; safe to run again.
create schema if not exists staging;
create table if not exists staging.evidence_topics(slug text primary key, name text not null, re text not null, req text not null default '');
create table if not exists staging.evidence_prompts(stage text primary key, system text not null, schema jsonb not null, effort text not null default 'high', model text);
create table if not exists staging.evidence_batches(local_id serial primary key, stage text not null, slugs text[] not null, submit_request bigint, batch_id text, status text, status_request bigint, results_request bigint, note text, created_at timestamptz default now(), collected_at timestamptz);
create table if not exists staging.evidence_items(slug text not null, stage text not null, content text not null, record_ids text[], batch_local int, status text not null default 'ready', output text, stop_reason text, usage jsonb, updated_at timestamptz default now(), primary key(slug,stage));
alter table staging.evidence_topics enable row level security;
alter table staging.evidence_prompts enable row level security;
alter table staging.evidence_batches enable row level security;
alter table staging.evidence_items enable row level security;
revoke all on staging.evidence_topics, staging.evidence_prompts, staging.evidence_batches, staging.evidence_items from public, anon, authenticated;

CREATE OR REPLACE FUNCTION staging.evidence_lines(p jsonb)
 RETURNS TABLE(n integer, path text, txt text, ids jsonb)
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
 with l as (
  select 1 a,0::bigint b,0::bigint c,'standfirst' path,'[definition] '||(p->>'standfirst') txt,'[]'::jsonb ids
  union all select 2,i,0,'in_short.'||i-1,'[in short] '||(e->>'text'),e->'ids' from jsonb_array_elements(p->'in_short') with ordinality x(e,i)
  union all select 3,0,0,'evidence_base','[description of the records] '||(p->>'evidence_base'),'[]'
  union all select 4,i,0,'findings.'||i-1||'.heading','[heading for the lines below it] '||(e->>'heading'),(select coalesce(jsonb_agg(distinct d),'[]') from jsonb_array_elements(e->'sentences') s, jsonb_array_elements(s->'ids') d) from jsonb_array_elements(p->'findings') with ordinality x(e,i)
  union all select 4,i,j,'findings.'||i-1||'.sentences.'||j-1,s->>'text',s->'ids' from jsonb_array_elements(p->'findings') with ordinality x(e,i), jsonb_array_elements(e->'sentences') with ordinality y(s,j)
  union all select 5,i,0,'limits.'||i-1,'[limit] '||(e->>'text'),e->'ids' from jsonb_array_elements(p->'limits') with ordinality x(e,i)
  union all select 6,i,0,'questions.'||i-1,'[reason given for the question "'||(e->>'question')||'"; correct only the reason] '||(e->>'why'),e->'ids' from jsonb_array_elements(p->'questions') with ordinality x(e,i)
  union all select 7,i,0,'key_studies.'||i-1,'[key study; listed as '||(e->>'design')||', '||(e->>'setting')||'; say in reason if the design or setting is wrong] '||(e->>'finding'),jsonb_build_array(e->'id') from jsonb_array_elements(p->'key_studies') with ordinality x(e,i))
 select (row_number() over (order by a,b,c))::int, path, txt, ids from l $function$;

CREATE OR REPLACE FUNCTION staging.evidence_poll()
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare b record; resp record; j jsonb; key text; line text; res text:='';
begin
 select decrypted_secret into key from vault.decrypted_secrets where name='anthropic_api_key';
 for b in select * from staging.evidence_batches where collected_at is null order by local_id loop
  if b.batch_id is null then
   select status_code, content into resp from net._http_response where id=b.submit_request;
   if not found then res:=res||b.local_id||':waiting '; continue; end if;
   if resp.status_code=200 then update staging.evidence_batches set batch_id=resp.content::jsonb->>'id', status='in_progress' where local_id=b.local_id; res:=res||b.local_id||':accepted ';
   else update staging.evidence_batches set status='failed', note=left(coalesce(resp.status_code::text,'?')||' '||coalesce(resp.content,''),600), collected_at=now() where local_id=b.local_id;
    update staging.evidence_items set status='ready', batch_local=null where batch_local=b.local_id; res:=res||b.local_id||':failed '||left(coalesce(resp.content,''),300); end if;
   continue;
  end if;
  if b.results_request is not null then
   select status_code, content into resp from net._http_response where id=b.results_request;
   if not found then res:=res||b.local_id||':fetching '; continue; end if;
   if resp.status_code is distinct from 200 then update staging.evidence_batches set results_request=null where local_id=b.local_id; continue; end if;
   for line in select l from regexp_split_to_table(resp.content, E'\n') l where btrim(l)<>'' loop
    j:=line::jsonb;
    update staging.evidence_items set output=(select string_agg(c->>'text','') from jsonb_array_elements(coalesce(j#>'{result,message,content}','[]')) c where c->>'type'='text'),
     stop_reason=coalesce(j#>>'{result,message,stop_reason}', j#>>'{result,type}'), usage=j#>'{result,message,usage}',
     status=case when j#>>'{result,message,stop_reason}'='end_turn' then 'answered' else 'error' end, updated_at=now()
     where slug=j->>'custom_id' and batch_local=b.local_id;
   end loop;
   update staging.evidence_batches set collected_at=now(), status='collected' where local_id=b.local_id; res:=res||b.local_id||':collected '; continue;
  end if;
  if b.status_request is not null then
   select status_code, content into resp from net._http_response where id=b.status_request;
   if not found then res:=res||b.local_id||':checking '; continue; end if;
   j:=resp.content::jsonb; update staging.evidence_batches set status_request=null, status=j->>'processing_status' where local_id=b.local_id;
   if j->>'processing_status'='ended' then update staging.evidence_batches set results_request=net.http_get(url:=j->>'results_url', headers:=jsonb_build_object('anthropic-version','2023-06-01','x-api-key',key), timeout_milliseconds:=120000) where local_id=b.local_id; end if;
   res:=res||b.local_id||':'||coalesce(j->>'processing_status',resp.status_code::text)||' '; continue;
  end if;
  update staging.evidence_batches set status_request=net.http_get(url:='https://api.anthropic.com/v1/messages/batches/'||b.batch_id, headers:=jsonb_build_object('anthropic-version','2023-06-01','x-api-key',key), timeout_milliseconds:=30000) where local_id=b.local_id;
  res:=res||b.local_id||':asked ';
 end loop;
 return res;
end $function$;

CREATE OR REPLACE FUNCTION staging.evidence_prepare_verify(p_slug text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare d record; body text; recs text; used text[];
begin
 select * into strict d from staging.evidence_items where slug=p_slug and stage='draft' and status='answered';
 select string_agg(n||'. '||txt||' {records: '||coalesce(nullif((select string_agg(x,', ') from jsonb_array_elements_text(ids) x),''),'none')||'}', E'\n' order by n), array(select distinct x from staging.evidence_lines(d.output::jsonb) l, jsonb_array_elements_text(l.ids) x) into body, used from staging.evidence_lines(d.output::jsonb);
 -- The checker sees exactly the record text the writer saw.
 select string_agg(m[1], E'\n\n') into recs from regexp_matches(d.content, '(<record id="[^"]+?">.*?</record>)', 'g') m where substring(m[1] from 'id="([^"]+)"')=any(used);
 insert into staging.evidence_items(slug,stage,content,record_ids) values (p_slug,'verify', E'PAGE LINES\n\n'||body||E'\n\nRECORDS CITED\n\n'||recs, used)
 on conflict(slug,stage) do nothing;
 return cardinality(used);
end $function$;

CREATE OR REPLACE FUNCTION staging.evidence_submit(p_stage text, p_slugs text[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare pr staging.evidence_prompts; reqs jsonb; ids text[]; lid int; req bigint; n int;
begin
 -- Spend guard: never more than 60 requests in total across this job.
 select count(*) into n from staging.evidence_items where batch_local is not null;
 if n + cardinality(p_slugs) > 60 then raise exception 'evidence pages: request limit reached'; end if;
 select * into strict pr from staging.evidence_prompts where stage=p_stage;
 select array_agg(slug), jsonb_agg(jsonb_build_object('custom_id', slug, 'params', jsonb_build_object('model',pr.model,'max_tokens',32000,
   'thinking', jsonb_build_object('type','adaptive'),
   'output_config', jsonb_build_object('effort',pr.effort,'format',jsonb_build_object('type','json_schema','schema',pr.schema)),
   'system', pr.system, 'messages', jsonb_build_array(jsonb_build_object('role','user','content',content)))))
  into ids, reqs from staging.evidence_items where stage=p_stage and slug=any(p_slugs) and status='ready';
 if ids is null then return 0; end if;
 insert into staging.evidence_batches(stage,slugs) values (p_stage,ids) returning local_id into lid;
 req := net.http_post(url:='https://api.anthropic.com/v1/messages/batches', body:=jsonb_build_object('requests',reqs),
  headers:=jsonb_build_object('content-type','application/json','anthropic-version','2023-06-01','x-api-key',(select decrypted_secret from vault.decrypted_secrets where name='anthropic_api_key')), timeout_milliseconds:=120000);
 update staging.evidence_batches set submit_request=req where local_id=lid;
 update staging.evidence_items set batch_local=lid, status='submitted', updated_at=now() where stage=p_stage and slug=any(ids);
 return cardinality(ids);
end $function$;

revoke all on function staging.evidence_submit(text,text[]), staging.evidence_poll(), staging.evidence_lines(jsonb), staging.evidence_prepare_verify(text) from public, anon, authenticated;
