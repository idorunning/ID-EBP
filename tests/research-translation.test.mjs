import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {researchCard, researchSummary, researchTitle, languageName} from '../public/research.js';
import {cleanRecord} from '../backend/assistant-core.mjs';

const korean = {id:'rec:1', title:'학교전담경찰관에 대한 학교장의 인식에 관한 연구', title_en:'A study of head teachers\' perceptions of school police officers', title_en_source:'ai', language:'ko', url:'https://example.org/a', source:'Korean Police Science Review', status:'Listed', tags:[]};

test('translated research titles show English with the original on hover and in details', () => {
  const html = researchCard(korean, new Set());
  assert.match(html, /<h2 class="research-title-translated" lang="en-GB"><a [^>]*aria-describedby="original-title-rec-1">A study of head teachers&#39; perceptions/);
  assert.match(html, /role="tooltip"><span class="research-original-label">Original title \(Korean\):<\/span> <span lang="ko">학교전담경찰관/);
  assert.match(html, /Title translated by AI for meaning/);
  assert.match(html, /· Korean<\/span>/);
});

test('untranslated and English titles are unchanged', () => {
  const english = {id:'x', title:'Hot spots policing', url:'https://example.org/b', status:'Listed'};
  assert.equal(researchTitle(english), '<h2><a href="https://example.org/b" target="_blank" rel="noopener noreferrer">Hot spots policing <span aria-hidden="true">↗</span></a></h2>');
  assert.equal(languageName('en'), '');
  assert.equal(languageName('<script>'), '');
});

test('original titles are escaped', () => {
  const html = researchTitle({...korean, title:'<img src=x onerror=alert(1)>', language:'ko"'});
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /lang="ko""/);
});

test('research assistant reads the English title and keeps the original', () => {
  const r = cleanRecord(korean);
  assert.equal(r.title, korean.title_en);
  assert.equal(r.originalTitle, korean.title);
  assert.equal(r.language, 'ko');
  assert.equal(cleanRecord({id:'y', title:'Hot spots', url:'https://example.org'}).originalTitle, '');
});

test('headings follow the visitor site language, falling back to English', () => {
  const r = {...korean, title_translations:{fr:'Perception des agents de police scolaires par les chefs d\'établissement', es:'Percepción de los directores escolares sobre los policías escolares'}};
  assert.match(researchTitle(r, 'fr'), /lang="fr"><a [^>]*>Perception des agents/);
  assert.match(researchTitle(r, 'es'), />Percepción de los directores/);
  assert.match(researchTitle({...korean}, 'fr'), /lang="en-GB"><a [^>]*>A study of head teachers/);
  const spanish = {id:'s', title:'Policía de proximidad', title_en:'Community policing', language:'es', url:'https://example.org/c', title_translations:{fr:'Police de proximité'}};
  assert.equal(researchTitle(spanish, 'es'), '<h2><a href="https://example.org/c" target="_blank" rel="noopener noreferrer">Policía de proximidad <span aria-hidden="true">↗</span></a></h2>');
  assert.match(researchTitle(spanish, 'fr'), />Police de proximité/);
});

test('summaries follow the visitor site language, falling back to the catalogue summary', () => {
  const r = {...korean, summary:'A survey of head teachers found mixed views of school police officers.', summary_translations:{fr:'Une enquête auprès de chefs d\'établissement révèle des avis partagés.'}};
  assert.match(researchSummary(r, 'fr'), /lang="fr">Une enquête auprès de chefs d&#39;établissement/);
  assert.match(researchSummary(r, 'es'), /<p class="research-summary">A survey of head teachers/);
  assert.match(researchSummary(r, 'en'), /<p class="research-summary">A survey of head teachers/);
  assert.match(researchSummary({...r, summary_translations:null}, 'fr'), />A survey of head teachers/);
  assert.equal(researchSummary({...r, summary:''}, 'fr'), '');
  assert.doesNotMatch(researchSummary({...r, summary_translations:{fr:'<img src=x>'}}, 'fr'), /<img/);
  assert.doesNotMatch(researchCard(r, new Set()), /Summary translated by AI/);
});

test('summary translation checks notice a lost number and count running batches against the spending limit',async t=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const sql=await readFile(new URL('../supabase/migrations/20261225121500_research_summary_translations.sql',import.meta.url),'utf8');
  const db=new PGlite();t.after(()=>db.close());
  const part=name=>{const start=sql.indexOf(`create or replace function staging.${name}(`);assert.ok(start>=0,name);return sql.slice(start,sql.indexOf('$function$;',start)+11);};
  await db.exec('create schema staging;'+sql.match(/create table if not exists staging\.sumtr_batches\([\s\S]*?\n\);/)[0]);
  for(const name of ['sumtr_digits','sumtr_has_number','sumtr_flags','sumtr_elide','sumtr_y_to_e','sumtr_spent','sumtr_estimate','sumtr_reserved'])await db.exec(part(name));
  const flags=async(src,out,lang)=>(await db.query('select staging.sumtr_flags($1,$2,$3) f',[src,out,lang])).rows[0].f;
  assert.deepEqual(await flags('The team visited 3 sites in 2019.','El equipo visitó varios lugares en 2019.','es'),['number-es']);
  assert.deepEqual(await flags('The team visited 3 sites in 2019.','El equipo visitó 13 lugares en 2019.','es'),['number-es']);
  assert.deepEqual(await flags('The team visited 3 sites in 2019.','El equipo visitó tres lugares en 2019.','es'),[]);
  assert.deepEqual(await flags('Crime fell in the 1980s across 1,200 areas.','La delincuencia cayó en los años ochenta en 1.200 zonas.','es'),[]);
  assert.deepEqual(await flags('Crime fell across 80 areas in the city.','La delincuencia cayó en muchas zonas de la ciudad.','es'),['number-es']);
  const mended=(await db.query("select staging.sumtr_elide('ils ne ont pas vu de auteurs, qui se apaisent lorsque une') f, staging.sumtr_y_to_e('víctima y infractor, y hizo, y hierro, y iones') e")).rows[0];
  assert.deepEqual(mended,{f:"ils n'ont pas vu d'auteurs, qui s'apaisent lorsqu'une",e:'víctima e infractor, e hizo, y hierro, y iones'});
  await db.exec("insert into staging.sumtr_batches(kind,model,n,status,collected_at,usage_in,usage_out) values ('translate','claude-haiku-5-5',1000,'in_progress',null,null,null),('translate','claude-haiku-5-5',1000,'lost',now(),null,null),('translate','claude-haiku-5-5',1000,'failed',now(),null,null),('verify','claude-opus-5-6',10,'ended',now(),1000000,0)");
  const cost=(await db.query('select staging.sumtr_spent()::float s,staging.sumtr_reserved()::float r')).rows[0];
  assert.deepEqual(cost,{s:2,r:0.4});
});
