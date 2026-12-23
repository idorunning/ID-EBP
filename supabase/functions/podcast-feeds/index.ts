// Nightly podcast check (23 Dec 2026). Reads the RSS feed of every published podcast and
// stages episodes from the last 60 days that are not held yet, as 'unchecked'. The nightly
// checks write the summary and topics and decide what is published; nothing here publishes.
// YouTube is not read: its robots.txt disallows the feed address, so new videos need the
// YouTube Data API. Called by pg_cron 'podcast-feeds-nightly' with the shared cron token.
import postgres from "npm:postgres@3.4.4";
import { parseFeed, publicHttps } from "../_shared/podcast-feed.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const MAX = 4_000_000;

async function read(start: string) {
  const signal = AbortSignal.timeout(20000);
  let url = publicHttps(start);
  for (let hop = 0; hop < 5; hop++) {
    if (!url) throw new Error("unsupported address");
    const r = await fetch(url, { redirect: "manual", signal, headers: { "User-Agent": "ID-EBP podcast check (+https://www.id-ebp.org)", Accept: "application/rss+xml, application/xml, text/xml" } });
    if (r.status >= 300 && r.status < 400) { await r.body?.cancel(); url = publicHttps(new URL(r.headers.get("location") ?? "", url).href); continue; }
    if (!r.ok || !r.body) throw new Error("HTTP " + r.status);
    // Newest episodes come first, so a very long feed can be cut without losing them.
    const reader = r.body.getReader(), decoder = new TextDecoder();
    let out = "", size = 0;
    while (size < MAX) { const { done, value } = await reader.read(); if (done) break; size += value.length; out += decoder.decode(value, { stream: true });  }
    await reader.cancel().catch(() => {});
    return out;
  }
  throw new Error("too many redirects");
}

Deno.serve(async (req) => {
  const [{ t }] = await sql`select decrypted_secret t from vault.decrypted_secrets where name = 'openalex_cron_token'`;
  if (!t || req.headers.get("x-cron-token") !== t) return new Response("forbidden", { status: 403 });
  const channels = await sql`select c.id, c.name, c.feed_url, c.languages from staging.candidate_channels c join public.media_channels m on m.id = c.published_id
    where m.status = 'published' and c.platform = 'podcast' and c.feed_url is not null order by c.id`;
  const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const problems: Record<string, string> = {};
  let staged = 0, next = 0;
  const work = async () => {
    while (next < channels.length) {
      const c = channels[next++];
      try {
        for (const e of parseFeed(await read(c.feed_url))) {
          if (!e.published_on || e.published_on < since) continue;
          const added = await sql`insert into staging.candidate_episodes(channel_candidate_id, kind, title, url, canonical_url, guid, player, audio_url, published_on, duration_seconds, language, source_description, check_note)
            select ${c.id}, 'audio', ${e.title}, ${e.url}, ${"podcast:" + c.id + ":" + e.guid}, ${e.guid}, 'audio', ${e.audio_url}, ${e.published_on}, ${e.duration_seconds}, ${c.languages?.[0] ?? null}, ${e.source_description}, 'nightly podcast check'
            where not exists (select 1 from staging.candidate_episodes x where x.channel_candidate_id = ${c.id}
              and (x.guid = ${e.guid} or x.audio_url = ${e.audio_url} or x.url = ${e.url} or (x.title = ${e.title} and x.published_on between ${e.published_on}::date - 1 and ${e.published_on}::date + 1)))
            on conflict (canonical_url) do nothing returning id`;
          staged += added.length;
        }
      } catch (error) { problems[c.name] = String(error).slice(0, 160); }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  const result = { at: new Date().toISOString(), podcasts: channels.length, staged, problems };
  await sql`insert into staging.insights_state(key, value, updated_at) values ('podcast_feeds', ${sql.json(result)}, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return Response.json(result);
});
