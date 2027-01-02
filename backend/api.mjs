import {trafficReports} from './traffic.mjs';
// Same-origin API. No key, access token or refresh token is returned to browser JS.
// This module runs unchanged in Cloudflare Workers or a Supabase Edge Function.
const SESSION_COOKIE='__Host-idebp_session', LOGIN_COOKIE='__Host-idebp_login', CLAIM_COOKIE='__Host-idebp_claim';
const encoder=new TextEncoder(), decoder=new TextDecoder();
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const unb64=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
class ApiError extends Error {constructor(status,code,message){super(message);this.status=status;this.code=code;}}
function fail(status,code,message){throw new ApiError(status,code,message);}
function cookies(request){return Object.fromEntries((request.headers.get('Cookie')||'').split(';').map(x=>x.trim().split(/=(.*)/s)).filter(x=>x[0]));}
async function key(secret){return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',encoder.encode('ID-EBP session v1\0'+secret)),{name:'AES-GCM'},false,['encrypt','decrypt']);}
async function seal(data,secret){const iv=crypto.getRandomValues(new Uint8Array(12));const value=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(secret),encoder.encode(JSON.stringify(data)));return b64(iv)+'.'+b64(new Uint8Array(value));}
async function open(value,secret){try{if(!value||value.length>7000)return null;const [iv,body]=value.split('.');const data=JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(iv)},await key(secret),unb64(body))));return data.until>Date.now()?data:null;}catch{return null;}}
function cookie(name,value,age=604800){return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax`+(age===null?'':`; Max-Age=${age}`);}
// Remembered sessions last 30 days; others end when the browser closes (and within 24 hours at most).
const REMEMBER_SECONDS=2592000,BROWSER_SESSION_MS=86400000;
const sessionAge=session=>session?.remember===true?REMEMBER_SECONDS:null;
const LINK_ORIGINS=new Set(['https://www.id-ebp.org','https://idebp-preview.ntracey.workers.dev']);
function linkOrigin(request){const origin=new URL(request.url).origin;return LINK_ORIGINS.has(origin)?origin:'https://www.id-ebp.org';}
function strongPassword(value){if(typeof value!=='string'||value.length<12||value.length>128)fail(400,'weak_password','Use a password of 12 to 128 characters.');return value;}
async function jsonBody(request){
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))fail(415,'json_required','Send a JSON request.');
  const reader=request.body?.getReader(),chunks=[];let size=0;
  if(reader)for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();fail(413,'body_too_large','The submitted details are too long.');}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  try{const value=JSON.parse(decoder.decode(bytes));if(!value||Array.isArray(value)||typeof value!=='object')throw Error();return value;}catch{fail(400,'invalid_json','The submitted details must be a JSON object.');}
}
function email(value){if(typeof value!=='string'||value.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))fail(400,'invalid_email','Enter a valid email address.');return value.trim().toLowerCase();}
function csrf(request,session){const submitted=request.headers.get('X-CSRF-Token')||'';if(submitted.length!==session.csrf.length||submitted!==session.csrf)fail(403,'csrf_failed','Refresh this page before submitting the change.');}
function sameOrigin(request){const origin=request.headers.get('Origin');if(origin!==new URL(request.url).origin)fail(403,'origin_denied','Submit changes from this website.');if(request.headers.get('Sec-Fetch-Site')==='cross-site')fail(403,'origin_denied','Submit changes from this website.');}
function claims(token){try{return JSON.parse(decoder.decode(unb64(token.split('.')[1])));}catch{return {};}}
function boundedSetting(value,fallback,min,max){const parsed=Number(value);return Number.isInteger(parsed)&&parsed>=min&&parsed<=max?parsed:fallback;}
function authSecret(env){
  const explicit=env.DIRECTORY_AUTH_SECRET_KEY||env.SUPABASE_AUTH_SECRET_KEY;
  if(explicit)return /^sb_secret_[A-Za-z0-9_-]+$/.test(explicit)?explicit:null;
  try{const value=JSON.parse(env.SUPABASE_SECRET_KEYS||'{}').default;return typeof value==='string'&&/^sb_secret_[A-Za-z0-9_-]+$/.test(value)?value:null;}catch{return null;}
}
function trustedClientAddress(context){
  if(context.trustedClientIp!==true||typeof context.clientIp!=='string')return null;
  const value=context.clientIp;
  if(/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)&&value.split('.').every(part=>Number(part)<=255))return value.split('.').map(Number).join('.');
  if(!value.includes(':')||!/^[0-9a-f:.]+$/i.test(value))return null;
  try{return new URL('https://['+value+']/').hostname.slice(1,-1);}catch{return null;}
}
function settings(env){
  const base=String(env.SUPABASE_URL||'').replace(/\/$/,''),publicKey=env.SUPABASE_PUBLISHABLE_KEY||env.SUPABASE_ANON_KEY,secret=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
  return {base,publicKey,secret,sessionSecret:env.SESSION_SECRET||secret,configured:/^https:\/\/[^/]+\.supabase\.co$/.test(base)&&Boolean(publicKey)&&Boolean(secret),emailEnabled:env.AUTH_EMAIL_ENABLED==='true',authSecret:authSecret(env),forwardClientIp:env.AUTH_CLIENT_IP_FORWARDING_ENABLED==='true',
    passwordIpLimit:boundedSetting(env.AUTH_PASSWORD_IP_LIMIT,120,12,240),emailIpLimit:boundedSetting(env.AUTH_EMAIL_IP_LIMIT,120,15,500),emailGlobalLimit:boundedSetting(env.AUTH_EMAIL_GLOBAL_LIMIT,150,25,150),emailDailyLimit:boundedSetting(env.AUTH_EMAIL_DAILY_LIMIT,150,25,150),verifyIpLimit:boundedSetting(env.AUTH_VERIFY_IP_LIMIT,120,20,500)};
}

async function upstreamJson(response,{allowArray=false}={}){
  if(response.status===204)return {};
  const limit=4*1024*1024,reader=response.body?.getReader(),chunks=[];let size=0;
  const unavailable=()=>fail(503,'service_unavailable','The account service returned an incomplete response. Check the latest status before submitting again.');
  if(Number(response.headers.get('Content-Length'))>limit){await reader?.cancel();unavailable();}
  try{
    if(reader)for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();unavailable();}chunks.push(value);}
  }catch{unavailable();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  try{const value=JSON.parse(decoder.decode(bytes));if(value===null||typeof value!=='object'||(!allowArray&&Array.isArray(value)))throw Error();return value;}
  catch{if(response.ok)unavailable();return {};}
}

// Ratings are a private tool for source owners, not a public popularity score.
// Visitors and members see only their own rating; the average and count are
// returned only to people who manage that source.
export function ownerOnlyRating(result){
 if(!result||typeof result!=='object'||!result.rating||result.managed===true)return result;
 return {...result,rating:{own:result.rating.own??null}};
}
export function publicCommunity(result){
 if(!result||typeof result!=='object'||!result.sources||typeof result.sources!=='object')return result;
 const sources={};
 for(const [slug,entry] of Object.entries(result.sources)){
  if(!entry||typeof entry!=='object'){sources[slug]=entry;continue;}
  const {rating,ratingAverage,ratingCount,...rest}=entry;sources[slug]=rest;
 }
 return {...result,sources};
}
const mediaId=value=>Number.isSafeInteger(value)&&value>0&&value<1e12?value:fail(400,'invalid_details','Choose a listed video or episode.');
// The eleven-character number of one YouTube video, from any of the addresses YouTube gives out.
export function youtubeId(value){
  let url;try{url=new URL(String(value||'').trim());}catch{return '';}
  if(!['http:','https:'].includes(url.protocol)||String(value).length>500)return '';
  const host=url.hostname.toLowerCase().replace(/^(www|m)\./,'');
  const id=host==='youtu.be'?url.pathname.slice(1).split('/')[0]:host==='youtube.com'?(url.pathname==='/watch'?url.searchParams.get('v')||'':/^\/(?:shorts|live|embed)\/([^/]+)/.exec(url.pathname)?.[1]||''):'';
  return /^[A-Za-z0-9_-]{11}$/.test(id)?id:'';
}
// YouTube's public title and channel name for a video. The member's link and details are never sent.
async function youtubeDetails(id,fetcher){
  let response,data;
  try{response=await fetcher('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+id),{redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(8000)});}
  catch{fail(503,'video_check_unavailable','YouTube could not be reached to check this video. Please try again.');}
  if([400,401,403,404].includes(response.status)){await response.body?.cancel();fail(400,'video_unavailable','This video is private, has been removed, or does not allow other websites to play it.');}
  if(!response.ok){await response.body?.cancel();fail(503,'video_check_unavailable','YouTube could not be reached to check this video. Please try again.');}
  try{data=await response.json();}catch{fail(503,'video_check_unavailable','YouTube could not be reached to check this video. Please try again.');}
  const text=(value,max)=>String(value||'').replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max),title=text(data?.title,400),channel=text(data?.author_name,200),channelUrl=text(data?.author_url,300);
  if(!title||!channel)fail(503,'video_check_unavailable','YouTube could not be reached to check this video. Please try again.');
  return {title,channel,channelUrl:channelUrl.startsWith('https://www.youtube.com/')?channelUrl:''};
}
export async function handleApi(request,env={},context={}){
  const config=settings(env), url=new URL(request.url),path=url.pathname, method=request.method;
  const responseHeaders=new Headers({'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','Vary':'Cookie','X-Content-Type-Options':'nosniff'});
  const reply=(data,status=200)=>Response.json(data,{status,headers:responseHeaders});
  const fetcher=context.fetch||fetch;
  let current=null, user=null;
  async function upstream(path,body,{token,service=false,method='POST',returnRepresentation=false}={}){
    const authRequest=path.startsWith('/auth/v1/'),credential=authRequest&&config.authSecret?config.authSecret:service?config.secret:config.publicKey;
    const headers={apikey:credential,'Content-Type':'application/json'};
    if(returnRepresentation)headers.Prefer='return=representation';
    if(token)headers.Authorization='Bearer '+token;
    else if(service&&credential.split('.').length===3)headers.Authorization='Bearer '+credential;
    const forwardedIp=authRequest&&config.authSecret&&config.forwardClientIp?trustedClientAddress(context):null;
    if(forwardedIp)headers['Sb-Forwarded-For']=forwardedIp;
    let response;
    try{response=await fetcher(config.base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});}catch{fail(503,'service_unavailable','The account service is temporarily unavailable. Please try again.');}
    const data=await upstreamJson(response,{allowArray:path.startsWith('/rest/v1/research_submissions')||path.startsWith('/rest/v1/research_records')});
    if(!response.ok){
      const authCode=String(data.error_code||data.code||'');
      if(path==='/auth/v1/admin/generate_link'&&authCode==='weak_password')fail(400,'weak_password','Choose a stronger password that is not commonly used.');
      if(path==='/auth/v1/admin/generate_link'&&['email_exists','user_already_exists'].includes(authCode))fail(409,'email_exists','This email address already has an account.');
      if(path==='/auth/v1/admin/generate_link'&&[400,404,422].includes(response.status))fail(400,'invalid_details','The account request could not be accepted.');
      if(path.startsWith('/auth/v1/token?grant_type=password')&&[400,401,422].includes(response.status)){
        if(authCode==='email_not_confirmed')fail(403,'email_not_confirmed','Confirm your email address using the link we sent, then sign in.');
        fail(400,'invalid_credentials','The email address or password is incorrect.');
      }
      if(path==='/auth/v1/user'&&method==='PUT'&&authCode==='weak_password')fail(400,'weak_password','Choose a longer, less common password that has not appeared in a known data breach.');
      if(path==='/auth/v1/user'&&method==='PUT'&&authCode==='same_password')fail(400,'same_password','Choose a password that is different from your current one.');
      if(path==='/auth/v1/verify'&&[400,401,403,422].includes(response.status))fail(400,body?.token_hash?'invalid_link':'invalid_code',body?.token_hash?'This link is invalid or has expired. Request a new one.':'That code is invalid or has expired.');
      if(data.code==='42501'||response.status===403){
        const reason=String(data.message||'');
        const code=reason==='password_change_required'?reason:/suspend/i.test(reason)?'account_suspended':/ownership conflict|email changed/i.test(reason)?'ownership_conflict':/admin/i.test(reason)?'admin_required':/cannot rate.*own|representatives cannot rate/i.test(reason)?'own_source_rating':/manager|source owner|representative/i.test(reason)?'source_access_required':'forbidden';
        fail(403,code,'You do not have permission to make this change.');
      }
      if(data.code==='P0001'&&data.message==='rate_limited'||response.status===429)fail(429,'rate_limited','Too many requests. Please wait before trying again.');
      if(response.status===401)fail(401,'sign_in_required','Please sign in again.');
      if(data.code==='P0002')fail(404,'not_found','This source could not be found.');
      if(data.code==='23505')fail(409,'already_submitted','This contribution has already been submitted.');
      if(['23514','22023','22P02','23502'].includes(data.code)||response.status===400||response.status===422)fail(400,'invalid_details',path.startsWith('/auth/')?'The email or verification code could not be accepted.':'Check the submitted details and try again.');
      fail(503,'service_unavailable','The account service is temporarily unavailable. Please try again.');
    }
    return data;
  }
  const rpc=(action,payload={},actor=null)=>upstream('/rest/v1/rpc/directory_api',{p_action:action,p_payload:payload,p_actor:actor?.id||null,p_session:actor?claims(current.access).session_id||null:null,p_assurance:actor?claims(current.access).aal||'aal1':'aal1'},{service:true});
  // Aggregate-only operational funnel. Never pass email, account, source or session
  // identifiers. A reporting outage must never block registration or claims.
  async function recordFunnel(event) {
    try {const result=await upstream('/rest/v1/rpc/directory_funnel_record',{p_event:event},{service:true});return result.recorded===true;}
    catch {return false;}
  }
  async function rate(scope,identity,limit,seconds){const digest=await crypto.subtle.digest('SHA-256',encoder.encode('ID-EBP rate v1\0'+config.sessionSecret+'\0'+identity));await rpc('rate_limit',{key:scope+':'+b64(new Uint8Array(digest)),limit,seconds});}
  async function emailDeliveryBudget(){
    await rate('email-send-global','directory',config.emailGlobalLimit,3600);
    // The global ledger reserves a rolling 24-hour allowance before issuing a
    // code, including uncertain deliveries, independent of session-key rotation.
    const reserved=await rpc('reserve_auth_email',{limit:config.emailDailyLimit});
    if(reserved.allowed!==true)fail(503,'auth_email_unavailable','Email verification is temporarily unavailable.');
  }
  async function writeSession(data,options={}){
    if(typeof data.access_token!=='string'||!data.access_token||typeof data.refresh_token!=='string'||!data.refresh_token)fail(503,'service_unavailable','The account service returned an incomplete session. Please try again.');
    const remember=options.remember===true;
    current={access:data.access_token,refresh:data.refresh_token,expires:Date.now()+(data.expires_in||3600)*1000,csrf:random(),remember,until:options.until??(Date.now()+(remember?REMEMBER_SECONDS*1000:BROWSER_SESSION_MS))};
    responseHeaders.append('Set-Cookie',cookie(SESSION_COOKIE,await seal(current,config.sessionSecret),sessionAge(current)));
  }
  async function authenticate(required=true){
    if(user)return user;
    current=current||await open(cookies(request)[SESSION_COOKIE],config.sessionSecret);
    if(!current){if(required)fail(401,'sign_in_required','Sign in to contribute.');return null;}
    if(current.expires<Date.now()+30000){
      try{const refreshed=await upstream('/auth/v1/token?grant_type=refresh_token',{refresh_token:current.refresh});const oldCsrf=current.csrf,recoveryUntil=current.recoveryUntil;await writeSession(refreshed,{remember:current.remember===true,until:current.until});current.csrf=oldCsrf;current.recoveryUntil=recoveryUntil;responseHeaders.set('Set-Cookie',cookie(SESSION_COOKIE,await seal(current,config.sessionSecret),sessionAge(current)));}catch(error){
        // A timeout, provider outage or temporary throttle is retryable. Only
        // discard a browser session when Auth rejects its credentials.
        if(error instanceof ApiError&&[400,401,403].includes(error.status))responseHeaders.append('Set-Cookie',cookie(SESSION_COOKIE,'',0));
        throw error;
      }
    }
    const result=await upstream('/auth/v1/user',undefined,{token:current.access,method:'GET'});
    if(!result.id||!result.email_confirmed_at||result.is_anonymous)fail(403,'email_not_confirmed','Confirm your email before contributing.');
    user=result;return user;
  }
  async function sessionData(){
    const member=await authenticate(false);if(!member)return {user:null};
    const data=await rpc('session',{},member);
    return {...data,user:{id:member.id,email:member.email,displayName:data.displayName??member.user_metadata?.display_name??'',emailConfirmed:true,admin:data.admin===true},csrfToken:current.csrf,recoveryVerified:(current.recoveryUntil||0)>Date.now()};
  }
  // A committed write must not become an error because a subsequent read fails.
  async function sessionAfterWrite(fallbackUser=user){
    try{return {session:await sessionData()};}
    catch(error){if(error.code==='email_not_confirmed')throw error;return {session:{user:fallbackUser?.email_confirmed_at?{id:fallbackUser.id,email:fallbackUser.email,displayName:fallbackUser.user_metadata?.display_name||'',emailConfirmed:true,admin:false}:null,csrfToken:current?.csrf,recoveryVerified:(current?.recoveryUntil||0)>Date.now()},sessionRefreshPending:true};}
  }
  try{
    if(path.startsWith('/api/internal/')){
      if(context.trustedTask!==true||method!=='POST')fail(404,'not_found','This action is not available.');
      const action=path.slice('/api/internal/'.length).replaceAll('-','_');
      if(!['maintenance_take','maintenance_complete','outbox_take','outbox_complete'].includes(action))fail(404,'not_found','Unknown task.');
      return reply(await rpc(action,await jsonBody(request)));
    }
    if(path==='/api/status'&&method==='GET'){
      let ready=config.configured;
      if(ready){try{await rpc('community');}catch{ready=false;}}
      return reply({configured:ready,databaseReady:ready,mode:ready?'connected':'setup_required',authentication:ready,registrations:ready&&config.emailEnabled,email:ready&&config.emailEnabled,publicRecommendations:false,authenticatorRequired:false,passwordResets:ready&&config.emailEnabled,features:{savedSources:ready,accounts:ready,sourceManagement:ready,sourceSuggestions:ready,ratings:ready,tags:ready},message:ready?(config.emailEnabled?'Member accounts are available.':'Email sign-in is being connected. Existing members can continue to use their account.'):'Member accounts are being connected. You can browse every source.'});
    }
    if(!config.configured){if(path==='/api/session'&&method==='GET')return reply({user:null});if(path==='/api/community'&&method==='GET')return reply({sources:{}});fail(503,'setup_required','Member accounts are being connected. You can browse every source.');}
    if(!['GET','POST','PUT','PATCH','DELETE'].includes(method))fail(405,'method_not_allowed','This request method is not supported.');
    if(method!=='GET'){sameOrigin(request);if(Number(request.headers.get('Content-Length'))>16384)fail(413,'body_too_large','The submitted details are too long.');}
    // Only the trusted Cloudflare proxy can report email transport outcomes.
    // Browser-supplied internal headers are stripped by the Worker.
    if(path==='/api/funnel/mail-status'&&method==='POST'){
      if(context.trustedTask!==true)fail(403,'forbidden','This request is restricted.');
      const body=await jsonBody(request);
      if(!['auth_mail_accepted','auth_mail_failed','claim_mail_accepted','claim_mail_failed'].includes(body.event))
        fail(400,'invalid_details','Unsupported event.');
      const recorded=await recordFunnel(body.event);
      return reply({recorded},recorded?200:503);
    }
    if(path==='/api/funnel/event'&&method==='POST'){
      const body=await jsonBody(request);
      if(!['verify_click','register_view','claim_view'].includes(body.event))
        fail(400,'invalid_details','Unsupported event.');
      // A network-shared limit reduces inflated click counts without storing visitor identifiers.
      await rate('aggregate-funnel-ip',context.clientIp||request.headers.get('CF-Connecting-IP')||'unknown',300,3600);
      const recorded=await recordFunnel(body.event);
      return reply({recorded},recorded?200:503);
    }
    const resourceMatch=path.match(/^\/api\/sources\/([a-z0-9]+(?:-[a-z0-9]+)*)\/resources$/);
    if(resourceMatch&&method==='GET') {
      await authenticate(false);
      return reply(await rpc('resource_list',{slug:resourceMatch[1]},user));
    }
    if(path==='/api/session'&&method==='GET')return reply(await sessionData());
    if(path==='/api/community'&&method==='GET')return reply(publicCommunity(await rpc('community')));
    // Email and password only. The emails we send carry a single-use link,
    // never a sign-in code. The trusted Worker delivers the link and strips it
    // from the browser reply.
    const mailboxChecks=async address=>{
      if(!config.emailEnabled||env.AUTH_MAIL_TRANSPORT!=='worker')fail(503,'auth_email_unavailable','Account emails are temporarily unavailable. Please try again later.');
      await rate('email-send-ip',context.clientIp||request.headers.get('CF-Connecting-IP')||'unknown',config.emailIpLimit,3600);
      await rate('otp-email',address,3,600);
      await emailDeliveryBudget();
    };
    const actionLink=(generated,page)=>{
      const token=generated.hashed_token||generated.properties?.hashed_token,type=generated.verification_type||generated.properties?.verification_type;
      if(typeof token!=='string'||!/^[A-Za-z0-9_-]{20,200}$/.test(token)||!['signup','recovery','magiclink','email'].includes(type))fail(503,'auth_email_unavailable','Account emails are temporarily unavailable.');
      return linkOrigin(request)+page+'#'+new URLSearchParams({token,type});
    };
    async function resetDelivery(address){
      try{return {email:address,link:actionLink(await upstream('/auth/v1/admin/generate_link',{type:'recovery',email:address},{service:true}),'/reset-password'),purpose:'reset'};}
      catch(error){if(error instanceof ApiError&&error.status===400)return null;throw error;}
    }
    if(path==='/api/auth/register'&&method==='POST'){
      const body=await jsonBody(request),address=email(body.email),password=strongPassword(body.password);
      const displayName=String(body.displayName||'').trim();if(displayName.length<1||displayName.length>120)fail(400,'invalid_details','Enter your name (up to 120 characters).');
      await mailboxChecks(address);
      let delivery;
      try{
        const generated=await upstream('/auth/v1/admin/generate_link',{type:'signup',email:address,password,data:{display_name:displayName}},{service:true});
        // If this address already had an unconfirmed account (someone else may have
        // registered it first), Auth can keep that earlier password. Install this
        // registrant's password before the confirmation link is sent, so whoever
        // pre-registered an address cannot sign in once its owner confirms it.
        const accountId=generated.id||generated.user?.id;
        if(typeof accountId!=='string'||!/^[0-9a-f-]{36}$/i.test(accountId))fail(503,'auth_email_unavailable','Account emails are temporarily unavailable.');
        await upstream('/auth/v1/admin/users/'+encodeURIComponent(accountId),{password,user_metadata:{display_name:displayName}},{service:true,method:'PUT'});
        // Generate the link again after the password change, so the emailed link is
        // always the newest one for this account. No email is sent by either call.
        const fresh=await upstream('/auth/v1/admin/generate_link',{type:'signup',email:address,password,data:{display_name:displayName}},{service:true});
        delivery={email:address,link:actionLink(fresh,'/confirm-email'),purpose:'confirm'};
      }
      catch(error){
        if(!(error instanceof ApiError)||error.code!=='email_exists')throw error;
        // Say the same thing either way; the mailbox owner learns the account exists.
        delivery=await resetDelivery(address);if(delivery)delivery.purpose='existing';
      }
      await recordFunnel('register_code_issued');
      return reply({sent:true,message:'Check your email for a link to confirm your address. The link expires in one hour.',...(delivery?{internalDelivery:delivery}:{})});
    }
    if(path==='/api/auth/request'&&method==='POST'){
      const body=await jsonBody(request),address=email(body.email);
      if(body.purpose!=='reset')fail(410,'code_sign_in_removed','Sign in with your email address and password.');
      await mailboxChecks(address);
      const delivery=await resetDelivery(address);
      return reply({sent:true,message:'If this address has an account, a password-reset link is on its way. Check your email.',...(delivery?{internalDelivery:delivery}:{})});
    }
    if(path==='/api/auth/confirm'&&method==='POST'){
      const body=await jsonBody(request);
      if(typeof body.token!=='string'||!/^[A-Za-z0-9_-]{20,200}$/.test(body.token)||!['signup','recovery','magiclink','email'].includes(body.type))fail(400,'invalid_link','This link is invalid or has expired. Request a new one.');
      await rate('mailbox-verify-ip',context.clientIp||request.headers.get('CF-Connecting-IP')||'unknown',config.verifyIpLimit,600);
      const recovery=body.type==='recovery';
      const data=await upstream('/auth/v1/verify',{type:body.type,token_hash:body.token});
      if(!data.access_token||!data.refresh_token)fail(400,'invalid_link','This link is invalid or has expired. Request a new one.');
      await writeSession(data,{remember:!recovery});user=null;
      if(recovery){current.recoveryUntil=Date.now()+900000;responseHeaders.set('Set-Cookie',cookie(SESSION_COOKIE,await seal(current,config.sessionSecret),sessionAge(current)));}
      const after=await sessionAfterWrite(data.user);
      if(!recovery)await recordFunnel('signin_code_verified');
      return reply({...after.session,sessionRefreshPending:after.sessionRefreshPending===true,recovery});
    }
    if(path==='/api/auth/password'&&method==='POST'){
      const body=await jsonBody(request),address=email(body.email);
      await rate('password-ip',context.clientIp||request.headers.get('CF-Connecting-IP')||'unknown',config.passwordIpLimit,600);
      await rate('password-email',address,8,600);
      if(typeof body.password!=='string'||!body.password||body.password.length>200)fail(400,'invalid_credentials','The email address or password is incorrect.');
      const data=await upstream('/auth/v1/token?grant_type=password',{email:address,password:body.password});
      if(!data.access_token||!data.refresh_token)fail(400,'invalid_credentials','The email address or password is incorrect.');
      await writeSession(data,{remember:body.remember===true});user=null;const after=await sessionAfterWrite(data.user);return reply(after.session||{signedIn:true,sessionRefreshPending:true});
    }
    if(path==='/api/auth/verify'&&method==='POST')fail(410,'code_sign_in_removed','Sign in with your email address and password.');
    const sourceMatch=path.match(/^\/api\/sources\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(community|profile|rating|tags|claim|claim-code|team|invite-editor|accept-editor|revoke-editor)$/);
    if(sourceMatch&&['team','invite-editor','accept-editor','revoke-editor'].includes(sourceMatch[2])){
      const allowed=sourceMatch[2]==='team'?'GET':'POST';
      if(method!==allowed){responseHeaders.set('Allow',allowed);fail(405,'method_not_allowed','This request method is not supported.');}
    }
    if(sourceMatch&&method==='POST'&&['claim-code','claim'].includes(sourceMatch[2])){
      const [,slug,kind]=sourceMatch,body=await jsonBody(request),address=email(body.email);
      const member=await authenticate(false);if(member)csrf(request,current);
      if(kind==='claim-code'){
        if(!config.emailEnabled||env.AUTH_MAIL_TRANSPORT!=='worker')fail(503,'auth_email_unavailable','Email verification is temporarily unavailable.');
        await rpc('profile',{slug});
        await rate('email-send-ip',context.clientIp||request.headers.get('CF-Connecting-IP')||'unknown',config.emailIpLimit,3600);
        await rate('claim-code-email',address,3,600);await emailDeliveryBudget();
        let generated,otpType='email';
        try{generated=await upstream('/auth/v1/admin/generate_link',{type:'magiclink',email:address},{service:true});}
        catch(error){if(error.status!==400)throw error;generated=await upstream('/auth/v1/admin/generate_link',{type:'signup',email:address,password:random()+random()},{service:true});otpType='signup';}
        const code=generated.email_otp||generated.properties?.email_otp;
        if(!/^\d{6,10}$/.test(code||''))fail(503,'auth_email_unavailable','Email verification is temporarily unavailable.');
        otpType=generated.verification_type||generated.properties?.verification_type||otpType;
        responseHeaders.append('Set-Cookie',cookie(CLAIM_COOKIE,await seal({slug,email:address,actor:member?.id||null,type:otpType,until:Date.now()+600000},config.sessionSecret),600));
        await recordFunnel('claim_code_issued');
        return reply({sent:true,expiresIn:600,internalDelivery:{email:address,code,purpose:'claim'}});
      }
      const challenge=await open(cookies(request)[CLAIM_COOKIE],config.sessionSecret);
      if(!challenge||challenge.slug!==slug||challenge.email!==address||challenge.actor!==(member?.id||null))fail(400,'request_code_first','Request a code for this email and source. Your form details have been kept.');
      if(typeof body.token!=='string'||!/^\d{6,10}$/.test(body.token))fail(400,'invalid_code','Enter the code from your email.');
      const evidence=String(body.evidence||'').trim(),evidenceUrl=String(body.evidenceUrl||'').trim();
      if(evidence.length>2000||evidenceUrl.length>2048||evidenceUrl&&!/^https:\/\/[^\s@]+$/.test(evidenceUrl))fail(400,'invalid_details','Check the optional information.');
      await rate('mailbox-verify-ip',context.clientIp||request.headers.get('CF-Connecting-IP')||'unknown',config.verifyIpLimit,600);
      await rate('mailbox-verify',address,10,600);
      const verified=await upstream('/auth/v1/verify',{type:challenge.type,email:address,token:body.token});
      if(!verified.access_token||!verified.user?.email_confirmed_at||verified.user?.email?.toLowerCase()!==address)fail(400,'invalid_code','The verification code could not be accepted.');
      // Keep an existing administrator/member account when proving a different
      // source mailbox. Anonymous claimants join using the mailbox just proved.
      if(!member){await writeSession(verified);user=verified.user;}
      const result=await rpc('claim_source',{slug,evidence,evidenceUrl,contactEmail:address,mailboxVerified:true},user);
      await recordFunnel('claim_submitted');
      responseHeaders.append('Set-Cookie',cookie(CLAIM_COOKIE,'',0));
      return reply({...result,...await sessionAfterWrite()},201);
    }
    if(sourceMatch&&method==='GET'&&['community','profile'].includes(sourceMatch[2])){
      await authenticate(false);const found=await rpc(sourceMatch[2]==='profile'?'profile':'source_community',{slug:sourceMatch[1]},user);return reply(sourceMatch[2]==='community'?ownerOnlyRating(found):found);
    }
    // Sign-out must always end the session on this device, even when Supabase is
    // unreachable or the access token has expired. Revoking upstream is best effort.
    if(path==='/api/auth/logout'&&method==='POST'){
      const session=await open(cookies(request)[SESSION_COOKIE],config.sessionSecret);
      if(session){
        csrf(request,session);
        try{await upstream('/auth/v1/logout?scope=local',undefined,{token:session.access});}catch{/* The cookie is still cleared below. */}
      }
      responseHeaders.append('Set-Cookie',cookie(SESSION_COOKIE,'',0));return reply({user:null});
    }
    // Sharing needs no account. One count for each person, item and day; a repeat is not an error,
    // and the address is only ever held as the short-lived hash that rate() makes.
    if(path==='/api/media/share'&&method==='POST'){
      const id=mediaId((await jsonBody(request)).id),address=context.clientIp||request.headers.get('CF-Connecting-IP')||'unknown';
      await rate('media-share-ip',address,60,3600);
      try{await rate('media-share-item',address+':'+id,1,86400);}
      catch(error){if(error instanceof ApiError&&error.code==='rate_limited')return reply({id,counted:false});throw error;}
      return reply({...await rpc('media_share',{id}),counted:true});
    }
    const actor=await authenticate();
    if(method!=='GET'){csrf(request,current);await rate('member-write',actor.id,120,3600);}
    if((path.startsWith('/api/saved')||path.startsWith('/api/media/'))&&request.headers.get('X-IDEBP-Account')!==actor.id)fail(409,'account_changed','Sign in again before synchronising this collection.');

    if(path==='/api/account'&&method==='PATCH')return reply(await rpc('account_update',await jsonBody(request),actor));
    if(path==='/api/account/export'&&method==='GET')return reply(await rpc('account_export',{},actor));
    async function accountCodeHash(kind,code){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode('ID-EBP account proof\0'+config.sessionSecret+'\0'+actor.id+'\0'+kind+'\0'+code)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
    async function verifyAccountCode(kind,token){
      if(typeof token!=='string'||!/^\d{6}$/.test(token))fail(400,'invalid_code','Enter the six-digit code.');
      const result=await rpc('account_verify',{kind,hash:await accountCodeHash(kind,token)},actor);
      if(!result.verified)fail(400,'invalid_code','That code is invalid or has expired.');
    }
    if(path==='/api/account/verification'&&method==='POST'){
      if(!config.emailEnabled||env.AUTH_MAIL_TRANSPORT!=='worker')fail(503,'auth_email_unavailable','Email verification is unavailable.');
      const body=await jsonBody(request),kind=body.kind;
      if(!['email_current','email_new','deletion'].includes(kind))fail(400,'invalid_details','Choose an account action.');
      const address=kind==='email_new'?email(body.email):actor.email.toLowerCase();
      await rate('account-code',actor.id+':'+kind,3,600);
      await emailDeliveryBudget();
      const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
      await rpc('account_challenge',{kind,targetEmail:address,hash:await accountCodeHash(kind,code)},actor);
      return reply({sent:true,internalDelivery:{email:address,code,purpose:'account'}});
    }
    if(path==='/api/account/email'&&method==='POST'){
      const body=await jsonBody(request);await verifyAccountCode('email_current',body.currentCode);await verifyAccountCode('email_new',body.newCode);
      const ready=await rpc('account_email_ready',{},actor);
      await upstream('/auth/v1/admin/users/'+encodeURIComponent(actor.id),{email:ready.email,email_confirm:true},{service:true,method:'PUT'});
      // The email update is committed; a failed follow-up must not invite reuse
      // of the already-consumed verification codes.
      let refreshPending=false;try{await rpc('account_email_finish',{},actor);}catch{refreshPending=true;}
      return reply({updated:true,email:ready.email,sessionRefreshPending:refreshPending});
    }
    if(path==='/api/account/deletion-request'&&method==='POST'){
      const body=await jsonBody(request);await verifyAccountCode('deletion',body.token);
      return reply(await rpc('account_delete_request',{},actor),202);
    }
    if(path==='/api/admin/workflows'&&method==='GET')return reply(await rpc('admin_workflows',{},actor));

    if(path==='/api/saved'&&method==='GET')return reply(await rpc('saved_sources',{},actor));
    if(path==='/api/saved/import'&&method==='POST')return reply(await rpc('import_saved_sources',await jsonBody(request),actor));
    const savedMatch=path.match(/^\/api\/saved\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
    if(savedMatch&&['PUT','DELETE'].includes(method))return reply(await rpc(method==='PUT'?'save_source':'remove_saved_source',{slug:savedMatch[1]},actor));
    // Watch and listen: what this member saved, tagged and sent in.
    if(path==='/api/media/mine'&&method==='GET')return reply(await rpc('media_mine',{},actor));
    const mediaMatch=path.match(/^\/api\/media\/(saved|tags)\/([1-9][0-9]{0,11})$/);
    if(mediaMatch?.[1]==='saved'&&['PUT','DELETE'].includes(method))return reply(await rpc(method==='PUT'?'media_save':'media_unsave',{id:Number(mediaMatch[2])},actor));
    if(mediaMatch?.[1]==='tags'&&method==='PUT'){
      const {topics}=await jsonBody(request);
      if(!Array.isArray(topics)||topics.length>5||topics.some(t=>typeof t!=='string'||t.length>80))fail(400,'invalid_details','Choose up to five topics from the list.');
      return reply(await rpc('media_tag',{id:Number(mediaMatch[2]),topics},actor));
    }
    if(path==='/api/media/submissions'&&method==='POST'){
      const body=await jsonBody(request),videoId=youtubeId(body.url);
      if(!videoId)fail(400,'invalid_video','Enter the address of one YouTube video.');
      if(body.owner!==true)fail(400,'owner_required','Confirm that you run the channel or work for the organisation that does.');
      await rate('media-submit',actor.id,20,86400);
      const video=await youtubeDetails(videoId,fetcher);
      return reply({...await rpc('media_submit',{videoId,...video},actor),title:video.title,channel:video.channel},202);
    }
    if(path==='/api/auth/password-change'&&method==='POST'){
      const body=await jsonBody(request);
      if(typeof body.password!=='string'||body.password.length<12||body.password.length>128)fail(400,'invalid_details','Use a password of at least 12 characters.');
      // Outside a password-reset session (opened by an emailed link within the last
      // 15 minutes), the current password must be proved, so someone at an unlocked
      // signed-in device cannot quietly take over the account.
      if(!((current.recoveryUntil||0)>Date.now())){
        if(typeof body.currentPassword!=='string'||!body.currentPassword||body.currentPassword.length>200)fail(400,'current_password_incorrect','Your current password is incorrect.');
        await rate('password-email',String(actor.email||'').toLowerCase(),8,600);
        let proof;
        try{proof=await upstream('/auth/v1/token?grant_type=password',{email:actor.email,password:body.currentPassword});}
        catch(error){if(error instanceof ApiError&&error.code==='invalid_credentials')fail(400,'current_password_incorrect','Your current password is incorrect.');throw error;}
        // The check opens a second Auth session; end it straight away.
        if(typeof proof?.access_token==='string')try{await upstream('/auth/v1/logout?scope=local',undefined,{token:proof.access_token});}catch{/* It expires on its own. */}
      }
      // Auth saves the password before our own record is written. If that second
      // step fails the password has still changed, so say so; the next session read
      // completes the record. A repeat of a just-confirmed change is a success.
      const begun=await rpc('password_change_begin',{},actor);
      let repeated=false,pending=false;
      try{await upstream('/auth/v1/user',{password:body.password},{token:current.access,method:'PUT'});}
      catch(error){if(!(begun.reconciled===true&&error instanceof ApiError&&error.code==='same_password'))throw error;repeated=true;}
      if(!repeated)try{await rpc('password_changed',{},actor);}catch{pending=true;}
      current.recoveryUntil=0;responseHeaders.set('Set-Cookie',cookie(SESSION_COOKIE,await seal(current,config.sessionSecret),sessionAge(current)));user=null;const after=await sessionAfterWrite();return reply({...after.session,passwordUpdated:true,sessionRefreshPending:pending||after.sessionRefreshPending===true});
    }
    if(path==='/api/research/submissions'&&method==='POST'){
      const body=await jsonBody(request);
      const title=String(body.title||'').trim(),authors=String(body.authors||'').trim();
      const doi=String(body.doi||'').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase()||null;
      const urlValue=String(body.url||'').trim(),source_name=String(body.sourceName||'').trim();
      const summary=String(body.summary||'').trim(),year=body.year?Number(body.year):null;
      const tags=Array.isArray(body.tags)?[...new Set(body.tags.map(v=>String(v).trim().toLowerCase()))]:[];
      if(title.length<5||title.length>300||authors.length<2||authors.length>1000||doi&&(!/^10\.\d{4,9}\/[\w.();/:+-]+$/i.test(doi)||doi.length>250)
        ||!/^https:\/\/[^\s/]+/.test(urlValue)||urlValue.length>2048||source_name.length>200||summary.length>3000
        ||year!==null&&(!Number.isInteger(year)||year<1600||year>2100)||tags.length>10||tags.some(v=>v.length>100))
        fail(400,'invalid_details','Check the research details and try again.');
      await rate('research-submission',actor.id,6,3600);
      const existing=await upstream('/rest/v1/research_records?select=id&url=eq.'+encodeURIComponent(urlValue)+'&limit=1',undefined,{service:true,method:'GET'});
      if(Array.isArray(existing)&&existing.length)fail(409,'already_submitted','This research is already in the catalogue.');
      const saved=await upstream('/rest/v1/research_submissions?select=id,status',{submitter:actor.id,title,authors,publication_year:year,doi,url:urlValue,source_name,summary,tags},{service:true,returnRepresentation:true});
      if(!Array.isArray(saved)||saved.length!==1||saved[0].status!=='pending')fail(503,'service_unavailable','Submission confirmation unavailable. Check your submissions before retrying.');
      return reply({saved:true,id:saved[0].id,status:'pending'},201);
    }
    if(path==='/api/research/submissions'&&method==='GET'){
      const records=await upstream('/rest/v1/research_submissions?select=id,title,authors,publication_year,doi,url,source_name,summary,tags,status,created_at&submitter=eq.'+encodeURIComponent(actor.id)+'&order=created_at.desc&limit=50',undefined,{service:true,method:'GET'});
      return reply({submissions:records});
    }
    if(path==='/api/admin/research-submissions'&&method==='GET'){
      const session=await rpc('session',{},actor);
      if(session.admin!==true)fail(403,'admin_required','Administrator access is required.');
      const items=await upstream('/rest/v1/research_submissions?select=id,title,authors,publication_year,doi,url,source_name,summary,tags,created_at,status&status=eq.pending&order=created_at.asc&limit=100',undefined,{service:true,method:'GET'});
      return reply({submissions:items});
    }
    if(path==='/api/admin/research-submissions'&&method==='POST'){
      const session=await rpc('session',{},actor);
      if(session.admin!==true)fail(403,'admin_required','Administrator access is required.');
      const body=await jsonBody(request);
      if(!/^[a-f0-9-]{36}$/i.test(body.id||'')||!['approved','rejected'].includes(body.decision))fail(400,'invalid_details','Select a valid submission and decision.');
      return reply(await upstream('/rest/v1/rpc/moderate_research_submission',{p_id:body.id,p_moderator:actor.id,p_decision:body.decision},{service:true}));
    }
    if(path==='/api/admin/records'&&(method==='GET'||method==='POST')){
      const session=await rpc('session',{},actor);
      if(session.admin!==true)fail(403,'admin_required','Administrator access is required.');
      const call=(name,values)=>upstream('/rest/v1/rpc/'+name,values,{service:true});
      if(method==='GET'){
        const kind=url.searchParams.get('kind')||'duplicate';
        if(kind==='health')return reply(await call('curator_health',{}));
        if(!['duplicate','listing_link','retraction','dead_link'].includes(kind))fail(400,'invalid_details','Choose a listed queue.');
        return reply(await call('curator_queue',{p_kind:kind}));
      }
      const body=await jsonBody(request);
      if(body.decision==='restore'){
        if(typeof body.record!=='string'||!body.record||body.record.length>120)fail(400,'invalid_details','Choose a removed record.');
        return reply(await call('curator_restore',{p_record:body.record}));
      }
      if(!Number.isSafeInteger(body.id)||body.id<1||!['keep-first','keep-second','different','new-link','retracted','leave'].includes(body.decision)
        ||(body.url!==undefined&&(typeof body.url!=='string'||body.url.length>2048)))fail(400,'invalid_details','Choose a listed item and decision.');
      return reply(await call('curator_decide',{p_id:body.id,p_decision:body.decision,p_url:body.url??null}));
    }
    if(resourceMatch&&method==='POST'){
      const body=await jsonBody(request);
      if(!['annual_report','research','related_source','event','newsletter','other'].includes(body.type)
        ||typeof body.title!=='string'||body.title.trim().length<5||body.title.length>240
        ||typeof body.url!=='string'||!/^https:\/\/[^\s/]+/i.test(body.url)||body.url.length>2048
        ||typeof body.description!=='string'||body.description.length>1200)
        fail(400,'invalid_details','Enter a valid title, type, description and HTTPS link.');
      await rate('resource-submit',actor.id,20,86400);
      return reply(await rpc('resource_submit',{...body,slug:resourceMatch[1]},actor),202);
    }
    if(path==='/api/admin/resources'&&method==='GET')return reply(await rpc('resource_review_queue',{},actor));
    if(path==='/api/admin/resources'&&method==='POST'){
      const body=await jsonBody(request);
      if(!/^[0-9a-f-]{36}$/i.test(body.id||'')||!['approved','rejected'].includes(body.decision))
        fail(400,'invalid_details','Choose a valid resource and decision.');
      return reply(await rpc('resource_moderate',body,actor));
    }
    if(path==='/api/sources'&&method==='POST')return reply(await rpc('submit_source',await jsonBody(request),actor),201);
    if(sourceMatch){
      const [,slug,kind]=sourceMatch;
      if(kind==='rating'&&method==='PUT'){const body=await jsonBody(request);if(!Number.isInteger(body.stars)||body.stars<0||body.stars>5)fail(400,'invalid_rating','Choose a whole-star rating from 0 to 5.');return reply(ownerOnlyRating(await rpc('rate_source',{slug,stars:body.stars},actor)));}
      if(kind==='rating'&&method==='DELETE')return reply(ownerOnlyRating(await rpc('remove_rating',{slug},actor)));
      if(kind==='tags'&&method==='POST'){const body=await jsonBody(request);return reply(await rpc('suggest_tag',{slug,label:body.label},actor),201);}
      if(['team','invite-editor','accept-editor','revoke-editor'].includes(kind))return reply(await rpc(kind.replaceAll('-','_'),{...(method==='POST'?await jsonBody(request):{}),slug},actor));
      if(kind==='profile'&&method==='PATCH')return reply(await rpc('edit_profile',{slug,profile:await jsonBody(request)},actor),202);
    }
    if(path==='/api/admin/people'&&method==='GET')return reply(await rpc('admin_people',{},actor));
    if(path==='/api/admin/sources'&&method==='GET')return reply(await rpc('admin_sources',{},actor));
    if(path==='/api/admin/database/enrichment'&&method==='GET') {
      if(request.headers.get('X-IDEBP-Account')!==actor.id)fail(409,'account_changed','Sign in again before checking enrichment.');
      const sessionClaims=claims(current.access);
      return reply(await upstream('/rest/v1/rpc/directory_live_enrichment',{
        p_actor:actor.id,p_session:sessionClaims.session_id||null,p_assurance:sessionClaims.aal||'aal1'
      },{service:true}));
    }
    if(path==='/api/admin/research-verification'&&method==='GET') {
      await rpc('admin_analytics',{},actor);
      return reply(await upstream('/rest/v1/rpc/directory_research_verification_report',{},{service:true}));
    }
    if(path==='/api/admin/analytics'&&method==='GET') {
       // The RPC checks the authenticated, active administrator account first.
       const snapshot=await rpc('admin_analytics',{},actor);
       const live=await trafficReports(env,url.searchParams.get('days'),{fetcher});
       let funnel={status:'unavailable'};
       try {
         const days=[7,28,90].includes(Number(url.searchParams.get('days')))?Number(url.searchParams.get('days')):28;
         funnel=await upstream('/rest/v1/rpc/directory_funnel_report',{p_days:days},{service:true});
       } catch {}
       return reply({...snapshot,...live,funnel});
     }
    if(path==='/api/admin/manage'&&method==='POST')return reply(await rpc('admin_manage',await jsonBody(request),actor));
    if(path==='/api/admin/review-status'&&method==='GET')return reply(await rpc('review_status',{kind:url.searchParams.get('kind'),id:url.searchParams.get('id')},actor));
    if(path==='/api/admin/review'&&method==='GET')return reply(await rpc('admin_review',{},actor));
    if(path==='/api/admin/review'&&method==='POST')return reply(await rpc('moderate',await jsonBody(request),actor));
    fail(404,'not_found','This account action could not be found.');
  }catch(error){
    // Operational errors are counted by endpoint only. Never log addresses or codes.
    if(method==='POST'){
      const event=path==='/api/auth/request'?'auth_request_failed'
        :path==='/api/auth/verify'?'signin_verify_failed'
        :/\/claim-code$/.test(path)?'claim_request_failed'
        :/\/claim$/.test(path)?'claim_submit_failed':null;
      if(event)await recordFunnel(event);
    }
    return reply({error:{code:error instanceof ApiError?error.code:'service_unavailable',message:error instanceof ApiError?error.message:'The account service is temporarily unavailable. Please try again.'}},error instanceof ApiError?error.status:503);
  }
}
