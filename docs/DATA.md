# Data

This page says where each kind of data lives, how to get a full database on your machine, and how to send in a correction.

## Three kinds of data

| Kind | Where it lives | Is it in this repository? |
|---|---|---|
| **The compendium**: classes, powers, feats, items, monsters and their rules | PostgreSQL. The application only reads it. | The shape of the tables is (the migrations). The rows are not: they are in the data repository, and reach your database as a data pack. |
| **What people make**: characters, campaigns, maps, homebrew, messages, bug reports | Firestore and Cloud Storage, under the rules in `firestore.rules` and `storage.rules` | No. It is never in a data pack either. |
| **Start-up files** the client loads first | `packages/client/public/data/` | They are generated from a running API. Do not edit them by hand. |

The API server never writes a person's data to PostgreSQL. A few tables from an earlier design are still in the schema (`users`, `saved_characters` and others); the application does not read or write them, and no data pack contains them.

## Where the game data lives

The game's text and names belong to Wizards of the Coast (see `NOTICE.md`). This repository holds the software. Tests quote the lines they need, and a correction quotes the line it corrects. Everything else is in a repository of its own, [heroic-4e-data](https://github.com/HeroicFiend/heroic-4e-data), in two forms:

- **As text files**, one row per line. They can be read, searched, compared between two dates and forked like any other repository.
- **As a data pack** on its Releases page: the same rows in one file. A database is loaded from the pack.

The MIT licence of this repository does not cover the data, and the data repository says so itself. Its README describes the files and how to make a pack from them.

## Getting a full database

1. Start the local database. It downloads and runs PostgreSQL in `.pg-data/`, on port 5433. You do not need to install anything.

   ```sh
   npm run db:start
   ```

2. Download the data pack from the [data repository's Releases page](https://github.com/HeroicFiend/heroic-4e-data/releases). It is one file whose name ends in `.jsonl.gz`. Keep it outside the repository folder.

3. Load it. The restore builds the tables, loads the rows and checks every table's row count and hash against the pack. If anything differs, it changes nothing and says which table.

   ```sh
   npm run db:pack:restore -- --file ../<the pack file>
   ```

4. Apply the migrations that are newer than the pack.

   ```sh
   npm run db:migrate
   ```

5. If you want to check the database against the pack again later:

   ```sh
   npm run db:pack:verify -- --file ../<the pack file>
   ```

The restore refuses a database that already holds compendium rows. `scripts/data-pack/README.md` describes the file format, every rule of a restore and the `--force` option.

### Without a data pack

`npm run db:migrate` on an empty database builds every table and leaves them almost empty. The application starts, the compendium is empty, and the character builder has nothing to build with. Pages that need a book table say that the content is not installed.

## What a data pack holds

- The compendium tables: source books, entries, the rules elements behind them, the relationships between entries, the corrections applied so far, and the builder's recommendations.
- `site_content`: public content the site shows that is not a compendium entry, such as the monster builder's themes and templates.
- The list of migrations the pack was made with. A restored database records them as applied.

A pack never holds a person's data, and the dump never reads the tables that could hold it. A table that is on neither list stops the dump, so a new table cannot get into a pack by accident.

## Migrations

The files in `packages/db/migrations/` are applied in name order by `npm run db:migrate`. The database records each one by file name, so a file is never applied twice.

**Some migrations are stubs.** They carried printed text in bulk: hundreds of entries each, or the monster builder's tables. Their file names and first comment line are kept, and their statements are not. Their result is in the data pack. On an empty database a stub does nothing.

**One file is kept for its name only.** `013_order_adept_will_errata.sql` is an earlier name of migration 017. The hosted site's database recorded it before the rename, so every data pack made from that database lists it, and a restore refuses a pack that lists a migration the repository lacks. The file runs nothing.

**Never edit a migration that has been released.** Production has already applied it and will not apply it again. Write a new one. Never rename one either: a database records a migration by its file name.

## Site content

The `site_content` table holds one row per key: the key, a format number and a JSON document. The API serves a row to anyone at `GET /api/site-content/<key>`. Because every row is public, the table must never hold a person's data or a secret.

Three keys exist today:

| Key | What it holds | Read by |
|---|---|---|
| `monster-themes` | The monster builder's themes and their options | `packages/client/src/data/monsterThemes.ts` |
| `monster-functional-templates` | The monster builder's templates | `packages/client/src/data/monsterFunctionalTemplates.ts` |
| `character-templates` | The ghost character template's traits and powers | `packages/client/src/data/characterTemplates.ts` |

What a theme option or a template does is written as data: a list of steps, with `{{ expression }}` placeholders where a number depends on the monster. `packages/client/src/data/monsterContentOps.ts` reads them. It accepts a fixed set of names and functions and nothing else, so a row cannot run code.

The client reads only the format numbers it knows, and checks a row in full before using it. When a row is missing (the API answers 404), could not be loaded, or is in a form the client cannot read, the page says which in one line and carries on without the content.

To check what an API serves:

```sh
npm run check:site-content -- --api http://localhost:3000
```

## The start-up files

The client loads two large payloads at start-up. To spare the API, they are exported once as files with a hash in their names, plus a small manifest (`packages/client/public/data/manifest.json`) that says which files are current. The files are made on your machine and are not in git.

```sh
API_URL=http://localhost:3000 npm run export:static-data
```

Set `API_URL` to an API that runs against your full database. Export again after any change to the data, before you deploy the client. Without these files the client asks the API instead, as it does in development.

## Sending in a correction

An entry that differs from the printed book or its errata is a bug, and a fix is welcome. `CONTRIBUTING.md` has the rules for a pull request. In short:

1. **Check the live site first.** The pack is a snapshot, and the published data may already have the fix.
2. **Find the row.** Every compendium entry has an internal id such as `ID_FMP_FEAT_123`. Look it up by name:

   ```sql
   SELECT internal_id, category, name FROM entries WHERE name = 'Sample Feat';
   ```

   The `entries` row with that `internal_id` holds the readable entry (name, fields, description). The `raw_elements` row with the same `internal_id` holds the rules the engine reads, as a list of elements in its `rules` column.
3. **Write one SQL file** in `packages/db/migrations/`, with a short descriptive name and no number. The maintainer numbers it when merging.
4. **Guard it.** Change the row only when it still has the old value, so that running the file twice, or on a database that already has the fix, does nothing:

   ```sql
   -- Sample Feat: the bonus applies to Reflex, not Fortitude.
   -- Source: <book>, page <n>; or <errata document>, <date>.
   UPDATE raw_elements
   SET rules = replace(rules::text, '"name": "Fortitude Defense"', '"name": "Reflex Defense"')::jsonb
   WHERE internal_id = 'ID_FMP_FEAT_123'
     AND rules::text LIKE '%"name": "Fortitude Defense"%';
   ```

5. **Cite the source** in the file's first comment: the book and page, or the errata document and its date. A fix without a source cannot be checked.
6. **Quote only the line you are correcting.** A file that adds whole entries or long passages of printed text cannot be merged. Data of that size goes into the next data pack instead: open an issue and describe it.

The maintainer checks the fix against a copy of the live data and applies it to the live site with a release. The next snapshot in the data repository carries it.

You can also show a correction as a pull request on the data repository, by editing the row in its text file and citing the source in the same way. An accepted one is applied to the live site as a migration here, and the next snapshot there carries it.

## If something in the data should not be there

`NOTICE.md` says who owns what and how to ask for something to be removed.
