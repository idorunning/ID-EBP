(async()=>{
// Live counts (records excluded by enrichment as not research are already left out).
const LIVE=await Promise.race([fetch('/api/research/stats',{cache:'no-store',headers:{Accept:'application/json'}}).then(r=>r.ok?r.json():null),new Promise(r=>setTimeout(r,2500,null))]).catch(()=>null);
const LIVE_N=LIVE&&LIVE.bySource&&typeof LIVE.bySource==='object'?LIVE.bySource:null;
const CN=window.CN,SITE='',BUR='#8C293E',BLUE='#254AA5';
const S=window.RAW.split('\n').map(l=>{const[slug,name,city,la,lo,cc,n]=l.split('|');const live=LIVE_N?Number(LIVE_N[slug]||0):+n;return{slug,name,city,lat:+la,lon:+lo,cc,n:Number.isSafeInteger(live)&&live>=0?live:+n}});
const byC={};for(const s of S){(byC[s.cc]??={cc:s.cc,name:CN[s.cc][0],id:String(CN[s.cc][1]).padStart(3,'0'),src:[],n:0}).src.push(s);byC[s.cc].n+=s.n}
const C=Object.values(byC).sort((a,b)=>b.n-a.n||b.src.length-a.src.length);
for(const c of C)c.src.sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name));
const CI={};for(const c of C)CI[c.id]=c;
const fmt=d3.format(',');
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=id=>document.getElementById(id);
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
$('sSrc').textContent=S.length;$('sCty').textContent=C.length;$('sRec').textContent=fmt(Number.isSafeInteger(LIVE?.total)?LIVE.total:d3.sum(S,s=>s.n));
// Same live figure and refresh rate as the homepage counter, so the two always agree.
const refreshTotal=()=>{if(document.hidden)return;fetch('/api/research/stats',{cache:'no-store',headers:{Accept:'application/json'}}).then(r=>r.ok?r.json():null).then(d=>{if(Number.isSafeInteger(d?.total)&&d.total>=0)$('sRec').textContent=fmt(d.total)}).catch(()=>{})};
setInterval(refreshTotal,60000);

const shade=d3.scaleLinear().domain([0,0.6,1]).range(['#d5ddef',BLUE,'#263244']).interpolate(d3.interpolateLab);
const col=n=>shade(Math.min(1,Math.log10(n+1)/4));

/* ---------- tabs ---------- */
function showTab(t){
 for(const b of document.querySelectorAll('.tabs button'))b.setAttribute('aria-selected',b.dataset.tab===t);
 for(const a of document.querySelectorAll('.main-nav a[data-tab]'))a.toggleAttribute('aria-current',a.dataset.tab===t);
 for(const a of document.querySelectorAll('.main-nav a[data-tab]'))if(a.dataset.tab===t)a.setAttribute('aria-current','page');
 $('map').hidden=t!=='map';$('countries').hidden=t!=='countries';
 if(t==='map')requestAnimationFrame(()=>{if(fig.clientWidth!==W||fig.clientHeight!==H)layout()});
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(!b)return;e.preventDefault();showTab(b.dataset.tab);history.replaceState(null,'','#'+b.dataset.tab)});
addEventListener('hashchange',()=>showTab(location.hash==='#countries'?'countries':'map'));

/* ---------- map, drawn on one canvas so zooming stays smooth ---------- */
const fig=$('fig'),cv=$('cv'),ctx=cv.getContext('2d'),tip=$('tip'),hint=$('hint'),pop=$('pop');
const proj=d3.geoNaturalEarth1();
let W=0,H=0,DPR=1,T=d3.zoomIdentity,topos={},lvl=0,feats=[],shapes=[],inner=null,coast=null,raf=0,selCC=null,sel=null,hovC=null,hovS=null,cent={},pts=[],E=0,goal=0,last=0;
const zoom=d3.zoom().scaleExtent([1,120])
 .wheelDelta(e=>-e.deltaY*(e.deltaMode===1?0.05:e.deltaMode?1:0.0022)*(e.ctrlKey?6:1))
 .on('zoom',e=>{T=e.transform;wantLevel();if(T.k>2.1)goal=1;else if(T.k<1.8)goal=0;req();if(T.k>1.15)hint.style.opacity=0});
const sel$=d3.select(cv).call(zoom).on('dblclick.zoom',null);
const req=()=>{if(!raf)raf=requestAnimationFrame(frame)};

const phone=()=>W<520;
const clusterR=c=>(phone()?3.4:4.2)+Math.sqrt(c.src.length)*(phone()?1.3:1.8);
const ownR=(s,k)=>(3.4+Math.sqrt(s.n)*0.13)*Math.min(1.7,1+Math.log2(k)*0.16);

// country outlines at three levels of detail: coarse for the world view, finer as you zoom in
function useLevel(l){const t=topos[l];if(!t)return;lvl=l;
 // leave out Antarctica and any shape drawn inside-out (it would cover the whole map)
 if(!t._keep){const all=topojson.feature(t,t.objects.countries).features;
  t._keep=t.objects.countries.geometries.filter((g,i)=>g.id!=='010'&&d3.geoArea(all[i])<2*Math.PI);
  const col={type:'GeometryCollection',geometries:t._keep};
  t._feats=topojson.feature(t,col).features;
  t._inner=topojson.mesh(t,col,(a,b)=>a!==b);t._coast=topojson.mesh(t,col,(a,b)=>a===b)}
 feats=t._feats;
 if(W)buildShapes();req()}
function buildShapes(){const p=d3.geoPath(proj),t=topos[lvl];
 shapes=feats.map(f=>({f,c:CI[f.id]||null,p:new Path2D(p(f)||'')}));
 inner=new Path2D(p(t._inner)||'');coast=new Path2D(p(t._coast)||'')}
function wantLevel(){const want=T.k>6?10:50;
 if(want===lvl)return;
 if(want===50&&!topos[50])return;
 if(topos[want])return useLevel(want);
 if(loading[want])return;loading[want]=1;
 fetch(`/assets/geo/countries-${want}m.json`).then(r=>r.json()).then(t=>{topos[want]=t;wantLevel()}).catch(()=>{})}
const loading={};
function layout(){
 W=fig.clientWidth;H=fig.clientHeight;if(!W||!H)return;DPR=Math.min(devicePixelRatio||1,2);
 cv.width=Math.round(W*DPR);cv.height=Math.round(H*DPR);
 proj.fitExtent([[6,10],[W-6,H-8]],{type:'Sphere'});
 buildShapes();
 for(const c of C){const w=d3.sum(c.src,s=>s.n+1);cent[c.cc]=proj([d3.sum(c.src,s=>s.lon*(s.n+1))/w,d3.sum(c.src,s=>s.lat*(s.n+1))/w])}
 for(const s of S)s.xy=proj([s.lon,s.lat]);
 for(const g of d3.group(S,s=>s.cc+s.lat+','+s.lon).values()){g.sort((a,b)=>b.n-a.n);g.forEach((s,i)=>{const r=i?7+6*Math.sqrt(i):0,a=i*2.4;s.off=[r*Math.cos(a),r*Math.sin(a)]})}
 zoom.extent([[0,0],[W,H]]).translateExtent([[-W*.05,-H*.05],[W*1.05,H*1.05]]);
 req();
}

// E glides 0 → 1 once you zoom past a threshold: one circle per country → each source at its own city
const ease=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
function positions(){
 const k=T.k,e=ease(E);
 pts=S.map(s=>{const a=cent[s.cc],c=byC[s.cc],r0=clusterR(c),r1=ownR(s,k);
  const x=T.applyX(a[0]+(s.xy[0]-a[0])*e)+s.off[0]*e,y=T.applyY(a[1]+(s.xy[1]-a[1])*e)+s.off[1]*e;
  return{s,c,x,y,r:r0+(r1-r0)*e}});
}
function frame(now){
 raf=0;if(!W)return;
 const dt=last?Math.min(64,now-last):16;last=now;
 if(reduce)E=goal;else if(Math.abs(goal-E)>0.001){E+=(goal>E?1:-1)*Math.min(Math.abs(goal-E),dt/750);req()}else{E=goal;last=0}
 ctx.setTransform(DPR,0,0,DPR,0,0);ctx.clearRect(0,0,W,H);
 // countries
 ctx.setTransform(DPR*T.k,0,0,DPR*T.k,DPR*T.x,DPR*T.y);
 ctx.lineJoin='round';
 for(const sh of shapes){ctx.fillStyle=sh.c?(sh.c===hovC?'#b5536a':col(sh.c.n)):'#e4e8ef';ctx.fill(sh.p)}
 if(inner){ctx.strokeStyle='rgba(255,255,255,.9)';ctx.lineWidth=0.55/T.k;ctx.stroke(inner);
 ctx.strokeStyle='rgba(38,50,68,.35)';ctx.lineWidth=0.5/T.k;ctx.stroke(coast);}
 if(selCC){const sh=shapes.find(x=>x.c&&x.c.cc===selCC);if(sh){ctx.strokeStyle=BUR;ctx.lineWidth=(T.k>6?0.9:1.4)/T.k;ctx.stroke(sh.p)}}
 ctx.setTransform(DPR,0,0,DPR,0,0);
 // circles: biggest drawn first so small ones stay on top
 positions();
 // biggest first so small circles stay on top
 const order=[...pts].sort((a,b)=>b.r-a.r);
 ctx.lineWidth=1.3;ctx.strokeStyle='#fff';
 for(const p of order){
  if(E<0.001&&p.c.src[0]!==p.s)continue; // together, a country's circles sit exactly on top of each other: draw one
  ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);
  ctx.fillStyle=(sel&&p.s===sel)||p.s===hovS?BLUE:BUR;ctx.fill();ctx.stroke();
 }
 // pulsing ring on the chosen source
 if(sel&&E>0.4){const p=pts.find(q=>q.s===sel);const ph=reduce?0.4:((now||0)%1600)/1600;
  ctx.beginPath();ctx.arc(p.x,p.y,p.r+3+ph*16,0,Math.PI*2);ctx.strokeStyle=`rgba(37,74,165,${0.9*(1-ph)})`;ctx.lineWidth=2;ctx.stroke();
  if(!reduce)req();}
 placePop();
}

/* ---------- hit testing ---------- */
const hit=document.createElement('canvas').getContext('2d');
function find(x,y){
 if(E>0.35){let best=null,bd=1e9;for(const p of pts){const d=Math.hypot(p.x-x,p.y-y);if(d<Math.max(p.r+3,12)&&d<bd){bd=d;best=p}}if(best)return{s:best.s}}
 else for(const c of C){const r=clusterR(c);if(Math.hypot(T.applyX(cent[c.cc][0])-x,T.applyY(cent[c.cc][1])-y)<r+4)return{c}}
 const ix=T.invertX(x),iy=T.invertY(y);
 for(const sh of shapes)if(sh.c&&hit.isPointInPath(sh.p,ix,iy))return{c:sh.c};
 return null;
}
const xy=e=>{const r=cv.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]};
cv.addEventListener('pointermove',e=>{
 if(e.pointerType!=='mouse'||e.buttons)return;const[x,y]=xy(e),h=find(x,y);
 const nc=h&&h.c||null,ns=h&&h.s||null;if(nc!==hovC||ns!==hovS){hovC=nc;hovS=ns;req()}
 cv.classList.toggle('pt',!!h);
 if(!h||sel){tip.style.opacity=0;return}
 tip.innerHTML=h.s?`<b>${esc(h.s.name)}</b>${esc(h.s.city)} · ${fmt(h.s.n)} records`:`<b>${esc(h.c.name)}</b>${h.c.src.length} source${h.c.src.length>1?'s':''} · ${fmt(h.c.n)} records`;
 let tx=x+14,ty=y+14;if(tx>W-250)tx-=270;if(ty>H-70)ty-=60;tip.style.left=tx+'px';tip.style.top=ty+'px';tip.style.opacity=1;
});
cv.addEventListener('pointerleave',()=>{tip.style.opacity=0;if(hovC||hovS){hovC=hovS=null;req()}});
sel$.on('click',e=>{const[x,y]=xy(e),h=find(x,y);tip.style.opacity=0;
 if(h&&h.s)pickSource(h.s,false);else if(h&&h.c)pickCountry(h.c.cc,true);else if(sel)closePop()});

/* ---------- popup with links to the research and the profile ---------- */
function openPop(s){
 pop.innerHTML=`<button class="x" aria-label="Close">×</button><p class="where">${esc(s.city)} · ${esc(CN[s.cc][0])}</p><h3>${esc(s.name)}</h3>`+
  (s.n>0?`<p class="big"><b>${fmt(s.n)}</b>research record${s.n===1?'':'s'} in the directory</p><a class="button" href="${SITE}/research?source=${encodeURIComponent(s.slug)}">Browse its research →</a>`
        :`<p class="big">Listed as a source. Its research is still being catalogued.</p>`)+
  `<a class="button out" href="${SITE}/source/${encodeURIComponent(s.slug)}">View source profile</a>`;
 pop.querySelector('.x').onclick=closePop;pop.style.display='block';req();
}
function closePop(){sel=null;pop.style.display='none';req()}
function placePop(){
 if(!sel||pop.style.display!=='block')return;const p=pts.find(q=>q.s===sel);if(!p)return;
 const w=pop.offsetWidth,h=pop.offsetHeight,gap=14+p.r,below=p.y-h-gap<8;
 const x=Math.max(8,Math.min(W-w-8,p.x-w/2)),y=Math.max(8,Math.min(H-h-8,below?p.y+gap:p.y-h-gap));
 pop.classList.toggle('below',below);pop.style.left=x+'px';pop.style.top=y+'px';
 pop.style.setProperty('--ax',Math.max(14,Math.min(w-14,p.x-x))+'px');
 pop.style.visibility=(p.x<-20||p.x>W+20||p.y<-20||p.y>H+20||E<0.4)?'hidden':'visible';
}

/* ---------- moving the view ---------- */
function flyTo(lonlats,maxK=14){
 const xs=lonlats.map(p=>proj(p)),[x0,x1]=d3.extent(xs,p=>p[0]),[y0,y1]=d3.extent(xs,p=>p[1]);
 const k=Math.max(4.2,Math.min(maxK,0.8/Math.max((x1-x0+60)/W,(y1-y0+60)/H)));
 sel$.transition().duration(reduce?0:1400).ease(d3.easeCubicInOut).call(zoom.transform,d3.zoomIdentity.translate(W/2,H*0.58).scale(k).translate(-(x0+x1)/2,-(y0+y1)/2));
}
const list=$('list'),q=$('q');
function renderList(){
 const term=q.value.trim().toLowerCase();
 let rows=selCC?byC[selCC].src:[...S].sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name));
 if(term)rows=rows.filter(s=>(s.name+' '+s.city+' '+CN[s.cc][0]).toLowerCase().includes(term));
 list.innerHTML=rows.length?rows.map(s=>`<li><button data-slug="${esc(s.slug)}"><span class="n">${esc(s.name)}</span><span class="c">${esc(s.city)}${selCC?'':', '+esc(CN[s.cc][0])}</span><span class="k">${fmt(s.n)}</span></button></li>`).join(''):'<li class="none">No sources match that filter.</li>';
}
function setCountry(cc){
 selCC=cc;const c=byC[cc];$('pTitle').textContent=c.name;
 $('pSub').innerHTML=`${c.src.length} source${c.src.length>1?'s':''} · ${fmt(c.n)} research records<br><button class="back" id="all">← All countries</button>`;
 $('all').onclick=reset;renderList();req();
}
function pickCountry(cc,fly){
 if(sel)closePop();setCountry(cc);
 if(fly){const p=byC[cc].src.map(s=>[s.lon,s.lat]),[lo,la]=p[0];flyTo(p.concat([[lo-2.5,la-1.8],[lo+2.5,la+1.8]]))}
}
function pickSource(s,fly){
 if(selCC!==s.cc)setCountry(s.cc);sel=s;openPop(s);
 if(fly||T.k<4.2)flyTo([[s.lon-2,s.lat-1.5],[s.lon+2,s.lat+1.5]],Math.max(9,Math.min(T.k,20)));
}
function reset(){if(sel)closePop();selCC=null;q.value='';$('pTitle').textContent='All sources';$('pSub').textContent='Tap a country, a circle or a name';renderList();sel$.transition().duration(reduce?0:1000).ease(d3.easeCubicInOut).call(zoom.transform,d3.zoomIdentity)}
list.addEventListener('click',e=>{const b=e.target.closest('button[data-slug]');if(b){pickSource(S.find(s=>s.slug===b.dataset.slug),true);if(innerWidth<=900)fig.scrollIntoView({behavior:reduce?'auto':'smooth',block:'center'})}});
q.addEventListener('input',renderList);
$('zin').onclick=()=>sel$.transition().duration(500).call(zoom.scaleBy,1.9);
$('zout').onclick=()=>sel$.transition().duration(500).call(zoom.scaleBy,1/1.9);
$('zreset').onclick=reset;
addEventListener('keydown',e=>{if(e.key==='Escape'&&sel)closePop()});
renderList();

/* ---------- browse by country ---------- */
const REG={Europe:'AT BA BE BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LT LU MK MT NL NO PL PT RS SE SI SK UA',Africa:'ET GH KE NG SN ZA',Americas:'AR BR CA CL CO EC JM MX PE PY SV TT US',Asia:'BD HK ID IN JP KG KR KZ TW UZ','Middle East':'AE IL SA',Oceania:'AU NZ PG'};
const regionOf={};for(const[r,l]of Object.entries(REG))for(const cc of l.split(' '))regionOf[cc]=r;
const flag=cc=>String.fromCodePoint(...[...cc].map(ch=>127397+ch.charCodeAt(0)));
let region='All';
$('chips').innerHTML=['All',...Object.keys(REG)].map(r=>`<button type="button" data-r="${r}" aria-pressed="${r==='All'}">${r} <span class="cnt">${r==='All'?C.length:C.filter(c=>regionOf[c.cc]===r).length}</span></button>`).join('');
$('chips').addEventListener('click',e=>{const b=e.target.closest('[data-r]');if(!b)return;region=b.dataset.r;for(const x of $('chips').children)x.setAttribute('aria-pressed',x===b);renderCards()});
const srcLi=s=>`<li><a href="${SITE}/source/${encodeURIComponent(s.slug)}">${esc(s.name)}</a><b>${fmt(s.n)}</b></li>`;
function renderCards(){
 const term=$('cq').value.trim().toLowerCase(),sort=$('csort').value;
 let rows=C.filter(c=>(region==='All'||regionOf[c.cc]===region)&&(!term||c.name.toLowerCase().includes(term)||c.src.some(s=>(s.name+' '+s.city).toLowerCase().includes(term))));
 rows=[...rows].sort(sort==='a'?(a,b)=>a.name.localeCompare(b.name):sort==='s'?(a,b)=>b.src.length-a.src.length||b.n-a.n:(a,b)=>b.n-a.n||b.src.length-a.src.length);
 $('cards').innerHTML=rows.length?rows.map(c=>{const w=Math.max(2,Math.log10(c.n+1)/Math.log10(C[0].n+1)*100);
  return`<article class="card"><div class="top"><span class="flag" aria-hidden="true">${flag(c.cc)}</span><div><h3>${esc(c.name)}</h3><p class="meta">${c.src.length} source${c.src.length>1?'s':''} · ${fmt(c.n)} research records</p></div></div>
  <div class="bar"><i data-w="${w}" data-c="${col(c.n)}"></i></div>
  <ul>${c.src.slice(0,3).map(srcLi).join('')}</ul>
  ${c.src.length>3?`<details><summary>Show all ${c.src.length} sources</summary><ul>${c.src.slice(3).map(srcLi).join('')}</ul></details>`:''}
  <div class="go"><button class="button" type="button" data-fly="${c.cc}">Show on map</button><a class="button out" href="${SITE}/research?scope=sources&sourceCountry=${encodeURIComponent(c.name)}">Search its sources</a></div></article>`}).join('')
  :'<p class="empty">No countries match. Try another name or region.</p>';
 for(const i of $('cards').querySelectorAll('.bar i')){i.style.width=i.dataset.w+'%';i.style.background=i.dataset.c}
}
$('cq').addEventListener('input',renderCards);$('csort').addEventListener('change',renderCards);
$('cards').addEventListener('click',e=>{const b=e.target.closest('[data-fly]');if(!b)return;showTab('map');history.replaceState(null,'','#map');
 requestAnimationFrame(()=>{fig.scrollIntoView({behavior:reduce?'auto':'smooth',block:'center'});pickCountry(b.dataset.fly,true)})});
renderCards();
if(location.hash==='#countries')showTab('countries');

fetch('/assets/geo/countries-50m.json').then(r=>r.json()).then(topo=>{
 topos[50]=topo;useLevel(50);
 new ResizeObserver(()=>{if(fig.clientWidth&&(fig.clientWidth!==W||fig.clientHeight!==H))layout()}).observe(fig);layout();
 document.fonts&&document.fonts.ready.then(req);
}).catch(()=>{fig.insertAdjacentHTML('beforeend','<p class="fail">The map could not load. The source list still works.</p>')});
})();
