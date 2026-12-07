import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';

const migration=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');

async function fixture(){
 const db=new PGlite();await db.waitReady;
 await db.exec(`create role anon nologin;create role authenticated nologin;create schema staging;create schema private;
  grant usage on schema public to anon,authenticated;
  create table public.sources(id serial primary key,slug text unique,name text,country_code text,status text default 'published');
  create table public.research_search_topics(id text primary key,label text,pattern text,version int default 1);
  create table staging.swarm_runs(id bigserial primary key);
  create function staging.mcrawl_canon(u text) returns text language sql immutable as $$ select lower(u) $$;
  create table staging.candidate_records(id bigserial primary key);
  create table staging.candidate_news(id bigserial primary key,run_id bigint,title text,title_en text,title_en_machine boolean,url text,canonical_url text unique,outlet text,outlet_domain text,kind text,published_on date,language text,source_country text,found_via text,query_term text,triage_status text,reject_reason text,cited_research_title text,cited_doi text,cited_url text,cited_record_id text,cited_candidate_record_id bigint,summary text,access text,verifier_status text,review_status text,injection_flag boolean,created_at timestamptz default now(),updated_at timestamptz default now(),signals jsonb,prefilter_score int);`);
 await db.exec(await migration('20261024020000_research_catalogue.sql'));
 await db.exec(`alter table public.research_records add column doi text, add column year int, add column kind_std text, add column access_std text;`);
 await db.exec(await migration('20261207160000_explore_sections.sql'));
 await db.exec(`insert into public.sources(slug,name,country_code) values('alpha','Alpha','GB'),('beta','Beta','UY');
  insert into public.research_search_topics values('hot-spots','Hot spots policing','(^| )(hot spots|hotspot)( |$)'),('fraud','Fraud','(^| )(fraud)( |$)');
  insert into public.research_records(id,source,source_slug,title,url,tags,doi,year,kind_std) values
   ('R1','Alpha','alpha','Hot spots: a randomised experiment','https://example.org/1','{}','10.1/a',2025,'journal-article'),
   ('R2','Alpha','alpha','Hot spots again','https://example.org/2','{}','10.1/a',2025,'journal-article'),
   ('R3','Beta','beta','Patrol in Montevideo hotspot areas','https://example.org/3','{}',null,2016,'report');`);
 return db;
}
const one=async(db,sql,params=[])=>(await db.query(sql,params)).rows[0];

test('explore sections: read functions, gaps and the verified publishing route',async t=>{
 const db=await fixture();t.after(()=>db.close());

 await t.test('practice rows join their research record and keep stage order',async()=>{
  await db.query(`insert into public.research_practice(record_id,research_title,research_url,stage,organisation,country_code,summary,evidence_title,evidence_url,evidence_kind,added_by,reviewed_by)
   values('R3','Montevideo patrols','https://example.org/3','scaled','Ministerio del Interior','UY','A programme kept and extended after an evaluation of hot spots.','Report','https://gov.example/report','government document','editor','Claude (automated evidence review)')`);
  const {r}=await one(db,`select public.explore_practice() r`);
  assert.equal(r.total,1);assert.equal(r.items[0].researchTitle,'Patrol in Montevideo hotspot areas');assert.equal(r.items[0].year,2016);
  assert.equal((await one(db,`select public.explore_practice('policy','') r`)).r.items.length,0);
 });

 await t.test('summaries with links are refused',async()=>{
  await assert.rejects(db.query(`insert into public.research_practice(research_title,research_url,stage,organisation,country_code,summary,evidence_title,evidence_url,evidence_kind,added_by,reviewed_by)
   values('x','https://a.example','adopted','Org','GB','See https://bad.example for the whole thing please.','E','https://b.example','other','editor','x')`));
 });

 await t.test('widely discussed shows one record per DOI',async()=>{
  await db.exec(`insert into public.research_attention(doi,cited_by_total,cited_recent,cited_prior) values('10.1/a',40,12,3)`);
  const {r}=await one(db,`select public.explore_discussed(10) r`);
  assert.equal(r.items.length,1);assert.equal(r.items[0].record.id,'R1');assert.equal(r.items[0].citedRecent,12);
 });

 await t.test('practitioner-led lists records with their police organisations',async()=>{
  await db.exec(`insert into public.research_practitioner(doi,organisations) values('10.1/a','{"Kent Police"}')`);
  const {r}=await one(db,`select public.explore_practitioner(1,'') r`);
  assert.equal(r.total,1);assert.deepEqual(r.items[0].organisations,['Kent Police']);
  assert.equal((await one(db,`select public.explore_practitioner(1,'zzz') r`)).r.total,0);
 });

 await t.test('evidence gaps count matching records by topic',async()=>{
  await db.exec(`select staging.refresh_evidence_gaps()`);
  const {r}=await one(db,`select public.explore_gaps() r`);
  const hot=r.items.find(i=>i.id==='hot-spots'),fraud=r.items.find(i=>i.id==='fraud');
  assert.equal(hot.records,3);assert.equal(hot.evaluations,1);assert.equal(hot.countries,2);assert.equal(fraud.records,0);
  assert.equal(r.items[0].id,'fraud','fewest records first');
 });

 await t.test('country profile counts research by the listing source country',async()=>{
  const {r}=await one(db,`select public.explore_country('gb') r`);
  assert.equal(r.research,2);assert.equal(r.code,'GB');
  const {c}=await one(db,`select public.explore_countries() c`);
  assert.equal(c.UY.practice,1);assert.equal(c.GB.sources,1);
 });

 await t.test('crawler extras stay staged until verified, then publish once',async()=>{
  const {id:run}=await one(db,`insert into staging.swarm_runs default values returning id`);
  const items=[
   {type:'event',url_ok:true,name:'EBP Conference 2027',organiser:'Society',starts_on:'2099-04-20',ends_on:'2099-04-22',country_code:'au',url:'https://e.example',kind:'conference'},
   {type:'news',url_ok:true,title:'Study finds',url:'https://news.example/a',outlet:'Paper',published_on:'2026-12-01',cited_research_title:'A trial'},
   {type:'trial',url_ok:true,registry:'OSF Registries',registry_id:'abc12',title:'A police trial',url:'https://osf.io/abc12',status:'registered'},
   {type:'practice',url_ok:false,research_title:'x',research_url:'https://r.example',stage:'adopted',organisation:'O',country_code:'GB',summary:'s'.repeat(30),evidence_title:'e',evidence_url:'https://e2.example'},
   {type:'event',url_ok:true,injection_flag:true,name:'Bad',organiser:'X',starts_on:'2099-01-01',url:'https://x.example'}
  ];
  const {r}=await one(db,`select staging.mcrawl_add_extras($1,$2) r`,[run,JSON.stringify(items)]);
  assert.deepEqual(r.added,{practice:0,news:1,events:1,trials:1});assert.equal(r.skipped,2);
  assert.equal((await one(db,`select count(*)::int n from public.events`)).n,0);
  const {l}=await one(db,`select staging.mcrawl_extras_list($1) l`,[run]);
  const verdicts=[{type:'event',id:l.events[0].id,verdict:'correct'},{type:'news',id:l.news[0].id,verdict:'correct'},{type:'trial',id:l.trials[0].id,verdict:'wrong',note:'not policing'}];
  await db.query(`select staging.mcrawl_extras_verify($1,$2)`,[run,JSON.stringify(verdicts)]);
  const {p}=await one(db,`select staging.extras_publish() p`);
  assert.deepEqual(p,{practice:0,news:1,events:1,trials:0});
  assert.deepEqual((await one(db,`select staging.extras_publish() p`)).p,{practice:0,news:0,events:0,trials:0});
  assert.equal((await one(db,`select public.explore_events() r`)).r.items[0].country,'AU');
  assert.equal((await one(db,`select public.explore_news(520,'') r`)).r.items[0].citedTitle,'A trial');
 });

 await t.test('visitors can read the public tables but not staging',async()=>{
  await db.exec(`set role anon`);
  try{
   assert.ok((await one(db,`select public.explore_trials() r`)).r);
   await assert.rejects(db.query(`select * from staging.candidate_events`));
   await assert.rejects(db.query(`insert into public.events(name,organiser,starts_on,ends_on,kind,url,evidence_url,added_by) values('x','y','2099-01-01','2099-01-01','other','https://a.example','https://a.example','editor')`));
  }finally{await db.exec(`reset role`);}
 });
});
