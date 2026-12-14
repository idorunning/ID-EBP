import test from 'node:test';
import assert from 'node:assert/strict';
import {explorePage,practiceList,practiceThemes,regionOf,filterPractice,PRACTICE_THEMES,PRACTICE_REGIONS} from '../public/explore.js';

const ctx={icon:()=>'',sources:[],countryCodeOf:()=>''};
const item=(over={})=>({id:1,stage:'adopted',country:'GB',organisation:'Example Constabulary',summary:'Example Constabulary kept hot spot patrols after a trial.',researchTitle:'Hot spots policing review',researchUrl:'https://doi.org/10.1/x',recordId:null,evidenceTitle:'Force report',evidenceUrl:'https://force.example/report',evidenceKind:'agency document',evidenceDate:null,reviewedBy:'Editor',publishedAt:'2026-12-07T12:00:00Z',...over});

test('regions cover every continent and unknown codes stay unassigned',()=>{
 assert.equal(regionOf('gb'),'europe');assert.equal(regionOf('UA'),'europe');
 assert.equal(regionOf('ZA'),'africa');assert.equal(regionOf('IN'),'asia');
 assert.equal(regionOf('MX'),'latin-america');assert.equal(regionOf('TT'),'latin-america');
 assert.equal(regionOf('US'),'north-america');assert.equal(regionOf('NZ'),'oceania');
 assert.equal(regionOf('ZZ'),'');
 assert.deepEqual(Object.keys(PRACTICE_REGIONS).sort(),['africa','asia','europe','latin-america','north-america','oceania']);
});

test('themes come from the entry text and an entry can have several',()=>{
 assert.deepEqual(practiceThemes(item()),['hot-spots']);
 assert.deepEqual(practiceThemes(item({summary:'Police adopted a deferred prosecution scheme with a domestic abuse strand.',researchTitle:'x'})).sort(),['diversion','domestic-abuse'].sort());
 assert.ok(practiceThemes(item({summary:'Colombia published a guide on disuasión focalizada.',researchTitle:'x'})).includes('focused-deterrence'));
 assert.ok(practiceThemes(item({summary:'Officers were issued body-worn cameras.',researchTitle:'x'})).includes('body-worn-video'));
 // A patrol that is not a hot spot patrol is not filed as hot spots policing.
 assert.ok(!practiceThemes(item({summary:'Confidence Patrols visited rural communities.',researchTitle:'x'})).includes('hot-spots'));
 assert.equal(new Set(PRACTICE_THEMES.map(([k])=>k)).size,PRACTICE_THEMES.length);
});

test('filters combine stage, region, country and theme',()=>{
 const items=[item({id:1}),item({id:2,country:'ZA',stage:'policy'}),item({id:3,country:'US',summary:'Officers were issued body-worn cameras.',researchTitle:'x'})];
 assert.deepEqual(filterPractice(items,{stage:'',region:'',country:'',theme:''}).map(i=>i.id),[1,2,3]);
 assert.deepEqual(filterPractice(items,{stage:'policy',region:'',country:'',theme:''}).map(i=>i.id),[2]);
 assert.deepEqual(filterPractice(items,{stage:'',region:'europe',country:'',theme:''}).map(i=>i.id),[1]);
 assert.deepEqual(filterPractice(items,{stage:'',region:'',country:'US',theme:''}).map(i=>i.id),[3]);
 assert.deepEqual(filterPractice(items,{stage:'',region:'',country:'',theme:'hot-spots'}).map(i=>i.id),[1,2]);
});

test('the page explains what counts, offers filters and a way to suggest an example',()=>{
 const html=explorePage('/in-practice',new URLSearchParams('stage=adopted&region=europe&theme=<script>'),ctx);
 assert.match(html,/What counts as research in practice/);
 assert.match(html,/does not mean ID-EBP endorses it/);
 assert.match(html,/aria-label="Region"/);assert.match(html,/aria-label="Theme"/);assert.match(html,/aria-label="Stage"/);
 assert.match(html,/href="\/in-practice\?stage=adopted&amp;region=africa"/);
 assert.match(html,/mailto:hello@thinkingaboutpolicing\.org\?subject=/);
 assert.doesNotMatch(html,/<script>/,'unknown filter values are dropped, not echoed');
 assert.doesNotMatch(html,/best practice|good work/i);
});

test('the list shows counts, links to the catalogue record and escapes text',()=>{
 const data={items:[item({recordId:'IDEBP-R1',summary:'<b>Bold</b> hot spot patrols'}),item({id:2,country:'ZA'})]};
 const all=practiceList(data,new URLSearchParams());
 assert.match(all,/2 examples · 2 countries/);
 assert.match(all,/Find it in the ID-EBP catalogue/);
 assert.match(all,/href="\/research\?q=Hot\+spots\+policing\+review&amp;exact=1"/);
 assert.match(all,/&lt;b&gt;Bold&lt;\/b&gt;/);
 assert.match(all,/href="\/in-practice\?theme=hot-spots"/);
 const some=practiceList(data,new URLSearchParams('region=africa'));
 assert.match(some,/1 of 2 examples/);
 const none=practiceList(data,new URLSearchParams('region=oceania'));
 assert.match(none,/No entries match these filters yet/);
});

test('catalogue links never cut a title in the middle of a word',async()=>{
 const {catalogueQuery}=await import('../public/explore.js');
 const cara='Reducing the Harm of Intimate Partner Violence: Randomized Controlled Trial of the Hampshire Constabulary CARA Experiment';
 const q=catalogueQuery(cara);
 assert.ok(q.length<=100);
 assert.ok(cara.startsWith(q));
 assert.match(cara.slice(q.length),/^\s/,'cut falls on a space');
 assert.ok(!q.endsWith('Constab'));
 assert.equal(catalogueQuery('Short title'),'Short title');
 assert.equal(catalogueQuery('A'.repeat(130)).length,100,'one long word falls back to 100 characters');
 const html=practiceList({items:[item({recordId:'IDEBP-R1544',researchTitle:cara})]},new URLSearchParams());
 assert.match(html,new RegExp('href="/research\\?'+new URLSearchParams({q,exact:'1'}).toString().replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/&/g,'&amp;')+'"'));
});

test('filter values must be real stages, regions and ISO country codes',async()=>{
 const {practiceFilters}=await import('../public/explore.js');
 for(const bad of ['__proto__','constructor','toString','hasOwnProperty']){
  const f=practiceFilters(new URLSearchParams({stage:bad,region:bad,theme:bad}));
  assert.deepEqual([f.stage,f.region,f.theme],['','',''],bad);
 }
 assert.equal(practiceFilters(new URLSearchParams('country=gb')).country,'GB');
 assert.equal(practiceFilters(new URLSearchParams('country=zz')).country,'','not an ISO code');
 assert.equal(practiceFilters(new URLSearchParams('country=GBR')).country,'');
 const html=explorePage('/in-practice',new URLSearchParams('stage=__proto__&region=constructor&country=zz'),ctx);
 assert.doesNotMatch(html,/__proto__|constructor|Showing .* only/);
});

test('catalogue and country links appear only when they can work',()=>{
 const html=practiceList({items:[item({recordId:'IDEBP-R1',researchTitle:''}),item({id:2,recordId:null}),item({id:3,country:''})]},new URLSearchParams());
 assert.doesNotMatch(html,/Find it in the ID-EBP catalogue/);
 assert.doesNotMatch(html,/href="\/countries\/"/);
 assert.match(html,/href="\/countries\/gb"/);
});

test('the country menu waits for Apply or Enter instead of navigating on change',async()=>{
 const src=await (await import('node:fs/promises')).readFile(new URL('../public/explore.js',import.meta.url),'utf8');
 assert.match(src,/data-practice-country-apply/);
 assert.doesNotMatch(src,/data-practice-country-select\]'\)\?\.addEventListener\('change'/);
});
