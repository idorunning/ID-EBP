import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';
import {readSnapshot,overview,breakdown,recordQuery} from '../../public/site-data-model.js';

const sql=await readFile(new URL('../../supabase/migrations/20261226150000_site_data_page.sql',import.meta.url),'utf8');
const current=await readFile(new URL('../../supabase/migrations/20261226160000_site_data_current_translations.sql',import.meta.url),'utf8');
test('site figures count only what the public can see, match the record lists and refuse bad choices',async t=>{
 const db=new PGlite();await db.waitReady;t.after(()=>db.close());
 // The production tables these functions read, reduced to the columns they use.
 await db.exec(`create role anon nologin;create role authenticated nologin;create schema private;
  create table public.research_records(id text primary key,source_slug text,title text,url text,authors text,publication text,summary text,tags text[],doi text,year int,kind_std text,access_std text,language text,title_en text,title_en_source text,title_translations jsonb,study_type text);
  create table public.research_summary_translations(record_id text primary key,source_md5 text,fr text,es text,checked_by text);
  create table public.sources(id text,slug text,name text,website_url text,country_code text,kinds text[],research_languages text[],status text);
  create table public.media_channels(id bigint,slug text,name text,platform text,url text,owner_name text,country_code text,languages text[],topics text[],status text);
  create table public.media_episodes(id bigint,channel_id bigint,kind text,title text,title_en text,url text,player text,published_on date,duration_seconds int,language text,country_code text,summary text,topics text[],people text[],status text);
  create table public.events(id bigint,country_code text);create table public.research_practice(id bigint,country_code text);
  create function public.research_lower_tags(tags text[]) returns text[] language sql immutable as $$select array(select lower(t) from unnest(tags) t)$$;
  insert into public.sources values('1','kr','A Korean journal','https://x.example','KR','{university}','{ko}','published'),('2','uk','A UK force','https://y.example','GB','{government}','{en}','published'),('3','secret','Not published','https://z.example','FR','{}','{}','pending');
  insert into public.research_records values
   ('a','kr','한국 연구','https://a.example','Kim','Journal','one two three','{Fraud,Drugs}','10.1/a',2020,'journal-article','open','ko','A Korean study',null,'{"fr":"Une étude","es":"Un estudio"}',null),
   ('b','uk','A UK report','https://b.example',null,null,null,'{Policing}',null,2021,'report',null,'en',null,null,null,'evaluation'),
   ('c',null,'No year','https://c.example',null,null,'Public repository metadata entry. x','{}',null,null,null,null,null,null,null,null,null),
   ('hidden','uk','Hidden record','https://h.example',null,null,'text','{Fraud}',null,2021,'not-research',null,'en',null,null,null,null);
  insert into public.research_summary_translations values('a',md5('one two three'),'un deux trois quatre','uno dos',null),('b','out of date','vieux','viejo',null);
  insert into public.media_channels values(1,'show','A show','podcast','https://s.example',null,'GB','{en}','{}','published'),(2,'off','Withdrawn','podcast','https://o.example',null,'GB','{en}','{}','removed');
  insert into public.media_episodes values(1,1,'audio','One',null,'https://e.example','audio','2025-01-02',7200,'en',null,'five words are in here','{Fraud}','{A}','published'),(2,1,'audio','Draft',null,'https://e.example','audio','2025-01-02',7200,'en',null,null,'{}','{}','candidate'),(3,2,'audio','Off',null,'https://e.example','audio','2025-01-02',7200,'en',null,null,'{}','{}','published');`);
 await db.exec(sql);await db.exec(current);await db.exec('select private.refresh_site_data()');
 await db.exec('grant select on public.research_records,public.research_summary_translations,public.sources to anon;set role anon');
 const raw=(await db.query('select public.site_data() d')).rows[0].d,d=readSnapshot(raw),o=overview(d),b=breakdown(d,{});
 assert.equal(o.total,3);assert.equal(o.full.summary,1);assert.equal(o.notEnglish,1);assert.equal(o.noLanguage,1);assert.equal(o.full.bothSummaries,1);assert.deepEqual(o.words,{en:3,fr:4,es:2,media:5});
 assert.equal(d.sources.length,2);assert.equal(o.media.n,1);assert.equal(b.theme[4],1);assert.equal(b.theme[11],1);
 // The copy holds counts and codes only, never record titles, links or ids.
 assert.doesNotMatch(JSON.stringify(raw),/A UK report|Hidden|Not published|Withdrawn|a\.example/);
 assert.equal(raw.history.length,2);
 const list=async f=>(await db.query('select public.site_data_records($1,1) d',[f])).rows[0].d.items.map(r=>r.title);
 // Every count on the page matches the list of records behind it.
 for(const f of [{},{language:'ko'},{language:'none'},{theme:11},{country:'GB'},{source:'uk'},{study:'evaluation'},{kind:'report'},{kind:'journal'},{kind:'other'},{from:2021},{to:2020},{from:'none'},{has:'summary'},{missing:'summary'},{has:'translated'},{missing:'doi'},{has:'open'},{theme:3}]){
  if(f.kind&&!breakdown(d,f).n)continue;
  assert.equal((await list(recordQuery(f))).length,breakdown(d,f).n,JSON.stringify(f));
 }
 assert.deepEqual(await list({}),['A UK report','한국 연구','No year']);
 for(const bad of [{junk:'1'},{has:'nope'},{yearFrom:'1;drop table x'},{language:'x'.repeat(601)}])await assert.rejects(list(bad),JSON.stringify(bad));
 assert.deepEqual(await list({language:"ko' or 'a'='a"}),[]);
 for(const no of ['select private.refresh_site_data()',"update public.site_data_snapshot set data='{}'",'delete from public.site_data_history'])await assert.rejects(db.exec(no),/permission denied/,no);
});
