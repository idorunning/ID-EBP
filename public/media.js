// Channels and audio: YouTube channels, podcasts, blogs and newsletters about policing
// research. Every video and episode plays on the page, in its owner's own player or
// straight from its owner's host. Nothing is requested from the owner's host until a
// visitor presses play, and only one item plays at a time.
import {countryFlagEmoji} from './initial-profile.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number(v||0).toLocaleString('en-GB');
const EMAIL='hello@thinkingaboutpolicing.org';
const safe=u=>{try{const x=new URL(u);return ['http:','https:'].includes(x.protocol)&&!x.username&&!x.password?x.href:'';}catch{return '';}};
const ext=(url,text,cls='')=>{const u=safe(url);return u?`<a${cls?` class="${cls}"`:''} href="${esc(u)}" target="_blank" rel="noopener noreferrer">${text}<span class="sr-only"> (opens in a new tab)</span></a>`:text;};
const date=d=>{const t=new Date(String(d||'').slice(0,10)+'T12:00:00Z');return Number.isNaN(t.getTime())?'':t.toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});};
const languages=(()=>{try{return new Intl.DisplayNames(['en-GB'],{type:'language'});}catch{return null;}})();
export const languageName=code=>{try{return languages?.of(code)||String(code).toUpperCase();}catch{return String(code||'').toUpperCase();}};
export const durationText=seconds=>{const s=Math.round(Number(seconds)||0);if(s<=0)return '';if(s<60)return s+' sec';const m=Math.round(s/60);return m<60?m+' min':Math.floor(m/60)+' hr'+(m%60?' '+m%60+' min':'');};
export const PLATFORMS={youtube:'YouTube channel',vimeo:'Vimeo channel',podcast:'Podcast',blog:'Blog',newsletter:'Newsletter'};
const HOSTS={youtube:'YouTube',vimeo:'Vimeo',spotify:'Spotify',apple:'Apple Podcasts'};
const SLUG=/^[a-z0-9]+(-[a-z0-9]+)*$/;

// /channels, /channels/<channel> and /channels/<channel>/<episode number>
export function mediaRoute(path){
 if(path==='/channels')return {view:'home'};
 const m=/^\/channels\/([^/]{2,80})(?:\/([1-9][0-9]{0,11}))?$/.exec(path);
 return m&&SLUG.test(m[1])?{view:m[2]?'episode':'channel',slug:m[1],id:m[2]||''}:null;
}
export const episodePath=e=>`/channels/${e.channel.slug}/${e.id}`;

// The player address is always built here from a checked id, never taken from data as it stands.
// YouTube is not told to start by itself: YouTube Help says a video that plays automatically adds no
// view for its owner, so the visitor presses play in YouTube's own player and the view counts.
export function playerFor(e){
 const id=String(e.playerId||'');
 if(e.player==='youtube'&&/^[A-Za-z0-9_-]{11}$/.test(id))return {type:'frame',shape:'wide',src:`https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1`};
 if(e.player==='vimeo'&&/^[0-9]{5,12}$/.test(id))return {type:'frame',shape:'wide',src:`https://player.vimeo.com/video/${id}?autoplay=1&dnt=1`};
 if(e.player==='spotify'&&/^episode\/[A-Za-z0-9]{22}$/.test(id))return {type:'frame',shape:'short',src:`https://open.spotify.com/embed/${id}`};
 const apple=/^([a-z]{2})\/(id[0-9]{5,12}\?i=[0-9]{5,16})$/.exec(id);
 if(e.player==='apple'&&apple)return {type:'frame',shape:'short',src:`https://embed.podcasts.apple.com/${apple[1]}/podcast/${apple[2]}`};
 if(e.player==='audio'&&/^https:\/\//.test(safe(e.audioUrl)))return {type:'audio',shape:'short',src:safe(e.audioUrl)};
 return null;
}
const PLAY='<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const WAVE='<svg class="media-wave" viewBox="0 0 120 40" aria-hidden="true" focusable="false"><path d="M4 17v6M12 12v16M20 6v28M28 14v12M36 9v22M44 3v34M52 13v14M60 8v24M68 15v10M76 5v30M84 11v18M92 16v8M100 9v22M108 14v12M116 18v4" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
function poster(e){
 const player=playerFor(e),video=e.kind==='video',length=durationText(e.duration);
 const art=e.player==='youtube'&&player?`<img src="/media/video/${esc(e.playerId)}.jpg" alt="" width="480" height="270" loading="lazy" decoding="async">`:video?'':WAVE;
 if(!player){const u=safe(e.url);return u?`<a class="media-poster media-poster-link${video?'':' is-audio'}" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${art}<span class="media-go">${video?'Watch':'Listen'} on the owner’s site<span class="sr-only">: ${esc(e.title)} (opens in a new tab)</span></span></a>`:'';}
 return `<button type="button" class="media-poster${video?'':' is-audio'}" data-media-play>${art}<span class="media-play">${PLAY}</span><span class="sr-only">Play: ${esc(e.title)}</span>${length?`<span class="media-length">${esc(length)}</span>`:''}</button>`;
}
export function episodeCard(e,{heading='h3',page=false,topicLinks=true}={}){
 const foreign=e.language&&e.language!=='en',translated=foreign&&e.titleEn&&e.titleEn!==e.title;
 const title=`<span${foreign?` lang="${esc(e.language)}"`:''}>${esc(e.title)}</span>`;
 const meta=[`<a href="/channels/${esc(e.channel.slug)}">${esc(e.channel.name)}</a>`,date(e.publishedOn),durationText(e.duration),foreign?esc(languageName(e.language)):''].filter(Boolean).join(' · ');
 const host=HOSTS[e.player];
 return `<article class="media-row${page?' media-row-page':''}" data-media-id="${esc(e.id)}"><div class="media-frame" data-media-frame>${poster(e)}</div><div class="media-body"><p class="media-meta"><span class="media-kind">${e.kind==='video'?'Video':'Podcast'}</span> ${meta}</p>
 <${heading}>${page?title:`<a href="${esc(episodePath(e))}">${title}</a>`}</${heading}>${translated?`<p class="small muted">${esc(e.titleEn)}</p>`:''}
 ${e.summary?`<p class="media-summary">${esc(e.summary)}</p>`:''}${e.people?.length?`<p class="small"><strong>With</strong> ${e.people.map(p=>`<a href="/channels?${esc(new URLSearchParams({q:p}))}">${esc(p)}</a>`).join(', ')}</p>`:''}
 ${e.related?.length?`<p class="small"><strong>Research discussed</strong> ${e.related.map(r=>ext(r.url,esc(r.title))+(r.year?` <span class="muted">(${esc(r.year)})</span>`:'')).join('; ')}</p>`:''}
 ${topicLinks&&e.topics?.length?`<p class="tags">${e.topics.slice(0,page?12:4).map(t=>`<a class="tag" href="/channels?${esc(new URLSearchParams({topic:t}))}">${esc(t)}</a>`).join('')}</p>`:''}
 <p class="small media-source">${ext(e.url,host?`Open on ${host}`:'Open the original page')}</p></div></article>`;
}
function channelCard(c){
 const art=c.artwork?`<img src="/media/channel/${esc(c.slug)}" alt="" width="64" height="64" loading="lazy" decoding="async" data-channel-art>`:'';
 const reading=['blog','newsletter'].includes(c.platform);
 return `<article class="channel-card"><div class="channel-art" aria-hidden="true">${art}<span>${esc((c.name.match(/[\p{L}\p{N}]/u)||['•'])[0].toUpperCase())}</span></div><div><p class="media-meta"><span class="media-kind">${esc(PLATFORMS[c.platform]||c.platform)}</span> ${c.country?`<span aria-hidden="true">${countryFlagEmoji(c.country)}</span> `:''}${esc(c.owner)}</p><h3><a href="/channels/${esc(c.slug)}">${esc(c.name)}</a></h3><p class="media-summary">${esc(c.about)}</p><p class="small muted">${[c.episodes?`${n(c.episodes)} ${c.platform==='podcast'?(c.episodes===1?'episode':'episodes'):(c.episodes===1?'video':'videos')} listed`:'',c.latestOn?'Latest '+date(c.latestOn):'',c.languages.filter(l=>l!=='en').map(languageName).map(esc).join(', ')].filter(Boolean).join(' · ')}</p>${reading?`<p class="small">${ext(c.url,`Read the ${c.platform==='blog'?'blog':'newsletter'}`)}</p>`:''}</div></article>`;
}

const KINDS={video:'Videos',audio:'Podcasts'};
export const mediaFilters=params=>{const v=(k,max)=>String(params.get(k)||'').trim().slice(0,max);return {view:params.get('view')==='all'?'all':'',q:v('q',100),kind:Object.hasOwn(KINDS,v('kind',10))?v('kind',10):'',topic:v('topic',80),language:/^[a-z]{2,3}$/.test(v('language',3))?v('language',3):'',page:Math.max(1,Math.min(1000,parseInt(params.get('page'),10)||1))};};
const query=(f,change={})=>{const next={...f,page:1,...change},p=new URLSearchParams();for(const k of ['view','q','kind','topic','language'])if(next[k])p.set(k,next[k]);if(next.page>1)p.set('page',String(next.page));return p.toString();};
const link=(base,f,change)=>{const q=query(f,change);return base+(q?'?'+q:'');};
const slot=name=>`<div class="explore-slot" data-media="${name}" aria-live="polite" aria-busy="true"><p class="explore-loading">Loading…</p></div>`;
const suggest=`mailto:${EMAIL}?subject=${encodeURIComponent('Channels and audio: suggested channel')}&body=${encodeURIComponent('Channel, podcast, blog or newsletter:\nLink:\nWho runs it, and country:\nWhy it is useful for policing research:\n')}`;
const about=`<p class="small muted explore-foot">Videos and podcasts play from the owner’s own host, so views and listens count for them. ID-EBP keeps no copy. When you press play, that host receives your request and may set its own cookies: see the <a href="/cookies">cookies notice</a>. Summaries are written for ID-EBP and may be generated automatically. Listing something does not mean ID-EBP endorses it. Run one of these, or know of another? <a href="${esc(suggest)}">Suggest a channel</a> or ask for a change or removal at <a href="mailto:${EMAIL}">${EMAIL}</a>.</p>`;

export function mediaPage(section,path,params){
 const route=mediaRoute(path);if(!route)return null;
 if(route.view!=='home')return `<div data-media="${route.view}" aria-live="polite" aria-busy="true"><section class="container page-head explore-head"><a class="breadcrumb" href="/channels">${esc(section.title)}</a><p class="explore-loading">Loading…</p></section></div><section class="container explore-narrow">${about}</section>`;
 const f=mediaFilters(params),all=f.view==='all';
 const tabs=`<nav class="explore-chips" aria-label="Show"><a href="${esc(link('/channels',f,{view:'',kind:''}))}" ${!all&&!f.kind?'aria-current="true"':''}>Everything</a>${Object.entries(KINDS).map(([k,l])=>`<a href="${esc(link('/channels',f,{view:'',kind:k}))}" ${!all&&f.kind===k?'aria-current="true"':''}>${l}</a>`).join('')}<a href="/channels?view=all" ${all?'aria-current="true"':''}>All channels</a></nav>`;
 return `<section class="container page-head explore-head"><a class="breadcrumb" href="/explore">Explore</a><p class="eyebrow">${esc(section.eyebrow)}</p><h1>${esc(section.title)}</h1><p>${esc(section.intro)}</p><p class="button-row"><a class="button button-outline" href="/av">Open the watch and listen page</a></p>${all?'':`<form class="search-form explore-search" action="/channels" role="search"><label class="sr-only" for="media-q">Search videos and podcasts</label><input id="media-q" type="search" name="q" maxlength="100" value="${esc(f.q)}" placeholder="Search by topic, speaker or title"><button class="button" type="submit">Search</button></form>`}${tabs}<div data-media-filters></div></section><section class="container explore-narrow">${slot(all?'channels':'list')}${about}</section>`;
}

function filterForm(data,f){
 const topics=data.facets?.topics||[],langs=Object.entries(data.facets?.languages||{}).sort((a,b)=>b[1]-a[1]);
 if(topics.length<2&&langs.length<2&&!f.topic&&!f.language)return '';
 const option=(value,label,current)=>`<option value="${esc(value)}"${value===current?' selected':''}>${esc(label)}</option>`;
 const missing=(value,list,label)=>value&&!list.includes(value)?option(value,label(value)+' (0)',value):'';
 return `<form class="events-filter-form media-filter-form" data-media-filter><label class="events-filter">Topic<select name="topic"><option value="">All topics</option>${topics.map(t=>option(t.topic,`${t.topic} (${n(t.n)})`,f.topic)).join('')}${missing(f.topic,topics.map(t=>t.topic),x=>x)}</select></label>${langs.length>1||f.language?`<label class="events-filter">Language<select name="language"><option value="">All languages</option>${langs.map(([l,k])=>option(l,`${languageName(l)} (${n(k)})`,f.language)).join('')}${missing(f.language,langs.map(([l])=>l),languageName)}</select></label>`:''}<button class="button button-outline button-small" type="submit">Apply</button></form>`;
}
export function mediaList(data,f,base='/channels'){
 const filtered=Boolean(f.q||f.topic||f.language||f.kind);
 if(!data.items?.length)return `<div class="empty-state"><h2>${filtered?'Nothing matches yet':'The first videos and episodes are being checked'}</h2><p>${filtered?'Try a broader topic or fewer filters.':'New ones are added as they are found and checked.'}</p>${filtered?`<a class="button button-outline" href="${esc(base)}">Show everything</a>`:'<a class="button button-outline" href="/channels?view=all">See the channels</a>'}</div>`;
 const pages=Math.ceil(data.total/data.size),kinds=f.kind==='video'?['video','videos']:f.kind==='audio'?['episode','episodes']:['video or episode','videos and episodes'];
 return `<p class="explore-count">${n(data.total)} ${kinds[data.total===1?0:1]}${f.q?` for “${esc(f.q)}”`:''}${f.topic?` on ${esc(f.topic)}`:''}</p>`+data.items.map(e=>episodeCard(e)).join('')+
 (pages>1?`<nav class="pagination" aria-label="Result pages">${data.page>1?`<a class="button button-outline" href="${esc(link(base,f,{page:data.page-1}))}">Previous</a>`:''}<span>Page ${n(data.page)} / ${n(pages)}</span>${data.page<pages?`<a class="button button-outline" href="${esc(link(base,f,{page:data.page+1}))}">Next</a>`:''}</nav>`:'');
}
export function channelList(data){
 const items=data.items||[];if(!items.length)return '<div class="empty-state"><h2>The first channels are being checked</h2><p>Please check back soon.</p></div>';
 const groups=[['Video channels',['youtube','vimeo']],['Podcasts',['podcast']],['Blogs and newsletters',['blog','newsletter']]];
 return groups.map(([title,kinds])=>{const list=items.filter(c=>kinds.includes(c.platform));return list.length?`<section class="channel-group"><h2>${title} <small>${n(list.length)}</small></h2><div class="channel-grid">${list.map(channelCard).join('')}</div></section>`:'';}).join('');
}
function channelHead(c,title){
 return `<section class="container page-head explore-head"><a class="breadcrumb" href="/channels">${esc(title)}</a><p class="eyebrow">${esc(PLATFORMS[c.platform]||c.platform)}</p><h1>${esc(c.name)}</h1><p>${esc(c.about)}</p><p class="small muted">${[esc(c.owner),c.country?`<a href="/countries/${esc(c.country.toLowerCase())}"><span aria-hidden="true">${countryFlagEmoji(c.country)}</span> ${esc(c.country)}</a>`:'',c.languages.map(languageName).map(esc).join(', ')].filter(Boolean).join(' · ')}</p>${c.topics.length?`<p class="tags">${c.topics.map(t=>`<a class="tag" href="/channels?${esc(new URLSearchParams({topic:t}))}">${esc(t)}</a>`).join('')}</p>`:''}<p class="button-row">${ext(c.url,'Go to the '+({blog:'blog',newsletter:'newsletter',podcast:'podcast'}[c.platform]||'channel'),'button button-outline')}${c.sourceSlug?`<a class="text-link" href="/source/${esc(c.sourceSlug)}">Source profile</a>`:''}</p></section>`;
}
const missing='<section class="container page-head explore-head"><a class="breadcrumb" href="/channels">Channels and audio</a><h1>This is no longer listed</h1><p>It may have been removed by its owner. <a href="/channels">See all channels and audio</a>.</p></section>';
const failed='<div class="notice"><p>This list could not be loaded just now. Please try again shortly.</p></div>';

// Used by the main search: the best three matches, with a link to the rest.
export function searchMediaSection(data,q){
 if(!data?.items?.length)return '';
 return `<div class="search-section-heading"><h2>Videos and podcasts</h2><p>${n(data.total)} found</p></div>${data.items.slice(0,3).map(e=>episodeCard(e,{topicLinks:false})).join('')}${data.total>3?`<p><a class="text-link" href="/channels?${esc(new URLSearchParams({q}))}">View all ${n(data.total)} videos and podcasts →</a></p>`:''}`;
}

// ---------------------------------------------------------------------------
// Playing. One listener for the page, so lists that fill in later work too.
// ---------------------------------------------------------------------------
const known=new Map();
export const rememberEpisodes=items=>{for(const e of items||[])known.set(String(e.id),e);};
export const isMediaPlaying=(root=document)=>Boolean(root.querySelector('[data-media-playing]'));
function stopOthers(except){
 for(const frame of document.querySelectorAll('[data-media-playing]')){
  if(frame===except)continue;
  const e=known.get(frame.closest('[data-media-id]')?.dataset.mediaId);
  frame.removeAttribute('data-media-playing');frame.className='media-frame';if(e)frame.innerHTML=poster(e);
 }
}
function play(button){
 const frame=button.closest('[data-media-frame]'),e=known.get(button.closest('[data-media-id]')?.dataset.mediaId),player=e&&playerFor(e);
 if(!frame||!player)return;
 stopOthers(frame);
 let el;
 if(player.type==='audio'){
  el=document.createElement('audio');el.controls=true;el.preload='metadata';el.src=player.src;
  el.addEventListener('error',()=>{const u=safe(e.url);frame.removeAttribute('data-media-playing');frame.innerHTML=`<p class="media-error">This episode could not be played here. ${u?ext(u,'Listen on the owner’s site'):''}</p>`;},{once:true});
 }else{
  el=document.createElement('iframe');el.src=player.src;el.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';el.allowFullscreen=true;el.referrerPolicy='strict-origin-when-cross-origin';
 }
 el.title=e.title;el.setAttribute('aria-label',(e.kind==='video'?'Video: ':'Podcast episode: ')+e.title);
 frame.dataset.mediaPlaying='';frame.className='media-frame is-playing is-'+player.shape;frame.replaceChildren(el);
 el.focus?.();if(player.type==='audio')el.play().catch(()=>{});
}
let listening=false;
export function bindPlayers(){
 if(listening)return;listening=true;
 document.addEventListener('click',event=>{const button=event.target.closest?.('[data-media-play]');if(button)play(button);});
 // A picture that cannot load leaves the plain tile or initial behind it.
 document.addEventListener('error',event=>{if(event.target.matches?.('.media-poster img,[data-channel-art]'))event.target.remove();},true);
}

export function bindMedia(section,path,params,load){
 const route=mediaRoute(path);if(!route)return;
 bindPlayers();
 const f=mediaFilters(params),box=name=>document.querySelector(`[data-media="${name}"]`);
 const fill=async(name,work)=>{const el=box(name);if(!el)return;try{const html=await work();if(el.isConnected)el.innerHTML=html;}catch{if(el.isConnected)el.innerHTML=failed;}el.removeAttribute('aria-busy');};
 const search=new URLSearchParams(query(f,{view:'',page:f.page}));
 if(route.view==='home'&&f.view==='all')void fill('channels',async()=>channelList(await load('channels')));
 else if(route.view==='home')void fill('list',async()=>{
  const data=await load('media?'+search);rememberEpisodes(data.items);
  const filters=document.querySelector('[data-media-filters]');
  if(filters){filters.innerHTML=filterForm(data,f);
   // Navigate only on Apply, so arrow keys can move through a list (WCAG 3.2.2).
   filters.querySelector('form')?.addEventListener('submit',event=>{event.preventDefault();const values=new FormData(event.currentTarget);location.href=link('/channels',f,{topic:String(values.get('topic')||''),language:String(values.get('language')||'')});});}
  return mediaList(data,f);
 });
 else if(route.view==='channel')void fill('channel',async()=>{
  search.set('channel',route.slug);
  const [channels,data]=await Promise.all([load('channels?slug='+route.slug),load('media?'+search)]);
  const c=channels.items?.[0];if(!c)return missing;
  document.title=c.name+' | ID-EBP';rememberEpisodes(data.items);
  const reading=['blog','newsletter'].includes(c.platform)&&!data.total;
  return channelHead(c,section.title)+(reading?'':`<section class="container explore-narrow">${mediaList(data,f,'/channels/'+c.slug)}</section>`);
 });
 else void fill('episode',async()=>{
  const e=await load('episode?id='+route.id);if(!e?.id)return missing;
  document.title=e.title+' | ID-EBP';rememberEpisodes([e]);
  return `<section class="container page-head explore-head"><a class="breadcrumb" href="/channels/${esc(e.channel.slug)}">${esc(e.channel.name)}</a></section><section class="container explore-narrow">${episodeCard(e,{heading:'h1',page:true})}</section>`;
 });
}

// Source profile: the owner's channels and latest items, when it has any.
export async function bindSourceMedia(load){
 const el=document.querySelector('[data-source-media]');if(!el)return;
 try{
  const list=(await load('channels')).items.filter(c=>c.sourceSlug===el.dataset.sourceMedia);if(!list.length||!el.isConnected)return;
  bindPlayers();
  const latest=(await Promise.all(list.filter(c=>c.episodes).slice(0,3).map(c=>load('media?channel='+c.slug).catch(()=>({items:[]}))))).flatMap(d=>d.items||[]).sort((a,b)=>String(b.publishedOn||'').localeCompare(String(a.publishedOn||''))).slice(0,3);
  rememberEpisodes(latest);if(!el.isConnected)return;
  el.innerHTML=`<section class="profile-section"><h2>Channels and audio</h2><div class="channel-grid">${list.map(channelCard).join('')}</div>${latest.map(e=>episodeCard(e)).join('')}</section>`;
 }catch{/* The profile is complete without this section. */}
}
