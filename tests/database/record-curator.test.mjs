import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {searchFixture} from './research-search.test.mjs';

const migration=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');

async function open(t){
 const db=await searchFixture();t.after(()=>db.close());
 // Production columns and tables the curator uses that the search fixture does not build.
 await db.exec(`create schema if not exists net;create schema vault;create table if not exists public.sources(id uuid primary key default gen_random_uuid(),slug text,name text);
  alter table public.research_records add column if not exists doi text, add column if not exists year int, add column if not exists access_std text, add column if not exists language text, add column if not exists study_type text;
  create table if not exists private.verification_items(batch_id int,record_id text references public.research_records(id),primary key(batch_id,record_id));
  create table if not exists private.verification_exceptions(id bigint generated always as identity,batch_id int,record_id text,foreign key(batch_id,record_id) references private.verification_items(batch_id,record_id));
  create table if not exists private.research_enrichment_evidence(record_id text references public.research_records(id) on delete cascade,note text);
  create table if not exists staging.study_type_items(record_id text primary key references public.research_records(id) on delete cascade,study_type text);
  create table if not exists staging.haiku_summaries(record_id text primary key references public.research_records(id) on delete cascade,source_text text);
  create table if not exists public.research_practice(id int primary key,record_id text references public.research_records(id) on delete set null);
  create table if not exists public.news_items(id int primary key,cited_record_id text references public.research_records(id) on delete set null);
  create table vault.decrypted_secrets(name text,decrypted_secret text);
  create table net._http_response(id bigint,status_code int,content text);
  create sequence net.ids;create table net.sent(id bigint,url text);
  create function net.http_get(url text,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.sent select nextval('net.ids'),url returning id$$;`);
 for(const f of ['20261116100605_database_safety_catch.sql','20261116102848_safety_catch_null_approval_fix.sql','20261214043000_pre_change_snapshots.sql','20261214051000_snapshot_functions_owner_only.sql'])await db.exec(await migration(f));
 return db;
}
const title='A systematic review of hot spots policing and crime displacement';
const add=(db,id,extra={})=>{const r={id,source:'alpha',source_slug:'alpha',title,url:'https://fixture.test/'+id,summary:'',authors:'',tags:[],doi:'10.1/x',year:2020,...extra},k=Object.keys(r);
 return db.query(`insert into public.research_records(${k}) values(${k.map((_,i)=>'$'+(i+1))})`,Object.values(r));};
const all=async(db,q)=>(await db.query(q)).rows;

test('exact copies are merged nightly, keep what each adds, and can be undone for good',async t=>{
 const db=await open(t);
 await add(db,'keep',{summary:'Crime fell near treated places.'});
 await add(db,'copy',{authors:'Ann Author',title:title.toUpperCase(),tags:['hot spots']});
 await add(db,'other-year',{year:2012,doi:'10.1/y'});await add(db,'later',{year:2015,doi:'10.1/y'});
 await db.exec("insert into private.verification_items values(1,'copy');insert into private.verification_exceptions(batch_id,record_id) values(1,'copy');insert into staging.haiku_summaries values('copy','text');insert into public.news_items values(1,'copy')");
 await db.exec(await migration('20261228200000_record_curator.sql'));
 await db.exec(await migration('20261229090000_record_merge_exceptions.sql'));
 assert.deepEqual(await all(db,"select record_id,other_id,certainty from private.record_findings where kind='duplicate' order by record_id"),
  [{record_id:'copy',other_id:'keep',certainty:'safe'},{record_id:'other-year',other_id:'later',certainty:'review'}]);
 assert.equal((await all(db,'select private.curator_nightly() n'))[0].n,1);
 assert.equal((await all(db,"select * from public.research_records where id='copy'")).length,0);
 assert.deepEqual((await all(db,"select authors,tags,summary from public.research_records where id='keep'"))[0],{authors:'Ann Author',tags:['hot spots'],summary:'Crime fell near treated places.'});
 assert.equal((await all(db,'select cited_record_id from public.news_items'))[0].cited_record_id,'keep');
 assert.equal((await all(db,'select * from private.change_snapshots')).length,1);
 await db.exec("select private.record_restore('copy')");
 assert.deepEqual((await all(db,"select authors,tags from public.research_records where id='keep'"))[0],{authors:'',tags:[]});
 assert.equal((await all(db,"select authors from public.research_records where id='copy'"))[0].authors,'Ann Author');
 assert.equal((await all(db,'select * from private.verification_items')).length,1);
 assert.equal((await all(db,'select * from private.verification_exceptions')).length,1);
 assert.equal((await all(db,'select * from staging.haiku_summaries')).length,1);
 assert.equal((await all(db,'select cited_record_id from public.news_items'))[0].cited_record_id,'copy');
 assert.equal((await all(db,"select * from public.research_search_documents where record_id='copy'")).length,1);
 assert.equal((await all(db,'select private.curator_nightly() n'))[0].n,0,'an undone merge is not repeated');
});

test('retractions come from titles, or from OpenAlex and Crossref agreeing, and reach search results',async t=>{
 const db=await open(t);
 await add(db,'titled',{title:'RETRACTED ARTICLE: Patrol dosage and burglary',doi:'10.1/titled'});
 await add(db,'agreed',{title:'Patrol dosage and street robbery',doi:'10.1/agreed'});
 await add(db,'doubt',{title:'Body worn cameras and complaints',doi:'10.1/doubt'});
 await db.exec(await migration('20261228200000_record_curator.sql'));
 await db.exec(await migration('20261228200100_search_retraction_notices.sql'));
 assert.equal((await all(db,'select staging.retraction_start() n'))[0].n,1);
 assert.match((await all(db,'select url from net.sent'))[0].url,/is_retracted:true/);
 await db.query('insert into net._http_response values(1,200,$1)',[JSON.stringify({results:[{doi:'https://doi.org/10.1/agreed'},{doi:'https://doi.org/10.1/doubt'},{doi:'https://doi.org/10.1/not-asked'}]})]);
 await db.exec('select staging.retraction_collect()');
 for(const {id,url} of await all(db,"select id,url from net.sent where url like '%crossref%'"))
  await db.query('insert into net._http_response values($1,200,$2)',[id,JSON.stringify({message:{'updated-by':url.endsWith('agreed')?[{type:'retraction'}]:[]}})]);
 assert.equal((await all(db,'select staging.retraction_collect() n'))[0].n,1);
 assert.deepEqual((await all(db,'select record_id from public.research_notices order by 1')).map(r=>r.record_id),['agreed','titled']);
 assert.deepEqual(await all(db,"select record_id,certainty,status from private.record_findings where kind='retraction' order by 1"),
  [{record_id:'agreed',certainty:'safe',status:'done'},{record_id:'doubt',certainty:'review',status:'open'}]);
 assert.equal((await all(db,'select count(*)::int n from staging.retraction_checks'))[0].n,3);
 await db.exec('set role anon');
 const result=(await all(db,"select public.search_research_v2('burglary') r"))[0].r;
 assert.equal(result.results.find(r=>r.id==='titled').notice,'retracted');
 await db.exec('reset role');
 assert.match((await all(db,"select array_to_string(proconfig,',') c from pg_proc where proname='search_research_v2'"))[0].c,/iterative_scan.*max_scan_tuples/);
});

test('an administrator can judge a pair, mend a link and put a merged record back',async t=>{
 const db=await open(t);
 await add(db,'a',{doi:'10.1/z',title:'Neighbourhood patrol and public confidence, part one'});
 await add(db,'b',{doi:'10.1/z',title:'Neighbourhood patrol and public confidence, part two'});
 for(const id of ['p','q','r'])await add(db,id,{doi:'',url:'https://fixture.test/list',title:'Listed report '+id});
 for(const f of ['20261228200000_record_curator.sql','20261228210000_record_review_screen.sql','20261229090000_record_merge_exceptions.sql'])await db.exec(await migration(f));
 const one=async(q,v)=>(await db.query(q,v)).rows[0];
 await db.exec('set role anon');await assert.rejects(db.query('select public.curator_queue()'),/permission denied/);await db.exec('reset role');
 await db.exec('set role service_role');
 const queue=(await one('select public.curator_queue() q')).q;
 assert.equal(queue.counts.duplicate,1);assert.equal(queue.counts.listing_link,3);
 const pair=queue.items[0];
 await db.query('select public.curator_decide($1,$2)',[pair.id,'keep-second']);
 await assert.rejects(db.query('select public.curator_decide($1,$2)',[pair.id,'different']),/Already decided/);
 const links=(await one("select public.curator_queue('listing_link') q")).q;
 assert.equal(links.removed[0].id,pair.first.id);
 await assert.rejects(db.query('select public.curator_decide($1,$2,$3)',[links.items[0].id,'new-link','javascript:alert(1)']),/Invalid link/);
 await db.query('select public.curator_decide($1,$2,$3)',[links.items[0].id,'new-link','https://fixture.test/one-report']);
 await db.query('select public.curator_restore($1)',[pair.first.id]);
 await db.exec('reset role');
 assert.equal((await one('select url from public.research_records where id=$1',[links.items[0].first.id])).url,'https://fixture.test/one-report');
 assert.equal((await one('select count(*)::int n from public.research_records where id in ($1,$2)',['a','b'])).n,2);
});

test('a link joins the review list only after failing twice, days apart, and can be mended',async t=>{
 const db=await open(t);
 await add(db,'gone',{url:'https://fixture.test/gone',doi:''});await add(db,'fine',{url:'https://fixture.test/fine',doi:'',title:'Another report'});
 for(const f of ['20261228200000_record_curator.sql','20261228210000_record_review_screen.sql','20261229100000_dead_link_check.sql'])await db.exec(await migration(f));
 const due=async()=>(await all(db,"select url from staging.link_due(1000) order by 1")).map(r=>r.url).filter(u=>/fixture\.test\/(gone|fine|moved)$/.test(u));
 const record=(status,url='https://fixture.test/gone')=>db.query('select staging.link_record($1) n',[JSON.stringify([{url,status}])]).then(r=>r.rows[0].n);
 assert.equal((await due()).length,2);
 assert.equal(await record(404),0);assert.equal(await record(404),0,'the same night does not count twice');
 await record(200,'https://fixture.test/fine');assert.deepEqual(await due(),[]);
 await db.exec("update staging.link_checks set checked_at=checked_at-interval '4 days',missed_at=missed_at-interval '4 days'");
 assert.deepEqual(await due(),['https://fixture.test/gone']);
 assert.equal(await record(0),0);assert.equal(await record(404),1);
 await db.exec('set role service_role');
 const item=(await all(db,"select public.curator_queue('dead_link') q"))[0].q.items[0];
 assert.equal(item.why,'The page is not found (404)');
 await db.query('select public.curator_decide($1,$2,$3)',[item.id,'new-link','https://fixture.test/moved']);
 await db.exec('reset role');
 assert.equal((await all(db,"select url from public.research_records where id='gone'"))[0].url,'https://fixture.test/moved');
 assert.deepEqual(await due(),['https://fixture.test/moved']);
});

test('search uses whichever set of meaning vectors the query vector belongs to',async t=>{
 const db=await open(t);
 await add(db,'eng',{doi:'',title:'Patrol and burglary'});await add(db,'kor',{doi:'',title:'경찰 직무 스트레스'});
 for(const f of ['20261228200000_record_curator.sql','20261228200100_search_retraction_notices.sql','20261230100000_multilingual_search_backfill.sql','20261231090000_search_multilingual_vectors.sql'])await db.exec(await migration(f));
 const unit=(size,at)=>JSON.stringify(Array.from({length:size},(_,i)=>i===at?1:0));
 await db.query("update public.research_search_documents set embedding=$1 where record_id='eng'",[unit(384,0)]);
 await db.query("update public.research_search_documents set embedding_m3=$1 where record_id='kor'",[unit(1024,0)]);
 const ids=async vector=>(await db.query("select public.search_research_v2(q=>'occupational strain',query_embedding=>$1) r",[vector])).rows[0].r.results.map(r=>[r.id,r.match_type]);
 await db.exec('set role anon');
 assert.deepEqual(await ids(unit(384,0)),[['eng','meaning']]);
 assert.deepEqual(await ids(unit(1024,0)),[['kor','meaning']]);
 assert.deepEqual(await ids(unit(1024,1)),[]);
});

test('each record gets a health score and its gaps, and only an administrator service can read the figures',async t=>{
 const db=await open(t);
 await add(db,'full',{summary:'Crime fell near treated places.',authors:'Ann Author',tags:['hot spots'],doi:'10.1/full'});
 await add(db,'thin',{title:'A record with little to say about it',summary:'Publisher-listed resource. Metadata recorded for discovery; independent evidence appraisal pending.',year:null,doi:'10.1/thin'});
 await db.exec("update public.research_records set access_std='open',language='en' where id='full'");
 await db.exec(await migration('20261228200000_record_curator.sql'));
 await db.exec(await migration('20270102090000_record_health.sql'));
 assert.deepEqual(await all(db,'select record_id,score,gaps from private.record_health where record_id in (\'full\',\'thin\') order by record_id'),
  [{record_id:'full',score:100,gaps:[]},{record_id:'thin',score:20,gaps:['summary','authors','year','topics','access','language']}]);
 await db.exec("delete from public.research_records where id='thin'");
 await db.exec('select private.health_check()');
 assert.equal((await all(db,"select * from private.record_health where record_id='thin'")).length,0);
 const view=(await all(db,'select public.curator_health() h'))[0].h;
 assert.equal(view.now.records,(await all(db,'select count(*)::int n from public.research_records'))[0].n);
 assert.equal(view.before,null);
 await db.exec('set role anon');
 await assert.rejects(db.query('select public.curator_health()'),{code:'42501'});
 await assert.rejects(db.query('select * from private.record_health'),{code:'42501'});
});
