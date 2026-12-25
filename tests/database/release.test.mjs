import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';
import {BASELINE,inspect,liveQuery,newFiles,release} from '../../scripts/release-database.mjs';

const folder=new URL('../../supabase/migrations/',import.meta.url);
const good={status:'done',ok:true,verified:true,low_counts:[],incomplete:[],research_records:700,sources:40,tables:5,created_at:'2026-12-26T00:00:00Z'};
async function setUp(t,answer=good){
  const db=new PGlite();await db.waitReady;t.after(()=>db.close());
  await db.exec(`create schema private;create role anon;create role authenticated;create role service_role;
    create table public.sources(id uuid primary key default gen_random_uuid(),slug text,name text);
    create table public.research_records(id text primary key,title text,search_vector tsvector);
    insert into public.research_records(id,title) select 'R'||g,'t'||g from generate_series(1,700) g;
    create schema supabase_migrations;create table supabase_migrations.schema_migrations(version text primary key,statements text[],name text);
    insert into supabase_migrations.schema_migrations(version,name,statements) values('20261231000000','released_by_hand',array['-- snapshot: none (already released by hand)\nselect 1'])`);
  for(const f of ['20261116100605_database_safety_catch.sql','20261116102848_safety_catch_null_approval_fix.sql','20261214043000_pre_change_snapshots.sql','20261214051000_snapshot_functions_owner_only.sql'])await db.exec(await readFile(new URL(f,folder),'utf8'));
  const log=[],sent=[];
  const query=async sql=>{sent.push(sql);try{return (await db.exec(sql)).at(-1).rows;}catch(error){await db.exec('rollback');throw Object.assign(new Error('x'),{code:error.code});}};
  const backup={started:0,start:async()=>{backup.started++;return{id:'b1'};},status:async()=>({id:'b1',...answer})};
  const go=(items,extra={})=>release({items,query,backup,log:l=>log.push(l),wait:async()=>{},tries:3,...extra});
  const titles=async()=>(await db.query("select count(*)::int n from public.research_records where title='new'")).rows[0].n;
  return{db,log,sent,query,backup,go,titles};
}
const bulk=inspect('20270101000000_bulk_fix.sql',"-- snapshot: public.research_records\nselect private.allow_bulk_change('bulk title fix test');\nupdate public.research_records set title='new';");

test('a release confirms the backup and table copy, applies once and records the file',async t=>{
  const s=await setUp(t);
  assert.deepEqual(await s.go([bulk]),{applied:[bulk.file]});
  assert.equal(await s.titles(),700);
  assert.match(s.log.join('\n'),/BACKUP OK[\s\S]*SNAPSHOT OK #1: 700 rows[\s\S]*APPLIED/);
  assert.equal((await s.db.query("select statements[1] s from supabase_migrations.schema_migrations where version='20270101000000'")).rows[0].s,bulk.sql);
  await s.go([bulk]);assert.equal(s.backup.started,1,'a second run finds nothing to do');
});

for(const [name,answer] of Object.entries({failed:{status:'failed',ok:false},slow:{status:'running'},unverified:{...good,verified:false},low:{...good,low_counts:['x']},incomplete:{...good,incomplete:['x']},'missing checks':{status:'done',ok:true,verified:true},'wrong backup':{...good,id:'other'}}))
  test(`nothing is applied when the backup is ${name}`,async t=>{
    const s=await setUp(t,answer);
    await assert.rejects(s.go([bulk]),/Nothing was applied/);
    assert.equal(await s.titles(),0);assert.equal(s.sent.length,1,'only the history was read');
  });

test('a failing file is undone in full, stops later files and leaks no row values',async t=>{
  const s=await setUp(t);
  const bad=inspect('20270102000000_bad.sql',"-- snapshot: public.research_records\nupdate public.research_records set title='new' where id='R1';\ninsert into public.research_records(id) values('R2');");
  const later=inspect('20270103000000_later.sql','-- snapshot: none (creates a new table)\ncreate table public.later(id int);');
  await assert.rejects(s.go([bad,later]),error=>/undone in full/.test(error.message)&&/23505/.test(error.message)&&!/R2/.test(error.message));
  assert.equal(await s.titles(),0);
  assert.equal((await s.db.query("select to_regclass('public.later') r")).rows[0].r,null);
  assert.equal((await s.db.query("select count(*)::int n from supabase_migrations.schema_migrations where version like '2027%'")).rows[0].n,0);
});

test('a missing table copy blocks the file',async t=>{
  const s=await setUp(t);
  await assert.rejects(s.go([inspect('20270101000000_x.sql','-- snapshot: public.nope\nselect 1;')]),/File not applied/);
  const query=async sql=>sql.includes('verify_snapshot')?[{result:'MISMATCH #1'}]:s.query(sql);
  await assert.rejects(s.go([bulk],{query}),/did not match/);assert.equal(await s.titles(),0);
});

test('updates released by hand are skipped by name, and a reused number is refused',async t=>{
  const s=await setUp(t);
  await s.go([inspect('20270101000000_released_by_hand.sql','-- snapshot: none (already released by hand)\nselect 1;')]);
  assert.equal(s.backup.started,0);assert.match(s.log[0],/already live/);
  await assert.rejects(s.go([inspect('20270101000000_released_by_hand.sql','-- snapshot: none (same name, other SQL)\nselect 2;')]),/different SQL/);
  await assert.rejects(s.go([inspect('20261231000000_other.sql','-- snapshot: none (number is already taken)\nselect 1;')]),/already used live/);
});

test('with no new files the release is a rehearsal: backup only',async t=>{
  const s=await setUp(t);assert.deepEqual(await s.go([]),{applied:[]});
  assert.equal(s.backup.started,1);assert.equal(s.sent.length,1);assert.match(s.log.at(-1),/No database change/);
});

test('a dropped connection is settled by the live history, not by trying again',async t=>{
  const s=await setUp(t);let runs=0;
  const query=async sql=>{const rows=await s.query(sql);if(sql.startsWith('begin;')){runs++;throw Object.assign(new Error('gone'),{uncertain:true});}return rows;};
  assert.deepEqual(await s.go([bulk],{query}),{applied:[bulk.file]});assert.equal(runs,1);
  const lost=async sql=>{if(sql.startsWith('begin;'))throw Object.assign(new Error('gone'),{uncertain:true});return s.query(sql);};
  await assert.rejects(s.go([inspect('20270104000000_lost.sql','-- snapshot: none (test of lost answer)\nselect 1;')],{query:lost}),/could not confirm/);
});

test('unsafe or unclear files are refused before anything runs',()=>{
  const refuse=(sql,why)=>assert.throws(()=>inspect('20270101000000_x.sql',sql),why);
  refuse('select 1;',/add one line/);refuse('-- snapshot: none\nselect 1;',/schema\.table/);
  refuse('-- snapshot: none (just a small tidy)\nupdate public.sources set name=1;',/changes public\.sources/);
  refuse('-- snapshot: none (just a small tidy)\ndo $$ begin delete from sources; end $$;',/changes public\.sources/);
  refuse('-- snapshot: none (just a small tidy)\nwith x as (select 1) insert into "public"."sources"(name) select 1;',/changes public\.sources/);
  refuse('-- snapshot: public.sources\nupdate public.sources set name=1; commit;',/remove begin/);
  refuse('-- snapshot: none (adds one search index)\ncreate index concurrently i on public.sources(name);',/cannot be undone/);
  refuse("-- snapshot: none (just a small tidy)\ndo 'begin delete from public.sources; end';",/DO blocks/);
  refuse("-- snapshot: none (just a small tidy)\ndo language plpgsql 'begin delete from public.sources; end';",/DO blocks/);
  refuse('-- snapshot: public.a\ntruncate table public.a, public.b;',/one table per/);
  refuse('-- snapshot: public.a\ndrop table if exists public.a, public.b cascade;',/one table per/);
  inspect('20270101000000_x.sql','-- snapshot: none (checks only, no writes)\ndo $$ begin perform 1; end $$; do language plpgsql $x$ begin perform 1; end $x$;');
  refuse('-- snapshot: none (nothing but comments)\n-- select 1;',/no SQL/);
  inspect('20270101000000_x.sql',"-- snapshot: none (new function and table only)\ncreate table public.n(id int);insert into public.n values(1);create function public.f() returns void language plpgsql as $$ begin update public.sources set name='x'; end $$; comment on table public.n is 'update public.sources; commit';create trigger t before insert or update on public.sources for each row execute function g();create policy p on public.n for update using(true);");
});

test('the live client reports a code, never the database message',async()=>{
  const answer=(status,body)=>liveQuery('t',async()=>new Response(body,{status}))('select 1').then(()=>null,e=>[e.code,!!e.uncertain,e.message.includes('secret')]);
  assert.deepEqual(await answer(400,JSON.stringify({message:'Failed to run sql query: ERROR:  23505: duplicate secret@example.test'})),['SQLSTATE 23505',false,false]);
  assert.deepEqual(await answer(524,'gateway'),['HTTP 524',true,false]);assert.deepEqual(await answer(403,'{}'),['HTTP 403',false,false]);
});

test('every file after switch-on is ready for release, and none is numbered before it',async()=>{
  await newFiles(folder);
  const old=(await readdir(folder)).filter(f=>f.slice(0,14)<=BASELINE);
  assert.equal(old.length,81,`New files must be numbered after ${BASELINE}, or the release will ignore them`);
});
