import {planSearch,topicSuggestions,keywordPrefixScore,normaliseSearch,SEARCH_TOPICS} from '../public/search-topics.js';
// Public catalogue reads use only a publishable key and invoker/RLS functions.
const RESEARCH_ORIGIN='https://hvwmystbqlocjixvwgfl.supabase.co';
const RESEARCH_KEY='sb_publishable_0fhRn9kYUd8Ur7g9TuCzJQ_Zdu5aIRk';
export const EMBEDDING_MODEL='@cf/baai/bge-small-en-v1.5';
export const STUDY_TYPE_IDS=['randomised-trial','comparison-study','evaluation','systematic-review','evidence-review'];
const embeddingCache=new Map(),aiRequests=new Map();
function boundedAiRequest(request){
 const key=request.headers.get('CF-Connecting-IP')||'local',now=Date.now(),old=aiRequests.get(key);
 if(aiRequests.size>2000)aiRequests.clear();
 const entry=old&&now-old.since<60000?old:{since:now,count:0};entry.count++;aiRequests.set(key,entry);return entry.count<=20;
}
// The database picks the matching set of vectors from the length of this one.
export async function embedSearch(env,text){
 if(!env.AI||!text)return null;
 const key=text.slice(0,600),cached=embeddingCache.get(key);
 if(cached&&Date.now()-cached.time<900000)return cached.value;
 let timer;
 try{
  const result=await Promise.race([env.AI.run(MULTILINGUAL_MODEL,{text:[key]}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Search meaning timed out')),2500);})]);
  const vector=result.data?.[0];if(!Array.isArray(vector)||vector.length!==1024||!vector.every(Number.isFinite))return null;
  if(embeddingCache.size>=256)embeddingCache.delete(embeddingCache.keys().next().value);
  embeddingCache.set(key,{time:Date.now(),value:vector});return vector;
 }catch{return null;}finally{clearTimeout(timer);}
}
export function researchSearchBody(params){
 const q=params.get('q')||'',tags=params.getAll('tag'),plan=planSearch(q,{exact:params.get('exact')==='1'});
 const body={q,selected_tags:tags,page_number:Math.max(1,Math.min(1000000,parseInt(params.get('page'),10)||1)),source_filter:(params.get('source')||'').slice(0,120),exact_match:plan.exact,
 search_plan:{text:plan.text,topicGroups:plan.topicGroups,tagGroups:tags.map(t=>plan.exact?[]:planSearch(t).topicGroups.flat()),intentText:plan.intents.flatMap(i=>i.terms).join(' OR '),
 filters:{...(params.get('studyType')?{studyType:params.get('studyType')}:{}),yearFrom:params.get('yearFrom')?Number(params.get('yearFrom')):null,yearTo:params.get('yearTo')?Number(params.get('yearTo')):null},
 strictTopics:plan.topics.some(t=>t.id==='residential-burglary'),domesticTopic:plan.topicGroups.flat().includes('domestic-abuse'),burglaryTopic:plan.topicGroups.flat().includes('burglary')}};
 return {body,plan};
}
async function searchCatalogue(route,body){
 const reply=await fetch(RESEARCH_ORIGIN+'/rest/v1/rpc/'+route,{method:'POST',headers:{apikey:RESEARCH_KEY,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 if(!reply.ok)throw Error('Catalogue unavailable');
 return reply.json();
}
// Ready-made first pages for common searches. The list is fixed here and is never taken from what visitors
// type. Broad words match much of the catalogue, so they are the slowest to work out during a visit.
const COMMON_WORDS=['police','policing','crime','research','officers','police officers','justice','criminal justice','security','violence','prevention','crime prevention','investigation','safety','training','police training','community','law enforcement','victims','evaluation','drugs','technology','children','youth','women','terrorism','prison','homicide','knife crime','gangs','probation','hate crime','artificial intelligence','facial recognition','drones','human trafficking','missing people','social media','recruitment','diversity'];
export const SAVED_SEARCHES=[...new Set([...COMMON_WORDS,...SEARCH_TOPICS.map(t=>t.label)].map(normaliseSearch))];
// Raise the number in the prefix to drop every saved copy at once.
const SAVED_PREFIX='search:2:',SAVED_REFRESH=20*3600000,SAVED_TTL=3*86400;
// Only a plain search for a listed phrase, first page, with no filters.
export function savedSearchKey(body){
 const f=body.search_plan.filters,q=normaliseSearch(body.q);
 return body.exact_match||body.page_number!==1||body.selected_tags.length||body.source_filter||f.studyType||f.yearFrom||f.yearTo||!SAVED_SEARCHES.includes(q)?null:SAVED_PREFIX+q;
}
// Runs on the five-minute schedule and refreshes each saved search about once a day. A failed one is
// tried again on a later run, and the previous copy stays in use for up to three days.
export async function refreshSavedSearches(env,{now=Date.now(),limit=2}={}){
 if(!env.SAVED_SEARCHES||!env.AI)return {enabled:false,saved:0,failed:0,due:0};
 const stored=new Map((await env.SAVED_SEARCHES.list({prefix:SAVED_PREFIX})).keys.map(k=>[k.name,k.metadata?.at||0]));
 const due=SAVED_SEARCHES.filter(q=>now-(stored.get(SAVED_PREFIX+q)||0)>=SAVED_REFRESH),start=due.length?Math.floor(now/300000)%due.length:0;
 let saved=0,failed=0;
 for(const q of [...due.slice(start),...due.slice(0,start)].slice(0,limit)){
  try{
   const {body,plan}=researchSearchBody(new URLSearchParams({q}));
   body.query_embedding=await embedSearch(env,plan.semanticText);
   if(!body.query_embedding)throw Error('Search meaning unavailable');
   const data=await searchCatalogue('search_research_v2',body);
   if(data.semanticAvailable!==true||!data.results?.length)throw Error('Incomplete result');
   await env.SAVED_SEARCHES.put(SAVED_PREFIX+q,JSON.stringify(data),{expirationTtl:SAVED_TTL,metadata:{at:now}});saved++;
  }catch{failed++;}
 }
 return {enabled:true,saved,failed,due:due.length};
}
// The research listed from one source, for its server-rendered page. Kept in
// memory for an hour; if the catalogue is slow or down the page simply omits it.
const sourceLists=new Map();
export async function researchForSource(slug,{wait=2500,now=Date.now()}={}){
 const saved=sourceLists.get(slug);
 if(saved&&now-saved.at<3600000)return saved.data;
 let timer;
 const data=await Promise.race([
  searchCatalogue('search_research_v2',researchSearchBody(new URLSearchParams({source:slug})).body).then(r=>Array.isArray(r?.results)?{total:r.total,results:r.results.map(({title,title_en,title_translations,url,authors,language})=>({title,title_en,title_translations,url,authors,language}))}:null).catch(()=>null),
  new Promise(resolve=>{timer=setTimeout(()=>resolve(null),wait);})
 ]);
 clearTimeout(timer);
 if(data){if(sourceLists.size>=500)sourceLists.clear();sourceLists.set(slug,{at:now,data});}
 return data;
}
export async function handleResearch(request,security={},env={}){
 const u=new URL(request.url),p=u.searchParams;
 if(!['GET','HEAD'].includes(request.method))return Response.json({error:'Read-only endpoint'},{status:405,headers:{...security,Allow:'GET, HEAD'}});
 const tags=p.getAll('tag');
 if((p.get('q')||'').length>300||tags.length>10||tags.some(t=>t.length>150)||(p.get('source')||'').length>120)return Response.json({error:'Please shorten the search.'},{status:400,headers:security});
 for(const name of ['yearFrom','yearTo']){const value=p.get(name);if(value&&(!/^\d{4}$/.test(value)||Number(value)<1000||Number(value)>2100))return Response.json({error:'Enter a publication year between 1000 and 2100.'},{status:400,headers:security});}
 if(p.get('yearFrom')&&p.get('yearTo')&&Number(p.get('yearFrom'))>Number(p.get('yearTo')))return Response.json({error:'The start year must be before or the same as the end year.'},{status:400,headers:security});
 if(p.get('studyType')&&!STUDY_TYPE_IDS.includes(p.get('studyType')))return Response.json({error:'Choose a study type from the list.'},{status:400,headers:security});
 const route=u.pathname==='/api/research/tags'?'research_tags':u.pathname==='/api/research/stats'?'research_stats':u.pathname==='/api/research/filters'?'research_filters':'search_research_v2';
 const {body:searchBody,plan}=researchSearchBody(p);
 const body=['research_stats','research_filters'].includes(route)?{}:route==='research_tags'?{prefix:(p.get('q')||'').slice(0,100)}:searchBody;
 const savedKey=route==='search_research_v2'&&env.SAVED_SEARCHES?savedSearchKey(body):null;
 // If the saved copy cannot be read, the search runs as normal.
 const ready=savedKey?await env.SAVED_SEARCHES.get(savedKey,'json').catch(()=>null):null;
 if(!ready&&route==='search_research_v2'&&!plan.exact&&plan.semanticText&&boundedAiRequest(request))body.query_embedding=await embedSearch(env,plan.semanticText);
 try{
  let data=ready||await searchCatalogue(route,body);
  if(route==='search_research_v2')data={...data,interpretation:{exact:plan.exact,corrected:plan.corrected,corrections:plan.corrections,topics:plan.topics.map(({id,label})=>({id,label})),intents:plan.intents.map(({id,label})=>({id,label})),related:plan.related,suggestions:plan.suggestions},semanticAvailable:Boolean(ready||body.query_embedding)&&data.semanticAvailable===true};
  if(route==='research_tags'){
   const prefix=p.get('q')||'',local=topicSuggestions(prefix),catalogue=plan.topics.length?[]:data.filter(t=>keywordPrefixScore(t.tag,prefix)>0).sort((a,b)=>keywordPrefixScore(b.tag,prefix)-keywordPrefixScore(a.tag,prefix));
   const merged=new Map(local.map(t=>[t.tag.toLowerCase(),t]));
   for(const t of catalogue){const key=t.tag.toLowerCase();merged.set(key,{...t,...merged.get(key)});}
   data=[...merged.values()].slice(0,12);
  }
  return new Response(request.method==='HEAD'?null:JSON.stringify(data),{headers:{...security,'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=60'}});
 }catch{return Response.json({error:'Research search is temporarily unavailable. Please try again.'},{status:503,headers:{...security,'Cache-Control':'no-store'}});}
}
// Search reads the multilingual vectors. The English ones are still filled in, so search can be switched back.
export const MULTILINGUAL_MODEL='@cf/baai/bge-m3';
export async function runMultilingualIndex(env,{batches=12}={}){
 const task=indexerTask(env);if(!task)return {enabled:false,completed:0};
 let completed=0;
 for(let n=0;n<Math.min(Math.max(batches,1),12);n++){
  const {jobs}=await task('take_multilingual');if(!Array.isArray(jobs)||jobs.length>32)throw Error('Invalid indexing batch');if(!jobs.length)break;
  const vectors=await embedBatch(env,MULTILINGUAL_MODEL,{text:jobs.map(j=>j.text)},jobs.length,1024);
  // Six decimal places are more than half precision keeps, and keep the request small.
  const saved=await task('complete_multilingual',jobs.map((j,i)=>({id:j.id,hash:j.hash,embedding:vectors[i].map(x=>Math.round(x*1e6)/1e6)})));
  if(!saved.completed)break;completed+=saved.completed;
 }
 return {enabled:true,completed};
}
async function embedBatch(env,model,input,count,size){
 let timer,result;
 try{result=await Promise.race([env.AI.run(model,input),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Indexing timed out')),30000);})]);}finally{clearTimeout(timer);}
 if(result.data?.length!==count||result.data.some(v=>v.length!==size||!v.every(Number.isFinite)))throw Error('Invalid embeddings');
 return result.data;
}
function indexerTask(env){
 if(!env.AI||!env.DIRECTORY_API_URL||!env.DIRECTORY_PROXY_SECRET)return null;
 const origin=new URL(env.DIRECTORY_API_URL);
 if(origin.protocol!=='https:'||origin.hostname!=='hvwmystbqlocjixvwgfl.supabase.co'||origin.pathname!=='/functions/v1/directory-api')throw Error('Invalid indexing service');
 const endpoint=origin.href.replace(/directory-api$/,'research-indexer');
 return async(action,items)=>{
  const response=await fetch(endpoint,{method:'POST',headers:{'X-IDEBP-Proxy-Key':env.DIRECTORY_PROXY_SECRET,'Content-Type':'application/json'},body:JSON.stringify({action,...(items?{items}:{})}),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Indexing service unavailable');return response.json();
 };
}
// Only scheduled work or a temporary authenticated maintenance request can run this.
export async function runResearchIndex(env,{batches=2}={}){
 const task=indexerTask(env);if(!task)return {enabled:false,completed:0};
 let completed=0;
 for(let n=0;n<Math.min(Math.max(batches,1),4);n++){
  const {jobs}=await task('take');if(!Array.isArray(jobs)||jobs.length>64)throw Error('Invalid indexing batch');if(!jobs.length)break;
  let timer,result;
  try{result=await Promise.race([env.AI.run(EMBEDDING_MODEL,{text:jobs.map(j=>j.text),pooling:'cls'}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Indexing timed out')),30000);})]);}finally{clearTimeout(timer);}
  if(result.data?.length!==jobs.length||result.data.some(v=>v.length!==384||!v.every(Number.isFinite)))throw Error('Invalid embeddings');
  const saved=await task('complete',jobs.map((j,i)=>({id:j.id,hash:j.hash,lease:j.lease,embedding:result.data[i]})));completed+=saved.completed||0;
 }
 return {enabled:true,completed};
}
export async function authorisedResearchIndex(request,env){
 if(request.method!=='POST'||!env.RESEARCH_INDEX_TOKEN||env.RESEARCH_INDEX_TOKEN.length<32)return false;
 const supplied=request.headers.get('Authorization')||'';if(supplied.length>256)return false;
 const hashes=await Promise.all([supplied,'Bearer '+env.RESEARCH_INDEX_TOKEN].map(t=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(t))));
 const a=new Uint8Array(hashes[0]),b=new Uint8Array(hashes[1]);return a.reduce((d,v,i)=>d|(v^b[i]),0)===0;
}
// Explore pages: read-only public functions, one per page. Inputs are validated here
// and again by the database functions.
const CHANNEL_SLUG=/^[a-z0-9]+(-[a-z0-9]+)*$/;
const itemIds=value=>[...new Set(String(value||'').split(',').filter(x=>/^[1-9][0-9]{0,11}$/.test(x)).map(Number))].slice(0,48);
// Titles and summaries in the language a visitor chose (show=fr). The list is still returned, in
// English, if the translations cannot be read.
async function withTranslations(text,language){
 try{
  const data=JSON.parse(text),items=Array.isArray(data?.items)?data.items:data?.id?[data]:[];if(!items.length)return text;
  const reply=await fetch(RESEARCH_ORIGIN+'/rest/v1/rpc/explore_media_translations',{method:'POST',headers:{apikey:RESEARCH_KEY,'Content-Type':'application/json'},body:JSON.stringify({p_ids:items.map(e=>e.id),p_language:language}),signal:AbortSignal.timeout(5000)});
  if(!reply.ok)return text;
  const found=await reply.json();for(const e of items)if(found[e.id])e.translation={language,...found[e.id]};
  return JSON.stringify(data);
 }catch{return text;}
}
const EXPLORE={
 practice:p=>({rpc:'explore_practice',body:{p_stage:['field-tested','adopted','scaled','policy'].includes(p.get('stage'))?p.get('stage'):'',p_country:/^[A-Za-z]{2}$/.test(p.get('country')||'')?p.get('country').toUpperCase():''}}),
 discussed:()=>({rpc:'explore_discussed',body:{p_limit:40}}),
 practitioner:p=>({rpc:'explore_practitioner',body:{p_page:Math.max(1,Math.min(500,parseInt(p.get('page'),10)||1)),p_q:(p.get('q')||'').slice(0,100)}}),
 news:p=>({rpc:'explore_news',body:{p_weeks:Math.max(1,Math.min(52,parseInt(p.get('weeks'),10)||8)),p_language:/^[a-z]{2}$/.test(p.get('language')||'')?p.get('language'):''}}),
 trials:()=>({rpc:'explore_trials',body:{}}),
 events:()=>({rpc:'explore_events',body:{}}),
 calendar:p=>({rpc:'explore_events_calendar',body:{p_scope:p.get('scope')==='past'?'past':'upcoming'}}),
 'event.ics':p=>/^[1-9][0-9]{0,11}$/.test(p.get('id')||'')?{rpc:'explore_events_calendar',body:{p_scope:'upcoming',p_id:Number(p.get('id'))},ics:true}:null,
 // Channels and audio. The search planner adds the site's own topic labels, so "DV" finds domestic abuse.
 media:p=>{const q=(p.get('q')||'').slice(0,200),plan=planSearch(q,{exact:p.get('exact')==='1'}),text=k=>(p.get(k)||'').slice(0,80);
  return {rpc:'explore_media',body:{p_q:plan.corrected||q,p_topics:plan.exact?[]:plan.topics.map(t=>t.label),p_kind:['video','short','audio'].includes(p.get('kind'))?p.get('kind'):'',p_topic:text('topic'),
   p_language:/^[a-z]{2,3}$/.test(p.get('language')||'')?p.get('language'):'',p_channel:CHANNEL_SLUG.test(text('channel'))?text('channel'):'',p_page:Math.max(1,Math.min(1000,parseInt(p.get('page'),10)||1)),p_size:Math.max(1,Math.min(48,parseInt(p.get('size'),10)||24))}};},
 channels:p=>{const slug=(p.get('slug')||'').slice(0,80);return slug&&!CHANNEL_SLUG.test(slug)?null:{rpc:'explore_media_channels',body:{p_slug:slug}};},
 episode:p=>/^[1-9][0-9]{0,11}$/.test(p.get('id')||'')?{rpc:'explore_media_episode',body:{p_id:Number(p.get('id'))}}:null,
 // Saved items, by number and in the order asked for; and the languages that have translations.
 items:p=>{const ids=itemIds(p.get('ids'));return ids.length?{rpc:'explore_media_items',body:{p_ids:ids}}:null;},
 'media-languages':()=>({rpc:'explore_media_languages',body:{}}),
 // The /site-data page: hourly figures, and the records behind a choice made on it.
 'site-data':()=>({rpc:'site_data',body:{}}),
 'site-records':p=>{const f={};for(const k of ['language','country','source','study','has','missing','kinds','notKinds']){const v=p.get(k);if(v&&v.length<=600)f[k]=v;}for(const k of ['yearFrom','yearTo'])if(/^\d{4}$/.test(p.get(k)||''))f[k]=p.get(k);if(/^(\d|1[0-3])$/.test(p.get('theme')||''))f.theme=p.get('theme');if(p.get('noYear')==='1')f.noYear='1';return {rpc:'site_data_records',body:{p_filters:f,p_page:Math.max(1,Math.min(200,parseInt(p.get('page'),10)||1))}};},
 countries:()=>({rpc:'explore_countries',body:{}}),
 country:p=>/^[A-Za-z]{2}$/.test(p.get('code')||'')?{rpc:'explore_country',body:{p_code:p.get('code').toUpperCase()}}:null
};
// One event as an iCalendar file (RFC 5545): an all-day entry from the first to the
// last day, so it shows on the right days in every time zone.
const icsText=v=>String(v??'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/[,;]/g,m=>'\\'+m);
// Lines longer than 75 octets are folded (RFC 5545 3.1), counting whole code points so
// that a multi-byte character or a surrogate pair is never split.
const icsFold=line=>{const enc=new TextEncoder(),out=[];let cur='',size=0,limit=75;for(const ch of line){const n=enc.encode(ch).length;if(size+n>limit){out.push(cur);cur=' ';size=1;limit=75;}cur+=ch;size+=n;}out.push(cur);return out.join('\r\n');};
const icsDate=d=>String(d).slice(0,10).replaceAll('-','');
const icsNextDay=d=>{const t=new Date(String(d).slice(0,10)+'T00:00:00Z');t.setUTCDate(t.getUTCDate()+1);return t.toISOString().slice(0,10).replaceAll('-','');};
export function eventIcs(e,now=new Date()){
 const place=e.format==='online'?'Online':[e.city,e.country].filter(Boolean).join(', ')+(e.format==='hybrid'?' and online':'');
 const notes=[e.description,'Organiser: '+e.organiser,e.cost?'Cost: '+e.cost:'',e.cfpDeadline?'Call for papers closes '+String(e.cfpDeadline).slice(0,10):'','Check details on the organiser\'s page before making plans. Listed by ID-EBP (www.id-ebp.org), which signposts events and does not endorse them.'].filter(Boolean).join('\n\n');
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//ID-EBP//Events calendar//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH','BEGIN:VEVENT',
  'UID:event-'+e.id+'@id-ebp.org','DTSTAMP:'+now.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''),
  'DTSTART;VALUE=DATE:'+icsDate(e.startsOn),'DTEND;VALUE=DATE:'+icsNextDay(e.endsOn||e.startsOn),
  'SUMMARY:'+icsText(e.name),'LOCATION:'+icsText(place),'DESCRIPTION:'+icsText(notes),'URL:'+String(e.url||'').replace(/[\r\n]/g,''),'TRANSP:TRANSPARENT','END:VEVENT','END:VCALENDAR'];
 return lines.map(icsFold).join('\r\n')+'\r\n';
}
export async function handleExplore(request,security={}){
 const u=new URL(request.url),name=u.pathname.slice('/api/explore/'.length);
 if(!['GET','HEAD'].includes(request.method))return Response.json({error:'Read-only endpoint'},{status:405,headers:{...security,Allow:'GET, HEAD'}});
 const plan=Object.hasOwn(EXPLORE,name)?EXPLORE[name](u.searchParams):null;
 if(!plan)return Response.json({error:'Not found'},{status:404,headers:{...security,'Cache-Control':'no-store'}});
 try{
  const reply=await fetch(RESEARCH_ORIGIN+'/rest/v1/rpc/'+plan.rpc,{method:'POST',headers:{apikey:RESEARCH_KEY,'Content-Type':'application/json'},body:JSON.stringify(plan.body),signal:AbortSignal.timeout(12000)});
  if(!reply.ok)throw Error('Catalogue unavailable');
  let text=await reply.text();
  const show=u.searchParams.get('show')||'';
  if(['media','episode','items'].includes(name)&&show!=='en'&&/^[a-z]{2,3}$/.test(show))text=await withTranslations(text,show);
  if(plan.ics){
   const event=JSON.parse(text)?.items?.[0];
   if(!event)return Response.json({error:'Not found'},{status:404,headers:{...security,'Cache-Control':'no-store'}});
   return new Response(request.method==='HEAD'?null:eventIcs(event),{headers:{...security,'Content-Type':'text/calendar; charset=utf-8','Content-Disposition':`attachment; filename="id-ebp-event-${event.id}.ics"`,'Cache-Control':'public, max-age=3600'}});
  }
  return new Response(request.method==='HEAD'?null:text,{headers:{...security,'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=300'}});
 }catch{return Response.json({error:'This list is temporarily unavailable. Please try again.'},{status:503,headers:{...security,'Cache-Control':'no-store'}});}
}
// Research Assistant: the browser talks only to this Worker, which forwards to the
// research-assistant Edge Function with a proxy secret and the client address for
// per-person limits. Summaries and reports pass a Turnstile check when it is on.
const ASSISTANT_ENDPOINT='https://hvwmystbqlocjixvwgfl.supabase.co/functions/v1/research-assistant';
async function assistantHumanCheck(request,env,token){
 if(!env.TURNSTILE_SECRET||!env.TURNSTILE_SITE_KEY)return false;
 if(!token||token.length>2048)return false;
 try{
  const reply=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:env.TURNSTILE_SECRET,response:token,remoteip:request.headers.get('CF-Connecting-IP')||undefined}),signal:AbortSignal.timeout(8000)});
  if(!reply.ok)return false;const data=await reply.json();
  return data?.success===true&&data.hostname===new URL(request.url).hostname&&data.action==='assistant';
 }catch{return false;}
}
// Full reports are for signed-in members. The member is found through the site's own
// session endpoint; a refreshed session cookie is passed back to the browser.
async function assistantMember(lookup){
 if(typeof lookup!=='function')return {id:null,cookies:[]};
 try{
  const reply=await lookup();const cookies=typeof reply.headers.getSetCookie==='function'?reply.headers.getSetCookie():[reply.headers.get('Set-Cookie')].filter(Boolean);
  if(!reply.ok)return {id:null,cookies};
  const data=await reply.json();const id=typeof data?.user?.id==='string'&&/^[0-9a-f-]{36}$/i.test(data.user.id)?data.user.id:null;
  return {id,cookies};
 }catch{return {id:null,cookies:[]};}
}
export async function handleAssistant(request,security={},env={},{session}={}){
 const u=new URL(request.url),sub=u.pathname.slice('/api/assistant'.length);
 const headers=new Headers({...security,'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store, max-age=0','Vary':'Cookie'});
 const fail=(status,code,message)=>new Response(JSON.stringify({error:{code,message}}),{status,headers});
 const route=sub==='/status'&&request.method==='GET'?'status':sub==='/jobs'&&request.method==='POST'?'create':/^\/jobs\/[0-9a-f-]{36}$/.test(sub)&&request.method==='GET'?'job':null;
 if(!route)return fail(404,'not_found','Not found');
 if(!env.ASSISTANT_PROXY_SECRET)return fail(503,'unavailable','The research assistant is not available on this version of the site.');
 const forward={'X-IDEBP-Assistant-Key':env.ASSISTANT_PROXY_SECRET,'X-IDEBP-Client-IP':request.headers.get('CF-Connecting-IP')||'unknown'};
 let body,member={id:null,cookies:[]};
 if(route==='status'||route==='create'){member=await assistantMember(session);for(const c of member.cookies)headers.append('Set-Cookie',c);if(member.id)forward['X-IDEBP-Member']=member.id;}
 if(route==='create'){
  if(request.headers.get('Origin')!==u.origin||request.headers.get('Sec-Fetch-Site')==='cross-site')return fail(403,'origin_denied','Send requests from this website.');
  if(Number(request.headers.get('Content-Length'))>4096)return fail(413,'too_large','The question is too long.');
  const text=await request.text();if(text.length>4096)return fail(413,'too_large','The question is too long.');
  let parsed;try{parsed=JSON.parse(text);}catch{return fail(400,'bad_request','Invalid request.');}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return fail(400,'bad_request','Invalid request.');
  if(parsed.mode==='report'&&!member.id)return fail(401,'sign_in_required','Full reports are for ID-EBP members. Sign in, or create a free account, to run one.');
  if(env.AUTH_HUMAN_CHECK_REQUIRED==='true'&&parsed.mode!=='search'&&!await assistantHumanCheck(request,env,request.headers.get('X-IDEBP-Human-Token')))return fail(400,'human_check_failed','Complete the quick check and try again.');
  body=JSON.stringify({mode:parsed.mode,question:parsed.question,...(parsed.mode==='report'&&typeof parsed.framework==='string'?{framework:parsed.framework.slice(0,20)}:{})});forward['Content-Type']='application/json';
 }
 if(route==='job'){const token=request.headers.get('X-Assistant-Token')||'';if(!/^[A-Za-z0-9-]{20,100}$/.test(token))return fail(404,'not_found','This request was not found.');forward['X-Assistant-Token']=token;}
 try{
  const reply=await fetch(ASSISTANT_ENDPOINT+sub,{method:request.method,headers:forward,body,redirect:'manual',signal:AbortSignal.timeout(20000)});
  const text=await reply.text();if(text.length>3000000)throw Error('Too large');
  let data=JSON.parse(text);
  if(route==='status'&&reply.ok)data={...data,signedIn:Boolean(member.id),humanCheck:{required:env.AUTH_HUMAN_CHECK_REQUIRED==='true',sitekey:env.TURNSTILE_SITE_KEY||null}};
  return new Response(JSON.stringify(data),{status:reply.status,headers});
 }catch{return fail(503,'unavailable','The research assistant is temporarily unavailable. Please try again.');}
}

// Channels and audio pages are server-rendered from the same public functions.
// undefined means the lookup failed; null means there is no such channel or episode.
export async function mediaForPage(path){
 // Watch and listen (/av) addresses name an item by its number alone.
 const watch=/^\/av\/watch\/([1-9][0-9]{0,11})$/.exec(path);
 const m=watch?[path,'',watch[1]]:/^\/av\/channel\/([a-z0-9-]{2,80})$/.exec(path)||/^\/channels(?:\/([a-z0-9-]{2,80})(?:\/([1-9][0-9]{0,11}))?)?$/.exec(path);if(!m)return undefined;
 const read=async(rpc,body)=>{const reply=await fetch(RESEARCH_ORIGIN+'/rest/v1/rpc/'+rpc,{method:'POST',headers:{apikey:RESEARCH_KEY,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});if(!reply.ok)throw Error('Unavailable');return reply.json();};
 try{
  if(m[2]){const episode=await read('explore_media_episode',{p_id:Number(m[2])});return episode?.channel&&(watch||episode.channel.slug===m[1])?{episode}:null;}
  const channels=(await read('explore_media_channels',{p_slug:m[1]||''})).items||[];
  if(!m[1])return {channels};
  if(!channels.length)return null;
  return {channel:channels[0],episodes:(await read('explore_media',{p_channel:m[1]})).items||[]};
 }catch{return undefined;}
}
// Pictures for the play tiles come through this Worker, so opening a page sends
// nothing about the visitor to YouTube or a podcast host. Only published items resolve.
export async function mediaImage(path,{fetchImage}){
 const video=/^\/media\/video\/([A-Za-z0-9_-]{11})\.jpg$/.exec(path),channel=/^\/media\/channel\/([a-z0-9-]{2,80})$/.exec(path);
 const missing=()=>new Response('Image not found',{status:404,headers:{'Cache-Control':'public, max-age=3600'}});
 if(!video&&!channel)return missing();
 try{
  let url;
  const row=async query=>{const reply=await fetch(RESEARCH_ORIGIN+'/rest/v1/'+query,{headers:{apikey:RESEARCH_KEY},signal:AbortSignal.timeout(6000)});if(!reply.ok)throw Error('Unavailable');return (await reply.json())[0];};
  if(video)url=await row('media_episodes?select=id,media_channels!inner(id)&limit=1&player=eq.youtube&player_id=eq.'+video[1])?`https://i.ytimg.com/vi/${video[1]}/hqdefault.jpg`:'';
  else url=(await row('media_channels?select=artwork_url&limit=1&slug=eq.'+channel[1]))?.artwork_url;
  if(!url)return missing();
  const {response,bytes}=await fetchImage(url,{maxBytes:1048576}),type=response.headers.get('Content-Type')?.split(';')[0].toLowerCase();
  if(!response.ok||!['image/png','image/jpeg','image/webp'].includes(type))return missing();
  return new Response(bytes,{headers:{'Content-Type':type,'Cache-Control':'public, max-age=3600'}});
 }catch{return new Response('Image unavailable',{status:404,headers:{'Cache-Control':'no-store'}});}
}
