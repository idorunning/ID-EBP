import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.mjs';
import {needsHumanCheck} from '../public/human-check.js';

// Fixture labels only, never real keys.
const env={DIRECTORY_API_URL:'https://fixture.supabase.co/functions/v1/directory-api',DIRECTORY_PROXY_SECRET:'proxy-fixture-with-more-than-thirty-two-characters',AUTH_HUMAN_CHECK_REQUIRED:'true',TURNSTILE_SITE_KEY:'public-fixture',TURNSTILE_SECRET:'secret-fixture'};
const request=(path,token,origin='https://www.id-ebp.org')=>new Request('https://www.id-ebp.org'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(token?{'X-IDEBP-Human-Token':token}:{})},body:'{}'});
const EMAIL_ROUTES=['/api/auth/register','/api/auth/request','/api/account/verification','/api/sources/research/claim-code'];

test('every email-sending route rejects a request without the check, without contacting the account service',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);let calls=0;globalThis.fetch=()=>{calls++;throw Error('Unexpected request');};
 for(const path of EMAIL_ROUTES){const response=await worker.fetch(request(path),env);assert.equal(response.status,400);assert.equal((await response.json()).error.code,'human_check_failed');}
 assert.equal((await worker.fetch(request('/api/auth/register','fixture','https://attacker.test'),env)).status,403);
 assert.equal(calls,0);
});

test('the check must pass with this host and action, and the token is never forwarded',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);let backend=0;
 for(const result of [{success:false},{success:true,hostname:'attacker.test',action:'auth_email'},{success:true,hostname:'www.id-ebp.org',action:'wrong'},{success:true,hostname:'www.id-ebp.org',action:'auth_email'}]){
  globalThis.fetch=async(url,options)=>{
   if(String(url).includes('siteverify')){assert.equal(JSON.parse(options.body).secret,env.TURNSTILE_SECRET);return Response.json(result);}
   backend++;assert.equal(url.headers.get('X-IDEBP-Human-Token'),null);return Response.json({sent:true});
  };
  const ok=result.success&&result.hostname==='www.id-ebp.org'&&result.action==='auth_email';
  assert.equal((await worker.fetch(request('/api/auth/register','fixture-proof'),env)).status,ok?200:400);
 }
 assert.equal(backend,1);
});

test('a Turnstile outage or missing secret fails closed',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);globalThis.fetch=async()=>{throw Error('Unavailable');};
 assert.equal((await worker.fetch(request('/api/auth/request','proof'),env)).status,503);
 assert.equal((await worker.fetch(request('/api/auth/request','proof'),{...env,TURNSTILE_SECRET:''})).status,503);
});

test('the check is skipped when switched off, and other routes never need it',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);let siteverify=0;
 globalThis.fetch=async url=>{if(String(url).includes('siteverify'))siteverify++;return Response.json({ok:true});};
 assert.equal((await worker.fetch(request('/api/auth/register'),{...env,AUTH_HUMAN_CHECK_REQUIRED:'false'})).status,200);
 assert.equal((await worker.fetch(request('/api/auth/password'),env)).status,200);
 assert.equal(siteverify,0);
});

test('the status reply tells the browser whether the check is on and which site key to use',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
 globalThis.fetch=async()=>Response.json({configured:true});
 const status=await (await worker.fetch(new Request('https://www.id-ebp.org/api/status'),env)).json();
 assert.deepEqual(status.humanCheck,{required:true,sitekey:'public-fixture'});
});

test('the browser asks for the check on exactly the email-sending requests',()=>{
 for(const path of ['/auth/register','/auth/request','/account/verification','/sources/research/claim-code'])assert.equal(needsHumanCheck('POST',path),true);
 for(const [method,path] of [['GET','/auth/register'],['POST','/auth/password'],['POST','/auth/confirm'],['POST','/sources/research/claim'],['POST','/account/email']])assert.equal(needsHumanCheck(method,path),false);
});

test('the content security policy allows the Turnstile script and frame',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);globalThis.fetch=async()=>Response.json({configured:true});
 const csp=(await worker.fetch(new Request('https://www.id-ebp.org/api/status'),env)).headers.get('Content-Security-Policy');
 assert.match(csp,/script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
 assert.match(csp,/frame-src https:\/\/challenges\.cloudflare\.com/);
});
