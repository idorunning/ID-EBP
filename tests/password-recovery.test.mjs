import test from 'node:test';
import assert from 'node:assert/strict';
import {handleApi} from '../backend/api.mjs';

const origin='https://www.id-ebp.org',id='10000000-0000-4000-8000-000000000001',sid='20000000-0000-4000-8000-000000000001';
const user={id,email:'fixture@example.test',email_confirmed_at:'2026-11-09T00:00:00Z',user_metadata:{}};
const access=['fixture',btoa(JSON.stringify({sub:id,session_id:sid,aal:'aal1'})),'fixture'].join('.');
const env={SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'fixture-public',SUPABASE_SECRET_KEY:'fixture-private',SESSION_SECRET:'isolated-password-fixture-secret-long-enough',AUTH_EMAIL_ENABLED:'true',AUTH_MAIL_TRANSPORT:'worker'};
const original='original fixture password',changed='new unique fixture password';

async function member(){
  const state={stored:original,failAck:false,failBegin:false,weak:false,confirmed:false,acks:0,puts:0};
  const fetch=async(url,init)=>{
    const {pathname:path,search}=new URL(url),b=init.body?JSON.parse(init.body):null;
    if(path==='/auth/v1/token'){
      if(search.includes('grant_type=password')&&b.password!==state.stored)return Response.json({error_code:'invalid_credentials'},{status:400});
      return Response.json({access_token:access,refresh_token:'fixture-refresh',expires_in:3600,user});
    }
    if(path==='/auth/v1/logout')return new Response(null,{status:204});
    if(path==='/auth/v1/user'){
      if(init.method==='PUT'){
        state.puts++;
        if(state.weak)return Response.json({error_code:'weak_password'},{status:422});
        if(state.stored===b.password)return Response.json({error_code:'same_password'},{status:422});
        state.stored=b.password;
      }
      return Response.json(user);
    }
    if(path==='/rest/v1/rpc/directory_api'){
      if(b.p_action==='password_change_begin')return state.failBegin?Response.json({message:'Unavailable'},{status:503}):Response.json({reconciled:state.confirmed});
      if(b.p_action==='password_changed'){state.acks++;if(state.failAck)return Response.json({message:'Unavailable'},{status:503});state.confirmed=true;return Response.json({updated:true});}
      if(b.p_action==='session'){if(state.stored!==original)state.confirmed=true;return Response.json({admin:true,passwordChangeRequired:!state.confirmed});}
      return Response.json({allowed:true});
    }
    throw Error('Unexpected path '+path);
  };
  const signIn=await handleApi(new Request(origin+'/api/auth/password',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:user.email,password:original})}),env,{fetch});
  const session=await signIn.json(),cookie=signIn.headers.getSetCookie()[0].split(';')[0];
  const change=async(password,currentPassword)=>{
    const response=await handleApi(new Request(origin+'/api/auth/password-change',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':session.csrfToken},body:JSON.stringify({password,currentPassword})}),env,{fetch});
    return {status:response.status,body:await response.json()};
  };
  return {state,change};
}

test('a password that was saved is reported as saved when the acknowledgement fails, and a retry succeeds',async()=>{
  const {state,change}=await member();state.failAck=true;
  const first=await change(changed,original);
  assert.equal(first.status,200);assert.equal(first.body.passwordUpdated,true);assert.equal(first.body.sessionRefreshPending,true);assert.equal(state.stored,changed);
  state.failAck=false;
  const retry=await change(changed,changed);
  assert.equal(retry.status,200);assert.equal(retry.body.passwordUpdated,true);assert.equal(retry.body.sessionRefreshPending,false);assert.equal(state.acks,1);
});
test('a retry still has to prove the current password',async()=>{
  const {state,change}=await member();await change(changed,original);const puts=state.puts;
  const retry=await change(changed,original);
  assert.equal(retry.status,400);assert.equal(retry.body.error.code,'current_password_incorrect');assert.equal(state.puts,puts);
});
test('reused and weak passwords are refused with a specific reason',async()=>{
  const {state,change}=await member();
  const same=await change(original,original);assert.equal(same.status,400);assert.equal(same.body.error.code,'same_password');
  state.weak=true;const weak=await change(changed,original);assert.equal(weak.status,400);assert.equal(weak.body.error.code,'weak_password');
  assert.equal(state.stored,original);assert.equal(state.acks,0);
});
test('the password is left alone when the change cannot be recorded first',async()=>{
  const {state,change}=await member();state.failBegin=true;
  assert.equal((await change(changed,original)).status,503);assert.equal(state.puts,0);assert.equal(state.stored,original);
});
