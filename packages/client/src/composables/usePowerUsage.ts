/**
 * usePowerUsage — VTT power usage system.
 *
 * Takes a saved character build and provides:
 * - Categorized power lists (at-will, encounter, daily, utility)
 * - Computed attack bonuses and damage expressions per power
 * - Roll execution with auto-broadcast
 * - Power usage tracking (encounter/daily used status)
 * - Short/extended rest power refresh
 *
 * This is the "killer feature" — zero manual macro setup required.
 */

import { BULL_RUSH_CARD, GRAB_CARD, OPPORTUNITY_ATTACK_CARD } from '../utils/basicActions.js';
import { IMPLEMENT_TYPES } from './equipmentSlot.js';
import { implementTiebreak } from '../utils/implementTiebreak.js';
import { normalizeBuild } from '../utils/normalizeBuild.js';
import { ref, computed, type Ref } from 'vue';
import type { SavedBuild } from './useSaveLoad.js';
import { parseDiceExpression, type RollResult } from './useDice.js';
import {
  parseDamageLine as parseDamageLineShared,
  parseAttackLine as parseAttackLineShared,
  scaleHitLineForLevel,
  resolveDualAttackType,
  pickDeliveryHalf,
  riderApplies, stackRiders, type StampedRider, type RiderPowerCtx,
} from '@heroic4e/shared';
import { implementTypeFromName, implementTypesNamedBy } from '@heroic4e/shared/rules/attackRiders.js';
import { keyAbilityOverrides, parseKeyAbilityChannels, type PowerInfo, type WeaponContext } from '@heroic4e/shared';
import { applyPowerFieldModifications, type PowerFieldModification } from '@heroic4e/shared/combat/compilePcPower.js';
import { keyAbilitiesForBuild, withKeyAbilities } from '../utils/keyAbilities.js';
import type { AbilityKey as EngineAbilityKey } from '@heroic4e/shared/combat/types.js';
import {
  engineBarPowers, type EngineBarPower, type ItemDailyBudget, type ViewPower,
} from '../components/proving/engineUi.js';
import { MONK_STRIKE_RE, MONK_UNARMED_STRIKE, UNARMED_ATTACK_NAME, UNARMED_DIE, isNonWeaponImplementRow, type HandRowLike } from '../utils/unarmedAttack.js';
import { isProficient } from '../utils/weaponProficient.js';
import { itemPowerVttCard, type CarriedItemPower } from '../utils/itemPowerCards.js';
import { kiFocusAttuned, kiFocusProficient, type KiFocusChoice } from '../utils/kiFocusAttunement.js';
import { powerUsesLeft, pressPowerUse } from '@heroic4e/shared/rules/powerUses.js';
import { refundPowerUse } from '../utils/tablePowerUses.js';
import { carriedWeaponRows, noRequiredWeaponNote, pickRequiredWeapon, weaponRequirementOf } from '../utils/requiredWeapon.js';
import type { StandInPowerView, WeaponStandIn } from '../utils/weaponStandIns.js';
import { featureIdsOfBuild, useWeaponStandIns } from '../utils/weaponStandInsLoad.js';
import { switchedDamageType, type DamageTypeSwitchOption } from '../utils/damageTypeSwitch.js';
import { retypeDamageText, retypeKeywords } from '@heroic4e/shared/rules/powerRules.js';
import { loneStageAttack as readLoneStage } from '../utils/stageAttack.js';

// ── Types ───────────────────────────────────────────────────────

/** Minimal power data needed for the VTT power bar. */
export interface VttPower {
  id: string;
  name: string;
  usage: 'at-will' | 'encounter' | 'daily' | 'utility';
  usageRaw: string | null;
  type: string | null;        // 'Attack', 'Utility', 'Feature'
  level: number | null;
  actionType: string | null;  // 'Standard', 'Move', 'Minor', 'Free', 'Immediate Interrupt', etc.
  attackType: string | null;  // 'Melee', 'Ranged', 'Close', 'Area'
  /** Source-backed per-use range choices. The sheet keeps one card; Hero Setup
   *  exposes each choice while sharing the power's single use. */
  attackTypeOptions?: string[];
  keywords: string[];
  className: string | null;
  displayText: string | null;
  // Parsed from power fields
  target: string | null;
  attackLine: string | null;  // Raw text: "Strength vs. AC"
  hitLine: string | null;     // Raw text: "1[W] + Strength modifier damage"
  missLine: string | null;
  effectLine: string | null;
  triggerLine: string | null;
  specialLine: string | null;
  flavor: string | null;
  // Computed (resolved with actual character stats)
  computedAttackBonus: number | null;
  /** U-FLOW (1103): `computedAttackBonus` as its parts — ability, half level, enhancement, proficiency, the power's
   *  own bonus, each stamped rider by source — so the delve's Target panel can itemise the base term (Session G owed
   *  item). `runtime` marks a rider the seat restores as a runtime modifier (not in the engine's base). */
  attackTerms?: Array<{ label: string; value: number; runtime?: boolean }>;
  computedAttackExpression: string | null; // "1d20+8 vs AC"
  computedDamageExpression: string | null; // "1d10+5"
  targetDefense: string | null;           // "AC", "Fortitude", "Reflex", "Will"
  /** Saved-stamp attack riders already folded into `computedAttackBonus`.
   *  Engine setup removes exactly these terms from its base before restoring
   *  the same riders as runtime predicates, preventing a second application. */
  bakedAttackRiders?: Array<{ riderIndex: number; source: string; value: number; runtimeRestored: boolean }>;
  /** pass69 synergy GAP-6/7/12/13: the same bookkeeping for the DAMAGE roll. `computedDamageExpression` folds
   *  every matching stamped damage rider into its flat term (so the card shows the player the real number), and
   *  Hero Setup restores the very same riders as runtime modifiers — which paid Weapon Focus, Iron Armbands and
   *  Two-Weapon Fighting twice on every power with a literal damage line. Engine setup removes exactly these
   *  terms from the expression it hands the compiler, as it already does for the attack bonus. */
  bakedDamageRiders?: Array<{ riderIndex: number; source: string; value: number; runtimeRestored: boolean }>;
  /** The sheet listed no basic attack; this card was synthesized so charges,
   *  opportunity attacks and "make a basic attack" powers have one (B7). */
  synthesized?: boolean;
  /** 0.8.308: the side the ENGINE compiled this card's Target line to ('ally', 'allyOrSelf', 'enemy',
   *  'creature', 'self', 'object'). The engine is what accepts or refuses the use, so where it has an
   *  answer the targeting surfaces take it instead of re-reading the printed line — which a card that
   *  reached the bar from the engine does not carry at all. Absent on a sheet-only card. */
  targetFilter?: string | null;
  /** Update 1 (S4, the seat): the card came from the ENGINE, not the sheet's power list — an item
   *  power, a consumable on the belt, or the temporary card a granted action put up. Its cost line is
   *  `usageRaw` and its full bar line is `displayText`; the engine owns its legality. */
  engineOnly?: boolean;
  /** 0.8.344: a carried item's power on a play-session bar — the inventory row it belongs to. */
  itemRowId?: string;
  /** 0.8.344: a consumable card's stack size; its uses count down from it (usePowerUsage's consumed counts). */
  itemQuantity?: number;
  /** 0.8.362 (C1KXpVa5): the card's Requirement names a weapon the character does not carry ("You must use this
   *  power with shuriken") — what the card says instead of numbers worked out with the weapon in hand. */
  requiredWeaponNote?: string;
  /** 0.8.362: the carried (or off-hand) weapon a Requirement named, when the card's numbers are that weapon's. */
  requiredWeaponName?: string;
  /** 0.8.369 (zscinBIK): the feature through which the weapon the card is worked out with (`requiredWeaponName` — the
   *  one in hand, or a carried one) meets its Requirement: Versatile Duelist's one-handed heavy blade for "You must be
   *  wielding a light blade". */
  requiredWeaponVia?: string;
  /** 0.8.362 (7FwMjqsL): the damage type the item the attack is made with is switched to (its saved
   *  `damageTypeSwitch`) — the card's keywords and Hit/Miss/Effect lines already say it; the seat retypes the rest. */
  damageTypeSwitched?: string;
  /** 0.8.363 (8bu0EkOA — Roots of Stone): an EFFECT-FIRST card's only attack, printed as the nested block after
   *  its Effect line (utils/stageAttack.ts) and worked out with the same numbers as any attack card. The primary columns
   *  above stay empty for it — the delve's compiler reads the stage itself and decides who makes it — and the campaign
   *  table's own copy of the card takes these lines as its Target / Attack / Hit (`promoteFollowUp`). */
  followUp?: {
    target: string | null;
    attackLine: string;
    hitLine: string | null;
    missLine: string | null;
    effectLine: string | null;
    computedAttackExpression: string | null;
    computedDamageExpression: string | null;
    targetDefense: string | null;
    riders: Array<{ label: string; text: string }>;
  };
  /** 0.8.363: named lines the card prints beside its Target / Attack / Hit (a build's rider under the follow-up attack —
   *  Earthstrength, Wildblood), shown on the table card after the Effect line. */
  extraLines?: Array<{ label: string; text: string }>;
  /** 0.8.363 (rA5d7pgd): the printed Requirement line — "The power Form of Winter's Herald must be active in
   *  order to use this power" folds the card under its parent on the bar (utils/powerFold). */
  requirementLine?: string | null;
}

/**
 * 0.8.363 (8bu0EkOA): the campaign table's card for an effect-first power — the nested attack becomes the card's
 * Target / Attack / Hit / Miss with its worked-out numbers, so the card shows them and offers Roll Attack, and everything
 * downstream (the targeting template, the per-target resolution, the hit's conditions) reads an ordinary attack card. A
 * card with an attack of its own, or with no follow-up, comes back unchanged.
 */
export function promoteFollowUp(p: VttPower): VttPower {
  const fu = p.followUp;
  if (!fu || p.attackLine || p.computedAttackExpression) return p;
  return {
    ...p,
    target: p.target ?? fu.target,
    attackLine: fu.attackLine,
    hitLine: p.hitLine ?? fu.hitLine,
    missLine: p.missLine ?? fu.missLine,
    computedAttackExpression: fu.computedAttackExpression,
    computedDamageExpression: p.computedDamageExpression ?? fu.computedDamageExpression,
    targetDefense: p.targetDefense ?? fu.targetDefense,
    extraLines: [
      ...(fu.effectLine ? [{ label: 'Effect', text: fu.effectLine }] : []),
      ...fu.riders,
      ...(p.extraLines ?? []),
    ],
  };
}

// pass69 finding 6: the type and the field-application helper live in shared (the compiler and its tests read
// them too); re-exported here so every existing import site keeps working.
export { applyPowerFieldModifications, type PowerFieldModification };

const ENLARGED_DRAGON_BREATH: PowerFieldModification = {
  field: 'Attack Type', value: 'Close blast 3 or 5', source: 'ID_FMP_FEAT_287',
};

/** Recover the one reviewed compatibility rule from a saved payload. V3 keeps
 *  its internal id on the feat row; legacy saves kept it in selectedFeatIds. */
export function savedBuildPowerModifications(build: SavedBuild | null): Map<string, PowerFieldModification[]> {
  const row = build as unknown as Record<string, unknown> | null;
  const selected = Array.isArray(row?.selectedFeats) ? row.selectedFeats as Array<Record<string, unknown>> : [];
  const legacy = Array.isArray(row?.selectedFeatIds) ? row.selectedFeatIds as unknown[] : [];
  const hasFeat = selected.some(feat => feat.internalId === ENLARGED_DRAGON_BREATH.source || feat.id === ENLARGED_DRAGON_BREATH.source)
    || legacy.includes(ENLARGED_DRAGON_BREATH.source);
  return hasFeat ? new Map([['dragon breath', [{ ...ENLARGED_DRAGON_BREATH }]]]) : new Map();
}

/** 0.8.349 (qewUw6Zj0nWbsbU5zYrm): the save stamp's `powerUsages` (stores/builder-v3 powerUsageOverrides —
 *  the half-elf's Dilettante power used as an encounter power) as usage modifications, keyed as stamped (the chosen
 *  power's id and name, lowercase). The campaign table reads these; it has no rule bundles of its own. */
export function withStampedPowerUsages(
  mods: Map<string, PowerFieldModification[]>,
  usages: Record<string, string> | null | undefined,
  /** Adept Dilettante's Con/Wis/Cha on the Dilettante pick (stamp `powerAbilities`). */
  abilities?: Record<string, string[]> | null,
): Map<string, PowerFieldModification[]> {
  if (!Object.keys(usages ?? {}).length && !Object.keys(abilities ?? {}).length) return mods;
  const out = new Map(mods);
  for (const [key, usage] of Object.entries(usages ?? {})) {
    if (!usage) continue;
    out.set(key.toLowerCase(), [...(out.get(key.toLowerCase()) ?? []), { field: 'Power Usage', value: usage, usageOverride: true, source: 'stamp' }]);
  }
  for (const [key, list] of Object.entries(abilities ?? {})) {
    if (!Array.isArray(list) || !list.length) continue;
    out.set(key.toLowerCase(), [...(out.get(key.toLowerCase()) ?? []), { field: 'Ability', abilityAlternatives: list, source: 'stamp' }]);
  }
  return out;
}

/** A narrow reader for optional close-area source modifications such as
 *  Enlarged Dragon Breath's "Close blast 3 or 5". Both sizes remain choices;
 *  unrelated fields and non-matching base ranges are left untouched. */
export function optionalCloseAreaAttackType(
  base: string | null | undefined,
  modifications: readonly PowerFieldModification[] | null | undefined,
): { display: string; options: [string, string] } | null {
  const printed = /^(Close\s+(?:blast|burst))\s+(\d+)$/i.exec(base?.trim() ?? '');
  if (!printed) return null;
  for (const mod of modifications ?? []) {
    if (mod.field.trim().toLowerCase() !== 'attack type') continue;
    if (!mod.value) continue;
    const optional = /^(Close\s+(?:blast|burst))\s+(\d+)\s+or\s+(\d+)$/i.exec(mod.value.trim());
    if (!optional || optional[1].toLowerCase() !== printed[1].toLowerCase() || optional[2] !== printed[2]) continue;
    return { display: mod.value.trim(), options: [`${printed[1]} ${optional[2]}`, `${printed[1]} ${optional[3]}`] };
  }
  return null;
}

/** Select one displayed range without changing the power identity used by
 *  encounter/daily bookkeeping. */
export function powerWithAttackTypeChoice(power: VttPower, choice: string): VttPower | null {
  if (!power.attackTypeOptions?.includes(choice)) return null;
  return { ...power, attackType: choice, attackTypeOptions: undefined };
}

/** Update 1 (S4): an engine-only card as the bar renders it. The math columns stay null — the engine
 *  rolls these, and the seat's Target panel reads its preview, not this card's arithmetic. */
function vttPowerFromEngine(b: EngineBarPower): VttPower {
  return {
    id: b.id,
    name: b.name,
    usage: b.group,
    usageRaw: b.usageWord,
    type: b.kind === 'attack' ? 'Attack' : 'Utility',
    level: null,
    actionType: b.action === 'none' ? null : b.action.charAt(0).toUpperCase() + b.action.slice(1),
    attackType: null,
    keywords: [...b.keywords],
    className: null,
    displayText: b.label,
    // 0.8.308 (m7DIroNMb1ex0zydnwWd): the engine's compiled Target line, not null. A bar card
    // with no line at all reads as "enemies, never yourself" everywhere the printed line is re-parsed —
    // the close-burst chip row among them, which then offers the caster no chip for its own heal.
    target: b.targetText,
    attackLine: null,
    hitLine: null,
    missLine: null,
    effectLine: null,
    triggerLine: null,
    specialLine: b.granted && b.clockLabel ? `Lasts ${b.clockLabel}.` : null,
    targetFilter: b.targetFilter,
    flavor: null,
    computedAttackBonus: null,
    computedAttackExpression: null,
    computedDamageExpression: null,
    targetDefense: null,
    engineOnly: true,
  };
}

export interface PowerUseResult {
  power: VttPower;
  attackRoll: RollResult | null;
  damageRoll: RollResult | null;
  isCritical: boolean;
  isFumble: boolean;
}

// ── Ability score helpers ────────────────────────────────────────

type AbilityKey = 'Str' | 'Con' | 'Dex' | 'Int' | 'Wis' | 'Cha';

// ── Synthesized basic attacks (B7) ──────────────────────────

/** The PHB basic attacks as cards, for sheets that list neither.
 *  0.8.353 (B-HBW3, B-HBW2's "synthesized on the copied druid"): EVERY saved character lists neither — the stamp's
 *  `grantedPowers` has left out the ID_INTERNAL_ basic attacks since 0.8.203 (stores/builder-v3 cachedStatsSnapshot),
 *  so a fresh save, a copy and a run clone all get these cards, and "re-save in the builder to get the real card" was
 *  advice that could never work. The text is now the compendium card's own (ID_INTERNAL_POWER_MELEE/RANGED_BASIC_ATTACK
 *  on prod), 21st-level 2[W] included — the quick math reads that line (scaleHitLineForLevel), so an epic hero's basic
 *  attack rolls 2[W] where it rolled 1[W]. */
const SYNTH_MBA: Record<string, string> = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon',
  _AttackTypeDetail: 'Melee weapon', Keywords: 'Weapon', Target: 'One creature',
  Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.\rIncrease damage to 2[W] + Strength modifier damage at 21st level.',
  _DisplayText: 'Basic Attack · the PHB card',
};
const SYNTH_RBA: Record<string, string> = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged weapon',
  _AttackTypeDetail: 'Ranged weapon', Keywords: 'Weapon', Target: 'One creature',
  Attack: 'Dexterity vs. AC', Hit: '1[W] + Dexterity modifier damage.\rIncrease damage to 2[W] + Dexterity modifier damage at 21st level.',
  _DisplayText: 'Basic Attack · the PHB card',
};

/** 0.8.365 (c7XKR4Cp): the compendium's own Bull Rush Attack and Grab Attack cards, printed text — kept in
 *  utils/basicActions (0.8.366: a monster's Basic Actions read the same cards). */
const SYNTH_BULL_RUSH: Record<string, string> = BULL_RUSH_CARD;
const SYNTH_GRAB: Record<string, string> = GRAB_CARD;
/** The compendium's Opportunity Attack card (ID_INTERNAL_POWER_OPPORTUNITY_ATTACK), printed text. Its effect is a melee
 *  basic attack, so its card carries the melee basic attack's attack and damage as worked out for this character. */
export function opportunityAttackFrom(mba: VttPower): VttPower {
  return {
    ...mba,
    id: 'synth-oa',
    name: 'Opportunity Attack',
    actionType: 'Opportunity Action',
    target: 'The triggering enemy',
    triggerLine: OPPORTUNITY_ATTACK_CARD.Trigger,
    effectLine: OPPORTUNITY_ATTACK_CARD.Effect,
    flavor: 'Your foe drops its guard for a moment, and you exploit the opportunity.',
    synthesized: true,
  };
}

function isThrownWeaponName(name: string | null): boolean {
  return !!name && /javelin|spear|dagger|handaxe|throwing hammer|dart|shuriken/i.test(name);
}

const ABILITY_NAMES: Record<string, AbilityKey> = {
  'strength': 'Str', 'str': 'Str',
  'constitution': 'Con', 'con': 'Con',
  'dexterity': 'Dex', 'dex': 'Dex',
  'intelligence': 'Int', 'int': 'Int',
  'wisdom': 'Wis', 'wis': 'Wis',
  'charisma': 'Cha', 'cha': 'Cha',
};

function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

function resolveAbilityKey(text: string): AbilityKey | null {
  return ABILITY_NAMES[text.toLowerCase().trim()] ?? null;
}

// ── Attack line parser ──────────────────────────────────────────
// Printed melee/ranged qualifications constrain the ability choice to this
// attack's mode. Unqualified alternatives still use the highest score.

interface ParsedAttackLine {
  ability: AbilityKey | null;
  extraBonus: number;
  defense: string;
}

function parseAttackLine(text: string, scores: Record<AbilityKey, number>, mode: string | null, level?: number | null): ParsedAttackLine | null {
  if (!text) return null;
  // Select only an explicitly qualified clause; never infer qualifications
  // for an unqualified OR. Parse the selected clause intact, including +N.
  // 0.8.308 (KI4VtD68HF2HpDpJfIJP): the printed alternation is read by the SHARED
  // picker — the same one the engine compiler uses — so both surfaces agree on which half a bow
  // ranger is swinging, including the "(melee; main weapon and off-hand weapon)" spelling.
  if (mode === 'melee' || mode === 'ranged') {
    const half = pickDeliveryHalf(text, mode);
    if (half && half !== text) {
      const picked = parseAttackLineShared(half, level);
      if (picked) {
        let only: AbilityKey | null = null;
        for (const short of picked.abilities) {
          const key = resolveAbilityKey(short);
          if (!key) continue;
          if (!only || (scores[key] ?? 10) > (scores[only] ?? 10)) only = key;
        }
        return { ability: only, extraBonus: picked.inlineBonus, defense: picked.defense };
      }
    }
  }
  const qualified = [...text.matchAll(/((?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)(?:\s*[+-]\s*\d+)?\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)\s*\((melee|ranged)\b[^)]*\))/gi)]
    .map(m => ({ line: m[1], mode: m[2].toLowerCase() }));
  // Wolf Howl Strike prints a shared defense after the alternatives:
  // "Strength (melee) or Dexterity (ranged) vs. AC".
  const sharedDefense = text.match(/\bvs\.?\s+(AC|Fortitude|Reflex|Will)\b/i)?.[1];
  if (sharedDefense) {
    for (const m of text.matchAll(/((?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)(?:\s*[+-]\s*\d+)?)\s*\((melee|ranged)\b[^)]*\)/gi)) {
      qualified.push({ line: `${m[1]} vs. ${sharedDefense}`, mode: m[2].toLowerCase() });
    }
  }
  const selected = (mode === 'melee' || mode === 'ranged')
    ? qualified.filter(clause => clause.mode === mode).map(clause => clause.line).join(' or ')
    : '';
  const parsed = parseAttackLineShared(selected || text, level);
  if (!parsed) return null;
  let best: AbilityKey | null = null;
  for (const short of parsed.abilities) {
    const key = resolveAbilityKey(short);
    if (!key) continue;
    if (!best || (scores[key] ?? 10) > (scores[best] ?? 10)) best = key;
  }
  return { ability: best, extraBonus: parsed.inlineBonus, defense: parsed.defense };
}

// ── Damage expression parser ────────────────────────────────────
// Delegates to the shared powerMath parser (the one the sheet's workups
// and the unit suite exercise) and renders its structured result as a
// rollable expression. The old local string-mangler had two live bugs:
// 2[W] doubled the count ("22d8") and "Level 21:" scaling lines leaked
// into the roll.

function parseDamageLine(
  text: string,
  scores: Record<AbilityKey, number>,
  weaponDice: string,
  enhancement = 0,
  /** Stamped-rider damage total for THIS power (Wave 5 ENG-2). */
  riderBonus = 0,
  /** The attack roll's ability pick — either-or damage lines follow it
   *  (printed rule: same ability for attack and damage). */
  attackAbility: AbilityKey | null = null,
  /** The delivery the wielded weapon resolved this dual-mode card to, when it is one. */
  mode: string | null = null,
): string | null {
  // 0.8.308 (KI4VtD68HF2HpDpJfIJP — Two-Fanged Strike "might be using my strength
  // despite having a bow equipped"): a dual-delivery HIT line is collapsed to the half in play by the
  // same shared picker the engine compiler uses. The narrow rewrite below only ever matched the
  // "Strength (melee) or Dexterity (ranged) modifier" shape (Wolf Howl Strike), NOT the far commoner
  // "1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged)" (36 cards:
  // Careful Attack, Evasive Strike, Arterial Strike …) — those lines reached the shared damage parser
  // whole, and it stopped at the first expression, so a bow ranger's card showed and rolled STRENGTH.
  // Twin Strike was unaffected because its hit line carries no ability modifier at all, which is
  // exactly the difference the reporter noticed between the two cards.
  const delivered = (mode === 'melee' || mode === 'ranged') ? pickDeliveryHalf(text, mode) : text;
  // The shared damage parser expects an unqualified ability OR group.
  // Preserve that group so pickFromGroup follows this attack's selected
  // ability for "Strength (melee) or Dexterity (ranged) modifier".
  const damageText = delivered.replace(
    /((?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma))\s*\((?:melee|ranged)\b[^)]*\)\s+or\s+((?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma))\s*\((?:melee|ranged)\b[^)]*\)\s+modifier/gi,
    '$1 or $2 modifier',
  );
  const parsed = parseDamageLineShared(damageText);
  if (!parsed) return null;

  const parts: string[] = [];
  if (parsed.wCount) {
    // 0.8.330: N[W] is N times the weapon's WHOLE die — a maul's (2d6) 2[W] is 4d6, as the sheet's workup and the
    // engine's own [W] roll count it. This line kept the weapon's count and swapped in N, so every two-die weapon
    // (maul, heavy flail, mordenkrad 2d6; falchion, glaive, scythe, spiked chain 2d4) rolled half its dice on
    // 2[W] and up in the delve.
    const die = /^(\d*)d(\d+)$/i.exec(weaponDice.trim());
    parts.push(die ? `${parsed.wCount * parseInt(die[1] || '1', 10)}d${die[2]}`
      : parsed.wCount === 1 ? weaponDice : `${parsed.wCount}${weaponDice.replace(/^\d+/, '')}`);
  }
  if (parsed.flatDice) parts.push(parsed.flatDice);
  parts.push(...parsed.extraDice); // "1[W] + 1d8 + …" — the +1d8 rolls too
  // No dice — nothing to roll, unless the roll IS the modifier ("Wisdom
  // modifier radiant damage", Grasping Shards below 21st level): then the
  // expression is the flat number itself.
  if (parts.length === 0 && !parsed.abilityHead) return null;

  const cap = (s: string): AbilityKey => (s.charAt(0).toUpperCase() + s.slice(1)) as AbilityKey;
  // ONE ability per either-or group, groups add (ENG-6: "Charisma or
  // Constitution modifier" summed both here while the sheet picked one;
  // group-aware now on both surfaces, byte-agreeing with the workup).
  const groups = parsed.abilityGroups.length > 0
    ? parsed.abilityGroups
    : parsed.abilities.map(a => [a]);
  const pickFromGroup = (group: string[]): string => {
    if (attackAbility) {
      const match = group.find(a => cap(a) === attackAbility);
      if (match) return match;
    }
    let best = group[0];
    for (const a of group) {
      if ((scores[cap(a)] ?? 10) > (scores[cap(best)] ?? 10)) best = a;
    }
    return best;
  };
  const flat = groups.reduce((sum, g) => sum + abilityMod(scores[cap(pickFromGroup(g))] ?? 10), 0)
    + parsed.flatBonus
    // Enhancement applies to the damage roll of the ATTACK (weapon or
    // implement — the caller passes 0 for non-attack utility lines, so
    // flat-dice implement attacks stop losing their staff's bonus).
    + enhancement
    + riderBonus;

  let expr = parts.join('+');
  if (!expr) return String(Math.max(0, flat));
  if (flat > 0) expr += `+${flat}`;
  else if (flat < 0) expr += `${flat}`;
  return expr;
}

// ── Weapon dice lookup ──────────────────────────────────────────
// Common 4e weapon dice (simplified — covers most cases)

const WEAPON_DICE: Record<string, string> = {
  'dagger': '1d4', 'club': '1d6', 'mace': '1d8', 'morningstar': '1d10',
  'longsword': '1d8', 'broadsword': '1d10', 'greatsword': '1d10',
  'bastard sword': '1d10', 'falchion': '2d4', 'greataxe': '1d12',
  'battleaxe': '1d10', 'handaxe': '1d6', 'warhammer': '1d10',
  'flail': '1d10', 'heavy flail': '2d6', 'halberd': '1d10',
  'glaive': '2d4', 'spear': '1d8', 'javelin': '1d6',
  'longbow': '1d10', 'shortbow': '1d8', 'crossbow': '1d8',
  'sling': '1d6', 'rapier': '1d8', 'scimitar': '1d8',
  'short sword': '1d6', 'quarterstaff': '1d8',
  // SB2: a staff implement is also a quarterstaff (PHB p. 209) — "Staff of Storms +2" rolls 1d8 for a weapon
  // power instead of the unarmed default (a user's report). The longest key wins, so a Quarterstaff stays one.
  'staff': '1d8',
  'implement': '0', 'unarmed': '1d4',
  // 0.8.318: the monk's own unarmed weapon (1d8, +3) — "unarmed" alone read it as the generic 1d4 fist.
  'monk unarmed strike': '1d8',
  // Superior + missing military weapons (launch-day report: a greatbow
  // rolled the 1d8 default — the table simply didn't know it).
  'greatbow': '1d12', 'superior crossbow': '1d10', 'hand crossbow': '1d6',
  'repeating crossbow': '1d8', 'fullblade': '1d12', 'execution axe': '1d12',
  'mordenkrad': '2d6', 'craghammer': '1d10', 'waraxe': '1d12',
  'greatspear': '1d10', 'longspear': '1d10', 'tratnyr': '1d8',
  'trident': '1d8', 'war pick': '1d8', 'maul': '2d6', 'pike': '1d10',
  'kukri': '1d6', 'katar': '1d6', 'khopesh': '1d8', 'scythe': '2d4',
  'sickle': '1d6', 'spiked chain': '2d4', 'whip': '1d4',
  'double sword': '1d6', 'double axe': '1d10', 'spiked gauntlet': '1d6',
  'parrying dagger': '1d4', 'triple-headed flail': '1d10',
  // 0.8.319 (JHJZx3oLKbH6ALC9KO4W): the other Adventurer's Vault double weapons, as the compendium prints
  // them. The urgrosh was not in the table and rolled the 1d8 default (its axe head is a d12); a double flail and a
  // double scimitar matched "flail" (1d10) and "scimitar" (1d8). The longest key wins, so these outrank those.
  'urgrosh': '1d12', 'double flail': '1d8', 'double scimitar': '1d6',
  // 0.8.362 (C1KXpVa5): the shuriken a power's Requirement names (superior, 1d4, +3) — the table reads only the
  // held cards, so a carried shuriken is priced by name.
  'shuriken': '1d4',
};

/** Weapons with a +3 proficiency bonus — straight from the compendium's
 *  base-weapon data (everything else recognized is +2). */
const WEAPON_PROF_3 = new Set([
  'bastard sword', 'dagger', 'double sword', 'falchion', 'fullblade',
  'greatspear', 'greatsword', 'katar', 'longsword', 'rapier',
  'short sword', 'spiked chain', 'superior crossbow',
  'triple-headed flail', 'whip', 'monk unarmed strike', 'shuriken',
]);

/** The dice-table KEY matched inside a weapon name, or null. Longest key
 *  CONTAINED in the name — survives enchanted names ("Feyslaughter
 *  Greatbow +2") where the old anchored regex bailed to the default. */
function weaponKeyLookup(weaponName: string | null): string | null {
  if (!weaponName) return null;
  const lower = weaponName.toLowerCase().replace(/^\+\d+\s+/, '');
  let best: string | null = null;
  for (const key of Object.keys(WEAPON_DICE)) {
    if (lower.includes(key) && (!best || key.length > best.length)) best = key;
  }
  return best;
}

/** The die for a recognized weapon name, or null when the table has no
 *  idea — callers that need a fallback use guessWeaponDice. */
function weaponDieLookup(weaponName: string | null): string | null {
  const key = weaponKeyLookup(weaponName);
  return key ? WEAPON_DICE[key] : null;
}

/** Real proficiency bonus for a recognized weapon (compendium data),
 *  0 when unknown or an implement. */
function weaponProfLookup(weaponName: string | null): number {
  const key = weaponKeyLookup(weaponName);
  if (!key || WEAPON_DICE[key] === '0') return 0;
  return WEAPON_PROF_3.has(key) ? 3 : 2;
}

/** Projectile weapon by NAME key (bows/crossbows/slings) — drives a
 *  dual-mode power ("Melee or Ranged weapon", Twin Strike) into its
 *  ranged form so ranged-scoped stamp riders apply (Bracers of Archery,
 *  Prime Shot in the delve — 2026-09-01). */
function isProjectileWeaponName(weaponName: string | null): boolean {
  const key = weaponKeyLookup(weaponName);
  return !!key && (key.includes('bow') || key === 'sling');
}

function guessWeaponDice(weaponName: string | null): string {
  return weaponDieLookup(weaponName) ?? '1d8';
}

function guessEnhancementBonus(weaponName: string | null): number {
  if (!weaponName) return 0;
  const match = weaponName.match(/^\+(\d)/);
  return match ? parseInt(match[1], 10) : 0;
}

// ── Composable ──────────────────────────────────────────────────

/** Implement types a row declares by equivalence ("Instrument",
 *  "Rod, Staff, Wand", "Holy Symbol(Avandra)" — deity scoping dropped). */
function equivTypes(value: unknown): string[] {
  return String(value ?? '').split(',')
    .map(x => x.trim().replace(/\(.+\)$/, '').trim().toLowerCase())
    .filter(Boolean);
}

/** Every identity a weapliment declaration can be scoped to, by internal id:
 *  the character's class, its hybrid halves and any other resolved choice,
 *  its paragon path and epic destiny. Mirrors `implementScopeMatches` in the
 *  interpreter, which matches the same value grammar by name. */
function implementScopeIds(build: unknown): Set<string> {
  const p = (build ?? {}) as Record<string, unknown>;
  const ids = new Set<string>();
  for (const key of ['classInternalId', 'hybridClassInternalId', 'paragonPathInternalId', 'epicDestinyInternalId']) {
    const v = p[key];
    if (typeof v === 'string' && v) ids.add(v);
  }
  const choices = (p.resolvedChoices as Record<string, unknown> | undefined) ?? {};
  // A hybrid's two halves are stored ONLY as `Hybrid Class:<source>:<n>`
  // choices, and each holds the HALF's id ("ID_FMP_HYBRID_CLASS_441"), never
  // the base class's — so `classInternalId` is the generic
  // ID_INTERNAL_CLASS_HYBRID and a marker naming the base class alone matches
  // nothing. Both halves are collected explicitly, in slot order, so a
  // Bard|Warlord hybrid's songblade binds against the base+halves value the
  // equipment-details service writes. (The generic sweep below also admits
  // them today; naming them keeps that true if the sweep is ever narrowed.)
  for (const key of Object.keys(choices).filter(k => k.startsWith('Hybrid Class:')).sort()) {
    const v = choices[key];
    if (typeof v === 'string' && v) ids.add(v);
  }
  for (const v of Object.values(choices)) {
    if (typeof v === 'string' && /^ID_[A-Z0-9_.-]+$/.test(v)) ids.add(v);
  }
  // …and the other direction: the 205 hand-authored `_ImplementForPower` /
  // `_ImplementForClass` rows name the BASE class alone ("ID_FMP_CLASS_104"),
  // with no hybrid id and usually no `(Name)` segment either, so a Bard|Warlord
  // hybrid matched none of them while the same character's builder math did.
  // `hybridBaseClassIds` is the corpus's own `_BaseClass` on each Hybrid Class
  // row (Hybrid Bard → Bard), supplied by whichever caller loaded the halves'
  // entries; absent, this adds nothing and the id sweep above stands alone.
  const bases = (p.hybridBaseClassIds ?? null) as Record<string, unknown> | null;
  if (bases && typeof bases === 'object') {
    for (const id of [...ids]) {
      const base = bases[id];
      if (typeof base === 'string' && base) ids.add(base);
    }
  }
  return ids;
}

/**
 * Does this item's OWN rules declare it usable as an implement by this
 * character? `_ImplementForPower` / `_ImplementForClass` is the corpus's
 * marker for a weapliment (154 + 51 authored rows; the equipment-details
 * service derives the same node from a row's free-text Property). The value
 * scopes the entitlement to a class — a fighter holding a songblade gains
 * nothing — and an EMPTY value is an unscoped declaration.
 */
/** The build's class NAMES, lowercased, for the `_ImplementForClass` rows that name a class by word rather than by
 *  id. 0.8.333 (Nr9pffPeYKjXqsOTjTzt — Vultryx's Alfsair Spear +3 in the delve): the compendium's own
 *  rule on the spear is `_ImplementForClass = "Druid,Shaman"`, no id in it, and the id-only matcher below never
 *  admitted the spear as a candidate — with nothing in the implement slot, no implement bound at all and every
 *  druid attack rolled at +0 (the Gear step's star reads the marker without judging its value, so the star showed).
 *  The name comes from the character record (`className`), attached by the seat and the table; a hybrid's
 *  "Hybrid Druid" also answers to "Druid". Absent, this adds nothing and the id match stands alone. */
function implementScopeNames(build: unknown): Set<string> {
  const p = (build ?? {}) as Record<string, unknown>;
  const out = new Set<string>();
  const add = (v: unknown): void => {
    if (typeof v !== 'string') return;
    for (const part of v.split(/[|/,]/)) {
      const name = part.trim().toLowerCase();
      if (!name) continue;
      out.add(name);
      const base = name.replace(/^hybrid\s+/, '');
      if (base !== name) out.add(base);
    }
  };
  add(p.className);
  if (Array.isArray(p.classNames)) for (const v of p.classNames) add(v);
  return out;
}

function declaresImplementFor(nodes: unknown, ids: ReadonlySet<string>, names: ReadonlySet<string> = new Set()): boolean {
  if (!Array.isArray(nodes)) return false;
  for (const n of nodes as Array<{ tag?: string; attrs?: Record<string, string> }>) {
    if (n?.tag !== 'modify') continue;
    const field = String(n.attrs?.['Field'] ?? n.attrs?.['field'] ?? '').trim();
    if (field !== '_ImplementForPower' && field !== '_ImplementForClass') continue;
    const value = String(n.attrs?.['value'] ?? '').trim();
    if (!value) return true;
    for (const seg of value.split(',')) {
      const id = /ID_[A-Z0-9_.-]+/.exec(seg)?.[0];
      if (id) { if (ids.has(id)) return true; continue; }
      // No id in the segment: the row names the class by word ("Druid", "Shaman (PH2)").
      const word = seg.replace(/\([^)]*\)/g, '').trim().toLowerCase();
      if (field === '_ImplementForClass' && word && names.has(word)) return true;
    }
  }
  return false;
}

/** Saved, actually held implement selection. Missing proficiency stamp retains only the
 * explicitly equipped legacy implement slot and the item's OWN weapliment declaration;
 * it never guesses class/feat entitlements. */
export function selectHeldImplement(build: unknown, proficiencies?: string[], implementInternalId?: string | null) {
  const equipment = normalizeBuild(build)?.equipment ?? [];
  const raw = (build as { selectedEquipment?: Array<Record<string, unknown>> } | null)?.selectedEquipment;
  // The entitlement can live on the CHARACTER rather than on the item — a
  // Shaman's Totem Blade, an Artificer's Bow Caster, a Wizard's Eladrin Sword
  // Wizardry. Reading those means walking the whole grant graph, which no
  // surface here does, so the builder resolves it and states the conclusion
  // in the stamp; the delve seat re-derives that stamp live. Absent (a save
  // written before the stamp carried it), this adds nothing.
  const granted = typeof implementInternalId === 'string' && implementInternalId ? implementInternalId : null;
  const known = proficiencies === undefined ? null : new Set(proficiencies.flatMap(p => {
    const m = /^Implement\s+Proficiency\s*\(\s*([^)]+?)\s*\)$/i.exec(p.trim());
    if (!m) return [];
    // The class prints its implement proficiencies in the PLURAL ("Ki Focuses", "Staves", "Holy Symbols") and
    // the item rows carry the singular ("Ki Focus"): a monk's ki focus in the implement slot never matched and
    // the off-hand shuriken was taken as the implement instead (84Qdc78xWhxzCF49WJdK). Both spellings.
    const t = m[1].trim().toLowerCase();
    const forms = [t, t === 'ki focuses' ? 'ki focus' : t === 'staves' ? 'staff' : t];
    if (t.endsWith('s')) forms.push(t.slice(0, -1));   // orbs, wands, tomes, holy symbols
    if (t.endsWith('es')) forms.push(t.slice(0, -2));  // ki focuses (the explicit form above wins either way)
    return [...new Set(forms)];
  }));
  const scope = implementScopeIds(build);
  const scopeNames = implementScopeNames(build);
  const order = ['implement', 'mainHand', 'offHand', 'weapon'];
  return equipment.filter(item => {
    if (!order.includes(item.equippedSlot ?? '')) return false;
    const row = Array.isArray(raw) ? raw.find(r => r.id === item.id) : undefined;
    const ench = (row?.enchantment ?? null) as Record<string, unknown> | null;
    // A weapliment composed on a base weapon ("Longsword" + "Harsh Songblade
    // +2") keeps only the enchantment's rawRules, so the declaration has to be
    // read from BOTH halves of the composed item (tracker JHhqTb2p83JS511SnInX:
    // every bard attack power lost the blade's +N because nothing did).
    const declared = declaresImplementFor(row?.rawRules, scope, scopeNames) || declaresImplementFor(ench?.rawRules, scope, scopeNames)
      // …or the character's own features made THIS row the implement.
      || (!!granted && String(row?.internalId ?? '') === granted);
    if (declared) return true;
    if (known === null) return item.equippedSlot === 'implement';
    const type = String(row?.magicItemType ?? row?.implementGroup ?? '').trim().toLowerCase();
    const groups = String(row?.weaponGroup ?? item.weaponGroup ?? '').split(',').map(x => x.trim().toLowerCase());
    // Explicit implement proficiencies may name weapon groups (Swordmage blades) or a weapon.
    // Ordinary Weapon Proficiency never enters `known`.
    const types = [
      ...(IMPLEMENT_TYPES.has(type) ? [type] : []),
      // `_ImplementEquiv` typing ("Instrument" on the Songbow family) is the
      // item saying WHICH implement it counts as — a bard's Implement
      // Proficiency (Instrument) matches it; nothing read it before.
      ...equivTypes(row?.implementEquiv), ...equivTypes(ench?.implementEquiv),
      ...groups, item.name.trim().toLowerCase(),
    ];
    if (types.some(t => known.has(t))) return true;
    // 0.8.290 (NNIxfsJAhYQLJFu0l0bo): a SUPERIOR implement is named "<property> <implement>" —
    // "Accurate dagger", "Forceful staff", "Crystal orb" — and its row carries the base's weapon group ("Light
    // Blade"), not an implement group, so a sorcerer proficient with daggers held one that nothing bound: every
    // implement card rolled without its +3 and its Accurate +1 (sheet +14, delve +10). The implement WORD inside
    // the name is the match; a Weapon Proficiency never enters `known`, so a fighter's dagger stays a weapon.
    const name = item.name.trim().toLowerCase();
    return [...known].some(k => k.length > 2 && (' ' + name + ' ').includes(' ' + k + ' '));
  }).sort((a, b) => {
    // 0.8.332 (5q7iSrscb83CUyYVhOXR — Vultryx's Alfsair Spear +3 beside a mundane quarterstaff in the
    // implement slot): the Gear step's star (`attackImplement`) is the player's own pick of which implement delivers an
    // attack, and the sheet's power math honoured it while this resolver — the sheet pages' and the delve seat's —
    // took the implement slot first and never looked. The pick wins; then the implement slot; then the hands.
    const pick = (it: typeof a): number => (Array.isArray(raw) && raw.find(r => r.id === it.id)?.attackImplement ? 0 : 1);
    // 0.8.353 (B-RULES4, owed from B-RULES3 item 2): with no star, the same order the sheet's power math takes
    // (usePowerMath implItem): a superior implement, then a magic one before a mundane gear implement (Wand Implement,
    // Holy Symbol… — RC "Implements": it adds nothing), each by slot. Before, a mundane wand in the implement slot beat a
    // magic rod in hand here while the sheet used the rod: the seat rolled +0 where the sheet showed +1.
    const rowOf = (it: typeof a) => (Array.isArray(raw) ? raw.find(r => r.id === it.id) : undefined) ?? (it as unknown as Record<string, unknown>);
    return (pick(a) - pick(b)) || (implementTiebreak(rowOf(a)) - implementTiebreak(rowOf(b)))
      || (order.indexOf(a.equippedSlot!) - order.indexOf(b.equippedSlot!));
  })[0] ?? null;
}

export function usePowerUsage(
  build: Ref<SavedBuild | null>,
  /** Pre-fetched power details (id → fields map). If not available, falls back to name-only display. */
  powerDetails: Ref<Map<string, { fields: Record<string, string>; flavor?: string }>>,
  /** Final ability scores (racial mods included), e.g. from cachedStats. Overrides payload-derived scores. */
  finalAbilities?: Ref<Record<string, number> | undefined>,
  /** Feature/trait-granted powers (cachedStats.grantedPowers) — racial
   *  powers, cantrips etc. never appear in the payload's power picks. */
  grantedPowers?: Ref<Array<{ id: string; name: string }> | undefined>,
  /** Wave 5 stamp: attack/damage riders resolved at save time
   *  (cachedStats.attackRiders) + the inherent-bonus campaign option
   *  (cachedStats.inherentEnhancement — max()ed against the weapon's own
   *  enhancement, never added). Absent on pre-stamp saves. */
  stamp?: Ref<{ attackRiders?: StampedRider[]; inherentEnhancement?: number; proficiencies?: string[]; implementInternalId?: string;
    /** 0.8.318: the die an empty hand rolls when it is not 1d4 (cachedStats.unarmedDie; utils/unarmedAttack.ts). */
    unarmedDie?: string;
    /** 0.8.345: the sheet's ":key ability" channels (Attack Finesse, Melee Training), raw — the basic
     *  attack cards roll the ability the sheet rolls (cachedStats.keyAbilityChannels; basicKeyAbilityFields). */
    keyAbilityChannels?: Array<{ key: string; value: string; sourceName: string; wieldedItemName?: string | null }> } | undefined>,
  /** Update 1 (S4, the seat): the delve's own bar. Every power the ENGINE carries that this sheet's
   *  list lacks joins the bar — item powers with their usage word, consumables with their charges, the
   *  cards a granted action put up with their clock. Absent outside a delve. */
  engineBar?: Ref<{ powers: ViewPower[]; itemDailies?: ItemDailyBudget | null } | undefined>,
  /** Builder/source modifications keyed by lowercase power name. */
  powerModifications?: Ref<Map<string, PowerFieldModification[]> | undefined>,
  /** 0.8.319 (JHJZx3oLKbH6ALC9KO4W): the equipped items' own printed "Damage" by item name (the delve
   *  seat reads the cards). Preferred over the name table, which is the fallback for a card that did not load. */
  itemDice?: Ref<Record<string, string> | undefined>,
  /** 0.8.342 (a user's pact weapon): the equipped weapons' own printed proficiency bonus by item name, 0 where the
   *  build is not proficient (the delve seat reads the cards). Read only for a weapon the name table does not know —
   *  "Blade of Annihilation" is the Infernal Pact Weapon, +2 — where the table answered 0. */
  itemProficiency?: Ref<Record<string, number> | undefined>,
  /** 0.8.344 (mdZNdqj2NjsJTxJgqZjG): the carried items' limited-use powers (utils/itemPowerCards). Outside
   *  a delve they join the bar as item cards; a delve's engine bar already carries its own. */
  itemPowers?: Ref<CarriedItemPower[] | undefined>,
  /** 0.8.351 (V-CTABLE): uses per encounter by card id where a card has more than one (utils/tablePowerUses). A card
   *  absent here has one use, exactly as before. */
  usesMax?: Readonly<Ref<Record<string, number> | undefined>>,
  /** 0.8.362 (C1KXpVa5): what the items' own cards print, by item name (utils/weaponCardMaps): a weapon's groups
   *  (a row the .dnd4e import saved without its group is still known as a light blade for a power that requires one) and
   *  a magic item's Enhancement line (an imported ki focus saved with no number still lends its +N). */
  itemCardFacts?: Ref<{ itemGroups?: Record<string, string[]>; itemEnhancement?: Record<string, number> } | undefined>,
  /** 0.8.363 (8bu0EkOA): the campaign table's bar — an effect-first card's nested attack is its Target / Attack / Hit
   *  (`promoteFollowUp`). The delve's seat (proving/heroSetup) leaves this off: its compiler reads the stage itself. */
  opts?: { promoteFollowUp?: boolean;
    /** 0.8.365 (c7XKR4Cp): the campaign table's bar holds every basic attack a creature has by the rules (the
     *  ranged basic attack with a ranged or thrown weapon held or carried, bull rush, grab, opportunity attack). Read
     *  live (a delve's seat on the same page leaves them to the engine). The delve's hero setup leaves this off. */
    allBasicActions?: () => boolean;
    /** 0.8.369 (zscinBIK): the character's weapon stand-ins (utils/weaponStandIns.ts) when the caller already read them
     *  (the delve's seat holds the features' texts). Absent: read here from the build's feats and chosen features. */
    weaponStandIns?: () => readonly WeaponStandIn[] | null | undefined },
) {
  const usedPowers = ref<Set<string>>(new Set());
  /** 0.8.351 (V-CTABLE): uses spent of a card that has more than one (the live doc's `powerUsesSpent`, the sheet's
   *  model — shared/rules/powerUses). A card reads used only when its last use goes. */
  const usesSpent = ref<Record<string, number>>({});
  const maxUsesOf = (powerId: string): number => Math.max(1, usesMax?.value?.[powerId] ?? 1);
  /** 0.8.344: uses of each consumable card this session (`consumed:<row>` → count). A stack counts down; a card is
   *  used once the stack is spent. A drunk potion stays drunk through rests. */
  const consumedCounts = ref<Map<string, number>>(new Map());
  const weaponProficiencyOf = (name: string | null): number =>
    weaponKeyLookup(name) || !name ? weaponProfLookup(name) : (itemProficiency?.value?.[name] ?? 0);

  // ── Resolve ability scores from build ────────────────────

  const scores = computed((): Record<AbilityKey, number> => {
    const fallback = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };

    // Best source: final abilities cached by the builder at save time.
    const cached = finalAbilities?.value;
    if (cached && Object.keys(cached).length > 0) {
      return { ...fallback, ...cached } as Record<AbilityKey, number>;
    }

    // Fallback: base scores from any payload generation (racial mods missing).
    const n = normalizeBuild(build.value);
    if (!n?.baseAbilities) return fallback;
    const result: Record<string, number> = { ...fallback, ...n.baseAbilities };

    // v1 level boosts (v3 bakes boosts into resolvedChoices, not readable here)
    const boosts = (build.value as Record<string, unknown> | null)
      ?.levelBoostChoices as Record<string, string[]> | undefined;
    for (const abilities of Object.values(boosts ?? {})) {
      for (const ab of abilities) {
        result[ab] = (result[ab] ?? 10) + 1;
      }
    }
    return result as Record<AbilityKey, number>;
  });

  const halfLevel = computed(() => Math.floor((build.value?.level ?? 1) / 2));

  /** The class's key abilities (primary, secondary, tertiary) for "Primary
   *  ability vs. AC" cards (B1): the v3 build's own field, else the shared
   *  table by class name. */
  const keyAbilities = computed((): EngineAbilityKey[] | null => keyAbilitiesForBuild(build.value, scores.value as unknown as Record<string, number>));

  const weaponItem = computed(() => {
    if (!build.value) return null;
    const n = normalizeBuild(build.value);
    const cands = (n?.equipment ?? []).filter(e =>
      e.equippedSlot === 'weapon' || e.equippedSlot === 'mainHand');
    // SB2: with nothing in hand, a staff in the implement slot is the weapon in hand — a staff implement is a
    // quarterstaff, and a wizard whose only "weapon" is the staff used to start a delve unarmed (a user's report).
    if (cands.length === 0) cands.push(...(n?.equipment ?? []).filter(e => e.equippedSlot === 'implement' && /\bstaff\b/i.test(e.name)));
    if (cands.length === 0) return null;
    // Launch-day data taught us .find() is not enough: pre-0.8.225 the
    // picker could file ANYTHING into the weapon slot, and a user's Bracers
    // of Archery (slot=weapon) shadowed their real Greatbow (mainHand) —
    // d8 default damage no reload could fix. Prefer mainHand, prefer a
    // name the dice table recognizes as an actual weapon.
    let best = cands[0];
    let bestScore = -1;
    for (const e of cands) {
      const score = (e.equippedSlot === 'mainHand' ? 2 : 0)
        + (weaponDieLookup(e.name) ? 1 : 0);
      if (score > bestScore) { best = e; bestScore = score; }
    }
    return best;
  });

  const weaponName = computed(() => {
    if (weaponItem.value) return weaponItem.value.name;
    if (!build.value) return null;
    // v1/v2 raw fallback: equipped weapon tracked by parallel-array id.
    const ids = build.value.selectedEquipmentIds;
    if (Array.isArray(ids)) {
      const wpnIdx = ids.indexOf(build.value.equippedWeaponId ?? '');
      if (wpnIdx >= 0) return build.value.selectedEquipmentNames?.[wpnIdx] ?? null;
    }
    return null;
  });

  /** 0.8.318: what a weapon attack swings when no weapon is in hand — nothing in the main hand, or an implement there
   *  that is no weapon (a wand, an orb: the sheet's own reading, usePowerMath). An unarmed attack: 1d4 (the stamp's
   *  die when a feature or a Large size sets another) and no proficiency bonus. A monk's empty hand is the Monk
   *  Unarmed Strike (1d8, +3 when proficient). Null while a weapon is in hand — those numbers do not move. */
  const emptyHand = computed((): { name: string; dice: string; proficiency: number } | null => {
    const it = weaponItem.value;
    if (it) {
      const raw = (build.value as { selectedEquipment?: Array<Record<string, unknown>> } | null)?.selectedEquipment;
      // The stored row (it carries the item's type fields and rules; the normalized one only its name and group).
      const row = (Array.isArray(raw) ? raw.find(r => r.id === it.id && r.name === it.name && ((r.equippedSlot as string | null) || undefined) === it.equippedSlot) : undefined) ?? it;
      if (!isNonWeaponImplementRow(row as HandRowLike)) return null;
    } else if (weaponName.value) {
      return null; // a v1/v2 save's weapon, known by name only
    }
    if ((normalizeBuild(build.value)?.equipment ?? []).some(e => MONK_STRIKE_RE.test(e.name))) {
      const profs = stamp?.value?.proficiencies;
      const proficient = profs === undefined || isProficient(profs, MONK_UNARMED_STRIKE.name, '');
      // 0.8.348 (D-TRAITS): a feature's own die for it (Improved Monk Unarmed Strike's 1d10) rides the printed-dice map.
      return { name: MONK_UNARMED_STRIKE.name, dice: itemDice?.value?.[MONK_UNARMED_STRIKE.name] ?? MONK_UNARMED_STRIKE.dice, proficiency: proficient ? MONK_UNARMED_STRIKE.proficiency : 0 };
    }
    return { name: UNARMED_ATTACK_NAME, dice: stamp?.value?.unarmedDie || UNARMED_DIE, proficiency: 0 };
  });

  const weaponDice = computed(() => emptyHand.value?.dice
    ?? (weaponName.value ? itemDice?.value?.[weaponName.value] : undefined)
    ?? guessWeaponDice(weaponName.value));
  // The stored item KNOWS its enhancement (its own, or its imprinted
  // template's) — the "+N name prefix" guess is the last resort only.
  // An empty hand lends no item's enhancement to a weapon attack (a wand's +2 is the wand's, 0.8.318).
  /** The equipped (attuned) ki focus's enhancement bonus, 0 without one. */
  const kiFocusEnhancement = computed(() => {
    const raw = (build.value as { selectedEquipment?: Array<Record<string, unknown>> } | null)?.selectedEquipment ?? [];
    const row = raw.find(e => !!e?.equippedSlot && /\bki focus\b/i.test(`${String(e.magicItemType ?? '')} ${String(e.itemSlot ?? '')} ${String(e.name ?? '')}`)) as
      { enchantment?: { enhancement?: number }; enhancement?: number; name?: string } | undefined;
    if (!row) return 0;
    const fromName = /\+(\d)\s*$/.exec(row.name ?? '');
    // 0.8.362 (C1KXpVa5): a row saved with no number reads its card's printed Enhancement line, as the builder does.
    return row.enchantment?.enhancement ?? row.enhancement ?? itemCardFacts?.value?.itemEnhancement?.[row.name ?? '']
      ?? (fromName ? parseInt(fromName[1], 10) : 0);
  });
  const enhancementBonus = computed(() => {
    if (emptyHand.value) return 0;
    const it = weaponItem.value as {
      enchantment?: { enhancement?: number }; enhancement?: number;
    } | null;
    const own = it?.enchantment?.enhancement ?? it?.enhancement
      ?? guessEnhancementBonus(weaponName.value);
    // 0.8.348 D-RUNS (R4akWkDUfminJdEed57C): "If you use a magic ki focus, you can add its enhancement bonus to
    // the attack rolls and the damage rolls of weapon attacks you make using a weapon with which you have proficiency"
    // (Ki Focuses, HoS p.159 / MME p.44) — one source per attack, so the better one. Read when the build is attuned
    // (`kiFocusAttunement`, the builder's toggle the sheet math already honours; the delve seat sets it for an equipped
    // ki focus), only for a weapon the build is proficient with.
    // 0.8.349 (D-TELE): attuned = the one rule the sheet shares (`kiFocusAttuned`): on by default for a character proficient
    // with ki focuses, off when the builder's toggle was turned off.
    const ki = kiFocusEnhancement.value;
    const attuned = kiFocusAttuned(build.value as KiFocusChoice | null, kiFocusProficient(stamp?.value?.proficiencies));
    if (ki > (own ?? 0) && attuned && weaponProficiencyOf(weaponName.value) > 0) return ki;
    return own;
  });

  /** 0.8.362 (C1KXpVa5): the weapon numbers ONE stored row gives a weapon attack — its printed die, proficiency
   *  and enhancement (or the attuned ki focus's, the better one, as the held weapon's) and its groups (null = unknown). */
  type QuickWeapon = { name: string; dice: string; proficiency: number; enhancement: number; groups: string[] | null; row: Record<string, unknown> };
  const rowGroups = (row: Record<string, unknown>): string[] | null => {
    const gs = row.weaponGroups;
    if (Array.isArray(gs) && gs.length) return gs.map(g => String(g).toLowerCase());
    return csv(row.weaponGroup) ?? itemCardFacts?.value?.itemGroups?.[String(row.name ?? '')]?.map(g => g.toLowerCase()) ?? null;
  };
  const quickWeaponOf = (row: Record<string, unknown>): QuickWeapon => {
    const name = String(row.name ?? '');
    const ench = row.enchantment as { enhancement?: number } | undefined;
    const own = ench?.enhancement ?? (typeof row.enhancement === 'number' ? row.enhancement : undefined) ?? guessEnhancementBonus(name);
    const proficiency = weaponProficiencyOf(name);
    const ki = kiFocusEnhancement.value;
    const attuned = kiFocusAttuned(build.value as KiFocusChoice | null, kiFocusProficient(stamp?.value?.proficiencies));
    return { name, dice: itemDice?.value?.[name] ?? guessWeaponDice(name), proficiency,
      enhancement: ki > own && attuned && proficiency > 0 ? ki : own, groups: rowGroups(row), row };
  };
  /** 0.8.369 (zscinBIK): the weapon stand-ins the character's features give (Versatile Duelist's one-handed heavy blade
   *  for a rogue power that requires a light blade) — the caller's reading, else the build's own feats and choices. */
  const weaponStandIns = useWeaponStandIns(() => featureIdsOfBuild(build.value), opts?.weaponStandIns);
  /** A stored row's grip: two-handed, one-handed, or not known. */
  const rowTwoHanded = (row: Record<string, unknown> | null | undefined): boolean | null => {
    const hands = String(row?.handsRequired ?? '').trim();
    return hands ? /two/i.test(hands) : null;
  };
  /** The weapon a power whose Requirement names one is worked out with (utils/requiredWeapon.ts): null = as before (no
   *  such line, the main hand qualifies, or it cannot be told); `none` = nothing carried qualifies. 0.8.369 (zscinBIK):
   *  `held` = the main hand qualifies only through a stand-in (`via`, the feature's name) — worked out with it as before,
   *  and said so on the card. */
  function requiredWeaponFor(requirement: string | null | undefined, power?: StandInPowerView | null):
    { weapon: QuickWeapon; via?: string } | { none: string } | { held: string; via: string } | null {
    const req = weaponRequirementOf(requirement);
    if (!req) return null;
    const raw = ((build.value as { selectedEquipment?: Array<Record<string, unknown>> } | null)?.selectedEquipment ?? []).filter(r => !!r);
    const it = weaponItem.value;
    const mainRow = it ? raw.find(r => r.id === it.id && r.name === it.name) ?? null : null;
    const main = { key: 'main', name: emptyHand.value?.name ?? weaponName.value, groups: heldWeaponGroups.value, twoHanded: emptyHand.value ? false : rowTwoHanded(mainRow) };
    const off = raw.find(r => r !== mainRow && r.equippedSlot === 'offHand' && (csv(r.weaponGroup) || weaponKeyLookup(String(r.name ?? ''))));
    type Cand = { key: string; name: string | null; groups: string[] | null; twoHanded: boolean | null; row?: Record<string, unknown> };
    const held: Cand[] = [main, ...(off ? [{ key: 'off', name: String(off.name ?? ''), groups: rowGroups(off), twoHanded: rowTwoHanded(off), row: off }] : [])];
    const carried: Cand[] = carriedWeaponRows(raw as Array<{ name?: string | null; equippedSlot?: string | null; weaponGroup?: string | null; weaponCategory?: string | null }>)
      .filter(r => r !== mainRow)
      .map(r => ({ key: 'carried', name: String((r as Record<string, unknown>).name ?? ''), groups: rowGroups(r as Record<string, unknown>), twoHanded: rowTwoHanded(r as Record<string, unknown>), row: r as Record<string, unknown> }));
    const standIns = weaponStandIns.value.length ? { standIns: weaponStandIns.value, power: power ?? null } : null;
    const pick = pickRequiredWeapon(req, held, carried, c => ({ name: c.name, groups: c.groups, twoHanded: c.twoHanded }), standIns);
    if (pick.use === 'none') return { none: noRequiredWeaponNote(req) };
    if ((pick.use === 'carried' || pick.use === 'held') && pick.weapon.row) return { weapon: quickWeaponOf(pick.weapon.row), ...(pick.via ? { via: pick.via } : {}) };
    if (pick.use === 'held' && pick.via && pick.weapon.name) return { held: pick.weapon.name, via: pick.via };
    return null;
  }

  /** 0.8.362 (7FwMjqsL): the stored rows of the weapon in hand and the implement — what their damage-type
   *  switch is read from (the normalized items carry neither). */
  const storedRows = (): Array<Record<string, unknown>> =>
    ((build.value as { selectedEquipment?: Array<Record<string, unknown>> } | null)?.selectedEquipment ?? []).filter(r => !!r);
  const heldWeaponRow = (): Record<string, unknown> | null => {
    const it = weaponItem.value;
    return it ? storedRows().find(r => r.id === it.id && r.name === it.name) ?? null : null;
  };
  const heldImplementRow = (): Record<string, unknown> | null => {
    const it = implementItem.value;
    return it ? storedRows().find(r => r.id === it.id) ?? null : null;
  };

  const implementItem = computed(() => selectHeldImplement(build.value, stamp?.value?.proficiencies, stamp?.value?.implementInternalId));
  const implementEnhancement = computed(() => implementItem.value?.enchantment?.enhancement ?? implementItem.value?.enhancement
    ?? itemCardFacts?.value?.itemEnhancement?.[implementItem.value?.name ?? ''] ?? 0);

  /** 0.8.306 (Versatile Expertise): the weapon groups and implement types the SAVE says are held,
   *  for the group/type scopes a stamped rider carries (`wg` / `it`). `null` when the row names
   *  none — the scope is then unknown and `riderApplies` leaves the rider alone, so a save whose
   *  item rows predate these fields keeps exactly the numbers it had. */
  const csv = (v: unknown): string[] | null => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) return null;
    const parts = s.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    return parts.length ? parts : null;
  };
  const heldWeaponGroups = computed<string[] | null>(() => {
    // 0.8.318: an empty hand attacks unarmed — the Unarmed group (a monk's strike is of it too).
    if (emptyHand.value) return ['unarmed'];
    const it = weaponItem.value as { weaponGroups?: string[]; weaponGroup?: string | null } | null;
    if (it?.weaponGroups?.length) return it.weaponGroups.map(g => g.toLowerCase());
    return csv(it?.weaponGroup);
  });
  const heldImplementTypes = computed<string[] | null>(() => {
    const it = implementItem.value as {
      name?: string | null;
      implementTypes?: string[]; implementType?: string | null; implementGroup?: string | null;
      weaponGroups?: string[]; weaponGroup?: string | null;
    } | null;
    // 0.8.331 (Versatile Expertise (Dagger)): the implement's own name can say its type — a dagger's columns read
    // only 'light blade' (implementTypesNamedBy; the implement slot only).
    const byName = implementTypesNamedBy(it?.name);
    if (it?.implementTypes?.length) return [...new Set([...it.implementTypes.map(t => t.toLowerCase()), ...byName])];
    // A row saved before the type was read off the name (a user's holy
    // symbol) carries none of the columns — its own name is the last word.
    const named = csv(it?.implementType) ?? csv(it?.implementGroup) ?? csv(implementTypeFromName(it?.name));
    // A weapon used AS an implement (a quarterstaff, a swordmage's blade, a ki focus) files its
    // type under its weapon group — the same reading `classifyConds`' "staff" branch takes.
    const asWeapon = it?.weaponGroups?.length ? it.weaponGroups.map(g => g.toLowerCase()) : csv(it?.weaponGroup);
    if (!named && !asWeapon && !byName.length) return null;
    return [...new Set([...(named ?? []), ...(asWeapon ?? []), ...byName])];
  });

  // ── Build power list ─────────────────────────────────────

  function classifyUsage(raw: string | null): VttPower['usage'] {
    if (!raw) return 'utility';
    const lower = raw.toLowerCase();
    if (lower.startsWith('at-will')) return 'at-will';
    if (lower.startsWith('encounter')) return 'encounter';
    if (lower.startsWith('daily')) return 'daily';
    return 'utility';
  }

  /**
   * 0.8.345 (c46vHUEhASEjzQIHBCAe — "Executioners and scouts use STR for MBA instead of DEX" in the
   * VTT): the Melee / Ranged Basic Attack card's printed "Strength vs. AC" and "Strength modifier" become the either-or
   * the save's ":key ability" channels allow — Attack Finesse's `melee basic:key ability = Strength,Dexterity`, Melee
   * Training's starred Dexterity — judged on the weapon in hand with the sheet's own matcher (powerMath). The card's
   * fields are read from the compendium, so the builder's `modify` of the basic attack never reached the table or the
   * delve; the stamp carries the channel instead. Melee Training's half-modifier damage stays the sheet's nuance: its
   * damage-only half channel is left alone here (the attack roll takes the full ability, as printed).
   */
  function basicKeyAbilityFields(id: string, name: string, fields: Record<string, string>): Record<string, string> {
    const n = name.trim().toLowerCase();
    const basic: 'melee' | 'ranged' | null = n === 'melee basic attack' || id === 'synth-mba' ? 'melee'
      : n === 'ranged basic attack' || id === 'synth-rba' ? 'ranged' : null;
    const raw = stamp?.value?.keyAbilityChannels;
    if (!basic || !raw?.length) return fields;
    const channels = parseKeyAbilityChannels(raw);
    if (!channels.length) return fields;
    const it = weaponItem.value as (Record<string, unknown> & { name: string }) | null;
    const wield = it ? ({
      name: it.name, baseName: it.name, groups: heldWeaponGroups.value ?? [],
      handsRequired: typeof it.handsRequired === 'string' ? it.handsRequired : null,
      weaponCategory: typeof it.weaponCategory === 'string' ? it.weaponCategory : null,
      proficiencyBonus: 0, proficient: true, damageDice: '', enhancement: 0, isImplement: false,
    } as unknown as WeaponContext) : null;
    const info = { basicAttack: basic, keywords: [], attackLine: fields['Attack'] ?? null, hitLine: fields['Hit'] ?? null, attackType: basic } as unknown as PowerInfo;
    const attackAbilities = keyAbilityOverrides(channels, info, wield, 'attack');
    const damageAbilities = keyAbilityOverrides(channels, info, wield, 'damage');
    if (!attackAbilities.length && !damageAbilities.length) return fields;
    const FULL: Record<string, string> = { str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
    const base = basic === 'melee' ? 'Strength' : 'Dexterity';
    const group = (list: string[]): string => [base, ...list.map(a => FULL[a]).filter(a => a && a !== base)].join(' or ');
    const out = { ...fields };
    if (attackAbilities.length && typeof out['Attack'] === 'string') out['Attack'] = out['Attack'].replace(new RegExp(`\\b${base}\\b`), group(attackAbilities));
    if (damageAbilities.length && typeof out['Hit'] === 'string') out['Hit'] = out['Hit'].replace(new RegExp(`\\b${base} modifier\\b`, 'g'), `${group(damageAbilities)} modifier`);
    return out;
  }

  /** Build a VttPower from a power ID + name + optional detail. */
  function buildVttPower(id: string, name: string, detail: { fields: Record<string, string>; flavor?: string } | undefined,
    /** 0.8.365 (c7XKR4Cp): the weapon this card is made with when it is not the one in the main hand (a ranged basic
     *  attack with the javelin carried beside the sword). */
    withWeapon?: Record<string, unknown> | null): VttPower {
    // pass69 finding 6: the build's own modify rules land on the printed fields first, so everything below —
    // the keyword tests, the damage-type reader, the compiler — sees the card the character actually has.
    // 0.8.349: a modification keyed by the power's ID too — a select-scoped usage (the Dilettante pick) names the chosen power by id.
    const modsFor = [...(powerModifications?.value?.get(name.toLowerCase()) ?? []), ...(powerModifications?.value?.get(id.toLowerCase()) ?? [])];
    const raw = applyPowerFieldModifications(detail?.fields ?? {}, modsFor);
    // "Primary ability vs. AC" / "secondary ability modifier" (theme and
    // paragon-path cards): the class's own ability words, so the math below
    // reads them like any other card (B1).
    const keys = keyAbilities.value ?? keyAbilitiesForBuild({ className: raw['Class'] ?? null }, null);
    const fieldsBase: Record<string, string> = withKeyAbilities(raw, keys);
    // 0.8.345: a basic attack's printed ability becomes the either-or the sheet's key-ability channels
    // allow (Attack Finesse's Dexterity), so the parsers below pick the better one as the sheet does.
    const fields = basicKeyAbilityFields(id, name, fieldsBase);
    const optionalAttackType = optionalCloseAreaAttackType(fields['Attack Type'], powerModifications?.value?.get(name.toLowerCase()));
    const effectiveAttackType = optionalAttackType?.display ?? fields['Attack Type'];
    // Multi-attack powers key the first attack 'Primary Attack' (CB data
    // convention) — same fallback the sheet math uses.
    // 0.8.306 (Salamander Charge: "a target … with a +0 to the attack"): a card whose ONLY attack is
    // printed as an indented stage (" Attack": "Dexterity vs. Reflex" with no bare Attack key — Salamander Charge,
    // Terrible Charge, This One is Mine! and 30 more) had no attack line to resolve, so the sheet computed no
    // bonus and the compiler — which never invents one — gave the promoted attack +0. The stage's own line is
    // resolved here when the card prints no primary, exactly as the shared compiler reads it (`stageLinesFrom`).
    const attackLine = fields['Attack'] ?? fields['Primary Attack'] ?? null;
    const hitLine = fields['Hit'] ?? null;
    const stageAttack = fields[' Attack'] ?? fields[' Secondary Attack'] ?? fields['Secondary Attack'] ?? null;
    /** The line the attack MATH reads: the card's own, or — when it prints none — its lone stage's. The card's
     *  `attackLine` / `hitLine` stay the primary ones, so the shared compiler still sees a card with no primary
     *  attack and decides for itself whether the stage is the user's to make. */
    const loneStageAttack = !attackLine && stageAttack && /\bvs\.?\s+(?:AC|Fortitude|Reflex|Will)\b/i.test(stageAttack) ? stageAttack : null;
    const mathAttackLine = attackLine ?? loneStageAttack;
    const mathHitLine = hitLine ?? (loneStageAttack ? fields[' Hit'] ?? null : null);
    /** 0.8.363 (8bu0EkOA): the whole nested block of an effect-first card (its Target, Hit, Miss and named riders). */
    const stage = loneStageAttack ? readLoneStage(fields) : null;

    const isWeaponAttack = (fields['Keywords'] ?? '').toLowerCase().includes('weapon')
      || (mathHitLine ?? '').includes('[W]');
    // 0.8.362 (C1KXpVa5): a Requirement that names the weapon ("You must use this power with shuriken") — the card
    // is worked out with a carried weapon that satisfies it when the hand holds none, and says so when nothing does.
    // 0.8.369 (zscinBIK): the power's class and attack kind, for a stand-in scoped to one class's powers ("any rogue power
    // that normally requires a light blade") — its display line ("Rogue Attack 1"), or its Class id when it is the build's.
    const ownClass = build.value as { classInternalId?: string; className?: string } | null;
    const powerView: StandInPowerView = {
      className: fields['Class'] && ownClass?.classInternalId && ownClass.className && fields['Class'] === ownClass.classInternalId ? ownClass.className : fields['Class'] ?? null,
      display: fields['Display'] ?? fields['_DisplayText'] ?? null,
      attackType: fields['Attack Type'] ?? null,
    };
    const required = isWeaponAttack ? (withWeapon ? { weapon: quickWeaponOf(withWeapon) } : requiredWeaponFor(fields['Requirement'], powerView)) : null;
    const reqWeapon = required && 'weapon' in required ? required.weapon : null;
    const reqMissing = required && 'none' in required ? required.none : null;
    const reqVia = required && 'via' in required ? required.via ?? null : null;
    /** The weapon in hand, when it meets the Requirement only through a stand-in (its numbers are the card's, as before). */
    const reqHeld = required && 'held' in required ? required.held : null;
    const wName = reqWeapon ? reqWeapon.name : weaponName.value;
    const wDice = reqWeapon ? reqWeapon.dice : weaponDice.value;
    const wEnhancement = reqWeapon ? reqWeapon.enhancement : enhancementBonus.value;
    const wGroups = reqWeapon ? reqWeapon.groups : heldWeaponGroups.value;
    const wProficiency = reqWeapon ? reqWeapon.proficiency : emptyHand.value ? emptyHand.value.proficiency : weaponProficiencyOf(weaponName.value);

    // Parse attack
    const parsedAttack = mathAttackLine ? parseAttackLine(mathAttackLine, scores.value, resolveDualAttackType(effectiveAttackType, isProjectileWeaponName(wName)), build.value?.level ?? null) : null;
    let computedAttackBonus: number | null = null;
    let attackTerms: Array<{ label: string; value: number; runtime?: boolean }> | undefined;
    let computedAttackExpression: string | null = null;
    let targetDefense: string | null = null;
    let bakedAttackRiders: Array<{ riderIndex: number; source: string; value: number; runtimeRestored: boolean }> = [];
    let bakedDamageRiders: Array<{ riderIndex: number; source: string; value: number; runtimeRestored: boolean }> = [];

    // Inherent-bonus campaign option (ENG-4): the HIGHER of the wielded
    // item's enhancement and the inherent track — enhancement-typed by
    // rule, so never both. Applies whenever the power has a roll at all
    // (implement powers ride the implement's enhancement the same way).
    const isImplementAttack = (fields['Keywords'] ?? '').toLowerCase().includes('implement') && !isWeaponAttack;
    const effEnhancement = Math.max(isImplementAttack ? implementEnhancement.value : isWeaponAttack ? wEnhancement : 0, (isImplementAttack || isWeaponAttack) ? (stamp?.value?.inherentEnhancement ?? 0) : 0);
    // 0.8.362 (7FwMjqsL): the item the attack is made with switched to a damage type its own text offers (the
    // Gear step's switch, `damageTypeSwitch` on the saved row — Frost Weapon's "All damage dealt by this weapon is cold
    // damage"). The card deals that type: its keywords and damage lines are retyped the way a stamped retype is
    // (shared rules/powerRules), so a cold-only rider is counted here and the seat hands the engine a cold card.
    const printedKeywords = (fields['Keywords'] ?? '').split(',').map(s => s.trim()).filter(Boolean);
    const switchRow = reqMissing ? null : isWeaponAttack ? (reqWeapon ? reqWeapon.row : emptyHand.value ? null : heldWeaponRow())
      : isImplementAttack ? heldImplementRow() : null;
    const switchedTo = switchedDamageType(switchRow?.damageTypeSwitch as DamageTypeSwitchOption | undefined, printedKeywords);
    const cardKeywords = switchedTo ? retypeKeywords(printedKeywords, switchedTo) : printedKeywords;
    // Wave 5 stamp riders: save-time-resolved conditional bonuses (item
    // properties, feat buckets), matched per power here. Same context
    // heuristics as the sheet math: [W] marks weaponness, the basic
    // attacks' identity comes from their name.
    const nameLower = name.toLowerCase();
    const riderCtx: RiderPowerCtx = {
      keywords: [
        ...cardKeywords.map(k => k.toLowerCase()),
        ...(isWeaponAttack && !(fields['Keywords'] ?? '').toLowerCase().includes('weapon') ? ['weapon'] : []),
      ],
      attackType: resolveDualAttackType(effectiveAttackType, isProjectileWeaponName(wName)),
      basic: nameLower === 'melee basic attack' ? 'melee'
        : nameLower === 'ranged basic attack' ? 'ranged' : null,
      usage: classifyUsage(fields['_Usage'] ?? fields['Power Usage'] ?? null),
      className: (fields['Class'] ?? '').toLowerCase() || null,
      name: nameLower,
      defense: null, // filled below once the attack line is parsed
      hitLine: (hitLine ?? '').toLowerCase() || null,
      // 0.8.306 (Versatile Expertise): a rider that named a weapon group or an implement type
      // ("Heavy Blade group:attack" / "wand implement:attack" — the feat's two picks) is scoped to
      // the thing in hand. Passing what the save says is held lets the card refuse a rider whose
      // group or type is not the one wielded; a row that names neither passes null and nothing
      // changes for it.
      weaponGroups: wGroups,
      implementTypes: heldImplementTypes.value,
    };
    if (parsedAttack) riderCtx.defense = parsedAttack.defense.toLowerCase();
    const riders = stamp?.value?.attackRiders;
    /** 0.8.342: enhancement bonuses do not stack. A stamped rider can carry one (the Hexblade's pact weapon shares the
     *  implement's through an 'off-hand enhancement' rider) beside the item's own or the inherent track's; the roll
     *  keeps the higher, so the lower of the two comes off. The rider stays a rider (it is what the seat restores). */
    const enhancementOverlap = (own: number, t: 'attack' | 'damage'): number => {
      const fromRiders = (riders ?? []).filter(r => r.t === t && r.type === 'enhancement' && riderApplies(r, riderCtx))
        .reduce((m, r) => Math.max(m, r.v), 0);
      return Math.min(Math.max(own, 0), fromRiders);
    };

    if (parsedAttack && parsedAttack.ability) {
      const abilityScore = scores.value[parsedAttack.ability] ?? 10;
      const aMod = abilityMod(abilityScore);
      // Weapon proficiency (+5 in the delve vs +8 on the
      // sheet — the quick math had NO proficiency at all). Exact per-
      // weapon values from the compendium (+2 or +3); implements grant
      // no proficiency bonus.
      // 0.8.318: an empty hand's own — none for an unarmed attack, the monk strike's +3.
      const profBonus = isWeaponAttack ? wProficiency : 0;
      const riderAtk = stackRiders(riders, riderCtx, 'attack');
      bakedAttackRiders = riderAtk.terms.map(term => {
        const riderIndex = (riders ?? []).findIndex(r => r.t === 'attack'
          && r.src === term.label && r.v === term.value && riderApplies(r, riderCtx));
        const rider = riderIndex >= 0 ? riders?.[riderIndex] : undefined;
        return {
          riderIndex,
          source: term.label,
          value: term.value,
          // hitAbilities is intentionally a manual runtime predicate. Keep
          // that baked term in the base until the engine can restore it
          // automatically; carrying provenance alone must never lose a bonus.
          runtimeRestored: !!rider && !rider.hitAbilities?.length,
        };
      });
      computedAttackBonus = aMod + halfLevel.value + effEnhancement + profBonus + parsedAttack.extraBonus + riderAtk.total
        - enhancementOverlap(effEnhancement, 'attack');
      {
        const overlap = enhancementOverlap(effEnhancement, 'attack');
        const ab = parsedAttack.ability;
        attackTerms = [
          { label: `${ab.charAt(0).toUpperCase()}${ab.slice(1)} modifier`, value: aMod },
          { label: 'half level', value: halfLevel.value },
          ...(effEnhancement - overlap ? [{ label: 'enhancement', value: effEnhancement - overlap }] : []),
          ...(profBonus ? [{ label: 'proficiency', value: profBonus }] : []),
          ...(parsedAttack.extraBonus ? [{ label: `${name} (printed bonus)`, value: parsedAttack.extraBonus }] : []),
          ...bakedAttackRiders.map(r => ({ label: r.source, value: r.value, ...(r.runtimeRestored ? { runtime: true } : {}) })),
        ];
      }
      // 0.8.306: a lone stage's line resolves the BONUS only. `targetDefense` is the card's own attack, and the
      // shared compiler reads it as "this card attacks" (`hasAttackLine`); a stage the Effect line hands to a
      // conjuration or a zone must not turn its card into an attack card because the sheet could do the sum.
      if (!loneStageAttack) {
        targetDefense = parsedAttack.defense;
        const sign = computedAttackBonus >= 0 ? '+' : '';
        computedAttackExpression = `1d20${sign}${computedAttackBonus} vs ${targetDefense}`;
      }
    }

    // Parse damage. Enhancement lands on attack-roll damage lines — [W]
    // weapon rolls AND flat-dice implement attacks (a magic staff's bonus
    // was dropped from 2d8-style powers); utility lines get none.
    const riderDmg = stackRiders(riders, riderCtx, 'damage');
    // pass69 synergy GAP-6/7/12/13: the provenance of each damage term the expression below bakes in, so Hero
    // Setup can take back exactly the ones it restores as runtime modifiers. Same rule as the attack side: a
    // rider whose scope is a manual runtime predicate (`hitAbilities`) is NOT restored and stays baked.
    bakedDamageRiders = riderDmg.terms.map(term => {
      const riderIndex = (riders ?? []).findIndex(r => r.t === 'damage'
        && r.src === term.label && r.v === term.value && riderApplies(r, riderCtx));
      const rider = riderIndex >= 0 ? riders?.[riderIndex] : undefined;
      return { riderIndex, source: term.label, value: term.value, runtimeRestored: !!rider && !rider.hitAbilities?.length };
    });
    const dmgEnh = (hitLine ?? '').includes('[W]') || parsedAttack
      ? effEnhancement - enhancementOverlap(effEnhancement, 'damage') : 0;
    // The tier the character has reached ("Level 21: 2[W]…", "Increase to 2d6 … at 11th level"): the quick
    // math read the level-1 dice at every level, so a paragon Genasi's Firepulse rolled 1d6 where the card
    // says 2d6 (J87VdvLQBBQdKvg709YN). Same helper as the sheet's workup.
    const computedDamageExpression = hitLine
      ? parseDamageLine(scaleHitLineForLevel(hitLine, build.value?.level ?? 1), scores.value, wDice, dmgEnh, riderDmg.total,
          parsedAttack?.ability ?? null,
          resolveDualAttackType(effectiveAttackType, isProjectileWeaponName(wName)))
      : null;
    // 0.8.363 (8bu0EkOA — Roots of Stone): the effect-first card's nested attack, worked out with the same
    // weapon, enhancement and riders as the card's own lines would be.
    let followUp: VttPower['followUp'];
    if (stage) {
      const fuAttack = parsedAttack && computedAttackBonus != null
        ? `1d20${computedAttackBonus >= 0 ? '+' : ''}${computedAttackBonus} vs ${parsedAttack.defense}` : null;
      const fuDamage = stage.hit
        ? parseDamageLine(scaleHitLineForLevel(stage.hit, build.value?.level ?? 1), scores.value, wDice, dmgEnh, riderDmg.total,
            parsedAttack?.ability ?? null,
            resolveDualAttackType(effectiveAttackType, isProjectileWeaponName(wName)))
        : null;
      const retype = (t: string | null): string | null => (switchedTo ? retypeDamageText(t, switchedTo) : t);
      followUp = {
        target: stage.target,
        attackLine: stage.attack,
        hitLine: retype(stage.hit),
        missLine: retype(stage.miss),
        effectLine: retype(stage.effect),
        computedAttackExpression: reqMissing ? null : fuAttack,
        computedDamageExpression: reqMissing ? null : fuDamage,
        targetDefense: parsedAttack?.defense ?? null,
        riders: stage.riders.map(r => ({ label: r.label, text: retype(r.text) ?? r.text })),
      };
    }

    return {
      id,
      name,
      usage: classifyUsage(fields['_Usage'] ?? fields['Power Usage'] ?? null),
      usageRaw: fields['_Usage'] ?? fields['Power Usage'] ?? null,
      type: fields['Power Type'] ?? null,
      level: null,
      actionType: fields['Action Type'] ?? null,
      attackType: effectiveAttackType ?? null,
      ...(optionalAttackType ? { attackTypeOptions: optionalAttackType.options } : {}),
      keywords: cardKeywords,
      className: fields['Class'] ?? null,
      displayText: fields['_DisplayText'] ?? null,
      target: fields['Target'] ?? fields['Targets'] ?? null,
      attackLine,
      hitLine: switchedTo ? retypeDamageText(hitLine, switchedTo) : hitLine,
      missLine: switchedTo ? retypeDamageText(fields['Miss'], switchedTo) : fields['Miss'] ?? null,
      effectLine: switchedTo ? retypeDamageText(fields['Effect'], switchedTo) : fields['Effect'] ?? null,
      ...(switchedTo ? { damageTypeSwitched: switchedTo } : {}),
      ...(followUp ? { followUp } : {}),
      triggerLine: fields['Trigger'] ?? null,
      specialLine: fields['Special'] ?? null,
      ...(fields['Requirement'] ? { requirementLine: fields['Requirement'] } : {}),
      flavor: detail?.flavor ?? null,
      // 0.8.362 (C1KXpVa5): no weapon the Requirement names is carried — no numbers borrowed from the hand.
      ...(reqMissing ? {
        computedAttackBonus: null, computedAttackExpression: null, computedDamageExpression: null, targetDefense,
        requiredWeaponNote: reqMissing,
      } : {
        computedAttackBonus,
        ...(attackTerms ? { attackTerms } : {}),
        computedAttackExpression,
        computedDamageExpression,
        targetDefense,
        ...(bakedAttackRiders.length ? { bakedAttackRiders } : {}),
        ...(bakedDamageRiders.length ? { bakedDamageRiders } : {}),
        ...(reqWeapon ? { requiredWeaponName: reqWeapon.name } : reqHeld ? { requiredWeaponName: reqHeld } : {}),
        ...(reqVia ? { requiredWeaponVia: reqVia } : {}),
      }),
    };
  }

  /** 0.8.365 (c7XKR4Cp): a ranged or thrown weapon held in the off hand, else one carried — what a ranged basic attack
   *  is made with when the main hand holds none. By the row's own columns (a Ranged category, the Thrown property) or
   *  its name. Null when the character has none. */
  function rangedBasicWeaponRow(): Record<string, unknown> | null {
    const rows = storedRows();
    const main = heldWeaponRow();
    const ranged = (r: Record<string, unknown>): boolean => {
      const name = String(r.name ?? '');
      return /\branged\b/i.test(String(r.weaponCategory ?? '')) || /\bthrown\b/i.test(String(r.weaponProperties ?? ''))
        || isProjectileWeaponName(name) || isThrownWeaponName(name);
    };
    const off = rows.find(r => r !== main && r.equippedSlot === 'offHand' && ranged(r));
    if (off) return off;
    return carriedWeaponRows(rows as Array<{ name?: string | null; equippedSlot?: string | null; weaponGroup?: string | null; weaponCategory?: string | null }>)
      .map(r => r as Record<string, unknown>).find(r => r !== main && ranged(r)) ?? null;
  }

  const sheetPowers = computed((): VttPower[] => {
    // All payload generations (v1/v2 arrays, v3 maps) read through the
    // normalizer — never touch raw payload fields here.
    const n = normalizeBuild(build.value);
    if (!n) return [];
    // Granted powers ride along, minus any the user also picked (a pick's
    // internalId matches the granted internal id).
    const pickedIds = new Set(n.powers.flatMap(p => [p.id, p.internalId].filter(Boolean)));
    const granted = (grantedPowers?.value ?? []).filter(g => !pickedIds.has(g.id));
    const list = [...n.powers, ...granted]
      .map(({ id, name }) => buildVttPower(id, name, powerDetails.value.get(id)));
    // Synthesized basics (B7): a sheet saved without the granted-powers stamp
    // lists no Melee Basic Attack, yet charges, opportunity attacks and every
    // "make a basic attack" power need one. The card is built through the
    // same math as any other (proficiency, enhancement, riders) and TAGGED,
    // so the bar and the delve both say where it came from. The ranged twin
    // only with a projectile or thrown weapon in hand.
    const has = (basic: string) => list.some(p => p.name.toLowerCase() === basic);
    if (!has('melee basic attack')) {
      list.push({ ...buildVttPower('synth-mba', 'Melee Basic Attack', { fields: SYNTH_MBA }), synthesized: true });
    }
    if (!has('ranged basic attack') && (isProjectileWeaponName(weaponName.value) || isThrownWeaponName(weaponName.value))) {
      list.push({ ...buildVttPower('synth-rba', 'Ranged Basic Attack', { fields: SYNTH_RBA }), synthesized: true });
    } else if (!has('ranged basic attack') && opts?.allBasicActions?.()) {
      // 0.8.365 (c7XKR4Cp: "I'm only seeing MBA … Shouldn't I be seeing RBA, Bull Rush, Grab, and Opportunity
      // Attack also?"): the ranged basic attack is made with a ranged or thrown weapon — the off hand's, or one carried —
      // when the main hand holds none. The card is worked out with that weapon and names it.
      const row = rangedBasicWeaponRow();
      if (row) list.push({ ...buildVttPower('synth-rba', 'Ranged Basic Attack', { fields: SYNTH_RBA }, row), synthesized: true });
    }
    if (opts?.allBasicActions?.()) {
      // The other basic attacks every creature has (RC p.287-290; the compendium's ID_INTERNAL_POWER_* cards, printed
      // text): bull rush and grab are their own attacks (no weapon), and an opportunity attack IS a melee basic attack
      // ("Effect: You make a melee basic attack against the target"), so its card rolls the melee basic attack's numbers.
      if (!has('bull rush attack')) list.push({ ...buildVttPower('synth-bull-rush', 'Bull Rush Attack', { fields: SYNTH_BULL_RUSH, flavor: 'You hurl yourself at your foe and push it back.' }), synthesized: true });
      if (!has('grab attack')) list.push({ ...buildVttPower('synth-grab', 'Grab Attack', { fields: SYNTH_GRAB, flavor: 'You reach out and grasp your foe, preventing it from moving.' }), synthesized: true });
      const mba = list.find(p => p.name.toLowerCase() === 'melee basic attack');
      if (!has('opportunity attack') && mba) list.push(opportunityAttackFrom(mba));
    }
    // 0.8.308 (m7DIroNMb1ex0zydnwWd): a sheet card whose compendium detail has not landed yet —
    // the delve's fetch is async and unawaited, and a granted power's row can fail on its own — has no
    // printed Target line either, and it SUPPRESSES the engine's copy by name. The engine's compiled
    // answer is on the seat's bar in both cases, so every card takes it: the targeting surfaces stop
    // falling back to "enemies, and never yourself" for a card whose text simply has not arrived.
    const engineByName = new Map((engineBar?.value?.powers ?? []).map(p => [p.name.toLowerCase(), p]));
    // 0.8.330 (client review): a sheet card the seat compiled as one of several VARIANTS keeps the sheet's id but the
    // engine names it with the variant — "Word of Diminishment (Rune of Destruction)" — while its sibling is a card of
    // its own. The bar showed the sheet's bare name beside "… (Rune of Protection)"; the engine's suffixed name wins.
    const engineById = new Map((engineBar?.value?.powers ?? []).map(p => [p.id, p]));
    return list.map((p0) => {
      const same = engineById.get(p0.id);
      const p = same && same.name !== p0.name && same.name.startsWith(`${p0.name} (`) ? { ...p0, name: same.name } : p0;
      const ep = engineByName.get(p.name.toLowerCase()) ?? engineByName.get(p0.name.toLowerCase());
      if (!ep?.targets) return p;
      return { ...p, target: p.target ?? ep.targets.text ?? null, targetFilter: ep.targets.filter };
    });
  });

  /** Update 1 (S4): the engine's own cards, minus anything the sheet already lists. */
  const enginePowers = computed((): VttPower[] => {
    const src = engineBar?.value;
    if (!src?.powers?.length) return [];
    const sheet = sheetPowers.value;
    return engineBarPowers(src.powers, {
      sheetIds: sheet.map(p => p.id),
      sheetNames: sheet.map(p => p.name),
      itemDailies: src.itemDailies ?? null,
    }).map(vttPowerFromEngine);
  });

  /** 0.8.344: the carried items' cards — outside a delve only (the engine's bar has its own item cards there). */
  const itemCards = computed((): VttPower[] => {
    if (engineBar?.value) return [];
    return (itemPowers?.value ?? []).map(ip => itemPowerVttCard(ip, ip.usage === 'consumable'
      ? Math.max(0, ip.quantity - (consumedCounts.value.get(ip.cardId) ?? 0)) : null));
  });

  const powers = computed((): VttPower[] => {
    const sheet = opts?.promoteFollowUp ? sheetPowers.value.map(promoteFollowUp) : sheetPowers.value;
    return [...sheet, ...itemCards.value, ...enginePowers.value];
  });

  const atWillPowers = computed(() => powers.value.filter(p => p.usage === 'at-will'));
  const encounterPowers = computed(() => powers.value.filter(p => p.usage === 'encounter'));
  const dailyPowers = computed(() => powers.value.filter(p => p.usage === 'daily'));
  const utilityPowers = computed(() => powers.value.filter(p => p.usage === 'utility'));

  // ── Power usage tracking ─────────────────────────────────

  function isPowerUsed(powerId: string): boolean {
    return usedPowers.value.has(powerId);
  }

  /** A consumable card's stack size (1 when the card is not on the bar). */
  function consumableQuantity(powerId: string): number {
    const ip = (itemPowers?.value ?? []).find(x => x.cardId === powerId);
    return Math.max(1, ip?.quantity ?? 1);
  }

  function markPowerUsed(powerId: string): void {
    if (powerId.startsWith('consumed:')) {
      const qty = consumableQuantity(powerId);
      const n = Math.min(qty, (consumedCounts.value.get(powerId) ?? 0) + 1);
      consumedCounts.value = new Map(consumedCounts.value).set(powerId, n);
      // 0.8.353 (O-ITEMS2): the partial count rides the live doc's `powerUsesSpent` (persisted with the rest), so two
      // potions of three drunk are still two after a reload or the next session.
      usesSpent.value = { ...usesSpent.value, [powerId]: n };
      if (n >= qty) usedPowers.value.add(powerId);
      return;
    }
    // 0.8.351: one press spends one use (pressPowerUse) — "2 of 2 left" → "1 of 2 left" → used.
    if (usedPowers.value.has(powerId)) return;
    const patch = pressPowerUse({ powersUsed: {}, powerUsesSpent: usesSpent.value }, powerId, maxUsesOf(powerId));
    usesSpent.value = patch.powerUsesSpent ?? {};
    if (patch.powersUsed?.[powerId]) usedPowers.value.add(powerId);
  }

  /** Take the card back to available — every use (the correction for a mis-press, as on the sheet). */
  function unmarkPowerUsed(powerId: string): void {
    if (powerId.startsWith('consumed:')) {
      const n = Math.max(0, (consumedCounts.value.get(powerId) ?? 0) - 1);
      const next = new Map(consumedCounts.value);
      if (n > 0) next.set(powerId, n); else next.delete(powerId);
      consumedCounts.value = next;
      usedPowers.value.delete(powerId);
      const spent = { ...usesSpent.value };
      if (n > 0) spent[powerId] = n; else delete spent[powerId];
      usesSpent.value = spent;
      return;
    }
    usedPowers.value.delete(powerId);
    if (usesSpent.value[powerId] !== undefined) {
      const next = { ...usesSpent.value };
      delete next[powerId];
      usesSpent.value = next;
    }
  }

  /** 0.8.351: give ONE use back (a Reliable power that missed) — a used two-use card returns to "1 of 2 left". */
  function refundPowerUsed(powerId: string): void {
    if (powerId.startsWith('consumed:')) { unmarkPowerUsed(powerId); return; }
    const patch = refundPowerUse({ powersUsed: usedPowers.value.has(powerId) ? { [powerId]: true } : {}, powerUsesSpent: usesSpent.value },
      powerId, maxUsesOf(powerId));
    usedPowers.value.delete(powerId);
    usesSpent.value = patch.powerUsesSpent ?? {};
  }

  /** Uses left of a card this encounter (a used card 0). */
  function usesLeftOf(powerId: string): number {
    return powerUsesLeft({ powersUsed: usedPowers.value.has(powerId) ? { [powerId]: true } : {}, powerUsesSpent: usesSpent.value },
      powerId, maxUsesOf(powerId));
  }

  /** 0.8.344: how many of a consumable card's stack are left this session (null: not a consumable card). */
  function consumableLeft(powerId: string): number | null {
    if (!powerId.startsWith('consumed:')) return null;
    return Math.max(0, consumableQuantity(powerId) - (consumedCounts.value.get(powerId) ?? 0));
  }

  /** Initialize used powers from Firestore live state. */
  function syncFromLiveState(powersUsed: Record<string, boolean>, powerUsesSpent?: Record<string, number>): void {
    usedPowers.value = new Set(
      Object.entries(powersUsed).filter(([, v]) => v).map(([k]) => k),
    );
    usesSpent.value = { ...(powerUsesSpent ?? {}) };
    // 0.8.353 (O-ITEMS2): a consumable stack's partial count comes back from the live doc (`consumed:<row>` → drunk).
    consumedCounts.value = new Map(Object.entries(powerUsesSpent ?? {}).filter(([k, v]) => k.startsWith('consumed:') && Number(v) > 0).map(([k, v]) => [k, Math.floor(Number(v))]));
  }

  // ── Rolling ───────────────────────────────────────────────

  function usePower(power: VttPower): PowerUseResult {
    let attackRoll: RollResult | null = null;
    let damageRoll: RollResult | null = null;

    if (power.computedAttackExpression) {
      // Extract dice expression (before "vs")
      const diceExpr = power.computedAttackExpression.replace(/\s*vs\s+\w+$/i, '').trim();
      attackRoll = parseDiceExpression(diceExpr);
      attackRoll.label = `${power.name}: ${power.computedAttackExpression}`;
    }

    if (power.computedDamageExpression) {
      damageRoll = parseDiceExpression(power.computedDamageExpression);
      damageRoll.label = `${power.name} damage`;
    }

    // Track usage for encounter/daily powers (a consumable item card rides the daily path and counts down its stack)
    if (power.usage === 'encounter' || power.usage === 'daily') {
      markPowerUsed(power.id);
    }

    return {
      power,
      attackRoll,
      damageRoll,
      isCritical: attackRoll?.isCritical ?? false,
      isFumble: attackRoll?.isFumble ?? false,
    };
  }

  // ── Rests ─────────────────────────────────────────────────

  function shortRest(): void {
    // Refresh encounter powers
    for (const p of encounterPowers.value) {
      unmarkPowerUsed(p.id);
    }
  }

  function extendedRest(): void {
    // Refresh all powers — a drunk potion is gone, so a spent consumable stays spent (0.8.344).
    // 0.8.353 (B-HYB3): an assassin poison vial is the exception — "expires if it isn't used before the start of your next
    // extended rest", and the rest prepares the day's vials again (utils/tablePoisonVials `consumed:poison:` cards).
    for (const id of [...usedPowers.value]) if (!id.startsWith('consumed:') || id.startsWith('consumed:poison:')) usedPowers.value.delete(id);
    for (const id of [...consumedCounts.value.keys()]) if (id.startsWith('consumed:poison:')) consumedCounts.value.delete(id);
    // 0.8.353 (O-ITEMS2): a stack's partial count stays with the stack (shared rules/liveState `extendedRestPatch` agrees);
    // the day's poison vials (B-HYB3) are prepared again, so their spent counts go.
    usesSpent.value = Object.fromEntries(Object.entries(usesSpent.value).filter(([k]) => k.startsWith('consumed:') && !k.startsWith('consumed:poison:')));
  }

  return {
    powers,
    sheetPowers,
    enginePowers,
    atWillPowers,
    encounterPowers,
    dailyPowers,
    utilityPowers,
    usedPowers,
    usesSpent,
    usesLeftOf,
    refundPowerUsed,
    isPowerUsed,
    markPowerUsed,
    unmarkPowerUsed,
    consumableLeft,
    itemCards,
    syncFromLiveState,
    usePower,
    shortRest,
    extendedRest,
    scores,
    halfLevel,
    weaponName,
    weaponDice,
    enhancementBonus,
    implementItem,
    emptyHand,
  };
}
