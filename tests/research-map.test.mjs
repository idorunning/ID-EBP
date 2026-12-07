import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from '../dist/worker.mjs';
const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path));

test('research map page is served, indexable and in the sitemap',async()=>{
 const response=await get('/map'),html=await response.text();
 assert.equal(response.status,200);
 assert.match(response.headers.get('content-type'),/text\/html/);
 assert.match(response.headers.get('x-robots-tag'),/^index/);
 assert.match(html,/Research from across the Globe/);
 assert.match(html,/Browse by country/);
 const sitemap=await (await get('/sitemap.xml')).text();
 assert.match(sitemap,/<loc>https:\/\/www\.id-ebp\.org\/map<\/loc>/);
});

test('research map loads only its own files, so the site security policy allows it',async()=>{
 const html=await (await get('/map')).text();
 assert.doesNotMatch(html,/<style|style=|<script>(?!<\/script>)|https?:\/\/(?!www\.id-ebp\.org|www\.linkedin\.com|x\.com|bsky\.app|thinkingaboutpolicing\.org)[^"']*\.(js|css)/);
 for(const path of [...html.matchAll(/(?:src|href)="(\/[^"#]+\.(?:js|css|webp|png))"/g)].map(m=>m[1])){
  const asset=await get(path);assert.equal(asset.status,200,path);
 }
 for(const level of ['50','10']){
  const geo=await get(`/assets/geo/countries-${level}m.json`);assert.equal(geo.status,200,level);
  assert.ok(JSON.parse(await geo.text()).objects.countries,level);
 }
 const script=await readFile(new URL('../public/map.js',import.meta.url),'utf8');
 assert.doesNotMatch(script,/style="/,'map script must not write style attributes');
});

test('every mapped source has a country, coordinates and a record count',async()=>{
 const code=await readFile(new URL('../public/map-sources.js',import.meta.url),'utf8');
 const window={};new Function('window',code)(window);
 const rows=window.RAW.split('\n').map(l=>l.split('|'));
 assert.ok(rows.length>100);
 for(const [slug,name,city,lat,lon,cc,n] of rows){
  assert.ok(slug&&name&&city,slug);assert.ok(window.CN[cc],slug+' '+cc);
  assert.ok(Math.abs(+lat)<=90&&Math.abs(+lon)<=180,slug);assert.ok(Number.isInteger(+n)&&+n>=0,slug);
 }
 assert.equal(new Set(rows.map(r=>r[0])).size,rows.length,'slugs are unique');
});

test('map links go to the right workflows',async()=>{
 const html=await (await get('/map')).text();
 assert.match(html,/href="\/source-workspace">Verify your source</);
 const script=await readFile(new URL('../public/map.js',import.meta.url),'utf8');
 // research records have no country filter, so country links search sources, where the filter applies
 assert.match(script,/\/research\?scope=sources&sourceCountry=/);
 assert.match(script,/\/research\?source=\$\{encodeURIComponent\(s\.slug\)\}/);
});
