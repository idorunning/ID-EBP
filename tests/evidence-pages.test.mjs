import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import worker from '../dist/worker.mjs';
import {EVIDENCE_TOPICS,evidenceTopic,evidenceArticle} from '../public/evidence.js';
import {isExplorePath,explorePage} from '../public/explore.js';
const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path));
const folder=new URL('../public/evidence/',import.meta.url);
const load=async slug=>JSON.parse(await readFile(new URL(slug+'.json',folder),'utf8'));

test('every topic has one file and every file has a topic',async()=>{
 assert.deepEqual((await readdir(folder)).sort(),EVIDENCE_TOPICS.map(t=>t.slug+'.json').sort());
});
test('every finding cites a listed study, and every citation and study link resolves',async()=>{
 for(const {slug,name} of EVIDENCE_TOPICS){
  const d=await load(slug),ids=new Set(d.references.map(r=>r.id));
  assert.equal(d.slug,slug);assert.equal(d.name,name);assert.match(d.checked,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(ids.size,d.references.length,slug+': duplicate study');
  const findings=[...d.inShort,...d.findings.flatMap(f=>f.sentences)];
  assert.ok(d.inShort.length&&d.findings.length&&d.limits.length&&d.questions.length&&d.keyStudies.length,slug);
  for(const s of findings)assert.ok(s.ids.length,`${slug}: uncited finding: ${s.text}`);
  const used=new Set([...findings,...d.limits,...d.questions].flatMap(s=>s.ids).concat(d.keyStudies.map(k=>k.id)));
  for(const id of used)assert.ok(ids.has(id),`${slug}: ${id} is cited but not listed`);
  for(const r of d.references){assert.ok(used.has(r.id),`${slug}: ${r.id} is listed but not used`);assert.match(r.url,/^https?:\/\//);assert.ok(r.title);}
  assert.doesNotMatch([d.standfirst,d.evidenceBase,...d.findings.map(f=>f.heading),...[...findings,...d.limits].map(s=>s.text),...d.questions.flatMap(q=>[q.question,q.why]),...d.keyStudies.map(k=>k.finding)].join('\n'),/IDEBP-|—|<[a-z]/i,slug);
 }
});
test('evidence pages are readable without JavaScript, indexable and in the sitemap',async()=>{
 const {slug,name}=EVIDENCE_TOPICS[0],d=await load(slug),response=await get('/evidence/'+slug),html=await response.text();
 assert.equal(response.status,200);assert.match(response.headers.get('x-robots-tag'),/^index, follow/);
 assert.ok(html.includes(`<h1>${name}</h1>`));assert.ok(html.includes('id="study-1"'));assert.ok(html.includes('An AI model wrote this page'));assert.ok(d.references.length>5);
 assert.equal((await get('/evidence')).status,200);assert.equal((await get('/evidence/no-such-topic')).status,404);
 const sitemap=await (await get('/sitemap.xml')).text();for(const t of EVIDENCE_TOPICS)assert.ok(sitemap.includes('/evidence/'+t.slug+'<'));
 assert.equal((await (await get(`/evidence/${slug}.json`)).json()).slug,slug);
});
test('page routes and escaping',()=>{
 assert.equal(evidenceTopic('/evidence/__proto__'),null);assert.ok(isExplorePath('/evidence'));assert.ok(isExplorePath('/evidence/cctv'));assert.ok(!isExplorePath('/evidence/x'));
 assert.match(explorePage('/evidence',new URLSearchParams(),{}),/href="\/evidence\/cctv"/);
 const bad='<img src=x>',s=[{text:bad,ids:['a']}];
 const html=evidenceArticle({slug:'x',name:bad,checked:'2026-12-25',search:bad,evidenceBase:bad,inShort:s,findings:[{heading:bad,sentences:s}],limits:s,questions:[{question:bad,why:bad,ids:['a','missing']}],keyStudies:[{id:'a',design:bad,setting:bad,finding:bad}],references:[{id:'a',title:bad,url:'javascript:alert(1)',authors:bad,source:bad,year:2020}]});
 assert.doesNotMatch(html,/<img|javascript:/);
});
