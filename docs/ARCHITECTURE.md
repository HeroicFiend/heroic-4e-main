# Architecture

This is a map of the code for someone who has just cloned the repository. It says where things live and how the main
pieces fit together. It does not explain every file. When a file's header comment disagrees with this page, trust the
code. Running the site on your own machine is described in `README.md`. Words and labels you will meet in comments are
explained in [GLOSSARY.md](GLOSSARY.md).

Two questions this page answers directly:

- **Where is a power compiled?** In `packages/shared/src/combat/compilePcPower.ts` (`compilePcPower`), using the
  sentence grammar in `packages/shared/src/combat/effectText.ts`. See [How a fight runs](#how-a-fight-runs) here, and
  [ENGINE.md](ENGINE.md) for the whole path from printed text to the table.
- **Where is a table drawn?** By one PixiJS drawing engine, `packages/client/src/engine/MapEditorEngine.ts`, driven by
  the page `packages/client/src/pages/VttPage.vue`. See [How a table is drawn](#how-a-table-is-drawn).

## What the software is

Heroic 4e is a free, fan-made toolkit for D&D 4th edition: a character builder and sheet, a compendium, a map editor,
a virtual tabletop (VTT) for campaigns, and generated dungeons ("delves") played on a rules engine. Data lives in three
places ([DATA.md](DATA.md) has the details):

- **Postgres: the compendium.** Races, classes, powers, feats, items, monsters, and the rule elements behind them.
  The browser never talks to Postgres. It reads the compendium through the API in `packages/server`, and the API only
  reads it. A small `site_content` table holds public tables that are not compendium entries (monster themes, monster
  templates, the ghost character template), served at `GET /api/site-content/:key`.
- **Firestore: everything a user creates.** Characters, campaigns, maps, homebrew packs, messages, bug reports, the
  live state of a table (tokens, fog) and of an engine-run fight. Access rules are in `firestore.rules` and
  `storage.rules`.
- **Static files shipped with the client.** `packages/client/public/data/manifest.json` names the current start-up
  files: the rules "scaffolding" and an id-to-name map, exported from a running API by
  `scripts/export-static-data.js`, and the coverage residual published by `scripts/publish-residual.mjs`. Smaller
  hand-written tables (conditions, encounter budgets, treasure parcels, the changelog) are TypeScript files in
  `packages/client/src/data/`.

## Folders

| Path | What it is for |
|---|---|
| `packages/client` | The website: Vue 3 + Vite + TypeScript, Pinia stores, PixiJS for maps. |
| `packages/shared` | Pure TypeScript used by client and server: the rules interpreter, the combat engine and its compilers, the delve generator, rules helpers. |
| `packages/server` | Fastify API over the read-only compendium; also renders some pages for search engines and answers Discord. |
| `packages/db` | SQL migrations (`packages/db/migrations/`) and the runner `packages/db/migrate.js`. |
| `packages/importer` | The original import of source data files into Postgres, plus enrichment and curation scripts. The compendium is changed through migrations now, not by importing again. |
| `functions/` | Firebase Cloud Functions, all triggered by Firestore writes or a schedule. |
| `bot/` | A small optional Discord status bot. |
| `tests/` | Unit tests, store tests and their harness, the golden characters, parity harnesses, recorded test data. |
| `scripts/` | Release checks, audits, data export and data packs, the local database helper, maintenance tools. |
| `rules-coverage/` | `gate.json`: the pinned rules-coverage numbers the coverage gate compares against. |
| `docs/` | Longer notes on specific topics. |
| `.github/workflows/` | CI (`test.yml`) and other workflows. |

## How a character is built

The builder does not hard-code most class or race rules. The source data carries its own small rules language, and
the **rules interpreter** in `packages/shared/src/interpreter/` runs it. [INTERPRETER-ARCHITECTURE.md](INTERPRETER-ARCHITECTURE.md)
describes it in depth; [INTERPRETER-EDGE-CASES.md](INTERPRETER-EDGE-CASES.md) lists the quirks of the data it reads.

**What a RuleNode is.** Every compendium element (race, class, feature, feat, item, level) carries a list of rule
nodes. The type is `RuleNode` in `packages/shared/src/types.ts`: a `tag` and a map of string `attrs`. The tags are
`statadd` (add to a stat), `grant` (give another element), `select` (ask the player to choose), `modify` (change a
field of another element), `replace` (offer a power swap), `textstring` (store a text property) and `drop` (remove an
earlier grant).

**Where rules come from.** The importer (`packages/importer/src/parsers/xml-parser.ts`) stored every element's rule
nodes in the `raw_elements` table. The server does not interpret them. `packages/server/src/routes/interpreter.ts`
and `packages/server/src/services/interpreter.ts` serve three main payloads: the scaffolding (level and internal
entries), the id-to-name map, and "entry bundles" (an element plus its whole grant chain). Homebrew elements come from
Firestore with their own rule nodes and go through the same path (`packages/client/src/utils/homebrewResolve.ts`).

**The interpreter's entry points.**

| File | What it does |
|---|---|
| `packages/shared/src/interpreter/index.ts` | The public surface. |
| `packages/shared/src/interpreter/evaluator.ts` | `evaluateEntry` and `evaluateRuleNodes` send each node to its handler. |
| `packages/shared/src/interpreter/handlers/` | One file per tag: `statadd.ts`, `grant.ts`, `select.ts`, `modify.ts`, `replace.ts`, `textstring.ts`, `drop.ts`. |
| `packages/shared/src/interpreter/context.ts` | The `CharacterEvalContext` that collects results: stat stacking, defenses, power and feat slots. |
| `value-parser.ts`, `requires-checker.ts`, `prereqs.ts` | Value expressions, conditions and prerequisites. |
| `equipment-rules.ts`, `item-sets.ts`, `resistStacking.ts`, `resistLadder.ts` | Equipment, item sets, resistances. |

Other rules helpers that are not rule-node driven (bonus stacking, multiclassing, hybrids, slots, power text) live in
`packages/shared/src/rules/`.

**How the client uses it.** The builder store is `packages/client/src/stores/builder-v3.ts` (the name is historical;
it serves `/builder`). It loads the scaffolding once, loads entry bundles as the player picks things
(`packages/client/src/api/interpreter.ts`, which also caches bundles in IndexedDB), and its `recompute()` function
replays every chosen element through the interpreter in a fixed order. Pages read computed values from the store. The
builder page is `packages/client/src/pages/BuilderPage.vue`; the sheet is `packages/client/src/pages/SheetPage.vue`,
which renders `packages/client/src/pages/SheetResponsivePage.vue`. Power-card math (attack bonus, damage expression) is
in `packages/client/src/composables/usePowerUsage.ts` and `packages/shared/src/powerMath.ts`.

## How a fight runs

The combat engine is in `packages/shared/src/combat/`. It is pure TypeScript with no browser or Firebase code, so the
same engine runs in the browser, in tests and on the server. [ENGINE.md](ENGINE.md) covers it in depth; this is the
short version.

**State, commands and events.** The types are in `packages/shared/src/combat/types.ts`: `EncounterSetup` (who is in
the fight, the map, their powers), `EncounterState`, `Command` (a union of everything a creature or the host can do),
`EncounterEvent`, `PowerDef`, `Effect`, `TriggerDef` and `PlayerView`.

- `packages/shared/src/combat/setup.ts`: `createEncounter(setup)` builds the first state. This file also holds
  `ENGINE_SCHEMA`, the engine's version number.
- `packages/shared/src/combat/engine.ts`: `propose(state, command)` says whether a command is legal, without changing
  anything. `execute(state, command, rng)` returns a new state plus the events the command produced; it never mutates
  its input, and an illegal command gives back the old state with a `CommandRejected` event. `decisions(state)` lists
  open windows (interrupts, reactions, choices) waiting for an answer.
- `packages/shared/src/combat/engine/`: the work itself. `commands.ts` dispatches commands; `attack.ts`,
  `effects.ts`, `triggers.ts`, `movement.ts` and `turns.ts` are the largest pieces; `ctx.ts` is the per-command
  context.
- Shared rule pieces: `conditions.ts` (what each condition does), `modifiers.ts`, `durations.ts`, `geometry.ts`
  (squares, walls, line of effect).
- `packages/shared/src/combat/view.ts` and `packages/shared/src/combat/redact.ts`: what each side may see.
  `packages/shared/src/combat/logEntries.ts` and `packages/shared/src/combat/describe.ts` turn events into the
  site's combat log.

**Seeded dice.** The engine only calls `rng.die(sides)`. `packages/shared/src/combat/rng.ts` has `seededRng` (seeded
generator), `playbackRng` (replays a recorded list) and `scriptedRng` (tests queue the exact rolls they want). Every
roll is appended to `state.rngLog`.

**Replay.** The setup, the command list and the dice log together reproduce a fight exactly:
`replay(setup, commands, rngLog)` in `packages/shared/src/combat/replay.ts`. The server uses it to check Gauntlet runs
before they go on the board (`packages/server/src/routes/proving.ts`), and tests use it to compare a replay with a
live state.

**From printed text to something the engine can run.** Powers, features, items and monsters arrive as text. The
compilers turn that text into `PowerDef`s, triggers and modifiers. Anything they cannot express is returned in
`notAutomated` and shown to the player as a line to apply by hand, never dropped silently.

| What | Compiled by |
|---|---|
| A hero's power | `compilePcPower` in `packages/shared/src/combat/compilePcPower.ts` |
| A class feature, racial trait, feat or item property | `compileFeature` in `packages/shared/src/combat/compileFeature.ts`, which checks the override table `packages/shared/src/combat/featureOverrides.ts` first |
| A magic item | `compileItem` in `packages/shared/src/combat/compileItemPower.ts` |
| A monster | `compileMonster` and `monsterSetupFrom` in `packages/shared/src/combat/compileMonster.ts` |
| The sentences inside all of them | `parseEffectText` and `parseZoneText` in `packages/shared/src/combat/effectText.ts`; trigger sentences in `packages/shared/src/combat/triggerText.ts` |

For a hero, `packages/client/src/proving/heroSetup.ts` (`loadHeroSetup`, `buildHeroSetup`) is the caller: it takes
each power card with the sheet's own math from `usePowerUsage.ts`, every feature and every equipped item, compiles
them, and returns the hero's `PcSetup` with a verdict for every line of combat text.

## How a table is drawn

The campaign table is the page `packages/client/src/pages/VttPage.vue`, at the route `/campaign/:campaignId/vtt`. A
delve is played on the same page (a campaign whose kind is `proving`).

**The page is very large** (over 24,000 lines: the script block runs to about line 21,700, then the template and the
styles). It will stay that way for now. To find your way in it, search for its region headers: comment lines that
start with `// ──`. The main ones, in order: State; Attack resolution; Monster auras; Forced movement; Computed; Dice;
Chat / Log; Sidebar; Lifecycle; Engine Init; Map Loading; Player Build Loading; Live combat-state persistence;
Movement modes; Power Use Handler; Monster Power Handlers; Encounter Setup Handlers; Watchers; Zones & auras; Token
Interaction; Door interaction; Measure tool; VTT Context Menu; Fog Actions; Token Add; Table mode; AoE targeting;
Proving Grounds on the 4e Encounter Engine; Host-executor lease; The engine: host, client, mirrors, delve; The feed;
Decisions for my seat; My seat: the actor panel; Attacks. Most of the logic the page calls is in composables it
imports; the table below says which carries what.

**Drawing.** There is one PixiJS drawing engine for both the table and the map editor:
`packages/client/src/engine/MapEditorEngine.ts`. It owns the layers, walls and doors (`rebuildWalls`), tokens
(`rebuildTokens`, `updateTokenDisplay`), fog (`updateFog`), overlays and measurement. Around it:

| Path | What it holds |
|---|---|
| `packages/client/src/engine/fog/` | `FogRenderer.ts`, `LineOfSightSystem.ts`, `engineSight.ts` (sight from the combat engine). |
| `packages/client/src/engine/lighting/` | Lights, the raycaster and a spatial hash of walls. |
| `packages/client/src/engine/WallGeometry.ts` | Wall and door positions. |
| `packages/client/src/engine/tools/` | One class per editor tool (walls, doors, rooms, fog brushes, measure, templates), listed in `ToolRegistry.ts`. |
| `packages/client/src/engine/fx/`, `packages/client/src/engine/weather/` | Attack effects and weather. |
| `packages/client/src/engine/measurePath.ts`, `packages/client/src/engine/dragReach.ts` | Movement cost and reachable squares when dragging a token. |
| `packages/client/src/engine/tokenDrawOrder.ts`, `packages/client/src/engine/nameplateLayout.ts` | Which token draws on top, and where nameplates go. |
| `packages/client/src/engine/types.ts` | `MapToken`, `WallSegment`, `DoorSegment` and the other map shapes. |

**The composables behind the page.**

| Composable | What it carries |
|---|---|
| `useTokenSync.ts` | One Firestore document per token under `campaigns/{id}/session/current/tokens/`. |
| `useFogSync.ts`, `useFogWatchdog.ts`, `useSeatExplored.ts` | Revealed and explored fog. |
| `useVttSession.ts` | The session's lifecycle (start, pause, end), joining and presence. |
| `useMapRuntime.ts` | What happens on a map during play: doors opened, traps sprung, zones placed, the round. |
| `useInitiative.ts`, `useCombatAutomation.ts`, `useCombatResources.ts` | Initiative, combat helpers and surges, action points and rests at a table run by hand. |
| `useAuras.ts`, `placeTemplateZone.ts` | Auras around tokens, and area templates placed as zones. |
| `useTableFeatures.ts` | The selected hero's features, compiled the same way the engine compiles them. |
| `useVttTargeting.ts`, `useTableMarks.ts`, `useMarkPenalties.ts` | Targeting and marks. |
| `useTableEngine.ts`, `useEncounterHost.ts`, `useEncounterClient.ts`, `useEngineMirrors.ts`, `useTableFloors.ts` | A fight run by the combat engine (below); `useTableFloors.ts` keeps the engine and the map agreeing on floors. |
| `useDelveRun.ts`, `useProvingRun.ts` | A delve. |
| `useCombatLog.ts`, `useDice.ts`, `useDice3D.ts` | The log and dice. |

All of these are in `packages/client/src/composables/`. `packages/client/src/utils/vttPermissions.ts` and
`packages/client/src/utils/seatVisibility.ts` decide who may move or see what.

**How the table and the engine talk.** In an engine-run fight, one browser tab is the host.
`packages/client/src/composables/useEncounterHost.ts` runs the engine: it executes its own player's commands, reads
other players' commands from `campaigns/{id}/intents`, plays monsters with the monster brain, and publishes the state,
a per-side view and the event feed under `campaigns/{id}/engine/`. Other tabs only render what is published, and
`useEngineMirrors.ts` copies the engine's state into the token records the table already draws. For a campaign table,
`packages/client/src/proving/tableSetup.ts` converts the placed tokens and map into an `EncounterSetup` through the
same converter the delves use (`packages/shared/src/proving/mapToEncounter.ts`). The files in
`packages/client/src/proving/` named `table*.ts` handle the edges between a table run by hand and a fight run by the
engine.

**The map editor.** `packages/client/src/pages/MapEditorPage.vue` with the stores
`packages/client/src/stores/mapEditor.ts` and `packages/client/src/stores/layerTree.ts`, drawing through the same
`MapEditorEngine`. Maps are saved to Firestore by `packages/client/src/api/editorMaps.ts`. Universal VTT files are
imported by `packages/client/src/engine/importers/UvttImporter.ts`. Licensed map art is not in the repository; the art
lists resolve to stubs in `packages/client/src/data/site-art-stub/` (see the `@site-art` alias in
`packages/client/vite.config.ts`).

## Generated dungeons (the Proving Grounds)

`packages/shared/src/proving/` holds the pure, seeded parts: `dungeonGen.ts` (layout), `budget.ts` (encounter
budgets), `mapToEncounter.ts` (map to `EncounterSetup`), `brain.ts` (monster decisions, checked with `propose` so it
can only issue legal commands), `heroBot.ts` (party bots for simulations), `hostLoop.ts` (the turn driver shared by
the live host and simulations) and `sim.ts` (whole fights and delves without a browser). The client turns a plan into
a map with `packages/client/src/engine/dungeonComposer.ts` and runs a delve with
`packages/client/src/composables/useDelveRun.ts`. The weekly Gauntlet uses a seed only the server can derive.

## The server

`packages/server/src/server.ts` starts the app: it applies any migration not yet recorded in the `_migrations` table,
checks the database, then builds the app. `packages/server/src/app.ts` registers rate limiting, the cross-origin
policy, the auth hook and all routes. Route files are in `packages/server/src/routes/` and the queries behind them in
`packages/server/src/services/`. `packages/server/src/db.ts` is the Postgres pool,
`packages/server/src/middleware/auth.ts` verifies Firebase sign-in tokens, and `packages/server/src/site.ts` reads the
site's own address and name from the environment.

The server stores no user data in Postgres; that database is the read-only compendium. It does write some Firestore
documents with admin rights where clients are not allowed to: joining a campaign by invite code
(`packages/server/src/routes/campaigns.ts`), Gauntlet results (`packages/server/src/routes/proving.ts`, after
replaying the run), and Discord account links and campaign links (`packages/server/src/routes/discordLink.ts`,
`packages/server/src/services/discordCampaign.ts`).

Some pages are rendered on the server so search engines and link previews see real content.
`packages/server/src/routes/entryShare.ts` with `packages/server/src/services/entrySeo.ts` serves `/entry/:id` and
homebrew entry pages; `packages/server/src/routes/share.ts` serves shared characters at `/c/:id`;
`packages/server/src/routes/sitemap.ts` serves the sitemaps. `firebase.json` routes those paths and `/api/**` from
hosting to the API. Discord slash commands arrive at `packages/server/src/routes/discord.ts`
([DISCORD-BOT.md](DISCORD-BOT.md)).

## Cloud Functions and the Discord bot

**Cloud Functions** (`functions/`) are all event-driven. `functions/index.js` reacts to bug reports and their comments
(posting to Discord), shared materials, campaign updates and session recaps. `functions/messaging.js` handles new
messages, members leaving, push notifications and a scheduled attachment sweep. `functions/discordTable.js` posts turn
pings, questions to players and table log lines to a linked Discord server, with a sweep every ten minutes.
`functions/crashAlert.js`, `functions/packRatings.js` and `functions/sessions.js` handle error reports, homebrew pack
ratings and session documents. Most trigger files keep their logic in a matching `*Core.js` or `*Jobs.js` file so it
can be tested without Firebase. `functions/site.js` reads the site's address and name.

**The bot** (`bot/bot.mjs`) is a small always-on process. On a timer it reads the open bug count and the latest
release from Firestore and shows them as its Discord status. It does not handle commands; those go to the API.

## Tests

[TESTING.md](TESTING.md) is the full guide: every kind of test, the command for each, what CI runs, and how to add a
test for a rules fix. In short: unit tests in `tests/unit/`, builder-store tests in `tests/store/`, the combat
engine's tests in `packages/shared/tests/combat/`, recorded golden characters run by `tests/run-golden.mjs`, a type
check ratchet, the engine schema gate and the rules coverage gate. Many tests import `@heroic4e/shared` from its
built output, so build it first with `npx tsc -b packages/shared`.

## Where do I look for…

In this table, **shared/** means `packages/shared/src/` and **client/** means `packages/client/src/`.

| Task | Start here |
|---|---|
| A power does the wrong thing in a fight | shared/`combat/compilePcPower.ts` and shared/`combat/effectText.ts` for how its text was read; shared/`combat/engine/attack.ts` and shared/`combat/engine/effects.ts` for how it ran. [ENGINE.md](ENGINE.md) has a worked path. |
| A power's attack bonus or damage is wrong on the card | client/`composables/usePowerUsage.ts`, shared/`powerMath.ts` |
| A feat's bonus is missing on the sheet | The feat's rule nodes (`/api/interpreter/entry-bundle/:id`), then shared/`interpreter/handlers/statadd.ts` and shared/`interpreter/context.ts`, then `recompute()` in client/`stores/builder-v3.ts`. Add a case in `tests/store/`. |
| A class feature or feat does nothing in a fight | shared/`combat/compileFeature.ts`, then shared/`combat/featureOverrides.ts` |
| A trigger ("when an enemy hits you…") is misread | shared/`combat/triggerText.ts`, then shared/`combat/engine/triggers.ts` |
| A monster acts wrongly | shared/`combat/compileMonster.ts` for its powers; shared/`proving/brain.ts` for its choices |
| A compendium entry has a typo | A new SQL migration in `packages/db/migrations/`; read [DATA.md](DATA.md) first. Do not re-import the source data. |
| Monster themes or templates are wrong | The `site_content` rows (served by `packages/server/src/routes/siteContent.ts`), read by client/`data/siteContent.ts`; the steps they apply are in client/`data/monsterContentOps.ts` |
| Add or change a condition | shared/`combat/types.ts` (`ConditionKind`) and shared/`combat/conditions.ts`; the table's own lists are client/`data/conditions4e.ts` and client/`data/conditions.ts` |
| A token is drawn in the wrong place | `rebuildTokens` / `updateTokenDisplay` in client/`engine/MapEditorEngine.ts`; positions come from client/`composables/useTokenSync.ts` |
| Fog or line of sight is wrong | client/`engine/fog/`, client/`composables/useFogSync.ts`, client/`utils/seatVisibility.ts` |
| Walls or movement on the table | client/`engine/measurePath.ts`, client/`engine/dragReach.ts`, shared/`combat/geometry.ts` |
| A delve layout is broken | shared/`proving/dungeonGen.ts`, client/`engine/dungeonComposer.ts` |
| A server endpoint | `packages/server/src/routes/`, then `packages/server/src/services/` |
| Who may read or write a Firestore document | `firestore.rules` |
| Add a rules test | `packages/shared/tests/combat/` using `harness.ts`; builder logic in `tests/unit/` or `tests/store/` |
| Homebrew packs | shared/`homebrewValidation.ts`, client/`utils/homebrewResolve.ts`, client/`pages/HomebrewEditorPage.vue` |

## Rough edges

- **Very large files.** In the client: `pages/VttPage.vue` (over 24,000 lines), `stores/builder-v3.ts` (about
  6,400), `proving/heroSetup.ts` (about 3,900), `engine/MapEditorEngine.ts` (about 3,700). In shared:
  `combat/effectText.ts` (about 12,000), `combat/engine/effects.ts` (about 7,800), `combat/types.ts` (about 6,100),
  `combat/compilePcPower.ts` (about 5,500), `combat/engine/attack.ts` (about 5,000). In the server:
  `services/builder.ts` (about 3,300). Search inside them rather than reading top to bottom.
- **Names that record when, not what.** Many files carry a date suffix (`zoneKinds1206.ts`,
  `readers/moveHeads-1106.ts`, `proving/brainFlightC1106.ts`) or a letter (`oGrammarA.ts` to `oGrammarE.ts`). The
  header comment of each says what it does. [GLOSSARY.md](GLOSSARY.md) explains the labels.
- **Comments that point elsewhere.** Many comments cite release numbers, ticket ids and section numbers from planning
  notes that are not part of this repository. Treat the code and tests as the reference.
- **Old and new side by side.** The builder uses the interpreter, but some progression tables are still constants in
  `packages/shared/src/rules/constants.ts`, and the server still has a text-parsing service
  (`packages/server/src/services/build-info.ts`) behind `/api/builder/class-info` and `/api/builder/race-info`; the
  store still calls the race one. Conditions are listed in three places (the engine's `conditions.ts` and two client
  data files). The campaign table has older hand-run combat helpers (`composables/useCombatAutomation.ts`, the
  `utils/table*.ts` files) next to engine-run fights. Old builder routes (`/builder-v2`, `/builder-legacy`) only
  redirect.
- **Tests not wired everywhere.** The tests in `packages/shared/src/__tests__/` are not run by any npm script. Parity
  reads the site named in the site settings by default (else the local API). See [TESTING.md](TESTING.md).
- **Other files in `docs/`.** Some describe earlier stages of the project. The documents linked from this page are
  the ones checked against the code.
