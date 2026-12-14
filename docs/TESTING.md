# Testing

This page lists every kind of automated test in the repository, the command for each, what CI runs, and how to add a
test for a rules fix. Run every command from the repository root. Setting up the site itself (the database, the
Firebase emulators, a first run) is described in `README.md`.

## Before you run anything

```sh
npm ci
npx tsc -b packages/shared
```

The second line builds `packages/shared` into `packages/shared/dist/`. Many tests import `@heroic4e/shared`, which
resolves to that built output, so build it again after you change anything in `packages/shared/src/`.

Most tests use Node's built-in test runner (`node:test`) with `tsx` for TypeScript. None of the tests in the table
below need a database, a server or a browser unless the table says so.

## The kinds of test

| Kind | Where | Run all | Run one file |
|---|---|---|---|
| Unit | `tests/unit/*.test.ts`, `packages/shared/src/rules/__tests__/*.test.ts` | `npm run test:unit` | `node --import tsx --test tests/unit/<file>.test.ts` |
| Store flows | `tests/store/*.test.mts`, harness in `tests/store-harness/` | `npm run test:store` | `node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/<file>.test.mts` |
| Combat engine ("rules battery") | `packages/shared/tests/combat/*.test.ts`, helpers in `harness.ts` | `npm run test:combat` | `node --import tsx --test packages/shared/tests/combat/<file>.test.ts` |
| Golden characters | `tests/fixtures/*.json` against `tests/snapshots/` | `npm run test:golden:offline` | (runs all fixtures) |
| Client type check | the client, through `vue-tsc` | `npm run typecheck:ratchet` | |
| Server type check | the API | `npx tsc -p packages/server/tsconfig.json --noEmit` | |
| Engine schema gate | the engine's source fingerprint | `node scripts/engine-schema-check.mjs` | |
| Rules coverage gate | every power, feature, item and feat | `node scripts/audit-coverage.mjs --gate --no-homebrew` | needs a compendium database |
| Simulations | whole fights and delves | `npx tsx scripts/net-proving-sim.mjs` | |
| Delve generator | generated delves across party sizes | `npx tsx scripts/net-delve-gen.mjs` | |
| Replay parity | recorded attack rolls in `tests/parity/combat-log/` | `npm run test:replay-parity` | |
| Character file parity | `.dnd4e` files in `tests/parity/files/` | `npm run test:parity` | reads a compendium API |

`npx tsx --test <file>` works as well as `node --import tsx --test <file>` for a single combat or unit file.

### Unit tests

Pure functions and small pieces of glue: rules helpers, parsers, the power math, routes with their dependencies
passed in, Cloud Functions logic (the `functions/*Core.js` and `*Jobs.js` files), and guard tests that scan the source
for things that must not come back. A test that needs a file a public copy of the repository does not carry skips
itself with `needsFiles` from `tests/unit/helpers/needs-files.ts`.

### Store flows

These drive the real Pinia builder store (`packages/client/src/stores/builder-v3.ts`) and its composables under Node.
`tests/store-harness/shim.mjs` gives the client code what a browser would: an `import.meta.env` rewrite (through
`tests/store-harness/hooks.mjs`), an in-memory `localStorage` and IndexedDB, and fetch record and replay:

- interpreter data (`scaffolding`, `name-map`, `entry-bundle/*`) is served from the recorded data in `tests/data/`;
- every other request replays `tests/data/http-fixtures.json`;
- a request with no recording fails loudly. `RECORD_HTTP=1 npm run test:store` records the missing ones from
  `RECORD_BASE` when it is set, else from the site named in the site settings (`SITE_ORIGIN`, see
  `scripts/lib/site-settings.mjs`), else from the local API (it says so).

Store tests must use the `.mts` extension. The repository root is CommonJS and the client is ESM; a `.ts` test loads
a second copy of Pinia and `setActivePinia` stops working.

### Combat engine tests

Each file builds a small encounter with `packages/shared/tests/combat/harness.ts`, runs commands with scripted dice,
and asserts on the events and the state. Most also compile a power or feature from its printed lines first and assert
on the compiled shape. [ENGINE.md](ENGINE.md) has a worked example and explains the harness. There are several
thousand tests here; the full run takes minutes.

### Golden characters

`tests/run-golden.mjs` builds each fixture character in `tests/fixtures/` the way the builder's `recompute()` does,
projects a small snapshot (hit points, defenses, granted features, pending choices, trained skills) and compares it
with `tests/snapshots/<fixture>.json`.

| Command | What it does |
|---|---|
| `npm run test:golden:offline` | Replays recorded API responses from `tests/data/`. No database, no server. This is what CI runs. |
| `npm run test:golden` | Reads a running API (`http://localhost:3000`, or `API_URL`). |
| `npm run test:golden:update` | Writes new snapshots after a deliberate change (needs a running API). |
| `npm run test:golden:record` | Reads a running API and saves every response into `tests/data/`. |

After adding or changing a fixture: update the snapshots, record the data, check that the offline run passes, and
commit `tests/fixtures/`, `tests/snapshots/` and `tests/data/` together. `tests/README.md` has more on the harness.

### Type check ratchet

The client still has type errors in older code, so `vue-tsc` cannot be a hard gate. `scripts/typecheck-ratchet.mjs`
runs `vue-tsc -b` on `packages/client` and fails on any error signature (file and error code) that is not in
`tests/typecheck-baseline.json`, or that appears more often than recorded. When you fix type errors, lower the
baseline with `npm run typecheck:ratchet:update` and commit it. Never raise it to make a change pass.

The server has no recorded debt: `npx tsc -p packages/server/tsconfig.json --noEmit` must pass clean.

### Engine schema gate

`scripts/engine-schema-check.mjs` fails when the files that decide how a recorded fight replays have changed and
`ENGINE_SCHEMA` has not been raised. Even a comment change in one of those files fails it. [ENGINE.md](ENGINE.md)
explains when to raise `ENGINE_SCHEMA` and when to re-pin instead.

### Rules coverage gate

`scripts/audit-coverage.mjs --gate` compiles every element a character sheet can carry and fails when any is silent,
when the automated or accounted share drops below the numbers pinned in `rules-coverage/gate.json`, or when an
override has no reason. It needs a compendium database (by default the local one on port 5433; [DATA.md](DATA.md)
says how to load one) and skips with a message, exiting 0, when none is reachable. [ENGINE.md](ENGINE.md) explains
what it counts.

### Simulations, delve generator, replay parity

- `scripts/net-proving-sim.mjs` plays whole fights and delves with the monster brain and hero bots and checks
  invariants: no rejected brain commands, no stalemates, the same seed gives the same result.
- `scripts/net-delve-gen.mjs` generates delves for every party size and checks budgets, walkability and softlocks.
  `PROVING_GEN_SEEDS=1` runs one seed.
- `scripts/replay-parity.mjs` replays recorded attack rolls through the engine; known differences are listed in
  `tests/parity/combat-log/known-deltas.json`.

### Character file parity

`tests/parity/run-parity.mjs` runs Character Builder save files through the interpreter and compares the result with
each file's own stat block. It reads the compendium from `API_URL`, else from the site in the site settings
(`SITE_ORIGIN`), else from the local API of `npm run local` (it says so), and it
mostly reports differences rather than failing. Some sample files are not in the public repository.

## The release battery: `scripts/verify-all.mjs`

`npm run verify:all` runs these steps in order and stops at the first failure:

| Step | Command | What it checks |
|---|---|---|
| shared dist | `npx tsc -b packages/shared` | `packages/shared` builds; later steps import the build. |
| workspace links | `node scripts/check-workspace-links.mjs` | `node_modules/@heroic4e/*` point into this checkout, not a copy elsewhere. |
| typecheck ratchet | `npm run typecheck:ratchet` | No new client type errors. |
| unit tests | `npm run test:unit` | |
| rules battery | `npm run test:combat` | The combat engine tests. |
| schema bump gate | `node scripts/engine-schema-check.mjs` | `ENGINE_SCHEMA` raised when the engine changed. |
| coverage gate | `node scripts/audit-coverage.mjs --gate --no-homebrew` | No silent element, no drop in coverage. |
| sim battery | `npx tsx scripts/net-proving-sim.mjs` | Whole fights and delves. |
| delve-gen net | `npx tsx scripts/net-delve-gen.mjs` | The delve generator. |
| replay parity | `node scripts/replay-parity.mjs` | Recorded attack rolls. |
| store flows | `npm run test:store` | |
| golden corpus | `node tests/run-golden.mjs --offline` | |
| client build | `npm run build:client` | The client builds. |
| no lookbehind | `node scripts/check-no-lookbehind.mjs` | No built chunk holds a regex lookbehind, which Safari before 16.4 cannot parse. |
| parity vs prod | `node tests/parity/run-parity.mjs` | Character file parity against the deployed site's API (`API_URL`, else `SITE_ORIGIN` from the site settings); skipped with a note when neither is set. |

`npm run verify:fast` stops after the golden corpus (it skips the last three steps) and runs the delve generator with
one seed.

## What CI runs

`.github/workflows/test.yml` runs on every push to `main` and on every pull request, with read-only permissions and no
secrets. The `verify` job runs, in order: a syntax check of `tests/run-golden.mjs`, a check that every
`tests/fixtures/*.json` file is valid JSON, the shared build, the unit tests, the engine schema gate, the store flows,
the golden corpus offline, and (on Linux only) the type check ratchet.

In a public repository the `verify` job runs on both Linux and Windows, and a second job, `rules battery`, runs
`npm run test:combat`. CI does not run the coverage gate (it needs a compendium database), the simulations, the delve
generator, replay parity, the server type check or the `check-*` scripts below.

## The `check-*` scripts

`scripts/check-*.mjs` are standalone checks, each run as `node scripts/<name>.mjs`. None of them is part of CI. The
header comment of each says what it checks and what it needs. They fall into these groups:

| Group | Scripts | Needs |
|---|---|---|
| Firestore and Storage rules matrices | `check-site-rules`, `check-vtt-rules`, `check-campaign-join-rules`, `check-messaging-rules`, `check-gift-rules`, `check-loot-rules`, `check-session-rules`, `check-firestore-rules` | The Firebase emulators (most of these scripts start their own on private ports). |
| Cloud Functions against the emulators | `check-messaging-functions`, `check-session-functions`, `check-crash-alert-functions` | The Firebase emulators. |
| API routes and client code against the emulators | `check-hidden-homebrew-api-1105`, `check-join-grant-1106`, `check-encounter-queue` | The Firebase emulators. |
| Click-throughs in a headless browser | `check-site-browser`, `check-messaging-browser`, `check-session-browser`, `check-gift-browser`, `check-table-engine-browser`, `check-seat-visibility-browser`, and the dated `check-*-1105` / `check-*-1106` checks | The emulators, Playwright's Chromium and the dev client. Several read the compendium through the dev proxy from the live site's API, read only. |
| Built client | `check-no-lookbehind`, `check-color-mix-fallback`, `check-csp-report-only` | `npm run build:client` first. |
| Page safety | `check-safe-html`, `check-safe-html-pages` | A headless browser; `--db` reads the local compendium database. |
| Data | `check-data-pack` (`npm run check:data-pack`), `check-site-content` (`npm run check:site-content`), `check-compendium-pagination` | The local compendium database or a running API. |
| Release settings | `check-site-config`, `check-api-engine-schema`, `check-workspace-links` | See each header; the first two compare this checkout with the settings or the API it is about to ship to. |
| Small static checks | `check-pending-movement`, `check-token-visibility` | Nothing. |

The Firebase emulators need the Firebase CLI and Java; see `README.md` for setting up a local copy of the site. The browser checks run
Chromium headless and never open a window.

## Adding a test for a rules fix

Pick the layer where the bug lives, and write the test so that it fails before your fix.

| The bug | Where the test goes |
|---|---|
| A number on the sheet is wrong (a defense, a skill, hit points, a power's attack bonus) | `tests/unit/` for a pure function; `tests/store/` if it only shows when the builder store runs (choices, levels, equipment). For a whole character, a new fixture in `tests/fixtures/` with its snapshot. |
| A power, feature, item or monster does the wrong thing in a fight | `packages/shared/tests/combat/`: compile the element from its printed lines, assert on the compiled shape, then play it with the harness. See the worked path in [ENGINE.md](ENGINE.md). |
| A compendium entry's data is wrong | The fix is a migration ([DATA.md](DATA.md)); test the behaviour it changes with a recorded bundle in `tests/data/bundles/` or a fixture. |
| A Firestore rule | The matching `check-*-rules.mjs` matrix. |

Conventions the existing tests follow:

- One file per fix, named for what it tests. Many older files carry a date or release prefix
  ([GLOSSARY.md](GLOSSARY.md) explains them); a new file does not need one.
- A header comment says what the test guards, the tracker ticket id if there is one, and the command that runs it.
- Tests are deterministic: dice come from `scriptedRng` (the harness's `runner`), never from `Math.random`.
- A change to the engine that changes how a recorded fight plays raises `ENGINE_SCHEMA` in the same change.

## The rule for test data

Test data must be ours to publish.

- **No one's own content.** No user's characters, homebrew, maps, campaign text, messages or account ids in fixtures.
  Write a made-up character, card or document in the right shape instead (the samples in `tests/data/foundry/` are
  made up this way).
- **Quote only what the test needs from the books.** A test may quote the printed line it checks; it must not carry
  whole entries or long passages. The full game data is not in the repository ([DATA.md](DATA.md) explains why).
- **No third-party files without a licence that allows it**, such as map art or another tool's sample files.
- **No names.** Refer to the person who reported a problem as "a user" and cite the tracker ticket id.
- **No secrets.** No passwords, tokens or sign-in details in any tracked file. The browser checks make their accounts
  in the auth emulator with random passwords.
