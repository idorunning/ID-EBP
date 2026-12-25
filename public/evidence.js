// "What the evidence says": one page per topic, written from the directory's own
// records. The text for each topic is in public/evidence/<slug>.json (see
// docs/evidence-pages.md). These functions are pure, so the Worker renders the same
// page for search engines and for readers without JavaScript.
import {TAP} from './tap.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safe=u=>{try{const x=new URL(u);return ['http:','https:'].includes(x.protocol)?x.href:'';}catch{return '';}};
const ext=(url,text)=>{const u=safe(url);return u?`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${text}<span class="sr-only"> (opens in a new tab)</span></a>`:text;};

// Order here is the order on /evidence. Each slug has a matching JSON file.
export const EVIDENCE_TOPICS=[
 ['hot-spots-policing','Hot spots policing','Patrol'],
 ['stop-and-search','Stop and search','Patrol'],
 ['problem-oriented-policing','Problem-oriented policing','Prevention'],
 ['neighbourhood-policing','Neighbourhood and community policing','Prevention'],
 ['burglary','Preventing burglary','Prevention'],
 ['cctv','CCTV and public space cameras','Prevention'],
 ['focused-deterrence','Focused deterrence','Violence and harm'],
 ['domestic-abuse','Police responses to domestic abuse','Violence and harm'],
 ['mental-health-crisis','Police and people in mental health crisis','Violence and harm'],
 ['diversion','Diversion and out-of-court disposals','Justice and investigation'],
 ['investigative-interviewing','Interviewing witnesses and suspects','Justice and investigation'],
 ['procedural-justice','Procedural justice','Trust and conduct'],
 ['body-worn-video','Body-worn video','Trust and conduct'],
 ['use-of-force','Reducing police use of force','Trust and conduct'],
 ['police-wellbeing','Police officer and staff wellbeing','Workforce']
].map(([slug,name,group])=>({slug,name,group}));

export const evidenceTopic=path=>path.startsWith('/evidence/')?EVIDENCE_TOPICS.find(t=>t.slug===path.slice(10))||null:null;

// The catalogue search accepts 100 characters; cut at a word boundary.
const query=title=>{const t=String(title||'').replace(/\s+/g,' ').trim();if(t.length<=100)return t;const cut=t.slice(0,101),sp=cut.lastIndexOf(' ');return (sp>0?cut.slice(0,sp):t.slice(0,100)).replace(/[\s:;,.–—-]+$/,'');};
export const recordSearch=title=>'/research?'+new URLSearchParams({q:query(title),exact:'1'});

export function evidenceIndex(){
 const groups=[...new Set(EVIDENCE_TOPICS.map(t=>t.group))];
 return `<div class="evidence-index">${groups.map(g=>`<section><h2>${esc(g)}</h2><ul>${EVIDENCE_TOPICS.filter(t=>t.group===g).map(t=>`<li><a href="/evidence/${t.slug}">${esc(t.name)}</a></li>`).join('')}</ul></section>`).join('')}</div>
 <p class="small muted explore-foot">Each page is written from studies listed in this directory and links to every one it uses. A study that is not in the directory is not covered. ID-EBP does not grade studies or recommend tactics.</p>`;
}

export function evidenceArticle(data){
 const refs=data.references||[],number=new Map(refs.map((r,i)=>[r.id,i+1]));
 const cite=ids=>{const list=[...new Set(ids||[])].filter(id=>number.has(id)).sort((a,b)=>number.get(a)-number.get(b));return list.length?` <span class="evidence-cites">[${list.map(id=>`<a href="#study-${number.get(id)}" aria-label="Study ${number.get(id)}">${number.get(id)}</a>`).join(', ')}]</span>`:'';};
 const sentences=list=>list.map(s=>esc(s.text)+cite(s.ids)).join(' ');
 const byId=new Map(refs.map(r=>[r.id,r]));
 const checked=new Date(data.checked+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'});
 return `<div class="evidence-page"><div class="evidence-main">
 <section class="evidence-short" aria-labelledby="in-short"><h2 id="in-short">In short</h2><ul>${data.inShort.map(s=>`<li>${esc(s.text)}${cite(s.ids)}</li>`).join('')}</ul></section>
 <section><h2 id="findings">What the studies found</h2>${data.findings.map(f=>`<h3>${esc(f.heading)}</h3><p>${sentences(f.sentences)}</p>`).join('')}</section>
 <section><h2 id="limits">What is missing or uncertain</h2><ul>${data.limits.map(s=>`<li>${esc(s.text)}${cite(s.ids)}</li>`).join('')}</ul></section>
 <section><h2 id="questions">Questions to answer before using this evidence</h2><dl class="evidence-questions">${data.questions.map(q=>`<dt>${esc(q.question)}</dt><dd>${esc(q.why)}${cite(q.ids)}</dd>`).join('')}</dl></section>
 <section><h2 id="start-here">Studies to open first</h2>${data.keyStudies.filter(k=>byId.has(k.id)).map(k=>{const r=byId.get(k.id);return `<article class="explore-row"><p class="small muted">${esc([k.design,k.setting,r.year].filter(x=>x&&x!=='Not stated').join(' · '))}</p><h3>${ext(r.url,esc(r.title))}</h3><p>${esc(k.finding)}</p></article>`;}).join('')}</section>
 <section><h2 id="studies">Every study used on this page</h2><ol class="evidence-refs">${refs.map((r,i)=>`<li id="study-${i+1}">${ext(r.url,esc(r.title))} <span class="muted">${esc([r.authors,r.year,r.source].filter(Boolean).join(' · '))}</span> <a class="practice-record" href="${esc(recordSearch(r.title))}">Find it in the directory</a></li>`).join('')}</ol></section>
 </div><aside class="explore-side evidence-side"><h2>About this evidence</h2><p>${esc(data.evidenceBase)}</p>
 <p><a class="button button-outline" href="/research?${esc(new URLSearchParams({q:data.search}))}">Search for more studies</a></p>
 <h2>How this page was made</h2><p>An AI model wrote this page using only records in this directory: our summaries and, where we hold them, the publishers’ abstracts. A second AI check then compared every sentence with the studies it cites. Nobody at ID-EBP has read the full papers for this page, so open a study before you rely on it.</p><p>The research belongs to its authors. ID-EBP does not grade studies or recommend tactics.</p><p>Checked ${esc(checked)}. If you find a mistake, or know a study we should add, <a href="mailto:${TAP.email}">email us</a>.</p>
 <h2>Other topics</h2><ul class="evidence-others">${EVIDENCE_TOPICS.filter(t=>t.slug!==data.slug).map(t=>`<li><a href="/evidence/${t.slug}">${esc(t.name)}</a></li>`).join('')}</ul></aside></div>`;
}
