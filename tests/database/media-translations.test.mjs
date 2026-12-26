import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';

const one='00000000-0000-4000-8000-000000000051',two='00000000-0000-4000-8000-000000000052';
const sessions={[one]:'00000000-0000-4000-8000-000000000061',[two]:'00000000-0000-4000-8000-000000000062'};

test('French and Spanish translation of video and podcast text',async t=>{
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
 const q=async(sql,p=[])=>(await db.query(sql,p)).rows;
 const anon=async(sql)=>{await db.exec('begin;set local role anon;');try{return await db.query(sql);}finally{await db.exec('rollback');}};
 const settings=(await q('select queue_enabled,translate_enabled,apply_enabled from staging.mediatr_settings'))[0];
 assert.deepEqual(Object.values(settings),[false,false,false],'starts switched off');
 assert.equal((await q('select staging.mediatr_queue() n'))[0].n,2,'published items only');
 assert.equal((await q('select staging.mediatr_queue() n'))[0].n,0);
 const rows=await q('select episode_id id,language from staging.mediatr_items order by language');
 const [en,es]=rows.map(r=>Number(r.id));
 const answer=(id,out)=>q("update staging.mediatr_items set status='answered',attempts=1,output=$2 where episode_id=$1",[id,JSON.stringify(out)]);
 await q('update staging.mediatr_settings set sample_one_in=1000000000');
 await answer(en,{fr_title:'Exposé sur la patrouille',fr_summary:'Un exposé servant uniquement à tester cette fonction.',es_title:'Charla sobre patrulla',es_summary:'Una charla usada solo para probar esta función.'});
 await answer(es,{fr_title:'Une discussion',fr_summary:'Trop court',es_title:'Charla',es_summary:'Una charla usada solo para probar esta función.'});
 assert.equal((await q('select staging.mediatr_parse() n'))[0].n,2);
 assert.equal((await q('select staging.mediatr_apply(10) n'))[0].n,1,'a flagged translation waits for the checker');
 const seen=async(id,lang)=>(await q('select public.explore_media_translations($1,$2) r',[[id],lang]))[0].r[id];
 assert.equal((await seen(en,'fr')).title,'Exposé sur la patrouille');
 assert.equal(await seen(es,'fr'),undefined);
 await q("update staging.mediatr_items set verify_status='answered',verify_output=$2 where episode_id=$1",[es,JSON.stringify({ok:false,note:'short',fr_title:'Une discussion',fr_summary:'Une discussion servant uniquement à tester cette fonction.',es_title:'Charla',es_summary:'Una charla usada solo para probar esta función.'})]);
 await q('select staging.mediatr_parse()');await q('select staging.mediatr_apply(10)');
 assert.match((await seen(es,'fr')).summary,/uniquement/);
 assert.equal((await seen(es,'es')).title,null,'a Spanish title is not translated into Spanish');
 assert.deepEqual((await q('select public.explore_media_languages() r'))[0].r.items.map(i=>i.language),['es','fr']);
 await q("update public.media_episodes set summary='A rewritten summary for the same talk.' where id=$1",[en]);
 assert.equal(await seen(en,'fr'),undefined,'edited text shows in English again');
 assert.equal((await q('select staging.mediatr_queue() n'))[0].n,1,'and is queued again');
 const params=(await q("select staging.mediatr_params('translate','x') a, staging.mediatr_params('verify','x','{}') b"))[0];
 assert.equal(params.a.model,'claude-haiku-5-5');assert.equal(params.b.output_config.format.schema.required.length,6);
 await assert.rejects(anon('select staging.mediatr_tick() r'),/permission denied/);

});
