// ID-EBP Research Assistant job service. Runs inside the research-assistant
// Supabase Edge Function; dependencies are passed in so the Node tests can supply
// fakes. Only the website Worker (holding the proxy secret) can create or read jobs.
import {MODES, STAGE_PROGRESS, SYSTEM_PROMPT, PLAN_SCHEMA, SCREEN_SCHEMA, LANDSCAPE_SCHEMA, REPORT_SCHEMAS, VERIFY_SCHEMA, FRAMEWORKS, frameworkOf,
  planPrompt, screenPrompt, landscapePrompt, draftPrompt, verifyPrompt, revisePrompt, recordBlock, mergeCandidates,
  applyScreening, landscapeStats, finaliseReport, cleanAll, costOf, validQuestion, publicRecord} from './assistant-core.mjs';

const LEASE_SECONDS = 400;
// A heavy stage is started only if this invocation has run for less than this;
// otherwise the job continues in a fresh invocation.
const CHAIN_AFTER_MS = 45_000;
const HEAVY = new Set(['screen', 'landscape', 'draft', 'verify', 'revise']);
const MAX_ATTEMPTS = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});
const failure = (status, code, message) => json({error: {code, message}}, status);

export class StageError extends Error {
  /** @param {string} message @param {{retryable?: boolean, userMessage?: string}} [options] */
  constructor(message, {retryable = false, userMessage} = {}) { super(message); this.retryable = retryable; this.userMessage = userMessage; }
}

const REFUSALS = {
  disabled: [503, 'The research assistant is switched off at the moment. Please try again later.'],
  sign_in_required: [401, 'Full reports are for members. Sign in or register free to request one.'],
  ip_limit: [429, 'You have reached today\'s limit for this kind of request. Limits keep the service free for everyone; please try again tomorrow.'],
  ip_open: [429, 'You already have a request in progress. Please wait for it to finish.'],
  busy: [503, 'The research assistant is busy. Please try again in a few minutes.'],
  daily_cap: [503, 'The research assistant has reached its daily limit. Please try again tomorrow.'],
  monthly_cap: [503, 'The research assistant has reached its monthly limit. It will be available again next month.']
};

// Full reports need a signed-in member and are counted per member, not per connection.
export const MEMBER_REPORTS_PER_DAY = 20;
export const dailyLimit = (settings, mode, member = false) => mode === 'report' && member ? Number(settings?.member_daily?.report ?? MEMBER_REPORTS_PER_DAY) : Number(settings?.per_ip_daily?.[mode] ?? 0);
const MEMBER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function limitCheck(mode, {member = false} = {}) {
  return (settings, usage) => {
    if (!settings?.enabled) return 'disabled';
    if (usage.ip_mode >= dailyLimit(settings, mode, member)) return 'ip_limit';
    if (usage.ip_open >= 1) return 'ip_open';
    if (usage.open >= settings.max_running) return 'busy';
    const reserve = Number(settings.reserve_usd?.[mode] ?? 1);
    if (usage.day_usd + reserve > Number(settings.daily_cap_usd)) return 'daily_cap';
    if (usage.month_usd + reserve > Number(settings.monthly_cap_usd)) return 'monthly_cap';
    return null;
  };
}

export function jobView(job) {
  const mode = MODES[job.mode];
  const stages = mode.stages;
  const index = job.status === 'done' ? stages.length : Math.max(0, stages.indexOf(job.stage));
  return {
    id: job.id, mode: job.mode, question: job.question, status: job.status,
    stage: job.stage, progress: job.progress, step: Math.min(index + 1, stages.length), steps: stages.length,
    stages: stages.map(s => STAGE_PROGRESS[s]),
    createdAt: job.created_at, finishedAt: job.finished_at,
    error: job.status === 'failed' ? (job.error || 'The request could not be completed.') : null,
    result: job.status === 'done' ? job.result : null
  };
}

export function createAssistant({db, callModel, fetchImpl = fetch, waitUntil, continueUrl, now = () => Date.now(), log = () => {}, proxyKeyHash = ''}) {
  async function settingsOrNull() { try { return await db.settings(); } catch { return null; } }

  async function model(job, stage, settings, {effort, content, schema, maxTokens}) {
    const started = now();
    const reply = await callModel({model: settings.model, effort, system: SYSTEM_PROMPT, content, schema, maxTokens});
    const cost = costOf(reply.usage, settings.prices);
    await db.addCall(job.id, {stage, model: reply.model || settings.model, effort, ms: now() - started, cost,
      input: reply.usage?.input_tokens || 0, output: reply.usage?.output_tokens || 0,
      cacheRead: reply.usage?.cache_read_input_tokens || 0, cacheWrite: reply.usage?.cache_creation_input_tokens || 0});
    return reply.json;
  }

  const recordsContent = (records, prompt) => [
    {type: 'text', text: `<records>\n${recordBlock(records)}\n</records>`, cache_control: {type: 'ephemeral'}},
    {type: 'text', text: prompt}
  ];

  async function search(endpoint, query, page) {
    const url = new URL(endpoint);
    url.searchParams.set('q', query.slice(0, 200));
    if (page > 1) url.searchParams.set('page', String(page));
    const reply = await fetchImpl(url.href, {signal: AbortSignal.timeout(15_000), redirect: 'error', headers: {'User-Agent': 'IDEBP-ResearchAssistant'}});
    if (!reply.ok) throw new Error('search ' + reply.status);
    const data = await reply.json();
    if (!Array.isArray(data?.results)) throw new Error('search shape');
    return {q: query, page, total: Number(data.total) || 0, catalogueTotal: Number(data.catalogueTotal) || null, results: data.results.slice(0, 20)};
  }

  // Each stage returns {next, data} or {result} when the job is complete.
  const STAGES = {
    async plan(job, settings) {
      const plan = await model(job, 'plan', settings, {effort: settings.effort.plan || 'low', content: planPrompt(job.question, job.mode), schema: PLAN_SCHEMA, maxTokens: 12000});
      plan.queries = (plan.queries || []).map(q => ({q: String(q.q || '').trim().slice(0, 120), purpose: String(q.purpose || '').slice(0, 200)})).filter(q => q.q).slice(0, 10);
      if (!plan.in_scope) return {result: {outOfScope: true, message: plan.scope_note || 'The research assistant can help with questions about policing, crime and community safety.'}};
      if (!plan.queries.length) plan.queries = [{q: job.question.slice(0, 120), purpose: 'The question as written'}];
      return {data: {plan}};
    },
    async retrieve(job, settings) {
      const {plan} = job.data, extra = MODES[job.mode].extraPages;
      const tasks = plan.queries.flatMap((q, i) => [[q.q, 1], ...(i < extra ? [[q.q, 2]] : [])]);
      const results = [];
      for (let i = 0; i < tasks.length; i += 4) {
        results.push(...await Promise.allSettled(tasks.slice(i, i + 4).map(([q, page]) => search(settings.search_endpoint, q, page))));
      }
      const ok = results.filter(r => r.status === 'fulfilled').map(r => r.value);
      if (!ok.length) throw new StageError('All catalogue searches failed', {retryable: true});
      const candidates = mergeCandidates(ok, 180);
      const queries = plan.queries.map(q => ({...q, total: ok.find(s => s.q === q.q)?.total ?? null}));
      const retrieval = {queries, searches: ok.length, failed: results.length - ok.length, catalogueTotal: ok.find(s => s.catalogueTotal)?.catalogueTotal || null};
      if (!candidates.length) return {result: {...baseResult(job, {plan, retrieval}, []), empty: true}};
      return {data: {retrieval, candidates}};
    },
    async screen(job, settings) {
      const {plan, candidates} = job.data, limit = MODES[job.mode].screenLimit;
      const screening = await model(job, 'screen', settings, {effort: settings.effort.screen || 'low', content: screenPrompt(job.question, plan, candidates, limit), schema: SCREEN_SCHEMA, maxTokens: 24000});
      const records = applyScreening(candidates, screening, limit);
      if (!records.length) return {result: {...baseResult(job, job.data, []), empty: true, coverageNote: screening.coverage_note}};
      return {data: {records, themes: screening.themes || [], coverageNote: screening.coverage_note || '', candidates: null, candidateCount: candidates.length}};
    },
    async landscape(job, settings) {
      const {plan, records} = job.data;
      const stats = landscapeStats(job.data.candidateCount, records);
      const landscape = await model(job, 'landscape', settings, {effort: settings.effort.landscape || 'medium', content: recordsContent(records, landscapePrompt(job.question, plan, stats)), schema: LANDSCAPE_SCHEMA, maxTokens: 24000});
      return {data: {stats, landscape}};
    },
    async draft(job, settings) {
      const draft = await model(job, 'draft', settings, {effort: settings.effort.report || 'high', content: recordsContent(job.data.records, draftPrompt(job.question, job.data.plan, job.data.framework)), schema: REPORT_SCHEMAS[frameworkOf(job.data.framework)], maxTokens: 48000});
      return {data: {draft}};
    },
    async verify(job, settings) {
      const review = await model(job, 'verify', settings, {effort: settings.effort.report || 'high', content: recordsContent(job.data.records, verifyPrompt(job.question, job.data.draft, job.data.framework)), schema: VERIFY_SCHEMA, maxTokens: 32000});
      return {data: {review}};
    },
    async revise(job, settings) {
      const {draft, review} = job.data;
      const final = review.verdict === 'Sound' && !review.issues.length ? draft
        : await model(job, 'revise', settings, {effort: settings.effort.report || 'high', content: recordsContent(job.data.records, revisePrompt(job.question, draft, review, job.data.framework)), schema: REPORT_SCHEMAS[frameworkOf(job.data.framework)], maxTokens: 48000});
      return {data: {final}};
    },
    async finish(job) {
      const d = job.data, base = baseResult(job, d, d.records);
      if (job.mode === 'search') return {result: {...base, themes: d.themes, coverageNote: d.coverageNote}};
      if (job.mode === 'summary') {
        const {value: landscape, removed} = cleanAll(d.landscape, d.records);
        landscape.start_with = (landscape.start_with || []).filter(s => d.records.some(r => r.ref === s.ref));
        return {result: {...base, themes: d.themes, coverageNote: d.coverageNote, stats: d.stats, landscape, checks: {citationsRemoved: removed}}};
      }
      const {report, references, checks} = finaliseReport(d.final, d.records, d.review);
      return {result: {...base, framework: frameworkOf(d.framework), report, references: references.map(r => r.ref), checks, review: {verdict: d.review.verdict, overall: d.review.overall, issues: d.review.issues.length}}};
    }
  };

  function baseResult(job, data, records) {
    const plan = data.plan || {};
    return {
      mode: job.mode, question: job.question, generatedAt: new Date(now()).toISOString(),
      interpretation: {restated: plan.restated_problem || '', note: plan.scope_note || '', setting: plan.setting || {}, linkedProblems: plan.linked_problems || [], responses: plan.intervention_families || []},
      queries: data.retrieval?.queries || [], catalogueTotal: data.retrieval?.catalogueTotal || null,
      counts: {candidates: data.candidateCount ?? data.candidates?.length ?? 0, kept: records.length, direct: records.filter(r => r.relevance === 'direct').length, related: records.filter(r => r.relevance === 'related').length},
      records: records.map(publicRecord)
    };
  }

  async function continueLater(id, settings) {
    if (!continueUrl) return;
    try { await fetchImpl(continueUrl, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Internal-Token': settings.internal_token}, body: JSON.stringify({id}), signal: AbortSignal.timeout(10_000)}); }
    catch (error) { log('continue_failed', error?.message); }
  }

  async function run(id) {
    const started = now();
    const settings = await db.settings();
    let job = await db.lease(id, LEASE_SECONDS);
    if (!job) return;
    if (job.stage_attempts >= MAX_ATTEMPTS) { await db.fail(id, 'The research assistant could not complete this request after several attempts. Please try again later.'); return; }
    const leaseId = job.lease_id;
    try {
      while (true) {
        const stage = job.stage;
        if (HEAVY.has(stage) && now() - started > CHAIN_AFTER_MS) { await db.release(id, leaseId, false); await continueLater(id, settings); return; }
        await db.progress(id, leaseId, STAGE_PROGRESS[stage]);
        const outcome = await STAGES[stage](job, settings);
        if (outcome.result) { await db.finish(id, leaseId, outcome.result); return; }
        const stages = MODES[job.mode].stages, next = stages[stages.indexOf(stage) + 1];
        const saved = await db.advance(id, leaseId, {stage: next, progress: STAGE_PROGRESS[next], data: outcome.data});
        if (!saved) return; // lease lost to another invocation
        job = {...job, stage: next, data: {...job.data, ...outcome.data}};
      }
    } catch (error) {
      log('stage_failed', job.stage, error?.message);
      if (error instanceof StageError && !error.retryable) { await db.fail(id, error.userMessage || 'The request could not be completed.'); return; }
      if (job.stage_attempts + 1 >= MAX_ATTEMPTS) { await db.fail(id, error?.userMessage || 'The research assistant could not complete this request. Please try again later.'); return; }
      await db.release(id, leaseId, true);
      await continueLater(id, settings);
    }
  }

  async function handle(request, {clientIp = 'unknown', memberId = ''} = {}) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^.*?\/research-assistant/, '') || '/';
    const settings = await settingsOrNull();
    if (!settings) return failure(503, 'unavailable', 'The research assistant is temporarily unavailable.');

    if (path === '/internal/continue' && request.method === 'POST') {
      if (!sameHash(request.headers.get('X-Internal-Token') || '', settings.internal_token)) return failure(404, 'not_found', 'Not found');
      const {id} = await request.json().catch(() => ({}));
      if (!UUID.test(id || '')) return failure(400, 'bad_request', 'Invalid job');
      waitUntil(run(id).catch(error => log('run_failed', error?.message)));
      return json({accepted: true}, 202);
    }

    const supplied = request.headers.get('X-IDEBP-Assistant-Key') || '';
    const expected = settings.proxy_key_hash || proxyKeyHash;
    if (!expected || supplied.length < 32 || supplied.length > 256 || !sameHash(await sha256(supplied), expected)) return failure(401, 'unauthorised', 'Not authorised');
    const ipHash = await sha256(settings.ip_salt + '|' + clientIp);
    // The member id is set only by the website Worker after it checks the sign-in session.
    const member = MEMBER_ID.test(memberId || '') ? memberId.toLowerCase() : '';
    const memberHash = member ? await sha256(settings.ip_salt + '|member:' + member) : '';

    if (path === '/status' && request.method === 'GET') {
      const usage = await db.usage(ipHash);
      const remaining = Object.fromEntries(Object.keys(MODES).map(m => [m, Math.max(0, dailyLimit(settings, m) - usage[m])]));
      remaining.report = member ? Math.max(0, dailyLimit(settings, 'report', true) - (await db.usage(memberHash)).report) : 0;
      const available = settings.enabled && usage.day_usd < Number(settings.daily_cap_usd) && usage.month_usd < Number(settings.monthly_cap_usd);
      return json({enabled: Boolean(available), member: Boolean(member), remaining, limits: {...settings.per_ip_daily, report: dailyLimit(settings, 'report', true)}, model: settings.model});
    }

    if (path === '/jobs' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const mode = body?.mode, question = validQuestion(body?.question);
      const framework = body?.framework === undefined ? 'emmie' : body.framework;
      if (mode === 'report' && !Object.hasOwn(FRAMEWORKS, framework || '')) return failure(400, 'bad_framework', 'Choose the EMMIE and Maryland Scale framework or the SARA model.');
      if (!Object.hasOwn(MODES, mode || '')) return failure(400, 'bad_mode', 'Choose search, research summary or full report.');
      if (!question) return failure(400, 'bad_question', 'Describe the problem in between 8 and 1,200 characters.');
      if (mode === 'report' && !member) { const [status, message] = REFUSALS.sign_in_required; return failure(status, 'sign_in_required', message); }
      const token = crypto.randomUUID() + crypto.randomUUID().slice(0, 8);
      const created = await db.createJob({mode, question, ipHash: mode === 'report' ? memberHash : ipHash, tokenHash: await sha256(token), check: limitCheck(mode, {member: mode === 'report'}), data: mode === 'report' ? {framework} : {}});
      if (created.refusal) { const [status, message] = REFUSALS[created.refusal]; return failure(status, created.refusal, message); }
      if (Math.random() < 0.02) waitUntil(db.prune().catch(() => {}));
      waitUntil(run(created.job.id).catch(error => log('run_failed', error?.message)));
      return json({id: created.job.id, token, mode, ...(mode === 'report' ? {framework} : {})}, 201);
    }

    const match = path.match(/^\/jobs\/([0-9a-f-]{36})$/);
    if (match && request.method === 'GET') {
      const token = request.headers.get('X-Assistant-Token') || '';
      const job = UUID.test(match[1]) ? await db.getJob(match[1]) : null;
      if (!job || token.length < 20 || token.length > 100 || !sameHash(await sha256(token), job.token_hash)) return failure(404, 'not_found', 'This request was not found. It may have expired.');
      // A job whose invocation stopped (for example after a platform restart) resumes when it is next read.
      if (['queued', 'running'].includes(job.status) && (!job.lease_until || new Date(job.lease_until).getTime() < now())) waitUntil(run(job.id).catch(error => log('run_failed', error?.message)));
      return json(jobView(job));
    }
    return failure(404, 'not_found', 'Not found');
  }

  return {handle, run};
}
