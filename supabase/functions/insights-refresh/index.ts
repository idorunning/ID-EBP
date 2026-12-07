// ID-EBP insights refresh (7 Dec 2026).
// 1. Citation attention: for catalogue records with a DOI, reads cited_by_count and
//    counts_by_year from OpenAlex (CC0) into public.research_attention.
// 2. Practitioner-led research: records with an author affiliated with a police or
//    law enforcement organisation (OpenAlex affiliations) into public.research_practitioner.
// 3. Evidence gaps: staging.refresh_evidence_gaps() when asked ({"gaps":true}).
// Writes only those explore tables. Never edits research records.
// Called by pg_cron job 'insights-refresh-nightly' with the shared cron token.
import postgres from "npm:postgres@3.4.4";
import { coordinatedOpenAlexFetch } from "../_shared/openalex-policy.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const UA = "ID-EBP insights refresh (+https://www.id-ebp.org)";
const BATCH = 50;

// Organisation names that mark a police or law enforcement employer.
// English words need a word boundary on both sides; other languages match by stem,
// because they compound (Bundespolizei, Polismyndigheten, Полиция, 警察大学).
const POLICE_EN = /(^|[^\p{L}])(police|constabulary|gendarmerie|carabinieri|carabineros|law enforcement|garda síochána|sheriff'?s (office|department)|college of policing)([^\p{L}]|$)/iu;
// Stems that only ever mean police, matched anywhere (compounds such as Bundespolizei).
const POLICE_STEM = /(polizei|полиц|поліц|警察|경찰)/iu;
// Stems matched at the start of a word only, so that "political" and "Minneapolis" do not match.
const POLICE_WORD = /(^|[^\p{L}])(polic[ií]a|polícia|policja|policji|poliția|poliţia|politie|politiet|politidirektoratet|politi|polisen|polismyndigheten|polis|poliisi|polizia|gendarmería|guardia civil|guarda civil)([^\p{L}]|$)/iu;
// Bodies whose names contain a police word but which are not police organisations.
const NOT_POLICE = /(foundation|research forum|executive research|federation|court|department of|school of|faculty of|hospital)/i;
const POLICE = { test: (name: string) => POLICE_EN.test(name) || POLICE_STEM.test(name) || POLICE_WORD.test(name) };

export function policeOrganisations(authorships: any[]): string[] {
  const names = new Set<string>();
  for (const a of authorships ?? []) {
    for (const inst of a?.institutions ?? []) {
      const name = String(inst?.display_name ?? "").trim();
      if (name && POLICE.test(name) && !NOT_POLICE.test(name)) names.add(name);
    }
  }
  return [...names].slice(0, 12);
}

export function attention(counts: { year: number; cited_by_count: number }[], now = new Date()) {
  const y = now.getUTCFullYear();
  let recent = 0, prior = 0;
  for (const c of counts ?? []) {
    if (c.year >= y - 1) recent += c.cited_by_count || 0;
    else if (c.year >= y - 3) prior += c.cited_by_count || 0;
  }
  return { recent, prior };
}

async function vault(): Promise<Record<string, string>> {
  const rows = await sql`select name, decrypted_secret from vault.decrypted_secrets where name in ('openalex_cron_token','openalex_api_key')`;
  return Object.fromEntries(rows.map((r: any) => [r.name, r.decrypted_secret]));
}

Deno.serve(async (req) => {
  const v = await vault();
  if (!v.openalex_cron_token || req.headers.get("x-cron-token") !== v.openalex_cron_token) return new Response("forbidden", { status: 403 });
  let body: any = {};
  try { body = await req.json(); } catch { /* defaults */ }
  const batches = Math.max(1, Math.min(Number(body.batches) || 4, 20));
  const out: Record<string, unknown> = {};

  if (body.gaps) {
    const [{ n }] = await sql`select staging.refresh_evidence_gaps() n`;
    out.gaps = n;
  }

  // Oldest-first over every distinct DOI in the catalogue.
  const dois: string[] = (await sql`
    select d.doi from (select distinct lower(doi) doi from public.research_records where doi ~ '^10\\.') d
    left join public.research_attention a on a.doi = d.doi
    order by a.refreshed_at nulls first, d.doi limit ${batches * BATCH}`).map((r: any) => r.doi);

  let updated = 0, practitioner = 0, missing = 0, stopped = "";
  for (let i = 0; i < dois.length; i += BATCH) {
    const chunk = dois.slice(i, i + BATCH);
    const filter = chunk.map((d) => "https://doi.org/" + d.replace(/[|,]/g, "")).join("|");
    const params = new URLSearchParams({ filter: "doi:" + filter, "per-page": String(BATCH), select: "id,doi,cited_by_count,counts_by_year,authorships" });
    if (v.openalex_api_key) params.set("api_key", v.openalex_api_key);
    const res = await coordinatedOpenAlexFetch(sql, "https://api.openalex.org/works?" + params, UA, 20000);
    if (!res.ok) { stopped = "OpenAlex HTTP " + res.status; break; }
    const data = await res.json();
    const found = new Map<string, any>();
    for (const w of data.results ?? []) found.set(String(w.doi ?? "").toLowerCase().replace(/^https?:\/\/doi\.org\//, ""), w);
    for (const doi of chunk) {
      const w = found.get(doi);
      if (!w) {
        missing++;
        await sql`insert into public.research_attention(doi, refreshed_at) values (${doi}, now())
          on conflict (doi) do update set refreshed_at = now()`;
        continue;
      }
      const { recent, prior } = attention(w.counts_by_year ?? []);
      const counts = (w.counts_by_year ?? []).map((c: any) => ({ year: c.year, cited: c.cited_by_count })).slice(0, 15);
      await sql`insert into public.research_attention(doi, openalex_id, cited_by_total, cited_recent, cited_prior, counts_by_year, refreshed_at)
        values (${doi}, ${String(w.id ?? "")}, ${w.cited_by_count ?? 0}, ${recent}, ${prior}, ${sql.json(counts)}, now())
        on conflict (doi) do update set openalex_id = excluded.openalex_id, cited_by_total = excluded.cited_by_total,
          cited_recent = excluded.cited_recent, cited_prior = excluded.cited_prior, counts_by_year = excluded.counts_by_year, refreshed_at = now()`;
      updated++;
      const orgs = policeOrganisations(w.authorships ?? []);
      if (orgs.length) {
        await sql`insert into public.research_practitioner(doi, organisations, detected_at) values (${doi}, ${orgs}, now())
          on conflict (doi) do update set organisations = excluded.organisations, detected_at = now()`;
        practitioner++;
      } else {
        await sql`delete from public.research_practitioner where doi = ${doi} and basis = 'OpenAlex author affiliation'`;
      }
    }
  }
  await sql`insert into staging.insights_state(key, value, updated_at)
    values ('last_refresh', ${sql.json({ at: new Date().toISOString(), checked: dois.length, updated, practitioner, missing, stopped, ...out })}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return Response.json({ checked: dois.length, updated, practitioner, missing, stopped, ...out });
});
