import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {eventFilters,eventsUrl,filterEvents,eventRegion,eventFormat,eventsList,eventsFilterBar,eventsPage,cfpOpen,filtersFromForm} from '../public/events.js';
import {explorePage} from '../public/explore.js';
import {eventIcs,handleExplore} from '../backend/research.mjs';

const today='2026-12-07';
const items=[
 {id:1,name:'Webinar <b>A</b>',organiser:'CEPOL',startsOn:'2026-12-09',endsOn:'2026-12-09',city:null,country:null,online:true,kind:'webinar',url:'https://a.example',format:'online',description:'An online session.'},
 {id:2,name:'Kyiv conference',organiser:'NAVS',startsOn:'2026-12-10',endsOn:'2026-12-11',city:'Kyiv',country:'UA',online:true,kind:'conference',url:'https://b.example',format:'hybrid',language:'uk'},
 {id:3,name:'Nordic seminar',organiser:'NSfK',startsOn:'2027-05-12',endsOn:'2027-05-14',city:'Selfoss',country:'IS',online:false,kind:'seminar',url:'https://c.example',format:'in person',cfpDeadline:'2027-01-18'},
 {id:4,name:'Long event',organiser:'X',startsOn:'2027-01-30',endsOn:'2027-02-02',city:'Orlando',country:'US',online:false,kind:'conference',url:'javascript:alert(1)'},
 {id:5,name:'Closed call',organiser:'Y',startsOn:'2027-03-01',endsOn:'2027-03-01',city:'Canberra',country:'AU',online:false,kind:'conference',url:'https://d.example',cfpDeadline:'2026-11-01'}
];

test('filters read from the URL are validated',()=>{
 const f=eventFilters(new URLSearchParams('when=past&month=2027-13&region=mars&country=gb&format=online&type=cfp'));
 assert.deepEqual(f,{when:'past',month:'',region:'',country:'GB',format:'online',type:'cfp'});
 assert.equal(eventsUrl({when:'upcoming',month:'',region:'europe',country:'',format:'',type:''}),'/events?region=europe');
 assert.equal(eventsUrl(f,{country:''}),'/events?when=past&format=online&type=cfp');
});

test('region, format and type filters',()=>{
 assert.equal(eventRegion(items[1]),'europe');assert.equal(eventRegion(items[0]),'online');assert.equal(eventRegion(items[4]),'oceania');
 assert.equal(eventFormat({online:true,city:'Leeds'}),'hybrid');assert.equal(eventFormat({online:false}),'in person');
 const run=q=>filterEvents(items,eventFilters(new URLSearchParams(q)),today).map(e=>e.id);
 assert.deepEqual(run('region=europe'),[2,3]);
 assert.deepEqual(run('format=hybrid'),[2]);
 assert.deepEqual(run('type=cfp'),[3],'only calls that are still open');
 assert.deepEqual(run('type=webinar'),[1]);
 assert.deepEqual(run('month=2027-02'),[4],'a month matches events that run into it');
 assert.deepEqual(run('country=ua'),[2]);
 assert.ok(cfpOpen(items[2],today));assert.ok(!cfpOpen(items[4],today));
});

test('the list escapes text, drops unsafe links and offers calendar files',()=>{
 const html=eventsList({items,today},new URLSearchParams());
 assert.doesNotMatch(html,/<b>A<\/b>/);assert.match(html,/Webinar &lt;b&gt;A&lt;\/b&gt;/);
 assert.doesNotMatch(html,/javascript:/);
 assert.match(html,/\/api\/explore\/event\.ics\?id=3/);
 assert.match(html,/Call for papers closes 18 Jan 2027/);
 assert.match(html,/lang="uk"/);
 assert.match(html,/5 upcoming events/);
 const past=eventsList({items:[items[4]],today},new URLSearchParams('when=past'));
 assert.doesNotMatch(past,/event\.ics/,'no calendar file for past events');
 const none=eventsList({items,today},new URLSearchParams('region=africa'));
 assert.match(none,/No events match these filters/);
});

test('the page has tabs, filters and a submit route, and keeps hostile params out',()=>{
 const html=explorePage('/events',new URLSearchParams('when=past&region="><script>'),{});
 assert.match(html,/Past events/);assert.match(html,/mailto:hello@thinkingaboutpolicing\.org\?subject=/);
 assert.doesNotMatch(html,/<script>/);
 const bar=eventsFilterBar(items,eventFilters(new URLSearchParams('region=europe')));
 assert.match(bar,/<option value="ua"[^>]*>Ukraine/);assert.doesNotMatch(bar,/<option value="us"/,'countries follow the chosen region');
 assert.match(bar,/Clear filters/);
 assert.match(eventsPage({eyebrow:'Calendar',title:'Events',intro:'x'},new URLSearchParams()),/aria-current="true">Upcoming/);
});

test('.ics files are valid all-day entries with escaped text',()=>{
 const ics=eventIcs({id:7,name:'A; B, C',organiser:'Org',startsOn:'2027-06-14',endsOn:'2027-06-16',city:'Stockholm',country:'SE',format:'in person',url:'https://e.example',description:'Line\nTwo'},new Date('2026-12-07T00:00:00Z'));
 assert.match(ics,/^BEGIN:VCALENDAR\r\n/);assert.match(ics,/DTSTART;VALUE=DATE:20270614\r\n/);assert.match(ics,/DTEND;VALUE=DATE:20270617\r\n/,'end date is exclusive');
 assert.match(ics,/SUMMARY:A\\; B\\, C\r\n/);assert.match(ics,/UID:event-7@id-ebp\.org/);
 for(const line of ics.split('\r\n'))assert.ok(new TextEncoder().encode(line).length<=75,line);
});

test('the .ics endpoint validates the id and returns a calendar file',async()=>{
 const realFetch=global.fetch;const calls=[];
 global.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return new Response(JSON.stringify({items:[{id:3,name:'Nordic seminar',organiser:'NSfK',startsOn:'2027-05-12',endsOn:'2027-05-14',city:'Selfoss',country:'IS',format:'in person',url:'https://c.example'}]}),{status:200});};
 try{
  const bad=await handleExplore(new Request('https://x.example/api/explore/event.ics?id=1;drop'));
  assert.equal(bad.status,404);assert.equal(calls.length,0);
  const ok=await handleExplore(new Request('https://x.example/api/explore/event.ics?id=3'));
  assert.equal(ok.status,200);assert.match(ok.headers.get('Content-Type'),/text\/calendar/);
  assert.match(await ok.text(),/SUMMARY:Nordic seminar/);
  assert.deepEqual(calls[0],{p_scope:'upcoming',p_id:3});
  await handleExplore(new Request('https://x.example/api/explore/calendar?scope=past'));
  assert.deepEqual(calls[1],{p_scope:'past'});
 }finally{global.fetch=realFetch;}
});

test('the seed only inserts, with original descriptions and no links in them',async()=>{
 const seed=await readFile(new URL('../supabase/migrations/20261207200100_events_seed_2027.sql',import.meta.url),'utf8');
 const code=seed.replace(/'(?:[^']|'')*'/g,"''");
 assert.doesNotMatch(code,/\b(update|delete|drop|alter|truncate)\b/i);
 assert.match(code,/on conflict \(name, starts_on\) do nothing/);
 assert.equal((seed.match(/,'editor',/g)||[]).length,40);
 assert.doesNotMatch(seed,/x\.com\//,'evidence comes from organiser pages, not social posts');
});

test('inherited object keys are not accepted as filters',()=>{
 const f=eventFilters(new URLSearchParams('region=constructor&format=toString&type=__proto__'));
 assert.deepEqual([f.region,f.format,f.type],['','','']);
 assert.equal(eventFormat({format:'hasOwnProperty',online:false}),'in person');
});

test('filters wait for the Apply button, and a new region drops a country outside it',()=>{
 const bar=eventsFilterBar(items,eventFilters(new URLSearchParams()));
 assert.match(bar,/<button class="button button-small events-apply" type="submit">Apply filters<\/button>/);
 assert.doesNotMatch(eventsPage({eyebrow:'Calendar',title:'Events',intro:'x'},new URLSearchParams()),/data-events-filters aria-live/);
 const form={querySelectorAll:()=>[{dataset:{eventsFilter:'region'},value:'asia'},{dataset:{eventsFilter:'country'},value:'ua'},{dataset:{eventsFilter:'month'},value:''}]};
 const next=filtersFromForm(form,eventFilters(new URLSearchParams('country=ua')));
 assert.equal(next.region,'asia');assert.equal(next.country,'');
 assert.equal(eventsUrl(next),'/events?region=asia');
});

test('.ics folding never splits an emoji or a multi-byte character',()=>{
 const ics=eventIcs({id:9,name:'😀'.repeat(30)+' Київ',organiser:'O',startsOn:'2027-01-01',endsOn:'2027-01-01',url:'https://a.example',format:'online'});
 for(const line of ics.split('\r\n')){
  assert.ok(new TextEncoder().encode(line).length<=75,line);
  assert.doesNotMatch(line,/[\uD800-\uDBFF]$|^ ?[\uDC00-\uDFFF]/,'surrogate pair split');
  assert.doesNotMatch(line,/\uFFFD/);
 }
 const summary=ics.split('\r\n').filter((l,i,a)=>l.startsWith('SUMMARY:')||(l.startsWith(' ')&&a.slice(0,i).some(x=>x.startsWith('SUMMARY:'))&&!a.slice(0,i).some(x=>x.startsWith('LOCATION:')))).map((l,i)=>i?l.slice(1):l.slice(8)).join('');
 assert.equal(summary,'😀'.repeat(30)+' Київ');
});
