// A labelling batch marked 'failed' is cleared and handed out again by the next claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const sql = readFileSync(new URL('../../supabase/migrations/20261230110000_label_claim_clears_failed.sql', import.meta.url), 'utf8');

test('a failed batch is claimed again and other labels are kept', async () => {
  const db = new PGlite();
  await db.exec(`
    create schema staging; create schema private; create schema extensions;
    create table public.sources (slug text, research_languages text[]);
    create table public.research_records (id text primary key, title text, source text, publication text, kind text,
      access text, summary text, url text, tags text[], language text, source_slug text);
    create table staging.label_claims (record_id text primary key, agent text, claimed_at timestamptz not null default now());
    create table staging.label_suggestions (record_id text primary key, verifier_status text not null default 'unchecked');
    insert into public.research_records (id) values ('a'), ('b'), ('c');
    insert into staging.label_claims (record_id) values ('a'), ('b'), ('c');
    insert into staging.label_suggestions values ('a', 'passed'), ('b', 'failed'), ('c', 'unchecked');
  `);
  await db.exec(sql);
  const { rows } = await db.query(`select staging.label_claim('agent', 50) as claimed`);
  assert.deepEqual(rows[0].claimed.map(r => r.id), ['b']);
  const left = await db.query('select record_id from staging.label_suggestions order by 1');
  assert.deepEqual(left.rows.map(r => r.record_id), ['a', 'c']);
  await db.close();
});
