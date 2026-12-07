// Explore pages: research in practice, widely discussed research, practitioner-led
// research, This week in EBP, trials in progress, evidence gaps, events and country
// profiles. Each page is its own URL. Data comes from /api/explore/* (read-only
// public functions); the page shell renders at once and the lists fill in.
import {countryFlagEmoji} from './initial-profile.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const EMAIL='hello@thinkingaboutpolicing.org';
const regionNames=(()=>{try{return new Intl.DisplayNames(['en-GB'],{type:'region'});}catch{return null;}})();
export const countryName=code=>{const c=String(code||'').toUpperCase();try{return (/^[A-Z]{2}$/.test(c)&&regionNames?.of(c))||c;}catch{return c;}};
const flag=code=>code?`<span class="country-flag" aria-hidden="true">${countryFlagEmoji(code)}</span>`:'';
const fmtDate=(d,opts={day:'numeric',month:'short',year:'numeric'})=>{if(!d)return '';const t=new Date(String(d).length===10?d+'T12:00:00Z':d);return Number.isNaN(t.getTime())?'':t.toLocaleDateString('en-GB',{timeZone:'UTC',...opts});};
const n=v=>Number(v||0).toLocaleString('en-GB');
const safe=u=>{try{const x=new URL(u);return ['http:','https:'].includes(x.protocol)?x.href:'';}catch{return '';}};
const ext=(url,text,cls='')=>{const u=safe(url);return u?`<a class="${cls}" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${text}<span class="sr-only"> (opens in a new tab)</span></a>`:text;};

// Every officially assigned ISO 3166-1 alpha-2 code, so that a country without
// listings still has a page that asks for help.
export const ISO_CODES='AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
// Territories with no police service of their own are not counted as gaps.
const NOT_GAPS=new Set(['AQ','BV','HM','TF','GS','UM','IO','CC','CX','NF','PN','TK','SJ','BQ','EH']);

export const SECTIONS=[
 {path:'/in-practice',title:'Research in practice',eyebrow:'From research to practice',intro:'Research that police services and governments have tested, adopted, scaled up or written into policy, with a link to the evidence that it was used.',icon:'shield'},
 {path:'/widely-discussed',title:'Widely discussed research',eyebrow:'Being cited now',intro:'Policing research in the catalogue that is being cited most this year and last, from open citation data.',icon:'research'},
 {path:'/practitioner-research',title:'Practitioner-led research',eyebrow:'Research by police',intro:'Studies with at least one author working for a police or law enforcement organisation.',icon:'people'},
 {path:'/news',title:'This week in EBP',eyebrow:'In the news',intro:'News and magazine stories from around the world that report a specific study, trial or evaluation.',icon:'globe'},
 {path:'/trials',title:'Trials in progress',eyebrow:'Coming soon',intro:'Registered policing trials and studies that have not reported yet, so you can see what is coming and avoid running the same study twice.',icon:'replay'},
 {path:'/evidence-gaps',title:'Evidence gaps',eyebrow:'What is missing',intro:'Policing topics with the least research in the catalogue, worked out from the catalogue itself.',icon:'search'},
 {path:'/events',title:'Events',eyebrow:'Calendar',intro:'Upcoming conferences, symposia and seminars on evidence-based policing and policing research.',icon:'list'},
 {path:'/countries',title:'Countries',eyebrow:'Around the world',intro:'Every country’s sources, research, events and trials, and the countries where we are still looking.',icon:'globe'}
];
export const EXPLORE_PATHS=new Set(['/explore',...SECTIONS.map(s=>s.path)]);
export const isExplorePath=path=>EXPLORE_PATHS.has(path)||/^\/countries\/[a-z]{2}$/.test(path);

const cache=new Map();
async function load(endpoint){
 const hit=cache.get(endpoint);if(hit&&Date.now()-hit.at<300000)return hit.data;
 const reply=await fetch('/api/explore/'+endpoint,{headers:{Accept:'application/json'}});
 if(!reply.ok)throw Error('unavailable');
 const data=await reply.json();cache.set(endpoint,{at:Date.now(),data});return data;
}

function head(section,extra=''){
 return `<section class="container page-head explore-head"><a class="breadcrumb" href="/explore">Explore</a><p class="eyebrow">${esc(section.eyebrow)}</p><h1>${esc(section.title)}</h1><p>${esc(section.intro)}</p>${extra}</section>`;
}
const slot=(name,extra='')=>`<div class="explore-slot" data-explore="${name}" ${extra} aria-live="polite" aria-busy="true"><p class="explore-loading">Loading…</p></div>`;
const unavailable='<div class="notice"><p>This list could not be loaded just now. Please try again shortly.</p></div>';
const tellUs=(what)=>`<aside class="explore-tell"><h2>Know of ${what}?</h2><p>Email <a href="mailto:${EMAIL}">${EMAIL}</a> with a link to the source. Every entry is checked against the original before it is listed, and ID-EBP never takes credit for anyone's work.</p></aside>`;
const STAGES={'policy':['Written into policy','Adopted as national or organisational policy or guidance.'],'scaled':['Scaled up','Rolled out beyond the place where it was first tested.'],'adopted':['Adopted','Kept as normal practice by the organisation that tested it.'],'field-tested':['Tested in the field','Tested by a police service in its own operations.']};

// Research in practice: themes are worked out from each entry's own words, so a
// new entry is filed without any extra data. An entry can have more than one.
export const PRACTICE_THEMES=[
 ['hot-spots','Hot spots and patrol',/hot ?spots?|puntos calientes|foot patrol|preventive patrol|patrol visits|patrullaje/i],
 ['focused-deterrence','Focused deterrence and violence reduction',/focused deterrence|disuasi[oó]n focalizada|ceasefire|group violence|drug market|no violence alliance|initiative to reduce violence|fica vivo|alto al fuego|homicide reduction/i],
 ['procedural-justice','Procedural justice and legitimacy',/procedural justice|legitimacy|community engagement trial|public assessment of the police|public trust/i],
 ['community-policing','Community and problem-oriented policing',/community policing|problem-oriented|neighbourhood network|confidence patrols|iwi community panels/i],
 ['domestic-abuse','Domestic abuse and violence against women',/domestic|intimate partner|gender-based|violencia de g[eé]nero|women|lethality|marac|relationship abuse/i],
 ['diversion','Diversion and out-of-court disposals',/deferred prosecution|diversion|alternative to prosecution|conditional caution|out of court/i],
 ['harm','Crime harm and targeting',/harm index/i],
 ['body-worn-video','Body-worn video',/body[- ]worn/i],
 ['risk-partnership','Risk assessment and partnership working',/risk assessment|risk-driven|hub model|situation table|multi-agency/i],
 ['management','Police management and training',/training|transfers|police performance|measure of its performance/i]
];
export const practiceThemes=i=>{const text=[i.researchTitle,i.summary,i.organisation,i.evidenceTitle].join(' ');return PRACTICE_THEMES.filter(([,,re])=>re.test(text)).map(([k])=>k);};

// Regions follow the UN geoscheme, with the Americas split as most readers expect.
const REGION_CODES={
 'africa':'AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TD TG TN TZ UG YT ZA ZM ZW',
 'asia':'AE AF AM AZ BD BH BN BT CN CY GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE',
 'europe':'AD AL AT AX BA BE BG BY CH CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK',
 'latin-america':'AG AI AR AW BB BL BO BQ BR BS BZ CL CO CR CU CW DM DO EC FK GD GF GP GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PR PY SR SV SX TC TT UY VC VE VG VI',
 'north-america':'BM CA GL PM US',
 'oceania':'AS AU CK FJ FM GU KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV VU WF WS'
};
export const PRACTICE_REGIONS={'africa':'Africa','asia':'Asia','europe':'Europe','latin-america':'Latin America and the Caribbean','north-america':'North America','oceania':'Oceania'};
export const regionOf=code=>{const c=String(code||'').toUpperCase();return Object.keys(REGION_CODES).find(r=>REGION_CODES[r].split(' ').includes(c))||'';};
const isCountry=c=>ISO_CODES.includes(String(c||'').toUpperCase());
export const practiceFilters=params=>{const v=k=>String(params.get(k)||'');return {stage:Object.hasOwn(STAGES,v('stage'))?v('stage'):'',region:Object.hasOwn(PRACTICE_REGIONS,v('region'))?v('region'):'',theme:PRACTICE_THEMES.some(([k])=>k===v('theme'))?v('theme'):'',country:isCountry(v('country'))?v('country').toUpperCase():''};};
const practiceUrl=(f,change={})=>{const next={...f,...change};const q=new URLSearchParams();for(const k of ['stage','region','country','theme'])if(next[k])q.set(k,k==='country'?next[k].toLowerCase():next[k]);const s=q.toString();return '/in-practice'+(s?'?'+s:'');};
export const filterPractice=(items,f)=>items.filter(i=>(!f.stage||i.stage===f.stage)&&(!f.region||regionOf(i.country)===f.region)&&(!f.country||i.country===f.country)&&(!f.theme||practiceThemes(i).includes(f.theme)));
const chipRow=(label,all,entries,current,key,f)=>`<nav class="explore-chips practice-chips" aria-label="${esc(label)}"><span class="practice-chips-label">${esc(label)}</span><a href="${esc(practiceUrl(f,{[key]:''}))}" ${current?'':'aria-current="true"'}>${esc(all)}</a>${entries.map(([k,text])=>`<a href="${esc(practiceUrl(f,{[key]:k,...(key==='region'?{country:''}:{})}))}" ${current===k?'aria-current="true"':''}>${esc(text)}</a>`).join('')}</nav>`;

export function explorePage(path,params,ctx){
 if(path==='/explore')return exploreHub(ctx);
 if(path==='/countries')return countriesPage(ctx);
 if(path.startsWith('/countries/'))return countryPage(path.slice(11).toUpperCase(),ctx);
 const section=SECTIONS.find(s=>s.path===path);
 if(!section)return null;
 if(path==='/in-practice'){
  const f=practiceFilters(params);
  const chips=chipRow('Stage','All stages',Object.entries(STAGES).map(([k,[label]])=>[k,label]),f.stage,'stage',f)
   +chipRow('Region','All regions',Object.entries(PRACTICE_REGIONS),f.region,'region',f)
   +chipRow('Theme','All themes',PRACTICE_THEMES.map(([k,label])=>[k,label]),f.theme,'theme',f)
   +`<div class="practice-country" data-practice-country>${f.country?`<p class="small">Showing ${flag(f.country)} ${esc(countryName(f.country))} only. <a href="${esc(practiceUrl(f,{country:''}))}">Show all countries</a></p>`:''}</div>`;
  const suggest=`mailto:${EMAIL}?subject=${encodeURIComponent('Research in practice: suggested example')}&body=${encodeURIComponent('Research (link or DOI):\nPolice force or agency, and country:\nWhat was done, and when:\nLink showing it was used (force, government or inspection document, evaluation or news report):\n')}`;
  return head(section,chips)+`<section class="container explore-body"><div class="explore-main"><div class="practice-intro"><h2>What counts as research in practice</h2><p>An entry shows that a police service, government or partner agency tested, kept, extended or wrote into policy a practice drawn from a specific piece of research. Each one needs a source, separate from the research itself, that shows the use: a force or government document, an inspection or evaluation report, or a news report. Listing records that something was used. It does not mean ID-EBP endorses it or that it worked, and some entries report mixed or null results.</p></div>${slot('practice')}</div><aside class="explore-side"><h2>How entries are checked</h2><dl class="explore-stages">${Object.entries(STAGES).map(([,[l,d]])=>`<dt>${esc(l)}</dt><dd>${esc(d)}</dd>`).join('')}</dl><p class="small muted">Each entry links to the research and to a separate source showing it was used, such as a force or government document, an inspection report or an evaluation. Listing records use, not effectiveness: follow the research link to judge the evidence yourself. Themes and regions are worked out from each entry's text and country.</p><aside class="explore-tell"><h2>Suggest an example</h2><p>Know of research that a police service has used? Send the research, the force or agency, and a link showing the use. Every suggestion is checked against the original before it is listed, and ID-EBP never takes credit for anyone's work.</p><p><a class="button button-outline" href="${esc(suggest)}">Suggest an example</a></p><p class="small muted"><a href="mailto:${EMAIL}">${EMAIL}</a></p></aside></aside></section>`;
 }
 if(path==='/widely-discussed')return head(section)+`<section class="container explore-narrow">${slot('discussed')}<p class="small muted explore-foot">Citation counts come from <a href="https://openalex.org" target="_blank" rel="noopener noreferrer">OpenAlex</a> and cover catalogue records that have a DOI. Being cited shows that other researchers are discussing a study; it does not show that the study is good or that its findings hold.</p></section>`;
 if(path==='/practitioner-research'){
  const q=params.get('q')||'';
  return head(section,`<form class="search-form explore-search" action="/practitioner-research" role="search"><label class="sr-only" for="practitioner-q">Search practitioner-led research</label><input id="practitioner-q" type="search" name="q" value="${esc(q)}" placeholder="Search by title or police organisation"><button class="button" type="submit">Search</button></form>`)+`<section class="container explore-narrow">${slot('practitioner')}<p class="small muted explore-foot">Found from author affiliations in <a href="https://openalex.org" target="_blank" rel="noopener noreferrer">OpenAlex</a> for catalogue records with a DOI. A study is listed when at least one author is recorded as working for a police service, police academy or other law enforcement body. Affiliation data can be incomplete, so some practitioner research will be missing. ${tellUs('practitioner research we have missed')}</p></section>`;
 }
 if(path==='/news')return head(section)+`<section class="container explore-narrow">${slot('news')}<p class="small muted explore-foot">Only stories that name the research they report are included. ID-EBP lists the headline, outlet and link, plus a short note in its own words; read the full story on the publisher's site. Stories are found and checked each night, in English, Spanish, Ukrainian and other languages.</p></section>`;
 if(path==='/trials')return head(section)+`<section class="container explore-narrow">${slot('trials')}<p class="small muted explore-foot">From public trial registries: <a href="https://clinicaltrials.gov" target="_blank" rel="noopener noreferrer">ClinicalTrials.gov</a> (checked weekly), <a href="https://osf.io/registries" target="_blank" rel="noopener noreferrer">OSF Registries</a> and others found by the nightly crawl. A study leaves this page when its registry shows it has finished. ${tellUs('a registered policing trial')}</p></section>`;
 if(path==='/evidence-gaps')return head(section)+`<section class="container explore-narrow"><div class="notice"><p>Useful if you are choosing a dissertation, a force research project or a funding priority. A thin topic here may still have research elsewhere: this counts only what ID-EBP lists, matched by topic words in titles and tags.</p></div>${slot('gaps')}</section>`;
 if(path==='/events')return head(section)+`<section class="container explore-narrow">${slot('events')}${tellUs('an event we should list')}</section>`;
 return null;
}

function exploreHub(ctx){
 const extra=[
  {path:'/research',title:'Search research',intro:'Search the whole catalogue of studies, reviews and evaluations by topic, title or author.'},
  {path:'/directory',title:'Research sources',intro:'Universities, research centres, societies, publishers and writers that produce policing research.'},
  {path:'/sources/societies',title:'EBP societies',intro:'Societies of evidence-based policing around the world.'}
 ];
 return `<section class="container page-head explore-head"><p class="eyebrow">Explore ID-EBP</p><h1>Explore the directory</h1><p>Each part of the directory has its own page. Start with a question, a country or a topic.</p></section>
 <section class="container explore-grid-wrap"><div class="explore-grid">${SECTIONS.map(s=>`<a class="explore-tile" href="${s.path}">${ctx.icon(s.icon)}<span class="eyebrow">${esc(s.eyebrow)}</span><strong>${esc(s.title)}</strong><span>${esc(s.intro)}</span></a>`).join('')}${extra.map(s=>`<a class="explore-tile explore-tile-plain" href="${s.path}"><strong>${esc(s.title)}</strong><span>${esc(s.intro)}</span></a>`).join('')}</div></section>`;
}

function countriesPage(ctx){
 const section=SECTIONS.find(s=>s.path==='/countries');
 return head(section)+`<section class="container explore-narrow">${slot('countries')}</section>`;
}

function countryPage(code,ctx){
 if(!ISO_CODES.includes(code))return null;
 const name=countryName(code);
 const list=ctx.sources.filter(s=>ctx.countryCodeOf(s)===code);
 const sources=list.length?`<section class="profile-section" id="country-sources"><h2>Sources based in ${esc(name)}</h2>${list.map(s=>ctx.sourceRow(s,true)).join('')}</section>`:'';
 const looking=list.length?'':`<div class="explore-looking"><h2>We’re looking for sources in ${esc(name)}</h2><p>ID-EBP aims to list at least one source of policing research from every country: a university, research centre, police academy, society or a single piece of research. If you know one in ${esc(name)}, or would like to be the regional volunteer for ${esc(name)}, please get in touch.</p><p class="button-row"><a class="button" href="/source-workspace?add=1">Add an organisation</a><a class="button button-outline" href="/volunteer">Volunteer</a><a class="text-link" href="mailto:${EMAIL}">${EMAIL}</a></p></div>`;
 return `<section class="container page-head explore-head"><a class="breadcrumb" href="/countries">Countries</a><p class="eyebrow">Country profile</p><h1>${flag(code)} ${esc(name)}</h1><p>Policing research sources, research, events and trials connected with ${esc(name)}.</p></section>
 <section class="container explore-country">${looking}<div class="explore-stats" data-explore="country" data-code="${code}" aria-live="polite"><p class="explore-loading">Loading…</p></div>${sources}<div data-explore="country-detail" data-code="${code}"></div><p class="small muted">Research is counted by the country of the source that lists it, so international collections are counted where they are based. ${list.length?`<a href="/directory?based=${encodeURIComponent(list[0].country)}">Filter the directory</a> · `:''}<a href="/research">Search research</a></p></section>`;
}

// ---------------------------------------------------------------------------
// List renderers
// ---------------------------------------------------------------------------

function practiceCountries(items,f){
 const counts=new Map();for(const i of filterPractice(items,{...f,country:''}))counts.set(i.country,(counts.get(i.country)||0)+1);
 const list=[...counts].sort((a,b)=>countryName(a[0]).localeCompare(countryName(b[0])));
 if(list.length<2&&!f.country)return '';
 return `<label class="practice-country-select">Country <select data-practice-country-select><option value="">All countries (${n([...counts.values()].reduce((a,b)=>a+b,0))})</option>${list.map(([c,k])=>`<option value="${esc(c.toLowerCase())}" ${f.country===c?'selected':''}>${esc(countryName(c))} (${n(k)})</option>`).join('')}${f.country&&!counts.has(f.country)?`<option value="${esc(f.country.toLowerCase())}" selected>${esc(countryName(f.country))} (0)</option>`:''}</select></label> <button class="button button-outline practice-country-apply" type="button" data-practice-country-apply>Apply</button>`;
}

// Catalogue search accepts 100 characters; cut at a word boundary so an exact search
// never ends in a partial word (the catalogue has no link-by-id page).
export const catalogueQuery=title=>{const t=String(title||'').replace(/\s+/g,' ').trim();if(t.length<=100)return t;const cut=t.slice(0,101);const sp=cut.lastIndexOf(' ');return (sp>0?cut.slice(0,sp):t.slice(0,100)).replace(/[\s:;,.–—-]+$/,'');};

export function practiceList(data,params=new URLSearchParams()){
 const f=practiceFilters(params);
 const items=filterPractice(data.items||[],f);
 const filtered=Boolean(f.stage||f.region||f.theme||f.country);
 if(!items.length)return `<div class="empty-state"><h2>${filtered?'No entries match these filters yet':'No entries yet'}</h2><p>New examples are added as they are found and checked. If you know of one, please suggest it.</p>${filtered?'<a class="button button-outline" href="/in-practice">Show all examples</a>':''}</div>`;
 const themeLabel=Object.fromEntries(PRACTICE_THEMES.map(([k,l])=>[k,l]));
 return `<p class="explore-count">${filtered?`${n(items.length)} of ${n(data.items.length)} examples`:`${n(items.length)} ${items.length===1?'example':'examples'}`} · ${n(new Set(items.map(i=>i.country)).size)} ${new Set(items.map(i=>i.country)).size===1?'country':'countries'}</p>`+items.map(i=>`<article class="practice-card stage-${esc(i.stage)}"><div class="practice-meta"><span class="stage-pill">${esc(STAGES[i.stage]?.[0]||i.stage)}</span><span>${flag(i.country)} ${esc(i.organisation)}${isCountry(i.country)?`, <a href="/countries/${esc(String(i.country).toLowerCase())}">${esc(countryName(i.country))}</a>`:''}</span></div>
 <p class="practice-summary">${esc(i.summary)}</p>
 <dl class="practice-links"><div><dt>Research</dt><dd>${ext(i.researchUrl,esc(i.researchTitle))}${i.year||i.source?` <span class="muted">(${[i.year,i.source].filter(Boolean).map(esc).join(', ')})</span>`:''}${i.recordId&&String(i.researchTitle||'').trim()?` <a class="practice-record" href="/research?${esc(new URLSearchParams({q:catalogueQuery(i.researchTitle),exact:'1'}))}">Find it in the ID-EBP catalogue</a>`:''}</dd></div>
 <div><dt>Evidence of use</dt><dd>${ext(i.evidenceUrl,esc(i.evidenceTitle))} <span class="muted">(${esc(i.evidenceKind)}${i.evidenceDate?', '+fmtDate(i.evidenceDate,{month:'short',year:'numeric'}):''})</span></dd></div></dl>
 ${practiceThemes(i).length?`<p class="practice-themes">${practiceThemes(i).map(k=>`<a class="tag" href="${esc(practiceUrl({...f,theme:k}))}">${esc(themeLabel[k])}</a>`).join('')}</p>`:''}
 <p class="practice-checked small muted">Checked by ${esc(i.reviewedBy)}, ${fmtDate(i.publishedAt)}</p></article>`).join('');
}

function discussedList(data){
 if(!data.items.length)return `<div class="empty-state"><h2>Citation data is being collected</h2><p>Counts are gathered a few thousand records at a time each night. Please check back soon.</p></div>`;
 const max=Math.max(...data.items.map(i=>i.citedRecent),1);
 const [a,b]=data.years||[];
 return `<p class="explore-count">Citations in ${esc(a)} and ${esc(b)} · ${n(data.tracked)} studies tracked · checked ${fmtDate(data.checked)}</p><ol class="discussed-list">`+data.items.filter(i=>i.record).map((i,k)=>`<li><span class="discussed-rank">${k+1}</span><div><h3>${ext(i.record.url,esc(i.record.title))}</h3><p class="small muted">${[i.record.authors&&String(i.record.authors).split(';').slice(0,3).join(';')+(String(i.record.authors).split(';').length>3?' et al.':''),i.record.year,i.record.publication].filter(Boolean).map(esc).join(' · ')}</p><div class="discussed-bar" aria-hidden="true"><i style="width:${Math.max(4,Math.round(i.citedRecent/max*100))}%"></i></div><p class="small"><strong>${n(i.citedRecent)}</strong> recent citations · ${n(i.citedTotal)} in total${i.citedPrior?` · ${n(i.citedPrior)} in the two years before`:''}${i.news?` · <a href="/news">${n(i.news)} news ${i.news===1?'story':'stories'}</a>`:''}</p></div></li>`).join('')+'</ol>';
}

function practitionerList(data,params){
 if(!data.items.length)return `<div class="empty-state"><h2>${params.get('q')?'Nothing matches that search':'Affiliation data is being collected'}</h2><p>${params.get('q')?'Try a shorter search or a police organisation’s name.':'Records are checked a few thousand at a time each night.'}</p></div>`;
 const pages=Math.max(1,Math.ceil(data.total/24)),page=data.page;
 const url=p=>'/practitioner-research?'+new URLSearchParams({...(params.get('q')?{q:params.get('q')}:{}),page:p});
 return `<p class="explore-count">${n(data.total)} studies · ${n(data.organisations)} police and law enforcement organisations</p>`+data.items.map(i=>`<article class="explore-row"><h3>${ext(i.url,esc(i.title))}</h3><p class="small muted">${[i.authors&&String(i.authors).split(';').slice(0,4).join(';'),i.year,i.publication].filter(Boolean).map(esc).join(' · ')}</p><div class="tags">${i.organisations.map(o=>`<span class="tag">${esc(o)}</span>`).join('')}</div></article>`).join('')+
 (pages>1?`<nav class="pagination" aria-label="Result pages">${page>1?`<a class="button button-outline" href="${esc(url(page-1))}">Previous</a>`:''}<span>Page ${page} / ${pages}</span>${page<pages?`<a class="button button-outline" href="${esc(url(page+1))}">Next</a>`:''}</nav>`:'');
}

function newsList(data){
 if(!data.items.length)return `<div class="empty-state"><h2>The first stories are being checked</h2><p>Each night the crawl looks for news and magazine stories that report a specific study. Only stories that pass an independent check appear here.</p><a class="button button-outline" href="/widely-discussed">See widely discussed research</a></div>`;
 const weeks=new Map();for(const i of data.items){if(!weeks.has(i.week))weeks.set(i.week,[]);weeks.get(i.week).push(i);}
 return [...weeks].map(([week,items])=>`<section class="news-week"><h2>Week of ${fmtDate(week,{day:'numeric',month:'long',year:'numeric'})}</h2>${items.map(i=>`<article class="explore-row"><p class="small muted">${flag(i.country)} ${esc(i.outlet)} · ${fmtDate(i.publishedOn)}${i.language&&i.language!=='en'?` · ${esc(i.language.toUpperCase())}`:''}</p><h3 ${i.language&&i.language!=='en'?`lang="${esc(i.language)}"`:''}>${ext(i.url,esc(i.title))}</h3>${i.titleEn&&i.titleEn!==i.title?`<p class="small muted">${esc(i.titleEn)}</p>`:''}${i.summary?`<p>${esc(i.summary)}</p>`:''}<p class="small">Reports: ${i.citedRecordId?`<a href="/research?q=${encodeURIComponent(i.citedTitle||'')}">${esc(i.citedTitle)}</a>`:ext(i.citedUrl,esc(i.citedTitle||'the cited study'))}</p></article>`).join('')}</section>`).join('');
}

const TRIAL_STATUS={'recruiting':'Recruiting','not yet recruiting':'Not yet recruiting','enrolling by invitation':'Enrolling by invitation','active':'Under way','registered':'Registered'};
function trialsList(data){
 if(!data.items.length)return `<div class="empty-state"><h2>No trials listed yet</h2><p>Registries are checked each week.</p></div>`;
 return `<p class="explore-count">${n(data.items.length)} studies · checked ${fmtDate(data.checked)}</p>`+data.items.map(i=>`<article class="explore-row"><p class="small muted"><span class="status-pill">${esc(TRIAL_STATUS[i.status]||i.status)}</span> ${esc(i.registry)} ${esc(i.registryId)}${i.country?` · ${flag(i.country)} ${esc(countryName(i.country))}`:''}</p><h3>${ext(i.url,esc(i.title))}</h3><p class="small muted">${[i.organisation,i.startOn&&'Started '+fmtDate(i.startOn,{month:'short',year:'numeric'}),i.registeredOn&&!i.startOn&&'Registered '+fmtDate(i.registeredOn),i.expectedEndOn&&'Expected to finish '+fmtDate(i.expectedEndOn,{month:'short',year:'numeric'})].filter(Boolean).map(esc).join(' · ')}</p></article>`).join('');
}

function gapsList(data){
 if(!data.items.length)return `<div class="empty-state"><h2>Being worked out</h2><p>The topic counts are refreshed each night.</p></div>`;
 const max=Math.max(...data.items.map(i=>i.records),1);
 return `<p class="explore-count">${n(data.items.length)} topics, fewest records first · refreshed ${fmtDate(data.checked)}</p><div class="table-wrap"><table class="gaps-table"><caption class="sr-only">Research in the catalogue by topic</caption><thead><tr><th scope="col">Topic</th><th scope="col">Records</th><th scope="col">Last 5 years</th><th scope="col">Evaluations and trials</th><th scope="col">Countries</th></tr></thead><tbody>${data.items.map(i=>`<tr class="${i.evaluations<10?'is-thin':''}"><th scope="row"><a href="/research?q=${encodeURIComponent(i.label)}">${esc(i.label)}</a>${i.evaluations<10?' <span class="thin-label">Thin evidence</span>':''}<span class="gap-bar" aria-hidden="true"><i style="width:${Math.max(2,Math.round(i.records/max*100))}%"></i></span></th><td>${n(i.records)}</td><td>${n(i.recent)}</td><td>${n(i.evaluations)}</td><td>${n(i.countries)}</td></tr>`).join('')}</tbody></table></div><p class="small muted">“Evaluations and trials” counts records labelled as evaluations or systematic reviews, or whose titles mention a trial, experiment, evaluation or systematic review. “Thin evidence” marks topics with fewer than ten.</p>`;
}

function eventsList(data){
 if(!data.items.length)return `<div class="empty-state"><h2>No upcoming events listed</h2><p>The nightly crawl looks for new events, and you can send one in.</p></div>`;
 const months=new Map();for(const e of data.items){const m=fmtDate(e.startsOn,{month:'long',year:'numeric'});if(!months.has(m))months.set(m,[]);months.get(m).push(e);}
 return [...months].map(([m,items])=>`<section class="news-week"><h2>${esc(m)}</h2>${items.map(e=>`<article class="explore-row event-row"><div class="event-date"><strong>${fmtDate(e.startsOn,{day:'numeric'})}${e.endsOn!==e.startsOn?'–'+fmtDate(e.endsOn,{day:'numeric'}):''}</strong><span>${fmtDate(e.startsOn,{month:'short'})}</span></div><div><h3>${ext(e.url,esc(e.name))}</h3><p class="small muted">${esc(e.organiser)}${e.sourceSlug?` · <a href="/source/${esc(e.sourceSlug)}">Directory listing</a>`:''}</p><p class="small">${e.online?'Online':`${flag(e.country)} ${[e.city,e.country&&countryName(e.country)].filter(Boolean).map(esc).join(', ')}`}${e.online&&e.city?' and in person':''} · ${esc(e.kind)}</p></div></article>`).join('')}</section>`).join('');
}

function countriesList(data,ctx){
 const counts=new Map(Object.entries(data||{}));
 for(const s of ctx.sources){const c=ctx.countryCodeOf(s);if(c&&!counts.has(c))counts.set(c,{sources:1,research:0});}
 const listed=[...counts].filter(([,v])=>v.sources>0).sort((a,b)=>countryName(a[0]).localeCompare(countryName(b[0])));
 const missing=ISO_CODES.filter(c=>!NOT_GAPS.has(c)&&!(counts.get(c)?.sources>0)).sort((a,b)=>countryName(a).localeCompare(countryName(b)));
 const total=ISO_CODES.filter(c=>!NOT_GAPS.has(c)).length;
 return `<div class="coverage-meter"><p><strong>${n(listed.length)}</strong> of ${n(total)} countries and territories have at least one listed source.</p><div class="discussed-bar" aria-hidden="true"><i style="width:${Math.round(listed.length/total*100)}%"></i></div></div>
 <h2>Countries with listings</h2><div class="country-grid explore-country-grid">${listed.map(([c,v])=>`<a class="country-tile" href="/countries/${c.toLowerCase()}">${flag(c)}<span><strong>${esc(countryName(c))}</strong><small>${n(v.sources)} ${v.sources===1?'source':'sources'}${v.research?` · ${n(v.research)} research`:''}${v.events?` · ${n(v.events)} ${v.events===1?'event':'events'}`:''}</small></span>${ctx.icon('arrow')}</a>`).join('')}</div>
 <h2 class="explore-gap-heading">Countries where we are still looking</h2><p class="muted">Know a university, research centre, police academy or researcher in one of these countries? Each page explains how to add it, or how to become the regional volunteer.</p><ul class="missing-countries">${missing.map(c=>`<li><a href="/countries/${c.toLowerCase()}">${flag(c)} ${esc(countryName(c))}</a></li>`).join('')}</ul>`;
}

function countryStats(d,listedSources){
 const stat=(value,label,href)=>`<a class="explore-stat" href="${href}"><strong>${n(value)}</strong><span>${label}</span></a>`;
 return `<div class="explore-stat-row">${stat(listedSources,listedSources===1?'source':'sources','#country-sources')}${stat(d.research,'research records','/research')}${stat(d.recent,'from the last five years','/research')}${stat(d.practice,'in practice','/in-practice')}${stat(d.trials,d.trials===1?'trial in progress':'trials in progress','/trials')}</div>`;
}
function countryDetail(d){
 const parts=[];
 if(d.latest?.length)parts.push(`<section class="profile-section"><h2>Latest research listed</h2>${d.latest.map(r=>`<article class="explore-row"><h3>${ext(r.url,esc(r.title))}</h3><p class="small muted">${[r.year,r.source].filter(Boolean).map(esc).join(' · ')}</p></article>`).join('')}<p><a class="text-link" href="/research">Search all research</a></p></section>`);
 if(d.topTags?.length)parts.push(`<section class="profile-section"><h2>Most common topics</h2><div class="tags large-tags">${d.topTags.map(t=>`<a class="tag" href="/research?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</div></section>`);
 if(d.events?.length)parts.push(`<section class="profile-section"><h2>Upcoming events</h2>${d.events.map(e=>`<p>${ext(e.url,esc(e.name))} <span class="muted">· ${fmtDate(e.startsOn)}${e.city?', '+esc(e.city):''}</span></p>`).join('')}</section>`);
 return parts.join('');
}

// ---------------------------------------------------------------------------
// Binding: fill each slot once the page is on screen.
// ---------------------------------------------------------------------------

export function bindExplore(path,params,ctx){
 if(!isExplorePath(path))return;
 const fill=async(name,endpoint,renderer)=>{
  const el=document.querySelector(`[data-explore="${name}"]`);if(!el)return;
  try{const data=await load(endpoint);if(!el.isConnected)return;el.innerHTML=renderer(data);}
  catch{if(el.isConnected)el.innerHTML=unavailable;}
  el.removeAttribute('aria-busy');
 };
 const q=new URLSearchParams();
 if(path==='/in-practice'){
  // One request for every entry; stage, region, country and theme filter in the page.
  void fill('practice','practice',data=>{
   const box=document.querySelector('[data-practice-country]');
   if(box){box.innerHTML=practiceCountries(data.items||[],practiceFilters(params));
    const select=box.querySelector('[data-practice-country-select]');
    // Navigate only when asked (Apply or Enter), so arrow keys can move through the list (WCAG 3.2.2).
    const go=()=>{location.href=practiceUrl(practiceFilters(params),{country:isCountry(select.value)?select.value.toUpperCase():''});};
    box.querySelector('[data-practice-country-apply]')?.addEventListener('click',go);
    select?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();go();}});}
   return practiceList(data,params);
  });
 }
 if(path==='/widely-discussed')void fill('discussed','discussed',discussedList);
 // The site's security policy blocks native form submission, so search navigates here.
 const searchForm=document.querySelector('.explore-search');
 if(searchForm)searchForm.addEventListener('submit',event=>{event.preventDefault();const value=String(new FormData(searchForm).get('q')||'').trim().slice(0,100);location.href=searchForm.getAttribute('action')+(value?'?'+new URLSearchParams({q:value}):'');});
 if(path==='/practitioner-research'){for(const k of ['q','page'])if(params.get(k))q.set(k,params.get(k));void fill('practitioner','practitioner?'+q,d=>practitionerList(d,params));}
 if(path==='/news')void fill('news','news',newsList);
 if(path==='/trials')void fill('trials','trials',trialsList);
 if(path==='/evidence-gaps')void fill('gaps','gaps',gapsList);
 if(path==='/events')void fill('events','events',eventsList);
 if(path==='/countries')void fill('countries','countries',d=>countriesList(d,ctx));
 if(path.startsWith('/countries/')){
  const code=path.slice(11).toUpperCase();
  const listed=ctx.sources.filter(s=>ctx.countryCodeOf(s)===code).length;
  void fill('country','country?code='+code,d=>countryStats(d,listed));
  void fill('country-detail','country?code='+code,countryDetail);
 }
}
