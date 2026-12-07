# Explore sections (7 December 2026)

The single long homepage is now a short front page that links out to separate pages:

| Page | What it shows | Where the data comes from |
|---|---|---|
| `/explore` | Every section in one place | — |
| `/in-practice` | Research that was tested, adopted, scaled up or written into policy, each with a separate evidence-of-use link | `public.research_practice`: editor entries plus verified crawler finds |
| `/widely-discussed` | Catalogue research cited most this year and last | `public.research_attention`, OpenAlex citation counts (CC0) |
| `/practitioner-research` | Studies with an author at a police or law enforcement body | `public.research_practitioner`, OpenAlex affiliations |
| `/news` | This week in EBP: news and magazine stories that report a named study | `public.news_items`, verified crawler finds |
| `/trials` | Registered trials not yet reported | `public.trials`: ClinicalTrials.gov weekly, plus verified OSF and crawler finds |
| `/evidence-gaps` | Search topics with the least research, fewest first | `public.evidence_gap_topics`, refreshed nightly from the catalogue |
| `/events` | Upcoming conferences and seminars | `public.events`: editor entries plus verified crawler finds |
| `/countries`, `/countries/xx` | Every country's sources, research, events and trials; countries with nothing listed ask for sources and a regional volunteer | `explore_countries()`, `explore_country()` |

"Good work and best practice" was left out on purpose: ID-EBP signposts and does not endorse.

## Rules kept

- Signposting only. Every entry links to the original. Summaries are original, at most 450 characters, and may not contain links (checked by the database).
- Registry and news text is never copied: trials show title, registry, organisation, status and dates only; news shows headline, outlet and link.
- Nothing from the crawler reaches a public table until the verifier marks it correct (`staging.mcrawl_extras_verify`), and `staging.extras_publish()` re-checks every public constraint first.
- The migration is additive: new tables and functions only. Existing tables and rows are untouched.

## Release steps

1. Apply `supabase/migrations/20261207160000_explore_sections.sql`, then `20261207160100_explore_seed.sql`.
2. Deploy the edge functions `insights-refresh` and `trials-harvest` (verify_jwt off; both check the shared `openalex_cron_token`) and redeploy `crawler-gateway` (adds the `extras`, `extras_list`, `extras_verify` and `extras_publish` actions).
3. Schedule:

```sql
-- Citation attention and practitioner detection: 200 DOIs every 10 minutes, 03:00–03:59 UTC
select cron.schedule('insights-refresh-nightly','*/10 3 * * *',$$
 select net.http_post(url:='https://hvwmystbqlocjixvwgfl.supabase.co/functions/v1/insights-refresh',
  headers:=jsonb_build_object('Content-Type','application/json','x-cron-token',(select decrypted_secret from vault.decrypted_secrets where name='openalex_cron_token')),
  body:='{"batches":4}'::jsonb) $$);
-- Evidence gaps, once a night
select cron.schedule('evidence-gaps-nightly','20 4 * * *',$$ select staging.refresh_evidence_gaps() $$);
-- Trials, weekly on Wednesdays
select cron.schedule('trials-harvest-weekly','37 4 * * 3',$$
 select net.http_post(url:='https://hvwmystbqlocjixvwgfl.supabase.co/functions/v1/trials-harvest',
  headers:=jsonb_build_object('Content-Type','application/json','x-cron-token',(select decrypted_secret from vault.decrypted_secrets where name='openalex_cron_token')),
  body:='{}'::jsonb) $$);
```

4. Add the EXTRAS step below to the nightly crawler's coordinator prompt and the verifier prompt, save new agent versions, and move the deployment on (see `claude/managed-crawler-console-agent.md`).
5. Merge and deploy the Worker. Check each page on www.id-ebp.org.

## Crawler prompt: EXTRAS step (coordinator)

Insert after step 4 (CHANNELS):

> 4b. EXTRAS (about 10%): look for (a) evidence that a piece of policing research was used: a force, government or inspection document, evaluation or news report showing it was field-tested, adopted, scaled up or written into policy; (b) news or magazine stories from the last 14 days that name a specific study, trial or evaluation, in English and the regional language; (c) upcoming EBP or policing research conferences, symposia and seminars; (d) registered policing trials not yet reported (ISRCTN, AEA RCT Registry, OSF, national registries). Open every page yourself. Submit with `{"action":"extras","run_id":N,"items":[...]}` (max 30), each item with `type` = practice | news | event | trial and `agent_loaded:true`:
> - practice: `record_id` (if listed; use dedupe), `research_title`, `research_url`, `stage` (field-tested|adopted|scaled|policy), `organisation`, `country_code`, `summary` (own words, 1–2 sentences, ≤450 characters, no links, say who used it and how), `evidence_title`, `evidence_url`, `evidence_kind` (agency document|government document|inspection report|evaluation|news report|professional publication|other), `evidence_date`. The evidence must be a different page from the research and must itself show the use.
> - news: `title` (original language), `title_en`, `url`, `outlet`, `published_on`, `language`, `country_code`, `cited_research_title` and `cited_url` or `cited_doi`, `summary` (≤40 words, own words, optional).
> - event: `name`, `organiser`, `source_slug` (if listed), `starts_on`, `ends_on`, `city`, `country_code`, `online`, `kind`, `url`, `evidence_url`.
> - trial: `registry`, `registry_id`, `title`, `url`, `organisation`, `country_code`, `status`, `registered_on`, `expected_end_on`. Never copy registry text.
>
> After VERIFY, delegate again to the verifier with "Verify ID-EBP extras for run <run_id>." and then call `{"action":"extras_publish"}`.

## Verifier prompt: extras

> When asked to "Verify ID-EBP extras for run N", call `{"action":"extras_list","run_id":N}` and check EVERY item (not a sample) by opening its pages: the link works and is the item's own page; dates, organisation and country are right; for practice, the evidence page itself shows the stated use at the stated stage; for news, the story names the cited study; summaries are original and accurate. Send `{"action":"extras_verify","run_id":N,"verdicts":[{"type","id","verdict":"correct"|"wrong","note"}]}`. OSF trials staged by the weekly harvester appear in the list too: mark them correct only if the registration is a policing study.

## Research in practice: content and filters (7 December 2026)

**Entries.** 41 editor entries were added to `public.research_practice` (ids 6–46), taking the table from 5 to 46 rows across 22 countries and every inhabited continent:

| Region | Countries (new entries) |
|---|---|
| Europe | United Kingdom (6), Sweden (2), Spain (1), Finland (1), Ukraine (1) |
| Latin America and the Caribbean | Colombia (2), Brazil (2), Argentina (1), Chile (1), Mexico (1), Trinidad and Tobago (1) |
| Africa | South Africa (2), Liberia (1), Uganda (1) |
| Asia | India (2), Pakistan (1), Philippines (1) |
| North America | United States (10), Canada (2) |
| Oceania | Australia (1), New Zealand (1) |

Stages after the additions: 18 tested in the field, 15 adopted, 7 scaled up, 6 written into policy. Spanish-language evidence is used for Colombia, Argentina, Chile, Mexico and Spain, and Ukrainian-language evidence for Ukraine.

How they were made:

- Every entry was checked against a primary or authoritative page (force, government or inspection document, the research itself, a published evaluation, or a reputable news or professional report) that shows the use. The evidence page is always different from the research page.
- Summaries are original, neutral and descriptive ("X adopted…", "evaluated by…"); some report mixed or null results (for example the six-country community policing study). Nothing says "best practice" or "good work".
- `record_id` links the entry to the catalogue where the research is already listed (26 of the 41). The year of implementation and status are written into the summary, because the table has no separate columns for them.
- Inserted with `INSERT … WHERE NOT EXISTS` on `(research_url, evidence_url)` in three batches, with counts checked after each. No existing row, table or function was changed, and no migration was needed.
- Left out because a use could not be confirmed from a source: Queensland "Tracker", the Danish and New Zealand crime harm indices, Oakland Ceasefire (no current source showing the programme in use), Ghana police ethics training (no separate evidence page), and the Colombia quadrant plan (evaluation found, but not that its findings changed the plan).

**Page.** `/in-practice` now loads every entry once and filters in the page:

- Stage, region and theme chips, and a country menu built from the entries in the current region and theme. Filters are in the URL (`?stage=&region=&country=&theme=`), so filtered views can be shared.
- Regions come from the country code (`regionOf()` in `public/explore.js`). Themes are worked out from the entry's own words (`PRACTICE_THEMES`), so new entries, including crawler finds, are filed without extra data; an entry can carry several themes, shown as tags that link to the filtered list.
- A short neutral note on what counts as research in practice, a "Find it in the ID-EBP catalogue" link when the entry has a `record_id`, and a "Suggest an example" button that opens an email to hello@thinkingaboutpolicing.org with prompts for the research, the force, the date and the evidence link.
- Tests: `tests/explore-practice.test.mjs`.
