# RuleNode interpreter

The character builder does not hard-code race, class or level rules. Every compendium element carries a list of
small rule nodes, written in the rules language of the original Character Builder data, and a data-driven
interpreter in `packages/shared/src/interpreter/` evaluates them. Official content and homebrew go through the same
path.

This document describes how the interpreter works today: where its data comes from, what each rule tag means, how
conditions and value expressions are read, how a character is assembled, and which parts of the code still work
outside it. For the wider system see `docs/ARCHITECTURE.md`; for the test harnesses see `docs/TESTING.md`.

---

## Contents

1. [Where the rules come from](#where-the-rules-come-from)
2. [Rule tags](#rule-tags)
3. [Worked examples](#worked-examples)
4. [Value expressions](#value-expressions)
5. [Conditions on a node](#conditions-on-a-node)
6. [Flag-based suppression](#flag-based-suppression)
7. [Grant-chain resolution](#grant-chain-resolution)
8. [Interpreter modules](#interpreter-modules)
9. [The evaluation context](#the-evaluation-context)
10. [Bonus stacking and defenses](#bonus-stacking-and-defenses)
11. [Level entry reference](#level-entry-reference)
12. [Server endpoints](#server-endpoints)
13. [Client data loading and the builder store](#client-data-loading-and-the-builder-store)
14. [Homebrew](#homebrew)
15. [Code that does not go through the interpreter](#code-that-does-not-go-through-the-interpreter)
16. [Tests](#tests)

---

## Where the rules come from

The importer (`packages/importer/src/parsers/xml-parser.ts`) reads the Character Builder XML. Each element's
`<rules>` children are parsed into rule nodes and stored, as JSONB, in the `rules` column of the `raw_elements` table
(created in `packages/db/migrations/001_core_schema.sql`). The node type is defined in `packages/shared/src/types.ts`:

```typescript
interface RuleNode {
  tag: 'statadd' | 'grant' | 'select' | 'modify' | 'replace' | 'textstring' | 'drop';
  attrs: Record<string, string>;
}
```

Attribute names are kept as the data writes them, including case variants (`Category` and `category`, `Level` and
`level`, `Field` and `field`, `type` and `Type`, `requires` and `Requires`). The handlers accept both spellings where
the data uses both.

Corrections to the imported data are applied as SQL migrations in `packages/db/migrations/` (for example
`013_fighter_skill_training_errata.sql`, which removed a spurious Athletics grant from the Fighter and set its skill
choice count to 3).

The server does not interpret rules. It serves rule nodes to the browser, and the client runs the interpreter.

---

## Rule tags

Each tag has one handler in `packages/shared/src/interpreter/handlers/`. A handler returns an effect, or a `skipped`
effect with a reason when a condition is not met. `evaluator.ts` dispatches nodes and applies the effects to the
context; an unknown tag becomes a `skipped` effect.

| Tag | Handler | Meaning | Example attributes |
|-----|---------|---------|--------------------|
| `statadd` | `handlers/statadd.ts` | Add a typed bonus to a named stat | `name="Speed" value="+6"` |
| `grant` | `handlers/grant.ts` | Give the character another element (trait, feature, power, proficiency, flag) | `name="ID_FMP_RACIAL_TRAIT_646" type="Racial Trait"` |
| `select` | `handlers/select.ts` | Ask the player to choose N items from a category | `type="Skill Training" number="3" Category="ID_FMP_CLASS_3"` |
| `textstring` | `handlers/textstring.ts` | Store a text property | `name="Size" value="Medium"` |
| `modify` | `handlers/modify.ts` | Change a field of an existing element or rule | `name="Diplomacy" Field="UniversalClassSkill" value="true"` |
| `replace` | `handlers/replace.ts` | Offer a power swap or retraining, or swap one granted power for another | `powerswap="$$CLASS,encounter,13"` |
| `drop` | `handlers/drop.ts` | Remove an earlier grant or selection | `name="ID_FMP_CLASS_FEATURE_395"` |

Notes on individual tags:

- **`grant`** accepts `requires` and a `Level` gate. When the grant applies, the target id joins `grantedIds`, and
  the target's name joins `grantedNames` if the resolver passed to `evaluateEntry()` knows it.
- **`select`** accepts `requires`, a `Level` gate (a single level or a range such as `1-21`), `optional`, `default`,
  `grant`, `existing`, `Prepare` and `spellbook`. `number="0"` means the element makes no such pick and is skipped.
  A `Feat` select that has both a restricting category and a default is treated as a feature that fills itself: the
  default joins `grantedNames` and `grantedFeatNames`, and no feat slot is created. Selects on a Level entry record
  the level they came from (`grantedAtLevel`), which the feat picker uses for prerequisite checks.
- **`replace`** with `power-replace="NEW_ID:OLD_ID"` swaps one granted power for another immediately. Every other
  replace (a `powerswap` category, `retrain`, `multiclass`) is recorded as an offer in `replacements` for the power
  picker.
- **`modify`** effects are recorded in `modifications`; later passes read them (for example `resolveWeapliments()`
  in `context.ts` reads `_ImplementEquiv`, `_ImplementAsClass` and related fields to mark weapons that also count as
  implements).
- **`textstring`** keys that contain a colon (bucket-shaped keys such as `arcane,at-will:damage`) keep one line per
  source element, so two elements writing the same bucket both appear. Keys ending in `:key ability` are also
  collected with their source in `keyAbilityChannels` (ability substitution for basic attacks).

---

## Worked examples

The examples below are taken from the recorded bundles in `tests/data/bundles/` and the published scaffolding file
listed in `packages/client/public/data/manifest.json`.

### Human race (`ID_FMP_RACE_7`)

```json
[
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_GRANTS_HUMAN","type":"Grants"}},
  {"tag":"statadd","attrs":{"name":"Speed","value":"+6"}},
  {"tag":"textstring","attrs":{"name":"Average Height","value":"5' 6\"-6'2\""}},
  {"tag":"textstring","attrs":{"name":"Average Weight","value":"135-220 lb."}},
  {"tag":"textstring","attrs":{"name":"Size","value":"Medium"}},
  {"tag":"select","attrs":{"type":"Race Ability Bonus","number":"1"}},
  {"tag":"select","attrs":{"type":"Language","number":"1","Category":"Starting"}}
]
```

`ID_INTERNAL_GRANTS_HUMAN` is a Grants bundle. It grants `ID_INTERNAL_SIZE_MEDIUM`, `ID_INTERNAL_VISION_NORMAL`,
the racial traits `ID_FMP_RACIAL_TRAIT_29`, `_34`, `_646` and `_2966`, and the language `ID_FMP_LANGUAGE_1`.

The trait `ID_FMP_RACIAL_TRAIT_646` (Human Defense Bonuses) shows the variable-reference idiom: one statadd defines
a named stat, and three others add that stat to each defense.

```json
[
  {"tag":"statadd","attrs":{"name":"Human Defense Bonuses","value":"+1"}},
  {"tag":"statadd","attrs":{"name":"Fortitude Defense","type":"Racial","value":"+Human Defense Bonuses"}},
  {"tag":"statadd","attrs":{"name":"Reflex Defense","type":"Racial","value":"+Human Defense Bonuses"}},
  {"tag":"statadd","attrs":{"name":"Will Defense","type":"Racial","value":"+Human Defense Bonuses"}}
]
```

### Fighter class (`ID_FMP_CLASS_3`)

```json
[
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_GRANTS_FIGHTER","type":"Grants"}},
  {"tag":"select","attrs":{"type":"Power","number":"2","Category":"$$CLASS,at-will,1"}},
  {"tag":"textstring","attrs":{"name":"_CLASSNAME","value":"ID_FMP_CLASS_3"}},
  {"tag":"statadd","attrs":{"name":"_LEVEL-ONE-HPS","value":"+15"}},
  {"tag":"statadd","attrs":{"name":"_PER-LEVEL-HPS","value":"+6"}},
  {"tag":"statadd","attrs":{"name":"Healing Surges","value":"+9"}},
  {"tag":"select","attrs":{"type":"Build","number":"1","Category":"$$CLASS","optional":"true"}},
  {"tag":"statadd","attrs":{"name":"Fortitude Defense Class Bonus","value":"+2"}},
  {"tag":"modify","attrs":{"name":"Diplomacy","type":"Skill Training","Field":"UniversalClassSkill","value":"true"}},
  {"tag":"modify","attrs":{"name":"Perception","type":"Skill Training","Field":"UniversalClassSkill","value":"true"}},
  {"tag":"select","attrs":{"type":"Skill Training","number":"3","Category":"ID_FMP_CLASS_3"}}
]
```

The class element carries its hit points (`_LEVEL-ONE-HPS`, `_PER-LEVEL-HPS`, read by the Level entries), its
healing surges, its defense bonus (read by the Level 1 defense formula), its skill choices and its level-1 at-will
picks. `$$CLASS,at-will,1` stands for "a level-1 at-will power of the character's class".

Classes that train a skill automatically do it with a `grant ... type="Skill Training"` node in their Grants bundle
(the Warpriest's bundle grants `ID_INTERNAL_SKILL_TRAINING_RELIGION`). The Fighter has none.

### Fighter Grants bundle (`ID_INTERNAL_GRANTS_FIGHTER`)

The bundle grants the class's role (`ID_FMP_ROLE_4`) and power source (`ID_FMP_POWER_SOURCE_1`), then its
proficiencies, class features and a feature choice:

```json
[
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CLOTH)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(LEATHER)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(HIDE)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CHAINMAIL)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(SCALE)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(HEAVY)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_SIMPLE_MELEE","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_MILITARY_MELEE","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_SIMPLE_RANGED","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_MILITARY_RANGED","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_FMP_CLASS_FEATURE_54","type":"Class Feature"}},
  {"tag":"select","attrs":{"type":"Class Feature","number":"1","Category":"ID_FMP_CLASS_FEATURE_401|ID_FMP_CLASS_FEATURE_2183"}},
  {"tag":"grant","attrs":{"name":"ID_FMP_CLASS_FEATURE_1064","type":"Class Feature"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_GRANTS_FIGHTER_IMPLEMENTS","type":"Grants"}}
]
```

(The two role and power-source grants at the top of the bundle are left out above.)

---

## Value expressions

The `value` attribute of a `statadd` is a small expression. `value-parser.ts` parses it into a `ValueExpression`
(`parseValueExpression()`) and resolves it against the context (`resolveValue()`). A leading `+` is stripped; a
leading `-` on a non-literal negates the result.

| Form | Example | Resolves to |
|------|---------|-------------|
| Integer literal | `+6`, `-2` | The number |
| Stat reference | `+Human Defense Bonuses`, `+_LEVEL-ONE-HPS`, `Initiative Misc` | The stat's accumulated value, rounded down |
| `ABILITYMOD(x)` | `+ABILITYMOD(con)` | The ability modifier, `floor((score - 10) / 2)` |
| Text-form modifier | `+Charisma modifier` | The same ability modifier |
| `HALFMOD(x)` | `+HALFMOD(Charisma)` | Half the ability modifier, rounded down |
| `MINONEMOD(x)` | `+MINONEMOD(Constitution)` | The ability modifier, at least 1 |
| Ability score | `+Constitution` | The raw score |
| `HALF-LEVEL` | `+HALF-LEVEL` | `floor(level / 2)` |
| `LEVEL` | `+LEVEL` | The character level |
| Prefixed literal | `Name:+N` | The number after the colon |

Anything not matched by the other forms is a stat reference. That is how named variables work: one statadd defines
`Human Defense Bonuses`, and others add `+Human Defense Bonuses` to a defense. `HALF-CON` is not a function; the
animal companion data defines it as a stat, so it resolves as a stat reference.

Stat references are read when the node is evaluated. If a later node raises the referenced stat (tier-scaling feats
add their paragon and epic increments after the reference), the early read would be stale, so the effect records the
reference and `resolveDeferredStatRefs()` (in `context.ts`) re-reads it once every element has been evaluated.
Ability-modifier values aimed at conditional buckets and custom feature stats are deferred the same way. Defense,
initiative, healing-surge and skill ability components are instead tagged with their ability and rewritten from the
final scores by `refreshAbilityModBonuses()`.

Hybrid class halves write half points with `half-point="true"` (the value gets an extra 0.5); the fractional part is
dropped when the stat is read.

---

## Conditions on a node

### `requires`

`requires-checker.ts` reads the `requires` attribute as a boolean expression. `checkRequires()` evaluates it against
the context; `checkRequiresWith()` takes a caller-supplied lookup, so code that holds only a list of names and a level
(for example `rules/propertyRequires.ts`) can read the same expressions.

- Operators: `!` (not), `&` (and), `|` (or), with that precedence, and parentheses for grouping. A parenthesis inside
  a name (`Shield Proficiency (Light)`) stays part of the name. `&amp;` is read as `&`.
- `N level`: the character is level N or higher.
- `Heroic Tier`, `Paragon Tier`, `Epic Tier`: below 11, 11 or higher, 21 or higher.
- `<Skill> Skill Training`: the skill is trained (read from the `<Skill> Trained` stat flag).
- An `ID_...` atom: the id is in `grantedIds`, or the player chose it (`resolvedChoiceIds`).
- Any other atom: a granted element's name (`grantedNames`), a chosen element's name, the class, hybrid class or race
  name, or a stat whose value is above zero.

Examples from the data: `21 level`, `!Companion Class`, `ID_FMP_FEAT_171&15 level`,
`WearingPactBlade&WearingWand`.

### Level gates

`grant`, `select` and `replace` accept a `Level` (or `level`) attribute; the node is skipped below that level.
`select` also accepts a range such as `1-21`.

### `statadd` attributes

| Attribute | Effect |
|-----------|--------|
| `type` | The bonus type, used for stacking. Mapped by `BONUS_TYPE_MAP` in `handlers/statadd.ts`: `Racial` becomes `racial`, `Feat` becomes `feat`, `Ability` becomes `ability`; `Class`, `Class Feature`, `Resist` and unknown types become `untyped`. On custom feature stats, an unknown type keeps its own name so same-named bonuses do not stack. |
| `wearing` / `not-wearing` | Equipment conditions such as `armor:light`, `weapon:heavy blade`, `implement:staff`, `DUAL-WIELDING:`, `SLOT:off hand`. Checked by `checkWearing()` and `checkNotWearing()`; the bonus also keeps the condition so it can be re-checked after equipment is set up (`revalidateWearingConditions()`). `not-wearing` may list several parts separated by `;`. |
| `condition` | A narrative condition ("while bloodied"). The bonus stays in the typed pool for reminders but does not add to flat totals. |
| `zero` / `non-zero` | The row applies only while the target stat is zero, or only once it is above zero, as it stood when the element began evaluating. This is how the data writes "gain resist N, or increase an existing resistance instead". |
| `statmin` | A minimum ability score (`Str 13`). |
| `half-point` | Adds 0.5 (hybrid halves). |

`handlers/statadd.ts` also normalizes stat names the data writes in more than one way: `Armor Class` becomes `AC`;
bare `Fortitude`, `Reflex` and `Will` become the full defense names; `damage:<keyword>` becomes `<keyword>:damage`.

---

## Flag-based suppression

Some classes are built by granting internal flag elements that switch off parts of the standard progression. The
interpreter needs no list of such classes: it evaluates the grant chain, and the Level entries check the flags.

### Essentials classes

```
Warpriest (Class)
  └─ grants ID_INTERNAL_GRANTS_WARPRIEST
       └─ grants ID_INTERNAL_INTERNAL_ESSENTIALS_CLASS          (named "Essentials Class")
            ├─ grants ID_INTERNAL_INTERNAL_NO_ENCOUNTER_POWERS
            │    └─ grants ID_INTERNAL_NO_LV{1,3,7,13,17,23,27}_ENCOUNTER_POWER
            ├─ grants ID_INTERNAL_INTERNAL_NO_DAILY_POWERS
            │    └─ grants ID_INTERNAL_NO_LV{1,5,9,15,19,25,29}_DAILY_POWER
            └─ grants ID_INTERNAL_INTERNAL_NO_UTILITY_POWERS
                 └─ grants ID_INTERNAL_NO_LV{2,6,10,16,22}_UTILITY_POWER
```

The Level entries' power selects and swaps carry a matching `requires`:

```json
{"tag":"select","attrs":{
  "name":"Power Encounter 1",
  "type":"Power",
  "number":"1",
  "Category":"$$CLASS,encounter,1",
  "requires":"!No Level 1 Encounter Power"
}}
```

`ID_INTERNAL_NO_LV1_ENCOUNTER_POWER` is named "No Level 1 Encounter Power", so once the chain has granted it the
select is skipped. An Essentials class's own features then carry the power picks the class does get (the Knight's
bundle, for example, has `$$CLASS,ID_INTERNAL_CATEGORY_UTILITY,2` selects on its level features).

### Psionic Augmentation

The Psion's Grants bundle grants the class feature `ID_FMP_CLASS_FEATURE_1812` (Psionic Augmentation), which grants
`ID_INTERNAL_INTERNAL_AUGMENT_POWERS`. That element:

- grants `ID_INTERNAL_INTERNAL_NO_ENCOUNTER_POWERS` (the same flag the Essentials chain uses);
- adds `Power Points` +2 with no gate, then +2 at levels 3, 7, 17, 21, 23 and 27 and +1 at level 13 (each a
  `requires="N level"` statadd), which adds up to 2, 4, 6, 7, 9, 11, 13 and 15 power points at levels 1, 3, 7, 13,
  17, 21, 23 and 27;
- adds a level-3 at-will select and at-will `powerswap` replaces at levels 7, 13, 17, 23 and 27.

### `requires` reads names

Most of these flags are tested by element name, not id. When a grant applies, the evaluator asks the resolver for
the target element and adds its name to `grantedNames`; `evaluateEntry()` also adds the evaluated element's own name.
The client builds its resolver from the loaded bundles and falls back to the id-to-name map (see
[Client data loading](#client-data-loading-and-the-builder-store)).

---

## Grant-chain resolution

Evaluating an element produces grant effects; each granted element must be evaluated too, and so on.

**On the server**, `getEntryBundles()` in `packages/server/src/services/interpreter.ts` collects a chain with batched
queries: it fetches the root ids from `raw_elements`, reads the `grant` targets out of their rules, fetches those, and
repeats up to six levels deep. One response holds every element reached.

**In the client**, `recompute()` in `packages/client/src/stores/builder-v3.ts` evaluates a root element with
`evaluateEntry()`, then calls `evaluateGrantChain()` (in the same file), which repeatedly evaluates any granted id
that has a loaded element and has not been evaluated in this pass, until nothing new is granted. A shared set of
evaluated ids keeps an element shared by several bundles (a proficiency, a Grants bundle in the scaffolding) from
being evaluated twice.

---

## Interpreter modules

All in `packages/shared/src/interpreter/`. The public surface is `index.ts`.

| File | Contents |
|------|----------|
| `index.ts` | Public exports |
| `types.ts` | `CharacterEvalContext`, the effect types, `EquippedItem`, `EquipmentState`, `EntryWithRules`, `EntryResolver`, `ValueExpression` |
| `evaluator.ts` | `evaluateRuleNodes()` (evaluate without applying) and `evaluateEntry()` (evaluate and apply node by node, so a later node can read a stat an earlier node set) |
| `context.ts` | `createContext()`, stat readers (`getStat()`, `getStackedStat()`, `getStackedStatBreakdown()`), `computeDefenses()`, slot readers (`getPowerSelectionsFromContext()`, `getFeatSlotsFromContext()`, `getFeatSlotCountFromContext()`, `getPowerReplacementsFromContext()`), equipment bonuses (`applyEquipmentBonuses()`), weapon-as-implement resolution (`resolveWeapliments()`), and the finishing passes (`applyAbilityBonuses()`, `resolveDeferredStatRefs()`, `refreshAbilityModBonuses()`, `restackSkillMisc()`, `revalidateWearingConditions()`) |
| `value-parser.ts` | `parseValueExpression()`, `resolveValue()` |
| `requires-checker.ts` | `checkRequires()`, `checkRequiresWith()`, `checkWearing()`, `checkNotWearing()` |
| `prereqs.ts` | `evaluatePrereqs()`: reads an element's printed prerequisite text ("11th level, Dex 17", "Trained in Stealth") against the context |
| `equipment-rules.ts` | Evaluates a safe subset of each equipped item's rule nodes (grants, textstrings and filtered statadds), dragonshard augments, category grants such as `WearingOffHandLightBlade`, and the off-hand grants of double weapons |
| `item-sets.ts` | `computeActiveItemSets()`, `applyActiveItemSets()`: set benefits apply once enough pieces are worn |
| `resistStacking.ts` | Resistances to one damage type do not add up: the highest single source counts, plus rows written as increases |
| `resistLadder.ts` | Rewrites a resistance written as "N, improving to M at paragon tier" into steps, so the sum is the rung reached |
| `background-benefit.ts` | A background's benefit pick adds only what the background element does not already carry |
| `handlers/` | One file per tag |

Rules helpers that do not read rule nodes (bonus stacking, multiclassing, power text, retraining) are in
`packages/shared/src/rules/`.

---

## The evaluation context

`createContext(level, abilities)` returns a `CharacterEvalContext` (`types.ts`). `evaluateEntry()` mutates it. The
main fields:

```typescript
interface CharacterEvalContext {
  level: number;
  raceName: string | null;
  className: string | null;
  hybridClassName: string | null;          // "Fighter|Warlord" for a hybrid

  stats: Map<string, number>;              // raw sums, also the variables value expressions read
  statBonuses: Map<string, TypedBonus[]>;  // typed bonuses, resolved by the stacking engine
  grantedIds: Set<string>;
  grantedNames: Set<string>;
  grantedFeatNames: Set<string>;           // feats owned through self-filling feature selects
  resolvedChoiceIds?: Set<string>;         // the player's choices, seeded before evaluation
  resolvedChoiceNames?: Set<string>;

  pendingSelections: PendingSelection[];   // from select nodes
  resolvedSelections: ResolvedSelection[];
  replacements: PendingReplacement[];      // from replace nodes
  modifications: Modification[];           // from modify nodes
  textProperties: Map<string, string>;     // from textstring nodes
  keyAbilityChannels: Array<{ key: string; value: string; sourceId: string; sourceName: string; sourceType: string }>;
  droppedIds: Set<string>;
  droppedSelects: Set<string>;

  abilities: AbilityScores;
  equipment: EquipmentState;
  trainedSkills: Set<string>;
  featNames: Set<string>;
  appliedEntries: AppliedEntry[];          // audit trail: each evaluated element and its effects
}
```

The type also has optional fields used by specific rules (multiclass roles, paragon multiclass class, hand-added
proficiencies, the inherent-bonus armor enhancement) and internal bookkeeping fields whose names start with `_`. See
`types.ts` for all of them.

---

## Bonus stacking and defenses

Every `statadd` produces a `TypedBonus`, kept in `statBonuses` and also added to the raw sum in `stats` (unless its
condition is narrative). `getStackedStat()` resolves a stat's bonuses with `resolveTypedBonuses()` from
`packages/shared/src/rules/bonusStacking.ts`: untyped bonuses all add, bonuses of the same type keep only the
highest, and conditional bonuses count only when their conditions are active.

The defense formulas live in the Level 1 element (`ID_INTERNAL_LEVEL_1`), not in code:

```json
{"tag":"statadd","attrs":{"name":"Fortitude Defense","value":"+10"}},
{"tag":"statadd","attrs":{"name":"Fortitude Defense","value":"+HALF-LEVEL","requires":"!Companion Class"}},
{"tag":"statadd","attrs":{"name":"Fortitude Defense","value":"+LEVEL","requires":"Companion Class"}},
{"tag":"statadd","attrs":{"name":"Fortitude Defense","type":"Ability","value":"+ABILITYMOD(str)","requires":"!Companion Class"}},
{"tag":"statadd","attrs":{"name":"Fortitude Defense","type":"Ability","value":"+ABILITYMOD(con)","requires":"!Companion Class"}},
{"tag":"statadd","attrs":{"name":"Fortitude Defense","type":"Class","value":"+Fortitude Defense Class Bonus"}}
```

Both ability modifiers are added with type `Ability`, and the stacking engine keeps only the higher one, which gives
the "higher of two modifiers" rule. AC works the same way, with the Dexterity and Intelligence components gated on
`wearing="armor:light"` (and further pairs gated on other armor kinds). Level 1 also defines Initiative (half level,
Dexterity modifier, `Initiative Misc`), first-level hit points (`+Constitution` and `+_LEVEL-ONE-HPS`) and the
Constitution part of healing surges. `computeDefenses()` returns the four stacked defenses.

---

## Level entry reference

The thirty Level elements (`element_type = 'Level'`, named `1` to `30`) define the progression. Summary of their
nodes, read from the published scaffolding file:

| Level | Feat select | Power select | Replace | Ability Increase select | Other |
|---|---|---|---|---|---|
| 1 | 1 | Encounter 1, Daily 1 | — | — | Race, Class and Deity selects; defense, initiative, HP and surge formulas; grants the Level1Rules elements |
| 2 | 1 | Utility 2 | retrain | — | |
| 3 | — | Encounter 3 | retrain | — | |
| 4 | 1 | — | retrain | Level 4, 2 picks | |
| 5 | — | Daily 5 | retrain | — | |
| 6 | 1 | Utility 6 | retrain | — | |
| 7 | — | Encounter 7 | retrain | — | |
| 8 | 1 | — | retrain | Level 8, 2 picks | |
| 9 | — | Daily 9 | retrain | — | |
| 10 | 1 | Utility 10 | retrain | — | |
| 11 | 1 | — | retrain | — | +1 to all six abilities, Paragon Path select, grants `ID_INTERNAL_TIER_PARAGON` |
| 12 | 1 | — | retrain | — | |
| 13 | — | — | Encounter 13 swap, retrain | — | |
| 14 | 1 | — | retrain | Level 14, 2 picks | |
| 15 | — | — | Daily 15 swap, retrain | — | |
| 16 | 1 | Utility 16 | retrain | — | |
| 17 | — | — | Encounter 17 swap, retrain | — | |
| 18 | 1 | — | retrain | Level 18, 2 picks | |
| 19 | — | — | Daily 19 swap, retrain | — | |
| 20 | 1 | — | retrain | — | |
| 21 | 1 | — | retrain | — | +1 to all six abilities, Epic Destiny select, grants `ID_INTERNAL_TIER_EPIC` |
| 22 | 1 | Utility 22 | retrain | — | |
| 23 | — | — | Encounter 23 swap, retrain | — | |
| 24 | 1 | — | retrain | Level 24, 2 picks | |
| 25 | — | — | Daily 25 swap, retrain | — | |
| 26 | 1 | — | retrain | — | |
| 27 | — | — | Encounter 27 swap, retrain | — | |
| 28 | 1 | — | retrain | Level 28, 2 picks | |
| 29 | — | — | Daily 29 swap, retrain | — | |
| 30 | 1 | — | retrain | — | |

Every feat select carries `requires="!Nonstandard Feats"`; every power select and swap carries the matching
`!No Level N <Usage> Power` flag from [Flag-based suppression](#flag-based-suppression). Levels after the first also
add `+_PER-LEVEL-HPS` to hit points. The feat slots, power slots and swap schedule the builder shows are read from
these selects by `getFeatSlotsFromContext()`, `getPowerSelectionsFromContext()` and
`getPowerReplacementsFromContext()`.

---

## Server endpoints

Defined in `packages/server/src/routes/interpreter.ts`, with queries in
`packages/server/src/services/interpreter.ts`. They read the compendium only.

| Endpoint | Returns |
|----------|---------|
| `GET /api/interpreter/scaffolding` | Every element of the structural types listed in `SCAFFOLDING_TYPES`: Level, Level1Rules, Internal, Grants, the Ability Increase and Companion Ability Increase types, Race Ability Bonus, Skill Training, Size, Vision, Proficiency, Language, Tier, Role, Power Source, and the CountsAs types. About a thousand elements. |
| `GET /api/interpreter/name-map` | `{ map }`: every `raw_elements` internal id with its name (about 38,000 pairs). |
| `GET /api/interpreter/entry-bundle/:id` | One element and its grant chain. 404 if the id is unknown. |
| `POST /api/interpreter/entry-bundles` | Body `{ ids }`, at most 20 ids; the chains of all of them in one list. |
| `GET /api/interpreter/category-options/:id` | The options of a select's category (elements whose category references include it), with fallbacks for text categories, power-pick categories (`<class id>,daily,1`), languages, familiars and CountsAsRace picks. Optional `?type=` filters by element type. |
| `GET /api/interpreter/skill-options/:categoryId` | Skill Training elements for a class's skill category. |
| `GET /api/interpreter/resolve-id/:internalId` | The compendium entry id for an internal id, or `null` for structural elements. |
| `POST /api/interpreter/equipment-details` | Body `{ ids }` (compendium entry ids, at most 30); the fields the equipment state needs, the item's rule nodes, and double-weapon data. |
| `POST /api/interpreter/item-sets` | Body `{ itemInternalIds }` (at most 50); set membership and each set's benefit elements with their rules and piece counts. |

The server keeps the scaffolding and the name map in memory for ten minutes, so data fixes reach clients without a
restart.

---

## Client data loading and the builder store

### Loading and caching

`packages/client/src/api/interpreter.ts` fetches and caches interpreter data:

- `initInterpreterData()` loads the scaffolding and the name map. Production builds read them from hashed static
  JSON files named in `packages/client/public/data/manifest.json` (written by `scripts/export-static-data.js`) and
  fall back to the API; development reads the API.
- Both are cached in IndexedDB (database `heroic4e-interpreter`). When the manifest's `dataVersion` changes, the
  IndexedDB stores are cleared.
- `loadEntryBundle()` and `loadEntryBundles()` cache bundles in memory and, when the static manifest is in use, in
  IndexedDB. Batch requests are split into groups of 20, and each root's own chain is cached separately.
- Homebrew ids (`homebrew:<pack>:<entry>`) never go to the API; they are resolved in the browser (see
  [Homebrew](#homebrew)).
- `buildEntryResolver()` turns the loaded scaffolding and bundles into the `EntryResolver` the evaluator uses.

### `recompute()`

The builder store, `packages/client/src/stores/builder-v3.ts` (the name is historical; it serves the builder),
rebuilds the whole context from the player's choices every time something changes. `recompute()` runs in this order:

1. Create a context. Seed the player's chosen ids and names, taken feats, equipment category flags and trained-skill
   flags, so `requires` conditions keyed on them hold no matter which element is evaluated first.
2. Evaluate the race and its grant chain, then the class and its grant chain (for a hybrid, both halves, then the
   hybrid armor-proficiency rule).
3. Evaluate the resolved choices: ability-score choices first, then the ability bonuses are folded in, then every
   other choice (subclass features, pacts, domains, companion picks and so on) with its grant chain.
4. Evaluate the Level entries from 1 to the character's level.
5. Evaluate the theme, the background, the deities, the paragon path (level 11 and up), the epic destiny (level 21
   and up), the taken feats and any bonus entries added on the Customize panel, each with its grant chain.
6. Apply custom bonuses, house-rule options (floating racial bonuses, inherent bonuses), then the equipment: build the
   equipment state, apply armor and enhancement bonuses, evaluate the equipped items' rules, resolve weapons used as
   implements, apply item-set benefits and item property effects.
7. Finish: re-check equipment conditions, fold in ability bonuses, re-resolve deferred stat references, restack skill
   bonuses and resistances, and rewrite ability-based defense components from the final scores.

Pages read computed values from the store (for example `computeDefenses()` for defenses and
`getPowerSelectionsFromContext()` for power slots).

### Saved characters

A saved character stores the player's choices (race, class, level, picks, equipment). The builder recomputes every
derived value from those choices when the character is opened, so a data fix reaches existing characters. Saves also
carry a stamp of computed values for readers that do not run the interpreter.

---

## Homebrew

Homebrew lives in Firestore. `packages/client/src/utils/homebrewResolve.ts` turns a homebrew element into the same
`EntryWithRules` shape as official content, and the interpreter evaluates it the same way.

- **Authored rules.** A `HomebrewEntry` (in `packages/shared/src/types.ts`) may carry `rules: RuleNode[]`. When it
  does, those rules are used.
- **Synthesized rules.** Otherwise the resolver builds rule nodes from the editor's structured fields (ability
  bonuses, speed, size, vision, skill bonuses, hit points) using the same idioms the official data uses. Anything it
  cannot express stays as display text.
- **The editor.** `packages/client/src/components/homebrew/RuleNodeEditor.vue` authors `statadd` and `grant` rows and
  one `modify` shape (an extra line on a power card). Other rule nodes an entry already has are kept unchanged.
- **Imported packs.** `packages/client/src/utils/partFile.ts` imports Character Builder `.part` files with their rule
  nodes. Their modification directives (append, remove, delete, obsolete) become overlays applied to official
  elements at load time, for the user who loaded the pack, while their homebrew setting is on.
- **Official grants.** When a homebrew bundle grants an official element, the client fetches that element's chain and
  joins it to the bundle.

---

## Code that does not go through the interpreter

Some older code still works from fixed tables or parsed text. A reader should know it is there:

- `packages/shared/src/rules/constants.ts` still defines `FEAT_LEVELS`, `POWER_SLOT_LEVELS`,
  `POWER_REPLACEMENT_LEVELS`, `PSIONIC_PP_BY_LEVEL`, `ESSENTIALS_CLASSES`, `PSIONIC_AUGMENT_CLASSES` and
  `SPELLBOOK_CLASSES`. The builder's slots come from the Level entries, but other helpers read these tables (for
  example `rules/psionic.ts`, `rules/slots.ts`, `rules/spellbook.ts` and `rules/validation.ts`).
- `packages/server/src/services/build-info.ts` parses class and race text fields and holds small lookup tables. It
  serves `/api/builder/class-info/:id` and `/api/builder/race-info/:id` (`packages/server/src/routes/builder.ts`) and
  supplies the class support level in the class list. The builder store calls the race endpoint only for the race's
  language text and speed note.
- `recompute()` contains a few element-specific corrections for data that has no usable rule nodes.

---

## Tests

- `npm run test:unit` runs the unit tests, which include many interpreter and handler cases in `tests/unit/`.
- `npm run test:store` runs the real builder store headless against recorded HTTP fixtures (`tests/store/`; recorded
  bundles are in `tests/data/bundles/`).
- `npm run test:golden:offline` builds the characters in `tests/fixtures/` and compares them with
  `tests/snapshots/` (`tests/run-golden.mjs`).
- `npm run test:parity` replays Character Builder save files through the interpreter and compares the result with
  each file's own stat block (`tests/parity/run-parity.mjs`).

`docs/TESTING.md` explains each harness and how to record new fixtures.
