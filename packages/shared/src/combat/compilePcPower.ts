/**
 * 4e Encounter Engine — PC power compiler (§3.12).
 *
 *   compilePcPower(sheetPower, ctx) → { def, notAutomated }
 *
 * The input is the VTT sheet's own power card (`VttPower` in
 * `client/src/composables/usePowerUsage.ts`) plus the compendium entry's
 * range string: the sheet has ALREADY resolved the attack bonus and the
 * damage expression against the character's gear, feats and class
 * features, so this compiler prefers those numbers and only falls back to
 * re-parsing "1[W] + Strength modifier damage" when they are absent.
 *
 * Like the monster compiler it FAILS LOUD: any clause it cannot express
 * comes back in `notAutomated` (and on `PowerDef.notAutomated`), so the
 * table sees "this rider is yours to apply" instead of losing it.
 */

import { readAnyAttackExtra, readMoveOnAfterAttack } from './readers/moveOn-1105.js';
import { readAloftSlide, readFallGuard } from './readers/flightB-1105.js';
import { liftRetypeToggle } from './engine/damageRetype.js';
import { liftWeaponItemLines } from './weaponItemLines.js';
import { attachNextAttackRiders } from './gearRiderText.js';
import { readZoneResistChoice, specialDamageTypeChoice } from './gearItemText.js';
import { applySurgeDamageOption, surgeDamageLabel, surgeDamageOption, withoutSurgeDamageOption } from './surgeDamageOption.js';
import { weaponAlternativeRequirement } from './weaponRequirement.js';
import type {
  AbilityKey, ActionKind, AreaOrigin, AreaSpec, AttackKind, DamageSpec, DefenseKey, DurationShorthand,
  Effect, EffectWho, GrantedAugment, Modifier, MonsterSetup, MoveTiming, MoveTrail, NotExpendedWhen, PowerAugment, PowerDef, PowerUsage, Predicate, TargetSpec, TriggerDef, UsageRule, ZoneEffects,
} from './types.js';
import {
  parseEffectText, parseZoneText, missIsHalf, applyLevelScaling, durationFrom, durationListFrom, DURATION_RE,
  DAMAGE_TYPE_WORDS,
  resolveBonusEquals, scopePredicate, parseUsageRule, predicateFrom,
  parseConjurationText, parseSummonText, summonShownName, parseStandingModifier, SKILL_NAMES_ALT, inheritCheckDcs,
} from './effectText.js';
import { parseTriggerText, summonTraitFrom } from './compileMonster.js';
import { bindOwnItemWeapon } from './triggerText.js';
import { readPreventsDeath } from './leaderReaders.js';
import { grantedFreeMove } from './allyMoveGrants.js';
import { liftRegainOnDrop } from './regainOnDrop1129.js';
import { placedBy } from './modifiers.js';
import { applyWeaponLine1106 } from './weaponLine1106.js';
import { parsePcRecoveryText } from './pcRecoveryText.js';
import { flurryCountFromTargetText, flurryPackets } from './flurry.js';
import { parseRangeLine } from '../rules/rangeLine.js';
import { parseTargetLine } from '../rules/targetLine.js';
import {targetPredicateFrom} from './targetText.js';
import { readCountedTargetLine, readAttackRolls } from './readers/targetCount-1106.js';
import { parseDamageLine, parseAttackLine, pickDeliveryHalf, restoreModifierWord, type WeaponTerm } from '../powerMath.js';

/** 0.8.309: a compiled packet carries its `[W]` terms separately only when the expression prints MORE THAN ONE
 *  of them ("2[W] + 1[W] (off-hand weapon)"). A single term's hand is the packet's own `hand`, which every
 *  reader written before this already understands, so nothing new is carried for the ordinary card. */
function handedTerms(terms: WeaponTerm[]): boolean { return terms.length > 1; }
import { parseBothHitRider } from '../rules/hitEffects.js';
import { readShiftThroughEnemies, readSilentRolls } from './dGrammar.js';
import { readSustainLine, liftDropRiders, liftChanceTriggers, sayUnrolledRolls, rowFromRollTail, dropRowlessGrants } from './oGrammarA.js';
import { replaceRollAsReroll, unsayReplacedRolls, critScoredOnTarget, deityVariants, beginIsStart, burstCenteredOnTarget, unsayZoneRolls, liftDamageShare, liftCorralSlide, liftCorralEffect } from './oGrammarE.js';
import { parentWindows, readPowerWindows } from './oGrammarB.js';
import { readSustainSpec, sustainHostOf, sustainNoteFor, sustainTheUse, transformFormLine } from './oGrammarD.js';
import { firstAidCommand, sameOriginSecondary, sustainAlternates, sustainSecondary, DROP_SECONDARY_NOTES, SEED_ROW_NOTES, SURGE_RECOVERY_NOTES, TYPED_BRANCH_NOTES, dmRollTable, dropSecondaryStage, liftChanceMarks, liftOngoingDropRiders, seedOfChaosRows, surgeRecoveryRows, typedBranchRows } from './oGrammarC.js';
import { refineConjurations } from './readers/conjurations-1103.js';
import { orphanStageEffect } from './warlordGrammar1105.js';
import { rescueSurgeLine, secondEffectLineReadable } from './readers/warlordC-1106.js';
import { refineFollowUpGrants } from './readers/followUpGrant-1105.js';
import { refineConjurationPlacements } from './readers/conjurePlacement-1105.js';
import { liftEffectDamageIncrease } from '../rules/effectDamageIncrease.js';
import { refineConjurationBehaviours } from './readers/conjurationBehaviours-1105.js';
import { refineConjurationGrab, refineConjurationSenses } from './readers/conjurationLeftovers-1106.js';
import { refineProvokesWhen } from './readers/provokesWhen-1105.js';
import { refineProvokesWhen1106, refineZoneProvokes1106 } from './readers/provokesWhen-1106.js';
import { readDamageRerollPrices } from './rerollDiceText.js';
import { respellRerollItemPower } from './rerollPartialText.js';
import { withSkillCheckHead } from './rerollCheckText.js';
import { rattlingEffect } from './keywordRules.js';
import { readUnattackedPrimaryTarget } from './readers/unattackedPrimaryTarget-1212.js';
import { afterChar, atStart, behind, either, guarded, LookbehindFree, SPLIT_AFTER_DOT_BANG, SPLIT_AFTER_DOT_BANG_QUERY, SPLIT_AFTER_DOT_BANG_QUERY_CAP, SPLIT_AFTER_DOT_BANG_QUERY_CAP_BRACKET, SPLIT_AFTER_DOT_BANG_QUERY_CAP_QUOTE, SPLIT_AFTER_DOT_SEMI } from '../rules/lookbehindFree.js';

export interface PcPowerInput {
  id: string;
  name: string;
  usage: string | null;
  usageRaw?: string | null;
  actionType: string | null;
  attackType: string | null;
  /** The compendium entry's `attackTypeDetail` ("Melee weapon", "Area burst 1 within 10"). */
  rangeLine?: string | null;
  keywords: string[];
  className: string | null;
  level?: number | null;
  target: string | null;
  attackLine: string | null;
  hitLine: string | null;
  missLine: string | null;
  effectLine: string | null;
  triggerLine?: string | null;
  specialLine?: string | null;
  /** "Requirement: You must be wielding two melee weapons." */
  requirementLine?: string | null;
  /** "Sustain Minor: The zone persists." */
  sustainLine?: string | null;
  /** 0.8.351 (O-GRAMMAR-C item 5): EVERY Sustain line the card prints, in its order ("Sustain Minor: …", "Sustain Standard:
   *  …" — Feylights); `sustainLine` is the first. Absent = the one line. */
  sustainLines?: string[] | null;
  /**
   * Multi-stage powers. The compendium nests the stages by INDENTING the
   * field key — `"Hit"` is the primary's, `" Hit"` the secondary's,
   * `"  Hit"` the tertiary's, alongside `" Secondary Attack"`,
   * `" Secondary Target"` and `" Tertiary Attack"`.
   */
  /** 0.8.367 (RITQlUX3 — Thundering Armor): the card's "Primary Target" line when the card prints no "Primary
   *  Attack" (`stageLinesFrom`). Read by `readUnattackedPrimaryTarget`: a primary target the card does not attack. */
  primaryTargetLine?: string | null;
  secondaryAttackLine?: string | null;
  /** pass69 finding 9: the stage OWN attack-type / range line — " Secondary Attack Type": "Area burst 1
   *  centered on the primary target" (Acid Arrow). Nothing read it before, and the stage builder hardcoded the
   *  PRIMARY compiled area onto the secondary, so a burst centred on where the arrow landed compiled as a
   *  second "Ranged 20 from the caster" pick. Absent on most cards: a stage with no line of its own inherits
   *  the primary area, which is what the compendium silence means. */
  secondaryAttackTypeLine?: string | null;
  secondaryTargetLine?: string | null;
  secondaryHitLine?: string | null;
  secondaryMissLine?: string | null;
  secondaryEffectLine?: string | null;
  tertiaryAttackLine?: string | null;
  tertiaryAttackTypeLine?: string | null;
  tertiaryTargetLine?: string | null;
  tertiaryHitLine?: string | null;
  /** 0.8.318 (tracker tJ5w8K3pmwH4uXucoe3B — Specter of Doubt): the card's "Each Failed Saving Throw" line —
   *  "You can make the following secondary attack as a free action." Read by `stageLinesFrom`. */
  eachFailedSaveLine?: string | null;
  /** 0.8.318 (round 3): the " Beast" field — a rider keyed to the ranger's companion type (`PcPowerCtx.beastKind`). */
  beastLine?: string | null;
  /** Update 1 (S5, attack.multiHit): the card's "Weapon:" line — a benefit that holds under a wield ("If you're
   *  wielding a flail, a light blade, or a spear and have Dexterity 15 or higher, make the attack a third time" —
   *  Rain of Blows). Read by `stageLinesFrom` off the compendium's fields. */
  weaponLine?: string | null;
  /** 0.8.353 (T-WEAPONLINE): the secondary stage's own Weapon line — the compendium's "  Weapon" key (two spaces; Giant's
   *  Wake, Fangs of Steel, Barreling Swing). `weaponLine` is the card's "Weapon" / " Weapon" key. */
  secondaryWeaponLine?: string | null;
  computedAttackBonus: number | null;
  computedDamageExpression: string | null;
  targetDefense: string | null;
  type?: string | null;
  /** The sheet listed no basic attack and synthesized this card (B7); the bar tags it. */
  synthesized?: boolean;
  /**
   * Update 1 (S4, resource.powerPoints): the psionic augment tiers as the compendium prints them — the
   * `Augment` field lists the costs and each tier's lines sit in keys of the form `"<Field> (Augment N)"`
   * ("Hit (Augment 1)", "Effect (Augment 2)", "Target (Augment 2)", "Attack Type (Augment 2)", "Keyword
   * (Augment 2)"). One entry per cost, with that tier's fields keyed by their bare field name ("Hit").
   */
  augmentLines?: Array<{ cost: number; fields: Record<string, string> }>;
  /**
   * Update 1 (S7, summon.summon): the summon's special commands as the compendium prints them — the field key is
   * the action (" Standard action", " Opportunity Attack", " Minor Action", " Move Action", " Immediate Interrupt")
   * and the text its stat line ("Ranged 5; targets one creature; Intelligence vs. Will; 1d10 + Intelligence
   * modifier damage, and the target is dominated until the end of your next turn."). On a conjuration card the
   * same keys are the conjuration's own actions (Mage Hand's " Move Action": "The hand moves up to 5 squares").
   * Read by `companionLinesFrom` off the compendium's fields (the audit and the delve's Start share it).
   */
  commandLines?: Array<{ action: string; text: string }>;
  /** S7: "Intrinsic Nature" / "Instinctive Effect" — what the summon does when it was given no command this turn. */
  intrinsicLine?: string | null;
  /** S7: "Symbiosis" — what the summoner has while the summon is present. */
  symbiosisLine?: string | null;
}

export interface CompiledPcPower {
  def: PowerDef;
  notAutomated: string[];
  /** pass69 synergy GAP-11: modifiers the card puts on the ACTOR rather than on the card — a situational count
   *  the attack line names ("+1 per enemy adjacent to you"), scoped to this power by name and multiplied at
   *  roll time. Hero Setup merges them into `PcSetup.modifiers`. */
  modifiers?: Modifier[];
}

/**
 * Update 1 (S5, attack.secondaryProse): the multi-stage lines read off the compendium's fields, the ONE way
 * (the audit and the delve's Start share it). The compendium keys a stage by indenting the field name
 * (" Secondary Attack", " Hit"); nine cards print the secondary's attack line as a dot ("  Secondary Attack":
 * ".") and carry the real line deeper ("     Attack", "     Hit" — All Bets Are Off, Cruel Reaper, Weaponsoul
 * Dance); the "Weapon:" line is a benefit under a wield. A stage whose attack line is missing altogether
 * (Arc of the Righteous prints "Make the secondary attack" with no block) stays missing, and the prose then
 * fails loud in the compiler.
 */
export function stageLinesFrom(fields: Record<string, unknown> | null | undefined): Pick<PcPowerInput, 'primaryTargetLine' | 'secondaryAttackLine' | 'secondaryAttackTypeLine' | 'secondaryTargetLine' | 'secondaryHitLine' | 'secondaryMissLine' | 'secondaryEffectLine' | 'tertiaryAttackLine' | 'tertiaryAttackTypeLine' | 'tertiaryTargetLine' | 'tertiaryHitLine' | 'weaponLine' | 'secondaryWeaponLine' | 'eachFailedSaveLine' | 'beastLine'> {
  const f = fields ?? {};
  const pick = (...names: string[]): string | null => { for (const n of names) { const v = f[n]; if (typeof v === 'string' && v.trim()) return v; } return null; };
  const deepest = (bare: string, minIndent: number): string | null => {
    let best: { k: string; n: number } | null = null;
    for (const k of Object.keys(f)) {
      const m = /^(\s+)(.+)$/.exec(k);
      if (!m || m[2] !== bare || m[1].length < minIndent) continue;
      const v = f[k];
      if (typeof v !== 'string' || !v.trim()) continue;
      if (!best || m[1].length > best.n) best = { k, n: m[1].length };
    }
    return best ? String(f[best.k]) : null;
  };
  // S8a (attack.secondaryProse): a stage announced as "the following attack" (This One is Mine!, Warden's Lure,
  // Turn the Tables — 16 cards) prints its lines under the indented " Attack" / " Hit" / " Target" keys with no
  // "Secondary" in the name; an indented Attack line that reads like one ("Strength vs. AC") is that stage.
  const indentedAttack = pick(' Attack');
  let secondaryAttackLine = pick(' Secondary Attack', 'Secondary Attack', '  Secondary Attack')
    ?? (indentedAttack && /\bvs\.?\s+(?:AC|Fortitude|Reflex|Will)\b/i.test(indentedAttack) ? indentedAttack : null);
  let secondaryHitLine = pick(' Hit', 'Secondary Hit');
  let secondaryTargetLine = pick(' Secondary Target', 'Secondary Target', '     Secondary Target') ?? (secondaryAttackLine === indentedAttack ? pick(' Target') : null);
  // The dotted stage: the attack and hit lines sit under the deepest-indented "Attack" / "Hit" keys.
  if (secondaryAttackLine != null && /^\s*[.·]?\s*$/.test(secondaryAttackLine)) {
    secondaryAttackLine = deepest('Attack', 3);
    secondaryHitLine = deepest('Hit', 3) ?? secondaryHitLine;
    secondaryTargetLine = deepest('Secondary Target', 3) ?? secondaryTargetLine;
  }
  return {
    // 0.8.367 (RITQlUX3): the Primary Target of a card with no Primary Attack — `readUnattackedPrimaryTarget` decides
    // whether that creature is attacked at all.
    primaryTargetLine: pick('Primary Attack') ? null : pick('Primary Target'),
    secondaryAttackLine, secondaryTargetLine, secondaryHitLine,
    // pass69 finding 9: the stage own attack-type line, read the same indented way its siblings are.
    secondaryAttackTypeLine: pick(' Secondary Attack Type', 'Secondary Attack Type', '  Secondary Attack Type')
      ?? (secondaryAttackLine === indentedAttack ? pick(' Attack Type') : null),
    secondaryMissLine: pick(' Miss', 'Secondary Miss'),
    secondaryEffectLine: pick(' Effect', 'Secondary Effect'),
    tertiaryAttackLine: pick(' Tertiary Attack', 'Tertiary Attack'),
    tertiaryAttackTypeLine: pick(' Tertiary Attack Type', 'Tertiary Attack Type'),
    tertiaryTargetLine: pick(' Tertiary Target', 'Tertiary Target'),
    tertiaryHitLine: pick('  Hit', 'Tertiary Hit'),
    // 0.8.353 (T-WEAPONLINE): 87 cards key it " Weapon" (one space) — only "Weapon" (5 cards) was picked, so Storm of Blows'
    // line never reached the compiler; the secondary stage's "  Weapon" is its own line.
    weaponLine: pick('Weapon', ' Weapon'),
    secondaryWeaponLine: pick('  Weapon'),
    // 0.8.318 (Specter of Doubt): what the card grants on each failed save against its own effect.
    eachFailedSaveLine: pick('Each Failed Saving Throw', ' Each Failed Saving Throw'),
    // 0.8.318 (round 3): the ranger's companion-type rider (" Beast: If your companion is a bear, …").
    beastLine: pick(' Beast', 'Beast'),
  };
}

/**
 * S7 (summon.summon): the action a special-command field key names — " Standard action", " Opportunity Attack",
 * " Minor Action", " Move Action", " Immediate Interrupt", "• Opportunity Attack", " Standard Acton" (a typo the
 * cards carry), "Standard Action (At-Will)". Null = not a command key (a stage line, a class-feature rider).
 */
export function commandActionOf(key: string): ActionKind | null {
  const k = key.replace(/^[\s•·*-]+/, '').replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
  if (/^standa?r[dt] act(?:i)?on$/.test(k)) return 'standard';
  if (/^minor action$/.test(k)) return 'minor';
  if (/^move action$/.test(k)) return 'move';
  if (/^free action$/.test(k)) return 'free';
  if (/^no action$/.test(k)) return 'none';
  if (/^opportunity (?:attack|action)$/.test(k)) return 'opportunity';
  if (/^immediate interrupt$/.test(k)) return 'immediateInterrupt';
  if (/^immediate reaction$/.test(k)) return 'immediateReaction';
  return null;
}

/**
 * Update 1 (S7, summon.summon): a summon's or a conjuration's command lines and the summon's Intrinsic Nature and
 * Symbiosis, read off the compendium's fields the ONE way (the audit and the delve's Start share it). A command
 * key is an indented action name (" Standard action") or one tagged with its usage ("Standard Action (At-Will)");
 * a dotted or "See Below" value is a heading, not a command.
 */
export function companionLinesFrom(fields: Record<string, unknown> | null | undefined, keywords?: readonly string[] | null): Pick<PcPowerInput, 'commandLines' | 'intrinsicLine' | 'symbiosisLine'> {
  const f = fields ?? {};
  const pick = (...names: string[]): string | null => { for (const n of names) { const v = f[n]; if (typeof v === 'string' && v.trim()) return v; } return null; };
  const commandLines: Array<{ action: string; text: string }> = [];
  // 0.8.367 (lane S): a SUMMONING card's command keys are its own whatever their indent — the artificer's cards print
  // "Standard action", "Minor Action", "Opportunity Attack" and "No Action" flush left (Flameheart Defender, Dancing
  // Weapon, Healing Figurine, Relentless Harrier: 9 summoning cards), and the commands were dropped whole. On any other
  // card a bare action key is not a command (a form's own attack, a stage), so the indent rule stands there.
  const summoning = (keywords ?? String(f['Keywords'] ?? '').split(',')).some(k => /^\s*summoning\s*$/i.test(String(k)));
  for (const [k, v] of Object.entries(f)) {
    if (typeof v !== 'string' || !v.trim()) continue;
    if (!summoning && !/^[\s•·*-]/.test(k) && !/\((?:[^)]*\b(?:at-will|encounter|daily|1\/round)\b[^)]*)\)\s*$/i.test(k)) continue;
    if (commandActionOf(k) == null) continue;
    if (/^\s*[.·]?\s*$/.test(v) || /^\s*see below/i.test(v)) continue;
    commandLines.push({ action: k, text: v });
  }
  return {
    ...(commandLines.length ? { commandLines } : {}),
    intrinsicLine: pick('Intrinsic Nature', ' Intrinsic Nature', 'Instinctive Effect', ' Instinctive Effect'),
    symbiosisLine: pick('Symbiosis', ' Symbiosis'),
  };
}

const DAMAGE_TYPES = new Set<string>(DAMAGE_TYPE_WORDS);

const ABILITY_WORDS: Record<string, AbilityKey> = {
  strength: 'str', constitution: 'con', dexterity: 'dex',
  intelligence: 'int', wisdom: 'wis', charisma: 'cha',
};

const mod = (score: number): number => Math.floor((score - 10) / 2);

/**
 * The published classes' key abilities (primary, secondary, tertiary), for
 * "Primary ability vs. AC" and "Secondary ability modifier damage" lines
 * (B1). A v3 build carries `classBaseKeyAbilities` and this table is
 * the fallback for older saves and the audit. Lowercase class names; the
 * Essentials builds are their own rows because their key abilities differ
 * from the parent class (a Mage is Int/Wis, a Wizard Int/Wis/Dex).
 */
export const CLASS_KEY_ABILITIES: Record<string, AbilityKey[]> = {
  ardent: ['cha', 'con', 'wis'], artificer: ['int', 'con', 'wis'], assassin: ['dex', 'cha', 'con'],
  avenger: ['wis', 'dex', 'int'], barbarian: ['str', 'con', 'cha'], bard: ['cha', 'int', 'con'],
  battlemind: ['con', 'wis', 'cha'], berserker: ['str', 'con', 'dex'], binder: ['cha', 'int', 'con'],
  blackguard: ['str', 'cha', 'con'], bladesinger: ['int', 'dex', 'con'], cavalier: ['str', 'cha', 'wis'],
  cleric: ['wis', 'str', 'cha'], druid: ['wis', 'con', 'dex'], elementalist: ['con', 'dex', 'int'],
  executioner: ['dex', 'cha', 'con'], fighter: ['str', 'con', 'dex'], hexblade: ['cha', 'con', 'int'],
  hunter: ['dex', 'wis', 'int'], invoker: ['wis', 'con', 'int'], knight: ['str', 'con', 'dex'],
  mage: ['int', 'wis', 'dex'], monk: ['dex', 'str', 'wis'], paladin: ['str', 'cha', 'wis'],
  protector: ['wis', 'con', 'int'], psion: ['int', 'cha', 'wis'], ranger: ['str', 'dex', 'wis'],
  rogue: ['dex', 'str', 'cha'], runepriest: ['str', 'wis', 'con'], scout: ['dex', 'wis', 'str'],
  seeker: ['wis', 'dex', 'str'], sentinel: ['wis', 'con', 'str'], "sha'ir": ['int', 'dex', 'con'],
  shaman: ['wis', 'int', 'con'], skald: ['cha', 'int', 'con'], slayer: ['str', 'dex', 'con'],
  sorcerer: ['cha', 'str', 'dex'], swordmage: ['int', 'str', 'con'], thief: ['dex', 'cha', 'str'],
  vampire: ['dex', 'cha', 'con'], warden: ['str', 'con', 'wis'], warlock: ['cha', 'con', 'int'],
  warlord: ['str', 'cha', 'int'], warpriest: ['wis', 'str', 'con'], witch: ['int', 'cha', 'con'],
  wizard: ['int', 'wis', 'dex'],
};

/** Key abilities for a class name ("Hybrid Fighter", "Essentials Knight" resolve too); null when unknown. */
export function keyAbilitiesOf(className: string | null | undefined): AbilityKey[] | null {
  const raw = (className ?? '').toLowerCase().replace(/^hybrid\s+/, '').replace(/^essentials[\s-]+/, '').trim();
  if (!raw) return null;
  if (CLASS_KEY_ABILITIES[raw]) return CLASS_KEY_ABILITIES[raw];
  const hit = Object.keys(CLASS_KEY_ABILITIES).find(k => raw.startsWith(k) || raw.endsWith(k));
  return hit ? CLASS_KEY_ABILITIES[hit] : null;
}

const ABILITY_NAMES: Record<AbilityKey, string> = {
  str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};

/**
 * "Primary ability vs. AC", "your secondary ability modifier" → the class's
 * own ability words, so the attack-line and damage-line parsers read them like
 * any other card (B1). Lines that name neither pass through unchanged.
 */
export function substituteKeyAbilities(
  line: string | null | undefined, primary: AbilityKey | null | undefined, secondary?: AbilityKey | null, tertiary?: AbilityKey | null,
): string {
  if (!line || !primary) return line ?? '';
  return line
    .replace(/\b(?:your )?primary ability(?: score)?/gi, ABILITY_NAMES[primary])
    .replace(/\b(?:your )?secondary ability(?: score)?/gi, secondary ? ABILITY_NAMES[secondary] : 'secondary ability')
    .replace(/\b(?:your )?tertiary ability(?: score)?/gi, tertiary ? ABILITY_NAMES[tertiary] : 'tertiary ability');
}

/**
 * Class features whose mark/designation the printed Effect line describes
 * in prose the grammar cannot time ("The mark lasts until you use this
 * power against another target"). Their mechanics are fixed by the rules,
 * so they compile from this table rather than from the text.
 */
const FEATURE_EFFECTS: Record<string, Effect[]> = {
  'divine challenge': [{ kind: 'mark', duration: 'encounter', feature: 'divineChallenge', who: 'target' }],
  'combat challenge': [{ kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target' }],
  'aegis of shielding': [{ kind: 'mark', duration: 'encounter', feature: 'aegisShielding', who: 'target' }],
  'aegis of assault': [{ kind: 'mark', duration: 'encounter', feature: 'aegisAssault', who: 'target' }],
  // Phase 3 (marks): read from its Effect line, the third Aegis marked with the class's generic 'aegis' feature (its
  // reaction, which filters 'aegisEnsnarement', never fired), the reaction's "In addition, the target grants combat
  // advantage …" landed on the minor-action use, and the mirror row's "Until the mark ends, … a -2 penalty" sentence
  // put a second −2 on EVERY attack the target made (the mark's own −2 is the printed one). The reaction is the
  // override's (featureOverrides aegisOfEnsnarement).
  'aegis of ensnarement': [{ kind: 'mark', duration: 'encounter', feature: 'aegisEnsnarement', who: 'target' }],
  "hunter's quarry": [{ kind: 'designate', which: 'quarry', who: 'target' }],
  "warlock's curse": [{ kind: 'designate', which: 'curse', who: 'target' }],
  'oath of enmity': [{ kind: 'designate', which: 'oath', who: 'target' }],
};

/**
 * RC p.87: a healing power may be used on an unconscious ally — you do not have to wait for it to wake up.
 * That is a property of the HEALING keyword, not of any one card, so every heal a Healing-keyword power
 * grants carries it. It used to be stamped by name from a seven-entry table (see § 0.8.308).
 */
function healsUnconscious(keywords: readonly string[]): boolean {
  return keywords.some(k => k.trim().toLowerCase() === 'healing');
}

// ── Field mappers ─────────────────────────────────────────────────────────

function usageFrom(p: PcPowerInput, note: (t: string) => void): PowerUsage {
  const u = (p.usage ?? '').toLowerCase();
  const raw = `${p.usageRaw ?? ''} ${p.specialLine ?? ''}`.toLowerCase();
  const pick = (s: string): PowerUsage | null =>
    /\bdaily\b/.test(s) ? { kind: 'daily' }
    : /\bencounter\b/.test(s) ? { kind: 'encounter' }
    // S4: the compendium prints the at-will word three ways ("At-Will", "At-will", "At Will").
    : /\bat[-\s]?will\b/.test(s) ? { kind: 'atWill' }
    : null;
  // S4 (resource.usage): "Removed" is the compendium retiring a card by errata. Reading it as at-will put a
  // power on the bar that no longer exists; the bar hides it and the audit accounts it.
  if (/^\s*removed\s*$/.test(u) || /^\s*removed\s*$/.test((p.usageRaw ?? '').toLowerCase())) return { kind: 'removed' };
  if (u === 'at-will') return { kind: 'atWill' };
  if (u === 'encounter') return { kind: 'encounter' };
  if (u === 'daily') return { kind: 'daily' };
  // A consumable's power expends the item (potions, alchemical items, ammunition).
  if (/\bconsumable\b/.test(u) || /\bconsumable\b/.test(raw)) return { kind: 'consumable' };
  // 'utility' is a CATEGORY on the sheet, not a usage — the real one is in
  // usageRaw ("Encounter (Special)", "Daily ✦ Stance").
  const fromRaw = pick(raw) ?? pick(u);
  if (fromRaw) return fromRaw;
  note(`usage "${p.usage ?? p.usageRaw ?? '(none)'}" not understood — treated as at-will`);
  return { kind: 'atWill' };
}

/**
 * S4 (resource.usage): the usage SENTENCES a card prints on its Special or Effect line — "You can use this
 * power twice per encounter, but only once per round." (Healing Word), "At 16th level, you can use this
 * power three times per encounter." (the same card's tier), "You can use this power a number of times per
 * day equal to your Wisdom modifier (minimum 1), but only once per round." (Lay on Hands). Each sentence
 * `parseUsageRule` reads is LIFTED out of the line so the rider grammar never sees it; a tier sentence the
 * character has not reached is lifted too (it is still not a rider) but does not apply.
 */
/** 0.8.330: "A creature can take this damage only once per turn" — a zone's (or a wall's) own rule, in either spelling. */
const ZONE_ONCE_PER_TURN = /\b(?:a|any|each) creature can (?:take|suffer) (?:this|the|that) damage only once per turn\b/i;

function liftUsageRules(line: string | null | undefined, level: number, powerName?: string | null): { line: string; rules: UsageRule[] } {
  const s = (line ?? '').trim();
  if (!s) return { line: '', rules: [] };
  const kept: string[] = [];
  const rules: UsageRule[] = [];
  for (const raw of s.split(SPLIT_AFTER_DOT_BANG_QUERY)) {
    // S7 (the rows stage's finding): "(a creature can take this damage only once per turn)" (Wall of Fire) is the
    // zone's or the conjuration's own once-per-turn rule, which the engine's enter/tick bookkeeping already keeps —
    // not a usage rule of the card. Without this the whole damage sentence was lifted as `oncePerTurn` and lost.
    const sentence = raw.replace(/\s*\((?:a creature|it|each creature|any creature) can (?:take|suffer|be affected by) this (?:damage|effect) only once per (?:turn|round)\)/i, '');
    const t = sentence.trim();
    if (!t) continue;
    // 0.8.330 (Cloud of Daggers): the same rule said as a sentence of its own — "A creature can take this damage only
    // once per turn." (16 cards: Stinking Cloud, Wall of Fire, Cloudkill …) — had been lifted as the CARD's usage
    // (`oncePerTurn`). It is the zone's (`ZoneEffects.oncePerTurn`) and stays in the line for the zone reader.
    if (ZONE_ONCE_PER_TURN.test(t)) { kept.push(sentence); continue; }
    const tier = /^at (\d+)(?:st|nd|rd|th) level,\s*/i.exec(t);
    const rule = parseUsageRule(tier ? t.slice(tier[0].length) : t, powerName);
    if (!rule) { kept.push(sentence); continue; }
    if (!tier || level >= parseInt(tier[1], 10)) rules.push(rule);
  }
  return { line: kept.join(' ').trim(), rules };
}

/**
 * A `UsageRule` folded into the power's own usage: the window the sentence names WINS over the printed
 * usage word (Lay on Hands is printed At-Will and is really a Wisdom-modifier number of times per day),
 * and the round/turn limits become `PowerDef.oncePerRound` / `oncePerTurn`. Later sentences win, so a
 * tier line ("three times per encounter") replaces the base one.
 */
function foldUsageRules(
  usage: PowerUsage, rules: readonly UsageRule[], note: (t: string) => void,
): { usage: PowerUsage; oncePerRound?: boolean; oncePerTurn?: boolean } {
  let window: UsageRule | null = null;
  let oncePerRound: boolean | undefined;
  let oncePerTurn: boolean | undefined;
  for (const r of rules) {
    if (r.per) window = r;
    if (r.oncePerRound) oncePerRound = true;
    if (r.oncePerTurn) oncePerTurn = true;
  }
  let out = usage;
  if (window?.per === 'day') {
    out = {
      kind: 'daily',
      ...(usage.kind === 'daily' && usage.reliable ? { reliable: true } : {}),
      ...(window.uses ? { uses: window.uses } : {}),
      ...(window.usesAbility ? { usesAbility: window.usesAbility } : {}),
      ...('pool' in usage && usage.pool ? { pool: usage.pool } : {}),
    };
  } else if (window?.per === 'encounter') {
    // `PowerUsage.encounter` carries a printed count, not an ability one; a card that says "a number of
    // times per encounter equal to X" has no slot and fails loud rather than losing the count.
    if (window.usesAbility) note(`usage "a number of times per encounter equal to your ${ABILITY_NAMES[window.usesAbility]} modifier" has no encounter-count slot`);
    else out = { kind: 'encounter', ...(window.uses ? { uses: window.uses } : {}), ...('pool' in usage && usage.pool ? { pool: usage.pool } : {}) };
    // 0.8.330: a sentence that counts the CARDS ("use two Healing Infusion powers per encounter") makes the count a
    // budget every such card shares (`UsageRule.pool`); the engine draws each use from it (PowerUsage.pool).
    if (!window.usesAbility && window.pool && out.kind === 'encounter') out = { ...out, pool: window.pool };
  }
  return { usage: out, ...(oncePerRound ? { oncePerRound } : {}), ...(oncePerTurn ? { oncePerTurn } : {}) };
}

/** "you are hit", "an attack hits you": the OWNER is the one attacked, so the
 *  trigger grammar must not read "you" as the attacker (compileFeature's rule). */
const PASSIVE_SELF_TRIGGER = /\byou (?:are|were|would be|get|become) (?:hit|missed|damaged|attacked|targeted|bloodied|reduced|knocked)\b|\b(?:hits|misses|attacks|damages|targets|bloodies) you\b|\bagainst you\b|\byou take damage\b/i;

/** 0.8.315: the printed head of an interrupt's deferred clause — "After the attack is resolved, …" (also
 *  "After that attack resolves", "Once the triggering attack is resolved"). See `parseRiderLine`. */
const AFTER_ATTACK_HEAD = /^(?:after|once)\s+(?:the|that|this)\s+(?:triggering\s+)?attack\s+(?:is\s+|has\s+been\s+)?resolve[sd]\s*[,;:]?\s*/i;

function actionFrom(p: PcPowerInput): ActionKind {
  const a = (p.actionType ?? '').toLowerCase();
  if (a.includes('immediate interrupt')) return 'immediateInterrupt';
  if (a.includes('immediate reaction')) return 'immediateReaction';
  if (a.includes('opportunity')) return 'opportunity';
  if (a.includes('standard')) return 'standard';
  if (a.includes('move')) return 'move';
  if (a.includes('minor')) return 'minor';
  if (a.includes('free')) return 'free';
  if (a.includes('no action') || a === 'none') return 'none';
  return p.triggerLine ? 'immediateReaction' : 'standard';
}

/**
 * S7 (summon.spiritCompanion): the creature a range line makes the attack FROM — "Melee spirit 1" (77 shaman
 * cards), "Close burst spirit 2", "Ranged spirit 5", "Area burst 5 centered on spirit companion" (the spirit
 * companion); "Melee beast 1", "Melee weapon (beast 1)", "Close burst 2 (beast)" (the beast companion); "Area burst
 * 1 within 20 centered on your familiar's square" (the familiar). "Melee beast form" is a stance, not an origin.
 * Returns the line with the origin word taken out, so the range reader sees the geometry it already knows.
 */
/**
 * pass69 (healing GAP-4) — a printed range line's LEVEL STEPS.
 *
 * "Close burst 5 (10 at 11th level, 15 at 21st level)" is how Healing Word, Inspiring Word, Majestic Word, the
 * three Healing Infusions, Rune of Mending, Aegis of Shielding, Improved Razor Storm and Flame Zephyr print
 * their reach — 11 retained cards, nearly all of them a leader's signature heal. `parseRangeLine` drops the
 * parenthetical, so the burst stayed 5 at 11th and 21st level while the SAME card's effect-line scaling
 * (1d6 → 3d6 → 5d6) was applied correctly: half-scaled, and silent, because nothing was written to
 * `notAutomated` either.
 *
 * Read generally, not for one card: any `(<value> at <N>th level[, <value> at <M>th level])` tail, on any range
 * form. The step's value may be a bare number ("10") or the whole tail of the line ("2 within 10"), so the
 * chosen step is spliced onto the line's leading form words and re-parsed by the ordinary reader — one code
 * path, no second range grammar. The highest step at or below the character's level wins; below every step the
 * base line stands.
 */
export function rangeLineForLevel(line: string | null | undefined, level: number): string | null | undefined {
  if (!line) return line;
  const paren = /\(([^()]*\bat\s+\d+(?:st|nd|rd|th)\s+level[^()]*)\)/i.exec(line);
  if (!paren) return line;
  const base = line.slice(0, paren.index).trim();
  const head = /^([A-Za-z][A-Za-z ]*?)\s+\d/.exec(base)?.[1];
  if (!head) return line;
  let best: { at: number; value: string } | null = null;
  for (const part of paren[1].split(/\s*,\s*/)) {
    const m = /^(.+?)\s+at\s+(\d+)(?:st|nd|rd|th)\s+level$/i.exec(part.trim());
    if (!m) continue;
    const at = parseInt(m[2], 10);
    if (level >= at && (!best || at > best.at)) best = { at, value: m[1].trim() };
  }
  // No step reached yet: the base line, with the parenthetical removed so no other reader trips on it.
  if (!best) return base || line;
  // The step is printed either as the bare number ("10 at 11th level") or as the whole phrase, sometimes with a
  // verb in front ("increase to close burst 10 at 21st level" — Dragonfear). Strip the verb and a repeat of the
  // form words so one splice serves every spelling.
  const value = best.value
    .replace(/^increase[sd]?\s+to\s+/i, '')
    .replace(new RegExp(`^${head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+`, 'i'), '')
    .trim();
  return value ? `${head} ${value}` : base || line;
}

function originFromRangeLine(rangeLine: string | null | undefined): { line: string | null; origin?: AreaOrigin } {
  const s = rangeLine ?? null;
  if (!s || /\bbeast form\b/i.test(s)) return { line: s };
  const origin: AreaOrigin | undefined = /\bspirit\b/i.test(s) ? 'spirit' : /\bbeast\b/i.test(s) ? 'beast' : /\bfamiliar\b/i.test(s) ? 'familiar' : undefined;
  if (!origin) return { line: s };
  const line = s
    .replace(/\s*centered on (?:your |the )?(?:spirit companion|familiar(?:'s square)?|familiar in active mode|beast companion|companion)\b/i, '')
    .replace(/\s*\((?:beast|spirit|familiar)\s*(\d+)?\)/i, (_m, n?: string) => (n ? ` ${n}` : ''))
    .replace(/\b(?:spirit|beast|familiar)\s+/i, '')
    .replace(/\s+\(or \d+ if your spirit companion is large\)/i, '')
    .trim();
  return { line, origin };
}

function areaFrom(p: PcPowerInput, note: (t: string) => void, weaponDieExpr?: string | null, level = 1): AreaSpec {
  const weapon = p.keywords.some(k => k.toLowerCase() === 'weapon');
  // A dual range line is collapsed to the half in play BEFORE parsing —
  // see dualHalf. "Melee or Ranged weapon" keeps its weapon qualifier.
  // pass69 (healing GAP-4): the printed level steps are resolved against the CHARACTER's level first, so
  // "Close burst 5 (10 at 11th level, 15 at 21st level)" is a burst 10 on an 11th-level sheet.
  const { line: bare, origin } = originFromRangeLine(rangeLineForLevel(p.rangeLine, level));
  const rangeLine = bare && DUAL_DELIVERY.test(bare)
    ? (dualHalf(p, weaponDieExpr) === 'ranged' ? 'Ranged weapon' : 'Melee weapon')
    : bare;
  const r = parseRangeLine(rangeLine);
  const from = origin ? { origin } : {};
  if (r) {
    const isWeapon = weapon || r.qualifier === 'weapon';
    switch (r.form) {
      case 'melee': return { kind: 'melee', reach: r.range ?? 1, ...(isWeapon ? { weapon: true } : {}), ...from };
      case 'ranged': {
        // "Ranged weapon" has no printed number: the engine substitutes
        // the wielded weapon's normal/long range at attack time; 10/20 is
        // only the placeholder the legality preview uses.
        const range = r.range ?? (r.qualifier === 'sight' ? 20 : 10);
        return { kind: 'ranged', range, ...(r.range == null ? { long: 20 } : {}), ...(isWeapon ? { weapon: true } : {}), ...from };
      }
      case 'closeBurst': return { kind: 'closeBurst', size: r.size ?? 1, ...from };
      case 'closeBlast': return { kind: 'closeBlast', size: r.size ?? 1, ...from };
      case 'areaBurst': return { kind: 'areaBurst', size: r.size ?? 1, within: r.range ?? 10, ...from };
      case 'wall': return { kind: 'wall', length: r.size ?? 4, within: r.range ?? 10 };
      case 'personal': return { kind: 'personal' };
    }
  }
  switch ((p.attackType ?? '').toLowerCase()) {
    case 'melee': return { kind: 'melee', reach: 1, ...(weapon ? { weapon: true } : {}) };
    case 'ranged': return { kind: 'ranged', range: 10, long: 20, ...(weapon ? { weapon: true } : {}) };
    case 'close':
      note('range line missing — assumed close burst 1');
      return { kind: 'closeBurst', size: 1 };
    case 'area':
      note('range line missing — assumed area burst 1 within 10');
      return { kind: 'areaBurst', size: 1, within: 10 };
    default: return { kind: 'personal' };
  }
}

function attackKindOf(area: AreaSpec): AttackKind {
  switch (area.kind) {
    case 'ranged': return 'ranged';
    case 'closeBurst': case 'closeBlast': return 'close';
    case 'areaBurst': case 'wall': return 'area';
    default: return 'melee';
  }
}

const ATTACK_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, '2': 2, '3': 3, '4': 4 };
/** How many attack rolls one use makes against a target ("two attacks"). */
function attacksPerUse(p: PcPowerInput): number | undefined {
  const line = p.attackLine ?? '';
  const m = /\b(two|three|four|2|3|4)\s+attacks\b/i.exec(line);
  // S5 (attack.multiHit): "Make the attack twice against the target." (Rain of Blows), "make this attack three times".
  const t = /\bmake (?:the|this) attack (twice|two times|three times|four times)\b/i.exec(line);
  const n = m ? ATTACK_WORDS[m[1].toLowerCase()] : t ? ({ twice: 2, 'two times': 2, 'three times': 3, 'four times': 4 } as Record<string, number>)[t[1].toLowerCase()] : undefined;
  return n && n > 1 ? n : undefined;
}

/**
 * S5 (attack.multiHit): attacks added under a predicate — "If you're wielding a flail, a light blade, or a spear
 * and have Dexterity 15 or higher, make the attack a third time against either the target or a different
 * creature." (Rain of Blows, its Weapon line). The count is what the sentence adds (a third time = one more);
 * a condition the predicate grammar cannot read is reported, never guessed.
 */
function extraAttacksFrom(lines: Array<string | null | undefined>, note: (n: string) => void): NonNullable<TargetSpec['extraAttacks']> {
  const out: NonNullable<TargetSpec['extraAttacks']> = [];
  for (const line of lines) {
    for (const sentence of (line ?? '').split(SPLIT_AFTER_DOT_BANG)) {
      const m = /^if\s+(.+?),\s*(?:you\s+(?:can|may)\s+)?make\s+(?:the|this)\s+attack\s+(?:a\s+(second|third|fourth)\s+time|(one|two|three)\s+more\s+times?|one\s+more\s+time)\b/i.exec(sentence.trim());
      if (!m) continue;
      const count = m[3] ? (({ one: 1, two: 2, three: 3 } as Record<string, number>)[m[3].toLowerCase()] ?? 1) : 1;
      const predicate = predicateFrom(m[1]) ?? scopePredicate(m[1]);
      if (!predicate) { note(`extra attack: condition not understood (${m[1]})`); continue; }
      out.push({ count, predicate });
    }
  }
  return out;
}

/**
 * pass69 finding 10: the Target line is LEVEL-GATED as often as the Hit line is — "One creature / Level 11: One
 * or two creatures / Level 21: Each enemy adjacent to you" (Centered Flurry of Blows). Every count and filter
 * test below ran against the FULL raw blob, so the words of a higher tier matched at any level and a level 1
 * seat compiled the level-21 reading ("each" and "enemy" both appear in the Level 21 branch). The character
 * level now picks the branch first, through the same `applyLevelScaling` the Hit line and the range line use —
 * one tier reader for every line, not a second rule here.
 */
function targetsFrom(p: PcPowerInput, area: AreaSpec, level = 1): TargetSpec {
  const wide = attackKindOf(area) === 'close' || attackKindOf(area) === 'area';
  // 0.8.361 (ism27V2Zkr0Xj3BbF1Yz — Hand of Radiance: "One, two, or three creatures / Level 21: Target an
  // additional creature."): a tier line that ADDS to the count is not a new Target line. The tier reader below takes
  // the highest tier reached as the whole line, so at level 21 the card's targets read "Target an additional
  // creature" — one creature — and an epic invoker lost two of the three targets the card had given since level 1.
  // The adding tiers are taken out first and counted; the line that is left is read as before.
  let added = 0;
  const base = (p.target ?? '').replace(/(?:^|[\r\n]+|\s+)Level\s+(\d+):\s*Target\s+(an|one|two)\s+additional\s+(?:creature|enemy|target)s?\.?\s*(?=$|[\r\n])/gi,
    (_m: string, lv: string, n: string) => { if (level >= Number(lv)) added += n.toLowerCase() === 'two' ? 2 : 1; return ''; });
  const raw = applyLevelScaling(base, level).trim();
  if (!raw) return area.kind === 'personal' ? { count: 'one', filter: 'self' }
    : wide ? { count: 'each', filter: 'enemy' } : { count: 'one', filter: 'creature' };
  // 0.8.311 (Iron Resurgence): "You or one ally; must be bloodied and have at least TWO healing surges remaining"
  // — the restriction after the semicolon is the predicate's (targetPredicateFrom reads the whole line); its
  // number words must not count targets (the card asked for two).
  const s = raw.toLowerCase().replace(/;\s*(?:the target |who |that )?must\b[^;]*$/, '').trim();
  const parsed = parseTargetLine(raw);
  const filter: TargetSpec['filter'] =
    /\byou (?:and|or)\b/.test(s) ? 'allyOrSelf'
    : /^you\b/.test(s) ? 'self'
    : parsed?.kind === 'enemies' ? 'enemy'
    : parsed?.kind === 'allies' ? 'ally'
    : parsed?.kind === 'creatures' ? 'creature'
    : /enem/.test(s) ? 'enemy'
    : /\ball(?:y|ies)\b/.test(s) ? 'ally'
    : 'creature';
  // 0.8.353 (T-TARGET, 3Nz2LHGDRanB1AD3kLCs): a line that opens with its count ("Two creatures within 3 squares
  // of EACH other") is read by its count, not by the first "each" in it — the "each" of "each other" had made Split the
  // Tree an "each creature" card that hit every creature in range and sight, allies included (`readCountedTargetLine`).
  const counted = readCountedTargetLine(s);
  const count: TargetSpec['count'] =
    counted ? counted.count
    : /\b(?:each|all|every)\b/.test(s) ? 'each'
    : /\bone,\s*two,?\s*(?:or\s*)?three\b|\bthree\b/.test(s) ? 'three'
    : /\bone or two\b|\btwo\b/.test(s) ? 'two'
    : /\bone\b|\bthe triggering\b|\bthe target\b/.test(s) ? 'one'
    : wide ? 'each' : 'one';
  const mutual = counted?.mutual;
  const countNum = count === 'one' ? 1 : count === 'two' ? 2 : count === 'three' ? 3 : typeof count === 'number' ? count : 0;
  const total = added && countNum ? countNum + added : 0;
  const finalCount: TargetSpec['count'] = !total ? count : total === 1 ? 'one' : total === 2 ? 'two' : total === 3 ? 'three' : total;
  // "…, two attacks" (Twin Strike, Two-Fanged Strike, the ranger family):
  // every swing is its own roll. Only the monster compiler set this before
  // ("twice"), so a PC's Two-Fanged Strike rolled once (cyyJJmbD).
  // With two targets the engine gives one swing each (RC: two attacks,
  // one or two targets); with one target both land on it.
  const attacksPerTarget = attacksPerUse(p);
  // S5 (attack.secondaryProse): "One creature other than the primary target" — this stage aims elsewhere.
  const exclude = /\bother than the (?:primary )?target\b/i.test(s) ? 'primaryTarget' as const : undefined;
  // 0.8.317 (E1 fix round, Twin-Soul Strike): "The primary target or another creature" — either; the seat picks.
  const primaryOrOther = !exclude && /\b(?:the primary target or (?:another|a different|one other) (?:creature|enemy|target)|(?:another|a different) (?:creature|enemy) or the primary target)\b/i.test(s);
  const predicate=targetPredicateFrom(raw);
  return { count: finalCount, filter, text: total ? `${raw} (${added} more at this level: up to ${total})` : raw, ...(predicate?{predicate}:{}), ...(attacksPerTarget ? { attacksPerTarget } : {}), ...(exclude ? { exclude } : {}), ...(primaryOrOther ? { primaryOrOther: true } : {}), ...(mutual ? { mutual } : {}) };
}

/** 0.8.353 (T-TARGET): null when a melee or ranged card's "each" reading is one its line spells out ("each creature
 *  adjacent to you", "each creature in range", "each creature you can see"), else the sentence that reports it. */
function singleShapeEachProblem(name: string, area: AreaSpec, t: TargetSpec): string | null {
  if (area.kind !== 'melee' && area.kind !== 'ranged') return null;
  if (t.count !== 'each' || t.filter !== 'creature') return null;
  const line = (t.text ?? '').trim();
  if (/^(?:each|every|all)\s+(?:[a-z-]+\s+)?(?:creatures?|characters?)\b.*\b(?:in range|within (?:range|reach|\d+ squares? of you)|adjacent to you|you can see)\b/i.test(line)) return null;
  return `${name}: the target line "${line || '(none)'}" could not be read for a ${area.kind} attack — read as "each creature" it would reach every creature in ${area.kind === 'melee' ? 'reach' : 'range and sight'}, allies included; use it by hand`;
}

/** 0.8.353 (T-TARGET): what `readCountedTargetLine` could not make of the card's (level-chosen) Target line. */
function countedTargetNotes(p: PcPowerInput, level: number): string[] {
  const raw = applyLevelScaling(p.target ?? '', level).trim();
  if (!raw) return [];
  const s = raw.toLowerCase().replace(/;\s*(?:the target |who |that )?must\b[^;]*$/, '').trim();
  return readCountedTargetLine(s)?.notes ?? [];
}

/** The card's Range line places a conjuration; a target measured from that conjuration supplies the attack reach. */
function conjurationAttackArea(target: string | null | undefined, printed: AreaSpec): AreaSpec | null {
  const s = (target ?? '').trim();
  const distance = /\badjacent to (?:the|your|a|an)\b/i.test(s) ? 1
    : /\bwithin\s+(\d+)\s+squares?\s+of\s+(?:the|your|a|an)\b/i.exec(s)?.[1];
  if (distance == null || printed.kind === 'personal' || printed.kind === 'wall') return null;
  const n = typeof distance === 'number' ? distance : parseInt(distance, 10);
  return printed.kind === 'melee'
    ? { kind: 'melee', reach: n, origin: 'conjuration' }
    : { kind: 'ranged', range: n, origin: 'conjuration' };
}

function defenseFrom(p: PcPowerInput): DefenseKey {
  const raw = (p.targetDefense ?? parseAttackLine(p.attackLine)?.defense ?? 'AC').toLowerCase();
  return raw.startsWith('fort') ? 'fort' : raw.startsWith('ref') ? 'ref' : raw.startsWith('will') ? 'will' : 'ac';
}

/** Damage types stated in a hit line, else the power's damage keywords. */
/** 0.8.330 (lane pn-wrong-auto-3, Venomous Bloodfang: "1[W] + Strength … damage + 2d6 necrotic damage", keywords Arcane,
 *  Necrotic, Weapon): the keyword fallback types an unlabelled damage line only when nothing the card prints explains the
 *  keyword. The keyword follows the damage, not the other way round — PHB p.55: "a power that deals acid damage is an acid
 *  effect and has the acid keyword" (and RC: a power whose damage types change gains and loses the keywords to match) —
 *  so a keyword the card's own typed damage already accounts for ("+ 2d6 necrotic damage", "ongoing 5 fire damage") says
 *  nothing about the untyped weapon damage beside it, which stays untyped (the necrotic keyword had made the whole 1[W]
 *  necrotic: resisted by undead, and feeding necrotic-keyed bonuses it should not). A keyword no typed damage on the card
 *  names is still read as the line's type, as before (cards that print the type only as a keyword). */
function damageTypesFor(line: string | null, keywords: string[], elsewhere = ''): string[] {
  const lower = (line ?? '').toLowerCase();
  const cut = lower.indexOf('damage');
  const head = cut >= 0 ? lower.slice(0, cut) : lower;
  const out: string[] = [];
  for (const w of head.match(/[a-z]+/g) ?? []) if (DAMAGE_TYPES.has(w) && !out.includes(w)) out.push(w);
  if (out.length > 0) return out;
  const rest = `${cut >= 0 ? lower.slice(cut + 6) : ''} ${elsewhere.toLowerCase()}`;
  for (const k of keywords) {
    const w = k.toLowerCase();
    if (!DAMAGE_TYPES.has(w) || out.includes(w)) continue;
    if (new RegExp(String.raw`\b${w}\b(?:\s*(?:,|and|or)\s*(?:[a-z]+\s*)?)*\s+damage\b`).test(rest)) continue;
    out.push(w);
  }
  return out;
}

/**
 * The leading damage sentence of a Hit line — "1[W] + Strength modifier damage, and …". The ATTACK
 * delivers it; it is never a rider, so it is cut off before the rider grammar reads the rest. S3 (fix
 * stage): the beast companion's die `[B]` is a damage expression too (48 hit lines).
 */
function damageClauseHead(line: string | null | undefined): string | null {
  const s = (line ?? '').trim();
  if (!s) return null;
  const m = /^[^.;]*?\bdamage\b[,;.]?\s*(?:and\s+)?/i.exec(s);
  if (!m) return null;
  const head = m[0];
  // Only cut when the head really is a damage expression.
  if (!/\d+\s*\[\s*[WB]\s*\]|\d+d\d+|\bmodifier\b|^\s*\d+\s+/i.test(head)) return null;
  return head;
}

/** Strip the leading damage sentence so only the riders reach the grammar. */
function stripDamageClause(line: string | null | undefined): string {
  const t = (line ?? '').trim();
  const head = damageClauseHead(t);
  return head ? t.slice(head.length).trim() : t;
}

/**
 * pass69 (GAP-7) — the printed "EITHER x OR y" sentence shape.
 *
 * RC/PHB print an alternative the owner picks: "you can either slide the target … or knock the target prone"
 * (Command), "you can either pull the target 1 square or knock it prone" (Mountain's Stature), "the target can
 * either spend a healing surge or make two damage rolls" (Benediction), "you can choose to either push the
 * target up to 2 squares or knock it prone" (Deadly Sweep), "the enemy then chooses either to be pushed 3
 * squares or to fall prone" (Summons to Doom). 136 retained non-homebrew power rows carry an "either … or" in a
 * Hit/Effect/Miss-family line; 24 of them are this option shape with "can/may either", and more use the
 * "chooses either to" and "choose to either" spellings.
 *
 * Group 1 is whatever prose stood in front ("In addition,"), group 2 the subject, group 3 the two branches
 * joined by "or". The subject list is deliberately the creature nouns the grammar already resolves; anything
 * else falls through to the old path unchanged rather than being cut wrongly.
 */
const EITHER_SUBJECT = String.raw`you|the target|the primary target|the secondary target|it|that creature|the creature|that enemy|the enemy|that ally|the ally|each target|each ally[^,.;]{0,40}?|each enemy[^,.;]{0,40}?|one ally[^,.;]{0,40}?|one enemy[^,.;]{0,40}?|one creature[^,.;]{0,40}?|the triggering (?:enemy|creature|ally)`;
const EITHER_OR_SHAPE = new RegExp(
  String.raw`^(.*?)\b(${EITHER_SUBJECT})\s+(?:can|may)\s+(?:choose\s+to\s+)?either\s+(.+\bor\b.+?)\.?$`
  + String.raw`|^(.*?)\b(${EITHER_SUBJECT})\s+(?:then\s+)?chooses?\s+either\s+(?:to\s+)?(.+\bor\b.+?)\.?$`,
  'i');

/**
 * 0.8.314 (report #3) — a printed alternative that does NOT say "either".
 *
 * Fallen Needle's Movement Technique reads "Minor Action — Effect: You shift 1 square or move 3 squares", and
 * the delve let the monk take BOTH: the sentence compiled to a `shift` and a `move` as unconditional siblings,
 * exactly the way "either … or" did before pass69. The book's "or" is a choice whether or not the word "either"
 * stands in front of it — but reading every " or " that way would cut sentences the grammar reads correctly, so
 * this shape is deliberately the narrowest one that covers the report:
 *
 *   • the sentence IS the alternative — no prose in front of the subject (so "Either you shift your speed, or
 *     each ally within 2 squares…", the compound Delaying Strike prints and the grammar rightly refuses, is not
 *     claimed here and stays whole and reported);
 *   • one subject — with or without the permissive "can"/"may" the book puts in front of a choice — and BOTH
 *     halves open with a move verb of their own;
 *   • and each half has to compile to exactly one movement with nothing reported (`moveChoiceBranches`).
 *
 * A sentence of that SHAPE whose halves do not compile to one movement apiece is REPORTED, never applied: a
 * three-way "or", or a half carrying a rider of its own ("…or move 3 squares, and you gain 5 temporary hit
 * points"), is an alternative the grammar cannot express, and applying every half was the defect in the first
 * place. "You shift 1 square, THEN move 3 squares" is not an "or" at all and keeps both halves, as the book
 * has it, and a sentence whose second half does not open with a move verb was never this shape.
 */
const OR_MOVE_SHAPE = new RegExp(
  String.raw`^(${EITHER_SUBJECT})\s+(?:can|may)?\s*((?:shifts?|moves?|teleports?)\b[^.]*?)\s+or\s+((?:shifts?|moves?|teleports?)\b[^.]*?)\.?$`,
  'i');

/** One printed branch that is exactly one movement — what makes an "or" between two of them a choice. */
const LONE_MOVE_KINDS: ReadonlySet<Effect['kind']> = new Set(['move', 'shift', 'teleport']);

/**
 * Split the printed branches of an "either … or" body. Each candidate " or " is tried left to right and the
 * first split where BOTH halves compile to at least one effect with no note of their own wins — so an "or"
 * inside a value phrase ("a number of squares up to 3 + your Charisma modifier or …") never cuts the sentence
 * in the wrong place, and a branch the grammar cannot express refuses the whole split (the caller then reports
 * the sentence instead of applying both halves). Returns null when no split compiles.
 */
function eitherBranches(
  subject: string,
  body: string,
  compile: (text: string) => { effects: Effect[]; notAutomated: string[] },
): Array<{ label: string; then: Effect[] }> | null {
  const re = /\s+\bor\b\s+/gi;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const left = body.slice(0, m.index).trim();
    const right = body.slice(m.index + m[0].length).trim();
    if (!left || !right) continue;
    // "chooses either TO be pushed 3 squares or TO fall prone" — the infinitive marker belongs to the shape.
    const say = (half: string): string => `${subject} ${half.replace(/^to\s+/i, '')}`;
    const a = compile(say(left));
    if (a.effects.length === 0 || a.notAutomated.length > 0) continue;
    const b = compile(say(right));
    if (b.effects.length === 0 || b.notAutomated.length > 0) continue;
    // 0.8.341 (owed since 0.8.339 — Sacred Flame's window read "to gains 13 temporary hit points"): the branch label is
    // the printed alternative as a choice reads — without the infinitive marker, and with the subject's verb in its plain
    // form (the sentence had been conjugated for its subject before the split).
    const label = (half: string): string => half.replace(/^to\s+/i, '').replace(/^(gain|make|take|shift|move|spend|regain|deal|push|pull|slide|knock|teleport|fly|stand|fall)s\b/i, '$1');
    return [{ label: label(left), then: a.effects }, { label: label(right), then: b.effects }];
  }
  return null;
}

const ABILITY_ALT = Object.keys(ABILITY_WORDS).join('|');

// ── 0.8.308: a BUILD RIDER that revises a printed distance ────────────────
//
// The compendium prints a build's changes to a card under the FEATURE'S OWN NAME, as an indented field:
//   Whirling Step      " Whirling Slayer":    "The number of squares you shift equals your Dexterity modifier."
//   Thundering Howl    " Thunderborn Wrath":  "The number of squares you push each enemy equals your Constitution modifier."
//   Leaves Before…     " Thunderborn Wrath":  "The number of squares you slide each enemy equals 2 + your Constitution modifier."
// heroSetup's `withFeatureRiderLines` (0.8.290 for the sorcerer's Spell Source, 0.8.295 for Hunter Fighting
// Style) already folds such a field into the Effect line when the character HAS the feature, so the sentence
// reaches this compiler — and was reported unread on all 28 prod cards that print one, leaving the seat with the
// PRINTED distance. A user is a Whirling Slayer and their Whirling Step kept shifting 2.
//
// The sentence revises a distance the card printed somewhere ELSE — Whirling Step's shift is on the Effect line,
// Thundering Howl's push on the Hit line — so no clause reader can reach its host from inside its own line. It is
// lifted out of whichever line carries it BEFORE the grammar runs and applied to the compiled card afterwards.

/** One "the number of squares you <verb> … equals [N +] your <ability> modifier" sentence. A sentence may name
 *  MORE THAN ONE kind of move — Compelling Blade's " Censure of Retribution" prints "The distance of the shift
 *  AND THE SLIDE equals your Intelligence modifier" — so a revision carries a LIST of the kinds it revises and
 *  applies to every one of them. `verbs` keeps the printed words beside the specs so a kind that finds no host
 *  can be named in the note. */
interface DistanceRevision { specs: ReadonlyArray<DistanceSpec>; verbs: readonly string[]; flat: number; ability: AbilityKey; text: string }
interface DistanceSpec { kinds: ReadonlySet<Effect['kind']>; forced: ForcedRevision | null }
type ForcedRevision = 'push' | 'pull' | 'slide';

/** The one move-verb alternation both spellings below share. `push(?:es)?`, not `pushes?`: the latter is
 *  "pushe" with an optional "s" and never matches the bare verb. */
const MOVE_VERB = String.raw`shifts?|push(?:es)?|pulls?|slides?|teleports?|moves?`;
/** "shift", "the slide", "your movement" — the NOMINAL spelling of the same verbs. */
const MOVE_NOUN = String.raw`(?:the\s+|your\s+)?(?:shift|push|pull|slide|teleport|move(?:ment)?)`;
/** How a sentence joins two of them: "the shift and the slide", "push or slide". */
const MOVE_JOIN = String.raw`\s*(?:,\s*)?(?:and|or)\s+`;

/** The object a revised move may name: "each enemy", "the target", "the allies". */
const MOVE_OBJECT = String.raw`(?:each|the|that|its|any)\s+(?:enem(?:y|ies)|targets?|creatures?|all(?:y|ies))`;

/** VERBAL: "The number of squares you shift equals your Dexterity modifier." (26 of the 28 prod sentences).
 *  0.8.317 (a user's bard, Shout of Triumph's " Virtue of Valor"): each verb may carry its OWN object —
 *  "the number of squares you push the target AND SLIDE THE ALLIES equals your Constitution modifier" — which the
 *  one-object-at-the-end spelling missed, so the push stayed 1. The objects are dropped before the verbs are read. */
const DISTANCE_REVISION_RE = new RegExp(
  String.raw`(?:^|\s)the\s+(?:number\s+of\s+squares|distance)\s+(?:that\s+)?(?:you|the\s+target|it|the\s+ally)\s+(?:can\s+)?`
  + String.raw`((?:${MOVE_VERB})(?:\s+${MOVE_OBJECT})?(?:${MOVE_JOIN}(?:${MOVE_VERB})(?:\s+${MOVE_OBJECT})?)*)\s+`
  + String.raw`equals\s+(?:(\d+)\s*\+\s*)?(?:your\s+|its\s+)?(${ABILITY_ALT})\s+modifier\s*\.?`,
  'i');

/** NOMINAL: "The distance of the shift and the slide equals your Intelligence modifier." The verbs are nouns
 *  here, so there is no subject to anchor on and the head names the moves directly. */
const DISTANCE_REVISION_NOMINAL_RE = new RegExp(
  String.raw`(?:^|\s)the\s+(?:distance|number\s+of\s+squares)\s+of\s+`
  + String.raw`(${MOVE_NOUN}(?:${MOVE_JOIN}${MOVE_NOUN})*)\s+`
  + String.raw`equals\s+(?:(\d+)\s*\+\s*)?(?:your\s+|its\s+)?(${ABILITY_ALT})\s+modifier\s*\.?`,
  'i');

/** A constraint the same sentence hangs on the move it just revised — "…, but after the slide, you must be
 *  adjacent to the target." It is not part of the revision and it is not a move; left in the line it reads as a
 *  second slide (Compelling Blade compiled a free reposition on every hit that the card never printed), so it is
 *  taken with the sentence and REPORTED. */
const DISTANCE_REVISION_CAVEAT_RE = /^\s*,?\s*but\s+[^.]*\.?/i;

const MOVE_KINDS: Record<string, { kinds: Effect['kind'][]; forced: ForcedRevision | null }> = {
  shift: { kinds: ['shift'], forced: null },
  teleport: { kinds: ['teleport'], forced: null },
  move: { kinds: ['move'], forced: null },
  push: { kinds: ['forcedMove'], forced: 'push' },
  pull: { kinds: ['forcedMove'], forced: 'pull' },
  slide: { kinds: ['forcedMove'], forced: 'slide' },
};

/** The lines a distance revision may be printed on (heroSetup folds a build rider onto the Effect line; a card
 *  may also print one inline). */
const REVISABLE_LINES = ['hitLine', 'missLine', 'effectLine', 'secondaryHitLine', 'secondaryEffectLine'] as const;

/** Lift every distance-revision sentence out of the card's lines, so the grammar never sees a sentence whose
 *  host lives on another line. Returns the stripped lines (or null when there was none) and what they said. */
function readDistanceRevisions(p: PcPowerInput): { lines: Partial<PcPowerInput> | null; revisions: DistanceRevision[]; printed: Partial<Record<(typeof REVISABLE_LINES)[number], string>>; caveats: string[] } {
  const revisions: DistanceRevision[] = [];
  const lines: Partial<PcPowerInput> = {};
  const printed: Partial<Record<(typeof REVISABLE_LINES)[number], string>> = {};
  const caveats: string[] = [];
  let any = false;
  /** "the shift", "shifts", "your movement" → the kinds it revises. */
  const specOf = (word: string): DistanceSpec | null => {
    const verb = word.trim().toLowerCase().replace(/^(?:the|your)\s+/, '').replace(/(?:ment|es|s)$/, '');
    const spec = MOVE_KINDS[verb] ?? MOVE_KINDS[`${verb}e`];
    return spec ? { kinds: new Set(spec.kinds), forced: spec.forced } : null;
  };
  for (const key of REVISABLE_LINES) {
    const line = p[key];
    if (typeof line !== 'string' || !line) continue;
    let rest = line;
    for (;;) {
      const m = DISTANCE_REVISION_RE.exec(rest) ?? DISTANCE_REVISION_NOMINAL_RE.exec(rest);
      if (!m) break;
      const words = m[1].replace(new RegExp(String.raw`\s+${MOVE_OBJECT}`, 'gi'), '').split(new RegExp(MOVE_JOIN, 'i')).map(w => w.trim()).filter(Boolean);
      const specs = words.map(specOf).filter((s): s is DistanceSpec => !!s);
      // The caveat rides the same sentence; taking it here keeps it from reading as a move of its own.
      const after = rest.slice(m.index + m[0].length);
      const cav = DISTANCE_REVISION_CAVEAT_RE.exec(after);
      if (cav) caveats.push(cav[0].replace(/^\s*,?\s*/, '').trim().replace(/\.$/, ''));
      rest = `${rest.slice(0, m.index)} ${after.slice(cav ? cav[0].length : 0)}`.replace(/\s{2,}/g, ' ').trim();
      any = true;
      if (!specs.length) continue;
      revisions.push({ specs, verbs: words.map(w => w.replace(/^(?:the|your)\s+/i, '')), flat: m[2] ? parseInt(m[2], 10) : 0, ability: ABILITY_WORDS[m[3].toLowerCase()], text: m[0].trim() });
    }
    if (rest !== line) { lines[key] = (rest || null) as never; printed[key] = line; }
  }
  return { lines: any ? lines : null, revisions, printed, caveats };
}

/** Every effect in a list and inside the wrappers the grammar nests them in. */
function* walkEffects(list: readonly Effect[] | undefined): Generator<Effect> {
  for (const e of list ?? []) {
    yield e;
    if (e.kind === 'when') { yield* walkEffects(e.then); yield* walkEffects(e.else); }
    else if (e.kind === 'choose') { yield* walkEffects(e.then); for (const o of e.options ?? []) yield* walkEffects(o.then); }
    else if (e.kind === 'areaEffect') yield* walkEffects(e.effects);
    else if (e.kind === 'saveGroup') { yield* walkEffects(e.effects); yield* walkEffects(e.aftereffect); yield* walkEffects(e.onFailedSave); }
    // 0.8.309 (Compelling Blade): a card may print the move the rider revises inside a trigger it GRANTS —
    // "the first time an enemy enters a square adjacent to you, you can shift 1 square … and then slide the
    // target 1 square". The revision's host is in there, so the walk goes in too.
    else if (e.kind === 'grantTrigger') yield* walkEffects(e.trigger.then?.effects);
  }
}

/** Apply the lifted sentences to the compiled card: the distance becomes `[N] + <ability> modifier`
 *  (`resolveSquares` adds the modifier to the count). A sentence that finds no move of its own kind anywhere on
 *  the card is reported rather than silently dropped — the printed distance then stands, as it did before. */
/**
 * 0.8.309 (Dual Strike): the hand a stage's ATTACK line names ("Strength vs. AC (off-hand weapon)") is the hand
 * its damage rolls, unless the damage expression marked its own. Walks the card and every stage it nests, so a
 * tertiary is treated the same as a secondary. A packet whose expression already carries `hand` or per-term
 * `weaponTerms` is left alone — the card said which hand those are, and 0.8.308's per-term reading is finer than
 * anything the attack line can say.
 */
function applyAttackHand(def: PowerDef): void {
  const stamp = (stage: PowerDef): void => {
    const hand = stage.attack?.hand;
    if (hand) {
      for (const list of [stage.hit, stage.miss, stage.effect]) {
        for (const e of walkEffects(list)) {
          if (e.kind !== 'damage') continue;
          const d = e.damage as { hand?: 'main' | 'offHand'; weaponTerms?: unknown[]; weaponDice?: number };
          if (d.hand || d.weaponTerms?.length || !d.weaponDice) continue;
          d.hand = hand;
        }
      }
    }
    if (stage.secondary) stamp(stage.secondary);
  };
  stamp(def);
}

/**
 * 0.8.317 (E1, Compelling Blade's " Censure of Retribution"): "…, but after the slide, you must be adjacent to the
 * target." The card slides the target INTO THE SPACE YOU LEFT, so the target ends in the square the avenger shifted
 * out of; being adjacent to it afterwards is a constraint on where the SHIFT may land — beside that square
 * (`MoveDestination 'adjacentToStart'`). Taken only where the card really is that pair: a self shift followed, in the
 * same list, by a forced move of the target into the vacated square. Anything else stays reported.
 */
function applyAdjacencyCaveat(def: PowerDef, caveat: string): boolean {
  // E1 fix round: the sentence SHAPE — "but after the <move>, you must <be|end|remain> adjacent to the target" — for
  // either order the card may print. After the TARGET's forced move (slide / push / pull into the square the user
  // left), being adjacent constrains where the user's own shift lands: beside the square it started in. After the
  // USER's own move (shift / move / teleport), the move itself must end beside the target. Compelling Blade's Censure
  // of Retribution is the one card of 30,916 corpus entries that prints the caveat today (the other "you must be
  // adjacent to" sentences are Requirements, read elsewhere).
  const m = /^but after the (slide|push|pull|shift|move|teleport),?\s+you must (?:be|end|remain) adjacent to the target$/i.exec(caveat.trim());
  if (!m) return false;
  const afterForced = /^(?:slide|push|pull)$/i.test(m[1]);
  let applied = false;
  const visit = (list: readonly Effect[] | undefined): void => {
    if (!list) return;
    list.forEach((e, i) => {
      if (e.kind === 'shift' && (!e.who || e.who === 'self') && !e.destination) {
        const next = list[i + 1];
        if (afterForced && next?.kind === 'forcedMove' && next.destination === 'vacated') { e.destination = 'adjacentToStart'; applied = true; }
      }
      // The user's own move of the kind the caveat names ends beside the target.
      if (!afterForced && (e.kind === 'shift' || e.kind === 'move' || e.kind === 'teleport') && e.kind === m[1].toLowerCase()
        && (!e.who || e.who === 'self') && !e.destination) { e.destination = 'adjacentToTarget'; applied = true; }
      if (e.kind === 'grantTrigger') visit(e.trigger.then?.effects);
      else if (e.kind === 'when') { visit(e.then); visit(e.else); }
    });
  };
  for (const list of [def.hit, def.miss, def.effect]) visit(list);
  return applied;
}

function applyDistanceRevisions(def: PowerDef, revisions: readonly DistanceRevision[], note: (t: string) => void, abilities?: Record<AbilityKey, number>): void {
  const lists: Array<readonly Effect[] | undefined> = [
    def.hit, def.miss, def.effect, def.before, def.betweenAttacks,
    def.trigger?.then?.effects, def.secondary?.hit, def.secondary?.miss, def.secondary?.effect, def.bothHit,
  ];
  // 0.8.317 (E1, Spirit of the Ram's " Protector Spirit": "The number of squares the target pushes the enemy equals
  // 2 + your Constitution modifier"): a move inside an action the card GRANTS to another creature, or inside the
  // hit of a charge that creature makes, is performed by THAT creature — while "your" modifier is the granter's.
  // Those hosts get the granter's number now, never an ability the grantee would resolve against itself.
  const foreign: Effect[] = [];
  const collectForeign = (list: readonly Effect[] | undefined, inGrant: boolean): void => {
    for (const e of walkEffects(list)) {
      if (e.kind === 'grantedAction') collectForeign(e.effects, true);
      else if (e.kind === 'charge' && e.onHit?.length) { if (inGrant) foreign.push(...walkEffects(e.onHit)); else collectForeign(e.onHit, false); }
      else if (inGrant) foreign.push(e);
    }
  };
  for (const list of lists) collectForeign(list, false);
  for (const rev of revisions) {
    // Per SPEC, so a sentence naming two kinds ("the shift and the slide") revises both and can say which of
    // the two found no host.
    const hits = rev.specs.map(() => 0);
    const revise = (e: Effect, fold: boolean): void => {
      rev.specs.forEach((spec, i) => {
        if (!spec.kinds.has(e.kind)) return;
        if (spec.forced && !(e.kind === 'forcedMove' && e.move === spec.forced)) return;
        const host = e as { squares: number; ability?: AbilityKey };
        if (fold && abilities) { host.squares = rev.flat + Math.floor(((abilities[rev.ability] ?? 10) - 10) / 2); delete host.ability; }
        else { host.squares = rev.flat; host.ability = rev.ability; }
        hits[i] += 1;
      });
    };
    for (const list of lists) {
      for (const e of walkEffects(list)) revise(e, false);
    }
    for (const e of foreign) revise(e, true);
    const missed = rev.verbs.filter((_, i) => hits[i] === 0);
    if (missed.length === rev.specs.length) note(rev.text);
    else if (missed.length) note(`${rev.text} (no ${missed.join(' or ')} on this power to revise)`);
  }
}

/**
 * S3 (damage.eitherAbility): "Strength modifier or Charisma modifier damage" (Ardent Strike, Infernal
 * Wrath, Flames of the Smoking Crown — 77 elements) is ONE either-of-two term, not two terms added
 * together. `parseDamageLine` reads the repeated word as two additive ability groups and doubles the
 * damage, so every line is normalised to the shared spelling ("Strength or Charisma modifier") before any
 * grammar sees it; the rider grammar reads that spelling into `DamageSpec.abilityAny` too.
 */
/**
 * S8a (the long tail): a Hit line that forgot the word — "2[W] + Strength modifier, and you can designate the target
 * as your quarry" (Tag Quarry; 7 cards) — is the expression every other Hit line prints. The word is restored ONCE,
 * here, so the damage head and the clause grammar read the same line (a clause-level repair would count the packet
 * twice: the head-cut needs the word too).
 */
export function restoreDamageWord(line: string | null | undefined): string | null | undefined {
  if (!line) return line;
  // 0.8.330 (Venomous Bloodfang): and the word "modifier" an ability term left out ("+ Strength, Dexterity, or
  // Constitution damage") — the head, its type and the clause grammar read the same line (powerMath.ts).
  line = restoreModifierWord(line);
  // A comma that continues an ability list ("1[W] + Charisma modifier, Strength modifier, or Wisdom modifier damage" —
  // Retributive Strike) is the list's, not the sentence's: the word is already there, after the list.
  // A dice head too: "1d8 + Intelligence modifier, and the target is slowed" (Clockwork Soldiers' zone attack),
  // "3d10 + Charisma or Constitution modifier, and you push the target" (Unruly Cyclone).
  return line.replace(new RegExp(String.raw`^(\s*(?:\d+\s*\[\s*W\s*\]|\d+d\d+)(?:\s*\+\s*(?:your\s+)?(?:${ABILITY_ALT})(?:\s+or\s+(?:${ABILITY_ALT}))?\s+modifier)?)(?=\s*(?:,(?!\s*(?:your\s+)?(?:${ABILITY_ALT})\s+modifier)|\.|$|and\b))`, 'i'), '$1 damage');
}

export function foldEitherAbility(line: string): string {
  return line.replace(new RegExp(String.raw`\b(${ABILITY_ALT})\s+modifier\s+or\s+(?:your\s+)?(${ABILITY_ALT})\s+modifier\b`, 'gi'), '$1 or $2 modifier');
}

/**
 * S3 (fix stage, damage.halfAbility): a damage expression with NO dice that ADDS a second ability
 * modifier — "Strength modifier + Dexterity modifier damage" (Pugilist's Resolve Attack), "Constitution
 * modifier + Wisdom modifier damage" (Stone Squire), "Dexterity modifier + Intelligence modifier damage"
 * (Preparatory Shot): 7 hit lines. `DamageSpec` carries ONE ability, so the second term is resolved to the
 * number the sheet already knows and moved in front — the spelling the damage grammar reads ("2 +
 * Strength modifier damage", Magic Missile's). This is what `parseDamageLine` does with the same shape
 * when dice anchor it, so a line led by dice is left alone.
 */
export function foldAdditiveAbility(line: string, abilities: Record<AbilityKey, number>): string {
  const re = new RegExp(String.raw`^(\s*)(${ABILITY_ALT})\s+modifier\s*\+\s*(?:your\s+)?(${ABILITY_ALT})\s+modifier\b`, 'i');
  return line.replace(re, (_all, lead: string, first: string, second: string) => {
    const n = mod(abilities[ABILITY_WORDS[second.toLowerCase()]] ?? 10);
    return n > 0 ? `${lead}${n} + ${first} modifier` : `${lead}${first} modifier`;
  });
}

/**
 * Numbers the sheet already knows ("equal to your Charisma modifier") are
 * substituted before the grammar runs — `ctx.abilities` is the same table
 * the sheet did its own math with (Session E cluster 8).
 *
 * Only the HOST phrases whose whole value is a number are rewritten:
 * "takes damage equal to your Strength modifier" keeps its ability so the
 * DamageSpec carries `ability`, not a frozen integer.
 */
export function substituteAbilityCounts(
  line: string | null | undefined, abilities: Record<AbilityKey, number>, level = 1,
): string {
  if (!line) return '';
  // S8a (misc.equalTo / damage.eitherAbility): the value phrase may name TWO abilities ("equal to your Intelligence
  // modifier or Wisdom modifier" — Driving Volley, Paint the Bulls-Eye: the higher applies) and a floor ("equal to
  // your Wisdom modifier (minimum 1)" — Here Waits Thy Doom, Turn Undead); "a number of squares up to your
  // Intelligence modifier" (Own the Battlefield) is the same count said as a cap. All of it is a number the sheet
  // knows, so it is resolved here and the grammar reads a plain count.
  // S8a (the rows stage's finding): "equal to your Strength modifier + your Dexterity modifier" (Narrow Escape, Gaze of
  // Ruin; ~80 lines) is a SUM — the second ability adds; "or" picks the higher.
  // SC2 (damage.halfAbility): "equal to half your Wisdom modifier or half your Charisma modifier" (Insightful Presence),
  // "half your Intelligence modifier" — the multiplier word is read beside "twice"; halves round down.
  const value = (base: string | undefined, word: string, extra: string | undefined, mult: string | boolean | undefined, word2?: string, min?: string, wordSum?: string): number => {
    const one = (w: string): number => Math.max(0, mod(abilities[ABILITY_WORDS[w.toLowerCase()]] ?? 10));
    const m = word2 ? Math.max(one(word), one(word2)) : one(word);
    const factor = mult === true || (typeof mult === 'string' && /^twice$/i.test(mult)) ? 2 : typeof mult === 'string' && /half/i.test(mult) ? 0.5 : 1;
    const n = Math.floor(m * factor) + (wordSum ? one(wordSum) : 0) + (base ? parseInt(base, 10) : 0) + (extra ? parseInt(extra, 10) : 0);
    return min ? Math.max(n, parseInt(min, 10)) : n;
  };
  // SC1 (damage.eitherAbility): the shared-noun form "your Wisdom or Charisma modifier" (Shield of Devotion, the
  // Knight Hospitaler theme — three seated sheets) reads the same as "Wisdom modifier or Charisma modifier".
  // 0.8.330 (Static Shock, Gaze of Ruin): two cards print "equal your Constitution modifier" with the "to" dropped.
  const EQ = String.raw`equal (?:to )?(?:(\d+)\s*\+\s*)?(?:(twice|half|one-half)\s+)?(?:your |its |the )?(${ABILITY_ALT})(?: modifier)?(?:\s+or\s+(?:(?:half|one-half)\s+)?(?:your |its )?(${ABILITY_ALT}))?\s+modifier(?:\s*\+\s*(?:your |its )?(${ABILITY_ALT}) modifier)?(?:\s*\+\s*(\d+))?(?:\s*\(minimum (\d+)\))?`;
  // 0.8.365 (lane Z2 — the table's `zoneTextForOwner` rule, now the delve's too): "regeneration equal to 10 + your highest
  // ability modifier" — the sheet's highest score names the ability (the first printed of a tie, in the order STR CON DEX INT
  // WIS CHA).
  // 0.8.365 (lane F): only where the words are printed, and only with the scores known — a feature compiled without them
  // (an item property's reader) had thrown on every sentence.
  if (abilities && /\byour highest ability modifier\b/i.test(line)) {
    const order: AbilityKey[] = ['str', 'con', 'dex', 'int', 'wis', 'cha'];
    const best = order.reduce((b, k) => ((abilities[k] ?? 10) > (abilities[b] ?? 10) ? k : b), order[0]);
    const word = Object.entries(ABILITY_WORDS).find(([w, k]) => k === best && /^[A-Z]/i.test(w) && w.length > 3)?.[0] ?? best;
    line = line.replace(/\byour highest ability modifier\b/gi, `your ${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()} modifier`);
  }
  return line
    // 0.8.365 (Z2 — Eldritch Allies: "Allies gain extra damage equal to your Charisma modifier on their attacks"): the count of
    // a bare extra damage, worked out where the zone's grant reads it ("extra damage equal to 4").
    // 0.8.365 (lane F): only an ALLY's extra damage (it is the owner's score, not the ally's). The owner's own "deals extra
    // damage equal to your Wisdom modifier" (Insightful Strike, Dark Menace) stays the ability the engine reads at the hit.
    .replace(new RegExp(String.raw`(\ball(?:y|ies)\b[^.;]{0,60}?\bextra damage) ${EQ}`, 'gi'), (_a, head: string, b, t, w, w2, ws, x, mn) => `${head} equal to ${value(b, w, x, t, w2, mn, ws)}`)
    // "3 + one-half your level" is a number the sheet already knows.
    // 0.8.351 (O-LEADERS, Battle Rapture: "equal to 1d10 + one-half your level"): never the size of a die — the "10" of
    // "1d10" had become 16 ("1d16"); a die keeps its size and the level half stays a term after it.
    .replace(/(^|[^\dd])(\d+)\s*\+\s*(?:one-half|half)\s+your\s+level\b/gi,
      (_a, lead: string, n: string) => `${lead}${parseInt(n, 10) + Math.floor(level / 2)}`)
    .replace(/(\d+d\d+)\s*\+\s*(?:one-half|half)\s+your\s+level\b/gi, (_a, die: string) => `${die} + ${Math.floor(level / 2)}`)
    .replace(/\b(?:one-half|half)\s+your\s+level\b/gi, String(Math.floor(level / 2)))
    // 0.8.330 (lane pn-damage-interrupts — Endure Torment: "You reduce the damage of the triggering attack by 5 + your
    // level"; Reactive Resistance: "… is reduced by an amount equal to your level"): a damage reduction's amount in the
    // user's level is a number the sheet knows too. Only after "reduce … by", where the reduction grammar reads it.
    .replace(/(\breduc(?:e|es|ed)\b[^.;]{0,80}?\bby\s+)(?:an amount equal to\s+)?(?:(\d+)\s*\+\s*)?your\s+level\b/gi,
      (_a, lead: string, n?: string) => `${lead}${(n ? parseInt(n, 10) : 0) + level}`)
    .replace(new RegExp(String.raw`\ba number of squares ${EQ}`, 'gi'),
      (_a, b, t, w, w2, ws, x, mn) => `${value(b, w, x, t, w2, mn, ws)} squares`)
    .replace(new RegExp(String.raw`\ba number of squares up to (?:your |its )?(${ABILITY_ALT}) modifier(?:\s*\(minimum (\d+)\))?`, 'gi'),
      (_a, w, mn) => `up to ${value(undefined, w, undefined, false, undefined, mn)} squares`)
    // "gains a power bonus to damage rolls equal to your Wisdom modifier"
    // → "gains a +3 power bonus to damage rolls" (the number moves in front,
    // where the timed-modifier grammar expects it).
    // SC2: "Apply your Strength modifier as extra damage on your next attack this turn" (Divine Strength, two paladins) —
    // a one-use damage bonus on the next attack, said the way the timed-modifier grammar reads it.
    .replace(new RegExp(String.raw`\bapply (?:your |its )?(${ABILITY_ALT}) modifier as extra damage (?:on|to) (?:your |its )?next attack(?: this turn)?`, 'gi'),
      (_a, w) => `you gain a +${value(undefined, w, undefined, false)} bonus to your next damage roll until the end of your turn`)
    // GRIND w1 (modifier.permanentScoped, the skill slice): the object may be a COMMA-SEPARATED skill list — "You gain
    // a bonus to Acrobatics, Athletics, and Stealth checks equal to your Wisdom modifier" (Panther Ancestors, the
    // Ranger and Druid Wilderness Knacks). The general rule below stops at the first comma, so the list is read here
    // first; only skill names and their joiners may sit between the object and "equal to", so no clause is swallowed.
    .replace(new RegExp(String.raw`\b(gains?|takes?|receives?|have|has)\s+an?\s+([a-z]+\s+)?(bonus|penalty)\s+(to|on)\s+((?:${SKILL_NAMES_ALT})(?:\s*,\s*|\s+|,?\s+(?:and|or)\s+)(?:(?:${SKILL_NAMES_ALT})(?:\s*,\s*|\s+|,?\s+(?:and|or)\s+))*(?:skill\s+)?checks?)\s+${EQ}`, 'gi'),
      (_a, verb: string, kind: string | undefined, bp: string, to: string, obj: string, b, tw, w, w2, ws, x, mn) => {
        const n = value(b, w, x, tw, w2, mn, ws);
        return `${verb} a ${/^penalt/i.test(bp) ? '-' : '+'}${n} ${kind ?? ''}${bp} ${to} ${obj}`;
      })
    // 0.8.348 D-RUNS (Instant Planning): the items of a "your choice of A, B, or C" list take their numbers the same way —
    // "your choice of a power bonus to attack rolls equal to your Charisma modifier, a power bonus to speed equal to …".
    .replace(new RegExp(String.raw`(\byour choice of\s+|,\s+(?:or\s+)?)an?\s+([a-z]+\s+)?(bonus|penalty)\s+(to|on)\s+([^.;,]{1,60}?)\s+${EQ}`, 'gi'),
      (_a, lead: string, kind: string | undefined, bp: string, to: string, obj: string, b, tw, w, w2, ws, x, mn) => {
        const n = value(b, w, x, tw, w2, mn, ws);
        return `${lead}a ${/^penalt/i.test(bp) ? '-' : '+'}${n} ${kind ?? ''}${bp} ${to} ${obj}`;
      })
    // SC2: the second bonus of a joined pair ("a +1 power bonus to attack rolls AND a power bonus to damage rolls equal
    // to your Constitution modifier" — Battleborn Acuity) takes its number the same way.
    .replace(new RegExp(String.raw`\b(gains?|takes?|receives?|with|and)\s+an?\s+([a-z]+\s+)?(bonus|penalty)\s+(to|on)\s+([^.;,]{1,60}?)\s+${EQ}`, 'gi'),
      (_a, verb: string, kind: string, bp: string, to: string, obj: string, b, tw, w, w2, ws, x, mn) => {
        const n = value(b, w, x, tw, w2, mn, ws);
        const sign = /^penalt/i.test(bp) ? '-' : '+';
        return `${verb} a ${sign}${n} ${kind ?? ''}${bp} ${to} ${obj}`;
      })
    // S8a: "makes a saving throw with a bonus equal to your Charisma modifier" (Divine Aid) — the bonus with no object
    // of its own is the number in front of the word, where the saving-throw rule reads it.
    .replace(new RegExp(String.raw`\bwith\s+an?\s+([a-z]+\s+)?(bonus|penalty)\s+${EQ}(?!\s+(?:to|on)\b)`, 'gi'),
      (_a, kind: string | undefined, bp: string, b, tw, w, w2, ws, x, mn) => `with a ${/^penalt/i.test(bp) ? '-' : '+'}${value(b, w, x, tw, w2, mn, ws)} ${kind ?? ''}${bp}`)
    // "gains resistance to all damage equal to your Wisdom modifier"
    .replace(new RegExp(String.raw`\bresist(?:ance)?\s+to\s+(all|[a-z]+)\s+damage ${EQ}`, 'gi'),
      (_a, kind: string, b, tw, w, w2, ws, x, mn) => `resist ${value(b, w, x, tw, w2, mn, ws)} ${kind}`)
    .replace(new RegExp(String.raw`\bgains?\s+temporary hit points ${EQ}`, 'gi'),
      (_a, b, t, w, w2, ws, x, mn) => `gains ${value(b, w, x, t, w2, mn, ws)} temporary hit points`)
    .replace(new RegExp(String.raw`\bregains?\s+(?:an\s+)?(?:additional|extra)?\s*hit points ${EQ}`, 'gi'),
      (_a, b, t, w, w2, ws, x, mn) => `regains ${value(b, w, x, t, w2, mn, ws)} hit points`)
    .replace(new RegExp(String.raw`\btakes?\s+(${DAMAGE_TYPE_WORDS.join('|')}|(?:[a-z]+ and [a-z]+))?\s*damage ${EQ}`, 'gi'),
      (all, type, b, t, w, w2, ws, x, mn) => (b || x || t || w2 || ws || mn ? `takes ${value(b, w, x, t, w2, mn, ws)}${type ? ` ${type}` : ''} damage` : all))
    // S8b (the long tail: items): "Deal extra damage to the target equal to your Strength modifier + 1" (Gutting
    // Weapon — the "+ 1" is the weapon's enhancement bonus, resolved before this pass) — the count moves in front of
    // the word, where the extra-damage rule reads it ("deal 5 extra damage to the target").
    .replace(new RegExp(String.raw`\b(deals?)\s+(extra\s+)?((?:(?:${DAMAGE_TYPE_WORDS.join('|')})\s+)?)damage\s+to\s+(the target|it|that (?:creature|enemy|target)|each (?:target|enemy|creature)|one (?:enemy|creature|target))\s+${EQ}`, 'gi'),
      (_a, verb: string, extra: string | undefined, type: string, obj: string, b, t, w, w2, ws, x, mn) => `${verb} ${value(b, w, x, t, w2, mn, ws)} ${extra ?? ''}${type}damage to ${obj}`);
}

/**
 * "1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier
 * damage (ranged)" — one line, two deliveries. Keep the half the power is
 * actually used at (Session E cluster 3).
 *
 * 0.8.308: the picker lives in powerMath so the SHEET's own attack and damage
 * math reads the alternation the same way the compiler does, and so the
 * two-weapon ranger's "(melee; main weapon and off-hand weapon)" spelling counts
 * as a mark on both surfaces.
 */
const pickBracketed = pickDeliveryHalf;

const DUAL_DELIVERY = /melee\b[^,;]*\bor\s+ranged|ranged\b[^,;]*\bor\s+melee/i;

/** The half of a "Melee or Ranged weapon" power (Twin Strike) in play. The
 *  sheet resolves `attackType` to the wielded weapon ('Melee' for two
 *  longswords, 'Ranged' for a bow) — trust it; only a caller that passes
 *  the raw dual label falls back to the old die-expression guess. Before
 *  this, the area came from the RANGE LINE ("Melee or Ranged weapon" →
 *  ranged 10/20) regardless, so a two-longsword ranger's Twin Strike was a
 *  ranged attack: it provoked an opportunity attack point-blank and hit
 *  from two squares away (2026-09-02). */
function dualHalf(p: PcPowerInput, weaponDieExpr?: string | null): 'melee' | 'ranged' {
  const at = (p.attackType ?? '').trim().toLowerCase();
  if (at === 'melee') return 'melee';
  if (at === 'ranged') return 'ranged';
  return weaponDieExpr ? 'melee' : 'ranged';
}

/** Which half of a "Melee or Ranged weapon" power the table is using. */
function deliveryOf(p: PcPowerInput, area: AreaSpec, weaponDieExpr?: string | null): 'melee' | 'ranged' {
  const rl = `${p.rangeLine ?? ''} ${p.attackType ?? ''}`;
  if (DUAL_DELIVERY.test(rl)) return dualHalf(p, weaponDieExpr);
  if (area.kind === 'ranged') return 'ranged';
  if (area.kind === 'melee') return 'melee';
  return /ranged|area|burst/i.test(rl) ? 'ranged' : 'melee';
}

const ACTION_LABEL: Record<ActionKind, string> = {
  standard: 'standard action', move: 'move action', minor: 'minor action', free: 'free action', none: 'no action',
  opportunity: 'opportunity attack', immediateInterrupt: 'immediate interrupt', immediateReaction: 'immediate reaction',
};

const capitalize = (s: string): string => s.replace(/^[a-z]/, c => c.toUpperCase());


/**
 * S7 (summon.summon): the summon's special commands → the PowerDefs it uses. A command's text is the stat line
 * the card prints, its parts split by semicolons — the range ("Ranged 5", "Melee 1"), the targets ("targets one
 * creature"), the attack ("Intelligence vs. Will": the summoner's half level, ability modifier and implement
 * enhancement, the summoning rules' "you make the attack roll") and the hit line, read by the same readers as the
 * card's own lines. A command with no attack is an effect line about the creature ("The hand moves up to 5
 * squares"); one that opens "Trigger: … Effect: …" is a triggered action. The summon pays from its owner's budget.
 */
export function compileSummonCommands(p: PcPowerInput, ctx: PcPowerCtx, label: string, keywords: string[], note: (t: string) => void, opts: { reach?: number; shown?: string } = {}): PowerDef[] {
  const shown = opts.shown ?? capitalize(label);
  const out: PowerDef[] = [];
  const halfLevel = Math.floor(ctx.level / 2);
  // 0.8.367 (lane S): "Melee 1 or Ranged 5; targets one creature; …" (Obedient Servant, Clockwork Acid Wasp, Summon Angel
  // Wretch …) is one command made either way — two commands, one per range, the seat picks. Read whole, the "or" had made
  // it a ranged WEAPON attack at the weapon's range.
  const lines: Array<{ action: string; text: string; id: string; tag?: string }> = [];
  (p.commandLines ?? []).forEach((cmd, i) => {
    const either = /^\s*(melee\s+\d+)\s+or\s+(ranged\s+\d+(?:\/\d+)?)\s*;\s*([\s\S]*)$/i.exec(cmd.text);
    if (!either) { lines.push({ ...cmd, id: `${p.id}-cmd-${i + 1}` }); return; }
    lines.push({ action: cmd.action, text: `${either[1]}; ${either[3]}`, id: `${p.id}-cmd-${i + 1}`, tag: 'melee' });
    lines.push({ action: cmd.action, text: `${either[2]}; ${either[3]}`, id: `${p.id}-cmd-${i + 1}r`, tag: 'ranged' });
  });
  lines.forEach((cmd) => {
    const action = commandActionOf(cmd.action) ?? 'standard';
    let text = cmd.text.trim();
    let triggerLine: string | null = null;
    // 0.8.367 (lane S): "No Action: When the flameheart defender drops to 0 hit points, it must make the following attack:
    // Close burst 2; targets each creature in burst; …" (Flameheart Defender, Clockwork Acid Wasp) — the creature's own
    // response to its drop, made as it falls (the engine's death response, `fireMonsterDeathBurst`).
    const dropAttack = /^when\s+(?:the\s+|your\s+|this\s+)?[a-z' -]+?\s+drops?\s+to\s+0\s+hit\s+points(?:\s+or\s+fewer)?,\s+it\s+(?:must\s+)?makes?\s+the\s+following\s+attack:\s*(.+)$/i.exec(text);
    let dropTrigger = false;
    if (dropAttack) { text = dropAttack[1]; dropTrigger = true; }
    // "Trigger: … Effect: …" and the older "Triggered when …; …" (Summon Guard Drake's immediate interrupt).
    const tm = dropTrigger ? null : /^trigger:\s*(.+?)\.?\s*(?:effect:\s*(.+))?$/i.exec(text) ?? /^triggered (?:when|whenever|if)\s+([^;]+);\s*(.*)$/i.exec(text);
    if (tm) { triggerLine = tm[1]; text = tm[2] ?? ''; }
    // 0.8.367 (lane S): "Reach 2; targets one creature; …" (Summon Black Reaper, Summon Chainbearer) — a melee attack at the
    // reach the creature has ("The black reaper has reach 2").
    text = text.replace(/^reach\s+(\d+)\s*;/i, (_m, n) => `Melee ${n};`);
    if (opts.reach && /^melee\s*;/i.test(text)) text = text.replace(/^melee\s*;/i, `Melee ${opts.reach};`);
    // 0.8.351 (O-GRAMMAR-C item 6, Summon Thought Servant's Augment 1 command): a dying ally's start of turn and First Aid.
    const firstAid = firstAidCommand(triggerLine, text);
    if (firstAid) {
      const name = `${shown}: ${ACTION_LABEL[action]}`;
      out.push({
        id: cmd.id, name, action, usage: { kind: 'atWill' }, keywords: [...keywords], kind: 'utility',
        area: { kind: 'personal' }, targets: { count: 'one', filter: 'ally', text: 'the triggering ally' }, hit: [], miss: [], effect: firstAid.effects,
        trigger: { ...firstAid.trigger, then: { effects: firstAid.effects }, actionCost: action === 'opportunity' || action === 'immediateInterrupt' || action === 'immediateReaction' || action === 'free' || action === 'none' ? action : 'immediateReaction', label: name },
        text: { hit: text, trigger: triggerLine! },
      });
      return;
    }
    const segs = text.split(/;\s*/).map(s => s.trim()).filter(Boolean);
    const rangeSeg = segs.find(s => /^(?:melee|ranged|close|area)\b/i.test(s)) ?? null;
    const targetSeg = segs.find(s => /^targets?\b/i.test(s)) ?? null;
    const attackSeg = segs.find(s => !!parseAttackLine(s)) ?? null;
    const rest = segs.filter(s => s !== rangeSeg && s !== targetSeg && s !== attackSeg).join('; ');
    const sub: PcPowerInput = { ...p, rangeLine: rangeSeg, attackType: rangeSeg, keywords, target: targetSeg ? targetSeg.replace(/^targets?\s+/i, '') : null, augmentLines: undefined, commandLines: undefined };
    const area = rangeSeg ? areaFrom(sub, note, null, ctx.level) : { kind: 'personal' as const };
    const targets = targetsFrom(sub, area, ctx.level);
    const parsed = attackSeg ? parseAttackLine(attackSeg, ctx.level) : null;
    const name = `${shown}: ${ACTION_LABEL[action]}${cmd.tag ? ` (${cmd.tag})` : ''}`;
    let attack: PowerDef['attack'];
    const hit: Effect[] = [];
    const effect: Effect[] = [];
    if (parsed) {
      const abilities = parsed.abilities.filter((a): a is AbilityKey => a in ctx.abilities);
      const best = abilities.reduce<AbilityKey | null>((a, b) => (a == null || mod(ctx.abilities[b]) > mod(ctx.abilities[a]) ? b : a), null);
      const bonus = halfLevel + (best ? mod(ctx.abilities[best]) : 0) + (ctx.implementEnhancement ?? 0) + (parsed.inlineBonus ?? 0);
      const d = parsed.defense.toLowerCase();
      attack = { vs: d.startsWith('fort') ? 'fort' : d.startsWith('ref') ? 'ref' : d.startsWith('will') ? 'will' : 'ac', bonus, kind: attackKindOf(area), implement: true };
      const hitLine = applyLevelScaling(rest, ctx.level);
      const dl = parseDamageLine(hitLine);
      if (dl && (dl.flatDice || dl.abilityGroups.length > 0 || dl.flatBonus > 0)) {
        const g = dl.abilityGroups[0] ?? [];
        const ab = g.length ? g.map(a => a as AbilityKey).reduce((a, b) => (mod(ctx.abilities[b] ?? 10) > mod(ctx.abilities[a] ?? 10) ? b : a)) : null;
        hit.push({ kind: 'damage', damage: { ...(dl.flatDice ? { dice: [dl.flatDice, ...dl.extraDice].join('+') } : {}), ...(ab ? { ability: ab } : {}), ...(dl.flatBonus > 0 ? { flat: dl.flatBonus } : {}), type: damageTypesFor(hitLine, keywords) } });
      }
      const riders = parseEffectText(stripDamageClause(hitLine), { who: 'hit', sourceLabel: name, keywords, abilities: ctx.abilities });
      hit.push(...riders.effects);
      riders.notAutomated.forEach(n => note(`${name}: ${n}`));
    } else if (text.trim()) {
      const r = parseEffectText(text, { who: 'effect', sourceLabel: name, keywords, actorName: label, abilities: ctx.abilities });
      effect.push(...r.effects);
      r.notAutomated.forEach(n => note(`${name}: ${n}`));
    }
    let trigger: TriggerDef | undefined;
    if (dropTrigger) {
      // The creature's drop is its own: "when it drops to 0 hit points" (the monster death-response shape), no action.
      trigger = { when: 'drops', who: 'self', then: { effects: effect.length ? effect : hit }, actionCost: 'none', label: name };
    } else if (triggerLine) {
      const t = parseTriggerText(triggerLine, PASSIVE_SELF_TRIGGER.test(triggerLine) ? undefined : 'you');
      if (!t) note(`${name}: trigger not understood: ${triggerLine}`);
      else trigger = { when: t.when, ...(t.who ? { who: t.who } : {}), ...(t.filter ? { filter: t.filter } : {}), then: { effects: effect.length ? effect : hit }, actionCost: action === 'opportunity' || action === 'immediateInterrupt' || action === 'immediateReaction' || action === 'free' || action === 'none' ? action : 'immediateReaction', label: name };
    }
    const def: PowerDef = {
      id: cmd.id, name, action, usage: { kind: 'atWill' }, keywords: [...keywords],
      kind: attack ? 'attack' : 'utility', area, targets, ...(attack ? { attack } : {}), hit, miss: [], effect,
      // 0.8.367 (lane S): the summoning rules (RC p.120, PHB3 p.218): "If a command is a minor action, it can be given only
      // once per round."
      ...(action === 'minor' && !trigger ? { oncePerRound: true } : {}),
      ...(trigger ? { trigger } : {}),
      text: { ...(attackSeg ? { attack: attackSeg } : {}), ...(rest ? { hit: rest } : {}), ...(targetSeg ? { target: targetSeg } : {}), ...(rangeSeg ? { range: rangeSeg } : {}), ...(triggerLine ? { trigger: triggerLine } : {}) },
    };
    if (trigger && attack) { const { trigger: _t, ...restDef } = def; trigger.then = { power: restDef as PowerDef }; }
    out.push(def);
  });
  return out;
}

/**
 * 0.8.367 (lane S): the sentences beside a summon that are ABOUT the creature — "Any creature that starts its turn adjacent
 * to the hell hound takes 5 fire damage", "The relentless harrier's attacks deal 1d6 extra damage to any creature granting
 * combat advantage to it" — are the creature's, never a rider of the summoner's use. They had gone to the rider grammar
 * and landed on the use's (absent) target at once: 1d6 extra damage, a mark, Wisdom-modifier damage, 5 fire damage
 * (Relentless Harrier, Stalwart Defender, Summon Angel of Light, Obedient Servant, Summon Hell Hound and seven more).
 * Read in order: the conjuration's aura sentence (`parseConjurationText`, "starts its turn adjacent to the X") → an aura
 * the creature carries; the monster trait grammar (`summonTraitFrom`) → what the creature has; anything else is reported.
 * A sentence that does not name the creature goes back to the rider grammar as before.
 */
function creatureSentences(rest: string[], label: string, monster: MonsterSetup, ctx: PcPowerCtx, keywords: string[], note: (t: string) => void): string[] {
  const words = label.toLowerCase().split(/[\s-]+/).filter(w => w.length >= 3 && !/^(?:summoned|creature|with|from|your|the|and)$/.test(w));
  if (!words.length) return rest;
  // The creature by name, or by "it" where the sentence measures from it ("enters a square adjacent to it").
  const about = new RegExp(String.raw`\b(?:${words.map(w => w.replace(/[^a-z']/g, '')).join('|')})(?:s|'s|s')?\b|\b(?:adjacent to|within \d+ squares? of) it\b`, 'i');
  const out: string[] = [];
  const passives = (monster.passives ??= {});
  for (const sentence of rest) {
    if (!about.test(sentence)) { out.push(sentence); continue; }
    const text = applyLevelScaling(sentence, ctx.level);
    const cj = parseConjurationText(text, { level: ctx.level, keywords });
    if (cj.aura && cj.rest.length === 0 && cj.notAutomated.length === 0) {
      (passives.auras ??= []).push({ id: `${monster.id}-aura-${(passives.auras?.length ?? 0) + 1}`, label: monster.name, radius: cj.aura.radius, effects: cj.aura.effects, text: sentence });
      continue;
    }
    const tr = summonTraitFrom(monster.name, text);
    // A trait read as a response to the creature's own drop is a death response, which a seat's creature does not make
    // unless it asks nothing of the seat (`summonDropResponseNeedsNoSeat`): reported, not counted as run.
    if (tr.ok && !tr.passives.triggers.some(t => t.when === 'drops')) {
      for (const k of ['auras', 'triggers', 'traits', 'resist', 'vulnerable', 'immune', 'features'] as const) {
        const add = tr.passives[k] as unknown[];
        if (add?.length) (passives as Record<string, unknown[]>)[k] = [...((passives as Record<string, unknown[]>)[k] ?? []), ...add];
      }
      if (tr.modifiers.length) monster.modifiers = [...(monster.modifiers ?? []), ...tr.modifiers];
      continue;
    }
    note(sentence.replace(/\.$/, ''));
  }
  return out;
}

/** Mark riders punish through the class's own defender feature. */
const MARK_FEATURES: Record<string, string> = {
  fighter: 'combatChallenge', paladin: 'divineSanction', warden: 'wardensFury',
  battlemind: 'mindSpike', swordmage: 'aegis',
};

/** 0.8.306: a Requirement line that names another POWER of yours and asks for it to be running — "The power
 *  Form of the Primeval Bear must be active in order to use this power", "The power X must be active",
 *  "while Form of the Primeval Bear is active", "if wild shape is active". Group 1 is the "The power X must
 *  be active" spelling, group 2 the "while/if X is active" one; a trailing " power" is trimmed by the caller
 *  so "the wild shape power is active" names Wild Shape. */
const POWER_MUST_BE_ACTIVE =
  /^(?:the\s+)?(?:power\s+)?(.+?)\s+must\s+be\s+active\b|^(?:while|if)\s+(?:the\s+)?(?:power\s+)?(.+?)\s+is\s+active\b/i;

/**
 * "Requirement: You must be wielding two melee weapons." → the predicate
 * the engine enforces. Anything the closed grammar cannot say becomes a
 * `manual` toggle rather than a silent pass (Session E cluster 14).
 */
/** 0.8.330 (lane pn-wrong-auto-2): the effect kinds that change a roll in a trigger's answer. */
export const ROLL_KINDS = new Set<Effect['kind']>(['rerollAttack', 'rerollSave', 'autoSave', 'rollTwice', 'rerollDamage', 'rerollCheck']);
/** 0.8.330: does this trigger's answer change a roll — a reroll, a second die, a bonus added to it, a save made? */
export function changesRoll(t: TriggerDef): boolean {
  const fx = [...(t.then.effects ?? []), ...(t.then.power ? [...(t.then.power.effect ?? []), ...(t.then.power.hit ?? [])] : [])];
  return t.interruptEffect === 'rerollAttack' || t.then.addToRoll != null || t.then.addToRollDice != null || fx.some(e => ROLL_KINDS.has(e.kind));
}
/** 0.8.330 (lane pn-wrong-auto-2): a noted sentence that is the PRICE or the DRAWBACK of a roll answer — a surge spent or
 *  lost, damage the user takes, a condition on the user, a penalty on its next roll, an action point, the use lost for the
 *  encounter, the user's allies provoking it. Left unread beside a reroll, the reroll is free. */
export const ROLL_DRAWBACK = /\b(?:lose|loses|spend|spends)\s+(?:a|an|one|\d+)\s+(?:healing surges?|action points?)\b|\byou(?: and (?:the|that) (?:target|ally))?\s+(?:each\s+|then\s+)?takes?\s+(?:[a-z0-9]+\s+)?damage\b|\b(?:you are|you're|you become)\s+(?:stunned|dazed|weakened|blinded|immobilized|slowed|restrained|prone|unconscious)\b|\bnext saving throw you make\b[^.]*\bpenalty\b|\bprovoke opportunity attacks from you\b|\byou must make every opportunity attack\b|\bcan(?:'t|not) use [a-z' -]+ again\b|\bspend an action point\b|\byou expend\b/i;

export function requirementPredicate(text: string | null | undefined): Predicate | null {
  const s = (text ?? '').replace(/^\s*requirements?:\s*/i, '').trim();
  if (!s) return null;
  // Twin Strike's ranged alternative does not require an off-hand weapon.
  if (/^(?:you must be )?wielding two melee weapons or a ranged weapon\.?$/i.test(s)) {
    return { kind: 'or', any: [
      { kind: 'and', all: [{ kind: 'attackType', any: ['melee'] }, { kind: 'self.wielding', what: 'offhand' }] },
      { kind: 'attackType', any: ['ranged'] },
    ] };
  }
  const alternatives = weaponAlternativeRequirement(s);
  if (alternatives) return alternatives;
  // 0.8.306: "The power Form of the Primeval Bear must be active in order to use this power." (the druid's
  // Form-of family), and the shorter spellings "while Wild Shape is active" / "if <power> is active". The
  // line used to fall through to the `manual` leaf, which never blocks — Primeval Bear Attack was legal in
  // any beast form, or in none. The predicate names the power; `self.powerActive` judges it against the
  // actor's own stances and fails open for a power it cannot see (see modifiers.ts).
  const activePower = POWER_MUST_BE_ACTIVE.exec(s);
  if (activePower) {
    const named = (activePower[1] ?? activePower[2] ?? '').replace(/\s+power$/i, '').trim();
    if (named) return { kind: 'self.powerActive', power: named };
  }
  // S7 (summon.spiritCompanion): "Your spirit companion must be present." (77 shaman cards), "Your spirit companion
  // must not be present." (Call Spirit Companion) — the predicate grammar's companion rule.
  if (/\b(?:spirit companion|beast companion|animal companion|familiar)\b/i.test(s)) {
    const c = predicateFrom(s.replace(/\.$/, ''));
    if (c) return c;
  }
  let low = s.toLowerCase();
  const all: Predicate[] = [];
  // 0.8.322 (AK1EdVViwhp4QQMohPBR — Bladesong with a khopesh): "You must be wielding a melee weapon in one
  // hand and no weapon or shield in the other hand." The bare `\bshield\b` rule below read the NEGATIVE half as a
  // shield requirement, so the bladesinger was refused for not carrying the very shield the card forbids. The free-hand
  // clause is read first — `handFree`: one weapon, nothing that fills the other hand — and its words come out of the
  // text before the positive rules run; "you must not be using a shield" alone is the shield rule negated.
  const FREE_HAND = /\b(?:and\s+)?(?:no|not|nothing|without)\s+(?:a\s+)?(?:weapons?(?:\s+or\s+(?:a\s+)?shields?)?|shields?(?:\s+or\s+(?:a\s+)?weapons?)?|thing)\s+in\s+(?:your|the)\s+other\s+hand\b|\b(?:your|the)\s+other\s+hand\s+(?:must\s+be\s+|is\s+)?(?:free|empty)\b|\b(?:a|one)\s+(?:free\s+hand|hand\s+(?:must\s+be\s+|is\s+)?free)\b/;
  if (FREE_HAND.test(low)) { all.push({ kind: 'self.wielding', what: 'handFree' }); low = low.replace(FREE_HAND, ' '); }
  const NO_SHIELD = /\b(?:must\s+not\s+be|not|without|no)\s+(?:be\s+)?(?:using|wielding|carrying)?\s*(?:a\s+)?shields?\b/;
  if (NO_SHIELD.test(low)) { all.push({ kind: 'not', p: { kind: 'self.wielding', what: 'shield' } }); low = low.replace(NO_SHIELD, ' '); }
  if (/\b(?:a|one|any)\s+(?:one-handed\s+|melee\s+|light\s+|heavy\s+)?weapon\s+in\s+(?:one|a single|either)\s+hand\b/.test(low)) all.push({ kind: 'self.wielding', what: 'oneHanded' });
  if (/\btwo (?:melee )?weapons\b|\boff-?hand weapon\b|\bweapon in (?:your|each) (?:off-?hand|hand)\b/.test(low)) {
    all.push({ kind: 'self.wielding', what: 'offhand' });
  }
  if (/\bwielding a shield\b|\busing a shield\b|\bshield\b/.test(low)) all.push({ kind: 'self.wielding', what: 'shield' });
  if (/\btwo-?handed weapon\b/.test(low)) all.push({ kind: 'self.wielding', what: 'twoHanded' });
  if (/\blight blade\b/.test(low)) all.push({ kind: 'self.wielding', what: 'lightBlade' });
  if (/\bcrossbow\b/.test(low)) all.push({ kind: 'self.wielding', what: 'crossbow' });
  if (/\b(?:a )?bow\b/.test(low)) all.push({ kind: 'self.wielding', what: 'bow' });
  if (/\byou (?:must be|are) bloodied\b/.test(low)) all.push({ kind: 'self.bloodied' });
  if (/\btarget (?:must be|is) prone\b/.test(low)) all.push({ kind: 'target.has', condition: 'prone' });
  if (/\btarget (?:must be|is) (?:grabbed|grabbing)\b|\bmust be grabbing\b/.test(low)) all.push({ kind: 'target.has', condition: 'grabbed' });
  if (/\btarget (?:must be|is) marked by you\b/.test(low)) all.push({ kind: 'target.markedByMe' });
  if (all.length === 1) return all[0];
  if (all.length > 1) return { kind: 'and', all };
  // S2a: the scope grammar reads the rest ("You must be wearing heavy armor", "You must be adjacent to an ally").
  const scoped = scopePredicate(low.replace(/^you must (?:be |have )?/, '').replace(/^you (?:are|have) /, ''));
  if (scoped) return scoped;
  return { kind: 'manual', label: s };
}

export interface PcPowerCtx {
  level: number;
  abilities: Record<AbilityKey, number>;
  weaponDieExpr?: string | null;
  /** Invigorating keyword: temp hp = Con mod on a hit, only while trained in Endurance. */
  enduranceTrained?: boolean;
  /** The class's key abilities for "Primary ability vs. AC" lines (B1); `keyAbilitiesOf(className)` when absent. */
  primaryAbility?: AbilityKey | null; secondaryAbility?: AbilityKey | null; tertiaryAbility?: AbilityKey | null;
  /** S7 (summon.summon): the implement's enhancement bonus, for a summon's command attacks ("Intelligence vs.
   *  Will" is the summoner's own attack roll — half level, the modifier and the implement's plus). */
  implementEnhancement?: number;
  /** 0.8.318 (round 3): the kind of the ranger's seated beast companion ("bear", "wolf", …) — what a card's " Beast"
   *  line is keyed to. Null/absent = not known here, and such a line is reported whole. */
  beastKind?: string | null;
  /** 0.8.330 (lane pn-wrong-auto-3): the item this card is printed on (`compileItemPower`). Its triggers' "with this
   *  weapon" names that item's weapon (`bindOwnItemWeapon`); absent, the phrase is any weapon attack. */
  ownItem?: string | null;
}

// ── Augments (S4, resource.powerPoints) ───────────────────────────────────

/** "As above, and the target cannot make opportunity attacks…" — the base line PLUS what follows. The
 *  compendium prints the back-reference two ways ("As above", "As unaugmented"); they are one family. */
const AUGMENT_AS_ABOVE_AND = /^as (?:above|unaugmented),?\s+and,?\s+/i;
/** "As above, but you push the target a number of squares equal to your Wisdom modifier." — a SUBSTITUTION:
 *  the clause replaces the base line's effects of the kinds it names, and nothing else. */
const AUGMENT_AS_ABOVE_SUB = /^as (?:above|unaugmented),?\s+(?:but|except)\s+/i;

/**
 * S4 (3b): the compendium splits a tier's ATTACK TYPE across the key and the value — `"Close (Augment 2)":
 * "burst 1"` is the line "Close burst 1", `"Area (Augment 2)": "burst 2 within 10 squares"` is "Area burst
 * 2 within 10 squares". The head words are exactly the ones `parseRangeLine` reads, so the joined line goes
 * through the SAME reader as the base card's `Attack Type` — nothing here parses geometry of its own.
 */
const AUGMENT_RANGE_HEADS: readonly string[] = ['melee', 'ranged', 'close', 'area', 'personal'];

/** A tier's keyword line, in either spelling the compendium prints: a bare list ("Force, Psychic") or the
 *  sentence ("This power gains the Force keyword."). Both ADD to the card's own keywords — an augmented
 *  implement power is still an implement power (PHB3 p.17). */
const AUGMENT_KEYWORD_GAINS = /^(?:this|the) power gains the\s+(.+?)\s+keywords?\.?$/i;

type AugmentLineKey = 'hit' | 'miss' | 'effect';
const AUGMENT_LINE_KEYS: readonly AugmentLineKey[] = ['hit', 'miss', 'effect'];

/**
 * 0.8.330 (Conflicted Emotions, real-play telemetry 2+2): "As above, but the target takes the psychic damage if it ends
 * its next turn adjacent to any creature." — the clause names the base line's damage BY REFERENCE ("the psychic
 * damage", "the damage") and restates the sentence around it with one part changed: here the condition ("adjacent to
 * one of its allies" becomes "adjacent to any creature"); on Matter Dissipation the subject ("any creature that ends its
 * turn within the zone" becomes "any enemy …"). The substitution grammar could not name what such a clause replaces,
 * because the clause alone deals no damage. Read here as that SENTENCE of the base line rewritten: the reference takes
 * the base's own damage words back ("psychic damage equal to your Wisdom modifier") and the rewritten sentence replaces
 * the one base sentence that prints them. Null when no single base sentence (the attack's own damage head aside) prints
 * damage of that type, or when the clause ADDS rather than restates ("the target ALSO takes the damage if it uses a move
 * action" — Insidious Doubt). The caller keeps the result only when it reads whole and compiles to the same kinds of
 * effect as the line it replaces (Luring Steel's "the enemy takes the damage when it hits or misses" restates a trigger
 * head it does not print, and stays loud). 4 tier lines print a reference of this shape; 2 read.
 */
function restatedBaseLine(baseLine: string, clause: string): string | null {
  const ref = /\bthe ((?:[a-z]+ )?(?:and [a-z]+ )?)damage\b(?!\s+rolls?\b)/i.exec(clause);
  if (!ref || /\balso\b|\bin addition\b/i.test(clause)) return null;
  const types = ref[1].trim().toLowerCase();
  if (types && !types.split(/\s+and\s+/).every(t => DAMAGE_TYPES.has(t))) return null;
  const sentences = printedSentences(baseLine);
  const words = new RegExp(String.raw`\b(?:\d+\s+)?${types ? `${types.replace(/\s+/g, '\\s+')}\\s+` : `(?:(?:${[...DAMAGE_TYPES].join('|')})\\s+)?`}damage equal to [^.,;]+?(?=\s+(?:if|when|whenever|until)\b|[.,;]|$)`, 'i');
  const found = sentences.map((s, i) => ({ i, m: words.exec(s) }))
    .filter(x => x.m && !/^\s*(?:\d+\s*\[|\d+d\d+|(?:your\s+)?[a-z]+ modifier\b)/i.test(sentences[x.i]));
  if (found.length !== 1) return null;
  const restated = clause.slice(0, ref.index) + found[0].m![0] + clause.slice(ref.index + ref[0].length);
  const out = [...sentences];
  out[found[0].i] = `${restated.charAt(0).toUpperCase()}${restated.slice(1).replace(/[.;]?\s*$/, '.')}`;
  return out.join(' ');
}

/**
 * A Hit line's own roll the way the sheet renders it (usePowerUsage's damage parser, powerMath's workup):
 * the dice in printed order — the `N[W]` terms as ONE term of the wielded die times N, then the printed dice
 * — and the flat sum of its ability modifiers and printed numbers. A line may lead with dice, a number
 * ("5 + Intelligence modifier damage") or the modifier alone ("Charisma modifier psychic damage", the heroic
 * psionic at-wills whose dice arrive with an augment). Null when the line does not LEAD with its roll ("If the
 * target is bloodied, it takes …" is a condition, not a replacement), when a weapon term names a hand (the
 * off-hand's die is not the sheet's), or when a [W] has no die to expand.
 */
function sheetRollOf(line: string | null | undefined, ctx: PcPowerCtx): { dice: string[]; flat: number; weapon: boolean } | null {
  const text = applyLevelScaling(restoreDamageWord(line), ctx.level);
  if (!new RegExp(String.raw`^\s*(?:\d+\s*\[\s*W\s*\]|\d+d\d+|\d+\s*\+|(?:your\s+)?(?:${ABILITY_ALT})\b)`, 'i').test(text)) return null;
  const d = parseDamageLine(text);
  if (!d || d.wTerms.some(t => t.hand)) return null;
  if (d.wCount == null && !d.flatDice && !d.abilityHead && !/^\s*\d+\s*\+/.test(text)) return null;
  // "1[W] modifier damage" (Trailblazing Assault's augment 2 as the compendium prints it) names no ability: a
  // misprint, not a roll without one.
  if (d.abilities.length === 0 && /\bmodifier\b/i.test(text.split(/\bdamage\b/i)[0] ?? '')) return null;
  const dice: string[] = [];
  if (d.wCount != null) {
    const die = /^(\d*)d(\d+)$/i.exec((ctx.weaponDieExpr ?? '').trim());
    if (!die) return null;
    dice.push(`${d.wCount * parseInt(die[1] || '1', 10)}d${die[2]}`);
  }
  if (d.flatDice) dice.push(d.flatDice.toLowerCase());
  dice.push(...d.extraDice);
  const groups = d.abilityGroups.length > 0 ? d.abilityGroups : d.abilities.map(a => [a]);
  const flat = groups.reduce((s, g) => s + Math.max(...g.map(a => mod(ctx.abilities[a as AbilityKey] ?? 10))), 0) + d.flatBonus;
  return { dice, flat, weapon: d.wCount != null };
}

/**
 * S4 (resource.powerPoints), 0.8.330: an augment tier's replacement Hit line against the sheet's number for
 * the base line. The sheet's number is `<base dice> + <base flat> + <what the sheet adds>` (enhancement, feat
 * and item damage); the tier rolls `<tier dice>` with the same addition and its own flat terms. Returns the
 * tier's expression (`expr: null` when the tier's Hit deals no damage of its own — Ghost in the Steel's "The
 * target hits itself"), the sheet's own string when the roll does not change, or null when the reading cannot
 * vouch for it:
 *   - the sheet's dice are not the base line's dice as read here (another weapon, dice this reading misses);
 *   - either line does not lead with its roll, or rolls a hand-marked weapon term;
 *   - the tier rolls [W] on a power without the Weapon keyword (an implement power's sheet number never
 *     named a weapon die; on a weapon power the compiler's die is the sheet's — heroSetup passes the one die);
 *   - the damage TYPE changes, or the tier gains a keyword a sheet addition can be scoped to (a damage type,
 *     Weapon, Implement — Astral Fire's "+1 with fire powers"); Zone or Teleportation cannot move the number.
 * Either-or ability groups pick the higher modifier on both lines, so an unchanged group cancels out whatever
 * the sheet picked.
 */
function rebaseSheetDamage(
  stamped: string, baseHit: string | null | undefined, tierHit: string,
  ctx: PcPowerCtx, baseKeywords: string[], tierKeywords: string[],
): { expr: string | null } | null {
  const tierText = applyLevelScaling(restoreDamageWord(tierHit), ctx.level);
  if (!parseDamageLine(tierText) && !/\bdamage\b/i.test(tierText)) return { expr: null };
  const s = stamped.replace(/\s+/g, '');
  // The sheet writes `<dice>+<dice>…±<n>…`, or the bare number when the line rolls no die.
  if (!/^(?:(?:\d+d\d+)(?:\+\d+d\d+)*(?:[+-]\d+)*|-?\d+)$/i.test(s)) return null;
  const sheetDice = (s.match(/\d+d\d+/gi) ?? []).map(x => x.toLowerCase());
  const tail = sheetDice.length ? s.slice(s.search(/(?:[+-]\d+(?!d))*$/i)) : (/^-/.test(s) ? s : `+${s}`);
  const base = sheetRollOf(baseHit, ctx), tier = sheetRollOf(tierHit, ctx);
  if (!base || !tier) return null;
  if (sheetDice.join('+') !== base.dice.join('+')) return null;
  if (base.dice.join('+') === tier.dice.join('+') && base.flat === tier.flat) return { expr: stamped };
  const lower = (ks: string[]) => ks.map(k => k.toLowerCase());
  if (tier.weapon && !base.weapon && !lower(baseKeywords).includes('weapon')) return null;
  // 0.8.330 (lane pn-wrong-auto-3): the types the two lines PRINT — the keyword fallback depends on what else each line says
  // ("The target takes psychic damage …" after the base roll, Conflicted Emotions), and the keyword sets are compared below.
  if (damageTypesFor(baseHit ?? null, []).join() !== damageTypesFor(tierHit, []).join()) return null;
  if (lower(tierKeywords).some(k => !lower(baseKeywords).includes(k) && (DAMAGE_TYPES.has(k) || k === 'weapon' || k === 'implement'))) return null;
  const dice = tier.dice.join('+');
  // An unchanged flat part keeps the sheet's own spelling; a changed one is written as its new total.
  const total = (tail.match(/[+-]\d+/g) ?? []).reduce((sum, t) => sum + parseInt(t, 10), 0) + tier.flat - base.flat;
  if (!dice) return { expr: String(Math.max(0, total)) };
  if (tier.flat === base.flat && sheetDice.length) return { expr: `${dice}${tail}` };
  return { expr: `${dice}${total > 0 ? `+${total}` : total < 0 ? `${total}` : ''}` };
}

/**
 * One augment tier (S4, resource.powerPoints — 253 powers print an `Augment` field; 637 tier lines). The
 * tier's fields REPLACE the base power's, so the tier is compiled as the same card with those lines
 * swapped in and the difference kept: a psion's Mind Thrust at 2 points is Mind Thrust with a different
 * Hit line, not a second card.
 *
 * Two phrase families join the tier to the base ("As above" and "As unaugmented" are one spelling):
 *   "As above, and X"   the base line's own text with X appended — the printed spelling, so one grammar
 *                       reads both halves and the attack still delivers the base damage.
 *   "As above, but X"   a substitution: X's effects replace the base line's effects OF THE SAME KIND
 *                       (Force Punch's augmented push replaces the printed push). When the grammar cannot
 *                       name what changed — X reads as a kind the base line never had, or does not read
 *                       at all — the tier keeps the base line and says so (fail loud).
 *
 * A tier key the compiler does not recognise is NEVER dropped: the tier says the key and its value and the
 * card fails loud, rather than resolving with the base card's line as if the tier had printed nothing.
 */
function compileAugmentTier(
  p: PcPowerInput, ctx: PcPowerCtx, base: PowerDef, tier: { cost: number; fields: Record<string, string> },
  /** 0.8.330: false = read "As above, but …" as a substitution only (the restatement did not hold). */
  restate = true,
): PowerAugment {
  const notes: string[] = [];
  const sub: Partial<PcPowerInput> = {};
  const text: NonNullable<PowerAugment['text']> = {};
  const printed = new Set<string>();
  const substitute = new Set<AugmentLineKey>();
  const restatedKeys = new Set<AugmentLineKey>();
  let specialRaw = '';
  let replacesHitDamage = false;
  const baseLines: Record<AugmentLineKey, string | null | undefined> = { hit: p.hitLine, miss: p.missLine, effect: p.effectLine };

  for (const [key, value] of Object.entries(tier.fields)) {
    const k = key.trim().toLowerCase();
    const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!raw) continue;
    if (k === 'hit' || k === 'miss' || k === 'effect') {
      const baseLine = (baseLines[k] ?? '').trim();
      const and = AUGMENT_AS_ABOVE_AND.exec(raw);
      const but = AUGMENT_AS_ABOVE_SUB.exec(raw);
      if ((and || but) && !baseLine) { notes.push(`augment ${tier.cost}: "${raw}" continues a ${k} line the card does not print`); continue; }
      // 0.8.330: "As above, but the target takes the psychic damage if …" restates a base sentence (`restatedBaseLine`).
      const restated = but && restate ? restatedBaseLine(baseLine, raw.slice(but[0].length)) : null;
      const line = and ? `${baseLine.replace(/[.;]\s*$/, '')}, and ${raw.slice(and[0].length)}`
        : restated ?? (but ? raw.slice(but[0].length) : raw);
      if (restated) restatedKeys.add(k);
      else if (but) substitute.add(k);
      if (k === 'hit') replacesHitDamage = !and && (!but || /\bdamage\b/i.test(line));
      if (k === 'hit') sub.hitLine = line; else if (k === 'miss') sub.missLine = line; else sub.effectLine = line;
      text[k] = raw;
      printed.add(k);
      continue;
    }
    if (k === 'target' || k === 'primary target') { sub.target = raw; text.target = raw; printed.add('targets'); continue; }
    // The whole line under one key ("Attack Type": "Close burst 1"), or the compendium's split across the
    // key and the value ("Close": "burst 1") — the same range line either way.
    if (k === 'attack type' || AUGMENT_RANGE_HEADS.includes(k)) {
      const line = k === 'attack type' ? raw : `${key.trim()} ${raw}`;
      sub.rangeLine = line; sub.attackType = line; text.range = line; printed.add('area');
      continue;
    }
    // A Special line on the tier gets the base card's own Special readers (the usage sentences, the
    // basic/charge/sustain words); what it MOVES that a tier cannot carry is said below.
    if (k === 'special') { sub.specialLine = raw; specialRaw = raw; printed.add('special'); continue; }
    if (k === 'keyword' || k === 'keywords') {
      const gains = AUGMENT_KEYWORD_GAINS.exec(raw);
      const added = (gains ? gains[1] : raw).split(/,\s*|\s+and\s+/).map(s => s.trim()).filter(Boolean);
      sub.keywords = [...p.keywords, ...added];
      printed.add('keywords');
      continue;
    }
    if (k === 'attack' || k === 'primary attack') { sub.attackLine = raw; text.attack = raw; printed.add('attack'); continue; }
    // 0.8.351 (O-GRAMMAR-C item 6 — Summon Thought Servant: "Effect (Augment 1): As above, and you can give the thought servant
    // the following additional command." + "Opportunity Action (Augment 1): Triggered when a dying ally adjacent to the servant
    // starts its turn; …"): a summon's command printed on the TIER is the augmented use's — the tier's summon carries it beside
    // the card's own commands (`compileSummonCommands`), and the unaugmented use never does. It had been dropped in silence.
    if (commandActionOf(key) != null) {
      (sub.commandLines ??= [...(p.commandLines ?? [])]).push({ action: key.trim(), text: raw });
      printed.add('effect');
      continue;
    }
    notes.push(`augment ${tier.cost}: "${key}" not understood: ${raw}`);
  }

  // An explicit replacement Hit must not inherit the base sheet's dice count. The sheet's number is the base
  // line's own roll plus what the sheet adds on top (enhancement, feat and item damage), so the tier gets its
  // OWN roll plus that same addition. The base roll is read here the way the sheet reads it — [W] with the
  // wielded die, the printed dice, the ability modifiers — and must come out as the sheet's dice exactly
  // before anything is carried over (0.8.330: psionic augments on weapon powers, 23% of the delve's
  // hand-needing lines — every Ardent and Battlemind tier read as "cannot be rebased", and a 2[W] tier
  // rolled the base 1[W]). What this reading cannot vouch for stays loud.
  if (replacesHitDamage && p.computedDamageExpression && sub.hitLine) {
    const rebased = rebaseSheetDamage(p.computedDamageExpression, p.hitLine, sub.hitLine, ctx, p.keywords, sub.keywords ?? p.keywords);
    if (rebased === null) notes.push(`augment ${tier.cost}: replacement sheet damage cannot be safely rebased from the base expression`);
    else sub.computedDamageExpression = rebased.expr;
  }

  const compiled = compilePcPower({
    ...p, ...sub, augmentLines: undefined,
    id: `${p.id}-augment-${tier.cost}`, name: `${p.name} (Augment ${tier.cost})`,
  }, ctx);
  // Only what the TIER could not express is the tier's note; the base card's own notes are already reported.
  const fresh = compiled.notAutomated.filter(n => !(base.notAutomated ?? []).includes(n));
  notes.push(...fresh.map(n => `augment ${tier.cost}: ${n}`));

  const out: PowerAugment = { cost: tier.cost };
  for (const k of AUGMENT_LINE_KEYS) {
    if (!printed.has(k)) continue;
    const next = compiled.def[k] ?? [];
    // 0.8.330: a restated sentence is the base line with that sentence rewritten — kept whole only when it reads whole
    // and yields the same kinds of effect as the line it replaces (the changed part is a condition, a subject or a
    // filter of the same effect, never a new one).
    if (restatedKeys.has(k)) {
      const kinds = (list: Effect[]) => list.map(e => e.kind).sort().join();
      if (fresh.length > 0 || kinds(next) !== kinds(base[k] ?? [])) return compileAugmentTier(p, ctx, base, tier, false);
      out[k] = next;
      continue;
    }
    if (substitute.has(k)) {
      const baseKinds = new Set((base[k] ?? []).map(e => e.kind));
      if (next.length === 0 || fresh.length > 0 || !next.every(e => baseKinds.has(e.kind))) {
        notes.push(`augment ${tier.cost}: "${text[k]}" — the grammar cannot name what it replaces`);
        continue;
      }
      out[k] = [...(base[k] ?? []).filter(e => !next.some(n => n.kind === e.kind)), ...next];
      continue;
    }
    out[k] = next;
  }
  if (printed.has('targets')) out.targets = compiled.def.targets;
  if (printed.has('area')) out.area = compiled.def.area;
  if (printed.has('keywords')) out.keywords = compiled.def.keywords;
  // The attack's KIND is read off the area (`attackKindOf`), so a tier that moves the delivery moves the
  // attack with it: a melee card augmented to a close blast makes a CLOSE attack, not a melee one.
  if ((printed.has('attack') || printed.has('area')) && compiled.def.attack
    && JSON.stringify(compiled.def.attack) !== JSON.stringify(base.attack)) out.attack = compiled.def.attack;
  // `PowerAugment` carries lines, geometry, keywords and the attack — never a usage — so a Special line
  // that moves the card's usage, its basic/charge status or its sustain says so instead of resolving with
  // the base card's quietly.
  if (printed.has('special')) {
    const moved = ([
      ['usage', JSON.stringify(base.usage), JSON.stringify(compiled.def.usage)],
      ['basic-attack status', base.basic, compiled.def.basic],
      // 0.8.295: a tier Special that lets the card stand in for a basic attack (Ego Crush's augment 1) is a flag the
      // tier cannot carry either.
      ['basic-attack stand-in', JSON.stringify(base.basicSubstitute ?? null), JSON.stringify(compiled.def.basicSubstitute ?? null)],
      ['charge status', base.chargeable, compiled.def.chargeable],
      ['sustain', base.sustain, compiled.def.sustain],
      ['once-per-round limit', base.oncePerRound, compiled.def.oncePerRound],
      ['once-per-turn limit', base.oncePerTurn, compiled.def.oncePerTurn],
    ] as const).filter(([, a, b]) => a !== b).map(([what]) => what)
      // 0.8.330: a stand-in the tier ADDS rides the tier ("When making an opportunity attack, you can use this power
      // in place of a melee basic attack" — Twisted Eye, Ego Crush, Cage of Cowardice at 1 or 2 points); the OA
      // window offers the card at that tier. One that changes or drops the card's own stand-in is still said.
      .filter(what => {
        if (what !== 'basic-attack stand-in' || base.basicSubstitute || !compiled.def.basicSubstitute) return true;
        out.basicSubstitute = compiled.def.basicSubstitute;
        return false;
      });
    if (moved.length > 0) notes.push(`augment ${tier.cost}: "${specialRaw}" moves the power's ${moved.join(' and ')}, which an augment tier does not carry`);
  }
  if (Object.keys(text).length > 0) out.text = text;
  if (notes.length > 0) out.notAutomated = notes;
  return out;
}

/**
 * 0.8.330 (Battlemind aspects — real-play telemetry 5+1+1 on Aspect of Living Stone, Elevated Harmony and
 * Disembodiment): "While in this aspect, you can use the following augmentation with your battlemind at-will attack
 * powers that are augmentable. This augmentation is in addition to the effects that an at-will power might have; this
 * augmentation doesn't supersede them." The compendium prints the augmentation as the card's own "Effect (Augment 1)"
 * key, and the compiler read it as a tier OF THE DAILY: the seat was offered the daily at 1 power point, whose tier
 * Effect then REPLACED the daily's (the aspect was never entered) and the at-wills gained nothing. The sentence is a
 * grant: the "(Augment N)" keys become the stance's `grantAugments` (`GrantedAugment`). Read by its shape — 15
 * cards print it, every one "battlemind at-will attack powers" (the compendium also spells it "atwill").
 */
const GRANTED_AUGMENTATION = /\byou can use the following augmentation with your\s+(?:([a-z]+)\s+)?at-?\s?will attack powers that are augmentable\b/i;
/** "This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn't
 *  supersede them." — what `GrantedAugment` does (added to the at-will's lines, never replacing them). */
const GRANTED_AUGMENTATION_ADDS = /^this augmentation is in addition to the effects that an at-?\s?will power might have\b/i;
/** The augmentation's one-creature pick: "(In addition,) choose a single creature hit by the at-will attack",
 *  "one creature hit by the attack takes …", "one creature you hit with the at-will power is …" (the at-will's name
 *  for itself is rewritten to "the attack" first). */
const GRANTED_ONE_HIT = /^(?:in addition,?\s*)?(?:choose\s+)?(?:a single|one) creature (?:hit by the attack|you hit with the attack)\b\s*(.*)$/i;

/** 0.8.330: lift the grant sentence off the Effect line (keeping a rider printed beside it — "While in this aspect,
 *  you gain resist 5 cold and you can use the following augmentation …") and take the tiers as the grant's. */
function readGrantedAugmentation(p: PcPowerInput): { input: PcPowerInput; tiers: Array<{ cost: number; fields: Record<string, string> }>; className: string | null; printedEffect: string } | null {
  const line = p.effectLine ?? '';
  const m = GRANTED_AUGMENTATION.exec(line);
  if (!m || !p.augmentLines?.length) return null;
  const kept: string[] = [];
  for (const s of printedSentences(line)) {
    if (GRANTED_AUGMENTATION_ADDS.test(s)) continue;
    const g = GRANTED_AUGMENTATION.exec(s);
    if (!g) { kept.push(s); continue; }
    const head = s.slice(0, g.index).replace(/,?\s*and\s*$/i, '').trim();
    if (/\byou\b/i.test(head.replace(/^while in this [a-z]+,?\s*/i, ''))) kept.push(`${head}.`);
  }
  return { input: { ...p, effectLine: kept.join(' ') || null, augmentLines: undefined }, tiers: p.augmentLines, className: m[1]?.toLowerCase() ?? null, printedEffect: line };
}

/**
 * 0.8.330: one granted augmentation (`GrantedAugment`). Its Effect text names the at-will by role ("the at-will
 * attack", "the at-will power"), rewritten to "the attack" — the attack of the card it rides. Its one-creature pick
 * ("choose a single creature hit by the at-will attack. That creature takes extra damage equal to your Wisdom
 * modifier") is read as a Hit rider on "the target" (`hitOne`: that creature IS the target of a one-target at-will);
 * the rest is read as an Effect line added to the at-will's. Both are read by the same grammar as any card, on a
 * card that carries none of the granting daily's own damage keywords (the daily's Psychic keyword does not type the
 * aspect's "extra damage"). A pick the grammar cannot follow ("…, and choose a melee basic attack of that
 * creature") and whatever the lines leave unread stay loud; an Effect that would enter or end a form of its own
 * (Aspect of the Infinite Storm's tempestuous storm) is not half-applied — the whole text is reported instead.
 */
function compileGrantedAugment(p: PcPowerInput, ctx: PcPowerCtx, tier: { cost: number; fields: Record<string, string> }, className: string | null): GrantedAugment {
  const notes: string[] = [];
  const out: GrantedAugment = { cost: tier.cost, from: p.name, ...(className ? { className } : {}) };
  let effectText = '';
  for (const [key, value] of Object.entries(tier.fields)) {
    const k = key.trim().toLowerCase();
    const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!raw) continue;
    if (k === 'effect') { effectText = raw; continue; }
    if (k === 'keyword' || k === 'keywords') {
      const gains = AUGMENT_KEYWORD_GAINS.exec(raw);
      out.keywords = (gains ? gains[1] : raw).split(/,\s*|\s+and\s+/).map(s => s.trim()).filter(Boolean);
      continue;
    }
    notes.push(`augment ${tier.cost}: "${key}" not understood: ${raw}`);
  }
  if (effectText) {
    out.text = effectText;
    // One unit per sentence: `read` is what the grammar gets (the at-will named "the attack", the picked creature
    // named "the target"), `printed` what a note says. The rewrite changes no sentence boundary.
    const printed = printedSentences(effectText);
    const units: Array<{ printed: string; read: string; hit: boolean }> = [];
    let pick: 'none' | 'open' | 'lost' = 'none';
    let pickWords = '';
    const reads = printedSentences(effectText.replace(/\bthe at-?\s?will (?:attack|power)\b/gi, 'the attack'));
    for (let i = 0; i < reads.length; i++) {
      const s = reads[i], words = printed[i] ?? s;
      const one = GRANTED_ONE_HIT.exec(s);
      if (one) {
        const tail = one[1].trim();
        if (!tail || tail === '.') { pick = 'open'; pickWords = words; continue; }
        if (/^(?:takes|is|moves|falls|gains|grants)\b/i.test(tail)) { units.push({ printed: words, read: `The target ${tail}`, hit: true }); pick = 'none'; continue; }
        notes.push(`augment ${tier.cost}: ${words.replace(/[.]+$/, '')}`); pick = 'lost'; continue;
      }
      if (pick !== 'none' && /^(?:that|the) creature\b/i.test(s)) {
        if (pick === 'open') units.push({ printed: `${pickWords} ${words}`, read: s.replace(/^(?:that|the) creature\b/i, 'The target'), hit: true });
        else notes.push(`augment ${tier.cost}: ${words.replace(/[.]+$/, '')}`);
        pick = pick === 'open' ? 'none' : pick;
        continue;
      }
      if (pick === 'open') notes.push(`augment ${tier.cost}: ${pickWords.replace(/[.]+$/, '')}`);
      pick = 'none';
      units.push({ printed: words, read: s, hit: false });
    }
    if (pick === 'open') notes.push(`augment ${tier.cost}: ${pickWords.replace(/[.]+$/, '')}`);
    const synth = (hitLine: string | null, effectLine: string | null) => compilePcPower({
      ...p, hitLine, missLine: null, effectLine, specialLine: null, triggerLine: null, sustainLine: null, requirementLine: null,
      secondaryAttackLine: null, secondaryHitLine: null, secondaryMissLine: null, secondaryEffectLine: null, tertiaryAttackLine: null, tertiaryHitLine: null,
      eachFailedSaveLine: null, weaponLine: null, commandLines: undefined,
      usage: 'At-Will', target: 'One creature', keywords: ['Augmentable', 'Psionic', ...(out.keywords ?? [])],
      computedDamageExpression: null, augmentLines: undefined,
      id: `${p.id}-grant-${tier.cost}`, name: `${p.name} (Augment ${tier.cost})`,
    }, ctx);
    const effectUnits = units.filter(u => !u.hit);
    const formChange = effectUnits.length > 0
      && synth(null, effectUnits.map(u => u.read).join(' ')).def.effect.some(e => e.kind === 'stance' || (e.kind === 'endEffects' && e.which === 'stance'));
    const hitOne: Effect[] = [], effect: Effect[] = [];
    // Sentence by sentence: one the grammar reads only in part is reported whole and applies nothing, and so does
    // one that continues it ("When you hit with the at-will attack, you slide one enemy marked by you 1 square. That
    // enemy then takes thunder damage …" — Aspect of the Raging Tempest: read alone, the second sentence dealt the
    // thunder damage to the at-will's target).
    let lost = false;
    for (const u of units) {
      if (!u.hit && formChange) { notes.push(`augment ${tier.cost}: ${u.printed.replace(/[.]+$/, '')}`); continue; }
      const c = u.hit ? synth(u.read, null) : synth(null, u.read);
      lost = c.notAutomated.length > 0 || (lost && /^(?:that|this|those|these)\b|^the (?:enemy|creature|ally)\b/i.test(u.read));
      if (lost) { notes.push(`augment ${tier.cost}: ${u.printed.replace(/[.]+$/, '')}`); continue; }
      if (u.hit) hitOne.push(...c.def.hit); else effect.push(...c.def.effect);
    }
    if (hitOne.length) out.hitOne = hitOne;
    if (effect.length) out.effect = effect;
  }
  if (notes.length) out.notAutomated = notes;
  return out;
}

// ── The compiler ──────────────────────────────────────────────────────────

/** 0.8.306: the sentence of an Effect line that HANDS OVER the indented stage. */
const STAGE_HANDOFF = /\b(?:following|secondary|tertiary)\s+(?:melee\s+|ranged\s+|close\s+|area\s+|weapon\s+|basic\s+)?attack\b|\bmakes?\s+an\s+attack\b|\bsubject\s+to\s+(?:the\s+following|an|this)\s+attack\b/i;
/** 0.8.306: somebody OTHER than the user makes it — a conjuration, a summon, a zone or another creature, named
 *  in the third person ("the ball makes the following attack", "each one makes the following melee attack",
 *  "the triggering enemy makes the attack roll"), or the printed passive ("is subject to the following attack").
 *  Every card the user makes the stage with says "make", never "makes". */
const STAGE_OTHER_MAKER = /\bmakes\s+(?:the|an?|its|this)\s+(?:following\s+|secondary\s+|tertiary\s+)?(?:melee\s+|ranged\s+|close\s+|area\s+|weapon\s+|basic\s+)?attack(?:\s+roll)?\b|\b(?:is|are)\s+subject\s+to\s+(?:the\s+following\s+|an?\s+|this\s+)?(?:melee\s+|ranged\s+|close\s+|area\s+)?(?:secondary\s+|tertiary\s+)?attack\b/i;
/** 0.8.306: the stage is a later action of its own ("As a standard action, you can make a melee 1 attack from
 *  the elemental's square" — Elemental Justice; "you can repeat the attack as a standard action" — Wind Blade),
 *  so it is not made when the card is used. */
const STAGE_OWN_ACTION = /\bas an?\s+(?:standard|move|minor|free|immediate)\s+(?:action|interrupt|reaction)\b|\bas an opportunity attack\b/i;
/** 0.8.306: the stage prints an AREA of its own that the card's range line does not have — "Make an attack that
 *  is a close burst 1 centered on the primary target" (Granite Armor), "you make a secondary attack that is a
 *  close burst 1" (Mithral Tornado). Promoting it would aim the stage's target line ("Each enemy in burst") at
 *  the card's own melee reach, so the stage is reported until the grammar can carry a second area. */
const STAGE_OWN_AREA = /\battack,?\s+(?:that|which)\s+is\s+an?\s+(?:close|area)\s+(?:burst|blast)\b/i;
/** 0.8.306: the stage is timed AFTER the movement the same line describes ("At the end of the move, make the
 *  following attack" — Salamander Charge; "After the shift, make the following attack" — Whirling Mantis Step). */
const STAGE_AFTER_THE_MOVE = /\b(?:at the end of|after)\s+(?:the|this|that)\s+(?:move|movement|shift|charge)\b/i;
/** 0.8.306: a sentence whose subject walks or shifts ("You move up to your speed", "You shift your speed"). */
const SELF_MOVE_SENTENCE = /^you\s+(?:can\s+)?(?:move|shift|fly|walk|run)\b/i;
/** 0.8.306: the hand-off CLAUSE inside its sentence — everything from "(and/then) (you can) make/use …" on. What
 *  stands before it is an effect of its own ("You pull the target to a square adjacent to you AND THEN MAKE THE
 *  FOLLOWING ATTACK against it" — Knightly Intercession; "You shift your speed AND MAKE THE FOLLOWING ATTACK
 *  once against each enemy…" — Phoenix Dance) and must survive. */
const HANDOFF_CLAUSE = /[,;]?\s*(?:and\s+)?(?:then\s+)?(?:you\s+(?:can\s+|may\s+|then\s+)?)?(?:make|use)s?\s+(?:a|an|the)\s+[^;]*$/i;
/** 0.8.306: a head that is only WHEN the stage happens, with no effect of its own — dropped with the clause. */
const HANDOFF_LEAD_ONLY = /^(?:(?:at|after|before|during|upon|when|as|then|also)\b[^,]*|you(?:\s+then)?)$/i;
/** 0.8.306: what the hand-off clause said BEYOND naming the stage — "against one, two, or three creatures during
 *  this movement", "once against each enemy you move adjacent to during the shift". The engine makes the stage
 *  once against its printed target line, so anything more than a restatement of the target is reported. */
const HANDOFF_RESIDUE = /^[,;]?\s*(?:and\s+)?(?:then\s+)?(?:you\s+(?:can\s+|may\s+|then\s+)?)?(?:make|use)s?\s+(?:a|an|the)\s+(?:(?:following|secondary|tertiary|melee|ranged|close|area|weapon|basic)\s+)*attack\b/i;
/** 0.8.306: the stand-in wrap ("You charge and make the following attack IN PLACE OF A MELEE BASIC ATTACK" —
 *  Terrible Charge, Charge of the Conqueror, Sly Charge) is read whole by `readBasicSubstitute` and the charge
 *  reader, so its sentence is left exactly where it was. */
const HANDOFF_IN_PLACE_OF = /\bin place of an?\b/i;

/** 0.8.330 (Hypnotism): the head of a printed menu — "Choose one of the following effects:", "Choose one of the
 *  following.", "Additionally, choose one of the following effects." — at the start of the line or of a sentence. A
 *  choice handed to someone else ("Any ally in the zone can choose one of the following effects") or under a condition
 *  ("If that attack hits its target, choose one of the following effects") is not this head. */
const CHOICE_MENU_HEAD = guarded(/\s*(?:(?:then|additionally|in addition|also),?\s+)?(?:you\s+)?choose one of the following(?:\s+(?:effects?|benefits?|options?))?\s*[:.]/i, either(atStart, behind(/[.!:]\s{0,3}$/i, 4)));
/** 0.8.330: a menu item's bullet — the list glyph after a line break or (the line's breaks are already folded to
 *  spaces by `applyLevelScaling`) after the end of the head or of the item before it: "\r• ", "\r\t♦", "\r* ", "\r? "
 *  where the export mangled the glyph, "\r  -You …".
 *  0.8.351 (O-OPS-B, Safari 16.0–16.3): was `\s*(?:[\r\n]+|(?<=[.:!]))\s*(?:glyph)\s*`. Its lookbehind can only hold
 *  where the leading `\s*` took nothing, so it is the second alternative here: the glyph right after a stop. */
const CHOICE_MENU_BULLET = new LookbehindFree([
  [/\s*[\r\n]+\s*(?:[*•♦·•♦▪●]|-(?=[A-Z])|\?(?=\s*[A-Z]))\s*/],
  [/\s*(?:[*•♦·•♦▪●]|-(?=[A-Z])|\?(?=\s*[A-Z]))\s*/, afterChar(/[.:!]/)],
]);
const CHOICE_MENU_BULLET_AT_START = /^\s*(?:[*•♦·•♦▪●]|-(?=[A-Z])|\?(?=\s*[A-Z]))/;
/** "If <condition>, this damage is maximized." at the start of the line or of a sentence (0.8.351: was
 *  `/(?:^|(?<=[.;]\s))If …/i`; the lookbehind is a test now, for Safari 16.0–16.3). */
const MAXIMIZED_IF = guarded(/If ([^,.;]+), (?:this|that|the extra|the) damage is maximized\.?/i, either(atStart, behind(/[.;]\s$/i, 2)));

/** 0.8.330 (Acid Surge): "You make the attack against each creature (enemy) whose space you enter." */
const ENTERED_SPACES_ATTACK = /\byou\s+(?:can\s+)?make\s+(?:the|this|your)\s+attack\s+against\s+each\s+(creature|enemy)\s+whose\s+(?:space|square)s?\s+you\s+(?:enter|move\s+into|pass\s+through)\b/i;
/** 0.8.330: "…through squares occupied by enemies", "…through enemies' spaces" — a move's leave to cross enemies. */
const THROUGH_ENEMY_SQUARES = /\bthrough\s+(?:squares|spaces)\s+occupied\s+by\s+enemies\b|\bthrough\s+enem(?:y|ies)'?s?\s+(?:squares|spaces)\b/i;
/** 0.8.330: "You must end your movement in an unoccupied square" — any move's own rule (`canOccupy`). */
const END_UNOCCUPIED = /^you must end (?:your|the|this) (?:movement|move|shift) in an unoccupied (?:square|space)\.?$/i;

/** The sentences of a printed line; the compendium's `\r\t` breaks are ordinary sentence gaps. */
function printedSentences(line: string): string[] {
  return line.replace(/[\r\n\t]+/g, ' ').split(SPLIT_AFTER_DOT_BANG).map(s => s.trim()).filter(Boolean);
}

/**
 * S8a (attack.secondaryProse): a card whose ONLY attack is printed as a stage — "You charge and make the following
 * attack in place of a melee basic attack" with the Attack, Hit and Target lines under the indented keys (Terrible
 * Charge, Charge of the Conqueror, Avenging Charge, Brutal Fury) — has that stage as its primary attack. Before S8a the
 * indented lines were never read and the card compiled with no attack at all, counted automated. A lone stage the
 * Effect line does not hand to the actor ("any enemy that starts its turn within the zone is subject to an attack" —
 * Clockwork Soldiers, Unruly Cyclone) is the zone's attack; it is reported, not promoted and not silently attached.
 *
 * 0.8.306 (Salamander Charge): WHO makes it is read from the hand-off sentence itself instead of from
 * a list of the spellings "you make" takes. Every card whose conjuration, summon, zone or triggering creature makes
 * the stage says so in the third person ("the ball makes the following attack", "each one makes the following melee
 * attack") or prints the passive ("is subject to the following attack"); every card the USER makes it with says
 * "make" ("At the end of the move, make the following attack", "You then make the following melee attack", "you can
 * make the following attack three times"). Sixteen more cards are promoted by that reading, and a stage the sentence
 * prices as a later action of its own is still left alone. The hand-off sentence is structure, not an effect, so it
 * is dropped from the Effect line rather than left to be reported; when it times the attack after the line's own
 * movement, that movement becomes the S5 "Before the attack, …" move so the walk happens first and the target is
 * judged from the square it ends in.
 */
function promoteLoneStage(p: PcPowerInput, note: (t: string) => void): PcPowerInput {
  if (p.attackLine || p.hitLine || p.missLine || !p.secondaryAttackLine) return p;
  if (!/\bvs\.?\s+(?:AC|Fortitude|Reflex|Will)\b/i.test(p.secondaryAttackLine)) return p;
  const effect = p.effectLine ?? '';
  const sentences = printedSentences(effect);
  const handOff = [...sentences].reverse().find(s => STAGE_HANDOFF.test(s)) ?? null;
  if (!handOff || STAGE_OTHER_MAKER.test(handOff) || STAGE_OWN_ACTION.test(handOff) || STAGE_OWN_AREA.test(handOff)) {
    if (handOff && STAGE_OTHER_MAKER.test(handOff)) {
      note(`the following attack (${p.secondaryAttackLine.trim()}) is made by the zone or the creature the Effect line names, not by you — not compiled`);
    } else if (handOff && STAGE_OWN_ACTION.test(handOff)) {
      note(`the following attack (${p.secondaryAttackLine.trim()}) is its own action, not part of using this power — not compiled`);
    } else if (handOff) {
      note(`the following attack (${p.secondaryAttackLine.trim()}) has an area of its own that this card's range line does not carry — not compiled`);
    }
    return p;
  }
  const defMatch = /\bvs\.?\s+(AC|Fortitude|Reflex|Will)\b/i.exec(p.secondaryAttackLine);
  const afterTheMove = STAGE_AFTER_THE_MOVE.test(handOff);
  // The hand-off is structure, already read; only its clause goes, and what stood before it stays.
  const clause = HANDOFF_IN_PLACE_OF.test(handOff) ? null : HANDOFF_CLAUSE.exec(handOff);
  const head = clause ? handOff.slice(0, clause.index).trim().replace(/[\s,;]+$/, '') : '';
  if (clause) {
    const residue = clause[0].replace(HANDOFF_RESIDUE, '').replace(/[.\s]+$/, '').trim();
    if (residue.split(/\s+/).filter(Boolean).length > 3) note(residue);
  }
  const kept = sentences
    .flatMap(s => (s !== handOff || !clause ? [s] : head && !HANDOFF_LEAD_ONLY.test(head) ? [`${head}.`] : []))
    .map(s => (afterTheMove && SELF_MOVE_SENTENCE.test(s) && !/^before the attack/i.test(s)
      ? `Before the attack, ${s.charAt(0).toLowerCase()}${s.slice(1)}` : s));
  return {
    ...p,
    attackLine: p.secondaryAttackLine,
    hitLine: p.secondaryHitLine ?? null,
    missLine: p.secondaryMissLine ?? null,
    target: p.secondaryTargetLine ?? p.target ?? null,
    // 0.8.306: the stage's own Effect line sometimes REPEATS a sentence of the card's ("You teleport yourself and
    // the primary target, swapping positions." under both keys — Fated Confrontation). Joining them verbatim
    // teleported twice, so a repeated sentence is dropped.
    effectLine: [kept.join(' '), ...printedSentences(p.secondaryEffectLine ?? '').filter(s => !kept.includes(s))]
      .filter(l => !!l && !!l.trim()).join(' ') || null,
    targetDefense: p.targetDefense ?? (defMatch ? defMatch[1] : null),
    computedAttackBonus: p.computedAttackBonus ?? 0,
    secondaryAttackLine: null, secondaryHitLine: null, secondaryMissLine: null, secondaryTargetLine: null, secondaryEffectLine: null,
  };
}

/**
 * 0.8.306 (Salamander Charge; Fire Walk, Steps of Grasping Fire): the zone a MOVE lays behind it —
 * "The squares you leave become a zone that lasts until the end of your next turn", "Each square you leave during
 * that movement becomes a zone", "each square you leave is filled with fire until the end of your next turn". The
 * cells are the squares left on the way, so the zone belongs to the move; a standalone zone effect is placed where
 * the move STARTS, before a step is taken (one square, on the recorded run).
 */
const TRAILING_ZONE = /\bsquares?\s+(?:that\s+)?you\s+(?:leave|vacate)\b[^.]{0,80}?\b(?:becomes?|is|are|turns?\s+into|fills?\s+with)\b/i;

/** 0.8.290: "If <condition>, (you) make a secondary attack" — the condition AHEAD of the stage it gates. */
const LEADING_SECONDARY_CONDITION = /\bif\s+([^,.;]{4,90}?),\s*(?:you\s+)?(?:can\s+|may\s+)?makes?\s+(?:a|the)?\s*(?:melee\s+|ranged\s+|close\s+)?(?:secondary|tertiary)\s+attack\b/i;
const LEADING_SECONDARY_CONDITION_SENTENCE = /\bif\s+[^,.;]{4,90}?,\s*(?:you\s+)?(?:can\s+|may\s+)?makes?\s+(?:a|the)?\s*(?:melee\s+|ranged\s+|close\s+)?(?:secondary|tertiary)\s+attack\b[^.;]{0,90}[.;]?/gi;
/** 0.8.290: the once-per-creature rule a repeating stage prints (Chaos Bolt) — the stage's own exclusion. */
const ONLY_ONCE_PER_USE = /\s*you can attack (?:a|any|each) creature only once (?:with|per) a single use of this power\.?/i;

/** 0.8.317 (E1): "Beast's attack bonus vs. AC" (and "+ 2 vs. Reflex") — a stage made BY the beast companion. */
const BEAST_ATTACK_LINE = /^\s*(?:the\s+)?beast'?s attack bonus(?:\s*([+-])\s*(\d+))?\s+vs\.?\s+(AC|Fortitude|Reflex|Will)\b/i;
/** 0.8.317 (E1): the beast's damage expression — "2[B] + beast's Strength modifier + beast's Dexterity modifier",
 *  "1[B] + beast's Strength modifier + your Wisdom modifier". The beast's own modifiers are the roller's; "your"
 *  modifiers are the owner's, resolved to a number here because the beast is the one rolling. */
const BEAST_DAMAGE = /^\s*(\d+)\s*\[\s*B\s*\]((?:\s*\+\s*(?:(?:the\s+)?beast'?s|your)\s+(?:strength|constitution|dexterity|intelligence|wisdom|charisma)\s+modifier|\s*\+\s*\d+)*)\s*((?:[a-z]+\s+(?:and\s+)?)*?)damage\b[,.]?\s*(?:and\s+)?/i;

/**
 * 0.8.295 (attack.basicAttackWrap, the stand-in half — a user's Fading Strike): a sentence that lets the CARD
 * stand in for a basic attack is a flag on the card, not an effect — "When making an opportunity attack, you can use
 * this power in place of a melee basic attack" (Grappling Strike, Probing Attack; Fading Strike's line under the
 * " Hunter Fighting Style" key, which the seat folds into the Effect line), "You can use this power in place of a
 * melee basic attack" (Hold Fast, Wicked Strike, Opportunist's Rend), "When charging, you can use this power in place
 * of a melee basic attack" (Ardent Strike and twenty more), "This power counts as / can be used as a melee basic
 * attack" (Eldritch Strike, Virtuous Strike, Sonnlinor's Hammer), "You can use this power as a ranged basic attack"
 * (Magic Missile, Eldritch Bolt). Read and lifted out of the Effect and Special lines before the grammar sees them, so
 * the sentence is neither applied as a rider nor reported as a gap. "Make the following attack in place of a melee
 * basic attack" (Coordinated Charge) and "This attack counts as a melee basic attack" (Boar Tusk Helm) are
 * `PowerDef.basic`'s reading and are left alone. Two sentences with different occasions (a charge AND an opportunity
 * attack) fold to `when: 'any'`.
 */
/**
 * 0.8.330 (real-play telemetry since 0.8.321 — Riposte Strike, Dragon Tail Strike: 6 uses): the COUNTERATTACK a hit sets
 * up against the target's own next attack — "If the target attacks you before the start of your next turn and it is
 * within reach, you can make a Strength vs. AC attack against it as an immediate interrupt. On a hit, the target takes
 * 1[W] + Strength modifier damage." (Riposte Strike), "If the target attacks you before the start of your next turn,
 * you can attack it again as an immediate interrupt and deal 2[W] + Dexterity modifier damage if you hit." (Dragon Tail
 * Strike — the card's own attack line). The two corpus cards that print the shape. The sentences are lifted off the RAW
 * Hit line before the grammar reads it — the grammar had dealt "On a hit, the target takes 1[W] + Strength modifier
 * damage" on every Riposte hit (a second weapon die, unasked) and noted the head — and the attack becomes a stage the
 * hit grants as an interrupt on the target's attack on you (`attacked`, the attacker bound to the target). "Level 21:
 * 2[W] + Dexterity modifier damage and 2[W] + Strength modifier damage" names both numbers; the second is the
 * counterattack's, and the tail keeps only the first (the whole tail had replaced the line at 21st level, the riposte
 * with it). Null when the line does not print the shape.
 */
const COUNTER_ATTACK = /\s*\bIf the target attacks you before the (start|end) of your next turn( and (?:it|the target) is within (?:your )?reach)?, you (?:can|may) (?:make an? ((?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma) vs\.? (?:AC|Fortitude|Reflex|Will)) attack against it|attack it again) as an immediate (interrupt|reaction)(?:\.\s*On a hit, the target takes ([^.]+?damage)\.|\s+and deal ([^.]+?damage) if you hit\.)/i;
function readCounterAttack(line: string | null | undefined, level: number): { line: string; attackLine: string | null; damage: string; clock: DurationShorthand; withinReach: boolean; cost: TriggerDef['actionCost'] } | null {
  if (!line) return null;
  const m = COUNTER_ATTACK.exec(line);
  if (!m) return null;
  let rest = `${line.slice(0, m.index)} ${line.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim();
  let damage = (m[5] ?? m[6]).trim();
  const tail = /\bLevel 21:\s*(\d+\[W\][^.]*?damage)\s+and\s+(\d+\[W\][^.]*?damage)\.?\s*$/i.exec(rest);
  if (tail) {
    if (level >= 21) damage = tail[2];
    rest = `${rest.slice(0, tail.index)}Level 21: ${tail[1]}.`;
  }
  return {
    line: rest, attackLine: m[3] ?? null, damage, clock: /^start$/i.test(m[1]) ? 'sont' : 'eont', withinReach: !!m[2],
    cost: /^interrupt$/i.test(m[4]) ? 'immediateInterrupt' : 'immediateReaction',
  };
}

/** 0.8.295: the movement-then-attack shape ("You can fly up to your speed. At any point during this movement, you can make the following attack."). */
const FLY_THEN_ATTACK = /\b(You (?:can|may) (?:fly|move|shift|teleport)[^.]*\.)\s*At any point during (?:this|that|the) movement,? you (?:can|may) make the following attack\.?/i;
/** 0.8.330 (real-play telemetry: Running Slash, Tumbling Strike, Sonic Burst): the same shape in its other spellings —
 *  one sentence ("You shift your speed and make the following attack at any point during the shift"), the permission
 *  after the move ("You may make the following attack at any point during this movement" — Undulating Pseudopod), a
 *  bare order ("At any point during this movement, make the following attack once" — Primeval Cat Attack), and a
 *  shift or a move for "movement" ("At any point during this shift, you can make the following attack" — Strike and
 *  Move). Only a sentence that ENDS on the attack is read: "…make the following attack three times, …" (Celestial
 *  Skirmish) is several attacks and is left to the grammar. Group 1 is the move, said as a sentence of its own. */
const MOVE_THEN_ATTACK_MORE: RegExp[] = [
  /\b(You (?:can |may )?(?:fly|move|shift|teleport)\b[^.]*?)\s+and (?:then )?make the following attack at any point during (?:this|that|the|your) (?:movement|move|shift|flight)\s*(?:\.|$)/i,
  /\b(You (?:can |may )?(?:fly|move|shift|teleport)\b[^.]*\.)\s*(?:At any point during (?:this|that|the|your) (?:movement|move|shift|flight),?\s*(?:you (?:can|may) )?make the following attack(?: once)?|You (?:can|may) make the following attack at any point during (?:this|that|the|your) (?:movement|move|shift|flight))\s*(?:\.|$)/i,
];
const BASIC_SUBSTITUTE_CORE =/\b(?:you\s+(?:can|may)\s+(?:also\s+)?use\s+(?:this|the)\s+power|(?:this|the)\s+power\s+(?:can\s+be\s+used|counts))\s+(?:as|in\s+place\s+of|instead\s+of)\s+an?\s+(melee|ranged)\s+basic\s+attack\b/i;
/** 0.8.317 (lane R survey): the same stand-in printed of "this ATTACK" with a charge as its occasion — "You can use this
 *  attack in place of a melee basic attack when charging" (Driving Blades, Gift of Incomparable Strength), "… when you
 *  charge" (Catastrophic Impact), "… at the end of a charge" (Primeval Boar Attack). `asBasic` below had read these as
 *  `basic: 'melee'` — a basic attack for every purpose, which the Charge command then left out of its options. Only a
 *  sentence that names the charge is lifted; "this attack" with no occasion stays `asBasic`'s. */
const CHARGE_ATTACK_STAND_IN = /\byou\s+(?:can|may)\s+(?:also\s+)?use\s+this\s+attack\s+in\s+place\s+of\s+an?\s+(melee)\s+basic\s+attack\b/i;
function readBasicSubstitute(p: PcPowerInput): { sub: NonNullable<PowerDef['basicSubstitute']>; input: PcPowerInput } | null {
  let sub: NonNullable<PowerDef['basicSubstitute']> | null = null;
  const lift = (line: string | null | undefined): string | null | undefined => {
    if (!line) return line;
    const kept: string[] = [];
    for (const s of line.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP_BRACKET)) {
      const m = BASIC_SUBSTITUTE_CORE.exec(s) ?? (/\bcharg(?:e|es|ing)\b/i.test(s) ? CHARGE_ATTACK_STAND_IN.exec(s) : null);
      if (!m || /\bthe following attack\b/i.test(s)) { kept.push(s); continue; }
      const kind = m[1].toLowerCase() as 'melee' | 'ranged';
      const when: 'any' | 'opportunity' | 'charge' = /\bopportunity attacks?\b/i.test(s) ? 'opportunity' : /\bcharg(?:e|es|ing)\b/i.test(s) ? 'charge' : 'any';
      sub = !sub || sub.kind !== kind ? { kind, when } : sub.when === when ? sub : { kind, when: 'any' };
    }
    return kept.join(' ').trim() || null;
  };
  const effectLine = lift(p.effectLine);
  const specialLine = lift(p.specialLine);
  if (!sub) return null;
  return { sub, input: { ...p, effectLine: effectLine ?? null, specialLine: specialLine ?? null } };
}

/**
 * 0.8.317 (tracker ei1pepxu7RotLWCHK53X: "Fighter's Rhino Strike requires a charge, is not select-able as
 * part of a charge action but is usable without using a charge"): the sentences that tie a card to a CHARGE are flags
 * on the card, read wherever the card prints them and lifted before the grammar sees them.
 *
 *   CHARGE_ONLY    "You must charge and use this power in place of a melee basic attack" — Rhino Strike and thirteen
 *                  more Requirement lines, with "the primary target" / "an enemy" / "You and your beast companion" /
 *                  "the melee basic attack" spellings and, on Wild Tumble Cut, as the second clause of a sentence
 *                  that also asks for a light blade; "You must charge as part of this attack" (Radiant Charge's
 *                  Special); "You can use this power only when charging / as part of a charge". → `chargeOnly`
 *                  (with `chargeable`): the card is the attack of a charge and nothing else. Any line.
 *   FOLLOWING      "You charge a target and use the following attack in place of a melee basic attack" printed
 *                  OUTSIDE the Effect line (Thunderfury Charge's Requirement) → `charge: 'required'`, the meaning the
 *                  effect grammar gives the same sentence on an Effect line (Goring Charge). On an Effect line the
 *                  sentence stays the effect grammar's; its "basic melee attack" word order (Devastating Charge) is
 *                  put in the order that grammar reads.
 *   CHARGE_QUIET   "If you're using a shield, the movement during your charge does not provoke opportunity attacks"
 *                  (Rhino Strike), "The charge's movement does not provoke opportunity attacks" (Bounding Assault),
 *                  "Your movement during this charge does not provoke opportunity attacks" (Thunderfury Charge), "You
 *                  do not provoke opportunity attacks for movement made during this charge" (Land Shark Charge) →
 *                  `chargeNoProvoke`, a lead "If …," read by the predicate grammar as its `when`. Requirement and
 *                  Special lines: on an Effect line the sentence belongs to a charge the EFFECT makes (Momentum Swing)
 *                  or to the turn (Dragon's Dive), which the effect grammar already reads.
 *
 * The Requirement line was the reported bug: its charge sentence fell to `requirementPredicate`, which made a
 * `manual` toggle of it (advisory, never enforced), and Rhino Strike's shield CLAUSE made the whole card require a
 * shield. What is left of a Requirement line once these sentences are lifted is still the card's requirement
 * (Punishing Charge's two-handed weapon, Wild Tumble Cut's light blade); the printed line stays the display text.
 */
const CHARGE_ONLY_RE = new RegExp([
  String.raw`\b(you(?:\s+and\s+your\s+(?:beast\s+|animal\s+)?companion)?)\s+must\s+charge(?:\s+(?:the|a|an|one|that)\s+[a-z' -]{1,40}?)?\s+and\s+(?:use|make)\s+this\s+(?:power|attack)\s+in\s+place\s+of\s+(?:a|an|the)\s+(?:melee\s+basic|basic\s+melee)\s+attack\b`,
  String.raw`\byou\s+must\s+charge\s+as\s+part\s+of\s+(?:this|the)\s+(?:attack|power)\b`,
  String.raw`\b(?:you\s+can\s+use\s+this\s+(?:power|attack)|this\s+(?:power|attack)\s+can\s+be\s+used)\s+only\s+(?:when\s+(?:you\s+)?charg(?:e|ing)|while\s+(?:you\s+are\s+)?charging|as\s+part\s+of\s+a\s+charge|at\s+the\s+end\s+of\s+a\s+charge)\b`,
  String.raw`\b(?:you\s+can\s+only\s+use\s+this\s+(?:power|attack)|this\s+(?:power|attack)\s+can\s+only\s+be\s+used)\s+(?:when\s+(?:you\s+)?charg(?:e|ing)|while\s+(?:you\s+are\s+)?charging|as\s+part\s+of\s+a\s+charge|at\s+the\s+end\s+of\s+a\s+charge)\b`,
].join('|'), 'i');
const CHARGE_FOLLOWING_RE = /^(?:you\s+)?(?:then\s+)?charges?(?:\s+(?:the|a|an|one|that)\s+[a-z' -]{1,40}?)?\s+and\s+(?:make|use)s?\s+the\s+following\s+attack\s+in\s+place\s+of\s+(?:a|an|the)\s+(?:melee\s+basic|basic\s+melee)\s+attack\b/i;
const CHARGE_QUIET_RE = new RegExp([
  String.raw`^(?:if\s+([^,]{3,80}),\s*)?(?:(?:the|your)\s+movement\s+(?:made\s+)?(?:during|in|as\s+part\s+of|for)\s+(?:your|the|this)\s+charge|the\s+charge['’]s\s+movement|movement\s+(?:made\s+)?(?:during|as\s+part\s+of)\s+(?:your|the|this)\s+charge)\s+(?:does\s+not|doesn['’]t)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?\.?$`,
  String.raw`^(?:if\s+([^,]{3,80}),\s*)?you\s+(?:do\s+not|don['’]t)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?\s+(?:for|with|by|during)\s+(?:the\s+|your\s+)?(?:movement|moving)\s+(?:made\s+)?(?:during|as\s+part\s+of|in)\s+(?:your|the|this)\s+charge\.?$`,
].join('|'), 'i');

interface ChargeUse {
  input: PcPowerInput;
  /** CHARGE_ONLY was read. */
  only: boolean;
  /** FOLLOWING was read off the Effect line — the use IS a charge (`charge: 'required'`). */
  following: boolean;
  /** CHARGE_QUIET was read (with its condition when it printed one). */
  quiet: { when?: Predicate } | null;
  /** The Requirement line with the charge sentences lifted — what `requirementPredicate` still has to read. */
  requirementRest: string | null;
}

/** A clause lifted out of its sentence, and the sentence that is left ("You must be wielding a light blade, and you
 *  must charge …" → "You must be wielding a light blade."). */
function withoutClause(sentence: string, at: number, length: number): string {
  const head = sentence.slice(0, at).replace(/[\s,;]*(?:\band\b)?[\s,;]*$/i, '');
  const tail = sentence.slice(at + length).replace(/^[\s,;]*(?:\band\b)?[\s,;]*/i, '');
  const rest = [head, tail].filter(x => x.replace(/[.\s]/g, '')).join(' ').trim().replace(/[\s,;]+$/, '');
  return !rest ? '' : /[.!?]$/.test(rest) ? rest : `${rest}.`;
}

function readChargeUse(p: PcPowerInput, note: (t: string) => void): ChargeUse | null {
  let only = false;
  let following = false;
  let quiet: { when?: Predicate } | null = null;
  let changed = false;
  const read = (line: string | null | undefined, where: 'requirement' | 'special' | 'effect' | 'trigger'): string | null | undefined => {
    if (!line) return line;
    const kept: string[] = [];
    for (const s0 of line.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP_BRACKET)) {
      let s = s0;
      const m = CHARGE_ONLY_RE.exec(s);
      if (m) {
        only = true;
        changed = true;
        if (m[1] && /\bcompanion\b/i.test(m[1])) note('the companion charges beside you — only your own charge is made');
        s = withoutClause(s, m.index, m[0].length);
        if (!s) continue;
      }
      if (CHARGE_FOLLOWING_RE.test(s.trim())) {
        if (where === 'effect') {
          // The effect grammar's own sentence: only the word order it does not read is put right.
          const fixed = s.replace(/\bbasic\s+melee\s+attack\b/i, 'melee basic attack');
          if (fixed !== s) { s = fixed; changed = true; }
        } else if (where !== 'trigger') {
          following = true;
          changed = true;
          continue;
        }
      }
      if (where === 'requirement' || where === 'special') {
        const q = CHARGE_QUIET_RE.exec(s.trim());
        if (q) {
          changed = true;
          const cond = (q[1] ?? q[2] ?? '').trim();
          if (!cond) { quiet = {}; continue; }
          const when = predicateFrom(cond) ?? scopePredicate(cond);
          if (when) quiet = { when };
          else note(`the charge's movement does not provoke only "if ${cond}" — the condition is not understood, so it provokes as usual`);
          continue;
        }
      }
      kept.push(s);
    }
    return kept.join(' ').trim() || null;
  };
  const requirementRest = read(p.requirementLine, 'requirement');
  const specialLine = read(p.specialLine, 'special');
  const effectLine = read(p.effectLine, 'effect');
  const triggerLine = read(p.triggerLine, 'trigger');
  if (!changed) return null;
  return {
    // The Requirement line is left as printed: it is the card's display text, and `requirementRest` is what is read.
    input: { ...p, specialLine: specialLine ?? null, effectLine: effectLine ?? null, triggerLine: triggerLine ?? null },
    only, following, quiet, requirementRest: requirementRest ?? null,
  };
}

/**
 * 0.8.318 (tracker Oewa6G0T6FF1iWSvIv3J — Combat Agility): "After the triggering enemy completes the action,
 * you shift a number of squares equal to your Dexterity modifier. … Then make the following attack." The lead says WHEN
 * the card resolves — once the action that triggered it is over, not inside it as an opportunity action otherwise
 * would — so it is a flag on the trigger (`TriggerDef.afterTriggeringAction`), lifted before the grammar reads the line
 * (the words had been reported as not automated). What followed the lead is the card's first effect, printed ahead of
 * its hand-off to the attack: a self-move there is the S5 "Before the attack" move, so the shift happens first and the
 * attack is judged from where it ends (it had compiled as a shift AFTER the attack).
 */
const AFTER_TRIGGERING_ACTION = /^after\s+the\s+triggering\s+(?:enemy|creature|ally|target)\s+(?:completes|finishes|resolves)\s+(?:the|its|that)\s+(?:action|move|movement|attack)\s*,\s*/i;
function readAfterTriggeringAction(p: PcPowerInput): PcPowerInput | null {
  if (!p.effectLine || !p.triggerLine) return null;
  const sentences = printedSentences(p.effectLine);
  const at = sentences.findIndex(s => AFTER_TRIGGERING_ACTION.test(s));
  if (at < 0) return null;
  let rest = sentences[at].replace(AFTER_TRIGGERING_ACTION, '');
  const handOffLater = sentences.slice(at + 1).some(s => STAGE_HANDOFF.test(s));
  rest = handOffLater && SELF_MOVE_SENTENCE.test(rest) ? `Before the attack, ${rest}` : `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
  const out = [...sentences];
  out[at] = rest;
  return { ...p, effectLine: out.join(' ') };
}

/** 0.8.340: an augment tier's "You (instead) add N / NdM+K to the triggering roll" (Adept's Insight). */
const TRIGGER_ROLL_ADD = /^(?:you\s+)?(?:instead\s+)?add\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+to\s+the\s+triggering\s+(?:attack\s+)?roll$/i;

export function compilePcPower(pIn: PcPowerInput, ctx: PcPowerCtx): CompiledPcPower {
  // 0.8.353 (O-GRAMMAR-E item 2 — Summon Divine Presence): one Effect line per deity, compiled apart; the use picks one.
  const deity = deityVariants(pIn.effectLine);
  if (deity) {
    const outs = deity.variants.map(v => compilePcPower({ ...pIn, effectLine: `${deity.base} ${beginIsStart(v.text)}` }, ctx));
    const out = outs[0];
    const notes = [...new Set(outs.flatMap(o => o.notAutomated))];
    out.def.effect = [{ kind: 'choose', who: 'self', then: [], options: deity.variants.map((v, i) => ({ label: v.name, then: outs[i].def.effect })) } as Effect];
    out.notAutomated.splice(0, out.notAutomated.length, ...notes);
    out.def.notAutomated = [...notes];
    return out;
  }
  // 0.8.348 (D-WEAPONS — Lightning / Frost Weapon): "All damage dealt by this weapon is lightning damage. Another free
  // action returns the damage to normal." is the item's switch (engine/damageRetype.ts), lifted before the grammar.
  const retype = liftRetypeToggle(pIn, ctx.ownItem);
  // 0.8.351 (O-WEAPONS): Master's Blade's two stances and the scoped retypes (ki focuses, gauntlets …) — weaponItemLines.ts.
  const lifted = liftWeaponItemLines(retype?.input ?? pIn, ctx.ownItem);
  // 0.8.330 (lane pn-wrong-auto-3): an item card's "with this weapon" is bound to the item, any other card's dropped.
  // 0.8.348 (D-LEADERS, Never Again): a death ward on the card (`preventsDeath`), read off the compiled card.
  // 0.8.351 (O-ITEMS — Sonic Burst): "… at any point during this movement" — the rest of the move after the attack.
  // 0.8.351 (O-FLIGHT-B): Buoyancy of Thought's fall guard, Pinioning Vortex's lift (readers/flightB-1105).
  const out = readAloftSlide(readFallGuard(readAnyAttackExtra(readMoveOnAfterAttack(readPreventsDeath(bindOwnItemWeapon(compilePcPowerBody(lifted?.input ?? retype?.input ?? pIn, ctx), ctx.ownItem ?? null), pIn)), pIn.hitLine, ctx.abilities), pIn, ctx), pIn);
  if (retype) out.def.effect.push(retype.effect);
  // 0.8.367 (RITQlUX3): the Effect of an unattacked primary target comes BEFORE the attack, as the book prints it — the
  // AC bonus Thundering Armor gives is on before the attack is rolled and before any reaction to it.
  if (out.def.attack && out.def.effect.length && readUnattackedPrimaryTarget(lifted?.input ?? retype?.input ?? pIn)) {
    out.def.before = [...(out.def.before ?? []), ...out.def.effect];
    out.def.effect = [];
  }
  // 0.8.353 (O-GEAR2): a zone's "gain resist N and can choose … damage instead" (Battle Standard of the Fiery Legion).
  if (ctx.ownItem) readZoneResistChoice(out, pIn.effectLine);
  if (lifted) {
    // 0.8.353 (O-GEAR2): a "next attack" card's riders on THAT attack, read through the one grammar onto its retype.
    const riderNotes = attachNextAttackRiders(lifted.effects, lifted.riders ?? []);
    out.def.effect.push(...lifted.effects);
    for (const n of riderNotes) if (!lifted.notes.includes(n)) lifted.notes.push(n);
    for (const n of lifted.notes) {
      if (!out.notAutomated.includes(n)) out.notAutomated.push(n);
      out.def.notAutomated = [...(out.def.notAutomated ?? []), n];
    }
  }
  return out;
}

function compilePcPowerBody(pIn: PcPowerInput, ctx: PcPowerCtx): CompiledPcPower {
  const notAutomated: string[] = [];
  // 0.8.318 (Combat Agility): "After the triggering enemy completes the action, …" is the trigger's timing.
  const afterTriggering = readAfterTriggeringAction(pIn);
  // 0.8.367 (RITQlUX3 — Thundering Armor): a Primary Target the card does not attack — its attack is the
  // secondary target's, made as the lone stage the Effect hands off to (readers/unattackedPrimaryTarget-1212.ts).
  const unattacked = readUnattackedPrimaryTarget(afterTriggering ?? pIn);
  if (unattacked) for (const n of unattacked.notes) if (!notAutomated.includes(n)) notAutomated.push(n);
  let p = promoteLoneStage(unattacked?.input ?? afterTriggering ?? pIn, (t: string) => { if (t && !notAutomated.includes(t)) notAutomated.push(t); });
  // 0.8.348 (D-WEAPONS, Living Death Strike / Well of Death): "You can lose a healing surge to deal an additional 2[W]
  // necrotic damage" is the user's option, seated as a sibling card (`compileSurgeVariants`); the printed card is the
  // no-surge use, so the sentence comes out of its line here (surgeDamageOption.ts).
  p = withoutSurgeDamageOption(p);
  // 0.8.351 (B-RULES2, Chilling Cloud): a damage tier printed in the Effect rides the Hit, where the level reader is.
  {
    const lifted = liftEffectDamageIncrease(p.hitLine, p.effectLine);
    if (lifted) p = { ...p, hitLine: lifted.hit, effectLine: lifted.effect || null };
  }
  // 0.8.353 (O-GRAMMAR-D item 3, Mare's Body): "Until the end of the encounter, you transform your body … into …" with its end
  // in a sentence of its own is a form with that end; its movement rider is said, never a pull made on the use.
  {
    const form = transformFormLine(p.effectLine);
    if (form) { p = { ...p, effectLine: form.line || null }; notAutomated.push(...form.notes); }
  }
  // 0.8.295: the card's stand-in-for-a-basic-attack sentence is a flag (`basicSubstitute`), lifted before the grammar.
  const basicSub = readBasicSubstitute(p);
  if (basicSub) p = basicSub.input;
  // 0.8.330 (Battlemind aspects): "you can use the following augmentation with your battlemind at-will attack powers"
  // — the card's "(Augment N)" keys are a GRANT to the at-wills, not tiers of this card; lifted before the grammar.
  const grantedAug = readGrantedAugmentation(p);
  if (grantedAug) p = grantedAug.input;
  // 0.8.295 (Wind Fury Assault): "You can fly up to your speed. At any point during this movement, you
  // can make the following attack." — the flight is the move BEFORE the attack (S5's "Before the attack, you …"
  // reading); the attack is made where the flight ends, and flying on after it is not offered, which the card says.
  if (p.effectLine && FLY_THEN_ATTACK.test(p.effectLine)) {
    p = { ...p, effectLine: p.effectLine.replace(FLY_THEN_ATTACK, (_m, mv: string) => `Before the attack, ${mv.charAt(0).toLowerCase()}${mv.slice(1)}`) };
    notAutomated.push('the attack is made where the movement ends; moving on after the attack is not offered');
  } else if (p.effectLine && p.attackLine) {
    const shape = MOVE_THEN_ATTACK_MORE.find(re => re.test(p.effectLine!));
    if (shape) {
      p = { ...p, effectLine: p.effectLine.replace(shape, (_m, mv: string) => `Before the attack, ${mv.charAt(0).toLowerCase()}${mv.slice(1).replace(/[.\s]+$/, '')}. `).trim() };
      notAutomated.push('the attack is made where the movement ends; moving on after the attack is not offered');
    }
  }
  const note = (t: string): void => { if (t && !notAutomated.includes(t)) notAutomated.push(t); };
  // 0.8.317 (Rhino Strike): the sentences that tie the card to a charge are flags (`chargeOnly`,
  // `charge: 'required'`, `chargeNoProvoke`), lifted before the grammar reads the lines they were printed on.
  const chargeUse = readChargeUse(p, note);
  if (chargeUse) p = chargeUse.input;
  // 0.8.308 (Whirling Step under the Whirling Slayer build): a build rider that revises a
  // printed distance is lifted out of its line before the grammar runs and applied to the compiled card below.
  // The sentence's host is usually on ANOTHER line, so no clause reader could reach it (see the block by
  // `DISTANCE_REVISION_RE`). `p.text` keeps the card's words as printed: only what the grammar parses changes.
  const distanceRevisions = readDistanceRevisions(p);
  if (distanceRevisions.lines) p = { ...p, ...distanceRevisions.lines };
  /** pass69 synergy GAP-11: modifiers this card puts on the ACTOR rather than on the card (a situational count
   *  the attack line names). Hero Setup merges them into `PcSetup.modifiers`. */
  const modifiers: Modifier[] = [];
  // Lane E1 (UtnQLLbf — Wild Dilettante: "You can CHOOSE to treat the power you selected for your Dilettante racial
  // trait as though it has the beast form keyword"): a keyword the build marks "(optional)" is the card's keyword, and the
  // card is not bound by it (`PowerDef.optionalKeywords` — beast form: usable in beast form and out of it).
  const optionalKeywords: string[] = [];
  // 0.8.363 (E, NXh6logE, Formless Predator's Fluid Form: "That power gains the beast form keyword while you
  // are in beast form"): a keyword the build marks "(in beast form)" is the card's only while its user is in beast form
  // (`PowerDef.keywordsInBeastForm`; conditions.ts `powerKeywordsOf`). It is not in `keywords`.
  const keywordsInBeastForm: string[] = [];
  const keywords = p.keywords.flatMap(k => {
    const inForm = /^(.+?)\s*\(in beast form\)$/i.exec(k.trim());
    if (inForm) { keywordsInBeastForm.push(inForm[1].toLowerCase()); return []; }
    const opt = /^(.+?)\s*\(optional\)$/i.exec(k.trim());
    if (!opt) return [k.toLowerCase()];
    optionalKeywords.push(opt[1].toLowerCase());
    return [opt[1].toLowerCase()];
  });
  // "Primary ability vs. AC" (B1): the class's key abilities from the caller,
  // else the published table by class name.
  const keys = keyAbilitiesOf(p.className);
  const primary = ctx.primaryAbility ?? keys?.[0] ?? null;
  const secondaryAb = ctx.secondaryAbility ?? keys?.[1] ?? null;
  const tertiaryAb = ctx.tertiaryAbility ?? keys?.[2] ?? null;
  if (primary && /\b(?:primary|secondary|tertiary) ability\b/i.test(`${p.attackLine ?? ''} ${p.hitLine ?? ''} ${p.missLine ?? ''} ${p.effectLine ?? ''} ${p.secondaryAttackLine ?? ''} ${p.secondaryHitLine ?? ''}`)) {
    const sub = (l: string | null | undefined): string | null => (l == null ? null : substituteKeyAbilities(l, primary, secondaryAb, tertiaryAb));
    p = {
      ...p,
      attackLine: sub(p.attackLine), hitLine: sub(p.hitLine), missLine: sub(p.missLine), effectLine: sub(p.effectLine),
      secondaryAttackLine: sub(p.secondaryAttackLine), secondaryHitLine: sub(p.secondaryHitLine), secondaryEffectLine: sub(p.secondaryEffectLine),
      tertiaryAttackLine: sub(p.tertiaryAttackLine), tertiaryHitLine: sub(p.tertiaryHitLine),
    };
  }
  // Implicit triggers (A6): a card with no Trigger line. "Use this power when
  // you are hit by an attack." sits in the Effect line (62 items and powers)
  // and is lifted out of it — the card's own sentence, nothing to note.
  // "you gain a bonus to defense against one attack" (the wizard's Staff of
  // Defense) names the event only by its object: an immediate action infers
  // "an enemy attacks you" and says so. The window opens on the event the
  // line implies; deciding BEFORE the damage lands is Phase 1's two-stage
  // reveal. A user's level-1 wizard died without ever being offered the
  // interrupt (2026-09-02).
  let triggerLine = p.triggerLine ?? null;
  if (!triggerLine) {
    const early = actionFrom(p);
    const immediate = early === 'immediateInterrupt' || early === 'immediateReaction' || early === 'opportunity';
    const lift = (line: string | null | undefined): { line: string | null; trigger: string | null } => {
      if (!line) return { line: line ?? null, trigger: null };
      const um = /\b(?:use this power|use it) (when|whenever|if|after|before) ([^.;]*)[.;]?\s*/i.exec(line);
      if (!um) return { line, trigger: null };
      return { line: (line.slice(0, um.index) + line.slice(um.index + um[0].length)).trim() || null, trigger: `${um[1]} ${um[2]}` };
    };
    // 0.8.353 (O-REROLL-C — Staff of Fiery Might): the item power's words respelled into the ones read below.
    if (p.effectLine) { const re = respellRerollItemPower(p.effectLine); if (re !== p.effectLine) p = { ...p, effectLine: re ?? null }; }
    const e = lift(p.effectLine);
    const h = e.trigger ? { line: p.hitLine ?? null, trigger: null } : lift(p.hitLine);
    if (e.trigger || h.trigger) {
      triggerLine = e.trigger ?? h.trigger;
      p = { ...p, effectLine: e.line, hitLine: h.line };
    } else if (immediate && /\bafter the (?:dungeon master|dm) (?:has )?(?:already )?(?:told|tells) you (?:the )?(?:damage total|attack (?:die )?total|result)\b|\bafter the damage (?:total|roll)\b|\bafter (?:you know|learning) whether the attack hits\b|\bafter damage (?:is|has been) rolled\b/i.test(`${p.effectLine ?? ''} ${p.hitLine ?? ''}`)) {
      // The card names the stage itself: the hit and its damage are known
      // (Staff of Defense) — the window opens at stage two and re-judges.
      triggerLine = 'an attack hits you';
    } else if (immediate && /\bagainst (?:one|an|the|that|a single) attack\b|\ban attack (?:hits|targets|misses) you\b|\bwhen (?:you are|an enemy)\b/i.test(`${p.effectLine ?? ''} ${p.hitLine ?? ''}`)) {
      triggerLine = 'an enemy attacks you';
      note(`${p.name}: trigger inferred from the effect line ("${triggerLine}") — the card prints no Trigger line`);
    }
  }
  // `sourceLabel` names the power on every Modifier the text grants.
  // pass69 finding 7: the owner's ability scores ride the ctx so the ONE place that must produce a number
  // rather than an ability word — a STANDING damage modifier, whose `Modifier.value` is a number — can.
  // 0.8.330 (Powerful Warning, a seated Warlord — and 11 more trigger cards): a card whose Trigger line names an attack
  // ("An ally within 5 squares of you is hit by an enemy", "You are hit by a melee attack") means THAT attack by "the
  // attack" ("+2 power bonus to all defenses against the attack") — `answersAttack`.
  const answersAttack = /\b(?:attack|attacks|attacked|hit|hits|miss|misses|missed)\b/i.test(p.triggerLine ?? '');
  const effectCtx: { keywords: string[]; actorName?: string; markFeature?: string; sourceLabel?: string; stage?: 'primary' | 'secondary' | 'tertiary'; abilities?: Record<AbilityKey, number>; answersAttack?: boolean } =
    { keywords, sourceLabel: p.name, stage: 'primary', abilities: ctx.abilities, ...(answersAttack ? { answersAttack: true } : {}) };

  // 0.8.317 (E1): "Melee weapon (beast 1)" on a card whose SECOND stage is the beast's ("Secondary Attack: Beast's
  // attack bonus vs. AC") names two ranges — yours ("Melee weapon", "Ranged weapon") and your beast's ("beast 1"). The
  // primary attack is the ranger's, made from the ranger's square at the ranger's own range; the parenthetical is the
  // beast's reach for its own stage. Read as one range it was the ranger swinging from the beast's square, and a
  // "Ranged weapon (beast 1)" card shot at range 1.
  const beastStageReach = BEAST_ATTACK_LINE.test(p.secondaryAttackLine ?? '')
    ? (/\(\s*beast\s*(\d+)?\s*\)/i.exec(p.rangeLine ?? p.attackType ?? '') ?? null) : null;
  const stripBeast = (s: string | null | undefined): string | null | undefined => s?.replace(/\s*\(\s*beast\s*\d*\s*\)/i, '');
  const area = areaFrom(beastStageReach ? { ...p, rangeLine: stripBeast(p.rangeLine) ?? null, attackType: stripBeast(p.attackType) ?? null } : p, note, ctx.weaponDieExpr, ctx.level);
  const targets = targetsFrom(p, area, ctx.level);
  if(targets.predicate?.kind==='manual')note(targets.predicate.label);
  for (const n of countedTargetNotes(p, ctx.level)) note(n);
  {
    // 0.8.353 (T-TARGET): a melee or ranged card read as "each creature" reaches every creature in range and sight, allies
    // included — the shape Split the Tree fell into. Only a line that says so AND says where is taken that way; anything
    // else is reported and refused at the use (`TargetSpec.unread`) instead of hitting everyone.
    const why = singleShapeEachProblem(p.name, area, targets);
    if (why) { note(why); targets.unread = why; }
  }
  const kind = attackKindOf(area);
  const delivery = deliveryOf(p, area, ctx.weaponDieExpr);

  /**
   * Every printed line goes through the same three pre-passes before the
   * grammar sees it: level-scaling tails resolved against `ctx.level`, the
   * melee/ranged bracket collapsed to the delivery in play, and the
   * ability-modifier counts the sheet already knows substituted.
   */
  const prep = (line: string | null | undefined): string =>
    foldAdditiveAbility(foldEitherAbility(substituteAbilityCounts(pickBracketed(applyLevelScaling(resolveBonusEquals(restoreDamageWord(line), ctx.abilities), ctx.level), delivery), ctx.abilities, ctx.level)), ctx.abilities);

  // 0.8.330 (Riposte Strike): the counterattack a hit sets up is lifted off the raw line (see `readCounterAttack`).
  const counterAttack = readCounterAttack(p.hitLine, ctx.level);
  const hitLine = prep(counterAttack ? counterAttack.line : p.hitLine);
  const missLine = prep(p.missLine);
  let effectLine = prep(p.effectLine);
  // 0.8.330 (hero_not_automated — Rebuke Undead, Healer's Mercy: "You can use only one channel divinity power per
  // encounter"): the card's own "Channel Divinity" field, which heroSetup's `withFeatureRiderLines` appends to the
  // Effect line because the sheet has a feature of that name. On a card that draws on the shared Channel Divinity
  // pool (`usage.pool 'channel divinity'`, below — pass47-channel.test.ts pins the second card refused) the sentence
  // restates the rule the engine enforces; it is not a rider. 127 powers print it on their Special line, which was
  // never read as one.
  if (effectLine && (keywords.includes('channel divinity') || /^channel divinity\s*:/i.test(p.name))) {
    effectLine = effectLine.replace(/(?:^|\s)You can use only one channel divinity power per encounter\.?(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
  }
  // S4 (resource.usage): a usage sentence printed on the Effect line is the card's usage, not a rider —
  // it is lifted before the clause grammar sees it and folded into `usage` below.
  const effectUsage = liftUsageRules(effectLine, ctx.level, p.name);
  const effectUsageRules = effectUsage.rules;
  if (effectUsageRules.length > 0) effectLine = effectUsage.line;
  // S1: a triggered power's "If the attack misses, …" rides the trigger as
  // `then.onMiss` — the engine applies it after the stage-two re-judgement,
  // when the outcome is known (the leading-conditional grammar cannot: the
  // miss is not a predicate of the actor or the target).
  // S1: an Effect line that GRANTS an interrupt for the encounter ("Once during
  // this encounter, you can use an immediate interrupt action when you would
  // be hit by an attack to gain a Fortitude defense of 25 against a single
  // attack" — the elixirs): the sentence becomes a `grantTrigger` effect whose
  // trigger the engine offers like a feature's until the encounter ends.
  const grantedTriggers: Effect[] = [];
  if (effectLine) {
    const GRANT = /^(?:(once (?:per|during) (?:this |the |an? )?(?:round|turn|encounter|day)),?\s*)?(?:you can |as )?(?:use|take|spend) an (immediate interrupt|immediate reaction|free action|opportunity action)(?: action)? (when|whenever|if) (.+?) to (gain|regain|reduce|take|make|shift|teleport|reroll|roll|add|deal|push|pull|slide) (.+)$/i;
    const sentences = effectLine.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP_QUOTE);
    const kept: string[] = [];
    for (const sentence of sentences) {
      const g = GRANT.exec(sentence.replace(/[.]+$/, '').trim());
      if (!g) { kept.push(sentence); continue; }
      const parsedHead = parseTriggerText(`${g[3]} ${g[4]}`);
      const body = parseEffectText(`you ${g[5]} ${g[6]}`, { ...effectCtx, who: 'effect' });
      if (!parsedHead || body.effects.length === 0 || body.notAutomated.length > 0) { kept.push(sentence); continue; }
      const cost = g[2].toLowerCase() as string;
      const actionCost: TriggerDef['actionCost'] = cost === 'immediate interrupt' ? 'immediateInterrupt' : cost === 'immediate reaction' ? 'immediateReaction' : cost === 'opportunity action' ? 'opportunity' : 'free';
      const budget = g[1] ? (/\bround\b/i.test(g[1]) ? { oncePerRound: true } : /\bturn\b/i.test(g[1]) ? { oncePerTurn: true } : { oncePerEncounter: true }) : {};
      const words = p.name.toLowerCase().match(/[a-z0-9]+/g) ?? ['power'];
      grantedTriggers.push({
        kind: 'grantTrigger',
        trigger: {
          when: parsedHead.when, ...(parsedHead.who ? { who: parsedHead.who } : {}),
          filter: { ...(parsedHead.filter ?? {}), ...budget },
          then: { effects: body.effects }, actionCost, auto: false, label: p.name,
          feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
        },
        duration: /\bday\b/i.test(g[1] ?? '') ? 'permanent' : 'encounter',
        who: 'self',
      });
    }
    if (grantedTriggers.length) effectLine = kept.join(' ').trim();
  }
  // 0.8.318 (round 3, Huntmaster's Mauling): "If the primary attack bloodied the target, the beast gains combat
  // advantage for the secondary attack." The Effect line resolves after the secondary has swung, so the grant is hung
  // on the primary's Hit and Miss lines (a half-damage miss can bloody too), read once its damage has landed: the
  // target, bloodied then, grants the companion combat advantage for that one attack. (A target bloodied before the
  // primary attack counts too — the engine keeps no "became bloodied by this attack".)
  let bloodiedCompanionCA = false;
  if (effectLine) {
    const bc = /\bIf the primary attack bloodied the target,\s*(?:the beast|your beast companion|your beast|your companion)\s+gains combat advantage\s+(?:against the target\s+)?for the secondary attack\.?/i.exec(effectLine);
    if (bc) {
      bloodiedCompanionCA = true;
      effectLine = `${effectLine.slice(0, bc.index)} ${effectLine.slice(bc.index + bc[0].length)}`.replace(/\s+/g, ' ').trim();
    }
  }
  let onMissText: string | null = null;
  if (triggerLine && effectLine) {
    const om = /\b(?:If|When) the attack (?:misses|is a miss|missed)(?: you| the target| the ally)?,\s*([^.]+)\.?/i.exec(effectLine);
    if (om) {
      onMissText = om[1].trim();
      effectLine = `${effectLine.slice(0, om.index)} ${effectLine.slice(om.index + om[0].length)}`.replace(/\s+/g, ' ').trim();
    }
  }
  // 0.8.330 (Assassin's Strike and its Hybrid twin, hero_not_automated: "If the target is helpless, this damage is
  // maximized"): the Effect line's damage under a state, rolled at its maximum — a damage alternate (`alternates`,
  // `resolveDamageSpec`) whose dice are that maximum. Lifted here and laid on the line's damage once it is compiled
  // (below, beside `applyAttackHand`); a line whose damage is not plain dice keeps the sentence as a note.
  // Corpus: the two Assassin's Strike cards are the only ones printing "this damage is maximized".
  let maximizeWhen: { predicate: Predicate; sentence: string } | null = null;
  if (effectLine) {
    const mx = MAXIMIZED_IF.exec(effectLine);
    const predicate = mx ? predicateFrom(mx[1]) : null;
    if (mx && predicate && predicate.kind !== 'manual') {
      maximizeWhen = { predicate, sentence: mx[0].replace(/\.$/, '') };
      effectLine = `${effectLine.slice(0, mx.index)} ${effectLine.slice(mx.index + mx[0].length)}`.replace(/\s+/g, ' ').trim();
    }
  }
  const attackLine = pickBracketed(p.attackLine, delivery);
  const markFeature = MARK_FEATURES[(p.className ?? '').toLowerCase()];
  if (markFeature) effectCtx.markFeature = markFeature;

  /** The zone/conjuration clock: an explicit Sustain beats a printed span. */
  const sustainWord = /\bsustain\s+(minor|move|standard)\b/i.exec(
    `${p.sustainLine ?? ''} ${p.specialLine ?? ''} ${p.usageRaw ?? ''} ${p.effectLine ?? ''}`);
  const lastingDuration = (text: string): DurationShorthand | 'sustainMinor' | 'sustainMove' | 'sustainStandard' => {
    if (sustainWord) {
      const w = sustainWord[1].toLowerCase();
      return w === 'move' ? 'sustainMove' : w === 'standard' ? 'sustainStandard' : 'sustainMinor';
    }
    return durationFrom(DURATION_RE.exec(text)?.[0] ?? null) ?? 'eont';
  };

  /**
   * Zones and conjurations are STRUCTURE, not riders: their creation,
   * extent and clock live on the `zone`/`conjure` Effect, so those
   * sentences are lifted out before the clause grammar runs and the rest
   * of the line is parsed normally (Session E clusters 2 and 6).
   */
  // S7 (summon.conjuration): set when the card's own attack is made from the conjuration it makes.
  let conjureOrigin = false;
  const conjureAttackActions = new WeakMap<object, 'free' | 'minor' | 'move' | 'standard'>();
  const parseRiderLine = (
    line: string, where: 'hit' | 'miss' | 'effect',
  ): { effects: Effect[]; notAutomated: string[] } => {
    const effects: Effect[] = [];
    const notAutomated: string[] = [];
    // 0.8.330 (tracker qLdaWFwqnQqech2BW79c — Hypnotism): a printed MENU — "Choose one of the following
    // effects:" and a bulleted list — is ONE branch, not every item. Hypnotism's Hit line ("• The target uses a free
    // action to make a melee basic attack against a creature of your choice, with a +4 power bonus to the attack roll.
    // • You slide the target up to 3 squares.") compiled to both items as siblings, so every hit made the enemy swing
    // AND slid it. The list is the grammar's `choose` with one option per bullet (the user's seat picks; every automatic
    // path takes the first, as the either/or reader's branches do). Each bullet is compiled whole by this same reader,
    // so a bullet that prints its own either/or, zone or move keeps it. A list whose items do not all compile to
    // something is REPORTED whole — applying some items, or all of them, is the defect this shape exists to stop.
    // The text before the head ("The target takes 1[W] extra damage from the triggering attack. Additionally, …" — A
    // Thousand Ways to Die) is an ordinary line. Only a head followed directly by bullets is read; a menu printed inline
    // ("Choose one of the following: Slide the target 2 squares, push or pull…") is left to the grammar as before.
    {
      const menu = CHOICE_MENU_HEAD.exec(line);
      const list = menu ? line.slice(menu.index + menu[0].length) : '';
      const items = menu && CHOICE_MENU_BULLET_AT_START.test(list)
        ? list.replace(CHOICE_MENU_BULLET_AT_START, '').split(CHOICE_MENU_BULLET).map(s => s.trim()).filter(Boolean) : [];
      if (menu && items.length >= 2) {
        const before = line.slice(0, menu.index).trim();
        if (before) {
          const r = parseRiderLine(before, where);
          effects.push(...r.effects);
          notAutomated.push(...r.notAutomated);
        }
        const options: Array<{ label: string; then: Effect[] }> = [];
        const itemNotes: string[] = [];
        for (const item of items) {
          // "Martial Favor: Until the end of your next turn, …" — a NAME before the item's words is its label, not a rule.
          const named = /^([A-Z][A-Za-z' -]{1,40}(?:\s*\([^)]*\))?):\s+(?=\S)/.exec(item);
          const body = named ? item.slice(named[0].length) : item;
          const r = parseRiderLine(body, where);
          if (!r.effects.length) { options.length = 0; break; }
          options.push({ label: item.replace(/[.\s]+$/, '').slice(0, 120), then: r.effects });
          itemNotes.push(...r.notAutomated);
        }
        if (options.length === items.length) {
          // A heal among the items keeps the Healing keyword's reach to an unconscious creature, which the card-level
          // pass below gives only to top-level heals (Soul Snatcher, Ritual Sacrifice had it as siblings).
          if (healsUnconscious(keywords)) for (const o of options) for (const e of o.then) if (e.kind === 'heal') e.allowUnconscious = true;
          effects.push({ kind: 'choose', who: 'self', then: [], options });
          notAutomated.push(...itemNotes);
        } else {
          notAutomated.push(`${menu[0].trim()} ${items.join(' / ')} (a menu whose items are not all read — not applied)`);
        }
        return { effects, notAutomated };
      }
    }
    /** 0.8.306: the zone a move lays behind it, hung on that move once the rest of the line has compiled. */
    let trailZone: MoveTrail | null = null;
    let sentences = line.split(SPLIT_AFTER_DOT_BANG).filter(s => s.trim());
    // 0.8.351 (O-GRAMMAR-A item 5): "When the target drops to 0 hit points, …" riders whose bodies are read whole (Bountiful
    // Portent's surge for you and the allies near it; Death's Bounty's zone, which had been laid at once) — before the zone
    // reader takes a drop-led zone sentence as the card's own zone.
    if (where !== 'miss') sentences = liftDropRiders(sentences, p.name, effects, notAutomated, t => parseZoneText(t, { keywords }));
    // 0.8.351 (O-GRAMMAR-C item 3): Fires of Life — the drop rider whose clock is the ongoing damage it rides.
    if (where !== 'miss') sentences = liftOngoingDropRiders(sentences, p.name, effects, t => parseEffectText(t, { ...effectCtx, who: where }));
    // 0.8.351 (O-GRAMMAR-A item 6): "roll a d20 whenever a melee attack hits you. On a roll of 10 or higher, you take half
    // damage from the attack." (Form of the Displacer Beast) — a standing trigger whose response happens on the roll.
    if (where === 'effect') sentences = liftChanceTriggers(sentences, p.name, effects, h => parseTriggerText(h) as never);
    // 0.8.351 (O-GRAMMAR-C item 3): Prophesied Strike, Inevitable Winter, Arrow of Ill Omen — the roll made by the engine.
    if (where !== 'miss') sentences = liftChanceMarks(sentences, p.name, effects, t => parseEffectText(t, { ...effectCtx, who: where }));

    // S3: the clock written as a sentence of its own — "You gain resist 5 to all damage, but grant combat
    // advantage to all attacks. This effect lasts until the end of the encounter, or until you end it as a
    // free action on your turn." (Brazen Assault; 153 elements say it this way). The sentence is not a
    // rider: it times the ones before it, so it is lifted here and passed as the line's duration. A
    // "…, or until you end it" tail is a control the engine does not offer yet and stays a note.
    let lineDuration: DurationShorthand | null = null;
    // 0.8.318 (owed round, Harmonious Thunder): the clock of a LINK between two targets ("… or until one of the targets
    // drops to 0 hit points") is the link's own and is read with it (`parseEffectText`), not lifted as the line's.
    const linkedTargets = sentences.some(s => /\beither (?:one )?of the targets takes damage\b/i.test(s));
    sentences = sentences.filter(s => {
      if (linkedTargets && /\buntil (?:one|either) of the targets drops to 0 hit points\b/i.test(s)) return true;
      const m = /^(?:this|the|these|that)\s+(?:effect|effects|benefit|benefits|bonus|penalty|resistance)\s+lasts?\s+((?:until|for the rest of)\s+[^.,]+)(,?\s*or until\s+[^.]+?)?\.?$/i.exec(s.trim());
      if (!m) return true;
      // Coverage batch 2: the "…, or until you end it as a free action on your turn" tail is the owner's EndEffect
      // control now (S6), so a list that reads whole is the line's clock; one that does not keeps the tail a note.
      const whole = m[2] ? durationListFrom(`${m[1]}${m[2]}`) : null;
      const d = whole ?? durationFrom(m[1]);
      if (!d) return true;
      lineDuration = d;
      if (m[2] && !whole) notAutomated.push(m[2].replace(/^,?\s*/, '').replace(/\.$/, ''));
      return false;
    });

    // A power with the Zone (or Wall) keyword says so in its own keywords —
    // a far better trigger than the prose, which varies ("creates a zone",
    // "the squares … become a zone", "the wall is difficult terrain").
    const zoneKeyword = keywords.includes('zone') || keywords.includes('wall');
    /**
     * A card that makes a lasting area need not use the word "zone" — the drow's Cloud of Darkness (FRPG) has
     * no Zone keyword and says "The burst creates a cloud of darkness that remains in place until the end of
     * your next turn." That IS a zone by the rules (an area effect that persists for a clock, RC p.??? "Zone"),
     * and it was landing whole in `notAutomated`: the cloud was never placed, so nothing was blinded and no
     * line of sight was blocked (tracker WllWOhELRMlguqjGtKps). The general shape is "creates a
     * <something> that remains/lasts/persists", with its clock in the same sentence.
     */
    // A card that conjures or summons says so in its keywords; its lasting thing is a creature-like occupant,
    // read by the conjuration branch below, so the widened shape never steals one.
    const conjures = keywords.includes('conjuration') || keywords.includes('summoning');
    const zi = sentences.findIndex(s => /\bcreates?\s+an?\s+(?:zone|wall)\b|\bbecomes?\s+an?\s+(?:zone|wall)\b/i.test(s)
      || (!conjures && /\bthe\s+(?:burst|blast|area|wall|power|attack)\s+creates?\s+an?\s+[a-z' -]{1,40}?\s+(?:that|which)\s+(?:remains|lasts|persists|stays)\b/i.test(s))
      || TRAILING_ZONE.test(s)
      || (zoneKeyword && /\b(?:zone|wall)\b/i.test(s))
      // 0.8.318 (tracker husVt8HhM8opz9xFBh6W — Wall of Smoke): an AREA WALL card's Effect line that
      // starts on "the wall" is about the wall the attack makes — "The wall of smoke lasts until the end of your next
      // turn. The squares of the wall are lightly obscured, and any creature that ends its turn in the wall takes
      // poison damage …" — though the card carries no Zone keyword. It had compiled as riders: the end-of-turn damage
      // landed at once on every target, and the clock and the smoke were reported unread.
      || (where === 'effect' && area.kind === 'wall' && !conjures && /^the wall\b/i.test(s.trim())));
    if (zi >= 0) {
      // 0.8.306: a trail is usually printed as ONE CLAUSE of a longer sentence ("During this movement, any enemy
      // that hits you takes fire damage …, and each square you leave is filled with fire until the end of your
      // next turn" — Steps of Grasping Fire). The zone starts at that clause, and what stands before it is an
      // ordinary rider of the line, not part of the zone.
      const trailStart = TRAILING_ZONE.test(sentences[zi])
        ? /^([\s\S]*?)[,;]?\s*(?:and\s+)?(?=(?:each|every|the|any)\s+squares?\s+(?:that\s+)?you\s+(?:leave|vacate)\b)/i.exec(sentences[zi])
        : null;
      const trailHead = trailStart && trailStart[1].trim() ? `${trailStart[1].trim().replace(/[,;]+$/, '')}.` : null;
      const zoneText = [trailHead ? sentences[zi].slice(trailStart![0].length) : sentences[zi], ...sentences.slice(zi + 1)].join(' ');
      // 0.8.365 (lane Z — "zones the table does not read"): the zone's sentences read by kind first (zoneKinds1206), as the
      // by-hand table reads them; the power's own lines and the zone's actions, lifted whole, are said as before.
      const z = parseZoneText(zoneText, { keywords, split: true });
      // 0.8.365 (lane Z3): an action read into what it does (`do`) is laid on the bar while the zone stands (engine
      // zoneActs1206Engine.ts); one said only keeps its reason.
      notAutomated.push(...z.notAutomated, ...(z.own ?? []), ...(z.actions ?? []).filter(a => !a.do || a.why).map(a => (a.do ? `${a.text} — ${a.why}` : a.why ? `${a.text} — by hand: ${a.why}` : a.text)));
      // 0.8.330: the parenthetical spelling ("(a creature can take this damage only once per turn)") was taken out of the
      // line by the usage lift; it is the zone's rule all the same.
      if (ZONE_ONCE_PER_TURN.test(p.effectLine ?? '')) (z.effects as ZoneEffects).oncePerTurn = true;
      // S6 (zone.special): "The attack creates a zone of shielding light in a close burst 2." (Numinous Shield) —
      // the zone's own extent, printed in the sentence, beats the card's range line.
      const printed = /\bin an?\s+(close burst|area burst|close blast)\s+(\d+)\b/i.exec(zoneText);
      // 0.8.311 (Flame Seed): "the squares adjacent to the target become a fiery zone" — a burst 1
      // around the target where it stands, minus its own square; the card's range line (Ranged 10) is not its shape.
      const aroundTarget = /\bsquares adjacent to (?:the target|it|the primary target) become\b/i.test(zoneText);
      // 0.8.351 (O-GRAMMAR-A item 4 — Incendiary Cloud: "The target's space and each square adjacent to it become a zone that
      // lasts until the end of your next turn"): the target's own square is IN the zone — a burst 1 around it. The sentence
      // had been a note and the zone was laid on the target's square alone (the card's range line as its shape), so it
      // could not grow on the Sustain line either.
      const spaceAndAround = /^the target's space and (?:each|every|all) squares? adjacent to (?:it|the target) becomes? an? (?:[a-z' -]+ )?zone\b/i.test(zoneText.trim());
      if (spaceAndAround) for (let i = notAutomated.length - 1; i >= 0; i--) if (/^the target's space and (?:each|every|all) squares? adjacent to/i.test(notAutomated[i])) notAutomated.splice(i, 1);
      // 0.8.353 (O-GRAMMAR-E item 2 — Hero's Beacon: "a zone of bright light in a burst 2 centered on the target"): that burst,
      // anchored on the target (it had taken the card's melee reach as its shape).
      const onTarget = burstCenteredOnTarget(zoneText);
      const zoneShape: AreaSpec = onTarget != null ? { kind: 'closeBurst', size: onTarget } : aroundTarget || spaceAndAround ? { kind: 'closeBurst', size: 1 } : printed
        ? (printed[1].toLowerCase() === 'area burst' ? { kind: 'areaBurst', size: parseInt(printed[2], 10), within: area.kind === 'areaBurst' ? area.within : 10 }
          : printed[1].toLowerCase() === 'close blast' ? { kind: 'closeBlast', size: parseInt(printed[2], 10) }
          : { kind: 'closeBurst', size: parseInt(printed[2], 10) })
        : area;
      // 0.8.306 (Salamander Charge): "The squares you leave become a zone …" is a zone the MOVE
      // lays behind it, not one placed where the move starts. It is held here and hung on the move the rest of
      // the line compiles to, so the engine can fill its cells from the squares actually left; with no move to
      // hang it on it is placed the old way and the mismatch is reported.
      const zoneDuration = lastingDuration(zoneText);
      const sustained = zoneDuration === 'sustainMinor' || zoneDuration === 'sustainMove' || zoneDuration === 'sustainStandard';
      if (TRAILING_ZONE.test(zoneText) && !sustained) {
        trailZone = { effects: z.effects as ZoneEffects, duration: zoneDuration, label: p.name };
      } else {
        // S6 (zone.special): a zone that follows a creature, and one the owner can dismiss, carry it on the effect.
        effects.push({
          kind: 'zone', shape: zoneShape, effects: z.effects as ZoneEffects,
          duration: zoneDuration, label: p.name,
          ...(z.follows ? { follows: z.follows } : {}), ...(z.endAs ? { endAs: z.endAs } : {}),
          ...(aroundTarget ? { anchor: 'target' as const, excludeCenter: true } : spaceAndAround || onTarget != null ? { anchor: 'target' as const } : {}),
          // 0.8.348 (D-GRAMMAR items 2 and 5): the own-turn dismissal, the owner's "until the zone ends" conditions (a zone
          // that follows its owner only), the zone's own growth (a burst only).
          ...(z.endAs && z.endOwnTurn ? { endOwnTurn: true } : {}),
          ...(z.ownerConditions && z.follows === 'self' ? { ownerConditions: z.ownerConditions } : {}),
          ...(z.grow && (zoneShape.kind === 'closeBurst' || zoneShape.kind === 'areaBurst') ? { grow: z.grow } : {}),
          // 0.8.351 (O-GRAMMAR-A item 2): the clauses for a second side (their own `whileInside` under their own filter).
          ...(z.sides?.length ? { sides: z.sides } : {}),
        });
        if (z.ownerConditions && z.follows !== 'self' && z.ownerConditionText) notAutomated.push(z.ownerConditionText);
        if (z.grow && zoneShape.kind !== 'closeBurst' && zoneShape.kind !== 'areaBurst') notAutomated.push('the zone grows at the end of your turn — only a burst zone is resized by the engine');
      }
      sentences = [...sentences.slice(0, zi), ...(trailHead ? [trailHead] : [])];
    } else {
      const ci = sentences.findIndex(s => /\b(?:you\s+)?conjures?\b/i.test(s));
      // 0.8.367 (lane S): the summoning sentence is "You summon …", or on the artificer's cards "You create a <size>
      // <creature> in an unoccupied square" and "You throw a melee weapon you are holding into an unoccupied square"
      // (parseSummonText) — the Summoning keyword is what makes either a summoned creature.
      const si = keywords.includes('summoning') ? sentences.findIndex(s => /\byou\s+summon\b/i.test(s)
        || /\byou\s+create\s+(?:an?|one|two|three)\s+(?:(?:tiny|small|medium|large|huge|gargantuan)\s+)?[a-z' -]+?\s+in\s+(?:an?\s+)?unoccupied\b/i.test(s)
        || /\byou\s+(?:throw|toss|hurl|release)\s+(?:a|an|the|one|your)\s+[a-z' -]+?\s+(?:you are holding\s+)?(?:in|into)\s+an?\s+unoccupied\b/i.test(s)) : -1;
      if (ci >= 0) {
        const conjureText = sentences.slice(ci).join(' ');
        // S7 (summon.conjuration / summon.spiritCompanion): what the conjuration IS — its clock, the owner's leave
        // to move it and dismiss it, what it can take, what it does around it, whom it blocks, whether it is the
        // spirit companion — is read by the conjuration reader; every other sentence stays a rider (or a note).
        const cj = parseConjurationText(conjureText, { level: ctx.level, keywords });
        cj.notAutomated.forEach(note);
        const spirit = cj.companion === 'spirit';
        // A conjuration placed "in an unoccupied square" stands in ONE square at the origin the use picks; its
        // range line is how far away that square may be. A shaped one (a wall) keeps its footprint.
        const oneSquare = /\bin an unoccupied (?:square|space)\b|\boccupies (?:its|one|a) square\b/i.test(conjureText) || spirit;
        const conjure: Extract<Effect, { kind: 'conjure' }> = {
          kind: 'conjure', label: spirit ? 'spirit companion' : (cj.label && !/\b(?:duplicate|illusion|illusory)\b/i.test(cj.label) ? p.name : p.name),
          ...(area.kind !== 'personal' && !oneSquare ? { shape: area } : {}),
          ...(oneSquare && /\bin an unoccupied (?:square|space)\b/i.test(conjureText) && area.kind === 'ranged'
            ? { placement: { range: area.range, unoccupied: true as const } } : {}),
          duration: sustainWord ? lastingDuration(conjureText) : (cj.duration ?? (spirit ? 'encounter' : lastingDuration(conjureText))),
          ...(spirit ? { companion: 'spirit' as const } : {}),
          ...(cj.move ? { move: cj.move } : {}),
          ...(cj.endAs ? { endAs: cj.endAs } : {}),
          ...(cj.attackable ? { attackable: cj.attackable } : {}),
          ...(cj.aura ? { aura: cj.aura } : {}),
          ...(cj.blocks ? { blocks: cj.blocks } : {}),
        };
        effects.push(conjure);
        if (where === 'effect' && cj.attackAction) conjureAttackActions.set(conjure, cj.attackAction);
        // The card's own attack made from the conjuration ("One creature adjacent to the flaming sphere").
        if (/\b(?:adjacent to|within \d+ squares? of) the\b/i.test(p.target ?? '') && !/\byou\b/i.test(p.target ?? '')) conjureOrigin = true;
        // A conjuration's command lines: its move ("Move Action: The hand moves up to 5 squares in any direction").
        for (const cmd of p.commandLines ?? []) {
          const act = commandActionOf(cmd.action);
          const mv = /\b(?:moves?|flies|fly)\s+(?:up to\s+)?(\d+)\s+squares?\b/i.exec(cmd.text);
          const last = effects[effects.length - 1];
          if (mv && act && last.kind === 'conjure' && !last.move) last.move = { squares: parseInt(mv[1], 10), cost: act === 'minor' || act === 'free' || act === 'standard' ? act : 'move' };
          else note(`${p.name}: ${cmd.action.trim()}: ${cmd.text}`);
        }
        sentences = [...sentences.slice(0, ci), ...cj.rest];
      } else if (si >= 0) {
        // S7 (summon.summon): "You summon a Medium succubus in an unoccupied space within range. The succubus has
        // speed 6, fly 6, and resist 10 fire. You can give the succubus the following special command." — the
        // summon's stat line, its commands from the card's command fields, its Intrinsic Nature and the summoner's
        // Symbiosis. The summoning rules' blanks (hit points, defenses, abilities) are the engine's to fill.
        const st = parseSummonText(sentences.slice(si).join(' '), { name: p.name });
        if (st) {
          st.notAutomated.forEach(note);
          const label = st.label;
          const shown = summonShownName(label, p.name);
          const powers = compileSummonCommands(p, ctx, label, keywords, note, { reach: st.reach, shown });
          const traits = st.traits.slice();
          const monster: MonsterSetup = {
            kind: 'monster', id: `summon-${label.replace(/[^a-z0-9]+/g, '-')}`, name: shown, side: 'party', controller: 'host',
            pos: { x: 0, y: 0, elev: 0 }, level: ctx.level, role: null, groupRole: 'standard', size: st.size ?? 'medium',
            maxHp: 0, speed: st.speed ?? 6, ...(st.speeds ? { speeds: st.speeds } : {}),
            defenses: { ac: 0, fort: 0, ref: 0, will: 0 }, powers,
            passives: { ...(traits.length ? { traits } : {}), ...(st.resist.length ? { resist: st.resist } : {}) },
            ...(Object.keys(st.defenseBonus).length ? { modifiers: Object.entries(st.defenseBonus).map(([k, v]) => ({ source: p.name, applies: 'defense' as const, type: 'untyped' as const, value: v, predicate: { kind: 'always' as const }, defenses: [k as DefenseKey] })) } : {}),
          };
          st.rest = creatureSentences(st.rest, label, monster, ctx, keywords, note);
          const intrinsic: Effect[] = [];
          if (p.intrinsicLine) {
            // "If you haven't given the succubus any commands by the end of your turn, it shifts 1 square…" — the
            // head IS the intrinsic's own trigger (the engine runs it at the summoner's turn end when no command was
            // given); what follows is the body.
            const body = p.intrinsicLine.replace(/^\s*if you (?:haven't|have not|didn't|did not|don't|do not) (?:given?|issued?|commanded?) (?:the |your |a |any )?[a-z' -]*?\s*(?:any |a )?commands?\s*(?:by|at|before|during) the end of your turn,?\s*/i, '');
            const r = parseEffectText(applyLevelScaling(body, ctx.level), { who: 'trait', sourceLabel: p.name, keywords, objectName: label });
            intrinsic.push(...r.effects);
            r.notAutomated.forEach(n => note(`Intrinsic Nature: ${n}`));
          }
          const symbiosis: Effect[] = [];
          if (p.symbiosisLine) {
            // The Symbiosis is what the SUMMONER has while the creature stands — a standing bonus ("you gain a +2
            // power bonus to AC") or a trigger sentence ("each creature that hits you with a melee attack takes 5
            // fire damage"). A trigger sentence is a feature-style rule the rider grammar would read as an immediate
            // effect on the summoner (the rows stage's finding), so it is reported whole, never half-applied.
            const body = p.symbiosisLine.replace(/^\s*while (?:the |your )?(?:summoned )?[a-z' -]+? (?:is|are|remains?) (?:present|summoned|alive|in play)[,:]?\s*/i, '');
            const standing = parseStandingModifier(applyLevelScaling(body, ctx.level), { sourceLabel: p.name, level: ctx.level });
            if (standing && standing.modifiers.length > 0 && !standing.residue && !standing.unslotted) {
              for (const modifier of standing.modifiers) symbiosis.push({ kind: 'modifier', modifier: { ...modifier, source: p.name }, duration: 'encounter', who: 'self' });
            } else if (/\b(?:whenever|when|if|each (?:creature|enemy|ally) (?:that|who)|any (?:creature|enemy|ally) (?:that|who))\b/i.test(body)) {
              note(`Symbiosis: ${body.replace(/\.$/, '')}`);
            } else {
              const r = parseEffectText(applyLevelScaling(body, ctx.level), { who: 'trait', sourceLabel: p.name, keywords, lineDuration: 'encounter' });
              symbiosis.push(...r.effects);
              r.notAutomated.forEach(n => note(`Symbiosis: ${n}`));
            }
          }
          effects.push({
            kind: 'summon', label, monster, duration: 'encounter',
            ...(st.count > 1 ? { count: st.count } : {}),
            // 0.8.367 (lane S): "appears in an unoccupied square within range" — the seat picks the square, as for a
            // conjuration (`placementOf`), within the card's range.
            ...(area.kind === 'ranged' ? { placement: { range: area.range, unoccupied: true as const } } : {}),
            shared: { hp: 'bloodied', defenses: 'owner', loseSurgeOnDrop: !st.noSurgeLoss, ...(st.loseSurgeOnLast ? { loseSurgeOnLast: true } : {}) },
            ...(intrinsic.length ? { intrinsic } : {}),
            ...(symbiosis.length ? { symbiosis } : {}),
            ...(st.firstCommandFree ? { firstCommandFree: true } : {}),
            ...(st.commandAll ? { commandAll: true } : {}),
          });
          sentences = [...sentences.slice(0, si), ...st.rest];
        }
      } else {
        // A command line on a card that summons and conjures nothing is a rule the card owns: reported, never silent.
        for (const cmd of p.commandLines ?? []) note(`${cmd.action.trim()}: ${cmd.text}`);
      }
    }

    // 0.8.315 (Guardian's Counter): an IMMEDIATE INTERRUPT's Effect line may end by saying when the
    // rest of it happens — "After the attack is resolved, you can make a basic attack against the attacker."
    // An interrupt runs before its triggering action finishes (RC p.236), so every sentence of the card used to
    // resolve inside the window and the granted swing landed BEFORE the swing it answers. Such a sentence is
    // lifted here and compiled into an `afterTriggeringAttack` wrapper the engine parks on the triggering
    // attack. TWELVE interrupt cards print it as the head of a sentence and are read here (Angelic Visage,
    // Assassin's Defense, Battle Riding, Catch the Wind, Dragonshard Shield, Endure Torment, Energy Conversion,
    // Guardian's Counter, Harper's Healing Boon, Mantis Dodge, Moment of Peril, Watch Out!). NOT ONE of the
    // thirteen interrupt cards that print the phrase has an Attack line of its own, so "the attack" is always
    // the TRIGGERING one — which is what this reader assumes. The thirteenth, Blazing Reprisal, prints it as a
    // trailing qualifier instead ("the target takes fire damage … after the attack is resolved") and the
    // anchored head below does not match it: its damage still lands inside the window, and that gap stands.
    // On any other action type the words describe the order the engine already has, so nothing is lifted.
    const afterAttackSentences: string[] = [];
    if (where === 'effect' && actionFrom(p) === 'immediateInterrupt') {
      const keep: string[] = [];
      for (const s of sentences) (AFTER_ATTACK_HEAD.test(s.trim()) ? afterAttackSentences : keep).push(s);
      if (afterAttackSentences.length) sentences = keep;
    }

    const rest = sentences.join(' ').trim();
    if (rest) {
      const parseInto = (text: string, out: Effect[], notes: string[]): void => {
        const r = parsePcRecoveryText(text, { ...effectCtx, who: where, ...(lineDuration ? { lineDuration } : {}) });
        out.push(...r.effects);
        notes.push(...r.notAutomated);
      };
      // pass69 (GAP-7): a printed "EITHER x OR y" is ONE branch, not two riders.
      //
      // "In addition, you can either slide the target a number of squares up to 3 + your Charisma modifier or
      // knock the target prone." (Command, PHB Cleric Attack 3) used to compile to a `forcedMove` and a
      // `knockProne` as unconditional siblings, and the engine applied BOTH with an empty `notAutomated` and
      // nothing in the log — a free extra effect on every use. The sentence compiles to the grammar's `choose`
      // shape with one entry per printed alternative instead (the engine takes the first and says which it did
      // not take; ENGINE-SEMANTICS.md records the adjudication).
      //
      // The shape is read GENERALLY, not for one card: any "<subject> can/may (choose to) either … or …" or
      // "<subject> chooses either to … or to …" sentence, on a Hit, Miss or Effect line. The split point is
      // found by trying each " or " in turn and keeping the first where BOTH halves compile to at least one
      // effect with no note of their own — so a sentence whose "or" belongs to a value phrase ("Strength or
      // Charisma modifier damage") is not cut. A sentence that matches the shape but where no split compiles
      // is REPORTED, never applied twice: the honest outcome when the branches are outside the grammar.
      // 0.8.314: "You shift 1 square or move 3 squares" — the same choice without the word "either".
      //   null      the sentence is not this shape at all; the grammar reads it exactly as it always did.
      //   'report'  it IS the shape, but a half is not one plain movement (a three-way "or", a rider hanging
      //             off one branch) — the sentence is reported whole, because applying every half is the
      //             defect this shape exists to stop.
      //   branches  the two printed alternatives, one movement each.
      const moveChoiceBranches = (sentence: string): Array<{ label: string; then: Effect[] }> | 'report' | null => {
        const m = OR_MOVE_SHAPE.exec(sentence);
        if (!m) return null;
        const subject = m[1].trim();
        const out: Array<{ label: string; then: Effect[] }> = [];
        for (const half of [m[2].trim(), m[3].trim()]) {
          const fx: Effect[] = []; const notes: string[] = [];
          parseInto(`${subject} ${half}`, fx, notes);
          if (notes.length > 0 || fx.length !== 1 || !LONE_MOVE_KINDS.has(fx[0].kind)) return 'report';
          out.push({ label: half, then: fx });
        }
        return out;
      };
      if (sentences.some(sentence => EITHER_OR_SHAPE.exec(sentence) ?? moveChoiceBranches(sentence))) {
        for (const sentence of sentences) {
          const m = EITHER_OR_SHAPE.exec(sentence);
          const moves = m ? null : moveChoiceBranches(sentence);
          if (moves === 'report') { notAutomated.push(sentence.trim()); continue; }
          if (moves) {
            const who = (moves[0].then[0] as { who?: EffectWho }).who ?? (where === 'hit' ? 'target' : 'self');
            effects.push({
              kind: 'choose',
              who,
              then: [],
              options: moves,
              // 0.8.312's precedent (schema 75, Iron Resurgence): a branch that is the TARGET's to take opens
              // for the target's seat, not the attacker's.
              ...(who === 'target' ? { decider: 'target' as const } : {}),
            });
            continue;
          }
          if (!m) { parseInto(sentence, effects, notAutomated); continue; }
          // The shape has two spellings, so the groups arrive in one half or the other.
          const head = (m[1] ?? m[4] ?? '').replace(/[\s,;]*\b(?:and|but|then)?[\s,;]*$/i, '').trim();
          // Coverage batch 1: a choice made AT a turn boundary ("Until the stance ends, at the start of your turn you can
          // either slide each ally … or slide each enemy …" — Unequaled Command) is not made when the power resolves;
          // lifting it here chose once, at once. Reported whole until the boundary reader takes a choice.
          if (/\bat the (?:start|end) of\b/i.test(head)) { notAutomated.push(sentence.trim()); continue; }
          // Coverage batch 3: …and so is a choice a TRIGGER offers ("Until the end of the encounter, whenever you hit the
          // target with a ranged attack, one ally adjacent to it can either make a melee basic attack … or shift …" —
          // Create Opportunity): it had been lifted out of its head and offered when the power was used, to the target.
          // The head is reported (the clause grammar's note) and the choice is not applied.
          if (/\b(?:when|whenever|each time|every time|any time|the (?:first|second|third|next) time)\b/i.test(head)) { parseInto(head, [], notAutomated); continue; }
          const subject = (m[2] ?? m[5] ?? 'you').trim();
          const body = (m[3] ?? m[6] ?? '').replace(/[.\s]+$/, '');
          const branches = eitherBranches(subject, body, (text) => {
            const out: Effect[] = []; const notes: string[] = [];
            parseInto(text, out, notes);
            return { effects: out, notAutomated: notes };
          });
          if (head) parseInto(head, effects, notAutomated);
          if (!branches) { notAutomated.push(sentence.trim()); continue; }
          effects.push({
            kind: 'choose',
            who: (branches[0].then[0] as { who?: EffectWho } | undefined)?.who ?? (where === 'hit' ? 'target' : 'self'),
            then: [],
            options: branches,
          });
        }
        // pass69 residual 4 — a printed either/or no longer has to be the LAST rider of its list.
        //
        // The S2 note that used to stand here REPORTED a trailing rider instead of holding it, because the
        // `chooseEffect` window returned without pausing and the rest of the list ran while the seat was still
        // being asked. The window now suspends the list the way a move window does (`applyEffects` parks the
        // remainder on the decision; `applyPendingEffect` runs it once the branch is taken), so the trailing
        // riders wait for the answer on their own and there is nothing left to report.
      } else {
        parseInto(rest, effects, notAutomated);
      }
    }
    // The deferred clauses, in printed order, after everything the window itself does.
    for (const sentence of afterAttackSentences) {
      const body = sentence.trim().replace(AFTER_ATTACK_HEAD, '').trim();
      const fx: Effect[] = []; const notes: string[] = [];
      const r = parsePcRecoveryText(body, { ...effectCtx, who: where, ...(lineDuration ? { lineDuration } : {}) });
      fx.push(...r.effects); notes.push(...r.notAutomated);
      if (!fx.length) { notAutomated.push(sentence.trim()); continue; }
      notAutomated.push(...notes);
      // "you CAN make a basic attack" is the owner's call. An effect that already carries its own `optional`
      // (a move a seat is asked to aim, or to decline) is not asked twice: the wrapper leaves it alone.
      const optional = /^you\s+(?:can|may)\b/i.test(body)
        && !fx.some(e => (e as { optional?: boolean }).optional === true);
      effects.push({ kind: 'afterTriggeringAttack', then: fx, ...(optional ? { optional: true } : {}), label: p.name, text: body.replace(/\s*\.$/, '') });
    }
    if (trailZone) {
      // The move the trail belongs to is the LAST walk or shift the line describes ("You move up to your
      // speed. The squares you leave become a zone…"). Only a walk or a shift leaves a trail — a teleport
      // leaves no squares behind — so a line with neither keeps the sentence as a note instead of dropping it.
      const host = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'move' | 'shift' }> => e.kind === 'move' || e.kind === 'shift');
      if (host) host.trail = trailZone;
      else notAutomated.push(`${trailZone.label ?? p.name}: the squares you leave become a zone, but the line describes no move to leave them`);
    }
    return { effects, notAutomated };
  };

  // ── attack ────────────────────────────────────────────────────────────
  const hasAttackLine = !!(p.attackLine || p.targetDefense);
  let attack: PowerDef['attack'];
  // The sheet's number or nothing: an attack bonus is never invented here.
  // "Primary ability vs. AC" is substituted above so the SHEET can resolve it
  // (usePowerUsage does the same substitution before its math, B1).
  const attackBonus = p.computedAttackBonus;
  const primaryAttackParts = parseAttackLine(attackLine, ctx.level);
  /** The sheet supplies one fully resolved primary total. Nested stages use
   *  the same proficiency, enhancement, equipment and runtime riders, so
   *  only their printed ability and inline flat terms differ from primary. */
  const stageAttackBonus = (parts: NonNullable<ReturnType<typeof parseAttackLine>>, stageLabel: string): number => {
    if (attackBonus == null) return 0;
    if (!primaryAttackParts) {
      note(`${stageLabel} attack bonus kept the primary total (${attackBonus}) because the primary attack line could not be resolved for a stage delta`);
      return attackBonus;
    }
    const bestMod = (abilities: string[]): number | null => {
      const values = abilities
        .map(ability => ctx.abilities[ability as AbilityKey])
        .filter((score): score is number => score != null)
        .map(score => mod(score));
      return values.length ? Math.max(...values) : null;
    };
    const primaryMod = bestMod(primaryAttackParts.abilities);
    const nestedMod = bestMod(parts.abilities);
    if (primaryMod == null || nestedMod == null) {
      note(`${stageLabel} attack bonus kept the primary total (${attackBonus}) because its ability delta could not be resolved`);
      return attackBonus;
    }
    return attackBonus + (nestedMod - primaryMod) + (parts.inlineBonus - primaryAttackParts.inlineBonus);
  };
  if (hasAttackLine) {
    if (attackBonus == null) note('no computed attack bonus — the sheet could not resolve this attack');
    attack = {
      vs: defenseFrom({ ...p, attackLine }),
      bonus: attackBonus ?? 0,
      kind,
      ...(keywords.includes('weapon') ? { weapon: true } : {}),
      ...(keywords.includes('implement') ? { implement: true } : {}),
      // 0.8.309: "Strength vs. AC (MAIN WEAPON)" — the hand the card marks for this swing.
      ...(parseAttackLine(attackLine, ctx.level)?.hand ? { hand: parseAttackLine(attackLine, ctx.level)!.hand } : {}),
    };
    // 0.8.353 (T-TARGET, Split the Tree): "Make two attack rolls, take the higher result, and apply it to both targets" —
    // the sentence had been dropped without a note. One reader for the family (`readAttackRolls`); a shape it cannot
    // make (a different weapon per roll, three rolls with damage by how many hit, an unread condition) is reported.
    const rollsRead = readAttackRolls(attackLine, phrase => predicateFrom(phrase) ?? scopePredicate(phrase));
    if (rollsRead.rolls) attack.rolls = rollsRead.rolls;
    else if (rollsRead.unread) note(`attack line: "${rollsRead.unread}" — the extra attack rolls are not made (one roll per target)`);
    // 0.8.317 (E1, the 0.8.317 round-1 residual): a "(melee) or … (ranged)" card compiled to its MELEE half keeps the
    // other half's numbers too, for the throw (`thrownHalf`, engine/attack.ts). "Strength vs. AC (melee) or Dexterity
    // vs. AC (ranged)" rolls Dexterity when the dagger is thrown; the resolved total differs from the melee one only
    // by the two abilities and any inline bonus, exactly the delta a secondary stage is measured with.
    const rangedAttack = delivery === 'melee' && attackBonus != null ? pickBracketed(p.attackLine, 'ranged') : null;
    if (rangedAttack && rangedAttack !== attackLine && primaryAttackParts) {
      const rp = parseAttackLine(rangedAttack, ctx.level);
      const best = (abilities: string[]): number | null => {
        const vals = abilities.map(a => ctx.abilities[a as AbilityKey]).filter((s): s is number => s != null).map(mod);
        return vals.length ? Math.max(...vals) : null;
      };
      const mMod = best(primaryAttackParts.abilities), rMod = rp ? best(rp.abilities) : null;
      if (rp && mMod != null && rMod != null) {
        const rangedHit = parseDamageLine(pickBracketed(applyLevelScaling(restoreDamageWord(p.hitLine), ctx.level), 'ranged'));
        const meleeHit = parseDamageLine(hitLine);
        const rAbility = rangedHit?.abilityGroups[0]?.[0] as AbilityKey | undefined;
        const mAbility = meleeHit?.abilityGroups[0]?.[0] as AbilityKey | undefined;
        attack.rangedHalf = {
          bonus: attackBonus! + (rMod - mMod) + (rp.inlineBonus - primaryAttackParts.inlineBonus),
          ...(rAbility && rAbility !== mAbility ? { damageAbility: rAbility } : {}),
        };
      }
    }
  }

  // ── hit ───────────────────────────────────────────────────────────────
  const hit: Effect[] = [];
  const types = damageTypesFor(hitLine, keywords, [p.missLine, p.effectLine].filter(Boolean).join(" "));
  let damage: DamageSpec | null = null;
  if (p.computedDamageExpression) {
    // The sheet already substituted [W], ability mods, enhancement and
    // feat damage — re-deriving them here would double-count.
    // 0.8.323 (ql0wzQuqhevkvbTuZEGh): but the head of that number IS the weapon's dice when the card
    // printed [W] — marked so the engine rolls it under the wielded weapon's brutal rule. The expression itself is
    // untouched (same string, same dice drawn); only a 1 on a brutal weapon's die is rerolled, as the property says.
    const printedW = parseDamageLine(hitLine)?.wCount != null && /^\s*\d+d\d+/i.test(p.computedDamageExpression);
    damage = { dice: p.computedDamageExpression, type: types, ...(printedW ? { weaponHead: true } : {}) };
  } else {
    const d = parseDamageLine(hitLine);
    if (d && (d.wCount != null || d.flatDice || d.abilityGroups.length > 0 || d.flatBonus > 0)) {
      const groups = d.abilityGroups;
      const best = (g: string[]): AbilityKey => g
        .map(a => a as AbilityKey)
        .reduce((a, b) => (mod(ctx.abilities[b] ?? 10) > mod(ctx.abilities[a] ?? 10) ? b : a));
      // DamageSpec carries ONE ability, but the extra groups are the same
      // character's modifiers — the sheet resolved them to numbers and so
      // do we ("1[W] + Dex modifier + Cha modifier" → ability dex, flat +3).
      const extraMods = groups.slice(1)
        .reduce((s, g) => s + Math.max(0, mod(ctx.abilities[best(g)] ?? 10)), 0);
      const diceParts = [d.flatDice, ...d.extraDice].filter((x): x is string => !!x);
      const flat = d.flatBonus + extraMods;
      damage = {
        ...(d.wCount != null ? { weaponDice: d.wCount } : {}),
        // 0.8.309: the hand each `[W]` term is rolled with ("2[W] + 1[W] (off-hand weapon) + …"). One unmarked
        // term is the plain main-hand expression every card has always compiled to, so nothing is carried then.
        ...(handedTerms(d.wTerms) ? { weaponTerms: d.wTerms } : {}),
        ...(d.wTerms.length === 1 && d.wTerms[0].hand ? { hand: d.wTerms[0].hand } : {}),
        ...(diceParts.length > 0 ? { dice: diceParts.join('+') } : {}),
        ...(groups.length > 0 ? { ability: best(groups[0]) } : {}),
        // S3 (damage.eitherAbility): "Strength or Charisma modifier damage" — the engine adds the higher of
        // the two at the table (the sheet's best-of stays in `ability` for readers that know only it).
        ...(groups[0]?.length > 1 ? { abilityAny: groups[0] as AbilityKey[] } : {}),
        // 0.8.351 (B-RULES2): "twice Intelligence modifier damage" — a 21st-level tier on an ability-only head.
        ...(d.abilityFactor && d.abilityFactor !== 1 && groups.length > 0 ? { abilityFactor: d.abilityFactor } : {}),
        ...(flat > 0 ? { flat } : {}),
        type: types,
      };
    }
  }
  if (damage) hit.push({ kind: 'damage', damage });
  // 0.8.330 (Thunder of Judgment, hero_not_automated: "1d6 + Wisdom modifier thunder damage, or 2d6 + Wisdom modifier
  // thunder damage if you target only one creature"): the Hit line's damage with a printed ALTERNATE right behind it
  // — "…, or Y damage if <state>". The engine has swapped a damage spec on a predicate since Appendix D #6
  // (`DamageSpec.alternates`, `resolveDamageSpec`), but only the monster compiler wrote one. Read here when the state
  // is one the predicate grammar knows (`predicateFrom`: "you target only one creature" is `self.targetCount`
  // 1..1, "the target is bloodied", "no creatures are adjacent to the target", "either you or the target is
  // bloodied", "at least two of your allies are adjacent to the target") and the alternate is the same roll with
  // other dice — the same ability and the same damage type — so the sheet's number can be rebased onto it
  // (`rebaseSheetDamage`, as an augment tier's is). Corpus: 17 PC powers print "…damage, or Y damage if/to …";
  // the rest stay notes (a state the grammar does not know, a different ability or type, a sheet number that does
  // not rebase).
  let altCut = 0;
  if (damage) {
    const rest = stripDamageClause(hitLine);
    const alt = /^or\s+([^.;]*?\bdamage)\s+(?:if|when)\s+([^.;]+?)\s*(?=[.;]|$)/i.exec(rest);
    const predicate = alt ? predicateFrom(alt[2]) : null;
    const altTypes = alt ? damageTypesFor(alt[1], []) : [];
    if (alt && predicate && predicate.kind !== 'manual' && (altTypes.length === 0 || altTypes.join() === damage.type.join())) {
      let swap: { dice?: string; weaponDice?: number } | null = null;
      if (p.computedDamageExpression) {
        const rebased = rebaseSheetDamage(p.computedDamageExpression, hitLine, alt[1], ctx, keywords, keywords);
        if (rebased?.expr && /d\d/i.test(rebased.expr)) swap = { dice: rebased.expr };
      } else {
        const b = parseDamageLine(hitLine), a = parseDamageLine(alt[1]);
        if (b && a && JSON.stringify(a.abilityGroups) === JSON.stringify(b.abilityGroups) && a.flatBonus === b.flatBonus && !a.wTerms.some(t => t.hand)
          && (a.wCount != null || a.flatDice)) {
          swap = { ...(a.wCount != null ? { weaponDice: a.wCount } : {}), ...(a.flatDice ? { dice: [a.flatDice, ...a.extraDice].join('+') } : {}) };
        }
      }
      if (swap) {
        damage.alternates = [...(damage.alternates ?? []), { predicate, ...swap }];
        altCut = alt[0].length;
      }
    }
  }

  // ── secondary / tertiary stages ───────────────────────────────────────
  // The compendium keys these by INDENTING the field name (" Secondary
  // Attack", " Hit", "  Hit"); the sheet passes them through verbatim.
  const stage = (
    suffix: string, atkLine: string | null | undefined, tgtLine: string | null | undefined,
    hLine: string | null | undefined, mLine: string | null | undefined, eLine: string | null | undefined,
    typeLine?: string | null,
  ): PowerDef | undefined => {
    if (!atkLine) return undefined;
    // 0.8.317 (E1 — the 0.8.309 residual "five beast-companion secondary attacks compile no secondary"): "Secondary
    // Attack: Beast's attack bonus vs. AC" is the BEAST's swing. It was reported ("secondary attack not understood")
    // and the card lost its second attack. The stage is compiled with the beast as its maker (`attack.companion`):
    // the engine hands it to the owner's beast, which rolls its own bonus, its own [B] die and its own modifiers.
    const beastLine = BEAST_ATTACK_LINE.exec(atkLine);
    if (beastLine) {
      const flatBonus = beastLine[2] ? (beastLine[1] === '-' ? -1 : 1) * parseInt(beastLine[2], 10) : 0;
      const def = beastLine[3].toLowerCase();
      const vs: DefenseKey = def.startsWith('fort') ? 'fort' : def.startsWith('ref') ? 'ref' : def.startsWith('will') ? 'will' : 'ac';
      // The beast speaks in the third person on its own lines; for its stage it is the one acting ("you").
      const asBeast = (line: string | null | undefined): string => prep(line)
        .replace(/\b(?:your beast companion|your beast|the beast)\b/gi, 'you')
        .replace(/\byou (knock|push|pull|slide|shift|make|deal|grab|move|mark)(?:e?s)\b/gi, 'you $1')
        // "…and pulls the target adjacent to IT" — the beast, who is "you" on its own stage.
        .replace(/\badjacent to it\b/gi, 'adjacent to you');
      const h = asBeast(hLine);
      const bd = BEAST_DAMAGE.exec(h);
      const stageHit: Effect[] = [];
      if (bd) {
        const beastAbilities: AbilityKey[] = [];
        let ownerFlat = 0;
        for (const t of bd[2].matchAll(/\+\s*(?:(?:the\s+)?(beast'?s)|(your))\s+(strength|constitution|dexterity|intelligence|wisdom|charisma)\s+modifier|\+\s*(\d+)/gi)) {
          if (t[4]) { ownerFlat += parseInt(t[4], 10); continue; }
          const ab = ABILITY_WORDS[t[3].toLowerCase()];
          if (t[1]) beastAbilities.push(ab);
          else ownerFlat += mod(ctx.abilities[ab] ?? 10);
        }
        if (beastAbilities.length > 2) note(`${suffix} attack: the beast's third ability modifier is not added (${hLine})`);
        stageHit.push({
          kind: 'damage',
          damage: {
            beastDice: parseInt(bd[1], 10),
            ...(beastAbilities[0] ? { ability: beastAbilities[0] } : {}),
            ...(beastAbilities[1] ? { plusAbility: beastAbilities[1] } : {}),
            ...(ownerFlat ? { flat: ownerFlat } : {}),
            type: damageTypesFor(bd[3] ? `${bd[3]} damage` : null, keywords.filter(k => !/^(?:beast|martial|weapon)$/i.test(k))),
          },
        });
      } else if (/\[\s*B\s*\]/i.test(h)) note(`${suffix} attack: the beast's damage is not read (${hLine})`);
      const stageCtx = { ...effectCtx, stage: suffix as 'secondary' | 'tertiary' };
      const riders = parsePcRecoveryText(bd ? h.slice(bd[0].length) : h, { ...stageCtx, who: 'hit' });
      riders.notAutomated.forEach(note);
      stageHit.push(...riders.effects);
      const m2 = asBeast(mLine);
      const stageMiss = parsePcRecoveryText(missIsHalf(m2) ? '' : m2, { ...stageCtx, who: 'miss' });
      stageMiss.notAutomated.forEach(note);
      if (missIsHalf(m2) && stageHit[0]?.kind === 'damage') stageHit[0].damage.halfOnMiss = true;
      const stageEffect = parsePcRecoveryText(asBeast(eLine), { ...stageCtx, who: 'effect' });
      stageEffect.notAutomated.forEach(note);
      const reach = beastStageReach?.[1] ? parseInt(beastStageReach[1], 10) : 1;
      return {
        id: `${p.id}-${suffix}`,
        name: `${p.name} (${suffix})`,
        action: 'none',
        usage: { kind: 'atWill' },
        keywords: keywords.filter(k => k !== 'weapon'),
        kind: 'attack',
        area: { kind: 'melee', reach },
        targets: targetsFrom({ ...p, target: tgtLine ?? null }, { kind: 'melee', reach }, ctx.level),
        attack: { vs, bonus: flatBonus, kind: 'melee', companion: 'beast' },
        hit: stageHit,
        miss: stageMiss.effects,
        effect: stageEffect.effects,
        text: { attack: atkLine, ...(hLine ? { hit: hLine } : {}) },
      };
    }
    const parsed = parseAttackLine(atkLine, ctx.level);
    if (!parsed) { note(`${suffix} attack not understood: ${atkLine}`); return undefined; }
    // pass69 finding 9: each stage parses its OWN Attack Type line; with none printed it inherits the primary
    // area, which is what the compendium silence means. Before this the primary area was hardcoded onto every
    // stage, so Acid Arrow "Area burst 1 centered on the primary target" compiled as the caster own "Ranged 20"
    // and would have resolved against every enemy within 20 squares of the WIZARD.
    // 0.8.318 (tracker tJ5w8K3pmwH4uXucoe3B — Specter of Doubt): with no range line of its own, a stage whose
    // Target line measures from the primary target ("One creature within 3 squares of the primary target") is made
    // from that creature's square at that distance (`origin: 'primaryTarget'` — the engine stands the attacker there
    // for the geometry). It had inherited the primary's "Melee weapon": only a creature beside the ardent qualified.
    const fromPrimary = !typeLine?.trim() ? /\bwithin (\d+) squares? of the primary target\b/i.exec(tgtLine ?? '') : null;
    const stageArea: AreaSpec = typeLine?.trim()
      ? areaFrom({ ...p, attackType: typeLine, rangeLine: typeLine }, note, ctx.weaponDieExpr, ctx.level)
      : fromPrimary && area.kind === 'melee' ? { ...area, reach: parseInt(fromPrimary[1], 10), origin: 'primaryTarget' as const }
      : fromPrimary && area.kind === 'ranged' ? { kind: 'ranged', range: parseInt(fromPrimary[1], 10), ...(area.weapon ? { weapon: true } : {}), origin: 'primaryTarget' as const }
      : area;
    const stageKind = attackKindOf(stageArea);
    // pass69 residual 2: "…centered on the primary target" / "…centered on that creature" NAMES the origin
    // square, and it is known at resolution time — the creature the primary attack hit. The area carries the
    // anchor and the engine places the burst there; before this the square was only noted, so a burst centred
    // on where the arrow landed would have been placed by the engine's own origin choice.
    const centred = !!typeLine && /\bcentered on (?:the primary target|that creature|it)\b/i.test(typeLine);
    if (centred && (stageArea.kind === 'areaBurst' || stageArea.kind === 'closeBurst')) {
      (stageArea as { origin?: AreaOrigin }).origin = 'primaryTarget';
    } else if (centred) {
      note(`${suffix} attack: the ${stageArea.kind} is centered on the primary target (${typeLine!.trim()})`);
    }
    // 0.8.290 (Chaos Bolt): "You can attack a creature only once with a single use of this power" is the stage's
    // own targeting rule — the secondary aims elsewhere than the creature the primary hit — not a line to note.
    const onlyOnce = !!hLine && ONLY_ONCE_PER_USE.test(hLine);
    const h = prep(onlyOnce ? hLine!.replace(ONLY_ONCE_PER_USE, ' ') : hLine); const m2 = prep(mLine); const e2 = prep(eLine);
    const stageTypes = damageTypesFor(h, keywords);
    const d = parseDamageLine(h);
    const stageHit: Effect[] = [];
    if (d && (d.wCount != null || d.flatDice || d.abilityGroups.length > 0 || d.flatBonus > 0)) {
      stageHit.push({
        kind: 'damage',
        damage: {
          ...(d.wCount != null ? { weaponDice: d.wCount } : {}),
          ...(handedTerms(d.wTerms) ? { weaponTerms: d.wTerms } : {}),
          ...(d.wTerms.length === 1 && d.wTerms[0].hand ? { hand: d.wTerms[0].hand } : {}),
          ...(d.flatDice ? { dice: d.flatDice } : {}),
          ...(d.abilityGroups[0]?.[0] ? { ability: d.abilityGroups[0][0] as AbilityKey } : {}),
          ...(d.flatBonus > 0 ? { flat: d.flatBonus } : {}),
          type: stageTypes,
        },
      });
    }
    const stageCtx = { ...effectCtx, stage: suffix as 'secondary' | 'tertiary' };
    const riders = parsePcRecoveryText(stripDamageClause(h), { ...stageCtx, who: 'hit' });
    riders.notAutomated.forEach(note);
    stageHit.push(...riders.effects);
    const stageMiss = parsePcRecoveryText(m2, { ...stageCtx, who: 'miss' });
    stageMiss.notAutomated.forEach(note);
    if (missIsHalf(m2) && stageHit[0]?.kind === 'damage') stageHit[0].damage.halfOnMiss = true;
    const stageEffect = parsePcRecoveryText(e2, { ...stageCtx, who: 'effect' });
    stageEffect.notAutomated.forEach(note);
    return {
      id: `${p.id}-${suffix}`,
      name: `${p.name} (${suffix})`,
      action: 'none',
      usage: { kind: 'atWill' },
      keywords,
      kind: 'attack',
      area: stageArea,
      targets: (() => { const t = targetsFrom({ ...p, target: tgtLine ?? null }, stageArea, ctx.level); return onlyOnce && !t.exclude ? { ...t, exclude: 'primaryTarget' as const } : t; })(),
      attack: {
        vs: parsed.defense.toLowerCase().startsWith('fort') ? 'fort'
          : parsed.defense.toLowerCase().startsWith('ref') ? 'ref'
          : parsed.defense.toLowerCase().startsWith('will') ? 'will' : 'ac',
        bonus: stageAttackBonus(parsed, suffix),
        kind: stageKind,
        ...(keywords.includes('weapon') ? { weapon: true } : {}),
        ...(keywords.includes('implement') ? { implement: true } : {}),
        ...(parsed.hand ? { hand: parsed.hand } : {}),
      },
      hit: stageHit,
      miss: stageMiss.effects,
      effect: stageEffect.effects,
      text: { ...(atkLine ? { attack: atkLine } : {}), ...(hLine ? { hit: hLine } : {}) },
    };
  };

  const tertiary = stage('tertiary', p.tertiaryAttackLine, p.tertiaryTargetLine, p.tertiaryHitLine, null, null, p.tertiaryAttackTypeLine);
  let secondary = stage('secondary', p.secondaryAttackLine, p.secondaryTargetLine,
    p.secondaryHitLine, p.secondaryMissLine, p.secondaryEffectLine, p.secondaryAttackTypeLine);
  if (secondary && tertiary) secondary.secondary = tertiary;
  // 0.8.351 (T-WARLORD-B, Fearless Rescue's " Effect: The ally can spend a healing surge …"): an indented Effect line with
  // no secondary stage to own it was dropped without a word (7 of the 1,500 cached PHB-class cards). Its place on the
  // card is not known (a rider of the hit, of a weapon line, of the trigger's ally), so it is reported, not guessed.
  // 0.8.353 (T-WARLORD-C, readers/warlordC-1106.ts): on all seven cached cards that line is the card's after-the-attack
  // Effect (the first Effect line holds what comes before the attack); it joins the Effect line when it reads whole —
  // Fearless Rescue's surge line through its own reader — and stays one by-hand note otherwise.
  let secondEffectLine: Effect[] | null = null;
  {
    const orphan = orphanStageEffect(effectLine, p.secondaryEffectLine, !!secondary);
    if (orphan) {
      const text = (p.secondaryEffectLine ?? '').trim();
      const parsed = rescueSurgeLine(text) ? null : parseRiderLine(text, 'effect');
      secondEffectLine = rescueSurgeLine(text) ?? (parsed && secondEffectLineReadable(text, parsed) ? parsed.effects : null);
      if (!secondEffectLine) note(`${text.replace(/[.\s]+$/, '')} (a second Effect line — made by hand)`);
    }
  }
  // "Effect: Make a secondary attack" fires whether the primary hit or not.
  const secondaryAlways = !!secondary && /\bsecondary attack\b|\bthe following attack\b/i.test(effectLine ?? '');
  // 0.8.311 (Predator's Flurry): "You shift 2 squares AND THEN make a secondary attack" — the attack follows the
  // move, so the engine swings it after the Effect line instead of at the reaction stage.
  // 0.8.317 (E1, Distracting Team): "Your beast companion moves its speed AND MAKES a secondary attack" — the beast's
  // own move and then its own swing, the same sequence without the word "then".
  const secondaryAfterEffect = secondaryAlways && (/\b(?:shift|move|teleport|fly|jump|walk)s?\b[^.]*\b(?:and )?then (?:make|makes) (?:a|the|your|its) (?:melee |ranged |close |area )?secondary attack\b/i.test(effectLine ?? '')
    || /\b(?:your beast companion|your beast|the beast)\s+(?:shifts?|moves?)\b[^.]*\band makes? (?:a|the) (?:melee )?secondary attack\b/i.test(effectLine ?? ''));
  // 0.8.318 (tracker tJ5w8K3pmwH4uXucoe3B — Specter of Doubt): "Each Failed Saving Throw: You can make the
  // following secondary attack as a free action." The stage answers a failed save against the card's own save-ends
  // effect; it is not a swing made after the hit (it was: the engine made it at once). The offer is hung on the Hit and
  // Miss lines' save-ends effects below (`Duration.eachFailedSave`) and `secondaryOn` keeps the pipeline off it.
  const eachFailedSaveText = (p.eachFailedSaveLine ?? '').trim();
  const eachFailedSaveOffer = !!secondary && /^you (?:can|may) make the following secondary attack as a free action\.?$/i.test(eachFailedSaveText);
  if (eachFailedSaveText && !eachFailedSaveOffer) note(`Each Failed Saving Throw: ${eachFailedSaveText}`);

  // S5 (attack.secondaryProse): "Make a melee secondary attack against the target IF IT IS ADJACENT TO YOU"
  // (Stroke of Doom) — the condition on the stage, read before the stage's prose is dropped.
  let secondaryRequires: Predicate | undefined;
  if (secondary) {
    const g = /\bmakes?\s+(?:a|the)?\s*(?:melee\s+|ranged\s+|close\s+)?(?:secondary|tertiary)\s+attack\b[^.;]*?\b(?:but\s+)?(?:only\s+)?if\s+([^.;]{4,90}?)\s*[.;]?\s*$/im.exec(`${effectLine ?? ''}`) ?? /\bmakes?\s+(?:a|the)?\s*(?:melee\s+|ranged\s+|close\s+)?(?:secondary|tertiary)\s+attack\b[^.;]*?\b(?:but\s+)?(?:only\s+)?if\s+([^.;]{4,90}?)\s*[.;]/i.exec(`${effectLine ?? ''} ${hitLine ?? ''}`);
    // 0.8.290 (NNIxfsJAhYQLJFu0l0bo): the condition can LEAD the sentence — "If you rolled an even
    // number for the primary attack roll, make a secondary attack" (Chaos Bolt's Wild Magic line, folded in by the
    // seat when the sorcerer has that Spell Source).
    // 0.8.330 (lane pn-wrong-auto-3): on the HIT line too — the seat places Chaos Bolt's Wild Magic line under the Hit,
    // where the book prints it, and the prose below is dropped from every line: read there, the stage lost its gate and
    // swung on every hit.
    const lead = !g ? (LEADING_SECONDARY_CONDITION.exec(`${effectLine ?? ''}`) ?? LEADING_SECONDARY_CONDITION.exec(`${hitLine ?? ''}`)) : null;
    if (g || lead) {
      const cond = (g ?? lead)![1];
      const pr = predicateFrom(cond) ?? scopePredicate(cond);
      if (pr) secondaryRequires = pr;
      else {
        note(`secondary attack: condition not understood (${cond})`);
        // 0.8.330 (lane pn-wrong-auto-3): and the stage is not swung on its own — with no gate it was made after every
        // hit ("If the target makes a melee attack against you before the start of your next turn, make a secondary
        // attack" — Guarded Attack swung at once). The seat's switch: the engine answers "no secondary attack" and says why.
        secondaryRequires = { kind: 'manual', label: cond };
      }
    }
  }
  /** The prose that announces a stage is expressed by `secondary` itself. */
  const dropStageProse = (line: string): string => (secondary
    ? line.replace(LEADING_SECONDARY_CONDITION_SENTENCE, ' ')
      // 0.8.317 (E1): "Your beast companion makes a secondary attack against the target" / "Then the beast makes a
      // secondary attack" — the maker is the stage's own (`attack.companion`), so its name goes with the prose.
      .replace(/(?:\bthen\s+)?\b(?:your\s+beast(?:\s+companion)?|the\s+beast)\s+(?=makes?\s+(?:a|the)?\s*(?:melee\s+)?(?:secondary|tertiary)\s+attack\b)/gi, ' ')
      .replace(/\bmakes?\s+(?:a|the)?\s*(?:melee\s+|ranged\s+|close\s+)?(?:secondary|tertiary)\s+attack\b[^.;]{0,90}[.;]?/gi, ' ')
      // S8a (attack.secondaryProse): "Then make the following attack." (This One is Mine!, Warden's Lure) announces
      // the stage the card's own secondary lines carry.
      // ("…and make the following attack IN PLACE OF a melee basic attack" — Terrible Charge, Charge of the
      // Conqueror — is the charge rule's whole sentence, S5; it is left alone.)
      .replace(/(?:\bthen\s+)?\bmakes?\s+the\s+following\s+attack\b(?!\s+in place of)[^.;]{0,40}[.;]?/gi, ' ')
      .replace(/\byou\s+can\s+make\s+(?:a|the)?\s*(?:secondary|tertiary)\s+attack\b[^.;]{0,90}[.;]?/gi, ' ')
    : line);

  const bothHitRider = parseBothHitRider(hitLine);
  // S3: the damage clause is stripped only when it was READ. "Hit: Dexterity modifier damage, and the
  // target is blinded…" (Blinding Barrage) has a damage head `parseDamageLine` cannot parse, and stripping
  // it dropped the damage from the card entirely; the whole line goes to the grammar instead, which reads
  // the head and hands it back below as this power's damage.
  const riderText = dropStageProse(damage ? stripDamageClause(hitLine).slice(altCut) : hitLine);
  // The damage sentence still at the head of the line, if `parseDamageLine` did not already take it.
  const unreadHead = damage ? null : damageClauseHead(riderText);
  if (riderText) {
    const r = parseRiderLine(riderText, 'hit');
    // S3: the Hit line's primary damage in a spelling `parseDamageLine` does not read — no dice to anchor
    // on ("Constitution modifier psychic damage", "Half Strength modifier damage", "5 + Wisdom modifier
    // damage": 194 hit lines). The stage-1 grammar read it as a packet of its own; on a Hit line the
    // ATTACK delivers it, so the leading damage becomes this power's damage instead of a second intake.
    const lead = r.effects[0];
    if (!damage && hasAttackLine && lead?.kind === 'damage'
      && lead.damage.auto && !lead.damage.extra && !lead.damage.per && (!lead.who || lead.who === 'target')) {
      delete lead.damage.auto;
      damage = lead.damage;
      if (types.length > 0 && lead.damage.type.length === 0) lead.damage.type = types;
    }
    hit.push(...r.effects);
    // S3 (fix stage): a leading damage clause NEITHER reader expresses — the beast companion's die
    // ("1[B] + beast's Strength modifier damage", 48 hit lines), an augment back-reference ("As
    // unaugmented, and Wisdom modifier force damage"), an ability list the clause split cuts in two
    // ("Strength, Constitution, or Dexterity modifier fire and radiant damage") — is still the ATTACK's
    // damage and not a rider, so it is cut the way it was before the whole line reached the grammar. The
    // rest of the line keeps its riders; only the head goes quiet.
    r.notAutomated.forEach(n => {
      if (unreadHead && n && unreadHead.toLowerCase().includes(n.toLowerCase())) return;
      note(n);
    });
    // S7 (summon.spiritCompanion): the beast companion's die — "1[B] + beast's Strength modifier damage" (the
    // "Melee beast 1" ranger cards) — is the BEAST's damage, and the beast's stat block is not on the sheet: a
    // head that goes quiet here would lose the whole Hit line, so it is reported instead.
    if (!damage && unreadHead && /\[\s*B\s*\]/i.test(unreadHead)) note(`the beast companion's damage (${unreadHead.trim()}) — the beast's stat block is not on the sheet`);
  }
  // 0.8.330 (Riposte Strike, Dragon Tail Strike): the counterattack the hit grants (see `readCounterAttack`) — a stage of
  // the card, made against the target when IT attacks YOU before the clock ends (and, when the card says so, while it
  // stands within your reach). An interrupt answers the attack before its roll; a reaction answers it once made.
  if (counterAttack) {
    const counter = stage('counterattack', counterAttack.attackLine ?? attackLine, 'One creature', `${counterAttack.damage}.`, null, null, null);
    // The Brutal Scoundrel's rider on Dragon Tail Strike (folded onto the Effect line by the sheet) is about THIS attack —
    // "The attack you make as an immediate interrupt gains a bonus to the attack roll equal to your Strength modifier" —
    // not a bonus to the rogue's next attack this turn, which is how the timed-bonus grammar would read it.
    const rider = /\s*\bThe attack you make as an immediate (?:interrupt|reaction) gains an? ([+-]?\d+) bonus to the attack roll\.?/i.exec(effectLine ?? '');
    if (counter && rider && effectLine && counter.attack) {
      counter.attack.bonus += parseInt(rider[1], 10);
      effectLine = `${effectLine.slice(0, rider.index)} ${effectLine.slice(rider.index + rider[0].length)}`.replace(/\s+/g, ' ').trim();
    }
    if (counter) {
      const words = p.name.toLowerCase().match(/[a-z0-9]+/g) ?? ['power'];
      hit.push({
        kind: 'grantTrigger',
        trigger: {
          when: counterAttack.cost === 'immediateInterrupt' ? 'attacked' : 'afterAttack', who: 'enemy',
          filter: { onlyActor: 'target', ...(counterAttack.withinReach ? { withinOwnerReach: true } : {}) },
          then: { power: counter }, actionCost: counterAttack.cost, auto: false, label: p.name,
          feature: `${words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('')}Counterattack`,
        },
        duration: counterAttack.clock,
        who: 'self',
      });
    } else note(`the counterattack's attack line is not read (${counterAttack.attackLine ?? attackLine ?? 'none'})`);
  }

  // ── miss ──────────────────────────────────────────────────────────────
  const miss: Effect[] = [];
  if (missLine) {
    if (missIsHalf(missLine) && damage) damage.halfOnMiss = true;
    const r = parseRiderLine(dropStageProse(missLine), 'miss');
    // A complete half-ability / conditional full-SAME-ability miss line states
    // alternate totals, not an additional damage packet. Keep this narrowly
    // anchored: "extra", other abilities, extra riders, or unresolved conditions
    // must not be reinterpreted. Reuse the parsed predicate and dynamic ability
    // expressions so odd modifiers round once and changing scores still work.
    const abilityAlternative = /^Half (?:your )?(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma) modifier damage\.\s+If [^.!?]+, you deal damage equal to your \1 modifier(?: instead)?\.?$/i.test(missLine.trim());
    const [baseMiss, fullMiss] = r.effects;
    if (abilityAlternative && r.notAutomated.length === 0 && r.effects.length === 2
      && baseMiss?.kind === 'damage' && baseMiss.damage.abilityFactor === 0.5
      && fullMiss?.kind === 'when' && !fullMiss.else && fullMiss.then.length === 1
      && fullMiss.then[0].kind === 'damage'
      && fullMiss.then[0].damage.ability === baseMiss.damage.ability
      && (fullMiss.then[0].damage.abilityFactor ?? 1) === 1) {
      miss.push({ ...fullMiss, else: [baseMiss] });
    } else {
      miss.push(...r.effects);
    }
    // 0.8.331 (owed item 5 — Chromatic Orb, the Prismatic cards: "Roll a d6 to determine the attack's damage type and effect,
    // AS ABOVE."): the Miss line's roll is the Hit line's table — its rows, as printed above. The table had compiled empty.
    const emptyMissTable = /\bas above\b/i.test(missLine) ? miss.find((e): e is Extract<Effect, { kind: 'rollTable' }> => e.kind === 'rollTable' && !e.rows.length) : undefined;
    const hitTable = emptyMissTable ? hit.find((e): e is Extract<Effect, { kind: 'rollTable' }> => e.kind === 'rollTable' && e.die === emptyMissTable.die && e.rows.length > 0) : undefined;
    if (emptyMissTable && hitTable) {
      emptyMissTable.rows = structuredClone(hitTable.rows);
      // 0.8.348 (D-WEAPONS): the copied rows type the Miss line's damage as they type the Hit's (engine/typingTable.ts).
      if (hitTable.typesAttack) emptyMissTable.typesAttack = true;
      const said = missLine.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ');
      r.notAutomated = r.notAutomated.filter(n => !said.includes(n.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()));
    }
    r.notAutomated.forEach(note);
  }

  // ── effect ────────────────────────────────────────────────────────────
  const effect: Effect[] = [];
  // H14: a mark / designation feature (FEATURE_EFFECTS below) owns its card's
  // Effect line ("The mark lasts until you use this power again…"); that
  // line is not parsed, so its prose is never noted, while every other note
  // on the card (an unresolved attack bonus, a rider elsewhere) still is.
  const ownedEffectLine = !!FEATURE_EFFECTS[p.name.toLowerCase()];
  // 0.8.318 (round 3, Shielding Element): "you gain resist 10 to one damage type of the attack (one of the types noted
  // above). In addition, any enemy that hits you … takes 10 damage of that type." — the types are the ones the
  // Requirement line names ("an acid, cold, fire, lightning, or thunder attack"), and "that type" is the same one: a
  // choice among them, each branch the line read with its type written in. A branch the grammar does not read whole
  // leaves the line reported, as before.
  const notedTypes = effectLine && /\bone damage type of the (?:triggering )?attack\s*\(one of the types noted above\)/i.test(effectLine)
    ? [...new Set(((p.requirementLine ?? '').match(new RegExp(String.raw`\b(?:${DAMAGE_TYPE_WORDS.join('|')})\b`, 'gi')) ?? []).map(t => t.toLowerCase()))] : [];
  if (effectLine && !ownedEffectLine && notedTypes.length >= 2) {
    const branches = notedTypes.map(t => parseRiderLine(dropStageProse(effectLine!
      .replace(/\bresist\s+(\d+)\s+to\s+one damage type of the (?:triggering )?attack\s*\(one of the types noted above\)/i, `resist $1 ${t}`)
      .replace(/\bdamage of that type\b/gi, `${t} damage`)), 'effect'));
    if (branches.every(b => b.notAutomated.length === 0 && b.effects.length > 0)) {
      effect.push({ kind: 'choose', who: 'self', then: [], options: notedTypes.map((t, i) => ({ label: t, then: branches[i].effects })) });
      effectLine = '';
    }
  }
  if (effectLine && !ownedEffectLine) {
    // This complete basic-attack wrapper grants relief DURING the nested attack, not
    // a pair of this-turn modifiers applied after it. Match the whole source clause;
    // unrecognized qualifiers must remain diagnostic rather than broadening its scope.
    const scopedObscurement = /^You make a ranged basic attack with a weapon, ignoring the penalty to attack rolls imposed by partial cover and partial concealment\. In addition, the penalty to attack rolls imposed by superior cover and total concealment is no worse than -2 for this attack\.?$/i.test(effectLine.trim());
    if (scopedObscurement) {
      effect.push({ kind: 'usePower', power: '$rba', attackObscurement: {
        ignorePartialCover: true, ignorePartialConcealment: true, maxCoverPenalty: 2, maxConcealmentPenalty: 2,
      } });
    } else {
      const r = parseRiderLine(dropStageProse(effectLine), 'effect');
      effect.push(...r.effects);
      r.notAutomated.forEach(note);
    }
  }
  effect.push(...grantedTriggers);
  if (secondEffectLine) effect.push(...secondEffectLine);

  // ── trigger ───────────────────────────────────────────────────────────
  let trigger: TriggerDef | undefined;
  const action = actionFrom(p);
  if (triggerLine) {
    // "You hit with an attack" is the OWNER attacking; "you are hit", "an
    // attack hits you" is the owner attacked — the trigger grammar reads
    // "you" as the actor only for the active voice (same rule as features).
    const passive = PASSIVE_SELF_TRIGGER.test(triggerLine);
    const parsed = parseTriggerText(triggerLine, passive ? undefined : 'you');
    if (!parsed) {
      note(`trigger not understood: ${triggerLine}`);
    } else {
      // PHB3 Monk Flurry powers are source cards, not passive text: the
      // printed no-action card answers one completed hit during the monk's
      // turn and carries its own once-per-round budget. `hit` is observed at
      // both attack phases, so compiling the active-voice sentence literally
      // would execute it twice before the attack's afterAttack event.
      // 0.8.301 (schema 68): all five flurry cards (Desert Wind, Iron Soul and Eternal Tide compiled as a plain
      // 'hit' trigger before, twice per attack and without the once-per-round budget).
      const sourceMonkFlurry = /^(?:stone fist|centered|desert wind|iron soul|eternal tide) flurry of blows$/i.test(p.name.trim())
        && action === 'none'
        && /^you hit with an attack during your turn\.?$/i.test(triggerLine.trim())
        && /\bonly once per round\b/i.test(p.specialLine ?? '')
        && (p.type ?? '').trim().toLowerCase() === 'feature';
      const onMiss = onMissText ? parseRiderLine(onMissText, 'effect') : null;
      onMiss?.notAutomated.forEach(note);
      let thenEffects = effect.length > 0 ? effect : hit;
      if (sourceMonkFlurry) {
        // 0.8.301 (schema 68, a user's sixth pass): the card's Target line, as packets — this is the flurry a
        // delve seat plays, and until now it hit only the creature the attack hit, at every level, with no
        // not-targeted bonus (0.8.297's scaling reached the override alone, which an owned card never uses).
        // Stone Fist's "the damage increases by 2 (4 at 11th level and 6 at 21st level)" rides the damage packet
        // and is judged per creature against the triggering attack's target list; the other cards' not-targeted
        // riders (a penalty, a slow, no opportunity attacks) stay noted.
        const inc = /\bdamage increases by (\d+) \((\d+) at 11th level and (\d+) at 21st level\)/i.exec(effectLine ?? '');
        const bonus = inc ? (ctx.level >= 21 ? Number(inc[3]) : ctx.level >= 11 ? Number(inc[2]) : Number(inc[1])) : 0;
        const riders = thenEffects.map(e => e.kind === 'damage' && bonus > 0 && ((e as { who?: string }).who ?? 'target') === 'target'
          ? { ...e, damage: { ...e.damage, notAttackTargetBonus: bonus } } : e);
        thenEffects = flurryPackets(flurryCountFromTargetText(applyLevelScaling(p.target ?? '', ctx.level)), riders);
        if (inc) {
          const idx = notAutomated.findIndex(n => /damage increases by \d+ \(\d+ at 11th level and \d+ at 21st level\)/i.test(n));
          if (idx >= 0) notAutomated.splice(idx, 1);
        }
      }
      const rerolls = thenEffects.some(e => e.kind === 'rerollAttack');
      // 0.8.314 (Guardian's Counter): "You become the target of the triggering attack, in place of
      // the ally" is an interrupt payload, lifted onto the trigger the way a reroll is — the pipeline re-aims
      // the swing at this card's owner and judges the same roll against its own defence.
      const becomesTarget = thenEffects.some(e => e.kind === 'becomeTarget');
      // Lifted, so it leaves the effect list — exactly as a reroll payload does. Left in place it reached
      // `applyEffect` when the card resolved and printed "there is no attack in flight to become the target
      // of" on every single use of Guardian's Counter.
      if (becomesTarget) {
        thenEffects = thenEffects.filter(e => e.kind !== 'becomeTarget');
        for (let i = effect.length - 1; i >= 0; i -= 1) if (effect[i].kind === 'becomeTarget') effect.splice(i, 1);
      }
      // 0.8.331 (Skald's Armor, Torture Reality): "the triggering enemy instead targets a creature … adjacent to you" is
      // the same kind of payload — lifted onto `interruptEffect: 'redirect'` with the kind of creature it names.
      const redirectPick = action === 'immediateInterrupt' ? thenEffects.find((e): e is Extract<Effect, { kind: 'redirectAttack' }> => e.kind === 'redirectAttack')?.pick : undefined;
      if (redirectPick) {
        thenEffects = thenEffects.filter(e => e.kind !== 'redirectAttack');
        for (let i = effect.length - 1; i >= 0; i -= 1) if (effect[i].kind === 'redirectAttack') effect.splice(i, 1);
      }
      // 0.8.319 (JHJZx3oLKbH6ALC9KO4W — Mountainborn Tenacity): "An attack drops you to 0 hit points or
      // fewer" on an IMMEDIATE INTERRUPT is taken before the drop lands — on the hit that would drop the owner, the
      // window Embers of Life's "damage that would reduce you to 0" uses (0.8.293, `wouldDrop`). Read as the drop
      // itself it fired once the owner was dying and unconscious, where no interrupt can be taken: it never showed.
      const dropInterrupt = action === 'immediateInterrupt' && parsed.when === 'drops' && (parsed.who ?? 'self') === 'self'
        && /\battack\b/i.test(triggerLine);
      // 0.8.322 (dY7uG1aNHLyMBaR74cBT — Shield Edge Block "never triggers"): an IMMEDIATE INTERRUPT whose
      // trigger is an enemy hitting OR MISSING the user ("An enemy adjacent to you hits or misses you with a close or a
      // melee attack") read as `afterAttack`, the whole-attack event, which the engine fires in the reaction phase —
      // and an interrupt is never paid there, so the window never opened. The interrupt answers the HIT stage (where
      // Shield's does, and where its penalty to the attack roll can still re-judge the swing) and, through
      // `alsoWhen`, the miss (`enemyMissesMe`), where the counterattack still swings.
      const missInterrupt = !dropInterrupt && action === 'immediateInterrupt' && parsed.when === 'afterAttack' && parsed.who === 'enemy';
      const head = dropInterrupt
        ? { when: 'hit' as const, who: 'enemy' as const, filter: { ...(parsed.filter ?? {}), wouldDrop: true } }
        : missInterrupt ? { ...parsed, when: 'hit' as const, alsoWhen: 'enemyMissesMe' as const }
        : parsed;
      // 0.8.325 (Gt4Cjwz1G5IBGKistBng — "blood drinker should ask before triggering"): a NO-ACTION card
      // with a budget (an encounter or a daily power) is the player's to spend. With no action to pay, `fireTriggers`
      // asked nobody, so the vampire's Blood Drinker went on the first vampire melee at-will hit of the fight — a
      // minion, a creature at 3 hit points. It is OFFERED now, the way an immediate is: taking it spends it, declining
      // keeps it for a later hit, and a lapsed window declines (a timeout never spends an encounter power). At-will
      // no-action riders keep firing on their own; the monk flurries keep their own offer below.
      const offerLimited = action === 'none' && !sourceMonkFlurry
        && ['encounter', 'daily'].includes(usageFrom(p, () => {}).kind);
      trigger = {
        when: sourceMonkFlurry ? 'afterAttack' : head.when,
        ...('alsoWhen' in head && head.alsoWhen && !sourceMonkFlurry ? { alsoWhen: head.alsoWhen } : {}),
        ...(head.who ? { who: head.who } : {}),
        ...(sourceMonkFlurry
          ? { filter: { ...(parsed.filter ?? {}), onlyOnHit: true, oncePerRound: true } }
          : head.filter ? { filter: head.filter } : {}),
        // An attack power answers with itself; the compiled PowerDef is
        // slotted in below, once it exists.
        then: { effects: thenEffects, ...(onMiss?.effects.length ? { onMiss: onMiss.effects } : {}) },
        actionCost: action === 'immediateInterrupt' || action === 'immediateReaction' || action === 'opportunity'
          || action === 'free' || action === 'none' ? action : 'immediateReaction',
        // A reroll of the triggering attack (Second Chance, Elven Accuracy)
        // is an interrupt payload the two-stage roll reveal resolves (S1).
        ...(rerolls ? { interruptEffect: 'rerollAttack' as const } : becomesTarget ? { interruptEffect: 'redirectToMe' as const }
          : redirectPick ? { interruptEffect: 'redirect' as const, redirectPick } : {}),
        label: p.name,
        // 0.8.311: the seat is asked before the flurry fires — "now, or hold it for a later hit this
        // turn" (an action point, a minor-action attack); a lapsed window uses it; no adjacent enemy, no window.
        ...(sourceMonkFlurry ? { auto: false, offer: true, offerDefault: 'use' as const, offerRequires: 'adjacentEnemy' as const, offerDeclineLabel: 'Save it for a later hit', feature: 'flurry' } : {}),
        ...(offerLimited ? { auto: false, offer: true, offerDeclineLabel: 'Save it for later' } : {}),
      };
      // 0.8.330 (lane pn-wrong-auto-3): "… you OR AN ALLY": the ally's half rides the card as more heads (`TriggerDef.also`).
      // The ally's "hits or misses" is one head, as the user's is (`hit` + `alsoWhen`): `allyHit` + `allyMissed`, judged by
      // the hit's filter (its ally position reads on the miss alike), its miss paid on the miss's own phase.
      if (!sourceMonkFlurry && parsed.also?.length) {
        const hitHead = parsed.also.find(h => h.when === 'allyHit');
        const missHead = parsed.also.find(h => h.when === 'allyMissed');
        const heads: NonNullable<TriggerDef['also']> = [];
        for (const h of parsed.also) {
          if (h === missHead && hitHead) continue;
          heads.push({ when: h.when, ...(h === hitHead && missHead ? { alsoWhen: 'allyMissed' as const } : {}), ...(h.who ? { who: h.who } : {}), ...(h.filter ? { filter: h.filter } : {}) });
        }
        trigger.also = heads;
      }
      if (parsed.allyHalfNote) note(parsed.allyHalfNote);
      // 0.8.330 (lane pn-wrong-auto-3 — Dancing Shadows "Target: The character who was hit", Spirit of Sacrifice "The
      // triggering character", Unsullied Heart "The target of the attack gains …"): on a head about an attack on the user
      // or an ally, a card aimed at the creature the attack struck answers THAT creature (`bodyTarget 'struck'`), not the
      // attacker the event's counterpart is.
      const ALLY_EVENTS: Array<TriggerDef['when']> = ['allyHit', 'allyAttacked', 'allyMissed'];
      const allyHeads = ALLY_EVENTS.includes(trigger.when) || (trigger.also ?? []).some(h => ALLY_EVENTS.includes(h.when));
      const attackOnSide = allyHeads || ((['hit', 'enemyMissesMe', 'attacked', 'crit', 'afterAttack'] as Array<TriggerDef['when']>).includes(trigger.when) && trigger.who === 'enemy');
      const targetLine = (p.target ?? '').trim().replace(/[.\s]+$/, '');
      // "The triggering ally", "the ally who was hit": an ally the attack struck — a head read as the USER'S event cannot
      // have it ("An ally within 10 squares of you ends his or her turn without having made an attack" read as the user
      // attacked: Urge to Victory's extra damage went to the attacker). Such a head is reported, not answered.
      const allyStruck = /^the (?:triggering ally|ally (?:who|that) (?:was|is) (?:hit|attacked|missed)\b|ally hit\b)/i.test(targetLine);
      const anyStruck = /^(?:the )?(?:creature|character)\s+(?:who was |that was |)(?:hit|missed|attacked)\b|^the (?:character|creature) hit or missed\b|^the triggering character$|^the target of the (?:triggering )?attack$/i.test(targetLine)
        || (!p.target && /^the target of the (?:triggering )?attack\b/i.test((p.effectLine ?? '').trim()));
      if (allyStruck && !allyHeads && attackOnSide) {
        note(`trigger not understood: ${triggerLine.replace(/[.\s]+$/, '')} (the card's target is the triggering ally, but the trigger was read as an attack on you)`);
        trigger = undefined;
      } else if (attackOnSide && (anyStruck || (allyStruck && allyHeads))) {
        trigger.bodyTarget = 'struck';
      }
    }
    // Schema 61 (tracker DamlZHYC97C52B2DIdiT): Heroic Effort — "You miss with an attack or fail a
    // saving throw. Effect: +4 racial bonus to the attack roll or the saving throw." The grammar read only the
    // saving-throw half and compiled a +4 for the NEXT save; the miss half is an interrupt on the owner's own
    // roll, which the stage-one window now carries as `addToRoll`. The save half stays honest: not automated.
    // 0.8.330 (hero_not_automated: the save-half note on real seated humans' sheets): the saving-throw half rides the
    // failed-save window (turns.ts `failedSaveWindow`, `alsoWhen: 'saveFailed'`), which opens only when the +4 turns
    // the failure into a save. And the card is OFFERED to a seat, as every limited no-action card has been since
    // 0.8.325 — the name-keyed rewrite above had dropped that, so a seat's Heroic Effort went on the first miss of the
    // fight, a hopeless one included, and was never there for a save. An automatic owner still takes it inline.
    if (/^heroic effort$/i.test(p.name.trim())) {
      trigger = {
        when: 'missed', alsoWhen: 'saveFailed', who: 'self', then: { effects: [], addToRoll: 4 }, actionCost: 'none', label: p.name,
        auto: false, offer: true, offerDeclineLabel: 'Save it for later',
      };
    }
    // 0.8.330 (lane pn-damage-interrupts — Thief of Fortune: "Trigger: Your attack misses or you fail a saving throw.
    // Effect: Reroll the triggering attack roll or saving throw and use the new result."): the head names two events and
    // read as the failed save alone, with an attack reroll that a save has nothing to do with — the miss half was dropped
    // and the save half did nothing. It answers the miss at the roll's stage one (`rerollAttack`) and the failed save in
    // the failed-save window (`rerollSave`), as Heroic Effort's two halves do.
    if (trigger && (trigger.who ?? 'self') === 'self' && !trigger.alsoWhen
      && /^(?:your attack misses|you miss with an attack(?: roll)?|you miss)\s+or\s+(?:you\s+)?fail a saving throw\.?$/i.test(triggerLine.trim())
      && (trigger.then.effects ?? []).some(e => e.kind === 'rerollAttack') && (trigger.then.effects ?? []).some(e => e.kind === 'rerollSave')) {
      trigger = { ...trigger, when: 'missed', alsoWhen: 'saveFailed', filter: undefined, interruptEffect: 'rerollAttack' };
      if (!trigger.filter) delete trigger.filter;
    }
    // 0.8.330 (lane pn-wrong-auto-2 — Fated Outcome: "Trigger: One ally within range of you misses on an attack roll, fails a
    // saving throw, or fails a skill check. Effect: The ally rerolls the attack roll, the saving throw, or the skill check,
    // adding your Strength, Wisdom, or Charisma modifier to it."): the head read as the failed save, with an ATTACK reroll
    // the failed-save window has nothing to do with — the card was spent and nothing was rerolled. The save half rides
    // that window: the ally rerolls with the modifier (the highest of the three the card offers; the power's own choice is
    // made when it is gained and is not recorded), within the card's range. The attack roll and the skill check are noted:
    // an ally's missed attack is answered only after it has resolved, where a reroll changes nothing.
    if (trigger && trigger.when === 'saveFailed' && trigger.who === 'ally' && (trigger.then.effects ?? []).some(e => e.kind === 'rerollAttack')
      && /\bmiss(?:es)?\b[^.]*\battack roll\b/i.test(triggerLine) && /\bfails? a saving throw\b/i.test(triggerLine)) {
      const add = /\badding your ((?:strength|constitution|dexterity|intelligence|wisdom|charisma)(?:,? (?:or )?(?:strength|constitution|dexterity|intelligence|wisdom|charisma))*) modifier to it\b/i.exec(effectLine ?? '');
      const keys = add ? (add[1].match(/strength|constitution|dexterity|intelligence|wisdom|charisma/gi) ?? []).map(w => ABILITY_WORDS[w.toLowerCase()]) : [];
      // 0.8.348 (D-REROLL): the ally's missed attack roll is answered at the roll's stage one now (`allyMisses` fired
      // before the roll is judged), so the attack half rides the trigger too — `when: 'allyMisses'`, `alsoWhen:
      // 'saveFailed'`, the same bonus on either reroll (Dread Blessing's +4, Fated Outcome's modifier). The skill check
      // stays noted.
      const printed = Math.max(0, ...(trigger.then.effects ?? []).map(e => (e.kind === 'rerollAttack' || e.kind === 'rerollSave') ? (e.bonus ?? 0) : 0));
      const bonus = keys.length ? Math.max(...keys.map(k => Math.floor(((ctx.abilities[k] ?? 10) - 10) / 2))) : printed;
      const pair: Effect[] = [{ kind: 'rerollAttack', ...(bonus ? { bonus } : {}) }, { kind: 'rerollSave', ...(bonus ? { bonus } : {}) }];
      trigger = {
        ...trigger, when: 'allyMisses', alsoWhen: 'saveFailed', interruptEffect: undefined,
        ...(area.kind === 'ranged' ? { filter: { ...(trigger.filter ?? {}), range: area.range } } : {}),
        then: { ...trigger.then, effects: pair },
      };
      delete trigger.interruptEffect;
      for (let i = effect.length - 1; i >= 0; i -= 1) if (effect[i].kind === 'rerollAttack' || effect[i].kind === 'rerollSave') effect.splice(i, 1);
      effect.push(...pair);
      for (let i = notAutomated.length - 1; i >= 0; i -= 1) if (/^(?:the saving throw|the skill check, adding your|charisma modifier to it|wisdom modifier to it|strength modifier to it)\b/i.test(notAutomated[i].trim())) notAutomated.splice(i, 1);
      if (/\bskill check\b/i.test(triggerLine)) note('the reroll of the ally\'s failed skill check is not automated (its missed attack roll and failed saving throw are)');
    }
    // 0.8.330: "You make an attack roll, a saving throw, or a skill check and dislike the result. Effect: Reroll the
    // triggering roll" (Fool's Luck, Dark Focus, Arcane Defiling, the Mark of Six Fingers) — the attack roll is the stage
    // one window's; the saving throw is the failed-save window's (`alsoWhen`). The skill check stays the player's.
    if (trigger && trigger.when === 'madeAttackRoll' && !trigger.alsoWhen && (trigger.who ?? 'self') === 'self' && !trigger.filter?.rollBy
      && /\bsaving throws?\b/i.test(triggerLine) && (trigger.then.effects ?? []).some(e => e.kind === 'rerollSave')) {
      trigger = { ...trigger, alsoWhen: 'saveFailed' };
    }
    // 0.8.330: a reroll whose bonus the card prints in a sentence the grammar did not read ("If the target is an ally, he
    // or she gains a bonus to the saving throw equal to …" — Help or Hinder) would be rolled without it: the reroll stays
    // with the note, made by hand.
    if (trigger && (trigger.then.effects ?? []).some(e => e.kind === 'rerollSave') && notAutomated.some(n => /\b(?:bonus|penalty) to (?:the|that|this) saving throw\b/i.test(n))) {
      trigger = { ...trigger, then: { ...trigger.then, effects: (trigger.then.effects ?? []).filter(e => e.kind !== 'rerollSave') } };
      note('the reroll of the saving throw is not made: the bonus the card adds to it is not read');
    }
    // 0.8.330 (lane pn-damage-interrupts): an IMMEDIATE INTERRUPT on "you take damage" (Strange Anatomy, Iron Warding,
    // Indomitable Resolve, Death Shroud Aspect) is answered before the damage lands now — at an attack's hit window for a
    // seat (attack.ts stage hit), inline for an automatic owner wherever damage lands (effects.ts `damageInterrupts`).
    // The note the previous round printed ("not offered — use it by hand") is gone; a seat whose damage cannot wait is
    // told so in the log when it happens.
    // "One ally IN BURST takes damage from an attack" (Sympathetic Agony, Life Shield): the ally is within the card's
    // close burst — read as any ally anywhere, the half damage reached the whole party.
    if (trigger && trigger.when === 'takesDamage' && trigger.who === 'ally' && trigger.filter?.range == null && !trigger.filter?.adjacent
      && /\ball(?:y|ies) in (?:the )?burst\b/i.test(triggerLine) && area.kind === 'closeBurst') {
      trigger = { ...trigger, filter: { ...(trigger.filter ?? {}), range: area.size } };
    }
    // 0.8.330 (Adept's Insight, real-play telemetry): "You add 1 to the triggering roll", "You add 1d6 to the triggering
    // roll" (Memory of a Thousand Lifetimes), "Roll 1d6 and add the result to the triggering attack roll" (Lliira's
    // Grace) — on a trigger that is an ATTACK roll, the bonus is Heroic Effort's: added to the same die in the stage-one
    // window and re-judged (`addToRoll` / `addToRollDice`). That window opens on a roll that misses, which is when the
    // bonus can matter. A trigger that also names a saving throw, a skill check or an ability check keeps those halves
    // loud; "You or an ally in the burst makes an attack roll" answers the ally's roll too (`rollBy`), within the burst.
    // A trigger that names no attack roll (Ancestral Guidance's skill check) is never read as one.
    // 0.8.351 (O-GRAMMAR-A item 6 — The Die Is Cast: Trigger "You roll a d20 and dislike the result."; Effect "Add 1d10 to the
    // roll, and then subtract 1d4 from the roll."): the dice are rolled and added to the d20 roll in the roll's window — an
    // attack roll here (the engine's window); a saving throw, skill or ability check is the player's by hand. Said nothing of
    // the roll before (the two halves were notes without the word "roll a d…").
    if (trigger && trigger.when === 'madeAttackRoll' && /\broll a d20\b/i.test(triggerLine)) {
      const add = /^add (\d+d\d+) to the roll,? and(?: then)? subtract (\d+d\d+) from the roll\.?$/i.exec((p.effectLine ?? '').trim());
      if (add) {
        for (let i = notAutomated.length - 1; i >= 0; i--) if (/^(?:add \d+d\d+ to the roll|(?:and )?then subtract \d+d\d+ from the roll)$/i.test(notAutomated[i].trim())) notAutomated.splice(i, 1);
        trigger = { ...trigger, then: { ...trigger.then, effects: [], addToRollDice: `${add[1]}-${add[2]}` } };
        notAutomated.push('a saving throw, a skill check or an ability check you dislike: add 1d10 and subtract 1d4 by hand (an attack roll is done for you)');
      }
    }
    if (trigger && (trigger.when === 'madeAttackRoll' || (trigger.when === 'missed' && (trigger.who ?? 'self') === 'self'))
      && /\battack roll\b|\bmiss(?:es)? with an attack\b/i.test(triggerLine)) {
      const ROLL_ADD = /^(?:you\s+)?(?:add\s+(\d+d\d+(?:\s*\+\s*\d+)?|\d+)\s+to|roll\s+(\d+d\d+(?:\s*\+\s*\d+)?)\s+and\s+add\s+the\s+result\s+to|gain\s+an?\s+\+(\d+)\s+(?:power\s+|racial\s+|untyped\s+)?bonus\s+to)\s+the\s+triggering\s+(?:attack\s+)?roll\.?$/i;
      const at = notAutomated.findIndex(n => ROLL_ADD.test(n.trim()));
      const m = at >= 0 ? ROLL_ADD.exec(notAutomated[at].trim()) : null;
      if (m) {
        const amount = (m[1] ?? m[2] ?? m[3]).replace(/\s+/g, '');
        const dice = /d/i.test(amount);
        notAutomated.splice(at, 1);
        const shared = trigger.then.power ? {} : { effects: trigger.then.effects ?? [] };
        trigger = { ...trigger, then: { ...trigger.then, ...shared, ...(dice ? { addToRollDice: amount } : { addToRoll: parseInt(amount, 10) }) } };
        // 0.8.340 (eJAy #1 — Adept's Insight "Effect (Augment 1): You instead add 1d4+1 to the triggering roll"):
        // each augment tier whose Effect is the same sentence with another amount is a tier the window may offer.
        const tiers: Array<{ cost: number; addToRoll?: number; addToRollDice?: string }> = [];
        for (const t of p.augmentLines ?? []) {
          const line = String(t.fields.Effect ?? t.fields.effect ?? '').replace(/^you instead add\b/i, 'you add').replace(/[.\s]+$/, '').trim();
          const tm = ROLL_ADD.exec(line);
          if (!tm) continue;
          const a = (tm[1] ?? tm[2] ?? tm[3]).replace(/\s+/g, '');
          tiers.push(/d/i.test(a) ? { cost: t.cost, addToRollDice: a } : { cost: t.cost, addToRoll: parseInt(a, 10) });
        }
        if (tiers.length) trigger = { ...trigger, then: { ...trigger.then, augments: tiers } };
        if (/\byou or an ally\b[^.]*\bin the (?:burst|area)\b/i.test(triggerLine) && area.kind === 'closeBurst') {
          trigger = { ...trigger, filter: { ...(trigger.filter ?? {}), rollBy: 'selfOrAlly', range: area.size } };
        }
        const others = [/\bsaving throws?\b/i.test(triggerLine) ? 'saving throw' : null, /\bskill checks?\b/i.test(triggerLine) ? 'skill check' : null, /\bability checks?\b/i.test(triggerLine) ? 'ability check' : null].filter((x): x is string => !!x);
        if (others.length) note(`the bonus to a triggering ${others.length > 1 ? `${others.slice(0, -1).join(', ')} or ${others[others.length - 1]}` : others[0]} is not automated (an attack roll that misses is)`);
      }
    }
    // 0.8.344 (SsOeLwRvZhOICiNhVotn #1 — Insightful Riposte: "Trigger: You miss with an attack. Effect: You
    // gain a +3 power bonus to the attack roll."): on the owner's own missed attack, "the attack roll" is the roll that
    // just missed. The clause grammar read the sentence as a +3 to attack rolls until the end of the turn, which never
    // touched the missed roll (the card was spent and the miss stood). It is Heroic Effort's shape: the bonus is added to
    // the same d20 in the stage-one window and the roll is judged again (`addToRoll`), so it is taken only when it can
    // turn the miss into a hit. Only the whole sentence is read; any other wording keeps the reading it had.
    if (trigger && !trigger.then.power && !trigger.then.addToRoll && !trigger.then.addToRollDice && !trigger.alsoWhen
      && (trigger.who ?? 'self') === 'self'
      && ((trigger.when === 'missed' && /^you miss with an attack(?: roll)?\.?$/i.test(triggerLine.trim()))
        || (trigger.when === 'madeAttackRoll' && /^you make an attack roll\.?$/i.test(triggerLine.trim())))) {
      const gain = /^you gain an? \+(\d+) (?:(power|racial|item|feat|untyped) )?bonus to the (?:triggering )?attack roll\.?$/i.exec((effectLine ?? '').trim());
      const value = gain ? parseInt(gain[1], 10) : 0;
      const isRiderMod = (e: Effect): boolean => e.kind === 'modifier' && e.modifier.applies === 'attack' && e.modifier.value === value && (e.who ?? 'self') === 'self';
      const effs = trigger.then.effects ?? [];
      if (gain && value > 0 && effs.length > 0 && effs.every(isRiderMod)) {
        trigger = { ...trigger, then: { ...trigger.then, effects: [], addToRoll: value } };
        for (let i = effect.length - 1; i >= 0; i -= 1) if (isRiderMod(effect[i])) effect.splice(i, 1);
      }
    }
    // 0.8.330 (Lucky Charm — two seatings noted "trigger not understood: You miss with an attack or fail a skill check,
    // ability check, or saving throw"): Heroic Effort's window read by its SHAPE, with a ROLLED bonus. A trigger that opens
    // on the owner's own missed attack ("You miss with an attack [roll] [or fail …]") and an Effect that adds a rolled die
    // to "the attack roll" ("Roll a d6 [twice | three times] and add [the | either | any of those] result[s] to the attack
    // roll, …") ride the stage-one window as `addToRollDice` — the dice rolled when the window is taken, the highest
    // added, the same d20 re-judged. The failed skill check / ability check / saving throw half has no such window in
    // the engine and stays a note. A no-action card with a budget (an item daily) is offered, never spent by itself.
    {
      const missOrFail = /^you miss with an attack(?: roll)?(?:\s*,?\s*or fail (.+?))?\.?$/i.exec((triggerLine ?? '').trim());
      const rolled = /^roll (?:a|one) d(\d+)(?: (twice|three times))? and add (?:the|that|either|any(?: one)? of (?:those|these|the)) results? to the attack roll\b([^.]*)\.?$/i.exec((effectLine ?? '').trim());
      if (missOrFail && rolled && (action === 'none' || action === 'free')) {
        const sides = Number(rolled[1]);
        const rolls = rolled[2] ? (/twice/i.test(rolled[2]) ? 2 : 3) : 1;
        const budgeted = ['encounter', 'daily'].includes(usageFrom(p, () => {}).kind);
        trigger = {
          when: 'missed', who: 'self', then: { effects: [], addToRollDice: { sides, rolls } }, actionCost: action, label: p.name,
          ...(budgeted ? { auto: false, offer: true, offerDeclineLabel: 'Save it for later' } : {}),
        };
        // The Effect line is the trigger's payload now: its roll-table reading and its fragments are not the card's.
        for (let i = effect.length - 1; i >= 0; i -= 1) if (effect[i].kind === 'rollTable' && !(effect[i] as { rows?: unknown[] }).rows?.length) effect.splice(i, 1);
        const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
        const printed = flat(effectLine ?? '');
        for (let i = notAutomated.length - 1; i >= 0; i -= 1) {
          const n = notAutomated[i];
          if (n === `trigger not understood: ${triggerLine}` || (flat(n).length > 8 && printed.includes(flat(n)))) notAutomated.splice(i, 1);
        }
        const rest = missOrFail[1] ? missOrFail[1].replace(/^(?:a|an|any)\s+/i, '') : null;
        if (rest) note(`the ${rolls > 1 ? `best of ${rolls}d${sides}` : `d${sides}`} added to a failed ${rest} is not automated (the missed attack roll is)`);
      }
    }
    // 0.8.318 (review of 0.8.317 round 2, Alter Spell Power): a card answering an ALLY's attack ("An ally adjacent to
    // you makes an attack") with no attack of its own, whose Effect line says "the attack deals extra damage …", means
    // the TRIGGERING attack: the extra damage rides the ally's own damage roll and lands on what that attack hits. The
    // whole-attack event is answered after the attack has resolved, with no way into its damage roll, so the clause is
    // reported and the offer carries it as words — read as a packet aimed at the triggering creature, it hurt the ally.
    if (trigger && trigger.when === 'attackMade' && trigger.who === 'ally' && !attackLine) {
      const effs = trigger.then.effects ?? [];
      let dropped = false;
      for (let i = effs.length - 1; i >= 0; i -= 1) {
        const e = effs[i];
        if (e.kind === 'damage' && e.damage.extra && (e.who == null || e.who === 'target' || e.who === 'triggering')) { effs.splice(i, 1); dropped = true; }
      }
      if (dropped) {
        const printed = /\b(?:the|that|this) (?:triggering )?attack deals [^.;]*?\bextra\b[^.;]*damage[^.;]*/i.exec(effectLine ?? '')?.[0]?.trim()
          ?? 'the triggering attack deals extra damage';
        const words = `${printed} — it rides the ally's own attack, which the delve cannot add to; add it by hand`;
        note(words);
        trigger.then = { ...trigger.then, text: words };
      }
    }
  }
  // 0.8.318 (Combat Agility): the card waits for the action that triggered it to finish (`readAfterTriggeringAction`).
  if (trigger && afterTriggering) trigger.afterTriggeringAction = true;

  // ── both-hit riders (two-weapon / double-shot family) ─────────────────
  let bothHit: Effect[] | undefined;
  if (bothHitRider) {
    if (bothHitRider.choice) {
      note(`both-hit clause offers a choice: ${bothHitRider.clause}`);
    } else {
      const parsedBoth = parseEffectText(bothHitRider.clause, { ...effectCtx, who: 'hit' });
      const extra: Effect[] = [];
      if (bothHitRider.extraDice || bothHitRider.abilityShort || bothHitRider.flatBonus) {
        extra.push({
          kind: 'damage',
          damage: {
            ...(bothHitRider.extraDice ? { dice: bothHitRider.extraDice } : {}),
            ...(bothHitRider.abilityShort ? { ability: bothHitRider.abilityShort as AbilityKey } : {}),
            ...(bothHitRider.flatBonus ? { flat: bothHitRider.flatBonus } : {}),
            type: types, auto: true,
          },
        });
      }
      bothHit = [...extra, ...parsedBoth.effects];
      parsedBoth.notAutomated.forEach(note);
      if (bothHit.length === 0) bothHit = undefined;
    }
    if (bothHitRider.bothMiss) note(`both-miss clause: ${bothHitRider.bothMiss}`);
  }

  // ── secondary attack written INLINE ("… Secondary Attack: Str vs Will")
  // (the indented compendium fields are compiled above).
  const secText = secondary ? null
    : /\bSecondary Attack:\s*([\s\S]*)/i.exec(`${hitLine} ${effectLine}`)?.[1]?.trim();
  if (secText) {
    const secDef = parseAttackLine(secText);
    const secHit = /\bHit:\s*([\s\S]*?)(?:\bMiss:|\bEffect:|$)/i.exec(secText)?.[1]?.trim() ?? null;
    if (secDef && p.computedAttackBonus != null) {
      const secKw = keywords;
      const secRiders = parseEffectText(stripDamageClause(secHit), { keywords: secKw, who: 'hit', abilities: ctx.abilities });
      secRiders.notAutomated.forEach(note);
      const secDamage = parseDamageLine(secHit);
      secondary = {
        id: `${p.id}-secondary`,
        name: `${p.name} (secondary)`,
        action: 'none',
        usage: { kind: 'atWill' },
        keywords: secKw,
        kind: 'attack',
        area,
        targets: { count: 'one', filter: 'creature' },
        attack: {
          vs: secDef.defense.toLowerCase().startsWith('fort') ? 'fort'
            : secDef.defense.toLowerCase().startsWith('ref') ? 'ref'
            : secDef.defense.toLowerCase().startsWith('will') ? 'will' : 'ac',
          bonus: stageAttackBonus(secDef, 'secondary'),
          kind,
          ...(keywords.includes('weapon') ? { weapon: true } : {}),
          ...(keywords.includes('implement') ? { implement: true } : {}),
          ...(secDef.hand ? { hand: secDef.hand } : {}),
        },
        hit: [
          ...(secDamage?.wCount != null || secDamage?.flatDice ? [{
            kind: 'damage' as const,
            damage: {
              ...(secDamage.wCount != null ? { weaponDice: secDamage.wCount } : {}),
              ...(secDamage.flatDice ? { dice: secDamage.flatDice } : {}),
              ...(secDamage.abilityGroups[0]?.[0] ? { ability: secDamage.abilityGroups[0][0] as AbilityKey } : {}),
              type: damageTypesFor(secHit, secKw),
            },
          }] : []),
          ...secRiders.effects,
        ],
        miss: [],
        effect: [],
      };
    } else {
      note(`Secondary Attack: ${secText}`);
    }
  }

  // Passing Attack's source shape is a choice embedded before its compiled
  // secondary: "you can shift N squares. Make the secondary attack." Stamp
  // after the Hit riders have been parsed so the existing attack continuation
  // can pause for a destination (including staying put). Mandatory shifts and
  // shifts offered to another creature do not match this ownership-local rule.
  if (secondary) {
    const optionalBeforeSecondary = /\byou can shift\s+(?:up to\s+)?(\d+)\s+squares?\b[^.;]*[.;]\s*(?:then\s+)?make\s+(?:the\s+)?secondary attack\b/i.exec(hitLine);
    if (optionalBeforeSecondary) {
      const squares = parseInt(optionalBeforeSecondary[1], 10);
      const shift = hit.find((effect): effect is Extract<Effect, { kind: 'shift' }> =>
        effect.kind === 'shift' && (effect.who == null || effect.who === 'self') && effect.squares === squares);
      if (shift) shift.optional = true;
      else note(`optional self-shift before secondary attack not understood: ${optionalBeforeSecondary[0]}`);
    }
  }

  // ── usage, basic, charge, sustain ─────────────────────────────────────
  let usage = usageFrom(p, note);
  // "Reliable" (Brute Strike): a daily that misses is not expended.
  if (usage.kind === 'daily' && keywords.includes('reliable')) usage = { kind: 'daily', reliable: true };
  // S4 (resource.usage): the usage sentences on the Special line and whatever the Effect line's lift left.
  const usageRules = [...liftUsageRules(p.specialLine, ctx.level, p.name).rules, ...effectUsageRules];
  const folded = foldUsageRules(usage, usageRules, note);
  usage = folded.usage;
  // S4 (resource.powerPoints): the Augmentable keyword says this power's augments are paid for out of the
  // psionic power-point pool ('pp'). The power itself still expends the way its own usage says.
  // 0.8.353 (T-ATWILL): not on an ENCOUNTER card. There `usage.pool` is the card's use budget (Healing Infusion's shared
  // count — view.ts usableNow, attack.ts spendUseOf), so `pool: 'pp'` made an augmentable encounter power (103 in the
  // compendium: the psionic paragon paths' Argent Strike, Blade Guide, Anarchic Strike …) spend 1 PP per use at augment 0,
  // never expend, and refuse itself at 0 PP ("no pp uses left"). Its augments still pay from 'pp' (attack.ts poolOf
  // defaults to it), as an item's encounter power already does (readers/items-1103.ts).
  if (keywords.includes('augmentable') && usage.kind !== 'encounter') usage = { ...usage, pool: 'pp' } as PowerUsage;
  // SC1 (resource.usage — Channel Divinity on five seated sheets): every "Channel Divinity: …" power draws on ONE
  // once-per-encounter pool (PHB: "Regardless of how many different uses for Channel Divinity you know, you can
  // use only one such ability per encounter"). The pool is keyed by the feature's name so "Gain one additional use
  // of Channel Divinity for this encounter" (Crusader's Weapon, `extraUse`) finds it; a seat with no such power
  // has no pool. Each power keeps its own card; the engine's pool bookkeeping refuses the second use.
  // Canonical saved grants retain names such as Divine Fortune and Turn Undead;
  // their source keyword, not a display-name prefix, identifies the shared pool.
  // Keep the prefix for legacy cards and retain any explicitly folded use budget.
  if (usage.kind === 'encounter' && (keywords.includes('channel divinity') || /^channel divinity\s*:/i.test(p.name))) {
    usage = { ...usage, uses: usage.uses ?? 1, pool: 'channel divinity' };
  }
  // 0.8.330 (Healing Infusion: Curative Admixture and Resistive Formula, real-play telemetry): "and you expend an
  // infusion crafted with your Healing Infusion class feature" IS the draw on the shared budget the Special line
  // names (above) — the engine takes the use from that pool when the card is used, and refuses the card once it is
  // empty. The clause is covered only when the card really draws on a pool of that name; any other "you expend …"
  // (Force Spheres Attack's sphere, Rage Strike's rage power) stays noted.
  if (usage.kind === 'encounter' && usage.pool) {
    for (let i = notAutomated.length - 1; i >= 0; i--) {
      const m = /^(?:and\s+)?you expend (?:an?|one)\s+[\w' -]{1,30}?\s+(?:crafted|created|made) (?:with|by|using) your ([\w' -]+?) class feature\.?$/i.exec(notAutomated[i].trim());
      if (m && m[1].toLowerCase() === usage.pool) notAutomated.splice(i, 1);
    }
  }
  // S4 (resource.usage): the Reliable keyword IS the "not expended when every attack roll missed" rule;
  // `usage.reliable` stays the printed keyword and this is what the engine checks.
  let notExpended: NotExpendedWhen | undefined = keywords.includes('reliable') ? 'allMiss' : undefined;
  if (bloodiedCompanionCA && secondary) {
    const grant: Effect = { kind: 'when', predicate: { kind: 'target.isBloodied' }, then: [{ kind: 'grantCA', duration: 'thisTurn', who: 'target', to: 'companion', once: true }] };
    hit.push(grant);
    miss.push(structuredClone(grant));
  } else if (bloodiedCompanionCA) note('If the primary attack bloodied the target, the beast gains combat advantage for the secondary attack');
  // 0.8.318 (round 3): the ranger's companion-type rider — " Beast: If your companion is a bear, a snake, or a wolf, the
  // secondary attack deals extra damage equal to your Wisdom modifier." (Huntmaster's Mauling, Synchronized Strike and
  // 16 more). Keyed to the beast the hero has: when it is not one of the kinds named the line is not this hero's (nothing
  // applies, nothing is owed); when the kind is not known here the line is reported whole. The shape read is the extra
  // damage equal to the RANGER's Wisdom modifier (baked from the sheet — it is the ranger's even on the beast's own
  // swing) on the attack the line names; every other rider was reported whole (the owed round reads more of them, below).
  // 0.8.318 (owed round): the other riders the beast lines print, each read against the card's own compiled effects —
  // "it instead gains 20 temporary hit points" (Blood Frenzy), "it slides the target 1 square" (Catch and Drop), "it can
  // instead shift its speed" (Chase Down), "you can move 1 extra square, and it can shift 1 extra square" (Companion
  // Emplacement), "you instead push the target 2 squares" (Knockdown Pounce), "it regains additional hit points equal to
  // your Wisdom modifier" (Invigorate the Beast), "it gains a bonus to the saving throw equal to your Wisdom modifier"
  // (Hearten the Beast, keyed "If the target is a bear or a boar"), "your attacks against the target deal extra damage
  // equal to your Wisdom modifier until the end of your next turn" (Harried Quarry), "it can shift 1 square both before
  // and after the attack" (Hounding Beast), and "If your beast companion is a target, add your Wisdom modifier to the
  // number of squares it can shift" (Clever Teamwork — keyed to the beast being a target, not to its kind). A rider
  // whose effect the card itself does not carry (the beast's own primary attack, a Perception check, hiding, a charge in
  // place of a stage) is still reported whole.
  {
    const text = (p.beastLine ?? '').trim().replace(/[.]+$/, '');
    if (text) {
      const ANIMAL = String.raw`bear|boar|cat|lizard|raptor|serpent|snake|spider|wolf`;
      const m = new RegExp(String.raw`^if (your (?:beast )?companion|the target) is ((?:,?\s*(?:or\s+|and\s+)?(?:an?\s+)?(?:${ANIMAL})\b)+)\s*,\s*(.+)$`, 'i').exec(text);
      const asTarget = /^if your (?:beast )?companion is (?:a|one of the) targets?\s*,\s*(.+)$/i.exec(text);
      const kindOf = (w: string): string => (w.toLowerCase() === 'snake' ? 'serpent' : w.toLowerCase());
      const mine = ctx.beastKind ? new RegExp(String.raw`\b(${ANIMAL})\b`, 'i').exec(ctx.beastKind)?.[1] ?? null : null;
      const wis = Math.floor((ctx.abilities.wis - 10) / 2);
      /** Read one rider onto the card's effects; false = the card does not carry what the rider changes. */
      const ride = (rider: string): boolean => {
        const r = rider.trim();
        const all = [hit, miss, effect];
        const findIn = <K extends Effect['kind']>(lists: Effect[][], ok: (e: Extract<Effect, { kind: K }>) => boolean, kind: K): Extract<Effect, { kind: K }> | undefined => {
          for (const l of lists) for (const e of l) if (e.kind === kind && ok(e as Extract<Effect, { kind: K }>)) return e as Extract<Effect, { kind: K }>;
          return undefined;
        };
        const x = /^the (primary |secondary )?(attacks?) deals? extra damage equal to your wisdom modifier$/i.exec(r);
        if (x) {
          const lists = /secondary/i.test(x[1] ?? '') ? (secondary ? [secondary.hit] : null)
            : /primary/i.test(x[1] ?? '') ? [hit]
            : /attacks$/i.test(x[2]) ? [hit, ...(secondary ? [secondary.hit] : [])]
            : secondary ? null : [hit];
          // Extra damage rides an attack's own damage; a stage the sheet could not compile has none to ride.
          if (!lists || !lists.every(l => l.some(e => e.kind === 'damage' && !e.damage.extra))) return false;
          // 0.8.318 (owed round, Paired Predators): "the attacks" of a card with no secondary stage are its own and the
          // beast's printed basic attack ("Your beast companion can make a melee basic attack …") — that one is the
          // beast's own power, so the extra rides it as a one-use damage bonus on the beast, granted just before it swings.
          const beastSwing = !secondary && !x[1] && /attacks$/i.test(x[2]) ? effect.findIndex(e => e.kind === 'usePower' && e.by === 'companion') : -1;
          if (wis > 0) {
            for (const l of lists) l.push({ kind: 'damage', damage: { flat: wis, type: [], extra: true } });
            if (beastSwing >= 0) effect.splice(beastSwing, 0, { kind: 'modifier', who: 'companion', duration: 'thisTurn', oneUse: true, modifier: { source: p.name, applies: 'damage', type: 'untyped', value: wis } });
          }
          return true;
        }
        // "it instead gains N temporary hit points" — the beast's own grant, a bigger number.
        const temp = /^it instead gains (\d+) temporary hit points$/i.exec(r);
        if (temp) {
          const grant = findIn(all, e => e.tempHp != null && e.who === 'companion', 'heal');
          if (!grant) return false;
          grant.tempHp = parseInt(temp[1], 10);
          return true;
        }
        // "it slides the target N squares" — the beast's own swing: the primary when the card's attack is the beast's,
        // else a secondary the beast makes.
        const slide = /^it slides the target (\d+) squares?$/i.exec(r);
        if (slide) {
          const beastPrimary = BEAST_ATTACK_LINE.test(attackLine ?? '');
          const list = beastPrimary ? hit : secondary?.attack?.companion === 'beast' ? secondary.hit : null;
          if (!list) return false;
          list.push({ kind: 'forcedMove', move: 'slide', squares: parseInt(slide[1], 10), who: 'target' });
          return true;
        }
        // "it can instead shift its speed" — the beast's printed shift, its speed now.
        if (/^it can instead shift its speed$/i.test(r)) {
          const sh = findIn([...all, secondary?.hit ?? []], e => e.who === 'companion', 'shift');
          if (!sh) return false;
          sh.squares = 'speed';
          delete sh.ability;
          return true;
        }
        // "you can move N extra squares, and it can shift M extra squares" — both printed moves, longer.
        const extra = /^you can move (\d+) extra squares?,? and it can shift (\d+) extra squares?$/i.exec(r);
        if (extra) {
          const mv = findIn([effect], e => !e.who || e.who === 'self', 'move');
          const sh = findIn([effect], e => e.who === 'companion', 'shift');
          if (!mv || !sh) return false;
          mv.plus = (mv.plus ?? 0) + parseInt(extra[1], 10);
          sh.plus = (sh.plus ?? 0) + parseInt(extra[2], 10);
          return true;
        }
        // "you instead push the target N squares" — the printed push, farther.
        const push = /^you instead push the target (\d+) squares?$/i.exec(r);
        if (push) {
          const fm = findIn([hit], e => e.move === 'push' && (!e.who || e.who === 'target'), 'forcedMove');
          if (!fm) return false;
          fm.squares = parseInt(push[1], 10);
          return true;
        }
        // "it regains additional hit points equal to your Wisdom modifier" — the printed healing, more of it.
        if (/^it regains additional hit points equal to your wisdom modifier$/i.test(r)) {
          const h = findIn([effect, hit], e => !e.ability && e.tempHp == null && (e.surge || e.amount != null || !!e.dice), 'heal');
          if (!h) return false;
          h.ability = 'wis';
          return true;
        }
        // "it gains a bonus to the saving throw equal to your Wisdom modifier" — the save the card grants.
        if (/^it gains a bonus to the saving throw equal to your wisdom modifier$/i.test(r)) {
          const sv = findIn([effect, hit], e => e.bonus == null, 'save');
          if (!sv) return false;
          if (wis > 0) sv.bonus = wis;
          return true;
        }
        // "your attacks against the target deal extra damage equal to your Wisdom modifier until the end of your next
        // turn" — the timed damage rider against that one creature (`against.vsCreature`, as Pursuit of the Hunter's).
        if (/^your attacks against the target deal extra damage equal to your wisdom modifier until the end of your next turn$/i.test(r)) {
          if (wis > 0) hit.push({ kind: 'modifier', who: 'self', duration: 'eont', modifier: { source: p.name, applies: 'damage', type: 'untyped', value: wis, against: { vsCreature: 'target' } } });
          return true;
        }
        // "it can shift N squares both before and after the attack" — the printed "before or after" shift, twice.
        const both = /^it can shift (\d+) squares? both before and after the attack$/i.exec(r);
        if (both) {
          const n = parseInt(both[1], 10);
          const at = effect.findIndex(e => e.kind === 'shift' && e.who === 'companion' && e.timing === 'either' && e.squares === n);
          if (at < 0) return false;
          const sh = effect[at] as Extract<Effect, { kind: 'shift' }>;
          effect.splice(at, 1, { ...sh, timing: 'before' }, { ...sh, timing: 'after' });
          return true;
        }
        // "add your Wisdom modifier to the number of squares it can shift" (the beast is one of the targets) — the
        // printed shift of each target, longer for the beast alone.
        if (/^add your wisdom modifier to the number of squares it can shift$/i.test(r)) {
          const at = effect.findIndex(e => e.kind === 'shift' && e.who === 'target' && !e.ability);
          if (at < 0) return false;
          const sh = effect[at] as Extract<Effect, { kind: 'shift' }>;
          effect.splice(at, 1, { kind: 'when', predicate: { kind: 'target.isCompanion' }, then: [{ ...sh, ability: 'wis' }], else: [sh] });
          return true;
        }
        return false;
      };
      if (asTarget) { if (!ride(asTarget[1])) note(`Beast: ${text}`); }
      else if (!m || !mine) note(`Beast: ${text}`);
      else if ((m[2].match(new RegExp(String.raw`\b(?:${ANIMAL})\b`, 'gi')) ?? []).map(kindOf).includes(kindOf(mine))) {
        if (!ride(m[3])) note(`Beast: ${text}`);
      }
    }
  }
  // The refund printed as a rider on the power's OWN line ("If this attack drops a target to 0 hit points
  // or fewer, the power is not expended." — Dreadtheft) belongs to the card's usage, not to its riders.
  // The triggering and named forms name someone ELSE's power and stay effects for the engine to resolve.
  for (const list of [hit, miss, effect]) {
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.kind !== 'notExpended' || e.which !== 'this' || (e.who && e.who !== 'self')) continue;
      // 0.8.318 (round 3): an unconditioned refund printed on the MISS line is conditioned by it.
      notExpended = e.when ?? (list === miss ? 'miss' : 'always');
      list.splice(i, 1);
    }
  }
  // 0.8.318 (round 3, Two-Beast Strike): "You do not expend this power." on the SECONDARY attack's Miss line — the card
  // is kept when that attack misses. On the stage it named the stage's own id, which no power on the bar carries.
  if (secondary) {
    const at = secondary.miss.findIndex(e => e.kind === 'notExpended' && e.which === 'this' && !e.when);
    if (at >= 0) { secondary.miss.splice(at, 1); notExpended = 'secondaryMiss'; }
  }
  // Invigorating (Martial Power): "if you are trained in Endurance, you gain
  // temporary hit points equal to your Constitution modifier when you hit
  // with this power". Nothing read the keyword — a user's Crushing Surge
  // crit gave no temp hp (2026-09-02). The sheet knows the training; a
  // caller that does not pass it gets no rider (the rule then does not apply).
  if (keywords.includes('invigorating') && ctx.enduranceTrained && attack) {
    const conMod = Math.floor((ctx.abilities.con - 10) / 2);
    if (conMod > 0) hit.push({ kind: 'heal', tempHp: conMod, who: 'self' });
  }
  // 0.8.359 — Rattling (Martial Power): "If you are trained in Intimidate and you deal damage with a power that has the
  // rattling keyword, the target takes a -2 penalty to attack rolls until the end of your next turn. A creature that is
  // immune to fear is not subject to this penalty." Nothing read the keyword: 46 printed powers, and whichever power a
  // Rattling Exploit names. The training is judged when the penalty lands (`attackPenalty.ifTrained`), so the card is
  // the same for every sheet. Damage on a hit; and on a miss when the miss deals half.
  if (keywords.includes('rattling') && attack && hit.some(e => e.kind === 'damage')) {
    hit.push(rattlingEffect());
    if (hit.some(e => e.kind === 'damage' && e.damage.halfOnMiss)) miss.push(rattlingEffect());
  }
  const special = `${p.specialLine ?? ''} ${p.usageRaw ?? ''}`;
  const lower = p.name.toLowerCase();
  // S5 (attack.basicAttackWrap): "You can make the following attack in place of a melee basic attack."
  // (Coordinated Charge), "This attack counts as a melee basic attack" (Boar Tusk Helm) — the card swings
  // wherever a basic attack would (a charge, an opportunity attack, an ally's grant).
  const asBasic = /\b(?:you\s+(?:can|may)\s+)?(?:make|use)\s+(?:the\s+following|this)\s+attack\s+in\s+place\s+of\s+a\s+(melee|ranged)\s+basic\s+attack\b|\bthis\s+attack\s+counts\s+as\s+a\s+(melee|ranged)\s+basic\s+attack\b/i.exec(`${p.effectLine ?? ''} ${p.specialLine ?? ''}`);
  const basic: PowerDef['basic'] | undefined =
    lower === 'melee basic attack' ? 'melee'
    : lower === 'ranged basic attack' ? 'ranged'
    : /\bis a (?:melee |ranged )?basic attack\b|\bcounts as a basic attack\b/i.test(special)
      ? (kind === 'ranged' ? 'ranged' : 'melee')
    : asBasic ? ((asBasic[1] ?? asBasic[2]).toLowerCase() as 'melee' | 'ranged') : undefined;
  // 0.8.295: the "can be used as / in place of a melee basic attack" sentences were lifted into `basicSubstitute`
  // above; a stand-in for a charge or for any basic attack charges, one for the opportunity attack alone does not
  // (Grappling Strike and Probing Attack had charged on the strength of that sentence).
  const basicSubstitute = basicSub?.sub;
  const chargeable = /\bwhen charging\b|\bas part of a charge\b/i.test(special)
    || basic === 'melee'
    || (basicSubstitute?.kind === 'melee' && basicSubstitute.when !== 'opportunity');
  const sustainMatch = /\bsustain\s+(minor|move|standard)\b/i.exec(special);
  // 0.8.317 (round 2, review): a LEVITATION's sustain line — "Sustain Move: You move up to 3 squares up or down or 1
  // square horizontally, and you hover there until the end of your next turn. You cannot go higher than 4 squares
  // above the ground." (Levitate) — was neither compiled nor reported: the hover lasted to the end of the next turn and
  // could not be kept up. The hover is a SUSTAINED effect now (`rise.sustain`: each sustain keeps it up another turn),
  // the printed up-or-down count rides it (`sustainRise`, the Sustain command's `altitude`), and the printed ceiling is
  // its limit. The horizontal square is reported: a levitating hero with no fly speed does not move across the board.
  let sustainFromLine: 'minor' | 'move' | 'standard' | null = null;
  {
    const rise = effect.find((e): e is Extract<Effect, { kind: 'rise' }> => e.kind === 'rise');
    const sl = /^\s*sustain\s+(minor|move|standard)\s*:\s*([\s\S]*)$/i.exec(p.sustainLine ?? '');
    if (rise && sl && !sustainMatch) {
      sustainFromLine = sl[1].toLowerCase() as 'minor' | 'move' | 'standard';
      rise.sustain = sustainFromLine;
      const upDown = /\bup to (\d+) squares? (?:up or down|down or up|vertically)\b/i.exec(sl[2]);
      if (upDown) rise.sustainRise = parseInt(upDown[1], 10);
      const cap = /\b(?:cannot|can't) (?:go|rise|fly|move) (?:any )?higher than (\d+) squares? above the ground\b/i.exec(sl[2]);
      if (cap && rise.limit == null) rise.limit = parseInt(cap[1], 10);
      if (/\bor (?:1|one) square horizontally\b/i.test(sl[2])) notAutomated.push('Sustain: or 1 square horizontally — the sustain moves a levitating hero up or down only');
    }
  }

  // 0.8.348 (D-GRAMMAR item 8, Underfoot Hustle): a shift through enemies' squares, and the combat advantage the crossed grant.
  readShiftThroughEnemies(effect, notAutomated, p.name);
  // 0.8.351 (O-GRAMMAR-A item 4): the Sustain line's own effect list — a sustained zone's resize, roll or damage is what each
  // sustain does (`Zone.onSustain`); any other line that does more than persist is said by hand (it had been silent).
  let sustainLineForRolls: string | null | undefined = p.sustainLine;
  {
    const zoneFx = [effect, hit, miss].flat().find((e): e is Extract<Effect, { kind: 'zone' }> => e.kind === 'zone' && typeof e.duration === 'string' && /^sustain/.test(e.duration));
    const read = readSustainLine(p.sustainLine, !!zoneFx, t => parseEffectText(t, { ...effectCtx, who: 'effect' }));
    if (read?.onSustain && zoneFx) { zoneFx.onSustain = read.onSustain; sustainLineForRolls = null; }
    else if (read?.note) {
      sustainLineForRolls = null;
      const head = read.note.slice(9, 39).toLowerCase();
      if (!notAutomated.some(n => n.toLowerCase().includes(head))) notAutomated.push(read.note);
    }
    // 0.8.351 (O-GRAMMAR-C item 5 — Feylights' "Sustain Standard: … its radius increases by 1 square"): the card's OTHER
    // Sustain lines. A zone's line read whole is another way to sustain it (`sustainAlt`, its own action); any other line
    // that does more than persist is said, as the first line's is.
    for (const alt of sustainAlternates(p.sustainLines, p.sustainLine)) {
      const r = readSustainLine(alt.line, !!zoneFx, t => parseEffectText(t, { ...effectCtx, who: 'effect' }));
      if (zoneFx && (r?.onSustain || r?.persistOnly)) (zoneFx.sustainAlt ??= []).push({ action: alt.action, ...(r.onSustain ? { onSustain: r.onSustain } : {}) });
      else if (r?.note) {
        const head = r.note.slice(9, 39).toLowerCase();
        if (!notAutomated.some(n => n.toLowerCase().includes(head))) notAutomated.push(r.note);
      }
    }
  }
  // 0.8.348 (D-GRAMMAR item 7): a "roll a d…" on a line the clause grammar does not walk is made (a raging Special) or said.
  readSilentRolls([['Special', p.specialLine], ['Target', p.target], ['Sustain', sustainLineForRolls]], effect, [effect, hit, miss], notAutomated);
  // 0.8.351 (O-GRAMMAR-A item 6): a roll on the card's own lines it neither rolls nor says (Arrow of Ill Omen, Inevitable
  // Winter, Shade Twin, Shadow Mire) is said with its sentence.
  // 0.8.351 (O-GRAMMAR-A item 7 — Satire of Fortune): a granted trigger's roll whose use is "replace the ally's attack roll
  // with yours" — one row on every face, said when rolled.
  for (const list of [effect, hit, miss]) rowFromRollTail(list, notAutomated);
  const rerolledTables = replaceRollAsReroll([effect, hit, miss], notAutomated);
  dropRowlessGrants([effect, hit, miss], [p.effectLine, p.hitLine, p.missLine], p.name, notAutomated);
  sayUnrolledRolls([['Effect', p.effectLine], ['Hit', p.hitLine], ['Miss', p.missLine]], [effect, hit, miss], trigger ?? undefined, notAutomated);
  // 0.8.353 (O-GRAMMAR-E item 1): "replace the ally's attack roll with yours" is a reroll of that roll (Satire of Fortune, Satire
  // of Evasion); "a critical hit is scored on the target" is an enemy's crit on each target (Words of Protective Fate).
  unsayReplacedRolls(notAutomated, rerolledTables);
  unsayZoneRolls(notAutomated, [effect, hit, miss]);
  // 0.8.353 (O-GRAMMAR-E item 3 — Shade Twin): the damage share and the d20 that ends it.
  liftDamageShare(p.effectLine, p.name, /^\s*sustain\s+minor\b/i.test(p.sustainLine ?? ''), effect, notAutomated);
  critScoredOnTarget(effect, p.effectLine);
  // 0.8.353 (O-GRAMMAR-E item 6 — Corralling Song): the gated slides and the end-of-turn tick its Effect line is (it had dealt the
  // damage at once, on the use).
  liftCorralSlide(p.hitLine, hit, notAutomated);
  liftCorralSlide(p.missLine, miss, notAutomated);
  liftCorralEffect(p.effectLine, p.name, effect, notAutomated);

  // ── mark / designation class features ─────────────────────────────────
  const feature = FEATURE_EFFECTS[lower];
  if (feature) {
    for (let i = effect.length - 1; i >= 0; i--) {
      if (effect[i].kind === 'mark' || effect[i].kind === 'designate') effect.splice(i, 1);
    }
    effect.unshift(...feature.map(e => ({ ...e })));
  }
  // Lane E1 (PrcVm57Y): "… until the target drops to 0 hit points, at which point you regain the use of this power"
  // (Oath of Enmity, whose Effect line the table above owns) and a Special line's "If the target drops to 0 hit points
  // during this encounter, you regain the use of this power" (Blade Guide) — the card comes back on its target's drop.
  liftRegainOnDrop([p.effectLine, p.specialLine], p.name, effect, notAutomated);

  // ── the leader heal family ────────────────────────────────────────────
  // 0.8.308: this used to be a table of seven power NAMES, each given Healing Word's dice by level and its
  // own compiled effects thrown away. Three of the seven were wrong: Majestic Word's printed progression is
  // one tier lower and carries a Charisma rider and a slide; Battle Chant is a War Chanter attack-bonus
  // utility that was handed a surge heal it never prints; and "healing infusion" / "spirit boon" matched no
  // power at all (the artificer's real card is "Healing Infusion: Curative Admixture", whose amount is a
  // surge value plus Wisdom, not d6 dice). Every card now compiles from its own printed text: the usage
  // sentences through `liftUsageRules`, the amount and its tiers through `applyLevelScaling`, and the
  // unconscious-ally rule from the HEALING keyword, which is where the rules put it.
  const oncePerRound: boolean | undefined = folded.oncePerRound;
  const oncePerTurn = folded.oncePerTurn;
  if (healsUnconscious(p.keywords ?? [])) {
    for (const e of effect) if (e.kind === 'heal') e.allowUnconscious = true;
  }

  // ── S5: the Special line's movement sentences ─────────────────────────
  // "Special: Shift 1 square before or after you attack." (Nimble Strike). The Special line is otherwise the
  // usage rules and the flags read above; only its MOVEMENT sentences are riders, and they join the Effect list
  // (a sentence that names an action cost is a usage rule, not a move).
  // 0.8.353 (O-GEAR2): "Choose cold, fire, lightning, or thunder whenever you use this power" — the seat's pick (gearItemText.ts).
  const specialChoice = p.specialLine ? specialDamageTypeChoice(p.specialLine.split(SPLIT_AFTER_DOT_BANG).map(x => x.trim()).filter(Boolean)) : null;
  if (specialChoice && !effect.some(e => e.kind === 'chooseDamageType')) effect.push({ kind: 'chooseDamageType', any: specialChoice.any });
  if (p.specialLine) {
    for (const sentence of p.specialLine.split(SPLIT_AFTER_DOT_BANG)) {
      if (specialChoice?.used.includes(sentence.trim())) continue;
      // 0.8.330 (Cunning Cyclone: "… you can deal one die of Sneak Attack damage to each target that you have combat
      // advantage against, rather than dealing all your Sneak Attack damage to one target"; Assassin's Point: "double any
      // extra damage from Sneak Attack"): a Special sentence that changes how a class feature's own damage rider lands.
      // The engine adds that rider its one way, and the sentence was dropped without a word; it is reported.
      if (/\b(?:sneak attack|hunter's quarry|warlock's curse)\b/i.test(sentence) && /\bdamage\b|\buse of\b/i.test(sentence)) { note(sentence.replace(/[.!]+$/, '').trim()); continue; }
      if (/\bdo(?:es)?(?: not|n't) provoke (?:an? )?opportunity attacks? from\b/i.test(sentence)) { note(sentence.replace(/[.!]+$/, '').trim()); continue; }
      if (!/\b(?:shift|teleport|swap places|swapping positions|move up to|move your speed|fly)\b/i.test(sentence)) continue;
      // 0.8.351 (T-WARLORD-A, Wolf Pack Tactics: "Before the attack, an ally adjacent to you or to the target can
      // shift 1 square as a free action."): a move GRANTED as a free action is a rider, not a usage rule — the action word
      // had dropped the sentence without a word (the only Special sentence of the corpus with this shape).
      if (/\b(?:move|minor|standard|free) action\b|\bcan be used\b|\bin place of\b/i.test(sentence) && !grantedFreeMove(sentence)) continue;
      const r = parseRiderLine(sentence, 'effect');
      effect.push(...r.effects);
      r.notAutomated.forEach(note);
    }
  }
  // S5 (attack.multiHit): the Weapon line's conditional extra attack (Rain of Blows) joins the target spec.
  {
    const extra = extraAttacksFrom([p.weaponLine, p.effectLine], note);
    if (extra.length) targets.extraAttacks = extra;
  }
  // S5 (move.noProvoke / attack.basicAttackWrap / move.shiftBeforeAfter): what the grammar read as an effect but
  // the CARD owns — a no-provoke sentence about the attack (`noProvoke`), "You charge and make the following attack
  // in place of a melee basic attack" (`charge: 'required'`), a move timed before the attack (`before`) or between
  // its swings (`betweenAttacks`). "Before or after" stays in the Effect list with its timing: the seat is asked.
  let chargeRequired = false;
  // 0.8.317: the same sentence printed off the Effect line (Thunderfury Charge's Requirement), read by `readChargeUse`.
  if (chargeUse?.following) chargeRequired = true;
  let noProvokeFold = false;
  const before: Effect[] = [];
  const betweenAttacks: Effect[] = [];
  // 0.8.309 (Vault the Fallen): the timing that decides WHERE a move goes may sit one level down, under the gate
  // its own sentence printed — "If you target two creatures, you can shift 1 square after the first attack" is a
  // `when` around a shift timed between the swings. The whole `when` moves, gate and all, when every effect it
  // guards agrees on the timing (a mixed body stays in the Effect list, where its printed order is kept).
  const timingOf = (e: Effect): MoveTiming | undefined => {
    const own = (e as { timing?: MoveTiming }).timing;
    if (own || e.kind !== 'when') return own;
    const body = [...e.then, ...(e.else ?? [])];
    const first = (body[0] as { timing?: MoveTiming } | undefined)?.timing;
    return first && body.every(x => (x as { timing?: MoveTiming }).timing === first) ? first : undefined;
  };
  const foldList = (list: Effect[], where: 'hit' | 'miss' | 'effect'): void => {
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.kind === 'noProvoke' && e.scope === 'attack') { noProvokeFold = true; list.splice(i, 1); continue; }
      if (e.kind === 'charge' && e.following) { chargeRequired = true; list.splice(i, 1); continue; }
      const timing = timingOf(e);
      if (where === 'effect' && timing === 'before') { before.unshift(e); list.splice(i, 1); continue; }
      if (where === 'effect' && (timing === 'afterEachAttack' || timing === 'afterFirstAttack')) { betweenAttacks.unshift(e); list.splice(i, 1); continue; }
    }
  };
  foldList(effect, 'effect'); foldList(hit, 'hit'); foldList(miss, 'miss');

  // A conjuration that makes the card's attack must exist before that attack is declared. Its Range line is the
  // placement limit; the Target line is the attack's geometry from the selected origin. A persistent command uses
  // a child at-will definition so commanding it never expends the creating Daily power again.
  const conjuredAttackArea = conjureOrigin ? conjurationAttackArea(p.target, area) : null;
  const conjureEffect = effect.find((e): e is Extract<Effect, { kind: 'conjure' }> => e.kind === 'conjure') ?? null;
  const conjureAttackAction = conjureEffect ? conjureAttackActions.get(conjureEffect) : undefined;
  if (conjureEffect && conjuredAttackArea && attack) {
    if (conjureAttackAction) {
      conjureEffect.attack = {
        id: `${p.id}-conjuration-attack`,
        name: `${p.name} (conjuration attack)`,
        action: conjureAttackAction,
        usage: { kind: 'atWill' },
        keywords,
        kind: 'attack',
        area: conjuredAttackArea,
        targets: { ...targets },
        attack: { ...attack, kind: attackKindOf(conjuredAttackArea) },
        hit: hit.map(e => ({ ...e })),
        miss: miss.map(e => ({ ...e })),
        effect: [],
        text: {
          ...(p.attackLine ? { attack: p.attackLine } : {}),
          ...(p.hitLine ? { hit: p.hitLine } : {}),
          ...(p.missLine ? { miss: p.missLine } : {}),
          ...(p.target ? { target: p.target } : {}),
          ...(p.rangeLine ? { range: p.rangeLine } : {}),
        },
      };
    }
    const at = effect.indexOf(conjureEffect);
    if (at >= 0) effect.splice(at, 1);
    before.unshift(conjureEffect);
  }

  // ── requirement, no-provoke ───────────────────────────────────────────
  const requirement = p.requirementLine?.trim() || undefined;
  // 0.8.317: what is left of the line once its charge sentences are lifted (`readChargeUse`) — Rhino Strike's shield
  // clause is the charge's no-provoke rider, not a requirement to wield a shield.
  const requires = requirementPredicate(chargeUse ? chargeUse.requirementRest : requirement) ?? undefined;
  // "This attack does not provoke opportunity attacks" is about the attack
  // itself; the same words inside a move clause set the move's own flag.
  // 0.8.330 (Elf-Eyed Archery, Wind Spirits, Fang and Web Strike: "Special: Using this power doesn't provoke opportunity
  // attacks."): the contraction and the "using"/"making" spellings are the same rule — the Special line had them unread
  // and the card provoked. "… doesn't provoke an opportunity attack FROM THE TARGET" (Close-Combat Shot, Dead Stop,
  // Escaping Shot) is scoped to one creature, which the card-wide flag cannot say; it is reported on the Special line.
  const noProvoke = noProvokeFold || /\b(?:(?:using|making)\s+)?(?:this|the) (?:attack|power) (?:does not|doesn't) provoke\b(?!\s+(?:an? )?opportunity attacks?\s+from\b)/i.test(
    `${p.hitLine ?? ''} ${p.effectLine ?? ''} ${p.specialLine ?? ''}`);

  // Schema 61 (tracker DamlZHYC97C52B2DIdiT): Thunder Hooves Rage — "Until the rage ends, you can
  // move through one or two enemies' spaces during each of your turns. When you move through an enemy's space,
  // your next attack against that enemy during the same turn deals 1[W] extra damage." The grammar had read the
  // rider as extra damage on EVERY move (to nobody) and noted the crossing; both halves are decided shapes now:
  // a `passThroughEnemies` budget of 2 for the rage, and a crossing-granted one-turn hit trigger against that
  // enemy carrying the 1[W].
  if (/^thunder hooves rage$/i.test(p.name.trim())) {
    const stance = effect.find(e => e.kind === 'stance');
    effect.splice(0, effect.length, ...(stance ? [stance] : []),
      { kind: 'passThroughEnemies', perTurn: 2, duration: 'stance', who: 'self' },
      { kind: 'grantTrigger', duration: 'stance', who: 'self', trigger: {
        when: 'movedThroughEnemy', who: 'self', actionCost: 'none', auto: true, label: p.name, feature: 'thunderHoovesRage',
        then: { effects: [{ kind: 'grantTrigger', duration: 'thisTurn', who: 'self', trigger: {
          when: 'hit', who: 'self', actionCost: 'none', auto: true, label: `${p.name}: 1[W] extra`, feature: 'thunderHoovesRider',
          filter: { onlyOther: 'target', oncePerTurn: true },
          then: { effects: [{ kind: 'damage', damage: { weaponDice: 1, type: [], auto: true, extra: true }, who: 'target' }] },
        } }] },
      } });
    for (let i = notAutomated.length - 1; i >= 0; i--) {
      if (/move through one or two enemies|your next attack against that enemy/i.test(notAutomated[i])) notAutomated.splice(i, 1);
    }
  }

  // 0.8.305 (tracker O1X8hR67zWWkVH9Irx4f): A BEAST FORM CARD'S FORM IS A BEAST FORM. A druid's "Form of …"
  // daily ("Form of the Primeval Bear": Beast Form, Implement, Primal — "You assume the form of the primeval bear
  // until the end of the encounter") entered a form of its own, and one form supersedes the form before it, so the
  // druid who wild-shaped and then assumed the bear counted as in NO beast form: Grasping Claws, the card's own
  // Primeval Bear Attack and every beast-form talent were refused, and the beast-form defenses were dropped. The
  // printed Beast Form keyword says what the form is; the flag rides the stance and `inBeastForm` reads it.
  if (keywords.includes('beast form')) {
    for (let i = 0; i < effect.length; i++) {
      const e = effect[i];
      if (e.kind === 'stance' && (e.form ?? 'stance') === 'form') effect[i] = { ...e, beastForm: true };
    }
  }

  // 0.8.306: every stance remembers the CARD that entered it. The stance's own label is what the sentence
  // calls the form — "You assume the form of the primeval bear" makes the label "primeval bear" — while
  // another card's Requirement line names the power ("The power Form of the Primeval Bear must be active in
  // order to use this power"). Without the card's name the `self.powerActive` predicate has nothing to match,
  // so it is stamped here for every stance on every card, not for one feat list.
  for (let i = 0; i < effect.length; i++) {
    const e = effect[i];
    if (e.kind === 'stance' && !e.sourcePower) effect[i] = { ...e, sourcePower: p.name };
  }

  // 0.8.351 (O-GRAMMAR-B item 3): "Until the end of your next turn, you can use the Echoing Boom Attack power" — the parent's
  // window for its child, kept on the user while it is open (`self.powerActive` reads it). Not for a card the engine judges
  // by its stance or by what it places.
  {
    const judgedOtherwise = effect.some(e => e.kind === 'stance') || !!placedBy({ effect, hit, miss, before: [] } as unknown as PowerDef);
    if (!judgedOtherwise) {
      for (const w of readPowerWindows([['effect', p.effectLine], ['hit', p.hitLine], ['miss', p.missLine]], p.sustainLine, p.name)) {
        (w.line === 'hit' ? hit : w.line === 'miss' ? miss : effect).push(w.effect);
        // The sentence stays a note here: whether it is playable depends on the child being on the bar, which only the seat
        // knows — the sheet's child pointer (`childCardPointer`) turns it into an engine-judged line when it is.
      }
    }
  }

  /**
   * A card with NO printed Target line and no attack roll targets nobody. RC's power format makes the Target
   * entry optional — it "appears only if the power directly affects creatures or objects" — and an Effect-only
   * card does what it says whether or not anyone is standing there (the drow's Cloud of Darkness: a Minor
   * Action, Close burst 1, an Effect line and nothing else). The default below it (`targetsFrom`: a close or
   * area card with no Target line aims at "each enemy") is right for an ATTACK whose Target line the compendium
   * dropped, and wrong for this: the seat was asked to choose targets before a burst that targets no one
   * (tracker WllWOhELRMlguqjGtKps). `count: 0` is the honest reading — no targets to pick and none
   * gathered — and the view omits the spec entirely, so the card's button reads "Use".
   *
   * It is deliberately narrow, and fails closed. Only a card whose whole compiled body PLACES something — a
   * zone, a conjuration, a summoned creature — reads this way, because those three are the effects the engine
   * puts down from the actor's square and an origin, never from a chosen creature. Any rider with a subject
   * (whose default subject is "the target") keeps today's reading, whatever the compendium row carries: an
   * Effect line that speaks about a creature is proof a Target line was meant.
   */
  // 0.8.318 (Specter of Doubt): the offer each failed save makes — the secondary attack as a free action, against one
  // enemy the stage reaches from the primary target (the seat picks; the engine picks when nobody is asked). It rides
  // every save-ends effect the Hit and Miss lines apply, so the target's own save is what sets it off.
  let secondaryOn: 'eachFailedSave' | undefined;
  if (eachFailedSaveOffer && secondary) {
    const within = /\bwithin (\d+) squares? of the primary target\b/i.exec(p.secondaryTargetLine ?? '');
    const use: Effect = { kind: 'usePower', power: secondary.id };
    // 0.8.318 (owed round): "You CAN make the following secondary attack" — the seat may decline the pick
    // (`choose.optional`); the engine's own answer (a timeout, an automatic seat) still makes the attack.
    const offer: Effect[] = within ? [{ kind: 'choose', who: `oneEnemyWithin${within[1]}OfTarget` as EffectWho, then: [use], optional: true }] : [use];
    const isSaveEnds = (d: unknown): boolean => d === 'saveEnds' || (typeof d === 'object' && d != null && (d as { kind?: string }).kind === 'saveEnds');
    let attached = 0;
    for (const list of [hit, miss]) {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if ((e.kind === 'grantTrigger' || e.kind === 'condition') && isSaveEnds(e.duration)) {
          list[i] = { ...e, duration: { ...(typeof e.duration === 'object' ? e.duration : {}), kind: 'saveEnds', eachFailedSave: offer } } as Effect;
          attached += 1;
        }
      }
    }
    if (attached) secondaryOn = 'eachFailedSave';
    else note(`Each Failed Saving Throw: ${eachFailedSaveText} (no save-ends effect on the card to hang it on)`);
  }

  const placesOnly = effect.length > 0 && effect.every(e =>
    (e.kind === 'zone' && e.follows !== 'target') || e.kind === 'conjure' || e.kind === 'summon');
  const untargeted = !attack && !((p.target ?? '').trim()) && area.kind !== 'personal' && placesOnly
    && hit.length === 0 && miss.length === 0 && !secondary && !trigger
    && before.length === 0 && betweenAttacks.length === 0;
  const cardTargets: TargetSpec = untargeted ? { ...targets, count: 0 } : targets;

  // 0.8.330 (One-Two Punch, real-play telemetry): "If you hit both targets, you can deal your Sneak Attack damage to each
  // target instead of just one." — the class feature's once-per-turn limit is lifted for this attack once both targets
  // are hit (`eachTargetIfAllHit`; each hit still needs the feature's own conditions). One card prints it.
  let eachTargetIfAllHit: string[] | undefined;
  if (attack && (cardTargets.count === 'two' || cardTargets.count === 'three')) {
    const at = notAutomated.findIndex(n => /^if you hit (?:both|all(?: the)?|all three) targets?,\s*you can deal your ([a-z' ]+?) damage to each (?:target|of them)(?: instead of (?:just|only) one)?\.?$/i.test(n.trim()));
    if (at >= 0) {
      const name = /deal your ([a-z' ]+?) damage/i.exec(notAutomated[at])![1].trim().toLowerCase().replace(/'/g, '');
      eachTargetIfAllHit = [name.split(/\s+/).map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join('')];
      notAutomated.splice(at, 1);
    }
  }

  // 0.8.330 (Thunder of Judgment, two seated Invokers; 11 cards print the shape): "1d6 + Wisdom modifier thunder damage,
  // OR 2d6 + Wisdom modifier thunder damage IF YOU TARGET ONLY ONE CREATURE" — the hit's damage swaps its dice when the
  // condition holds (`DamageSpec.alternates`, read at the roll). Only when the alternative differs from the printed
  // damage in its dice alone (the same ability, the same type) and the condition is a predicate the grammar reads; the
  // sheet's resolved expression keeps its flat tail, the head dice change. Anything else stays reported.
  {
    const damageEffect = hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage');
    const at = notAutomated.findIndex(n => /^or \d+d\d+\s*\+\s*(?:your\s+)?[a-z]+ modifier (?:[a-z]+ )?damage if .+$/i.test(n.trim()));
    if (damageEffect && at >= 0) {
      const altText = notAutomated[at].trim();
      const am = /^or (\d+d\d+)\s*\+\s*(?:your\s+)?([a-z]+) modifier ((?:[a-z]+ )?)damage if (.+?)\.?$/i.exec(altText)!;
      const printed = parseDamageLine(hitLine);
      const printedAbility = printed?.abilityGroups[0];
      const sameAbility = printedAbility?.length === 1 && ABILITY_WORDS[am[2].toLowerCase()] === printedAbility[0];
      const sameType = damageTypesFor(`${am[3]}damage`, []).join() === damageTypesFor(hitLine, []).join();
      const predicate = predicateFrom(am[4]);
      const base = damageEffect.damage.dice ?? '';
      const head = /^\s*(\d+d\d+)/i.exec(base);
      if (printed?.flatDice && head && head[1].toLowerCase() === printed.flatDice.toLowerCase() && damageEffect.damage.weaponDice == null && sameAbility && sameType && predicate) {
        damageEffect.damage = { ...damageEffect.damage, alternates: [...(damageEffect.damage.alternates ?? []), { predicate, dice: `${am[1]}${base.slice(head[0].length)}` }] };
        notAutomated.splice(at, 1);
      }
    }
  }

  // 0.8.330 (lane pn-wrong-auto-2): a roll answer whose PRICE or DRAWBACK the grammar left in the notes is not made — the
  // reroll, the bonus or the automatic save would be free. Infernal Respite ("If the new save fails, lose a healing
  // surge"), Good Timing ("If you still miss …, you take psychic damage"), Reluctant Sacrifice ("You and the target each
  // take damage equal to your level"), Tharizdun's Madness Spiral ("… you are stunned"), Guidance of the Past (dazed),
  // Demonic Ferocity ("your allies provoke opportunity attacks from you"). The trigger goes and the whole card is made by
  // hand from its notes. A price the grammar reads is paid instead (Body over Mind's lost surge, Extra Effort's −2 on the
  // next save, the Orb of Crimson Commitment's spent surge).
  // (0.8.348, D-REROLL: an ALLY's missed attack roll used to be answered only after the attack had resolved — Death for
  // Death took the ally's surge and rerolled nothing — so such a card was made by hand. The ally's miss is now offered at
  // the roll's stage one, before the roll is judged (`attack.ts`, `allyMisses` with `onlyRerolls`), and the reroll on the
  // trigger's own effects — with its bonus, `rerollAttack.bonus` — is what that window reads.)
  // …and the same for a reroll answered when the action point is SPENT ("You spend an action point to make an attack and
  // miss. Effect: Reroll the triggering attack roll …" — Fate's Chaos): the attack has not been rolled yet, the reroll has
  // nothing to change, and the card was spent for nothing.
  if (trigger && trigger.when === 'spendActionPoint' && changesRoll(trigger)) {
    trigger = undefined;
    for (let i = effect.length - 1; i >= 0; i -= 1) if (ROLL_KINDS.has(effect[i].kind)) effect.splice(i, 1);
    note("the reroll of the action point's attack is not automated (the point is spent before the attack is rolled) — make it by hand");
  }
  // 0.8.353 (O-REROLL-D): a head that lists a skill check beside the attack roll or the save (Profound Flashback, Fated
  // Outcome, Fool's Luck) answers the failed check too — a further head, the check rerolled (`rerollCheckText.ts`).
  if (trigger && triggerLine) {
    const before = trigger;
    trigger = withSkillCheckHead(trigger, triggerLine, effect);
    if (trigger !== before) for (let i = notAutomated.length - 1; i >= 0; i -= 1) if (/^the reroll of the ally's failed skill check is not automated\b/i.test(notAutomated[i])) notAutomated.splice(i, 1);
    // "An ally within range … makes a skill check" (Crucial Advice, Ranged 5): the card's own range.
    if (trigger.when === 'skillCheckFailed' && trigger.who === 'ally' && trigger.filter?.range == null && area.kind === 'ranged' && /\bwithin range\b/i.test(triggerLine)) trigger = { ...trigger, filter: { ...(trigger.filter ?? {}), range: area.range } };
  }
  // 0.8.348 (D-REROLL): a reroll answers only the window its roll is shown in — an attack roll at its stage one or at the
  // defender's hit window, the damage roll at the attacker's own hit window. Read off a head that fires anywhere else (an
  // enemy's attack before it is rolled, another creature's damage), it would be spent and reroll nothing: made by hand.
  if (trigger) {
    const fx = [...(trigger.then.effects ?? []), ...(trigger.then.power?.effect ?? [])];
    const attackReroll = trigger.interruptEffect === 'rerollAttack' || fx.some(e => e.kind === 'rerollAttack' || e.kind === 'rollTwice');
    const damageReroll = fx.some(e => e.kind === 'rerollDamage');
    const preRoll = trigger.when === 'attacked' || trigger.when === 'targetedByRanged' || trigger.when === 'allyAttacked';
    const wrongDamage = (damageReroll && !(trigger.when === 'hit' && (trigger.who ?? 'self') === 'self'))
      // 0.8.351 (O-REROLL-B): a check reroll answers only a failed check.
      || (fx.some(e => e.kind === 'rerollCheck') && trigger.when !== 'skillCheckFailed' && !(trigger.also ?? []).some(h => h.when === 'skillCheckFailed'));
    if ((attackReroll && preRoll && !trigger.alsoWhen) || wrongDamage) {
      trigger = undefined;
      for (let i = effect.length - 1; i >= 0; i -= 1) if (ROLL_KINDS.has(effect[i].kind)) effect.splice(i, 1);
      note(`the ${wrongDamage ? 'damage' : 'attack'} reroll is not automated (its trigger is not the moment that roll is shown) — make it by hand`);
    }
  }
  // 0.8.351 (O-REROLL-B): a dice reroll on the Effect line of a card with no trigger has no roll of its own to answer: on an
  // attack it is the attack's own damage roll (read with the Hit line's — `attack.ts ownHitDamageRerolls`); anywhere else
  // it would be spent on nothing, so it is made by hand.
  // …and a standing dice reroll "against that target" on a card whose target is a PICK ("Choose a target within 10 squares
  // of you. That target gains the mark of the Raven Queen …" — the Raven Queen's Shroud) is granted inside the pick, so
  // "that target" binds to the creature chosen, not to the user.
  {
    const pick = effect.find((e): e is Extract<Effect, { kind: 'choose' }> => e.kind === 'choose' && !!e.then?.length);
    const at = effect.findIndex(e => e.kind === 'grantTrigger' && e.trigger.feature === 'rerollOneDamageDie' && e.trigger.filter?.onlyOther === 'target');
    if (pick && at >= 0) { pick.then = [...pick.then, ...effect.splice(at, 1)]; pick.asTarget = true; }
  }
  // …and an initiative reroll for "each ally in the burst" made at the start of the fight, before any area is placed: the
  // burst's size is the reach (`rerollInitiative.within`).
  // With no burst read (an item power whose "Close burst 10" the item head did not carry), the allies' half is by hand.
  if (area.kind === 'closeBurst') for (const e of [...effect, ...(trigger?.then.effects ?? [])]) { if (e.kind === 'rerollInitiative' && e.who === 'eachAllyInArea') e.within = area.size; }
  else if ([...effect, ...(trigger?.then.effects ?? [])].some(e => e.kind === 'rerollInitiative' && e.who === 'eachAllyInArea')) {
    for (let i = effect.length - 1; i >= 0; i -= 1) { const e = effect[i]; if (e.kind === 'rerollInitiative' && e.who === 'eachAllyInArea') effect.splice(i, 1); }
    if (trigger?.then.effects) trigger.then.effects = trigger.then.effects.filter(e => !(e.kind === 'rerollInitiative' && e.who === 'eachAllyInArea'));
    note("the allies' initiative reroll is not automated (the burst is not read on this card) — make it by hand; the user's own reroll is made");
  }
  if (!trigger && effect.some(e => e.kind === 'rerollDamage')) {
    const moved = effect.filter(e => e.kind === 'rerollDamage');
    for (let i = effect.length - 1; i >= 0; i -= 1) if (effect[i].kind === 'rerollDamage') effect.splice(i, 1);
    if (attack && hit.some(e => e.kind === 'damage')) hit.push(...moved);
    else note('the damage reroll is not automated (this card makes no damage roll for it to answer) — make it by hand');
  }
  // 0.8.351 (O-REROLL-B): a failed skill check is answered only by a REROLL of it (`engine/checkReroll.ts`); any other
  // answer on that head (a bonus to the triggering roll — Ancestral Guidance) is not made, and the card says so.
  if (trigger && trigger.when === 'skillCheckFailed' && ![...(trigger.then.effects ?? []), ...(trigger.then.power?.effect ?? [])].some(e => e.kind === 'rerollCheck' || e.kind === 'rollTwice')) {
    trigger = undefined;
    effect.length = 0;
    note('the answer to a skill check is not automated (the delve answers a failed check only by rolling it again) — make the card by hand: skill check and dislike the result');
  }
  // …the same for "You roll initiative and dislike the result": answered at the start of the fight, after the roll — only
  // a reroll of it does anything there (a "+10 bonus to your initiative check" — Battle Awareness — would land too late).
  if (trigger && trigger.when === 'startOfEncounter' && /\binitiative\b[^.]*\bdislike the result\b/i.test(triggerLine ?? '')
    && ![...(trigger.then.effects ?? []), ...(trigger.then.power?.effect ?? []), ...effect].some(e => e.kind === 'rerollInitiative')) {
    trigger = undefined;
    effect.length = 0;
    note('the answer to a disliked initiative roll is not automated (the delve answers it only by rolling initiative again) — make the card by hand');
  }
  // …and a check reroll on a card whose trigger is not read (Sea Legs' "to balance or hop down", Studied Casting's ritual):
  // there is no failed check for it to answer, so it is by hand, said.
  if (!trigger && effect.some(e => e.kind === 'rerollCheck')) {
    for (let i = effect.length - 1; i >= 0; i -= 1) if (effect[i].kind === 'rerollCheck') effect.splice(i, 1);
    note('the reroll of the check is not automated (its trigger is not read) — make it by hand');
  }
  // …and a damage answer whose CENTRE is unread: "Use this power when you would take fire damage. You take no fire damage,
  // you gain a +2 power bonus to speed until the end of your next turn, and you can spend a healing surge." (the Robes of
  // Defying Flames, Frost and Storms) — the immunity to the triggering damage was noted while the speed bonus and the
  // surge fired: half a card, the half that is a reward for the damage taken in full. The card is made by hand.
  if (trigger && trigger.when === 'takesDamage') {
    const centre = notAutomated.find(n => /^you take no (?:[a-z]+(?: or [a-z]+)? )?damage$/i.test(n.trim()));
    if (centre) {
      trigger = undefined;
      effect.length = 0;
      note(`the interrupt is not made: "${centre.trim()}" is not read — make the card by hand`);
    }
  }
  // …and a damage answer whose PRICE is unread (Destiny Inversion: "The triggering attack deals no damage to you. Instead,
  // you take ongoing damage equal to half the triggering attack's damage (save ends)" — the damage vanished for nothing).
  if (trigger && (trigger.then.effects ?? []).some(e => e.kind === 'reduceDamage')) {
    const price = notAutomated.find(n => /^instead,? you take\b/i.test(n.trim()) || ROLL_DRAWBACK.test(n));
    if (price) {
      trigger = undefined;
      effect.length = 0;
      note(`the damage answer is not made: its price is not read ("${price.replace(/\s+/g, ' ').slice(0, 120)}") — make it by hand`);
    }
  }
  // 0.8.330 (lane pn-wrong-auto-2 — the action point as a price on a card): "You must spend an action point to use this
  // power. When you do, roll 1d20 … 1–9: Lose 1 healing surge … 10–19: +1 to attack rolls and defenses …" (Talisman of
  // Fortune: every row applied, no point spent), "Regain the use of an encounter power, or spend an action point to regain
  // the use of a daily power" (Shield of Speed and Evasion: both regained, no point spent). A card has no action-point price
  // in the engine; it is made by hand.
  {
    const apCard = [effectLine, hitLine].find(t => t && /\b(?:must|or)\s+spend\s+(?:an|one|1)\s+action\s+points?\b/i.test(t));
    if (apCard && (trigger || effect.length || hit.some(e => e.kind !== 'damage'))) {
      trigger = undefined;
      effect.length = 0;
      note(`the card's action-point price is not automated — make it by hand: ${apCard.replace(/\s+/g, ' ').trim().slice(0, 160)}`);
    }
  }
  // 0.8.351 (O-REROLL-B): a damage reroll's printed price, read so the reroll is made and paid for — Demonic Bargain's
  // "You then take psychic damage equal to twice your level" (taken when the answer is made), Damage Gambit's higher /
  // lower pair (settled with the reroll). Read whole or the guard below keeps the card by hand.
  if (trigger && (trigger.then.effects ?? []).some(e => e.kind === 'rerollDamage')) {
    const priced = readDamageRerollPrices(notAutomated, ctx.level ?? 1);
    if (priced.used.length) {
      for (const i of [...priced.used].sort((a, b) => b - a)) notAutomated.splice(i, 1);
      const fx = (trigger.then.effects ?? []).map(e => (e.kind === 'rerollDamage' && priced.gambit ? { ...e, gambit: priced.gambit } : e));
      trigger = { ...trigger, then: { ...trigger.then, effects: [...fx, ...priced.effects] } };
    }
  }
  if (trigger && changesRoll(trigger)) {
    const price = notAutomated.find(n => ROLL_DRAWBACK.test(n));
    if (price) {
      trigger = undefined;
      for (let i = effect.length - 1; i >= 0; i -= 1) if (ROLL_KINDS.has(effect[i].kind)) effect.splice(i, 1);
      note(`the roll answer is not made: its price is not read ("${price.replace(/\s+/g, ' ').slice(0, 120)}") — make it by hand`);
    }
  }

  const def: PowerDef = {
    id: p.id,
    name: p.name,
    action,
    usage,
    keywords,
    ...(optionalKeywords.length ? { optionalKeywords } : {}),
    ...(keywordsInBeastForm.length ? { keywordsInBeastForm } : {}),
    kind: attack ? 'attack' : (p.type ?? '').toLowerCase() === 'feature' ? 'feature' : 'utility',
    // S7 (summon.conjuration): the card's attack is made FROM the conjuration it makes ("One creature adjacent to
    // the flaming sphere").
    area: conjuredAttackArea
      ?? (conjureOrigin && area.kind !== 'personal' && area.kind !== 'wall' && !area.origin ? { ...area, origin: 'conjuration' as const } : area),
    targets: cardTargets,
    ...(attack ? { attack } : {}),
    hit,
    miss,
    effect,
    ...(trigger ? { trigger } : {}),
    ...(secondary ? { secondary } : {}),
    ...(secondaryAlways ? { secondaryAlways: true } : {}),
    ...(secondaryAfterEffect ? { secondaryAfterEffect: true } : {}),
    ...(secondaryOn ? { secondaryOn } : {}),
    ...(secondaryRequires ? { secondaryRequires } : {}),
    ...(bothHit ? { bothHit } : {}),
    ...(requirement ? { requirement } : {}),
    ...(requires ? { requires } : {}),
    ...(noProvoke ? { noProvoke: true } : {}),
    ...(sustainMatch ? { sustain: sustainMatch[1].toLowerCase() as 'minor' | 'move' | 'standard' } : sustainFromLine ? { sustain: sustainFromLine } : {}),
    ...(basic ? { basic } : {}),
    ...(basicSubstitute ? { basicSubstitute } : {}),
    ...(eachTargetIfAllHit ? { eachTargetIfAllHit } : {}),
    ...(chargeable || chargeRequired ? { chargeable: true } : {}),
    ...(chargeRequired ? { charge: 'required' as const } : {}),
    // 0.8.317 (Rhino Strike): the attack of a charge and nothing else, and what its charge's movement provokes.
    ...(chargeUse?.only ? { chargeable: true, chargeOnly: true } : {}),
    ...(chargeUse?.quiet ? { chargeNoProvoke: chargeUse.quiet.when ? { when: chargeUse.quiet.when } : {} } : {}),
    ...(before.length ? { before } : {}),
    ...(betweenAttacks.length ? { betweenAttacks } : {}),
    ...(oncePerRound ? { oncePerRound: true } : {}),
    ...(oncePerTurn ? { oncePerTurn: true } : {}),
    ...(notExpended ? { notExpended } : {}),
    ...(p.className ? { className: p.className.toLowerCase() } : {}),
    ...(p.level != null ? { level: p.level } : {}),
    // The card's printed Special, whole — the stand-in sentence lifted into `basicSubstitute` still shows on the card.
    ...(pIn.specialLine ? { special: pIn.specialLine } : {}),
    ...(p.synthesized ? { synthesized: true } : {}),
    ...(notAutomated.length > 0 ? { notAutomated: [...notAutomated] } : {}),
    text: {
      ...(p.attackLine ? { attack: p.attackLine } : {}),
      ...(p.hitLine ? { hit: p.hitLine } : {}),
      ...(p.missLine ? { miss: p.missLine } : {}),
      ...(p.effectLine ? { effect: p.effectLine } : {}),
      ...(p.target ? { target: p.target } : {}),
      ...(p.triggerLine ? { trigger: p.triggerLine } : {}),
      ...(p.rangeLine ? { range: p.rangeLine } : {}),
    },
  };

  // 0.8.351 (O-GRAMMAR-C item 3, Obliterating Blaze): "When the target is reduced to 0 hit points …, make a secondary attack" —
  // the stage is the drop's response (measured from the dropped creature), not a swing after the hit.
  if (dropSecondaryStage(def)) {
    for (let i = notAutomated.length - 1; i >= 0; i--) if (DROP_SECONDARY_NOTES.some(re => re.test(notAutomated[i].trim()))) notAutomated.splice(i, 1);
    if (notAutomated.length) def.notAutomated = [...notAutomated]; else delete def.notAutomated;
  }
  // 0.8.351 (O-GRAMMAR-C item 6, Furious Immolation): the secondary burst on the primary's origin square, repeated by the sustain.
  {
    // 0.8.351 (O-GRAMMAR-C items 5/6): and a zone's Sustain line that makes the secondary attack again (Furious Immolation,
    // Hunger of Hadar, Astral Storm, Feast of Destruction's Sustain Standard) — the stage on the zone's centre square.
    const answered = [...(sameOriginSecondary(def) ?? []), ...sustainSecondary(def, p.sustainLines ?? [p.sustainLine])];
    if (answered.length) {
      for (let i = notAutomated.length - 1; i >= 0; i--) if (answered.some(re => re.test(notAutomated[i].trim()))) notAutomated.splice(i, 1);
      if (notAutomated.length) def.notAutomated = [...notAutomated]; else delete def.notAutomated;
    }
  }
  // 0.8.353 (O-GRAMMAR-D): the first Sustain line O-GRAMMAR-A said by hand, read whole — the zone or conjuration moves with the
  // sustain, the attack is repeated, the sustain's requirements refuse the button, its cost is paid, the zone's creatures take
  // its push, pull, heal or damage. A card that keeps nothing up of its own keeps the use (its end-of-next-turn effects on the
  // sustain clock, or a marker).
  if (p.sustainLine) {
    const said = sustainNoteFor(p.sustainLine);
    const at = notAutomated.findIndex(n => said.test(n.trim()));
    const read = at >= 0 ? readSustainSpec(p.sustainLine, def, t => parseEffectText(t, { ...effectCtx, who: 'effect' }),
      l => readSustainLine(l, true, t => parseEffectText(t, { ...effectCtx, who: 'effect' }))?.onSustain ?? null) : null;
    if (read) {
      const { text: _text, ...rest } = read.spec;
      if (Object.keys(rest).length) def.sustainSpec = read.spec;
      if (read.zoneOnSustain.length) {
        const zoneFx = [def.effect, def.hit, def.miss].flat().find((e): e is Extract<Effect, { kind: 'zone' }> => e.kind === 'zone' && typeof e.duration === 'string' && /^sustain/.test(e.duration));
        if (zoneFx) zoneFx.onSustain = [...(zoneFx.onSustain ?? []), ...read.zoneOnSustain];
      }
      if (sustainHostOf(def) === 'use') sustainTheUse(def, read.action);
      notAutomated.splice(at, 1);
      if (notAutomated.length) def.notAutomated = [...notAutomated]; else delete def.notAutomated;
    } else if (at < 0 && sustainHostOf(def) === 'use' && readSustainLine(p.sustainLine, false, t => parseEffectText(t, { ...effectCtx, who: 'effect' }))?.persistOnly) {
      // "Sustain Minor: The effect persists." on a card that keeps no zone or conjuration up: its end-of-next-turn effects ride
      // the sustain clock, so the Sustain button exists and keeps them (there had been nothing to sustain).
      const act = /^\s*sustain\s+(minor|move|standard)/i.exec(p.sustainLine)?.[1]?.toLowerCase() as 'minor' | 'move' | 'standard' | undefined;
      if (act) sustainTheUse(def, act, { marker: false });
    }
  }
  // 0.8.351 (O-GRAMMAR-C item 4, Elemental Transformation Secondary Power): the Hit line's branches by the d10's damage type.
  if (typedBranchRows(def, t => parseEffectText(t, { ...effectCtx, who: 'hit' }))) {
    for (let i = notAutomated.length - 1; i >= 0; i--) if (TYPED_BRANCH_NOTES.some(re => re.test(notAutomated[i].trim()))) notAutomated.splice(i, 1);
    if (notAutomated.length) def.notAutomated = [...notAutomated]; else delete def.notAutomated;
  }
  // 0.8.351 (O-GRAMMAR-C item 4, Caiphon's Hungry Mercy): each creature rolls its own d6 for the power its surge recovers.
  if (surgeRecoveryRows(def)) {
    for (let i = notAutomated.length - 1; i >= 0; i--) if (SURGE_RECOVERY_NOTES.some(re => re.test(notAutomated[i].trim()))) notAutomated.splice(i, 1);
    if (notAutomated.length) def.notAutomated = [...notAutomated]; else delete def.notAutomated;
  }
  // 0.8.351 (O-GRAMMAR-C item 4, Modron Toy): a roll the card gives the DM is not rolled in the fight.
  if (dmRollTable(def, notAutomated)) def.notAutomated = [...notAutomated];
  // 0.8.351 (O-GRAMMAR-C item 4, Seed of Chaos): the AP attack's roll is made after that attack, each row read whole.
  if (seedOfChaosRows(def, t => parseEffectText(t, { ...effectCtx, who: 'effect' }))) {
    for (let i = notAutomated.length - 1; i >= 0; i--) if (SEED_ROW_NOTES.some(re => re.test(notAutomated[i].trim()))) notAutomated.splice(i, 1);
    if (notAutomated.length) def.notAutomated = [...notAutomated]; else delete def.notAutomated;
  }
  // 0.8.308: the build rider's revised distance, onto whatever move the card printed — on any line, and inside
  // the wrappers the grammar nests moves in. The card's DISPLAYED text keeps the sentence: only the compiled
  // distance changes, so the seat still reads why its shift is longer than the printed 2.
  if (distanceRevisions.revisions.length) applyDistanceRevisions(def, distanceRevisions.revisions, note, ctx.abilities);
  for (const caveat of distanceRevisions.caveats) if (!applyAdjacencyCaveat(def, caveat)) note(caveat);
  // 0.8.317 (E1, Fury of Gibbeth): a Miss line's check with no DC of its own is the Hit line's check, DC and all.
  inheritCheckDcs([...def.hit, ...def.effect], def.miss);
  if (def.secondary) inheritCheckDcs([...def.secondary.hit, ...def.secondary.effect], def.secondary.miss);
  for (const [key, line] of Object.entries(distanceRevisions.printed)) {
    if (key === 'hitLine') def.text!.hit = line;
    else if (key === 'missLine') def.text!.miss = line;
    else if (key === 'effectLine') def.text!.effect = line;
  }
  if (distanceRevisions.revisions.length && notAutomated.length > 0) def.notAutomated = [...notAutomated];

  // 0.8.309 (Dual Strike): a stage whose ATTACK line names a hand rolls that hand for its damage too. The hand
  // mark can sit on either line — "1[W] damage (off-hand weapon)" on the Hit line (25 cards, read per weapon
  // term) or "Strength vs. AC (off-hand weapon)" on the Attack line (13 secondary stages and 11 primaries) — and
  // a stage marked on the attack alone was rolling the MAIN weapon's die beside an off-hand attack roll. A term
  // the Hit line marked for itself is never overwritten: the card said which hand that one is.
  applyAttackHand(def);
  // 0.8.330 (tracker GgBlDr76eyOysT8CuW8B — Acid Surge, Genasi racial: "Personal. Attack: … vs. Reflex. Hit: 1d8
  // + … acid damage. Effect: You shift half your speed over ground or liquid terrain and through squares occupied by
  // enemies. You must end your movement in an unoccupied square. You make the attack against each creature whose space
  // you enter."). A PERSONAL card whose attack is aimed at the creatures its own shift enters: the attack was compiled
  // against the card's only target, its user ("Merry Sara 1 hits Merry Sara 1 for 9 acid"), and the shift could not
  // cross an enemy. The attack becomes a stage made after the shift against each creature its path entered
  // (`usePower who 'enteredDuringMove'`); the shift carries the leave to pass through enemies' squares for its own
  // length (a `passThroughEnemies` condition this power ends again) and lets the seat pick the route by the creatures
  // it enters (`pathChoice 'entered'`). "You must end your movement in an unoccupied square" is the shift's ordinary
  // rule (`canOccupy`). Read as a shape — a personal attack card whose Effect line aims "the attack" at "each creature
  // (enemy) whose space you enter" — not by the card's name.
  {
    const entered = ENTERED_SPACES_ATTACK.exec(p.effectLine ?? '');
    const mi = def.effect.findIndex(e => e.kind === 'shift' && (e.who ?? 'self') === 'self');
    if (entered && def.attack && def.area.kind === 'personal' && mi >= 0 && !def.secondary && !trigger) {
      const side = /^enem/i.test(entered[1]) ? 'enemy' as const : 'creature' as const;
      const through = THROUGH_ENEMY_SQUARES.test(p.effectLine ?? '');
      const stage: PowerDef = {
        id: `${def.id}-entered`, name: def.name, action: 'none', usage: { kind: 'atWill' }, keywords: def.keywords, kind: 'attack',
        area: { kind: 'melee', reach: 1 }, targets: { count: 'each', filter: side, text: `each ${side} whose space you enter` },
        attack: def.attack, hit: def.hit, miss: def.miss, effect: [],
        text: { ...(def.text?.attack ? { attack: def.text.attack } : {}), ...(def.text?.hit ? { hit: def.text.hit } : {}) },
      };
      const shift = { ...(def.effect[mi] as Extract<Effect, { kind: 'shift' }>), pathChoice: 'entered' as const };
      def.effect = [
        ...def.effect.slice(0, mi),
        ...(through ? [{ kind: 'passThroughEnemies' as const, perTurn: 99, duration: 'thisTurn' as const, who: 'self' as const }] : []),
        shift,
        { kind: 'usePower', power: stage.id, who: 'enteredDuringMove' },
        ...(through ? [{ kind: 'endEffects' as const, which: ['passThroughEnemies' as const], who: 'self' as const, ownLabel: true }] : []),
        ...def.effect.slice(mi + 1),
      ];
      def.secondary = stage;
      delete def.attack;
      def.hit = [];
      def.miss = [];
      def.kind = 'utility';
      def.targets = { count: 'one', filter: 'self' };
      // The sentences now read: the aim of the attack, the end square, and the passing through enemies (the liquid
      // terrain the shift may cross stays a note — the engine shifts it over the ground like any other shift).
      for (let i = notAutomated.length - 1; i >= 0; i -= 1) {
        const n = notAutomated[i].trim();
        if (ENTERED_SPACES_ATTACK.test(n) || END_UNOCCUPIED.test(n)) notAutomated.splice(i, 1);
        else if (through && THROUGH_ENEMY_SQUARES.test(n)) {
          const rest = n.replace(/\s*(?:and\s+)?through\s+(?:squares|spaces)\s+occupied\s+by\s+enemies\b/i, '').replace(/\s*(?:and\s+)?through\s+enem(?:y|ies)'?s?\s+(?:squares|spaces)\b/i, '').trim();
          if (rest) notAutomated[i] = rest; else notAutomated.splice(i, 1);
        }
      }
      if (notAutomated.length) def.notAutomated = [...notAutomated]; else delete def.notAutomated;
    }
  }
  // 0.8.330: the lifted "If <state>, this damage is maximized" (see `maximizeWhen` above) on the Effect line's damage.
  if (maximizeWhen) {
    const seen = new Set<DamageSpec>();
    for (const e of [...def.effect, ...(def.trigger?.then.effects ?? [])]) {
      if (e.kind !== 'damage' || seen.has(e.damage)) continue;
      seen.add(e.damage);
      const d = e.damage;
      const dice = /^(\d+)d(\d+)$/i.exec((d.dice ?? '').replace(/\s+/g, ''));
      if (!dice || d.ability || d.weaponDice || d.flat || d.alternates?.length) continue;
      d.alternates = [{ predicate: maximizeWhen.predicate, dice: String(parseInt(dice[1], 10) * parseInt(dice[2], 10)) }];
    }
    if (seen.size === 0 || [...seen].some(d => !d.alternates?.length)) note(maximizeWhen.sentence);
  }

  // A triggered attack answers with itself (the engine reads then.power).
  // Schema 61 (War Cry): so does a triggered close blast or burst that is not an attack — "Trigger:
  // your attack reduces an enemy to 0 hit points. Close blast 3, each enemy in blast. Effect: push each target 1
  // square." Before, the trigger applied the push to the creature that died and nobody in the blast moved.
  // The rule is the AREA card: a single-target triggered utility ("you slide the triggering enemy 1 square",
  // Unbalancing Parry) keeps its effects on the trigger, aimed at the creature that triggered it.
  const triggeredArea = (def.area.kind === 'closeBlast' || def.area.kind === 'closeBurst' || def.area.kind === 'areaBurst') && def.targets.count === 'each';
  if (trigger && (attack || triggeredArea)) {
    const { trigger: _t, ...rest } = def;
    // 0.8.330 (review fix, Reactive Resistance, Radiant Armor, Ray of Reprisal, Turnabout Riposte, Dread Blessing): an
    // interrupt's ANSWER to the triggering event — the damage it takes reduced or halved, the failed saving throw
    // rerolled or won — is read by the window off the trigger's own `then.effects` (triggers.ts `executeTrigger`,
    // `answersSave`); inside the card the use reaches it after the window has closed ("no damage to reduce here"), so
    // the card was spent and the full damage landed. The Effect line's answers ride the trigger; the card keeps the
    // rest. A card left with nothing else to do (Reactive Resistance) is answered by its trigger alone. An answer on the
    // card's Hit line (Savage Parry, Masterful Parry) waits on the response's hit — the engine reads it there.
    // 0.8.348 (D-REROLL): an ally's missed roll (`allyMisses`) is answered at the roll's stage one, which reads the attack
    // reroll off the trigger too (Dread Blessing); a damage reroll is the hit window's (`hit`).
    const answers: Effect[] = rest.effect.filter(e => e.kind === 'reduceDamage' || e.kind === 'rerollSave' || e.kind === 'autoSave'
      || (e.kind === 'rerollAttack' && trigger.when === 'allyMisses') || (e.kind === 'rerollDamage' && trigger.when === 'hit')
      // 0.8.351 (O-REROLL-B): a failed skill check's reroll is read by the check (`engine/checkReroll.ts`).
      || ((e.kind === 'rerollCheck' || e.kind === 'rollTwice') && trigger.when === 'skillCheckFailed'));
    const power = (answers.length ? { ...rest, effect: rest.effect.filter(e => !answers.includes(e)) } : rest) as PowerDef;
    const idle = !power.attack && !power.hit.length && !power.miss.length && !power.effect.length && !power.secondary && !power.sustain
      && !power.before?.length && !power.betweenAttacks?.length && !power.bothHit?.length;
    trigger.then = {
      ...(idle && answers.length ? {} : { power }),
      ...(answers.length ? { effects: answers } : {}),
      ...(trigger.then.addToRoll ? { addToRoll: trigger.then.addToRoll } : {}), ...(trigger.then.addToRollDice ? { addToRollDice: trigger.then.addToRollDice } : {}),
    };
    // 0.8.330 (review fix): what the window does NOT read off the card — a re-aim printed on the card's Hit line
    // (Lightning Rush augmented: "you become the target of the triggering attack"), a reroll the trigger was not given
    // as its `interruptEffect`, a saving-throw answer on a Hit line — reaches the use after the window and does
    // nothing: said. (A reroll lifted onto the trigger — Prophetic Protection, Hold that Thought — is the window's.)
    const lifted = trigger.interruptEffect;
    const unread = [...(power.effect ?? []), ...(power.hit ?? [])].filter(e => (e.kind === 'becomeTarget' && lifted !== 'redirectToMe')
      || ((e.kind === 'rerollAttack' || e.kind === 'rollTwice') && lifted !== 'rerollAttack')
      || ((e.kind === 'rerollSave' || e.kind === 'autoSave') && power.hit.includes(e)));
    if (unread.some(e => e.kind === 'becomeTarget')) note('becoming the target of the triggering attack is in the card\'s own lines, which the interrupt window does not read — do it by hand');
    if (unread.some(e => e.kind !== 'becomeTarget')) note('the reroll this card grants is in its own lines, which the window that would reroll does not read — make it by hand');
  }

  // S4 (resource.powerPoints): the augment tiers, cheapest first. Each is the same card with the tier's
  // lines swapped in; what a tier's own text could not express is its note AND the card's (fail loud).
  if (p.augmentLines?.length) {
    const augments = [...p.augmentLines]
      .sort((a, b) => a.cost - b.cost)
      .map(tier => compileAugmentTier(p, ctx, def, tier));
    def.augments = augments;
    for (const a of augments) for (const n of a.notAutomated ?? []) note(n);
    // 0.8.340 (eJAy #1 — Adept's Insight "Effect (Augment 1): You instead add 1d4+1 to the triggering roll"): a
    // roll-bonus TRIGGER card's tiers are the same answer with another amount — carried on the trigger (`then.augments`),
    // where the reaction window offers each tier the owner can pay for.
    if (def.trigger && (def.trigger.then.addToRoll != null || def.trigger.then.addToRollDice)) {
      const tiers: Array<{ cost: number; addToRoll?: number; addToRollDice?: string }> = [];
      for (const tier of [...p.augmentLines].sort((a, b) => a.cost - b.cost)) {
        const line = String(tier.fields.Effect ?? tier.fields.effect ?? '').replace(/[.\s]+$/, '').trim();
        const tm = TRIGGER_ROLL_ADD.exec(line);
        if (!tm) continue;
        const a = tm[1].replace(/\s+/g, '');
        tiers.push(/d/i.test(a) ? { cost: tier.cost, addToRollDice: a } : { cost: tier.cost, addToRoll: parseInt(a, 10) });
      }
      if (tiers.length) def.trigger = { ...def.trigger, then: { ...def.trigger.then, augments: tiers } };
    }
    if (notAutomated.length > 0) def.notAutomated = [...notAutomated];
  }
  // 0.8.330 (Battlemind aspects): the granted augmentations ride the stance the card enters, and last as long as it
  // does. What their text could not express is still this card's note (the audit counts it) — and is said again on
  // each at-will use that picks the augmentation. A card that enters no stance cannot carry the grant: said.
  if (grantedAug) {
    const grants = grantedAug.tiers.map(t => compileGrantedAugment(pIn, ctx, t, grantedAug.className));
    const stance = def.effect.find((e): e is Extract<Effect, { kind: 'stance' }> => e.kind === 'stance');
    if (stance) stance.grantAugments = grants;
    else note(`the augmentation this card grants its at-wills rides no stance the engine enters: ${grantedAug.printedEffect}`);
    for (const g of grants) for (const n of g.notAutomated ?? []) note(n);
    def.text = { ...def.text, effect: grantedAug.printedEffect };
    if (notAutomated.length > 0) def.notAutomated = [...notAutomated];
  }

  // pass69 synergy GAP-11: an attack line that COUNTS creatures — "Strength + 1 per enemy adjacent to you vs.
  // AC" (Valiant Strike). `parseAttackLine` reads the ability and the defence and drops the count, which has no
  // flat form, so the clause reached neither the roll nor `notAutomated`: the build's headline synergy was
  // silently worth nothing and the card showed the same flat number. It becomes a situational modifier on the
  // ACTOR, scoped to this power by name (the `keyword` predicate matches a power's name as well as its
  // keywords) and multiplied at roll time by how many creatures actually stand there. General over the line
  // shape, not over one card; a count the engine cannot take ("per creature") is reported instead.
  {
    const per = /\+\s*(\d+)\s+per\s+(enemy|ally|creature)\s+adjacent to you\b/i.exec(p.attackLine ?? '');
    if (per) {
      const who = per[2].toLowerCase();
      if (who === 'creature') note(`attack bonus per adjacent creature not understood (${per[0].trim()})`);
      else {
        modifiers.push({
          id: `perAdjacent:${p.id}`,
          source: p.name, applies: 'attack', type: 'untyped', value: parseInt(per[1], 10),
          per: who === 'ally' ? 'adjacentAllies' : 'adjacentEnemies',
          predicate: { kind: 'keyword', any: [p.name.toLowerCase()] },
        });
      }
    }
  }

  // 0.8.348 (F-CONJ): what a conjuration does after it is placed (its square pick, its follow-up, its origin rule).
  refineConjurations(def, notAutomated, p);
  // 0.8.351 (O-CONJ-A): "you can use the <card> against the target" (Fire Hawk) unlocks the card's own trigger on the target.
  refineFollowUpGrants(def, notAutomated);
  // 0.8.351 (O-CONJ-A): several conjurations, each in a picked square; the spirit companion's square picked too.
  refineConjurationPlacements(def, p);
  // 0.8.351 (O-CONJ-B): what a conjuration does once it stands (sight, flanking, OAs through it, cover, its loss, its
  // sustain roll, its benefits) and the augment tiers' conjuration sentences.
  refineConjurationBehaviours(def, notAutomated, p, ctx);
  // 0.8.351 (O-CONJ-C): "the target provokes opportunity attacks whenever it stands up / when it shifts / …".
  refineProvokesWhen(def, notAutomated);
  // 0.8.353 (O-MOVE-HEADS): Viper's Strike, Bond of Foresight, Disorienting Strike, Thug's Trick, Fell the Foe, Sly Gambit, Realm
  // of Battle — the provoke sentences O-CONJ-C left as notes.
  refineProvokesWhen1106(def, notAutomated, p);
  refineZoneProvokes1106(def, p);
  // 0.8.353 (O-CONJ-D): "the tentacle pulls the target …, and the target is grabbed (save ends)" — the conjuration's grab.
  refineConjurationGrab(def, notAutomated, p);
  // 0.8.353 (O-CONJ-D): "While the prism is adjacent to you, you gain a +3 bonus to Perception checks".
  refineConjurationSenses(def, notAutomated);
  applyWeaponLine1106(p, def, notAutomated, modifiers, ctx); // 0.8.353 (T-WEAPONLINE): the card's Weapon line, read or NOTED
  return { def, notAutomated, ...(modifiers.length ? { modifiers } : {}) };
}

// ── pass69 finding 6: builder `modify` rules on a power's printed fields ──

export interface PowerFieldModification {
  field: string;
  /** A replacement value ("Close blast 3 or 5"). Absent on a rule that only ADDS to a list field. */
  value?: string;
  /** pass69 finding 6: the compendium's `list-addition` — a value APPENDED to a comma-separated field rather
   *  than replacing it. Every Dragonborn's element choice is one ("Dragon Breath Fire": Keywords += "Fire"),
   *  and so is every other feat or trait that adds a damage type or a keyword to a named power. */
  listAddition?: string;
  /** 0.8.349: a usage the BUILD decided for this one power (a select-scoped Power Usage modify — the half-elf's
   *  Dilettante pick used as an encounter power, rules/selectPowerUsage). Folded into the card's Power Usage. */
  usageOverride?: boolean;
  /** 0.8.349: abilities the build lets this one power use INSTEAD of its printed one, on attack and damage (Adept
   *  Dilettante's Con/Wis/Cha on the Dilettante pick, rules/selectPowerUsage). The printed ability word on the Attack
   *  and Hit lines becomes the either-or ("Strength or Constitution or Wisdom or Charisma"), and the readers take the
   *  best, as they do for Attack Finesse. */
  abilityAlternatives?: string[];
  /** 0.8.351 (gJcDgpSVemcIsXq3p9QW — Improved Pact Weapon): a `modify Field="Special"` whose value is a usage
   *  sentence ("You can use this power twice per encounter, but only once per turn."). The sentence is APPENDED to the
   *  card's Special, so the card's own usage reader counts it (a later usage sentence wins, as a tier line does) and a
   *  Special the card prints for another reason stays (Elemental Wrath's damage-type choice). Set only by a caller that
   *  has checked the modify applies to this build. */
  usageSpecial?: boolean;
  /** Lane E1 (UtnQLLbf — Initiate of the Faith, Sentinel Initiate: `modify ID_FMP_POWER_1455 Field="Special"
   *  value=""`): the build ERASES the card's Special — healing word granted once per day keeps none of the cleric's "You can
   *  use this power twice per encounter … three times at 16th level", which the usage reader had counted as three uses an
   *  encounter. Set only by a caller that has checked the modify applies to this build. */
  clearsSpecial?: boolean;
  source: string;
}

/**
 * pass69 finding 6: apply the build's `modify` rules to a power's printed fields before anything reads them.
 * Only LIST ADDITIONS are folded in here — they are additive by definition, so folding one can only ever add
 * what the card's own choice said. A replacement `value` is left to the reader that knows what it means
 * (`optionalCloseAreaAttackType` keeps Enlarged Dragon Breath's two blast sizes as a CHOICE rather than
 * overwriting the printed one), so no modification silently rewrites a printed field.
 * 0.8.349: two build-decided folds join them, each flagged on the row so nothing else is swept in — a usage the build
 * gives one pick (`usageOverride`, the Dilettante pick as an encounter power) and abilities that may replace the
 * printed one (`abilityAlternatives`, Adept Dilettante), written as the either-or the attack and damage readers take
 * the best of.
 */
export function applyPowerFieldModifications(
  fields: Record<string, string>,
  modifications: readonly PowerFieldModification[] | null | undefined,
): Record<string, string> {
  const adds = (modifications ?? []).filter(m => m.listAddition?.trim());
  const usage = [...(modifications ?? [])].reverse().find(m => m.usageOverride && m.field.trim().toLowerCase() === 'power usage' && m.value?.trim());
  const alternatives = [...new Set((modifications ?? []).flatMap(m => m.abilityAlternatives ?? []))];
  const special = [...(modifications ?? [])].reverse().find(m => m.usageSpecial && m.field.trim().toLowerCase() === 'special' && m.value?.trim());
  const clearSpecial = (modifications ?? []).some(m => m.clearsSpecial && m.field.trim().toLowerCase() === 'special');
  if (adds.length === 0 && !usage && alternatives.length === 0 && !special && !clearSpecial) return fields;
  const out = { ...fields };
  if (usage) out['Power Usage'] = usage.value!.trim();
  // Lane E1: an erased Special goes first, so a usage sentence another rule appends (below) still lands.
  if (clearSpecial) delete out['Special'];
  if (special) {
    const add = special.value!.trim();
    const have = (out['Special'] ?? '').trim();
    out['Special'] = !have ? add : have.includes(add) ? have : `${/[.!?]$/.test(have) ? have : `${have}.`} ${add}`;
  }
  if (alternatives.length) {
    const ABILITY = /\b(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)\b(?!\s+or\b)/;
    const widen = (line: string, suffix: string): string => {
      const re = new RegExp(`${ABILITY.source}(?=${suffix})`, 'g');
      return line.replace(re, (word: string) => [word, ...alternatives.filter(a => a !== word)].join(' or '));
    };
    for (const key of ['Attack', 'Primary Attack']) {
      if (typeof out[key] === 'string') out[key] = widen(out[key], String.raw`\s*(?:[+-]\s?\d+\s*)?vs\.`);
    }
    if (typeof out['Hit'] === 'string') out['Hit'] = widen(out['Hit'], String.raw`\s+modifier`);
    // 0.8.351 (B-RULES2, qewUw6Zj0nWbsbU5zYrm): a damage sentence elsewhere on the card is a damage roll with
    // the power too — Chilling Cloud's Effect "Increase damage to twice Intelligence modifier at 21st level." Only
    // sentences that name damage are widened (Adept Dilettante covers attack and damage rolls, nothing else).
    for (const key of ['Effect', 'Miss']) {
      if (typeof out[key] !== 'string') continue;
      out[key] = out[key].split(SPLIT_AFTER_DOT_SEMI).map(sentence => (/\bdamage\b/i.test(sentence)
        ? widen(sentence, String.raw`\s+modifier`) : sentence)).join(' ');
    }
  }
  for (const mod of adds) {
    // Match the printed field name case-insensitively: the compendium writes "Keywords", the row may not.
    const key = Object.keys(out).find(k => k.toLowerCase() === mod.field.trim().toLowerCase()) ?? mod.field.trim();
    const have = (out[key] ?? '').split(',').map(x => x.trim()).filter(Boolean);
    for (const add of mod.listAddition!.split(',').map(x => x.trim()).filter(Boolean)) {
      if (!have.some(x => x.toLowerCase() === add.toLowerCase())) have.push(add);
    }
    out[key] = have.join(', ');
  }
  return out;
}

// ── pass69 synergy GAP-10: a feat that ENLARGES a close area ──────────────

/**
 * "-2 to damage dice to increase size of blast or burst by 1 with wizard at-will or encounter attacks (power
 * must have damage roll)" (Enlarge Spell). Enlarged Dragon Breath does the same thing through a `modify` rule
 * that NAMES its power, and the seat gets both blast sizes as a choice; Enlarge Spell names a CLASS of powers
 * instead, so nothing read it and the feat's headline clause left no trace on any card.
 *
 * Read here as the same thing: the printed enlargement, its scope, and the cost it charges — turned into the
 * `attackTypeOptions` pair the sheet already knows how to offer.
 */
export interface AreaEnlargement {
  by: number;
  /** Lowercase class the powers must belong to, or null for "any". */
  className: string | null;
  /** Usages the power must have ('at-will', 'encounter', 'daily'); empty for "any". */
  usages: string[];
  /** The printed "(power must have damage roll)" gate. */
  requiresDamage: boolean;
  /** What the bigger area costs, printed, for the card's own label. */
  cost: string | null;
  source: string;
}

/** Every area enlargement a sheet's features and feats print. */
export function areaEnlargementsFrom(elements: ReadonlyArray<{ name: string; text: string | null | undefined }>): AreaEnlargement[] {
  const out: AreaEnlargement[] = [];
  for (const el of elements) {
    const text = (el.text ?? '').replace(/\s+/g, ' ');
    if (!text) continue;
    // Both spellings the compendium prints: the short description's "increase size of blast or burst by 1" and
    // the card's own "to increase the size of its blast or its burst by 1".
    const m = /increase (?:the )?size of (?:the |a |an |its )?(?:blast|burst)(?:\s+or\s+(?:its\s+|the\s+)?(?:blast|burst))? by (\d+)/i.exec(text);
    if (!m) continue;
    // The scope may stand before the clause ("Before using a WIZARD AT-WILL OR ENCOUNTER ATTACK POWER, …") or
    // after it ("… with wizard at-will or encounter attacks"); it is read from the whole sentence either way.
    const scope = /\b([a-z]+)\s+((?:at-will|encounter|daily)(?:\s+(?:or|and)\s+(?:at-will|encounter|daily))*)\s+(?:attack\s+)?powers?\b/i.exec(text)
      ?? /\bwith\s+([a-z]+)\s+((?:at-will|encounter|daily)(?:\s+(?:or|and)\s+(?:at-will|encounter|daily))*)\s+attacks?/i.exec(text);
    const cost = /(-\s*\d+\s+(?:penalty to each die of damage|to\s+damage\s+dice))/i.exec(text);
    out.push({
      by: parseInt(m[1], 10),
      className: scope ? scope[1].toLowerCase() : null,
      usages: scope ? (scope[2].toLowerCase().match(/at-will|encounter|daily/g) ?? []) : [],
      requiresDamage: /power must have (?:a )?damage roll/i.test(text)
        || /(?:can't|cannot) use th(?:is|e) (?:feat|power)[^.]*?on a power that (?:doesn't|does not) roll dice for damage/i.test(text),
      cost: cost ? cost[1].replace(/\s+/g, ' ') : null,
      source: el.name,
    });
  }
  return out;
}

/** The two sizes a card is offered when an enlargement applies to it; null when none does. */
export function enlargedAreaOptions(
  attackType: string | null | undefined,
  card: { className?: string | null; usage?: string | null; hitLine?: string | null },
  enlargements: ReadonlyArray<AreaEnlargement>,
): { display: string; options: [string, string]; by: AreaEnlargement } | null {
  const printed = /^(Close\s+(?:blast|burst))\s+(\d+)$/i.exec((attackType ?? '').trim());
  if (!printed) return null;
  const cls = (card.className ?? '').toLowerCase();
  const usage = (card.usage ?? '').toLowerCase().replace(/\s+/g, '-');
  const hasDamage = /\d+\s*\[\s*W\s*\]|\d+d\d+|\bdamage\b/i.test(card.hitLine ?? '');
  for (const e of enlargements) {
    if (e.className && !cls.includes(e.className)) continue;
    if (e.usages.length && !e.usages.some(u => usage.startsWith(u))) continue;
    if (e.requiresDamage && !hasDamage) continue;
    const base = parseInt(printed[2], 10);
    return { display: `${printed[1]} ${base} or ${base + e.by}`, options: [`${printed[1]} ${base}`, `${printed[1]} ${base + e.by}`], by: e };
  }
  return null;
}

/**
 * 0.8.330 (Steel Unity Strike, Form of Mountain's Thunder — seated Battlemind and Warden): "Until the stance ends, you
 * can use the Steel Unity Attack power", "Once during this encounter, you can use the Form of Mountain's Thunder Attack
 * power while you are in this form". The parent names a CHILD card the builder grants beside it (the parent's own
 * `Grant: … (Power)` rule; 164 parent/child pairs in the compendium, 157 of the children printing "The power <parent>
 * must be active in order to use this power"). The child sits on the same bar, gated by `self.powerActive` naming the
 * parent — so the parent's sentence is that gate, read from the other side. Only a seat knows the bar: given the
 * parent's note and the bar, this names the child when the child is there AND gated by this parent, and says how the
 * gate is judged — by the engine when the parent enters a stance or places a zone or conjuration (`self.powerActive`
 * looks for them), else by the seat's own switch. "Once …" wants a child with a limited use and "at will" an at-will
 * child; anything more in the sentence ("against the target", "using a square in the primary target's space as the
 * origin square", "as an immediate reaction when …") is not this reading and stays a note.
 */
export function childCardPointer(note: string, parent: PowerDef, bar: readonly PowerDef[]): { child: PowerDef; judged: 'engine' | 'seat' } | null {
  // The lead words are matched case-blind and the card name by its capital (the compendium capitalises a power name).
  const s = note.trim();
  const lead = /^(?:(?:in addition|additionally),?\s+)?(?:((?:until|while)\s[^,]+|once (?:during|before the end of) (?:this|the) encounter(?:\s+while (?:you are )?in this form)?|once before the end of your next turn),?\s+)?(?:and\s+)?you can use (?:the )?(?:power )?/i.exec(s);
  const tail = lead ? /^([A-Z][A-Za-z' -]+?)(?:\s+power)?(\s+at will)?(?:\s+while you are in this form)?\.?$/.exec(s.slice(lead[0].length)) : null;
  if (!lead || !tail) return null;
  const clock = lead[1] ?? '';
  const atWill = !!tail[2];
  const wanted = tail[1].trim().toLowerCase();
  const parentName = parent.name.trim().toLowerCase();
  const child = bar.find(p => p.id !== parent.id && p.name.trim().toLowerCase() === wanted);
  if (!child || child.requires?.kind !== 'self.powerActive' || child.requires.power.trim().toLowerCase() !== parentName) return null;
  if (/^once\b/i.test(clock) && child.usage.kind === 'atWill') return null;
  if (atWill && child.usage.kind !== 'atWill') return null;
  // 0.8.351 (O-GRAMMAR-B item 3): a parent whose window the engine keeps (`readPowerWindows`, nothing left to the seat) too.
  const judged = (parent.effect ?? []).some(e => e.kind === 'stance') || placedBy(parent) || parentWindows(parent).some(w => !w.window?.qualifier) ? 'engine' : 'seat';
  return { child, judged };
}

/** 0.8.330 (Wizard's Fury): the named grants (`grantedAction.power`) anywhere in an effect list — what a seat checks
 *  against its bar before it calls such a line automated (`namedGrantGap`). */
export function namedGrantsIn(list: readonly Effect[] | undefined): string[] {
  const out: string[] = [];
  const walk = (l: readonly Effect[] | undefined): void => {
    for (const e of l ?? []) {
      if (e.kind === 'grantedAction') { if (e.power) out.push(e.power); walk(e.effects); }
      else if (e.kind === 'when') { walk(e.then); walk(e.else); }
      else if (e.kind === 'choose') { walk(e.then); for (const o of e.options ?? []) walk(o.then); }
      else if (e.kind === 'areaEffect') walk(e.effects);
      else if (e.kind === 'grantTrigger') walk(e.trigger.then.effects);
      else if (e.kind === 'afterTriggeringAttack') walk(e.then);
    }
  };
  walk(list);
  return out;
}

/**
 * 0.8.331 (5q7iSrscb83CUyYVhOXR #7 — Feral Assault): "You can lose a healing surge when you use this power to
 * either A or B." The option is the user's, made as the power is used: each alternative is seated as its own card of the
 * same power (`variantGroup`, the runic cards' pattern — one use between them), named for what it buys, which LOSES the
 * surge when used (`PowerDef.surgeCost`, a `loseSurge` before the attack). The printed card stays the no-surge use. The
 * family (HoS vampire, four cards):
 *   "…to either target a second creature or deal 2d8 extra damage with the attack."   (Feral Assault)
 *   "…to either target each creature adjacent to you with the attack or deal 3d10 extra damage to a single target."
 *                                                                                      (Unleashed Fury)
 *   "…to increase the bonus to +10."                                                   (Strength of Blood)
 * Each alternative rewrites the card's own printed line: the Target ("One or two creatures"; "each creature adjacent to
 * you" is a close burst 1), the Hit's damage expression ("2d12 + 2d8 + Dexterity modifier"), the Effect's bonus. An
 * alternative the reader cannot rewrite seats nothing, and the sentence is reported (`surgeUseNote`).
 */
const SURGE_USE = /\byou can lose (?:a|one) healing surge when you use this power to (?:either )?(.+?)\.?\s*$/i;
export function surgeUseVariants(p: PcPowerInput): Array<{ label: string; input: PcPowerInput; extraDice?: string }> {
  const sentence = (p.specialLine ?? '').split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).find(s => SURGE_USE.test(s));
  const m = sentence ? SURGE_USE.exec(sentence) : null;
  if (!m) return [];
  const alternatives = m[1].split(/,?\s+or\s+(?=(?:target|deal|increase|gain|make)\b)/i).map(s => s.trim());
  const out: Array<{ label: string; input: PcPowerInput; extraDice?: string }> = [];
  for (const alt of alternatives) {
    let r: RegExpExecArray | null;
    if (/^target a second (?:creature|enemy|target)$/i.test(alt) && /^one (creature|enemy)$/i.test((p.target ?? '').trim())) {
      const what = /^one (creature|enemy)$/i.exec((p.target ?? '').trim())![1].toLowerCase();
      out.push({ label: 'lose a healing surge: a second target', input: { ...p, target: `One or two ${what === 'enemy' ? 'enemies' : 'creatures'}` } });
    } else if (/^target each (creature|enemy) adjacent to you(?: with the attack)?$/i.test(alt)) {
      const what = /^target each (creature|enemy)/i.exec(alt)![1].toLowerCase();
      out.push({ label: 'lose a healing surge: each adjacent creature', input: { ...p, attackType: 'Close burst 1', rangeLine: 'Close burst 1', target: `Each ${what} in the burst` } });
    } else if ((r = /^deal (\d+d\d+) extra damage(?: with the attack| to (?:a single|the|one) target)?$/i.exec(alt)) && /\bdamage\b/i.test(p.hitLine ?? '')) {
      // The extra dice join the Hit's own damage roll (the sheet's resolved number kept), so a critical hit maximizes them.
      out.push({ label: `lose a healing surge: +${r[1]} damage`, input: p, extraDice: r[1] });
    } else if ((r = /^increase the bonus to \+(\d+)$/i.exec(alt)) && /\+\d+ (?:[a-z]+ )?bonus\b/i.test(p.effectLine ?? '')) {
      const to = r[1];
      out.push({ label: `lose a healing surge: +${to} bonus`, input: { ...p, effectLine: (p.effectLine ?? '').replace(/\+\d+( (?:[a-z]+ )?bonus\b)/i, `+${to}$1`) } });
    } else {
      return [];
    }
  }
  return out;
}

/** 0.8.331: the surge-option sentence the reader could not seat, for the sheet's note (null when it seated them all, or
 *  when the card prints none). */
export function surgeUseNote(p: PcPowerInput): string | null {
  const sentence = (p.specialLine ?? '').split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).find(s => SURGE_USE.test(s));
  return sentence && surgeUseVariants(p).length === 0 ? sentence.trim() : null;
}

/** 0.8.331: the seated cards for a card's surge options — each compiled from its rewritten line, named for what it buys,
 *  costing the surge it loses. The caller joins them to the printed card's `variantGroup`. */
export function compileSurgeVariants(p: PcPowerInput, ctx: PcPowerCtx): CompiledPcPower[] {
  // 0.8.348 (D-WEAPONS): the Effect line's "You can lose a healing surge to deal an additional …" (surgeDamageOption.ts).
  const option = surgeDamageOption(p);
  const optionSibling = option ? (() => {
    const sib = compilePcPower({ ...p, id: `${p.id}:surge-damage`, name: `${p.name} (${surgeDamageLabel(option)})` }, ctx);
    return applySurgeDamageOption(sib.def, option) ? [sib] : [];
  })() : [];
  return [...optionSibling, ...surgeUseVariantSiblings(p, ctx)];
}

function surgeUseVariantSiblings(p: PcPowerInput, ctx: PcPowerCtx): CompiledPcPower[] {
  return surgeUseVariants(p).map((v, i) => {
    const sib = compilePcPower({ ...v.input, id: `${p.id}:surge:${i + 1}`, name: `${p.name} (${v.label})` }, ctx);
    if (v.extraDice) {
      const primary = sib.def.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'));
      if (!primary) return null;
      primary.damage = { ...primary.damage, dice: primary.damage.dice ? `${primary.damage.dice}+${v.extraDice}` : v.extraDice };
    }
    sib.def.surgeCost = 1;
    sib.def.before = [{ kind: 'loseSurge', who: 'self' }, ...(sib.def.before ?? [])];
    return sib;
  }).filter((x): x is CompiledPcPower => !!x);
}

