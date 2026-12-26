import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '../helpers/database.mjs';

test('the search warm-up reads the search data, most important last, and visitors cannot run it',async t=>{
 const db=new PGlite();await db.waitReady;t.after(()=>db.close());
 // pg_prewarm and pg_cron are not in the test database, so they are replaced with recorders.
 await db.exec(`create role anon nologin;create role authenticated nologin;create schema private;create schema extensions;
  create table public.research_records(id text primary key,title text);
  create index research_records_title_id_idx on public.research_records(title,id);
  create index unrelated_idx on public.research_records(title);
  create table public.research_search_documents(record_id text primary key,embedding text);
  create index research_embeddings_idx on public.research_search_documents(embedding);
  create table public.reads(n int generated always as identity,rel text,mode text);
  create function extensions.pg_prewarm(regclass,text default 'buffer') returns bigint language sql as $$insert into public.reads(rel,mode) values($1::text,$2);select 128::bigint$$;`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261226030000_warm_research_search.sql',import.meta.url),'utf8'));
 assert.equal((await db.query('select private.warm_research_search() mb')).rows[0].mb,6);
 const reads=(await db.query('select * from public.reads order by n')).rows;
 assert.match(reads[0].rel,/pg_toast/);
 assert.deepEqual(reads.slice(1).map(r=>r.rel.replace('public.','')),['research_records_pkey','research_records_title_id_idx','research_search_documents_pkey','research_embeddings_idx','research_search_documents']);
 assert.ok(reads.every(r=>r.mode==='read'));
 for(const role of ['anon','authenticated'])
  assert.equal((await db.query(`select has_function_privilege('${role}','private.warm_research_search()','execute') ok`)).rows[0].ok,false);
});
