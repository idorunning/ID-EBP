import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleFetch, handleScheduled, runWorkflow } from '../../ops/backup-worker/backup.js';

const worker = { scheduled: handleScheduled, fetch: handleFetch };

// Workers runtime pieces that Node lacks.
globalThis.crypto.DigestStream ??= class {
  constructor() {
    const h = createHash('sha256'); let done;
    this.digest = new Promise((r) => { done = r; });
    return Object.assign(new WritableStream({ write: (c) => { h.update(c); }, close: () => done(h.digest().buffer) }), { digest: this.digest });
  }
};
globalThis.FixedLengthStream ??= class extends TransformStream { constructor() { super(); } };

function fakeR2() {
  const store = new Map();
  const bytes = async (v) => {
    if (typeof v === 'string') return new TextEncoder().encode(v);
    if (v instanceof ReadableStream) { const parts = []; for await (const c of v) parts.push(c); return new Uint8Array(Buffer.concat(parts)); }
    return new Uint8Array(v);
  };
  const obj = (k) => { const b = store.get(k).data; return { size: b.byteLength, body: new Blob([b]).stream(), json: async () => JSON.parse(Buffer.from(b)), arrayBuffer: async () => b.buffer }; };
  return {
    store,
    put: async (k, v, meta) => { store.set(k, { data: await bytes(v), meta }); },
    get: async (k) => (store.has(k) ? obj(k) : null),
    delete: async (k) => { store.delete(k); },
    list: async (o = {}) => ({ objects: [...store.keys()].filter((k) => k.startsWith(o.prefix ?? '')).map((key) => ({ key })) }),
    createMultipartUpload: async (key, meta) => {
      const parts = new Map(), sizes = [];
      return {
        uploadPart: async (n, data) => { parts.set(n, new Uint8Array(data)); sizes.push(data.byteLength); return { partNumber: n, etag: `p${n}` }; },
        complete: async (list) => {
          const nonLast = sizes.slice(0, -1);
          assert.ok(nonLast.every((s) => s === nonLast[0]), 'R2 needs equal part sizes');
          store.set(key, { data: new Uint8Array(Buffer.concat(list.map((p) => parts.get(p.partNumber)))), meta }); return { etag: 'x' };
        },
        abort: async () => {},
      };
    },
  };
}

function fakeExport(data) {
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body); calls.push(body);
    if (body.op === 'counts') return Response.json({ counts: Object.fromEntries(Object.entries(data).map(([t, r]) => [t, r.length])) });
    if (body.op === 'schema') return Response.json({ schemas: ['public'], ddl: 'create table public.sources (id int primary key);' });
    if (body.op === 'tables') return Response.json({ tables: Object.keys(data).map((table) => ({ table, columns: [{ name: 'id', type: 'text' }, { name: 'note', type: 'text' }], key: ['id'] })) });
    const rows = data[body.table], start = body.after ? rows.findIndex((r) => String(r.id) === body.after[0]) + 1 : 0;
    const page = rows.slice(start, start + body.limit);
    const lines = page.map((r) => JSON.stringify({ kind: 'row', t: body.table, r }));
    lines.push(JSON.stringify({ kind: 'page', table: body.table, n: page.length, next: page.length === body.limit ? [String(page.at(-1).id)] : null }));
    return new Response(lines.join('\n') + '\n');
  };
  return calls;
}

const keys = () => generateKeyPairSync('rsa', { modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

// Random-ish text so gzip output spans several 4 MB frames and 16 MB parts.
const noise = () => randomBytes(450).toString('base64');

test('nightly run streams a verified idebp-backup-v2 file that decrypt-backup.py opens with either key', async () => {
  const nathan = keys(), second = keys();
  const data = { 'public.sources': Array.from({ length: 140 }, (_, i) => ({ id: String(i).padStart(4, '0'), note: 's' })),
    'public.research_records': Array.from({ length: 50000 }, (_, i) => ({ id: `R${String(i).padStart(6, '0')}`, note: noise() })) };
  const calls = fakeExport(data);
  const r2 = fakeR2(), mail = [];
  const env = { EXPORT_TOKEN: 'x'.repeat(40), PUBLIC_KEY: nathan.publicKey, EXTRA_PUBLIC_KEY: second.publicKey,
    EMAIL: { send: async (m) => mail.push(m) }, BACKUPS: r2 };
  // 2026-12-06 is a Sunday: the run also makes a weekly copy.
  await worker.scheduled({ scheduledTime: Date.parse('2026-12-06T02:23:00Z') }, env);

  assert.equal(mail.length, 2, mail.map((x) => x.subject + ' ' + x.text).join(' | '));
  assert.equal(mail[1].subject, 'ID-EBP landmark: 50,000 research records');
  assert.match(mail[0].subject, /^ID-EBP backup OK: nightly backup 2026-12-06, 50,000 records/);
  const m = JSON.parse(Buffer.from(r2.store.get('latest.json').data));
  assert.deepEqual(m.counts, { 'public.sources': 140, 'public.research_records': 50000 });
  assert.deepEqual(m.incomplete, []); assert.equal(m.key_fingerprints.length, 2);
  assert.deepEqual(m.copies, ['weekly/2026-12-06.idebp.enc']);
  assert.ok(m.frames > 2, `expected several frames, got ${m.frames}`);
  assert.ok(m.encrypted_bytes > 16 * 1024 * 1024, 'expected a multipart upload');
  assert.ok(calls.some((c) => c.op === 'counts') && calls.some((c) => c.op === 'schema'));
  const blob = r2.store.get('daily/2026-12-06.idebp.enc').data;
  assert.equal(createHash('sha256').update(blob).digest('hex'), m.sha256);
  assert.deepEqual(r2.store.get('weekly/2026-12-06.idebp.enc').data, blob);
  assert.ok(!r2.store.has('locks/running.json'));

  const dir = mkdtempSync(join(tmpdir(), 'idebp-bk-'));
  writeFileSync(join(dir, 'b.enc'), blob);
  for (const [name, k] of [['nathan', nathan], ['second', second]]) {
    writeFileSync(join(dir, `${name}.pem`), k.privateKey);
    execFileSync('python3', ['ops/backup-worker/decrypt-backup.py', join(dir, `${name}.pem`), join(dir, 'b.enc'), join(dir, `${name}.jsonl`)]);
    const lines = readFileSync(join(dir, `${name}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines[0].kind, 'header'); assert.equal(lines[1].kind, 'schema'); assert.equal(lines.at(-1).kind, 'footer');
    assert.equal(lines.filter((l) => l.kind === 'row').length, 50140);
  }
  // A truncated file is refused.
  writeFileSync(join(dir, 'cut.enc'), blob.subarray(0, blob.byteLength - 100));
  assert.throws(() => execFileSync('python3', ['ops/backup-worker/decrypt-backup.py', join(dir, 'nathan.pem'), join(dir, 'cut.enc'), join(dir, 'cut.jsonl')], { stdio: 'pipe' }));
});

test('a shortfall against live counts is reported as a warning', async () => {
  const data = { 'public.sources': Array.from({ length: 140 }, (_, i) => ({ id: String(i).padStart(4, '0') })),
    'public.research_records': Array.from({ length: 20000 }, (_, i) => ({ id: `R${String(i).padStart(6, '0')}` })) };
  fakeExport(data);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    const body = JSON.parse(init.body);
    if (body.op === 'counts') return Response.json({ counts: { 'public.sources': 140, 'public.research_records': 30000 } });
    return realFetch(u, init);
  };
  const r2 = fakeR2(), mail = [];
  const env = { EXPORT_TOKEN: 'x'.repeat(40), PUBLIC_KEY: keys().publicKey, EMAIL: { send: async (m) => mail.push(m) }, BACKUPS: r2 };
  await worker.scheduled({ scheduledTime: Date.parse('2026-12-08T02:23:00Z') }, env);
  assert.match(mail[0].subject, /WARNING/);
  assert.match(mail[0].text, /exported 20000 of 30000/);
});

test('on-demand /run needs the token and a reason', async () => {
  const data = { 'public.sources': Array.from({ length: 140 }, (_, i) => ({ id: String(i).padStart(4, '0') })),
    'public.research_records': Array.from({ length: 17100 }, (_, i) => ({ id: `R${String(i).padStart(6, '0')}` })) };
  fakeExport(data);
  const r2 = fakeR2(), mail = [];
  const env = { EXPORT_TOKEN: 'x'.repeat(40), RUN_TOKEN: 't'.repeat(48), PUBLIC_KEY: keys().publicKey, EMAIL: { send: async (m) => mail.push(m) }, BACKUPS: r2 };
  const call = (auth, body) => worker.fetch(new Request('https://w/run', { method: 'POST', headers: auth ? { authorization: `Bearer ${auth}` } : {}, body: JSON.stringify(body) }), env);
  assert.equal((await call(null, { reason: 'before bulk update' })).status, 403);
  assert.equal((await call('t'.repeat(47) + 'u', { reason: 'before bulk update' })).status, 403);
  assert.equal((await call('t'.repeat(48), { reason: 'short' })).status, 400);
  const res = await call('t'.repeat(48), { reason: 'before bulk update of titles' });
  assert.equal(res.status, 202);
  const { id } = await res.json();
  const status = async () => (await worker.fetch(new Request(`https://w/status?id=${id}`, { headers: { authorization: `Bearer ${'t'.repeat(48)}` } }), env)).json();
  assert.equal((await status()).status, 'queued');
  await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() }, env);
  const out = await status();
  assert.equal(out.status, 'done'); assert.equal(out.ok, true); assert.equal(out.research_records, 17100); assert.match(out.key, /^ondemand\//);
  assert.match(mail[0].subject, /on-demand/);
  assert.equal(r2.store.get(out.key).meta.customMetadata.reason, 'before bulk update of titles');
  assert.ok(![...r2.store.keys()].some((k) => k.startsWith('requests/') || k.startsWith('locks/')));
  // Nothing queued: the minute cron does nothing.
  await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() }, env);
  assert.equal(mail.length, 1);
});

// ---- v4: runs as Workflow instances, watched by the every-minute cron ----

// A stand-in for the Workflow binding. create() records the instance; run(id) executes it the way the
// Workflows engine does (steps with retries); setStatus() simulates an instance the engine stopped.
function fakeWorkflow(env) {
  const instances = new Map();
  const step = { do: async (name, opts, fn) => {
    if (typeof opts === 'function') { fn = opts; opts = {}; }
    const tries = 1 + (opts.retries?.limit ?? 0);
    for (let n = 1; ; n++) { try { return await fn(); } catch (e) { if (n >= tries) throw e; } }
  } };
  return {
    instances,
    create: async ({ id, params }) => { if (instances.has(id)) throw new Error('instance already exists'); instances.set(id, { params, status: 'queued' }); return { id }; },
    get: async (id) => { const i = instances.get(id); if (!i) throw new Error('instance not found'); return { id, status: async () => ({ status: i.status, error: i.error }) }; },
    run: async (id) => { const i = instances.get(id); i.status = 'running'; i.output = await runWorkflow(env, { payload: i.params, instanceId: id }, step); i.status = 'complete'; return i.output; },
    setStatus: (id, status, error) => { const i = instances.get(id); i.status = status; i.error = error ? { message: error } : undefined; },
  };
}

function wfEnv(rows = 17100) {
  fakeExport({ 'public.sources': Array.from({ length: 140 }, (_, i) => ({ id: String(i).padStart(4, '0') })),
    'public.research_records': Array.from({ length: rows }, (_, i) => ({ id: `R${String(i).padStart(6, '0')}` })) });
  const mail = [];
  const env = { EXPORT_TOKEN: 'x'.repeat(40), RUN_TOKEN: 't'.repeat(48), PUBLIC_KEY: keys().publicKey, EMAIL: { send: async (m) => mail.push(m) }, BACKUPS: fakeR2() };
  env.BACKUP_WF = fakeWorkflow(env);
  const auth = { authorization: `Bearer ${'t'.repeat(48)}` };
  const queue = async (reason = 'before bulk update of titles') => (await (await worker.fetch(new Request('https://w/run', { method: 'POST', headers: auth, body: JSON.stringify({ reason }) }), env)).json()).id;
  const status = async (id) => (await worker.fetch(new Request(`https://w/status?id=${id}`, { headers: auth }), env)).json();
  const minute = (at = '2026-12-26T04:01:00Z') => worker.scheduled({ cron: '* * * * *', scheduledTime: Date.parse(at) }, env);
  const keysUnder = (p) => [...env.BACKUPS.store.keys()].filter((k) => k.startsWith(p));
  return { env, mail, queue, status, minute, keysUnder, wf: env.BACKUP_WF };
}

test('on-demand backup runs as a Workflow instance and reports done', async () => {
  const { mail, queue, status, minute, keysUnder, wf } = wfEnv();
  const id = await queue();
  await minute();
  const instance = `ondemand-${id}`;
  assert.ok(wf.instances.has(instance));
  assert.equal((await status(id)).status, 'running');
  assert.deepEqual(keysUnder('runs/'), [`runs/${instance}.json`]);
  // A second request waits while the first runs.
  const id2 = await queue('second request before a change');
  await minute('2026-12-26T04:02:00Z');
  assert.equal((await status(id2)).status, 'queued');
  assert.deepEqual(await wf.run(instance), { ok: true, key: (await status(id)).key });
  const out = await status(id);
  assert.equal(out.status, 'done'); assert.equal(out.ok, true); assert.equal(out.verified, true); assert.equal(out.research_records, 17100);
  assert.deepEqual(keysUnder('runs/'), []);
  assert.match(mail[0].subject, /^ID-EBP backup OK: on-demand backup/);
  await minute('2026-12-26T04:03:00Z');
  assert.ok(wf.instances.has(`ondemand-${id2}`));
});

test('a run the engine stops before it reports still raises a FAILED alert and a failed result', async () => {
  const { mail, queue, status, minute, keysUnder, wf } = wfEnv();
  const id = await queue();
  await minute();
  wf.setStatus(`ondemand-${id}`, 'errored', 'exceeded wall time');
  await minute('2026-12-26T04:20:00Z');
  const out = await status(id);
  assert.equal(out.status, 'failed'); assert.equal(out.ok, false); assert.match(out.error, /exceeded wall time/);
  assert.equal(mail.length, 1); assert.equal(mail[0].subject, 'ID-EBP backup FAILED');
  assert.match(mail[0].text, /stopped \(errored\) before it could report/);
  assert.deepEqual(keysUnder('runs/'), []);
  await minute('2026-12-26T04:21:00Z');
  assert.equal(mail.length, 1, 'alerted once');
});

test('a backup step that fails is retried once, then reported as failed', async () => {
  const { env, mail, queue, status, minute, wf } = wfEnv();
  let exports = 0;
  globalThis.fetch = async () => { exports++; return new Response('nope', { status: 403 }); };
  const id = await queue();
  await minute();
  const r = await wf.run(`ondemand-${id}`);
  assert.equal(r.ok, false); assert.equal(exports, 2, 'one retry');
  assert.equal((await status(id)).status, 'failed');
  assert.equal(mail.at(-1).subject, 'ID-EBP backup FAILED'); assert.match(mail.at(-1).text, /HTTP 403/);
  assert.ok(![...env.BACKUPS.store.keys()].some((k) => k.startsWith('ondemand/')), 'no partial file stored');
});

test('a run still going after 3 hours is reported once', async () => {
  const { mail, queue, status, minute } = wfEnv();
  const id = await queue();
  await minute('2026-12-26T04:01:00Z');
  await minute('2026-12-26T06:01:00Z');
  assert.equal(mail.length, 0);
  await minute('2026-12-26T07:05:00Z');
  await minute('2026-12-26T07:06:00Z');
  assert.equal(mail.length, 1); assert.match(mail[0].subject, /still running after 3 hours/);
  assert.equal((await status(id)).status, 'failed');
});

test('nightly cron starts one Workflow instance per day; a missing nightly backup is reported', async () => {
  const { env, mail, minute, wf } = wfEnv();
  await worker.scheduled({ cron: '23 2 * * *', scheduledTime: Date.parse('2026-12-27T02:23:00Z') }, env);
  await worker.scheduled({ cron: '23 2 * * *', scheduledTime: Date.parse('2026-12-27T02:23:30Z') }, env);
  assert.deepEqual([...wf.instances.keys()], ['daily-2026-12-27']);
  assert.equal(mail.length, 0);
  // Not finished by 05:00 UTC (and no backup at all yet): FAILED and STALE, each once.
  await minute('2026-12-27T04:00:00Z');
  assert.equal(mail.length, 1, mail.map((m) => m.subject).join(' | ')); assert.match(mail[0].subject, /STALE/);
  await minute('2026-12-27T05:00:00Z');
  assert.equal(mail.length, 2); assert.match(mail[1].subject, /no nightly backup today/);
  await minute('2026-12-27T05:00:30Z');
  assert.equal(mail.length, 2);
  // Once it has run, no more alerts.
  await wf.run('daily-2026-12-27');
  assert.match(mail[2].subject, /^ID-EBP backup OK: nightly backup 2026-12-27/);
  assert.ok(env.BACKUPS.store.has('manifests/2026-12-27.json'));
  await minute('2026-12-27T07:00:00Z');
  assert.equal(mail.length, 3, 'no alerts once it has run');
  await minute('2026-12-28T05:00:00Z');
  assert.ok(mail.slice(3).some((m) => /no nightly backup today/.test(m.subject) && /daily\/2026-12-28/.test(m.text)));
});

test('passing a growth landmark sends one email, once', async () => {
  const { mail, queue, minute, wf } = wfEnv(40100);
  const run = async (at) => { const id = await queue(); await minute(at); await wf.run(`ondemand-${id}`); };
  await run('2026-12-29T04:01:00Z');
  await run('2026-12-29T04:30:00Z');
  const marks = mail.filter((m) => /landmark/.test(m.subject));
  assert.deepEqual(marks.map((m) => m.subject), ['ID-EBP landmark: 40,000 research records']);
});
