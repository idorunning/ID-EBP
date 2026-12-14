import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createAssistant, sha256, limitCheck, jobView} from '../backend/assistant-service.mjs';
import {mergeCandidates, applyScreening, finaliseReport, landscapeStats, cleanCitations, citationsIn, costOf, validQuestion, PLAN_SCHEMA, SCREEN_SCHEMA, REPORT_SCHEMA, REPORT_SCHEMAS, VERIFY_SCHEMA, LANDSCAPE_SCHEMA, smsFor} from '../backend/assistant-core.mjs';
import {handleAssistant} from '../backend/research.mjs';
import {printable} from '../public/assistant-pdf.js';

const MEMBER = '5f0c2a1e-8b3d-4c7a-9e21-3b4d5c6e7f80';
const PROXY = 'p'.repeat(40);
const row = (n, extra = {}) => ({id: 'rec-' + n, title: 'Study ' + n + ' of rural burglary', url: 'https://example.org/study-' + n, authors: 'A. Author', publication: String(2000 + n), kind: 'Report', source: 'Example Institute', source_slug: 'example-institute', summary: 'An evaluation of a rural burglary prevention scheme number ' + n + ' with mixed results.', tags: ['burglary'], ...extra});

function fakeDb(settingsPatch = {}) {
  const jobs = new Map();
  const settings = {enabled: true, model: 'claude-opus-5-5', effort: {plan: 'low', screen: 'low', landscape: 'medium', report: 'high'}, monthly_cap_usd: 40, daily_cap_usd: 10, reserve_usd: {search: 0.3, summary: 0.6, report: 2.5}, per_ip_daily: {search: 20, summary: 8, report: 3}, max_running: 3, prices: {input: 4, output: 20, cache_write: 5, cache_read: 0.4}, proxy_key_hash: null, ip_salt: 'salt', internal_token: 'i'.repeat(64), search_endpoint: 'https://www.id-ebp.org/api/research', ...settingsPatch};
  return {
    jobs, config: settings,
    settings: async () => settings,
    usage: async () => ({search: 0, summary: 0, report: 0, ip_open: 0, open: 0, day_usd: 0, month_usd: 0}),
    async createJob({mode, question, ipHash, tokenHash, check, data = {}}) {
      const usage = {ip_mode: [...jobs.values()].filter(j => j.ip_hash === ipHash && j.mode === mode).length, ip_open: [...jobs.values()].filter(j => j.ip_hash === ipHash && ['queued', 'running'].includes(j.status)).length, open: 0, day_usd: 0, month_usd: 0};
      const refusal = check(settings, usage);
      if (refusal) return {refusal};
      const id = crypto.randomUUID();
      jobs.set(id, {id, mode, question, ip_hash: ipHash, token_hash: tokenHash, status: 'queued', stage: 'plan', progress: 'Waiting', lease_until: null, lease_id: null, stage_attempts: 0, data: {...data}, result: null, calls: [], cost_usd: 0, created_at: new Date().toISOString()});
      return {job: {id}};
    },
    getJob: async (id) => jobs.get(id) || null,
    async lease(id) {
      const j = jobs.get(id);
      if (!j || !['queued', 'running'].includes(j.status) || (j.lease_until && j.lease_until > Date.now())) return null;
      if (j.lease_until) j.stage_attempts++;
      Object.assign(j, {status: 'running', lease_until: Date.now() + 400000, lease_id: crypto.randomUUID()});
      return structuredClone(j);
    },
    async advance(id, leaseId, {stage, progress, data}) { const j = jobs.get(id); if (j.lease_id !== leaseId) return null; Object.assign(j, {stage, progress, stage_attempts: 0, data: {...j.data, ...structuredClone(data)}}); return {id}; },
    progress: async (id, leaseId, progress) => { const j = jobs.get(id); if (j.lease_id === leaseId) j.progress = progress; },
    addCall: async (id, call) => { const j = jobs.get(id); j.calls.push(call); j.cost_usd += call.cost; },
    release: async (id, leaseId, failed) => { const j = jobs.get(id); if (j.lease_id === leaseId) Object.assign(j, {lease_until: null, lease_id: null, stage_attempts: j.stage_attempts + (failed ? 1 : 0)}); },
    finish: async (id, leaseId, result) => { const j = jobs.get(id); if (j.lease_id !== leaseId) return null; Object.assign(j, {status: 'done', stage: 'done', result: structuredClone(result), lease_until: null, finished_at: new Date().toISOString()}); return {id}; },
    fail: async (id, message) => { const j = jobs.get(id); Object.assign(j, {status: 'failed', error: message, lease_until: null}); },
    prune: async () => {}
  };
}

const REPORT = {
  title: 'Reducing rural burglary', summary: ['Target hardening was associated with fewer burglaries [R1]. A made-up claim [R99].'], scope: 'Rural areas.', evidence_base: 'Two records [R1, R2].',
  findings: [{heading: 'Prevention', paragraphs: ['Schemes show mixed results [R2].', 'This paragraph has no citation.']}],
  strength: {rating: 'Limited', explanation: 'Few evaluations [R1].'},
  options: {short_term: [{title: 'Advice visits', what: 'Visit farms.', basis: 'Supported by evaluation evidence', best_sms: 'Level 5', effect: 'Evaluated in one scheme [R1].', mechanism: 'Harder targets.', moderators: 'Rural only.', implementation: 'Staff time.', economic: 'The records give no cost information.', refs: ['R1', 'R42'], risks: 'Displacement.', measure: 'Repeat burglary.'}],
    medium_term: [{title: 'Partnership', what: 'Work with farmers.', basis: 'Promising but limited evidence', best_sms: 'Not applicable', effect: 'Sensible.', mechanism: 'x', moderators: 'x', implementation: 'x', economic: 'x', refs: [], risks: 'y', measure: 'z'}],
    long_term: [{title: 'Marking', what: 'Mark equipment.', basis: 'Supported by evaluation evidence', best_sms: 'Level 5', effect: 'Linked to fewer thefts [R2].', mechanism: 'x', moderators: 'x', implementation: 'x', economic: 'x', refs: ['R2'], risks: 'y', measure: 'z'}]},
  gaps: ['Few trials.'], limitations: ['Summaries only.'], conclusion: 'Evidence is limited [R1].'
};

function fakeModel() {
  const calls = [];
  const replies = {
    plan: {in_scope: true, scope_note: 'Read as rural burglary.', restated_problem: 'Reducing burglary in rural areas.', setting: {country: '', area_type: 'rural', organisation: ''}, linked_problems: ['farm theft'], intervention_families: ['target hardening'], queries: [{q: 'rural burglary', purpose: 'core'}, {q: 'farm crime', purpose: 'linked'}]},
    screen: {selected: [{c: 'C2', relevance: 'direct', theme: 'Prevention', design: 'Quasi-experimental study', sms: 'Level 3', country: 'England', note: 'Evaluates a scheme.'}, {c: 'C1', relevance: 'related', theme: 'Prevention', design: 'Made up design', sms: 'Level 2', country: '', note: 'Related.'}, {c: 'C999', relevance: 'direct', theme: 'X', design: 'Qualitative study', country: '', note: 'Invented.'}], themes: [{name: 'Prevention', description: 'Stopping burglary.'}], coverage_note: 'Some coverage.'},
    landscape: {overview: 'Research covers prevention [R1] and an unknown [R7].', volume: 'Two records.', time: 'Recent.', places: 'England [R1].', methods: 'Evaluations.', themes: [{name: 'Prevention', summary: 'Mixed [R2].'}], gaps: ['Trials'], start_with: [{ref: 'R1', reason: 'Best'}, {ref: 'R9', reason: 'Missing'}], next_steps: ['Ask for a report']},
    draft: REPORT,
    verify: {verdict: 'Needs minor corrections', issues: [{location: 'Summary', type: 'Invented detail', detail: 'R99 does not exist', fix: 'Remove'}], overall: 'Mostly sound.'},
    revise: REPORT
  };
  const fn = async (params) => {
    const stage = params.schema === PLAN_SCHEMA ? 'plan' : params.schema === SCREEN_SCHEMA ? 'screen' : params.schema === LANDSCAPE_SCHEMA ? 'landscape' : params.schema === VERIFY_SCHEMA ? 'verify' : calls.some(c => c === 'verify') ? 'revise' : 'draft';
    calls.push(stage);
    fn.params[stage] = params;
    return {json: structuredClone(replies[stage]), usage: {input_tokens: 1000, output_tokens: 500}, model: params.model};
  };
  fn.calls = calls;
  fn.params = {};
  return fn;
}

const searchFetch = async (url) => {
  const q = new URL(url).searchParams.get('q');
  return Response.json({total: 2, catalogueTotal: 17240, results: q === 'farm crime' ? [row(2), row(3)] : [row(1), row(2)]});
};

async function setup(settingsPatch) {
  const db = fakeDb(settingsPatch);
  db.config.proxy_key_hash = await sha256(PROXY);
  const pending = [], model = fakeModel();
  const assistant = createAssistant({db, callModel: model, fetchImpl: searchFetch, waitUntil: p => pending.push(p), continueUrl: null});
  const call = (path, init = {}, ip = '1.2.3.4', memberId = MEMBER) => assistant.handle(new Request('https://x.supabase.co/functions/v1/research-assistant' + path, {...init, headers: {'X-IDEBP-Assistant-Key': PROXY, ...(init.headers || {})}}), {clientIp: ip, memberId});
  const settle = async () => { while (pending.length) await pending.shift(); };
  return {db, model, call, settle, assistant};
}

test('a full report runs plan, retrieval, screening, draft, review and revision, and keeps only real citations', async () => {
  const {db, model, call, settle} = await setup();
  const created = await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'report', question: 'How can we reduce burglaries in rural areas?'})});
  assert.equal(created.status, 201);
  const {id, token} = await created.json();
  await settle();
  assert.deepEqual(model.calls, ['plan', 'screen', 'draft', 'verify', 'revise']);
  const view = await (await call('/jobs/' + id, {headers: {'X-Assistant-Token': token}})).json();
  assert.equal(view.status, 'done');
  const r = view.result;
  assert.equal(r.records.length, 2, 'the invented candidate C999 is dropped');
  assert.equal(r.records[0].design, 'Quasi-experimental study');
  assert.equal(r.records[1].design, 'Not clear from the record', 'unknown designs are normalised');
  assert.ok(!JSON.stringify(r.report).includes('R99'), 'citation to an unknown record removed');
  assert.deepEqual(r.checks.citationsRemoved, ['R99']);
  assert.deepEqual(r.report.options.short_term[0].refs, ['R1']);
  assert.equal(r.report.options.medium_term[0].basis, 'Plausible but untested', 'an option without evidence is relabelled');
  assert.equal(r.framework, 'emmie', 'EMMIE is the default framework');
  assert.equal(r.records[0].sms, 'Level 3');
  assert.equal(r.report.options.short_term[0].best_sms, 'Level 3', 'the best Maryland level comes from the cited records');
  assert.equal(r.report.options.short_term[0].basis, 'Supported by evaluation evidence');
  assert.equal(r.report.options.long_term[0].basis, 'Promising but limited evidence', 'support needs Maryland Level 3 or a review');
  assert.ok(r.checks.uncitedFindings.some(s => s.startsWith('Marking (long term): basis lowered')));
  assert.ok(r.checks.uncitedFindings.some(s => s.startsWith('Prevention, paragraph 2')));
  assert.equal(r.checks.reviewIssues, 1);
  assert.ok(db.jobs.get(id).cost_usd > 0);
  assert.ok(!('summary' in r.records[0]), 'catalogue summaries are not echoed back');
});

test('a research summary computes its own figures and drops unknown references', async () => {
  const {call, settle} = await setup();
  const {id, token} = await (await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'summary', question: 'What research is there on rural burglary?'})})).json();
  await settle();
  const {result} = await (await call('/jobs/' + id, {headers: {'X-Assistant-Token': token}})).json();
  assert.equal(result.stats.kept, 2);
  assert.equal(result.stats.candidates, 3);
  assert.deepEqual(result.stats.countries, [['England', 1]]);
  assert.ok(!result.landscape.overview.includes('R7'));
  assert.deepEqual(result.landscape.start_with.map(s => s.ref), ['R1']);
});

test('search mode needs only two model calls', async () => {
  const {model, call, settle} = await setup();
  await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'search', question: 'rural burglary prevention'})});
  await settle();
  assert.deepEqual(model.calls, ['plan', 'screen']);
});

test('requests without the proxy secret, bad tokens and bad input are refused', async () => {
  const {call, assistant} = await setup();
  const bare = await assistant.handle(new Request('https://x/functions/v1/research-assistant/status'), {clientIp: '1.1.1.1'});
  assert.equal(bare.status, 401);
  assert.equal((await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'essay', question: 'rural burglary prevention'})})).status, 400);
  assert.equal((await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'search', question: 'short'})})).status, 400);
  const {id} = await (await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'search', question: 'rural burglary prevention'})})).json();
  assert.equal((await call('/jobs/' + id, {headers: {'X-Assistant-Token': 'x'.repeat(40)}})).status, 404);
  assert.equal((await call('/internal/continue', {method: 'POST', body: JSON.stringify({id}), headers: {'X-Internal-Token': 'wrong'}})).status, 404);
});

test('per-person limits, open requests and spending caps refuse new jobs', async () => {
  const check = limitCheck('report');
  const s = {enabled: true, per_ip_daily: {summary: 8, report: 3}, max_running: 3, reserve_usd: {report: 2.5}, daily_cap_usd: 10, monthly_cap_usd: 40};
  const u = {ip_mode: 0, ip_open: 0, open: 0, day_usd: 0, month_usd: 0};
  assert.equal(check(s, u), null);
  assert.equal(check({...s, enabled: false}, u), 'disabled');
  assert.equal(check(s, {...u, ip_mode: 19}), null, 'members get 20 full reports a day');
  assert.equal(check(s, {...u, ip_mode: 20}), 'member_limit');
  assert.equal(limitCheck('summary')(s, {...u, ip_mode: 8}), 'ip_limit');
  assert.equal(check(s, {...u, ip_open: 1}), 'ip_open');
  assert.equal(check(s, {...u, open: 3}), 'busy');
  assert.equal(check(s, {...u, day_usd: 8}), 'daily_cap');
  assert.equal(check(s, {...u, month_usd: 38}), 'monthly_cap');
  const db = fakeDb();
  db.config.proxy_key_hash = await sha256(PROXY);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const pending = [];
  const assistant = createAssistant({db, callModel: async () => { await held; throw new Error('stop'); }, fetchImpl: searchFetch, waitUntil: p => pending.push(p)});
  const post = () => assistant.handle(new Request('https://x/functions/v1/research-assistant/jobs', {method: 'POST', headers: {'X-IDEBP-Assistant-Key': PROXY}, body: JSON.stringify({mode: 'search', question: 'rural burglary prevention'})}), {clientIp: '7.7.7.7'});
  assert.equal((await post()).status, 201);
  const second = await post();
  assert.equal(second.status, 429, 'one open request per person');
  assert.equal((await second.json()).error.code, 'ip_open');
  release();
  while (pending.length) await pending.shift();
});

test('an out-of-scope question ends after planning', async () => {
  const {db, call, settle} = await setup();
  const model = async () => ({json: {in_scope: false, scope_note: 'The assistant answers policing questions.', restated_problem: '', setting: {country: '', area_type: '', organisation: ''}, linked_problems: [], intervention_families: [], queries: []}, usage: {}});
  const pending = [];
  const assistant = createAssistant({db, callModel: model, fetchImpl: searchFetch, waitUntil: p => pending.push(p)});
  const res = await assistant.handle(new Request('https://x/functions/v1/research-assistant/jobs', {method: 'POST', headers: {'X-IDEBP-Assistant-Key': PROXY}, body: JSON.stringify({mode: 'search', question: 'Best recipe for a cake please'})}), {clientIp: '9.9.9.9'});
  const {id} = await res.json();
  while (pending.length) await pending.shift();
  assert.equal(db.jobs.get(id).result.outOfScope, true);
  await settle();
  void call;
});

test('a failing stage is retried, then fails with a clear message', async () => {
  const db = fakeDb();
  db.config.proxy_key_hash = await sha256(PROXY);
  const pending = [];
  const assistant = createAssistant({db, callModel: async () => { throw new Error('overloaded'); }, fetchImpl: searchFetch, waitUntil: p => pending.push(p)});
  const {id} = await (await assistant.handle(new Request('https://x/functions/v1/research-assistant/jobs', {method: 'POST', headers: {'X-IDEBP-Assistant-Key': PROXY}, body: JSON.stringify({mode: 'search', question: 'rural burglary prevention'})}), {clientIp: '5.5.5.5'})).json();
  while (pending.length) await pending.shift();
  for (let i = 0; i < 4 && db.jobs.get(id).status !== 'failed'; i++) await assistant.run(id);
  assert.equal(db.jobs.get(id).status, 'failed');
  assert.match(db.jobs.get(id).error, /could not complete/);
});

test('core helpers: merging, citations, costs and questions', () => {
  const merged = mergeCandidates([{results: [row(1), row(2), {id: '', title: 'x'}]}, {results: [row(2), {...row(9), url: 'https://example.org/study-1/'}]}]);
  assert.deepEqual(merged.map(r => r.id), ['rec-1', 'rec-2'], 'duplicates by id and URL merge');
  assert.deepEqual(merged.map(r => r.hits), [2, 2]);
  assert.equal(merged[0].year, 2001);
  const known = new Set(['R1', 'R2']), removed = new Set();
  assert.equal(cleanCitations('Shown [R1, R5] and [R7].', known, removed), 'Shown [R1] and.');
  assert.deepEqual([...removed], ['R5', 'R7']);
  assert.deepEqual(citationsIn('a [R1; R2] b [R3]'), ['R1', 'R2', 'R3']);
  assert.equal(costOf({input_tokens: 1e6, output_tokens: 1e6}, {input: 4, output: 20, cache_write: 5, cache_read: 0.4}), 24);
  assert.equal(validQuestion('  hi  '), null);
  assert.equal(validQuestion('How   do we reduce\u0000 theft?'), 'How do we reduce theft?');
  const records = applyScreening([{id: 'a'}, {id: 'b'}], {selected: [{c: 'C2', relevance: 'direct', theme: 'T', design: 'Qualitative study', country: 'Spain', note: 'n'}]}, 5);
  assert.equal(records[0].ref, 'R1');
  const stats = landscapeStats(10, [{year: 2001, design: 'Qualitative study', country: 'Spain', source: 'S', relevance: 'direct', theme: 'T'}, {year: null, design: 'Qualitative study', country: '', source: 'S', relevance: 'related', theme: 'T'}], new Date('2026-12-13'));
  assert.equal(stats.years.missing, 1);
  assert.deepEqual(stats.decades, [['2000s', 1]]);
  const final = finaliseReport(structuredClone(REPORT), [{ref: 'R1'}, {ref: 'R2'}], null);
  assert.equal(final.checks.reviewVerdict, 'Not run');
});

test('job views expose progress but not internal data', () => {
  const view = jobView({id: 'x', mode: 'report', question: 'q', status: 'running', stage: 'verify', progress: 'p', data: {secret: 1}, token_hash: 'h', ip_hash: 'i'});
  assert.equal(view.step, 5);
  assert.equal(view.steps, 7);
  assert.ok(!('data' in view) && !('token_hash' in view) && !('ip_hash' in view));
});

test('output schemas meet structured-output rules: closed objects with every property required', () => {
  const walk = (s) => {
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(Object.keys(s.properties).sort(), [...s.required].sort()); Object.values(s.properties).forEach(walk); }
    if (s.type === 'array') walk(s.items);
  };
  [PLAN_SCHEMA, SCREEN_SCHEMA, LANDSCAPE_SCHEMA, REPORT_SCHEMAS.emmie, REPORT_SCHEMAS.sara, VERIFY_SCHEMA].forEach(walk);
});

test('the Worker route forwards only known routes with the proxy secret, checks origin and keeps the secret server-side', async () => {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => { calls.push({url, init}); return Response.json({id: 'x', token: 't'}, {status: 201}); };
  try {
    const env = {ASSISTANT_PROXY_SECRET: PROXY};
    assert.equal((await handleAssistant(new Request('https://www.id-ebp.org/api/assistant/status'), {}, {})).status, 503, 'no secret configured');
    assert.equal((await handleAssistant(new Request('https://www.id-ebp.org/api/assistant/other'), {}, env)).status, 404);
    assert.equal((await handleAssistant(new Request('https://www.id-ebp.org/api/assistant/jobs', {method: 'POST', body: '{}', headers: {Origin: 'https://evil.example'}}), {}, env)).status, 403);
    const ok = await handleAssistant(new Request('https://www.id-ebp.org/api/assistant/jobs', {method: 'POST', body: JSON.stringify({mode: 'search', question: 'rural burglary', extra: 'dropped'}), headers: {Origin: 'https://www.id-ebp.org', 'CF-Connecting-IP': '8.8.8.8'}}), {'X-Frame-Options': 'DENY'}, env);
    assert.equal(ok.status, 201);
    assert.equal(ok.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(calls[0].init.headers['X-IDEBP-Assistant-Key'], PROXY);
    assert.equal(calls[0].init.headers['X-IDEBP-Client-IP'], '8.8.8.8');
    assert.deepEqual(JSON.parse(calls[0].init.body), {mode: 'search', question: 'rural burglary'});
    assert.ok(!JSON.stringify(await ok.json()).includes(PROXY));
    const human = await handleAssistant(new Request('https://www.id-ebp.org/api/assistant/jobs', {method: 'POST', body: JSON.stringify({mode: 'report', question: 'rural burglary'}), headers: {Origin: 'https://www.id-ebp.org'}}), {}, {...env, AUTH_HUMAN_CHECK_REQUIRED: 'true', TURNSTILE_SECRET: 's', TURNSTILE_SITE_KEY: 'k'}, {session: async () => Response.json({user: {id: MEMBER}})});
    assert.equal(human.status, 400, 'reports need the human check when it is switched on');
  } finally { global.fetch = original; }
});

test('the page escapes model output and keeps the signposting notice', async () => {
  const js = await readFile(new URL('../public/assistant.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../public/assistant.html', import.meta.url), 'utf8');
  assert.match(js, /const esc =/);
  assert.match(html, /does not produce or endorse it/);
  assert.equal(printable('“Quote” — ≥ 5 Ω'), '"Quote" - >= 5 ?');
});

test('a full report can follow the SARA model instead of EMMIE', async () => {
  const {model, call, settle} = await setup();
  const bad = await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'report', question: 'How can we reduce burglaries in rural areas?', framework: 'other'})});
  assert.equal(bad.status, 400);
  const created = await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'report', question: 'How can we reduce burglaries in rural areas?', framework: 'sara'})});
  const {id, token, framework} = await created.json();
  assert.equal(framework, 'sara');
  await settle();
  assert.equal(model.params.draft.schema, REPORT_SCHEMAS.sara);
  assert.ok(JSON.stringify(model.params.draft.content).includes('Scanning, Analysis, Response, Assessment'));
  assert.ok(model.params.verify.content.at(-1).text.includes('SARA problem-solving model'));
  const view = await (await call('/jobs/' + id, {headers: {'X-Assistant-Token': token}})).json();
  assert.equal(view.result.framework, 'sara');
});

test('Maryland levels agree with the screened design', () => {
  assert.equal(smsFor({design: 'Randomised controlled trial', sms: 'Level 2'}), 'Level 5');
  assert.equal(smsFor({design: 'Quasi-experimental study', sms: 'Level 5'}), 'Level 4');
  assert.equal(smsFor({design: 'Systematic review or meta-analysis', sms: 'Level 4'}), 'Not applicable');
  assert.equal(smsFor({design: 'Observational or correlational study', sms: 'Level 1'}), 'Level 1');
  assert.equal(smsFor({design: 'Not clear from the record', sms: 'nonsense'}), 'Not applicable');
});

test('full reports need a signed-in member and are counted per member', async () => {
  const {db, call} = await setup();
  const anonymous = await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'report', question: 'How can we reduce burglaries in rural areas?'})}, '1.2.3.4', '');
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error.code, 'sign_in_required');
  assert.equal((await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'search', question: 'rural burglary prevention'})}, '1.2.3.4', '')).status, 201, 'search stays open to everyone');
  const status = await (await call('/status', {}, '1.2.3.4', '')).json();
  assert.equal(status.remaining.report, 0);
  assert.equal(status.limits.report, 20);
  assert.equal(status.reportRequiresSignIn, true);
  const one = await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'report', question: 'How can we reduce burglaries in rural areas?'})}, '1.2.3.4');
  const two = await call('/jobs', {method: 'POST', body: JSON.stringify({mode: 'search', question: 'rural burglary prevention'})}, '1.2.3.4');
  assert.equal(one.status, 201);
  const jobs = [...db.jobs.values()];
  const report = jobs.find(j => j.mode === 'report'), search = jobs.filter(j => j.mode === 'search').at(-1);
  assert.notEqual(report.ip_hash, search.ip_hash, 'reports are keyed to the member, not the connection');
  assert.equal(two.status, 201);
});

test('the Worker asks for sign-in before a full report and forwards the member', async () => {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => { calls.push({url, init}); return Response.json(String(url).endsWith('/status') ? {enabled: true, remaining: {report: 20}} : {id: 'x', token: 't'}, {status: String(url).endsWith('/status') ? 200 : 201}); };
  const env = {ASSISTANT_PROXY_SECRET: PROXY};
  const post = () => new Request('https://www.id-ebp.org/api/assistant/jobs', {method: 'POST', body: JSON.stringify({mode: 'report', question: 'rural burglary'}), headers: {Origin: 'https://www.id-ebp.org'}});
  try {
    const signedOut = await handleAssistant(post(), {}, env, {session: async () => Response.json({user: null})});
    assert.equal(signedOut.status, 401);
    assert.equal((await signedOut.json()).error.code, 'sign_in_required');
    assert.equal(calls.length, 0);
    const session = async () => Response.json({user: {id: MEMBER}}, {headers: {'Set-Cookie': 'idebp_session=new; Path=/; HttpOnly'}});
    const signedIn = await handleAssistant(post(), {}, env, {session});
    assert.equal(signedIn.status, 201);
    assert.equal(calls[0].init.headers['X-IDEBP-Member'], MEMBER);
    assert.match(signedIn.headers.get('Set-Cookie'), /idebp_session=new/, 'a refreshed session cookie reaches the browser');
    const status = await (await handleAssistant(new Request('https://www.id-ebp.org/api/assistant/status'), {}, env, {session})).json();
    assert.equal(status.signedIn, true);
    const failing = await handleAssistant(post(), {}, env, {session: async () => { throw Error('down'); }});
    assert.equal(failing.status, 401, 'an account outage does not open reports to everyone');
  } finally { global.fetch = original; }
});
