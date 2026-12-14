# Golden snapshot harness

A small fixture-driven harness for the V3 character-builder interpreter. For
each fixture under `tests/fixtures/*.json` the runner builds a character
in-memory (mirroring the store's `recompute()` ordering), projects a small
deterministic snapshot of the result, and diffs it against
`tests/snapshots/<fixture>.json`. Any meaningful change to interpreter output
fails loudly; any deliberate change is accepted with `--update`.

Sister scripts: `scripts/test-golden-characters.js` (older, ~38 inline
scenarios) covers a broader corpus but with hardcoded assertions instead of
fixture files. Both run against the same local API.

## Prerequisites

The harness imports the interpreter from its built dist:

```bash
npx tsc -b packages/shared                # build the interpreter dist
```

**Offline replay needs nothing else** — recorded API responses live under
`tests/data/` and are committed. This is what CI runs.

Live/record modes pull entry data from a running API:

```bash
npm run db:start                          # local Postgres on :5433 (blocks — separate shell)
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/heroic4e npm run db:migrate
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/heroic4e npm run dev   # API on :3000
```

By default the live runner hits `http://localhost:3000`. Set `API_URL` to point
elsewhere (e.g. `API_URL=https://heroic4e.com npm run test:golden` to diff
against production — useful as a sanity check, not for CI).

## Commands

```bash
npm run test:golden            # diff every fixture against its snapshot (live API)
npm run test:golden:update     # write/refresh snapshots (live API)
npm run test:golden:record     # live API + save every response into tests/data/
npm run test:golden:offline    # replay from tests/data/ — no DB, no server (CI)
npm run test:unit              # node:test unit suites under tests/unit/
npm run test:e2e:prod          # Playwright smoke vs the LIVE site (run after deploys)
npm run typecheck:ratchet      # vue-tsc against the legacy-debt baseline
```

**After adding or changing fixtures:** run `test:golden:update` (snapshots),
then `test:golden:record` (refresh tests/data), then verify
`test:golden:offline` is green, and commit all three directories together.

First run on a fresh checkout writes new snapshots and exits 0. Subsequent
runs diff.

## The loop

When a user reports a bug:

1. Copy the nearest fixture in `tests/fixtures/` to a new file describing
   the buggy character (e.g. `L1_half_elf_warlord_dilettante_bug.json`).
2. `npm run test:golden:update` — the runner generates a snapshot reflecting
   *current* (buggy) behaviour. Read the snapshot. The bug should be visible
   somewhere (extra pending selection, wrong skill count, missing grant,
   etc.). The bug is now codified.
3. Fix the bug. `npm run test:golden` will fail because the snapshot no
   longer matches.
4. Eyeball the diff. If the new output is correct, `npm run
   test:golden:update` and commit the new snapshot alongside the fix.

That bug is now uncatchable-again. The corpus grows by one file per real bug.

## Fixture shape

```json
{
  "description": "What this fixture is locking down — used as a comment for future you",
  "level": 1,
  "raceId": "ID_FMP_RACE_7",
  "classId": "ID_FMP_CLASS_3",
  "choiceBundleIds": ["ID_FMP_HYBRID_CLASS_641", "ID_FMP_HYBRID_CLASS_360"],
  "featIds": [],
  "abilities": {}
}
```

- `raceId` / `classId` — primary entry IDs. Resolved from
  `/api/interpreter/entry-bundle/<id>`.
- `choiceBundleIds` — additional entry bundles to evaluate as resolved
  choices (hybrid halves, build packages, racial sub-options). They are
  evaluated after race + class, mirroring `store.recompute()`.
- `featIds` — chosen-feat bundles. Evaluated after level entries.
- `abilities` — optional point-buy overrides keyed by full name (`Strength`,
  `Constitution`, etc.). Empty `{}` keeps the interpreter's default 10s,
  which is the right starting point for most fixtures.

## Snapshot shape

The runner projects only what we want to lock down. See `projectSnapshot()`
in `run-golden.mjs` for the canonical list:

- `identity` (race, class, hybrid class name, level)
- `abilities` (final scores after bonuses)
- `vitals` (HP base, HP/level, surges, speed)
- `defenses` (AC + Fort/Ref/Will from `getStackedStat`)
- `pendingSelectionCount` + sorted `pendingSelections`
- `grantedIdsCount` + sorted `grantedNames`

Keep snapshots small. Whole-DOM snapshots cause "snapshot blindness" — devs
rubber-stamp big diffs without reading them. A 30-field JSON object is easy
to actually look at.

## CI

`.github/workflows/test.yml` runs a syntax-check and JSON-validity gate on
every push/PR. Full snapshot diffs need a Postgres + compendium seed in CI,
which is its own task. The syntax gate alone prevents broken runner code or
malformed fixtures from landing on `main`.
