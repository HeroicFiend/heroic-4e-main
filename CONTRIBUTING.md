# Contributing

Thank you for wanting to help. This page says what kinds of change are welcome, how to test one, and what happens to a pull request.

The project is kept by volunteers in their spare time. Reviews can take a few days.

## Before you start

- **Get it running first.** `README.md` has the setup. If the setup fails on your machine, that is a bug worth an issue.
- **Read the map.** `docs/ARCHITECTURE.md` says where things are. `docs/GLOSSARY.md` explains the labels you will meet in comments and file names (`0.8.362`, `T-FOG`, `pass47`).
- **For anything larger than a fix, open an issue first** and say what you plan. It saves you from writing something that cannot be merged.
- **Players report bugs in the app**, with the bug button, not here. GitHub issues are for the code.

## What is welcome

- **A bug fix with a test** that fails before the fix and passes after it.
- **A power, feat or feature the table does not act on yet.** The coverage page in the app lists them. `docs/ARCHITECTURE.md` says how printed text becomes engine behaviour.
- **A data fix**: an entry that differs from the printed book or its errata. See "Data fixes" below.
- **Documentation**, including corrections to these pages.
- **Accessibility and phone layout fixes.**

## What cannot be merged

- **AI-generated art, icons or sounds.** The community asked for none, and the project has none. Icons come from the Lucide package.
- **Art, maps, fonts or sounds without a licence that lets everyone redistribute them.** Say where a file came from and under which licence.
- **Copies of game text.** A test may quote the lines it needs. A whole section of a book, a list of every power of a class, or a dump of entries may not be committed. Bulk data lives in the data repository (`docs/DATA.md`).
- **Anything that sends a user's data somewhere new**, adds tracking, or stores user data on the server. User data lives in Firestore under the security rules. The Postgres database is the read-only compendium.
- **Secrets**: keys, tokens, passwords, webhook addresses, or the address of anyone's own project.

## Tests

Run the tests that cover what you changed. You do not need the whole battery for a small change.

| What you changed | Run |
|---|---|
| Client helpers, pages, composables | `node --import tsx --test tests/unit/<file>.test.ts` |
| The character builder's store | `node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/<file>.test.mts` |
| The combat engine or how text is compiled | `npx tsx --test packages/shared/tests/combat/<file>.test.ts` |
| Types anywhere | `npm run typecheck:ratchet` |

The whole suites: `npm run test:unit`, `npm run test:store`, `npm run test:combat`, `npm run test:golden:offline`.

The release battery is `npm run verify:all`. It takes about twenty minutes, and its last step compares against a deployed site (the one named in your site settings, `docs/SELF-HOSTING.md`; without one that step is skipped), so run `npm run verify:fast` unless you were asked for the full one. The maintainers run the full battery before every release.

**Write the test first when you fix a bug.** Put the report's id in the test's header comment and say in one or two sentences what went wrong.

**Some tests read source text.** About twenty tests check that a line still exists in a source file. If one fails after you move code, read the test's comment: it says what the line protects.

### Engine changes

A fight is recorded as a list of commands and replayed from its seed. A change to the engine can make an old record replay differently, so the engine carries a version, `ENGINE_SCHEMA` in `packages/shared/src/combat/setup.ts`, and a fingerprint of its source files.

- `node scripts/engine-schema-check.mjs` fails when an engine source changed and the version did not.
- If your change can alter what any fight does, raise `ENGINE_SCHEMA` by one and add a line to the comment beside it.
- If it cannot (a comment, a type, a log message), say so in the pull request. The maintainers re-pin the fingerprint.

### The coverage gate

`node scripts/audit-coverage.mjs --gate --no-homebrew` reads every power, feat, feature and item in the compendium and counts how much of its combat text the engine acts on. It needs a database. It fails when a line that used to be acted on, or honestly marked as a note, becomes silent. If your change improves the numbers, say so and the maintainers move the pinned figures.

## Data fixes

The compendium lives in Postgres and is changed only by migrations in `packages/db/migrations/`.

1. Check the entry on the live site first. The published data has fixes your local copy may lack.
2. Write one SQL file. Make it safe to run twice, and make it do nothing when the row it expects is missing.
3. In its header comment, cite the source: the book and page, or the errata document and date. A fix without a source cannot be checked.
4. Quote only the line you are correcting.
5. Name the file with a short description and no number. The maintainers give it the next number when merging, because two open pull requests cannot both be next.

The maintainers check the fix against a copy of the live data and apply it to the live site with a release.

## Style

- **Match the code around you.** There is no formatter step. Do not reformat lines you are not changing.
- **Comments say why.** A comment that restates the code is noise. A comment that says which rule of the game the code follows, or which report led to it, is worth keeping.
- **No people in comments, tests or commit messages.** Write "a user reported" and give the report's id. Do not write a reporter's name or handle, and do not copy a user's character or campaign id into a test. Make up the names in test data.
- **Plain words in anything a player reads.** Say what happens at the table, not how it is built.
- **One rule for all text of a kind.** When the engine reads a printed sentence, it should read every sentence of that shape. A special case for one power is a last resort, and it carries a comment saying why the general rule could not be used.

## Pull requests

- One change per pull request. A fix and an unrelated tidy-up are two.
- Say what you changed, why, and which tests you ran. For anything visible, add a screenshot.
- CI must pass. It runs without any of the project's keys.
- The maintainers merge, and release from this repository. Your change is live on the site with the next release, and the release notes credit you unless you ask them not to.

## Licence of your contribution

The code is under the MIT licence (`LICENSE`). By opening a pull request you agree that your contribution is under the same licence, and you confirm that you wrote it or have the right to contribute it.

`NOTICE.md` explains what the licence does not cover: the game's own text and names belong to Wizards of the Coast.

## Security problems

Do not open an issue. See `SECURITY.md`.

## Conduct

See `CODE_OF_CONDUCT.md`.
