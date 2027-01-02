import test from 'node:test';
import assert from 'node:assert/strict';
import {handleResearch,refreshSavedSearches,SAVED_SEARCHES} from '../backend/research.mjs';

const store=()=>{const kept=new Map();return {kept,get:async k=>kept.has(k)?JSON.parse(kept.get(k).value):null,put:async(k,value,o)=>{kept.set(k,{value,...o});},list:async({prefix})=>({keys:[...kept].filter(([k])=>k.startsWith(prefix)).map(([name,v])=>({name,metadata:v.metadata}))})};};
const AI={run:async()=>({data:[Array(1024).fill(0.1)]})};

test('common searches are refreshed on schedule and then served without a database read',async()=>{
 const original=global.fetch,saved=store(),env={SAVED_SEARCHES:saved,AI},now=1790000000000;let calls=0,fail=false;
 global.fetch=async()=>{calls++;return fail?new Response('bad',{status:500}):Response.json({results:[{id:'a'}],total:1,semanticAvailable:true});};
 const search=q=>handleResearch(new Request('https://www.id-ebp.org/api/research?'+q),{},env);
 try{
  let done=0;
  for(let i=0;i<SAVED_SEARCHES.length;i++){const r=await refreshSavedSearches(env,{now:now+i*300000});done+=r.saved;if(!r.due)break;}
  assert.equal(done,SAVED_SEARCHES.length);assert.equal(saved.kept.size,SAVED_SEARCHES.length);
  calls=0;fail=true;
  const reply=await search('q=%20Police%20');assert.equal(reply.status,200);
  const data=await reply.json();assert.equal(data.total,1);assert.equal(data.semanticAvailable,true);assert.ok(data.interpretation);assert.equal(calls,0);
  // Anything other than the plain first page of a listed search goes to the database.
  for(const q of ['q=police&page=2','q=police&exact=1','q=%22police%22','q=police&studyType=evaluation','q=police&yearFrom=2020','q=police&tag=x','q=police&source=aic','q=an+unlisted+search'])assert.equal((await search(q)).status,503,q);
  // A failed refresh keeps the old copy, which lasts three days.
  const later=await refreshSavedSearches(env,{now:now+2*86400000});assert.equal(later.saved,0);assert.equal(later.failed,2);
  assert.equal((await search('q=police')).status,200);
  // A store that cannot be read falls back to a live search.
  fail=false;calls=0;saved.get=async()=>{throw Error('down');};assert.equal((await search('q=police')).status,200);assert.equal(calls,1);
 }finally{global.fetch=original;}
});

test('results without the meaning search are never saved',async()=>{
 const original=global.fetch,saved=store();global.fetch=async()=>Response.json({results:[{id:'a'}],total:1,semanticAvailable:false});
 try{assert.equal((await refreshSavedSearches({SAVED_SEARCHES:saved,AI})).failed,2);assert.equal(saved.kept.size,0);}finally{global.fetch=original;}
});
