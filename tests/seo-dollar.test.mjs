import test from 'node:test';
import assert from 'node:assert/strict';
import {publicDocument} from '../backend/seo.mjs';

const template='<!doctype html><html><head><title>x</title><meta name="description" content="d"><meta name="robots" content="index"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>';
const source=about=>[{id:'demo',name:'Demo $& source',about,url:'https://example.org',types:['Blog'],topics:['Burglary'],content:[],country:'UK',countryCode:'GB'}];

test('dollar patterns in listing text are shown literally and never duplicate the page',()=>{
 for(const about of ["Grants worth $'000s are listed for each force.",'Costs in US$& other currencies are compared.','Budget lines such as $`x` are explained here.','Plain $$ and $1 text.']){
  const html=publicDocument(template,'/source/demo',new URLSearchParams(),source(about)).html;
  assert.equal((html.match(/<!doctype/g)||[]).length,1);
  assert.equal((html.match(/<div id="app">/g)||[]).length,1);
  assert.equal((html.match(/src="\/app\.js"/g)||[]).length,1);
  assert.equal((html.match(/<\/head>/g)||[]).length,1);
  assert.ok(html.includes('Demo $&amp; source'));
 }
});
