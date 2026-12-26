import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from '../dist/worker.mjs';
import {readSnapshot,overview,breakdown,mediaBreakdown,readFilters,recordQuery,THEMES} from '../public/site-data-model.js';
import {VIEWS,siteDataRoute,siteDataPage} from '../public/site-data.js';
import {payload} from './helpers/site-data.mjs';

const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path));
const d=readSnapshot(payload);

test('the infographic and each deeper page has an address, and nothing else does',()=>{
 assert.deepEqual(siteDataRoute('/site-data'),{view:null});
 for(const v of VIEWS)assert.equal(siteDataRoute('/site-data/'+v.slug).view,v);
 for(const bad of ['/site-data/','/site-data/x','/site-data/themes/1','/site-datax','/SITE-DATA'])assert.equal(siteDataRoute(bad),null,bad);
});
test('every section of the infographic opens a page that exists',()=>{
 const html=siteDataPage('/site-data'),links=[...html.matchAll(/(?:data-open|href)="(\/site-data[^"?]*)/g)].map(m=>m[1]);
 assert.ok(links.length>30);for(const l of links)assert.ok(siteDataRoute(l),l);
 for(const v of VIEWS)assert.ok(links.includes('/site-data/'+v.slug),v.slug+' is not linked');
 const sections=[...html.matchAll(/<section class="sd-section[^>]*>/g)].map(m=>m[0]).filter(s=>!s.includes('data-open'));
 assert.equal(sections.length,1,'only "Also inside" has separate links');
 // The security policy refuses inline styles, so they would silently do nothing.
 for(const path of ['/site-data',...VIEWS.map(v=>'/site-data/'+v.slug)])assert.doesNotMatch(siteDataPage(path),/ style="|<script|undefined/,path);
});
test('totals add up, and hidden or unknown values are never invented',()=>{
 const o=overview(d),b=breakdown(d,{});
 assert.equal(o.total,4);assert.equal(b.n,4);assert.equal(b.language.reduce((x,y)=>x+y,0)+b.noLanguage,4);
 assert.equal(o.years.reduce((t,y)=>t+y.v.reduce((x,z)=>x+z,0),0),4);assert.equal(o.kinds.reduce((x,y)=>x+y,0),4);
 assert.throws(()=>readSnapshot({data:null}),/unavailable/);assert.throws(()=>readSnapshot({data:{...payload.data,version:2}}),/unavailable/);
 assert.equal(mediaBreakdown(d,{}).n,2);assert.equal(mediaBreakdown(d,{kind:'video'}).n,1);
});
test('choices narrow the figures, and unknown ones in an address are ignored',()=>{
 const f=readFilters(new URLSearchParams('language=ko&theme=0&junk=1'),d);
 assert.deepEqual(f,{language:'ko',theme:0});assert.equal(breakdown(d,f).n,1);
 assert.deepEqual(readFilters(new URLSearchParams('language=<b>&theme=99&source=nope&kind=x&has=x&from=abc'),d),{});
 assert.equal(recordQuery({theme:3,language:'ko'}).language,'ko');assert.ok(THEMES.length===14);
});
test('API: figures and record lists pass only checked choices to the database',async t=>{
 const calls=[];t.mock.method(globalThis,'fetch',async(url,init)=>{calls.push([String(url),JSON.parse(init.body)]);return Response.json({items:[]});});
 assert.equal((await get('/api/explore/site-data')).status,200);assert.match(calls.at(-1)[0],/\/rpc\/site_data$/);
 assert.equal((await get('/api/explore/site-records?language=ko&theme=13&yearFrom=2020&yearTo=20x&junk=1&page=999')).status,200);
 assert.match(calls.at(-1)[0],/\/rpc\/site_data_records$/);assert.deepEqual(calls.at(-1)[1],{p_filters:{language:'ko',theme:'13',yearFrom:'2020'},p_page:200});
 await get('/api/explore/site-records?theme=14&noYear=yes&page=-3');assert.deepEqual(calls.at(-1)[1],{p_filters:{},p_page:1});
});
test('search engines get a title, text and links for every page, and an unknown one is not found',async()=>{
 for(const path of ['/site-data',...VIEWS.map(v=>'/site-data/'+v.slug)]){
  const r=await get(path),html=await r.text();assert.equal(r.status,200,path);
  assert.match(html,/ID-EBP in numbers/);assert.match(html,/href="\/site-data\/themes"/);assert.doesNotMatch(html,/<meta name="robots" content="noindex/);
 }
 assert.equal((await get('/site-data/nope')).status,404);
 const map=await (await get('/sitemap.xml')).text();for(const v of VIEWS)assert.ok(map.includes('/site-data/'+v.slug+'<'),v.slug);
});
test('the page is reachable from the menu pages and its files are served',async()=>{
 const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');assert.match(app,/href="\/site-data"/);
 // The site refreshes in the background every minute. That must not wipe the drawn charts.
 assert.match(app,/!siteDataRoute\(path\)&&!publicFormDirty/);
 for(const f of ['/site-data.js','/site-data-model.js','/site-data-charts.js','/site-data.css'])assert.equal((await get(f)).status,200,f);
});
