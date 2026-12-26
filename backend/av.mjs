// The watch and listen pages (/av). The browser builds the page; this fills in the title,
// description, sharing picture and a plain version of the content for search engines.
import {avRoute,avFilters,browseTitle,watchPath,channelPath} from '../public/av.js';
const ORIGIN='https://www.id-ebp.org';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const isAvPath=path=>/^\/av(\/|$)/i.test(path);
// /AV, and any address typed with a trailing slash, goes to the one address used in links.
export const avAddress=path=>path.toLowerCase().replace(/\/+$/,'');
export function avDocument(template,path,params,media){
 const route=avRoute(path,params),listed=Boolean(route)&&!(media===null&&['watch','channel'].includes(route.view));
 let title='Watch and listen to policing research',description='Talks, lectures and podcast episodes about policing research from around the world, free to watch and share in one place. All credit stays with their owners.',canonical=path,image='/assets/brand/id-ebp-approved.webp',indexable=listed&&params.size===0,body='';
 if(!listed){title='Not found';description='This page is not listed.';body='<p><a href="/av">Watch and listen</a></p>';}
 // An item's page and its page under /channels hold the same information, so search engines are sent to that one.
 else if(route.view==='watch'&&media?.episode){
  const e=media.episode,english=e.language!=='en'&&e.titleEn||'';title=english||e.title;description=e.summary||`${e.kind==='video'?'A video':'A podcast episode'} from ${e.channel.name}.`;canonical=`/channels/${e.channel.slug}/${e.id}`;
  if(e.player==='youtube')image=`/media/video/${e.playerId}.jpg`;
  body=`<p>${esc(description)}</p><p><a href="${esc(e.url)}">Open the original</a> <a href="${channelPath(e.channel.slug)}">${esc(e.channel.name)}</a></p>`;
 }else if(route.view==='channel'&&media?.channel){
  const c=media.channel;title=c.name;description=c.about;canonical='/channels/'+c.slug;if(c.artwork)image='/media/channel/'+c.slug;
  body=`<p>${esc(c.about)}</p><ul>${(media.episodes||[]).map(e=>`<li><a href="${watchPath(e.id)}">${esc(e.title)}</a></li>`).join('')}</ul>`;
 }
 else if(route.view==='channels'){title='Policing video channels and podcasts';description='Every video channel and podcast about policing research listed by ID-EBP, by country and language.';}
 else if(route.view==='topics'){title='Policing videos and podcasts by topic';description='Find talks and podcast episodes on policing topics, from domestic abuse to forensic science.';}
 else if(route.view==='saved'||route.view==='add'){indexable=false;title=route.view==='saved'?'Saved videos and podcasts':'Send us a YouTube video';description=route.view==='saved'?'Videos and podcast episodes you saved on ID-EBP.':'For organisations that publish policing research videos on YouTube: send one to be listed on ID-EBP.';}
 else if(route.view==='browse')title=browseTitle(avFilters(params));
 else if(route.view!=='home')indexable=false; // the lookup failed: show the page, but do not index it
 if(!body)body=`<p>${esc(description)}</p><p><a href="/av?kind=video">Videos</a> <a href="/av?kind=audio">Podcasts</a> <a href="/av/channels">Channels</a> <a href="/av/topics">Topics</a></p>`;
 const full=title+' | ID-EBP',meta=`<link rel="canonical" href="${esc(ORIGIN+canonical)}"><meta property="og:type" content="website"><meta property="og:site_name" content="ID-EBP"><meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(ORIGIN+canonical)}"><meta property="og:image" content="${esc(ORIGIN+image)}"><meta name="twitter:card" content="summary_large_image">`;
 // Function replacers, so a dollar sign in a title is copied as written.
 const html=template.replace(/<title>.*?<\/title>/,()=>`<title>${esc(full)}</title>`).replace('<meta name="description" content="">',()=>`<meta name="description" content="${esc(description)}">`).replace('content="index,follow"',()=>`content="${indexable?'index,follow,max-image-preview:large':'noindex,follow'}"`).replace('</head>',()=>meta+'</head>').replace('<!--view-->',()=>`<h1>${esc(title)}</h1>${body}`);
 return {html,status:listed?200:404,indexable};
}
