# Replay-parity harness (recorded combat logs → 4e Encounter Engine)

`plans/proving-grounds/ENCOUNTER-ENGINE-PLAN.md` §3.19. Sibling of the
`.dnd4e` parity harness one directory up: that one proves our *character*
math against WotC's own engine, this one proves our *combat* math against
what the live VTT actually did at a real table.

```
npm run test:replay-parity                                   # committed fixtures
node scripts/replay-parity.mjs --verbose                     # every comparison
node scripts/replay-parity.mjs --file tests/parity/combat-log/recorded.json
node scripts/export-combat-log.mjs --days 30 --sample tests/parity/combat-log/sample.json
```

## What it proves

Every recorded attack roll is replayed as the smallest encounter that can
reproduce it: one attacker whose single power carries the **recorded attack
bonus**, one adjacent target whose **recorded defense value** is the only
thing in the way (all other defenses 10, no conditions, no cover, take-10
initiative so the attacker acts first). The recorded d20 is forced through
`scriptedRng`, the `Attack` command executes, and the engine's
`AttackResolved` must agree with the table:

| recorded `outcome` | engine `outcome` |
| --- | --- |
| `hit` | `hit` |
| `crit` | `crit` |
| `miss` | `miss` or `autoMiss` |
| `effect` | skipped and counted (no attack roll — ongoing/zone/heal rows) |

The engine's `total` must also equal the recorded `total`, which catches a
faithless replay (a bonus the setup dropped) instead of letting it pass.

Where the record also carries the **damage-intake chain**, the chain is
re-derived rather than trusted: step 1's `after − delta` is the amount that
entered the pipeline, and the steps say which modifiers were in play. A
`resist −5` step becomes `resist 5` on the target, a `vuln +5` step becomes
`vulnerable 5`, a `half` step becomes the `insubstantial` trait, and a
`Temporary HP (6)` step becomes `tempHp: 6`. The engine then re-does the
arithmetic, and its `DamageApplied.intake` aggregate (`initial`, `resisted`,
`vulnerable`, `halved`, `tempAbsorbed`), its final `amount` **and** the
target's actual hit-point loss must all match the recorded chain.

Ambiguity is reported, never skipped silently. A row is `unverifiable` when

* `defenseValue` is 0 — the VTT could not resolve the target's defense and
  compared against its placeholder 15, so there is no threshold to replay
  (3 of 428 prod rows, all against an fx token), or
* the recorded `vsDefense` string maps to no engine defense key, or
* the logged `damage.total` disagrees with the chain's own starting amount
  (two different applications got stitched into one row), or
* it records more than one halving (the engine models a single halving —
  `isInsubstantial`), or more than one temp-HP step.

Recorded step order that is not book order (vuln → resist → half → tempHp)
prints as a note without failing.

## What the recorded fields mean

From the single writer, `packages/client/src/pages/VttPage.vue`
`onApplyAttackDamage()` (the only `combatLog.record({ kind: 'power' })` call
site) and `useCombatAutomation.resolveMultiTargetAttack()`:

* **`targets[].damage.total`** — the amount handed *into* the intake
  pipeline, i.e. **before** resist/vuln/halving/temp HP. It is
  `applyDamage`: maximized dice on a crit, the shared roll on a hit, half of
  it on a miss when the power says "Miss: half damage", then halved again by
  a weakened attacker and again by an insubstantial target. So
  `damage.total === intake[0].after − intake[0].delta`, and the damage that
  reached hit points is the **last** step's `after`.
* **`targets[].outcome`** — `crit` when the natural d20 was 20 and the
  attack hit, `hit` when it hit, `miss` otherwise. Nat 20 always hits and is
  always a crit (matching the engine); nat 1 always misses (the engine calls
  that `autoMiss`). `effect` is used by the ongoing-damage, zone-damage and
  healing rows, which carry no attack roll at all.
* **`targets[].intake`** — party-public intake for **PC** targets; monster
  intake is DM math and lives in the private subdoc instead. Both use
  `shared/rules/damageIntake.ts` `resolveDamageIntake`, which is the same
  function the engine calls, so the deltas are directly comparable.
* **private `attackRoll`** — `d20` is the natural die, `bonus` is the
  power's parsed attack bonus, and `total = d20 + bonus` (verified: it holds
  in 428/428 prod records). `vsDefense` is the display string (`"AC"`,
  `"Reflex"`, `"Fortitude"`, `"Will"`) — the replayer owns the mapping to
  `ac | fort | ref | will`, so fixtures stay verbatim. `defenseValue` is the
  target's resolved defense, or `0` when the VTT could not resolve one.
* **NOT recorded: the situational term.** The VTT decides a hit with
  `attackRoll.total + situational`, where `situational` is combat advantage
  and flanking (**+2**), cover (−2/−5), concealment (−2/−5), the attacker's
  own conditions and the marked penalty (−2). None of it reaches the
  private subdoc, so a roll resolved with CA is not replayable from the
  record alone — see `known-deltas.json`.

## Refreshing the sample from prod

`scripts/export-combat-log.mjs` reads with the admin SDK under ADC (the project
in `FIREBASE_PROJECT_ID`, from the environment or `scripts/lib/site-settings.mjs`,
like every other admin script).

```
node scripts/export-combat-log.mjs --days 30 --limit 2000 \
     --out tests/parity/combat-log/recorded.json \
     --sample tests/parity/combat-log/sample.json --sample-size 40
node scripts/replay-parity.mjs --file tests/parity/combat-log/recorded.json
npm run test:replay-parity
```

* `recorded.json` is the **full** export and is **gitignored** — table
  records never get committed.
* `sample.json` is the committed fixture: the numbers of real rolls, picked
  for spread (all four defenses, hit/miss/crit, every entry that carries an
  intake chain, and every row whose outcome disagrees with the naive
  threshold), capped at 40 entries and 4 per campaign. Nothing in it says
  whose rolls they were: the export replaces entry ids, campaign ids and
  times, and every name a table typed (characters, monsters, powers) with
  made-up ones (`sample-07`, `table-03`, `Hero A`, `Monster B`, `Power 12`).
  After a refresh, re-key `known-deltas.json` to the new `sample-NN` ids.
* `synthetic-intake.json` is **hand-written, not recorded** — prod has only
  two intake chains, both temp-HP only, so this fixture exercises the rest
  of the pipeline (typed resist, capped resist, vulnerability, halving,
  layered resist → half → temp HP, a crit that resists, a nat-1 auto-miss).
  Every entry carries `"synthetic": true`.
* The fast path — `collectionGroup('combatLog')` with `kind == 'power'` and
  `ts >= since` — needs a composite index prod does not have. The script
  prints the console link from the error and falls back to walking
  `campaigns` and querying each `combatLog` subcollection, which needs only
  the automatic single-field indexes. Create the index if the campaign
  count ever makes the fallback slow.
* Pairing gotcha: multi-**attack** powers (Twin Strike) push two public rows
  *and* two private rows for the same token, in the same order. Pair them
  per-token FIFO, never "find by tokenId" — the naive match aliases swing 2
  onto swing 1's roll and invents four mismatches out of thin air.

## Deltas: what "the rules changed" looks like

Three shapes of disagreement, and they are not the same finding:

1. **Engine bug** — the engine reaches a different verdict from the same
   numbers under rules that did not change. Fix the engine. Do **not** add
   it to `known-deltas.json`, and do not edit the fixture.
2. **Rules change** — the engine is deliberately more correct than the build
   that wrote the record (an errata pass, a RAW fix, a house-rule default
   flipped). The old record is now *supposed* to disagree. Record it.
3. **Bad or ambiguous record** — the log lost something (an unrecorded
   situational term, two applications stitched into one row, an intake
   chain written by a build whose labels no longer exist). Record it, and
   fix the *writer* so future records are replayable.

Cases 2 and 3 go in `known-deltas.json` as an array of

```json
{ "id": "<combat-log entry id>", "targetName": "<target row>",
  "kind": "outcome" | "intake", "reason": "<what changed and why it is right>" }
```

`targetName` and `kind` are optional filters (omit to match every row of the
entry). A listed delta reports as `KNOWN` and does not fail the run; any new
or changed one does. A listed delta that no longer reproduces prints as a
`stale known-delta` warning — usually because the fixture was refreshed and
that entry id is gone, so delete the line.

## Where it stands (2026-09-02, first run)

Whole prod corpus — every `kind: 'power'` entry the combat log has ever
written (2026-08-14 → 2026-09-02, 417 entries / 428 attack rolls across 47
campaigns):

```
outcome   424 ok   0 mismatch   1 known   3 unverifiable
intake      2 ok   0 mismatch   0 known   0 unverifiable
```

The committed fixtures (`sample.json` + `synthetic-intake.json`) run
61 + 1 known outcomes and 13 intake chains green.

## Standing findings

* **The situational term is not recorded** (`known-deltas.json`, entry
  `sample-05`). Every roll resolved with combat advantage,
  flanking, cover or concealment is unreplayable from the private math.
  Recording `situational` (or the effective total) in `CombatLogDmPrivate`
  would close it and make the whole corpus replayable.
* **Intake chains are almost never captured.** Only PC targets log intake
  publicly and only monster targets log it privately, and monster tokens
  rarely carry resistances, so 426 of 428 recorded rows have no chain at
  all. The intake half of this harness leans on `synthetic-intake.json`
  until that changes.
