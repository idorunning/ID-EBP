// Reads a podcast RSS feed into plain rows. Text is data only: it is decoded, stripped
// of markup and length-limited, and the description is kept for enrichment, never shown.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>;
const point = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "");
export const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (m, h, d, n) => h ? point(parseInt(h, 16)) : d ? point(Number(d)) : ENTITIES[n.toLowerCase()] ?? m);
const text = (s: string, max: number) => decode(decode(s).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, max);
const tag = (xml: string, name: string) => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1] ?? "";
export function publicHttps(value: string): string {
  try {
    const u = new URL(decode(value).trim());
    const h = u.hostname.toLowerCase();
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:" || u.username || u.password || u.port || !h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") ||
      /(^|\.)(localhost|local|internal|home|lan|test|invalid|arpa)$/.test(h)) return "";
    return u.href;
  } catch { return ""; }
}
export function seconds(value: string): number | null {
  const v = value.trim();
  if (!/^\d+(:\d{1,2}){0,2}$/.test(v)) return null;
  const n = v.split(":").reduce((a, b) => a * 60 + Number(b), 0);
  return n >= 1 && n <= 86400 ? n : null;
}
export function parseFeed(xml: string, limit = 50) {
  const items = [];
  for (const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    if (items.length >= limit) break;
    const item = m[1], enclosure = /<enclosure\s[^>]*>/i.exec(item)?.[0] ?? "";
    const audio = publicHttps(/\surl\s*=\s*["']([^"']+)["']/i.exec(enclosure)?.[1] ?? "");
    const title = text(tag(item, "itunes:title") || tag(item, "title"), 400);
    if (!audio || title.length < 2 || /type\s*=\s*["']video/i.test(enclosure)) continue;
    const when = new Date(decode(tag(item, "pubDate")).trim());
    items.push({
      title, audio_url: audio, url: publicHttps(tag(item, "link")) || audio, guid: text(tag(item, "guid"), 400) || audio,
      published_on: Number.isNaN(when.getTime()) ? null : when.toISOString().slice(0, 10),
      duration_seconds: seconds(decode(tag(item, "itunes:duration"))),
      source_description: text(tag(item, "content:encoded") || tag(item, "description") || tag(item, "itunes:summary"), 4000) || null,
    });
  }
  return items;
}
