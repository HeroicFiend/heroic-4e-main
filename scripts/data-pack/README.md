# Data packs

A data pack is a copy of the compendium database in one file. With it you can run the API
server against a full local database without importing anything yourself.

> The game data in a pack is not written by this project and is not licensed by it. It is offered for convenience and is taken down if its owner asks. To ask, open an issue in the repository that published this pack, or send a private message to a moderator on that project's Discord server.

Every pack carries that notice in its header.

This project publishes its own packs on the Releases page of its data repository,
<https://github.com/HeroicFiend/heroic-4e-data>, which also holds the same rows as text files.

## What is in a pack, and what never is

A pack holds the compendium tables, listed in `tables.mjs` as `PACK_TABLES`:
`import_runs`, `source_books`, `curation_patterns`, `entries`, `raw_elements`,
`entry_relationships`, `enrichments`, `curation_patches`, `builder_recommendations` and
`site_content` (public tables the site shows that are not compendium entries, such as the monster
themes and templates; served by key from `GET /api/site-content/:key`).

A database older than one of these tables (its migration has not run) cannot be dumped: the dump
stops and asks you to run the migrations first. A pack made before a table existed still restores
into a newer checkout: `npm run db:migrate` creates the table after the restore, with whatever
rows its migrations add.

A pack never holds user data. The dump never reads a row of these tables: `users`,
`saved_characters`, `saved_filters`, `user_preferences`, `user_source_settings`,
`homebrew_packs` and `homebrew_pack_entries`. The internal tables `_migrations` and
`parse_issues` are not in a pack either; the names in `_migrations` go into the pack's header.

Every table in the source database must be on one of these three lists. If the dump finds a
table that is on none of them, it stops and asks for a decision. A new table cannot slip into a
pack, and it cannot be left out without anyone noticing.

Some values are replaced on the way out. `import_runs` keeps no file path, importer options or
notes from the machine that ran the import. The rules are in `scrub.mjs`, and the pack's header
lists them too.

## The file

One gzip file of JSON lines:

- **Line 1** is the header. It holds the format version, the date the pack was made, the
  Postgres version, the migrations the source database had applied (and the last one), the
  replaced columns, the notice above, and, for each table, its columns, primary key, row count
  and hash.
- **Every other line** is one row, written by Postgres itself (`row_to_json`). Tables come in the
  header's order and rows in primary-key order. The header says how many lines each table has.

A table's hash is SHA-256 over its row lines, each followed by one newline. The dump, the
restore and `verify.mjs` all get the row text from Postgres with the same session settings
(time zone UTC, ISO dates, fixed number output, text keys sorted in the "C" collation), so the
hash does not depend on a machine's time zone, locale or settings. It has been checked within
one major version of Postgres; the header records the version a pack was made on.

## Commands

All three default to the local development database (`npm run db:start`). Pass
`--database-url` to use another one. The `DATABASE_URL` environment variable is not read, so a
pack never lands on a database that variable happens to point at.

```sh
# Make a pack (reads only; one consistent snapshot). Not inside the repository.
node scripts/data-pack/dump.mjs --out ../heroic4e-data-pack.jsonl.gz

# Load a pack into a database
node scripts/data-pack/restore.mjs --file ../heroic4e-data-pack.jsonl.gz

# Check a database against a pack
node scripts/data-pack/verify.mjs --file ../heroic4e-data-pack.jsonl.gz
```

`node scripts/check-data-pack.mjs` runs the whole round trip against the local server, using
scratch databases. When there is no local database, it prints "skipped" and stops.

## How a restore works

1. It reads the header. It stops if your checkout lacks a migration the pack was made with
   (update your checkout), or if your checkout has an older-numbered migration the pack's
   database never ran.
2. It refuses a database whose compendium or user tables already hold rows. Pass `--force` to
   replace the compendium anyway. User tables are never emptied. If user rows point at
   compendium rows (a homebrew pack's entries, say), the restore stops even with `--force`.
3. It applies the migrations up to the pack's last one (`packages/db/migrate.js --to`), so the
   tables have the pack's shape. It stops if any table's columns differ from the pack's.
4. In one transaction, it empties the compendium tables, loads the rows and checks every
   table's count and hash against the header. On any difference it rolls everything back and
   names the table.
5. Afterwards, `npm run db:migrate` applies any migrations newer than the pack.

The load follows a few rules so that the copy is exact:

- Postgres converts the JSON back to column types (`jsonb_populate_recordset`). No value is
  converted in JavaScript.
- Every stored column is written, so defaults such as new ids or `now()` never fire. Generated
  columns are not in the pack; Postgres computes them again.
- The tables' own triggers are switched off during the load. The `entries` trigger would
  otherwise rebuild the search index and set `updated_at` to the time of the restore. They are
  switched back on in the same transaction.
- Foreign keys stay on. Tables load parents first, so every reference is checked as it lands.

Exit codes: `0` done, `1` failed (the load changed nothing), `2` refused (the message says why).
