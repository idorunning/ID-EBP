// ID-EBP backup export. READ-ONLY. Copies every application table to the idebp-backup Worker, which
// compresses, encrypts and stores it in R2.
// Auth: header x-backup-token whose SHA-256 must match vault secret backup_export_token_sha256.
//
// v2 (20 November 2026): the Worker asks for the table list and then pages through each table by
// primary key, so no single request does more than one page (the single streamed export outgrew the
// Edge Function CPU limit).
// v3 (14 December 2026):
//   - Tables are found by schema rule, not a fixed list: every schema except Supabase/system ones,
//     so new schemas (e.g. assistant, internal) are included automatically. Also auth.users,
//     auth.identities, cron.job and supabase_migrations.schema_migrations.
//   - op "counts": exact live row counts, so the Worker can check the export is complete.
//   - op "schema": best-effort DDL (schemas, extensions, types, sequences, functions, tables,
//     constraints, indexes, views, triggers, RLS, policies, cron jobs), so a backup holds the
//     database code as well as the rows. Functions that use a table's row type are emitted again
//     after the tables.
//   - The table list is cached for 60 seconds per warm instance (it was re-read on every page).
//
//   POST {"op":"tables"}                                  -> {tables:[{table,columns,key}]}
//   POST {"op":"rows","table":T,"after":[...]|null,"limit":N} -> JSON Lines of {"kind":"row",...}, then
//                                                          {"kind":"page","next":[...]|null,"n":k}
//   POST {"op":"counts"}                                  -> {counts:{table:n}}
//   POST {"op":"schema"}                                  -> {schemas:[...], ddl:"..."}
// Each page is consistent on its own; pages are not one snapshot.
import postgres from "npm:postgres@3.4.4";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });

// Schemas owned by Supabase or Postgres. Everything else is application data and is backed up.
const SYSTEM_SCHEMAS = ["information_schema", "auth", "storage", "realtime", "_realtime", "vault", "graphql",
  "graphql_public", "extensions", "cron", "net", "pgbouncer", "pgsodium", "pgsodium_masks", "supabase_functions",
  "supabase_migrations", "_analytics", "topology", "tiger", "tiger_data"];
const EXTRA_TABLES = ["auth.users", "auth.identities", "cron.job", "supabase_migrations.schema_migrations"];
// Rebuildable or superseded tables. snapshot_* tables (pre-change snapshots) are excluded by name.
const SKIP = new Set(["public.research_search_documents", "private.research_index_jobs", "staging.label_claims",
  "staging.label_suggestions_haiku_20261116"]);
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let cache: { at: number; list: any[] } | null = null;

// The table list is cached for 60 seconds in a warm instance: the Worker asks for it on every page.
async function tables() {
  if (cache && Date.now() - cache.at < 60_000) return cache.list;
  cache = { at: Date.now(), list: await loadTables() };
  return cache.list;
}

async function loadTables() {
  const rows = await sql`
    select n.nspname as schema, c.relname as name,
      (select coalesce(json_agg(json_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod)) order by a.attnum),'[]')
         from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped and a.attgenerated='') as columns,
      (select json_agg(a.attname order by array_position(i.indkey::int2[], a.attnum))
         from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey)
         where i.indrelid=c.oid and i.indisprimary) as key
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and not c.relispartition
      and ((n.nspname <> all(${SYSTEM_SCHEMAS}::text[]) and n.nspname not like 'pg\\_%' and c.relname not like 'snapshot\\_%')
        or (n.nspname || '.' || c.relname) = any(${EXTRA_TABLES}::text[]))
    order by 1,2`;
  return rows.map((t: any) => {
    const fq = `${t.schema}.${t.name}`;
    const columns = t.columns.filter((c: any) => !(fq === "public.research_records" && c.name === "search_vector"));
    return { table: fq, schema: t.schema, name: t.name, columns, key: t.key ?? null };
  }).filter((t: any) => !SKIP.has(t.table));
}

async function counts() {
  const list = await tables();
  const out: Record<string, number> = {};
  for (let i = 0; i < list.length; i += 40) {
    const part = list.slice(i, i + 40);
    const q = part.map((t: any, j: number) =>
      `select ${j} as i, count(*)::bigint as n from ${ident(t.schema)}.${ident(t.name)}`).join(" union all ");
    for (const r of await sql.unsafe(q)) out[part[r.i].table] = Number(r.n);
  }
  return out;
}

async function schemaDdl() {
  const list = await tables();
  const schemas = [...new Set(list.map((t: any) => t.schema).filter((s: string) => !SYSTEM_SCHEMAS.includes(s)))];
  const [row] = await sql`
    with sch as (select oid, nspname from pg_namespace where nspname = any(${schemas}::text[])),
    rel as (select c.oid, c.relname, c.relkind, c.relrowsecurity, c.reltype, n.nspname from pg_class c join sch n on n.oid=c.relnamespace),
    ext as (select objid from pg_depend where deptype='e'),
    parts as (
      select 0 as ord, 0::oid as o, format('create schema if not exists %I;', nspname) as ddl from sch
      union all
      select 1, e.oid, format('create extension if not exists %I with schema %I;', e.extname, n.nspname)
        from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname <> 'plpgsql'
      union all
      select 2, t.oid, format('create type %I.%I as enum (%s);', n.nspname, t.typname,
          (select string_agg(quote_literal(enumlabel), ', ' order by enumsortorder) from pg_enum where enumtypid=t.oid))
        from pg_type t join sch n on n.oid=t.typnamespace where t.typtype='e' and t.oid not in (select objid from ext)
      union all
      select 3, r.oid, format('create sequence if not exists %I.%I;', r.nspname, r.relname) from rel r
        where r.relkind='S' and not exists (select 1 from pg_depend d where d.classid='pg_class'::regclass and d.objid=r.oid and d.deptype='i')
      union all
      select 4, p.oid, pg_get_functiondef(p.oid) || ';'
        from pg_proc p join sch n on n.oid=p.pronamespace where p.prokind in ('f','p') and p.oid not in (select objid from ext)
      union all
      select 5.5, p.oid, pg_get_functiondef(p.oid) || ';'  -- again, for functions that use a table's row type
        from pg_proc p join sch n on n.oid=p.pronamespace where p.prokind in ('f','p') and p.oid not in (select objid from ext)
          and (p.prorettype in (select reltype from rel) or p.proargtypes::oid[] && (select array_agg(reltype) from rel))
      union all
      select 5, r.oid, format(E'create table %I.%I (\n  %s\n);', r.nspname, r.relname,
          (select string_agg(format('%I %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
              case when a.attidentity = 'a' then ' generated always as identity'
                   when a.attidentity = 'd' then ' generated by default as identity'
                   when a.attgenerated = 's' then ' generated always as (' || pg_get_expr(d.adbin, d.adrelid) || ') stored'
                   when d.adbin is not null then ' default ' || pg_get_expr(d.adbin, d.adrelid) else '' end,
              case when a.attnotnull then ' not null' else '' end), E',\n  ' order by a.attnum)
            from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
            where a.attrelid=r.oid and a.attnum>0 and not a.attisdropped))
        from rel r where r.relkind in ('r','p') and r.oid not in (select objid from ext)
      union all
      select case when k.contype='f' then 7 else 6 end, k.oid,
          format('alter table %I.%I add constraint %I %s;', r.nspname, r.relname, k.conname, pg_get_constraintdef(k.oid))
        from pg_constraint k join rel r on r.oid=k.conrelid where k.contype in ('p','u','c','f','x')
      union all
      select 6, i.indexrelid, pg_get_indexdef(i.indexrelid) || ';'
        from pg_index i join rel r on r.oid=i.indrelid
        where not exists (select 1 from pg_constraint k where k.conindid=i.indexrelid and k.conrelid=i.indrelid)
      union all
      select 8, r.oid, case when r.relkind='v'
          then format(E'create or replace view %I.%I as\n%s', r.nspname, r.relname, pg_get_viewdef(r.oid))
          else format(E'create materialized view %I.%I as\n%s', r.nspname, r.relname, rtrim(pg_get_viewdef(r.oid), ';')) || E'\nwith no data;' end
        from rel r where r.relkind in ('v','m') and r.oid not in (select objid from ext)
      union all
      select 9, t.oid, pg_get_triggerdef(t.oid) || ';' from pg_trigger t join rel r on r.oid=t.tgrelid where not t.tgisinternal
      union all
      select 10, r.oid, format('alter table %I.%I enable row level security;', r.nspname, r.relname) from rel r where r.relrowsecurity
      union all
      select 11, p.oid, format('create policy %I on %I.%I as %s for %s to %s%s%s;', p.polname, r.nspname, r.relname,
          case when p.polpermissive then 'permissive' else 'restrictive' end,
          case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end,
          coalesce((select string_agg(case when x = 0 then 'public' else quote_ident(rolname) end, ', ')
                      from unnest(p.polroles) x left join pg_roles on pg_roles.oid = x), 'public'),
          coalesce(' using (' || pg_get_expr(p.polqual, p.polrelid) || ')', ''),
          coalesce(' with check (' || pg_get_expr(p.polwithcheck, p.polrelid) || ')', ''))
        from pg_policy p join rel r on r.oid=p.polrelid
      union all
      select 12, j.jobid::oid, format('select cron.schedule(%L, %L, %L);%s', j.jobname, j.schedule, j.command,
          case when j.active then '' else format(E'\nselect cron.alter_job(job_id := (select jobid from cron.job where jobname = %L), active := false);', j.jobname) end)
        from cron.job j
    )
    select string_agg(ddl, E'\n\n' order by ord, o) as ddl from parts`;
  const head = `-- ID-EBP schema export (best effort), ${new Date().toISOString()}\n` +
    `-- Restore order: run this, then load rows. supabase/migrations/ in the repo is the primary record.\n` +
    `set check_function_bodies = off;\n\n`;
  return { schemas, ddl: head + (row?.ddl ?? "") };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const token = req.headers.get("x-backup-token") ?? "";
  if (token.length < 32 || token.length > 256) return new Response("forbidden", { status: 403 });
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'backup_export_token_sha256'`;
  if (!row || (await sha256(token)) !== row.decrypted_secret) return new Response("forbidden", { status: 403 });
  const body = await req.json().catch(() => ({}));

  if (body?.op === "tables") {
    const list = await tables();
    return Response.json({ tables: list.map(({ table, columns, key }) => ({ table, columns, key })) });
  }
  if (body?.op === "counts") return Response.json({ counts: await counts() });
  if (body?.op === "schema") return Response.json(await schemaDdl());
  if (body?.op === "rows") {
    const t = (await tables()).find((x) => x.table === body.table);
    if (!t) return new Response("unknown table", { status: 400 });
    const limit = Math.min(5000, Math.max(100, Number(body.limit) || 2000));
    const cols = t.columns.map((c: any) => "t." + ident(c.name)).join(",");
    // Page by primary key (as text, C collation, so the order is total and stable), else by ctid.
    const keyCols: string[] = t.key ?? [];
    const keyExpr = keyCols.length ? keyCols.map((k) => `t.${ident(k)}::text collate "C"`).join(",") : `t.ctid`;
    const after = Array.isArray(body.after) ? body.after.map(String) : null;
    if (after && keyCols.length && after.length !== keyCols.length) return new Response("bad cursor", { status: 400 });
    const where = !after ? "" : keyCols.length
      ? `where (${keyExpr}) > (${after.map((_: string, i: number) => `$${i + 1}::text collate "C"`).join(",")})`
      : `where t.ctid > $1::tid`;
    const cursorCols = keyCols.length ? keyCols.map((k) => `t.${ident(k)}::text`).join(",") : "t.ctid::text";
    const query = `select json_build_array(${cursorCols})::text as c,
        (select row_to_json(s) from (select ${cols}) s)::text as r
      from ${ident(t.schema)}.${ident(t.name)} t ${where} order by ${keyExpr} limit ${limit}`;
    const rows = await sql.unsafe(query, after ?? []);
    const lines = rows.map((x: any) => `{"kind":"row","t":${JSON.stringify(t.table)},"r":${x.r}}`);
    const next = rows.length === limit ? JSON.parse(rows[rows.length - 1].c) : null;
    lines.push(JSON.stringify({ kind: "page", table: t.table, n: rows.length, next }));
    return new Response(lines.join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
  }
  return new Response("op must be tables, rows, counts or schema", { status: 400 });
});
