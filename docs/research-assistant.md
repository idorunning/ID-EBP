# Research assistant

The research assistant at `/research-assistant` answers a policing problem described in plain words. It works only from the ID-EBP catalogue (`public.research_records`) and signposts the original research. It never presents the research as ID-EBP's own work.

## Modes

| Mode | What it returns | Typical time | Held cost |
| --- | --- | --- | --- |
| Search | The most relevant catalogue records, with a short note on why each fits | under a minute | $0.30 |
| Research summary | The lay of the land: how much research there is, years, places, study designs and gaps, with figures computed from the records | 1 to 3 minutes | $0.60 |
| Full report | A cited analysis with short, medium and long-term options, a self-check, and a PDF. The user chooses the framework: EMMIE with the Maryland Scientific Methods Scale (default), or the SARA problem-solving model. The choice is remembered in the browser. | 4 to 6 minutes | $2.50 |

## How it works

1. The browser posts to `/api/assistant/jobs` on the website Worker. The Worker checks the origin, the body size and (for summaries and reports) the human check, then forwards only the mode and question to the Supabase Edge Function `research-assistant`, with the `ASSISTANT_PROXY_SECRET` Worker secret and the visitor's IP address.
2. The Edge Function checks the secret against `assistant.settings.proxy_key_hash`, applies the limits, and creates a job in `assistant.jobs`.
3. The job runs in stages: plan, retrieve (through the public search API), screen, then either landscape (summary) or draft, verify and revise (report). Each stage is leased, retried up to three times, and handed to a fresh invocation when it runs long.
4. The browser polls `/api/assistant/jobs/<id>` with a private token held in the page address. A request can be reopened from the same link for 90 days.

Every study of effect is given a Maryland Scientific Methods Scale level at screening; code forces randomised trials to Level 5 and leaves reviews, qualitative work and guidance unrated. An option keeps the label "Supported by evaluation evidence" only if it cites a systematic review or a study at Level 3 or above; otherwise code lowers it.

Checks carried out in code, not by the model: citations that point to records that were not supplied are removed; findings without citations are flagged; options without supporting records are labelled "Plausible but untested"; counts by year, design and access are calculated from the records.

## Limits

All values live in the single row of `assistant.settings` and can be changed without a deployment.

- Per visitor (hashed IP address) per 24 hours: 20 searches and 8 summaries.
- Full reports need a signed-in member. The Worker finds the member through `/api/session` and forwards the member id; reports are counted per member (hashed), 2 per 24 hours. The number is `MEMBER_REPORT_DAILY` in `backend/assistant-service.mjs`, or `per_member_daily.report` if that key is added to the settings row.
- One open request per visitor (per member for reports); at most 3 running at once across the site.
- Spending caps for the assistant alone: $10 a day and $40 a month. Each request holds an amount before it starts and is charged its real usage when it ends. The Anthropic Console monthly limit remains the hard stop for all API use, enrichment included.
- Jobs and questions are deleted after 90 days by `assistant.prune()`.

## Changing the model or effort

Run in the Supabase SQL editor:

```sql
-- Model, for example a cheaper one
update assistant.settings set model = 'claude-sonnet-5-6', updated_at = now();

-- Effort per stage: low, medium, high, xhigh or max
update assistant.settings
set effort = '{"plan":"low","screen":"low","landscape":"medium","report":"high"}', updated_at = now();

-- Caps (US dollars)
update assistant.settings set daily_cap_usd = 10, monthly_cap_usd = 40, updated_at = now();

-- Switch the assistant off
update assistant.settings set enabled = false, updated_at = now();
```

If the model is changed, update `prices` to match its per-million-token prices so that the caps stay accurate. Since 23 December 2026 the assistant runs on Claude Opus 5.6 (`claude-opus-5-6`): input $4, output $20, cache write $5 and cache read $0.20 per million tokens, the same as Opus 5.5. Opus 5.6 can stop a reply with `schema_enforcement_failed`; the function retries that stage.

## Spending

```sql
select * from assistant.spend;  -- by day and mode
select id, mode, status, cost_usd, created_at from assistant.jobs order by created_at desc limit 20;
```

## Secrets

- `ASSISTANT_PROXY_SECRET` is a Cloudflare Worker secret. Only its SHA-256 is kept: in `assistant.settings.proxy_key_hash` when set, otherwise the fallback fingerprint in the Edge Function entry file. To rotate it, set a new Worker secret and update `proxy_key_hash`.
- Cloudflare preview builds do not receive Worker secrets. To test the assistant on a branch preview, add the same secret to that preview deployment.
- The Anthropic key is read from Supabase Vault (`anthropic_api_key`), the same key used for enrichment.

## Deployment

Merging to `main` deploys the page and Worker route. The migration and the Edge Function are deployed separately (`supabase/migrations/20261213150000_research_assistant.sql` and `supabase/functions/research-assistant`). The Edge Function imports the shared modules in `backend/assistant-*.mjs`, so redeploy it when they change.
