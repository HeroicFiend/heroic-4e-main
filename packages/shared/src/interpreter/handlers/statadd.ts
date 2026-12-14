/**
 * Handler for <statadd> rule nodes.
 *
 * Produces TypedBonus objects that feed into the existing
 * resolveTypedBonuses() stacking engine.
 *
 * Examples:
 *   {name: "Speed", value: "+6"}
 *   {name: "Fortitude Defense", type: "Racial", value: "+Human Defense Bonuses"}
 *   {name: "AC", type: "Ability", value: "+ABILITYMOD(dex)", wearing: "armor:light"}
 *   {name: "Hit Points", value: "+_LEVEL-ONE-HPS"}
 *   {name: "Power Points", value: "+2", requires: "3 level"}
 */

import type { RuleNode } from '../../types.js';
import type { BonusType } from '../../rules/types.js';
import type { CharacterEvalContext, StatBonusEffect, SkippedEffect } from '../types.js';
import { parseValueExpression, resolveValue } from '../value-parser.js';
import { checkRequires, checkWearing, checkNotWearing } from '../requires-checker.js';
import { SKILL_ABILITY_MAP } from '../../rules/constants.js';

const ABILITY_NAME_MAP: Record<string, string> = {
  str: 'Str', strength: 'Str', con: 'Con', constitution: 'Con',
  dex: 'Dex', dexterity: 'Dex', int: 'Int', intelligence: 'Int',
  wis: 'Wis', wisdom: 'Wis', cha: 'Cha', charisma: 'Cha',
};

const BONUS_TYPE_MAP: Record<string, BonusType> = {
  racial: 'racial',
  feat: 'feat',
  class: 'untyped',
  'class feature': 'untyped',
  enhancement: 'enhancement',
  item: 'item',
  power: 'power',
  proficiency: 'proficiency',
  shield: 'shield',
  armor: 'armor',
  implement: 'implement',
  morale: 'morale',
  insight: 'insight',
  circumstance: 'circumstance',
  ability: 'ability', // Defense ability mod: take higher of two (max(Str,Con) for Fort, etc.)
  resist: 'untyped',
  defensive: 'item',
  'level 1': 'untyped',
  'magic item': 'item',   // Case variant found in 77 entries
  'off-hand enhancement': 'enhancement', // Should not stack with main-hand enhancement (24 rules)
  trained: 'untyped',
};

function mapBonusType(xmlType: string | undefined): BonusType {
  if (!xmlType) return 'untyped';
  return BONUS_TYPE_MAP[xmlType.toLowerCase()] ?? 'untyped';
}

/** The data writes AC statadds under two names — 'Armor Class' (1,670 rules)
 *  and 'AC' (346). The engine's bucket is 'AC'; unnormalized 'Armor Class'
 *  bonuses landed in a dead bucket and silently vanished (Seeker's
 *  Spiritbond Str-to-AC, Hide Armor Expertise — both worked in WotC's CB,
 *  so its engine read the alias).
 *  The bare short forms 'Fortitude'/'Reflex'/'Will' are CB aliases too: its
 *  StatBlock files "Reflex Defense" with `<alias name="Reflex" />`, and
 *  Fighter_Assassin_21's CB Reflex (38) lists Two-Weapon Defense's
 *  `name="Reflex"` shield +1. An earlier reading of that file had it the other
 *  way round — the +1 our dead 'Reflex' bucket dropped was being made up by the
 *  harness counting Rhythm Blade's Reflex twice — so TWD's Reflex half never
 *  reached any sheet (0.8.317). The other 48 short-form rules are item rules —
 *  the Hyrsam Fiddle's Reflex twin of its AC rule (gated on the fiddlestick in
 *  hand) and Predator Armor's beast-form Fortitude/Will (conditional, so
 *  reminders) — which the equipped-item filter admits under their own gates
 *  like any Fort/Ref/Will item rule (equipment-rules.ts SHORT_DEFENSE_NAMES,
 *  0.8.318 review). */
const STAT_NAME_ALIASES: Record<string, string> = {
  'Armor Class': 'AC',
  'Fortitude': 'Fortitude Defense',
  'Reflex': 'Reflex Defense',
  'Will': 'Will Defense',
};

/** CB writes typed damage bonuses in two shapes: the common bucket idiom
 *  "<keyword>:damage" (what powerMath's conditional collection reads) and a
 *  reversed "damage:<keyword>" (5 rules — the Emergent Primordial rebirth
 *  choices, "+3 to damage rolls that include thunder"). The reversed shape
 *  fed a stat nothing consumed, so the bonus silently vanished (
 *  2026-07-31). Normalize it into the bucket idiom; 'resist:'/'vuln:' keep
 *  their own shapes (the sheet's resistance reader consumes those). */
function normalizeStatName(name: string): string {
  const aliased = STAT_NAME_ALIASES[name] ?? name;
  const reversed = aliased.match(/^damage:(.+)$/i);
  return reversed ? `${reversed[1]}:damage` : aliased;
}

/** Post-type normalization for names whose meaning depends on the bonus
 *  type (quality-sweep 2026-08-02 — the "dead stat name" audit):
 *  - bare `Damage` (34 rules: Bold Company, Helm of Exemplary Defense,
 *    Pelor's Sun Blessing…) is CB's damage-roll fold → the `:damage`
 *    bucket the card math reads; their conditions ride as reminders.
 *  - bare SKILL names with a non-Ability type (Dark Sun Practice feats,
 *    ~40 rules) are skill bonuses → `<Skill> Misc`. Ability-typed ones
 *    stay: that's the substitution idiom getSkillAbilityMod consumes
 *    (Strong-Arm Tactics).
 *  Deliberately still dead: `check:Knowledge`/`check:Escape` (folding
 *  into skill Misc would overstate — not every Nature use is a knowledge
 *  check; future reminder channel), `Companion.*` (no companion sheet
 *  stats yet), `XP Needed`/`Weight Discount` (cosmetic). */
function normalizeTypedStatName(name: string, bonusType: BonusType): string {
  if (/^damage$/i.test(name)) return ':damage';
  // Bare-skill alias applies ONLY to explicitly-typed bonuses (the Dark Sun
  // Practice feats write type="Feat"). Untyped bare-skill statadds include
  // the SkillRules SCAFFOLDING that spells out CB's whole skill formula
  // (+half-level etc. onto 'Bluff') — aliasing those into Misc double-counts
  // on top of the sheet's own math (a user's Deva cleric showed +113 Bluff
  // at L30, v0.6.174 regression). Ability-typed stays for substitution.
  if (SKILL_ABILITY_MAP[name] && bonusType !== 'ability' && bonusType !== 'untyped') {
    return `${name} Misc`;
  }
  return name;
}

export function handleStatadd(
  node: RuleNode,
  ctx: CharacterEvalContext,
  sourceName: string,
): StatBonusEffect | SkippedEffect {
  const { name, value, type, condition, requires, wearing, Type } = node.attrs;
  const notWearing = node.attrs['not-wearing'];
  const zeroAttr = node.attrs['zero'];
  const nonZeroAttr = node.attrs['non-zero'];
  const halfPoint = node.attrs['half-point'];
  const statmin = node.attrs['statmin'];

  if (!name || !value) {
    return { type: 'skipped', reason: 'statadd missing name or value', node };
  }

  // Check level/flag requirements
  if (requires && !checkRequires(requires, ctx)) {
    return { type: 'skipped', reason: `requires not met: ${requires}`, node };
  }

  // Check statmin: minimum ability score threshold (2 rules: Superior Defense)
  if (statmin) {
    const minMatch = statmin.match(/^(\w+)\s+(\d+)$/);
    if (minMatch) {
      const abilityKey = ABILITY_NAME_MAP[minMatch[1].toLowerCase()];
      const minVal = parseInt(minMatch[2], 10);
      if (abilityKey) {
        const actual = ctx.abilities[abilityKey as keyof typeof ctx.abilities] ?? 10;
        if (actual < minVal) {
          return { type: 'skipped', reason: `statmin not met: ${statmin} (have ${actual})`, node };
        }
      }
    }
  }

  // Check wearing/not-wearing conditions against equipment state
  if (wearing && !checkWearing(wearing, ctx)) {
    return { type: 'skipped', reason: `wearing not met: ${wearing}`, node };
  }
  if (notWearing && !notWearing.split(';').map(v => v.trim()).filter(Boolean)
    .every(part => checkNotWearing(part, ctx))) {
    return { type: 'skipped', reason: `not-wearing not met: ${notWearing}`, node };
  }

  // Zero/non-zero gating (258 zero rows, 123 non-zero rows in the data — every one written `="true"`): the row
  // applies only while the stat it ADDS TO is zero (zero) or already above zero (non-zero). That is how the data
  // writes "you gain resist 10 fire; if you already have fire resistance, it increases by 5 instead" (the Devil's
  // Pawn, Firedancer, Fireblessed, 73 magic items). 0.8.342 (nUgmfqTn94fXdiVRtvhQ): the attribute's VALUE
  // was read as the name of the stat to test, so every zero row tested a stat called "true" — always 0, so every
  // zero row applied — and every non-zero row never did. A Tiefling's Devil's Pawn added +10 on top of the racial
  // resistance instead of +5. The value read is the stat as it stood when this entry began (`_entryGateBase`), so a
  // zero row's own bonus does not open the non-zero row that follows it. Any other attribute value still names
  // the stat to test.
  const gateValue = (stat: string): number =>
    ctx._entryGateBase?.has(stat) ? (ctx._entryGateBase.get(stat) ?? 0) : (ctx.stats.get(stat) ?? 0);
  const gateXmlType = type || Type;
  const gateStat = (attr: string): string => attr !== 'true' ? attr
    : normalizeTypedStatName(normalizeStatName(name),
      gateXmlType?.toLowerCase() === 'ability' ? 'ability' : mapBonusType(gateXmlType));
  if (zeroAttr) {
    const stat = gateStat(zeroAttr);
    const current = gateValue(stat);
    if (current !== 0) {
      return { type: 'skipped', reason: `zero condition not met: ${stat} = ${current}`, node };
    }
  }
  if (nonZeroAttr) {
    const stat = gateStat(nonZeroAttr);
    const current = gateValue(stat);
    if (current === 0) {
      return { type: 'skipped', reason: `non-zero condition not met: ${stat} = 0`, node };
    }
  }

  // Parse and resolve the value expression
  const expr = parseValueExpression(value);
  let numericValue = resolveValue(expr, ctx);

  // Negative expressions: -ABILITYMOD(x), -HALF-LEVEL (8 rules in production)
  if (value.startsWith('-') && !/^-?\d+$/.test(value.trim())) {
    numericValue = -numericValue;
  }

  // half-point: the value carries an extra 0.5 — WotC stores hybrid halves'
  // HP/surges as "+N and a half" (Fighter 15 HP → Hybrid Fighter statadd
  // value="+7" half-point="true" = 7.5; Warlord 12 → "+6", no flag). Two
  // flagged halves sum to a whole (4.5+3.5 surges = 8); a lone .5 is floored
  // at read time in getStat/getStackedStat per PHB3 round-down. (59 rules.)
  // Halving again here was the hybrid-HP bug: floor(7/2)+6 gave 9 HP.
  if (halfPoint === 'true') {
    numericValue += 0.5;
  }

  // Build the conditional string (wearing + not-wearing + condition combined)
  let conditional: string | null = null;
  if (wearing) conditional = `wearing:${wearing}`;
  if (notWearing) {
    // Multi-part not-wearing ("armor:; armor:shield" — no armor AND no
    // shield, the Arid Desert unarmored clause) splits into separate
    // conditional parts; the stacking matcher requires every part active
    // (0.8.163). Single values pass through unchanged.
    const notParts = notWearing.split(';').map(v => v.trim()).filter(Boolean)
      .map(v => `not-wearing:${v}`).join('; ');
    conditional = conditional ? `${conditional}; ${notParts}` : notParts;
  }
  if (condition) conditional = conditional ? `${conditional}; ${condition}` : condition;

  // Map XML bonus type to our TypedBonus type
  // Special handling: "Ability" type in the XML means "take higher of two ability mods"
  // The Level 1 entry adds both Str and Con to Fortitude with type "Ability" —
  // the stacking engine takes only the higher one since they share a type.
  // Data uses both 'type' (lowercase) and 'Type' (uppercase, 8 occurrences)
  const xmlType = type || Type;
  let bonusType = mapBonusType(xmlType);

  // Ability-type bonuses on defenses: take the HIGHER of two ability mods.
  if (xmlType?.toLowerCase() === 'ability') {
    bonusType = 'ability';
  }

  // Plain positive named-stat reference ("+Great Fortitude"): the value above
  // is an EAGER snapshot — later nodes that bump the referenced stat (tier
  // bumps with requires="Paragon/Epic Tier" come after the reference in the
  // data) would be missed. Tag it so resolveDeferredStatRefs can re-read the
  // final value at finalize.
  //
  // Ability-mod values ("+Strength modifier", "+ABILITYMOD(str)") defer the
  // same way, against the synced "<Ability> modifier" stat: the eager read
  // sees mid-walk ability scores — level-up increases and choice bonuses
  // evaluated later never flowed in (a user's Elemental Empowerment paid
  // Str-mod-at-level-1 on a level-30 Genasi: +7 instead of +8). Finalize
  // refreshes the modifier stats (applyAbilityBonuses) right before the
  // deferred pass, so the delta lands on the final score.
  //
  // Scope: positive plain refs, plus plain ability mods TARGETING CONDITIONAL
  // BUCKETS only (name contains ':'). The Level 1 scaffolding defines the
  // "<Ability> modifier" stats and the defenses' Ability components with
  // ability-mod-valued statadds — deferring those creates self-referential
  // feedback (a "Strength modifier" bonus re-read against the very stat it
  // wrote) and double-corrects channels that applyAbilityBonuses /
  // computeDefenses already reconcile. Buckets have no such reconciler —
  // that's where the stale read was user-visible. Negatives keep eager
  // semantics, and HALFMOD/MINONEMOD stay eager (their clamp/halve applies
  // to the source value, so a raw delta would be wrong).
  const ABILITY_MODIFIER_STAT: Record<string, string> = {
    Str: 'Strength modifier', Con: 'Constitution modifier', Dex: 'Dexterity modifier',
    Int: 'Intelligence modifier', Wis: 'Wisdom modifier', Cha: 'Charisma modifier',
  };
  const normalizedTarget = normalizeTypedStatName(normalizeStatName(name), bonusType);
  // Ability-mod deferral targets: conditional buckets (original scope), plus
  // CUSTOM feature stats — a named stat that isn't part of the reconciled
  // channels (defenses, abilities/modifier stats, skills). Dragon Magic's
  // "Sorcerous Power = Strength modifier" evaluated before the racial +2
  // landed, so its arcane:damage rider ran one low forever after (tracker
  // kae4rC3u8OToV7yqBeiK). Reconciled channels stay eager — the golden
  // corpus proves deferring defense targets double-corrects (+1..+4 across
  // six fixtures); defense-targeted eager reads are instead fixed by
  // ordering (ability choices evaluate before other choices in the store).
  const RECONCILED_TARGETS = new Set([
    'AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense',
    'Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma',
    ...Object.values(ABILITY_MODIFIER_STAT),
    'Hit Points', 'Healing Surges', 'Speed', 'Initiative', 'Surge Value',
  ]);
  const isCustomFeatureStat =
    !RECONCILED_TARGETS.has(normalizedTarget)
    && !SKILL_ABILITY_MAP[normalizedTarget]
    && !normalizedTarget.endsWith(' Misc');
  const statRefName =
    value.trim().startsWith('+') && halfPoint !== 'true'
      ? expr.kind === 'stat_ref' ? expr.statName
        : expr.kind === 'ability_mod' && (normalizedTarget.includes(':') || isCustomFeatureStat)
          ? ABILITY_MODIFIER_STAT[expr.ability]
        : undefined
      : undefined;

  // Defense/Initiative ability components ("+ABILITYMOD(x)") are the eager
  // reads the ordering fix above does NOT save: Level 11/21's +1-to-all and
  // any later-evaluated ability source land AFTER Level 1 captured the mod,
  // so every epic character's NADs ran low (tracker
  // m0E7kju47FFxet8uZkc6 — Str 25 paying +6 into Fortitude). Deferral is the
  // wrong tool here (see the double-correct note above); instead tag the
  // bonus with its ability so refreshAbilityModBonuses can rewrite it from
  // FINAL scores at finalize. HALFMOD/MINONEMOD parse to different kinds and
  // deliberately stay eager.
  // Healing Surges is the same idiom one channel over: the Level 1 entry's
  // "+ABILITYMOD(Constitution)" froze surges/day at the pre-paragon Con mod
  // (the L21 odd-scores golden showed 11 where 9 + final Con mod says 12).
  const RECONCILE_ABILITY_TARGETS = new Set([
    'AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense', 'Initiative',
    'Healing Surges',
  ]);
  // A skill's Ability-typed entries are the same eager read: the SkillRules
  // scaffolding's own "+ABILITYMOD(Charisma)" and the substitution idiom
  // (Strong-Arm Tactics' "+Strength modifier" on Intimidate) captured the
  // score at the moment the feat evaluated, before the level 11/21 and epic
  // increases folded in — Frakk30's Intimidate read Str 28's +9 where CB's
  // final Str 30 says +10 (0.8.317 round trip). Positive values only: Oghma's
  // "-ABILITYMOD(Intelligence)" is negated at parse and has no final-score
  // rewrite that keeps its sign.
  const isSkillAbilityEntry = bonusType === 'ability' && !!SKILL_ABILITY_MAP[normalizedTarget]
    && !value.trim().startsWith('-');
  const abilityRefKey =
    expr.kind === 'ability_mod' && (RECONCILE_ABILITY_TARGETS.has(normalizedTarget) || isSkillAbilityEntry)
      ? expr.ability
      : undefined;
  // A SUBTRACTED mod keeps its sign through the finalize rewrite. The
  // Vampire's "2 Healing Surges; -ABILITYMOD(Constitution) Healing Surges"
  // cancels the Level 1 "+ABILITYMOD(Constitution)"; the rewrite set every
  // tagged entry to +mod, so the cancel turned into a second Con mod and a
  // Con 14 vampire had 6 surges instead of 2 (Gt4Cjwz1G5IBGKistBng).
  const abilityRefNegated = !!abilityRefKey && value.trim().startsWith('-');

  // Custom-typed ACCUMULATOR entries keep their own type name: Swordmage
  // Warding writes +1 and +3 both typed "Swordmage Warding", and 4e
  // same-type stacking must read that as 3 (highest), never the sum's 4
  // (tracker GIDrrNSz). mapBonusType coerced unknown names to
  // 'untyped' (= stacks), losing the distinction. Scope: custom feature
  // stats ONLY — reconciled channels and skills keep the mapped semantics
  // the parity corpus is built on.
  if (xmlType && isCustomFeatureStat
    && !(xmlType.toLowerCase() in BONUS_TYPE_MAP)
    && xmlType.toLowerCase() !== 'ability') {
    bonusType = xmlType.toLowerCase() as BonusType;
  }

  return {
    type: 'stat_bonus',
    stat: normalizedTarget,
    bonus: {
      value: numericValue,
      type: bonusType,
      source: sourceName + (xmlType ? ` (${xmlType})` : ''),
      conditional,
      ...(abilityRefKey ? { abilityRef: abilityRefKey } : {}),
      ...(abilityRefNegated ? { abilityRefNegated: true } : {}),
    },
    ...(statRefName ? { statRefName } : {}),
    levelReq: requires ? parseLevelReq(requires) : undefined,
    wearingReq: wearing ?? undefined,
    notWearingReq: notWearing ?? undefined,
  };
}

function parseLevelReq(requires: string): number | undefined {
  const m = requires.match(/^(\d+)\s+level$/i);
  return m ? parseInt(m[1], 10) : undefined;
}
