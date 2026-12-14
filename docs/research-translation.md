# English titles for non-English research

ID-EBP lists research in many languages. Each record keeps the publisher's original `title`. Where that title is not English, the record also gets:

- `language`: the ISO 639-1 code of the original title.
- `title_en`: an English title. Either the publisher's own English title (`title_en_source = 'publisher'`, accepted only when the exact text appears in the harvested record text) or a checked machine translation (`'ai'`).
- `title_en_meta`: the model, whether a second model checked it, and when.

## How titles are produced

The pipeline lives in the `staging` schema (`titletr_items`, `titletr_batches`, `titletr_settings`) and runs every two minutes from the cron job `title-translate-20261214` through `staging.titletr_tick()`, using the Anthropic Message Batches API with the Vault key `anthropic_api_key`.

1. Claude Sonnet 5.5 identifies the language and writes the English title, or copies the publisher's English title.
2. Automatic checks flag leftover non-Latin script, unchanged output, missing numbers, very short output, low confidence, and claimed publisher titles that do not appear in the record text.
3. Claude Opus 5.5 re-checks every flagged title and 1 in 40 at random. A rejected title is replaced by the checker's corrected title, or held.
4. Accepted titles are written one row at a time (at most 200 per run, under the 500-row safety catch). Every change is logged in `private.promotion_log` with batch `title-translation-2026-12-14`, so it can be rolled back.

Pause it with `update staging.titletr_settings set translate_enabled=false, verify_enabled=false, apply_enabled=false`. `cap` limits the total number of titles sent.

## Search and display

`research_refresh_document` indexes the English and original titles together. The English embedding model uses the English title. Search results return `title_en`, `title_en_source` and `language`. The research card shows the English title as the heading, with the original in a tooltip on hover or keyboard focus and in the catalogue details. The research assistant reads the English title and shows the original beside it.

Abstracts are not translated. The English catalogue summaries cover them, and ID-EBP signposts research rather than republishing it.
