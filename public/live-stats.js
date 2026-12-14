// Small, testable helpers for public homepage catalogue totals.
export function publishedCoverage(publicDirectory){
 const profiles=Object.values(publicDirectory||{}).map(item=>item?.profile).filter(profile=>profile&&typeof profile==='object');
 return {sources:profiles.length,countries:new Set(profiles.map(profile=>profile.country).filter(Boolean)).size};
}
export function catalogueTotal(payload){
 const value=payload?.total;
 if(value===null||value===undefined||value==='')return null;
 const n=Number(value);
 return Number.isSafeInteger(n)&&n>=0?n:null;
}
export function liveStatsState(sourceCheckedAt,researchCheckedAt,now=Date.now()){
 const checked=Math.min(sourceCheckedAt||0,researchCheckedAt||0);
 if(!checked)return 'checking';
 return now-checked<150000?'live':'delayed';
}
// Copy that quotes catalogue totals marks the number with data-live-stat="<key>"
// (total, sources, publishedSources, countries, languages). data-live-format="over"
// rounds down to "more than 29,000"; otherwise the exact number is shown.
// The element's own text is the fallback until the live figures arrive.
export function liveStatText(value,format='exact',locale='en-GB'){
 if(value===null||value===undefined||value==='')return null;
 const n=Number(value);
 if(!Number.isSafeInteger(n)||n<0)return null;
 if(format==='over'){
  const step=n>=10000?1000:n>=1000?100:10;
  const floor=Math.floor(n/step)*step;
  return 'more than '+(floor===n&&n>0?floor-step:floor).toLocaleString(locale);
 }
 return n.toLocaleString(locale);
}
export function applyLiveStats(stats,root=globalThis.document){
 if(!stats||!root?.querySelectorAll)return 0;
 let changed=0;
 for(const element of root.querySelectorAll('[data-live-stat]')){
  const text=liveStatText(stats[element.dataset.liveStat],element.dataset.liveFormat);
  if(text===null)continue;
  if(element.textContent!==text)element.textContent=text;
  changed++;
 }
 return changed;
}
