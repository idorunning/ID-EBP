// /site-data: the directory in numbers. The front page is the ID-EBP infographic drawn from live
// figures; every section opens a deeper page where the same figures can be filtered down to the
// records themselves. Figures: site-data-model.js. Drawings: site-data-charts.js.
import {readSnapshot,overview,breakdown,mediaBreakdown,translatedTotal,readFilters,recordQuery,FILTER_KEYS,THEMES,THEME_SEARCH,KIND_GROUPS,STUDY_NAMES,DETAILS,languageName} from './site-data-model.js';
import {drawChart} from './site-data-charts.js';
import {EVIDENCE_TOPICS} from './evidence.js';
import {applyLiveStats} from './live-stats.js';
import {episodeCard,rememberEpisodes,bindPlayers} from './media.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const f=n=>Number(n||0).toLocaleString('en-GB');
const share=(a,b)=>b?(a===b?100:Math.min(99,Math.round(a/b*100))):0;
const safe=u=>{try{const x=new URL(u);return ['http:','https:'].includes(x.protocol)?x.href:'';}catch{return '';}};
const regions=(()=>{try{return new Intl.DisplayNames(['en-GB'],{type:'region'});}catch{return null;}})();
const countryName=c=>{try{return regions?.of(c)||c;}catch{return c;}};
const sum=a=>a.reduce((t,x)=>t+x,0);

// Each deeper page: the drawings it opens with, then which breakdown comes first.
export const VIEWS=[
 {slug:'summaries',title:'Summaries',intro:'Short summaries help people decide what to read before they open the original. See how many words there are, and which records have one.',charts:['shelf','words'],first:'detail'},
 {slug:'translations',title:'Translations',intro:'Titles and summaries that visitors can now read in English, French and Spanish, whatever language the study was published in.',charts:['flow','balls'],first:'language'},
 {slug:'record-details',title:'Record details',intro:'What each record holds, how complete the directory is, and what the enrichment work has changed.',charts:['rings','change'],first:'detail'},
 {slug:'languages',title:'Languages',intro:'The languages the research was published in. Choose one to see its years, themes, sources and records.',charts:['pack','balls-all'],first:'language'},
 {slug:'podcasts-and-videos',title:'Podcasts and videos',intro:'Every show, topic and language in the audio and video collection. Choose any of them to find episodes you can play.',charts:['shows','talk'],media:true},
 {slug:'years',title:'Years',intro:'When the research was published. Choose a year in the chart to see what came out.',charts:['dots'],first:'years'},
 {slug:'countries',title:'Countries',intro:'Where the sources are based. This is not always where a study took place. Choose a country to see its sources and their records.',charts:['world'],first:'country'},
 {slug:'sources',title:'Sources',intro:'The organisations, journals and collections behind the records. Choose a box or a square to open one.',charts:['tree','types'],first:'source'},
 {slug:'types-of-research',title:'Types of research',intro:'Journal articles, reports, theses and more, and the kinds of study they report.',charts:['kinds'],first:'kind'},
 {slug:'themes',title:'Themes',intro:'What the research covers, how that has changed, and which themes meet on the same record.',charts:['themes','chord'],first:'theme'},
 {slug:'plan-2027',title:'The plan for 2027',intro:'How the directory is due to grow, month by month. These are planned figures, not results. The darker line shows what has been added so far.',charts:['plan','waffle','road'],plan:true}
];
export function siteDataRoute(path){
 if(path==='/site-data')return {view:null};
 const view=path.startsWith('/site-data/')&&VIEWS.find(v=>v.slug===path.slice(11));
 return view?{view}:null;
}
export const siteDataTitle=path=>{const r=siteDataRoute(path);return r?.view?`${r.view.title}: ID-EBP in numbers`:'ID-EBP in numbers';};
export const SITE_DATA_INTRO='The International Directory of Evidence-Based Policing (ID-EBP) does more than list research. It adds summaries, translations, topics and study types, and brings in podcasts and videos.';

const chart=(name,cls='')=>`<div class="sd-chart ${cls}" data-chart="${name}"></div>`;
const v=(name,fallback='…')=>`<span data-v="${name}">${fallback}</span>`;
const open=(slug,text)=>`<a class="sd-open" href="/site-data/${slug}">${text}<span aria-hidden="true"> →</span></a>`;
const section=(slug,title,text,body,cta,cls='')=>`<section class="sd-section ${cls}" data-open="/site-data/${slug}"><h2><a href="/site-data/${slug}">${title}</a></h2><p class="sd-p">${text}</p>${body}${open(slug,cta)}</section>`;
const state='<p class="sd-state" data-sd-state role="status">Loading the latest figures…</p>';

function frontPage(){return `<div class="sd" data-site-data>
<header class="container sd-head"><p class="eyebrow">ID-EBP in numbers</p><h1>Policing research, summarised, translated and free to search</h1><p class="sd-lead">${SITE_DATA_INTRO} Tap any part of this page to look closer.</p>${state}
<div class="sd-kpi" hidden data-sd-ready><a href="/site-data/sources"><b data-live-stat="total">${v('total')}</b>research records from ${v('sources')} listed sources</a><a href="/site-data/summaries"><b>${v('summaries')}</b>records with a summary</a><a href="/site-data/translations"><b>${v('translated')}</b>translated titles and summaries</a><a href="/site-data/podcasts-and-videos"><b>${v('hours')}</b>hours of podcasts and videos</a><a href="/site-data/themes"><b>${v('tags')}</b>topic tags on records</a></div></header>
<div hidden data-sd-ready><div class="container">
${section('summaries',`${v('words')} million words of summaries`,'Each full-width book is 100,000 words, about the length of a novel. Short summaries help people decide what to read before they open the original.',chart('shelf'),'Look inside the summaries')}
<div class="sd-two">${section('translations',`${v('titles')} translated titles`,'From the language a study was published in, on the left, to the language a visitor can now read its title in.',chart('flow'),'Explore the translations')}
${section('record-details','What has changed since 14 December',`Share of all records with each detail, before the December enrichment work and now. The directory also grew, from ${v('before')} records to ${v('total')}.`,chart('change'),'See what each record holds')}</div>
${section('languages','A study in Korean or Hungarian, readable in three languages',`How much of each language’s research has each detail. A full circle means every record has it. ${v('englishTitles')} of the ${v('notEnglish')} records in other languages have an English title.`,chart('balls'),'Explore every language')}
<div class="sd-two"><section class="sd-section" data-open="/site-data/record-details?has=translated"><h2><a href="/site-data/record-details?has=translated">One record, before and after</a></h2><p class="sd-p">A real record. The blue labels are details the directory adds to the original.</p>
<dl class="sd-record"><div><dt>Original title</dt><dd lang="ko">대각선 횡단보도 설치 및 운영 방안 연구: 어린이 보호구역을 중심으로</dd></div><div class="sd-added"><dt>English title</dt><dd><b>Installation and operation of diagonal crosswalks: a study focusing on child protection zones</b></dd></div><div><dt>Authors, year</dt><dd>Kyung-Sik Hong; Kim Da-Ye, 2020</dd></div><div><dt>Published in</dt><dd>The Journal of Police Policies</dd></div><div class="sd-added"><dt>Summary</dt><dd>This study examines the safety effects of diagonal crosswalks being added in child protection zones in Korea. Before-and-after crash analysis and field observations found fewer accidents across types, a larger drop in child zones, and up to 18% fewer pedestrian conflicts per vehicle…</dd></div><div class="sd-added"><dt>French, Spanish</dt><dd>Titles and summaries in both</dd></div><div class="sd-added"><dt>Study type</dt><dd>Comparison study</dd></div><div class="sd-added"><dt>Topic</dt><dd>Roads policing</dd></div><div><dt>Access</dt><dd>Free to read</dd></div></dl>${open('record-details?has=translated','See records like this one')}</section>
${section('record-details','How complete the records are',`Share of all ${v('total')} records with each detail filled in.`,chart('rings'),'Find what is there and what is missing')}</div></div>
<div class="sd-band sd-warm"><div class="container"><section class="sd-section" data-open="/site-data/podcasts-and-videos"><h2 class="sd-big-title"><a href="/site-data/podcasts-and-videos">${v('days')} days of podcasts and videos on policing and crime research</a></h2><p class="sd-p">Every episode is listed one by one, with its own summary, so it can be searched next to the research.</p>
<div class="sd-big"><a class="sd-audio" href="/site-data/podcasts-and-videos?kind=audio"><b>${v('podcastHours')}</b><span>hours of podcasts, in ${v('podcastCount')} episodes from ${v('podcastShows')} shows</span></a><a class="sd-video" href="/site-data/podcasts-and-videos?kind=video"><b>${v('videoHours')}</b><span>hours of video, in ${v('videoCount')} videos from ${v('videoShows')} channels</span></a></div>
${chart('days')}<p class="sd-p sd-small">Each square is one full day of listening or watching, without a break. Blue is podcasts and orange is video.</p>
<div class="sd-facts"><div><b>${v('episodes')}</b>episodes listed</div><div><b>${v('playable')}</b>play on the site itself, without leaving the page</div><div><b>${v('people')}</b>different people named, such as hosts and guests</div><div><b>${v('episodeTitles')}</b>episode titles translated into English</div></div></section>
<section class="sd-section" data-open="/site-data/podcasts-and-videos"><h3>${v('shows')} shows and channels</h3><p class="sd-p">Circle area shows the number of episodes. Blue is a podcast and orange is a video channel. Tap one to hear its episodes.</p>${chart('shows')}</section>
<div class="sd-two"><section class="sd-section" data-open="/site-data/podcasts-and-videos"><h3>What they talk about</h3><p class="sd-p sd-small">Hours on the 16 most common topics. An episode can have more than one.</p>${chart('talk')}</section>
<section class="sd-section" data-open="/site-data/podcasts-and-videos"><h3>When they were published</h3><p class="sd-p sd-small">Episodes a year since 2012.</p>${chart('mediaYears')}<h3 class="sd-gap">Not only in English</h3><p class="sd-p sd-small">Episodes in ${v('mediaLanguages')} languages. These are the most common after English.</p>${chart('mediaLanguages')}</section></div><div class="sd-opens">${open('podcasts-and-videos','Explore the podcasts and videos')}<a class="sd-open" href="/av">Find something to watch or listen to<span aria-hidden="true"> →</span></a></div></div></div>
<div class="container">
${section('years',`Every dot is one record. ${v('notEnglishShare')}% are not in English.`,'Stacked by year of publication. English is above the line and every other language is below it. Tap a year to open it.',chart('dots'),'Explore year by year')}
${section('countries',`Sources in ${v('countries')} countries`,`Circles show how many published sources are based in each country. ${v('topCountries')} have the most.`,chart('world'),'Explore by country')}
<div class="sd-two">${section('sources','Who the sources are','One square per source. Solid squares already have research records in the directory. Pale squares are listed, with no records yet.',chart('types'),'Explore the sources')}
${section('types-of-research','What kind of research',`${v('journalShare')}% of records are journal articles.`,chart('kinds'),'Explore the types of research')}</div>
${section('sources','Where the records come from','Each box is a source, sized by its number of records and grouped by where the source is based. “Others” groups the smaller ones. OpenAlex is a worldwide index, so it stands alone.',chart('tree'),'Open any source')}
<div class="sd-two">${section('languages',`${v('languages')} languages`,'Circle area shows the number of records.',chart('pack'),'Explore every language')}
${section('themes','Themes that meet','A ribbon joins two themes that appear on the same record. The four strongest links are in blue.',chart('chord'),'Explore the themes')}</div>
${section('themes','What it covers, how that has changed, and the types of evidence',`The 14 main themes. Shading shows each theme’s share of all records published in that period. Technology and AI makes up ${v('techBefore')}% of records from before 2000 and ${v('techNow')}% of those since 2020.`,chart('themes'),'Explore the themes')}
<section class="sd-section"><h2>Also inside</h2><div class="sd-facts"><a href="/evidence"><b>${EVIDENCE_TOPICS.length}</b>“What the evidence says” pages, each summing up the research on one topic</a><a href="/in-practice"><b>${v('practice')}</b>examples of research used in practice</a><a href="/events"><b>${v('events')}</b>events in ${v('eventCountries')} countries</a><a href="/site-data/types-of-research"><b>${v('studies')}</b>records labelled by study type, so trials and reviews can be found quickly</a></div></section></div>
<div class="sd-band sd-cool"><div class="container"><section class="sd-section" data-open="/site-data/plan-2027"><h2 class="sd-big-title"><a href="/site-data/plan-2027">The plan for 2027: from about 37,000 records to about 116,000</a></h2><p class="sd-p">These are planned figures, not results. The work is due to finish on 31 October 2027. Regular searches then carry on.</p>
<div class="sd-two"><div><h3>Three times the size</h3><p class="sd-p sd-small">One square is 500 records.</p>${chart('waffle')}</div><div><h3>Month by month</h3><p class="sd-p sd-small">The dotted line is the plan. The solid line is what is really in the directory.</p>${chart('plan')}</div></div>${open('plan-2027','See the plan in full')}</section></div></div>
<div class="container">${notes()}</div></div></div>`;}

function notes(){return `<footer class="sd-notes"><p><b>How live this is.</b> The total at the top is counted afresh each time. The charts are recounted every hour. <span data-sd-built></span></p><p><b>How the enrichment is done.</b> AI models do the translating, tagging and study type labels, and write most of the summaries. They work from public titles, abstracts and listings, not full papers. Samples are checked by a second model, but most entries have had no second check. The original is always linked. Word counts cover the summaries only. The totals leave out ${v('publisherTitles')} English titles that came from the publisher.</p>
<p><b>Reading the figures.</b> The directory shows what has been collected so far, not how much research each country or language produces. Some studies appear through more than one source, so records are not the same as unique studies. Themes are grouped from the directory’s own tags, one record can have several, and many records fall outside these 14. Study types count only records that have been labelled. Each source is shown under one type, although some fit several. Records with no listed source are left out of the source chart, and listening time covers only episodes with a recorded length.</p></footer>`;}

const CHART_TITLES={shelf:['A shelf of summaries','Each full-width book is 100,000 words.'],words:['Words by language','Words of summaries in each language, by the language the study was published in.'],flow:['From one language to another','Each ribbon is a set of translated titles. Tap a language to see its records.'],balls:['How far each language has got','A full circle means every record has that detail.'],'balls-all':['Every language, detail by detail','A full circle means every record has that detail.'],rings:['How complete the records are','Tap a ring to see the records that have that detail.'],change:['Since 14 December 2026','Share of all records with each detail, then and now.'],pack:['Records by language','Circle area shows the number of records.'],shows:['Shows and channels','Circle area shows the number of episodes. Blue is a podcast and orange is video.'],talk:['Topics','Hours on the 16 most common topics.'],dots:['Every record, by year','One dot is one record. English is above the line and every other language is below it.'],world:['Sources by country','Tap a circle to see that country.'],tree:['Records by source','Each box is a source, sized by its number of records.'],types:['Who the sources are','Solid squares have records in the directory. Pale squares are listed, with no records yet.'],kinds:['Kinds of publication','Tap a slice to see its records.'],themes:['Themes, periods and evidence','Tap a theme, a period or a type of evidence.'],chord:['Themes that meet','A ribbon joins two themes that appear on the same record.'],plan:['Plan and progress','The dotted line is the plan. The solid line is what is really in the directory.'],waffle:['What will be added','One square is 500 records.'],road:['What happens when','The planned order of work in 2027.']};
const PANELS={detail:'What the records hold',language:'Language',years:'Year of publication',theme:'Theme',kind:'Type of publication',study:'Type of study, where labelled',country:'Country of the source',source:'Source'};

function viewPage(view){
 const pair=view.charts.length>1&&['pack','flow','rings','plan','kinds'].includes(view.charts[0])&&['change','waffle'].includes(view.charts[1]);
 const block=c=>{const [title,text]=CHART_TITLES[c];return `<section class="sd-section"><h2>${title}</h2><p class="sd-p">${text}</p>${c==='words'?'<div data-sd-words></div>':chart(c,['flow','kinds','types','talk','pack','chord','plan','change','waffle'].includes(c)?'sd-limit':'')}</section>`;};
 const top=pair?`<div class="sd-two">${view.charts.slice(0,2).map(block).join('')}</div>${view.charts.slice(2).map(block).join('')}`:view.charts.map(block).join('');
 const i=VIEWS.indexOf(view),more=`<nav class="sd-more" aria-label="More figures"><h2>Keep exploring</h2><ul>${VIEWS.map((x,j)=>`<li><a href="/site-data/${x.slug}"${i===j?' aria-current="page"':''}>${esc(x.title)}</a></li>`).join('')}</ul></nav>`;
 const plan=view.plan?`<div class="sd-three"><section><h3>What could change it</h3><p>About 11,800 Chinese records are awaiting permission from the library that holds them. Without it, the plan ends at about 104,000 records.</p></section><section><h3>The least certain part</h3><p>The 6,000 police force and institute reports are an estimate. A test of 200 reports in March will show how many can really be added.</p></section><section><h3>What stays out</h3><p>About 24,600 papers that sit behind a paywall, and about 41,000 English titles with no public abstract to summarise.</p></section></div>`:'';
 const explorer=view.plan?'':`<div class="sd-band ${view.media?'sd-warm':'sd-cool'}"><section class="container sd-explorer" id="explore" aria-labelledby="sd-explore-title"><h2 id="sd-explore-title">Look closer</h2><p class="sd-p">Tap any bar to narrow everything down. Tap it again to undo. You can combine as many as you like.</p><div class="sd-chosen" data-sd-chosen role="status"></div><div class="sd-panels" data-sd-panels></div><div class="sd-results" data-sd-results></div></section></div>`;
 return `<div class="sd sd-view" data-site-data="${view.slug}"><header class="container sd-head"><a class="breadcrumb" href="/site-data"><span aria-hidden="true">← </span>ID-EBP in numbers</a><h1>${esc(view.title)}</h1><p class="sd-lead">${esc(view.intro)}</p>${view.plan?'':`<p class="sd-jump" hidden data-sd-ready><a href="#explore">${view.media?'Go straight to the episodes':'Go straight to the filters and records'}<span aria-hidden="true"> ↓</span></a></p>`}${state}</header><div hidden data-sd-ready><div class="container">${top}${plan}</div>${explorer}<div class="container">${more}${notes()}</div></div></div>`;
}
export function siteDataPage(path){const r=siteDataRoute(path);return r?(r.view?viewPage(r.view):frontPage()):null;}

// ---- Loading
const scripts=new Map();
const script=src=>{if(!scripts.has(src))scripts.set(src,new Promise((ok,bad)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=()=>{scripts.delete(src);bad(Error('unavailable'));};document.head.append(s);}));return scripts.get(src);};
const json=async url=>{const r=await fetch(url,{headers:{Accept:'application/json'}});if(!r.ok)throw Error('unavailable');return r.json();};
let snapshot=null,geo=null;
const loadSnapshot=()=>snapshot??=json('/api/explore/site-data').then(readSnapshot).catch(e=>{snapshot=null;throw e;});
const loadGeo=()=>geo??=Promise.all([json('/assets/geo/countries-50m.json'),script('/vendor/topojson-client.min.js'),script('/map-sources.js')]).then(r=>r[0]).catch(e=>{geo=null;throw e;});

function values(d,o){
 const m=o.media,tech=o.themes[THEMES.indexOf('Technology & AI')],[a,b]=o.countries;
 const q={total:o.total,sources:d.sources.length,summaries:o.full.summary,translated:translatedTotal(o),hours:Math.round(sum(m.hours)),tags:o.tagTotal,words:(sum(Object.values(o.words))/1e6).toFixed(1),titles:o.full.enTitle-o.publisherTitles+o.full.frTitle+o.full.esTitle,before:d.history[0]?.total,publisherTitles:o.publisherTitles,englishTitles:o.full.enTitle===o.notEnglish?'All':o.full.enTitle,notEnglish:o.notEnglish,days:Math.round(sum(m.hours)/24),podcastHours:Math.round(m.hours[0]),podcastCount:m.episodes[0],podcastShows:m.shows[0],videoHours:Math.round(m.hours[1]),videoCount:m.episodes[1],videoShows:m.shows[1],episodes:m.n,playable:m.playable,people:m.named,episodeTitles:m.translated,shows:m.shows[0]+m.shows[1],mediaLanguages:d.mediaLanguages.length,notEnglishShare:share(o.notEnglish,o.total),countries:o.countries.length,topCountries:a&&b?`${/^United/.test(countryName(a[0]))?'The ':''}${countryName(a[0])} and ${/^United/.test(countryName(b[0]))?'the ':''}${countryName(b[0])}`:'',journalShare:share(o.kinds[0],o.total),languages:d.languages.length,techBefore:Math.round(tech.periods[0]/(o.periods[0]||1)*100),techNow:Math.round(tech.periods[5]/(o.periods[5]||1)*100),practice:d.practice,events:d.events[0],eventCountries:d.events[1],studies:o.full.study};
 return Object.fromEntries(Object.entries(q).map(([k,x])=>[k,typeof x==='number'?f(x):x]));
}

// Draw a chart when it is about to come into view, and again if its width changes.
function charts(root,ctx,all){
 const draw=async el=>{const name=el.dataset.chart;try{if(name==='world')ctx.geo=await loadGeo();if(el.isConnected)drawChart(el,name.replace('-all',''),ctx,{all:name.endsWith('-all')});}catch(error){console.error(error);el.textContent='This chart could not be drawn. Please reload the page.';}};
 const items=[...root.querySelectorAll('[data-chart]')],ready=all?Promise.all(items.map(draw)):null;
 const seen=new IntersectionObserver(list=>{for(const e of list)if(e.isIntersecting){seen.unobserve(e.target);void draw(e.target);}},{rootMargin:'900px 0px'});
 if(!all)items.forEach(el=>seen.observe(el));
 let timer;const resize=new ResizeObserver(()=>{clearTimeout(timer);timer=setTimeout(()=>{if(!root.isConnected){resize.disconnect();return;}root.querySelectorAll('[data-drawn]').forEach(el=>{if(Math.abs(el.clientWidth-Number(el.dataset.drawn))>2)void draw(el);});},200);});resize.observe(root);
 return ready;
}
function interaction(root,go){
 const tip=document.createElement('div');tip.className='sd-tip';tip.hidden=true;root.append(tip);
 root.addEventListener('pointermove',e=>{const m=e.pointerType==='mouse'&&e.target.closest?.('[data-tip]');if(!m){tip.hidden=true;return;}tip.textContent=m.dataset.tip;tip.hidden=false;tip.style.left=Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,e.clientX+14))+'px';tip.style.top=(e.clientY+tip.offsetHeight+24>innerHeight?e.clientY-tip.offsetHeight-12:e.clientY+18)+'px';});
 root.addEventListener('pointerleave',()=>{tip.hidden=true;});
 root.addEventListener('click',e=>{
  if(e.defaultPrevented||e.target.closest('a,button,select,input,summary,label')||String(getSelection()||''))return;
  const href=e.target.closest('[data-href]')?.dataset.href||e.target.closest('[data-open]')?.dataset.open;if(!href)return;
  if(e.ctrlKey||e.metaKey){window.open(href,'_blank','noopener');return;}go(href);
 });
}

// ---- The drill-down
const LAST_PAGE=200; // the API serves no page after this one
function bar(key,value,name,n,max,on,extra=''){return `<li><button type="button" data-key="${esc(key)}" data-value="${esc(value)}" aria-pressed="${on}"><span>${esc(name)}</span><em>${f(n)}${extra}</em><i><b data-w="${max?Math.max(.6,n/max*100).toFixed(1):0}"></b></i></button></li>`;}
function list(key,items,current,expanded,limit=8){
 const on=items.filter(x=>String(x[0])===String(current)),rest=items.filter(x=>x[2]>0&&String(x[0])!==String(current)),all=[...on,...rest],max=Math.max(1,...all.map(x=>x[2]));
 if(!all.length)return '<p class="sd-none">None for this choice.</p>';
 return `<ul class="sd-list">${all.slice(0,expanded?999:limit).map(x=>bar(key,x[0],x[1],x[2],max,String(x[0])===String(current),x[3]||'')).join('')}</ul>${all.length>limit?`<button type="button" class="sd-all" data-expand="${key}" aria-expanded="${Boolean(expanded)}">${expanded?'Show fewer':`Show all ${f(all.length)}`}</button>`:''}`;
}
// Three fixed columns, so panels of different heights leave no gaps and never swap places.
const columns=items=>[0,1,2].map(c=>`<div class="sd-column-set">${items.filter((x,i)=>i%3===c).join('')}</div>`).join('');
const widths=root=>root.querySelectorAll('[data-w]').forEach(b=>{b.style.width=b.dataset.w+'%';});
const chip=(k,text)=>`<button type="button" class="sd-chip" data-clear="${k}">${esc(text)}<span aria-hidden="true"> ×</span><span class="sr-only"> (remove)</span></button>`;

function chipText(k,x,d){
 if(k==='language')return x==='none'?'No language recorded':languageName(x);if(k==='theme')return THEMES[x];if(k==='country')return countryName(x);if(k==='source')return d.sources.find(s=>s.slug===x)?.name||x;
 if(k==='kind')return KIND_GROUPS.find(g=>g[0]===x)[1];if(k==='study')return STUDY_NAMES[x]||x;const t=DETAILS.find(a=>a[0]===x)?.[1];return k==='has'?'With '+t:'Without '+t;
}
function recordCard(r){
 const foreign=r.language&&r.language!=='en',shown=foreign&&r.titleEn?r.titleEn:r.title,url=safe(r.url),meta=[r.year,r.source?`<a href="/source/${esc(r.sourceSlug)}">${esc(r.source)}</a>`:'',foreign?esc(languageName(r.language)):'',STUDY_NAMES[r.study]&&r.study!=='other-research'?esc(r.study[0].toUpperCase()+r.study.slice(1).replaceAll('-',' ')):'',r.open?'Free to read':''].filter(Boolean).join(' · ');
 return `<article class="sd-card"><p class="sd-meta">${meta}</p><h3>${url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(shown)}<span class="sr-only"> (opens in a new tab)</span></a>`:esc(shown)}</h3>${foreign&&r.titleEn&&r.titleEn!==r.title?`<p class="sd-original" lang="${esc(r.language)}">${esc(r.title)}</p>`:''}${r.authors?`<p class="sd-by">${esc(r.authors)}</p>`:''}${r.summary?`<details><summary>Read the summary</summary><p>${esc(r.summary)}</p></details>`:''}</article>`;
}

function explorer(root,view,d,o){
 const chosen=root.querySelector('[data-sd-chosen]'),panels=root.querySelector('[data-sd-panels]'),results=root.querySelector('[data-sd-results]');if(!panels)return null;
 const MEDIA_KEYS=['kind','topic','channel','language'],keys=view.media?MEDIA_KEYS:FILTER_KEYS,expanded=new Set();let state,page=1,run=0;
 const readMedia=p=>{const s={},g=k=>(p.get(k)||'').slice(0,120);if(['audio','video'].includes(g('kind')))s.kind=g('kind');if(d.mediaTopics.includes(g('topic')))s.topic=g('topic');if(d.channels.some(c=>c[0]===g('channel')))s.channel=g('channel');if(d.mediaLanguages.includes(g('language')))s.language=g('language');return s;};
 const read=()=>{const p=new URLSearchParams(location.search);state=view.media?readMedia(p):readFilters(p,d);};
 const save=()=>{const p=new URLSearchParams();for(const k of keys)if(state[k]!==undefined&&state[k]!=='')p.set(k,state[k]);const q=p.toString();history.pushState(null,'',location.pathname+(q?'?'+q:''));};
 const years=()=>state.from==='none'?'No year recorded':state.from&&state.from===state.to?String(state.from):state.from&&state.to?`${state.from} to ${state.to}`:state.from?`From ${state.from}`:state.to?`Up to ${state.to}`:'';

 function researchPanels(){
  const b=breakdown(d,state),without=k=>{const s={...state};for(const x of k)delete s[x];return state[k[0]]===undefined&&state[k[1]]===undefined?b:breakdown(d,s);},sort=a=>a.sort((x,y)=>y[2]-x[2]);
  // Each list ignores its own filter, so the other options stay available to switch to.
  const L=without(['language']),TH=without(['theme']),K=without(['kind']),ST=without(['study']),C=without(['country','source']),S=without(['source']),Y=without(['from','to']);
  const has=DETAILS.map(([k,t])=>[k,t[0].toUpperCase()+t.slice(1).replace(/^(\s)/,'$1'),b.detail[k],` · ${share(b.detail[k],b.n)}%`]).sort((x,y)=>y[2]-x[2]);
  const html={detail:`<ul class="sd-list">${has.map(([k,t,n,x])=>bar('has',k,t,n,b.n,state.has===k,x)).join('')}</ul><label class="sd-select">Or find records without <select data-missing><option value="">choose a detail</option>${DETAILS.map(([k,t])=>`<option value="${k}"${state.missing===k?' selected':''}>${t}</option>`).join('')}</select></label>`,
   language:list('language',sort([...d.languages.map((c,i)=>[c,languageName(c),L.language[i]]),['none','Not recorded',L.noLanguage]]),state.language,expanded.has('language')),
   years:`<div data-sd-years></div><p class="sd-years"><label>From <input type="number" inputmode="numeric" min="1800" max="2100" data-year-input="from" value="${esc(state.from==='none'?'':state.from||'')}"></label><label>to <input type="number" inputmode="numeric" min="1800" max="2100" data-year-input="to" value="${esc(state.to||'')}"></label>${Y.year.get(0)?`<button type="button" data-no-year aria-pressed="${state.from==='none'}">No year: ${f(Y.year.get(0))}</button>`:''}</p>`,
   theme:list('theme',sort(THEMES.map((t,i)=>[i,t,TH.theme[i]])),state.theme,expanded.has('theme')),kind:list('kind',sort(KIND_GROUPS.map((g,i)=>[g[0],g[1],K.kind[i]])),state.kind,true),
   study:list('study',sort(d.studies.map((x,i)=>[x,STUDY_NAMES[x]||x,ST.study[i]])),state.study,true),country:list('country',sort(Object.entries(C.country).map(([c,n])=>[c,countryName(c),n])),state.country,expanded.has('country')),
   source:list('source',sort(d.sources.map((s,i)=>[s.slug,s.name,S.source[i]])),state.source,expanded.has('source'))};
  const order=[view.first,...Object.keys(PANELS).filter(k=>k!==view.first)];
  panels.innerHTML=columns(order.map(k=>`<section class="sd-panel${k===view.first?' sd-first':''}" data-panel="${k}"><h3>${PANELS[k]}</h3>${html[k]}</section>`));
  const y=panels.querySelector('[data-sd-years]');drawChart(y,'yearColumns',{years:Y.year});
  const chips=keys.filter(k=>state[k]!==undefined&&!['from','to'].includes(k)).map(k=>chip(k,chipText(k,state[k],d)));if(years())chips.push(chip('years',years()));
  chosen.innerHTML=`<p class="sd-count"><b>${f(b.n)}</b> ${b.n===1?'record':'records'}${chips.length?` of ${f(d.n)}`:''}</p>${chips.length?`<div class="sd-chips">${chips.join('')}<button type="button" class="sd-reset" data-reset>Clear all</button></div>`:''}`;
  return b;
 }
 function mediaPanels(){
  const b=mediaBreakdown(d,state),without=k=>{if(state[k]===undefined)return b;const s={...state};delete s[k];return mediaBreakdown(d,s);},sort=a=>a.sort((x,y)=>y[2]-x[2]),K=without('kind'),TP=without('topic'),C=without('channel'),L=without('language');
  panels.innerHTML=columns([['Type',list('kind',[['audio','Podcasts',K.episodes[0]],['video','Videos',K.episodes[1]]],state.kind,true)],['Topic',list('topic',sort(d.mediaTopics.map((t,i)=>[t,t,TP.topic[i][2]])),state.topic,expanded.has('topic'),10)],['Show or channel',list('channel',sort(d.channels.map((c,i)=>[c[0],c[1],C.channel[i]])),state.channel,expanded.has('channel'),10)],['Language',list('language',sort(d.mediaLanguages.map((l,i)=>[l,languageName(l),L.language[i]])),state.language,expanded.has('language'))]].map(([t,h],i)=>`<section class="sd-panel${i===1?' sd-first':''}"><h3>${t}</h3>${h}</section>`).concat(`<section class="sd-panel"><h3>When they were published</h3><div data-sd-years></div></section>`));
  drawChart(panels.querySelector('[data-sd-years]'),'mediaYears',{o:{media:b},d});
  const name={kind:x=>x==='audio'?'Podcasts':'Videos',topic:x=>x,channel:x=>d.channels.find(c=>c[0]===x)[1],language:languageName},chips=keys.filter(k=>state[k]!==undefined).map(k=>chip(k,name[k](state[k])));
  chosen.innerHTML=`<p class="sd-count"><b>${f(b.n)}</b> ${b.n===1?'episode':'episodes'}, ${f(Math.round(sum(b.hours)))} hours</p>${chips.length?`<div class="sd-chips">${chips.join('')}<button type="button" class="sd-reset" data-reset>Clear all</button></div>`:''}`;
  return b;
 }
 function links(){
  if(view.media){const p=new URLSearchParams();for(const k of ['kind','topic','language'])if(state[k])p.set(k,state[k]);return [state.channel?[`/channels/${state.channel}`,'Open this show']:null,[`/av${p.size?'?'+p:''}`,'Open in Watch and listen']].filter(Boolean);}
  const p=new URLSearchParams();if(state.theme!==undefined)p.set('q',THEME_SEARCH[state.theme]);if(state.source)p.set('source',state.source);if(state.study&&state.study!=='other-research')p.set('studyType',state.study);if(state.from&&state.from!=='none')p.set('yearFrom',state.from);if(state.to)p.set('yearTo',state.to);
  return [state.source?[`/source/${state.source}`,'About this source']:null,state.country?[`/countries/${state.country.toLowerCase()}`,`More on ${countryName(state.country)}`]:null,state.theme!==undefined||state.source?[`/research?${p}`,'Search this research']:null].filter(Boolean);
 }
 async function fetchList(append){
  const mine=++run,more=links().map(([h,t])=>`<a class="button button-outline button-small" href="${esc(h)}">${esc(t)}</a>`).join('');
  if(!append){page=1;results.innerHTML=`<div class="sd-results-head"><h3>${view.media?'Newest episodes':'Newest records'}</h3><div>${more}</div></div><div data-items aria-live="polite" aria-busy="true"><p class="explore-loading">Loading…</p></div><p data-foot></p>`;}
  const box=results.querySelector('[data-items]'),foot=results.querySelector('[data-foot]');
  try{
   let html,again;
   if(view.media){const p=new URLSearchParams({page,size:12});for(const k of MEDIA_KEYS)if(state[k])p.set(k,state[k]);const r=await json('/api/explore/media?'+p);if(mine!==run||!box.isConnected)return;rememberEpisodes(r.items);html=r.items.map(e=>episodeCard(e,{heading:'h4'})).join('');again=page*12<r.total;}
   else{const r=await json('/api/explore/site-records?'+new URLSearchParams({...recordQuery(state),page}));if(mine!==run||!box.isConnected)return;html=r.items.map(recordCard).join('');again=r.more&&page<LAST_PAGE;}
   if(append)box.insertAdjacentHTML('beforeend',html);else box.innerHTML=html||'<p class="sd-none">Nothing matches all of these at once. Remove one to widen it.</p>';
   foot.innerHTML=again?'<button type="button" class="button button-outline" data-more>Show more</button>':'';
  }catch{if(mine===run&&box.isConnected){if(append)foot.innerHTML='<button type="button" class="button button-outline" data-more data-retry>Could not load more. Try again</button>';else box.innerHTML='<div class="notice"><p>The list could not be loaded just now. The figures above are not affected. Please try again shortly.</p></div>';}}
  box.removeAttribute('aria-busy');
 }
 const paint=()=>{const focus=panels.contains(document.activeElement)&&document.activeElement.dataset.key?[document.activeElement.dataset.key,document.activeElement.dataset.value]:null;if(view.media)mediaPanels();else researchPanels();widths(panels);if(focus)[...panels.querySelectorAll('[data-key]')].find(b=>b.dataset.key===focus[0]&&b.dataset.value===focus[1])?.focus({preventScroll:true});};
 const apply=()=>{save();paint();void fetchList();};
 const set=(k,x)=>{const typed=k==='theme'?Number(x):x;if(state[k]===typed)delete state[k];else state[k]=typed;if(k==='has')delete state.missing;if(k==='country')delete state.source;apply();};
 root.addEventListener('click',e=>{
  const b=e.target.closest('button,[data-year]');if(!b||!root.contains(b))return;const s=b.dataset;
  if(s.key)set(s.key,s.value);
  else if(s.expand){if(!expanded.delete(s.expand))expanded.add(s.expand);paint();panels.querySelector(`[data-expand="${s.expand}"]`)?.focus({preventScroll:true});}
  else if(s.clear){if(s.clear==='years'){delete state.from;delete state.to;}else delete state[s.clear];apply();}
  else if('reset' in s){state={};apply();}
  else if(s.year){const y=Number(s.year);if(state.from===y&&state.to===y){delete state.from;delete state.to;}else{state.from=y;state.to=y;}apply();}
  else if('noYear' in s){if(state.from==='none')delete state.from;else{state.from='none';delete state.to;}apply();}
  else if('more' in s){if(!('retry' in s))page++;b.disabled=true;void fetchList(true);}
 });
 panels.addEventListener('change',e=>{
  if('missing' in e.target.dataset){delete state.has;if(e.target.value)state.missing=e.target.value;else delete state.missing;apply();}
  else if(e.target.dataset.yearInput){const [a,b]=['from','to'].map(k=>panels.querySelector(`[data-year-input="${k}"]`).value);delete state.from;delete state.to;if(/^\d{4}$/.test(a))state.from=+a;if(/^\d{4}$/.test(b))state.to=+b;if(state.from&&state.to&&state.from>state.to)[state.from,state.to]=[state.to,state.from];apply();}
 });
 const start=()=>{read();paint();void fetchList();};
 let width=panels.clientWidth;new ResizeObserver(()=>{if(panels.isConnected&&Math.abs(panels.clientWidth-width)>20&&!panels.contains(document.activeElement)){width=panels.clientWidth;paint();}}).observe(panels);
 return {start,scroll:()=>root.querySelector('#explore').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}),chosen:()=>Object.keys(state).length>0};
}

function wordsTable(el,d,o){
 const rows=d.words.map(([code,en,fr,es])=>[code,en,fr,es,o.byLanguage.find(l=>l.code===code)]).filter(r=>r[1]+r[2]+r[3]>0).sort((a,b)=>b[1]+b[2]+b[3]-a[1]-a[2]-a[3]);
 el.innerHTML=`<div class="sd-scroll" tabindex="0" role="region" aria-label="Words of summaries by language"><table class="sd-table"><thead><tr><th>Published in</th><th class="sd-num">Records with a summary</th><th class="sd-num">English words</th><th class="sd-num">French words</th><th class="sd-num">Spanish words</th></tr></thead><tbody>${rows.map(r=>`<tr><th scope="row"><a href="/site-data/summaries?language=${esc(r[0])}&amp;has=summary">${esc(languageName(r[0]))}</a></th><td class="sd-num">${f(r[4].summary)} <small>${share(r[4].summary,r[4].n)}%</small></td><td class="sd-num">${f(r[1])}</td><td class="sd-num">${f(r[2])}</td><td class="sd-num">${f(r[3])}</td></tr>`).join('')}</tbody></table></div>`;
}

let popping=null;
export async function bindSiteData(path){
 const r=siteDataRoute(path),root=document.querySelector('[data-site-data]');if(!r||!root)return;
 const status=root.querySelector('[data-sd-state]');
 try{
  const [d]=await Promise.all([loadSnapshot(),script('/vendor/d3.min.js'),document.fonts?.ready]);if(!root.isConnected)return;
  const o=overview(d),text=values(d,o);root.querySelectorAll('[data-v]').forEach(e=>{if(text[e.dataset.v]!==undefined)e.textContent=text[e.dataset.v];});
  const built=new Date(d.builtAt);root.querySelector('[data-sd-built]').textContent=Number.isNaN(+built)?'':`Last recounted ${built.toLocaleString('en-GB',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'})} UK time.`;
  root.querySelectorAll('[data-sd-ready]').forEach(e=>{e.hidden=false;});status.hidden=true;
  bindPlayers();
  const ex=r.view?explorer(root,r.view,d,o):null;
  interaction(root,href=>{const u=new URL(href,location.origin);if(ex&&u.pathname===location.pathname){if(u.search===location.search){ex.scroll();return;}history.pushState(null,'',u.pathname+u.search);ex.start();ex.scroll();}else location.href=href;});
  // Table links on the same page filter in place too.
  root.addEventListener('click',e=>{const a=e.target.closest('a[href]');if(!a||!ex||e.ctrlKey||e.metaKey||e.shiftKey||a.closest('.sd-more'))return;const u=new URL(a.href);if(u.origin===location.origin&&u.pathname===location.pathname&&u.search){e.preventDefault();history.pushState(null,'',u.pathname+u.search);ex.start();ex.scroll();}});
  const words=root.querySelector('[data-sd-words]');if(words)wordsTable(words,d,o);
  const drawn=charts(root,{d,o},Boolean(ex)||r.view?.plan);
  if(ex){ex.start();if(popping)removeEventListener('popstate',popping);popping=()=>{if(root.isConnected)ex.start();};addEventListener('popstate',popping);await drawn;if(root.isConnected&&scrollY<200&&(ex.chosen()||location.hash==='#explore'))root.querySelector('#explore').scrollIntoView({behavior:'instant'});}
  else if(!r.view){const live=async()=>{try{applyLiveStats(await json('/api/research/stats'),root);}catch{/* the hourly total stays */}};void live();const timer=setInterval(()=>{if(!root.isConnected)clearInterval(timer);else if(!document.hidden)void live();},60000);}
 }catch(error){console.error(error);if(root.isConnected)status.innerHTML='The figures could not be loaded just now. Please try again in a few minutes, or <a href="/research">search the research</a>.';}
}
