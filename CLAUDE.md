# ID-EBP (id-ebp.org)

Free international directory that signposts to evidence-based policing research. It never copies abstracts or full text and takes no credit for research. Write in British English.

## Where things are

- `public/` the website (plain HTML, CSS and JavaScript). `src/worker.mjs` the Cloudflare Worker.
- `backend/` account service and server code. `supabase/functions/` Edge Functions.
- `supabase/migrations/` database changes. `tests/` and `tests/database/`.
- `docs/` manuals. Read only the one the task needs; README.md has the project guide.

## Commands

- `npm ci`, then `npm test` (topic check, build and all tests). `npm run test:database` for database tests only.
- `npm run dev` to run locally.

## Releasing

- Merging to `main` deploys the website and applies new migrations to the live database. Merge only when it is ready to go live.
- Read `docs/database-releases.md` before writing a migration. Never use `supabase db push`.
- Edge Functions are not deployed by a merge.

## Live database (Supabase `hvwmystbqlocjixvwgfl`)

- Snapshot before every write, and keep the "SNAPSHOT OK #n" line: `select confirmation from private.snapshot_before_change(array['schema.table'], '<reason>'[, '<row filter>']);`
- This repository is public. Never commit secrets or member details.
