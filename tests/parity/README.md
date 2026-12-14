# .dnd4e Parity Harness

Replays Character Builder save files through our interpreter and diffs our
computed stats against the file's own `<StatBlock>` — WotC's rules engine
output is the ground truth. Run:

```
node tests/parity/run-parity.mjs                      # everything in files/
node tests/parity/run-parity.mjs path/to/char.dnd4e   # one file
API_URL=http://localhost:3000 node tests/parity/run-parity.mjs
PARITY_DEBUG="Fortitude Defense,Initiative" node ...  # dump a stat's bonus pool
```

**Phase 2 (2026-07-21): this is now a hard regression net.** The replay
covers race, class/hybrid, level scaffolding, final ability scores, the
tally's class features / racial traits / theme / background / paragon path /
epic destiny / feats, and equipped items from LootTally (composite
base+enchantment loot merged, run through the same equipment pipeline the
builder uses). Residual deltas live in `known-deltas.json` with root causes
and fail the run if they drift.

**Phase 3 (2026-07-22): the 6 ability scores are graduated to hard-asserted.**
They held exact across the whole corpus (42/42, L1→L30, every class incl.
hybrid + Essentials), so a drift now FAILS the run. **14 stats** are hard now:
AC/Fort/Ref/Will/HP/Surges/Init/Speed + Str/Con/Dex/Int/Wis/Cha.

**Phase 4 (2026-07-23): the 17 skill-misc buckets are graduated to
hard-asserted** — **31 stats** hard total. The five documented divergences
all root-caused to three engine gaps, each fixed:
- `Background Choice` tally elements (the background's picked benefit, e.g.
  "+2 to Intimidate", "Silent Hunter Benefit") weren't replayed → added to
  PRE_LEVEL_TYPES (fixed Frakk Intimidate −2, FA21 Stealth/Perception −1,
  kaeltor Perception −2).
- Equipped-item `statadd` rules were filtered to grant/textstring only, so
  Sylvan Armor's Athletics/Stealth +4 (dynamic property text the parser
  can't read) never applied → `evaluateEquippedItemRules` now passes
  skill-Misc statadds through (fixed FA21 Athletics −4 / Stealth −5).
- Skill Misc read the raw stats sum, which never applies 4e type stacking —
  kaeltor's duplicate Acrobat Boots gave +2 where same-type-takes-highest
  says +1 → skill Misc joined the typed pool + `restackSkillMisc` finalize
  (fixed kaeltor Acrobatics +1).

**Phase 5 (2026-07-23): PERFECT PARITY — every stat the StatBlock carries is
compared and hard-asserted, and `known-deltas.json` is EMPTY.** Wave 2 of the
net added ~48 rows per file (17 skill totals, 17 trained flags, both
passives, 6 ability modifiers, armor check penalty, saving throws,
half-level, armor enhancement, class HP scaffolding), all exact corpus-wide.
Getting there closed five more engine gaps:
- Skill Training tally replay + class auto-training grants (trained flags).
- Armor check penalty from the items occupying the armor/shield slots.
- `Saving Throws` reads the stacked pool so condition-gated bonuses
  ("+5 vs poison") don't count — CB's stat is unconditional-only.
- Skill ability substitution: Strong-Arm Tactics' Ability-typed
  "+Strength modifier" on Intimidate resolves via `<Ability> modifier`
  stats (published by the interpreter) and same-type-takes-highest
  (`getSkillAbilityMod`, also adopted by the sheet/builder).
- The last four defense deltas: the Defensive weapon property (+1 untyped
  AC while dual-wielding — parrying dagger) and masterwork-armor defense
  statadds (Dragonscale Fort +2, Earthhide Fort +1, Feyleather Reflex +1),
  admitted through equipped-item rule evaluation (enhancement-typed and
  AC/Speed rules stay excluded as field-covered).

Not yet replayed: item sets, powers, chosen language / proficiency
selections, tally ability-increase elements (final scores already carry
them). Per-power attack/damage workups have no StatBlock ground truth —
they'd need the file's power-card section if CB exports one.

## Adding files
Drop `.dnd4e` files into `tests/parity/files/`. Only commit files whose
owners have agreed or that are already publicly published. When CB's ids
don't exist in our DB (lineage differences: FMP vs CDJ/DBB community data,
"(Large)" weapon variants), the harness falls back to exact-name resolution
and logs an `[alias]` line.

## Corpus
Six real Character Builder exports (Version 0.07a) from the public
[sfurlani/DnD-4e-Char-Viewer](https://github.com/sfurlani/DnD-4e-Char-Viewer)
repo, plus the synthetic smoke fighter:

| File | Character | Level | Result (14 hard stats) |
|------|-----------|-------|----------------|
| smoke-l1-human-fighter.dnd4e | Human fighter (synthetic) | 1 | 14/14 |
| Dwrf_Axe.dnd4e | Grom Axebeard, dwarf fighter | 10 | 14/14 |
| Hunter_1.dnd4e | Kaeltor, elf hunter | 1 | 14/14 |
| ShadarKai_Wizard6.dnd4e | Jill, shadar-kai wizard | 6 | 14/14 |
| kaeltor12.dnd4e | Kaeltor (CB level-12 projection) | 12 | 13/14 + 1 known |
| Fighter_Assassin_21.dnd4e | Human hybrid Fighter/Executioner | 21 | 12/14 + 2 known |
| Frakk30.dnd4e | Frakk, epic fighter | 30 | 13/14 + 1 known |

## What the corpus caught (phase 2, all fixed in shared/)
1. **Shields never added their bonus to Reflex** — `applyEquipmentBonuses`
   only fed AC. Every live shield user's Reflex ran 1–2 low. (Dwrf_Axe)
2. **Hybrid per-level HP didn't floor at point of use** — Fighter|Executioner
   accumulates 5.5/level and floored once at the end; CB (and PHB3 rounding)
   floors each level. +10 HP drift at L21. Fixed in the value-parser's
   stat_ref resolution. (Fighter_Assassin_21)
3. **Dwarves lost speed to armor** — Encumbered Speed exemption was missing
   from the sheet's armor speed penalty. (Dwrf_Axe)
4. **Heavy Armor Agility didn't negate the armor speed penalty** — CB models
   it as an Armor-typed Speed +0 that supersedes the penalty; now honored
   via `armorSpeedPenaltyWithOverride`. (Frakk30)
5. **The v1 "replay-order divergence" was a fixture bug** — the synthetic
   smoke file carried `ID_FMP_CLASS_4` (Paladin!) instead of `ID_FMP_CLASS_3`
   (Fighter). The harness had faithfully computed a Paladin all along.

## Known data gaps (see known-deltas.json)
Zero-rule ITEM properties: always-on stat bonuses that exist only as text in
the data (Rhythm Blade's shield bonus, Boots of the Fencing Master, Belt of
Mountain Endurance's Fort bonus). Fix path: `rule_node_overrides` curation,
complaint-driven. Plus one unexplained +1 Fort in CB's kaeltor12 level
projection.

## Corpus wishlist (2026-07-23 — files for the maintainer to build in CB)

Current coverage: Fighter (Dwarf L?, Human L1), Hybrid Fighter|Executioner
L21, Slayer L30, Hunter L1, Wizard L6, Ranger L12. Sourcing rule: build these
OURSELVES in a real CB install (no public solicitation — a crafted StatBlock
could make us "fix" correct math). Ten minutes each; priority order:

1. **Druid, any race, L1–3, with beast-form at-wills + Ritual Casting** —
   covers the keyword-filtered power selects (v0.6.066 fix), wild shape,
   and a ritual book. Nothing primal-controller is in the corpus.
2. **Cleric or other PHB1 leader, L5-ish, with a holy symbol implement +
   Ritual Caster** — no leader and no implement-first class in the corpus.
3. **Sentinel L1** — Essentials druid; its at-will select was silently
   dropped pre-v0.6.066 and only golden (self-recorded) coverage locks it.
4. **Warlock or Sorcerer L8-ish with a pact/spell-source choice + curse
   mechanics** — striker-caster bucket is empty.
5. **Anything with a Theme + Background benefit + inherent bonuses off** —
   themes are replayed but barely exercised.
6. **A paragon multiclass character** — the $$MULTICLASS select family has
   zero corpus presence.

Golden fixtures (tests/fixtures/, self-recorded — regression only, NOT CB
ground truth) added 2026-07-23 for #1/#3's slot math: L1_human_druid,
L1_sentinel, plus a `powerSlots` projection across all 18 fixtures.
