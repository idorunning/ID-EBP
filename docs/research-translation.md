# English titles for non-English research

ID-EBP lists research in many languages. Each record keeps the publisher's original `title`. Where that title is not English, the record also gets:

- `language`: the ISO 639-1 code of the original title.
- `title_en`: an English title. Either the publisher's own English title (`title_en_source = 'publisher'`, accepted only when the exact text appears in the harvested record text) or a checked machine translation (`'ai'`).
- `title_translations`: titles in the site's other interface languages, `{"fr": …, "es": …}`.
- `title_en_meta`: the model, whether a second model checked it, and when.

## How titles are produced

The pipeline lives in the `staging` schema (`titletr_items`, `titletr_batches`, `titletr_settings`) and runs every two minutes from the cron job `title-translate-20261214` through `staging.titletr_tick()`, using the Anthropic Message Batches API with the Vault key `anthropic_api_key`.

1. Claude Sonnet 5.5 identifies the language and writes English, French and Spanish titles, translated for meaning and context rather than word for word: local terms are rendered by their meaning, and established English names are used for institutions and laws. Where the record shows the publisher's own English title, that is used instead.
2. Automatic checks flag leftover non-Latin script, unchanged output, missing numbers, very short output, low confidence, and claimed publisher titles that do not appear in the record text.
3. Claude Opus 5.5 re-checks every flagged title and 1 in 40 at random. A rejected title is replaced by the checker's corrected title, or held.
4. Accepted titles are written one row at a time (at most 200 per run, under the 500-row safety catch). Every change is logged in `private.promotion_log` with batch `title-translation-2026-12-14`, so it can be rolled back.

Pause it with `update staging.titletr_settings set translate_enabled=false, verify_enabled=false, apply_enabled=false`. `cap` limits the total number of titles sent.

## Search and display

`research_refresh_document` indexes the English and original titles together. The English embedding model uses the English title. Search results return `title_en`, `title_en_source` and `language`. The research card shows the title in the visitor's site language as the heading (French and Spanish fall back to English), with the original in a tooltip on hover or keyboard focus and in the catalogue details. The research assistant reads the English title and shows the original beside it.

Abstracts are not translated. The catalogue summaries cover them, and ID-EBP signposts research rather than republishing it.

Before the pipeline first wrote to production, `public.research_records` was copied in full to `private.backup_research_records_20261214_titletr` (30,069 rows, checksum confirmed). The apply step only fills empty columns. It never overwrites or deletes.

## Summaries in French and Spanish

Nathan approved this on 25 December 2026. `public.research_summary_translations` holds French and Spanish versions of `research_records.summary`, one row per record. It is a separate table, so translating never rewrites a catalogue record. `source_md5` ties a translation to the exact summary it was made from: if the summary changes, visitors see the English one until it is translated again.

`staging.sumtr_tick()` (cron job `summary-translate`) runs the pipeline through the Message Batches API:

1. `sumtr_queue` picks up every record with a real summary and no current translation, so new and edited summaries are included. Placeholders are skipped.
2. Claude Haiku 5.5 translates for meaning, with a short list of preferred policing terms.
3. Missing French elisions and the Spanish "y"/"e" slip are mended. Automatic checks flag missing numbers, unusual length, leftover English and wrong scripts.
4. Claude Opus 5.6 checks flagged translations and a random sample. Its corrected text is used where it finds an error. Anything flagged but not checked is not published.

In the first run (25 December 2026, 24,373 summaries) Opus corrected 19 of the 57 randomly sampled translations it read. Most were wording or grammar; some changed the meaning, such as "considers" becoming "shows". Summaries outside the sample were not read by a second model, so expect similar slips in them.

`staging.sumtr_settings` holds the switches, the spending limit (`max_usd`) and the limit on Opus checks. Batches still in progress count towards the spending limit at an estimated cost until their real cost is known. When a limit is reached the job stops sending work. To remove every translation from the site, delete the rows of `research_summary_translations`, after a snapshot.

`search_research_v2` returns `summary_translations`, and the research card shows the one for the visitor's site language, with the English in the catalogue details.

## Video and podcast titles and summaries

Nathan approved French and Spanish on 26 December 2026 (about £4 once, plus small amounts for new items). `staging.mediatr_tick()` (cron job `media-translate`) fills `public.media_translations`, which `/av` shows through its language menu. It works like the summary job above, with `staging.mediatr_settings`, `mediatr_items` and `mediatr_batches`: Claude Haiku 5.5 translates, Claude Opus 5.6 checks flagged translations and 1 in 40, and `max_usd` stops it. With `queue_enabled` on, new and edited items are picked up without further action. An item whose text changes shows in English until it is redone. To pause: `update staging.mediatr_settings set queue_enabled=false, translate_enabled=false, verify_enabled=false, apply_enabled=false`.
