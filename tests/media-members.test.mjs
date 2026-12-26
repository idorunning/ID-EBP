import test from 'node:test';
import assert from 'node:assert/strict';
import {handleApi,youtubeId} from '../backend/api.mjs';
import worker from '../dist/worker.mjs';
import {titleOf,summaryOf,watchView,savedView,addView,tagForm,avRoute} from '../public/av.js';
import {avDocument} from '../backend/av.mjs';

// Plain fixture labels, never credential-shaped strings or live service keys.
const env={SUPABASE_URL:'https://dedicated-fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'local-fixture-public-key',SUPABASE_SECRET_KEY:'local-fixture-server-key',SESSION_SECRET:'local-fixture-with-more-than-thirty-two-characters',AUTH_EMAIL_ENABLED:'true'};
const id='10000000-0000-4000-8000-000000000001',user={id,email:'member@university.test',email_confirmed_at:'2026-10-14T00:00:00Z',user_metadata:{}};
const jwt=['fixture',btoa(JSON.stringify({sub:id,session_id:'20000000-0000-4000-8000-000000000001',aal:'aal1'})),'signature'].join('.');
function fixture({video}={}){
 const calls=[],used=new Set(),jar=new Map();let token;
 const fetch=async(address,request)=>{
  const url=new URL(address),body=request.body?JSON.parse(request.body):null,data=(value,status=200)=>Response.json(value,{status});
  if(url.hostname==='www.youtube.com'){calls.push({action:'youtube',url:address,headers:request.headers});return video?video():data({title:'Our talk',author_name:'Our college',author_url:'https://www.youtube.com/@college'});}
  if(url.pathname==='/auth/v1/token')return data({access_token:jwt,refresh_token:'fixture-refresh',expires_in:3600,user});
  if(url.pathname==='/auth/v1/user')return data(user);
  const {p_action:action,p_payload:payload,p_actor:actor}=body;calls.push({action,payload,actor});
  if(action==='rate_limit'&&payload.limit===1){if(used.has(payload.key))return data({code:'P0001',message:'rate_limited'},400);used.add(payload.key);}
  if(action==='session')return data({admin:false});
  if(action==='media_share')return data({id:payload.id,shares:3});
  if(action==='media_submit')return data({state:'waiting'});
  return data({ok:true});
 };
 const call=async(path,method='GET',body,{ip='192.0.2.1',account=id,headers={}}={})=>{
  const h={Origin:'https://www.id-ebp.org','Content-Type':'application/json','CF-Connecting-IP':ip,...(account?{'X-IDEBP-Account':account}:{}),...(token?{'X-CSRF-Token':token}:{}),...headers};
  if(jar.size)h.Cookie=[...jar].map(x=>x.join('=')).join('; ');
  const reply=await handleApi(new Request('https://www.id-ebp.org'+path,{method,headers:h,...(body===undefined?{}:{body:JSON.stringify(body)})}),env,{fetch});
  for(const c of reply.headers.getSetCookie()){const [k,v]=c.split(';')[0].split(/=(.*)/s);v?jar.set(k,v):jar.delete(k);}
  const result=await reply.json();if(result.csrfToken)token=result.csrfToken;return {status:reply.status,result};
 };
 return {call,calls,signIn:()=>call('/api/auth/password','POST',{email:user.email,password:'a fixture password value'})};
}

test('sharing needs no account, counts one person once a day for each item, and keeps no address',async()=>{
 const f=fixture();
 assert.deepEqual((await f.call('/api/media/share','POST',{id:7})).result,{id:7,shares:3,counted:true});
 const again=await f.call('/api/media/share','POST',{id:7});assert.equal(again.status,200);assert.equal(again.result.counted,false);
 assert.equal((await f.call('/api/media/share','POST',{id:8})).result.counted,true);assert.equal((await f.call('/api/media/share','POST',{id:7},{ip:'192.0.2.2'})).result.counted,true);
 assert.equal(f.calls.filter(c=>c.action==='media_share').length,3);assert.ok(!JSON.stringify(f.calls).includes('192.0.2.'));
 for(const bad of [0,-1,1.5,'7',null])assert.equal((await f.call('/api/media/share','POST',{id:bad})).status,400);
 assert.equal((await f.call('/api/media/share','POST',{id:7},{headers:{Origin:'https://other.example'}})).status,403);
});
test('saving, tagging and sending need the signed-in member who is asking',async()=>{
 const f=fixture();for(const [path,method,body] of [['/api/media/mine','GET'],['/api/media/saved/7','PUT'],['/api/media/tags/7','PUT',{topics:[]}],['/api/media/submissions','POST',{url:'https://youtu.be/abcdefghijk',owner:true}]])assert.equal((await f.call(path,method,body)).status,401,path);
 await f.signIn();
 assert.equal((await f.call('/api/media/saved/7','PUT',{},{account:'someone-else'})).status,409);
 assert.equal((await f.call('/api/media/saved/7','PUT',{},{headers:{'X-CSRF-Token':'wrong'}})).status,403);
 assert.equal((await f.call('/api/media/saved/7','PUT',{user_id:'someone-else'})).status,200);
 const saved=f.calls.find(c=>c.action==='media_save');assert.deepEqual(saved.payload,{id:7});assert.equal(saved.actor,id);
 assert.equal((await f.call('/api/media/tags/7','PUT',{topics:Array(6).fill('Fraud')})).status,400);
 await f.call('/api/media/tags/7','PUT',{topics:['Fraud']});assert.deepEqual(f.calls.at(-1).payload,{id:7,topics:['Fraud']});
});
test('a YouTube address is read whatever its form, and nothing else is accepted',()=>{
 for(const good of ['https://www.youtube.com/watch?v=abcdefghijk&t=5','https://youtu.be/abcdefghijk?si=x','https://m.youtube.com/watch?v=abcdefghijk','https://www.youtube.com/shorts/abcdefghijk','https://youtube.com/live/abcdefghijk'])assert.equal(youtubeId(good),'abcdefghijk',good);
 for(const bad of ['https://evil.example/watch?v=abcdefghijk','https://youtube.com.evil.example/watch?v=abcdefghijk','https://www.youtube.com/@college','javascript:abcdefghijk','https://youtu.be/short',null])assert.equal(youtubeId(bad),'',String(bad));
});
test('a video sent in is checked with YouTube, which is told nothing about the member',async()=>{
 const f=fixture();await f.signIn();const url='https://youtu.be/abcdefghijk';
 assert.equal((await f.call('/api/media/submissions','POST',{url})).result.error.code,'owner_required');
 assert.equal((await f.call('/api/media/submissions','POST',{url:'https://vimeo.com/1',owner:true})).result.error.code,'invalid_video');
 const sent=await f.call('/api/media/submissions','POST',{url,owner:true});assert.equal(sent.status,202);assert.deepEqual(sent.result,{state:'waiting',title:'Our talk',channel:'Our college'});
 const asked=f.calls.find(c=>c.action==='youtube');assert.equal(asked.url,'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabcdefghijk');assert.deepEqual(asked.headers,{Accept:'application/json'});
 assert.deepEqual(f.calls.at(-1).payload,{videoId:'abcdefghijk',title:'Our talk',channel:'Our college',channelUrl:'https://www.youtube.com/@college'});
 for(const [status,code] of [[401,'video_unavailable'],[404,'video_unavailable'],[500,'video_check_unavailable']]){const g=fixture({video:()=>new Response('no',{status})});await g.signIn();assert.equal((await g.call('/api/media/submissions','POST',{url,owner:true})).result.error.code,code);assert.ok(!g.calls.some(c=>c.action==='media_submit'));}
});

const channel={slug:'a-show',name:'A Show',platform:'youtube',owner:'Org'};
const ep=(o={})=>({id:7,kind:'video',title:'Ein Vortrag',titleEn:'A lecture',url:'https://www.youtube.com/watch?v=abcdefghijk',player:'youtube',playerId:'abcdefghijk',language:'de',summary:'About patrols.',topics:['Fraud'],people:[],related:[],channel,...o});
test('titles follow the chosen language, and every translation is marked',()=>{
 const fr={language:'fr',title:'Une conférence',summary:'Sur les patrouilles.'};
 assert.equal(titleOf(ep({translation:fr}),'fr').text,'Une conférence');assert.equal(titleOf(ep({translation:fr}),'fr').translated,true);
 assert.equal(titleOf(ep(),'fr').text,'A lecture','no French yet: English, marked');assert.equal(titleOf(ep(),'fr').translated,true);
 assert.equal(titleOf(ep(),'de').text,'Ein Vortrag','already in the chosen language');assert.equal(titleOf(ep(),'de').translated,false);
 assert.equal(titleOf(ep({translation:fr}),'en').text,'A lecture');
 assert.match(summaryOf(ep({translation:fr}),'fr'),/<p lang="fr" dir="auto">Sur les patrouilles\.<\/p><p class="translated"><strong>Translated<\/strong>/);
 assert.equal(summaryOf(ep({translation:fr}),'en'),'<p>About patrols.</p>');
});
test('shares and member topics show on an item, without repeating its own topics',()=>{
 const html=watchView(ep({shares:1,memberTopics:['Fraud','Robbery']}));assert.match(html,/>1 share</);assert.match(html,/Tagged by members<\/h2><p class="chips"><a[^>]*>Robbery<\/a><\/p>/);
 assert.match(html,/data-save="7"/);assert.doesNotMatch(watchView(ep({shares:0})),/\d+ share|Tagged by members/);
});
test('the saved page and the send page escape what they show',()=>{
 const hostile='<img src=x>',mine={saved:[7],tags:{7:['Fraud']},topics:['Fraud',hostile],submissions:[]};
 assert.match(savedView(mine,[ep()],'',1),/1 saved by you[\s\S]*topic=Fraud/);assert.match(savedView({...mine,saved:[],tags:{}},[],'',1),/Nothing saved yet/);
 const add=addView([{title:hostile,channel:hostile,state:'declined',reason:'personal_channel',createdAt:'2026-12-26T10:00:00Z'},{title:'B',channel:'C',state:'listed',episodeId:9,createdAt:'2026-12-26T10:00:00Z'}]);
 assert.match(add,/not personal channels/);assert.match(add,/\/av\/watch\/9/);
 for(const html of [add,tagForm(7,mine.topics,['Fraud']),savedView(mine,[],hostile,1)])assert.ok(!html.includes(hostile));
});
test('member pages are not indexed',()=>{
 for(const path of ['/av/saved','/av/add']){assert.ok(avRoute(path));const page=avDocument('<title>x</title><meta name="robots" content="index,follow"></head>',path,new URLSearchParams(),undefined);assert.equal(page.status,200);assert.equal(page.indexable,false);assert.match(page.html,/noindex/);}
});
test('translations are added to a list, and the list still arrives if they cannot be read',async()=>{
 const original=globalThis.fetch,asked=[];let down=false;
 globalThis.fetch=async(url,init)=>{asked.push([String(url).split('/rpc/')[1],JSON.parse(init.body)]);if(!String(url).endsWith('explore_media_translations'))return Response.json({items:[{id:7,title:'A'},{id:8,title:'B'}]});if(down)throw Error('down');return Response.json({7:{title:'Un',summary:null}});};
 const get=async path=>(await worker.fetch(new Request('https://www.id-ebp.org/api/explore/'+path),{},{})).json();
 try{
  assert.deepEqual((await get('media?show=fr')).items,[{id:7,title:'A',translation:{language:'fr',title:'Un',summary:null}},{id:8,title:'B'}]);assert.deepEqual(asked.at(-1)[1],{p_ids:[7,8],p_language:'fr'});
  down=true;assert.equal((await get('media?show=fr')).items.length,2);
  const before=asked.length;await get('media?show=en');await get('items?ids=8,7,x,7');assert.equal(asked.length,before+2);assert.deepEqual(asked.at(-1),['explore_media_items',{p_ids:[8,7]}]);
  assert.ok((await get('items?ids=x')).error);
 }finally{globalThis.fetch=original;}
});
