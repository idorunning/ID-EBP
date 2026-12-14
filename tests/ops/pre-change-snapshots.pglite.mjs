import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
// Usage (from repo root): node tests/ops/pre-change-snapshots.pglite.mjs
const db=new PGlite();
await db.exec(`create schema private; create role anon; create role authenticated; create role service_role;
create table public.sources(id uuid primary key default gen_random_uuid(), slug text, name text);
create table public.research_records(id text primary key, title text, search_vector tsvector);
insert into public.sources(slug,name) select 's'||g,'n'||g from generate_series(1,40) g;
insert into public.research_records(id,title,search_vector) select 'R'||g,'t'||g,to_tsvector('x') from generate_series(1,700) g;`);
for(const f of ['20261116100605_database_safety_catch.sql','20261116102848_safety_catch_null_approval_fix.sql','20261214043000_pre_change_snapshots.sql'])
  await db.exec(fs.readFileSync('supabase/migrations/'+f,'utf8'));
let fails=0;
const t=async(name,sql,expectFail)=>{try{await db.exec('begin;'+sql+';commit;');console.log(expectFail?'FAIL':'ok  ',name);if(expectFail)fails++;}catch(e){await db.exec('rollback');console.log(expectFail?'ok  ':'FAIL',name,'-',e.message.slice(0,140));if(!expectFail)fails++;}};
await t('small update needs no snapshot',`update public.research_records set title='a' where id in (select 'R'||g from generate_series(1,100) g)`);
await t('approved bulk update without snapshot blocked',`select private.allow_bulk_change('bulk title fix test'); update public.research_records set title='b'`,true);
await t('short reason refused',`select * from private.snapshot_before_change(array['public.research_records'],'short')`,true);
await t('unknown table refused',`select * from private.snapshot_before_change(array['public.nope'],'a proper reason here')`,true);
const r=await db.query(`select * from private.snapshot_before_change(array['public.research_records','public.sources'],'before bulk title fix test')`);
console.log(r.rows.map(x=>x.confirmation).join('\n'));
if(r.rows.length!==2||r.rows[0].row_count!=700||r.rows[1].row_count!=40){console.log('FAIL snapshot rows');fails++;}
await t('approved bulk update with snapshot allowed',`select private.allow_bulk_change('bulk title fix test'); update public.research_records set title='b'`);
const v=await db.query(`select private.verify_snapshot(1) v`); console.log(v.rows[0].v); if(!v.rows[0].v.startsWith('VERIFIED')){fails++;}
const back=await db.query(`select count(*) n from ${r.rows[0].snapshot_table} where title<>'b'`); if(back.rows[0].n!=700){console.log('FAIL snapshot holds pre-change rows');fails++;} else console.log('ok   snapshot holds pre-change rows');
await t('partial snapshot with filter',`select * from private.snapshot_before_change(array['public.research_records'],'only five rows please','id in (''R1'',''R2'',''R3'',''R4'',''R5'')')`);
const p=await db.query(`select row_count from private.change_snapshots order by id desc limit 1`); if(p.rows[0].row_count!=5){console.log('FAIL filter');fails++;} else console.log('ok   filtered snapshot has 5 rows');
await t('anon cannot snapshot',`set local role anon; select * from private.snapshot_before_change(array['public.sources'],'sneaky attempt here')`,true);
await t('anon cannot read snapshots log',`set local role anon; select * from private.change_snapshots`,true);
await db.exec(`update private.change_snapshots set keep_until=now()-interval '1 day', taken_at=now()-interval '2 days'`);
const d=await db.query(`select private.drop_expired_snapshots() n`); console.log('dropped',d.rows[0].n); if(d.rows[0].n!=3)fails++;
await t('old snapshot no longer counts',`select private.allow_bulk_change('bulk title fix test'); update public.research_records set title='c'`,true);
console.log(fails?`${fails} FAILED`:'all passed'); process.exit(fails?1:0);
