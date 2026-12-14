import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.mjs';
test('reset links are delivered by the trusted Worker and never returned to browser JavaScript',async()=>{
 const previous=globalThis.fetch;const sent=[];
 globalThis.fetch=async()=>Response.json({sent:true,internalDelivery:{email:'member@example.test',link:'https://www.id-ebp.org/reset-password#token='+'a'.repeat(56)+'&type=recovery',purpose:'reset'}},{headers:{'Set-Cookie':'__Host-idebp_login=opaque; Secure; HttpOnly; Path=/'}});
 try{
  const env={DIRECTORY_API_URL:'https://fixture.supabase.co/functions/v1/directory-api',DIRECTORY_PROXY_SECRET:'fixture-proxy-secret',AUTH_EMAIL_ENABLED:'true',EMAIL:{send:async mail=>sent.push(mail)}};
  let r=await worker.fetch(new Request('https://www.id-ebp.org/api/auth/request',{method:'POST',headers:{Origin:'https://www.id-ebp.org','Content-Type':'application/json'},body:'{}'}),env);
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{sent:true});assert.match(r.headers.get('set-cookie'),/HttpOnly/);assert.equal(sent.length,1);assert.equal(sent[0].to,'member@example.test');assert.ok(sent[0].text.includes('/reset-password#token='+'a'.repeat(56)));assert.match(sent[0].subject,/Reset your ID-EBP password/);assert.doesNotMatch(sent[0].text,/code/i);
  r=await worker.fetch(new Request('https://www.id-ebp.org/api/auth/request',{method:'POST'}),{...env,EMAIL:{send:async()=>{throw Error('Delivery failed');}}});assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/aaaaaaaaaa|internalDelivery/);
 }finally{globalThis.fetch=previous;}
});

test('the Worker refuses to email links that point anywhere except this site',async()=>{
 const previous=globalThis.fetch;const sent=[];
 globalThis.fetch=async()=>Response.json({sent:true,internalDelivery:{email:'member@example.test',link:'https://attacker.test/reset-password#token='+'a'.repeat(56)+'&type=recovery',purpose:'reset'}});
 try{
  const env={DIRECTORY_API_URL:'https://fixture.supabase.co/functions/v1/directory-api',DIRECTORY_PROXY_SECRET:'fixture-proxy-secret',AUTH_EMAIL_ENABLED:'true',EMAIL:{send:async mail=>sent.push(mail)}};
  const r=await worker.fetch(new Request('https://www.id-ebp.org/api/auth/request',{method:'POST',headers:{Origin:'https://www.id-ebp.org','Content-Type':'application/json'},body:'{}'}),env);
  assert.equal(r.status,503);assert.equal(sent.length,0);
 }finally{globalThis.fetch=previous;}
});
