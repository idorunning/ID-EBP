import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';
import {researchSearchBody} from '../../backend/research.mjs';

export async function searchFixture(){
 const db=new PGlite();await db.waitReady;
 await db.exec(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create schema private;create schema staging;grant usage on schema private,public to service_role;grant usage on schema public to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;`);
 for(const file of ['20261024020000_research_catalogue.sql','20261024020430_topic_hybrid_search.sql','20261024022002_improve_search_relevance.sql','20261024023325_refine_search_catalogue_text.sql','20261109011839_research_advanced_filters.sql','20261214040000_research_title_translations.sql','20261214050000_research_title_site_languages.sql','20261225121500_research_summary_translations.sql','20261225160327_study_type_filter.sql','20261225232218_faster_research_search.sql']){
 if(file.includes('faster_research_search'))await db.exec("do $$ begin execute replace(pg_get_functiondef('public.search_research_v2(text,text[],integer,text,jsonb,extensions.vector,boolean)'::regprocedure),'public.search_research_v2(','public.search_research_before('); end $$");
 await db.exec(await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'));
 }
 const fixtures=[
 ['da','Domestic violence prevention','Programmes to reduce repeated assaults.',['domestic abuse'],'alpha'],
 ['ipv','Intimate partner violence','Evaluation of an intervention to reduce abuse.',['partner violence'],'alpha'],
 ['control','Coercive control','Patterns of coercive and controlling behaviour.',[],'beta'],
 ['burglary','Housebreaking prevention','Preventing repeat residential burglary using target hardening.',[],'alpha'],
 ['burglary2','Burglary of commercial premises','Security at business premises.',[],'beta'],
 ['robbery','Street robbery','Armed robbery and muggings.',[],'alpha'],
 ['unrelated','Domestic cats','Veterinary care for pets.',[],'beta'],
 ['boilerplate','Survey methodology','Stage 2 inventory record: this research/resource was identified from a publicly accessible source page. Item-level review has not yet been performed.',[],'beta'],
 ['author','Analysis of witness recall','Cognitive interview methods.',[],'alpha'],
 ['meaning','Protecting former partners from recurrent assaults','Reducing repeated harm in abusive relationships.',[],'alpha']
 ];
 for(const [id,title,summary,tags,source] of fixtures)await db.query('insert into public.research_records(id,source,source_slug,title,url,summary,tags,authors) values($1,$2,$2,$3,$4,$5,$6,$7)',[id,source,title,'https://fixture.test/'+id,summary,tags,id==='author'?'Alice Smith':'']);
 return db;
}
function args(query,other={}){const p=new URLSearchParams({q:query,...other});return researchSearchBody(p).body;}
async function search(db,query,other={},embedding=null,name='search_research_v2'){const b=args(query,other);return (await db.query('select public.'+name+'($1,$2,$3,$4,$5,$6,$7) as result',[b.q,b.selected_tags,b.page_number,b.source_filter,JSON.stringify(b.search_plan),embedding?JSON.stringify(embedding):null,b.exact_match])).rows[0].result;}

test('topic and meaning search retrieves expected records while retaining boundaries and access controls',async t=>{
 const db=await searchFixture();t.after(()=>db.close());
 await t.test('DA, DV, domestic and full phrases share direct results',async()=>{
 const expected=(await search(db,'domestic abuse')).results.map(r=>r.id).sort();assert.ok(expected.includes('da'));assert.ok(expected.includes('ipv'));assert.ok(expected.includes('control'));
 for(const q of ['DA','DV','domestic','domestic violence','domestic viiolence'])assert.deepEqual((await search(db,q)).results.map(r=>r.id).sort(),expected,q);
 assert.ok(!expected.includes('burglary'));assert.ok(!expected.includes('unrelated'));
 });
 await t.test('burglary variants find housebreaking and never silently become robbery',async()=>{
 for(const q of ['burglary','burgulary','burglaries']){const ids=(await search(db,q)).results.map(r=>r.id);assert.ok(ids.includes('burglary'));assert.ok(ids.includes('burglary2'));assert.ok(!ids.includes('robbery'));}
 const ids=(await search(db,'domestic burglary')).results.map(r=>r.id);assert.deepEqual(ids,['burglary']);
 });
 await t.test('questions preserve topic and rank intervention evidence',async()=>{
 const result=await search(db,'how to reduce domestic violence');assert.ok(result.results.slice(0,2).some(r=>r.id==='da'));assert.ok(result.results.every(r=>!['burglary','robbery'].includes(r.id)));
 });
 await t.test('tags use shared topics, source filters remain strict and authors remain searchable',async()=>{
 assert.equal((await search(db,'',{tag:'DA',source:'beta'})).results[0].id,'control');
 assert.deepEqual((await search(db,'Alice Smith')).results.map(r=>r.id),['author']);
 });
 await t.test('literal mode does not expand abbreviations or quoted phrases',async()=>{
 assert.equal((await search(db,'DA',{exact:'1'})).total,0);
 assert.deepEqual((await search(db,'"domestic violence"')).results.map(r=>r.id),['da']);
 assert.equal((await search(db,'inventory record')).total,0);
 });
 await t.test('sparse acronym records match their subject without matching unrelated words',async()=>{
 await db.query("insert into public.research_records(id,source,source_slug,title,url,summary) values ('acronym-ipv','alpha','alpha','Responding to IPV','https://fixture.test/ipv','Public repository metadata entry. Eligibility and the underlying publication have not been verified.'),('acronym-da','alpha','alpha','DA Matters: Police responders training initial report','https://fixture.test/da','Publisher-listed resource. Metadata recorded for discovery; independent evidence appraisal pending.'),('data','alpha','alpha','Data analysis','https://fixture.test/data','')");
 const ids=(await search(db,'domestic')).results.map(r=>r.id);assert.ok(ids.includes('acronym-ipv'));assert.ok(ids.includes('acronym-da'));assert.ok(!ids.includes('data'));
 const indexed=(await db.query("select embedding_text from public.research_search_documents where record_id in ('acronym-ipv','acronym-da')")).rows;
 assert.ok(indexed.every(r=>!r.embedding_text.includes('Metadata recorded')&&!r.embedding_text.includes('metadata entry')));
 });
 await t.test('meaning results are genuine stored vectors and cannot bypass filters',async()=>{
 const vector=Array(384).fill(0);vector[0]=1;
 await db.query("update public.research_search_documents set embedding=$1,embedding_model='@cf/baai/bge-small-en-v1.5:cls:v1' where record_id='meaning'",[JSON.stringify(vector)]);
 const result=await search(db,'protect people after separation',{},vector);assert.ok(result.results.some(r=>r.id==='meaning'&&r.match_type==='meaning'));
 assert.equal((await search(db,'protect people after separation',{source:'beta'},vector)).total,0);
 assert.equal((await search(db,'domestic burglary',{},vector)).results.some(r=>r.id==='meaning'),false);
 });
 await t.test('editing metadata invalidates vectors and stale jobs cannot overwrite new text',async()=>{
 const jobs=(await db.query('select public.research_index_take(1) as b')).rows[0].b.jobs;assert.equal(jobs.length,1);const j=jobs[0];
 await db.query('update public.research_records set title=title||$1 where id=$2',[' updated',j.id]);
 const vector=Array(384).fill(0);vector[0]=1;
 const done=(await db.query('select public.research_index_complete($1) as b',[JSON.stringify([{...j,embedding:vector}])])).rows[0].b;assert.equal(done.completed,0);
 });
 await t.test('anonymous users can search but cannot mutate records, index or jobs',async()=>{
 await db.exec('set role anon');assert.ok((await search(db,'DA')).total>0);
 for(const q of ["delete from public.research_search_documents","select public.research_index_take(1)","select public.research_reindex('',1)","select * from private.research_index_jobs"])await assert.rejects(db.query(q),{code:'42501'});
 await db.exec('reset role');
 });
 await t.test('pagination is complete, deterministic and clamps out-of-range pages',async()=>{
 for(let i=0;i<43;i++)await db.query("insert into public.research_records(id,source,source_slug,title,url) values($1,'pages','pages','Burglary test','https://fixture.test/pages')",['page'+String(i).padStart(3,'0')]);
 const ids=[];for(let i=1;i<=3;i++)ids.push(...(await search(db,'burglary',{source:'pages',page:String(i)})).results.map(r=>r.id));assert.equal(new Set(ids).size,43);assert.equal((await search(db,'burglary',{source:'pages',page:'99'})).page,3);
 });
 await t.test('publication years restrict all result tiers and keep unknown dates explicit',async()=>{
 const fixtures=[['year-old','2009'],['year-start','2010-01-02'],['year-end','Published 2020'],['year-new','2021'],['year-unknown','Not recorded'],['year-number','120100']];
 for(const [id,publication] of fixtures)await db.query("insert into public.research_records(id,source,source_slug,title,url,publication) values($1,'year fixtures','year-fixtures','Burglary prevention','https://fixture.test/year',$2)",[id,publication]);
 assert.equal((await search(db,'burglary',{source:'year-fixtures'})).total,6);
 assert.deepEqual((await search(db,'burglary',{source:'year-fixtures',yearFrom:'2010',yearTo:'2020'})).results.map(r=>r.id).sort(),['year-end','year-start']);
 assert.deepEqual((await search(db,'',{source:'year-fixtures',yearTo:'2009'})).results.map(r=>r.id),['year-old']);
 assert.deepEqual((await search(db,'',{source:'year-fixtures',yearFrom:'2021'})).results.map(r=>r.id),['year-new']);
 const vector=Array(384).fill(0);vector[0]=1;
 await db.query("update public.research_search_documents set embedding=$1,embedding_model='@cf/baai/bge-small-en-v1.5:cls:v1' where record_id like 'year-%'",[JSON.stringify(vector)]);
 const semantic=await search(db,'protect homes',{source:'year-fixtures',yearFrom:'2010',yearTo:'2020'},vector);
 assert.deepEqual(semantic.results.map(r=>r.id).sort(),['year-end','year-start']);
 assert.ok(semantic.results.every(r=>r.match_type==='meaning'));
 await db.exec('set role anon');
 const filters=(await db.query('select public.research_filters() as result')).rows[0].result;
 assert.equal(filters.years.min,2009);assert.equal(filters.years.max,2021);assert.ok(filters.years.unknownCount>0);
 assert.equal(filters.sources.find(s=>s.id==='year-fixtures').count,6);
 await assert.rejects(db.query("select public.search_research_v2(search_plan => '{\"filters\":{\"yearFrom\":2025,\"yearTo\":2020}}')"),/Invalid year range/);
 await assert.rejects(db.query("select public.search_research_v2(search_plan => '{\"filters\":{\"yearFrom\":\"no\"}}')"),/Invalid start year/);
 await db.exec('reset role');
 });
 await t.test('study type filter returns only labelled records of that type and rejects unknown types',async()=>{
 for(const [id,type] of [['st-trial','randomised-trial'],['st-review','systematic-review'],['st-none',null]])await db.query("insert into public.research_records(id,source,source_slug,title,url,study_type) values($1,'types','types','Burglary prevention','https://fixture.test/types',$2)",[id,type]);
 await db.exec('set role anon');
 const trials=await search(db,'burglary',{source:'types',studyType:'randomised-trial'});
 assert.deepEqual(trials.results.map(r=>r.id),['st-trial']);assert.equal(trials.results[0].study_type,'randomised-trial');
 assert.deepEqual((await search(db,'',{studyType:'systematic-review'})).results.map(r=>r.id),['st-review']);
 assert.equal((await search(db,'burglary',{source:'types'})).total,3);
 assert.deepEqual((await db.query('select public.research_filters() as result')).rows[0].result.studyTypes,{'randomised-trial':1,'systematic-review':1});
 await assert.rejects(db.query("select public.search_research_v2(search_plan => '{\"filters\":{\"studyType\":\"other\"}}')"),/Invalid study type/);
 await db.exec('reset role');
 await assert.rejects(db.query("update public.research_records set study_type='trial' where id='st-none'"),/study_type_check/);
 });
 await t.test('database keyword suggestions match word prefixes and rank labels',async()=>{
 await db.query("update public.research_records set tags=array['randomised experiment','domestic abuse','other domestic violence'] where id='da'");
 const tags=(await db.query("select public.research_tags('dom') as result")).rows[0].result;
 assert.equal(tags[0].tag,'domestic abuse');assert.ok(tags.some(t=>t.tag==='other domestic violence'));assert.ok(!tags.some(t=>t.tag==='randomised experiment'));
 });
 await t.test('indexed search returns exactly what the full scan it replaced returned',async()=>{
 const words=['burglary','domestic abuse','police','robbery','survey','patrol','community','prevention','hot spots','training'];
 for(let i=0;i<240;i++){
 const title=[words[i%10],words[(i*7+3)%10],i%3?'evaluation':'in practice'].join(' ');
 const vector=Array.from({length:384},(_,n)=>n===i%10?1:n===(i*7+3)%10?0.6:((i*31+n*17)%13)/200);
 await db.query("insert into public.research_records(id,source,source_slug,title,title_en,url,summary,tags,publication,study_type) values($1,'parity','parity',$2,$3,'https://fixture.test/p',$4,$5,$6,$7)",['parity'+i,title,i%4?null:title+' (English)','Reducing '+words[(i*3)%10]+' through '+words[(i*5+1)%10],[i%2?'Police':'police',words[(i*3)%10]],String(2000+i%25),i%5?null:'evaluation']);
 if(i%9)await db.query("update public.research_search_documents set embedding=$1,embedding_model='@cf/baai/bge-small-en-v1.5:cls:v1' where record_id=$2",[JSON.stringify(vector),'parity'+i]);
 }
 const near=n=>Array.from({length:384},(_,k)=>k===n?1:0.01);
 const cases=[['',{}],['',{page:'3'}],['',{page:'9999'}],['',{tag:'POLICE'}],['',{tag:'domestic abuse',source:'parity'}],['',{studyType:'evaluation',yearFrom:'2010'}],['police',{},near(2)],['police',{page:'4'},near(2)],['police',{}],['patrol training',{},near(5)],['domestic abuse',{},near(1)],['domestic abuse',{page:'2'},near(1)],['how to reduce burglary',{},near(0)],['domestic burglary',{},near(0)],['burglary',{tag:'police',yearTo:'2015'},near(0)],['patroll',{}],['comunity',{},near(6)],['police',{exact:'1'}],['police',{exact:'1',tag:'police'}],['the',{},near(4)],['nothing matches this',{},null],['hot spots',{studyType:'evaluation'},near(8)]];
 for(const [q,other,vector=null] of cases)assert.deepEqual(await search(db,q,other,vector),await search(db,q,other,vector,'search_research_before'),JSON.stringify([q,other]));
 });
});
test('multilingual vectors are filled in beside the current ones and cleared when the wording changes',async t=>{
 const db=await searchFixture();t.after(()=>db.close());
 await db.query("insert into public.research_records(id,source,source_slug,title,url,summary,authors,tags) values('m3','alpha','alpha','Patrol and burglary','https://fixture.test/m3','','','{}')");
 await db.exec(await readFile(new URL('../../supabase/migrations/20261230100000_multilingual_search_backfill.sql',import.meta.url),'utf8'));
 await db.exec('set role service_role');
 const take=async()=>(await db.query('select public.research_multilingual_take(32) b')).rows[0].b.jobs;
 const job=(await take()).find(j=>j.id==='m3');
 const done=async j=>(await db.query('select public.research_multilingual_complete($1) b',[JSON.stringify([{...j,embedding:Array(1024).fill(0.001)}])])).rows[0].b.completed;
 assert.equal(await done({...job,hash:'old'}),0);assert.equal(await done(job),1);
 assert.ok(!(await take()).some(j=>j.id==='m3'));
 await db.exec('reset role');
 await db.exec("update public.research_records set title='Patrol and robbery' where id='m3'");
 assert.equal((await db.query("select embedding_m3 from public.research_search_documents where record_id='m3'")).rows[0].embedding_m3,null);
 await db.exec('set role anon');await assert.rejects(db.query('select public.research_multilingual_take(1)'),{code:'42501'});
});
