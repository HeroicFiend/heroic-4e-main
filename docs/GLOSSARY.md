# Glossary of labels and terms

Comments, test names and file names in this repository carry many short labels such as `0.8.351 (B-HBW2)`, `T-CORE`,
`S13a`, `pass58`, `lane A` or `-1106`. They are bookkeeping tags. You never need them to understand the code beside
them: the text of the comment is meant to stand on its own. This page says what each kind of label is, so you can
skip it, and then explains the game and code terms the comments use.

## Kinds of label

| Label | Looks like | What it is |
|---|---|---|
| Release number | `0.8.351 (O-SIGHT-OA): ...` | The app version in which the change landed. |
| Ticket id | `wUohtD6UvuwZeHzU1jrQ`, `cPqkTY5A` | A report in the site's bug tracker. |
| Work tag | `T-CORE`, `B-HBW2`, `V-PERM-B` | A theme the changes of one release were grouped under. |
| Plan step | `S13a`, `SB2`, `SC1`, `Update 2 (W1-ADD)`, `Track G` | A step of an earlier development plan. |
| Pass label | `pass58`, `pass69` | A numbered round of rules work. |
| Gap label | `GAP-7` | A numbered gap in rules coverage, since closed. |
| Lane | `0.8.366 (lane A)`, `lane T1` | A letter or number for one group of changes inside a release. |
| Date suffix | `t-fog2-1106.test.ts`, `zoneKinds1206.ts` | The day a file was written. |
| Test prefix | `fix-0.8.296-...`, `e-1205-...` | Where a test came from. |

### Release numbers

`0.8.NNN` is the app version, raised on every release; the notes for each are in
`packages/client/src/data/changelog.ts`. A comment that begins with a version, such as `0.8.351 (T-CORE): the Sources
filter reaches a feature choice's options`, means "added or changed in that release". The text after the colon is the
useful part.

### Ticket ids

A ticket id names a report in the site's bug tracker. It is 20 letters and digits (`wUohtD6UvuwZeHzU1jrQ`) or the
first 8 of them (`cPqkTY5A`). In the app a ticket opens at the route `/bugs/:id` (see
`packages/client/src/router/index.ts`). A comment cites a ticket to say "a user reported this"; it does not name the
reporter.

### Work tags: `X-NAME`

A letter, a dash and a name. The letter says which part of the app the change touched:

| Letter | Part | Examples |
|---|---|---|
| `T-` | Work that started from tracker reports | `T-CORE`, `T-WARLORD-A`, `T-WALLS2`, `T-LOE2` |
| `O-` | Items an earlier release left unfinished, mostly in the combat engine | `O-GRAMMAR-A`, `O-CONJ-B`, `O-REROLL-C`, `O-FLIGHT`, `O-SIGHT-OA` |
| `V-` | The virtual tabletop and campaign tables | `V-PERM`, `V-TABLE-A`, `V-SIGHT-SEAT`, `V-CTABLE` |
| `D-` | Delves and the rules engine behind them | `D-SIGHT`, `D-WEAPONS`, `D-RUNS`, `D-LEADERS` |
| `B-` | The character builder | `B-RULES2`, `B-HYB3`, `B-HBW2` |
| `F-` | New features | `F-CONJ` (conjurations), `F-ALT` (altitude and flight), `F-MISC`, `F-SCHED` |
| `E-` | Export | `E-EXPORT2`, `E-EXPORT3` |
| `H-`, `P-`, `G-`, `C-`, `U-` | Homebrew; print and the sheet; dungeon generation; campaigns; checks over a flow of screens | `H-GIFT`, `P-PRINT2`, `G-GEN`, `C-PERM`, `U-FLOW`, `U-VERIFY-VTT` |

A trailing digit marks a later round of the same work (`T-WALLS2`, `B-HYB3`), and a trailing letter one part of it
(`O-GRAMMAR-C`, `V-TABLE-B`). `O-OPS` is the exception: it was site operations. A tag is not a specification; do not
look for a definition of `O-GRAMMAR`, read the comment.

### Plan steps

`S0` to `S13b`, `SB1`, `SB2`, `SC1` and `SC2` are steps of an early plan, called Update 1 in comments. `Update 2 (W1-ADD)`
and `Update 2 (W1-PHONE)` are steps of the next one: `W1` is its first part and the suffix names the item. `Track G`
is the part of Update 2 that worked through trigger sentences the engine was not reading. Comments also cite section
numbers such as `§3.16` from the same plans. None of these plans is in the repository.

### Pass, gap and lane labels

`passNN` (`pass49`, `pass58`, `pass69`) are numbered rounds of rules work, and test files named `passNN-...` came from
them. `GAP-7` and similar mark a gap in rules coverage that was found and closed; `GAP-7`, for instance, is the
either-or button whose label is the card's own printed sentence (`packages/client/src/components/proving/engineUi.ts`).
The matching tests are named `gap-<topic>-N.test.ts`. A lane label (`lane A`, `lane T1`) is only meaningful within its
release: `lane A` in 0.8.366 and `lane A` in 0.8.315 are unrelated.

### Date suffixes

File names such as `allyShift1106.ts`, `byHandMoves1110.ts` and `t-fog2-1106.test.ts` end in a month and day,
`MMDD`: 1106 is 6 November, 1205 is 5 December, all in 2026. Some older files use a full date, `YYYYMMDD`. The date
says when the file was written, nothing more; the header comment says what it does.

### Test file prefixes

- `fix-0.8.NNN-<topic>.test.ts`: a regression test added with release NNN.
- `probe-0.8.NNN-...`: a test that reproduces a reported problem from that release.
- `rNNN-...` (for example `r354-...`): a test added with release 0.8.NNN.
- `d-`, `o-`, `t-`, `b-`, `f-`, `v-`, `e-` followed by a date (`d-runs-1103-cards`, `e-1205-revenant`): a test for
  the work tag of that letter, written on that date.
- `grind-wN`, `o-grammar-...`, `gap-...`, `passNN-...`: tests from rounds of rules-coverage work.

## Pointers to files that are not here

Some comments name a notes file, a plan, a brief or a scratch folder. Those are the maintainers' working notes and are
not published, so the paths will not exist in your checkout. The comment beside the pointer is meant to stand on its
own. If one does not, open an issue and quote the comment.

## Game terms

| Term | Meaning |
|---|---|
| RC | Rules Compendium (`RC p.230` is a page reference). |
| PHB, PHB2, PHB3 | Player's Handbook 1, 2 and 3. |
| MM, MM2, MM3 | Monster Manual 1, 2 and 3. MM3 also names the newer monster stat block layout the Monster Builder follows. |
| DMG, DMG2 | Dungeon Master's Guide 1 and 2. |
| MP, MP2 | Martial Power and Martial Power 2. |
| AV | Adventurer's Vault. |
| CB, CBLoader | The original D&D Insider Character Builder, and the community tool that loaded extra content into it. |
| `.dnd4e` | The Character Builder's saved-character file, which this app can import and export. |
| `.part` | A CBLoader content file. The homebrew pages can import and export it. |
| IWS | A long-standing community reference site for the same game. Links in its address style are forwarded to the matching entry here (`packages/client/src/pages/IwsRedirectPage.vue`). |
| OA, CA | Opportunity attack and combat advantage. |
| RBA, MBA | Ranged basic attack and melee basic attack. |
| NADs | The three non-AC defenses: Fortitude, Reflex and Will. |
| LOE | Line of effect. |
| Weapliment | A weapon that can also be used as an implement. |

## Code terms

| Term | Meaning |
|---|---|
| Rule node | One instruction in a compendium element's rules (`statadd`, `grant`, `select`, …), run by the interpreter. See [INTERPRETER-ARCHITECTURE.md](INTERPRETER-ARCHITECTURE.md). |
| Scaffolding | The level and internal entries the builder loads once at start. |
| Entry bundle | A compendium element together with everything it grants, as the API serves it. |
| Name map | The map from compendium ids to names, loaded at start. |
| Stamp | The builder's computed numbers saved on a character (`cachedStats`); the table and the engine read them instead of computing again. |
| Engine | The combat engine in `packages/shared/src/combat/`. See [ENGINE.md](ENGINE.md). |
| Compiler | Code that turns printed combat text into engine data: `compilePcPower`, `compileFeature`, `compileItem`, `compileMonster`. |
| Grammar | The shared sentence readers in `packages/shared/src/combat/effectText.ts` and `packages/shared/src/combat/triggerText.ts`. |
| Reader | A small module that reads one family of sentences, often a refinement pass after the main grammar (`packages/shared/src/combat/readers/`). |
| Override, registry | An entry in `packages/shared/src/combat/featureOverrides.ts`: card-specific handling for prose the grammar cannot express, each with a stated reason. |
| Noted, not automated | A line of combat text the engine cannot do; the player is told and applies it by hand. |
| Verdict | What happened to one line of combat text: automated, manual, no play effect, or noted. |
| Family | The concept a noted line belongs to (`packages/shared/src/combat/families.ts`), used to rank what to automate next. |
| Residual | Lines that are meant to have no effect in a fight, each under a numbered rule. See `rules-coverage/README.md`. |
| Seat | One participant's place at a table: a player and the creatures they run, or the DM. The engine asks a seat to answer a window. |
| Host | The one browser tab that runs the engine for a fight and publishes its state. |
| Intent | A command another tab sends to the host through Firestore. |
| Window, decision | A moment the engine stops for an answer: an interrupt, a reaction, an opportunity attack, a choice. |
| Delve | A generated dungeon run played on a map, with no DM needed. |
| Proving Grounds | The part of the site where delves are played. In code, `proving/` folders hold the delve generator, the monster brain and the glue between a character sheet and the combat engine. |
| Brain | The code that plays monsters (`packages/shared/src/proving/brain.ts`). |
| Gauntlet | The weekly delve, the same for everyone, with a scoreboard. The server replays each finished run before it accepts the score. |
| Probe | A small scripted check, often in a headless browser, written to reproduce a reported problem. |
| Battery | The full set of automated checks run before a release (`scripts/verify-all.mjs`). The "rules battery" is the combat engine's tests. |
| Coverage gate | The check that compiles every power, feature, item and feat the way a fight does and fails on a silent element or a drop below the pinned numbers. |
| Engine schema | `ENGINE_SCHEMA`, the combat engine's version number. See [ENGINE.md](ENGINE.md). |
| Replay parity | A check that replays recorded attack rolls through the engine and compares the result. |
| Golden characters | Fixed sample characters built by the interpreter and compared with stored snapshots (`tests/run-golden.mjs`). |
| Mirror | Code that copies the engine's state into the records the table already draws from (`packages/client/src/composables/useEngineMirrors.ts`). |

## If a label is not here

Open an issue with the file, the line and the label. Most are answered in a sentence, and the answer is added to this
page.
