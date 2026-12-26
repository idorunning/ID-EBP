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

## Keeping the data in memory

Stored indexes sit on disk. When the site has been quiet, other work pushes them out of memory and the next search has to read them back, which can take longer than the site waits. The scheduled job `warm-research-search` runs `private.warm_research_search()` every five minutes to re-read them. It changes no data and costs nothing extra.

- To see whether the data still fits in memory, compare run times in `cron.job_run_details`. A run takes well under a second when everything is already in memory and several seconds when it had to come from disk.
- If most runs are slow, the data has outgrown the memory. The choices are storing ready-made results for the most common searches, or a larger Supabase size, which costs money.
- To stop it: `select cron.unschedule('warm-research-search');`
