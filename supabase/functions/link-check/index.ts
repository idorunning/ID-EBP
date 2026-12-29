// Dead link check (29 Dec 2026). Opens a batch of record links that are due, one page at a time per site,
// and records the answers. Nothing is changed for readers: links that fail twice, days apart, join the
// administrator's review list. Called by pg_cron 'link-check' with the shared cron token.
import postgres from "npm:postgres@3.4.4";
import { bySite, failureStatus, linkStatus, publicLink } from "../_shared/links.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });

async function ask(url: string) {
  let next = publicLink(url);
  try {
    // Redirects are followed by hand, so that each step is checked before it is opened.
    for (let hop = 0; next && hop < 6; hop++) {
      const r = await fetch(next, { redirect: "manual", signal: AbortSignal.timeout(10000),
        headers: { "user-agent": "ID-EBP link check (+https://www.id-ebp.org)", accept: "text/html,application/pdf,*/*" } });
      await r.body?.cancel();
      const to = r.headers.get("location");
      if (r.status < 300 || r.status >= 400 || !to) return linkStatus(r.status);
      next = publicLink(new URL(to, next).href);
    }
    return 0;
  } catch (error) { return failureStatus(error); }
}

Deno.serve(async (req) => {
  const [token] = await sql`select decrypted_secret s from vault.decrypted_secrets where name = 'openalex_cron_token'`;
  if (!token?.s || req.headers.get("x-cron-token") !== token.s.trim()) return new Response("forbidden", { status: 403 });
  const due = (await sql`select url from staging.link_due(120)`).map((r) => r.url as string);
  const queues = bySite(due), results: { url: string; status: number }[] = [], started = Date.now();
  let next = 0;
  const work = async () => {
    while (next < queues.length) {
      for (const url of queues[next++]) {
        if (Date.now() - started > 90000) return;
        results.push({ url, status: await ask(url) });
      }
    }
  };
  await Promise.all(Array.from({ length: 12 }, work));
  const [{ found }] = await sql`select staging.link_record(${sql.json(results)}) found`;
  return Response.json({ due: due.length, checked: results.length, found });
});
