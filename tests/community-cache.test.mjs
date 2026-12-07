import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.mjs';

const env={DIRECTORY_API_URL:'https://fixture.supabase.co/functions/v1/directory-api',DIRECTORY_PROXY_SECRET:'proxy-fixture-with-more-than-thirty-two-characters'};
// A minimal stand-in for the Workers Cache API (caches.default).
function fakeCache(){
 const store=new Map();let puts=0;
 return {store,get puts(){return puts;},default:{
  async match(key){const hit=store.get(String(key));return hit?new Response(hit.body,{headers:hit.headers}):undefined;},
  async put(key,response){puts++;store.set(String(key),{body:await response.text(),headers:[...response.headers]});}
 }};
}

test('page views reuse the cached public catalogue instead of calling the database each time',async t=>{
 const originalFetch=globalThis.fetch,originalCaches=globalThis.caches;
 t.after(()=>{globalThis.fetch=originalFetch;globalThis.caches=originalCaches;});
 const cache=fakeCache();globalThis.caches=cache;let reads=0;
 globalThis.fetch=async url=>{if(String(url).endsWith('/api/community')){reads++;return Response.json({authoritative:false,sources:{}});}throw Error('Unexpected '+url);};
 const waits=[],context={waitUntil:p=>waits.push(p)};
 for(const path of ['/','/directory','/sitemap.xml']){
  assert.equal((await worker.fetch(new Request('https://www.id-ebp.org'+path),env,context)).status,200);
  await Promise.all(waits.splice(0));
 }
 assert.equal(reads,1);assert.equal(cache.puts,1);
 const [entry]=[...cache.store.values()];
 assert.match(Object.fromEntries(entry.headers)['cache-control'],/max-age=30/);
});

test('the cache never stores cookies or member data, and a cache fault still serves the page',async t=>{
 const originalFetch=globalThis.fetch,originalCaches=globalThis.caches;
 t.after(()=>{globalThis.fetch=originalFetch;globalThis.caches=originalCaches;});
 const cache=fakeCache();globalThis.caches=cache;
 globalThis.fetch=async()=>Response.json({authoritative:false,sources:{}},{headers:{'Set-Cookie':'secret=1'}});
 await worker.fetch(new Request('https://www.id-ebp.org/',{headers:{Cookie:'__Host-idebp_session=member'}}),env);
 const [entry]=[...cache.store.values()];
 assert.doesNotMatch(JSON.stringify(entry),/secret=1|idebp_session|member/);
 globalThis.caches={default:{match:async()=>{throw Error('Cache down');},put:async()=>{throw Error('Cache down');}}};
 assert.equal((await worker.fetch(new Request('https://www.id-ebp.org/directory'),env)).status,200);
});
