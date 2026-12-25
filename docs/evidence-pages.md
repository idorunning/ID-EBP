# What the evidence says

`/evidence` lists the topics. `/evidence/<slug>` is one topic page. The aim is a short, plain account of what the studies in this directory found on a big policing topic, with a link to every study used.

## Where things are

| Part | File |
|---|---|
| Topic list, page layout | `public/evidence.js` |
| Text and study list for one topic | `public/evidence/<slug>.json` |
| Server-rendered version for search engines | `backend/seo.mjs` |
| Tests | `tests/evidence-pages.test.mjs` |

The pages are static files. They do not read the database, so a page keeps showing a study after its record changes. **If a record is removed from the directory at its owner's request, search `public/evidence/` for its identifier, remove it and any sentence that relies on it, and release the site.**

## Rules

- Signposting only. The pages report what the cited studies found. They do not grade studies, use a rating scale or recommend a tactic.
- Every sentence that reports a finding cites at least one study. The tests fail if one does not.
- Only records held in the directory are used. Nothing is added from general knowledge.
- Null, mixed and harmful results are reported alongside positive ones.
- Each page says that an AI model wrote it from summaries and abstracts, not from full papers.
- No counts of records are written into the text, because they go out of date.

## How a page is made

1. **Select.** SQL picks up to 80 records for the topic from `public.research_records`, with systematic reviews, randomised trials and quasi-experiments first. The topic patterns are in `staging.evidence_topics`.
2. **Draft.** An AI model writes the page as structured data, using only those records. The prompt is in `staging.evidence_prompts` (`stage = 'draft'`).
3. **Check.** A separate AI request compares every line with the records it cites and returns ok, fix or remove (`stage = 'verify'`). Fixes and removals are applied before publication.
4. **Check in code.** Every figure in a sentence must appear in a record that sentence cites, and every identifier must exist.
5. **Read through**, act on the checker's note about balance (compare any added sentence with its record), then add the JSON file and release.

Steps 2 and 3 run through the Anthropic Message Batches API with `staging.evidence_submit(stage, slugs)` and `staging.evidence_poll()`. Results and token use are kept in `staging.evidence_items`. `evidence_submit` refuses to go past 60 requests in total.

## Refreshing or adding a topic

Add the topic to `EVIDENCE_TOPICS` in `public/evidence.js`, run the steps above and update `checked` in the JSON file. Take a database snapshot before any write (see `database-safety-and-backups.md`).
