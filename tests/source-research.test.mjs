import test from 'node:test';
import assert from 'node:assert/strict';
import {publicDocument,snippet} from '../backend/seo.mjs';
import {sourceResearchMarkup} from '../public/source-research.js';
const template='<html><head><title>x</title><meta name="description" content="x"><meta name="robots" content="x"></head><body><div id="app"></div></body></html>';
const sources=[{id:'demo',name:'Demo centre',about:'A centre. '.repeat(40),url:'https://example.test',types:['University'],content:[],topics:[],country:'United Kingdom',countryCode:'GB'},{id:'two',name:'Second',about:'Short.',url:'https://example.test/2',types:['University'],content:[],topics:[],country:'United Kingdom',countryCode:'GB'}];
const research={total:30,results:[{title:'A <study>',url:'https://example.test/a',authors:'Smith J',summary:'Never shown'},{title:'Unsafe',url:'javascript:alert(1)'}]};
const page=(path,extra)=>publicDocument(template,path,new URLSearchParams(),sources,null,null,extra);

test('a source page lists research titles that link to the originals, without summaries',()=>{
 const html=page('/source/demo',research).html;
 assert.match(html,/A &lt;study&gt;<\/a><small>Smith J<\/small>/);
 assert.match(html,/Showing 1 of 30\./);
 assert.match(html,/href="\/research\?source=demo"/);
 assert.doesNotMatch(html,/Never shown|javascript:/);
 assert.doesNotMatch(page('/source/demo',null).html,/Research listed from this source/);
 assert.equal(sourceResearchMarkup('demo',{total:0,results:[]}),'');
});

test('search snippets end cleanly and fit',()=>{
 for(const text of ['Short.','A sentence about policing research that runs on. '.repeat(8),'word '.repeat(60)]){
  const value=snippet(text);
  assert.ok(value.length<=156);
  assert.match(value,/[.…]$/);
 }
 assert.equal(page('/source/demo').title,'Demo centre: policing research | ID-EBP');
});

test('the home and countries pages link to evidence and country pages before any script runs',()=>{
 assert.match(page('/').html,/href="\/evidence\/hot-spots-policing"/);
 assert.match(page('/countries').html,/href="\/countries\/gb">United Kingdom</);
});
