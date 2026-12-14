// ID-EBP branded PDF for Research Assistant reports and research summaries.
// Uses jsPDF's built-in Helvetica, so text is normalised to its character set.
const NAVY = [12, 23, 40], INK = [32, 36, 43], MUTED = [87, 91, 100], BLUE = [37, 74, 165], CYAN = [8, 185, 234], RULE = [8, 109, 184], BUR = [140, 41, 62], LINE = [218, 221, 227], PALE = [247, 247, 248], WHITE = [255, 255, 255];
const PAGE_W = 210, PAGE_H = 297, M = 18, W = PAGE_W - 2 * M, BOTTOM = 280;
const MODE_TITLE = {report: 'Research Assistant report', summary: 'Research summary'};

export function printable(value) {
  return String(value ?? '').replace(/ /g, ' ').replace(/[‐‑–—]/g, '-').replace(/[“”„]/g, '"').replace(/[‘’‚]/g, "'")
    .replace(/…/g, '...').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/→/g, '->').replace(/×/g, 'x').replace(/−/g, '-')
    .replace(/•/g, '-').replace(/α/g, 'alpha').replace(/β/g, 'beta').replace(/χ/g, 'chi').replace(/²/g, '2').replace(/±/g, '+/-')
    .replace(/[​-‏‪-‮︎️]/g, '').replace(/\p{Extended_Pictographic}/gu, '')
    .normalize('NFC').replace(/[^\x09\x0a\x0d\x20-\x7e -ÿ]/g, c => c.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '?'));
}

export function buildPdf(JsPDF, result, logo) {
  const doc = new JsPDF({unit: 'mm', format: 'a4', compress: true});
  let y = 0;
  const date = new Date(result.generatedAt).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'});
  const title = result.mode === 'report' ? result.report.title : 'What research has been done';
  doc.setProperties({title: printable(title), subject: printable(result.question), author: 'ID-EBP Research Assistant', creator: 'ID-EBP (www.id-ebp.org)'});

  const colour = (c, kind = 'text') => kind === 'fill' ? doc.setFillColor(...c) : kind === 'draw' ? doc.setDrawColor(...c) : doc.setTextColor(...c);
  const font = (size, style = 'normal', c = INK) => { doc.setFont('helvetica', style); doc.setFontSize(size); colour(c); };
  const lh = (size, f = 1.38) => size * 0.3528 * f;
  const ensure = (h) => { if (y + h > BOTTOM) { doc.addPage(); y = 22; } };

  function text(value, {size = 10.5, style = 'normal', c = INK, indent = 0, gap = 2.2, width = W - indent} = {}) {
    const clean = printable(value).trim();
    if (!clean) return;
    font(size, style, c);
    const lines = doc.splitTextToSize(clean, width);
    for (const line of lines) { ensure(lh(size)); doc.text(line, M + indent, y + lh(size) * 0.78); y += lh(size); }
    y += gap;
  }
  function heading(value, level = 1) {
    const size = level === 1 ? 15 : level === 2 ? 12 : 10.5;
    ensure(lh(size) + 14);
    y += level === 1 ? 4 : 2;
    if (level === 1) { colour(BLUE, 'draw'); doc.setLineWidth(0.6); doc.line(M, y, M + 14, y); y += 3; }
    text(value, {size, style: 'bold', c: level === 1 ? NAVY : INK, gap: level === 1 ? 2.5 : 1.5});
  }
  function bullets(items, opts = {}) {
    for (const item of items || []) {
      const clean = printable(item).trim();
      if (!clean) continue;
      font(opts.size || 10.5, 'normal', INK);
      const lines = doc.splitTextToSize(clean, W - 6);
      ensure(lh(opts.size || 10.5));
      doc.text('-', M + 1, y + lh(opts.size || 10.5) * 0.78);
      for (const line of lines) { ensure(lh(opts.size || 10.5)); doc.text(line, M + 6, y + lh(opts.size || 10.5) * 0.78); y += lh(opts.size || 10.5); }
      y += 1.6;
    }
    y += 1;
  }
  function labelled(label, value) {
    if (!value) return;
    font(8, 'bold', MUTED);
    ensure(12);
    doc.text(printable(label).toUpperCase(), M + 5, y + 2.5);
    y += 4;
    text(value, {size: 9.5, indent: 5, gap: 1.8});
  }
  function rule() { ensure(4); colour(LINE, 'draw'); doc.setLineWidth(0.25); doc.line(M, y, PAGE_W - M, y); y += 4; }

  // Cover: logo on white, then the title block in Thinking About Policing navy.
  if (logo) doc.addImage(logo, 'PNG', M - 2, 10, 52, 26);
  else { font(16, 'bold', BLUE); doc.text('ID-EBP', M, 26); }
  font(8.5, 'normal', MUTED);
  doc.text('International Directory of Evidence-Based Policing', PAGE_W - M, 20, {align: 'right'});
  doc.text('A Thinking About Policing project  |  www.id-ebp.org', PAGE_W - M, 25, {align: 'right'});
  y = 42;
  font(19, 'bold', WHITE);
  const titleLines = doc.splitTextToSize(printable(title), W - 16);
  font(10, 'normal', WHITE);
  const questionLines = doc.splitTextToSize(printable('Question: ' + result.question), W - 16);
  const blockH = 30 + titleLines.length * lh(19, 1.2) + questionLines.length * lh(10);
  colour(NAVY, 'fill'); doc.rect(0, y, PAGE_W, blockH, 'F');
  colour(RULE, 'fill'); doc.rect(0, y, PAGE_W * 0.7, 1.6, 'F');
  colour(CYAN, 'fill'); doc.rect(PAGE_W * 0.7, y, PAGE_W * 0.3, 1.6, 'F');
  let by = y + 10;
  font(8, 'bold', [143, 217, 242]);
  doc.text(printable(MODE_TITLE[result.mode] + (result.mode === 'report' ? (result.framework === 'sara' ? '  |  SARA model' : '  |  EMMIE and Maryland Scale') : '')).toUpperCase(), M + 2, by); by += 7;
  font(19, 'bold', WHITE);
  titleLines.forEach(line => { doc.text(line, M + 2, by + 4); by += lh(19, 1.2); });
  by += 4;
  font(10, 'normal', [220, 227, 236]);
  questionLines.forEach(line => { doc.text(line, M + 2, by + 3); by += lh(10); });
  font(8.5, 'normal', [174, 185, 200]);
  doc.text(printable(`Prepared ${date} from the ID-EBP research catalogue by the ID-EBP Research Assistant`), M + 2, by + 6);
  y += blockH + 8;

  const counts = result.counts;
  const figuresLine = `${counts.candidates} records found by the searches  |  ${counts.kept} judged relevant  |  ${counts.direct} directly about the problem  |  ${counts.related} on linked problems or settings`;
  colour(PALE, 'fill'); colour(LINE, 'draw'); doc.setLineWidth(0.25);
  doc.rect(M, y, W, 10, 'FD');
  font(8.5, 'normal', MUTED); doc.text(printable(figuresLine), M + 3, y + 6.3);
  y += 16;

  if (result.mode === 'report') reportBody(); else summaryBody();
  references();
  about();

  // Running footer on every page.
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    colour(LINE, 'draw'); doc.setLineWidth(0.25); doc.line(M, 286, PAGE_W - M, 286);
    font(7.5, 'normal', MUTED);
    doc.text('ID-EBP Research Assistant  |  www.id-ebp.org  |  Research belongs to its authors and publishers', M, 290.5);
    doc.text(`Page ${p} of ${pages}`, PAGE_W - M, 290.5, {align: 'right'});
  }
  return doc;

  function reportBody() {
    const R = result.report;
    heading('Summary'); R.summary.forEach(p => text(p));
    heading('Scope'); text(R.scope);
    const sara = result.framework === 'sara';
    const common = 'Each study of effect is rated on the Maryland Scientific Methods Scale, from Level 1 (a correlation at one point in time) to Level 5 (a randomised controlled trial). An option is labelled "Supported by evaluation evidence" only where it cites a systematic review, or a study at Level 3 or above, showing a desirable effect. Ratings are made from catalogue titles and summaries, not full texts, and should be checked against the original research.';
    heading('Method');
    text(sara
      ? 'This report follows the SARA problem-solving model used in problem-oriented policing: Scanning (defining the problem), Analysis (its causes and conditions, including offenders, victims or targets, and places), Response (options linked to the analysis) and Assessment (how to tell whether the response worked). It draws on the research records only; a force applying it will need its own local data. ' + common
      : 'This report applies two established frameworks to the research records. Each option is assessed with EMMIE, the framework used by the College of Policing What Works Centre for Crime Reduction: Effect, Mechanism, Moderators, Implementation and Economic cost. ' + common);
    heading('The evidence used'); text(R.evidence_base);
    if (sara) {
      heading('Scanning: the problem'); (R.scanning || []).forEach(p => text(p));
      heading('Analysis: causes and conditions');
      (R.analysis || []).forEach(f => { heading(f.heading, 2); f.paragraphs.forEach(p => text(p)); });
    } else {
      heading('What the research says');
      (R.findings || []).forEach(f => { heading(f.heading, 2); f.paragraphs.forEach(p => text(p)); });
    }
    heading('Strength of the evidence');
    text(`Overall rating: ${R.strength.rating}`, {style: 'bold', c: NAVY, gap: 1});
    text(R.strength.explanation);
    heading(sara ? 'Response options' : 'Options');
    text((sara ? 'Options are grouped by how long they take to put in place and linked to the analysis.' : 'Options are grouped by how long they take to put in place and assessed with EMMIE.') + ' Each shows how far the research supports it and the highest Maryland level among the studies cited. Timescales are planning estimates, not predictions of results.', {size: 9.5, c: MUTED});
    [['short_term', 'Short term (within about three months)'], ['medium_term', 'Medium term (about three to twelve months)'], ['long_term', 'Long term (a year or more)']].forEach(([key, label]) => {
      if (!R.options[key]?.length) return;
      heading(label, 2);
      colour(BUR, 'draw'); doc.setLineWidth(0.5); doc.line(M, y - 1, M + W, y - 1); y += 2;
      R.options[key].forEach(o => {
        ensure(24);
        const top = y, startPage = doc.getNumberOfPages();
        text(o.title, {size: 11, style: 'bold', indent: 5, gap: 0.8});
        text(o.basis + (o.best_sms && o.best_sms !== 'Not applicable' && o.basis !== 'Plausible but untested' ? `  |  Best study: Maryland ${o.best_sms}` : ''), {size: 8.5, style: 'bold', c: o.basis.startsWith('Supported') ? BLUE : o.basis.startsWith('Promising') ? [122, 85, 18] : BUR, indent: 5, gap: 1.2});
        text(o.what, {size: 10, indent: 5, gap: 1.6});
        labelled('What it targets', o.addresses);
        labelled('Evidence of effect', o.evidence);
        labelled('Effect', o.effect);
        labelled('Mechanism', o.mechanism);
        labelled('Moderators', o.moderators);
        labelled('Implementation', o.implementation);
        labelled('Economic cost', o.economic);
        labelled('Risks', o.risks);
        labelled('Measuring success', o.measure);
        labelled('Evidence', o.refs?.length ? o.refs.join(', ') : 'No record evaluates this option.');
        if (doc.getNumberOfPages() === startPage && y > top) { colour([201, 211, 234], 'draw'); doc.setLineWidth(0.8); doc.line(M + 1, top, M + 1, y - 2); }
        y += 3;
      });
    });
    if (sara && R.assessment) { heading('Assessment: measuring the response'); R.assessment.paragraphs.forEach(p => text(p)); if (R.assessment.measures?.length) bullets(R.assessment.measures); }
    if (R.gaps.length) { heading('Gaps in the evidence'); bullets(R.gaps); }
    heading('Conclusion'); text(R.conclusion);
    heading('Limitations of this report'); bullets(R.limitations);
    const c = result.checks;
    heading('How this report was checked');
    bullets([
      `${counts.candidates} catalogue records were found by ${result.queries.length} searches; ${c.recordsSupplied} were judged relevant and given to the writer. The report cites ${c.recordsCited} of them.`,
      `An independent review pass checked each claim against the records it cites. Its verdict on the draft: ${c.reviewVerdict}, with ${c.reviewIssues} issue${c.reviewIssues === 1 ? '' : 's'} raised${c.reviewIssueTypes?.length ? ' (' + c.reviewIssueTypes.map(([t, n]) => `${t.toLowerCase()}: ${n}`).join('; ') + ')' : ''}. The draft was then corrected.`,
      c.citationsRemoved.length ? `Citations to records that were not supplied were removed automatically: ${c.citationsRemoved.join(', ')}.` : 'Every citation was checked automatically against the records supplied; none needed removing.',
      c.uncitedFindings.length ? `Points flagged for care: ${c.uncitedFindings.join('; ')}.` : 'Every findings paragraph cites at least one record.'
    ], {size: 9.5});
  }

  function summaryBody() {
    const L = result.landscape, s = result.stats;
    heading('Overview'); (L.overview || '').split(/\n\n+/).forEach(p => text(p));
    heading('How much research'); text(L.volume);
    heading('When it was published'); text(L.time);
    if (s.decades.length) text('Relevant records by decade: ' + s.decades.map(([d, n]) => `${d} (${n})`).join(', ') + (s.years.missing ? `; no year recorded (${s.years.missing})` : '') + '.', {size: 9.5, c: MUTED});
    heading('Where it was done'); text(L.places);
    if (s.countries.length) text('Countries stated in the records: ' + s.countries.slice(0, 12).map(([d, n]) => `${d} (${n})`).join(', ') + '.', {size: 9.5, c: MUTED});
    heading('Types of research'); text(L.methods);
    text('Designs, as classified from titles and summaries: ' + s.designs.map(([d, n]) => `${d} (${n})`).join(', ') + '.', {size: 9.5, c: MUTED});
    if (s.sms?.length) text('Maryland Scientific Methods Scale: ' + s.sms.map(([d, n]) => `${d} (${n})`).join(', ') + '. Level 5 is a randomised controlled trial; Level 1 is a correlation at one point in time.', {size: 9.5, c: MUTED});
    heading('Main themes'); (L.themes || []).forEach(t => { heading(t.name, 3); text(t.summary); });
    if (L.gaps?.length) { heading('Gaps in the research'); bullets(L.gaps); }
    if (L.start_with?.length) { heading('Where to start reading'); bullets(L.start_with.map(x => { const r = result.records.find(r => r.ref === x.ref); return r ? `${r.ref} ${r.title}: ${x.reason}` : ''; })); }
    if (L.next_steps?.length) { heading('Taking it further'); bullets(L.next_steps); }
  }

  function references() {
    const cited = result.mode === 'report' ? result.records.filter(r => result.references.includes(r.ref)) : result.records;
    heading(result.mode === 'report' ? 'References' : 'Research records');
    text('Links open the original research on its publisher\'s website.', {size: 9.5, c: MUTED});
    for (const r of cited) {
      ensure(16);
      font(9.5, 'bold', BLUE);
      doc.text(r.ref, M, y + 3.2);
      text(r.title, {size: 9.5, style: 'bold', indent: 10, gap: 0.6});
      text([r.authors, r.year, r.source, r.design !== 'Not clear from the record' ? r.design : '', r.sms && r.sms !== 'Not applicable' ? `Maryland ${r.sms}` : '', r.country].filter(Boolean).join('  |  '), {size: 8.5, c: MUTED, indent: 10, gap: 0.6});
      if (r.url) {
        font(8, 'normal', BLUE);
        const lines = doc.splitTextToSize(printable(r.url), W - 10);
        lines.forEach(line => { ensure(lh(8)); doc.textWithLink(line, M + 10, y + lh(8) * 0.78, {url: r.url}); y += lh(8); });
      }
      y += 2.6;
    }
  }

  function about() {
    heading('About this document');
    text('Prepared by the ID-EBP Research Assistant, which uses an AI model (Anthropic Claude) to search the ID-EBP research catalogue and read catalogue records. It reads catalogue summaries, not full texts, and its output can contain errors. Check the original research before relying on any finding, and use this document as a starting point for professional judgement.', {size: 9.5});
    text('ID-EBP signposts research. It does not produce, rate or endorse research, and every study cited belongs to its authors and publishers. Counts describe the ID-EBP catalogue, not all research ever published. ID-EBP is an independent Thinking About Policing project: www.id-ebp.org.', {size: 9.5});
    rule();
  }
}
