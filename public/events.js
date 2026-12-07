// Events calendar (/events): upcoming and past events with filters, an "add to calendar"
// file per event and a "submit an event" route. Data comes from /api/explore/calendar
// (public.explore_events_calendar). Until that function exists the page falls back to
// /api/explore/events, which has upcoming events without the newer fields.
import {countryFlagEmoji} from './initial-profile.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const EMAIL='hello@thinkingaboutpolicing.org';
const regionNames=(()=>{try{return new Intl.DisplayNames(['en-GB'],{type:'region'});}catch{return null;}})();
const countryName=code=>{const c=String(code||'').toUpperCase();try{return (/^[A-Z]{2}$/.test(c)&&regionNames?.of(c))||c;}catch{return c;}};
const flag=code=>code?`<span class="country-flag" aria-hidden="true">${countryFlagEmoji(code)}</span>`:'';
const day=d=>String(d||'').slice(0,10);
const fmtDate=(d,opts={day:'numeric',month:'short',year:'numeric'})=>{if(!d)return '';const t=new Date(day(d)+'T12:00:00Z');return Number.isNaN(t.getTime())?'':t.toLocaleDateString('en-GB',{timeZone:'UTC',...opts});};
const safe=u=>{try{const x=new URL(u);return ['http:','https:'].includes(x.protocol)?x.href:'';}catch{return '';}};

// UN geoscheme regions, with the Americas split as most readers expect.
const REGION_CODES={
 'africa':'AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TD TG TN TZ UG YT ZA ZM ZW',
 'asia':'AE AF AM AZ BD BH BN BT CN CY GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE',
 'europe':'AD AL AT AX BA BE BG BY CH CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK',
 'latin-america':'AG AI AR AW BB BL BO BQ BR BS BZ CL CO CR CU CW DM DO EC FK GD GF GP GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PR PY SR SV SX TC TT UY VC VE VG VI',
 'north-america':'BM CA GL PM US',
 'oceania':'AS AU CK FJ FM GU KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV VU WF WS'
};
export const EVENT_REGIONS={'africa':'Africa','asia':'Asia','europe':'Europe','latin-america':'Latin America and the Caribbean','north-america':'North America','oceania':'Oceania','online':'Online only'};
export const EVENT_FORMATS={'in person':'In person','online':'Online','hybrid':'Hybrid'};
export const EVENT_TYPES={'conference':'Conferences','symposium':'Symposia','seminar':'Seminars','webinar':'Webinars','workshop':'Workshops and summer schools','cfp':'Open calls for papers','other':'Other'};
const KIND_LABEL={'conference':'Conference','symposium':'Symposium','seminar':'Seminar','webinar':'Webinar','workshop':'Workshop or summer school','other':'Event'};
const LANGUAGES=(()=>{try{return new Intl.DisplayNames(['en-GB'],{type:'language'});}catch{return null;}})();

export const eventRegion=e=>{const c=String(e.country||'').toUpperCase();if(!c)return e.format==='online'||e.online?'online':'';return Object.keys(REGION_CODES).find(r=>REGION_CODES[r].split(' ').includes(c))||'';};
export const eventFormat=e=>Object.hasOwn(EVENT_FORMATS,String(e.format))?e.format:(e.online&&!e.city?'online':e.online?'hybrid':'in person');
export const cfpOpen=(e,today)=>Boolean(e.cfpDeadline)&&day(e.cfpDeadline)>=day(today);

export function eventFilters(params){
 const get=k=>params.get(k)||'';
 return {
  when:get('when')==='past'?'past':'upcoming',
  month:/^\d{4}-(0[1-9]|1[0-2])$/.test(get('month'))?get('month'):'',
  region:Object.hasOwn(EVENT_REGIONS,get('region'))?get('region'):'',
  country:/^[A-Za-z]{2}$/.test(get('country'))?get('country').toUpperCase():'',
  format:Object.hasOwn(EVENT_FORMATS,get('format'))?get('format'):'',
  type:Object.hasOwn(EVENT_TYPES,get('type'))?get('type'):''
 };
}
export const eventsUrl=(f,change={})=>{const next={...f,...change};const q=new URLSearchParams();for(const k of ['when','month','region','country','format','type']){const v=next[k];if(v&&!(k==='when'&&v==='upcoming'))q.set(k,k==='country'?v.toLowerCase():v);}const s=q.toString();return '/events'+(s?'?'+s:'');};

// A month filter matches any event that runs during that month.
export function filterEvents(items,f,today=new Date().toISOString().slice(0,10)){
 return items.filter(e=>{
  if(f.month&&!(day(e.startsOn).slice(0,7)<=f.month&&day(e.endsOn||e.startsOn).slice(0,7)>=f.month))return false;
  if(f.region&&eventRegion(e)!==f.region)return false;
  if(f.country&&String(e.country||'').toUpperCase()!==f.country)return false;
  if(f.format&&eventFormat(e)!==f.format)return false;
  if(f.type==='cfp')return cfpOpen(e,today);
  if(f.type&&e.kind!==f.type)return false;
  return true;
 });
}

const submitHref=`mailto:${EMAIL}?subject=${encodeURIComponent('ID-EBP events: event to list')}&body=${encodeURIComponent('Event name:\nOrganiser:\nDates:\nCity and country (or online):\nIn person, online or hybrid:\nCost (if any):\nCall for papers closing date (if any):\nLink to the organiser\'s own page:\n\nYour name and role (not published):')}`;

export function eventsPage(section,params){
 const f=eventFilters(params);
 const tabs=`<nav class="explore-chips events-tabs" aria-label="Upcoming or past"><a href="${esc(eventsUrl(f,{when:'upcoming',month:''}))}" ${f.when==='upcoming'?'aria-current="true"':''}>Upcoming</a><a href="${esc(eventsUrl(f,{when:'past',month:'',type:f.type==='cfp'?'':f.type}))}" ${f.when==='past'?'aria-current="true"':''}>Past events</a></nav>`;
 return `<section class="container page-head explore-head"><a class="breadcrumb" href="/explore">Explore</a><p class="eyebrow">${esc(section.eyebrow)}</p><h1>${esc(section.title)}</h1><p>${esc(section.intro)}</p>${tabs}<div class="events-filters" data-events-filters></div></section>
 <section class="container explore-body"><div class="explore-main"><div class="explore-slot" data-explore="events" aria-live="polite" aria-busy="true"><p class="explore-loading">Loading…</p></div></div>
 <aside class="explore-side"><h2>About this calendar</h2><p class="small muted">Conferences, seminars, webinars, workshops and calls for papers on evidence-based policing and police research, worldwide. Each entry is checked against the organiser's own page. ID-EBP signposts events and does not endorse them: always check dates, costs and eligibility with the organiser.</p><p class="small muted">Past events stay on the “Past events” tab for two years.</p>
 <div class="explore-tell"><h2>Submit an event</h2><p>Organising or attending an event we should list? Email <a href="mailto:${EMAIL}">${EMAIL}</a> with a link to the organiser's page. Listing is free.</p><p class="events-submit"><a class="button button-small" href="${esc(submitHref)}">Submit an event</a></p></div></aside></section>`;
}

const select=(name,label,all,entries,current)=>`<label class="events-filter"><span>${esc(label)}</span><select data-events-filter="${name}"><option value="">${esc(all)}</option>${entries.map(([v,l])=>`<option value="${esc(v)}" ${v===current?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`;

export function eventsFilterBar(items,f){
 const months=[...new Set(items.flatMap(e=>{const out=[];let m=day(e.startsOn).slice(0,7);const end=day(e.endsOn||e.startsOn).slice(0,7);for(let i=0;i<24&&m&&m<=end;i++){out.push(m);const [y,mm]=m.split('-').map(Number);m=mm===12?`${y+1}-01`:`${y}-${String(mm+1).padStart(2,'0')}`;}return out;}))].sort();
 if(f.when==='past')months.reverse();
 if(f.month&&!months.includes(f.month))months.unshift(f.month);
 const inRegion=filterEvents(items,{...f,country:'',month:'',format:'',type:''});
 const countries=[...new Set(inRegion.map(e=>String(e.country||'').toUpperCase()).filter(Boolean))].sort((a,b)=>countryName(a).localeCompare(countryName(b)));
 if(f.country&&!countries.includes(f.country))countries.unshift(f.country);
 const types=Object.entries(EVENT_TYPES).filter(([k])=>!(f.when==='past'&&k==='cfp'));
 const active=Boolean(f.month||f.region||f.country||f.format||f.type);
 return `<form class="events-filter-form" data-events-form role="search" aria-label="Filter events">${select('month','Month','Any month',months.map(m=>[m,fmtDate(m+'-01',{month:'long',year:'numeric'})]),f.month)}${select('region','Region','All regions',Object.entries(EVENT_REGIONS),f.region)}${select('country','Country','All countries',countries.map(c=>[c.toLowerCase(),countryName(c)]),f.country.toLowerCase())}${select('format','Format','Any format',Object.entries(EVENT_FORMATS),f.format)}${select('type','Type','All types',types,f.type)}<button class="button button-small events-apply" type="submit">Apply filters</button>${active?`<a class="text-link events-clear" href="${esc(eventsUrl({when:f.when}))}">Clear filters</a>`:''}</form>`;
}

const dateRange=e=>{const s=day(e.startsOn),t=day(e.endsOn||e.startsOn);if(s===t)return fmtDate(s,{weekday:'short',day:'numeric',month:'long',year:'numeric'});if(s.slice(0,7)===t.slice(0,7))return `${fmtDate(s,{day:'numeric'})}–${fmtDate(t,{day:'numeric',month:'long',year:'numeric'})}`;return `${fmtDate(s,{day:'numeric',month:'short'})} – ${fmtDate(t,{day:'numeric',month:'short',year:'numeric'})}`;};

export function eventCard(e,today,past=false){
 const fmt=eventFormat(e);
 const place=fmt==='online'?'Online':`${flag(e.country)} ${[e.city,e.country&&countryName(e.country)].filter(Boolean).map(esc).join(', ')}${fmt==='hybrid'?' and online':''}`;
 const url=safe(e.url);
 const lang=e.language&&e.language!=='en'?(LANGUAGES?.of(e.language)||e.language.toUpperCase()):'';
 const pills=[`<span class="status-pill">${esc(KIND_LABEL[e.kind]||'Event')}</span>`,`<span class="event-format event-format-${fmt.replace(' ','-')}">${esc(EVENT_FORMATS[fmt])}</span>`,lang?`<span class="event-lang">In ${esc(lang)}</span>`:'',cfpOpen(e,today)&&!past?`<span class="event-cfp">Call for papers closes ${esc(fmtDate(e.cfpDeadline))}</span>`:''].filter(Boolean).join(' ');
 const actions=[url?`<a class="text-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Organiser's page<span class="sr-only"> for ${esc(e.name)} (opens in a new tab)</span></a>`:'',e.id&&!past?`<a class="text-link" href="/api/explore/event.ics?id=${encodeURIComponent(e.id)}" download>Add to calendar<span class="sr-only"> (${esc(e.name)}, .ics file)</span></a>`:'',e.sourceSlug?`<a class="text-link" href="/source/${esc(e.sourceSlug)}">Directory listing</a>`:''].filter(Boolean).join('<span aria-hidden="true"> · </span>');
 return `<article class="explore-row event-row${past?' is-past':''}"><div class="event-date" aria-hidden="true"><strong>${fmtDate(e.startsOn,{day:'numeric'})}${day(e.endsOn)!==day(e.startsOn)&&day(e.endsOn).slice(0,7)===day(e.startsOn).slice(0,7)?'–'+fmtDate(e.endsOn,{day:'numeric'}):''}</strong><span>${fmtDate(e.startsOn,{month:'short'})}</span></div><div>
 <p class="event-pills">${pills}</p><h3 ${lang?`lang="${esc(e.language)}"`:''}>${url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(e.name)}<span class="sr-only"> (opens in a new tab)</span></a>`:esc(e.name)}</h3>
 <p class="small"><span class="sr-only">Dates: </span>${esc(dateRange(e))} · ${place}</p><p class="small muted">${esc(e.organiser)}${e.cost?` · ${esc(e.cost)}`:''}</p>${e.description?`<p class="event-description">${esc(e.description)}</p>`:''}<p class="small event-actions">${actions}</p></div></article>`;
}

export function eventsList(data,params,today=data?.today||new Date().toISOString().slice(0,10)){
 const f=eventFilters(params);
 const all=data.items||[];
 const items=filterEvents(all,f,day(today));
 const past=f.when==='past';
 if(!items.length){
  const filtered=Boolean(f.month||f.region||f.country||f.format||f.type);
  return `<div class="empty-state"><h2>${filtered?'No events match these filters':past?'No past events listed':'No upcoming events listed'}</h2><p>${filtered?'Try a wider month or region, or clear the filters.':'New events are added as they are found and checked, and you can send one in.'}</p>${filtered?`<a class="button button-outline" href="${esc(eventsUrl({when:f.when}))}">Show all ${past?'past':'upcoming'} events</a>`:''}</div>`;
 }
 const months=new Map();for(const e of items){const m=fmtDate(e.startsOn,{month:'long',year:'numeric'});if(!months.has(m))months.set(m,[]);months.get(m).push(e);}
 const count=`<p class="explore-count">${items.length} ${past?'past ':'upcoming '}${items.length===1?'event':'events'}${items.length!==all.length?` of ${all.length}`:''}</p>`;
 return count+[...months].map(([m,list])=>`<section class="news-week"><h2>${esc(m)}</h2>${list.map(e=>eventCard(e,day(today),past)).join('')}</section>`).join('');
}

async function loadJson(endpoint){
 const reply=await fetch('/api/explore/'+endpoint,{headers:{Accept:'application/json'}});
 if(!reply.ok)throw Error('unavailable');
 return reply.json();
}
// Older function: upcoming only, no ids or newer fields.
async function loadCalendar(when){
 try{return await loadJson('calendar?scope='+(when==='past'?'past':'upcoming'));}
 catch{if(when==='past')throw Error('unavailable');const data=await loadJson('events');return {items:(data.items||[]).map(e=>({...e,id:null})),today:new Date().toISOString().slice(0,10)};}
}

// Read the chosen values; a new region clears a country that is not in it.
export function filtersFromForm(form,f){
 const change={};
 for(const el of form.querySelectorAll('[data-events-filter]'))change[el.dataset.eventsFilter]=el.value;
 const next=eventFilters(new URLSearchParams(Object.entries({...f,...change}).filter(([,v])=>v)));
 if(next.region&&next.country&&eventRegion({country:next.country})!==next.region)next.country='';
 return next;
}

export function bindEvents(params){
 const slot=document.querySelector('[data-explore="events"]');if(!slot)return;
 const bar=document.querySelector('[data-events-filters]');
 const f=eventFilters(params);
 loadCalendar(f.when).then(data=>{
  if(!slot.isConnected)return;
  slot.innerHTML=eventsList(data,params);
  if(bar){bar.innerHTML=eventsFilterBar(data.items||[],f);
   // Nothing changes until "Apply filters" is pressed (WCAG 3.2.2). The site's security
   // policy blocks native form submission, so the form navigates here instead.
   const form=bar.querySelector('form');
   form?.addEventListener('submit',ev=>{ev.preventDefault();location.href=eventsUrl(f,filtersFromForm(form,f));});}
 }).catch(()=>{if(slot.isConnected)slot.innerHTML='<div class="notice"><p>This list could not be loaded just now. Please try again shortly.</p></div>';})
 .finally(()=>slot.removeAttribute('aria-busy'));
}
