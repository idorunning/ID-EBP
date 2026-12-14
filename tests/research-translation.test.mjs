import test from 'node:test';
import assert from 'node:assert/strict';
import {researchCard, researchTitle, languageName} from '../public/research.js';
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
