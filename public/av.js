// Watch and listen (/av): the videos and podcasts from Channels and audio, laid out as a
// place to browse and watch. Pages change without a reload, so whatever is playing carries
// on in a small player. As in media.js, nothing is requested from an owner's host until a
// visitor presses play.
import {countryFlagEmoji} from './initial-profile.js';
import {playerFor,durationText,languageName,PLATFORMS} from './media.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number(v||0).toLocaleString('en-GB');
const safe=u=>{try{const x=new URL(u);return ['http:','https:'].includes(x.protocol)&&!x.username&&!x.password?x.href:'';}catch{return '';}};
const day=d=>{const t=new Date(String(d||'').slice(0,10)+'T12:00:00Z');return d&&!Number.isNaN(t.getTime())?t.toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}):'';};
const regions=(()=>{try{return new Intl.DisplayNames(['en-GB'],{type:'region'});}catch{return null;}})();
const countryName=code=>{try{return regions?.of(code)||code;}catch{return code;}};
const HOSTS={youtube:'YouTube',vimeo:'Vimeo',spotify:'Spotify',apple:'Apple Podcasts'};
const SLUG=/^[a-z0-9]+(-[a-z0-9]+)*$/;
const ICON={play:'M8 5v14l11-7z',close:'M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z',save:'M6 3h12v18l-6-4.5L6 21z',back:'M15.5 5 17 6.5 11.5 12l5.5 5.5-1.5 1.5-7-7z',next:'M8.5 5 7 6.5 12.5 12 7 17.5 8.5 19l7-7z'};
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;

// ---- Addresses --------------------------------------------------------------
export const watchPath=id=>'/av/watch/'+encodeURIComponent(id);
export const channelPath=slug=>'/av/channel/'+encodeURIComponent(slug);
export function avRoute(path,params=new URLSearchParams()){
 if(path==='/av')return {view:['q','kind','topic','language'].some(k=>params.get(k))?'browse':'home'};
 if(['/av/channels','/av/topics','/av/saved','/av/add'].includes(path))return {view:path.slice(4)};
 const watch=/^\/av\/watch\/([1-9][0-9]{0,11})$/.exec(path);if(watch)return {view:'watch',id:watch[1]};
 const channel=/^\/av\/channel\/([^/]{2,80})$/.exec(path);return channel&&SLUG.test(channel[1])?{view:'channel',slug:channel[1]}:null;
}
export function avFilters(params){
 const v=(k,max)=>String(params.get(k)||'').trim().slice(0,max),kind=v('kind',10),language=v('language',3);
 return {q:v('q',100),kind:['video','short','audio'].includes(kind)?kind:'',topic:v('topic',80),language:/^[a-z]{2,3}$/.test(language)?language:''};
}
export function filterLink(base,f,change={}){
 const next={...f,...change},p=new URLSearchParams();for(const k of ['q','kind','topic','language'])if(next[k])p.set(k,next[k]);
 const s=p.toString();return base+(s?'?'+s:'');
}

// ---- Pieces -----------------------------------------------------------------
const tone=slug=>[...String(slug)].reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,7)%4;
let artwork=new Set(); // channels that have a picture
// A video uses its own picture. A podcast uses its cover, or its name when it has none.
function art(e,{eager=false}={}){
 const load=eager?'':' loading="lazy"',slug=e.channel.slug;
 if(e.player==='youtube'&&playerFor(e))return `<span class="art tone-${tone(slug)}"><img class="art-fill" src="/media/video/${esc(e.playerId)}.jpg" alt="" width="480" height="270"${load} decoding="async"></span>`;
 if(!artwork.has(slug))return `<span class="art tone-${tone(slug)}"><span class="art-name">${esc(e.channel.name)}</span></span>`;
 const src=`/media/channel/${esc(slug)}`;
 return `<span class="art tone-${tone(slug)}"><span class="art-name">${esc(e.channel.name)}</span><img class="art-blur" src="${src}" alt="" width="160" height="90"${load} decoding="async"><img class="art-cover" src="${src}" alt="" width="180" height="180"${load} decoding="async"></span>`;
}
function avatar(c,size=''){
 const letter=(String(c.name).match(/[\p{L}\p{N}]/u)||['•'])[0].toUpperCase();
 return `<span class="avatar ${size} tone-${tone(c.slug)}" aria-hidden="true">${letter}${artwork.has(c.slug)?`<img src="/media/channel/${esc(c.slug)}" alt="" width="96" height="96" loading="lazy" decoding="async">`:''}</span>`;
}
// A title in another language is shown in the language the visitor chose, or else in English, and
// always says that it was translated. The owner's own title is on the item's page, and on hover elsewhere.
let reading='en'; // the language chosen for titles and summaries
export function titleOf(e,language=reading){
 const own=e.language||'en',chosen=language!=='en'&&e.translation?.language===language&&own!==language?e.translation.title:'';
 const text=own===language?e.title:chosen||(own!=='en'&&e.titleEn)||e.title,translated=text!==e.title;
 const attr=l=>l&&l!=='en'?` lang="${esc(l)}"`:'',original=`<span${attr(own)}>${esc(e.title)}</span>`;
 return {translated,text,original,main:translated?`<span title="${esc(e.title)}"${attr(chosen?language:'en')}>${esc(text)}</span>`:original};
}
export function summaryOf(e,language=reading){
 const own=language!=='en'&&e.translation?.language===language?e.translation.summary:'';
 return own?`<p lang="${esc(language)}" dir="auto">${esc(own)}</p><p class="translated"><strong>Translated</strong> from English</p>`:e.summary?`<p>${esc(e.summary)}</p>`:'';
}
const translatedFrom=e=>`<strong>Translated</strong> from ${esc(languageName(e.language))}`;
export const isShort=e=>e.kind==='video'&&e.duration>0&&e.duration<=180;
const facts=(...list)=>list.filter(Boolean).map(x=>`<span>${x}</span>`).join('');
const shareText=k=>k?`${n(k)} ${k===1?'share':'shares'}`:'';
const saveButton=(e,cls)=>`<button type="button" class="${cls}" data-save="${esc(e.id)}" aria-pressed="false">${icon('save')}<span data-save-text>Save</span><span class="sr">: ${esc(titleOf(e).text)}</span></button>`;
export function card(e,{showChannel=true,level='h3',list=false}={}){
 const {main,translated}=titleOf(e),length=durationText(e.duration),foreign=e.language&&e.language!=='en';
 return `<article class="card${list?' card-list':''}"><a class="thumb" href="${watchPath(e.id)}" data-play="${esc(e.id)}" tabindex="-1" aria-hidden="true">${art(e)}<span class="thumb-go">${icon('play')}</span>${length?`<span class="thumb-time">${esc(length)}</span>`:''}${e.kind==='audio'?'<span class="thumb-kind">Podcast</span>':''}</a>${saveButton(e,'thumb-save')}
 <div class="card-text">${showChannel&&!list?`<a class="card-avatar" href="${channelPath(e.channel.slug)}" tabindex="-1" aria-hidden="true">${avatar(e.channel)}</a>`:''}<div><${level} class="card-title"><a href="${watchPath(e.id)}">${main}</a></${level}>${translated?`<p class="translated">${translatedFrom(e)}</p>`:''}
 ${showChannel?`<p class="card-channel"><a href="${channelPath(e.channel.slug)}">${esc(e.channel.name)}</a></p>`:''}<p class="facts">${facts(day(e.publishedOn),foreign&&!translated?esc(languageName(e.language)):'',shareText(e.shares))}<span class="sr">${e.kind==='video'?'Video':'Podcast episode'}${length?', '+esc(length):''}</span></p></div></div></article>`;
}
const cards=(items,options)=>items.map(e=>card(e,options)).join('');
const waiting=(count=8,cls='grid')=>`<div class="${cls} waiting" aria-hidden="true">${'<div class="card"><span class="thumb"></span><i></i><i></i></div>'.repeat(count)}</div>`;
const failed='<div class="empty"><h2>This could not be loaded</h2><p>Check your connection, then try again.</p><button class="button" type="button" data-retry>Try again</button></div>';
const notListed='<div class="empty"><h1>This is no longer listed</h1><p>Its owner may have removed it.</p><a class="button" href="/av">See what’s new</a></div>';
function shelf(title,href,items,{id=''}={}){
 return `<section class="shelf"${id?` id="${id}"`:''}><div class="shelf-head"><h2>${href?`<a href="${esc(href)}">${esc(title)}</a>`:esc(title)}</h2><div class="shelf-move"><button type="button" data-move="-1" aria-label="Scroll ${esc(title)} back">${icon('back')}</button><button type="button" data-move="1" aria-label="Scroll ${esc(title)} forward">${icon('next')}</button></div></div><div class="row">${items}</div></section>`;
}
// Newest first, but no more than two in a row of shelves from any one channel.
export function mixed(items,limit,each=2){
 const seen=new Map(),out=[];for(const e of items){const k=e.channel.slug,c=seen.get(k)||0;if(c<each){seen.set(k,c+1);out.push(e);if(out.length===limit)break;}}return out;
}
export function totals(channels,facets){
 const listed=channels.filter(c=>c.episodes>0);
 return {items:Object.values(facets?.kinds||{}).reduce((a,b)=>a+b,0),channels:listed.length,countries:new Set(listed.map(c=>c.country).filter(Boolean)).size,languages:Object.keys(facets?.languages||{}).length};
}

// ---- Views ------------------------------------------------------------------
// The owner's rights and income, said in the same words everywhere. Checked against YouTube Help: a play
// counts as a view when the visitor starts it in YouTube's player, and the site that embeds it earns nothing.
const CREDIT=`<section class="credit"><h2>All credit goes to the people who made these</h2><p>ID-EBP helps you find videos and podcasts. It does not host, copy or own them. Credit and rights belong to the people and organisations that made them. Everything plays from the owner’s own host, so views, listens and any income from them stay with the owner and their host.</p><p>ID-EBP carries no advertising, takes no payment to list or play anything, and earns nothing from what you watch or hear. Any adverts in a video or episode are placed by its owner or host. <a href="/av/add">Run a YouTube channel? Send us a video</a></p></section>`;
function homeView(channels,video,audio,short){
 const t=totals(channels,video.facets),covers=channels.filter(c=>c.artwork&&c.episodes>0).slice(0,24),topics=video.facets.topics;
 return `<section class="opening"><div class="opening-text"><h1>Watch and listen to policing research</h1><p>${n(t.items)} talks, lectures and podcast episodes from ${n(t.channels)} channels in ${n(t.countries)} countries and ${n(t.languages)} languages. Free to watch, listen and share. Members can save and tag them too.</p><p class="opening-go"><button class="button" type="button" data-random>Pick one for me</button><a class="button button-quiet" href="/av/channels">See all channels</a></p></div>
 <div class="wall" aria-hidden="true">${covers.map(c=>`<a href="${channelPath(c.slug)}" tabindex="-1" title="${esc(c.name)}">${avatar(c,'avatar-tile')}</a>`).join('')}</div></section>
 <nav class="chips" aria-label="Popular topics">${topics.slice(0,14).map(x=>`<a href="${esc(filterLink('/av',{},{topic:x.topic}))}">${esc(x.topic)}</a>`).join('')}<a href="/av/topics">All topics</a></nav>
 ${CREDIT}${shelf('New videos','/av?kind=video',cards(mixed(video.items,12)))}${short.items.length?shelf('Short videos, 3 minutes or less','/av?kind=short',cards(mixed(short.items,12))):''}${shelf('New podcast episodes','/av?kind=audio',cards(mixed(audio.items,12)))}
 ${topics.slice(0,6).map(x=>`<div data-topic-shelf="${esc(x.topic)}">${shelf(x.topic,'#',waiting(5,'row-wait'))}</div>`).join('')}
 <section class="shelf"><div class="shelf-head"><h2>Browse by language</h2></div>${languageList(video.facets)}</section>`;
}
const languageList=facets=>`<ul class="tiles">${Object.entries(facets.languages||{}).sort((a,b)=>b[1]-a[1]).map(([l,k])=>`<li><a href="${esc(filterLink('/av',{},{language:l}))}"><strong>${esc(languageName(l))}</strong><span>${n(k)}</span></a></li>`).join('')}</ul>`;
const option=(value,label,current)=>`<option value="${esc(value)}"${value===current?' selected':''}>${esc(label)}</option>`;
export function browseTitle(f){
 const what=f.kind==='short'?'Short videos':f.kind==='video'?'Videos':f.kind==='audio'?'Podcast episodes':'Videos and podcasts';
 return (f.q?`${what} matching “${f.q}”`:f.topic||(f.language?`${what} in ${languageName(f.language)}`:what));
}
export function browseView(data,f,base='/av',heading=true){
 const kinds=[['','All'],['video','Videos'],...(base==='/av'||f.kind==='short'?[['short','Short videos']]:[]),['audio','Podcasts']],count=k=>k?data.facets.kinds?.[k]||0:Object.values(data.facets.kinds||{}).reduce((a,b)=>a+b,0);
 const both=(count('video')&&count('audio'))||f.kind,topics=data.facets.topics||[],langs=Object.entries(data.facets.languages||{}).sort((a,b)=>b[1]-a[1]);
 const missing=(value,list,label)=>value&&!list.includes(value)?option(value,label(value),value):'';
 const bar=`<div class="bar">${both?`<nav class="chips" aria-label="Show">${kinds.map(([k,l])=>`<a href="${esc(filterLink(base,f,{kind:k}))}"${f.kind===k?' aria-current="true"':''}>${l}</a>`).join('')}</nav>`:''}
 <form class="pick" data-pick="${esc(base)}">${topics.length?`<label>Topic <select name="topic">${option('','Any topic',f.topic)}${missing(f.topic,topics.map(t=>t.topic),x=>x)}${topics.map(t=>option(t.topic,`${t.topic} (${n(t.n)})`,f.topic)).join('')}</select></label>`:''}${langs.length>1||f.language?`<label>Language <select name="language">${option('','Any language',f.language)}${missing(f.language,langs.map(([l])=>l),languageName)}${langs.map(([l,k])=>option(l,`${languageName(l)} (${n(k)})`,f.language)).join('')}</select></label>`:''}<button class="button button-quiet" type="submit">Apply</button></form></div>`;
 const elsewhere=f.q||f.topic?`<p class="elsewhere"><a href="/research?${esc(new URLSearchParams({q:f.q||f.topic}))}">Search the research on ${esc(f.q||f.topic)}</a></p>`:'';
 const found=`${n(data.total)} ${f.kind==='short'?(data.total===1?'video':'videos')+' of 3 minutes or less':f.kind==='video'?(data.total===1?'video':'videos'):f.kind==='audio'?(data.total===1?'episode':'episodes'):(data.total===1?'video or episode':'videos and episodes')}`;
 return `${heading?`<header class="page"><h1>${esc(browseTitle(f))}</h1><p>${found}</p>${elsewhere}</header>`:''}${bar}${data.items.length?`<div class="grid" data-results>${cards(data.items,{showChannel:base==='/av',level:'h2'})}</div>${more(data)}`:`<div class="empty"><h2>Nothing matches</h2><p>Try a broader word, or remove a filter.</p><a class="button" href="${esc(base)}">Show everything</a></div>`}`;
}
const more=data=>data.page*data.size<data.total?`<p class="more"><button class="button button-quiet" type="button" data-more="${data.page+1}">Show more</button></p>`:'';
function channelsView(channels,f){
 const all=channels.filter(c=>c.episodes>0),tally=key=>{const m=new Map();for(const c of all)for(const v of [].concat(c[key]||[]))m.set(v,(m.get(v)||0)+1);return [...m].sort((a,b)=>b[1]-a[1]);};
 const video=c=>['youtube','vimeo'].includes(c.platform);
 const shown=all.filter(c=>(!f.kind||(f.kind==='video')===video(c))&&(!f.country||c.country===f.country)&&(!f.language||c.languages.includes(f.language)));
 const link=change=>{const p=new URLSearchParams();for(const [k,v] of Object.entries({...f,...change}))if(v)p.set(k,v);const s=p.toString();return '/av/channels'+(s?'?'+s:'');};
 return `<header class="page"><h1>Channels</h1><p>${n(shown.length)} ${shown.length===1?'channel':'channels'}${f.country?' in '+esc(countryName(f.country)):''}</p></header>
 <div class="bar"><nav class="chips" aria-label="Show">${[['','All'],['video','Video channels'],['audio','Podcasts']].map(([k,l])=>`<a href="${esc(link({kind:k}))}"${f.kind===k?' aria-current="true"':''}>${l}</a>`).join('')}</nav><form class="pick" data-pick="/av/channels"><label>Country <select name="country">${option('','Any country',f.country)}${tally('country').map(([c,k])=>option(c,`${countryName(c)} (${n(k)})`,f.country)).join('')}</select></label><label>Language <select name="language">${option('','Any language',f.language)}${tally('languages').map(([l,k])=>option(l,`${languageName(l)} (${n(k)})`,f.language)).join('')}</select></label><button class="button button-quiet" type="submit">Apply</button></form></div>
 ${shown.length?`<ul class="channels">${shown.map(c=>`<li><a href="${channelPath(c.slug)}">${avatar(c,'avatar-large')}<strong>${esc(c.name)}</strong><span>${esc(c.owner)}</span><span class="facts">${facts(c.country?`${countryFlagEmoji(c.country)} ${esc(countryName(c.country))}`:'',`${n(c.episodes)} ${video(c)?(c.episodes===1?'video':'videos'):(c.episodes===1?'episode':'episodes')}`)}</span></a></li>`).join('')}</ul>`:'<div class="empty"><h2>No channels match</h2><p>Remove a filter to see more.</p><a class="button" href="/av/channels">Show all channels</a></div>'}`;
}
const topicsView=facets=>`<header class="page"><h1>Topics</h1><p>Choose a subject to see every video and episode about it.</p></header><ul class="tiles">${facets.topics.map(x=>`<li><a href="${esc(filterLink('/av',{},{topic:x.topic}))}"><strong>${esc(x.topic)}</strong><span>${n(x.n)}</span></a></li>`).join('')}</ul><section class="shelf"><div class="shelf-head"><h2>Languages</h2></div>${languageList(facets)}</section>`;
function channelView(c,data,f){
 const out=safe(c.url);
 return `<header class="channel-head">${avatar(c,'avatar-huge')}<div><h1>${esc(c.name)}</h1><p class="facts">${facts(esc(PLATFORMS[c.platform]||c.platform),esc(c.owner),c.country?`<a href="/av/channels?country=${esc(c.country)}">${countryFlagEmoji(c.country)} ${esc(countryName(c.country))}</a>`:'',`${n(c.episodes)} listed`)}</p><p class="channel-about">${esc(c.about)}</p><p class="actions">${out?`<a class="button" href="${esc(out)}" target="_blank" rel="noopener noreferrer">${c.platform==='youtube'?'Subscribe on YouTube':c.platform==='podcast'?'Follow the podcast':'Go to the channel'}<span class="sr"> (opens in a new tab)</span></a>`:''}${c.sourceSlug?`<a class="button button-quiet" href="/source/${esc(c.sourceSlug)}">Source profile</a>`:''}</p></div></header>${browseView(data,f,channelPath(c.slug),false)}`;
}
export function watchView(e){
 const added=(e.memberTopics||[]).filter(t=>!e.topics?.includes(t)),chip=t=>`<a href="${esc(filterLink('/av',{},{topic:t}))}">${esc(t)}</a>`;
 const {main,translated,original}=titleOf(e),player=playerFor(e),url=safe(e.url),host=HOSTS[e.player],length=durationText(e.duration),video=e.kind==='video';
 const poster=player?`<button type="button" class="poster" data-start="${esc(e.id)}">${art(e,{eager:true})}<span class="poster-go">${icon('play')}</span><span class="sr">Play ${esc(e.title)}</span></button>`
  :`<a class="poster" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${art(e,{eager:true})}<span class="poster-link">${video?'Watch':'Listen'} on the owner’s site</span><span class="sr"> (opens in a new tab)</span></a>`;
 return `<div class="poster-box" data-poster>${poster}</div><article class="about"><h1>${main}</h1>${translated?`<p class="translated">${translatedFrom(e)}. Original title: ${original}</p>`:''}
 <div class="about-bar"><a class="about-channel" href="${channelPath(e.channel.slug)}">${avatar(e.channel)}<span><strong>${esc(e.channel.name)}</strong><span>${esc(e.channel.owner)}</span></span></a><p class="actions">${saveButton(e,'button button-quiet save')}<button class="button button-quiet" type="button" data-share="${esc(e.id)}">Share</button>${url?`<a class="button button-quiet" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${e.player==='youtube'?'Like or comment on YouTube':host?'Open on '+host:'Original page'}<span class="sr"> (opens in a new tab)</span></a>`:''}</p></div>
 <div class="notes"><p class="facts">${facts(video?'Video':'Podcast episode',day(e.publishedOn),esc(length),e.language?esc(languageName(e.language)):'')}<span data-shares title="Shares made from ID-EBP">${shareText(e.shares)}</span></p>${summaryOf(e)}
 <p class="made-by">Made by ${esc(e.channel.owner)}. All credit, ${video?'views':'listens'} and any income stay with the owner and their host. ID-EBP only helps you find it.</p>
 ${e.people?.length?`<h2>People</h2><p class="chips">${e.people.map(p=>`<a href="${esc(filterLink('/av',{},{q:p}))}">${esc(p)}</a>`).join('')}</p>`:''}
 ${e.related?.length?`<h2>Research discussed</h2><ul>${e.related.map(r=>{const u=safe(r.url);return `<li>${u?`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}<span class="sr"> (opens in a new tab)</span></a>`:esc(r.title)}${r.year?` (${esc(r.year)})`:''}</li>`;}).join('')}</ul>`:''}
 ${e.topics?.length?`<h2>Topics</h2><p class="chips">${e.topics.map(chip).join('')}</p>`:''}
 <div data-member-topics>${memberTopics(added)}</div><div data-tagging><button class="button button-tag" type="button" data-tag="${esc(e.id)}">Add a tag</button></div>
 ${e.topics?.length?`<p class="notes-research"><a href="/research?${esc(new URLSearchParams({q:e.topics[0]}))}">Search the research on ${esc(e.topics[0].toLowerCase())}</a></p>`:''}</div></article><aside class="up-next" aria-label="Up next"><h2>${isShort(e)?'More short videos':'Up next'}</h2><div data-next>${waiting(6,'next-wait')}</div></aside>`;
}
// ---- Members -----------------------------------------------------------------
const topicChips=list=>`<p class="chips">${list.map(t=>`<a href="${esc(filterLink('/av',{},{topic:t}))}">${esc(t)}</a>`).join('')}</p>`;
function memberTopics(list){return list.length?`<h2>Tagged by members</h2>${topicChips(list)}`:'';}
const TAG_LIMIT=5;
export function tagForm(id,topics,mine){
 return `<form class="tag-form" data-tag-form="${esc(id)}"><fieldset><legend>Choose up to ${TAG_LIMIT} topics</legend><p>Everyone can see the topics members choose, but not who chose them.</p><div class="tag-list">${topics.map(t=>`<label><input type="checkbox" name="topic" value="${esc(t)}"${mine.includes(t)?' checked':''}>${esc(t)}</label>`).join('')}</div></fieldset><p class="actions"><button class="button" type="submit">Save tags</button><button class="button button-quiet" type="button" data-tag-close>Cancel</button></p><p role="alert" data-problem></p></form>`;
}
const signInView=text=>`<div class="empty"><h1>${text}</h1><p>Accounts are free. Watching, listening and sharing never need one.</p><p class="actions actions-middle"><a class="button" href="/login" data-sign-in>Sign in</a><a class="button button-quiet" href="/register" data-sign-in>Create an account</a></p></div>`;
export function savedView(mine,items,topic,pages){
 const tags=[...new Set(Object.values(mine.tags).flat())].sort(),total=topic?Object.values(mine.tags).filter(t=>t.includes(topic)).length:mine.saved.length;
 return `<header class="page"><h1>${topic?'Your tag: '+esc(topic):'Saved'}</h1><p>${n(total)} ${topic?'tagged':'saved'} by you. Only you can see this page.</p></header>
 ${tags.length?`<nav class="chips saved-tags" aria-label="Your tags"><a href="/av/saved"${topic?'':' aria-current="true"'}>All saved</a>${tags.map(t=>`<a href="/av/saved?topic=${esc(encodeURIComponent(t))}"${t===topic?' aria-current="true"':''}>${esc(t)}</a>`).join('')}</nav>`:''}
 ${items.length?`<div class="grid">${cards(items,{level:'h2'})}</div>${total>pages*48?'<p class="more"><button class="button button-quiet" type="button" data-more-saved>Show more</button></p>':''}`:`<div class="empty"><h2>${topic?'Nothing has this tag':'Nothing saved yet'}</h2><p>${topic?'Choose another tag.':'Press Save on any video or podcast episode to keep it here.'}</p><a class="button" href="/av">Find something to watch</a></div>`}`;
}
const DECLINED={not_policing:'It is not about policing research, evidence or practice.',personal_channel:'We list channels run by organisations, not personal channels.',unavailable:'The video could not be opened.',no_embedding:'The video does not allow other websites to play it.',other:'It does not meet the listing policy.'};
export function addView(sent){
 return `<header class="page"><h1>Send us a YouTube video</h1></header><div class="add"><form data-add-form><p>For people who run an organisation’s YouTube channel. We check each video and list it if it is about policing research, evidence or practice. It keeps playing from your channel, so you keep the views, the credit and any income. We never take a copy.</p>
 <label for="video-url">YouTube address</label><input id="video-url" name="url" type="url" required maxlength="500" placeholder="https://www.youtube.com/watch?v=" autocomplete="off">
 <label class="add-check"><input type="checkbox" name="owner" required><span>I run this channel, or I work for the organisation that does.</span></label>
 <button class="button" type="submit">Send video</button><p role="alert" data-problem></p><p class="add-note">It is free, and nobody can pay to be listed. See the <a href="/listing-policy">listing policy</a>.</p></form>
 <section><h2>Videos you have sent</h2>${sent.length?`<ul class="sent">${sent.map(v=>`<li><strong>${esc(v.title)}</strong><span>${esc(v.channel)}, sent ${day(v.createdAt)}</span><p>${v.state==='listed'&&v.episodeId?`Listed. <a href="${watchPath(v.episodeId)}">See it here</a>`:v.state==='declined'?`Not listed. ${esc(DECLINED[v.reason]||DECLINED.other)}`:v.state==='removed'?'No longer listed.':'Waiting to be checked. We check new videos each night.'}</p></li>`).join('')}</ul>`:'<p>None yet.</p>'}</section></div>`;
}
// Up next: the same subject from other channels, alternating with more from this channel.
export function upNext(e,sameTopic,sameChannel,limit=14){
 const topic=mixed(sameTopic.filter(x=>x.id!==e.id&&x.channel.slug!==e.channel.slug),limit),own=sameChannel.filter(x=>x.id!==e.id),seen=new Set(),out=[];
 for(let i=0;out.length<limit&&(i<topic.length||i<own.length);i++)for(const x of [topic[i],own[i]])if(x&&!seen.has(x.id)&&out.length<limit){seen.add(x.id);out.push(x);}
 return out;
}

// ---- The page ---------------------------------------------------------------
function start(){
 const $=s=>document.querySelector(s),view=$('#view'),stage=$('#stage'),host=$('#player'),field=$('#q');
 const cache=new Map(),known=new Map(),opened=new Map();
 let turn=0,now=null,route=null,here=location.pathname+location.search;
 const member={user:null,csrf:'',mine:null,failed:false},languagePick=$('#reading');
 try{const kept=localStorage.getItem('idebp-av-language');if(/^[a-z]{2,3}$/.test(kept||''))reading=kept;}catch{/* Storage may be off. */}
 const load=endpoint=>{
  const hit=cache.get(endpoint);if(hit&&Date.now()-hit.at<300000)return hit.work;
  const work=fetch('/api/explore/'+endpoint,{headers:{Accept:'application/json'}}).then(r=>{if(!r.ok)throw Error('unavailable');return r.json();}).then(d=>{for(const e of d?.items||[])if(e.channel)known.set(String(e.id),e);return d;});
  work.catch(()=>cache.delete(endpoint));cache.set(endpoint,{at:Date.now(),work});return work;
 };
 const query=f=>new URLSearchParams(Object.entries({...f,show:reading==='en'?'':reading}).filter(([,v])=>v));
 const media=f=>load('media?'+query(f));
 const channels=async()=>{const items=(await load('channels')).items||[];artwork=new Set(items.filter(c=>c.artwork).map(c=>c.slug));return items;};
 const say=text=>{$('#say').textContent=text;};

 // ---- Members. Watching, listening and sharing work without any of this.
 async function call(path,method='GET',body){
  const headers={Accept:'application/json'};if(member.user)headers['X-IDEBP-Account']=member.user.id;if(body!==undefined)headers['Content-Type']='application/json';if(method!=='GET'&&member.csrf)headers['X-CSRF-Token']=member.csrf;
  const reply=await fetch('/api'+path,{method,headers,credentials:'same-origin',cache:'no-store',...(body===undefined?{}:{body:JSON.stringify(body)})});
  let data=null;try{data=await reply.json();}catch{/* Reported as a failure below. */}
  if(!reply.ok||!data)throw Object.assign(Error('request_failed'),{status:reply.status,code:data?.error?.code||'',text:data?.error?.message||''});
  return data;
 }
 let mineWork=null;
 const loadMine=()=>{
  if(!member.user)return Promise.resolve(null);
  if(!mineWork){mineWork=call('/media/mine').then(d=>{member.mine=d;paint();return d;});mineWork.catch(()=>{mineWork=null;});}
  return mineWork;
 };
 const signedIn=call('/session').then(d=>{
  member.user=d.user||null;member.csrf=d.csrfToken||'';if(!member.user)return;
  const link=$('#account');link.href='/account';link.textContent='Your account';link.removeAttribute('data-sign-in');loadMine().catch(()=>{});
 }).catch(()=>{member.failed=true;});
 function paint(root=document){
  const saved=new Set((member.mine?.saved||[]).map(String));
  for(const b of root.querySelectorAll('[data-save]')){const on=saved.has(b.dataset.save);b.setAttribute('aria-pressed',String(on));b.querySelector('[data-save-text]').textContent=on?'Saved':'Save';}
 }
 const problem=error=>error?.code==='rate_limited'?'That is a lot of changes at once. Please wait a while and try again.':[401,403,409].includes(error?.status)?'Please reload this page and sign in again.':'This could not be saved. Check your connection and try again.';
 const comeBack=()=>{try{sessionStorage.setItem('idebp-after-sign-in','av:'+location.pathname);}catch{/* They can come back by hand. */}};
 let noticeTimer;function notice(text){const box=$('#notice');box.textContent=text;box.hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{box.hidden=true;},6000);}
 async function needMember(what){
  await signedIn;
  if(!member.user){if(member.failed)notice('Member accounts cannot be reached just now. Please try again later.');else{const box=$('#ask');box.querySelector('h2').textContent=what;box.showModal();}return null;}
  try{return await loadMine();}catch(error){notice(problem(error));return null;}
 }
 async function toggleSave(button){
  const id=button.dataset.save;if(button.disabled)return;button.disabled=true;
  try{
   const mine=await needMember('Sign in to save this');if(!mine)return;
   const on=!mine.saved.map(String).includes(id),set=yes=>{mine.saved=mine.saved.filter(x=>String(x)!==id);if(yes)mine.saved.unshift(Number(id));paint();};
   set(on);
   try{await call('/media/saved/'+id,on?'PUT':'DELETE');say(on?'Saved':'Removed from saved');}catch(error){set(!on);notice(problem(error));}
  }finally{button.disabled=false;}
 }
 // Counting must never get in the way of sharing, so a failure is ignored.
 const countShare=id=>call('/media/share','POST',{id:Number(id)}).then(d=>{
  if(!d.counted)return;const e=known.get(id);if(e)e.shares=d.shares;
  const at=view.querySelector('[data-shares]');if(at&&route?.view==='watch'&&route.id===id)at.textContent=shareText(d.shares);
 }).catch(()=>{});
 function closeTags(box,id){box.innerHTML=`<button class="button button-tag" type="button" data-tag="${esc(id)}">${member.mine?.tags[id]?.length?'Change your tags':'Add a tag'}</button>`;box.firstElementChild.focus();}
 function limitTags(form){const full=form.querySelectorAll(':checked').length>=TAG_LIMIT;for(const x of form.querySelectorAll('input'))x.disabled=full&&!x.checked;}
 async function send(form,work){
  const button=form.querySelector('[type=submit]'),box=form.querySelector('[data-problem]');button.disabled=true;box.textContent='';
  try{await work();}catch(error){box.textContent=error.code==='already_submitted'?'This video has already been sent to us.':['invalid_video','video_unavailable','video_check_unavailable','owner_required'].includes(error.code)?error.text:problem(error);button.disabled=false;}
 }

 // The player element never moves in the document, because moving an iframe reloads it.
 // It sits in the watch page's grid, or is fixed to the corner on every other page.
 function placePlayer(){
  const full=Boolean(now&&route?.view==='watch'&&route.id===String(now.id));
  host.hidden=!now;host.classList.toggle('is-full',full);host.classList.toggle('is-mini',Boolean(now)&&!full);
  document.body.classList.toggle('has-mini',Boolean(now)&&!full);
  const poster=view.querySelector('[data-poster]');if(poster)poster.hidden=full;
 }
 function play(e){
  const player=playerFor(e);if(!player)return false;
  if(now&&String(now.id)===String(e.id)){placePlayer();return true;}
  now=e;
  const {main}=titleOf(e);
  host.className='player is-'+(player.type==='audio'?'audio':player.shape)+' tone-'+tone(e.channel.slug);
  host.innerHTML=`<div class="player-screen">${player.type==='audio'?art(e,{eager:true}):''}</div><div class="player-bar"><p><a href="${watchPath(e.id)}">${main}</a><span>${esc(e.channel.name)}</span></p><button type="button" data-stop aria-label="Close player">${icon('close')}</button></div>`;
  let el;
  if(player.type==='audio'){
   el=document.createElement('audio');el.controls=true;el.preload='metadata';el.src=player.src;
   el.addEventListener('error',()=>{if(now!==e)return;const url=safe(e.url);el.replaceWith(Object.assign(document.createElement('p'),{className:'player-error',innerHTML:`This episode could not be played here.${url?` <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Listen on the owner’s site</a>`:''}`}));},{once:true});
  }else{
   el=document.createElement('iframe');el.src=player.src;el.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';el.allowFullscreen=true;el.referrerPolicy='strict-origin-when-cross-origin';
  }
  el.title=e.title;el.setAttribute('aria-label',(e.kind==='video'?'Video: ':'Podcast episode: ')+e.title);
  host.firstElementChild.append(el);placePlayer();
  if(player.type==='audio'){
   el.play().catch(()=>{});
   if('mediaSession' in navigator&&window.MediaMetadata)navigator.mediaSession.metadata=new MediaMetadata({title:e.title,artist:e.channel.name,...(artwork.has(e.channel.slug)?{artwork:[{src:'/media/channel/'+e.channel.slug}]}:{})});
  }
  return true;
 }
 function stop(){now=null;host.replaceChildren();if('mediaSession' in navigator)navigator.mediaSession.metadata=null;placePlayer();}

 function mark(params){
  const kind=params.get('kind'),plain=!params.get('q')&&!params.get('topic')&&!params.get('language');
  const current=route?.view==='home'?'home':route?.view==='browse'&&plain?kind:['channels','topics','saved','add'].includes(route?.view)?route.view:'';
  for(const a of document.querySelectorAll('.side a[data-nav],.side-topics a')){const on=a.dataset.nav?a.dataset.nav===current:route?.view==='browse'&&a.dataset.topic===params.get('topic');on?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current');}
  field.value=route?.view==='browse'?params.get('q')||'':'';
 }
 async function build(params){
  const f=avFilters(params);
  if(!route)return {title:'Not found',html:notListed};
  if(route.view==='home'){
   const [list,video,audio,short]=await Promise.all([channels(),media({kind:'video',size:'36'}),media({kind:'audio',size:'36'}),media({kind:'short',size:'36'}).catch(()=>({items:[]}))]);
   return {title:'Watch and listen to policing research',html:homeView(list,video,audio,short)};
  }
  if(route.view==='channels'){const country=(params.get('country')||'').toUpperCase();return {title:'Channels',html:channelsView(await channels(),{kind:f.kind,country:/^[A-Z]{2}$/.test(country)?country:'',language:f.language})};}
  if(route.view==='topics')return {title:'Topics',html:topicsView((await media({kind:'video',size:'36'})).facets)};
  if(route.view==='watch'){
   const [e]=await Promise.all([known.get(route.id)||load('episode?'+query({id:route.id})),channels().catch(()=>[])]);
   if(!e?.id)return {title:'Not found',html:notListed};
   known.set(String(e.id),e);return {title:titleOf(e).text,html:watchView(e),after:()=>fillNext(e)};
  }
  if(route.view==='saved'||route.view==='add'){
   await signedIn;const saved=route.view==='saved',title=saved?'Saved':'Send us a YouTube video';
   if(!member.user&&!member.failed)return {title,html:signInView(saved?'Sign in to see what you saved':'Sign in to send us a video')};
   const mine=await loadMine();if(!mine)throw Error('unavailable');
   if(!saved)return {title,html:addView(mine.submissions)};
   const topic=params.get('topic')||'',ids=topic?Object.keys(mine.tags).filter(id=>mine.tags[id].includes(topic)):mine.saved,pages=opened.get(here)||1;
   await channels().catch(()=>[]);
   const sets=await Promise.all(Array.from({length:Math.min(pages,Math.ceil(ids.length/48))},(_,i)=>load('items?'+query({ids:ids.slice(i*48,i*48+48).join(',')}))));
   return {title,html:savedView(mine,sets.flatMap(x=>x.items),topic,pages)};
  }
  const base=route.view==='channel'?{...f,channel:route.slug}:f,pages=opened.get(here)||1;
  const [list,...sets]=await Promise.all([channels(),...Array.from({length:pages},(_,i)=>media({...base,size:'24',page:i?String(i+1):''}))]);
  const data={...sets.at(-1),items:sets.flatMap(s=>s.items)};
  if(route.view==='browse')return {title:browseTitle(f),html:browseView(data,f)};
  const c=list.find(x=>x.slug===route.slug);
  return c?{title:c.name,html:channelView(c,data,f)}:{title:'Not found',html:notListed};
 }
 async function fillNext(e){
  const box=view.querySelector('[data-next]');if(!box)return;
  try{
   if(isShort(e)){const items=(await media({kind:'short',size:'48'})).items.filter(x=>x.id!==e.id);if(items.length){if(box.isConnected){box.innerHTML=cards(mixed(items,14,3),{list:true});paint(box);}return;}}
   const [topic,own]=await Promise.all([media({topic:e.topics?.[0]||'',size:'36'}),media({channel:e.channel.slug,size:'12'})]);
   if(box.isConnected){box.innerHTML=cards(upNext(e,topic.items,own.items),{list:true});paint(box);}
  }catch{if(box.isConnected)box.innerHTML='<p>More videos could not be loaded just now.</p>';}
 }
 // Topic rows further down the home page load as they come near the screen.
 function fillShelves(){
  const boxes=view.querySelectorAll('[data-topic-shelf]');if(!boxes.length)return;
  const watcher=new IntersectionObserver(list=>{for(const entry of list)if(entry.isIntersecting){watcher.unobserve(entry.target);const box=entry.target,topic=box.dataset.topicShelf;
   media({topic,size:'36'}).then(d=>{if(box.isConnected){box.innerHTML=shelf(topic,filterLink('/av',{},{topic}),cards(mixed(d.items,12)));paint(box);}}).catch(()=>box.remove());}},{rootMargin:'500px'});
  boxes.forEach(b=>watcher.observe(b));
 }
 async function render({scroll=0,focus=false}={}){
  const mine=++turn,params=new URLSearchParams(location.search);here=location.pathname+location.search;route=avRoute(location.pathname,params);
  const watch=route?.view==='watch';
  stage.classList.toggle('is-watch',watch);
  view.setAttribute('aria-busy','true');view.innerHTML=watch?`<div class="poster-box" data-poster><span class="poster"></span></div><div class="about waiting"><i></i><i></i></div>`:`<div class="page waiting"><i></i></div>${waiting(12)}`;
  placePlayer();mark(params);window.scrollTo(0,0);
  let page;try{page=await build(params);}catch{page={title:'Watch and listen',html:failed};}
  if(mine!==turn)return;
  view.innerHTML=page.html;view.removeAttribute('aria-busy');document.title=page.title+' | ID-EBP';
  placePlayer();paint();fillShelves();page.after?.();
  if(scroll)window.scrollTo(0,scroll);
  if(focus){const h=view.querySelector('h1');if(h&&!host.contains(document.activeElement)){h.tabIndex=-1;h.focus({preventScroll:true});}say(page.title);}
 }
 function go(href,options={}){
  history.replaceState({y:scrollY},'');history.pushState({y:0},'',href);void render({focus:true,...options});
 }
 history.scrollRestoration='manual';
 addEventListener('popstate',event=>void render({scroll:event.state?.y||0,focus:true}));
 // Back and forward skip replaceState above, so the position is also kept as the page scrolls.
 let timer;addEventListener('scroll',()=>{clearTimeout(timer);timer=setTimeout(()=>{if(!view.hasAttribute('aria-busy'))history.replaceState({y:scrollY},'');},150);},{passive:true});

 document.addEventListener('click',async event=>{
  const at=s=>event.target.closest?.(s);let el;
  if(el=at('[data-start]')){const e=known.get(el.dataset.start);if(e&&play(e))host.querySelector('audio,iframe')?.focus();return;}
  if(at('[data-stop]')){const back=route?.view==='watch';stop();(back&&view.querySelector('[data-start]')||$('#main')).focus({preventScroll:true});return;}
  if(at('[data-retry]')){void render();return;}
  if(el=at('[data-move]')){const row=el.closest('.shelf').querySelector('.row');row.scrollBy({left:Number(el.dataset.move)*row.clientWidth*.85,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}
  if(el=at('[data-random]')){
   el.disabled=true;
   try{const total=(await media({kind:'video',size:'36'})).facets.kinds,pages=Math.min(1000,Math.ceil(((total.video||0)+(total.audio||0))/8)),d=await load('media?size=8&page='+(1+Math.floor(Math.random()*pages))),pick=d.items[Math.floor(Math.random()*d.items.length)];if(pick){go(watchPath(pick.id));return;}}catch{say('Nothing could be loaded just now.');}
   el.disabled=false;return;
  }
  if(el=at('[data-share]')){
   const link='https://www.id-ebp.org'+location.pathname,id=el.dataset.share;
   if(navigator.share&&matchMedia('(pointer: coarse)').matches){navigator.share({title:document.title,url:link}).then(()=>countShare(id)).catch(()=>{});return;}
   try{await navigator.clipboard.writeText(link);el.textContent='Link copied';say('Link copied');}catch{prompt('Copy this link',link);}
   void countShare(id);
   setTimeout(()=>{if(el.isConnected)el.textContent='Share';},2500);return;
  }
  if(el=at('[data-save]')){void toggleSave(el);return;}
  if(at('[data-ask-close]')){$('#ask').close();return;}
  if(at('[data-sign-in]')){comeBack();return;}
  if(el=at('[data-tag]')){
   const id=el.dataset.tag,box=el.parentElement,mine=await needMember('Sign in to add a tag');if(!mine||!box.isConnected)return;
   box.innerHTML=tagForm(id,mine.topics,mine.tags[id]||[]);limitTags(box.firstElementChild);box.querySelector('input:not(:disabled)').focus();return;
  }
  if(el=at('[data-tag-close]')){closeTags(el.closest('[data-tagging]'),el.closest('form').dataset.tagForm);return;}
  if(at('[data-more-saved]')){opened.set(here,(opened.get(here)||1)+1);void render({scroll:scrollY});return;}
  if(el=at('[data-more]')){
   const params=new URLSearchParams(location.search),page=Number(el.dataset.more),at0=here;el.disabled=true;el.textContent='Loading…';
   try{const d=await media({...avFilters(params),channel:route.view==='channel'?route.slug:'',size:'24',page:String(page)});if(here!==at0||!el.isConnected)return;
    opened.set(here,page);const grid=view.querySelector('[data-results]'),first=grid.children.length;grid.insertAdjacentHTML('beforeend',cards(d.items,{showChannel:route.view!=='channel',level:'h2'}));el.closest('.more').outerHTML=more(d);paint(grid);grid.children[first]?.querySelector('.card-title a').focus();
   }catch{el.disabled=false;el.textContent='Try again';}
   return;
  }
  const a=at('a[href]');
  if(!a||event.defaultPrevented||event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||a.target||a.origin!==location.origin||!/^\/av(\/|$)/.test(a.pathname))return;
  event.preventDefault();
  // Pressing the picture is pressing play; the title opens the page without contacting the host.
  if(a.dataset.play){const e=known.get(a.dataset.play);if(e)play(e);}
  if(a.pathname+a.search!==here)go(a.pathname+a.search);else window.scrollTo({top:0});
 });
 document.addEventListener('change',event=>{
  const form=event.target.closest?.('[data-tag-form]');if(form){limitTags(form);return;}
  if(event.target!==languagePick)return;
  reading=languagePick.value;try{reading==='en'?localStorage.removeItem('idebp-av-language'):localStorage.setItem('idebp-av-language',reading);}catch{/* Kept for this visit only. */}
  cache.clear();known.clear();void render({scroll:scrollY});
 });
 document.addEventListener('submit',event=>{
  event.preventDefault();const form=event.target,values=new FormData(form);
  if(form.matches('[data-tag-form]')){
   const id=form.dataset.tagForm,box=form.closest('[data-tagging]');void send(form,async()=>{
    const d=await call('/media/tags/'+id,'PUT',{topics:values.getAll('topic')});if(d.topics.length)member.mine.tags[id]=d.topics;else delete member.mine.tags[id];
    const e=known.get(id);if(e)e.memberTopics=d.memberTopics;if(!box.isConnected)return;
    view.querySelector('[data-member-topics]').innerHTML=memberTopics(d.memberTopics.filter(t=>!e?.topics?.includes(t)));closeTags(box,id);say('Tags saved');
   });return;
  }
  if(form.matches('[data-add-form]')){
   void send(form,async()=>{
    const d=await call('/media/submissions','POST',{url:String(values.get('url')||''),owner:values.get('owner')==='on'});
    mineWork=null;await render();notice(d.state==='listed'?'This video is already listed.':`Thank you. We will check “${d.title}” tonight.`);
   });return;
  }
  if(form.matches('.find')){const q=String(values.get('q')||'').trim();if(q){field.blur();go(filterLink('/av',{},{q}));}return;}
  const params=new URLSearchParams(location.search);for(const [k,v] of values)v?params.set(k,String(v)):params.delete(k);const s=params.toString();go(form.dataset.pick+(s?'?'+s:''));
 });
 // A picture that cannot load leaves the plain tile behind it.
 document.addEventListener('error',event=>{if(event.target.matches?.('.art img,.avatar img'))event.target.remove();},true);
 document.addEventListener('load',event=>{if(event.target.matches?.('.art-cover'))event.target.parentElement.classList.add('has-cover');},true);

 void render();
 load('media-languages').then(d=>{
  const list=(d.items||[]).map(x=>x.language),name=l=>{try{const own=new Intl.DisplayNames([l],{type:'language'}).of(l);return own[0].toLocaleUpperCase(l)+own.slice(1);}catch{return languageName(l);}};
  if(!list.length)return;languagePick.innerHTML=[['en','English'],...list.map(l=>[l,name(l)])].map(([l,label])=>option(l,label,reading)).join('');languagePick.closest('label').hidden=false;
 }).catch(()=>{});
 media({kind:'video',size:'36'}).then(d=>{$('#side-topics').innerHTML=`<h2>Popular topics</h2><ul>${d.facets.topics.slice(0,12).map(x=>`<li><a href="${esc(filterLink('/av',{},{topic:x.topic}))}" data-topic="${esc(x.topic)}">${esc(x.topic)}</a></li>`).join('')}</ul>`;mark(new URLSearchParams(location.search));}).catch(()=>{});
}
if(typeof document!=='undefined'&&document.getElementById('stage'))start();
