import test from 'node:test';
import assert from 'node:assert/strict';
import {planSearch,topicSuggestions,SEARCH_TOPICS} from '../public/search-topics.js';
import {searchSources} from '../public/ranking.js';
import {researchSearchBody,handleResearch,runResearchIndex,runMultilingualIndex,authorisedResearchIndex} from '../backend/research.mjs';
import {handleResearchIndexer} from '../backend/research-indexer.mjs';
import {interpretationHtml,researchCard,queryAfterTopicSuggestion} from '../public/research.js';

test('shared dictionary has valid unique topics and reciprocal references to existing subjects',()=>{
 const ids=new Set(SEARCH_TOPICS.map(t=>t.id));assert.equal(ids.size,SEARCH_TOPICS.length);
 for(const t of SEARCH_TOPICS)for(const id of [...(t.includes||[]),...(t.related||[])])assert.ok(ids.has(id));
});
test('abbreviations and spelling errors map to topics without changing author names',()=>{
 for(const q of ['domestic','da','DV','DVA','domestic violence','domestic viiolence'])assert.equal(planSearch(q).topics[0].id,'domestic-abuse');
 for(const q of ['burglary','burgulary','burgalry','housebreaking'])assert.equal(planSearch(q).topics[0].id,'burglary');
 assert.equal(planSearch('Alice Smith').corrected,'alice smith');assert.equal(planSearch('data analysis').topics.length,0);
 assert.equal(planSearch('domestic terrorism').topics.length,0);assert.equal(planSearch('domestic cats').topics.length,0);
 assert.ok(planSearch('intimate relationships').suggestions.length);assert.equal(planSearch('intimate relationships').topics.length,0);
});
test('questions, topic suggestions, quotes and exact mode retain user control',()=>{
 const p=planSearch('How can we reduce domestic violence?');assert.equal(p.topics[0].id,'domestic-abuse');assert.equal(p.intents[0].id,'prevention');assert.deepEqual(p.terms,[]);
 assert.equal(planSearch('DA',{exact:true}).topics.length,0);assert.equal(planSearch('"domestic violence"').exact,true);
 assert.equal(planSearch('burglary OR robbery').exact,true);assert.equal(planSearch('burglary -robbery').exact,true);
 assert.ok(topicSuggestions('DV').some(t=>t.topic==='domestic-abuse'));assert.ok(topicSuggestions('burgu').some(t=>t.topic==='burglary'));
 assert.deepEqual(planSearch('domestic burglary').topics.map(t=>t.id),['residential-burglary']);
});
test('source directory uses the same topics and preserves hard filters',()=>{
 const base={status:'published',name:'Test',about:'',url:'https://fixture.test',owner:'',topics:[],searchTerms:[],communityTags:[],country:'United Kingdom',coverage:['United Kingdom'],types:['University'],content:['Research'],languages:['English'],access:'Free'};
 const sources=[{...base,id:'abuse',about:'Research on intimate partner violence.'},{...base,id:'burglary',about:'Research on domestic burglary.'}];
 assert.deepEqual(searchSources(sources,{query:'DA'}).map(s=>s.id),['abuse']);assert.equal(searchSources(sources,{query:'DA',country:'France'}).length,0);assert.deepEqual(searchSources(sources,{query:'domestic burglary'}).map(s=>s.id),['burglary']);
});
test('choosing a suggested topic retains the question and additional search context',()=>{
 assert.equal(queryAfterTopicSuggestion('how to reduce domestic violence'),'how to reduce domestic violence');
 assert.equal(queryAfterTopicSuggestion('burglary in London'),'burglary in London');
 assert.equal(queryAfterTopicSuggestion('"domestic violence"'),'"domestic violence"');
 assert.equal(queryAfterTopicSuggestion('DA'),'');assert.equal(queryAfterTopicSuggestion('burgu'),'');
});
test('recognised acronym suggestions exclude unrelated substring tags',async()=>{
 const original=global.fetch;global.fetch=async()=>Response.json([{tag:'data'},{tag:'databases'},{tag:'anbragte børn i danmark'}]);
 try{const data=await (await handleResearch(new Request('https://www.id-ebp.org/api/research/tags?q=DA'))).json();
 assert.ok(data.some(t=>t.topic==='domestic-abuse'));assert.ok(!data.some(t=>t.tag==='data'||t.tag==='databases'||t.tag.includes('danmark')));
 }finally{global.fetch=original;}
});
test('partial keywords rank direct labels first and never match the middle of a word',async()=>{
 assert.equal(topicSuggestions('dom')[0].topic,'domestic-abuse');
 assert.ok(!topicSuggestions('dom').some(t=>t.topic==='randomised-trials'));
 assert.equal(topicSuggestions('burgl')[0].topic,'burglary');
 const original=global.fetch;global.fetch=async()=>Response.json([{tag:'randomised experiment'},{tag:'domestic violence courts'},{tag:'domestic abuse'}]);
 try{const data=await (await handleResearch(new Request('https://www.id-ebp.org/api/research/tags?q=dom'))).json();
 assert.equal(data[0].topic,'domestic-abuse');assert.ok(!data.some(t=>t.tag==='randomised experiment'));assert.ok(data.some(t=>t.tag==='domestic violence courts'));
 }finally{global.fetch=original;}
});
test('advanced years are validated before RPC and forwarded without changing query semantics',async()=>{
 const original=global.fetch;const calls=[];global.fetch=async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return Response.json({total:0,results:[]});};
 try{
 for(const query of ['yearFrom=abc','yearFrom=999','yearTo=2101','yearTo=2026x','yearFrom=2025&yearTo=2020','studyType=trial'])assert.equal((await handleResearch(new Request('https://www.id-ebp.org/api/research?'+query))).status,400);
 assert.equal(calls.length,0);
 await handleResearch(new Request('https://www.id-ebp.org/api/research?q=DA&yearFrom=2010&yearTo=2026'));
 assert.deepEqual(calls[0].body.search_plan.filters,{yearFrom:2010,yearTo:2026});
 assert.deepEqual(researchSearchBody(new URLSearchParams('studyType=systematic-review')).body.search_plan.filters,{studyType:'systematic-review',yearFrom:null,yearTo:null});
assert.equal(calls[0].body.q,'DA');
 await handleResearch(new Request('https://www.id-ebp.org/api/research/filters'));
 assert.match(calls[1].url,/\/rpc\/research_filters$/);assert.deepEqual(calls[1].body,{});
 }finally{global.fetch=original;}
});
test('markup escapes interpretation and inferred search topics',()=>{
 const html=interpretationHtml({interpretation:{topics:[{label:'<img src=x>'}],corrections:[],intents:[],related:[]}},'test');assert.ok(!html.includes('<img'));assert.ok(html.includes('&lt;img'));
 assert.ok(!researchCard({title:'Safe',url:'javascript:alert(1)',search_topics:['<script>'],tags:[]},new Set()).includes('href="javascript:'));
 assert.ok(!researchCard({title:'Safe',summary:'Publisher-listed resource. Metadata recorded for discovery; independent evidence appraisal pending.',tags:[]},new Set()).includes('research-summary'));
});
test('AI failure retains keyword/topic results, exact mode never calls AI',async()=>{
 const original=global.fetch;let calls=0;
 global.fetch=async()=>Response.json({total:1,results:[{id:'da'}],semanticAvailable:true});
 try{const env={AI:{run:async()=>{calls++;throw Error('offline');}}};
 const a=await (await handleResearch(new Request('https://www.id-ebp.org/api/research?q=DA'),{},env)).json();assert.equal(a.total,1);assert.equal(a.semanticAvailable,false);
 await handleResearch(new Request('https://www.id-ebp.org/api/research?q=DA&exact=1'),{},env);assert.equal(calls,1);
 }finally{global.fetch=original;}
});
test('index maintenance is disabled unless explicitly authenticated',async()=>{
 const token='x'.repeat(48),url='https://www.id-ebp.org/api/internal/research-index';
 assert.equal(await authorisedResearchIndex(new Request(url,{method:'POST'}),{RESEARCH_INDEX_TOKEN:token}),false);
 assert.equal(await authorisedResearchIndex(new Request(url,{method:'POST',headers:{Authorization:'Bearer '+token}}),{RESEARCH_INDEX_TOKEN:token}),true);
 assert.equal(await authorisedResearchIndex(new Request(url,{headers:{Authorization:'Bearer '+token}}),{RESEARCH_INDEX_TOKEN:token}),false);
 assert.deepEqual(await runResearchIndex({}),{enabled:false,completed:0});
});
test('indexer rejects missing and invalid proxy authentication before processing jobs',async()=>{
 const original=global.fetch;let calls=0;global.fetch=async()=>{calls++;return Response.json({valid:false});};
 try{const url='https://fixture.test';assert.equal((await handleResearchIndexer(new Request(url,{method:'POST',body:'{}'}),{})).status,403);assert.equal(calls,0);
 assert.equal((await handleResearchIndexer(new Request(url,{method:'POST',headers:{'X-IDEBP-Proxy-Key':'x'.repeat(40)},body:'{}'}),{SUPABASE_URL:'https://fixture.test',SUPABASE_SERVICE_ROLE_KEY:'fixture'})).status,403);assert.equal(calls,1);
 }finally{global.fetch=original;}
});
test('the multilingual backfill sends vectors of the right size and stops when nothing is left',async()=>{
 const env={DIRECTORY_API_URL:'https://hvwmystbqlocjixvwgfl.supabase.co/functions/v1/directory-api',DIRECTORY_PROXY_SECRET:'x'.repeat(40),
  AI:{run:async(model,{text})=>({data:text.map(()=>Array(1024).fill(0.123456789))})}};
 const calls=[],original=globalThis.fetch;let left=1;
 globalThis.fetch=async(url,init)=>{const body=JSON.parse(init.body);calls.push(body);return Response.json(body.action==='take_multilingual'?{jobs:left-->0?[{id:'a',hash:'h',text:'t'}]:[]}:{completed:1});};
 try{assert.deepEqual(await runMultilingualIndex(env),{enabled:true,completed:1});}finally{globalThis.fetch=original;}
 assert.equal(calls[1].items[0].embedding.length,1024);assert.equal(calls[1].items[0].embedding[0],0.123457);assert.equal(calls.length,3);
});
