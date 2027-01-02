import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.mjs';

const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path));

test('the how-it-works page is served, indexable and works under the security policy',async()=>{
 const reply=await get('/how-it-works'),html=await reply.text();
 assert.equal(reply.status,200);assert.match(reply.headers.get('Content-Type'),/text\/html/);
 assert.equal(reply.headers.get('X-Robots-Tag'),'index, follow');
 // Inline styles are refused by the security policy, so they would silently do nothing.
 assert.doesNotMatch(html,/ style="|<style/);
 assert.equal((await get('/how-it-works.css')).status,200);
 for(const id of ['journey','schedule','database','storage','safety','costs'])assert.match(html,new RegExp(`<section id="${id}"`));
});
test('the public page names no project identifiers or keys',async()=>{
 const html=await (await get('/how-it-works')).text();
 assert.doesNotMatch(html,/hvwmystb|trig_|sk-ant|supabase\.co|workers\.dev/);
});
