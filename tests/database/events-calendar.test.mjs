import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';

const migration=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const one=async(db,sql,params=[])=>(await db.query(sql,params)).rows[0];

async function fixture(){
 const db=new PGlite();await db.waitReady;
 await db.exec(`create role anon nologin;create role authenticated nologin;create schema staging;create schema private;create schema net;
  grant usage on schema public to anon,authenticated;
  create table public.sources(id serial primary key,slug text unique,name text,country_code text,status text default 'published');
  create table public.research_search_topics(id text primary key,label text,pattern text,version int default 1);
  create table staging.swarm_runs(id bigserial primary key);
  create function staging.mcrawl_canon(u text) returns text language sql immutable as $$ select lower(u) $$;
  create table staging.candidate_records(id bigserial primary key);
  create table staging.candidate_news(id bigserial primary key,run_id bigint,title text,title_en text,title_en_machine boolean,url text,canonical_url text unique,outlet text,outlet_domain text,kind text,published_on date,language text,source_country text,found_via text,query_term text,triage_status text,reject_reason text,cited_research_title text,cited_doi text,cited_url text,cited_record_id text,cited_candidate_record_id bigint,summary text,access text,verifier_status text,review_status text,injection_flag boolean,created_at timestamptz default now(),updated_at timestamptz default now(),signals jsonb,prefilter_score int);
  -- Stand-in for pg_net: each request gets an id; responses are added by the test.
  create table net._http_response(id bigint,status_code int,content_type text,headers jsonb,content text,timed_out boolean,error_msg text,created timestamptz default now());
  create sequence net.req;
  create table net.requests(id bigint,url text);
  create function net.http_get(url text,params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net.requests values(nextval('net.req'),url) returning id $$;`);
 await db.exec(await migration('20261024020000_research_catalogue.sql'));
 await db.exec(`alter table public.research_records add column doi text, add column year int, add column kind_std text, add column access_std text;`);
 await db.exec(await migration('20261207160000_explore_sections.sql'));
 // An existing row from before this change, with none of the new fields.
 await db.exec(`insert into public.events(name,organiser,starts_on,ends_on,city,country_code,online,kind,url,evidence_url,added_by)
  values('Old row conference','Org',current_date+10,current_date+11,'Leeds','GB',false,'conference','https://old.example','https://old.example','editor'),
        ('Past seminar','Org',current_date-40,current_date-40,null,null,true,'seminar','https://past.example','https://past.example','editor')`);
 await db.exec(await migration('20261207200000_events_calendar.sql'));
 return db;
}

test('events calendar: additive migration, seed, read function and link check',async t=>{
 const db=await fixture();t.after(()=>db.close());

 await t.test('existing rows are untouched and get a worked-out format',async()=>{
  const {r}=await one(db,`select public.explore_events_calendar() r`);
  const old=r.items.find(i=>i.name==='Old row conference');
  assert.equal(old.format,'in person');assert.equal(old.description,null);assert.equal(r.scope,'upcoming');
  assert.ok(!r.items.some(i=>i.name==='Past seminar'),'past events drop out of the upcoming list by date');
 });

 await t.test('the seed inserts once and is safe to run twice',async()=>{
  const seed=await migration('20261207200100_events_seed_2027.sql');
  await db.exec(seed);
  const n=(await one(db,`select count(*)::int n from public.events`)).n;
  await db.exec(seed);
  assert.equal((await one(db,`select count(*)::int n from public.events`)).n,n,'second run adds nothing');
  assert.equal(n,2+40);
  const bad=(await one(db,`select count(*)::int n from public.events where added_by='editor' and name<>'Old row conference' and name<>'Past seminar' and (description is null or format is null)`)).n;
  assert.equal(bad,0,'every new row has a description and a format');
 });

 await t.test('past events are listed newest first, and one event can be read by id',async()=>{
  const {r}=await one(db,`select public.explore_events_calendar('past') r`);
  assert.equal(r.scope,'past');
  const ended=(await one(db,`select count(*)::int n from public.events where ends_on<current_date and ends_on>=current_date-730`)).n;
  assert.equal(r.items.length,ended,'every event that has ended in the last two years, whatever today is');
  const starts=r.items.map(i=>i.startsOn);
  assert.deepEqual(starts,[...starts].sort().reverse(),'newest first');
  const seminar=r.items.find(i=>i.name==='Past seminar');assert.equal(seminar.format,'online');
  const upcoming=(await one(db,`select public.explore_events_calendar() u`)).u.items;
  assert.ok(upcoming.every(i=>i.endsOn>=r.today),'upcoming list holds no ended event');
  const id=(await one(db,`select id from public.events where name='Past seminar'`)).id;
  const {o}=await one(db,`select public.explore_events_calendar('upcoming',$1) o`,[id]);
  assert.equal(o.items.length,1);assert.equal(o.items[0].id,Number(id));
 });

 await t.test('new constraints refuse links in descriptions and unknown formats',async()=>{
  const base=`insert into public.events(name,organiser,starts_on,ends_on,kind,url,evidence_url,added_by,description,format) values('Bad','O','2099-01-01','2099-01-01','other','https://a.example','https://a.example','editor',$1,$2)`;
  await assert.rejects(db.query(base,['A description that includes https://bad.example as a link.','online']));
  await assert.rejects(db.query(base,['A perfectly ordinary description of an event.','sometimes']));
 });

 await t.test('visitors can call the read function but cannot see link checks',async()=>{
  await db.exec(`set role anon`);
  try{
   assert.ok((await one(db,`select public.explore_events_calendar() r`)).r.items.length>2);
   await assert.rejects(db.query(`select * from staging.event_link_checks`));
  }finally{await db.exec(`reset role`);}
 });

 await t.test('link check flags dead links into staging only',async()=>{
  let sent;
  await db.exec(`insert into public.events(name,organiser,starts_on,ends_on,kind,url,evidence_url,added_by) values
   ('Unsafe 1','O',current_date+1,current_date+1,'other','http://plain.example','https://a.example','editor'),
   ('Unsafe 2','O',current_date+1,current_date+1,'other','https://127.0.0.1/x','https://a.example','editor'),
   ('Unsafe 3','O',current_date+1,current_date+1,'other','https://localhost/x','https://a.example','editor'),
   ('Unsafe 4','O',current_date+1,current_date+1,'other','https://user@evil.example/x','https://a.example','editor')`);
  const before=(await one(db,`select md5(string_agg(e::text,'|' order by id)) h from public.events e`)).h;
  const expected=(await one(db,`select count(*)::int n from public.events where ends_on>=current_date and name not like 'Unsafe %'`)).n;
  assert.equal(sent=(await one(db,`select staging.event_links_dispatch() n`)).n,expected,'one request per safe event that has not ended');
  assert.equal((await one(db,`select count(*)::int n from net.requests where url ~ '(localhost|127\\.0|@|^http:)'`)).n,0,'unsafe addresses are never requested');
  assert.equal((await one(db,`select count(*)::int n from staging.event_link_checks where flagged and error like 'not checked%'`)).n,4);
  assert.equal((await one(db,`select staging.event_links_dispatch(2) n`)).n,2,'per-run limit');
  await db.exec(`delete from staging.event_link_checks; delete from net.requests`);
  sent=(await one(db,`select staging.event_links_dispatch() n`)).n;
  await db.exec(`insert into net._http_response(id,status_code,timed_out) select id,case when url='https://old.example' then 404 else 200 end,false from net.requests`);
  assert.equal((await one(db,`select staging.event_links_collect() n`)).n,sent);
  const problems=(await db.query(`select name,status_code from staging.event_link_problems`)).rows;
  assert.deepEqual(problems.filter(p=>p.status_code),[{name:'Old row conference',status_code:404}]);
  const after=(await one(db,`select md5(string_agg(e::text,'|' order by id)) h from public.events e`)).h;
  assert.equal(after,before,'public.events is not changed by the link check');
 });
});
