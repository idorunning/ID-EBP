import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import worker from '../dist/worker.mjs';
import {mediaRoute,playerFor,episodeCard,mediaPage,mediaList,mediaFilters,channelList,searchMediaSection,durationText} from '../public/media.js';
import {SECTIONS,isExplorePath} from '../public/explore.js';

const channel={slug:'a-show',name:'A Show',platform:'podcast',owner:'Org'};
const ep=(o={})=>({id:7,kind:'video',title:'A talk',url:'https://www.youtube.com/watch?v=abcdefghijk',player:'youtube',playerId:'abcdefghijk',language:'en',topics:[],people:[],related:[],channel,...o});

test('channel and episode addresses are recognised and nothing else is',()=>{
 assert.deepEqual(mediaRoute('/channels/a-show/7'),{view:'episode',slug:'a-show',id:'7'});
 for(const bad of ['/channels/','/channels/A','/channels/a-show/x','/channels/a--b','/channels/<b>'])assert.equal(mediaRoute(bad),null,bad);
 assert.ok(isExplorePath('/channels/a-show')&&SECTIONS.some(s=>s.path==='/channels'));
});
test('players are built only from valid ids, and the page loads none before play',()=>{
 assert.match(playerFor(ep()).src,/^https:\/\/www\.youtube-nocookie\.com\/embed\/abcdefghijk\?/);
 assert.equal(playerFor(ep({playerId:'"><script>'})),null);
 assert.equal(playerFor(ep({player:'audio',audioUrl:'http://plain.example/a.mp3'})),null);
 assert.equal(playerFor(ep({player:'audio',audioUrl:'https://cdn.example/a.mp3'})).type,'audio');
 assert.equal(playerFor(ep({player:'apple',playerId:'gb/id12345?i=67890'})).src,'https://embed.podcasts.apple.com/gb/podcast/id12345?i=67890');
 const html=episodeCard(ep());
 assert.doesNotMatch(html,/<iframe|<audio|ytimg/);assert.match(html,/<button type="button" class="media-poster" data-media-play>/);
 assert.match(episodeCard(ep({player:'none',playerId:null})),/Watch on the owner’s site/);
});
test('text is escaped, other languages are marked and durations read plainly',()=>{
 const html=episodeCard(ep({title:'<img src=x>',language:'uk',titleEn:'English title',url:'javascript:alert(1)',summary:'<b>x</b>'}));
 assert.doesNotMatch(html,/<img src=x>|javascript:|<b>/);assert.match(html,/lang="uk"/);assert.match(html,/English title/);
 assert.equal(durationText(4500),'1 hr 15 min');assert.equal(durationText(0),'');
});
test('lists, filters and the search section',()=>{
 const data={total:30,page:1,size:24,items:[ep()],facets:{}};
 assert.match(mediaList(data,mediaFilters(new URLSearchParams('topic=Fraud'))),/topic=Fraud&amp;page=2/);
 assert.match(mediaList({total:0,items:[]},mediaFilters(new URLSearchParams())),/being checked/);
 assert.equal(searchMediaSection({total:0,items:[]},'x'),'');
 assert.match(searchMediaSection(data,'hot spots'),/href="\/channels\?q=hot\+spots">View all 30/);
 assert.match(channelList({items:[{...channel,url:'https://x.example',about:'About',languages:['en'],topics:[],episodes:1}]}),/1 episode listed/);
 assert.match(mediaPage(SECTIONS.find(s=>s.path==='/channels'),'/channels',new URLSearchParams('q="><script>')),/value="&quot;&gt;&lt;script&gt;"/);
});
test('Worker: planner topics, security policy, server-rendered pages and pictures',async t=>{
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  url=String(url);calls.push([url,init?.body&&JSON.parse(init.body)]);
  if(url.endsWith('/explore_media_channels'))return Response.json({items:JSON.parse(init.body).p_slug==='gone'?[]:[{...channel,url:'https://x.example',about:'About the show',topics:[],languages:['en']}]});
  if(url.endsWith('/explore_media_episode'))return Response.json(ep({summary:'A summary of the talk for readers.',publishedOn:'2026-12-01'}));
  if(url.endsWith('/explore_media'))return Response.json({total:0,items:[]});
  if(url.includes('/media_episodes?'))return Response.json(url.includes('abcdefghijk')?[{id:7}]:[]);
  if(url.startsWith('https://i.ytimg.com/'))return new Response('jpg',{headers:{'Content-Type':'image/jpeg'}});
  throw Error('unexpected '+url);
 });
 const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path));
 await get('/api/explore/media?q=DV&channel=BAD!');
 assert.ok(calls.at(-1)[1].p_topics.includes('Domestic abuse'));assert.equal(calls.at(-1)[1].p_channel,'');
 assert.equal((await get('/api/explore/channels?slug=BAD!')).status,404);
 const page=await get('/channels/a-show/7'),html=await page.text(),csp=page.headers.get('Content-Security-Policy');
 assert.equal(page.status,200);assert.match(html,/<title>A talk \| ID-EBP/);assert.match(html,/"@type":"VideoObject"/);
 assert.match(csp,/frame-src [^;]*youtube-nocookie\.com/);assert.match(csp,/media-src https:/);assert.match(csp,/img-src 'self' blob: data:;/,'pictures still come only from this site');
 assert.match(await (await get('/channels/a-show')).text(),/About the show/);
 assert.equal((await get('/channels/gone')).status,404);
 assert.equal((await get('/channels/other/7')).status,404,'an episode answers only under its own channel');
 assert.equal((await get('/media/video/abcdefghijk')).status,404,'image route needs .jpg');
 const image=await get('/media/video/abcdefghijk.jpg');assert.equal(image.headers.get('Content-Type'),'image/jpeg');
 assert.equal((await get('/media/video/zzzzzzzzzzz.jpg')).status,404,'only listed videos');
});
test('background refreshes never cut off something that is playing',async()=>{
 assert.match(await readFile(new URL('../public/app.js',import.meta.url),'utf8'),/!publicFormDirty&&!isMediaPlaying\(\)\)render\(\)/);
});
test('podcast feeds are read as plain, bounded data',async()=>{
 const code=stripTypeScriptTypes(await readFile(new URL('../supabase/functions/_shared/podcast-feed.ts',import.meta.url),'utf8'));
 const {parseFeed,seconds,publicHttps}=await import('data:text/javascript,'+encodeURIComponent(code));
 const item=(x,u='https://cdn.example/a.mp3?a=1&amp;b=2')=>`<item><title><![CDATA[Law & order]]></title>${x}<enclosure length="1" url="${u}" type="audio/mpeg"/></item>`;
 const [e]=parseFeed(item('<pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate><itunes:duration>1:02:03</itunes:duration><description>&lt;p&gt;Hello&lt;/p&gt; &amp;#x1F600; &#99999999;</description>'));
 assert.equal(e.title,'Law & order');assert.equal(e.audio_url,'https://cdn.example/a.mp3?a=1&b=2');assert.equal(e.published_on,'2026-12-01');assert.equal(e.duration_seconds,3723);assert.match(e.source_description,/^Hello/);
 assert.equal(parseFeed(item('','https://127.0.0.1/a.mp3')).length,0);assert.equal(seconds('soon'),null);assert.equal(publicHttps('https://localhost/x'),'');
});
test('YouTube answers are read as plain rows, and a fault never hides the whole list',async()=>{
 const code=stripTypeScriptTypes(await readFile(new URL('../supabase/functions/_shared/youtube.ts',import.meta.url),'utf8'));
 const {parseVideo,reviewListed,uploadsPlaylist,isoSeconds}=await import('data:text/javascript,'+encodeURIComponent(code));
 const video=(o={},status={})=>({id:'abcdefghijk',snippet:{title:' A  talk ',publishedAt:'2026-12-01T23:30:00Z',channelId:'UC1',description:'',...o},contentDetails:{duration:'PT1H2M3S'},status});
 const v=parseVideo(video());assert.deepEqual([v.title,v.published_on,v.duration_seconds,v.embeddable,v.ready,v.source_description],['A talk','2026-12-01',3723,true,true,null]);
 assert.equal(parseVideo(video({liveBroadcastContent:'upcoming'})).ready,false);assert.equal(parseVideo(video({},{privacyStatus:'private'})).ready,false);
 assert.equal(parseVideo({...video(),id:'"><script>'}),null);assert.equal(parseVideo(video({publishedAt:'soon'})),null);
 assert.equal(isoSeconds('P0D'),null);assert.equal(isoSeconds('PT45S'),45);
 assert.equal(uploadsPlaylist('UC0ehMQ_Nh7d8lHtRokDXI5w'),'UU0ehMQ_Nh7d8lHtRokDXI5w');assert.equal(uploadsPlaylist('x'),'');
 const listed=[1,2,3].map(id=>({id,player_id:'v'+id,player:'youtube'}));
 const found=new Map([['v1',{embeddable:true}],['v2',{embeddable:false}]]);
 assert.deepEqual(reviewListed(listed,found),{missing:1,hide:[3],linkOnly:[2]});
 assert.deepEqual(reviewListed(listed,new Map(),2),{missing:3,hide:[],linkOnly:[]});
});
test('only public web addresses are opened, and only a missing page or site counts against a link',async()=>{
 const code=stripTypeScriptTypes(await readFile(new URL('../supabase/functions/_shared/links.ts',import.meta.url),'utf8'));
 const {publicLink,linkStatus,failureStatus,bySite}=await import('data:text/javascript,'+encodeURIComponent(code));
 for(const bad of ['ftp://a.example/x','https://127.0.0.1/x','http://localhost/x','https://[::1]/x','https://host/x','https://u:p@a.example/','https://a.example:8443/','http://db.internal/'])assert.equal(publicLink(bad),'',bad);
 assert.equal(publicLink('http://a.example/x'),'http://a.example/x');
 assert.deepEqual([200,301,404,410,403,429,500].map(linkStatus),[200,301,404,410,0,0,0]);
 assert.equal(failureStatus(new TypeError('error sending request: dns error: failed to lookup address')),-1);assert.equal(failureStatus(new Error('timed out')),0);
 assert.deepEqual(bySite(['https://a.example/1','https://b.example/1','https://a.example/2']),[['https://a.example/1','https://a.example/2'],['https://b.example/1']]);
});
