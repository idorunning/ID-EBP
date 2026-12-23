// idebp-backup — off-site encrypted backups of the ID-EBP database.
//
// v3 (14 December 2026)
// 1. Asks the Supabase backup-export function (read-only) for live row counts, the database code
//    (DDL) and the table list, then pages through every table.
// 2. Streams it as gzip, encrypts it in 4 MB AES-256-GCM frames (format idebp-backup-v2; the AES key
//    is wrapped with each RSA public key in PUBLIC_KEY / EXTRA_PUBLIC_KEY — only Nathan holds the
//    private key) and streams the result to R2 as a multipart upload, so memory use stays flat as
//    the database grows (v2 held three whole copies in memory and was close to the 128 MB limit).
// 3. Checks completeness (rows exported vs live counts), re-reads the stored object and checks its
//    SHA-256, then writes an unencrypted manifest (row counts only).
// 4. Emails hello@thinkingaboutpolicing.org after EVERY run: "OK" with counts, or "FAILED"/"WARNING".
//
// Triggers: cron 02:23 UTC daily; POST /run (Authorization: Bearer RUN_TOKEN, body {reason}) queues an
// on-demand backup, run by the every-minute cron. GET /status[?id=] (same token) returns the result.
// Layout: daily/YYYY-MM-DD.idebp.enc (30 days), weekly/YYYY-MM-DD.idebp.enc (Sundays, 12 weeks),
//         monthly/YYYY-MM.idebp.enc (1st of month, 12 months), ondemand/<timestamp>.idebp.enc (30 days),
//         manifests/<name>.json, latest.json. Retention and bucket locks are R2 bucket rules.

const EXPORT_URL = 'https://hvwmystbqlocjixvwgfl.supabase.co/functions/v1/backup-export';
const FLOORS = { 'public.sources': 134, 'public.research_records': 17080 };
const ALERT_TO = 'hello@thinkingaboutpolicing.org';
const FROM = 'sign-in@auth.id-ebp.org';
const MAGIC = new TextEncoder().encode('IDEBPBK2');
const FRAME = 4 * 1024 * 1024;   // plaintext (gzip) bytes per encrypted frame
const PART = 16 * 1024 * 1024;   // R2 multipart part size (all parts but the last must be equal)
const LOCK_KEY = 'locks/running.json';

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out;
};

function pemToDer(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
}

async function sendMail(env, subject, text) {
  try { await env.EMAIL.send({ to: ALERT_TO, from: { email: FROM, name: 'ID-EBP backups' }, subject, text }); }
  catch (e) { console.log(JSON.stringify({ event: 'mail_failed', error: String(e) })); }
}

async function exportCall(env, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(EXPORT_URL, { method: 'POST', headers: { 'x-backup-token': env.EXPORT_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(body) });
    if (res.ok) return res;
    if (attempt >= 3 || res.status < 500) throw new Error(`export ${body.op} ${body.table ?? ''} returned HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

// SHA-256 over a stream of chunks. Workers have crypto.DigestStream; elsewhere (tests) a polyfill is set.
function hasher() {
  const ds = new crypto.DigestStream('SHA-256');
  const w = ds.getWriter();
  return { update: (b) => w.write(b), digest: async () => { await w.close(); return hex(await ds.digest); } };
}

// Collects bytes and uploads equal-sized multipart parts to R2.
async function r2Sink(env, key, meta) {
  const upload = await env.BACKUPS.createMultipartUpload(key, meta);
  const parts = [], hash = hasher();
  let buf = [], held = 0, size = 0;
  const flush = async (data) => { parts.push(await upload.uploadPart(parts.length + 1, data)); };
  return {
    async write(b) {
      size += b.byteLength; await hash.update(b);
      buf.push(b); held += b.byteLength;
      while (held >= PART) {
        const all = concat(buf); await flush(all.slice(0, PART));
        const rest = all.slice(PART); buf = rest.byteLength ? [rest] : []; held = rest.byteLength;
      }
    },
    async close() {
      if (held || !parts.length) await flush(concat(buf));
      const obj = await upload.complete(parts);
      return { size, sha256: await hash.digest(), etag: obj?.etag };
    },
    async abort() { try { await upload.abort(); } catch {} },
  };
}

// idebp-backup-v2 container:
//   'IDEBPBK2' | u8 nKeys | nKeys x (u32 len | RSA-OAEP-SHA256 wrapped AES-256 key)
//   then frames: u8 flags (1 = final) | u32 ctLen | 12-byte IV | AES-GCM ciphertext+tag
//   AAD per frame = 'IDEBPBK2' | u32 frameIndex | u8 flags  (stops reordering and truncation)
async function encryptor(env, sink) {
  const pems = [env.PUBLIC_KEY, env.EXTRA_PUBLIC_KEY].filter(Boolean);
  if (!pems.length) throw new Error('no PUBLIC_KEY configured');
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const header = [MAGIC, new Uint8Array([pems.length])], fingerprints = [];
  for (const pem of pems) {
    const der = pemToDer(pem);
    fingerprints.push(hex(await crypto.subtle.digest('SHA-256', der)).slice(0, 16));
    const pub = await crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['wrapKey']);
    const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', aes, pub, { name: 'RSA-OAEP' }));
    header.push(u32(wrapped.byteLength), wrapped);
  }
  await sink.write(concat(header));
  let index = 0, buf = [], held = 0;
  const frame = async (plain, final) => {
    const flags = final ? 1 : 0;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = concat([MAGIC, u32(index++), new Uint8Array([flags])]);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, aes, plain));
    await sink.write(concat([new Uint8Array([flags]), u32(ct.byteLength), iv, ct]));
  };
  return {
    fingerprints,
    async write(b) {
      buf.push(b); held += b.byteLength;
      while (held >= FRAME) {
        const all = concat(buf); await frame(all.slice(0, FRAME), false);
        const rest = all.slice(FRAME); buf = rest.byteLength ? [rest] : []; held = rest.byteLength;
      }
    },
    async close() { await frame(concat(buf), true); return index; },
  };
}

// Writes the idebp-backup JSON Lines: header, schema, then per table a "table" line and its "row"
// lines, then a footer with row counts. Returns { counts, live, ddlBytes }.
async function exportAll(env, writeLine) {
  const { counts: live } = await (await exportCall(env, { op: 'counts' })).json();
  const schema = await (await exportCall(env, { op: 'schema' })).json();
  const { tables } = await (await exportCall(env, { op: 'tables' })).json();
  if (!Array.isArray(tables) || !tables.length) throw new Error('export returned no tables');
  const counts = {};
  await writeLine({ kind: 'header', format: 'idebp-backup-v2', created_at: new Date().toISOString(), project: 'hvwmystbqlocjixvwgfl', paged: true, live_counts: live });
  await writeLine({ kind: 'schema', schemas: schema.schemas, ddl: schema.ddl });
  for (const t of tables) {
    await writeLine({ kind: 'table', table: t.table, columns: t.columns, key: t.key });
    let after = null, n = 0;
    const page = (cursor) => exportCall(env, { op: 'rows', table: t.table, after: cursor, limit: 2000 }).then((r) => r.text());
    let pending = page(null);
    for (let i = 0; i < 2000; i++) {
      const text = await pending;
      const lines = text.trimEnd().split('\n');
      const tail = JSON.parse(lines.pop() || '{}');
      if (tail.kind !== 'page' || tail.table !== t.table || tail.n !== lines.length) throw new Error(`export page incomplete for ${t.table}`);
      after = tail.next ?? null;
      if (after) { pending = page(after); pending.catch(() => {}); } // fetch the next page while this one is written
      if (lines.length) await writeLine(lines.join('\n'), true);
      n += lines.length;
      if (!after) break;
    }
    if (after) throw new Error(`export did not finish ${t.table}`);
    counts[t.table] = n;
  }
  await writeLine({ kind: 'footer', counts, finished_at: new Date().toISOString() });
  return { counts, live, ddlBytes: schema.ddl?.length ?? 0 };
}

// Compares rows exported with the live counts taken at the start. Rows can be added or removed by
// other jobs while the export runs, so only a large shortfall is reported.
function completeness(counts, live) {
  const issues = [];
  for (const [t, n] of Object.entries(live)) {
    if (!(t in counts)) { issues.push(`${t}: not exported`); continue; }
    const short = n - counts[t];
    if (short > Math.max(10, n * 0.01)) issues.push(`${t}: exported ${counts[t]} of ${n} live rows`);
  }
  return issues;
}

async function verifyObject(env, key, sha256, size) {
  const obj = await env.BACKUPS.get(key);
  if (!obj) throw new Error(`verification failed: ${key} missing after upload`);
  if (size !== undefined && obj.size !== size) throw new Error(`verification failed: ${key} is ${obj.size} bytes, expected ${size}`);
  const h = hasher(); const reader = obj.body.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; await h.update(value); }
  const got = await h.digest();
  if (got !== sha256) throw new Error(`verification failed: ${key} hash differs`);
}

async function copyObject(env, from, to, meta, sha256, size) {
  const src = await env.BACKUPS.get(from);
  const { readable, writable } = new FixedLengthStream(src.size);
  const pipe = src.body.pipeTo(writable);
  await Promise.all([env.BACKUPS.put(to, readable, meta), pipe]);
  await verifyObject(env, to, sha256, size);
}

async function runBackup(env, when, { kind = 'daily', reason = null } = {}) {
  const day = when.toISOString().slice(0, 10);
  const stamp = when.toISOString().replace(/[:.]/g, '-');
  const key = kind === 'daily' ? `daily/${day}.idebp.enc` : `ondemand/${stamp}.idebp.enc`;
  const meta = { customMetadata: { format: 'idebp-backup-v2', kind, ...(reason ? { reason: reason.slice(0, 200) } : {}) } };
  const sink = await r2Sink(env, key, meta);
  const enc = new TextEncoder();
  let rawBytes = 0, frames = 0, counts, live, ddlBytes, fingerprints;
  try {
    const crypt = await encryptor(env, sink);
    fingerprints = crypt.fingerprints;
    const gzip = new CompressionStream('gzip');
    const writer = gzip.writable.getWriter();
    const pump = (async () => {
      const reader = gzip.readable.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; await crypt.write(value); }
    })();
    const writeLine = async (value, raw = false) => {
      const bytes = enc.encode((raw ? value : JSON.stringify(value)) + '\n');
      rawBytes += bytes.byteLength;
      await writer.write(bytes);
    };
    try { ({ counts, live, ddlBytes } = await exportAll(env, writeLine)); }
    catch (e) { await writer.abort(e).catch(() => {}); await pump.catch(() => {}); throw e; }
    await writer.close();
    await pump;
    frames = await crypt.close();
  } catch (e) { await sink.abort(); throw e; }
  const stored = await sink.close();
  await verifyObject(env, key, stored.sha256, stored.size);

  const copies = [];
  const cmeta = { customMetadata: { ...meta.customMetadata, sha256: stored.sha256 } };
  if (kind === 'daily' && when.getUTCDay() === 0) copies.push(`weekly/${day}.idebp.enc`);
  if (kind === 'daily' && when.getUTCDate() === 1) copies.push(`monthly/${day.slice(0, 7)}.idebp.enc`);
  for (const c of copies) await copyObject(env, key, c, cmeta, stored.sha256, stored.size);

  const low = Object.entries(FLOORS).filter(([t, min]) => (counts[t] ?? 0) < min).map(([t, min]) => `${t} ${counts[t] ?? 0} < ${min}`);
  const incomplete = completeness(counts, live);
  const manifest = { key, kind, reason, copies, created_at: new Date().toISOString(), format: 'idebp-backup-v2',
    sha256: stored.sha256, encrypted_bytes: stored.size, raw_bytes: rawBytes, frames, ddl_bytes: ddlBytes,
    key_fingerprints: fingerprints, tables: Object.keys(counts).length,
    total_rows: Object.values(counts).reduce((a, b) => a + b, 0),
    counts, live_counts: live, low_counts: low, incomplete, verified: true };
  const mname = kind === 'daily' ? day : `ondemand-${stamp}`;
  await env.BACKUPS.put(`manifests/${mname}.json`, JSON.stringify(manifest, null, 2), { httpMetadata: { contentType: 'application/json' } });
  await env.BACKUPS.put('latest.json', JSON.stringify(manifest, null, 2), { httpMetadata: { contentType: 'application/json' } });
  return manifest;
}

function summary(m) {
  const n = (t) => (m.counts[t] ?? 0).toLocaleString('en-GB');
  return [
    `Backup: ${m.key}${m.copies.length ? ` (also ${m.copies.join(', ')})` : ''}`,
    m.reason ? `Reason: ${m.reason}` : null,
    `Research records: ${n('public.research_records')}   Sources: ${n('public.sources')}`,
    `Tables: ${m.tables}   Rows: ${m.total_rows.toLocaleString('en-GB')}   Database code: ${(m.ddl_bytes / 1e3).toFixed(0)} KB`,
    `Size: ${(m.encrypted_bytes / 1e6).toFixed(1)} MB encrypted   SHA-256 re-checked after upload: yes`,
    m.low_counts.length ? `\nBELOW SAFETY FLOOR:\n${m.low_counts.join('\n')}` : null,
    m.incomplete.length ? `\nNOT COMPLETE (rows exported vs live):\n${m.incomplete.join('\n')}` : null,
    `\nStored encrypted in Cloudflare R2 bucket idebp-backups (EU). Only your backup private key can open it.`,
  ].filter((x) => x !== null).join('\n');
}

async function runAndReport(env, when, opts) {
  try {
    const m = await runBackup(env, when, opts);
    console.log(JSON.stringify({ event: 'backup_ok', key: m.key, bytes: m.encrypted_bytes, rows: m.total_rows }));
    const bad = m.low_counts.length || m.incomplete.length;
    const label = opts?.kind === 'ondemand' ? 'On-demand backup' : 'Nightly backup';
    const date = when.toISOString().slice(0, 10);
    await sendMail(env, `${bad ? 'ID-EBP backup WARNING' : 'ID-EBP backup OK'}: ${label.toLowerCase()} ${date}, ${(m.counts['public.research_records'] ?? 0).toLocaleString('en-GB')} records`,
      `${label} ${bad ? 'completed with warnings' : 'completed and verified'}.\n\n${summary(m)}`);
    return { ok: true, manifest: m };
  } catch (e) {
    console.log(JSON.stringify({ event: 'backup_failed', error: String(e) }));
    await sendMail(env, 'ID-EBP backup FAILED', `The ${opts?.kind === 'ondemand' ? 'on-demand' : 'nightly'} backup failed: ${String(e).slice(0, 500)}\n\nEarlier backups are unaffected and locked. Ask Claude to check the idebp-backup Worker logs.`);
    return { ok: false, error: String(e) };
  }
}

async function timingSafeEqual(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
  const p = new Uint8Array(x), q = new Uint8Array(y); let d = 0;
  for (let i = 0; i < p.length; i++) d |= p[i] ^ q[i];
  return d === 0;
}

async function authorised(req, env) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  return Boolean(env.RUN_TOKEN && env.RUN_TOKEN.length >= 32 && token && await timingSafeEqual(token, env.RUN_TOKEN));
}

// One run at a time: a lock object in R2, ignored once it is older than 20 minutes.
async function takeLock(env, who) {
  const cur = await env.BACKUPS.get(LOCK_KEY);
  if (cur) { const l = await cur.json().catch(() => null); if (l && Date.now() - Date.parse(l.at) < 20 * 60e3) return false; }
  await env.BACKUPS.put(LOCK_KEY, JSON.stringify({ at: new Date().toISOString(), who }));
  return true;
}
const dropLock = (env) => env.BACKUPS.delete(LOCK_KEY).catch(() => {});

// On-demand requests: POST /run stores requests/<id>.json and returns at once; the every-minute cron
// picks the oldest request up (cron invocations may run for up to 15 minutes, HTTP ones are cut off
// when the caller disconnects) and writes results/<id>.json. GET /status?id=<id> reads the result.
async function nextRequest(env) {
  const list = await env.BACKUPS.list({ prefix: 'requests/' });
  const keys = list.objects.map((o) => o.key).sort();
  return keys.length ? keys[0] : null;
}

async function runRequests(env) {
  const key = await nextRequest(env);
  if (!key) return;
  if (!(await takeLock(env, key))) return;
  try {
    const req = await (await env.BACKUPS.get(key))?.json();
    await env.BACKUPS.delete(key);
    if (!req) return;
    const id = key.slice('requests/'.length, -'.json'.length);
    await env.BACKUPS.put(`results/${id}.json`, JSON.stringify({ id, status: 'running', reason: req.reason, started_at: new Date().toISOString() }));
    const r = await runAndReport(env, new Date(), { kind: 'ondemand', reason: req.reason });
    const m = r.manifest;
    const out = r.ok ? { id, status: 'done', ok: true, reason: req.reason, key: m.key, sha256: m.sha256, encrypted_bytes: m.encrypted_bytes,
      tables: m.tables, total_rows: m.total_rows, research_records: m.counts['public.research_records'], sources: m.counts['public.sources'],
      low_counts: m.low_counts, incomplete: m.incomplete, verified: m.verified, created_at: m.created_at }
      : { id, status: 'failed', ok: false, reason: req.reason, error: r.error, finished_at: new Date().toISOString() };
    await env.BACKUPS.put(`results/${id}.json`, JSON.stringify(out, null, 2), { httpMetadata: { contentType: 'application/json' } });
  } finally { await dropLock(env); }
}

export default {
  async scheduled(controller, env) {
    if (controller.cron === '* * * * *') { await runRequests(env); return; }
    const when = new Date(controller.scheduledTime);
    // Awaited (not waitUntil) so a long paged export keeps the invocation alive until it finishes.
    await takeLock(env, 'cron'); // the nightly run goes ahead even if an on-demand run holds the lock
    try { await runAndReport(env, when, { kind: 'daily' }); } finally { await dropLock(env); }
    // Freshness check, independent of tonight's run.
    try {
      const latest = await (await env.BACKUPS.get('latest.json'))?.json();
      if (!latest || Date.now() - Date.parse(latest.created_at) > 36 * 3600e3) await sendMail(env, 'ID-EBP backup STALE', `No successful backup in the last 36 hours (latest: ${latest?.created_at ?? 'none'}).`);
    } catch {}
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!['/run', '/status'].includes(url.pathname)) return new Response('Not found', { status: 404 });
    if (!(await authorised(req, env))) return new Response('Forbidden', { status: 403 });
    if (url.pathname === '/status') {
      const id = url.searchParams.get('id');
      if (id) {
        if (!/^[0-9A-Za-z-]{10,80}$/.test(id)) return new Response('bad id', { status: 400 });
        const r = await env.BACKUPS.get(`results/${id}.json`);
        if (r) return new Response(r.body, { headers: { 'content-type': 'application/json' } });
        const q = await env.BACKUPS.get(`requests/${id}.json`);
        return Response.json({ id, status: q ? 'queued' : 'unknown' }, { status: q ? 200 : 404 });
      }
      const latest = await env.BACKUPS.get('latest.json');
      return new Response(latest ? latest.body : '{}', { headers: { 'content-type': 'application/json' } });
    }
    if (req.method !== 'POST') return new Response('Use POST', { status: 405 });
    const body = await req.json().catch(() => ({}));
    const reason = String(body.reason ?? '').trim().slice(0, 200);
    if (reason.length < 10) return Response.json({ ok: false, error: 'reason of at least 10 characters required' }, { status: 400 });
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${hex(crypto.getRandomValues(new Uint8Array(4)))}`;
    await env.BACKUPS.put(`requests/${id}.json`, JSON.stringify({ id, reason, requested_at: new Date().toISOString() }));
    return Response.json({ ok: true, id, status: 'queued', check: `/status?id=${id}`,
      note: 'Starts within a minute; a full backup takes about 5-10 minutes. An email confirms the result.' }, { status: 202 });
  },
};
