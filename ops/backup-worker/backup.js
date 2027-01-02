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
// v4 (26 December 2026): each backup runs as a Cloudflare Workflow instance (BackupRun in worker.js).
// A cron invocation may run for only 15 minutes; the on-demand backup of 26 Dec 03:59 UTC reached that
// limit and was cut off before it could report. A Workflow step has no wall-clock limit (CPU is still
// capped at 5 minutes; a full run uses about 30 seconds). The every-minute cron is now a watchdog: it
// emails if a run fails, is cut off, takes too long, or tonight's backup is missing, so an alert no
// longer depends on the run that failed.
//
// Triggers: cron 02:23 UTC daily starts the nightly run; POST /run (Authorization: Bearer RUN_TOKEN,
// body {reason}) queues an on-demand backup, started by the every-minute cron. GET /status[?id=] (same
// token) returns the result.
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
  try { await env.EMAIL.send({ to: ALERT_TO, from: { email: FROM, name: 'ID-EBP backups' }, subject, text }); return true; }
  catch (e) { console.log(JSON.stringify({ event: 'mail_failed', error: String(e) })); return false; }
}

async function exportCall(env, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(env.EXPORT_URL || EXPORT_URL, { method: 'POST', headers: { 'x-backup-token': env.EXPORT_TOKEN, 'content-type': 'application/json' },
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
  const page = (table, cursor) => {
    const p = exportCall(env, { op: 'rows', table, after: cursor, limit: 2000 }).then((r) => r.text());
    p.catch(() => {}); // awaited later; stops an unhandled rejection while another page is being written
    return p;
  };
  // The next page (or the next table's first page) is fetched while the current one is written.
  let pending = page(tables[0].table, null);
  for (let ti = 0; ti < tables.length; ti++) {
    const t = tables[ti];
    await writeLine({ kind: 'table', table: t.table, columns: t.columns, key: t.key });
    let after = null, n = 0;
    for (let i = 0; i < 5000; i++) {
      const text = await pending;
      const lines = text.trimEnd().split('\n');
      const tail = JSON.parse(lines.pop() || '{}');
      if (tail.kind !== 'page' || tail.table !== t.table || tail.n !== lines.length) throw new Error(`export page incomplete for ${t.table}`);
      after = tail.next ?? null;
      if (after) pending = page(t.table, after);
      else if (ti + 1 < tables.length) pending = page(tables[ti + 1].table, null);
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

const label = (kind) => (kind === 'ondemand' ? 'On-demand backup' : 'Nightly backup');

// The small result the release script reads from GET /status?id=.
export function resultOf(id, reason, m) {
  return { id, status: 'done', ok: true, reason, key: m.key, sha256: m.sha256, encrypted_bytes: m.encrypted_bytes,
    tables: m.tables, total_rows: m.total_rows, research_records: m.counts['public.research_records'], sources: m.counts['public.sources'],
    low_counts: m.low_counts, incomplete: m.incomplete, verified: m.verified, created_at: m.created_at };
}

const putJson = (env, key, value) => env.BACKUPS.put(key, JSON.stringify(value, null, 2), { httpMetadata: { contentType: 'application/json' } });

// Growth landmarks (Nathan, 28 Dec 2026): one email each time the database passes another million
// rows (all backed-up tables, history and logs included) or another 10,000 research records.
// landmarks.json holds the highest mark already reported, so a count that dips does not alert again.
const LANDMARKS = [
  { id: 'rows', step: 1e6, passed: 1e6, name: 'rows in the database', count: (m) => m.total_rows },
  { id: 'records', step: 1e4, passed: 3e4, name: 'research records', count: (m) => m.counts['public.research_records'] ?? 0 },
];

async function landmarks(env, m) {
  const state = (await readJson(env, 'landmarks.json')) ?? {};
  for (const l of LANDMARKS) {
    const n = l.count(m), mark = Math.floor(n / l.step) * l.step;
    if (mark <= (state[l.id] ?? l.passed)) continue;
    const sent = await sendMail(env, `ID-EBP landmark: ${mark.toLocaleString('en-GB')} ${l.name}`,
      `The database has passed ${mark.toLocaleString('en-GB')} ${l.name}: the latest backup holds ${n.toLocaleString('en-GB')}.\n\nBackup: ${m.key}`);
    if (!sent) continue; // try again after the next backup
    state[l.id] = mark;
    await putJson(env, 'landmarks.json', state);
  }
}

export async function reportOk(env, when, { kind, reason = null, requestId = null, instance = null }, m) {
  console.log(JSON.stringify({ event: 'backup_ok', key: m.key, bytes: m.encrypted_bytes, rows: m.total_rows }));
  if (requestId) await putJson(env, `results/${requestId}.json`, resultOf(requestId, reason, m));
  const bad = m.low_counts.length || m.incomplete.length;
  const date = new Date(when).toISOString().slice(0, 10);
  await sendMail(env, `${bad ? 'ID-EBP backup WARNING' : 'ID-EBP backup OK'}: ${label(kind).toLowerCase()} ${date}, ${(m.counts['public.research_records'] ?? 0).toLocaleString('en-GB')} records`,
    `${label(kind)} ${bad ? 'completed with warnings' : 'completed and verified'}.\n\n${summary(m)}`);
  await landmarks(env, m).catch((e) => console.log(JSON.stringify({ event: 'landmark_failed', error: String(e) })));
  if (instance) await env.BACKUPS.delete(`runs/${instance}.json`).catch(() => {});
}

export async function reportFailure(env, { kind, reason = null, requestId = null, instance = null }, error, extra = '') {
  console.log(JSON.stringify({ event: 'backup_failed', instance, error: String(error) }));
  if (requestId) await putJson(env, `results/${requestId}.json`, { id: requestId, status: 'failed', ok: false, reason, error: String(error).slice(0, 500), finished_at: new Date().toISOString() });
  await sendMail(env, 'ID-EBP backup FAILED', `The ${kind === 'ondemand' ? 'on-demand' : 'nightly'} backup failed: ${String(error).slice(0, 500)}${reason ? `\nReason given: ${reason}` : ''}${extra}\n\nEarlier backups are unaffected and locked. Ask Claude to check the idebp-backup Worker logs.`);
  if (instance) await env.BACKUPS.delete(`runs/${instance}.json`).catch(() => {});
}

// Used when no Workflow binding is configured: runs in this invocation (15-minute limit under cron).
async function runInline(env, when, run) {
  try { await reportOk(env, when, run, await runBackup(env, when, run)); }
  catch (e) { await reportFailure(env, run, e); }
}

// The Workflow body (class BackupRun in worker.js). One retry, then a FAILED report. Every step's result
// is small: the manifest has row counts only.
export async function runWorkflow(env, event, step) {
  const run = { ...event.payload, instance: event.instanceId ?? event.payload?.instance ?? null };
  const when = new Date(run.when);
  let m;
  try {
    m = await step.do('backup', { retries: { limit: 1, delay: '2 minutes', backoff: 'constant' }, timeout: '3 hours' },
      () => runBackup(env, when, { kind: run.kind, reason: run.reason }));
  } catch (e) {
    await step.do('report failure', () => reportFailure(env, run, e).then(() => true));
    return { ok: false, error: String(e).slice(0, 500) };
  }
  await step.do('report', () => reportOk(env, when, run, m).then(() => true));
  return { ok: true, key: m.key };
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


// ---- Starting runs and watching them ------------------------------------------------------------
// runs/<instance>.json is written before a run starts and removed by its report step. While it exists
// the every-minute watchdog checks the Workflow instance, so a run that errors, is terminated or never
// reports still produces a FAILED email (and a failed result for the release script).
const STUCK_MS = 3 * 3600e3;
const ACTIVE = ['queued', 'running', 'waiting', 'paused', 'waitingForPause'];

async function readJson(env, key) {
  const o = await env.BACKUPS.get(key);
  return o ? o.json().catch(() => null) : null;
}

async function instanceStatus(env, instance) {
  try { const s = await (await env.BACKUP_WF.get(instance)).status(); return { status: s.status, error: s.error?.message ?? s.error?.name ?? null }; }
  catch (e) { return { status: 'missing', error: String(e) }; }
}

async function startRun(env, run) {
  const record = { ...run, started_at: run.when };
  await putJson(env, `runs/${run.instance}.json`, record);
  if (run.requestId) await putJson(env, `results/${run.requestId}.json`, { id: run.requestId, status: 'running', reason: run.reason, instance: run.instance, started_at: record.started_at });
  try { await env.BACKUP_WF.create({ id: run.instance, params: run }); }
  catch (e) {
    if ((await instanceStatus(env, run.instance)).status !== 'missing') return; // already started (cron fired twice)
    await reportFailure(env, run, `could not start the backup run: ${e}`);
  }
}

async function nextRequest(env) {
  const list = await env.BACKUPS.list({ prefix: 'requests/' });
  const keys = list.objects.map((o) => o.key).sort();
  return keys.length ? keys[0] : null;
}

// Starts the oldest queued on-demand request, one on-demand run at a time.
async function startRequest(env, active, now) {
  if (active.some((r) => r.kind === 'ondemand')) return;
  const key = await nextRequest(env);
  if (!key) return;
  const req = await readJson(env, key);
  await env.BACKUPS.delete(key);
  if (!req) return;
  const requestId = key.slice('requests/'.length, -'.json'.length);
  const run = { kind: 'ondemand', reason: req.reason, requestId, instance: `ondemand-${requestId}`, when: now.toISOString() };
  if (env.BACKUP_WF) return startRun(env, run);
  await putJson(env, `results/${requestId}.json`, { id: requestId, status: 'running', reason: req.reason, started_at: run.when });
  await runInline(env, new Date(run.when), run);
}

async function watchdog(env, now) {
  const list = await env.BACKUPS.list({ prefix: 'runs/' });
  const active = [];
  for (const o of list.objects) {
    const run = await readJson(env, o.key);
    if (!run) continue;
    const age = now - Date.parse(run.started_at);
    const { status, error } = await instanceStatus(env, run.instance);
    if (status === 'errored' || status === 'terminated' || (status === 'missing' && age > 10 * 60e3)) {
      await reportFailure(env, run, error || status, `\nThe run stopped (${status}) before it could report.`);
    } else if (status === 'complete') {
      await env.BACKUPS.delete(o.key).catch(() => {}); // finished; its report step ran
    } else {
      active.push(run);
      if (age > STUCK_MS && !run.stuck_alerted) {
        await sendMail(env, 'ID-EBP backup FAILED: still running after 3 hours', `The ${run.kind === 'ondemand' ? 'on-demand' : 'nightly'} backup started at ${run.started_at} has not finished (status: ${status}).${run.reason ? `\nReason given: ${run.reason}` : ''}\n\nEarlier backups are unaffected and locked. Ask Claude to check the idebp-backup Worker and Workflow logs.`);
        if (run.requestId) await putJson(env, `results/${run.requestId}.json`, { id: run.requestId, status: 'failed', ok: false, reason: run.reason, error: 'still running after 3 hours', finished_at: now.toISOString() });
        await putJson(env, o.key, { ...run, stuck_alerted: now.toISOString() });
      }
    }
  }
  return active;
}

// Hourly: tonight's backup should exist by 05:00 UTC, and the newest backup should be under 36 hours old.
// Each alert is sent at most once a day. These do not depend on the nightly run itself.
async function freshness(env, now) {
  if (now.getUTCMinutes() !== 0) return;
  const day = now.toISOString().slice(0, 10);
  if (now.getUTCHours() >= 5 && !(await env.BACKUPS.get(`manifests/${day}.json`)) && !(await env.BACKUPS.get(`alerts/missing-${day}.json`))) {
    await sendMail(env, 'ID-EBP backup FAILED: no nightly backup today', `Tonight's backup (daily/${day}) had not finished by ${now.toISOString().slice(11, 16)} UTC.\n\nEarlier backups are unaffected and locked. Ask Claude to check the idebp-backup Worker and Workflow logs.`);
    await putJson(env, `alerts/missing-${day}.json`, { at: now.toISOString() });
  }
  const latest = await readJson(env, 'latest.json');
  if ((!latest || now - Date.parse(latest.created_at) > 36 * 3600e3) && !(await env.BACKUPS.get(`alerts/stale-${day}.json`))) {
    await sendMail(env, 'ID-EBP backup STALE', `No successful backup in the last 36 hours (latest: ${latest?.created_at ?? 'none'}).`);
    await putJson(env, `alerts/stale-${day}.json`, { at: now.toISOString() });
  }
}

export async function handleScheduled(controller, env) {
  const now = new Date(controller.scheduledTime ?? Date.now());
  if (controller.cron === '* * * * *') {
    const active = env.BACKUP_WF ? await watchdog(env, now) : [];
    await startRequest(env, active, now);
    await freshness(env, now);
    return;
  }
  const run = { kind: 'daily', reason: null, requestId: null, instance: `daily-${now.toISOString().slice(0, 10)}`, when: now.toISOString() };
  if (env.BACKUP_WF) await startRun(env, run);
  else await runInline(env, now, run);
}

export async function handleFetch(req, env) {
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
    note: 'Starts within a minute; a full backup takes about 10 minutes. An email confirms the result.' }, { status: 202 });
}
