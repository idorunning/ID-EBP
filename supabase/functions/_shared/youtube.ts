// Reads YouTube Data API answers into plain rows. Text is data only and is length-limited;
// the description is kept for enrichment, never shown.
const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export function isoSeconds(value: unknown): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value ?? ""));
  if (!m) return null;
  const [d, h, min, s] = m.slice(1).map((x) => Number(x ?? 0));
  const n = d * 86400 + h * 3600 + min * 60 + s;
  return n >= 1 && n <= 86400 ? n : null;
}
export const uploadsPlaylist = (channel: string) => /^UC[A-Za-z0-9_-]{22}$/.test(channel) ? "UU" + channel.slice(2) : "";
// Live and planned broadcasts are left out until they finish.
export function parseVideo(v: any) {
  const title = clean(v?.snippet?.title, 400), when = new Date(v?.snippet?.publishedAt ?? "");
  if (!VIDEO_ID.test(v?.id ?? "") || title.length < 2 || Number.isNaN(when.getTime())) return null;
  return {
    id: v.id as string, title, channel: String(v.snippet.channelId ?? ""),
    ready: (v.snippet.liveBroadcastContent ?? "none") === "none" && (v.status?.privacyStatus ?? "public") === "public",
    published_at: when.toISOString(), published_on: when.toISOString().slice(0, 10), duration_seconds: isoSeconds(v.contentDetails?.duration),
    embeddable: v.status?.embeddable !== false, source_description: clean(v.snippet.description, 4000) || null,
  };
}
// Compares what is listed with what YouTube returned. Many videos missing at once points to a
// fault rather than removals, so then nothing is hidden.
export function reviewListed(listed: { id: number; player_id: string; player: string }[], found: Map<string, { embeddable: boolean }>, limit = 10) {
  const missing = listed.filter((x) => !found.has(x.player_id));
  return {
    missing: missing.length, hide: missing.length <= limit ? missing.map((x) => x.id) : [],
    linkOnly: listed.filter((x) => x.player === "youtube" && found.get(x.player_id)?.embeddable === false).map((x) => x.id),
  };
}
