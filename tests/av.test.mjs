import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.mjs';
import {avRoute,avFilters,filterLink,card,watchView,browseView,mixed,upNext,totals,isShort} from '../public/av.js';
import {playerFor} from '../public/media.js';
import {avDocument} from '../backend/av.mjs';

const channel={slug:'a-show',name:'A Show',platform:'podcast',owner:'Org'};
const ep=(o={})=>({id:7,kind:'video',title:'A talk',url:'https://www.youtube.com/watch?v=abcdefghijk',player:'youtube',playerId:'abcdefghijk',language:'en',topics:[],people:[],related:[],channel,...o});
const from=(id,slug,o={})=>ep({id,channel:{...channel,slug},...o});
const template='<title>x</title><meta name="robots" content="index,follow"><meta name="description" content=""></head><!--view-->';

test('addresses are recognised and nothing else is',()=>{
 assert.deepEqual(avRoute('/av/watch/7'),{view:'watch',id:'7'});
 assert.deepEqual(avRoute('/av/channel/a-show'),{view:'channel',slug:'a-show'});
 assert.equal(avRoute('/av').view,'home');
 assert.equal(avRoute('/av',new URLSearchParams('kind=video')).view,'browse');
 for(const bad of ['/av/watch/0','/av/watch/x','/av/channel/a--b','/av/channel/<b>','/av/x','/avx'])assert.equal(avRoute(bad),null,bad);
});
test('filters are checked and links keep the other filters',()=>{
 const f=avFilters(new URLSearchParams('q= dogs &kind=film&language=EN!&topic=Fraud'));
 assert.deepEqual(f,{q:'dogs',kind:'',topic:'Fraud',language:''});
 assert.equal(filterLink('/av',f,{kind:'audio'}),'/av?q=dogs&kind=audio&topic=Fraud');
});
test('nothing from an owner’s host is in the page before play, and text is escaped',()=>{
 for(const html of [card(ep()),watchView(ep()),watchView(ep({player:'audio',kind:'audio',audioUrl:'https://cdn.example/a.mp3'}))])assert.doesNotMatch(html,/<iframe|<audio|ytimg|cdn\.example/);
 assert.match(watchView(ep()),/data-start="7"/);
 assert.match(watchView(ep({player:'none',playerId:null})),/Watch on the owner’s site/);
 const hostile=watchView(ep({title:'<img src=x>',url:'javascript:alert(1)',summary:'<b>',people:['"><i>'],related:[{title:'R',url:'javascript:1'}]}));
 assert.doesNotMatch(hostile,/<img src=x>|javascript:|<b>|"><i>/);
});
test('a translated title is shown in English, says so, and keeps the owner’s own title',()=>{
 const e=ep({title:'Ein Vortrag',titleEn:'A lecture',language:'de'});
 assert.match(card(e),/title="Ein Vortrag">A lecture<[\s\S]*<strong>Translated<\/strong> from German/);
 assert.match(watchView(e),/<h1><span[^>]*>A lecture<\/span><\/h1>[\s\S]*Translated[\s\S]*<span lang="de">Ein Vortrag<\/span>/);
 assert.doesNotMatch(card(ep()),/Translated/);
 assert.match(card(ep({title:'Ein Vortrag',language:'de'})),/<span lang="de">Ein Vortrag<\/span>[\s\S]*German/,'no translation: the original, unmarked');
});
test('every item credits its owner, and YouTube is never started for the visitor',()=>{
 assert.match(watchView(ep()),/Made by Org\. All credit, views and any income stay with the owner/);
 // YouTube Help: an embedded video that plays automatically adds no view for its owner.
 assert.doesNotMatch(playerFor(ep()).src,/autoplay/);
});
test('short videos are three minutes or less',()=>{
 assert.equal(isShort(ep({duration:180})),true);assert.equal(isShort(ep({duration:181})),false);assert.equal(isShort(ep()),false);assert.equal(isShort(ep({kind:'audio',duration:60})),false);
 assert.equal(avFilters(new URLSearchParams('kind=short')).kind,'short');
 assert.match(watchView(ep({duration:60})),/More short videos/);
});
test('rows do not fill up with one channel',()=>{
 assert.deepEqual(mixed([from(1,'aa'),from(2,'aa'),from(3,'aa'),from(4,'bb')],3).map(e=>e.id),[1,2,4]);
});
test('up next never repeats an item or offers the one being watched',()=>{
 const now=from(1,'aa'),ids=upNext(now,[now,from(2,'bb'),from(3,'aa')],[now,from(3,'aa'),from(4,'aa')]).map(e=>e.id);
 assert.deepEqual(ids,[2,3,4]);
});
test('totals count only channels with something to play',()=>{
 assert.deepEqual(totals([{episodes:2,country:'GB'},{episodes:1,country:'GB'},{episodes:0,country:'FR'}],{kinds:{video:2,audio:1},languages:{en:3}}),{items:3,channels:2,countries:1,languages:1});
});
test('Show more appears only while there is more',()=>{
 const data=(page,total)=>({items:[ep()],page,size:24,total,facets:{kinds:{video:total},topics:[],languages:{en:total}}}),f=avFilters(new URLSearchParams());
 assert.match(browseView(data(1,25),f),/data-more="2"/);assert.doesNotMatch(browseView(data(2,48),f),/data-more/);
 assert.match(browseView({...data(1,0),items:[]},f),/Nothing matches/);
});
test('each page has its own title, and an item points search engines to its /channels page',()=>{
 const page=avDocument(template,'/av/watch/7',new URLSearchParams(),{episode:ep({title:'Cost $& <more>',summary:'About costs.'})});
 assert.equal(page.status,200);assert.match(page.html,/<title>Cost \$&amp; &lt;more&gt; \| ID-EBP<\/title>/);
 assert.match(page.html,/rel="canonical" href="https:\/\/www\.id-ebp\.org\/channels\/a-show\/7"/);
 assert.equal(avDocument(template,'/av/watch/7',new URLSearchParams(),null).status,404);
 const down=avDocument(template,'/av/watch/7',new URLSearchParams(),undefined);assert.equal(down.status,200);assert.equal(down.indexable,false);
 assert.match(avDocument(template,'/av',new URLSearchParams('kind=video'),undefined).html,/noindex,follow/);
});
test('the Worker serves /av and sends /AV there',async()=>{
 const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path),{},{});
 const moved=await get('/AV?kind=video');assert.equal(moved.status,301);assert.equal(moved.headers.get('Location'),'https://www.id-ebp.org/av?kind=video');
 const home=await get('/av'),html=await home.text();
 assert.equal(home.status,200);assert.match(home.headers.get('X-Robots-Tag'),/^index/);assert.match(html,/id="stage"/);assert.doesNotMatch(html,/<!--view-->|\sstyle=/);
 assert.equal((await get('/av/nope')).status,404);
 for(const file of ['/av.js','/av.css'])assert.equal((await get(file)).status,200);
});
