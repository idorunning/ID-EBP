import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';

const one=async(db,sql,params=[])=>(await db.query(sql,params)).rows[0];
async function fixture(){
 const db=new PGlite();await db.waitReady;
 await db.exec(`create role anon nologin;create role authenticated nologin;create schema staging;grant usage on schema public to anon,authenticated;
  create table public.sources(id uuid primary key default gen_random_uuid(),slug text unique,name text,status text default 'published');grant select on public.sources to anon;
  create table public.research_records(id text primary key,title text,url text,year int);grant select on public.research_records to anon;
  create table staging.candidate_channels(id bigint generated always as identity primary key,name text not null,platform text not null,url text not null,canonical_url text not null unique,feed_url text,owner_org text not null,owner_type text,linked_source_id uuid,country_code text,languages text[] not null default '{}',tags text[] not null default '{}',about text,verifier_status text not null default 'unchecked',review_status text not null default 'pending',injection_flag boolean not null default false,updated_at timestamptz not null default now());
  insert into public.sources(slug,name) values('sebp','SEBP');insert into public.research_records values('R1','Hot spots trial','https://doi.example/1',2020);`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261223030000_channels_and_audio.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261223040000_channels_search_corrections.sql',import.meta.url),'utf8'));
 await db.exec(`insert into staging.candidate_channels(name,platform,url,canonical_url,owner_org,linked_source_id,country_code,languages,tags,about,verifier_status,review_status) values
   ('SEBP: YouTube','youtube','https://yt.example/sebp','sebp','SEBP',(select id from public.sources),'GB','{en}','{Policing}','Talks on research evidence for policing.','passed','approved'),
   ('ДДУВС','podcast','https://pod.example/ua','ua','ДДУВС',null,'UA','{uk}','{}','A police university podcast in Ukrainian.','passed','approved'),
   ('Waiting','podcast','https://pod.example/w','w','W',null,'GB','{en}','{}','A channel that nobody has approved yet.','unchecked','pending'),
   ('Broken','podcast','https://pod.example/b','b','B org',null,'GB','{en}','{}','too short','passed','approved');
  insert into staging.candidate_episodes(channel_candidate_id,kind,title,url,canonical_url,player,player_id,audio_url,published_on,summary,topics,people,related_record_ids,verifier_status,review_status) values
   (1,'video','Patrol in hot spots','https://yt.example/1','1','youtube','abcdefghijk',null,'2026-11-01','A talk about where patrols make the most difference.','{Hot spots policing}','{Ada Lovelace}','{R1,R-none}','passed','approved'),
   (2,'audio','Подкаст','https://pod.example/ua/1','2','audio',null,'https://cdn.example/1.mp3','2026-12-01',null,'{Domestic abuse}','{}','{}','passed','approved'),
   (1,'video','Bad id','https://yt.example/2','3','youtube','short',null,null,null,'{}','{}','{}','passed','approved'),
   (1,'video','Unchecked','https://yt.example/3','4','youtube','abcdefghijz',null,null,null,'{}','{}','{}','unchecked','pending')`);
 return db;
}

test('channels and audio: publish, search, hide and access',async t=>{
 const db=await fixture();t.after(()=>db.close());
 const media=async(...a)=>(await one(db,`select public.explore_media($1,$2,$3,$4,$5,$6) r`,[a[0]??'',a[1]??[],a[2]??'',a[3]??'',a[4]??'',a[5]??''])).r;
 await t.test('only checked and approved rows publish; a broken row is skipped with its reason',async()=>{
  assert.deepEqual((await one(db,`select staging.media_publish() r`)).r,{channels:2,episodes:2,skipped:2});
  assert.match((await one(db,`select publish_error e from staging.candidate_episodes where canonical_url='3'`)).e,/media_player_valid/);
  assert.equal((await one(db,`select publish_error e from staging.candidate_channels where canonical_url='b'`)).e.length>10,true);
  assert.deepEqual((await one(db,`select staging.media_publish() r`)).r,{channels:0,episodes:0,skipped:2},'a second run republishes nothing');
 });
 await t.test('page addresses keep accented letters and fall back to the owner for other scripts',async()=>{
  const slug=async(...a)=>(await one(db,`select staging.media_slug($1,$2,'podcast-9') s`,a)).s;
  assert.equal(await slug('Fundación Paz Ciudadana','x'),'fundacion-paz-ciudadana');
  assert.equal(await slug('ДДУВС — YouTube Канал','Dnipro State University'),'dnipro-state-university');
  assert.equal(await slug('ДДУВС','ДДУВС'),'podcast-9');
 });
 await t.test('search finds people, summary words, topics from the planner, and filters',async()=>{
  assert.equal((await media()).items[0].title,'Подкаст','newest first with no query');
  assert.equal((await media('lovelace')).total,1);assert.equal((await media('patrols')).total,1);
  assert.equal((await media('dv',['Domestic abuse'])).items[0].title,'Подкаст');
  assert.equal((await media('zebra')).total,0);
  const v=await media('',[],'video');assert.equal(v.total,1);assert.deepEqual(v.facets.kinds,{video:1,audio:1});
  assert.deepEqual(v.items[0].related.map(r=>r.id),['R1'],'unknown record ids are dropped');
  assert.equal((await media('',[],'','','uk')).total,1);
 });
 await t.test('a channel tag that no episode carries shows the channel episodes; an episode topic stays exact',async()=>{
  assert.deepEqual((await media('',[],'','Policing')).items.map(i=>i.title),['Patrol in hot spots']);
  assert.equal((await media('',[],'','Domestic abuse')).total,1);assert.equal((await media('',[],'','Nothing')).total,0);
 });
 await t.test('renaming a channel updates episode search without hiding a waiting episode edit',async()=>{
  await db.exec(`update staging.candidate_episodes set summary='A talk about where foot patrols make the most difference.' where canonical_url='1'`);
  await db.exec(`update staging.candidate_channels set name='Quokka talks' where canonical_url='sebp'`);
  assert.deepEqual((await one(db,`select staging.media_publish() r`)).r,{channels:1,episodes:1,skipped:2});
  assert.equal((await media('quokka')).total,1);assert.equal((await media('foot')).total,1);
 });
 await t.test('an edit republishes; a hidden row stays hidden',async()=>{
  await db.exec(`update staging.candidate_episodes set title='Patrol in crime hot spots' where canonical_url='1'`);
  assert.equal((await one(db,`select staging.media_publish() r`)).r.episodes,1);
  assert.equal((await media('crime')).total,1);
  await db.exec(`update public.media_episodes set status='hidden' where title like 'Patrol%';update staging.candidate_episodes set title='Again' where canonical_url='1'`);
  await one(db,`select staging.media_publish() r`);
  assert.equal((await media()).total,1);
  await db.exec(`update public.media_episodes set status='published'`);
 });
 await t.test('visitors read published rows only and cannot write or see staging',async()=>{
  await db.exec(`update public.media_channels set status='hidden' where platform='podcast';set role anon`);
  try{
   assert.equal((await media()).total,1,'episodes of a hidden channel are hidden');
   const c=(await one(db,`select public.explore_media_channels() r`)).r.items;
   assert.equal(c.length,1);assert.equal(c[0].slug,'sebp-youtube');assert.equal(c[0].sourceSlug,'sebp');assert.equal(c[0].episodes,1);
   await assert.rejects(db.query(`select * from staging.candidate_episodes`));
   await assert.rejects(db.query(`update public.media_episodes set title='x'`));
   await assert.rejects(db.query(`select staging.media_publish()`));
  }finally{await db.exec('reset role');}
 });
});
