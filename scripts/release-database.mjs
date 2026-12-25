// Applies new SQL files from supabase/migrations to the live ID-EBP database after a merge to main.
// Order: confirmed off-site backup -> confirmed copy of every table named by the file -> apply -> record.
// Anything unconfirmed stops the release. Runbook: docs/database-releases.md.
//
// The repository and its Actions logs are public. Never print SQL, query results or full database
// errors here: they can contain row values. Print file names, SQLSTATE codes and confirmations only.
import {readdir,readFile,appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const PROJECT='hvwmystbqlocjixvwgfl';
// Newest file at switch-on. Everything up to here was released by hand, often under another number in
// the live history, so it must never be run by this script.
export const BASELINE='20261225232218';
const BACKUP='https://idebp-backup.ntracey.workers.dev';
const FILE=/^(\d{14})_([a-z0-9_]+)\.sql$/;
const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
export class ReleaseError extends Error{}
const stop=message=>{throw new ReleaseError(message);};

// Blanks comments, strings and dollar-quoted bodies. The bodies of DO blocks run straight away, so
// they are returned separately and checked for writes too.
export function readable(sql){
  let out='',i=0;const blocks=[];
  while(i<sql.length){
    const rest=sql.slice(i);let m;
    if(rest.startsWith('--')){const end=sql.indexOf('\n',i);i=end<0?sql.length:end;continue;}
    if(rest.startsWith('/*')){
      let depth=1;i+=2;
      while(i<sql.length&&depth){if(sql.startsWith('/*',i)){depth++;i+=2;}else if(sql.startsWith('*/',i)){depth--;i+=2;}else i++;}
      out+=' ';continue;
    }
    if(sql[i]==="'"){
      const escapes=/(^|[^a-z0-9_])e$/i.test(out);i++;
      while(i<sql.length){if(escapes&&sql[i]==='\\'){i+=2;continue;}if(sql[i]==="'"){if(sql[i+1]==="'"){i+=2;continue;}break;}i++;}
      i++;out+="''";continue;
    }
    if(sql[i]==='"'){const end=sql.indexOf('"',i+1);if(end<0)stop('has an unclosed quoted name');out+=sql.slice(i,end+1);i=end+1;continue;}
    if(sql[i]==='$'&&!/[a-z0-9_$]$/i.test(out)&&(m=/^\$([a-z_][a-z0-9_]*)?\$/i.exec(rest))){
      const end=sql.indexOf(m[0],i+m[0].length);if(end<0)stop('has an unclosed $$ block');
      const body=sql.slice(i+m[0].length,end),statement=out.slice(out.lastIndexOf(';')+1);
      if(/^\s*do\b/i.test(statement))blocks.push(readable(body).text);
      out+='$$';i=end+m[0].length;continue;
    }
    out+=sql[i++];
  }
  return{text:out,blocks};
}
const plain=sql=>String(sql??'').replace(/[\s;]+/g,'');
const table=name=>{const clean=name.replaceAll('"','').toLowerCase();return clean.includes('.')?clean:'public.'+clean;};
const NAME='((?:"[^"]+"|[a-z_][\\w$]*)(?:\\s*\\.\\s*(?:"[^"]+"|[a-z_][\\w$]*))?)';
const matches=(text,pattern)=>[...text.matchAll(new RegExp(pattern+NAME,'gi'))].map(m=>table(m[1].replace(/\s+/g,'')));

// Reads and checks one file. Throws unless it says what must be copied first.
export function inspect(file,sql){
  const name=FILE.exec(file);if(!name)stop(`${file}: the name must be a 14-digit number, then lower-case words, then .sql`);
  const fail=message=>stop(`${file}: ${message}`);
  const headers=[...sql.matchAll(/^-- snapshot:[ \t]*(.*?)[ \t]*$/gm)].map(m=>m[1]);
  if(headers.length!==1)fail('add one line, "-- snapshot: schema.table, schema.table" or "-- snapshot: none (reason)"');
  let tables=[];
  if(!/^none \(.{10,}\)$/.test(headers[0])){
    tables=headers[0].split(',').map(x=>x.trim());
    if(tables.some(t=>!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(t)))fail('the snapshot line must list tables as schema.table, or say "none (reason)"');
  }
  let read;try{read=readable(sql);}catch(error){fail(error.message);}
  const statements=read.text.split(';').map(s=>s.trim()).filter(Boolean);
  if(!statements.length)fail('contains no SQL');
  if(statements.some(s=>/^(begin|start\s+transaction|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/i.test(s)))fail('remove begin/commit/rollback; each file already runs as one transaction');
  if(statements.some(s=>/^do\b(?!(\s+language\s+\S+)?\s*\$)/i.test(s)))fail('write DO blocks with $$ so their contents can be checked');
  if(statements.some(s=>/^(truncate|drop\s+table)\b[^(]*,/i.test(s)))fail('truncate or drop one table per statement');
  if(statements.some(s=>/\bconcurrently\b/i.test(s)||/^(vacuum|alter\s+system|(create|drop)\s+database|reindex)\b/i.test(s)))fail('contains a command that cannot be undone as one unit');
  const run=[read.text,...read.blocks].join('\n;\n');
  const made=new Set(matches(run,'\\bcreate\\s+(?:unlogged\\s+)?table\\s+(?!if\\s+not\\s+exists)'));
  const touched=new Set([
    ...matches(run,'\\binsert\\s+into\\s+'),...matches(run,'\\bdelete\\s+from\\s+(?:only\\s+)?'),...matches(run,'\\bmerge\\s+into\\s+(?:only\\s+)?'),
    ...matches(run,'\\btruncate\\s+(?:table\\s+)?(?:only\\s+)?'),...matches(run,'\\bdrop\\s+table\\s+(?:if\\s+exists\\s+)?'),
    ...matches(run,'\\balter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?'),
    ...matches(run,'(?<!\\bon\\s)(?<!\\bfor\\s)(?<!\\bor\\s)(?<!\\bbefore\\s)(?<!\\bafter\\s)(?<!\\bdo\\s)(?<!\\bno\\s+key\\s)\\bupdate\\s+(?:only\\s+)?(?!on\\b|set\\b|of\\b|or\\b)')]);
  const missing=[...touched].filter(t=>!made.has(t)&&!tables.includes(t));
  if(missing.length)fail(`changes ${missing.join(', ')} but the snapshot line does not list ${missing.length>1?'them':'it'}`);
  return{file,version:name[1],name:name[2],tables,sql};
}

export async function newFiles(folder){
  const files=(await readdir(folder)).filter(f=>f.endsWith('.sql')&&f.slice(0,14)>BASELINE).sort();
  const items=[];for(const file of files)items.push(inspect(file,await readFile(new URL(file,folder),'utf8')));
  for(const key of ['version','name'])if(new Set(items.map(i=>i[key])).size!==items.length)stop(`Two new files share the same ${key==='name'?'name':'number'}`);
  return items;
}

// `query(sql)` returns rows and throws {code,uncertain}. `backup.start(reason)` and `backup.status(id)` call the backup service.
export async function release({items,query,backup,log=()=>{},wait=ms=>new Promise(r=>setTimeout(r,ms)),label='merge',tries=90}){
  const ask=async(what,sql)=>{try{return await query(sql);}catch(error){return stop(`${what} failed (${error.code||'no answer'}).`);}};
  const history=await ask('Reading the live history',"select version,name,array_to_string(statements,';') as sql from supabase_migrations.schema_migrations");
  const pending=items.filter(item=>{
    const live=history.find(h=>h.version===item.version||h.name===item.name);
    if(live&&live.name!==item.name)stop(`${item.file}: number ${item.version} is already used live by another update. Renumber the file. Nothing was applied.`);
    // Released by hand under another number: skip only if the SQL is the same.
    if(live&&live.version!==item.version&&plain(live.sql)!==plain(item.sql))stop(`${item.file}: the name is already used live by update ${live.version} with different SQL. Rename the file. Nothing was applied.`);
    if(live)log(`${item.file}: already live, skipped.`);
    return !live;
  });
  if(items.length&&!pending.length){log('Nothing new to apply.');return{applied:[]};}

  // 1. Off-site backup, confirmed.
  const {id}=await backup.start(`Before database release: ${label}`);
  if(!id)stop('The backup service did not accept the request. Nothing was applied.');
  let done;
  for(let n=0;n<tries&&!done;n++){
    await wait(20000);
    const s=await backup.status(id).catch(()=>null);
    if(s?.status==='failed')stop('The off-site backup failed. Nothing was applied.');
    if(s?.status==='done')done=s;
  }
  if(!done)stop('The off-site backup was not confirmed in time. Nothing was applied.');
  if(done.id!==id||done.ok!==true||done.verified!==true||done.low_counts?.length!==0||done.incomplete?.length!==0)stop('The off-site backup finished with warnings. Nothing was applied.');
  log(`BACKUP OK: ${done.research_records} research records, ${done.sources} sources, ${done.tables} tables, verified ${done.created_at}.`);
  if(!pending.length){log('Rehearsal complete: connection and backup work. No database change was made.');return{applied:[]};}

  // 2. Each file in number order. The first problem stops the rest.
  const applied=[];
  for(const item of pending){
    const left=()=>`${applied.length} of ${pending.length} files applied.`;
    if(item.tables.length){
      const rows=await ask(`${item.file}: the table copy`,`select snapshot_id,source_table,confirmation from private.snapshot_before_change(array[${item.tables.map(literal)}]::text[],${literal('Before '+item.file)})`).catch(e=>stop(`${e.message} File not applied. ${left()}`));
      if(rows.length!==item.tables.length||rows.some(r=>!/^SNAPSHOT OK #\d+/.test(r.confirmation)))stop(`${item.file}: the table copy was not confirmed. File not applied. ${left()}`);
      for(const row of rows){
        const [check]=await ask(`${item.file}: checking the table copy`,`select private.verify_snapshot(${Number(row.snapshot_id)}) as result`);
        if(!check?.result?.startsWith('VERIFIED'))stop(`${item.file}: the table copy did not match when re-read. File not applied. ${left()}`);
        log(row.confirmation);
      }
    }else log(`${item.file}: no table copy needed (see the file); covered by the off-site backup.`);
    // The history row is written in the same transaction, so a file is either applied and recorded or neither.
    const text=`begin;\nset local lock_timeout='15s';\ninsert into supabase_migrations.schema_migrations(version,name,statements) values(${literal(item.version)},${literal(item.name)},array[${literal(item.sql)}]);\n${item.sql}\n;\ncommit;`;
    let failure;try{await query(text);}catch(error){failure=error;}
    const recorded=async()=>(await query(`select 1 from supabase_migrations.schema_migrations where version=${literal(item.version)} and name=${literal(item.name)}`)).length===1;
    let ok=false;
    // A dropped connection may still finish on the server, so look for the history row for ten minutes.
    for(let n=0;n<(failure?.uncertain?30:3)&&!ok;n++){if(n)await wait(20000);ok=await recorded().catch(()=>false);if(failure&&!failure.uncertain)break;}
    if(!ok)stop(failure&&!failure.uncertain?`${item.file}: refused by the database (${failure.code||'unknown error'}) and undone in full. ${left()}`:`${item.file}: could not confirm that it was applied. Check the live history before running this again. ${left()}`);
    applied.push(item.file);log(`APPLIED ${item.file}`);
  }
  return{applied};
}

export function liveQuery(token,request=fetch){
  return async query=>{
    let response,body;
    try{
      response=await request(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`,{method:'POST',signal:AbortSignal.timeout(900000),
        headers:{Authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({query,disable_statement_timeout:true})});
      body=await response.json().catch(()=>null);
    }catch{throw Object.assign(new Error('no answer'),{uncertain:true});}
    if(response.ok&&Array.isArray(body))return body;
    const state=/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/.exec(body?.message||'')?.[1];
    // Only a SQLSTATE or a refusal before the query ran proves that nothing was applied.
    throw Object.assign(new Error('query failed'),{code:state?`SQLSTATE ${state}`:`HTTP ${response.status}`,uncertain:!state&&![400,401,403,404,429].includes(response.status)});
  };
}
export function liveBackup(token,request=fetch){
  const headers={Authorization:`Bearer ${token}`,'content-type':'application/json'},signal=()=>AbortSignal.timeout(30000);
  return{
    start:async reason=>{const r=await request(BACKUP+'/run',{method:'POST',headers,signal:signal(),body:JSON.stringify({reason})}).catch(()=>null);return r?.status===202?r.json():{};},
    status:async id=>(await request(`${BACKUP}/status?id=${encodeURIComponent(id)}`,{headers,signal:signal()})).json()
  };
}

async function main(){
  const lines=[],log=line=>{console.log(line);lines.push(line);};let failed=false;
  try{
    const items=await newFiles(new URL('../supabase/migrations/',import.meta.url));
    if(process.argv.includes('--check')){log(`${items.length} new database file(s) are ready for release.`);return;}
    const token=process.env.SUPABASE_RELEASE_TOKEN;
    if(!token)stop('SUPABASE_RELEASE_TOKEN is not set in the live-database environment. Nothing was applied.');
    if(!token.startsWith('sbp_fc'))stop('The release key must be limited to the ID-EBP project (it should start with sbp_fc). Nothing was applied.');
    const query=liveQuery(token);
    const [secret]=await query("select decrypted_secret as value from vault.decrypted_secrets where name='backup_run_token'").catch(e=>stop(`Could not reach the database (${e.code||'no answer'}). Nothing was applied.`));
    if(!secret?.value)stop('The backup key was not found. Nothing was applied.');
    if(process.env.GITHUB_ACTIONS)console.log(`::add-mask::${secret.value}`);
    await release({items,query,backup:liveBackup(secret.value),log,label:(process.env.GITHUB_SHA||'manual run').slice(0,12)});
  }catch(error){failed=true;log(`STOPPED: ${error instanceof ReleaseError?error.message:'unexpected problem in the release script.'}`);}
  finally{
    if(process.env.RELEASE_REPORT)await appendFile(process.env.RELEASE_REPORT,`**Database release: ${failed?'stopped':'finished'}**\n\n${lines.map(l=>'- '+l).join('\n')}\n`);
    if(failed)process.exitCode=1;
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
