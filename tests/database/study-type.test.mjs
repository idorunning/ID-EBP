import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';

const migration=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const usage={input_tokens:1000,cache_creation_input_tokens:0,cache_read_input_tokens:1000,output_tokens:100};
const answer=(id,type,confidence)=>JSON.stringify({custom_id:id,result:{type:'succeeded',message:{stop_reason:'end_turn',usage,content:[{type:'text',text:JSON.stringify({study_type:type,confidence})}]}}});

const openDatabase=async t=>{
 const db=new PGlite();await db.waitReady;t.after(()=>db.close());
 // The production tables and extensions these functions read, reduced to the columns they use.
 await db.exec(`create role anon nologin;create role authenticated nologin;create role service_role nologin;create schema private;create schema staging;create schema net;create schema vault;create schema extensions;
  create table public.research_records(id text primary key,title text,title_en text,kind_std text,publication text,summary text,study_type text);
  create table staging.haiku_summaries(record_id text primary key,source_text text);
  create table private.promotion_log(batch text,table_name text,row_id text,field text,old_value text,new_value text);
  create table vault.decrypted_secrets(name text,decrypted_secret text);insert into vault.decrypted_secrets values('anthropic_api_key','test');
  create table net._http_response(id bigint,status_code int,content text);
  create sequence net.ids;create table net.sent(id bigint,url text,body jsonb);
  create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.sent select nextval('net.ids'),url,body returning id$$;
  create function net.http_get(url text,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.sent select nextval('net.ids'),url,null returning id$$;`);
 await db.exec(await migration('20261225155341_study_type_labelling.sql'));
 return db;
};

test('study type labels are queued, collected once and only confident ones reach the public record',async t=>{
 const db=await openDatabase(t);
 const long=' '+'Police officers and residents took part in the study. '.repeat(4);
 for(const [id,title,kind,summary] of [['a','A randomised controlled trial of patrol','report',long],['b','A systematic review of patrol','report',long],['c','Evaluation of a scheme','report',long],['d','A history of policing','report',long],['e','A randomised trial','report','Short'],['f','A randomised trial of news','not-research',long]])
  await db.query('insert into public.research_records(id,title,kind_std,summary) values($1,$2,$3,$4)',[id,title,kind,summary]);
 const one=async q=>(await db.query(q)).rows[0];
 assert.equal((await one('select staging.study_type_queue() n')).n,3);
 assert.equal((await one('select staging.study_type_queue() n')).n,0);
 assert.equal((await one('select staging.study_type_submit(2) n')).n,2);
 const sent=(await one('select * from net.sent')).body.requests;
 assert.deepEqual(sent.map(r=>r.custom_id).sort(),['a','b']);assert.equal(sent[0].params.output_config.format.type,'json_schema');
 assert.equal((await one('select staging.study_type_submit(5) n')).n,1);
 // Batch 1 completes; batch 2 is rejected and returns its record to the queue.
 const reply=(id,code,content)=>db.query('insert into net._http_response values($1,$2,$3)',[id,code,content]);
 await reply(1,200,JSON.stringify({id:'msgbatch_1',processing_status:'in_progress'}));await reply(2,400,'bad');
 await db.query('select staging.study_type_poll()');
 assert.equal((await one("select status from staging.study_type_items where record_id='c'")).status,'ready');
 await db.query('select staging.study_type_poll()');
 await reply(3,200,JSON.stringify({processing_status:'ended',results_url:'https://api.anthropic.com/results'}));
 await db.query('select staging.study_type_poll()');
 await reply(4,200,[answer('a','randomised-trial','high'),answer('b','systematic-review','low')].join('\n'));
 assert.equal((await one('select staging.study_type_poll() n')).n,1);
 assert.equal(Number((await one('select staging.study_type_spend() n')).n),0.0062);
 assert.equal((await one('select staging.study_type_apply(100) n')).n,1);
 assert.deepEqual((await db.query('select id,study_type from public.research_records where study_type is not null')).rows,[{id:'a',study_type:'randomised-trial'}]);
 assert.equal((await one('select count(*)::int n from private.promotion_log')).n,1);
 assert.equal((await one('select staging.study_type_apply(100) n')).n,0);
});

test('the nightly job labels new records, backs up before publishing, retries once and stops at its cap',async t=>{
 const db=await openDatabase(t);
 await db.exec(`create table private.snapshots(tables text[],reason text,filter text,labelled_before int);
  create function private.snapshot_before_change(p_tables text[],p_reason text,p_filter text) returns void language sql as $$insert into private.snapshots select p_tables,p_reason,p_filter,(select count(*) from public.research_records where study_type is not null)$$;`);
 await db.exec(await migration('20261225191046_study_type_nightly.sql'));
 const one=async q=>(await db.query(q)).rows[0];
 const add=(id,title)=>db.query("insert into public.research_records(id,title,kind_std,summary) values($1,$2,'report',$3)",[id,title,'Police officers and residents took part in the study. '.repeat(4)]);
 const start=async()=>(await one('select staging.study_type_nightly_start() n')).n,finish=async()=>(await one('select staging.study_type_nightly_finish() n')).n;
 const reply=async(code,content)=>db.query('insert into net._http_response select max(id),$1,$2 from net.sent',[code,content]);
 const complete=async lines=>{await reply(200,JSON.stringify({id:'msgbatch',processing_status:'in_progress'}));await finish();await finish();
  await reply(200,JSON.stringify({processing_status:'ended',results_url:'https://api.anthropic.com/results'}));await finish();
  await reply(200,lines.join('\n'));return finish();};
 assert.equal(await start(),0);assert.equal(await finish(),0);
 await add('a','A randomised trial');await add('b','Evaluation of a scheme');
 assert.equal(await start(),2);
 assert.equal(await start(),0,'nothing is sent while a batch is open');
 assert.equal(await complete([answer('a','randomised-trial','high'),answer('b','evaluation','low')]),1);
 assert.deepEqual((await db.query('select reason,labelled_before from private.snapshots')).rows,[{reason:'Nightly study type labels',labelled_before:0}]);
 assert.equal(await finish(),0);assert.equal((await one('select count(*)::int n from private.snapshots')).n,1,'no snapshot when there is nothing to publish');
 // A lost submission is sent again once, not every night.
 await add('c','Evaluation of another scheme');
 assert.equal(await start(),1);await reply(null,null);await finish();
 assert.equal(await start(),1);await reply(null,null);await finish();
 assert.equal(await start(),0);
 await add('d','Evaluation of a third scheme');
 assert.equal((await one('select staging.study_type_nightly_start(500,0.001) n')).n,0,'the monthly cap stops it');
 assert.equal(await start(),1);
});
