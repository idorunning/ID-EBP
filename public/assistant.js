// ID-EBP Research Assistant page. The browser talks only to /api/assistant on this
// site. Results are rendered from the server's JSON with every value escaped.
import {verifyHuman} from './human-check.js';
import {applyLiveStats} from './live-stats.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmt = (n) => Number(n || 0).toLocaleString('en-GB');
const RECENT_KEY = 'idebp-assistant-recent';
const MODE_LABEL = {search: 'Search', summary: 'Research summary', report: 'Full report'};
const BASIS_CLASS = {'Supported by evaluation evidence': '', 'Promising but limited evidence': 'ra-basis--promising', 'Plausible but untested': 'ra-basis--untested'};
let status = null, polling = null, current = null;

function safeHref(value) {
  try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; } catch { return ''; }
}

async function api(path, options = {}) {
  const response = await fetch('/api/assistant' + path, {...options, credentials: 'same-origin', headers: {Accept: 'application/json', ...(options.headers || {})}});
  let data = null;
  try { data = await response.json(); } catch { /* handled below */ }
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || 'The research assistant is temporarily unavailable. Please try again.'), {code: data?.error?.code, status: response.status});
  return data;
}

// ---------- Recent requests (this device only) ----------
function recent() { try { const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(list) ? list.filter(r => r && /^[0-9a-f-]{36}$/.test(r.id) && typeof r.token === 'string') : []; } catch { return []; } }
function remember(entry) { try { localStorage.setItem(RECENT_KEY, JSON.stringify([entry, ...recent().filter(r => r.id !== entry.id)].slice(0, 12))); } catch { /* storage unavailable */ } renderRecent(); }
function renderRecent() {
  const list = recent(), box = $('ra-recent');
  box.hidden = !list.length;
  $('ra-recent-list').innerHTML = list.map(r => `<li><button type="button" data-open="${esc(r.id)}">${esc(r.question)}</button><small>${esc(MODE_LABEL[r.mode] || '')} · ${esc(new Date(r.createdAt).toLocaleString('en-GB', {dateStyle: 'medium', timeStyle: 'short'}))}</small></li>`).join('');
}

// ---------- Status and allowance ----------
async function loadStatus() {
  const service = $('ra-service');
  try {
    status = await api('/status');
    service.textContent = status.enabled ? '' : 'The research assistant is not available at the moment. Please try again later.';
    showAllowance();
  } catch (error) {
    status = null;
    service.textContent = error.message;
  }
}
const FRAMEWORK_KEY = 'idebp-assistant-framework';
const SIGN_IN = '/login?next=research-assistant';
function showAllowance() {
  const data = new FormData($('ra-form')), mode = data.get('mode');
  $('ra-frameworks').hidden = mode !== 'report';
  try { if (data.get('framework')) localStorage.setItem(FRAMEWORK_KEY, data.get('framework')); } catch {}
  const left = status?.remaining?.[mode];
  if (mode === 'report' && status && !status.signedIn) { $('ra-allowance').innerHTML = `Full reports are for members. <a href="${SIGN_IN}">Sign in or create a free account</a>.`; return; }
  if (mode === 'report' && typeof left === 'number') { $('ra-allowance').textContent = left > 0 ? `${left} full report${left === 1 ? '' : 's'} left today on your account.` : 'No full reports left today on your account.'; return; }
  $('ra-allowance').textContent = typeof left === 'number' ? (left > 0 ? `${left} ${MODE_LABEL[mode].toLowerCase()} request${left === 1 ? '' : 's'} left today on this connection.` : `No ${MODE_LABEL[mode].toLowerCase()} requests left today on this connection.`) : '';
}

// ---------- Submitting and following a request ----------
async function submit(event) {
  event.preventDefault();
  const form = $('ra-form'), question = $('ra-question').value.trim(), mode = new FormData(form).get('mode'), framework = new FormData(form).get('framework') || 'emmie';
  if (question.length < 8) { notice('Describe the problem in a little more detail, in at least a short sentence.'); $('ra-question').focus(); return; }
  if (mode === 'report' && status && !status.signedIn) { notice('Full reports are for ID-EBP members. Sign in, or create a free account, to run one.', false, true); return; }
  notice('');
  const button = $('ra-submit');
  button.disabled = true;
  try {
    const headers = {'Content-Type': 'application/json'};
    if (status?.humanCheck?.required && mode !== 'search') headers['X-IDEBP-Human-Token'] = await verifyHuman(status.humanCheck.sitekey, {action: 'assistant', reason: 'This short check stops automated use, which keeps the research assistant free for everyone.'});
    const job = await api('/jobs', {method: 'POST', headers, body: JSON.stringify(mode === 'report' ? {mode, question, framework} : {mode, question})});
    const entry = {id: job.id, token: job.token, mode, question, createdAt: new Date().toISOString()};
    remember(entry);
    history.replaceState(null, '', `#job=${job.id}.${job.token}`);
    follow(entry);
    loadStatus();
  } catch (error) {
    if (error.code === 'sign_in_required') { notice(error.message, false, true); return; }
    notice(error.code === 'human_check_failed' || error.message === 'human_check_failed' ? 'The quick check was not completed. Please try again.' : error.message);
  } finally { button.disabled = false; }
}

function notice(message, retry, signIn) {
  const box = $('ra-notice');
  box.hidden = !message;
  box.innerHTML = message ? `<p>${esc(message)}</p>${retry ? '<button type="button" class="ra-secondary" data-retry>Try again</button>' : ''}${signIn ? `<p><a href="${SIGN_IN}">Sign in or create a free account</a></p>` : ''}` : '';
}

function follow(entry) {
  clearTimeout(polling);
  current = entry;
  $('ra-result').hidden = true;
  $('ra-result').innerHTML = '';
  showProgress({progress: 'Starting', stages: [], step: 0});
  $('ra-progress').scrollIntoView({behavior: 'smooth', block: 'start'});
  const started = Date.now();
  let failures = 0;
  const tick = async () => {
    if (current !== entry) return;
    try {
      const job = await api('/jobs/' + entry.id, {headers: {'X-Assistant-Token': entry.token}});
      failures = 0;
      if (job.status === 'done') { $('ra-progress').hidden = true; render(job.result, entry); return; }
      if (job.status === 'failed') { $('ra-progress').hidden = true; notice(job.error); return; }
      showProgress(job);
    } catch (error) {
      if (error.status === 404) { $('ra-progress').hidden = true; notice(error.message); return; }
      if (++failures > 8) { $('ra-progress').hidden = true; notice('The connection was lost. Your request may still be running.', true); return; }
    }
    polling = setTimeout(tick, Date.now() - started > 60000 ? 5000 : 2500);
  };
  tick();
}

function showProgress(job) {
  $('ra-progress').hidden = false;
  $('ra-progress-title').textContent = job.progress || 'Working';
  $('ra-steps').innerHTML = (job.stages || []).map((label, i) => `<li data-state="${i + 1 < job.step ? 'done' : i + 1 === job.step ? 'active' : 'waiting'}">${esc(label)}</li>`).join('');
}

// ---------- Rendering ----------
function cite(text, records) {
  const known = new Set(records.map(r => r.ref));
  return esc(text).replace(/\[(R\d+(?:\s*[,;]\s*R\d+)*)\]/g, (_, inner) => '[' + inner.split(/[,;]/).map(s => s.trim()).map(ref => known.has(ref) ? `<a class="ra-cite" href="#rec-${ref}" title="${esc(records.find(r => r.ref === ref)?.title || '')}">${ref}</a>` : ref).join(', ') + ']');
}
const prose = (text, records, cls = 'ra-prose') => text ? `<p class="${cls}">${cite(text, records)}</p>` : '';

function recordCard(r, {heading = 'h4', showNote = true} = {}) {
  const href = safeHref(r.url);
  const meta = [r.authors, r.year, r.source].filter(Boolean).map(esc).join(' · ');
  const tags = [`<span class="ra-tag ${r.relevance === 'direct' ? 'ra-tag--direct' : ''}">${r.relevance === 'direct' ? 'Directly relevant' : 'Related'}</span>`, r.design && r.design !== 'Not clear from the record' ? `<span class="ra-tag">${esc(r.design)}</span>` : '', r.sms && r.sms !== 'Not applicable' ? `<span class="ra-tag" title="Maryland Scientific Methods Scale">Maryland ${esc(r.sms)}</span>` : '', r.country ? `<span class="ra-tag">${esc(r.country)}</span>` : ''].join('');
  return `<article class="ra-record" id="rec-${esc(r.ref)}"><div class="ra-record-top"><span class="ra-ref">${esc(r.ref)}</span>${tags}</div>
   <${heading}>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(r.title)} <span aria-hidden="true">↗</span></a>` : esc(r.title)}</${heading}>
   ${r.originalTitle ? `<p class="ra-meta">Original title: <span lang="${esc(r.language || '')}">${esc(r.originalTitle)}</span></p>` : ''}${meta ? `<p class="ra-meta">${meta}</p>` : ''}${showNote && r.note ? `<p class="ra-note">${esc(r.note)}</p>` : ''}
   <p class="ra-record-links">${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">Open the original</a>` : ''}${r.sourceSlug ? `<a href="/source/${encodeURIComponent(r.sourceSlug)}">Publisher profile on ID-EBP</a>` : ''}</p></article>`;
}

function docHead(result, kind, title) {
  const date = new Date(result.generatedAt).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'});
  return `<header class="ra-doc-head"><p class="ra-doc-brand"><span>ID-EBP Research Assistant</span><span>International Directory of Evidence-Based Policing</span></p>
   <p class="ra-doc-kind">${esc(kind)}</p><h2>${esc(title)}</h2><p class="ra-doc-q">Question: ${esc(result.question)}</p><p class="ra-doc-date">Prepared ${esc(date)} from the ID-EBP research catalogue</p></header>`;
}

function interpretation(result) {
  const i = result.interpretation || {}, setting = [i.setting?.country, i.setting?.area_type, i.setting?.organisation].filter(Boolean).join(', ');
  return `<section class="ra-section"><h3>How the question was read</h3>${i.restated ? `<p class="ra-prose">${esc(i.restated)}</p>` : ''}${setting ? `<p class="ra-small"><strong>Setting:</strong> ${esc(setting)}</p>` : ''}
   ${i.linkedProblems?.length ? `<p class="ra-small"><strong>Linked problems searched:</strong></p><ul class="ra-chips">${i.linkedProblems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
   ${i.responses?.length ? `<p class="ra-small"><strong>Responses searched:</strong></p><ul class="ra-chips">${i.responses.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
   ${result.queries?.length ? `<details><summary class="ra-small">Catalogue searches run (${result.queries.length})</summary><ul class="ra-list ra-small">${result.queries.map(q => `<li><strong>${esc(q.q)}</strong>${q.total != null ? ` (${fmt(q.total)} matching records)` : ''}: ${esc(q.purpose)}</li>`).join('')}</ul></details>` : ''}</section>`;
}

function figures(result) {
  const c = result.counts;
  return `<div class="ra-figures"><div class="ra-figure"><strong>${fmt(c.candidates)}</strong><span>records found by the searches</span></div><div class="ra-figure"><strong>${fmt(c.kept)}</strong><span>judged relevant and kept</span></div><div class="ra-figure"><strong>${fmt(c.direct)}</strong><span>directly about the problem</span></div><div class="ra-figure"><strong>${fmt(c.related)}</strong><span>on linked problems or settings</span></div></div>`;
}

function byTheme(result) {
  const themes = (result.themes || []).map(t => t.name);
  const extra = [...new Set(result.records.map(r => r.theme))].filter(t => !themes.includes(t));
  return [...themes, ...extra].map(name => ({name, description: result.themes?.find(t => t.name === name)?.description || '', records: result.records.filter(r => r.theme === name)})).filter(t => t.records.length);
}

function footer() {
  return `<footer class="ra-doc-foot">Prepared by the ID-EBP Research Assistant, which uses an AI model (Anthropic Claude) to search and read catalogue records. It reads catalogue summaries, not full texts, and its output can contain errors: check the original research before relying on any finding. ID-EBP signposts research and does not produce, rate or endorse it. The research belongs to its authors and publishers. ID-EBP is a Thinking About Policing project: www.id-ebp.org.</footer>`;
}

function toolbar(result, pdf) {
  return `<div class="ra-bar"><p>${esc(MODE_LABEL[result.mode])} · ${fmt(result.counts?.kept)} records</p><div>${pdf ? '<button type="button" class="ra-secondary" data-pdf>Download PDF</button>' : ''}<button type="button" class="ra-secondary" data-print>Print</button><button type="button" class="ra-secondary" data-copy>Copy link</button><button type="button" class="ra-secondary" data-new>New question</button></div></div>`;
}

function renderSearch(result) {
  return `${toolbar(result, false)}<article class="ra-doc">${docHead(result, 'Search', 'Research records for your question')}<div class="ra-doc-body">
   <section class="ra-section"><h3>What was found</h3>${figures(result)}${result.coverageNote ? `<p class="ra-prose">${esc(result.coverageNote)}</p>` : ''}<p class="ra-small">Records are grouped by theme. Directly relevant records come first within each theme. Notes describe what each record covers; they are not an appraisal of its quality.</p></section>
   ${byTheme(result).map(t => `<section class="ra-section ra-theme"><h4>${esc(t.name)} <span class="ra-small">(${t.records.length})</span></h4>${t.description ? `<p>${esc(t.description)}</p>` : ''}${t.records.map(r => recordCard(r, {heading: 'h5'})).join('')}</section>`).join('')}
   ${interpretation(result)}
   <section class="ra-section"><h3>Want more?</h3><p class="ra-prose">Ask for a research summary to see the extent of the research, or a full report for a cited analysis with short, medium and long-term options.</p></section>
  </div>${footer()}</article>`;
}

function bars(pairs, max = 10) {
  const top = pairs.slice(0, max), most = Math.max(1, ...top.map(p => p[1]));
  return `<div class="ra-bars">${top.map(([label, n]) => `<div><span>${esc(label)}</span><i style="width:${Math.round(n / most * 100)}%"></i><b>${fmt(n)}</b></div>`).join('')}</div>`;
}
function yearChart(stats) {
  const years = stats.years;
  if (!years.earliest) return '';
  const from = Math.max(years.earliest, years.latest - 29), counts = [];
  for (let y = from; y <= years.latest; y++) counts.push([y, years.byYear?.[y] || 0]);
  const before = Object.entries(years.byYear || {}).filter(([y]) => Number(y) < from).reduce((s, [, n]) => s + n, 0);
  const most = Math.max(1, ...counts.map(c => c[1]));
  return `<div class="ra-years" role="img" aria-label="Relevant records by publication year, ${from} to ${years.latest}">${counts.map(([y, n]) => `<i style="height:${Math.round(n / most * 100)}%" title="${y}: ${n}"></i>`).join('')}</div><div class="ra-years-axis"><span>${from}</span><span>${years.latest}</span></div>${before ? `<p class="ra-small">${fmt(before)} relevant records were published before ${from}.</p>` : ''}`;
}

function renderSummary(result) {
  const L = result.landscape, s = result.stats, recs = result.records;
  // Inline styles are blocked by the page's security policy, so chart sizes are set after insertion.
  return `${toolbar(result, true)}<article class="ra-doc">${docHead(result, 'Research summary', 'What research has been done')}<div class="ra-doc-body">
   <section class="ra-section"><h3>Overview</h3>${figures(result)}${(L.overview || '').split(/\n\n+/).map(p => prose(p, recs)).join('')}</section>
   <section class="ra-section"><h3>How much research</h3>${prose(L.volume, recs)}${result.catalogueTotal ? `<p class="ra-small">The ID-EBP catalogue holds ${fmt(result.catalogueTotal)} research records in total.</p>` : ''}</section>
   <section class="ra-section"><h3>When it was published</h3>${prose(L.time, recs)}${yearChart(s)}</section>
   <section class="ra-section"><h3>Where it was done</h3>${prose(L.places, recs)}${s.countries.length ? bars(s.countries) : '<p class="ra-small">The records seldom state where the research took place.</p>'}<p class="ra-small">Countries are shown only where a record states or clearly implies where the research took place.</p></section>
   <section class="ra-section"><h3>Types of research</h3>${prose(L.methods, recs)}${bars(s.designs)}${s.sms?.length ? `<h4>Maryland Scientific Methods Scale</h4>${bars(s.sms)}` : ''}<p class="ra-small">Designs and Maryland levels are classified from titles and summaries and may be wrong where a summary is brief. Level 5 is a randomised controlled trial; Level 1 is a correlation at one point in time. Reviews, qualitative work and guidance are not rated.</p></section>
   <section class="ra-section"><h3>Main themes</h3>${(L.themes || []).map(t => `<h4>${esc(t.name)}</h4>${prose(t.summary, recs)}`).join('')}</section>
   ${L.gaps?.length ? `<section class="ra-section"><h3>Gaps in the research</h3><ul class="ra-list">${L.gaps.map(g => `<li>${cite(g, recs)}</li>`).join('')}</ul></section>` : ''}
   ${L.start_with?.length ? `<section class="ra-section"><h3>Where to start reading</h3><ul class="ra-list">${L.start_with.map(x => { const r = recs.find(r => r.ref === x.ref); return r ? `<li><a class="ra-cite" href="#rec-${esc(r.ref)}">${esc(r.ref)}</a> ${esc(r.title)}: ${esc(x.reason)}</li>` : ''; }).join('')}</ul></section>` : ''}
   ${L.next_steps?.length ? `<section class="ra-section"><h3>Taking it further</h3><ul class="ra-list">${L.next_steps.map(g => `<li>${cite(g, recs)}</li>`).join('')}</ul></section>` : ''}
   ${s.sources.length ? `<section class="ra-section"><h3>Publishers</h3>${bars(s.sources, 8)}</section>` : ''}
   ${interpretation(result)}
   <section class="ra-section"><h3>Research records (${recs.length})</h3>${recs.map(r => recordCard(r)).join('')}</section>
  </div>${footer()}</article>`;
}

// EMMIE options use effect to economic; SARA options use addresses, evidence and implementation.
const EMMIE = [['addresses', 'What it targets'], ['evidence', 'Evidence of effect'], ['effect', 'Effect'], ['mechanism', 'Mechanism'], ['moderators', 'Moderators'], ['implementation', 'Implementation'], ['economic', 'Economic cost']];
function option(o, recs) {
  const sms = o.best_sms && o.best_sms !== 'Not applicable' && o.basis !== 'Plausible but untested' ? `<span class="ra-tag" title="Highest Maryland Scientific Methods Scale level among the studies cited">Best study: Maryland ${esc(o.best_sms)}</span>` : '';
  return `<div class="ra-option"><h5>${esc(o.title)}</h5><span class="ra-basis ${BASIS_CLASS[o.basis] || ''}">${esc(o.basis)}</span>${sms}${prose(o.what, recs, '')}
   <dl class="ra-dl ra-emmie">${EMMIE.map(([k, label]) => o[k] ? `<div><dt>${label}</dt><dd>${cite(o[k], recs)}</dd></div>` : '').join('')}<div><dt>Risks</dt><dd>${cite(o.risks, recs)}</dd></div><div><dt>Measuring success</dt><dd>${cite(o.measure, recs)}</dd></div><div><dt>Evidence</dt><dd>${o.refs?.length ? cite('[' + o.refs.join(', ') + ']', recs) : 'No record evaluates this option.'}</dd></div></dl></div>`;
}
const METHOD_COMMON = 'Each study of effect is rated on the Maryland Scientific Methods Scale, from Level 1 (a correlation at one point in time) to Level 5 (a randomised controlled trial). An option is labelled "Supported by evaluation evidence" only where it cites a systematic review, or a study at Level 3 or above, showing a desirable effect. Ratings are made from catalogue titles and summaries, not full texts, and should be checked against the original research.';
const METHOD_NOTES = {
  emmie: 'This report applies two established frameworks to the research records. Each option is assessed with EMMIE, the framework used by the College of Policing What Works Centre for Crime Reduction: Effect, Mechanism, Moderators, Implementation and Economic cost. ' + METHOD_COMMON,
  sara: 'This report follows the SARA problem-solving model used in problem-oriented policing: Scanning (defining the problem), Analysis (its causes and conditions, including offenders, victims or targets, and places), Response (options linked to the analysis) and Assessment (how to tell whether the response worked). It draws on the research records only; a force applying it will need its own local data. ' + METHOD_COMMON
};

function renderReport(result) {
  const R = result.report, recs = result.records, refs = new Set(result.references), checks = result.checks, sara = result.framework === 'sara';
  const groups = [['short_term', 'Short term', 'Can be started or tested within about three months, mostly with existing resources.'], ['medium_term', 'Medium term', 'Changes over about three to twelve months.'], ['long_term', 'Long term', 'Changes over a year or more, often across organisations.']];
  return `${toolbar(result, true)}<article class="ra-doc">${docHead(result, sara ? 'Research Assistant report: SARA model' : 'Research Assistant report: EMMIE and Maryland Scale', R.title)}<div class="ra-doc-body">
   <section class="ra-section"><h3>Summary</h3>${R.summary.map(p => prose(p, recs)).join('')}</section>
   <section class="ra-section"><h3>Scope</h3>${prose(R.scope, recs)}</section>
   <section class="ra-section"><h3>Method</h3><p class="ra-prose">${esc(METHOD_NOTES[sara ? 'sara' : 'emmie'])}</p></section>
   <section class="ra-section"><h3>The evidence used</h3>${figures(result)}${prose(R.evidence_base, recs)}</section>
   ${sara ? `<section class="ra-section"><h3>Scanning: the problem</h3>${(R.scanning || []).map(p => prose(p, recs)).join('')}</section>
   <section class="ra-section"><h3>Analysis: causes and conditions</h3>${(R.analysis || []).map(f => `<h4>${esc(f.heading)}</h4>${f.paragraphs.map(p => prose(p, recs)).join('')}`).join('')}</section>`
   : `<section class="ra-section"><h3>What the research says</h3>${(R.findings || []).map(f => `<h4>${esc(f.heading)}</h4>${f.paragraphs.map(p => prose(p, recs)).join('')}`).join('')}</section>`}
   <section class="ra-section"><h3>Strength of the evidence</h3><p class="ra-prose"><span class="ra-rating">${esc(R.strength.rating)}</span>${cite(R.strength.explanation, recs)}</p></section>
   <section class="ra-section"><h3>${sara ? 'Response options' : 'Options'}</h3><p class="ra-small">Options are grouped by how long they take to put in place${sara ? ' and linked to the analysis' : ' and assessed with EMMIE'}. Each shows how far the research supports it and the highest Maryland level among the studies cited. Timescales are planning estimates, not predictions of results.</p>${groups.map(([key, label, note]) => R.options[key]?.length ? `<div class="ra-option-group"><h4>${label}</h4><p>${note}</p>${R.options[key].map(o => option(o, recs)).join('')}</div>` : '').join('')}</section>
   ${sara && R.assessment ? `<section class="ra-section"><h3>Assessment: measuring the response</h3>${R.assessment.paragraphs.map(p => prose(p, recs)).join('')}${R.assessment.measures?.length ? `<ul class="ra-list">${R.assessment.measures.map(m => `<li>${cite(m, recs)}</li>`).join('')}</ul>` : ''}</section>` : ''}
   ${R.gaps.length ? `<section class="ra-section"><h3>Gaps in the evidence</h3><ul class="ra-list">${R.gaps.map(g => `<li>${cite(g, recs)}</li>`).join('')}</ul></section>` : ''}
   <section class="ra-section"><h3>Conclusion</h3>${prose(R.conclusion, recs)}</section>
   <section class="ra-section"><h3>Limitations of this report</h3><ul class="ra-list">${R.limitations.map(g => `<li>${cite(g, recs)}</li>`).join('')}</ul></section>
   <section class="ra-section"><h3>How this report was checked</h3><div class="ra-checks"><ul>
    <li>${fmt(result.counts.candidates)} catalogue records were found by ${fmt(result.queries.length)} searches; ${fmt(checks.recordsSupplied)} were judged relevant and given to the writer. The report cites ${fmt(checks.recordsCited)} of them.</li>
    <li>An independent review pass checked each claim against the records it cites. Its verdict on the draft: ${esc(checks.reviewVerdict)}, with ${fmt(checks.reviewIssues)} issue${checks.reviewIssues === 1 ? '' : 's'} raised${checks.reviewIssueTypes?.length ? ' (' + checks.reviewIssueTypes.map(([t, n]) => `${esc(t.toLowerCase())}: ${n}`).join('; ') + ')' : ''}. The draft was then corrected.</li>
    <li>${checks.citationsRemoved.length ? `Citations to records that were not supplied were removed automatically: ${esc(checks.citationsRemoved.join(', '))}.` : 'Every citation was checked automatically against the records supplied; none needed removing.'}</li>
    ${checks.uncitedFindings.length ? `<li>Points flagged for care: ${esc(checks.uncitedFindings.join('; '))}.</li>` : '<li>Every findings paragraph cites at least one record.</li>'}
   </ul></div></section>
   <section class="ra-section"><h3>References</h3><p class="ra-small">Records cited in this report. Links open the original research on its publisher's website.</p>${recs.filter(r => refs.has(r.ref)).map(r => recordCard(r, {showNote: false})).join('')}</section>
   ${recs.some(r => !refs.has(r.ref)) ? `<section class="ra-section"><details><summary class="ra-small">Other relevant records read but not cited (${recs.filter(r => !refs.has(r.ref)).length})</summary>${recs.filter(r => !refs.has(r.ref)).map(r => recordCard(r)).join('')}</details></section>` : ''}
   ${interpretation(result)}
  </div>${footer()}</article>`;
}

function render(result, entry) {
  const box = $('ra-result');
  box.hidden = false;
  if (result.outOfScope) box.innerHTML = `<div class="ra-notice"><p>${esc(result.message)}</p></div>`;
  else if (result.empty || !result.records?.length) box.innerHTML = `<div class="ra-notice"><p>No relevant research records were found for this question. ${esc(result.coverageNote || '')} Try describing the problem differently or more broadly.</p></div>`;
  else box.innerHTML = result.mode === 'report' ? renderReport(result) : result.mode === 'summary' ? renderSummary(result) : renderSearch(result);
  // Bar and year chart sizes come from data attributes set via CSSOM, which the security policy allows.
  box.querySelectorAll('[style]').forEach(el => { const css = el.getAttribute('style'); el.removeAttribute('style'); const [prop, value] = css.split(':'); el.style.setProperty(prop.trim(), value.replace(';', '').trim()); });
  box.dataset.mode = result.mode;
  box.focus({preventScroll: true});
  box.scrollIntoView({behavior: 'smooth', block: 'start'});
  current = {...entry, result};
}

// ---------- PDF ----------
let jspdfLoading;
function loadJsPdf() {
  if (window.jspdf?.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
  jspdfLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/jspdf.umd.min.js';
    s.onload = () => window.jspdf?.jsPDF ? resolve(window.jspdf.jsPDF) : reject(new Error('PDF library unavailable'));
    s.onerror = () => { jspdfLoading = null; reject(new Error('PDF library unavailable')); };
    document.head.append(s);
  });
  return jspdfLoading;
}
async function logoPng() {
  try {
    const img = new Image();
    img.src = '/assets/brand/id-ebp-approved.webp';
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 768; canvas.height = 384;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch { return null; }
}

async function downloadPdf() {
  const {result} = current || {};
  if (!result) return;
  const button = document.querySelector('[data-pdf]');
  if (button) { button.disabled = true; button.textContent = 'Preparing PDF…'; }
  try {
    const [JsPDF, logo] = await Promise.all([loadJsPdf(), logoPng()]);
    const {buildPdf} = await import('./assistant-pdf.js');
    const doc = buildPdf(JsPDF, result, logo);
    const slug = (result.report?.title || result.question).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    doc.save(`id-ebp-${result.mode === 'report' ? 'report' : 'research-summary'}-${slug}.pdf`);
  } catch (error) {
    notice('The PDF could not be created. You can print the page instead.');
  } finally { if (button) { button.disabled = false; button.textContent = 'Download PDF'; } }
}

// ---------- Events ----------
function openFromHash() {
  const match = location.hash.match(/^#job=([0-9a-f-]{36})\.([A-Za-z0-9-]{20,100})$/);
  if (!match) return false;
  const known = recent().find(r => r.id === match[1]);
  follow(known || {id: match[1], token: match[2], mode: '', question: '', createdAt: new Date().toISOString()});
  return true;
}

document.addEventListener('click', async (event) => {
  const t = event.target.closest('button');
  if (!t) return;
  if (t.dataset.example) { $('ra-question').value = t.dataset.example; $('ra-question').focus(); }
  else if (t.dataset.open) { const entry = recent().find(r => r.id === t.dataset.open); if (entry) { history.replaceState(null, '', `#job=${entry.id}.${entry.token}`); follow(entry); } }
  else if (t.hasAttribute('data-retry') && current) follow(current);
  else if (t.hasAttribute('data-pdf')) downloadPdf();
  else if (t.hasAttribute('data-print')) print();
  else if (t.hasAttribute('data-copy')) {
    try { await navigator.clipboard.writeText(location.href); t.textContent = 'Link copied'; setTimeout(() => { t.textContent = 'Copy link'; }, 2500); }
    catch { t.textContent = 'Copy the address bar'; }
  } else if (t.hasAttribute('data-new')) {
    history.replaceState(null, '', location.pathname); current = null; clearTimeout(polling);
    $('ra-result').hidden = true; $('ra-question').value = ''; $('ra-question').focus(); window.scrollTo({top: 0, behavior: 'smooth'});
  }
});
$('ra-form').addEventListener('submit', submit);
$('ra-form').addEventListener('change', showAllowance);
try { const saved = localStorage.getItem(FRAMEWORK_KEY); const input = document.querySelector(`input[name="framework"][value="${saved === 'sara' ? 'sara' : 'emmie'}"]`); if (input) input.checked = true; } catch {}

// A topic handed over from the search page fills in the question and the mode. Search and
// summary start straight away; a full report waits so the reader can choose its framework.
async function startFromSearch() {
  if (location.hash) return;
  const params = new URLSearchParams(location.search), question = (params.get('q') || '').trim().slice(0, 1200);
  if (!question) return;
  const mode = ['search', 'summary', 'report'].includes(params.get('mode')) ? params.get('mode') : 'search';
  $('ra-question').value = question;
  const choice = document.querySelector(`input[name="mode"][value="${mode}"]`);
  if (choice) choice.checked = true;
  history.replaceState(null, '', location.pathname);
  showAllowance();
  if (mode === 'report' || !params.has('start') || question.length < 8) {
    $('ra-form').scrollIntoView({block: 'start'}); $('ra-submit').focus({preventScroll: true}); return;
  }
  await loadStatus();
  if (status?.enabled && !current) $('ra-form').requestSubmit();
}
startFromSearch();
renderRecent();
loadStatus();
openFromHash();
window.addEventListener('hashchange', openFromHash);

// Keep the catalogue size in the introduction current (the HTML holds a safe fallback).
fetch('/api/research/stats', {headers: {Accept: 'application/json'}}).then(r => r.ok ? r.json() : null).then(applyLiveStats).catch(() => {});
