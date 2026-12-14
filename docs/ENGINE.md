# The rules engine

This page explains how a power's printed text becomes something the table can run: where the text is read, what it
turns into, what runs it, how a fight is replayed, how coverage is measured, and how to make one more power work on
its own. [ARCHITECTURE.md](ARCHITECTURE.md) has the map of the whole repository; [TESTING.md](TESTING.md) has every
test command. Words you will meet in comments are explained in [GLOSSARY.md](GLOSSARY.md).

## Three layers

| Layer | What it does | Where |
|---|---|---|
| Rules interpreter | Builds a character from the compendium's rule nodes: stats, defenses, granted features, choices. It knows nothing about fights. | `packages/shared/src/interpreter/` |
| Compilers | Read the printed combat text of a power, feature, item or monster and turn it into engine data (`PowerDef`, `TriggerDef`, `Modifier`). | `packages/shared/src/combat/compile*.ts`, `packages/shared/src/combat/effectText.ts`, `packages/shared/src/combat/triggerText.ts` |
| Combat engine | Runs a fight: takes commands, checks them, rolls dice, applies effects, opens windows for interrupts and reactions, and emits events. | `packages/shared/src/combat/engine.ts`, `packages/shared/src/combat/engine/` |

All three are pure TypeScript in `packages/shared`, with no browser or Firebase code, so the same code runs in the
browser, in tests, in the simulation scripts and on the server.

## The rules interpreter

Every compendium element carries a list of rule nodes (`RuleNode` in `packages/shared/src/types.ts`). The builder
store replays every chosen element through `evaluateEntry` (`packages/shared/src/interpreter/evaluator.ts`), which
sends each node to the handler for its tag in `packages/shared/src/interpreter/handlers/`. The result is a
`CharacterEvalContext` (`packages/shared/src/interpreter/context.ts`): stat totals with their sources, granted
elements, open choices. [INTERPRETER-ARCHITECTURE.md](INTERPRETER-ARCHITECTURE.md) explains it in depth.

The interpreter matters to fights in one way: it produces the numbers the sheet shows. The power card's attack bonus
and damage expression are worked out by the sheet (`packages/client/src/composables/usePowerUsage.ts` with
`packages/shared/src/powerMath.ts`) from those numbers, and the compilers take them as given.

## From printed text to engine data

### The input

A power reaches the compiler as a `PcPowerInput` (`packages/shared/src/combat/compilePcPower.ts`): the card's printed
lines (action type, range, target, attack, hit, miss, effect, trigger, special, and the secondary and tertiary lines)
plus the sheet's own `computedAttackBonus` and `computedDamageExpression`. The caller for a hero is
`packages/client/src/proving/heroSetup.ts`: `loadHeroSetup` loads the character and its compendium entries,
`buildHeroSetup` builds each card with `usePowerUsage` and compiles it. The same function seats a hero in a delve and
at a campaign table run with the engine.

### `compilePcPower`

`compilePcPower(input, ctx)` returns `{ def, notAutomated }`. `def` is a `PowerDef` (`packages/shared/src/combat/types.ts`):
its action, usage, keywords, `area` and `targets`, the `attack`, the `hit`, `miss` and `effect` lists of `Effect`, an
optional `trigger`, secondary powers, and more. Roughly in order, the compiler:

1. reads the range and target lines (`packages/shared/src/rules/rangeLine.ts`, `packages/shared/src/rules/targetLine.ts`,
   `packages/shared/src/combat/targetText.ts`);
2. reads the attack and damage lines (`parseAttackLine`, `parseDamageLine` in `packages/shared/src/powerMath.ts`),
   preferring the sheet's computed numbers when it has them;
3. reads the Hit, Miss and Effect lines with `parseEffectText` and zones with `parseZoneText`
   (`packages/shared/src/combat/effectText.ts`);
4. reads a Trigger line with `parseTriggerText` (`packages/shared/src/combat/triggerText.ts`);
5. runs later refinement passes over the result: the files in `packages/shared/src/combat/readers/`, the
   `oGrammar*.ts` files and the other small modules it imports. Each pass handles one family of sentences the main
   reading left over or read too simply, and its header comment says which.

### The grammar: `effectText.ts`

`parseEffectText(text, ctx)` is the single place that turns combat sentences into `Effect`s ("the target is dazed
until the end of your next turn", "push the target 2 squares", "ongoing 5 fire damage (save ends)"). Monster stat
blocks, power cards, features and items all use it. It splits text into clauses, and every clause that produces no
effect comes back word for word in `notAutomated`; a clause that is only partly understood returns the effects it
could express plus the words it could not. The words it shares with the trigger reader (damage types, creature types,
weapon names) are in `packages/shared/src/combat/vocabulary.ts`.

`parseTriggerText` turns a trigger sentence into the head of a `TriggerDef`: when it fires (`TriggerWhen`), whose
action fires it, and filters on the event. The body of the trigger goes back through `parseEffectText`.

### Fail loud

Nothing is dropped silently. A sentence the compilers cannot express stays in `notAutomated` (and on
`PowerDef.notAutomated`). When the power is used, the engine emits a `NotAutomated` event with that sentence, the
table shows it as a line to apply by hand, and `packages/shared/src/combat/noteSuggestions.ts` offers the board changes
the sentence names (a condition, damage, a push) as buttons the player or DM may press. An offer is never applied on
its own.

### Features, items and monsters

| Element | Compiler | Notes |
|---|---|---|
| Class feature, racial trait, theme, paragon path and epic destiny feature, feat, item property | `compileFeature` in `packages/shared/src/combat/compileFeature.ts` | Splits the description into sentences and gives each a verdict (below). Consults the override table first. |
| Magic item | `compileItem` in `packages/shared/src/combat/compileItemPower.ts` | Enhancement goes through the sheet's numbers, the critical line becomes the weapon's crit dice, the property goes through `compileFeature`, an item power goes through `compilePcPower`. |
| Monster | `compileMonster` and `monsterSetupFrom` in `packages/shared/src/combat/compileMonster.ts` | Powers and traits of a stat block, through the same grammar. |

Every line a compiler handles gets one **verdict**:

| Verdict | Meaning |
|---|---|
| `automated` | The engine does it (or the builder's numbers already carry it). |
| `manual` | Compiled to an explicit control the player uses. |
| `noPlayEffect` | The line changes nothing a fight models, under a numbered rule (see "The residual" below). |
| `noted` | The engine cannot do it; the player is told, at the moment it matters. |

Every noted line is also sorted into a **concept family** by the ordered table in
`packages/shared/src/combat/families.ts` (first match wins). Families are how the coverage audit ranks what to work on
next and how the table groups notes.

## One grammar; the registry holds only patches

The rule for this code: combat text is read by one grammar, shared by every compiler, and fixes go into that grammar
as rules for a *family* of sentences, not as special cases for one card. The only place for card-specific handling is
the override table in `packages/shared/src/combat/featureOverrides.ts` (`FEATURE_OVERRIDES`), and it is a list of
patches, not a second rules engine.

In practice:

- **Fix the sentence, not the card.** If a power's hit line is misread, find the sentence shape, check how many other
  cards print it (the coverage audit's families tell you), and teach `parseEffectText`, `parseTriggerText` or a reader
  in `packages/shared/src/combat/readers/` to read that shape. Every card that prints it improves at once.
- **An override is the exception, with a reason.** An entry in `FEATURE_OVERRIDES` is for prose the grammar cannot
  express (a mark's punishment, a shared use pool, a counter). Each entry has a required `reason` field saying why the
  grammar cannot do it; the coverage gate fails an entry without one. The header of `featureOverrides.ts` lists the
  conventions for writing an entry; its first one is "grammar first".
- **Compendium errors are data fixes.** If the card's text in the database is wrong, the fix is a SQL migration (see
  [DATA.md](DATA.md)), not a workaround in the compiler.
- **No silent drops.** Whatever is left over stays in `notAutomated`. A change that makes a line disappear without
  the engine doing it is a regression, and the coverage gate counts it.

## The combat engine

### State, commands, events

| Piece | Where |
|---|---|
| `EncounterSetup` (seed, battlefield, combatants with their `PowerDef`s, objects, options) | `packages/shared/src/combat/types.ts` |
| `createEncounter(setup)`: the first `EncounterState` | `packages/shared/src/combat/setup.ts` |
| `propose(state, command)`: is this command legal, and why not | `packages/shared/src/combat/engine.ts` |
| `execute(state, command, rng)`: the new state and the events | `packages/shared/src/combat/engine.ts` |
| `decisions(state)`: windows waiting for an answer | `packages/shared/src/combat/engine.ts` |
| Command dispatch | `packages/shared/src/combat/engine/commands.ts` |
| Attacks, effects, triggers, movement, turns | `attack.ts`, `effects.ts`, `triggers.ts`, `movement.ts`, `turns.ts` in `packages/shared/src/combat/engine/` |
| Conditions, modifiers, durations, geometry | `conditions.ts`, `modifiers.ts`, `durations.ts`, `geometry.ts` in `packages/shared/src/combat/` |
| What each side sees | `packages/shared/src/combat/view.ts`, `packages/shared/src/combat/redact.ts` |
| Events as log lines | `packages/shared/src/combat/describe.ts`, `packages/shared/src/combat/logEntries.ts` |

`execute` never changes its input. It clones the state, runs the command through a `Ctx`
(`packages/shared/src/combat/engine/ctx.ts`) and returns the new state with the events the command produced. An
illegal command returns the state unchanged with a `CommandRejected` event.

A `Command` is everything a creature or the host can do: `Move`, `Attack`, `EndTurn`, answers to windows (`Interrupt`,
`React`, `TakeOA`, `ChooseEffect`, …) and host commands (`SetHp`, `ApplyEffect`, `Place`, …). The full union is
`Command` in `packages/shared/src/combat/types.ts`.

**Windows.** When something can be answered (an opportunity attack, an interrupt, a reaction, a choice of square or
effect), the engine opens a `Decision` for the seat that may answer. While a decision holds the fight suspended
(`state.suspended`), `propose` refuses every command that is not an answer. A reaction-style window that does not
suspend the fight is closed with its default (decline, keep the roll) as soon as any other command runs. Host
commands (`StartEncounter`, `SetHp`, `AddCombatant`, …) are refused from anyone but the host; the list is `HOST_ONLY`
in `packages/shared/src/combat/engine.ts`.

**Dice.** The engine draws every number through `rng.die(sides)` and appends it to `state.rngLog`.
`packages/shared/src/combat/rng.ts` provides `seededRng` (real play), `playbackRng` (replay) and `scriptedRng` (tests
queue the rolls they want).

### Who runs it

| Where | What runs the engine |
|---|---|
| A delve, or a campaign table run with the engine | One browser tab is the host: `packages/client/src/composables/useEncounterHost.ts`. Other tabs send commands as intents and render the published view (`packages/client/src/composables/useEncounterClient.ts`). |
| Monsters and allies the engine plays | `packages/shared/src/proving/brain.ts`, which only issues commands `propose` accepts. |
| Simulations (whole fights and delves without a browser) | `packages/shared/src/proving/sim.ts` and `packages/shared/src/proving/hostLoop.ts`; run by `scripts/net-proving-sim.mjs`. |
| The server, for Gauntlet results | `replay` in `packages/server/src/routes/proving.ts` |
| Tests | `packages/shared/tests/combat/harness.ts` |

## Replay and `ENGINE_SCHEMA`

A fight is fully determined by its setup, its command list and its dice log. `replay(setup, commands, rngLog)` in
`packages/shared/src/combat/replay.ts` rebuilds the state from those three: it creates the encounter, feeds the
recorded dice to `playbackRng`, executes every command (rejected ones too, since the live host applied their
rejection), and reports any command the replay rejected and how many dice it used. The server replays every Gauntlet
run before it accepts the score, and tests compare a replay with the live state.

**`ENGINE_SCHEMA`** (in `packages/shared/src/combat/setup.ts`) is the engine's version number. It is written into
every recorded state and setup. A recorded run is only replayed or resumed by the same version: the server answers
"incompatible" for a Gauntlet run made by another version (`packages/server/src/routes/proving.ts`), and a saved
delve made by another version will not resume (`useEncounterHost.ts`). This keeps an old record from being played
under new rules and giving a different result.

**When to raise it.** Raise `ENGINE_SCHEMA` by one whenever a change could make a recorded setup play differently:
anything in the engine proper (what a command does, how an effect resolves, what a trigger answers, how dice are
drawn). The comment on the `ENGINE_SCHEMA` line in `setup.ts` starts with a short note for each bump; add yours at the
front. A change to a compiler alone does not need a bump: a recorded run carries its setup already compiled, so the
new compiler never sees it.

**The gate.** `scripts/engine-schema-check.mjs` hashes the text of the files that decide a replay (everything in
`packages/shared/src/combat/engine/`, plus `engine.ts`, `setup.ts`, `replay.ts`, `rng.ts`, `geometry.ts`,
`conditions.ts`, `modifiers.ts`, `companions.ts`, `durations.ts` and `keywordRules.ts` in
`packages/shared/src/combat/`) and compares the hash with the pin in
`packages/shared/src/combat/engine-fingerprint.json`.

| Situation | What the gate does | What you do |
|---|---|---|
| Those files are unchanged | passes | nothing |
| They changed and `ENGINE_SCHEMA` was raised | re-pins itself and passes | commit the updated `engine-fingerprint.json` |
| They changed and `ENGINE_SCHEMA` was not raised | fails | raise it, or, only if the change cannot affect a replay (a comment, a log line, a refusal message), run `node scripts/engine-schema-check.mjs --pin` and say why in the commit |

Because it hashes the text, **even a comment change in one of those files fails the gate** until you do one of the
two. Line endings are ignored. `node scripts/engine-schema-check.mjs --selftest` shows the gate fires on a one-line
change. CI runs the gate on every push to `main` and on every pull request.

## The coverage audit

`scripts/audit-coverage.mjs` answers "of every rule a character sheet can carry, how much does the engine do?" It
compiles every power, feature, item and feat in the compendium the same way a fight compiles them (`compilePcPower`,
`compileFeature`, `compileItem`, the override table first) and counts the verdicts:

- **automated**, **manual**, **noPlayEffect** and **noted**, as above;
- **silent**: an element that never reaches a compiler at all.

"Accounted for" means automated, manual or no play effect. The audit prints the totals per corpus (powers, features,
items, feats) and the noted lines grouped by family, most frequent first, so the next grammar rule is the one that
helps the most cards.

**The gate.** `node scripts/audit-coverage.mjs --gate --no-homebrew` fails when any element is silent, when the
accounted or automated share falls more than half a point below the numbers pinned in `rules-coverage/gate.json`
(overall or for any corpus), when an override has no reason, or when a no-play-effect line carries no rule.
`rules-coverage/README.md` explains the pinned numbers and how they are re-pinned.

**The residual.** Some lines are meant to do nothing in a fight. A line counts as no play effect only under one of
three numbered rules (out of play, resolved by the builder, or a rule the engine already enforces); the families with
`effect: 'none'` in `families.ts` name their rule. A full run writes the residual list, and
`scripts/publish-residual.mjs` copies it into the site's public data for the coverage page at
`/proving-grounds/coverage`.

**What it needs.** A compendium database: by default the local one on port 5433 (`--db` or `DATABASE_URL` to change
it; [DATA.md](DATA.md) says how to load one). Without a database the gate skips with a message and exits 0. Useful
flags: `--only powers,features,items,feats`, `--classes fighter,wizard`, `--level-min`, `--level-max`, and
`--no-homebrew` (without it the audit also fetches published homebrew from the API of the site in the site settings,
else the local API). Run records go to `.local/coverage/` (ignored by git) unless `HEROIC4E_COVERAGE_RUNS_DIR` says
otherwise; see `scripts/lib/coverage-paths.mjs`.

Monsters have their own audit, `scripts/audit-kit-coverage.mjs`, which reads monsters from a compendium API (`--base`)
and reports how much of each stat block `compileMonster` automates.

## Worked path: make a power do its thing automatically

Say a power's hit line ends with a sentence the table shows as "apply by hand", and you want the engine to do it.

**1. Read what the compiler does today.** Get the card's printed fields (`GET /api/entries/:id` on any API with the
compendium returns them; the power's internal id looks like `ID_FMP_POWER_1234`). Call `compilePcPower` with those
lines and look at `notAutomated` and `def.hit`. The quickest way is a test file (step 4) with the first assertion
being `assert.deepEqual(notAutomated, [])`: it fails and prints exactly the words left over.

**2. Find the family.** Search the grammar for the shape of the leftover sentence: `effectText.ts` for effects,
`triggerText.ts` for trigger heads, `compilePcPower.ts` for card-level structure (secondary attacks, sustain, augments),
`packages/shared/src/combat/readers/` for the refinement passes. If you have a compendium database, run the audit for
the power's class (`node scripts/audit-coverage.mjs --only powers --classes <class> --no-homebrew`) and look for the
sentence's family to see how many other cards share it.

**3. Teach the grammar the family.**

- If the engine already has an `Effect` kind that does what the sentence says, the change is only in the reader: make
  `parseEffectText` (or the trigger reader, or a pass in `readers/`) produce it for that sentence shape. No
  `ENGINE_SCHEMA` change is needed.
- If the engine has no way to do it yet, add the shape to `Effect` (or `TriggerDef`, `Modifier`) in
  `packages/shared/src/combat/types.ts`, implement it in the engine (usually `packages/shared/src/combat/engine/effects.ts`,
  `attack.ts` or `triggers.ts`), and raise `ENGINE_SCHEMA` with a note.
- Keep what you cannot read in `notAutomated`. A partly read sentence returns its effects plus its leftover words.

**4. Test it.** Add a file to `packages/shared/tests/combat/`. Use a card you write yourself in the shape of the real
one, or quote only the line under test (see the test data rule in [TESTING.md](TESTING.md)). A compile assertion and
a play assertion together:

```ts
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { encounter, has, longsword, monster, pc, runner } from './harness.js';

// A made-up card, written for this test.
function sampleStrike() {
  return compilePcPower({
    id: 'test-sample-strike', name: 'Sample Strike', usage: 'At-Will', actionType: 'Standard Action',
    attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Fighter', level: 1,
    target: 'One creature', attackLine: 'Strength vs. AC',
    hitLine: '1[W] + Strength modifier damage, and the target is dazed until the end of your next turn.',
    missLine: null, effectLine: null,
    computedAttackBonus: 6, computedDamageExpression: '1d8+4', targetDefense: 'AC',
  } as any, { level: 1, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 10, cha: 10 }, weaponDieExpr: '1d8' } as any);
}

describe('Sample Strike', () => {
  it('compiles the hit to damage and a daze, with nothing left over', () => {
    const { def, notAutomated } = sampleStrike();
    assert.deepEqual(notAutomated, []);
    assert.ok(def.hit.some(e => e.kind === 'damage'));
    assert.ok(def.hit.some(e => e.kind === 'condition' && e.condition === 'dazed'));
  });

  it('dazes the target at the table', () => {
    const { def } = sampleStrike();
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: longsword, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
    ] }));
    r.start();
    r.d20(18); // the next d20 rolls an 18
    r.do({ type: 'Attack', actorId: 'hero', powerId: def.id, targetIds: ['orc'] });
    assert.ok(has(r.at('orc'), 'dazed'));
  });
});
```

`harness.ts` gives you the pieces: `pc`, `monster` and `minion` build combatants, `encounter` builds the state,
`runner` wraps `execute` with `scriptedRng` (`d20(...)` and `die(sides, ...)` queue rolls, `do` throws on a rejected
command, `tryDo` does not), and `evs`, `ev` and `noEv` pick events out of a result.

**5. Run the checks.**

```sh
node --import tsx --test packages/shared/tests/combat/<your-file>.test.ts
npm run test:combat
node scripts/engine-schema-check.mjs
node scripts/audit-coverage.mjs --gate --no-homebrew
```

The last one needs a compendium database; if your change reads a family more cards print, the automated share goes
up, and a drop fails the gate. If your change moved a feature from noted to automated, the override table needs no
entry. If it truly cannot be a grammar rule, add an override with its reason, and a test for it in
`packages/shared/tests/combat/`.
