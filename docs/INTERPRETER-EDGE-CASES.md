# RuleNode Interpreter: Data Quirks and Edge Cases

> **What this is:** a reference to the irregular shapes in the rule-node data and how the interpreter
> reads them. It began as a gap analysis written while the interpreter was being built (April 2026);
> the gaps listed then are closed, and this file now records the quirks that are easy to trip over when
> you change a handler. For how the interpreter is put together, read `docs/INTERPRETER-ARCHITECTURE.md`
> first. Where this file and the code disagree, the code is right.
>
> **Counts** in this file come from one audit of the compendium data made on **2026-04-07**
> (38,262 raw elements, 52,038 rule nodes). The data has been patched since, so treat every count as
> "about this many, as of that date", not as a live figure.

---

## Contents

1. [Where things live](#1-where-things-live)
2. [Rule-node tags and the attributes each handler reads](#2-rule-node-tags-and-the-attributes-each-handler-reads)
3. [The `requires` expression](#3-the-requires-expression)
4. [`wearing` and `not-wearing`](#4-wearing-and-not-wearing)
5. [Value expressions](#5-value-expressions)
6. [Stat names and bonus types](#6-stat-names-and-bonus-types)
7. [Select categories](#7-select-categories)
8. [Equipment rules and weapliments](#8-equipment-rules-and-weapliments)
9. [Other data irregularities](#9-other-data-irregularities)
10. [What the rule nodes do not carry](#10-what-the-rule-nodes-do-not-carry)
11. [Catalogs (counts as of 2026-04-07)](#11-catalogs-counts-as-of-2026-04-07)

---

## 1. Where things live

| Concern | File |
|---|---|
| One handler per rule-node tag | `packages/shared/src/interpreter/handlers/` |
| Tag dispatch, effect application | `interpreter/evaluator.ts` |
| `requires`, `wearing`, `not-wearing` | `interpreter/requires-checker.ts` |
| Value expressions | `interpreter/value-parser.ts` |
| Equipment state, weapliments, equipment bonuses | `interpreter/context.ts` |
| Rules on equipped items | `interpreter/equipment-rules.ts` |
| Select category lookup (server side) | `packages/server/src/services/interpreter.ts` |
| The builder's recompute, which drives all of the above | `packages/client/src/stores/builder-v3.ts` |

---

## 2. Rule-node tags and the attributes each handler reads

The data uses seven tags: `statadd`, `grant`, `select`, `modify`, `replace`, `drop`, `textstring`.
Rule nodes are flat (no children). Any other tag is returned as a skipped effect with the reason
`unknown tag`, so new data never throws.

Several attributes appear in two casings in the data. Each handler reads both where the data has both.

| Tag | Attributes read | Notes |
|---|---|---|
| `statadd` | `name`, `value`, `type` / `Type`, `condition`, `requires`, `wearing`, `not-wearing`, `zero`, `non-zero`, `half-point`, `statmin` | See sections 5 and 6 |
| `grant` | `name`, `type`, `Level` / `level`, `requires` | Skipped below the level |
| `select` | `type`, `number`, `Category` / `category`, `optional`, `requires`, `Level` / `level`, `name`, `Prepare`, `spellbook`, `existing`, `default`, `grant` | `Level` may be a range, e.g. `"1-21"`; both ends are enforced |
| `modify` | `name`, `type`, `Field` / `field`, `value`, `list-addition`, `requires` / `Requires`, `select`, `wearing`, `die-increase` | Field names are trimmed (some have leading spaces) |
| `replace` | `name`, `Level` / `level`, `optional`, `retrain`, `powerswap`, `power-replace`, `multiclass`, `requires` | `retrain="true"` also counts as optional |
| `drop` | `name`, `type`, `select`, `requires` | Needs either `name` or `select` |
| `textstring` | `name`, `value`, `requires`, `condition`, `wearing` | |

Points worth knowing before you edit a handler:

- **`select` with `number="0"`** is skipped. The data uses it to say "this race or class makes no such
  pick" (a race whose languages and skill bonuses are fixed grants carries zero-count selects).
- **`select` extras** (`Prepare`, `spellbook`, `existing`, `default`, `grant`) are stored on the
  pending selection for the UI (`prepare`, `spellbook`, `existing`, `defaultChoice`, `autoGrant`);
  the handler itself does nothing else with them.
- **`modify` extras** (`select`, `wearing`, `die-increase`) are stored on the modify effect
  (`selectTarget`, `wearing`, `dieIncrease`) for later readers; the modify handler does not test
  `wearing` itself.
- **`textstring` `condition`** is stored on the text effect; `wearing` is tested with `checkWearing`.

---

## 3. The `requires` expression

`checkRequires` in `interpreter/requires-checker.ts` parses a full boolean expression:

```
requires  = or
or        = and ('|' and)*
and       = unary ('&' unary)*
unary     = '!' unary | primary
primary   = '(' or ')' | atom
```

Precedence is `!` over `&` over `|`; parentheses override it. `&amp;` is unescaped first.

A `(` only opens a group when it follows an operator, `!`, another `(` or the start of the string.
Inside a name it is literal, so `Shield Proficiency (Light)` stays one atom.

An atom is resolved in this order:

| Atom | Meaning |
|---|---|
| `N level` (e.g. `15 level`) | character level is at least N |
| `Heroic Tier` / `Paragon Tier` / `Epic Tier` | level below 11 / 11 or more / 21 or more |
| `<Skill> Skill Training` | the stat flag `<Skill> Trained` is above zero (the training entries are named by the bare skill, so the literal name never matched) |
| `ID_...` | the id was granted, or chosen by the player |
| anything else | a granted name, a chosen feature's name, the class / race / hybrid class name, or a stat whose value is above zero |

Equipment atoms such as `WearingRod` or `WearingPactBlade` are ordinary granted names: equipped items
grant them as `type="Category"` grants (see section 8).

`checkRequiresWith` exposes the same grammar with a caller-supplied atom resolver, for code that has
only a list of names and a level rather than a full evaluation context.

---

## 4. `wearing` and `not-wearing`

`checkWearing` lowercases the pattern before matching, so `Armor:Scale` and `armor:scale` are the same.

| Pattern | Passes when |
|---|---|
| `armor:` or `armor:*` | any armor is worn |
| `armor:light` / `armor:heavy` | the armor's type is in the light (cloth, leather, hide) or heavy (chain, scale, plate) set, or its own armor type says so; armor with no type counts as light |
| `armor:shield`, `armor:heavy shields` | a shield / a heavy shield is carried |
| `armor:<kind>` (chain, plate, zen, chi …) | the armor's type matches exactly |
| `weapon:` | anything in the main hand |
| `weapon:two-handed`, `weapon:two-handed,<group>` | the main-hand weapon is two-handed (and in that group) |
| `weapon:one-handed` | a one-handed main-hand weapon |
| `weapon:unarmed` | the main hand only is in the Unarmed group (a monk's off-hand unarmed strike does not count) |
| `weapon:<group>` | either hand holds a weapon of that group |
| `weapon:<NAME>` | for a multi-word value that is not a group: a held weapon's name or enchantment name contains it |
| `implement:<type>` | the implement slot or either hand holds something of that implement type |
| `SLOT:off hand` | the off hand holds a shield or an item that does not leave the hand free (an Unarmed-group item such as a spiked gauntlet leaves it free) |
| `SLOT:Body` | armor is worn |
| `DUAL-WIELDING:`, `DUAL-WIELDING:<g1>,<g2>` | both hands hold weapons (one per listed group) |
| `DUAL-SHIELD:` | a shield plus a shield in the off hand |
| `VERSATILE:` | a versatile weapon held with nothing in the off hand |
| `DEFENSIVE:` | never; see below |
| `only-weapon:<group>` | a main-hand weapon of that group and nothing in the off hand |
| `magic item:<id>`, `offhand-magic item:<id>`, `mainhand-magic item:<id>` | that magic item (or an enchantment with that id) is held, in that hand |
| `wondrous item:<NAME>`, `Ring of Fury` | a named item is equipped |

Behaviours to keep in mind:

- **No equipment yet means pass.** While the equipment state is empty, `checkWearing` and
  `checkNotWearing` both return true. The bonus keeps its condition string (`wearing:...`,
  `not-wearing:...`) and is filtered downstream once equipment is known.
- **Unknown patterns pass.** An unrecognised `wearing` value or `SLOT:` name returns true.
- **`not-wearing`** is the negation of `checkWearing`. A `statadd` may list several parts separated
  by `;` (no armor and no shield, for example); every part must hold.
- **`DEFENSIVE:`** belongs to the Defensive weapon property. `applyEquipmentBonuses` in
  `interpreter/context.ts` is its only source, so the gate never passes; reading it here as well
  counted the bonus twice.

---

## 5. Value expressions

`parseValueExpression` in `interpreter/value-parser.ts` reads a `statadd` `value`:

| Form | Example | Result |
|---|---|---|
| Integer | `+6`, `-2` | literal |
| `ABILITYMOD(x)` | `+ABILITYMOD(con)` | ability modifier |
| `HALFMOD(x)` | `+HALFMOD(Charisma)` | half the ability modifier, rounded down |
| `MINONEMOD(x)` | `+MINONEMOD(Constitution)` | the ability modifier, at least 1 |
| `HALF-LEVEL`, `LEVEL` | `+HALF-LEVEL` | half level rounded down / level |
| Full ability name | `+Constitution` | the ability score |
| `<Ability> modifier` | `+Charisma modifier` | ability modifier (the misspelling `constition` is mapped too) |
| `<Name>:<N>` | `Vistani Foresight:+1` | literal N |
| Anything else | `+_LEVEL-ONE-HPS`, `Initiative Misc` | a reference to an accumulated stat |

Notes:

- The leading `+` is optional; a value with no prefix falls through to a stat reference.
- `HALF-CON` is not a function. It is a stat the animal companion entry defines, and resolves as a
  stat reference.
- A non-literal value written with a leading `-` (for example `-ABILITYMOD(Intelligence)`,
  `-HALF-LEVEL`) is negated after it is resolved.
- Stat references are floored when they are read, because hybrid halves leave fractional stats.
- Some reads are deferred to the end of the walk instead of using the value at the moment the node is
  evaluated: positive stat references, ability modifiers that feed conditional buckets or custom
  feature stats, and ability-typed defense, initiative, healing-surge and skill components. The
  comments in `handlers/statadd.ts` explain which ones and why; change them with the golden tests
  (`npm run test:golden`) running.
- No dice expressions occur in `statadd` values.

---

## 6. Stat names and bonus types

### Bonus types

The XML `type` (or `Type`) is mapped through `BONUS_TYPE_MAP` in `handlers/statadd.ts`. Points that
surprise people:

- `Magic Item` / `magic item` map to `item`; `off-hand enhancement` maps to `enhancement`, so it does
  not stack with the main hand's.
- `Ability` means "take the higher of the ability components" (Fortitude reads Str or Con, and so on).
- Unknown type names normally map to untyped. The exception is a custom feature stat (one outside the
  defenses, abilities, skills and the other reconciled channels): there the custom type name is kept,
  so two rows typed with the same custom name take the higher value instead of adding. The Swordmage's
  warding rows rely on this.

### Stat-name normalisation

| Written in the data | Read as |
|---|---|
| `Armor Class` | `AC` |
| `Fortitude`, `Reflex`, `Will` | `Fortitude Defense`, `Reflex Defense`, `Will Defense` |
| `damage:<keyword>` | `<keyword>:damage` |
| bare `Damage` | `:damage` |
| a bare skill name with a type other than Ability or untyped | `<Skill> Misc` |

### Gates on a `statadd`

- **`zero` / `non-zero`**: with the value `true`, the row applies only while the stat it adds to was
  zero / above zero when the current entry began. This is how the data writes "gain resistance N, or
  raise an existing resistance by M instead". Any other value names the stat to test.
- **`half-point="true"`** adds 0.5 to the value (hybrid halves such as 7.5 hit points). Two halves add
  to a whole; a lone half is floored when the stat is read. It does not halve the value.
- **`statmin`** (`<Ability> <N>`) skips the row while that ability score is below N.

---

## 7. Select categories

A select's `Category` is a comma list whose meaning depends on its tokens:

- **Class power slots**, `$$CLASS,encounter,3`: the character's class, a usage and a level. These
  become power slots in `interpreter/context.ts`.
- The rest are resolved by the server's option lookup in `packages/server/src/services/interpreter.ts`:
  - **Ids only**, `ID_A,ID_B`: an intersection; the option must be in every listed category.
  - **Id plus usage and level**, `ID_FMP_CLASS_104,daily,1`: that class's powers of that usage and
    level.
  - **Keyword filter**, `ID_FMP_CLASS_9,bladespell`: that class's powers carrying the keyword.
  - **Text pairs** with no id, usage or level token, such as `Dragon Breath,Ability Choice`: an
    intersection of category references.
- **Text and level**, such as `Assassin Poison,1`: a category name with a level; the builder reads
  these itself (`packages/client/src/utils/assassinPoisons.ts`).

---

## 8. Equipment rules and weapliments

### Rules on equipped items

`interpreter/equipment-rules.ts` evaluates the rule nodes of equipped items. Only `grant` and
`textstring` nodes run in full, plus `statadd` rows that target a `<Skill> Misc` stat. Other item
`statadd` rows are left to `applyEquipmentBonuses` and the item-set code, which already cover armor,
enhancement and set counts; running them here would count them twice.

Feats test equipment through category flags such as `WearingRod` or `WearingOffHandLightBlade`, which
the items grant. Because the builder evaluates race, class and feats before it builds the equipment
state, `seedEquipmentCategoryGrants` puts the equipped items' Category grants on the context first.
`WearingOffHand<Group>` grants only count for an item in the off hand. Double weapons that lack their
off-hand grant in the data get one from `synthesizeDoubleWeaponGrants`.

### Weapliments (weapons that are also implements)

The data encodes weapon-as-implement in `modify` nodes with internal fields:

| Field | Meaning |
|---|---|
| `_ImplementEquiv` | this weapon counts as implement type X (`Wand`, `Holy Symbol`, `Rod, Staff, Wand`) |
| `_ImplementAsClass` | these weapons are implements for the granting class |
| `_ImplementForPower` / `_ImplementForClass` | an item or named weapon is an implement for certain powers or classes |
| `_PowerstatKeywords` | adds an implement keyword, often scoped by power source |
| `WeaponEquiv` | the reverse: an implement that can be wielded as a weapon |

`resolveWeapliments` in `interpreter/context.ts` reads these after the equipment state is built and
marks the held weapon as an implement. It accepts a target of `this`, a weapon name (matched as a
substring, so enchanted names still match) or a weapon id. `_PowerstatKeywords` and `WeaponEquiv`
on the item itself are read from the item's raw rules. The server adds missing markers for some
enchantments (`packages/server/src/services/weapliment.ts`), and the client's reading of them for
power math is in `packages/client/src/utils/weaplimentRules.ts`.

---

## 9. Other data irregularities

- **Case.** `Category`/`category`, `Level`/`level`, `Type`/`type`, `Field`/`field` and, on `modify`,
  `Requires`/`requires` all occur. The `select` type `Power` occurs once as `power`. Wearing patterns
  vary in case.
- **Leading spaces** in some `modify` field names (`' Effect'`, `' Level 21'`). The handler trims them.
- **Missing `+`** on some values (`Initiative Misc`, `BRB Resist`, `Inherent Defense Bonus`). They
  read as stat references.
- **Prices** live in the integer column `gold_cost`. Some items (poisons, for example) have it empty
  and carry the price only in their printed cost text.

---

## 10. What the rule nodes do not carry

Many entries have no rule nodes, or none that affect build numbers. As of the 2026-04-07 audit:

| Element type | Total | With rules | Without |
|---|---|---|---|
| Race | 47 | 47 | 0 |
| Class | 53 | 51 | 2 |
| Hybrid Class | 31 | 31 | 0 |
| Paragon Path | 581 | 581 | 0 |
| Epic Destiny | 115 | 115 | 0 |
| Theme | 119 | 119 | 0 |
| Build | 90 | 90 | 0 |
| Level | 30 | 30 | 0 |
| Skill Training | 17 | 17 | 0 |
| Racial Trait | 348 | 258 | 90 |
| Class Feature | 5,466 | 3,993 | 1,473 |
| Feat | 3,710 | 1,973 | 1,737 |
| Magic Item | 10,207 | 5,231 | 4,976 |
| Power | 10,864 | 501 | 10,363 |

What that means in practice:

- **Powers** carry their mechanics in their text, not in rule nodes. That is expected. Power text and
  combat are the combat engine's job; see `docs/ENGINE.md`.
- **Umbrella feats** (Weapon Focus, Weapon Expertise, Implement Focus, Skill Focus, Skill Training,
  Armor Proficiency, Shield Proficiency) have no rules on the feat itself; the per-group or per-skill
  entries they expand into carry them.
- **Many other empty feats and features** describe play-time effects (combat advantage, riders on
  hits) rather than numbers on the sheet. A `statadd` whose `condition` cannot be checked from the
  build (such as a bonus against poison) is kept in the bonus pool as a reminder and is not added to
  the flat total.
- **Some mechanics are handled in code, outside the rule nodes.** Dual Implement Spellcaster has no
  rules; `packages/client/src/composables/usePowerMath.ts` recognises the feat by name and adds the
  second implement's enhancement to implement damage. The Defensive weapon property is applied by
  `applyEquipmentBonuses` (section 4).
- **Players can add what the data lacks** through custom bonuses, kept on the builder store and
  edited in `packages/client/src/components/builder/CustomizePanel.vue`.

### A lesson from the data patches

Patching rule nodes to "fix" the data needs a check against the printed source first.
`packages/db/migrations/011_rule_node_patches.sql` added three patches on 2026-04-07: an AC bonus for
the warforged's Living Construct, the Oversized flag for the goliath's Powerful Athlete, and a larger
Will bonus for the Order Adept theme's level 10 feature. None matched the printed rules, and all three
were taken back: the Order Adept change by `packages/db/migrations/017_order_adept_will_errata.sql`
and the other two by `packages/db/migrations/098_warforged_goliath_unprinted_011_1205.sql`.

---

## 11. Catalogs (counts as of 2026-04-07)

### `modify` fields

There are several hundred distinct field names. The most used:

| Field | Count | Purpose |
|---|---|---|
| Defenses | 608 | defense changes |
| Power Usage | 465 | change a power's usage |
| Hit Points | 318 | hit point changes |
| Healing Surge Value | 318 | surge value changes |
| Range | 161 | power range |
| `_ImplementForPower` | 154 | weapliment routing (section 8) |
| Properties | 119 | add item properties |
| UniversalClassSkill | 118 | add a skill to the class skill list |
| `_ImplementAsClass` | 74 | weapliment (section 8) |
| Attack | 71 | power attack line |
| `_ImplementEquiv` | 66 | weapliment (section 8) |
| Keywords | 60 | add keywords to powers |
| `_ImplementForClass` | 51 | weapliment (section 8) |
| `_PowerstatKeywords` | 50 | implement keywords (section 8) |
| `_BasicAttack` | 45 | basic attack properties |
| `_AlwaysExecute` | 41 | force a rule to run |
| WeaponEquiv | 34 | reverse weapliment (section 8) |
| `_ADDITIONAL_USES` | 30 | extra uses of a power |

### `select` types

| Type | Count |
|---|---|
| Power | 530 |
| Class Feature | 299 |
| Skill Training | 113 |
| Racial Trait | 66 |
| Language | 49 |
| Race Ability Bonus | 41 |
| Feat | 27 |
| Build | 25 |
| Comp. Ability Increase | 12 |
| Trait Package | 11 |
| Ability Increase | 6 |
| Proficiency | 5 |
| Companion | 4 |
| Background Choice | 4 |
| Familiar | 3 |
| Background | 2 |
| Theme, Paragon Path, Epic Destiny, Hybrid Class, Alignment, Class, CountsAsRace, Deity, Gender, God Fragment, Race | 1 each |

### `drop`

Only 8 `drop` nodes exist in the data.
