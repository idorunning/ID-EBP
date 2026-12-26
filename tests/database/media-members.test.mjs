import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';

const one='00000000-0000-4000-8000-000000000051',two='00000000-0000-4000-8000-000000000052';
const sessions={[one]:'00000000-0000-4000-8000-000000000061',[two]:'00000000-0000-4000-8000-000000000062'};

test('saved videos, tags, share counts, videos sent in and translations',async t=>{
 const db=new PGlite();await db.waitReady;t.after(()=>db.close());
 await db.exec(`
 create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false,created_at timestamptz default now(),last_sign_in_at timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,not_after timestamptz);
 grant usage on schema public,auth to anon,authenticated,service_role;grant select on auth.users,auth.sessions to service_role;
 create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
 alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`);
 const folder=new URL('../../supabase/migrations/',import.meta.url);
 for(const file of (await readdir(folder)).filter(f=>f.endsWith('.sql')).sort())
  await db.exec('begin;\n'+await readFile(new URL(file,folder),'utf8')+'\ncommit;');
 await db.exec(await readFile(new URL('../../supabase/seed.sql',import.meta.url),'utf8'));
 await db.exec(`insert into auth.users(id,email,email_confirmed_at) values ('${one}','one@example.org',now()),('${two}','two@example.org',now());
  insert into auth.sessions(id,user_id) values ('${sessions[one]}','${one}'),('${sessions[two]}','${two}');
  insert into public.media_channels(slug,name,platform,url,owner_name,about) values ('fixture-channel','Fixture channel','youtube','https://www.youtube.com/@fixture','Fixture owner','Talks used only to test this feature.');
  insert into public.media_episodes(channel_id,kind,title,title_en,url,player,player_id,language,summary,status) select c.id,'video',x.title,x.en,x.url,'youtube',x.pid,x.lang,'A talk used only to test this feature.',x.status
   from public.media_channels c,(values ('Patrol talk',null,'https://yt.example/a','aaaaaaaaaaa','en','published'),('Charla','A chat','https://yt.example/b','bbbbbbbbbbb','es','published'),('Hidden talk',null,'https://yt.example/c','ccccccccccc','en','hidden')) x(title,en,url,pid,lang,status) where c.slug='fixture-channel';`);
 const ids=Object.fromEntries((await db.query("select player_id,id from public.media_episodes")).rows.map(r=>[r.player_id[0],Number(r.id)]));
 // Every call runs as the website's own database role, so a missing grant fails here.
 const rpc=async(action,body={},actor=null)=>{await db.exec('begin;set local role service_role;');
  try{const r=(await db.query("select public.directory_api($1,$2::jsonb,$3,$4,'aal1') r",[action,JSON.stringify(body),actor,sessions[actor]||null])).rows[0].r;await db.exec('commit');return r;}catch(e){await db.exec('rollback');throw e;}};
 const anon=async(sql,params=[])=>{await db.exec('begin;set local role anon;');try{return (await db.query(sql,params)).rows[0]?.r;}finally{await db.exec('rollback');}};
 const item=id=>anon('select public.explore_media_episode($1) r',[id]);

 await t.test('saving belongs to the signed-in member and only to published items',async()=>{
  await assert.rejects(rpc('media_save',{id:ids.a}),/Sign in required/);
  assert.deepEqual(await rpc('media_save',{id:ids.a},one),{id:ids.a,saved:true});await rpc('media_save',{id:ids.b},one);await rpc('media_save',{id:ids.a},one);
  await assert.rejects(rpc('media_save',{id:ids.c},one),/Item not found/);
  assert.deepEqual((await rpc('media_mine',{},one)).saved.sort(),[ids.a,ids.b].sort());assert.deepEqual((await rpc('media_mine',{},two)).saved,[]);
  await rpc('media_unsave',{id:ids.b},one);assert.deepEqual((await rpc('media_mine',{},one)).saved,[ids.a]);
 });
 await t.test('tags come from the site list, are capped, and show without a name',async()=>{
  const labels=(await rpc('media_mine',{},one)).topics;assert.ok(labels.length>=6);
  await assert.rejects(rpc('media_tag',{id:ids.a,topics:['My own words']},one),/Unknown topic/);
  await assert.rejects(rpc('media_tag',{id:ids.a,topics:labels.slice(0,6)},one),/Invalid topics/);
  await rpc('media_tag',{id:ids.a,topics:[labels[0],labels[1]]},one);
  assert.deepEqual((await rpc('media_tag',{id:ids.a,topics:[labels[1]]},two)).memberTopics,[labels[1],labels[0]],'most used first');
  await rpc('media_tag',{id:ids.a,topics:[]},one);
  const shown=await item(ids.a);assert.deepEqual(shown.memberTopics,[labels[1]]);assert.ok(!JSON.stringify(shown).includes(two));
  assert.deepEqual((await rpc('media_mine',{},two)).tags,{[ids.a]:[labels[1]]});
 });
 await t.test('shares are counted for anyone and never touch the item itself',async()=>{
  const before=(await db.query('select updated_at::text u from public.media_episodes where id=$1',[ids.a])).rows[0].u;
  await rpc('media_share',{id:ids.a});assert.deepEqual(await rpc('media_share',{id:ids.a}),{id:ids.a,shares:2});
  await assert.rejects(rpc('media_share',{id:ids.c}),/Item not found/);
  assert.equal((await item(ids.a)).shares,2);assert.equal((await item(ids.b)).shares,0);
  assert.equal((await db.query('select updated_at::text u from public.media_episodes where id=$1',[ids.a])).rows[0].u,before);
  await assert.rejects(anon("insert into public.media_episode_stats(episode_id,shares) values($1,99) returning 1 r",[ids.b]),/permission denied/);
 });
 await t.test('a video sent in waits for checking, and one already listed says so',async()=>{
  const sent={videoId:'ddddddddddd',title:'Our new talk',channel:'Our police college',channelUrl:'https://www.youtube.com/@college'};
  assert.deepEqual(await rpc('media_submit',sent,one),{state:'waiting'});
  await assert.rejects(rpc('media_submit',sent,two),{code:'23505'});
  assert.deepEqual(await rpc('media_submit',{...sent,videoId:'aaaaaaaaaaa'},one),{state:'listed',episodeId:ids.a});
  await assert.rejects(rpc('media_submit',{...sent,videoId:'ccccccccccc'},one),{code:'23505'},'a removed item is not brought back or explained');
  await assert.rejects(rpc('media_submit',{...sent,videoId:'eeeeeeeeeee',channelUrl:'https://evil.example/'},one),/channel_url/);
  const [mine]=(await rpc('media_mine',{},one)).submissions;assert.equal(mine.state,'waiting');assert.deepEqual((await rpc('media_mine',{},two)).submissions,[]);
  await db.query("update staging.media_submissions set state='listed',episode_id=$1 where id=$2",[ids.b,mine.id]);
  assert.equal((await rpc('media_mine',{},one)).submissions[0].episodeId,ids.b);
  await db.exec("insert into staging.media_submissions(user_id,player_id,title,channel_name) select '"+two+"',lpad(n::text,11,'x'),'Talk','College' from generate_series(1,10) n");
  await assert.rejects(rpc('media_submit',{...sent,videoId:'fffffffffff'},two),/rate_limited/);
 });
 await t.test('a translation shows only while the text it came from is unchanged',async()=>{
  await db.query("insert into public.media_translations(episode_id,language,title,summary,source_md5,model) select id,'fr','Une discussion','Un exposé utilisé pour ce test.',public.media_text_md5(title,title_en,summary),'fixture' from public.media_episodes where id=$1",[ids.b]);
  const read=()=>anon("select public.explore_media_translations($1,'fr') r",[[ids.a,ids.b]]);
  assert.deepEqual(await read(),{[ids.b]:{title:'Une discussion',summary:'Un exposé utilisé pour ce test.'}});
  assert.deepEqual(await anon('select public.explore_media_languages() r'),{items:[{language:'fr',n:1}]});
  await db.query("update public.media_episodes set title_en='A longer chat' where id=$1",[ids.b]);assert.deepEqual(await read(),{});
 });
 await t.test('a list of items keeps the order asked for and leaves out hidden ones',async()=>{
  assert.deepEqual((await anon('select public.explore_media_items($1) r',[[ids.b,ids.c,ids.a]])).items.map(e=>e.id),[ids.b,ids.a]);
 });
 await t.test('members can download all of it; nobody else can read it; deleting the account removes it',async()=>{
  const copy=await rpc('account_export',{},one);assert.ok(copy.profile&&copy.savedSources);assert.equal(copy.savedVideosAndPodcasts[0].title,'Patrol talk');assert.equal(copy.videosSentIn.length,1);
  assert.equal((await rpc('account_export',{},two)).videoAndPodcastTags.length,1);
  for(const table of ['private.saved_media','private.media_tags','staging.media_submissions'])await assert.rejects(anon(`select count(*) r from ${table}`),/permission denied/);
  await assert.rejects(anon(`select private.media_submission_list('${one}') r`),/permission denied/);
  await db.query('delete from private.member_profiles where user_id=$1',[two]);await db.query('delete from auth.users where id=$1',[two]);
  assert.deepEqual((await item(ids.a)).memberTopics,[],'a deleted member’s tag goes too');
 });
 await t.test('older actions still work through the new function',async()=>{assert.ok((await rpc('community')).sources);await assert.rejects(rpc('media_mine',{},two),/member required/i);});
});
