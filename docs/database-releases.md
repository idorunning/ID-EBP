# Releasing database updates

Merging a pull request to `main` is the approval for the SQL in it. The workflow
`.github/workflows/database-release.yml` runs `scripts/release-database.mjs`, which:

1. runs the full test suite and the PostgreSQL checks again;
2. finds files in `supabase/migrations/` numbered after the switch-on point (`BASELINE` in the script) that are not live, comparing both number and name;
3. asks for an off-site backup and waits until it is done and verified, with no warnings;
4. copies every table the file names with `private.snapshot_before_change`, then re-reads the copy with `private.verify_snapshot`;
5. applies the file and records it in the live history, in one transaction;
6. comments on the pull request with the backup, snapshot and result lines.

Any step that is not confirmed stops the release. If a file fails, all of it is undone and later files do not run.
With no new files, a change to the script or workflow does a rehearsal: it takes a backup and changes nothing.
The rehearsal can also be started by hand from the Actions tab.

## Writing a file

Name it `YYYYMMDDHHMMSS_short_name.sql`, with a number later than every existing file and a name not used before. Include one of these lines:

```sql
-- snapshot: public.research_records, public.sources
-- snapshot: none (adds one function, changes no rows)
```

- List every existing table the file changes, including tables changed by functions it calls. The script spots direct writes that are not listed, but cannot see inside a function that is called.
- Drop or truncate one table per statement, and write `DO` blocks with `$$`, so the script can check them.
- Leave out `begin` and `commit`. Commands that cannot run in a transaction, such as `create index concurrently`, are refused.
- Bulk changes still need `select private.allow_bulk_change('reason');` in the file.
- One-off data corrections use the same route.
- **This repository and its logs are public.** Never put member details or other private data in a file.
- Run `node scripts/release-database.mjs --check` before opening the pull request. `npm test` checks this too.

Do not use `supabase db push` or Supabase's own GitHub integration on this project. Older files have different numbers in the live history, so those tools would run them again.
Scheduled jobs that write data are not affected and still follow `docs/database-safety-and-backups.md`.

## If a release stops

- **Refused by the database:** nothing from that file was kept. Correct it in a new pull request; the file may be edited because it was never applied.
- **Backup or table copy not confirmed:** fix the cause, then use "Re-run failed jobs".
- **Could not confirm that it was applied:** look for the file's number in `supabase_migrations.schema_migrations` before doing anything else. The number is there only if the whole file was applied.

Error text is left out of the public log. The full message is in the Supabase dashboard under Logs, Postgres.

## The key

`SUPABASE_RELEASE_TOKEN` is a Supabase access token limited to the ID-EBP project, with only **Database: Read and write**. It is stored in the GitHub environment `live-database`, which only `main` can use. The script refuses a full-access token. To stop all releases, delete the token in Supabase.

The Cloudflare website is published separately and may go live before the SQL, so write code that works with the database both before and after the change. The `directory-api` function is not released by this workflow.
