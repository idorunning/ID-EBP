// Titles of research the directory lists from one source, each linking to the
// original. Titles and authors only: no abstracts or summaries. Shared by the
// server-rendered source page and the browser.
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COPY={
 en:{heading:'Research listed from this source',showing:'Showing {shown} of {total}.',all:'Search all of this research'},
 fr:{heading:'Recherches répertoriées pour cette source',showing:'{shown} sur {total} affichées.',all:'Rechercher dans toutes ces recherches'},
 es:{heading:'Investigaciones registradas de esta fuente',showing:'Se muestran {shown} de {total}.',all:'Buscar en todas estas investigaciones'}
};
const web=url=>/^https?:\/\//i.test(String(url||''))?String(url):'';
// Fills the placeholder on a source page once the browser has drawn it. If the
// catalogue cannot be reached the section stays hidden.
export async function bindSourceResearch(root,lang='en',request=fetch){
 const host=root.querySelector('[data-source-research]');
 if(!host)return;
 const slug=host.dataset.sourceResearch;
 try{
  const reply=await request('/api/research?source='+encodeURIComponent(slug));
  if(!reply.ok)return;
  const html=sourceResearchMarkup(slug,await reply.json(),lang);
  if(html&&host.isConnected){host.innerHTML=html;host.hidden=false;}
 }catch{/* the rest of the page still works */}
}
export function sourceResearchMarkup(slug,data,lang='en'){
 const c=COPY[lang]||COPY.en,items=(data?.items||data?.results||[]).filter(r=>r&&r.title&&web(r.url)).slice(0,10);
 if(!items.length)return '';
 const count=n=>Number(n).toLocaleString(lang==='en'?'en-GB':lang),total=Math.max(Number(data.total)||0,items.length);
 return `<h2>${esc(c.heading)}</h2><p class="small muted">${esc(c.showing.replace('{shown}',count(items.length)).replace('{total}',count(total)))}</p><ul class="publication-links">${items.map(r=>{
  const translated=(lang!=='en'&&r.title_translations?.[lang])||r.title_en;
  return `<li><a href="${esc(web(r.url))}" target="_blank" rel="noopener noreferrer"${!translated&&r.language&&r.language!=='en'?` lang="${esc(r.language)}"`:''}>${esc(translated||r.title)}</a>${r.authors?`<small>${esc(r.authors)}</small>`:''}</li>`;
 }).join('')}</ul><p><a href="/research?source=${encodeURIComponent(slug)}">${esc(c.all)}</a></p>`;
}
