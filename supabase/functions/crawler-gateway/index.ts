import postgres from "npm:postgres@3.4.4";
// Gateway for the ID-EBP managed crawler (Claude Console). Writes to staging only, via staging.mcrawl_* functions.
// v2 (7 Dec 2026): adds extras — research in practice, news citing research, events and trials —
// which are staged, checked in full by the verifier and published only when judged correct.
const db = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3 });
const UA = "ID-EBP link checker (+https://id-ebp.org)";

function publicUrl(v: unknown): string | null {
  try {
    const u = new URL(String(v || ""));
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password) return null;
    const h = u.hostname.toLowerCase();
    if (!h.includes(".") || h === "localhost" || /\.(local|internal|test|invalid|example)$/.test(h) || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.startsWith("[")) return null;
    return u.toString();
  } catch { return null; }
}

async function check(url: string) {
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "User-Agent": UA, "Accept": "text/html,application/pdf,*/*" } });
    try { await r.body?.cancel(); } catch { /* ignore */ }
    return r.status;
  } catch (e) { return String(e).includes("Timeout") ? 408 : 599; }
}

function words(s: string) { return new Set(String(s || "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 3)); }
function overlap(a: string, b: string) { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.min(A.size, B.size); }

async function crossref(doi: string) {
  try {
    const r = await fetch("https://api.crossref.org/works/" + encodeURIComponent(doi), { signal: AbortSignal.timeout(15000), headers: { "User-Agent": UA } });
    if (!r.ok) return null;
    const m = (await r.json()).message;
    const year = m?.issued?.["date-parts"]?.[0]?.[0] ?? null;
    const authors = (m?.author ?? []).map((a: any) => [a.given, a.family].filter(Boolean).join(" ") || a.name).filter(Boolean).join("; ");
    const lic = (m?.license ?? []).map((l: any) => l.URL).join(" ");
    return { title: (m?.title ?? [""])[0], year, authors, licence: lic };
  } catch { return null; }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>) {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

async function urlOk(v: unknown, agentLoaded: boolean) {
  const url = publicUrl(v);
  if (!url) return { url: null, ok: false };
  const st = await check(url);
  return { url, ok: st < 400 || ([401, 403, 429, 408].includes(st) && agentLoaded) };
}

// Every link an extra carries must load: the item itself and its evidence or cited research.
async function checkExtra(x: any) {
  const loaded = x.agent_loaded === true;
  const links: Record<string, string[]> = {
    practice: ["research_url", "evidence_url"], news: ["url"], event: ["url", "evidence_url"], trial: ["url"],
  };
  const keys = links[x.type];
  if (!keys) return { ...x, url_ok: false };
  const y: any = { ...x, url_ok: true };
  for (const k of keys) {
    if (!x[k] && k === "evidence_url") continue;
    const r = await urlOk(x[k], loaded);
    if (!r.ok) { y.url_ok = false; y.url_status = k + " did not load"; break; }
    y[k] = r.url;
  }
  if (x.type === "news" && x.cited_url) {
    const r = await urlOk(x.cited_url, loaded);
    if (!r.ok) { y.url_ok = false; y.url_status = "cited_url did not load"; } else y.cited_url = r.url;
  }
  return y;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  const secrets = Object.fromEntries((await db`select name, decrypted_secret from vault.decrypted_secrets where name in ('crawler_agent_token','crawler_report_token')`).map((r: any) => [r.name, r.decrypted_secret]));
  const tok = req.headers.get("x-crawler-token") || "";
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  const action = String(body.action || "");
  // The report token can only read the weekly summary
  if (action === "weekly_report" && tok && (tok === secrets.crawler_report_token || tok === secrets.crawler_agent_token)) {
    const [{ t }] = await db`select staging.mcrawl_weekly_report() t`;
    return Response.json({ text: t });
  }
  if (!secrets.crawler_agent_token || tok !== secrets.crawler_agent_token) return new Response("Forbidden", { status: 403 });
  const run = Number(body.run_id) || 0;
  try {
    switch (action) {
      case "context": { const [{ j }] = await db`select staging.mcrawl_context() j`; return Response.json(j); }
      case "start": { const [{ id }] = await db`select staging.mcrawl_start() id`; return Response.json({ run_id: id }); }
      case "dedupe": { const [{ j }] = await db`select staging.mcrawl_dedupe(${db.json(body.items ?? [])}) j`; return Response.json(j); }
      case "records": {
        const items = (body.items ?? []).slice(0, 40);
        const checked = await pool(items, 6, async (x: any) => {
          const url = publicUrl(x.url);
          if (!url) return { ...x, url_ok: false, url_status: "invalid url" };
          const st = await check(url);
          const ok = st < 400 || ([401, 403, 429, 408].includes(st) && x.agent_loaded === true);
          const y: any = { ...x, url, url_ok: ok, url_status: String(st) };
          if (x.doi) {
            const doi = String(x.doi).toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
            y.doi = doi;
            const cr = await crossref(doi);
            if (cr) {
              if (overlap(cr.title, x.title) < 0.6) { y.url_ok = false; y.url_status = "DOI belongs to a different title: " + String(cr.title).slice(0, 120); }
              y.crossref_note = `crossref year ${cr.year}; authors ${String(cr.authors).slice(0, 200)}${cr.licence ? "; licence " + cr.licence.slice(0, 120) : ""}`;
              if (x.year && cr.year && Math.abs(Number(x.year) - Number(cr.year)) > 1) y.crossref_note += " | YEAR DIFFERS FROM CROSSREF";
            } else y.crossref_note = "DOI not found on Crossref";
          }
          return y;
        });
        const [{ j }] = await db`select staging.mcrawl_add_records(${run}, ${db.json(checked)}) j`;
        return Response.json(j);
      }
      case "sources": { const [{ j }] = await db`select staging.mcrawl_add_sources(${run}, ${db.json((body.items ?? []).slice(0, 15))}) j`; return Response.json(j); }
      case "channels": {
        const items = await pool((body.items ?? []).slice(0, 20), 5, async (x: any) => { const url = publicUrl(x.url); if (!url) return { ...x, url_ok: false }; const st = await check(url); return { ...x, url, url_ok: st < 400 || ([401, 403, 429, 408].includes(st) && x.agent_loaded === true) }; });
        const [{ j }] = await db`select staging.mcrawl_add_channels(${run}, ${db.json(items)}) j`; return Response.json(j);
      }
      case "extras": {
        const items = await pool((body.items ?? []).slice(0, 30), 5, checkExtra);
        const [{ j }] = await db`select staging.mcrawl_add_extras(${run}, ${db.json(items)}) j`;
        const refused = items.filter((x: any) => !x.url_ok).map((x: any) => ({ type: x.type, title: x.title ?? x.name ?? x.research_title, reason: x.url_status ?? "invalid" }));
        return Response.json({ ...j, refused });
      }
      case "extras_list": { const [{ j }] = await db`select staging.mcrawl_extras_list(${run}) j`; return Response.json(j); }
      case "extras_verify": { const [{ j }] = await db`select staging.mcrawl_extras_verify(${run}, ${db.json(body.verdicts ?? [])}) j`; return Response.json(j); }
      case "extras_publish": { const [{ j }] = await db`select staging.extras_publish() j`; return Response.json(j); }
      case "sample": { const [{ j }] = await db`select staging.mcrawl_sample(${run}) j`; return Response.json(j); }
      case "verify": { const [{ j }] = await db`select staging.mcrawl_verify(${run}, ${db.json(body.verdicts ?? [])}) j`; return Response.json(j); }
      case "finish": { const [{ j }] = await db`select staging.mcrawl_finish(${run}, ${db.json(body.notes ?? {})}) j`; return Response.json(j); }
      default: return Response.json({ error: "unknown action", actions: ["context", "start", "dedupe", "records", "sources", "channels", "extras", "extras_list", "extras_verify", "extras_publish", "sample", "verify", "finish", "weekly_report"] }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: String((e as any)?.message ?? e).slice(0, 400) }, { status: 400 });
  }
});
