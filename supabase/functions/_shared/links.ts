// Which record links are safe to open from the server, and what an answer says about a link.

// Web addresses with a public host name. Numeric and local addresses are never opened.
export function publicLink(value: string) {
  try {
    const u = new URL(value);
    const host = u.hostname.toLowerCase();
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return "";
    if (!host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[") || /(^|\.)(localhost|local|internal|lan)$/.test(host)) return "";
    return u.href;
  } catch { return ""; }
}

// 404 and 410 mean the page has gone, and -1 that the site's name no longer exists. Refusals, time-outs
// and server faults are 0: they say nothing either way, so they never count against a link.
export function linkStatus(status: number) {
  if (status === 404 || status === 410) return status;
  return status >= 200 && status < 400 ? status : 0;
}

export function failureStatus(error: unknown) {
  return /dns error|failed to lookup|name or service not known|no address associated/i.test(String(error)) ? -1 : 0;
}

// One queue per site, so that each site is asked for one page at a time.
export function bySite(urls: string[]) {
  const sites = new Map<string, string[]>();
  for (const url of urls) {
    const host = publicLink(url) ? new URL(url).hostname : "";
    sites.set(host, [...(sites.get(host) ?? []), url]);
  }
  return [...sites.values()];
}
