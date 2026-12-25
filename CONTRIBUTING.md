# Contributing to ID-EBP

Thank you for wanting to help. ID-EBP is the International Directory of Evidence-Based Policing, a free directory run by Thinking About Policing in the editor's spare time. Code, advice and bug reports are all welcome. You do not need to be an expert.

## Ways to help

- **Report a bug or a glitch.** Open an issue and say what you did, what you expected and what happened. A screenshot helps.
- **Suggest an improvement.** Open an issue first for anything larger than a small fix, so we can agree the approach before you spend time on it.
- **Review the code.** If you see something in the code or the database design that worries you, say so. An issue that explains the concern is as useful as a fix.
- **Fix something.** Send a pull request (see below).

Two things do not belong in a public issue:

- **Security problems.** Please report them privately. See [SECURITY.md](SECURITY.md).
- **Changes to a listing.** To correct, claim or remove a source or a research record, use the website or email hello@thinkingaboutpolicing.org. The directory content lives in the database, not in this repository.

## Running the project

You need Node.js 22 or later.

```sh
npm ci
npm run dev
npm test
```

`npm test` builds the Worker and runs every test, including the database tests, which use a local in-memory PostgreSQL. You do not need a Supabase or Cloudflare account, and you will never need access to the live database. [README.md](README.md) explains where things live.

## Sending a pull request

1. Fork the repository and create a branch from `main`.
2. Keep each pull request to one change. Small pull requests are reviewed faster.
3. Add or update a test when you change behaviour.
4. Run `npm test` and make sure it passes.
5. Describe what you changed and why. Link the issue if there is one.

Every pull request is reviewed by the editor before it is merged, and automated checks run on each one. Merging does not deploy the site: releases are made separately after acceptance checks.

## Ground rules for changes

These rules protect the people who use the directory. A pull request that breaks one will not be merged.

- **No secrets, ever.** Never commit keys, tokens, passwords, connection strings or `.env` files. Public files contain no service keys, and that must stay true.
- **No personal data.** Do not add real names, email addresses or account details to code, tests or documents. Tests use made-up addresses such as `member@example.test`.
- **Keep private things private.** Private tables stay closed to browser roles. A new table needs row level security and explicit grants, and a new privileged function needs a fixed `search_path` and no public execute right.
- **Database changes are new migrations.** Add a new file to `supabase/migrations/`. Do not edit a migration that has already been applied. Merging applies it to the live database, so follow [database releases](docs/database-releases.md), including the `-- snapshot:` line.
- **Escape everything shown on a page.** Text that comes from the database or a user is escaped before it is written into HTML, and links are checked before they are used.
- **Signposting only.** ID-EBP points to research. It does not rate the quality of studies, endorse interventions or take credit for anyone's work.
- **Accessible, plain and fast.** Pages must work with a keyboard and a screen reader, and on a phone.

## Your contribution and the licence

The code is released under the [MIT License](LICENSE). By sending a pull request you agree that your contribution is your own work and that it is released under the same licence. [NOTICE.md](NOTICE.md) lists what the licence does not cover, such as the ID-EBP name and logos and the directory content.

## Conduct

Be kind and assume good faith. See the [Code of Conduct](CODE_OF_CONDUCT.md).

## Questions

Open an issue, or email hello@thinkingaboutpolicing.org.
