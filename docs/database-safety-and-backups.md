# Database safety and backups

First set up 16 November 2026; upgraded 14 December 2026. This is the runbook for keeping the ID-EBP
database (Supabase project `hvwmystbqlocjixvwgfl`) safe. Anyone, human or Claude, who changes data
must follow section 1.

## 1. Rule for every database write: snapshot first, confirm, then write

Before running any SQL that inserts, updates or deletes rows (outside the normal website and the
scheduled jobs):

```sql
-- 1. Copy what you are about to change. Name tables as schema.table.
select confirmation
from private.snapshot_before_change(
  array['public.research_records'],          -- every table the change touches
  'Fill title_en for batch 7 (translation)'   -- reason, at least 10 characters
);
-- Targeted change? Copy only the affected rows with a third argument:
--   private.snapshot_before_change(array['public.research_records'], '<reason>', 'id in (''R1'',''R2'')')
```

2. Paste the returned `SNAPSHOT OK #n: … rows of … copied to private.snapshot_chg_… (checksum …)` line
   in the thread, so Nathan can see the backup was taken.
3. For a big or risky change (anything that deletes rows, or touches more than one table), also queue
   an off-site backup (section 3) and wait for its result.
4. Then run the write.

The database enforces part of this. A bulk change to `public.research_records` (more than 500 updates or
25 deletes in one transaction) or `public.sources` (more than 25 updates or 1 delete) needs
`select private.allow_bulk_change('<reason>');` in the same transaction, **and** a snapshot of that table
from the last 24 hours. Without one, it is refused with a message that says what to run.

Other functions:

| Function | Use |
| --- | --- |
| `private.verify_snapshot(n)` | Re-reads snapshot n and checks its row count and checksum still match. |
| `private.drop_expired_snapshots()` | Run daily by cron `drop-expired-snapshots-daily` (04:50 UTC). Drops snapshot tables past their keep date (14 days by default, `p_keep_days` up to 90). |
| `private.change_snapshots` | Log of every snapshot: when, who, why, table, rows, checksum, size. |

Snapshot tables are named `private.snapshot_chg_*` and are left out of the off-site backup, which
already holds the same rows. A research_records snapshot is about 46 MB, so copy only the affected
rows when the change is targeted.

### Undoing a change from a snapshot

Work out the rows that changed, check them, then copy the old values back in one transaction. Take a
snapshot first, because the undo is a change too. Example for one column:

```sql
begin;
select confirmation from private.snapshot_before_change(array['public.research_records'], 'Undo batch 7 title_en');
select private.allow_bulk_change('Undo batch 7 title_en');
update public.research_records r set title_en = s.title_en
from private.snapshot_chg_20261214_043259_c3b4_1_public_research_records s
where s.id = r.id and r.title_en is distinct from s.title_en;
commit;
```

Single rows can also be restored from history: every update and delete of `public.sources` and
`public.research_records` copies the old row into `private.source_history` or
`private.research_record_history` (append-only).

```sql
select old_row from private.research_record_history where record_id = 'IDEBP-R123' order by changed_at desc limit 5;
```

## 2. Safety catch (migration `20261116100605_database_safety_catch`)

| Limit per transaction | sources | research_records |
| --- | --- | --- |
| Rows updated | 25 | 500 |
| Rows deleted | 1 | 25 |
| TRUNCATE | always refused | always refused |

- Counts add up across the whole transaction, so a loop of single-row changes is caught too.
- Inserts are never blocked. Inserts of more than 500 rows in one statement are written to `private.bulk_change_audit`.
- The permission from `allow_bulk_change` is tied to that transaction's id.
- Since 14 December an approved bulk change also needs a snapshot from the last 24 hours (section 1).
- Tests: `node tests/ops/safety-catch.pglite.mjs <the three migrations>` and `node tests/ops/pre-change-snapshots.pglite.mjs`.
- Rollback of the guard (history is kept): `ops/rollback/20261116100605_database_safety_catch.down.sql`.

## 3. Off-site backups (Cloudflare R2)

| Part | Where |
| --- | --- |
| Export | Supabase Edge Function `backup-export` v3 (read-only). Gives live row counts, the database code (DDL) and every table, page by page. |
| Store | Cloudflare Worker `idebp-backup` (source `ops/backup-worker/`, deploy with `npx wrangler deploy` from that folder), cron 02:23 UTC daily. Each backup runs as an instance of the Workflow `idebp-backup-run`, which has no time limit (a cron run is cut off after 15 minutes). |
| Bucket | R2 `idebp-backups` (Western Europe) |
| Encryption | Format `idebp-backup-v2`: gzip, then AES-256-GCM in 4 MB frames; the AES key is wrapped with RSA-OAEP for each public key (`PUBLIC_KEY`, optional `EXTRA_PUBLIC_KEY`). Only Nathan holds the private key `idebp-backup-private-key.pem`. Backups before 14 December are format v1; the same decrypt script opens both. |
| Retention | `daily/` 30 days, `weekly/` (Sundays) 12 weeks, `monthly/` (1st of month) 12 months, `ondemand/` 30 days, `manifests/` 400 days. Bucket locks stop deletion for 29 days (daily, ondemand), 83 days (weekly) and 364 days (monthly). |
| Confirmation | Email to hello@thinkingaboutpolicing.org after **every** run: "ID-EBP backup OK" with record, source, table and row counts, or "WARNING" (row counts below 134 sources / 17,080 records, or rows exported more than 1% short of live counts) or "FAILED". A separate every-minute watchdog emails "FAILED" if a run stops before it reports, is still running after 3 hours, or tonight's backup has not finished by 05:00 UTC, and "STALE" if no backup has succeeded for 36 hours. |
| Landmarks | One email each time a backup passes another 1,000,000 rows (all backed-up tables) or another 10,000 research records. The highest mark reported is kept in `landmarks.json` in the bucket. |

What is included: every table in every application schema (public, private, staging, assistant,
internal and any new schema), plus `auth.users`, `auth.identities`, `cron.job` and
`supabase_migrations.schema_migrations`, and the database code: schemas, extensions, types, sequences,
functions, tables, constraints, indexes, views, triggers, row-level security, policies and cron jobs.
Excluded because they can be rebuilt: `public.research_search_documents` (search index and
embeddings), `private.research_index_jobs`, `staging.label_claims`, `staging.label_suggestions_haiku_20261116`
and `snapshot_*` tables.

Each run the Worker streams the file to R2, re-reads it and checks its SHA-256, then writes
`manifests/<name>.json` and `latest.json` (row counts only, not encrypted).

### On-demand backup (before risky work)

```bash
curl -X POST https://idebp-backup.ntracey.workers.dev/run \
  -H "Authorization: Bearer $RUN_TOKEN" -H 'content-type: application/json' \
  -d '{"reason":"Before deleting duplicate records"}'
# -> {"id":"…","status":"queued"}; starts within a minute, takes about 10 minutes
curl "https://idebp-backup.ntracey.workers.dev/status?id=<id>" -H "Authorization: Bearer $RUN_TOKEN"
# -> {"status":"done","ok":true,"key":"ondemand/…","research_records":…,"verified":true}
```

`RUN_TOKEN` is a Worker secret, also kept in Supabase Vault as `backup_run_token` (Nathan approved,
14 Dec 2026) so any session with database access can queue a run:
`select decrypted_secret from vault.decrypted_secrets where name = 'backup_run_token';`.
An email confirms each on-demand run too.

### Restoring

1. Download the file from the R2 bucket (Cloudflare dashboard → R2 → idebp-backups → `daily/…`).
2. `pip install cryptography`, then
   `python3 ops/backup-worker/decrypt-backup.py idebp-backup-private-key.pem <file> backup.jsonl`
   (refuses a truncated or altered file).
3. Load it into a Postgres database and check every row count against the backup:
   `python3 ops/backup-worker/restore-backup.py backup.jsonl --db postgresql://… [--apply-schema] [--into-schema-prefix restored]`.
   `--apply-schema` first runs the stored database code, for rebuilding a fresh Supabase project.
   `--into-schema-prefix` loads into separate schemas (e.g. `restored_public`) so live tables are untouched.

Restore test, 14 December 2026: an on-demand backup (85.8 MB encrypted, 597 MB of data) was
downloaded, its SHA-256 matched, it was decrypted with a temporary second key, and all 146 tables and
581,006 rows (30,069 research records, 206 sources) were loaded into a scratch PostgreSQL 16 database.
Every count matched the backup. Loading took 40 seconds. With `--apply-schema` on plain PostgreSQL, the
stored code ran apart from Supabase-only parts (extensions vault, vector, pg_cron, pg_net and the `auth`
schema), which exist on a real Supabase project. The temporary key was then removed from the Worker
and deleted.

### Supabase's own backups

The organisation is on the Supabase Pro plan, which includes daily physical backups kept for 7 days
(Dashboard → Database → Backups). Point-in-time recovery (restore to any second) is a paid add-on and is
not switched on.

## 4. Keys and secrets

| Secret | Where | Rotate |
| --- | --- | --- |
| Backup private key | Nathan only (`idebp-backup-private-key.pem`). Keep two copies offline (password manager plus USB). Without it the off-site backups cannot be opened. | Make a new key pair, set `PUBLIC_KEY` on the Worker; keep the old private key for older backups. |
| `EXPORT_TOKEN` | Worker secret; Vault holds only its SHA-256 (`backup_export_token_sha256`) | New token on the Worker, new hash in Vault. |
| `RUN_TOKEN` | Worker secret and Vault `backup_run_token` | Set both. |

## 5. Checks done

- 16 Nov 2026: safety catch, history tables and first nightly backup (3.7 MB, verified).
- 20 Nov 2026: export paged to fit the Edge Function CPU limit.
- 14 Dec 2026: export v3 (all schemas, DDL, live counts); Worker v3 (streaming, multi-key, every-run
  email, weekly copies, on-demand runs); pre-change snapshots enforced for bulk changes.
- 26 Dec 2026: the on-demand backup requested at 03:59 UTC was cut off by Cloudflare's 15-minute cron
  limit (logs: `exceededWallTime`, 900 s, 21 s CPU) with no email, because the alert ran in the same
  invocation. The data had grown from 387 MB to 1,090 MB of JSON since 14 Dec; runs took 5 to 12
  minutes. Worker v4 runs each backup as a Workflow instance (no wall-clock limit; one retry) and the
  every-minute cron checks each run, so a run that dies still sends FAILED and marks its result failed.
  Tested with unit tests and a local Workflows run (success and failure paths).
