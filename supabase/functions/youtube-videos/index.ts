// Nightly YouTube check (26 Dec 2026), using the YouTube Data API.
// 1. Stages videos from the last 60 days of every published YouTube channel that are not held
//    yet, as 'unchecked'. The nightly checks write the summary and decide what is published.
// 2. Asks YouTube about every listed video, because its rules require stored details to be
//    refreshed or deleted within 30 days: removed or private videos are hidden, and videos
//    that may no longer be embedded become a link. Tables are copied before any such change.
// Called by pg_cron 'youtube-videos-nightly' with the shared cron token. The key is in Vault.
import postgres from "npm:postgres@3.4.4";
import { parseVideo, reviewListed, uploadsPlaylist, VIDEO_ID } from "../_shared/youtube.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const NOTE = "nightly YouTube check";

Deno.serve(async (req) => {
  const secrets = Object.fromEntries((await sql`select name, decrypted_secret s from vault.decrypted_secrets where name in ('openalex_cron_token', 'youtube_api_key')`).map((r) => [r.name, r.s.trim()]));
  if (!secrets.openalex_cron_token || req.headers.get("x-cron-token") !== secrets.openalex_cron_token) return new Response("forbidden", { status: 403 });
  const problems: Record<string, string> = {};
  let calls = 0, staged = 0, retitled = 0, hidden = 0, linkOnly = 0, listedCount = 0, missing = 0, channelCount = 0;

  const api = async (path: string, params: Record<string, string>) => {
    calls++;
    const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams(params)}`, { headers: { "x-goog-api-key": secrets.youtube_api_key ?? "" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) { const e = await r.json().catch(() => null); throw new Error(`HTTP ${r.status} ${e?.error?.errors?.[0]?.reason ?? ""}`.trim()); }
    return (await r.json()).items ?? [];
  };
  const videos = async (ids: string[]) => {
    const out = new Map<string, NonNullable<ReturnType<typeof parseVideo>>>();
    for (let i = 0; i < ids.length; i += 50) {
      for (const item of await api("videos", { part: "snippet,contentDetails,status", id: ids.slice(i, i + 50).join(","), maxResults: "50" })) {
        const v = parseVideo(item);
        if (v) out.set(v.id, v);
      }
    }
    return out;
  };

  try {
    const channels = await sql`select c.id, c.name, c.yt_channel_id, c.languages from staging.candidate_channels c join public.media_channels m on m.id = c.published_id
      where m.status = 'published' and c.platform = 'youtube' order by c.id`;
    channelCount = channels.length;
    const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
    const recent = new Map<string, typeof channels[number]>();
    let next = 0;
    const work = async () => {
      while (next < channels.length) {
        const c = channels[next++];
        try {
          const playlistId = uploadsPlaylist(c.yt_channel_id ?? "");
          if (!playlistId) throw new Error("no channel id");
          for (const p of await api("playlistItems", { part: "contentDetails", playlistId, maxResults: "50" })) {
            const id = p.contentDetails?.videoId ?? "";
            if (VIDEO_ID.test(id) && String(p.contentDetails.videoPublishedAt ?? "") >= since) recent.set(id, c);
          }
        } catch (error) { problems[c.name] = String(error).slice(0, 160); }
      }
    };
    await Promise.all([work(), work(), work(), work()]);

    // Anything held or already judged off topic is left alone.
    const ids = [...recent.keys()];
    const known = new Set((await sql`select player_id from staging.candidate_episodes where player_id = any(${ids}::text[])
      union select item->>'player_id' from staging.media_items where item->>'player_id' = any(${ids}::text[])`).map((r) => r.player_id));
    // The same recording is often posted by two channels, or is also a podcast episode. The first
    // one posted is kept, so visitors do not see it twice.
    const fresh = [...(await videos(ids.filter((id) => !known.has(id)))).values()].sort((a, b) => a.published_at.localeCompare(b.published_at));
    for (const v of fresh) {
      const c = recent.get(v.id)!;
      if (!v.ready || v.channel !== c.yt_channel_id) continue;
      const added = await sql`insert into staging.candidate_episodes(channel_candidate_id, kind, title, url, canonical_url, player, player_id, published_on, duration_seconds, language, source_description, check_note)
        select ${c.id}, 'video', ${v.title}, ${"https://www.youtube.com/watch?v=" + v.id}, ${"youtube:" + v.id}, ${v.embeddable ? "youtube" : "none"}, ${v.id}, ${v.published_on}::date, ${v.duration_seconds}::integer, ${c.languages?.[0] ?? null}, ${v.source_description}, ${NOTE}
        where not exists (select 1 from staging.candidate_episodes x where lower(x.title) = lower(${v.title}) and x.review_status <> 'rejected'
          and x.published_on between ${v.published_on}::date - 21 and ${v.published_on}::date + 21)
        on conflict (canonical_url) do nothing returning id`;
      staged += added.length;
    }

    const listed = await sql`select m.id, m.player_id, m.player, e.id as staged_id, e.title, e.created_at >= '2026-12-26' as from_api
      from public.media_episodes m left join staging.candidate_episodes e on e.published_id = m.id and e.kind = 'video'
      where m.status = 'published' and m.kind = 'video' and m.url like 'https://www.youtube.com/%' and m.player_id is not null order by m.id` as unknown as { id: number; player_id: string; player: string; staged_id: number; title: string; from_api: boolean }[];
    listedCount = listed.length;
    const current = await videos(listed.map((x) => x.player_id));
    const review = reviewListed(listed, current);
    missing = review.missing;
    if (missing && !review.hide.length) problems["Listed videos"] = `${missing} not returned by YouTube; none hidden`;
    const change = [...review.hide, ...review.linkOnly].map(Number);
    if (change.length) {
      await sql.begin(async (tx) => {
        await tx`select confirmation from private.snapshot_before_change(array['public.media_episodes'], 'nightly YouTube check: removed or not embeddable', ${`id in (${change.join(",")})`})`;
        await tx`select confirmation from private.snapshot_before_change(array['staging.candidate_episodes'], 'nightly YouTube check: removed or not embeddable', ${`published_id in (${change.join(",")})`})`;
        await tx`update public.media_episodes set status = 'hidden' where id = any(${review.hide.map(Number)}::bigint[])`;
        await tx`update public.media_episodes set player = 'none' where id = any(${review.linkOnly.map(Number)}::bigint[])`;
        await tx`update staging.candidate_episodes set player = 'none' where published_id = any(${review.linkOnly.map(Number)}::bigint[])`;
      });
      hidden = review.hide.length; linkOnly = review.linkOnly.length;
    }
    // Titles this check stored follow the owner's changes. The nightly publish step shows them.
    const renamed = listed.filter((x) => x.from_api && current.has(x.player_id) && current.get(x.player_id)!.title !== x.title);
    if (renamed.length) {
      await sql.begin(async (tx) => {
        await tx`select confirmation from private.snapshot_before_change(array['staging.candidate_episodes'], 'nightly YouTube check: titles changed by the owner', ${`id in (${renamed.map((x) => Number(x.staged_id)).join(",")})`})`;
        for (const x of renamed) await tx`update staging.candidate_episodes set title = ${current.get(x.player_id)!.title}, title_en = null where id = ${x.staged_id}`;
      });
      retitled = renamed.length;
    }
    // YouTube's descriptions are only needed until the summary is written and checked. Removing
    // them after 15 days, with a copy kept for 14, stays inside YouTube's 30 days.
    const old = await sql`select id from staging.candidate_episodes where kind = 'video' and canonical_url like 'youtube:%' and verifier_status <> 'unchecked'
      and source_description is not null and created_at >= '2026-12-26' and created_at < now() - interval '15 days'`;
    if (old.length) {
      const ids = old.map((r) => Number(r.id));
      await sql.begin(async (tx) => {
        await tx`select confirmation from private.snapshot_before_change(array['staging.candidate_episodes'], 'nightly YouTube check: old descriptions removed', ${`id in (${ids.join(",")})`})`;
        await tx`update staging.candidate_episodes set source_description = null where id = any(${ids}::bigint[])`;
      });
    }
  } catch (error) { problems["Check stopped"] = String(error).slice(0, 160); }

  const result = { at: new Date().toISOString(), channels: channelCount, staged, listed: listedCount, missing, hidden, linkOnly, retitled, calls, problems };
  await sql`insert into staging.insights_state(key, value, updated_at) values ('youtube_videos', ${sql.json(result)}, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return Response.json(result);
});
