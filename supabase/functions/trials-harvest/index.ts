// ID-EBP trials harvester (7 Dec 2026).
// Reads registered policing studies that have not reported yet from public
// registries and keeps their metadata only (title, registry ID, link, organisation,
// status and dates). No registry text is copied.
// - ClinicalTrials.gov API v2: interventional studies whose brief title names police,
//   policing or law enforcement, in an open status. Published directly: the registry
//   is structured and the title test is strict.
// - OSF Registries: registrations from the last three years whose title names police
//   or policing. Staged as 'unchecked' for the nightly crawler's verifier, because OSF
//   titles are free text.
// Called by pg_cron job 'trials-harvest-weekly' with the shared cron token.
import postgres from "npm:postgres@3.4.4";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const UA = "ID-EBP trials harvester (+https://www.id-ebp.org)";
const POLICE = /(^|[^a-z])(police|policing|law enforcement|constabulary)([^a-z]|$)/i;

const CT_STATUS: Record<string, string> = {
  RECRUITING: "recruiting", NOT_YET_RECRUITING: "not yet recruiting",
  ACTIVE_NOT_RECRUITING: "active", ENROLLING_BY_INVITATION: "enrolling by invitation",
};

const COUNTRY: Record<string, string> = {
  "United States": "US", "United Kingdom": "GB", Canada: "CA", Australia: "AU", "New Zealand": "NZ", Ireland: "IE",
  Germany: "DE", France: "FR", Netherlands: "NL", Belgium: "BE", Sweden: "SE", Norway: "NO", Denmark: "DK", Finland: "FI",
  Spain: "ES", Portugal: "PT", Italy: "IT", Brazil: "BR", Mexico: "MX", Colombia: "CO", Chile: "CL", Argentina: "AR",
  "South Africa": "ZA", Kenya: "KE", Nigeria: "NG", India: "IN", Israel: "IL", Ukraine: "UA", Switzerland: "CH", Austria: "AT",
};

async function json(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(url.split("?")[0] + " HTTP " + r.status + " " + (await r.text()).slice(0, 120));
  return r.json();
}

const date = (d?: string) => (d && /^\d{4}-\d{2}(-\d{2})?$/.test(d) ? (d.length === 7 ? d + "-01" : d) : null);

async function clinicalTrials() {
  const params = new URLSearchParams({
    "query.term": 'AREA[BriefTitle](police OR policing OR "law enforcement") AND AREA[StudyType]INTERVENTIONAL',
    "filter.overallStatus": Object.keys(CT_STATUS).join(","),
    pageSize: "100",
  });
  const studies: any[] = [];
  let complete = false;
  for (let page = 0; page < 10; page++) {
    const data = await json("https://clinicaltrials.gov/api/v2/studies?" + params);
    studies.push(...(data.studies ?? []));
    if (!data.nextPageToken) { complete = true; break; }
    params.set("pageToken", data.nextPageToken);
  }
  const rows = [];
  for (const s of studies) {
    const p = s.protocolSection ?? {};
    const id = p.identificationModule?.nctId, title = p.identificationModule?.briefTitle;
    if (!id || !title || !POLICE.test(title)) continue;
    const status = CT_STATUS[p.statusModule?.overallStatus];
    if (!status) continue;
    const countries = [...new Set((p.contactsLocationsModule?.locations ?? []).map((l: any) => COUNTRY[l.country]).filter(Boolean))];
    rows.push({
      registry: "ClinicalTrials.gov", registry_id: id, title: String(title).slice(0, 500),
      url: "https://clinicaltrials.gov/study/" + id, organisation: p.sponsorCollaboratorsModule?.leadSponsor?.name ?? null,
      country_code: countries.length === 1 ? countries[0] : null, status,
      registered_on: date(p.statusModule?.studyFirstSubmitDate), start_on: date(p.statusModule?.startDateStruct?.date),
      expected_end_on: date(p.statusModule?.primaryCompletionDateStruct?.date), topic: (p.conditionsModule?.conditions ?? [])[0] ?? null,
    });
  }
  return { rows, complete };
}

async function osf() {
  const rows = new Map<string, any>();
  const since = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10);
  for (const term of ["police", "policing"]) {
    // OSF refuses combined title and date filters, so the date is checked here.
    const params = new URLSearchParams({ "filter[title]": term, "page[size]": "100" });
    const data = await json("https://api.osf.io/v2/registrations/?" + params);
    for (const r of data.data ?? []) {
      const a = r.attributes ?? {};
      if (a.withdrawn || !a.title || !POLICE.test(a.title) || String(a.date_registered ?? "") < since) continue;
      rows.set(r.id, {
        registry: "OSF Registries", registry_id: r.id, title: String(a.title).slice(0, 500), url: "https://osf.io/" + r.id,
        registered_on: String(a.date_registered ?? "").slice(0, 10) || null,
      });
    }
  }
  return [...rows.values()];
}

Deno.serve(async (req) => {
  const [{ t }] = await sql`select decrypted_secret t from vault.decrypted_secrets where name = 'openalex_cron_token'`;
  if (!t || req.headers.get("x-cron-token") !== t) return new Response("forbidden", { status: 403 });
  const result: Record<string, unknown> = {};

  try {
    const { rows: ct, complete } = await clinicalTrials();
    for (const r of ct) {
      await sql`insert into public.trials(registry, registry_id, title, url, organisation, country_code, status, registered_on, start_on, expected_end_on, topic, added_by)
        values (${r.registry}, ${r.registry_id}, ${r.title}, ${r.url}, ${r.organisation}, ${r.country_code}, ${r.status}, ${r.registered_on}, ${r.start_on}, ${r.expected_end_on}, ${r.topic}, 'harvester')
        on conflict (registry, registry_id) do update set title = excluded.title, status = excluded.status, expected_end_on = excluded.expected_end_on, refreshed_at = now()
        where public.trials.added_by = 'harvester'`;
    }
    // A study that has left the open statuses has reported or stopped: take it off the page.
    // Only after reading every page, and only rows this harvester added.
    if (complete) {
      const ids = ct.map((r) => r.registry_id);
      const gone = await sql`delete from public.trials where registry = 'ClinicalTrials.gov' and added_by = 'harvester' and not (registry_id = any(${ids}::text[])) returning registry_id`;
      result.clinicaltrials = { listed: ct.length, removed: gone.length };
    } else result.clinicaltrials = { listed: ct.length, removed: 0, note: "more than 10 pages; nothing removed" };
  } catch (e) { result.clinicaltrials = { error: String(e).slice(0, 200) }; }

  try {
    const os = await osf();
    let staged = 0;
    for (const r of os) {
      const ins = await sql`insert into staging.candidate_trials(registry, registry_id, title, url, status, registered_on, found_via)
        values (${r.registry}, ${r.registry_id}, ${r.title}, ${r.url}, 'registered', ${r.registered_on}, 'harvester')
        on conflict (registry, registry_id) do nothing returning id`;
      staged += ins.length;
    }
    result.osf = { found: os.length, staged };
  } catch (e) { result.osf = { error: String(e).slice(0, 300) }; }

  await sql`insert into staging.insights_state(key, value, updated_at) values ('trials_harvest', ${sql.json({ at: new Date().toISOString(), ...result })}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return Response.json(result);
});
