/**
 * 4e Encounter Engine — feature compiler (Update 1, Phase 0).
 *
 *   compileFeature(feature, ctx) → { verdict, lines, triggers, modifiers, … }
 *
 * ONE compiler for every non-power element a sheet carries: class features,
 * racial traits, theme, paragon-path and epic-destiny features, feats and
 * magic-item properties. The description is split into sentences and every
 * sentence gets a VERDICT:
 *
 *   automated     the grammar compiled it (a trigger with its effects, a
 *                 resistance) or the builder's rule nodes already stamp it
 *                 (stat adds, grants, choices, tier scaling, key abilities)
 *   manual        an override compiled it to an explicit player control
 *   noPlayEffect  the sentence is in a family the residual policy classifies
 *                 as having no play effect in a delve (UPDATE-1-PLAN Part 6),
 *                 with the rule number
 *   noted         fail loud: the Start summary tells the player, and the
 *                 concept family says which phase owes it
 *
 * The override table (`featureOverrides.ts`) is consulted first and only for
 * prose the grammar cannot express; every entry states its reason. Silence
 * is the failure this compiler exists to end: an element that reaches it
 * always leaves with a verdict per line.
 *
 * Trigger-shaped sentences go through `parseTriggerText` (the monster
 * compiler's trigger grammar) and their body through `parseEffectText` with
 * `who: 'trait'`. A sentence with no trigger that compiles only to a
 * resistance lands on the combatant; anything else without an event to hang
 * on is a note (the engine has no slot to apply an effect "always" yet — the
 * permanent scoped modifier is Phase 2's first row).
 */

import { critProneProvokes1106 } from './readers/provokesWhen-1106.js';
import { budgetHeadComma, implementRangeFlag, isDivineReachExample, spiritReachFlag, weaponFeatureFlags } from './weaponFeatureRules.js';
import { retypeHalfFlag } from './engine/damageRetype.js';
import type {
  AbilityKey, AuraDef, BasicStandIn, Effect, ForcedMoveProne, Modifier, NoProvokeAttack, PowerDef, Predicate, TraitKey, TriggerDef,
} from './types.js';
import {
  parseEffectText, applyLevelScaling, applyScalingSentences, resolveBonusEquals, parseStandingModifier, carriedScopeFrom,
  predicateFrom, scopePredicate, isTimingNoop, durationFrom, parseStandingTrait, retaliationAsHead, extraDamageTailAsHead, addAbilityToDamageAsHit, onAttackerOnly, aimAtAttacker, type StandingModifiers,
} from './effectText.js';
import type { DurationShorthand } from './types.js';
import { parseTriggerText } from './compileMonster.js';
import { attackDefensesInHead, bindOwnItemWeapon } from './triggerText.js';
import { keywordAttackRider } from './readers/attackRider-1110.js';
import { attackOccasionScope } from './readers/attackOccasion-1111.js';
import { insteadCondition } from './readers/useWeapon-1112.js';
import { isRattlingOnMissBody } from './readers/keywordFamily-1112.js';
import { isRattlingKeywordBody, rattlingEffect } from './keywordRules.js';
import { addGrantedTempHp, leaderWholeFeature, joinMarkDuration, markParagonPathClass, namesParagonPathAttack } from './leaderGrammar1105.js';
import { fixLeaderFeature1106, leaderWholeFeature1106 } from './leaderGrammar1106.js';
import { apAttackAnswersOnce, countedSaveAura, lendHealthFlag, rebindApAllyMovers, sharedHealingTrigger, stripApCaQualifier, unreadGrantedNouns } from './leaderReaders.js';
import { substituteAbilityCounts, changesRoll, ROLL_DRAWBACK } from './compilePcPower.js';
import { featureByName, FEAT_REWRITES } from './featureOverrides.js';
import { beastFormAdvantageDamage, conditionSwapSentence, consciousDyingExtensionSentence, consciousWhileDyingSentence, onceImmediatelyAfterAsWhen, powerActionSentence, type PowerActionChange, startTurnConditionSaveSentence, whileDyingConditionSentence, chargeTeleportSentence, ownerStateGate, temporaryHitPointTiers, weaponDieSentence, weaponPropertyGrantSentence, type WeaponPropertyGrant } from './traitSentences.js';
import { selfJudgedPredicate } from './modifiers.js';
import { FAMILIES, familyOf, isNoPlayEffect, residualFamilyOf, hasCombatCriticalRange, RESIDUAL_RULE, type ResidualRule } from './families.js';
import { rescueJudgeableManual } from './dGrammarFeature.js';
import { readRerollFeature } from './rerollGrantText.js';
import { readRerollPartialFeature } from './rerollPartialText.js';
import { oTraitSentence } from './oTraitSentences.js';
import { designatedPowerFollowUp, type DesignatedUse } from './readers/designated-power-1105.js';
import { rescueHandSwitch1105, rescuedUnconditional } from './oGrammarBFeature.js';
import { saveBonusRewrites, joinBonusesLast, alliesWithFeatSentence, rescueStandingE } from './oGrammarEFeature.js';
import { stabilizeSurgeTrigger } from './oGrammarB.js';
import { usedPowerCombatAdvantage } from './usedPowerStanding.js';
import { guarded, notBehind, SPLIT_SENTENCES_NOT_ABBREVIATION_CAP_CLOSEQUOTE } from '../rules/lookbehindFree.js';
import { defenseBoostFlag } from './defenseBoostFlags1129.js';

/** 0.8.351 (O-OPS-B): `/(?<!\bof )\byou (?:can|may) spend … healing surge\b/i` without the lookbehind (Safari 16.0–16.3). */
const OWN_OPTIONAL_SURGE = guarded(/\byou (?:can|may) spend (?:a|one|an additional|an extra|one additional|one extra) healing surge\b/i, notBehind(/\bof $/i, 4));

/** S2b: a trigger HEAD that is itself a residual moment — the rest ("After an extended rest", "At the end of a
 *  short rest"), the builder's table ("When you take this feat", "When you select this option", "Each time you gain
 *  a level", "If that implement is also a weapon"), the town ("Whenever you are in a village"). Only these exact
 *  shapes: the residual families' broad tokens ("at-will attack power", "per day") must never claim a head that
 *  names an in-play event ("When you spend an action point to use an at-will attack power…"). */
const RESIDUAL_HEADS: Array<[RegExp, 'none.outOfCombat' | 'none.builderSide']> = [
  [/^(?:after|at the (?:start|end) of|when you (?:take|finish|complete)|whenever you (?:take|finish|complete)|after you (?:take|finish|complete)|during|following) (?:an? |each |the |every |your |any )?(?:short (?:or|and) (?:an )?extended |short |extended )rests?\b/i, 'none.outOfCombat'],
  [/^(?:when(?:ever)?|while|if) you are (?:in|within) (?:a|an|the) (?:village|town|city|settlement|tavern|inn)\b/i, 'none.outOfCombat'],
  [/^(?:when|whenever|if|after|each time) you (?:perform|complete|use|cast|master|learn) (?:a |the |this )?ritual/i, 'none.outOfCombat'],
  [/^when you (?:take|select|choose|gain|acquire) this (?:feat|feature|option|path|destiny|theme|benefit)\b/i, 'none.builderSide'],
  [/^when you select this option\b/i, 'none.builderSide'],
  [/^(?:each time|every time|whenever|when) you (?:gain|reach|attain) (?:a (?:new )?level|\d+(?:st|nd|rd|th) level)\b/i, 'none.builderSide'],
  [/^if (?:that|the|your) implement is also a weapon\b/i, 'none.builderSide'],
  [/^when (?:choosing|retraining|you retrain)\b/i, 'none.builderSide'],
];
function noPlayEffectHeadFamily(head: string): string | null {
  for (const [re, key] of RESIDUAL_HEADS) if (re.test(head.trim())) return key;
  return null;
}

/** S2b: the comma that ends a trigger head, skipping the commas of a list inside it ("Whenever an enemy pulls,
 *  pushes, or slides you, you can shift…"; "When you become slowed, immobilized, or restrained, …"). */
function headComma(text: string, from: number): number {
  let i = text.indexOf(',', from);
  while (i > 0) {
    const rest = text.slice(i + 1);
    if (!/^\s*(?:[a-z][a-z' -]*?,\s*)*(?:or|and)\s+[a-z]/i.test(rest)) return i;
    i = text.indexOf(',', i + 1);
  }
  return i;
}

export type FeatureKind =
  | 'classFeature' | 'hybridFeature' | 'racialTrait' | 'themeFeature' | 'pathFeature'
  | 'destinyFeature' | 'featFeature' | 'feat' | 'itemProperty' | 'unattributed';

export type LineVerdict = 'automated' | 'manual' | 'noPlayEffect' | 'noted';

/** Who spoke the verdict: the grammar, the builder's stamp, an override entry,
 *  the residual policy, the engine (a critical line, a weapon property), or
 *  the stamp's own numbers (an enhancement bonus). */
export type LineVia = 'grammar' | 'builder' | 'override' | 'residual' | 'engine' | 'stamp';

/** One line of a seat's sheet with its verdict — what the Start summary shows
 *  and what the telemetry counts. */
export interface SheetLine {
  /** The element the line belongs to (the feature, item or power name). */
  source: string;
  kind: FeatureKind | 'power' | 'itemPower' | 'weapon' | 'armor' | 'synthesized';
  text: string;
  verdict: LineVerdict;
  via: LineVia;
  /** Concept family (families.ts) for anything not automated. */
  family?: string;
  /** Residual rule number when the verdict is noPlayEffect. */
  rule?: ResidualRule;
  /** What the compiler said about it (the note text when noted; the reason for an override). */
  note?: string;
}

export interface FeatureInput {
  id: string;
  name: string;
  kind: FeatureKind;
  /** The entry's description (the prose the compendium prints). */
  text: string | null | undefined;
  /** The entry ships rule nodes (statadd / grant / select / modify…): builder-shaped
   *  sentences are then the stamp's, not the delve's. */
  hasBuilderRules?: boolean;
  /** 0.8.295: a Greater Style feat's "Associated Powers" field — the cards its stand-in sentence is about. */
  associatedPowers?: string[];
  /** SC1: the rule nodes' tags ('grant', 'select', 'statadd', 'modify', 'textstring'…). An element whose nodes
   *  are ONLY grants and selects is, by the compendium's own structure, a carrier: what it does is on the sheet as
   *  the element it grants or the option chosen, and its text is that grant's prose. */
  builderRuleTags?: string[];
  level?: number | null;
  owner?: string | null;
  /** pass69 (epic delve GAP-1): the CHOICE the build recorded for this element — the weapon group of Weapon
   *  Expertise, the implement type of Implement Expertise, and every feat of that shape. The sentence cannot name
   *  it ("…with a weapon from THAT GROUP"), so without it the scope grammar leaves an unsatisfiable `manual` leaf
   *  and the bonus never reaches a roll. `heroSetup` fills it from the build's `resolvedChoices`. */
  choice?: string | null;
}

export interface FeatureCompileCtx {
  level: number;
  abilities: Record<AbilityKey, number>;
  /** Lowercase class name; enables the override table's `restrictTo` guard. */
  className?: string | null;
  weaponGroups?: string[];
  hasShield?: boolean;
  /** SC2: the feats the sheet carries, lowercase (the override table's `FEAT_REWRITES`). */
  featNames?: string[];
  /** 0.8.341: every feature the sheet carries (class and path features, traits, feats), lowercase — for a sentence that
   *  re-values another when the sheet has it ("If you have the Tactical Presence class feature, the bonus equals your
   *  Intelligence modifier" — Battle Inspiration; `applyFeatureConditionals`). */
  featureNames?: string[];
  /** S2a (I4): the armor worn and the shield carried, for the override table's armor guards. */
  armorCategory?: string | null;
  armorType?: 'light' | 'heavy' | 'none' | null;
  shield?: 'light' | 'heavy' | null;
  /** pass69 (epic delve GAP-1): the implement types the sheet carries, lowercase ("staff", "orb", "wand", "rod",
   *  "holy symbol", "totem") — the fallback for a chosen-implement-type scope on a build that recorded no choice,
   *  as `weaponGroups` (the wielded weapon's groups) already is for a chosen-weapon-group scope. */
  implementTypes?: string[];
  /** pass69 synergy GAP-4/5: the trigger rewrites this sheet's OTHER features print — Backstabber's d8 Sneak
   *  Attack dice, Brutal Scoundrel's Strength on that damage, Lethal Hunter's d8 quarry dice. Read once from
   *  every feature's printed text (`triggerRewritesFrom`) and applied to whichever compiled trigger carries the
   *  key the sentence named, so the machinery is not one feat's. */
  triggerRewrites?: TriggerRewrite[];
}

export interface CompiledFeature {
  id: string;
  name: string;
  kind: FeatureKind;
  verdict: LineVerdict;
  via: 'override' | 'grammar' | 'builder' | 'empty';
  lines: SheetLine[];
  /** Every noted line's note (the audit's and the NotAutomated event's text). */
  notAutomated: string[];
  triggers: TriggerDef[];
  modifiers: Modifier[];
  features: string[];
  auras: AuraDef[];
  powers: PowerDef[];
  resist: Array<{ type: string; value: number; /** 0.8.331: only while the item of this name is held (`StandingResist.whileHolding`). */ whileHolding?: string;
    /** 0.8.362 (E2): only while this predicate of the holder's own state holds (`StandingResist.predicate`). */ predicate?: Predicate }>;
  vulnerable: Array<{ type: string; value: number }>;
  /** 0.8.295 (schema 64): the feat lets a card stand in for the melee basic attack (`Passives.basicStandIns`). */
  basicStandIns?: BasicStandIn[];
  /** 0.8.331 (Harrowing Swarm Captain): the named powers are used as RANGED weapon powers while a weapon of these groups is
   *  in hand ("as a ranged power instead of a melee power") — applied to the seated cards by the hero setup. */
  /** 0.8.363 (E, Quick Wild Shape): "You can use your <power> power as a free action during your turn" — the named card's
   *  action, rewritten by the hero setup (traitSentences.ts `powerActionSentence`). */
  powerActions?: PowerActionChange[];
  rangedConversions?: Array<{ powers: string[]; weaponGroups: string[]; source: string;
    /** 0.8.332 (Harrowing Swarm Stalker): "you can attack using a crossbow instead of a light blade" — the card's
     *  wielding requirement for `of` is waived while a `weapon` of the conversion's groups is in hand. */
    insteadOf?: { weapon: string; of: string } }>;
  /** 0.8.332 (5q7iSrscb83CUyYVhOXR — Polearm Momentum): "Whenever you use a polearm or a spear attack to push
   *  or slide a target 2 or more squares, you can also knock that target prone at the end of the forced movement"
   *  (`Passives.forcedMoveProne`, read where a forced move ends). */
  forcedMoveProne?: ForcedMoveProne[];
  /** 0.8.348 (D-TRAITS): "When you use a short bow, it gains the brutal 2 property …" — weapon properties the hero setup
   *  stamps on the wielded weapon that matches (`traitSentences.ts weaponPropertyGrantSentence`). */
  weaponPropertyGrants?: WeaponPropertyGrant[];
  /** The feat says a ranged or area attack of a named scope does not provoke — Staff Expertise
   *  (`Passives.noProvokeAttacks`, read by the ranged/area provoke site in attack.ts). */
  noProvokeAttacks?: NoProvokeAttack[];
  /** S3 (heal.secondWind): the feature lowers what second wind costs its owner ("You can use your second
   *  wind as a free action" — Stoneheart Warrior; the dwarf's "as a minor action instead of a standard
   *  action"). Lands on `Passives.secondWindAction`. */
  /** Unconditional self immunities, carried into the shared combat setup. */
  immune?: string[];
  secondWindAction?: 'minor' | 'free';
  /** S5 (move.speedAndModes): a standing mode the feature grants ("You ignore difficult terrain", "You can hover",
   *  "You have phasing") — a trait on the combatant. */
  traits?: TraitKey[];
  /** S5 (move.speedAndModes): a standing speed the feature grants ("You gain a fly speed of 6", "You have a climb
   *  speed equal to your speed" — `'speed'` resolves to the combatant's own speed at setup). */
  speeds?: Partial<Record<'fly' | 'climb' | 'swim' | 'burrow' | 'teleport', number | 'speed'>> & { hover?: boolean };
  /** S6 (stance.regeneration): a standing regeneration the feature grants ("you gain regeneration 2 while you
   *  are bloodied") — `Passives.regeneration`; the largest wins at setup. */
  regeneration?: { amount: number; whileBloodiedOnly?: boolean };
  /** S7 (summon.spiritCompanion): what the feature gives the creatures AROUND the owner's companion — the Companion
   *  Spirit's Spirit Boon ("Any ally adjacent to your spirit companion gains a bonus to damage rolls against
   *  bloodied enemies equal to your Intelligence modifier") as an aura the spirit carries when conjured
   *  (`Passives.companionAuras`). */
  companionAuras?: AuraDef[];
  /** S7: standing modifiers the owner's COMPANION carries ("Your beast companion gains a +2 bonus to saving
   *  throws") — `Passives.companionModifiers`, applied to the owned creature at setup. */
  companionModifiers?: Modifier[];
  /** The override entry that matched, when one did. */
  overrideKey?: string;
}

// ── Sentence shapes ───────────────────────────────────────────────────────

/** Sentences the builder's interpreter resolves at save (the stamp carries them). */
const BUILDER_SHAPED: RegExp[] = [
  /\b(?:gain|gains|have|has|get) (?:a |an )?(?:\+\d+|[a-z]+ )?(?:racial |feat |item |power )?bonus to (?:AC|all defenses|Fortitude|Reflex|Will|initiative|speed|saving throws|(?:[A-Z][a-z]+ )?checks?|hit points|healing surges|Perception|Insight)\b/i,
  // Attack and damage riders: the stamp resolves the feat and item buckets
  // against the equipped wields at save (exportAttackRiders → ridersToModifiers).
  /\b(?:gain|gains|have|has|get) (?:a |an )?\+\d+ (?:[a-z]+ )?bonus to (?:the )?(?:attack rolls|damage rolls)\b/i,
  /^Gain a \+\d+ (?:[a-z]+ )?bonus to (?:attack|damage) rolls\b/i,
  /\b(?:gain|gains) \d+ (?:additional |extra )?hit points\b/i,
  /\b(?:gain|gains|have|has) (?:an? )?(?:additional|extra) healing surge/i,
  /\bspeed (?:is|becomes|increases)\b/i,
  /\b(?:trained in|training in|proficien(?:cy|t) with|languages?|low-light vision|darkvision|size is|you are (?:medium|small|large))\b/i,
  /\byou (?:can use|have|gain|know) (?:the )?[a-z' ]+ (?:as an? (?:at-will|encounter|daily) )?power\b/i,
  /\bchoose one of the following\b|\byou choose\b|\bselect (?:one|a)\b/i,
  // Tier scaling, ability increases, key-ability and option carriers: the builder's rule nodes resolve these at save.
  /\b(?:this |the |these )?(?:additional |extra )?(?:bonus|value|number|damage|hit points|healing surges?|resistance) increases? to\b/i,
  /^add \+?\d+ to your (?:strength|constitution|dexterity|intelligence|wisdom|charisma)\b/i,
  /\byou use [a-z]+ as your key ability\b/i,
  /\bwhen choosing or retraining\b/i,
  /\byou treat (?:the|a|an) [a-z' -]+ as one of your\b/i,
  /\bLevel \d+: \+\d+/i,
  /\bcreate shadow-wrought weapon power creates\b/i,
  // "You add your Dexterity modifier as bonus damage to Sorcerer powers" (an option carrier with statadd rules).
  /\byou add your [a-z]+ modifier as (?:bonus )?damage\b/i,
  // S8b: a paragon or epic upgrade of a class feature's number — "The bonus to weapon damage rolls granted by your
  // Heroic Slayer class feature increases to 5 + your Dexterity modifier" (Paragon Slayer, Improved Finesse, Epic
  // Weapon Mastery, Dragon Soul Resistance): the rule nodes restate the feature's statadd at the new value.
  /^the (?:bonus|penalty|resistance|number|value|damage|extra damage) (?:to [a-z ]+ )?(?:granted|provided|given) by your [a-z' ]+ (?:class feature|feature|feat|power) (?:increases?|improves?) (?:to|by)\b/i,
  // SC1 (the seated ranking — the dwarf's Encumbered Speed, the dragonborn's Draconic Heritage, Battlewise, Agile
  // Superiority, the Bonus Feat racial trait): a stat the stamp already carries, restated in prose — the speed the
  // armor would have reduced ("Speed, Armor, 0"), the surge value ("Healing Surge Value + Con"), an ability swapped
  // into a check or a feature ("+Wisdom modifier" to Initiative; "Combat Superiority = Dexterity modifier"), a feat
  // slot the builder's select node granted.
  /\byou move at your normal speed even when\b/i,
  /\bhealing surge value is equal to\b/i,
  /\bsubstitute your [a-z]+ modifier for your [a-z]+ modifier\b/i,
  /\bis equal to your [a-z]+ modifier instead of your [a-z]+ modifier\b/i,
  /^you gain (?:a|an|one|two) (?:bonus |additional |extra )?feats?\b/i,
  /\bmust meet (?:the|its|that|a) (?:feat's |power's |its )?prerequisites?\b/i,
];

/**
 * 0.8.330 (Thirst for Battle, three Barbarian seatings; Durable, Devoted Paladin, Mul's Stamina, Unnatural Stamina,
 * Dwarven Durability, the vampire's Enduring Reserves — 8 elements): "your number of healing surges increases by one",
 * "Increase your number of healing surges by two". Each of these ships a "+N Healing Surges" statadd that the builder
 * folds into the stamp's `surgesPerDay` (builder-v3 `surgeParts` reads the 'Healing Surges' pool), and the seat starts
 * with that count, so reading the sentence again in the delve would pay it twice. Not for an item property: the
 * builder evaluates only a safe subset of an item's statadds and "Healing Surges" is not in it (Flickers of Faith
 * keeps its note).
 */
const SURGE_COUNT_SENTENCE = /\byour number of healing surges increases by (?:one|two|three|\d+)\b|\bincrease your number of healing surges by (?:one|two|three|\d+)\b/i;

const TRIGGER_HEAD = /^(whenever|when|once (?:per|during) (?:this |the |a )?(?:round|turn|encounter|day)[^,]*?,\s*(?:when|whenever|if)?|if|while|after|before|each time|the first time|any time|at the (?:start|end) of[^,]*)/i;

/** S2b: "If you do so, …" / "When you do, …" — a sentence that continues the one before it (the benefit of taking
 *  the option the previous sentence offered). */
const CONTINUATION_HEAD = /^(?:if|when|whenever) you do(?: so)?,\s*/i;

/** S2b: a head that is a standing SCOPE, not an event ("While you are bloodied", "If you have the Student of the
 *  Plague feat", "When wielding a staff") — its sentence is a predicate over a benefit, never a trigger. */
const SCOPE_HEAD = /^(?:while\b|if you (?:have|already have|are a hybrid|don't have|do not have|are trained|are wielding|are wearing|are using|are holding)\b|if you're (?:wielding|wearing|using|holding|a hybrid)\b|when(?:ever)? (?:wielding|wearing|using|holding|attacking with|fighting with)\b|when you are (?:wielding|wearing|using|holding|attacking with|fighting with)\b)/i;

/** S1: a trigger printed MID-sentence with its action cost — "Once during this encounter, you can use an
 *  immediate interrupt action when you would be hit by an attack to gain a Fortitude defense of 25 against a
 *  single attack" (the encounter-interrupt item properties). Head = the when-clause, body = "you gain …". */
const COSTED_MID_TRIGGER = /^(?:(once (?:per|during) (?:this |the |an? )?(?:round|turn|encounter|day)),?\s*)?(?:you can |as )?(?:use|take|spend) an (immediate interrupt|immediate reaction|free action|opportunity action)(?: action)? (when|whenever|if) (.+?) to (gain|regain|reduce|take|make|shift|teleport|reroll|roll|add|deal|push|pull|slide) (.+)$/i;

/** "you are hit", "an attack hits you": the OWNER is the one attacked, so the
 *  trigger grammar must not read "you" as the attacker. */
const PASSIVE_SELF = /\byou (?:are|were|would be|get|become) (?:hit|missed|damaged|attacked|targeted|bloodied|reduced|knocked)\b|\b(?:hits|misses|attacks|damages|targets|bloodies) you\b|\bagainst you\b|\byou take damage\b/i;

const ACTION_COST: Array<[RegExp, TriggerDef['actionCost']]> = [
  [/\bimmediate interrupt\b/i, 'immediateInterrupt'],
  [/\bimmediate reaction\b/i, 'immediateReaction'],
  [/\bopportunity action\b/i, 'opportunity'],
  [/\bfree action\b/i, 'free'],
];

/**
 * 0.8.341 (owed: Battle Inspiration's Tactical Presence line). "If you have the Tactical Presence class feature, the
 * bonus equals your Intelligence modifier." re-values the bonus of the sentence BEFORE it when the sheet carries the
 * named feature (`ctx.featureNames`): every "+N … bonus" of that sentence becomes the modifier. With or without the
 * feature the conditional sentence itself is dropped — it says nothing on its own, and left in it was a note on every
 * warlord. Only the plain shape is read: one named feature, one ability, "equals"; anything else stays as printed.
 */
const ABILITY_KEY_OF: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const FEATURE_CONDITIONAL = /\s*If you have the ([A-Z][A-Za-z' -]{2,40}?) (?:class )?feature, (?:the|this|that) bonus(?:es)? (?:equals?|is equal to|are equal to) your (Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma) modifier\.?/g;
export function applyFeatureConditionals(text: string, ctx: Pick<FeatureCompileCtx, 'featureNames' | 'abilities'>): string {
  if (!/\bIf you have the\b/.test(text)) return text;
  const have = new Set((ctx.featureNames ?? []).map(x => x.toLowerCase().trim()));
  let out = text;
  const re = new RegExp(FEATURE_CONDITIONAL.source, 'g');
  for (let m = re.exec(out); m; m = re.exec(out)) {
    const head = out.slice(0, m.index);
    const tail = out.slice(m.index + m[0].length);
    if (!have.has(m[1].toLowerCase().trim())) { out = head + tail; re.lastIndex = head.length; continue; }
    const key = ABILITY_KEY_OF[m[2].toLowerCase()];
    const mod = Math.max(0, Math.floor(((ctx.abilities[key] ?? 10) - 10) / 2));
    // The sentence before the conditional: from the last sentence end in the head.
    const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? ')) + 1;
    const prev = head.slice(cut).replace(/\+\d+(?=\s+(?:[a-z]+\s+)?bonus(?:es)?\b)/gi, `+${mod}`);
    out = head.slice(0, cut) + prev + tail;
    re.lastIndex = cut + prev.length;
  }
  return out;
}

/**
 * 0.8.341 (owed: Cruel Cut Style). A style feat that prints one benefit per NAMED power — "You gain a benefit with any of
 * the following powers you possess. Cleave (fighter): If no other enemies are adjacent to the target when you hit the
 * target with this exploit, the target takes ongoing damage equal to your Wisdom modifier (save ends). Furious Smash
 * (warlord): …" — is rewritten segment by segment into sentences the trigger grammar reads with the power's name as the
 * event's filter (`TriggerFilter.powerName`): "When you hit an enemy with cleave, if no other enemies are adjacent to the
 * target, the target takes ongoing damage …". A segment whose shape the rewrite does not know keeps its printed sentence,
 * "Name (class):" prefix and all, so it stays NOTED as before — rewritten blind, "If your ally hits with the attack this
 * exploit provides" read as a free-standing ally-hit trigger. A power the sheet does not carry never fires — the filter
 * never matches — so a rewritten segment compiles on every sheet.
 */
const NAMED_POWER_SEGMENT = /(?:^|\s)([A-Z][A-Za-z' ]{2,40}?) \((fighter|warlord|ranger|rogue|cleric|paladin|wizard|warlock|barbarian|bard|druid|shaman|sorcerer|avenger|invoker|monk|psion|ardent|battlemind|runepriest|seeker|assassin|swordmage|artificer|warden|vampire|blackguard|hexblade|binder|knight|slayer|thief|scout|hunter|cavalier|sentinel|protector|berserker|skald|witch|bladesinger|executioner|elementalist|sha'ir)\):\s+/g;
interface NamedPowerSegment { name: string; cls: string; power: string; printed: string }
function namedPowerSegments(text: string): NamedPowerSegment[] | null {
  if (!/\bwith any of the following powers you possess\b/i.test(text)) return null;
  const body = text.replace(/^\s*You gain a benefit with any of the following powers you possess\.\s*/i, '');
  const marks = [...body.matchAll(NAMED_POWER_SEGMENT)];
  if (!marks.length) return null;
  return marks.map((m, i) => {
    const start = m.index! + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index! : body.length;
    return { name: m[1].trim(), cls: m[2], power: m[1].trim().toLowerCase(), printed: body.slice(start, end).trim() };
  });
}

export function expandNamedPowerBenefits(text: string): string {
  const segments = namedPowerSegments(text);
  if (!segments) return text;
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out: string[] = [];
  for (const { name, cls, power, printed } of segments) {
    const seg = printed.replace(/\bthis (?:exploit|power|attack|prayer|spell|evocation|discipline|hex)\b/gi, power);
    // "If <no other enemies…> when you hit the target with <power>, <effect>" — the event first, the condition as the
    // body's own gate (the `when` effect), the effect after it.
    const gated = new RegExp(String.raw`^If (no other enem(?:y|ies) (?:is|are) adjacent to the target) when you hit (?:the target|an enemy|a creature) with ${esc(power)}, (.+)$`, 'i').exec(seg);
    // "If you hit (the target) with <power>, <effect>" — the user's own hit with the named card.
    const plain = new RegExp(String.raw`^If you hit (?:the target |an enemy |a creature )?with ${esc(power)}, (.+)$`, 'i').exec(seg);
    // 0.8.342 (Cruel Cut Style's Riposte Strike): "If you hit with the riposte this exploit grants, <effect>" — the
    // counterattack the card's hit sets up, a stage the power compiler names "<Power> (counterattack)"
    // (compilePcPower `readCounterAttack`); the filter names that stage alone, never the card's own hit.
    const riposte = /^If you hit with the (?:riposte|counterattack) (?:this|that) (?:exploit|power|attack) grants, (.+)$/i.exec(printed);
    if (gated) out.push(`When you hit an enemy with ${power}, if ${gated[1]}, ${gated[2]}`);
    else if (plain) out.push(`When you hit an enemy with ${power}, ${plain[1]}`);
    else if (riposte) out.push(`When you hit an enemy with ${power} (counterattack), ${riposte[1]}`);
    // 0.8.342: a segment `namedPowerBenefitTriggers` builds as a structured trigger is not text for the grammar.
    else if (structuredNamedBenefit({ name, cls, power, printed }, 'x', null)) continue;
    else out.push(`${name} (${cls}): ${printed}`);
  }
  return out.join(' ');
}

/**
 * 0.8.342 (Cruel Cut Style's other two benefits). Two named-power segments whose event no sentence of the trigger
 * grammar names exactly are built here as triggers, by their printed shape (`expandNamedPowerBenefits` leaves them out
 * of the text):
 *
 *   "Furious Smash (warlord): If your ally hits with the attack this exploit provides, the target takes ongoing damage
 *    equal to your Wisdom modifier (save ends)." — Furious Smash gives the ally it names a power bonus to its next attack
 *    against the target before the end of that ally's next turn; that is the attack the exploit provides. A `hit`
 *    trigger on the user's Furious Smash grants the user an `allyHits` watch bound to THAT ally (`onlySubject
 *    'attackBeneficiary'`, the ally carrying the bonus Furious Smash just laid) and to the target (`onlyOther`), once
 *    (`oncePerGrant`), until the end of the ally's next turn; its hit lays the ongoing damage, the user's Wisdom modifier.
 *   "Predator's Strike (ranger): If your beast companion hits with this exploit against a creature granting combat
 *    advantage to it, instead of adding your Wisdom modifier to the damage roll, you can have the target take ongoing
 *    damage equal to your Wisdom modifier (save ends)." — the card is the ranger's own "Melee beast 1" attack (made from
 *    the beast's square, the ranger the attacker): a `hit` trigger on it with combat advantage (`requiresCA`), offered
 *    (`offer`, the user's choice; an automatic owner takes it), that takes the Wisdom modifier off the damage roll
 *    (`extraDamage.subtract`) and lays the ongoing damage. The compendium's card is "Predator Strike"; both spellings
 *    are the filter.
 *
 * `body` is the printed effect, read by the effect grammar; a body it cannot read leaves the segment to the text (and
 * noted). Returns null for any other segment.
 */
function structuredNamedBenefit(s: NamedPowerSegment, label: string, abilities: Record<AbilityKey, number> | null): TriggerDef | null {
  const camel = (t: string): string => (t.toLowerCase().match(/[a-z0-9]+/g) ?? ['benefit']).map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');
  const bodyOf = (text: string): Effect[] | null => {
    const r = parseEffectText(`${text.replace(/[.]+$/, '')}.`, { who: 'trigger', keywords: [], sourceLabel: label, ...(abilities ? { abilities } : {}) });
    return r.notAutomated.length === 0 && r.effects.length > 0 ? r.effects : null;
  };
  const furious = /^If your ally hits with the attack (?:this|that) (?:exploit|power) (?:provides|grants), (.+)$/i.exec(s.printed);
  if (furious) {
    const inner = bodyOf(furious[1]);
    if (!inner) return null;
    return {
      when: 'hit', who: 'self', filter: { powerName: [s.power] },
      then: { effects: [{
        kind: 'grantTrigger', who: 'self', duration: 'eotnt',
        trigger: {
          when: 'allyHits', who: 'ally', filter: { onlySubject: 'attackBeneficiary', beneficiaryOf: s.power, onlyOther: 'target', oncePerGrant: true },
          then: { effects: inner }, actionCost: 'none', auto: true, label: `${label} (${s.name})`, feature: camel(`${label} ${s.name} ally`),
        },
      }] },
      actionCost: 'none', auto: true, label: `${label} (${s.name})`, feature: camel(`${label} ${s.name}`),
    };
  }
  const ABILITY = '(strength|constitution|dexterity|intelligence|wisdom|charisma)';
  const trade = new RegExp(String.raw`^If your beast companion hits with (?:this|that) (?:exploit|power|attack) against a creature granting combat advantage to it, instead of adding your ${ABILITY} modifier to the damage roll, you can have the target take (.+)$`, 'i').exec(s.printed);
  if (trade) {
    const key = ({ strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' } as const)[trade[1].toLowerCase() as 'wisdom'];
    const inner = bodyOf(`the target takes ${trade[2]}`);
    if (!inner) return null;
    const names = [...new Set([s.power, s.power.replace(/['’]s\b/g, '')])];
    return {
      when: 'hit', who: 'self', filter: { powerName: names, requiresCA: true },
      then: { extraDamage: { ability: key, subtract: true }, effects: inner },
      actionCost: 'none', auto: false, offer: true, offerDefault: 'use', offerDeclineLabel: `Add your ${trade[1]} modifier to the damage`,
      label: `${label} (${s.name})`, feature: camel(`${label} ${s.name}`),
    };
  }
  return null;
}

/** 0.8.342: the structured named-power benefits of a feature's text (`structuredNamedBenefit`), with their lines. */
export function namedPowerBenefitTriggers(text: string, label: string, abilities: Record<AbilityKey, number> | null): Array<{ trigger: TriggerDef; text: string }> {
  const out: Array<{ trigger: TriggerDef; text: string }> = [];
  for (const s of namedPowerSegments(text) ?? []) {
    const t = structuredNamedBenefit(s, label, abilities);
    if (t) out.push({ trigger: t, text: `${s.name} (${s.cls}): ${s.printed}` });
  }
  return out;
}

export function splitSentences(text: string | null | undefined): string[] {
  // S8b (the long tail: items): a Property printed as a bullet list — "See Below:* You gain cold resistance equal
  // to …* You gain a bonus to Stealth checks …" (Wintersnap Armor, Hero's Gauntlets; 94 items) — is one sentence
  // per bullet; the "See Below:" lead-in is the card's, not a rule.
  // SC1: an em-dash pair is a parenthetical the grammar reads as commas — "When an effect forces you to move—through
  // a pull, a push, or a slide—you can move 1 square less" (Stand Your Ground); a lone em-dash joins two clauses the
  // same way. The hyphen and the en-dash are left alone (a "-2 penalty" is a number).
  const raw = String(text ?? '').replace(/<[^>]+>/g, ' ').replace(/\r\t?|\t/g, ' ').replace(/\s*—\s*/g, ', ')
    .replace(/^\s*see below:?\s*/i, '').replace(/\s*\*\s+(?=[A-Z"(])/g, (m, offset: number, s: string) => (offset === 0 || /[.!?:;]\s*$/.test(s.slice(0, offset)) ? ' ' : '. '))
    // 0.8.295 (Hunter Fighting Style): "you can sheathe a weapon as a free action and gain a +4 bonus to AC against …"
    // is two rules joined by "and" — each is judged on its own (the action-economy half is reported as the gap it
    // is; the bonus half is a standing modifier).
    .replace(/\b(as an? (?:free|minor|move|standard) action),?\s+and\s+(?:you\s+)?gain\s+(?=(?:a|an)\s+[+-]?\d)/gi, '$1. You gain ')
    .replace(/\s+/g, ' ').trim();
  if (!raw) return [];
  // 0.8.351 (O-WEAPONS — Symbol of Divine Reach: "… to “area burst 5 within 13 squares.” On a critical hit you deal …"): a
  // sentence that ends inside a closing quote ends there too; its crit clause had been glued to the example before it.
  return raw.split(SPLIT_SENTENCES_NOT_ABBREVIATION_CAP_CLOSEQUOTE).map(s => s.trim()).filter(Boolean);
}

const LEVEL_TAIL = /\bLevel (\d+): ([^.]*\.?)/g;
const DICE_ONLY = /^\+?(\d+d\d+|\d+\[W\])(?: extra)?(?: [a-z]+)? damage\.?$/i;
/** S2a: "Level 15: +3 item bonus." — a bonus tail (the item-property scaling spelling). */
const BONUS_ONLY = /^([+-]\d+)(?: (?:[a-z]+ ))?bonus\.?$/i;

/**
 * "…takes 1d6 extra damage. Level 11: 2d6 extra damage. Level 21: 3d6 extra
 * damage." — a feature's level tails. A tail that is only a damage
 * expression replaces the base text's dice once the character has reached
 * it; any other tail stays a sentence of its own (noted under the
 * level-scaling family until Phase 2 reads the spellings). The power
 * compiler's `applyLevelScaling` is for power LINES, where a tier replaces
 * the whole line; a feature's tail must not swallow its trigger.
 */
export function applyFeatureLevelTails(textIn: string, level: number): string {
  // S2a: "This bonus increases to +2 at 11th level and +3 at 21st level." and its kin resolve first.
  const text = applyScalingSentences(textIn, level);
  const tails = [...text.matchAll(LEVEL_TAIL)].map(m => ({ at: parseInt(m[1], 10), body: m[2].trim() }));
  if (tails.length === 0) return text;
  const reached = tails.filter(t => t.at <= level && DICE_ONLY.test(t.body)).sort((a, b) => b.at - a.at)[0];
  const reachedBonus = tails.filter(t => t.at <= level && BONUS_ONLY.test(t.body)).sort((a, b) => b.at - a.at)[0];
  let base = text.replace(LEVEL_TAIL, (all, at, body) => (DICE_ONLY.test(String(body).trim()) || BONUS_ONLY.test(String(body).trim()) ? ' ' : all)).replace(/\s+/g, ' ').trim();
  if (reached) {
    const dice = DICE_ONLY.exec(reached.body)?.[1] ?? '';
    base = base.replace(/\d+d\d+|\d+\[W\]/, dice);
  }
  if (reachedBonus) {
    const bonus = BONUS_ONLY.exec(reachedBonus.body)?.[1] ?? '';
    base = base.replace(/[+-]\d+(?=\s+(?:[a-z]+\s+)?bonus)/, bonus);
  }
  return base;
}

/**
 * 0.8.330 (Withering Weapon — "Each time you hit with this weapon in melee, your target takes a cumulative –1 penalty to
 * AC. The target can make a saving throw to end the entire penalty, but it can receive the penalty again with future
 * attacks."): the penalty's clock is printed as a sentence of its own. A sentence that only says the target may save
 * against "the (entire) penalty" (and, after it, that the penalty can be received again — the cumulative rule restated)
 * is the previous penalty sentence's "(save ends)": it is folded into that sentence, in place, and returned so its own
 * line can say where it went. Only when the sentence before names a penalty and prints no clock of its own.
 */
const SAVE_CONTINUATION = /^(?:the target|it|the creature|that creature|the enemy) can (?:make|attempt|roll) a saving throw to end (?:the )?(?:entire |whole )?(?:penalty|penalties)(?:,?\s*but\s+(?:it|the target)\s+can\s+(?:receive|take|gain)\s+(?:the|this)\s+penalty\s+again\s+(?:with|from)\s+(?:future|later|subsequent)\s+attacks)?\.?$/i;
function foldSaveSentences(sentences: string[]): Set<string> {
  const folded = new Set<string>();
  for (let i = 1; i < sentences.length; i += 1) {
    const prev = sentences[i - 1];
    if (!SAVE_CONTINUATION.test(sentences[i].trim())) continue;
    if (!/\bpenalty\b/i.test(prev) || /\bsave ends\b|\buntil\b|\bfor the rest of\b/i.test(prev)) continue;
    sentences[i - 1] = prev.replace(/[.!]?\s*$/, ' (save ends).');
    folded.add(sentences[i]);
  }
  return folded;
}

/** 0.8.330 (Challenge-Seeking Weapon — "You deal 1d6 extra damage when you hit enemies that are at maximum hit points
 *  with this weapon"): the occasion printed AFTER the extra damage it brings. Read as the trigger head it is ("When you
 *  hit …, you deal 1d6 extra damage"), the form the trigger grammar reads. Only that exact order and nothing after it. */
function trailingHitAsHead(s: string): string | null {
  const m = /^you deal (\d+d\d+(?:\s*\+\s*\d+)? extra (?:[a-z]+ )?damage) (when(?:ever)? you hit [^,;]+?)\.?$/i.exec(s.trim());
  return m ? `${m[2].charAt(0).toUpperCase()}${m[2].slice(1)}, you deal ${m[1]}.` : null;
}

/**
 * 0.8.348 D-RUNS (WaAyQCMNDjHQzH3krCr7 #5 — Dark Menace (Hybrid): "Whenever you make a paladin class or
 * paragaon path weapon attack against an enemy granting combat advantage to you, that enemy takes extra damage equal to
 * your Charisma modifier."): extra damage on an attack lands only when the attack hits, so "whenever you MAKE a <scope>
 * attack against <a creature>, that creature takes … extra damage …" is the hit head the trigger grammar reads — "When
 * you hit <a creature> with a <scope> attack, the creature takes …". "<class> class" is the class's powers; "or
 * paragon path" is dropped (the trigger filter names classes, not the build's path — paragon path attacks are not
 * covered, said in the report). Only a sentence whose consequence is extra damage is rewritten.
 */
function attackAgainstAsHit(s: string): string | null {
  const m = /^when(?:ever)? you make an? ([a-z' -]+?) attacks? against (an? (?:enemy|creature|target)\b[^,;]*?),\s*(?:that|the) (enemy|creature|target) takes (.*\bextra (?:[a-z]+ )?damage\b.*)$/i.exec(s.trim());
  if (!m) return null;
  const scope = m[1].replace(/\s+or\s+parag(?:a)?on\s+path\b/i, '').replace(/\b([a-z]+)\s+class\b/i, '$1').replace(/\s+/g, ' ').trim();
  return `When you hit ${m[2]} with a ${scope} attack, the ${m[3]} takes ${m[4]}`;
}

/** Stable trigger/feature key from a name ("Sohei Flurry" → "soheiFlurry"). */
export function featureKeyOf(name: string): string {
  const words = name.normalize('NFKC').replace(/[‘’ʼ']/g, '').toLowerCase().match(/[a-z0-9]+/g) ?? ['feature'];
  return words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');
}

/**
 * pass69 synergy GAP-4/5: a feat or class feature that MODIFIES another feature's trigger dice — "Sneak Attack
 * dice increase to d8s" (Backstabber), "Add Str mod to Sneak Attack damage" (Brutal Scoundrel), "The extra
 * damage dice from your Hunter's Quarry class feature increase from d6s to d8s" (Lethal Hunter).
 *
 * Lethal Hunter was honoured by NAME inside the Hunter's Quarry entry, so the machinery existed for exactly one
 * feat and every sibling was dropped: a Brutal Scoundrel rogue with Backstabber rolled 2d6 flat where the
 * printed features say 2d8 + Strength. This reads the rewrite out of the PRINTED SENTENCE instead, for any
 * feature naming any other, and `compileFeature` applies it to whichever compiled trigger carries that key.
 *
 * Only the two shapes below are read; anything else about a trigger stays whatever it was.
 */
export interface TriggerRewrite {
  /** `featureKeyOf` of the feature named in the sentence ('sneakAttack', 'huntersQuarry'). */
  target: string;
  /** "…dice increase to d8s" — the new die SIZE; the count is the target's own. */
  dieSize?: number;
  /** "Add Str mod to … damage" — the ability whose modifier is added. */
  ability?: AbilityKey;
  /** 0.8.330: "You gain one more use of power strike per encounter" — uses added to the trigger's encounter budget. */
  extraUses?: number;
  /** 0.8.330: "…, but you can still use it only once per turn" — never twice in one turn. */
  oncePerTurn?: boolean;
  /** 0.8.331: "Add 1 to the attack roll bonus granted by your Tactical Presence" — added to the value of every modifier
   *  the named feature's trigger grants on the rolls named. */
  addValue?: { amount: number; applies: Array<'attack' | 'damage' | 'tempHp'> };
  /** 0.8.348 (D-LEADERS, Improved Resources): the nouns of an `addValue` sentence no granted modifier carries ("temporary hit
   *  points") — said on the sheet line, not applied. */
  unread?: string[];
  /** 0.8.353 (O-GRAMMAR-E item 5 — Enhanced Font of Life: "You gain a +1 bonus to saving throws granted by your Font of Life"):
   *  added to the bonus of every saving throw the named feature's trigger grants (`save.bonus`). */
  saveBonus?: number;
  /** The element the sentence came from, for the sheet line. */
  source: string;
}

const REWRITE_ABILITY: Record<string, AbilityKey> = {
  str: 'str', strength: 'str', con: 'con', constitution: 'con', dex: 'dex', dexterity: 'dex',
  int: 'int', intelligence: 'int', wis: 'wis', wisdom: 'wis', cha: 'cha', charisma: 'cha',
};

/** Read every trigger rewrite a sheet's features and feats print. */
export function triggerRewritesFrom(elements: ReadonlyArray<{ name: string; text: string | null | undefined }>): TriggerRewrite[] {
  const out: TriggerRewrite[] = [];
  for (const el of elements) {
    const text = (el.text ?? '').replace(/\s+/g, ' ');
    if (!text) continue;
    for (const m of text.matchAll(/\b(?:the (?:extra )?damage dice from your\s+)?([A-Za-z' ]{3,40}?)\s+(?:class feature'?s?\s+)?(?:dice\s+)?increases?\s+(?:from d\d+s\s+)?to d(\d+)s\b/gi)) {
      out.push({ target: featureKeyOf(m[1].trim()), dieSize: parseInt(m[2], 10), source: el.name });
    }
    // "Add Str mod to Sneak Attack damage" (the short description) …
    for (const m of text.matchAll(/\badd (?:your )?([A-Za-z]+)\.? (?:modifier|mod) to (?:your )?([A-Za-z' ]{3,40}?) damage\b/gi)) {
      const ability = REWRITE_ABILITY[m[1].toLowerCase()];
      // 0.8.363 (E, 95lkHNlq): the damage named must be a feature's — "add your Wisdom modifier to your damage roll
      // against an enemy marked by you" (Marked Scourge) read as a rewrite of a feature called "your", which marked the
      // line handled and applied nothing.
      if (/^(?:your|the|its|their|this|that|his|her|an?|any|all)$/i.test(m[2].trim())) continue;
      if (ability) out.push({ target: featureKeyOf(m[2].trim()), ability, source: el.name });
    }
    // … and the same rule said the way the CARD prints it: "You gain a bonus to Sneak Attack damage equal to
    // your Strength modifier." (Brutal Scoundrel). Both spellings name one feature's damage and one ability.
    for (const m of text.matchAll(/\b(?:you )?gains? an? bonus to (?:your )?([A-Za-z' ]{3,40}?) damage equal to (?:your |its )?([A-Za-z]+) modifier\b/gi)) {
      const ability = REWRITE_ABILITY[m[2].toLowerCase()];
      if (ability) out.push({ target: featureKeyOf(m[1].trim()), ability, source: el.name });
    }
    // 0.8.330 (hero_not_automated: "Power Strike: extra encounter uses gained at higher levels are not automated"): the
    // Knight's and the Slayer's "Improved Power Strike" features and the Scout's "Enhanced Power Strike" — "You gain
    // one more use of power strike per encounter, but you can still use it only once per turn."
    for (const m of text.matchAll(EXTRA_USES)) {
      const n = EXTRA_USE_WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10);
      if (n > 0) out.push({ target: featureKeyOf(m[2].trim()), extraUses: n, ...(m[3] ? { oncePerTurn: true } : {}), source: el.name });
    }
    // 0.8.331 (mavtiEcJfwvCZE5RbUQH — Fight On): the same rule said power-first — "You can use your inspiring
    // word one additional time per encounter" (Fight On; the Chaosmade's seed of chaos, Master of the Vistani Curse).
    for (const m of text.matchAll(EXTRA_USES_POWER_FIRST)) {
      const n = EXTRA_USE_WORDS[m[2].toLowerCase()] ?? parseInt(m[2], 10);
      if (n > 0) out.push({ target: featureKeyOf(m[1].trim()), extraUses: n, source: el.name });
    }
    // 0.8.331 (5q7iSrscb83CUyYVhOXR #10 — Improved Tactics, Improved Resources): "Add 1 to the attack roll bonus
    // granted by your Tactical Presence", "Add 2 to the damage bonus and the temporary hit points granted by your
    // Resourceful Presence" — a number added to what the named feature's trigger grants (`addValue`).
    for (const m of text.matchAll(ADD_TO_GRANTED)) {
      const amount = parseInt(m[1], 10);
      const what = m[2].split(/,\s*(?:and\s+)?|\s+and\s+/).map(x => x.replace(/^the\s+/, '').trim().toLowerCase());
      const applies = what.map(w => GRANTED_NOUN[w]).filter((x): x is 'attack' | 'damage' | 'tempHp' => !!x);
      // 0.8.348 (D-LEADERS, Improved Resources): the nouns a granted modifier carries are read; the others ("the temporary hit
      // points") ride along as `unread`, so the line says them instead of noting the whole sentence.
      const unread = unreadGrantedNouns(what, GRANTED_NOUN);
      if (amount > 0 && applies.length) out.push({ target: featureKeyOf(m[3].trim()), addValue: { amount, applies }, ...(unread.length ? { unread } : {}), source: el.name });
    }
    // 0.8.353 (O-GRAMMAR-E item 5): "a +1 bonus to saving throws granted by your Font of Life" (Enhanced Font of Life).
    for (const r of saveBonusRewrites(text)) out.push({ target: featureKeyOf(r.feature), saveBonus: r.amount, source: el.name });
  }
  return out;
}

/** 0.8.330: "You gain one (more|additional) use of <feature> per encounter[, but you can (still) use it only once per turn]". */
const EXTRA_USES = /\byou gain (one|two|three|an?|\d) (?:more|additional|extra) uses? of (?:your |the )?([A-Za-z' ]{3,40}?)(?: power)? per encounter\b(,? but you can (?:still )?use it (?:only )?once per turn)?/gi;
const EXTRA_USE_WORDS: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3 };
/** 0.8.331: "You can use your <power> one additional time per encounter" (Fight On). */
const EXTRA_USES_POWER_FIRST = /\byou can use (?:your |the )?([A-Za-z' ]{3,40}?)(?: power)? (one|two|an) (?:additional|extra|more) times? (?:per|each) encounter\b/gi;
/** 0.8.331: "Add N to the <bonus>[ and the <bonus>] granted by your <feature>" (Improved Tactics, Improved Resources). */
const ADD_TO_GRANTED = /\badd (\d+) to the ([a-z ,]+?) (?:granted|provided|gained) by your ([A-Za-z' ]{3,40}?)(?: class feature)?(?=[.,;]|$)/gi;
const GRANTED_NOUN: Record<string, 'attack' | 'damage' | 'tempHp'> = {
  // 0.8.351 (O-LEADERS, Improved Resources): Resourceful Presence's temporary hit points are granted now (a granted trigger).
  'temporary hit points': 'tempHp', 'temporary hit point': 'tempHp',
  'attack roll bonus': 'attack', 'attack bonus': 'attack', 'bonus to attack rolls': 'attack', 'bonus to the attack roll': 'attack',
  'damage bonus': 'damage', 'bonus to damage rolls': 'damage', 'bonus to the damage roll': 'damage',
};

/**
 * pass69 review: a few `TriggerDef.feature` keys are the ENGINE's own short designation vocabulary, not the
 * `featureKeyOf` form — `engine/triggers.ts` gates a trigger on `feature === 'quarry' | 'curse' | 'shroud' |
 * 'oath'` to make its dice land only against the designated creature, and `FEATURE_FLAGS` publishes the same
 * short words. Renaming them would silently disable that gate, so the REWRITE reader is tolerant of them
 * instead: a rewrite whose sentence named "Hunter's Quarry" (`huntersQuarry`) also matches the trigger keyed
 * `quarry`. Without this, Lethal Hunter's d8 could only ever come from a hardcoded feat name.
 */
const LEGACY_TRIGGER_KEYS: Readonly<Record<string, string>> = {
  quarry: 'huntersQuarry',
  curse: 'warlocksCurse',
  shroud: 'assassinsShroud',
  oath: 'oathOfEnmity',
  flurry: 'centeredFlurryOfBlows',
};

/** 0.8.330 (review fix B1): does a rewrite naming `target` land on a trigger keyed `key` (the legacy short keys too)? */
export function rewriteTargetsKey(key: string | undefined, target: string): boolean {
  return !!key && (key === target || LEGACY_TRIGGER_KEYS[key] === target);
}

/** Apply the rewrites a sheet carries to one compiled trigger. Returns the sources that touched it. */
export function applyTriggerRewrites(
  trigger: TriggerDef, rewrites: ReadonlyArray<TriggerRewrite>, abilities: Record<AbilityKey, number>,
): string[] {
  const key = trigger.feature;
  if (!key) return [];
  const alias = LEGACY_TRIGGER_KEYS[key];
  const mine = rewrites.filter(r => r.target === key || (!!alias && r.target === alias));
  if (mine.length === 0) return [];
  // 0.8.330: extra uses per encounter widen the trigger's encounter budget (from its one use, `oncePerEncounter`).
  const uses = mine.filter(r => r.extraUses);
  if (uses.length) {
    const f = { ...(trigger.filter ?? {}) };
    f.usesPerEncounter = (f.usesPerEncounter ?? 1) + uses.reduce((n, r) => n + (r.extraUses ?? 0), 0);
    delete f.oncePerEncounter;
    if (uses.some(r => r.oncePerTurn)) f.oncePerAnyTurn = true;
    trigger.filter = f;
  }
  const usedBy = uses.map(r => r.source);
  // 0.8.331: "Add N to the <bonus> granted by your <feature>" raises the granted modifier's value.
  for (const r of mine) {
    if (!r.addValue) continue;
    let hit = false;
    for (const e of trigger.then.effects ?? []) {
      // 0.8.351 (O-LEADERS): "the temporary hit points granted by your Resourceful Presence" — the temp hp of the trigger
      // the feature grants (`addGrantedTempHp`).
      if (r.addValue.applies.includes('tempHp') && addGrantedTempHp(e, r.addValue.amount)) { hit = true; continue; }
      if (e.kind !== 'modifier' || !r.addValue.applies.includes(e.modifier.applies as 'attack' | 'damage') || typeof e.modifier.value !== 'number') continue;
      e.modifier = { ...e.modifier, value: e.modifier.value + r.addValue.amount };
      hit = true;
    }
    if (hit) usedBy.push(r.source);
  }
  // 0.8.353 (O-GRAMMAR-E item 5): a bonus to the saving throws the feature grants.
  for (const r of mine) {
    if (!r.saveBonus) continue;
    let hit = false;
    for (const e of trigger.then.effects ?? []) if (e.kind === 'save') { e.bonus = (e.bonus ?? 0) + r.saveBonus; hit = true; }
    if (hit) usedBy.push(r.source);
  }
  const extra = trigger.then.extraDamage;
  if (!extra) return [...new Set(usedBy)];
  const touched: string[] = [...usedBy];
  for (const r of mine) {
    if (r.dieSize && extra.dice) {
      const next = extra.dice.replace(/^(\d*)d\d+$/i, (_a, n: string) => `${n}d${r.dieSize}`);
      if (next !== extra.dice) { extra.dice = next; touched.push(r.source); }
    }
    if (r.ability) {
      const value = Math.floor(((abilities[r.ability] ?? 10) - 10) / 2);
      if (value !== 0) { extra.flat = (extra.flat ?? 0) + value; touched.push(r.source); }
    }
  }
  return [...new Set(touched)];
}

/** The predicate kinds the builder's stamp resolves at save (exportAttackRiders: wield- and power-shaped scopes). */
const RIDER_KINDS = new Set(['always', 'keyword', 'attackType', 'basic', 'usage', 'power.class', 'vsDefense', 'weaponGroup', 'weaponName', 'implement']);
/** "with a weapon from that group", "with the chosen weapon": the feat's own choice, resolved against the wield at save. */
const GROUP_CHOICE = /^(?:that you make )?(?:with |using )?(?:a |any |the )?(?:weapon|weapons|implement)s? (?:from|of|in) (?:that|the chosen|your chosen) (?:group|type)$|^(?:with |using )?(?:that|the chosen) (?:weapon|implement|group)$/i;
/**
 * pass69 (epic delve GAP-1): the scope labels the grammar leaves when a sentence defers to a choice the BUILDER
 * made — "you use with a weapon from that group" (Weapon Expertise), "you use through that type of implement"
 * (Implement Expertise), "with the chosen weapon". `scopeClause` cannot name the group from the sentence, so it
 * leaves `{ kind: 'manual' }`; a modifier behind a manual leaf is never satisfied, so the near-universal
 * +1/+2/+3 expertise feats never reached an attack roll and every sheet carrying one played at minus its tier
 * to hit, with an honest but unhelpful `manual` verdict.
 */
const CHOSEN_SCOPE = /\b(?:that|the chosen|your chosen)\s+(?:weapon\s+)?(?:group|type|weapon|implement)\b/i;

/** The values a chosen-scope clause resolves to: the element's own recorded choice first, else what the character
 *  actually wields (a weapon group) or carries (an implement type) — which is what the clause means in play. A
 *  build that records neither leaves the manual leaf standing, so the sheet still says the scope is the seat's. */
function chosenScopeValues(f: FeatureInput, ctx: FeatureCompileCtx, want: 'weapon' | 'implement'): string[] {
  const raw = (f.choice ?? '').trim();
  // A choice recorded as a compendium id names no group the predicate can test; only a printed word does.
  if (raw && !/^ID_[A-Z0-9_]+$/.test(raw)) {
    const word = raw.toLowerCase().replace(/[^a-z' -]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (word) return [word];
  }
  return ((want === 'weapon' ? ctx.weaponGroups : ctx.implementTypes) ?? []).map(g => g.toLowerCase()).filter(Boolean);
}

/**
 * A feat's "…you don't provoke opportunity attacks" for an attack it names.
 *
 * Printed shape (Staff Expertise, Player Essentials: Heroes of the Fallen Lands): "In addition, when you make a
 * ranged or an area attack with a staff as an implement, you don't provoke opportunity attacks for doing so."
 * The family is general: a kind of attack (ranged, area, or both), the thing it is made with, and the leave.
 *
 * The scope is read as the engine's own predicate — an implement TYPE for "with a staff as an implement" (the
 * `implementType` leaf the expertise feats already use, matched against the implement the sheet resolved), a
 * weapon GROUP for a weapon-worded one. A scope the grammar cannot name is carried as a note on the sheet line
 * and the entry is not made: a suppression that cannot be judged must never fire silently.
 *
 * Deliberately NOT read here: a sentence about MOVEMENT not provoking ("your movement does not provoke"), which
 * is the `noProvokeMove` condition and belongs to the move, not to an attack.
 */
function noProvokeAttackFrom(
  sentence: string, f: FeatureInput, ctx: FeatureCompileCtx, carried: Predicate | null,
): { entry?: NoProvokeAttack; scopeNote?: string } | null {
  const s = sentence.replace(/^(?:in addition|also|additionally|furthermore|finally),?\s+/i, '').replace(/\s+/g, ' ').trim();
  const m = /^(?:when|whenever|if)\s+you\s+(?:make|use)\s+(?:an?\s+)?(ranged|area)(?:\s+attack)?(?:\s+or\s+(?:an?\s+)?(ranged|area))?\s+(?:attacks?|powers?)\s+(?:with|through|using)\s+(?:an?|your|the)\s+([a-z' -]{2,30}?)\s*(?:,|\s+as\s+(?:an?\s+)?(implement|weapon)\s*,)\s*you\s+(?:do not|don'?t|never)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?(?:\s+(?:for doing so|by doing so|from that|because of it|with (?:it|them)))?\.?$/i.exec(s);
  if (!m) return targetsNoProvoke(s, f, carried) ?? designatedNoProvoke(s, f, carried) ?? ownAttacksNoProvoke(s, f, carried) ?? whenMakingNoProvoke(s, f, carried);
  const kinds = [...new Set([m[1], m[2]].filter(Boolean).map(k => k!.toLowerCase() as 'ranged' | 'area'))];
  if (kinds.length === 0) return null;
  const thing = m[3].toLowerCase().replace(/\bthat\b|\bwhich\b/g, '').trim();
  const asWhat = (m[4] ?? '').toLowerCase();
  // "with a staff as an implement": the attack must be an implement attack made through a staff. Both halves
  // matter — the same feat says nothing about the staff swung as a weapon.
  const parts: Predicate[] = [];
  if (asWhat === 'implement' || CHOSEN_SCOPE.test(thing)) parts.push({ kind: 'implement' });
  else if (asWhat === 'weapon') parts.push({ kind: 'keyword', any: ['weapon'] });
  const values = CHOSEN_SCOPE.test(thing)
    ? chosenScopeValues(f, ctx, asWhat === 'weapon' ? 'weapon' : 'implement')
    : [thing];
  if (values.length === 0 || values.some(v => !v)) {
    return { scopeNote: `the attack this exempts is made "${thing}" — the scope was not resolved, so the exemption is not applied and the opportunity attack stands` };
  }
  parts.push(asWhat === 'weapon' ? { kind: 'weaponGroup', any: values } : { kind: 'implementType', any: values });
  const scope: Predicate = parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
  const predicate: Predicate = carried ? { kind: 'and', all: [carried, scope] } : scope;
  return { entry: { source: f.name, kinds, predicate } };
}

/**
 * 0.8.330 (Shadowdance Armor — five Vampire seatings noted "Your area and ranged attacks don't provoke opportunity
 * attacks"): the same exception said of the owner's attacks themselves, with no "when you make … with X" frame.
 *
 *   "Your area and ranged attacks don't provoke opportunity attacks."            (Shadowdance Armor)
 *   "Your ranged attacks don't provoke opportunity attacks."                     (Close Combat Archery)
 *   "Your ranged arcane attack powers do not provoke opportunity attacks."       (Defensive Enchanting)
 *   "Your warlock at-will ranged attack powers don't provoke opportunity attacks from adjacent enemies."  (Razordark Bracers)
 *   "Your ranged attacks and area attacks do not provoke opportunity attacks while you are holding a one-handed melee
 *    weapon."                                                                     (Guarded Flourish)
 *
 * The kinds are the words "ranged" / "area" in the noun phrase; every other word of it ("arcane", "warlock at-will") is
 * a scope the scope grammar reads as "with … attacks"; a trailing "while / when / if …" condition stays noted. A scope
 * it cannot read is carried as a note and the exemption is not made (a suppression that cannot be judged never fires).
 * "From adjacent enemies" is every opportunity attack a ranged or area attack provokes (RC p.246) and changes nothing;
 * any other "from …" (one creature's, "a creature subject to your shroud") is not this shape and stays a note.
 */
function ownAttacksNoProvoke(s: string, f: FeatureInput, carried: Predicate | null): { entry?: NoProvokeAttack; scopeNote?: string } | null {
  const m = /^your\s+([a-z' -]{3,80}?)\s+(?:do not|don'?t|never)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?(?:\s+from\s+adjacent\s+enemies)?(?:,?\s+((?:while|when|if)\s+.+?))?\.?$/i.exec(s);
  if (!m) return null;
  const words = m[1].toLowerCase().split(/\s+/).filter(Boolean);
  // The noun phrase must end in the attacks themselves ("attacks", "powers", "attack powers").
  if (!/^(?:attacks|powers)$/.test(words[words.length - 1] ?? '')) return null;
  const kinds = [...new Set(words.filter((w): w is 'ranged' | 'area' => w === 'ranged' || w === 'area'))];
  if (kinds.length === 0) return null;
  const qualifiers = words.filter(w => !['ranged', 'area', 'attack', 'attacks', 'powers', 'and', 'or'].includes(w));
  const parts: Predicate[] = [];
  if (qualifiers.length) {
    const q = scopePredicate(`with ${qualifiers.join(' ')} attacks`);
    if (!q || hasManualLeaf(q)) return { scopeNote: `the attacks this exempts are "${qualifiers.join(' ')}" — the scope was not read, so the exemption is not applied and the opportunity attack stands` };
    parts.push(q);
  }
  // A trailing condition ("while you are holding a one-handed melee weapon" — Guarded Flourish) is not judged here: the
  // wield predicates the scope grammar offers drop the word "melee", and an exemption wider than its text is wrong.
  if (m[2]) return { scopeNote: `the exemption holds only ${m[2]} — that condition is not judged, so the exemption is not applied and the opportunity attack stands` };
  if (carried) parts.push(carried);
  const predicate: Predicate = parts.length === 0 ? { kind: 'always' } : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
  return { entry: { source: f.name, kinds, predicate } };
}

/**
 * 0.8.332 (G1vB6fbptYeVr5tjodxO — Shimmering Armor: "You do not provoke opportunity attacks when you make
 * ranged or area attacks."): the same exception with the leave first and the attacks in a "when you make …" clause.
 * The sheet had noted it as "no trigger to apply it on" and the mage's Arc Lightning provoked beside the armor.
 *
 *   "You do not provoke opportunity attacks when you make ranged or area attacks."   (Shimmering Armor)
 *   "You don't provoke opportunity attacks when making ranged attacks."
 *   "You do not provoke opportunity attacks when you use a ranged arcane attack power."
 *
 * The clause's words are the same noun phrase ownAttacksNoProvoke reads ("ranged or area attacks", "ranged arcane
 * attack powers"), so the sentence is turned around and read by it: one scope grammar, one exemption.
 */
function whenMakingNoProvoke(s: string, f: FeatureInput, carried: Predicate | null): { entry?: NoProvokeAttack; scopeNote?: string } | null {
  const m = /^you\s+(?:do not|don'?t|never)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?\s+(?:when|whenever|while|if)\s+(?:you\s+)?(?:make|making|use|using)\s+(?:an?\s+)?([a-z' -]{3,60}?)\s+(attacks?|powers?)(?:\s+from\s+adjacent\s+enemies)?\.?$/i.exec(s);
  if (!m) return null;
  // "a ranged or an area attack" → "ranged or area attacks": the article inside the list is not a scope word.
  const phrase = m[1].replace(/\b(?:an?|the)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const noun = /s$/i.test(m[2]) ? m[2] : `${m[2]}s`;
  return ownAttacksNoProvoke(`your ${phrase} ${noun} do not provoke opportunity attacks.`, f, carried);
}

/** Rewrite every chosen-scope `manual` leaf in a predicate into the real scope the engine can test. */
function resolveChosenScope(p: Predicate, f: FeatureInput, ctx: FeatureCompileCtx, out: { hit: { kind: 'weapon' | 'implement'; values: string[] } | null }): Predicate {
  switch (p.kind) {
    case 'and': return { kind: 'and', all: p.all.map(q => resolveChosenScope(q, f, ctx, out)) };
    case 'or': return { kind: 'or', any: p.any.map(q => resolveChosenScope(q, f, ctx, out)) };
    case 'not': return { kind: 'not', p: resolveChosenScope(p.p, f, ctx, out) };
    case 'manual': {
      const label = p.label.trim();
      if (!CHOSEN_SCOPE.test(label) && !GROUP_CHOICE.test(label)) return p;
      const want: 'weapon' | 'implement' = /implement/i.test(label) ? 'implement' : 'weapon';
      const values = chosenScopeValues(f, ctx, want);
      if (values.length === 0) return p;
      out.hit = { kind: want, values };
      return want === 'implement' ? { kind: 'implementType', any: values } : { kind: 'weaponGroup', any: values };
    }
    default: return p;
  }
}

/** Apply `resolveChosenScope` to a parsed sentence's modifiers in place. When the scope binds, the sentence's
 *  `manual` label (the seat control the Target panel would offer) is no longer true and goes with it. */
function bindChosenScope(parsed: { modifiers: Modifier[]; manual?: string } | null | undefined, f: FeatureInput, ctx: FeatureCompileCtx, out: { hit: { kind: 'weapon' | 'implement'; values: string[] } | null }): void {
  if (!parsed) return;
  const before = out.hit;
  for (const m of parsed.modifiers) if (m.predicate) m.predicate = resolveChosenScope(m.predicate, f, ctx, out);
  if (out.hit !== before && parsed.manual && (CHOSEN_SCOPE.test(parsed.manual) || GROUP_CHOICE.test(parsed.manual.trim()))) delete parsed.manual;
}

/** The sentence that MAKES the choice ("Choose a weapon group.", "Choose a type of implement."). It was classified
 *  `noPlayEffect` / `none.builderSide` — "the builder already handled it" — which was false while nothing carried
 *  the group into play. Once the scope binds, the sentence is an automated line naming what it bound to. */
const CHOICE_SENTENCE = /^choose\s+(?:a|an|one)\b[^.]*\b(?:weapon\s+group|type\s+of\s+implement|implement\s+type|weapon)\b/i;

/** pass69 finding 6: a sentence whose whole content is a modification of a named power's printed field. */
const POWER_FIELD_MODIFICATION = /^your\s+[a-z' -]{2,40}?\s+powers?\s+(?:deals?\s+[a-z]+\s+damage|gains?\s+the\s+[a-z]+\s+keyword|has\s+the\s+[a-z]+\s+keyword)\b/i;

function riderShaped(p: Predicate, wield = false): boolean {
  switch (p.kind) {
    case 'and': return p.all.every(q => riderShaped(q, wield));
    case 'or': return p.any.every(q => riderShaped(q, wield));
    // 0.8.294 (1tnpsWT4XPuSORbRm05u): a NEGATED build-time scope is still a build-time scope —
    // "while you are wearing cloth armor or no armor and AREN'T USING A SHIELD" (Unarmored Defense). The `not` fell
    // to the situational default, the builder-ruled +2 AC compiled as an engine modifier on top of the stamped AC
    // that already carried it, and every monk stood two AC too high all run long.
    case 'not': return riderShaped(p.p, wield);
    // 0.8.351 (O-WEAPONS): "a one-handed versatile weapon in two hands" (Scrappy) is the sheet's "versatile:damage" bucket,
    // which the sheet now applies only in the two-hand grip (powerMath `twoHandGrip`) — the stamp, not a second modifier.
    case 'self.wielding': return wield || p.what === 'twoHanded' || p.what === 'oneHanded' || p.what === 'offhand' || p.what === 'twoWeapons' || p.what === 'versatileTwoHands';
    // The armor worn is a prerequisite the builder checked at save ("+1 AC while wearing chainmail" is a flat
    // "+1 AC" statadd on Armor Specialization); it counts only for the defense-shaped bonuses.
    case 'self.armor': return wield;
    // The whole label must be the group choice — a compound label ("in dim light; with a weapon from that
    // group") carries a scope the stamp could not resolve.
    case 'manual': return GROUP_CHOICE.test(p.label.trim());
    default: return RIDER_KINDS.has(p.kind);
  }
}

/** A standing number's scope the builder settles at save: none, the wield, the armor worn (and their combinations). */
function standingShaped(p: Predicate): boolean {
  switch (p.kind) {
    case 'always': case 'self.wielding': case 'self.armor': return true;
    case 'and': return p.all.every(standingShaped);
    case 'or': return p.any.every(standingShaped);
    case 'not': return standingShaped(p.p);
    default: return false;
  }
}

/** A save, speed or initiative bonus under a scope the stamp's unconditional number never carries. */
const scopedStandingNumber = (m: Modifier): boolean => ((m.applies === 'save' || m.applies === 'speed' || m.applies === 'initiative') && !standingShaped(m.predicate))
  // 0.8.351 (O-GRAMMAR-B item 2): no rule node stamps a shift's extra square (Moving Perfection) — always the grammar's.
  || m.applies === 'shiftDistance';

/**
 * 0.8.331 review (fix-grammar-1003 #1): a sentence the stamp would own but for a scoped save/speed/initiative bonus —
 * "+2 feat bonus to Will and saving throws against effects that make you dazed …" (Indomitable Will), "+1 racial bonus
 * to Reflex and a +2 racial bonus to saving throws against ongoing fire damage" (Embersoul). The defense (or the
 * unconditional save) IS in the stamp; the scoped save is not. Returns the stamp's share, which the grammar drops so it
 * is not counted twice, or null when the sentence is not split that way.
 */
function stampShare(sentence: string, standing: StandingModifiers | null): Modifier[] | null {
  if (!standing || !standing.modifiers.some(scopedStandingNumber)) return null;
  const rest = standing.modifiers.filter(m => !scopedStandingNumber(m));
  if (!rest.length || !builderOwns(sentence, { ...standing, modifiers: rest })) return null;
  return rest;
}

/**
 * Does the builder's stamp already carry this sentence? With rule nodes on
 * the element, the interpreter stamps an UNCONDITIONAL statadd and fails
 * closed on a conditional one (attackRiders.ts: "situational bonuses never
 * stamp"). So a bonus to defenses, skills, speed, initiative or saves is the
 * stamp's when its scope is one the builder settled at save — none, the
 * wield, the armor worn (Two-Weapon Defense's "+1 AC; +1 Reflex", Armor
 * Specialization's "+1 AC") — and an attack or damage bonus is the stamp's
 * when its scope is one the rider export resolves (weapon, implement, kind,
 * basic, usage, class, keyword, defense, group, hands). A situational scope
 * (bloodied, adjacent, flanking, charging, dim light…) is the grammar's on
 * every kind of bonus: the stamp never carried it (S2a, review finding 1).
 */
function builderOwns(sentence: string, standing: StandingModifiers | null): boolean {
  // pass69 synergy GAP-2: a bonus whose occasion is the ROLL — "When you hit with a melee basic attack, you gain
  // a +2 item bonus to the damage roll" (Bracers of Mighty Striking) — is never the stamp's either: the rider
  // export's own rule is that situational bonuses never stamp. Deferring to a stamp that fails closed dropped
  // the bonus from BOTH surfaces, so it is the engine's, and its `basic` scope is one the engine can test.
  if (/^(?:when|whenever)\s+you\s+(?:hit|score a hit|damage)\b/i.test(sentence.trim())) return false;
  if (standing) {
    // SC2: a bonus scoped to the attacks it counts against ("+2 to all defenses against opportunity attacks") is the
    // engine's — the stamp never carried an `against` scope.
    if (standing.modifiers.some(m => m.against)) return false;
    const passive = standing.modifiers.every(m => m.applies === 'defense' || m.applies === 'skill' || m.applies === 'speed' || m.applies === 'initiative' || m.applies === 'save');
    // 0.8.331 review (fix-grammar-1003 #1): the stamp's save, speed and initiative numbers are the UNCONDITIONAL totals —
    // a scoped bonus ("+2 to saving throws against ongoing fire damage", a keyword scope) never folds into them
    // (interpreter isNarrativeConditional). Only none / the wield / the armor worn is settled at save for those.
    if (standing.modifiers.some(scopedStandingNumber)) return false;
    return standing.modifiers.every(m => riderShaped(m.predicate, passive));
  }
  // SC2: a sentence whose bonus carries a clock ("When you hit a target you have designated…, you gain a +1 bonus to all
  // defenses … until the end of your next turn" — Predator's Hide) is the engine's, whatever bonus words it holds: the
  // stamp carries standing numbers only. A grant that opens with "If" or "Once per day" is still the builder's.
  if (/\buntil the (?:end|start) of\b|\bsave ends\b|\bthis turn\b/i.test(sentence)) return false;
  // 0.8.331 review (fix-grammar-1003 #1): a scoped save bonus the reader could not take ("a feat bonus equal to your
  // Constitution modifier to saving throws against poison effects") is not in the stamp's unconditional number either.
  if (/\bsaving throws? (?:against|to end|made to end)\b/i.test(sentence)) return false;
  // Nor is a bonus held to a moment or a state other than the wield or the armor ("During the first round of an
  // encounter, …", "While in animal form …") — the stamp is the standing number.
  if (/^(?:during|while)\b/i.test(sentence.trim()) && !/\b(?:wearing|wield(?:ing)?|using a shield)\b/i.test(sentence)) return false;
  return BUILDER_SHAPED.some(re => re.test(sentence));
}

/** 0.8.330 (lane pn-wrong-auto-3): a SKILL bonus behind a `manual` leaf ("+2 to Stealth checks while in dim light") was given
 *  the 'manual' verdict — "control: …", a switch the seat would offer — but no skill roll ever asks: `skillBonus` adds only
 *  the unconditional modifiers, and the `SkillCheck` command carries no switch. The control did nothing and the bonus was
 *  never added. Until a skill roll can ask, such a bonus is said on the sheet (add it by hand) and not carried. */
/** 0.8.330 (skills) / 0.8.331 (owed item 6 — saving throws, speed, initiative): a modifier whose condition only a hand
 *  switch could judge, on a roll or a number nobody is ever asked to switch — the delve rolls saves and initiative and
 *  counts speed by itself. Kept, it read as a seat's control that was never offered; it is noted instead. */
const INERT_WHEN_MANUAL = new Set<Modifier['applies']>(['skill', 'save', 'speed', 'initiative']);
function splitInertSkillManual(mods: Modifier[]): { kept: Modifier[]; dropped: Modifier[] } {
  // 0.8.348 (D-GRAMMAR item 9): a hand switch whose words name a state the engine judges at the roll is that state now.
  mods = mods.map(rescueJudgeableManual);
  // 0.8.351 (O-GRAMMAR-B item 2): list items glued on as switches, the charge or run, the extra shift square, a named form
  // active, a devil's or a cursed creature's effect, a teleport on the turn (`rescueHandSwitch1105`).
  mods = mods.flatMap(rescueHandSwitch1105).flatMap(rescueStandingE);
  const dropped = mods.filter(m => INERT_WHEN_MANUAL.has(m.applies) && hasManualLeaf(m.predicate));
  return { kept: mods.filter(m => !dropped.includes(m)), dropped };
}
function inertSkillNote(dropped: Modifier[], scope: string | undefined): string {
  const when = scope ? ` (${scope.replace(/[.;,\s]+$/, '')})` : '';
  const out: string[] = [];
  const skillMods = dropped.filter(m => m.applies === 'skill');
  if (skillMods.length) {
    const skills = [...new Set(skillMods.map(m => m.skill ?? 'skill'))].join(', ');
    out.push(`the ${skills} bonus${when} is not added to the delve's skill rolls, which add only unconditional bonuses — add it by hand`);
  }
  const WHAT: Partial<Record<Modifier['applies'], string>> = { save: 'saving throw', speed: 'speed', initiative: 'initiative' };
  for (const k of ['save', 'speed', 'initiative'] as const) {
    if (!dropped.some(m => m.applies === k)) continue;
    out.push(`the ${WHAT[k]} bonus${when} is not added by the delve, which adds only the bonuses whose condition it can judge — add it by hand`);
  }
  return out.join('; ');
}

/**
 * 0.8.331 review (fix-grammar-1003 #5 — Amulet of Mental Resolve "+1 … to saving throws against charm effects and sleep
 * effects", Vistani Eye Amulet, Crown of Dust): a save, speed or initiative bonus the delve cannot judge is a bonus in
 * play, said — never re-read by the residual policy, whose families took its scope's words ("sleep", "skill challenge")
 * for an out-of-combat rule and filed it as no play effect (the sheet said nothing). A skill-only drop keeps its reading.
 */
function inertLine(source: string, kind: SheetLine['kind'], text: string, dropped: Modifier[], scope: string | undefined): SheetLine {
  const note = inertSkillNote(dropped, scope);
  if (!dropped.some(m => m.applies !== 'skill')) return notedLine(source, kind, text, note);
  const family = familyOf(note);
  return { source, kind, text, verdict: 'noted', via: 'grammar', family: isNoPlayEffect(family) ? 'modifier.permanentScoped' : family, note };
}

function hasManualLeaf(p: Predicate | undefined): boolean {
  if (!p) return false;
  switch (p.kind) {
    case 'manual': return true;
    case 'and': return p.all.some(hasManualLeaf);
    case 'or': return p.any.some(hasManualLeaf);
    case 'not': return hasManualLeaf(p.p);
    default: return false;
  }
}

/**
 * S4 (resource.pactBoon): the grammar read the whole sentence and found nothing to apply — every clause in
 * it is one of the rules the engine already enforces (the roll reveal's timing rules, and S4's designation
 * rules: how a curse or a quarry is placed, that it lasts the encounter, that its dice ride one hit a
 * round). A sentence like that is not a gap to report; it is accounted under residual rule 3. Anything the
 * grammar could NOT read still comes back as a note, so this never hides a real rule.
 */
function restatedRuleLine(source: string, kind: SheetLine['kind'], text: string): SheetLine {
  return { source, kind, text, verdict: 'noPlayEffect', via: 'residual', family: 'none.restatedRule', rule: RESIDUAL_RULE['none.restatedRule'], note: text };
}

function notedLine(source: string, kind: SheetLine['kind'], text: string, note: string, via: LineVia = 'grammar'): SheetLine {
  // A trigger diagnostic may contain only its head and omit the critical body.
  // Classify against the complete source before granting a no-play exemption.
  const combatCriticalRange = hasCombatCriticalRange(text);
  const family = familyOf(combatCriticalRange ? text : note);
  if (isNoPlayEffect(family)) {
    return { source, kind, text, verdict: 'noPlayEffect', via: 'residual', family, rule: RESIDUAL_RULE[family], note };
  }
  // SC1: the grammar has already failed to read this line — the residual policy gets its own read of the words
  // (a concept family had claimed them first: "Once during a short rest … regain hit points equal to your bloodied
  // value" is a heal by its words and a REST by its rule). An override's note is the entry's own statement and
  // is never re-read.
  if (via !== 'override' && !combatCriticalRange) {
    const residual = residualFamilyOf(note) ?? residualFamilyOf(text);
    if (residual) return { source, kind, text, verdict: 'noPlayEffect', via: 'residual', family: residual, rule: RESIDUAL_RULE[residual], note };
  }
  const visibleNote = combatCriticalRange && !note.includes(text) ? `${note}; unresolved source: ${text}` : note;
  return { source, kind, text, verdict: 'noted', via, family, note: visibleNote };
}

/** The element verdict from its lines (the audit's roll-up): no notes → automated
 *  (manual if any line is a control); every note a no-play-effect family →
 *  noPlayEffect; otherwise noted. */
export function rollupLines(lines: readonly SheetLine[]): LineVerdict {
  if (lines.some(l => l.verdict === 'noted')) return 'noted';
  // S2a: a control beside a residual line is a control (accounted and in the player's hands), not "no play effect".
  if (lines.some(l => l.verdict === 'manual')) return 'manual';
  return lines.some(l => l.verdict === 'noPlayEffect') ? 'noPlayEffect' : 'automated';
}

/** Count a seat's lines by verdict (the Start summary's headline). */
export function tallyLines(lines: readonly SheetLine[]): Record<LineVerdict, number> {
  const out: Record<LineVerdict, number> = { automated: 0, manual: 0, noPlayEffect: 0, noted: 0 };
  for (const l of lines) out[l.verdict] += 1;
  return out;
}

/** GRIND w15 (damage.vulnerableResist): a standing resistance the feature gives the creatures AROUND its owner —
 *  "Allies adjacent to you gain resist 3 necrotic and resist 3 radiant" (Majestic Presence), "Allies you can see
 *  have resist 5 necrotic while within 5 squares of you" (Celestial Resistance), "While adjacent to you, allies
 *  gain resist 2 to all damage" (Rune of Protection). The resistance itself parsed cleanly; it simply had no slot,
 *  because `Passives.resist` is the OWNER's and the standing path only ever accepted `who: 'self'`. `ZoneEffects
 *  .resist` is the slot the engine already applies to whoever stands inside an aura (types.ts:1021), the way S7's
 *  Spirit Boon rides the companion. Returns null when the RADIUS cannot be read from the who or the text ("each
 *  ally within your telepathy range" — Telepathic Bulwark), which stays a note rather than guessing a distance. */
function allyResistAura(
  name: string, effects: readonly Effect[], where: string,
): AuraDef | null {
  const rs = effects.filter((e): e is Extract<Effect, { kind: 'resist' }> => e.kind === 'resist');
  if (rs.length === 0 || rs.length !== effects.length) return null;
  if (rs.some(e => e.duration !== 'permanent' || e.ability !== undefined)) return null;
  const radii = new Set<number>();
  for (const e of rs) {
    const w = e.who ?? '';
    if (w === 'eachAdjacentAlly') { radii.add(1); continue; }
    const within = /^(?:each|one)Ally(?:OrSelf)?Within(\d+)$/.exec(w);
    if (within) { radii.add(parseInt(within[1], 10)); continue; }
    // 0.8.330: "allies" is `eachAlly` now (every ally); its radius is the scope's, read below, as the lone "ally" was.
    if (w !== 'ally' && w !== 'eachAlly') return null;
    const n = /\bwithin (\d+) squares? of you\b/i.exec(where);
    if (n) { radii.add(parseInt(n[1], 10)); continue; }
    if (/\badjacent to you\b/i.test(where)) { radii.add(1); continue; }
    return null;
  }
  if (radii.size !== 1) return null;
  return {
    id: `ally-resist:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, label: name, radius: [...radii][0],
    effects: { resist: rs.map(e => ({ type: e.type, value: e.value })), filter: 'ally' },
    text: where,
  };
}

// ── The compiler ──────────────────────────────────────────────────────────

/**
 * 0.8.348 D-RUNS (R4akWkDUfminJdEed57C — "Charge did not use applicable at-will attack"; Power of Skill and
 * the other domain feats: "You can use any power you have that is associated with this feat as a basic attack." —
 * Associated Powers: Divine Bolts, Overwhelming Strike, Righteous Brand, Valiant Strike): the cards stand in for a basic
 * attack on every occasion — a charge, an opportunity attack, a basic attack another power grants (`when 'any'`; a melee
 * card for a melee basic attack). The feat's skill bonus gives it rule nodes, and the sentence had been taken for the
 * builder's (automated, with nothing compiled behind it), so the compiler reads it before that test.
 */
function associatedBasicStandIn(s: string, f: FeatureInput): BasicStandIn | null {
  const t = s.trim().replace(/[.!]+$/, '');
  if (!/^you (?:can|may) use (?:any|a|each|the) powers? (?:(?:that )?you (?:have|know) (?:that (?:is|are) )?)?associated with this feat as (?:a|an) basic attack$/i.test(t)) return null;
  const powers = (f.associatedPowers ?? []).map(x => x.trim()).filter(Boolean);
  return powers.length ? { source: f.name, when: 'any', kind: 'melee', powers } : null;
}

/**
 * 0.8.295 (schema 64): the two printed shapes of a feat's basic-attack stand-in. A Greater Style feat's sentence needs
 * its Associated Powers list (none → the sentence stays a note, nothing is offered); its weapon scope is the header
 * the loop carries ("When you are attacking with a longsword, a rapier, or a short sword…"), a predicate when the
 * grammar read it, a note on the line when it did not.
 */
function basicStandInFrom(s: string, f: FeatureInput, carried: Predicate | null): BasicStandIn | null {
  const assoc = carried ? null : associatedBasicStandIn(s, f);
  if (assoc) return assoc;
  const t = s.trim().replace(/[.!]+$/, '');
  const hb = /^when (?:you make|making) an opportunity attack(?: with (?:a|an) ([a-z -]+?))?,?\s+you (?:can|may) use an at-will attack(?: power)?( that has the weapon keyword)? (?:instead of|in place of) (?:a |an )?(?:melee )?basic attack$/i.exec(t);
  if (hb) {
    const scope = hb[1] ? scopePredicate(`wielding a ${hb[1]}`, null) : null;
    return {
      source: f.name, when: 'opportunity', kind: 'melee', atWill: true, ...(hb[2] ? { weaponKeyword: true } : {}),
      ...(scope ? { predicate: scope } : hb[1] ? { scopeNote: `with a ${hb[1]} — the weapon scope is not enforced` } : {}),
    };
  }
  const gs = /^you (?:can|may) use a power associated with this feat (?:in place of|instead of) a melee basic attack when (making an opportunity attack|charging)$/i.exec(t);
  if (gs) {
    const powers = (f.associatedPowers ?? []).map(x => x.trim()).filter(Boolean);
    if (!powers.length) return null;
    const pred = carried && carried.kind !== 'manual' ? carried : null;
    return {
      source: f.name, when: /charging/i.test(gs[1]) ? 'charge' : 'opportunity', kind: 'melee', powers,
      ...(pred ? { predicate: pred } : {}),
      ...(carried && carried.kind === 'manual' ? { scopeNote: `scope not enforced: ${carried.label}` } : {}),
    };
  }
  return null;
}

/** 0.8.311: the weapon groups a trigger head names as its wield ("using a hammer or a mace", "with an axe, a
 *  hammer, or a pick", "wielding a heavy blade"), lowercase; empty when it names none. */
const WEAPON_GROUP_WORDS = ['axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade', 'mace', 'pick', 'polearm', 'sling', 'spear', 'staff', 'unarmed'];
export function weaponGroupsNamed(head: string): string[] {
  const m = /\b(?:using|with|wielding)\s+(?:an?\s+)?((?:(?:an?\s+)?(?:axe|bow|crossbow|flail|hammer|heavy blade|light blade|mace|pick|polearm|sling|spear|staff|unarmed)(?:\s*,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+)?)+)\b/i.exec(head.toLowerCase());
  if (!m) return [];
  return WEAPON_GROUP_WORDS.filter(g => new RegExp(`\\b${g}\\b`).test(m[1]));
}

export function compileFeature(f: FeatureInput, ctx: FeatureCompileCtx): CompiledFeature {
  // 0.8.330 (lane pn-wrong-auto-3): an item Property's "with this weapon" is bound to the item, any other text's dropped.
  const out = bindOwnItemWeapon(compileFeatureBody(f, ctx), f.kind === 'itemProperty' ? f.name : null);
  // 0.8.353 (O-LEADERS2): after-compile fix-ups (Helm of Able Defense's first-turn clock).
  const fix = fixLeaderFeature1106(String(f.text ?? ''), out.triggers);
  if (out.lines.some(l => l.verdict === 'noted' && fix.cleared(l.note ?? l.text))) {
    const lines = out.lines.map(l => l.verdict === 'noted' && fix.cleared(l.note ?? l.text) ? { ...l, verdict: 'automated' as const, via: 'grammar' as const } : l);
    return { ...out, lines, verdict: rollupLines(lines), notAutomated: lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text) };
  }
  return out;
}

function compileFeatureBody(f: FeatureInput, ctx: FeatureCompileCtx): CompiledFeature {
  const base: CompiledFeature = {
    id: f.id, name: f.name, kind: f.kind, verdict: 'automated', via: 'empty', lines: [], notAutomated: [],
    triggers: [], modifiers: [], features: [], auras: [], powers: [], resist: [], vulnerable: [],
  };
  const className = (ctx.className ?? '').toLowerCase();

  // SC2: a feat that rewrites a class feature the override table builds (Lethal Hunter's d8s, Agile Superiority's
  // Dexterity) — the feature's entry reads it from `ctx.featNames`; the feat's own line says so.
  if (f.kind === 'feat') {
    const rw = FEAT_REWRITES.find(r => r.name === f.name.toLowerCase().trim());
    if (rw) {
      const lines: SheetLine[] = [{ source: f.name, kind: f.kind, text: f.text ?? rw.note, verdict: 'automated', via: 'override', note: rw.note }];
      return { ...base, via: 'override', overrideKey: rw.modifies, lines, verdict: 'automated' };
    }
  }

  // ── 1. The override table (prose the grammar cannot express; each entry states why) ──
  const def = featureByName(f.name, className);
  if (def) {
    const data = def.build({
      level: ctx.level, abilities: ctx.abilities, className,
      ...(ctx.featNames ? { featNames: ctx.featNames } : {}),
      ...(ctx.weaponGroups ? { weaponGroups: ctx.weaponGroups } : {}),
      ...(ctx.hasShield != null ? { hasShield: ctx.hasShield } : {}),
    });
    const manual = (data.modifiers ?? []).some(m => hasManualLeaf(m.predicate));
    // pass69 synergy GAP-4/5: another feature's printed rewrite of THIS one's trigger dice, applied here so any
    // class trigger can be modified by any feat that names it — not the one pair the Quarry entry knew about.
    const rewritten = new Set<string>();
    for (const t of data.triggers ?? []) for (const src of applyTriggerRewrites(t, ctx.triggerRewrites ?? [], ctx.abilities)) rewritten.add(src);
    const lines: SheetLine[] = [{
      source: f.name, kind: f.kind, text: def.label, verdict: manual ? 'manual' : 'automated', via: 'override', note: def.reason,
    }];
    for (const src of rewritten) lines.push({ source: f.name, kind: f.kind, text: `${def.label}: modified by ${src}`, verdict: 'automated', via: 'override', note: `${src} rewrites this feature's trigger (dice, uses or the bonus it grants)` });
    // SC1: a clause the entry automates in a DECIDED shape (Hunter's Quarry's dice on the first hit against the quarry
    // each turn, the seat moving the quarry by hand; Combat Challenge's mark on the attack's first target) or through
    // another compiler (the Healing Word family, the Channel Divinity pool, the power-point pool) is an automated line
    // that keeps its text as the note, so the seat and the audit read the shape.
    for (const n of data.automated ?? []) lines.push({ source: f.name, kind: f.kind, text: n, verdict: 'automated', via: 'override', note: n });
    for (const n of data.notAutomated ?? []) lines.push(notedLine(f.name, f.kind, n, n, 'override'));
    // 0.8.325: a clause the entry leaves to the residual policy (Blood Is Life's ally-given short-rest heal).
    for (const n of data.residual ?? []) {
      const family = residualFamilyOf(n) ?? 'none.outOfCombat';
      lines.push({ source: f.name, kind: f.kind, text: n, verdict: 'noPlayEffect', via: 'residual', family, rule: RESIDUAL_RULE[family], note: n });
    }
    return {
      ...base, via: 'override', overrideKey: def.key, lines, verdict: rollupLines(lines),
      notAutomated: lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text),
      triggers: data.triggers ?? [], modifiers: data.modifiers ?? [], features: data.features ?? [],
      auras: data.auras ?? [], powers: data.powers ?? [],
    };
  }

  // ── 2. The grammar, sentence by sentence ──
  // 0.8.341: the feature-conditional and named-power-benefit pre-passes (Battle Inspiration, Cruel Cut Style).
  // 0.8.348 (D-TRAITS): Serene Blade's "The number of temporary hit points increases to 5 + … at 11th level" (`temporaryHitPointTiers`).
  // 0.8.353 (O-GRAMMAR-E item 5 — Monastic Vampire): "These bonuses last until the end of your next turn." is the clock of the sentence before.
  const sourceText0 = f.text ? temporaryHitPointTiers(expandNamedPowerBenefits(applyFeatureConditionals(joinMarkDuration(joinBonusesLast(String(f.text))), ctx)), ctx.level) : f.text;
  // 0.8.351 (O-REROLL-A): the reroll sentences — action-point grants, the action point as a reroll's price, the bonuses to
  // another card's reroll (`rerollGrantText.ts readRerollFeature`) — are read first and taken out of the text.
  // 0.8.353 (O-REROLL-C): the partial-dice family with its scope (Brutal Tactics, Justice's Wrath, Pelor's Scepter's tier,
  // Manual of Ninjutsu, Vorpal Weapon, the action point's damage half …) — `rerollPartialText.ts`, read first.
  const partialRead = sourceText0 ? readRerollPartialFeature(String(sourceText0).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), f.name, { itemLevel: f.level ?? null, kind: f.kind }) : null;
  const rerolls0 = sourceText0 ? readRerollFeature(partialRead?.lines.length ? partialRead.rest : String(sourceText0).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), f.name, ctx.level ?? 1) : null;
  const rerolls = rerolls0 && partialRead?.lines.length
    ? { ...rerolls0, triggers: [...partialRead.triggers, ...rerolls0.triggers], features: [...partialRead.features, ...rerolls0.features], lines: [...partialRead.lines, ...rerolls0.lines] }
    : rerolls0;
  const rerollLines: SheetLine[] = (rerolls?.lines ?? []).map(l => ({ source: f.name, kind: f.kind, text: l.text, verdict: l.verdict, via: 'grammar', ...(l.note ? { note: l.note } : {}), ...(l.family ? { family: l.family } : {}) }));
  const sourceText = rerolls && rerollLines.length ? rerolls.rest : sourceText0;
  const sentences = splitSentences(sourceText ? applyFeatureLevelTails(resolveBonusEquals(sourceText, ctx.abilities), ctx.level) : sourceText);
  if (rerolls && rerollLines.length) { base.triggers.push(...rerolls.triggers); base.modifiers.push(...rerolls.modifiers); base.features.push(...rerolls.features); }
  if (sentences.length === 0) {
    if (!rerollLines.length) return base;
    return { ...base, lines: rerollLines, verdict: rollupLines(rerollLines), via: 'grammar', notAutomated: rerollLines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text) };
  }
  // 0.8.351 (O-LEADERS): whole-feature readers (leaderGrammar1105) — Elemental Breach (the type is asked when each fight
  // begins, then its two answers), Exposing Oath (resist ignored on the oath target), Holy Ardor (the oath's doubles crit).
  // 0.8.353 (O-LEADERS2): this lane's whole-feature readers first (leaderGrammar1106) — the uses-per-encounter features, the
  // event-driven extra uses, Lucky Start and Sense Threat.
  {
    const mine = leaderWholeFeature1106(String(f.text ?? ''), f.name, ctx.level ?? 1);
    if (mine) {
      const lines: SheetLine[] = [
        ...mine.automated.map(n => ({ source: f.name, kind: f.kind, text: n, verdict: 'automated' as const, via: 'grammar' as const, note: n })),
        ...mine.noted.map(n => ({ source: f.name, kind: f.kind, text: String(f.text ?? n), verdict: 'noted' as const, via: 'grammar' as const, note: n })),
        ...(mine.residual ?? []).map(r => ({ source: f.name, kind: f.kind, text: r.text, verdict: 'noPlayEffect' as const, via: 'residual' as const, family: r.family, rule: RESIDUAL_RULE[r.family], note: r.text })),
      ];
      return { ...base, via: 'grammar', lines, verdict: rollupLines(lines), notAutomated: lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text), triggers: mine.triggers, features: mine.features };
    }
  }
  {
    const whole = leaderWholeFeature(String(f.text ?? ''), f.name);
    if (whole) {
      const lines: SheetLine[] = [
        ...whole.automated.map(n => ({ source: f.name, kind: f.kind, text: n, verdict: 'automated' as const, via: 'grammar' as const, note: n })),
        // Said as noted whatever family the residual policy would give the words (a by-hand line, not a builder one).
        ...(whole.noted ?? []).map(n => ({ source: f.name, kind: f.kind, text: String(f.text ?? n), verdict: 'noted' as const, via: 'grammar' as const, note: n })),
      ];
      return { ...base, via: 'grammar', lines, verdict: rollupLines(lines), notAutomated: lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text), triggers: whole.triggers, features: whole.features };
    }
  }
  const foldedSaves = foldSaveSentences(sentences);
  const lines: SheetLine[] = [...rerollLines];
  const key = featureKeyOf(f.name);
  let anyBuilder = false;
  let anyGrammar = rerollLines.length > 0;
  /** A scope carried from "When you are attacking with a flail, you gain the following benefits" into what follows,
   *  for as many sentences as it promised ("two benefits"), and never past an "In addition" / "Also". */
  let carried: Predicate | null = null;
  let carriedLeft = 0;
  /** pass69 (epic delve GAP-1): set when a chosen-scope clause bound, so the "Choose a …" sentence can say so. */
  const chosenScope: { hit: { kind: 'weapon' | 'implement'; values: string[] } | null } = { hit: null };
  const standingOpts = { sourceLabel: f.name, itemName: f.kind === 'itemProperty' ? f.name : null, level: ctx.level };
  /** 0.8.331: the feature printed "… from only one of them (the ally's choice)" (`ONE_AMONG_OWNERS`). */
  let oneAmongOwners = false;
  /** S2b: the trigger the previous sentence compiled, for "If you do so, …" continuations. */
  let prevTrigger: TriggerDef | null = null;
  let curTrigger: TriggerDef | null = null;
  // 0.8.339 (Mcsi0ZwR #2 — Sniper Action): "If the attack hits, you can shift 1 square" rides the sentence
  // before it ("When you spend an action point to make a ranged basic attack and you have combat advantage…"). When
  // THAT head is not understood, the rider is not a free-standing "whenever you hit" trigger — it fired on every hit
  // (the shift after Surefooted Retort). The rider is noted with its head instead.
  let headNotUnderstood = false;
  /** 0.8.351 (O-SIGHT-OA, Enmity's Eye): "When you use <power> against your <designated creature>, …" — the "when you do
   *  so" the sentences after it are held to (`designatedPowerFollowUp`). */
  let designatedUse: DesignatedUse | null = null;

  /** 0.8.351 (O-LEADERS): the first trigger index a "… or paragon path …" sentence compiled (closed at the next sentence). */
  let pathMarkFrom: number | null = null;
  const closePathMark = (): void => { if (pathMarkFrom == null) return; for (const t of base.triggers.slice(pathMarkFrom)) markParagonPathClass(t); pathMarkFrom = null; };
  let lastSentenceText = '';
  for (const sentence of sentences) {
    const prevSentenceText = lastSentenceText;
    lastSentenceText = sentence;
    closePathMark();
    prevTrigger = curTrigger;
    curTrigger = null;
    // 0.8.354 (riuKjlpJEecMynGdq2rK — Resplendent Gloves: "When you hit an enemy with an attack power that targets
    // Will, the attack deals 2 extra damage. IF IT'S AN ILLUSION ATTACK, one target you hit (your choice) also grants
    // combat advantage to you until the end of your next turn."): a sentence about the attack the sentence BEFORE it is
    // about is a rider on that hit — the same head, with the keyword added — not an event of its own. Read alone it had
    // been "an enemy attacks you", and the gloves handed combat advantage to every enemy that swung at their wearer.
    {
      const rider = keywordAttackRider(sentence);
      if (rider) {
        const head: TriggerDef | null = prevTrigger;
        const body = rider.body.replace(/^one (?:target|enemy|creature) (?:you hit|hit by (?:the|that) attack)(?: \(your choice\)| of your choice)?(?: also)?\s+/i, 'the target ');
        const once = body !== rider.body;
        const rr = head && head.when === 'hit' && head.who === 'self' && !head.also
          ? parseEffectText(`${body.replace(/[.]+$/, '')}.`, { who: 'trait', keywords: [], sourceLabel: f.name, answers: true }) : null;
        if (head && rr && rr.effects.length > 0 && rr.notAutomated.length === 0) {
          anyGrammar = true;
          const t: TriggerDef = {
            when: 'hit', who: 'self',
            filter: { ...(head.filter ?? {}), keyword: rider.keywords, ...(once ? { oncePerAttack: true } : {}) },
            then: { effects: rr.effects },
            actionCost: 'none', auto: true, label: f.name, feature: `${key}Rider`,
          };
          base.triggers.push(t);
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar',
            note: `rides the hit the sentence before it names, when the attack has the ${rider.keywords.join(' or ')} keyword${once ? '; with several targets hit, the first one hit takes it (the choice is not offered)' : ''}` });
          curTrigger = head;
        } else {
          lines.push(notedLine(f.name, f.kind, sentence, `${sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '')} (rides the attack the sentence before it names)`));
        }
        continue;
      }
    }
    if (headNotUnderstood && /^(?:if|when) (?:the|that|this) attack (?:hits|misses|deals|is)\b/i.test(sentence.trim())) {
      lines.push(notedLine(f.name, f.kind, sentence, `${sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '')} (rides a trigger the grammar did not read)`));
      continue;
    }
    headNotUnderstood = false;
    // 0.8.353 (O-GRAMMAR-E item 5 — Seasoned Veteran: "This bonus increases by 1 for each ally within 5 squares of you who also has
    // this feat (maximum +5)."): the count of allies carrying the same feat (its flag), on the bonuses the sentence before made.
    {
      const more = alliesWithFeatSentence(sentence, featureKeyOf(f.name), base.modifiers, prevSentenceText);
      if (more) {
        anyGrammar = true;
        base.modifiers.push(...more);
        if (!base.features.includes(featureKeyOf(f.name))) base.features.push(featureKeyOf(f.name));
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: '+1 per ally within the range who has this feat, counted when the roll is made' });
        continue;
      }
    }
    if (foldedSaves.has(sentence)) {
      lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'the save that ends the penalty, read with the sentence before it (save ends)' });
      curTrigger = prevTrigger;
      continue;
    }
    // 0.8.348 (D-TRAITS, a user's revenant): Unnatural Vitality — conscious and dazed while dying (`traitSentences.ts`).
    {
      const cw = consciousWhileDyingSentence(sentence);
      if (cw) {
        anyGrammar = true;
        if (cw.flag && !base.features.includes(cw.flag)) base.features.push(cw.flag);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: cw.note });
        continue;
      }
      // 0.8.362 (E2, a user's revenant — 5HGIt2Ib): the feats that extend it — Death's Quickening's minor action,
      // Ghostly Vitality's move and minor, Fierce Vitality's second failed save, Unkillable.
      const cx = consciousDyingExtensionSentence(sentence, f.name);
      if (cx) {
        anyGrammar = true;
        for (const flag of cx.flags) if (!base.features.includes(flag)) base.features.push(flag);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: cx.note });
        continue;
      }
      // 0.8.362 (E2, a user's revenant): "While you have 0 or fewer hit points, you gain insubstantial" (Ghostly
      // Vitality, Psionic Discorporation) — laid with the dying condition, lifted with it.
      const wd0 = whileDyingConditionSentence(sentence);
      if (wd0) {
        anyGrammar = true;
        if (wd0.flag && !base.features.includes(wd0.flag)) base.features.push(wd0.flag);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: wd0.note });
        continue;
      }
      // 0.8.362 (E2, a user's revenant): Superior Will — "if you are dazed or stunned, you can make a saving throw at
      // the start of your turn to end that effect, even if the effect doesn't normally end on a save".
      // 0.8.362 (E2, a user's Fey Charge): "replace up to 5 squares of your charge movement with teleportation".
      const ct = chargeTeleportSentence(sentence);
      if (ct) {
        anyGrammar = true;
        if (ct.flag && !base.features.includes(ct.flag)) base.features.push(ct.flag);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: ct.note });
        continue;
      }
      const sts = startTurnConditionSaveSentence(sentence);
      if (sts) {
        anyGrammar = true;
        for (const flag of sts.flags) if (!base.features.includes(flag)) base.features.push(flag);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: sts.note });
        continue;
      }
      // 0.8.363 (E, IAPhojSU): Quick Wild Shape — "You can use your wild shape power as a free action during
      // your turn." The named card's action, rewritten by the hero setup (`powerActions`).
      // 0.8.363 (E, NXh6logE): Fluid Form's "That power gains the beast form keyword while you are in beast
      // form" — the seat adds the keyword to the build's pick (client selectKeywordGrants.ts, "(in beast form)").
      if (/^(?:that|the chosen) power (?:gains|has) the beast form keyword while you are in beast form[.!]?$/i.test(sentence.replace(/\s+/g, ' ').trim())) {
        anyGrammar = true;
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'the power the build chose has the beast form keyword while you are in beast form (usable in beast form; out of it, unchanged)' });
        continue;
      }
      const pa = powerActionSentence(sentence, f.name);
      if (pa) {
        anyGrammar = true;
        (base.powerActions ??= []).push(pa);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `${pa.power} costs a ${pa.action} action${pa.ownTurnOnly ? ' on your own turn' : ''} (both ways, for a form the power enters and leaves)` });
        continue;
      }
      // 0.8.351 (O-TRAITS): Bladed Stalker's unarmed high crit, Bladestorm Technique's two-hand grants, a grant's own
      // reminder text, Serene Blade's Wisdom-for-AC as the builder's number (`oTraitSentences.ts`).
      const ot = !carried ? oTraitSentence(sentence, f.name, { hasBuilderRules: !!f.hasBuilderRules, afterGrant: !!base.weaponPropertyGrants?.length }) : null;
      if (ot) {
        anyGrammar = true;
        if (ot.modifiers?.length) base.modifiers.push(...ot.modifiers);
        if (ot.grants?.length) (base.weaponPropertyGrants ??= []).push(...ot.grants);
        lines.push(ot.verdict === 'noted' ? notedLine(f.name, f.kind, sentence, ot.note) : { source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: ot.via ?? 'grammar', note: ot.note });
        continue;
      }
      // 0.8.348 (D-TRAITS, Ruthless Killer): "instead of slowing the target you can instead choose for the target to be
      // immobilized …" — the hero setup seats the named card a second time with that Hit line (`conditionSwapFrom`).
      if (!carried && conditionSwapSentence(sentence)) {
        anyGrammar = true;
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'the named card is seated twice — the second, "<card> (' + f.name + ')", lays the other condition; press the one you want' });
        continue;
      }
      // 0.8.348 (D-TRAITS, Vampiric Action): an action-point trigger gated by the owner's own state ("if you have temporary
      // hit points or have more healing surges than your usual number …") — the ungated sentence through the ordinary
      // grammar, its triggers carrying the gate as `filter.ownerIs`. Only when the ungated sentence compiles to triggers.
      const gate = !carried ? ownerStateGate(sentence) : null;
      if (gate) {
        const sub = compileFeatureBody({ ...f, text: gate.sentence }, ctx);
        if (sub.triggers.length > 0) {
          anyGrammar = true;
          for (const t of sub.triggers) base.triggers.push({ ...t, filter: { ...(t.filter ?? {}), ownerIs: t.filter?.ownerIs ? { kind: 'and', all: [t.filter.ownerIs, gate.ownerIs] } : gate.ownerIs } });
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `only if ${gate.words}` });
          continue;
        }
      }
      // 0.8.348 (D-TRAITS, Improved Monk Unarmed Strike): the named weapon's die (the hero setup hands it to the power math).
      const wd = !carried ? weaponDieSentence(sentence) : null;
      if (wd) {
        anyGrammar = true;
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `your ${wd.weapon} rolls ${wd.die}` });
        continue;
      }
      // 0.8.348 (D-TRAITS, Claw Gloves): extra damage in beast form against an enemy granting combat advantage.
      const bf = !carried ? beastFormAdvantageDamage(sentence, f.name) : null;
      if (bf) {
        anyGrammar = true;
        base.modifiers.push(bf.modifier);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: bf.note });
        continue;
      }
      // 0.8.348 (D-TRAITS): a weapon property the sentence gives a weapon it names (Halfling Short Bow Hunter, Brutal
      // Bludgeon, Deadeye Slinger's high crit). The rest of the sentence, if any, keeps its own reading below.
      const wg = !carried ? weaponPropertyGrantSentence(sentence, f.name) : null;
      if (wg) {
        anyGrammar = true;
        (base.weaponPropertyGrants ??= []).push(...wg.grants);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: wg.note });
        if (wg.rest) lines.push(f.hasBuilderRules ? { source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'builder', note: wg.rest } : notedLine(f.name, f.kind, sentence, wg.rest));
        continue;
      }
    }
    if (carried && (carriedLeft <= 0 || /^(?:in addition|also|additionally|furthermore|finally)\b/i.test(sentence))) { carried = null; carriedLeft = 0; }
    // 0.8.348 (D-TRAITS): "Once per round immediately after X, Y" (Serene Blade) is "Once per round, when X, Y".
    // 0.8.348 (D-WEAPONS, Whirling Slayer): "In addition, once per round when …" gets the budget's comma (weaponFeatureRules.ts).
    const prepped0 = budgetHeadComma(onceImmediatelyAfterAsWhen(substituteAbilityCounts(applyLevelScaling(sentence, ctx.level), ctx.abilities, ctx.level)));
    // Coverage batch 3b: "Any enemy that hits you with a ranged attack takes 1d12 fire damage" is the standing trigger
    // "Whenever an enemy hits you with a ranged attack, it takes 1d12 fire damage" (see `retaliationAsHead`).
    // 0.8.363 (E, 95lkHNlq): Marked Scourge's "you can add your Wisdom modifier to your damage roll against an enemy marked
    // by you" — extra damage on a hit (`addAbilityToDamageAsHit`).
    const prepped = retaliationAsHead(prepped0) ?? extraDamageTailAsHead(prepped0) ?? addAbilityToDamageAsHit(prepped0) ?? trailingHitAsHead(prepped0) ?? attackAgainstAsHit(prepped0) ?? prepped0;
    // 0.8.351 (O-LEADERS, Dark Menace (Hybrid)): "… or paragon path …" — the triggers this sentence compiles carry the path's
    // class word (`markParagonPathClass`), bound by the hero setup to the character's own path powers.
    if (namesParagonPathAttack(prepped0) && attackAgainstAsHit(prepped0)) pathMarkFrom = base.triggers.length;
    let standing = parseStandingModifier(prepped, { ...standingOpts, carried });
    // pass69 (epic delve GAP-1): bind a chosen-scope clause to the group/type the build chose (or, failing a
    // recorded choice, to what the character wields or carries) before anything reads the predicate's shape.
    bindChosenScope(standing, f, ctx, chosenScope);
    if (designatedUse) {
      const fu = designatedPowerFollowUp(prepped, designatedUse, f.name);
      if (fu) {
        anyGrammar = true;
        base.modifiers.push(...fu.modifiers);
        base.triggers.push(...fu.triggers);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: fu.note });
        continue;
      }
    }
    // 0.8.351 (O-GRAMMAR-B item 2): the hand switches this lane reads are read BEFORE the stamp's share is judged, so an
    // unconditional bonus they free (Cosmic Experience's +5 initiative) is the builder's stamp on a seat with rule nodes —
    // never counted twice — and a scoped one (Seasoned Veteran's save against fear) the grammar's.
    if (standing) {
      standing = { ...standing, modifiers: standing.modifiers.flatMap(rescueHandSwitch1105).flatMap(rescueStandingE) };
      // …and a save, speed or initiative bonus the rescue left with no scope at all is the stamp's on an element with rule
      // nodes even when the rest of the sentence keeps it the grammar's (Earthsoul's "+1 racial bonus to saving throws").
      if (f.hasBuilderRules) standing = { ...standing, modifiers: standing.modifiers.filter(m => !rescuedUnconditional(m)) };
    }
    // 0.8.331 review (fix-grammar-1003 #1): the stamp's share of a sentence split by a scoped save/speed/initiative bonus.
    const share = f.hasBuilderRules ? stampShare(sentence, standing) : null;
    if (share && standing) standing = { ...standing, modifiers: standing.modifiers.filter(m => !share.includes(m)) };
    const shareNote = share ? `the scoped bonus is the delve’s; the rest (${share.map(m => m.applies).join(', ')}) is the builder’s stamp` : null;
    if (carried) carriedLeft -= 1;
    {
      // 0.8.348 D-RUNS: a feat's "use … associated with this feat as a basic attack" is not the builder's (see above).
      const assoc = carried ? null : associatedBasicStandIn(prepped, f);
      if (assoc) {
        (base.basicStandIns ??= []).push(assoc);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `${(assoc.powers ?? []).join(', ')}: in place of a melee basic attack (a charge, an opportunity attack, a granted basic attack)` });
        continue;
      }
    }
    // 0.8.348 (D-LEADERS, Strength in Numbers): "You and any ally adjacent to you gain a bonus to saving throws equal to the
    // number of allies adjacent to you" — a radius-1 aura whose save bonus is counted at the roll. The builder's "+1 per ally
    // adjacent" node is conditional and stamps nothing, so the sentence is the grammar's even with rule nodes.
    {
      const aura = countedSaveAura(sentence, f.name);
      if (aura) {
        anyGrammar = true;
        base.auras.push(aura);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: "you and each adjacent ally: + the number of allies adjacent to you on saving throws (counted at the roll; another aura's save bonus does not stack with it — the higher one counts)" });
        continue;
      }
    }
    if (f.hasBuilderRules && (builderOwns(sentence, standing) || (f.kind !== 'itemProperty' && SURGE_COUNT_SENTENCE.test(sentence) && !/\buntil\b|\bsave ends\b/i.test(sentence)))) {
      anyBuilder = true;
      lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'builder' });
      // 0.8.330 (Ioun Stone of Allure, Gauntlets of Ogre Power): what the standing reader read but no roll takes
      // ("Charisma ability checks") is not the stamp's either — no rule node stamps an ability check — so it is reported
      // (or accounted by the residual policy) beside the builder's line, as it is on the grammar's.
      if (standing?.unslotted) lines.push(notedLine(f.name, f.kind, sentence, standing.unslotted));
      continue;
    }
    // pass69 finding 6: a sentence that MODIFIES a named power's printed field — "Your Dragon Breath power deals
    // fire damage" (the element choice every Dragonborn carries), "Your X power gains the fire keyword". The
    // element carries the rule node that says so (`modify`), and the runtime now applies every such node to the
    // card's fields before it compiles, so the sentence IS carried. It was classified `none.builderGrant` — a
    // verdict that asserts "the builder already resolved this" — while nothing did: doubly wrong, per-clause and
    // per-feature. Without a `modify` node on the element the sentence is not owned and keeps the reading it had.
    // pass69 review: a sentence that REWRITES another feature's trigger — "The extra damage dice from your
    // Hunter's Quarry class feature increase from d6s to d8s" (Lethal Hunter), "Sneak Attack dice increase to
    // d8s" (Backstabber), "You gain a bonus to Sneak Attack damage equal to your Strength modifier" (Brutal
    // Scoundrel). `applyTriggerRewrites` lands it on the named feature's trigger when THAT feature compiles, so
    // the sentence is carried and its line is automated. Before pass69 only Lethal Hunter's was, by NAME, through
    // a rewrite table; the others were notes.
    {
      const rw = triggerRewritesFrom([{ name: f.name, text: sentence }]);
      if (rw.length > 0) {
        anyGrammar = true;
        lines.push({
          source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar',
          note: rw.map(r => `rewrites ${r.target}: ${r.saveBonus ? `+${r.saveBonus} to the saving throws it grants` : r.extraUses ? `+${r.extraUses} use${r.extraUses > 1 ? 's' : ''} per encounter${r.oncePerTurn ? ', once per turn' : ''}` : r.addValue ? `+${r.addValue.amount} to the ${r.addValue.applies.map(a => (a === 'tempHp' ? 'temporary hit points' : `${a} bonus`)).join(' and ')} it grants` : r.dieSize ? `d${r.dieSize} dice` : `+ the ${r.ability} modifier`}`).join('; '),
        });
        for (const r of rw) if (r.unread?.length) lines.push(notedLine(f.name, f.kind, sentence, `+${r.addValue?.amount ?? ''} to the ${r.unread.join(' and ')} granted by ${r.target} is not applied — add it by hand`));
        continue;
      }
    }
    // 0.8.348 (D-LEADERS): Lend Health — the ally healed through the owner's surge-heal uses the owner's surge value when it
    // is higher (`lendHealth`, read by `heal`).
    {
      if (lendHealthFlag(sentence)) {
        anyGrammar = true;
        if (!base.features.includes('lendHealth')) base.features.push('lendHealth');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'an ally healed by a healing surge through your power uses your surge value when it is higher' });
        continue;
      }
      // Shared Healing (feat): the user pays the ally's surge, offered as Chauntea's Comfort is; another willing ally paying
      // is said.
      const shared = sharedHealingTrigger(sentence, f.name, key);
      if (shared) {
        anyGrammar = true;
        base.triggers.push(shared.trigger);
        lines.push(shared.automated ? { source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: shared.note } : notedLine(f.name, f.kind, sentence, shared.note));
        continue;
      }
    }
    // 0.8.332 (5q7iSrscb83CUyYVhOXR #12 — Polearm Momentum): "Whenever you use a polearm or a spear attack to
    // push or slide a target 2 or more squares, you can also knock that target prone at the end of the forced movement."
    // A standing rider on the owner's forced moves (`Passives.forcedMoveProne`, read where the move ends).
    {
      const fp = forcedMovePronePassive(sentence, f.name);
      if (fp) {
        anyGrammar = true;
        (base.forcedMoveProne ??= []).push(fp);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `a ${fp.moves.join(' or ')} of ${fp.minSquares}+ squares by a ${weaponGroupsIn(fp.predicate).join(' or ')} attack knocks the target prone where it lands` });
        continue;
      }
    }
    // 0.8.331 (5q7iSrscb83CUyYVhOXR #12 — Fierce Thrasher Form; Tactical Adept): a standing increase to the
    // distance of the owner's own pushes, pulls and slides, scoped to the powers the sentence names
    // (`ModifierApplies 'forcedDistance'`, read where a forced move's distance is counted).
    // 0.8.344 (SsOeLwRvZhOICiNhVotn #4 — Ring of Giants): "Gain a +2 bonus to critical hit damage per
    // enhancement bonus of the weapon you wield" — a bonus on critical hits only (`critDamage`, attack.ts `critExtras`),
    // times the weapon's +N. The builder had folded it into every damage roll as a flat +2.
    {
      const cd = critDamageModifier(sentence, f.name);
      if (cd) {
        anyGrammar = true;
        base.modifiers.push(cd);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `+${cd.value}${cd.perEnhancement ? ' per plus of the wielded weapon' : ''} to the damage of critical hits only` });
        continue;
      }
    }
    // 0.8.344 (SsOeLwRvZhOICiNhVotn #5 — Surprising Charge): "When you make a charge attack against a target
    // that is granting combat advantage to you, the attack deals 1[W] extra damage if you hit with a light blade or a
    // spear" — extra damage ON the charge attack's hit (a damage modifier with its dice, scoped by the charge, the
    // combat advantage and the weapon), not a packet after the charge.
    {
      const ce = chargeExtraDamageModifier(sentence, f.name);
      if (ce) {
        anyGrammar = true;
        base.modifiers.push(ce.modifier);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: ce.note });
        continue;
      }
    }
    {
      const fd = forcedDistanceModifier(sentence, f.name);
      if (fd) {
        anyGrammar = true;
        base.modifiers.push(fd);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `+${fd.value} square${fd.value > 1 ? 's' : ''} to ${(fd.forcedMoves ?? ['push', 'pull', 'slide']).join(', ')} distances` });
        continue;
      }
    }
    // 0.8.331 (lane items-owed-1003 — Inspiring Presence): the stacking sentence "If the ally can see multiple warlord
    // allies who have this class feature, the ally regains hit points from only one of them (the ally's choice)" is read
    // onto this feature's triggers as `filter.oneAmongOwners` (applied after the loop). Tactical Presence prints the
    // same sentence ("he or she gains the bonus from only one of them") and is the override table's (a power bonus).
    if (ONE_AMONG_OWNERS.test(sentence.trim())) {
      oneAmongOwners = true;
      anyGrammar = true;
      lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'several copies answering one event: only the one that heals most answers (the ally’s choice, made for it)' });
      continue;
    }
    if ((f.builderRuleTags ?? []).includes('modify') && POWER_FIELD_MODIFICATION.test(sentence.trim())) {
      anyBuilder = true;
      lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'builder', note: 'applied to the named power\u2019s printed fields' });
      continue;
    }
    /**
     * A feat's leave NOT TO PROVOKE for an attack it names — Staff Expertise (HotFL/HotFK): "In addition, when
     * you make a ranged or an area attack with a staff as an implement, you don't provoke opportunity attacks
     * for doing so." RC p.246 lists a ranged or area attack made with an enemy adjacent among the actions that
     * provoke; this sentence is the printed exception, and the drow druid's Magic Stones kept provoking through
     * a quarterstaff (tracker WllWOhELRMlguqjGtKps). It is read BEFORE the residual policy, which
     * classified it `none.builderSide` on the words "as an implement" — a verdict that asserts the builder had
     * already handled it, while nothing had.
     */
    {
      const np = noProvokeAttackFrom(prepped, f, ctx, carried);
      if (np) {
        anyGrammar = true;
        if (np.entry) {
          (base.noProvokeAttacks ??= []).push(np.entry);
          if (np.entry.powerNames?.length && np.entry.fromDesignated) designatedUse = { powerNames: [...np.entry.powerNames], which: np.entry.fromDesignated };
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        } else {
          lines.push(notedLine(f.name, f.kind, sentence, np.scopeNote ?? sentence, 'grammar'));
        }
        continue;
      }
    }
    // The residual policy speaks first: a sentence in a no-play-effect
    // family (rests, rituals, languages; retraining and prerequisites; a
    // restated engine rule) is classified by its text, whatever the grammar
    // would make of its fragments.
    // 0.8.353 (O-MOVE-HEADS): the Reaving Axe feats' crit — prone, and the first stand-up before the end of your next turn
    // provokes (readers/provokesWhen-1106.ts).
    {
      const cp = critProneProvokes1106(prepped, f.name, carried && carried.kind !== 'manual' ? carried : null);
      if (cp && !(carried && carried.kind === 'manual')) {
        anyGrammar = true;
        base.triggers.push({ ...cp, feature: key });
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
    }
    const sentenceFamily = familyOf(sentence);
    if (isNoPlayEffect(sentenceFamily)) {
      lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'noPlayEffect', via: 'residual', family: sentenceFamily, rule: RESIDUAL_RULE[sentenceFamily], note: sentence });
      continue;
    }
    anyGrammar = true;
    // 0.8.331 (the owed Weapon of Defense: "You gain resist 2 to all damage while you are holding the weapon."): an item
    // Property's standing resistance held only while the item is in hand — `StandingResist.whileHolding`, judged against
    // the hands each time damage lands (a weapon put away takes its resistance with it). The trailing clause was left
    // unread and the whole sentence noted, so a seat holding the weapon had no resistance at all.
    if (f.kind === 'itemProperty') {
      const held = /^(you (?:gain|have) resist .+?)\s*,?\s+while you(?: are)? (?:holding|wielding|hold|wield) (?:the|this) (?:weapon|item|implement|shield)\.?$/i.exec(prepped.trim());
      const rr = held ? parseEffectText(`${held[1]}.`, { who: 'trait', keywords: [], sourceLabel: f.name }) : null;
      if (rr && rr.notAutomated.length === 0 && rr.effects.length > 0 && rr.effects.every(e => e.kind === 'resist' && e.duration === 'permanent' && (!e.who || e.who === 'self') && !e.ability)) {
        for (const e of rr.effects as Array<Extract<Effect, { kind: 'resist' }>>) base.resist.push({ type: e.type, value: e.value, whileHolding: f.name });
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
    }
    // 0.8.362 (E2, a user's revenant — 5HGIt2Ib: "The property of the Belt of Sonnlinor Righteousness did not take
    // effect"): a standing resistance held only in a state of the holder's own — "You gain resist 10 to all damage when you
    // have 0 hit points or fewer" (the belt), "… while you are bloodied" (Vessel's Resistance, Armor of Conviction), "…
    // while you are bloodied and raging" (Unfeeling Rage). The scope must read whole and be judged off the holder alone
    // (`selfJudgedPredicate`); the engine checks it each time damage lands (`StandingResist.predicate`).
    if (!carried) {
      const scoped = /^(you (?:gain|have) resist .+?)\s*,?\s+((?:while|when(?:ever)?|as long as) .+?)\.?$/i.exec(prepped.trim());
      const scope = scoped ? scopePredicate(scoped[2]) : null;
      const rr = scope && selfJudgedPredicate(scope) && !hasManualLeaf(scope) ? parseEffectText(`${scoped![1]}.`, { who: 'trait', keywords: [], sourceLabel: f.name }) : null;
      if (rr && rr.notAutomated.length === 0 && rr.effects.length > 0 && rr.effects.every(e => e.kind === 'resist' && e.duration === 'permanent' && (!e.who || e.who === 'self') && !e.ability)) {
        for (const e of rr.effects as Array<Extract<Effect, { kind: 'resist' }>>) base.resist.push({ type: e.type, value: e.value, predicate: scope! });
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `held only while ${scoped![2].replace(/^(?:while|when(?:ever)?|as long as)\s+/i, '')}` });
        continue;
      }
    }
    // Accept the whole sentence only: clocks, exceptions, choices and other recipients
    // must never become unconditional passives. An inherited scope is not unconditional.
    if (!carried) {
      const immunity = /^(?:you are immune to|you (?:gain|have) immunity to) (?:the )?(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder|fear|charm|illusion|sleep|blinded|dazed|deafened|dominated|grabbed|helpless|immobilized|marked|petrified|prone|restrained|slowed|stunned|unconscious|weakened)(?: damage| effects?| condition)?[.!]?$/i.exec(prepped.trim());
      if (immunity) {
        const type = immunity[1].toLowerCase();
        if (!(base.immune ??= []).includes(type)) base.immune.push(type);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // 0.8.330 (hero_not_automated: Alertness on 11 sampled Fighter seatings): "You cannot be surprised." — the
      // same standing immunity in its other wording, a whole unconditional self sentence and nothing more. The
      // surprise step (turns.ts `beginCombat` / `alertCombatants`) lays 'surprised' through `addCondition`, which
      // refuses a condition in `passives.immune`, so the hero acts in the surprise round. Corpus: Alertness, the
      // Cormyrian Battle Mage and Sentinel Marshal level-10 features, Assassinbane Armor +3..+6 ("Property: You
      // cannot be surprised."), Wary Hunter ("You are never surprised."), the Deck of Many Things ("You cannot be
      // dominated."). "While you are conscious, you cannot be surprised" (Seeker of Illefarn, Xaositects), the
      // aura form of Foresight and Wave's "by aquatic or elemental creatures" are not whole sentences of this
      // shape and stay notes. "You cannot be marked" is not read here: a mark is laid by `applyMark`, which no
      // immunity reaches (the S6 test pins it as reported).
      const cannotBe = /^(?:you (?:cannot|can't|can not) be (surprised|blinded|dazed|deafened|dominated|grabbed|immobilized|petrified|restrained|slowed|stunned|weakened)|you are never (surprised))[.!]?$/i.exec(prepped.trim());
      if (cannotBe) {
        const type = (cannotBe[1] ?? cannotBe[2]).toLowerCase();
        if (!(base.immune ??= []).includes(type)) base.immune.push(type);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
    }
    // 0.8.295 (schema 64): a FEAT that lets a card stand in for the melee basic attack — Heavy Blade
    // Opportunity ("When you make an opportunity attack with a heavy blade, you can use an at-will attack that has the
    // weapon keyword instead of a basic attack"), the Greater Style feats ("You can use a power associated with this
    // feat in place of a melee basic attack when making an opportunity attack / when charging", the list under the
    // feat's Associated Powers, the style's weapon scope carried from its header). The opportunity-attack window and
    // the charge read them beside the card's own `basicSubstitute`.
    {
      // 0.8.331 (5q7iSrscb83CUyYVhOXR #6 — Two-Fisted Shooter): "You can treat the hand crossbow as an off-hand
      // weapon" — the weapon is one the off hand can attack with (setup.ts `offHandCapable`, the feature flag).
      // Lane E1 (UtnQLLbf — Mark of Warding): a defense bonus your powers grant is higher; your mark is deeper.
      const offHandFlag = !carried ? offHandWeaponFlag(prepped) ?? defenseBoostFlag(prepped) : null;
      if (offHandFlag) {
        if (!(base.features ??= []).includes(offHandFlag)) base.features.push(offHandFlag);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // 0.8.348 (D-WEAPONS — Crossbow Savant, Whirling Slayer): a crossbow's range and load, the one-handed off-hand
      // weapon, clause by clause (weaponFeatureRules.ts); the seat applies them to the weapons it hands the engine.
      // 0.8.348 (D-WEAPONS — Crusader's Weapon): "Half the damage dealt with this weapon is radiant damage" (damageRetype.ts).
      const halfRetype = !carried && f.kind === 'itemProperty' ? retypeHalfFlag(prepped, f.name) ?? implementRangeFlag(prepped, f.name, 0) ?? spiritReachFlag(prepped, f.name) : null;
      const weaponFlags = halfRetype ? [halfRetype] : !carried ? weaponFeatureFlags(prepped) : null;
      if (weaponFlags) {
        for (const flag of weaponFlags) if (!(base.features ??= []).includes(flag)) base.features.push(flag);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // 0.8.351 (O-WEAPONS): Symbol of Divine Reach's worked example only illustrates the range rule read just above.
      if (!carried && f.kind === 'itemProperty' && isDivineReachExample(prepped)) {
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // 0.8.340 (YPUWSQke — Deadly Bluff, Accomplished Liar, Blade Feint, the Beguiler Bloodline): "you can use
      // Bluff to gain combat advantage … as a minor action" is the `Bluff` command's cheaper price (`bluffCaMinor`).
      if (!carried && /\bbluff\b/i.test(prepped) && /\bcombat advantage\b/i.test(prepped) && /\bminor action\b/i.test(prepped) && !/\bstandard action\b.*\bminor\b.*\bstandard\b/i.test(prepped)) {
        if (!(base.features ??= []).includes('bluffCaMinor')) base.features.push('bluffCaMinor');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // 0.8.344 (SsOeLwRvZhOICiNhVotn #6 — Distant Advantage): "You gain combat advantage for ranged or area
      // attacks against any enemy flanked by your allies" — the flankers' advantage reaches the owner's ranged and area
      // attacks (`distantAdvantage`, modifiers.ts `combatAdvantage`).
      if (!carried && /^you gain combat advantage (?:for|with|on|when making) (?:your )?ranged (?:or|and) area attacks against (?:any|an|each) enem(?:y|ies) (?:that (?:is|are) )?flanked by (?:one or more of )?your allies[.!]?$/i.test(prepped.trim())) {
        if (!(base.features ??= []).includes('distantAdvantage')) base.features.push('distantAdvantage');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // 0.8.348 D-RUNS (WaAyQCMNDjHQzH3krCr7 #5 — Superior Reflexes: "You also gain combat advantage against
      // all enemies during your first turn in an encounter"): `firstTurnAdvantage`, judged by modifiers.ts `combatAdvantage`
      // on the owner's own turn while `history.firstTurnOfEncounter` holds (a delayed first turn still counts).
      if (!carried && /^you (?:also )?gain combat advantage against (?:all|every|each) enem(?:y|ies) during your first turn (?:in|of) (?:an|the|each) encounter[.!]?$/i.test(prepped.trim())) {
        if (!(base.features ??= []).includes('firstTurnAdvantage')) base.features.push('firstTurnAdvantage');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // 0.8.344 (SsOeLwRvZhOICiNhVotn #2 — the rogue's Cunning Sneak, Martial Power 2, and its hybrid copy): "If
      // you end your movement at least 3 squares away from your starting position, you can make a Stealth check to become
      // hidden if you have any concealment or any cover, except for cover provided by intervening allies." The relaxed
      // cover rule is what the cards' "Cunning Sneak: You can make a Stealth check to become hidden" riders hide with
      // (Veiled Missile's own concealment against its target): a Stealth check a card grants to the owner counts any
      // concealment or any cover but an intervening ally's (`cunningSneak`, effects.ts `skillCheck.hide`). The Hide
      // command's own rule and the end-of-move check this sentence describes are not changed — that half stays a note.
      if (!carried && /^if you end your movement at least (?:3|three) squares away from your starting position, you can make a stealth check to become hidden if you have any concealment or any cover, except for cover provided by intervening allies[.!]?$/i.test(prepped.trim())) {
        if (!(base.features ??= []).includes('cunningSneak')) base.features.push('cunningSneak');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'a Stealth check your powers grant counts any concealment or any cover, except cover from intervening allies' });
        lines.push(notedLine(f.name, f.kind, sentence, 'the Stealth check to become hidden at the end of a move of 3 or more squares (the cover rule is read for the checks your powers grant)'));
        continue;
      }
      const standIn = basicStandInFrom(prepped, f, carried);
      if (standIn) {
        (base.basicStandIns ??= []).push(standIn);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', ...(standIn.scopeNote ? { note: standIn.scopeNote } : {}) });
        continue;
      }
      // 0.8.331 (tkcI0L0puFQabJEx7g7t #7 — Harrowing Swarm Captain: "When you are attacking with a bow or a
      // crossbow …: You can use a power associated with this feat as a ranged power instead of a melee power"): the feat's
      // Associated Powers are seated as ranged weapon attacks through the bow or crossbow in hand (`rangedConversions`,
      // applied by the hero setup). No list, or a scope naming no weapon group, stays a note.
      // 0.8.332 (tkcI0L0puFQabJEx7g7t — Harrowing Swarm Stalker: "… instead of a melee power and you can attack
      // using a crossbow instead of a light blade"): the rogue's sentence carries the weapon swap the warlord's does not —
      // the card's "You must be wielding a light blade" is waived for the crossbow (`insteadOf`, read by the hero setup).
      const conv = /^you can use (?:a|any|the) powers? associated with this feat as (?:a )?ranged powers? instead of (?:a )?melee powers?(?:,? and you can attack (?:using|with) (?:an? )?([a-z -]+?) instead of (?:an? )?([a-z -]+?))?$/i.exec(prepped.trim().replace(/[.!]+$/, ''));
      if (conv) {
        const groups = weaponGroupsOf(carried);
        const powers = (f.associatedPowers ?? []).map(x => x.trim()).filter(Boolean);
        if (powers.length && groups.length) {
          const insteadOf = conv[1] && conv[2] ? { weapon: conv[1].trim().toLowerCase(), of: conv[2].trim().toLowerCase() } : undefined;
          (base.rangedConversions ??= []).push({ powers, weaponGroups: groups, source: f.name, ...(insteadOf ? { insteadOf } : {}) });
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: `${powers.join(', ')}: ranged weapon attacks while a ${groups.join(' or ')} is in hand${insteadOf ? `; a ${insteadOf.weapon} stands in for the ${insteadOf.of} the card asks for` : ''}` });
        } else lines.push(notedLine(f.name, f.kind, sentence, `${sentence.trim()} (${powers.length ? 'no weapon group in the scope' : 'no Associated Powers list'})`));
        continue;
      }
      // Quick Draw ("You can draw a weapon … as part of the same action used to attack with the weapon") and Hunter
      // Fighting Style ("you can sheathe a weapon as a free action") price the table's change of hands (SwapWeapon).
      const unjoined = prepped.replace(/^(?:in addition,?\s+|also,?\s+|additionally,?\s+|furthermore,?\s+)/i, '');
      // 0.8.330 (Battle Harness — two seatings: "As a free action, you can draw a sheathed weapon or retrieve a stowed
      // item."): drawing (and taking out what is stowed — a potion) costs no action, which is what `quickDraw` already
      // prices at the table (SwapWeapon's draw, the potion's draw).
      if (/^(?:as a free action,?\s+)?you (?:can|may) draw (?:a|one|your) (?:sheathed )?weapon(?:\s+or retrieve (?:a|an|one) (?:stowed )?(?:item|object))?(?:\s+as a free action)?[.!]?$/i.test(unjoined)
        && /\bas a free action\b/i.test(unjoined)) {
        if (!base.features.includes('quickDraw')) base.features.push('quickDraw');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'drawing a weapon or taking out a stowed item costs no action at the table' });
        continue;
      }
      if (/^you (?:can|may) draw a weapon\b[^.]*\bas part of the same action\b/i.test(unjoined)) {
        if (!base.features.includes('quickDraw')) base.features.push('quickDraw');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'drawing costs no action at the table: a change of hands that only draws is free' });
        continue;
      }
      if (/^you (?:can|may) (?:sheathe|stow|put away) (?:a|your|one) weapon\b[^.]*\bas a free action\b/i.test(unjoined)) {
        if (!base.features.includes('freeSheathe')) base.features.push('freeSheathe');
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'putting a weapon away costs no action at the table: a change of hands that only stows is free' });
        continue;
      }
    }
    // 0.8.342 (Pitted Flowstone, 6rEiuaQVmaDT0ZsJGiyH: "Once per turn, you can deal 5 acid damage to an enemy
    // when you enter its space by shifting."): the step of a shift that ENTERS an enemy's space (`movedThroughEnemy`,
    // `moveMode 'shift'`; the step out of it is not this) — offered, since "you can": the seat takes it on the enemy it
    // means or lets it pass to the next one; an automatic owner takes the first. Once in any one turn (RC: every
    // creature's turn is a turn — the boon's own reaction shift on an enemy's turn has its own). The damage lands on the
    // enemy whose space was entered, the printed number of the item's tier.
    {
      const cross = /^(once per turn,\s*)?you can deal (\d+) ([a-z]+) damage to (?:an|the|that) enemy when you (?:enter|move into) its (?:space|square) by shifting\.?$/i.exec(prepped.trim());
      if (cross) {
        base.triggers.push({
          when: 'movedThroughEnemy', who: 'self', filter: { moveMode: ['shift'], ...(cross[1] ? { oncePerAnyTurn: true } : {}) },
          then: { effects: [{ kind: 'damage', damage: { flat: Number(cross[2]), type: [cross[3].toLowerCase()], auto: true }, who: 'target' }] },
          actionCost: 'none', auto: false, offer: true, offerDeclineLabel: 'Not this enemy', label: f.name, feature: key,
        });
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        anyGrammar = true;
        continue;
      }
    }
    // SC1: a sentence that names a standing trait as a whole ("When an effect forces you to move … you can move
    // 1 square less", "when an attack would knock you prone, you can make a saving throw…", "You are an undead
    // creature") is read before a trigger head is split off it — it opens with "When" and answers no event.
    // 0.8.351 (O-GRAMMAR-B item 6 — Sanctified Touch): "any creature you … stabilize with a successful Heal check can spend a
    // healing surge" — the healer's own successful stabilize (`stabilizedCreature`).
    {
      const st = stabilizeSurgeTrigger(prepped, f.name);
      if (st) {
        anyGrammar = true;
        base.triggers.push(st.trigger);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'the creature you stabilize with a Heal check spends a healing surge' });
        // 0.8.353 (O-GRAMMAR-E item 8): the save half — "any creature you grant a saving throw with a successful Heal check" is a
        // First Aid grant-a-save (always to an adjacent creature), which the feature's "When you grant a saving throw to a creature
        // adjacent to you" trigger (`grantedSave`) already answers with the same surge; it is not said twice.
        const savesCovered = base.triggers.some(t => t.when === 'grantedSave' && t.filter?.causedByMe);
        if (st.note && !savesCovered) lines.push(notedLine(f.name, f.kind, sentence, st.note));
        else if (st.note) lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar', note: 'the creature you grant a saving throw with First Aid spends a healing surge (the grant-a-save trigger)' });
        continue;
      }
    }
    {
      const trait = parseStandingTrait(prepped);
      if (trait) {
        if (!(base.traits ??= []).includes(trait)) base.traits.push(trait);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
    }
    // S6 (condition.durationSpecial): "The bonus lasts until the end of your next turn." (Flamespeed), "The mark
    // lasts until the end of your next turn." (Sentinel Action) — a sentence that only times what the sentence
    // before it granted: the previous trigger's timed effects take the clock.
    {
      const timed = /^(?:the|this|that)\s+(?:effect|effects|bonus|bonuses|penalty|penalties|benefit|benefits|resistance|mark|marks|condition)\s+(?:lasts?|persists?|continues?|remains?)\s+((?:until|for the rest of)\s+[^.]+?)\.?$/i.exec(prepped.trim());
      const d = timed ? durationFrom(timed[1]) : null;
      if (d && prevTrigger) {
        let retimed = 0;
        for (const e of prevTrigger.then.effects ?? []) if ('duration' in e && typeof e.duration === 'string' && !e.duration.startsWith('sustain')) { (e as { duration: DurationShorthand }).duration = d; retimed += 1; }
        if (retimed > 0) {
          curTrigger = prevTrigger;
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
          continue;
        }
      }
    }
    // "You must use the second result." — the roll reveal's own rule (S1).
    if (isTimingNoop(sentence)) {
      lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
      continue;
    }
    // S2a: a scope header for the sentences after it ("When you are attacking with a flail and you have
    // proficiency with that weapon, you gain the following two benefits.").
    {
      const carry = carriedScopeFrom(sentence);
      if (carry) {
        carried = carry.predicate ?? { kind: 'manual', label: carry.scope };
        carriedLeft = carry.count ?? sentences.length;
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: carry.predicate ? 'automated' : 'manual', via: 'grammar', note: `scope for the benefits that follow: ${carry.scope}` });
        continue;
      }
    }
    // Permanent, complete ally bonuses use the existing occupancy-bound aura modifiers.
    // Only the radius phrase may move to the sentence tail; never strip an arbitrary
    // condition, recipient restriction, or unknown suffix to obtain a standing bonus.
    if (!carried) {
      const recipient = String.raw`(you and )?(?:(?:any|all|each) )?all(?:y|ies)`;
      const radius = String.raw`(adjacent to you|within (\d+) squares? of you)`;
      const benefit = String.raw`(a \+\d+ (?:(?:power|feat|racial|item) )?bonus to (?:all defenses|saving throws|attack rolls))`;
      const front = new RegExp(String.raw`^(?:in addition,?\s+)?${recipient} ${radius} gains? ${benefit}[.!]?$`, 'i').exec(prepped.trim());
      const tail = new RegExp(String.raw`^(?:in addition,?\s+)?${recipient} gains? ${benefit} while ${radius}[.!]?$`, 'i').exec(prepped.trim());
      const match = front ?? tail;
      if (match) {
        const text = front ? match[4] : match[2];
        const scope = front ? match[2] : match[3];
        const distance = scope.toLowerCase().startsWith('adjacent') ? 1 : Number(front ? match[3] : match[4]);
        const bonus = parseStandingModifier(`You gain ${text}.`, standingOpts);
        if (distance > 0 && bonus && bonus.modifiers.length > 0 && !bonus.residue && !bonus.unslotted && !bonus.manual
          && bonus.modifiers.every(m => !m.predicate || m.predicate.kind === 'always')) {
          const filter = match[1] ? 'allyOrSelf' as const : 'ally' as const;
          base.auras.push({
            id: `ally-bonus:${featureKeyOf(f.name)}:${lines.length}`, label: f.name, radius: distance,
            occupancyKind: 'standing',
            effects: { filter, filters: { whileInside: filter },
              whileInside: bonus.modifiers.map(modifier => ({ kind: 'modifier', modifier, duration: 'encounter' })) },
            text: sentence,
          });
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
          continue;
        }
      }
    }
    // S7 (summon.spiritCompanion): a standing bonus for the creatures AROUND the owner's companion — "Spirit Boon:
    // Any ally adjacent to your spirit companion gains a bonus to damage rolls against bloodied enemies equal to your
    // Intelligence modifier." (Stalker Spirit), "Any ally adjacent to your spirit companion gains a +1 bonus to AC"
    // — the spirit carries it as an aura of radius 1 when conjured; and one the COMPANION itself carries — "Your
    // beast companion gains a +2 bonus to saving throws" (a feat about the beast). Both read by the standing-
    // modifier reader with the subject rewritten to the creature that has the bonus.
    {
      const boon = /^(?:[A-Z][a-z' ]{2,30}:\s*)?(?:any|each|every|an|all)\s+(?:of your\s+)?all(?:y|ies)\s+adjacent\s+to\s+your\s+(?:spirit|beast|animal)\s+companion\s+(gains?|has|have|gets?)\s+(.+)$/i.exec(prepped.trim());
      const own = /^your\s+(?:spirit|beast|animal)\s+companion\s+(gains?|has|have|gets?)\s+(.+)$/i.exec(prepped.trim());
      const m = boon ?? own;
      if (m) {
        const sm = parseStandingModifier(`you gain ${m[2]}`, { ...standingOpts, carried });
        if (sm && sm.modifiers.length > 0) {
          if (boon) {
            (base.companionAuras ??= []).push({
              id: `companion:${f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, label: f.name, radius: 1,
              effects: { whileInside: sm.modifiers.map(mod => ({ kind: 'modifier' as const, modifier: mod, duration: 'encounter' as const })), filter: 'ally', filters: { whileInside: 'ally' } },
            });
          } else {
            (base.companionModifiers ??= []).push(...splitInertSkillManual(sm.modifiers).kept);
          }
          const inert = boon ? { kept: sm.modifiers, dropped: [] as Modifier[] } : splitInertSkillManual(sm.modifiers);
          const manual = inert.kept.some(x => hasManualLeaf(x.predicate));
          if (inert.kept.length) lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: manual ? 'manual' : 'automated', via: 'grammar', ...(sm.manual && manual ? { note: `control: ${sm.manual}` } : {}) });
          if (inert.dropped.length) lines.push(inertLine(f.name, f.kind, sentence, inert.dropped, sm.manual));
          if (sm.residue) lines.push(notedLine(f.name, f.kind, sentence, sm.residue));
          if (sm.unslotted) lines.push(notedLine(f.name, f.kind, sentence, sm.unslotted));
          continue;
        }
      }
    }
    // A single unconditional sentence can grant both a resistance and a standing bonus.
    // Bind only complete, self-directed parses; clocks, manual scopes and unknown tails
    // must not turn either half into an unconditional passive.
    {
      const joint = /^you gain (resist \d+ [a-z]+) and (a \+\d+ (?:[a-z]+ )?bonus to .+?)\.?$/i.exec(prepped.trim());
      if (joint && !carried && !/\b(?:until|while|when|if|unless|except|during)\b/i.test(joint[2])) {
        const resistance = parseEffectText(`You gain ${joint[1]}.`, { who: 'trait' });
        const bonus = parseStandingModifier(`You gain ${joint[2]}.`, standingOpts);
        // Ongoing typed damage requires both save-context keywords, not a manual toggle.
        const typedSave = /^a \+(\d+) (?:(feat|racial|item|power) )?bonus to saving throws against ongoing (acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder) damage$/i.exec(joint[2]);
        if (typedSave && bonus) {
          bonus.modifiers = [{ source: f.name, applies: 'save', type: (typedSave[2]?.toLowerCase() ?? 'untyped') as Modifier['type'], value: Number(typedSave[1]),
            predicate: { kind: 'and', all: [{ kind: 'keyword', any: ['ongoing'] }, { kind: 'keyword', any: [typedSave[3].toLowerCase()] }] } }];
          delete bonus.manual;
          delete bonus.residue;
        }
        const effect = resistance.effects.length === 1 ? resistance.effects[0] : null;
        if (effect?.kind === 'resist' && effect.duration === 'permanent' && (!effect.who || effect.who === 'self')
          && resistance.notAutomated.length === 0 && bonus && bonus.modifiers.length > 0
          && !bonus.residue && !bonus.unslotted && !bonus.manual && bonus.modifiers.every(m => !hasManualLeaf(m.predicate))) {
          base.resist.push({ type: effect.type, value: effect.value });
          base.modifiers.push(...bonus.modifiers);
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
          continue;
        }
      }
    }
    // S2a: the standing (permanent, scoped) modifier — "You gain a +2 power bonus to damage rolls with melee
    // attacks": a Modifier with a predicate and no clock, on the combatant. A scope the grammar cannot read is a
    // `manual` toggle on the Target panel (the seat's control); a second bonus the engine has no slot for is noted.
    if (standing) {
      const inert = splitInertSkillManual(standing.modifiers);
      base.modifiers.push(...inert.kept);
      const manual = inert.kept.some(m => hasManualLeaf(m.predicate));
      if (inert.kept.length) lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: manual ? 'manual' : 'automated', via: 'grammar', ...(standing.manual && manual ? { note: `control: ${standing.manual}` } : shareNote ? { note: shareNote } : {}) });
      if (inert.dropped.length) lines.push(inertLine(f.name, f.kind, sentence, inert.dropped, standing.manual));
      if (standing.residue) lines.push(notedLine(f.name, f.kind, sentence, standing.residue));
      if (standing.unslotted) lines.push(notedLine(f.name, f.kind, sentence, standing.unslotted));
      continue;
    }

    // Trigger head → body.
    let head: string | null = null;
    let body = prepped;
    const mid = COSTED_MID_TRIGGER.exec(prepped);
    if (mid) {
      head = `${mid[3]} ${mid[4]}`;
      body = `${mid[1] ? `${mid[1]}, ` : ''}you ${mid[5]} ${mid[6]}`;
    } else {
      const m = TRIGGER_HEAD.exec(prepped);
      if (m) {
        const comma = headComma(prepped, m[0].length - 1);
        if (comma > 0) { head = prepped.slice(0, comma); body = prepped.slice(comma + 1).trim(); }
      }
    }

    if (head) {
      const budget: NonNullable<TriggerDef['filter']> = {};
      if (/\bonce per round\b/i.test(sentence)) budget.oncePerRound = true;
      else if (/\bonce per turn\b/i.test(sentence)) budget.oncePerTurn = true;
      else if (/\bonce (?:per|during) (?:this |the |an )?encounter\b/i.test(sentence)) budget.oncePerEncounter = true;
      // GRIND w14 (resource.usage): TRIGGER_HEAD lets the budget stand in front of the event ("ONCE PER ENCOUNTER
      // when you score a critical hit, each ally within 10 squares of you can make a basic attack as a free
      // action" — Great Captain), and the budget it names is already read above — but the words then travelled
      // into `head`, where `parseTriggerText` could not read them, and the sentence fell to the clause grammar,
      // which applied the body with no trigger at all. The budget is not part of the event.
      head = head.replace(/^once (?:per|during) (?:this |the |an? )?(?:round|turn|encounter),?\s+(?=(?:when|whenever|if|each time|the first time|any time)\b)/i, '');
      // S2b: "The first time you hit an enemy during an encounter, …" is a once-per-encounter budget on the event.
      if (/^the first time\b/i.test(head)) {
        // 0.8.317 (round 2, review): "The first time you shift ON EACH OF YOUR TURNS" (Defensive Shift) is once per
        // turn, not once per encounter.
        // 0.8.348 D-RUNS (R4akWkDUfminJdEed57C — Painful Oath: "The first time you hit your oath of enmity
        // target EACH TURN, you deal extra radiant and necrotic damage equal to your Wisdom modifier"): "each turn" is the
        // per-turn budget too (any creature's turn — an opportunity attack on an enemy's turn counts), and the words leave
        // the head; they had sunk it ("trigger not understood"), so the feat's damage never landed.
        const eachTurn = /\s+(?:each|every|per) turn\b/i;
        const eachRound = /\s+(?:each|every|per) round\b/i;
        if (/\b(?:on|during) each of your turns\b/i.test(head)) budget.oncePerTurn = true;
        else if (eachTurn.test(head)) { budget.oncePerAnyTurn = true; head = head.replace(eachTurn, ''); }
        else if (eachRound.test(head)) { budget.oncePerRound = true; head = head.replace(eachRound, ''); }
        else budget.oncePerEncounter = true;
        head = head.replace(/^the first time\s+/i, 'when ').replace(/\s+(?:during|in|each) (?:an|the|this|each) encounter\b/i, '');
      }
      // S2b: a head in a no-play-effect family ("After an extended rest", "When you take this feat", "Each time
      // you gain a level", "Whenever you are in a village") classifies the sentence by the residual policy.
      const headFamily = noPlayEffectHeadFamily(head);
      if (headFamily) {
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'noPlayEffect', via: 'residual', family: headFamily, rule: RESIDUAL_RULE[headFamily], note: sentence });
        continue;
      }
      // S2b: a daily budget ("Once per day, when you drop to 0 hit points…") has no clock in the engine yet (Phase 4's
      // usage rules); compiling the trigger without it would fire every encounter, so the line fails loud instead.
      if (/\bonce (?:per|each|a) day\b/i.test(sentence)) {
        lines.push(notedLine(f.name, f.kind, sentence, `usage "once per day" not understood: ${sentence}`));
        continue;
      }
      // S2b: "If you do so, you gain 10 temporary hit points." continues the sentence before it: its effects join
      // the trigger that sentence compiled; with nothing to continue, it is noted by its own body.
      if (CONTINUATION_HEAD.test(prepped)) {
        const rest = prepped.replace(CONTINUATION_HEAD, '');
        const rc = parseEffectText(rest, { who: 'trait', keywords: [], sourceLabel: f.name });
        if (prevTrigger && rc.effects.length > 0 && rc.notAutomated.length === 0) {
          (prevTrigger.then.effects ??= []).push(...rc.effects);
          curTrigger = prevTrigger;
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
          continue;
        }
        for (const n of rc.notAutomated) lines.push(notedLine(f.name, f.kind, sentence, n));
        if (rc.notAutomated.length === 0) lines.push(notedLine(f.name, f.kind, sentence, `${rest} (continues a sentence the grammar did not compile)`));
        continue;
      }
      const passive = PASSIVE_SELF.test(head);
      const parsed = parseTriggerText(head, passive ? undefined : 'you');
      // 0.8.365 (lane F — Terrifying Insight: "When you make an attack roll against Will, you can roll twice … If you do so and
      // the attack misses, you are dazed …"): "the attack" is the one the sentence before named; the defense it named rides
      // this sentence's hit or miss (the daze had ridden every miss).
      if (parsed && (parsed.when === 'missed' || parsed.when === 'hit') && !parsed.filter?.vs
        && /^(?:if|when) you do so,? and (?:the|that|your) attack\b/i.test(head.trim())) {
        const vs = attackDefensesInHead(prevSentenceText);
        if (vs?.length) parsed.filter = { ...(parsed.filter ?? {}), vs };
      }
      // 0.8.311 (Crippling Crush): a trigger head that names the weapon groups it wants — "with a weapon attack
      // USING A HAMMER OR A MACE", "with an axe or a pick" — is the wielded weapon's business. With the sheet's
      // groups known and none of them named, the benefit is not this build's: it is noted, never fired. (A sheet
      // with no groups on record keeps the old reading.)
      if (parsed && ctx.weaponGroups?.length) {
        const named = weaponGroupsNamed(head);
        if (named.length && !named.some(g => ctx.weaponGroups!.some(w => w.toLowerCase() === g))) {
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'noPlayEffect', via: 'grammar', note: `requires ${named.join(' or ')} (not wielded)` });
          continue;
        }
      }
      // 0.8.330 (lane pn-wrong-auto-2 — Sacrificial Action: "Whenever you hit with a paladin or warlord power, you MAY SPEND AN
      // ACTION POINT TO allow an ally within 5 squares of you to spend a healing surge and regain hit points equal to its
      // surge value + your Strength modifier"; Riposte Action): the action point is the answer's PRICE
      // (`TriggerDef.actionPointCost`), and what it buys is the body. The feature healed an ally on every paladin or warlord
      // hit and never spent the point. Offered to a seat; an automatic owner pays when the engine lets it spend one.
      // 0.8.353 (B-RULES4 — Level 10 Sun Domain Feature): "Whenever you use <a kind of> power, you have combat advantage
      // against the power's targets" is a standing combat-advantage modifier on those powers' attacks (usedPowerStanding.ts).
      const usedCa = usedPowerCombatAdvantage(parsed, body, f.name);
      if (usedCa) {
        base.modifiers.push(usedCa);
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      const apPrice = parsed ? /^(?:then\s+)?you\s+(?:can|may)\s+spend\s+(?:an|one|1)\s+action\s+points?\s+to\s+(.+)$/i.exec(body.trim()) : null;
      // 0.8.348 (D-LEADERS, Ghostwalker's Action): "any enemy granting combat advantage to you that is hit by that attack" — the
      // qualifier is the hit's own combat advantage (`filter.requiresCA`), taken off before the clause grammar reads the body.
      const caQual = stripApCaQualifier(parsed, apPrice ? apPrice[1] : body);
      // 0.8.358 (Track G, G-j): behind "whenever you grant an ally a basic attack", "the attack" is that attack —
      // "a +2 bonus to THE ATTACK'S damage roll" (Lend Strength) is a bonus to the damage roll.
      const bodyRead = parsed?.when === 'grantsAttack' ? caQual.body.replace(/\bto (?:the|that) attack's (attack|damage) roll\b/gi, 'to the $1 roll') : caQual.body;
      // Coverage batch 4: a body behind a head the trigger grammar read answers that event ("… against THAT ENEMY").
      // 0.8.331 (Bloodiron Weapon: "…, the target of the attack takes 1d10 damage per enhancement bonus of this weapon AT THE
      // START OF YOUR NEXT TURN"): a body held to a turn boundary is read as a power's line, where the boundary reader lands it
      // then (read as a standing line the clause grammar took the boundary for a clock and dealt the damage at once).
      const boundaryBody = !!parsed && /\bat the (?:start|end) of (?:your|its|the target's) next turn\s*\.?$/i.test(bodyRead.trim());
      const r = parseEffectText(bodyRead.replace(/^once (?:per|during) (?:this |the |an? )?(?:round|turn|encounter|day),?\s*/i, ''), { who: boundaryBody ? 'effect' : 'trait', keywords: [], sourceLabel: f.name, ...(parsed ? { answers: true } : {}) });
      // 0.8.331 (tkcI0L0puFQabJEx7g7t #6 — Two-Fisted Shooter: "When you score a critical hit and have a loaded
      // hand crossbow in your off hand, you can make a ranged basic attack WITH THAT WEAPON as a free action"): the head named
      // the hand (`weaponName.hand`), so "that weapon" is that hand's, and the basic attack is a fresh one — its user picks
      // the creature among those that weapon's basic attack reaches (`usePower.pick`), not the creature the crit hit.
      {
        const own = parsed?.filter?.ownerIs;
        const heldHand = own?.kind === 'weaponName' ? own.hand : undefined;
        if (heldHand && /\bbasic attack with that weapon\b/i.test(bodyRead)) {
          const swings = r.effects.filter((e): e is Extract<Effect, { kind: 'usePower' }> => e.kind === 'usePower' && (e.power === '$rba' || e.power === '$mba') && !e.who && !e.by);
          if (swings.length === 1) {
            swings[0].who = 'newTarget';
            swings[0].pick = { side: 'creature', hand: heldHand };
            for (let i = r.notAutomated.length - 1; i >= 0; i--) if (/^with that weapon$/i.test(r.notAutomated[i].trim())) r.notAutomated.splice(i, 1);
          }
        }
      }
      // 0.8.359 (L5OJ49qV): two bodies about the owner's own attack that are a rule, not a sentence of effects.
      //  - "…, the attack gains the rattling keyword" (Hammer Shock): the keyword's rule on that attack — the penalty its
      //    damage lays, so the event is the hit (`RATTLING_EFFECT`: only for a sheet trained in Intimidate).
      //  - "…and that attack would slow the enemy, you can instead daze the enemy for the same duration" (Overwhelming
      //    Impact): the condition laid in the other's place (`swapCondition`, read before the condition lands).
      if (parsed && (!parsed.who || parsed.who === 'self') && (parsed.when === 'attackMade' || parsed.when === 'hit') && r.effects.length === 0 && isRattlingKeywordBody(bodyRead)) {
        parsed.when = 'hit';
        r.effects.push(rattlingEffect());
        r.notAutomated.length = 0;
      }
      //  - "Whenever you spend an action point to make an extra attack, the attack power you use is considered to have
      //    the Rattling keyword" (Rattling Action): the rule on the hit of the attack the action point bought.
      //  - "Whenever you make an attack with a power that has the Rattling keyword, the target still suffers the Rattling
      //    effect even if your attack misses" (Fearmonger): the rule on the miss as well.
      if (parsed && parsed.when === 'spendActionPoint' && (!parsed.who || parsed.who === 'self') && parsed.filter?.apSpentOn === 'attack' && r.effects.length === 0 && isRattlingKeywordBody(bodyRead)) {
        parsed.when = 'hit';
        parsed.filter = { apAttack: true };
        r.effects.push(rattlingEffect());
        r.notAutomated.length = 0;
      }
      if (parsed && parsed.when === 'attackMade' && (!parsed.who || parsed.who === 'self') && parsed.filter?.keyword?.includes('rattling') && r.effects.length === 0 && isRattlingOnMissBody(bodyRead)) {
        parsed.when = 'missed';
        r.effects.push(rattlingEffect());
        r.notAutomated.length = 0;
      }
      if (parsed && parsed.when === 'conditionApplied' && parsed.filter?.causedByMe && parsed.filter.condition?.length === 1 && r.effects.length === 0) {
        const to = insteadCondition(bodyRead);
        if (to && to !== parsed.filter.condition[0]) {
          r.effects.push({ kind: 'swapCondition', to });
          r.notAutomated.length = 0;
        }
      }
      // 0.8.358 (Track G, G-j): two bodies that wait on the attack's own outcome.
      //  - "Whenever you make an attack because of …, you deal fire damage … IF YOU HIT" (Burning Opportunism): the head is
      //    the attack being made and the body its hit — the hit is the event (it had no reader for the wait, and the
      //    damage would have landed on a miss too).
      //  - "Whenever you grant an ally an attack …, that ally gains temporary hit points … IF THE ATTACK HITS" (Call to
      //    Glory): the grant comes before the swing, so the answer waits for the ALLY's hit — the ally's own hit with an
      //    attack this owner granted (`allyHits` + `grantedByOwner`; the granting power's class rides as `grantClass`).
      //  And what a grant gives the ally "for that attack" is spent by it: a one-use bonus on the ally who swings.
      if (parsed && parsed.when === 'attackMade' && (!parsed.who || parsed.who === 'self') && /\bif (?:you hit|the attack hits)\s*\.?$/i.test(bodyRead.trim())) parsed.when = 'hit';
      if (parsed && parsed.when === 'grantsAttack' && r.notAutomated.length === 0) {
        const only = r.effects.length === 1 ? r.effects[0] : null;
        if (only && only.kind === 'when' && only.predicate.kind === 'attackHits' && only.predicate.count === 'atLeastOne') {
          const { powerClass, ...rest } = parsed.filter ?? {};
          parsed.when = 'allyHits';
          parsed.who = 'ally';
          parsed.filter = { ...rest, grantedByOwner: true, ...(powerClass ? { grantClass: powerClass.map(c => c.toLowerCase()) } : {}) };
          r.effects.splice(0, 1, ...only.then);
        } else {
          for (const e of r.effects) {
            if (e.kind !== 'modifier') continue;
            if (!e.who || e.who === 'ally' || e.who === 'triggeringAlly') { e.who = 'triggeringAlly'; e.oneUse = true; }
          }
        }
      }
      // 0.8.358 (Track G, G-j): a head read by its occasion answers only with a body read WHOLE. Staggering Challenge's
      // "you can knock the target prone INSTEAD OF DEALING DAMAGE with the attack" read as the prone alone — fired, it
      // would knock prone and deal the damage too. Such a sentence stays by hand, said as printed.
      if (parsed?.filter?.attackVia && r.notAutomated.length > 0) {
        lines.push(notedLine(f.name, f.kind, sentence, body.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '')));
        continue;
      }
      // What the point buys is read whole or the sentence is reported as printed, its price in it.
      if (apPrice && (r.effects.length === 0 || r.notAutomated.length > 0)) {
        lines.push(notedLine(f.name, f.kind, sentence, body.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '')));
        continue;
      }
      // 0.8.351 (O-REROLL-B — Child of All Races: "Whenever you make a Diplomacy check or an Insight check, you roll twice and
      // use either result"): a check head answers only a FAILED check (`skillCheckFailed`), and only with a reroll — rolling
      // twice and keeping either is, on a failure, a second die keeping the better (`rerollCheck` 'higher'). Any other body on
      // that head is noted (the engine would never make it).
      if (parsed?.when === 'skillCheckFailed') {
        const fx: Effect[] = r.effects.map(e => (e.kind === 'rollTwice' ? { kind: 'rerollCheck', keep: 'higher' } : e));
        if (!fx.length || !fx.every(e => e.kind === 'rerollCheck') || r.notAutomated.length > 0) {
          lines.push(notedLine(f.name, f.kind, sentence, `the answer to a skill check is not automated (the delve answers a failed check only by rolling it again): ${body.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '')}`));
          continue;
        }
        r.effects.splice(0, r.effects.length, ...fx);
      }
      // S1: "When you make an attack roll (against X), you can roll twice and
      // use either result" is a STANDING benefit, not a window: a `rollTwice`
      // modifier scoped by the head's predicate (an unreadable scope stays noted).
      if (parsed?.when === 'madeAttackRoll' && r.effects.length > 0 && r.effects.every(e => e.kind === 'rollTwice') && r.notAutomated.length === 0) {
        const scope = head.replace(/^(?:whenever|when|each time|any time)\s+you\s+(?:make|roll)\s+an?\s+(?:melee |ranged |weapon |implement )?attack(?:\s+roll)?\s*/i, '').trim();
        const predicate = scope ? predicateFrom(scope) : { kind: 'always' as const };
        if (predicate) {
          base.modifiers.push({ source: f.name, applies: 'rollTwice', type: 'untyped', value: 1, predicate });
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
          continue;
        }
        lines.push(notedLine(f.name, f.kind, sentence, `roll twice: scope not understood (${scope})`));
        continue;
      }
      if (!parsed) {
        // 0.8.358 (Track G, G-j — Devoted Challenge: "When you make a melee basic attack GRANTED BY COMBAT CHALLENGE,
        // you gain a bonus to the attack and damage rolls equal to your Wisdom modifier"): the attack's occasion is a
        // standing scope on a bonus (`Predicate 'attackVia'`), like "with opportunity attacks". Only a body that is a
        // bonus, read whole; anything else falls through to the notes below.
        {
          const occasion = attackOccasionScope(head);
          // The bonus as the standing reader takes it: its number (an ability's modifier is this character's, as it
          // stands when the sheet is seated) and "attack rolls and damage rolls" said in full.
          const flat = body
            .replace(/\ba bonus to (.+?) equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\b/i,
              (_x: string, what: string, ab: string) => `a +${Math.max(0, Math.floor((ctx.abilities[ab.slice(0, 3).toLowerCase() as keyof typeof ctx.abilities] - 10) / 2))} bonus to ${what}`)
            .replace(/\bto (?:the |your )?attack and damage rolls?\b/i, 'to attack rolls and damage rolls');
          const scoped = occasion ? parseStandingModifier(flat, { ...standingOpts, carried: occasion }) : null;
          if (scoped && scoped.modifiers.length > 0 && !scoped.residue && !scoped.unslotted) {
            base.modifiers.push(...scoped.modifiers);
            lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
            continue;
          }
        }
        // S2b: a head that is a standing SCOPE ("While you are bloodied", "If you have the Student of the Plague
        // feat", "When wielding a staff") is a predicate over a benefit, not an event. A bonus body compiles to
        // the S2a standing modifier under that scope (a scope the grammar cannot read is the seat's toggle);
        // any other body is noted by what it is, with the scope named — not as a trigger the grammar missed.
        if (SCOPE_HEAD.test(head)) {
          const scope = predicateFrom(head) ?? scopePredicate(head.replace(/^(?:while|if|when(?:ever)?)\s+/i, ''));
          const scoped = parseStandingModifier(body, { ...standingOpts, carried: scope ?? { kind: 'manual', label: head } });
          // 0.8.330 (Rhythm Blade): a scoped bonus whose scope the builder settles at save (the wield, the armor) on an
          // element with rule nodes is the stamp's here too, as it is when the sentence reads whole above — the blade's
          // own nodes stamp its +1 AC and +1 Reflex, and a second engine modifier would count them twice.
          if (scoped && scoped.modifiers.length > 0 && f.hasBuilderRules && !scoped.residue && builderOwns(sentence, scoped)) {
            anyBuilder = true;
            lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'builder' });
            continue;
          }
          if (scoped && scoped.modifiers.length > 0) {
            const inert = splitInertSkillManual(scoped.modifiers);
            base.modifiers.push(...inert.kept);
            const manual = inert.kept.some(m => hasManualLeaf(m.predicate));
            if (inert.kept.length) lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: manual ? 'manual' : 'automated', via: 'grammar', ...(manual ? { note: `control: ${head}` } : {}) });
            if (inert.dropped.length) lines.push(inertLine(f.name, f.kind, sentence, inert.dropped, head));
            if (scoped.residue) lines.push(notedLine(f.name, f.kind, sentence, scoped.residue));
            if (scoped.unslotted) lines.push(notedLine(f.name, f.kind, sentence, scoped.unslotted));
            continue;
          }
          // S6 (stance.regeneration): "While you are bloodied, you gain regeneration equal to your Charisma modifier."
          // (Enduring Soul) — a standing regeneration gated by the scope.
          const rr = parseEffectText(body, { who: 'trait', keywords: [], sourceLabel: f.name });
          if (rr.notAutomated.length === 0 && rr.effects.length > 0 && rr.effects.every(e => e.kind === 'regeneration' && (!e.who || e.who === 'self')) && (scope?.kind === 'self.bloodied' || (scope?.kind === 'not' && scope.p.kind === 'self.bloodied'))) {
            for (const e of rr.effects as Array<Extract<Effect, { kind: 'regeneration' }>>) {
              const amount = e.amount + (e.ability ? Math.max(0, Math.floor(Math.floor((ctx.abilities[e.ability] - 10) / 2) * (e.abilityFactor ?? 1))) : 0);
              if (!base.regeneration || amount > base.regeneration.amount) base.regeneration = { amount, ...(scope.kind === 'self.bloodied' ? { whileBloodiedOnly: true } : {}) };
            }
            lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
            continue;
          }
          // GRIND w15: the same ally aura with the RADIUS IN THE HEAD — "While adjacent to you, allies gain
          // resist 2 to all damage" (Rune of Protection). The scope is the aura's reach, not a predicate.
          if (rr.notAutomated.length === 0) {
            const aura = allyResistAura(f.name, rr.effects, head);
            if (aura) {
              base.auras.push(aura);
              lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
              continue;
            }
          }
          lines.push(notedLine(f.name, f.kind, sentence, `${body} (standing scope, no trigger: ${head})`));
          continue;
        }
        lines.push(notedLine(f.name, f.kind, sentence, `trigger not understood: ${head}`));
        for (const n of r.notAutomated) lines.push(notedLine(f.name, f.kind, sentence, n));
        headNotUnderstood = true;
        continue;
      }
      for (const n of r.notAutomated) lines.push(notedLine(f.name, f.kind, sentence, n));
      if (r.effects.length > 0) {
        const cost = ACTION_COST.find(([re]) => re.test(sentence))?.[1] ?? 'none';
        const filter: NonNullable<TriggerDef['filter']> = { ...(parsed.filter ?? {}), ...budget, ...(caQual.requiresCA ? { requiresCA: true } : {}) };
        // 0.8.325 (the 0.8.318 owed item, Firewind Blade): "Whenever you hit ONE OR MORE targets with a fire power using
        // this weapon, one enemy adjacent to you takes fire damage" answers the USE — a burst that hit three creatures
        // fired it three times. An answer about somebody other than the creatures hit fires once per attack; one on
        // each creature hit (Forceful Power) keeps the per-hit reading.
        if (parsed.when === 'hit' && /\bhits? (?:one or more (?:targets?|creatures?|enem(?:y|ies))|at least one (?:target|creature|enemy))\b/i.test(head)
          && r.effects.every(e => { const w = (e as { who?: string }).who; return !!w && w !== 'target' && w !== 'eachTarget' && w !== 'triggering'; })) {
          filter.oncePerAttack = true;
        }
        // Coverage batch 3b: a no-action answer on the ATTACKER ("any enemy that attacks you with a melee attack takes damage
        // equal to your Strength modifier" — Steely Defense) follows the attack, hit or miss (`afterAttack`); `attacked`
        // answers before the roll, where an answer that shapes the attack belongs.
        const afterIt = parsed.when === 'attacked' && parsed.who === 'enemy' && (cost === 'none' || cost === 'free') && onAttackerOnly(r.effects);
        // … and an answer to an ALLY's miss that names "the enemy" is aimed at the attacker (see `aimAtAttacker`).
        if (parsed.when === 'allyMissed') aimAtAttacker(r.effects);
        // 0.8.331 (owed — "when you spend an action point to make an attack, EACH TARGET YOU HIT takes …"): a body about the
        // creatures the action point's attack HITS answers that attack's hits (`hit` + `apAttack`), not its use — Calm
        // Before the Flame, Condemning Action, Incendiary Action, Dooming Action ("one target hit": once per attack),
        // Hellfire Action ("on a hit"). An ally's attack is not the owner's to follow: reported whole.
        let apWhen: TriggerDef['when'] | null = null;
        const apBody = body.replace(/\s+/g, ' ').trim();
        if (parsed.when === 'spendActionPoint' && filter.apSpentOn === 'attack' && (AP_HIT_BODY.test(apBody) || AP_EACH_TARGET_BODY.test(apBody))) {
          // "each creature you hit OR MISS" is every target; an ally's attack is not the owner's to follow — reported whole.
          if ((parsed.who && parsed.who !== 'self') || AP_EACH_TARGET_BODY.test(apBody)) {
            lines.push(notedLine(f.name, f.kind, sentence, `${apBody} (the action point's attack: ${parsed.who && parsed.who !== 'self' ? "an ally's attack is not followed" : 'every target of it is not followed'})`));
            continue;
          }
          apWhen = 'hit';
          delete filter.apSpentOn;
          filter.apAttack = true;
          if (/\b(?:one|the first) (?:target|creature|enemy)\b/i.test(apBody)) filter.oncePerAttack = true;
          // The body's subject IS the creature hit ("any enemy you hit with that attack takes a -2 penalty"): an effect the
          // clause grammar left on its default subject (the owner) lands on that creature.
          if (AP_HIT_SUBJECT.test(apBody)) for (const e of r.effects) if ('who' in e && (!(e as { who?: string }).who || (e as { who?: string }).who === 'self')) (e as { who?: string }).who = 'target';
        }
        // 0.8.331: "the attack's damage roll gains …" in an ALLY's action-point head is that ally's attack.
        if (parsed.when === 'spendActionPoint' && parsed.who === 'ally' && filter.apSpentOn) {
          for (const e of r.effects) if (e.kind === 'modifier' && (!e.who || e.who === 'self')) e.who = 'triggeringAlly';
          // 0.8.348 (D-LEADERS, Fey Command): "the ally can teleport 1 square" — the ally that spent the point.
          // Its square is the ally's to pick; when its seat cannot be asked the delve says so and leaves the token (by hand).
          if (rebindApAllyMovers(r.effects) > 0 && r.effects.some(e => e.kind === 'teleport' && !e.destination)) {
            // 0.8.351 (O-LEADERS): with the ally's seat not asked, the engine places it as the brain would (`brainOwnTeleportCell`).
            const n = 'the ally aims its own teleport: its seat is asked when the use can pause; otherwise the engine places it as the brain would (beside an enemy, flanking where it can) and says so — move it by hand if another square was wanted';
            lines.push(notedLine(f.name, f.kind, sentence, n));
            r.notAutomated.push(n);
          }
        }
        // 0.8.348 (D-LEADERS, Torpid / Breaching Action): an answer about creatures other than the ones hit answers the
        // action point's attack once.
        if (apAttackAnswersOnce(apWhen ?? parsed.when, filter, r.effects)) filter.oncePerAttack = true;
        // 0.8.330 (Relentless Knight — read since 0.8.330's "spend an additional healing surge"): a no-action answer whose
        // whole body is "you CAN spend a(n additional) healing surge" spends a daily resource — the seat is asked
        // (declining keeps the surge), as a no-action encounter card is; it never fires by itself.
        // The user's own surge only ("… one ally within 5 squares OF YOU can spend a healing surge" is the ally's).
        const optionalSurge = cost === 'none' && OWN_OPTIONAL_SURGE.test(sentence)
          && r.effects.every(e => e.kind === 'heal' && e.surge && !e.noSurgeSpent && (e.who == null || e.who === 'self'));
        // 0.8.335 (PoFhzjkWTvezwzo9HnYV — Pouncing Form): the owner's own optional shift answering the owner's
        // own Wild Shape is the seat's to take or leave, and the seat's to aim. A no-action rider's response cannot pause
        // for the shift's destination, so the engine had walked the druid where it liked (into a corner, 4 squares) and
        // the player never saw a window: the rider is OFFERED (a reaction window; declining stays put), and its shift is
        // aimed by the seat whatever the reaction setting once the answer runs (`alwaysAsk`, as Wild Shape's exit shift).
        const ownUseShift = cost === 'none' && parsed.when === 'usedPower' && parsed.who === 'self' && !!filter.whileNotInBeastForm
          && r.effects.length > 0 && r.effects.every(e => e.kind === 'shift' && e.optional && (e.who == null || e.who === 'self'));
        if (ownUseShift) for (const e of r.effects) if (e.kind === 'shift') (e as { alwaysAsk?: boolean }).alwaysAsk = true;
        curTrigger = {
          when: apWhen ?? (afterIt ? 'afterAttack' : parsed.when),
          ...(parsed.who ? { who: parsed.who } : {}),
          ...(Object.keys(filter).length ? { filter } : {}),
          then: { effects: r.effects },
          actionCost: cost,
          // A no-action rider fires by itself (the engine never asks for a
          // cost of 'none'); a free or immediate action is the seat's choice
          // and is OFFERED, never forced — the same rule the override table
          // applies to Power Strike.
          auto: cost === 'none' && !optionalSurge && !apPrice && !ownUseShift,
          ...(optionalSurge ? { offer: true, offerDeclineLabel: 'Keep the surge' } : {}),
          ...(ownUseShift ? { offer: true, offerDeclineLabel: 'Stay put' } : {}),
          ...(apPrice ? { actionPointCost: 1 as const, ...(cost === 'none' ? { offer: true, offerDeclineLabel: 'Keep the action point' } : {}) } : {}),
          label: f.name,
          feature: key,
          // 0.8.330 (lane pn-wrong-auto-3): "… you OR AN ALLY" — the ally's half as more heads (`TriggerDef.also`).
          ...(parsed.also?.length ? { also: parsed.also.map(h => ({ when: h.when, ...(h.who ? { who: h.who } : {}), ...(h.filter ? { filter: h.filter } : {}) })) } : {}),
        };
        base.triggers.push(curTrigger);
        // … and the half the grammar could not read is said, never dropped.
        if (parsed.allyHalfNote) lines.push(notedLine(f.name, f.kind, sentence, parsed.allyHalfNote));
        if (r.notAutomated.length === 0 && !parsed.allyHalfNote) lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
      } else if (r.notAutomated.length === 0) {
        // A trigger head over a body that is only rules the engine already enforces (S4).
        lines.push(restatedRuleLine(f.name, f.kind, sentence));
      }
      continue;
    }

    // No trigger: only a standing resistance (and, S3, a cheaper second wind) has a slot on the combatant.
    const r = parseEffectText(prepped, { who: 'trait', keywords: [], sourceLabel: f.name });
    // S3 (heal.secondWind, 32 elements): "You can use your second wind as a free action." is not an action
    // to take now — it is what second wind COSTS this creature from here on (`Passives.secondWindAction`).
    // A sentence that lowers the cost for someone else ("You and any allies within 5 squares of you can use
    // second wind as a minor action") has no slot and stays a note.
    // A timed permission remains an effect of its trigger; it cannot be hoisted
    // to a permanent passive when its trigger or activation context is absent.
    {
      const only = r.effects.length === 1 && r.notAutomated.length === 0 ? r.effects[0] : null;
      const granted = only?.kind === 'grantedAction' && only.effects.length === 1
        && (only.action === 'free' || only.action === 'minor') && (!only.who || only.who === 'self')
        ? only.effects[0] : null;
      const sw = only?.kind === 'secondWind' ? only : granted?.kind === 'secondWind' ? granted : null;
      const asAction = sw?.asAction ?? (granted && only?.kind === 'grantedAction' ? only.action : undefined);
      if (only?.kind !== 'grantedAction' && sw && sw.mode === 'use' && (!sw.who || sw.who === 'self') && (asAction === 'free' || asAction === 'minor')) {
        base.secondWindAction = asAction;
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
    }
    if (r.notAutomated.length === 0 && r.effects.length > 0) {
      // S5 (move.speedAndModes): a standing mode or speed with no clock — a trait, or a Speeds entry.
      const modes = r.effects.every(e => (e.kind === 'moveMode' && !e.duration && (!e.who || e.who === 'self')) || (e.kind === 'trait' && (!e.who || e.who === 'self')));
      if (modes) {
        for (const e of r.effects as Array<Extract<Effect, { kind: 'moveMode' | 'trait' }>>) {
          // SC1: a standing trait the sentence names ("You ignore difficult terrain when you shift").
          if (e.kind === 'trait') { if (!(base.traits ??= []).includes(e.trait)) base.traits.push(e.trait); continue; }
          if (e.mode === 'hover') { (base.speeds ??= {}).hover = true; (base.traits ??= []).push('hover'); }
          else if (e.mode === 'phasing' || e.mode === 'ignoreDifficultTerrain') (base.traits ??= []).push(e.mode);
          else (base.speeds ??= {})[e.mode] = e.value ?? 'speed';
        }
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      // S6 (stance.regeneration): a standing regeneration ("you gain regeneration 2 while bloodied" — Diabolic
      // Transformation's form riders aside) lands on `Passives.regeneration`; the amount is resolved against the
      // sheet here, as the damage counts are.
      const regen = r.effects.every(e => e.kind === 'regeneration' && (!e.who || e.who === 'self') && e.duration === 'permanent');
      if (regen) {
        for (const e of r.effects as Array<Extract<Effect, { kind: 'regeneration' }>>) {
          const amount = e.amount + (e.ability ? Math.max(0, Math.floor(Math.floor((ctx.abilities[e.ability] - 10) / 2) * (e.abilityFactor ?? 1))) : 0);
          if (!base.regeneration || amount > base.regeneration.amount) base.regeneration = { amount, ...(e.whileBloodied ? { whileBloodiedOnly: true } : {}) };
        }
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        continue;
      }
      const standing = r.effects.every(e => (e.kind === 'resist' || e.kind === 'vulnerable') && e.duration === 'permanent' && (!e.who || e.who === 'self'));
      if (standing) {
        for (const e of r.effects as Array<Extract<Effect, { kind: 'resist' | 'vulnerable' }>>) {
          // 0.8.330 (review fix B2 — Storm Scion: "lightning resistance and thunder resistance equal to your Constitution
          // modifier"): the ability term is resolved against the sheet, as the regeneration branch above does; it had
          // been dropped, so the line said "automated" over resist 0.
          const value = e.value + (e.ability ? Math.max(0, Math.floor(Math.floor((ctx.abilities[e.ability] - 10) / 2) * (e.abilityFactor ?? 1))) : 0);
          (e.kind === 'resist' ? base.resist : base.vulnerable).push({ type: e.type, value });
        }
        lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
      } else {
        const aura = allyResistAura(f.name, r.effects, sentence);
        if (aura) {
          base.auras.push(aura);
          lines.push({ source: f.name, kind: f.kind, text: sentence, verdict: 'automated', via: 'grammar' });
        } else {
          lines.push(notedLine(f.name, f.kind, sentence, `${sentence} (no trigger to apply it on)`));
        }
      }
      continue;
    }
    if (r.notAutomated.length === 0) { lines.push(restatedRuleLine(f.name, f.kind, sentence)); continue; }
    for (const n of r.notAutomated) lines.push(notedLine(f.name, f.kind, sentence, n));
  }
  closePathMark();

  // SC1 (the seated ranking: Rogue Tactics, Ardent Mantle, Commanding Presence, Elemental Manifestation, the Knight
  // Hospitaler's level-1 feature, Lay on Hands, Swordmage Aegis — the class-feature INTROS): an element whose rule
  // nodes are ONLY grants and selects is a carrier by the compendium's own structure — what it does is on the sheet
  // as the element it grants or the option chosen. When at least one of its sentences is the builder's ("Choose one
  // of the following tactics", "Benefit: You gain the shield of devotion power") and the grammar compiled NOTHING
  // from the rest, the rest is the grant's prose ("Rogues operate in a variety of ways", "enemies that strike their
  // companions risk their righteous anger"): Part 6 rule 2. An element with a statadd, a modify or a textstring
  // node, or with no nodes at all (Genasi Soul's either-or budget), keeps every line as it is.
  {
    const tags = f.builderRuleTags ?? [];
    const carrier = tags.length > 0 && tags.every(t => t === 'grant' || t === 'select');
    const builderOwned = lines.some(l => l.via === 'builder' || l.family === 'none.builderSide' || l.family === 'none.builderGrant');
    const compiledAny = lines.some(l => (l.verdict === 'automated' || l.verdict === 'manual') && l.via === 'grammar');
    // SC2 (the seated ranking: Lay on Hands, Ardent Mantle — three and two sheets): a carrier with NO builder sentence
    // whose prose speaks of the element by its own name ("Using the lay on hands power, paladins can grant…", "Various
    // emotional states, called mantles, can safeguard the mind") is the intro of the thing it grants or offers —
    // the name, or its last word of four letters or more and that word's plural.
    const namesItself = (() => {
      const text = (f.text ?? '').toLowerCase();
      const name = f.name.toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
      if (!name || !text) return false;
      if (text.includes(name)) return true;
      const last = name.split(/\s+/).pop() ?? '';
      return last.length >= 4 && new RegExp(`\\b${last.replace(/[^a-z0-9]/g, '')}(?:s|es)?\\b`, 'i').test(text);
    })();
    if (carrier && (builderOwned || namesItself) && !compiledAny) {
      for (const l of lines) {
        if (l.verdict !== 'noted' || hasCombatCriticalRange(l.text)) continue;
        l.verdict = 'noPlayEffect'; l.via = 'residual'; l.family = 'none.builderSide'; l.rule = RESIDUAL_RULE['none.builderSide'];
        l.note = `${l.note ?? l.text} (the prose of a builder choice or grant)`;
      }
    }
  }

  // SC2 (the seated ranking: Blood Is Life — two sheets): a sentence that RESTATES a rest sentence of the same element
  // in that sentence's own words ("Once during a short rest, an ally adjacent to you can willingly lose one healing
  // surge to allow you to regain hit points equal to your bloodied value. You regain hit points equal to your bloodied
  // value.") is the rest's: it shares a run of four words or more with the out-of-combat sentence before it and
  // opens no event of its own. Part 6 rule 1.
  {
    const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
    let rest: string[] | null = null;
    for (const l of lines) {
      if (l.verdict === 'noPlayEffect' && l.family === 'none.outOfCombat') { rest = words(l.text); continue; }
      if (!rest || l.verdict !== 'noted' || l.via !== 'grammar') continue;
      if (/^(?:when|whenever|if|while|after|before|once|each time|the first time|at the)\b/i.test(l.text.trim())) continue;
      const w = words(l.note ?? l.text);
      const restJoined = ` ${rest.join(' ')} `;
      let shared = false;
      for (let i = 0; i + 4 <= w.length && !shared; i++) if (restJoined.includes(` ${w.slice(i, i + 4).join(' ')} `)) shared = true;
      if (!shared) continue;
      l.verdict = 'noPlayEffect'; l.via = 'residual'; l.family = 'none.outOfCombat'; l.rule = RESIDUAL_RULE['none.outOfCombat'];
      l.note = `${l.note ?? l.text} (restates the rest sentence before it)`;
    }
  }

  // pass69 (epic delve GAP-1): once a chosen-scope clause has bound, the sentence that MAKES the choice is no
  // longer a builder-side no-op ("the builder already handled it" — which was false while nothing carried the
  // group into play). It becomes an automated line naming what the scope bound to, so the sheet and the audit
  // both read the group the bonus is actually testing.
  if (chosenScope.hit) {
    const { kind, values } = chosenScope.hit;
    for (const l of lines) {
      if (!CHOICE_SENTENCE.test(l.text.trim())) continue;
      l.verdict = 'automated'; l.via = 'grammar';
      delete l.family; delete l.rule;
      l.note = `${kind === 'implement' ? 'implement type' : 'weapon group'}: ${values.join(', ')}`;
    }
  }

  // 0.8.330 (lane pn-wrong-auto-2 — the sorcerer's Wild Surge: "Reroll the attack roll. If you roll a natural 1 again, you
  // take 2d10 + your Charisma modifier damage, and you can't use Wild Surge again during this encounter"): a roll answer
  // whose price or drawback stays in the notes is not made — free, it is a different feature (`ROLL_DRAWBACK`, as
  // compilePcPower).
  // 0.8.330 (lane pn-wrong-auto-2 — Dual-Blade Action: "You can spend an action point to make one melee basic attack with your
  // primary weapon and another one with your offhand weapon, instead of taking an extra action. You gain a bonus to the
  // damage rolls equal to your Wisdom modifier."; Ravaging Action): the bonus is the action point's attacks' — read alone it
  // was a STANDING +Wisdom to every damage roll, while the attacks it belongs to were noted. With the action point's
  // sentence noted, the damage bonus after it is reported with it.
  {
    const apAt = lines.findIndex(l => l.verdict === 'noted' && /\b(?:can|may)\s+spend\s+(?:an|one|1)\s+action\s+points?\b/i.test(l.text));
    if (apAt >= 0) {
      for (const l of lines.slice(apAt + 1)) {
        if (l.verdict !== 'automated' || !/^you gain a bonus to (?:the|each|your) damage rolls?\b/i.test(l.text.trim())) continue;
        base.modifiers = base.modifiers.filter(m => !(m.applies === 'damage' && m.source === f.name));
        l.verdict = 'noted';
        l.note = `${l.text.trim().replace(/[.]+$/, '')} (the action point's attacks, noted before it)`;
      }
    }
  }
  // 0.8.342: the named-power benefits built as triggers (Cruel Cut Style's Furious Smash and Predator's Strike), which
  // `expandNamedPowerBenefits` left out of the sentences above.
  for (const nb of f.text ? namedPowerBenefitTriggers(String(f.text), f.name, ctx.abilities ?? null) : []) {
    base.triggers.push(nb.trigger);
    lines.push({ source: f.name, kind: f.kind, text: nb.text, verdict: 'automated', via: 'grammar' });
    anyGrammar = true;
  }
  // 0.8.330 (lane pn-wrong-auto-2 — Burden of Leadership: "you CAN spend a healing surge to allow that ally to regain hit
  // points …"): an answer whose price is the owner's own surge is the owner's to pay — offered to a seat (spend it or keep
  // it), taken by an automatic owner (with a surge to pay: `canPay`). It fired by itself on every seat.
  base.triggers = base.triggers.map(t => t.actionCost === 'none' && t.auto !== false && !t.offer
    && (t.then.effects ?? []).some(e => (e.kind === 'loseSurge' && e.who === 'self') || (e.kind === 'heal' && e.surge && e.noHitPoints && e.who === 'self'))
    ? { ...t, auto: false, offer: true, offerDeclineLabel: 'Keep the surge' } : t);
  // …and a feature built on a ROLL TABLE ("roll a d6 to substitute one of the results below. <table>d6 …" — Wild Surge,
  // Chaos Action, Insane Action) has no trigger the grammar can read: its rows had become effects of ONE trigger, every row
  // applied on every event (the sorcerer slid, fell prone, was dazed and rerolled on each attack roll; a second trigger
  // dealt it 2d10 and stunned it). The table is reported, and nothing fires.
  if (/<table>\s*d\d+\b/i.test(f.text ?? '') && base.triggers.length) {
    base.triggers = [];
    lines.push(notedLine(f.name, f.kind, 'roll table', 'the roll table is not automated — roll it and apply the row by hand'));
  }
  // 0.8.330 (lane pn-wrong-auto-2 — Vicious Action: "When you spend an action point to make an attack and that attack misses,
  // you can reroll that attack roll"; Accurate Action, Moonkissed Action, Undaunted Action, Kulkor Persistence): the answer
  // fires as the point is SPENT, before the attack is rolled — the reroll or the second die had nothing to change. Reported.
  {
    const early = base.triggers.filter(t => t.when === 'spendActionPoint' && changesRoll(t));
    if (early.length) {
      base.triggers = base.triggers.filter(t => !early.includes(t));
      lines.push(notedLine(f.name, f.kind, 'action point attack roll', "the roll answer on the action point's attack is not automated (the point is spent before the attack is rolled) — make it by hand"));
    }
  }
  // 0.8.331: "… from only one of them" binds every trigger this feature compiled; with none to bind, the sentence is said.
  if (oneAmongOwners) {
    if (base.triggers.length) base.triggers = base.triggers.map(t => ({ ...t, filter: { ...(t.filter ?? {}), oneAmongOwners: true } }));
    else {
      const l = lines.find(x => x.verdict === 'automated' && ONE_AMONG_OWNERS.test(x.text.trim()));
      if (l) { l.verdict = 'noted'; l.note = l.text.trim(); }
    }
  }
  {
    const price = lines.find(l => l.verdict === 'noted' && ROLL_DRAWBACK.test(l.note ?? l.text));
    const kept = price ? base.triggers.filter(t => !changesRoll(t)) : base.triggers;
    if (price && kept.length < base.triggers.length) {
      base.triggers = kept;
      const said = (price.note ?? price.text).replace(/\s+/g, ' ').slice(0, 120);
      lines.push(notedLine(f.name, f.kind, said, `the roll answer is not made: its price is not read ("${said}") — make it by hand`));
    }
  }

  // 0.8.353 (O-GRAMMAR-E item 5 — Enhanced Font of Life): a feat's bonus to the saves a grammar-read feature grants (Font of Life's
  // start-of-turn save). Only the save rewrites land here; the other rewrite kinds keep their override-table path.
  {
    const saveRw = (ctx.triggerRewrites ?? []).filter(r => r.saveBonus);
    if (saveRw.length) for (const t of base.triggers) for (const src of applyTriggerRewrites(t, saveRw, ctx.abilities)) {
      lines.push({ source: f.name, kind: f.kind, text: `${t.label}: modified by ${src}`, verdict: 'automated', via: 'grammar', note: `${src} adds to the saving throws this feature grants` });
    }
  }

  return {
    ...base, lines, verdict: rollupLines(lines),
    via: anyGrammar ? 'grammar' : anyBuilder ? 'builder' : 'empty',
    notAutomated: lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text),
  };
}

/**
 * 0.8.331 (lane sight-oa-1003; 5q7iSrscb83CUyYVhOXR #14 — Harrowing Swarm Captain): the leave not to provoke
 * from the TARGET of the attack alone. RC p.246: a ranged or an area attack provokes from every adjacent enemy; these
 * sentences except the creatures the attack targets, and an adjacent enemy it does not target still swings.
 *
 *   "You do not provoke an opportunity attack from the target of your attack."   (Harrowing Swarm Captain / Scout /
 *     Stalker, under their head "When you are attacking with a bow or a crossbow and you have proficiency with that
 *     weapon, you gain the following two benefits." — the carried scope)
 *   "When you use an area arcane power, you do not provoke opportunity attacks from the creatures you target with that
 *     power."                                                                    (Nimble Spellcaster)
 *
 * The kinds are the words "ranged" / "area" of an own head ("an area arcane power"); with no own head (a carried scope or
 * none) both, since only those provoke. The head's other words are a scope the scope grammar reads ("with arcane
 * attacks"); a scope it cannot read is carried as a note and nothing is exempted.
 */
/**
 * 0.8.348 (D-SIGHT; owed since 0.8.331): the exemption from ONE designated creature's opportunity attacks.
 *
 *   "Your ranged sorcerer attacks do not provoke opportunity attacks from a creature subject to your shroud."
 *                                                                                  (Menacing Sorcery, Dragon 385)
 *   "When you use evil eye of the Vistani against your oath of enmity target, you do not provoke opportunity attacks
 *    from that target."                                                          (Enmity's Eye, Dragon 380)
 *
 * The first is the owner's ranged (or area) attacks whose scope the scope grammar reads ("sorcerer" → the sorcerer's
 * powers), exempt from every creature that carries the owner's shroud (`fromDesignated`). The second is one named power
 * (`powerNames`) aimed at the designated creature: only that creature, and only as the power's target (`fromTargets` +
 * `fromDesignated`); any other adjacent enemy still takes its opportunity attack (RC p.246). A scope it cannot read is a
 * note, never an exemption.
 */
const DESIGNATION_WORDS: Array<[RegExp, NonNullable<NoProvokeAttack['fromDesignated']>]> = [
  [/^(?:subject to |under )?your (?:assassin'?s )?shroud(?:s)?$/i, 'shroud'],
  [/^your oath of enmity(?: target)?$/i, 'oath'],
  [/^your quarry$/i, 'quarry'],
  [/^(?:subject to |under )?your (?:warlock'?s )?curse$/i, 'curse'],
];
function designationOf(phrase: string): NoProvokeAttack['fromDesignated'] | null {
  const p = phrase.trim().replace(/\s+/g, ' ');
  for (const [re, which] of DESIGNATION_WORDS) if (re.test(p)) return which;
  return null;
}

function designatedNoProvoke(s: string, f: FeatureInput, carried: Predicate | null): { entry?: NoProvokeAttack; scopeNote?: string } | null {
  const noProvoke = String.raw`(?:do not|don'?t|never)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?`;
  // "Your ranged sorcerer attacks do not provoke … from a creature subject to your shroud."
  const own = new RegExp(String.raw`^your\s+([a-z' -]{3,80}?)\s+${noProvoke}\s+from\s+(?:a|an|any|each)\s+(?:creature|enemy|enemies|creatures)\s+(?:that\s+is\s+|that\s+are\s+)?((?:subject\s+to|under)\s+your\s+[a-z' ]{3,40}?)\.?$`, 'i').exec(s);
  if (own) {
    const which = designationOf(own[2]);
    if (!which) return null;
    const words = own[1].toLowerCase().split(/\s+/).filter(Boolean);
    if (!/^(?:attacks|powers)$/.test(words[words.length - 1] ?? '')) return null;
    const kinds = [...new Set(words.filter((w): w is 'ranged' | 'area' => w === 'ranged' || w === 'area'))];
    if (kinds.length === 0) return null;
    const qualifiers = words.filter(w => !['ranged', 'area', 'attack', 'attacks', 'powers', 'and', 'or'].includes(w));
    const parts: Predicate[] = [];
    if (qualifiers.length) {
      const q = scopePredicate(`with ${qualifiers.join(' ')} attacks`);
      if (!q || hasManualLeaf(q)) return { scopeNote: `the attacks this exempts are "${qualifiers.join(' ')}" — the scope was not read, so the exemption is not applied and the opportunity attacks stand` };
      parts.push(q);
    }
    if (carried) { if (hasManualLeaf(carried)) return { scopeNote: 'the scope of the benefits was not read, so the exemption is not applied and the opportunity attacks stand' }; parts.push(carried); }
    const predicate: Predicate = parts.length === 0 ? { kind: 'always' } : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
    return { entry: { source: f.name, kinds, predicate, fromDesignated: which } };
  }
  // "When you use evil eye of the Vistani against your oath of enmity target, you do not provoke … from that target."
  const named = new RegExp(String.raw`^(?:when|whenever|if)\s+you\s+use\s+(?:the\s+|your\s+)?([a-z' -]{3,60}?)(?:\s+power)?\s+against\s+(your\s+[a-z' ]{3,40}?)\s*,\s*you\s+${noProvoke}\s+from\s+(?:that|the|this)\s+(?:target|creature|enemy)\.?$`, 'i').exec(s);
  if (named) {
    const which = designationOf(named[2]);
    if (!which) return null;
    const parts: Predicate[] = [];
    if (carried) { if (hasManualLeaf(carried)) return { scopeNote: 'the scope of the benefits was not read, so the exemption is not applied and the opportunity attacks stand' }; parts.push(carried); }
    const predicate: Predicate = parts.length === 0 ? { kind: 'always' } : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
    return { entry: { source: f.name, kinds: ['ranged', 'area'], predicate, fromTargets: true, fromDesignated: which, powerNames: [named[1].toLowerCase().trim()] } };
  }
  return null;
}

function targetsNoProvoke(s: string, f: FeatureInput, carried: Predicate | null): { entry?: NoProvokeAttack; scopeNote?: string } | null {
  const body = String.raw`you\s+(?:do not|don'?t|never)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?\s+from\s+(?:the\s+targets?\s+of\s+(?:your|that|the|this)\s+(?:attacks?|powers?)|the\s+creatures?\s+(?:that\s+)?you\s+target\s+with\s+(?:that|the|this|those)\s+(?:powers?|attacks?))\.?$`;
  const bare = new RegExp(`^${body}`, 'i').exec(s);
  const headed = bare ? null : new RegExp(String.raw`^(?:when|whenever|if)\s+you\s+(?:use|make)\s+(?:an?\s+)?([a-z' -]{3,60}?)\s+(?:attacks?|powers?)\s*,\s*` + body, 'i').exec(s);
  if (!bare && !headed) return null;
  let kinds: Array<'ranged' | 'area'> = ['ranged', 'area'];
  const parts: Predicate[] = [];
  if (headed) {
    const words = headed[1].toLowerCase().split(/\s+/).filter(Boolean);
    const named = [...new Set(words.filter((w): w is 'ranged' | 'area' => w === 'ranged' || w === 'area'))];
    if (named.length === 0) return null;
    kinds = named;
    const qualifiers = words.filter(w => !['ranged', 'area', 'attack', 'and', 'or'].includes(w));
    if (qualifiers.length) {
      const q = scopePredicate(`with ${qualifiers.join(' ')} attacks`);
      if (!q || hasManualLeaf(q)) return { scopeNote: `the attacks this exempts are "${qualifiers.join(' ')}" — the scope was not read, so the exemption is not applied and the opportunity attacks stand` };
      parts.push(q);
    }
  }
  if (carried) {
    if (hasManualLeaf(carried)) return { scopeNote: 'the scope of the benefits was not read, so the exemption is not applied and the opportunity attacks stand' };
    parts.push(carried);
  }
  const predicate: Predicate = parts.length === 0 ? { kind: 'always' } : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
  return { entry: { source: f.name, kinds, predicate, fromTargets: true } };
}

/**
 * 0.8.331 (5q7iSrscb83CUyYVhOXR #6): a sentence that makes a weapon one its wielder can attack with from the
 * off hand — the compendium's Off-Hand property granted by a feature. The family (five elements):
 *   "You can treat the hand crossbow as an off-hand weapon, and you can reload it one-handed as a free action."
 *        (Two-Fisted Shooter — the hand crossbow already loads as a free action, so the reload clause changes nothing)
 *   "Treat a hand crossbow as an off-hand weapon" (Crossbow Savant's clause, when it stands alone)
 *   "You can wield a one-handed weapon in your off hand as if (as though) it were an off-hand weapon."
 *        (Two-Blade Fighting Style, its hybrid twin, Two-Blade Warrior)
 * → the feature flag `offHandWeapon:<weapon>` / `offHandWeapon:one-handed` (setup.ts `OFF_HAND_WEAPON_FEATURE`). Null for
 * anything else, including a sentence with another rule joined to it (Whirling Slayer's power grant).
 */
export function offHandWeaponFlag(sentence: string): string | null {
  const s = sentence.trim().replace(/^(?:because of [^,]+,\s*)/i, '');
  const named = /^(?:you can |you may )?treat (?:a|the|any|your) ([a-z][a-z' -]{1,30}?) as an off-hand weapon(?:,? and you can reload it one-handed as a free action)?[.!]?$/i.exec(s);
  if (named) return `offHandWeapon:${named[1].toLowerCase()}`;
  if (/^you can wield a one-handed (?:melee )?weapon in your off hand (?:as if|as though) it were an off-hand weapon[.!]?$/i.test(s)) return 'offHandWeapon:one-handed';
  return null;
}

/** 0.8.331 (owed): a body about the creatures an attack HITS — "each target you hit", "targets hit by the attack",
 *  "one target hit by that attack", "creatures hit by that attack", "on a hit". */
const AP_HIT_BODY = /\b(?:targets?|creatures?|enem(?:y|ies))\s+(?:that\s+)?(?:you\s+hit(?!\s+or\s+miss)|(?:is\s+|are\s+)?hit\s+by\s+(?:that|the|this|your|it)\b)|\bthat (?:is|are) hit by (?:that|the|this|your) attack\b|\bon a hit\b|\b(?:the|that|this) (?:extra )?attack deals\b/i;
/** 0.8.331: the body's SUBJECT is the creature the attack hit ("any enemy you hit with that attack takes …"). */
const AP_HIT_SUBJECT = /^(?:any|each|every|one|the first|the)\s+(?:targets?|creatures?|enem(?:y|ies))\b[^,.;]{0,60}?\b(?:that\s+(?:is\s+|are\s+)?)?(?:you\s+hit\b|(?:is\s+|are\s+)?hit\s+by\b)/i;
/** 0.8.331: "each creature you hit or miss with the attack" — every target of the attack, which the use does not name. */
const AP_EACH_TARGET_BODY = /\b(?:targets?|creatures?|enem(?:y|ies))\s+(?:that\s+)?you\s+hit\s+or\s+miss\b/i;

const FORCED_VERB: Record<string, 'push' | 'pull' | 'slide'> ={ push: 'push', pushes: 'push', pull: 'pull', pulls: 'pull', slide: 'slide', slides: 'slide' };
const FORCED_COUNT: Record<string, number> = { one: 1, two: 2, three: 3 };

/**
 * 0.8.331 (5q7iSrscb83CUyYVhOXR #12): a standing increase to the distance of the owner's own forced moves.
 *   Fierce Thrasher Form (Dragon 382): "While you are in beast form and use a beast form power that pushes, pulls, or
 *     slides the target, increase the distance of the push, pull, or slide by 1 square."
 *   Tactical Adept: "You increase the number of squares your ranged attacks push enemies by 2."
 * Only these two shapes; a power named by name ("your wild focus", "your maledictor's doom") stays noted.
 */
/**
 * 0.8.332 (5q7iSrscb83CUyYVhOXR #12 — Polearm Momentum, Martial Power): "Whenever you use a polearm or a
 * spear attack to push or slide a target 2 or more squares, you can also knock that target prone at the end of the
 * forced movement." The weapon groups are the wield scope — a polearm or a spear, whether swung as the weapon or used as
 * the implement of an implement attack (the druid's Alfsair Spear under Savage Rend); the count is the printed floor.
 * "Push or slide" lists the moves; "you can" is a free benefit, applied without a prompt.
 */
export function forcedMovePronePassive(sentence: string, source: string): ForcedMoveProne | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^(?:when|whenever|if|each time) you (?:use|make) an? ((?:[a-z -]+?)) attack to ((?:(?:push|pull|slide)(?:,? (?:or )?)?)+) (?:a|the|an enemy|an? creature|an?) ?(?:target|enemy|creature)? ?(\d+|one|two|three|four|five) or more squares, you (?:can|may) (?:also )?knock (?:that|the) (?:target|enemy|creature) prone(?: at the end of (?:the|that|its) forced movement)?$/i.exec(s);
  if (!m) return null;
  const groups = (m[1].toLowerCase().match(/\b(?:axe|bow|crossbow|flail|hammer|heavy blade|light blade|mace|pick|polearm|sling|spear|staff|unarmed)\b/g) ?? []);
  if (!groups.length) return null;
  const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  const minSquares = WORDS[m[3].toLowerCase()] ?? Number(m[3]);
  const moves = [...new Set((m[2].toLowerCase().match(/\b(?:push|pull|slide)\b/g) ?? []).map(w => FORCED_VERB[w]))];
  if (!moves.length || !Number.isFinite(minSquares)) return null;
  return { source, moves, minSquares, predicate: { kind: 'weaponGroup', any: [...new Set(groups)] } };
}

/** The weapon groups a `weaponGroup` leaf names, for a line's note. */
function weaponGroupsIn(p: Predicate | undefined): string[] {
  if (!p) return [];
  if (p.kind === 'weaponGroup') return p.any;
  if (p.kind === 'and') return p.all.flatMap(weaponGroupsIn);
  if (p.kind === 'or') return p.any.flatMap(weaponGroupsIn);
  return [];
}

export function forcedDistanceModifier(sentence: string, source: string): (Modifier & { forcedMoves?: Array<'push' | 'pull' | 'slide'> }) | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  const verbs = (list: string): Array<'push' | 'pull' | 'slide'> => [...new Set((list.toLowerCase().match(/\b(?:pushes|pulls|slides|push|pull|slide)\b/g) ?? []).map(w => FORCED_VERB[w]))];
  const a = /^(while you are in beast form and )?(?:when(?:ever)? you )?use an? ([a-z -]+?) power that ((?:(?:pushes|pulls|slides)(?:,? (?:or )?)?)+) the target, increase the distance of the ((?:(?:push|pull|slide)(?:,? (?:or )?)?)+) by (\d+|one|two|three) squares?$/i.exec(s);
  if (a) {
    const scope = a[2].toLowerCase().trim();
    const all: Predicate[] = [];
    if (scope === 'beast form') all.push({ kind: 'keyword', any: ['beast form'] });
    else if (['melee', 'ranged', 'close', 'area'].includes(scope)) all.push({ kind: 'attackType', any: [scope as 'melee'] });
    else if (scope !== 'attack' && scope !== '') return null;
    if (a[1]) all.push({ kind: 'self.stance', form: 'form', label: 'beast' } as Predicate);
    const moves = verbs(a[3]).filter(v => verbs(a[4]).includes(v));
    const value = FORCED_COUNT[a[5].toLowerCase()] ?? parseInt(a[5], 10);
    if (!moves.length || !(value > 0)) return null;
    return { source, applies: 'forcedDistance', type: 'untyped', value, predicate: all.length ? { kind: 'and', all } : { kind: 'always' }, forcedMoves: moves };
  }
  const b = /^you increase the number of squares your (melee|ranged|close|area)? ?attacks (push|pull|slide) (?:enemies|creatures|targets) by (\d+|one|two|three)$/i.exec(s);
  if (b) {
    const value = FORCED_COUNT[b[3].toLowerCase()] ?? parseInt(b[3], 10);
    const predicate: Predicate = b[1] ? { kind: 'attackType', any: [b[1].toLowerCase() as 'melee'] } : { kind: 'always' };
    return value > 0 ? { source, applies: 'forcedDistance', type: 'untyped', value, predicate, forcedMoves: [FORCED_VERB[b[2].toLowerCase()]] } : null;
  }
  // 0.8.335 (PoFhzjkWTvezwzo9HnYV — Hamanu's Terrible Roar, a Sorcerer-King's Boon): "Whenever you hit a target
  // with a power that pushes the target, you can push the target 1 extra square." Every push the owner's own powers make
  // on a hit is one square longer; "you can" is the pusher's choice of distance, which a push already is ("up to").
  const c = /^(?:when|whenever|each time) you hit (?:a|the|an?) (?:target|creature|enemy) with an? (?:([a-z -]+?) )?(?:power|attack) that ((?:(?:pushes|pulls|slides)(?:,? (?:or )?)?)+) (?:the|that|a) (?:target|creature|enemy), you (?:can|may) ((?:(?:push|pull|slide)(?:,? (?:or )?)?)+) (?:the|that) (?:target|creature|enemy) (\d+|one|two|three) (?:extra|additional|more) squares?$/i.exec(s);
  if (c) {
    const scope = (c[1] ?? '').toLowerCase().trim();
    const all: Predicate[] = [];
    if (['melee', 'ranged', 'close', 'area'].includes(scope)) all.push({ kind: 'attackType', any: [scope as 'melee'] });
    else if (['arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'elemental', 'ki', 'beast form'].includes(scope)) all.push({ kind: 'keyword', any: [scope] });
    else if (scope !== '' && scope !== 'attack') return null;
    const moves = verbs(c[2]).filter(v => verbs(c[3]).includes(v));
    const value = FORCED_COUNT[c[4].toLowerCase()] ?? parseInt(c[4], 10);
    if (!moves.length || !(value > 0)) return null;
    return { source, applies: 'forcedDistance', type: 'untyped', value, predicate: all.length ? { kind: 'and', all } : { kind: 'always' }, forcedMoves: moves };
  }
  // 0.8.353 (O-GEAR2 — Gauntlets of the Ram): "Add 1 square to the distance of any push effect you create."
  const d = /^add (\d+|one|two|three) squares? to the distance of any ((?:(?:push|pull|slide)(?:,? (?:or )?)?)+) effects? you create$/i.exec(s);
  if (d) {
    const value = FORCED_COUNT[d[1].toLowerCase()] ?? parseInt(d[1], 10);
    const moves = verbs(d[2]);
    return value > 0 && moves.length ? { source, applies: 'forcedDistance', type: 'untyped', value, predicate: { kind: 'always' }, forcedMoves: moves } : null;
  }
  return null;
}

/**
 * 0.8.344 (SsOeLwRvZhOICiNhVotn #4 — Ring of Giants, paragon tier: "Gain a +2 bonus to critical hit damage per
 * enhancement bonus of the weapon you wield"): a flat bonus to the damage of the owner's CRITICAL hits only (`critDamage`,
 * read by attack.ts `critExtras`), multiplied by the wielded weapon's enhancement bonus when the sentence says "per
 * enhancement bonus". The whole sentence or nothing; the item compendium prints this shape once.
 */
export function critDamageModifier(sentence: string, source: string): Modifier | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^(?:you )?gain an? \+(\d+) (?:(item|untyped|power|feat) )?bonus to (?:the )?(?:critical hit damage|damage (?:of|on|with) (?:your )?critical hits)( per (?:point of )?enhancement bonus of (?:the|your) weapon(?: you (?:wield|are wielding))?)?$/i.exec(s);
  if (!m) return null;
  const value = parseInt(m[1], 10);
  if (!(value > 0)) return null;
  return {
    source, applies: 'critDamage', type: (m[2]?.toLowerCase() as Modifier['type'] | undefined) ?? 'untyped', value,
    predicate: { kind: 'always' }, ...(m[3] ? { perEnhancement: true } : {}),
  };
}

/**
 * 0.8.344 (SsOeLwRvZhOICiNhVotn #5 — Surprising Charge: "When you make a charge attack against a target that
 * is granting combat advantage to you, the attack deals 1[W] extra damage if you hit with a light blade or a spear"):
 * extra damage that rides the CHARGE ATTACK's own hit — a damage modifier carrying its dice (`Modifier.dice`, "1[W]" read
 * against the swinging weapon), scoped by the charge, by the combat advantage when the sentence asks for it, and by the
 * weapon groups it names. The head had been read as the `charged` event, which fires after the charge is over: the 1[W]
 * landed as a packet of its own whether the attack hit or missed, with or without combat advantage. The whole sentence
 * or nothing.
 */
export function chargeExtraDamageModifier(sentence: string, source: string): { modifier: Modifier; note: string } | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^(?:when|whenever) you (?:make a charge attack|charge)(?: against)?(?: (?:a|an|the) (?:target|enemy|creature))?(?:,? (?:that is|who is|that's) (granting|giving) combat advantage to you)?, (?:the|that|your) (?:charge )?attack deals (?:(\d*)\[W\]|(\d+d\d+)|(\d+)) extra damage(?: (?:if|when) (?:you hit|it hits|the attack hits)(?: (?:the target )?with (.+))?)?$/i.exec(s);
  if (!m) return null;
  const all: Predicate[] = [{ kind: 'charging' }];
  const words: string[] = ['a charge attack'];
  if (m[1]) { all.push({ kind: 'target.grantsCA' }); words.push('against a target granting combat advantage'); }
  if (m[5]) {
    const GROUP = '(?:axe|bow|crossbow|flail|hammer|heavy blade|light blade|mace|pick|polearm|sling|spear|staff)s?';
    const list = new RegExp(`^(?:an? |any )?(${GROUP})((?:(?:,\\s*(?:or\\s+)?|\\s+or\\s+)(?:an? |any )?${GROUP})*)$`, 'i').exec(m[5].trim());
    if (!list) return null;
    const groups = [...new Set((m[5].toLowerCase().match(/\b(?:axe|bow|crossbow|flail|hammer|heavy blade|light blade|mace|pick|polearm|sling|spear|staff)\b/g) ?? []))];
    if (!groups.length) return null;
    all.push({ kind: 'weaponGroup', any: groups });
    words.push(`with a ${groups.join(' or a ')}`);
  }
  const dice = m[2] != null ? `${m[2] || '1'}[W]` : m[3] ? m[3].toLowerCase() : null;
  const flat = m[4] ? parseInt(m[4], 10) : 0;
  const modifier: Modifier = {
    source, applies: 'damage', type: 'untyped', value: flat, ...(dice ? { dice } : {}),
    predicate: { kind: 'and', all },
  };
  return { modifier, note: `${dice ?? flat} extra damage on the hit of ${words.join(' ')}` };
}

/** 0.8.331: the weapon groups a carried scope names ("When you are attacking with a bow or a crossbow …"). */
function weaponGroupsOf(p: Predicate | null): string[] {
  if (!p) return [];
  if (p.kind === 'weaponGroup') return [...p.any];
  if (p.kind === 'and') return p.all.flatMap(weaponGroupsOf);
  return [];
}

/** 0.8.331 (lane items-owed-1003): the warlord presences' stacking sentence — "If the ally can see multiple warlord allies
 *  who have this class feature, the ally regains hit points from only one of them (the ally's choice)" (Inspiring
 *  Presence), "If multiple warlord allies who have this class feature can see the ally, he or she gains the bonus from only
 *  one of them (ally's choice)" (Tactical Presence, the override table's). Any class word; the payoff verb is free. */
const ONE_AMONG_OWNERS = /^If\b[^,.]*\bmultiple [a-z' -]+ allies who have this (?:class )?feature\b[^,.]*,\s*(?:the ally|he or she|that ally)\b[^.]*\bfrom only one of them\b(?:\s*\((?:the )?ally'?s choice\))?\.?$/i;
