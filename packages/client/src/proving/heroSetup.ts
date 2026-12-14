/**
 * Proving Grounds — a seated hero as an engine combatant.
 *
 * `buildHeroSetup` turns a clone character (its saved payload + the
 * builder's cachedStats stamp + what the compendium says about every element
 * on it) into the engine's `PcSetup`, and a VERDICT for every line of combat
 * text on the sheet (Update 1, Phase 0: nothing silent):
 *
 *   powers      every power on the sheet through the SAME `usePowerUsage`
 *               math the power bar shows (attack bonus, damage expression,
 *               riders, enhancement, "Primary ability" resolved to the class's
 *               key ability), then through `compilePcPower` — the nested
 *               secondary / tertiary lines included (B10), synthesized basics
 *               tagged (B7).
 *   features    every class feature the build grants (the chosen options
 *               resolved from `resolvedChoices`, B2), every racial trait,
 *               theme, paragon-path and epic-destiny feature, and every feat,
 *               through `compileFeature` (the override table first, then the
 *               grammar).
 *   items       every EQUIPPED item's enhancement, critical line, property and
 *               power through `compileItem`: item powers land on the bar, the
 *               critical line becomes the weapon's crit dice.
 *   stamp       defenses, skills, surges, speed, stamped attack riders
 *               (`ridersToModifiers`) — the builder's numbers, re-read at
 *               every Start.
 *
 * The result carries `lines`: one `SheetLine` per line of text with its
 * verdict (automated / manual / no play effect / noted) and concept family,
 * which the Start summary prints grouped by verdict and the telemetry counts.
 * `notAutomated` is the noted subset in the shape the run log has always used.
 *
 * Headless: no component context needed (Vue refs only), so it also runs
 * for co-op partners' clones on the host. The compendium reads go through
 * the builder's own bundle cache (`loadEntryBundles`) and the batch
 * entry-details endpoint; the pure `buildHeroSetup` takes them as
 * `HeroSources` so tests feed fixtures.
 */

import { ref } from 'vue';
import { companionChanceTrait } from '@heroic4e/shared/combat/oGrammarC.js';
import { visionFromText } from '@heroic4e/shared/combat/lightVision1106.js';
import { dropChoiceModsClaimedByVariant } from '@heroic4e/shared/combat/riderChoice1106.js';
import type { FirestoreCharacter } from '../firebase.js';
import { loadCharacter } from '../firebase.js';
import { normalizeBuild } from '../utils/normalizeBuild.js';
import { deriveCompanionSetupFields, companionAbilityIncreasesFrom, companionInstanceId, rangerBeastBasicAttack, type SelectedCompanionProvider, type CompanionSourceFields } from '../utils/companionProviders.js';
import { baseEntryId } from '../utils/entryId.js';
import { isProficient } from '../utils/weaponProficient.js';
import { weaponCardMaps } from '../utils/weaponCardMaps.js';
import { isStandInWeapon, standInCoversPower, weaponStandInsFrom, type StandInPowerView, type WeaponStandIn } from '../utils/weaponStandIns.js';
import { IMPLEMENT_SLOTS, declaresImplementScope, fetchCurrentItemRules, withWeaplimentRules } from '../utils/weaplimentRules.js';
import { fetchPowerDetails, type PowerDetailMap } from '../utils/powerDetails.js';
import { featPowerSwapDetailKey, featPowerSwapFields, featPowerSwapFor, featPowerSwapsFrom } from './featPowerSwaps.js';
import { usePowerUsage, type PowerFieldModification, type VttPower } from '../composables/usePowerUsage.js';
import type { SavedBuild } from '../composables/useSaveLoad.js';
import { powerModifyRow } from './powerModifyRow.js';
import { selectKeywordGrants } from './selectKeywordGrants.js';
import type { StampedRider } from '@heroic4e/shared';
import type { EntryWithRules } from '@heroic4e/shared/interpreter/types.js';
import type { RuleNode } from '@heroic4e/shared';
import type {
  AbilityKey, AttackKind, AuraDef, BasicStandIn, Controller, CreatureSize, DefenseKey, Effect, ForcedMoveProne, Modifier, MonsterSetup, NoProvokeAttack, PcSetup, Position, PowerDef, Predicate, Speeds, StandingResist, TraitKey, TriggerDef, WeaponInfo, ZoneEffects,
} from '@heroic4e/shared/combat/types.js';
import { areaEnlargementsFrom, childCardPointer, compilePcPower, compileSurgeVariants, surgeUseNote, enlargedAreaOptions, keyAbilitiesOf, namedGrantsIn, stageLinesFrom, companionLinesFrom } from '@heroic4e/shared/combat/compilePcPower.js';
import { namedGrantGap } from '@heroic4e/shared/combat/engine/effects.js';
import { attachFollowUpFallback } from '@heroic4e/shared/combat/readers/conjurations-1103.js';
import { levelPlusParts } from '@heroic4e/shared/combat/attackParts.js';
import { siblingAttackBonus } from './siblingAttackBonus.js';
import { growAreaLine, retypeDamageText, retypeKeywords, stampedAreaGrowth, stampedDamageRetype, type StampedPowerRules } from '@heroic4e/shared/rules/powerRules.js';
import { selectScopedPowerUsages, selectScopedAbilityAlternatives } from '@heroic4e/shared/rules/selectPowerUsage.js';
import { droppedElementIds } from '@heroic4e/shared/rules/elementDrops.js';
import { grantedPowerLimit } from '@heroic4e/shared/combat/grantedPowerLimits.js';
import { PARAGON_PATH_CLASS, bindParagonPathClass, meleeOptionOf } from '@heroic4e/shared/combat/leaderGrammar1105.js';
import { prereqNamesClass } from './assassinPathPowers.js';
import { compileFeature, featureKeyOf, rewriteTargetsKey, tallyLines, triggerRewritesFrom, type FeatureKind, type LineVerdict, type SheetLine } from '@heroic4e/shared/combat/compileFeature.js';
import { heldElements, requiresMet, specialUsageModifies } from './specialUsageModifies.js';
import { foldSecondUseCards, hybridEncounterRuleLine } from './hybridSeatRules1106.js';
import { applyPoisonLines, applyTurnDamageChannels, defaultFetchPrereqs as fetchEntryPrereqs, heroPoisonsAndTurnDamage, isInertConsumableBlock, isWeaponCoating, type HeroPoisonSummary } from './heroPoisonsAndTurnDamage.js';
import type { TurnDamageChannel } from '@heroic4e/shared/combat/turnDamageChannels.js';
import { compileItem, weaponPropertiesFrom, itemPowerBlocks, type CompiledItem } from '@heroic4e/shared/combat/compileItemPower.js';
import { superiorImplementModifiers } from '@heroic4e/shared/combat/superiorImplement.js';
import { applyWeaponPropertyGrants, weaponDieOverrides, conditionSwapFrom, swapHitCondition, type ConditionSwap, type WeaponPropertyGrant } from '@heroic4e/shared/combat/traitSentences.js';
import { seatGripFor } from '@heroic4e/shared/combat/weaponGrip.js';
import { withoutCoveredMeleeSiblings } from '@heroic4e/shared/combat/engine/offHandMeleeHalf.js';
import { applyWeaponFeatureFlags, hasSuperiorImplementTraining, shieldingTriggers, stampHeldAreaBase, withImplementRange, withSpiritReach } from '@heroic4e/shared/combat/weaponFeatureRules.js';
import { unmetPropertyRequires } from '@heroic4e/shared/rules/propertyRequires.js';
import { isAlwaysActiveItemKind } from '@heroic4e/shared/rules/alwaysActiveItems.js';
import { withoutStampedDefenses } from './stampedItemDefenses.js';
import { collectPowerTextAdditions, powerTextAdditionsFor, type PowerTextAddition } from '@heroic4e/shared/rules/powerTextAdditions.js';
import { applyLevelScaling } from '@heroic4e/shared/combat/effectText.js';

/**
 * Update 1 (S4, item.consumableUsage — the matrix found it): a potion, an alchemical item, a whetstone or a
 * piece of ammunition sits in the pack with NO equipped slot (`inferEquipmentSlot` gives it none by design),
 * and the seat used to keep only slotted rows — so no consumable ever reached `compileItem`, the bar or the
 * Start summary. A carried item counts when its own card prints a power whose usage word is Consumable; a
 * spare weapon or armor in the pack still stays out (nothing on it is wielded or worn).
 */
/** 0.8.336: an item kind that is never equipped in a slot and is always on while carried — boons (Divine, Legendary,
 *  Sorcerer-King's; DMG2 p.138), wondrous items, grandmaster training and the Dark Sun psionic talents — as against a
 *  carried spare weapon or armour, which contributes nothing until it is equipped. 0.8.341: one reading shared with the
 *  builder's sheet (`@heroic4e/shared/rules/alwaysActiveItems`). */
export { isAlwaysActiveItemKind };

export function isCarriedConsumable(fields: Record<string, string> | null | undefined): boolean {
  if (!fields) return false;
  return itemPowerBlocks(fields).some(b => /\bconsumable\b/i.test(`${b.keyUsage} ${b.text.slice(0, 80)}`));
}
import { bindRangedBasic, dualWeaponArea, isRangedWeapon, rangedBasicFromWeapon, rangedBasicHand, rangedBasicWeaponPart } from '@heroic4e/shared/combat/setup.js';
import { classRoleOf, featureByName, ridersToModifiers, sourcePowerOwnsFeatureRuntime } from '@heroic4e/shared/combat/featureOverrides.js';
import { keyAbilityOverrides, parseKeyAbilityChannels, type PowerInfo, type WeaponContext } from '@heroic4e/shared';
import { familyOf, isNoPlayEffect, noteFamilyOf, RESIDUAL_RULE } from '@heroic4e/shared/combat/families.js';
import { stampDrift, describeDrift } from '../utils/statStaleness.js';
import { MONK_STRIKE_RE, MONK_UNARMED_STRIKE, UNARMED_DIE } from '../utils/unarmedAttack.js';
import { kiFocusAttuned, kiFocusProficient, type KiFocusChoice } from '../utils/kiFocusAttunement.js';
import { LookbehindFree, notBehind } from '@heroic4e/shared/rules/lookbehindFree.js';
import type { StampedSpellbookPair } from '@heroic4e/shared/rules/spellbookPairs.js';
import { applySpellbookGroups, type SheetCardSpan } from './spellbookGroups.js';
import { weaponGroupList } from '../utils/weaponGroups.js';

/**
 * 0.8.348 D-RUNS: the seat's own initiative bonus. The stamp's total is the
 * sheet's (utils/sheetInitiative.ts) and already holds the warlord's Combat Leader row (+2, or Combat Commander's
 * Charisma/Intelligence number). The engine rolls initiative as the seat's bonus PLUS every always-on initiative
 * modifier, and hands a modifier whose source names a leader to every ally (engine/turns.ts rollInitiative) — so the
 * Combat Leader modifier the override compiles carries the stamp's own row, and that row comes out of the seat's bonus.
 * A stamp without the Misc rows (tests, very old saves) keeps the previous reading.
 */
export function seatInitiative(stamp: HeroStamp | undefined, modifiers: Modifier[], estimate: number): number {
  if (typeof stamp?.initiative !== 'number') return estimate;
  const leaderRows = (stamp.initiativeMisc ?? []).filter(r => /\bcombat leader\b/i.test(r.source) && r.value > 0);
  const leaderMods = modifiers.filter(m => m.applies === 'initiative' && m.predicate.kind === 'always' && /leader/i.test(m.source));
  if (!leaderRows.length || !leaderMods.length) return stamp.initiative;
  const share = Math.max(...leaderRows.map(r => r.value));
  leaderMods[0].value = share;
  for (const extra of leaderMods.slice(1)) extra.value = 0;
  return stamp.initiative - share;
}

/** The builder's save-time stamp (cachedStats). Every field optional:
 *  pre-stamp saves fall back to estimates, like the VTT does. */
export interface HeroStamp {
  size?: string;
  maxHp?: number;
  surgesPerDay?: number;
  surgeValue?: number;
  powerPoints?: number;
  speed?: number;
  abilities?: Record<string, number>;
  trainedSkills?: string[];
  initiative?: number;
  /** 0.8.348 D-RUNS: the sheet's Initiative Misc rows (utils/sheetInitiative.ts) — the Combat Leader row is the share the
   *  engine gives allies, and it is taken out of the seat's own bonus so the warlord does not count it twice. */
  initiativeMisc?: Array<{ value: number; type: string | null; source: string }>;
  grantedPowers?: Array<{ id: string; name: string }>;
  /** 0.8.354 (uUt8YDIx): the spellbook's pairs — two spells known for one slot (cachedStats.spellbookPairs). */
  spellbookPairs?: StampedSpellbookPair[];
  /** 0.8.345: the sheet's ":key ability" channels, raw (cachedStats.keyAbilityChannels) — the basic
   *  attack cards and the synthesized melee basic roll the ability the sheet rolls (Attack Finesse, Melee Training). */
  keyAbilityChannels?: Array<{ key: string; value: string; sourceName: string; wieldedItemName?: string | null }>;
  defenses?: { ac: number; fortitude: number; reflex: number; will: number };
  beastFormDefenses?: { ac: number; fortitude: number; reflex: number; will: number };
  savingThrowBonus?: number;
  /** 0.8.359: 'Death Saves Count' when it is not three (a background's "four failed death saves to kill you"). */
  deathSavesToDie?: number;
  resistances?: Array<{ type: string; value: number; kind: 'resist' | 'vulnerable' }>;
  attackRiders?: StampedRider[];
  /** 0.8.327: the size and damage-retype buckets (@heroic4e/shared/rules/powerRules); absent on older saves. */
  powerRules?: StampedPowerRules;
  inherentEnhancement?: number;
  /** 0.8.318: the die an empty hand rolls when it is not 1d4 (a Large character, Bladed Fists); utils/unarmedAttack.ts. */
  unarmedDie?: string;
  /** Actual resolved save-time implement/weapon proficiencies; absent on legacy saves. */
  proficiencies?: string[];
  /** The item the interpreter resolved as the implement, when the entitlement
   *  lives on the CHARACTER (a Shaman's Totem Blade, an Artificer's Bow
   *  Caster) rather than on the item. Absent on saves written before it. */
  implementInternalId?: string;
  selectedCompanionProviders?: SelectedCompanionProvider[];
  skillMods?: Record<string, number>;
}

export interface HeroSeat {
  /** Engine combatant id = the hero's token id on the map. */
  id: string;
  characterId: string;
  ownerUid: string;
  pos: Position;
  roomId?: string | null;
  /** 'host' for the lease holder's own hero (no round trip), else player:<uid>. */
  controller: PcSetup['controller'];
}

/** One non-power element of the build with the text the compendium prints for it. */
export interface FeatureSource {
  id: string;
  name: string;
  kind: FeatureKind;
  text: string | null;
  /** The entry ships rule nodes (statadd / grant / select…): the stamp carries those. */
  hasBuilderRules: boolean;
  /** SC1: the rule nodes' tags — an element with only grants and selects is a carrier (compileFeature). */
  builderRuleTags?: string[];
  level?: number | null;
  owner?: string | null;
  /** pass69 (epic delve GAP-1): the plain-word choice the build recorded for this element — the weapon group of
   *  Weapon Expertise, the implement type of Implement Expertise. A choice recorded as a compendium id is a
   *  granted element and is followed by the grant graph instead; only a printed word reaches the compiler here. */
  choice?: string | null;
  /** 0.8.295: a Greater Style feat's "Associated Powers" field — the cards its stand-in sentence names. */
  associatedPowers?: string[];
}

/** One EQUIPPED item with its card fields. */
export interface ItemSource {
  id: string;
  name: string;
  fields: Record<string, string>;
  enhancement: number;
  slot: string | null;
  /** How many are carried (consumables stack; absent = 1). */
  quantity?: number;
  level?: number | null;
  category?: string | null;
  hasBuilderRules: boolean;
  /** The row's own rule nodes, as the save froze them. Read for the `requires`
   *  gate on a property rule (0.8.309): a superior implement's extra property
   *  is written `requires "Superior Implement Training (<base>)"`, and the
   *  seat's stamp has to honour that the same way the sheet does. */
  rawRules?: RuleNode[];
  /** The enchantment template's card, when the item is a base + template compose. */
  enchantment?: { id: string; name: string; fields: Record<string, string>; hasBuilderRules: boolean; rawRules?: RuleNode[] } | null;
  /** 0.8.353 (B-HYB3): a vial an assassin's recipe makes (Poison Use) — its cards carry `PowerDef.assassinPoison`. */
  assassinPoison?: boolean;
}

/** What the compendium says about the build's non-power elements (fetched by
 *  `loadHeroSources`, fed as fixtures by tests). */
export interface HeroSources {
  /** Canonical selected race size for saves predating the size stamp. */
  size?: CreatureSize;
  /** 0.8.349 (D-ITEMS — Eladrin Boots: "or up to 10 if you're an eladrin"): the selected race's name, for item lines that
   *  print a race. */
  raceName?: string;
  /** 0.8.353 (O-ITEMS2, plan decision 11): the race's Vision field ("Low-light", "Darkvision") — how the hero sees in dim
   *  light and darkness (`PcSetup.vision`). */
  vision?: 'lowLight' | 'darkvision';
  companionProviders?: Array<{ provider: SelectedCompanionProvider; source: CompanionSourceFields | null }>;
  /** 0.8.317: power cards the grant graph hands out that the stamp's `grantedPowers` does not carry (see
   *  `grantedPowerCards`) — offered to the creature readers only. */
  grantedPowerCards?: Array<{ id: string; name: string; fields: Record<string, string> }>;
  features: FeatureSource[];
  items: ItemSource[];
  /** Selected source-root modifications keyed by lowercase power name. */
  powerModifications?: Map<string, PowerFieldModification[]>;
  /** "Add text to power" lines a feat/feature/race puts on a named card
   *  (0.8.309). Folded into the card's Effect text so the compiler reads
   *  what it can and the seat reports the rest. */
  powerTextAdditions?: PowerTextAddition[];
  /** A root's `<power>:damage` textstring channel — extra damage on ONE named power — keyed by the lowercase
   *  power name or internal id it names. See `powerDamageChannelsFrom`. */
  powerDamageChannels?: Map<string, PowerDamageChannel[]>;
  /** Hybrid Class internal id → the base class id the corpus's own
   *  `_BaseClass` names, for the build's own halves. The implement resolver
   *  matches the authored weapliment rows, which name the base class alone,
   *  through it. */
  hybridBaseClassIds?: Record<string, string>;
  /** 0.8.363 (E, 95lkHNlq): base class id (`_BaseClass`) → the class's name, from the build's Hybrid Class entries
   *  ("Hybrid Fighter" → "Fighter"). The seat names a hybrid's power classes with it. */
  hybridBaseClassNames?: Record<string, string>;
  /** 0.8.363 (E, 95lkHNlq): a hybrid's paragon path and its prerequisite line (read only for a hybrid with a path). */
  paragonPath?: { id: string; prereqs: string | null };
  /** Entry id → the equipment-details service's CURRENT rule nodes, for
   *  equipped rows whose saved rules carry no implement declaration but whose
   *  compendium row does. Only the rows that actually declare one are here. */
  itemRules?: Record<string, RuleNode[]>;
  /** Entry id → the implement TYPE the row counts as (`_ImplementEquiv`), for
   *  equipped rows whose save predates the field. The character's implement
   *  proficiency still gates it. */
  itemImplementEquiv?: Record<string, string>;
  /** Fetch problems, as sheet warnings (never fatal: the seat still starts). */
  warnings?: string[];
  /** 0.8.351 (B-HYB2): the once-per-turn extra-damage channels of the build's tier elements (Attack Finesse's
   *  "+1d8 once per turn") — seated as hit triggers (`turnDamageTriggers`). */
  turnDamageChannels?: TurnDamageChannel[];
  /** 0.8.351 (B-HYB2): the assassin poisons the build prepares (heroPoisonsAndTurnDamage.ts) — the vials ride
   *  `items`; this says which slot powers were recipes taken in place of a daily, and what the seat carries. */
  poison?: HeroPoisonSummary;
}

export interface HeroBuildResult {
  setup: PcSetup;
  /** Every line of combat text on the sheet with its verdict (the Start summary). */
  lines: SheetLine[];
  /** Lines the compilers could not express, per element (fail loud; the run log's shape). */
  notAutomated: Array<{ power: string; text: string; family: string }>;
  warnings: string[];
  /** Counts by verdict (the HUD's sheet line). */
  tally: Record<LineVerdict, number>;
}

const ABILITY_KEYS: AbilityKey[] = ['str', 'con', 'dex', 'int', 'wis', 'cha'];

/**
 * 0.8.345 (c46vHUEhASEjzQIHBCAe): the ability a basic attack rolls — Strength (melee) or Dexterity (ranged)
 * unless the sheet's ":key ability" channels (Attack Finesse's "Strength,Dexterity", Melee Training) allow another and
 * it is the better one, judged on the weapon in hand with the sheet's own matcher (powerMath). The sheet's basic
 * attack card goes through usePowerUsage (basicKeyAbilityFields); this is for the melee basic the seat synthesizes when
 * the sheet prints none.
 */
function basicAttackAbility(
  stamp: HeroStamp | undefined,
  basic: 'melee' | 'ranged',
  weapon: WeaponInfo | null | undefined,
  abilities: Record<AbilityKey, number>,
): AbilityKey {
  const base: AbilityKey = basic === 'melee' ? 'str' : 'dex';
  const raw = stamp?.keyAbilityChannels;
  if (!raw?.length) return base;
  const channels = parseKeyAbilityChannels(raw);
  if (!channels.length) return base;
  const wield = weapon ? ({
    name: weapon.name, baseName: weapon.name, groups: weapon.groups ?? [],
    handsRequired: weapon.twoHanded ? 'Two-handed' : 'One-handed',
    weaponCategory: weapon.ranged && !(weapon.heavyThrown || weapon.lightThrown) ? 'Military Ranged' : 'Military Melee',
    proficiencyBonus: 0, proficient: true, damageDice: weapon.dieExpr, enhancement: 0, isImplement: false,
  } as unknown as WeaponContext) : null;
  const info = { basicAttack: basic, keywords: [], attackLine: null, hitLine: null, attackType: basic } as unknown as PowerInfo;
  const allowed = keyAbilityOverrides(channels, info, wield, 'attack').filter((a: string): a is AbilityKey => a in abilities);
  const m = (k: AbilityKey): number => Math.floor(((abilities[k] ?? 10) - 10) / 2);
  return [base, ...allowed].reduce((a, b) => (m(b) > m(a) ? b : a));
}

function abilityMap(stamp: HeroStamp | undefined, build: unknown): Record<AbilityKey, number> {
  const out = {} as Record<AbilityKey, number>;
  const src: Record<string, number> = { ...(stamp?.abilities ?? {}) };
  if (Object.keys(src).length === 0) {
    const n = normalizeBuild(build);
    Object.assign(src, n?.baseAbilities ?? {});
  }
  for (const k of ABILITY_KEYS) {
    const cap = k.charAt(0).toUpperCase() + k.slice(1);
    out[k] = src[cap] ?? src[k] ?? src[k.toUpperCase()] ?? 10;
  }
  return out;
}

const mod = (score: number): number => Math.floor((score - 10) / 2);

/** Skill totals: the stamp's per-skill totals win; else ability + half
 *  level + training, the VTT's own fallback. */
function skillTotals(stamp: HeroStamp | undefined, abilities: Record<AbilityKey, number>, level: number, trained: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  const half = Math.floor(level / 2);
  const byAbility: Record<string, AbilityKey> = {
    Acrobatics: 'dex', Arcana: 'int', Athletics: 'str', Bluff: 'cha', Diplomacy: 'cha', Dungeoneering: 'wis',
    Endurance: 'con', Heal: 'wis', History: 'int', Insight: 'wis', Intimidate: 'cha', Nature: 'wis',
    Perception: 'wis', Religion: 'int', Stealth: 'dex', Streetwise: 'cha', Thievery: 'dex',
  };
  const trainedSet = new Set(trained.map(s => s.toLowerCase()));
  for (const [skill, ab] of Object.entries(byAbility)) {
    const stamped = stamp?.skillMods?.[skill];
    if (typeof stamped === 'number') { out[skill] = stamped; continue; }
    const isTrained = [...trainedSet].some(s => s.startsWith(skill.toLowerCase()));
    out[skill] = mod(abilities[ab]) + half + (isTrained ? 5 : 0);
  }
  return out;
}

/** Ranges for projectile and thrown weapons (PHB tables); the engine
 *  substitutes these for "Ranged weapon" powers. */
const WEAPON_RANGES: Array<{ re: RegExp; normal: number; long: number }> = [
  { re: /greatbow/i, normal: 25, long: 50 },
  { re: /longbow/i, normal: 20, long: 40 },
  { re: /shortbow/i, normal: 15, long: 30 },
  { re: /superior crossbow/i, normal: 20, long: 40 },
  { re: /hand crossbow/i, normal: 10, long: 20 },
  { re: /repeating crossbow/i, normal: 10, long: 20 },
  { re: /crossbow/i, normal: 15, long: 30 },
  { re: /sling/i, normal: 10, long: 20 },
  { re: /javelin|spear/i, normal: 10, long: 20 },
  { re: /shuriken/i, normal: 6, long: 12 },
  { re: /dagger|handaxe|throwing hammer|dart/i, normal: 5, long: 10 },
  { re: /\bbow\b/i, normal: 20, long: 40 },
];

function weaponRange(name: string | null): { normal: number; long: number } | null {
  if (!name) return null;
  const hit = WEAPON_RANGES.find(w => w.re.test(name));
  return hit ? { normal: hit.normal, long: hit.long } : null;
}

// SB2: a staff implement is also a quarterstaff (PHB p. 209: two-handed, staff group, 1d8) — "Staff of Storms +2" swings.
// 0.8.336 (mWMj14RNZCGmueRR87X3 #1/#7): the HAND crossbow is one-handed (PH p.219: "Hand crossbow … One-handed"),
// and the bare "crossbow" word had marked it two-handed — the seat then read the dagger in the other hand as blocked by a
// two-handed weapon, deleted the melee basic attack and told the rogue she could not charge. The printed Hands Required
// on the card, when it is known, outranks the name (`weaponInfo`).
// 0.8.351 (O-OPS-B, Safari 16.0–16.3): the "not a hand crossbow" lookbehind `(?<!\bhand )crossbow` is a test now; the
// words before and after it are tried in the same order.
const TWO_HANDED = new LookbehindFree([
  [/greatsword|greataxe|maul|halberd|glaive|longspear|greatbow|longbow|shortbow/i],
  [/crossbow/i, notBehind(/\bhand $/i, 6)],
  [/greatspear|falchion|fullblade|execution axe|mordenkrad|quarterstaff|\bstaff\b|scythe|bastard sword \(two/i],
]);
/** SB2: the dual label a "Melee or Ranged weapon" card prints (Twin Strike). */

/**
 * pass69 synergy GAP-6/7/12/13: take a baked stamped-damage total back out of a computed damage expression
 * ("2d4+7" minus 2 -> "2d4+5"), so the engine can restore the same riders as runtime modifiers without paying
 * them twice. The dice are untouched; only the flat term moves, and it disappears when it reaches zero. The
 * sheet keeps the full expression — the player should see the number the card really deals.
 */
export function withoutBakedDamage(expr: string | null | undefined, baked: number): string | null {
  if (!expr) return expr ?? null;
  if (!baked) return expr;
  const m = /^(.*?)([+-]\d+)?$/.exec(expr.trim());
  if (!m) return expr;
  const dice = m[1];
  const flat = (m[2] ? parseInt(m[2], 10) : 0) - baked;
  if (!dice) return String(flat);
  return flat === 0 ? dice : `${dice}${flat > 0 ? '+' : ''}${flat}`;
}

/**
 * 0.8.317 (E1 fix round): the other half of `withoutBakedDamage`. A card compiled from its OWN Hit line (the off-hand
 * lines, the "Melee or Ranged" cards) set the sheet's number aside, and with it any damage rider baked into that
 * number that the engine does not restore at runtime (its runtime modifier is withheld from this very power). The
 * rider is added back to the damage the line compiles to — the card's primary damage, which every swing rolls.
 */
export function keepBakedDamage(def: PowerDef, amount: number): void {
  if (!amount) return;
  const primary = def.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target') && !e.damage.extra);
  if (primary) primary.damage.flat = (primary.damage.flat ?? 0) + amount;
}

const DUAL_ATTACK_TYPE =/melee\b[^,;]*\bor\s+ranged|ranged\b[^,;]*\bor\s+melee/i;
/** 0.8.319: the one card a hero's hands bind (`PowerDef.weaponBound`) — the Ranged Basic Attack itself. */
const RBA_NAME = /^\s*ranged basic attack\s*$/i;
const HIGH_CRIT = /greataxe|scythe|falchion|execution axe|mordenkrad|greatspear|spiked chain|kukri|katar|halberd|glaive|longbow \(high|shuriken|sling|hand crossbow/i;
const BRUTAL = /execution axe|mordenkrad|fullblade|greatbow/i;

/** Update 1 (S3, item.critDice): everything a magic item's Critical line says — the dice, the type they carry,
 *  the alternates under a predicate and the riders it applies on a crit. `compileItem` builds it. */
type CritLineCarry = Pick<WeaponInfo, 'critRange' | 'critDieExpr' | 'critDieType' | 'critAlternates' | 'critRiders'>;

function critCarry(c: CompiledItem): CritLineCarry | null {
  if (!c.hasCriticalLine && c.critRange == null && !c.critDieExpr && !c.critDieType && !c.critAlternates?.length && !c.critRiders?.length) return null;
  return {
    ...(c.critRange != null ? { critRange: c.critRange } : {}),
    ...(c.hasCriticalLine || c.critDieExpr ? { critDieExpr: c.critDieExpr } : {}),
    ...(c.critDieType ? { critDieType: c.critDieType } : {}),
    ...(c.critAlternates?.length ? { critAlternates: c.critAlternates } : {}),
    ...(c.critRiders?.length ? { critRiders: c.critRiders } : {}),
  };
}

/** The crit fields a WeaponInfo carries: the item's own Critical line, else the PHB default (+1d6 per plus). */
function critFields(crit: CritLineCarry | null, enhancement: number): CritLineCarry {
  const expr = crit?.critDieExpr !== undefined ? crit.critDieExpr : (enhancement > 0 ? `${enhancement}d6` : null);
  return { ...(crit ?? {}), ...(expr ? { critDieExpr: expr } : {}) };
}

/**
 * Update 1 (S4, item.weaponProperty): the weapon the engine swings. Its flags come from the compendium
 * item's own Properties / Range / Hands Required fields through `weaponPropertiesFrom` — versatile,
 * defensive, high crit, brutal, reach, heavy and light thrown, load, small, stout, the printed range and
 * two-handedness — never from a list of weapon names. The name regexes below stay only as the fallback for
 * a build whose item card did not load (a fixture, an offline seat).
 */
function weaponInfo(name: string | null, dieExpr: string, enhancement: number, group: string | undefined, crit?: CritLineCarry | null, fields?: Record<string, string> | null,
  /** 0.8.317 (E1 fix round): false when the build is known NOT to be proficient with this weapon — its proficiency
   *  bonus is then 0, the sheet workup's rule (`ctx.proficient`). Undefined keeps the printed bonus. */
  proficient?: boolean): WeaponInfo | null {
  if (!name) return null;
  // Older saved equipment can omit the singular group while the loaded card
  // still carries its canonical category. Preserve explicit saved metadata.
  const groupText = group?.trim() || fields?.Group || fields?.['Weapon Group'] || '';
  // 0.8.359: read through `weaponGroupList` — a saved whip says group "Whip", which is no group (it is a flail).
  const groups = weaponGroupList(groupText);
  // SB2: a staff implement wielded as the weapon is of the staff group (the sheet's implement row names no group).
  if (groups.length === 0 && /\bstaff\b/i.test(name)) groups.push('staff');
  const fromCard = fields && Object.keys(fields).length ? weaponPropertiesFrom(fields) : null;
  const byName: Partial<WeaponInfo> = {
    ...(HIGH_CRIT.test(name) ? { highCrit: true } : {}),
    ...(BRUTAL.test(name) ? { brutal: 1 } : {}),
    reach: /longspear|glaive|halberd|spiked chain|whip/i.test(name) ? 2 : 1,
    ranged: weaponRange(name),
    // 0.8.295: the name table's thrown weapons carry their thrown flag too, so a card-less seat does not read a
    // dagger's range as a ranged weapon (`isRangedWeapon`).
    ...(/dagger|dart|shuriken/i.test(name) ? { lightThrown: true } : /handaxe|throwing hammer|javelin/i.test(name) ? { heavyThrown: true } : {}),
    // 0.8.336: a card that prints "One-Handed" is one-handed whatever the name says (the hand crossbow).
    ...(TWO_HANDED.test(name) && !/one-?handed/i.test(fields?.['Hands Required'] ?? '') ? { twoHanded: true } : {}),
  };
  const props = fromCard
    ? { ...byName, ...stripUndefined(fromCard), ...(fromCard.ranged === undefined && byName.ranged ? { ranged: byName.ranged } : {}) }
    : { properties: [] as string[], ...byName };
  // 0.8.317 (E1): the card's printed proficiency, so an off-hand swing can pay the difference from the main weapon's.
  // E1 fix round: credited only where the character is proficient (0 when the build says it is not).
  const printed = parseInt(String(fields?.['Proficiency Bonus'] ?? ''), 10);
  const proficiency = printed > 0 ? (proficient === false ? 0 : printed) : null;
  return { name, dieExpr, groups, ...props, enhancement, ...(proficiency != null ? { proficiency } : {}), ...critFields(crit ?? null, enhancement) } as WeaponInfo;
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/**
 * sHlLtCzaugYjDO3VJ3LA: a double weapon's Full Text sometimes names its secondary end's own die where the
 * "Damage" field only carries the primary's ("a heavy axe head at one end (dealing d12 damage) and a sharp
 * spear point at the base of the haft (dealing d6 damage)" — the urgrosh). When two distinct dice are
 * printed this way, the one that isn't the primary's is the secondary end's; when the card prints only one
 * (the double axe/sword/flail/scimitar all share one die across both ends), there is nothing to find here
 * and the caller falls back to the primary's own die.
 */
function secondDieFrom(fields: Record<string, string> | null | undefined, primaryDie: string): string | null {
  const text = String(fields?.['Full Text'] ?? '');
  const dice = [...text.matchAll(/dealing\s+(\d*d\d+)\s+damage/gi)].map(m => (/^\d/.test(m[1]) ? m[1] : `1${m[1]}`));
  const other = dice.find(d => d.toLowerCase() !== primaryDie.toLowerCase());
  return other ?? null;
}

/**
 * Update 1 (S4, resource.powerPoints): the augment tiers a power's compendium card prints. The `Augment`
 * field lists the costs ("1, 2") and each tier's own lines sit in keys of the form "<Field> (Augment N)".
 * One entry per cost, its fields keyed by the bare field name, exactly as `PcPowerInput.augmentLines` wants.
 */
export function augmentLinesFrom(fields: Record<string, string> | undefined): Array<{ cost: number; fields: Record<string, string> }> | null {
  if (!fields) return null;
  const byCost = new Map<number, Record<string, string>>();
  for (const [key, value] of Object.entries(fields)) {
    const m = /^\s*(.+?)\s*\(Augment\s+(\d+)\)\s*$/i.exec(key);
    if (!m || typeof value !== 'string' || !value.trim()) continue;
    const cost = parseInt(m[2], 10);
    const bag = byCost.get(cost) ?? {};
    bag[m[1].trim()] = value;
    byCost.set(cost, bag);
  }
  // A cost the `Augment` field lists but prints no line for is still a tier the seat can pick (it is only
  // the keyword's own cost); a cost with lines but no listing is still a tier. Both are kept.
  for (const raw of String(fields['Augment'] ?? '').split(/[,;]/)) {
    const n = parseInt(raw.trim(), 10);
    if (Number.isFinite(n) && !byCost.has(n)) byCost.set(n, {});
  }
  if (byCost.size === 0) return null;
  return [...byCost.entries()].sort((a, b) => a[0] - b[0]).map(([cost, f]) => ({ cost, fields: f }));
}

/**
 * Update 1 (S4, resource.powerPoints): the psionic power-point pool. PHB3's Psionic Augmentation prints
 * the table the compendium carries verbatim — "You start with 2 power points. You gain 2 additional power
 * points at 3rd and 7th level, 1 additional power point at 13th level, and 2 additional power points at
 * 17th, 21st, 23rd, and 27th level." A build is psionic when one of its powers is augmentable (the
 * Augmentable keyword put it on the 'pp' pool), never because of its class name.
 */
const POWER_POINT_TABLE: Array<{ level: number; gain: number }> = [
  { level: 1, gain: 2 }, { level: 3, gain: 2 }, { level: 7, gain: 2 }, { level: 13, gain: 1 },
  { level: 17, gain: 2 }, { level: 21, gain: 2 }, { level: 23, gain: 2 }, { level: 27, gain: 2 },
];

export function powerPointsByLevel(level: number): number {
  return POWER_POINT_TABLE.reduce((n, row) => level >= row.level ? n + row.gain : n, 0);
}

/** Update 1 (S3, item.critDice): the equipped magic implement, so an implement power's critical hit rolls the
 *  implement's Critical line the way a weapon power rolls the weapon's. It has no [W] die of its own. */
/** 0.8.332 (Harrowing Swarm Stalker): the `self.wielding` word for a weapon phrase a feat names ("light blade"). */
function wieldingWordOf(phrase: string): 'lightBlade' | 'heavyBlade' | 'bow' | 'crossbow' | 'sling' | 'shuriken' | 'twoHanded' | 'shield' | null {
  const p = phrase.trim().toLowerCase();
  if (/\blight blade\b/.test(p)) return 'lightBlade';
  if (/\bheavy blade\b/.test(p)) return 'heavyBlade';
  if (/\bcrossbow\b/.test(p)) return 'crossbow';
  if (/\bbow\b/.test(p)) return 'bow';
  if (/\bsling\b/.test(p)) return 'sling';
  if (/\bshuriken\b/.test(p)) return 'shuriken';
  if (/\btwo-?handed\b/.test(p)) return 'twoHanded';
  if (/\bshield\b/.test(p)) return 'shield';
  return null;
}
/** The predicate without its `self.wielding: what` leaves; the same object when it has none, undefined when nothing is left. */
function withoutWielding(p: Predicate, what: string): Predicate | undefined {
  if (p.kind === 'self.wielding') return p.what === what ? undefined : p;
  if (p.kind === 'and') {
    const all = p.all.map(q => withoutWielding(q, what)).filter((q): q is Predicate => !!q);
    if (all.length === p.all.length && all.every((q, i) => q === p.all[i])) return p;
    return all.length === 0 ? undefined : all.length === 1 ? all[0] : { kind: 'and', all };
  }
  return p;
}

/** 0.8.369 (zscinBIK): the requirement word a `self.wielding` leaf stands for (utils/weaponStandIns `for`). */
const WIELDING_WORD: Partial<Record<string, string>> = { lightBlade: 'light blade', heavyBlade: 'heavy blade', bow: 'bow', crossbow: 'crossbow', sling: 'sling', shuriken: 'shuriken' };

/** 0.8.369 (zscinBIK): "the weapon the attack is made with is one of the stand-in's" — a named weapon, a group, and
 *  "one-handed" when the feature says so (Versatile Duelist's "a one-handed heavy blade"). */
function standInWeaponPredicate(s: WeaponStandIn): Predicate | null {
  const any: Predicate[] = [];
  if (s.names.length) any.push({ kind: 'weaponName', any: [...s.names] });
  if (s.groups.length) any.push({ kind: 'weaponGroup', any: [...s.groups] });
  if (!any.length) return null;
  const w: Predicate = any.length === 1 ? any[0] : { kind: 'or', any };
  return s.oneHanded ? { kind: 'and', all: [w, { kind: 'self.wielding', what: 'oneHanded' }] } : w;
}

/**
 * 0.8.369 (zscinBIK — a rogue with Versatile Duelist was refused "You must be wielding a light blade" with a broadsword in
 * hand): a power's wielding requirement met by a stand-in the character has, too. Each `self.wielding` leaf a stand-in
 * covers for this power ("light blade" for a rogue power) becomes "that, or the attack is made with one of the stand-in's
 * weapons". Applied only when `heldStandsIn` says the main weapon is one (the seat is rebuilt on every gear change), so a
 * hand that holds no stand-in keeps the engine's own choice of hand ("a light blade" in the off hand still answers).
 * Returns the predicate unchanged (the same object) when nothing applies, and the features that widened it.
 */
export function withWeaponStandIns(
  p: Predicate,
  standIns: readonly WeaponStandIn[],
  power: StandInPowerView,
  heldStandsIn: (s: WeaponStandIn) => boolean,
): { predicate: Predicate; via: string[] } {
  const via: string[] = [];
  const walk = (q: Predicate): Predicate => {
    if (q.kind === 'self.wielding') {
      const word = WIELDING_WORD[q.what];
      if (!word) return q;
      const alts = standIns.filter(s => s.for.includes(word) && standInCoversPower(s, power) && heldStandsIn(s))
        .map(s => { const pr = standInWeaponPredicate(s); if (pr && !via.includes(s.source)) via.push(s.source); return pr; })
        .filter((x): x is Predicate => !!x);
      return alts.length ? { kind: 'or', any: [q, ...alts] } : q;
    }
    if (q.kind === 'and') { const all = q.all.map(walk); return all.every((x, i) => x === q.all[i]) ? q : { kind: 'and', all }; }
    if (q.kind === 'or') { const any = q.any.map(walk); return any.every((x, i) => x === q.any[i]) ? q : { kind: 'or', any }; }
    return q;
  };
  const predicate = walk(p);
  return { predicate, via };
}

/**
 * 0.8.369 (zscinBIK): Sneak Attack with a stand-in's weapons — one more head on the Sneak Attack card per stand-in that
 * says so ("You can use a warhammer or a throwing hammer with Sneak Attack …"), sharing the card's once-per-turn
 * receipt. A one-handed qualifier is judged on the weapons held (the trigger filter has no "one-handed AND of this group"),
 * so the head names those weapons; "with that power" (Versatile Duelist) limits the head to the powers the stand-in
 * opened (`powerIds`); "one die fewer" (Street Thug) is the head's own dice. Returns the features applied.
 */
export function addSneakAttackStandIns(
  triggers: TriggerDef[],
  standIns: readonly WeaponStandIn[],
  held: ReadonlyArray<WeaponInfo | null | undefined>,
  openedPowers: ReadonlyMap<string, string[]>,
): string[] {
  const applied: string[] = [];
  for (const t of triggers) {
    if (t.feature !== 'sneakAttack' || t.when !== 'hit') continue;
    const { weaponGroups: _g, weaponName: _n, weaponOneHanded: _o, ...rest } = t.filter ?? {};
    void _g; void _n; void _o;
    for (const s of standIns) {
      if (!s.sneakAttack) continue;
      let names = [...s.names];
      let groups = [...s.groups];
      if (s.oneHanded) {
        names = held.filter((w): w is WeaponInfo => !!w && !w.shield && isStandInWeapon(s, { name: w.name, groups: w.groups, twoHanded: !!w.twoHanded }) === true).map(w => w.name);
        groups = [];
      }
      if (!names.length && !groups.length) continue;
      const powerIds = s.sneakAttack === 'powers' ? openedPowers.get(s.source) ?? [] : null;
      if (powerIds && !powerIds.length) continue;
      const dice = t.then.extraDamage?.dice;
      const m = s.sneakDiceLess && dice ? /^(\d+)d(\d+)$/.exec(dice) : null;
      const then = m ? { ...t.then, extraDamage: { ...t.then.extraDamage!, dice: `${Math.max(1, parseInt(m[1], 10) - s.sneakDiceLess!)}d${m[2]}` } } : undefined;
      t.also = [...(t.also ?? []), {
        when: 'hit',
        filter: { ...rest, ...(names.length ? { weaponName: names } : {}), ...(groups.length ? { weaponGroups: groups } : {}), ...(powerIds ? { powerIds } : {}) },
        ...(then ? { then } : {}),
      }];
      if (!applied.includes(s.source)) applied.push(s.source);
    }
  }
  return applied;
}

function implementInfo(name: string, enhancement: number, crit: CritLineCarry | null, groups: string[] = []): WeaponInfo {
  // 0.8.332 (5q7iSrscb83CUyYVhOXR — the Alfsair Spear as a druid's implement): a WEAPON used as the implement
  // keeps its weapon groups on the wield, so a "polearm or spear attack" (Polearm Momentum) made through it as an
  // implement is judged by the spear it is. A wand or an orb names no group and nothing changes for them.
  return { name, dieExpr: '', groups, properties: [], reach: 1, ranged: null, enhancement, ...critFields(crit, enhancement) };
}

// ── Sources: what the compendium says about the build ─────────────────────

const ID_RE = /^ID_[A-Z0-9_]+/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** S11 (E10): a homebrew element id — `homebrew:<packId>:<entryId>` (a synthesized child adds `#trait0`). */
const HOMEBREW_RE = /^homebrew:[^:]+:.+/;

/** One `<power>:damage` textstring channel: extra damage on the power it names. */
export interface PowerDamageChannel {
  /** Extra dice ("1d6") … */
  dice?: string;
  /** … or a flat extra ("+2"). */
  flat?: number;
  /** The root that carries the channel (a feat, a class feature). */
  source: string;
  sourceName: string;
}

/**
 * The compendium's `textstring` channel `<scope>:damage` with a dice or flat value — "Firepulse:damage" = "+1d6"
 * (Firepulse Master), "ID_FMP_POWER_5388:damage", "Armor of Wrath:damage" = "+2d6". Only a scope that names ONE
 * power is read here: a keyword scope ("fire:damage"), a weapon-group scope ("light blade group:damage") or a
 * basic-attack scope is the feature grammar's sentence, and reading it twice would pay it twice. Values the
 * engine has no single shape for ("ongoing 5 damage", "+1[W]") are left to the line's own verdict.
 */
export function powerDamageChannelsFrom(roots: Array<{ id: string; name: string; rules: EntryWithRules['rules'] }>): Map<string, PowerDamageChannel[]> {
  const out = new Map<string, PowerDamageChannel[]>();
  const GENERIC = /^(?:melee|ranged|close|area|weapon|implement|arcane|divine|martial|primal|psionic|shadow|elemental|ki|acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder|untyped|melee basic|ranged basic|basic|beast form|dragon breath|at-will|encounter|daily|healing|multiclass)$/i;
  for (const root of roots) {
    for (const rule of root.rules ?? []) {
      if (rule.tag !== 'textstring') continue;
      const a = (rule.attrs ?? {}) as Record<string, string>;
      const m = /^([^:]+):damage$/i.exec((a.name ?? '').trim());
      if (!m) continue;
      const scope = m[1].trim();
      // A scope with a comma or the word "group", or a bare keyword, is not one power.
      if (!scope || scope.includes(',') || /\bgroup$/i.test(scope) || GENERIC.test(scope) || scope.toLowerCase() === root.name.toLowerCase()) continue;
      const value = (a.value ?? '').trim();
      const dice = /^\+?\s*(\d+d\d+)$/i.exec(value);
      const flat = dice ? null : /^\+\s*(\d+)$/.exec(value);
      if (!dice && !flat) continue;
      const channel: PowerDamageChannel = { ...(dice ? { dice: dice[1].toLowerCase() } : {}), ...(flat ? { flat: parseInt(flat[1], 10) } : {}), source: root.id, sourceName: root.name };
      const key = scope.toLowerCase();
      out.set(key, [...(out.get(key) ?? []), channel]);
    }
  }
  return out;
}

/** Fold a power's damage channels into its compiled card as EXTRA damage on the attack: one roll, one intake,
 *  maximised with the rest on a critical hit, the attack's own damage type (Firepulse Master's "+1d6" is fire
 *  because Firepulse is). A card with no attack damage of its own has nothing for the extra to ride. */
export function foldPowerDamageChannel(def: PowerDef, channels: readonly PowerDamageChannel[]): void {
  // 0.8.330 (Acid Surge): a card whose printed attack the compiler moved into a stage made after its move (the attack
  // "against each creature whose space you enter") carries that attack — and its Hit line — on the stage.
  const card = def.attack ? def
    : def.secondary?.attack && def.secondary.text?.hit && def.secondary.text.hit === def.text?.hit ? def.secondary : null;
  if (!card || !card.hit.some(e => e.kind === 'damage' && !e.damage.extra)) return;
  for (const c of channels) {
    if (!c.dice && !c.flat) continue;
    card.hit.push({ kind: 'damage', damage: { ...(c.dice ? { dice: c.dice } : {}), ...(c.flat ? { flat: c.flat } : {}), type: [], extra: true } });
  }
}

/**
 * S11 (E10): a homebrew element's CARD, read from its bundle root. The bundle
 * builder keeps every editor field (Property, Power, Critical, Enhancement
 * Bonus, Weapon Group, Damage, Armor Bonus, …) plus the pack marker in
 * `specifics` — the marker is not a card line. The same fields an official
 * entry-details row carries, so `compileItem` reads both alike.
 */
/** 0.8.363 (E, 95lkHNlq): the trigger moments of the owner's own attack — on a hybrid, a class feature's triggers at these
 *  moments ride only that class's powers. */
const HYBRID_SCOPED_WHENS: ReadonlySet<string> = new Set(['hit', 'crit', 'miss', 'missedAll', 'afterAttack', 'attackMade', 'hitOnlyOne']);

/** 0.8.291 / 0.8.363 (E, 95lkHNlq): a HYBRID's class feature rides only that class's powers. Every trigger on
 *  the owner's OWN attack is scoped to the class — 0.8.291 scoped `hit` only, and Combat Challenge's mark rides
 *  `afterAttack`, so it marked on the druid half's attacks too. "… or your fighter paragon path powers" in the feature's
 *  own text adds the class-qualified paragon path word (`bindClassParagonPath`). */
export function scopeHybridClassTriggers(triggers: TriggerDef[], cls: string, featureText: string | null | undefined): void {
  const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const withPath = new RegExp(`\\b${escaped} paragon path (?:attack )?powers?\\b`, 'i').test(featureText ?? '');
  for (const t of triggers) {
    if (!HYBRID_SCOPED_WHENS.has(t.when) || (t.who && t.who !== 'self')) continue;
    t.filter = { ...(t.filter ?? {}), powerClass: [cls, ...(withPath ? [`${PARAGON_PATH_CLASS}:${cls}`] : [])] };
  }
}

/** 0.8.363 (E, 95lkHNlq: Combat Challenge (Hybrid) "your fighter powers or your fighter paragon path powers"):
 *  the class-qualified paragon path word (`$paragonpath:<class>`) becomes the held path's power classes when the path's
 *  prerequisite names that class (a fighter paragon path), and is dropped otherwise (Blood Moon Stalker, "Druid, wild
 *  shape power", is no fighter path). Returns the classes whose word was bound to a path. */
export function bindClassParagonPath(triggers: Array<{ filter?: { powerClass?: string[] } }>, pathClasses: readonly string[], prereqs: string | null | undefined): string[] {
  const bound = new Set<string>();
  const prefix = `${PARAGON_PATH_CLASS}:`;
  for (const t of triggers) {
    const pc = t.filter?.powerClass;
    if (!pc?.some(x => x.startsWith(prefix))) continue;
    const next: string[] = [];
    for (const x of pc) {
      if (!x.startsWith(prefix)) { next.push(x); continue; }
      const cls = x.slice(prefix.length);
      if (pathClasses.length && prereqNamesClass(prereqs, new Set([cls]))) { next.push(...pathClasses.map(c => c.toLowerCase())); bound.add(cls); }
    }
    t.filter = { ...t.filter, powerClass: [...new Set(next)] };
  }
  return [...bound];
}

const RESIST_DAMAGE_TYPES = new Set(['all', 'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder']);
/** 0.8.330 (lane pn-wrong-auto-3, Shield of Deflection): the sheet's stamped resistances as the engine holds them. The
 *  Character Builder writes "resist 5 to all damage from ranged attacks and area attacks" as `resist:ranged` and
 *  `resist:area` (Shield of Deflection, Focused Shield, Bradley's Barrier of Steel, Manshoon's Bloodmask, Wyrmspike's
 *  "close attacks"/"area attacks"); the seat took "ranged" for a damage TYPE, which no packet carries, and the
 *  resistance never applied. An attack kind is a resistance to all damage from that kind of attack (`attackKind`). A
 *  name that is neither a damage type nor an attack kind ("dragons", "dragon breath") is not applied and is said. */
export function standingResistFromStamp(entries: Array<{ type: string; value: number; kind: 'resist' | 'vulnerable' }>, warnings: string[]): StandingResist[] {
  const out: StandingResist[] = [];
  for (const r of entries) {
    if (r.kind !== 'resist' || !(r.value > 0)) continue;
    const type = r.type.toLowerCase().trim();
    const kind = /^(melee|ranged|close|area)(?: attacks?)?$/.exec(type);
    if (kind) { out.push({ type: 'all', value: r.value, attackKind: [kind[1] as AttackKind] }); continue; }
    if (type.split(/\s*(?:,|\band\b)\s*/).filter(Boolean).every(t => RESIST_DAMAGE_TYPES.has(t))) { out.push({ type, value: r.value }); continue; }
    warnings.push(`resist ${r.value} ${r.type} on the sheet is not applied in the delve (not a damage type or a kind of attack) — apply it by hand`);
  }
  return out;
}

/** 0.8.363 (E, IAPhojSU: Quick Wild Shape "You can use your wild shape power as a free action during your
 *  turn"): each named card costs the feature's action. A toggle form is left by using the same card, so the new price
 *  covers both directions (engine/commands.ts `EndEffect` → `toggleFormPower`). A change never makes a card dearer; the
 *  cheapest wins. "During your turn" keeps a free action off other creatures' turns (`PowerDef.ownTurnOnly`). */
export function applyPowerActionChanges(
  powers: PowerDef[],
  changes: ReadonlyArray<{ power: string; action: 'free' | 'minor' | 'move'; ownTurnOnly?: boolean; source: string }>,
  lines: SheetLine[],
): void {
  const rank: Record<string, number> = { free: 0, minor: 1, move: 2, standard: 3 };
  for (const pa of changes) {
    for (const p of powers) {
      if (p.name.toLowerCase().replace(/\s*\(hybrid\)\s*$/, '').trim() !== pa.power) continue;
      if ((rank[p.action] ?? 9) <= rank[pa.action]) continue;
      p.action = pa.action;
      if (pa.ownTurnOnly && pa.action === 'free') p.ownTurnOnly = true;
      lines.push({ source: pa.source, kind: 'feat', text: `${p.name}: a ${pa.action} action${pa.ownTurnOnly ? ' on your turn' : ''}`, verdict: 'automated', via: 'grammar', note: `${pa.source}: ${p.name} costs a ${pa.action} action${pa.ownTurnOnly ? ' during your turn' : ''}` });
    }
  }
}

/** 0.8.290 (NNIxfsJAhYQLJFu0l0bo): a card's FEATURE-KEYED lines. The sorcerer's Spell Source riders
 *  are printed under the feature's own name (" Wild Magic": "If you rolled an even number for the primary attack
 *  roll, make a secondary attack"; " Storm Magic": "You can apply your Storm Power bonus either to…") and apply
 *  only to a character who HAS that feature. Nothing read them: Chaos Bolt's secondary attack never existed at
 *  the table. A field whose (trimmed) name is one of this character's features is more Effect text for the
 *  compiler; what the grammar cannot express is then noted on the sheet rather than dropped.
 *  0.8.330 (lane pn-wrong-auto-3): the Effect-line fold of a card with no Hit line. The seat places every keyed line
 *  under the line it belongs to (`placeFeatureRiderLines`) — on a card that prints a Hit, this fold had put a hit's
 *  rider on the Effect line, where a miss applied it too. */
export function withFeatureRiderLines(
  effectLine: string | null | undefined, fields: Record<string, string> | null | undefined, features: ReadonlyArray<{ name: string }>,
  /** 0.8.330: lowercase feature names left out — the per-use alternatives `featureRiderOptions` seats as their own cards. */
  skip?: ReadonlySet<string>,
  /** 0.8.330 (review fix B3): the character's level — each part's "Level N:" tiers are resolved on their own (`tierParts`). */
  level?: number,
): string | null {
  return placeFeatureRiderLines({ effectLine: effectLine ?? null }, fields, features, skip, level).card.effectLine ?? null;
}

/**
 * 0.8.330 (lane pn-wrong-auto-3): the line of the card a FEATURE-KEYED line belongs under. The book prints it under the
 * line it changes ("Warlord's Favor … Hit: … Tactical Presence: The bonus equals 1 + your Intelligence modifier."; the
 * mirror's raw XML keeps that order, the seat's fields do not), and `withFeatureRiderLines` had folded every one onto
 * the Effect line — so on the 600-odd cards that print a Hit and no Effect, a hit's rider landed on a miss too. Read off
 * the card's shape and the line's own words, in this order:
 *   - no Hit line: the use's (the Effect), as before;
 *   - "even if you miss", "whether you hit or miss": the use's; "On a miss, …": the miss's ('miss', the words dropped);
 *     any other word of a miss ("the attack you cause with a miss"): a rider of what the miss does, NOT placed ('note');
 *   - "On a hit, …", "If you hit, …", extra damage to the card's own attack: the hit's;
 *   - the use itself rather than its result — its range, origin, targets, the defense it targets, a bonus to its own
 *     attack roll, "for this attack", staying hidden, a keyword, the channel divinity limit: the use's;
 *   - a Hit and no Effect: the hit's — but on a card that also prints a Miss, a lasting effect "until the end of the
 *     encounter" is the use's, and a line leaning on what only the Miss names ("the ally", a reroll) is not placed;
 *   - a Hit and an Effect: the Effect, unless the line leans on what only the Hit holds — "the number of squares you
 *     push the target" when only the Hit pushes, "the target" when the Effect names no target (on a card without a Miss).
 * Measured against the raw XML on the mirror's 1,060 keyed lines (wa3-keyed-eval): see the lane report.
 */
export type FeatureRiderSlot = 'hit' | 'miss' | 'effect' | 'note';
const RIDER_USE_LEVEL = /\b(?:channel divinity powers? per encounter|(?:the|this) power's range|range is \d+|origin square|center (?:this|the) (?:burst|blast|attack)|can target (?:the lower|reflex|fortitude|will|ac)\b|targets? (?:reflex|fortitude|will|ac) instead of|(?:you gain|the attack gains|add) an? (?:\+\d+ )?(?:power )?bonus to the attack roll\b|for this attack\b|remain hidden|choose not to target|gains? the [a-z]+ keyword|in place of an? (?:melee |ranged )?basic attack|counts as an? (?:melee |ranged )?basic attack)/;
export function featureRiderSlot(text: string, card: { hitLine?: string | null; missLine?: string | null; effectLine?: string | null }): FeatureRiderSlot {
  const low = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const lower = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();
  const hit = lower(card.hitLine), miss = lower(card.missLine), eff = lower(card.effectLine);
  if (!hit) return 'effect';
  if (/^(?:the|this) (?:primary |secondary )?attack\b[^.]*\bdeals? [^.]*\bextra damage\b/.test(low)) return 'hit';
  if (RIDER_USE_LEVEL.test(low)) return 'effect';
  if (/\b(?:even if (?:you|the attack|it) miss(?:es)?|whether (?:you|the attack|it) hits? or miss(?:es)?|hit or miss)\b/.test(low)) return 'effect';
  if (/^(?:on a miss|if (?:you|the attack|it) miss(?:es)?),?\s/.test(low)) return 'miss';
  // This attack's own miss, said any other way ("the attack you cause with a miss", "reroll any missed attack", "the
  // damage on an ally's miss"). Another creature's later "hits or misses" is not it.
  if (/\b(?:you miss(?:ed)?|(?:the|this|your) attack miss(?:es|ed)?|(?:with|on|after) an? (?:ally's )?miss|an ally's miss|missed attacks?)\b/.test(low)) return 'note';
  if (/^(?:on a hit|if (?:you|the attack|it) hits?|if you hit with)\b/.test(low)) return 'hit';
  if (!eff) {
    if (!miss) return 'hit';
    if (/^until the end of the encounter\b/.test(low)) return 'effect';
    const leans = (line: string): boolean => (/\bthe all(?:y|ies)\b/.test(low) && /\ball(?:y|ies)\b/.test(line)) || (/\breroll\b/.test(low) && /\breroll\b/.test(line));
    if (leans(miss) && !leans(hit)) return 'note';
    return 'hit';
  }
  if (miss) return 'effect';
  const has = (line: string, stem: string): boolean => new RegExp(`\\b${stem}`).test(line);
  // "The number of squares you push the target equals …", "… instead of shifting": the line that makes that move.
  const verbs = /^the (?:number of squares|distance) you (?:shift|slide|push|pull|teleport|move)\b/.test(low) ? low.match(/\b(?:shift|slide|push|pull|teleport|move)\b/g) ?? []
    : (/\binstead of (shift|slid|push|pull|teleport|mov)ing\b/.exec(low)?.slice(1, 2) ?? []);
  if (verbs.length) return verbs.every(v => has(hit, v) && !has(eff, v)) ? 'hit' : 'effect';
  // A condition, a forced move, the allies or a basic attack the line leans on, held by the Hit alone ("your allies gain a
  // power bonus to attack rolls against dazed enemies" on a card whose hit dazes; "each ally gains a power bonus to the
  // basic attack roll" on one whose hit grants the basic attacks).
  // (What the user becomes — "you can choose to become stunned" — is not the hit's condition.)
  const leansOn = (low.replace(/\b(?:you (?:are|become)|become) [a-z]+/g, '').match(/\b(?:all(?:y|ies)|basic attack|dazed|prone|slowed|immobilized|restrained|stunned|weakened|blinded|deafened|dominated|marked|grabbed|push|pull|slide|zone|ongoing)/g) ?? [])
    .map(w => (w === 'ally' || w === 'allies' ? 'all(?:y|ies)' : w));
  if (leansOn.length && leansOn.some(w => has(hit, w)) && !leansOn.some(w => has(eff, w))) return 'hit';
  if (/\bthe target\b/.test(low) && !/\bhits?\b/.test(low) && !/\bthe target\b/.test(eff)) return 'hit';
  return 'effect';
}

/** 0.8.330 (lane pn-wrong-auto-3): the card's lines with this character's feature-keyed lines placed (`featureRiderSlot`);
 *  `notes` are the keyed lines left unplaced, said on the card as `<Feature>: <line>`. */
export function placeFeatureRiderLines<T extends { hitLine?: string | null; missLine?: string | null; effectLine?: string | null }>(
  card: T, fields: Record<string, string> | null | undefined, features: ReadonlyArray<{ name: string }>, skip?: ReadonlySet<string>,
  /** 0.8.330 (review fix B3): the character's level — each placed part's "Level N:" tiers are resolved on their own (`tierParts`). */
  level?: number,
): { card: T; notes: string[] } {
  if (!fields) return { card, notes: [] };
  const have = new Map(features.map(x => [(x.name ?? '').trim().toLowerCase(), (x.name ?? '').trim()] as const).filter(([k]) => !!k));
  const add: Record<'hit' | 'miss' | 'effect', string[]> = { hit: [], miss: [], effect: [] };
  const notes: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    const name = key.trim().toLowerCase();
    if (!name || typeof value !== 'string' || !value.trim() || !have.has(name) || skip?.has(name)) continue;
    const text = value.trim();
    const slot = featureRiderSlot(text, card);
    if (slot === 'note') { notes.push(`${have.get(name)}: ${text.replace(/[.\s]+$/, '')}`); continue; }
    add[slot].push(slot === 'miss' ? text.replace(/^(?:on a miss|if (?:you|the attack|it) miss(?:es)?),?\s*/i, '').replace(/^./, c => c.toUpperCase()) : text);
  }
  // 0.8.330 (review fix B3 — Ardent Surge with Mantle of Clarity / Mantle of Elation): a placed line's own "Level N:" tiers
  // are resolved before it is joined, so an appended sentence is never read as the card's last tier (`tierParts`).
  const join = (line: string | null | undefined, more: string[]): string | null => (more.length ? tierParts([line?.trim() || null, ...more], level) : line ?? null);
  return {
    card: { ...card, hitLine: join(card.hitLine, add.hit), missLine: join(card.missLine, add.miss), effectLine: join(card.effectLine, add.effect) },
    notes,
  };
}

/** 0.8.330 (review fix B3 — Ardent Surge with Mantle of Clarity / Mantle of Elation): lines appended to a card's Effect
 *  line (a feature-keyed rider, an "Add text to power" row) are joined AFTER the card's own "Level N:" tier list, and the
 *  compiler resolves tiers over the whole line — so the appended sentence was read as the last tier's text: dropped below
 *  26th level, and from 26th it replaced the surge the card grants. Each part's tiers are resolved on their own first, as
 *  `withRiderOption` does; with no level the parts are joined as printed (the callers that pass none). */
function tierParts(parts: ReadonlyArray<string | null | undefined>, level: number | undefined): string | null {
  const resolve = (s: string): string => (level != null && /\bLevel\s+\d+\s*:/i.test(s) ? applyLevelScaling(s, level) : s.trim());
  const out = parts.filter((x): x is string => !!x && !!x.trim()).map(resolve).filter(x => !!x);
  return out.length ? out.join(' ') : null;
}

/** 0.8.330 (the runepriest — Word of Diminishment, Rune of Mending, Word of Exchange): a feature that makes the card's
 *  feature-keyed lines ALTERNATIVES chosen at each use. Rune Master prints it: "When you are going to use a runic
 *  power, you first choose one of the runes noted in the power—either the rune of destruction or the rune of
 *  protection—and then use the power, applying the chosen rune's effects." Every runepriest has both rune features,
 *  so `withFeatureRiderLines` had folded BOTH keyed lines into every runic card and both runes applied on every use.
 *  Read off the held features' own text (the shape, never a class name): each group is the lowercase feature names
 *  one such sentence offers. One feature in the mirror prints it today (Rune Master). */
const RIDER_CHOICE_RE = /\bchoose one of the [a-z' ]+? (?:noted|listed|printed) in the power\s*[-—–,:]*\s*(?:either )?(?:the )?([a-z' ]+?),? or (?:the )?([a-z' ]+?)\s*(?:[-—–,]|and then\b|$)/i;
export function featureRiderChoiceGroups(features: ReadonlyArray<{ name: string; text?: string | null }>): string[][] {
  const out: string[][] = [];
  for (const f of features) {
    const m = RIDER_CHOICE_RE.exec(f.text ?? '');
    if (!m) continue;
    const group = [m[1], m[2]].map(s => s.trim().toLowerCase());
    if (!out.some(g => g.join('|') === group.join('|'))) out.push(group);
  }
  return out;
}

/** 0.8.330: the per-use alternatives THIS card offers — the held features of one choice group whose keyed line the
 *  card prints, in the order the chooser names them. Two or more make the card one power offered once per
 *  alternative (the seat picks the rune at use); a single one ("Gathering Storm Intonation" prints only the rune of
 *  destruction) is the rune the card is used with, so it is simply placed on the card (`withRiderOption`). */
export function featureRiderOptions(
  fields: Record<string, string> | null | undefined,
  features: ReadonlyArray<{ name: string; text?: string | null }>,
): Array<{ feature: string; text: string }> {
  if (!fields) return [];
  const held = new Map(features.map(f => [(f.name ?? '').trim().toLowerCase(), (f.name ?? '').trim()] as const));
  const keyed = new Map<string, string>();
  for (const [key, value] of Object.entries(fields)) if (typeof value === 'string' && value.trim()) keyed.set(key.trim().toLowerCase(), value.trim());
  for (const group of featureRiderChoiceGroups(features)) {
    // The choice is the character's only when it holds the chooser's alternatives (a hybrid or a feat holding one rune
    // feature alone folds its line as before).
    if (group.filter(n => held.has(n)).length < 2) continue;
    const options = group.filter(n => held.has(n) && keyed.has(n)).map(n => ({ feature: held.get(n)!, text: keyed.get(n)! }));
    if (options.length) return options;
  }
  return [];
}

/** 0.8.330: one alternative's line on the card. The compendium indents a keyed line under the card's result line (the
 *  book order the mirror's raw XML keeps): under the Hit on a card that prints a Hit and no Effect (35 of the 41 runic
 *  cards — Word of Diminishment's vulnerability is a hit's, it had landed on a miss through the Effect line), under the
 *  Effect otherwise (Rune of Mending, Word of Healing Assault; Words of Bravery and three more that print both — Iron
 *  Redoubt and Invocation of Carceri print theirs under the Hit, a placement the fields cannot tell apart). Each part's
 *  "Level N:" tiers are resolved on their own: joined raw, the rune's text after "Level 26: …" was read as that tier's
 *  (Rune of Mending dropped both runes below 26th level and applied both from 26th). */
export function withRiderOption<T extends { hitLine?: string | null; effectLine?: string | null }>(input: T, option: { text: string }, level: number): T {
  const onHit = !!input.hitLine?.trim() && !input.effectLine?.trim();
  const base = onHit ? input.hitLine : input.effectLine;
  const resolve = (s: string): string => (/\bLevel\s+\d+\s*:/i.test(s) ? applyLevelScaling(s, level) : s.trim());
  const line = [base?.trim() ? resolve(base) : null, resolve(option.text)].filter((x): x is string => !!x).join(' ');
  return onHit ? { ...input, hitLine: line } : { ...input, effectLine: line };
}

/** ENGINE_SCHEMA 62 / 0.8.309: a "Melee or Ranged weapon" card takes the half the weapon in hand delivers (the engine
 *  re-aims it on SwapWeapon). 0.8.330 (Dragon Tail Strike): so does a WEAPON attack stage its own hit grants — the
 *  counterattack "If the target attacks you …, you can attack it again as an immediate interrupt" — which had kept the
 *  compiler's placeholder area; it is bound here at Start and marked, and the engine binds it again from the hands when
 *  it is made. */
export function bindDualWeaponCard(def: PowerDef, weapon: WeaponInfo | null | undefined): void {
  const bind = (d: PowerDef): void => {
    d.dualWeapon = true;
    d.area = dualWeaponArea(weapon);
    if (d.attack) d.attack.kind = d.area.kind === 'ranged' ? 'ranged' : 'melee';
  };
  bind(def);
  for (const list of [def.hit, def.miss, def.effect]) {
    for (const e of list) {
      const stage = e.kind === 'grantTrigger' ? e.trigger.then.power : undefined;
      if (stage?.attack && (stage.attack.weapon || ('weapon' in stage.area && stage.area.weapon))) bind(stage);
    }
  }
}

/** 0.8.309: the "<source>: <line>" text an "Add text to power" rule puts on THIS card, folded into the Effect
 *  line the way the feature-keyed rider fields above are. The source name stays in front of the sentence so a
 *  line the grammar cannot read is reported against the entry that wrote it, not against the power. */
export function withAddedPowerText(
  effectLine: string | null | undefined,
  power: { name?: string | null; id?: string | null; internalId?: string | null },
  additions: readonly PowerTextAddition[] | undefined,
  /** 0.8.330 (review fix B3): the character's level — each part's tiers resolved on their own (`tierParts`). */
  level?: number,
): string | null {
  const rows = powerTextAdditionsFor(additions ?? [], power);
  if (!rows.length) return effectLine ?? null;
  return tierParts([effectLine?.trim() || null, ...rows.map(r => `${r.label}: ${r.text}`)], level);
}

export function cardFieldsFromBundleEntry(entry: EntryWithRules | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entry?.specifics ?? {})) {
    if (k === '_Homebrew Pack' || typeof v !== 'string' || !v) continue;
    out[k] = v;
  }
  return out;
}

interface EntryDetailRow {
  id: string; internalId: string | null; name: string; category: string; level: number | null;
  fields: Record<string, string>; description: string; keywords: string[]; enhancement: number | null;
}

/** The batch entry-details endpoint (uuids and internal ids), chunked. Lazy
 *  import of the API base so headless callers can import this module. */
export async function fetchEntryDetails(ids: string[]): Promise<EntryDetailRow[]> {
  const uniq = [...new Set(ids.filter(id => id && (ID_RE.test(id) || UUID_RE.test(id))))];
  if (uniq.length === 0) return [];
  const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
  const out: EntryDetailRow[] = [];
  const CHUNK = 120;
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const chunk = uniq.slice(i, i + CHUNK);
    const res = await fetch(`${base}/api/builder/entry-details`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk }),
    });
    if (!res.ok) throw new Error(`entry-details ${res.status}`);
    const data = await res.json() as { entries: EntryDetailRow[] };
    out.push(...(data.entries ?? []));
  }
  return out;
}

/** 0.8.315: the compendium id of a POWER entry with exactly this printed name, or null. Used for the feat
 *  power swaps, whose only link to their replacement is the name the feat's own sentence prints — the
 *  compendium carries no grant between the two. An ambiguous or missing name returns null and the printed
 *  power stands. */
const powerIdByName = new Map<string, string | null>();

async function findPowerIdByName(name: string): Promise<string | null> {
  return findEntryIdByName(name, 'power');
}

/** 0.8.317 (E1 fix round): the same exact-name lookup for any compendium category (a beast companion's own row,
 *  `companion`, found by the name its legacy card prints). One cache, keyed by category and name. */
async function findEntryIdByName(name: string, category: string): Promise<string | null> {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const cacheKey = category === 'power' ? wanted : `${category}:${wanted}`;
  // Every seat of a party runs this, and a Start seats four of them: the answer (including a MISS, which is
  // what an ambiguous or absent name gives) is cached for the page's life.
  if (powerIdByName.has(cacheKey)) return powerIdByName.get(cacheKey) ?? null;
  const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
  const res = await fetch(`${base}/api/search?q=${encodeURIComponent(name)}&category=${encodeURIComponent(category)}&limit=10`);
  if (!res.ok) return null; // a transport failure is NOT cached — the next Start tries again
  const data = await res.json() as { items?: Array<{ entry?: { id?: string; internalId?: string | null; name?: string; category?: string } }> };
  const hits = (data.items ?? []).map(i => i.entry).filter((e): e is NonNullable<typeof e> =>
    !!e && e.category === category && String(e.name ?? '').trim().toLowerCase() === wanted);
  const ids = [...new Set(hits.map(e => e.internalId ?? e.id).filter((x): x is string => !!x))];
  const answer = ids.length === 1 ? ids[0] : null;
  powerIdByName.set(cacheKey, answer);
  return answer;
}

/** V1/V2 payloads carry entry uuids (classId, raceId, selectedFeatIds…), not
 *  internal ids: the builder's resolve-ids endpoint maps them. */
async function resolveInternalIds(uuids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(uuids.filter(id => UUID_RE.test(id)))];
  if (ids.length === 0) return out;
  const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
  for (let i = 0; i < ids.length; i += 150) {
    const res = await fetch(`${base}/api/builder/resolve-ids`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(i, i + 150) }) });
    if (!res.ok) throw new Error(`resolve-ids ${res.status}`);
    const data = await res.json() as { entries: Array<{ id: string; internalId: string }> };
    for (const e of data.entries ?? []) if (e.internalId) out.set(e.id, e.internalId);
  }
  return out;
}

function kindOfRoot(rootType: string): FeatureKind {
  switch (rootType) {
    case 'race': return 'racialTrait';
    case 'theme': return 'themeFeature';
    case 'paragonPath': return 'pathFeature';
    case 'epicDestiny': return 'destinyFeature';
    case 'feat': return 'featFeature';
    default: return 'classFeature';
  }
}

function kindOfEntry(el: EntryWithRules | undefined, fallback: FeatureKind): FeatureKind {
  const t = (el?.elementType ?? '').toLowerCase();
  if (t === 'racial trait') return 'racialTrait';
  if (t === 'class feature') return fallback === 'classFeature' || fallback === 'featFeature' || fallback === 'themeFeature' || fallback === 'pathFeature' || fallback === 'destinyFeature' ? fallback : 'classFeature';
  if (el && /_RACIAL_TRAIT_/.test(el.internalId)) return 'racialTrait';
  return fallback;
}

const hasRules = (rules: RuleNode[] | undefined): boolean => !!rules?.some(r => r.tag === 'statadd' || r.tag === 'grant' || r.tag === 'select' || r.tag === 'modify' || r.tag === 'replace');
/** SC1: the rule nodes' tags, for the feature compiler's carrier rule (grant / select only = a carrier). */
const ruleTags = (rules: RuleNode[] | undefined): string[] => (rules ?? []).map(r => String(r.tag ?? '')).filter(Boolean);

/**
 * Walk the build's grant graph the way the interpreter does at save: from
 * each identity root (race, class, theme, path, destiny), each chosen option
 * (`resolvedChoices`, B2) and each feat, following `grant` nodes whose Level
 * the character has reached. Category `select`s are not expanded — the
 * chosen member is already a root. Returns the granted features and traits
 * with the kind of the root that granted them.
 */
/** pass69 (community corpus, A7): `ID_INTERNAL_COUNTSASFEATURE_*` and the
 *  `ID_INTERNAL_RACIAL_TRAIT_*` markers beside it are the compendium saying
 *  "this counts as <feature>" for prerequisite checks — elementType
 *  'CountsAsFeature', no rules and no card of their own. Admitting them as
 *  granted features sent them to `/api/builder/entry-details`, which has no
 *  such row, and the seat then warned that Sneak Attack / Combat Challenge /
 *  Healing Word / Hunter's Quarry "have no compendium text" while compiling
 *  the real feature as `automated` in the same breath — 13 of 60 probed
 *  community saves. The marker is not the feature. */
function isCountsAsMarker(id: string, node: RuleNode | null, target: EntryWithRules | undefined): boolean {
  const marker = (v: unknown): boolean => /^countsasfeature$/i.test(String(v ?? '').replace(/[\s_-]+/g, ''));
  return marker(node?.attrs?.type) || marker(target?.elementType) || id.startsWith('ID_INTERNAL_COUNTSASFEATURE_');
}

export function grantedFeatures(
  bundle: EntryWithRules[], roots: Array<{ id: string; type: string }>, level: number,
): Array<{ id: string; kind: FeatureKind; owner: string | null; level: number | null }> {
  const byId = new Map(bundle.map(e => [e.internalId, e]));
  const seen = new Map<string, { id: string; kind: FeatureKind; owner: string | null; level: number | null }>();
  // 0.8.351 (T-HEXBLADE): a grant gated on an element the build does not hold is not followed. Pact Weapon grants all
  // six pacts' weapons (`requires="ID_WOG_HEXBLADE_TRAIT_PACKAGE_1"` …), Pact Boon and Pact Reward likewise, and the
  // walk took every one: a White Well hexblade's seat compiled the Fey, Infernal, Star, Gloom and Elemental rewards and
  // boons beside its own. Only a `requires` made of element ids is tested (the roots — race, class, the chosen pact —
  // and what the walk reached); anything else (a worn-item category, an expression) is followed as before.
  const held = heldElements(bundle, roots.map(r => r.id), level, true);
  for (const root of roots) {
    const rootEl = byId.get(root.id);
    const rootKind = kindOfRoot(root.type);
    const owner = rootEl?.name ?? null;
    // A chosen option that is itself a feature (Aegis of Assault, a Sohei discipline) counts.
    if (rootEl && /_CLASS_FEATURE_|_RACIAL_TRAIT_/.test(root.id) && !seen.has(root.id) && !isCountsAsMarker(root.id, null, rootEl)) {
      seen.set(root.id, { id: root.id, kind: kindOfEntry(rootEl, rootKind), owner, level: null });
    }
    let frontier = [root.id];
    for (let depth = 0; depth < 6 && frontier.length; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        const el = byId.get(id);
        if (!el) continue;
        for (const n of el.rules ?? []) {
          if (n.tag !== 'grant' || !n.attrs?.name) continue;
          const lvl = parseInt(n.attrs.Level ?? n.attrs.level ?? '0', 10) || 0;
          if (lvl > level) continue;
          // 0.8.351 (B-HYB2): a grant for a level RANGE ("1-10" — Attack Finesse's heroic-tier damage, then "11-20",
          // "21-30") ends at its upper bound; read as its first number alone, a level-25 executioner held all three tiers.
          const hi = /^\s*\d+\s*-\s*(\d+)\s*$/.exec(String(n.attrs.Level ?? n.attrs.level ?? ''));
          if (hi && level > parseInt(hi[1], 10)) continue;
          const tid = n.attrs.name;
          if (seen.has(tid)) continue;
          const req = String(n.attrs.requires ?? n.attrs.Requires ?? '').trim();
          if (req && requiresMet(req, held) === false) continue;
          const target = byId.get(tid);
          // A marker still gets walked (it could grant something real); it is
          // just never reported as a feature that needs a compendium card.
          if (!isCountsAsMarker(tid, n, target)
            && (/_CLASS_FEATURE_|_RACIAL_TRAIT_/.test(tid) || (target && /feature|trait/i.test(target.elementType ?? '')))) {
            seen.set(tid, { id: tid, kind: kindOfEntry(target, rootKind), owner, level: lvl || null });
          }
          next.push(tid);
        }
      }
      frontier = next;
    }
  }
  return [...seen.values()];
}

/**
 * 0.8.317 (bT8RJh1XBBVZHnZ1gs15): the power CARDS the build's grant graph hands out whose ids the stamp's
 * `grantedPowers` never keeps. That list keeps a granted id only when the id itself contains `POWER_`, and the
 * creature cards a feature grants are typed `(Power)` on the grant node but named otherwise — the Fey Beast
 * Tamer's choice grants `ID_TIV_FEY_BEAST_COMPANION-1 (Power)`, "Trained Displacer Beast", the card 0.8.314 seats
 * the beast from. Walked the same way as `grantedFeatures`. The seat only offers these to the creature readers
 * (`animalCompanionCardFrom`); a card that is not a creature's is left alone, so nothing new reaches the bar.
 */
export function grantedPowerCards(
  bundle: EntryWithRules[], roots: Array<{ id: string; type: string }>, level: number,
): string[] {
  const byId = new Map(bundle.map(e => [e.internalId, e]));
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const root of roots) {
    let frontier = [root.id];
    for (let depth = 0; depth < 6 && frontier.length; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        if (seen.has(id)) continue;
        seen.add(id);
        for (const n of byId.get(id)?.rules ?? []) {
          if (n.tag !== 'grant' || !n.attrs?.name) continue;
          const lvl = parseInt(n.attrs.Level ?? n.attrs.level ?? '0', 10) || 0;
          if (lvl > level) continue;
          const tid = n.attrs.name;
          if (/^power$/i.test(String(n.attrs.type ?? '').trim()) && !tid.includes('POWER_')) out.add(tid);
          next.push(tid);
        }
      }
      frontier = next;
    }
  }
  return [...out];
}

/** Read what the build grants and what it wears from the compendium. Never
 *  throws for a partial read: what could not be fetched becomes a warning
 *  and the seat still starts (a missing text is a NOTED line, never silence). */
function creatureSize(value:unknown):CreatureSize|undefined {
  const s=typeof value==='string'?value.trim().toLowerCase():'';
  return (['tiny','small','medium','large','huge','gargantuan'] as const).find(x=>x===s);
}

/** 0.8.353 (O-ITEMS2, plan decision 11): the race root's Vision field ("Low-light", "Darkvision"; "Normal" = none) — a
 *  racial variant's own field first, then the race's. */
export function raceVision(bundle: EntryWithRules[], raceIds: string[]): 'lowLight' | 'darkvision' | undefined {
  const rows = raceIds.map(id => bundle.find(e => e.internalId === id)).filter((row): row is EntryWithRules => !!row && /^(?:race|racial variant)$/i.test(row.elementType ?? ''));
  rows.sort((a, b) => (/variant/i.test(b.elementType ?? '') ? 1 : 0) - (/variant/i.test(a.elementType ?? '') ? 1 : 0));
  for (const row of rows) { const v = visionFromText(String(row.specifics?.Vision ?? '')); if (v) return v; }
  return undefined;
}

/** Resolve only race roots, never a summoned creature or an unrelated feature's size. */
export function selectedRaceSize(bundle:EntryWithRules[],raceIds:string[]):CreatureSize|undefined {
  for(const id of raceIds){const row=bundle.find(e=>e.internalId===id);if(row&&/^(?:race|racial variant)$/i.test(row.elementType??'')){const size=creatureSize(row.specifics?.Size);if(size)return size;}}
  return undefined;
}

/**
 * 0.8.363 (verify lane, 95lkHNlq): each Hybrid Class half's base class (id and name). The entry-bundles API
 * sends a half's `_ParentClass` and Role only, never `_BaseClass` (server interpreter.ts mapRow), so the base is
 * `_BaseClass` when present, else `_ParentClass` (the Essentials halves: Hybrid Sentinel → Druid), else the one class the
 * name map gives the half's name ("Hybrid Fighter" → Fighter, ID_FMP_CLASS_3); all 31 corpus halves agree with their
 * `_BaseClass` this way. The name is the base class's own (Druid for Hybrid Sentinel).
 */
export function hybridBaseClassesFrom(
  bundle: ReadonlyArray<{ internalId: string; name?: string | null; elementType?: string | null; specifics?: Record<string, string> | null }>,
  names: Readonly<Record<string, string>> | null,
): { ids: Record<string, string>; names: Record<string, string> } {
  const ids: Record<string, string> = {};
  const baseNames: Record<string, string> = {};
  for (const e of bundle) {
    if (e.elementType !== 'Hybrid Class') continue;
    const half = (e.name ?? '').replace(/^hybrid\s+/i, '').trim();
    let base = e.specifics?.['_BaseClass'] || e.specifics?.['_ParentClass'] || '';
    if (!base && half && names) {
      const hits = Object.entries(names).filter(([id, n]) => /^ID_FMP_CLASS_\d+$/.test(id) && n === half).map(([id]) => id);
      if (hits.length === 1) base = hits[0];
    }
    if (!base) continue;
    ids[e.internalId] = base;
    const name = (names?.[base] ?? bundle.find(x => x.internalId === base)?.name ?? (e.specifics?.['_ParentClass'] ? '' : half)).trim();
    if (name) baseNames[base] = name;
  }
  return { ids, names: baseNames };
}

export async function loadHeroSources(payload: unknown, level: number, selectedCompanionProviders?: SelectedCompanionProvider[]): Promise<HeroSources> {
  const warnings: string[] = [];
  const p = (payload ?? {}) as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const features: FeatureSource[] = [];
  const items: ItemSource[] = [];

  // ── identity roots and chosen options (v3 carries internal ids; v1 resolves) ──
  const roots: Array<{ id: string; type: string }> = [];
  // S11 (E10): a homebrew root (homebrew:pack:entry) is a root like any other —
  // its bundle comes from the pack (or the save's own snapshot), through the
  // same loader and the same compilers as an official one.
  const push = (id: string | null, type: string) => { if (id && (ID_RE.test(id) || HOMEBREW_RE.test(id))) roots.push({ id, type }); };
  // The save embeds a snapshot of every homebrew element it uses, so a seat
  // that cannot read the pack (another player, a deleted pack) still compiles
  // it — seed the bundle cache from it before anything is loaded.
  const snapshot = (p.homebrewSnapshot as { entries?: unknown[] } | undefined)?.entries;
  if (Array.isArray(snapshot) && snapshot.length) {
    try {
      const { seedHomebrewCache } = await import('../utils/homebrewResolve.js');
      seedHomebrewCache(snapshot as EntryWithRules[]);
    } catch { /* the live pack read below is the fallback */ }
  }
  push(str(p.raceInternalId), 'race');
  push(str(p.classInternalId), 'class');
  push(str(p.themeName), 'theme');
  push(str(p.paragonPathInternalId), 'paragonPath');
  push(str(p.epicDestinyInternalId), 'epicDestiny');
  const chosen = Object.values((p.resolvedChoices as Record<string, unknown> | undefined) ?? {})
    .filter((v): v is string => typeof v === 'string' && (ID_RE.test(v) || HOMEBREW_RE.test(v)));
  for (const id of chosen) roots.push({ id, type: /_RACIAL_TRAIT_|_RACE_/.test(id) ? 'race' : 'class' });
  // pass69 (epic delve GAP-1): the build's resolvedChoices are keyed "<Label>:<element id>[:n]". A value that is
  // an element ID is a GRANT the graph already follows; a value that is a plain WORD ("Heavy Blade", "Staff",
  // "Strength") is a choice the element's own text defers to ("…with a weapon from THAT GROUP"). Those words are
  // carried to `compileFeature` so a chosen-scope clause binds to a predicate the engine can test instead of an
  // unsatisfiable manual leaf. Generic: any element with such a choice, not a feat list.
  const choiceByElement = new Map<string, string>();
  for (const [key, value] of Object.entries((p.resolvedChoices as Record<string, unknown> | undefined) ?? {})) {
    if (typeof value !== 'string' || ID_RE.test(value) || HOMEBREW_RE.test(value)) continue;
    for (const part of key.split(':')) {
      if (!ID_RE.test(part) && !HOMEBREW_RE.test(part)) continue;
      if (!choiceByElement.has(part)) choiceByElement.set(part, value);
    }
  }

  const n = normalizeBuild(payload);
  const featRows = ((p.selectedFeats as Array<{ id?: string; internalId?: string; name?: string }> | undefined) ?? [])
    .map(f => ({ id: str(f.id), internalId: str(f.internalId), name: str(f.name) ?? 'Feat' }));
  if (featRows.length === 0 && n?.feats.length) for (const f of n.feats) featRows.push({ id: f.id, internalId: null, name: f.name });

  // A V1/V2 save names its identity by entry uuid (classId, raceId, themeId,
  // paragonPathId, epicDestinyId) and its feats by uuid: resolve them to the
  // internal ids the grant graph is keyed by, so an old save's features are
  // never silent. A resolve failure is a warning, and the Start says so.
  if (roots.length === 0 || featRows.some(f => !f.internalId && f.id)) {
    const legacy: Array<[string | null, string]> = [[str(p.raceId), 'race'], [str(p.classId), 'class'], [str(p.themeId), 'theme'], [str(p.paragonPathId), 'paragonPath'], [str(p.epicDestinyId), 'epicDestiny'], [str(p.hybridClassId), 'class']];
    try {
      const map = await resolveInternalIds([...legacy.map(([id]) => id).filter((x): x is string => !!x), ...featRows.map(f => f.id).filter((x): x is string => !!x)]);
      for (const [id, type] of legacy) { const iid = id ? map.get(id) : undefined; if (iid && !roots.some(r => r.id === iid)) roots.push({ id: iid, type }); }
      for (const f of featRows) if (!f.internalId && f.id && map.get(f.id)) f.internalId = map.get(f.id)!;
    } catch (e) {
      warnings.push(`could not resolve this older save's class, race and feats to compendium ids (${(e as Error).message}) — re-save the character in the builder`);
    }
    if (roots.length === 0 && (str(p.classId) || str(p.className))) warnings.push('this save names no class or race the compendium knows — its class features and racial traits are not in this Start (re-save the character in the builder)');
  }

  let bundle: EntryWithRules[] = [];
  const featInternalIds = featRows.map(f => f.internalId).filter((x): x is string => !!x && (ID_RE.test(x) || HOMEBREW_RE.test(x)));
  try {
    const { loadEntryBundles } = await import('../api/interpreter.js');
    const ids = [...new Set([...roots.map(r => r.id), ...featInternalIds])];
    if (ids.length) bundle = await loadEntryBundles(ids);
  } catch (e) {
    warnings.push(`could not read the build's feature bundles (${(e as Error).message}) — class features, traits and path features are missing from this Start`);
  }
  const byId = new Map(bundle.map(e => [e.internalId, e]));
  for (const id of featInternalIds) roots.push({ id, type: 'feat' });
  // 0.8.351 (B-RULES3, 2rUtimNyqVmzBRgUIc8G): what a taken feat drops by name is not on the seat — Templar's
  // Domain's "You lose Healer's Lore" (a chosen root: no +Wis on the cleric's healing), Born of Shadow's Fey Origin (a
  // trait the race walk reaches). Same reader as the builder (rules/elementDrops).
  const featDrops = droppedElementIds(bundle, featInternalIds);
  for (let i = roots.length - 1; i >= 0; i--) if (featDrops.has(roots[i].id)) roots.splice(i, 1);
  // pass69 finding 6: every root's `modify` rules that name a POWER, not one hardcoded feat id. The loop used to
  // read `if (root.id !== 'ID_FMP_FEAT_287') continue` — the one feat pass67 seats (Enlarged Dragon Breath's
  // blast size) — and silently skipped every other root, including the elemental-choice racial trait EVERY
  // Dragonborn carries: the chosen Fire/Cold/… never reached the card and Dragon Breath compiled untyped.
  //
  // Fails closed on what it cannot check: a rule gated on a `requires` / `wearing` condition is a scope this
  // path has no state for, and a rule naming "this" has no power to land on. Both are skipped rather than
  // applied unconditionally. What is kept is a named power, a named field, and either a replacement value (left
  // to the reader that knows what it means) or a `list-addition` (additive by definition).
  const powerModifications = new Map<string, PowerFieldModification[]>();
  for (const root of roots) {
    for (const rule of byId.get(root.id)?.rules ?? []) {
      if (rule.tag !== 'modify') continue;
      // 0.8.362: two lanes met here. Lane B1 (H7cvmyZ4 — Binding Initiate's pact powers "as encounter powers") and lane E1
      // (UtnQLLbf — Initiate of the Faith's daily healing word) both needed a Power Usage modify that names a power to be
      // the card's usage; powerModifyRow is the one reading of the rule for both (and it also erases an emptied Special).
      // Lane E1 (UtnQLLbf): a Power Usage modify is the card's usage and an empty Special erases the card's
      // (Initiate of the Faith's healing word once per day) — powerModifyRow.ts.
      const got = powerModifyRow((rule.attrs ?? {}) as Record<string, string>, root.id);
      if (!got) continue;
      const rows = powerModifications.get(got.key) ?? [];
      rows.push(got.row as PowerFieldModification);
      powerModifications.set(got.key, rows);
    }
  }
  // 0.8.349 (qewUw6Zj0nWbsbU5zYrm): the half-elf's Dilettante pick is used as an ENCOUNTER power (at-will
  // again with Versatile Master) — a select-scoped Power Usage modify, the same reading as the sheet
  // (rules/selectPowerUsage). Keyed by the chosen power's id; usePowerUsage folds it into the card's usage.
  for (const [powerId, u] of selectScopedPowerUsages(bundle, p.resolvedChoices as Record<string, unknown> | undefined)) {
    const key = powerId.toLowerCase();
    const rows = powerModifications.get(key) ?? [];
    rows.push({ field: 'Power Usage', value: u.usage, usageOverride: true, source: u.source });
    powerModifications.set(key, rows);
  }
  // …and Adept Dilettante's Con/Wis/Cha on that pick's attack and damage (selectScopedAbilityAlternatives).
  for (const [powerId, a] of selectScopedAbilityAlternatives(bundle, p.resolvedChoices as Record<string, unknown> | undefined)) {
    const key = powerId.toLowerCase();
    const rows = powerModifications.get(key) ?? [];
    rows.push({ field: 'Ability', abilityAlternatives: a.abilities, source: a.source });
    powerModifications.set(key, rows);
  }
  // 0.8.309: "Add text to power" rules — a `modify` with Field="Added Text" on any of the build's roots. The
  // line rides into the card's Effect text below (withAddedPowerText), which is the same channel the
  // feature-keyed rider fields use: the compiler reads it if the grammar covers the sentence and the seat
  // reports it as not automated if it does not. A homebrew author gets the honest answer either way.
  const powerTextAdditions = collectPowerTextAdditions(
    roots.map(r => ({ name: byId.get(r.id)?.name ?? '', rules: byId.get(r.id)?.rules ?? [] })));
  // Firepulse Master (J87VdvLQBBQdKvg709YN): the feat's two rule nodes are a `modify` (Keywords +=
  // Reliable — applied above) and a `textstring` on the channel "Firepulse:damage" = "+1d6". Nothing read the
  // channel, so the feat's line said "applied to the named power's printed fields" while the die never rolled.
  // Every root's channels of that shape are collected here and folded into the named card when it compiles.
  const powerDamageChannels = powerDamageChannelsFrom(roots.map(r => ({ id: r.id, name: byId.get(r.id)?.name ?? r.id, rules: byId.get(r.id)?.rules ?? [] })));
  const granted = grantedFeatures(bundle, roots, level).filter(g => !featDrops.has(g.id));
  const powerCardIds = grantedPowerCards(bundle, roots, level);

  // ── texts: features, feats, equipped items in one batch ──
  // S4: every row is fetched — a slotted one is worn or wielded, an unslotted one is kept below only when its
  // card says it is a carried consumable (`isCarriedConsumable`).
  const equipped = ((p.selectedEquipment as Array<Record<string, unknown>> | undefined) ?? [])
    .filter(e => (typeof e.equippedSlot === 'string' && e.equippedSlot) || typeof e.id === 'string');
  const equippedFallback = equipped.length === 0 ? (n?.equipment ?? []).filter(e => e.equippedSlot || e.id) : [];
  const wantIds = [
    ...(selectedCompanionProviders ?? []).map(p => p.companionId),
    ...granted.map(g => g.id),
    ...powerCardIds,
    ...featRows.map(f => f.internalId ?? f.id).filter((x): x is string => !!x),
    // A second copy of the same item carries an instance-suffixed store id
    // ("<entry-uuid>#2"), and so does a compound composed onto a base the
    // character already owns. `fetchEntryDetails` filters on the uuid/ID_
    // shape, so a suffixed id was never even REQUESTED — the copy reached the
    // seat with `fields: {}` and a "no compendium card found" warning while
    // its twin was fine. The catalogue id does the lookup; the row keeps its
    // own suffixed identity for the equip slots.
    ...equipped.flatMap(e => [str(e.id), str((e.enchantment as Record<string, unknown> | undefined)?.id)]
      .filter((x): x is string => !!x).map(baseEntryId)),
    ...equippedFallback.map(e => e.id).filter((x): x is string => !!x).map(baseEntryId),
  ];
  let rows: EntryDetailRow[] = [];
  try { rows = await fetchEntryDetails(wantIds); } catch (e) {
    warnings.push(`could not read the compendium text of the build's features and items (${(e as Error).message})`);
  }
  const rowById = new Map<string, EntryDetailRow>();
  for (const r of rows) { rowById.set(r.id, r); if (r.internalId) rowById.set(r.internalId, r); }
  const grantedCards = powerCardIds.flatMap(id => {
    const r = rowById.get(id);
    return r && Object.keys(r.fields ?? {}).length ? [{ id, name: r.name, fields: r.fields }] : [];
  });
  // S11 (E10): homebrew items and homebrew enchantments have no compendium
  // row — their cards come from their bundle roots (the save's snapshot seeds
  // the cache above; a readable pack is the fallback). The row is shaped like
  // an entry-details row so `itemFrom` below reads both alike.
  const homebrewCardIds = [...new Set([
    ...equipped.flatMap(e => [str(e.id), str(e.internalId), str((e.enchantment as Record<string, unknown> | undefined)?.id), str((e.enchantment as Record<string, unknown> | undefined)?.internalId)])
      .filter((x): x is string => !!x).map(baseEntryId),
  ].filter((x): x is string => !!x && HOMEBREW_RE.test(x)))];
  if (homebrewCardIds.length) {
    try {
      const { loadEntryBundles } = await import('../api/interpreter.js');
      const hb = await loadEntryBundles(homebrewCardIds);
      for (const id of homebrewCardIds) {
        const root = hb.find(e => e.internalId === id);
        if (!root) continue;
        const fields = cardFieldsFromBundleEntry(root);
        rowById.set(id, {
          id, internalId: id, name: root.name, category: 'item',
          level: fields.Level ? parseInt(fields.Level, 10) || null : null,
          fields, description: fields.Description ?? '', keywords: [], enhancement: null,
        } as unknown as EntryDetailRow);
      }
    } catch (e) {
      warnings.push(`could not read the build's homebrew item cards (${(e as Error).message})`);
    }
  }

  for (const g of granted) {
    const row = rowById.get(g.id);
    const el = byId.get(g.id);
    features.push({
      id: g.id, name: row?.name ?? el?.name ?? g.id, kind: g.kind,
      text: row?.description ?? (row ? '' : null),
      hasBuilderRules: hasRules(el?.rules), builderRuleTags: ruleTags(el?.rules), level: row?.level ?? g.level ?? null, owner: g.owner,
      ...(choiceByElement.has(g.id) ? { choice: choiceByElement.get(g.id)! } : {}),
    });
    if (!row) warnings.push(`${el?.name ?? g.id}: no compendium text found — its rules are not in this Start`);
  }
  for (const f of featRows) {
    const row = (f.internalId && rowById.get(f.internalId)) || (f.id && rowById.get(f.id)) || null;
    const el = f.internalId ? byId.get(f.internalId) : undefined;
    const featChoice = (f.internalId && choiceByElement.get(f.internalId)) || (f.id && choiceByElement.get(f.id)) || null;
    // 0.8.295 (schema 64): a Greater Style feat prints its basic-attack stand-in under "Associated Power Info" with
    // the cards under "Associated Powers"; the per-power "(Only when used as a melee attack)" lines restate the
    // stand-in's own rule (a stand-in for a MELEE basic attack is offered in its melee form only) and would eat the
    // style's scope carry, so they are dropped from the text the compiler reads.
    const associated = (row?.fields?.['Associated Powers'] ?? '').split(/,\s*/).map(s => s.trim()).filter(Boolean);
    const info = (row?.fields?.['Associated Power Info'] ?? '').trim();
    const featText = row?.description == null ? (row ? '' : null)
      : [row.description.replace(/^[^\r\n]*\([A-Za-z' ]+\):\s*\(Only when used as an? (?:melee|ranged) attack\)\s*$/gm, '').trim(), info].filter(Boolean).join(' ');
    features.push({
      id: f.internalId ?? f.id ?? f.name, name: row?.name ?? f.name, kind: 'feat',
      text: featText, hasBuilderRules: hasRules(el?.rules), builderRuleTags: ruleTags(el?.rules), level: row?.level ?? null,
      ...(featChoice ? { choice: featChoice } : {}),
      ...(associated.length ? { associatedPowers: associated } : {}),
    });
    if (!row) warnings.push(`${f.name}: no compendium text found — the feat's rules are not in this Start`);
  }
  // Rules the equipment-details service DERIVED from a row's own free text
  // (the weapliment marker) are not rules the compendium authored: an item
  // whose only node is derived still has no builder rules, so its printed text
  // keeps the verdict it had before the derivation existed.
  const authoredRuleCount = (rawRules: unknown): number => (Array.isArray(rawRules)
    ? rawRules.filter(n => !(n as { attrs?: Record<string, string> } | null)?.attrs?.derivedFrom).length : 0);
  const itemFrom = (id: string | null, name: string, slot: string | null, enhancement: number, ench: Record<string, unknown> | null, rawRules: unknown, quantity?: number): void => {
    const row = id ? rowById.get(baseEntryId(id)) : undefined;
    const enchRow = ench && str(ench.id) ? rowById.get(baseEntryId(str(ench.id)!)) : undefined;
    items.push({
      id: id ?? name, name, slot, enhancement, level: row?.level ?? null, category: row?.category ?? null,
      ...(quantity != null ? { quantity } : {}),
      fields: row?.fields ?? {}, hasBuilderRules: authoredRuleCount(rawRules) > 0,
      ...(Array.isArray(rawRules) ? { rawRules: rawRules as RuleNode[] } : {}),
      enchantment: ench ? {
        id: str(ench.id) ?? '', name: str(ench.name) ?? 'enchantment', fields: enchRow?.fields ?? {},
        hasBuilderRules: authoredRuleCount(ench.rawRules) > 0,
        ...(Array.isArray(ench.rawRules) ? { rawRules: ench.rawRules as RuleNode[] } : {}),
      } : null,
    });
    if (!row && id) warnings.push(`${name}: no compendium card found — its property and power are not in this Start`);
  };
  for (const e of equipped) {
    const ench = (e.enchantment as Record<string, unknown> | undefined) ?? null;
    const enh = typeof ench?.enhancement === 'number' ? ench.enhancement : typeof e.enhancement === 'number' ? e.enhancement : 0;
    const slot = str(e.equippedSlot);
    // 0.8.336 (mWMj14RNZCGmueRR87X3 #2 — Hamanu's Terrible Roar): a boon or a wondrous item has no slot to be
    // equipped in — it is simply held, and its Property is always on (RC p.277, DMG2 p.138) — and a slotless row was
    // skipped here with the carried spares, so the boon's "+1 extra square" never compiled for the seat.
    if (!slot && !isCarriedConsumable(rowById.get(baseEntryId(str(e.id)))?.fields) && !isAlwaysActiveItemKind(str(e.magicItemType))) continue;
    itemFrom(str(e.id), str(e.name) ?? 'item', slot, enh, ench, e.rawRules, typeof e.quantity === 'number' ? e.quantity : undefined);
  }
  for (const e of equippedFallback) {
    if (!e.equippedSlot && !isCarriedConsumable(rowById.get(baseEntryId(e.id))?.fields)) continue;
    itemFrom(e.id ?? null, e.name, e.equippedSlot ?? null, e.enchantment?.enhancement ?? e.enhancement ?? 0, null, null);
  }

  const size=selectedRaceSize(bundle,roots.filter(r=>r.type==='race').map(r=>r.id));
  // GAP-2 (tracker zV0zQJ0kRwL2Y9BovH42): the save-time stamp deliberately omits
  // `abilityIncreases` because the builder cannot attribute a pooled gain to one
  // creature — but the character's OWN "Companion Ability Increase (Level N)"
  // choices are right here in the payload. Attribute them from the source of
  // truth rather than leaving the creature unresolved (which dropped the beast
  // at 10 and both companions at 14).
  const withAttributedIncreases = (provider: SelectedCompanionProvider): SelectedCompanionProvider => {
    if (provider.family !== 'ranger-beast' || provider.abilityIncreases !== undefined) return provider;
    const { increases } = companionAbilityIncreasesFrom(p.resolvedChoices as Record<string, unknown> | undefined, provider, level);
    return { ...provider, abilityIncreases: increases };
  };
  const companionProviders = selectedCompanionProviders?.map(provider => {
    const row = rowById.get(provider.companionId);
    const source = row?.internalId === provider.companionId
      ? { internalId: row.internalId, name: row.name, fields: row.fields ?? {} } : null;
    if (!source) warnings.push(`${provider.companionId}: selected companion source unavailable; creature setup is unresolved`);
    return { provider: withAttributedIncreases(provider), source };
  });
  // ── weapliment eligibility for rows saved before the marker existed ──
  // A save freezes each item's rawRules at equip time, so a character saved
  // before the equipment-details service derived the weapliment marker seats
  // with a songblade that declares nothing. The builder brings those rows
  // forward on its next load; a seat may never see that load, so it asks the
  // service directly — but only for the rows that could BE the implement and
  // that carry no scope marker of their own.
  const itemRules: Record<string, RuleNode[]> = {};
  const itemImplementEquiv: Record<string, string> = {};
  const unmarked = [...new Set(equipped
    .filter(e => IMPLEMENT_SLOTS.has(str(e.equippedSlot) ?? '')
      && !declaresImplementScope(e.rawRules)
      && !declaresImplementScope((e.enchantment as Record<string, unknown> | undefined)?.rawRules))
    .flatMap(e => [str(e.id), str((e.enchantment as Record<string, unknown> | undefined)?.id)])
    .filter((x): x is string => !!x && !HOMEBREW_RE.test(x))
    .map(baseEntryId))];
  if (unmarked.length) {
    try {
      for (const row of await fetchCurrentItemRules(unmarked)) {
        // Only a row the service says declares something is carried: the rest
        // would be churn, and the seat already has what the save stored.
        if (declaresImplementScope(row.rawRules)) itemRules[row.id] = row.rawRules;
        if (row.implementEquiv) itemImplementEquiv[row.id] = row.implementEquiv;
      }
    } catch (e) {
      warnings.push(`could not re-read this build's equipment rules (${(e as Error).message}) — an item saved before its implement declaration existed may not be bound as the implement`);
    }
  }

  // 0.8.351 (T-HEXBLADE — gJcDgpSVemcIsXq3p9QW): a feature's `modify Field="Special"` usage sentence on a
  // card — Improved Pact Weapon's "You can use this power twice per encounter, but only once per turn." on the pact's
  // encounter attack, gated on the chosen pact (`requires`) and granted at level 3. The roots loop above never saw it
  // (not a root, and gated). One reading per rule: a feature whose PRINTED sentence the trigger-rewrite reader already
  // turns into extra uses (Improved Power Strike, Improved Combined Attack — `triggerRewritesFrom`) keeps that reading,
  // and its modify is not applied on top (the two would count the same use twice).
  {
    const readAsText = new Set(triggerRewritesFrom(features.map(f => ({ name: f.name, text: f.text })))
      .filter(r => r.extraUses).map(r => r.source.toLowerCase()));
    for (const m of specialUsageModifies(bundle, roots.map(r => r.id), level)) {
      if (readAsText.has(m.sourceName.toLowerCase())) continue;
      const cardName = byId.get(m.powerRef)?.name;
      for (const key of new Set([m.powerKey, ...(cardName ? [cardName.toLowerCase()] : [])])) {
        const rows = powerModifications.get(key) ?? [];
        rows.push({ field: 'Special', value: m.value, usageSpecial: true, source: m.sourceId });
        powerModifications.set(key, rows);
      }
    }
  }
  // Lane E1 (UtnQLLbf — Wild Dilettante): "treat the power you selected for your Dilettante racial trait as
  // though it has the beast form keyword" — the keyword rides that pick's card, optional (selectKeywordGrants.ts).
  // 0.8.363 (E, NXh6logE): and Fluid Form's own pick ("That power gains the beast form keyword while you are in
  // beast form"), keyed by the feature's id — so the feature's id rides along.
  // The pick is named by its compendium id (ID_FMP_POWER_14498); the seated card is looked up by the build's own record id
  // (a uuid) and its name (usePowerUsage `buildVttPower`), so the row is keyed by those too — keyed by the compendium id
  // alone it never reached Moose's Magic Stones.
  const pickedRecords = Object.values((p.selectedPowers ?? {}) as Record<string, { id?: unknown; internalId?: unknown; name?: unknown } | null>);
  for (const [powerId, g] of selectKeywordGrants(features.map(f => ({ id: f.id, name: f.name, text: f.text })), bundle, p.resolvedChoices as Record<string, unknown> | undefined)) {
    const rec = pickedRecords.find(r => r && (r.internalId === powerId || r.id === powerId));
    // One row per card (the name and the id keys are both read for the same card, so a row under each would add the
    // keyword twice): the build record's id when the pick is one of the build's chosen powers, else the compendium id
    // (a granted card is seated under it — the Dilettante pick).
    const key = (typeof rec?.id === 'string' && rec.id ? rec.id : powerId).toLowerCase();
    const rows = powerModifications.get(key) ?? [];
    rows.push({ field: 'Keywords', listAddition: g.keywords.join(', '), source: g.source });
    powerModifications.set(key, rows);
  }
  // A hybrid's halves are roots like any other, so their Hybrid Class entries
  // are already in `bundle` — and each carries the corpus's own `_BaseClass`.
  // The sheet's implement resolver needs that mapping to match the authored
  // weapliment rows, which name the base class and no hybrid id at all.
  const hybridBaseClassIds: Record<string, string> = {};
  // 0.8.363 (E, 95lkHNlq): and the base class's name ("Hybrid Fighter" → fighter), so a hybrid's power cards,
  // which name their class by id (Class "ID_FMP_CLASS_3"), are seated with the class's name — what a class-scoped trigger
  // (Combat Challenge (Hybrid): "your fighter powers") and a class keyword predicate compare against.
  const hybridBaseClassNames: Record<string, string> = {};
  // 0.8.363 (verify lane): read through hybridBaseClassesFrom — without it both maps stayed empty on the table's own
  // path (the API never sends `_BaseClass`), Stamp's cards kept "id_fmp_class_3" and Combat Challenge (Hybrid) marked
  // after no power at all.
  {
    let names: Record<string, string> | null = null;
    if (bundle.some(e => e.elementType === 'Hybrid Class' && !e.specifics?.['_BaseClass'])) {
      try {
        const { loadNameMap } = await import('../api/interpreter.js');
        names = await loadNameMap();
      } catch { names = null; }
    }
    const halves = hybridBaseClassesFrom(bundle, names);
    Object.assign(hybridBaseClassIds, halves.ids);
    Object.assign(hybridBaseClassNames, halves.names);
  }
  // 0.8.363 (E, 95lkHNlq): a hybrid's paragon path prerequisite — Combat Challenge (Hybrid) counts "your fighter paragon
  // path powers", and a fighter paragon path is one whose prerequisite names the class (assassinPathPowers.ts).
  let paragonPath: HeroSources['paragonPath'];
  const pathId = typeof p.paragonPathInternalId === 'string' ? p.paragonPathInternalId : null;
  if (pathId && Object.keys(hybridBaseClassIds).length) {
    try {
      paragonPath = { id: pathId, prereqs: await fetchEntryPrereqs(pathId) };
    } catch (e) {
      warnings.push(`could not read the paragon path's prerequisite (${(e as Error).message}) — a hybrid class feature that names the class's paragon path powers counts its class powers only`);
    }
  }
  // 0.8.351 (B-HYB2): the striker tier damage channels and the assassin poisons (heroPoisonsAndTurnDamage.ts).
  const extra = await heroPoisonsAndTurnDamage({
    bundle, granted, features, payload: p, level, rowById, fetchRows: fetchEntryDetails,
  });
  items.push(...extra.items);
  warnings.push(...extra.warnings);
  // 0.8.349 (D-ITEMS): the race root's own name (Eladrin Boots' "if you're an eladrin").
  const raceName = roots.filter(r => r.type === 'race').map(r => bundle.find(e => e.internalId === r.id)).find(row => row && /^race$/i.test(row.elementType ?? ''))?.name;
  // 0.8.353 (O-ITEMS2, plan decision 11): the race's (or racial variant's) Vision field.
  const vision = raceVision(bundle, roots.filter(r => r.type === 'race').map(r => r.id));
  return { features, items, warnings, ...(size?{size}:{}), ...(raceName ? { raceName } : {}), ...(vision ? { vision } : {}),
    ...(extra.turnDamageChannels.length ? { turnDamageChannels: extra.turnDamageChannels } : {}),
    ...(extra.poison ? { poison: extra.poison } : {}), ...(grantedCards.length ? { grantedPowerCards: grantedCards } : {}), ...(companionProviders !== undefined ? { companionProviders } : {}), ...(powerModifications.size ? { powerModifications } : {}), ...(powerTextAdditions.length ? { powerTextAdditions } : {}), ...(powerDamageChannels.size ? { powerDamageChannels } : {}), ...(Object.keys(hybridBaseClassIds).length ? { hybridBaseClassIds } : {}), ...(Object.keys(hybridBaseClassNames).length ? { hybridBaseClassNames } : {}), ...(paragonPath ? { paragonPath } : {}), ...(Object.keys(itemRules).length ? { itemRules } : {}), ...(Object.keys(itemImplementEquiv).length ? { itemImplementEquiv } : {}) };
}

/** "Bear 1st Level" → Bear; else the card's own name after "Companion: ". */
function beastNameOf(companionLine: string, cardName: string): string {
  return /^(.*?)\s+\d+(?:st|nd|rd|th)\s+level$/i.exec(companionLine)?.[1]?.trim()
    || companionLine.replace(/\s+\d+(?:st|nd|rd|th)\s+level$/i, '').trim()
    || cardName.replace(/^companion:\s*/i, '').trim();
}

/** 0.8.317 (E1 fix round): the beast a legacy "Companion: <Name> <N>th Level" card seats, by name — what its compendium
 *  row is looked up by. Null for any other card (the "Animal Companion" family reads its own numbers). */
export function legacyBeastNameOf(fields: Readonly<Record<string, string>> | null | undefined, cardName: string): string | null {
  const companionLine = (fields?.['Companion'] ?? '').trim();
  if (!companionLine || !(fields?.['Hit Points'] ?? '').trim() || (fields?.['Animal Companion'] ?? '').trim()) return null;
  return beastNameOf(companionLine, cardName) || null;
}

/** 0.8.317 (E1 fix round): where the loader leaves a legacy beast's compendium row in the details map. */
export function beastRowKey(beastName: string): string {
  return `companion-row:${beastName.trim().toLowerCase()}`;
}

/** Update 1 (S7, summon.spiritCompanion): the beast / animal companion a SHEET carries as a card.
 *
 *  The builder registers the pick as a granted entry and the card is a power whose FIELDS are the
 *  companion's stat block ("Companion: Bear" — Defenses, Hit Points, Statistics, the six abilities).
 *  One rule for that SHAPE of card, never a beast by name: any card whose fields carry a "Companion"
 *  line beside a "Hit Points" line seats an owned creature beside its hero, owned by it and acting on
 *  its turn with its actions.
 *
 *  Nothing is invented. The Attack field of every one of these cards reads "Beast's attack bonus vs.
 *  AC" — a NAME, not a number — so the beast is seated with no attack at all and the missing line
 *  comes back as a noted line for the run log.
 *  0.8.317 (E1 fix round): unless the seat found the beast's own compendium row by its name (`row`,
 *  `beastRowKey`), which prints the attack bonus and the damage die: then the beast carries the same basic
 *  attack the selected-companion seat gives it, and the ranger's beast powers roll its numbers. */
export function beastCompanionFrom(
  fields: Record<string, string>,
  cardName: string,
  seat: { id: string; controller: Controller; pos: Position; roomId?: string | null },
  level: number,
  /** 0.8.317 (E1 fix round): the beast's own compendium row ("Wolf" — Attack Bonus, Damage, Ability Score), when the
   *  seat found it by the beast's name. It prints the numbers the card only names ("Beast's attack bonus"). */
  row?: Readonly<Record<string, string>> | null,
  /** A hybrid ranger's beast rolls one lower (Martial Power's hybrid Beast Mastery). */
  hybrid = 0,
): { setup: MonsterSetup; notes: string[] } | null {
  const companionLine = (fields['Companion'] ?? '').trim();
  const hpLine = (fields['Hit Points'] ?? '').trim();
  if (!companionLine || !hpLine) return null;
  const maxHp = Number(/(\d+)/.exec(hpLine)?.[1] ?? NaN);
  if (!Number.isFinite(maxHp) || maxHp <= 0) return null;
  const beastName = beastNameOf(companionLine, cardName);
  const defLine = fields['Defenses'] ?? '';
  const num = (re: RegExp, from: string): number | null => {
    const m = re.exec(from);
    return m ? Number(m[1]) : null;
  };
  const stat = fields['Statistics'] ?? '';
  const SIZES: CreatureSize[] = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  const size = SIZES.find(sz => new RegExp(`\\b${sz}\\b`, 'i').test(stat)) ?? 'medium';
  const ability = (key: string, fallback = 10): number => num(/(-?\d+)/, fields[key] ?? '') ?? fallback;
  const notes: string[] = [];
  const attackLine = (fields['Attack'] ?? '').trim();
  const abilities = {
    str: ability('Strength'), con: ability('Constitution'), dex: ability('Dexterity'),
    int: ability('Intelligence'), wis: ability('Wisdom'), cha: ability('Charisma'),
  };
  // 0.8.317 (E1 fix round): the numbers the card names, read off the beast's own compendium row — its basic attack,
  // which is also what the ranger's beast powers roll ("Beast's attack bonus", [B]).
  const basic = row ? rangerBeastBasicAttack(row, level,
    { Str: abilities.str, Con: abilities.con, Dex: abilities.dex, Int: abilities.int, Wis: abilities.wis, Cha: abilities.cha }, hybrid) : null;
  // "Beast's attack bonus vs. AC" — the sheet names the bonus instead of printing one.
  if (!basic && attackLine && !/[+-]?\d/.test(attackLine)) {
    notes.push(`${attackLine} — no attack bonus on the sheet, so the ${beastName.toLowerCase()} is seated without an attack, and the beast's secondary attacks on your cards are left to the table`);
  }
  if (basic) notes.push(`${beastName}: ${basic.name}, +${basic.attackBonus} vs. AC, ${basic.damage.count}d${basic.damage.sides}${basic.damage.bonus ? `${basic.damage.bonus > 0 ? '+' : ''}${basic.damage.bonus}` : ''} damage — from the ${beastName.toLowerCase()}'s own companion row (its attack bonus + your level)`);
  const setup: MonsterSetup = {
    kind: 'monster',
    id: `${seat.id}-beast`,
    name: beastName,
    side: 'party',
    controller: seat.controller,
    // Beside its hero: the engine settles the square when it is taken.
    pos: { x: seat.pos.x + 1, y: seat.pos.y, elev: seat.pos.elev ?? 0 },
    roomId: seat.roomId ?? null,
    level,
    role: null,
    groupRole: 'standard',
    size,
    maxHp,
    speed: num(/speed:?\s*(\d+)/i, stat) ?? 6,
    abilities,
    defenses: {
      ac: num(/\bAC\s+(\d+)/i, defLine) ?? 10,
      fort: num(/\bFortitude\s+(\d+)/i, defLine) ?? 10,
      ref: num(/\bReflex\s+(\d+)/i, defLine) ?? 10,
      will: num(/\bWill\s+(\d+)/i, defLine) ?? 10,
    },
    // No attack unless the beast's own row printed it: the card gives a name where a number belongs (see the note
    // above). With the row, the same basic attack the selected-companion seat builds.
    powers: basic ? [{ id: `${seat.id}-beast:basic`, name: basic.name, kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
      keywords: [], area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: basic.attackBonus, kind: 'melee' }, attackParts: levelPlusParts(level, basic.attackBonus - level, 'your level'), basic: 'melee',
      hit: [{ kind: 'damage', damage: { dice: `${basic.damage.count}d${basic.damage.sides}`, flat: basic.damage.bonus, type: [] } }], miss: [], effect: [] }] : [],
    ownerId: seat.id,
    companion: { kind: 'beast', acts: 'ownersTurn', label: beastName },
  };
  return { setup, notes };
}

/**
 * 0.8.314 (ticket EGKysUogBIiqltiAmDmk): "find how to summon my fey beast companion from the feat
 * that allowed me to take a fey beast companion." There was nothing to find. The Fey Beast Tamer theme's
 * starting feature grants a POWER card whose fields are the beast's stat block, plus one `(Companion)` entry
 * per level that is a level marker and nothing else (they carry no statistics at all — checked on prod).
 * `beastCompanionFrom` above could not read that card: the marker field is "Animal Companion", not
 * "Companion", and its Hit Points read "(your bloodied value)" with no digits in them, so it returned null
 * and the beast never reached the board.
 *
 * The theme's printed rules are the Sentinel animal's, word for word — "While you are within 20 squares of
 * your fey beast companion, it relies on your guidance … For your fey beast companion to take a standard
 * action, you must take a standard action to command it", the 20-square independence clause, and the same
 * minor-action-and-a-surge recall. Nothing is summoned: the beast is simply THERE, which is why the seat had
 * no button to find. It is seated at the start of the delve, on the sentinel family's action rules.
 *
 * One rule for that SHAPE of card, never a beast by name: the Unicorn Destrier and every other
 * "<Name> - <something> Companion" card in the corpus reads the same way.
 *
 * What the numbers mean: these cards print the level-1 line (the compendium's own companion rows print the
 * base with "Add your level to each defense"), so a defense is the printed number plus `level - 1`, an
 * attack bonus is the printed "your level + N", and the damage is the printed dice plus one-half the level.
 * Anything the block does not print is left off and said out loud rather than invented.
 */
/**
 * 0.8.314: the printed FORM of a companion card's attack — "Melee 1", "Reach 2", "Ranged 10",
 * "Close burst 1", "Close blast 3". Anything else returns null, and the caller seats no attack rather than
 * inventing a melee reach 1 (the Unicorn Destrier kicks at Melee 1; a card that breathes at Close blast 3
 * is not the same power). `Melee touch`/`Melee weapon` read as reach 1, which is what they mean.
 */
function attackForm(text: string): { area: NonNullable<MonsterSetup['powers'][number]['area']>; kind: 'melee' | 'ranged' | 'close' } | null {
  const line = /Attack:\s*([^\r\n]+)/i.exec(text)?.[1] ?? text;
  const burst = /\bClose\s+burst\s+(\d+)/i.exec(line);
  if (burst) return { area: { kind: 'closeBurst', size: Number(burst[1]) }, kind: 'close' };
  const blast = /\bClose\s+blast\s+(\d+)/i.exec(line);
  if (blast) return { area: { kind: 'closeBlast', size: Number(blast[1]) }, kind: 'close' };
  const ranged = /\bRanged\s+(\d+)/i.exec(line);
  if (ranged) return { area: { kind: 'ranged', range: Number(ranged[1]) }, kind: 'ranged' };
  const melee = /\b(?:Melee|Reach)\s+(\d+)/i.exec(line);
  if (melee) return { area: { kind: 'melee', reach: Number(melee[1]) }, kind: 'melee' };
  if (/\bMelee\s+(?:touch|weapon|basic)/i.test(line)) return { area: { kind: 'melee', reach: 1 }, kind: 'melee' };
  return null;
}

export function animalCompanionCardFrom(
  fields: Record<string, string>,
  cardName: string,
  seat: { id: string; controller: Controller; pos: Position; roomId?: string | null },
  level: number,
  ownerBloodied: number | null,
  /** The CARD's own id. A sheet may carry two of these (a beast and a mount); one shared creature id
   *  would have the second overwrite the first in `state.combatants`. */
  cardId = 'card',
): { setup: MonsterSetup; notes: string[]; printed: Record<string, string> } | null {
  const marker = (fields['Animal Companion'] ?? '').trim();
  if (!marker) return null;
  const defLine = (fields['Defenses'] ?? '').trim();
  const hpLine = (fields['Hit Points'] ?? '').trim();
  if (!defLine && !hpLine) return null;
  const notes: string[] = [];
  const beastName = marker.split(/\s+[-–]\s+/)[0].trim() || cardName.trim();
  const num = (re: RegExp, from: string): number | null => { const m = re.exec(from); return m ? Number(m[1]) : null; };

  // Hit points: a printed number, else "(your bloodied value)" from the owner's own sheet.
  let maxHp = num(/(\d+)/, hpLine) ?? 0;
  if (!maxHp && /bloodied value/i.test(hpLine)) maxHp = ownerBloodied ?? 0;
  if (!maxHp) { notes.push(`${beastName}: the card prints no hit points ("${hpLine || 'none'}") — not seated`); return null; }

  const stat = fields['Statistics'] ?? '';
  const SIZES: CreatureSize[] = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  const size = SIZES.find(sz => new RegExp(`\\b${sz}\\b`, 'i').test(stat)) ?? 'medium';
  // (e) The printed rule, verified on prod against this family's own compendium row
  // (ID_FMP_ASSOCIATE_53, "Trained Blink Dog"): "Defenses (Add your level to each defense) AC 15,
  // Fortitude 13, Reflex 13, Will 13" — and the theme's starting feature says "its hit points, defenses,
  // and attack values are determined by your level". So the defenses DO rise per level; what a card does
  // not always say is which level it printed. A card that carries the instruction prints the BASE and
  // takes the whole level; a card without it (the TIV homebrew cards, whose AC 16 is that row's 15 + 1)
  // prints the level-1 line and takes level - 1. The second reading is an inference and says so.
  const addsLevel = /add your level/i.test(defLine);
  const levelBump = addsLevel ? level : Math.max(0, level - 1);
  if (!addsLevel && level !== 1) {
    notes.push(`${beastName}: the card prints one level's defenses and does not say how they rise ("${defLine}") — read as the level-1 line with +1 per level after, which is what this family's compendium row ("Add your level to each defense") comes to`);
  }
  const def = (label: string, re: RegExp, fallback: number): number => {
    const printed = num(re, defLine);
    // Nothing invented quietly: a defense the card does not print is named, with the line that failed to
    // give it up and the number it was left at.
    if (printed == null) notes.push(`${beastName}: the card prints no ${label} ("${defLine || 'no Defenses line'}") — left at ${fallback}`);
    return (printed ?? fallback) + levelBump;
  };

  // The six scores live in one run-on line ("Str 14 * Dex 20 * Wis 14\rCon 17 * Int 2 * Cha 6"), on whichever
  // field the card put them on — "Skills" on the fey beast cards.
  const abilityText = Object.values(fields).join('\n');
  const abilityOf = (word: string, fallback: number): number =>
    num(new RegExp(`\\b${word}\\s+(\\d+)`, 'i'), abilityText) ?? fallback;

  // (c) Two such cards on one sheet (a beast and a mount) must not share a creature id: the second would
  // overwrite the first in `state.combatants`.
  const companionId = `${seat.id}-companion-${cardId}`;

  // The standard-action attack: the first field whose value prints an "Attack:" and a "Hit:".
  const powers: MonsterSetup['powers'] = [];
  const attackField = Object.entries(fields).find(([k, v]) =>
    k !== 'Statistics' && /\bAttack:\s/i.test(v) && /\bHit:\s/i.test(v));
  if (attackField) {
    const [name, text] = attackField;
    const bonus = num(/your level\s*\+\s*(\d+)/i, text);
    // The attack's FORM is read, never assumed: a "Ranged 10" or a "Close burst 2" card seated as a melee
    // reach-1 swing would be a different power. A form the grammar does not know seats no attack at all.
    const form = attackForm(text);
    if (!form) notes.push(`${name}: "${(/Attack:\s*([^\r\n;]+)/i.exec(text)?.[1] ?? text).trim()}" is an attack form the grammar does not read — ${beastName} is seated without an attack`);
    const vsWord = /vs\.?\s*(AC|Fortitude|Reflex|Will)/i.exec(text)?.[1]?.toLowerCase() ?? 'ac';
    const vs = (vsWord === 'fortitude' ? 'fort' : vsWord === 'reflex' ? 'ref' : vsWord === 'will' ? 'will' : 'ac') as DefenseKey;
    // "1d8 + one-half your level damage", with a "Level 21: 2d8 …" tier line.
    const tier21 = /Level\s+21:\s*(\d+)d(\d+)/i.exec(text);
    const base = /Hit:\s*(\d+)d(\d+)/i.exec(text);
    const dice = level >= 21 && tier21 ? `${tier21[1]}d${tier21[2]}` : base ? `${base[1]}d${base[2]}` : null;
    const halfLevel = /one-half your level/i.test(text) ? Math.floor(level / 2) : 0;
    if (bonus != null && dice && form) {
      powers.push({
        id: `${companionId}:basic`, name, kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
        keywords: [], area: form.area,
        targets: { count: form.kind === 'melee' ? 'one' : 'each', filter: 'creature' },
        attack: { vs, bonus: level + bonus, kind: form.kind }, attackParts: levelPlusParts(level, bonus, 'your level'),
        // Only a melee swing at one creature is a BASIC attack (RC p.246). Marking a burst or a ranged
        // card one would offer it for opportunity attacks and charges it cannot make.
        ...(form.kind === 'melee' ? { basic: 'melee' as const } : {}),
        hit: [{ kind: 'damage', damage: { dice, flat: halfLevel, type: [] } }], miss: [], effect: [],
      } as MonsterSetup['powers'][number]);
    } else if (form) {
      notes.push(`${name}: the attack line does not print a bonus and dice the grammar can read — ${beastName} is seated without an attack`);
    }
  } else {
    notes.push(`${beastName} is seated without an attack: the card prints no Attack/Hit line`);
  }

  // Every other field is a printed benefit. The fey-beast dialect writes an aura as
  // `"<Field>": "(Keyword * Aura N)\r<sentence>"`; `companionPrintedTraits` reads "<Label> (Aura N): <sentence>",
  // so the key becomes the label and the two shapes meet.
  const STAT_KEYS = new Set(['Defenses', 'Hit Points', 'Statistics', 'Skills', 'Power Usage', 'Animal Companion', attackField?.[0] ?? '']);
  const printed: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (STAT_KEYS.has(k) || !v?.trim()) continue;
    const aura = /^\(([^)]*?)\bAura\s+(\d+)\s*\)\s*[\r\n]+([\s\S]+)$/i.exec(v.trim());
    printed[k] = aura ? `${k} (Aura ${aura[2]}): ${aura[3].trim()}` : v.trim();
  }

  const setup: MonsterSetup = {
    kind: 'monster',
    id: companionId,
    name: beastName,
    side: 'party',
    controller: seat.controller,
    pos: { x: seat.pos.x + 1, y: seat.pos.y, elev: seat.pos.elev ?? 0 },
    roomId: seat.roomId ?? null,
    level,
    role: null,
    groupRole: 'standard',
    size,
    maxHp,
    // "Your companion shares your healing surge total" — it keeps none of its own.
    surges: 0,
    surgeValue: Math.floor(maxHp / 4),
    speed: num(/speed:?\s*(\d+)/i, stat) ?? 6,
    abilities: {
      str: abilityOf('Str', 10), con: abilityOf('Con', 10), dex: abilityOf('Dex', 10),
      int: abilityOf('Int', 10), wis: abilityOf('Wis', 10), cha: abilityOf('Cha', 10),
    },
    defenses: {
      ac: def('AC', /\bAC\s+(\d+)/i, 10), fort: def('Fortitude', /\bFortitude\s+(\d+)/i, 10),
      ref: def('Reflex', /\bReflex\s+(\d+)/i, 10), will: def('Will', /\bWill\s+(\d+)/i, 10),
    },
    powers,
    ownerId: seat.id,
    // The printed action rules ARE the Sentinel animal's (see the note above), so it rides that family:
    // it follows while the party explores, it acts on its owner's turn on commands, and it is recalled for
    // a minor and a healing surge. A family of its own is a data change, not a rules one.
    companion: { kind: 'animal', acts: 'ownersTurn', label: beastName, sharedMovement: 'sentinel-animal' },
  };
  return { setup, notes, printed };
}

/**
 * pass69 (companions): what a companion's PRINTED benefit lines are worth on
 * the board.
 *
 * Every seated companion used to carry its printed benefits as prose notes
 * ("power: Guardian Companion (Aura 1): Allies gain a +2 power bonus to all
 * defenses while in aura") -- the Bear's aura never reached the aura
 * machinery, the Boar never charged faster or harder, the Raptor never flew.
 * This reads the printed sentence, not the beast: the phrasing decides the
 * shape, so a companion the compendium prints tomorrow with the same wording
 * is built the same way, and a sentence outside the grammar stays a line of
 * printed text beside the creature (fail loud) instead of being dropped.
 *
 * A bonus "equal to its Strength modifier" / "equal to the wolf's Wisdom
 * modifier" is resolved against the creature's OWN final ability scores.
 */
export interface CompanionPrintedTraits {
  auras: AuraDef[];
  modifiers: Modifier[];
  speeds: Speeds;
  traits: TraitKey[];
  /** 0.8.351 (O-GRAMMAR-C item 3): a printed chance trait read as the creature's own trigger (the Displacer Beast's
   *  Displacement — `companionChanceTrait`). */
  triggers: TriggerDef[];
  /** Printed benefit lines the grammar could not build, verbatim; `why`
   *  replaces the default reason when the engine has no such concept at all. */
  unbuilt: Array<{ field: string; text: string; why?: string }>;
}

const COMPANION_ABILITY_WORDS: Record<string, AbilityKey> = {
  strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha',
};

/** "+2 bonus to its damage roll" -> 2; "equal to its Strength modifier" -> that score's modifier. */
function printedBonusValue(sentence: string, abilities: Record<AbilityKey, number>): { value: number; label: string } | null {
  const flat = /\+(\d+)\s+(?:power\s+|untyped\s+)?bonus/i.exec(sentence);
  if (flat) return { value: Number(flat[1]), label: `+${flat[1]}` };
  const byAbility = /equal to (?:its|the [a-z]+'s|your)\s+(strength|constitution|dexterity|intelligence|wisdom|charisma)\s+modifier/i.exec(sentence);
  if (byAbility) {
    const key = COMPANION_ABILITY_WORDS[byAbility[1].toLowerCase()]!;
    return { value: Math.floor((abilities[key] - 10) / 2), label: `${byAbility[1].toLowerCase()} modifier` };
  }
  return null;
}

/** Which roll the printed sentence bonuses, and under what condition. */
function printedRollScope(sentence: string): { applies: 'attack' | 'damage'; predicate: Predicate } | null {
  const damage = /\bdamage rolls?\b/i.test(sentence);
  const attack = /\battack rolls?\b/i.test(sentence);
  if (!damage && !attack) return null;
  const applies = damage ? 'damage' as const : 'attack' as const;
  if (/\bopportunity attack/i.test(sentence)) return { applies, predicate: { kind: 'opportunityAttack' } };
  if (/\bcharg(?:e|es|ing)\b/i.test(sentence)) return { applies, predicate: { kind: 'charging' } };
  if (/\bcombat advantage\b/i.test(sentence)) return { applies, predicate: { kind: 'target.grantsCA' } };
  return null;
}

/** A printed aura sentence -> the aura's field, or null when it is outside the grammar. */
function printedAuraEffects(sentence: string): ZoneEffects | null {
  // "Allies gain a +2 power bonus to all defenses while in aura." (Bear Companion, HotFK)
  const defenses = /\b(allies|enemies|creatures)\b[^.]*?\bgains? a \+(\d+)\s*(power|untyped|feat|item)?\s*bonus to (all defenses|AC|Fortitude|Reflex|Will)\b/i.exec(sentence);
  if (defenses) {
    const named = defenses[4].toLowerCase();
    const which = named === 'all defenses' ? 'all' as const : [(named === 'ac' ? 'ac' : named) as DefenseKey];
    const filter = defenses[1].toLowerCase() === 'allies' ? 'ally' as const : defenses[1].toLowerCase() === 'enemies' ? 'enemy' as const : 'creature' as const;
    return {
      filter, filters: { whileInside: filter },
      whileInside: [{ kind: 'defenseBonus', value: Number(defenses[2]), which, bonusType: (defenses[3]?.toLowerCase() as Modifier['type']) ?? 'power', duration: 'encounter' }],
    };
  }
  // "Enemies grant combat advantage while in the aura." (Wolf Companion, HotFK)
  const grantCA = /\b(allies|enemies|creatures)\b[^.]*?\bgrants? combat advantage\b/i.exec(sentence);
  if (grantCA) {
    const filter = grantCA[1].toLowerCase() === 'allies' ? 'ally' as const : grantCA[1].toLowerCase() === 'enemies' ? 'enemy' as const : 'creature' as const;
    return { filter, filters: { whileInside: filter }, whileInside: [{ kind: 'condition', condition: 'grantingAdvantage', duration: 'encounter' }] };
  }
  return null;
}

/**
 * The printed Senses line. The engine already reads these words off a monster's
 * stat block the same way (`effectText.ts`: darkvision, blindsight, tremorsense
 * and truesight become traits; LOW-LIGHT vision deliberately does not, because
 * the engine models no light levels), so a companion's Senses line is read with
 * the same rule rather than a second one.
 */
function printedSenses(text: string): { traits: TraitKey[]; leftover: string[]; noEffect: string[] } {
  const traits: TraitKey[] = [], leftover: string[] = [], noEffect: string[] = [];
  for (const part of text.split(/[,;]+/).map(t => t.trim()).filter(Boolean)) {
    const word = /^(darkvision|blindsight|tremorsense|truesight)\b/i.exec(part)?.[1]?.toLowerCase();
    if (word) { if (!traits.includes(word as TraitKey)) traits.push(word as TraitKey); continue; }
    if (/^low-light vision$/i.test(part)) { noEffect.push(part); continue; }
    leftover.push(part);
  }
  return { traits, leftover, noEffect };
}

/** "Fly 7 squares (hover)", "swim 5 squares", "climb 6 squares (spider climb)", "fly 8", "8 when charging". */
function printedSecondarySpeed(text: string, baseSpeed: number): { speeds: Speeds; traits: TraitKey[]; modifiers: Modifier[] } | null {
  const mode = /\b(fly|swim|climb|burrow)\s+(\d+)/i.exec(text);
  if (mode) {
    const n = Number(mode[2]);
    const kind = mode[1].toLowerCase() as 'fly' | 'swim' | 'climb' | 'burrow';
    const hover = /\bhover\b/i.test(text);
    const traits: TraitKey[] = [];
    if (kind === 'fly') traits.push('flying');
    if (hover) traits.push('hover');
    if (/\bspider climb\b/i.test(text)) traits.push('spiderClimb');
    return { speeds: { [kind]: n, ...(hover ? { hover: true } : {}) }, traits, modifiers: [] };
  }
  // "8 when charging" -- an absolute speed for the charge only; the delta is what `speedFor` adds.
  const charging = /^(\d+)\s+when charging$/i.exec(text.trim());
  if (charging && Number.isSafeInteger(baseSpeed) && baseSpeed > 0) {
    const delta = Number(charging[1]) - baseSpeed;
    if (delta === 0) return { speeds: {}, traits: [], modifiers: [] };
    return { speeds: {}, traits: [], modifiers: [{ source: `speed ${charging[1]} when charging`, applies: 'speed', type: 'untyped', value: delta, predicate: { kind: 'charging' } }] };
  }
  return null;
}

/** 0.8.351 (O-GRAMMAR-C item 5): every Sustain line a card prints ("Sustain Minor: …", "Sustain Standard: …"), in the sheet's
 *  order of actions, keyed as the compendium nests them (with or without the leading space). */
export function sustainLinesOf(f: Record<string, string> | null | undefined): string[] {
  const out: string[] = [];
  for (const k of ['Sustain Minor', 'Sustain Move', 'Sustain Standard']) {
    const v = f?.[k] ?? f?.[` ${k}`];
    if (typeof v === 'string' && v.trim()) out.push(`${k}: ${v}`);
  }
  return out;
}

export function companionPrintedTraits(
  instanceId: string,
  printed: Readonly<Record<string, string>>,
  creature: { abilities: Record<AbilityKey, number>; speed: number },
): CompanionPrintedTraits {
  const out: CompanionPrintedTraits = { auras: [], modifiers: [], speeds: {}, traits: [], triggers: [], unbuilt: [] };
  // A beast's `Power` field RESTATES the dedicated field beside it ("Charge: When
  // charging, a boar gains..." is the same sentence as `Charge`). Build each printed
  // sentence once, whichever field carries it, so a benefit is neither doubled nor
  // reported twice.
  const built = new Set<string>();
  const normal = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
  for (const [field, raw] of Object.entries(printed)) {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    // "<Label> (Aura N): <sentence>" -- the printed aura.
    const aura = /^(.*?)\s*\(\s*Aura\s+(\d+)\s*\)\s*:\s*(.+)$/i.exec(text);
    if (aura) {
      const effects = printedAuraEffects(aura[3]);
      if (effects) {
        if (!built.has(normal(text))) {
          built.add(normal(text));
          out.auras.push({ id: `${instanceId}:aura:${out.auras.length}`, label: aura[1].trim() || 'Companion Aura', radius: Number(aura[2]), effects, text });
        }
        continue;
      }
      out.unbuilt.push({ field, text });
      continue;
    }
    if (field === 'Senses') {
      const senses = printedSenses(text);
      out.traits.push(...senses.traits.filter(t => !out.traits.includes(t)));
      for (const t of senses.noEffect) out.unbuilt.push({ field, text: t, why: 'the engine models no light levels, so it has no play effect.' });
      for (const t of senses.leftover) out.unbuilt.push({ field, text: t });
      continue;
    }
    // "<Label>: <sentence>" on the `Power` field restates the dedicated field beside
    // it; the printed LABEL is the better name for the modifier either way.
    const restated = /^(Charge|Opportunity Attacks?|Combat Advantage)\s*:\s*(.+)$/i.exec(text);
    const label = restated?.[1] ?? field, sentence = restated?.[2] ?? text;
    const scope = printedRollScope(sentence);
    const bonus = scope ? printedBonusValue(sentence, creature.abilities) : null;
    if (scope && bonus) {
      if (!built.has(normal(sentence))) {
        built.add(normal(sentence));
        out.modifiers.push({ source: `${label}: ${bonus.label}`, applies: scope.applies, type: 'untyped', value: bonus.value, predicate: scope.predicate });
      }
      continue;
    }
    // 0.8.351 (O-GRAMMAR-C item 3): "When a melee or a ranged attack hits the displacer beast, roll a d20. …" — rolled by the engine.
    const chance = companionChanceTrait(field, text);
    if (chance) {
      if (!built.has(normal(text))) { built.add(normal(text)); out.triggers.push(chance); }
      continue;
    }
    const speed = field === 'Secondary Speed' ? printedSecondarySpeed(text, creature.speed) : null;
    if (speed) {
      if (!built.has(normal(text))) {
        built.add(normal(text));
        out.speeds = { ...out.speeds, ...speed.speeds };
        out.traits.push(...speed.traits);
        out.modifiers.push(...speed.modifiers);
      }
      continue;
    }
    out.unbuilt.push({ field, text });
  }
  return out;
}

/** Fetch what a seat needs and compile it. `token` = the seat's token id
 *  and square; the clone doc is read by id (the host may read every
 *  linked clone). */
export async function loadHeroSetup(seat: HeroSeat, opts: { details?: PowerDetailMap; sources?: HeroSources } = {}): Promise<HeroBuildResult> {
  const char = await loadCharacter(seat.characterId);
  if (!char?.payload) throw new Error(`Character ${seat.characterId} has no build`);
  // New seats derive current inputs in isolation; never reuse an unversioned saved stamp.
  // Resumed encounters load their existing engine state and do not call this entry point.
  const { deriveCharacterSnapshot } = await import('../utils/deriveCharacterSnapshot.js');
  const derived = await deriveCharacterSnapshot(char.payload as Record<string, unknown>);
  if (derived.status === 'unresolved') {
    throw new Error(`Could not refresh ${char.name || 'character'} snapshot: ${derived.reasons.map(r => `${r.stage}: ${r.message}`).join('; ')}`);
  }
  const stamp: HeroStamp = derived.stamp;
  const current = { ...char, payload: derived.payload, level: Number(derived.payload.level) || char.level || 1 };
  const [details, sources] = await Promise.all([
    opts.details ?? fetchPowerDetails(current.payload, stamp.grantedPowers),
    // 0.8.353 (B-HYB3): the poisons prepared at the last extended rest live on the character doc (top level), not in
    // the build; the seat's poison reader takes them beside the payload.
    opts.sources ?? loadHeroSources(char.preparedPoisons ? { ...(current.payload as Record<string, unknown>), preparedPoisons: char.preparedPoisons } : current.payload, current.level, stamp.selectedCompanionProviders),
  ]);
  // An enrichment the derivation could not re-read is not a reason to refuse
  // the seat, but the sheet says what it could not refresh.
  const degraded = (derived.warnings ?? []).map(w =>
    `could not refresh ${/equipment-details/.test(w.stage) ? 'this build’s equipment details' : w.stage} (${w.message}) — the items keep what they were saved with`);
  // 0.8.314 (report #5): a feat that REPLACES a printed power ("Replace your razor storm power with the
  // following power") points at a compendium entry nothing else on the sheet references, so its card is not in
  // the details map. Fetch it once the features are known, and let the swap below read it; a failed fetch
  // simply leaves the printed power in place.
  // 0.8.315: the pairs are READ off the feats' own descriptions rather than named in a registry, so the
  // replacement is found by NAME (the feat's own, or the one its sentence names) through the search endpoint
  // the client already uses. The fields are cached under the swap's own key, so the build does not have to
  // know which compendium id — or none — the lookup landed on.
  const swaps = featPowerSwapsFrom(sources.features);
  if (swaps.length) {
    try {
      const wanted = new Map<string, string>(); // compendium id → the swap key it answers
      for (const swap of swaps) {
        const id = swap.powerId ?? await findPowerIdByName(swap.powerName);
        if (id) wanted.set(id, featPowerSwapDetailKey(swap));
      }
      if (wanted.size) {
        for (const row of await fetchEntryDetails([...wanted.keys()])) {
          const key = wanted.get(row.internalId ?? '') ?? wanted.get(row.id);
          if (key && Object.keys(row.fields ?? {}).length) details.set(key, { fields: row.fields });
        }
      }
    } catch (e) { console.warn('[hero-setup] feat power swap details', e); }
  }
  // 0.8.317 (E1 fix round): a legacy "Companion: Wolf" card names its beast's attack bonus instead of printing it; the
  // beast's own compendium row ("Wolf") prints it, with its damage die. Found by the beast's name, the row rides the
  // details map (`beastRowKey`) for `buildHeroSetup`. Only when that card is the one that seats the beast (no
  // selected-companion snapshot); a failed lookup leaves the beast without an attack, as before, and says so.
  if (sources.companionProviders === undefined) {
    try {
      const beasts = new Set<string>();
      for (const d of details.values()) { const n = legacyBeastNameOf(d.fields, ''); if (n) beasts.add(n); }
      for (const n of beasts) {
        const id = await findEntryIdByName(n, 'companion');
        if (!id) continue;
        const row = (await fetchEntryDetails([id]))[0];
        if (row && Object.keys(row.fields ?? {}).length) details.set(beastRowKey(n), { fields: row.fields });
      }
    } catch (e) { console.warn('[hero-setup] beast companion rows', e); }
  }
  const result = buildHeroSetup(current, stamp, details, seat, sources);
  if (degraded.length) result.warnings = [...result.warnings, ...degraded];
  return result;
}

// ── The build ─────────────────────────────────────────────────────────────

/** Pure given the loaded pieces (tests feed fixtures here). */
/**
 * The seat's standing resistances, the highest of each kind. 0.8.330: an attack-scoped one keeps its scope (keyed apart
 * from the unscoped one of the same type). 0.8.362 (E2, a user's Belt of Sonnlinor Righteousness): so does one held
 * only while an item is in hand or only in a state ("when you have 0 hit points or fewer") — a resist 30 at 0 hit points
 * had replaced the resist 5 the hero holds all the time, and the engine picks the best one that applies when damage lands.
 */
export function bestStandingResists(resist: StandingResist[]): StandingResist[] {
  const best = new Map<string, StandingResist>();
  for (const r of resist) {
    const scoped = r as StandingResist & { predicate?: unknown };
    const key = `${r.type}|${(r.attackKind ?? []).join(',')}|${r.whileHolding ?? ''}|${scoped.predicate ? JSON.stringify(scoped.predicate) : ''}`;
    if ((best.get(key)?.value ?? 0) < r.value) best.set(key, r);
  }
  return [...best.values()];
}

export function buildHeroSetup(
  /** `cachedStats` is the stamp the character was SAVED with; `stamp` below is
   *  the one this seat derived now. The two disagree on 289 of 916 community
   *  saves, and the Start says which numbers when they do. */
  char: Pick<FirestoreCharacter, 'name' | 'level' | 'className' | 'payload'> & { portraitUrl?: string | null; cachedStats?: unknown },
  stamp: HeroStamp | undefined,
  details: PowerDetailMap,
  seat: HeroSeat,
  sources: HeroSources = { features: [], items: [] },
): HeroBuildResult {
  const warnings: string[] = [...(sources.warnings ?? [])];
  const lines: SheetLine[] = [];
  const level = char.level ?? 1;
  const build = char.payload as SavedBuild;
  const abilities = abilityMap(stamp, build);
  const n = normalizeBuild(build);
  const className = char.className ?? null;
  const classLower = (className ?? '').toLowerCase();
  // Power cards sometimes store their Class field as an internal ID. Build a
  // data-derived ID -> display-name map from the saved class and selected
  // source powers so runtime predicates see "cleric"/"wizard" rather than
  // "id_fmp_class_2". Hybrid halves retain their own selected-power names.
  const powerClassNames = new Map<string, string>();
  const buildRecord = build as unknown as Record<string, unknown>;
  const selectedPowerRecords = buildRecord.selectedPowers && typeof buildRecord.selectedPowers === 'object'
    ? Object.values(buildRecord.selectedPowers as Record<string, Record<string, unknown> | null>)
    : [];
  for (const selected of selectedPowerRecords) {
    if (!selected) continue;
    const selectedClass = typeof selected.className === 'string' ? selected.className.trim().toLowerCase() : '';
    const selectedId = typeof selected.id === 'string' ? selected.id
      : typeof selected.internalId === 'string' ? selected.internalId : '';
    const sourceClass = details.get(selectedId)?.fields['Class']?.trim().toLowerCase() ?? '';
    if (selectedClass && sourceClass) powerClassNames.set(sourceClass, selectedClass);
  }
  const primaryClassId = typeof buildRecord.classInternalId === 'string'
    ? buildRecord.classInternalId.trim().toLowerCase() : '';
  if (primaryClassId && classLower && !/^hybrid\b/.test(classLower)) powerClassNames.set(primaryClassId, classLower);
  // 0.8.363 (E, 95lkHNlq): a hybrid's halves by name — Stamp's fighter cards carried "id_fmp_class_3", so the
  // hybrid's class-scoped triggers ("fighter") never matched them (and matched nothing else either).
  for (const [baseId, name] of Object.entries(sources.hybridBaseClassNames ?? {})) {
    const key = baseId.trim().toLowerCase();
    if (key && !powerClassNames.has(key)) powerClassNames.set(key, name.trim().toLowerCase());
  }
  /** 0.8.295: a hybrid's key abilities — each half's primary (read off the selected powers' classes), highest score first. */
  const hybridKeyAbilities = (cls: string, list: ReadonlyArray<{ className?: string | null }>, scores: Record<AbilityKey, number>): AbilityKey[] | null => {
    if (!/^hybrid\b/.test(cls)) return null;
    const primaries = [...new Set(list.map(x => keyAbilitiesOf(canonicalPowerClass(x.className ?? null))?.[0]).filter((k): k is AbilityKey => !!k))];
    if (!primaries.length) return null;
    return primaries.sort((a, b) => (scores[b] ?? 10) - (scores[a] ?? 10));
  };
  const canonicalPowerClass = (raw: string | null | undefined): string | null => {
    const key = raw?.trim().toLowerCase() ?? '';
    if (!key) return null;
    return powerClassNames.get(key) ?? key;
  };

  // The sheet's own power math, headless. Two things the SAVE could not carry
  // are attached to the build handed over — the payload itself is never
  // mutated, and nothing but the implement resolver reads either:
  //   * the halves' `_BaseClass` mapping, so an authored weapliment row that
  //     names only the base class matches a hybrid;
  //   * the service's current rules for equipped rows whose saved rules
  //     predate the weapliment marker, so a songblade saved last month is
  //     still bound as the implement without waiting for a builder re-save.
  // 0.8.333 (Nr9pffPeYKjXqsOTjTzt): the class NAME rides along for the weapliment rows that name their
  // class by word ("Druid,Shaman" on the Alfsair Spear) — the payload carries only the class id.
  // 0.8.348 D-RUNS (R4akWkDUfminJdEed57C — The Ineffable Secret of Death +3 with a mundane Fullblade): a ki focus
  // in an item slot is the one the character is attuned to (Ki Focuses: "The ki focus that you are attuned to occupies
  // your ki focus item slot"; attunement is made at any rest), so the seat draws on it for weapon attacks with a
  // proficient weapon when it is the better enhancement — usePowerUsage reads `kiFocusAttunement`. The builder's toggle
  // stays the sheet's switch; the delve takes the rules' per-attack choice.
  const kiFocusRow = sources.items.find(it => !!it.slot && /\bki focus\b/i.test(`${it.fields['Magic Item Type'] ?? ''} ${it.fields['Item Slot'] ?? ''} ${it.category ?? ''}`)) ?? null;
  // 0.8.349 (D-TELE): the sheet's rule too (`kiFocusAttuned`) — attuned by default with ki focus proficiency, and a
  // builder toggle turned OFF is honoured here as well.
  const kiProficient = kiFocusProficient(stamp?.proficiencies);
  // 0.8.362 (C1KXpVa5): a focus saved with no number (an imported row) lends its card's printed +N, as the builder
  // reads it — the seat already holds the card, so no builder save is needed first.
  const kiFocusEnh = kiFocusRow ? (kiFocusRow.enhancement > 0 ? kiFocusRow.enhancement : parseInt(kiFocusRow.fields['Enhancement'] ?? '', 10) || 0) : 0;
  const kiAttuned = !!kiFocusRow && kiFocusEnh > 0 && kiFocusAttuned(build as KiFocusChoice, kiProficient);
  const usageBuild = {
    ...withWeaplimentRules(build, { itemRules: sources.itemRules ?? {}, itemImplementEquiv: sources.itemImplementEquiv ?? {} }, sources.hybridBaseClassIds),
    ...(className ? { className } : {}),
    ...(kiAttuned ? { kiFocusAttunement: true } : {}),
  } as SavedBuild;
  // The held weapons' own printed die (0.8.319) and proficiency bonus (0.8.342) — the same maps the tabletop's player
  // drawer reads (utils/weaponCardMaps).
  const weaponCards = weaponCardMaps(sources.items, stamp?.proficiencies);
  // 0.8.348 (D-TRAITS, Improved Monk Unarmed Strike): a feature that sets a named weapon's die ("The damage die of your
  // monk unarmed strike becomes 1d10") — by the weapon's name, as its card's printed die rides (`weaponDieOverrides`).
  for (const [weapon, die] of Object.entries(weaponDieOverrides(sources.features))) {
    const row = (n?.equipment ?? []).find(e => e.name.trim().toLowerCase() === weapon);
    const key = row?.name ?? (weapon === MONK_UNARMED_STRIKE.name.toLowerCase() ? MONK_UNARMED_STRIKE.name : null);
    if (key) weaponCards.itemDice[key] = die;
  }
  // 0.8.369 (zscinBIK): the weapons the hero's feats and features let stand in for the ones a power or Sneak Attack names
  // (Versatile Duelist, Ruthless Ruffian, Lethal Hammer Training … — utils/weaponStandIns.ts), read from their own text.
  const standInReading = weaponStandInsFrom(sources.features.map(f => ({ name: f.name, text: f.text })));
  const usage = usePowerUsage(
    ref(usageBuild),
    ref(details) as never,
    ref(stamp?.abilities),
    ref(stamp?.grantedPowers),
    ref(stamp ? { attackRiders: stamp.attackRiders, inherentEnhancement: stamp.inherentEnhancement, proficiencies: stamp.proficiencies, implementInternalId: stamp.implementInternalId, ...(stamp.unarmedDie ? { unarmedDie: stamp.unarmedDie } : {}), ...(stamp.keyAbilityChannels ? { keyAbilityChannels: stamp.keyAbilityChannels } : {}) } : undefined),
    undefined,
    ref(sources.powerModifications),
    // 0.8.319 (JHJZx3oLKbH6ALC9KO4W): the weapon's own printed die. The name table had no urgrosh, so every
    // weapon power rolled the 1d8 default (Resounding Smite 3d8+14) and the double weapon's other end took the d12.
    ref(weaponCards.itemDice),
    // 0.8.342: the weapon's own printed proficiency bonus, where the build is proficient — the name table has
    // no pact weapon ("Blade of Annihilation"), so Soul Eater was rolled without its +2.
    ref(weaponCards.itemProficiency),
    undefined,
    undefined,
    // 0.8.362 (C1KXpVa5): the cards' printed groups (a power whose Requirement names a weapon) and Enhancement
    // lines (an imported ki focus saved with no number).
    ref(weaponCards),
    // 0.8.369 (zscinBIK): the stand-ins read off the features this seat already holds (no second fetch).
    { weaponStandIns: () => standInReading.standIns },
  );
  const sheetPowers: VttPower[] = usage.powers.value;
  const selectedImplement = usage.implementItem.value;
  if (selectedImplement && stamp?.proficiencies === undefined) warnings.push('Legacy save: explicit implement slot retained, proficiency unverified. Re-save from the builder to verify.');
  const weaponName = usage.weaponName.value;
  // 0.8.318: with no weapon in hand (nothing there, or a wand or an orb, which is no weapon) a weapon attack is an
  // unarmed attack — 1d4 and no proficiency bonus, or a monk's Monk Unarmed Strike (usePowerUsage.emptyHand).
  const handEmpty = usage.emptyHand.value;
  const dieExpr = usage.weaponDice.value;
  const enhancement = Math.max(usage.enhancementBonus.value, stamp?.inherentEnhancement ?? 0);
  // 0.8.330 (lane pn-wrong-auto-3): the row in the MAIN hand first — two weapons of one name (a dagger in each hand, each
  // with its own enchantment) gave the main weapon the off-hand row's enchantment, and with it the off-hand item's
  // "with this weapon" triggers. The sheet's own pick (`usePowerUsage.weaponItem`) prefers the main hand the same way.
  const weaponRow = n?.equipment.find(e => e.name === weaponName && (e.equippedSlot === 'mainHand' || e.equippedSlot === 'weapon'))
    ?? n?.equipment.find(e => e.name === weaponName);
  const offHandRow = n?.equipment.find(e => e.equippedSlot === 'offHand');
  // S2a (I4): the armor worn and the shield carried, from the equipped items' compendium cards ("Armor Category":
  // Cloth / Leather / … / Heavy Shields; "Armor Type": Light / Heavy / Shield). The name is the fallback for a
  // shield whose card did not load.
  let armorCategory: string | null = null;
  let armorType: 'light' | 'heavy' | 'none' | null = null;
  let shield: 'light' | 'heavy' | null = null;
  const isShieldCard = (f: Record<string, string> | undefined, name: string): boolean => /^shield$/i.test(String(f?.['Armor Type'] ?? '')) || /shields?$/i.test(String(f?.['Armor Category'] ?? '')) || (!f?.['Armor Type'] && /\bshield\b/i.test(name));
  for (const it of sources.items) {
    const f = it.fields ?? {};
    if (isShieldCard(f, it.name)) { shield = /heavy/i.test(`${f['Armor Category'] ?? ''} ${it.name}`) ? 'heavy' : 'light'; continue; }
    const cat = String(f['Armor Category'] ?? '').trim().toLowerCase();
    const type = String(f['Armor Type'] ?? '').trim().toLowerCase();
    if (cat && (it.category === 'armor' || type === 'light' || type === 'heavy')) {
      armorCategory = cat === 'chain' ? 'chainmail' : cat;
      armorType = type === 'heavy' ? 'heavy' : type === 'light' ? 'light' : /hide|chainmail|scale|plate/.test(armorCategory) ? 'heavy' : 'light';
    }
  }
  if (!shield && (n?.equipment ?? []).some(e => /\bshield\b/i.test(e.name) && (e.equippedSlot === 'offHand' || e.equippedSlot === 'arms' || e.equippedSlot === 'shield'))) {
    shield = (n?.equipment ?? []).some(e => /heavy shield/i.test(e.name)) ? 'heavy' : 'light';
  }
  if (!armorCategory && sources.items.length > 0) armorType = 'none';
  const hasShield = !!shield;
  // 0.8.295 (Wind Fury Assault): a HYBRID's "Primary ability" is the higher of its halves' primaries.
  // `keyAbilitiesOf("Hybrid Druid|Ranger")` matched the first half's class, so the theme card rolled Wis 17 over
  // Dex 18; the sheet (usePowerUsage.keyAbilities) already reads the halves off the selected powers' classes, highest
  // score first — the seat now does the same.
  const keys = hybridKeyAbilities(classLower, sheetPowers, abilities) ?? keyAbilitiesOf(className);

  // ── items: enhancement, critical, property, power (compileItem) ──
  const compileCtx = { level, abilities, weaponDieExpr: dieExpr, className: classLower, race: sources.raceName ?? null };
  const itemPowers: PowerDef[] = [];
  // 0.8.351 (O-ITEMS — Diamond Wand): item powers that ARE a granted class card at the item's own usage (see below).
  const borrowedItemCards: Array<{ itemName: string; grantedId: string; def: PowerDef }> = [];
  const triggers: TriggerDef[] = [];
  const modifiers: Modifier[] = [];
  const auras: AuraDef[] = [];
  const companionAuras: AuraDef[] = [];
  const companionModifiers: Modifier[] = [];
  const featureFlags: string[] = [];
  const basicStandIns: BasicStandIn[] = [];
  // 0.8.331 (Harrowing Swarm Captain): powers a feat seats as RANGED weapon powers while a bow or crossbow is in hand.
  const rangedConversions: Array<{ powers: string[]; weaponGroups: string[]; source: string; insteadOf?: { weapon: string; of: string } }> = [];
  // 0.8.363 (E, Quick Wild Shape): a feature that changes what one of the hero's own cards costs.
  const powerActionChanges: Array<{ power: string; action: 'free' | 'minor' | 'move'; ownTurnOnly?: boolean; source: string }> = [];
  /** Staff Expertise and its family: a feat's leave not to provoke for a ranged or area attack it scopes. */
  const noProvokeAttacks: NoProvokeAttack[] = [];
  // 0.8.332 (Polearm Momentum): prone at the end of a long enough push or slide the hero's polearm or spear attack makes.
  const forcedMoveProne: ForcedMoveProne[] = [];
  // 0.8.348 (D-TRAITS): weapon properties the features give a named weapon, stamped on the wield after the compile.
  const weaponPropertyGrants: WeaponPropertyGrant[] = [];
  const featurePowers: PowerDef[] = [];
  const resist: StandingResist[] = standingResistFromStamp(stamp?.resistances ?? [], warnings);
  // S5 (move.speedAndModes): standing modes and speeds the compiled features grant.
  const traits: TraitKey[] = [];
  // 0.8.359: "It takes four failed death saves to kill you" — a background's benefit is no feature the seat compiles;
  // the sheet's own count ('Death Saves Count', stamped when it is not three) says it.
  if ((stamp?.deathSavesToDie ?? 3) >= 4) traits.push('fourDeathSaves');
  const immune: string[] = [];
  const featureSpeeds: Partial<Record<string, number | boolean | 'speed'>> = {};
  const vulnerable: Array<{ type: string; value: number }> = (stamp?.resistances ?? []).filter(r => r.kind === 'vulnerable').map(r => ({ type: r.type.toLowerCase(), value: r.value }));
  const consumables: NonNullable<PcSetup['consumables']> = [];
  let mainCrit: CritLineCarry | null = null;
  let offCrit: CritLineCarry | null = null;
  let implementCrit: CritLineCarry | null = null;
  let implementItem: { name: string; enhancement: number } | null = null;
  let secondWindAction: 'minor' | 'free' | null = null;
  // S6 (stance.regeneration): a standing regeneration from a feature (the largest wins).
  let regeneration: { amount: number; whileBloodiedOnly?: boolean } | null = null;
  for (const it of sources.items) {
    const cards = [{ name: it.name, id: it.id, fields: it.fields, rules: it.hasBuilderRules, rawRules: it.rawRules }, ...(it.enchantment ? [{ name: it.enchantment.name, id: it.enchantment.id, fields: it.enchantment.fields, rules: it.enchantment.hasBuilderRules, rawRules: it.enchantment.rawRules }] : [])];
    for (const card of cards) {
      if (!card.fields || Object.keys(card.fields).length === 0) continue;
      const c = compileItem({ id: card.id, name: card.name, fields: card.fields, enhancement: it.enhancement, level: it.level ?? null, slot: it.slot, category: it.category ?? null, hasBuilderRules: card.rules }, compileCtx);
      lines.push(...c.lines);
      const itemIdMap = new Map<string, string>();
      for (const p of c.powers) {
        // 0.8.351 (B-HYB2): a consumable block that does nothing in combat (a poison's "You pour the poison into a drink
        // or onto a plate of food" — its line is out of combat) is no second button spending the same vial.
        if (isInertConsumableBlock(p.def)) continue;
        const def = { ...p.def, id: `${seat.id}-item-${itemPowers.length}-${p.def.id}`, ...(it.assassinPoison ? { assassinPoison: true } : {}) };
        itemIdMap.set(p.def.id, def.id);
        if (p.borrowedPowerId) { borrowedItemCards.push({ itemName: card.name, grantedId: p.borrowedPowerId, def }); continue; }
        itemPowers.push(def);
        // pass69 GAP-2: the potions the sheet BOUGHT compile as consumable
        // powers on the bar, but the delve's potion control reads the BELT —
        // the list the host's GrantItem fills — so a hero standing there with
        // two epic potions was told "no such potion". The belt is derived from
        // the compiled power, never re-parsed from the card, and carries the
        // power's own id: one object, two controls, one use.
        if (def.usage.kind !== 'consumable') continue;
        const heals = [...(def.effect ?? []), ...(def.hit ?? [])]
          .filter((e): e is Extract<Effect, { kind: 'heal' }> => e.kind === 'heal');
        const amount = heals.reduce((n, h) => Math.max(n, h.amount ?? h.tempHp ?? 0), 0);
        const tempOnly = heals.length > 0 && heals.every(h => h.amount == null) && heals.some(h => h.tempHp != null);
        const kind = amount === 0 ? 'other' as const : tempOnly ? 'potionTempHp' as const : 'potionHealing' as const;
        // One stack, one count. `usesAtSetup` seeds the CARD's `usesLeft` from
        // its printed charges, so a stack of three drunk once left the card
        // expended while two potions were still on the belt. The card carries
        // the stack's count too, and the engine spends both together.
        const uses = Math.max(1, def.usage.charges ?? 1) * Math.max(1, it.quantity ?? 1);
        def.usage = { ...def.usage, charges: uses };
        consumables.push({ id: def.id, name: card.name, kind, amount, uses, ...(it.assassinPoison ? { assassinPoison: true } : {}) });
        // 0.8.351 (B-HYB2): a coating (an oil or a poison applied to the weapon, riding the next hit) restores nothing by
        // design — its own line already says what it does; the "restores nothing" note is for a card the compiler missed.
        if (kind === 'other' && !isWeaponCoating(def)) lines.push({ source: card.name, kind: 'itemPower', verdict: 'noted', via: 'grammar', family: 'consumable',
          text: `${card.name}: on the belt, but its printed effect is not compiled — using it spends the item and restores nothing.`,
          note: `${card.name}: on the belt, but its printed effect is not compiled — using it spends the item and restores nothing.` } as SheetLine);
      }
      // 0.8.339 (Boots of the Mighty Charge): the item's charge stand-in, its `spends` renamed with the card it spends.
      for (const si of c.basicStandIns ?? []) basicStandIns.push({ ...si, ...(si.spends ? { spends: itemIdMap.get(si.spends) ?? si.spends } : {}) });
      if (c.property) {
        // 0.8.318: no manual switch for a defense bonus the item's own rules already stamp (stampedItemDefenses.ts).
        triggers.push(...c.property.triggers); modifiers.push(...withoutStampedDefenses(c.property.modifiers, card.rawRules, lines, card.name)); auras.push(...c.property.auras);
        for (const f of c.property.features) if (!featureFlags.includes(f)) featureFlags.push(f);
        resist.push(...c.property.resist); vulnerable.push(...c.property.vulnerable);
        immune.push(...(c.property.immune ?? []));
        // 0.8.330 (Shadowdance Armor — five Vampire seatings): an item Property compiles through the same feature
        // compiler as a feat, and its standing results were dropped here while the line said "automated" — the armor's
        // "Your area and ranged attacks don't provoke opportunity attacks" (`noProvokeAttacks`), Sash of Regeneration's
        // regeneration, Fishscale Armor's swim speed, Clearing Cleats' "ignore difficult terrain" (traits). They land
        // exactly as a feature's do below.
        basicStandIns.push(...(c.property.basicStandIns ?? []));
        noProvokeAttacks.push(...(c.property.noProvokeAttacks ?? []));
        if (c.property.regeneration && (!regeneration || c.property.regeneration.amount > regeneration.amount)) regeneration = { ...c.property.regeneration };
        if (c.property.secondWindAction && secondWindAction !== 'free') secondWindAction = c.property.secondWindAction;
        for (const t of c.property.traits ?? []) if (!traits.includes(t)) traits.push(t);
        if (c.property.speeds) for (const [k, v] of Object.entries(c.property.speeds)) (featureSpeeds as Record<string, number | boolean | 'speed'>)[k] = v as number | boolean | 'speed';
        companionAuras.push(...(c.property.companionAuras ?? []));
        companionModifiers.push(...(c.property.companionModifiers ?? []));
      }
      const crit = critCarry(c);
      const isImplement = !!selectedImplement && (selectedImplement.id ? it.id === selectedImplement.id : it.slot === selectedImplement.equippedSlot && it.name === selectedImplement.name);
      if (isImplement && !implementItem) implementItem = { name: it.name, enhancement: it.enhancement };
      // 0.8.330 (Rod of the Star Spawn): the implement carries only an IMPLEMENT-scoped crit range ("Attacks with this
      // rod score critical hits on a natural roll of 19 or 20"), which the engine reads for implement attacks made
      // through it; a weapon's own range ("This weapon scores critical hits on a 19 or 20") stays with its weapon attacks.
      if (isImplement && (crit || c.implementCritRange != null)) {
        const { critRange: _weaponRange, ...rest }: CritLineCarry = crit ?? {};
        void _weaponRange;
        const range = Math.min(implementCrit?.critRange ?? 20, c.implementCritRange ?? 20);
        implementCrit = { ...rest, ...(implementCrit ?? {}), ...(range < 20 ? { critRange: range } : {}) };
      }
      if (crit) {
        if (it.slot === 'offHand') offCrit = offCrit ?? crit;
        // A wand in the main hand is no weapon: its Critical line is the implement's, never a weapon attack's.
        else if (!handEmpty && (it.slot === 'mainHand' || it.slot === 'weapon' || (it.slot === 'implement' && it.name === weaponName) || (!it.slot && it.name === weaponName))) mainCrit = mainCrit ?? crit;
      }
    }
  }
  // The implement the sheet equips, even without a Critical line of its own (a +N implement rolls the default).
  if (!implementItem) {
    const row = selectedImplement;
    if (row) implementItem = { name: row.name, enhancement: row.enchantment?.enhancement ?? row.enhancement ?? 0 };
  }
  const implementGroups = String((selectedImplement as { weaponGroup?: string | null; compatibilityBase?: { weaponGroup?: string | null } } | null | undefined)?.weaponGroup
    ?? (selectedImplement as { compatibilityBase?: { weaponGroup?: string | null } } | null | undefined)?.compatibilityBase?.weaponGroup ?? '')
    .split(',').map(g => g.trim().toLowerCase()).filter(Boolean);
  const implement = implementItem ? implementInfo(implementItem.name, implementItem.enhancement, implementCrit, implementGroups) : null;
  // 0.8.330: the implement's enchantment answers to its own card's "this totem / this symbol" scope, as a weapon's does.
  { const ench = (selectedImplement as { enchantment?: { name?: string } } | null | undefined)?.enchantment?.name; if (implement && ench) implement.enchantmentName = ench; }
  // 0.8.290 (NNIxfsJAhYQLJFu0l0bo): a SUPERIOR implement's own properties. "Accurate" is +1 to attack
  // rolls made with it — the sheet counted it (+14), the seat did not (+13 once the dagger was bound at all).
  // The flag comes from the item's own Properties field; the bonus rides as a modifier on implement attacks.
  if (implement && implementItem) {
    const implRow = sources.items.find(it => it.name === implementItem!.name);
    const props = weaponPropertiesFrom(implRow?.fields ?? {});
    // 0.8.309: and the property is only yours if its own rule's `requires` is
    // met. The Accurate orb writes `requires "Superior Implement Training
    // (Accurate orb)"`; without the feat the seat must not stamp the +1 any
    // more than the sheet should count it.
    const gateOpen = unmetPropertyRequires(implRow?.rawRules, {
      names: sources.features.map(f => f.name),
      level,
    }).length === 0;
    if (props.accurate && gateOpen) {
      implement.accurate = true;
      implement.properties = [...new Set([...implement.properties, 'accurate'])];
    }
    // 0.8.353 (O-GEAR2): every property the sheet's workup counts (Accurate, Unerring/Undeniable/Unstoppable, Deadly,
    // Energized) as a modifier on implement attacks made THROUGH this item (shared superiorImplement.ts) — so a mid-fight
    // swap to another implement drops it. The delve's cards never carried Energized or Deadly before (usePowerUsage has no
    // wield-properties channel); Accurate's modifier used to hold for any implement in hand.
    if (gateOpen) modifiers.push(...superiorImplementModifiers(implementItem.name, props.properties, level));
    // 0.8.348 (D-WEAPONS, Guardian staff): a superior implement's Shielding, for a build with its Superior Implement Training.
    if (props.shielding && hasSuperiorImplementTraining(sources.features.map(f => f.name), implementItem.name)) {
      implement.shielding = true;
      triggers.push(...shieldingTriggers(implementItem.name, level));
    }
  }
  // pass69 synergy GAP-10: the area enlargements the sheet's feats print ("increase size of blast or burst by 1
  // with wizard at-will or encounter attacks"). Enlarged Dragon Breath does the same through a `modify` rule
  // that NAMES its power and the seat is offered both sizes; a feat that names a CLASS of powers instead was
  // read by nothing, so Enlarge Spell's headline clause left no trace on any card.
  const areaEnlargements = areaEnlargementsFrom(sources.features.map(x => ({ name: x.name, text: x.text })));
  const cardFor = (name: string | null | undefined): Record<string, string> | null => (name ? sources.items.find(it => it.name === name)?.fields ?? null : null);
  // 0.8.348 D-RUNS: drawing on the ki focus brings its critical hit effect with its enhancement ("Your choice determines
  // which enhancement bonus, critical hit effects, and magic item properties and powers you can apply").
  const weaponOwnEnhancement = weaponRow ? (weaponRow.enchantment?.enhancement ?? weaponRow.enhancement ?? 0) : 0;
  const kiDrawn = kiAttuned && !handEmpty && !!kiFocusRow && usage.enhancementBonus.value === kiFocusEnh && kiFocusEnh > weaponOwnEnhancement;
  if (kiDrawn) lines.push({ source: kiFocusRow!.name, kind: 'itemProperty', text: `Ki focus: +${kiFocusEnh} enhancement on weapon attacks`, verdict: 'automated', via: 'stamp',
    note: `weapon attacks with the ${weaponName ?? 'weapon in hand'} use the ki focus's +${kiFocusEnh} (and its critical hit effect) in place of the weapon's +${weaponOwnEnhancement}` });
  const { critRange: _kiRange, ...kiCrit }: CritLineCarry = (kiDrawn ? implementCrit : null) ?? {};
  void _kiRange;
  const weapon = weaponInfo(weaponName, dieExpr, enhancement, weaponRow?.weaponGroup, kiDrawn ? kiCrit : mainCrit, cardFor(weaponName));
  // 0.8.330 (Master's Blade, Armblade): the enchantment the weapon carries — "with this weapon" on its card names it, and
  // the weapon itself is named by its base item ("Longsword"), so a `weaponName` scope read only that and never held.
  if (weapon && weaponRow?.enchantment?.name) weapon.enchantmentName = weaponRow.enchantment.name;
  // 0.8.348 (D-WEAPONS): the versatile grip is the sheet's 1H/2H choice (builder Gear step, delve drawer's
  // "Two hands"); the engine pays the Versatile +1 only on 'two' (combat/weaponGrip.ts).
  if (weapon) { const grip = seatGripFor(weapon, weaponRow, !!offHandRow); if (grip) weapon.grip = grip; }
  // A shield in the off hand is a shield, not an off-hand weapon (the engine's `wielding offhand` predicate and the
  // two-weapon swing alternation both read `shield`).
  const offHandIsShield = !!offHandRow && (isShieldCard(sources.items.find(it => it.name === offHandRow.name)?.fields, offHandRow.name));
  // pass69 synergy GAP-1: the OFF-HAND weapon rolls its OWN printed die. It was handed the MAIN weapon's
  // `dieExpr`, so a two-weapon ranger's dagger swung 1d6 (its short sword's die) instead of the printed 1d4 —
  // every off-hand swing, on every two-weapon build. The card's own "Damage" field is the die; the main
  // weapon's stays the fallback for an off-hand whose card did not load.
  const offHandDie = String(cardFor(offHandRow?.name)?.['Damage'] ?? '').trim();
  const offDieExpr = /^\d+d\d+$/i.test(offHandDie) ? offHandDie : dieExpr;
  // sHlLtCzaugYjDO3VJ3LA: a double weapon (double axe/sword/flail/scimitar, urgrosh) is ONE equipped item —
  // its secondary end is never a separate off-hand row on the sheet, and the builder refuses to let one be
  // placed there. Without this, a double-weapon wielder had no off-hand weapon at all: Twin Strike's second
  // swing and any off-hand requirement (Two-Weapon Fighting, the ranger's Two-Blade Fighting Style) read
  // nothing. Stand the secondary end up as its own WeaponInfo from the same card: same groups, the Full
  // Text's second printed die if the card names one (the urgrosh), else the primary's own die.
  const doubleSecondary = !offHandRow && weapon?.double
    ? weaponInfo(`${weaponName} (secondary end)`, secondDieFrom(cardFor(weaponName), dieExpr) ?? dieExpr, enhancement, weaponRow?.weaponGroup, null, cardFor(weaponName))
    : null;
  if (doubleSecondary) doubleSecondary.offHand = true;
  // 0.8.317 (E1 fix round): the off-hand weapon's proficiency bonus counts only where the build is proficient with it
  // (the sheet workup's `ctx.proficient`). The main weapon's stays as printed: that is the number the seat's resolved
  // total (`usePowerUsage`) already carries, and the off-hand term is the difference between the two.
  const offProficient = offHandRow && stamp?.proficiencies !== undefined
    ? isProficient(stamp.proficiencies, offHandRow.name, cardFor(offHandRow.name)?.['Weapon Category'] ?? '', cardFor(offHandRow.name)?.['_Counts As Weapon']) : undefined;
  const offHand = offHandRow
    // 0.8.317 (E1): the off-hand weapon's enhancement is its own — or the inherent bonus, whichever is higher, the
    // same rule the main weapon's number follows above (it read 0 on an inherent-bonus build).
    ? (offHandIsShield ? { name: offHandRow.name, dieExpr: '', groups: [], properties: [], shield: true } : weaponInfo(offHandRow.name, offDieExpr, Math.max(offHandRow.enchantment?.enhancement ?? offHandRow.enhancement ?? 0, stamp?.inherentEnhancement ?? 0), offHandRow.weaponGroup, offCrit, cardFor(offHandRow.name), offProficient))
    : doubleSecondary;
  // 0.8.330: the off-hand weapon's own enchantment, as the main weapon's above.
  if (offHand && offHandRow && !offHandIsShield && offHandRow.enchantment?.name) offHand.enchantmentName = offHandRow.enchantment.name;

  // ── powers through the engine compiler (nested lines included, B10) ──
  const powers: PowerDef[] = [];
  /** 0.8.319: the Ranged Basic Attack cards whose attack total the sheet resolved (for the main-hand weapon). */
  const rbaResolvedBySheet = new Set<string>();
  // Manual rider predicates that the sheet already proved and folded into
  // a particular power must stay available for other powers, but cannot be
  // toggled on a second time for this one.
  const bakedManualRiderPowers = new Map<number, Set<string>>();
  /** pass69 review: the same exclusion keyed by the rider's SOURCE and roll, because `ridersToModifiers` folds
   *  a feature's several stamped readings into ONE modifier that keeps the FIRST reading's index in its id. When
   *  the baked reading is a later index of the same fold, the index lookup misses it and the source one does not. */
  const bakedManualRiderSources = new Map<string, Set<string>>();
  const trainedForCompile = stamp?.trainedSkills ?? n?.trainedSkills ?? [];
  const ctx = {
    level, abilities, weaponDieExpr: dieExpr,
    enduranceTrained: trainedForCompile.some(sk => /^endurance$/i.test(String(sk))),
    primaryAbility: keys?.[0] ?? null, secondaryAbility: keys?.[1] ?? null, tertiaryAbility: keys?.[2] ?? null,
  };
  const pick = (f: Record<string, string> | undefined, ...names: string[]): string | null => {
    for (const k of names) if (f && typeof f[k] === 'string' && f[k].trim()) return f[k];
    return null;
  };
  const featureNames = new Set(sources.features.map(f => f.name.toLowerCase()));
  // 0.8.315: the feat-power swaps this build declares, read off the feats' own printed sentences.
  const featPowerSwaps = featPowerSwapsFrom(sources.features);
  // 0.8.348 (D-TRAITS, a user's Ruthless Killer): a feat that offers another condition in place of the one a named
  // card's Hit line lays — the card is seated a second time with the Hit line rewritten (`conditionSwapFrom`).
  const conditionSwaps = sources.features.map(f => conditionSwapFrom(f.text ?? '', f.name)).filter((x): x is ConditionSwap => !!x);
  // S7: the owned creatures the SHEET seats beside this hero (the beast / animal companion card).
  const companions: MonsterSetup[] = [];
  const providerIds = new Set<string>();
  // Every companion line carries the creature's NAME in its own text: the run
  // log's `notAutomated` keeps only {power, text, family}, so a bare reason
  // ("…source dependency is missing") told the player nothing about WHICH
  // creature failed to arrive — the silence tracker zV0zQJ0kRwL2Y9BovH42
  // reported (GAP-2).
  const companionNote = (source: string, text: string) => {
    const named = text.startsWith(source) ? text : `${source}: ${text}`;
    lines.push({ source, kind: 'power', text: named, verdict: 'noted', via: 'grammar', family: 'companion', note: named } as SheetLine);
  };
  for (const entry of sources.companionProviders ?? []) {
    const id = companionInstanceId(seat.id, entry.provider);
    const name = entry.source?.name ?? entry.provider.companionId;
    if (providerIds.has(id)) { companionNote(name, 'Duplicate selected companion identity; duplicate not seated.'); continue; }
    providerIds.add(id);
    if (!entry.source) { companionNote(name, 'Selected companion source unavailable; setup unresolved.'); continue; }
    // Companion owner dependencies require derived inputs, never abilityMap's legacy defaults.
    const owner = typeof stamp?.maxHp === 'number' && typeof stamp.abilities?.Wis === 'number' && typeof stamp.abilities?.Con === 'number'
      ? { bloodiedValue: Math.floor(stamp.maxHp / 2), Wis: stamp.abilities.Wis, Con: stamp.abilities.Con } : undefined;
    const resolved = deriveCompanionSetupFields(entry.provider, entry.source, level, owner);
    if (resolved.status === 'unresolved') {
      const why = resolved.reasons.length ? resolved.reasons.join(' ') : 'the source row could not be read.';
      companionNote(name, `not seated at level ${level} — ${why}`);
      for (const reason of resolved.reasons) companionNote(name, reason);
      continue;
    }
    const c = resolved.value, a = c.basicAttack;
    const abilities = { str: c.abilities.Str, con: c.abilities.Con, dex: c.abilities.Dex, int: c.abilities.Int, wis: c.abilities.Wis, cha: c.abilities.Cha };
    // pass69: the creature's PRINTED benefits, built where the grammar reads them
    // (the Bear's Guardian Companion aura through the same aura machinery every
    // other aura ticks through, the Boar's charge, the Raptor's flight) and
    // stated verbatim where it cannot.
    const printed = companionPrintedTraits(id, c.printedBenefits, { abilities, speed: c.speed });
    companions.push({
      kind: 'monster', id, name: c.name, side: 'party', controller: seat.controller,
      pos: { x: seat.pos.x + companions.length + 1, y: seat.pos.y, elev: seat.pos.elev ?? 0 }, roomId: seat.roomId ?? null,
      level, role: null, groupRole: 'standard', size: c.size as CreatureSize,
      maxHp: c.maxHp, speed: c.speed, defenses: c.defenses,
      // Martial Power39/42: Ranger beast owns two surges; Sentinel uses no separate pool.
      surges: c.family === 'ranger-beast' ? 2 : 0, surgeValue: Math.floor(c.maxHp / 4),
      abilities,
      ownerId: seat.id, companion: { kind: c.family === 'ranger-beast' ? 'beast' : 'animal', acts: 'ownersTurn', label: c.name, sharedMovement: c.family },
      ...(Object.keys(printed.speeds).length ? { speeds: printed.speeds } : {}),
      ...(printed.auras.length || printed.traits.length || printed.triggers.length ? { passives: { ...(printed.auras.length ? { auras: printed.auras } : {}), ...(printed.traits.length ? { traits: printed.traits } : {}), ...(printed.triggers.length ? { triggers: printed.triggers } : {}) } } : {}),
      ...(printed.modifiers.length ? { modifiers: printed.modifiers } : {}),
      powers: [{ id: `${id}:basic`, name: a.name, kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
        keywords: [], area: { kind: 'melee', reach: a.reach }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: a.defense, bonus: a.attackBonus, kind: 'melee' }, attackParts: levelPlusParts(level, a.attackBonus - level, 'your level'), basic: 'melee',
        hit: [{ kind: 'damage', damage: { dice: `${a.damage.count}d${a.damage.sides}`, flat: a.damage.bonus, type: [] } }], miss: [], effect: [] }],
    });
    // One line per seated creature, always, so a companion can never arrive
    // (or fail to) without the run log naming it — and now saying what its own
    // printed row was worth, rather than the blanket "remains uncertified"
    // disclaimer this used to carry.
    const builtCount = printed.auras.length + printed.modifiers.length + Object.keys(printed.speeds).length + printed.traits.length + printed.triggers.length;
    companionNote(name, `seated at level ${level} from ${entry.provider.companionId}; printed benefits: ${builtCount} built, ${printed.unbuilt.length} listed.`);
    // Anything the derivation could not attribute is stated beside the seated
    // creature instead of costing the player the creature.
    for (const note of resolved.notes) companionNote(name, note);
    for (const aura of printed.auras) companionNote(name, `${aura.text ?? aura.label} — seated as an aura ${aura.radius} around the creature.`);
    for (const m of printed.modifiers) companionNote(name, `${m.source} — seated as a ${m.applies} modifier (${m.value >= 0 ? '+' : ''}${m.value}).`);
    for (const [mode, n] of Object.entries(printed.speeds)) if (typeof n === 'number') companionNote(name, `${mode} ${n} — seated as a movement mode.`);
    // Fail loud: a printed benefit outside the grammar keeps its printed words.
    for (const u of printed.unbuilt) companionNote(name, `${u.field}: ${u.text} — ${u.why ?? 'printed benefit not built; play it at the table.'}`);
    for (const t of printed.traits) companionNote(name, `${t} — seated as a creature trait.`);
    for (const t of printed.triggers) companionNote(name, `${t.label} — seated as the creature's own rolled trigger (${t.chance?.die} ${t.chance?.min}+).`);
  }
  // 0.8.314 (EGKysUogBIiqltiAmDmk): the "<Name> - <…> Companion" card family — the Fey Beast Tamer's
  // beast, the Unicorn Destrier — seated from the delve's start. 0.8.317: one closure, because the card now also
  // arrives from the build's grant graph (`sources.grantedPowerCards`) when the stamp's power list left it out.
  const seatAnimalCard = (f: Record<string, string>, cardName: string, cardId: string): boolean => {
    const ownerBloodied = typeof stamp?.maxHp === 'number' ? Math.floor(stamp.maxHp / 2) : null;
    const pet = animalCompanionCardFrom(f, cardName, seat, level, ownerBloodied, cardId);
    if (!pet) return false;
    const traits = companionPrintedTraits(pet.setup.id, pet.printed, {
      abilities: pet.setup.abilities as Record<AbilityKey, number>, speed: pet.setup.speed ?? 6,
    });
    companions.push({
      ...pet.setup,
      ...(Object.keys(traits.speeds).length ? { speeds: traits.speeds } : {}),
      ...(traits.auras.length || traits.traits.length || traits.triggers.length
        ? { passives: { ...(traits.auras.length ? { auras: traits.auras } : {}), ...(traits.traits.length ? { traits: traits.traits } : {}), ...(traits.triggers.length ? { triggers: traits.triggers } : {}) } } : {}),
      ...(traits.modifiers.length ? { modifiers: traits.modifiers } : {}),
    });
    lines.push({ source: cardName, kind: 'power', text: `${pet.setup.name} is seated beside ${char.name}`, verdict: 'automated', via: 'grammar', family: 'companion' });
    for (const t of [...pet.notes, ...traits.unbuilt.map(u => `${u.field}: ${u.text}`)]) {
      lines.push({ source: cardName, kind: 'power', text: `${cardName}: ${t}`, verdict: 'noted', via: 'grammar', family: 'companion', note: `${cardName}: ${t}` });
    }
    return true;
  };
  // 0.8.317 (bT8RJh1XBBVZHnZ1gs15): Grunk's "Trained Displacer Beast" is granted `(Power)` under an id
  // with no POWER in it, so the stamp's power list never carried it and the loop below never saw the card.
  if ((sources.companionProviders ?? []).length === 0) {
    for (const card of sources.grantedPowerCards ?? []) {
      if (sheetPowers.some(p => p.id === card.id || p.name.toLowerCase() === card.name.toLowerCase())) continue;
      try { seatAnimalCard(card.fields, card.name, card.id); } catch { /* a card this reader cannot read seats nothing */ }
    }
  }
  // 0.8.351 (B-HYB2): a daily slot a hybrid executioner filled with a poison recipe ("Hybrid Poison Use 5": "This power
  // grants access to … Poison Use … It has no other effect") is no card for the bar — the poison it made rides the belt.
  const poisonDailies = new Map<string, NonNullable<HeroSources['poison']>['inPlaceOfDaily'][number]>();
  for (const d of sources.poison?.inPlaceOfDaily ?? []) for (const id of d.slotIds) poisonDailies.set(id, d);
  // 0.8.354 (uUt8YDIx): where each sheet power's cards start, for the spellbook's pairs below.
  const sheetCardSpans: SheetCardSpan[] = [];
  for (const p of sheetPowers) {
    sheetCardSpans.push({ ids: [p.id, (p as { internalId?: string }).internalId].filter((x): x is string => !!x), from: powers.length });
    const poisonDaily = poisonDailies.get(p.id);
    if (poisonDaily) {
      lines.push({ source: p.name, kind: 'power', text: `${p.name}: ${poisonDaily.recipeName}, learned in place of a daily attack power`, verdict: 'automated', via: 'builder',
        note: `a poison recipe taken in place of a daily — no card of its own; one vial of ${poisonDaily.poisonName} a day rides the belt (apply it as a minor action; it rides your next hit)` });
      continue;
    }
    // 0.8.362 (C1KXpVa5): the Requirement names a weapon the hero does not carry ("You must use this power with
    // shuriken") — the card cannot be used, and is not seated with the main hand's numbers.
    if (p.requiredWeaponNote) {
      lines.push({ source: p.name, kind: 'power', text: `${p.name}: ${p.requiredWeaponNote}`, verdict: 'noted', via: 'grammar', note: p.requiredWeaponNote });
      continue;
    }
    try {
      // 0.8.314 (report #5, Improved Razor Storm): a feat whose printed sentence is "Replace your <power>
      // power with the following power" hands the seat the FEAT'S card — its area, its attack line, its hit
      // line — in place of the one the sheet still lists. Nothing links the two entries in the data, so the
      // pairs are named in `featPowerSwaps.ts`; with the replacement's fields missing the printed power
      // stands, and the sheet says which card was seated either way.
      const swap = featPowerSwapFor(p.name, featPowerSwaps);
      const swapped = swap ? featPowerSwapFields(swap, details.get(featPowerSwapDetailKey(swap))?.fields) : null;
      if (swapped) lines.push({ source: p.name, kind: 'power', text: p.name, verdict: 'automated', via: 'override', note: `${swap!.powerName} (the feat's own card) is seated in place of the printed ${p.name}` });
      if (swap && !swapped) lines.push({ source: p.name, kind: 'power', text: p.name, verdict: 'noted', via: 'grammar', note: `${swap.feat}: the replacement card (${swap.powerName}) could not be read — the printed ${p.name} is seated instead` });
      const f = swapped ? details.get(featPowerSwapDetailKey(swap!))?.fields : details.get(p.id)?.fields;
      // S7 (summon.spiritCompanion): a card whose fields are a companion stat block is not a card the
      // HERO uses — it seats the creature. Its own attack line names a bonus it does not print, so
      // nothing is invented and the missing number is a noted line.
      // 0.8.317 (E1 fix round): the beast's own compendium row, when the loader found it by name, prints the numbers
      // the card names ("Beast's attack bonus", [B]); a hybrid ranger's beast rolls one lower.
      const beastName = f ? legacyBeastNameOf(f, p.name) : null;
      const beastRow = beastName ? details.get(beastRowKey(beastName))?.fields ?? null : null;
      const hybridBeast = sources.features.some(x => /\bbeast mastery \(hybrid\)/i.test(x.name)) ? 1 : 0;
      const beast = f ? beastCompanionFrom(f, p.name, seat, level, beastRow, hybridBeast) : null;
      if (beast) {
        // Selected descriptors supersede legacy power-card seating. `!== undefined` on purpose: an EMPTY
        // snapshot is still a live builder answer ("this sheet makes Companion selections and has made
        // none yet" — a Ranger with Beast Mastery who never picked a beast), and re-enabling the legacy
        // card for it would seat a creature the builder says is not chosen. The new card family below
        // takes the relaxed reading instead, because a Fey Beast Tamer makes no selection at all.
        if (sources.companionProviders !== undefined) continue;
        companions.push(beast.setup);
        lines.push({ source: p.name, kind: 'power', text: p.name, verdict: 'automated', via: 'grammar' });
        for (const t of beast.notes) lines.push({ source: p.name, kind: 'power', text: t, verdict: 'noted', via: 'grammar', family: familyOf(t), note: t });
        continue;
      }
      // 0.8.314 (EGKysUogBIiqltiAmDmk): the "<Name> - <…> Companion" card family — the Fey Beast
      // Tamer's beast, the Unicorn Destrier. The beast is not summoned; it is seated from the delve's start.
      // The relaxed reading lives HERE, not on the legacy path above: this family makes no `Companion:`
      // selection, so an empty snapshot is the normal case for it rather than "chosen nothing yet".
      if (f && (sources.companionProviders ?? []).length === 0 && seatAnimalCard(f, p.name, p.id)) continue;
      // 0.8.327: a blast or burst the build grows (Marjam's Dream (5) on the aegis powers, Resounding Thunder) is
      // played at the size the sheet prints, not the book's.
      const rulesCard = { name: p.name, keywords: p.keywords, attackType: p.attackType, className: p.className, usage: p.usageRaw ?? p.usage };
      const growth = swapped ? { by: 0, sources: [] as string[] } : stampedAreaGrowth(stamp?.powerRules, rulesCard);
      const grow = (line: string | null | undefined): string | null => (line == null ? null : growAreaLine(line, growth.by));
      const rangeLine = grow(p.attackTypeOptions?.[0] ?? f?.['_AttackTypeDetail'] ?? p.attackType ?? null);
      // The drawer's computed total already includes the saved stamp riders
      // that matched this power. Keep those riders as runtime modifiers (so
      // preview and rolls still evaluate their predicates), but remove their
      // exact baked contribution from the engine base first.
      const bakedAttackRiderBonus = (p.bakedAttackRiders ?? [])
        .filter(rider => rider.runtimeRestored)
        .reduce((sum, rider) => sum + rider.value, 0);
      // pass69 synergy GAP-6/7/12/13: the DAMAGE roll needs the same treatment, and had none — the expression
      // kept every stamped damage rider AND `ridersToModifiers` restored them all, so Weapon Focus, Iron
      // Armbands and Two-Weapon Fighting were paid twice on every power with a literal damage line (Brash
      // Strike dealt 11 where the card says 9). The sheet keeps the full number; the ENGINE's copy gives back
      // exactly what is restored.
      const bakedDamageRiderBonus = (p.bakedDamageRiders ?? [])
        .filter(rider => rider.runtimeRestored)
        .reduce((sum, rider) => sum + rider.value, 0);
      const dualAttackType = DUAL_ATTACK_TYPE.test(p.attackType ?? '');
      // 0.8.317 (E1): an attack line that swings the OFF-HAND weapon too compiles its damage from its own Hit line.
      const offHandAttackLine = /\boff-?hand\b/i.test(p.attackLine ?? '');
      // E1 fix round: a damage rider the sheet baked into its number and the engine does NOT restore at runtime (a
      // `hitAbilities` scope — the Tactician's Armor family; its runtime modifier is withheld from this very power
      // below) lived only in that number. When the number is set aside for the card's own Hit line — the off-hand
      // lines and the "Melee or Ranged" cards — the rider is added back to the damage the line compiles to.
      const keptBakedDamage = !swapped && (dualAttackType || offHandAttackLine)
        ? (p.bakedDamageRiders ?? []).filter(rider => !rider.runtimeRestored && rider.riderIndex >= 0).reduce((sum, rider) => sum + rider.value, 0)
        : 0;
      // 0.8.330: the card's per-use alternatives (a runic card's two runes) are left off the Effect line and seated below
      // as one card each.
      const riderOptions = swapped ? [] : featureRiderOptions(f, sources.features);
      const riderSkip = new Set(riderOptions.map(o => o.feature.toLowerCase()));
      // 0.8.330 (lane pn-wrong-auto-3): the character's feature-keyed lines placed under the line they change — a Hit-only
      // card's pact, presence or style rider rides the hit, not the Effect line every miss reaches (`featureRiderSlot`).
      // What cannot be placed is said on the card (`riderNotes`, below).
      const placed = placeFeatureRiderLines(
        { hitLine: swapped ? swapped.hitLine : p.hitLine, missLine: swapped ? swapped.missLine : p.missLine, effectLine: swapped ? swapped.effectLine : p.effectLine },
        f, sources.features, riderSkip, level,
      );
      const riderNotes = (c: { def: PowerDef; notAutomated: string[] }): void => {
        if (!placed.notes.length) return;
        c.notAutomated.push(...placed.notes);
        c.def.notAutomated = [...(c.def.notAutomated ?? []), ...placed.notes];
      };
      const compileInput = {
        id: p.id, name: swapped?.name ?? p.name, usage: swapped ? swapped.usageRaw ?? swapped.usage : p.usageRaw ?? p.usage, usageRaw: swapped ? swapped.usageRaw : p.usageRaw, actionType: swapped?.actionType ?? p.actionType,
        // SB2: a "Melee or Ranged weapon" power (Twin Strike) takes the half the WIELDED weapon delivers — the sheet
        // had passed the raw dual label and the compiler's fallback read every sheet as melee, so a greatbow ranger's
        // Twin Strike was "out of reach" at two squares (bFv8wwT7).
        // 0.8.295 (second report): "the weapon delivers" the ranged half only when it IS a ranged weapon —
        // a dagger's or a javelin's thrown range had made Fading Strike a ranged attack that provoked point-blank.
        attackType: swapped ? swapped.attackType : dualAttackType ? (isRangedWeapon(weapon) ? 'Ranged' : 'Melee') : grow(p.attackType),
        rangeLine: swapped ? swapped.rangeLine : rangeLine,
        keywords: swapped?.keywords ?? p.keywords, className: canonicalPowerClass(p.className), level: p.level,
        target: swapped ? swapped.target : p.target,
        attackLine: swapped ? swapped.attackLine : p.attackLine,
        hitLine: placed.card.hitLine,
        missLine: placed.card.missLine,
        effectLine: withAddedPowerText(
          placed.card.effectLine,
          { name: p.name, id: p.id },
          sources.powerTextAdditions,
          level,
        ),
        triggerLine: swapped ? swapped.triggerLine : p.triggerLine, specialLine: swapped ? swapped.specialLine : p.specialLine,
        // 0.8.351 (O-CONJ-B — Void Shard): a card whose only Attack line is an augment tier's has no sheet number; the tier
        // rolls with a sibling's (`siblingAttackBonus`) instead of +0.
        computedAttackBonus: p.computedAttackBonus == null
          ? (!p.attackLine && f ? (() => { const line = augmentLinesFrom(f)?.find(t => t.fields.Attack)?.fields.Attack; return line ? siblingAttackBonus(sheetPowers, line, p.keywords ?? []) : null; })() : null)
          : p.computedAttackBonus - bakedAttackRiderBonus,
        // The sheet computes dual-mode damage against its first listed ability before the equipped
        // weapon resolves the mode. Let the compiler read the source Hit line after that resolution.
        // The swapped card's own Hit line is the damage: the sheet's computed expression belongs to the power
        // it replaced. The attack BONUS carries over — both cards roll the same "<ability> + 2 vs. Reflex".
        // 0.8.317 (E1): an attack line that swings the OFF-HAND weapon too ("(main weapon and off-hand weapon), two
        // attacks") is compiled from its own Hit line as well: the sheet's number is the main weapon's die and
        // enhancement, and the engine rolls each swing with the weapon that makes it.
        computedDamageExpression: swapped || dualAttackType || offHandAttackLine ? null : withoutBakedDamage(p.computedDamageExpression, bakedDamageRiderBonus), targetDefense: p.targetDefense, type: swapped?.type ?? p.type,
        requirementLine: pick(f, 'Requirement', 'Requirements'),
        sustainLine: (() => { for (const k of ['Sustain Minor', 'Sustain Move', 'Sustain Standard']) { const v = pick(f, k, ` ${k}`); if (v) return `${k}: ${v}`; } return null; })(),
        // 0.8.351 (O-GRAMMAR-C item 5): EVERY Sustain line — Feylights' "Sustain Standard: … its radius increases by 1 square"
        // never reached the compile (the first key alone was passed).
        sustainLines: sustainLinesOf(f),
        // S5 (attack.secondaryProse): the stage lines and the Weapon line, read the way the audit reads them.
        ...stageLinesFrom(f),
        // S7 (summon.summon): a summon's special commands, Intrinsic Nature and Symbiosis, read the way the audit reads them.
        ...companionLinesFrom(f, swapped?.keywords ?? p.keywords),
        // S4 (resource.powerPoints): the card's augment tiers, so the seat can spend power points on them.
        ...(augmentLinesFrom(f) ? { augmentLines: augmentLinesFrom(f)! } : {}),
        ...(p.synthesized ? { synthesized: true } : {}),
      };
      // 0.8.362 (7FwMjqsL): the item the attack is made with is switched to another damage type (Frost Weapon's
      // "All damage dealt by this weapon is cold damage"). The sheet card already carries it (usePowerUsage: keywords,
      // Hit/Miss/Effect); the stage lines read from the card here deal it too.
      if (p.damageTypeSwitched && !swapped) {
        const lines2 = compileInput as Record<string, unknown>;
        for (const key of ['secondaryHitLine', 'secondaryMissLine', 'secondaryEffectLine', 'tertiaryHitLine', 'eachFailedSaveLine'] as const) {
          if (typeof lines2[key] === 'string') lines2[key] = retypeDamageText(lines2[key] as string, p.damageTypeSwitched);
        }
      }
      // 0.8.318 (round 3): a card's " Beast" line is keyed to the kind of the ranger beast seated above.
      const beastKind = companions.find(c => c.companion?.sharedMovement === 'ranger-beast')?.name ?? null;
      const compileCtx = { ...ctx, implementEnhancement: implement?.enhancement ?? 0, ...(beastKind ? { beastKind } : {}) };
      // 0.8.330 (the runepriest): one card per alternative, named for it — "Word of Diminishment (Rune of Destruction)"
      // keeps the sheet's id, "… (Rune of Protection)" is its sibling — each carrying that rune's line alone. They are
      // one power (the usage is shared below), so the seat picks the rune by picking the card; the brain and the hero
      // bot weigh the two cards like any others and use whichever scores better.
      // A card printing one alternative only is used with it: the line is placed, the card keeps its name.
      const optionInput = (i: number): typeof compileInput => ({
        ...withRiderOption(compileInput, riderOptions[i], level),
        ...(i > 0 ? { id: `${p.id}:option:${riderOptions[i].feature.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` } : {}),
        ...(riderOptions.length > 1 ? { name: `${compileInput.name} (${riderOptions[i].feature})` } : {}),
      });
      const compiled = compilePcPower(riderOptions.length ? optionInput(0) : compileInput, compileCtx);
      riderNotes(compiled);
      // 0.8.348 (F-CONJ): a conjuration that ends into a follow-up card (Static Mote) carries the card its own field
      // prints, for a bar the builder did not hand the follow-up to.
      // 0.8.351 (O-CONJ-B): with the sheet's number for the child's attack (a sibling's — Static Mote prints none) and the
      // child's own augment tiers when its card could be read (`fetchPowerDetails` follows the parent's Grant).
      attachFollowUpFallback(compiled.def, f, compileInput, compileCtx, compilePcPower, {
        bonusFor: line => siblingAttackBonus(sheetPowers, line, p.keywords ?? []),
        augmentLinesFor: name => { const d = details.get(`grant:${name.trim().toLowerCase()}`); return d ? augmentLinesFrom(d.fields) : null; },
      });
      if (keptBakedDamage) keepBakedDamage(compiled.def, keptBakedDamage);
      // ENGINE_SCHEMA 62: a "Melee or Ranged weapon" card follows the weapon in hand; the engine re-aims it on SwapWeapon.
      // 0.8.309: it follows it at START too. The compiler reads "Ranged weapon" as the generic 10/20 placeholder,
      // because it does not know what is in the hands; `rebindDualWeaponCards` has bound the real distances since
      // schema 62 but ONLY on a swap, so until a bow ranger changed weapons their Twin Strike carried 10/20 — which
      // the attack's own legality substitutes past (`rangedRange`) and every other reader does not: the brain's and
      // the hero bot's move-into-range planning, the VTT's range ring, the reach an attack on an object is measured
      // with. Same helper, same result, so a Start-time card and a swapped one now agree.
      if (dualAttackType) bindDualWeaponCard(compiled.def, weapon);
      // 0.8.338 (eJAyJsEl5dHllUUzqccX #4 — Sly Flourish, dagger vs crossbow): a "Melee or Ranged weapon" card
      // binds to the MAIN weapon's form (ranged, with the crossbow there). With a melee weapon in the off hand the card
      // has a melee form too — seated as a sibling bound to that hand, so the seat picks the mode by pressing the card it
      // wants. A non-at-will pair shares its uses (`variantGroup`).
      if (dualAttackType && weapon && isRangedWeapon(weapon) && offHand && !offHand.shield && !isRangedWeapon(offHand)) {
        const melee: PowerDef = JSON.parse(JSON.stringify(compiled.def));
        melee.id = `${compiled.def.id}:melee`;
        melee.name = `${compiled.def.name} (melee, ${offHand.name})`;
        bindDualWeaponCard(melee, offHand);
        if (melee.attack) melee.attack.hand = 'offHand';
        if (compiled.def.usage.kind !== 'atWill') {
          const group = compiled.def.variantGroup ?? `variant:${p.id}`;
          compiled.def.variantGroup = group; melee.variantGroup = group;
        }
        powers.push(melee);
      }
      const damageChannel = sources.powerDamageChannels?.get(p.name.trim().toLowerCase()) ?? sources.powerDamageChannels?.get(String(p.id).toLowerCase());
      if (damageChannel?.length) foldPowerDamageChannel(compiled.def, damageChannel);
      // 0.8.319: a Ranged Basic Attack the sheet could not resolve (no ranged or thrown weapon in the main hand at
      // Start) is bound to the hands below (`bindRangedBasic`); its "no computed attack bonus" is not a noted line.
      const isRba = compiled.def.basic === 'ranged' && RBA_NAME.test(compiled.def.name);
      if (isRba && p.computedAttackBonus != null) rbaResolvedBySheet.add(compiled.def.id);
      else if (isRba) {
        const unresolved = (t: string): boolean => /^no computed attack bonus\b/.test(t);
        compiled.notAutomated = compiled.notAutomated.filter(t => !unresolved(t));
        const kept = (compiled.def.notAutomated ?? []).filter(t => !unresolved(t));
        if (kept.length) compiled.def.notAutomated = kept; else delete compiled.def.notAutomated;
      }
      // The engine schema carries one area per card. Preserve a source's
      // per-use area choice as sibling cards drawing from one encounter pool,
      // so either size spends the same power instead of granting another use.
      // pass69 synergy GAP-10: the second size may come from the card's own `modify` rule (Enlarged Dragon
      // Breath) or from a feat that enlarges a CLASS of powers (Enlarge Spell) — one path from here on.
      const enlarged = p.attackTypeOptions?.length === 2 ? null
        : enlargedAreaOptions(grow(p.attackType), { className: canonicalPowerClass(p.className), usage: p.usage, hitLine: p.hitLine }, areaEnlargements);
      const areaOptions = p.attackTypeOptions?.length === 2 ? p.attackTypeOptions.map(o => grow(o) ?? o) : enlarged?.options;
      if (areaOptions?.length === 2) {
        // An ENCOUNTER card's two sizes share one use pool so either spends the same power; an at-will has no
        // pool to share and simply offers both.
        const pool = `optional-area:${p.id}`;
        const sharedUsage = compiled.def.usage.kind === 'encounter' ? { kind: 'encounter' as const, pool, uses: 1 } : null;
        if (sharedUsage) compiled.def.usage = sharedUsage;
        const option = areaOptions[1];
        const label = /\b(blast|burst)\s+(\d+)$/i.exec(option);
        const alternate = compilePcPower({
          ...compileInput,
          id: `${p.id}:optional-area:${option.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name: `${p.name} (${label ? `${label[1][0].toUpperCase()}${label[1].slice(1).toLowerCase()} ${label[2]}` : option})`,
          attackType: option,
          rangeLine: option,
        }, compileCtx);
        riderNotes(alternate);
        if (sharedUsage) alternate.def.usage = { ...sharedUsage };
        // 0.8.327 (schema 85): a DAILY's two sizes are one use too — an encounter pool refills on a short rest, so
        // the daily pair shares a variant group instead.
        else if (compiled.def.usage.kind === 'daily') compiled.def.variantGroup = alternate.def.variantGroup = `variant:${p.id}`;
        if (keptBakedDamage) keepBakedDamage(alternate.def, keptBakedDamage);
        if (damageChannel?.length) foldPowerDamageChannel(alternate.def, damageChannel);
        // The cost the feat charges for the bigger area is the card's own note, never applied silently.
        if (enlarged?.by.cost) alternate.def.notAutomated = [...(alternate.def.notAutomated ?? []), `${enlarged.by.source}: ${enlarged.by.cost} for the larger area`];
        powers.push(compiled.def, alternate.def);
      } else {
        powers.push(compiled.def);
      }
      // 0.8.330: the card's other per-use alternatives (see `featureRiderOptions`). One power, so one variant group
      // (spending or using any card is using the power — Rune of Mending's "only once per round" holds across both
      // runes), and an ENCOUNTER card's alternatives draw on one use pool besides (its two or three uses are two or
      // three between both runes, not each).
      const optionSiblings: typeof compiled[] = [];
      for (let i = 1; i < riderOptions.length; i++) {
        const sib = compilePcPower(optionInput(i), compileCtx);
        riderNotes(sib);
        if (keptBakedDamage) keepBakedDamage(sib.def, keptBakedDamage);
        if (dualAttackType) bindDualWeaponCard(sib.def, weapon);
        if (damageChannel?.length) foldPowerDamageChannel(sib.def, damageChannel);
        if (sib.modifiers?.length) modifiers.push(...sib.modifiers);
        powers.push(sib.def);
        optionSiblings.push(sib);
      }
      if (optionSiblings.length) {
        const usage = compiled.def.usage;
        if (usage.kind === 'encounter') {
          const shared = { kind: 'encounter' as const, pool: usage.pool ?? `option:${p.id}`, uses: usage.uses ?? 1 };
          compiled.def.usage = shared;
          for (const s of optionSiblings) s.def.usage = { ...shared };
        }
        const group = compiled.def.variantGroup ?? `variant:${p.id}`;
        compiled.def.variantGroup = group;
        for (const s of optionSiblings) s.def.variantGroup = group;
      }
      // 0.8.331 (Feral Assault): "You can lose a healing surge when you use this power to either …" — each option is a card
      // of the same power that loses the surge (`compileSurgeVariants`); one use between them.
      const surgeSiblings = compileSurgeVariants(compileInput, compileCtx);
      if (surgeSiblings.length) {
        const group = compiled.def.variantGroup ?? `variant:${p.id}`;
        compiled.def.variantGroup = group;
        for (const s of surgeSiblings) {
          s.def.variantGroup = group;
          if (keptBakedDamage) keepBakedDamage(s.def, keptBakedDamage);
          if (s.modifiers?.length) modifiers.push(...s.modifiers);
          powers.push(s.def);
        }
      } else {
        const unread = surgeUseNote(compileInput);
        if (unread) lines.push({ source: p.name, kind: 'power', text: unread, verdict: 'noted', via: 'grammar', note: unread } as SheetLine);
      }
      // 0.8.348 (D-TRAITS): "instead of slowing the target you can instead choose for the target to be immobilized …"
      // (Ruthless Killer on Grasping Claws) — "<Name> (<feat>)", one power between the two cards.
      for (const swap of conditionSwaps) {
        if (swap.power !== compileInput.name.trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, '')) continue;
        const hitLine = compileInput.hitLine ? swapHitCondition(compileInput.hitLine, swap) : null;
        if (!hitLine) {
          lines.push({ source: swap.source, kind: 'feat', text: `${compileInput.name}: ${swap.to} instead of ${swap.from}`, verdict: 'noted', via: 'grammar', note: `${swap.source}: the card's Hit line lays no ${swap.from} condition the feat could replace` } as SheetLine);
          continue;
        }
        const alt = compilePcPower({ ...compileInput, id: `${p.id}:instead:${swap.source.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: `${compileInput.name} (${swap.source})`, hitLine }, compileCtx);
        riderNotes(alt);
        if (keptBakedDamage) keepBakedDamage(alt.def, keptBakedDamage);
        if (dualAttackType) bindDualWeaponCard(alt.def, weapon);
        if (damageChannel?.length) foldPowerDamageChannel(alt.def, damageChannel);
        if (alt.modifiers?.length) modifiers.push(...alt.modifiers);
        if (compiled.def.usage.kind !== 'atWill') {
          const group = compiled.def.variantGroup ?? `variant:${p.id}`;
          compiled.def.variantGroup = group;
          alt.def.variantGroup = group;
        }
        powers.push(alt.def);
      }
      // 0.8.327: a card the build may switch to another damage type (Power of Poison on its associated powers, the
      // Widow of Arach-Tinilith on divine attacks — "you can choose to change its damage type to poison") is offered
      // both ways: the printed card and "<Name> (Poison)", one power between them. The switch's extra damage rides
      // the retyped card as its own modifier. The sheet's switch was all the delve had lacked.
      const retype = swapped || p.triggerLine ? null : stampedDamageRetype(stamp?.powerRules, rulesCard);
      if (retype && /\bdamage\b/i.test(`${p.hitLine ?? ''} ${p.effectLine ?? ''}`)) {
        const to = retype.to;
        const label = `${to.charAt(0).toUpperCase()}${to.slice(1)}`;
        const retyped: Record<string, unknown> = { ...compileInput, id: `${p.id}:damage-type:${to}`, name: `${compileInput.name} (${label})`, keywords: retypeKeywords(compileInput.keywords ?? [], to) };
        for (const key of ['hitLine', 'missLine', 'effectLine', 'secondaryHitLine', 'secondaryMissLine', 'secondaryEffectLine', 'tertiaryHitLine', 'eachFailedSaveLine'] as const) {
          const line = (compileInput as Record<string, unknown>)[key];
          if (typeof line === 'string') retyped[key] = retypeDamageText(line, to);
        }
        const variant = compilePcPower(retyped as typeof compileInput, compileCtx);
        riderNotes(variant);
        if (keptBakedDamage) keepBakedDamage(variant.def, keptBakedDamage);
        if (damageChannel?.length) foldPowerDamageChannel(variant.def, damageChannel);
        if (dualAttackType) bindDualWeaponCard(variant.def, weapon);
        // One power: an encounter card already pooled with its other size shares that pool; any other encounter
        // or daily card shares a variant group (schema 85). An at-will is simply offered both ways.
        if (compiled.def.usage.kind === 'encounter' && compiled.def.usage.pool) variant.def.usage = { ...compiled.def.usage };
        else if (compiled.def.usage.kind === 'encounter' || compiled.def.usage.kind === 'daily') {
          const group = compiled.def.variantGroup ?? `variant:${p.id}`;
          compiled.def.variantGroup = group;
          variant.def.variantGroup = group;
        }
        powers.push(variant.def);
        if (variant.modifiers?.length) modifiers.push(...variant.modifiers);
        for (const x of retype.extra) {
          const type = x.type.toLowerCase();
          modifiers.push({
            id: `retype:${variant.def.id}:${x.source}`,
            source: x.source, applies: 'damage',
            type: (['power', 'feat', 'item', 'enhancement', 'proficiency', 'racial', 'untyped', 'circumstance', 'morale', 'insight', 'implement'].includes(type) ? type : 'untyped') as Modifier['type'],
            value: x.value,
            predicate: { kind: 'keyword', any: [variant.def.name.toLowerCase()] },
          });
        }
      }
      // pass69 synergy GAP-11: a card whose attack line counts creatures ("+1 per enemy adjacent to you") puts
      // a situational modifier on the ACTOR, scoped to that power by name; it is merged with the sheet's other
      // modifiers below and multiplied at roll time.
      if (compiled.modifiers?.length) modifiers.push(...compiled.modifiers);
      // pass69 review: BOTH rolls. A rider the sheet baked but the engine cannot restore automatically (a
      // `hitAbilities` scope — Tactician's Armor's "the Hit line uses Strength and Charisma") still reaches the
      // seat as a general modifier behind a manual toggle. Without this, turning that toggle on for the very
      // power the number is already baked into paid it twice. The DAMAGE side had no such loop at all.
      for (const [riders, applies] of [[p.bakedAttackRiders, 'attack'], [p.bakedDamageRiders, 'damage']] as const) {
        for (const rider of riders ?? []) {
          if (rider.runtimeRestored || rider.riderIndex < 0) continue;
          const names = bakedManualRiderPowers.get(rider.riderIndex) ?? new Set<string>();
          names.add(compiled.def.name);
          for (const s of optionSiblings) names.add(s.def.name);
          bakedManualRiderPowers.set(rider.riderIndex, names);
          const key = `${rider.source}|${applies}`;
          const bySource = bakedManualRiderSources.get(key) ?? new Set<string>();
          bySource.add(compiled.def.name);
          for (const s of optionSiblings) bySource.add(s.def.name);
          bakedManualRiderSources.set(key, bySource);
        }
      }
      // 0.8.330: a card seated once per alternative reports what every version leaves unread once, and what one
      // alternative alone leaves unread under that alternative's name.
      let noteTexts = compiled.notAutomated;
      if (optionSiblings.length) {
        const all = [compiled, ...optionSiblings];
        const common = compiled.notAutomated.filter(t => all.every(c => c.notAutomated.includes(t)));
        noteTexts = [...common, ...all.flatMap((c, i) => c.notAutomated.filter(t => !common.includes(t)).map(t => `${riderOptions[i].feature}: ${t}`))];
      }
      const kind: SheetLine['kind'] = p.synthesized ? 'synthesized' : 'power';
      if (noteTexts.length === 0) {
        lines.push({ source: p.name, kind, text: p.name, verdict: compiled.def.requires?.kind === 'manual' ? 'manual' : 'automated', via: 'grammar' });
      }
      for (const t of noteTexts) {
        // SC2: the residual policy's second read of a note the grammar failed (a form change, a shrunken object, a rest).
        const family = noteFamilyOf(t);
        lines.push(isNoPlayEffect(family)
          ? { source: p.name, kind, text: t, verdict: 'noPlayEffect', via: 'residual', family, rule: RESIDUAL_RULE[family], note: t }
          : { source: p.name, kind, text: t, verdict: 'noted', via: 'grammar', family, note: t });
      }
    } catch (e) {
      warnings.push(`${p.name}: would not compile — ${(e as Error).message}`);
      lines.push({ source: p.name, kind: 'power', text: p.name, verdict: 'noted', via: 'grammar', family: 'unclassified', note: `would not compile — ${(e as Error).message}` });
    }
  }
  // 0.8.354 (uUt8YDIx — "The wizard gets two daily powers"): the two spells known for one spellbook slot are
  // one use between them (proving/spellbookGroups — the stamp names the pairs). Said on the sheet's lines.
  for (const sp of applySpellbookGroups(powers, sheetCardSpans, stamp?.spellbookPairs)) {
    lines.push({ source: sp.a, kind: 'power', text: `Spellbook: ${sp.a} and ${sp.b} are the two level ${sp.level} ${sp.usage.toLowerCase()} spells known for one slot`, verdict: 'automated', via: 'builder',
      note: 'one of the pair is prepared each day: the first one cast is the day’s choice, and the other stays unprepared until the next extended rest' });
  }
  // 0.8.330 (Steel Unity Strike, Form of Mountain's Thunder): "Until the stance ends, you can use the Steel Unity Attack
  // power" names a child card the builder granted beside its parent. When the child is on THIS bar, gated by a
  // Requirement naming the parent (`childCardPointer`), the parent's sentence is that gate and no longer a note — an
  // engine-judged line when the parent enters a stance or places a zone, the seat's switch otherwise. A child that did
  // not reach the bar leaves the note as it was.
  for (const parent of powers) {
    for (const note of [...(parent.notAutomated ?? [])]) {
      const ptr = childCardPointer(note, parent, powers);
      if (!ptr) continue;
      parent.notAutomated = (parent.notAutomated ?? []).filter(n => n !== note);
      if (!parent.notAutomated.length) delete parent.notAutomated;
      const at = lines.findIndex(l => l.verdict === 'noted' && (l.kind === 'power' || l.kind === 'synthesized') && l.text === note && l.source.trim().toLowerCase() === parent.name.trim().toLowerCase());
      const line: SheetLine = ptr.judged === 'engine'
        ? { source: parent.name, kind: 'power', text: note, verdict: 'automated', via: 'engine', note: `${ptr.child.name} is on your bar, usable while ${parent.name} is active` }
        : { source: parent.name, kind: 'power', text: note, verdict: 'manual', via: 'engine', note: `${ptr.child.name} is on your bar; you say when ${parent.name} is active` };
      if (at >= 0) lines[at] = { ...line, kind: lines[at].kind }; else lines.push(line);
    }
  }
  // Some granted powers lower the action cost by using the owner's second
  // wind directly (for example, Dwarven Resilience). Derive that permission
  // from the compiled power semantic; race and card names are not rules.
  for (const power of powers) {
    if (power.action !== 'minor' && power.action !== 'free') continue;
    if (power.usage.kind !== 'encounter' || power.usage.uses != null || power.usage.pool != null) continue;
    if (power.trigger || power.requirement || power.requires) continue;
    const usesOwnSecondWind = power.effect.some(effect =>
      effect.kind === 'secondWind'
      && effect.mode === 'use'
      && effect.who === 'self');
    if (usesOwnSecondWind && secondWindAction !== 'free') secondWindAction = power.action;
  }
  // Fixture-fed builds (tests) can bypass the sheet's synthesized basics; the
  // engine still needs a melee basic attack for charges and opportunity attacks.
  //
  // PHB p.215: a two-handed weapon takes BOTH hands. With an orb the sheet
  // keeps in the off hand for implement powers — or a shield, or a second
  // weapon — the staff cannot be swung, so synthesizing a melee basic with it
  // put a swing on the bar the character cannot make (pass69, builder lane).
  // The engine then has no melee basic for charges and opportunity attacks,
  // which is the printed consequence, and the Start says so rather than
  // inventing one.
  // 0.8.353 (B-HBW3): the PHB basic attacks are 2[W] from 21st level ("Increase damage to 2[W] + … at 21st level") —
  // the seat's own basic attack cards rolled 1[W] at every level.
  const basicW = level >= 21 ? 2 : 1;
  const offHandHolds = offHand ? `your ${offHand.name}` : hasShield ? `your ${shield} shield` : null;
  const twoHandedBlocked = !!weapon?.twoHanded && !!offHandHolds;
  // The SHEET synthesises its own melee basic too (usePowerUsage), so the
  // invented card has to go as well as never being made. A card the sheet
  // actually prints is the player's own and stays.
  if (twoHandedBlocked) {
    for (let i = powers.length - 1; i >= 0; i--) if (powers[i].basic === 'melee' && powers[i].synthesized) powers.splice(i, 1);
  }
  if (!powers.some(p => p.basic === 'melee') && twoHandedBlocked) {
    const text = `No Melee Basic Attack: ${weapon!.name} is two-handed and ${offHandHolds} occupies your off hand, so it cannot be swung (PHB p.215). Free the off hand, or wield a one-handed weapon, to charge or make opportunity attacks.`;
    lines.push({ source: 'Melee Basic Attack', kind: 'synthesized', text, verdict: 'noted', via: 'grammar', family: 'weapon', note: text } as SheetLine);
    warnings.push(text);
  } else if (!powers.some(p => p.basic === 'melee')) {
    const weaponAttacks = powers.filter(p => p.attack && p.attack.kind === 'melee' && p.attack.weapon);
    // 0.8.345 (c46vHUEhASEjzQIHBCAe): the sheet's melee-basic key-ability channel (Attack Finesse's
    // "Strength,Dexterity", Melee Training's Dexterity) picks the better ability for the synthesized card too.
    const mbaAbility = basicAttackAbility(stamp, 'melee', weapon, abilities);
    const mbaLabel = mbaAbility.charAt(0).toUpperCase() + mbaAbility.slice(1);
    // 0.8.318: the +2 is a weapon's proficiency guess; an empty hand's is its own (none unarmed, a monk's strike +3).
    const bonus = weaponAttacks.length
      ? Math.max(...weaponAttacks.map(p => p.attack!.bonus))
      : Math.floor(level / 2) + mod(abilities[mbaAbility]) + (handEmpty ? handEmpty.proficiency : 2) + enhancement;
    powers.push({
      id: `${seat.id}-mba`, name: 'Melee Basic Attack', action: 'standard', usage: { kind: 'atWill' },
      keywords: ['weapon'], kind: 'attack', area: { kind: 'melee', reach: weapon?.reach ?? 1, weapon: true },
      targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: basicW, ability: mbaAbility, type: [] } }], miss: [], effect: [], basic: 'melee', synthesized: true,
    });
    lines.push({ source: 'Melee Basic Attack', kind: 'synthesized', text: `Melee Basic Attack (synthesized: ${basicW}[W] + ${mbaLabel} vs AC)`, verdict: 'automated', via: 'engine' });
    // 0.8.353 (B-HBW3): no "re-save the character" advice — no save carries the basic attack cards (see usePowerUsage SYNTH_MBA).
    warnings.push(`no Melee Basic Attack on the sheet — synthesized ${basicW}[W] + ${mbaLabel} vs AC for charges and opportunity attacks`);
  }
  // S4 (item.weaponProperty): a melee weapon with a thrown property has a ranged mode of its own — the
  // item's printed range, thrown off Strength when it is heavy thrown and off Dexterity when it is light.
  // 0.8.319 (IeWqW2A9CkdMkO2xfczP — "I switched to a sling, but … ranged basic attack isn't on my card"):
  // every hero has a Ranged Basic Attack (PH p.287) whatever is in hand at Start. It was synthesized only when the
  // weapon THEN held had a ranged mode, so a Brawler who drew a sling in round 1 had no card to shoot it with. It is
  // seated now under the sheet's own synthesized id (`synth-rba`, so the bar's card finds it once the sheet shows it)
  // and bound to the hands below; the engine re-binds it on every swap and refuses it while no ranged or thrown
  // weapon is held.
  const rangedHeld = rangedBasicHand(weapon, offHand);
  const rangedMode = rangedHeld ? rangedBasicFromWeapon(rangedHeld.weapon) : null;
  let seatRba: PowerDef | null = null;
  if (!powers.some(p => p.basic === 'ranged')) {
    const rangedAttacks = powers.filter(p => p.attack && p.attack.kind === 'ranged' && p.attack.weapon);
    const bonus = !rangedHeld ? 0
      : rangedHeld.hand === 'main' && rangedAttacks.length ? Math.max(...rangedAttacks.map(p => p.attack!.bonus))
      : Math.floor(level / 2) + rangedBasicWeaponPart(rangedHeld.weapon, abilities);
    const abLabel = rangedMode?.ability === 'str' ? 'Str' : 'Dex';
    seatRba = {
      id: 'synth-rba', name: 'Ranged Basic Attack', action: 'standard', usage: { kind: 'atWill' },
      keywords: ['weapon'], kind: 'attack', area: { kind: 'ranged', range: rangedMode?.range ?? 10, long: rangedMode?.long ?? 20, weapon: true },
      targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: basicW, ability: rangedMode?.ability ?? 'dex', type: [] } }], miss: [], effect: [], basic: 'ranged', synthesized: true,
    };
    powers.push(seatRba);
    if (rangedMode) {
      lines.push({ source: 'Ranged Basic Attack', kind: 'synthesized', text: `Ranged Basic Attack (synthesized: ${basicW}[W] + ${abLabel} vs AC, range ${rangedMode.range}/${rangedMode.long})`, verdict: 'automated', via: 'engine' });
      warnings.push(`no Ranged Basic Attack on the sheet — synthesized ${basicW}[W] + ${abLabel} vs AC at ${rangedMode.range}/${rangedMode.long} with your ${rangedHeld!.weapon.name}`);
    } else {
      lines.push({ source: 'Ranged Basic Attack', kind: 'synthesized', text: `Ranged Basic Attack (synthesized: ${basicW}[W] + Dex vs AC with the ranged or thrown weapon in hand — none is held at Start)`, verdict: 'automated', via: 'engine' });
    }
  }
  // Bind every Ranged Basic Attack card to the hands. `weaponBound.base` is its total less what the weapon it was
  // resolved for adds (the ability, proficiency and enhancement), so binding to that same weapon gives the sheet's
  // number back; a card nobody could resolve (no ranged weapon at Start) starts from half the level. A damage roll
  // the sheet resolved to a plain number for that weapon ("1d10+4") is re-read as that weapon's dice plus the rest,
  // so a later swap rolls the new weapon's die (PH p.218: a heavy thrown weapon throws off Strength, the rest off
  // Dexterity — `bindRangedBasic`).
  for (const p of powers) {
    if (p.basic !== 'ranged' || !RBA_NAME.test(p.name) || !p.attack || p.area.kind !== 'ranged' || !p.area.weapon) continue;
    const resolvedFor = rbaResolvedBySheet.has(p.id) && rangedHeld?.hand === 'main' ? rangedHeld.weapon
      : p === seatRba && rangedHeld ? rangedHeld.weapon : null;
    p.weaponBound = { base: resolvedFor ? p.attack.bonus - rangedBasicWeaponPart(resolvedFor, abilities) : Math.floor(level / 2) };
    // A synthesized card (the sheet's or the seat's) is 1[W] (2[W] from 21st level) + the ability, nothing else — the bare card, as the thrown
    // weapon's used to be made here.
    if (p.synthesized) {
      p.hit = [{ kind: 'damage', damage: { weaponDice: basicW, ability: rangedMode?.ability ?? 'dex', type: [] } }];
      bindRangedBasic(p, weapon, offHand, abilities);
      continue;
    }
    const first = p.hit.findIndex(e => e.kind === 'damage' && (e.who == null || e.who === 'target'));
    const dmg = first >= 0 ? p.hit[first] : null;
    const literal = dmg?.kind === 'damage' && resolvedFor && !dmg.damage.weaponDice && dmg.damage.dice && !dmg.damage.ability
      ? /^(\d+)d(\d+)([+-]\d+)?$/i.exec(dmg.damage.dice.replace(/\s+/g, '')) : null;
    const die = resolvedFor ? /^(\d*)d(\d+)$/i.exec(resolvedFor.dieExpr) : null;
    if (dmg?.kind === 'damage' && literal && die && literal[2] === die[2] && parseInt(literal[1], 10) % parseInt(die[1] || '1', 10) === 0) {
      const ability = rangedBasicFromWeapon(resolvedFor)?.ability ?? 'dex';
      const flat = parseInt(literal[3] ?? '0', 10) - mod(abilities[ability]) - (resolvedFor!.enhancement ?? 0);
      const { dice: _dice, ...rest } = dmg.damage;
      p.hit = p.hit.map((e, i) => (i === first ? { ...dmg, damage: { ...rest, weaponDice: parseInt(literal[1], 10) / parseInt(die[1] || '1', 10), ability, ...(flat ? { flat } : {}) } } : e));
    }
    bindRangedBasic(p, weapon, offHand, abilities);
  }

  // "Make a basic attack" wrappers (Rapid Shot, Clever Shot, Aimed Shot…)
  // compile as personal-area utilities whose effect swings `$rba` / `$mba`,
  // so the table could only aim them at the hero itself. Give them the basic
  // attack's reach so the Target panel offers the right creatures; the nested
  // swing still rules on range and sight (tester A, 2026-09-02).
  for (const p of powers) {
    if (p.area?.kind !== 'personal' || !p.targets || p.targets.filter === 'self' || p.attack) continue;
    const ref = (p.effect ?? []).find(e => (e as { kind: string }).kind === 'usePower' && ['$rba', '$mba'].includes((e as { power?: string }).power ?? ''));
    if (!ref) continue;
    const basic = powers.find(b => b.basic === ((ref as { power: string }).power === '$rba' ? 'ranged' : 'melee'));
    if (basic?.area) p.area = { ...basic.area };
  }

  // ── features, traits, feats through compileFeature (the override table first) ──
  // The stamp's granted-power names still count as features (Combat Challenge
  // is a power in the CB data) so the override table sees them.
  // SC2: the sheet's feats by name, for the override entries a feat rewrites (Lethal Hunter, Agile Superiority).
  const featNames = sources.features.filter(x => x.kind === 'feat').map(x => x.name.toLowerCase().trim());
  // pass69 (epic delve GAP-1): the implement the sheet resolved carries its own type in its groups ("staff",
  // "orb", "wand", "rod", "holy symbol", "totem"); its name is the fallback for a row whose groups the import
  // did not fill. This is the fallback for a chosen-implement-type scope on a build that recorded no choice,
  // exactly as `weaponGroups` (the wielded weapon's groups) already is for a chosen-weapon-group scope.
  // pass69 synergy GAP-4/5: every feature and feat's printed text, read once for the trigger rewrites they
  // declare ("Sneak Attack dice increase to d8s", "Add Str mod to Sneak Attack damage"). Generic: any element
  // naming any other feature's trigger, not a feat list.
  const triggerRewrites = triggerRewritesFrom(sources.features.map(x => ({ name: x.name, text: x.text })));
  const implementTypes = [...new Set([...(implement?.groups ?? []), ...(implement?.name ? [implement.name] : [])].map(x => x.toLowerCase()).filter(Boolean))];
  // 0.8.341: every feature's name, for a sentence conditioned on another feature (Battle Inspiration's Tactical Presence line).
  const featureNamesAll = [...new Set(sources.features.map(x => x.name.toLowerCase().trim()).filter(Boolean))];
  const fctx = { level, abilities, className: classLower, hasShield, armorCategory, armorType, shield, ...(weapon?.groups ? { weaponGroups: weapon.groups } : {}), ...(implementTypes.length ? { implementTypes } : {}), ...(triggerRewrites.length ? { triggerRewrites } : {}), ...(featNames.length ? { featNames } : {}), ...(featureNamesAll.length ? { featureNames: featureNamesAll } : {}) };
  const compiledNames = new Set<string>();
  // 0.8.293 (bEtI7TbMCAzHATCBBwjv): Starblade Flurry — "When you use your Flurry of Blows power, you
  // can add a single target within 5 squares of you by throwing a dagger or a shuriken. Doing so doesn't provoke
  // opportunity attacks." The flurry trigger gains a second packet aimed at one enemy of the monk's choice within
  // 5 squares other than the triggering attack's target, at the flurry's damage plus the not-targeted bonus the
  // card prints (+2 / +4 at 11th / +6 at 21st), while a dagger or a shuriken is in hand.
  if (featureNames.has('starblade flurry')) {
    const inHand = [weaponName, offHandRow?.name].some(nm => /(^|\s)(dagger|shuriken)s?(\s|$)/i.test(nm ?? ''));
    const flurryPower = powers.find(pw => /flurry of blows/i.test(pw.name) && pw.trigger?.then.effects?.length);
    const flurry = flurryPower?.trigger;
    const base = flurry?.then.effects?.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage');
    const flat = base ? parseInt(String(base.damage.dice ?? base.damage.flat ?? '0'), 10) : NaN;
    if (inHand && flurry && base && !isNaN(flat)) {
      // 0.8.297 (third pass): the added target takes the flurry's damage, and the not-targeted bonus only when the
      // triggering attack did not target it (the engine judges that against the attack's target list) — it had been
      // paid flat. The chooser lists every enemy within 5 other than the triggering target; an adjacent enemy the
      // flurry's own packets already hit may be picked too (the card does not forbid it), so choose another.
      const bonus = level >= 21 ? 6 : level >= 11 ? 4 : 2;
      flurry.then.effects = [...(flurry.then.effects ?? []), { kind: 'damage', damage: { dice: String(flat), type: [...(base.damage.type ?? [])], auto: true, notAttackTargetBonus: bonus }, who: 'oneEnemyWithin5', except: 'target' }];
      lines.push({ source: 'Starblade Flurry', kind: 'feat', text: 'Starblade Flurry', verdict: 'automated', via: 'engine', note: `Flurry of Blows also reaches one enemy of your choice within 5 squares (thrown dagger or shuriken), for ${flat} (+${bonus} when the triggering attack did not target it) — the chooser opens when more than one qualifies.` });
      compiledNames.add('starblade flurry');
    } else if (!inHand) {
      lines.push({ source: 'Starblade Flurry', kind: 'feat', text: 'Starblade Flurry', verdict: 'noted', via: 'engine', family: 'predicate.wielding', note: 'Starblade Flurry needs a dagger or a shuriken in hand; none is equipped in either hand.' });
      compiledNames.add('starblade flurry');
    }
  }
  // SC1: one override entry compiles ONCE per seat — a hybrid sheet carries "Hunter's Quarry" and "Hunter's Quarry
  // (Hybrid)" (and the stamp's granted power of the same name), which had put two Quarry powers on the bar and two
  // hit triggers on the seat (zV0zQJ0k, SentRan 3).
  const compiledOverrides = new Map<string, string>();
  // 0.8.330: the held features a per-use choice names as its alternatives (see `featureRiderChoiceGroups`).
  const featureHeld = new Set(sources.features.map(x => x.name.trim().toLowerCase()));
  const featureStates = new Set(featureRiderChoiceGroups(sources.features).filter(g => g.filter(n => featureHeld.has(n)).length >= 2).flat());
  const featureSources: FeatureSource[] = [...sources.features];
  for (const g of stamp?.grantedPowers ?? []) {
    const lower = g.name.toLowerCase();
    if (featureNames.has(lower)) continue;
    // A small source-marked family (the Monk Flurry cards) owns its complete
    // runtime trigger on the compiled PowerDef. Do not compile the same saved
    // grant again as a feature proxy, while preserving feature-only fallback.
    if (sourcePowerOwnsFeatureRuntime(g.id, g.name, classLower)
      && powers.some(power => power.id === g.id && !!power.trigger)) continue;
    featureSources.push({ id: g.id, name: g.name, kind: 'classFeature', text: null, hasBuilderRules: false });
  }
  for (const fs of featureSources) {
    const lower = fs.name.toLowerCase();
    if (compiledNames.has(lower)) continue;
    compiledNames.add(lower);
    const c = compileFeature({ id: fs.id, name: fs.name, kind: fs.kind, text: fs.text, hasBuilderRules: fs.hasBuilderRules, ...(fs.builderRuleTags ? { builderRuleTags: fs.builderRuleTags } : {}), level: fs.level ?? null, owner: fs.owner ?? null, ...(fs.choice ? { choice: fs.choice } : {}), ...(fs.associatedPowers ? { associatedPowers: fs.associatedPowers } : {}) }, fctx);
    // 0.8.291 (0uaTAKwCwG3svttYmpZk): a HYBRID's class feature rides only that class's powers — Hunter's
    // Quarry (Hybrid) "when using ranger powers", Sneak Attack (Hybrid) with rogue powers, Warlock's Curse (Hybrid)
    // with warlock powers. The override compiles the full-class trigger; on a hybrid its hit triggers are scoped to
    // the override's class, so a druid power hit no longer carries the quarry dice.
    if (classLower.startsWith('hybrid') && c.via === 'override') {
      const ov = featureByName(fs.name.replace(/\s*\(hybrid\)\s*$/i, ''));
      const cls = ov?.className?.trim().toLowerCase();
      if (cls) scopeHybridClassTriggers(c.triggers, cls, fs.text);
    }
    // 0.8.330 (Rune of Protection): a feature that is one of a per-use choice's alternatives is a STATE the choice
    // enters — Rune Master: "The moment you choose the rune, you enter its rune state … Whenever you enter the rune state
    // of the rune of destruction or the rune of protection, you gain an additional benefit. The benefit lasts while
    // you're in the rune state." Compiled as a standing feature, Rune of Protection's "While adjacent to you, allies
    // gain resist 2 to all damage" was an aura on every runepriest from the first round, in either rune state or none.
    // The delve does not track the state, so what the feature says is reported, never applied.
    if (featureStates.has(lower) && fs.text?.trim()) {
      for (const l of c.lines) {
        const note = `${l.note ?? l.text} — only while you are in the ${fs.name} state (entered by choosing ${fs.name} on a card that offers it); the delve does not track the state, so this is not applied`;
        lines.push({ source: fs.name, kind: fs.kind, text: l.text, verdict: 'noted', via: 'grammar', family: l.family ?? familyOf(note), note });
      }
      continue;
    }
    // A granted-power name with no text is a power the sheet compiles above:
    // only an override match says anything about it here.
    if (fs.text == null && c.via !== 'override') continue;
    if (fs.text === '' && c.via === 'empty') {
      // SC1: an element with no text and a builder rule node (the "Dwarf Subrace" / "Elf Subrace" / "Dragonborn
      // Subrace" choice carriers — a `select` node and nothing to read) is the builder's: its choice is on the
      // sheet as its own element. One with neither text nor rules is still a noted line.
      if (fs.hasBuilderRules) {
        lines.push({ source: fs.name, kind: fs.kind, text: fs.name, verdict: 'automated', via: 'builder', note: 'a builder choice with no text of its own; the option chosen is its own element on the sheet' });
        continue;
      }
      lines.push({ source: fs.name, kind: fs.kind, text: fs.name, verdict: 'noted', via: 'grammar', family: 'unclassified', note: 'no compendium text for this element' });
      continue;
    }
    if (c.overrideKey) {
      const first = compiledOverrides.get(c.overrideKey);
      if (first) {
        lines.push({ source: fs.name, kind: fs.kind, text: fs.name, verdict: 'automated', via: 'override', note: `the same feature as ${first} — compiled once for this seat` });
        continue;
      }
      compiledOverrides.set(c.overrideKey, fs.name);
    }
    lines.push(...c.lines);
    triggers.push(...c.triggers); modifiers.push(...c.modifiers); auras.push(...c.auras);
    for (const f of c.features) if (!featureFlags.includes(f)) featureFlags.push(f);
    // 0.8.295 (schema 64): the feats' basic-attack stand-ins (Heavy Blade Opportunity, the Greater Style feats).
    basicStandIns.push(...(c.basicStandIns ?? []));
    noProvokeAttacks.push(...(c.noProvokeAttacks ?? []));
    forcedMoveProne.push(...(c.forcedMoveProne ?? []));
    rangedConversions.push(...(c.rangedConversions ?? []));
    powerActionChanges.push(...(c.powerActions ?? []));
    weaponPropertyGrants.push(...(c.weaponPropertyGrants ?? []));
    for (const fp of c.powers) featurePowers.push({ ...fp, id: `${seat.id}-${fp.id}` });
    resist.push(...c.resist); vulnerable.push(...c.vulnerable);
    immune.push(...(c.immune ?? []));
    // S6 (stance.regeneration): a standing regeneration — the largest wins.
    if (c.regeneration && (!regeneration || c.regeneration.amount > regeneration.amount)) regeneration = { ...c.regeneration };
    // S3 (heal.secondWind): a feature that lowers what second wind costs ("as a minor action instead of a
    // standard action", "you can use your second wind as a free action") — the cheapest wins.
    if (c.secondWindAction && (secondWindAction !== 'free')) secondWindAction = c.secondWindAction;
    // S5 (move.speedAndModes): a standing mode or speed the feature grants ("You ignore difficult terrain", "You
    // can hover", "You gain a fly speed of 6").
    for (const t of c.traits ?? []) if (!traits.includes(t)) traits.push(t);
    if (c.speeds) for (const [k, v] of Object.entries(c.speeds)) (featureSpeeds as Record<string, number | boolean | 'speed'>)[k] = v as number | boolean | 'speed';
    // S7 (summon.spiritCompanion): the Spirit Boon the spirit carries as an aura; the modifiers the hero's owned
    // creatures carry ("Your beast companion gains a +2 bonus to saving throws").
    companionAuras.push(...(c.companionAuras ?? []));
    companionModifiers.push(...(c.companionModifiers ?? []));
  }
  for (const fp of featurePowers) {
    // A few class features grant a source power whose prose restates the feature (Hunter's Quarry,
    // Warlock's Curse). The ordinary power compiler cannot infer that card's target contract, while the
    // feature override supplies it explicitly. Keep one canonical drawer card: replace the source-backed
    // card in place so its compendium identity survives, rather than appending a second synthetic card.
    const designation = fp.effect.some(effect => effect.kind === 'designate');
    const sourceIndex = designation
      ? powers.findIndex(power => power.name.trim().toLowerCase() === fp.name.trim().toLowerCase())
      : -1;
    if (sourceIndex >= 0) powers[sourceIndex] = { ...fp, id: powers[sourceIndex].id };
    else powers.push(fp);
  }
  // 0.8.351 (O-ITEMS — Diamond Wand: "As the artificer's spike wire power …, which is reproduced below", "Granted Powers:
  // ID_FMP_POWER_4200(Daily)"): the item grants the class card, which the grant graph seats at the card's OWN usage (Spike
  // Wire is an encounter power) beside an item card that did nothing. The granted card is the item's power: it takes the
  // item's usage (a daily item power draws on the magic item daily uses) and the item's name, and the empty item card goes.
  // A card the hero also chose as one of its own powers is left alone (the item's daily is then the noted item card).
  {
    const own = new Set((n?.powers ?? []).flatMap(x => [x.internalId, x.id]).filter((x): x is string => !!x));
    for (const b of borrowedItemCards) {
      // 0.8.353 (O-ITEMS2): a hero who also chose the card as one of its own powers keeps that card at its own usage, and
      // the wand's daily is a second copy of it under its own id — two cards, two clocks (the engine could not tell two
      // uses of one card apart). The empty item card goes in both cases.
      if (own.has(b.grantedId)) {
        const chosenName = (n?.powers ?? []).find(p => p.internalId === b.grantedId || p.id === b.grantedId)?.name.trim().toLowerCase();
        const base = powers.find(x => x.id === b.grantedId) ?? (chosenName ? powers.find(x => x.name.trim().toLowerCase() === chosenName) : undefined);
        if (base) {
          const slug = b.itemName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
          itemPowers.push({ ...base, id: `${base.id}--${slug}`, usage: b.def.usage, name: `${base.name} (${b.itemName})`, fromItem: b.itemName });
          for (const l of lines) if (l.source === b.itemName && l.kind === 'itemPower' && l.verdict === 'noted' && /which is reproduced below/i.test(`${l.text} ${l.note ?? ''}`)) { l.verdict = 'automated'; l.via = 'builder'; delete l.note; }
          continue;
        }
      }
      const at = own.has(b.grantedId) ? -1 : powers.findIndex(x => x.id === b.grantedId);
      if (at < 0) { itemPowers.push(b.def); continue; }
      powers[at] = { ...powers[at], usage: b.def.usage, name: `${powers[at].name} (${b.itemName})` };
      for (const l of lines) if (l.source === b.itemName && l.kind === 'itemPower' && l.verdict === 'noted' && /which is reproduced below/i.test(`${l.text} ${l.note ?? ''}`)) { l.verdict = 'automated'; l.via = 'builder'; delete l.note; }
    }
  }
  for (const ip of itemPowers) powers.push(ip);
  // 0.8.330 (Wizard's Fury): a grant to use one of the hero's own powers at another action ("as a minor action once per
  // turn, you can cast magic missile") is only as good as the card it names. With no such card on this bar, or a card
  // that answers a trigger of its own ("you can use your mind spike power as a free action" — Demanding Action), the
  // engine grants nothing at play time and says why; the sheet says so here too, as a noted line.
  {
    const named: Array<{ source: string; kind: SheetLine['kind']; power: string; except?: string }> = [];
    for (const def of powers) for (const n of namedGrantsIn([...def.effect, ...def.hit, ...def.miss, ...(def.trigger?.then.effects ?? [])])) named.push({ source: def.name, kind: 'power', power: n, except: def.id });
    for (const t of triggers) for (const n of namedGrantsIn(t.then.effects)) named.push({ source: t.label, kind: 'classFeature', power: n });
    for (const g of named) {
      const gap = namedGrantGap(powers, g.power, g.except ?? null);
      if (gap) lines.push({ source: g.source, kind: g.kind, text: `use ${g.power} at another action`, verdict: 'noted', via: 'engine', family: 'resource.actionEconomy', note: `${g.source}: ${gap}` });
    }
  }
  // pass69 team GAP-1: a class feature that the compendium ALSO ships as a granted power (Combat Challenge,
  // and its kin) arrives twice — once as the feature's own compiled triggers, precisely filtered by the
  // override entry, and once as a trigger the power card's own prose produced. The two answer the same event,
  // and the power-level one fires first: on Combat Challenge it spent the Fighter's one immediate action of the
  // round and did nothing, so a marked enemy shifting away was never punished. The feature's triggers are the
  // ones with the mark filter and the melee basic attack, so a power-level trigger for a feature key the seat
  // already carries is dropped, and the drop is stated on the sheet rather than done in silence.
  {
    const featureKeys = new Set(triggers.map(t => t.feature).filter((x): x is string => !!x));
    for (const power of powers) {
      if (!power.trigger) continue;
      const key = featureKeyOf(power.name);
      if (!featureKeys.has(key)) continue;
      delete power.trigger;
      lines.push({
        source: power.name, kind: 'power', text: power.name, verdict: 'automated', via: 'override',
        note: `${power.name}: the class feature's own triggers answer this card's events (the granted power's duplicate trigger is not seated twice)`,
      });
    }
  }
  // 0.8.353 (B-HYB3): Dread Smite (Hybrid)'s "an additional use of the power if you select it again" — the second-use
  // pick is folded into the first card; and PHB3's hybrid power rule, said on the Start when a saved build breaks it.
  { const kept = foldSecondUseCards(powers, lines); powers.splice(0, powers.length, ...kept); }
  { const l = hybridEncounterRuleLine(buildRecord.selectedPowers as Record<string, { name?: unknown; className?: unknown } | null> | undefined, className); if (l) lines.push(l); }
  // 0.8.330 (review fix B1 — Improved Blood Drinker, Extra Dread Smite, Extra Holy Smite, Improved Disruptive Shot,
  // Improved Combined Attack, Improved Backstab: "You gain one more use of <power> per encounter, but you can still use it
  // only once per turn"): the rewrite lands on a FEATURE's trigger keyed by that name (Power Strike's), and these name a
  // power CARD whose trigger has no feature key — the line said "automated" and the second use was refused. The card's
  // own encounter budget is raised now (and held to once per turn when the sentence says so); a rewrite that lands on
  // nothing on this sheet is a note, not an automated line.
  {
    const lineOf = (r: (typeof triggerRewrites)[number]) => lines.find(l => l.source === r.source && l.verdict === 'automated' && (l.note ?? '').startsWith(`rewrites ${r.target}:`));
    for (const r of triggerRewrites) {
      // 0.8.331 (Improved Tactics): a number added to what a feature grants lands on that feature's trigger or nowhere.
      if (r.addValue && !triggers.some(t => rewriteTargetsKey(t.feature, r.target))) {
        const line = lineOf(r);
        if (line) { line.verdict = 'noted'; line.note = `${r.source}: no ${r.target} feature on this sheet takes the added bonus — add it by hand`; }
        continue;
      }
      if (!r.extraUses) continue;
      if (triggers.some(t => rewriteTargetsKey(t.feature, r.target))) continue;
      const cards = powers.filter(p => featureKeyOf(p.name.replace(/\s*\(hybrid\)\s*$/i, '')) === r.target && p.usage.kind === 'encounter' && !p.usage.pool);
      for (const p of cards) {
        p.usage = { ...p.usage, kind: 'encounter', uses: (p.usage.kind === 'encounter' ? (p.usage.uses ?? 1) : 1) + r.extraUses };
        if (r.oncePerTurn) {
          if (p.trigger) p.trigger = { ...p.trigger, filter: { ...(p.trigger.filter ?? {}), oncePerAnyTurn: true } };
          else p.oncePerTurn = true;
        }
      }
      const line = lineOf(r);
      if (!line) continue;
      if (cards.length) line.note = `${line.note} — on the ${cards[0].name} card`;
      else { line.verdict = 'noted'; line.note = `${r.source}: no ${r.target} card or feature on this sheet takes the extra use — use it by hand`; }
    }
  }
  // 0.8.331 (tkcI0L0puFQabJEx7g7t #7 — Harrowing Swarm Captain): "You can use a power associated with this
  // feat as a ranged power instead of a melee power" while attacking with a bow or a crossbow. The named melee weapon
  // cards become ranged weapon attacks through the bow or crossbow in hand (its range; a ranged attack provokes as one;
  // the printed ability stays). A card NOT on the feat's list is untouched — Unbalancing Attack is a rogue power and not
  // one of Harrowing Swarm's (Warlord's Strike, War of Attrition, Denying Smite, Deadly Inspiration, Rabbits and Wolves,
  // Incite Heroism).
  // 0.8.348 (D-TRAITS): "When you use a short bow, it gains the brutal 2 property …" — on the weapon in either hand it
  // names (a double weapon's secondary end is the off-hand row here). A grant that names no wielded weapon changes nothing.
  // 0.8.351 (O-TRAITS — Bladestorm Technique): a grant gated on what the two hands hold reads them here (at Start, and on
  // every gear change, which rebuilds this setup); the empty hand's grants (Bladed Stalker) go to `unarmedHighCrit` below.
  for (const w of [weapon, offHand]) applyWeaponPropertyGrants(w, weaponPropertyGrants, { weapon, offHand });
  const unarmedHighCrit = weaponPropertyGrants.some(g => g.property === 'highCrit' && g.weapons.includes('unarmed'));
  // 0.8.353 (O-GEAR2): the empty hand's brutal N and reach from the same grants (`unarmedBrutal`, `unarmedReach`).
  const unarmedBrutalN = weaponPropertyGrants.filter(g => g.property === 'brutal' && g.weapons.includes('unarmed')).reduce((m, g) => Math.max(m, g.value ?? 1), 0);
  const unarmedReachN = weaponPropertyGrants.some(g => g.property === 'reach' && g.weapons.includes('unarmed')) ? 2 : 0;
  // 0.8.351 (O-LEADERS, the D-LEADERS leftover — tkcI0L0puFQabJEx7g7t): "as a ranged power INSTEAD OF a melee
  // power" is an option, chosen at use — the melee version stays seated beside the ranged one as "<Name> (melee)", one
  // power between the two (`variantGroup` for a limited card). Before, the card was converted outright and the dagger
  // version could not be used while the crossbow was in hand.
  const meleeKept: PowerDef[] = [];
  for (const rc of rangedConversions) {
    const bow = [weapon, offHand].find(w => !!w?.ranged && (w.groups ?? []).some(g => rc.weaponGroups.includes(g.toLowerCase())));
    for (const p of powers) {
      if (!rc.powers.some(n => n.toLowerCase() === p.name.toLowerCase().replace(/\s*\(hybrid\)\s*$/, ''))) continue;
      if (p.area.kind !== 'melee' || !p.attack?.weapon) continue;
      if (!bow?.ranged) {
        lines.push({ source: rc.source, kind: 'feat', text: `${p.name}: ranged with a ${rc.weaponGroups.join(' or ')}`, verdict: 'noted', via: 'grammar', note: `${rc.source}: no ${rc.weaponGroups.join(' or ')} in hand — ${p.name} stays a melee power` });
        continue;
      }
      const melee = meleeOptionOf(p);
      if (melee) meleeKept.push(melee);
      p.area = { kind: 'ranged', range: bow.ranged.normal, ...(bow.ranged.long ? { long: bow.ranged.long } : {}), weapon: true };
      p.attack = { ...p.attack, kind: 'ranged' };
      // 0.8.332 (tkcI0L0puFQabJEx7g7t — Harrowing Swarm Stalker: "and you can attack using a crossbow instead
      // of a light blade"): the card's "You must be wielding a light blade" is the melee version's; through the crossbow
      // that requirement is waived (the rest of the Requirement line, if any, stands).
      let waived = false;
      if (rc.insteadOf && p.requires) {
        const what = wieldingWordOf(rc.insteadOf.of);
        if (what) { const rest = withoutWielding(p.requires, what); waived = rest !== p.requires; if (rest) p.requires = rest; else delete p.requires; }
      }
      lines.push({ source: rc.source, kind: 'feat', text: `${p.name}: ranged through the ${bow.name}`, verdict: 'automated', via: 'grammar', note: `${rc.source}: ${p.name} is a ranged weapon attack (range ${bow.ranged.normal}/${bow.ranged.long ?? bow.ranged.normal})${waived ? `; the ${rc.insteadOf!.of} it asks for is not needed with the ${rc.insteadOf!.weapon}` : ''}${melee ? `; the melee version is seated too, as "${melee.name}"` : ''}` });
    }
  }
  powers.push(...meleeKept);
  applyPowerActionChanges(powers, powerActionChanges, lines);
  // 0.8.369 (zscinBIK): a weapon a feature lets stand in meets the power's wielding requirement (Versatile Duelist's
  // broadsword for a rogue power's "You must be wielding a light blade" — refused at the table and in the delve before),
  // and Sneak Attack is dealt with it where the feature says so. Read from the features' own sentences; a sentence of
  // that shape the reader could not read is said here rather than dropped.
  if (standInReading.standIns.length) {
    const mainW = weapon && !weapon.shield ? weapon : null;
    const heldStandsIn = (s: WeaponStandIn): boolean => !!mainW && isStandInWeapon(s, { name: mainW.name, groups: mainW.groups, twoHanded: !!mainW.twoHanded }) === true;
    const kindWord = (p: PowerDef): string => {
      const k = p.attack?.kind ?? p.area.kind;
      return /^close/i.test(k) ? 'close' : /^area|^wall/i.test(k) ? 'area' : k;
    };
    const opened = new Map<string, string[]>();
    for (const p of powers) {
      if (!p.requires) continue;
      const r = withWeaponStandIns(p.requires, standInReading.standIns, { className: p.className ?? null, attackType: kindWord(p) }, heldStandsIn);
      if (r.predicate === p.requires) continue;
      p.requires = r.predicate;
      for (const src of r.via) {
        opened.set(src, [...(opened.get(src) ?? []), p.id]);
        lines.push({ source: src, kind: 'feat', text: `${p.name}: with the ${mainW!.name}`, verdict: 'automated', via: 'grammar', note: `${src}: the ${mainW!.name} in hand meets ${p.name}'s Requirement (${p.requirement ?? 'its wielding requirement'})` });
      }
    }
    const sneakVia = addSneakAttackStandIns(triggers, standInReading.standIns, [weapon, offHand], opened);
    for (const src of sneakVia) lines.push({ source: src, kind: 'feat', text: `${src}: Sneak Attack`, verdict: 'automated', via: 'grammar', note: `${src}: Sneak Attack is dealt with the weapons it names (one die fewer where it says so)` });
  }
  for (const u of standInReading.unread) {
    lines.push({ source: u.split(':')[0], kind: 'feat', text: u, verdict: 'noted', via: 'grammar', note: 'a weapon stand-in sentence the reader could not read — the requirement and Sneak Attack treat this weapon by its own groups; apply it by hand' });
  }
  // 0.8.317 (E1 fix round): the rider's source text rides along, so a manifestation's damage type is read off the
  // feat's own benefit line (Shocking Flame's "an extra 2 fire damage or an extra 2 lightning damage, respectively").
  // The stat bucket names its source with the element kind ("Shocking Flame (Feat)"); the feature list does not.
  const bareSource = (s: string): string => s.replace(/\s*\((?:feat|item|power|class feature|racial trait|theme|paragon path|epic destiny)\)\s*$/i, '').trim().toLowerCase();
  // 0.8.351 (B-HYB2 — OWED-1105 item 26): the striker tier damage the data writes as once-per-turn channels on the tier
  // element (Attack Finesse's "+1d8 once per turn" for the Executioner and the Hybrid Executioner), seated as hit
  // triggers sharing one receipt per label. The feature's own sentence and the tier element's empty card were NOTED
  // (the hybrid's even read "builder side"); they are what these triggers do now.
  applyTurnDamageChannels(sources.turnDamageChannels ?? [], triggers, lines);
  applyPoisonLines(sources.poison ?? null, lines);
  const stampedRiderModifiers = ridersToModifiers(stamp?.attackRiders, {
    sourceText: src => sources.features.find(f => bareSource(f.name) === bareSource(src))?.text ?? null,
  });
  for (const modifier of stampedRiderModifiers) {
    // pass69 review: the DAMAGE half of the same id space was never matched, so a baked damage rider's manual
    // toggle could still be paid a second time on the power it was baked into.
    const match = /^rider:(\d+):(attack|damage)$/.exec(modifier.id ?? '');
    const bakedFor = match
      ? (bakedManualRiderPowers.get(Number(match[1])) ?? bakedManualRiderSources.get(`${modifier.source}|${match[2]}`))
      : undefined;
    if (!bakedFor?.size) continue;
    modifier.predicate = {
      kind: 'and',
      all: [modifier.predicate, { kind: 'not', p: { kind: 'keyword', any: [...bakedFor] } }],
    };
  }
  // 0.8.330 (lane pn-damage-interrupts, owed by pn-sheet-lines — Rogue Weapon Talent's "+1 bonus to weapon attack rolls
  // with daggers"): a stamped rider whose bonus a compiled feature ALSO claims under the same stacking key
  // (`rider:<source>`, the same roll) is that feature's own bonus, and the compiled reading carries the printed scope
  // (the wielded weapon's name). The stamp resolved the dagger at save time and restores as "any weapon attack", so a
  // rogue saved with a dagger who swapped to a short sword in the delve kept the +1. The compiled reading stands; the
  // sheet's baked copy of the rider is still given back per power above (`runtimeRestored` does not change).
  // 0.8.330 (review fix A4): the claim compares the feature's BARE name — a hybrid's stamp names its rider "Rogue Weapon
  // Talent (Hybrid)" (and an older stamp may carry the element kind, "(Class Feature)"), while the compiled feature's key
  // is "rider:Rogue Weapon Talent"; compared whole, the hybrid rogue's +1 was seated twice (+2 with a dagger, +1 with any
  // other weapon).
  const claimKey = (m: Modifier): string => `${bareSource(String(m.stackingKey ?? '').replace(/^rider:/, '')).replace(/\s*\(hybrid\)\s*$/i, '').trim()}|${m.applies}`;
  const claimedRiders = new Set(modifiers.filter(m => m.stackingKey?.startsWith('rider:')).map(claimKey));
  // 0.8.353 (T-FIGHTER15 — a user's Kensei Focus Glaive): a feature's "of your choice" toggle whose chosen variant the stamp
  // carries ("Kensei Focus" → "Kensei Focus Glaive", scoped to the glaive in hand) is that variant's bonus — the toggle goes.
  {
    const restored = stampedRiderModifiers.filter(m => !claimedRiders.has(claimKey(m)));
    const { kept, dropped } = dropChoiceModsClaimedByVariant(modifiers, restored);
    if (dropped.length) modifiers.splice(0, modifiers.length, ...kept);
  }
  modifiers.push(...stampedRiderModifiers.filter(m => !claimedRiders.has(claimKey(m))));

  const trained = stamp?.trainedSkills ?? n?.trainedSkills ?? [];
  const skills = skillTotals(stamp, abilities, level, trained);
  const maxHp = stamp?.maxHp ?? 20 + 5 * level;
  const surges = stamp?.surgesPerDay ?? 7;
  const surgeValue = stamp?.surgeValue ?? Math.floor(maxHp / 4);
  const d = stamp?.defenses;
  const defenses: Record<DefenseKey, number> = d
    ? { ac: d.ac, fort: d.fortitude, ref: d.reflex, will: d.will }
    : { ac: 10 + Math.floor(level / 2) + mod(abilities.dex), fort: 10 + Math.floor(level / 2) + Math.max(mod(abilities.str), mod(abilities.con)), ref: 10 + Math.floor(level / 2) + Math.max(mod(abilities.dex), mod(abilities.int)), will: 10 + Math.floor(level / 2) + Math.max(mod(abilities.wis), mod(abilities.cha)) };
  if (!d) warnings.push('no defenses stamped — estimated from abilities (re-save the character in the builder)');
  const beastFormDefenses: Record<DefenseKey, number> | null = stamp?.beastFormDefenses
    ? {
        ac: stamp.beastFormDefenses.ac,
        fort: stamp.beastFormDefenses.fortitude,
        ref: stamp.beastFormDefenses.reflex,
        will: stamp.beastFormDefenses.will,
      }
    : null;
  // Feat/item attack riders (Bow Expertise, Weapon Focus…) reach the engine
  // only through the stamp; a save from before 0.8.233 has no such key at
  // all. A user's ranger rolled +10 where the sheet said +11 (2026-09-02). The
  // feat text itself is compiled above, so the bonus is at least a NOTED
  // line until Phase 2's modifier grammar reads it from the build.
  const featCount = ((build as { selectedFeatIds?: unknown[] }).selectedFeatIds?.length ?? (build as { selectedFeats?: unknown[] }).selectedFeats?.length ?? 0);
  // What a re-save would actually change, named. The saved `cachedStats` is
  // what the sheet and the party panel read without running the engine; this
  // seat derived its own. Measured across 916 community saves, 289 (31.6%)
  // differ on at least one number and nothing ever said which — "re-save"
  // alone tells a player nothing about what they are re-saving for.
  const drift = describeDrift(stampDrift(char.cachedStats, stamp));
  if (stamp && stamp.attackRiders === undefined && featCount > 0) {
    warnings.push(`feat attack bonuses are missing from the saved stamp of this character (saved before September 1) — re-save it in the builder so the delve rolls what the sheet shows${drift ? ` (a re-save also moves ${drift})` : ''}`);
  } else if (drift) {
    warnings.push(`the numbers saved on this character are not the ones this delve derived — the delve plays the derived ones; re-save in the builder so the sheet agrees: ${drift}`);
  }
  const dedupe = (xs: Array<{ type: string; value: number }>) => {
    const best = new Map<string, number>();
    for (const x of xs) best.set(x.type, Math.max(best.get(x.type) ?? 0, x.value));
    return [...best.entries()].map(([type, value]) => ({ type, value }));
  };
  // 0.8.330: an attack-scoped resistance keeps its scope (keyed apart from the unscoped one of the same type).
  const resistOut: StandingResist[] = bestStandingResists(resist);
  const vulnerableOut = dedupe(vulnerable);
  // S4 (resource.powerPoints): the pool the augments spend from. The build's own psionic state wins where
  // it carries one; otherwise the PHB3 table by level, and only for a build that HAS an augmentable power.
  const stampedPoints = typeof stamp?.powerPoints === 'number' ? stamp.powerPoints : null;
  const augmentable = powers.some(p => (p.usage.kind === 'atWill' || p.usage.kind === 'encounter' || p.usage.kind === 'daily') && p.usage.pool === 'pp');
  const powerPoints = stampedPoints ?? (augmentable ? powerPointsByLevel(level) : 0);

  // 0.8.348 D-RUNS: a feature that grants a power and narrows its uses — the hybrid healers'
  // "The power functions as normal, except that you can use it only once per encounter" — wins over the card's own
  // "twice per encounter" (shared/combat/grantedPowerLimits.ts).
  for (const f of sources.features) {
    const lim = grantedPowerLimit(f.text);
    if (!lim) continue;
    const hit = powers.filter(p => p.name.toLowerCase().replace(/\s*\(hybrid\)\s*$/, '').trim() === lim.power);
    if (!hit.length) continue;
    // 0.8.351 (O-LEADERS, the uses-per-encounter audit): a feat's "one additional time per encounter" (Fight On) adds to the
    // feature's own limit, not to the card's printed count the limit replaced.
    const extra = lim.per === 'encounter' ? triggerRewrites.filter(r => r.extraUses && r.target === featureKeyOf(lim.power)).reduce((n, r) => n + (r.extraUses ?? 0), 0) : 0;
    const uses = lim.uses + extra;
    for (const p of hit) {
      const pool = 'pool' in p.usage && p.usage.pool ? { pool: p.usage.pool } : {};
      p.usage = (lim.per === 'day'
        ? { kind: 'daily', ...(uses > 1 ? { uses } : {}), ...pool }
        : { kind: 'encounter', ...(uses > 1 ? { uses } : {}), ...pool }) as PowerDef['usage'];
    }
    lines.push({ source: f.name, kind: f.kind, text: f.text ?? f.name, verdict: 'automated', via: 'grammar',
      note: `${hit[0].name}: ${lim.uses === 1 ? 'once' : `${lim.uses} times`} per ${lim.per} — this feature's own limit, not the card's count${extra ? ` (+${extra} from a feat: ${uses})` : ''}` });
  }

  // 0.8.351 (O-LEADERS, Dark Menace (Hybrid): "a paladin class or paragon path weapon attack"): the path's class word on a
  // trigger becomes the class names of this character's own paragon path powers (their compendium Class is the path).
  {
    const pathClasses = [...new Set(powers.filter(p => /^ID_FMP_PARAGON_PATH/i.test(details.get(p.id)?.fields?.['Class'] ?? '') && p.className).map(p => p.className!.toLowerCase()))];
    if (bindParagonPathClass(triggers, pathClasses) && !pathClasses.length) warnings.push('a feature names "paragon path" attacks, and no paragon path power is seated — only its class attacks count');
    // 0.8.363 (E, 95lkHNlq): "your fighter paragon path powers" — only a path whose prerequisite names the class.
    bindClassParagonPath(triggers, pathClasses, sources.paragonPath?.prereqs);
  }

  const setup: PcSetup = {
    kind: 'pc',
    id: seat.id,
    name: char.name,
    side: 'party',
    controller: seat.controller,
    pos: { ...seat.pos },
    roomId: seat.roomId ?? null,
    characterId: seat.characterId,
    level,
    role: classRoleOf(className) ?? 'striker',
    className,
    size: creatureSize(stamp?.size)??sources.size??'medium',
    maxHp,
    surges,
    surgeValue,
    speed: stamp?.speed ?? 6,
    ...(traits.length ? { traits } : {}),
    // 0.8.353 (O-ITEMS2, plan decision 11): low-light vision or darkvision from the race.
    ...(sources.vision ? { vision: sources.vision } : {}),
    ...(Object.keys(featureSpeeds).length ? { speeds: Object.fromEntries(Object.entries(featureSpeeds).map(([k, v]) => [k, v === 'speed' ? (stamp?.speed ?? 6) : v])) as PcSetup['speeds'] } : {}),
    abilities,
    defenses,
    // 0.8.318: the builder derived these from this loadout, Defensive weapon included; the engine does not add it again.
    ...(d ? { defensesIncludeLoadout: true } : {}),
    ...(beastFormDefenses ? { beastFormDefenses } : {}),
    saveBonus: stamp?.savingThrowBonus ?? 0,
    initiativeBonus: seatInitiative(stamp, modifiers, Math.floor(level / 2) + mod(abilities.dex)),
    skills,
    // 0.8.351 (O-FLIGHT): the training "Trained only" checks read (Acrobatics against a fall).
    ...(trained.length ? { trainedSkills: trained.map(String) } : {}),
    perception: skills.Perception,
    ...(immune.length ? { immune: [...new Set(immune)] } : {}),
    ...(resistOut.length ? { resist: resistOut } : {}),
    ...(vulnerableOut.length ? { vulnerable: vulnerableOut } : {}),
    ...(regeneration ? { regeneration } : {}),
    actionPoints: 1,
    // 0.8.348 (D-WEAPONS — Symbol of Divine Reach): a divine implement power through the symbol reaches farther.
    // Totemic Spear: a "Melee spirit" card reaches 2 from the spirit companion while the spear is in hand.
    // 0.8.351 (O-WEAPONS): the printed range rides the card (`heldAreaBase`), so a mid-fight swap re-derives it.
    // 0.8.351 (O-WEAPONS): a Start-time "(melee, <off-hand>)" sibling the main card's own melee half already covers is
    // not seated twice (engine/offHandMeleeHalf.ts `withoutCoveredMeleeSiblings`).
    powers: withoutCoveredMeleeSiblings(powers, { weapon, offHand, passives: { features: featureFlags } as never }).map(p => withSpiritReach(withImplementRange(stampHeldAreaBase(p, featureFlags), [implement?.name, implement?.enchantmentName], featureFlags),
      [weapon?.name, weapon?.enchantmentName, offHand?.name, offHand?.enchantmentName, implement?.name, implement?.enchantmentName], featureFlags)),
    ...(triggers.length ? { triggers } : {}),
    ...(featureFlags.length ? { features: featureFlags } : {}),
    ...(basicStandIns.length ? { basicStandIns } : {}),
    ...(noProvokeAttacks.length ? { noProvokeAttacks } : {}),
    ...(forcedMoveProne.length ? { forcedMoveProne } : {}),
    ...(modifiers.length ? { modifiers } : {}),
    ...(auras.length ? { auras } : {}),
    ...(companions.length ? { companions } : {}),
    ...(consumables.length ? { consumables } : {}),
    ...(companionAuras.length ? { companionAuras } : {}),
    ...(companionModifiers.length ? { companionModifiers } : {}),
    // 0.8.348 (D-WEAPONS — Crossbow Savant): the build's weapon flags (a crossbow's range, load minor read as load free).
    weapon: applyWeaponFeatureFlags(weapon, featureFlags),
    offHand: applyWeaponFeatureFlags(offHand, featureFlags),
    implement,
    // 0.8.318: what a [W] rolls while the main hand is empty — at Start or after a swap (the engine's own guess is 1d8).
    unarmedDie: handEmpty?.dice ?? ((n?.equipment ?? []).some(e => MONK_STRIKE_RE.test(e.name)) ? (weaponCards.itemDice[MONK_UNARMED_STRIKE.name] ?? MONK_UNARMED_STRIKE.dice) : (stamp?.unarmedDie || UNARMED_DIE)),
    ...(unarmedHighCrit ? { unarmedHighCrit: true } : {}),
    ...(unarmedBrutalN ? { unarmedBrutal: unarmedBrutalN } : {}),
    ...(unarmedReachN ? { unarmedReach: unarmedReachN } : {}),
    // 0.8.353 (O-GEAR2): the grants themselves, which the engine reads again on every hands change (Bladestorm's high crit).
    ...(weaponPropertyGrants.length ? { weaponGrants: weaponPropertyGrants.map(g => ({ ...g })) } : {}),
    ...(stamp?.proficiencies !== undefined ? { implementResolved: true } : {}),
    ...(powerPoints > 0 ? { powerPoints } : {}),
    ...(secondWindAction ? { secondWindAction } : {}),
    ...(armorCategory ? { armorCategory } : {}),
    ...(armorType ? { armorType } : {}),
    ...(shield ? { shield } : {}),
    // 0.8.353 (O-REROLL-C — Bowstring of Accuracy's "drow or eladrin ally"): the race, for an ally's race test.
    ...(sources.raceName ? { race: sources.raceName.toLowerCase() } : {}),
  };
  const notAutomated = lines.filter(l => l.verdict === 'noted').map(l => ({ power: l.source, text: l.note ?? l.text, family: l.family ?? 'unclassified' }));
  return { setup, lines, notAutomated, warnings, tally: tallyLines(lines) };
}

/** The Start summary, grouped by verdict, as log lines ("what the delve does
 *  with your sheet"). Automated lines are counted, not listed; controls, the
 *  residual (with its rule) and every noted line are listed with the family. */
export function sheetSummaryLines(name: string, r: HeroBuildResult): string[] {
  const t = r.tally;
  const out: string[] = [];
  out.push(`${name}'s sheet — ${t.automated} automated · ${t.manual} manual control${t.manual === 1 ? '' : 's'} · ${t.noPlayEffect} no play effect · ${t.noted} noted`);
  const byVerdict = (v: LineVerdict) => r.lines.filter(l => l.verdict === v);
  // pass69: a line whose text ALREADY names its source (every companion note does,
  // so the run log's bare-text reader keeps the creature's name) must not be
  // printed with the source a second time — the live delve log read
  // "Bear Companion: Bear Companion: Senses: Low-light vision".
  const body = (l: SheetLine, cap: number): string => {
    const t = (l.note ?? l.text);
    return (t.startsWith(`${l.source}: `) ? t.slice(l.source.length + 2) : t).slice(0, cap);
  };
  for (const l of byVerdict('manual')) out.push(`  control · ${l.source}: ${body(l, 400)}`);
  for (const l of byVerdict('noPlayEffect')) out.push(`  no play effect (rule ${l.rule ?? '?'}) · ${l.source}: ${body(l, 140)}`);
  for (const l of byVerdict('noted')) out.push(`  noted [${l.family ?? 'unclassified'}] · ${l.source}: ${body(l, 160)}`);
  return out;
}
