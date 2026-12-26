# How research search stays fast

`public.search_research_v2` answers every research search. It works in four steps:

1. **Find candidates through indexes.** Topics, words, misspellings, keywords and the record filters each have an index. Records close in meaning come from the vector index, nearest first, stopping once results fall past the 0.72 cut-off.
2. **Score the candidates** without reading their vectors.
3. **Read exact similarity only where it can matter.** A few more rows than the page needs are scored in full. Any record that could not beat the last place on the page, even at its highest possible similarity, is skipped.
4. **Load full records for the 20 results shown.**

The function builds its SQL from fixed text inside the function. Values from visitors are always passed as parameters. Keep it that way.

## Things to know before changing it

- The vector index is approximate. The number of "related" results can be a few lower than a full scan would give. `hnsw.ef_search` (400) sets how hard it looks.
- Misspelling rescue is skipped once a search has 1,000 direct matches.
- `indexedTotal` assumes one search document per record, which the refresh trigger guarantees.
- Very broad single words, such as "police", match most of the catalogue. Every match is still scored, so these stay the slowest searches.
- `tests/database/research-search.test.mjs` compares this version with the full scan it replaced. A deliberate ranking change should update that test.

## Ready-made results for common searches

The database has 256 MB of memory and the search data is larger, so a search after a quiet spell reads from disk. Most take 1 to 3 seconds. Words that match much of the catalogue, such as "police", took 9 to 11 seconds and sometimes failed.

The Worker therefore keeps the first page of common searches in Workers KV. `SAVED_SEARCHES` in `backend/research.mjs` is a fixed list: broad words plus every search topic. Visitors' own searches are never stored.

- `refreshSavedSearches` runs on the five-minute schedule, two searches at a time, and refreshes each about once a day. New, changed or removed records can take a day to show on these first pages.
- Later pages, filters, exact searches and everything else go to the database as before.
- If a refresh fails, it is tried again and the old copy is used for up to three days. Without a copy, the search runs live.
- After changing the ranking or the fields returned, or removing a record that must disappear at once, raise the number in `SAVED_PREFIX` so old copies are dropped.

A scheduled job that re-read the data to keep it in memory was tried on 26 December 2026 and removed. The data was pushed out again within minutes.
