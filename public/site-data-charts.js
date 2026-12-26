// The drawings on /site-data. Each chart gets its host element, the worked-out figures and
// the width it has to fill. Wide screens keep the infographic's layout; narrow ones get their own.
// d3 is loaded by site-data.js before any of these run. Styles are set through d3 because the
// site's security policy does not allow style attributes in HTML.
import {THEMES,STUDY_NAMES,KIND_GROUPS,LANGUAGE_GROUPS,PERIODS,REGIONS,EUROPE,SOURCE_TYPES,languageName,languageGroup} from './site-data-model.js';

const INK='#20242B',MUTED='#575B64',BLUE='#254AA5',SKY='#257de0',ORANGE='#f47230',GREEN='#00b894',AMBER='#f2a600',PINK='#ee7fac',LEAF='#008a17',VIOLET='#6a4ce2',GREY='#98A2B3';
export const LANGUAGE_COLOURS=[GREY,SKY,ORANGE,AMBER,GREEN,PINK,LEAF,'#3D4654'];
const FR=AMBER,ES=LEAF;
const f=n=>Number(n).toLocaleString('en-GB'),pct=(a,b)=>b?(a===b?100:Math.min(99,Math.round(a/b*100))):0;
const sum=a=>a.reduce((t,x)=>t+x,0);
const colour=code=>LANGUAGE_COLOURS[languageGroup(code)];
const tint=(c,a)=>d3.interpolateRgb('#fff',c)(a);
const T=(s,x,y,t,z,o={})=>s.append('text').attr('x',x).attr('y',y).attr('font-size',z||18).attr('text-anchor',o.a||'start').attr('font-weight',o.w||400).attr('fill',o.c||(o.m?MUTED:INK)).text(t);
const R=(s,x,y,w,h,c,r)=>s.append('rect').attr('x',x).attr('y',y).attr('width',Math.max(0,w)).attr('height',Math.max(0,h)).attr('fill',c).attr('rx',r||0);
const svg=(el,w,h,label)=>d3.select(el).append('svg').attr('viewBox',`0 0 ${w} ${h}`).attr('role','img').attr('aria-label',label);
// A mark that opens the matching detail, with a short note on hover.
const mark=(s,href,tip)=>{s.classed('sd-mark',Boolean(href));if(href)s.attr('data-href',href);if(tip)s.attr('data-tip',tip);return s;};
export const to=(view,q)=>'/site-data/'+view+(q?'?'+new URLSearchParams(q):'');
const key=(el,items)=>{const k=d3.select(el).append('p').attr('class','sd-key');items.forEach(([c,t])=>{const s=k.append('span');s.append('i').style('background',c);s.append('span').text(t);});};
const textWidth=t=>[...(t||'')].reduce((q,c)=>q+(c>'\u2e80'?1:/[A-ZmwMW]/.test(c)?.72:/[il .,']/.test(c)?.3:.56),0);
const wrap=(text,size,width)=>{const lines=[];let cur='';for(const w of text.split(' ')){if(cur&&textWidth(cur+' '+w)*size>width){lines.push(cur);cur=w;}else cur=(cur+' '+w).trim();}if(cur)lines.push(cur);return lines;};

const CHARTS={
 // One book is 100,000 words.
 shelf(el,{o},W,wide){
  const A=[['English summaries of research',o.words.en,BLUE,'summaries'],['French summaries',o.words.fr,FR,'summaries'],['Spanish summaries',o.words.es,ES,'summaries'],['Podcast and video summaries',o.words.media,ORANGE,'podcasts-and-videos']],H=[168,182,160,175,188,165,179,171];
  const label=v=>v>=1e6?(v/1e6).toFixed(2)+' million words':f(Math.round(v/1000)*1000)+' words';
  const books=(g,x,base,v,c,k,scale,j)=>{let left=v/1e5,i=0;while(left>.04){const w=Math.min(1,left),h=H[(i*3+j*2)%8]*scale;R(g,x,base-h,Math.max(3,w*k-2.5*Math.min(1,k/50)),h,tint(c,i%3===1?.78:i%3===2?.88:1),3);if(w>.6&&k>14)for(const d of [16,24])R(g,x+k*.12,base-h+d*scale,w*k*.72,3.5*scale,'#fff',1).attr('fill-opacity',.6);x+=w*k;left-=w;i++;}return x;};
  const alt='Books on a shelf: '+A.map(a=>`${a[0]}, ${label(a[1])}`).join('; ');
  if(wide){const gap=34,k=(1460-3*gap)/(sum(A.map(a=>a[1]))/1e5),s=svg(el,1460,285,alt);s.append('path').attr('d','M0 208H1460').attr('stroke','#9AA8C0').attr('stroke-width',5);let x=0;
   A.forEach(([n,v,c,view],j)=>{const g=mark(s.append('g'),to(view),`${n}: ${label(v)}`),x0=x;x=books(g,x,205,v,c,k,1,j);const last=j===3;T(g,last?1460:x0,246,label(v),23,{w:740,a:last?'end':'start'});T(g,last?1460:x0,273,last?'Podcasts and videos':n,18,{m:1,a:last?'end':'start'});x+=gap;});return;}
  const k=W/(Math.max(...A.map(a=>a[1]))/1e5+.2),row=142,s=svg(el,W,row*4,alt);
  A.forEach(([n,v,c,view],j)=>{const y=j*row,g=mark(s.append('g'),to(view),`${n}: ${label(v)}`);R(g,0,y,W,row-12,'#fff',0);books(g,0,y+84,v,c,k,.42,j);g.append('path').attr('d',`M0 ${y+85.5}H${W}`).attr('stroke','#9AA8C0').attr('stroke-width',3);T(g,0,y+107,label(v),17,{w:740});T(g,0,y+126,n,14,{m:1});});
 },
 flow(el,{o},W,wide){
  const w=wide?760:W,H=wide?720:560,fs=wide?18:13,X=wide?210:86,X2=wide?600:W-86,B=wide?16:10,gp=wide?12:9;
  const rows=o.byLanguage.map(l=>({n:l.name,code:l.code,v:[l.enTitle,l.frTitle,l.esTitle]})).filter(r=>sum(r.v)).sort((a,b)=>sum(b.v)-sum(a.v));
  const big=rows.slice(0,11),small=rows.slice(11);if(small.length)big.push({n:small.length+' more',code:'',v:[0,1,2].map(i=>sum(small.map(r=>r.v[i])))});
  const total=sum(big.map(r=>sum(r.v))),k=(H-gp*(big.length-1))/total,TG=[['English',BLUE],['French',FR],['Spanish',ES]],tt=[0,1,2].map(i=>sum(big.map(r=>r.v[i]))),gap=(H-total*k)/2;
  const ty=[];let y0=0;tt.forEach((v,i)=>{ty[i]=y0;y0+=v*k+gap;});const tp=ty.slice();let y=0;
  const s=svg(el,w,H,`Translated titles, from original language to ${TG.map((t,i)=>`${t[0]} (${f(tt[i])})`).join(', ')}`);
  big.forEach(r=>{const h=sum(r.v)*k,c=r.code?colour(r.code):LANGUAGE_COLOURS[7],g=mark(s.append('g'),r.code?to('translations',{language:r.code}):to('translations'),`${r.n}: ${f(sum(r.v))} translated titles`);let yy=y;
   r.v.forEach((v,i)=>{if(!v)return;const t=v*k,b=tp[i],m=(X+B+X2)/2;g.append('path').attr('d',`M${X+B} ${yy}C${m} ${yy} ${m} ${b} ${X2} ${b}V${b+t}C${m} ${b+t} ${m} ${yy+t} ${X+B} ${yy+t}Z`).attr('fill',c).attr('fill-opacity',.34);yy+=t;tp[i]+=t;});
   R(g,X,y,B,h,c,3);T(g,X-(wide?12:7),y+h/2+fs*.34,r.n,h<fs*.7?fs*.82:fs,{a:'end',w:600});y+=h+gp;});
  TG.forEach(([n,c],i)=>{const h=tt[i]*k,x=X2+(wide?34:20);R(s,X2,ty[i],wide?20:12,h,c,3);T(s,x,ty[i]+h/2-2,f(tt[i]),wide?25:17,{w:740});T(s,x,ty[i]+h/2+(wide?22:16),wide?n+' titles':n,fs,{m:1});});
 },
 change(el,{o,d},W,wide){
  const b=d.history[0];if(!b)return;const w=wide?640:W,fs=wide?20:15.5,x=d3.scaleLinear([0,1],[8,w-30]);
  const A=[['Topic tags',b.tagged,o.full.tags,o.total],['Summary',b.summaries,o.full.summary,o.total],['French & Spanish summary',b.translated,Math.min(o.full.frSummary,o.full.esSummary),o.total],['English title, if not in English',b.englishTitles,o.full.enTitle,o.notEnglish],['Study type',b.studyTypes,o.full.study,o.total]],view=['tags','summary','translated','englishTitle','study'];
  const s=svg(el,w,570,'Share of records with each detail, then and now: '+A.map(a=>`${a[0]} ${pct(a[1],b.total)}% to ${pct(a[2],a[3])}%`).join('; '));
  A.forEach(([n,v0,v,t],i)=>{const y=26+i*108,p=v0/b.total,q=v/t,g=mark(s.append('g'),to('record-details',view[i]==='tags'?null:{has:view[i]}),`${n}: ${f(v0)} then, ${f(v)} now`);R(g,0,y-22,w,96,'#fff');T(g,0,y,n,fs,{w:650});T(g,w,y,(v0?'+':'')+f(v-v0),fs*.9,{a:'end',m:1});
   g.append('path').attr('d',`M${x(0)} ${y+32}H${x(1)}`).attr('stroke','#E4ECF8').attr('stroke-width',12).attr('stroke-linecap','round');g.append('path').attr('d',`M${x(p)} ${y+32}H${x(q)}`).attr('stroke',SKY).attr('stroke-width',12);
   g.append('circle').attr('cx',x(p)).attr('cy',y+32).attr('r',10).attr('fill','#fff').attr('stroke','#8993A4').attr('stroke-width',4);g.append('circle').attr('cx',x(q)).attr('cy',y+32).attr('r',12).attr('fill',BLUE);
   T(g,Math.max(0,x(p)-10),y+66,pct(v0,b.total)+'%',fs*.85,{m:1});T(g,Math.min(w,x(q)+12),y+66,pct(v,t)+'%',fs*.95,{a:'end',w:740,c:BLUE});});
  s.append('circle').attr('cx',10).attr('cy',556).attr('r',7).attr('fill','#fff').attr('stroke','#8993A4').attr('stroke-width',4);T(s,26,562,'14 December 2026',fs*.88);s.append('circle').attr('cx',wide?200:160).attr('cy',556).attr('r',9).attr('fill',BLUE);T(s,wide?218:176,562,'Now',fs*.88);
 },
 // One row per language, one circle per detail. A real table, so it can be read aloud.
 balls(el,{o},W,wide,{all}={}){
  const H=[['English','title','enTitle',BLUE],['French','title','frTitle',FR],['Spanish','title','esTitle',ES],['English','summary','summary',BLUE],['French','summary','frSummary',FR],['Spanish','summary','esSummary',ES],['Topic','tags','tags',VIOLET],['Study','type','study',VIOLET]],own={enTitle:'en',frTitle:'fr',esTitle:'es'};
  const box=d3.select(el).append('div').attr('class','sd-scroll').attr('tabindex',0).attr('role','region').attr('aria-label','Details by language, scrolls sideways on small screens'),t=box.append('table').attr('class','sd-balls'),h=t.append('thead').append('tr');h.append('th').text('Language');h.append('th').attr('class','sd-num').text('Records');
  H.forEach(x=>{const c=h.append('th').attr('scope','col');c.append('b').text(x[0]);c.append('span').text(' '+x[1]);});
  const body=t.append('tbody');o.byLanguage.slice(0,all?99:15).forEach(l=>{const r=body.append('tr');mark(r,to('languages',{language:l.code}));r.append('th').attr('scope','row').append('a').attr('href',to('languages',{language:l.code})).text(l.name);r.append('td').attr('class','sd-num').text(f(l.n));
   H.forEach(x=>{const c=r.append('td');if(own[x[2]]===l.code){c.append('small').text('Original');return;}const p=l[x[2]]/l.n,g=c.append('svg').attr('viewBox','-17 -17 34 34').attr('aria-hidden','true').append('g');g.append('circle').attr('r',15).attr('fill','#fff').attr('stroke',x[3]).attr('stroke-width',2);g.append('path').attr('d',d3.arc()({innerRadius:0,outerRadius:15,startAngle:0,endAngle:2*Math.PI*p})).attr('fill',x[3]);c.append('span').text(pct(l[x[2]],l.n)+'%');});});
 },
 rings(el,{o}){
  const q=o.full,A=[['Link to the source',q.url],['Topic tags',q.tags],['Language',q.language,'language'],['Authors',q.authors,'authors'],['Year',q.year,'year'],['Publication',q.publication,'publication'],['Summary',q.summary,'summary'],['French & Spanish text',Math.min(q.frSummary,q.esSummary),'translated'],['DOI',q.doi,'doi'],['Confirmed free to read',q.open,'open'],['Study type',q.study,'study'],['English title, if not in English',q.enTitle,'englishTitle',o.notEnglish]];
  const g=d3.select(el).append('div').attr('class','sd-rings');
  A.forEach(([n,v,k,t=o.total])=>{const c=mark(g.append('div'),to('record-details',k?{has:k}:null)),s=c.append('svg').attr('viewBox','-80 -80 160 160').attr('aria-hidden','true'),a=d3.arc().innerRadius(58).outerRadius(76);s.append('path').attr('d',a({startAngle:0,endAngle:2*Math.PI})).attr('fill','#E4ECF8');s.append('path').attr('d',a({startAngle:0,endAngle:2*Math.PI*v/t})).attr('fill',BLUE);T(s,0,10,pct(v,t)+'%',29,{a:'middle',w:740});c.append('b').text(n);c.append('span').text(f(v));});
 },
 days(el,{o},W,wide){
  const h=o.media.hours,n=Math.round(sum(h)/24),pods=Math.round(h[0]/24),w=wide?1460:W,per=wide?33:15,z=w/per,s=svg(el,w,Math.ceil(n/per)*z,`${pods} days of podcasts and ${n-pods} days of video`);
  const g=[mark(s.append('g'),to('podcasts-and-videos',{kind:'audio'}),`Podcasts: ${f(Math.floor(h[0]))} hours`),mark(s.append('g'),to('podcasts-and-videos',{kind:'video'}),`Videos: ${f(Math.floor(h[1]))} hours`)];
  for(let i=0;i<n;i++)R(g[i<pods?0:1],(i%per)*z,Math.floor(i/per)*z,z*.89,z*.89,i<pods?SKY:ORANGE,z*.13);
 },
 shows(el,{o,d},W,wide){
  const w=wide?1460:W,H=wide?600:Math.round(W*1.75),A=d.channels.map(([slug,name,platform],i)=>({slug,name,video:platform!=='podcast',v:o.media.channel[i]})).filter(a=>a.v).sort((a,b)=>b.v-a.v),k=5.05*Math.sqrt(w*H/(1460*600)*(6419/sum(A.map(a=>a.v))))*(wide?1:.93),fixes={'New Books in Policing, Incarceration, and Reform':'New Books in Policing','New Thinking, from the Center for Justice Innovation':'New Thinking','The CopDoc Podcast: Aiming for Excellence in Leadership':'The CopDoc Podcast','Audio | InSight Crime':'InSight Crime'};
  const N=A.map((a,i)=>{const t=i*2.4,q=Math.sqrt(i)*48*(w/1460);return {...a,n:fixes[a.name]||a.name.replace(/^(Podcast|Podkast) /,'').split(/ [-–—] |: | \| | \((?!In)|（|-市/)[0],r:Math.sqrt(a.v)*k+1.2,x:w/2+Math.cos(t)*q*(wide?1.9:.9),y:H/2+Math.sin(t)*q*(wide?.55:1.9)};});
  const sim=d3.forceSimulation(N).force('x',d3.forceX(w/2).strength(wide?.012:.07)).force('y',d3.forceY(H/2).strength(wide?.09:.02)).force('c',d3.forceCollide(n=>n.r+(wide?2:1)).iterations(4)).stop();for(let i=0;i<350;i++){sim.tick();for(const n of N){n.x=Math.max(n.r,Math.min(w-n.r,n.x));n.y=Math.max(n.r,Math.min(H-n.r,n.y));}}
  const s=svg(el,w,H,`${A.length} shows and channels, sized by number of episodes. The largest are ${N.slice(0,3).map(n=>n.n).join(', ')}.`);
  N.forEach(n=>{const g=mark(s.append('g'),to('podcasts-and-videos',{channel:n.slug}),`${n.name}: ${f(n.v)} ${n.video?'videos':'episodes'}`);g.append('circle').attr('cx',n.x).attr('cy',n.y).attr('r',n.r).attr('fill',tint(n.video?ORANGE:SKY,n.r>(wide?28:16)?.32:.5));
   for(const z of wide?[20,17,15,13.5]:[13,11.5,10.5]){const L=wrap(n.n,z,n.r*1.7),h=(L.length+1)*z*1.17,ww=Math.max(...L.map(textWidth))*z;if(ww/2<n.r-3&&Math.hypot(textWidth(L[0])*z/2,h/2-z*.35)<n.r+1&&h/2<n.r-3){L.forEach((t,i)=>T(g,n.x,n.y-h/2+z*.9+i*z*1.17,t,z,{a:'middle',w:650}));T(g,n.x,n.y-h/2+z*.9+L.length*z*1.17,n.v,z,{a:'middle'});break;}}});
 },
 talk(el,{o,d},W,wide){
  const w=wide?780:W,A=o.media.topic.map((t,i)=>[d.mediaTopics[i],...t]).sort((a,b)=>b[3]-a[3]).slice(0,16),half=wide?122:80,fs=wide?18:12.5,rh=wide?39:33,mp=Math.max(...A.map(a=>a[1])),k=(w-half*2-(wide?52:58))/(mp+Math.max(...A.map(a=>a[2]))),cx=mp*k+half+(wide?0:24),s=svg(el,w,40+16*rh,'Hours of podcasts and videos on the most common topics');
  T(s,cx-half+4,20,'Podcast hours',fs,{a:'end',w:700,c:'#1f66b8'});if(wide)T(s,cx+half-4,20,'Video hours',fs,{w:700,c:'#c2520f'});else T(s,w,20,'Video hours',fs,{a:'end',w:700,c:'#c2520f'});
  A.forEach((a,i)=>{const y=40+i*rh,h=rh*.69,g=mark(s.append('g'),to('podcasts-and-videos',{topic:a[0]}),`${a[0]}: ${f(a[3])} episodes`),p=a[1]*k,in_=p>60;R(g,0,y,w,rh-3,'transparent');T(g,cx,y+h*.78,a[0],a[0].length>20&&!wide?11:fs,{a:'middle',w:600});R(g,cx-half-p,y+3,p,h,SKY,4);R(g,cx+half,y+3,a[2]*k,h,ORANGE,4);T(g,in_?cx-half-p+8:cx-half-p-5,y+h*.84,f(Math.round(a[1])),fs*.94,{a:in_?'start':'end',w:650,c:in_?'#fff':INK});T(g,cx+half+6+a[2]*k,y+h*.84,f(Math.round(a[2])),fs*.94,{w:650});});
 },
 mediaYears(el,{o},W,wide){
  const w=wide?620:W,A=[...o.media.year].filter(a=>a[0]>=2012).sort((a,b)=>a[0]-b[0]);if(!A.length)return;const top=Math.max(...A.map(a=>sum(a[1]))),x=d3.scaleBand(A.map(a=>a[0]),[0,w]).padding(.16),y=d3.scaleLinear([0,top*1.06],[300,24]),s=svg(el,w,330,'Episodes published each year since 2012: '+A.map(a=>`${a[0]}, ${sum(a[1])}`).join('; '));
  y.ticks(4).filter(Boolean).forEach(v=>{s.append('path').attr('d',`M0 ${y(v)}H${w}`).attr('stroke','#F0DFD0');T(s,0,y(v)-6,f(v),wide?15:12.5,{m:1});});
  A.forEach(([yr,[p,v]])=>{const h=300-y(p),h2=300-y(v),g=mark(s.append('g'),null,`${yr}: ${f(p)} podcast episodes, ${f(v)} videos`);R(g,x(yr),300-h,x.bandwidth(),h,SKY,3);if(v)R(g,x(yr),300-h-h2-2,x.bandwidth(),h2,ORANGE,3);if(yr%2===0)T(s,x(yr)+x.bandwidth()/2,324,yr,wide?16:11.5,{a:'middle',m:1});});
  const l=A[A.length-1];T(s,w,y(sum(l[1]))-9,`${f(sum(l[1]))} in ${l[0]}`,wide?18:14,{a:'end',w:700});
 },
 mediaLanguages(el,{o,d}){
  const A=o.media.language.map((v,i)=>[d.mediaLanguages[i],v]).filter(a=>a[0]!=='en').slice(0,10),g=d3.select(el).append('div').attr('class','sd-bars');
  A.forEach(([c,v])=>{const r=mark(g.append('div'),to('podcasts-and-videos',{language:c}));r.append('span').text(languageName(c));r.append('i').append('b').style('width',v/A[0][1]*100+'%');r.append('em').text(f(v));});
 },
 // Drawn on a canvas: tens of thousands of dots would be slow as separate shapes.
 dots(el,{o},W,wide){
  const D=o.years,w=wide?1460:W,K=wide?8:5,cw=w/(D.length+1.2),P=cw*.87/K,order=[1,5,2,4,3,6,7],x=(r,i)=>i*cw+(r.y?0:cw*1.15),up=Math.max(...D.map(r=>r.v[0])),down=Math.max(...D.map(r=>sum(r.v)-r.v[0])),top=wide?16:26,axis=wide?34:24,UP=top+Math.ceil(up/K)*P,DN=UP+axis,H=DN+Math.ceil(down/K)*P+8;
  const box=d3.select(el).append('div').attr('class',wide?'sd-dots sd-dots-wide':'sd-dots'),node=box.append('canvas').attr('role','img').attr('aria-label','One dot for each record, stacked by year of publication').node(),scale=(box.node().clientWidth||w)/w,ratio=Math.min(3,window.devicePixelRatio||1)*scale;
  node.width=Math.round(w*ratio);node.height=Math.round(H*ratio);const c=node.getContext('2d');c.scale(ratio,ratio);const q=P*.83;
  const put=(i,k,isUp,col)=>{c.fillStyle=col;const px=x(D[i],i)+(k%K+.08)*P,row=Math.floor(k/K);c.beginPath();const py=isUp?UP-(row+.92)*P:DN+(row+.08)*P;if(q>1.6)c.arc(px+q/2,py+q/2,q/2,0,7);else c.rect(px,py,q,q);c.fill();};
  D.forEach((r,i)=>{for(let k=0;k<r.v[0];k++)put(i,k,true,GREY);let k=0;for(const j of order)for(let n=0;n<r.v[j];n++)put(i,k++,false,LANGUAGE_COLOURS[j]);});
  const s=box.append('svg').attr('viewBox',`0 0 ${w} ${H}`).attr('aria-hidden','true');
  D.forEach((r,i)=>{const label=r.y===1974?'Before 1975':r.y||'No date';mark(R(s,x(r,i),0,cw,H,'transparent'),to('years',r.y===1974?{to:1974}:r.y?{from:r.y,to:r.y}:{from:'none'}),`${label}: ${f(sum(r.v))} records, ${f(sum(r.v)-r.v[0])} not in English`).attr('class','sd-mark sd-column');if(r.y&&r.y%(wide?5:10)===0)T(s,x(r,i)+K*P/2,UP+axis*.7,r.y,wide?18:12,{a:'middle',m:1,w:600});});
  const none=D.findIndex(r=>!r.y);if(none>=0)T(s,w,UP-Math.ceil(D[none].v[0]/K)*P-10,'No date',wide?18:12,{a:'end',m:1,w:600});
  const known=D.filter(r=>r.y),peak=known.reduce((a,b)=>sum(b.v)>sum(a.v)?b:a),pi=D.indexOf(peak);T(s,x(peak,pi)-8,UP-Math.ceil(peak.v[0]/K)*P+(wide?22:12),`${peak.y} is the biggest year:`,wide?20:12.5,{a:'end',w:650});T(s,x(peak,pi)-8,UP-Math.ceil(peak.v[0]/K)*P+(wide?49:28),`${f(sum(peak.v))} records in all`,wide?20:12.5,{a:'end',m:1});
  const en=o.total-o.notEnglish,legend=box.append('div').attr('class','sd-dots-legend');
  const a=legend.append('div');a.append('h3').text('English');a.append('p').text(`${f(en)} records, ${pct(en,o.total)}%${o.noLanguage?`, including ${f(o.noLanguage)} with no language recorded`:''}`);
  const b=legend.append('div');b.append('h3').text('Not in English');b.append('p').text(`${f(o.notEnglish)} records, ${pct(o.notEnglish,o.total)}%`);
  const list=b.append('ul');order.map(j=>[j,sum(D.map(r=>r.v[j]))]).sort((m,n)=>(m[0]===7)-(n[0]===7)||n[1]-m[1]).forEach(([j,n])=>{const l=list.append('li');l.append('i').style('background',LANGUAGE_COLOURS[j]);l.append('span').text(LANGUAGE_GROUPS[j]);l.append('b').text(f(n));});
  if(wide){a.style('bottom',(1-(UP-P*8)/H)*100+'%');b.style('top',(DN+P*3)/H*100+'%');}
 },
 types(el,{d},W,wide){
  const w=wide?760:W,TC=[SKY,ORANGE,GREEN,AMBER,PINK,LEAF,VIOLET],per=wide?26:Math.floor(W/15.5),z=wide?17:W/per,x0=wide?316:0,rows=SOURCE_TYPES.map(([name],i)=>({name,i,list:d.sources.filter(s=>s.type===i).sort((a,b)=>b.records-a.records)})).filter(r=>r.list.length).sort((a,b)=>(a.i===6)-(b.i===6)||b.list.length-a.list.length);
  let H=0;for(const r of rows){r.y=H;const lines=Math.ceil(r.list.length/per);H+=wide?Math.max(58,lines*z+20):lines*z+48;}
  const s=svg(el,w,H,'Sources by type: '+rows.map(r=>`${r.name}, ${r.list.length}`).join('; '));
  rows.forEach(r=>{T(s,0,r.y+(wide?20:16),r.name,wide?19:15,{w:600});if(wide)T(s,0,r.y+43,r.list.length+' sources',17,{m:1});else T(s,w,r.y+16,r.list.length,14,{a:'end',m:1});
   r.list.forEach((q,i)=>mark(R(s,x0+(i%per)*z,r.y+(wide?5:26)+Math.floor(i/per)*z,z-2.5,z-2.5,TC[r.i],3).attr('fill-opacity',q.records?1:.26),q.records?to('sources',{source:q.slug}):'/source/'+q.slug,`${q.name}: ${q.records?f(q.records)+' records':'listed, no records yet'}`));});
 },
 kinds(el,{o},W,wide){
  const c=[SKY,ORANGE,GREEN,AMBER,PINK,GREY],A=KIND_GROUPS.map((k,i)=>({k:k[0],n:k[1],v:o.kinds[i]})),w=wide?640:Math.min(W,440),R1=wide?172:w*.36,s=svg(el,w,wide?520:R1*2+16,'Kinds of research: '+A.map(a=>`${a.n} ${pct(a.v,o.total)}%`).join('; ')),g=s.append('g').attr('transform',`translate(${w/2},${wide?262:R1+8})`),arc=d3.arc().innerRadius(R1*.63).outerRadius(R1).cornerRadius(4);
  T(g,0,6,f(o.total),wide?44:27,{a:'middle',w:740});T(g,0,wide?34:26,'records',wide?19:14,{a:'middle',m:1});
  const placed=[];d3.pie().sort(null).value(a=>a.v).padAngle(.012)(A).forEach((a,i)=>{const m=mark(g.append('g'),to('types-of-research',{kind:a.data.k}),`${a.data.n}: ${f(a.data.v)}`);m.append('path').attr('d',arc(a)).attr('fill',c[i]);if(!wide)return;
   const t=(a.startAngle+a.endAngle)/2,x=Math.sin(t)*190,right=x>=0;let y=-Math.cos(t)*190;const same=placed.filter(p=>p.right===right);for(let n=0;n<8;n++)for(const p of same)if(Math.abs(p.y-y)<48)y=p.y-48;placed.push({right,y});T(m,x+(right?6:-6),y,a.data.n,18,{a:right?'start':'end',w:600});T(m,x+(right?6:-6),y+22,`${f(a.data.v)}, ${pct(a.data.v,o.total)}%`,17,{a:right?'start':'end',m:1});});
  if(!wide){const l=d3.select(el).append('ul').attr('class','sd-legend');A.forEach((a,i)=>{const r=mark(l.append('li'),to('types-of-research',{kind:a.k}));r.append('i').style('background',c[i]);r.append('span').text(a.n);r.append('b').text(`${f(a.v)}, ${pct(a.v,o.total)}%`);});}
 },
 tree(el,{o,d},W,wide){
  const SHORT={'phs':'Norwegian Police University College','hal-open-archive':'HAL open archive, France','diva-portal':'DiVA, Sweden','ciencia-policial':'Ciencia Policial, Spain','vive':'VIVE, Denmark','ukrainian-policeistics':'Policeistics, Ukraine','magyar-rendeszet':'Magyar Rendészet, Hungary','crime-science-journal':'Crime Science, UK','dnipro-suia-bulletin':'Dnipropetrovsk bulletin, Ukraine','kharkiv-nuia-bulletin':'Kharkiv bulletin, Ukraine','empac':'EMPAC, UK','korean-police-science-review':'Korean Association of Police Science Review','korean-police-studies-review':'Korean Police Studies Review','korean-police-university-journal':'Journal of Police Science, Korea','korean-public-police-security':'Korean Public Police & Security Studies','police-science-journal-kr':'Police Science Journal, Korea','korea-police-science':'Police Science Institute, Korea','nij-crimesolutions':'CrimeSolutions, US','cebcp':'CEBCP, US','revista-brasileira-seguranca-publica':'RBSP, Brazil','revista-brasileira-ciencias-policiais':'RBCP, Brazil','csvr':'CSVR, South Africa'};
  const col={'Europe':SKY,'Australia and Pacific':AMBER,'Asia':ORANGE,'Worldwide index':'#8993A4','North America':GREEN,'Latin America':PINK,'Africa':LEAF,'Other':VIOLET},w=wide?1460:W,H=wide?820:W*3.1,cut=o.total*(wide?.0075:.012);
  const groups=REGIONS.map(region=>{const list=d.sources.filter(s=>s.region===region&&s.records).sort((a,b)=>b.records-a.records),big=list.filter((s,i)=>s.records>=cut||i<1),rest=sum(list.slice(big.length).map(s=>s.records));return {region,total:sum(list.map(s=>s.records)),children:big.map(s=>({n:SHORT[s.slug]||s.name.split(/ [—–] | \(/)[0],full:s.name,slug:s.slug,v:s.records})).concat(rest?[{n:'Others',v:rest,count:list.length-big.length}]:[])};}).filter(g=>g.total);
  const root=d3.hierarchy({children:groups}).sum(x=>x.v||0).sort((a,b)=>(a.data.n==='Others')-(b.data.n==='Others')||b.value-a.value);d3.treemap().size([w,H]).paddingInner(3).paddingTop(n=>n.depth===1?(wide?32:22):0).tile(d3.treemapSquarify.ratio(wide?1.25:1))(root);
  const s=svg(el,w,H,'Records by source, grouped by region: '+groups.map(g=>`${g.region}, ${f(g.total)}`).join('; '));
  root.children.forEach(r=>{const rw=r.x1-r.x0,z=wide?19:12.5;let title=r.data.region;if(textWidth(title)*z>rw)title=title.split(' ')[0];const t=T(s,r.x0,r.y0+(wide?22:15),title,z,{w:720});if(textWidth(title+' '+f(r.data.total))*z<rw)t.append('tspan').attr('dx',6).attr('font-weight',400).attr('fill',MUTED).text(f(r.data.total));
   r.children.forEach(l=>{const lw=l.x1-l.x0,h=l.y1-l.y0,g=mark(s.append('g'),to('sources',l.data.slug?{source:l.data.slug}:null),l.data.slug?`${l.data.full}: ${f(l.data.v)} records`:`${l.data.count} smaller sources: ${f(l.data.v)} records`);R(g,l.x0,l.y0,lw,h,tint(col[r.data.region],.36),4);const pad=wide?9:6;
    for(const q of wide?[lw>260&&h>120?22:16.5,14.5,13]:[lw>150?15:12.5,11.5,10.5]){const L=wrap(l.data.n,q,lw-pad*2);if(Math.max(...L.map(textWidth))*q<=lw-pad*1.5&&(L.length+1)*q*1.2+8<=h){L.forEach((t,i)=>T(g,l.x0+pad,l.y0+6+q+i*q*1.2,t,q,{w:600}));T(g,l.x0+pad,l.y0+6+q+L.length*q*1.2,f(l.data.v),q);break;}}});});
 },
 pack(el,{o},W,wide){
  const w=wide?700:W,H=wide?600:W*.95,A=[...o.byLanguage.map(l=>({n:l.name,v:l.n,code:l.code})),...(o.noLanguage?[{n:'Not recorded',v:o.noLanguage,code:'none'}]:[])],s=svg(el,w,H,'Records by language: '+A.slice(0,12).map(a=>`${a.n}, ${f(a.v)}`).join('; ')),big=wide?24:17;
  d3.pack().size([w,H]).padding(wide?5:3)(d3.hierarchy({children:A}).sum(x=>x.v)).leaves().forEach(l=>{const n=l.data.n,g=mark(s.append('g'),to('languages',{language:l.data.code}),`${n}: ${f(l.data.v)}`);g.append('circle').attr('cx',l.x).attr('cy',l.y).attr('r',Math.max(2,l.r)).attr('fill',tint(l.data.code==='none'?'#C9CFD9':colour(l.data.code),l.data.code==='none'?1:.5));
   for(const z of [big,big*.83,big*.67,wide?13:10])if(l.r>textWidth(n)*z/2+3&&l.r>z*1.3){T(g,l.x,l.y-2,n,z,{a:'middle',w:680});T(g,l.x,l.y+z,f(l.data.v),z,{a:'middle'});break;}});
 },
 chord(el,{o},W,wide){
  const O=[0,7,10,3,8,2,4,12,6,1,13,9,5,11],PR=o.pairs.filter(p=>p[2]>=40);if(!PR.length)return;const M=O.map(()=>O.map(()=>0));PR.forEach(([a,b,n])=>{const i=O.indexOf(a),j=O.indexOf(b);M[i][j]=M[j][i]=n;});
  const w=wide?700:W,fs=wide?17:Math.max(10.5,W/33),r=wide?212:W/2-fs*5.6,H=wide?690:r*2+fs*9,best=PR.slice(0,4).map(p=>p[0]*100+p[1]),s=svg(el,w,H,'Themes that share records. Strongest links: '+PR.slice(0,4).map(p=>`${THEMES[p[0]]} with ${THEMES[p[1]]}, ${p[2]}`).join('; ')),g=s.append('g').attr('transform',`translate(${w/2},${H/2})`),ch=d3.chord().padAngle(.045).sortSubgroups(d3.descending)(M);
  const pair=c=>{const a=O[c.source.index],b=O[c.target.index];return Math.min(a,b)*100+Math.max(a,b);};
  [...ch].sort((a,b)=>best.includes(pair(a))-best.includes(pair(b))||a.source.value-b.source.value).forEach(c=>{const hot=best.includes(pair(c)),a=O[c.source.index],b=O[c.target.index];mark(g.append('path').attr('d',d3.ribbon().radius(r-4)(c)).attr('fill',hot?SKY:'#C3CAD5').attr('fill-opacity',hot?.8:.5),to('themes',{theme:a}),`${THEMES[a]} with ${THEMES[b]}: ${f(c.source.value)} records`);});
  ch.groups.forEach(a=>{const i=O[a.index],q=mark(g.append('g'),to('themes',{theme:i}),`${THEMES[i]}: ${f(o.themes[i].n)} records`);q.append('path').attr('d',d3.arc().innerRadius(r).outerRadius(r+(wide?13:9)).cornerRadius(3)(a)).attr('fill',BLUE);const m=(a.startAngle+a.endAngle)/2,x=Math.sin(m)*(r+(wide?24:15)),y=-Math.cos(m)*(r+(wide?24:15)),p=THEMES[i].split(' & '),L=p.length>1?[p[0]+' &',p[1]]:THEMES[i].split(/ (?=\S+$)/);L.forEach((t,j)=>T(q,x,y+(j-L.length/2+.5)*fs*1.17+fs*.35-Math.cos(m)*fs*.8,t,fs,{a:Math.abs(x)<r*.33?'middle':x>0?'start':'end',w:600}));});
 },
 themes(el,{o,d}){
  const order=THEMES.map((n,i)=>i).sort((a,b)=>o.themes[b].n-o.themes[a].n),max=o.themes[order[0]].n,ET=['randomised-trial','comparison-study','evaluation','systematic-review'],EL=[['Randomised','trials'],['Comparison','studies'],['Evaluations',''],['Systematic','reviews']],shade=d3.scaleLinear([0,.03,.06,.09,.12],['#F4F8FD','#cce3fd','#84b9f3','#338ced','#1757ac']).clamp(true),q=d3.scaleLinear([0,max],[0,230]),biggest=Math.max(1,...o.themes.flatMap(t=>ET.map(e=>t.studies[d.studies.indexOf(e)]||0)));
  const s=svg(d3.select(el).append('div').attr('class','sd-scroll').attr('tabindex',0).attr('role','region').attr('aria-label','Themes chart, scrolls sideways on small screens').node(),1460,790,'The 14 main themes: '+order.map(i=>`${THEMES[i]}, ${f(o.themes[i].n)}`).join('; ')).attr('class','sd-wide');
  T(s,262,22,'Records',19,{w:700});T(s,610,22,'Share of records in each period',19,{w:700});T(s,1130,22,'Type of evidence, where labelled',19,{w:700});
  PERIODS.forEach((p,i)=>T(s,610+i*80+38,56,p[0],i?16:14.5,{a:'middle',m:1}));EL.forEach((e,i)=>{T(s,1165+i*85,46,e[0],14,{a:'middle',m:1});T(s,1165+i*85,63,e[1],14,{a:'middle',m:1});});
  order.forEach((id,i)=>{const t=o.themes[id],y=76+i*51,g=mark(s.append('g'),to('themes',{theme:id}),`${THEMES[id]}: ${f(t.n)} records`);R(g,0,y,600,46,'transparent');if(i)s.append('path').attr('d',`M0 ${y-2.5}H1460`).attr('stroke','#EDEFF3');T(g,0,y+29,THEMES[id],19,{w:600});R(g,262,y+13,q(t.n),21,SKY,4);T(g,262+q(t.n)+9,y+30,f(t.n),18,{w:600});
   t.periods.forEach((v,j)=>{const h=o.periods[j]?v/o.periods[j]:0,c=mark(s.append('g'),to('themes',{theme:id,...(PERIODS[j][1]?{from:PERIODS[j][1]}:{}),...(PERIODS[j][2]<9999?{to:PERIODS[j][2]}:{})}),`${THEMES[id]}, ${PERIODS[j][0]}: ${f(v)} records`);R(c,610+j*80,y,77,46,shade(h),4);T(c,610+j*80+38,y+29,(h*100).toFixed(1)+'%',16.5,{a:'middle',c:h>.082?'#fff':INK});});
   ET.forEach((e,j)=>{const v=t.studies[d.studies.indexOf(e)]||0,r=Math.sqrt(v/biggest)*18,big=r>9,cx=1165+j*85,c=mark(s.append('g'),to('themes',{theme:id,study:e}),`${THEMES[id]}: ${f(v)} ${STUDY_NAMES[e].toLowerCase()}`);R(c,cx-40,y,80,46,'transparent');c.append('circle').attr('cx',cx-(big?0:9)).attr('cy',y+23).attr('r',r).attr('fill',ORANGE).attr('fill-opacity',big?.55:.8);T(c,big?cx:cx-9+r+5,y+29,v,16.5,{a:big?'middle':'start',w:600});});});
 },
 world(el,{o,geo},W,wide){
  if(!geo)return;const codes=window.CN||{},F=topojson.feature(geo,geo.objects.countries).features.filter(x=>x.id!=='010'),fix={US:[-98,39],FR:[2.5,46.7],NO:[9,61.5],CA:[-105,57],NZ:[172,-42],GB:[-1.8,53]},extra={GT:320,HN:340,TH:764},id=c=>codes[c]?.[1]??extra[c],name=c=>{try{return new Intl.DisplayNames(['en-GB'],{type:'region'}).of(c);}catch{return c;}};
  const byId=new Map(F.map(x=>[x.id,x])),pos=c=>{if(fix[c])return fix[c];const x=byId.get(String(id(c)).padStart(3,'0'));return x?d3.geoCentroid(x):null;},CC=o.countries.filter(([c])=>pos(c)),has=new Set(CC.map(([c])=>String(id(c)).padStart(3,'0')));
  const box=d3.select(el).append('div').attr('class','sd-maps'),label='Number of sources in each country: '+o.countries.slice(0,10).map(([c,n])=>`${name(c)}, ${n}`).join('; ');
  const draw=(w,h,pr,k,only,min,title)=>{const s=svg(box.append('div').node(),w,h,title),pa=d3.geoPath(pr);s.append('g').selectAll('path').data(F).join('path').attr('d',pa).attr('fill',x=>has.has(x.id)?'#CBD9F0':'#E8EBF0').attr('stroke','#fff').attr('stroke-width',.7);
   CC.filter(([c])=>only(c)).forEach(([c,n])=>{const [x,y]=pr(pos(c)),r=k*Math.sqrt(n),g=mark(s.append('g'),to('countries',{country:c}),`${name(c)}: ${n} source${n===1?'':'s'}`);g.append('circle').attr('cx',x).attr('cy',y).attr('r',Math.max(r,11)).attr('fill','transparent');g.append('circle').attr('cx',x).attr('cy',y).attr('r',r).attr('fill',BLUE).attr('fill-opacity',.88).attr('stroke','#fff').attr('stroke-width',1.5);if(r>=min)T(g,x,y+(r>20?7:5),n,r>20?20:14,{a:'middle',w:700,c:'#fff'});});return s;};
  const ww=wide?960:W,wh=wide?500:W*.56,all={type:'FeatureCollection',features:F},pr=d3.geoNaturalEarth1().fitExtent(wide?[[-70,-10],[1000,540]]:[[-W*.05,0],[W*1.04,W*.6]],all),s=draw(ww,wh,pr,wide?4.4:2.4,c=>!EUROPE.has(c),wide?9:12,label),[ex,ey]=pr([12,51]),inEurope=sum(CC.filter(c=>EUROPE.has(c[0])).map(c=>c[1])),er=wide?45:22;
  const eg=mark(s.append('g'),to('countries'),`Europe: ${inEurope} sources`);eg.append('circle').attr('cx',ex).attr('cy',ey).attr('r',er).attr('fill','#fff').attr('fill-opacity',.88).attr('stroke',BLUE).attr('stroke-width',2);T(eg,ex,ey+(wide?1:3),inEurope,wide?24:14,{a:'middle',w:740,c:BLUE});T(eg,ex,ey+(wide?20:14),wide?'in Europe':'Europe',wide?14:9,{a:'middle'});
  if(wide)[['US',38,8,'start'],['CA',21,6,'start'],['BR',24,6,'start'],['AU',-20,6,'end'],['KR',0,-17,'middle'],['IN',0,29,'middle'],['ZA',0,29,'middle'],['MX',-16,8,'end']].forEach(([c,dx,dy,a])=>{const [x,y]=pr(pos(c));T(s,x+dx,y+dy,name(c),17,{a,w:650}).attr('paint-order','stroke').attr('stroke','#fff').attr('stroke-width',4).attr('pointer-events','none');});
  const eu=d3.geoConicConformal().rotate([-14,0]).parallels([40,62]).fitExtent([[8,8],[432,462]],{type:'MultiPoint',coordinates:[[-10,37],[-9,58],[33,36],[36,60],[14,66],[14,36],[35,34]]}).clipExtent([[0,0],[440,470]]);const z=draw(440,470,eu,5,c=>EUROPE.has(c),8.5,'Europe, enlarged');z.insert('rect',':first-child').attr('width',440).attr('height',470).attr('fill','#F7F9FC').attr('rx',10);box.select('div:last-child').append('p').text('Europe, enlarged');
 },
 waffle(el,o,W,wide){
  const A=[['In the directory on 26 December 2026','37,076',74,BLUE],['Free research in English, from many more countries','36,000',72,SKY],['Other languages, such as Spanish, French, German and Japanese','20,800',42,GREEN],['Chinese, awaiting permission','11,800',24,AMBER],['Police force and institute reports','6,000',12,PINK],['Finds already on the waiting list','4,200',8,'#8993A4']],w=wide?760:W,per=wide?29:18,z=w/per,n=sum(A.map(a=>a[2])),s=svg(el,w,Math.ceil(n/per)*z,'Planned records: '+A.map(a=>`${a[0]}, ${a[1]}`).join('; '));let k=0;
  A.forEach(a=>{const g=mark(s.append('g'),null,`${a[0]}: ${a[1]}`);for(let j=0;j<a[2];j++,k++)R(g,(k%per)*z,Math.floor(k/per)*z,z*.87,z*.87,a[3],z*.15);});
  const l=d3.select(el).append('ul').attr('class','sd-legend sd-legend-plan');A.forEach((a,i)=>{const r=l.append('li');r.append('i').style('background',a[3]);r.append('b').text((i?'+':'')+a[1]);r.append('span').text(a[0]);});d3.select(el).append('p').attr('class','sd-strong').text('Total planned: about 116,000');
 },
 plan(el,{o,d},W,wide){
  const V=[37.076,42.7,47.4,55.1,62.9,73.8,83.3,94.9,105.7,114.2,115.7],dates=V.map((v,i)=>i?new Date(Date.UTC(2027,i,1)):new Date('2026-12-26T00:00:00Z')),w=wide?640:W,x=d3.scaleUtc([dates[0],dates[10]],[34,w-34]),top=Math.max(120,Math.ceil(o.total/40000)*40),y=d3.scaleLinear([0,top],[500,20]),fs=wide?18:13,s=svg(el,w,545,`Planned total each month, from 37,076 to about 116,000 in October 2027. ${f(o.total)} records now.`);
  d3.range(0,top+1,40).forEach(v=>{s.append('path').attr('d',`M0 ${y(v)}H${w}`).attr('stroke',v?'#D5DEED':'#9AA8C0');if(v)T(s,0,y(v)-7,v+',000',fs*.88,{m:1});});
  s.append('path').attr('d',d3.area().x((v,i)=>x(dates[i])).y0(500).y1(v=>y(v))(V)).attr('fill',SKY).attr('fill-opacity',.14);s.append('path').attr('d',d3.line().x((v,i)=>x(dates[i])).y(v=>y(v))(V)).attr('fill','none').attr('stroke',SKY).attr('stroke-width',3.5).attr('stroke-dasharray','2 6').attr('stroke-linecap','round');
  V.forEach((v,i)=>{const m=i?dates[i].toLocaleDateString('en-GB',{month:'short',timeZone:'UTC'}):'Start',shown=i?['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct'][i-1]:'Start';mark(s.append('circle').attr('cx',x(dates[i])).attr('cy',y(v)).attr('r',i?6:4).attr('fill','#fff').attr('stroke',SKY).attr('stroke-width',3),null,`${i?'End of '+shown:'26 December 2026'}: ${i?'about '+f(Math.round(v*10)*100):'37,076'} ${i?'planned':''}`);if(m&&(wide||i%2===0))T(s,x(dates[i]),530,shown,fs*.92,{a:'middle',m:1});});
  const at=t=>Math.max(dates[0],Math.min(dates[10],t)),H=d.history.map(h=>[at(Date.parse(h.day)),h.total/1000]).filter(h=>h[0]>+dates[0]);H.push([at(Date.now()),o.total/1000]);const real=[[+dates[0],37.076],...H];s.append('path').attr('d',d3.line().x(h=>x(h[0])).y(h=>y(h[1]))(real)).attr('fill','none').attr('stroke',BLUE).attr('stroke-width',4);const last=real[real.length-1],flip=x(last[0])>w*.6;
  s.append('circle').attr('cx',x(last[0])).attr('cy',y(last[1])).attr('r',9).attr('fill',BLUE).attr('stroke','#EEF3FB').attr('stroke-width',2.5);T(s,x(last[0])+(flip?-14:14),y(last[1])+30,f(o.total)+' now',fs*1.05,{w:720,a:flip?'end':'start'});T(s,x(dates[10])+(wide?12:20),y(115.7)-18,'About 116,000 planned',fs*1.05,{a:'end',w:720});
 },
 road(el){
  const m=['January','February','March','April','May','June','July','August','September','October'],x0=430,w=103,E=SKY,L=GREEN,Q=VIOLET,Z=AMBER,P=PINK,A=[['Label the study type of older records',Q,[[0,2]]],['Clear the waiting list',GREY,[[0,1]]],['Portuguese, Hungarian and Polish',L,[[0,1]]],['Fill missing summaries, with later retries',Q,[[1,1],[3,1],[8,1]]],['English work from Asia, Africa and Brazil',E,[[1,1]]],['Spanish, Ukrainian and Russian',L,[[2,1]]],['Police force and institute reports',P,[[2,6],[9,1]]],['Chinese, awaiting permission',Z,[[3,2]]],['French, Turkish and Persian',L,[[3,2]]],['German, Japanese, Thai and others',L,[[5,1]]],['Free research from the United States',E,[[5,2]]],['Other free English research',E,[[6,3]]],['“What the evidence says” pages, 15 to 60',Q,[[1,1,'30'],[3,1,'45'],[5,1,'60'],[8,1,'Refresh']]],['Final check of links and duplicates',Q,[[9,1]]]];
  const s=svg(d3.select(el).append('div').attr('class','sd-scroll').attr('tabindex',0).attr('role','region').attr('aria-label','Plan by month, scrolls sideways on small screens').node(),1460,610,'Plan by month: '+A.map(a=>`${a[0]}, ${a[2].map(b=>m[b[0]]+(b[1]>1?' to '+m[b[0]+b[1]-1]:'')).join(' and ')}`).join('; ')).attr('class','sd-wide');
  m.forEach((t,i)=>{T(s,x0+i*w+w/2,20,t,17,{a:'middle',m:1});s.append('path').attr('d',`M${x0+i*w} 32V604`).attr('stroke','#D5DEED');});s.append('path').attr('d',`M${x0+10*w} 32V604`).attr('stroke','#D5DEED');
  A.forEach(([n,c,b],i)=>{const y=44+i*40;T(s,0,y+20,n,18.5,{w:550});b.forEach(([a,l,t])=>{R(s,x0+a*w+4,y+3,l*w-8,25,c,7);if(t)T(s,x0+a*w+w*l/2,y+21,t,16,{a:'middle',w:700,c:'#fff'});});});key(el,[[E,'English research'],[L,'Other languages'],[Z,'Awaiting permission'],[P,'Reports'],[GREY,'Waiting list'],[Q,'Improving what is there']]);
 },
 // Records by year for the current choice. Tapping a column narrows to that year.
 yearColumns(el,{years},W){
  const A=[...years].filter(a=>a[0]>=1975).sort((a,b)=>a[0]-b[0]);if(!A.length)return;const first=Math.min(A[0][0],2016),last=Math.max(A[A.length-1][0],first+10),x=d3.scaleBand(d3.range(first,last+1),[0,W]).padding(.14),m=Math.max(...A.map(a=>a[1])),y=d3.scaleLinear([0,m],[150,18]),s=svg(el,W,176,'Records by year: '+A.slice(-12).map(a=>`${a[0]}, ${a[1]}`).join('; '));
  y.ticks(3).filter(v=>v&&Number.isInteger(v)).forEach(v=>{s.append('path').attr('d',`M0 ${y(v)}H${W}`).attr('stroke','#E4E7EC');T(s,0,y(v)-4,f(v),11,{m:1});});
  const step=x.step()<13?10:x.step()<34?5:1;d3.range(first,last+1).forEach(yr=>{const v=years.get(yr)||0;R(s,x(yr),y(v),x.bandwidth(),150-y(v),SKY,2);const h=R(s,x(yr)-x.step()*.07,0,x.step(),152,'transparent').attr('data-tip',`${yr}: ${f(v)} records`);if(v)h.attr('data-year',yr).attr('class','sd-mark sd-column');if(yr%step===0)T(s,Math.max(14,Math.min(W-14,x(yr)+x.bandwidth()/2)),170,yr,12,{a:'middle',m:1});});
 }
};
export function drawChart(el,name,ctx,options){
 const W=Math.max(280,Math.round(el.clientWidth));el.replaceChildren();
 // Half-width charts are drawn at their design size and scaled, as long as the text stays readable.
 const half=['flow','change','talk','mediaYears','types','kinds','pack','chord','waffle','plan'].includes(name);
 CHARTS[name](el,ctx,W,W>=(half?480:880),options);el.dataset.drawn=String(W);
}
