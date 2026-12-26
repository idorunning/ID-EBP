// Works out every figure on /site-data from the hourly snapshot (see the site_data_page
// migration). Pure functions with no page access, so the numbers can be tested on their own.
export const THEMES=['Investigation & forensics','Officer wellbeing','Crime prevention','Trust & legitimacy','Drugs & alcohol','Domestic & sexual violence','Training & education','Technology & AI','Community policing','Use of force','Terrorism & extremism','Cybercrime & fraud','Organised crime','Mental health'];
export const THEME_SEARCH=['criminal investigation','police wellbeing','crime prevention','police legitimacy','drugs','domestic abuse','police training','technology','community policing','use of force','terrorism','cybercrime','organised crime','mental health'];
export const FLAGS={summary:1,frSummary:2,esSummary:4,enTitle:8,frTitle:16,esTitle:32,authors:64,publication:128,doi:256,open:512,tags:1024,publisherTitle:2048,url:4096};
export const KIND_GROUPS=[
 ['journal','Journal articles',['journal-article','Journal article']],
 ['reports','Reports and evaluations',['report','evaluation','research-report','technical-report','policy-paper','working-paper','position-paper']],
 ['theses','Theses',['thesis','dissertation']],
 ['summaries','Summaries and briefings',['research-summary','briefing','guidance','programme-profile','practice-profile','toolkit-entry','research-brief','research-bulletin-article','systematic-review']],
 ['books','Books and chapters',['book','book-chapter','monograph','edited-book']],
 ['other','Everything else',[]]
];
export const STUDY_NAMES={'randomised-trial':'Randomised trials','comparison-study':'Comparison studies','evaluation':'Evaluations','systematic-review':'Systematic reviews','evidence-review':'Other evidence reviews','other-research':'Other research'};
export const SOURCE_TYPES=[
 ['University or research centre',['University','university','Academic','research_centre','research_institute','Researcher']],
 ['Government or official body',['Official']],['Independent organisation',['Independent']],['Police academy',['police_academy']],
 ['Charity',['Charity']],['Professional or EBP society',['Professional society','EBP society']],['Collection, blog, company or other',[]]
];
// A source can have several labels; the first match in this order decides its type.
const TYPE_ORDER=[3,4,5,0,1,2];
export const sourceType=kinds=>TYPE_ORDER.find(i=>SOURCE_TYPES[i][1].some(k=>(kinds||[]).includes(k)))??6;
const REGION_CODES={'Europe':'GB IE FR ES PT BE NL LU DE CH AT IT MT DK NO SE FI EE LT LV PL CZ SK HU SI HR BA RS MK BG GR UA CY IS RO AL ME MD BY RU XK','Asia':'KR JP CN TW HK IN ID TH PH MY SG BD PK LK VN KZ KG UZ TR IL AE SA QA JO LB IR IQ GE AM AZ NP KW OM BH MN MM KH TJ TM','Africa':'ZA KE NG GH SN ET UG TZ MW ZW ZM MA EG TN CM CI RW BW NA MZ','Latin America':'BR MX CO CL AR EC PE GT HN SV JM TT PY UY BO VE CR PA DO PR HT NI CU GY SR BB','North America':'US CA','Australia and Pacific':'AU NZ PG FJ'};
export const EUROPE=new Set(REGION_CODES.Europe.split(' ').filter(c=>c!=='RU'));
export const REGIONS=['Europe','Asia','Worldwide index','Australia and Pacific','North America','Latin America','Africa','Other'];
export const sourceRegion=(slug,country)=>slug==='openalex'?'Worldwide index':Object.keys(REGION_CODES).find(r=>REGION_CODES[r].split(' ').includes(country))||'Other';
const names=(()=>{try{return new Intl.DisplayNames(['en-GB'],{type:'language'});}catch{return null;}})();
const LANGUAGE_FIXES={no:'Norwegian',kl:'Greenlandic',mul:'More than one language',und:'Undetermined',zh:'Chinese'};
export const languageName=code=>{if(!code)return 'Not recorded';try{return LANGUAGE_FIXES[code]||names?.of(code)||code;}catch{return code;}};
// The seven colour groups of the dot chart.
export const LANGUAGE_GROUPS=['English','Portuguese','Korean','French','Nordic languages','Central & Eastern European','Spanish & Catalan','Other'];
const GROUP_OF={en:0,pt:1,ko:2,fr:3,sv:4,no:4,da:4,fi:4,is:4,fo:4,uk:5,pl:5,hu:5,cs:5,ro:5,bg:5,ru:5,sq:5,sk:5,hr:5,sr:5,sl:5,lt:5,lv:5,et:5,bs:5,mk:5,be:5,es:6,ca:6,gl:6};
export const languageGroup=code=>GROUP_OF[code]??(code?7:0);
export const PERIODS=[['Before 2000',0,1999],['2000–04',2000,2004],['2005–09',2005,2009],['2010–14',2010,2014],['2015–19',2015,2019],['2020 on',2020,9999]];
const period=y=>y?PERIODS.findIndex(p=>y<=p[2]):-1;

export function readSnapshot(payload){
 const d=payload?.data,r=d?.records;
 if(d?.version!==1||!Array.isArray(r?.s)||!r.s.length||['y','l','k','t','m','f'].some(k=>r[k]?.length!==r.s.length))throw Error('Figures unavailable');
 const kindGroup=d.kinds.map(k=>{const i=KIND_GROUPS.findIndex(g=>g[2].includes(k));return i<0?5:i;});
 const sources=d.sources.map(([slug,name,country,kinds])=>({slug,name,country,type:sourceType(kinds),region:sourceRegion(slug,country),records:0}));
 for(const s of r.s)if(s>=0)sources[s].records++;
 return {...d,sources,kindGroup,languages:d.languages.map(l=>l[0]),words:d.languages,n:r.s.length,builtAt:payload.builtAt,
  history:(payload.history||[]).map(([day,total,summaries,translated,englishTitles,notEnglish,tagged,studyTypes,episodes,hours])=>({day,total,summaries,translated,englishTitles,notEnglish,tagged,studyTypes,episodes,hours}))};
}

const HAS={summary:1,translated:[2,4],englishTitle:8,authors:64,publication:128,doi:256,open:512};
export const DETAILS=[['summary','a summary'],['translated','a French and Spanish summary'],['englishTitle','an English title added'],['authors','authors'],['year','a year'],['publication','a publication name'],['doi','a DOI'],['open','confirmed free access'],['study','a study type'],['language','a language']];
const hasDetail=(d,i,key)=>{const r=d.records;if(key==='year')return r.y[i]>0;if(key==='study')return r.t[i]>=0;if(key==='language')return r.l[i]>=0;const bit=HAS[key];return Array.isArray(bit)?bit.every(b=>r.f[i]&b):Boolean(r.f[i]&bit);};

// The filters a visitor can combine, read from the page address. Unknown values are dropped.
export const FILTER_KEYS=['language','theme','country','source','kind','study','from','to','has','missing'];
export function readFilters(params,d){
 const f={},get=k=>(params.get(k)||'').slice(0,120);
 if(get('language')==='none'||d.languages.includes(get('language')))f.language=get('language');
 if(/^\d{1,2}$/.test(get('theme'))&&THEMES[+get('theme')])f.theme=+get('theme');
 if(d.sources.some(s=>s.country===get('country')))f.country=get('country');
 if(d.sources.some(s=>s.slug===get('source')))f.source=get('source');
 if(KIND_GROUPS.some(g=>g[0]===get('kind')))f.kind=get('kind');
 if(d.studies.includes(get('study')))f.study=get('study');
 for(const k of ['from','to'])if(/^\d{4}$/.test(get(k)))f[k]=+get(k);
 if(get('from')==='none')f.from='none';
 for(const k of ['has','missing'])if(DETAILS.some(x=>x[0]===get(k)))f[k]=get(k);
 if(f.from==='none')delete f.to;
 return f;
}
export function matcher(d,f){
 const r=d.records,tests=[];
 if(f.language){const l=f.language==='none'?-1:d.languages.indexOf(f.language);tests.push(i=>r.l[i]===l);}
 if(f.theme!==undefined)tests.push(i=>r.m[i]>>f.theme&1);
 if(f.source){const s=d.sources.findIndex(x=>x.slug===f.source);tests.push(i=>r.s[i]===s);}
 if(f.country)tests.push(i=>r.s[i]>=0&&d.sources[r.s[i]].country===f.country);
 if(f.kind){const g=KIND_GROUPS.findIndex(x=>x[0]===f.kind);tests.push(i=>(r.k[i]<0?5:d.kindGroup[r.k[i]])===g);}
 if(f.study){const t=d.studies.indexOf(f.study);tests.push(i=>r.t[i]===t);}
 if(f.from==='none')tests.push(i=>!r.y[i]);else{if(f.from)tests.push(i=>r.y[i]>=f.from);if(f.to)tests.push(i=>r.y[i]&&r.y[i]<=f.to);}
 if(f.has)tests.push(i=>hasDetail(d,i,f.has));
 if(f.missing)tests.push(i=>!hasDetail(d,i,f.missing));
 return i=>tests.every(t=>t(i));
}
// The same choice in the form the records list understands.
export function recordQuery(f){
 const q={};
 for(const k of ['language','theme','country','source','study','has','missing'])if(f[k]!==undefined)q[k]=String(f[k]);
 if(f.from==='none')q.noYear='1';else{if(f.from)q.yearFrom=String(f.from);if(f.to)q.yearTo=String(f.to);}
 if(f.kind){const g=KIND_GROUPS.find(x=>x[0]===f.kind);if(g[2].length)q.kinds=g[2].join(',');else q.notKinds=KIND_GROUPS.flatMap(x=>x[2]).join(',');}
 return q;
}
const tally=n=>new Array(n).fill(0);
export function breakdown(d,f={}){
 const r=d.records,ok=matcher(d,f),o={n:0,language:tally(d.languages.length),noLanguage:0,theme:tally(THEMES.length),source:tally(d.sources.length),kind:tally(6),study:tally(d.studies.length),country:{},year:new Map(),detail:Object.fromEntries(DETAILS.map(x=>[x[0],0]))};
 for(let i=0;i<d.n;i++){
  if(!ok(i))continue;o.n++;
  if(r.l[i]>=0)o.language[r.l[i]]++;else o.noLanguage++;
  for(let t=0;t<THEMES.length;t++)if(r.m[i]>>t&1)o.theme[t]++;
  if(r.s[i]>=0){o.source[r.s[i]]++;const c=d.sources[r.s[i]].country;if(c)o.country[c]=(o.country[c]||0)+1;}
  o.kind[r.k[i]<0?5:d.kindGroup[r.k[i]]]++;if(r.t[i]>=0)o.study[r.t[i]]++;
  o.year.set(r.y[i],(o.year.get(r.y[i])||0)+1);
  for(const [k] of DETAILS)if(hasDetail(d,i,k))o.detail[k]++;
 }
 return o;
}

export function overview(d){
 const r=d.records,F=FLAGS,en=d.languages.indexOf('en');
 const count=bit=>{let c=0;for(const f of r.f)if(f&bit)c++;return c;};
 const full={url:count(F.url),tags:count(F.tags),authors:count(F.authors),publication:count(F.publication),summary:count(F.summary),frSummary:count(F.frSummary),esSummary:count(F.esSummary),bothSummaries:r.f.filter(f=>f&F.frSummary&&f&F.esSummary).length,doi:count(F.doi),open:count(F.open),year:0,language:0,study:0,enTitle:0,frTitle:count(F.frTitle),esTitle:count(F.esTitle)};
 let publisherTitles=0,notEnglish=0;
 const byLanguage=d.languages.map(code=>({code,name:languageName(code),n:0,enTitle:0,frTitle:0,esTitle:0,summary:0,frSummary:0,esSummary:0,tags:0,study:0}));
 const years=new Map(),kinds=tally(6),studies=tally(d.studies.length),themes=THEMES.map(()=>({n:0,periods:tally(6),studies:tally(d.studies.length)})),periods=tally(6),pairs=new Map();
 for(let i=0;i<d.n;i++){
  const f=r.f[i],l=r.l[i],y=r.y[i],p=period(y);
  if(y)full.year++;if(r.t[i]>=0){full.study++;studies[r.t[i]]++;}
  if(l>=0){full.language++;const b=byLanguage[l];b.n++;for(const k of ['enTitle','frTitle','esTitle','summary','frSummary','esSummary','tags'])if(f&F[k])b[k]++;if(r.t[i]>=0)b.study++;if(l!==en){notEnglish++;if(f&F.enTitle)full.enTitle++;if(f&F.publisherTitle)publisherTitles++;}}
  kinds[r.k[i]<0?5:d.kindGroup[r.k[i]]]++;if(p>=0)periods[p]++;
  const row=y?Math.max(y,1974):0;if(!years.has(row))years.set(row,tally(8));years.get(row)[l<0?0:languageGroup(d.languages[l])]++;
  const m=r.m[i];if(m){const on=[];for(let t=0;t<THEMES.length;t++)if(m>>t&1){on.push(t);themes[t].n++;if(p>=0)themes[t].periods[p]++;if(r.t[i]>=0)themes[t].studies[r.t[i]]++;}
   for(let a=0;a<on.length;a++)for(let b=a+1;b<on.length;b++){const key=on[a]*100+on[b];pairs.set(key,(pairs.get(key)||0)+1);}}
 }
 const sum=k=>d.words.reduce((t,w)=>t+w[k],0)+(d.unknownLanguageWords?.[k-1]||0);
 const countries={};for(const s of d.sources)if(s.country)countries[s.country]=(countries[s.country]||0)+1;
 const types=SOURCE_TYPES.map(([name],i)=>{const all=d.sources.filter(s=>s.type===i);return {i,name,n:all.length,active:all.filter(s=>s.records).length};}).filter(t=>t.n).sort((a,b)=>(a.i===6)-(b.i===6)||b.n-a.n);
 const words={en:sum(1),fr:sum(2),es:sum(3),media:Number(d.mediaWords)||0};
 return {total:d.n,full,notEnglish,noLanguage:d.n-full.language,publisherTitles,byLanguage,years:[...years].map(([y,v])=>({y,v})).sort((a,b)=>(a.y||9999)-(b.y||9999)),before1975:r.y.filter(y=>y&&y<1975).length,
  kinds,studies,themes,periods,pairs:[...pairs].map(([k,n])=>[Math.floor(k/100),k%100,n]).sort((a,b)=>b[2]-a[2]),countries:Object.entries(countries).sort((a,b)=>b[1]-a[1]),types,words,
  noSource:r.s.filter(s=>s<0).length,tagTotal:d.tagTotal,media:mediaBreakdown(d)};
}

export function mediaBreakdown(d,f={}){
 const e=d.episodes,o={n:0,hours:[0,0],episodes:[0,0],timed:0,channel:tally(d.channels.length),topic:d.mediaTopics.map(()=>[0,0,0]),language:tally(d.mediaLanguages.length),year:new Map(),translated:0,playable:0,shows:[0,0],named:d.mediaPeople};
 const topic=f.topic?d.mediaTopics.indexOf(f.topic):-1,language=f.language?d.mediaLanguages.indexOf(f.language):-1,channel=f.channel?d.channels.findIndex(c=>c[0]===f.channel):-1,v=f.kind==='video'?1:f.kind==='audio'?0:-1;
 const seen=[new Set(),new Set()];
 for(let i=0;i<e.c.length;i++){
  if(v>=0&&e.v[i]!==v||topic>=0&&!e.p[i].includes(topic)||language>=0&&e.l[i]!==language||channel>=0&&e.c[i]!==channel)continue;
  const h=Math.max(0,e.d[i])/3600;o.n++;o.hours[e.v[i]]+=h;o.episodes[e.v[i]]++;if(e.d[i]>=0)o.timed++;
  o.channel[e.c[i]]++;seen[e.v[i]].add(e.c[i]);if(e.l[i]>=0)o.language[e.l[i]]++;
  for(const t of e.p[i]){o.topic[t][e.v[i]]+=h;o.topic[t][2]++;}
  if(!o.year.has(e.y[i]))o.year.set(e.y[i],[0,0]);o.year.get(e.y[i])[e.v[i]]++;
  if(e.f[i]&1)o.translated++;if(e.f[i]&4)o.playable++;
 }
 o.shows=seen.map(s=>s.size);return o;
}
export const translatedTotal=(o)=>o.full.enTitle-o.publisherTitles+o.full.frTitle+o.full.esTitle+o.full.frSummary+o.full.esSummary+o.media.translated;
