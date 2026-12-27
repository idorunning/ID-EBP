import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.mjs';
const fixture=sources=>async()=>Response.json({authoritative:true,sources:Object.fromEntries(sources.map(([slug,country,topics])=>[slug,{organisationConfirmed:false,profile:{slug,name:'Source '+slug,about:'Summary of '+slug+'.',url:'https://example.test/'+slug,types:['University'],topics,contentTypes:[],country}}]))});
const env={DIRECTORY_API_URL:'https://fixture.supabase.co/functions/v1/directory-api',DIRECTORY_PROXY_SECRET:'test'};
const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path),env);
test('hub pages with a single source stay browsable but are noindex and left out of the sitemap',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
 globalThis.fetch=fixture([['a','GB',['Policing','Knife crime']],['b','GB',['policing']],['c','KG',['Knife crime','Forensics']]]);
 const one=await get('/countries/kg');assert.equal(one.status,200);assert.match(one.headers.get('x-robots-tag'),/^noindex, follow/);
 const html=await one.text();assert.match(html,/sources in Kyrgyzstan/);
 assert.match((await get('/countries/gb')).headers.get('x-robots-tag'),/^index/);
 const merged=await get('/topics/policing');assert.match(merged.headers.get('x-robots-tag'),/^index/);assert.match(await merged.text(),/2 listed sources/);
 assert.match((await get('/topics/forensics')).headers.get('x-robots-tag'),/^noindex/);
 const sitemap=await (await get('/sitemap.xml')).text(),locs=[...sitemap.matchAll(/<loc>([^<]+)/g)].map(m=>m[1]);
 assert.equal(locs.length,new Set(locs).size,'no duplicate URLs');
 assert.ok(locs.includes('https://www.id-ebp.org/countries/gb'));assert.ok(!locs.includes('https://www.id-ebp.org/countries/kg'));
 assert.ok(locs.includes('https://www.id-ebp.org/topics/policing'));assert.ok(locs.includes('https://www.id-ebp.org/topics/knife-crime'));assert.ok(!locs.includes('https://www.id-ebp.org/topics/forensics'));
});
test('claim links are nofollow and real member pages are noindex rather than 404',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);globalThis.fetch=fixture([['a','GB',[]]]);
 assert.match(await (await get('/source/a')).text(),/claim=a" rel="nofollow"/);
 for(const path of ['/submit-research','/research-review']){const r=await get(path);assert.equal(r.status,200);assert.match(r.headers.get('x-robots-tag'),/^noindex/);}
});
test('overlapping page requests each read the catalogue and never share a promise',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);let calls=0;
 const inner=fixture([['a','GB',[]]]);globalThis.fetch=async(...a)=>{if(String(a[0]).includes('/rpc/search_research_v2'))return Response.json({total:0,results:[]});calls++;await new Promise(r=>setTimeout(r,20));return inner(...a);};
 const res=await Promise.all(['/source/a','/directory','/about'].map(get));
 assert.deepEqual(res.map(r=>r.status),[200,200,200]);assert.equal(calls,3);
});
test('browser topic filter merges case and punctuation variants, matching the server hub',async()=>{
 const {searchSources}=await import('../public/ranking.js');
 const base={about:'',url:'https://example.test',types:['University'],content:[],languages:['English'],coverage:[],country:'United Kingdom',methods:[]};
 const sources=[{...base,id:'a',name:'Alpha',topics:['Policing']},{...base,id:'b',name:'Beta',topics:['policing']},{...base,id:'c',name:'Gamma',topics:['Forensics']}];
 assert.deepEqual(searchSources(sources,{topic:'Policing'}).map(s=>s.id).sort(),['a','b']);
});
