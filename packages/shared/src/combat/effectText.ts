/**
 * 4e Encounter Engine — rider text → Effect[] (§3.12, the kit compilers'
 * shared grammar).
 *
 * Monster statblocks and PC power cards say the same things in the same
 * handful of shapes ("the target is dazed (save ends)", "you push the
 * target 2 squares", "ongoing 5 fire damage (save ends)"). This module is
 * the single place that turns those sentences into `Effect`s.
 *
 * FAIL LOUD, never silent. Text is split into clauses; every clause that
 * produces no effect is returned verbatim in `notAutomated`, and a clause
 * that is only partly understood returns the effects it could express PLUS
 * the leftover words. The compilers surface those strings on
 * `PowerDef.notAutomated`, the engine emits them as `NotAutomated` events,
 * and `scripts/audit-kit-coverage.mjs` counts them — so the corpus's real
 * automation coverage is always measurable instead of guessed at.
 */

import { flightRewrite, flightSentence } from './flightText.js';
import { stampAllySight } from './readers/warlordC-1106.js';
import { flightAuraBody } from './flightTextB1105.js';
import type {
  AbilityKey, AreaSpec, AttackFilter, AttackKind, ConditionKind, ConjurationAttackable, ConjurationAura, ConjurationMove, CreatureSize, DamageSpec, DefenseKey, DurationEvent, DurationRule, DurationShorthand, DurationWord,
  Effect, EffectWho, Modifier, ModifierApplies, ModifierType, MoveDestination, MoveSquares, MoveTiming, NotExpendedWhen, Predicate, Restriction, Speeds, TraitKey, TriggerDef, UsageRule, ZoneEffects, ZoneFilter, ZoneGrow,
} from './types.js';
import { missMeansHalfDamage } from '../rules/targetLine.js';
import { parseTriggerText } from './triggerText.js';
import { readZoneSentences, DESTINATION_SPELLINGS_1103 } from './dGrammar.js';
import { bindAnchorMovers, forcedDestination1105, milestonePredicate, noteUnreadMover, STABLE_MEANING, stabilizeClause } from './oGrammarB.js';
import { NEAREST_ATTACK_SQUARE_RE } from './warlordGrammar1105.js';
import { pcRecoverySentence } from './pcRecoveryText.js';
import { zoneLightOf } from './lightVision1106.js';
import { ZONE_ENTERS_RE, ZONE_STARTS_RE, ZONE_ENDS_RE, ZONE_OWNER_START_RE, ZONE_OWNER_END_RE, ZONE_ONCE_PER_RE, zoneLeaveWords, zoneEventLed } from './zoneMoments1205.js';
import { liftZoneSentences1206, normalizeZoneText1206, type ZoneAction1206 } from './zoneKinds1206.js';
import { applyZoneGaps1206 } from './zoneGaps1206.js';
import { zoneActDo1206 } from './zoneActs1206.js';
import { retainUseRow, fillAllAboveRows, timedForcedDistance, werebeastFormSentence, sideSentences, insideSubjectOf, continueInsideClause, joinRowSentence } from './oGrammarA.js';
import { deathSaveObject, liftLeaveHold, leavesZoneClause, namedDesignation } from './oGrammarE.js';
import { normalizeTickClause, pushTick, sideTickHost, tickSubjectOf, twoSidedTicks, zoneTickSide, type TickSubject } from './oGrammarC.js';
import { withinSubjectBefore, joinDefenseList, lendsSharedScope, allyDecidesBranch } from './leaderReaders.js';
import { indicativeEitherHalves } from './allyMoveGrants.js';
import { allyShiftChoiceLabels, freeActionEitherRewrite, sightBeforeRangeRewrite } from './readers/allyShiftChoice-1106.js';
import { chosenTypeClause, extraDamageEqualToFirst, readDifferentPerTarget, stampChosenType } from './leaderGrammar1105.js';
import { CREATURE_TYPES, DAMAGE_TYPE_WORDS, NAMED_WEAPONS } from './vocabulary.js';
import { DELIVERY_MARK_SOURCE, handMarkAt } from '../powerMath.js';
import { liftRerollGrants } from './rerollGrantText.js';
import { liftLeaderLines1106 } from './leaderGrammar1106.js';
import { attackSubjectSwinger, grantedSwingBonusOnSubject, grantedSwingBonusOnTarget } from './readers/grantedSwingBonus-1106.js';
import { liftExtraD20, liftRerollCheck, liftRerollDice } from './rerollDiceText.js';
import { liftRerollPartial, liftUpToDice } from './rerollPartialText.js';
import { liftCheckRerollD } from './rerollCheckText.js';
import { atStart, behind, either, guarded, LookbehindFree, notBehind, SPLIT_AFTER_DOT, SPLIT_AFTER_DOT_BANG, SPLIT_AFTER_DOT_SEMI_ONE_SPACE, SPLIT_SENTENCES_NOT_ABBREVIATION } from '../rules/lookbehindFree.js';

/** 0.8.351 (O-OPS-B): `(?<!\bongoing\s+)` — an amount that is not an ongoing one (Safari 16.0–16.3 parses no lookbehind). */
const NOT_AFTER_ONGOING = notBehind(/\bongoing\s+$/i, Infinity);
export { DAMAGE_TYPE_WORDS } from './vocabulary.js';

export interface EffectTextCtx {
  /** 0.8.309 (Battle Chant): a "Choose an enemy in the burst." sentence earlier in this text has bound a
   *  creature, so "against that enemy" in the sentences after it scopes to the PICK. Without one the same words
   *  name a sentence-local antecedent (38 prod cards do) and are read as they always were. */
  chosenCreature?: boolean;
  /** Coverage batch 4: the text is the BODY of a trigger a head already read (a feature's "When an enemy's attack
   *  reduces you to 0 hit points, you gain a +2 bonus to attack rolls against THAT ENEMY …"): "that enemy", "that
   *  creature", "that target" and "it" after "against" name the creature whose event it answers
   *  (`vsCreature: 'triggering'`). An inline trigger's body (`who: 'trigger'`) is one too. */
  answers?: boolean;
  /** 0.8.330 (Powerful Warning): the card's Trigger line names an attack, so "against the attack" is the triggering one. */
  answersAttack?: boolean;
  /** The power's owner ("Kobold Dragonshield") — resolves "the kobold" to `self`. */
  actorName?: string;
  /** Power keywords; damage riders with no stated type inherit these. */
  keywords?: string[];
  /** pass69 finding 7: the owner's ability SCORES, for the one place the grammar must produce a number rather
   *  than an ability word — a STANDING modifier ("your melee attacks against it deal extra damage equal to 2 +
   *  your Wisdom modifier"), because `Modifier.value` is a number. Every immediate damage rider still carries
   *  its ability symbolically, as before. */
  abilities?: Record<AbilityKey, number>;
  /** Which line the text came from (shapes defaults + the audit's `where`). */
  who?: 'hit' | 'miss' | 'effect' | 'trigger' | 'aura' | 'zone' | 'trait';
  /** Mark riders compile to this class feature ('combatChallenge', 'divineSanction'…). */
  markFeature?: string;
  /** `Modifier.source` for timed bonuses the text grants (the power's name). */
  sourceLabel?: string;
  /** S3 (stage 2): the clock the LINE carries, used by every clause that prints none — "…, but grant combat
   *  advantage to all attacks. This effect lasts until the end of the encounter." (Brazen Assault; 153
   *  elements write the clock as a sentence of its own). The compiler lifts that sentence and passes the
   *  duration here; a clause with its own "until …" still wins. */
  lineDuration?: DurationShorthand;
  /** S5 (attack.secondaryProse): which stage of a multi-stage power the text belongs to — in a secondary stage
   *  "the primary target" is the creature the primary attack hit, not this stage's target. */
  stage?: 'primary' | 'secondary' | 'tertiary';
  /** S5 (move.shiftBeforeAfter): the timing a SENTENCE opened with ("Before the attack, you slide the target 1
   *  square, and you shift into the square the target vacated" — both clauses are before), carried to its clauses. */
  sentenceTiming?: MoveTiming;
  /** S7 (summon.summon): the text is ABOUT a creature the actor owns and speaks of it by name — a summon's Intrinsic
   *  Nature ("If you haven't given the succubus any commands by the end of your turn, it shifts 1 square … you are
   *  dazed"). The named creature, "it" and "the creature" are the effect's TARGET; "you" stays the actor (the owner). */
  objectName?: string;
}

export interface ParsedEffectText {
  effects: Effect[];
  /** Clauses (or leftover tails) the grammar could not express. */
  notAutomated: string[];
}

// ── Vocabulary ────────────────────────────────────────────────────────────

// S6: `DAMAGE_TYPE_WORDS` lives in vocabulary.ts (shared with the trigger reader) and is re-exported above.
const DAMAGE_TYPES = new Set<string>(DAMAGE_TYPE_WORDS);

const CONDITION_WORDS: Record<string, ConditionKind> = {
  blinded: 'blinded', dazed: 'dazed', deafened: 'deafened', dominated: 'dominated',
  dying: 'dying', grabbed: 'grabbed', helpless: 'helpless', immobilized: 'immobilized',
  marked: 'marked', petrified: 'petrified', prone: 'prone', restrained: 'restrained',
  slowed: 'slowed', stunned: 'stunned', unconscious: 'unconscious', weakened: 'weakened',
  insubstantial: 'insubstantial', invisible: 'invisible', surprised: 'surprised',
  // S6 (stance.entry): "until the stance ends, you are phasing" (Mist on the Storm).
  phasing: 'phasing',
};
const CONDITION_ALT = Object.keys(CONDITION_WORDS).join('|');

/** "any dazing, stunning, or dominating effect on it ends". */
const GERUND_CONDITIONS: Record<string, ConditionKind> = {
  dazing: 'dazed', stunning: 'stunned', dominating: 'dominated', blinding: 'blinded',
  immobilizing: 'immobilized', slowing: 'slowed', weakening: 'weakened',
  petrifying: 'petrified', restraining: 'restrained', deafening: 'deafened',
};

const ABILITY_WORDS: Record<string, AbilityKey> = {
  strength: 'str', constitution: 'con', dexterity: 'dex',
  intelligence: 'int', wisdom: 'wis', charisma: 'cha',
};
const ABILITY_ALT = Object.keys(ABILITY_WORDS).join('|');

/** The 4e skill list — "a +5 power bonus to Intimidate checks". */
const SKILLS = [
  'Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering', 'Endurance',
  'Heal', 'History', 'Insight', 'Intimidate', 'Nature', 'Perception', 'Religion', 'Stealth',
  'Streetwise', 'Thievery',
] as const;
const SKILL_ALT = SKILLS.join('|');
/** The seventeen skill names, for the readers in the sibling compilers (GRIND w1). */
export const SKILL_NAMES_ALT = SKILL_ALT;

/** "power bonus" / "item bonus" / bare "bonus" → the Modifier's type. */
const BONUS_TYPES = new Set<string>([
  'power', 'feat', 'item', 'enhancement', 'proficiency', 'racial', 'shield', 'armor',
  'untyped', 'circumstance', 'morale', 'insight', 'implement',
]);

/** Words that carry no automation meaning of their own — a residue made
 *  only of these is connective tissue, not dropped rules text. */
const FILLER = new Set([
  'a', 'an', 'and', 'or', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'is', 'are', 'be', 'been',
  'it', 'its', 'you', 'your', 'yourself', 'itself', 'him', 'her', 'himself', 'herself',
  'target', 'targets', 'creature', 'creatures', 'enemy', 'enemies', 'ally', 'allies', 'character',
  'also', 'addition', 'then', 'that', 'this', 'these', 'those', 'each', 'every', 'all',
  'both', 'same', 'other', 'another', 'one', 'two', 'three', 'well', 'as', 'with', 'from', 'until',
  'end', 'start', 'next', 'turn', 'encounter', 'save', 'ends', 'adjacent', 'triggering', 'square',
  'squares', 'up', 'takes', 'take', 'gains', 'gain', 'becomes', 'become', 'damage', 'hit', 'points',
  'targeted', 'can', 'does', 'do', 'not', 'no', 'any', 'if', 'when', 'while',
  // Session E: pronouns and prepositions that only ever glue a parsed
  // clause together ("an ally WITHIN 5 squares", "a saving throw AGAINST…").
  'his', 'their', 'them', 'they', 'she', 'he', 'within', 'against', 'must', 'may', 'made',
  'effect', 'effects', 'last', 'lasts', 'power', 'zone',
  // S6: "a +5 power bonus to Fortitude or Will DEFENSE" — the word after a defenses list.
  'defense', 'defenses',
]);

/** S6: the things a bare duration sentence names — "The BONUS lasts until…", "The MARK lasts until…" — beside the
 *  filler; a sentence of these words and a clock only retimes the effect before it. */
const DURATION_SUBJECTS = new Set([
  'bonus', 'bonuses', 'penalty', 'penalties', 'benefit', 'benefits', 'resistance', 'mark', 'marks', 'condition',
  'stance', 'rage', 'aura', 'remains', 'remain', 'persists', 'persist', 'continues', 'continue', 'automatically',
]);

/** S6 (condition.custom): the restrictions the engine enforces, by the words the corpus prints them with. */
const NEG = String.raw`(?:can(?:'|no)?t|cannot|may not|(?:is|are) unable to|(?:does|do)(?:n't| not))`;
const RESTRICTIONS: Array<[RegExp, Restriction]> = [
  [new RegExp(String.raw`\b${NEG}\s+stand(?: up)?\b`, 'i'), 'standUp'],
  [new RegExp(String.raw`\b${NEG}\s+(?:take|use)\s+(?:a |any )?move actions?\s+to\s+(?:walk|run)(?:\s+or\s+(?:walk|run))?\b`, 'i'), 'walkOrRun'],
  [new RegExp(String.raw`\b${NEG}\s+(?:take|use)\s+(?:a |any )?move actions?\b`, 'i'), 'moveActions'],
  [new RegExp(String.raw`\b${NEG}\s+(?:take|use)\s+(?:a |any )?standard actions?\b`, 'i'), 'standardActions'],
  // S8a (resource.actionEconomy): "You don't get your normal standard action on your next turn" (Armor of Blades and
  // the battlemind's other at-will interrupts) — the same restriction, said as the action's absence.
  [new RegExp(String.raw`\b(?:don't|do not|doesn't|does not|won't|will not) (?:get|have|receive) (?:your|its|his or her|their|a) (?:normal |usual )?standard action\b`, 'i'), 'standardActions'],
  [new RegExp(String.raw`\b${NEG}\s+(?:take|use)\s+(?:a |any )?minor actions?\b`, 'i'), 'minorActions'],
  [new RegExp(String.raw`\b${NEG}\s+(?:take|use)\s+(?:an |any )?immediate (?:actions?|interrupts?|reactions?)\b`, 'i'), 'immediateActions'],
  [new RegExp(String.raw`\b${NEG}\s+(?:take|use)\s+(?:any )?(?:other )?actions\b|\b${NEG}\s+act\b`, 'i'), 'actions'],
  [new RegExp(String.raw`\b${NEG}\s+(?:attack|make (?:any |melee |ranged |an )?attacks?)\b`, 'i'), 'attacks'],
  [new RegExp(String.raw`\b${NEG}\s+fly\b`, 'i'), 'fly'],
  // 0.8.351 (O-FLIGHT): "the target loses its fly speed (save ends)" (Crippling Spiral) is the same denial.
  [/\bloses? (?:its |their |his or her |your )?fly speed\b/i, 'fly'],
  [new RegExp(String.raw`\b${NEG}\s+charge\b`, 'i'), 'charge'],
  [new RegExp(String.raw`\b${NEG}\s+run\b`, 'i'), 'run'],
  [new RegExp(String.raw`\b${NEG}\s+gain combat advantage\b`, 'i'), 'gainCA'],
  [new RegExp(String.raw`\b${NEG}\s+spend (?:an |any )?action points?\b`, 'i'), 'actionPoints'],
  // 0.8.330 (Unfettered Hunger, real-play telemetry): "you cannot spend healing surges to regain hit points" (and Pit
  // Fiend Harbinger's, Shadow Healing's "cannot spend healing surges"). Not after "if" — "If the target cannot spend a
  // healing surge, …" (Hero's Elixir) tests the state, it forbids nothing.
  // (0.8.351, O-OPS-B: the "not after if" lookbehind is a test now — Safari 16.0–16.3 cannot parse one.)
  [guarded(new RegExp(String.raw`\b${NEG}\s+spend (?:a |any )?healing surges?(?:\s+to regain hit points)?\b`, 'i'), notBehind(/\bif\s+(?:the target|you|it|he or she|the creature|that creature)\s+$/i, Infinity)), 'spendSurges'],
  [new RegExp(String.raw`\b${NEG}\s+use (?:its |your |their |his or her )?daily (?:attack |utility )?powers?\b`, 'i'), 'dailyPowers'],
  [new RegExp(String.raw`\b${NEG}\s+use (?:its |your |their |his or her )?encounter (?:attack |utility )?powers?\b`, 'i'), 'encounterPowers'],
  [new RegExp(String.raw`\b${NEG}\s+mark(?: any)?(?: targets?| creatures?| enemies)?\b`, 'i'), 'mark'],
  [new RegExp(String.raw`\b${NEG}\s+benefit from (?:its |your |their |his or her )?resistances?\b`, 'i'), 'resistances'],
  // S8a: "The target loses all resistances until the end of your next turn" (Strike of Unmaking) is the same denial.
  [/\bloses? (?:all (?:of )?)?(?:its |their |his or her |your )?resistances?\b/i, 'resistances'],
];

// ── Small helpers ─────────────────────────────────────────────────────────

/** Collapse whitespace AND fold the typographic dashes/quotes the compendium
 *  prints ("takes a –2 penalty" uses U+2013, which every `[+-]` in this file
 *  would otherwise miss). */
const norm = (s: string): string => s
  .replace(/[‐-―−]/g, '-')
  .replace(/[‘’]/g, "'")
  .replace(/\s+/g, ' ')
  .trim();

/** Damage-type words inside a phrase ("acid", "fire and thunder"). */
function typesIn(phrase: string | undefined, ctx: EffectTextCtx): string[] {
  const out: string[] = [];
  for (const w of (phrase ?? '').toLowerCase().match(/[a-z]+/g) ?? []) {
    if (DAMAGE_TYPES.has(w) && !out.includes(w)) out.push(w);
  }
  if (out.length > 0) return out;
  for (const k of ctx.keywords ?? []) {
    const w = k.toLowerCase();
    if (DAMAGE_TYPES.has(w) && !out.includes(w)) out.push(w);
  }
  return out;
}

/** Actor nouns ("the kobold", "the dragon") from the owner's name. */
function actorTokens(ctx: EffectTextCtx): string[] {
  return (ctx.actorName ?? '').toLowerCase().match(/[a-z]{3,}/g) ?? [];
}

/**
 * Who a subject phrase points at. Returns null when the phrase names
 * nobody (the caller then applies its own default).
 */
/** "three squares" — the books spell small counts out (Unbalancing Parry). */
const SQUARE_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** S7 (summon.spiritCompanion): the words a card uses for the actor's companion — "your spirit companion", "your
 *  beast companion", "your animal companion", "your familiar", "your companion", "the spirit" (Call Spirit
 *  Companion's own text), "the beast". Never "beast form" (a stance). */
const COMPANION_NOUN = String.raw`(?:(?:your|the|its)\s+(?:spirit companion|beast companion|animal companion|clockwork companion|summoned creature|familiar|companion|spirit|beast|mount)(?!\s+form)(?:s)?)`;

export function whoFrom(phrase: string | null | undefined, ctx: EffectTextCtx): EffectWho | null {
  // "One ally YOU CAN SEE gains…", "an ally within 5 squares OF YOU" — the
  // "you" in those qualifiers is the vantage point, not the subject, and
  // reading it as one made every such rider land on the actor.
  const s = (phrase ?? '').toLowerCase()
    .replace(/\b(?:that |whom |who )?you can (?:see|hear|reach)\b/g, ' ')
    // S3: "an ally WHO CAN SEE YOU" — the "you" is the thing seen, not the subject ("Each ally who can see
    // you regains hit points…" landed on the actor).
    .replace(/\bwho can (?:see|hear|reach) you\b/g, ' ')
    // 0.8.365 (lane K2): "each ally THAT can see you gains a +1 power bonus to all defenses" is the same qualifier on the
    // user's side ("each enemy that can see you" stays a creature the grammar cannot name: it fails loud).
    .replace(/\b(all(?:y|ies)) that can (?:see|hear|reach) you\b/g, '$1 ')
    .replace(/\b(?:of|from|near) you\b/g, ' ');
  if (!s.trim()) return null;
  // 0.8.351 (O-GRAMMAR-B item 6 — River of Life Gloves: "Trigger: You succeed on a Heal check to stabilize a dying creature.
  // Effect: The dying creature regains 5 hit points …"): the creature the trigger is about (the only cards that say it).
  if (/^\s*(?:and\s+)?the dying (?:creature|ally)\b/.test(s)) return 'triggering';
  // 0.8.357 (found on Track G, G-g — Word of Life: "Target: The triggering ally … In addition, THE ATTACKING ENEMY takes a
  // -5 penalty to all defenses"): in an answer to an attack, the attacker is the creature the event came from, whoever
  // the card's own target is (the penalty had gone to the card's target — the ally it had just healed).
  if (/^\s*(?:(?:and|in addition,?)\s+)?the attacking (?:enemy|creature|foe)\s*$/.test(s)) return 'triggeringEnemy';
  // 0.8.309 (Battle Chant): inside a chooser's scope, "EACH TARGET" still means the CARD's targets — the chooser
  // has taken "the target" over for its pick ("Choose an enemy in the burst. Each target gains a +2 power bonus
  // to attack rolls against that enemy"), so the ordinary reading would hand every ally's bonus to the enemy.
  // Only this spelling moves: "that creature", "it" and the rest still name the pick, which is what they mean
  // there ("Choose one creature within 10 squares of you. You gain combat advantage against that creature").
  if (ctx.chosenCreature && /^\s*(?:and\s+)?each\s+targets?\s*$/.test(s)) return 'eachTarget';
  // 0.8.351 (B-RULES2, the Level 10 Oghma Domain Feature): "each target of the power grants combat advantage" — every
  // target of the use (a trigger's `attackTargetIds`, a card's own `powerTargetIds`), not the first one alone.
  if (/^\s*(?:and\s+)?each\s+targets?\s+of\s+(?:the|that|this|your)\s+power\s*$/.test(s)) return 'eachTargetEnemy';
  // S7 (summon.spiritCompanion): the subjects around the actor's COMPANION, and the companion itself — "each ally
  // adjacent to your spirit companion" (Spirit Boon, Spirit Cascade), "one ally adjacent to your spirit companion",
  // "each enemy adjacent to your spirit companion", "one ally within 5 squares of your spirit companion" (Spirit's
  // Shield), "your spirit companion" / "your beast companion" / "the spirit" (the thing moved: "You can teleport your
  // spirit companion to a space adjacent to the target" — Wrath of Winter). Before the plain adjacency rules, which
  // would read "any ally adjacent to your spirit companion" as the actor's own neighbours.
  {
    const w = new RegExp(String.raw`\b(each|every|all|any|an|one|a)\s+(?:of your\s+)?(all(?:y|ies)|enem(?:y|ies)|creatures?)\b[^.;]{0,20}?\bwithin\s+(\d+)\s+squares?\s+of\s+${COMPANION_NOUN}\b`).exec(s);
    if (w) {
      const count = /^(?:each|every|all)$/.test(w[1]) ? 'each' : 'one';
      const side = /^all/.test(w[2]) ? 'Ally' : /^enem/.test(w[2]) ? 'Enemy' : 'Creature';
      return `${count}${side}Within${parseInt(w[3], 10)}OfCompanion` as EffectWho;
    }
    if (new RegExp(String.raw`\b(?:one|an|a single)\s+ally\b[^.;]{0,20}?\badjacent to ${COMPANION_NOUN}\b`).test(s)) return 'oneAllyAdjacentToCompanion';
    if (new RegExp(String.raw`\ball(?:y|ies)\b[^.;]{0,20}?\badjacent to ${COMPANION_NOUN}\b`).test(s)) return 'eachAllyAdjacentToCompanion';
    // pass69 (report wYR8UhPOKysFkfPyoTG5): the ARTICLE decides the count here as it does everywhere else —
    // "ONE enemy adjacent to your spirit companion" (Predator Action) is one, not all of them. The ally rule
    // above has read the article since S7; the enemy rule below had only the plural.
    if (new RegExp(String.raw`\b(?:one|an|a single)\s+enemy\b[^.;]{0,20}?\badjacent to ${COMPANION_NOUN}\b`).test(s)) return 'oneEnemyAdjacentToCompanion';
    if (new RegExp(String.raw`\benem(?:y|ies)\b[^.;]{0,20}?\badjacent to ${COMPANION_NOUN}\b`).test(s)) return 'eachEnemyAdjacentToCompanion';
    if (new RegExp(String.raw`\bcreatures?\b[^.;]{0,20}?\badjacent to ${COMPANION_NOUN}\b`).test(s)) return 'eachCreatureAdjacentToCompanion';
    // pass69 (companions): the subject may carry ONE adverb between it and its verb —
    // "your animal companion ALSO regains hit points equal to your healing surge value"
    // (HotFK, Animal Companion). `subjectBefore` hands the adverb over with the noun, so
    // the strict anchors missed it and the heal fell back to `self`: the Sentinel's owner
    // healed TWICE on one second wind and the creature not at all.
    // 0.8.318 (owed round, the beast lines): …and a PERMISSION word — "Your beast companion CAN shift 4 squares and must
    // end adjacent to the target" (Chase Down), "Before the attack, your beast companion can shift its speed" (Knockdown
    // Pounce). The modal left the anchor unmatched, the subject fell through to nobody, and the move went to the
    // default mover — the RANGER shifted where the card moves the beast.
    if (new RegExp(String.raw`^\s*${COMPANION_NOUN}(?:\s+(?:also|then|immediately|now|can|may|must)){0,2}\s*$`).test(s)) return 'companion';
  }
  // S7 (summon.summon): in text about a creature the actor owns, the creature named, "it" and "the creature" are the
  // effect's target; the actor is its owner.
  if (ctx.objectName) {
    const name = ctx.objectName.toLowerCase().replace(/[^a-z' -]/g, '');
    if (new RegExp(String.raw`^\s*(?:the |your |that )?(?:${name}|summoned creature|creature|it|its)\s*$`).test(s)) return 'target';
  }
  // S2b, the who grammar: a subject at a distance — "each enemy within 5 squares of you", "one ally within 10
  // squares of you", "you or an ally within 5 squares of you", "each creature within 3 squares of the target",
  // "an ally within 5 squares" (of the actor, the vantage point already stripped above).
  {
    // 0.8.290 (NNIxfsJAhYQLJFu0l0bo): "An enemy OF YOUR CHOICE OTHER THAN THE TARGET AND within 10
    // squares of the target takes lightning damage equal to your Dexterity modifier" (Lightning Strike) — the
    // qualifiers between the noun and "within" run past twenty characters, and the rider fell through to the
    // target itself. The gap admits them; the anchor excludes the target on its own (withinCandidates).
    // Coverage batch 1: "each BLOODIED ally within 5 squares of you" (Rallying Lure) — the adjective is a filter the
    // engine applies (`…BloodiedAllyWithin5`); it used to stop this rule and fall to the lone "ally" selector.
    const w = /\b(each|every|all|any|an|one|a)\s+(?:of your\s+)?(bloodied\s+)?(all(?:y|ies)|enem(?:y|ies)|creatures?|targets?)\b(?:\s+of your choice)?(?:\s+other than the (?:primary )?target)?(?:\s+and)?[^.;]{0,20}?\bwithin\s+(\d+)\s+squares?\b(?:\s+of\s+(?:the\s+)?(target|it))?/.exec(s);
    if (w) {
      const count = /^(?:each|every|all)$/.test(w[1]) ? 'each' : 'one';
      // Coverage batch 4: "you AND each ally within 10 squares of you" (Bloodthirsty Offensive) includes the user too; it had
      // been the allies alone.
      const orSelf = /\byou (?:or|and)\b|\byourself (?:or|and)\b/.test(s.slice(0, w.index));
      const side = /^all/.test(w[3]) ? (orSelf ? 'AllyOrSelf' : 'Ally') : /^enem/.test(w[3]) ? 'Enemy' : /^target/.test(w[3]) ? null : 'Creature';
      if (side) return `${count}${w[2] ? 'Bloodied' : ''}${side}Within${parseInt(w[4], 10)}${w[5] ? 'OfTarget' : ''}` as EffectWho;
    }
    // GRIND w6: the same subject with the article left off — "ALLIES within 5 squares of you can stand up as a
    // minor action" (Spirit of the Great Cat), "enemies within 3 squares of you". A bare plural is every one of
    // them; without this it fell to the lone "ally" below and a radius became a single creature.
    const bare = /^\s*(?:and\s+|or\s+)?(all(?:ies)|enem(?:ies)|creatures)\b[^.;]{0,20}?\bwithin\s+(\d+)\s+squares?\b(?:\s+of\s+(?:the\s+)?(target|it))?/.exec(s);
    if (bare) return `each${/^all/.test(bare[1]) ? 'Ally' : /^enem/.test(bare[1]) ? 'Enemy' : 'Creature'}Within${parseInt(bare[2], 10)}${bare[3] ? 'OfTarget' : ''}` as EffectWho;
    // "each enemy adjacent to the target", "each creature adjacent to the target" (not the actor's neighbours).
    // S5: on a power's line "each enemy adjacent to it" is the TARGET's neighbours ("you push the target 2 squares,
    // then push each enemy adjacent to it" — Stampede Shot); on a trait or an aura "it" is the creature itself.
    const itIsTarget = ctx.who === 'hit' || ctx.who === 'miss' || ctx.who === 'effect';
    // Lane E1 (s2PipAEZ — Slashing Wake: "when you leave a square by teleporting, enemies adjacent to THAT SQUARE
    // take damage …"; Feywild Wake: "all enemies adjacent to THE SQUARE YOU LEFT"): the neighbours of the square the move
    // left, not of the one it arrived in (`eachEnemyAdjacentToVacated`, the answered move's `fromPos`).
    if (/\benem(?:y|ies)\b[^.;]{0,20}\badjacent to (?:that square|that space|the (?:square|space) (?:you|it) left)\b/.test(s)) return 'eachEnemyAdjacentToVacated';
    if (/\benem(?:y|ies)\b[^.;]{0,20}\badjacent to (?:the|that|its) target\b/.test(s) || (itIsTarget && /\benem(?:y|ies)\b[^.;]{0,20}\badjacent to it\b/.test(s))) return 'eachEnemyAdjacentToTarget';
    if (/\bcreatures?\b[^.;]{0,20}\badjacent to (?:the|that|its) target\b/.test(s) || (itIsTarget && /\bcreatures?\b[^.;]{0,20}\badjacent to it\b/.test(s))) return 'eachCreatureAdjacentToTarget';
    // pass69 review follow-up 2: a COMPOUND anchor — "one ally adjacent to you OR THE TARGET". The card names
    // two places the ally may stand and either will do; reading only the first ("adjacent to you") anchored the
    // rider on the attacker alone, so on the common board — the ally beside the enemy, not beside the caster —
    // it found nobody and did nothing, while the audit counted the line automated. 47 rows in the retained
    // 2026-09-08 snapshot print this shape (Illuminating Strike, Part the Fog, Victorious Urging, Guarding
    // Attack, Leading Strike, Coordinated Offensive, Not It, Wolf Pack Tactics, Catspaw Style, Fragment of
    // Melora, Riddle of Conversation, Oalian's Balance Totem, …), in both orders and with "to" repeated or not.
    // `OfSelfOrTarget` is the same within-N subject with a second anchor: one ally, at EITHER place, chosen by
    // the seat when more than one qualifies and taken from the sorted row when nobody is asked.
    //
    // A second anchor that is a COMPANION or a familiar ("adjacent to you or to the djinnling") is somebody
    // else's rule and is left to the companion block above; only a TARGET is read here.
    {
      // The ARTICLE decides the count here exactly as it does for a single anchor: "EACH ally adjacent to you
      // or the target" (Sacred Shielding, Surging Assault) is every ally at either place, "ONE ally …" is one.
      const two = /\b(each|every|all|one|a single|an|a)\s+(?:of your\s+)?all(?:y|ies)\b(?:\s+of yours)?[^.;]{0,16}?\b(?:adjacent to (?:you|yourself) or (?:to )?(?:adjacent to )?(?:the|that|a|any) target|adjacent to (?:the|that|a|any) target(?: enemy)? or (?:to )?you)\b/.exec(s);
      // The possessive that matters here is one that OWNS the ally ("the target's allies"); a card may well
      // name "the target's attacks" in the same breath (Guarding Attack) and still mean the actor's own ally.
      if (two && !/target(?:'s|s')\s+(?:own\s+)?all(?:y|ies)\b/.test(s)) {
        return `${/^(?:each|every|all)$/.test(two[1]) ? 'each' : 'one'}AllyWithin1OfSelfOrTarget` as EffectWho;
      }
    }
    // pass69 finding 5: an ALLY subject anchored on the TARGET — "an ally of yours adjacent to the target can
    // shift up to 2 squares as a free action" (Covering Attack). Both halves were wrong before: the singular
    // branch below recognises only the literal words "one"/"a single", and the plural branch's possessive test
    // ("the TARGET'S allies") does not match a bare "adjacent to the target", so the clause fell through to
    // `eachAdjacentAlly` — EVERY ally adjacent to the ATTACKER, the wrong count AND the wrong anchor. The
    // article decides the count; "adjacent to the target" is "within 1 square of the target", the within-N
    // subject the engine already resolves (`withinCandidates` anchors on `env.targetId`). A possessive
    // ("the target's allies adjacent to it") still means the TARGET's own allies and is left to the rule below.
    {
      const m = /\b(each|every|all|any|an|one|a single|a)\s+(?:of your\s+)?all(?:y|ies)\b(?:\s+of yours)?[^.;]{0,24}?\badjacent to (?:(?:the|that|its) target|it)\b/.exec(s);
      if (m && !/target(?:'s|s')\b/.test(s) && (/\badjacent to (?:the|that|its) target\b/.test(s) || itIsTarget)) {
        return `${/^(?:each|every|all)$/.test(m[1]) ? 'each' : 'one'}AllyWithin1OfTarget` as EffectWho;
      }
    }
  }
  // Coverage batch 1 (Rumbling Doom): "each enemy marked by you that is not adjacent to you" — the marks are the whole
  // set (read before the adjacency rules below, which took "enemy … adjacent" for the actor's neighbours; round 3 had
  // the phrase land on the actor).
  {
    // 0.8.348 (D-LEADERS, Breaching Action): "each enemy YOU HAVE MARKED" is the same set (it had read "you" as the subject).
    const marked = /\b(?:each|every|all)\s+(?:enem(?:y|ies)|creatures?)\s+(?:(?:that (?:is|are) |who (?:is|are) )?marked by you|(?:that |whom |which )?you have marked)\b(.*)$/.exec(s);
    if (marked) {
      const tail = marked[1].trim();
      if (!tail) return 'eachEnemyMarkedBySelf';
      if (/^(?:that|who|and)\s+(?:is|are)\s+not\s+adjacent to you$/.test(tail)) return 'eachEnemyMarkedBySelfNotAdjacent';
    }
  }
  // S5 (attack.targetingRule): "one ally adjacent to the target" is ONE ally (the engine's pick, a seat's choice);
  // "one creature adjacent to you" one creature of either side; "each creature in the burst" everyone there.
  // pass69 residual 3: "AN ally adjacent to you can shift", "one ally adjacent to you" — ONE ally, and one who
  // is actually there. The article was read as a plural below ("an ally … adjacent" fell to `eachAdjacentAlly`,
  // every neighbour at once), and the singular branch returned the generic `'ally'` selector, which enforces no
  // adjacency at all. "adjacent to you" is "within 1 square of you": the within-N subject the engine resolves,
  // which picks exactly one and — in table mode, with more than one candidate — asks the seat which
  // (`askForChoice`). A phrase naming no adjacency at all still falls to the generic selector below.
  // Coverage batch 2: "you and allies adjacent to you" (Shade Strike's augment 2) is the user AND each adjacent ally —
  // the plural rule below took the allies alone.
  if (/\byou and (?:each |every |all |your )?all(?:y|ies) adjacent to you\b/.test(s)) return 'eachAllyOrSelfWithin1' as EffectWho;
  if (/\b(?:one|a single|an|a)\s+ally\b[^.;]{0,24}\badjacent\b/.test(s) && !/\byou (?:and|or) (?:one|a single|an|a) ally\b/.test(s)) return 'oneAllyWithin1';
  if (/\b(?:one|a single|a)\s+creature\b[^.;]{0,24}\badjacent\b/.test(s)) return 'oneAdjacentCreature';
  if (/\bcreatures?\b[^.;]{0,24}\b(?:burst|blast|area|zone|aura)\b/.test(s)) return 'eachCreatureInArea';
  if (/\ball(?:y|ies)\b[^.;]{0,30}\badjacent\b/.test(s) || /\badjacent\b[^.;]{0,30}\ball(?:y|ies)\b/.test(s)) {
    // "each of the target's allies adjacent to the target" vs "each ally
    // adjacent to you" — the possessive decides whose allies they are.
    // Possessive only: "the TARGET'S allies adjacent to it". A bare "the
    // target" ("one ally adjacent to the target") is the location, not the
    // owner of those allies.
    if (/target(?:'s|s')\b/.test(s)) return 'targetAlliesAdjacent';
    return 'eachAdjacentAlly';
  }
  if (/\bcreatures?\b[^.;]{0,20}\badjacent\b/.test(s)) return 'eachAdjacentCreature';
  // 0.8.325 (Gt4Cjwz1G5IBGKistBng — Rain of Hammers Ki Focus): "ONE enemy adjacent to you takes damage" is
  // one creature too — the article decides, as it does for allies. It fell to the plural rule below and reached EVERY
  // enemy beside the user (the focus's kill rider, Firewind Blade's fire, Thunderhead Smite, Skin of Agonies…). With no
  // "other than the target" the target is a legal pick, so this is the within-1 subject (the seat picks when more than
  // one qualifies), not Cleave's `oneAdjacentEnemy`, which leaves the target out. A pick made during a move keeps its
  // own rule (Parting Shot).
  if (/\b(?:one|a single)\s+enemy\b[^.;]{0,24}\badjacent to you\b/.test(s) && !/\bother than\b|\bduring\b/.test(s)) return 'oneEnemyWithin1' as EffectWho;
  // "AN enemy adjacent to you" is one creature (Cleave), "each enemy
  // adjacent to you" is all of them — the article decides.
  if (/\ban\s+enemy\b[^.;]{0,24}\badjacent\b/.test(s)) return 'oneAdjacentEnemy';
  // Coverage batch 1: "you can slide ONE ADJACENT ENEMY 1 square" (Dance of Blood) — the adjective before the noun; the
  // phrase named nobody and the slide fell to the target.
  if (/\b(?:an|one|a single)\s+adjacent\s+enemy\b/.test(s)) return 'oneAdjacentEnemy';
  if (/\benem(?:y|ies)\b[^.;]{0,20}\badjacent\b/.test(s)) return 'eachAdjacentEnemy';
  if (/\benem(?:y|ies)\b[^.;]{0,24}\b(?:burst|blast|area|zone|aura)\b/.test(s)) return 'eachEnemyInArea';
  if (/\ball(?:y|ies)\b[^.;]{0,24}\b(?:burst|blast|area|zone|aura)\b/.test(s)) return 'eachAllyInArea';
  // S2b: on a feature ("trait" context) "that ally" / "the triggering ally" is the ally the event was about
  // ("When an ally adjacent to you uses second wind, that ally regains…").
  // Coverage batch 3: …and in a granted trigger's body ("The first time any ally hits the target …, THAT ALLY can spend a
  // healing surge" — Zealous Sanction): the ally whose event it answered, not any ally.
  if ((ctx.who === 'trait' || ctx.who === 'trigger') && /\bthat ally\b|\bthe triggering ally\b/.test(s)) return 'triggeringAlly';
  // 0.8.365 (lane R2 — Word of Exchange: "the next attack against the target from one of your allies deals extra damage …,
  // and THE ALLY gains temporary hit points …"): in a granted trigger's body the bare "the ally" is the ally whose event it
  // answers, not an ally picked now.
  if (ctx.who === 'trigger' && /^\s*(?:and\s+)?the ally\s*$/.test(s)) return 'triggeringAlly';
  if (ctx.who === 'trait' && /\bthat (?:enemy|creature|attacker)\b|\bthe (?:triggering )?(?:enemy|attacker)\b/.test(s)) return 'triggering';
  if (/\btriggering\b/.test(s)) return 'triggering';
  // S5 (attack.secondaryProse): in a secondary stage "the primary target" is the creature the primary hit.
  if (ctx.stage && ctx.stage !== 'primary' && /\bthe primary target\b/.test(s)) return 'primaryTarget';
  // SB1: "the creature you are grabbing", "an enemy grabbed by you", "the grabbed creature" — whoever the actor
  // holds (`status.grabbing`), never the attack's target.
  if (/\b(?:creature|enemy|target|ally)s?\s+(?:that\s+)?(?:you are|you're|it is|it's)\s+grabbing\b|\b(?:creature|enemy|target)s?\s+grabbed by (?:you|it)\b|\bthe grabbed (?:creature|enemy|target)\b/.test(s)) return 'grabbed';
  if (/\btargets?\b/.test(s)) return 'target';
  // GRIND w6: the compendium's ungendered pronoun for the creature the card is about — "He or she can then
  // stand up as a free action." (Get Up!, whose Target line is "One dying ally"), "Him or her". Only the bare
  // pronoun: inside a longer phrase ("each effect on him or her that a save can end") the noun before it has
  // already decided the subject, and the possessive "his or her" is never a subject at all.
  if (/^\s*(?:he or she|she or he|him or her|her or him)\s*$/.test(s.trim())) return 'target';
  // 0.8.330 (lane pn-wrong-auto-3, Bone Picker's Once Over): "THE CREATURE THE BONE PICKER HIT grants combat advantage"
  // — the actor's name inside the relative clause read the subject as the actor, and the bone picker granted combat
  // advantage to the creature it had just hit. The creature the attack hit is the target.
  if (/^\s*(?:and\s+)?the (?:creature|enemy|character)s? (?:that |whom )?(?:you|it|he|she|the [a-z' -]{1,40}?) (?:just )?(?:hit|hits|struck)\s*$/.test(s)) return 'target';
  // 0.8.365 (lane R2 — Flash of Distraction: "THE ENEMY YOU HIT is dazed and takes a -2 penalty to attack rolls"): on a
  // power's own line the subject keeps its words after it ("… is dazed and"); the creature the attack hit is the target.
  if ((ctx.who === 'hit' || ctx.who === 'miss' || ctx.who === 'effect') && /^\s*(?:and\s+)?the (?:creature|enemy|target) (?:that |whom )?you (?:just )?hit\b/.test(s)) return 'target';
  if (/\byou\b|\byourself\b/.test(s)) return 'self';
  const toks = actorTokens(ctx);
  if (toks.length > 0 && toks.some(t => new RegExp(`\\b${t}\\b`).test(s))) return 'self';
  // 0.8.330 (tracker GgBlDr76eyOysT8CuW8B — Paint the Bulls-Eye: "Until the start of your next turn, YOUR
  // ALLIES gain a power bonus to damage rolls against the target"): the plural with no place named is EVERY ally. It fell
  // to the lone "ally" selector below, and the seat was asked to choose one ally for the whole side's bonus. Only the BARE
  // subject is read — "your allies", "allies", "all your allies", "each of your allies", "each ally" (the vantage words
  // "you can see" / "who can see you" are already gone). A subject that says more — a place ("allies within 2 squares"),
  // a count ("up to two allies"), a filter ("bloodied allies"), a set named earlier ("these allies", "targeted allies"),
  // a trigger ("each ally who starts his or her turn in the wall") — keeps the old reading; "one of your allies"
  // (Commander's Strike) and "an ally" stay one creature.
  if (/^\s*(?:and\s+|then\s+|also\s+)?(?:(?:each|every|all)\s+(?:of\s+)?)?(?:your\s+)?(?:allies|ally)\s*$/.test(s)
    && /\ballies\b|\b(?:each|every|all)\b/.test(s)) return 'eachAlly';
  if (/\ball(?:y|ies)\b/.test(s)) return 'ally';
  if (/\b(?:it|the creature|the enemy|each creature|creatures)\b/.test(s)) return 'target';
  return null;
}

// ── Durations ─────────────────────────────────────────────────────────────

/** Coverage batch 2 (condition.durationSpecial): the "until <event>" clocks whose event the TRIGGER grammar reads
 *  (`eventClockRule`) — the whole phrase is one of these shapes, or it is not a clock this reads (and stays in the
 *  residue). A creature that drops ("until you drop to 0 hit points or fewer", "until it is reduced to 0 hit points",
 *  "until that enemy drops below 1 hit point"), takes damage ("until it takes damage from an attack"), is hit ("until
 *  you are hit by a melee attack or a ranged attack", "until an enemy hits you with an attack"), an ally's miss ("until
 *  an ally within 5 squares of you misses with a melee attack"), a power used ("until you use a rage power"), and the
 *  owner's side attacking the subject ("until you or one of your allies attacks it"). */
const EC_SUBJ = String.raw`(?:you|it|the target|he or she|that enemy|that creature|the creature|the enemy|that ally|the ally)`;
const EC_KIND = String.raw`(?:melee|ranged|close|area)`;
const EVENT_CLOCK_SOURCE = [
  String.raw`${EC_SUBJ} (?:drops?|falls?) (?:to 0 hit points(?: or fewer)?|below 1 hit point)`,
  String.raw`${EC_SUBJ} (?:is|are) (?:reduced|lowered|dropped) to 0 hit points(?: or fewer)?`,
  String.raw`${EC_SUBJ} takes? damage(?: from an attack)?`,
  // 0.8.348 D-RUNS (Cloak of Displacement): "…hit by an attack against your AC or Reflex" — the trigger grammar's `vs` filter.
  String.raw`${EC_SUBJ} (?:is|are) hit by an attack against (?:your|its|his or her) (?:AC|Fortitude|Reflex|Will)(?:(?:,|,? or|,? and) (?:AC|Fortitude|Reflex|Will))*`,
  String.raw`${EC_SUBJ} (?:is|are) hit by an? (?:${EC_KIND} (?:attack )?(?:or (?:an? )?${EC_KIND} )?)?attack`,
  String.raw`an enemy hits you(?: with an? (?:${EC_KIND} )?attack)?`,
  String.raw`an ally(?: within \d+ squares of you)? misses(?: with an? (?:${EC_KIND} )?attack)?`,
  String.raw`you use (?:a|an|any other|another|your) (?:[a-z'-]+ ){0,3}?powers?`,
  String.raw`you or (?:one of )?your allies attacks? (?:it|the target|that enemy|that creature|him or her)`,
].join('|');
/** Coverage batch 2 (position clocks): the subject stays beside the owner — "until you aren't adjacent to it" (Word of
 *  Binding), "until he or she is no longer adjacent to you" (Rune of Unyielding Steel). */
const ADJACENT_CLOCK_SOURCE = String.raw`until (?:you (?:aren't|are not|are no longer) adjacent to (?:it|the target|him or her|them)|(?:he or she|it|the target|they|the ally|that ally|that creature|the creature) (?:is|are) no longer adjacent to you)`;
/** …and the user's turn end, checked for a state: "until you end your turn in a square not adjacent to the target"
 *  (Shade Strike, Killing Thrust), "until you end your turn without hitting or missing it with an attack" (Marshal's
 *  Interdiction). */
const TURN_END_CLOCK_SOURCE = String.raw`until you end your turn (?:in a (?:square|space) not adjacent to (?:it|the target|him or her)|without (?:hitting or missing|attacking) (?:it|the target|him or her)(?: with an attack)?)`;

/**
 * Every duration phrase the corpus prints. "the" is optional throughout:
 * the compendium says both "until the end of your next turn" and "until
 * end of your next turn", and the second spelling used to defeat the whole
 * clause (Session E).
 */
export const DURATION_RE = new LookbehindFree([[new RegExp(
  // 0.8.351 (O-OPS-B, Safari 16.0–16.3): one regex until then; the "not after a usage" lookbehind of the encounter
  // span below is a test now, so the alternation is three alternatives tried in the same order (see lookbehindFree).
  // S8a: "(saved ends)" is the compendium's typo for the same clock (Clasp of the Psion).
  '\\((?:saved? ends[^)]*)\\)'
  + '|until (?:the )?end of (?:the )?encounter'
  // 0.8.349 (D-ITEMS — 25 item cards: Fruit of Life, Glory of Gardmore, Stoneborn Armor, Elixir of Water Breathing …):
  // "until you take an extended rest", "until your next extended rest", "until the end of your next extended rest" —
  // the day's clock (`untilExtendedRest`: a short rest and a new room keep it, the extended rest ends it).
  + '|until (?:the end of |after )?(?:you take an?|your next|your|the next) extended rest\\b',
  'i')],
  // S8b (the long tail: items): "you gain a +2 power bonus to attack rolls during this encounter" — the encounter's
  // clock said as a span (the "during this encounter, the next creature you hit" coatings are read before this).
  // Not the tail of a usage or a second-wind predicate ("who has already used second wind during this encounter" —
  // Seconded Smite; "if you have already used it during this encounter"), which their own rules read whole.
  [/(?:during|throughout) (?:this|the) (?:current )?encounter\b/i, notBehind(/\b(?:second wind|used it|used|uses|use|expended|spent)\s$/i, 13)],
  [new RegExp(
  'until (?:the )?end of (?:this|your|the|its|his or her|their) turn'
  // GRIND w13 (condition.invisibleHidden): an interrupt or reaction runs DURING the turn of the creature that
  // triggered it, so "until the end of the triggering attacker's turn" (Discorporate Retaliation) is the turn now
  // running — the same clock the SC2 note below reads for "until the end of ITS turn" on a reaction. Note there is
  // no "next": the "…'s NEXT turn" spellings below are a different clock and are matched before this one is tried.
  + "|(?:until|before) (?:the )?end of the triggering [a-z]+(?:'|’)s turn\\b"
  // SC2: "a +2 power bonus to your next damage roll with a basic attack DURING THIS TURN" (Acrobat's Trick) — the same clock.
  + '|during this turn\\b'
  + '|until (?:the )?end of (?:its|his|her|their) next turn'
  + "|until (?:the )?end of [a-z' ’]{0,30}?next turn"
  + '|until (?:the )?start of (?:its|his|her|their) next turn'
  + "|until (?:the )?start of [a-z' ’]{0,30}?next turn"
  // "…before the end of your next turn" is the same clock said forwards.
  + "|before (?:the )?end of [a-z' ’]{0,30}?next turn"
  + "|before (?:the )?start of [a-z' ’]{0,30}?next turn"
  // Coverage batch 2: "for the REMAINDER of the encounter" (Peacemaker's Periapt) is the same clock.
  + '|for the (?:rest|remainder) of the encounter'
  // S6 (stance.entry): the stance's own clock — every rider of a stance card rides it.
  + '|until (?:the |this |that |your )?(?:stance|rage|aspect|form|beast form) ends'
  // 0.8.360 (L5OJ49qV — Primal Ape: "Until you leave your current beast form or until the end of the
  // encounter, …"; Camouflage Cloak: "…until the end of your next turn or until you leave beast form"): a druid leaves
  // beast form by using wild shape again, so this is the clock "until you use the wild shape power again" (the Form-of
  // dailies), under the words these two cards print. Unread, the clock list did not open the sentence: Primal Ape's
  // "your melee attacks deal 2d6 extra damage" was dealt once, to the target, when the card was used.
  + '|until you (?:leave|are no longer in) (?:your (?:current )?)?beast form'
  + '|(?:for )?as long as (?:the |this |that |your )?(?:stance|rage|aspect|form) (?:lasts|does|remains|persists|continues)'
  + "|while (?:you are |you're |you remain |it is |it remains )?(?:in (?:this|that|the|your|beast) (?:stance|rage|aspect|form)|raging|in beast form)"
  // GRIND w12 (move.speedAndModes): the same clock with the "while you are" left off — "In this form, you gain a
  // fly speed equal to your speed" (Insect Plague, Black Harbinger, Sky Talon, Treetop Lurker, Diving Fin). The
  // form's riders ride the form; this is the spelling, not a second decision.
  + '|in (?:this|that) (?:stance|rage|aspect|form)\\b'
  // S6 (condition.durationSpecial): a clock that ends on an EVENT or holds while a STATE holds.
  // Coverage batch 2: "until he or she hits or misses WITH AN ATTACK" (Guillaume's Veil) — the tail is the same event.
  + '|until (?:you|it|the target|he or she|that creature|the creature|that enemy|the enemy|an ally|the ally) (?:next )?(?:attacks?|makes? an attack|hits? or miss(?:es)?(?: with an attack)?|moves?|leaves? (?:its|your|his or her|that|the) (?:current )?(?:space|square)'
  + '|(?:is|are) attacked|(?:is|are) hit or missed(?: by an attack)?|(?:is|are) no longer bloodied|(?:is|are) bloodied|(?:falls?|fall) unconscious|(?:is|are) knocked unconscious|becomes? unconscious'
  + '|(?:is|are) (?:no longer|not) marked(?: by you)?|(?:is|are) no longer marked'
  // Coverage batch 2: "until it is no longer grabbed by you" (Spellmother's Embrace) — the grab's clock.
  + '|(?:is|are) no longer grabbed(?: by you)?'
  // pass69 finding 7: the designation clock — "until the target is no longer your quarry" (Commanding
  // Confrontation) and the same bound on the oath, curse and shroud cards.
  + '|(?:is|are) (?:no longer|not) your (?:quarry|oath|oath of enmity target|curse|cursed|shroud|shrouded))'
  // Coverage batch 2: an event clock the trigger grammar reads (`eventClockRule` vouches for each match), and the
  // position clocks.
  + `|until (?:${EVENT_CLOCK_SOURCE})(?![a-z'])`
  + `|${ADJACENT_CLOCK_SOURCE}(?![a-z'])|${TURN_END_CLOCK_SOURCE}(?![a-z'])`
  + "|until you use (?:this|the|that) (?:[a-z' -]{0,40}?)power (?:again|against another target)"
  // 0.8.349 (D-ITEMS — Variable Resistance on every fiend: "until the end of the encounter or until it uses variable
  // resistance again"): the creature's own use of the named power ends it, as "until you use this power again" does.
  + "|until (?:it|he or she|he|she) uses (?:this power|[a-z' -]{3,40}?) again"
  // Coverage batch 2: "until you use a minor action to end it" (Gaseous Form) — the owner's EndEffect, said the other way.
  + '|until you use an? (?:free|minor|standard) action to end (?:it|the effect|this effect|that effect|the form)'
  + '|until (?:you|it|the target|he or she) (?:ends?|dismiss(?:es)?|deactivates?|choose to end|chooses to end) (?:it|the effect|this effect|that effect|the stance|the rage|the zone|the aura|the form)(?: as an? (?:free|minor|standard) action(?: (?:on|during) your turn)?| \\(an? (?:free|minor|standard) action\\))?'
  // 0.8.330 (Steel Warrior Technique): "until this power's mark ends on the target" — the same clock, said of the mark.
  + "|until (?:the|this power's) mark ends(?: on (?:the target|it))?"
  // S6 (condition.durationSpecial): "until the grab ends" (Grappler's Stance); "the grab ends automatically at the end
  // of your next turn" (Grappling Strike).
  + '|until the grab ends'
  + "|(?:automatically )?at the end of (?:your|its|his or her) next turn\\b"
  // S6 (condition.custom): "until it saves" is the save-ends clock; "on its next turn" the end of the target's next turn.
  + '|until (?:it|the target|he or she|you) saves?\\b'
  + "|(?:on|during) (?:its|his or her|your|the target's) next turn\\b"
  + '|until another mark supersedes (?:this|that) one'
  // S6 (condition.custom): the clock of a labelled effect by its name — "Until the flames end, …" (Flames of the
  // Smoking Crown), "until the illusion ends".
  + "|until (?:the|this|your) (?!effect\\b|effects\\b|condition\\b|stance\\b|rage\\b|aspect\\b|form\\b|mark\\b|grab\\b|zone\\b|aura\\b|wall\\b|encounter\\b|end\\b|start\\b|target\\b|attack\\b|power\\b|turn\\b|round\\b)[a-z' -]{3,30}? ends?(?=\\s|,|\\.|;|$)",
  'i')]]);

/** The duration phrase in a clause, with its span (so it can be covered). S6: a second clock joined by "or" /
 *  "and" ("until the end of the encounter or until you attack", "…, or until you end it as a free action") and
 *  a trailing "whichever comes first" join the first, so the whole clock is one phrase. */
function durationMatch(clause: string): { text: string; s: number; e: number } | null {
  // Coverage batch 2: an event clock is a clock only when the trigger grammar reads it whole; one it cannot stays in the
  // clause (reported), and the next clock is looked for after it.
  const all = DURATION_RE.withFlags('g');
  let m: RegExpExecArray | null;
  while ((m = all.exec(clause)) && !clockReads(m[0])) { /* keep looking */ }
  if (!m) return null;
  const s = m.index;
  let e = m.index + m[0].length;
  for (;;) {
    // Coverage batch 2: a clock LIST joined by a bare comma ("until the end of the encounter, until you move, or until
    // you attack" — Shadow Cloak) is one clock as well as one joined by "or" / "and".
    const join = /^,?\s*(?:or|and)\s+|^,\s*(?=until\b)/i.exec(clause.slice(e));
    if (!join) break;
    const re2 = DURATION_RE.withFlags('y');
    re2.lastIndex = e + join[0].length;
    const m2 = re2.exec(clause);
    if (!m2 || !clockReads(m2[0])) break;
    e = m2.index + m2[0].length;
  }
  const first = /^,?\s*whichever (?:comes|occurs|is|happens) first/i.exec(clause.slice(e));
  if (first) e += first[0].length;
  return { text: clause.slice(s, e), s, e };
}

/** Coverage batch 2: the whole-phrase test for the event-clock shapes. */
const EVENT_CLOCK_WHOLE = new RegExp(String.raw`^until (${EVENT_CLOCK_SOURCE})$`, 'i');
/** A matched clock phrase is one the grammar reads: every clock but an event clock, which `eventClockRule` must take. */
function clockReads(text: string): boolean {
  const t = text.trim().replace(/[.,;]+$/, '');
  return !EVENT_CLOCK_WHOLE.test(t) || !!eventClockRule(t);
}
const EC_VERB: Record<string, string> = { drops: 'drop', falls: 'fall', is: 'are', takes: 'take', hits: 'hit', misses: 'miss', attacks: 'attack', uses: 'use' };

/**
 * Coverage batch 2 (condition.durationSpecial): "until <event>" → an `untilTrigger` clock whose event the TRIGGER
 * grammar reads. The clock's subject is put in the head's "you" place ("until it takes damage from an attack" is "you
 * take damage from an attack" said of the creature the effect sits on — anchor 'subject'; "until you drop to 0 hit
 * points" the owner's — anchor 'owner'), `parseTriggerText` reads it, and the reading must be the event the phrase's
 * shape names: the grammar reads Trigger lines, and a head it takes for another event is not this clock (null — the
 * phrase stays in the residue). A power named without the word "power" ("until you use your Signature Spell", "until
 * you use breath weapon") is a choice or a racial power the name filter would never match: not a clock.
 */
export function eventClockRule(phrase: string): DurationRule | null {
  const m = EVENT_CLOCK_WHOLE.exec(phrase.trim().replace(/[.,;]+$/, ''));
  if (!m) return null;
  let head = m[1].toLowerCase().replace(/\s+/g, ' ');
  // "you or one of your allies attacks it": the subject attacked by the owner's side (the attacker's side is the filter).
  if (/^you or (?:one of )?your allies attacks?\b/.test(head)) return { kind: 'untilTrigger', trigger: { when: 'attacked', who: 'any', filter: { counterpartSide: 'owner' } }, anchor: 'subject' };
  // "the target" is the use's target whoever takes the effect ("you gain … until the target drops to 0 hit points");
  // "it", "he or she", "that enemy" are the creature the effect sits on.
  let anchor: 'owner' | 'subject' | 'target' = 'owner';
  const subj = /^(it|the target|he or she|that enemy|that creature|the creature|the enemy|that ally|the ally) ([a-z]+)\b/.exec(head);
  if (subj) { anchor = subj[1] === 'the target' ? 'target' : 'subject'; head = `you ${EC_VERB[subj[2]] ?? subj[2]}${head.slice(subj[0].length)}`; }
  const t = parseTriggerText(`when ${head}`, PASSIVE_SELF_HEAD.test(head) ? undefined : 'you');
  if (!t || t.notAutomated) return null;
  const self = (t.who ?? 'self') === 'self';
  // A power use: by keyword, class or usage ("a rage power"), or by the name of the user's own power ("your
  // battlemind's demand power"). "another bard at-will attack power" / "any other power" exclude the power itself,
  // which no filter says; a name without "power" is a choice the name filter would never match.
  const powerUse = (): boolean => {
    if (/^you use (?:another|any other)\b/.test(head)) return false;
    if (t.filter?.powerName?.length) return /^you use your [a-z' -]+ power$/.test(head);
    return true;
  };
  const ok = /^you (?:drop|fall|are (?:reduced|lowered|dropped))\b/.test(head) ? t.when === 'drops' && self
    : /^you take damage\b/.test(head) ? t.when === 'takesDamage' && self
    : /^you are hit by\b|^an enemy hits you\b/.test(head) ? t.when === 'hit' && t.who === 'enemy'
    : /^an ally\b/.test(head) ? t.when === 'allyMisses'
    : /^you use\b/.test(head) ? t.when === 'usedPower' && self && powerUse()
    : false;
  if (!ok) return null;
  const filter = t.filter && Object.keys(t.filter).length ? { ...t.filter } : null;
  return { kind: 'untilTrigger', trigger: { when: t.when, ...(t.who ? { who: t.who } : {}), ...(filter ? { filter } : {}) }, anchor };
}

const ADJACENT_CLOCK_WHOLE = new RegExp(String.raw`^${ADJACENT_CLOCK_SOURCE}$`, 'i');
const TURN_END_CLOCK_WHOLE = new RegExp(String.raw`^${TURN_END_CLOCK_SOURCE}$`, 'i');

/** Coverage batch 2: "until you end your turn <state>" — the user's turn end (the trigger grammar's `endOfTurn`) that
 *  ends the clock unless the state holds then; "the target" is the use's target, "it" the creature the effect sits on. */
function turnEndClockRule(phrase: string): DurationRule | null {
  const s = phrase.trim().replace(/[.,;]+$/, '').toLowerCase();
  if (!TURN_END_CLOCK_WHOLE.test(s)) return null;
  const t = parseTriggerText('when you end your turn', 'you');
  if (!t || t.when !== 'endOfTurn' || (t.who ?? 'self') !== 'self') return null;
  const of: 'subject' | 'target' = /\bthe target\b/.test(s) ? 'target' : 'subject';
  return { kind: 'untilTrigger', trigger: { when: 'endOfTurn', who: 'self' }, anchor: 'owner', unless: { state: /\bnot adjacent\b/.test(s) ? 'adjacent' : 'attacked', of } };
}

/** S6: one clock phrase → a word or a rule. */
function durationPart(s: string): DurationShorthand | null {
  // Coverage batch 2: an event clock the trigger grammar reads, and the position clocks.
  if (EVENT_CLOCK_WHOLE.test(s.trim())) return eventClockRule(s);
  if (TURN_END_CLOCK_WHOLE.test(s.trim())) return turnEndClockRule(s);
  if (ADJACENT_CLOCK_WHOLE.test(s.trim())) return { kind: 'while', state: 'adjacentTo', who: 'subject' };
  if (/\(saved? ends|^until (?:it|the target|he or she|you) saves?\b/.test(s)) return 'saveEnds';
  if (/^(?:on|during) (?:its|his or her|the target's) next turn\b/.test(s)) return 'eotnt';
  // S8a: "You don't get your normal standard action ON YOUR NEXT TURN" (Armor of Blades) — the owner's own clock.
  if (/^(?:on|during) your next turn\b/.test(s)) return 'eont';
  if (/end of (?:the )?encounter|(?:rest|remainder) of the encounter|until another mark supersedes|^(?:during|throughout) (?:this|the) (?:current )?encounter\b/.test(s)) return 'encounter';
  // 0.8.349 (D-ITEMS): the day's clock.
  if (/^until (?:the end of |after )?(?:you take an?|your next|your|the next) extended rest\b/.test(s)) return 'untilExtendedRest';
  // SC2: "slowed and cannot shift until the end of ITS turn" (Warden's Grasp, a reaction on the enemy's own turn) — the
  // turn now running.
  if (/until (?:the )?end of (?:this|your|the|its|his or her|their) turn\b|^during this turn\b/.test(s)) return 'thisTurn';
  // GRIND w13: "until the end of the triggering attacker's turn" — no "next", so it is the turn the interrupt or
  // reaction is running inside. Read before the generic "end of …" fall-through below, which would otherwise call
  // it the ACTOR's next turn and hand the seat a whole extra round of the effect.
  if (/(?:until|before) (?:the )?end of the triggering [a-z]+(?:'|’)s turn\b/.test(s)) return 'thisTurn';
  if (/(?:until|before) (?:the )?start of/.test(s)) return 'sont';
  if (/(?:until|before) (?:the )?end of/.test(s)) {
    // "the enemy's next turn" (Ready to Retaliate), "the target's next turn" are the target's clock.
    if (/\b(?:its|his|her|their|(?:the )?(?:enemy's|target's|creature's|ally's))\s+next turn/.test(s)) return 'eotnt';
    if (/\byour\s+next turn/.test(s)) return 'eont';
    return 'eont';
  }
  // The stance's clock.
  if (/until (?:the |this |that |your )?(?:stance|rage|aspect|form|beast form) ends|as long as (?:the |this |that |your )?(?:stance|rage|aspect|form)\b|while .*(?:in (?:this|that|the|your|beast) (?:stance|rage|aspect|form)|raging|in beast form)|^in (?:this|that) (?:stance|rage|aspect|form)\b/.test(s)) return 'stance';
  // State-held clocks.
  const subj = /^until (you|it|the target|he or she|that creature|the creature|that enemy|the enemy|an ally|the ally)\b/.exec(s);
  const who: 'owner' | 'subject' = subj?.[1] === 'you' ? 'owner' : 'subject';
  // pass69 finding 7: read BEFORE the mark rule, whose "no longer" wording it shares.
  {
    const des = /(?:is|are) (?:no longer|not) your (quarry|oath|curse|cursed|shroud|shrouded)/.exec(s);
    if (des) {
      const label = /^oath/.test(des[1]) ? 'oath' : /^curse|^cursed/.test(des[1]) ? 'curse' : /^shroud/.test(des[1]) ? 'shroud' : 'quarry';
      return { kind: 'while', state: 'designatedBy', who: 'subject', label };
    }
  }
  if (/until (?:the|this power's) mark ends|(?:is|are) (?:no longer|not) marked/.test(s)) return { kind: 'while', state: 'markedBy', who: 'subject' };
  if (/until the grab ends|until (?:it|the target|he or she) (?:is|are) no longer grabbed/.test(s)) return { kind: 'while', state: 'grabbedBy', who: 'subject' };
  if (/^(?:automatically )?at the end of (?:your|its|his or her) next turn/.test(s)) return /\byour\b/.test(s) ? 'eont' : 'eotnt';
  {
    const named = /^until (?:the|this|your) (?!effect\b|effects\b|condition\b|stance\b|rage\b|aspect\b|form\b|mark\b|grab\b|zone\b|aura\b|wall\b|encounter\b|end\b|start\b|target\b|attack\b|power\b|turn\b|round\b)([a-z' -]{3,30}?) ends?$/.exec(s.trim());
    if (named) return { kind: 'while', state: 'affectedBy', who: 'subject', label: named[1].trim() };
  }
  if (/(?:is|are) no longer bloodied/.test(s)) return { kind: 'while', state: 'bloodied', who };
  if (/(?:is|are) bloodied/.test(s)) return { kind: 'while', state: 'notBloodied', who };
  // Event-ended clocks.
  // Phase 3 (marks): "until you use this power again" is the clock of the power applying it — the engine stamps that
  // power's name when the effect lands (`expandDuration`). "Until you use the wild shape power again" (the druid's
  // Form-of dailies) names ANOTHER power, and it is that power's use that ends it: the name rides the rule.
  if (/^until you (?:leave|are no longer in) (?:your (?:current )?)?beast form$/.test(s.trim())) {
    return { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', powerName: 'wild shape' };
  }
  {
    const again = /until you use (this|the|that) (?:(.+?) )?power (?:again|against another target)/.exec(s);
    if (again) return { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', ...(again[1] === 'the' && again[2] && !/^(?:same|very)$/.test(again[2]) ? { powerName: again[2] } : {}) };
    // 0.8.349 (D-ITEMS): "until it uses variable resistance again" — the creature that used it, its named power.
    const itAgain = /until (?:it|he or she|he|she) uses (this power|[a-z' -]{3,40}?) again/.exec(s);
    if (itAgain) return { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', ...(itAgain[1] !== 'this power' ? { powerName: itAgain[1] } : {}) };
  }
  {
    const use = /^until you use an? (free|minor|standard) action to end (?:it|the effect|this effect|that effect|the form)$/.exec(s.trim());
    if (use) return { kind: 'untilEvent', event: 'ends', who: 'owner', action: use[1] as 'free' | 'minor' | 'standard' };
  }
  {
    const end = /(?:ends?|dismiss(?:es)?|deactivates?|chooses? to end) (?:it|the effect|this effect|that effect|the stance|the rage|the zone|the aura|the form)(?: as an? (free|minor|standard) action| \((?:an? )?(free|minor|standard) action\))?/.exec(s);
    if (end) return { kind: 'untilEvent', event: 'ends', who, action: ((end[1] ?? end[2] ?? 'free') as 'free' | 'minor' | 'standard') };
  }
  if (/unconscious/.test(s)) return { kind: 'untilEvent', event: 'unconscious', who };
  if (/(?:is|are) attacked|hit or missed/.test(s)) return { kind: 'untilEvent', event: 'attacked', who };
  if (/attacks?\b|makes? an attack|hits? or miss/.test(s)) return { kind: 'untilEvent', event: 'attacks', who };
  if (/moves?\b|leaves? .*(?:space|square)/.test(s)) return { kind: 'untilEvent', event: 'moves', who };
  return null;
}

/**
 * Duration shorthand for a phrase. `eont` = end of the ACTOR's next turn,
 * `eotnt` = end of the TARGET's next turn: "until the end of its next
 * turn" is the target's clock, "until the end of the kobold's next turn"
 * (or "your next turn") is the actor's. S6: a phrase of two clocks ("until
 * the end of the encounter or until you attack") is the rule with the word
 * as its cap — whichever comes first.
 */
/** "until the end of the encounter, until you deactivate it as a minor action" (Wintersnap Armor) joins with a bare
 *  comma as well as with "or". */
const CLOCK_LIST_SPLIT = /(?:,?\s*(?:or|and)\s+|,\s*)(?=until\b|while\b|for the rest\b|as long as\b|\(save)/;

/** Coverage batch 2: a clock LIST read whole or not at all — every part a clock the grammar reads (the "…, or until
 *  you end it as a free action" tail a line lifts with its clock: Brazen Assault). */
export function durationListFrom(phrase: string): DurationShorthand | null {
  const s = phrase.toLowerCase().replace(/,?\s*whichever (?:comes|occurs|is|happens) first/, '').replace(/[.\s]+$/, '');
  if (s.split(CLOCK_LIST_SPLIT).map(p => p.trim()).filter(Boolean).some(p => durationPart(p) == null)) return null;
  return durationFrom(phrase);
}

export function durationFrom(phrase: string | null | undefined, ctx: EffectTextCtx = {}): DurationShorthand | null {
  void ctx;
  // Coverage batch 2: "…, whichever is LATER" (Emotional Wellspring) is the longer of the clocks, which a list — the
  // first of them to end — is not: not a clock the grammar reads.
  if (/\bwhichever (?:is|comes|occurs|happens) (?:later|last)\b/i.test(phrase ?? '')) return null;
  const s = (phrase ?? '').toLowerCase().replace(/,?\s*whichever (?:comes|occurs|is|happens) first/, '');
  if (!s) return null;
  const parts = s.split(CLOCK_LIST_SPLIT).map(p => p.trim()).filter(Boolean);
  if (parts.length <= 1) return durationPart(s);
  const read = parts.map(durationPart);
  // Coverage batch 2: a list with a part the grammar cannot read, beside an event clock it can, is not a clock it reads
  // ("until you are reduced to 0 hit points or until you use the power on a new target" — Deicidal Eye): keeping the
  // event would let the effect outlast what the card prints, and the caller reports the phrase. Lists without an event
  // clock keep the reading they had (the readable parts; Rime Armor's "until the power bonus falls to +0 or until the
  // end of the encounter" is the encounter, its decay reported by its own sentence).
  if (read.some(d => d == null) && read.some(d => !!d && typeof d !== 'string' && d.kind === 'untilTrigger')) return null;
  const words = read.filter((d): d is DurationWord => typeof d === 'string');
  const rules = read.filter((d): d is DurationRule => !!d && typeof d !== 'string');
  // Coverage batch 2: a clock LIST — every event or state of it ends the effect ("until you move, or until you attack"
  // had kept the first and dropped the rest). Each rule is capped by the next, the printed word last.
  if (rules.length > 1 && rules.every(r => r.kind !== 'stanceOf')) {
    let acc: DurationWord | DurationRule | undefined = words[0];
    for (let i = rules.length - 1; i >= 0; i--) acc = { ...rules[i], ...(acc ? { also: acc } : {}) } as DurationRule;
    return acc as DurationRule;
  }
  if (rules.length > 0) return { ...rules[0], ...(words.length > 0 ? { also: words[0] } : {}) };
  return words[0] ?? null;
}

// ── Level scaling ─────────────────────────────────────────────────────────

/** "Level 21: 2[W] + Strength modifier damage." tiers inside a line. */
const LEVEL_TIER_RE = /\bLevel\s+(\d+)\s*:\s*/gi;
/** "Increase damage to 2[W] + Strength modifier at 21st level." */
const INCREASE_RE = /increase\s+(?:the\s+)?(?:damage\s+)?to\s+(?:\+\d+\s+bonus\s+and\s+)?([^.;]+?)\s+at\s+(\d+)(?:st|nd|rd|th)\s+level(?:,?\s+and\s+to\s+(?:\+\d+\s+bonus\s+and\s+)?([^.;]+?)\s+at\s+(\d+)(?:st|nd|rd|th)\s+level)?\s*\.?/gi;
/** The leading damage sentence of a hit line ("2[W] + Str modifier damage,"). */
const DAMAGE_HEAD_RE = /^[^.;]*?\bdamage\b[,;.]?\s*(?:and\s+)?/i;
/**
 * pass69 finding 3: a DUAL-DELIVERY head is ONE expression said twice, not two sentences — "1[W] + Strength
 * modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged)" (Careful Attack and its kin; the half
 * in play is chosen downstream by `pickBracketed`, after the level scaling has run). `DAMAGE_HEAD_RE` is lazy
 * and stops at the FIRST "damage", so an "Increase damage to …" tail replaced only the melee half and left the
 * ranged half stranded behind the substitution, wrecking both: `pickBracketed` then saw FOUR delivery marks
 * instead of two, gave up, and the compiler read the first-listed ability (Strength) for a bow ranger.
 */
const DUAL_DAMAGE_HEAD_RE = new RegExp(
  String.raw`^[^.;]*?\bdamage\b\s*${DELIVERY_MARK_SOURCE}\s*[,;]?\s*or\s+[^.;]*?\bdamage\b\s*${DELIVERY_MARK_SOURCE}[,;.]?\s*(?:and\s+)?`,
  'i',
);

const isDamageHead = (s: string): boolean =>
  /\d+\s*\[\s*W\s*\]|\d+d\d+|\bmodifier\b|^\s*\d+\s+/i.test(s);

/**
 * Resolve a power line's level-scaling tails against the character's level
 * (§ Session E cluster 1). `1[W] + Str damage. Level 21: 2[W] + Str damage.`
 * is ONE damage expression, not an unautomated rider — the tail is picked
 * when `level` reaches it and dropped otherwise. Scaling text is never an
 * automation gap, so this runs before the grammar sees the line.
 */
export function applyLevelScaling(text: string | null | undefined, level: number | null | undefined): string {
  let s = norm(text ?? '');
  if (!s) return '';
  const lvl = level ?? 1;
  // S2a: "At 21st level, increase to 3[W] damage.", "This bonus increases to +2 at 11th level…".
  s = applyScalingSentences(s, lvl);

  // "Increase damage to X at Nth level." — a whole sentence that replaces
  // the line's leading damage expression once the character is that level.
  INCREASE_RE.lastIndex = 0;
  const inc: Array<{ at: number; expr: string }> = [];
  s = s.replace(INCREASE_RE, (_all, expr: string, at: string, expr2?: string, at2?: string) => {
    const strip = (e: string): string => e.trim().replace(/\s+damage$/i, '');
    inc.push({ at: parseInt(at, 10), expr: strip(expr) });
    if (expr2 && at2) inc.push({ at: parseInt(at2, 10), expr: strip(expr2) });
    return ' ';
  });
  const bestInc = inc.filter(i => i.at <= lvl).sort((a, b) => b.at - a.at)[0];
  if (bestInc) {
    // pass69 finding 3: a dual-delivery head is replaced whole, and an expression that already carries the word
    // "damage" (every dual one does — "…damage (melee) or …damage (ranged)") is not given a second one. The
    // template's own " damage." used to collide with a compound tail that `strip` could not trim, because that
    // tail ends "(ranged)" rather than the bare word.
    const head = DUAL_DAMAGE_HEAD_RE.exec(s) ?? DAMAGE_HEAD_RE.exec(s);
    const expr = /\bdamage\b/i.test(bestInc.expr) ? bestInc.expr : `${bestInc.expr} damage`;
    s = head && isDamageHead(head[0])
      ? `${expr}. ${s.slice(head[0].length)}`
      : `${expr}. ${s}`;
  }
  s = norm(s);

  // "Level N: …" tiers.
  LEVEL_TIER_RE.lastIndex = 0;
  const marks: Array<{ s: number; e: number; n: number }> = [];
  for (const m of s.matchAll(LEVEL_TIER_RE)) {
    marks.push({ s: m.index ?? 0, e: (m.index ?? 0) + m[0].length, n: parseInt(m[1], 10) });
  }
  if (marks.length === 0) return s;

  const base = s.slice(0, marks[0].s).trim();
  const tiers = marks.map((mk, i) => ({
    n: mk.n,
    text: s.slice(mk.e, i + 1 < marks.length ? marks[i + 1].s : s.length).trim(),
  }));
  const tier = tiers.filter(t => t.n <= lvl).sort((a, b) => b.n - a.n)[0];
  if (!tier) return base;

  // A tier that is ONLY a damage expression upgrades the base's damage and
  // leaves the base's riders in place; anything richer replaces the base.
  const tierHead = DAMAGE_HEAD_RE.exec(tier.text);
  const baseHead = DAMAGE_HEAD_RE.exec(base);
  // 0.8.330 (Assassin's Strike: "The target takes 1d10 extra damage from the triggering attack. … Level 3: 2d10 extra
  // damage."): a base head that opens with its SUBJECT is not swapped whole — that dropped "The target takes" and
  // left "2d10 extra damage. from the triggering attack", which read as a packet of its own beside a stray note.
  // Only its amount is swapped, the base's own words kept ("extra", the type, the subject, the riders after it).
  // Corpus (the "Level N:" damage tiers under a subject-first head): Assassin's Strike, Blood Drinker, Striker's Damage,
  // Backstab, Iron Wolf Charge, Vengeful Guardian, Flame Arrow, Balinor's Prey, Punitive Radiance, Small Vengeance,
  // Demonic Frenzy, the Minor Foulspawn familiar — every one of them lost its subject, and several their riders.
  // 0.8.330 (lane pn-damage-interrupts): a weapon-dice amount too — Power Strike's "The target takes 1[W] extra damage
  // from the triggering attack. Level 21: 2[W] extra damage." came out "2[W] extra damage. from the triggering attack".
  // 0.8.363 (JDcwN44n — Argent Rain: "Any creature that enters the zone or ends its turn there takes 5 fire
  // damage. A creature can take this damage only once per turn. Level 11: The creature takes 10 fire damage"): a tier that
  // is its SUBJECT and "takes N <type> damage" restates the base's one "takes M … damage" with a new amount. Taken whole
  // it replaced the line, so from level 11 the zone lost its enter / end-of-turn moments and its once-per-turn limit and
  // read as a start-of-turn tick. Only a base with exactly one such clause is swapped; anything else falls through.
  {
    const subjTakes = /^(?:the|each|any|that)\s+(?:creature|target|enemy|ally)\s+takes\s+(\d+d\d+|\d+)\s+(?:[a-z]+\s+){0,3}damage\s*\.?$/i.exec(tier.text);
    if (subjTakes) {
      const hits = [...base.matchAll(/\btakes\s+(\d+d\d+|\d+)(?=\s+(?:[a-z]+\s+){0,3}damage\b)/gi)];
      if (hits.length === 1) {
        const at = (hits[0].index ?? 0) + hits[0][0].length - hits[0][1].length;
        return norm(`${base.slice(0, at)}${subjTakes[1]}${base.slice(at + hits[0][1].length)}`);
      }
    }
  }
  const tierDice = /^(\d+d\d+|\d+\s*\[\s*W\s*\]|\d+)\s+(?:[a-z]+\s+){0,3}damage\s*\.?$/i.exec(tier.text);
  if (tierDice && baseHead && !/^\s*(?:\d|half\b|your\b|(?:strength|constitution|dexterity|intelligence|wisdom|charisma)\b)/i.test(baseHead[0])) {
    const amt = /\b(\d+d\d+|\d+\s*\[\s*W\s*\]|\d+)(?=\s+(?:[a-z]+\s+){0,3}damage\b)/i.exec(baseHead[0]);
    if (amt) return norm(`${base.slice(0, amt.index)}${tierDice[1]}${base.slice(amt.index + amt[1].length)}`);
  }
  // 0.8.330 (Unfettered Fury: "…gain a +4 power bonus to the damage rolls of basic attacks using a weapon. Level 11: +6
  // power bonus."): a tier that is only a BONUS ("+6 power bonus", "+4 item bonus", "+10 power bonus to damage rolls")
  // restates the base's bonus of that kind with a new number. Taken whole it replaced the line, so from the tier's
  // level on the card compiled to a bare "+6 power bonus." — Unfettered Fury, Battle Wrath, Earthforger's Might, Pay
  // Attention, Duelist's Assault, Acrobat's Trick, Ardent Eruption, Bladesong, the Tome Caddy and Kes'trekel familiars,
  // Vecna's Dark Secret. The base keeps its words; the number of each "+N <kind> bonus" the tier names is swapped (the
  // one printed before the tier's own object when the tier names one).
  {
    const tb = /^\+(\d+)\s+((?:[a-z]+\s+)?bonus)(?:\s+to\s+([^.;]+?))?\s*\.?$/i.exec(tier.text);
    if (tb) {
      const noun = tb[2].replace(/\s+/g, '\\s+');
      const obj = tb[3] ? `\\s+to\\s+(?:your\\s+|the\\s+|his or her\\s+)?${tb[3].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}` : '';
      const re = new RegExp(`\\+(\\d+)(\\s+${noun})(?=${obj || '\\b'})`, 'gi');
      const hits = [...base.matchAll(re)];
      // Several bonuses of that kind: one printed number (Pay Attention's two +2s) scales everywhere; different numbers
      // (Kes'trekel's +2 to skills and +1 to damage) — the tier restates the last one, the sentence it follows.
      const sameNumber = hits.every(h => h[1] === hits[0][1]);
      if (hits.length) {
        let out = base;
        for (const h of (sameNumber ? hits : hits.slice(-1)).reverse()) {
          out = `${out.slice(0, h.index)}+${tb[1]}${h[2]}${out.slice((h.index ?? 0) + h[0].length)}`;
        }
        return norm(out);
      }
    }
  }
  if (tierHead && baseHead && isDamageHead(tierHead[0]) && isDamageHead(baseHead[0])
    && norm(tier.text.slice(tierHead[0].length)) === '') {
    // 0.8.330 (lane pn-damage-interrupts, owed from pn-sheet-lines — Aggressive Lunge / Jarring Smash at 21st level: "1[W] +
    // Strength modifier damage, and you push the target 1 square. … Level 21: 2[W] + Strength modifier damage."): the
    // amount-first head swaps only its expression, up to the word "damage"; the base's own joiner stays. The whole-head
    // swap took the tier's full stop and the base's ", and" with it, so the line came out "2[W] + Strength modifier
    // damage. you push the target 1 square" — a rider cut loose from its hit, and a sentence with no capital.
    const core = (x: string): string => /^[^.;]*?\bdamage\b/i.exec(x)?.[0] ?? x;
    const tierCore = core(tier.text);
    const baseCore = core(base);
    return norm(`${tierCore}${base.slice(baseCore.length)}`);
  }
  // GRIND w4 (heal.special): a tier that is ONLY an amount and the thing it counts — "Level 11: 10 temporary
  // hit points" (Minor Resurgence, Shroud of Shadow, Vice's Reward), "Level 6: 2d6 additional hit points"
  // (Healing Word, Ardent Surge, Skald's Aura) — is the same upgrade a damage-only tier is, said about a
  // noun the damage head does not recognise. Taken whole it REPLACES the base and throws the verb away, so
  // "The target can spend a healing surge and regain 1d6 additional hit points" compiled, above level 5, to
  // the bare phrase "2d6 additional hit points" and healed nothing. Swap the number in the base instead.
  // 0.8.308 (m7DIroNMb1ex0zydnwWd): the tier's amount may be COMPOUND — "Level 6: 1d6 +
  // Charisma modifier additional hit points" (Majestic Word) — and the base may write its amount AFTER the
  // noun instead of in front of it ("regain additional hit points equal to your Charisma modifier"). Neither
  // shape matched, so the tier replaced the base sentence whole: Majestic Word lost its surge, its Charisma
  // rider and its "You also slide the target 1 square" at every level from 6th up.
  const tierAmt = new RegExp(
    String.raw`^((?:\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)(?:\s*\+\s*(?:your\s+)?(?:${ABILITY_ALT})\s+modifier)?)\s+([a-z][a-z' -]{2,40}?)\s*\.?$`,
    'i',
  ).exec(tier.text);
  // 0.8.330 (review fix — Dread Smite: "The target takes cold and necrotic damage equal to 2 + your Charisma modifier. If
  // the triggering attack hits, the target also takes ongoing 5 cold and necrotic damage (save ends). … Level 17: 7 +
  // Charisma modifier cold and necrotic damage, and ongoing 10 cold and necrotic damage (save ends)."): a tier that names
  // the damage AND the ongoing damage restates both of the base's amounts. Taken whole it replaced the base — the subject
  // and the "if the triggering attack hits" gate were lost and the ongoing damage landed on every use. The ongoing number
  // is swapped in the base and the damage half is read as its own tier; a base it cannot place keeps the old reading.
  {
    const both = /^(.+?),?\s+and\s+ongoing\s+(\d+)\s+((?:[a-z]+\s+(?:and\s+)?){0,3}damage)\s*\(save ends\)\s*\.?$/i.exec(tier.text);
    const baseOngoing = both ? /\bongoing\s+(\d+)(?=\s+(?:[a-z]+\s+(?:and\s+)?){0,3}damage\b)/i.exec(base) : null;
    if (both && baseOngoing) {
      const swapped = `${base.slice(0, baseOngoing.index)}ongoing ${both[2]}${base.slice(baseOngoing.index + baseOngoing[0].length)}`;
      const read = applyLevelScaling(`${swapped} Level ${tier.n}: ${both[1].trim()}.`, lvl);
      // Placed, not replaced: the base's opening words and every later sentence are still there.
      const kept = norm(swapped).split(SPLIT_AFTER_DOT);
      if (read.startsWith(kept[0].slice(0, 12)) && kept.slice(1).every(x => read.includes(x))) return read;
    }
  }
  if (tierAmt) {
    const noun = tierAmt[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const amount = String.raw`(?:\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)(?:\s*\+\s*(?:your\s+)?(?:${ABILITY_ALT})\s+modifier)?`;
    // 0.8.330 (review fix — Dread Smite's "Level 7: 4 + Charisma modifier cold and necrotic damage."): an ONGOING amount
    // is not the damage a tier without the word "ongoing" restates; it had swapped the ongoing 5 for "4 + Charisma
    // modifier" and left the damage at 2 + Charisma. The base's "<noun> equal to …" below is that damage.
    const inBase = guarded(new RegExp(String.raw`\b${amount}\s+${noun}\b`, 'i'), NOT_AFTER_ONGOING);
    if (inBase.test(base)) return norm(base.replace(inBase, `${tierAmt[1]} ${tierAmt[2]}`));
    // The amount said after the noun: "<noun> equal to <whatever>" — the tier says the same thing in front,
    // so the phrase is rewritten and the rest of the sentence (and every other sentence) is left alone.
    const equalTo = new RegExp(String.raw`\b${noun}\s+equal to\s+[^.;]+?(?=\s*[.;]|$)`, 'i');
    if (equalTo.test(base)) return norm(base.replace(equalTo, `${tierAmt[1]} ${tierAmt[2]}`));
  }
  // 0.8.330 (Rune of Mending): a tier that is a whole sentence ADDING hit points to a base that only spends a surge —
  // "The target can spend a healing surge." / "Level 6: The target regains 1d6 additional hit points." Taken whole it
  // replaced the base, and from 6th level the runepriest's heal restored 1d6 without the surge. The addition joins the
  // surge's sentence, the way the printed "can spend a healing surge and regain 1d6 additional hit points" reads.
  const tierAdd = new RegExp(String.raw`^(?:the target|you|the ally|each ally|he or she|it)\s+regains?\s+((?:\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)(?:\s*\+\s*(?:your\s+)?(?:${ABILITY_ALT})\s+modifier)?)\s+additional hit points\s*\.?$`, 'i').exec(tier.text);
  if (tierAdd && !/\badditional hit points\b/i.test(base)) {
    const surge = /\bcan spend a healing surge\b/i;
    if (surge.test(base)) return norm(base.replace(surge, m => `${m} and regain ${tierAdd[1]} additional hit points`));
  }
  // 0.8.308: a tier that restates the base's whole amount with a flat bonus on the end — "Level 6: Healing
  // surge value + your Wisdom modifier + 2." beside "regains hit points equal to its healing surge value +
  // your Wisdom modifier" (Healing Infusion: Curative Admixture and its two siblings). Taken whole it
  // replaced the base and left a phrase with no verb, so the artificer's own heal restored NOTHING from 6th
  // level up. Append the bonus to the base's amount instead; the possessives differ between the two
  // spellings ("its" vs "your"), so they are compared with those words removed.
  const tierPlus = /^(.+?)\s*\+\s*(\d+)\s*\.?$/.exec(tier.text);
  if (tierPlus) {
    const bare = (x: string): string =>
      x.toLowerCase().replace(/\b(?:your|its|his or her|her|his|the)\s+/g, '').replace(/\s+/g, ' ').trim();
    const equal = /\bequal to\s+([^.;,]+)/i.exec(base);
    if (equal && bare(equal[1]) === bare(tierPlus[1])) {
      const at = (equal.index ?? 0) + equal[0].length;
      return norm(`${base.slice(0, at)} + ${tierPlus[2]}${base.slice(at)}`);
    }
  }
  // 0.8.330 (Word of Diminishment's Rune of Destruction): "Level 11: Vulnerable 4, but 7 against opportunity attacks." is
  // the two numbers of the base's "vulnerable 2 to all damage, but vulnerable 5 against opportunity attacks". Taken whole
  // it replaced the base, and from 11th level the rune compiled to a sentence with no subject and no clock.
  const tierVulnBut = /^vulnerable\s+(\d+),\s*but\s+(\d+)\s+against\s+opportunity\s+attacks\s*\.?$/i.exec(tier.text);
  if (tierVulnBut) {
    const inBase = /\bvulnerable\s+\d+(\s+to\s+all\s+damage),\s*but\s+vulnerable\s+\d+\s+against\s+opportunity\s+attacks\b/i;
    if (inBase.test(base)) return norm(base.replace(inBase, (_all, mid: string) => `vulnerable ${tierVulnBut[1]}${mid}, but vulnerable ${tierVulnBut[2]} against opportunity attacks`));
  }
  // GRIND w5 (damage.vulnerableResist): a tier that is ONLY a resistance said again — "Level 11: Resist 10."
  // (Stone's Resolve, Healing Infusion: Shielding Elixir, Elemental Shift, Steeled Against It), "Resist 10 cold."
  // (Path of Winter), "Resist 10 psychic." (My Mind Is My Own), "Resist 10 to all damage." (Stone's Endurance),
  // "Resist 6 + your Wisdom modifier." (Battle Resilience). The noun comes BEFORE the number, so the amount-only
  // rule above cannot see it and the tier had REPLACED the base — every one of those cards compiled, above level
  // 10, to a bare "Resist 10" with no subject, no type and no clock. Swap the number in the base instead.
  const tierRes = new RegExp(String.raw`^(resist(?:ance)?|vulnerab(?:le|ility))\s+(\d+)(\s*\+\s*(?:(?:one-?half|half|twice)\s+)?(?:your|its)\s+(?:${ABILITY_ALT})\s+modifier)?(?:\s+(?:to\s+)?(all|ongoing|${DAMAGE_TYPE_WORDS.join('|')})(?:\s+damage)?)?\s*\.?$`, 'i').exec(tier.text);
  if (tierRes) {
    const wantVuln = /^vulner/i.test(tierRes[1]);
    const type = tierRes[4]?.toLowerCase() ?? null;
    const inBase = new RegExp(String.raw`\b(resist(?:ance)?|vulnerab(?:le|ility))\b([^.;]{0,70}?)\b(\d+)\b`, 'gi');
    for (const m of base.matchAll(inBase)) {
      if (/^vulner/i.test(m[1]) !== wantVuln) continue;
      // A tier that names a type upgrades the resistance of THAT type ("Resist 10 cold" beside a card that
      // grants both cold and fire); a bare tier upgrades the first one of its kind.
      const window = base.slice(m.index ?? 0, (m.index ?? 0) + m[0].length + 16);
      if (type && type !== 'all' && !new RegExp(String.raw`\b${type}\b`, 'i').test(window)) continue;
      const at = (m.index ?? 0) + m[0].length - m[3].length;
      return norm(base.slice(0, at) + tierRes[2] + base.slice(at + m[3].length));
    }
  }
  // GRIND w5: a tier that restates BOTH halves of a card that grants one and inflicts the other — "Level 11: The
  // resistance and the vulnerability equal 10." (Life and Light), "The resistance and vulnerability increase to
  // 10." (Sarifal's Blessing).
  const tierBoth = /^the\s+resistance\s+and\s+(?:the\s+)?vulnerability\s+(?:equals?|increases?\s+to)\s+(\d+)\s*\.?$/i.exec(tier.text);
  if (tierBoth) {
    const inBase = new RegExp(String.raw`\b(resist(?:ance)?|vulnerab(?:le|ility))\b([^.;]{0,70}?)\b(\d+)\b`, 'gi');
    let out = '';
    let at = 0;
    for (const m of base.matchAll(inBase)) {
      const numAt = (m.index ?? 0) + m[0].length - m[3].length;
      out += base.slice(at, numAt) + tierBoth[1];
      at = numAt + m[3].length;
    }
    if (out) return norm(out + base.slice(at));
  }
  // 0.8.318 (round 3): the same restatement naming the resistance and the DAMAGE — "Level 11: The resistance and damage
  // increase to 10." (Black Flame Form). Taken whole it REPLACED the base, so from 11th level the form compiled to that
  // bare sentence: no form, no resistance, no retaliation. Each number the tier names is swapped in the base instead —
  // the resistance's, and the flat damage ("takes 5 fire and necrotic damage"); a named number the base does not have
  // leaves the tier as it was.
  const tierPair = /^the\s+(resistance|damage)\s+and\s+(?:the\s+)?(resistance|damage)\s+(?:equals?|equal|increases?\s+to|increase\s+to)\s+(\d+)\s*\.?$/i.exec(tier.text);
  if (tierPair && tierPair[1].toLowerCase() !== tierPair[2].toLowerCase()) {
    const TYPES = DAMAGE_TYPE_WORDS.join('|');
    const resistRe = /\b(resist(?:ance)?)\b([^.;]{0,70}?)\b(\d+)\b/gi;
    const damageRe = new RegExp(String.raw`\b(takes?|deals?)\s+(\d+)(\s+(?:(?:${TYPES})\s*(?:,\s*|\s+and\s+|\s+or\s+)?)*damage)\b`, 'gi');
    let out = base;
    const had = { resist: false, damage: false };
    out = out.replace(resistRe, (_all, noun: string, gap: string) => { had.resist = true; return `${noun}${gap}${tierPair[3]}`; });
    out = out.replace(damageRe, (_all, verb: string, _n: string, tail: string) => { had.damage = true; return `${verb} ${tierPair[3]}${tail}`; });
    if (had.resist && had.damage) return norm(out);
  }
  // 0.8.330 (lane pn-damage-interrupts — Elan Resilience: "Reduce the triggering attack's damage by your Intelligence
  // modifier. Level 11: 3 + Intelligence modifier."; Spelunker's Instincts: "Reduce the damage by 5 + one-half your
  // level. Level 21: 15 + one-half your level."): a tier that is ONLY an amount — a number, an ability modifier, a level
  // term or their sum, with no noun — restates the base's one amount ("by …", "equal to …"). Taken whole it replaced the
  // base, and from the tier's level on the card compiled to the bare phrase "3 + Intelligence modifier". A base with no
  // such amount, or more than one, keeps the old reading.
  {
    const AMT = String.raw`(?:\d+(?:\s*\+\s*(?:one-half your level|your level|(?:your\s+)?(?:${ABILITY_ALT})\s+modifier))?|(?:your\s+)?(?:${ABILITY_ALT})\s+modifier|one-half your level|your level)`;
    const bare = new RegExp(String.raw`^(${AMT})\s*\.?$`, 'i').exec(tier.text);
    if (bare) {
      const inBase = [...base.matchAll(new RegExp(String.raw`\b(?:by|equal to)\s+(?:an amount equal to\s+)?(${AMT})(?![\w+])`, 'gi'))];
      if (inBase.length === 1) {
        const m = inBase[0];
        const at = (m.index ?? 0) + m[0].length - m[1].length;
        const amount = bare[1].replace(new RegExp(String.raw`(^|\+\s*)(?!your\b)((?:${ABILITY_ALT})\s+modifier)`, 'i'), '$1your $2');
        return norm(`${base.slice(0, at)}${amount}${base.slice(at + m[1].length)}`);
      }
    }
  }
  return tier.text;
}

// ── Clause splitting ──────────────────────────────────────────────────────

/** A piece that is only the tail of a list ("Reflex, and Will", "and damage rolls", "or thunder"): it belongs to
 *  the clause before it, not to a clause of its own (S2a, `grammar.fragment`, 496 elements). */
const LIST_TAIL = new RegExp(
  String.raw`^(?:(?:the |a |an |your |its |all |to |of |on )?(?:AC|Fortitude|Reflex|Will|all defenses|defenses?|(?:melee |ranged |close |area |weapon |implement )?(?:attack|damage) rolls?|attacks?|saving throws?|(?:${SKILL_ALT})(?: checks?)?|(?:knowledge|skill|ability|monster knowledge) checks?|speed|initiative(?: checks?)?|${DAMAGE_TYPE_WORDS.join('|')}|hit points|checks?|damage|value|utility|\d+|(?:[A-Z][a-z]+-, )*[A-Z][a-z]+-based)(?:\s*(?:,|and|or)\s*)?)+\.?$`,
  'i');

/** GRIND w5 (damage.vulnerableResist): a list item that is a WHOLE resistance and nothing else — the "and resist 5
 *  thunder" of "You gain resist 5 cold, resist 5 fire, and resist 5 thunder" (Versatile Resistance), "and resist 15
 *  radiant" (Angelic Nature, Warding Flame). The type words are already list tails; a "resist N <type>" is not, so
 *  the last item of every such list had become a clause with no verb, no subject and no clock, and fell to a note. */
const RESIST_TAIL = new RegExp(
  String.raw`^(?:vulnerable|vulnerability|resist(?:ance)?)\s+\d+\s+(?:to\s+)?(?:all|ongoing|${DAMAGE_TYPE_WORDS.join('|')})(?:\s+damage)?\.?$`, 'i');

/** GRIND w15: the same list tail with the CLOCK OF THE WHOLE LIST behind it — "You gain resist 15 cold, resist 15
 *  fire, resist 15 lightning, and resist 15 thunder UNTIL THE END OF THE ENCOUNTER" (Primordial Boon). W5's tail
 *  ends at the type, so a trailing clock defeated it and the split fell through: the head kept three resistances
 *  and no clock (and so read none of them — the amount+type rule requires one) while the tail kept the clock and
 *  no verb. LIST_TAIL already has this shape at line 621 for "…, or thunder until the end of your next turn"; the
 *  resistance tail did not. */
const RESIST_TAIL_CLOCK = new RegExp(
  String.raw`^(?:vulnerable|vulnerability|resist(?:ance)?)\s+\d+\s+(?:to\s+)?(?:all|ongoing|${DAMAGE_TYPE_WORDS.join('|')})(?:\s+damage)?\s+(?:until|for the rest of|while|during)\b.*$`, 'i');

/** GRIND w13 (condition.invisibleHidden): the tail of a cover / concealment list, which "cover" and "concealment"
 *  are not list-tail words for above. "…ignores cover, superior cover, concealment, OR TOTAL CONCEALMENT" (Focused
 *  Sight) and "…ignore cover and concealment, BUT NOT SUPERIOR COVER OR TOTAL CONCEALMENT" (Far Sight) were split
 *  at the last joiner, so the head claimed less than the card grants and the tail became a note of its own — six
 *  elements lost their last list member and two their whole exclusion. The exclusion is a tail of the same list:
 *  it names members of it, and only the reader that holds the whole list can tell what it takes away. */
const COVER_TAIL = new RegExp(
  String.raw`^(?:not\s+)?(?:partial |superior |total )?(?:cover|concealment)(?:\s*(?:,|and|or)\s*(?:not\s+)?(?:partial |superior |total )?(?:cover|concealment))*\.?$`, 'i');

/** GRIND w15: the BULLET MARKER a printed list leaves at the head of a clause. The compendium's list items arrive
 *  as "\r? Resist 10 to all damage." (Living Iron) and "\r\t* You gain resist 5 to all damage." (Primordial Form) —
 *  the "?" is the bullet glyph the export mangled. It is punctuation, not a word, and it made every list item start
 *  with a token no reader knows, so the item was reported whole. The sentence splitter cuts on "." only, so a "?"
 *  can never be a real question mark HERE; the lookahead keeps it to a marker all the same. */
export const BULLET_HEAD = /^\s*(?:[*•·\u2022\u25aa\u25cf]|\?(?=\s*[A-Z+\d]))\s*/;

/** Keep the explicit recipient when a forced move and a condition share a verb.
 * Monster preprocessing separates these clauses; a bare "knocked prone" tail
 * otherwise loses the target. Restricted to positive, numeric movement prose.
 */
export function expandCoordinatedMoveConditions(text: string): string {
  const re = new RegExp(String.raw`\b(the target|each target|that creature|the enemy)\s+(is|are)\s+((?:pushed|pushes|pulled|slid)\s+(?:up to\s+)?\d+\s+squares?)\s*,?\s+and\s+(knocked prone|${CONDITION_ALT})(?=\s|[.(,;]|$)`, 'gi');
  return text.replace(re, (all, subject: string, verb: string, move: string, condition: string, offset: number) => {
    // Leave conditional, attributed and escape-bound variants for a later pass.
    // Expanding their tail would let the shared parser apply an unconditional
    // condition while reporting only the unsupported qualifier.
    const tail = text.slice(offset + all.length).split(/[.;!]/)[0];
    if (/\b(?:if|unless|except|only|by|while|when|saves ends|until escape)\b/i.test(tail)) return all;
    return `${subject} ${verb} ${move}, and ${subject} ${verb} ${condition}`;
  });
}

/**
 * pass69 finding 4: TWO riders joined by a bare "and" — "the target is slowed AND takes a -2 penalty to attack
 * rolls until the end of your next turn" (Thwarting Shot), "the target is immobilized and takes 5 fire damage
 * …", "the target is dazed and grants combat advantage …". The clause splitter cuts on ", and" and on ";" but
 * not on a bare "and", so the whole span reached ONE matcher: the penalty rule's `subjectBefore` walked back
 * past "is slowed" (there is no comma to stop at), took it for its own subject and `cover()`d it — marking the
 * condition "already spoken for" rather than "left over". The condition never compiled AND never reached
 * `notAutomated`: a fully "automated" verdict on half a Hit line.
 *
 * The condition half is restated as a clause of its own, with the subject repeated, in the ", and" form the
 * splitter already reads. The printed clock governs BOTH riders (4e: one duration phrase at the end of a
 * conjoined pair scopes the pair), so it is copied onto the condition unless the condition carries its own
 * "(save ends)". The same guard `expandCoordinatedMoveConditions` uses applies: a tail under a predicate the
 * grammar cannot read is left exactly as printed rather than half-applied.
 */
export function expandConjoinedRiders(text: string): string {
  // 0.8.331 review (fix-grammar-1003 — Condemning Action "each target you hit with that attack is immobilized and grants
  // combat advantage …", Pinning Action "targets hit by the attack are also immobilized and grant …"): the creatures an
  // attack hit are a subject too, and "are also" is the same verb; the condition half had been lost.
  const SUBJ = String.raw`(?:the target|(?:each|every|any|one) (?:target|enemy|creature) (?:that )?you hit(?: with (?:that|the|this) attack)?|targets? hit by (?:that|the|this) attack|each target|that creature|that enemy|the enemy|the creature|the ally|that ally|it|you)`;
  const COND = String.raw`(?:knocked prone|${CONDITION_ALT})`;
  const re = new RegExp(
    // The three joiners the corpus writes for the same pair: a bare "and" (Thwarting Shot), ", and" (which the
    // splitter already cut — but the condition half then lost the shared clock and was reported instead of
    // applied), and "and also".
    String.raw`\b(${SUBJ})\s+(is|are)\s+(?:also\s+)?(${COND}(?:\s+(?:and|or)\s+${COND})*)(\s*\(saved? ends[^)]*\))?\s*,?\s+and(?:\s+also)?\s+((?:takes?|gains?|suffers?|receives?|grants?)\s+[^.;]*)`,
    'gi');
  return text.replace(re, (all: string, subject: string, verb: string, conditions: string, ownClock: string | undefined, tail: string) => {
    if (/\b(?:if|unless|except|only|while|whenever|when)\b/i.test(tail)) return all;
    if (ownClock) return `${subject} ${verb} ${conditions}${ownClock}, and ${subject} ${tail}`;
    const dm = durationMatch(tail);
    const clock = dm && dm.e >= tail.trimEnd().length ? ` ${dm.text}` : '';
    return `${subject} ${verb} ${conditions}${clock}, and ${subject} ${tail}`;
  })
    // 0.8.331 review (fix-grammar-1003 — Superior Action: "you gain a +4 power bonus to the attack roll AND YOU regain hit
    // points equal to twice your Constitution modifier"): a bonus and a second rider with its own subject, joined by a bare
    // "and". One matcher took the span: the +4 was read as the heal's amount and the bonus was lost. Cut as ", and" — unless
    // a clock closes the sentence, which scopes both halves and is read joined ("… and you take a -2 penalty to AC until
    // the end of your next turn").
    .replace(/\b((?:you|the target|it) gains? an? [+-]?\d+ (?:[a-z]+ )?(?:bonus|penalty) to [^,.;]+?) and (you|the target|it) (?=(?:regain|regains|gain|gains|can|shift|shifts|move|moves|make|makes)\b)/gi,
      (all: string, first: string, subject: string, at: number, whole: string) => {
        const rest = whole.slice(at + all.length).split(SPLIT_AFTER_DOT_SEMI_ONE_SPACE)[0];
        return endsWithClock(rest) ? all : `${first}, and ${subject} `;
      });
}

/** Coverage batch 2: does the piece END with a clock the grammar reads (the head of a clock list)? */
function endsWithClock(piece: string): boolean {
  const t = piece.replace(/[\s.,;]+$/, '');
  const dm = durationMatch(t);
  return !!dm && dm.e >= t.length;
}

/** Coverage batch 2: is the text one clock and nothing else? */
function isWholeClock(text: string): boolean {
  const t = text.trim().replace(/[\s.,;]+$/, '');
  const dm = durationMatch(t);
  return !!dm && dm.s === 0 && dm.e >= t.length;
}

/** Sentences, then `;` and ", and " / ", or " joins inside each sentence. */
export function splitClauses(text: string): string[] {
  const out: string[] = [];
  // S8a: a semicolon INSIDE a parenthesis ("(first attack; main)" — Cruel Cage of Steel) is the annotation's, not a
  // clause break.
  for (const sentence of norm(expandConjoinedRiders(expandCoordinatedMoveConditions(text))).replace(/\(([^()]*?);\s*([^()]*?)\)/g, '($1, $2)').split(SPLIT_SENTENCES_NOT_ABBREVIATION)) {
    const pieces: string[] = [];
    for (const piece of sentence.split(/\s*;\s*|(?=,\s+(?:and|or|but)\s+)/i)) {
      const joiner = /^,\s+(?:and|or|but)\s+/i.exec(piece);
      const body = joiner ? piece.slice(joiner[0].length) : piece;
      // The tail of a list rides with its head: "+1 to Fortitude, Reflex, and Will" is one clause.
      // 0.8.317 (E1): so does a table's last row — "…: 15 (Medium or smaller), 20 (Large), 25 (Huge), or 30 (Gargantuan)".
      if (joiner && pieces.length > 0 && (LIST_TAIL.test(body.trim()) || RESIST_TAIL.test(body.trim()) || RESIST_TAIL_CLOCK.test(body.trim()) || COVER_TAIL.test(body.trim()) || /^\d+\s*\([^()]{2,40}\)[.!]?$/.test(body.trim()))) { pieces[pieces.length - 1] += `${joiner[0]}${body}`; continue; }
      // Coverage batch 2: ", or until <clock>" continues the clock LIST the piece before it ends with ("You become
      // invisible until the end of the encounter, until you move, or until you attack." — Shadow Cloak). Cut off, it was
      // a clause of its own that RETIMED the effect to its one event, and the list's other clocks were lost.
      if (joiner && pieces.length > 0 && /^,\s+(?:or|and)\s+$/i.test(joiner[0]) && endsWithClock(pieces[pieces.length - 1]) && isWholeClock(body)) { pieces[pieces.length - 1] += `${joiner[0]}${body}`; continue; }
      // 0.8.331 (tkcI0L0puFQabJEx7g7t — Unbalancing Attack: "If the target provokes an opportunity attack from
      // you before the start of your next turn, you gain a bonus …, and you knock the target prone ON A HIT"): a rider
      // that says "on a hit" / "on a miss" inside a sentence led by "If …," is about the attack the condition names, not
      // the one in flight. Cut off at the ", and" it was a clause of its own and knocked every target of the card prone.
      if (joiner && pieces.length > 0 && /^if\b/i.test(pieces[0]) && /\bon a (?:hit|miss)\s*[.!]?$/i.test(body.trim())) { pieces[pieces.length - 1] += `${joiner[0]}${body}`; continue; }
      // 0.8.348 D-RUNS (Instant Planning: "every target gains your choice of A, B, or C"): the list after
      // "your choice of" is ONE clause, the options of one pick (`readChoiceOf`). Split, its first two items were read as
      // one noted fragment and the last as another, and nothing was applied.
      if (joiner && pieces.length > 0 && /\byour choice of\b/i.test(pieces[pieces.length - 1]) && /^(?:an?|\+?\d+|resist)\s/i.test(body.trim())) { pieces[pieces.length - 1] += `${joiner[0]}${body}`; continue; }
      if (joiner && pieces.length > 0) {
        // "…, and Will and a +2 bonus to Religion checks" / "…, or thunder until the end of your next turn": the
        // list's last word rides with its head, the rest is a clause of its own (or the clock of the whole).
        const split = /^(\S+(?: checks?| rolls?| defenses?| throws?)?)\s+((?:and|or)\s+(?:a|an|the|you|your|it|its|he|she|they|gain|take)\b.*|(?:until|before|for the rest of)\b.*)$/i.exec(body.trim());
        if (split && LIST_TAIL.test(split[1])) {
          if (/^(?:until|before|for the rest of)\b/i.test(split[2])) { pieces[pieces.length - 1] += `${joiner[0]}${body}`; continue; }
          pieces[pieces.length - 1] += `${joiner[0]}${split[1]}`;
          pieces.push(split[2].replace(/^(?:and|or)\s+/i, ''));
          continue;
        }
      }
      pieces.push(body);
    }
    for (const piece of pieces) {
      const c = piece.replace(BULLET_HEAD, '').replace(/^[\s,.;]+|[\s,.;]+$/g, '').trim();
      if (c) out.push(c);
    }
  }
  return out;
}

// ── The clause grammar ────────────────────────────────────────────────────

interface Span { s: number; e: number }

/** 0.8.308: comma-delimited ASIDES that sit between a subject and its verb and name no subject of their own —
 *  "Each enemy in the blast, OTHER THAN THE TARGET, takes …" (Howl of Fury and its seven siblings), "each
 *  creature in the burst, INCLUDING THE TARGET, …". `subjectBefore` steps over them. */
const SUBJECT_ASIDE = /^(?:other than the (?:primary )?target|including the target|but not the target|that you can see|if any)$/i;

/** Clauses that mean "nothing to apply here" — the caller handles them. */
const NOOP_CLAUSE = new RegExp(
  '^(?:half damage(?: per attack| per target)?|automatic hit|no damage|no ongoing damage'
  + '|no push|no pull|no slide|no (?:forced )?movement|no secondary attack|miss|hit|effect|per attack|per target|against the same target'
  + '|as a free action|as an? immediate (?:interrupt|reaction)|as an opportunity action'
  // S6 (condition.endOrTransfer): the save's own outcome restated ("If successful, the effect ends.", "On a save,
  // the effect ends.", "A second save ends the effect.").
  + '|(?:if (?:successful|the save succeeds|it succeeds|it saves|the target saves|you save),? )?the effect ends|on a (?:successful )?save,? the effect ends|a second save ends the effect|the effect ends if (?:you|it|the target) saves?'
  // S6 (stance.entry): a stance can always be ended by its owner as a free action (the EndEffect command).
  + '|(?:you (?:can|may) )?end (?:this|the|your) (?:stance|rage|aspect|form) as a free action(?: on your turn)?'
  // S5 (attack.secondaryProse): a secondary attack is a free use that never provokes; the sentence restates it.
  + '|the (?:secondary|tertiary) attack (?:does not|doesn\'t) provoke (?:an )?opportunity attacks?'
  // S5 (attack.basicAttackWrap): the card's own flag ("in place of a melee basic attack"), read by the compiler.
  + '|(?:you can |you may )?(?:make|use) (?:the following|this) attack in place of a (?:melee|ranged) basic attack'
  // Tails a list split leaves behind ("resist 5 to acid, cold, or thunder").
  + `|${DAMAGE_TYPE_WORDS.join('|')}|then|before and|and|or|defense|defenses`
  + '|or [a-z]+ modifier'
  // S8a (the long tail): a bare connective the splitter left standing ("Instead", "Additionally", "Otherwise"); a
  // thrown weapon that "returns to your hand" (Falcon's Mark, Whirling Blade — the engine never lets a thrown weapon
  // leave the hand, so the sentence applies nothing); a Miss line's "the target is not slowed" (Checking Jab).
  + '|instead|additionally|alternatively|otherwise|however|likewise|in addition|also|half damage and'
  // S8a: a Miss line's "Half damage, no ongoing damage" (Hunter's Bear Trap) — both halves are the compiler's.
  + '|half damage,? (?:and )?no (?:ongoing(?: \\d+)?(?: [a-z]+)? damage|secondary attack|other effects?|effect|push|pull|slide)'
  // S8a (the rows stage's finding): a Miss line's "no ongoing 5 damage" / "no penalty to defenses" / "no temporary hit
  // points" / "no extra damage" (Marked Beating, Stolen Vitality, Submission of the Earth; ~47 lines) restates that
  // a packet did not land, as "the target is not slowed" does for a condition.
  + '|(?:and |but )?(?:(?:the target|it|you|the enemy) (?:takes?|gains?|suffers?|regains?) )?no (?:ongoing(?: \\d+)?(?: [a-z]+)? damage|(?:extra |additional )?(?:[a-z]+ )?damage|penalty to [a-z ]+|bonus to [a-z ]+|temporary hit points|hit points|healing|forced movement|conditions?|other effects?|effects?)'
  // S8a: a weapon return with its own timing ("Your weapon returns to your hand after you make that attack" — Winged
  // Weapon; "after the attacks are resolved" — Hammer Throw) is the same no-op.
  + "|(?:the |your |that )?[a-z' -]{0,30}?(?:weapon|blade|axe|hammer|spear|javelin|dagger|shuriken|it) (?:then |also )?(?:returns?|flies back|comes back) to your hand(?: (?:after|once|when) [a-z' ]{3,40})?"
  + "|(?:the |your |that )?[a-z' -]{0,30}?(?:weapon|blade|axe|hammer|spear|javelin|dagger|shuriken|it) (?:then )?(?:returns?|flies back|comes back) to your hand(?: after the attack| at the end of your turn| after this attack)?"
  + `|(?:the target|it|you|that creature|the creature|the enemy) (?:is|are) (?:not|neither) (?:pushed|pulled|slid|moved|teleported|knocked prone|marked|${CONDITION_ALT})(?: (?:or|nor|and) (?:pushed|pulled|slid|moved|knocked prone|marked|${CONDITION_ALT}))*`
  // A hand/mode annotation on its own ("1[W] damage (off-hand weapon).").
  + '|\\((?:main|off-?hand|primary|thrown|each|either|melee|ranged)[- ]?(?:weapon|hand)?\\))$',
  'i');

/** Whole clauses that describe the timing or the choice the two-stage roll
 *  reveal now implements (S1): "use the second result, even if it's lower",
 *  "you can declare the bonus after the DM has told you the damage total".
 *  They apply nothing and are not gaps. */
const TIMING_NOOP: RegExp[] = [
  /^(?:(?:and|but|then) )?(?:(?:you|the attacker|the target|the enemy|that enemy|the ally|it) )?(?:must |can |should )?(?:use|uses|take|takes|keep|keeps) (?:the |that |either |only the )?(?:second|new|either|better|higher|lower|worse)?\s*(?:roll|result|die roll)(?:,? even if (?:it'?s|it is|the result is|that result is) (?:lower|worse))?$/i,
  /^(?:(?:and|but|then) )?(?:uses?|takes?|keeps?) (?:the |that )?(?:second|new) (?:roll|result)(?:,? even if (?:it'?s|it is|the result is) (?:lower|worse))?$/i,
  /^even if (?:it'?s|it is|the (?:new |second )?result is) (?:lower|worse)$/i,
  /^this reroll does not alter the damage for other targets(?: hit by an area or close attack)?$/i,
  /^you (?:must )?decide whether to (?:make the reroll|reroll) before the (?:dm|dungeon master) announces the result$/i,
  /^you can (?:declare|use|apply|activate) (?:the bonus|this power|the power|it) after the (?:dm|dungeon master) (?:has )?(?:already )?(?:told|tells) you (?:the |whether )?(?:damage total|attack (?:die )?total|result|the attack hits)$/i,
  /^you can (?:declare|use|apply) (?:the bonus|this power|the power|it) after (?:you know|learning|seeing) (?:whether the attack hits|the result|the roll)$/i,
  /^you can use this power after (?:the )?damage (?:is|has been) rolled$/i,
];

/** Is this whole sentence one of the roll reveal's timing rules ("You must use the second result.")? */
export function isTimingNoop(text: string | null | undefined): boolean {
  const bare = norm(text ?? '').replace(/[.,;]+$/, '').trim();
  return !!bare && TIMING_NOOP.some(re => re.test(bare));
}

/** Phrases that qualify an effect without changing it — covered so the
 *  residue check does not report them ("Before the attack, you shift 1"). */
const QUALIFIER_RES: RegExp[] = [
  // S8b (the long tail: items): an item power's bonus "with this weapon" / "with this implement" (Weapon of Accuracy,
  // Weapon of Speed, the ki foci) — the item's own power rides the item the seat wields; the words name no
  // restriction the engine has to check beyond the wield the stamp already settled.
  /\bwith (?:this|the) (?:weapon|implement|item|armor|shield|orb|staff|wand|rod|totem|tome|holy symbol|ki focus)\b/gi,
  // S1: the roll reveal's own rule riding a reroll clause ("…and use the second roll, even if it is lower").
  /\b(?:(?:and|but|then)\s+)?(?:must\s+|can\s+)?(?:use|uses|take|takes|keep|keeps)\s+(?:the\s+|that\s+|either\s+)?(?:result of the\s+)?(?:second|new|either|better|higher|lower|worse)?\s*(?:roll|result)(?:\s*,?\s*even if (?:it'?s|it is|the result is|that result is) (?:lower|worse))?/gi,
  /\b(?:just\s+)?(?:before|after)(?:\s+or\s+after)?\s+(?:you\s+(?:make|use)\s+)?(?:the|this|that|your)\s+attack\b/gi,
  /\bas\s+(?:a\s+free\s+action|an?\s+immediate\s+(?:interrupt|reaction)|an\s+opportunity\s+action|a\s+(?:minor|move|standard)\s+action)\b/gi,
  /\b(?:as\s+)?part\s+of\s+(?:this|the)\s+(?:power|attack|movement|move)\b/gi,
  /\bwith(?:out)?\s+provoking\s+(?:an\s+)?opportunity\s+attacks?\b/gi,
  /\byou\s+(?:do|does)\s+not\s+provoke\s+(?:an\s+)?opportunity\s+attacks?[^.;]{0,40}/gi,
  /\bthis\s+(?:movement|move|attack|shift)\s+does\s+not\s+provoke\s+(?:an\s+)?opportunity\s+attacks?/gi,
  /\bthat\s+a\s+save\s+can\s+end\b/gi,
  /\byou\s+can\s+see\b/gi,
  // S8a (the long tail): connectives that join a clause to the one before it and carry no rule of their own —
  // "Instead, the target regains hit points as if…" (Death Ward), "it becomes stunned instead (save ends)"
  // (Horrifying Truth), "Additionally, …", "Otherwise, …"; "instead of" keeps its meaning and is left alone.
  /^(?:instead|additionally|alternatively|otherwise|however|likewise|in turn|then|also|finally),?\s+/gi,
  /\binstead\b(?!\s+of\b)/gi,
  // S8a: which swing the damage comes from ("takes 1d12 extra necrotic damage from the attack" — Essence of Death,
  // "from the triggering attack" — Freezing Blast) and whose roll a bonus rides ("the next Diplomacy check you
  // make" — Words of Friendship, "the next attack roll he or she makes" — Harmony of Erathis): the object is named.
  /\bfrom (?:the|this|that) (?:triggering )?attack\b/gi,
  guarded(/(?:that\s+|which\s+)?(?:you|he or she|it|they|the target|the ally|that ally)\s+(?:makes?|uses?)\b/gi, behind(/\b(?:check|checks|attack|attacks|roll|rolls|throw|throws)\s$/i, 9)),
  /\bto (?:the|that|this|its|his or her) saving throw\b/gi,
  // S8a (move.shiftBeforeAfter): "Before and after the attack, you can shift 1 square" (Subtle Cut) — the timing is
  // read by `stampMoves` (two shifts); the words are qualifiers.
  /\bbefore\s+and\s+after\s+(?:you\s+)?(?:attack|the\s+attack|this\s+attack|that\s+attack)\b/gi,
  // S8a: a Miss line's "Half damage, you push the target 1 square" (Cascading Catapult Slam) — the half is the
  // compiler's (`missIsHalf`), the rest of the line is the clause.
  /^half damage,?\s+(?=and\b|(?:you|the|it|each|one|ongoing)\b)/gi,
  // S8a: the hand and the swing a damage expression belongs to ("2[W] + Strength modifier damage (first attack, main),
  // … (second attack, off-hand)" — Cruel Cage of Steel) is the card's own annotation.
  /\((?:first|second|third|fourth|last|each) attack(?:,\s*(?:main|off-?hand|primary|secondary)(?:\s+(?:weapon|hand))?)?\)/gi,
  // S5 (move.shiftBeforeAfter / move.forcedSpecial / attack.multiHit): WHEN a move rides its attack — the timing is
  // read by `timingIn` and stamped on the move; the words themselves are qualifiers.
  /\b(?:either\s+)?before\s+or\s+after\s+(?:you\s+)?(?:attack|resolve\s+the\s+attack|the\s+attack|this\s+attack|the\s+extra\s+action|that\s+action|the\s+action)\b/gi,
  /\b(?:either\s+)?(?:before|after)\s+(?:the|that|this)\s+(?:extra\s+)?action\b/gi,
  /\bat\s+the\s+end\s+of\s+the\s+(?:push|pull|slide|forced\s+movement|movement)\b/gi,
  // W3: "…adjacent to you at the end of the teleport" (Ride the Spirit) — the clause is applied after the
  // teleport it follows, so the moment the phrase names is the moment the set is already taken.
  /\bat\s+the\s+end\s+of\s+the\s+(?:teleport|teleportation|shift|charge|jump)\b/gi,
  /\b(?:after|before)\s+the\s+(?:push|pull|slide)\b/gi,
  // 0.8.353 (T-FIGHTER15, Storm of Blows: "After the final attack, you can shift 1 square") — the shift is printed after the
  // last repeat, which is where the Effect line makes it.
  /\bafter\s+(?:making\s+)?the\s+(?:last|final)\s+attack\b/gi,
  /\bafter\s+each\s+attack(?:\s+roll)?\b|\bbefore\s+each\s+attack\b|\bafter\s+the\s+first\s+attack(?:\s+and\s+after\s+the\s+second\s+attack)?\b/gi,
  /\bafter\s+you\s+(?:make|resolve)\s+(?:the|this)\s+attack\b|\bbefore\s+you\s+(?:make|resolve)\s+(?:the|this)\s+attack\b/gi,
  /\b(?:before|after)\s+you\s+attack\b|\b(?:before|after)\s+making\s+(?:the|this)\s+attack\b|\bafter\s+the\s+first\s+or\s+the\s+second\s+attack\b/gi,
  // S5 (attack.targetingRule): "each enemy in the blast OTHER THAN THE TARGET" — the exclusion is set on the effect.
  /\bother\s+than\s+the\s+(?:primary\s+)?target\b/gi,
  // S5 (move.noProvoke): the scope of a no-provoke sentence ("for this movement", "during the jump").
  /\b(?:for|during)\s+(?:this|that|the)\s+(?:movement|move|jump|shift|teleport)\b/gi,
  /\bfor\s+leaving\s+a\s+square\s+at\s+the\s+start\s+of\s+this\s+movement\b/gi,
  /\bthan\s+you\s+were\s+when\s+you\s+began\s+the\s+shift\b/gi,
  /\band\s+land\s+in\b/gi,
  // S2b: the timing tails of the feature vocabulary's bodies ("teleport 10 squares before taking the action",
  // "shift 1 square as a free action at the end of the forced movement", "after the attack is resolved").
  /\b(?:before|after)\s+(?:taking|you\s+take)\s+(?:the|that|this)\s+(?:extra\s+)?action\b/gi,
  /\bat\s+the\s+end\s+of\s+the\s+forced\s+movement\b/gi,
  /\bafter\s+the\s+(?:attack|triggering\s+attack)\s+is\s+resolved\b/gi,
  // S3: scopes that name no restriction the engine has to check — "a +2 bonus to all defenses AGAINST
  // ALL ATTACKS", "roll d12s instead of d6s FOR THAT DAMAGE", "regain your second wind IF YOU HAVE
  // ALREADY USED IT during this encounter" (the engine only offers it when it has been spent).
  /\bagainst all attacks\b/gi,
  /\bfor (?:that|this) damage\b/gi,
  /\bif (?:you|he or she|they|it) (?:have|has) already used it (?:during|in) this encounter\b/gi,
  // Which hand the compendium means ("1[W] damage (off-hand weapon)").
  /\((?:main|off-?hand|primary|thrown|each|either|melee|ranged)[- ]?(?:weapon|hand)?\)/gi,
  /\(see (?:below|text|above)\)/gi,
  // S4 (resource.usage): the window a refund or a regain names — the engine only ever gives back a use of a
  // power that was actually spent, so "an encounter power YOU HAVE USED DURING THIS ENCOUNTER" restricts
  // nothing ("that you have expended", "you have already used", "you have used today").
  guarded(/(?:that\s+)?you\s+have\s+(?:already\s+)?(?:used|expended|spent)(?:\s+(?:during\s+this\s+encounter|this\s+encounter|today|during\s+the\s+encounter))?/gi, behind(/\b(?:power|powers|attack|attacks)\s$/i, 9)),
  // S4 (resource.actionEconomy): WHEN the granted action must be spent. The engine hands out an action for
  // the turn it belongs to and it lapses with that turn either way.
  /\bthat\s+you\s+must\s+(?:use|spend)\s+before\s+the\s+end\s+of\s+(?:your|this|the)\s+(?:next\s+)?turn/gi,
  /\bwhich\s+you\s+must\s+use\s+before\s+the\s+end\s+of\s+(?:your|this|the)\s+(?:next\s+)?turn/gi,
];

/** S4 (resource.usage): the power sources the compendium prints as keywords — "one martial encounter attack
 *  power", "one arcane power you have already used". They filter by keyword, not by class. */
const POWER_SOURCE_WORDS = ['arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'elemental', 'ki'];

/**
 * S4 (resource.pactBoon): sentences that RESTATE a designation rule the engine already enforces (§3.13 and
 * the Session A note: the quarry and curse dice are built in, one designation at a time, the minor action
 * that places it, the clock that ends with the encounter or with the enemy). They apply nothing new, so
 * they are accounted rather than reported. Every pattern is keyed on a designation noun plus one of those
 * built-in rules — the phrase family, never a card.
 */
const DESIGNATION_RULE_NOOP: RegExp[] = [
  // How the designation is placed — the engine's own Designate command.
  /^(?:once per (?:turn|round)[a-z, ]*)?(?:as a minor action,? )?you can place (?:a|your) [a-z' ]*curse on (?:the|an?|a different) (?:enemy|creature|target)\b.*$/i,
  /^you can place (?:a|your) [a-z' ]*curse on multiple targets\b.*$/i,
  /^(?:and )?each curse requires the use of a minor action$/i,
  /^you can'?t place (?:a|your) [a-z' ]*curse on a creature that is already affected\b.*$/i,
  /^you can (?:designate|have|curse) (?:only )?one (?:enemy|creature|target)[a-z' ]* at a time$/i,
  // Its clock — the encounter, the enemy going down, or a new designation.
  /^(?:the |a |an )?[a-z' ]*(?:quarry|curse|oath|shroud)(?: effect)? remains?(?: in effect| active)? until\b.*$/i,
  /^until you designate a different (?:target|enemy|creature)[a-z' ]*$/i,
  // The extra damage, its once-a-turn limit and the choice of which attack carries it — all built in.
  /^(?:a|an|the) (?:cursed|quarried) (?:enemy|creature|target) is more vulnerable to your attacks$/i,
  /^if you hit a (?:cursed|quarried) (?:enemy|creature|target)(?: with an attack)?,? you deal extra damage$/i,
  /^once per (?:round|turn), when you hit your (?:quarry|cursed enemy|curse)\b.*extra damage\b.*$/i,
  /^you (?:can )?decide (?:whether|which)\b.*extra damage\b.*$/i,
  /^you can deal (?:this )?extra damage only once per (?:turn|round)$/i,
  /^if you have dealt [a-z' ]*damage since the start of your turn, you cannot deal it again\b.*$/i,
  /^if you can make multiple attacks in a round\b.*extra damage\b.*$/i,
  /^as you advance in level, your extra damage increases$/i,
];

/** "if the target is bloodied" → a Predicate, or null when the grammar
 *  cannot express the condition (the clause is then reported as written). */
export function predicateFrom(phrase: string | null | undefined): Predicate | null {
  const s = norm(phrase ?? '').toLowerCase().replace(/^(?:if|when|while)\s+/, '');
  if (!s) return null;
  // 0.8.351 (O-WEAPONS — Symbol of Divine Reach: "+1d10 damage instead of +1d6 with ranged and area attacks"): two attack
  // kinds joined by "and"/"or" name an attack of either kind; read whole, before the conjunction splits it in two halves.
  {
    const two = /^(?:with |on |for |using )?(?:a |an |any |your |all )?(melee|ranged|close|area) (?:and|or) (melee|ranged|close|area) attacks?$/.exec(s);
    if (two) return { kind: 'attackType', any: [...new Set([two[1], two[2]])] as AttackKind[] };
  }
  // 0.8.351 (O-GRAMMAR-B item 6): "If you've reached at least one milestone today" (Ring of Dimensional Escape).
  { const ms = milestonePredicate(s); if (ms) return ms; }
  // Coverage batch 1 (the states a turn boundary checks): "no bloodied allies are within 5 squares of you" (Rallying
  // Lure), "any creatures are within 2 squares of it" (Echoing Threat), "no enemies are adjacent to it" (Sparking
  // Wounds), "you are conscious" (Vanguard Defense). "It" is the power's target, as everywhere on a power's lines.
  {
    const near = /^(no|any|an?|one or more|at least one) (bloodied )?(all(?:y|ies)|enem(?:y|ies)|creatures?) (?:is|are) (?:within (\d+) squares? of|adjacent to) (you|it|the target)$/.exec(s);
    if (near) {
      const none = near[1] === 'no';
      const squares = near[4] ? parseInt(near[4], 10) : 1;
      const side = /^all/.test(near[3]) ? 'ally' : /^enem/.test(near[3]) ? 'enemy' : 'creature';
      let p: Predicate | null = null;
      if (near[5] === 'you') p = side === 'ally' ? { kind: 'ally.within', squares, ...(near[2] ? { bloodied: true } : {}) } : null;
      else if (!near[2]) p = { kind: 'target.near', side, squares };
      if (p) return none ? { kind: 'not', p } : p;
      return null;
    }
    if (/^you are (?:still )?conscious$/.test(s)) return { kind: 'not', p: { kind: 'self.has', condition: 'unconscious' } };
    // 0.8.330 (Conflicted Emotions): the same state said from the target's side — "(if it ends its next turn) adjacent to
    // one of its allies" (one of the user's enemies other than it) / "adjacent to any creature" (anyone else, the user too).
    const beside = /^(?:the target|it) is (?:adjacent to|within (\d+) squares? of) (one (?:or more )?of its allies|any (?:other )?creatures?|another creature|an?(?:other)? creature)$/.exec(s);
    if (beside) return { kind: 'target.near', side: /its allies/.test(beside[2]) ? 'enemy' : 'creature', squares: beside[1] ? parseInt(beside[1], 10) : 1 };
  }
  // 0.8.330 (Open the Gate of Battle, real-play telemetry): "it was at full hit points when you hit it with this attack"
  // — the target's hit points as they stood before this hit (the engine judges it against them). Its 1d10 had rolled
  // on every hit, with the condition reported beside it.
  if (/^(?:it|the target|that creature|the creature) (?:is|was) at (?:full|maximum|its maximum) hit points(?: when you hit it(?: with this (?:attack|power))?)?$/.test(s)) return { kind: 'target.atFullHp' };
  // 0.8.290 (Chaos Bolt's Wild Magic line): "you rolled an even number for the primary attack roll".
  const parity = /^(?:you )?rolled an (even|odd) number (?:for|on|with) (?:the |your |this )?(?:primary |secondary |tertiary )?attack roll$/.exec(s);
  if (parity) return { kind: 'rollParity', parity: parity[1] as 'even' | 'odd' };
  // 0.8.330 (Dancing Cobra — 4 real-play uses since 0.8.321): "the target has made an opportunity attack against you during
  // this turn" — the monk's movement technique provokes, and the attack after it hits harder. The one corpus card.
  if (/^(?:the target|it) has (?:made|taken) an opportunity attack against you (?:during )?this turn$/.test(s)) return { kind: 'target.oaAgainstMeThisTurn' };
  // 0.8.309 (Vault the Fallen): "you target two creatures" — a card whose Target line offers a RANGE ("One or two
  // creatures") gates a rider on taking the top of it. The count is the whole predicate; the noun is whatever the
  // Target line already named, so it is not re-read here.
  // "hit two targets" is NOT this predicate — that counts HITS across the target list, which nothing here
  // tallies, so it stays reported rather than being granted on the strength of having aimed at two.
  const count = /^(?:you )?(?:target|targeted|attack)\s+(only\s+)?(\d+|one|two|three|four|five)\s+(?:creatures?|enemies|enemy|targets?|allies|ally)(?:\s+with this power)?$/.exec(s);
  if (count) {
    const n = SQUARE_WORDS[count[2]] ?? parseInt(count[2], 10);
    // "If you attack ONLY one creature with this power" is the bottom of the range, not the top (Rune of the
    // Ember of Wrath prints both halves).
    if (n >= 1) return count[1] ? { kind: 'self.targetCount', min: n, max: n } : { kind: 'self.targetCount', min: n };
  }
  // 0.8.330 (Corrosive Mist's "…or 3d8 + Intelligence modifier acid damage if there is only one target", Resourceful
  // Trick's "if you attacked two targets"): the same count in the other two spellings the damage alternates print.
  const countB = /^(?:there (?:is|are) only (one|two|three) targets?|you attacked (only )?(one|two|three) (?:creatures?|targets?|enemies))$/.exec(s);
  if (countB) {
    const n = SQUARE_WORDS[countB[1] ?? countB[3]] ?? 0;
    if (n >= 1) return countB[1] || countB[2] ? { kind: 'self.targetCount', min: n, max: n } : { kind: 'self.targetCount', min: n };
  }
  // A state predicate must consume its qualifier. Preserve shared-subject
  // OR/AND choices; never reduce "bloodied or prone" to just bloodied, or
  // "restrained by this power" to restrained by any source.
  const stateHead=/^(you|the target|it|the creature|the enemy) (are|is|aren't|isn't) (.+)$/.exec(s);
  if(stateHead){
    const subject=stateHead[1],body=stateHead[3];
    if(/\s+or\s+/.test(body) && !/\bor (?:smaller|larger)$/.test(body)){
      const branches=body.split(/\s+or\s+/).map(part=>predicateFrom(/^(?:you|the target|it|the creature|the enemy) (?:are|is|aren't|isn't) /.test(part)?part:`${subject} ${stateHead[2]} ${part}`));
      return branches.every(Boolean)?{kind:'or',any:branches as Predicate[]}:null;
    }
    if(!/\s+and\s+/.test(body)){
      const atom=new RegExp(String.raw`^(not )?(bloodied|${CONDITION_ALT})$`).exec(body);
      if(atom){
        const positive:Predicate=atom[2]==='bloodied'?{kind:subject==='you'?'self.bloodied':'target.isBloodied'}:{kind:subject==='you'?'self.has':'target.has',condition:CONDITION_WORDS[atom[2]]};
        return !!atom[1]!==/n't$/.test(stateHead[2])?{kind:'not',p:positive}:positive;
      }
      // 0.8.330 (Breath of Chaos): "IF the target is marked BY YOU" names the mark's source — the user's own mark
      // (`target.markedByMe`), the one source-qualified state that has a predicate of its own. Only the "if" spelling:
      // "WHILE the target is marked by you, you can make a basic attack … each time it makes an attack" (Vicious
      // Guardian) is a standing rule over later events, which an immediate conditional would have swung at once.
      const mine=/^(not )?(?:currently )?marked by you$/.exec(body);
      if(mine&&subject!=='you'){
        if(/^\s*while\b/i.test(phrase??''))return null;
        const p:Predicate={kind:'target.markedByMe'};return !!mine[1]!==/n't$/.test(stateHead[2])?{kind:'not',p}:p;
      }
      if(new RegExp(String.raw`^(?:not )?(?:bloodied|${CONDITION_ALT})\b`).test(body))return null;
    }
  }
  // Past state and source-qualified state need history/source identity, not
  // an unrelated current condition with the same name.
  if(new RegExp(String.raw`^(?:the target|it|the creature|the enemy) (?:was|were) (?:${CONDITION_ALT})\b`).test(s))return null;
  // S6: "while you are bloodied and in beast form" (Bear Up) — two states joined; both must read or the phrase
  // is not expressible (never half of it).
  if (/\s+and\s+/.test(s) && !/\battacks? hit\b|\bor\b/.test(s)) {
    const j = /^(.{4,60}?)\s+and\s+(.{2,60})$/.exec(s);
    if (j) {
      const a = predicateFrom(j[1]);
      const subject = /^(?:the target|it)\b/.test(j[1]) ? 'the target is' : 'you are';
      const b = predicateFrom(/^(?:you are |you're |the target is |it is |you have |the target has )/.test(j[2]) ? j[2] : `${subject} ${j[2]}`);
      if (a && b) return { kind: 'and', all: [a, b] };
    }
    // Never discard an unknown half and fall through to a weaker predicate.
    return null;
  }
  // S5 (attack.multiHit): how the swings of this use went — "if both attacks hit (the same target)", "if one
  // attack hits", "if at least one attack roll hits", "if the first attack roll hits", "if two attacks hit",
  // "if all three attacks hit", "if both attacks miss".
  {
    const h = s.replace(/\s+(?:the same target|the same creature|the target)$/, '');
    if (/^(?:both|each of the|both of the) attacks?(?: rolls?)? hit$/.test(h)) return { kind: 'attackHits', count: 'both' };
    if (/^(?:all|each) (?:(?:three|four|of the|of your) )?attacks?(?: rolls?)? hit$/.test(h)) return { kind: 'attackHits', count: 'all' };
    if (/^(?:one|at least one|any|either) attacks?(?: rolls?)? hits?$/.test(h)) return { kind: 'attackHits', count: 'atLeastOne' };
    // 0.8.308 (Whirling Step, tracker vDb5q5zQ0LgmCvES5Exh): the SINGLE swing, past tense — "If
    // THE ATTACK HIT, you deal 1[W] damage (off-hand weapon) to …". Every spelling above counts the swings of a
    // multi-attack card; a card with one swing says it this way and had no predicate at all, so the whole rider
    // was dropped and reported. One hit on the one target is `atLeastOne`.
    if (/^(?:the|this|that|your) attacks? (?:rolls? )?(?:hit|hits)$/.test(h)) return { kind: 'attackHits', count: 'atLeastOne' };
    if (/^the first attack(?: roll)? hits$/.test(h)) return { kind: 'attackHits', count: 'first' };
    if (/^the second attack(?: roll)? hits$/.test(h)) return { kind: 'attackHits', count: 'second' };
    const n = /^(two|three|four) attacks(?: rolls?)? hit$/.exec(h);
    if (n) return { kind: 'attackHits', count: SQUARE_WORDS[n[1]] };
    if (/^(?:both|all|all of the|both of the) attacks? miss$|^neither attack hits$/.test(h)) return { kind: 'attackHits', count: 'none' };
    // S8a: the same tally said of the hits — "if you hit at least one target" (Guardian Eagle Flock, Crescendo
    // Sword), "if you hit the target two or more times" (Brutal Barrage), "if you hit the target twice"; a target
    // "hit once / twice / three times" (Cruel Cage of Steel) is the cumulative threshold the engine already keeps
    // (`onTarget >= count`).
    if (/^you hit (?:at least one|one or more|any) (?:target|creature|enemy)s?$/.test(s)) return { kind: 'attackHits', count: 'atLeastOne' };
    {
      const n = /^(?:you hit (?:the target|it|the same target) |(?:the target|it|a target|the same target) is hit )(?:at least )?(once|twice|three times|four times|(?:two|three|four) or more times|\d+ or more times|\d+ times)$/.exec(s);
      if (n) {
        const word = n[1];
        const count = word === 'once' ? 1 : word === 'twice' ? 2 : /^\d+/.test(word) ? parseInt(word, 10) : SQUARE_WORDS[word.split(' ')[0]] ?? 1;
        return count === 1 ? { kind: 'attackHits', count: 'atLeastOne' } : { kind: 'attackHits', count };
      }
    }
  }
  // S5 (predicate.size, Tide of Iron): "if it is no larger than one size category larger than you".
  if (/^(?:the target|it|the creature|the enemy) is no (?:larger|bigger) than one size category larger than you$/.test(s)) return { kind: 'target.sizeRelative', is: 'atMostOneLarger' };
  // S3 (stage 2): two subjects sharing one state — "if you or the target is bloodied" (Blood Strike,
  // Dramatic Finish, Hungry for the Kill). Each half is read on its own; both must read or the phrase is
  // not expressible (fail loud), never half of it.
  // S8a (move.forcedSpecial / predicate.positional): where a move ENDS — "if the target ends the push adjacent to one
  // of your allies" (Driving Volley), "if it ends this movement adjacent to you", "if you end the shift within 2
  // squares of the target" (45 cards) — is the positional predicate read AFTER the move: effects apply in order, so
  // the `when` that carries it sees the new squares.
  {
    const mv = /^(?:the target|it|that creature|the creature|the enemy|you) ends? (?:the|this|its|that|his or her|your) (?:push|pull|slide|forced movement|movement|move|shift|teleport|charge) (?:in a square |in a space |in an unoccupied square )?((?:adjacent to|within|next to) .+)$/.exec(s);
    if (mv) return predicateFrom(`${/^you\b/.test(s) ? 'you are' : 'the target is'} ${mv[1].replace(/^next to\b/, 'adjacent to')}`);
  }
  {
    const SUBJ = String.raw`you|the target|it|the enemy|the creature`;
    const j = new RegExp(String.raw`^(?:either\s+)?(${SUBJ})\s+or\s+(${SUBJ})\s+(?:is|are)\s+(.+)$`).exec(s);
    if (j) {
      const half = (subject: string): Predicate | null => predicateFrom(`${subject} ${subject === 'you' ? 'are' : 'is'} ${j[3]}`);
      const a = half(j[1]);
      const b = half(j[2]);
      if (a && b) return { kind: 'or', any: [a, b] };
    }
  }
  if (/^(?:the target|it|the creature|the enemy)\b.*\bis bloodied\b/.test(s)) return { kind: 'target.isBloodied' };
  if (/^(?:you|your)\b.*\bare bloodied\b/.test(s) || /^you are bloodied\b/.test(s)) return { kind: 'self.bloodied' };
  const sizeLimit=/^(?:the target|it|the creature|the enemy) (?:is|are) (?:size )?(tiny|small|medium|large|huge|gargantuan) or smaller$/.exec(s);
  if(sizeLimit){const sizes:CreatureSize[]=['tiny','small','medium','large','huge','gargantuan'];return {kind:'target.size',any:sizes.slice(0,sizes.indexOf(sizeLimit[1] as CreatureSize)+1)};}
  if (/\bagainst (?:a|an|any) bloodied (?:enemy|creature|target)\b|\bagainst (?:a|an|any) (?:enemy|creature|target) that is bloodied\b/.test(s)) return { kind: 'target.isBloodied' };
  if (/\bagainst (?:your|the) quarry\b|\bagainst (?:a|an|the) (?:enemy|creature|target) (?:that is |you have )?(?:designated as )?your quarry\b/.test(s)) return { kind: 'target.designated', which: 'quarry' };
  if (/\bagainst (?:a|an|the) (?:enemy|creature|target) (?:you have |that is )?cursed\b|\bagainst (?:your|the) cursed (?:enemy|target)\b/.test(s)) return { kind: 'target.designated', which: 'curse' };
  {
    const ac = new RegExp(String.raw`\bagainst (?:a|an|any) (${CONDITION_ALT}) (?:enemy|creature|target)\b`).exec(s);
    if (ac) return { kind: 'target.has', condition: CONDITION_WORDS[ac[1]] };
  }
  if (/\bgrants? combat advantage\b/.test(s) || /\byou have combat advantage\b/.test(s)) return { kind: 'target.grantsCA' };
  // S2a: "If your attack was vs. Fortitude, …" / "if the attack targets Reflex" (the choose-a-defense family).
  {
    const vs = /\b(?:your|the|this) attack (?:was|is|targets|targeted|is made) (?:against|vs\.?|versus) (ac|fortitude|reflex|will)\b/.exec(s);
    if (vs) return { kind: 'vsDefense', any: [vs[1] === 'fortitude' ? 'fort' : vs[1] === 'reflex' ? 'ref' : vs[1] === 'will' ? 'will' : 'ac'] };
  }
  if (/\btarget is marked by you\b/.test(s)) return { kind: 'target.markedByMe' };
  // S6 (stance.entry): "if you are raging" (Pressing Strike), "while you are in beast form" (Fleet Pursuit),
  // "while you are in this form", "while in the X stance".
  if (/^(?:you are |you're |while |you remain )?(?:raging|in a rage|in your rage)$/.test(s)) return { kind: 'self.stance', form: 'rage' };
  if (/^(?:you are |you're |while )?in beast form$/.test(s)) return { kind: 'self.stance', form: 'form', label: 'beast' };
  {
    const st = /^(?:you are |you're |while |you remain )?in (?:a|this|that|the|your) (?:([a-z' -]+?) )?(stance|rage|aspect|form)$/.exec(s);
    if (st) return { kind: 'self.stance', form: st[2] as 'stance' | 'rage' | 'aspect' | 'form', ...(st[1] && !/^(?:this|that|your|current)$/.test(st[1]) ? { label: st[1] } : {}) };
  }
  // 0.8.331 (Blood Apricot): "the apricot has absorbed a healing surge in the past 12 hours" — the state its daily power
  // left on the user (`ABSORBED_SURGE`, held until the next extended rest).
  if (/^(?:if |unless )?(?:the|this|your) [a-z' -]{2,30}? has absorbed (?:a|your) healing surge(?: in the past \d+ hours| today| this day)?$/.test(s)) return { kind: 'self.affectedBy', label: ABSORBED_SURGE };
  // S6 (condition.custom): "while the target is affected by your thought harvest", "while affected by shade venom",
  // "while you are affected by X".
  {
    const af = /^(?:(you|the target|it|he or she) (?:is|are) |)(?:still )?(?:affected by|under the effect of|subject to) (?:your |the |this |its )?([a-z][a-z' -]{2,40}?)(?: power)?$/.exec(s);
    if (af) return { kind: af[1] === 'you' ? 'self.affectedBy' : 'target.affectedBy', label: af[2].trim() };
  }
  if (/\bnot bloodied\b|\baren't bloodied\b|\bisn't bloodied\b/.test(s) && /^(?:you|your)\b/.test(s)) return { kind: 'not', p: { kind: 'self.bloodied' } };
  if (/\b(?:target|it) is adjacent to you\b/.test(s)) return { kind: 'range', is: 'adjacent' };
  if (/\byou are flanking\b|\byou (?:and [a-z ]{1,20})?flank\b/.test(s)) return { kind: 'flanking' };
  if (/\bthis (?:attack|power) is a charge\b|\byou charged\b|\byou are charging\b/.test(s)) return { kind: 'charging' };
  if (/\btarget is (?:your|the) quarry\b/.test(s)) return { kind: 'target.designated', which: 'quarry' };
  if (/\btarget is (?:your|the) (?:cursed|curse)\b/.test(s)) return { kind: 'target.designated', which: 'curse' };
  // S8a (resource.pactBoon): "against your oath of enmity target" (the avenger feat powers, 12 cards), "against the
  // target of your oath of enmity", "against a creature marked by your assassin's shroud".
  if (/\bagainst (?:your|the) oath of enmity target\b|\bagainst the target of your oath of enmity\b|\btarget is (?:your|the) oath of enmity target\b/.test(s)) return { kind: 'target.designated', which: 'oath' };
  if (/\bagainst (?:a|an|the) (?:enemy|creature|target) (?:marked by|with|under|bearing) your (?:assassin's )?shrouds?\b|\bagainst your shrouded (?:enemy|target)\b/.test(s)) return { kind: 'target.designated', which: 'shroud' };
  // S8a: "if the target WAS restrained by this power" (Fury of Ogremoch) — the state it is in now, however it got there.
  const cond = new RegExp(String.raw`\b(?:target|it|creature|enemy) (?:is|was|are|were) (?:already |still |currently )?(${CONDITION_ALT})\b(?: by (?:this|the|that) (?:power|attack|effect))?`).exec(s);
  if (cond) return { kind: 'target.has', condition: CONDITION_WORDS[cond[1]] };
  const selfCond = new RegExp(String.raw`\byou are (?:already )?(${CONDITION_ALT})\b`).exec(s);
  if (selfCond) return { kind: 'self.has', condition: CONDITION_WORDS[selfCond[1]] };
  // S2a: every scope the standing-modifier grammar reads ("you are wielding a shield", "the target is larger than
  // you", "you are adjacent to an ally") is a predicate here too.
  return scopePredicate(s);
}

/** "…and this movement does not provoke opportunity attacks." */
// 0.8.309: the CONTRACTION too. "you move 1 square and DON'T provoke an opportunity attack from that enemy"
// (Dirty Tricks) printed a no-provoke the grammar could not see, so the move provoked; 17 prod rows spell it
// "don't"/"doesn't". The trailing "from <creature>" is read separately (`NO_PROVOKE_FROM_RE`).
const NO_PROVOKE_RE = /\bdo(?:es)?(?:\s+not|n['’]t)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?\b|\bwithout\s+provoking\b/i;
/** Whose opportunity attack the sentence exempts the move from — "from that enemy", "from the target". Absent
 *  means every creature's, which is what a bare no-provoke has always meant. */
const NO_PROVOKE_FROM_RE = /\bprovoke\s+(?:an\s+)?opportunity\s+attacks?\s+from\s+(?:that|the|this)\s+(?:enemy|creature|target)\b/i;

/** Where an engine-chosen shift/teleport/move lands, when the text says. S5 (move.destinationChoice /
 *  move.vacated): the whole family — "to a square adjacent to the target" (Psionic Ambush), "to a square adjacent
 *  to you" (Recall Ally), "adjacent to the triggering enemy" (Spirit Steed), "to a square adjacent to an ally"
 *  (Impelling Force), "to a square within 5 squares of you" (Space Vortex), "into the square the target vacated"
 *  (Savage Advance), "closer to the target" (Eager Pursuit), "must not end the shift adjacent to any enemy"
 *  (Invigorating Stride). The bare "adjacent to …" forms are read only in the window right after a move verb
 *  (`from`), so "combat advantage against enemies adjacent to the target" never becomes a destination. */
function destinationIn(clause: string, from = 0): { dest: MoveDestination; s: number; e: number; nearest?: boolean } | null {
  const TARGET = String.raw`(?:the target|it|that (?:enemy|creature|target)|the (?:enemy|creature)|the primary target|the secondary target|each target)`;
  const ALLY = String.raw`(?:an ally|one of your allies|any of your allies|that ally|the ally|an ally of yours|one ally|any ally)`;
  const TRIG = String.raw`the triggering (?:enemy|ally|creature)`;
  // The destination belongs to the verb phrase it follows: "shift 5 squares TO A SQUARE ADJACENT TO THE TARGET",
  // "You teleport ADJACENT TO THE TARGET", "must not end the shift ADJACENT TO ANY ENEMY". Nothing farther along the
  // clause is read as this move's destination (a later "slide each enemy adjacent to the target" is its own move).
  const hay = clause.slice(from);
  // W8 (move.forcedSpecial): the fence carries its own subject when `splitClauses` gives it a clause of its own —
  // "You shift 3 squares, and you must not end the shift adjacent to any enemy" arrives as "you must not end the
  // shift adjacent to any enemy", and the lead that skipped a bare "must end …" stopped at the "you".
  // 0.8.318 (owed round, Chase Down): the duty may leave its noun out — "Your beast companion can shift 4 squares AND MUST
  // END ADJACENT TO THE TARGET". The words were covered by the move and the destination silently lost.
  const lead = /^[\s,]*(?:and\s+|then\s+|and\s+then\s+)?(?:(?:you|it|the target)\s+)?(?:must\s+(not\s+)?end\s+(?:(?:the|that|this|its|your|his or her)\s+(?:shift|move|movement|teleport|push|pull|slide|forced movement)\s+)?(?:in an? (?:unoccupied )?(?:space|square)\s+)?)?(?:(?:and\s+)?land\s+in\s+a\s+space\s+)?/i.exec(hay)!;
  const negated = !!lead[1];
  const at = from + lead[0].length;
  const rest = clause.slice(at);
  const pats: Array<[RegExp, MoveDestination | 'withinSelf' | 'withinTarget']> = [
    // 0.8.348 (D-GRAMMAR item 12): "to a space that must be adjacent to …", "at least one of your allies", "an adjacent space".
    ...DESTINATION_SPELLINGS_1103,
    // S7 (summon.spiritCompanion): "to a space adjacent to your spirit companion", "toward your spirit companion".
    [new RegExp(String.raw`^(?:(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) (?:that is )?)?adjacent to ${COMPANION_NOUN}\b`, 'i'), 'adjacentToCompanion'],
    [new RegExp(String.raw`^(?:closer to|toward|towards) ${COMPANION_NOUN}\b`, 'i'), 'towardCompanion'],
    [new RegExp(String.raw`^(?:in)?to (?:the|a|an|any|another) (?:space|square)s? (?:that )?${TARGET} (?:vacated|left|occupied)\b|^(?:in)?to (?:the|a|an|any|another) (?:space|square)s? (?:that )?(?:was )?(?:vacated|left|occupied) by ${TARGET}\b`, 'i'), 'vacatedByTarget'],
    // 0.8.309 (Luring Strike, Compelling Blade, Pass at Arms, Reaver's Hook): the mirror of the line above — the
    // square YOU left, not the one the target left. "You shift 1 square and slide the target 1 square INTO THE
    // SPACE YOU OCCUPIED"; the same sentence is printed "the space you left" and "the square you vacated".
    [/^(?:in)?to (?:the|a|an|any|another) (?:space|square)s? (?:that )?you (?:just )?(?:vacated|left|occupied|had occupied|formerly occupied|previously occupied)\b/i, 'vacated'],
    [new RegExp(String.raw`^(?:(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) (?:that is )?)?adjacent to ${TRIG}\b`, 'i'), 'adjacentToTriggering'],
    [new RegExp(String.raw`^(?:(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) (?:that is )?)?adjacent to ${ALLY}\b`, 'i'), 'adjacentToAlly'],
    [new RegExp(String.raw`^(?:(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) (?:that is )?)?adjacent to (?:you|yourself)\b`, 'i'), 'adjacentToSelf'],
    [new RegExp(String.raw`^(?:(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) (?:that is )?)?adjacent to (?:any|an) enem(?:y|ies)\b`, 'i'), 'notAdjacentToEnemies'],
    [new RegExp(String.raw`^(?:(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) (?:that is )?)?adjacent to ${TARGET}\b`, 'i'), 'adjacentToTarget'],
    [/^(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) within (\d+) squares? of (?:you|yourself)\b/i, 'withinSelf'],
    [new RegExp(String.raw`^(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square) within (\d+) squares? of ${TARGET}\b`, 'i'), 'withinTarget'],
    // W8: "…closer to the target THAN YOU WERE WHEN YOU BEGAN THE SHIFT" (Eager Pursuit) — the tail is the
    // definition of "closer", not a second constraint, and left uncovered it kept the whole fence noted.
    [new RegExp(String.raw`^closer to ${TARGET}\b(?:\s+than (?:you|it) (?:were|was) when (?:you|it) began the (?:shift|move|movement|charge|teleport|push|pull|slide))?`, 'i'), 'towardTarget'],
    // 0.8.351 (O-ITEMS — Staff of Bitter Dismissal: "you slide each enemy within 3 squares of the target 1 square toward
    // it", the item reader names "it"): "toward the target" is the same square-by-square approach.
    [new RegExp(String.raw`^(?:toward|towards) ${TARGET}\b`, 'i'), 'towardTarget'],
    [/^away from (?:you|the target|all enemies|enemies)\b/i, 'awayFromEnemies'],
    [/^not adjacent to any enem(?:y|ies)\b/i, 'notAdjacentToEnemies'],
    // 0.8.330 (Dimensional Scramble): "to another square in or adjacent to the burst", "to any other space in or
    // adjacent to the burst" (Eye of Dawn), "to any square in the burst or any square adjacent to the burst"
    // (Elemental Eruption), "to a square adjacent to the blast" — the power's own area and the ring around it.
    [/^(?:in)?to (?:another|any other) (?:unoccupied )?(?:space|square) (?:in|within) or adjacent to the (?:blast|burst|area)\b/i, 'anotherInOrAdjacentToArea'],
    [/^(?:in)?to (?:a|an|any) (?:unoccupied )?(?:space|square) (?:in|within) or adjacent to the (?:blast|burst|area)\b|^(?:in)?to (?:a|an|any) (?:unoccupied )?(?:space|square) in the (blast|burst|area) or (?:any|a|an) (?:unoccupied )?(?:space|square) adjacent to the \1\b/i, 'inOrAdjacentToArea'],
    [/^(?:in)?to (?:a|an|any) (?:unoccupied )?(?:space|square) adjacent to the (?:blast|burst|area)\b/i, 'adjacentToArea'],
    // 0.8.296 (Swarm of Shadows): "to a square in the blast" — a square of the power's own area.
    [/^(?:in)?to (?:a|an|any|another) (?:unoccupied )?(?:space|square) (?:in|within|inside) the (?:blast|burst|area)\b/i, 'inArea'],
  ];
  // 0.8.351 (T-WARLORD-B, Fearless Rescue): "to the nearest square from which you can attack the target" — beside the
  // target, the cheapest such squares only (`move.nearest`).
  {
    const near = NEAREST_ATTACK_SQUARE_RE.exec(rest);
    if (near && !negated) return { dest: 'adjacentToTarget', s: from, e: at + near[0].length, nearest: true };
  }
  for (const [re, dest] of pats) {
    const m = re.exec(rest);
    if (!m) continue;
    if (dest === 'notAdjacentToEnemies' && !negated && !/^not /i.test(m[0])) continue;
    const d: MoveDestination = dest === 'withinSelf' ? (`within${parseInt(m[1], 10)}OfSelf` as MoveDestination)
      : dest === 'withinTarget' ? (`within${parseInt(m[1], 10)}OfTarget` as MoveDestination) : dest;
    return { dest: d, s: from, e: at + m[0].length };
  }
  return null;
}

/** S5 (move.shiftBeforeAfter / attack.multiHit): when a move in this clause rides its attack. */
function timingIn(clause: string): MoveTiming | null {
  const c = clause.toLowerCase();
  if (/\b(?:either\s+)?before\s+or\s+after\b/.test(c)) return 'either';
  if (/\bafter\s+each\s+attack\b/.test(c)) return 'afterEachAttack';
  if (/\bafter\s+the\s+first\s+(?:or\s+the\s+second\s+)?attack\b/.test(c)) return 'afterFirstAttack';
  if (/\bbefore\s+(?:the|this|your)\s+attack\b|\bbefore\s+you\s+(?:make\s+(?:the|this)\s+)?attack\b|\bbefore\s+making\s+(?:the|this)\s+attack\b/.test(c)) return 'before';
  if (/\bafter\s+(?:the|this)\s+attack\b|\bafter\s+you\s+(?:make\s+(?:the|this)\s+)?attack\b|\bafter\s+(?:the\s+|this\s+)?attack\s+is\s+resolved\b|\bafter\s+making\s+(?:the|this)\s+attack\b/.test(c)) return 'after';
  return null;
}

const MOVE_LIKE = new Set<string>(['shift', 'teleport', 'move', 'swapPlaces', 'forcedMove']);

/** 0.8.309: the printed verb a move-like effect was read from. A forced move answers to its own kind ("push",
 *  "pull", "slide"); a self-move to the kind's own word. Used only to put two moves of ONE clause in the order
 *  the card prints them. */
const MOVE_VERB: Record<string, RegExp> = {
  shift: /\bshifts?\b/i,
  teleport: /\bteleports?\b/i,
  move: /\b(?:moves?|fly|flies|walks?|steps?|jumps?)\b/i,
  swapPlaces: /\b(?:swaps?|exchanges?|switch(?:es)?)\b/i,
  push: /\bpush(?:es)?\b/i,
  pull: /\bpulls?\b/i,
  slide: /\bslides?\b/i,
};

/** 0.8.309 (Luring Strike, the 0.8.308 residual): the moves of one clause in the order the clause PRINTS their
 *  verbs. The readers run in this file's order, so "you SHIFT 1 square and SLIDE the target into the space you
 *  occupied" produced the slide first and slid the target into a square nobody had left yet. Conservative: a
 *  verb this cannot find, or two moves that land on the same word, leaves the order the readers produced. */
/** 0.8.309 (Earthen Hail, Earthen Vanguard, Earthen Fortress): the damage packet a trailing "the target ALSO
 *  takes this damage" points back at — the last one the text produced, looked for inside the wrappers the
 *  grammar nests packets in. `coversTarget` says whether that packet's own subject set already holds the swing's
 *  target, which an area the card anchored ON the target does. */
function lastDamageFold(list: Effect[]): { packet: Effect & { kind: 'damage' }; coversTarget: boolean } | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.kind === 'damage') return { packet: e, coversTarget: (e.who ?? 'target') === 'target' };
    if (e.kind === 'areaEffect') {
      const inner = lastDamageFold(e.effects);
      if (inner) return { packet: inner.packet, coversTarget: e.includes === 'target' && /^each/.test(String(inner.packet.who ?? '')) };
    }
    if (e.kind === 'when') { const inner = lastDamageFold(e.then); if (inner) return inner; }
    if (e.kind === 'choose') { const inner = lastDamageFold(e.then); if (inner) return inner; }
  }
  return null;
}

function movesInPrintedOrder<T extends { kind: string }>(clause: string, moves: T[]): T[] {
  if (moves.length < 2) return moves;
  const at = moves.map(e => {
    const key = e.kind === 'forcedMove' ? ((e as { move?: string }).move ?? '') : e.kind;
    const m = MOVE_VERB[key]?.exec(clause) ?? null;
    return m ? m.index : -1;
  });
  if (at.some(i => i < 0) || new Set(at).size !== at.length) return moves;
  return moves.map((e, i) => ({ e, i })).sort((a, b) => at[a.i] - at[b.i]).map(x => x.e);
}

/**
 * S3 (damage.unreducible): the phrases that QUALIFY a damage expression instead of applying anything —
 * "which can't be reduced in any way", "this damage cannot be reduced or negated", "this damage ignores
 * all resistances", "this damage ignores resist psychic and insubstantial". They set flags on the damage
 * the text just described; the span they cover is returned so the residue check does not report them.
 */
function damageQualifiers(clause: string): { set: Partial<DamageSpec>; s: number; e: number } | null {
  const set: Partial<DamageSpec> = {};
  let s = Number.POSITIVE_INFINITY;
  let e = -1;
  const mark = (m: RegExpExecArray | null): boolean => {
    if (!m) return false;
    s = Math.min(s, m.index);
    e = Math.max(e, m.index + m[0].length);
    return true;
  };
  if (mark(/\b(?:,?\s*(?:which|that)\s+)?(?:can(?:'|no)?t|cannot)\s+be\s+reduced(?:\s+or\s+negated)?(?:\s+in any way)?/i.exec(clause))) set.unreducible = true;
  if (mark(/\bignor(?:e|es|ing)\s+(?:all\s+)?resist(?:ance)?s?(?:\s+[a-z]+)?/i.exec(clause))) set.ignoreResist = true;
  // GRIND w13 (condition.invisibleHidden): the qualifier said as its OWN sentence — "3[W] + Strength modifier
  // force damage. This damage ignores the insubstantial quality." (Shattering Strike, Ghost Sword). The flag was
  // already set on the damage this text produced; only the SPAN was short, so "This damage" and "quality" were left
  // in the residue and the sentence was reported as unread although it had been read. Both ends join the match.
  if (mark(/\b(?:th(?:is|e) (?:damage|attack)\s+)?ignor(?:e|es|ing)\b[^.;]{0,48}\binsubstantial\b(?:\s+quality)?/i.exec(clause))) set.ignoreInsubstantial = true;
  return e < 0 ? null : { set, s, e };
}

/**
 * S3 (condition.defenseVsType): the trailing "against …" scope on a bonus, a penalty or a resistance →
 * an `AttackFilter` and the characters it consumed. "against opportunity attacks", "against melee
 * attacks", "against fear effects", "against fire attacks", "against undead", "against the target's
 * attacks", "against that attack". A scope none of the fields can read returns null, and the caller
 * leaves it in the residue (fail loud) rather than granting an unscoped bonus.
 */
function attackFilterAt(rest: string, chosen = false, answers = false, answersAttack = false): { filter: AttackFilter; len: number } | null {
  const m = /^\s*(?:,\s*)?against\s+([^.;,(]{1,64}?)(?=$|[.,;]|\s*\(|\s+(?:until|before|while|for the rest of)\b|\s+(?:and|but)\s+(?:gains?|takes?|deals?|grants?)\b)/i.exec(rest);
  if (!m) return null;
  let phrase = m[1].toLowerCase().trim();
  const filter: AttackFilter = {};
  // Coverage batch 4: the creature that applied the effect — "the target takes a -2 penalty to attack rolls AGAINST YOU"
  // (Close Quarters, Abashing Stab), "a -3 penalty to all defenses against YOUR ATTACKS" (Mocking Strike). The caller
  // refuses it on a bonus the user holds (a bonus against yourself says nothing).
  if (/^you$/.test(phrase)) return { filter: { vsCreature: 'source' }, len: m[0].length };
  // 0.8.348 (D-LEADERS, Level 10 Elderboy Feature): "against allies' attacks" — attacks made by the holder's allies.
  if (/^(?:your )?allies'? attacks$|^attacks (?:made )?by (?:your )?allies$/.test(phrase)) return { filter: { byAlly: true }, len: m[0].length };
  if (/^(?:your attacks|attacks (?:made )?by you)$/.test(phrase)) return { filter: { from: 'source' }, len: m[0].length };
  // Coverage batch 4: in the body of a trigger ("When an enemy's attack reduces you to 0 hit points, you gain a +2 bonus
  // to attack rolls against THAT ENEMY"), the creature the words point back to is the one whose event it answers — the
  // engine's `triggeringId` (the attacker, the creature hit, the enemy an ally hit). Not after a chooser sentence (its
  // pick is `vsCreature: 'target'` below), and never "the target" (the power's own target).
  if (answers && !chosen && /^(?:that (?:enemy|creature|target|foe)|it|the triggering attacker)$/.test(phrase)) return { filter: { vsCreature: 'triggering' }, len: m[0].length };
  if (/^the triggering attacker$/.test(phrase)) return { filter: { from: 'triggering' }, len: m[0].length };
  // 0.8.295 (Hunter Fighting Style): "against opportunity attacks you provoke by making a ranged attack"
  // — the CAUSE of the opportunity attack, not the kind of the opportunity attack itself (always melee). The clause is
  // folded to "opportunity attacks" so its "ranged" is not read as the attack kind below.
  const prov = /\bopportunity attacks?\s+(?:(?:that\s+)?(?:you|they)\s+provoke\s+(?:by|when|while)\s+(?:making|using)\s+(?:an?\s+)?(ranged|area)\s+(?:attacks?|powers?)|provoked\s+by\s+(?:your\s+|an?\s+)?(ranged|area)\s+attacks?)/i.exec(phrase);
  if (prov) { filter.provokedBy = (prov[1] ?? prov[2]) as 'ranged' | 'area'; phrase = phrase.replace(prov[0], 'opportunity attacks'); }
  // 0.8.330 (Mark of the Vigilante, rVbW4vGDYo5ojsYDCW32): "…against opportunity attacks that you provoke by
  // moving" — the movement half of the same field (`provokedBy 'move'`, which movement.ts stamps on every opportunity
  // attack a step provokes).
  const provMove = prov ? null : /\bopportunity attacks?\s+(?:(?:that\s+)?(?:you|they)\s+provoke\s+(?:by|when|while)\s+(?:moving|you move|they move)|provoked\s+by\s+(?:your\s+)?(?:moving|movement))\b/i.exec(phrase);
  if (provMove) { filter.provokedBy = 'move'; phrase = phrase.replace(provMove[0], 'opportunity attacks'); }
  if(/^(?:the |that )?target$/.test(phrase))filter.from='target';
  if(/^(?:the )?(?:triggering (?:enemy|creature)|attacker)$/.test(phrase)||/^(?:one|that|this|the triggering) attack$/.test(phrase))filter.from='triggering';
  // 0.8.330 (Powerful Warning): on a card whose Trigger line names an attack, "against THE attack" is that attack.
  if (answersAttack && /^the attack$/.test(phrase)) filter.from = 'triggering';
  if (/\bopportunity attacks?\b/.test(phrase)) filter.opportunity = true;
  const kinds = [...new Set((phrase.match(/\b(?:melee|ranged|close|area)\b/g) ?? []))] as AttackKind[];
  if (kinds.length > 0) filter.attackType = kinds;
  const kw = [...new Set((phrase.match(new RegExp(String.raw`\b(?:${KEYWORD_RE})\b`, 'g')) ?? [])
    .filter(w => !/^(?:weapon|implement)$/.test(w)))];
  if (kw.length > 0 && /\b(?:attacks?|effects?|powers?|damage)\b/.test(phrase)) filter.keyword = kw;
  const ct = [...new Set((phrase.match(new RegExp(String.raw`\b(?:${CREATURE_TYPE_RE})\b`, 'g')) ?? []).map(t => t.replace(/s$/, '')))];
  if (ct.length > 0) filter.creatureType = ct;
  if (/\b(?:the |that |its |his or her )?(?:target|enemy|creature)(?:'s|s')\s+attacks?\b/.test(phrase)) filter.from = 'target';
  if (/\b(?:that|this|the triggering) attack\b/.test(phrase)) filter.from = 'triggering';
  // 0.8.309 (Battle Chant): "a +2 power bonus to attack rolls AGAINST THAT ENEMY" after a sentence that CHOSE
  // one. The chooser binds its pick as the target of everything it swallows, so the scope is that creature.
  // The words alone cannot say this — 38 prod cards print "against that enemy" for a sentence-local antecedent
  // (the triggering enemy, the one just slid beside you), and scoping those to a pick that does not exist would
  // aim the bonus at the wrong creature — so it is read only when a chooser sentence has run (`chosenCreature`).
  if (chosen && /^(?:that|this|the chosen)\s+(?:enemy|creature|target|ally)$/.test(phrase)) filter.vsCreature = 'target';
  // SC2 (the seated ranking): the triggering creature named by what it did — "against the enemy that damaged the target"
  // (Shield of Devotion, three sheets), "the creature that attacked you"; and "against attacks by the designated quarry"
  // / "by your quarry" (Predator's Hide) — the creature the trigger was about.
  if (/\b(?:the |that )?(?:enemy|creature|attacker) (?:that|who|which) (?:damaged|attacked|hit|missed) (?:the target|you|that ally|the ally|an ally|it)\b/.test(phrase)) filter.from = 'triggering';
  if (/\battacks? (?:by|from|made by) (?:the designated quarry|your quarry|the target|that (?:enemy|creature|target)|it)\b/.test(phrase)) filter.from = 'target';
  // Account for the whole phrase. Finding one familiar word ("undead")
  // cannot erase a further restriction ("that are bloodied", "except...").
  const unmatchedScope=phrase
    .replace(/^(?:(?:the |that )?target|(?:the )?(?:triggering (?:enemy|creature)|attacker)|(?:one|that|this|the triggering) attack)$/,'')
    .replace(/\b(?:the |that |its |his or her )?(?:target|enemy|creature)(?:'s|s')\s+attacks?\b/g,'')
    .replace(/\b(?:that|this|the triggering) attack\b/g,'')
    .replace(/\b(?:the |that )?(?:enemy|creature|attacker) (?:that|who|which) (?:damaged|attacked|hit|missed) (?:the target|you|that ally|the ally|an ally|it)\b/g,'')
    .replace(/\battacks? (?:by|from|made by) (?:the designated quarry|your quarry|the target|that (?:enemy|creature|target)|it)\b/g,'')
    .replace(new RegExp(String.raw`\b(?:${CREATURE_TYPE_RE}|${KEYWORD_RE}|melee|ranged|close|area|opportunity)\b`,'g'),'')
    .replace(chosen ? /^(?:that|this|the chosen)\s+(?:enemy|creature|target|ally)$/ : /^(?:the chosen)\s+(?:enemy|creature|target|ally)$/,'')
    .replace(/\b(?:attacks?|effects?|powers?|damage|creatures?|enemies|enemy|the|a|an|any|all|and|or|by|from|made)\b/g,'')
    .replace(/[\s,]/g,'');
  if(unmatchedScope)return null;
  return Object.keys(filter).length > 0 ? { filter, len: m[0].length } : null;
}

/**
 * Coverage batch 4: the creature a timed ATTACK or DAMAGE bonus is against, said by what it is — "a +2 bonus to attack
 * rolls against Large or larger creatures" (Moradin's Resolve), "against enemies marked by you", "against bloodied
 * targets", "against immobilized creatures". The scope grammar reads the phrase (`scopePredicate`, the same reading a
 * feature's standing "+1 to attack rolls against bloodied enemies" gets) into a predicate on the creature attacked; an
 * "enemy" wording adds `target.isEnemy` (the sentence reader's convention). A phrase the grammar cannot read gives null
 * and the caller reports the clause whole.
 */
function victimScopeAt(rest: string): { pred: Predicate; len: number } | null {
  const m = /^\s*(?:,\s*)?against\s+([^.;,(]{1,64}?)(?=$|[.,;]|\s*\(|\s+(?:until|before|while|for the rest of)\b|\s+(?:and|but)\s+(?:gains?|takes?|deals?|grants?)\b)/i.exec(rest);
  if (!m) return null;
  const phrase = m[1].toLowerCase().trim();
  // A creature named by reference ("that enemy", "it", "the target") is not a kind of creature.
  if (/^(?:that|this|the|it|its|them|each other|you|your)\b/.test(phrase) && !/^(?:the |your )?(?:quarry|oath of enmity target|cursed (?:enemy|target|creature))$/.test(phrase)) return null;
  // ONE scope clause must read the whole phrase: "against bloodied creatures ADJACENT TO AN ALLY" is one creature with two
  // qualities, and the scope grammar's clause join would read the second as the USER's state (pass46's exclusion).
  const whole = `against ${phrase}`;
  const c = scopeClause(whole);
  if (!c || whole.slice(c.len).trim() !== '') return null;
  const pred = c.p;
  const enemyOnly = /\benem(?:y|ies)\b/.test(phrase) && !(pred.kind === 'and' ? pred.all : [pred]).some(p => p.kind === 'target.isEnemy');
  return { pred: enemyOnly ? { kind: 'and', all: [{ kind: 'target.isEnemy' }, pred] } : pred, len: m[0].length };
}

/**
 * 0.8.330 (Unfettered Fury, hero_not_automated: "…a -2 penalty to attack rolls WITH WEAPON POWERS and … a +4 power bonus
 * to the damage rolls OF BASIC ATTACKS USING A WEAPON"): the POWER a timed attack or damage modifier is scoped to,
 * printed after the roll object — "with weapon powers", "with melee attacks", "of basic attacks using a weapon". The
 * scope grammar must read the WHOLE phrase (to the clock, the clause's end or the next conjunct's verb); anything it
 * cannot read gives null and the caller keeps its old reading. "With this power" is not a kind of power.
 */
function powerScopeAt(rest: string): { pred: Predicate; len: number } | null {
  const m = /^\s*((?:with|of)\s+(?!this\b|that\b|the triggering\b)[^.;,(]{3,64}?)(?=$|[.,;]|\s*\(|\s+(?:until|before|while|for the rest of|against)\b|\s+(?:and|but)\s+(?:you\s+)?(?:gains?|takes?|deals?|grants?)\b)/i.exec(rest);
  if (!m) return null;
  // A list of powers ("with fire powers AND radiant powers", "of melee attacks and close attacks", "with basic attacks
  // and at-will attacks") means EITHER kind; the scope grammar's "and" joins qualifiers of ONE power, so a list is not
  // read by it. Nor is a scope that goes on to name a creature ("of ranged attacks against the target").
  if (/^\s*against\b/i.test(rest.slice(m[0].length))) return null;
  if (/\s(?:and|or)\s/i.test(m[1])) {
    // 0.8.330 (lane pn-damage-interrupts — Sword of the Sovereign: "a power bonus to attack rolls with basic attacks and
    // at-will attacks"; Light of the Crimson Sun: "with fire powers and radiant powers"; Lethal Ancestor Rage: "with
    // at-will attack powers and rage strike"): the list read item by item, each its own whole scope, joined by OR. An
    // item that names no kind of attack or power ("rage strike") is the power of that name. Unread, the bonus had
    // landed on every attack beside the note. Any item the grammar cannot read leaves the list unread, as before.
    const prep = /^(with|of)\s+/i.exec(m[1]);
    if (!prep) return null;
    const items = m[1].slice(prep[0].length).split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).map(s => s.trim()).filter(Boolean);
    if (items.length < 2) return null;
    const preds: Predicate[] = [];
    for (const item of items) {
      let p = scopePredicate(`${prep[1]} ${item}`);
      if (!p && /^[a-z][a-z' -]{2,40}$/i.test(item) && !/\b(?:attacks?|powers?|creatures?|enem(?:y|ies)|all(?:y|ies)|weapons?|implements?|rolls?|checks?|targets?|squares?)\b/i.test(item)) {
        p = { kind: 'keyword', any: [item.toLowerCase()] };
      }
      if (!p || p.kind === 'always' || JSON.stringify(p).includes('"manual"')) return null;
      preds.push(p);
    }
    return { pred: { kind: 'or', any: preds }, len: m[0].length };
  }
  const pred = scopePredicate(m[1]);
  if (!pred || pred.kind === 'always' || JSON.stringify(pred).includes('"manual"')) return null;
  return { pred, len: m[0].length };
}

/** Effects that carry a clock a trailing duration clause can retime. */
type TimedEffect = Extract<Effect, { duration: unknown }>;
const isTimed = (e: Effect): e is TimedEffect => 'duration' in e;

/** SB2: "you can take 3d6 damage" / "you may take 5 damage" — an optional self-cost (see the sentence loop). */
const OPTIONAL_SELF_COST = /^(?:before (?:the|this) attack,?\s*)?you\s+(?:can|may)\s+take\s+(?:\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+(?:[a-z]+\s+)?damage\b/i;

/** 0.8.330 (review fix A5): every clause reader goes through here, so an each-ally effect whose clause limits it by a scope
 *  the effect does not carry is reported wherever the clause is read — a trigger's body included (Binder's Favor (Fey)). */
function parseClause(clause: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): void {
  const n0 = effects.length;
  const k0 = notAutomated.length;
  parseClauseInner(clause, ctx, effects, notAutomated);
  dropUnscopedEachAlly(clause, effects, n0, notAutomated, notAutomated.length > k0);
  dropEnemyLedOnSelf(clause, effects, n0, notAutomated);
  // 0.8.353 (T-WARLORD-C): "one ally YOU CAN SEE" / "an ally WHO CAN SEE YOU" — the limit rides the ally subject's effects.
  stampAllySight(clause, effects, n0);
  youAndAlliesBoth(clause, ctx, effects, n0);
}

/**
 * 0.8.365 (lane R2): "YOU AND your allies gain resist 5 to all damage" (Moment of Glory's family: "You and each ally in the
 * blast gain …", 14 compendium lines print the subject). The who grammar reads one creature set per subject: "you and your
 * allies" fell to "you" (the allies lost) and "you and each ally in the blast" to the blast's allies (the user lost — a
 * blast never holds its user). A subject that names both lays each effect the clause made on both: the user, and the
 * allies the rest of the subject names. A subject the who grammar already reads as both (`…AllyOrSelf…`) is left alone.
 */
const YOU_AND_ALLIES = /^(?:(?:until|before) [^,]{3,60},\s*)?(?:and\s+)?you and ((?:each|every|all|any|your|all of your|each of your)\s+all(?:y|ies)|allies)\b([^,;]*?)\s+(?=(?:also\s+)?(?:gains?|have|has|are|is|takes?|regains?|can|becomes?|may|grants?|receives?)\b)/i;
const ALLIES_ONLY = new Set<string>(['eachAlly', 'eachAllyInArea', 'eachAdjacentAlly']);
function youAndAlliesBoth(clause: string, ctx: EffectTextCtx, effects: Effect[], from: number): void {
  const m = YOU_AND_ALLIES.exec(norm(clause).trim());
  if (!m) return;
  const allies = whoFrom(`${m[1]}${m[2]}`, ctx);
  if (!allies || !ALLIES_ONLY.has(allies)) return;
  // A reader that already laid both halves (GRIND w13's concealment row) is not doubled: an effect is added only where
  // the same effect for that who is not already in the clause.
  const keyOf = (e: Effect, who: string): string => JSON.stringify({ ...e, who });
  const have = new Set<string>();
  for (let i = from; i < effects.length; i++) have.add(keyOf(effects[i], String((effects[i] as { who?: EffectWho }).who)));
  const add: Effect[] = [];
  for (let i = from; i < effects.length; i++) {
    const w = (effects[i] as { who?: EffectWho }).who;
    const to = w === 'self' ? allies : w === allies ? 'self' : null;
    if (!to) continue;
    const k = keyOf(effects[i], to);
    if (have.has(k)) continue;
    have.add(k);
    add.push({ ...effects[i], who: to } as Effect);
  }
  effects.push(...add);
}

/**
 * 0.8.365 (lane R2): "The next attack against the target … gains a +2 bonus to the attack roll" / "YOUR next attack against
 * the target before the end of your next turn gains a +2 bonus to the attack roll". The generic bonus reader took the
 * nearest noun ("the target") as the holder, so the ENEMY got +2 to its own attack rolls until the clock ran out. The bonus
 * is the attacker's against that creature, spent by that one attack:
 *   - "your next attack …": a one-use attack modifier on the user, against that target only (`vsCreature 'target'`);
 *   - "the next attack …" (anyone's): a one-use penalty to all of the target's defenses, spent by the next attack made
 *     against it (engine/attack.ts spends a one-use `defenseBonus` on the defender when an attack is rolled against it).
 * The clock caps the wait; with none printed the line's clock, else the encounter.
 */
function readNextAttackBonus(clause: string, ctx: EffectTextCtx, effects: Effect[]): boolean {
  let bare = norm(clause).replace(/[.]+$/, '').trim();
  let clock: DurationShorthand | null = null;
  const lead = durationMatch(bare);
  if (lead && lead.s === 0) { clock = durationFrom(lead.text, ctx); bare = bare.slice(lead.e).replace(/^[\s,]+/, ''); }
  const nx = /^(?:and\s+)?(the|your) next (?:(melee|ranged|close|area)\s+)?(?:weapon\s+|implement\s+)?attack(?: roll)?(?: (?:that )?you make| made)? against (?:it|the target|that target|that enemy|the creature)\b\s*(.*)$/i.exec(bare);
  if (!nx) return false;
  let rest = nx[3];
  const dm = durationMatch(rest);
  if (dm && dm.s === 0) { clock ??= durationFrom(dm.text, ctx); rest = rest.slice(dm.e).replace(/^[\s,]+/, ''); }
  const g = /^(?:gains?|gets?|has|receives?) an? \+(\d+) (?:(power|untyped|item|insight|morale|feat) )?bonus(?: to (?:the|its|that) attack roll)?$/i.exec(rest);
  if (!g) return false;
  const value = parseInt(g[1], 10);
  const duration = clock ?? ctx.lineDuration ?? 'encounter';
  const kind = nx[2]?.toLowerCase() as AttackKind | undefined;
  if (nx[1].toLowerCase() === 'your') {
    effects.push({
      kind: 'modifier',
      modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack', type: (g[2]?.toLowerCase() as ModifierType | undefined) ?? 'untyped', value,
        against: { vsCreature: 'target', ...(kind ? { attackType: [kind] } : {}) } },
      duration, who: 'self', oneUse: true,
    });
  } else {
    effects.push({ kind: 'defenseBonus', value: -value, which: 'all', duration, who: 'target', oneUse: true, bonusType: 'untyped', ...(kind ? { against: { attackType: [kind] } } : {}) });
  }
  return true;
}

/** 0.8.365 (lane R2 — Word of Binding, Word of Exchange): "the next attack against the target FROM ONE OF YOUR ALLIES deals
 *  extra damage …, and the ally gains temporary hit points …" is the "next ally who attacks it" subject pass69 reads as a
 *  standing trigger (`allyHits`, once, bound to this target): said in its words. Before, the sentence was cut at its commas
 *  and the extra damage dealt NOW (on this attack) and the temporary hit points given to an ally picked now. */
const NEXT_ATTACK_FROM_ALLY = /^((?:(?:until|before) (?:the )?(?:end|start) of [^,]{3,40}?,\s*)?)the next attack(?: roll)? (?:made )?against (?:it|the target|that target|that enemy|the creature) (?:from|by) (?:one of your allies|an ally(?: of yours)?|any ally|one ally)\b/i;
function nextAttackFromAllyRewrite(sentence: string): string | null {
  const s = norm(sentence).trim();
  return NEXT_ATTACK_FROM_ALLY.test(s) ? s.replace(NEXT_ATTACK_FROM_ALLY, '$1the next ally who attacks the target') : null;
}

/** 0.8.331 review (fix-grammar-1003, the AP lane's pre-existing bodies — Torpid Action "each enemy within 3 squares of you
 *  is slowed", Breaching Action "each enemy you have marked takes damage"): a clause whose SUBJECT is enemies or targets
 *  never lands a condition, damage or forced move on the user. The subject reader fell back to the user ("self") for a
 *  subject it could not bind, and the warden slowed himself. Such effects are dropped and the clause is said. */
// 0.8.365 (lane R2, found by the scoreboard's engine column — Resplendent Beast: "IN ADDITION, enemies that have line of sight
// to you … take a -2 penalty to attack rolls"; Stay Back: "UNTIL THE END OF YOUR NEXT TURN, enemies in the squares illuminated
// by the light source you are carrying take a -2 penalty"): a leading "In addition," or clock is not the subject; the hero
// had taken the enemies' penalty.
const ENEMY_LED = /^\s*(?:in addition,?\s*|also,?\s*|(?:until|before) (?:the )?(?:end|start) of [^,]{3,40},\s*)?(?:and\s+)?(?:each|every|all|any)?\s*(?:of\s+)?(?:the\s+|your\s+)?(?:enem(?:y|ies)|targets?)\b/i;
const HARMS = new Set<Effect['kind']>(['condition', 'damage', 'ongoing', 'forcedMove', 'knockProne', 'grantCA', 'attackPenalty']);
const SELF_BENEFITS = new Set(['concealed', 'totallyConcealed', 'invisible', 'hidden', 'cover', 'superiorCover', 'insubstantial', 'phasing']);
function dropEnemyLedOnSelf(clause: string, effects: Effect[], from: number, notAutomated: string[]): void {
  // "each target you hit (with that attack)", "targets hit by the attack": the creature the attack hit, which the feature
  // compiler binds after the read (compileFeature AP_HIT_SUBJECT).
  if (!ENEMY_LED.test(clause) || /^[^,.;]{0,80}?\b(?:you\s+hit|hit\s+by)\b/i.test(clause)) return;
  let dropped = false;
  for (let i = effects.length - 1; i >= from; i -= 1) {
    // A condition the user holds AGAINST that creature ("the target treats you as having concealment" — `vsWho`) is the
    // user's by design.
    // So is a benefit — "each enemy treats you as having total concealment" (Twilight Menace's family).
    const e = effects[i] as { who?: EffectWho; data?: { vsWho?: unknown }; condition?: string };
    if (!HARMS.has(effects[i].kind) || (e.who ?? 'self') !== 'self' || e.data?.vsWho || (e.condition && SELF_BENEFITS.has(e.condition))) continue;
    effects.splice(i, 1);
    dropped = true;
  }
  if (dropped) notAutomated.push(norm(clause).replace(/[.]+$/, '').trim());
}

/**
 * 0.8.342 (Unbalancing Attack, Rogue Attack 13 — "If the target provokes an opportunity attack from you before the start
 * of your next turn, you gain a bonus to the attack roll and damage roll with the opportunity attack equal to your
 * Strength modifier, and you knock the target prone on a hit."): the condition is the opportunity attack itself — it
 * happens only if the target provokes one — so the sentence is what the user's opportunity attacks against THIS target
 * carry until the clock: a timed modifier on the user per roll it names (`against { opportunity, vsCreature 'target' }`;
 * the number printed, or the user's ability modifier when it lands), and, for "knock the target prone on a hit", a
 * granted `hit` trigger bound to the target (`onlyOther 'target'`) that answers only an opportunity attack's hit
 * (`filter.opportunity`). 0.8.331 had kept the whole sentence a note so its "on a hit" rider stopped knocking the card's
 * own target prone. A sentence of the family the reader does not fully match stays with the other readers.
 */
const PROVOKED_OA_BOOST = new RegExp(String.raw`^if the target provokes an opportunity attack from you (before the (?:start|end) of your next turn),\s*you gain an? (?:\+(\d+)\s+(?:(power|untyped|item|feat)\s+)?)?bonus to the (attack roll(?:\s+and(?:\s+the)?\s+damage roll)?|damage roll) (?:with|of|for) the opportunity attack(?: equal to your (${ABILITY_ALT}) modifier)?(,?\s*and you knock the target prone on a hit)?$`, 'i');
function readProvokedOpportunityBoost(clause: string, ctx: EffectTextCtx, effects: Effect[]): boolean {
  const m = PROVOKED_OA_BOOST.exec(norm(clause).replace(/[.]+$/, '').trim());
  if (!m) return false;
  const [, clock, flat, typeWord, rolls, abilityWord, prone] = m;
  // A bonus needs its number: a printed one, or an ability modifier the engine resolves when it lands. Neither → not ours.
  if (!flat && !abilityWord) return false;
  const duration: DurationShorthand = /start/i.test(clock) ? 'sont' : 'eont';
  const source = ctx.sourceLabel ?? ctx.actorName ?? 'power';
  const ability = abilityWord ? ABILITY_WORDS[abilityWord.toLowerCase()] : undefined;
  const applies: Array<'attack' | 'damage'> = /attack roll/i.test(rolls) ? (/damage roll/i.test(rolls) ? ['attack', 'damage'] : ['attack']) : ['damage'];
  for (const a of applies) {
    effects.push({
      kind: 'modifier',
      modifier: { source, applies: a, type: (typeWord?.toLowerCase() as ModifierType | undefined) ?? 'untyped', value: flat ? Number(flat) : 0,
        against: { opportunity: true, vsCreature: 'target' } },
      ...(ability ? { ability } : {}),
      duration, who: 'self',
    });
  }
  if (prone) {
    effects.push({
      kind: 'grantTrigger', duration, who: 'self',
      trigger: {
        when: 'hit', who: 'self', filter: { onlyOther: 'target', opportunity: true },
        then: { effects: [{ kind: 'knockProne', who: 'target' }] },
        actionCost: 'none', auto: true, label: `${source} (opportunity attack)`,
      },
    });
  }
  return true;
}

function parseClauseInner(clause: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): void {
  // 0.8.331 (Ring of Giants: "In addition to the power's normal effect, you also push the target 2 squares and knock it
  // prone"; Wicked Fang "In addition to the normal effects of the attack, …"; Fell the Foe "…, in addition to its normal
  // effects"): the triggering attack keeps what it does — the words say the rider is added, not a rule of their own.
  clause = clause.replace(/^\s*in\s+addition\s+to\s+(?:the|its|that)\s+(?:power's\s+|attack's\s+)?normal\s+effects?(?:\s+of\s+the\s+(?:attack|power))?\s*,\s*/i, '')
    .replace(/,?\s*in\s+addition\s+to\s+(?:its|the)\s+normal\s+effects?\s*(?=[.]?\s*$)/i, '');
  if (NOOP_CLAUSE.test(clause.replace(/[.,]/g, '').trim())) return;
  // 0.8.351 (O-LEADERS, Battle Rapture): "your attacks deal extra damage against X equal to 1d10 + 6" — the amount first.
  clause = extraDamageEqualToFirst(clause);
  // 0.8.351 (O-GRAMMAR-B item 6): "you also stabilize" (Ring of Dimensional Escape) — a stabilize with no check of its own;
  // "You don't make death saving throws unless you take more damage" after it is what stabilizing means.
  {
    const who = stabilizeClause(clause);
    if (who) { effects.push({ kind: 'stabilize', who }); return; }
    if (STABLE_MEANING.test(clause.trim()) && JSON.stringify(effects).includes('"kind":"stabilize"')) return;
  }
  // 0.8.331 (tkcI0L0puFQabJEx7g7t #5 — Acid Surge, Underfoot Hustle): "(but) you must end your movement in an
  // unoccupied square" is the rule of the user's shift the line printed before it (`endUnoccupied`). With no such shift
  // it is left to the readers (and the notes) as before.
  if (END_UNOCCUPIED_CLAUSE.test(clause.trim())) {
    const last = [...effects].reverse().find(e => e.kind === 'shift' && (e.who ?? 'self') === 'self');
    if (last && last.kind === 'shift') { last.endUnoccupied = true; return; }
  }
  if (readProvokedOpportunityBoost(clause, ctx, effects)) return;
  if (readTempHpTransfer(clause, ctx, effects, notAutomated)) return;
  // 0.8.351 (O-LEADERS): Breaching Action's "of a type matching the type you chose for your Elemental Breach".
  { const ct = chosenTypeClause(clause); if (ct) { const from = effects.length; parseClauseInner(ct.clause, ctx, effects, notAutomated); stampChosenType(effects, from, ct.key); return; } }
  if (readChoiceOf(clause, ctx, effects)) return;
  if (readDifferentPerTarget(clause, effects)) return;
  // 0.8.353 (T-ALLYSHIFT, Ardent Alacrity): "Each target can use a free action either to shift 1 square or to move half
  // his or her speed." — one choice per target (shift / move / stay put), never both (readers/allyShiftChoice-1106.ts).
  {
    const sight = sightBeforeRangeRewrite(clause);
    if (sight) { parseClauseInner(sight, ctx, effects, notAutomated); return; }
    const rw = freeActionEitherRewrite(clause);
    if (rw) {
      const from = effects.length;
      parseClauseInner(rw, ctx, effects, notAutomated);
      const c = effects[from];
      if (c && c.kind === 'choose' && c.options) allyShiftChoiceLabels(c.options);
      return;
    }
  }
  if (readPermittedAlternative(clause, ctx, effects)) return;
  if (readIndicativeEither(clause, ctx, effects)) return;
  if (readWhenYouDo(clause, ctx, effects, notAutomated)) return;
  if (readRegenSuppression(clause, effects)) return;
  // 0.8.330 (Healing Infusion: Resistive Formula): "The target can end the bonus as a free action to gain temporary
  // hit points equal to its healing surge value + …" is a TRADE the creature may make later — give up the effect,
  // take the payoff. Read by the verb rules it paid the temporary hit points at once, beside the bonus they replace
  // (and Bolster Armor, Dead Rat Stealth, Psychic Feedback lost the payoff or kept a fragment). The engine has no
  // "end this to get that" control, so the whole sentence is reported, never applied now. The ending half keeps the
  // clock it always had ("As a minor action, the target can end the effect" — Regeneration Infusion's `endWhen`), so
  // the seat can still end the effect; only the payoff is the player's to apply.
  {
    const trade = /\b(?:can|may)\s+end\s+(?:this|the|that|its|your)\s+(?:bonus|effect|stance|power's effect|resistance|benefit)\b[^.;]{0,60}?(\s(?:in order\s+)?to\s+(?!the\b)[a-z][^.;]*)/i.exec(clause);
    if (trade) {
      notAutomated.push(norm(clause).replace(/[.;]+$/, '').trim());
      const ending: Effect[] = [];
      parseClause(clause.slice(0, trade.index + trade[0].length - trade[1].length), ctx, ending, []);
      effects.push(...ending.filter(e => e.kind === 'endWhen'));
      return;
    }
  }
  // 0.8.330 (Rousing Assault, a seated Warlord): "you add your Charisma modifier to the hit points restored with any warlord
  // healing power you use before the end of your next turn", "add your Strength modifier to the hit points regained by
  // targets of your cleric healing powers until the end of your next turn" (Holy Resolve) — a timed healing modifier on
  // the user, scoped to its own healing-keyword powers of that class (`applies: 'healing'`, the channel Healer's Lore
  // rides). The number needs the user's score; with no scores known the clause stays reported.
  {
    const hb = new RegExp(String.raw`^(?:and\s+)?(?:you\s+)?add your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier to the hit points (?:restored|regained) (?:with|by) (?:targets of )?(?:any |your )+(${CLASS_NAMES.join('|')}) healing powers? (?:you use )?(?:before|until) the end of your next turn$`, 'i')
      .exec(norm(clause).replace(/[.]+$/, '').trim());
    if (hb && ctx.abilities) {
      const key = ABILITY_WORDS[hb[1].toLowerCase()];
      const value = Math.floor(((ctx.abilities[key] ?? 10) - 10) / 2);
      effects.push({
        kind: 'modifier',
        modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'healing', type: 'untyped', value,
          predicate: { kind: 'and', all: [{ kind: 'keyword', any: ['healing'] }, { kind: 'power.class', any: [hb[2].toLowerCase()] }] } },
        duration: 'eont', who: 'self',
      });
      return;
    }
    // The same modifier on every healing power of the user's, for a printed clock: "Until the end of the encounter, your
    // healing powers restore additional hit points equal to your Intelligence or Wisdom modifier" (Inspiring Shot, a
    // seated Warlord). "A or B modifier" is the higher of the two, as an either-ability damage term is.
    const ab = ABILITY_ALT;
    const hp = new RegExp(String.raw`^(until the end of (?:the|this) encounter|until the end of your next turn),\s*your healing powers restore (?:additional|extra) hit points equal to your (${ab})(?: or (?:your )?(${ab}))? modifier$`, 'i')
      .exec(norm(clause).replace(/[.]+$/, '').trim());
    if (hp && ctx.abilities) {
      const mods = [hp[2], hp[3]].filter(Boolean).map(w => Math.floor(((ctx.abilities![ABILITY_WORDS[w.toLowerCase()]] ?? 10) - 10) / 2));
      effects.push({
        kind: 'modifier',
        modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'healing', type: 'untyped', value: Math.max(...mods),
          predicate: { kind: 'keyword', any: ['healing'] } },
        duration: /encounter/i.test(hp[1]) ? 'encounter' : 'eont', who: 'self',
      });
      return;
    }
  }
  // 0.8.312 (schema 75, Centered Flurry of Blows): "you slide it 1 square to a square adjacent to you, OR 1 SQUARE
  // IN ANY DIRECTION IF THE TARGET WASN'T TARGETED BY THE TRIGGERING ATTACK" — `splitClauses` breaks at ", or", so
  // the alternative arrives as a clause of its own. It is not a second slide: it waives the slide's destination
  // for a creature the triggering attack did not target (the count is the same). The last forced move with a
  // destination takes the flag; with none to take it the words are reported as before.
  {
    const m = /^(?:or\s+)?(?:\d+|one|two|three)\s+squares?\s+in any direction\s+if\s+(?:the target|it|that creature)\s+(?:wasn['’]t|was not|isn['’]t|is not)\s+(?:targeted by|a target of|included as a target of)\s+the triggering attack[.]?$/i.exec(clause.trim());
    if (m) {
      for (let i = effects.length - 1; i >= 0; i--) {
        const e = effects[i];
        if (e.kind === 'forcedMove' && e.destination) { effects[i] = { ...e, destinationOnlyIfTargeted: true }; return; }
      }
    }
  }
  // SC2 (stance.entry): "If you are raging, attackers do not gain this bonus." (Devastating Strike) — the defense penalty
  // the sentence before it laid on the subject holds only while the subject is NOT raging: the penalty becomes a
  // predicated modifier under the rage's negation.
  {
    const m = /^if you are (raging|in a stance|in beast form),?\s+(?:attackers|they|enemies|the attackers?|creatures)\s+do(?:es)? not gain (?:this|the|that) bonus$/i.exec(clause.replace(/[.]+$/, '').trim());
    if (m) {
      const form: 'rage' | 'stance' | 'form' = /raging/i.test(m[1]) ? 'rage' : /stance/i.test(m[1]) ? 'stance' : 'form';
      for (let i = effects.length - 1; i >= 0; i--) {
        const e = effects[i];
        if (e.kind === 'defenseBonus' && e.value < 0 && (!e.who || e.who === 'self')) {
          effects[i] = { kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'defense', type: e.bonusType ?? 'untyped', value: e.value, ...(e.which !== 'all' && e.which !== 'attacked' ? { defenses: e.which } : {}), ...(e.against ? { against: e.against } : {}), predicate: { kind: 'not', p: { kind: 'self.stance', form } } }, duration: e.duration, who: e.who ?? 'self' };
          return;
        }
      }
      notAutomated.push(`${clause.trim()} (nothing before it to negate)`);
      return;
    }
  }
  // S8a (the long tail): "the target is immobilized (save ends) and weakened (save ends)" (Fraught with Failure),
  // "deafened (save ends), blinded (save ends)" (Microcosm) — one list under one clock, printed once per word. The
  // repeats fold so the condition list reads whole: "immobilized and weakened (save ends)".
  clause = clause.replace(new RegExp(String.raw`\((saved? ends)\)(\s*(?:,|and|or)\s*(?:knocked prone|${CONDITION_ALT}))\s*\(saved? ends\)`, 'gi'), '$2 ($1)');
  // S8b (the long tail): the condition said with the ACTOR as the subject — "you slow the target (save ends)"
  // (Fervent Pursuit's Miss, the Vestige items), "you can immobilize the target until the end of your next turn",
  // "it blinds each target" — is the same condition on the object; rewritten to the passive the condition rule
  // reads ("the target is slowed (save ends)"). "you can" is the seat's choice the engine takes for it.
  clause = clause.replace(
    /\b(you|it|the (?:spirit|beast|companion))\s+(?:can\s+|also\s+|then\s+)?(slow|daze|stun|immobilize|weaken|blind|deafen|restrain|dominate|petrify)s?\s+(the target|it|that (?:creature|enemy|target)|each (?:target|enemy|creature)|one (?:enemy|creature|target)|the triggering (?:enemy|creature))(?=\s|,|\.|\(|$)/gi,
    (_all, _subj: string, verb: string, obj: string) => `${obj} is ${({ slow: 'slowed', daze: 'dazed', stun: 'stunned', immobilize: 'immobilized', weaken: 'weakened', blind: 'blinded', deafen: 'deafened', restrain: 'restrained', dominate: 'dominated', petrify: 'petrified' } as Record<string, string>)[verb.toLowerCase()]}`);
  // S5: a clause of nothing but a pronoun or a joiner ("You", after a stage's prose was taken out) is not a gap.
  if (/^(?:you|it|they|he|she|and|or|then|also|the target|the ally|the enemy|that ally|that enemy)$/i.test(norm(clause).replace(/[.,;:()]/g, ' ').trim())) return;
  { const bare = norm(clause).replace(/[.,;]+$/, '').trim(); if (TIMING_NOOP.some(re => re.test(bare))) return; }
  // S4 (resource.pactBoon): a sentence restating a designation rule the engine already owns.
  { const bare = norm(clause).replace(/[.,;]+$/, '').trim(); if (DESIGNATION_RULE_NOOP.some(re => re.test(bare))) return; }

  // ── S4 (skill.check): the branch a skill check's outcome takes ─────────
  // "If the check succeeds, you gain combat advantage against the target until the end of your next turn."
  // (Changeling Trick), "If you succeed, you gain combat advantage against that enemy until the end of your
  // next turn." (Quickened Coercion), "On a successful check, the fiend gives a truthful answer." (Fiendish
  // Oracle), "If the check fails, the transport occurs, but disaster follows you." (Codex of Infinite
  // Planes). The branch belongs to the check the clause before it made — with no check to hang it on it is
  // reported.
  {
    const m = /^(?:if\s+(?:(?:the|your|his|her|its)\s+check|you|the target|it)\s+(succeeds?|fails?)|on\s+a\s+(successful|failed)\s+check)\s*(?:against[^,]{0,40})?,\s*(.+)$/i.exec(clause.trim());
    if (m) {
      const host = [...effects].reverse().find((x): x is Effect & { kind: 'skillCheck' } => x.kind === 'skillCheck');
      if (host) {
        const inner: Effect[] = [];
        parseClause(m[3], ctx, inner, notAutomated);
        if (inner.length > 0) {
          const good = /succeed|successful/i.test(m[1] ?? m[2] ?? '');
          (good ? (host.success ??= []) : (host.failure ??= [])).push(...inner);
          return;
        }
      }
    }
  }

  // 0.8.331 (lane items-owed-1003 — Hidden Strike: "Make a Bluff check. If your result exceeds the passive Insight of
  // creatures observing you, they believe something or someone else was the source of the triggering attack and treat you
  // as invisible until the start of your next turn."): the comparison sentence names the check's opposition — EACH
  // creature that can see the user, by its passive skill — and the branch runs per creature beaten ("they" is that
  // creature, bound as the target). What they believe is the reason for the invisibility, not a rule of its own.
  {
    const m = new RegExp(String.raw`^if\s+(?:your|the)\s+(?:result|check(?:\s+result)?)\s+(exceeds|beats|equals or exceeds|meets or beats)\s+the\s+passive\s+(${SKILL_ALT})(?:\s+checks?)?\s+of\s+(?:all\s+|each\s+|the\s+)?(?:creatures?|enemies)\s+(?:observing|watching|that can see|who can see)\s+you\s*,\s*(.+)$`, 'i').exec(clause.trim());
    const host = m ? [...effects].reverse().find((x): x is Effect & { kind: 'skillCheck' } => x.kind === 'skillCheck' && x.dc == null && !x.dcText && !x.vs && !x.opposedBy) : null;
    if (m && host) {
      const body = m[3].replace(/^they\s+believe\s+[^,;]*?\s+and\s+(?=treat\b)/i, 'they ');
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      parseClause(body, ctx, inner, innerNotes);
      if (inner.length > 0 && innerNotes.length === 0) {
        host.opposedBy = { skill: m[2], passive: true, who: 'eachEnemyObserving', each: true, ...(/^exceeds$/i.test(m[1]) ? { exceeds: true } : {}) };
        (host.success ??= []).push(...inner);
        return;
      }
    }
  }

  // ── S4 (misc.rollTable): a row of the table the clause before it rolled ──
  // "On a roll of 6, the bomb detonates prematurely." (Clockwork Bomb) — the die was named in the sentence
  // before ("…and roll a d6."), so the row joins that table rather than starting one of its own.
  {
    // 0.8.351 (O-GRAMMAR-A item 9): "If you roll 10 or higher, the use of the daily power is not expended." (Creation
    // Secret) is the same row, spelled as a condition on the roll just made.
    const m = /^(?:on\s+a\s+(?:roll\s+of\s+)?|if\s+(?:you|it|the target)\s+rolls?\s+(?:an?\s+)?)(\d+)(?:\s*[-–]\s*(\d+)|\s+or\s+(higher|lower))?\s*,\s*(.+)$/i.exec(clause.trim());
    if (m) {
      const host = [...effects].reverse().find((x): x is Effect & { kind: 'rollTable' } => x.kind === 'rollTable');
      if (host) {
        const faces = parseInt(host.die.slice(1), 10) || 20;
        const lo = parseInt(m[1], 10);
        const hi = m[2] ? parseInt(m[2], 10) : /higher/i.test(m[3] ?? '') ? faces : /lower/i.test(m[3] ?? '') ? lo : lo;
        const inner: Effect[] = [];
        const innerNotes: string[] = [];
        parseClause(m[4], ctx, inner, innerNotes);
        // 0.8.351 (O-GRAMMAR-A item 9): "… you retain the use of this power" keeps the use the power spent.
        const kept = inner.length ? null : retainUseRow(m[4]);
        if (kept) { inner.push(...kept); innerNotes.length = 0; }
        host.rows.push({
          min: /lower/i.test(m[3] ?? '') ? 1 : lo, max: hi, text: norm(m[4]),
          ...(inner.length > 0 ? { effects: inner } : {}),
        });
        // 0.8.348 (D-GRAMMAR item 7): rows printed "On a roll of N, …" leave the other results doing nothing.
        host.elseNothing = true;
        notAutomated.push(...innerNotes);
        return;
      }
    }
  }

  // Outcome-based refunds have their own runtime window rather than a state
  // predicate. Admit only the complete recognized conditional sentence here.
  {
    const refund = /^if\s+((?:this|the) (?:attack|hit|power) (?:drops|reduces) (?:a|the) target to 0 hit points(?: or (?:fewer|less))?|(?:this|the) (?:attack|power) (?:hits|misses)|you miss (?:all|every) targets),\s*(this|the|that) (?:power|attack) (?:is not|isn't|is no longer) expended[.]?$/i.exec(clause.trim());
    if (refund) {
      const when: NotExpendedWhen = /to 0 hit points/i.test(refund[1]) ? 'kill' : /all|every/i.test(refund[1]) ? 'allMiss' : /miss/i.test(refund[1]) ? 'miss' : 'hit';
      effects.push({ kind: 'notExpended', which: refund[2].toLowerCase() === 'that' ? 'named' : 'this', when });
      return;
    }
  }

  // 0.8.365 (lane R2): "(your|the) next attack against the target … gains a +N bonus to the attack roll".
  if (readNextAttackBonus(clause, ctx, effects)) return;

  // ── pass69 (the future-conditional subject): "the next ally who hits it …" ──────────────
  // "The next ally who hits it before the end of your next turn regains hit points equal to 2 + your Charisma
  // modifier." (Astral Seal), "…and the next ally who hits the target before the end of your next turn regains
  // hit points equal to your Charisma modifier" (Recovery Strike, Rewarding Strike and its augment), "The next
  // ally who hits the target before the end of your next turn also pushes the target 1 square" (Unbalancing
  // Force), "The next ally who hits AND DAMAGES one of the targets …" (Glare of Oppression, Fearsome Command,
  // Fettering Glare, Imperious Gaze, Templar's Fist, Obsidian Javelin, Dictator's Judgment). 23 corpus elements
  // carry a "the next X who/that VERBs" subject; 13 of them name an ally hitting this power's own target.
  //
  // The subject names a creature that DOES NOT EXIST YET: nobody is owed anything until an ally goes on to hit
  // the creature this power marked. Read as an ordinary subject it fell through `whoFrom` to the bare "ally"
  // match at the end of the who grammar and the body fired IMMEDIATELY, on whichever ally that selector picked,
  // with nothing reported — the sheet called Astral Seal fully automated while healing the wrong creature at the
  // wrong time. It is a standing trigger: the first qualifying hit by an ally, once, for the printed clock.
  // A body the clause grammar cannot build is reported whole rather than applied now.
  {
    let bare = norm(clause).replace(/[.]+$/, '').trim();
    // 0.8.331 (5q7iSrscb83CUyYVhOXR #11 — Sneak in the Attack: "Until the start of your next turn, the next
    // ally who hits the target and has combat advantage against it deals extra damage against it equal to your Sneak
    // Attack damage"): the clock may LEAD the sentence.
    // 0.8.341 (owed: Martial Vigor — "Until the start of your next turn, any ally that hits the same target with an attack
    // gained from an action point can also spend a healing surge"): "ANY ally that hits it" is the same standing trigger
    // without the once (every such hit, for the clock); "with an attack gained from an action point" is the hit's own
    // filter (`apAttack`, judged on the ally's point).
    const lead = /^(?:the next|any) all(?:y|ies)\b/i.test(bare) ? null : durationMatch(bare);
    const leadClock = lead && lead.s === 0 && /^[\s,]*(?:and\s+)?(?:the next|any) all(?:y|ies)\b/i.test(bare.slice(lead.e)) ? durationFrom(lead.text, ctx) : null;
    if (leadClock) bare = bare.slice(lead!.e).replace(/^[\s,]+/, '');
    // Only the anchor the engine can bind — "it" / "the target" / "one of the targets" is THIS power's target
    // (`filter.onlyOther`). "an enemy adjacent to you" (Mantle of Might) names a creature the filter cannot
    // express, so that spelling is left to the grammar it had.
    // 0.8.331: "… and has combat advantage against it" is the hit's own condition (`filter.requiresCA`).
    const nx = /^(?:and\s+)?(?:the next|(any)) all(?:y|ies)\b(?:\s+of yours)?\s+(?:who|that)\s+(?:hits?|attacks?)(\s+and\s+damages?)?\s+(?:it|the target|the same target|that target|one of the targets)\b(\s+with an attack (?:gained|granted) (?:from|by) an action point)?(\s+and\s+(?:has|gains)\s+combat advantage against (?:it|the target))?\s*(.*)$/i.exec(bare);
    if (nx) {
      const rest = nx[5].trim();
      const dm = durationMatch(rest);
      const clock = leadClock ?? (dm && dm.s === 0 ? durationFrom(dm.text, ctx) : null);
      // 0.8.341: "can ALSO spend a healing surge" — the "also" is the sentence's, beside the user's own surge.
      const body = (dm && dm.s === 0 ? rest.slice(dm.e).trim() : rest).replace(/^(can|may)\s+also\b/i, '$1');
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      // 0.8.331: "deals extra damage (against it) equal to your Sneak Attack damage" — the user's own feature dice
      // (`DamageSpec.featureDice`), dealt to the creature the ally hit. Not a use of the user's own Sneak Attack.
      const feat = /^(?:also\s+)?deals?\s+(?:extra|additional)\s+damage(?:\s+(?:against|to)\s+(?:it|the target))?\s+equal\s+to\s+your\s+([a-z' ]{3,30}?)\s+damage$/i.exec(body);
      if (feat) {
        const words = feat[1].toLowerCase().replace(/'/g, '').match(/[a-z0-9]+/g) ?? [];
        const key = words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');
        inner.push({ kind: 'damage', damage: { type: [], featureDice: key, auto: true }, who: 'target' });
      } else for (const c of splitClauses(body)) parseClause(c, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length > 0 && innerNotes.length === 0) {
        // The body's implicit subject is the printed one — the ally who hit. Every effect that took the clause
        // grammar's "no subject named" default (self, the card's owner) belongs to that ally instead; one that
        // NAMES a creature ("also pushes the target 1 square") keeps what it said.
        for (const e of inner) {
          if (!('who' in e)) continue;
          const w = (e as { who?: EffectWho }).who;
          if (!w || w === 'self') (e as { who?: EffectWho }).who = 'triggeringAlly';
        }
        const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
        const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
        effects.push({
          kind: 'grantTrigger',
          trigger: {
            when: 'allyHits', who: 'ally',
            filter: { onlyOther: 'target', ...(nx[1] ? {} : { oncePerEncounter: true }), ...(nx[2] ? { dealtDamage: true } : {}), ...(nx[3] ? { apAttack: true } : {}), ...(nx[4] ? { requiresCA: true } : {}) },
            then: { effects: inner }, actionCost: 'none', auto: true, label,
            feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
          },
          duration: clock ?? 'eont',
          who: 'self',
        });
        return;
      }
      notAutomated.push(bare);
      return;
    }
  }

  // ── pass69 findings 7 & 8: a STANDING effect under an "until …" bound ──────────────────
  // Both findings are one defect: a sentence whose leading clock makes it a rule about LATER attacks or later
  // arrivals was read as a rider on the swing in flight, and the clock landed in `notAutomated` as if only a
  // duration had been missed — when in fact a number had already been applied to the wrong attack, or damage to
  // the wrong creature at the wrong time.
  {
    const bare = norm(clause).replace(/[.]+$/, '').trim();
    const dm = durationMatch(bare);
    const rest = dm && dm.s === 0 ? bare.slice(dm.e).replace(/^[\s,]+/, '') : null;
    if (rest) {
      const clock = durationFrom(dm!.text, ctx) ?? ctx.lineDuration ?? null;

      // Finding 7. "Until the target is no longer your quarry, YOUR MELEE ATTACKS AGAINST IT deal extra damage
      // equal to 2 + your Wisdom modifier." (Commanding Confrontation). The "(takes|deals) (extra|additional) …
      // damage equal to … modifier" rule folds the number into THIS attack's own damage roll (`extra: true`, per
      // its own doc comment) whatever the sentence's scope — so a RANGED daily paid itself a melee-only bonus the
      // moment it hit. The subject names the SWINGS, not this swing: it is a damage modifier on the actor, scoped
      // to the named attack kind and to this power's own target (`against.from: 'target'` becomes the condition's
      // `vsId` when it lands), for the printed clock.
      const bonus = new RegExp(String.raw`^your\s+(melee|ranged|close|area|basic)?\s*(?:weapon\s+|implement\s+)?attacks?\s+against\s+(?:it|that creature|that enemy|the target)\s+deals?\s+(?:an?\s+)?(?:extra|additional)\s+((?:[a-z]+\s+)?)damage\s+equal to\s+(?:(\d+)\s*\+\s*)?(?:your\s+)?(${ABILITY_ALT})\s+modifier$`, 'i').exec(rest);
      if (bonus && clock) {
        const scores = ctx.abilities;
        const key = ABILITY_WORDS[bonus[4].toLowerCase()];
        const value = scores ? (bonus[3] ? parseInt(bonus[3], 10) : 0) + Math.floor(((scores[key] ?? 10) - 10) / 2) : null;
        // Without the owner's scores there is no number to put in a `Modifier`; report rather than guess.
        if (value == null) { notAutomated.push(bare); return; }
        const kind = bonus[1]?.toLowerCase();
        effects.push({
          kind: 'modifier',
          modifier: {
            source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'damage', type: 'untyped', value,
            against: { ...(kind ? { attackType: [kind as AttackKind] } : {}), from: 'target' },
          },
          duration: clock, who: 'self',
        });
        return;
      }

      // pass69 residuals 1: the STANDING HAZARD the clock sets up — "Until the end of the encounter, any enemy
      // takes 1d10 cold damage when it moves adjacent to or starts its turn adjacent to the target" (Deep
      // Freeze). The anchor is a CREATURE's neighbourhood for the whole clock, which is what a zone that FOLLOWS
      // that creature is: radius 1 around it, owned by the caster (so "any enemy" is the caster's enemies and
      // the damage is the caster's), re-centred whenever it moves. An anchor of "you" is the same thing said
      // about the caster, which is an aura. Both are machinery the engine already runs for auras and zones;
      // before this the sentence was reported whole and the hazard never stood.
      {
        // Both word orders the corpus writes: the event BEFORE the damage ("any creature that ends its turn
        // adjacent to the target takes 7 necrotic damage") and after it ("any enemy takes 1d10 cold damage when
        // it moves adjacent to … the target" — Deep Freeze).
        const h = /^(?:any|each|every|a|an|all)\s+(enem(?:y|ies)|creatures?|all(?:y|ies))\s+(?:(?:that|who)\s+(.*?)\s+)?takes?\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+((?:[a-z]+\s+)?)damage(?:\s+when\s+(?:it|they)\s+(.+?))?\s*$/i.exec(rest);
        if (h && clock && (h[2] || h[5])) {
          const tail = h[5] ?? h[2];
          const onSelf = /\badjacent to you\b/i.test(tail);
          const onTarget = /\badjacent to (?:the|that|its) target\b/i.test(tail) || (/\badjacent to it\b/i.test(tail) && !onSelf);
          const enters = /\b(?:moves?|steps?|shifts?|enters?)\b[^.;]{0,30}?\badjacent\b/i.test(tail);
          const starts = /\b(?:starts?|begins?)\s+its turn\b/i.test(tail);
          const ends = /\bends?\s+its turn\b/i.test(tail);
          // Only the neighbourhood shape, only the three turn-boundary events the zone table already runs, and
          // only when the tail says NOTHING else: a qualifier the grammar cannot read still fails loud below.
          const readable = (onSelf || onTarget) && (enters || starts || ends)
            && !/\b(?:if|unless|while|except|only|and\s+(?:it|they)\s+)\b/i.test(tail);
          if (readable) {
            const packet: Effect = { kind: 'damage', damage: { dice: h[3].replace(/\s+/g, ''), type: typesIn(h[4], ctx), auto: true } };
            const side = /^enem/i.test(h[1]) ? 'enemy' : /^all/i.test(h[1]) ? 'ally' : 'creature';
            const zoneFx: ZoneEffects = {
              filter: side as ZoneEffects['filter'],
              ...(enters ? { onEnter: [packet] } : {}),
              ...(starts ? { onStartTurn: [packet] } : {}),
              ...(ends ? { onEndTurn: [packet] } : {}),
            };
            const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
            effects.push(onSelf
              ? { kind: 'aura', radius: 1, effects: zoneFx, duration: clock, label, who: 'self' }
              : { kind: 'zone', shape: { kind: 'closeBurst', size: 1 }, effects: zoneFx, duration: clock, label, follows: 'target' });
            return;
          }
        }
      }

      // Finding 8. "Until the end of the encounter, ANY ENEMY takes 1d10 cold damage WHEN IT MOVES ADJACENT TO or
      // starts its turn adjacent to the target." (Deep Freeze). The body is gated by an event the trigger reader
      // could not bind — the adjacency is to the POWER'S TARGET, and no trigger filter names a third creature —
      // so the sentence reached the clause grammar, which applied the 1d10 to Deep Freeze's own target
      // immediately and reported only the gate. A standing hazard that the engine cannot express must not be
      // half-applied: the sentence is reported whole, and nothing lands now. `triggerSentence` runs BEFORE this
      // and compiles every gate it CAN bind, so only the unbindable ones arrive here.
      const gated = /\b(?:when|whenever|each time|every time|the first time|the next time|if)\s+(?:it|the target|that creature|that enemy|they)\s+(moves?|shifts?|starts?|begins?|ends?|enters?|leaves?|takes?|hits?|misses?|attacks?|drops?|falls?)\b/i.exec(rest);
      // 0.8.330: "… a penalty to attack rolls equal to the number of your allies adjacent to it WHEN IT ATTACKS" (Word of
      // Alliance) — a penalty to its attack rolls is only ever felt when it attacks; the counted-penalty reader owns it.
      const countedPenalty = /\bpenalty to (?:its |all )?attack rolls equal to the number of your allies (?:adjacent to|within \d+ squares? of) (?:it|the target) when it attacks$/i.test(rest.trim().replace(/[.]+$/, ''));
      if (gated && !countedPenalty && /\b(?:takes?|gains?|suffers?|is|are|becomes?)\b/i.test(rest.slice(0, gated.index))) {
        notAutomated.push(bare);
        return;
      }
    }
  }

  // ── leading conditional ("If the target is bloodied, it is also …") ────
  {
    // S6: "In addition, while you are bloodied, you gain regeneration 5" (Longtooth Shifting) — the joiner is not the head.
    const m = /^(?:(?:in addition|additionally|also),?\s*)?(if|while|unless)\s+([^,]+?)\s*,\s*(.+)$/i.exec(clause.trim());
    if (m) {
      // 0.8.330: the head word rides along, so a reading that holds only for "if" (the user's own mark) can tell; the
      // groups after it keep the numbers the rest of this reader uses.
      const headWord = m[1].toLowerCase();
      m.splice(1, 1);
      // 0.8.331 (Blood Apricot: "Unless the apricot has absorbed a healing surge in the past 12 hours, you lose a healing
      // surge, and when you do, you regain only 2d8 hit points"): "unless" is the "if" read negated, and "and when you do,"
      // inside the body is the consequence of the act before it (Dragon Powder's "If you do, …" said in one clause).
      const unless = headWord === 'unless';
      if (unless) m[2] = m[2].replace(/,?\s*and\s+(?:when|if)\s+you\s+do(?:\s+so)?\s*,\s*/i, ' and ');
      const read0 = predicateFrom(`${unless ? 'if' : headWord} ${m[1]}`);
      const predicate: Predicate | null = unless ? (read0 ? { kind: 'not', p: read0 } : null) : read0;
      if (predicate) {
        const inner: Effect[] = [];
        const innerNotes: string[] = [];
        // S6 (condition.custom): "while subject to your thought harvest, the target cannot shift" — the labelled
        // effect's own clock is what the rider rides; a test at the moment it lands would be no clock at all.
        const affected = predicate.kind === 'target.affectedBy' || predicate.kind === 'self.affectedBy';
        const cctx = affected ? { ...ctx, lineDuration: { kind: 'while' as const, state: 'affectedBy' as const, who: (predicate.kind === 'self.affectedBy' ? 'owner' : 'subject') as 'owner' | 'subject', label: predicate.label } } : ctx;
        parseClause(m[2], cctx, inner, innerNotes);
        if (affected && inner.length > 0 && inner.every(e => 'duration' in e)) { effects.push(...inner); notAutomated.push(...innerNotes); return; }
        // 0.8.330 (Dimensional Stride Boots — "Teleport 2 squares. If you are at maximum hit points, you instead teleport a
        // number of squares equal to your speed."): "instead" REPLACES the effect read just before it. The gate is a
        // `when` whose `else` is that earlier effect — read as a second effect beside it, the boots teleported twice.
        // The replaced effects are the run just before this clause of the same kinds; with none, the line is reported.
        // 0.8.330 (review fix B5 — Winter's Edge: "…, and the target is slowed until the end of your next turn. If it is
        // marked by you, the target is immobilized until the end of your next turn INSTEAD"): the word may close the
        // sentence as well as open it ("instead of" keeps its own meaning); read only early, the late one laid the
        // immobilization BESIDE the slow. And it replaces the ONE effect just before it — the run of every prior effect
        // of the same kind ("dazed and slowed …; if …, immobilized instead") took more than the sentence names.
        // 0.8.331 (Blood Apricot): "Unless P, A. If P, you can instead B." — the "instead" replaces the gate just before it
        // when that gate is the same state read negated: one `when` (P: B, else A).
        const lastGate = effects[effects.length - 1];
        if (inner.length > 0 && /\binstead\b(?!\s+of\b)/i.test(m[2].trim()) && lastGate?.kind === 'when' && !lastGate.else
          && lastGate.predicate.kind === 'not' && JSON.stringify(lastGate.predicate.p) === JSON.stringify(predicate)) {
          // 0.8.348 (D-TRAITS, owed since 0.8.331): the healing surge the apricot ABSORBED is the one "spend a healing
          // surge" spends — the user lost it bleeding onto the fruit — so the branch heals a surge's worth without taking
          // another from the user's pool (`noSurgeSpent`). Read as the user's own surge, a user who bled the last one
          // ate the apricot for nothing: no surge left to spend, so not even the additional 2d8.
          absorbedSurgePays(predicate, inner);
          effects.splice(effects.length - 1, 1, { kind: 'when', predicate, then: inner, else: lastGate.then });
          notAutomated.push(...innerNotes);
          return;
        }
        if (inner.length > 0 && /\binstead\b(?!\s+of\b)/i.test(m[2].trim())) {
          const kinds = new Set(inner.map(e => e.kind));
          const j = effects.length > 0 && kinds.has(effects[effects.length - 1].kind) ? effects.length - 1 : effects.length;
          if (j === effects.length) { notAutomated.push(clause.trim().replace(/[.]+$/, '')); return; }
          const prior = effects.splice(j);
          effects.push({ kind: 'when', predicate, then: inner, else: prior });
          notAutomated.push(...innerNotes);
          return;
        }
        if (inner.length > 0) {
          // S6 (stance.regeneration): "while you are bloodied, you gain regeneration 5" — the bloodied clause
          // is the tick's GATE, not a one-time test at the moment the effect lands.
          // The gate may be compound — "While you are bloodied and in beast form, you have regeneration 5"
          // (Bear Up): the bloodied half gates the tick, the form half is the stance clock (the review's finding:
          // a `when` would test both once and never again).
          const parts = predicate.kind === 'and' ? predicate.all : [predicate];
          const bloodied = parts.find(p => p.kind === 'self.bloodied' || (p.kind === 'not' && p.p.kind === 'self.bloodied'));
          const inStance = parts.find(p => p.kind === 'self.stance');
          const others = parts.filter(p => p !== bloodied && p !== inStance);
          // GRIND w15: the gate may be ONLY "while you are in this form / aspect / stance" — and that is not a gate
          // at all, it is the CLOCK the riders inside already carry (`lineDuration: 'stance'`, set once the text has
          // entered a form). A `when` around them would test the stance once, at the moment the line lands, and the
          // effects would then live on their own past it; flat is what S6 has expected of "while in this aspect,
          // you gain resist 5 cold" (Aspect of Bitter Ice) since the stance contract was written.
          if (inStance && !bloodied && others.length === 0
            && inner.length > 0 && inner.every(e => (e as { duration?: unknown }).duration === 'stance')) {
            effects.push(...inner);
            notAutomated.push(...innerNotes);
            return;
          }
          if (bloodied && others.length === 0 && inner.every(e => e.kind === 'regeneration')) {
            for (const e of inner) {
              if (e.kind !== 'regeneration') continue;
              if (bloodied.kind === 'not') e.whileNotBloodied = true; else e.whileBloodied = true;
              if (inStance && inStance.kind === 'self.stance') e.duration = { kind: 'stanceOf', form: inStance.form ?? 'stance' };
            }
            effects.push(...inner);
          } else effects.push({ kind: 'when', predicate, then: inner });
          notAutomated.push(...innerNotes);
          return;
        }
        // S13a (the matrix's rogue seat): a CONDITION head that read ("if you are grabbed", "if the target is
        // dazed") with a body that did not must not fall through with the head still in it — the head's own words
        // are a condition sentence and would compile as one ("If you are grabbed, you escape the grab" had landed
        // a grab on the reader). The body is what is reported. Other heads (a stance clock, a bloodied gate)
        // still fall through: the S6 rules read them whole.
        if (predicate.kind === 'self.has' || predicate.kind === 'target.has') {
          notAutomated.push(...(innerNotes.length ? innerNotes : [m[2].trim()]));
          return;
        }
      }
      if (!predicate) { notAutomated.push(clause.trim()); return; }
      // A recognized clock with no immediate body can still be read below.
    }
  }

  // ── S4 (item.consumableUsage, fix stage): "Instead of the hit points you would normally regain, you
  // regain 10 hit points." (Potion of Healing, Potion of Vitality). The clause the splitter leaves —
  // "Instead of the hit points you would normally regain" — withholds the surge's VALUE from the surge the
  // sentence before it spent; the flat amount is its own heal. With no surge heal to hang it on it is
  // reported.
  {
    const m = /^instead of the hit points (?:you|it|the target|they|he|she) would (?:normally |otherwise )?regain\b[,;]?\s*/i.exec(clause.trim());
    if (m) {
      const host = [...effects].reverse().find((x): x is Effect & { kind: 'heal' } => x.kind === 'heal' && !!x.surge && !x.noHitPoints);
      if (host) {
        host.noHitPoints = true;
        const tail = clause.trim().slice(m[0].length);
        if (tail.replace(/[.,;\s]/g, '')) parseClause(tail, ctx, effects, notAutomated);
        return;
      }
      notAutomated.push(norm(clause).replace(/[.,;]+$/, '').trim());
      return;
    }
  }

  // A clause that is ONLY a duration ("The effect lasts until the end of
  // your next turn.") retimes the effect the clause before it produced —
  // it is punctuation, never an automation gap. S6 (condition.durationSpecial):
  // "The bonus lasts until the end of your next turn.", "The mark lasts until
  // the end of your next turn.", "This condition persists until…" — the
  // thing named is the thing before it.
  {
    const bare = durationMatch(clause);
    if (bare) {
      const rest = norm(`${clause.slice(0, bare.s)} ${clause.slice(bare.e)}`).replace(/[.,;:()]/g, ' ');
      const words = rest.toLowerCase().split(/\s+/).filter(t => t.length >= 3 && !FILLER.has(t));
      const named = /^\s*(?:the|this|that|these|those|its|your)?\s*(?:effect|effects|bonus|bonuses|penalty|penalties|benefit|benefits|resistance|mark|marks|condition|stance|rage|aura|form|grab)\s+(?:lasts?|persists?|continues?|remains?|ends?)\s*(?:in effect\s*)?$/i.test(rest);
      if (words.length === 0 || named) {
        const d = durationFrom(bare.text, ctx);
        // "The grab ends automatically at the end of your next turn." (Grappling Strike) times the grab before it.
        if (d && /\bgrab\b/i.test(rest)) {
          const grab = [...effects].reverse().find((x): x is Effect & { kind: 'grab' } => x.kind === 'grab');
          if (grab) { grab.until = d; return; }
        }
        // GRIND w13: "This benefit lasts until the end of your next turn." names ONE benefit, and a clause can give
        // that benefit as more than one effect — "you take no penalties to attack rolls because of cover, superior
        // cover, concealment, or total concealment" (Focused Sight) is one sentence and two modifiers. Retiming
        // only the last of them left the other on its default clock, a silent short-change. The trailing run of
        // timed effects that still share the host's clock is the run the clause before produced.
        const host = [...effects].reverse().find(isTimed);
        if (d && host) {
          const was = host.duration;
          for (let i = effects.length - 1; i >= 0; i--) {
            const e = effects[i];
            if (!isTimed(e)) break;
            if (JSON.stringify(e.duration) !== JSON.stringify(was)) break;
            e.duration = d;
          }
        }
        return;
      }
    }
  }

  // ── S6 (stance.entry): entering a stance, a rage, an aspect or a form ──
  // "You assume the steel unity stance." (Steel Unity Strike), "You enter the rage of the swift panther."
  // (Swift Panther Rage), "you assume the aspect of bitter ice until the end of the encounter" (Aspect of
  // Bitter Ice), "You assume the guardian form of storm's wrath until the end of the encounter" (Form of
  // Storm's Wrath), "You change from your humanoid form into beast form or vice versa" (Wild Shape — a form
  // the same power leaves again: `toggle`). The riders the card prints after it ride the `stance` clock.
  {
    // 0.8.330 (tracker rVbW4vGDYo5ojsYDCW32 — Mark of the Vigilante): the name said AFTER the noun, as an
    // appositive — "You assume a stance, the mark of the vigilante." The card entered nothing (every line was a note),
    // and the playable-notes floor offered its "mark" line by hand, which marked the hero herself.
    const appositive = /^(?:you\s+)?(?:(?:can|may|then|also|immediately)\s+)*(?:assumes?|enters?|adopts?|takes? on)\s+an?\s+(stance|rage|aspect|form),\s+(?:the\s+)?([a-z][a-z' -]+?)\s*((?:until|for the rest of|as long as)\s+.+?)?\.?$/i.exec(clause.trim());
    if (appositive) {
      const shape = appositive[1].toLowerCase() as 'stance' | 'rage' | 'aspect' | 'form';
      const d = appositive[3] ? durationFrom(appositive[3], ctx) : null;
      effects.push({ kind: 'stance', label: norm(appositive[2]).toLowerCase(), modifiers: [], form: shape, ...(d ? { duration: d } : {}) });
      return;
    }
    // 0.8.330 (tracker WsWmnyiuDTrt46rdx9X6 #4 — Sudden Bite; Dark Wings, Ferocious Transformation, Resplendent
    // Beast): "You use wild shape to change into beast form" — the druid's own Wild Shape, made part of this card. The
    // beast form is ENTERED (Wild Shape's "beast" form, so Wild Shape leaves it again); a druid already in it stays in
    // it, where using Wild Shape itself would have toggled her out. The card had reported the sentence and the druid
    // never changed.
    if (/^(?:you\s+)?(?:then\s+|immediately\s+)?use\s+(?:your\s+)?wild shape(?:\s+power)?\s+to\s+(?:change|transform|shift)\s+(?:from\s+(?:your\s+)?humanoid\s+form\s+)?into\s+(?:your\s+)?beast form\.?$/i.test(clause.trim())) {
      effects.push({ kind: 'stance', label: 'beast', modifiers: [], form: 'form', sourcePower: 'Wild Shape' });
      return;
    }
    // "After making the last attack, you assume the stance of darting grace" (Darting Grace Strike) — the timing
    // lead is the Effect line's own place after the swings.
    const m = /^(?:(?:after|before|once you have|when you have)\s+(?:making\s+|resolving\s+|you\s+make\s+|you\s+resolve\s+)?(?:the|this|each|your|all)\s+(?:last\s+|first\s+|final\s+)?attacks?,?\s*)?(?:(?:you|the target|it)\s+)?(?:(?:can|may|then|also|immediately)\s+)*(?:assumes?|enters?|takes? on|adopts?|changes? (?:from (?:your|its) [a-z]+ form )?(?:into|to)|shifts? into|transforms? into)\s+(?:the\s+|a\s+|an\s+|your\s+)?(?:([a-z' -]+?)\s+)?(stance|rage|aspect|form)(?:\s+of\s+(?:the\s+|a\s+|an\s+)?([a-z' -]+?))?(?:\s+or vice versa)?\s*((?:until|for the rest of|as long as)\s+.+?)?\.?$/i.exec(clause.trim());
    if (m) {
      const shape = m[2].toLowerCase() as 'stance' | 'rage' | 'aspect' | 'form';
      const name = norm(m[1] ?? m[3] ?? '').replace(/^(?:guardian|primal)\s+/i, '').trim() || ctx.sourceLabel || shape;
      const d = m[4] ? durationFrom(m[4], ctx) : null;
      const toggle = shape === 'form' && (/\bvice versa\b/i.test(clause) || /^beast$/i.test(name));
      effects.push({ kind: 'stance', label: name.toLowerCase(), modifiers: [], form: shape, ...(d ? { duration: d } : {}), ...(toggle ? { toggle: true } : {}) });
      return;
    }
    // "The stance ends." / "You return to your normal form." / "you then return to your normal beast form".
    if (/^(?:the (?:stance|rage|aspect|form) (?:then )?ends|(?:you|the target|it) (?:then )?(?:returns?|reverts?) to (?:your|its|his or her) (?:normal|natural|humanoid) (?:[a-z]+ )?form|you (?:end|leave|exit|drop) (?:the|this|your) (?:stance|rage|aspect|form))\.?$/i.test(clause.trim())) {
      effects.push({ kind: 'endEffects', which: 'stance', who: 'self' });
      return;
    }
  }

  // ── S7 (summon.spiritCompanion): the companion leaves ──────────────────
  // "Your spirit companion disappears." (25 shaman cards' Miss and Effect lines), "Your spirit companion disappears
  // (if you have multiple spirit companions, they all disappear).", "You dismiss your spirit companion.", "Your
  // familiar is destroyed." — the actor's companion ends: the spirit conjuration, or the owned creature.
  if (/^(?:your (?:spirit companion|familiar|beast companion|animal companion|companion)s? (?:disappears?|is dismissed|is destroyed|vanish(?:es)?|drops? to 0 hit points)|you (?:can )?(?:dismiss|end) your (?:spirit companion|familiar|beast companion|animal companion|companion))\s*(?:\([^)]*\))?\.?$/i.test(clause.trim())) {
    effects.push({ kind: 'endEffects', which: 'companion', who: 'self' });
    return;
  }

  // ── S6 (condition.endOrTransfer / condition.durationSpecial): a sentence that ENDS the effects before it ──
  // "This effect ends if the target is attacked." (Soothe the Savage Beast), "This effect ends if you become
  // unconscious." (Horn of Life), "You can end the effect as a minor action." (Shed Body), "As a free action,
  // the target's wielder can end the effect" — an `endWhen` the text's post-pass folds onto the timed effects
  // before it as their new clock (capped by the one they had).
  {
    // SB1 (Discord): "This stance ends when you spend a healing surge." (Battle Fury Stance) is the
    // STANCE's own clock — it had read as spending a surge on entry, and the stance died with its own heal.
    const stanceEnds = /^(?:this|the|that|your) (?:stance|rage|aspect|form) (?:ends|is over) (?:when|if|once|as soon as|should) you (spend a healing surge|use (?:this|the|that) power again|(?:fall|become|are) unconscious|attack|move)\b/i.exec(clause);
    if (stanceEnds) {
      const w = stanceEnds[1].toLowerCase();
      const event: DurationEvent = /surge/.test(w) ? 'spendsSurge' : /power again/.test(w) ? 'usesPowerAgain' : /unconscious/.test(w) ? 'unconscious' : /move/.test(w) ? 'moves' : 'attacks';
      effects.push({ kind: 'endWhen', event, who: 'owner' });
      return;
    }
    const ends = /^(?:(?:this|the|that) effect|(?:this|the) (?:bonus|penalty|condition)) (?:ends|is removed) (?:if|when|once|as soon as|should) (you|the target|it|he or she|that creature|the creature)\s+(?:(?:is|are) attacked|(?:is|are) hit or missed(?: by an attack)?|attacks?|makes? an attack|moves?|(?:becomes?|falls?|fall|(?:is|are) knocked) unconscious|(?:uses?|use) (?:this|the) power again)\.?$/i.exec(clause.trim());
    const cost = /\b(?:you|the target|it|he or she|the target's wielder|the wielder) (?:can|may) end (?:the|this|that) effect(?: early)?(?: and [a-z' ]{3,40})? as an? (free|minor|standard) action\b|\bas an? (free|minor|standard) action(?: on your turn)?,? (?:you|the target|it|he or she|the target's wielder) (?:can|may) end (?:the|this|that) effect\b/i.exec(clause);
    if (ends) {
      const who: 'owner' | 'subject' = /^you$/i.test(ends[1]) ? 'owner' : 'subject';
      const event: DurationEvent = /attacked|hit or missed/i.test(ends[0]) ? 'attacked' : /unconscious/i.test(ends[0]) ? 'unconscious' : /power again/i.test(ends[0]) ? 'usesPowerAgain' : /moves?/i.test(ends[0]) ? 'moves' : 'attacks';
      effects.push({ kind: 'endWhen', event, who });
      return;
    }
    if (cost) {
      const who: 'owner' | 'subject' = /\byou\b/i.test(cost[0]) ? 'owner' : 'subject';
      effects.push({ kind: 'endWhen', event: 'ends', who, action: (cost[1] ?? cost[2]).toLowerCase() as 'free' | 'minor' | 'standard' });
      return;
    }
  }

  // ── S3 (damage.unreducible): a sentence that ONLY qualifies the damage already described ──────
  // "This damage can't be reduced in any way." / "This damage ignores all resistances." flags the last
  // damage expression, exactly as a bare duration clause retimes the last timed effect. A clause that
  // still holds an amount is a damage clause of its own and falls through to the grammar below.
  {
    const q = damageQualifiers(clause);
    if (q) {
      const rest = norm(`${clause.slice(0, q.s)} ${clause.slice(q.e)}`).replace(/[.,;:()]/g, ' ');
      const words = rest.toLowerCase().split(/\s+/).filter(t => t.length >= 3 && !FILLER.has(t));
      if (words.length === 0 && !/\d/.test(rest)) {
        const host = [...effects].reverse().find((x): x is Effect & { kind: 'damage' } => x.kind === 'damage');
        if (host) { Object.assign(host.damage, q.set); return; }
      }
    }
  }

  // ── S4 (resource.actionEconomy, resource.powerPoints): a COST, and what paying it does ─────────
  // "Once per round until the end of the encounter, you can take a minor action to restore 10 hit points to
  // one ally within 2 squares of you." (Beacon of Penance), "A creature can take a minor action to consume a
  // goodberry…" (Goodberry), "you can take a free action to stand up or to shift 1 square" (Level 5
  // Domination Domain Feature), "Once per encounter as a free action during your turn, you can spend 1 power
  // point to slow an enemy within 5 squares of the hurrum" (Hurrum), and the S3 gap — a cost phrase inside a
  // trigger body, under a clock: "until the end of your turn, you can use your second wind as a minor
  // action" (Frantic Recovery). The clock is what makes it a permission: with none, "you can use second wind
  // as a free action" is the action to take NOW (Platinum Blood Smite), and the standing feature spelling
  // stays what the feature compiler hoists onto `Passives.secondWindAction`.
  {
    const dm0 = durationMatch(clause);
    const clock = dm0 ? durationFrom(dm0.text, ctx) : null;
    // GRIND w14 (resource.usage): the budget's WORDS, wherever they stand in the clause — they are the
    // permission's `oncePerRound`, so they must be lifted out of the body instead of left in the residue
    // ("Until the rage ends, you can push every enemy adjacent to you 1 square as a minor action ONCE PER
    // ROUND" — Tyrant's Rage, Scytheclaw Rage, reported "once per round" while the push was applied at once).
    const onceAt = /\bonce per round\b/i.exec(clause);
    const once = !!onceAt;
    // 0.8.330 (lane pn-wrong-auto-2 — Lure of Gibbeth: "you can pull the target 2 squares as a minor action ONCE DURING YOUR
    // TURN", Strangling Shadow: "… as a free action ONCE DURING EACH OF YOUR TURNS"): the turn budget is the permission's
    // `oncePerTurn`. It was left in the residue while the card stood on the bar with no budget at all.
    const TURN_ONCE = /,?\s*\bonce (?:during|on|in) (?:each of )?your turns?\b\s*,?/i;
    const turnOnce = TURN_ONCE.test(clause);
    const dropOnce = (t: string): string => norm(t.replace(/,?\s*\bonce per round\b\s*,?/i, ' ').replace(TURN_ONCE, ' ')).replace(/\s*,\s*$/, '');
    // 0.8.330 (Wizard's Fury, two Wizard seatings: "Until the end of the encounter, as a minor action once per turn, you
    // can cast magic missile"): under a clock, a permission to use one of the user's OWN powers, named, at another
    // action cost — the card stays the user's, the grant only reprices it. The engine puts a copy of the named card on
    // the bar for the clock (`grantedAction.power`). Only a named card: "one of your at-will arcane attack powers", "it",
    // "that power" and second wind (the S4 reading below) are not this.
    if (clock && dm0) {
      const rest = norm(`${clause.slice(0, dm0.s)} ${clause.slice(dm0.e)}`).replace(/^[\s,]+/, '').replace(/[\s.]+$/, '');
      const NAME = String.raw`(?!(?:a|an|one|any|this|that|it|its|each|his|her|their|the secondary|your second wind|second wind)\b)(?:the\s+|your\s+)?([a-z][a-z' -]*?)(?:\s+(?:power|spell|prayer|exploit|evocation|attack power))?`;
      const lead = new RegExp(String.raw`^as\s+an?\s+(free|minor|move|standard)\s+action(?:\s+(once per (?:turn|round)))?\s*,?\s*you\s+can\s+(?:cast|use)\s+${NAME}$`, 'i').exec(rest);
      const trail = lead ? null : new RegExp(String.raw`^you\s+can\s+(?:cast|use)\s+${NAME}\s+as\s+an?\s+(free|minor|move|standard)\s+action(?:\s+(once per (?:turn|round)))?$`, 'i').exec(rest);
      const hit = lead ? { action: lead[1], budget: lead[2], name: lead[3] } : trail ? { action: trail[2], budget: trail[3], name: trail[1] } : null;
      if (hit && !/\bclass feature\b|\bsecond wind\b/i.test(hit.name)) {
        effects.push({
          kind: 'grantedAction', action: hit.action.toLowerCase() as 'free' | 'minor' | 'move' | 'standard',
          power: hit.name.trim().toLowerCase(), effects: [], duration: clock,
          ...(/turn/i.test(hit.budget ?? '') ? { oncePerTurn: true } : /round/i.test(hit.budget ?? '') ? { oncePerRound: true } : {}),
          who: 'self',
        });
        return;
      }
    }
    // 0.8.330 (Curse of the Bloody Fangs, Curse of the Black Frost): "Until the effect ends, you can use a minor action once
    // per round, starting on your next turn, to deal 1d10 damage to the target …" — a permission whose clock the grammar
    // cannot read (the effect is the curse on the TARGET, which the user's grant would have to end with) and which
    // starts only next turn. Read by the readers below it was damage dealt NOW, on every use of the card. Nothing is
    // applied; the clause is reported whole.
    if (/\b(?:can|may)\s+(?:take|use)\s+an?\s+(?:free|minor|move|standard)\s+action\b[^.;]*?\bto\s+\S/i.test(clause)
      && ((/^\s*until\b/i.test(clause) && !dm0) || /\bstarting (?:on|with|at) your next turn\b/i.test(clause))) {
      notAutomated.push(norm(clause).replace(/[.]+$/, ''));
      return;
    }
    // An ACTION cost only makes a permission when the text also says how long the permission stands ("Once
    // per round…", "until the end of the encounter"). Without one, "one of your allies can take a free
    // action to make a melee basic attack" is the swing itself, and the basic-attack rule below owns it
    // (Commander's Strike). A POINT cost is always a cost — nothing else can read it.
    // GRIND w14: the budget may sit between the action and what it buys — "you can use a minor action ONCE PER
    // ROUND to command one of your summoned creatures" (Full Pack, Animal Clan, Wildfire Aura).
    const pay = ((clock || once) && /\b(?:can|may)\s+(?:take|use|spend)\s+an?\s+(free|minor|move|standard)\s+action\s+(?:once per round\s+)?to\s+(.+)$/i.exec(clause))
      || /\b(?:can|may)\s+spend\s+(\d+|one|two|three)\s+power\s+points?\s+to\s+(.+)$/i.exec(clause);
    const isPoints = !!pay && /power\s+points?/i.test(pay[0]);
    // "you can use your second wind as a minor action" under a clock: the same permission said backwards.
    // S6 (stance.entry): "you can shift half your speed and make a melee basic attack as a standard action"
    // (Quicksilver Stance), "can shift 2 squares as a move action" (Swift Panther Rage) — under a clock any verb is
    // a permission, not an act to take now.
    // GRIND w14 (resource.usage): "ONCE PER ROUND, you can make a melee basic attack as a minor action."
    // (Quicksilver Blade) prints no clock — the budget IS the clock, and it is exactly the field this effect
    // carries. Without it the permission was read as an act taken now: the stance handed out a free basic
    // attack the moment it was entered, with only the words "Once per round" reported.
    const asCostAny = !pay && (clock || once)
      // GRIND w20 (resource.actionEconomy): `.*?`, not `.+?` — the verb of the permission may stand ALONE.
      // "Until the end of your next turn, each target can shift as a minor action" (Dramatic Shift) has nothing
      // between "shift" and "as a minor action", so a body of at least one character never matched and the whole
      // sentence was reported. The bare verb is read as its own body ("you shift") by the move rule below.
      ? /\b(?:can|may)\s+((?:use|shift|teleport|move|fly|make|charge|stand|end|spend|push|pull|slide|repeat)\b.*?)\s+as\s+an?\s+(free|minor|move|standard)\s+action\b/i.exec(clause)
      : null;
    // A verb other than "use" is a permission only when the clock LEADS the clause ("Until the rage ends, you gain
    // a +2 bonus to speed and can shift 2 squares as a move action") or the card is a stance; "Each ally can shift
    // 4 squares as a free action and gains a +4 bonus until the end of your next turn" (Symphony of the Dark Court)
    // is a shift made now with the clock on the bonus. GRIND w14: a LEADING budget leads the clause the same way.
    const asCost = asCostAny && (/^use\b/i.test(asCostAny[1]) || (dm0 && dm0.s < asCostAny.index)
      || (onceAt && onceAt.index < asCostAny.index) || (!dm0 && ctx.lineDuration === 'stance')) ? asCostAny : null;
    // The permission read backwards is the verb phrase the cost is on; what the clause said before "can" ("you gain
    // a +2 bonus to speed and can shift 2 squares as a move action" — Swift Panther Rage) is its own rule.
    // ── 0.8.309: the same permission, handed to SOMEBODY ELSE and taken NOW ────────────────────
    //
    // "As a free action, each ally within 10 squares of you CAN SHIFT a number of squares equal to your Charisma
    // modifier and then spend a healing surge." (Inspiring Charge), "an ally within 5 squares of you CAN SHIFT 3
    // squares and make a basic attack against the target" (Victorious Smite), "Each target CAN CHARGE an enemy as
    // a free action" (Spirit of the Ram). 110 prod powers print one (61 shift, 18 move, 15 charge, 11 teleport, 7
    // fly); "each target" and "the target" are 36 of them.
    //
    // The reader above already models this shape — it is the permission with a CLOCK on it ("Until the end of
    // your next turn, each target can shift as a minor action"), and it builds the body by rewriting the
    // subject to "you" and parsing it with the whole ordinary grammar. The only thing the immediate case needed
    // was to be let through the clock gate. Without it these sentences fell to the subject-first readers, which
    // took the heal or the attack bonus and dropped the movement in silence.
    //
    // `now` is what separates the two at runtime: a clocked permission parks a card on the subject's bar for the
    // duration, an immediate one offers the action once, here. The body is the SUBJECT's, so the engine runs it
    // with that creature as the actor.
    const leadAction = /^\s*as\s+an?\s+(free|minor|move|standard)\s+action\s*,\s*/i.exec(clause);
    const grantNow = !pay && !asCost && !clock && !once
      ? new RegExp(String.raw`\b(?:can|may)\s+((?:shift|teleport|moves?|fly|flies|charge|walk)\b[\s\S]*)$`, 'i').exec(clause)
      : null;
    // The grantee is whatever the words before "can" name — and it must be somebody OTHER than the user, or this
    // is the ordinary "you can shift" the move grammar has always owned. A subject naming two creatures has no
    // single `who` and is left to the readers (and the notes) it had before.
    const grantHead = grantNow ? clause.slice(leadAction ? leadAction[0].length : 0, grantNow.index).trim() : '';
    const grantee = grantNow && !/\b(?:and|or)\b/i.test(grantHead) ? whoFrom(grantHead, ctx) : null;
    const grantBody = grantNow && grantee && grantee !== 'self'
      ? `you ${grantNow[1]}`.replace(/\s*,?\s*as an?\s+(?:free|minor|move|standard)\s+action\b/i, '')
      : null;

    const body = pay ? dropOnce(pay[2])
      // 0.8.330 (lane pn-wrong-auto-2 — Field of Alacrity: "allies adjacent to THE TARGET can shift as a minor action"): the
      // body's subject is "the target" only when the whole subject is ("the target can teleport 1 square" — Echoing Steps);
      // a subject that merely ENDS in the words is the grantee itself, which the granted card's "you" already is. Read as
      // "the target shifts", the card handed to each ally would have moved the enemy (granted cards act on the granting
      // power's target now).
      : asCost ? dropOnce(`${/(?:^|[,:;])\s*(?:the target|it)\s+$/i.test(clause.slice(0, asCost.index)) ? 'the target' : 'you'} ${asCost[1]}${clause.slice(asCost.index + asCost[0].length)}`)
      : null;
    if (grantBody && grantee) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      parseClause(grantBody, ctx, inner, innerNotes);
      // Only a COMPOUND grant is taken here, and only when the body read whole.
      //
      // A grant of ONE verb already has a home: the verb's own subject carries it ("The target can shift 1 square
      // as a free action" is `shift who: 'target'`; "one ally within 5 squares of you can charge the target" is
      // `charge {by, who}`), the engine moves that creature, and those readings are pinned. What none of them can
      // express is a SEQUENCE the granted creature performs — "can shift … AND THEN spend a healing surge", "can
      // shift 3 squares AND make a basic attack against the target with a +3 bonus" — because every effect in it
      // would need the same creature as its actor, and a per-effect `who` cannot say that: the shift was dropped
      // in silence and the surge or the attack was applied to whoever the next reader guessed. That is what this
      // takes, and it is the whole of what was missing.
      //
      // A body the grammar cannot take whole is reported, as before — never a granted action that does nothing.
      if (inner.length > 1 && innerNotes.length === 0) {
        const trailAction = /\bas an?\s+(free|minor|move|standard)\s+action\b/i.exec(grantNow![1]);
        const action = (leadAction?.[1] ?? trailAction?.[1])?.toLowerCase() as 'free' | 'minor' | 'move' | 'standard' | undefined;
        effects.push({ kind: 'grantedAction', now: true, ...(action ? { action } : {}), effects: inner, who: grantee });
        return;
      }
    }
    if (body) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      parseClause(body, ctx, inner, innerNotes);
      const head = clause.slice(0, (pay ?? asCost!).index);
      // 0.8.330 (lane pn-wrong-auto-2): a permission the grammar cannot read WHOLE is not granted — the clause is reported.
      //  - one that waits on an EVENT or a condition: "When an enemy moves into a square within 2 squares of the target …,
      //    you can make a ranged basic attack" (Dangerous Friends), "Until the mark ends, if the target makes an attack …,
      //    you can slide it 3 squares" (Roar of the Unbowed Beast), "you can use a minor action to push the target 1 square
      //    WHEN THE TARGET IS WITHIN 5 SQUARES OF YOU" (Hand of Caution), "you can use a free action to slide the target 1
      //    square WHENEVER YOU TAKE DAMAGE" (Ruinous Grasp), "… AS LONG AS you end the shift adjacent to a bloodied enemy"
      //    (Ambusher's Rage). Granted, the card stood on the bar usable at any moment, the condition lost.
      //  - one whose body is read in part: "you can shift 1 square INTO AN ADJACENT ENEMY'S SPACE and then push the enemy"
      //    (Inexorable Advance) — the card did half of what it prints, and to the wrong creature.
      // The clock and the budget words are the permission's own and are not conditions.
      const headBare = norm(dm0 && dm0.e <= head.length ? `${head.slice(0, dm0.s)} ${head.slice(dm0.e)}` : head);
      const CONDITION = /\b(?:if|when|whenever|each time|every time|the first time|the next time|as long as|unless|provided)\b|\b(?:that|who) (?:starts|ends|enters|leaves|moves|shifts|attacks|hits|misses|makes)\b/i;
      if (inner.length > 0 && (CONDITION.test(dropOnce(headBare)) || (CONDITION.test(body) && !inner.some(x => x.kind === 'when')) || innerNotes.length > 0)) {
        notAutomated.push(norm(clause).replace(/[.]+$/, ''));
        return;
      }
      if (inner.length > 0) {
        // 0.8.330 (lane pn-wrong-auto-2 — Strangling Shadow: "Until THE TARGET saves against this power, you can pull the
        // target 3 squares"): the permission's holder is the subject of "can" — "you" right before it is the user, whatever
        // creature the clock in front of it names. Read off the whole head, the clock's "the target" made the ENEMY the
        // holder of a card that pulled itself.
        const grantee = /(?:^|,)\s*you\s*$/i.test(head) ? 'self' : (whoFrom(head, ctx) ?? 'self');
        // …and the clock it names is the TARGET's: "until the target is no longer grabbed" (Spiked Shackles) is the
        // target's state, held to the user (`who: 'target'`, bound by the engine). "Until the target saves against this
        // power" has no clock the user's card can hold — a save-ends permission would be the USER's to save against: the
        // clause is reported.
        const clockNamesTarget = !!dm0 && /\b(?:the target|it)\b/i.test(clause.slice(dm0.s, dm0.e));
        if (grantee === 'self' && clockNamesTarget && clock === 'saveEnds') { notAutomated.push(norm(clause).replace(/[.]+$/, '')); return; }
        const grantClock = grantee === 'self' && clockNamesTarget && clock && typeof clock === 'object' && clock.kind === 'while' && clock.who === 'subject'
          ? { ...clock, who: 'target' as const } : clock;
        if (asCost) {
          const lead = dropOnce(norm(head)).replace(/\s*(?:,|and|but|then)\s*$/i, '').trim();
          // GRIND w20 (resource.actionEconomy): a lead that is only the CLOCK and the SUBJECT the permission was
          // granted to states no rule of its own — the clock is this effect's `duration` and the subject is its
          // `who`, both already read. Re-parsing it reported the phrase as unread: "Until the end of your next
          // turn, any ally adjacent to your spirit companion can shift as a minor action" (Lightning Panther
          // Spirit) came back with "Until the end of your next turn, any ally adjacent to your spirit companion"
          // noted beside a granted action that had said all of it. A lead carrying anything else — "you gain a +2
          // bonus to speed and can shift 2 squares as a move action" (Swift Panther Rage) — is parsed as before.
          if (lead && !/^(?:you|the target|it|he or she)$/i.test(lead)) {
            const leadEffects: Effect[] = [];
            const leadNotes: string[] = [];
            parseClause(lead, ctx, leadEffects, leadNotes);
            effects.push(...leadEffects);
            // The lead is spent only when it stated NOTHING of its own: it made no rule, it names the very
            // subject this granted action was handed to, and once its clock is taken out no verb is left in it.
            // "you gain a +2 bonus to speed and can shift 2 squares as a move action" (Swift Panther Rage) makes
            // a rule and is reported and applied exactly as before.
            const dl = durationMatch(lead);
            const leadBody = norm(dl ? `${lead.slice(0, dl.s)} ${lead.slice(dl.e)}` : lead).replace(/^[\s,]+|[\s,]+$/g, '');
            const spent = !!clock && leadEffects.length === 0 && whoFrom(lead, ctx) === grantee
              && !/\b(?:gains?|takes?|gets?|is|are|has|have|deals?|regains?|makes?|suffers?|becomes?|loses?|can|may|must|shifts?|moves?|slides?|pushe?s?|pulls?)\b/i.test(leadBody);
            if (!spent) notAutomated.push(...leadNotes);
          }
        }
        const action = (pay && !isPoints ? pay[1] : asCost ? asCost[2] : null)?.toLowerCase() as
          'free' | 'minor' | 'move' | 'standard' | undefined;
        const points = isPoints ? (SQUARE_WORDS[pay![1].toLowerCase()] ?? parseInt(pay![1], 10)) : undefined;
        effects.push({
          kind: 'grantedAction',
          ...(action ? { action } : {}),
          ...(points != null ? { pool: 'pp', points } : {}),
          effects: inner,
          ...(grantClock ? { duration: grantClock } : {}),
          ...(once ? { oncePerRound: true } : turnOnce ? { oncePerTurn: true } : {}),
          who: grantee,
        });
        return;
      }
    }
  }

  const spans: Span[] = [];
  /** Blanked from the residue but not hidden from the matchers. */
  const softSpans: Span[] = [];
  const cover = (s: number, e: number): void => { spans.push({ s, e }); };
  const covered = (s: number, e: number): boolean => spans.some(sp => s < sp.e && e > sp.s);
  // 0.8.339 (Mcsi0ZwR #3 — Surefooted Retort): "Reduce any pull, push, or slide from the triggering attack by a
  // number of squares equal to your Dexterity modifier" is a REDUCTION of the enemy's forced movement, not a slide the
  // rogue makes; the move grammar read "slide … a number of squares equal to your Dexterity modifier" and slid the
  // enemy 5. Reported whole, never moved.
  if (/\breduces?\b[^.;]*\b(?:pulls?|pushes|push|slides?)\b[^.;]*\bby\b/i.test(clause) && !covered(0, 1)) {
    notAutomated.push(norm(clause));
    cover(0, clause.length);
  }
  // 0.8.339 (u2vy6CKj — Unseen Shot): "You remain hidden if you have any cover or concealment." — an effect the
  // attack's reveal reads (`remainHidden`); the sentence had been reported and the shot gave the rogue away.
  {
    const rh = /^\s*you remain hidden(?: if you have (?:any )?cover or concealment)?\s*\.?\s*$/i.exec(clause);
    if (rh && !covered(0, 1)) {
      effects.push({ kind: 'remainHidden', ...(/cover/i.test(rh[0]) ? { ifCoverOrConcealment: true } : {}) });
      cover(0, clause.length);
    }
  }
  const before = effects.length;
  /** The words of this clause no reader claimed — what `notAutomated` reports (fail loud). */
  const residueOf = (): string | null => {
    const chars = clause.split('');
    for (const sp of [...spans, ...softSpans]) {
      for (let i = Math.max(0, sp.s); i < Math.min(chars.length, sp.e); i++) chars[i] = ' ';
    }
    const residue = norm(chars.join('').replace(/[.,;:()]/g, ' '));
    const substantive = residue.toLowerCase().split(/\s+/).filter(t => t.length >= 3 && !FILLER.has(t));
    return substantive.length > 0 ? residue : null;
  };

  const dm = durationMatch(clause);
  // S3: with no clock of its own the clause takes the line's ("This effect lasts until …").
  let dur = (dm ? durationFrom(dm.text, ctx) : null) ?? ctx.lineDuration ?? null;
  if (dm) cover(dm.s, dm.e);
  // An interrupt's "+4 to all defenses against the triggering attack" has
  // no printed clock: it lasts for that attack, i.e. this turn. SOFT-cover
  // only — other matchers still need to read the phrase.
  if (!dur && /\b(?:gains?|takes?)\s+an?\s*[+-]?\d+/i.test(clause)) {
    const t = /\bagainst (?:the|that|this|one|a single) (?:triggering |next )?(?:attack|enemy|creature|power)\b/i.exec(clause);
    if (t) { dur = 'thisTurn'; softSpans.push({ s: t.index, e: t.index + t[0].length }); }
  }
  // Wave 7 (move.speedAndModes): the same reading for a MOVEMENT the card granted a sentence earlier — "You shift
  // 2 squares. You ignore difficult terrain DURING THE SHIFT." (Windborne Step), "During this move, you ignore
  // difficult terrain." (Nomad's Rush), "During this movement, you ignore difficult terrain and gain a +5 bonus to
  // Acrobatics checks" (Graceful Step). The scope is a clock and it clocks the WHOLE clause, so the bonus riding
  // beside the mode lasts the movement too rather than falling to the encounter. Not under a predicate the
  // grammar cannot read — "If you are trained in Athletics, ignore difficult terrain during the shift" (Blade
  // Vault) still fails loud rather than granting the mode to everyone. Soft-covered: the matchers still see it.
  if (!dur && !/^\s*(?:if|unless|while|whenever|when)\b/i.test(clause.trim())) {
    const t = /\bduring (?:this|the|that|its|your) (?:move|movement|shift|charge|run|jump|teleport)\b/i.exec(clause);
    if (t) { dur = 'thisTurn'; softSpans.push({ s: t.index, e: t.index + t[0].length }); }
  }

  // Qualifiers ("before the attack", "as a free action") change nothing.
  // They are SOFT-covered: blanked from the residue, but still visible to
  // the matchers, so "make a melee basic attack as a free action" parses.
  for (const re of QUALIFIER_RES) {
    re.lastIndex = 0;
    for (const m of clause.matchAll(re)) softSpans.push({ s: m.index ?? 0, e: (m.index ?? 0) + m[0].length });
  }

  /** W3: is the verb at `i` DENIED by the words in front of it? "You don't grant combat advantage for the
   *  attack" (No Opening), "You never grant combat advantage" (Master of the Battlefield) — a denial is not a
   *  grant, and a rule that reads only the verb would claim the opposite of the sentence. */
  const deniedAt = (i: number): boolean =>
    new RegExp(String.raw`(?:${NEG}|never|no longer|rather than|instead of)\s*$`, 'i').test(clause.slice(0, i));

  /** Subject phrase preceding an index, back to the previous comma. */
  const subjectBefore = (i: number): string => {
    const head = clause.slice(0, i);
    const starts = [0];
    for (let k = 0; k < head.length; k++) if (head[k] === ',' || head[k] === ';') starts.push(k + 1);
    let j = starts.length - 1;
    // 0.8.308 (Howl of Fury): a comma-delimited ASIDE between the subject and its verb — "Each
    // enemy in the blast, OTHER THAN THE TARGET, takes thunder damage equal to your Constitution modifier" — is
    // not a new subject. Reaching back to the nearest comma found an empty subject, so the rider fell through to
    // the attack's own target (the one creature the sentence excludes) AND "Each enemy in the blast" was left
    // over and reported. The aside is stepped over and the span still ends where the verb begins, so every
    // caller's `cover(i - subj.length, …)` still blanks exactly the words the subject occupies.
    while (j >= 1 && head.slice(starts[j]).trim() === ''
      && SUBJECT_ASIDE.test(head.slice(starts[j - 1], starts[j] - 1).trim())) j -= 2;
    return head.slice(starts[Math.max(0, j)]);
  };
  // W8 (move.forcedSpecial): the subject of a SECOND verb begins at the joiner — "You shift a number of squares
  // equal to your Wisdom modifier AND pull the target adjacent to you" (Culling Out). Reaching back to the start
  // of the clause blanked the first movement's own words and the move reader, which runs after the forced one,
  // skipped it as already read. Only the movement grammar asks for this; elsewhere `subjectBefore` is unchanged.
  const moverBefore = (i: number): string => {
    const rest = subjectBefore(i);
    const j = /(?:^|\s)(?:and(?:\s+then)?|or|then)\s+$/i.exec(rest);
    return j ? rest.slice(j.index + (/^\s/.test(j[0]) ? 1 : 0)) : rest;
  };
  /** S3: a subject that names the SWING rather than a creature ("the attack deals …", "your weapon
   *  attacks deal …") — the damage still lands on the target, and the phrase carries no other rule, so
   *  it is soft-covered instead of reported. A subject naming a creature is left alone. */
  // S8a (resource.pactBoon / damage.extraDice): "your avenger encounter attack powers deal 3 extra psychic damage"
  // (Ioun's Irrefutable Logic and the avenger feat powers, 12 cards) — a class word and a usage word scope the swing
  // too (`attackSubjectPredicate` reads them).
  const attackSubject = (subj: string): boolean =>
    new RegExp(String.raw`^(?:,?\s*)?(?:and\s+)?(?:the|this|that|your|its|his or her)?\s*(?:(?:${CLASS_RE})\s+)?(?:(?:encounter|daily|at-will)\s+)?(?:secondary |primary |weapon |implement |melee |ranged |close |area |basic |attack )*(?:attacks?|powers?)\s*$`, 'i').test(subj.trim());
  const withWho = <T extends { who?: EffectWho }>(e: T, w: EffectWho | null, fallback?: EffectWho): T => {
    const use = w ?? fallback;
    if (use) e.who = use;
    return e;
  };

  /** 0.8.308 (tracker vDb5q5zQ0LgmCvES5Exh): WHICH HAND the parenthetical right after a damage
   *  expression names — "1[W] damage (OFF-HAND WEAPON)" (25 cards), "2[W] (MAIN WEAPON)" (Eruption of Steel).
   *  The annotation has been stripped as a display qualifier since S8a, so every off-hand rider rolled the MAIN
   *  weapon's die and enhancement. Read POSITIONALLY, off the text that follows the expression, so a card that
   *  annotates both swings ("… damage (main weapon) and … damage (off-hand weapon)" — Two-Wolf Pounce) stamps
   *  each of them with its own hand instead of one guess for the clause. */
  // 0.8.309: ONE definition of the mark, shared with the compile path's own expression reader (`handMarkAt`,
  // powerMath.ts) — which is where the cahulak's "(off-hand end)" spelling was added.
  const handAfter = (end: number): 'main' | 'offHand' | undefined => handMarkAt(clause, end);


  // ── 0.8.308: "If you are raging, the thunder damage equals 3 + your Constitution modifier." ────
  // A whole sentence that RESTATES the packet before it under the rage predicate (Howl of Fury; Recuperating
  // Strike and Primal Vitality print the same shape for temporary hit points). The revised amount replaces the
  // printed one only while the stance is up, so the packet becomes a `when` with the original as its `else`.
  {
    const m = new RegExp(String.raw`^(?:and\s+)?if you are (?:raging|in a rage),?\s+the\s+[a-z' -]{0,40}?(damage|number of temporary hit points(?: you gain)?|temporary hit points)\s+equals?\s+(?:(\d+)\s*\+\s*)?(?:(one-?half|onehalf|half|twice)\s+)?(?:your\s+)?(${ABILITY_ALT})\s+modifier\b`, 'i').exec(clause.trim());
    if (m) {
      const isDamage = /damage/i.test(m[1]);
      const hostIdx = [...effects.keys()].reverse().find(i => effects[i].kind === (isDamage ? 'damage' : 'heal'));
      if (hostIdx != null) {
        const host = effects[hostIdx];
        const revise = { ...(m[2] ? { flat: parseInt(m[2], 10) } : {}), ability: ABILITY_WORDS[m[4].toLowerCase()], ...(m[3] ? { abilityFactor: /twice/i.test(m[3]) ? 2 : 0.5 } : {}) };
        const raged: Effect = host.kind === 'damage'
          ? { ...host, damage: { ...host.damage, ...revise } }
          : { ...(host as Effect & { kind: 'heal' }), ...(m[2] ? { flat: parseInt(m[2], 10) } : {}), ability: revise.ability };
        effects.splice(hostIdx, 1, { kind: 'when', predicate: { kind: 'self.stance', form: 'rage' }, then: [raged], else: [host] });
        cover(0, clause.length);
        return;
      }
    }
  }

  // ── the interrupt payloads of the roll reveal (S1) ─────────────────────
  // A reroll of the triggering attack ("reroll the attack roll", "the attacker
  // must reroll the attack", "the triggering enemy rerolls the attack roll");
  // a roll-twice ("roll twice and use either result"); a damage reduction
  // ("you take half damage from the triggering attack", "reduce the damage
  // by 5 + your Constitution modifier", "the damage is reduced to 0"); a
  // defense floor ("gain a Fortitude defense of 25 against a single attack").
  // The engine reads them off an interrupt's effect list at the stage they
  // belong to; none of them needs a clock.
  // 0.8.330 (lane pn-damage-interrupts): the saving throw's twins, read by the failed-save window (turns.ts) — "Reroll the
  // saving throw with a +2 power bonus" (Tymora's Luck, Extra Effort), "You can immediately reroll the saving throw you
  // just failed" (Eyes of Selûne), "The target rerolls the failed saving throw with a +4 power bonus" (Chauntea's
  // Blessing), "Reroll the save with a +2 bonus" (Infernal Respite); "Reroll the triggering attack roll or saving throw"
  // (Thief of Fortune) and "the ally rerolls the triggering roll" (Dread Blessing) are both rerolls, whichever roll it
  // was. "… and instead succeed on the saving throw" (Body over Mind, Savage Comeback), "The target succeeds on the death
  // saving throw" (Return from Death's Door), "is considered to have rolled a 20 for the death saving throw" (Hope Beyond
  // Death) make the failed save a success.
  // Each reads as the clause's own head (a subject, then the verb) and to the clause's end — a reroll named inside a
  // sentence about something else ("you can expend your send thoughts … to allow the ally to reroll the saving throw",
  // "… take psychic damage equal to his or her level to reroll the saving throw") has a cost or a condition the window
  // would skip, and stays a note.
  const USE_NEW = String.raw`(?:,?\s+(?:and|but)\s+(?:must\s+|you\s+must\s+)?use\s+the\s+(?:new|second)\s+result(?:,?\s+even\s+if\s+it'?s\s+lower)?|,\s+using\s+the\s+second\s+result(?:\s+even\s+if\s+it'?s\s+lower)?)?`;
  // (…or as the second half of the clause's own "and": "You lose a healing surge AND reroll the triggering roll" — Dark
  // Focus — where the cost before it is read and paid.)
  const SUBJ = String.raw`(?:^\s*|\band\s+)(?:(?:you|the ally|that ally|the target|the triggering ally)\s+)?(?:can\s+|must\s+|may\s+)?(?:immediately\s+)?`;
  const END = String.raw`(?=\s*(?:[.;]|$|,\s*and\b|\s+and\b))`;
  {
    const both = new RegExp(String.raw`${SUBJ}re-?rolls?\s+(?:the\s+)?(?:triggering\s+)?(?:attack roll or (?:the )?saving throw|roll)(?:\s+with\s+an?\s+\+(\d+)\s+(?:power\s+|racial\s+|untyped\s+)?bonus)?${USE_NEW}${END}`, 'i').exec(clause);
    if (both && !covered(both.index, both.index + both[0].length)) {
      cover(both.index, both.index + both[0].length);
      // A bonus on the reroll rides both rolls: 0.8.348 (D-REROLL) — the attack roll's reroll carries its own bonus
      // (`rerollAttack.bonus`, added to the new roll only); it had stayed a note.
      effects.push({ kind: 'rerollAttack', ...(both[1] ? { bonus: parseInt(both[1], 10) } : {}) });
      effects.push({ kind: 'rerollSave', ...(both[1] ? { bonus: parseInt(both[1], 10) } : {}) });
    }
    const save = new RegExp(String.raw`${SUBJ}re-?rolls?\s+(?:the|that|this|your)\s+(?:failed\s+|triggering\s+)?sav(?:ing throw|e)(?:\s+you just failed)?(?:\s+with\s+an?\s+\+(\d+)\s+(?:power\s+|racial\s+|untyped\s+)?bonus)?${USE_NEW}${END}`, 'i').exec(clause);
    if (save && !covered(save.index, save.index + save[0].length)) {
      cover(save.index, save.index + save[0].length);
      effects.push({ kind: 'rerollSave', ...(save[1] ? { bonus: parseInt(save[1], 10) } : {}) });
    }
    const ok = new RegExp(String.raw`(?:^\s*|\band\s+)(?:(?:you|the target|the ally|that ally)\s+)?(?:instead\s+)?succeeds?\s+on\s+the\s+(?:death\s+)?saving\s+throw${END}`, 'i').exec(clause);
    if (ok && !/\b(?:if|when|whenever|unless)\b[^.]*$/i.test(clause.slice(0, ok.index)) && !covered(ok.index, ok.index + ok[0].length)) {
      cover(ok.index, ok.index + ok[0].length);
      effects.push({ kind: 'autoSave' });
    }
    const as20 = new RegExp(String.raw`^\s*(?:(?:you|the target|the ally|that ally)\s+(?:is|are)\s+considered\s+to\s+have\s+rolled\s+a\s+20\s+(?:for|on)\s+the\s+(?:death\s+)?saving\s+throw|you\s+automatically\s+roll\s+a\s+20\s+on\s+the\s+(?:death\s+)?saving\s+throw)${END}`, 'i').exec(clause);
    if (as20 && !covered(as20.index, as20.index + as20[0].length)) {
      cover(as20.index, as20.index + as20[0].length);
      effects.push({ kind: 'autoSave', as20: true });
    }
  }
  // 0.8.348 (D-REROLL): the damage roll's reveal — "You reroll the damage and must use the second result" (Demonic
  // Bargain), "You reroll the damage and use either result" (Rageblood Armor), "Reroll the damage roll, and use the new
  // result" (Damage Gambit). The whole damage roll, as the clause's own head and to its end (a reroll of ONE die, of the
  // dice showing 1, or of an ally's roll stays a note); "either result" keeps the better roll, anything else the new one.
  {
    const m = new RegExp(String.raw`${SUBJ}re-?rolls?\s+(?:the|that|this|your)\s+(?:triggering\s+)?damage(?:\s+roll)?(?:,?\s+(?:and|but)\s+(?:you\s+)?(?:must\s+|can\s+|may\s+)?(?:use|take|keep)\s+(either\s+result|the\s+(?:higher|better)\s+(?:result|roll)|the\s+(?:new|second)\s+(?:result|roll))(?:,?\s+even\s+if\s+it'?s\s+lower)?)?${END}`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'rerollDamage', keep: m[1] && /either|higher|better/i.test(m[1]) ? 'higher' : 'second' });
    }
  }
  {
    // 0.8.348 D-RUNS (Cloak of Displacement: "The triggering attacker must reroll the attack roll and use the second
    // result"): the attacker named as such, and the "use the second result" tail the engine's reroll already keeps.
    const m = new RegExp(String.raw`\b(?:(?:the attacker|the triggering (?:enemy|creature|attacker)|the enemy|that enemy|that creature|the creature|you|the ally|that ally|the target)\s+(?:must\s+|can\s+|may\s+)?)?re-?rolls?\s+(?:the\s+|that\s+|its\s+|his or her\s+|your\s+)?(?:triggering\s+)?(?:attack(?:\s+roll)?|d20|die roll for the attack|attack die)\b${USE_NEW}`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      // 0.8.348 (D-REROLL): the reroll's own bonus, printed right after it — "with a +4 power bonus", "with a bonus (to
      // the attack) equal to your Wisdom modifier" (Death for Death), "adding your Intelligence modifier to it".
      const tail = clause.slice(m.index + m[0].length);
      const flat = /^\s+with\s+an?\s+\+(\d+)\s+(?:power\s+|racial\s+|untyped\s+|item\s+)?bonus(?:\s+to\s+(?:the|that|this)\s+(?:attack(?:\s+roll)?|roll))?/i.exec(tail);
      const byAbility = new RegExp(String.raw`^\s+(?:with\s+a\s+(?:power\s+)?bonus(?:\s+to\s+(?:the|that|this)\s+(?:attack(?:\s+roll)?|roll))?\s+equal\s+to\s+your\s+(${ABILITY_ALT})\s+modifier|,?\s*adding\s+your\s+(${ABILITY_ALT})\s+modifier\s+to\s+(?:it|the\s+(?:new\s+)?roll))`, 'i').exec(tail);
      const extra = flat ?? byAbility;
      // 0.8.351 (O-REROLL-B — Unintended Feint): "… and has combat advantage for it" — the new roll's combat advantage.
      const caTail = /^\s+and\s+(?:has|gains?|have)\s+combat\s+advantage\s+(?:for|on|with)\s+(?:it|the\s+reroll|that\s+roll)\b/i.exec(tail.slice(extra ? extra[0].length : 0));
      cover(m.index, m.index + m[0].length + (extra ? extra[0].length : 0) + (caTail ? caTail[0].length : 0));
      const ability = byAbility ? ABILITY_WORDS[(byAbility[1] ?? byAbility[2]).toLowerCase()] : undefined;
      effects.push({ kind: 'rerollAttack', ...(flat ? { bonus: parseInt(flat[1], 10) } : {}), ...(ability ? { bonusAbility: ability } : {}), ...(caTail ? { combatAdvantage: true } : {}) });
    }
  }
  {
    const m = /\b(?:you\s+(?:can\s+)?)?rolls?\s+(?:twice|two d20s?|two dice|the attack roll twice)\b(?:\s*(?:for|on) (?:the|this|that) (?:power's |attack )?(?:attack roll|attack|roll))?(?:\s*(?:,\s*)?and\s+(?:use|take|keep)\s+(?:either|the higher|the better|the best|whichever)\s+(?:result|roll|die|of the two(?: results)?))?/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'rollTwice' });
    }
  }
  {
    // 0.8.330 (lane pn-damage-interrupts — the "you take damage" interrupts are answered now): the spellings of the same
    // three payloads the corpus prints on those cards — "The triggering attack deals half damage to you" (Unerring
    // Parry), "You reduce the triggering damage to 0" (Wearing the Void), "The damage dealt to the target is reduced to 0"
    // (Radiant Armor), "The triggering ally takes no damage from the attack" (Bound by the Grave), "Reduce the triggering
    // attack's damage by your Intelligence modifier" (Elan Resilience, Reverent Mettle), "You reduce the damage of the
    // triggering attack by 5 + your level" (Endure Torment), "Reduce the damage the target would take by your Wisdom
    // modifier" (Dull Pain), "The damage against the target is reduced by 5" (Loving Sacrifice), "The damage the target
    // takes from the triggering attack is reduced by …" (Reactive Resistance).
    const half = /\b(?:you\s+|the ally\s+|that ally\s+|the target\s+|it\s+)?takes?\s+(?:only\s+)?half damage from (?:the|that|this|its|the triggering)\s+(?:triggering\s+)?(?:attack|enemy's attack)\b|\b(?:the\s+)?damage (?:from the triggering attack )?is (?:halved|reduced by half)\b|\breduces? (?:the|that|this) damage by half\b|\bthe triggering attack deals (?:only )?half damage to (?:you|the target|the ally|that ally)\b/i.exec(clause);
    const zero = /\b(?:the\s+)?damage (?:dealt to (?:the target|you|the ally|that ally) )?is reduced to 0\b|\breduces? (?:the|that|this) (?:triggering )?damage to 0\b|\b(?:you|the ally|that ally|the target|the triggering ally)\s+takes? no damage from (?:the|that|this) (?:triggering )?attack\b/i.exec(clause);
    // The amount: a number (never a die — "by 1d10 + your Constitution modifier" is not 1), an ability modifier, and a
    // number after the modifier ("by your Dexterity modifier plus 5" — Defensive Volley).
    const by = /\b(?:reduces?|reduce)\s+(?:the|that|this|any)\s+(?:triggering\s+(?:attack's\s+)?)?damage(?:\s+of the triggering attack)?(?:\s+(?:you|the target|the ally|that ally|it|he or she)\s+(?:would\s+)?takes?)?(?:\s+(?:from|dealt by) (?:the|that|this) (?:triggering )?(?:attack|enemy|enemy's attack))?(?:\s+(?:the triggering enemy|the enemy|it) (?:does|deals) to you)?\s+by\s+(?:an amount equal to\s+)?(\d+(?![\dd]))?(?:\s*\+\s*|\s+plus\s+)?(?:(?:your|its|his or her)\s+(strength|constitution|dexterity|intelligence|wisdom|charisma) modifier(?:\s*(?:\+|plus)\s*(\d+)(?![\dd]))?)?|\b(?:the\s+)?damage(?:\s+(?:against|dealt to) (?:the target|you|the ally|that ally))?(?:\s+(?:the target|the ally|that ally)\s+takes?(?:\s+from the triggering attack)?)? is reduced by\s+(?:an amount equal to\s+)?(\d+(?![\dd]))?(?:\s*\+\s*|\s+plus\s+)?(?:(?:your|its|his or her)\s+(strength|constitution|dexterity|intelligence|wisdom|charisma) modifier(?:\s*(?:\+|plus)\s*(\d+)(?![\dd]))?)?/i.exec(clause);
    // 0.8.330: an amount the reading stops short of — "by 10 + your PRIMARY ability modifier" (Life Shield), "your
    // Intelligence modifier × the number of allies" (Strength in Unity), "by your healing surge value" (Lucky Break) —
    // would reduce by the number alone; the clause stays a note.
    const byShort = by ? /^\s*(?:[+×*x]|plus\b|times\b|your\b|its\b|his\b|her\b|the\b|healing\b|\d|d\d)/i.test(clause.slice(by.index + by[0].length)) : false;
    // 0.8.330 (Weapon of Defense +1..+6, hero_not_automated: "Trigger: You take damage from a melee attack that hits you.
    // Effect: You take only half of the damage."; Death Shroud Aspect's "You take only half the damage."): the triggering
    // damage halved, said without naming the attack — only as the whole clause, so a split ("…takes only half of the
    // damage, and the other target takes the remainder") or a damage named after it is not this.
    // 0.8.330: "You take only half of the TRIGGERING damage." (Iron Defiance) is the same.
    const halfOf = half ? null : /^\s*(?:you|the ally|that ally|the target)\s+takes?\s+only\s+half\s+(?:of\s+)?the\s+(?:triggering\s+)?damage\s*[.;]?\s*$/i.exec(clause);
    const pick = half ?? halfOf ?? zero ?? (byShort ? null : by);
    if (pick && !covered(pick.index, pick.index + pick[0].length)) {
      if (half || halfOf) { const h = (half ?? halfOf)!; cover(h.index, h.index + h[0].length); effects.push({ kind: 'reduceDamage', half: true }); }
      else if (zero) { cover(zero.index, zero.index + zero[0].length); effects.push({ kind: 'reduceDamage', toZero: true }); }
      else if (by && !byShort) {
        const lead = parseInt(by[1] ?? by[4] ?? '', 10);
        const trail = parseInt(by[3] ?? by[6] ?? '', 10);
        const amount = Number.isNaN(lead) && Number.isNaN(trail) ? NaN : (Number.isNaN(lead) ? 0 : lead) + (Number.isNaN(trail) ? 0 : trail);
        const abilityWord = (by[2] ?? by[5] ?? '').toLowerCase();
        const ability = abilityWord ? ABILITY_WORDS[abilityWord] : undefined;
        if (!Number.isNaN(amount) || ability) {
          cover(by.index, by.index + by[0].length);
          effects.push({ kind: 'reduceDamage', ...(Number.isNaN(amount) ? {} : { amount }), ...(ability ? { ability } : {}) });
        }
      }
    }
  }
  {
    const m = /\b(?:you\s+)?gains?\s+an?\s+(Fortitude|Reflex|Will|AC|armor class)\s+(?:defense\s+)?of\s+(\d+)\s+against\s+(?:a single|one|the|that|this|the triggering)\s+(?:triggering\s+)?attack\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      const w = m[1].toLowerCase();
      const which: DefenseKey = w.startsWith('fort') ? 'fort' : w.startsWith('ref') ? 'ref' : w.startsWith('will') ? 'will' : 'ac';
      effects.push({ kind: 'defenseFloor', which, value: parseInt(m[2], 10), duration: 'thisTurn', who: 'self' });
    }
  }

  // ── S4 (resource.usage): the use is refunded ───────────────────────────
  // "This power is not expended." (Delusions of Loyalty), "The power isn't expended." (Symbol of Prayers
  // Recovered), "That power is not expended." (Staff of Power), "The triggering ally's attack is not
  // expended." (No Gambit Is Wasted). The refund's CONDITION is not a state of the actor or the target — it
  // is an outcome of the swing — so it is read here instead of by the leading-conditional grammar: "If this
  // attack drops a target to 0 hit points, …" (Dreadtheft), "If this hit reduces the target to 0 hit points,
  // …" (Distracting Team), "If the attack misses, …" (Just Punishment), "if you miss all targets" (Sword of
  // Kings), "If the attack hits, …" (Flattening Charge). With no condition printed the refund is
  // unconditional (`always`).
  {
    const m = /\b(this|that|the)\s+((?:triggering\s+)?(?:[a-z']+(?:'s|s')\s+)?)(?:power|attack)\s+(?:is\s+not|isn't|is\s+no\s+longer)\s+expended\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const head = clause.slice(0, m.index);
      const when: NotExpendedWhen =
        /\b(?:miss(?:es)?)\s+(?:all|every)\s+targets?\b|\bmisses every target\b/i.test(head) ? 'allMiss'
        : /\b(?:attack |hit |power )?(?:misses|miss with)\b/i.test(head) ? 'miss'
        : /\b(?:drops?|reduces?|reduce)\b[^.]{0,40}\bto 0 hit points\b/i.test(head) ? 'kill'
        : /\b(?:attack|power)\s+hits\b|\bif you hit\b/i.test(head) ? 'hit'
        : 'always';
      cover(when === 'always' ? m.index : 0, m.index + m[0].length);
      const which = /triggering/i.test(m[2]) ? 'triggering' : /^that$/i.test(m[1]) ? 'named' : 'this';
      effects.push({ kind: 'notExpended', which, ...(when === 'always' ? {} : { when }) });
    }
  }
  // 0.8.318 (round 3): the same refund said by its user — "You do not expend this power." (Two-Beast Strike's Miss).
  // The line it is printed on is its condition; the compiler reads that (a Miss line is "when the attack misses").
  {
    const m = /\byou\s+(?:do\s+not|don't|don’t)\s+expend\s+(?:this|the)\s+power\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && !/\bif\b/i.test(clause.slice(0, m.index))) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'notExpended', which: 'this' });
    }
  }

  // 0.8.351 (O-ITEMS — Twinned Spell, Brand of Death's Gate): the two regains the reader below got wrong.
  //   "You regain the use of and immediately use the triggering power." (Twinned Spell) — the triggering power back, then
  //        used again now (`usePower '$triggering'`); it had read "use" as a class name.
  //   "The first time you use this power each day, you regain the use of the power if it reduces the target to 0 hit
  //        points." (Brand of Death's Gate) — the card's own refund on a kill, once a day (`notExpended 'killOncePerDay'`);
  //        it had read as regaining ANY power, unconditionally.
  {
    const twin = /\b(?:you\s+)?regains?\s+the\s+use\s+of\s+and\s+(?:then\s+)?immediately\s+use\s+the\s+triggering\s+power\b/i.exec(clause);
    if (twin && !covered(twin.index, twin.index + twin[0].length)) {
      cover(twin.index, twin.index + twin[0].length);
      effects.push({ kind: 'regainPower', which: 'triggering', who: 'self' }, { kind: 'usePower', power: '$triggering' });
    }
    const brand = /\b(the first time you use this power each day,\s*)?you\s+regain\s+the\s+use\s+of\s+(?:the|this)\s+power\s+if\s+(?:it|this power|the attack|this attack)\s+(?:reduces|drops)\s+(?:the|a|its|your)\s+target\s+to\s+0\s+hit\s+points(?:\s+or\s+fewer)?\b/i.exec(clause);
    if (brand && !covered(brand.index, brand.index + brand[0].length)) {
      cover(brand.index, brand.index + brand[0].length);
      effects.push({ kind: 'notExpended', which: 'this', when: brand[1] ? 'killOncePerDay' : 'kill' });
    }
  }
  // ── S4 (resource.usage): a spent power comes back ──────────────────────
  // "You regain the use of this power." (Oath of Enmity), "you regain the use of a fighter encounter attack
  // power" (Fighter's Recovery), "you regain the use of an expended encounter power" (Orb of Invasive
  // Fortune), "You regain one encounter power you have already used." (Soul Burn), "You regain one martial
  // encounter attack power that you have expended" (Sign of Hope), "You regain the use of a daily utility
  // power you have used today." (Never at a Loss), "you regain one use of that power" (Avatar of Vice).
  {
    const m = new RegExp(String.raw`\bregains?\s+(?:(\d+|a|an|one|two|three)\s+)?(?:uses?\s+of\s+)?(?:the use of\s+)?(?:(\d+|a|an|one|two|three)\s+)?((?:[a-z'-]+\s+){0,5}?)power\b`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && !/\bpower points?\b/i.test(clause)) {
      const words = m[3].toLowerCase().split(/\s+/).filter(Boolean);
      const usage: Array<'encounter' | 'daily' | 'utility'> = [];
      let powerKind: 'attack' | 'utility' | undefined;
      let className: string | undefined;
      const keyword: string[] = [];
      let which: 'this' | 'named' | 'any' | 'triggering' = 'any';
      let ok = true;
      for (const w of words) {
        if (/^(?:the|your|an?|expended|used|spent|already|own)$/.test(w)) continue;
        else if (w === 'this') which = 'this';
        // 0.8.349 (D-ITEMS — Ring of the Radiant Storm): "the triggering power" is the power whose use fired the trigger.
        else if (w === 'triggering') which = 'triggering';
        else if (w === 'that') which = 'named';
        else if (w === 'encounter' || w === 'daily') usage.push(w);
        else if (w === 'attack' || w === 'utility') powerKind = w;
        else if (POWER_SOURCE_WORDS.includes(w)) keyword.push(w);
        else if (/^[a-z]{3,}$/.test(w)) className = w;
        else ok = false;
      }
      if (ok) {
        const subj = subjectBefore(m.index);
        cover(m.index - subj.length, m.index + m[0].length);
        const n = m[1] ?? m[2];
        const count = n && !/^(?:a|an|one)$/i.test(n) ? (SQUARE_WORDS[n.toLowerCase()] ?? parseInt(n, 10)) : 1;
        effects.push(withWho<Effect & { kind: 'regainPower' }>({
          kind: 'regainPower', which,
          ...(usage.length > 0 ? { usage } : {}),
          ...(powerKind ? { powerKind } : {}),
          ...(className ? { className } : {}),
          ...(keyword.length > 0 ? { keyword } : {}),
          ...(count > 1 ? { count } : {}),
        }, whoFrom(subj, ctx), 'self'));
      }
    }
  }

  // ── S4 (resource.usage): one MORE use of something already available ───
  // "Gain one additional use of Channel Divinity for this encounter." (Crusader's Weapon), "Gain an
  // additional use of your healing word power for this encounter." (Star of Corellon), "you gain one more
  // use of this power".
  {
    const m = /\b(?:gains?)\s+(?:(\d+|a|an|one|two)\s+)?(?:additional|more|extra)\s+uses?\s+of\s+(?:your\s+|the\s+|his or her\s+)?([^.;,]{2,48}?)(?:\s+(?:power|class feature))?\s+for this (encounter|day)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const n = m[1];
      const count = n && !/^(?:a|an|one)$/i.test(n) ? (SQUARE_WORDS[n.toLowerCase()] ?? parseInt(n, 10)) : 1;
      effects.push(withWho<Effect & { kind: 'extraUse' }>({
        kind: 'extraUse', power: norm(m[2]).toLowerCase(),
        ...(count > 1 ? { count } : {}),
        scope: /day/i.test(m[3]) ? 'day' : 'encounter',
      }, whoFrom(subj, ctx), 'self'));
    }
  }

  // ── S4 (resource.powerPoints): the point pool moves ────────────────────
  // "You regain 2 power points." (Alien Insight), "You regain 1 power point." (Psychic Leech), "Gain 2 power
  // points." (Paragon Power Points), "you spend 1 power point".
  {
    const m = /\b(regains?|gains?|loses?|spends?)\s+(\d+|a|one|two|three|four|five|six)\s+power points?\b/i.exec(clause);
    // "you CAN spend 1 power point TO …" is a cost, not a spend that happens — the grantedAction rule above
    // owns it, and when it could not read what the point buys the whole clause is reported rather than a
    // point silently leaving the pool (Psionic Skill).
    const isCost = m ? /\b(?:can|may)\s+$/i.test(clause.slice(0, m.index)) && /^\s+to\s+/i.test(clause.slice(m.index + m[0].length)) : false;
    if (m && !isCost && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const w = m[2].toLowerCase();
      const n = SQUARE_WORDS[w] ?? (w === 'a' ? 1 : parseInt(w, 10));
      effects.push(withWho<Effect & { kind: 'poolChange' }>(
        { kind: 'poolChange', pool: 'pp', change: /^(?:lose|loses|spend|spends)$/i.test(m[1]) ? -n : n },
        whoFrom(subj, ctx), 'self'));
    }
  }

  // ── S4 (resource.actionEconomy): an extra action ───────────────────────
  // "You gain an extra move action this turn." (Alien Insight), "You gain an extra standard action during
  // your next turn." (The Deluvian Hourglass), "You gain a move action that you must use before the end of
  // your turn." (Quicksilver Blade), "you gain an extra standard action" (Baldric of Time).
  {
    const m = /\bgains?\s+(?:an?\s+)?(?:(extra|additional)\s+)?(standard|move|minor)\s+action\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      const end = m.index + m[0].length;
      const tail = /^\s*(?:,\s*)?(?:this turn|during (?:your|the) (?:current|next|first) turn(?: of the encounter)?)/i.exec(clause.slice(end));
      if (tail) cover(end, end + tail[0].length);
      cover(m.index - subj.length, end);
      effects.push(withWho<Effect & { kind: 'regainAction' }>({
        kind: 'regainAction', action: m[2].toLowerCase() as 'standard' | 'move' | 'minor',
        ...(/next turn/i.test(tail?.[0] ?? '') ? { when: 'nextTurn' as const } : {}),
      }, whoFrom(subj, ctx), 'self'));
    }
    // 0.8.330 (Timeless Locket — eight sampled seatings: "Power (Daily): Minor Action. You take a standard action, which
    // you cannot use to make an attack."): a standard action taken now, said with "take", only as the whole clause and
    // only with its restriction — the bare "You take a standard action" is printed on immediate interrupts taken on
    // ANOTHER creature's turn (Uncanny Insight, Corellon's Grace), where a budgeted action is never spendable, so it is
    // left as it was. The restriction rides the action (`ActionBudget.standardNoAttack`): an attack, a charge, a grab
    // or a bull rush is not paid with it.
    const t = !m ? /^\s*you\s+take\s+a\s+standard\s+action\s*,?\s*which\s+you\s+(?:cannot|can't|can\s+not)\s+use\s+to\s+make\s+an?\s+attack\s*[.!]?\s*$/i.exec(clause) : null;
    if (t && !covered(0, clause.length)) {
      cover(0, clause.length);
      effects.push({ kind: 'regainAction', action: 'standard', who: 'self', noAttack: true });
    }
  }

  // ── S4 (item.consumableUsage): the charge is spent by consuming the item ──
  // "You drink the potion." (Potion of Clarity), "You drink this potion and lose a healing surge." (Potion
  // of Regeneration), "You apply the oil to one weapon." (Kinetic Oil), "You apply the poison to your melee
  // weapon or one piece of your ammunition." (Bloodroot Poison), "You apply the poison to a single handheld
  // object." (Dragon Bile).
  {
    // S4 (fix stage): "Touch this whetstone to a melee or ranged weapon you hold." (Whetstone of Venom,
    // Augmenting Whetstone), "rub the salve", "pour the oil" are the same family — a verb that spends the
    // item on something.
    const m = /\b(drinks?|applies|apply|touch(?:es)?|rubs?|coats?|smears?|pours?)\s+(?:the|this|that|an?)\s+(potion|elixir|oil|poison|draught|unguent|whetstone|salve|ointment|dust|powder)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      let end = m.index + m[0].length;
      const to = /^\s+to\s+(?:your\s+|a\s+|an\s+|one\s+|the\s+|five\s+|a single\s+)*(?:melee\s+or\s+ranged\s+|melee\s+|ranged\s+)?(weapon|piece of your ammunition|pieces of your ammunition|ammunition|handheld object|object|yourself)(?:\s+or\s+(?:your\s+|a\s+|an\s+|one\s+|five\s+|a single\s+)*(?:piece[s]? of your ammunition|ammunition|weapon|handheld object|object))?(?:\s+(?:that\s+)?you\s+(?:hold|wield|are wielding|are holding))?/i.exec(clause.slice(end));
      if (to) end += to[0].length;
      cover(m.index - subj.length, end);
      const noun = (to?.[1] ?? '').toLowerCase();
      const word = m[2].toLowerCase();
      const what = (word === 'potion' || word === 'elixir' || word === 'oil' || word === 'poison') ? word : 'other';
      const applyTo: 'weapon' | 'self' | 'object' | undefined =
        /weapon|ammunition/.test(noun) ? 'weapon' : /object/.test(noun) ? 'object' : /yourself/.test(noun) ? 'self' : undefined;
      effects.push(withWho<Effect & { kind: 'consume' }>({
        kind: 'consume', what,
        ...(applyTo ? { applyTo } : {}),
      }, whoFrom(subj, ctx), 'self'));
    }
  }

  // 0.8.331 (Blood Apricot: "You eat the apricot."; Stonemeal Biscuit "You eat the stonemeal biscuit", Dragon Powder "You
  // consume the powder"): eating or consuming the consumable is its use — the card's charge is spent by its usage.
  {
    const m = /^\s*(?:you\s+)?(?:eat|eats|consume|consumes)\s+(?:the|this|that|an?|one)\s+([a-z' -]{2,30}?)\s*(?=$|[.,;]|\s+and\b)/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'consume', what: 'other', who: 'self' });
    }
  }

  // ── S4 (skill.check): a skill check inside a power ─────────────────────
  // "You can make an Intimidate check against an enemy's Will defense." (Quickened Coercion), "Make a Bluff
  // check opposed by the target's Insight check." (Quick Change), "a creature that enters a square of this
  // ice must make a DC 11 Acrobatics check" (Water to Ice), "It can be climbed with an Athletics check (DC
  // 20 + one-half your level)." (Walls of Hestavar — the DC is text the sheet resolves, carried as written).
  {
    // 0.8.317 (E1): "the target must SUCCEED ON an Acrobatics check … or fall prone" (Fury of Gibbeth's Hit line) is the
    // same check — unread, its "or fall prone" tail knocked the target prone on every hit.
    // 0.8.351 (O-OPS-B, Safari 16.0–16.3): was one regex with `(?<!automatically\s)succeeds?` in its verb list. After
    // "can / must / can attempt to" that lookbehind always held, so the verbs are tried as the regex tried them: with
    // the auxiliary, then each bare verb, "succeeds" last and behind its test.
    const CHECK_TAIL = String.raw`\s+(?:a|an)\s+(?:DC\s+(\d+)\s+)?(${SKILL_ALT})\s+check\b`;
    const RE = new LookbehindFree([
      [new RegExp(String.raw`\b(?:can\s+|must\s+|can\s+attempt\s+to\s+)(?:makes?|rolls?|requires?|with|succeeds?\s+(?:on|at))${CHECK_TAIL}`, 'i')],
      [new RegExp(String.raw`\b(?:makes?|rolls?|requires?|with)${CHECK_TAIL}`, 'i')],
      [new RegExp(String.raw`\bsucceeds?\s+(?:on|at)${CHECK_TAIL}`, 'i'), notBehind(/automatically\s$/i, 14)],
    ]);
    const m = RE.exec(clause);
    // 0.8.317 (E1): "Until the end of the encounter, WHENEVER you make an Athletics check or an Endurance check, you
    // can roll twice" (Savage Effort, Spy's Focus) names the checks a standing benefit covers; no check is made when
    // the power is used. Read as one, its "or an Endurance check, …" tail became a failure branch.
    const standing = !!m && /\b(?:whenever|each time|every time|any time)\s+(?:you|an?\s+ally|each\s+ally|the target|it)\s+(?:can\s+)?$/i.test(clause.slice(0, m.index));
    // E1 fix round: "succeed on a <Skill> check" is a check to MAKE only as an obligation ("the target MUST succeed on
    // an Acrobatics check … or fall prone") laid on a creature the grammar knows. "When you use a healing power on an
    // ally or succeed on a Heal check to perform first aid …" (Medic's Amulet), "Trigger: You succeed on a Heal
    // check …" (River of Life Gloves) name an event, and "the ritualist must succeed on …" (Liar's Trinket) a creature
    // outside the fight: none of them is a check the power makes.
    const succeedForm = !!m && /succeeds?\s+(?:on|at)\s/i.test(m[0]);
    const obliged = succeedForm && /\bmust\s+succeeds?\s+(?:on|at)\s/i.test(m![0])
      && whoFrom(subjectBefore(m!.index), ctx) != null;
    if (m && !standing && (!succeedForm || obliged) && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      let end = m.index + m[0].length;
      const rest = clause.slice(end);
      // 0.8.317 (E1): "…an Acrobatics check THAT HAS A DC EQUAL TO 10 + your Charisma modifier + one-half your level or
      // fall prone" (Fury of Gibbeth) — the DC in words, carried as text the engine resolves on the user's numbers.
      // E1 fix round: the SHAPE, not one card's sentence — "that has / with / against / at a DC [equal to | of]" and a
      // sum of the terms the engine resolves on the user's numbers (`dcFromText`: a number, one-half your level, your
      // level, your <ability> modifier), in any order ("against a DC equal to 10 + one-half your level" — Goblin Oil).
      // A DC printed in words the engine cannot resolve ("a DC equal to the target's Will defense + 5" — Call for
      // Capitulation) is still carried as written, so the check is reported rather than made against a guessed number.
      const DC_TERM = String.raw`(?:\d+|your\s+(?:strength|constitution|dexterity|intelligence|wisdom|charisma)\s+modifier|(?:one-?half|half)\s+(?:of\s+)?your\s+level|your\s+level)`;
      const dcAfter = /^\s*\(\s*DC\s+([^)]{1,40})\)/i.exec(rest)
        ?? new RegExp(String.raw`^\s*(?:that has|with|against|at)\s+a\s+DC\s+(?:equal\s+to\s+|of\s+)?(${DC_TERM}(?:\s*\+\s*${DC_TERM})*)(?![a-z'])`, 'i').exec(rest)
        ?? /^\s*(?:that has|with|against|at)\s+a\s+DC\s+(?:equal\s+to|of)\s+((?:the\s+)?[a-z'][^,.;]{2,60}?)(?=\s+(?:or|to|and|if)\b|[,.;]|$)/i.exec(rest);
      if (dcAfter) end += dcAfter[0].length;
      // 0.8.309 (Dirty Tricks): the opponent may be somebody the power never targeted — "opposed by AN ADJACENT
      // ENEMY's passive Insight check" on a PERSONAL card. The possessive was a closed list of ways to say "the
      // target", so that spelling matched nothing and the sentence was reported; the check then had no DC and
      // failed loud. A possessive that names a creature the who grammar can resolve is now read into
      // `opposedBy.who`, and the engine picks the opponent from it (`resolveWho`) instead of from the target.
      // 0.8.317 (E1): "opposed by EACH TARGET's passive Insight check" (Confusing Blather) is the power's own targets'.
      const opposedHead = new RegExp(String.raw`^\s*opposed by\s+(?:the\s+)?(target's|its|his or her|your|that target's|each target's|a target's|the triggering enemy's|the triggering creature's|an? adjacent enemy's|one adjacent enemy's|an? adjacent creature's|an? enemy's|the enemy's)?\s*(passive\s+)?(${SKILL_ALT})(?:\s+checks?)?`, 'i').exec(rest);
      // 0.8.317 (E1): "opposed by a Bluff check that the target makes as a free action" (Anticipate Maneuver,
      // Faulty Memory) — the target rolls it. And "against each target's passive Insight" (Bastion of Words) is the
      // passive spelling of the same opposition. Unread, both checks had no DC.
      const opposedMade = opposedHead ? null : new RegExp(String.raw`^\s*opposed by\s+an?\s+(${SKILL_ALT})\s+check\s+(?:that|which)\s+(?:the target|each target|it|the enemy|that enemy|the creature)\s+makes?(?:\s+as\s+a\s+free\s+action)?`, 'i').exec(rest);
      // E1 fix round: the shape "against <whose> passive <Skill>" for any of the possessives the corpus prints for the
      // creature the power is aimed at — "against target's passive Perception" (Zealot's Veil), "against each target's
      // passive Insight" (Bastion of Words), "against that enemy's passive Perception check" (Shadowdancer's Cloak).
      const againstPassive = opposedHead || opposedMade ? null : new RegExp(String.raw`^\s*against\s+(?:the\s+|each\s+|a\s+|an\s+|that\s+|this\s+|one\s+)?(?:target's|enemy's|creature's|triggering enemy's|triggering creature's)\s+(passive)\s+(${SKILL_ALT})(?:\s+checks?)?`, 'i').exec(rest);
      const opposed: [string, string | undefined, string | undefined, string] | null = opposedHead
        ? [opposedHead[0], opposedHead[1], opposedHead[2], opposedHead[3]]
        : opposedMade ? [opposedMade[0], undefined, undefined, opposedMade[1]]
        : againstPassive ? [againstPassive[0], undefined, againstPassive[1], againstPassive[2]] : null;
      if (opposed) end += opposed[0].length;
      const opposedWho: EffectWho | null = !opposed ? null
        : /adjacent enemy/i.test(opposed[1] ?? '') ? 'oneAdjacentEnemy'
        : /adjacent creature/i.test(opposed[1] ?? '') ? 'oneAdjacentCreature'
        : /^an? enemy's$|^the enemy's$/i.test((opposed[1] ?? '').trim()) ? 'oneAdjacentEnemy'
        : null;
      const vs = /^\s*against\s+(?:an?\s+)?(?:enemy's|creature's|target's|the target's)?\s*(AC|Fortitude|Reflex|Will)\b(?:\s+defense)?/i.exec(rest);
      if (vs) end += vs[0].length;
      // 0.8.317 (E1, Sudden Leap): "against a DC determined by the target's size: 15 (Medium or smaller), 20 (Large),
      // 25 (Huge), or 30 (Gargantuan)" — a printed table, read off the opponent's size when the check is made.
      // E1 fix round: the shape, whoever's size and however the table is introduced ("determined by", "based on",
      // "depending on"); Sudden Leap is the one card in the corpus that prints it today.
      const bySizeText = /^\s*against\s+a\s+DC\s+(?:determined\s+by|based\s+on|depending\s+on)\s+(?:the\s+target's|its|the\s+creature's|each\s+target's|the\s+triggering\s+(?:enemy|creature)'s|that\s+(?:enemy|creature)'s)\s+size\s*:\s*((?:,?\s*(?:or\s+)?\d+\s*\([^)]{3,40}\))+)/i.exec(rest);
      let dcBySize: Partial<Record<CreatureSize, number>> | null = null;
      if (bySizeText) {
        const table: Partial<Record<CreatureSize, number>> = {};
        for (const row of bySizeText[1].matchAll(/(\d+)\s*\(([^)]+)\)/g)) {
          const named = (row[2].toLowerCase().match(/[a-z]+/g) ?? []).map(w => SIZE_WORDS[w]).filter((s): s is CreatureSize => !!s);
          if (named.length !== 1) continue;
          const at = SIZE_ORDER.indexOf(named[0]);
          const span = /or smaller/i.test(row[2]) ? SIZE_ORDER.slice(0, at + 1) : /or larger/i.test(row[2]) ? SIZE_ORDER.slice(at) : [named[0]];
          for (const s of span) table[s] = parseInt(row[1], 10);
        }
        if (SIZE_ORDER.every(s => table[s] != null)) { dcBySize = table; end += bySizeText[0].length; }
      }
      // 0.8.344 (SsOeLwRvZhOICiNhVotn #2 — Veiled Missile's "Cunning Sneak: You can make a Stealth check to
      // become hidden"; Shadow Boxer, Gloaming Cut, Fade from Sight, Shadow Steel Roll …): the check the card grants IS
      // the Hide check — its DC is each enemy's passive Perception and its result is being hidden (`hide`, run by the
      // engine's own Hide judgement). "to become hidden" was left unread and the check was made by hand. "… if you have
      // any cover or any concealment" relaxes what lets the user hide (`anyCover`); a check hidden "from" only some
      // enemies (Shadow in the Flock) is not this shape and stays as it was.
      let hide: { anyCover?: boolean } | null = null;
      if (/^stealth$/i.test(m[2]) && !dcAfter && !opposed && !vs && !dcBySize && m[1] == null) {
        const h = /^\s*to become hidden(\s+if you have (?:any )?(?:cover|concealment)(?:\s*,?\s*(?:or|and)\s+(?:any )?(?:cover|concealment))?)?(?=\s*(?:[.;,]|$|\b(?:after|and|before|as a free action)\b))/i.exec(clause.slice(end));
        if (h) { hide = h[1] ? { anyCover: true } : {}; end += h[0].length; }
      }
      cover(m.index - subj.length, end);
      // "…or fall prone" — the failure branch written as the clause's own tail (Water to Ice).
      const orTail = /^\s*,?\s*or\s+(.+)$/i.exec(clause.slice(end));
      const failure: Effect[] = [];
      if (orTail) {
        parseClause(orTail[1], ctx, failure, notAutomated);
        if (failure.length > 0) cover(end, clause.length);
      }
      const dcNum = m[1] ? parseInt(m[1], 10) : dcAfter && /^\d+$/.test(dcAfter[1].trim()) ? parseInt(dcAfter[1], 10) : undefined;
      const w = (vs?.[1] ?? '').toLowerCase();
      effects.push(withWho<Effect & { kind: 'skillCheck' }>({
        kind: 'skillCheck', skill: m[2],
        ...(dcNum != null ? { dc: dcNum } : dcAfter ? { dcText: norm(dcAfter[1]) } : {}),
        ...(dcBySize ? { dcBySize } : {}),
        ...(w ? { vs: (w.startsWith('fort') ? 'fort' : w.startsWith('ref') ? 'ref' : w.startsWith('will') ? 'will' : 'ac') as DefenseKey } : {}),
        ...(opposed ? { opposedBy: { skill: opposed[3], ...(opposed[2] ? { passive: true } : {}), ...(opposedWho ? { who: opposedWho } : {}) } } : {}),
        ...(failure.length > 0 ? { failure } : {}),
        ...(hide ? { hide } : {}),
      }, whoFrom(subj, ctx), 'self'));
    }
  }

  // ── S4 (misc.rollTable): the die a table is read off ───────────────────
  // "…move the clockwork bomb one square in a direction of your choosing and roll a d6." (Clockwork Bomb),
  // "Effect: You roll a d20." (Domino of Olladra). The rows follow as their own sentences ("On a roll of 6,
  // …") and join this table; a table printed with its rows inline is lifted whole before the split.
  {
    const m = /\brolls?\s+a\s+(d\d+)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const table = withWho<Effect & { kind: 'rollTable' }>(
        { kind: 'rollTable', die: m[1].toLowerCase(), rows: [] }, whoFrom(subj, ctx), 'self');
      // 0.8.331 (owed item 5): the sentence, so a table that never gets a row is reported (`parseEffectText`'s tail).
      ROLL_CLAUSE.set(table, norm(clause.slice(Math.max(0, m.index - subj.length))).replace(/[.]+$/, ''));
      effects.push(table);
    }
  }

  // ── S3 (damage.ongoingSpecial): "ongoing damage equal to 5 + your Strength modifier (save ends)" ──
  // The flat half and the ability half are both carried; the engine adds the modifier when it lands.
  for (const m of clause.matchAll(new RegExp(String.raw`\bongoing\s+((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage equal to\s+(?:(\d+)\s*\+\s*)?(?:(one-?half|onehalf|half|twice)\s+)?(?:your |its |his or her |the )?(${ABILITY_ALT})\s+modifier`, 'gi'))) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const subj = subjectBefore(i);
    // S8a (the compile stage's finding): "The target is slowed AND takes ongoing damage equal to 10 + your Dexterity
    // modifier (save ends both)" (Subtle Cut) — a subject that carries a condition of its own keeps it for the
    // condition rule; covering it swallowed the slow silently.
    const conjoined = /\b(?:and|,)\s*(?:takes?|gains?|suffers?|has|have)?\s*$/i.test(subj);
    cover(conjoined ? i : i - subj.length, i + m[0].length);
    const types = typesIn(m[1], ctx);
    effects.push(withWho<Effect & { kind: 'ongoing' }>(
      { kind: 'ongoing', amount: m[2] ? parseInt(m[2], 10) : 0, type: types.join(' and ') || 'untyped', ability: ABILITY_WORDS[m[4].toLowerCase()], ...(m[3]?{abilityFactor:/twice/i.test(m[3])?2:0.5}:{}) },
      whoFrom(conjoined ? subj.replace(/\b(?:is|are|becomes?)\b.*$/i, '') : subj, ctx), 'target'));
  }

  // ── S3 (damage.ongoingSpecial): the ongoing damage already on the subject changes ─────────────
  // "the ongoing damage increases to 10", "the ongoing damage increases by 5", "it can't make a
  // saving throw against the ongoing damage on that turn".
  {
    const chg = /\bthe ongoing damage increases (to|by) (\d+)\b/i.exec(clause);
    const noSave = /\b(?:can(?:'|no)?t|cannot)\s+make a saving throw against the ongoing damage\b/i.exec(clause);
    const pick = chg ?? noSave;
    if (pick && !covered(pick.index, pick.index + pick[0].length)) {
      const subj = subjectBefore(pick.index);
      cover(pick.index - subj.length, pick.index + pick[0].length);
      effects.push(withWho<Effect & { kind: 'ongoingChange' }>({
        kind: 'ongoingChange',
        ...(chg ? (/^to$/i.test(chg[1]) ? { to: parseInt(chg[2], 10) } : { by: parseInt(chg[2], 10) }) : { noSave: true }),
      }, whoFrom(subj, ctx), 'target'));
    }
  }

  // ── ongoing damage ("ongoing 5 acid damage (save ends)") ───────────────
  for (const m of clause.matchAll(/\bongoing\s+(\d+)\s+((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage\b/gi)) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    cover(i, i + m[0].length);
    const types = typesIn(m[2], ctx);
    // 0.8.330 (Acid Arrow, real-play telemetry): "Half damage, and ongoing 2 acid damage TO PRIMARY TARGET (save ends)" —
    // the recipient printed after the damage. The primary target is this stage's target on a primary line and the
    // creature the primary attack hit on a later stage (`whoFrom`); the words were left over and reported. One card.
    const to = /^\s+to\s+(?:the\s+)?primary\s+target\b/i.exec(clause.slice(i + m[0].length));
    if (to) cover(i + m[0].length, i + m[0].length + to[0].length);
    effects.push(withWho<Effect & { kind: 'ongoing' }>(
      { kind: 'ongoing', amount: parseInt(m[1], 10), type: types.join(' and ') || 'untyped' },
      to ? whoFrom('the primary target', ctx) : whoFrom(subjectBefore(i), ctx), 'target'));
  }

  // ── 0.8.330 (Furious Assault — the half-orc racial power, five hero seatings): the weapon / non-weapon pair ──
  // "The attack deals 1[W] extra damage if it's a weapon attack or 1d8 extra damage if it isn't." (Furious Assault),
  // "The triggering attack deals 1[W] extra damage if it is a weapon attack or 1d8 extra damage if it is not a weapon
  // attack, …" (Force of Balance), "The opportunity attack deals 1[W] extra damage if it's a weapon attack, or 1d8 …"
  // (Battle Blessing) — three cards. The first reading paid 1[W] on every hit and reported the rest; ONE packet now,
  // the second amount by default and the first behind `Predicate 'weaponAttack'` (the triggering attack in a trigger's
  // answer, else the power in flight).
  {
    const TERM = String.raw`(?:(\d+)\s*\[\s*W\s*\]|(\d+d\d+(?:\s*[+-]\s*\d+)?)|(\d+))`;
    const pair = new RegExp(String.raw`\b(?:deals?|takes?)\s+(?:an?\s+)?(?:extra\s+)?${TERM}\s+(?:extra\s+)?((?:[a-z]+\s+)?)damage\s+if\s+(?:it(?:'s|\s+is)|the attack is)\s+an?\s+weapon attack,?\s+or\s+(?:an?\s+)?(?:extra\s+)?${TERM}\s+(?:extra\s+)?((?:[a-z]+\s+)?)damage\s+if\s+it\s+(?:isn't|is not)(?:\s+an?\s+weapon attack)?\b`, 'i').exec(clause);
    if (pair && !dur && !covered(pair.index, pair.index + pair[0].length)) {
      const i = pair.index;
      const subj = subjectBefore(i);
      cover(i, i + pair[0].length);
      if (attackSubject(subj) || /^\s*(?:the|that)\s+(?:triggering|opportunity)\s+attack\s*$/i.test(subj)) softSpans.push({ s: i - subj.length, e: i });
      const amount = (w?: string, d?: string, f?: string) => ({
        ...(w ? { weaponDice: parseInt(w, 10) } : {}), ...(d ? { dice: d.replace(/\s+/g, '') } : {}), ...(f ? { flat: parseInt(f, 10) } : {}),
      });
      const weaponTypes = typesIn(pair[4], ctx);
      effects.push({
        kind: 'damage',
        damage: {
          ...amount(pair[5], pair[6], pair[7]), type: typesIn(pair[8], ctx), auto: true, extra: true,
          alternates: [{ predicate: { kind: 'weaponAttack' }, ...amount(pair[1], pair[2], pair[3]), ...(weaponTypes.length ? { type: weaponTypes } : {}) }],
        },
        who: 'target',
      });
    }
  }

  // ── S3 (damage.extraDice): extra damage riders ─────────────────────────
  // "the target takes 2d6 extra fire and radiant damage", "it takes 5 extra psychic damage",
  // "the attack deals 1d6 extra damage", "your weapon attacks deal 1[W] extra damage",
  // "Add an extra 1[W] damage", "it takes an extra 1d6 + Charisma or Constitution modifier damage".
  // The word "extra"/"additional" is what makes this rule the owner: without it the plain damage
  // rules below still own the clause. `extra` says the dice ride the attack, not a packet of their own.
  // S8a (damage.extraDice): "1[W] + Wisdom modifier damage PLUS 1d10 thunder damage" (Thunder and Echo, Cursed Dart,
  // Noxious Strike's "plus 5 poison damage" — 20 cards): the second packet is typed extra damage on the same swing;
  // "plus" is the word that makes it extra, so no subject is read.
  for (const m of clause.matchAll(new RegExp(String.raw`\b(takes?|deals?|dealing|adds?|plus)\s+(?:an?\s+)?(?:(extra|additional)\s+)?(?:(\d+)\s*\[\s*W\s*\]|(\d+d\d+(?:\s*[+-]\s*\d+)?)|(\d+))(?:\s*\+\s*(?:your\s+)?(?:(one-?half|onehalf|half|twice)\s+)?(?:your\s+)?(${ABILITY_ALT})(?:\s+or\s+(?:your\s+)?(${ABILITY_ALT}))?\s+modifier)?\s+(?:(extra|additional|more)\s+)?((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage\b`, 'gi'))) {
    const i = m.index ?? 0;
    const plus = /^plus$/i.test(m[1]);
    if (!m[2] && !m[9] && !plus) continue;              // no "extra": the plain damage rules own it
    if (covered(i, i + m[0].length)) continue;
    const subj = subjectBefore(i);
    // "the attack deals …" / "your attacks deal …": the subject is the swing, the damage lands on the
    // target — never read the subject as the recipient.
    const dealt = plus || /^(?:deal|deals|dealing|add|adds)$/i.test(m[1]);
    cover(dealt ? i : i - subj.length, i + m[0].length);
    if (dealt && attackSubject(subj)) softSpans.push({ s: i - subj.length, e: i });
    const abilities = [m[7], m[8]].filter(Boolean).map(a => ABILITY_WORDS[a.toLowerCase()]);
    // S3 (stage 2, damage.extraDice with a clock): "until the end of your next turn, your weapon attacks
    // deal 1[W] extra damage" (Memorable Action, Aggressive Action, Bloodied Enmity…) is a STANDING damage
    // rider for as long as the clock runs, not a packet that lands now: the same `Modifier.dice` shape the
    // flanking rider uses, scoped by what the subject says the attacks are. An ability term has no place on
    // a Modifier, so that spelling still falls through to the packet below.
    if (dur && dealt && attackSubject(subj) && abilities.length === 0) {
      const scope = subj.toLowerCase();
      const kinds = [...new Set(scope.match(/\b(?:melee|ranged|close|area)\b/g) ?? [])] as AttackKind[];
      const parts: Predicate[] = [];
      if (kinds.length > 0) parts.push({ kind: 'attackType', any: kinds });
      else if (/\bweapon\b/.test(scope)) parts.push({ kind: 'keyword', any: ['weapon'] });
      else if (/\bimplement\b/.test(scope)) parts.push({ kind: 'implement' });
      // S8a: "your avenger encounter attack powers" — the class and the usage the subject names.
      const cls = new RegExp(String.raw`\b(${CLASS_RE})\b`).exec(scope);
      if (cls) parts.push({ kind: 'power.class', any: [cls[1]] });
      const usage = /\b(encounter|daily|at-will)\b/.exec(scope);
      if (usage) parts.push({ kind: 'usage', any: [usage[1] === 'at-will' ? 'atWill' : usage[1] as 'encounter' | 'daily'] });
      // S8a: "…deal 3 extra psychic damage AGAINST YOUR OATH OF ENMITY TARGET" — the trailing scope is the rider's too.
      let tailLen = 0;
      {
        const tail = /^\s+(against\s+[^.;,]{3,60}?)\s*$/i.exec(clause.slice(i + m[0].length));
        const tp = tail ? predicateFrom(tail[1]) ?? scopePredicate(tail[1]) : null;
        if (tail && tp) { parts.push(tp); tailLen = tail[0].length; }
      }
      const predicate: Predicate = parts.length === 0 ? { kind: 'always' } : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
      if (tailLen) cover(i + m[0].length, i + m[0].length + tailLen);
      effects.push({
        kind: 'modifier',
        modifier: {
          source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'damage', type: 'untyped',
          value: m[5] ? parseInt(m[5], 10) : 0, predicate,
          ...(m[3] ? { dice: `${m[3]}[W]` } : {}), ...(m[4] ? { dice: m[4].replace(/\s+/g, '') } : {}),
        },
        duration: dur, who: 'self',
      });
      continue;
    }
    effects.push(withWho<Effect & { kind: 'damage' }>({
      kind: 'damage',
      damage: {
        ...(m[3] ? { weaponDice: parseInt(m[3], 10) } : {}),
        ...(m[4] ? { dice: m[4].replace(/\s+/g, '') } : {}),
        ...(m[5] ? { flat: parseInt(m[5], 10) } : {}),
        ...(abilities.length > 0 ? { ability: abilities[0] } : {}),
        ...(abilities.length > 1 ? { abilityAny: abilities } : {}),
        ...(m[6] ? { abilityFactor: /twice/i.test(m[6]) ? 2 : 0.5 } : {}),
        type: typesIn(m[10], ctx), auto: true, extra: true,
      },
    }, dealt ? 'target' : whoFrom(subj, ctx), 'target'));
  }

  // ── "takes N [type] damage" (auto damage riders) ───────────────────────
  // S3: with an ability term as well — "The target takes 1d6 + Intelligence or Charisma modifier fire
  // damage" (Infernal Wrath): the modifier is part of the expression, not a second packet.
  // S6 (stance.entry): "any enemy that starts its turn adjacent to you takes 1[W] damage" (Rain of Steel) — the
  // weapon-dice form of the same rider.
  for (const m of clause.matchAll(new RegExp(String.raw`\btakes?\s+(?:an?\s+(?:extra|additional)\s+)?(\d+\s*\[\s*W\s*\]|\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)(?:\s*\+\s*(?:your\s+)?(?:(one-?half|onehalf|half|twice)\s+)?(?:your\s+)?(${ABILITY_ALT})(?:\s+or\s+(?:your\s+)?(${ABILITY_ALT}))?\s+modifier)?\s+((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage\b`, 'gi'))) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const subj = subjectBefore(i);
    cover(i - subj.length, i + m[0].length);
    const abilities = [m[3], m[4]].filter(Boolean).map(a => ABILITY_WORDS[a.toLowerCase()]);
    const wd = /\[\s*W\s*\]/i.test(m[1]) ? parseInt(m[1], 10) : null;
    effects.push(withWho<Effect & { kind: 'damage' }>(
      { kind: 'damage',
        damage: {
          ...(wd != null ? { weaponDice: wd } : { dice: m[1].replace(/\s+/g, '') }),
          ...(abilities.length > 0 ? { ability: abilities[0] } : {}),
          ...(abilities.length > 1 ? { abilityAny: abilities } : {}),
          ...(m[2] ? { abilityFactor: /twice/i.test(m[2]) ? 2 : 0.5 } : {}),
          // 0.8.308: "…takes 1[W] damage (off-hand weapon)" (Whirling Rend, Ruffling Sting).
          ...(handAfter(i + m[0].length) ? { hand: handAfter(i + m[0].length) } : {}),
          type: typesIn(m[5], ctx), auto: true },
      },
      whoFrom(subj, ctx), 'target'));
  }

  // ── "takes damage equal to your Strength modifier" ─────────────────────
  // S3: the same sentence with the ability halved or doubled (damage.halfAbility: "damage equal to
  // twice your Constitution modifier", "equal to onehalf your Strength modifier"), with a flat head
  // (damage.extraDice: "extra damage equal to 2 + your Dexterity modifier") or with two abilities to
  // choose between (damage.eitherAbility). "the attack deals …" names the swing, not the recipient.
  // 0.8.308: "suffer" is the same verb (Earthen Hail, Earthen Vanguard, Earthen Fortress: "enemies in a blast 3
  // that includes the target SUFFER damage equal to your Constitution modifier").
  // Update 2 (Track G, G-d): "you deal damage TO YOUR ORIGINAL TARGET equal to your Constitution modifier" (Hammer Rhythm,
  // Scimitar Dance) — the recipient said between the noun and the amount is the target the sentence already aims at.
  for (const m of clause.matchAll(new RegExp(String.raw`\b(takes?|deals?|suffers?)\s+(?:an?\s+)?(?:(extra|additional)\s+)?((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage(?:\s+to\s+(?:your original target|the original target|the target|that (?:enemy|creature|target)|it))?\s+equal to\s+(?:(\d+)\s*\+\s*)?(?:(one-?half|onehalf|half|twice)\s+)?(?:your |its |his or her |the )?(${ABILITY_ALT})(?:\s+or\s+(?:your\s+)?(${ABILITY_ALT}))?\s+modifier`, 'gi'))) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const subj = subjectBefore(i);
    const dealt = /^(?:deal|deals)$/i.test(m[1]);
    // Coverage batch 1: "deal damage equal to your Constitution modifier TO EACH ENEMY WITHIN 2 SQUARES OF YOU" (Slashing
    // Tornado Rage) names its recipients after the amount; the rule aimed the damage at the target and dropped them.
    const to = dealt ? /^\s+to\s+((?:each|every|all)\s+(?:enem(?:y|ies)|all(?:y|ies)|creatures?)\b[^,;.]*?)(?=\s*(?:[,;.]|$))/i.exec(clause.slice(i + m[0].length)) : null;
    const toWho = to ? whoFrom(to[1], ctx) : undefined;
    cover(dealt ? i : i - subj.length, i + m[0].length + (to && toWho ? to[0].length : 0));
    if (dealt && attackSubject(subj)) softSpans.push({ s: i - subj.length, e: i });
    const abilities = [m[6], m[7]].filter(Boolean).map(a => ABILITY_WORDS[a.toLowerCase()]);
    // S2a: "takes psychic damage equal to your Charisma modifier" carries its type (misc.equalTo).
    effects.push(withWho<Effect & { kind: 'damage' }>(
      { kind: 'damage', damage: {
        ...(m[4] ? { flat: parseInt(m[4], 10) } : {}),
        ability: abilities[0],
        ...(abilities.length > 1 ? { abilityAny: abilities } : {}),
        ...(m[5] ? { abilityFactor: /twice/i.test(m[5]) ? 2 : 0.5 } : {}),
        type: typesIn(m[3], ctx), auto: true,
        ...(m[2] ? { extra: true } : {}),
      } },
      dealt ? (toWho ?? 'target') : whoFrom(subj, ctx), 'target'));
  }
  // 0.8.357 (Track G, G-h — Smite the Fallen: "you can deal damage to the target equal to half your level"): the count
  // arrives already worked out ("equal to 5": `substituteAbilityCounts` resolves "half your level" before the grammar
  // runs), so the amount is a bare number after "equal to".
  for (const m of clause.matchAll(/\b(takes?|deals?|suffers?)\s+(?:(extra|additional)\s+)?((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage(?:\s+to\s+(?:your original target|the original target|the target|that (?:enemy|creature|target)|it))?\s+equal to\s+(\d+)(?!\s*(?:\+|\d|d\d|x\b|times\b|or\b))\b/gi)) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const subj = subjectBefore(i);
    const dealt = /^(?:deal|deals)$/i.test(m[1]);
    cover(dealt ? i : i - subj.length, i + m[0].length);
    if (dealt && attackSubject(subj)) softSpans.push({ s: i - subj.length, e: i });
    effects.push(withWho<Effect & { kind: 'damage' }>(
      { kind: 'damage', damage: { flat: parseInt(m[4], 10), type: typesIn(m[3], ctx), auto: true, ...(m[2] ? { extra: true } : {}) } },
      dealt ? 'target' : whoFrom(subj, ctx), 'target'));
  }

  // ── bare damage expression ("5 acid damage", "2d6 + 3 fire damage") ────
  {
    const m = /^(?:and\s+)?(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage\b/i.exec(clause);
    if (m && !covered(0, m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({
        kind: 'damage',
        damage: { dice: m[1].replace(/\s+/g, ''), type: typesIn(m[2], ctx), auto: true },
      });
    }
  }

  // ── PC damage expression ("1[W] + Strength modifier fire damage",
  //    "2 + Intelligence modifier force damage" — Magic Missile) ─────────
  // S3: the same expression led by dice ("1d10 + Charisma or Constitution modifier damage" — Eldritch
  // Blast), with either of two abilities (damage.eitherAbility) or with the modifier halved or doubled
  // ("Half Strength modifier damage" — Reaping Strike's miss; damage.halfAbility).
  {
    const m = new RegExp(
      // S3 (stage 2): the either-of-two spelling that repeats the word ("Charisma modifier or Constitution
      // modifier fire damage" — Flames of the Smoking Crown, 77 elements) as well as the shared one.
      // 0.8.351 (B-RULES2): any number of either-or abilities ("twice Intelligence or Constitution or Wisdom or Charisma
      // modifier" — Adept Dilettante's widening of Chilling Cloud's 21st-level line; "X, Y, or Z modifier"), not two.
      String.raw`^(?:and\s+)?(?:(\d+)\s*\[\s*W\s*\]|(\d+d\d+)|(\d+))?\s*\+?\s*(?:(one-?half|onehalf|half|twice)\s+)?(?:your\s+)?(${ABILITY_ALT})(?:\s+modifier)?((?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)(?:your\s+)?(?:${ABILITY_ALT})\b)*)\s+modifier\s+((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage\b`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      const others = [...(m[6] ?? '').matchAll(new RegExp(String.raw`\b(${ABILITY_ALT})\b`, 'gi'))].map(x => x[1]);
      const abilities = [...new Set([m[5], ...others].filter(Boolean).map(a => ABILITY_WORDS[a.toLowerCase()]))];
      effects.push({
        kind: 'damage',
        damage: {
          ...(m[1] ? { weaponDice: parseInt(m[1], 10) } : {}),
          ...(m[2] ? { dice: m[2] } : {}),
          ...(m[3] ? { flat: parseInt(m[3], 10) } : {}),
          ability: abilities[0],
          ...(abilities.length > 1 ? { abilityAny: abilities } : {}),
          ...(m[4] ? { abilityFactor: /twice/i.test(m[4]) ? 2 : 0.5 } : {}),
          // 0.8.308: "1[W] + Strength modifier damage (off-hand weapon)" (Ruffling Sting, Two-Wolf Pounce).
          ...(handAfter(m.index + m[0].length) ? { hand: handAfter(m.index + m[0].length) } : {}),
          type: typesIn(m[7], ctx),
          auto: true,
        },
      });
    }
  }

  // ── S3 (damage.unreducible): the qualifier riding a damage clause ──────
  // "You take 5 damage, which can't be reduced in any way.", "If the target is a demon, this damage
  // ignores all resistances." The flags go on the damage this clause described (or, when the clause
  // only names the damage, on the last one the text produced).
  {
    const q = damageQualifiers(clause);
    if (q && !covered(q.s, q.e)) {
      const host = [...effects].reverse().find((x): x is Effect & { kind: 'damage' } => x.kind === 'damage');
      if (host) { cover(q.s, q.e); Object.assign(host.damage, q.set); }
    }
  }

  // ── S3: an additive damage term after the main expression ─────────────
  // "1[W] + Strength modifier damage + 1 damage for each enemy adjacent to you" (Great Cleave): the
  // trailing "+ N damage" is a term of its own, so the "for each …" count below qualifies only it and
  // not the whole expression. "2d8 + 4 damage" is one expression and is already covered by then.
  for (const m of clause.matchAll(/\+\s*(\d+d\d+|\d+)\s+((?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?)damage\b/gi)) {
    const i = m.index ?? 0;
    // 0.8.330 (Great Cleave, real-play telemetry): a Hit line's head ("1[W] + Strength modifier damage") is read
    // by the power compiler and cut off before the riders reach this grammar, so the term arrives as a clause of
    // its own that OPENS with the plus — "+ 1 damage for each enemy adjacent to you" — with nothing ahead of it
    // to extend. A leading "+" can only continue the attack's damage expression, so it is read as that extra
    // term (5 hit lines: Great Cleave, Storm Throw's "+ 1d8 lightning damage", Call of the Plague, Venomous
    // Bloodfang, Iron Tooth of Bloodlust). The sheet's number stops at the first "damage", so nothing counts twice.
    const leadsClause = clause.slice(0, i).trim() === '';
    if ((effects.length === before && !leadsClause) || covered(i, i + m[0].length)) continue;
    // 0.8.330 (review fix A3 — Orb of Darkest Defiling's Critical: "+2d6 damage, +2d8 damage when you use a power with
    // arcane defiling"; "+ 1d6 fire damage against bloodied targets"): the leading term is read only when it is the
    // whole clause, or when what follows is the "for each …" count read below. A term with anything else after it is
    // conditional on words this rule does not read — taken, it was unconditional extra damage on every hit (the Orb's
    // +2d8 on every crit) with its condition in a note. The clause is reported whole instead.
    if (effects.length === before && leadsClause) {
      const tail = clause.slice(i + m[0].length).replace(/[\s.;,]+$/, '').trim();
      if (tail && !/^for (?:each|every)\b/i.test(tail)) continue;
    }
    cover(i, i + m[0].length);
    const amt = m[1];
    effects.push({ kind: 'damage', damage: { ...(/d/i.test(amt) ? { dice: amt } : { flat: parseInt(amt, 10) }), type: typesIn(m[2], ctx), auto: true, extra: true } });
  }

  // ── S3 (damage.perTargetScaling): damage counted per creature or per square ──────────────
  // "1[W] + Strength modifier damage + 1 damage for each enemy adjacent to you" (Great Cleave),
  // "The attack deals 5 extra force damage for each target it hits" (Force Storm), "For each ally
  // within 2 squares of you, the target takes 1[W] extra damage (maximum 4[W] extra damage)" (Diamond
  // Blade of Victory), "a bonus to the damage roll equal to the number of squares you moved" — the
  // count multiplies the expression the clause already produced.
  {
    // 0.8.351 (O-LEADERS): "3 damage for each OF YOUR allies adjacent to it after the push" (Fury's Advance),
    // "1[W] extra damage for each of your allies adjacent to it at the end of the slide" (Warlord's Fury), Crushing
    // Despair, Bold Company — the "of your" spelling was not read, so the count was noted and the damage dealt once.
    const m = /\bfor (?:each|every)\s+(?:of your\s+)?(all(?:y|ies)|enem(?:y|ies)|creatures?|targets?|squares?)\b([^.;]{0,48}?)(?=[,.;]|$)|\bequal to the number of squares you moved\b/i.exec(clause);
    const host = [...effects].slice(before).reverse().find((x): x is Effect & { kind: 'damage' } => x.kind === 'damage');
    if (m && host && !covered(m.index, m.index + m[0].length)) {
      const noun = (m[1] ?? 'squares').toLowerCase();
      const tail = (m[2] ?? '').toLowerCase();
      const side = /^all/.test(noun) ? 'ally' : 'enemy';
      const within = /within (\d+) squares?/.exec(tail);
      type PerOf = NonNullable<DamageSpec['per']>['of'];
      const of: PerOf | null =
        /^squares?$/.test(noun) || /number of squares/i.test(m[0]) ? 'squaresMoved'
        : /^targets?$/.test(noun) || /\b(?:it hits|you hit)\b/.test(tail) ? 'targetHit'
        : /adjacent to (?:the target|it)\b/.test(tail) ? (side === 'ally' ? 'allyAdjacentToTarget' : 'enemyAdjacentToTarget')
        : /adjacent to (?:you|yourself)\b/.test(tail) ? (side === 'ally' ? 'allyAdjacentToSelf' : 'enemyAdjacentToSelf')
        : within ? (side === 'ally' ? 'allyWithin' : 'enemyWithin')
        : null;
      if (of) {
        cover(m.index, m.index + m[0].length);
        // "(maximum 4[W] extra damage)" caps how many times the expression counts.
        const cap = /\(maximum\s+(\d+)\s*(?:\[\s*W\s*\]|d(\d+))?[^)]*\)/i.exec(clause);
        let max: number | undefined;
        if (cap) {
          const per = host.damage.weaponDice ?? (host.damage.dice ? parseInt(host.damage.dice, 10) : host.damage.flat);
          const times = per && per > 0 ? Math.floor(parseInt(cap[1], 10) / per) : undefined;
          if (times && times > 0) { max = times; cover(cap.index, cap.index + cap[0].length); }
        }
        host.damage.per = { of, ...(within ? { within: parseInt(within[1], 10) } : {}), ...(max ? { max } : {}) };
      }
    }
  }

  // ── S3 (damage.type): the damage type is chosen, or substituted ────────
  // "3d8 + Constitution modifier damage (choose cold or radiant damage)" (Coldfire Vortex), "Choose
  // cold, fire, lightning, or thunder." (Closing Spell's Special line), "You also choose the power's
  // damage type: acid, cold, fire, lightning, or poison" (Dragon Breath); and the substitution half —
  // "deal poison damage instead of its normal damage type", "all damage dealt by this power is fire
  // damage".
  {
    const choose = new RegExp(String.raw`\bchoose\s+(?:the power's damage type:\s*)?((?:(?:${DAMAGE_TYPE_WORDS.join('|')})(?:\s*,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+)?)+)(?:\s+damage)?`, 'i').exec(clause);
    if (choose && !covered(choose.index, choose.index + choose[0].length)) {
      const any = [...new Set((choose[1].toLowerCase().match(new RegExp(DAMAGE_TYPE_WORDS.join('|'), 'g')) ?? []))];
      if (any.length > 0) {
        cover(choose.index, choose.index + choose[0].length);
        // "(choose cold or radiant damage)" annotates the expression this clause just rolled.
        const host = [...effects].slice(before).reverse().find((x): x is Effect & { kind: 'damage' } => x.kind === 'damage');
        effects.push({ kind: 'chooseDamageType', any, ...(host ? {} : {}) });
      }
    }
  }
  {
    const sub = new RegExp(String.raw`\b(?:all\s+)?damage(?:\s+dealt)?(?:\s+by (?:this|the) (?:power|attack))?\s+is\s+(?:instead\s+)?(${DAMAGE_TYPE_WORDS.join('|')})\b|\bdeals?\s+(${DAMAGE_TYPE_WORDS.join('|')})\s+damage instead of (?:its|the) normal damage type\b`, 'i').exec(clause);
    if (sub && !covered(sub.index, sub.index + sub[0].length)) {
      const subj = subjectBefore(sub.index);
      cover(sub.index - subj.length, sub.index + sub[0].length);
      effects.push(withWho<Effect & { kind: 'setDamageType' }>(
        { kind: 'setDamageType', type: [(sub[1] ?? sub[2]).toLowerCase()], ...(dur ? { duration: dur } : {}) },
        whoFrom(subj, ctx), 'self'));
    }
  }

  // ── 0.8.331: the surge paid on the ally's behalf (owed — Chauntea's Comfort) ──
  // "you can lose a healing surge on that ally's behalf, so the ally benefits from the healing but does not spend a
  // healing surge": answered once the ally's surge is spent through the owner's heal, the owner loses a surge and the
  // ally gets its own back — the ally healed, its surges untouched, the owner one down. Shared Healing ("… you or another
  // willing ally within 5 squares of you spends the healing surge instead") names a choice of payer and stays a note.
  {
    const bare = norm(clause).replace(/[.]+$/, '').trim();
    const m = /^(?:then\s+)?you (?:can|may) (?:lose|spend) a healing surge on (?:that|the) ally's behalf(?:,? so (?:that )?the ally benefits from the healing but does not spend a healing surge)?$/i.exec(bare);
    if (m && !covered(0, clause.length)) {
      cover(0, clause.length);
      effects.push({ kind: 'loseSurge', who: 'self' }, { kind: 'gainSurge', count: 1, who: 'triggeringAlly' });
    }
  }

  // ── 0.8.331: "the target can use its second wind and regain additional hit points equal to your Charisma modifier" ──
  // (5q7iSrscb83CUyYVhOXR #13 — Encouraging Boost): ONE act, the subject's own second wind (its once-per-
  // encounter use spent, a surge spent, +2 to all defenses until the start of its next turn — RC p.258) with the extra
  // hit points riding that heal (`secondWind.bonus`). The heal reader below had taken "regain additional hit points
  // equal to …" with the second wind as its subject's words: the ally regained the bare modifier and kept its wind.
  {
    const AMOUNT = String.raw`\d+d\d+(?:\s*[+-]\s*\d+)?|\d+`;
    const re = new RegExp(
      String.raw`\b(?:can\s+)?(?:use|uses)\s+(?:its|his or her|their|your)\s+second wind\s+and\s+(?:regains?|gains?)\s+(?:an?\s+)?(?:(?:additional|extra)\s+)?`
      // The sheet compiler substitutes the modifier it knows ("regains 2 hit points"), so the number is read too.
      + String.raw`(?:hit points\s+equal\s+to\s+(?:(?:your\s+)?(${ABILITY_ALT})\s+modifier|(\d+))|(${AMOUNT})(?:\s*\+\s*(?:your\s+)?(${ABILITY_ALT})\s+modifier)?\s+(?:additional\s+|extra\s+)?hit points)`, 'i');
    const m = re.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const abilityWord = m[1] ?? m[4];
      const amt = (m[2] ?? m[3])?.replace(/\s+/g, '');
      const bonus = {
        ...(amt ? (/d/i.test(amt) ? { dice: amt } : { amount: parseInt(amt, 10) }) : {}),
        ...(abilityWord ? { ability: ABILITY_WORDS[abilityWord.toLowerCase()] } : {}),
      };
      effects.push(withWho<Effect & { kind: 'secondWind' }>({ kind: 'secondWind', mode: 'use', bonus }, whoFrom(subj, ctx), 'self'));
    }
  }

  // ── healing ────────────────────────────────────────────────────────────
  // 0.8.308 (the leader-heal family): "The target can spend a healing surge and regain 1d6 additional hit
  // points" is ONE heal — a surge, plus an extra amount — not a surge heal beside a separate dice heal. Read
  // apart, the amount's reader covered the sentence from its subject and the surge half was silently lost, so
  // Healing Word, Inspiring Word, Ardent Surge, Majestic Word and Skald's Aura healed the extra dice and no
  // surge at all. Three spellings of the amount: in front of the noun ("1d6 additional hit points"), in front
  // with an ability rider ("1d6 + Charisma modifier additional hit points" — Majestic Word from 6th), and
  // after it ("additional hit points equal to your Charisma modifier" — the same card below 6th).
  {
    const AMOUNT = String.raw`\d+d\d+(?:\s*[+-]\s*\d+)?|\d+`;
    // 0.8.330 (Stanching Armor — two seatings: "You spend a healing surge and regain hit points equal to your surge value
    // + the armor's enhancement bonus", the bonus already a number): the surge's own hit points plus an amount, said as
    // "hit points equal to your (healing) surge value + N" — the same heal as "regain N additional hit points".
    const re = new RegExp(
      String.raw`\b(?:can\s+)?spends?\s+a\s+healing\s+surge\s+and\s+(?:regains?|gains?)\s+(?:an?\s+)?(?:additional\s+|extra\s+)?`
      + String.raw`(?:(${AMOUNT})(?:\s*\+\s*(?:your\s+)?(${ABILITY_ALT})\s+modifier)?\s+(?:additional\s+|extra\s+)?hit points`
      + String.raw`|(?:additional\s+|extra\s+)?hit points\s+equal\s+to\s+(?:your\s+)?(${ABILITY_ALT})\s+modifier`
      + String.raw`|hit points\s+equal\s+to\s+(?:your|his or her|its|their)\s+(?:healing\s+)?surge\s+value\s*(?:\+|plus)\s*(?:(${AMOUNT})|(?:your\s+)?(${ABILITY_ALT})\s+modifier)(?![\s\w]*(?:\+|plus)))`,
      'gi',
    );
    for (const m of clause.matchAll(re)) {
      const i = m.index ?? 0;
      if (covered(i, i + m[0].length)) continue;
      // 0.8.330: the surge-value spelling is not read inside a clause that pays an action point for the heal ("you may
      // spend an action point to allow an ally … to spend a healing surge and regain hit points equal to its surge value
      // + your Strength modifier" — Sacrificial Action): the grammar does not charge the point, and reading the heal
      // whole would hide that.
      if ((m[4] || m[5]) && /\baction point\b/i.test(clause)) continue;
      const subj = subjectBefore(i);
      cover(i - subj.length, i + m[0].length);
      const amt = (m[1] ?? m[4])?.replace(/\s+/g, '');
      const abilityWord = m[2] ?? m[3] ?? m[5];
      const ability = abilityWord ? ABILITY_WORDS[abilityWord.toLowerCase()] : undefined;
      effects.push(withWho<Effect & { kind: 'heal' }>(
        {
          kind: 'heal', surge: true,
          ...(amt ? (/d/i.test(amt) ? { dice: amt } : { amount: parseInt(amt, 10) }) : {}),
          ...(ability ? { ability } : {}),
        },
        whoFrom(subj, ctx), 'self'));
    }
  }
  // S2b: "regain 5 additional hit points", "regains an additional 5 hit points" (the second-wind and power-use riders).
  // S4 (resource.actionEconomy): "restore 10 hit points TO one ally within 2 squares of you" (Beacon of
  // Penance) names its recipient after the amount instead of before the verb — the same heal, said the
  // other way round.
  // 0.8.308: the amount may carry an ability rider — "regain 1d6 + Charisma modifier additional hit points"
  // (Majestic Word from 6th level, once the tier above has been swapped in). The dice and the modifier are
  // one amount, so the modifier rides the same heal instead of being lost or read as a second one.
  // 0.8.319 (Return to the Living): the singular — "You regain 1 hit point and can spend four healing surges".
  for (const m of clause.matchAll(new RegExp(
    String.raw`\b(?:regains?|heals?|(restores?))\s+(?:an?\s+)?(?:additional\s+|extra\s+)?(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)(?:\s*\+\s*(?:your\s+)?(${ABILITY_ALT})\s+modifier)?\s+(?:additional\s+|extra\s+)?hit points?\b`,
    'gi',
  ))) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const subj = subjectBefore(i);
    let end = i + m[0].length;
    let to: string | null = null;
    if (m[1]) {
      const t = /^\s+to\s+([^.;,]{2,60}?)(?=$|[.;,])/i.exec(clause.slice(end));
      if (t) { to = t[1]; end += t[0].length; }
    }
    cover(i - subj.length, end);
    const amt = m[2].replace(/\s+/g, '');
    const ability = m[3] ? ABILITY_WORDS[m[3].toLowerCase()] : undefined;
    effects.push(withWho<Effect & { kind: 'heal' }>(
      { kind: 'heal', ...(/d/i.test(amt) ? { dice: amt } : { amount: parseInt(amt, 10) }), ...(ability ? { ability } : {}) },
      whoFrom(to ?? subj, ctx), 'self'));
  }
  // ── S3 (heal.special, heal.surgeValue): the amount grammar behind "equal to …" ─────────
  // "regains hit points equal to 5 + your Charisma modifier", "equal to twice your Wisdom modifier",
  // "equal to his or her healing surge value, plus additional hit points equal to your Charisma
  // modifier", "gains temporary hit points equal to your healing surge value", "gains temporary hit
  // points equal to the damage it deals" (heal.special's transfer half).
  {
    // S3 (fix stage): "equal to the damage taken" / "the damage dealt" is the same amount grammar as
    // "the damage it deals" (Mantle of Faith, Vampiric Weapon — 9 elements).
    // S4 (resource.pactBoon): "equal to your level" is the pact-boon spelling (Dark One's Blessing) — the
    // subject's level, which only the engine knows, so it is carried as a factor rather than a number.
    // GRIND w4 (heal.special): four spellings of the same amount, all of them the substitution pass's or the
    // compendium's, not a new concept. (a) a BARE NUMBER — `substituteAbilityCounts` resolves "3 + one-half
    // your level" to "9" before the grammar runs, so "temporary hit points equal to 9" is what this reader
    // actually meets (Sellsword's Ploy, Body of Solid Oak, Vigorous Strike, Warforged Resolve, Death Is the
    // Source). (b) "equal" with the "to" missing (Energy Conversion). (c) a stray possessive before the count
    // ("equal to your 5 + your Constitution modifier", Primal Lion). (d) the fraction written as a figure
    // ("equal to 1/2 your level + your Constitution modifier", Hardened Spirit).
    const AMT = String.raw`equal (?:to\s+)?(?:(?:your|his or her|her|his|its|their|the target's|the)\s+)?(?:(\d+)\s*\+\s*)?(?:(one-?half|onehalf|half|1/2|twice)\s+)?(?:your |his or her |her |his |its |their |the target's |the )?(?:(${ABILITY_ALT})\s+modifier|(healing surge value|second wind value)(?:\s*\+\s*(?:your |his or her |its |the )?(${ABILITY_ALT})\s+modifier)?|the damage (?:(?:it|the attack)\s+deals|taken|dealt)|(level)|(\d+))(?:\s*\+\s*(\d+)\b)?`;
    // S3 (fix stage): a ceiling written in surge values — "up to twice your healing surge value" — is the
    // cap on the amount just read; the surge value is only known at the table, so the MULTIPLE is carried.
    const CAP = String.raw`^\s*,?\s*(?:up to|but no more than|to a maximum of)\s+(?:(twice|two times|one-?half|onehalf|half)\s+)?(?:your |his or her |her |his |its |their |the target's |the )?healing surge value`;
    const re = new RegExp(String.raw`\b(?:(regains?|heals?)\s+hit points|gains?\s+(?:a number of\s+)?temporary hit points)\s+${AMT}`, 'gi');
    for (const m of clause.matchAll(re)) {
      const i = m.index ?? 0;
      if (covered(i, i + m[0].length)) continue;
      const subj = subjectBefore(i);
      let end = i + m[0].length;
      // "…, plus additional hit points equal to your Charisma modifier" (Mass Cure Light Wounds).
      const plus = new RegExp(String.raw`^\s*,?\s*plus\s+(?:an?\s+)?(?:additional\s+|extra\s+)?hit points\s+${AMT}`, 'i').exec(clause.slice(end));
      if (plus) end += plus[0].length;
      // SB1 (Energizing Strike): "equal to one-half your level + your Charisma modifier" — the modifier
      // printed after the level had been left as a note, and the temp hp came out as half the level alone.
      const plusAbility = m[7] ? new RegExp(String.raw`^\s*\+\s*(?:your |his or her |its )?(${ABILITY_ALT})\s+modifier`, 'i').exec(clause.slice(end)) : null;
      if (plusAbility) end += plusAbility[0].length;
      const cap = new RegExp(CAP, 'i').exec(clause.slice(end));
      if (cap) end += cap[0].length;
      cover(i - subj.length, end);
      const abilityWord = m[4] ?? m[6] ?? plus?.[3] ?? plus?.[5] ?? plusAbility?.[1];
      const factorWord = m[3] ?? plus?.[2];
      effects.push(withWho<Effect & { kind: 'heal' }>({
        kind: 'heal',
        ...(m[1] ? {} : { asTempHp: true }),
        // GRIND w4: the bare number (m[8] / plus[7]) is the amount as surely as the "N + …" head is.
        // 0.8.308: a flat bonus on the END of the amount (m[9] / plus[9]) adds to it rather than being
        // dropped — "healing surge value + your Wisdom modifier + 2" (Healing Infusion: Curative Admixture
        // from 6th level, and its two siblings), where the head carries no number of its own.
        ...((m[2] ?? m[8] ?? m[9] ?? plus?.[1] ?? plus?.[7] ?? plus?.[9])
          ? {
            amount: [m[2], m[8], m[9], plus?.[1], plus?.[7], plus?.[9]]
              .reduce((sum, x) => sum + (x ? parseInt(x, 10) : 0), 0),
          } : {}),
        ...(abilityWord ? { ability: ABILITY_WORDS[abilityWord.toLowerCase()] } : {}),
        ...(factorWord && !(m[7] || plus?.[6]) ? { abilityFactor: /twice/i.test(factorWord) ? 2 : 0.5 } : {}),
        ...(m[7] || plus?.[6] ? { level: factorWord ? (/twice/i.test(factorWord) ? 2 : 0.5) : 1 } : {}),
        ...(m[5] || plus?.[4] ? { surge: true, noSurgeSpent: true } : {}),
        ...(/the damage (?:(?:it|the attack)\s+deals|taken|dealt)/i.test(m[0]) ? { ofDamage: 'triggeringAttack' as const } : {}),
        ...(cap ? { maxSurges: /twice|two times/i.test(cap[1] ?? '') ? 2 : /half/i.test(cap[1] ?? '') ? 0.5 : 1 } : {}),
      }, whoFrom(subj, ctx), 'self'));
    }
  }
  {
    // S3: "regains hit points as if it had spent a healing surge" heals the surge value and spends NO
    // surge (RC); "can spend a healing surge" spends one; "spends a healing surge but regains no hit
    // points" spends it for nothing (Lay on Hands, Death Ward).
    // S3 (fix stage): the whole as-if family — the subject spelled any of six ways, an "each" between the
    // subject and the verb ("as if you had each spent a healing surge", 3 elements), the gerund ("as if
    // spending a healing surge") and a COUNT of surges ("as if it had spent two healing surges", 11
    // elements): the surge value is healed that many times over and no surge is spent.
    // New synonym is limited to complete ordinary sentences: conditional
    // prefixes such as "the next ally who hits" require their own trigger.
    // 0.8.351 (O-GRAMMAR-A item 3 — No Surrender: "You regain enough hit points to bring you to half your maximum hit
    // points"): the heal up to the bloodied value. The card's trigger fired with its -2 read and this heal by hand.
    {
      const tb = /\b(?:regains?|heals?) enough hit points to (?:bring|restore|raise) (?:you|yourself|him|her|it|them|the target|that ally|the ally) (?:back )?(?:up )?to (?:one-half|half) (?:of )?(?:your|his or her|its|their) maximum hit points\b/i.exec(clause);
      if (tb && !covered(tb.index, tb.index + tb[0].length)) {
        const subj = subjectBefore(tb.index);
        cover(tb.index - subj.length, tb.index + tb[0].length);
        effects.push(withWho<Effect & { kind: 'heal' }>({ kind: 'heal', toBloodied: true }, whoFrom(subj, ctx), 'self'));
      }
    }
    const plainAsThough = /^(?:the target|the ally|you|one ally(?: within \d+ squares of you)?) regains? hit points as though (?:he or she|she|he|it|you|they|the target|the ally)\s*(?:had |has )?(?:each\s+)?(?:spent|spending)\s+(?:a|one|two|three|four|five|\d+)\s+healing surges?[.!]?$/i.test(clause.trim());
    const asIf = (!/\bas though\b/i.test(clause) || plainAsThough) ? /\bregains? hit points as (?:if|though) (?:he or she|she|he|it|you|they|the target|the ally)?\s*(?:had |has )?(?:each\s+)?(?:spent|spending)\s+(a|one|two|three|four|five|\d+)\s+healing surges?/i.exec(clause) : null;
    // 0.8.312 (schema 75, Iron Resurgence): "The target loses a healing surge and CAN THEN SPEND ONE OR TWO
    // healing surges" — a printed either/or that is the TARGET's to answer: one branch per count, each a surge
    // heal that spends that many surges (`surgeCount`) and heals the value that many times over; the window
    // opens for the target's seat (`decider: 'target'`), and every automatic path takes the first branch (one).
    {
      const m = /\b(?:can\s+)?(?:then\s+)?spends?\s+(a|one|two)\s+or\s+(two|three)\s+healing surges\b/i.exec(clause);
      if (m && !covered(m.index, m.index + m[0].length)) {
        const subj = moverBefore(m.index);
        cover(m.index - subj.length, m.index + m[0].length);
        const subjWho = whoFrom(subj, ctx) ?? whoFrom(subjectBefore(m.index), ctx);
        const low = SQUARE_WORDS[m[1].toLowerCase()] ?? 1;
        const high = SQUARE_WORDS[m[2].toLowerCase()] ?? 2;
        const branch = (n: number): Effect => withWho<Effect & { kind: 'heal' }>({ kind: 'heal', surge: true, ...(n > 1 ? { surgeCount: n } : {}) }, subjWho, 'self');
        const word = (n: number): string => n === 1 ? 'one healing surge' : `${n === 2 ? 'two' : 'three'} healing surges`;
        const who = subjWho ?? 'self';
        effects.push({
          kind: 'choose', who, then: [],
          options: [{ label: `Spend ${word(low)}`, then: [branch(low)] }, { label: `Spend ${word(high)}`, then: [branch(high)] }],
          ...(who === 'target' ? { decider: 'target' as const } : {}),
        });
      }
    }
    // 0.8.319 (JHJZx3oLKbH6ALC9KO4W — Return to the Living): "You regain 1 hit point and can spend FOUR
    // healing surges" — a count of surges spent at once, the surge value healed that many times over (`surgeCount`; a
    // sheet with fewer left spends what it has). One surge, and "one or two", are read above and below.
    {
      const m = /\b(?:can\s+)?(?:then\s+)?spends?\s+(two|three|four|five|six|\d+)\s+healing surges\b/i.exec(clause);
      const n = m ? (SQUARE_WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10)) : 0;
      if (m && n > 1 && !covered(m.index, m.index + m[0].length)) {
        const subj = moverBefore(m.index);
        cover(m.index - subj.length, m.index + m[0].length);
        const subjWho = whoFrom(subj, ctx) ?? whoFrom(subjectBefore(m.index), ctx);
        effects.push(withWho<Effect & { kind: 'heal' }>({ kind: 'heal', surge: true, surgeCount: n }, subjWho, 'self'));
      }
    }
    // 0.8.330 (Amulet of Life, two seatings — "Trigger: you spend a healing surge. Effect: You can spend an additional
    // healing surge."; Relentless Knight, Northlander Persistence, Eerie Resurgence): one MORE surge spent is a surge
    // spent — the same heal as "spend a healing surge".
    const spend = /\b(?:can\s+)?spends? (?:a|one|the|an additional|an extra|one additional|one extra) healing surge(?:\s*(?:,|but|and)\s*(?:but\s+)?regains? no hit points(?: from it)?)?/i.exec(clause);
    const asIfWord = (asIf?.[1] ?? 'a').toLowerCase();
    const asIfCount = SQUARE_WORDS[asIfWord] ?? (asIfWord === 'a' ? 1 : parseInt(asIfWord, 10) || 1);
    const pick = asIf ?? spend;
    if (pick && !covered(pick.index, pick.index + pick[0].length)) {
      // 0.8.309 (Inspiring Charge): WHICH WORDS this reader consumed and WHO it is about are two questions, and
      // conflating them lost a movement. "each ally … can shift a number of squares equal to your Charisma
      // modifier AND THEN spend a healing surge" has no comma, so the walk back to the start of the clause
      // blanked the shift's own words; the move reader, which runs later, skipped them as already spoken for and
      // the shift vanished with no effect and no note (the residue check saw nothing left over).
      //
      // The SPAN is `moverBefore`, the joiner-aware walk the movement grammar has used since W8: a second verb's
      // words begin at "and"/"and then", so everything before the joiner is left for the reader that owns it.
      // The SUBJECT is still the nearest creature phrase, which for a joined clause lives BEFORE the joiner —
      // taking it from the trimmed span alone named nobody and the heal fell through to the caster (Call the
      // Dead, Synostodweomer and Dramatic Intercession healed the wrong creature).
      // 0.8.330 (lane pn-wrong-auto-2 — Burden of Leadership: "YOU can spend a healing surge to allow that ally to regain hit
      // points as if he or she had spent a healing surge"): the user's surge is the price of the ally's heal — spent, for no
      // hit points of its own, before the ally heals. The ally was healed and the user's surge never spent.
      const price = asIf && spend && spend.index < asIf.index
        ? /\byou\s+(?:can\s+)?spend (?:a|one) healing surge\s+(?:to allow|and allow|so that|to let)\b/i.exec(clause) : null;
      if (price && !covered(price.index, price.index + price[0].length)) {
        cover(price.index, price.index + price[0].length);
        effects.push({ kind: 'heal', surge: true, noHitPoints: true, who: 'self' });
      }
      const subj = moverBefore(pick.index);
      cover(pick.index - subj.length, pick.index + pick[0].length);
      const subjWho = whoFrom(subj, ctx) ?? whoFrom(subjectBefore(pick.index), ctx);
      effects.push(withWho<Effect & { kind: 'heal' }>(
        asIf ? { kind: 'heal', surge: true, noSurgeSpent: true, ...(asIfCount > 1 ? { surgeCount: asIfCount } : {}) }
          : { kind: 'heal', surge: true, ...(/regains? no hit points/i.test(spend![0]) ? { noHitPoints: true } : {}) },
        subjWho, 'self'));
    }
  }
  // GRIND w4 (heal.special): the amount said BEFORE the noun instead of after it — "You gain 5 + your
  // Constitution modifier temporary hit points" (Relentless Surge, Ironstar Stance), "that ally gains 1d6 +
  // your Charisma modifier temporary hit points" (Peaceful Action). It is the same grant the "equal to …"
  // reader above takes, with the count in front; a die there is the heal's `dice` landing as temp hp.
  for (const m of clause.matchAll(new RegExp(String.raw`\bgains?\s+(?:an?\s+)?(?:additional\s+|extra\s+)?(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)(?:\s*\+\s*(?:your |his or her |her |his |its |their )?(${ABILITY_ALT})\s+modifier)?\s+(?:additional\s+|extra\s+)?temporary hit points`, 'gi'))) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const subj = subjectBefore(i);
    cover(i - subj.length, i + m[0].length);
    const amt = m[1].replace(/\s+/g, '');
    const ability = m[2] ? ABILITY_WORDS[m[2].toLowerCase()] : undefined;
    effects.push(withWho<Effect & { kind: 'heal' }>(
      /d/i.test(amt) ? { kind: 'heal', asTempHp: true, dice: amt, ...(ability ? { ability } : {}) }
        : ability ? { kind: 'heal', asTempHp: true, amount: parseInt(amt, 10), ability }
          : { kind: 'heal', tempHp: parseInt(amt, 10) },
      whoFrom(subj, ctx), 'self'));
  }

  // ── S3 (heal.surgeValue): surges gained and lost, and healing denied ───
  // "Each target regains a healing surge", "you lose a healing surge", "the target cannot regain hit
  // points until the start of your next turn".
  {
    // S8a: "you gain a healing surge" (Blood Drinker) is the regain said plainly.
    const m = /\b(regains?|gains?|loses?)\s+(?:(\d+|a|one|two)\s+)?(?:the use of (?:a|one) )?healing surges?\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const n = m[2] ? (SQUARE_WORDS[m[2].toLowerCase()] ?? (m[2].toLowerCase() === 'a' ? 1 : parseInt(m[2], 10))) : 1;
      effects.push(withWho<Effect & { kind: 'gainSurge' | 'loseSurge' }>(
        { kind: /^(?:re)?gain/i.test(m[1]) ? 'gainSurge' : 'loseSurge', ...(n > 1 ? { count: n } : {}) },
        whoFrom(subj, ctx), 'self'));
    }
  }
  // 0.8.331 (lane items-owed-1003 — Blood Apricot: "You lose a healing surge, bleeding onto the apricot, which absorbs your
  // blood and the healing surge."): the surge the user just lost is HELD by the item — a labelled state on the user
  // ('absorbed healing surge') that the item's other power reads ("Unless the apricot has absorbed a healing surge in the
  // past 12 hours", `predicateFrom`). "In the past 12 hours" is ruled as until the next extended rest (the delve's day:
  // `untilExtendedRest`). With no surge lost before it in the line, the clause is left unread (reported).
  {
    const m = /(?:,?\s*(?:bleeding|bleeds)\s+(?:onto|into|on)\s+(?:the|this|your)\s+([a-z' -]{2,30}?)\s*,)?\s*which\s+absorbs\s+(?:your\s+blood\s+and\s+)?the\s+healing\s+surge\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && effects.some(e => e.kind === 'loseSurge' && (e.who ?? 'self') === 'self')) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'condition', condition: 'custom', duration: 'untilExtendedRest', who: 'self', data: { label: ABSORBED_SURGE, text: `a healing surge absorbed${m[1] ? ` by the ${m[1].trim()}` : ''}` } });
    }
  }
  {
    // 0.8.353 (O-GRAMMAR-E item 2 — Life and Death Struggle: "Enemies within the zone cannot heal or regenerate"): the same state.
    const m = /\b(?:can(?:'|no)?t|cannot)\s+(?:regain hit points|heal or regenerate)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      effects.push(withWho<Effect & { kind: 'condition' }>(
        { kind: 'condition', condition: 'noHealing', duration: dur }, whoFrom(subj, ctx), 'target'));
    }
  }

  // ── S3 (heal.secondWind): second wind used, or its use regained ────────
  // "you or an ally within 5 squares of you can use second wind as a free action" (Platinum Blood
  // Smite), "Each target regains the use of his or her second wind" (Divine Vigor), "You regain your
  // second wind if you have already used it during this encounter" (Cold Steel Hurricane).
  {
    const m = /\b(regains?|uses?|can use)\s+(?:the use of\s+)?(?:his or her |her |his |their |your |its |the )?second wind(?:\s+as an?\s+(free|minor|move|standard) action)?/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      effects.push(withWho<Effect & { kind: 'secondWind' }>({
        kind: 'secondWind',
        mode: /^regain/i.test(m[1]) ? 'regain' : 'use',
        ...(m[2] ? { asAction: m[2].toLowerCase() as 'free' | 'minor' | 'move' | 'standard' } : {}),
      }, whoFrom(subj, ctx), 'self'));
    }
  }

  // ── vulnerable / resist (duration required; TRAIT text is standing) ────
  // "You gain resist 5 cold" on a racial trait or an item property has no
  // clock because it never ends: the feature compiler puts it on the
  // combatant. A power's "gain resist 5 fire" still needs its "until …".
  // S2a: "resistance to necrotic damage and radiant damage equal to 5" → "resist 5 necrotic and resist 5 radiant".
  // S3: "resistance to all damage equal to 3 + your Wisdom modifier" — the flat half and the ability
  // half are both carried (damage.vulnerableResist).
  // S3 (fix stage): the conjunct that REPEATS the noun — "resist necrotic and resist poison equal to 5 +
  // one-half your level" (Lich Resistances), "resistance to fire and resistance to poison equal to …"
  // (War Captain of Avernus), "resist radiant or resist necrotic" (Exposing Oath): 7 elements. The list
  // reads as one rule with two types; without the inner noun only the LAST conjunct was read.
  // 0.8.330 (lane pn-damage-interrupts — the "you take damage" interrupts answer before the damage lands now): "You
  // gain resist 10 to the triggering damage type until the end of the encounter" (Variable Resistance, Hosted
  // Resistance, Elemental Resilience, Demonscale), "Each target gains resist 5 to the triggering damage type …"
  // (Resist Energy), "The target gains resist 10 to the triggering damage type (or types) …" (Shadow of the Abyss),
  // "… gains resistance to the triggering damage type equal to your Intelligence modifier …" (Transmuter's Boon),
  // "… resistance to one of the triggering damage types equal to 6" (Demonic Ward). The type is the damage's, known
  // only when the answer is made (`type: 'triggering'`, effects.ts reads `EffectEnv.triggeringDamageTypes`).
  {
    const tr = new RegExp(String.raw`\bresist(?:ance)?\s+(?:(\d+)\s+|equal to\s+(\d+)\s+)?(?:to|against)\s+(?:one of\s+)?(?:the\s+)?triggering\s+damage\s+types?(?:\s*\(or types\)|\s+or\s+types)?(?:\s+equal to\s+(?:(\d+)\s*\+\s*)?(?:(?:your|its)\s+(${ABILITY_ALT})\s+modifier|(\d+)))?`, 'i').exec(clause);
    const value = tr ? parseInt(tr[1] ?? tr[2] ?? tr[3] ?? tr[5] ?? '0', 10) : 0;
    if (tr && dur && (value > 0 || tr[4]) && !covered(tr.index, tr.index + tr[0].length)) {
      const subj = subjectBefore(tr.index);
      const lead = /\b(?:gains?|has|have|grants?)\s+$/i.exec(subj);
      const head = lead ? subj.slice(0, subj.length - lead[0].length) : subj;
      const startAt = /\b(?:and|,)\s*$/i.test(head) ? tr.index - (lead?.[0].length ?? 0) : tr.index - subj.length;
      cover(startAt, tr.index + tr[0].length);
      effects.push(withWho<Effect & { kind: 'resist' }>(
        { kind: 'resist', value, type: 'triggering', ...(tr[4] ? { ability: ABILITY_WORDS[tr[4].toLowerCase()] } : {}), duration: dur },
        whoFrom(subj, ctx), 'target'));
    }
  }
  const resistEq = new RegExp(String.raw`\b(resist(?:ance)?|vulnerab(?:le|ility))\s+(?:to\s+)?((?:(?:resist(?:ance)?\s+|vulnerab(?:le|ility)\s+)?(?:to\s+)?[a-z]+(?:\s+damage)?(?:\s*(?:,|and|or)\s*)?)+?)\s+equal to\s+(?:(\d+)\b(?:\s*\+\s*(?:(one-?half|onehalf|half|twice)\s+)?(?:your |its )?(${ABILITY_ALT})\s+modifier)?|(?:(one-?half|onehalf|half|twice)\s+)?(?:your |its )?(${ABILITY_ALT})\s+modifier)`, 'i').exec(clause);
  if (resistEq && !covered(resistEq.index, resistEq.index + resistEq[0].length)) {
    const LIST_NOISE = new Set(['damage', 'and', 'or', 'to', 'resist', 'resistance', 'vulnerable', 'vulnerability']);
    const types = (resistEq[2].toLowerCase().match(/[a-z]+/g) ?? []).filter(w => !LIST_NOISE.has(w));
    const standing = !dur && ctx.who === 'trait';
    // 0.8.330 (review fix B2 — Burn Everything: "Your arcane fire powers IGNORE an amount of fire resistance equal to your
    // Intelligence modifier"): the resistance the user's attacks ignore is not one the user gains — read here it seated a
    // fire resistance on the wizard (worth 0 until the standing reader resolved the modifier). Left to the note.
    const ignored = /\bignor(?:e|es|ing)\b[^.;]*$/i.test(clause.slice(0, resistEq.index));
    if ((dur || standing) && types.length > 0 && !ignored) {
      const subj = subjectBefore(resistEq.index);
      // "the target is dazed AND GAINS vulnerability to …": the conjunct before it is a condition of its
      // own, so cover only the verb and the resistance phrase and leave the rest to the condition
      // grammar (S3).
      const lead = /\b(?:gains?|has|have|grants?)\s+$/i.exec(subj);
      const head = lead ? subj.slice(0, subj.length - lead[0].length) : subj;
      const startAt = /\b(?:and|,)\s*$/i.test(head) ? resistEq.index - (lead?.[0].length ?? 0) : resistEq.index - subj.length;
      cover(startAt, resistEq.index + resistEq[0].length);
      const kind = /^vulner/i.test(resistEq[1]) ? 'vulnerable' as const : 'resist' as const;
      // S3: "resistance to all damage equal to 3 + your Wisdom modifier" — the ability half rides too.
      const abilityWord = resistEq[5] ?? resistEq[7];
      const factorWord = resistEq[4] ?? resistEq[6];
      const one = (t: string): Effect => withWho<Effect & { kind: 'vulnerable' | 'resist' }>(
        { kind, value: resistEq[3] ? parseInt(resistEq[3], 10) : 0, type: t,
          ...(abilityWord ? { ability: ABILITY_WORDS[abilityWord.toLowerCase()] } : {}),
          ...(factorWord ? { abilityFactor: /twice/i.test(factorWord) ? 2 : 0.5 } : {}),
          duration: dur ?? 'permanent' }, whoFrom(subj, ctx), standing ? 'self' : 'target');
      // 0.8.330 (Illuminating Strike's augment 1): an "or" list is ONE type, picked by the user — the seat's options
      // window, the first printed type on every automatic path (the engine's convention for a printed type list).
      // A list joined both ways ("a and b or c") says neither: reported.
      const orList = types.length > 1 && /\bor\b/i.test(resistEq[2]);
      if (orList && /\band\b/i.test(resistEq[2])) notAutomated.push(norm(resistEq[0]));
      else if (orList) {
        effects.push({ kind: 'choose', who: 'self', then: [], options: types.map(t => ({ label: `${t} ${kind === 'resist' ? 'resistance' : 'vulnerability'}`, then: [one(t)] })) });
      } else for (const t of types) effects.push(one(t));
    }
  }
  // S3 (stage 2): the corpus writes this rider three ways — "you gain resist 5 psychic" (the number first),
  // "you have resist acid 5" (the type first, 90 elements) and "…and resist 10 radiant" (a second
  // resistance conjoined with no verb of its own, 168 elements). One rule reads all three.
  // S3 (fix stage): "ongoing" is a resistance target of its own in 4e — "you also gain resist 3 to ongoing
  // damage" (Superior Fortitude) — so it joins the type vocabulary beside `all`.
  // GRIND w5 (damage.vulnerableResist): two more ways the same rider is written. The ability half can ride
  // BETWEEN the number and the type — "the target gains VULNERABLE 5 + YOUR INTELLIGENCE MODIFIER to all damage"
  // (Word of Anathema) — the mirror of "vulnerability to all damage equal to 5 + your Intelligence modifier",
  // which the rule above already reads. And a second resistance can be joined by a bare COMMA instead of "and" —
  // "You gain resist 5 cold, RESIST 5 FIRE, and resist 5 thunder" (Versatile Resistance), "resist 15 fire, and
  // resist 15 radiant" (Angelic Nature): a list item with no verb of its own takes the subject of the item before
  // it, never the clause's fallback (which would move an ally's resistance onto the target).
  // GRIND w15: the noun spelled VULNERABILITY with a number after it — "the target gains vulnerability 5
  // to radiant damage until the end of your next turn" (Sign of Vulnerability, Burning Radiance, Venom
  // Master). The "equal to" rule above has read `vulnerab(?:le|ility)` since S3; this one listed only
  // `vulnerable`, so the same noun in the same family was read one way and lost the other.
  // GRIND w15: and the BARE list item, which has no verb at all — "Resist 10 to all damage." is a whole bullet of
  // Living Iron's benefit list. Admitted only when it IS the whole clause (nothing before the noun and nothing
  // after the type but "damage" and a clock), so a resistance named in the middle of a sentence still needs the
  // verb that says who gains it.
  let listWho: EffectWho | null = null;
  for (const m of clause.matchAll(new RegExp(
    String.raw`(?:^|\b(?:(?:gains?|have|has|grants?)\s+|and\s+)|,\s*)(vulnerab(?:le|ility)|resist(?:ance)?)\s+(?:(\d+)(\s*\+\s*(?:(one-?half|onehalf|half|twice)\s+)?(?:your |its )?(${ABILITY_ALT})\s+modifier)?\s+(?:to\s+)?(all|ongoing|${DAMAGE_TYPE_WORDS.join('|')})|(all|ongoing|${DAMAGE_TYPE_WORDS.join('|')})\s+(\d+))`, 'gi'))) {
    const i = m.index ?? 0;
    const standing = !dur && ctx.who === 'trait';
    if (covered(i, i + m[0].length) || (!dur && !standing)) continue;
    const bare = i === 0 && /^(?:vulnerab|resist)/i.test(m[0]);
    if (bare && !/^(?:\s+damage)?\s*[.,]?\s*(?:(?:until|while|during|for the rest of)\b.*)?$/i.test(clause.slice(i + m[0].length))) continue;
    const listItem = /^,/.test(m[0]);
    const subj = listItem ? '' : subjectBefore(i);
    // "The target is weakened AND gains vulnerable 5 + your Intelligence modifier to all damage" (Word of
    // Anathema): the conjunct before the joiner is a condition of its own — cover only the phrase, the way the
    // "equal to" rule above already does, so the condition grammar still reads it.
    // 0.8.365 (lane K2 — "Each ally in the burst gains a +2 power bonus to all defenses AND RESIST 5 radiant until …"): the
    // joiner is inside the match, so the subject phrase carried the bonus before it and covering it lost the bonus.
    const conjoined = /\b(?:and|or)\s+$/i.test(subj) || /^and\s/i.test(m[0]);
    cover(listItem || conjoined ? i : i - subj.length, i + m[0].length);
    const kind = /^vulner/i.test(m[1]) ? 'vulnerable' as const : 'resist' as const;
    // 0.8.330 (Anvil of Battle, Iron Redoubt): "you have resist 5 to all damage AGAINST THE TARGET'S ATTACKS" — the
    // scope was left over ("damage against the target's attacks") and the resistance answered every attacker.
    const vsTarget = kind === 'resist' ? /^(?:\s+damage)?\s+against\s+(?:the\s+target's|its)\s+attacks\b/i.exec(clause.slice(i + m[0].length)) : null;
    if (vsTarget) cover(i + m[0].length, i + m[0].length + vsTarget[0].length);
    // GRIND w15: the LAST item of the list is joined by ", and " and so matches on "and", not on the comma —
    // it is a list item all the same, with no subject of its own ("You gain resist 15 cold, …, AND RESIST 15
    // THUNDER until the end of the encounter" — Primordial Boon). Before w15's tail rule the tail was a clause
    // of its own and never reached here; now that it rides with its head, a null subject must take the item
    // before it rather than the clause fallback, which would have moved the seat's own resistance onto the target.
    const own = listItem ? null : whoFrom(subj, ctx);
    const who: EffectWho | null = own ?? listWho;
    listWho = who ?? (standing ? 'self' : 'target');
    effects.push(withWho<Effect & { kind: 'vulnerable' | 'resist' }>(
      { kind, value: parseInt(m[2] ?? m[8], 10), type: (m[6] ?? m[7]).toLowerCase(),
        ...(m[5] ? { ability: ABILITY_WORDS[m[5].toLowerCase()] } : {}),
        ...(m[4] ? { abilityFactor: /twice/i.test(m[4]) ? 2 : 0.5 } : {}),
        duration: dur ?? 'permanent', ...(vsTarget ? { against: 'target' as const } : {}) },
      who, standing ? 'self' : 'target'));
  }

  // pass69 (report wYR8UhPOKysFkfPyoTG5, Bone Crusher): a vulnerability that names no damage TYPE.
  //
  // Every rule above requires one, so "The target gains vulnerable 10 to weapon attacks (save ends)" compiled
  // to `effect: []` with the whole sentence in `notAutomated` — the card's most visible line, silently absent
  // at the table. Two shapes carry no type and still say exactly what they mean:
  //
  //   BARE — "the target gains vulnerable 5 damage until the end of your next turn" (Predator Action). A
  //   vulnerability with no type named is a vulnerability to ALL damage, which is what the engine has always
  //   read a missing type as (`conditions.ts`: `v.data?.damageType ?? 'all'`).
  //
  //   SCOPED TO A CLASS OF ATTACK — "to weapon attacks" (Bone Crusher, Killing Menace), "to attacks with the
  //   weapon keyword" (Glaring Wound), and "to YOUR attacks" (Deicidal Eye, Crushing Escape, Shadowbite
  //   Strike, Unseen Ambush, Guardian's Breath, Oath Bond), which means the attacks of the creature that
  //   applied it. Still all damage, but only out of an attack that answers the scope; the engine asks the
  //   packet what it came from (`DamageInput.attackClass`, `sourceId`) rather than inferring it.
  //
  // A scope this grammar cannot READ is not guessed at: "to your ELEMENTAL attacks", "to attacks that have
  // the chosen keyword", "to the next attack that hits it", "to close attacks and area attacks", "to melee
  // attacks" and the deferred-type shapes ("to that damage type") all fail the trailing test below and stay
  // honestly in `notAutomated`, because a vulnerability applied too widely is worse than one reported.
  {
    const scoped = new RegExp(String.raw`(?:^|\b(?:gains?|has|have|grants?|is|are|becomes?)\s+|,\s*|\band\s+)(vulnerab(?:le|ility))\s+(\d+)(?:\s+damage)?(?:\s+to\s+(?:(weapon|implement)\s+attacks?|attacks?\s+with\s+the\s+(weapon|implement)\s+keyword|(your|its)\s+attacks?))?(?=\s*[.,;]|\s*\(save\b|\s+until\b|\s+while\b|\s+during\b|\s+for\s+the\s+rest\s+of\b|\s*$)`, 'i');
    const m = scoped.exec(clause);
    const standing = !dur && ctx.who === 'trait';
    if (m && !covered(m.index ?? 0, (m.index ?? 0) + m[0].length) && (dur || standing)) {
      const i = m.index ?? 0;
      const attackClass = (m[3] ?? m[4])?.toLowerCase() as 'weapon' | 'implement' | undefined;
      const attacker = m[5] ? 'source' as const : undefined;
      const subj = subjectBefore(i);
      // The same conjunct care the typed rules take: "the target is dazed AND gains vulnerable 10 …" leaves
      // the condition before the joiner to the condition grammar.
      const conjoined = /\b(?:and|or|,)\s*$/i.test(subj);
      cover(conjoined ? i : i - subj.length, i + m[0].length);
      effects.push(withWho<Effect & { kind: 'vulnerable' }>(
        { kind: 'vulnerable', value: parseInt(m[2], 10), type: 'all',
          ...(attackClass || attacker ? { scope: { ...(attackClass ? { attackClass } : {}), ...(attacker ? { attacker } : {}) } } : {}),
          duration: dur ?? 'permanent' },
        whoFrom(subj, ctx), standing ? 'self' : 'target'));
    }
  }

  // 0.8.330 (Word of Diminishment's Rune of Destruction — 4 real-play uses since 0.8.321): "the target has vulnerable 2 to
  // all damage, BUT VULNERABLE 5 AGAINST OPPORTUNITY ATTACKS". The second number answers an opportunity attack's damage
  // (`scope.opportunity`); beside the first, the engine takes the larger (vulnerabilities to the same damage never add).
  // Read only beside the all-damage vulnerability it qualifies — its subject and its clock. The one corpus card. (The
  // clause splitter cuts at ", but": the bare clause follows the one that read the host, so the host is the last effect.)
  {
    const m = /,?\s*but\s+(?:has\s+)?vulnerab(?:le|ility)\s+(\d+)\s+(?:against|to)\s+opportunity\s+attacks\b/i.exec(clause)
      ?? /^\s*(?:but\s+)?(?:has\s+)?vulnerab(?:le|ility)\s+(\d+)\s+(?:against|to)\s+opportunity\s+attacks(?=\s*[.]?\s*$)/i.exec(clause);
    const last = effects[effects.length - 1];
    const host = !m ? undefined : effects.length > before
      ? effects.slice(before).reverse().find((e): e is Effect & { kind: 'vulnerable' } => e.kind === 'vulnerable' && e.type === 'all' && !e.scope)
      : last?.kind === 'vulnerable' && last.type === 'all' && !last.scope ? last : undefined;
    if (m && host && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'vulnerable', value: parseInt(m[1], 10), type: 'all', scope: { opportunity: true }, duration: host.duration, ...(host.who ? { who: host.who } : {}) });
    }
  }
  // 0.8.353 (O-GRAMMAR-E item 2 — Summon Divine Presence: "enemies gain vulnerable 10 radiant and vulnerable 10 necrotic TO YOUR
  // ATTACKS"): the vulnerabilities this clause read answer only the user's attacks (`scope.attacker 'source'`).
  {
    const m = /\b(?:to|against) your attacks\b/i.exec(clause);
    const read = effects.slice(before).filter((e): e is Effect & { kind: 'vulnerable' } => e.kind === 'vulnerable' && !e.scope);
    if (m && read.length && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      for (const v of read) v.scope = { attacker: 'source' };
    }
  }

  // ── S3 (damage.vulnerableResist): immunity ────────────────────────────
  // "immune to fire until the end of the encounter" is the whole rule; "immune to all damage but
  // psychic damage (save ends both)" keeps its "but X" exception in the residue (fail loud).
  {
    const m = new RegExp(String.raw`\b(?:(?:is|are|becomes?|gains?|has|have)\s+)?immun(?:e|ity) to\s+(?:(all)\s+damage|(${DAMAGE_TYPE_WORDS.join("|")})(?:\s+damage)?)`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && (dur || ctx.who === 'trait')) {
      const subj = subjectBefore(m.index);
      // "the target is stunned AND immune to all damage": the subject carries a condition of its own, so
      // cover only the immunity phrase and leave the conjunct to the condition grammar.
      const conjoined = /\b(?:and|,)\s*$/i.test(subj);
      cover(conjoined ? m.index : m.index - subj.length, m.index + m[0].length);
      effects.push(withWho<Effect & { kind: 'immune' }>(
        { kind: 'immune', type: (m[1] ?? m[2]).toLowerCase(), duration: dur ?? 'permanent' },
        whoFrom(subj, ctx), ctx.who === 'trait' ? 'self' : 'target'));
    }
  }

  // ── attack penalty / bonus (duration required) ─────────────────────────
  /** S2a: "…to attack rolls AND damage rolls", "…to AC and saving throws" — the objects after the first one in a
   *  timed bonus list become timed modifiers of their own with the same clock (grammar.fragment). */
  const listTail = (from: number, value: number, who: EffectWho, d: DurationShorthand, typeWord = 'untyped'): number => {
    let at = from;
    let consumed = 0;
    for (;;) {
      // GRIND w10: the comma alone joins the list — "a -1 penalty to attack rolls, ALL DEFENSES, and saving throws"
      // (Enervation), "a -2 penalty to attack rolls, damage rolls" — the Oxford joiner the w1 skill list already
      // reads. Before this the list stopped at the first comma and every object after it fell into the residue,
      // where "defenses" is filler: the card was called automated and the defence half was silently lost.
      // 0.8.353 (O-GRAMMAR-E item 2 — Summon Divine Presence's Sagawehn: "a -2 penalty to attack rolls AND TO all defenses"):
      // the repeated "to" before a later object; the defence half had been dropped silently.
      // 0.8.365 (lane K2 — "a -1 penalty to attack rolls, all defenses, SKILL CHECKS, AND ABILITY CHECKS (save ends all)"):
      // skill checks are a modifier on every skill; ability checks (no roll the engine makes) are a named tag on the
      // creature with the same clock. The list had stopped there and the whole sentence was left unread.
      const more = /^(?:,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)(?:to\s+)?(?:(?:its|his or her|your|the|their|all)\s+)?((?:[a-z]+ ){0,2}?damage rolls?|saving throws?|speed|initiative(?: checks?)?|(?:[a-z]+ ){0,2}?attack rolls?|(?:all )?defenses|AC|Fortitude|Reflex|Will|skill checks|ability checks)(?: defenses?)?\b/i.exec(clause.slice(at));
      if (!more) break;
      const obj = more[1].toLowerCase();
      const type = (BONUS_TYPES.has(typeWord) ? typeWord : 'untyped') as ModifierType;
      const source = ctx.sourceLabel ?? ctx.actorName ?? 'power';
      if (obj === 'ability checks') {
        effects.push({ kind: 'affectedBy', label: `${value > 0 ? '+' : ''}${value} to ability checks`, duration: d, who });
      } else if (obj === 'skill checks') {
        effects.push({ kind: 'modifier', modifier: { source, applies: 'skill', type, value }, duration: d, who });
      } else if (/defenses|^ac$|^fortitude$|^reflex$|^will$/.test(obj)) {
        const which: DefenseKey[] | 'all' = /defenses/.test(obj) ? 'all' : [obj === 'ac' ? 'ac' : obj === 'fortitude' ? 'fort' : obj === 'reflex' ? 'ref' : 'will'];
        effects.push({ kind: 'defenseBonus', value, which, duration: d, who, ...(type==='power'?{}:{bonusType:type}) });
      } else {
        const applies: Modifier['applies'] = /damage/.test(obj) ? 'damage' : /saving/.test(obj) ? 'save' : /speed/.test(obj) ? 'speed' : /initiative/.test(obj) ? 'initiative' : 'attack';
        effects.push({ kind: 'modifier', modifier: { source, applies, type, value }, duration: d, who });
      }
      at += more[0].length;
      consumed += more[0].length;
    }
    if (consumed > 0) cover(from, from + consumed);
    return consumed;
  };
  // Coverage batch 4: the readers below take "against <a creature>" — the creature whose event a trigger's body answers
  // (`answers`), "you" (the creature that applied the effect), and a kind of creature (`victimScopeAt`).
  const answers = !!ctx.answers || ctx.who === 'trigger';
  const aimsAtSelf = (f: AttackFilter, who: EffectWho | undefined): boolean => (f.vsCreature === 'source' || f.from === 'source') && (!who || who === 'self');
  // 0.8.365 (lane K2): "the target takes THE -2 penalty to attack rolls until the end of your next turn" — the article.
  for (const m of clause.matchAll(/\btakes?\s+(?:an?|the)\s*([+-]?\d+)\s+penalty to (?:its\s+|the\s+)?attack rolls/gi)) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length) || !dur) continue;
    const subj = subjectBefore(i);
    cover(i - subj.length, i + m[0].length);
    const who = whoFrom(subj, ctx) ?? 'target';
    // Coverage batch 4: "the target takes a -2 penalty to attack rolls AGAINST YOU" (Close Quarters, Abashing Stab) is a
    // penalty on its attacks against the user alone. The words after "attack rolls" had been read past: the penalty
    // counted against everyone. A scope the grammar cannot read reports the clause (no penalty lands).
    const rest = clause.slice(i + m[0].length);
    const af = attackFilterAt(rest, !!ctx.chosenCreature, answers, !!ctx.answersAttack);
    if (af && !aimsAtSelf(af.filter, who)) {
      cover(i + m[0].length, i + m[0].length + af.len);
      effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack', type: 'untyped', value: -Math.abs(parseInt(m[1], 10)), predicate: { kind: 'always' }, against: af.filter }, duration: dur, who });
      continue;
    }
    // A kind of creature or a defense — "a -5 penalty to attack rolls AGAINST WILL" (Unnerving Disruption).
    const vic = af ? null : victimScopeAt(rest);
    if (vic) {
      cover(i + m[0].length, i + m[0].length + vic.len);
      effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack', type: 'untyped', value: -Math.abs(parseInt(m[1], 10)), predicate: vic.pred }, duration: dur, who });
      continue;
    }
    if (af || /^\s*(?:,\s*)?against\b/i.test(rest)) { notAutomated.push(clause.trim()); continue; }
    // 0.8.330 (Unfettered Fury): "…to attack rolls with weapon powers" — the penalty rides only those powers.
    const ps = powerScopeAt(rest);
    if (ps) {
      cover(i + m[0].length, i + m[0].length + ps.len);
      effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack', type: 'untyped', value: -Math.abs(parseInt(m[1], 10)), predicate: ps.pred }, duration: dur, who });
      continue;
    }
    effects.push({ kind: 'attackPenalty', value: -Math.abs(parseInt(m[1], 10)), duration: dur, who });
    listTail(i + m[0].length, -Math.abs(parseInt(m[1], 10)), who, dur);
  }
  for (const m of clause.matchAll(/\bgains?\s+an?\s*\+(\d+)\s*([a-z]+\s+)?bonus to (?:its\s+|the\s+|your\s+)?attack rolls/gi)) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length) || !dur) continue;
    const subj = subjectBefore(i);
    cover(i - subj.length, i + m[0].length);
    const who = whoFrom(subj, ctx) ?? 'self';
    const af=attackFilterAt(clause.slice(i+m[0].length), !!ctx.chosenCreature, answers, !!ctx.answersAttack);
    if(af && aimsAtSelf(af.filter, who)){notAutomated.push(clause.trim());continue;}
    // Coverage batch 4: a kind of creature — "against Large or larger creatures", "against enemies marked by you".
    const vic = af ? null : victimScopeAt(clause.slice(i+m[0].length));
    if(!af && !vic && /^\s*(?:,\s*)?against\b/i.test(clause.slice(i+m[0].length))){notAutomated.push(clause.trim());continue;}
    if(af)cover(i+m[0].length,i+m[0].length+af.len);
    if(vic)cover(i+m[0].length,i+m[0].length+vic.len);
    // 0.8.330: "…to the attack rolls of basic attacks using a weapon" (Poised Assault), "…with melee attacks" — a
    // power scope printed after the object; the bonus rides only those attacks (it counted on every roll).
    {
      const ps = !af && !vic ? powerScopeAt(clause.slice(i + m[0].length)) : null;
      if (ps && !/^\s*(?:,\s*)?(?:while|when|whenever|if)\b/i.test(clause.slice(i + m[0].length + ps.len))) {
        cover(i + m[0].length, i + m[0].length + ps.len);
        const bt = (BONUS_TYPES.has((m[2] ?? '').trim().toLowerCase()) ? (m[2] ?? '').trim().toLowerCase() : 'untyped') as ModifierType;
        effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack', type: bt, value: parseInt(m[1], 10), predicate: ps.pred }, duration: dur, who });
        continue;
      }
    }
    // SC2: "+1 power bonus to attack rolls WHILE THEY ARE ADJACENT TO YOU" (Battleborn Acuity) — a timed modifier with
    // the scope's predicate, the way a defense bonus takes one.
    {
      const from = i + m[0].length + (af?.len??0) + (vic?.len??0);
      const sc = /^\s*(?:,\s*)?(?:while|when|whenever|if)\s+([^.;,]{3,70}?)(?=\s+until\b|\s*$)/i.exec(clause.slice(from));
      const sp = sc ? predicateFrom(sc[1]) : null;
      if(sc && !sp){notAutomated.push(clause.trim());continue;}
      if (sc && sp) {
        cover(from, from + sc[0].length);
        effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack', type: (BONUS_TYPES.has((m[2] ?? '').trim().toLowerCase()) ? (m[2] ?? '').trim().toLowerCase() : 'untyped') as ModifierType, value: parseInt(m[1], 10), ...(af?{against:af.filter}:{}), predicate: vic ? { kind: 'and', all: [vic.pred, sp] } : sp }, duration: dur, who });
        continue;
      }
    }
    const bonusType=(BONUS_TYPES.has((m[2]??'').trim().toLowerCase())?(m[2]??'').trim().toLowerCase():'untyped') as ModifierType;
    if(vic){effects.push({kind:'modifier',modifier:{source:ctx.sourceLabel??ctx.actorName??'power',applies:'attack',type:bonusType,value:parseInt(m[1],10),predicate:vic.pred},duration:dur,who});continue;}
    if(af){effects.push({kind:'modifier',modifier:{source:ctx.sourceLabel??ctx.actorName??'power',applies:'attack',type:bonusType,value:parseInt(m[1],10),predicate:{kind:'always'},against:af.filter},duration:dur,who});continue;}
    effects.push({ kind: 'attackBonus', value: parseInt(m[1], 10), duration: dur, who, ...(bonusType==='power'?{}:{bonusType}) });
    listTail(i + m[0].length, parseInt(m[1], 10), who, dur, (m[2] ?? '').trim().toLowerCase());
  }

  // ── defence bonus / penalty (duration required) ────────────────────────
  // S6: a list of defenses ("a +2 power bonus to your Fortitude, Reflex, and Will" — Defensive Training).
  // Wave 7: the defense name ends on a WORD BOUNDARY. Without it "a +5 bonus to ACROBATICS checks" (Graceful
  // Step) matched at "Ac" and granted a bonus to Armour Class — a false claim that had been out of reach only
  // because the clause it lives in carried no clock and this reader requires one.
  // GRIND w10: the defence modifier the corpus writes as a SECOND CONJUNCT, with no verb of its own — "the target
  // takes a -2 penalty to attack rolls AND A -2 PENALTY TO ALL DEFENSES" (Ego Whip, Path of War), "takes ongoing 5
  // damage and a -2 penalty to all defenses" (Spirit of Endings Begun), "gain resist 5 to all damage and a +4 power
  // bonus to all defenses" (Stand Invincible). The verb belongs to the first conjunct, so a joiner stands in for it;
  // the sign then comes from the bonus/penalty word rather than from takes/gains. Only the conjunct is covered, so
  // a first half the grammar could not read still fails loud.
  for (const m of clause.matchAll(/(?:\b(gains?|takes?)\s+|(\b(?:and|or)\b\s*|,\s*))an?\s*(?:cumulative\s+)?([+-]?\d+)\s*(?:(?<bonusType>[a-z]+)\s+)?(bonus|penalty) to (?:your |its |his or her |their |the )?((?:all )?defenses?|(?:AC|Fortitude|Reflex|Will)(?:\s*(?:,|and|or)\s*(?:AC|Fortitude|Reflex|Will))*)\b/gi)) {
    const i = m.index ?? 0;
    // The joiner is not part of the bonus phrase: a reader that already consumed it (a list tail) must not block
    // this one, and the joiner itself is filler in the residue.
    const bs = i + (m[1] ? 0 : (m[2]?.length ?? 0));
    if (covered(bs, i + m[0].length) || !dur) continue;
    const subj = subjectBefore(bs);
    // S6: "you are slowed and gain a +2 power bonus to AC" (Defensive Stance) — the subject phrase carries a
    // condition of its own, so only the verb phrase is covered and "are slowed" is left to the condition grammar.
    // SC2: "You gain a +2 power bonus to damage rolls with weapon attacks AND YOU take a -2 penalty to AC" (Battle Fury
    // Stance) — a joiner and a pronoun before the verb cover the pronoun only; the bonus before them stays readable.
    const joined = /\b(?:and|,)\s*((?:you|it|they|the target)\s+)?$/i.exec(subj);
    cover(m[1] ? (joined ? i - (joined[1]?.length ?? 0) : i - subj.length) : bs, i + m[0].length);
    const bonusType=(BONUS_TYPES.has(m.groups?.bonusType?.toLowerCase()??'')?m.groups!.bonusType.toLowerCase():'untyped') as ModifierType;
    const raw = m[6].toLowerCase();
    const which: DefenseKey[] | 'all' = /defense/.test(raw) ? 'all'
      : (raw.match(/ac|fortitude|reflex|will/g) ?? []).map(d =>
        (d === 'ac' ? 'ac' : d === 'fortitude' ? 'fort' : d === 'reflex' ? 'ref' : 'will') as DefenseKey);
    const value = parseInt(m[3], 10);
    // 0.8.330 (Withering Weapon, Desiccating Weapon): "a cumulative -1 penalty" deepens with each application
    // (`ConditionData.cumulative`). Only a plain penalty reads so: under a scope or a filter the word stays unread.
    const cumulative = /\bcumulative\b/i.test(m[0]);
    const signed = m[1] ? (/^takes?$/i.test(m[1]) ? -Math.abs(value) : Math.abs(value))
      : (/^penalt/i.test(m[5]) ? -Math.abs(value) : Math.abs(value));
    // GRIND w10: with no subject to read — "The target is marked, takes a -2 penalty to all defenses" (Hellforged
    // Blade), where the splitter's comma cuts the subject off — a PENALTY lands on the target and a bonus on the
    // actor, the default the generic bonus reader has always used. Before this the penalty was handed to the hero.
    const who = whoFrom(subj, ctx) ?? (signed < 0 ? 'target' : 'self');
    // S3 (condition.defenseVsType): "+4 bonus to AC against opportunity attacks", "a +2 power bonus to
    // AC against the target's attacks" — the scope rides the bonus instead of being reported.
    const af = attackFilterAt(clause.slice(i + m[0].length), !!ctx.chosenCreature, answers, !!ctx.answersAttack);
    const answersTheAttack = !!ctx.answersAttack && /^\s*against the attack\b/i.test(clause.slice(i+m[0].length));
    const oneUse=/^\s*against (?:one|that|this|the triggering) attack\b/i.test(clause.slice(i+m[0].length)) || answersTheAttack;
    // 0.8.330: "against the attack" is read for a plainly named holder only — "you", "the target", "it". "Each ally in the
    // target's close attack gains …" (Divine Deflection), "The target becomes subject to the triggering attack instead of
    // you and gains …" (Slave's Sacrifice) name holders the subject reader would get wrong (the enemy), so they stay
    // reported.
    if (answersTheAttack && !/^\s*(?:you|the target|it|he or she|the ally|that ally)\s*$/i.test(subj.replace(/^\s*(?:,|and)\s*/i, ''))) { notAutomated.push(clause.trim()); continue; }
    if(af && aimsAtSelf(af.filter, who)){notAutomated.push(clause.trim());continue;}
    if(!af && /^\s*(?:,\s*)?against\b/i.test(clause.slice(i+m[0].length))){notAutomated.push(clause.trim());continue;}
    if(cumulative && (af || oneUse || signed > 0 || /^\s*(?:,\s*)?(?:while|when|whenever|if)\b/i.test(clause.slice(i+m[0].length)))){notAutomated.push(clause.trim());continue;}
    if (af) cover(i + m[0].length, i + m[0].length + af.len);
    // S8a: a trailing state the bonus holds under — "+1 power bonus to AC WHILE ADJACENT TO YOUR SPIRIT COMPANION"
    // (Defending Strike and the shaman's spirit powers, 11 cards), "…to all defenses while you are bloodied" — is a
    // timed MODIFIER with the predicate the scope grammar reads (a defenseBonus has no predicate); a state it cannot
    // read stays in the residue.
    {
      const from = i + m[0].length + (af?.len ?? 0);
      const sc = /^\s*(?:,\s*)?(?:while|when|whenever|if)\s+([^.;,]{3,70}?)(?=\s+until\b|\s*$)/i.exec(clause.slice(from));
      const sp = sc ? predicateFrom(sc[1]) : null;
      if(sc && !sp){notAutomated.push(clause.trim());continue;}
      if (sc && sp) {
        cover(from, from + sc[0].length);
        effects.push({
          kind: 'modifier',
          modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'defense', type: bonusType, value: signed, ...(which === 'all' ? {} : { defenses: which }), ...(af ? { against: af.filter } : {}), predicate: sp },
          duration: dur, who, ...(oneUse?{oneUse:true}:{}),
        });
        continue;
      }
    }
    effects.push({ kind: 'defenseBonus', value: signed, which, duration: dur, who, ...(oneUse?{oneUse:true}:{}), ...(cumulative?{cumulative:true}:{}), ...(bonusType==='power'?{}:{bonusType}), ...(af ? { against: af.filter } : {}) });
    listTail(i + m[0].length + (af?.len ?? 0), signed, who, dur, bonusType);
  }

  // ── 0.8.330 (Twisted Eye — 5 real-play uses since 0.8.321): a penalty COUNTED at the roll ──
  // "Until the end of your next turn, the target takes a penalty to attack rolls equal to the number of your allies
  // adjacent to it" (Twisted Eye; Word of Alliance's Rune of Protection adds "when it attacks"; Tide of Victory counts
  // "within 3 squares of it"). YOUR allies around the ROLLER: `per: 'sourceAllies'`, counted by the engine each time the
  // target rolls, among the allies of the creature that applied it (not that creature itself). Only under a clock.
  {
    const m = /\b(takes?|has|suffers?)\s+a\s+penalty\s+to\s+(?:its\s+|all\s+)?attack\s+rolls\s+equal\s+to\s+the\s+number\s+of\s+your\s+allies\s+(?:adjacent\s+to|within\s+(\d+)\s+squares?\s+of)\s+(?:it|the target|him or her)(?:\s+when\s+(?:it|he or she)\s+attacks)?\b/i.exec(clause);
    if (m && dur && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      const who = whoFrom(subj, ctx) ?? 'target';
      cover(m.index - subj.length, m.index + m[0].length);
      effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack', type: 'untyped', value: -1, per: 'sourceAllies', ...(m[2] ? { perRange: parseInt(m[2], 10) } : {}) }, duration: dur, who });
    }
  }

  // ── timed generic bonus/penalty (Session E vocabulary #1) ─────────────
  // Everything the dedicated effects above do NOT cover: damage rolls,
  // skills, saving throws, speed, initiative, and one-shot "next attack
  // roll" bonuses. Runs last so attackBonus/defenseBonus keep their shapes.
  // The verb is optional: the corpus also writes bare fragments ("…, with a
  // +4 power bonus to the attack roll") and joins ("…and a +2 bonus to AC").
  for (const m of clause.matchAll(/(?:\b(gains?|takes?|grants?|receives?)\s+)?(?:\bwith\s+)?\ban?\s+([+-]?\d+)\s*([a-z]+\s+)?(bonus|penalty)\s+(?:to|on)\s+/gi)) {
    const i = m.index ?? 0;
    const end = i + m[0].length;
    if (covered(i, end)) continue;
    const rest = clause.slice(end);
    // S8a (the rows stage's question): "the FIRST attack roll he or she makes" (Harmony of Erathis) is one roll, like "next".
    // Coverage batch 4: "his or her" before "his" — the alternation took "his" and left "or her next attack roll" as the
    // object (Sacrificial Lure, Knack for Success, Exaltation: nothing read; On My Mark: "or her" read past as two words).
    const lead = /^(?:(?:his or her|its|his|her|your|the|their)\s+)?((?:next|first)\s+)?/i.exec(rest)!;
    const obj = rest.slice(lead[0].length);
    const bonusWord = (m[3] ?? '').trim().toLowerCase();
    const type: ModifierType = BONUS_TYPES.has(bonusWord) ? bonusWord as ModifierType : 'untyped';
    const sign = /^penalt/i.test(m[4]) ? -1 : 1;
    const value = sign * Math.abs(parseInt(m[2], 10));
    const source = ctx.sourceLabel ?? ctx.actorName ?? 'power';
    const oneUse = !!lead[1];

    const mods: Array<{ mod: Omit<Modifier, 'predicate'>; len: number }> = [];
    /** 0.8.353 (O-GRAMMAR-E item 2): the save bonuses that are the death saving throw's alone (keyword `death`). */
    const deathSaveMods = new Set<object>();
    /** GRIND w10: the defences named later in the same bonus list — a `defenseBonus` each, not a `modifier`. */
    const defenceTail: Array<DefenseKey[] | 'all'> = [];
    // GRIND w1: the Oxford joiner — "your next Bluff, Diplomacy, OR Intimidate check" (Beguiling Tongue, Serpent's
    // Tongue): a comma may be followed by "and"/"or" as well as by the next skill, and the list may end in the
    // singular "check". Before this the list stopped at the comma and the last skill was left as a note.
    const skills = new RegExp(String.raw`^(?:(?:${SKILL_ALT})(?: checks?)?(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)?)+`, 'i').exec(obj);
    const one = (re: RegExp, applies: Modifier['applies']): void => {
      const g = re.exec(obj);
      if (g) mods.push({ mod: { source, applies, type, value }, len: g[0].length });
    };
    // GRIND w1: the purpose a skill bonus names — "a +10 bonus to Athletics checks TO JUMP" (Daunting Agility,
    // Summon Giant Toad), "a +5 bonus to the Athletics check TO ESCAPE" (Twisting Escape), "Bluff checks TO CONVINCE
    // OTHERS that you are the creature" (Thief of Names) — is the seat's toggle, the same manual predicate
    // `parseStandingModifier` already hands a feature's "Athletics checks to jump". Never a dropped tail.
    let skillPurpose: Predicate | null = null;
    if (skills) {
      const purpose = /^\s+to\s+[a-z][^.;,]{1,60}?(?=$|\s+(?:and|or|while|when|until)\s|[.;,])/i.exec(obj.slice(skills[0].length));
      const len = skills[0].length + (purpose ? purpose[0].length : 0);
      if (purpose) skillPurpose = { kind: 'manual', label: purpose[0].trim() };
      for (const sk of skills[0].match(new RegExp(SKILL_ALT, 'gi')) ?? []) {
        const proper = SKILLS.find(x => x.toLowerCase() === sk.toLowerCase())!;
        mods.push({ mod: { source, applies: 'skill', type, value, skill: proper }, len });
      }
    } else {
      one(/^(?:[a-z]+ ){0,2}?damage rolls?\b/i, 'damage');
      one(/^saving throws?\b/i, 'save');
      // 0.8.353 (O-GRAMMAR-E item 2 — Life and Death Struggle: "a +5 power bonus to death saves"): a save bonus the death saving
      // throw alone takes (its keyword `death`, as `savingThrowBonus(…, ['death'])` asks).
      deathSaveObject(obj, (len) => { const mod = { source, applies: 'save' as const, type, value }; deathSaveMods.add(mod); mods.push({ mod, len }); });
      one(/^speed\b/i, 'speed');
      one(/^initiative(?: checks?)?\b/i, 'initiative');
      one(/^(?:[a-z]+ ){0,2}?attack rolls?\b/i, 'attack');
      // S2a: "+2 power bonus to attack rolls and damage rolls" — the list's later objects (grammar.fragment).
      if (mods.length === 1) {
        let tail = obj.slice(mods[0].len);
        let len = mods[0].len;
        for (;;) {
          // GRIND w10: a DEFENCE may stand in that list too — "a +2 power bonus to saving throws AND ALL DEFENSES"
          // (Time Strider, Hope Remains), "a -1 penalty to attack rolls, all defenses" (Enervation). Before this
          // the tail matched nothing and the words fell into the residue, where "defenses" is filler — so the card
          // was called automated and the defence half was silently lost. It is a `defenseBonus`, the shape the
          // verbed reader and `listTail` both make, not a `modifier`.
          const more = /^(?:,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)(?:to\s+)?(?:(?:its|his or her|your|the|their|all)\s+)?((?:[a-z]+ ){0,2}?damage rolls?|saving throws?|speed|initiative(?: checks?)?|(?:[a-z]+ ){0,2}?attack rolls?|(?:all )?defenses|AC|Fortitude|Reflex|Will)\b/i.exec(tail);
          if (!more) break;
          len += more[0].length;
          const objWord = more[1].toLowerCase();
          if (/defenses|^ac$|^fortitude$|^reflex$|^will$/.test(objWord)) {
            defenceTail.push(/defenses/.test(objWord) ? 'all'
              : [(objWord === 'ac' ? 'ac' : objWord === 'fortitude' ? 'fort' : objWord === 'reflex' ? 'ref' : 'will') as DefenseKey]);
          } else {
            const applies: Modifier['applies'] = /damage/i.test(more[1]) ? 'damage' : /saving/i.test(more[1]) ? 'save' : /speed/i.test(more[1]) ? 'speed' : /initiative/i.test(more[1]) ? 'initiative' : 'attack';
            mods.push({ mod: { source, applies, type, value }, len });
          }
          tail = tail.slice(more[0].length);
        }
        if (mods.length > 1 || defenceTail.length > 0) mods[0].len = len;
      }
    }
    if (mods.length === 0) continue;
    // 0.8.342 (Furious Smash: "a power bonus to the next attack roll and damage roll THAT HE OR SHE MAKES against the
    // target before the end of his or her next turn"): the relative clause only names the roller; the scope after it
    // is the bonus's, read through it to "against …". It had been read past as filler, and the ally's bonus was spent
    // on its next attack against anyone.
    {
      const rel = /^\s+that\s+(?:he or she|he|she|it|they|you)\s+makes?(?=\s+against\b)/i.exec(obj.slice(mods[0].len));
      if (rel) mods[0].len += rel[0].length;
    }
    // Clocks the corpus leaves implicit: an initiative bonus lasts the
    // encounter, and a bonus to THE (singular) attack/damage roll is a
    // one-shot on the swing this power is part of.
    // GRIND w1 (modifier.permanentScoped, the skill slice): a POWER's skill-check bonus with no printed clock —
    // "You also gain a +5 power bonus to Insight checks and Perception checks" (True Seeing), "gain a +10 power
    // bonus to Stealth checks" (Gaseous Form), "You also gain a +3 bonus to Stealth checks" (Float) — lasts the
    // encounter, the way an initiative bonus already does: the cards that DO print the clock print "during this
    // encounter" (Extend the Mind's Eye, Emissary of the Gods). A FEATURE's skill bonus is standing, not timed, and
    // reaches this reader only as `who: 'trait'` — it keeps the old verdict (fail loud) rather than take a clock it
    // does not have.
    const singular = /rolls?\b/i.test(obj.slice(0, mods[0].len)) && !/rolls\b/i.test(obj.slice(0, mods[0].len));
    const modDur = dur
      ?? (mods[0].mod.applies === 'initiative' ? 'encounter' as const
        : singular ? 'thisTurn' as const
          : mods[0].mod.applies === 'skill' && ctx.who !== 'trait' ? 'encounter' as const : null);
    if (!modDur) continue;
    // 0.8.330 (Sonnlinor's Hammer, Static Shock — 6 real-play uses since 0.8.321): "THE NEXT ATTACK THE TARGET MAKES before
    // the end of your next turn takes a penalty to the damage roll" names ONE attack as its subject; the clock only caps
    // the wait. It is spent by that attack (a damaging attack spends it when its roll resolves, hit or miss), not held on
    // every attack until the clock ends.
    const spend = oneUse || (!dur && singular)
      || /\bthe next attack (?:the target|it|that (?:creature|enemy)|each target|the enemy|the creature) makes\b/i.test(subjectBefore(i));
    const subj = subjectBefore(i);
    // S6: a subject that carries a condition of its own ("you are slowed and gain a +2 bonus to speed") keeps it.
    const joined = /\b(?:and|,)\s*((?:you|it|they|the target)\s+)?$/i.exec(subj);
    // 0.8.309 (Victorious Smite, Spirit of the Ram): a bonus introduced by "WITH" is not a thing the subject
    // GAINS — it rides the act the clause just named ("you shift 3 squares and make a basic attack against the
    // target WITH a +3 bonus to the attack roll and the damage roll"). Blanking the words before it took the
    // shift and the basic attack with it, in silence: no effect, no note, and the residue check saw nothing left
    // over. The recipient is still read from those words; only their SPAN stays free for the readers that own
    // them. "gains a +2 bonus", where the subject really is the one gaining it, is untouched.
    const ridesAct = !m[1] && /\bwith\b/i.test(m[0]);
    cover(ridesAct ? i : joined ? i - (joined[1]?.length ?? 0) : i - subj.length, end + lead[0].length + mods[0].len);
    // A bonus that rides an act belongs to whoever PERFORMS the act, not to whatever the act names last: "you
    // shift 3 squares and make a basic attack AGAINST THE TARGET with a +3 bonus to the attack roll" is the
    // swinger's bonus, and reading back to the nearest noun handed it to the creature being hit. The subject is
    // the head up to its first joiner.
    const actSubj = ridesAct ? subj.split(/\b(?:and(?:\s+then)?|then)\b/i)[0] : subj;
    // 0.8.353 (T-RULES2): "The attack gains a +2 power bonus …" after a granted attack is that attack's swinger's.
    const ofSwing = sign > 0 ? attackSubjectSwinger(actSubj, effects) : null;
    // …and "the charge attack gains …" with no granted attack read before it (Mind of Rage, whose charge is a note) is
    // reported, not handed to the user.
    if (ofSwing && !ofSwing.who) { notAutomated.push(clause.trim()); continue; }
    const who = ofSwing?.who ?? whoFrom(actSubj, ctx) ?? (sign < 0 ? 'target' : 'self');
    // S3 (condition.defenseVsType): "+2 power bonus to saving throws against fear effects" — the scope
    // rides every object of the bonus.
    const af = attackFilterAt(clause.slice(end + lead[0].length + mods[0].len), !!ctx.chosenCreature, answers, !!ctx.answersAttack);
    if(af && aimsAtSelf(af.filter, who)){notAutomated.push(clause.trim());continue;}
    // Coverage batch 4: a kind of creature after an attack or damage roll object — "a +2 bonus to attack rolls and damage
    // rolls against bloodied creatures", "a +5 bonus to damage rolls against dazed targets" (Violence Betrayed).
    const vic = !af && defenceTail.length === 0 && mods.every(x => x.mod.applies === 'attack' || x.mod.applies === 'damage')
      ? victimScopeAt(clause.slice(end + lead[0].length + mods[0].len)) : null;
    if(!af && !vic && /^\s*(?:,\s*)?against\b/i.test(clause.slice(end+lead[0].length+mods[0].len))){notAutomated.push(clause.trim());continue;}
    if (af) cover(end + lead[0].length + mods[0].len, end + lead[0].length + mods[0].len + af.len);
    if (vic) cover(end + lead[0].length + mods[0].len, end + lead[0].length + mods[0].len + vic.len);
    // SC2: the attack scope a timed bonus names — "+2 power bonus to damage rolls WITH WEAPON ATTACKS" (Battle Fury
    // Stance), "with melee attacks" — read by the scope grammar's own attack rules.
    let withPred: Predicate | null = null;
    let withLen = 0;
    {
      const from0 = end + lead[0].length + mods[0].len + (af ? af.len : 0) + (vic ? vic.len : 0);
      const wm = /^\s*with\s+(?:[a-z-]+\s+){1,3}?(?:attacks?|attack powers?|powers?)\b/i.exec(clause.slice(from0));
      if (wm) { withPred = scopePredicate(wm[0].trim()); if (withPred) { withLen = wm[0].length; cover(from0, from0 + withLen); } }
      // 0.8.330 (Unfettered Fury): "…to the damage rolls OF basic attacks using a weapon" — the same scope, said with "of".
      if (!wm) { const ps = powerScopeAt(clause.slice(from0)); if (ps && /^\s*of\b/i.test(clause.slice(from0))) { withPred = ps.pred; withLen = ps.len; cover(from0, from0 + withLen); } }
    }
    // 0.8.330 (Duelist's Assault, real-play telemetry): the kind of creature printed AFTER the attack scope — "+4 power
    // bonus to melee weapon damage rolls with basic attacks AGAINST A TARGET THAT HAS NO CREATURES ADJACENT TO IT OTHER
    // THAN YOU" — is the bonus's too. Read only before it, it was left over and reported while the +4 counted on every
    // basic attack; it now joins the predicate, and a phrase the scope grammar cannot read still refuses the bonus.
    // "… with spirit powers AGAINST THE TARGET" (Spirit Beckoned, Stoking the Fire) is the attack filter the head position
    // already reads (`against: { from: 'target' }`); it had been dropped, so the bonus counted against everyone.
    let vic2: { pred: Predicate; len: number } | null = null;
    let af2: ReturnType<typeof attackFilterAt> = null;
    if (withLen && !af && !vic) {
      const from1 = end + lead[0].length + mods[0].len + withLen;
      const tail = clause.slice(from1);
      af2 = attackFilterAt(tail, !!ctx.chosenCreature, answers, !!ctx.answersAttack);
      if (af2 && aimsAtSelf(af2.filter, who)) { notAutomated.push(clause.trim()); continue; }
      vic2 = af2 ? null : victimScopeAt(tail);
      if (!af2 && !vic2 && /^\s*(?:,\s*)?against\b/i.test(tail)) { notAutomated.push(clause.trim()); continue; }
      const took = af2?.len ?? vic2?.len ?? 0;
      if (took) { cover(from1, from1 + took); withLen += took; }
    }
    const against = af?.filter ?? af2?.filter;
    // S8a: a trailing state the bonus holds under — "a +1 power bonus to AC WHILE ADJACENT TO YOUR SPIRIT COMPANION"
    // (Defending Strike, 11 cards), "…to all defenses while you are bloodied" — is the modifier's predicate, read by
    // the scope grammar; a state it cannot read stays in the residue (fail loud).
    let scopePred: Predicate | null = null;
    {
      const from = end + lead[0].length + mods[0].len + (af ? af.len : 0) + (vic ? vic.len : 0) + withLen;
      const sc = /^\s*(?:,\s*)?(?:while|when|whenever|if)\s+([^.;,]{3,70}?)(?=\s+until\b|\s*$)/i.exec(clause.slice(from));
      if (sc) {
        scopePred = predicateFrom(sc[1]);
        if(!scopePred){notAutomated.push(clause.trim());continue;}
        if (scopePred) cover(from, from + sc[0].length);
      }
    }
    // Coverage batch 2: the attack kind printed BEFORE the object — "a power bonus to MELEE damage rolls" (Focus of
    // Cascading Power), "RANGED attack rolls", "WEAPON damage rolls" — scopes the bonus as "with melee attacks" does.
    // The words had been matched and dropped, so the bonus counted on every roll. (A damage TYPE before the object —
    // "necrotic damage rolls" — is still read past: the modifier has no scope for it yet.)
    let prefixPred: Predicate | null = null;
    if (mods[0].mod.applies === 'damage' || mods[0].mod.applies === 'attack') {
      const pre = /^(?:all )?((?:melee|ranged|close|area)(?: (?:weapon|implement))?|weapon|implement) (?:damage|attack) rolls?\b/i.exec(obj);
      if (pre) prefixPred = scopePredicate(`${pre[1].toLowerCase()} attacks`);
    }
    // Coverage batch 3 (step 0): a damage TYPE before the object — "a +5 power bonus to NECROTIC damage rolls" (Soul of the
    // Void), "a +2 power bonus to FIRE damage rolls" (Fiery Serpent, Blazing Scourge) — is the damage roll of a power with
    // that keyword (`Predicate 'keyword'`). It had been read past: the bonus counted on every damage roll. With a second
    // object in the same list the type would have to ride one object alone; that list is reported.
    if (mods[0].mod.applies === 'damage') {
      const typed = new RegExp(String.raw`^((?:${DAMAGE_TYPE_WORDS.join('|')})(?:(?:,\s*|\s+)(?:or\s+|and\s+)?(?:${DAMAGE_TYPE_WORDS.join('|')}))*) damage rolls?\b`, 'i').exec(obj);
      if (typed) {
        if (mods.length > 1 || defenceTail.length > 0) { notAutomated.push(clause.trim()); continue; }
        prefixPred = { kind: 'keyword', any: typed[1].toLowerCase().split(/[\s,]+/).filter(w => w && w !== 'or' && w !== 'and') };
      }
    }
    // Coverage batch 4: any other word before the roll — "a +2 bonus to OPPORTUNITY attack rolls against that enemy"
    // (Combat Intuition), "a +2 power bonus to CHARM attack rolls" (Glib Tongue), "FIRE attack rolls" (Flame's Blessing) —
    // had been matched and dropped, so the bonus counted on every roll. "opportunity", "basic", "charge" and a power
    // keyword name attacks the predicate grammar holds; the words that say WHICH roll ("the new / rerolled / triggering /
    // second attack roll", "one / a single / any one attack roll", "all") keep the reading they had (the one-use roll);
    // any other word reports the clause.
    if (!prefixPred && (mods[0].mod.applies === 'damage' || mods[0].mod.applies === 'attack')) {
      const pre = /^((?:[a-z]+ ){1,2}?)(?:damage|attack) rolls?\b/i.exec(obj);
      const w = pre ? pre[1].trim().toLowerCase().replace(/^all /, '') : '';
      if (w === 'opportunity') prefixPred = { kind: 'opportunityAttack' };
      else if (w === 'charge') prefixPred = { kind: 'charging' };
      else if (/^(?:(melee|ranged) )?basic$/.test(w)) { const b = /^(melee|ranged)/.exec(w); prefixPred = b ? { kind: 'basic', which: b[1] as 'melee' | 'ranged' } : { kind: 'basic' }; }
      else if (new RegExp(String.raw`^(?:${KEYWORD_RE})$`).test(w) && mods[0].mod.applies === 'attack') {
        if (mods.length > 1 || defenceTail.length > 0) { notAutomated.push(clause.trim()); continue; }
        prefixPred = { kind: 'keyword', any: [w] };
      }
      else if (w && !/^(?:all|new|rerolled|triggering|second|one|single|a single|any|any one|any single)$/.test(w)) { notAutomated.push(clause.trim()); continue; }
    }
    const preds = [vic?.pred ?? null, prefixPred, withPred, vic2?.pred ?? null, scopePred, skillPurpose].filter((p): p is Predicate => !!p);
    const pred: Predicate | null = preds.length === 0 ? null : preds.length === 1 ? preds[0] : { kind: 'and', all: preds };
    for (const { mod } of mods) {
      const death: Predicate | null = deathSaveMods.has(mod) ? { kind: 'keyword', any: ['death'] } : null;
      const modPred: Predicate | null = death ? (pred ? { kind: 'and', all: [pred, death] } : death) : pred;
      effects.push({ kind: 'modifier', modifier: { ...mod, ...(against ? { against } : {}), ...(modPred ? { predicate: modPred } : {}) }, duration: modDur, who, ...(spend ? { oneUse: true } : {}), ...(ofSwing ? { swingBonus: true } : {}) });
    }
    // GRIND w10: the defences the same list named. A predicate the bonus holds under makes them modifiers, the way
    // the verbed defence reader does; without one they are the plain `defenseBonus` the engine already applies.
    for (const which of defenceTail) {
      if (pred) effects.push({ kind: 'modifier', modifier: { source, applies: 'defense', type, value, ...(which === 'all' ? {} : { defenses: which }), ...(af ? { against: af.filter } : {}), predicate: pred }, duration: modDur, who });
      else effects.push({ kind: 'defenseBonus', value, which, duration: modDur, who, ...(type==='power'?{}:{bonusType:type}), ...(af ? { against: af.filter } : {}) });
    }
  }

  // "your speed increases by 2 until the end of your next turn"
  {
    const m = /\b(?:your |its |the )?speed increases by (\d+)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      effects.push({
        kind: 'modifier',
        modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'speed', type: 'untyped', value: parseInt(m[1], 10) },
        duration: dur, who: whoFrom(subj, ctx) ?? 'self',
      });
    }
  }

  // 0.8.330 (Masterful Spiral, real-play telemetry): "Until the stance ends, your reach with melee touch attacks increases
  // by 1", "your melee reach increases by 1" (Aspect of Majesty, the warden guardian forms, Yochlol Form), "your reach
  // increases by 1" (Righteous Might, Altered Extremity), "the target's reach increases by 1" (Bend Space) — a timed
  // `reach` modifier on the subject's melee attacks; "with melee touch attacks" keeps it off weapon attacks. Only with a
  // clock (the "for this attack" augments are the power's own reach, read elsewhere).
  {
    const m = /\b(?:(?:your|its|his or her|the target's|the ally's)\s+)?(melee\s+)?reach(?:\s+with\s+(melee touch|melee)\s+attacks)?\s+(?:also\s+)?increases\s+by\s+(\d+)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const touch = /touch/i.test(m[2] ?? '');
      const melee: Predicate = { kind: 'attackType', any: ['melee'] };
      const who = /\bthe target's\b/i.test(m[0]) ? 'target' as const : /\bthe ally's\b/i.test(m[0]) ? 'ally' as const : whoFrom(subj, ctx) ?? 'self';
      effects.push({
        kind: 'modifier',
        modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'reach', type: 'untyped', value: parseInt(m[3], 10),
          predicate: touch ? { kind: 'and', all: [melee, { kind: 'not', p: { kind: 'keyword', any: ['weapon'] } }] } : melee },
        duration: dur, who,
      });
    }
  }

  // ── 0.8.331: "the attack's damage roll gains a bonus equal to your Intelligence modifier" ──
  // (Tactical Assault, read with the owed action-point purpose: "When an ally who can see you spends an action point to
  // make an attack, …"): a one-use bonus on the roll named, for the attack the trigger is about — fired before that
  // attack rolls (`filter.apSpentOn`), so the next roll of that kind is this attack's. The subject's attack is the
  // trigger's subject; `compileFeature` binds it to the ally for an ally's head.
  {
    const m = new RegExp(String.raw`^(?:the|that|this) attack(?:'s)? (attack|damage) rolls? gains? an? (?:\+(\d+) )?(?:[a-z]+ )?bonus(?: equal to (?:your (${ABILITY_ALT}) modifier|(\d+)))?$`, 'i').exec(norm(clause).replace(/[.]+$/, '').trim());
    if (m && (m[2] || m[3] || m[4]) && !covered(0, clause.length)) {
      cover(0, clause.length);
      const value = parseInt(m[2] ?? m[4] ?? '0', 10);
      const ability = m[3] ? ABILITY_WORDS[m[3].toLowerCase()] : undefined;
      effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'effect', applies: m[1].toLowerCase() === 'damage' ? 'damage' : 'attack', type: 'untyped', value }, duration: 'thisTurn', who: 'self', oneUse: true, ...(ability ? { ability } : {}) });
    }
  }

  // ── 0.8.331: "your enemies cannot gain combat advantage against you" ──
  // (5q7iSrscb83CUyYVhOXR #8 — Holy Symbol Expertise; Wildrunners' "Enemies do not gain combat advantage
  // against you"): the HOLDER grants its enemies no combat advantage (`restrict` forbidding `grantCA` on the subject
  // "you"). The printed exception "unless you use a power or another ability that states that you grant combat
  // advantage" is the engine's: a grant the holder lays on itself still counts (`combatAdvantage`). The sentence had
  // read "cannot gain combat advantage" as the TARGET's restriction and the exception's "you grant combat advantage" as
  // a grant — the reporter's status chip said the cleric was granting combat advantage. "… by flanking" is not this.
  {
    const rdur = dur ?? (ctx.who === 'trait' ? 'permanent' as const : null);
    const m = new RegExp(String.raw`\b(?:your |all |all of your )?enemies\s+${NEG}\s+gain combat advantage against you\b(?!\s+(?:by|through|from|for)\s+flank)`, 'i').exec(clause);
    // 0.8.331 review (fix-grammar-1003 #3): a qualifier in front of "enemies" narrows the subject. "Flanking enemies don't
    // gain combat advantage against you" (Form of the Chimera) and "… against you by flanking" (Sleeper Awakens) take
    // flanking away and nothing else (`beFlanked`); any other qualifier ("bloodied enemies") is not read (it had denied
    // the holder's whole combat advantage).
    const qualifier = m ? /\b([a-z]+)\s+$/i.exec(clause.slice(0, m.index))?.[1]?.toLowerCase() : undefined;
    const byFlank = new RegExp(String.raw`\b(?:your |all )?enemies\s+${NEG}\s+gain combat advantage against you\s+by\s+flanking\b`, 'i').exec(clause);
    const flankOnly = m && qualifier === 'flanking' ? m : !m ? byFlank : null;
    if (flankOnly && !covered(flankOnly.index, flankOnly.index + flankOnly[0].length) && rdur) {
      const at = flankOnly === m && qualifier ? flankOnly.index - qualifier.length - 1 : flankOnly.index;
      cover(at, flankOnly.index + flankOnly[0].length);
      effects.push({ kind: 'restrict', forbids: ['beFlanked'], text: norm(clause.slice(at, flankOnly.index + flankOnly[0].length)), duration: rdur, who: 'self' });
    } else if (m && qualifier && !/^(?:and|then|also|while|until|that|so|turn|ends?)$/.test(qualifier)) {
      // Said, not read: the scope names enemies the engine cannot single out.
      const at = m.index - qualifier.length - 1;
      cover(at, m.index + m[0].length);
      notAutomated.push(norm(clause.slice(at, m.index + m[0].length)));
    } else if (m && !covered(m.index, m.index + m[0].length) && rdur) {
      cover(m.index, m.index + m[0].length);
      const unless = /,?\s*unless you use a power or (?:another|an) ability that states that you grant combat advantage\b/i.exec(clause);
      if (unless) cover(unless.index, unless.index + unless[0].length);
      effects.push({ kind: 'restrict', forbids: ['grantCA'], text: norm(clause.slice(m.index, m.index + m[0].length)), duration: rdur, who: 'self' });
    }
  }

  // ── grants combat advantage (duration required) ────────────────────────
  {
    // W3 (condition.grantCAAll): the recipient may ride BEFORE the noun as an indirect object — "the target
    // grants YOU combat advantage until the end of your next turn" (Setup Strike, Dagger Advantage) is the
    // sentence "grants combat advantage TO you" with the words in the other order, and the corpus prints both.
    const IND_OBJ = String.raw`you and your allies|you and all your allies|your allies|all your allies|you|all creatures|all enemies|everyone|all attackers`;
    const m = new RegExp(String.raw`\bgrants?\s+(?:(${IND_OBJ})\s+)?combat advantage\b`, 'i').exec(clause);
    // W3: "…for this attack" is the clock of a grant printed beside the attack it is for (Weapon Display,
    // Vengeance's Pursuit, Circling Cascade, Diverting Taunt, Foe-Seeking Bow) — the attack is this turn's, so
    // the grant lasts this turn: the reading an interrupt's unclocked "+4 against the triggering attack"
    // already takes above. Only when the sentence prints no clock of its own.
    // 0.8.318 (round 3): "…to your beast companion FOR THE SECONDARY ATTACK" (Pack Runner Assault) — that one attack.
    const forAttack = m ? /\bfor (?:this|that|the) (?:triggering |(secondary) )?attack\b/i.exec(clause) : null;
    const caDur = dur ?? (forAttack ? 'thisTurn' as const : null);
    if (m && !covered(m.index, m.index + m[0].length) && caDur && !deniedAt(m.index)) {
      const subj = subjectBefore(m.index);
      // "…to you" / "…to you and your allies" names who benefits. 0.8.318 (round 3): "…to your beast companion"
      // (Two-Beast Strike, Pack Runner Assault) — the owner's companion alone.
      const to = /\bcombat advantage\s+to\s+(you and your allies|you and all your allies|your allies|all your allies|you|all creatures|everyone|all enemies|all attacks|all attackers|your beast companion|your companion|your beast)\b/i
        .exec(clause);
      const beneficiary = (m[1] ?? to?.[1] ?? '').toLowerCase();
      cover(m.index - subj.length, to ? to.index + to[0].length : m.index + m[0].length);
      if (forAttack) cover(forAttack.index, forAttack.index + forAttack[0].length);
      effects.push(withWho<Effect & { kind: 'grantCA' }>({
        kind: 'grantCA', duration: caDur,
        ...(/^your (?:beast companion|companion|beast)$/.test(beneficiary) ? { to: 'companion' as const } : {}),
        ...(forAttack?.[1] ? { once: true } : {}),
        // S3 (condition.grantCAAll): "grant combat advantage to all enemies" / "to all creatures" is the
        // whole table, not one attacker and not one side.
        // S3 (stage 2): "grant combat advantage to all attacks" (Brazen Assault) says the same "everyone" —
        // the corpus writes the whole table as enemies, creatures, attacks or attackers (46 elements).
        ...(/^all (?:enemies|creatures|attacks|attackers)$|^everyone$/.test(beneficiary) ? { to: 'all' as const }
          : beneficiary && /allies/.test(beneficiary) ? { to: 'ownerSide' as const }
          : beneficiary === 'you' ? { to: 'attacker' as const } : {}),
        // S3 (stage 2): with the subject elided by the join ("You gain resist 5 to all damage, but grant
        // combat advantage to all attacks" — Brazen Assault), an Effect or trait line means the ACTOR; a
        // Hit or Miss line's elided subject is the creature the attack was about.
      }, whoFrom(subj, ctx), subj.trim() === '' && (ctx.who === 'effect' || ctx.who === 'trait') ? 'self' : 'target'));
    }
  }

  // ── "you (and your allies) gain combat advantage against the target" ───
  // Same fact from the other side: the TARGET grants it, to the attacker
  // alone or to the whole party.
  {
    // W3 (condition.grantCAAll): "against the target OF THIS ATTACK" (Reckless Rampage) names the attack the
    // sentence is already about — the tail is part of the object, not a second effect left over as a note.
    const m = /\b(?:gains?|has|have)\s+combat advantage\s+against\s+(?:the\s+|that\s+|its\s+)?(?:target|flanked\s+enemy|triggering\s+enemy|enemy|creature|it)\b(?:\s+of (?:this|that|the) attack)?/i.exec(clause);
    // S3 (condition.grantCAAll): "…while it is slowed by this attack" (Checking Jab) is the clock — the
    // grant lives exactly as long as the condition this attack applied, capped by the encounter.
    const whileCond = m ? new RegExp(String.raw`\bwhile (?:it|he|she|they|the target) (?:is|are) (${CONDITION_ALT}) by (?:this|the) (?:attack|power)\b`, 'i').exec(clause) : null;
    const caDur = dur ?? (whileCond ? 'encounter' as const : null);
    if (m && !covered(m.index, m.index + m[0].length) && caDur) {
      const subj = subjectBefore(m.index);
      // Cover the phrase and a SHORT subject only ("you and your allies"),
      // never the whole clause before it: "You slide the enemy three
      // squares into a square adjacent to you and gain combat advantage
      // against it" lost its slide (Unbalancing Parry, 0.8.248).
      const subjCover = /^(?:you(?: and (?:your|all your) allies)?|your allies|all your allies)\s*(?:and\s+)?$/i.test(subj.trim()) ? subj.length : 0;
      cover(m.index - subjCover, m.index + m[0].length);
      if (whileCond) cover(whileCond.index, whileCond.index + whileCond[0].length);
      const shared = /\ball(?:y|ies)\b/i.test(subj);
      // S6: on a trigger's line "the target gains combat advantage against the triggering enemy" (Shield of
      // Vengeance) — the triggering enemy grants it, to the actor's side (the attacked ally is one of them).
      const vsTriggering = /\btriggering\s+enemy\b/i.test(m[0]);
      const other = !/^\s*(?:you(?: and (?:your|all your) allies)?|your allies|all your allies)?\s*(?:and\s+)?$/i.test(subj);
      effects.push({ kind: 'grantCA', duration: caDur, who: vsTriggering ? 'triggering' : 'target', to: shared || (vsTriggering && (other || ctx.who === 'trigger')) ? 'ownerSide' : 'attacker',
        ...(whileCond ? { while: CONDITION_WORDS[whileCond[1].toLowerCase()] } : {}) });
    }
  }

  // ── W3: the OBJECT of a combat-advantage gain, read by the who grammar ─
  // The nouns above are the fixed ones; these are the two the corpus writes that name a creature the who
  // grammar already knows how to resolve: "against the attacker" (Swift Parry, Artful Provocation, Iron
  // Riposte, Cape of the Mountebank — only triggered text says "the attacker", and it means the creature the
  // trigger was about) and "against each enemy adjacent to you" (Ride the Spirit, Entwining Evocation).
  {
    const OBJ = String.raw`(?:the|that)\s+(?:triggering\s+)?attacker|(?:each|any|every)\s+enemy\s+adjacent\s+to\s+(?:you|it)`;
    const m = new RegExp(String.raw`\b(?:gains?|has|have)\s+combat advantage\s+against\s+(${OBJ})\b`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur && !deniedAt(m.index)) {
      const subj = subjectBefore(m.index);
      const subjCover = /^(?:you(?: and (?:your|all your) allies)?|your allies|all your allies)\s*(?:and\s+)?$/i.test(subj.trim()) ? subj.length : 0;
      cover(m.index - subjCover, m.index + m[0].length);
      const shared = /\ball(?:y|ies)\b/i.test(subj);
      const who = /\battacker\b/i.test(m[1]) ? 'triggering' as const : whoFrom(m[1], ctx) ?? 'target' as const;
      effects.push({ kind: 'grantCA', duration: dur, who, to: shared ? 'ownerSide' : 'attacker' });
    }
  }

  // ── W3: the same grant said from the ATTACK's side ─────────────────────
  // "Until the end of your next turn, all attacks against the target have combat advantage" (Darkfire): nobody
  // in particular gains it, so it is the target granting it to the whole table — `to` left off, as "grants
  // combat advantage to all creatures" already compiles.
  {
    const m = /\b(?:all|any)\s+attacks?\s+(?:made\s+)?against\s+(?:the\s+|that\s+|its\s+)?(target|enemy|creature|it)\b\s+(?:have|has)\s+combat advantage\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'grantCA', duration: dur, who: whoFrom(m[1], ctx) ?? 'target' });
    }
  }

  // ── action denial ("cannot make opportunity attacks", "can't shift") ───
  for (const [re, cond] of [
    [/\b(?:can(?:'|no)?t|cannot|may not)\s+(?:take|make|use)\s+opportunity\s+(?:attacks?|actions?)\b/i, 'noOpportunityActions'],
    [/\b(?:can(?:'|no)?t|cannot|may not)\s+shift\b/i, 'cannotShift'],
    // S5 (move.speedAndModes / move.forcedSpecial): "cannot teleport" (Grasp of the Obsidian Tomb); "cannot be
    // pulled, pushed, or slid" / "can negate being pulled, pushed, or slid" / "can ignore being pulled, pushed, or
    // slid" (the list is folded to "forced-moved" before the clauses are split).
    [/\b(?:can(?:'|no)?t|cannot|may not)\s+(?:be\s+)?teleport(?:ed)?\b/i, 'cannotTeleport'],
    [/\b(?:can(?:'|no)?t|cannot|may not)\s+(?:move or\s+)?be\s+forced-moved\b|\b(?:can|may)\s+(?:negate|ignore)\s+being\s+forced-moved\b|\bcannot\s+be\s+subjected\s+to\s+forced\s+movement\b/i, 'noForcedMove'],
  ] as Array<[RegExp, ConditionKind]>) {
    const m = re.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      let end=m.index+m[0].length;
      let data:Extract<Effect,{kind:'condition'}>['data'];
      if(cond==='noOpportunityActions'){
        const scope=/^\s+against\s+(you|me|the target|that enemy|the triggering (?:creature|enemy))\b/i.exec(clause.slice(end));
        if(scope)end+=scope[0].length;
        const tail=clause.slice(end).replace(/^[\s,.;]+/,'');
        // 0.8.365 (lane K2): the clock in brackets — "can't take opportunity actions (save ends)" — is a clock too.
        if(tail&&!/^\(?(?:until|save ends|for the rest of|and (?:cannot|can't|is|takes))\b/i.test(tail)){notAutomated.push(clause.trim());continue;}
        data={...(scope?{vsWho:/^(?:you|me)$/i.test(scope[1])?'source' as const:/triggering/i.test(scope[1])?'triggering' as const:'target' as const}:{}),...(/opportunity attacks?/i.test(m[0])?{opportunityAttacksOnly:true}:{})};
      }
      const subj = subjectBefore(m.index);
      // "the target is slowed and cannot shift": the subject phrase carries a
      // condition of its own, so cover only the verb phrase and leave "is
      // slowed" for the condition grammar (Session E fix).
      const conjoined = /\b(?:and|,)\s*$/i.test(subj);
      cover(conjoined ? m.index : m.index - subj.length, end);
      effects.push(withWho<Effect & { kind: 'condition' }>(
        { kind: 'condition', condition: cond, duration: dur, ...(data&&Object.keys(data).length?{data}:{}) }, whoFrom(subj, ctx), 'target'));
    }
  }

  // ── S6 (condition.custom): the restrictions the engine enforces ────────
  // "The target cannot stand up (save ends)" (Hobble), "the target cannot take move actions until the end of
  // your next turn" (Compulsion), "cannot spend action points (save ends)" (Death's Blade), "The target cannot
  // fly" (Grounding Strike), "The target cannot gain combat advantage" (Ego Crush), "you cannot be marked or
  // slowed until the end of your next turn" (Renewed Focus — the mark half a restriction, the slow half an
  // immunity), "The target doesn't benefit from resistances" (Primal Element). A standing one on a feature has
  // no clock and stands.
  {
    const rdur = dur ?? (ctx.who === 'trait' ? 'permanent' as const : null);
    const found: Array<{ s: number; e: number; what: Restriction }> = [];
    let attackKinds:AttackKind[]|undefined,against:Extract<Effect,{kind:'restrict'}>['against'];
    for (const [re, what] of RESTRICTIONS) {
      const m = re.exec(clause);
      if (m && !covered(m.index, m.index + m[0].length) && !found.some(f => m.index < f.e && m.index + m[0].length > f.s)) {
        let end=m.index+m[0].length;
        if(what==='attacks'){
          const scope=/^\s+(you|the target|that enemy|the triggering (?:enemy|creature))\b/i.exec(clause.slice(end));
          const tail=clause.slice(end+(scope?.[0].length??0)).replace(/^[\s,.;]+/,'');
          if(tail&&!/^(?:until|save ends|for the rest of|and (?:cannot|can not|can't|is|takes)|or (?:use|take))\b/i.test(tail)){notAutomated.push(clause.trim());continue;}
          const kind=/\b(melee|ranged|close|area)\b/i.exec(m[0]);
          if(kind)attackKinds=[kind[1].toLowerCase() as AttackKind];
          if(scope){against=scope[1].toLowerCase()==='you'?'source':scope[1].toLowerCase().startsWith('the triggering')?'triggering':'target';end+=scope[0].length;}
        }
        found.push({s:m.index,e:end,what});
      }
    }
    // "cannot be marked or slowed", "cannot be knocked prone" (Rock Steady), "can't be grabbed".
    const be = new RegExp(String.raw`\b${NEG}\s+be\s+((?:marked|knocked prone|${CONDITION_ALT})(?:\s*(?:,|or|and)\s*(?:marked|knocked prone|${CONDITION_ALT}))*)\b`, 'i').exec(clause);
    const immune: ConditionKind[] = [];
    let beMarked = false;
    if (be && !covered(be.index, be.index + be[0].length)) {
      for (const w of be[1].toLowerCase().replace(/knocked prone/g, 'prone').match(new RegExp(`marked|${CONDITION_ALT}`, 'g')) ?? []) {
        if (w === 'marked') beMarked = true; else immune.push(CONDITION_WORDS[w]);
      }
    }
    // GRIND w15: the SAME immunity said the other way round — "You are immune to the slowed condition" (Relentless
    // Slayer), "immune to the blinded condition" (Resolute Hunter, Favor of the Moon, Ghost Lion's Step), "immune to
    // the slowed and immobilized conditions until the end of your next turn" (Step of the Pursuer). "Cannot be
    // slowed" has landed in `restrict.immuneTo` since S6; "immune to the slowed condition" was not read at all.
    // Only CONDITION words are admitted, so "immune to fire" stays with the damage-immunity rule above and
    // "immune to fear" / "immune to charm effects" — which name no state the engine keeps — stay noted.
    const immuneCond = new RegExp(
      String.raw`\bimmun(?:e|ity) to\s+(?:the\s+|being\s+)?((?:${CONDITION_ALT})(?:\s*(?:,|or|and)\s*(?:the\s+|being\s+)?(?:${CONDITION_ALT}))*)(?:\s+conditions?|\s+effects?)?\b`, 'i').exec(clause);
    let immuneCondSpan: { s: number; e: number } | null = null;
    if (immuneCond && !covered(immuneCond.index, immuneCond.index + immuneCond[0].length)) {
      for (const w of immuneCond[1].toLowerCase().match(new RegExp(CONDITION_ALT, 'g')) ?? []) immune.push(CONDITION_WORDS[w]);
      immuneCondSpan = { s: immuneCond.index, e: immuneCond.index + immuneCond[0].length };
    }
    if ((found.length > 0 || beMarked || immune.length > 0) && rdur) {
      const first = Math.min(...found.map(f => f.s), be && (beMarked || immune.length) ? be.index : Infinity, immuneCondSpan ? immuneCondSpan.s : Infinity);
      const last = Math.max(...found.map(f => f.e), be && (beMarked || immune.length) ? be.index + be[0].length : -Infinity, immuneCondSpan ? immuneCondSpan.e : -Infinity);
      const subj = subjectBefore(first);
      const conjoined = /\b(?:and|,)\s*$/i.test(subj);
      cover(conjoined ? first : first - subj.length, last);
      const forbids = [...found.map(f => f.what), ...(beMarked ? ['beMarked' as const] : [])];
      effects.push(withWho<Effect & { kind: 'restrict' }>({
        kind: 'restrict', forbids, ...(against?{against}:{}), ...(attackKinds?{attackKinds}:{}), ...(immune.length ? { immuneTo: immune } : {}), text: norm(clause.slice(first, last)), duration: rdur,
      }, whoFrom(subj, ctx), 'target'));
    }
  }

  // ── S6 (condition.custom): a labelled effect ("affected by your shade venom") ──
  // "The target is affected by your shade venom (save ends)" (Shade Venom), "the target is affected by
  // linked fortunes (save ends)" (Linked Fortunes), "The target is affected by your suggestion (save ends)".
  // The sentences after it hang their rules on the label ("while affected by shade venom, …").
  {
    // "that target gains the mark of the Raven Queen until the end of the encounter" (The Raven Queen's Shroud) is
    // a labelled effect too — a designation the engine has no feature for is a name the rules find it by.
    const m = /\b(?:is|are|becomes?)\s+(?:also\s+)?(?:affected by|under the effect of)\s+(?:your |the |this |its |his or her )?([a-z][a-z' -]{2,40}?)(?:\s+power)?\s*(?=\(|until\b|,|\.|;|$)/i.exec(clause)
      ?? /\b(?:gains?|bears?|receives?)\s+the mark of (?:the\s+)?([a-z][a-z' -]{2,40}?)\s*(?=\(|until\b|,|\.|;|$)/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const label = /\bmark of\b/i.test(m[0]) ? `mark of the ${norm(m[1]).toLowerCase()}` : norm(m[1]).toLowerCase();
      effects.push(withWho<Effect & { kind: 'affectedBy' }>({ kind: 'affectedBy', label, duration: dur }, whoFrom(subj, ctx), 'target'));
    }
  }

  // ── mark (duration required) ───────────────────────────────────────────
  // S6 (condition.markMulti): the object is any subject phrase — "you mark each enemy adjacent to you" (Mark
  // of Talons), "you mark each enemy within 3 squares of you" (Indomitable Battle Strike), "you mark each
  // target" (Erupting Font), "you mark that enemy" (Arms Master Challenge), "you mark each enemy you can see".
  // 0.8.330 (Mark of the Vigilante: "whenever you hit an enemy …, you can mark THE ENEMY until the end of your next turn"):
  // "the enemy" / "the creature" is the creature the sentence is about, as "that enemy" is.
  for (const m of clause.matchAll(/\bmarks?\s+((?:the target|it|you|the triggering [a-z]+|(?:that|the) (?:enemy|creature)|that target|each target|every target|both targets|(?:each|every|all|one|any|an|one or two)\b[^.;,()]{0,60}?))(?=\s*(?:until|\(|,|\.|;|$)|\s+(?:until|and)\b)/gi)) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length) || !dur) continue;
    // 0.8.308 (Blood of Nature's Foes, Mark of Talons): the subject of a SECOND verb begins at the joiner.
    // "You shift 3 squares AND THEN mark each enemy adjacent to you" reached this reader first (the move
    // grammar runs ~300 lines below it), and `subjectBefore` — which walks back to the previous COMMA, and
    // there is none — handed it the whole head. `cover()` then blanked the shift's own words, so the move
    // reader skipped them as already spoken for AND the residue check saw nothing left: the shift vanished
    // with no effect and no note, on a card whose whole point is the movement. `moverBefore` is the joiner-aware
    // walk the movement grammar has used since W8; the mark's subject never reaches past "and then".
    cover(i - moverBefore(i).length, i + m[0].length);
    // "one or two enemies adjacent to you" (Goading Maneuver): up to two of them (the engine's nearest; the seat's
    // pick is Phase 9's).
    const max = /^one or two\b/i.test(m[1]) ? 2 : /^one\b/i.test(m[1]) && /\b(?:adjacent|within)\b/i.test(m[1]) ? 1 : null;
    effects.push(withWho<Effect & { kind: 'mark' }>(
      { kind: 'mark', duration: dur, ...(ctx.markFeature ? { feature: ctx.markFeature } : {}), ...(max ? { max } : {}) },
      whoFrom(m[1], ctx), 'target'));
  }
  // "you are no longer marked" (False Bravado), "you are no longer marked by any enemy" (Momentary Respite), "the
  // marked condition ends" (Shed the Mark), "all of the target's marks end" (Covenant of Vengeance), "if you are
  // marked, that condition ends" (Wellspring of Renewal).
  {
    const m = /\b(you|the target|it|he or she|each ally[^.;,]{0,30}?) (?:is|are) no longer marked(?: by (?:you|any enemy|anyone|any creature))?\b|\bthe marked condition ends\b(?!\s+on\b)|\ball (?:of )?(?:the target's|its|your|his or her) marks end\b|\bend that condition\b|\bthat condition ends\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      const who = m[1] ? whoFrom(m[1], ctx) : /target's|its\b/i.test(m[0]) ? 'target' : ctx.who === 'trait' || ctx.who === 'effect' ? 'self' : 'target';
      effects.push({ kind: 'endEffects', which: ['marked'], who: who ?? 'self' });
    }
  }

  // 0.8.353 (O-GRAMMAR-E item 5 — Marshal's Interdiction: "In addition, you designate the enemy as your MARSHAL'S QUARRY until the
  // end of the encounter"): a named designation that is not one of the class designations below is a labelled marker on the
  // creature (`affectedBy`), which a feature reads by its label (the Sentinel Marshal's save bonus against its quarry's effects).
  {
    const m = namedDesignation(clause);
    if (m && !covered(m.index, m.index + m.length)) {
      cover(m.index, m.index + m.length);
      effects.push({ kind: 'affectedBy', label: m.label, duration: m.duration, who: 'target' } as Effect);
    }
  }
  // ── designations (quarry / curse / oath / shroud) ──────────────────────
  {
    const m = /\bas (?:your|its) (quarry|curse|oath|shroud)\b/i.exec(clause);
    if (m && !covered(0, clause.length)) {
      cover(0, clause.length);
      effects.push({ kind: 'designate', which: m[1].toLowerCase() as 'quarry' | 'curse' | 'oath' | 'shroud', who: 'target' });
    }
  }

  // ── S5: the movement grammar ────────────────────────────────────────────
  // One pass for every way the corpus moves a creature: forced movement with its twists, shifts, teleports,
  // walks and flights with an object phrase ("you teleport the target 5 squares"), a half speed, an ability
  // count, a destination with no count at all ("You teleport the target to a square adjacent to you"), swaps,
  // speeds and modes gained, a no-provoke sentence, and the timing that ties a move to its attack.
  const timing = timingIn(clause) ?? ctx.sentenceTiming ?? null;
  const moveStart = effects.length;
  // S7: the companion as the thing moved — "you can move your spirit companion 3 squares", "teleport your familiar
  // 10 squares", "you can also move the spirit a number of squares equal to your speed".
  // The object's tail reaches 40 characters so that "one ally adjacent to your spirit companion" (33) is one phrase.
  const OBJECT = String.raw`(the target|it|each target|yourself|you|the ally|that ally|each ally[^,.;]{0,40}?|one ally[^,.;]{0,40}?|an ally[^,.;]{0,40}?|the enemy|that enemy|each enemy[^,.;]{0,40}?|the triggering (?:enemy|ally|creature)|the primary target|the secondary target|each creature[^,.;]{0,40}?|${COMPANION_NOUN})`;
  const COUNT = String.raw`(?:up to\s+)?(\d+|one|two|three|four|five|six|seven|eight|ten)\s+squares?`;
  // 0.8.331 (lane items-owed-1003 — Expeditious Retreat, Sonic Burst; 12 corpus cards): "You shift up to TWICE your
  // speed", "You move twice your speed", "a number of squares equal to twice your speed" — the multiplier shares the
  // half's capture group (the group numbers below stay as they were) and rides the move as `times: 2`.
  const SPEED = String.raw`(?:a number of squares equal to\s+)?(?:up to\s+)?((?:one-)?half\s+(?:of\s+)?|twice\s+)?(?:your|its|his or her|his|her|their)\s+speed`;
  // W8 (move.forcedSpecial): the ability count is written four ways in the corpus and only one was read.
  // "a number of squares UP TO 3 + your Charisma modifier" (Turn Undead, Casting Ripples, Smite Undead,
  // Thunderous Word) is the same distance as "equal to"; "a number squares equal to 3 + your Wisdom modifier"
  // (Clear the Slate) drops the "of"; "his or her" is the third-person spelling beside "your"/"its".
  const ABILITY = String.raw`(?:up to\s+)?a number (?:of )?squares (?:equal to|up to) (?:(\d+)\s*\+\s*)?(?:your|its|his or her|their) (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier`;
  const stampMoves = (): void => {
    // S8a (move.shiftBeforeAfter): "Before and after the attack, you can shift 1 square" (Subtle Cut, Rolling Stab;
    // 8 cards) is TWO shifts — one lifted to the before stage, one after the attack — not a choice between them.
    if (/\bbefore\s+and\s+after\s+(?:you\s+)?(?:attack|the\s+attack|this\s+attack|that\s+attack)\b/i.test(clause)) {
      for (const e of effects.slice(moveStart)) {
        if (!MOVE_LIKE.has(e.kind)) continue;
        (e as { timing?: MoveTiming }).timing = 'before';
        effects.push({ ...e, timing: 'after' } as Effect);
      }
      return;
    }
    if (!timing) return;
    for (const e of effects.slice(moveStart)) if (MOVE_LIKE.has(e.kind)) (e as { timing?: MoveTiming }).timing = timing;
  };
  const squaresOf = (count: string | undefined, speedWord: string | undefined, half: string | undefined, flat: string | undefined, ability: string | undefined): { squares: MoveSquares; ability?: AbilityKey; times?: number } => {
    if (count) return { squares: SQUARE_WORDS[count.toLowerCase()] ?? parseInt(count, 10) };
    if (speedWord && half && /^twice\b/i.test(half)) return { squares: 'speed', times: 2 };
    if (speedWord) return { squares: half ? 'halfSpeed' : 'speed' };
    if (ability) return { squares: flat ? parseInt(flat, 10) : 0, ability: ABILITY_WORDS[ability.toLowerCase()] };
    return { squares: 'any' };
  };

  // "This movement doesn't provoke opportunity attacks." / "You do not provoke an opportunity attack from the
  // target for this movement." / "This attack doesn't provoke opportunity attacks." — a clause of its own; the
  // tail of `parseEffectText` folds a move scope onto the move before it.
  {
    // 0.8.322 (dY7uG1aNHLyMBaR74cBT — Pass Forward): "AS LONG AS YOU END THIS MOVEMENT IN A SQUARE ADJACENT
    // TO THAT ENEMY, your movement does not provoke opportunity attacks from that enemy" — the condition comes off the
    // front and rides the effect (`ifEndsAdjacent`); the fold below puts it on the move as `noProvokeIf`, and the walk
    // judges it from its planned end. The sentence had been reported whole.
    const cond = /^as long as (?:you|it) ends? (?:this|the|that|your|its) (?:movement|move) (?:in a (?:square|space) )?adjacent to (?:that|the) (?:enemy|creature|target),?\s*/i.exec(clause.trim());
    // 0.8.330 (the monk's Movement Techniques): "DURING THIS MOVEMENT, you don't provoke opportunity attacks from that
    // enemy" (Twin Thunders) — the head names the move the sentence folds onto, which the fold already finds.
    const body = (cond ? clause.trim().slice(cond[0].length) : clause.trim()).replace(/^during (?:this|the|that|your) (?:movement|move)\s*,\s*/i, '');
    // 0.8.330: the exemption for enemies named by what they are, not as the target (`NoProvokeAmong`) — "from the
    // first enemy you move away from" (Open the Gate of Battle), "from prone enemies" (Strike the Avalanche), "when
    // moving away from enemies adjacent to you at the start of this movement" (Feigned Opening). One card each.
    const among = cond ? null : /^you\s+(?:do not|don't)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?\s+(?:from\s+(?:(the first enemy you move away from)|(prone enemies|enemies that are prone))|(when moving away from enemies adjacent to you at the start of (?:this|the|that|your) (?:movement|move)))\.?$/i.exec(body);
    if (among) {
      cover(0, clause.length);
      effects.push({ kind: 'noProvoke', scope: 'move', among: among[1] ? { first: true } : among[2] ? { condition: 'prone' } : { adjacentAtStart: true } });
      return;
    }
    const m = /^(?:(?:this|the|that|your|such|these|those|it|doing so|movement made as part of the charge)\s+)?(?:(movement|move|shift|jump|teleport|charge|movements|moves|attack|attacks|ranged attacks|power|secondary attack|tertiary attack)\b[^.;]{0,30}?)?\s*(?:does not|doesn't|do not|don't|never)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?(?:\s+from\s+(the target|that enemy|the enemy|the triggering (?:enemy|creature)|it|the target of your attack|the grabbed creature))?(?:\s+(?:for|during|when|while|by|as)\b[^.;]{0,70})?$/i.exec(body);
    const you = /^you\s+(?:do not|don't)\s+provoke\s+(?:an\s+)?opportunity\s+attacks?(?:\s+from\s+(the target|that enemy|the enemy|the triggering (?:enemy|creature)|it|the target of your attack|the grabbed creature))?(?:\s+(?:for|during|when|while|by|as)\b[^.;]{0,70})?$/i.exec(body);
    const hit = m ?? you;
    if (hit) {
      const noun = (m?.[1] ?? '').toLowerCase();
      const scope: 'move' | 'attack' = /attack|power/.test(noun) ? 'attack' : 'move';
      const from = (m ? m[2] : you![1]) ? 'target' as const : undefined;
      // The condition names the creature the exemption is about, so it is that creature's alone.
      if (cond && (scope !== 'move' || !from)) { notAutomated.push(norm(clause)); cover(0, clause.length); return; }
      cover(0, clause.length);
      effects.push({ kind: 'noProvoke', scope, ...(from ? { from } : {}), ...(cond ? { ifEndsAdjacent: true as const } : {}) });
      return;
    }
  }

  // 0.8.322 (ZjDbolqCcAxDVpDMU6Yn + vel3osZaf3Uc4eOK4whQ — Victim of the Feywild): "you can teleport one or
  // two allies within 5 squares of the target each to different squares adjacent to the target" — a pick of one ally
  // (then, on "one or two", another the first pick left out), each teleported beside the POWER's target. The allies
  // are the actor's choice (`choose`, declinable — the seat's window); the square is the engine's nearest beside the
  // target, and a target the hit dropped still anchors it where it fell. The line had been reported whole.
  {
    const m = /^(?:and\s+)?you\s+(?:can|may)\s+teleport\s+(one or two|up to two|one|two|an?)\s+all(?:y|ies)\s+within\s+(\d+)\s+squares?\s+of\s+(?:the\s+target|it)(?:\s+each)?\s+to\s+(?:a\s+|an\s+|different\s+)?(?:unoccupied\s+)?(?:squares?|spaces?)\s+adjacent\s+to\s+(?:the\s+target|it)$/i.exec(clause.trim());
    if (m) {
      const who = `oneAllyWithin${parseInt(m[2], 10)}OfTarget` as EffectWho;
      const port = (): Effect => ({ kind: 'teleport', squares: 'any', who: 'ally', destination: 'adjacentToTarget' });
      const second: Effect[] = /two/i.test(m[1]) ? [{ kind: 'choose', who, optional: true, except: 'pickedThisList', then: [port()] }] : [];
      cover(0, clause.length);
      effects.push({ kind: 'choose', who, optional: true, then: [port(), ...second] });
      return;
    }
  }

  // "Choose an ally within 5 squares of you." / "Choose one enemy you can see." — the pick the sentences after it
  // hang on (the tail of `parseEffectText` nests them); "Choose two targets" and a square are not expressible.
  {
    // 0.8.351 (T-WARLORD-A, Opening Shove: "Then choose one ally you can see."): a leading "Then" is the sequence word.
    const m = /^(?:then,?\s+)?(?:you\s+)?choose\s+(an?|one)\s+(ally|enemy|creature|target)\b([^.;]{0,70})$/i.exec(clause.trim());
    if (m) {
      const tail = m[3].replace(/\bthat you can see\b|\byou can see\b/gi, ' ').trim();
      const noun = m[2].toLowerCase();
      const within = /\bwithin\s+(\d+)\s+squares?\b(\s+of\s+(?:the\s+)?(target|it))?/i.exec(tail);
      const adjacent = /\badjacent to (?:you|yourself)\b/i.test(tail);
      // 0.8.309 (Battle Chant): "Choose an enemy IN THE BURST" — the pick comes from the power's own area, which
      // is where a close or area card's sentence points when it names no distance of its own.
      const inArea = /\bin\s+(?:the\s+)?(?:burst|blast|area)\b/i.test(tail);
      const restWords = tail.replace(/\bwithin\s+\d+\s+squares?(?:\s+of\s+(?:you|yourself|the target|it))?\b/i, ' ').replace(/\badjacent to (?:you|yourself)\b/i, ' ').replace(/\bin\s+(?:the\s+)?(?:burst|blast|area)\b/i, ' ').replace(/[.,;]/g, ' ').toLowerCase().split(/\s+/).filter(t => t.length >= 3 && !FILLER.has(t));
      if (restWords.length === 0) {
        const side = noun === 'ally' ? 'Ally' : noun === 'enemy' ? 'Enemy' : 'Creature';
        const who: EffectWho = within ? (`one${side}Within${parseInt(within[1], 10)}${within[2] ? 'OfTarget' : ''}` as EffectWho)
          : inArea ? (`one${side}InArea` as EffectWho)
          : adjacent ? (noun === 'enemy' ? 'oneAdjacentEnemy' : noun === 'ally' ? 'ally' : 'oneAdjacentCreature')
          : (`one${side}Within99` as EffectWho);
        cover(0, clause.length);
        effects.push({ kind: 'choose', who, then: [] });
        return;
      }
    }
  }

  // Speeds and modes: "you gain a fly speed of 8", "gain a climb speed equal to your speed", "you can hover",
  // "gain phasing", "you ignore difficult terrain". Under a clock (the clause's or the line's) it is a
  // condition; on a feature with none it is the standing trait or speed the feature compiler hoists. A power's
  // sentence with no clock at all is reported rather than guessed.
  {
    // GRIND w12 (move.speedAndModes): the speed the corpus writes THREE ways the reader did not have.
    //  · "your NORMAL speed" / "your ADJUSTED speed" is your speed (Form of the Primeval Spider, Form of the
    //    Primeval Serpent, Plague of Rooted Majesty).
    //  · A speed with the number LEADING — "equal to 2 + your speed" (Sky Talon) — is NOT read: `value` is
    //    `number | 'speed'`, so the only thing this reader could say is the bare number, and a fly 2 where the
    //    card grants a fly 8 is a false claim. The `\d+(?!\s*[+-])` lookahead makes the match fail rather than
    //    let that happen the moment "In this form" became a clock. See GRIND-LOG "Needs the engine".
    //  · A speed with the number TRAILING — "equal to your speed + 2" (Draconic Form) — reads as `'speed'`,
    //    the same rounding W7 rule 7 already makes for the movement beside it ("You move up to your speed -2"
    //    is `move squares:'speed'`); one convention, not two.
    const SPD = String.raw`(\d+(?!\s*[+-])|(?:your|its|his or her)(?: normal| adjusted)? speed)`;
    const modes: Array<[RegExp, Extract<Effect, { kind: 'moveMode' }>['mode']]> = [
      [new RegExp(String.raw`\b(?:gains?|have|has|get|gets)\s+(?:an?\s+)?(fly|climb|swim|burrow|teleport)\s+speed\s+(?:of\s+|equal to\s+)?${SPD}`, 'i'), 'fly'],
      // GRIND w12: the JOINER stands in for the verb (Wave 10's conjunct shape) — "Until the end of the
      // encounter, you gain phasing AND A FLY SPEED OF 6, and you can hover" (Mantle of the Astral Champion),
      // "You gain phasing and a fly speed of 6 until the end of your next turn" (Vengeful Apparition),
      // "and gain a climb speed equal to your normal speed" (Form of the Primeval Spider).
      [new RegExp(String.raw`(?:^|,|\band\b)\s*(?:an?\s+)?(fly|climb|swim|burrow|teleport)\s+speed\s+(?:of\s+|equal to\s+)?${SPD}`, 'i'), 'fly'],
      // GRIND w12: the mode and its value with the word "speed" left out — "You gain teleport 2 as an additional
      // movement mode" (Wayfarer's Step, Astral Step), "fly 6 (hover, maximum altitude 2 squares)" (Haunting
      // Form), "you gain fly 4 (altitude limit 2, hover)" (Form of the Vengeful Storm). Not "teleport 3 squares",
      // which is a move this power makes now and the move readers own.
      [/\b(?:gains?|have|has|get|gets)\s+(fly|climb|swim|burrow|teleport)\s+(\d+)\b(?!\s*(?:squares?|\+))/i, 'fly'],
      [/(?:^|,|\band\b)\s*(fly|climb|swim|burrow|teleport)\s+(\d+)\b(?!\s*(?:squares?|\+))/i, 'fly'],
      [/\b(?:gains?|have|has)\s+phasing\b|^phasing$/i, 'phasing'],
      [/\b(?:can|may)\s+hover\b|\bgains?\s+hover\b/i, 'hover'],
      [/\bignores?\s+difficult terrain\b/i, 'ignoreDifficultTerrain'],
    ];
    // Wave 7 (move.speedAndModes): "This movement ignores difficult terrain." (Nomad's Pursuit) — the subject IS
    // the movement, so there is no "during …" phrase to clock the clause with; the movement happens on this turn.
    // The trailing and leading spellings are clocked by the clause's own reader above.
    const MOVE_IS_SUBJECT = /^\s*(?:this|that|the) (?:move|movement|shift)\b/i.test(clause.trim());
    for (const [re, fallbackMode] of modes) {
      const m = re.exec(clause);
      if (!m || covered(m.index, m.index + m[0].length)) continue;
      // SC1 (the elf's Wild Step): "You ignore difficult terrain when you shift" — the tail scopes the mode to a
      // shift, which is its own standing trait (no clock; a feature's sentence).
      if (fallbackMode === 'ignoreDifficultTerrain' && !m[1]) {
        const tail = /^\s+(?:when|whenever|while)\s+(?:you|it)\s+shifts?\b/i.exec(clause.slice(m.index + m[0].length));
        if (tail && ctx.who === 'trait' && !dur) {
          const subj = subjectBefore(m.index);
          cover(m.index - subj.length, m.index + m[0].length + tail[0].length);
          effects.push({ kind: 'trait', trait: 'ignoreDifficultTerrainWhenShifting' });
          continue;
        }
      }
      const mode = m[1] ? (m[1].toLowerCase() as Extract<Effect, { kind: 'moveMode' }>['mode']) : fallbackMode;
      const value = m[2] ? (/speed/i.test(m[2]) ? 'speed' as const : parseInt(m[2], 10)) : undefined;
      const subj = subjectBefore(m.index);
      // GRIND w12: a conjunct's subject belongs to the HEAD of the sentence ("you gain phasing AND a fly speed
      // of 6"), so the match may not swallow the words before the joiner — the head has its own reader.
      const conjunct = /^\s*(?:,|and\b)/i.test(m[0]);
      const clock = dur ?? (MOVE_IS_SUBJECT ? 'thisTurn' as const : null);
      if (!clock && ctx.who !== 'trait') { notAutomated.push(`${norm(clause)} (a mode or speed with no clock)`); cover(0, clause.length); return; }
      let end = m.index + m[0].length;
      // GRIND w12: the qualifier the compendium hangs on a fly speed in brackets — "fly 6 (hover, maximum
      // altitude 2 squares)" (Haunting Form), "fly 4 (altitude limit 2, hover)" (Form of the Vengeful Storm).
      // `hover` is the second mode; the altitude is a dimension the flat map does not model and is reported.
      const paren = mode === 'fly' ? /^\s*\(([^)]*)\)/.exec(clause.slice(end)) : null;
      if (paren && /\bhover\b|\baltitude\b/i.test(paren[1])) {
        end += paren[0].length;
        const alt = /\b(?:maximum altitude|altitude limit)[^,)]*/i.exec(paren[1]);
        if (alt) notAutomated.push(norm(alt[0]));
      }
      // GRIND w12: "You gain teleport 2 AS AN ADDITIONAL MOVEMENT MODE" (Wayfarer's Step) — the tail names what
      // the reader just made, so it belongs to the match rather than to the residue.
      const tail = /^\s+as an? (?:additional|extra) movement mode/i.exec(clause.slice(end));
      if (tail) end += tail[0].length;
      cover(conjunct ? m.index : m.index - subj.length, end);
      effects.push(withWho<Effect & { kind: 'moveMode' }>({ kind: 'moveMode', mode, ...(value != null ? { value } : {}), ...(clock ? { duration: clock } : {}) }, whoFrom(subj, ctx), 'self'));
      if (paren && /\bhover\b/i.test(paren[1])) {
        effects.push(withWho<Effect & { kind: 'moveMode' }>({ kind: 'moveMode', mode: 'hover', ...(clock ? { duration: clock } : {}) }, whoFrom(subj, ctx), 'self'));
      }
    }
  }

  // Swapping places: "You swap places with the target", "You and the target swap places", "You teleport yourself
  // and the target, swapping positions", "You and the target teleport, swapping positions".
  // Wave 7 (move.speedAndModes): the same exchange in the spellings the reader did not have — "swapping PLACES"
  // wherever "swapping positions" already read (Touch of Ruin); the movement said in full between the pair and the
  // swap ("You and the target each shift 1 square as a free action, swapping positions" — Avandra's Rescue; "You
  // and the target each teleport up to 5 squares, swapping positions" — Dimensional Confusion), which is ONE
  // exchange and not a move plus an exchange, so the movement phrase is covered here; the partner named after the
  // verb ("you can teleport up to 10 squares, swapping places with the target" — Lunar Transposition); and the
  // pair named by the TARGET line rather than in the sentence ("Each target teleports, swapping positions" —
  // Dimension Switch, whose Target is "You and one ally in the burst"), whose partner is that ally.
  {
    const WITH = String.raw`(the target|the primary target|it|you|one creature adjacent to you|an ally[^,.;]{0,30}?|one ally[^,.;]{0,30}?|that ally|the ally|either the target or one ally adjacent to you)`;
    const SWAP = String.raw`(?:swapping|swaps?|switching|switch(?:es)?|exchanging|exchanges?)\s+(?:positions|places)`;
    // The pair's own movement, said between them and the swap: "each shift 1 square as a free action,".
    const MOVED = String.raw`(?:each\s+)?(?:teleports?|shifts?)\b[^,.;]{0,34},\s*`;
    const m = new RegExp([
      String.raw`\b(?:you\s+)?(teleports?|shifts?)\s+(?:yourself|you)\s+and\s+${WITH}\s*,?\s*${SWAP}\b`,
      String.raw`\b(?:you and ${WITH}|the target and you)\s+(?:${MOVED})?${SWAP}\b`,
      String.raw`\b(?:you|the target|it)\s+(?:can\s+|may\s+)?(?:${MOVED})?${SWAP} with ${WITH}\b`,
      String.raw`\b(?:each target|the targets|both targets)\s+(?:teleports?|shifts?)\s*,?\s*${SWAP}\b`,
    ].join('|'), 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      const mode = /teleport/i.test(m[0]) ? 'teleport' as const : 'shift' as const;
      // "Each target teleports, swapping positions": the sentence names no partner because the Target line does —
      // the pair is the actor and the one ally it names, so the ally is the half the actor exchanges with.
      const pairFromTargetLine = /^(?:each|the|both) targets?\b/i.test(m[0]);
      const partner = pairFromTargetLine ? 'ally' : (m[2] ?? m[3] ?? m[4] ?? '').toLowerCase();
      // "…and EITHER the target OR one ally adjacent to you" (Violent Ubiquity) is a choice the grammar has no
      // shape for; it takes the first branch, the target, as waves 4 and 6 did with the alternations they met.
      const w = partner && !/^(?:the target|the primary target|it|you|either the target or one ally adjacent to you)$/.test(partner) ? whoFrom(partner, ctx) : null;
      effects.push({ kind: 'swapPlaces', ...(w && w !== 'self' ? { with: w } : {}), mode });
    }
  }

  // 0.8.314 (Guardian's Counter): "You become the target of the triggering attack, in place of the
  // ally." The guardian takes the swing the ally was about to take — the whole point of the card, and until now
  // an unread sentence beside a swap that moved the tokens and changed nothing else. Also printed "instead of
  // the ally", "in place of the target" (Shielding Word's kin) and with "you are the target".
  //
  // 0.8.315 (review round): and the OTHER way the same redirect is printed — from the ATTACK's side rather
  // than the target's. Watch Out! (ID_FMP_POWER_14153) says "The triggering attack misses your ally and hits
  // you instead", which is the same swap of who is standing in the way, and until now compiled to nothing at
  // all: the card's whole point was reported as unread prose while its deferred healing surge fired.
  // 0.8.331 (lane items-owed-1003): the attack re-aimed at SOMEBODY ELSE beside the owner — "The triggering enemy instead
  // targets a creature of your choice adjacent to you" (Skald's Armor, six tiers), "You redirect the attack to another
  // creature adjacent to you, other than the attacker" (Torture Reality). An interrupt payload the compiler lifts onto
  // `interruptEffect: 'redirect'` with the kind of creature (`redirectPick`); never the attacker itself.
  {
    const ADJ = String.raw`(?:a|an|another|one)\s+(creature|enemy|ally)(?:\s+of your choice)?\s+adjacent to you(?:\s+of your choice)?(?:,?\s+other than the (?:attacker|triggering enemy))?`;
    const m = new RegExp(String.raw`\b(?:the|that)\s+(?:triggering\s+)?(?:enemy|attacker|creature|attack)\s+instead\s+targets\s+${ADJ}|\byou\s+redirect\s+(?:the|that)\s+(?:triggering\s+)?attack\s+to\s+${ADJ}`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'redirectAttack', pick: (m[1] ?? m[2]).toLowerCase() as 'creature' | 'enemy' | 'ally' });
    }
  }
  {
    const takeIt = /\byou (?:become|are now|are)\s+the target of (?:the|that|this) triggering attack\b(?:\s*,?\s*(?:in place of|instead of|rather than)\s+(?:the\s+)?(?:ally|target|creature))?/i;
    const missesThem = /\b(?:the|that|this) triggering attack\s+(?:misses|missed)\s+(?:your|the)\s+(?:ally|target|companion|mount)\s+and\s+(?:hits?|strikes?)\s+you\s+instead\b/i;
    const m = takeIt.exec(clause) ?? missesThem.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'becomeTarget' });
      // Fidelity, said out loud: `redirectToMe` re-aims the swing and judges the SAME d20 against the new
      // target's own defence (RC p.236 — the interrupt does not re-roll), so a roll that beat the ally's AC
      // and not yours produces a miss. This phrasing prints an automatic hit on you, and that half is not
      // modelled: the ally is protected either way, but "hits you instead" may come out as a miss.
      if (!takeIt.test(clause)) notAutomated.push('the triggering attack is re-aimed at you and judged against your own defence; the printed automatic hit on you is not modelled');
    }
  }

  // Forced movement: "push the target 2 squares", "you slide the enemy three squares into a square adjacent to
  // you" (Unbalancing Parry), "You pull the target to a square adjacent to you" (Stroke of Doom), "you push the
  // target its speed" (Craven Chorus), "slide the target a number of squares equal to 3 + your Wisdom modifier"
  // (Clear the Slate), "you push each enemy in the blast other than the target 3 squares" (Concussive Spike).
  // W8 (move.forcedSpecial): a DESTINATION may stand in for the distance on a forced move exactly as it already
  // does on a shift or a teleport — "you pull it adjacent to you" (Gash and Goad, Single Combat Assault, Culling
  // Out), "you slide an ally who is adjacent to the target to another space adjacent to it" (Scorpion's Claw
  // Strike). It is read in a SECOND pass, for the reason the move reader below records: with the destination
  // allowed to stand in for the count from the start, the lazy object phrase of "push each enemy adjacent to you
  // 3 squares" would win and the 3 squares would be lost.
  const FORCE_HEAD = String.raw`\b(push(?:es|ed)?|pull(?:s|ed)?|slides?|slid)\b([^.;]{0,60}?)`;
  // 0.8.330 (Luring Steel augment 4): "you pull each enemy within 2 squares of you 1 square" — a count followed by "of"
  // is the object's own "within N squares of X", never the distance; the lazy object stopped at "within" and the pull
  // moved the target 2 squares. With the lookahead the object grows to the whole phrase and the distance is the 1 square.
  const FORCE_AMOUNT = String.raw`(?:\b${COUNT}\b(?!\s+of\b)|\b${SPEED}|\b${ABILITY})`;
  // The named square ("to another space adjacent to it") is read before the bare "adjacent to", for the same
  // reason the passes are ordered at all: "slide an ally who is adjacent to the target to another space adjacent
  // to it" (Scorpion's Claw Strike) has an "adjacent to" inside its OBJECT phrase, and a bare-first reader would
  // stop the object at "an ally who is" and leave the real destination on the floor.
  const FORCE_DEST_TO = String.raw`(?=\s+(?:in)?to (?:a|an|the|any|another) (?:nearest )?(?:unoccupied )?(?:space|square))`;
  const FORCE_DEST_ADJ = String.raw`(?=\s+adjacent to )`;
  // 0.8.318 (round 3): a ROLLED distance — "you push the target 1d6 squares" (Call of the Plague), "Push the enemy 1d4
  // squares" (Bashing Shield) — rolled when it lands. With a flat part ("push that creature 1d4 + 2 squares" — Cloak of
  // Freezing Wind) it is read in the loop below, where the count had taken the flat 2 alone.
  for (const m of clause.matchAll(new RegExp(String.raw`${FORCE_HEAD}(\d+d\d+)\s+squares?\b`, 'gi'))) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const verb = m[1].toLowerCase();
    cover(i - moverBefore(i).length, i + m[0].length);
    effects.push(withWho<Effect & { kind: 'forcedMove' }>({
      kind: 'forcedMove', move: verb.startsWith('push') ? 'push' : verb.startsWith('pull') ? 'pull' : 'slide', squares: 0, dice: m[3].toLowerCase(),
    }, whoFrom(m[2].trim(), ctx), 'target'));
  }
  const forceMatches = [
    ...clause.matchAll(new RegExp(FORCE_HEAD + FORCE_AMOUNT, 'gi')),
    ...clause.matchAll(new RegExp(`${FORCE_HEAD}(?:${FORCE_AMOUNT}|${FORCE_DEST_TO})`, 'gi')),
    ...clause.matchAll(new RegExp(`${FORCE_HEAD}(?:${FORCE_AMOUNT}|${FORCE_DEST_ADJ})`, 'gi')),
  ];
  for (const m of forceMatches) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    // "…only if it can end the pull adjacent to you" / "you must end the slide in a square adjacent to an ally":
    // here the verb is the NOUN of the move already read, not a second forced movement.
    if (/\bends?\s+(?:the|this|that|its|your|his or her)\s+$/i.test(clause.slice(0, i))) continue;
    const verb = m[1].toLowerCase();
    // 0.8.330 (Windy Assault): "pull each enemy within 5 squares of you THAT IS MARKED BY YOU 2 squares" — a within-N
    // object with a relative clause after its anchor is a filter the who grammar does not carry (`whoFrom` reads the
    // radius and drops the rest), so the pull would reach every enemy in range. Left unread, and so reported.
    if (/\bwithin\s+\S+\s+squares?\b.*\b(?:that|who|which)\b/i.test(m[2].replace(/\b(?:that |whom |who )?you can (?:see|hear|reach)\b|\bwho can (?:see|hear|reach) you\b/gi, ' '))) continue;
    // 0.8.351 (O-GRAMMAR-B item 4): a forced move's own destination words first — a named anchor ("adjacent to the
    // anomaly"), a square set ("outside the burst", "adjacent to any creature", "within the zone created by guarded land"),
    // "toward the attack's origin square" (read, no destination: the pull already measures from it).
    const fd = forcedDestination1105(clause.slice(i + m[0].length));
    const dest: { dest: MoveDestination; s: number; e: number; anchorName?: string } | null = fd
      ? (fd.dest ? { dest: fd.dest, s: i + m[0].length, e: i + m[0].length + fd.len, ...(fd.anchorName ? { anchorName: fd.anchorName } : {}) } : null)
      : destinationIn(clause, i + m[0].length);
    if (fd && !fd.dest) cover(i + m[0].length, i + m[0].length + fd.len);
    // 0.8.330: a push, pull or slide "to a square adjacent to the blast" is aimed at the area's ring, which the forced
    // move's greedy path does not aim at — left unread (Elemental Translation, Watery Sphere, Searing Wind of the South).
    // 0.8.351 (O-GRAMMAR-B item 4): unless the forced-move reader above took it — the engine picks among the squares in
    // reach that qualify (`squareSetOk`).
    if (dest && !fd && /Area$/.test(dest.dest) && dest.dest !== 'inArea') continue;
    const amount = squaresOf(m[3], /\bspeed\b/i.test(m[0]) ? 'speed' : undefined, m[4], m[5], m[6]);
    if (amount.squares === 'any' && !dest) continue;
    // 0.8.331: a forced move has no multiplier slot — "twice its speed" is left unread (reported), not moved once.
    if (amount.times) continue;
    cover(i - moverBefore(i).length, i + m[0].length);
    if (dest) cover(dest.s, dest.e);
    let obj = m[2].trim();
    // 0.8.318 (round 3): "1d4 + 2 squares" — the dice ride in front of the count the amount took.
    const rolledPart = typeof amount.squares === 'number' && !amount.ability ? /\s*\b(\d+d\d+)\s*\+\s*$/i.exec(obj) : null;
    if (rolledPart) obj = obj.slice(0, rolledPart.index).trim();
    let who = whoFrom(obj, ctx);
    // 0.8.351 (O-GRAMMAR-B item 4 — Zephyr Carry): an object the subject grammar cannot read is remembered, so the line's end
    // can bind it to the anchor a later move names (`bindAnchorMovers`).
    const unreadObject = !who ? obj : null;
    // 0.8.308 (Thundering Howl): "Each enemy in the blast takes 1d6 thunder damage AND IS PUSHED 1 square" — a
    // forced move joined by a bare "and", with NO mover of its own, is about the creature the clause has been
    // talking about. `whoFrom('')` is null and the fallback is the attack's own target, so the push landed on the
    // one creature the blast's riders are aimed away from. It inherits the subject the clause has already
    // established instead. Only when the verb truly names nobody (a passive "is pushed", an elided object); a
    // phrase this grammar cannot read is still the fallback's, and a self-aimed predecessor is never inherited —
    // "you shift 2 squares and push the target" moves the target, not the actor.
    if (!who && !obj.replace(/^(?:and|then|or|also|is|are|it is|they are)\b\s*/i, '').trim()) {
      const prior = [...effects.slice(before)].reverse().find(e => {
        const w = (e as { who?: EffectWho }).who;
        return !!w && w !== 'self';
      });
      who = (prior as { who?: EffectWho } | undefined)?.who ?? null;
    }
    // 0.8.312 (schema 75, Centered Flurry of Blows): "you slide it 1 square to a square adjacent to you, OR 1
    // square in any direction if the target wasn't targeted by the triggering attack" — the alternative right
    // after the destination waives it for a creature the triggering attack did not target. The count is the
    // same 1 square either way; the engine reads the flag against the trigger's target list.
    let destinationOnlyIfTargeted = false;
    if (dest) {
      const tail = /^[\s,]*or\s+(?:\d+|one|two|three)\s+squares?\s+in any direction\s+if\s+(?:the target|it|that creature)\s+(?:wasn['’]t|was not|isn['’]t|is not)\s+(?:targeted by|a target of|included as a target of)\s+the triggering attack\b/i.exec(clause.slice(dest.e));
      if (tail) { destinationOnlyIfTargeted = true; cover(dest.e, dest.e + tail[0].length); }
    }
    // 0.8.318 (round 3, Serpent Arrow): "you slide THE TARGET AND each enemy adjacent to it 1 square" moves both — the
    // object had been read as the neighbours alone. The neighbours go first, found while the target still stands
    // beside them.
    const pair = /^(?:the target|it)\s+and\s+(.+)$/i.exec(obj);
    const alsoWho = pair ? whoFrom(pair[1], ctx) : null;
    if (alsoWho && alsoWho !== 'target' && alsoWho !== 'self') {
      effects.push(withWho<Effect & { kind: 'forcedMove' }>({
        kind: 'forcedMove',
        move: verb.startsWith('push') ? 'push' : verb.startsWith('pull') ? 'pull' : 'slide',
        ...amount,
        ...(rolledPart ? { dice: rolledPart[1].toLowerCase() } : {}),
        ...(dest ? { destination: dest.dest, ...(dest.anchorName ? { anchorName: dest.anchorName } : {}) } : {}),
      }, alsoWho, 'target'));
      who = 'target';
    }
    effects.push(withWho<Effect & { kind: 'forcedMove' }>({
      kind: 'forcedMove',
      move: verb.startsWith('push') ? 'push' : verb.startsWith('pull') ? 'pull' : 'slide',
      ...amount,
      ...(rolledPart ? { dice: rolledPart[1].toLowerCase() } : {}),
      ...(dest ? { destination: dest.dest, ...(dest.anchorName ? { anchorName: dest.anchorName } : {}) } : {}),
      ...(destinationOnlyIfTargeted ? { destinationOnlyIfTargeted: true } : {}),
    }, who, 'target'));
    if (unreadObject) noteUnreadMover(effects[effects.length - 1], unreadObject);
  }

  // Shifts, teleports, walks and flights — with an object phrase, a count, a speed, half a speed, an ability
  // count, or only a destination: "shift 1 square", "You teleport the target 5 squares" (Baleful Teleport), "You
  // shift up to half your speed" (Timely Dodge), "You shift a number of squares equal to your Wisdom modifier"
  // (Invigorating Stride), "You teleport to a square adjacent to the target" (Psionic Ambush), "You teleport
  // adjacent to the target", "You fly and land in a space adjacent to the triggering enemy" (Spirit Steed),
  // "you shift into the square the target vacated" (Savage Advance).
  // S7 (the rows stage's finding): "You teleport one ally adjacent to your spirit companion 5 squares" (Howling
  // Gust) — with a destination allowed to stand in for the count, the lazy object "one ally" won and "adjacent to
  // your spirit companion" became the destination, the 5 squares lost. A move with a COUNT is read first, so the
  // object grows to the whole subject phrase; only then does a destination-only move get its turn.
  // 0.8.307: the direction words that make a printed move leave the floor (see the vertical guard below).
  const VERTICAL_MOVE_RE = /^[\s,]*(?:vertically|upward|downward|straight up|straight down|up or down|down or up|into the air|higher)\b/i;
  const MOVE_HEAD = String.raw`\b(shifts?|teleports?|moves?|flies|fly|walks?|jumps?)\s+(?:${OBJECT}\s+)?`;
  const MOVE_AMOUNT = String.raw`(?:${COUNT}|${SPEED}|${ABILITY})`;
  // W8: "to AN UNOCCUPIED SQUARE adjacent to the triggering enemy" (Far Step Arrow, Fury of Arvandor) — the
  // lookahead named the article and the noun but not the adjectives `destinationIn` itself already reads.
  // 0.8.330 (Eye of Dawn): "to ANY OTHER space in or adjacent to the burst" is a destination too.
  const MOVE_DEST = String.raw`(?=(?:in)?to (?:a|an|the|any|another|any other) (?:nearest )?(?:unoccupied )?(?:space|square)|adjacent to |and land in |into the )`;
  const moveMatches = [
    ...clause.matchAll(new RegExp(MOVE_HEAD + MOVE_AMOUNT, 'gi')),
    ...clause.matchAll(new RegExp(`${MOVE_HEAD}(?:${MOVE_AMOUNT}|${MOVE_DEST})`, 'gi')),
  ];
  for (const m of moveMatches) {
    const i = m.index ?? 0;
    if (covered(i, i + m[0].length)) continue;
    const verb = m[1].toLowerCase();
    const dest = destinationIn(clause, i + m[0].length);
    const amount = squaresOf(m[3], /\bspeed\b/i.test(m[0]) ? 'speed' : undefined, m[4], m[5], m[6]);
    if (amount.squares === 'any' && !dest) continue;
    // 0.8.330 (the monk's Movement Techniques, real-play telemetry): "You move your speed + 2" — the added squares
    // were left behind as too short to report, so every "speed + N" card (Open the Gate of Battle, Fist of Golden
    // Light's + 4, Part the Seas' + 6, Combat Sprint, Another Day's shift; ~55 corpus cards) walked plain speed.
    // They ride the move as `plus`; a teleport has no slot for them and is reported.
    const plusM = amount.squares === 'speed' || amount.squares === 'halfSpeed' ? /^\s*\+\s*(\d+)(?:\s+(?:extra\s+|additional\s+)?squares?)?\b/i.exec(clause.slice(i + m[0].length)) : null;
    const plusAmt = plusM ? parseInt(plusM[1], 10) : 0;
    if (plusM && /^teleport/i.test(m[1])) { notAutomated.push(norm(clause)); cover(0, clause.length); continue; }
    const subj = subjectBefore(i);
    cover(i - subj.length, i + m[0].length + (plusM ? plusM[0].length : 0));
    if (dest) cover(dest.s, dest.e);
    // 0.8.309: the no-provoke tail is READ into the move below (`noProvoke`), so its words are spoken for. They
    // had been left in the residue and reported beside the move that already carried them (Dirty Tricks read as
    // both automated and not); the span is now covered like every other rider the move absorbs.
    {
      const np = new RegExp(`(?:\\band\\s+)?(?:${NO_PROVOKE_RE.source})(?:\\s+from\\s+(?:that|the|this)\\s+(?:enemy|creature|target))?`, 'i').exec(clause);
      if (np && np.index >= i) cover(np.index, np.index + np[0].length);
    }
    const obj = (m[2] ?? '').trim();
    // 0.8.358 (found on Track G, G-j — Move the Battle; then a census of every power): "You slide the target 1 square AND
    // THEN SHIFT 1 square", "you push the target 1 square and shift 1 square to a square the target vacated", "You slide
    // the target 2 squares and can shift into the space the target occupied" — the one who shifts is the one who slid:
    // the sentence's subject. The subject reader takes the nearest noun, which is the OBJECT of the first verb, so the
    // creature that had just been pushed made the user's shift (twelve cards: Relentless Attack, Minotaur Charge, Bull
    // Rush Attack, Switching Leap, Bleed Away, March of Doom, Enemy Undone, Heartstrike, Duel in the Heavens,
    // Annihilating Strike, Armor of Blades, Forceful Reversal). With its own subject ("…and THE TARGET shifts", "The
    // target can then shift") the move is that creature's, as before.
    const afterForcing = !obj ? /\byou\b((?:\s+(?:can|may|then|also))*)\s+(?:slide|push|pull)s?\s+(?:the target|it|him|her|them|(?:that|the|this) (?:enemy|creature|target|foe))\b[^.;]*?\b(?:and(?:\s+then)?|then)\s+(?:(?:can|may)\s+)?$/i.exec(subj) : null;
    const who = obj ? whoFrom(obj, ctx) ?? 'target' : afterForcing ? 'self' : whoFrom(subj, ctx);
    // "You CAN push the target … and then shift …": the permission governs both.
    const mayAfterForcing = !!afterForcing && /\b(?:can|may)\b/i.test(afterForcing[1] ?? '');
    // 0.8.307 (ticket ez8HonKTFrfN8cQyDrWi — "didn't see a way to specify the height I want to
    // levitate to"): the board is flat and altitude is not a coordinate, so a move whose printed DIRECTION is
    // vertical is not that many squares along the floor. Levitate's "You can move 4 squares vertically and
    // remain there, hovering above the ground" had compiled to a plain optional walk of 4 — the wizard could
    // cross the room on it. 14 prod rows print "squares vertically" (Levitate, both Continuous Levitations,
    // Boots of Levitation). Reported whole; the engine models no altitude to move through.
    // 0.8.317 (round 2): altitude is a coordinate now (engine/altitude.ts), so a vertical move with a count and one
    // direction is a `rise` — up ("vertically", "upward", "straight up", "into the air", "higher") or down. "Up or
    // down" is the seat's pick and stays reported, as does anything but the mover's own move.
    {
      const vert = VERTICAL_MOVE_RE.exec(clause.slice(i + m[0].length));
      if (vert) {
        const word = vert[0].replace(/^[\s,]+/, '').toLowerCase();
        const direction = /^(?:downward|straight down)$/.test(word) ? 'down' as const : /^(?:up or down|down or up)$/.test(word) ? null : 'up' as const;
        if (direction && typeof amount.squares === 'number' && amount.squares > 0 && !obj && (who === 'self' || who == null) && !/^teleport/.test(verb)) {
          const vEnd = i + m[0].length + vert.index + vert[0].length;
          cover(i, vEnd);
          effects.push({ kind: 'rise', squares: amount.squares, direction, ...(/\b(?:can|may)\s*$/i.test(subj) ? { optional: true } : {}), who: 'self' });
          continue;
        }
        notAutomated.push(norm(clause)); continue;
      }
    }
    const kind = /^shift/.test(verb) ? 'shift' as const : /^teleport/.test(verb) ? 'teleport' as const : 'move' as const;
    const flying = /^(?:flies|fly)$/.test(verb);
    // 0.8.322 (dY7uG1aNHLyMBaR74cBT — Pass Forward): "You PICK AN ADJACENT ENEMY and move up to your speed" —
    // the pick is the creature the sentence after it is about, and the MOVER is the user. The subject reader had taken
    // the enemy for the mover, so the card walked the enemy (a free forced move) and the fighter stood still. The pick
    // becomes a `choose` around the user's own move; "that enemy" in the next sentence is the pick, as the target.
    // 0.8.330 (Twin Thunders' Movement Technique): the pick said the other way round and with no subject — "Choose one
    // enemy adjacent to you and move your speed + 2" — had the ENEMY walk the monk's move. Same pick.
    const pick = /(?:^\s*|\byou\s+)(?:pick|choose)\s+(?:an?|one)\s+(?:adjacent\s+(enemy|creature|ally)|(enemy|creature|ally)\s+adjacent\s+to\s+you)\b(?:\s+(?:you can see|that you can see))?\s*,?\s*(?:and|then)\s*$/i.exec(subj);
    const pickNoun = pick ? (pick[1] ?? pick[2]).toLowerCase() : null;
    const pickWho: EffectWho | null = pickNoun ? (pickNoun === 'enemy' ? 'oneAdjacentEnemy' : pickNoun === 'ally' ? 'oneAllyWithin1' : 'oneAdjacentCreature') : null;
    const moverWho = pickWho ? 'self' : who;
    if (kind === 'move') {
      effects.push(withWho<Effect & { kind: 'move' }>({
        kind: 'move', ...amount, ...(plusAmt ? { plus: plusAmt } : {}),
        ...(flying ? { mode: 'fly' as const } : {}),
        // 0.8.309: "…and don't provoke an opportunity attack FROM THAT ENEMY" — the exemption is that one
        // creature's, not everybody's (`noProvokeMove` carries `data.vsId`, and movement has consulted it since
        // S5). Inside a skill check's success list "that enemy" is the creature the check was opposed by, which
        // the engine binds as the target there.
        ...(NO_PROVOKE_RE.test(clause) ? { noProvoke: NO_PROVOKE_FROM_RE.test(clause) ? 'target' as const : true } : {}),
        ...(dest ? { destination: dest.dest } : {}),
        ...(dest?.nearest ? { nearest: true } : {}),
        // 0.8.295: "you CAN fly up to your speed" (Wind Fury Assault) — a move the mover may decline; the engine never
        // walks a seat's token on its own when the use cannot ask (a readied action).
        ...(/\b(?:can|may)\s*$/i.test(subj) ? { optional: true } : {}),
      }, moverWho, 'self'));
    } else {
      // 0.8.309: "you CAN shift" is a PERMISSION, and RC p.291 lets the creature decline it — `move` has read the
      // same word as `optional` since 0.8.295 (Wind Fury Assault) and only the shift reader was inconsistent.
      // The permission word is the whole test: "You shift 2 squares" is an instruction and stays mandatory.
      // Nobody who is not ASKED changes behaviour — a brain, an engine seat and a delve with auto reactions take
      // the move exactly as before (the mover's own square joins the destinations only when a window opens).
      effects.push(withWho<Effect & { kind: 'shift' | 'teleport' }>(
        { kind, ...amount, ...(plusAmt && kind === 'shift' ? { plus: plusAmt } : {}), ...(dest ? { destination: dest.dest } : {}), ...(kind === 'shift' && (mayAfterForcing || /\b(?:can|may)\s*$/i.test(subj)) ? { optional: true } : {}) }, moverWho, 'self'));
    }
    if (pickWho) {
      const own = effects.pop()!;
      effects.push({ kind: 'choose', who: pickWho, then: [own] });
    }
  }

  // GRIND w20 (resource.actionEconomy): a SHIFT said with no number is a shift of ONE square, and a bare CHARGE
  // is a charge — those are what the two actions do in the rules, and the cards say them bare whenever a
  // permission carries them: "Until the end of your next turn, each target can shift as a minor action"
  // (Dramatic Shift, which reaches here as the grantedAction body "you shift"), "The target can charge as a free
  // action" (Coordinated Effort), "one ally within 5 squares of you can charge the target as a free action"
  // (Into the Breach!), "One ally within range can charge the target as a free action" (Unicorn's Charge). The
  // counted, speed, ability and destination forms above have already had their turn, so a verb still unread here
  // carries no number of its own; `covered` keeps this off the ones they took.
  //
  // Three fences hold it to the sentences it was written for.
  //  (a) Only a PERMISSION ("can/may/must [each] shift") or a bare subject+verb body is read. A bare "shift"
  //      elsewhere is a trigger ("when the target shifts"), the noun of a move already made ("you must end the
  //      shift adjacent to the target"), or a refusal ("the target cannot shift") — none of them a shift to take.
  //  (b) The verb must END the clause, with at most an action cost after it. "you can charge as a free action,
  //      instead of making a melee basic attack as a result of Rampage" (Charging Rampage) keeps a condition
  //      this rule cannot honour, so it stays noted rather than becoming an unconditional charge.
  //  (c) Nothing fires while the clause carries a DURATION. With a clock the same words are a permission that
  //      stands for that long — "you can shift as a minor action until the end of the encounter" (Action Shift,
  //      Escaping Action, Reaping Blade, Martial Alacrity) — and the grantedAction reader above only lifts one
  //      when the clock LEADS. Read here they would become a shift taken at once, which is a false claim; they
  //      stay noted and are written up in GRIND-LOG.md.
  // A subject the who-grammar cannot name ("you and the ally can each shift as a free action" — Mindlink Strike)
  // is left noted too, rather than handing the shift to one of the two creatures it names.
  if (!durationMatch(clause)) {
    const BARE_TAIL = /^\s*(?:as an?\s+(?:free|minor|move|standard)\s+action\b)?\s*[.;)]?\s*$/i;
    // 0.8.309 (Spirit of the Ram): a charge may name its quarry INDEFINITELY — "charge an enemy", "charge a
    // creature of your choice". `OBJECT` is the closed list of ways a card names a creature it has already
    // introduced, so an indefinite one matched nothing and "Each target can charge an enemy…" compiled to the
    // bonuses alone with the charge itself reported. An indefinite object is the engine's own "pick an enemy to
    // charge" (`who: 'newTarget'`), which is what the charge handler does when the card names no target.
    const INDEF = String.raw`an?\s+(?:enemy|creature|foe)(?:\s+of\s+(?:your|its|his or her)\s+choice)?`;
    const BARE = new RegExp(
      String.raw`(?:\b(?:can|may|must)\s+(?:each\s+)?|^\s*${OBJECT}\s+)(shift|charge)(?:s|es)?\b(?:\s+(?:${OBJECT}|(${INDEF})))?`,
      'gi');
    for (const m of clause.matchAll(BARE)) {
      const i = m.index ?? 0;
      if (covered(i, i + m[0].length)) continue;
      // 0.8.309: a tail that ANOTHER reader has already claimed is not a tail this one has to refuse — "Each
      // target can charge an enemy as a free action, WITH A +4 POWER BONUS TO THE ATTACK ROLL AND A +5 BONUS TO
      // THE DAMAGE ROLL": the two bonuses are read by the modifier rule above, and what is left over is a joiner.
      const after = clause.slice(i + m[0].length);
      const spoken = after.split('').map((c, k) => covered(i + m[0].length + k, i + m[0].length + k + 1) ? ' ' : c).join('');
      if (!BARE_TAIL.test(after) && !/^[\s.,;:)]*(?:and|then|or)?[\s.,;:)]*$/i.test(spoken)) continue;
      const subj = (m[1] ?? subjectBefore(i)).trim();
      // A subject naming TWO creatures ("you and the ally can each shift as a free action" — Mindlink Strike;
      // "one ally adjacent to you or to a target of that power" — Riddle of Conversation) has no single `who`:
      // `whoFrom` reads the first name it recognises and the second creature's shift would be dropped in
      // silence. Reported whole instead.
      if (/\b(?:and|or)\b/i.test(subj)) continue;
      const subjWho = subj ? whoFrom(subj, ctx) : null;
      if (subj && !subjWho) continue;
      const indefinite = !!m[4];
      const objWho = m[3] && !indefinite ? whoFrom(m[3].trim(), ctx) : null;
      cover(m[1] ? i : i - subjectBefore(i).length, i + m[0].length);
      if (m[2].toLowerCase() === 'shift') {
        effects.push(withWho<Effect & { kind: 'shift' }>({ kind: 'shift', squares: 1 }, objWho ?? subjWho, 'self'));
      } else {
        effects.push({
          kind: 'charge',
          ...(indefinite ? { who: 'newTarget' as const } : objWho === 'target' || objWho === 'triggering' ? { who: objWho } : {}),
          ...(subjWho && subjWho !== 'self' ? { by: subjWho } : {}),
        });
      }
    }
  }

  // W8 (move.forcedSpecial): a destination constraint is often a CLAUSE of its own — `splitClauses` breaks on
  // ", but " and ", and ", so "You pull the target up to 2 squares, but only if it can end the pull adjacent to
  // you" arrives here as two clauses and the second one makes no effect of its own; it names where the move
  // already read must finish. Without this the residue rule at the tail ("made === 0") reported the whole fence
  // as unread even though the destination had just been set from it.
  const constraintReadWhole = (from: number, to: number): boolean =>
    effects.length === before && from === 0 && !clause.slice(to).replace(/[.,;:\s]/g, '');
  // The move the fence belongs to can be NESTED — "The first time the target moves during its next turn, you can
  // shift a number of squares equal to your Wisdom modifier as an immediate reaction. You must end the shift
  // closer to the target…" (Eager Pursuit) puts the shift inside a triggered effect's own list, and a search of
  // the top level alone found nothing to constrain.
  type MoveHost = Effect & { kind: 'shift' | 'teleport' | 'move' | 'forcedMove' };
  const lastMoveHost = (list: Effect[]): MoveHost | undefined => {
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.kind === 'shift' || e.kind === 'teleport' || e.kind === 'move' || e.kind === 'forcedMove') return e as MoveHost;
      const o = e as { then?: unknown; effects?: unknown; trigger?: { then?: { effects?: unknown } } };
      for (const nested of [o.then, o.effects, (o.then as { effects?: unknown } | undefined)?.effects, o.trigger?.then?.effects]) {
        if (!Array.isArray(nested)) continue;
        const h = lastMoveHost(nested as Effect[]);
        if (h) return h;
      }
    }
    return undefined;
  };
  // A destination constraint of its own, on the move before it: "You must end the shift closer to the target than
  // you were when you began the shift" (Eager Pursuit), "and must not end the shift adjacent to any enemy".
  {
    // W8: the duty is written of a FORCED move as often as of a shift, and with the moved creature as its subject —
    // "the target must end the slide adjacent to you", "it must end the push in a square adjacent to an ally".
    const m = /\b(?:(?:you|it|the target|that creature|the creature|the enemy)\s+)?must\s+(?:not\s+)?end\s+(?:the|that|this|its|your|his or her)\s+(?:shift|move|movement|teleport|push|pull|slide|forced movement)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const d = destinationIn(clause, m.index);
      const host = lastMoveHost(effects);
      if (d && host) {
        host.destination = d.dest;
        cover(m.index, m.index + m[0].length);
        cover(d.s, d.e);
        // "…, and must not end the shift adjacent to any enemy": the joiner is not a rule.
        const pre = /(?:,?\s*and\s+)$/i.exec(clause.slice(0, m.index));
        if (pre) cover(m.index - pre[0].length, m.index);
        if (constraintReadWhole(m.index, d.e)) return;
      }
    }
  }

  // W8 (move.forcedSpecial): the same constraint on a FORCED move, written as a permission rather than a duty —
  // "You pull the target up to 2 squares, but only if it can end the pull adjacent to you" (Come and Get It,
  // Warrior's Urging, Hammer Hands). Where the pull may finish is the pull's destination; it was left noted as a
  // fence the grammar had no shape for, and the 2 squares went in with nowhere to land.
  {
    const m = /\b(?:but\s+)?only\s+if\s+(?:it|the target|that creature|the creature|the enemy|each target|the targets)\s+can\s+end\s+(?:the|this|that|its|his or her)\s+(?:push|pull|slide|forced movement|movement|move)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const d = destinationIn(clause, m.index + m[0].length);
      const host = lastMoveHost(effects);
      if (d && host) {
        host.destination = d.dest;
        cover(m.index, m.index + m[0].length);
        cover(d.s, d.e);
        // "…up to 2 squares, but only if…": the comma that joined the fence to the pull is not a rule.
        const pre = /(?:,\s*)$/.exec(clause.slice(0, m.index));
        if (pre) cover(m.index - pre[0].length, m.index);
        if (constraintReadWhole(m.index, d.e)) return;
      }
    }
  }
  stampMoves();

  /** Cover a trailing "against …" / "with a +N bonus" the match implies.
   *  Commas stop it, so a following clause is never swallowed. */
  const coverTail = (from: number): void => {
    // SC1: the "against …" tail is capped in WORDS, not characters — a 60-character cap had cut "against an enemy
    // of your choice that you can see and is within 10 sq|uares of you" (Direct the Strike) mid-word and left
    // "uares of you" as a residue on three warlord sheets.
    const t = /^(?:\s+as an?\s+[a-z ]{0,20}action)?(?:\s+with\s+an?\s+\+?\d+(?:\s+[a-z]+)?\s+bonus)?(?:\s+against\s+(?:[^\s.;,]+(?:\s+|(?=[.;,])|$)){0,20})?/i.exec(clause.slice(from));
    if (t && t[0].length > 0) cover(from, from + t[0].length);
  };

  // ── use a basic attack ("you can make a melee basic attack") ───────────
  // Session E vocabulary #2: `by` names the swinger, so "one ally adjacent
  // to the target can make a melee basic attack against it" compiles too.
  // S5 (attack.freeAttackOn / attack.basicAttackWrap): "can make an opportunity attack against it" (Forced
  // Opportunity — an opportunity attack, no action of the swinger's), "make a charge attack against a different
  // target" (Murderous Assault), "The target makes a charge attack as a free action" (Provocative Order), "You
  // charge and make the following attack in place of a melee basic attack" (Goring Charge).
  {
    const following = /\b(?:you\s+)?charge(?:s)?(?:\s+(the triggering (?:enemy|creature)|the target|it))?\s+and\s+(?:makes?|uses?)\s+the\s+following\s+attack\s+in\s+place\s+of\s+a\s+melee\s+basic\s+attack\b/i.exec(clause);
    if (following && !covered(following.index, following.index + following[0].length)) {
      cover(0, clause.length);
      effects.push({ kind: 'charge', following: true, ...(following[1] && /triggering/i.test(following[1]) ? { who: 'triggering' as const } : {}) });
    }
  }
  // 0.8.325 (Gt4Cjwz1G5IBGKistBng — Rain of Hammers Ki Focus): "Make an at-will attack against an enemy that
  // you already hit with an attack during this turn." A pick among the enemies the user hit this turn, then ONE of the
  // user's own at-will attack powers against it (`usePower '$atWill'`: the seat picks the creature, then the card). It
  // was a note, so the daily was spent and no attack was made.
  {
    // (The clock words "during this turn" are claimed as the clause's duration before these rules run, so only the
    // words before them are checked.)
    const m = /\b(?:you\s+)?(?:can\s+)?make\s+an\s+at-will\s+attack\s+against\s+(?:an|one)\s+enemy\s+(?:that\s+|whom\s+)?you\s+(?:have\s+)?(?:already\s+)?hit\s+with\s+an\s+attack\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, clause.length);
      effects.push({ kind: 'choose', who: 'oneEnemyHitThisTurn', then: [{ kind: 'usePower', power: '$atWill', who: 'target' }] });
    }
  }
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 #4 — Sudden Bite: "Trigger: An enemy provokes an opportunity attack from you.
  // Effect: You use wild shape to change into beast form. You then make the opportunity attack."): THE opportunity attack
  // is the one the trigger's provocation offered — against the creature that provoked it. The card spent the opportunity
  // action from the window; the attack itself was reported and never made.
  if (/^(?:you\s+)?(?:then\s+)?make\s+the\s+opportunity attack\.?$/i.test(clause.trim())) {
    cover(0, clause.length);
    effects.push({ kind: 'usePower', power: '$mba', who: 'triggering', opportunity: true });
    return;
  }
  {
    const m = /\b(?:can\s+|must\s+)?(?:makes?|uses?|takes? a free action to make)\s+(?:an?\s+)?(?:(melee|ranged)\s+)?(basic attack|opportunity attack|charge attack)\b(?:\s+with\s+a\s+weapon\b)?/i.exec(clause);
    // Wave 7: a RELATIVE clause says WHICH creatures the sentence is about, not that anybody swings — "each enemy
    // THAT MAKES an opportunity attack against you during this movement is knocked prone" (Guardian Dash) is a
    // trigger the effect grammar has no shape for, and it had been compiling to an opportunity basic attack by
    // the actor with the prone dropped. The subject is unreadable too, so the whole clause fails loud rather than
    // knocking the actor down. The claim was reachable only behind the resist note this wave's clock cleared, so
    // the fence goes in with the clock.
    const relative = m ? /\b(?:that|who|which)\s+$/i.test(clause.slice(0, m.index)) : false;
    if (m && relative && !covered(m.index, m.index + m[0].length)) {
      notAutomated.push(`${norm(clause)} (a creature picked out by an attack it makes — a trigger, not an effect)`);
      cover(0, clause.length);
      return;
    }
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      const rawWho = whoFrom(subj, ctx);
      const by: EffectWho | null =
        rawWho === null || rawWho === 'self' ? null
        : /\ball(?:y|ies)\b/i.test(subj)
          ? (/\b(?:each|all|every|two|both)\b/i.test(subj) ? 'eachAdjacentAlly' : 'ally')
          : rawWho;
      // "…as a free action against a creature of your choice": the action
      // qualifier sits between the swing and its target.
      const tail = clause.slice(m.index + m[0].length).replace(/^\s+as an?\s+[a-z ]{0,20}action/i, '');
      // 0.8.330 (WsWmnyiuDTrt46rdx9X6 — Direct the Strike; qLdaWFwqnQqech2BW79c — Hypnotism): "against an
      // enemy (a creature, one enemy, a target) OF YOUR CHOICE" is the user's pick (`usePower.pick`). The engine used to
      // pick for the swinger, so a charmed ENEMY swung at the party (the ogre Hypnotism hit attacked the Shield Sister,
      // round after round), and "against ONE enemy of your choice" (Drunken Monkey) was not read as a new target at all —
      // the target swung at itself. "Of his or her (its) choice" is the swinger's own pick and stays the engine's.
      const pickM = /^\s+against\s+(?:a|an|one|another)\s+(?:adjacent\s+)?(creature|enemy|target)\s+of\s+your\s+choice\b([^.;]*)/i.exec(tail);
      const pickWithin = pickM ? /\bwithin\s+(\d+)\s+squares?\s+of\s+you\b/i.exec(pickM[2]) : null;
      const pick = pickM ? {
        side: /^enemy$/i.test(pickM[1]) ? 'enemy' as const : 'creature' as const,
        ...(pickWithin ? { within: parseInt(pickWithin[1], 10) } : {}),
        ...(/\bthat you can see\b/i.test(pickM[2]) ? { seen: true } : {}),
        ...(!m[1] ? { anyBasic: true } : {}),
      } : null;
      const at: 'target' | 'newTarget' | 'triggering' | null =
        /^\s+against\s+(?:the\s+)?triggering\b/i.test(tail) ? 'triggering'
        : pick || /^\s+against\s+(?:a|an|another|a different)\b/i.test(tail) ? 'newTarget'
        : /^\s+against\s+(?:it|the target|that enemy|the enemy|you|the same target)\b/i.test(tail) ? 'target'
        : null;
      cover(m.index - subj.length, m.index + m[0].length);
      coverTail(m.index + m[0].length);
      const what = m[2].toLowerCase();
      if (what === 'charge attack') {
        effects.push({ kind: 'charge', ...(at ? { who: at } : {}), ...(by ? { by } : {}) });
      } else {
        effects.push({
          kind: 'usePower', power: /^ranged$/i.test(m[1] ?? '') ? '$rba' : '$mba',
          ...(at ? { who: at } : {}), ...(by ? { by } : {}), ...(what === 'opportunity attack' ? { opportunity: true } : {}),
          ...(pick && what === 'basic attack' ? { pick } : {}),
          // 0.8.351 (T-WARLORD-B, Vengeance is Mine): "a basic attack" with no "melee"/"ranged" is either (PHB p.287).
          ...(!pick && what === 'basic attack' && !m[1] ? { anyBasic: true } : {}),
        });
      }
      // "…with a bonus to the attack roll and the damage roll equal to your Charisma modifier" (Forced Opportunity):
      // the bonus is the SWINGER's, read by the modifier rule above as the actor's own.
      // 0.8.353 (T-RULES2): …and so is a one-use bonus the modifier rule read back to the creature swung AT (Leader's
      // Instincts, Partners in Battle had put +2/+3 on the enemy); `swingBonus` keeps the engine from asking for it apart.
      if (by) for (const x of effects.slice(before)) if (x.kind === 'modifier' && (!x.who || x.who === 'self' || grantedSwingBonusOnTarget(x, at) || grantedSwingBonusOnSubject(x, rawWho, by))) { x.who = by; if (by !== 'target' && by !== 'triggering') x.swingBonus = true; }
      // 0.8.353 (T-RULES2 — Dramatic Finish: "you can either make a melee basic attack against the target with a +5 bonus to
      // the attack roll or …"): the user's own swing — the misread bonus is the user's.
      if (!by) for (const x of effects.slice(before)) if (x.kind === 'modifier' && grantedSwingBonusOnTarget(x, at)) x.who = 'self';
    }
  }
  // "Make the attack one more time against the same target or a different one." (Twin Panthers), "Make the attack
  // two more times against the same target or different ones." (Blood Reaper Spirit), "you can attack it again".
  // 0.8.351 (O-GRAMMAR-A item 8 — Elemental Cascade's row: "you can repeat this attack ONCE against a different target
  // within range").
  {
    // S8a: "repeat the attack against a second target" / "a third target" (Acrobatic Assault) — a new target each
    // time; "again" is a whole word ("against" is not it).
    // "Then make the attack against the target" (Vengeful Parry), "make the attack against that creature" (Evard's
    // Black Tentacles) is THIS power's attack made once more by the ACTOR; "the enemy repeats the attack against that
    // creature" (Duplicitous Evasion) is the enemy's own attack redirected, which the grammar cannot express — a
    // subject that is not the actor leaves the clause reported. (Before S8a "against" was read as "again" + "st".)
    // 0.8.353 (T-FIGHTER15 — a user's bUzuAMIr7LobPZU4Lo8V, Storm of Blows: "you can shift 1 square and repeat the attack
    // against ANOTHER CREATURE within reach … against A THIRD CREATURE within reach"): the new target named as a creature or
    // an enemy, not a "target". Unread, both repeats were noted and only the three shifts were made — shift, shift, shift.
    // The noun must end the phrase ("another creature" alone, or "within reach/range"), so "against another creature that
    // …" / "adjacent to …" (a pick with conditions this reader does not carry) stays reported.
    const m = /\b(?:can\s+)?(?:makes?|repeat|repeats)\s+(?:the|this)\s+attack\s+(?:(?:(one|two|three|\d+)\s+more\s+times?|again\b|one\s+more\s+time|once(?=\s+against\b))(?:\s+against\s+(the same target or (?:a different one|different ones)|the same target|a different target(?: within (?:range|reach))?|another target(?: within (?:range|reach))?|a (?:second|third|fourth|new) target|the target|it))?|against\s+((?:a (?:second|third|fourth|new)|a different|another) (?:creature|enemy)(?: within (?:range|reach))?(?=\s*(?:[,.;]|$))|a (?:second|third|fourth|new) target|a different target|another target|the target|that creature|that enemy|it|the triggering (?:enemy|creature)))/i.exec(clause)
      ?? /\b(?:can\s+)?attacks?\s+(it|the target)\s+again\b/i.exec(clause);
    const repeatSubj = m ? whoFrom(subjectBefore(m.index), ctx) : null;
    if (m && !covered(m.index, m.index + m[0].length) && !(m[3] && repeatSubj && repeatSubj !== 'self')) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      coverTail(m.index + m[0].length);
      const times = m[1] && /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : m[1] ? (SQUARE_WORDS[m[1].toLowerCase()] ?? 1) : 1;
      const against = (m[2] ?? m[3] ?? '').toLowerCase();
      const who: 'target' | 'newTarget' | 'targetOrNew' = /different one|different ones|or a different/.test(against) ? 'targetOrNew'
        : /^(?:a different|another|a (?:second|third|fourth|new))/.test(against) ? 'newTarget' : 'target';
      // 0.8.353 (T-FIGHTER15): the creature/enemy form names a creature this use has not attacked yet, picked by the seat.
      const chainNoun = who === 'newTarget' ? /\b(creature|enemy)\b/.exec(against) : null;
      effects.push({ kind: 'usePower', power: '$this', times, who, ...(chainNoun ? { chainPick: { side: chainNoun[1] === 'enemy' ? 'enemy' as const : 'creature' as const } } : {}) });
    }
  }

  // ── saving throw ("the target makes a saving throw") ───────────────────
  {
    const m = /\b(?:can\s+)?(?:makes?|rolls?)\s+a\s+(?:new\s+)?saving throw/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      const end = m.index + m[0].length;
      // "…with a +5 power bonus" can sit anywhere after the save.
      const bonus = /\bwith\s+an?\s+\+?(\d+)(?:\s+[a-z]+)?\s+bonus/i.exec(clause.slice(end));
      cover(m.index - subj.length, end);
      coverTail(end);
      if (bonus) cover(end + bonus.index, end + bonus.index + bonus[0].length);
      effects.push(withWho<Effect & { kind: 'save' }>(
        { kind: 'save', ...(bonus ? { bonus: parseInt(bonus[1], 10) } : {}) }, whoFrom(subj, ctx), 'target'));
    }
  }

  // ── divine sanction ("the target is subject to your divine sanction") ──
  {
    const m = /\b(?:is|are) subject to (?:your|its|the) divine sanction\b|\bsubject (?:the target|it) to (?:your|the) divine sanction\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      // Active voice ("you subject the target to…") names the SANCTIONER
      // in the subject; the sanction still lands on the target.
      const who = /^subject/i.test(m[0]) ? 'target' : whoFrom(subj, ctx) ?? 'target';
      effects.push({ kind: 'mark', duration: dur, feature: 'divineSanction', who });
    }
  }

  // ── "the marked condition ends on you" ────────────────────────────────
  {
    // S6: "The marked condition ends on any ally within 5 squares of you." (Ringing Clarity) — any subject phrase.
    const m = new RegExp(String.raw`\bthe (${CONDITION_ALT}) condition ends on (you|the target|it|him|her|(?:any|each|every|one|an|all)\b[^.;,]{0,60}?)(?=\s*(?:,|\.|;|$)|\s+(?:until|and)\b)`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({
        kind: 'endEffects', which: [CONDITION_WORDS[m[1].toLowerCase()]],
        who: whoFrom(m[2], ctx) ?? 'self',
      });
    }
  }

  // ── S6 (condition.endOrTransfer): ending an effect early, and the saves against one ──
  // "The triggering effect ends on you" (Instant Escape), "the effect ends on you" (Basilisk's Boon), "The
  // target can end one effect on it that a save can end" (Hero's Defiance), "saving throws made to end the
  // effect take a −2 penalty" (Even Hand of Justice), "the target takes a −2 penalty to its next saving throw
  // against this effect" (Ashes of Royal Hubris), "The target fails its next saving throw against that effect"
  // (Warlord's Doom), "it automatically fails its next saving throw against this effect" (Iceshard Shot).
  {
    const m = /\bthe (?:triggering )?effect ends on (you|the target|it|him|her)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'endEffects', which: 'triggering', who: whoFrom(m[1], ctx) ?? 'self' });
    }
  }
  {
    const m = /\b(you|the target|it|he or she|an ally[^.;,]{0,30}?|one ally[^.;,]{0,30}?)\s+(?:can|may)\s+(?:immediately\s+)?end\s+one\s+effect\s+on\s+(?:it|you|him or her|that ally)\s+that\s+a\s+save\s+can\s+end\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'endEffects', which: 'oneSaveEnds', who: whoFrom(m[1], ctx) ?? 'target' });
    }
  }
  // GRIND w9: the same modifier in the corpus's other spellings. The thing the save is against is written six ways
  // ("this effect", "these effects", "this ongoing damage", "this condition", "any of those conditions", "the
  // poison's effect"); the joiner is "against" or "to end" on the once-only form too ("a +2 power bonus to his or
  // her next saving throw TO END that effect" — Detach Mind); the bonus may be typed ("a +2 POWER bonus"); and the
  // determiner before "saving throws" is usually absent, which the w1 rule required ("The target takes a -5 penalty
  // to saving throws against this effect" — Tendrils of the Fate Weaver). A GATE is the S6 partial as before: read
  // where the grammar reads it ("While the target is adjacent to you…" — Stolen Vigor — becomes the `when` the
  // shape sits inside) and NOTED where it does not ("The first time the target takes the ongoing poison damage…").
  {
    const AGAINST = String.raw`(?:made\s+)?(?:to end|against)\s+(?:any of\s+)?(?:the|this|that|these|those|its|his or her)\s+(?:[a-z']+\s+){0,2}(?:effects?|conditions?|ongoing(?:\s+[a-z]+)?\s+damage)`;
    const DET = String.raw`(?:(?:its|his or her|your|the|their|all)\s+)?`;
    const TYPED = String.raw`(?:\s+(?:power|item|feat|racial|untyped))?`;
    const all = new RegExp(String.raw`\bsaving throws?\s+${AGAINST}\s+(?:takes?|suffers?) an?\s*([+-]?\d+)${TYPED}\s+(penalty|bonus)\b|\b(?:takes?|suffers?|gains?)\s+an?\s*([+-]?\d+)${TYPED}\s+(penalty|bonus)\s+to\s+${DET}saving throws?\s+${AGAINST}`, 'i').exec(clause);
    const once = new RegExp(String.raw`\b(?:takes?|suffers?|gains?)\s+an?\s*([+-]?\d+)${TYPED}\s+(penalty|bonus)\s+to\s+${DET}(?:first|next)\s+saving throw\s+${AGAINST}`, 'i').exec(clause);
    const fail = new RegExp(String.raw`\b(?:automatically\s+)?fails?\s+(?:${DET}(?:first|next)\s+saving throw\s+${AGAINST}|the saving throw\b)`, 'i').exec(clause);
    const pick = once ?? all ?? fail;
    if (pick && !covered(pick.index, pick.index + pick[0].length)) {
      const subj = subjectBefore(pick.index);
      cover(pick.index - subj.length, pick.index + pick[0].length);
      const who = whoFrom(subj, ctx) ?? 'target';
      if (fail && pick === fail) effects.push({ kind: 'saveModifier', failNext: true, who });
      else {
        const raw = (once ? once[1] : all![1] ?? all![3])!;
        const word = (once ? once[2] : all![2] ?? all![4])!;
        const value = (/penalt/i.test(word) ? -1 : 1) * Math.abs(parseInt(raw, 10));
        effects.push({ kind: 'saveModifier', value, ...(once ? { once: true } : {}), who });
      }
    }
  }

  // ── S6 (stance.regeneration): regeneration riders ─────────────────────
  // "you gain regeneration 5 until the end of the encounter" (River of Life), "Until the end of the encounter,
  // you gain regeneration 5 while you are bloodied" (Invincible Rampage), "regeneration equal to 2 + your
  // Constitution modifier while you are bloodied" (Blood of the Wolf), "the target gains regeneration 5 until
  // the end of the encounter or until he or she is no longer bloodied" (Melora's Tide), "while you aren't
  // bloodied, you gain regeneration equal to your Wisdom modifier" (Wings of Angels). The bloodied clause is a
  // GATE on the tick, not a clock; a feature's standing regeneration has no clock.
  // "The regeneration equals 2 + your Constitution modifier." (Boundless Endurance) — the amount of the
  // regeneration the sentence before it granted without one.
  {
    const m = new RegExp(String.raw`^the regeneration (?:equals|is equal to|is)\s+(\d+)?(?:\s*\+\s*)?(?:(?:your|its|his or her)\s+(${ABILITY_ALT}) modifier)?\s*\.?$`, 'i').exec(clause.trim());
    const host = m ? [...effects].reverse().find((x): x is Effect & { kind: 'regeneration' } => x.kind === 'regeneration') : null;
    if (m && host && (m[1] || m[2])) {
      if (m[1]) host.amount = parseInt(m[1], 10);
      if (m[2]) host.ability = ABILITY_WORDS[m[2].toLowerCase()];
      cover(0, clause.length);
      return;
    }
  }
  {
    const m = new RegExp(String.raw`\b(?:gains?|has|have|regains?)\s+regeneration(?:\s+(\d+)|\s+equal to\s+(?:(\d+)\s*\+\s*)?(?:(?:your|its|his or her)\s+)?(?:(one-half|half|twice)\s+)?(?:(?:your|its|his or her)\s+)?(${ABILITY_ALT}) modifier)?(?=\s|,|\.|;|$)`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const gate = /\bwhile (?:you are |it is |he or she is |you're |they are |the target is )?(not |aren't |isn't )?bloodied\b|\bwhile (?:you|it|they|the target) (?:are|is)(?:n't| not) bloodied\b|\bwhile you're not bloodied\b|\bonly while bloodied\b/i.exec(clause);
      const rdur = dur ?? (ctx.who === 'trait' ? 'permanent' as const : null);
      if (rdur) {
        const subj = subjectBefore(m.index);
        cover(m.index - subj.length, m.index + m[0].length);
        if (gate) cover(gate.index, gate.index + gate[0].length);
        const amount = parseInt(m[1] ?? m[2] ?? '0', 10);
        const ability = m[4] ? ABILITY_WORDS[m[4].toLowerCase()] : undefined;
        const factor = m[3] ? (/twice/i.test(m[3]) ? 2 : 0.5) : undefined;
        const not = !!gate && /not|n't|aren't|isn't/i.test(gate[0]);
        effects.push(withWho<Effect & { kind: 'regeneration' }>({
          kind: 'regeneration', amount, ...(ability ? { ability } : {}), ...(factor ? { abilityFactor: factor } : {}),
          ...(gate ? (not ? { whileNotBloodied: true } : { whileBloodied: true }) : {}), duration: rdur,
        }, whoFrom(subj, ctx), 'self'));
      }
    }
  }

  // ── prone ──────────────────────────────────────────────────────────────
  {
    // S6 (the rows stage's finding): "you knock the target prone" (Macetail's Rage, Hobble) knocks the OBJECT
    // prone, never the subject; "is knocked prone" / "falls prone" is the subject's own fall.
    // S8a: "…is stunned until the end of its next turn AND knocked prone" (Long Fall into Darkness) — the fall
    // after a clocked condition, its "is" elided by the list.
    const m = /\b(?:knocks?\s+(the\s+target|it|each\s+target|that\s+creature|that\s+enemy|the\s+creature|the\s+enemy|(?:each|every)\s+(?:enemy|creature)\b[^.;,]{0,40}?)?\s*prone|(?:is|are|and|,)\s*knocked prone|falls? prone|drops? prone)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      // A conjoined fall ("…is stunned until the end of its next turn AND knocked prone") leaves the clause before
      // the joiner to the condition rule — covering it would swallow the stun.
      const conjoined = /^(?:and|,)/i.test(m[0]);
      cover(conjoined ? m.index : m.index - subj.length, m.index + m[0].length);
      const active = /^knock/i.test(m[0]);
      const who = active ? (m[1] ? whoFrom(m[1], ctx) : 'target') : conjoined ? whoFrom(subj.replace(/\b(?:is|are|becomes?)\b.*$/i, ''), ctx) : whoFrom(subj, ctx);
      effects.push(withWho<Effect & { kind: 'knockProne' }>({ kind: 'knockProne' }, who, 'target'));
    }
  }

  // ── GRIND w6 (resource.actionEconomy): STANDING UP is the end of the prone condition ──
  // "You stand up." (Spring Up, Agile Recovery), "The target stands up" (Anchor the Line), "or stand up from
  // being prone" (Foretold Death), "He or she can then stand up as a free action." (Get Up!), "The target can
  // then stand up as a free action." (Elegy of the Undefeated), "each prone ally within 5 squares of you can
  // take the stand up action as a free action" (Rousing Call). Standing up was read by nothing at all: the
  // clause fell to a note on every card that printed it, and a dying ally healed by Get Up! stayed on the
  // floor. The act is `endEffects ['prone']` on its subject — a no-op on a creature that is not prone, which
  // is exactly what the rules say and what makes the subject's own "prone" filter redundant (below).
  // The ACTION word beside it ("as a free action") is a qualifier the reader already blanks: with no clock the
  // act happens now (the convention at the grantedAction rule above — "you can use second wind as a free
  // action" is the action to take NOW); with one, that rule reads the permission and this rule supplies its body.
  {
    // The modal and the adverbs between it and the verb are part of the match, so the subject phrase behind it
    // is the creature alone.
    const m = /\b(?:(?:can|may|could)\s+)?(?:then\s+|immediately\s+|also\s+|instead\s+|now\s+)*(?:takes?\s+the\s+stand[- ]?up\s+action|stands?\s+up)(?:\s+from\s+being\s+prone)?\b/i.exec(clause);
    // A DENIAL is not an act ("The target cannot stand up during its current turn" — Primal Storm Attack,
    // "cannot stand up until it begins a move action" — Wolf Trip), and a stand-up named by a TRIGGER or a
    // condition head is the moment something else happens, never a stand-up this card performs ("if the target
    // stands up" — Mountain Stance Strike, "the target provokes opportunity attacks whenever it stands up" —
    // Keep It Down, "whenever you use a move action to stand up" — Agile Stand).
    const condLead = m ? /\b(?:if|when|whenever|while|unless|until|before|after|whether)\b[^,;]{0,24}$/i.test(clause.slice(0, m.index)) : false;
    if (m && !covered(m.index, m.index + m[0].length) && !deniedAt(m.index) && !condLead) {
      let subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      // The subject's "prone" filter says only what the act itself already tests — "each PRONE ally within 5
      // squares of you" is every ally within 5 squares, since standing a creature up that is not prone does
      // nothing. Without the strip the who grammar cannot see the noun behind the adjective and narrowed the
      // whole radius to a single ally.
      subj = subj.replace(/\bprone\s+(?=all(?:y|ies)|enem(?:y|ies)|creatures?|targets?)/i, '');
      // A compound subject — "You AND each ally in the burst can stand up as a free action" (Earthen Reversal):
      // the actor is not in an area burst placed away from it, so the ally scope alone would leave the actor
      // on the floor. Both halves stand.
      const both = /^\s*(?:and\s+|or\s+)?(?:you|yourself)\s+and\s+(.+?)\s*$/i.exec(subj);
      const whos: Array<EffectWho | null> = both ? ['self', whoFrom(both[1], ctx)] : [whoFrom(subj, ctx)];
      // A subjectless continuation takes the subject of the clause before it in this line — "…and can stand
      // up" (Touch of Hope, whose target was named one clause earlier), "or stand up from being prone"
      // (Foretold Death, a list of the actor's own acts). With nothing before it the actor stands, as every
      // other subjectless move in a list does.
      const carried = /^\s*(?:and|or|then)\b/i.test(subj) || !subj.trim()
        ? [...effects].reverse().map(e => (e as { who?: EffectWho }).who).find(Boolean) ?? null : null;
      for (const w of whos) effects.push(withWho<Effect & { kind: 'endEffects' }>(
        { kind: 'endEffects', which: ['prone'], who: 'self' }, w ?? carried, 'self'));
    }
  }

  // ── S13a (the matrix's rogue seat): escaping a grab ENDS the grabbed condition ──
  // "If you are grabbed, you escape the grab." (Acrobatic Strike), "the target escapes any grab" — the seat had
  // read the head's "you are grabbed" as a grab on itself and the escape as a note, and walked out of room 1
  // grabbed by nobody, refused every step. The escape is the end of the grabbed condition on its subject.
  {
    const m = /\b(you|the target|it|he or she|each ally[^.;,]{0,30}?|an ally[^.;,]{0,30}?)\s+(?:can\s+|may\s+)?(?:immediately\s+|automatically\s+)?escapes?\s+(?:the|a|any|that|from the|from a|from any)\s+grab\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'endEffects', which: ['grabbed'], who: whoFrom(m[1], ctx) ?? 'self' });
    }
  }

  // ── grab ───────────────────────────────────────────────────────────────
  {
    const m = /\b(?:is grabbed|grabs? (?:the target|it))\b(?:\s*\(until escape\))?/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      // 0.8.319 (mEPIEPEcmSlmbnIPbbil — "my Brawler Fighter is grabbing himself"): `who` is the creature
      // GRABBED. "The target is grabbed" names it as the subject; "you grab THE TARGET" names it as the object — the
      // subject is the grabber, and reading it put every "you grab the target" user in its own grab (43 cards).
      const passive = /^is grabbed/i.test(m[0]);
      effects.push(withWho<Effect & { kind: 'grab' }>({ kind: 'grab' }, passive ? whoFrom(subj, ctx) : 'target', 'target'));
    }
  }

  // ── removed from play ──────────────────────────────────────────────────
  {
    // S8a: "You ARE removed from play until the start of your next turn" (Eternal Returns) is the same rule.
    const m = /\b(?:is|are) removed from play\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      cover(m.index, m.index + m[0].length);
      effects.push({ kind: 'removeFromPlay', duration: dur });
    }
  }

  // ── S3 (condition.invisibleHidden): concealment, cover, invisibility, hiding ─────────────
  // Gained — "You become invisible until the end of your next turn", "you and your allies gain
  // partial concealment", "you gain cover against all attacks", "You become hidden until you attack",
  // "you are invisible to the target until the start of your next turn" — and denied: "The target
  // gains no benefit from concealment or invisibility, nor can it become hidden (save ends)".
  {
    // S6 (condition.custom): "cannot benefit from concealment or total concealment" (Psychic Brand), "can't benefit
    // from partial concealment", "cannot benefit from invisibility or concealment" (Darkfire).
    const deny = /\b(?:(?:gains?|has|have)\s+no benefit from|(?:can(?:'|no)?t|cannot|may not|(?:does|do)(?:n't| not))\s+benefit from)\s+(?:(?:partial|total|any)\s+)?(?:cover|concealment|invisibility)(?:\s*(?:,|and|or|nor)\s*(?:(?:partial|total|any)\s+)?(?:cover|concealment|invisibility))*(?:\s*,?\s*nor can (?:it|he or she|you|they) become hidden)?/i.exec(clause);
    if (deny && !covered(deny.index, deny.index + deny[0].length) && dur) {
      const subj = subjectBefore(deny.index);
      cover(deny.index - subj.length, deny.index + deny[0].length);
      effects.push(withWho<Effect & { kind: 'condition' }>(
        { kind: 'condition', condition: 'concealmentDenied', duration: dur }, whoFrom(subj, ctx), 'target'));
    }
  }
  {
    // S3 (fix stage): the conjunct that continues into an ordinary condition — "You become invisible and
    // insubstantial until the end of your next turn" (Death's Veil, Wraith's Cord). The list is one
    // sentence with one clock; without the tail the second condition was left in the residue.
    // GRIND w12 (move.speedAndModes): the same conjunct with INSUBSTANTIAL at its head — "You gain insubstantial
    // and phasing until the end of your next turn" (Thwart the Walls, Shadow Rush), "You gain insubstantial,
    // phasing, and fly 6 …" (Haunting Form), "you are insubstantial and phasing" (Dream Traveler, Gaseous Form).
    // `gains` was not a verb this list took for insubstantial, so the whole sentence was lost; "you ARE
    // insubstantial" has read since S3.
    // GRIND w13 (condition.invisibleHidden): `against` is the third preposition of the same scope — "You have
    // concealment AGAINST the target until the end of your next turn". Without it the scope fell out of the match
    // and the reader claimed concealment against EVERY creature, which is a false claim, not a gap.
    // Coverage batch 2: "The target GAINS INVISIBILITY until …" (Guillaume's Veil) is the invisible condition.
    // 0.8.351 (O-OPS-B, Safari 16.0–16.3): "invisibility" only right after "gain(s)" — was a lookbehind
    // `(?<=\bgains?\s+)invisibility`; the other verbs and a qualifier now refuse it by lookahead, which is the same set.
    const m = new RegExp(String.raw`\b(?:gains?|(?:has|have|becomes?|is|are)(?!\s+invisibility))\s+(?:(partial|total|superior)\s+(?!invisibility))?(concealment|cover|invisible|invisibility|hidden|insubstantial)\b(?:\s+(?:to|from|against)\s+((?:the\s+|that\s+)?(?:target|triggering [a-z]+|enemy|it)))?((?:\s*(?:,|and|or)\s*(?:${CONDITION_ALT}))*)`, 'i').exec(clause);
    // S6: "you can see invisible creatures unless they are invisible as a result of being hidden" (Sharpen the
    // Senses) is a sight rule, not a condition on anyone.
    const sightRule = /\bsee (?:invisible|hidden)\b/i.test(clause);
    // 0.8.331 (Hidden Strike, Everywhere and Nowhere, Sneak's Cloak): "<it> treats you as invisible <clock>" is "you are
    // invisible to <it>" said from the other side. A save-ends clock is the creature's to save against, which the user's
    // condition cannot carry — left unread (reported).
    const treats = /\b(the target|the creature|that creature|the enemy|that enemy|it|they)\s+treats?\s+you\s+as\s+invisible\b/i.exec(clause);
    if (treats && !covered(treats.index, treats.index + treats[0].length) && dur && dur !== 'saveEnds' && !/\(save ends\)/i.test(clause)) {
      cover(treats.index, treats.index + treats[0].length);
      effects.push({ kind: 'condition', condition: 'invisible', duration: dur, data: { vsWho: 'target' }, who: 'self' });
    }
    // 0.8.331 review (fix-grammar-1003 — Ambusher Action: "… against an enemy TO WHICH YOU ARE invisible"): a relative clause
    // describes a creature; it lays nothing (the rogue had turned permanently invisible). Left unread, so it is said.
    const relative = !!m && /\b(?:to|against|by|from|for|of)\s+(?:which|whom)\s+[a-z]+\s*$/i.test(clause.slice(0, m.index));
    // Lane E1 (Feywild Wake: "you become invisible TO ALL ENEMIES ADJACENT TO THE SQUARE YOU LEFT"): invisibility scoped to a
    // qualified group the reader cannot hold is left unread (reported) — read without its scope it was invisibility against
    // every creature, a false claim (the same rule as GRIND w13's "concealment against the target").
    const unheldScope = !!m && !m[3] && !m[4] && /^invisib/i.test(m[2])
      && /^\s+to\s+(?:all\s+|each\s+|any\s+)?(?:enem(?:y|ies)|creatures?|foes?)\s+(?:adjacent|within|that|who|in|more|not)\b/i.test(clause.slice(m.index + m[0].length));
    if (m && !relative && !sightRule && !unheldScope && !covered(m.index, m.index + m[0].length) && (dur || ctx.who === 'trait')) {
      const q = (m[1] ?? '').toLowerCase();
      const word = m[2].toLowerCase();
      const kind: ConditionKind = word === 'concealment' ? (q === 'total' ? 'totallyConcealed' : 'concealed')
        : word === 'cover' ? (q === 'superior' ? 'superiorCover' : 'cover')
        : word === 'invisible' || word === 'invisibility' ? 'invisible' : word === 'insubstantial' ? 'insubstantial' : 'hidden';
      let subj = subjectBefore(m.index);
      const vs = m[3] ? whoFrom(m[3], ctx) : null;
      // 0.8.330 (Webs of Darkness): "the target is slowed AND ALL CREATURES have concealment against the target" — the
      // subject is the group after the joiner; the words before it are another clause's, left for its own reader (the
      // whole span was covered here and the slow was lost without a note).
      if ((kind === 'concealed' || kind === 'totallyConcealed') && vs === 'target') {
        const joined = /^(.*\S)\s+and\s+((?:(?:all|any|each|every)\s+)?(?:creatures?|all(?:y|ies))\b.*)$/i.exec(subj);
        // 0.8.330 (found-bugs lane): the cover starts AT the group, not on the space before it — that space is the tail of
        // "slowed and ", and the condition reader below refused a list whose tail was covered: the slow was only noted.
        if (joined && !/\byou$/i.test(joined[1])) subj = joined[2];
      }
      cover(m.index - subj.length, m.index + m[0].length);
      // 0.8.330 (Brilliant Thought): OTHER creatures concealed against the target — "creatures more than 2 squares away
      // from the target have concealment against the target", "all creatures that are not adjacent to it …" (Sequestering
      // Veil), "any ally more than 1 square away from the target has concealment against it" (Cloud Mind), "creatures
      // have partial concealment against the target" (Prismatic Burst). The subject named the target, so `whoFrom` read
      // the TARGET as concealed: the party's attacks took the penalty the card lays on the target's. It is the target's
      // condition (`attacksConcealed`), scoped by what the subject says; a subject it cannot scope is reported.
      let others = false;
      if ((kind === 'concealed' || kind === 'totallyConcealed') && vs === 'target' && !m[4]) {
        const g = /^(?:(?:all|any|each|every)\s+)?(creatures?|all(?:y|ies)|you and (?:all )?your allies)(?:\s+(?:that|who) (?:is|are) not adjacent to (?:it|the target)|\s+more than (\d+) squares? (?:away )?from (?:it|the target))?$/i
          .exec(norm(subj).replace(/^(?:and|then|also|in addition,?)\s+/i, '').replace(/[,\s]+$/, '').trim());
        if (g) {
          const beyond = g[2] ? parseInt(g[2], 10) : /not adjacent/i.test(subj) ? 1 : undefined;
          const side = /^you and/i.test(g[1]) ? 'side' as const : /^all/i.test(g[1]) ? 'allies' as const : undefined;
          effects.push({ kind: 'condition', condition: 'attacksConcealed', duration: dur ?? 'permanent', who: 'target',
            data: { ...(beyond != null ? { concealedBeyond: beyond } : {}), ...(side ? { concealedSide: side } : {}), ...(kind === 'totallyConcealed' ? { concealedTotal: true } : {}) } });
          others = true;
        } else if (/\b(?:creatures?|all(?:y|ies))\b[^.;]*\b(?:from|to) (?:it|the target)\b/i.test(subj)) {
          // A creature group placed by the TARGET that this reading cannot scope is reported, never read as the
          // target concealed.
          notAutomated.push(norm(`${subj}${m[0]}`).trim());
          others = true;
        }
      }
      if (!others) {
      const who = whoFrom(subj, ctx);
      effects.push(withWho<Effect & { kind: 'condition' }>({
        kind: 'condition', condition: kind, duration: dur ?? 'permanent',
        ...(vs === 'target' || vs === 'triggering' ? { data: { vsWho: vs } } : {}),
      }, who, 'self'));
      // GRIND w13 (condition.invisibleHidden): "YOU AND YOUR ALLIES gain partial concealment" (Shadowy Figurine,
      // Sphere of Shadows, Cloak of Shadow) is TWO subjects. `whoFrom` reads the "you" and returns 'self' alone, so
      // the allies were dropped SILENTLY — the span was covered, nothing was noted, and half the sentence was gone.
      // Only here, where the subject is read beside its own verb; the shared `whoFrom` still answers one who.
      if (who === 'self' && /\byou\s+and\s+(?:your\s+|all\s+(?:your\s+)?)?all(?:y|ies)\b/i.test(subj)) {
        effects.push(withWho<Effect & { kind: 'condition' }>({
          kind: 'condition', condition: kind, duration: dur ?? 'permanent',
          ...(vs === 'target' || vs === 'triggering' ? { data: { vsWho: vs } } : {}),
        }, 'eachAlly', 'eachAlly'));
      }
      for (const w of (m[4] ?? '').toLowerCase().match(new RegExp(CONDITION_ALT, 'g')) ?? []) {
        effects.push(withWho<Effect & { kind: 'condition' }>(
          { kind: 'condition', condition: CONDITION_WORDS[w], duration: dur ?? 'permanent' }, who, 'self'));
      }
      } // !others
    }
  }
  {
    // GRIND w13 (condition.invisibleHidden): the condition said from the OTHER side — "the target TREATS YOU AS
    // HAVING concealment (save ends)" and "… until the end of your next turn" (Twilight Menace), "each enemy treats
    // you as having total concealment". The creature that gains the condition is the object of `treats … as`, and
    // the sentence's subject is the scope: exactly the `data.vsWho` the S3 reader already writes for "you are
    // invisible TO THE TARGET". Nothing new is asked of the engine.
    const m = /\b(the target|each enemy|the triggering [a-z]+|every enemy|all enemies|enemies|it)\s+treats?\s+(you|the target|it)\s+as\s+(?:if (?:you|it) (?:were|are|is|had)\s+|having\s+|if (?:you|it) had\s+)(?:(partial|total|superior)\s+)?(concealment|cover|invisible|invisibility)\b/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      const q = (m[3] ?? '').toLowerCase();
      const word = m[4].toLowerCase();
      const kind: ConditionKind = word === 'concealment' ? (q === 'total' ? 'totallyConcealed' : 'concealed')
        : word === 'cover' ? (q === 'superior' ? 'superiorCover' : 'cover') : 'invisible';
      cover(m.index, m.index + m[0].length);
      // "the target treats you as …" scopes the condition to the target; a whole side ("each enemy") is every
      // enemy, which is what an unscoped condition already means, so no scope is written rather than a wrong one.
      const vs = /\btarget\b|\btriggering\b|^it$/i.test(m[1]) ? whoFrom(m[1], ctx) : null;
      effects.push(withWho<Effect & { kind: 'condition' }>({
        kind: 'condition', condition: kind, duration: dur,
        ...(vs === 'target' || vs === 'triggering' ? { data: { vsWho: vs } } : {}),
      }, whoFrom(m[2], ctx), 'self'));
    }
  }
  {
    // GRIND w13 (condition.invisibleHidden): a trait SWITCHED OFF — "If the target is insubstantial, it loses the
    // insubstantial quality until the end of your next turn" (Phantom Hook), "it loses the insubstantial quality
    // until the end of its next turn" (Cauldron's Rebirth). `compileMonster.ts:518` has read this sentence since
    // Session E and produces `suppressTrait`; the PC reader never did, so the whole clause was lost. Same rule,
    // same effect kind, one grammar. No clock = fail closed, exactly as the monster reader does.
    const m = /\bloses\s+(?:its\s+|the\s+)?(insubstantial|phasing|invisibility|flight)\b(?:\s+quality)?/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && dur) {
      const word = m[1].toLowerCase();
      const trait: TraitKey = word === 'invisibility' ? 'invisible' : word === 'flight' ? 'flying' : (word as TraitKey);
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      effects.push(withWho<Effect & { kind: 'suppressTrait' }>({ kind: 'suppressTrait', trait, duration: dur }, whoFrom(subj, ctx), 'target'));
    }
  }

  // ── S3 (damage.weaponDieOrCrit): the crit range, the damage die, the brutal reroll ────────
  // "Until the end of your next turn, any of your attacks can score a critical hit on a roll of
  // 17-20" (Raise the Stakes), "any attack against the target can score a critical hit on a roll of
  // 18-20" (Focused Sound — the other direction), "you score a critical hit on a natural attack roll
  // of 18 or higher" (Deadeye Strike), "roll d12s instead of d6s for that damage" (Last Word), "You
  // can reroll any damage die that has a result of 1 or 2" (the brutal rule).
  {
    const m = /\b(?:can\s+)?scores? a critical hit\b[^.;]{0,44}?\bon a (?:natural )?(?:attack )?roll of (\d+)(?:\s*(?:-|–|to)\s*20| or 20| or higher)?/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      // "ANY ATTACK AGAINST the target can score a critical hit…" is the other direction: the subject
      // is easier to crit, it does not crit more easily itself.
      const vsMe = /\battacks?\s+(?:made\s+)?against\b/i.test(clause.slice(0, m.index));
      // 0.8.330 (lane pn-wrong-auto-3 — Devlin's Bloodthirsty Tactics: "allies in the aura score a critical hit on a roll of
      // 19 or 20 WHEN THEY ATTACK A BLOODIED ENEMY WITH A MELEE OR RANGED ATTACK"): the scope said after the range is the
      // modifier's predicate. It was read past and the range held for every attack. A scope not read whole is said, and
      // the range is not given.
      // The clock is not a scope: "(save ends both)" (Shards of Strength), "until the end of your next turn".
      const tail = clause.slice(m.index + m[0].length).replace(/[.;\s]+$/, '').trim()
        .replace(/\s*\((?:save ends|until|this turn)[^)]*\)$/i, '')
        .replace(/^,?\s*(?:until|before) the (?:start|end) of (?:your|its|his or her|the target's|their|the [a-z' -]{1,30}?'s) (?:next )?turn$|^,?\s*(?:this turn|for the rest of the encounter|until the end of the encounter)$/i, '')
        .trim();
      let predicate: Predicate | null = null;
      if (tail) {
        cover(m.index + m[0].length, clause.length);
        const sc = /^when (?:they|you|it|he|she) (?:attack|make an attack against|hit) (an?|any) (bloodied )?(enemy|creature|target)(?: with an? ((?:melee|ranged|close|area)(?:(?:,| or| and|, or) (?:an? )?(?:melee|ranged|close|area))*) attack)?$/i.exec(tail);
        if (sc) {
          const parts: Predicate[] = [];
          if (sc[2]) parts.push({ kind: 'target.isBloodied' });
          if (sc[4]) parts.push({ kind: 'attackType', any: [...new Set(sc[4].toLowerCase().match(/melee|ranged|close|area/g) as AttackKind[])] });
          predicate = parts.length === 0 ? null : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
        } else {
          notAutomated.push(norm(clause).replace(/[.]+$/, ''));
        }
      }
      if (!tail || predicate) effects.push(withWho<Effect & { kind: 'modifier' }>({
        kind: 'modifier',
        modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: vsMe ? 'critRangeVsMe' : 'critRange', type: 'untyped', value: parseInt(m[1], 10), ...(predicate ? { predicate } : {}) },
        duration: dur ?? 'thisTurn',
      }, whoFrom(subj, ctx), 'self'));
    }
  }
  {
    const m = /\brolls?\s+d(\d+)s?\s+instead of\s+d(\d+)s?/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      effects.push(withWho<Effect & { kind: 'modifier' }>({
        kind: 'modifier',
        modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'damageDie', type: 'untyped', value: parseInt(m[1], 10) },
        duration: dur ?? 'thisTurn',
      }, whoFrom(subj, ctx), 'self'));
    }
  }
  {
    const m = /\brerolls?\b(?=[^.;]*\bdamage d(?:ie|ice)\b)[^.;]{0,60}?\bresult of (\d+)(?:\s+or\s+(\d+))?/i.exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const subj = subjectBefore(m.index);
      cover(m.index - subj.length, m.index + m[0].length);
      const floorTo = Math.max(parseInt(m[1], 10), m[2] ? parseInt(m[2], 10) : 0);
      effects.push(withWho<Effect & { kind: 'modifier' }>({
        kind: 'modifier',
        modifier: { source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'damageDieMin', type: 'untyped', value: floorTo },
        duration: dur ?? 'thisTurn',
      }, whoFrom(subj, ctx), 'self'));
    }
  }

  // ── S3 (attack.rollBonusOnThis): cover and concealment ignored ────────
  // "This attack ignores cover, including superior cover" (Argent Arrow), "your attacks with a bow
  // ignore cover and concealment", "you ignore the penalty to attack rolls imposed by partial cover
  // and partial concealment" (Aimed Shot), "you don't take the -2 penalty to attack rolls for
  // attacking it when it has cover or concealment" (Pursuit of the Hunter).
  {
    const CC = String.raw`(?:partial |superior |total )?(?:cover|concealment)`;
    // GRIND w13 (condition.invisibleHidden): three spellings the list did not take. (a) the PLURAL penalty and
    // "because of" as its source word — "you take no penalties to attack rolls because of cover, superior cover,
    // concealment, or total concealment" (Focused Sight), "You ignore penalties for cover …" (Root Sense); the
    // singular `penalty` and `imposed by|for|from` alone lost both whole. (b) the OXFORD COMMA before the last
    // joiner — the old separator was one of `,` `and` `or`, so ", or total concealment" ended the list and left
    // the last member in the residue (six elements did exactly that). (c) an EXCLUSION — "cover (but not superior
    // cover)" (Root Sense), "…, but not superior cover or total concealment" (Far Sight, Improved Inevitable
    // Shot), "including superior cover but not total concealment" (Song of Sonic Striking) — which is part of the
    // sentence, not residue, and NARROWS what may be claimed.
    const GLUE = String.raw`(?:\s*[,)]+\s*|\s*\(\s*|\s+)(?:(?:and|or|including|but|though|although|not)\s+)*`;
    const LIST = String.raw`${CC}(?:${GLUE}${CC})*\)?`;
    const m = new RegExp(String.raw`\b(?:ignor(?:e|es|ing)|do(?:es)? not take|don'?t take|takes? no)\s+(?:the\s+)?(?:[-\d ]*penalt(?:y|ies) (?:to attack rolls )?(?:imposed by|because of|for|from)\s+)?(?:for attacking (?:it|the target) when it has\s+)?(${LIST})`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length)) {
      const phrase = m[1].toLowerCase();
      // Walk the phrase left to right: `not` opens an exclusion that runs to the closing bracket or to the end,
      // and every cover/concealment word inside it CAPS what the reader may say instead of raising it.
      let cover2 = 0;
      let conc = 0;
      let coverCap = 2;
      let concCap = 2;
      let neg = false;
      for (const tok of phrase.match(/\bnot\b|\)|(?:partial |superior |total )?(?:cover|concealment)/g) ?? []) {
        if (tok === 'not') { neg = true; continue; }
        if (tok === ')') { neg = false; continue; }
        const lvl = /^(?:superior|total) /.test(tok) ? 2 : 1;
        if (/cover/.test(tok)) { if (neg) coverCap = Math.min(coverCap, lvl - 1); else cover2 = Math.max(cover2, lvl); }
        else if (neg) concCap = Math.min(concCap, lvl - 1); else conc = Math.max(conc, lvl);
      }
      cover2 = Math.min(cover2, coverCap);
      conc = Math.min(conc, concCap);
      if (cover2 > 0 || conc > 0) {
        const subj = subjectBefore(m.index);
        let end = m.index + m[0].length;
        // S4 (fix stage): "Ignore cover on your next attack this turn when using a bow or crossbow." (Bracers
        // of Archery's daily), "you ignore cover on your next attack" — ONE attack, spent by the next attack
        // roll (oneUse), for the clock it names (none: the rest of the encounter), under the scope after it.
        const next = /^\s*(?:on|for|with)\s+your\s+next\s+attack(?:\s+roll)?(?:\s+(this turn|until the end of your next turn|before the end of your next turn|until the end of your turn))?/i.exec(clause.slice(end));
        let oneUse = false;
        let nextDur: DurationShorthand | null = null;
        let pred: Predicate | null = null;
        if (next) {
          oneUse = true;
          end += next[0].length;
          nextDur = next[1] ? (durationFrom(next[1], ctx) ?? 'thisTurn') : 'encounter';
          const scope = /^\s*(?:when|while|if)\s+(.+?)\s*[.;]?\s*$/i.exec(clause.slice(end));
          if (scope) { pred = predicateFrom(scope[1]) ?? scopePredicate(scope[1]); if (pred) end += scope[0].length; }
        }
        cover(m.index - subj.length, end);
        const who = whoFrom(subj, ctx) ?? 'self';
        const source = ctx.sourceLabel ?? ctx.actorName ?? 'power';
        for (const [applies, value] of [['ignoreCover', cover2], ['ignoreConcealment', conc]] as Array<[ModifierApplies, number]>) {
          if (value > 0) effects.push({ kind: 'modifier', modifier: { source, applies, type: 'untyped', value, ...(pred ? { predicate: pred } : {}) }, duration: nextDur ?? dur ?? 'thisTurn', who, ...(oneUse ? { oneUse: true } : {}) });
        }
      }
    }
  }

  // ── conditions ("the target is dazed and weakened (save ends)") ────────
  // S6 (condition.markMulti): "The target remains marked until you use this power against another target."
  const condRe = new RegExp(
    // S8a: "falls unconscious (save ends)" (Mind Blade), "is THEN dazed" (Lightning Sigil), "is knocked prone AND
    // dazed until the end of your next turn" (Earthquake Smash — the prone half is the knock rule's, the list
    // after it is this rule's).
    String.raw`\b([a-z' ]{0,28}?)\s*(?:is|are|becomes?|remains?|falls?)\s+(?:also\s+|then\s+|instead\s+)?(?:knocked prone\s*(?:,|and)\s*)?((?:(?:${CONDITION_ALT})(?:\s*(?:,|and|or)\s*)?)+)`, 'gi');
  for (const m of clause.matchAll(condRe)) {
    const i = m.index ?? 0;
    const words = (m[2].toLowerCase().match(new RegExp(CONDITION_ALT, 'g')) ?? []);
    // Test coverage on the CONDITION words, not the subject: "…ongoing 5
    // poison damage and is slowed" puts the subject inside the ongoing's
    // span, and testing the whole match dropped the condition entirely.
    const tail = i + m[0].length - m[2].length;
    if (words.length === 0 || covered(tail, i + m[0].length)) continue;
    // Lane E1 (Feywild Wake): "invisible to all enemies adjacent to …" — a scope this reading cannot hold is left unread.
    if ((words as string[]).includes('invisible') && /^\s+to\s+(?:all\s+|each\s+|any\s+)?(?:enem(?:y|ies)|creatures?|foes?)\s+(?:adjacent|within|that|who|in|more|not)\b/i.test(clause.slice(i + m[0].length))) continue;
    // 0.8.331 review (fix-grammar-1003 — Ambusher Action: "… against an enemy TO WHICH YOU ARE invisible"): a condition in a
    // relative clause describes a creature, it does not lay the condition (the rogue had turned permanently invisible).
    if (/\b(?:to|against|by|from|for|of)\s+(?:which|whom)\s+[a-z]+\s+(?:is|are|becomes?)\s+(?:also\s+)?$/i.test(clause.slice(0, tail))) continue;
    // 0.8.365 (lane K2 — Eternal Warrior: "the dying condition neither causes you to fall unconscious nor forces you to make
    // death saving throws"): a negated clause names the condition it keeps away; it does not lay it ("does not cause the
    // target to fall unconscious", "without falling unconscious").
    if (/\b(?:neither|never|not|no longer|without|cannot|can't|doesn't|don't)\b(?:\s+[a-z']+){0,4}\s*$/i.test(clause.slice(0, tail))) continue;
    // S13b: on a TRAIT a subject that names NO creature at all is the creature itself — "the troll does not die and
    // instead falls unconscious until the start of its next turn" had landed its unconsciousness on the attacker
    // (the capture "not die and instead" names nobody, and the target default belongs to a power's Hit line). A
    // subject with a creature noun the resolver cannot place ("those enemies are marked" — the Guard Drake's
    // Instinctive Effect) keeps the target default.
    // 0.8.348 (D-LEADERS, Torpid Action): "each enemy within 3 squares of you is slowed" — the capture stops at the digit;
    // the subject is the whole within-N phrase before it (`withinSubjectBefore`).
    const condSubject = withinSubjectBefore(clause, i, m[1]) ?? m[1];
    const bare = !/\b(?:enem(?:y|ies)|all(?:y|ies)|creatures?|targets?|characters?|it|they|them|those|these|each|every|any|one)\b/i.test(condSubject);
    const w = whoFrom(condSubject, ctx) ?? (ctx.who === 'trait' && bare ? 'self' : 'target');
    let any = false;
    for (const word of words) {
      const kind = CONDITION_WORDS[word];
      // No duration = no clock: fail closed, except the conditions that
      // never carry one (prone ends by standing, grabbed by escaping,
      // dying by healing or death).
      if (!dur && kind !== 'prone' && kind !== 'grabbed' && kind !== 'dying') continue;
      any = true;
      if (kind === 'prone') { effects.push({ kind: 'knockProne', who: w }); continue; }
      if (kind === 'grabbed' && !dur) { effects.push({ kind: 'grab', who: w }); continue; }
      // "the target is marked until…" is the mark effect, not a bare
      // condition — the engine's mark carries the punishing feature.
      if (kind === 'marked' && dur) {
        effects.push({ kind: 'mark', duration: dur, ...(ctx.markFeature ? { feature: ctx.markFeature } : {}), who: w });
        continue;
      }
      effects.push({ kind: 'condition', condition: kind, duration: dur ?? 'permanent', who: w });
    }
    if (any) cover(i, i + m[0].length);
  }

  // ── S8a (the long tail): a condition list the splitter cut from its subject ──
  // "…the target is deafened (save ends), blinded (save ends), and slowed (save ends)" (Microcosm) leaves "blinded
  // (save ends)" and "slowed (save ends)" as clauses of their own; "…is immobilized (save ends) and weakened (save
  // ends)" (Fraught with Failure) leaves "and weakened (save ends)"; "…is stunned until the end of its next turn and
  // knocked prone" (Long Fall into Darkness) leaves "and knocked prone". The subject is the one the sentence had —
  // the creature the condition BEFORE it landed on, and the clock is the clause's own or that condition's. The list
  // continues only a condition: after "You are no longer immobilized, marked" (Renewed Focus) an "or slowed" tail is
  // a removal's, not a new condition, and it stays reported.
  if (effects.length === before) {
    const prev = before > 0 ? effects[before - 1] : null;
    const host = prev && (prev.kind === 'condition' || prev.kind === 'knockProne' || prev.kind === 'mark') ? prev : null;
    const bareList = norm(dm ? `${clause.slice(0, dm.s)} ${clause.slice(dm.e)}` : clause).replace(/[.,;:]+$/, '').trim();
    const m = host ? new RegExp(String.raw`^(?:and\s+|or\s+)?((?:(?:knocked prone|${CONDITION_ALT})(?:\s*(?:,|and|or)\s*)?)+)$`, 'i').exec(bareList) : null;
    if (m && host) {
      const who: EffectWho = host.who ?? 'target';
      const listDur = dur ?? (host.kind === 'knockProne' ? null : host.duration);
      for (const word of m[1].toLowerCase().replace(/knocked prone/g, 'prone').match(new RegExp(CONDITION_ALT, 'g')) ?? []) {
        const kind = CONDITION_WORDS[word];
        if (kind === 'prone') { effects.push({ kind: 'knockProne', who }); continue; }
        if (kind === 'grabbed' && !listDur) { effects.push({ kind: 'grab', who }); continue; }
        if (!listDur) continue;
        if (kind === 'marked') { effects.push({ kind: 'mark', duration: listDur, ...(ctx.markFeature ? { feature: ctx.markFeature } : {}), who }); continue; }
        effects.push({ kind: 'condition', condition: kind, duration: listDur, who });
      }
      if (effects.length > before) cover(0, clause.length);
    }
  }

  // S5 (predicate.size and the trailing conditional): "you can push the target 1 square IF IT IS NO LARGER THAN ONE
  // SIZE CATEGORY LARGER THAN YOU" (Tide of Iron), "you can swap places with the target if it is adjacent to
  // you" — a condition at the END of the clause gates everything the clause produced. A leading "If …," is the
  // `when` rule above; this is the same rule read backwards.
  {
    const tail = /,?\s*\b(?:but\s+)?(?:only\s+)?if\s+([^,;]{4,90}?)\s*[.;]?\s*$/i.exec(clause);
    if (tail && effects.length > before && !covered(tail.index, tail.index + tail[0].length)) {
      const predicate = predicateFrom(tail[1]);
      if (predicate) {
        const made = effects.splice(before);
        effects.push({ kind: 'when', predicate, then: made });
        cover(tail.index, tail.index + tail[0].length);
      }
    }
  }

  // ── 0.8.308: "a blast 3 that includes the target" (tracker 49j1tWHV0GtIrRA1a2L4) ────────
  // A SECOND area the card opens in the middle of a line, anchored so the creature the swing hit stands inside
  // it: "You then howl in a blast 3 that includes the target. Each enemy in the blast …" (Howl of Fury,
  // Thundering Howl, Harbinger of Doom, Terrifying Howl, Leaves Before the Wind) and, said in one breath,
  // "enemies in a blast 3 that includes the target suffer damage equal to your Constitution modifier" (Earthen
  // Hail, Earthen Vanguard, Earthen Fortress). The announcement sentence used to apply nothing and be reported,
  // and the rider beside it landed on the swing's own target instead of the blast.
  //
  // The riders are the area's BODY, so what this clause produced goes inside it; an announcement that produced
  // nothing leaves the body empty and the sentences after it are folded in by `parseEffectText`'s tail.
  // ── 0.8.308: "you deal 1[W] damage (off-hand weapon) to an enemy adjacent to you" ──────
  // The barbarian's Whirling line and its siblings print the second packet as something the ATTACKER DEALS TO a
  // named set, not something a subject TAKES, and no reader owned that verb frame: "You shift 2 squares and then
  // deal 1[W] damage (off-hand weapon) to an enemy adjacent to you that you can see" (Whirling Lunge), "…to each
  // enemy adjacent to you" (Frenzied Scramble, Whirling Skirmish), "…to one or two enemies that are adjacent to
  // you at some point during the shift" (Whirling Step). Six cards, every one of them dropped whole.
  //
  // The COUNT the phrase names is the flurry's shape (0.8.301): one nested pick per creature, the next inside
  // the previous one's riders, so a seat sees one window at a time and the second pick skips what the first
  // damaged. "each" is one flat packet; a bare "an enemy" is a single pick the engine or the seat makes.
  {
    const m = new RegExp(String.raw`\b(?:you\s+)?(?:then\s+|also\s+|immediately\s+|can\s+)*deals?\s+(?:(\d+)\s*\[\s*W\s*\]|(\d+d\d+(?:\s*[+-]\s*\d+)?)|(\d+))(?:\s*\+\s*(?:your\s+)?(${ABILITY_ALT})\s+modifier)?\s*((?:[a-z]+\s+)?)damage\b((?:[\s,]*\((?:main|off[\s-]?hand|primary)(?:[\s-](?:weapon|hand))?\))?)\s*to\s+([^.;]+)`, 'i').exec(clause);
    if (m && !covered(m.index, m.index + m[0].length) && !deniedAt(m.index)) {
      const phrase = m[7];
      const hand = m[6] ? (/off/i.test(m[6]) ? 'offHand' as const : 'main' as const) : undefined;
      // "at some point during the shift" is the mover's whole PATH, not the square it ended in.
      const duringMove = /\bat some point during the (?:shift|move|movement|charge)\b/i.test(phrase)
        && /\badjacent to (?:you|yourself)\b/i.test(phrase);
      const each = /\b(?:each|every|all)\b/i.test(phrase);
      const count = /\bone,\s*two,?\s*(?:or\s+)?three\b/i.test(phrase) ? 3 : /\bone or two\b/i.test(phrase) ? 2 : 1;
      const who: EffectWho | null = duringMove
        ? (each ? 'eachEnemyAdjacentDuringMove' : 'oneEnemyAdjacentDuringMove')
        : whoFrom(phrase, ctx);
      if (who) {
        cover(m.index, m.index + m[0].length);
        const packet: Effect = { kind: 'damage', damage: {
          ...(m[1] ? { weaponDice: parseInt(m[1], 10) } : {}),
          ...(m[2] ? { dice: m[2].replace(/\s+/g, '') } : {}),
          ...(m[3] ? { flat: parseInt(m[3], 10) } : {}),
          ...(m[4] ? { ability: ABILITY_WORDS[m[4].toLowerCase()] } : {}),
          ...(hand ? { hand } : {}),
          type: typesIn(m[5], ctx), auto: true,
        }, who };
        if (each || count === 1) {
          effects.push(packet);
        } else {
          // `except: 'hitThisList'` on EVERY pick, the first included: it is the flag that seeds the hit list the
          // later picks filter by, and on the first pick the list is empty, so it excludes nobody.
          const pick = (i: number): Effect => ({
            kind: 'choose', who: (who === 'eachEnemyAdjacentDuringMove' ? 'oneEnemyAdjacentDuringMove' : who) as EffectWho,
            except: 'hitThisList',
            then: [{ ...packet, who: 'target' } as Effect, ...(i + 1 < count ? [pick(i + 1)] : [])],
          });
          effects.push(pick(0));
        }
      }
    }
  }

  // ── 0.8.308: a clause that OPENS with a movement applies the movement first ──────────
  // The readers run in the order this file lists them, not the order the sentence prints its verbs. "You shift 3
  // squares AND THEN mark each enemy adjacent to you" (Blood of Nature's Foes, Mark of Talons) reached the mark
  // reader ~300 lines above the move reader, so the mark was applied from the square the hero STARTED in — the
  // opposite of what the card says, and the whole point of the card. Only a clause whose FIRST verb is the move
  // is reordered; a move printed after another verb keeps the order the readers produced.
  {
    // A leading connective is not a verb: "IN ADDITION, you shift half your speed and mark one creature adjacent
    // to you AT THE END OF THE SHIFT" (Warning Premonition) is still a clause whose first verb is the move.
    const opensWithMove = /^(?:(?:and|but|then|in addition|additionally|also|furthermore|instead)\s*,?\s+)*(?:you|the target|it|that creature)\s+(?:can\s+|then\s+|immediately\s+)*(?:shifts?|teleports?|moves?|fly|flies|jumps?|slides?|pushes?|pulls?|steps?)\b/i.test(clause.trim());
    if (opensWithMove) {
      const mine = effects.slice(before);
      const moves = mine.filter(e => MOVE_LIKE.has(e.kind));
      // 0.8.309 (Luring Strike): the rule above orders MOVES against OTHER VERBS. When the clause prints TWO
      // moves — "You SHIFT 1 square and SLIDE the target 1 square into the space you occupied" — neither is the
      // "other verb", so nothing ordered them and the slide (whose reader sits above the shift's) went first,
      // into a square the shifter had not left yet. Two moves are ordered by their PRINTED order, found by
      // locating each one's own verb in the clause; a move whose verb this cannot find, or two that land on the
      // same word, leave the list exactly as the readers produced it.
      const ordered = movesInPrintedOrder(clause, moves);
      if (moves.length > 0 && moves.length < mine.length && !MOVE_LIKE.has(mine[0].kind)) {
        effects.splice(before, mine.length, ...ordered, ...mine.filter(e => !MOVE_LIKE.has(e.kind)));
      } else if (moves.length === mine.length && ordered.some((e, i) => e !== moves[i])) {
        effects.splice(before, mine.length, ...ordered);
      }
    }
  }

  const blastIncludes = /\b(?:in|within|into)?\s*an?\s+(blast|burst)\s+(\d+)\s+that includes the (?:primary )?target\b/i.exec(clause);

  // S5 (attack.targetingRule): "each enemy in the blast other than the target" — the subject's set less the
  // power's target, on every each-subject effect this clause produced.
  if (/\bother than the (?:primary )?target\b/i.test(clause)) {
    for (const e of effects.slice(before)) {
      const w = (e as { who?: EffectWho }).who;
      // 0.8.330 (Warding Blade: "push any enemy within 2 squares of you, other than the target, 2 squares"): a ONE-creature
      // within-N pick leaves the target out too — the engine's pick honours `except` (effects.ts `subjectsOf`).
      if (w && (/^each/.test(w) || /^one[A-Z]\w*Within\d/.test(w))) (e as { except?: 'target' }).except = 'target';
    }
  }

  if (blastIncludes) {
    const size = parseInt(blastIncludes[2], 10);
    const area: AreaSpec = /^blast$/i.test(blastIncludes[1]) ? { kind: 'closeBlast', size } : { kind: 'closeBurst', size };
    const body = effects.splice(before);
    cover(blastIncludes.index, blastIncludes.index + blastIncludes[0].length);
    // The announcement's own verb ("You then HOWL in a blast 3…", "you ROAR", "you LET OUT a bellow") names the
    // area and nothing else. Only that lead-in is covered: a clause that also carries a rider keeps its words in
    // the residue check, so a rider this grammar cannot read is still reported rather than swallowed by the area.
    if (/^(?:you\s+)?(?:then\s+|also\s+)*(?:howl|roar|bellow|shout|scream|shriek|cry out|let out(?: a| an)?[a-z ]{0,20})?\s*$/i.test(clause.slice(0, blastIncludes.index))) {
      cover(0, blastIncludes.index);
    }
    // The residue check is the caller's contract: run it before the area swallows the clause.
    const leftover = residueOf();
    if (leftover) notAutomated.push(leftover);
    effects.push({ kind: 'areaEffect', area, includes: 'target', effects: body });
    return;
  }

  // ── 0.8.309: "The target also takes this damage." ──────────────────────
  // Earthen Hail, Earthen Vanguard and Earthen Fortress close their blast sentence with it (the 0.8.308
  // residual: it stayed outside the area and was reported). The sentence names no amount of its own — it says
  // the swing's own target is INSIDE the set the sentence before it damaged. Where that set already holds the
  // target (an `areaEffect` the card anchored on the target, "a blast 3 that INCLUDES THE TARGET"), the sentence
  // is confirmation and any exclusion the grammar wrote is lifted; where the set cannot hold the target, the
  // packet is repeated on the target, which is the only other thing the words can mean.
  {
    const m = /^(?:and\s+)?the (?:primary )?target (?:also |likewise |too )?(?:takes|suffers) (?:this|that|the same) damage\b/i.exec(clause.trim());
    if (m) {
      const found = lastDamageFold(effects);
      if (found) {
        if ((found.packet as { except?: string }).except === 'target') delete (found.packet as { except?: string }).except;
        if (!found.coversTarget) effects.push({ ...found.packet, who: 'target' });
        cover(0, clause.length);
        return;
      }
    }
  }

  // ── residue ────────────────────────────────────────────────────────────
  const made = effects.length - before;
  if (made === 0) { if(!notAutomated.includes(norm(clause)))notAutomated.push(norm(clause)); return; }
  const leftover = residueOf();
  if (leftover) notAutomated.push(leftover);
}

// ── S2a: the scope grammar (predicates from prose) ────────────────────────
//
// A feature-level bonus is scoped by a phrase, not clocked by a duration:
// "with melee attacks", "while wearing heavy armor", "against bloodied
// enemies", "when you are adjacent to an ally". `scopePredicate` reads every
// scope the corpus uses into the closed Predicate grammar; a scope it cannot
// read returns null and the caller decides (a `manual` toggle for a standing
// modifier, a note elsewhere). Nothing is ever dropped.

const WEAPON_GROUP_RE = 'heavy blades?|light blades?|axes?|bows?|crossbows?|flails?|hammers?|maces?|picks?|polearms?|slings?|spears?|sta(?:ff|ffs|ves)|unarmed';
function groupOf(word: string): string {
  const w = word.toLowerCase().trim();
  if (/^heavy blade/.test(w)) return 'heavy blade';
  if (/^light blade/.test(w)) return 'light blade';
  if (/^sta/.test(w)) return 'staff';
  return w.replace(/s$/, '').replace(/^axe$/, 'axe');
}

const NAMED_WEAPON_RE = NAMED_WEAPONS.map(n => n.replace(/[-'’]/g, m => `\\${m}`)).sort((a, b) => b.length - a.length).join('|');

const CLASS_NAMES = ['ardent', 'artificer', 'assassin', 'avenger', 'barbarian', 'bard', 'battlemind', 'berserker', 'binder', 'blackguard', 'bladesinger', 'cavalier', 'cleric', 'druid', 'elementalist', 'executioner', 'fighter', 'hexblade', 'hunter', 'invoker', 'knight', 'mage', 'monk', 'paladin', 'protector', 'psion', 'ranger', 'rogue', 'runepriest', 'scout', 'seeker', 'sentinel', "sha'ir", 'shaman', 'skald', 'slayer', 'sorcerer', 'swordmage', 'thief', 'vampire', 'warden', 'warlock', 'warlord', 'warpriest', 'witch', 'wizard'];
const CLASS_RE = CLASS_NAMES.map(n => n.replace(/'/g, "\\'")).join('|');
const POWER_KEYWORDS = ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'psychic', 'force', 'arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'elemental', 'fear', 'charm', 'illusion', 'polymorph', 'teleportation', 'healing', 'conjuration', 'zone', 'sleep', 'summoning', 'stance', 'rattling', 'invigorating', 'augmentable', 'weapon', 'implement', 'aura', 'reliable', 'beast form', 'beast', 'spirit'];
/** 0.8.305: LONGEST FIRST — the alternation is tried in order, and 'beast' would eat the first word of
 *  'beast form' and leave the scope unread ("a +1 bonus to damage rolls with beast form powers", Form of the
 *  Primeval Bear, applied to every damage roll in the form). The same sort keeps any future two-word keyword safe. */
const KEYWORD_RE = [...POWER_KEYWORDS].sort((a, b) => b.length - a.length).join('|');
const CREATURE_TYPE_RE = CREATURE_TYPES.map(t => `${t}s?`).join('|');
const ARMOR_WORD_RE = '(?:light armor|heavy armor|no armor|cloth armor|cloth|leather armor|leather|hide armor|hide|chainmail|chain armor|chain|scale armor|scale|plate armor|plate|light|heavy|armor)';
function armorOf(word: string): 'cloth' | 'leather' | 'hide' | 'chainmail' | 'scale' | 'plate' | 'light' | 'heavy' | 'none' | 'any' {
  const w = word.toLowerCase();
  if (/^no armor/.test(w)) return 'none';
  if (/^light/.test(w)) return 'light';
  if (/^heavy/.test(w)) return 'heavy';
  if (/^cloth/.test(w)) return 'cloth';
  if (/^leather/.test(w)) return 'leather';
  if (/^hide/.test(w)) return 'hide';
  if (/^chain/.test(w)) return 'chainmail';
  if (/^scale/.test(w)) return 'scale';
  if (/^plate/.test(w)) return 'plate';
  return 'any';
}

const SIZE_WORDS: Record<string, CreatureSize> = { tiny: 'tiny', small: 'small', medium: 'medium', large: 'large', huge: 'huge', gargantuan: 'gargantuan' };
const SIZE_ORDER: CreatureSize[] = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];

/** One scope clause → a predicate and the characters it consumed, or null. */
function scopeClause(s: string): { p: Predicate; len: number } | null {
  const R = (re: RegExp, make: (m: RegExpExecArray) => Predicate | null): { p: Predicate; len: number } | null => {
    const m = re.exec(s);
    if (!m) return null;
    const p = make(m);
    return p ? { p, len: m[0].length } : null;
  };
  const anyOf = (...ps: Array<{ p: Predicate; len: number } | null>): { p: Predicate; len: number } | null => ps.find(x => !!x) ?? null;
  const targetWords = '(?:the target|it|that (?:enemy|creature|target)|the enemy|the creature)';
  const enemyNoun = '(?:enem(?:y|ies)|creatures?|targets?|foes?|opponents?)';
  return anyOf(
    // ── bloodied ──
    R(/^(?:you are |you're |you )?(not )?bloodied\b/, m => (m[1] ? { kind: 'not', p: { kind: 'self.bloodied' } } : { kind: 'self.bloodied' })),
    R(new RegExp(`^${targetWords} (?:is|are) (not )?bloodied\\b`), m => (m[1] ? { kind: 'not', p: { kind: 'target.isBloodied' } } : { kind: 'target.isBloodied' })),
    R(new RegExp(`^against (?:a |an |any |all |your )?bloodied ${enemyNoun}\\b`), () => ({ kind: 'target.isBloodied' })),
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that|who|which) (?:is|are) bloodied\\b`), () => ({ kind: 'target.isBloodied' })),
    // 0.8.330 (Rod of First Blood — "against creatures that have maximum hit points"; Symbol of Vigor, Heaven's Shield —
    // "while you're at maximum hit points"): hit points at their maximum, the target's or the owner's.
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that|who|which) (?:is|are|has|have) (?:at )?(?:its |their )?(?:maximum|full) hit points\\b|^against (?:a |an |any |all )?${enemyNoun} at (?:its |their )?(?:maximum|full) hit points\\b`), () => ({ kind: 'target.atMaxHp' })),
    R(/^(?:you are |you're |you )?(?:at|have) (?:your )?(?:maximum|full) hit points\b/, () => ({ kind: 'self.atMaxHp' })),
    // 0.8.362 (E2, a user's revenant — Belt of Sonnlinor Righteousness: "resist 10 to all damage when you have 0 hit
    // points or fewer"; Restless Dead: "while you are at 0 hit points or fewer and still conscious"): a hero at 0 hit
    // points or fewer is dying (RC p.295) — the dying condition is the state; "still conscious" is not unconscious.
    R(/^(?:you are |you're |you )?(?:at|have) (?:0|zero) (?:hit points or fewer|or fewer hit points)\b/, () => ({ kind: 'self.has', condition: 'dying' })),
    R(/^(?:you are |you're |you )?(?:still |remain )?conscious\b/, () => ({ kind: 'not', p: { kind: 'self.has', condition: 'unconscious' } })),
    // ── a condition on the target ──
    R(new RegExp(`^against (?:a |an |any |all )?(${CONDITION_ALT}|helpless|flanked) ${enemyNoun}\\b`), m => (m[1] === 'flanked' ? { kind: 'flanking' } : { kind: 'target.has', condition: CONDITION_WORDS[m[1]] ?? 'helpless' })),
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that|who|which) (?:is|are) (?:already )?(${CONDITION_ALT}|helpless)\\b`), m => ({ kind: 'target.has', condition: CONDITION_WORDS[m[1]] ?? 'helpless' })),
    R(new RegExp(`^${targetWords} is (?:already )?(${CONDITION_ALT}|helpless)\\b`), m => ({ kind: 'target.has', condition: CONDITION_WORDS[m[1]] ?? 'helpless' })),
    R(new RegExp(`^(?:the target|it) (?:has|is) (?:no other creature|no other creatures|no allies|no creature) adjacent to it\\b`), () => ({ kind: 'target.isolated' })),
    // 0.8.341 (Cruel Cut Style's Cleave): "no other enemies are adjacent to the target" — none of the TARGET's allies (the
    // attacker's other enemies) beside it; the attacker's own allies do not count, so it is not `target.isolated`.
    R(/^(?:no other enem(?:y|ies) (?:is|are) adjacent to (?:the target|it)|(?:the target|it) has no other enem(?:y|ies) adjacent to it|no enem(?:y|ies) other than the target (?:is|are) adjacent to (?:the target|it))\b/, () => ({ kind: 'target.noAlliesAdjacent' })),
    R(new RegExp(`^against (?:a |an |any |a single )?${enemyNoun} (?:that|who|which) (?:is|has) (?:not adjacent to any other creature|no other creature adjacent to it|no allies adjacent to it|no creature adjacent to it|no (?:other )?creatures adjacent to it other than you|no creatures? adjacent to it other than you)\\b`), () => ({ kind: 'target.isolated' })),
    R(/^against (?:a |an |any )?(?:enemy|creature|target)s? (?:that (?:is|are) )?(?:granting|that grants?) (?:you )?combat advantage(?: to you)?\b|^(?:you have|you gain) combat advantage(?: against (?:the target|it|that enemy))?\b/, () => ({ kind: 'target.grantsCA' })),
    // ── S6: stances, rages, forms and labelled effects as scopes ──
    R(/^(?:you are |you're |you remain )?(?:raging|in a rage|in your rage)\b/, () => ({ kind: 'self.stance', form: 'rage' })),
    R(/^(?:you are |you're |you remain )?in beast form\b/, () => ({ kind: 'self.stance', form: 'form', label: 'beast' })),
    // 0.8.330 (Master's Blade — "While you're using a stance power, you gain a +1 bonus to attack rolls …"): a stance
    // power in use is the stance it entered, held now — not the attack's own keyword (the keyword reading made the bonus
    // wait for an attack that IS a stance power, and called it the builder's).
    R(/^(?:you are |you're |you )?using (?:a |an |your )?stance(?: power)?\b/, () => ({ kind: 'self.stance', form: 'stance' })),
    R(/^(?:you are |you're |you remain )?in (?:a|your|this|that|the) (?:([a-z' -]+?) )?(stance|rage|aspect|form)\b/, m => ({ kind: 'self.stance', form: m[2] as 'stance' | 'rage' | 'aspect' | 'form', ...(m[1] && !/^(?:current)$/.test(m[1]) ? { label: m[1] } : {}) })),
    R(/^(?:the target |it )?(?:is )?affected by (?:your |the |this )?([a-z][a-z' -]{2,40}?)(?: power)?(?=\s*(?:,|$|\band\b|\bor\b))/, m => ({ kind: 'target.affectedBy', label: m[1].trim() })),
    R(/^(?:against (?:a |an |any |the )?(?:creature|enemy|target) )?(?:that |who |which )?bears? the mark of (?:the )?([a-z][a-z' -]{2,40}?)(?=\s*(?:,|$|\band\b|\bor\b))/, m => ({ kind: 'target.affectedBy', label: `mark of the ${m[1].trim()}` })),
    // ── marks and designations ──
    // S8b: "against enemies currently marked by you", "if you have marked the target" (the on-crit item properties).
    R(new RegExp(`^against (?:a |an |any |all |your )?(?:marked ${enemyNoun}|${enemyNoun} (?:that (?:is|are) |you have )?(?:currently )?marked(?: by you)?)\\b`), () => ({ kind: 'target.markedByMe' })),
    R(/^(?:the target|it) is marked by you\b|^if you have marked (?:the target|it|that (?:creature|enemy))\b/, () => ({ kind: 'target.markedByMe' })),
    R(/^against (?:your |the )?(?:oath of enmity target|quarry|cursed (?:enemy|target|creature)|shrouded (?:target|enemy))\b/, m => ({ kind: 'target.designated', which: /quarry/.test(m[0]) ? 'quarry' : /curse/.test(m[0]) ? 'curse' : /oath/.test(m[0]) ? 'oath' : 'shroud' })),
    R(new RegExp(`^against (?:a |an |any )?${enemyNoun} (?:that is |you have |that you have )?(?:designated as |affected by |subject to )?your (quarry|oath of enmity|warlock's curse|curse|shroud)`), m => ({ kind: 'target.designated', which: /quarry/.test(m[1]) ? 'quarry' : /curse/.test(m[1]) ? 'curse' : /oath/.test(m[1]) ? 'oath' : 'shroud' })),
    R(/^(?:the target|it) is your (quarry|oath of enmity target)\b/, m => ({ kind: 'target.designated', which: /quarry/.test(m[1]) ? 'quarry' : 'oath' })),
    // S4 (resource.pactBoon): the designation said as the SUBJECT rather than after "against" — the pact-boon
    // trigger line and the designation prose the engine already owns. "An enemy under your Warlock's Curse…"
    // (Dark One's Blessing, Misty Step, Fate of the Void), "a creature cursed by you" (Tyrannical Threat),
    // "an enemy cursed by you" (Caiphon's Leap), "a target affected by your Warlock's Curse" (Pact Sword),
    // "your oath of enmity target" (Blessing of Vengeance), "your quarry", "the shrouded target".
    R(new RegExp(`^(?:a |an |any |each |one |the |that )?${enemyNoun}s? (?:that is |who is |that are )?(?:under|affected by|subject to) (?:your |the )(?:warlock's |hunter's )?(quarry|oath of enmity|curse|shroud)(?: target)?`), m => ({
      kind: 'target.designated',
      which: /quarry/.test(m[1]) ? 'quarry' : /oath/.test(m[1]) ? 'oath' : /shroud/.test(m[1]) ? 'shroud' : 'curse',
    })),
    R(new RegExp(`^(?:a |an |any |each |one |the |that )?${enemyNoun}s? cursed by you\\b`), () => ({ kind: 'target.designated', which: 'curse' })),
    R(/^your (quarry|oath of enmity target|cursed (?:enemy|target|creature)|shrouded (?:target|enemy))\b/, m => ({ kind: 'target.designated', which: /quarry/.test(m[1]) ? 'quarry' : /oath/.test(m[1]) ? 'oath' : /shroud/.test(m[1]) ? 'shroud' : 'curse' })),
    // ── size ──
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that (?:is|are) )?(larger|smaller) than you(?:rself)?\\b`), m => ({ kind: 'target.sizeRelative', is: m[1] as 'larger' | 'smaller' })),
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that (?:is|are|has) )?(?:of )?(?:your size or smaller|no larger than you|a size category larger than yours|one size category larger than you or larger|at least one size category larger than you)\\b`), m => ({ kind: 'target.sizeRelative', is: /smaller|no larger/.test(m[0]) ? 'sameOrSmaller' : 'larger' })),
    R(new RegExp(`^against (?:a |an |any |all )?(${Object.keys(SIZE_WORDS).join('|')})(?: or (larger|smaller))? ${enemyNoun}\\b`), m => {
      const i = SIZE_ORDER.indexOf(SIZE_WORDS[m[1]]);
      const any = m[2] === 'larger' ? SIZE_ORDER.slice(i) : m[2] === 'smaller' ? SIZE_ORDER.slice(0, i + 1) : [SIZE_ORDER[i]];
      return { kind: 'target.size', any };
    }),
    R(new RegExp(`^(?:the target|it) is (${Object.keys(SIZE_WORDS).join('|')})(?: or (larger|smaller))?\\b`), m => {
      const i = SIZE_ORDER.indexOf(SIZE_WORDS[m[1]]);
      const any = m[2] === 'larger' ? SIZE_ORDER.slice(i) : m[2] === 'smaller' ? SIZE_ORDER.slice(0, i + 1) : [SIZE_ORDER[i]];
      return { kind: 'target.size', any };
    }),
    R(/^(?:the target|it) is (larger|smaller) than you\b/, m => ({ kind: 'target.sizeRelative', is: m[1] as 'larger' | 'smaller' })),
    // ── flying (0.8.348, F-ALT: engine/altitude.ts `isFlying`) ──
    // "+2 attack against flying creatures" (Master of Wings), "on a critical hit … against a flying target" (Skyrender),
    // "While you are flying, you gain a +2 power bonus to Reflex" (Ride the Night Wind), "while flying or hovering".
    R(new RegExp(`^against (?:a |an |any |all )?flying ${enemyNoun}\\b`), () => ({ kind: 'target.flying' })),
    R(/^(?:the target|it|that (?:enemy|creature|target)) is flying\b/, () => ({ kind: 'target.flying' })),
    R(/^flying(?: or hovering)?\b/, () => ({ kind: 'self.flying' })),
    // ── creature type ──
    R(new RegExp(`^against (?:a |an |any |all )?(${CREATURE_TYPE_RE})(?: creatures?| ${enemyNoun})?\\b`), m => ({ kind: 'target.creatureType', any: [m[1].replace(/s$/, '')] })),
    R(new RegExp(`^(?:the target|it) is (?:a |an )?(${CREATURE_TYPE_RE})(?: creature)?\\b`), m => ({ kind: 'target.creatureType', any: [m[1].replace(/s$/, '')] })),
    // ── position ──
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that (?:is|are) )?(not |non)?adjacent to you\\b`), m => ({ kind: 'range', is: m[1] ? 'nonadjacent' : 'adjacent' })),
    R(new RegExp(`^against (?:a |an |any |all )?(?:non)?adjacent ${enemyNoun}\\b`), m => ({ kind: 'range', is: /nonadjacent/.test(m[0]) ? 'nonadjacent' : 'adjacent' })),
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that (?:is|are) )?adjacent to (?:an ally|one of your allies|any of your allies|any ally|your all(?:y|ies)|an ally of yours)\\b`), () => ({ kind: 'ally.adjacentTo', who: 'target' })),
    // W8 (move.forcedSpecial): "…adjacent to ANY of your allies" (Clever Maneuver) is the same predicate the
    // corpus writes as "one of your allies"; the quantifier is the reader's, not a second rule.
    R(/^(?:the target|it) is adjacent to (?:an ally|one of your allies|any of your allies|any ally|your all(?:y|ies))\b/, () => ({ kind: 'ally.adjacentTo', who: 'target' })),
    R(/^(?:the target|it) is (not )?adjacent to you\b/, m => ({ kind: 'range', is: m[1] ? 'nonadjacent' : 'adjacent' })),
    // SC2: a bonus GRANTED to others that holds while they stand beside the granter — "your allies gain … while they
    // are adjacent to you" (Battleborn Acuity): the holder adjacent to the source, bound to an id when it lands.
    R(/^(?:they are|the ally is|that ally is|allies are|your allies are|each ally is|he or she is) adjacent to you\b/, () => ({ kind: 'self.adjacentToSource' })),
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that )?(?:you are flanking|you flank|(?:is|are) flanked)\\b|^against (?:a |an |any |all )?flanked ${enemyNoun}\\b`), () => ({ kind: 'flanking' })),
    R(/^(?:you are |you're )?flanking(?: (?:the target|it|an enemy|that enemy))?\b|^you flank(?: (?:the target|it|an enemy))?\b/, () => ({ kind: 'flanking' })),
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} within (\\d+) squares? of you\\b`), m => ({ kind: 'target.within', squares: parseInt(m[1], 10) })),
    R(new RegExp(`^against (?:a |an |any |all )?${enemyNoun} (?:that (?:is|are) )?(?:more than|farther than|at least) (\\d+) squares? (?:away|from you)\\b`), m => ({ kind: 'target.within', squares: parseInt(m[1], 10), min: true })),
    R(/^(?:the target|it) is within (\d+) squares? of you\b/, m => ({ kind: 'target.within', squares: parseInt(m[1], 10) })),
    // S7 (summon.spiritCompanion): "while adjacent to your spirit companion" (the actor), "against enemies adjacent
    // to your spirit companion" / "the target is adjacent to your spirit companion" (the target); "your spirit
    // companion is present" / "must not be present" (a requirement).
    R(new RegExp(String.raw`^(?:you are |you're |while |when )?adjacent to ${COMPANION_NOUN}\b`), () => ({ kind: 'self.adjacentToCompanion' })),
    R(new RegExp(String.raw`^against (?:a |an |any |all )?${enemyNoun} (?:that (?:is|are) )?adjacent to ${COMPANION_NOUN}\b`), () => ({ kind: 'target.adjacentToCompanion' })),
    R(new RegExp(String.raw`^(?:the target|it) is adjacent to ${COMPANION_NOUN}\b`), () => ({ kind: 'target.adjacentToCompanion' })),
    R(new RegExp(String.raw`^${COMPANION_NOUN} (?:is (not )?(?:present|conjured|summoned|active)|must (not )?be present)\b`), m => ({ kind: 'companionPresent', present: !(m[1] ?? m[2]), ...(/\bspirit\b/.test(m[0]) ? { which: 'spirit' as const } : /\bbeast\b/.test(m[0]) ? { which: 'beast' as const } : /\bfamiliar\b/.test(m[0]) ? { which: 'familiar' as const } : {}) })),
    R(/^(?:you are |you're )?adjacent to (?:an |any |one |1 )?(enemy|ally)\b/, m => ({ kind: 'self.adjacentTo', who: m[1] as 'ally' | 'enemy' })),
    // 0.8.348 (D-LEADERS — the count of allies adjacent, compared): "no allies are adjacent to you" (One Against Many,
    // Endurance in Solitude), "an ally is adjacent to you", "two or more allies are adjacent to you".
    R(/^(?:there are )?no (all(?:y|ies)|enem(?:y|ies)) (?:is |are )?adjacent to you\b/, m => ({ kind: 'self.adjacentTo', who: /^all/.test(m[1]) ? 'ally' : 'enemy', min: 0, max: 0 })),
    R(/^(?:an|one|at least one) (ally|enemy) is adjacent to you\b/, m => ({ kind: 'self.adjacentTo', who: m[1] as 'ally' | 'enemy' })),
    R(/^(?:at least )?(one|two|three|four|\d+)(?: or more)? (allies|enemies) are adjacent to you\b/, m => ({ kind: 'self.adjacentTo', who: m[2] === 'allies' ? 'ally' : 'enemy', min: SQUARE_WORDS[m[1]] ?? parseInt(m[1], 10) })),
    R(/^(?:you are |you're )?adjacent to (?:at least |two or more |2 or more )?(one|two|three|\d+)(?: or more)? (enemies|allies)\b/, m => ({ kind: 'self.adjacentTo', who: m[2] === 'allies' ? 'ally' : 'enemy', min: SQUARE_WORDS[m[1]] ?? parseInt(m[1], 10) })),
    R(/^(?:you are |you're )?adjacent to (?:the target|it)\b/, () => ({ kind: 'range', is: 'adjacent' })),
    R(/^(?:you are |you're )?not adjacent to (?:the target|it)\b/, () => ({ kind: 'range', is: 'nonadjacent' })),
    R(/^(?:an ally is |one of your allies is |at least one ally is |any ally is |an ally of yours is )?within (\d+) squares? of (?:you|an ally|one of your allies)\b|^(?:you are |you're )?within (\d+) squares? of (?:an ally|one of your allies|an allied creature)\b/, m => ({ kind: 'ally.within', squares: parseInt(m[1] ?? m[2], 10) })),
    R(/^(?:at least |two or more )?(one|two|three|\d+)(?: or more)? (?:of your )?allies (?:is|are) adjacent to (?:the target|it)\b|^(?:an|one) ally is adjacent to (?:the target|it)\b/, m => ({ kind: 'alliesAdjacentToTarget', min: m[1] ? (SQUARE_WORDS[m[1]] ?? parseInt(m[1], 10)) : 1 })),
    // S5 (attack.multiHit, Rain of Blows): "have Dexterity 15 or higher".
    R(/^(?:you |and )?(?:have|has|you have) (?:a |an )?(strength|constitution|dexterity|intelligence|wisdom|charisma)(?: score)? (?:of )?(\d+) or (?:higher|greater|more)\b/, m => ({ kind: 'self.ability', ability: ABILITY_WORDS[m[1]], min: parseInt(m[2], 10) })),
    // ── the attack ──
    R(/^(?:you are |you're )?charging\b|^you charge\b|^of (?:the|a|your) charge attack\b|^(?:on|with|during|as part of|making) (?:a |your )?charge(?: attacks?)?\b|^charge attacks?\b|^(?:with |on )?(?:a |any )?(?:melee )?attacks? (?:made )?(?:as part of|during|on) a charge\b/, () => ({ kind: 'charging' })),
    R(/^(?:on|with|for|making|using) (?:an |any |your )?opportunity attacks?\b|^opportunity attacks?\b|^(?:you make|you are making) an opportunity attack\b/, () => ({ kind: 'opportunityAttack' })),
    R(/^(?:with |on |for |using |of )?(?:a |an |any |your )?(melee|ranged) basic attacks?\b/, m => ({ kind: 'basic', which: m[1] as 'melee' | 'ranged' })),
    R(/^(?:with |on |for |using |of )?(?:a |an |any |your )?basic attacks?\b/, () => ({ kind: 'basic' })),
    // 0.8.351 (O-WEAPONS — Symbol of Divine Reach's crit: "+1d10 damage instead of +1d6 with ranged and area attacks"): two
    // attack kinds joined by "and"/"or" are either kind ("with ranged and area attacks" = an attack that is ranged or area).
    R(/^(?:with |on |for |using |of )?(?:a |an |any |your |all )?(melee|ranged|close|area)(?: (?:and|or) (melee|ranged|close|area))? (?:(weapon|implement) )?(?:attacks?|attack powers?|powers?|attack rolls?|damage rolls?)\b/, m => {
      const kind: Predicate = { kind: 'attackType', any: [...new Set([m[1], ...(m[2] ? [m[2]] : [])])] as AttackKind[] };
      return m[3] ? { kind: 'and', all: [kind, m[3] === 'weapon' ? { kind: 'keyword', any: ['weapon'] } : { kind: 'implement' }] } : kind;
    }),
    R(/^(?:with |on |for |using |of )?(?:a |an |any |your |all )?(weapon|implement) (?:attacks?|attack powers?|powers?|attack rolls?|damage rolls?)\b/, m => (m[1] === 'weapon' ? { kind: 'keyword', any: ['weapon'] } : { kind: 'implement' })),
    R(/^(?:with |on |for |using |of )?(?:a |an |any |your )?(at-will|encounter|daily)(?: attack| utility)? (?:powers?|attacks?)\b/, m => ({ kind: 'usage', any: [m[1] === 'at-will' ? 'atWill' : m[1] as 'encounter' | 'daily'] })),
    // S2b: "you use an attack power or alchemical item attack power with the acid keyword", "a power that has the fire keyword".
    R(/^(?:you use |when you use |with |on |for |using |of )?(?:a |an |any |your )?(?:[a-z]+ ){0,3}?powers? (?:or (?:[a-z]+ ){0,3}?powers? )?(?:that (?:has|have)|with|having) the ([a-z]+) keyword\b/, m => ({ kind: 'keyword', any: [m[1]] })),
    R(new RegExp(`^(?:with |on |for |using |of )?(?:a |an |any |your |all )?(${CLASS_RE})(?: (?:and|or) (?:your )?(?:(?:${CLASS_RE}) )?paragon path)?(?: attack| utility)? (?:powers?|attacks?)(?:' attack rolls)?\\b`), m => ({ kind: 'power.class', any: [m[1]] })),
    R(new RegExp(`^(?:with |on |for |using |against |from |of )?(?:a |an |any |your |all )?(${KEYWORD_RE})((?:(?:,\\s*(?:or\\s+|and\\s+)?|\\s+or\\s+|\\s+and\\s+)(?:${KEYWORD_RE}))*)(?: attack| utility)? (?:powers?|attacks?|effects?)\\b`), m => ({ kind: 'keyword', any: [m[1], ...(m[2].match(new RegExp(KEYWORD_RE, 'g')) ?? [])] })),
    R(new RegExp(`^(?:with |using |wielding |while wielding )?(?:a |any |all )?weapons? (?:in|from|of) the (${WEAPON_GROUP_RE}) group\\b`), m => ({ kind: 'weaponGroup', any: [groupOf(m[1])] })),
    R(/^(?:against|vs\.?|versus) (ac|fortitude|reflex|will)\b/, m => {
      const d = m[1].toLowerCase();
      return { kind: 'vsDefense', any: [d === 'fortitude' ? 'fort' : d === 'reflex' ? 'ref' : d === 'will' ? 'will' : 'ac'] };
    }),
    R(/^(?:with |on |using )?(?:attacks?|powers?) (?:that target|against|vs\.?|versus) (ac|fortitude|reflex|will)\b|^(?:with |on )?(fortitude|reflex|will|ac) attacks?\b/, m => {
      const d = (m[1] ?? m[2]).toLowerCase();
      return { kind: 'vsDefense', any: [d === 'fortitude' ? 'fort' : d === 'reflex' ? 'ref' : d === 'will' ? 'will' : 'ac'] };
    }),
    // ── the wield ──
    // 0.8.351 (O-WEAPONS): "a one-handed versatile weapon in two hands" (Scrappy) and "a (melee) weapon in two hands"
    // (Devastating Strike, Howling Strike, Recuperating Strike) are the GRIP — a versatile weapon held in both hands counts
    // (`inTwoHands`); "a two-handed weapon" is the weapon's own category (`twoHanded`), as before.
    R(/^(?:you are |you're )?(?:wielding |holding )?(?:a |an |your )?(?:one-handed )?versatile weapon (?:in|with) (?:two|both) hands\b/, () => ({ kind: 'self.wielding', what: 'versatileTwoHands' })),
    R(/^(?:you are |you're )?(?:wielding |holding )?(?:a |your )?(melee )?weapon (?:in|with) (?:two|both) hands\b|^(?:in|with) (?:two|both) hands\b/, m => (m[1]
      ? { kind: 'and', all: [{ kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'attackType', any: ['melee'] }] }, { kind: 'self.wielding', what: 'inTwoHands' }] }
      : { kind: 'self.wielding', what: 'inTwoHands' })),
    R(/^(?:with |using |wielding |while wielding |holding |when holding )?(?:a |an |any |your )?(?:two-handed|two handed) (?:melee )?weapons?\b/, () => ({ kind: 'self.wielding', what: 'twoHanded' })),
    R(/^(?:with |using |wielding |while wielding |holding )?(?:a |an |any |your )?(?:one-handed|one handed) (?:melee )?weapons?\b|^(?:a |your )?weapon in one hand\b/, () => ({ kind: 'self.wielding', what: 'oneHanded' })),
    R(/^(?:with |using |wielding |while wielding )?(?:an |any |your )?off-hand weapons?\b|^(?:a |any |your )?weapon in your off hand\b/, () => ({ kind: 'self.wielding', what: 'offhand' })),
    R(/^(?:with |using |wielding |while wielding |armed with )?(?:two|2) (?:melee )?weapons\b|^(?:a |any )?(?:melee )?weapon in each hand\b|^(?:you are |you're )?dual[- ]wielding\b|^(?:wielding )?(?:a |any )?(?:melee )?weapon in each hand\b/, () => ({ kind: 'self.wielding', what: 'twoWeapons' })),
    R(/^(?:with |using |wielding |while using |while wielding |carrying |bearing |wearing )?(?:a |any |your )?(?:light |heavy )?shields?(?: with which you are proficient)?\b/, () => ({ kind: 'self.wielding', what: 'shield' })),
    R(/^(?:you have |with |you keep )?(?:a |one |your )?(?:hand|other hand) (?:is )?free\b|^(?:a |one )?free hand\b|^one hand is free\b/, () => ({ kind: 'self.wielding', what: 'handFree' })),
    R(/^(?:you are |you're )?unarmed\b|^with unarmed attacks?\b/, () => ({ kind: 'self.wielding', what: 'unarmed' })),
    R(new RegExp(`^(?:with |using |wielding |while wielding |holding |attacking with )?(?:a |an |any |your |two )?(?:(one|two)-handed )?(${WEAPON_GROUP_RE})(?: weapons?)?((?:(?:,\\s*(?:or\\s+|and\\s+)?|\\s+or\\s+|\\s+and\\s+)(?:a |an |any )?(?:(?:one|two)-handed )?(?:${WEAPON_GROUP_RE})(?: weapons?)?)*)\\b`), m => {
      const groups = [groupOf(m[2]), ...(m[3].match(new RegExp(WEAPON_GROUP_RE, 'g')) ?? []).map(groupOf)];
      const g: Predicate = { kind: 'weaponGroup', any: [...new Set(groups)] };
      return m[1] ? { kind: 'and', all: [g, { kind: 'self.wielding', what: m[1] === 'two' ? 'twoHanded' : 'oneHanded' }] } : g;
    }),
    R(new RegExp(`^(?:with |using |wielding |while wielding |holding |attacking with )?(?:a |an |any |your )?(${NAMED_WEAPON_RE})((?:(?:,\\s*(?:or\\s+|and\\s+)?|\\s+or\\s+|\\s+and\\s+)(?:a |an |any )?(?:${NAMED_WEAPON_RE}))*)\\b`), m => ({ kind: 'weaponName', any: [m[1], ...(m[2].match(new RegExp(NAMED_WEAPON_RE, 'g')) ?? [])] })),
    R(/^(?:with |using |wielding |while wielding )?(?:a |an |any |your )?(?:melee|ranged) weapons?\b/, m => ({ kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'attackType', any: [/melee/.test(m[0]) ? 'melee' : 'ranged'] }] })),
    R(/^(?:with |using |wielding |while wielding )?(?:a |an |any |your )?weapons?\b/, () => ({ kind: 'keyword', any: ['weapon'] })),
    R(/^(?:with |using |through |while wielding )?(?:an |any |your )?implements?\b/, () => ({ kind: 'implement' })),
    // ── the armor ──
    R(new RegExp(`^(?:you are |you're |while |when )?(not )?wearing (?:either )?(${ARMOR_WORD_RE})((?:(?:,\\s*(?:or\\s+|and\\s+)?|\\s+or\\s+|\\s+and\\s+)(?:${ARMOR_WORD_RE}))*)\\b|^in (${ARMOR_WORD_RE})((?:(?:,\\s*(?:or\\s+)?|\\s+or\\s+)(?:${ARMOR_WORD_RE}))*)\\b`), m => {
      const words = [m[2] ?? m[4], ...((m[3] ?? m[5] ?? '').match(new RegExp(ARMOR_WORD_RE, 'g')) ?? [])].map(armorOf);
      if (words.includes('any')) return m[1] ? { kind: 'self.armor', any: ['none'] } : { kind: 'not', p: { kind: 'self.armor', any: ['none'] } };
      const p: Predicate = { kind: 'self.armor', any: words as Array<'cloth' | 'leather' | 'hide' | 'chainmail' | 'scale' | 'plate' | 'light' | 'heavy' | 'none'> };
      return m[1] ? { kind: 'not', p } : p;
    }),
    R(/^(?:you are |you're )?(?:not )?(?:using|carrying|wielding|wearing) (?:a |any )?shield\b/, m => (/\bnot\b|aren't/.test(m[0]) ? { kind: 'not', p: { kind: 'self.wielding', what: 'shield' } } : { kind: 'self.wielding', what: 'shield' })),
    R(/^(?:you |you're |you are )?(?:aren't|are not|not) (?:using|carrying|wielding) (?:a |any )?(shield|two-handed weapon|off-hand weapon)\b/, m => ({ kind: 'not', p: { kind: 'self.wielding', what: m[1] === 'shield' ? 'shield' : m[1] === 'two-handed weapon' ? 'twoHanded' : 'offhand' } })),
    // ── this item ──
    R(/^(?:with |using |through |wielding )?(?:this|the) (?:weapon|implement|item|orb|staff|wand|rod|blade|sword|axe|hammer|bow|dagger|totem|symbol|focus|ki focus)\b/, () => ({ kind: 'weaponName', any: ['$this'] })),
  );
}

/**
 * A scope phrase → a Predicate over things the engine knows, or null when a
 * part of it cannot be read (the caller then makes it a `manual` toggle or a
 * note; nothing is dropped). Connectives ("and", "while", "when", "if",
 * "against", "with") join clauses; "or" inside one clause is a list.
 */
export function scopePredicate(phrase: string | null | undefined, itemName?: string | null): Predicate | null {
  let s = norm(phrase ?? '').toLowerCase().replace(/[.,;:]+$/, '').trim();
  s = s.replace(/^(?:but )?(?:only )?(?:if|when|whenever|while|as long as|so long as|provided that)\s+/, '');
  if (!s) return null;
  const parts: Predicate[] = [];
  let guard = 0;
  /** 0.8.330: the words the previous clause read, for a list of attack kinds (below). */
  let prevText = '';
  const ATTACK_NOUN = /\b(?:attacks|attack powers|powers)$/;
  while (s && guard++ < 12) {
    // 0.8.330 (Master's Blade — "a +1 bonus to attack rolls on melee basic attacks and at-will attacks with this weapon"):
    // two ATTACK noun phrases joined by "and" / "or" name the attacks the bonus reaches — either one, a union — never
    // an attack that is both (a melee basic attack AND an at-will one was the only thing the bonus reached).
    const joiner = /^(?:,\s*)?(and|or)\s+/.exec(s)?.[1] ?? null;
    // pass69 synergy GAP-2: "WHEN YOU HIT with a melee basic attack, you gain a +2 item bonus to the damage
    // roll" (Bracers of Mighty Striking) — the hit is the occasion, and what scopes the bonus is the attack
    // named after it. Without stripping the verb the whole clause fell to a `manual` leaf, so a condition the
    // engine already has (`{kind:'basic', which:'melee'}`, and `PowerDef.basic` is set on that very card) asked
    // a human to confirm it on every swing.
    s = s.replace(/^(?:,\s*)?(?:and|but|while|when|whenever|if|as long as|so long as|only|also|you are|you're|that you make|that you|you make|made|you hit|you score a hit|you hit an enemy)\s+/, '').replace(/^,\s*/, '').trim();
    if (!s) break;
    const c = scopeClause(s);
    if (!c) return null;
    const text = s.slice(0, c.len).trim();
    if (joiner && parts.length > 0 && ATTACK_NOUN.test(prevText) && ATTACK_NOUN.test(text)) {
      const prev = parts.pop()!;
      parts.push({ kind: 'or', any: [...(prev.kind === 'or' ? prev.any : [prev]), c.p] });
    } else parts.push(c.p);
    prevText = text;
    s = s.slice(c.len).replace(/^(?:\s*\(.*?\))?/, '').trim();
    // "…with a weapon from that group" / "with which you are proficient": qualifiers the sheet resolved at save.
    s = s.replace(/^(?:with which you are proficient|and you have proficiency with that weapon|and have proficiency with (?:it|that weapon)|that you are proficient with|you are proficient with)\b/, '').trim();
  }
  if (s) return null;
  if (parts.length === 0) return null;
  const withItem = (p: Predicate): Predicate => {
    if (p.kind === 'weaponName' && p.any.includes('$this')) return itemName ? { kind: 'weaponName', any: [itemName.replace(/\s*\+\d+\s*$/, '')] } : { kind: 'keyword', any: ['weapon', 'implement'] };
    if (p.kind === 'and') return { kind: 'and', all: p.all.map(withItem) };
    if (p.kind === 'or') return { kind: 'or', any: p.any.map(withItem) };
    return p;
  };
  const all = parts.map(withItem);
  return all.length === 1 ? all[0] : { kind: 'and', all };
}

// ── S2a: the standing (permanent, scoped) modifier ────────────────────────

export interface StandingModifierOpts {
  /** `Modifier.source` — the feature, feat or item name. */
  sourceLabel: string;
  /** The item this property belongs to ("with this weapon" → its name). */
  itemName?: string | null;
  /** For "+1 per tier". */
  level?: number;
  /** A scope carried from an earlier sentence ("When you are attacking with a flail, you gain the following benefits"). */
  carried?: Predicate | null;
}

export interface StandingModifiers {
  modifiers: Modifier[];
  /** The scope the grammar could not read; the modifiers carry it as a `manual` toggle. */
  manual?: string;
  /** A second "+N bonus to …" in the sentence whose object the engine has no slot for (the caller notes it). */
  residue?: string;
  /** 0.8.330: an object the reader READ but that no roll in the engine takes — "Charisma ability checks" (the delve rolls
   *  no ability check). In the card's words; the caller reports it, and the residual policy accounts the ones with no
   *  play effect (`none.abilityCheck`). The builder's stamp never carries it either. */
  unslotted?: string;
}

const OBJECT_SKILL = new RegExp(String.raw`^(?:your |all |any )?(${SKILL_ALT})(?: skill)?(?: checks?)?\b`, 'i');
const DEFENSE_WORD: Record<string, DefenseKey> = { ac: 'ac', 'armor class': 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };

/**
 * 0.8.330 (Ioun Stone of Allure — five seatings noted "+4 item bonus to Charisma-based skill checks and Charisma ability
 * checks"): the skills each ability keys (PH p.179's table), for "Charisma-based skill checks" and a list of them
 * ("Intelligence-, Wisdom-, and Charisma-based skill checks"). One skill object per skill, so the delve's skill rolls
 * (hide, jump, escape, first aid, a card's own Bluff or Intimidate check) read the bonus the way a named skill's does.
 */
const SKILLS_BY_ABILITY: Record<AbilityKey, string[]> = {
  str: ['Athletics'], con: ['Endurance'], dex: ['Acrobatics', 'Stealth', 'Thievery'], int: ['Arcana', 'History', 'Religion'],
  wis: ['Dungeoneering', 'Heal', 'Insight', 'Nature', 'Perception'], cha: ['Bluff', 'Diplomacy', 'Intimidate', 'Streetwise'],
};
const ABILITY_LIST = String.raw`((?:(?:${ABILITY_ALT})-?(?:\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+)?)+)`;
/** "(but not Wisdom attacks)" — the card's own reminder that an ability's checks are not its attack rolls. */
const NOT_ATTACKS_TAIL = String.raw`(?:\s*\(\s*but not [a-z]+(?:-based)? attacks\s*\))?`;
const OBJECT_ABILITY_SKILLS = new RegExp(String.raw`^${ABILITY_LIST}-?based skill checks?\b${NOT_ATTACKS_TAIL}`, 'i');
/** "Charisma ability checks", "Strength ability checks (but not Strength attacks)". The delve rolls no ability check —
 *  its checks are skill checks and initiative — so the object carries no modifier: it is residue the caller reports,
 *  and the residual policy (`none.abilityCheck`) accounts the Constitution, Intelligence, Wisdom and Charisma ones. */
const OBJECT_ABILITY_CHECKS = new RegExp(String.raw`^${ABILITY_LIST}\s*ability checks?\b${NOT_ATTACKS_TAIL}`, 'i');
const abilitiesIn = (list: string): AbilityKey[] => [...new Set((list.toLowerCase().match(new RegExp(ABILITY_ALT, 'g')) ?? []).map(w => ABILITY_WORDS[w]))];

/** Everything after the "+N bonus to" — one or more objects, then the scope. `residue`: objects read but with no slot
 *  (ability checks), in the card's words. */
function standingObjects(rest: string): { objects: Array<{ applies: Modifier['applies']; skill?: string; defenses?: DefenseKey[]; predicate?: Predicate; keyword?: string }>; scope: string; residue?: string[] } | null {
  const objects: Array<{ applies: Modifier['applies']; skill?: string; defenses?: DefenseKey[]; predicate?: Predicate; keyword?: string }> = [];
  const residue: string[] = [];
  let lastAbilities: AbilityKey[] = [];
  let s = rest.trim();
  let guard = 0;
  while (s && guard++ < 8) {
    s = s.trim().replace(/^(?:,\s*)?(?:and|or)\s+(?=\S)/, '').replace(/^(?:,\s*)/, '').replace(/^(?:your |his or her |its |the |all |any |each )/, '').trim();
    let m: RegExpExecArray | null;
    // 0.8.330: "Charisma-based skill checks" (the skills that ability keys) and "Charisma ability checks" (no slot); a
    // bare "and ability checks" after the skills ("Charisma-based skill checks and ability checks" — Ring of Influence,
    // Many Perspectives) names the same abilities' checks.
    if ((m = OBJECT_ABILITY_SKILLS.exec(s))) {
      lastAbilities = abilitiesIn(m[1]);
      for (const a of lastAbilities) for (const skill of SKILLS_BY_ABILITY[a]) objects.push({ applies: 'skill', skill });
      s = s.slice(m[0].length); continue;
    }
    if ((m = OBJECT_ABILITY_CHECKS.exec(s))) {
      residue.push(m[0].replace(/\s+/g, ' ').trim());
      s = s.slice(m[0].length); continue;
    }
    if (lastAbilities.length && (m = new RegExp(String.raw`^ability checks?\b${NOT_ATTACKS_TAIL}`, 'i').exec(s))) {
      const words = lastAbilities.map(a => Object.keys(ABILITY_WORDS).find(w => ABILITY_WORDS[w] === a)!).map(w => w.charAt(0).toUpperCase() + w.slice(1));
      residue.push(`${words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]} ability checks`);
      s = s.slice(m[0].length); continue;
    }
    if ((m = /^(?:all )?defenses\b/i.exec(s))) { objects.push({ applies: 'defense' }); s = s.slice(m[0].length); continue; }
    if ((m = /^(ac|armor class|fortitude|reflex|will)(?: defense class bonus| defenses?)?\b/i.exec(s))) {
      const key = DEFENSE_WORD[m[1].toLowerCase()];
      const last = objects[objects.length - 1];
      if (last && last.applies === 'defense' && last.defenses) last.defenses.push(key);
      else objects.push({ applies: 'defense', defenses: [key] });
      s = s.slice(m[0].length); continue;
    }
    if ((m = OBJECT_SKILL.exec(s))) {
      const proper = SKILLS.find(x => x.toLowerCase() === m![1].toLowerCase())!;
      objects.push({ applies: 'skill', skill: proper }); s = s.slice(m[0].length); continue;
    }
    if ((m = /^(?:all )?(?:skill checks?|checks)\b/i.exec(s))) { objects.push({ applies: 'skill' }); s = s.slice(m[0].length); continue; }
    if ((m = /^(trained|untrained) skill checks?\b/i.exec(s))) { objects.push({ applies: 'skill', predicate: { kind: 'manual', label: `${m[1].toLowerCase()} skill checks` } }); s = s.slice(m[0].length); continue; }
    // GRIND w1: "a +2 item bonus to ANY MONSTER KNOWLEDGE SKILL CHECK" (Mnemonic Staff) — the check is one of four
    // skills chosen by the monster's origin, so the bonus is a skill bonus the seat toggles, not a named skill.
    if ((m = /^monster knowledge (?:skill )?checks?\b/i.exec(s))) { objects.push({ applies: 'skill', predicate: { kind: 'manual', label: 'monster knowledge checks' } }); s = s.slice(m[0].length); continue; }
    if ((m = /^(?:death saving throws?|death saves?)\b/i.exec(s))) { objects.push({ applies: 'save', keyword: 'death' }); s = s.slice(m[0].length); continue; }
    if ((m = /^(?:all )?(?:saving throws?|saves)\b/i.exec(s))) {
      const obj: { applies: Modifier['applies']; keyword?: string } = { applies: 'save' };
      // "saving throws against charm effects" / "…against ongoing damage" / "…against being dazed" — a keyword scope
      // the engine's save roll matches against the effect's keywords and its condition kind.
      const VERBS = 'immobilize|restrain|slow|daze|stun|dominate|blind|weaken|petrify|deafen';
      // 0.8.331 (owed item 6 — the elementalist feats: "saving throws against Acid ongoing damage"; "against ongoing fire
      // damage"): ongoing damage OF A TYPE is both keywords the save carries (the condition's kind and its damage type).
      const typedOngoing = new RegExp(String.raw`^\s+(?:made )?against (?:(${DAMAGE_TYPE_WORDS.join('|')}) )?ongoing (?:(${DAMAGE_TYPE_WORDS.join('|')}) )?damage\b`, 'i').exec(s.slice(m[0].length));
      if (typedOngoing && (typedOngoing[1] || typedOngoing[2])) {
        objects.push({ applies: 'save', predicate: { kind: 'and', all: [{ kind: 'keyword', any: ['ongoing'] }, { kind: 'keyword', any: [(typedOngoing[1] ?? typedOngoing[2]).toLowerCase()] }] } });
        s = s.slice(m[0].length + typedOngoing[0].length); continue;
      }
      const ag = new RegExp(String.raw`^\s+(?:made )?(?:against|vs\.?|to end) (?:being |the |an? |any )?(?:effects that (?:would )?(?:(?:make|render|leave) you )?)?((?:${KEYWORD_RE}|ongoing|${CONDITION_ALT}|dazing|stunning|dominating|blinding|immobilizing|slowing|weakening|restraining|petrifying|${VERBS})(?:(?:,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+)(?:being |the )?(?:${KEYWORD_RE}|ongoing|${CONDITION_ALT}|dazing|stunning|dominating|blinding|immobilizing|slowing|weakening|restraining|petrifying|${VERBS}))*)(?: you)?(?: (?:damage|effects?|conditions?|powers?|attacks?))?(?: that includes? [a-z ]+damage)?`, 'i').exec(s.slice(m[0].length));
      if (ag) {
        const VERB_COND: Record<string, string> = { immobilize: 'immobilized', restrain: 'restrained', slow: 'slowed', daze: 'dazed', stun: 'stunned', dominate: 'dominated', blind: 'blinded', weaken: 'weakened', petrify: 'petrified', deafen: 'deafened' };
        const words = (ag[1].toLowerCase().match(/[a-z]+/g) ?? []).filter(w => w !== 'or' && w !== 'and' && w !== 'being' && w !== 'the' && w !== 'you');
        // 0.8.331 (owed item 6 — Elemental Nature: "against ongoing damage AND dazing or stunning effects"; Focused Mind:
        // "against dazing effects AND stunning effects"): a second scope after the first's noun is another kind of effect
        // the bonus answers (either one), not a condition on the first; it had been left over as a hand switch.
        let tail = s.slice(m[0].length + ag[0].length);
        for (;;) {
          const j = /^\s*,?\s+(?:and|or)\s+(?!(?:to\s+)?(?:saving|speed|initiative|attack|damage rolls|AC\b|Fortitude|Reflex|Will|all defenses|defenses))/i.exec(tail);
          if (!j) break;
          const re = new RegExp(String.raw`^\s+(?:made )?(?:against|vs\.?|to end) (?:being |the |an? |any )?(?:effects that (?:would )?(?:(?:make|render|leave) you )?)?((?:${KEYWORD_RE}|ongoing|${CONDITION_ALT}|dazing|stunning|dominating|blinding|immobilizing|slowing|weakening|restraining|petrifying|${VERBS})(?:(?:,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+)(?:being |the )?(?:${KEYWORD_RE}|ongoing|${CONDITION_ALT}|dazing|stunning|dominating|blinding|immobilizing|slowing|weakening|restraining|petrifying|${VERBS}))*)(?: you)?(?: (?:damage|effects?|conditions?))`, 'i');
          const probe = ` against ${tail.slice(j[0].length).replace(/^against\s+/i, '')}`;
          const more = re.exec(probe);
          if (!more) break;
          words.push(...(more[1].toLowerCase().match(/[a-z]+/g) ?? []).filter(w => w !== 'or' && w !== 'and' && w !== 'being' && w !== 'the' && w !== 'you'));
          const consumedFromTail = j[0].length + (tail.slice(j[0].length).match(/^against\s+/i)?.[0].length ?? 0) + more[0].length - ' against '.length;
          tail = tail.slice(consumedFromTail);
        }
        obj.keyword = [...new Set(words.map(w => GERUND_CONDITIONS[w] ?? VERB_COND[w] ?? w))].join('|');
        s = tail; objects.push(obj); continue;
      }
      objects.push(obj); s = s.slice(m[0].length); continue;
    }
    // S5 (move.noProvoke / attack.basicAttackWrap): "+1 bonus to opportunity attack rolls", "+2 bonus to charge attack rolls".
    // 0.8.330 (Strikebacks — four seatings noted "Gain a +1 item bonus to opportunity attacks"; Lightning Reflex Gloves,
    // Armblade): the same bonus with the object said as the attacks themselves. The item's own rule node carries it as
    // a situational "(to opportunity attacks)" statadd, which the builder's stamp never counts, so it is the engine's.
    if ((m = /^opportunity attack(?: rolls?|s)\b/i.exec(s))) { objects.push({ applies: 'attack', predicate: { kind: 'opportunityAttack' } }); s = s.slice(m[0].length); continue; }
    // 0.8.330 (Eagle Eye Goggles — three seatings noted "Gain a +1 item bonus to ranged basic attack rolls"): a bonus
    // scoped to basic attacks, melee or ranged. The goggles' rule node ("ranged basic:attack") is a rider the builder
    // stamps, so on a seated hero the sentence is the stamp's (`builderOwns` reads the `basic` scope as rider-shaped).
    // Plural only: "your melee basic attack roll" is ONE roll an event grants (Empowered Aegis's "When you use your aegis
    // of assault …"), which the trigger grammar answers.
    if ((m = /^(?:(melee|ranged) )?basic attack(?: rolls|s)\b/i.exec(s))) {
      const which = m[1]?.toLowerCase() as 'melee' | 'ranged' | undefined;
      objects.push({ applies: 'attack', predicate: which ? { kind: 'basic', which } : { kind: 'basic' } });
      s = s.slice(m[0].length); continue;
    }
    if ((m = /^charge attack rolls?\b/i.exec(s))) { objects.push({ applies: 'attack', predicate: { kind: 'charging' } }); s = s.slice(m[0].length); continue; }
    if ((m = /^speed\b/i.exec(s))) { objects.push({ applies: 'speed' }); s = s.slice(m[0].length); continue; }
    if ((m = /^initiative(?: checks?)?\b/i.exec(s))) { objects.push({ applies: 'initiative' }); s = s.slice(m[0].length); continue; }
    if ((m = new RegExp(String.raw`^(?:the )?((?:(?:melee|ranged|close|area|weapon|implement|${DAMAGE_TYPE_WORDS.join('|')}) )*)(attack|damage) rolls?(?: and ((?:(?:melee|ranged|close|area|weapon|implement|${DAMAGE_TYPE_WORDS.join('|')}) )*)(attack|damage) rolls?)?(?: (?:of|with|for) (?:your |any |all )?((?:(?:melee|ranged|close|area|weapon|implement|basic|at-will|encounter|daily|paragon path|and|or|your|${CLASS_RE}|${KEYWORD_RE}) )*)(?:attack powers?|attacks?|powers?))?\b`, 'i').exec(s))) {
      const kindPred = (w: string | undefined): Predicate | undefined => {
        const words = (w ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
        const parts: Predicate[] = words.map(k => (k === 'weapon' ? { kind: 'keyword', any: ['weapon'] } : k === 'implement' ? { kind: 'implement' } : DAMAGE_TYPES.has(k) ? { kind: 'keyword', any: [k] } : { kind: 'attackType', any: [k as AttackKind] }));
        return parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
      };
      const tail = (m[5] ?? '').trim();
      const tailPred = tail ? scopePredicate(`with ${tail} attacks`) ?? { kind: 'manual' as const, label: `with ${tail} attacks` } : undefined;
      const join = (...ps: Array<Predicate | undefined>): Predicate | undefined => { const xs = ps.filter((p): p is Predicate => !!p); return xs.length === 0 ? undefined : xs.length === 1 ? xs[0] : { kind: 'and', all: xs }; };
      objects.push({ applies: m[2].toLowerCase() as 'attack' | 'damage', predicate: join(kindPred(m[1]), tailPred) });
      if (m[4]) objects.push({ applies: m[4].toLowerCase() as 'attack' | 'damage', predicate: join(kindPred(m[3]), tailPred) });
      s = s.slice(m[0].length); continue;
    }
    if ((m = /^damage\b(?! (?:die|dice))/i.exec(s))) { objects.push({ applies: 'damage' }); s = s.slice(m[0].length); continue; }
    if ((m = /^(?:melee |ranged |weapon |implement )?attacks\b/i.exec(s))) {
      const w = /^(melee|ranged|weapon|implement)/i.exec(m[0])?.[1]?.toLowerCase();
      objects.push({ applies: 'attack', predicate: w === 'weapon' ? { kind: 'keyword', any: ['weapon'] } : w === 'implement' ? { kind: 'implement' } : w ? { kind: 'attackType', any: [w as AttackKind] } : undefined });
      s = s.slice(m[0].length); continue;
    }
    break;
  }
  if (objects.length === 0 && residue.length === 0) return null;
  return { objects, scope: s.trim(), ...(residue.length ? { residue } : {}) };
}

const STANDING_CLOCK = /\buntil\b|\bfor the rest of\b|\bthis turn\b|\bnext turn\b|\bthis encounter\b|\bthe encounter\b|\bfor \d+ (?:minutes?|hours?|rounds?|days?)\b|\bfor 1 (?:minute|hour|round|day)\b|\bduring (?:this|your|the next|the first)\b|\bonce per\b/i;
const STANDING_NOT = /\b(?:can|may|could) (?:also )?spend\b|\bpower points?\b|\baction point\b|\bnext (?:attack|damage|skill|saving|check|d20|roll|melee|ranged)\b|\bcumulative\b|\bincreases? by\b|\bdecreases? by\b|\binstead of\b|\brather than\b|\bequal to\b|\bmaximum of\b|\bfor each\b|\bper (?:ally|enemy|square|charge|creature)\b|\btriggering\b|\bthat (?:attack|check|roll|saving throw)\b|\bthe (?:attack|check|roll)\b|\bnext time\b|\bfirst time\b|\bthe same\b/i;

/**
 * "You gain a +2 power bonus to damage rolls with melee attacks" → standing
 * `Modifier`s with a predicate and no clock (2,846 elements in the baseline:
 * the feature-level bonus). The sentence may open with a scope ("While
 * wearing heavy armor, you gain…"); the scope may follow the object ("…to AC
 * while you are bloodied"); the object may be a list ("Fortitude, Reflex,
 * and Will"). A scope the grammar cannot read becomes a `manual` toggle
 * labelled with its text (the seat's control), never a dropped rule. Null
 * when the sentence is not a standing bonus (a clock, a spend, a subject
 * other than the owner).
 */
/** Update 2 (C5): "you have combat advantage against an enemy" as the scope of a defense bonus (see the read below). */
const ADVANTAGE_OVER_HEAD = /^you have combat advantage against (?:an?|the|that|any) (?:enemy|creature|target|attacker)$/i;

export function parseStandingModifier(sentence: string | null | undefined, opts: StandingModifierOpts): StandingModifiers | null {
  // 0.8.331 review (fix-grammar-1003 #10 — Coif of Focus: "against effects that make you dazed and/or stunned"): "and/or"
  // joins a list the way "or" does (either, or both); the object splitter had cut at its "and".
  let s = joinDefenseList(norm(sentence ?? '').replace(/[.;]+$/, '').replace(/\s+and\s*\/\s*or\s+/gi, ' or ').trim());
  if (!s) return null;
  // S6: on a feature "while raging" / "while you are in beast form" is a standing SCOPE (the S6 stance predicate),
  // not the stance clock a power's rider rides.
  const unclocked = s.replace(/\bwhile (?:you are |you're |you remain )?(?:in (?:this|that|the|your|beast|a) (?:[a-z' -]+? )?(?:stance|rage|aspect|form)|raging|in beast form)\b/gi, ' ');
  // 0.8.330 (Rhythm Blade — two seatings noted "your shield bonus to AC and Reflex increases by 1 (standing scope, no
  // trigger: While you wield this weapon in your off hand)"): a typed DEFENSE bonus raised by a number. The raise stacks
  // with the bonus it raises, so it is an untyped +N to those defenses (the builder's own rule node reads it the same
  // way: +1 AC, +1 Reflex). Defenses only — "your power bonus to damage increases by 2" names some other feature's
  // bonus, whose scope is that feature's, and stays where it was.
  {
    const raise = /^your\s+(?:power|feat|item|racial|shield|armor|enhancement|proficiency)\s+bonus\s+to\s+((?:ac|armor class|fortitude|reflex|will|all defenses)(?:(?:\s*,\s*|\s+and\s+|\s*,\s*and\s+)(?:ac|armor class|fortitude|reflex|will))*)(?:\s+defenses?)?\s+(?:increases?|improves?)\s+by\s+(\d+)$/i.exec(s);
    if (raise && !DURATION_RE.test(unclocked) && !STANDING_CLOCK.test(s)) s = `you gain a +${raise[2]} bonus to ${raise[1]}`;
  }
  if (DURATION_RE.test(unclocked) || STANDING_CLOCK.test(s) || STANDING_NOT.test(s)) return null;
  s = s.replace(/^(?:benefit|effect|property|special):\s*/i, '').replace(/^\*\s*/, '').replace(/^[-•]\s*/, '');
  // SC2: "A staff of defense GRANTS YOU a +1 bonus to AC" (Staff of Defense), "This field PROVIDES a +1 bonus to AC, or a
  // +3 bonus if …" (Swordmage Warding) — the feature named as the subject of its own bonus is "you gain".
  s = s.replace(/^(?:a|an|the|this|your|its)\s+[a-z' -]{2,40}?\s+(?:grants?|gives?|provides?)\s+(?:you\s+)?(?:with\s+)?(?=(?:a|an)\s+[+-]?\d)/i, 'you gain ');

  // A leading scope: "While wearing heavy armor, you gain…" / "When you are attacking with a flail, you gain…".
  let head: string | null = null;
  // SC2: "In addition, while wielding a heavy blade, you gain a +2 bonus to all defenses against opportunity attacks"
  // (Heavy Blade Expertise) — the joiner comes off before the leading scope is read.
  s = s.replace(/^(?:in addition,?\s+|also,?\s+|additionally,?\s+|furthermore,?\s+)/i, '');
  const hm = /^(?:(?:while|when|whenever|if|as long as|so long as)\s+(.+?)),\s+(?:you\s+)?(?:also\s+|instead\s+|still\s+)?(?=(?:gain|have|get|receive|take|suffer)s?\b)/i.exec(s);
  if (hm) { head = hm[1]; s = s.slice(hm[0].length); }
  s = s.replace(/^(?:in addition,?\s+|also,?\s+|additionally,?\s+|furthermore,?\s+)/i, '');

  let m = /^(?:you\s+)?(?:also\s+|instead\s+|now\s+|still\s+)?(gain|gains|have|has|get|gets|receive|receives|take|takes|suffer|suffers)\s+(?:proficiency(?:\s+with\s+[a-z ]+?)?\s+and\s+)?(?:a\s+|an\s+)?(?:additional\s+|extra\s+)?([+-]?\d+)(\s+per\s+tier)?\s+((?:[a-z]+\s+)?)(bonus|penalty)\s+(?:to|on|with)\s+(.+)$/i.exec(s);
  if (!m) {
    // "Your power bonus to Dungeoneering checks increases to +4": a typed bonus the stacking rule reads as the
    // highest of its type (an untyped one would stack with the feature it improves, so it stays as printed).
    const up = /^your\s+(power|feat|item|racial|shield|armor|enhancement|proficiency)\s+(bonus|penalty)\s+to\s+(.+?)\s+(?:increases?|improves?)\s+to\s+([+-]?\d+)$/i.exec(s);
    if (!up) return null;
    m = ['', 'gain', up[4], '', `${up[1]} `, up[2], up[3]] as unknown as RegExpExecArray;
  }
  const perTier = !!m[3];
  const tier = perTier ? Math.max(1, Math.min(3, Math.ceil((opts.level ?? 1) / 10))) : 1;
  const raw = Math.abs(parseInt(m[2], 10)) * tier;
  const bonusWord = m[4].trim().toLowerCase();
  const type: ModifierType = BONUS_TYPES.has(bonusWord) ? bonusWord as ModifierType : 'untyped';
  const sign = /^penalt/i.test(m[5]) || /^(?:take|takes|suffer|suffers)$/i.test(m[1]) && /^penalt/i.test(m[5]) ? -1 : /^penalt/i.test(m[5]) ? -1 : 1;
  const value = sign * raw;

  // "…a +2 bonus to damage and a +2 bonus to bull rush attempts": each "+N bonus to" is its own segment.
  const segments: Array<{ value: number; type: ModifierType; text: string }> = [{ value, type, text: m[6] }];
  {
    const SEG = /,?\s+(?:and\s+)?(?:(?:you\s+)?(?:also\s+)?(?:gain|gains|have|has|get|receive|take|takes)\s+)?(?:a\s+|an\s+)?([+-]?\d+)\s+((?:[a-z]+\s+)?)(bonus|penalty)\s+(?:to|on|with)\s+/gi;
    const first = segments[0].text;
    const cuts = [...first.matchAll(SEG)];
    if (cuts.length > 0) {
      segments[0].text = first.slice(0, cuts[0].index);
      cuts.forEach((c, i) => {
        const w = c[2].trim().toLowerCase();
        segments.push({
          value: (/^penalt/i.test(c[3]) ? -1 : 1) * Math.abs(parseInt(c[1], 10)),
          type: BONUS_TYPES.has(w) ? w as ModifierType : 'untyped',
          text: first.slice((c.index ?? 0) + c[0].length, i + 1 < cuts.length ? cuts[i + 1].index : undefined),
        });
      });
    }
  }

  const headPred = head ? scopePredicate(head, opts.itemName) : null;
  const modifiers: Modifier[] = [];
  const manuals: string[] = [];
  const residue: string[] = [];
  const unslotted: string[] = [];
  const parsedSegments = segments.map(seg => ({ seg, parsed: standingObjects(seg.text) }));
  /**
   * 0.8.305 (a user's druid, tracker nB5bLpMSgaiqnEA2u7DE): A TRAILING SCOPE AFTER A LIST OF BONUSES GOVERNS
   * THE WHOLE LIST. "While you are in beast form, you gain a +1 bonus to attack rolls and a +2 bonus to damage
   * rolls with charge attacks" (Enraged Boar Form) is cut into one segment per "+N bonus to", and the scope that
   * closes the sentence sat on the LAST segment alone — the attack bonus lost "with charge attacks" and the feat
   * added +1 to every attack the druid made in beast form. The closing scope is shared with the segments before
   * it only when NONE of them carried a scope of its own, so "a +2 bonus to AC while bloodied and a +2 bonus to
   * Reflex against opportunity attacks" is untouched.
   */
  const lastScope = parsedSegments[parsedSegments.length - 1]?.parsed?.scope.trim() ?? '';
  const sharedScope = parsedSegments.length > 1 && !!lastScope
    && parsedSegments.slice(0, -1).every(x => !!x.parsed && !x.parsed.scope.trim())
    ? lastScope : null;
  for (const { seg, parsed } of parsedSegments) {
    if (!parsed) { residue.push(seg.text.trim()); continue; }
    // 0.8.330: an object read with no slot (ability checks) is reported in the card's words, beside what did compile.
    if (parsed.residue) unslotted.push(...parsed.residue);
    // Scope: the head, the trailing phrase, the carried one.
    const preds: Predicate[] = [];
    let manual: string | undefined;
    if (head) { if (headPred) preds.push(headPred); else manual = head; }
    const scopeText = (sharedScope && lendsSharedScope(parsed.objects, sharedScope) ? sharedScope : parsed.scope).replace(/^(?:,\s*)?/, '').trim();
    // S3 (condition.defenseVsType): a standing bonus whose whole scope is the kind of attack it answers
    // ("a +2 racial bonus to AC against opportunity attacks" — Nimble Reaction, Astral Majesty, Small
    // Targets) rides an `AttackFilter` the engine evaluates, instead of becoming a seat's toggle.
    let against: AttackFilter | undefined;
    let advantageRead = false;
    if (scopeText) {
      const af = attackFilterAt(scopeText);
      if (af && af.len >= scopeText.length) against = af.filter;
    }
    // Update 2 (C5 — Defensive Advantage, PHB p.203: "When you have combat advantage against an enemy, you gain a +2
    // bonus to AC against that enemy's attacks"): on a DEFENSE bonus the two halves name the two creatures of one
    // exchange — the defender has combat advantage against its attacker — and the engine can judge that
    // (`self.advantageOver`). It had compiled to a hand switch joined to a scope ("that enemy") nothing resolved, so
    // the bonus was never added, switched on or not.
    if (head && !headPred && manual === head && ADVANTAGE_OVER_HEAD.test(head.trim()) && against && against.from === 'target' && Object.keys(against).length === 1
      && parsed.objects.length > 0 && parsed.objects.every(o => o.applies === 'defense')) {
      preds.push({ kind: 'self.advantageOver' });
      manual = undefined;
      against = undefined;
      advantageRead = true;
    }
    if (scopeText && !against && !advantageRead) {
      // 0.8.331 (owed item 6): a SAVING THROW's scope names the effect saved against — "against ongoing damage", "against
      // fire damage", "against poison", "against effects that make you dazed or stunned" — which the save's keywords carry
      // (the condition's kind, its damage types, the power's keywords). It had been a hand switch nobody was offered.
      const p = scopePredicate(scopeText, opts.itemName) ?? (parsed.objects.length > 0 && parsed.objects.every(o => o.applies === 'save' && !o.keyword && !o.predicate) ? saveScopePredicate(scopeText) : null);
      if (p) preds.push(p);
      else manual = manual ? `${manual}; ${scopeText}` : scopeText;
    }
    if (opts.carried) preds.push(opts.carried);
    if (manual) { preds.push({ kind: 'manual', label: manual }); manuals.push(manual); }
    const scope: Predicate | null = preds.length === 0 ? null : preds.length === 1 ? preds[0] : { kind: 'and', all: preds };
    for (const o of parsed.objects) {
      const parts = [o.predicate, scope].filter((p): p is Predicate => !!p);
      if (o.keyword) parts.push({ kind: 'keyword', any: o.keyword.split('|') });
      const predicate: Predicate = parts.length === 0 ? { kind: 'always' } : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
      modifiers.push({
        source: opts.sourceLabel, applies: o.applies, type: seg.type, value: seg.value, predicate,
        ...(o.skill ? { skill: o.skill } : {}),
        ...(o.defenses ? { defenses: o.defenses } : {}),
        ...(against ? { against } : {}),
      });
    }
  }
  if (modifiers.length === 0) return null;
  return { modifiers, ...(manuals.length ? { manual: manuals.join('; ') } : {}), ...(residue.length ? { residue: residue.join('; ') } : {}), ...(unslotted.length ? { unslotted: unslotted.join('; ') } : {}) };
}

/** "…, you gain the following (two) benefits." — a scope that carries into the sentences after it. */
export function carriedScopeFrom(sentence: string | null | undefined): { scope: string; predicate: Predicate | null; count: number | null } | null {
  const s = norm(sentence ?? '').replace(/[.:;]+$/, '').trim();
  const m = /^(?:while|when|whenever|if)\s+(.+?),\s+you\s+(?:gain|have|receive)\s+the\s+following\s+(?:(two|three|four) )?benefits?$/i.exec(s);
  if (!m) return null;
  const count = m[2] ? ({ two: 2, three: 3, four: 4 } as Record<string, number>)[m[2].toLowerCase()] : null;
  return { scope: m[1], predicate: scopePredicate(m[1]), count };
}

// ── S2a: level-scaling spellings ──────────────────────────────────────────

const SCALE_VALUE = String.raw`(?:(?:a\s+)?(?:resist(?:ance)?\s+)?(?:[+-]?\s*\d+\s*\[\s*W\s*\]|[+-]?\s*\d+d\d+|[+-]?\s*\d+)(?:\s*\+\s*your\s+[A-Za-z]+\s+modifier)?(?:\s+(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder))?(?:\s+bonus)?)`;
// 0.8.330 (Assassin's Strike (Hybrid): "The extra damage increases to 2d10 at 11th level and 3d10 at 21st."): a later tier
// may drop the word "level" the first tier printed — the ordinal after "at" is the level all the same.
const SCALE_TIER = String.raw`(?:\s*(?:,|and|then|;)?\s*(?:and\s+|then\s+)?(?:to\s+|by\s+)?(${SCALE_VALUE})(?:\s+(?:extra\s+|additional\s+)?(?:[a-z]+\s+)?(?:damage|hit points|points|squares?))?\s+at\s+(\d+)(?:st|nd|rd|th)(?:\s+level)?)`;
/**
 * pass69 finding 2: the prepositional qualifier a tail's subject may carry before its verb — "The bonus TO WILL
 * increases to +2 at 11th level" (Frozen Soul), "The cold resistance…", "The damage OF THE ATTACK increases…".
 * Without it the subject had to be the bare noun and a qualified tail matched nothing at all: on Frozen Soul the
 * Will tail was never found, so a level 21 seat read the printed "+1 feat bonus to Will" and the un-applied
 * sentence stayed in the text. `from this stance/power/feat/…` was the one qualifier spelled out before.
 */
const SCALE_QUALIFIER = String.raw`(?:\s+(?:to|from|for|against|on|with|of|in)\s+(?:this\s+)?[A-Za-z' ]{2,30}?)?`;
/** "This bonus increases to +2 at 11th level and +3 at 21st level." (any subject, any number of tiers). */
// 0.8.351 (O-OPS-B, Safari 16.0–16.3): the three scale sentences start at the text's start or after a stop (or, for the
// first, after ", (and)") — those were lookbehinds `(?:^|(?<=[.;:]\s)|(?<=,\s(?:and\s)?))`; they are tests now.
const SCALE_START = either(atStart, behind(/[.;:]\s$/i, 2));
const SCALE_START_OR_COMMA = either(atStart, behind(/[.;:]\s$/i, 2), behind(/,\s(?:and\s)?$/i, 6));
const SCALE_SENTENCE = guarded(new RegExp(
  String.raw`(?:(?:This|The|These|Both of these|Each of these|Your|Its|All of these)\s+[a-z' ]{0,40}?(?:bonus|bonuses|damage|resistance|resistances|penalty|penalties|hit points|value|number|amount|dice|die|reach|speed|distance|threshold)${SCALE_QUALIFIER}|It|They|This|Which)\s+(?:also\s+)?(?:increases?|improves?|rises?|becomes?|grows?)\s+(?:to|by)\s+(${SCALE_VALUE})(?:\s+(?:extra\s+|additional\s+)?(?:[a-z]+\s+)?(?:damage|hit points|points|squares?))?\s+at\s+(\d+)(?:st|nd|rd|th)\s+level((?:${SCALE_TIER})*)\s*[.;]?`,
  'gi'), SCALE_START_OR_COMMA);
/** "Increase this bonus to +3 at 15th level and +4 at 25th level." */
const SCALE_INCREASE = guarded(new RegExp(
  String.raw`(?:Increase|Improve)\s+(?:this|the|these|your|its)\s+[a-z' ]{0,40}?(?:bonus|bonuses|damage|resistance|penalty|hit points|value|number|amount|dice|die)${SCALE_QUALIFIER}\s+(?:to|by)\s+(${SCALE_VALUE})(?:\s+(?:extra\s+|additional\s+)?(?:[a-z]+\s+)?(?:damage|hit points|points|squares?))?\s+at\s+(\d+)(?:st|nd|rd|th)\s+level((?:${SCALE_TIER})*)\s*[.;]?`,
  'gi'), SCALE_START);
/** "At 21st level, increase to 3[W] damage." / "At 11th level, the resistance improves to 10." / "At 21st level, it increases to 2." */
const SCALE_AT = guarded(new RegExp(
  String.raw`(?:At|Starting at|Beginning at|From)\s+(\d+)(?:st|nd|rd|th)\s+level,?\s+(?:(?:this|the|these|your|its|each|both of these|all of these)\s+[a-z' ]{0,40}?(?:bonus|bonuses|damage|resistance|resistances|penalty|penalties|hit points|value|number|amount|dice|die|reach|speed|distance)${SCALE_QUALIFIER}\s+|it\s+|they\s+|this\s+)?(?:increases?|improves?|rises?|becomes?|grows?|increase|improve)\s+(?:this|it|them|that)?\s*(?:to|by)\s+(${SCALE_VALUE})(?:\s+(?:extra\s+|additional\s+)?(?:[a-z]+\s+)?(?:damage|hit points|points|squares?))?(?:\s+(?:and|then)\s+(?:to\s+)?(${SCALE_VALUE})(?:\s+[a-z]+)?\s+at\s+(\d+)(?:st|nd|rd|th)\s+level)?\s*[.;]?`,
  'gi'), SCALE_START);

/** Put a reached tier's value into the text before the scaling sentence. Returns null when no base value is found. */
function applyScaledValue(before: string, valueIn: string, by: boolean, hint = ''): string | null {
  // SC2: the sentence's own subject picks WHICH number scales — "The bonus DAMAGE from this stance increases to +4"
  // (Battle Fury Stance) is the +2 to damage rolls, not the -2 penalty to AC printed after it; "This penalty …" is
  // the penalty.
  const subject = hint.split(/\b(?:increases?|improves?|rises?|becomes?|grows?)\b/i)[0] ?? '';
  const wantsDamage = /\bdamage\b/i.test(subject);
  const wantsPenalty = /\bpenalt/i.test(subject);
  // pass69 finding 2: the other two kinds the corpus names in a tail's own subject. Before this only "damage" and
  // "penalty" steered the search and every other subject fell to one fixed order that tried a SIGNED bonus first —
  // so Superior Fortitude's "This RESISTANCE increases to 6 at 11th level" reached back across the sentence
  // boundary to the Fortitude sentence's "+3" (the nearest signed bonus anywhere in `before`) and rewrote it to
  // "+6", while its own unsigned "resist 3", never a match for the signed pattern, was left un-scaled. A feature
  // with two independent tails must bind each value to the tail that names it.
  const wantsResist = /\bresist/i.test(subject);
  const wantsHitPoints = /\bhit points\b/i.test(subject);
  const value = valueIn.replace(/^a\s+/i, '').replace(/\s+bonus$/i, '').replace(/\s+(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)$/i, '').replace(/^resist(?:ance)?\s+/i, '');
  // "3 + your Charisma modifier": the whole expression replaces the last one like it.
  if (/modifier/i.test(value)) {
    let last: RegExpExecArray | null = null;
    for (const m of before.matchAll(/\d+\s*\+\s*your\s+[A-Za-z]+\s+modifier/gi)) last = m as unknown as RegExpExecArray;
    if (!last || last.index == null) return null;
    return `${before.slice(0, last.index)}${value.trim()}${before.slice(last.index + last[0].length)}`;
  }
  const v = value.replace(/\s+/g, '');
  const replaceLast = (re: RegExp, make: (m: RegExpExecArray) => string): string | null => {
    let last: RegExpExecArray | null = null;
    for (const m of before.matchAll(re)) last = m as unknown as RegExpExecArray;
    if (!last || last.index == null) return null;
    return `${before.slice(0, last.index)}${make(last)}${before.slice(last.index + last[0].length)}`;
  };
  if (/\[w\]/i.test(v)) return replaceLast(/\d+\s*\[\s*W\s*\]/gi, () => v.replace(/^\+/, ''));
  if (/\d+d\d+/i.test(v)) return replaceLast(/\d+d\d+/gi, () => v.replace(/^\+/, ''));
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return null;
  // A signed bonus/penalty: the last "+N" before "bonus" / "penalty" — of the subject's kind first (SC2).
  const signedMake = (m: RegExpExecArray): string => {
    const base = parseInt(m[0], 10);
    const out = by ? base + n : (m[0].startsWith('-') ? -Math.abs(n) : n);
    return `${out >= 0 ? '+' : ''}${out}`;
  };
  const tryDamageBonus = (): string | null => replaceLast(/[+-]\d+(?=\s+(?:[a-z]+\s+)?(?:bonus|penalty)\s+to\s+(?:[a-z]+\s+)?damage)/gi, signedMake);
  const tryPenalty = (): string | null => replaceLast(/[+-]\d+(?=\s+(?:[a-z]+\s+)?penalty)/gi, signedMake);
  const trySigned = (): string | null => replaceLast(/[+-]\d+(?=\s+(?:[a-z]+\s+)?(?:bonus|penalty|per tier))/gi, signedMake);
  const tryHitPoints = (): string | null => replaceLast(/\d+(?=\s+(?:additional\s+|temporary\s+|extra\s+)?hit points)/gi, m => String(by ? parseInt(m[0], 10) + n : n));
  // GRIND w15: "Allies adjacent to you gain resist 3 necrotic and resist 3 radiant. THE RESISTANCE increases to 5
  // at 11th level and 10 at 21st level." (Majestic Presence, Rune of Protection). The sentence says "the
  // resistance", singular, over resistances that share ONE number: that is one resistance said twice, and raising
  // only the last would print a paragon ally resist 3 necrotic / 5 radiant that no card grants. Resistances with
  // DIFFERENT numbers are different rules and only the last scales, as before; a subject that names a damage type
  // ("the fire resistance increases to …") picks its own and is left to `replaceLast` too.
  const tryResist = (): string | null => {
    const resists = [...before.matchAll(/(resist(?:ance)?\s+)(\d+)/gi)];
    if (resists.length > 1 && new Set(resists.map(m => m[2])).size === 1
      && !new RegExp(String.raw`\b(?:${DAMAGE_TYPE_WORDS.join('|')})\b`, 'i').test(subject)) {
      return before.replace(/(resist(?:ance)?\s+)(\d+)/gi, (_all, w: string, d: string) => `${w}${by ? parseInt(d, 10) + n : n}`);
    }
    return replaceLast(/(resist(?:ance)?\s+)(\d+)/gi, m => `${m[1]}${by ? parseInt(m[2], 10) + n : n}`);
  };
  const tryBare = (): string | null => replaceLast(/[+-]?\d+(?=\s+(?:[a-z]+\s+)?(?:damage|squares?|points))/gi, m => `${by ? parseInt(m[0], 10) + n : n}`);
  // pass69 finding 2: the kinds the subject NAMES are tried first, in the order it named them; a subject that
  // names none falls through to the standing order, which is what every tail did before. A kind that finds no
  // candidate of its own still falls through rather than giving up — the best remaining guess, as before.
  const order: Array<() => string | null> = [];
  if (wantsDamage) order.push(tryDamageBonus);
  if (wantsPenalty) order.push(tryPenalty);
  if (wantsResist) order.push(tryResist);
  if (wantsHitPoints) order.push(tryHitPoints);
  order.push(trySigned, tryHitPoints, tryResist, tryBare);
  for (const attempt of order) { const r = attempt(); if (r) return r; }
  return null;
}

/**
 * The level-scaling spellings the tier pass misses (S2a, 340 elements):
 * "This bonus increases to +2 at 11th level and +3 at 21st level.",
 * "At 21st level, increase to 3[W] damage.", "At 11th level, the resistance
 * improves to 10." The reached tier's value replaces the base value in the
 * text before it and the sentence goes; below the first tier the sentence
 * goes alone. A sentence whose base value cannot be found stays as printed
 * (and is noted downstream), never dropped.
 */
export function applyScalingSentences(text: string | null | undefined, level: number | null | undefined): string {
  let s = norm(text ?? '');
  if (!s) return '';
  const lvl = level ?? 1;
  // S8b (damage.levelScalingForm, 24 class features): "This increases to 2d6 extra damage at level 21." (the samurai
  // and hexblade weapon features) is the same tier spelled "at level N"; the ordinal is what the tier rules read.
  s = s.replace(/\bat level (\d+)\b/gi, (_all, n: string) => `at ${n}th level`);
  const tiersOf = (first: string, firstAt: string, rest: string): Array<{ at: number; value: string }> => {
    const tiers = [{ at: parseInt(firstAt, 10), value: first }];
    for (const t of rest.matchAll(new RegExp(SCALE_TIER, 'gi'))) tiers.push({ at: parseInt(t[2], 10), value: t[1] });
    return tiers;
  };
  const apply = (re: RegExp, pick: (m: RegExpExecArray) => { tiers: Array<{ at: number; value: string }>; by: boolean }): void => {
    for (;;) {
      re.lastIndex = 0;
      const m = re.exec(s);
      if (!m || m.index == null) return;
      const { tiers, by } = pick(m);
      const reached = tiers.filter(t => t.at <= lvl).sort((a, b) => b.at - a.at)[0];
      const before = s.slice(0, m.index).replace(/(?:,\s*(?:and\s+)?|\s+and\s+)$/i, '');
      const after = s.slice(m.index + m[0].length);
      if (!reached) { s = norm(`${before}${/[.;]\s*$/.test(before) || !before ? '' : '.'} ${after}`); continue; }
      const applied = applyScaledValue(before, reached.value, by, m[0]);
      if (applied == null) return; // no base to scale: leave the sentence as printed (noted downstream)
      s = norm(`${applied}${/[.;]\s*$/.test(applied) ? '' : '.'} ${after}`);
    }
  };
  apply(SCALE_SENTENCE, m => ({ tiers: tiersOf(m[1], m[2], m[3] ?? ''), by: /\bby\s+[+-]?\s*\d/i.test(m[0].slice(0, m[0].indexOf(m[1]) + 1)) && !/\bto\s+[+-]?\s*\d/i.test(m[0].slice(0, m[0].indexOf(m[1]) + 1)) }));
  apply(SCALE_INCREASE, m => ({ tiers: tiersOf(m[1], m[2], m[3] ?? ''), by: /\bby\s+[+-]?\s*\d/i.test(m[0].slice(0, m[0].indexOf(m[1]) + 1)) }));
  apply(SCALE_AT, m => {
    const tiers = [{ at: parseInt(m[1], 10), value: m[2] }];
    if (m[3] && m[4]) tiers.push({ at: parseInt(m[4], 10), value: m[3] });
    const headEnd = m[0].indexOf(m[2]);
    return { tiers, by: /\bby\s*$/i.test(m[0].slice(0, headEnd)) };
  });
  // "At level 5, you gain a +2 bonus to Intimidate checks." — a level gate on the sentence itself.
  s = s.replace(/(^|[.;]\s+)(?:At|Starting at|From)\s+(?:level\s+(\d+)|(\d+)(?:st|nd|rd|th)\s+level),?\s+(?=(?:you|your|each|all|any|whenever|when|while|if)\b)([^.;]*[.;]?)/gi,
    (_all, lead: string, a: string | undefined, b: string | undefined, rest: string) => (parseInt(a ?? b ?? '0', 10) <= lvl ? `${lead}${rest.charAt(0).toUpperCase()}${rest.slice(1)}` : lead));
  return s.replace(/\s+\./g, '.').replace(/\.\s*\./g, '.').trim();
}

/**
 * "You gain a bonus to damage rolls. The bonus equals your Constitution
 * modifier." — the value sentence folds into the bonus sentence as a
 * number the sheet knows (S2a, the pact rewards and their kin).
 */
export function resolveBonusEquals(text: string | null | undefined, abilities: Record<AbilityKey, number>): string {
  const s0 = norm(text ?? '');
  if (!s0) return '';
  const mod = (k: AbilityKey): number => Math.max(0, Math.floor(((abilities[k] ?? 10) - 10) / 2));
  // "Add your Wisdom modifier to your History checks." → "You gain a +N bonus to History checks."
  const s = s0.replace(new RegExp(String.raw`(^|[.;]\s+)(?:you\s+)?add\s+your\s+(${ABILITY_ALT})\s+modifier\s+to\s+(?:your\s+)?((?:[A-Za-z]+\s+)?(?:checks?|attack rolls?|damage rolls?|initiative|speed))\b`, 'gi'),
    (_all, lead: string, ab: string, obj: string) => `${lead}You gain a +${mod(ABILITY_WORDS[ab.toLowerCase()])} bonus to ${obj}`)
    // 0.8.330 (Trickster's Blade, hero_not_automated: "Add your Charisma modifier to your AC until the start of your
    // next turn"): the same verb on a DEFENSE, when nothing but a clock follows it. A scoped one ("…to your defenses
    // against opportunity attacks provoked by this movement" — Harlequin Style, Sly Dodge's "against that attack")
    // is left as printed, a note. Corpus: 3 cards print the verb on a defense; Trickster's Blade is the one read.
    .replace(new RegExp(String.raw`(^|[.;]\s+)(?:you\s+)?add\s+your\s+(${ABILITY_ALT})\s+modifier\s+to\s+(?:your\s+)?(AC|Fortitude|Reflex|Will|(?:all\s+)?defenses)(?=\s+until\b|\s*[.;]|\s*$)`, 'gi'),
      (_all, lead: string, ab: string, obj: string) => `${lead}You gain a +${mod(ABILITY_WORDS[ab.toLowerCase()])} bonus to ${/defenses/i.test(obj) ? 'all defenses' : obj}`);
  return s.replace(new RegExp(
    String.raw`\b(gains?|have|has|takes?|receives?)\s+(a\s+|an\s+)?((?:[a-z]+\s+)?)(bonus|penalty)\s+(to|on)\s+([^.]+?)\.\s*(?:The|This|That)\s+(?:[a-z]+\s+)?(?:bonus|penalty)\s+(?:equals|is equal to|is)\s+(?:(\d+)\s*\+\s*)?(?:your\s+|its\s+)?(?:\+?(\d+)|(${ABILITY_ALT})\s+modifier)\.`, 'gi'),
  (_all, verb: string, art: string | undefined, typeWord: string, bp: string, to: string, obj: string, base: string | undefined, flat: string | undefined, ab: string | undefined) => {
    const n = (base ? parseInt(base, 10) : 0) + (flat ? parseInt(flat, 10) : ab ? mod(ABILITY_WORDS[ab.toLowerCase()]) : 0);
    const sign = /^penalt/i.test(bp) ? '-' : '+';
    return `${verb} ${art ?? 'a '}${sign}${n} ${typeWord}${bp} ${to} ${obj}.`;
  });
}

/**
 * A roll table ("Roll a d6 to determine the attack's damage type and effect.
 * 1. Yellow: … 2. Red: …") is lifted out whole before the clause grammar runs
 * — its rows are outcomes to pick, not riders to apply — and comes back as one
 * note (Phase 4 owns the table). Returns the text without it and the note.
 */
export function liftRollTable(text: string): { text: string; note: string | null; table: { die: string; rows: Array<{ min: number; max: number; label?: string; text: string }>; unbound?: boolean; held?: boolean } | null } {
  const s = norm(text);
  // 0.8.331 (owed item 5 — Seed of Chaos: "roll a d6. The triggering character gains the resulting benefit. 1. …"): one
  // sentence pointing at the table ("the resulting benefit", "the result", "the following") may stand between the roll
  // and its rows; Trick Shot's rows are "1—You knock the target prone." (an em dash).
  // 0.8.331 review (fix-grammar-1003 #4 — Edict of Destruction): the pointer sentence carries no rule of its own — "If the
  // target is a demon, roll two times and apply both results (…)" is a rule (if / roll / apply), and lifting it with the
  // table dropped it unsaid. Such a sentence, or a roll made on a clock other than now ("Until the edict ends, roll a d4 at
  // the start of each of the target's turns"), still lifts the ROWS (they are never riders of the hit), but the table is
  // HELD: the roll's whole sentence and the one after it are said (`note`), every row is said and none applied, and the
  // text before the roll sentence is left whole — cutting at the verb had left "(save ends). Until the edict ends," and
  // turned the edict's save into a while-state.
  const strict = /\b(?:roll|rolls)\s+(?:a\s+|an\s+)?d(\d+)\b[^.]*\.\s*(?:(?![^.]*\b(?:if|roll|rolls|apply|applies|again)\b)[A-Z][^.]*\b(?:result(?:ing|s)?|benefits?|the following)\b[^.]*\.\s*)?(?=1\s*(?:[.:]|[-–]\s*\d|[-–](?!\s*\d)))/i.exec(s);
  const loose = strict ? null : /\b(?:roll|rolls)\s+(?:a\s+|an\s+)?d(\d+)\b[^.]*\.\s*[A-Z][^.]*\.\s*(?=1\s*(?:[.:]|[-–]\s*\d|[-–](?!\s*\d)))/i.exec(s);
  const head = strict ?? loose;
  const sentenceAt = head ? s.lastIndexOf('.', head.index) + 1 : 0;
  const rollSentence = head ? s.slice(sentenceAt, head.index + head[0].indexOf('.') + 1) : '';
  const held = !!loose || /\b(?:at the (?:start|end) of|each of|until)\b/i.test(rollSentence);
  if (!head) {
    // 0.8.331 (owed item 5 — Elemental Transformation: "roll a d10 to determine the attack's damage type: 1-2, acid; 3-4,
    // cold; 5-6, fire; 7-8, lightning; or 9-10, thunder"): the rows inline, "N(-M), text" joined by semicolons.
    const inline = /\b(?:roll|rolls)\s+(?:a\s+|an\s+)?d(\d+)\b[^.:;]*:\s*((?:(?:or\s+)?\d+(?:\s*[-–]\s*\d+)?\s*,\s*[^;.]+(?:;\s*|(?=\.|$)))+)\.?/i.exec(s);
    if (!inline) return { text: s, note: null, table: null };
    const rowsInline: Array<{ min: number; max: number; text: string }> = [];
    for (const part of inline[2].split(/\s*;\s*/)) {
      const r = /^(?:or\s+)?(\d+)(?:\s*[-–]\s*(\d+))?\s*,\s*(.+)$/i.exec(part.trim());
      if (r) rowsInline.push({ min: parseInt(r[1], 10), max: r[2] ? parseInt(r[2], 10) : parseInt(r[1], 10), text: norm(r[3]) });
    }
    if (rowsInline.length < 2) return { text: s, note: null, table: null };
    return { text: norm(`${s.slice(0, inline.index)} ${s.slice(inline.index + inline[0].length)}`), note: null, table: { die: `d${inline[1]}`, rows: rowsInline } };
  }
  const start = head.index + head[0].length;
  const rows = s.slice(start);
  const end = /(?:\s+(?=[A-Z][a-z]+\s+(?:Attack|Effect|Miss|Hit):))/.exec(rows);
  const table = end ? rows.slice(0, end.index) : rows;
  const rest = `${s.slice(0, start)}${end ? rows.slice(end.index) : ''}`;
  // S4 (misc.rollTable): the rows the compendium prints — "1. …", "1: …", "1–2: …", "1-2: …". Each row runs
  // to the next row's number, so a row body may hold sentences of its own.
  const parsed: Array<{ min: number; max: number; label?: string; text: string }> = [];
  // (`norm` has made Trick Shot's em dash a hyphen: "1-You knock …" — a dash not followed by a number is a separator.)
  const ROW = /(?:^|\s)(\d+)\s*(?:[-–]\s*(\d+)\s*)?(?:[.:]|[-–](?!\s*\d))\s*/g;
  const marks: Array<{ min: number; max: number; from: number; at: number }> = [];
  for (const r of table.matchAll(ROW)) {
    const min = parseInt(r[1], 10);
    marks.push({ min, max: r[2] ? parseInt(r[2], 10) : min, from: (r.index ?? 0) + r[0].length, at: r.index ?? 0 });
  }
  for (let i = 0; i < marks.length; i++) {
    const body = table.slice(marks[i].from, i + 1 < marks.length ? marks[i + 1].at : undefined).trim();
    if (!body) continue;
    // "1. Yellow: Radiant damage, and the target is dazed (save ends)." — the row's own name.
    const lab = /^([A-Z][A-Za-z' ]{1,24}):\s*(.*)$/.exec(body);
    parsed.push({
      min: marks[i].min, max: marks[i].max,
      ...(lab ? { label: lab[1] } : {}),
      text: norm(lab ? lab[2] : body),
    });
  }
  if (parsed.length === 0) return { text: norm(rest), note: `roll a d${head[1]}: ${table.trim()}`, table: null };
  // The rows became the table, so the sentence that announced the roll goes with them — otherwise the clause
  // grammar would read "Roll a d6 to determine…" as a second, empty table.
  return {
    text: norm(`${s.slice(0, held ? sentenceAt : head.index)} ${end ? rows.slice(end.index) : ''}`),
    note: held ? norm(s.slice(sentenceAt, start)).replace(/[.]+$/, '') : null,
    // 0.8.331: the pointer sentence names who takes the result — "The triggering character gains the resulting benefit" is a
    // creature the rows' own subjects ("the character", "the creature") cannot be bound to: every row is said, none applied.
    table: { die: `d${head[1]}`, rows: parsed, ...(held || unboundTaker(head[0]) ? { unbound: true } : {}), ...(held ? { held: true } : {}) },
  };
}

/**
 * Update 1 (S4, resource.usage): the usage sentences a power's Special (or Effect) line prints —
 * "You can use this power twice per encounter, but only once per round." (Healing Word, Inspiring Word,
 * Majestic Word, Rune of Mending), "At 16th level, you can use this power three times per encounter, but
 * only once per round." (Ardent Surge), "You can use this power up to twice per encounter." ([Boon]
 * Variable Resistance), "You can use this power twice per day." (Call Celestial Steed), "You can use this
 * power a number of times per day equal to your Wisdom modifier (minimum 1), but only once per round."
 * (Lay on Hands, Virtue's Touch, Ardent Vow), "Twice per encounter but only once per turn, …" (Skald's
 * Aura). A sentence that is not one of them returns null, so the caller keeps reporting it (fail loud).
 *
 * 0.8.308: a card may name ITSELF where the others say "this power" — "At 16th level, you can use inspiring
 * word three times per encounter." — so the caller passes the power's own name and only that name is
 * accepted in the slot; a sentence naming some OTHER power is still not this card's usage rule and still
 * returns null. A card may also count its cards instead of its uses — "You can use two Healing Infusion
 * powers per encounter, but only one per round." (the artificer's three Healing Infusion cards share one
 * budget) — where the count sits in front of the noun and the round limit reads "only one per round".
 */
export function parseUsageRule(text: string | null | undefined, powerName?: string | null): UsageRule | null {
  const s = norm(text ?? '').replace(/\.+$/, '');
  if (!s) return null;
  const NUM = `${Object.keys(SQUARE_WORDS).join('|')}|\\d+`;
  const COUNT: Record<string, number> = { once: 1, twice: 2, thrice: 3, ...SQUARE_WORDS };
  const out: UsageRule = {};
  const named = (powerName ?? '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const SUBJECT = named ? String.raw`(?:(?:this|the) power|${named})` : String.raw`(?:this|the) power`;
  // Each pattern yields the same four slots: [1] a count word, [2] "a number of…", [3] a numeral, [4] the window.
  const uses = new RegExp(String.raw`\buse ${SUBJECT} (?:up to )?(?:(once|twice|thrice)|(a number of times)|(${NUM}) times) per (encounter|day)\b`, 'i').exec(s)
    // "use two Healing Infusion powers per encounter" — the count in front of the cards it counts, not the uses.
    ?? new RegExp(String.raw`\buse (?:up to )?(?:(once|twice|thrice)|(a number of)|(${NUM}))\s+[A-Za-z][\w' -]{0,40}? powers? per (encounter|day)\b`, 'i').exec(s)
    ?? new RegExp(String.raw`^(?:at \d+[a-z]{2} level,\s*)?(?:(once|twice|thrice)|()|(${NUM}) times) per (encounter|day)\b`, 'i').exec(s);
  if (uses) {
    out.per = uses[4].toLowerCase() as 'encounter' | 'day';
    if (uses[2]) {
      const ab = new RegExp(String.raw`equal to (?:your |its |his or her )?(${ABILITY_ALT}) modifier`, 'i').exec(s);
      if (!ab) return null;
      out.usesAbility = ABILITY_WORDS[ab[1].toLowerCase()];
    } else {
      const w = (uses[1] ?? uses[3]).toLowerCase();
      const n = COUNT[w] ?? parseInt(w, 10);
      if (!n) return null;
      out.uses = n;
    }
    // 0.8.330 (Healing Infusion: Curative Admixture, real-play telemetry): the count in front of the CARDS names
    // the budget they share — "use two Healing Infusion powers per encounter" (the artificer's three Healing
    // Infusion cards print it; no other card does). Read as one pool, so the second card is refused once two
    // infusions are spent, not given two uses of its own.
    const cards = /^use (?:up to )?(?:a number of|\S+)\s+([A-Za-z][\w' -]{0,40}?) powers? per\b/i.exec(uses[0]);
    if (cards && !/^(?:this|the|these|those|such)\b/i.test(cards[1])) out.pool = cards[1].trim().toLowerCase();
  }
  // "only one per round" is the same limit said of the cards rather than the uses (Healing Infusion).
  const only = /\b(?:but )?only (?:once|one) per (round|turn)\b/i.exec(s)
    // Wild Shape and the same plain usage family omit "only": "You can use this power once per round."
    // Keep this anchored to using the power so a creature's once-per-turn damage rider is not lifted as card usage.
    ?? /\byou (?:can|may) use (?:this|the) power once per (round|turn)\b/i.exec(s);
  if (only) { if (/round/i.test(only[1])) out.oncePerRound = true; else out.oncePerTurn = true; }
  return Object.keys(out).length > 0 ? out : null;
}

// ── Public API ────────────────────────────────────────────────────────────

/** Does a Miss line mean "half damage"? (The caller sets `halfOnMiss`.) */
export function missIsHalf(text: string | null | undefined): boolean {
  return missMeansHalfDamage(text);
}

/**
 * Rider text → effects. Every clause that cannot be fully expressed comes
 * back in `notAutomated` (whole clause when nothing parsed, leftover words
 * when only part did).
 */
/** S4 (fix stage): one lifted next-hit sentence → the riders of the last weapon-applied consume. */
function attachNextHitRiders(sentence: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): void {
  const m = /^(?:during this encounter,?\s*|until the end of (?:the|this) encounter,?\s*)?the next (?:creature|enemy|target)(?:\s+(?:that\s+)?(?:you|it)\s+(?:successfully\s+)?(?:hits?|attacks?|damages?|strikes?)|\s+(?:successfully\s+)?(?:hit|attacked|damaged|struck))(?:\s+(?:by|with)\s+(?:a|an|the|this|that|your)\s+(?:weapon\s+|melee\s+|ranged\s+)?(?:attack|weapon|item|ammunition))?(?:\s+(?:using|with|from)\s+(?:the|this|that|your)\s+(?:poisoned|coated|treated|envenomed)?\s*(?:weapon|item|ammunition))?\s+(.+)$/i.exec(sentence.trim());
  const host = [...effects].reverse().find((x): x is Effect & { kind: 'consume' } => x.kind === 'consume' && x.applyTo === 'weapon');
  // No coating before it: the sentence is not a consumable's ("the next enemy you hit or miss with an attack
  // before the end of your turn takes fire damage" — Hexblade's Action) and goes through the ordinary grammar
  // exactly as it did before S4. The lift must never change what a non-consumable card compiles to.
  if (!m || !host) { for (const clause of splitClauses(sentence)) parseClause(clause, ctx, effects, notAutomated); return; }
  const inner: Effect[] = [];
  const innerNotes: string[] = [];
  for (const clause of splitClauses('the target ' + m[1])) parseClause(clause, { ...ctx, who: 'hit' }, inner, innerNotes);
  if (inner.length === 0) { for (const clause of splitClauses(sentence)) parseClause(clause, ctx, effects, notAutomated); return; }
  (host.riders ??= []).push(...inner.map(e => ('who' in e && !e.who ? { ...e, who: 'target' as const } : e)));
  notAutomated.push(...innerNotes);
}

/** The same test the feature compiler applies: "you are hit", "hits you", "against you" name the owner as the
 *  one acted on, so the trigger grammar must not read "you" as the actor. */
const PASSIVE_SELF_HEAD = /\byou (?:are|were|would be|get|become) (?:hit|missed|damaged|attacked|targeted|bloodied|reduced|knocked)\b|\b(?:hits|misses|attacks|damages|targets|bloodies) you\b|\bagainst you\b|\byou take damage\b/i;

/** S6: the action a trigger sentence names as its cost ("as an immediate interrupt", "as a free action"). */
function triggerCostIn(sentence: string): TriggerDef['actionCost'] {
  if (/\bimmediate interrupt\b/i.test(sentence)) return 'immediateInterrupt';
  if (/\bimmediate reaction\b/i.test(sentence)) return 'immediateReaction';
  if (/\bopportunity action\b/i.test(sentence)) return 'opportunity';
  if (/\bfree action\b/i.test(sentence)) return 'free';
  return 'none';
}

/** GRIND w11 (misc.trigger): the clock a TARGET-CARRIED trigger head carries inside itself — "If the target moves
 *  ON ITS NEXT TURN", "The next time the target takes damage BEFORE THE START OF YOUR NEXT TURN". S6 read the
 *  actor's clocks only; the corpus writes the TARGET's just as often ("before the end of ITS next turn" — Glyph of
 *  Imprisonment, Spikes of Agony, Acid Shackles), and that spelling made the whole head fail. */
const TARGET_TRIGGER_CLOCK = String.raw`(?:on|during)\s+(?:its|his or her|the target's)\s+(?:next\s+)?turn|before the (?:end|start) of (?:your|its|his or her|the target's) next turn|before the end of the encounter`;
/** 0.8.318 (review of 0.8.317 round 2): the clock spelled as the TARGET'S OWN TURN — "if the target moves ON ITS NEXT
 *  TURN", "the first time it moves DURING ITS TURN" — is a filter on the event as well as a clock: the target acts on
 *  its own turn (`subjectTurn`, judged against the creature that acted — a push or a pull an ally makes never counts).
 *  "Before the end of its next turn" is a window only, and anything inside it answers. */
const ON_ITS_OWN_TURN = /^(?:on|during)\s/i;

/**
 * GRIND w11 (misc.trigger): the EVENT half of a target-carried trigger head — what "the target" DOES that the
 * granted trigger answers. S6 read `moves` / `shifts` only; the corpus writes five more events the engine already
 * fires with the subject this filter needs (`filterOk` gates every `when` on `filter.subjectId`, and `matches`
 * scopes `takesDamage` / `startOfTurn` / `endOfTurn` / `drops` / `bloodied` / `saveFailed` by `who`).
 *
 * What is NOT here is deliberate. "takes damage FROM AN ATTACK" (Raging Tempest, Vampiric Strike, Burning Brand)
 * and "takes THIS ONGOING damage" (Unrelenting Punishment, Plundering Smite, Draining Poison) name a SOURCE the
 * `takesDamage` filter cannot express — every damage intake fires that one event — so reading them would set a
 * rider off on the wrong damage. They stay reported (GRIND-LOG: "Needs the engine").
 *
 * Returns the event, the filter the phrase adds, and the clock the head carried inside itself.
 */
function targetTriggerEvent(phrase: string): { when: TriggerDef['when']; filter: NonNullable<TriggerDef['filter']>; clock: string | null } | null {
  let p = phrase.trim().replace(/\s+/g, ' ').replace(/[.]+$/, '');
  let clock: string | null = null;
  const c = new RegExp(String.raw`\s+(${TARGET_TRIGGER_CLOCK})$`, 'i').exec(p);
  if (c) { clock = c[1]; p = p.slice(0, c.index).trim(); }
  const near = /\s+adjacent to you$/i.test(p);
  if (near) p = p.replace(/\s+adjacent to you$/i, '').trim();
  const dmg = new RegExp(String.raw`^takes?\s+(?:(${DAMAGE_TYPE_WORDS.join('|')})\s+)?damage$`, 'i').exec(p);
  if (dmg) return { when: 'takesDamage', filter: dmg[1] ? { damageType: [dmg[1].toLowerCase()] } : {}, clock };
  const turn = /^(starts?|begins?|ends?)\s+(?:its|his or her|the target's|their)(?:\s+next)?\s+turn$/i.exec(p);
  if (turn) return { when: /^end/i.test(turn[1]) ? 'endOfTurn' : 'startOfTurn', filter: near ? { adjacent: true } : {}, clock };
  const save = /^fails?\s+(?:a|its|his or her|the)\s+saving throw(\s+against\s+(?:this|the)\s+[a-z ]{2,30})?$/i.exec(p);
  if (save) return { when: 'saveFailed', filter: save[1] ? { causedByMe: true } : {}, clock };
  if (/^drops?\s+to\s+0\s+hit points(?:\s+or\s+fewer)?$/i.test(p)) return { when: 'drops', filter: {}, clock };
  // "BECOMES bloodied" is the event; "IS bloodied" is a STATE the clause grammar already reads as a `when`
  // predicate (`target.isBloodied` — Bloodied Bite, Insightful Strike), and must not be turned into a rider.
  if (/^becomes\s+bloodied$/i.test(p)) return { when: 'bloodied', filter: {}, clock };
  // 0.8.317 (E1 fix round): the target's own movement beside the owner and its attacks on others — events whose
  // subject is the creature that acts, so the caller's `onlySubject: 'target'` binds them to the power's target. Read
  // as the user's own events, "each time the target enters a square adjacent to you" (Vexing Escape), "when the target
  // stands up while adjacent to you" (Unequaled Might), "when the target willingly leaves a square adjacent to you"
  // (Relentless Hound Technique) and "when the target makes an attack that does not include you" (Crusader's
  // Vengeance) answered ANY enemy — or, for the last, the opposite event. Only the whole phrase: "moves or makes an
  // attack", "moves adjacent to another enemy" stay reported.
  if (near && /^(?:enters\s+a\s+square|moves)$/i.test(p)) return { when: 'enemyMovesAdjacent', filter: {}, clock };
  // 0.8.318 (review): "willingly" keeps its adverb (`willingOnly`), as the Trigger-line reader keeps it.
  if (near && /^(?:willingly\s+)?leaves\s+a\s+square$/i.test(p)) return { when: 'enemyLeavesAdjacent', filter: /^willingly\s/i.test(p) ? { willingOnly: true } : {}, clock };
  if (near && /^stands\s+up(?:\s+while)?$/i.test(p)) return { when: 'enemyStandsAdjacent', filter: {}, clock };
  if (!near && /^makes\s+an\s+attack\s+that\s+(?:doesn't|does\s+not)\s+include\s+you(?:\s+as\s+a\s+target)?$/i.test(p)) return { when: 'enemyAttacksOther', filter: { onlyIfNotIncludingMe: true }, clock };
  // The move the S6 rule already reads in the LEADING word order, so the trailing one reaches the same trigger
  // ("Each target takes 5 force damage the first time it moves on its next turn" — Telekinetic Anchor).
  // 0.8.317 (round 2): "moves willingly" / "voluntarily" keeps its adverb as `willingOnly` — `moved` answers forced
  // movement and other creatures' teleports now, and the adverb is the card saying it means only its own.
  const mv = /^(moves?|shifts?)(\s+(?:willingly|voluntarily))?(?:\s+(?:more than|at least)\s+(\d+)\s+squares?)?$/i.exec(p);
  if (mv) return { when: 'moved', filter: { ...(/^shift/i.test(mv[1]) ? { moveMode: ['shift' as const] } : {}), ...(mv[3] ? { movedAtLeast: parseInt(mv[3], 10) + 1 } : {}), ...(mv[2] ? { willingOnly: true } : {}) }, clock };
  return null;
}

/** GRIND w11 (misc.trigger): a target-carried trigger head and the body it governs, in EITHER word order — the
 *  leading spelling S6 read ("The first time the target takes damage …, it takes 1d6 extra damage") and the
 *  TRAILING one the corpus writes just as often ("Each target takes 5 force damage the first time it moves on its
 *  next turn" — Telekinetic Anchor, "takes psychic damage … the first time it misses"). `event` is the raw
 *  phrase; the caller classifies it, so a tail that is not an event leaves the sentence alone. */
const TARGET_TRIGGER_QUANT = String.raw`if|when|whenever|each time|every time|the first time|the next time`;
function targetTriggerHead(s: string): { quant: string; event: string; body: string } | null {
  const lead = new RegExp(String.raw`^(?:(${TARGET_TRIGGER_QUANT})\s+)(?:the target|it|that creature|that enemy|each target)\s+([^,]{3,90}?),\s*(.+)$`, 'i').exec(s);
  if (lead) return { quant: lead[1], event: lead[2], body: lead[3] };
  const tail = new RegExp(String.raw`^(.{6,140}?),?\s+(${TARGET_TRIGGER_QUANT})\s+(?:the target|it|that creature|that enemy|each target)\s+([a-z][^,]{3,90}?)$`, 'i').exec(s);
  if (tail) return { quant: tail[2], event: tail[3], body: tail[1] };
  return null;
}

/** 0.8.317 (E1 fix round): a trigger head whose subject is the POWER'S TARGET (or targets) — after the quantifier and
 *  an optional "each turn that" / "during a turn,". See the call site in `triggerSentence`. */
const TARGET_SUBJECT_HEAD = /^(?:whenever|when|each time|every time|any time|the first time|the next time)\s+(?:(?:each|every|during a|in a|on each)\s+(?:turn|round)\s+(?:that\s+)?)?(?:the targets?|each target|either (?:one )?of the targets|one of the targets|either target|your target)\b/i;

/** 0.8.330 (Conductive Defense): a target-subject head whose event is the target's hit on ONE OF YOUR ALLIES — the
 *  retaliation grammar reads it whole (`allyHit`, the attacker bound to the power's target: `onlyActor`), as it reads
 *  "whenever the target hits you". "Attacks" and "misses" an ally are not here: the ally-attacked event answers before
 *  the roll and the ally-missed one aims its body at the ally. */
const TARGET_ON_ALLY_HEAD = /\b(?:hits?|damages?)\s+(?:one of your allies|an ally|any of your allies)\b/i;

/** 0.8.330 (Conductive Defense — the delve's most-hit noted line since 0.8.321): the TRAILING word order of an answer
 *  the power's target carries to ITS OWN attack — "<the target> takes <X> <whenever|each time|the first time|the next
 *  time> it <event> [before/until the end/start of your next turn]". The body leads and must be the target taking
 *  something; the event is read by `targetAttackEvent`. A miss line's "Half damage, and …" is the card's damage
 *  (`halfOnMiss`), not a word of the answer (Cerebral Worm). */
const TARGET_ATTACK_TAIL = /^(?:half damage,?\s+)?(?:and\s+)?((?:the target|it|each target)\s+(?:also\s+)?takes?\s+[^,;]{3,140}?)\s+(whenever|each time|every time|the first time|the next time)\s+(?:it|the target)\s+([a-z][^,;]{3,110}?)$/i;

/** 0.8.330: the event half of `TARGET_ATTACK_TAIL` — the target's attack on the user or an ally (`victim`, read by the
 *  retaliation grammar once the sentence is turned round), or its attack on anybody ("each time it attacks", "the next
 *  time it makes an attack roll": `bare`). Null for any other event, which keeps the reading it had. */
function targetAttackEvent(phrase: string): { verb: string; victim: string | null; withPhrase: string; clock: string | null; onHit?: boolean; attackKind?: AttackKind } | null {
  let p = phrase.trim().replace(/\s+/g, ' ');
  let clock: string | null = null;
  const c = /\s+((?:before|until) the (?:end|start) of your next turn)$/i.exec(p);
  if (c) { clock = c[1]; p = p.slice(0, c.index).trim(); }
  // 0.8.330 (Forced Serenity, Taunting Phantoms, Charm of Forbiddance): the "(save ends)" printed after the event is the
  // effect's clock — the target carries it and saves against it.
  const se = !clock ? /\s*\(save ends\)$/i.exec(p) : null;
  if (se) { clock = '(save ends)'; p = p.slice(0, se.index).trim(); }
  const v = /^(hits or misses|hits|misses|attacks|damages) (you|one of your allies|an ally|any of your allies)((?: with an? (?:(?:melee|ranged|close|area) )?attack)?)$/i.exec(p);
  if (v) {
    const ally = !/^you$/i.test(v[2]);
    // An ally is read for the hit and the damage only (see TARGET_ON_ALLY_HEAD).
    if (ally && !/^(?:hits|damages)$/i.test(v[1])) return null;
    return { verb: v[1].toLowerCase(), victim: v[2].toLowerCase(), withPhrase: v[3], clock };
  }
  if (/^(?:attacks|makes an attack(?: roll)?)$/i.test(p)) return { verb: 'attacks', victim: null, withPhrase: '', clock };
  // 0.8.330 (Forced Serenity): "whenever it hits with an attack" — its attack on anybody, answered when it has hit
  // (`attackMade` carries whether the use hit any target). "Misses with an attack" has no such event: reported.
  const h = /^hits(?: with an? (?:(melee|ranged|close|area) )?attack)?$/i.exec(p);
  if (h) return { verb: 'hits', victim: null, withPhrase: '', clock, onHit: true, ...(h[1] ? { attackKind: h[1].toLowerCase() as AttackKind } : {}) };
  return null;
}

/** 0.8.306: "<any|an|each|every|a|the> <enemy|creature|ally> … that hits/attacks/damages/misses YOU <takes|is|
 *  gains> …" — a retaliation whose subject is the attacker, not the user. See the call site. */
const RETALIATION_SENTENCE = /^(?:[^.;]{0,70}?,\s*)?(?:any|an|each|every|a|the)\s+(?:enem(?:y|ies)|creatures?|all(?:y|ies)|foes?)\b[^.;]{0,70}?\bthat\s+(?:hits?|attacks?|damages?|misses?|grabs?)\s+you\b[^.;]{0,60}?\b(?:takes?|is|are|gains?|suffers?)\b/i;

/** 0.8.317 (E1): where a retaliation CLAUSE starts inside its sentence — at the head, or after the joiner that
 *  hangs it off a first clause ("…, and any creature that hits you with a melee attack takes 1d6 fire damage"). */
const RETALIATION_HEAD = /(^|,\s*and\s+|,\s*|;\s*|\s+and\s+)((?:any|each|every|an|a|the next|the first)\s+(?:enem(?:y|ies)|creatures?|foes?)(?:\s+within\s+\d+\s+squares?\s+of\s+you)?\s+(?:that|who)\s+(?:hits?|attacks?)\s+you\b)/i;
/** The retaliation clause itself: quantifier, subject, reach, verb, the attack it answers, its own clock, and what
 *  the attacker suffers. */
const RETALIATION_CLAUSE = /^(any|each|every|an|a|the next|the first)\s+(enem(?:y|ies)|creatures?|foes?)((?:\s+within\s+\d+\s+squares?\s+of\s+you)?)\s+(?:that|who)\s+(hits?|attacks?)\s+you((?:\s+with\s+[^,]*?\battacks?)?)((?:\s+(?:before|until)\s+the\s+end\s+of\s+your\s+next\s+turn)?)\s+(takes?|is|gains?|suffers?)\s+(.+)$/i;

/**
 * 0.8.317 (E1 — the 0.8.306 residual, "retaliation sentences are not automated"): "Any enemy that hits you with a
 * melee attack takes 5 fire damage" (Vezzuvu's Armor), "Until the rage ends, any enemy that hits you with a melee
 * attack takes cold damage equal to 3 + your Constitution modifier" (Frost Wolf Rage), and the SAME clause hung off
 * a first one — "Until the end of your next turn, you gain a +1 power bonus to all defenses, and any creature that
 * hits you with a melee attack takes 1d6 fire damage" (Dragonflame Mantle). It is the trigger `triggerSentence`
 * already reads, spelled with the attacker as the subject: the clause is rewritten to "whenever an enemy hits you
 * [with a melee attack], it takes …" and read by that one reader, so the clock, the melee-only scope, the reach
 * ("an enemy within 5 squares of you that hits you"), the damage type and a tail ("and is knocked prone", "and you
 * push that creature 1 square") all come from the grammar that reads every other granted trigger.
 *
 * Before this, 0.8.306's guard reported the sentence when it LED its sentence; when it followed a first clause
 * the clause grammar bound its "you" as the damage's subject, and the card burned its own user (Glacial Armor,
 * Dragonflame Mantle, Spined Devil's Boon, Wrathful Aspect, Bramble Hide, Warlock's Wrath) with nothing reported.
 *
 * Fails closed: an attack scoped to one move or one charge ("an opportunity attack provoked by this movement",
 * "triggered by your charge") and "During this movement, …" name a window no trigger filter holds; a retaliation
 * on an ALLY's attacker ("any enemy that hits an ally within 5 squares of you") is a different event; a clause
 * with no clock at all names no end. Each of those is reported whole, never applied to the user.
 * Returns true when the sentence was taken (read or reported).
 */
function retaliationSentence(sentence: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): boolean {
  const s = norm(sentence).replace(/[.]+$/, '').trim();
  const at = RETALIATION_HEAD.exec(s);
  if (!at) return false;
  let body = s.slice(at.index + at[1].length);
  // A second retaliation joined on ("…, and any enemy that hits an ally within 5 squares of you …") is its own
  // clause; it is cut off here and read (or reported) on its own.
  let second: string | null = null;
  const join = /,\s*and\s+(?=(?:any|each|every|an)\s+(?:enem(?:y|ies)|creatures?|foes?)\b[^,]*?\b(?:that|who)\s+(?:hits?|attacks?)\b)/i.exec(body);
  if (join) { second = body.slice(join.index + join[0].length); body = body.slice(0, join.index); }
  const m = RETALIATION_CLAUSE.exec(body.trim());
  // Only the shape this reader states; anything else keeps the path it had.
  if (!m) return false;
  const [, quant, noun, within, verb, withPhrase, ownClock, verb2, rest] = m;
  // What stands before the clause: an optional leading clock and, possibly, a first clause of its own.
  let head = s.slice(0, at.index).trim();
  let clockText: string | null = null;
  // E1 fix round: "UP until the end of the encounter, any creature that hits you …" (Talon Amulet) is the same clock.
  const lead = /^(?:(?:in addition|additionally|also),?\s*)?((?:(?:up\s+)?until|while|for the rest of|as long as|during)\b[^,]{2,90}?)(?:,\s*|$)/i.exec(head);
  if (lead) { clockText = lead[1].trim().replace(/^up\s+/i, ''); head = head.slice(lead[0].length).trim(); }
  head = head.replace(/^(?:in addition|additionally|also),?\s*/i, '').trim();
  // A card that has already entered its form or stance in this text carries that clock to the sentences that
  // describe it ("You assume the form of the world forger… Any enemy that hits you with a melee attack takes 5
  // fire damage") — the same reading `inForm` gives the "In addition" sentences of a form.
  const clock: DurationShorthand | null = (clockText && !/^during\b/i.test(clockText) ? durationFrom(clockText, ctx) : null)
    ?? (ownClock.trim() ? 'eont' : null) ?? ctx.lineDuration ?? (effects.some(e => e.kind === 'stance') ? 'stance' : null);
  // A head that is a CONDITION rather than a clause ("…, while you are wielding a dragon paw, any enemy that hits
  // you …" — Warding Talon) scopes the retaliation in a way no trigger filter states: the sentence is reported
  // whole, as it was.
  if (/^(?:while|if|when|as long as|whenever)\b/i.test(head)) { notAutomated.push(s); return true; }
  // The first clause keeps its own reading, under the sentence's clock.
  const cctx: EffectTextCtx = clock ? { ...ctx, lineDuration: clock } : ctx;
  if (head) for (const clause of splitClauses(head)) parseClause(clause, cctx, effects, notAutomated);
  const retText = s.slice(at.index + at[1].length).trim();
  // With a first clause read above, only the retaliation is reported; otherwise the sentence is, whole.
  const report = (): boolean => { notAutomated.push(head ? retText : s); return true; };
  // "During this movement, …" and an attack scoped to one move or one charge ("an opportunity attack provoked by
  // this movement", "triggered by your charge") name a window no trigger filter holds.
  if (clockText && /^during\b/i.test(clockText)) return report();
  if (/\bopportunity\b|\bprovoked\b|\btriggered\b/i.test(withPhrase)) return report();
  // "1d4 + 2 squares": the forced-move grammar read a count, not a dice expression, and would have pushed a flat 2.
  // 0.8.318 (round 3): the rolled distance is read now (`forcedMove.dice` — Cloak of Freezing Wind); only a rolled
  // distance LESS a flat number stays reported.
  if (/\d+d\d+\s*-\s*\d+\s+squares?\b/i.test(rest)) return report();
  if (!clock) return report();
  // "the next enemy that hits you" / "the first creature that hits you" — once.
  const once = /^the (?:next|first)$/i.test(quant.trim());
  const subject = /^creature/i.test(noun) ? 'a creature' : 'an enemy';
  // 0.8.318 (round 3, Cosmic Vengeance): "takes cold, psychic, or radiant damage (your choice with each hit) equal to your
  // Charisma modifier" — the type is the owner's pick at each hit. Read with the first type, then offered as a choice
  // among the printed ones (a seat that can be asked picks; every automatic path takes the first printed type, the
  // engine's convention for a printed list of damage types).
  const TYPE_WORDS = DAMAGE_TYPE_WORDS.join('|');
  const typeChoice = new RegExp(String.raw`^((?:${TYPE_WORDS})(?:\s*,\s*(?:${TYPE_WORDS}))*\s*,?\s*or\s+(?:${TYPE_WORDS}))\s+damage\s+\(your choice(?:\s+(?:with|on|for)\s+each\s+hit|\s+each\s+time)?\)\s*(.*)$`, 'i').exec(rest.trim());
  const choiceTypes = typeChoice ? typeChoice[1].toLowerCase().split(/\s*,\s*|\s+/).map(t => t.trim()).filter(t => t && t !== 'or') : null;
  const tail = (typeChoice ? `${choiceTypes![0]} damage ${typeChoice[2]}` : rest).replace(/\b(?:that|the) (?:creature|enemy|attacker)\b/gi, 'it');
  const rewritten = `${once ? 'the next time' : 'whenever'} ${subject}${within} ${/^attack/i.test(verb) ? 'attacks' : 'hits'} you${withPhrase}, it ${/^takes?$/i.test(verb2) ? 'takes' : verb2.toLowerCase()} ${tail}`;
  const before = effects.length;
  const beforeNotes = notAutomated.length;
  const taken = triggerSentence(rewritten, cctx, effects, notAutomated);
  const grant = effects.slice(before).find(e => e.kind === 'grantTrigger');
  // Fail closed on a body the grammar only partly read ("takes 10 damage OF THAT TYPE" — Shielding Element, whose
  // type is the resistance the seat picked): an untyped 10 is not what the card deals.
  if (!taken || !grant || notAutomated.length > beforeNotes) { effects.length = before; notAutomated.length = beforeNotes; return report(); }
  if (choiceTypes && grant.kind === 'grantTrigger') {
    const body = grant.trigger.then.effects ?? [];
    const at = body.findIndex(e => e.kind === 'damage' && e.damage.type.length === 1 && e.damage.type[0] === choiceTypes[0]);
    if (at < 0) { effects.length = before; notAutomated.length = beforeNotes; return report(); }
    const dmg = body[at] as Extract<Effect, { kind: 'damage' }>;
    body.splice(at, 1, { kind: 'choose', who: 'self', then: [], options: choiceTypes.map(t => ({ label: `${t} damage`, then: [{ ...dmg, damage: { ...dmg.damage, type: [t] } }] })) });
  }
  // The hit is answered once, after it resolves. A no-action trigger with no phase answers BOTH passes of the hit
  // event (the defender's interrupt window and the reaction after the damage), and the attacker would burn twice.
  if (grant.kind === 'grantTrigger' && grant.trigger.when === 'hit') grant.trigger.filter = { ...grant.trigger.filter, phase: 'reaction' };
  // E1 fix round: "each creature that ATTACKS you takes 8 fire damage" (Warlock's Wrath, Chaotic Defense) answers the
  // attack once it is made — hit or miss — the event a readied "when an enemy attacks me" listens to (`afterAttack`,
  // who 'enemy': the owner is the one attacked). Read as `attacked`, a no-action trigger answered in the interrupt
  // pass before the roll, and a minion took the fire and died without ever rolling its attack.
  if (grant.kind === 'grantTrigger' && grant.trigger.when === 'attacked') grant.trigger = { ...grant.trigger, when: 'afterAttack', who: 'enemy' };
  if (second) {
    // The joined clause answers another creature's hit ("… that hits an ALLY within 5 squares of you"): read the
    // same way when it is about YOU; otherwise reported whole.
    const again = `${clockText ? `${clockText}, ` : ''}${second}`;
    if (!retaliationSentence(again, ctx, effects, notAutomated)) notAutomated.push(norm(second).replace(/[.]+$/, ''));
  }
  return true;
}

/** Coverage batch 3b: every effect of a trigger's body lands on the creature whose event fired it (the attacker) — a
 *  retaliation, which follows the attack; an answer that touches the user (a defense against that attack) does not. */
export function onAttackerOnly(effects: Effect[]): boolean {
  return effects.length > 0 && effects.every(e => { const w = (e as { who?: EffectWho }).who; return w === 'target' || w === 'triggering'; });
}

/** Coverage batch 3b: a body answering an ALLY's miss names the attacker as "the enemy" / "it" (read as `target`), which the
 *  engine aims at the ally on that event; the attacker is the event's `triggering` creature. */
export function aimAtAttacker(effects: Effect[]): void {
  for (const e of effects) if ((e as { who?: EffectWho }).who === 'target') (e as { who?: EffectWho }).who = 'triggering';
}

/** Coverage batch 3b: the event-subject retaliation — "<any|each|an|the first> [adjectives] <enemy|creature|foe|attacker>
 *  [qualifiers] that <hits|misses|hits or misses|attacks> you [with …] <takes|is|falls|grants|gains …> …". */
const EVENT_SUBJECT_ON_ME = /^(any|each|every|an?|the first|the next)\s+((?:[a-z'-]+\s+){0,3}?)(enem(?:y|ies)|creatures?|foes?|attackers?)((?:\s+(?!that\b|who\b)[a-z0-9'-]+){0,8}?)\s+(?:that|who)\s+(hits or misses|hits|misses|attacks)\s+you\b((?:\s+(?:with|using|during|while|from)\s+[^,]*?)?)\s+(takes?|is|falls?|grants?|gains?|suffers?|provokes?)\s+(.+)$/i;

/**
 * Coverage batch 3b ("retaliation heads"): a STANDING retaliation said about its attacker — "Any enemy that hits you with a
 * ranged attack takes 1d12 fire damage" (Firebird), "An enemy with combat advantage against you that hits you takes 2
 * necrotic damage" (Evil Eye Fetish), "The first enemy that hits you during an encounter takes …" (Counterstrike Armor) — as
 * the head the trigger grammar reads: "Whenever an enemy … hits you …, it takes …" (the first / next one: "The first time
 * …"). For the feature compiler, whose standing sentences have no clock of their own (the power path's clocked sentences
 * are `retaliationSentence`'s). The head reader vouches for every word of the attacker's phrase or refuses it. Null when the
 * sentence is not this shape.
 */
/**
 * 0.8.330 (Challenge-Seeking Weapon, two Artificer seatings; six items print it): the hit printed AFTER its extra damage —
 * "You deal 1d6 extra damage when you hit enemies that are at maximum hit points with this weapon." — is the trigger
 * "When you hit an enemy that is at maximum hit points with this weapon, you deal 1d6 extra damage." Only that shape:
 * an amount of EXTRA damage the user deals, a hit by the user after it, and no clock in the sentence (a clock printed at
 * the end — "… until the end of your next turn" — would belong to the bonus, not the hit). Plural victims read singular.
 */
export function extraDamageTailAsHead(sentence: string): string | null {
  const s = sentence.trim().replace(/[.]+$/, '');
  if (/\buntil\b|\bsave ends\b/i.test(s)) return null;
  const m = /^you deal (\d+d\d+|\d+\s*\[\s*W\s*\]|\d+) extra ((?:[a-z]+ )?)damage (when(?:ever)?) you (hit|score a critical hit against) (.+)$/i.exec(s);
  if (!m) return null;
  const victim = m[5]
    .replace(/^enemies\b/i, 'an enemy').replace(/^creatures\b/i, 'a creature').replace(/^targets\b/i, 'a target')
    .replace(/\b(that|who) are at\b/i, '$1 is at');
  return `${m[3][0].toUpperCase()}${m[3].slice(1).toLowerCase()} you ${m[4].toLowerCase()} ${victim}, you deal ${m[1]} extra ${m[2]}damage.`;
}

/**
 * 0.8.363 (E, 95lkHNlq: "once marked, it's not prompting me to apply 'marked scourge' damage").
 * Marked Scourge: "Once per round, you can add your Wisdom modifier to your damage roll against an enemy marked by you."
 * Adding an ability modifier to the damage roll against a creature is extra damage when the attack hits it; written as the
 * hit head the trigger grammar reads: "Once per round, when you hit an enemy marked by you, you deal extra damage equal
 * to your Wisdom modifier." Only the plain form (an ability modifier, "your damage roll(s)", a creature after "against").
 */
export function addAbilityToDamageAsHit(sentence: string): string | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  if (/\buntil\b|\bsave ends\b/i.test(s)) return null;
  const m = /^((?:once|twice) per (?:round|turn|encounter),? )?you (?:can|may) add your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier to (?:your|the) damage rolls? (?:against|of attacks against|for attacks against) ((?:an?|any|each|one) [a-z' -]+?)$/i.exec(s);
  if (!m) return null;
  const freq = m[1] ? `${m[1].replace(/,?\s*$/, '')}, ` : '';
  const head = freq ? `${freq[0].toUpperCase()}${freq.slice(1)}when` : 'When';
  return `${head} you hit ${m[3]}, you deal extra damage equal to your ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()} modifier.`;
}

export function retaliationAsHead(sentence: string): string | null {
  const s = sentence.trim().replace(/[.]+$/, '');
  const m = EVENT_SUBJECT_ON_ME.exec(s);
  if (!m) return null;
  const [, quant, adj, noun, quals, verb, tail, verb2, rest] = m;
  const n = noun.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
  const phrase = `${adj}${n}${quals}`.replace(/\s+/g, ' ').trim();
  const v2 = verb2.toLowerCase().replace(/^(take|fall|grant|gain|suffer|provoke)$/, '$1s');
  return `${/^the (?:first|next)$/i.test(quant) ? 'The first time' : 'Whenever'} ${/^[aeiou]/i.test(phrase) ? 'an' : 'a'} ${phrase} ${verb.toLowerCase()} you${tail}, it ${v2} ${rest}.`;
}

/** Coverage batch 3b: a head about another creature's attack on the user ("an adjacent enemy hits you", "an enemy's attack
 *  misses you", "you are hit by …"), up to the head's comma. */
const ENEMY_ON_ME_HEAD = /^(?:whenever|when|each time|every time|any time|the first time|the next time)\s+(?:(?:an?|any|each|every|one|another|the) [^,]*?\b(?:enem(?:y|ies)|creatures?|attackers?|foes?|target)(?:'s? (?:[a-z]+ )?attack)?\b[^,]*?\b(?:hits?|miss(?:es)?|attacks?|damages?|targets?|against) (?:you|(?:an?|any|one|each|your) (?:of your )?all(?:y|ies)|one of your allies)\b|you are (?:hit|missed|attacked|damaged)\b|(?:an?|any|one|your) all(?:y|ies)\b[^,]*?\b(?:is|are) (?:hit|missed|attacked)\b)[^,]*,/i;

/**
 * Coverage batch 3b ("retaliation heads"): an answer to another creature's attack hung off a first clause — "Until the end of
 * your next turn, you have partial concealment, AND WHEN AN ADJACENT ENEMY HITS YOU WITH AN ATTACK, that enemy takes 5
 * psychic damage" (Ebony Razors), "Until the end of the encounter, you gain a +4 power bonus to AC, and whenever an enemy hits
 * you with a melee attack, that enemy takes 10 cold damage after the attack, and you then teleport it up to 4 squares as a
 * free action" (Armor of the Void). The clause splitter cut the trigger off its first clause AND cut its body at the next
 * "and" (the teleport would have been made at once); the trigger's head was reported and its body taken back. Here the
 * sentence is cut at the joiner: the first part keeps its own reading, and the trigger — from its head to the sentence's end
 * — is read by `triggerSentence` under the clock the sentence opened with (else the line's). When the trigger does not read,
 * nothing is kept and the sentence goes the way it went.
 */
function joinedTriggerSentence(sentence: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): boolean {
  const s = norm(sentence).replace(/[.]+$/, '').trim();
  const j = /,\s*and\s+(?=(?:whenever|when|each time|every time|any time|the first time|the next time)\s)/i.exec(s);
  if (!j) return false;
  const first = s.slice(0, j.index).trim();
  const trig = s.slice(j.index + j[0].length).trim();
  if (!ENEMY_ON_ME_HEAD.test(trig) || !first) return false;
  const lead = /^(?:(?:in addition|additionally|also),?\s*)?((?:until|while|for the rest of|as long as)\b[^,]{2,90}?),\s*/i.exec(first);
  const clock = lead ? durationFrom(lead[1], ctx) : null;
  if (lead && !clock) return false;
  const tctx: EffectTextCtx = clock ? { ...ctx, lineDuration: clock } : ctx;
  const grant: Effect[] = [];
  const grantNotes: string[] = [];
  if (!triggerSentence(trig, tctx, grant, grantNotes) || !grant.some(e => e.kind === 'grantTrigger')) return false;
  for (const clause of splitClauses(first)) parseClause(clause, ctx, effects, notAutomated);
  effects.push(...grant);
  notAutomated.push(...grantNotes);
  return true;
}

/**
 * 0.8.317 (E1 — the 0.8.309 residual, Spirit of the Ram): "Each target can charge an enemy as a free action, with a
 * +4 power bonus to the attack roll and a +5 bonus to the damage roll. IF THE CHARGE ATTACK HITS, THE TARGET PUSHES
 * THE ENEMY 3 SQUARES." The second sentence is about the outcome of the charge the first one made — its own subject
 * is the CHARGER ("the target" of the shaman's burst) and its object is the creature charged ("the enemy"). It rides
 * that charge (`Effect.charge.onHit`), read from the charger's side: the charger is "you", the charged creature "the
 * target". The charge may sit inside the granted action the first sentence built. With no charge before it, or a body
 * the grammar cannot take whole, the sentence is reported as it was.
 */
const CHARGE_HIT_SENTENCE = /^if (?:the|that|this|its|his or her|their) charge(?: attack)? hits(?: the enemy| its target| the target)?,\s*(.+?)\.?$/i;
function chargeHitSentence(sentence: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): boolean {
  const s = norm(sentence).trim();
  const m = CHARGE_HIT_SENTENCE.exec(s);
  if (!m) return false;
  let host: Extract<Effect, { kind: 'charge' }> | null = null;
  for (let i = effects.length - 1; i >= 0 && !host; i--) {
    const e = effects[i];
    if (e.kind === 'charge') host = e;
    else if (e.kind === 'grantedAction') host = [...e.effects].reverse().find((x): x is Extract<Effect, { kind: 'charge' }> => x.kind === 'charge') ?? null;
  }
  if (!host) return false;
  // The charger's side: the grant's subject is "you", the creature charged is "the target".
  const body = m[1]
    .replace(/^(?:the target|each target|it|that ally|the ally|the creature|that creature|he or she|they)\s+/i, 'you ')
    .replace(/\b(?:the|that) (?:enemy|creature it charged|charged creature)\b/gi, 'the target')
    .replace(/^you (push|pull|slide|knock|deal|make|shift|mark)(?:es|s)\b/i, 'you $1');
  const r = parseEffectText(body, { ...ctx, who: 'hit' });
  if (!r.effects.length || r.notAutomated.length) { notAutomated.push(s.replace(/[.]+$/, '')); return true; }
  host.onHit = [...(host.onHit ?? []), ...r.effects];
  return true;
}

/**
 * 0.8.318 (owed round, Cosmic Vengeance): "Until the end of the encounter, an enemy within 5 squares of you that hits you
 * with an attack takes cold, psychic, or radiant damage (your choice with each hit) equal to your Charisma modifier. IF
 * THAT HIT WAS ALSO A CRITICAL HIT, THE ENEMY ALSO TAKES ONGOING 5 DAMAGE OF THE CORRESPONDING TYPE (SAVE ENDS)." The
 * second sentence rides the answer the first one granted (the latest granted trigger on a hit), gated on that hit having
 * been a critical hit (`Predicate 'triggeringCrit'` — the hit event carries its outcome to the answer). "Of the
 * corresponding type" is the type the owner picked for that hit: the rider goes into every branch of the pick, typed as
 * the branch is (a single typed packet with no pick takes its one type). Anything else is reported whole, as before.
 */
const CRIT_FOLLOW_UP_SENTENCE = /^if (?:that|the|this) hit (?:was|is) (?:also )?a critical hit,\s*(.+?)\.?$/i;
function critFollowUpSentence(sentence: string, effects: Effect[], notAutomated: string[]): boolean {
  const s = norm(sentence).trim();
  const m = CRIT_FOLLOW_UP_SENTENCE.exec(s);
  if (!m) return false;
  const grant = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger' && e.trigger.when === 'hit');
  if (!grant) return false;
  const report = (): boolean => { notAutomated.push(s.replace(/[.]+$/, '')); return true; };
  const on = /^(?:the (?:enemy|creature|attacker)|it|that (?:enemy|creature))(?: also)? takes ongoing (\d+) damage of the (?:corresponding|same|chosen) type \(save ends\)$/i.exec(m[1].trim());
  if (!on) return report();
  const amount = parseInt(on[1], 10);
  const body = grant.trigger.then.effects ?? [];
  const typed = (list: Effect[]): string | null => {
    const d = list.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && e.damage.type.length === 1);
    return d ? d.damage.type[0] : null;
  };
  const rider = (type: string): Effect => ({ kind: 'when', predicate: { kind: 'triggeringCrit' }, then: [{ kind: 'ongoing', amount, type, who: 'target' }] });
  const pick = body.find((e): e is Extract<Effect, { kind: 'choose' }> => e.kind === 'choose' && !!e.options?.length);
  if (pick) {
    const types = pick.options!.map(o => typed(o.then));
    if (types.some(t => !t)) return report();
    pick.options!.forEach((o, i) => o.then.push(rider(types[i]!)));
    return true;
  }
  const one = typed(body);
  if (!one) return report();
  body.push(rider(one));
  return true;
}

/**
 * 0.8.318 (round 3): a sentence that happens at a TURN BOUNDARY — "At the start of the target's next turn, you slide
 * the target 2 squares." (Maddening Whispers), "At the start of your next turn, each ally adjacent to you gains 5
 * temporary hit points." (Myrmidon Formation), "…, and the target takes acid damage equal to your Strength modifier at
 * the start of its next turn." (Acid Claw). The clause grammar applied the body the moment the power resolved: the
 * head was noted, or not even that ("At the start of your next turn" is all filler words; "at the end of its next
 * turn" reads as a clock, and an instant effect ignores its clock). The body now waits for the boundary: it is the
 * aftereffect of a marker on the creature it concerns, whose clock ends there (`endCondition` runs a clock's
 * aftereffect as the effect's source against the holder). "Next" is the clock's own arming rule — said on that
 * creature's own turn, it is the turn after.
 *
 * Read whole or not at all: a body the grammar reads with nothing left over, that does not hang on a condition ("…if
 * any creatures are within 2 squares of it" — Echoing Threat), offers no alternative ("…or you regain the use of an
 * encounter power" — Mental Haven), names no area that is gone by then (a zone, a burst), uses no power then, and keeps
 * its subject ("each enemy marked by you that is not adjacent to you" was read as you; "you slide 1 square" is you
 * moving, not the target). A leading boundary without "next" ("At the start of its turn, …", "At the start of each of
 * your turns, …") repeats for a clock the sentence does not state — reported whole, as is a leading body that fails
 * the reading. A TRAILING boundary is only this reader's when its body reads; the retiming sentences ("The grab ends
 * automatically at the end of your next turn") and the conditional ones stay with the readers after this one.
 */
const BOUNDARY_WHOSE = String.raw`your|its|his or her|their|the target's|that target's|the creature's|that creature's|the enemy's|that enemy's`;
/**
 * Coverage batch 1 (trigger.turnBoundary): a boundary that REPEATS — "At the start of its turn, the target must succeed
 * on another Acrobatics check (DC as above) or fall prone again (save ends)." (Fury of Gibbeth), "As a free action at
 * the end of the target's turn, you can teleport the target to a square adjacent to you (save ends)." (Psionic
 * Anchor), "Until the rage ends, at the start of each of your turns, each enemy adjacent to you takes 3 lightning
 * damage." (Vengeful Storm Rage), "At the start of your turn, you …" on a stance card, "In addition, at the start of
 * each of your turns, each ally within 2 squares of you regains 5 hit points." inside a form. Round 3 reported every
 * one of them whole (or, with a clock in front, the clause grammar applied the body ONCE, when the power resolved).
 *
 * The body runs at each such boundary for as long as its clock lasts. It is a trigger the USER holds (the S6 grant, the
 * engine's own repeating-boundary concept): `startOfTurn` / `endOfTurn`, on the user's own turn (`who: 'self'`, the
 * body's "the target" bound to the power's target — `bodyTarget`) or on the target's (`onlySubject: 'target'`), so the
 * body's "you" is always the user and its "the target" always the target, whoever's turn it is. The clock is the
 * sentence's own — a leading or trailing "until …", the line's clock, the stance or form the card entered — or, for a
 * trailing "(save ends)", the TARGET's save: the target carries a labelled effect (`affectedBy`, save ends; "(save
 * ends both)" joins it to the head's condition in one save group) and the user's grant lasts while the target is
 * affected by it (`while affectedBy`, `who: 'target'`, tied to the user). The effect ending early — a save, the stance
 * ending, the encounter's end, the target dropping — ends the repeats with it; a delayed turn keeps the engine's own
 * start- and end-of-turn order. "You can …" and "as a free action" make the answer the user's free action (asked of a
 * seat; the engine's answer is yes).
 *
 * Read whole or not at all: the body passes round 3's tests, and names no group the grammar did not bind ("each
 * bloodied ally", "it and any enemy within 3 squares of it", "one adjacent enemy", "you slide it" after "each enemy"),
 * no action of the target's own ("the target deals …"), and a "(save ends)" that belongs to the body's own condition
 * ("… takes ongoing 10 fire damage (save ends)") leaves the repeat with no clock: reported whole.
 */
function turnBoundarySentence(sentence: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[], formClock: DurationShorthand | null = null): boolean {
  // A power's own lines. A zone's body is its own reader's (the creature in the zone THEN is not the one in it now).
  if (ctx.who !== 'hit' && ctx.who !== 'miss' && ctx.who !== 'effect') return false;
  const s = norm(sentence).replace(/[.]+$/, '').trim();
  // Coverage batch 1 (Vanguard Defense): "Until the stance ends, you gain a +2 power bonus to AC, AND AT THE END OF EACH
  // OF YOUR TURNS while you are conscious, each enemy adjacent to you is marked until the end of your next turn." — a
  // repeat joined to the clause before it. The clause reads on its own; the repeat is this reader's only if it reads.
  {
    const mid = new RegExp(String.raw`^(.+?),\s+and\s+(at the (?:start|end) of each of (?:${BOUNDARY_WHOSE}) turns?\b.+)$`, 'i').exec(s);
    if (mid && !/^(?:in addition|additionally|also|as a free action|at the (?:start|end) of|if)\b/i.test(s)) {
      const fx: Effect[] = [];
      const notes: string[] = [];
      if (!turnBoundarySentence(mid[2], ctx, fx, notes, formClock)) return false;
      const h = parseEffectText(mid[1], ctx);
      effects.push(...h.effects, ...fx);
      notAutomated.push(...h.notAutomated, ...notes);
      return true;
    }
  }
  // Coverage batch 1: a boundary of the target's turn gated on what it did during it or where it stands then.
  if (turnConditionSentence(s, ctx, effects, notAutomated, formClock)) return true;
  // Coverage batch 1: the joiners and the cost in front of a leading boundary — "In addition, at the start of each of
  // your turns, …" (Form of the Verdant Lord), "As a free action at the end of the target's turn, you can …"
  // (Psionic Anchor) — and a leading clock ("Until the rage ends, at the start of each of your turns, …").
  let t = s.replace(/^(?:in addition|additionally|also),?\s+(?=(?:as a free action,?\s+)?at the (?:start|end) of\b|(?:until|while|as long as)\b)/i, '');
  // Coverage batch 3 (step 0): "ON YOUR NEXT TURN you take ongoing 3 psychic damage (save ends)" (Steps on the Purple
  // Stair) — damage the user takes on its next turn begins at that turn's start: the start-of-next-turn marker. It had been
  // read past, so the ongoing damage landed when the power was used and a save that same turn could end it before its
  // first tick. Only a body the user takes; "on your next turn, you can …" (a permission for that turn) is not this.
  t = t.replace(/^(?:on|during) your next turn,?\s+(?=you take\b)/i, 'at the start of your next turn, ');
  const free = /^as a free action,?\s+(?=at the (?:start|end) of\b)/i.exec(t);
  if (free) t = t.slice(free[0].length);
  let clockText: string | null = null;
  const leadClock = /^((?:until|as long as)\b[^,]{2,60}?),\s*(?=at the (?:start|end) of (?:each of )?)/i.exec(t);
  if (leadClock) { clockText = leadClock[1]; t = t.slice(leadClock[0].length); }
  // Coverage batch 1: a boundary that CHECKS a state first — "If no bloodied allies are within 5 squares of you at the
  // start of your turn, the stance ends." (Rallying Lure), "If the target is not prone at the end of its next turn, it
  // takes 10 extra necrotic damage." (Covenant of Repentance). The state is read (`predicateFrom`) or the sentence is
  // reported; the body is a repeat's (joined to the repeat this line already grants at that boundary, the check first)
  // or a "next turn" marker's.
  if (!clockText && !free) {
    const cond = new RegExp(String.raw`^if (.+?) at the (start|end) of (${BOUNDARY_WHOSE}) (next )?turn,\s*(.+)$`, 'i').exec(t);
    if (cond) return conditionalBoundary({ s, state: cond[1], at: cond[2], whose: cond[3], next: !!cond[4], body: cond[5], ctx, effects, notAutomated, formClock });
  }
  const lead = new RegExp(String.raw`^at the (start|end) of (each of )?(${BOUNDARY_WHOSE}) (next |subsequent )?turns?(?:,?\s+((?:until|as long as)\b[^,]{2,60}?))?(?:\s+(while you are (?:still )?conscious))?,\s*(.+)$`, 'i').exec(t);
  let at: string, whose: string, body: string, head: string | null = null;
  let repeatClockText: string | null = null;
  let repeatSave: 'saveEnds' | 'saveEndsBoth' | null = null;
  // "… at the end of each of your turns WHILE YOU ARE CONSCIOUS, …" — the repeat answers only then.
  let qualifier: Predicate | null = null;
  if (lead) {
    at = lead[1]; whose = lead[3]; body = lead[7];
    if (lead[6]) {
      qualifier = predicateFrom(lead[6]);
      if (!qualifier || !(lead[2] || !(lead[4] && /^next/i.test(lead[4])))) { notAutomated.push(s); return true; }
    }
    const next = !!lead[4] && /^next/i.test(lead[4]);
    if (lead[2] || !next) {
      // A REPEAT. Its clock: the one in front or behind the boundary, the body's own trailing "(save ends)", the line's,
      // the stance or form the card entered.
      repeatClockText = clockText ?? lead[5] ?? null;
      if (repeatClockText == null) {
        const se = /\s*\(save ends\)$/i.exec(body);
        if (se) { repeatSave = 'saveEnds'; body = body.slice(0, se.index).trim(); }
      }
    } else if (clockText || lead[5]) { notAutomated.push(s); return true; }
  } else {
    // A lead this reader could not finish ("at the start of each target's turn", a qualifier after the boundary) is
    // left to the readers after it, as it was before the repeat reading.
    if (clockText || free) return false;
    const trail = new RegExp(String.raw`^(?:(.+),\s+and\s+)?(.+?)\s+at the (start|end) of (each of )?(${BOUNDARY_WHOSE}) (next )?turns?(?:\s*\((save ends(?: both)?)\))?$`, 'i').exec(s);
    if (!trail) return false;
    head = trail[1] ?? null; body = trail[2]; at = trail[3]; whose = trail[5];
    if (!/^(?:the target|it|you|each|any|all|one|he or she)\b/i.test(body)
      || /\b(?:ends?|lasts?|expires?|persists?|continues?|remains?|disappears?|returns?|reappears?)\b/i.test(body)) return false;
    const next = !!trail[6] && !trail[4];
    if (!next) {
      // A trailing repeat is this reader's only with its own "(save ends)" (a clocked one is the S6 tick's).
      if (!trail[7]) return false;
      repeatSave = /both/i.test(trail[7]) ? 'saveEndsBoth' : 'saveEnds';
      // "(save ends both)" names a head; a lone "(save ends)" after a head could be either's clock.
      if ((repeatSave === 'saveEndsBoth') !== !!head) { notAutomated.push(s); return true; }
    } else if (trail[7]) return false;
    if (repeatSave) head = head ? head.replace(/^(?:in addition|additionally|also),?\s+/i, '') : null;
  }
  const repeat = repeatClockText != null || repeatSave != null || (lead != null && (!!lead[2] || !(lead[4] && /^next/i.test(lead[4]))));
  const targets = !/^your$/i.test(whose);
  const { lineDuration: _line, ...bodyCtx } = ctx;
  // "…must succeed on ANOTHER Acrobatics check (DC as above) or fall prone AGAIN" (Fury of Gibbeth): the check the line
  // made before, with its DC. With none before it the words name nothing and the sentence is reported.
  let sameDc: Extract<Effect, { kind: 'skillCheck' }> | null = null;
  if (/\(DC as above\)/i.test(body)) {
    sameDc = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'skillCheck' }> => e.kind === 'skillCheck' && (e.dc != null || !!e.dcText)) ?? null;
    if (!sameDc) { notAutomated.push(s); return true; }
    body = body.replace(/\banother (\w+) check\b/i, (_a, skill: string) => `${/^[aeiou]/i.test(skill) ? 'an' : 'a'} ${skill} check`)
      .replace(/\s*\(DC as above\)/i, '').replace(/\s+again$/i, '');
  }
  const read = parseEffectText(body, bodyCtx);
  if (sameDc) {
    const check = read.effects.find((e): e is Extract<Effect, { kind: 'skillCheck' }> => e.kind === 'skillCheck');
    if (check && check.skill.toLowerCase() === sameDc.skill.toLowerCase() && check.dc == null && !check.dcText) {
      if (sameDc.dc != null) check.dc = sameDc.dc;
      if (sameDc.dcText) check.dcText = sameDc.dcText;
    } else read.notAutomated.push(body);
  }
  const readable = boundaryBodyReadable(body, read, repeat, repeatSave != null);
  if (head && repeatSave !== 'saveEndsBoth') {
    const h = parseEffectText(head, ctx);
    effects.push(...h.effects);
    notAutomated.push(...h.notAutomated);
  }
  if (!readable) {
    notAutomated.push(head ? `${repeatSave === 'saveEndsBoth' ? `${head}, and ` : ''}${body} at the ${at.toLowerCase()} of ${whose} ${repeat ? 'turns' : 'next turn'}` : s);
    return true;
  }
  const bodyFx: Effect[] = qualifier ? [{ kind: 'when', predicate: qualifier, then: read.effects }] : read.effects;
  if (repeat) return repeatBoundary({ s, at, targets, body, head, free: !!free, clockText: repeatClockText, save: repeatSave, formClock, ctx, read: bodyFx, effects, notAutomated });
  const holder: EffectWho = targets || /\b(?:the target|it|its|him or her|he or she)\b/i.test(body) ? 'target' : 'self';
  const clock: DurationShorthand = /^start$/i.test(at) ? (targets ? 'sotnt' : 'sont') : (targets ? 'eotnt' : 'eont');
  effects.push({ kind: 'condition', condition: 'custom', duration: clock, who: holder, data: { text: s, pendingEffect: true }, aftereffect: read.effects });
  return true;
}

/** Round 3's tests of a boundary's body (read whole, no condition or alternative left over, no area, no "that
 *  enemy", no mover confusion, its subject kept, nothing that uses a power), and the repeat's own (`repeatBodyHeld`). */
function boundaryBodyReadable(body: string, read: ParsedEffectText, repeat: boolean, borrowedSave: boolean): boolean {
  const whoOf = (e: Effect): EffectWho | undefined => (e as { who?: EffectWho }).who;
  return read.notAutomated.length === 0 && read.effects.length > 0
    && !(/\b(?:if|unless|provided|otherwise|instead)\b/i.test(body) && !read.effects.some(e => e.kind === 'when'))
    && !(/,?\s+or\s+(?:you|the target|it|he or she)\b/i.test(body) && !read.effects.some(e => e.kind === 'choose'))
    && !/\b(?:zone|burst|blast|wall|aura|area)\b/i.test(body)
    && !/\bthat (?:enemy|creature|ally|target)\b|\bthose\b/i.test(body)
    && !/^you (?:slide|push|pull|shift|move|teleport|fly)\s+(?:\d+|one|two|three|a number)\b/i.test(body)
    // Coverage batch 1: the user's OWN movement at the boundary ("you can shift up to your speed + 2 to a square
    // adjacent to the target" — Unavoidable Stalker read as a bare shift of your speed) is reported, not guessed at.
    && !/\byou (?:can |may )?(?:shift|move|teleport|fly|run)\b(?!\s+(?:the target|it|them|him or her|each|one|an?|the|that)\b)/i.test(body)
    && (/^you\b/i.test(body) || !read.effects.some(e => whoOf(e) === 'self') || read.effects.every(e => e.kind === 'endEffects'))
    && !read.effects.some(e => e.kind === 'usePower' || e.kind === 'rollTable' || e.kind === 'grantTrigger' || e.kind === 'choose')
    && (!repeat || repeatBodyHeld(body, read.effects, borrowedSave));
}

/**
 * Coverage batch 1 (Dance of Blood): "At the start of your turn, you can slide one adjacent enemy 1 square. You can THEN
 * make a melee basic attack against THAT ENEMY as a free action provided that enemy is within your reach." — the repeat
 * the first sentence granted picks one creature; the "then" sentence acts on the same one. Both become one pick
 * (`choose`, optional) whose list holds the first body (now aimed at the pick) and the second. The basic attack's own
 * legality is its reach ("provided that enemy is within your reach" is the rule restated). Anything else is reported.
 */
const ONE_PICKS = new Set<string>(['oneAdjacentEnemy', 'oneAdjacentCreature', 'oneAllyWithin1']);
function foldThenIntoRepeat(sentence: string, ctx: EffectTextCtx, effects: Effect[]): boolean {
  const last = effects[effects.length - 1];
  if (!last || last.kind !== 'grantTrigger' || (last.trigger.when !== 'startOfTurn' && last.trigger.when !== 'endOfTurn')) return false;
  if (last.trigger.label !== (ctx.sourceLabel ?? ctx.actorName ?? 'effect')) return false;
  const body = last.trigger.then.effects ?? [];
  const first = body[0] as (Effect & { who?: EffectWho }) | undefined;
  if (body.length !== 1 || !first?.who || !(ONE_PICKS.has(first.who) || /^one[A-Z]/.test(first.who))) return false;
  const text = norm(sentence).replace(/[.]+$/, '').replace(/\bthen\s+/i, '').replace(/\s+provided (?:that|the) (?:enemy|creature|target) is within your reach$/i, '');
  if (!/\bthat (?:enemy|creature)\b|\bit\b/i.test(text)) return false;
  const { lineDuration: _line, ...bodyCtx } = ctx;
  const read = parseEffectText(text.replace(/\bthat (enemy|creature)\b/gi, 'the target'), bodyCtx);
  if (read.notAutomated.length || !read.effects.length || !read.effects.every(e => { const w = (e as { who?: EffectWho }).who; return !w || w === 'target'; })) return false;
  last.trigger.then.effects = [{ kind: 'choose', who: first.who, then: [{ ...first, who: 'target' } as Effect, ...read.effects], optional: true }];
  return true;
}

/**
 * Coverage batch 1 (the per-turn conditions): a boundary of the TARGET's turn gated on what it did during that turn or
 * where it stands then —
 *   "Until the end of the encounter, if the target does not attack you during its turn, it takes 10 damage at the end
 *    of its turn." (Sword Duel)
 *   "…, and if the target doesn't move at least 2 squares during its turn, it takes 10 damage at the end of its turn
 *    (save ends)." (Persistent Spheres)
 *   "The target takes 5 lightning damage at the end of its [next] turn if it doesn't move at least 1 square during
 *    its / that turn (save ends)." (Oath of Divine Lightning; "Shifting doesn't count toward this movement." follows)
 *   "The target takes 10 radiant damage if it starts its turn adjacent to you (save ends)." (Glyph of Agony)
 *   "Each time the target starts its turn grabbed by this attack, it takes 10 damage." (Seething Sandstorm Attack)
 * The state is a predicate the boundary checks (`target.attackedMeThisTurn`, `target.movedThisTurn` — the target's own
 * per-turn history — or where it stands); the body and the clock are the repeat's or the next-turn marker's, as in
 * `turnBoundarySentence`. A state or a body the grammar cannot read reports the sentence whole.
 */
function turnConditionSentence(s: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[], formClock: DurationShorthand | null): boolean {
  const COUNT = String.raw`(\d+|one|two|three|four|five)`;
  const DID = String.raw`(attack you|move at least ${COUNT} squares?)`;
  const didPredicate = (what: string, n: string | undefined): Predicate =>
    /^attack/i.test(what) ? { kind: 'not', p: { kind: 'target.attackedMeThisTurn' } }
      : { kind: 'not', p: { kind: 'target.movedThisTurn', atLeast: SQUARE_WORDS[(n ?? '1').toLowerCase()] ?? parseInt(n ?? '1', 10) } };
  const standPredicate = (state: string): Predicate | null => {
    const st = state.trim().toLowerCase();
    if (/^grabbed by (?:this (?:attack|power)|you)$/.test(st)) return { kind: 'target.grabbedByMe' };
    return predicateFrom(`the target is ${st}`);
  };
  let head: string | null = null, body: string, at: 'start' | 'end', predicate: Predicate | null;
  let next = false, clockText: string | null = null, save = false, eachTime = false;
  const a = new RegExp(String.raw`^(?:(.+?),\s+and\s+)?(?:(until [^,]+?),\s*)?if (?:the target|it) (?:does not|doesn't|did not) ${DID} during (?:its|that) turn,\s*((?:it|the target) .+?) at the end of (its|its next|that) turn(?:\s*\((save ends)\))?$`, 'i').exec(s);
  const b = a ? null : new RegExp(String.raw`^(?:(.+?),\s+and\s+)?((?:the target|it) .+?) at the end of (its|its next) turn if it (?:does not|doesn't) ${DID} during (?:its|that) turn(?:\s*\((save ends)\))?$`, 'i').exec(s);
  // 0.8.330 (Conflicted Emotions): "The target takes psychic damage equal to your Wisdom modifier if it ends its NEXT turn
  // adjacent to one of its allies" — once, at that turn's end (the next-turn marker below); it compiled as the damage
  // dealt on the hit with the condition read past.
  const c = a || b ? null : /^(?:(.+?),\s+and\s+)?((?:the target|it) takes .+?) if it (starts|ends) its (next )?turn (.+?)(?:\s*\((save ends)\))?$/i.exec(s);
  const d = a || b || c ? null : /^each time (?:the target|it) (starts|ends) its turn (.+?),\s*(.+)$/i.exec(s);
  if (a) {
    head = a[1] ?? null; clockText = a[2] ?? null; predicate = didPredicate(a[3], a[4]); body = a[5]; at = 'end';
    next = /next|that/i.test(a[6]); save = !!a[7];
  } else if (b) {
    head = b[1] ?? null; body = b[2]; next = /next/i.test(b[3]); predicate = didPredicate(b[4], b[5]); save = !!b[6]; at = 'end';
  } else if (c) {
    head = c[1] ?? null; body = c[2]; at = /^start/i.test(c[3]) ? 'start' : 'end'; next = !!c[4]; predicate = standPredicate(c[5]); save = !!c[6];
    // Where it stands is this reader's only when it reads ("… if it ends its turn in the zone" is the zone's).
    if (!predicate) return false;
  } else if (d) {
    at = /^start/i.test(d[1]) ? 'start' : 'end'; predicate = standPredicate(d[2]); body = d[3]; eachTime = true;
    if (!predicate) return false;
  } else return false;
  if (head) {
    const h = parseEffectText(head, ctx);
    effects.push(...h.effects);
    notAutomated.push(...h.notAutomated);
  }
  const whole = head ? s.slice(s.indexOf(head) + head.length).replace(/^,\s+and\s+/i, '') : s;
  const { lineDuration: _line, ...bodyCtx } = ctx;
  const read = parseEffectText(body, bodyCtx);
  if (!predicate || (next && (save || clockText)) || !boundaryBodyReadable(body, read, !next, false)) { notAutomated.push(whole); return true; }
  const guarded: Effect = { kind: 'when', predicate, then: read.effects };
  if (next) {
    effects.push({ kind: 'condition', condition: 'custom', duration: at === 'start' ? 'sotnt' : 'eotnt', who: 'target', data: { text: whole, pendingEffect: true }, aftereffect: [guarded] });
    return true;
  }
  // A gated "each time" with no clock of its own lasts the encounter: the gate is what decides each turn.
  const clockFallback: DurationShorthand | null = formClock ?? (eachTime ? 'encounter' : null);
  return repeatBoundary({ s: whole, at, targets: true, body, head: null, free: false, clockText, save: save ? 'saveEnds' : null, formClock: clockFallback, ctx, read: [guarded], effects, notAutomated });
}

/** Coverage batch 1: "Shifting doesn't count toward this movement." (Oath of Divine Lightning) — the moved-squares
 *  check the text just set up counts walked squares only. With no such check before it, it is reported. */
function walkOnlySentence(effects: Effect[]): boolean {
  const mark = (list: Effect[] | undefined): boolean => {
    let hit = false;
    for (const e of list ?? []) {
      if (e.kind !== 'when') continue;
      const p = e.predicate.kind === 'not' ? e.predicate.p : e.predicate;
      if (p.kind === 'target.movedThisTurn') { p.walkOnly = true; hit = true; }
    }
    return hit;
  };
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (e.kind === 'grantTrigger' && mark(e.trigger.then.effects)) return true;
    if (e.kind === 'condition' && e.data?.pendingEffect && mark(e.aftereffect)) return true;
  }
  return false;
}

/** Coverage batch 1: "If <state> at the start / end of <whose> [next] turn, <body>" (see `turnBoundarySentence`). */
function conditionalBoundary(r: { s: string; state: string; at: string; whose: string; next: boolean; body: string; ctx: EffectTextCtx; effects: Effect[]; notAutomated: string[]; formClock: DurationShorthand | null }): boolean {
  const { s, ctx, effects, notAutomated } = r;
  const predicate = predicateFrom(r.state);
  const { lineDuration: _line, ...bodyCtx } = ctx;
  const read = parseEffectText(r.body, bodyCtx);
  if (!predicate || !boundaryBodyReadable(r.body, read, !r.next, false)) { notAutomated.push(s); return true; }
  const targets = !/^your$/i.test(r.whose);
  const guarded: Effect = { kind: 'when', predicate, then: read.effects };
  if (r.next) {
    const holder: EffectWho = targets || /\b(?:the target|it|its|him or her|he or she)\b/i.test(r.body) ? 'target' : 'self';
    const clock: DurationShorthand = /^start$/i.test(r.at) ? (targets ? 'sotnt' : 'sont') : (targets ? 'eotnt' : 'eont');
    effects.push({ kind: 'condition', condition: 'custom', duration: clock, who: holder, data: { text: s, pendingEffect: true }, aftereffect: [guarded] });
    return true;
  }
  // The check rides the repeat this line already grants at the same boundary, ahead of its body ("If no bloodied allies
  // are within 5 squares of you at the start of your turn, the stance ends" is judged before anyone is healed).
  const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
  const when = /^start$/i.test(r.at) ? 'startOfTurn' : 'endOfTurn';
  const host = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger' && e.trigger.when === when
    && e.trigger.label === label && (targets ? e.trigger.filter?.onlySubject === 'target' : e.trigger.who === 'self' && !e.trigger.filter));
  if (host) {
    host.trigger.then.effects = [guarded, ...(host.trigger.then.effects ?? [])];
    return true;
  }
  return repeatBoundary({ s, at: r.at, targets, body: r.body, head: null, free: false, clockText: null, save: null, formClock: r.formClock, ctx, read: [guarded], effects, notAutomated });
}

/** Coverage batch 1: the repeat body's subjects are the ones the words name — a group the words print ("each …",
 *  "every …", "all …") is a group the effects bind, "any" and "it and …" are never guessed at, "one <creature>" is a
 *  pick, a "the target" the effects use is one the words say (not a group's "it"), and the target never acts ("the
 *  target deals …"). Every timed effect in it carries its own printed clock; under a borrowed "(save ends)" the body is
 *  instant (a "(save ends)" after a condition or ongoing damage is that effect's own — the repeat then has none). */
const REPEAT_INSTANT = new Set<Effect['kind']>(['damage', 'heal', 'forcedMove', 'teleport', 'knockProne', 'skillCheck', 'save', 'endEffects']);
function repeatBodyHeld(body: string, read: Effect[], borrowedSave: boolean): boolean {
  if (borrowedSave && !read.every(e => REPEAT_INSTANT.has(e.kind))) return false;
  if (read.some(e => !REPEAT_INSTANT.has(e.kind) && !(e as { duration?: unknown }).duration)) return false;
  const whos = read.map(e => (e as { who?: EffectWho }).who).filter((w): w is EffectWho => !!w);
  if (/\bany\b|^(?:it|the target|he or she) and\b/i.test(body)) return false;
  // "your ally WITH THE FEWEST hit points above 0" (Horn of Life) is not any ally the engine would pick.
  if (/\ball(?:y|ies)\s+(?:with|who|that|whose|of your choice)\b/i.test(body)) return false;
  if (/^(?:the target|it|he or she)\s+(?:deals|makes|attacks|slides|pushes|pulls|shifts|moves|uses)\b/i.test(body)) return false;
  const group = /\b(?:each|every|all)\s+(?:[a-z]+\s+)?(?:enem(?:y|ies)|all(?:y|ies)|creatures?|targets?)\b/i.test(body);
  if (group && !whos.some(w => /^(?:each|all)/i.test(w))) return false;
  // An adjective the group's who does not carry (only "bloodied" is bound: `eachBloodiedAllyWithin5`).
  if (/\beach\s+(?!enem|all|creature|target)([a-z]+)\s+(?:enem|all|creature)/i.test(body)
    && !(/\beach\s+bloodied\s+/i.test(body) && whos.some(w => /Bloodied/.test(w)))) return false;
  if (/\bone\s+(?:adjacent\s+)?(?:enemy|ally|creature)\b/i.test(body) && !whos.some(w => /^one/i.test(w))) return false;
  const saysTarget = /\b(?:the target|him or her|he or she)\b/i.test(body) || (!group && /\b(?:it|its)\b/i.test(body));
  if (whos.includes('target') && !saysTarget) return false;
  return true;
}

/** Coverage batch 1: the grant a repeating boundary compiles to (see `turnBoundarySentence`). */
function repeatBoundary(r: { s: string; at: string; targets: boolean; body: string; head: string | null; free: boolean; clockText: string | null; save: 'saveEnds' | 'saveEndsBoth' | null; formClock: DurationShorthand | null; ctx: EffectTextCtx; read: Effect[]; effects: Effect[]; notAutomated: string[] }): boolean {
  const { s, ctx, effects, notAutomated } = r;
  const report = (): boolean => { notAutomated.push(s); return true; };
  const clock: DurationShorthand | null = r.clockText != null ? durationFrom(r.clockText, ctx) : r.save ? null : ctx.lineDuration ?? r.formClock ?? null;
  if (!clock && !r.save) return report();
  // A body about the power's target on the USER's own turn keeps that target; one about no target on the target's turn
  // needs none.
  const aboutTarget = /\b(?:the target|it|its|him or her|he or she)\b/i.test(r.body);
  if (r.save && !r.targets && !aboutTarget) return report();
  const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
  const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
  const optional = r.free || /^you (?:can|may)\b/i.test(r.body) || /\bas a free action\b/i.test(r.body);
  const cost: TriggerDef['actionCost'] = optional ? 'free' : 'none';
  const trigger: TriggerDef = {
    when: /^start$/i.test(r.at) ? 'startOfTurn' : 'endOfTurn',
    who: r.targets ? 'any' : 'self',
    ...(r.targets ? { filter: { onlySubject: 'target' as const } } : {}),
    ...(!r.targets && aboutTarget ? { bodyTarget: 'powerTarget' as const } : {}),
    then: { effects: r.read }, actionCost: cost, auto: cost === 'none', label,
    feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
  };
  if (!r.save) {
    effects.push({ kind: 'grantTrigger', trigger, duration: clock!, who: 'self' });
    return true;
  }
  const tag = label.toLowerCase();
  if (r.save === 'saveEndsBoth') {
    // "In addition, the target is weakened, and you regain 10 hit points at the start of each of the target's turns
    // (save ends both)." (Stolen Vigor): the head's one condition and the repeat share one save.
    const h = parseEffectText(r.head ?? '', { ...ctx, lineDuration: undefined });
    const conds = h.effects.filter((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition' && (e.who ?? 'target') === 'target' && e.condition !== 'custom');
    const single = /^(?:the target|it) is (\w+)$/i.exec((r.head ?? '').trim());
    const kind = single ? (CONDITION_WORDS[single[1].toLowerCase()] ?? null) : null;
    if (!kind || h.effects.length > 1 || (conds.length === 1 && conds[0].condition !== kind)) return report();
    effects.push({ kind: 'saveGroup', conditions: [kind], effects: [{ kind: 'affectedBy', label: tag, duration: 'saveEnds', who: 'target' }], who: 'target' });
  } else {
    effects.push({ kind: 'affectedBy', label: tag, duration: 'saveEnds', who: 'target' });
  }
  effects.push({ kind: 'grantTrigger', trigger, duration: { kind: 'while', state: 'affectedBy', who: 'target', label: tag }, who: 'self' });
  return true;
}

/**
 * S6 (stance.entry, condition.custom): a trigger sentence under a clock — "Until the stance ends, whenever an
 * enemy hits you with a melee attack, it must make a saving throw or fall prone." (Silver Flame's Embrace),
 * "Until the stance ends, whenever you hit an enemy with a melee basic attack using a weapon, …" (Defend the
 * Line), "While affected by shade venom, the target takes 5 poison damage at the start of its turn." (Shade
 * Venom — a tick on the TARGET's turn, granted to the target), "Until the end of the encounter, whenever an
 * enemy in the aura takes damage from an attack, …". The trigger is granted for the clock (`grantTrigger`), and
 * the engine offers it like a feature's until the clock ends. A sentence with no clock of its own and none on
 * the line is left to the clause grammar (a feature's trigger sentences have their own compiler).
 */
function triggerSentence(sentence: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): boolean {
  // 0.8.330 (Mark of the Vigilante): a BULLETED item of a stance's benefit list ("Until the stance ends, you gain the
  // following benefits. * Whenever you hit an enemy with a melee or ranged attack, you can mark the enemy …") — the list
  // glyph is punctuation, and the head below starts at the trigger word.
  let s = norm(sentence).replace(/[.]+$/, '').replace(BULLET_HEAD, '').trim();
  let clock: DurationShorthand | null = null;
  // GRIND w14 (resource.usage): the BUDGET word in front of the trigger head — "Until the rage ends, ONCE PER
  // ROUND when you hit a target with a melee attack, each enemy adjacent to that target takes 10 lightning
  // damage." (Blue Dragon Rage, Rage Drake's Frenzy, Hydra Rage, Dancing Defense, Lashing Rain, Wild Repulsion,
  // Persistence of Blades). It is the trigger's own `filter.oncePerRound | oncePerTurn | oncePerEncounter`,
  // which the engine already keys on `feature ?? label` (engine/triggers.ts:301). Before this the head did not
  // start with a trigger word, the sentence reader gave up, and the CLAUSE grammar then applied the body
  // unconditionally: the rage dealt its 10 lightning damage the instant it was entered, with only the head
  // reported. It may stand on either side of the sentence's leading clock, so it is eaten twice.
  const budget: NonNullable<TriggerDef['filter']> = {};
  const BUDGET_NEXT = String.raw`if|when|whenever|each time|every time|any time|the first time|the next time|until|while|as long as|for the rest of`;
  const eatBudget = (): void => {
    const m = new RegExp(String.raw`^once per (round|turn|encounter),?\s+(?=(?:${BUDGET_NEXT})\b)`, 'i').exec(s);
    if (!m) return;
    const w = m[1].toLowerCase();
    if (w === 'round') budget.oncePerRound = true;
    else if (w === 'turn') budget.oncePerTurn = true;
    else budget.oncePerEncounter = true;
    s = s.slice(m[0].length).trim();
  };
  eatBudget();
  // 0.8.330 (lane pn-wrong-auto-2 — Curse of the Black Frost: "The first time the target moves on each of its turns it
  // takes 1d8 cold damage (save ends)"; Bones of the Earth: "the target takes 10 damage whenever it moves on its turn
  // (save ends)"): damage the TARGET takes when it moves on its own turn, until it saves — a trigger the target carries on
  // its own movement (`moved` on its own turn — `ownTurn`, the holder being the target; "the first time … on each of its turns" is once in each of them) with the
  // save-ends clock it saves against. The clause grammar dealt the 1d8 the moment the curse was laid (no comma after the
  // head, so no head reader took it); Bones of the Earth was noted. Two events ("if it moves or attacks") stay reported.
  {
    const TURN = String.raw`(?:on|during)\s+(?:each of\s+)?(?:its|his or her)(?:\s+own)?\s+turns?`;
    const lead = new RegExp(String.raw`^(the first time|each time|every time|whenever|when|if)\s+(?:the target|it)\s+(moves?|shifts?)\s+(${TURN}),?\s+(?:it|the target)\s+(takes?\s+[^()]+?)\s*\(save ends\)$`, 'i').exec(s);
    const tail = lead ? null : new RegExp(String.raw`^(?:half damage,?\s+)?(?:and\s+)?(?:the target|it)\s+(takes?\s+[^()]+?)\s+(the first time|each time|every time|whenever|when|if)\s+it\s+(moves?|shifts?)\s+(${TURN})\s*\(save ends\)$`, 'i').exec(s);
    const m = lead ? { quant: lead[1], verb: lead[2], body: lead[4] } : tail ? { quant: tail[2], verb: tail[3], body: tail[1] } : null;
    if (m) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      parseClause(`the target ${m.body.replace(/^takes?/i, 'takes')}`, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length > 0 && innerNotes.length === 0 && inner.every(e => e.kind === 'damage' && (e.who ?? 'target') === 'target')) {
        for (const e of inner) (e as { who?: EffectWho }).who = 'self';
        const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
        const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
        effects.push({
          kind: 'grantTrigger',
          trigger: {
            when: 'moved', who: 'self',
            filter: { ownTurn: true, ...(/^shift/i.test(m.verb) ? { moveMode: ['shift' as const] } : {}), ...(/first time/i.test(m.quant) ? { oncePerTurn: true } : {}) },
            then: { effects: inner }, actionCost: 'none', auto: true, label,
            feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
          },
          duration: 'saveEnds',
          who: 'target',
        });
        return true;
      }
      // Half of it ("Half damage" leads a Miss line) is the card's; what the reader cannot take whole is reported.
      if (!/^half damage/i.test(s)) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); return true; }
    }
    // The same damage hung on an event this reader does not take ("the target takes 10 damage if it moves OR ATTACKS on its
    // turn (save ends)" — Trio of Biting Blades) is reported whole: the clause grammar dealt the 10 on the hit.
    const other = /^(half damage,?\s+(?:and\s+)?)?((?:the target|it)\s+takes?\s+[^()]+?\s+(?:the first time|each time|every time|whenever|when|if)\s+it\s+[a-z][^()]*\(save ends\))$/i.exec(s);
    // Only the turn and movement events ("moves or attacks", "does not end its turn adjacent to you", "is not adjacent to
    // that ally" — Dragon's Teeth dealt its damage on the hit, Saga of Rivalry's sentence vanished); an attack event is
    // the target-attack tail reader's (Forced Serenity), and "even if it has more hit points…" is no event at all.
    if (!m && other && /\b(?:if|when|whenever|the first time|each time|every time)\s+it\s+(?:[a-z']+\s+){0,3}?(?:moves?|shifts?|ends?|starts?|is not adjacent)\b/i.test(other[2])) { notAutomated.push(other[2]); return true; }
  }
  /** GRIND w14: a sentence that named a budget FAILS CLOSED — the whole sentence is reported and its body is
   *  never applied by the clause grammar behind this reader's back ("Once per round when a weapon attack hits
   *  with the target, the target of the attack also takes 5 fire damage" — Heat Metal, Shillelagh, Envenomed
   *  Steel, Stonemetal, Storm Weapon, Corroding Weapon, whose head names a WEAPON this power was used on and
   *  no trigger filter can bind). Reporting it is honest; applying the body was a false claim.
   *
   *  It fails closed only for a sentence THIS READER OWNS — one that is still trigger-shaped once the budget and
   *  the clock are off it. A budgeted PERMISSION ("Once per round until the end of the encounter, you can take a
   *  minor action to restore 10 hit points to one ally within 2 squares of you" — Beacon of Penance) is the clause
   *  grammar's to read, and it reads it right; refusing it here would lose a sentence that was already automated. */
  const give = (ok: boolean): boolean => {
    if (ok || Object.keys(budget).length === 0) return ok;
    if (!/^(?:whenever|when|each time|every time|any time|the first time|the next time)\b/i.test(s)) return false;
    notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
    return true;
  };
  const lead = /^(?:(?:in addition|additionally|also),?\s*)?((?:until|while|for the rest of|as long as)\b[^,]{2,90}?),\s*/i.exec(s);
  if (lead) {
    // "While affected by shade venom, …" / "While the target is affected by your thought harvest, …" — the
    // labelled effect's own clock (condition.custom).
    const af = /^while (?:(you|the target|it|he or she) (?:is|are) )?(?:still )?affected by (?:your |the |this |its )?([a-z][a-z' -]{2,40}?)(?: power)?$/i.exec(lead[1].trim());
    const d = af ? { kind: 'while' as const, state: 'affectedBy' as const, who: (af[1]?.toLowerCase() === 'you' ? 'owner' : 'subject') as 'owner' | 'subject', label: af[2].toLowerCase() } : durationFrom(lead[1], ctx);
    if (!d) return give(false);
    clock = d;
    s = s.slice(lead[0].length);
  }
  // Coverage batch 3: "In addition, whenever you hit an enemy with a melee attack, …" (Immolating Fist, Form of the Jungle
  // Lord, Blade of Black Wind) — the joiner in front of a head that has no clock of its own; the clock is the line's, or
  // the one the sentence before it opened (`parseEffectText` carries it).
  s = s.replace(/^(?:in addition|additionally|also|furthermore),?\s+(?=(?:once per (?:round|turn|encounter),?\s+)?(?:whenever|when|each time|every time|any time|the first time|the next time)\b)/i, '');
  // 0.8.353 (T-FIGHTER15 — a user's 0YhMT17RdH5sL2e7pyIg, Unyielding Avalanche: "In addition, any enemy that starts its turn
  // adjacent to you takes 1[W] damage and is slowed until the end of its turn"): the same joiner in front of the turn-boundary
  // head (the aura written as a sentence, `boundary` below). With it in place the head was not seen, and the clause grammar
  // read the body as the USE's own lines — 1[W] to the user and a slow on nobody, once, when the stance was entered.
  s = s.replace(/^(?:in addition|additionally|also|furthermore),?\s+(?=(?:any|each|every|an|a)\s+(?:enemy|creature|ally)\s+(?:that|who)\s+(?:starts|ends|begins)\s+(?:its|his or her|their)\s+turn\b)/i, '');
  eatBudget();
  // Coverage batch 3: a clock printed INSIDE an attack head, before its comma — "The first time any ally hits the target
  // BEFORE THE END OF YOUR NEXT TURN, that ally can spend a healing surge" (Zealous Sanction), "When you hit any enemy before
  // the end of your next turn, …", "If an ally hits the target before the end of your next turn, the target is dazed …"
  // (Resounding War Cry) — the grant's clock. Only such a head may open with "if" (a future hit, not a condition now).
  let headClocked = false;
  if (!clock) {
    // Coverage batch 3b: the same for a head about another creature's attack on the user — "The next time an adjacent enemy
    // hits you BEFORE THE START OF YOUR NEXT TURN, …" (Balance Restored), "The first time an enemy other than the target hits
    // or misses you before the end of your next turn, …" (Bond of Retribution), "If any adjacent creature makes an attack
    // against you and misses before the start of your next turn, …" (Cloak of Thorns).
    const hc = /^((?:whenever|when|each time|every time|any time|the first time|the next time|if)\s+(?:you|(?:you or )?(?:an?|any|each|every|one) all(?:y|ies)|(?:an?|any|each|every|one|another) (?:[a-z'-]+ ){0,6}?(?:enem(?:y|ies)|creatures?|attackers?|foes?)(?:'s? attack)?(?=[^,]*\b(?:hits?|miss(?:es)?|attacks?|damages?|targets?|against) (?:you|(?:an?|any|one|each|your) (?:of your )?all(?:y|ies)|one of your allies)\b))\b[^,]*?)\s+((?:before|until) (?:the )?(?:end|start) of (?:your|its|his or her|the target's) next turn|before the end of (?:the|this) encounter|until the end of (?:the|this) encounter|during this encounter)\s*,\s*/i.exec(s);
    const d = hc ? (/during this encounter/i.test(hc[2]) ? 'encounter' as const : durationFrom(hc[2].replace(/^before/i, 'until'), ctx)) : null;
    if (hc && d) { clock = d; s = `${hc[1]}, ${s.slice(hc[0].length)}`; headClocked = true; }
  }
  clock ??= ctx.lineDuration ?? null;
  // 0.8.330 (Fearsome Fury, Tide of Victory): "when the target makes any attack roll, it takes a penalty to that attack roll
  // equal to the number of your allies adjacent to it" is the counted penalty on its attack rolls (Twisted Eye's, read by
  // the clause grammar), said as a trigger. The target-subject head below would report it whole.
  {
    const cp = /^(?:when|whenever)\s+the target makes (?:any|an) attack roll,\s*it takes a penalty to that (?:attack )?roll (equal to the number of your allies (?:adjacent to|within \d+ squares? of) it)$/i.exec(s);
    if (cp && clock) {
      parseClause(`the target takes a penalty to attack rolls ${cp[1]}`, { ...ctx, lineDuration: clock }, effects, notAutomated);
      return true;
    }
  }
  // 0.8.317 (E1 fix round): "When you teleport the target THIS WAY, it takes 10 psychic damage" (Many Doors Curse) is
  // about a move another sentence of the card grants — no event filter can say "the move that sentence granted". It is
  // reported whole; before, the head was reported and the clause grammar dealt the body every time the power was used.
  if (/^(?:when|whenever|each time|every time|if)\s+you\s+[a-z]+\s+(?:the target|it|them|that creature|that enemy|the creature|the enemy)\s+(?:in\s+)?this way\b/i.test(s)) {
    notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
    return true;
  }
  // 0.8.318 (tracker tJ5w8K3pmwH4uXucoe3B — Specter of Doubt): "Whenever the primary target makes an attack, it
  // takes 10 psychic damage (save ends)." — a SAVE-ENDS effect the target carries: every attack it makes (once per
  // attack, after it resolves: `attackMade` answered by the creature that made it) deals it the body, until it saves.
  // The sentence had been read as its body alone: the damage landed the moment the power hit, the head reported.
  {
    const se = /^(?:whenever|each time|every time) (?:the primary target|the target|it|that creature|that enemy) (?:makes an attack|attacks),\s*(.+?)\s*\(save ends\)$/i.exec(s);
    if (se) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      for (const clause of splitClauses(se[1])) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length && !innerNotes.length) {
        // The creature that attacked holds the trigger, so "it" in the body is its holder (the event's own "target" is
        // whoever it attacked).
        for (const e of inner) {
          const w = (e as { who?: EffectWho }).who;
          if (w == null || w === 'target' || w === 'triggering') (e as { who?: EffectWho }).who = 'self';
        }
        const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
        const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
        effects.push({
          kind: 'grantTrigger',
          trigger: {
            when: 'attackMade', who: 'self', then: { effects: inner }, actionCost: 'none', auto: true, label,
            feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
          },
          duration: 'saveEnds',
          who: 'target',
        });
        return true;
      }
    }
  }
  // 0.8.330 (real-play telemetry since 0.8.321 — Conductive Defense, the most-hit noted line: 8 uses): an answer the
  // power's target carries to ITS OWN attack, in the TRAILING word order — "Until the start of your next turn, the target
  // takes lightning damage equal to your Constitution modifier WHENEVER IT HITS ONE OF YOUR ALLIES." (Conductive Defense),
  // "the target takes cold damage equal to your Constitution modifier EACH TIME IT ATTACKS until the start of your next
  // turn" (Chilling Blow), "the target takes 10 damage THE NEXT TIME IT MAKES AN ATTACK ROLL before the end of your next
  // turn" (Cerebral Worm). An attack on you or an ally is turned round into the leading order and read by this reader
  // (the retaliation grammar binds the attacker to the power's target: `onlyActor`); an attack on anybody is the
  // target's `attackMade`, bound the same way. Before this the whole sentence was noted (Conductive Defense), or the
  // clause grammar dealt the BODY on the hit and noted only the head (Chilling Blow's cold damage, Cerebral Worm's 10).
  // A reading that does not come out whole — no clock, a body the grammar only partly reads — is reported whole.
  {
    // An augment's "As above, and, until …" joins a SECOND clocked clause onto the sentence (Conductive Defense's 1-point
    // tier: "…whenever it hits one of your allies, and until the start of your next turn, the target also takes the
    // lightning damage whenever it shifts to a square adjacent to one of your allies"). Each half is read on its own; the
    // second, when no reader takes it, is reported whole.
    const two = !TARGET_ATTACK_TAIL.test(s) ? /^(.+?),\s*and,?\s+((?:until|before)\s+the\s+(?:start|end)\s+of\s+your\s+next\s+turn,\s*.+)$/i.exec(s) : null;
    const firstTail = two ? TARGET_ATTACK_TAIL.exec(two[1]) : null;
    if (two && firstTail && targetAttackEvent(firstTail[3])) {
      triggerSentence(two[1], clock ? { ...ctx, lineDuration: clock } : ctx, effects, notAutomated);
      if (!triggerSentence(two[2], ctx, effects, notAutomated)) notAutomated.push(norm(two[2]).replace(/[.]+$/, ''));
      return true;
    }
    const tt = TARGET_ATTACK_TAIL.exec(s);
    const ev = tt ? targetAttackEvent(tt[3]) : null;
    // An event this reader does not read ("the first time it uses an opportunity or immediate action" — Insidious Doubt,
    // "each time it misses with a melee attack" — Taunting Phantoms) goes on to the readers below; what none of them takes
    // is reported whole by the clause loop's trailing-head guard (`TRAILING_EVENT_CLAUSE`), never dealt on the hit.
    if (tt && ev) {
      const whole = norm(sentence).replace(/[.]+$/, '');
      const report = (): boolean => { notAutomated.push(whole); return true; };
      const clk0 = (ev.clock ? durationFrom(ev.clock.replace(/^before/i, 'until'), ctx) : null) ?? clock;
      // 0.8.330 (Steel Warrior Technique): "Until this power's mark ends on the target, it takes damage … whenever it hits
      // you" — a state clock said of the TARGET, while the user holds the answer: the grant's clock is the target's state.
      const clk = clk0 && typeof clk0 === 'object' && clk0.kind === 'while' && clk0.who === 'subject' ? { ...clk0, who: 'target' as const } : clk0;
      if (!clk) return report();
      const once = /^the (?:first|next) time$/i.test(tt[2]);
      const body = tt[1].replace(/^(?:the target|it|each target)\s+(?:also\s+)?/i, 'the target ');
      // 0.8.330 (Forced Serenity): "the target takes 10 psychic damage whenever it hits with an attack (save ends)" — a
      // save-ends effect the TARGET carries, read the way Specter of Doubt's leading "Whenever the primary target makes an
      // attack, it takes 10 psychic damage (save ends)" is: the target holds the trigger on its own attack and saves
      // against it. An answer to its attack on YOU that the target saves against has no holder here: reported.
      if (clk === 'saveEnds') {
        if (ev.victim) return report();
        const inner: Effect[] = [];
        const innerNotes: string[] = [];
        for (const clause of splitClauses(body)) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
        if (inner.length === 0 || innerNotes.length > 0 || !onAttackerOnly(inner)) return report();
        for (const e of inner) {
          const w = (e as { who?: EffectWho }).who;
          if (w == null || w === 'target' || w === 'triggering') (e as { who?: EffectWho }).who = 'self';
        }
        const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
        const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
        const filter: NonNullable<TriggerDef['filter']> = { ...(ev.onHit ? { onlyOnHit: true } : {}), ...(ev.attackKind ? { attackKind: [ev.attackKind] } : {}), ...(once ? { oncePerGrant: true } : {}) };
        effects.push({
          kind: 'grantTrigger',
          trigger: {
            when: 'attackMade', who: 'self', ...(Object.keys(filter).length ? { filter } : {}),
            then: { effects: inner }, actionCost: 'none', auto: true, label,
            feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
          },
          duration: 'saveEnds',
          who: 'target',
        });
        return true;
      }
      if (ev.victim) {
        const rewritten = `${once ? 'the first time' : 'whenever'} the target ${ev.verb} ${ev.victim}${ev.withPhrase}, ${body}`;
        const beforeFx = effects.length;
        const beforeNotes = notAutomated.length;
        const taken = triggerSentence(rewritten, { ...ctx, lineDuration: clk }, effects, notAutomated);
        const grant = effects.slice(beforeFx).find(e => e.kind === 'grantTrigger');
        if (!taken || !grant || notAutomated.length > beforeNotes) { effects.length = beforeFx; notAutomated.length = beforeNotes; return report(); }
        if (Object.keys(budget).length && grant.kind === 'grantTrigger') grant.trigger.filter = { ...grant.trigger.filter, ...budget };
        return true;
      }
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      for (const clause of splitClauses(body)) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length === 0 || innerNotes.length > 0 || !onAttackerOnly(inner)) return report();
      const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
      const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
      effects.push({
        kind: 'grantTrigger',
        trigger: {
          when: 'attackMade', who: 'enemy',
          filter: { onlyActor: 'target', ...(ev.onHit ? { onlyOnHit: true } : {}), ...(ev.attackKind ? { attackKind: [ev.attackKind] } : {}), ...(once ? { oncePerGrant: true } : {}), ...budget },
          then: { effects: inner }, actionCost: 'none', auto: true, label,
          feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
        },
        duration: clk,
        who: 'self',
      });
      return true;
    }
  }
  // 0.8.330 (Booming Blade — 5 real-play uses since 0.8.321): "if the target is adjacent to you at the start of its next
  // turn and moves away during that turn, it takes 1d6 + Constitution modifier thunder damage" — two facts about ONE turn
  // of the target's: where it stood when that turn began (`startedTurnAdjacent`) and a move of its OWN on that turn that
  // ends away from you (`moved` with `subjectTurn` and `endNotAdjacent`: a shift away counts, a push does not). Once, on
  // the clock of the target's next turn. Before this the sentence was noted whole. The one corpus card with the shape.
  {
    const bb = /^(?:and\s+)?(?:if|when)\s+(?:the target|it)\s+(?:is\s+adjacent\s+to\s+you\s+at\s+the\s+start\s+of\s+its\s+next\s+turn|starts\s+its\s+next\s+turn\s+adjacent\s+to\s+you)\s+and\s+(?:then\s+)?moves\s+away(?:\s+from\s+you)?(?:\s+(?:during|on)\s+(?:that|its)\s+turn)?,\s*(.+)$/i.exec(s);
    if (bb) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      for (const clause of splitClauses(bb[1])) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length === 0 || innerNotes.length > 0) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); return true; }
      const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
      const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
      effects.push({
        kind: 'grantTrigger',
        trigger: {
          when: 'moved', who: 'enemy',
          filter: { onlySubject: 'target', subjectTurn: true, startedTurnAdjacent: true, endNotAdjacent: true, oncePerGrant: true, ...budget },
          then: { effects: inner }, actionCost: 'none', auto: true, label,
          feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
        },
        duration: 'eotnt',
        who: 'self',
      });
      return true;
    }
  }
  // "If the target moves…" needs no clock of its own (the actor's next turn is the default); every other head does.
  // GRIND w11 (misc.trigger): so does every other TARGET-CARRIED head — "The next time the target takes damage
  // before the start of your next turn, it moves up to its speed away from you" (Fortune Spurned Smite) carries
  // its clock inside the head, and before this the sentence stopped here and the CLAUSE grammar then applied the
  // body unconditionally: the target moved away the instant the power hit, with only the head reported.
  const w11Head = targetTriggerHead(s);
  if (!clock
    && !/^(?:if|when|whenever|each time|the first time|the next time)\s+(?:the target|it|that creature|that enemy)\s+(?:moves?|shifts?)\b/i.test(s)
    && !(w11Head && targetTriggerEvent(w11Head.event))) return give(false);
  let head: string;
  let body: string;
  let onTarget = false;
  // The condition-carried trigger S5 left to Phase 6 (103 elements under move.moveOthers): "If the target moves
  // on its next turn, it takes 5 damage" (Harrier's Ploy), "if the target moves more than 2 squares on its next
  // turn, …" (Tiger Claw Rake), "the first time the target moves, …" (Daunting Blasphemy), "if the target shifts, …"
  // (Predatory Guardian). The trigger is the ACTOR's, fires for the target's own move only, and lasts the printed
  // clock — else the end of the actor's next turn. A direction ("nearer to you", "away from you") is not a filter
  // the engine has, so that spelling stays reported.
  {
    // GRIND w11: the clock alternation is shared with the other events now, and reads the TARGET's next turn as
    // well as the actor's ("If the target moves before the end of ITS next turn" — Glyph of Imprisonment).
    const tm = new RegExp(String.raw`^(?:(if|when|whenever|each time|the first time|the next time)\s+)(the target|it|that creature|that enemy)\s+(moves?|shifts?)(?:\s+(?:willingly|voluntarily))?(?:\s+(?:more than|at least)\s+(\d+)\s+squares?)?(?:\s+(${TARGET_TRIGGER_CLOCK}))?,\s*(.+)$`, 'i').exec(s);
    if (tm) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      for (const clause of splitClauses(tm[6])) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length === 0) return give(false);
      const tailClock = tm[5] ? durationFrom(tm[5], ctx) : null;
      const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
      const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
      const cost = triggerCostIn(sentence);
      effects.push({
        kind: 'grantTrigger',
        trigger: {
          when: 'moved', who: 'enemy',
          // 0.8.317 (round 2): "moves willingly" keeps its adverb (`willingOnly`) now that `moved` answers a push too.
          filter: { onlySubject: 'target', ...(/^shift/i.test(tm[3]) ? { moveMode: ['shift' as const] } : {}), ...(tm[4] ? { movedAtLeast: parseInt(tm[4], 10) + 1 } : {}), ...(/first time|next time/i.test(tm[1]) ? { oncePerEncounter: true } : {}), ...(/\b(?:moves?|shifts?)\s+(?:willingly|voluntarily)\b/i.test(tm[0]) ? { willingOnly: true } : {}), ...(tm[5] && ON_ITS_OWN_TURN.test(tm[5]) ? { subjectTurn: true } : {}), ...budget },
          then: { effects: inner }, actionCost: cost, auto: cost === 'none', label,
          feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
        },
        duration: tailClock ?? clock ?? 'eont',
        who: 'self',
      });
      notAutomated.push(...innerNotes);
      return true;
    }
  }
  // GRIND w11 (misc.trigger): the same shape with the other events the corpus hangs on the power's TARGET —
  // "The next time the target takes damage before the start of your next turn, it moves up to its speed away
  // from you" (Fortune Spurned Smite), "…it takes 1d6 extra thunder damage" (Resounding Strike), "If the target
  // starts its next turn adjacent to you, you can make a melee basic attack against it as a free action" (Thread
  // the Needle), "Each time the target fails a saving throw against this effect, it gains 30 temporary hit
  // points" (Ruler of Life and Death), "Each target takes 5 force damage the first time it moves on its next
  // turn" (Telekinetic Anchor — the trailing word order). Before this the head was reported and the BODY was
  // applied unconditionally by the clause grammar, so the card claimed a rider that never had its trigger.
  {
    const th = w11Head;
    const ev = th ? targetTriggerEvent(th.event) : null;
    if (th && ev) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      for (const clause of splitClauses(th.body)) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length === 0) return give(false);
      // 0.8.317 (E1 fix round): the events this reader took on this round answer with a body read WHOLE or not at all
      // — "the target is weakened FOR THAT ATTACK" (Censuring Radiance) is a rider on the triggering attack, and a
      // weakening applied after it would be the wrong effect; a body cut short ("you can shift 1 square and" — the
      // secondary attack after it is the card's stage prose, lifted before this reads the line: Tap and Counterstrike)
      // is not the response the card prints. The leading word order is reported whole; in the trailing order the part
      // before the head may hold effects of its own ("the target is marked, and it provokes an opportunity attack from
      // you if it makes an attack …" — Guardian's Wrath), so it is left to the readers after this one, as it was.
      const partial = innerNotes.length > 0 || /(?:\b(?:and|or|then)|,)\s*$/i.test(th.body.trim());
      if (partial && (ev.when === 'enemyMovesAdjacent' || ev.when === 'enemyLeavesAdjacent' || ev.when === 'enemyStandsAdjacent' || ev.when === 'enemyAttacksOther')) {
        if (!new RegExp(String.raw`^(?:${TARGET_TRIGGER_QUANT})\b`, 'i').test(s)) return give(false);
        notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
        return true;
      }
      const tailClock = ev.clock ? durationFrom(ev.clock, ctx) : null;
      const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
      const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
      const cost = triggerCostIn(sentence);
      effects.push({
        kind: 'grantTrigger',
        trigger: {
          // 0.8.330 (lane pn-wrong-auto-2 — Bond of Protection: "One ally in the burst … whenever the target takes damage,
          // you can reduce that damage by 5"): the power's target may be an ALLY, and `onlySubject` already binds the
          // event to it; scoped to enemies, the ally's damage never matched and the bond never answered.
          when: ev.when, who: ev.when === 'takesDamage' ? 'any' : 'enemy',
          filter: { onlySubject: 'target', ...ev.filter, ...(/first time|next time/i.test(th.quant) ? { oncePerEncounter: true } : {}), ...(ev.clock && ON_ITS_OWN_TURN.test(ev.clock) ? { subjectTurn: true } : {}), ...budget },
          then: { effects: inner }, actionCost: cost, auto: cost === 'none', label,
          feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
        },
        duration: tailClock ?? clock ?? 'eont',
        who: 'self',
      });
      notAutomated.push(...innerNotes);
      return true;
    }
  }
  let resolvedHitRider = false;
  // A timed effect stated with attacks as its subject: the condition belongs
  // to each future hit target, not to the item user at activation. Keep the
  // grant's clock separate from the condition's save-ends clock.
  if (clock) {
    const rider = /^your attacks (?:also )?(weaken|slow|daze|stun|immobilize|blind|deafen|restrain) (?:any|all) targets they hit\s*(\(save ends\))$/i.exec(s);
    if (rider) {
      const condition: Record<string, string> = {weaken:'weakened',slow:'slowed',daze:'dazed',stun:'stunned',immobilize:'immobilized',blind:'blinded',deafen:'deafened',restrain:'restrained'};
      s = `whenever you hit a target, the target is ${condition[rider[1].toLowerCase()]} ${rider[2]}`;
      resolvedHitRider = true;
    }
    // Coverage batch 3: the same head said about its victim — "Until the stance ends, ANY CREATURE YOU HIT with a melee
    // weapon attack grants combat advantage until the end of your next turn" (Blade of Black Wind), "any enemy you hit
    // with a ranged attack gains vulnerable 10 to all damage" (Skirmisher's Command): "whenever you hit a creature with
    // …, it grants …". The clause grammar had read the subject as the user (the user granted combat advantage).
    const victimSubject = /^(?:any|each|every) (creature|enemy|target)s? (?:that |whom )?you (hit|miss)((?:\s+(?:with|using)\s+[^,]+?)?)\s+(grants?|gains?|takes?|is|are|falls?|cannot|can't|treats?|provokes?|suffers?)\b(.*)$/i.exec(s);
    if (victimSubject) s = `whenever you ${victimSubject[2].toLowerCase()} ${/^e/i.test(victimSubject[1]) ? 'an' : 'a'} ${victimSubject[1].toLowerCase()}${victimSubject[3]}, it ${victimSubject[4]}${victimSubject[5]}`;
  }
  const clockOn: DurationShorthand = clock ?? 'eont';
  // 0.8.330 (Free the Storm Within): the standing spelling of Booming Blade's two facts — "An enemy that starts its turn
  // adjacent to you AND MOVES AWAY takes 2d8 lightning and thunder damage." The turn-boundary reading below took the start
  // of the turn for the event and dealt the damage to every enemy that began its turn beside you, moving or not. It is
  // the move of its own on that turn that ends away from you, once in that turn.
  {
    const away = /^(?:any|each|every|an|a)\s+(enemy|creature)\s+(?:that|who)\s+(?:starts|begins)\s+(?:its|his or her|their)\s+turn\s+adjacent\s+to\s+you\s+and\s+(?:then\s+)?moves\s+away(?:\s+from\s+you)?\s+((?:takes?|is|falls?)\s+.+)$/i.exec(s);
    if (away) {
      const inner: Effect[] = [];
      const innerNotes: string[] = [];
      for (const clause of splitClauses(`it ${away[2]}`)) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
      if (inner.length === 0 || innerNotes.length > 0) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); return true; }
      const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
      const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
      effects.push({
        kind: 'grantTrigger',
        trigger: {
          when: 'moved', who: /^enemy$/i.test(away[1]) ? 'enemy' : 'any',
          filter: { subjectTurn: true, startedTurnAdjacent: true, endNotAdjacent: true, oncePerAnyTurn: true, ...budget },
          then: { effects: inner }, actionCost: 'none', auto: true, label,
          feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
        },
        duration: clockOn,
        who: 'self',
      });
      return true;
    }
  }
  const tick = /^(.+?),?\s+at the (start|end) of (?:each of )?(its|your|his or her|the target's|their) (?:next )?turns?$/i.exec(s);
  // "any enemy that starts its turn adjacent to you takes 1[W] damage" (Rain of Steel), "any creature that ends its
  // turn within 2 squares of you takes 5 fire damage" — the aura shape written as a sentence: the trigger is the
  // creature's turn boundary, the body is what happens to it.
  const boundary = /^(?:any|each|every|an|a)\s+(enemy|creature|ally)\s+(?:that|who)\s+(starts|ends|begins)\s+(?:its|his or her|their)\s+turn\s+((?:adjacent to you|within \d+ squares? of you|in the (?:aura|zone))?)\s*,?\s*(.+)$/i.exec(s);
  // 0.8.330 (Avenging Echo, found while moving "ends its turn adjacent" onto the turn's end): a head with a SECOND event
  // joined on — "any enemy that ends its turn adjacent to you OR THAT HITS OR MISSES YOU takes 5 radiant damage" (Avenging
  // Echo, Aspect of Fury), "any enemy that starts its turn OR MOVES adjacent to you takes 2d10 …" (Ring of Shadow Guard),
  // "… starts its turn OR ENTERS a square adjacent to a creature affected by …" (Soul Furnace). The body below began at
  // the joiner, so its "you" became the damage's subject: the USER took the damage at the enemy's turn boundary, and the
  // second event was dropped without a word. One trigger cannot carry two events: the sentence is reported whole.
  if (!tick && boundary && /^(?:or|and)\s+(?:that\s+|who\s+)?(?:hits?|misses|moves?|enters?|starts?|ends?|begins?|leaves?|attacks?|is|shifts?)\b/i.test(boundary[4])) {
    notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
    return true;
  }
  if (tick) {
    onTarget = !/^your$/i.test(tick[3]);
    head = `at the ${tick[2]} of ${onTarget ? 'its' : 'your'} turn`;
    body = tick[1];
  } else if (boundary && !/^(?:adjacent to|within \d+ squares? of)\b/i.test(boundary[4])) {
    // pass69 residuals 1: the locative is OPTIONAL in this pattern and defaults to "adjacent to you", so a
    // sentence whose adjacency names a THIRD creature ("any creature that ends its turn adjacent to THE TARGET")
    // was read as the actor's own neighbourhood — the right damage at the wrong anchor, silently. A tail that
    // opens with its own locative is not this rule's: it falls through to the standing-hazard rule, which
    // anchors a zone on the creature the sentence names.
    head = `when an ${boundary[1]} ${boundary[2] === 'ends' ? 'ends' : 'starts'} its turn ${boundary[3] || 'adjacent to you'}`.trim();
    body = `it ${boundary[4]}`;
  } else {
    // Coverage batch 3: a head printed without its comma — "each time you hit the target you slide it 1 square" (Trick
    // Strike) — ends where the user's own clause begins.
    const h = (headClocked ? /^(whenever|when|each time|every time|any time|the first time|the next time|if)\s+([^,]{4,120}?),\s*(.+)$/i : /^(whenever|when|each time|every time|any time|the first time|the next time)\s+([^,]{4,120}?),\s*(.+)$/i).exec(s)
      ?? /^(whenever|when|each time|every time|any time|the first time|the next time)\s+(you (?:hit|miss)\b[^,]{0,100}?)\s+(you (?:can |may )?(?:slide|push|pull|shift|gain|deal|regain|knock|mark|teleport|move|make|take)\b.*)$/i.exec(s);
    if (!h) return give(false);
    head = `${h[1]} ${h[2]}`;
    body = h[3];
    // Coverage batch 3: a second head in the body — "…, allies within 3 squares of you gain a +2 power bonus to attack
    // rolls …, AND WHENEVER YOU MISS with an attack, allies … gain a +2 power bonus to all defenses …" (Empathic
    // Projection), "…, you regain hit points …, BUT WHENEVER YOU MISS THAT TARGET, you take 5 damage" (Signs of Favor) —
    // is a trigger of its own on the same clock. It had been read into the first trigger's body (the miss half's
    // penalty answered every hit). "That target" / "it" in it is the creature the first head named.
    const second = /,?\s+(?:and|but)\s+((?:whenever|when|each time|every time|the first time|the next time)\s+[^,]{4,120}?,\s*.+)$/i.exec(body);
    if (second) {
      body = body.slice(0, second.index);
      const v1 = /\byou (?:hit|miss)\s+(?!with\b|using\b)(.+?)(?:\s+(?:with|using)\b.*)?$/i.exec(head);
      const rest = v1 ? second[1].replace(/^((?:whenever|when|each time|every time|the first time|the next time)\s+you (?:hit|miss)\s+)(?:that target|that enemy|that creature|it)\b/i, `$1${v1[1]}`) : second[1];
      if (!triggerSentence(rest, { ...ctx, ...(clock ? { lineDuration: clock } : {}) }, effects, notAutomated)) notAutomated.push(norm(rest).replace(/[.]+$/, ''));
    }
  }
  /** GRIND w14 (resource.usage): the head whose SUBJECT is an ATTACK MADE WITH THE POWER'S TARGET, not a creature —
   *  "when a weapon attack hits with the target" (Heat Metal, Shillelagh, Envenomed Steel, Stonemetal, Storm
   *  Weapon, Corroding Weapon: every one of these enchants a WEAPON, "One axe, flail, heavy blade, light blade,
   *  pick, or spear", and speaks of the attacks later made with it). `parseTriggerText` has no creature subject to
   *  bind and falls back to who 'enemy' — "when an ENEMY hits", the opposite of what the card says. The only shape
   *  the engine has for this is `filter.weaponName`, and these cards name no weapon, only a list of groups. So the
   *  sentence is reported WHOLE: reporting it is honest, and the clause grammar behind this reader (which applied
   *  the 5 fire damage the moment the weapon was enchanted, with only the head noted) is a false claim. */
  if (/\battacks?\s+hits?\s+with\s+the\s+target\b/i.test(head)) {
    notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
    return true;
  }
  // 0.8.317 (E1 fix round): a head whose SUBJECT is the power's target — "the first time the target makes an attack
  // roll during each of its turns" (Vigorous Cadence), "the first time either one of the targets takes damage during
  // a turn" (Harmonious Thunder), "the first time each turn that the target takes damage from an attack" (Many Doors
  // Curse) — is the target-carried trigger the reader above owns. What it could not read (an event it has no filter
  // for, a damage SOURCE, two linked targets) is reported whole: the general reader below takes "the target" for the
  // user and would answer the USER's own attack rolls or the user taking damage. A head about the target acting on
  // YOU ("whenever the target hits you") is still read below, as it always was.
  // 0.8.330 (Conductive Defense): the target's hit on ONE OF YOUR ALLIES is read like its hit on you — and only whole.
  const targetOnAlly = TARGET_SUBJECT_HEAD.test(head) && !PASSIVE_SELF_HEAD.test(head) && TARGET_ON_ALLY_HEAD.test(head);
  if (TARGET_SUBJECT_HEAD.test(head) && !PASSIVE_SELF_HEAD.test(head) && !targetOnAlly) {
    notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
    return true;
  }
  // Coverage batch 3: the budget scope of a "the first time …" head ("… EACH TURN", "… during a turn") is read below as the
  // budget, not as a word of the event; on a power's own line "the target" / "it" in the head is the use's target.
  const eventHead = /^(?:the first time|the next time)\b/i.test(head) ? head.replace(/\s+(?:(?:during|in)\s+)?(?:each|a|any)\s+(?:turn|round)\b/i, '') : head;
  let parsed = parseTriggerText(eventHead, PASSIVE_SELF_HEAD.test(head) ? undefined : 'you', undefined, { powerTarget: ctx.who === 'hit' || ctx.who === 'miss' || ctx.who === 'effect' });
  // 0.8.331 (lane items-owed-1003): the user's own attack named as the moment ("Until the stance ends, when you make a melee
  // attack against a target that grants combat advantage to you, the target is knocked prone if you hit" — Wolfjaw Blows;
  // "whenever you attack the target" — Ardent Vow, Sign of Challenge) has no event the trigger grammar reads (it had read
  // them as an enemy attacking the user). Reported whole: the clause grammar behind this reader would apply the body now.
  if (!parsed && /^(?:(?:when(?:ever)?|each time|every time|if|after)\s+)?you\s+(?:make|makes|attack)\b/i.test(eventHead.trim())) {
    notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
    return true;
  }
  if (!parsed || parsed.notAutomated) return give(false);
  // Coverage batch 3b (retaliation heads): the body of an answer to another creature's attack on the user. Its cost is the
  // trigger's (`triggerCostIn` reads it off the sentence), so "… as an immediate interrupt" is not a word of the body; "a
  // bonus to AC … against THE ATTACK" is against the triggering attack; "… AFTER THE ATTACK (is resolved)" is the answer
  // after the hit resolves (the reaction pass).
  const enemyOnMe = parsed.who === 'enemy' && (parsed.when === 'hit' || parsed.when === 'enemyMissesMe' || parsed.when === 'afterAttack' || parsed.when === 'attacked' || parsed.when === 'crit');
  let afterHit = false;
  if (enemyOnMe) {
    body = body.replace(/,?\s*as an immediate (?:interrupt|reaction)\b/gi, '').replace(/\bagainst (?:the|that|this) attack\b/gi, 'against the triggering attack');
    const after = /,?\s*(?:right |immediately )?after (?:the|that|this) (?:triggering )?attack(?: is resolved| resolves| has been resolved)?\b/i.exec(body);
    if (after && parsed.when === 'hit') { body = `${body.slice(0, after.index)}${body.slice(after.index + after[0].length)}`.trim(); afterHit = true; }
  }
  const inner: Effect[] = [];
  const innerNotes: string[] = [];
  // 0.8.331 (lane items-owed-1003 — Bloodiron Weapon: "…, the target of the attack takes 3d10 damage AT THE START OF YOUR
  // NEXT TURN"): a body held to a turn boundary is the boundary reader's (a marker that lands it then); the clause grammar
  // took the boundary for a clock and dealt the damage at once.
  if (!(/\bat the (?:start|end) of (?:your|its|the target's|that creature's) next turn\s*\.?$/i.test(body.trim()) && turnBoundarySentence(body.trim().replace(/[.]+$/, ''), { ...ctx, who: 'effect' }, inner, innerNotes)))
    for (const clause of splitClauses(body)) parseClause(clause, { ...ctx, who: 'trigger' }, inner, innerNotes);
  // 0.8.330: a head about the target's hit on an ally keeps its body whole or is reported whole ("the target takes damage OF
  // THE TYPE YOU CHOSE" — Animus Strike; "deal HALF THAT DAMAGE to the target" — Wrathful Judgment).
  if (targetOnAlly && (inner.length === 0 || innerNotes.length > 0)) {
    notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
    return true;
  }
  if (inner.length === 0) return give(false);
  // "Whenever an enemy attacks you, it takes 5 damage": an answer on the ATTACKER that costs no action is made once the
  // attack is made, hit or miss (`afterAttack`, the retaliation reader's reading) — `attacked` answers before the roll,
  // where an answer that shapes the attack itself ("you gain a +2 bonus to AC against that attack") belongs.
  if (parsed.when === 'attacked' && parsed.who === 'enemy' && onAttackerOnly(inner)) {
    const costNow = triggerCostIn(sentence);
    if (costNow === 'none' || costNow === 'free') parsed = { ...parsed, when: 'afterAttack' };
  }
  // Coverage batch 3b: on an ally's miss the engine aims a body's "target" at the ally (the bard virtues slide "that ally");
  // "the enemy" / "it" in an answer to an enemy's miss is the attacker — the event's triggering creature.
  if (parsed.when === 'allyMissed') aimAtAttacker(inner);
  // Coverage batch 3: a CHOICE in the body — "that ally can choose to gain temporary hit points … OR MAKE a saving throw"
  // (Emotional Wellspring) — is one of the two, never both; without a `choose` it is not this reader's.
  if (/\b(?:can|may) (?:choose (?:to|either)|either)\b|\bor (?:make|gain|take|shift|regain|deal|spend|use|push|pull|slide|knock)\b/i.test(body) && !inner.some(e => e.kind === 'choose')) return give(false);
  // A tick granted to the target runs with the target as its actor: "the target takes 5 poison damage" is the
  // target's own damage then.
  if (onTarget) for (const e of inner) if ('who' in e && (e as { who?: EffectWho }).who === 'target') (e as { who?: EffectWho }).who = 'self';
  const label = ctx.sourceLabel ?? ctx.actorName ?? 'effect';
  const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
  const cost = triggerCostIn(sentence);
  // 0.8.317 (E1, Compelling Blade): "THE FIRST TIME an enemy enters a square adjacent to you …" is once — for this
  // grant, so a later use of the card is not found already spent.
  // "…the first time ON EACH OF ITS TURNS that it hits" (Inverted Emotions), "the first time EACH TURN that the target
  // takes damage" (Many Doors Curse) is once per turn, not once.
  if (/^(?:the first time|the next time)\b/i.test(head)) {
    // E1 fix round: once in any one turn (the receipt clears at every turn start), not the owner-turn window.
    if (/\b(?:(?:on|during|in)\s+)?(?:each|a|any)\s+(?:of\s+(?:its|your|his or her|their)\s+)?turns?\b/i.test(head)) budget.oncePerAnyTurn = true;
    else if (/\beach\s+round\b/i.test(head)) budget.oncePerRound = true;
    else budget.oncePerGrant = true;
  }
  // 0.8.318 (review of 0.8.317 round 2): "… on each of ITS turns" is the turn of the creature the head is about, judged
  // against the creature that acts (`subjectTurn`). A head read as the user's OWN event cannot be about "its" turns (the
  // user's would be "your turns"): "the first time on each of its turns that it hits …" (Inverted Emotions) is about the
  // power's target, whose hits on others no event here answers, so it is reported whole rather than answering the
  // user's own hits.
  if (/\b(?:on|during|in)\s+each\s+of\s+(?:its|his or her|their)\s+turns\b/i.test(head)) {
    if (!parsed.who || parsed.who === 'self') {
      notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
      return true;
    }
    budget.subjectTurn = true;
  }
  // 0.8.317 (E1, Compelling Blade): a head whose subject is some OTHER creature ("an enemy enters a square adjacent
  // to you") and a body that says "THE TARGET" ("… and then slide the target 1 square into the space you left") —
  // the target is the power's, which the body would otherwise read as the creature whose event fired it. Only on a
  // power's own lines, where "the target" has an antecedent; "it" and "that enemy" still name the triggering one.
  // Only the plain event head naming a creature of its own ("an enemy", "a creature", "an ally") — never a tick
  // granted to the target itself (Shade Venom's "the target takes 5 poison damage at the start of its turn").
  // A HIT or MISS line: there "the target" is the one creature the swing struck. An Effect line may belong to a
  // burst whose "the target" is any of several (Nightmare Vortex), so it keeps the reading it had.
  // Coverage batch 3b: a head that names the target only to leave it out ("an enemy OTHER THAN THE TARGET hits you") still
  // leaves "the target" of the body to the power.
  const headNoExcept = head.replace(/\s+other than (?:the|your|that|its) (?:primary |original )?target\b/i, '');
  const powerTarget = (ctx.who === 'hit' || ctx.who === 'miss') && !onTarget
    && /^(?:whenever|when|each time|every time|any time|the first time|the next time|if)\s+(?:an?|any|each|every)\s+(?:(?:adjacent|bloodied)\s+)?(?:enem(?:y|ies)|creatures?|all(?:y|ies))\b/i.test(headNoExcept)
    && /\bthe target\b/i.test(body) && !/\b(?:the|each|your) targets?\b|\bit\b/i.test(headNoExcept)
    && !/\b(?:it|its|that enemy|that creature|the enemy|the creature|the triggering)\b/i.test(body);
  const phaseReaction = resolvedHitRider || afterHit;
  // (Another creature's attack on the user or an ally only: on the user's own attack "the target of that attack" is the
  // creature the user struck, the reading it has.)
  const struckBody = !powerTarget
    && ((['allyHit', 'allyAttacked', 'allyMissed'] as string[]).includes(parsed.when)
      || ((['hit', 'enemyMissesMe', 'attacked', 'crit', 'afterAttack'] as string[]).includes(parsed.when) && parsed.who === 'enemy'))
    && /\b(?:the|each) target of (?:the|that|this) (?:triggering )?attack\b|\bone target \(your choice\) of (?:that|the|this) attack\b/i.test(body);
  // 0.8.330 (Mark of the Vigilante, rVbW4vGDYo5ojsYDCW32): "whenever you hit an enemy …, you CAN mark the
  // enemy" is the owner's call — a mark replaces the one an ally's challenge put there (the party's fighter marks too), so
  // marking on every hit unasked is not the card. A no-action grant whose body is only the permitted mark is OFFERED to
  // the seat (Blood Drinker's window: use, or let it pass; a lapsed window marks nobody). Brains and auto-reacting seats
  // mark as before.
  const offeredMark = cost === 'none' && inner.length > 0 && inner.every(e => e.kind === 'mark') && /\b(?:can|may)\s+mark\b/i.test(body);
  effects.push({
    kind: 'grantTrigger',
    trigger: {
      when: parsed.when, ...(parsed.who ? { who: parsed.who } : {}), ...(parsed.filter || Object.keys(budget).length > 0 || phaseReaction ? { filter: { ...parsed.filter, ...budget, ...(phaseReaction ? { phase: 'reaction' as const } : {}) } } : {}),
      then: { effects: inner }, actionCost: cost, auto: cost === 'none' && !offeredMark, label,
      ...(offeredMark ? { offer: true, offerDeclineLabel: 'Do not mark' } : {}),
      feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
      ...(powerTarget ? { bodyTarget: 'powerTarget' as const }
        // 0.8.330 (lane pn-wrong-auto-3 — Dance of Biting Wind: "whenever an enemy's attack misses you or an ally …, THE TARGET
        // OF THE ATTACK can shift 1 square"): the creature the attack struck, the user or the ally (`bodyTarget 'struck'`) —
        // on the user's half it had been the attacker.
        : struckBody ? { bodyTarget: 'struck' as const } : {}),
    },
    duration: clockOn,
    who: onTarget ? 'target' : 'self',
  });
  // Coverage batch 3: the other events the head names (`ParsedTrigger.also` — "you OR AN ALLY hits", "hits OR MISSES"), the same
  // body under the same budget (one `feature` key: "the next time" is spent by whichever answers first).
  const main = effects[effects.length - 1] as Extract<Effect, { kind: 'grantTrigger' }>;
  for (const other of parsed.also ?? []) {
    effects.push({ ...main, trigger: { ...main.trigger, when: other.when, ...(other.who ? { who: other.who } : {}), filter: { ...other.filter, ...budget }, then: { effects: JSON.parse(JSON.stringify(inner)) as Effect[] } } });
  }
  // 0.8.330 (lane pn-wrong-auto-3): a "you or an ally" head whose ally half is not read grants the user's half and says so.
  if (parsed.allyHalfNote) notAutomated.push(parsed.allyHalfNote);
  notAutomated.push(...innerNotes);
  return true;
}

/** S6 (stance.aura): the sentence that grants an aura, and the sentences that describe it. */
const AURA_GRANT = /^(?:effect:\s*)?(?:(?:in addition|additionally|also),?\s*)?(?:((?:until|for the rest of|as long as)\b[^,]{2,60}?),\s*)?(you|the target|each target|it|[a-z' ]{2,30}?)\s+(?:then\s+)?(?:activates?|gains?|creates?|projects?|has|have)\s+an?\s+(?:fear\s+)?aura\s+(\d+)(?:\s+on\s+(the target|it|each target))?(?:\s+(?:that\s+)?(?:lasts|persists|remains|continues)\s+(.+?)|\s+((?:until|for the rest of|as long as)\s+.+?))?\.?$/i;

/**
 * Update 1 (SC1, the seated ranking): sentence spellings that name a STANDING TRAIT as a whole — read before the
 * feature compiler splits a trigger head off the sentence, because these open with "When …" yet describe no event
 * to answer: "When an effect forces you to move—through a pull, a push, or a slide—you can move 1 square less than
 * the effect specifies" and "when an attack would knock you prone, you can make a saving throw to avoid falling
 * prone" (Stand Your Ground, the dwarf — four seated sheets); "You ignore difficult terrain when you shift" (Wild
 * Step, the elf); "You are an undead creature" (Child of the Night, the vampire). A leading "In addition" is the
 * feature's own joiner. Returns the trait, or null when the sentence is not one of these.
 */
const STANDING_TRAITS: Array<[RegExp, TraitKey]> = [
  [/\bforces (?:you|it) to move\b[^.]*?\b(?:you|it) can move (?:1|one) square less than the effect specifies\b/i, 'forcedMoveMinus1'],
  [/\bwhen an attack would knock (?:you|it) prone\b[^.]*?\b(?:you|it) can (?:immediately )?make a saving throw to avoid (?:falling|being knocked) prone\b/i, 'saveVsProne'],
  [/\b(?:you|it) ignores? difficult terrain (?:when|whenever|while) (?:you|it) shifts?\b/i, 'ignoreDifficultTerrainWhenShifting'],
  [/^(?:in addition,?\s*)?(?:you are|it is) an? undead creature\b/i, 'undead'],
  // 0.8.359: the fourth failed death save. "You die after failing four death saving throws, instead of three" (Never
  // Surrender to Darkness), "While you're dying, you don't die until you fail four death saving throws" (Death's Brink
  // Armor), "It takes four failed death saves to kill you" (Former Gladiator, Wandering Mercenary).
  [/\b(?:you|it) (?:die|dies) (?:only )?after failing four death (?:saving throws|saves)\b|\b(?:you|it) (?:don't|do not|doesn't|does not) die until (?:you|it) fails? four death (?:saving throws|saves)\b|\bit takes four failed death (?:saving throws|saves) to kill (?:you|it)\b/i, 'fourDeathSaves'],
  // 0.8.342 (Pitted Flowstone): "You can shift through enemies' spaces." — a shift only (the trait's own word).
  [/^(?:you|it) can shift through (?:an )?enem(?:y's|ies'|ies)\s+(?:spaces?|squares?)\.?$/i, 'shiftThroughEnemies'],
  // 0.8.351 (O-FLIGHT): the fall softeners (engine/falling.ts). Slow Fall: "When you fall, you reduce the falling damage
  // you take by your Acrobatics check result instead of one-half your check result." Catstep Boots: "When you fall or
  // jump down, you take only half normal falling damage and always land on your feet."
  [/^when (?:you|it) falls?\b[^.]*?\breduces? the falling damage (?:you|it) takes? by (?:your|its) acrobatics check result instead of one-half (?:your|its|the) check result\.?$/i, 'slowFall'],
  [/^when (?:you|it) falls?(?: or jumps? down)?,\s*(?:you|it) takes? only half (?:normal |the )?falling damage and always lands? on (?:your|its) feet\.?$/i, 'halfFallDamage'],
  // 0.8.351 (O-GRAMMAR-B item 6 — Combat Medic): "You can administer first aid to stabilize a dying creature as a minor action,
  // instead of a standard action." — the Stabilize command (and First Aid's stabilize) at a minor action.
  [/^you can administer first aid to stabilize a dying (?:creature|ally) as a minor action\b/i, 'stabilizeAsMinor'],
];
export function parseStandingTrait(sentence: string | null | undefined): TraitKey | null {
  const s = String(sentence ?? '').trim();
  if (!s) return null;
  for (const [re, trait] of STANDING_TRAITS) if (re.test(s)) return trait;
  return null;
}


function isSaveDuration(d:unknown):boolean{return d==='saveEnds'||(!!d&&typeof d==='object'&&(d as {kind?:string}).kind==='saveEnds');}
function stampSaveBonus(e:Effect,bonus:number):boolean{
  if(e.kind==='saveGroup'){e.saveBonus=bonus;return true;}
  if(e.kind==='condition' && isSaveDuration(e.duration)){e.duration={...(typeof e.duration==='object'?e.duration:{kind:'saveEnds'}),kind:'saveEnds',saveBonus:bonus};return true;}
  if(e.kind==='ongoing'){e.duration={kind:'saveEnds',saveBonus:bonus};return true;}
  return false;
}

/** Read a whole shared-save sentence; qualifiers and conditional prefixes fail closed. */
function sharedSaveSentence(text:string, ctx:EffectTextCtx = {}): Extract<Effect,{kind:'saveGroup'}>|null {
  // 0.8.365 (lane K2): "In addition, the target is slowed, …" — the opening joiner is not part of the sentence's subject.
  const s=text.trim().replace(/[.;]$/,'').replace(/^in addition,\s*/i,'');
  const kinds='slowed|immobilized|restrained|dazed|stunned|unconscious|petrified|blinded|deafened|weakened|dominated';
  const m=new RegExp(String.raw`^(?:the target|the enemy|your target|it) (?:is|becomes) ((?:${kinds})(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)(?:${kinds}))+) \(save ends (both|all)\)$`,'i').exec(s);
  if(m){
    const conditions=m[1].toLowerCase().match(new RegExp(kinds,'g')) as ConditionKind[];
    if(m[2].toLowerCase()==='both' && conditions.length!==2) return null;
    return {kind:'saveGroup',conditions,who:'target'};
  }
  const damage=String.raw`(?:takes? )?ongoing (\d+) (${DAMAGE_TYPE_WORDS.join('|')}) damage`;
  const first=new RegExp(String.raw`^(?:the target|the enemy|your target|it) is (${kinds}),? and (?:the target |it )?${damage} \(save ends (?:both|all)\)$`,'i').exec(s);
  if(first) return {kind:'saveGroup',conditions:[first[1].toLowerCase() as ConditionKind],ongoing:{amount:Number(first[2]),type:first[3].toLowerCase()},who:'target'};
  const last=new RegExp(String.raw`^(?:(?:the target|the enemy|your target|it) )?${damage},? and (?:(?:the target|the enemy|your target|it) )?is (${kinds}) \(save ends (?:both|all)\)$`,'i').exec(s);
  if(last) return {kind:'saveGroup',conditions:[last[3].toLowerCase() as ConditionKind],ongoing:{amount:Number(last[1]),type:last[2].toLowerCase()},who:'target'};
  // Reuse the established amount/ability grammar for timed numeric riders.
  // Only a fully read, target-scoped list of condition-producing effects qualifies.
  if(/^(?:the target|the enemy|your target|it) /i.test(s) && /\(save ends (?:both|all)\)$/i.test(s) && !/\b(?:if|unless|while|instead|also)\b/i.test(s)){
    let parsed=parseEffectText(s.replace(/save ends (?:both|all)/i,'save ends'),ctx);
    if(parsed.effects.length<2 && /save ends both/i.test(s)){
      const prefix=new RegExp(String.raw`^(?:the target|the enemy|your target|it) is (${kinds}) and (.+) \(save ends both\)$`,'i').exec(s);
      if(prefix){
        const condition=parseEffectText(`The target is ${prefix[1]} (save ends).`,ctx);
        const rider=parseEffectText(`The target ${prefix[2]} (save ends).`,ctx);
        parsed={effects:[...condition.effects,...rider.effects],notAutomated:[...condition.notAutomated,...rider.notAutomated]};
      }
    }
    // 0.8.365 (lane K2 — "the target is slowed, is weakened, and takes a -1 penalty to …" / "is dazed, slowed, and takes …
    // (save ends all)"): a list of conditions, then the rider; each read as its own sentence with the shared save.
    if(parsed.notAutomated.length && /save ends all/i.test(s)){
      const list=new RegExp(String.raw`^(?:the target|the enemy|your target|it) is ((?:${kinds})(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)(?:is\s+)?(?:${kinds}))*),?\s*(?:and\s+)?((?:takes|gains|grants|can't|cannot)\b.+) \(save ends all\)$`,'i').exec(s);
      if(list){
        const conds=list[1].toLowerCase().match(new RegExp(kinds,'g')) ?? [];
        const parts=[...conds.map(c=>parseEffectText(`The target is ${c} (save ends).`,ctx)),parseEffectText(`The target ${list[2]} (save ends).`,ctx)];
        parsed={effects:parts.flatMap(p=>p.effects),notAutomated:parts.flatMap(p=>p.notAutomated)};
      }
    }
    const allowed=new Set(['condition','ongoing','vulnerable','resist','defenseBonus','attackPenalty','attackBonus','modifier','restrict','grantCA','affectedBy']);
    if(!parsed.notAutomated.length && parsed.effects.length>=(/save ends both/i.test(s)?2:1) && parsed.effects.every(e=>allowed.has(e.kind) && (!('who' in e)||e.who==='target') && (e.kind==='ongoing'||('duration' in e && e.duration==='saveEnds'))))
      return {kind:'saveGroup',conditions:[],effects:parsed.effects,who:'target'};
  }
  return null;
}

/** A complete, explicitly timed self bonus against the current attack target.
 * Keep this at sentence scope: partial recognition must not discard an aura,
 * recipient, target qualifier or alternate expiry. Enemy-only wording combines
 * the current relationship and state; it is not widened to all creatures. */
function timedTargetAttackBonus(sentence: string, ctx: EffectTextCtx): Effect | null {
  const clock = String.raw`until the end of (?:your next turn|the encounter)`;
  const m = new RegExp(String.raw`^(?:(${clock}),\s*)?you gain a \+([1-9]\d*) (power )?bonus to attack rolls against (bloodied|prone) (creatures|targets|enemies)(?: (${clock}))?[.!]?$`, 'i').exec(sentence.trim());
  if (!m || (!m[1] && !m[6]) || (m[1] && m[6])) return null;
  const duration = durationFrom(m[1] ?? m[6], ctx);
  if (!duration) return null;
  const state: Predicate = m[4].toLowerCase() === 'bloodied'
    ? { kind: 'target.isBloodied' } : { kind: 'target.has', condition: 'prone' };
  return { kind: 'modifier', who: 'self', duration, modifier: {
    source: ctx.sourceLabel ?? ctx.actorName ?? 'power', applies: 'attack',
    type: m[3] ? 'power' : 'untyped', value: Number(m[2]),
    predicate: m[5].toLowerCase() === 'enemies'
      ? { kind: 'and', all: [{ kind: 'target.isEnemy' }, state] } : state,
  } };
}

/**
 * 0.8.317 (E1 fix round, Pursuit of the Hunter): timed riders the user gains against ONE creature the sentence names —
 * "Until the end of your next turn, you deal 1d6 extra damage to the triggering enemy when you hit it, and you don't
 * take the –2 penalty to attack rolls for attacking it when it has cover or concealment." Two shapes, joined by
 * ", and": extra damage on a later HIT against that creature (a damage modifier with its dice), and the cover or
 * concealment penalty waived against it (`ignoreCover` / `ignoreConcealment` 1 — the –2 of cover and of partial
 * concealment; superior cover and total concealment are –5 and not waived). Both are scoped to the creature
 * (`against.vsCreature` — bound to its id when the effect lands) and last the printed clock.
 *
 * Read wrongly before (the "on its turn" trigger made the card compile): the 1d6 was dealt to the enemy at once, as
 * a packet with no attack, and the cover clause gave the USER cover. The whole sentence is read or nothing is: a part
 * this reader does not state leaves the sentence to the readers after it.
 */
function timedCreatureRiders(sentence: string, ctx: EffectTextCtx): Effect[] | null {
  const CLOCK = String.raw`until the end of (?:your next turn|your turn|the encounter)`;
  let s = norm(sentence).replace(/[.]+$/, '').trim();
  let clockText: string | null = null;
  const lead = new RegExp(String.raw`^(${CLOCK}),\s*`, 'i').exec(s);
  if (lead) { clockText = lead[1]; s = s.slice(lead[0].length); }
  else {
    const tail = new RegExp(String.raw`,?\s+(${CLOCK})$`, 'i').exec(s);
    if (tail) { clockText = tail[1]; s = s.slice(0, tail.index); }
  }
  if (!/^you (?:deal|do not|don't)\b/i.test(s)) return null;
  const duration = clockText ? durationFrom(clockText, ctx) : (ctx.lineDuration ?? null);
  if (!duration) return null;
  const refOf = (r: string): 'triggering' | 'target' | null =>
    /^the triggering (?:enemy|creature)$/i.test(r) ? 'triggering' : /^the target$/i.test(r) ? 'target' : null;
  const source = ctx.sourceLabel ?? ctx.actorName ?? 'power';
  let who: 'triggering' | 'target' | null = null;
  const out: Effect[] = [];
  for (const raw of s.split(/,\s*and\s+/i)) {
    const part = raw.trim();
    const dmg = new RegExp(String.raw`^you deal (\d+d\d+|\d+) extra (?:(${DAMAGE_TYPE_WORDS.join('|')}) )?damage to (the triggering (?:enemy|creature)|the target) (?:when|whenever|each time) you hit (?:it|that (?:enemy|creature))$`, 'i').exec(part);
    if (dmg) {
      const r = refOf(dmg[3]);
      if (!r || (who && who !== r)) return null;
      who = r;
      const dice = /d/i.test(dmg[1]) ? dmg[1].toLowerCase() : null;
      out.push({ kind: 'modifier', who: 'self', duration, modifier: {
        source, applies: 'damage', type: 'untyped', value: dice ? 0 : parseInt(dmg[1], 10), ...(dice ? { dice } : {}),
        ...(dmg[2] ? { damageType: [dmg[2].toLowerCase()] } : {}), against: { vsCreature: r },
      } });
      continue;
    }
    const waive = /^you (?:do not|don't) take the [-–−]\s*2 penalty to attack rolls (?:for attacking|against) (it|them|that (?:enemy|creature)|the triggering (?:enemy|creature)|the target) when (?:it has|they have) (cover or concealment|concealment or cover|cover|concealment)$/i.exec(part);
    if (waive) {
      const r: 'triggering' | 'target' | null = /^(?:it|them|that\s)/i.test(waive[1]) ? who : refOf(waive[1]);
      if (!r || (who && who !== r)) return null;
      who = r;
      for (const [applies, word] of [['ignoreCover', 'cover'], ['ignoreConcealment', 'concealment']] as Array<[ModifierApplies, string]>) {
        if (!waive[2].toLowerCase().includes(word)) continue;
        out.push({ kind: 'modifier', who: 'self', duration, modifier: { source, applies, type: 'untyped', value: 1, against: { vsCreature: r } } });
      }
      continue;
    }
    return null;
  }
  return out.length ? out : null;
}

type SkillCheckEffect = Extract<Effect, { kind: 'skillCheck' }>;

/** 0.8.317 (E1): the check names where its DC comes from — a number, a formula, a defense, a size table, an opponent. */
function checkNamesDc(e: SkillCheckEffect): boolean {
  return e.dc != null || !!e.dcText || !!e.vs || !!e.opposedBy || !!e.dcBySize;
}

/** Every skill check in a list, the ones nested in branches and wrappers included. */
function skillChecksIn(list: readonly Effect[], out: SkillCheckEffect[] = []): SkillCheckEffect[] {
  for (const e of list) {
    if (e.kind === 'skillCheck') out.push(e);
    for (const v of Object.values(e as unknown as Record<string, unknown>)) {
      if (Array.isArray(v) && v.length && typeof v[0] === 'object' && v[0] && 'kind' in (v[0] as object)) skillChecksIn(v as Effect[], out);
    }
  }
  return out;
}

/**
 * 0.8.317 (E1, Fury of Gibbeth): "Hit: … the target must succeed on an Acrobatics check that has a DC equal to 10 + your
 * Charisma modifier + one-half your level or fall prone. Miss: Half damage, and the target must make an Acrobatics check
 * or fall prone." The Miss line's check is the Hit line's, DC and all: a check that names no DC of its own takes the one
 * an EARLIER line of the same card printed for the same skill. Mutates `later` in place.
 */
export function inheritCheckDcs(earlier: readonly Effect[], later: readonly Effect[]): void {
  const printed = skillChecksIn(earlier).filter(checkNamesDc);
  if (!printed.length) return;
  for (const c of skillChecksIn(later)) {
    if (checkNamesDc(c)) continue;
    const from = printed.find(p => p.skill.toLowerCase() === c.skill.toLowerCase());
    if (!from) continue;
    if (from.dc != null) c.dc = from.dc;
    if (from.dcText) c.dcText = from.dcText;
    if (from.dcBySize) c.dcBySize = { ...from.dcBySize };
    if (from.vs) c.vs = from.vs;
    if (from.opposedBy) c.opposedBy = { ...from.opposedBy };
  }
}

/**
 * 0.8.317 (E1 — "103 skill-check powers print no DC"): the skills a card's lines call a check for whose SUCCESS OR
 * FAILURE the card acts on, WITHOUT printing a DC, a defense, an opposing check, a size table or a DC formula (on that
 * line or an earlier one, for the same skill) — read by the one grammar (the checks it compiles), so a card and the
 * engine agree on which checks those are. The engine makes them against the moderate DC for the user's level
 * (`rules/skillDcs.ts`); the card says so beside its own text. A check the card uses only through its RESULT (a jump's
 * distance, an initiative, the hit points it restores), or compares with a creature's passive skill in prose the
 * grammar does not read as a branch, is not one of them: it gets no invented DC.
 */
export function unprintedSkillChecks(lines: ReadonlyArray<string | null | undefined>): string[] {
  const out: string[] = [];
  const seen: Effect[] = [];
  for (const line of lines) {
    if (!line || !/\bcheck\b/i.test(line)) continue;
    const effects = parseEffectText(line).effects;
    inheritCheckDcs(seen, effects);
    for (const c of skillChecksIn(effects)) {
      if (!checkNamesDc(c) && (c.success?.length || c.failure?.length) && !out.includes(c.skill)) out.push(c.skill);
    }
    seen.push(...effects);
  }
  return out;
}

/** Coverage batch 3 (step 0): a sentence led by a trigger head — "[In addition,] [Until …, | While …,] [Once per round,]
 *  when / whenever / each time / every time / any time / the first time / the next time …". */
const TRIGGER_LED_SENTENCE = /^(?:(?:in addition|additionally|also),?\s*)?(?:(?:until|while|as long as|for the rest of)\b[^,]{2,90}?,\s*)?(?:once (?:per|each) (?:round|turn|encounter),?\s*|once (?:before the end of the encounter|during (?:this|the|an|each) encounter),?\s*)?(?:when|whenever|each time|every time|any time|the (?:first|second|third|fourth|fifth|next) time)\b(?!\s+(?:(?:using|you use|you make|making) (?:this|the|that) (?:power|attack)|you do (?:so|this))\b)/i;
/** …or by a subject that names a creature by an event it has not had yet — "each ally who hits the target can …",
 *  "any enemy that attacks you takes …" (the pass69 "the next ally who hits it" reader makes a trigger of its one shape).
 *  0.8.330 (Aspect of the Iron Guardian's augmentation): the subject may stand somewhere first — "any enemy ADJACENT TO
 *  YOU that falls prone or starts its turn prone takes damage equal to your Constitution modifier", "any enemy WITHIN 5
 *  SQUARES OF YOU that hits or misses any ally takes 4d6 radiant damage" (Discipline the Unruly), "each enemy adjacent to
 *  you that makes an attack roll takes force damage" (Guardian Blades), "any ally within 5 squares of you who hits an
 *  enemy gains temporary hit points" (Song of Conquest) — and, standing there, the event may be a fall, a turn's start
 *  or end or a move. All four compiled as the body applied at once to everyone standing there. (An unplaced subject
 *  keeps the attack events alone: "any creature that enters the zone …", "each enemy that starts its turn in the
 *  area …" are a zone's and an aura's own sentences.) */
const EVENT_SUBJECT_SENTENCE = /^(?:(?:in addition|additionally|also),?\s*)?(?:(?:until|while|as long as|for the rest of)\b[^,]{2,90}?,\s*)?(?:each|every|any|an?|one|the next|the first)\s+(?:all(?:y|ies)|enem(?:y|ies)|creatures?|attackers?)(?:\s+of yours)?(?:\s+(?:who|that)\s+(?:hits?|miss(?:es)?|attacks?|damages?|bloodies|reduces?|drops?|makes? an attack)|\s+(?:adjacent to you|within \d+ squares? of you)\s+(?:who|that)\s+(?:hits?|miss(?:es)?|attacks?|damages?|bloodies|reduces?|drops?|makes? an attack|falls? prone|(?:starts?|ends?) (?:its|his or her|their) turn|shifts?|moves?))\b(?:\s+(?:the target|it|you|that enemy|that creature|an? (?:enemy|ally|creature)))?/i;
/** …whose head is an ATTACK event — the user's own hit, miss, kill or bloodying, or another creature's attack — the text
 *  up to the head's comma. */
const ATTACK_EVENT_HEAD = /^((?:(?:in addition|additionally|also),?\s*)?(?:(?:until|while|as long as|for the rest of)\b[^,]{2,90}?,\s*)?(?:once[^,]{0,40}?,?\s*)?(?:when|whenever|each time|every time|any time|the (?:first|second|third|next) time)\s+(?:you (?:hit|miss|reduce|bloody|score)|(?:you or )?(?:an?|any|each|one) (?:ally|enemy|creature)\b[^,]{0,60}?\b(?:hits?|miss(?:es)?|attacks?|damages?))\b[^,]*)/i;
/** Coverage batch 3: an ally named by the attack it makes — "[In addition,] [Until …,] any / each ally who hits (or misses)
 *  the target … <gains / regains / can / deals …> …". */
const ALLY_SUBJECT_EVENT = /^((?:in addition|additionally|also),?\s*)?((?:until|while|as long as|for the rest of)\b[^,]{2,90}?,\s*)?(each|every|any|an|one|the first) all(?:y|ies)(?: of yours)? (?:who|that) (hits or misses|hits|misses|attacks)\s+(.+?)\s+(gains?|regains?|can|may|deals?|takes?|makes?|shifts?|becomes?|receives?)\b(.*)$/i;
/** 0.8.330 (Stinging Nettles): a retaliation whose attacker stands in OBJECT position — "Until the start of your next turn,
 *  as a free action, you deal damage equal to your Constitution modifier to any enemy adjacent to you that hits you with a
 *  melee attack." The clause grammar dealt the damage to the power's target the moment it hit. Turned round into the
 *  leading order the trigger reader reads ("whenever an enemy adjacent to you hits you with a melee attack, you can deal
 *  … to it as a free action"); what that reader cannot hold whole is reported whole. The one mirror card with the shape. */
const OBJECT_RETALIATION = /^((?:until|while|for the rest of|as long as)\b[^,]{2,90}?,\s*)?(?:(as an? (?:free|opportunity) action),\s*)?you (?:can |may )?deal (.+?) to (?:any|each|every|an|one) (enem(?:y|ies)|creatures?)((?:\s+[^,;]{0,60}?)?)\s+(?:that|who) (hits?|attacks?|misses|miss|damages?) you((?:\s+with an? (?:(?:melee|ranged|close|area) )?attack)?)$/i;
function objectRetaliationSentence(sentence: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): boolean {
  const m = OBJECT_RETALIATION.exec(norm(sentence).replace(/[.]+$/, '').trim());
  if (!m) return false;
  const [, lead, cost, amount, noun, mods, verb, withPhrase] = m;
  const v = /^hit/i.test(verb) ? 'hits' : /^attack/i.test(verb) ? 'attacks' : /^miss/i.test(verb) ? 'misses' : 'damages';
  const rewritten = `${lead ?? ''}whenever ${/^creature/i.test(noun) ? 'a creature' : 'an enemy'}${mods} ${v} you${withPhrase}, you ${cost ? 'can ' : ''}deal ${amount} to it${cost ? ` ${cost}` : ''}.`;
  const fx: Effect[] = [];
  const notes: string[] = [];
  if (triggerSentence(rewritten, ctx, fx, notes) && notes.length === 0 && fx.length > 0 && fx.every(e => e.kind === 'grantTrigger')) effects.push(...fx);
  else notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
  return true;
}

/** 0.8.330 (Cloak of Doom, Iron Redoubt, Taunting Phantoms): a clause whose trigger head TRAILS its body — "<body> whenever
 *  it misses with an attack", "<body> when it makes any attack that doesn't include you as a target" — about ANOTHER
 *  creature's event (the target's, an enemy's, an ally's; never the user's own, which the clause grammar reads as a
 *  condition of the roll: "when you charge"). Not here: a roll the head only SCOPES ("rolls twice when it makes an attack
 *  roll and must use the lower roll" — Satire of Prowess, Stolen Strength), and the sigils' permission to end the effect
 *  ("can end the effect when he or she hits a creature"), which the end-effect reader reads. */
const TRAILING_EVENT_CLAUSE = /^(?!(?:(?:in addition|additionally|also),?\s*)?(?:when|whenever|each time|every time|any time|the (?:first|second|third|next) time|if)\b)\S.*?\s(?:when|whenever|each time|every time|any time|the first time|the next time)\s+(?:it|the target|that creature|that enemy|the enemy|the creature|they|he or she|an? (?:enemy|ally|creature)|any (?:enemy|ally|creature)|one of the targets)\s+(?:(?:willingly|voluntarily|first|again|also|ever)\s+)?(?:hits?|miss(?:es)?|attacks?|makes?|uses?|moves?|shifts?|damages?|deals?|spends?|enters?|leaves?|starts?|ends?|drops?|succeeds?|fails?|teleports?|charges?|rolls?|is (?:hit|missed|attacked|damaged|pulled|pushed|slid|targeted))\b/i;
const TRAILING_EVENT_EXCEPT = /\brolls? twice\b|\breroll|\bend (?:the|this) effect\b|\bpenalty to attack rolls\b.*\b(?:when|whenever) it (?:attacks|makes an attack(?: roll)?)\s*\.?$/i;
/** The trigger word of a head the clause grammar reported, or the event verb of an event subject it reported. */
const TRIGGER_WORD = /\b(?:when|whenever|each time|every time|any time|the (?:first|second|third|fourth|fifth|next) time)\b/i;
const EVENT_SUBJECT_WORDS = /\b(?:all(?:y|ies)|enem(?:y|ies)|creatures?|attackers?)(?:\s+(?:adjacent to you|within \d+ squares? of you))?\s+(?:who|that)\s+(?:hits?|miss(?:es)?|attacks?|damages?|bloodies|reduces?|drops?|makes? an attack|falls? prone|(?:starts?|ends?) (?:its|his or her|their) turn|shifts?|moves?)\b/i;

/**
 * 0.8.330 (`eachAlly`, Paint the Bulls-Eye): "your allies" is every ally — but only where the rest of the clause was read.
 * A clause that names a PLACE the allies must stand in for the benefit ("…while adjacent to you" — Hold the Line, "when
 * adjacent to you" — Martial Redoubt, "while within 3 squares of you" — Allied Terrain, "while they aren't adjacent to it",
 * "for attacks against enemies adjacent to you") that no predicate on the effect carries, or that left words unread, would
 * hand EVERY ally an unconditional benefit the card limits. Those keep the one-ally reading they had (a known gap, now no
 * wider), and the unread words stay reported as before.
 */
const EACH_ALLY_PLACE = /\b(?:while|when)\s+(?:they\s+|he or she\s+|it\s+)?(?:are\s+|is\s+)?(?:not\s+|n't\s+|aren't\s+|isn't\s+)?(?:adjacent|within\s+\d+\s+squares?)\b|\bagainst\s+enem(?:y|ies)\s+adjacent\b/i;
/** 0.8.330 (review fix A5 — Binder's Favor (Fey): "your allies have partial concealment AGAINST THAT ENEMY until the end of
 *  your next turn"): a clause that limits the benefit to ONE creature it is had against, or to a state ("while you are
 *  bloodied"), which the effect does not carry. The condition was laid on every ally against everyone, with no note. */
const EACH_ALLY_SCOPE = /\bagainst\s+(?:(?:that|the|this|its|their|his|her|your|an?|one|any|each)\s+)?(?:triggering\s+|same\s+|marked\s+|bloodied\s+)?(?:enem(?:y|ies)|creatures?|targets?|foes?|attackers?|it|them|him|her)\b|\bwhile\b/i;
function scopeCarried(e: Effect): boolean {
  const x = e as { data?: { vsWho?: unknown; vsId?: unknown; against?: unknown }; against?: unknown; modifier?: { predicate?: Predicate; against?: unknown }; predicate?: Predicate; when?: unknown };
  return !!(x.data?.vsWho || x.data?.vsId || x.data?.against || x.against || x.modifier?.against || x.when
    || (x.modifier?.predicate && x.modifier.predicate.kind !== 'always') || (x.predicate && x.predicate.kind !== 'always'));
}
/** A scope the effect does not carry: every ally against everyone would be a false claim, and one ally against everyone
 *  no truer — the clause is reported whole and the each-ally effect is not laid. (A clause that left words unread is
 *  `keepEachAllyHonest`'s: one ally, the words reported.) */
function dropUnscopedEachAlly(clause: string, effects: Effect[], from: number, notAutomated: string[], leftWords: boolean): void {
  if (leftWords || EACH_ALLY_PLACE.test(clause) || !EACH_ALLY_SCOPE.test(clause)) return;
  let dropped = false;
  for (let i = effects.length - 1; i >= from; i -= 1) {
    if ((effects[i] as { who?: EffectWho }).who !== 'eachAlly' || scopeCarried(effects[i])) continue;
    effects.splice(i, 1);
    dropped = true;
  }
  if (dropped) notAutomated.push(norm(clause).replace(/[.]+$/, '').trim());
}
function keepEachAllyHonest(clause: string, made: Effect[], leftWords: boolean): void {
  const place = EACH_ALLY_PLACE.test(clause);
  for (const e of made) {
    const x = e as { who?: EffectWho; modifier?: { predicate?: Predicate } };
    if (x.who !== 'eachAlly') continue;
    const placeRead = !!x.modifier?.predicate && x.modifier.predicate.kind !== 'always';
    if (leftWords || (place && !placeRead)) x.who = 'ally';
  }
}

/** 0.8.330 (lane pn-wrong-auto-3, Righteous Disruption: "Your allies gain a +2 power bonus to attack rolls and a +5 power
 *  bonus to damage rolls AGAINST THE TARGET"): the scope printed once at the end of a coordinated pair scopes both. The attack
 *  half was read by the attack-bonus reader, which never looked past "attack rolls", and every ally's +2 held against every
 *  creature for the encounter; the damage half kept the scope but lost the subject ("your allies" → one ally). The same
 *  with one number ("a +2 power bonus to attack rolls and damage rolls against the target") lost the scope on both. The pair
 *  is restated as two clauses, each with the subject, the scope and the clock — the shape the single-bonus reader already
 *  binds to the target (`against: { from: 'target' }`). */
export function expandBonusesAgainst(text: string): string {
  const SUBJ = String.raw`you and your allies|you and each of your allies|each of your allies|your allies|you|each ally(?: [a-z' ]{1,30}?)?|allies(?: [a-z' ]{1,30}?)?`;
  const BONUS = (n: string) => String.raw`an?\s+(?<v${n}>[+-]\d+)\s+(?<t${n}>(?:power|item|feat|untyped|racial|enhancement|morale|insight)\s+)?(?<w${n}>bonus|penalty)`;
  const re = new RegExp(String.raw`(?<lead>^|[.;!]\s+)(?<clock>(?:until|for)\s[^,.;]{3,60},\s*)?(?<subj>${SUBJ})\s+(?<verb>gains?|gets?|takes?)\s+${BONUS('a')}\s+to\s+attack rolls\s+and\s+(?:${BONUS('d')}\s+to\s+)?damage rolls\s+(?<vs>against\s+(?:the|that|this|your)\s+[a-z' -]{2,40}?)(?<tail>\s+(?:until|during|for)\s[^.;]*)?(?=\s*[.;!]|\s*$)`, 'gi');
  return text.replace(re, (...args) => {
    const g = args[args.length - 1] as Record<string, string | undefined>;
    const a = `a ${g.va} ${g.ta ?? ''}${g.wa}`;
    const d = g.vd ? `a ${g.vd} ${g.td ?? ''}${g.wd}` : a;
    const tail = g.tail ?? '';
    return `${g.lead}${g.clock ?? ''}${g.subj} ${g.verb} ${a} to attack rolls ${g.vs}${tail}, and ${(g.subj ?? "").toLowerCase()} ${g.verb} ${d} to damage rolls ${g.vs}${tail}`;
  });
}

/** 0.8.330 (lane pn-wrong-auto-3, Durud Healer's Implacable Determination): a list of actions with no "either" — "can make
 *  a basic attack, shift 1 square, or move its speed", "can shift 1 square or move his or her speed" — is one choice; every
 *  action in it was made at once. With a speed move among them (the reader's gate) the sentence is reported whole. */
export function exclusiveActionList(sentence: string): boolean {
  const ACT_VERB = String.raw`(?:make|shift|move|teleport|charge|stand|use|fly)`;
  return new RegExp(String.raw`\bcan\s+${ACT_VERB}\b[^.;]*?(?:,\s*${ACT_VERB}\b[^.;]*?)*,?\s+or\s+${ACT_VERB}\b`, 'i').test(sentence);
}

/**
 * 0.8.358 (found on Track G, G-j, testing Lend Strength against Commander's Strike): a granted swing's bonus printed in
 * the sentence AFTER the swing — "One of your allies can take a free action to make a melee basic attack against the
 * target. The ally gains a bonus to the damage roll equal to your Intelligence modifier." The clauses are read in
 * order, so the bonus was laid on the ally after the swing it was printed for: the ally hit for its plain damage and
 * was left holding an unused +4 until the end of the turn. The same for the other ten cards of this shape — Concentrated
 * Attack, Drunken Monkey, Charm of Misplaced Wrath, Betrayal, Bolts of Bedevilment, Revelatory Slash, Anarchic Strike
 * (three), Demonic Possession (a census of every power in the compendium, 2026-11-11).
 *
 * A one-use bonus to the attack roll or the damage roll, on the creature that swings, standing directly behind the
 * swing in the same line, is the swing's — and so is one said in the SAME sentence ("…can make a melee basic attack
 * against it, with a bonus to the damage roll equal to your Charisma modifier": Hammer and Anvil), which the swing
 * reader had put in front of the swing as a separate effect (`swingBonus`). Both are folded INTO the swing
 * (`usePower.carries`): the engine lays them on whoever swings, just before it swings. As two effects in a row the
 * bonus was resolved for "an ally" on its own, before anyone had chosen which ally swings.
 */
function foldSwingBonuses(list: Effect[]): void {
  const rides = (m: Effect, by: EffectWho): m is Extract<Effect, { kind: 'modifier' }> =>
    m.kind === 'modifier' && !!m.oneUse && (m.modifier.applies === 'attack' || m.modifier.applies === 'damage') && m.who === by;
  for (let i = 0; i < list.length; i++) {
    const swing = list[i];
    if (swing.kind !== 'usePower' || !swing.by) continue;
    const by = swing.by;
    // In front: only what the swing reader itself marked as this swing's (a bonus in front of a swing for any other
    // reason — a sentence of its own about the same creature — stays an effect of its own).
    let from = i;
    while (from > 0) { const m = list[from - 1]; if (rides(m, by) && m.swingBonus) from--; else break; }
    let to = i;
    while (to + 1 < list.length && rides(list[to + 1], by)) to++;
    if (from === i && to === i) continue;
    const carried = [...list.slice(from, i), ...list.slice(i + 1, to + 1)].map(m => ({ ...m, swingBonus: true }) as Effect);
    list.splice(from, to - from + 1, { ...swing, carries: [...(swing.carries ?? []), ...carried] });
    i = from;
  }
}

/**
 * 0.8.365 (lane R2): "a power bonus to AC EQUAL TO YOUR WISDOM MODIFIER" (Fortifying Smite, Shielding Smite), "a penalty to
 * attack rolls equal to your Constitution modifier", "a bonus to his or her next attack roll against the target equal to
 * your Constitution modifier" (Weal and Woe, Emissary's Onslaught) — 45 compendium lines print a defense or attack-roll bonus
 * this way. The bonus readers want the number in front of the word; with the owner's scores known (`ctx.abilities`) it is
 * moved there ("a +4 power bonus to AC"), the way the PC compiler's `substituteAbilityCounts` does before it calls this
 * grammar. Without the scores the words stay (and are reported, as before). Only a lone modifier, optionally "N +": not
 * "twice", "or", "+ your level".
 */
const ABILITY_BONUS_RE = new RegExp(String.raw`\ban?\s+((?:power|untyped|item|insight|morale|feat)\s+)?(bonus|penalty)\s+(to|on)\s+((?:his or her |its |your |their |the )?(?:next |first )?(?:(?:melee |ranged )?attack rolls?|all defenses|defenses|AC|Fortitude|Reflex|Will|damage rolls?|saving throws?|speed)\b[^.;,]{0,50}?)\s+equal to (?:(\d+)\s*\+\s*)?your (${ABILITY_ALT}) modifier\b(?!\s*\+|\s+or\b)`, 'gi');
// 0.8.365 (lane K2): skill checks and ability checks join the list too (the list tail reads them).
const ROLL_OBJ = String.raw`(?:its |his or her |their |your )?(?:attack rolls|all defenses|AC|Fortitude|Reflex|Will|saving throws|damage rolls|speed|skill checks|ability checks)`;
function abilityBonusNumbers(text: string, abilities?: Record<AbilityKey, number>): string {
  if (!abilities) return text;
  return text.replace(ABILITY_BONUS_RE, (_all, kind: string | undefined, bp: string, to: string, obj: string, plus: string | undefined, word: string) => {
    const n = Math.max(0, Math.floor(((abilities[ABILITY_WORDS[word.toLowerCase()]] ?? 10) - 10) / 2) + (plus ? parseInt(plus, 10) : 0));
    return `a ${/^penalt/i.test(bp) ? '-' : '+'}${n} ${kind ?? ''}${bp} ${to} ${obj}`;
  });
}

export function parseEffectText(text: string | null | undefined, ctxIn: EffectTextCtx = {}): ParsedEffectText {
  const read = parseEffectTextInOrder(text, ctxIn);
  foldSwingBonuses(read.effects);
  return read;
}

function parseEffectTextInOrder(text: string | null | undefined, ctxIn: EffectTextCtx = {}): ParsedEffectText {
  const effects: Effect[] = [];
  const notAutomated: string[] = [];
  if (!text || !text.trim()) return { effects, notAutomated };

  let rest = expandBonusesAgainst(norm(text).replace(/\b(First|Second) Failed Save\s*:/gi,'$1 Failed Saving Throw:'));
  // 0.8.351 (O-FLIGHT): flying lines said in the grammar's own words (flightText.ts).
  rest = flightRewrite(rest);
  rest = abilityBonusNumbers(rest, ctxIn.abilities);
  // 0.8.365 (lane R2): "a -2 penalty to attack rolls, all defenses, AND saving throws (save ends)" (For Cormyr!, Enervation's
  // family) — the Oxford comma before the list's last object cut the sentence in two at ", and", and neither half read. The
  // list is one object list: said without that comma, the bonus readers' list tail reads every object.
  rest = rest.replace(new RegExp(String.raw`(\b(?:bonus|penalty) to (?:${ROLL_OBJ})(?:,\s*(?:${ROLL_OBJ}))+),\s*(and|or)\s+(${ROLL_OBJ})\b`, 'gi'), '$1 $2 $3');
  // 0.8.362 (E2, MZCJpKoo: Combined Attack "moved the player character instead of the companion"): "Your
  // animal companion can TAKE A FREE ACTION TO move up to its speed and then USE ITS ANIMAL ATTACK" (Combined Attack and
  // its Second Use). The cost words stood between the companion and its verb, so the subject fell through to the user
  // and the DRUID moved; the companion's animal attack is the one attack it is seated with, its melee basic attack. Said
  // in the words the granted-action grammar reads ("Your animal companion can move … and then make a melee basic
  // attack"): the companion moves and swings on its own, and the user's actions are not spent.
  rest = rest.replace(/\b((?:your|the) (?:animal|beast) companion) (?:can|may) (?:take|use) a free action to (?=move|shift|make|use)/gi, '$1 can ')
    .replace(/\b(companion can (?:move|shift)[^.;]*?\band then) use its (?:animal|beast|companion) attack\b/gi, '$1 make a melee basic attack');
  // 0.8.351 (B-RULES2, the Level 10 Selûne Domain Feature): "each ally adjacent to ANY ENEMY TARGETED BY THE POWER
  // gains …" is anchored on the power's targets, a set no subject names (the adjacency rule read it as every ally
  // adjacent to the user). The sentence stays a note rather than reaching the wrong allies.
  rest = rest.replace(/[^.;]*\ball(?:y|ies)\b[^.;]{0,30}\badjacent to (?:any|an|each|every|one) (?:enem(?:y|ies)|creatures?|targets?) (?:targeted|you (?:targeted|attacked|hit)) by (?:the|this|that|your) power\b[^.;]*[.;]?/gi,
    (m: string) => { notAutomated.push(m.trim().replace(/[.;]$/, '')); return ' '; });
  // 0.8.351 (O-CONJ-B — Void Shard Attack's Augment 4: "the target is BOTH dazed and slowed until the end of your next
  // turn"): "both" before a pair of conditions says nothing the pair does not.
  rest = rest.replace(/\b(is|are)\s+both\s+(?=[a-z]+\s+and\s+[a-z]+\b)/gi, '$1 ');
  // 0.8.348 D-RUNS (Cloak of Displacement: "you gain a +2 item bonus to AC and Reflex until an attack against
  // either of those defenses hits you"): "those defenses" are the ones the bonus just named; said with them, the clock is
  // the trigger grammar's hit against those defenses (`vs`).
  rest = rest.replace(/(\bbonus to ((?:AC|Fortitude|Reflex|Will)(?:(?:,|,? and|,? or) (?:AC|Fortitude|Reflex|Will))*)) until an attack against (?:either|any|one) of those defenses hits you\b/gi,
    (_all, head: string, defs: string) => `${head} until you are hit by an attack against your ${defs.replace(/,? and /gi, ' or ')}`);
  // 0.8.351 (O-REROLL-A): the reroll GRANTS — a next-roll, counted, standing or forced reroll the line hands someone for a
  // while (`rerollGrantText.ts`), lifted whole before the clause grammar reads the rest.
  {
    const lifted = liftRerollGrants(rest, ctxIn.sourceLabel ?? ctxIn.actorName ?? 'effect');
    if (lifted.effects.length || lifted.notes.length) { rest = lifted.rest; effects.push(...lifted.effects); notAutomated.push(...lifted.notes); }
  }
  // 0.8.353 (O-LEADERS2): Holy Ardor's next-damage grant on its ongoing damage; "You and each of your allies gain … to initiative".
  {
    const lifted = liftLeaderLines1106(rest, ctxIn.sourceLabel ?? ctxIn.actorName ?? 'effect');
    if (lifted.effects.length) { rest = lifted.rest; effects.push(...lifted.effects); }
  }
  // 0.8.351 (O-REROLL-B): the DICE rerolls of a damage roll — one die, any of the dice, the dice showing 1 or 2
  // (`rerollDiceText.ts`), each sentence read whole.
  {
    // 0.8.353 (O-REROLL-C): the damage rerolls granted for a while, to other creatures, and the exploding die
    // (`rerollPartialText.ts`) — read before O-REROLL-B's dice lines.
    const partial = liftRerollPartial(rest, ctxIn.sourceLabel ?? ctxIn.actorName ?? 'reroll damage');
    if (partial.effects.length) { rest = partial.rest; effects.push(...partial.effects); notAutomated.push(...partial.notes); }
    const upTo = liftUpToDice(rest);
    if (upTo.effects.length) { rest = upTo.rest; effects.push(...upTo.effects); }
    const lifted = liftRerollDice(rest, ctxIn.sourceLabel ?? ctxIn.actorName ?? 'reroll one damage die');
    if (lifted.effects.length) { rest = lifted.rest; effects.push(...lifted.effects); }
    // …and the extra d20 rolled with the attack roll (Undying Enmity, Sign of Challenge) — `liftExtraD20`.
    const extra = liftExtraD20(rest, ctxIn.sourceLabel ?? ctxIn.actorName ?? 'roll twice', ctxIn.lineDuration);
    if (extra.effects.length) { rest = extra.rest; effects.push(...extra.effects); }
    // …and the skill-check and initiative rerolls (`liftRerollCheck`); 0.8.353 (O-REROLL-D) the ones it left
    // (`rerollCheckText.ts liftCheckRerollD`), read first.
    const checkD = liftCheckRerollD(rest, ctxIn.sourceLabel ?? ctxIn.actorName ?? 'reroll', ctxIn.abilities);
    if (checkD.effects.length) { rest = checkD.rest; effects.push(...checkD.effects); }
    const check = liftRerollCheck(rest, ctxIn.abilities);
    if (check.effects.length) { rest = check.rest; effects.push(...check.effects); }
  }


  // S6 (stance.toggleExit): an optional move tied to leaving a form is not an immediate rider. Preserve the
  // transition on the toggle itself so entering the form cannot execute it. This is deliberately phrasing-based:
  // any form toggle with "change from X form back to ... form" receives the same treatment.
  const toggleExitMoves: Array<{ from: string; effect: Effect }> = [];
  rest = rest.replace(
    /\bwhen (?:you|the target|it) changes? from (?:your |its |his or her )?([a-z][a-z' -]*?) form back to (?:your |its |his or her )?[a-z][a-z' -]*? form,?\s*(?:you|the target|it) (?:can|may) shift (\d+|one|two|three|four|five|six|seven|eight|nine|ten) squares?\.?/gi,
    (_all, from: string, amount: string) => {
      const squares = SQUARE_WORDS[amount.toLowerCase()] ?? parseInt(amount, 10);
      toggleExitMoves.push({
        from: norm(from).toLowerCase(),
        effect: ({ kind: 'shift', squares, who: 'self', optional: true, alwaysAsk: true } as Effect & { optional: boolean }),
      });
      return ' ';
    },
  );

  // 0.8.318 (owed round, Harmonious Thunder): "The first time either one of the targets takes damage during a turn, the
  // other target takes thunder damage equal to your Strength modifier. This effect lasts until the end of the encounter
  // or until one of the targets drops to 0 hit points." — a LINK between the use's two targets, read whole (the two
  // sentences together or not at all). The user holds it: a trigger on either target taking damage, answered on the
  // OTHER target (`onlySubject: 'eitherTarget'`, `bodyTarget: 'otherTarget'` — bound per direction when granted), once in
  // any one turn for the pair, on a clock that ends at the encounter's end or when either target drops. The E1 review
  // reported the first sentence whole because the general reader answered the user's own damage; this reader answers
  // only the targets'.
  rest = rest.replace(
    /\bthe first time (?:either (?:one )?of the targets|either target) takes damage (?:during a turn|in a turn|each turn|during each turn),\s*the other target takes (?:([a-z]+) )?damage equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\.\s*this effect lasts until the end of the encounter or until (?:one|either) of the targets drops to 0 hit points\.?/gi,
    (all: string, type: string | undefined, ability: string) => {
      const t = type?.toLowerCase();
      if (t && !DAMAGE_TYPE_WORDS.includes(t as never)) return all;
      const label = ctxIn.sourceLabel ?? ctxIn.actorName ?? 'effect';
      const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['effect'];
      effects.push({
        kind: 'grantTrigger', who: 'self', duration: 'encounter',
        trigger: {
          when: 'takesDamage', who: 'any', filter: { onlySubject: 'eitherTarget', oncePerAnyTurn: true }, bodyTarget: 'otherTarget',
          then: { effects: [{ kind: 'damage', damage: { ability: ABILITY_WORDS[ability.toLowerCase()], type: t ? [t] : [], auto: true }, who: 'target' }] },
          actionCost: 'none', auto: true, label,
          feature: words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(''),
        },
      });
      return ' ';
    },
  );

  // Stage labels are control flow, never immediate riders. Only complete
  // single-condition replacement chains are compiled here; preserve any other
  // suffix as one diagnostic instead of executing fragments from later stages.
  const failedStage = /\bFirst Failed Saving Throw\s*:/i.exec(rest);
  if (failedStage) {
    const base = parseEffectText(rest.slice(0, failedStage.index), ctxIn);
    const suffix = rest.slice(failedStage.index);
    const afterMatch = /\bAfter\s?effect\s*:/i.exec(suffix);
    const stageText = afterMatch ? suffix.slice(0,afterMatch.index) : suffix;
    const after = afterMatch ? parseEffectText(suffix.slice(afterMatch.index+afterMatch[0].length),ctxIn) : null;
    const stages = stageText.split(/\b(?:First|Second) Failed Saving Throw\s*:/i).slice(1);
    const labels = [...stageText.matchAll(/\b(First|Second) Failed Saving Throw\s*:/gi)].map(m=>m[1].toLowerCase());
    const hosts = base.effects.filter(e => e.kind==='saveGroup' || (e.kind==='condition' && isSaveDuration(e.duration)));
    const otherPersistent = base.effects.some(e => e.kind!=='condition' && e.kind!=='damage' && e.kind!=='saveGroup');
    const kinds = 'slowed|immobilized|restrained|dazed|stunned|unconscious|petrified|blinded|deafened|weakened';
    const stagePattern = new RegExp(String.raw`^(?:the target|the enemy|your target|it) (?:is |falls |is knocked )(?:instead )?(${kinds})(?: instead of (${kinds}))? (?:\((save ends|no save)\)|(until the end of the encounter))[.;]?$`, 'i');
    type Stage=Extract<Effect,{kind:'condition'|'saveGroup'}>;
    const parsed:Array<{effect:Stage;from?:string;add?:boolean}|null>=stages.map(raw=>{
      const penalty=/\(save at ([+-]?\d+) ends( both| all)?\)[.;]?$/i.exec(raw.trim());
      const t=penalty?raw.replace(/\(save at [+-]?\d+ ends( both| all)?\)/i,'(save ends$1)'):raw;
      const penalized=(effect:Stage):Stage=>{if(penalty)stampSaveBonus(effect,Number(penalty[1]));return effect;};
      const add=new RegExp(String.raw`^(?:the target|the enemy|it) is also (${kinds}) \(save ends (?:both|all)\)[.;]?$`,'i').exec(t.trim());
      if(add) return {effect:penalized({kind:'condition',condition:add[1].toLowerCase() as ConditionKind,duration:'saveEnds'}),add:true};
      const addDamage=new RegExp(String.raw`^(?:the target|the enemy|it) also takes ongoing (\d+) (${DAMAGE_TYPE_WORDS.join('|')}) damage \(save ends (?:both|all)\)[.;]?$`,'i').exec(t.trim());
      if(addDamage) return {effect:penalized({kind:'saveGroup',conditions:[],ongoing:{amount:Number(addDamage[1]),type:addDamage[2].toLowerCase()},who:'target'}),add:true};
      const group=sharedSaveSentence(t,ctxIn);if(group)return {effect:penalized(group),from:undefined};
      const m=stagePattern.exec(t.trim().replace(/^(the target|the enemy|it) instead (falls|is) /i,'$1 $2 instead '));
      return m?{effect:penalized({kind:'condition',condition:m[1].toLowerCase() as ConditionKind,duration:m[3]?.toLowerCase()==='save ends'?'saveEnds':m[4]?'encounter':'permanent'}),from:m[2]?.toLowerCase()}:null;
    });
    if (!base.notAutomated.length && hosts.length===1 && !otherPersistent && base.effects.filter(e=>e.kind==='condition'||e.kind==='saveGroup').length===1 && stages.length<=2 && labels[0]==='first' && (labels.length===1 || labels[1]==='second') && (!after || (!after.notAutomated.length && after.effects.length>0)) && parsed.every(Boolean)) {
      let current=hosts[0] as Stage;let valid=true;
      for(const item of parsed){
        const {from}=item!;let next=item!.effect;
        if(item!.add){
          if(current.kind==='condition' && !isSaveDuration(current.duration)){valid=false;break;}
          const group:Extract<Stage,{kind:'saveGroup'}>=current.kind==='saveGroup'?{...current,conditions:[...current.conditions]}:{kind:'saveGroup',conditions:[current.condition],who:'target'};
          delete group.onFailedSave;delete group.aftereffect;
          const stageBonus=next.kind==='saveGroup'?next.saveBonus:typeof next.duration==='object'&&next.duration.kind==='saveEnds'?next.duration.saveBonus:undefined;
          const previousBonus=current.kind==='condition'&&typeof current.duration==='object'&&current.duration.kind==='saveEnds'?current.duration.saveBonus:undefined;
          if(stageBonus!=null)group.saveBonus=stageBonus;else if(previousBonus!=null)group.saveBonus=previousBonus;
          if(next.kind==='condition') group.conditions=[...new Set([...group.conditions,next.condition])];
          else if(next.ongoing) group.effects=[...(group.effects??[]),{kind:'ongoing',...next.ongoing,who:'target'}];
          else {valid=false;break;}
          next=group;
        }else if(from && current.kind==='saveGroup'){
          const matches=current.conditions.filter(k=>k===from).length+(current.effects??[]).filter(e=>e.kind==='condition'&&e.condition===from).length;
          if(matches!==1 || next.kind!=='condition' || !isSaveDuration(next.duration)){valid=false;break;}
          const condition=next.condition;
          next={...current,conditions:current.conditions.map(k=>k===from?condition:k),...(current.effects?{effects:current.effects.map(e=>e.kind==='condition'&&e.condition===from?{...e,condition}:e)}:{})};
          delete next.onFailedSave;delete next.aftereffect;
          const replacement=item!.effect;if(replacement.kind==='condition' && typeof replacement.duration==='object' && replacement.duration.kind==='saveEnds' && replacement.duration.saveBonus!=null) next.saveBonus=replacement.duration.saveBonus;
        }else if(from && (current.kind!=='condition'||from!==current.condition)){valid=false;break;}
        if(current.kind==='condition' && !isSaveDuration(current.duration)){valid=false;break;}
        if(current.kind==='saveGroup') {current.onFailedSave=[next];if(after)current.aftereffect=after.effects;}
        else current.duration={...(typeof current.duration==='object'?current.duration:{}),kind:'saveEnds',saveTrack:true,onFailedSave:[next],...(after?{aftereffect:after.effects}:{})};
        current=next;
      }
      if(valid){
        if(current.kind==='condition' && isSaveDuration(current.duration)) current.duration={...(typeof current.duration==='object'?current.duration:{}),kind:'saveEnds',saveTrack:true,...(after?{aftereffect:after.effects}:{})};
        else if(current.kind==='saveGroup' && after) current.aftereffect=after.effects;
        return base;
      }
      return {...parseEffectText(rest.slice(0,failedStage.index),ctxIn),notAutomated:[...base.notAutomated,suffix]};
    }
    return {...base,notAutomated:[...base.notAutomated,suffix]};
  }


  // S6 (stance.entry): on a stance or rage card every rider that prints no clock of its own lasts while the
  // stance does — "Whenever an enemy misses you with a melee attack, you can shift 1 square as an immediate
  // reaction." on Defensive Stance rides the stance like the sentence before it that says so.
  const kw = (ctxIn.keywords ?? []).map(k => k.toLowerCase());
  const stanceCard = kw.includes('stance') || kw.includes('rage') || /\buntil the (?:stance|rage|aspect|form) ends\b/i.test(rest);
  // 0.8.309: `let`, not `const` — a chooser sentence sets `chosenCreature` on it for the sentences after it.
  let ctx: EffectTextCtx = stanceCard && !ctxIn.lineDuration ? { ...ctxIn, lineDuration: 'stance' } : ctxIn;

  // ── whole-text pre-passes (they straddle clause joins) ────────────────

  // S5 (move.forcedSpecial): "pulled, pushed, or slid" is one idea the clause splitter would cut in three; it is
  // folded to one word before the split ("cannot be forced-moved", "can ignore being forced-moved").
  // S6: "The target gains both combat advantage and a +5 bonus to damage rolls" (Shield of Vengeance), "gains both
  // darkvision and a +2 power bonus" — "both" is a joiner, not part of what is gained.
  rest = rest.replace(/\b(gains?|has|have|takes?|receives?)\s+both\s+/gi, '$1 ');
  // 0.8.330 (Repulsion Armor — two seatings: "Whenever an enemy moves into an adjacent square, you can push that enemy 1
  // square as an immediate reaction. This power lasts until the end of the encounter."; Pike Hedge, Menacing Strike, Song
  // of the Siren): a trigger sentence whose clock is the sentence after it. The clock is moved to the front of the trigger
  // sentence it times, where the trigger reader takes a leading clock ("Until the end of the encounter, whenever …").
  rest = rest.replace(/(^|[.!]\s+)((?:in addition|additionally|also),?\s+)?((?:whenever|each time|every time)\b[^.]{5,300}?)\.\s*(?:this|the) (?:power|effect) lasts (until [^.]{5,120}?)\.(?=\s|$)/gi,
    (_a, pre: string, joiner: string | undefined, trig: string, clock: string) => {
      const c = clock.charAt(0).toUpperCase() + clock.slice(1);
      const t = trig.charAt(0).toLowerCase() + trig.slice(1);
      return `${pre}${joiner ? `${joiner.trim().replace(/,?$/, ',')} ${c.charAt(0).toLowerCase()}${c.slice(1)}` : c}, ${t}.`;
    });
  // 0.8.317 (round 2): a LEVITATION's pieces straddle sentences — "You can fly up to 4 squares vertically …, and hover
  // there until the end of your next turn. You have an altitude limit of 4, … When this flight ends, you descend to the
  // ground, taking no falling damage." (Levitation; Levitate, Boots of Levitation in their own words). Read out of the
  // text here and folded onto the `rise` the move reader makes (engine/altitude.ts): the hover clock, the limit, the
  // soft landing. Only a text that prints a vertical move is touched.
  const levitation: { hover?: DurationShorthand; limit?: number; softLanding?: boolean } = {};
  if (/\bsquares?\s+(?:vertically|upward|straight up|into the air)\b/i.test(rest)) {
    rest = rest.replace(/,?\s*and\s+(?:you\s+(?:can\s+)?)?(?:hover there|remain there,?\s*hovering above the ground)(?:\s+until the end of your next turn)?/i, () => { levitation.hover = 'eont'; return ''; });
    rest = rest.replace(/\byou have an altitude limit of (\d+)\b[^.]*\.?/i, (_a, n: string) => { levitation.limit = parseInt(n, 10); return ' '; });
    rest = rest.replace(/\byou (?:cannot|can't) (?:go|rise|fly) (?:any )?higher than (\d+) squares? above the ground\.?/i, (_a, n: string) => { levitation.limit = parseInt(n, 10); return ' '; });
    // 0.8.317 (round 2, review): Levitate's own spelling of the limit — "If some effect, such as a pit opening below
    // you, causes you to be more than 4 squares above the ground, you drop down to 4 squares above the ground. You do
    // not take damage from such a fall."
    rest = rest.replace(/\bif some effect\b[^.]*?\bcauses you to be more than (\d+) squares? above the ground,\s*you (?:drop|descend|float) (?:down )?to \d+ squares? above the ground\.?(?:\s*you do not take damage from such a fall\.?)?/i, (_a, n: string) => { levitation.limit = parseInt(n, 10); return ' '; });
    rest = rest.replace(/\b(?:when (?:the levitation|this flight|the flight|this power|the power|the effect) ends,?\s*)?you (?:descend|float|drift) (?:safely )?to the ground,?\s*(?:without taking|taking no) falling damage\.?/i, () => { levitation.softLanding = true; return ' '; });
  }
  // SC2: "You gain a +2 power bonus to damage rolls with weapon attacks BUT SUFFER a -2 penalty to AC" (Battle Fury
  // Stance) — a second timed effect on the same subject, said with the verb the defense rule reads.
  rest = rest.replace(/\bbut\s+(?:you\s+)?suffers?\s+(an?\s+[+-]?\d+\s+(?:[a-z]+\s+)?penalty\s+to)\b/gi, 'and you take $1');
  // SC2: "any attacker gains a +2 bonus to attack rolls against you" (Devastating Strike — two seated sheets; it had
  // compiled as a +2 for the BARBARIAN) is a penalty to the subject's own defenses, said so.
  rest = rest.replace(/\b(?:any|all|each|every)\s+(?:attackers?|enemy|enemies|creatures?)\s+(?:gains?|has|have)\s+an?\s+\+?(\d+)\s+(?:[a-z]+\s+)?bonus\s+to\s+(?:its\s+|their\s+)?attack\s+rolls\s+against\s+you\b/gi, 'you take a -$1 penalty to all defenses');
  // SC2: "your allies gain a +1 power bonus to attack rolls and a +3 power bonus to damage rolls WHILE THEY ARE ADJACENT
  // TO YOU" (Battleborn Acuity) — one scope over two bonuses: each bonus gets its own copy, as its own clause.
  rest = rest.replace(/\b(you|your allies|all your allies|each ally|the target|allies within \d+ squares of you)\s+(gains?)\s+(an?\s+[+-]?\d+\s+(?:[a-z]+\s+)?bonus\s+to\s+[a-z ]+?rolls?)\s+and\s+(an?\s+[+-]?\d+\s+(?:[a-z]+\s+)?bonus\s+to\s+[a-z ]+?rolls?)\s+(while|if|when|whenever)\s+([^.;]+?)(?=[.;]|$)/gi,
    (_a, subj: string, verb: string, a: string, b: string, w: string, c: string) => `${subj} ${verb} ${a} ${w} ${c}; ${subj} ${verb} ${b} ${w} ${c}`);
  // S8a: a Miss line's "the target is not dazed, stunned, or weakened" (Cruel Cage of Steel) is one list the clause
  // splitter would cut; its commas fold to "or" so the no-op reads whole.
  rest = rest.replace(new RegExp(String.raw`\b((?:is|are) (?:not|neither) (?:knocked prone|${CONDITION_ALT}))((?:\s*,\s*(?:knocked prone|${CONDITION_ALT}))+)(\s*,?\s*(?:or|nor|and)\s+(?:knocked prone|${CONDITION_ALT}))`, 'gi'),
    (_all, head: string, mid: string, tail: string) => `${head}${mid.replace(/\s*,\s*/g, ' or ')}${tail.replace(/^\s*,\s*/, ' ')}`);
  // "gains combat advantage and a +5 bonus to damage rolls against the triggering enemy" (Shield of Vengeance):
  // the "against" belongs to both halves — each gets its own.
  rest = rest.replace(/\b(gains?|has|have)\s+combat advantage\s+and\s+(an?\s+[+-]?\d+\s+(?:[a-z]+\s+)?bonus\s+to\s+[a-z ]+?)\s+(against\s+(?:the\s+|that\s+|its\s+)?(?:target|triggering\s+enemy|enemy|creature|it))\b/gi, '$1 $2 $3 and $1 combat advantage $3');
  // GRIND w5 (damage.vulnerableResist): the AMOUNT said in a sentence of its own — "You or one ally gains
  // resistance to all damage until the end of your next turn. THE RESISTANCE EQUALS YOUR CONSTITUTION MODIFIER."
  // (Blessing of Battle), "…has vulnerability to all damage until the end of your next turn. The vulnerability
  // equals your Constitution modifier." (Unraveling Action, Endangering Outrage). Neither half reads alone: the
  // grant has no number and the restatement has no subject. Folded into the "equal to" the grammar already reads.
  // Only a resistance whose object is a REAL type ("all damage", "fire damage") folds — "resistance to THAT damage
  // type" (Force Bubble, Elemental Resistance) names a type chosen at the table and stays a note.
  rest = rest.replace(new RegExp(String.raw`\b(resist(?:ance)?|vulnerab(?:le|ility))\s+to\s+(all\s+damage|(?:${DAMAGE_TYPE_WORDS.join('|')})(?:\s+damage)?)\b([^.;]*?)\.\s*The\s+(resistance|vulnerability)\s+(?:equals|is equal to)\s+([^.;]+?)\s*\.`, 'i'),
    (all: string, noun: string, type: string, tail: string, said: string, amount: string) =>
      (/^vulner/i.test(noun) === /^vulner/i.test(said) ? `${noun} to ${type} equal to ${amount}${tail}.` : all));
  // GRIND w5 (damage.vulnerableResist): the type said BEFORE the noun — "you gain PSYCHIC RESISTANCE equal to
  // one-half your level" (Alien Perspective, Psychic Resilience), "each target has darkvision and NECROTIC
  // RESISTANCE equal to 5 + your Wisdom modifier" (Shadow Investiture). The same rule the "resistance to psychic
  // damage equal to …" spelling reads, with the words swapped; only the "equal to" form is rewritten, so a
  // sentence that does something ELSE to a resistance ("its necrotic resistance is reduced by 5") still fails loud.
  // 0.8.330: a type-first LIST is rewritten whole first. The single-type rewrite took only its last type and the
  // "equal to" rule read the list from the first noun: "you gain necrotic resistance and radiant resistance equal to
  // 5 + your Intelligence modifier" (Theologian's Shield) resisted radiant only; "one ally within 5 squares of you gains
  // necrotic, psychic, or radiant resistance equal to 3 + your Wisdom modifier" (Illuminating Strike's augment 1) — a
  // CHOICE — gave the ENEMY a fixed radiant resistance. "and" lists every type; "or" is one type the user picks (the
  // "equal to" rule reads an "or" list as a choice). One noun for the whole list only: "necrotic resistance and radiant
  // vulnerability equal to 5 + this armor's enhancement bonus" (Shallow Grave Armor) is two riders under one amount —
  // reported whole, never half-read (it applied the vulnerability alone).
  // "resist 10 cold or resist 10 fire (your choice)" (Frostburn Armor) and "vulnerable 5 acid, cold, … or thunder (your
  // choice)" (Champion's Ring) are the same choice with the number first.
  {
    const T = DAMAGE_TYPE_WORDS.join('|');
    const typesIn = (s: string): string[] => s.match(new RegExp(String.raw`\b(?:${T})\b`, 'gi')) ?? [];
    // Two nouns under one amount: the "equal to" rule reads one noun per clause, so the sentence is reported whole.
    rest = rest.replace(new RegExp(String.raw`[^.;]*?\b(?:${T})\s+(resistance|vulnerability)\s+and\s+(?:${T})\s+(resistance|vulnerability)\s+equal to\s+[^.;]+`, 'gi'),
      (all: string, n1: string, n2: string) => {
        if (n1.toLowerCase() === n2.toLowerCase()) return all;
        notAutomated.push(norm(all).trim());
        return ' ';
      });
    rest = rest.replace(new RegExp(String.raw`\b((?:${T})(?:\s+(?:resistance|vulnerability))?(?:\s*,\s*(?:${T})(?:\s+(?:resistance|vulnerability))?)*\s*,?\s*(and|or)\s+(?:${T}))\s+(resistance|vulnerability)\s+(?=equal to\b)`, 'gi'),
      (all: string, list: string, joiner: string, noun: string) => {
        if ((list.match(/\b(?:resistance|vulnerability)\b/gi) ?? []).some(n => n.toLowerCase() !== noun.toLowerCase())) return all;
        return `${noun} to ${typesIn(list).map(t => `${t} damage`).join(` ${joiner.toLowerCase()} `)} `;
      });
    rest = rest.replace(new RegExp(String.raw`\b(resist|vulnerable)\s+(\d+)\s+((?:${T})(?:\s*,\s*(?:(?:resist|vulnerable)\s+\d+\s+)?(?:${T}))*\s*,?\s*or\s+(?:(?:resist|vulnerable)\s+\d+\s+)?(?:${T}))\s*\(your choice\)`, 'gi'),
      (all: string, noun: string, n: string, list: string) => {
        const amounts = list.match(/\b\d+\b/g) ?? [];
        if (amounts.some(a => a !== n) || (list.match(/\b(?:resist|vulnerable)\b/gi) ?? []).some(w => w.toLowerCase() !== noun.toLowerCase())) return all;
        return `${/^resist/i.test(noun) ? 'resistance' : 'vulnerability'} to ${typesIn(list).map(t => `${t} damage`).join(' or ')} equal to ${n}`;
      });
  }
  rest = rest.replace(new RegExp(String.raw`\b(${DAMAGE_TYPE_WORDS.join('|')})\s+(resistance|vulnerability)\s+(?=equal to\b)`, 'gi'),
    (_all, type: string, noun: string) => `${noun} to ${type} damage `);
  rest = rest.replace(/\b(?:pulled|pushed|slid)(?:\s*,\s*(?:or\s+|and\s+)?(?:pulled|pushed|slid))+\b/gi, 'forced-moved')
    .replace(/\bpulls?\s*,\s*pushes?\s*,?\s*(?:or|and)\s+slides?\b|\bpushes?\s*,\s*pulls?\s*,?\s*(?:or|and)\s+slides?\b/gi, m => (/pulls|pushes/.test(m) && !/\bpull\b|\bpush\b/.test(m) ? 'forcibly moves' : 'forcibly move'));

  // S2a: a roll table's rows are outcomes to pick, not riders to apply; the
  // table is lifted whole before the split, never a rain of "1." fragments.
  // S4 (misc.rollTable): its rows are now read into a `rollTable` effect the
  // seat resolves; only a table whose rows the row grammar could not find
  // stays one note.
  {
    const t = liftRollTable(rest);
    if (t.table) {
      const rows = t.table.rows.map(r => {
        // 0.8.331 (owed item 5 — Seed of Chaos): a row about a creature the grammar cannot bind ("the character", "the
        // creature", "the target of the attack" — the triggering ally's attack, on an action-point trigger) had applied its
        // bonus to the USER and its "grants combat advantage" to the ally. Said, not applied; the table keeps the row.
        if (t.table!.unbound || UNBOUND_ROW_SUBJECT.test(r.text)) {
          notAutomated.push(`${t.table!.die} ${r.min === r.max ? r.min : `${r.min}–${r.max}`}: ${r.label ? `${r.label}: ` : ''}${r.text}`.replace(/[.]+$/, ''));
          return { min: r.min, max: r.max, ...(r.label ? { label: r.label } : {}), text: r.text };
        }
        // 0.8.331 review (fix-grammar-1003 #9 — Chromatic Orb, the Prismatic cards: "1. Yellow: Radiant damage, and the target
        // is dazed (save ends)"): a row that names the attack's DAMAGE TYPE. The roll lands after the damage, and the
        // engine takes a power's type before its damage rolls, so the type is said in words that say so (the bare
        // "Radiant damage" note read as a leftover); the rest of the row is read as before.
        const typed = new RegExp(String.raw`^((?:${DAMAGE_TYPE_WORDS.join('|')})(?:\s+and\s+(?:${DAMAGE_TYPE_WORDS.join('|')}))?)\s+damage\s*(?:[,.;]\s*(?:and\s+)?|$)`, 'i').exec(r.text);
        // 0.8.348 (D-WEAPONS): the row's type is now APPLIED — the table is rolled with the damage it types
        // (`rollTable.typesAttack`, engine/typingTable.ts), and the row carries the type (`damageType`).
        const damageType = typed ? typed[1].toLowerCase().split(/\s+and\s+/) : null;
        // 0.8.351 (O-GRAMMAR-A item 8 — Chaotic Defense's row 1: "You gain temporary hit points equal to 2d6 + your Charisma
        // modifier"): a row that is one recovery formula is the closed recovery packet (pcRecoveryText.ts) — the clause grammar
        // read the "2" and noted "d6 + your Charisma modifier", so the row gave 2 temporary hit points.
        const recovery = !typed ? pcRecoverySentence(r.text) : null;
        const sub = recovery ? { effects: [recovery], notAutomated: [] as string[] } : parseEffectText(typed ? r.text.slice(typed[0].length) : r.text, ctx);
        notAutomated.push(...sub.notAutomated);
        // 0.8.331 (owed item 5): a row whose body reads to nothing at all is said, row by row — the table stays (the
        // other rows land), and this face of the die is the table's to resolve by hand.
        if (!sub.effects.length && !sub.notAutomated.length && !(typed && !r.text.slice(typed[0].length).trim())) notAutomated.push(`${t.table!.die} ${r.min === r.max ? r.min : `${r.min}–${r.max}`}: ${r.label ? `${r.label}: ` : ''}${r.text}`.replace(/[.]+$/, ''));
        return { min: r.min, max: r.max, ...(r.label ? { label: r.label } : {}), text: r.text, ...(sub.effects.length > 0 ? { effects: sub.effects } : {}), ...(damageType ? { damageType } : {}) };
      });
      // 0.8.351 (O-GRAMMAR-A item 8): a row that is every row above it ("4: You gain all three of the benefits described
      // above." — Chaotic Defense) takes their lists; the row's own note goes with it.
      if (!t.table.unbound) for (const r of rows) if (!r.effects?.length) { const kept = retainUseRow(r.text); if (kept) { (r as { effects?: Effect[] }).effects = kept; const at = notAutomated.findIndex(n => n.endsWith(r.text.replace(/[.]+$/, ''))); if (at >= 0) notAutomated.splice(at, 1); } }
      if (!t.table.unbound && fillAllAboveRows(rows as Array<{ min: number; max: number; text: string; effects?: Effect[] }>)) {
        for (const r of rows) { const at = r.effects?.length ? notAutomated.findIndex(n => n.replace(/[.]+$/, '').endsWith(r.text.replace(/[.]+$/, ''))) : -1; if (at >= 0) notAutomated.splice(at, 1); }
      }
      // A held table (#4) rolls nothing now: its clock is not the hit's, so it is said, not rolled.
      if (!t.table.held) effects.push({ kind: 'rollTable', die: t.table.die, rows, ...(rows.some(r => 'damageType' in r) ? { typesAttack: true as const } : {}) });
      // 0.8.331 review (#4): a held table's roll sentence is said beside its rows.
      if (t.note) notAutomated.push(t.note);
      rest = t.text;
    } else if (t.note) { notAutomated.push(t.note); rest = t.text; }
  }

  // ── S4 (item.consumableUsage, fix stage): the next-hit sentence of a coating ─────────────────
  // "The next creature successfully attacked by the weapon takes ongoing 5 poison damage (save ends)."
  // (Whetstone of Venom), "During this encounter, the next creature you hit with a weapon attack using the
  // poisoned item takes 6 extra poison damage, and it is dazed (save ends)." (Bloodroot Poison). The
  // sentence straddles the clause joins, and what it says is the RIDERS of the consume before it — they
  // wait on the weapon and ride the next hit with it (the engine's consume). It is lifted whole here and
  // attached once the clauses have produced the consume; with none to hang on, it is reported, never
  // applied to nobody. "During this encounter" is the coating's window, not a leftover.
  const nextHitSentences: string[] = [];
  {
    // (0.8.351, O-OPS-B: the sentence-start lookbehind `(?:^|(?<=[.;!]\s))` is a test now — Safari 16.0–16.3.)
    const re = guarded(/((?:during this encounter,?\s*|until the end of (?:the|this) encounter,?\s*)?the next (?:creature|enemy|target)(?:\s+(?:that\s+)?(?:you|it)\s+(?:successfully\s+)?(?:hits?|attacks?|damages?|strikes?)|\s+(?:successfully\s+)?(?:hit|attacked|damaged|struck))\b[^.;]*[.;]?)/gi, either(atStart, behind(/[.;!]\s$/i, 2)));
    rest = rest.replace(re, (_whole, sentence: string) => { nextHitSentences.push(sentence.trim()); return ' '; });
  }

  // "Breath weapon recharges, and the dragon uses it." Skip usage notes
  // ("recharges when first bloodied") — those are PowerUsage, not effects.
  {
    // S4: "the recharge fails and you regain the use of an expended encounter power" (Orb of Invasive
    // Fortune) is not a power recharging — a bare article is never a power's name, and a recharge that
    // FAILS gives nothing back.
    const m = /\b([A-Za-z][A-Za-z' ]{2,40}?)\s+recharges?\b(?!\s+when\b)(?!\s+fails?\b)(\s*,?\s*and\s+(?:the\s+)?[A-Za-z' ]{2,30}?\s+uses?\s+it\b)?/.exec(rest);
    if (m && !/^(?:the|a|an|this|that|it|its|your|his|her|their)$/i.test(norm(m[1]))) {
      effects.push({ kind: 'rechargeOther', powerName: norm(m[1]), ...(m[2] ? { use: true } : {}) });
      rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
    }
  }

  // "any dazing, stunning, or dominating effect on it ends" (Action
  // Recovery) — the gerund list straddles the ", or " clause join.
  {
    const m = /\bany\s+((?:[a-z]+ing(?:\s*,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+)?)+)\s*effects?\s+(?:on\s+([a-z ]+?)\s+)?ends?\b/i.exec(rest);
    if (m) {
      const which = (m[1].toLowerCase().match(/[a-z]+ing/g) ?? [])
        .map(g => GERUND_CONDITIONS[g]).filter((k): k is ConditionKind => !!k);
      if (which.length > 0) {
        // "…effect on it ends" inside TRAIT text is the monster clearing
        // its own conditions (Action Recovery), not the target's.
        const bare = /^(?:it|him|her|itself|himself|herself)$/i.test((m[2] ?? '').trim());
        const who = bare && ctx.who === 'trait' ? 'self' : whoFrom(m[2], ctx) ?? 'self';
        effects.push({ kind: 'endEffects', which, who });
        rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
      }
    }
  }

  // "Aftereffect: the target is slowed (save ends)" attaches to the
  // preceding save-ends effect rather than landing immediately.
  let aftereffectText: string | null = null;
  {
    // S8a: "After effect:" (Unleashed Vigor) is the compendium's spacing of the same field.
    const m = /\bAfter\s?effect:\s*([\s\S]*?)(?=\s*(?:Secondary Attack:|$))/i.exec(rest);
    if (m) {
      aftereffectText = norm(m[1]);
      rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
    }
  }

  // S6 (stance.aura): "You activate an aura 1 that lasts until the end of the encounter. Enemies grant combat
  // advantage and cannot shift while in the aura." (Briar Thicket) — the sentences after the grant that name
  // the aura are its body (the zone table), lifted here because they straddle the sentence joins; anything
  // else on the line stays a rider.
  let sentences = rest.split(SPLIT_SENTENCES_NOT_ABBREVIATION);
  {
    const ai = sentences.findIndex(s => AURA_GRANT.test(s.trim()));
    if (ai >= 0) {
      const g = AURA_GRANT.exec(sentences[ai].trim())!;
      const clock = durationFrom(g[5] ?? g[6] ?? g[1] ?? null, ctx) ?? ctx.lineDuration ?? null;
      if (clock) {
        const bodySentences: string[] = [];
        const keep: string[] = [];
        let grow: NonNullable<Extract<Effect, { kind: 'aura' }>['grow']> | null = null;
        for (const s of sentences.slice(ai + 1)) {
          // 0.8.331 (tkcI0L0puFQabJEx7g7t #2 — Wildfire Aura): "Once per round as a minor action while you are in
          // beast form, you can increase the aura's size by 1 (up to aura 5)" is the OWNER's permission, not the aura's body.
          const g2: ReturnType<typeof auraGrowFrom> = !grow ? auraGrowFrom(s) : null;
          if (g2 && g2 !== 'unread') { grow = g2; continue; }
          if (g2 === 'unread') { notAutomated.push(norm(s).replace(/[.]+$/, '')); continue; }
          if (/\b(?:the|this|that|your|its) aura\b|\b(?:in|within|inside) the aura\b|\bthe aura's\b/i.test(s) && !AURA_GRANT.test(s.trim())) bodySentences.push(s);
          // 0.8.330: "A creature can take this damage only once per turn." follows the aura's damage without naming it
          // (Elemental Wrath, Risen Sun, Stoke the Flames …) — the aura's own rule (`ZoneEffects.oncePerTurn`).
          else if (bodySentences.length > 0 && /^(?:a|any|each) creature can (?:take|suffer) (?:this|the|that) damage only once per turn\.?$/i.test(s.trim())) bodySentences.push(s);
          else keep.push(s);
        }
        // 0.8.351 (O-FLIGHT-B — Earth-Binder): the aura's grounding sentence is flightTextB1105.ts's.
        const fb = flightAuraBody(bodySentences);
        const z = parseZoneText(fb.rest.join(' '), { keywords: ctx.keywords ?? [] });
        notAutomated.push(...z.notAutomated);
        // "You activate an aura 2 on the target" (Malicious Guide Star): the aura is the target's.
        effects.push({ kind: 'aura', radius: parseInt(g[3], 10), effects: { ...z.effects, ...fb.fx }, duration: clock, label: ctx.sourceLabel ?? 'aura', who: (g[4] ? whoFrom(g[4], ctx) : whoFrom(g[2], ctx)) ?? 'self', ...(grow ? { grow } : {}) });
        sentences = [...sentences.slice(0, ai), ...keep];
      }
    }
  }
  // 0.8.330 (lane pn-wrong-auto-3 — Cloak of Doom: "Until the end of the encounter, any enemy within 3 squares of you grants
  // combat advantage to your allies, cannot teleport, and takes 5 damage whenever it misses with an attack."): a lasting
  // state on ANY enemy within N squares is the user's aura — whoever stands there while it lasts, not one creature picked
  // now. Read clause by clause as list items it is: one enemy within 3 had granted combat advantage for the encounter
  // ("any" read as "one"), and "cannot teleport" — its subject lost in the list — had landed on the user. Each state the
  // clause grammar reads is the aura's `whileInside` for enemies; one it cannot (a trigger of the creature's own: "takes 5
  // damage whenever it misses") is said.
  const AURA_STATE_KINDS = new Set<Effect['kind']>(['grantCA', 'condition', 'defenseBonus', 'attackPenalty', 'vulnerable', 'restrict', 'modifier', 'resist']);
  sentences = sentences.filter(s => {
    // (A STATE the creature is in: a verb of state right after the subject — "… that hits or misses any ally takes 4d6"
    // is a trigger, the subject's own event, and is not this shape.)
    const m = /^((?:until|for the rest of|as long as)\b[^,]{2,60}?),\s*any enem(?:y|ies) within (\d+) squares? of you\s+((?:grants?|cannot|can't|takes? an?|is|are|gains?|has|have|suffers? an?)\b.+?)\.?$/i.exec(s.trim());
    if (!m) return true;
    const clock = durationFrom(m[1], ctx);
    if (!clock) return true;
    const clauses = m[3].split(/\s*,\s*(?:and\s+)?|\s+and\s+(?=(?:takes?|grants?|cannot|can't|is|are|gains?|has|have|suffers?|provokes?)\b)/i).map(c => c.trim()).filter(Boolean);
    const whileInside: Effect[] = [];
    for (const clause of clauses) {
      // (Read with the sentence's own clock, which the aura's "while inside" replaces; a state only — damage dealt now
      // or on an event of the creature's is not one.)
      const read = /\b(?:whenever|when|each time|every time|if|after)\b/i.test(clause) ? null : parseEffectText(`The target ${clause} ${m[1].charAt(0).toLowerCase()}${m[1].slice(1)}.`, { ...ctx, who: 'effect' });
      if (!read || read.notAutomated.length || !read.effects.length || !read.effects.every(e => AURA_STATE_KINDS.has(e.kind))) { notAutomated.push(`any enemy within ${m[2]} squares of you ${clause}`); continue; }
      whileInside.push(...read.effects);
    }
    if (whileInside.length) effects.push({ kind: 'aura', radius: parseInt(m[2], 10), effects: { filter: 'enemy', whileInside }, duration: clock, label: ctx.sourceLabel ?? 'aura', who: 'self' });
    return false;
  });

  // SB2: "Before the attack, you can take 3d6 damage. If you do so, you gain a +1 bonus to the attack roll and do
  // not expend this power if you miss." (Ancient Clan Strike) — a cost the seat MAY pay, not damage the card
  // deals: the level-15 barbarian took its own 3d6 on every use. The offer and the "if you do so" sentence that
  // rides on it are reported whole; neither is applied.
  let optionalCost = false;
  let afterBoundary = false;
  let prevOpenedClock: DurationShorthand | null = null;
  // 0.8.330 (Iron Redoubt's Rune of Destruction): an attack a trailing-head clause offered and the guard below reported
  // ("you can use an opportunity action to make a melee basic attack against the target when it makes any attack …").
  let reportedAttack = false;
  // 0.8.330 (lane pn-wrong-auto-2): the PERMISSION the sentence before made (a granted action, a granted trigger) and the
  // damage its "if you do so" cost added — see `doSoCost` below.
  let sentIdx = -1;
  let lenAtPrev = effects.length;
  let lastPerm: { at: number; host: Effect } | null = null;
  let doSoDamage: Array<Effect & { kind: 'damage' }> = [];
  // S5 (move.shiftBeforeAfter): a sentence that opens with the timing carries it to every clause of its own.
  for (const sentence of sentences) {
    sentIdx += 1;
    {
      const added = effects.slice(lenAtPrev);
      const perm = [...added].reverse().find(e => (e.kind === 'grantedAction' && !e.now && !e.power) || e.kind === 'grantTrigger');
      if (perm) { lastPerm = { at: sentIdx - 1, host: perm }; doSoDamage = []; }
      lenAtPrev = effects.length;
    }
    // 0.8.351 (O-GRAMMAR-A item 8 — Alien Insight): a timed bonus to forced-move distances, read before the comma split.
    {
      const fd = timedForcedDistance(sentence, ctx.sourceLabel ?? 'effect');
      if (fd) { effects.push(fd); continue; }
      // 0.8.351 (O-GRAMMAR-A item 1 — Bear Shape and the werebeast shapes): the beast form a non-toggle card enters, its
      // priced end and the exit shift.
      if (werebeastFormSentence(sentence, ctx.sourceLabel ?? 'form', effects)) continue;
      // 0.8.351 (O-GRAMMAR-A item 7 — Dark Invocation, Fey Invocation, Words of Protective Fate): a row sentence of a table
      // rolled INSIDE a granted trigger joins that table whole (a half-read row is said, never half applied).
      if (joinRowSentence(sentence, effects, t => parseEffectText(t, { ...ctx, who: 'trigger' }), notAutomated)) continue;
    }
    // 0.8.339 (Mcsi0ZwR #3 — Surefooted Retort): "Reduce any pull, push, or slide from the triggering attack by a
    // number of squares equal to your Dexterity modifier" is a REDUCTION of the enemy's forced movement. Split at its
    // commas, the "or slide … a number of squares equal to your Dexterity modifier" clause read as a slide of the
    // triggering enemy. The whole sentence is reported before any clause is cut.
    if (/^\s*reduces?\b[^.]*\b(?:pulls?|pushes|push|slides?)\b[^.]*\bby\b/i.test(sentence)) {
      notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
      continue;
    }
    // 0.8.330 (lane pn-wrong-auto-2 — Beacon of Penance: "Once per round …, you can take a minor action to restore 10 hit
    // points to one ally within 2 squares of you. IF YOU DO SO, YOU TAKE 10 DAMAGE. This damage ignores your immunities and
    // resistances."; Bond of Protection; Bodyguard's Stance: "Whenever an ally adjacent to you takes damage, as a free
    // action reduce that damage by 5. You must use this ability anytime you are able. WHEN YOU DO SO, YOU TAKE 5 DAMAGE;
    // this damage that can't be reduce of redirected in any way."): the cost of the permission the sentence before made
    // is part of each use of it. Read as a sentence of its own, Bodyguard's 5 damage hit the fighter when it ENTERED the
    // stance, and Beacon of Penance and Bond of Protection healed or shielded for nothing. A cost the grammar cannot read
    // whole takes the permission with it: both are reported.
    {
      const s = norm(sentence).trim().replace(/[.]+$/, '');
      const recent: { at: number; host: Effect } | null = lastPerm && sentIdx - lastPerm.at <= 2 ? lastPerm : null;
      const host: Effect | null = recent?.host ?? null;
      if (host && host.kind === 'grantTrigger' && /^you must use this (?:ability|power) (?:any ?time|whenever|each time) you (?:are )?able$/i.test(s)) {
        host.trigger = { ...host.trigger, auto: true };
        lastPerm = { at: sentIdx, host };
        continue;
      }
      const qual = /^this damage (?:that )?(?:(ignores (?:all of )?your (?:immunities and resistances|resistances and immunities|resistances))|(can(?:'t|not) be reduced? (?:o[rf] redirected )?in any way))$/i.exec(s);
      if (qual && doSoDamage.length) {
        for (const d of doSoDamage) d.damage = { ...d.damage, ...(qual[1] ? { ignoreResist: true } : { unreducible: true }) };
        continue;
      }
      // 0.8.330 (lane pn-wrong-auto-2 — Extra Effort: "Reroll the saving throw with a +2 power bonus. The next saving throw you
      // make before the end of the encounter takes a -2 penalty."): the reroll's price, a one-use −2 on the user's next save
      // this encounter (spent by that save, not by the reroll it pays for). It was noted while the reroll was free.
      const nextSave = /^the next saving throw you make(?: before the end of (?:the|this) encounter| (?:during|in) this encounter)? takes an? -(\d+) penalty$/i.exec(s);
      if (nextSave) {
        effects.push({ kind: 'modifier', modifier: { source: ctx.sourceLabel ?? 'effect', applies: 'save', type: 'untyped', value: -parseInt(nextSave[1], 10), predicate: { kind: 'always' } }, duration: 'encounter', who: 'self', oneUse: true } as Effect);
        continue;
      }
      // 0.8.330 (Orb of Crimson Commitment: "Spend a healing surge to reroll the attack, adding a +5 power bonus to the attack
      // roll. You do not regain hit points by spending the healing surge."): the surge is the price, SPENT for no hit points
      // (`noHitPoints`), not the heal the clause before read (the wizard regained a surge's worth of hit points per reroll).
      if (/^you (?:do not|don't) regain (?:any )?hit points (?:by|for) spending (?:the|that|this) healing surge$/i.test(s)) {
        const at = effects.findIndex(e => e.kind === 'heal' && e.surge && (e.who ?? 'self') === 'self' && e.amount == null && e.dice == null && !e.noSurgeSpent);
        if (at >= 0) { effects.splice(at, 1, { kind: 'heal', surge: true, noHitPoints: true, who: 'self' }); continue; }
      }
      const doSo = /^(?:if|when) you do (?:so|this),?\s+(.+)$/i.exec(s);
      if (doSo && host) {
        const [cost, ...tail] = doSo[1].split(/\s*;\s*/);
        const inner: Effect[] = [];
        const innerNotes: string[] = [];
        parseClause(cost, { ...ctx, who: 'trigger' }, inner, innerNotes);
        const tailQual = tail.map(t => /^this damage (?:that )?(?:(ignores (?:all of )?your (?:immunities and resistances|resistances and immunities|resistances))|(can(?:'t|not) be reduced? (?:o[rf] redirected )?in any way))$/i.exec(t.trim()));
        const ok = inner.length > 0 && innerNotes.length === 0 && tailQual.every(Boolean)
          && inner.every(e => e.kind === 'damage' && (e.who ?? 'target') === 'self');
        if (ok) {
          const dmg = inner as Array<Effect & { kind: 'damage' }>;
          for (const q of tailQual) for (const d of dmg) d.damage = { ...d.damage, ...(q![1] ? { ignoreResist: true } : { unreducible: true }) };
          if (host.kind === 'grantedAction') host.effects.push(...dmg);
          else if (host.kind === 'grantTrigger') host.trigger = { ...host.trigger, then: { ...host.trigger.then, effects: [...(host.trigger.then.effects ?? []), ...dmg] } };
          doSoDamage = dmg;
          lastPerm = { at: sentIdx, host };
          continue;
        }
        const i = effects.indexOf(host);
        if (i >= 0) effects.splice(i, 1);
        lenAtPrev = effects.length;
        lastPerm = null;
        notAutomated.push(`${s} (the permission before it is not granted: its cost is not read)`);
        continue;
      }
    }
    // 0.8.330: the sentence after it that speaks of "THE attack roll" / "THE damage roll" ("You gain a power bonus to the
    // attack roll and the damage roll against the target equal to your Wisdom modifier.") is that attack's; it had become a
    // one-use bonus on the user's next attack this turn. Reported with it.
    if (reportedAttack && /\bthe (?:attack|damage) rolls?\b/i.test(sentence) && !/\bmake\b/i.test(sentence)) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); continue; }
    reportedAttack = false;
    // Speed recognition must not flatten an exclusive movement choice or an ally's
    // action-point permission. The latter lacks visibility, recipient and extra-action
    // continuation binding. Preserve the whole sentence before trigger/clause splitting.
    const speedMovement = /\b(?:shifts?|teleports?|moves?|flies|fly|walks?|jumps?)\b[^.!]*\bspeed\b/i.test(sentence);
    const exclusiveMovement = (/^either\b/i.test(sentence.trim())
      && !/^either\s+(?:before|after)\b/i.test(sentence.trim()) && /\bor\b/i.test(sentence))
      || exclusiveActionList(sentence);
    const allyActionPointMovement = /\b(?:when|whenever|each time)\b[^,]*\bally\b[^,]*\b(?:spends?|uses?) an action point\b/i.test(sentence);
    if (speedMovement && (exclusiveMovement || allyActionPointMovement)) {
      notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
      continue;
    }
    if (OPTIONAL_SELF_COST.test(sentence.trim())) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); optionalCost = true; continue; }
    if (optionalCost && /^if you do so\b/i.test(sentence.trim())) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); continue; }
    optionalCost = false;
    // 0.8.318 (round 3): a body that waits for a turn boundary — read before the clocks below take its head for one.
    // What happens "then" happens at that boundary too ("It then makes a basic attack against a creature of your
    // choice as a free action." — Confusion): never now, and reported whole.
    // Coverage batch 1: "You CAN then make a melee basic attack against that enemy as a free action …" (Dance of Blood)
    // is the same "then" — the attack was made the moment the stance was entered. After a REPEAT whose body picks one
    // creature, it is that pick's second half (`foldThenIntoRepeat`).
    if (afterBoundary && /^(?:(?:it|you|the target|he or she|they)\s+)?(?:can\s+|may\s+|must\s+)?then\b/i.test(sentence.trim())) {
      if (!foldThenIntoRepeat(sentence, ctx, effects)) notAutomated.push(norm(sentence).replace(/[.]+$/, ''));
      continue;
    }
    afterBoundary = false;
    // Coverage batch 1: a repeat inside a FORM this text entered ("You assume the guardian form of the verdant lord. …
    // In addition, at the start of each of your turns, …") rides the form's clock, as its other riders do; one that
    // CONTINUES a clocked sentence ("Until the end of your next turn, you gain a +2 power bonus … In addition, at the
    // start of your turn, each enemy adjacent to you takes 10 thunder damage." — Storm's Fury) rides that clock.
    // 0.8.360: an EVENT clock that opened the sentence is carried too ("Until you leave your current beast form or until
    // the end of the encounter, … In addition, you gain a +2 bonus to speed when you charge." — Primal Ape), as the
    // sentence's own clauses already carry it (`wordClock` below).
    const openedClock = (() => {
      const sd = ctx.lineDuration ? null : durationMatch(sentence.trim());
      const c = sd && sd.s === 0 ? durationFrom(sd.text, ctx) : null;
      if (typeof c === 'string') return c !== 'permanent' && c !== 'saveEnds' ? c : null;
      return c && c.kind === 'untilEvent' ? c : null;
    })();
    const carriedClock = /^(?:in addition|additionally|also)\b/i.test(sentence.trim()) ? prevOpenedClock : null;
    prevOpenedClock = openedClock;
    const formClock: DurationShorthand | null = !ctx.lineDuration && effects.some(e => e.kind === 'stance') ? 'stance' : carriedClock;
    // Coverage batch 1: "Shifting doesn't count toward this movement." narrows the moved-squares check before it.
    if (/^shifting (?:does not|doesn't) count (?:toward|towards) (?:this|that|the) movement$/i.test(norm(sentence).replace(/[.]+$/, '').trim()) && walkOnlySentence(effects)) continue;
    if (turnBoundarySentence(sentence, ctx, effects, notAutomated, formClock)) { afterBoundary = true; continue; }
    // 0.8.318 (round 3, Faulty Memory): a creature's ATTITUDE ("The target gains a +5 bonus to Insight if the target is
    // unfriendly to the character, or a +10 bonus if the target is hostile") is a social rule the engine keeps no state
    // for — reported whole, instead of in two pieces one of which read as a bonus nobody holds.
    if (/\bif the (?:target|creature) is (?:unfriendly|hostile|indifferent|friendly)\b|\b(?:unfriendly|hostile|indifferent|friendly) (?:to|toward) (?:you|the character)\b/i.test(sentence)) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); continue; }
    const lead = /^(?:either\s+)?(?:before\s+or\s+after|before|after)\s+(?:you\s+)?(?:make\s+|resolve\s+)?(?:the|this)?\s*attack\b/i.exec(sentence.trim());
    const sentenceTiming = lead ? timingIn(lead[0]) : null;
    // S8a (move.speedAndModes and every clocked rider): a sentence that OPENS with a word clock carries it to every
    // clause of its own — "Until the end of your next turn, you gain a fly speed of 8, and you can hover." (Platinum
    // Wings), "Until the end of the encounter, you gain resist 5 fire, and your allies gain a +1 bonus to AC". A
    // clause with a clock of its own keeps it; a rule clock or a stance clock is not carried (its owner is the
    // clause's to read).
    const sd = ctx.lineDuration ? null : durationMatch(sentence.trim());
    const sentenceClock = sd && sd.s === 0 ? durationFrom(sd.text, ctx) : null;
    // GRIND w15: the leading clock may be an EVENT clock rather than a word — "Until the end of your next turn
    // or until you attack, you gain resist 10 to all damage and you are insubstantial" (Flitting Shadow, Shade
    // Form). `durationFrom` returns a `{kind:'untilEvent'}` rule for it, and the string test above dropped it,
    // so every clause of the sentence lost its clock and the whole line was reported. An `untilEvent` rule names
    // its own end and is safe to carry; `while` / `stanceOf` rules are still the clause's own to read.
    // GRIND w15: the FORM card's own clock. "You assume the guardian form of the imperious phoenix until the end
    // of the encounter. WHILE YOU ARE IN THIS FORM, you gain a fly speed equal to your speed, and you can hover.
    // IN ADDITION, you gain resist 15 fire and resist 15 radiant." A stance clock was excluded above because on a
    // card that is not a stance there is nothing for it to point at — but once THIS text has produced a `stance`
    // effect there is, so from that point the stance clock is carried like any other, and a following sentence
    // that only says "In addition" / "Also" / "Furthermore" continues the form it just entered. Five form powers
    // (Imperious Phoenix, Life-Giver, Primordial Form, Living Iron, Raven Flock) put the clock on sentence one and
    // gave the sentences after it nothing.
    const inForm = !ctx.lineDuration && effects.some(e => e.kind === 'stance');
    // 0.8.330 (Mark of the Vigilante, Marshal's Pursuit, Bred for Battle): the HEAD of the benefit list a stance this
    // text entered opens — "Until the stance ends, you gain the following benefits." — is structure. The bullets after it
    // are the rules and ride the stance's clock (`alsoClock` below); the head applies nothing and was reported as a gap.
    if (effects.some(e => e.kind === 'stance') && /^(?:until the (?:stance|rage|aspect|form) ends|while (?:you are )?in this (?:stance|form|rage|aspect)),?\s+you (?:gain|have) the following (?:benefits|effects)\s*[.:]?$/i.test(norm(sentence).trim())) continue;
    const wordClock: DurationShorthand | null = typeof sentenceClock === 'string'
      ? (sentenceClock !== 'permanent' && (sentenceClock !== 'stance' || inForm) ? sentenceClock : null)
      : sentenceClock && (sentenceClock.kind === 'untilEvent' || sentenceClock.kind === 'untilTrigger') ? sentenceClock : null;
    // …and so does a BULLETED item of the benefit list the form opened ("While in this form, you gain the following
    // benefits. * Your reach increases by 2. * You gain resist 5 to all damage." — Primordial Form, Living Iron).
    const alsoClock = !wordClock && inForm
      && (/^(?:in addition|also|furthermore|moreover)\b/i.test(sentence.trim()) || BULLET_HEAD.test(sentence)) ? 'stance' as const : null;
    // Coverage batch 3: "Until the end of the encounter, you gain …. In addition, whenever you hit an enemy with a melee
    // attack, …" — a trigger head joined to the sentence before it rides the clock that sentence opened.
    const joinedTrigger = !wordClock && !alsoClock && carriedClock
      && /^(?:in addition|additionally|also|furthermore),?\s+(?:whenever|when|each time|every time|any time|the first time|the next time)\b/i.test(sentence.trim()) ? carriedClock : null;
    // 0.8.330 (Form of Mountain's Thunder, real-play telemetry): "You assume the guardian form of mountain's thunder until
    // the end of the encounter. … Once per round when you hit an enemy with a melee attack, each enemy marked by you takes
    // thunder damage equal to your Strength modifier." — a trigger on the user's own attack, with no clock of its own,
    // inside a FORM this text entered, is the form's benefit and rides its clock as the form's other riders do. Only the
    // user's own hit / miss / damage heads ("When you assume this form, …" is the moment of use, not this).
    const formTrigger = !wordClock && !alsoClock && !joinedTrigger && inForm
      && /^(?:once per (?:round|turn),?\s+)?(?:whenever|when|each time|every time)\s+you\s+(?:hit|miss|score a critical hit|reduce|bloody|deal damage)\b/i.test(sentence.trim()) ? 'stance' as const : null;
    // 0.8.360 (L5OJ49qV — Primal Ape: "Until you leave your current beast form or until the end of the
    // encounter, your size increases to Large, you gain a climb speed of 6 and a +2 bonus to AC and Fortitude, and your
    // melee attacks deal 2d6 extra damage. IN ADDITION, YOU GAIN A +2 BONUS TO SPEED WHEN YOU CHARGE."): a bonus the
    // user gains, joined by "In addition" to the clocked sentence before it and with no clock of its own, lasts as long
    // as that sentence does — as the joined trigger above does. Only "you gain a +N … bonus": anything else joined on
    // (a condition on the target, a move) keeps the reading it had.
    const joinedGain = !wordClock && !alsoClock && !joinedTrigger && carriedClock && !durationMatch(sentence.trim())
      && /^(?:in addition|additionally|also),?\s+you (?:also )?gain an? [+-]?\d+ (?:[a-z]+ )?bonus\b/i.test(sentence.trim()) ? carriedClock : null;
    const clock = wordClock ?? alsoClock ?? joinedTrigger ?? joinedGain ?? formTrigger;
    const cctx = sentenceTiming || clock ? { ...ctx, ...(sentenceTiming ? { sentenceTiming } : {}), ...(clock ? { lineDuration: clock } : {}) } : ctx;
    // S6: "you can see invisible creatures unless they are invisible as a result of being hidden" (Sharpen the
    // Senses) is a sight rule the engine has no state for — reported whole, never a condition on someone.
    if (/\b(?:can|could|may) see (?:invisible|hidden)\b/i.test(sentence)) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); continue; }
    // 0.8.317 (E1, Spirit of the Ram): "If the charge attack hits, …" rides the charge the sentence before it made.
    if (chargeHitSentence(sentence, cctx, effects, notAutomated)) continue;
    // 0.8.318 (owed round, Cosmic Vengeance): "If that hit was also a critical hit, …" rides the retaliation before it.
    if (critFollowUpSentence(sentence, effects, notAutomated)) continue;
    const targetBonus = timedTargetAttackBonus(sentence, cctx);
    if (targetBonus) { effects.push(targetBonus); continue; }
    // 0.8.317 (E1 fix round, Pursuit of the Hunter): timed riders against ONE creature the sentence names.
    const creatureRiders = timedCreatureRiders(sentence, cctx);
    if (creatureRiders) { effects.push(...creatureRiders); continue; }
    if (objectRetaliationSentence(sentence, cctx, effects, notAutomated)) continue;
    // S6: a trigger under a clock is one sentence, never its comma-cut clauses.
    if (triggerSentence(sentence, cctx, effects, notAutomated)) continue;
    // Coverage batch 3b: an answer to another creature's attack hung off a first clause ("…, and when an adjacent enemy hits
    // you with an attack, that enemy takes 5 psychic damage").
    if (joinedTriggerSentence(sentence, cctx, effects, notAutomated)) continue;
    // 0.8.306 (found beside Salamander Charge): a RETALIATION whose head the trigger reader above
    // could not take — "During this movement, any enemy that hits you takes fire damage equal to 5 + your Wisdom
    // modifier" (Steps of Grasping Fire), and 16 more cards with the same shape. The clause grammar bound the
    // "you" as the damage's subject, so the card dealt its retaliation damage TO ITS OWN USER the moment it was
    // used, with nothing in `notAutomated` to say so. Until the shape compiles to a granted trigger the sentence
    // is reported whole; a clocked "whenever an enemy hits you…" still goes through the reader above.
    // 0.8.317 (E1): the retaliation is a granted trigger now — read here, in either position in its sentence; what
    // the reader cannot hold is reported by it. The guard below stays for the shapes it does not state.
    if (retaliationSentence(sentence, cctx, effects, notAutomated)) continue;
    if (RETALIATION_SENTENCE.test(sentence.trim())) { notAutomated.push(norm(sentence).replace(/[.]+$/, '')); continue; }
    const printedPenalty=/\(save at ([+-]?\d+) ends( both| all)?\)[.;]?$/i.exec(sentence);
    if(printedPenalty){
      const normalized=sentence.replace(/\(save at [+-]?\d+ ends( both| all)?\)/i,'(save ends$1)');
      const parsed=parseEffectText(normalized,cctx);
      if(!parsed.notAutomated.length && parsed.effects.length===1 && stampSaveBonus(parsed.effects[0],Number(printedPenalty[1]))) effects.push(...parsed.effects);
      else notAutomated.push(sentence);
      continue;
    }
    const conditionalShared=/^If both attacks hit,\s*(.*)$/i.exec(sentence);
    const conditionalGroup=conditionalShared?sharedSaveSentence(conditionalShared[1],cctx):null;
    if(conditionalGroup){effects.push({kind:'when',predicate:{kind:'attackHits',count:'both'},then:[conditionalGroup]});continue;}
    // 0.8.351 (O-FLIGHT): the flying sentences (crash, clumsy while flying, a gentle fall, a fly-speed cap aura, a flight's
    // altitude limit) - flightText.ts.
    const flight=flightSentence(sentence,effects);
    if(flight){effects.push(...flight.effects);notAutomated.push(...flight.notes);continue;}
    const group=sharedSaveSentence(sentence,cctx);
    if(group){effects.push(group);continue;}
    if(/\(save ends (?:both|all)\)/i.test(sentence)){
      const tail=/^(.+?),?\s+and\s+((?:the target|it) .+)$/i.exec(sentence);
      const shared=tail?sharedSaveSentence(tail[2],cctx):null;
      const lead:Effect[]=[];const leadNotes:string[]=[];
      if(tail && shared) for(const clause of splitClauses(tail[1])) parseClause(clause,cctx,lead,leadNotes);
      // 0.8.351 (O-GRAMMAR-A item 8 — Trumpet the Eight Dooms' rows 5 and 7: "You push the target 3 squares, and it takes ongoing
      // 10 damage and is slowed (save ends both)"): a forced move before the shared save leads it as damage does.
      // 0.8.365 (lane R2): a Miss line's "Half damage, and the target is slowed and gains vulnerable 5 to all damage (save ends
      // both)" (Bitter-Frost Bolt, Progressive Toxin and the Miss lines of their family) — the half damage is the miss's own
      // (`halfOnMiss`, read by the compiler); the group after it is the sentence's rider.
      const halfLead = !!tail && /^half damage$/i.test(norm(tail[1]).trim());
      if(shared && halfLead) effects.push(shared);
      else if(shared && lead.length>0 && !leadNotes.length && lead.every(e=>e.kind==='damage'||e.kind==='forcedMove')) effects.push(...lead,shared);
      else notAutomated.push(sentence);
      continue;
    }
    // Coverage batch 3 (step 0): a sentence led by a TRIGGER HEAD ("Until the target drops to 0 hit points, when an ally
    // becomes bloodied by an attack while you are within 5 squares of the target, another ally … can spend a healing
    // surge" — Outpouring of Grief; "The first time any ally hits the target …, that ally can spend a healing surge" —
    // Zealous Sanction) or by an EVENT SUBJECT ("each ally who hits the target can choose to gain temporary hit points …"
    // — Emotional Wellspring) reaches the clause grammar only when no trigger reader took it. There the head was reported
    // and the body applied at once — the surge spent, the temporary hit points given (to the target), the extra damage
    // dealt the moment the power was used. A body whose event could not be read is never applied: whatever the sentence's
    // clauses made is taken back. The head the clause grammar reported stays the note (its words are the unread event;
    // the whole sentence would be classified by its body's words, some of them a no-play-effect family's); an event
    // subject it did not report is reported as it is printed. Clause by clause: the splitter keeps a head with its body
    // ("…, and whenever an ally hits it, that ally becomes invisible to the target …" — Vision Distortion). A power's own
    // lines only: a zone's or an aura's body sentences are its own reader's ("Whenever you or an ally ends his or her
    // turn in the zone, that character gains 5 temporary hit points" — Spirit Swarm).
    const ownLine = cctx.who === 'hit' || cctx.who === 'miss' || cctx.who === 'effect';
    // 0.8.330 (review fix A6 — Blinding Provocation: "Until the target is no longer blinded, whenever it misses with a
    // melee attack, you can slide the target 1 square as an opportunity action, and the target then makes a melee basic
    // attack against one creature of your choice as a free action"): the splitter hands the "…, and the target then
    // makes …" half over as a clause of its own, so once the event head before it was reported (its body withheld), the
    // continuation was read on its own and the blinded enemy attacked the moment it was hit. A clause that goes on from
    // a withheld head with "then" is that head's body too: reported whole, nothing of it applied.
    let headWithheld = false;
    // 0.8.365 (lane R2): "the next attack against the target from one of your allies …" — the whole sentence is the trigger's.
    {
      const fromAlly = ownLine ? nextAttackFromAllyRewrite(sentence) : null;
      if (fromAlly) { parseClause(fromAlly, cctx, effects, notAutomated); continue; }
    }
    for (const clause of splitClauses(sentence)) {
      if (headWithheld && ownLine && /^(?:,\s*)?(?:and\s+)?(?:then\b|(?:the target|the enemy|the creature|that (?:enemy|creature)|it|he or she|you|the ally|that ally)\s+(?:can\s+|must\s+)?then\b)/i.test(clause.trim())) {
        notAutomated.push(norm(clause).replace(/[.]+$/, '').trim());
        continue;
      }
      // Coverage batch 3: "any ally who hits the target before the end of your next turn gains temporary hit points …" (War
      // Song Strike), "each ally who hits or misses the target … gains a +2 power bonus to all defenses" (Ringing Blow) — the
      // ally-hit head said about its subject: "whenever an ally hits the target …, that ally gains …". ("The next ally who
      // hits it" is pass69's reader, below.)
      const allySubject = ownLine ? ALLY_SUBJECT_EVENT.exec(clause.trim()) : null;
      if (allySubject) {
        const [, joiner, lead, quant, verb, mid, pverb, tail] = allySubject;
        const rewritten = `${joiner ?? ''}${lead ?? ''}${/^the first$/i.test(quant) ? 'the first time' : 'whenever'} an ally ${verb} ${mid}, that ally ${pverb}${tail}`;
        if (triggerSentence(rewritten, cctx, effects, notAutomated)) continue;
      }
      const eventSubject = ownLine ? EVENT_SUBJECT_SENTENCE.exec(clause.trim()) : null;
      const trailing = ownLine && !eventSubject && TRAILING_EVENT_CLAUSE.test(clause.trim()) && !TRAILING_EVENT_EXCEPT.test(clause);
      // 0.8.330 (Forced Serenity): "…damage, and the target takes 10 psychic damage whenever it hits with an attack (save
      // ends)" — the target's own-attack answer as the sentence's second clause goes to the reader that reads it whole.
      if (trailing && TARGET_ATTACK_TAIL.test(norm(clause).replace(/[.]+$/, '').trim())) {
        const n1 = effects.length;
        const k1 = notAutomated.length;
        if (triggerSentence(clause, cctx, effects, notAutomated) && effects.slice(n1).some(e => e.kind === 'grantTrigger')) continue;
        effects.length = n1;
        notAutomated.length = k1;
      }
      const kept = ownLine && (TRIGGER_LED_SENTENCE.test(clause.trim()) || eventSubject || trailing) ? JSON.stringify(effects) : null;
      const n0 = effects.length;
      const k0 = notAutomated.length;
      parseClause(clause, cctx, effects, notAutomated);
      keepEachAllyHonest(clause, effects.slice(n0), notAutomated.length > k0);
      if (kept == null || effects.slice(n0).some(e => e.kind === 'grantTrigger')) continue;
      // 0.8.330 (Cloak of Doom's "takes 5 damage whenever it misses with an attack", Iron Redoubt's "you can use an
      // opportunity action to make a melee basic attack against the target when it makes any attack that doesn't include
      // you as a target", Insidious Doubt's "the first time it uses an opportunity or immediate action"): a TRAILING event
      // head no reader took. The clause grammar dealt the body the moment the power was used (the damage, the basic attack)
      // and noted the head, or nothing at all. The clause is reported whole and nothing of it applies — unless what it made
      // carries the event itself (a zone or an aura that answers the entering and the turn's start: Deep Freeze).
      if (trailing) {
        if (effects.slice(n0).some(e => e.kind === 'zone' || e.kind === 'aura')) continue;
        effects.splice(0, effects.length, ...(JSON.parse(kept) as Effect[]));
        notAutomated.splice(k0);
        headWithheld = true;
        // "…gains a +4 power bonus to speed AND CAN shift 1 extra square whenever he or she shifts" (Song of Speed): the
        // permission after "and can" is the head's; the grant before it stands when it reads whole on its own.
        const perm = /^(.+?),?\s+and\s+((?:can|may)\s.+)$/i.exec(norm(clause).replace(/[.]+$/, ''));
        if (perm && !TRAILING_EVENT_CLAUSE.test(perm[1]) && TRIGGER_WORD.test(perm[2])) {
          const lead: Effect[] = [];
          const leadNotes: string[] = [];
          parseClause(perm[1], cctx, lead, leadNotes);
          if (lead.length > 0 && leadNotes.length === 0) { effects.push(...lead); notAutomated.push(perm[2]); continue; }
        }
        notAutomated.push(norm(clause).replace(/[.]+$/, ''));
        if (/\bmake an? (?:[a-z]+ )*?attack\b/i.test(clause)) reportedAttack = true;
        continue;
      }
      const headNoted =notAutomated.slice(k0).some(n => TRIGGER_WORD.test(n) || EVENT_SUBJECT_WORDS.test(n));
      // An ATTACK event head the clause grammar read nothing of and reported nothing of ("Until the stance ends, whenever
      // you hit an enemy with a basic attack using a weapon, you can move …" became a free move usable at any time).
      const eventHead = !headNoted && !eventSubject ? ATTACK_EVENT_HEAD.exec(clause.trim()) : null;
      if (!headNoted && !eventSubject && !eventHead) continue;
      effects.splice(0, effects.length, ...(JSON.parse(kept) as Effect[]));
      headWithheld = true;
      if (!headNoted) notAutomated.push(norm(eventSubject ? eventSubject[0] : eventHead![1]));
    }
    // 0.8.309 (Battle Chant): once a sentence has CHOSEN a creature, "against that enemy" in the sentences after
    // it means the pick — the chooser binds it as their target. Carried on the context rather than by renaming
    // the words, because every other reader already knows what "that enemy" is and renaming it broke them.
    if (!ctx.chosenCreature && effects.some(e => e.kind === 'choose' && !e.options)) ctx = { ...ctx, chosenCreature: true };
  }

  // S6 (condition.endOrTransfer / condition.durationSpecial): "This effect ends if the target is attacked." /
  // "You can end the effect as a minor action." fold onto every timed effect before them in this text as an
  // event clock capped by the clock they had; one with nothing before it is reported, never applied to nobody.
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (e.kind !== 'endWhen') continue;
    const hosts = effects.slice(0, i).filter(isTimed);
    effects.splice(i, 1);
    // SB1: the stance the text entered before it takes the clock too ("This stance ends when you spend a
    // healing surge") — the stance condition's own duration, the riders ride the stance as they did.
    const stanceHost = e.who === 'owner' ? effects.slice(0, i).find((h): h is Effect & { kind: 'stance' } => h.kind === 'stance' && !h.duration) : undefined;
    if (stanceHost) { stanceHost.duration = { kind: 'untilEvent', event: e.event, who: 'owner', ...(e.action ? { action: e.action } : {}) }; continue; }
    if (hosts.length === 0) { notAutomated.push(e.event === 'ends' ? `the effect can be ended as a ${e.action ?? 'free'} action (nothing before it to end)` : `this effect ends when ${e.who === 'owner' ? 'you' : 'the target'} ${e.event === 'attacked' ? 'is attacked' : e.event === 'unconscious' ? 'falls unconscious' : e.event === 'usesPowerAgain' ? 'uses the power again' : e.event}`); continue; }
    for (const h of hosts) {
      const d = h.duration;
      // A clock that is already a rule keeps it (the first rule printed wins; the card's cap is the same). A
      // zone's or a conjuration's sustain clock is the Sustain command's, not an effect's.
      if (typeof d === 'string' && !d.startsWith('sustain')) h.duration = { kind: 'untilEvent', event: e.event, who: e.who, ...(e.action ? { action: e.action } : {}), also: d as DurationWord };
    }
  }

  // S6 (stance.entry): a card whose riders ride the stance clock IS a stance — "Until the stance ends, you gain
  // a +2 power bonus to AC" (Quicksilver Stance, whose Effect line never says "you assume") enters the stance
  // named by the card. The entry goes first so the riders land on a stance that exists.
  {
    const rides = (d: unknown): boolean => d === 'stance' || (!!d && typeof d === 'object' && (d as { also?: unknown }).also === 'stance');
    const onStance = effects.some(e => (isTimed(e) && rides(e.duration)) || (e.kind === 'grantTrigger' && rides(e.duration)) || (e.kind === 'aura' && rides(e.duration)));
    // Only a card that IS the stance enters one: a rider gated on a form entered elsewhere ("while you are in beast
    // form" — Bear Up, a theme power ridden by Wild Shape's form) rides that form's clock without entering anything.
    const entersOne = stanceCard || /\buntil the (?:stance|rage|aspect|form) ends\b|\bas long as (?:the|this) (?:stance|rage|aspect|form)\b|\bwhile (?:you are |you're |you remain )?in (?:this|the) (?:stance|rage|aspect|form)\b/i.test(rest);
    // 0.8.330 (lane pn-wrong-auto-2): a rider on the stance clock that is REPORTED whole ("Until the stance ends, you can
    // shift 4 squares as a move action whenever you hit …" — Prime Shift, Dervish's Challenge) still says the card is a
    // stance; reporting the permission must not take the stance with it.
    const reportedOnStance = notAutomated.some(n => /^until the (?:stance|rage|aspect|form) ends,[^.]*\b(?:can|may)\b[^.]*\b(?:as|use|take|spend) an? (?:free|minor|move|standard) action\b/i.test(n.trim()));
    if ((onStance || reportedOnStance) && entersOne && !effects.some(e => e.kind === 'stance')) {
      const form: 'stance' | 'rage' | 'aspect' | 'form' = kw.includes('rage') || /\buntil the rage ends\b|\bwhile raging\b/i.test(rest) ? 'rage'
        : /\buntil the aspect ends\b|\bin this aspect\b/i.test(rest) ? 'aspect'
        : kw.includes('polymorph') || /\buntil the form ends\b|\bin (?:this|beast) form\b|\bas long as the form\b/i.test(rest) ? 'form' : 'stance';
      effects.unshift({ kind: 'stance', label: (ctx.sourceLabel ?? form).toLowerCase(), modifiers: [], form });
    }
    // The entry goes first whatever sentence printed it (an aura lifted ahead of "You assume the form of living
    // magma" still rides a stance that exists when it lands).
    const si = effects.findIndex(e => e.kind === 'stance');
    if (si > 0) effects.unshift(...effects.splice(si, 1));
  }
  for (const sentence of nextHitSentences) attachNextHitRiders(sentence, ctx, effects, notAutomated);

  for (const rider of toggleExitMoves) {
    const host = effects.find((e): e is Extract<Effect, { kind: 'stance' }> =>
      e.kind === 'stance' && !!e.toggle && e.form === 'form'
      && (e.label.toLowerCase() === rider.from || rider.from.endsWith(e.label.toLowerCase())));
    if (!host) {
      notAutomated.push(`when changing from ${rider.from} form back, you can shift ${(rider.effect as Extract<Effect, { kind: 'shift' }>).squares} square`);
      continue;
    }
    const toggle = host as typeof host & { onToggleExit?: Effect[] };
    toggle.onToggleExit = [...(toggle.onToggleExit ?? []), rider.effect];
  }

  // S5 (move.noProvoke): a no-provoke sentence about the MOVE folds onto the move that precedes it in this text
  // (a shift never provokes, so the sentence adds nothing to one); with no move before it, it stays an effect and
  // lands on the subject as the turn's no-provoke condition. An attack scope stays for the compiler.
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (e.kind !== 'noProvoke' || e.scope !== 'move') continue;
    const isMoveLike = (x: Effect): x is Effect & { kind: 'move' | 'shift' | 'teleport' | 'charge' } => x.kind === 'move' || x.kind === 'shift' || x.kind === 'teleport' || x.kind === 'charge';
    let host = effects.slice(0, i).reverse().find(isMoveLike);
    // 0.8.322 (Pass Forward): the move may sit inside the creature pick that precedes the sentence ("You pick an
    // adjacent enemy and move up to your speed" — a `choose` around the user's own move).
    if (!host) {
      const pick = effects.slice(0, i).reverse().find((x): x is Effect & { kind: 'choose' } => x.kind === 'choose');
      host = pick?.then.slice().reverse().find(isMoveLike);
    }
    // 0.8.330 (`NoProvokeAmong`): an exemption for enemies named by what they are needs the walk to judge it; with no
    // walk before it (or a teleport, a charge) there is nothing to carry it, and it is reported rather than widened.
    if (e.among && host?.kind !== 'move' && host?.kind !== 'shift') {
      notAutomated.push(`you don't provoke opportunity attacks from ${e.among.first ? 'the first enemy you move away from' : e.among.condition ? `${e.among.condition} enemies` : 'enemies adjacent to you at the start of the move'} — no move to carry it`);
      effects.splice(i, 1);
      continue;
    }
    if (!host) continue;
    if (host.kind === 'move' && e.among) host.noProvokeAmong = e.among;
    else if (host.kind === 'move') {
      host.noProvoke = e.from ?? true;
      if (e.ifEndsAdjacent) host.noProvokeIf = 'endsAdjacentToTarget';
      // S8a (the rows stage's finding): "Before and after the attack, you can move 2 squares. This movement does not
      // provoke" (Whirlwind of Blades) — the sentence is about BOTH halves of a before-and-after move.
      const twin = effects.slice(0, i).reverse().find((x): x is Effect & { kind: 'move' } => x !== host && x.kind === 'move' && x.timing === 'before' && host.timing === 'after' && x.squares === host.squares);
      if (twin) twin.noProvoke = host.noProvoke;
    }
    effects.splice(i, 1);
  }
  // Wave 7 (move.speedAndModes): a mode scoped to the movement the card granted is printed AFTER it ("You shift 2
  // squares. You ignore difficult terrain during the shift.") but must hold WHILE it happens — `geometry.ts`
  // reads the trait at the moment each square is entered, so a condition applied after the shift resolved would
  // change nothing at all. The mode is lifted ahead of the move it was printed for. `thisTurn` is the signature
  // the scope rule above writes and nothing else does.
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (e.kind !== 'moveMode' || e.duration !== 'thisTurn') continue;
    const hi = effects.slice(0, i).map((x, j) => [x, j] as const)
      .reverse().find(([x]) => x.kind === 'move' || x.kind === 'shift' || x.kind === 'teleport' || x.kind === 'charge')?.[1];
    if (hi == null) continue;
    effects.splice(i, 1);
    effects.splice(hi, 0, e);
  }

  // 0.8.308: "You then howl in a blast 3 that includes the target. Each enemy in the blast …" — the sentences
  // after the announcement are the area's body. Only an announcement that produced nothing of its own collects
  // them (the one-breath spelling — Earthen Hail — already carries its rider and keeps whatever follows outside).
  {
    const ai = effects.findIndex(e => e.kind === 'areaEffect' && e.effects.length === 0);
    if (ai >= 0) {
      const area = effects[ai] as Effect & { kind: 'areaEffect' };
      area.effects.push(...effects.splice(ai + 1));
    }
  }

  // S5 (attack.targetingRule): "Choose an ally within 5 squares of you. That ally …" — everything after the pick
  // hangs on the chosen creature.
  // 0.8.331 review (fix-grammar-1003 #2): only a CREATURE pick — a branch pick (`options`) applies the branch taken and
  // never its own `then`, so what follows it stays beside it (Exaltation's +2 to the attack roll had been nested and lost).
  {
    const ci = effects.findIndex(e => e.kind === 'choose' && !e.options?.length);
    if (ci >= 0) {
      const choose = effects[ci] as Effect & { kind: 'choose' };
      choose.then.push(...effects.splice(ci + 1));
    }
  }

  if (aftereffectText) {
    const sub = parseEffectText(aftereffectText, ctx);
    notAutomated.push(...sub.notAutomated);
    const host = [...effects].reverse().find(e =>
      (e.kind === 'ongoing') || e.kind==='saveGroup' || (e.kind === 'condition' && (isSaveDuration(e.duration) || ['eont','sont','eotnt','thisTurn'].includes(String(e.duration)))));
    if (host && sub.effects.length > 0 && sub.notAutomated.length === 0) {
      if (host.kind === 'ongoing' || host.kind==='saveGroup') host.aftereffect = sub.effects;
      else if (host.kind === 'condition') {
        if(isSaveDuration(host.duration))host.duration={...(typeof host.duration==='object'?host.duration:{}),kind:'saveEnds',aftereffect:sub.effects};
        else host.aftereffect=sub.effects;
      }
    } else if (sub.notAutomated.length > 0) {
      notAutomated.push(`Aftereffect deferred: ${aftereffectText}`);
    } else if (sub.effects.length > 0) {
      notAutomated.push(`Aftereffect: ${aftereffectText} (no supported timed effect to attach to)`);
    }
  }

  // 0.8.317 (round 2): the levitation's hover, limit and soft landing ride the vertical move they belong to (read out of
  // the text by the pre-pass above). With no `rise` to hold them, what was read is reported rather than lost.
  if (levitation.hover || levitation.limit != null || levitation.softLanding) {
    const rises = effects.filter((e): e is Extract<Effect, { kind: 'rise' }> => e.kind === 'rise');
    for (const r of rises) Object.assign(r, { hover: r.hover ?? levitation.hover ?? 'eont', ...(levitation.limit != null ? { limit: levitation.limit } : {}), ...(levitation.softLanding ? { softLanding: true } : {}) });
    if (!rises.length) {
      if (levitation.hover) notAutomated.push('hover there until the end of your next turn');
      if (levitation.limit != null) notAutomated.push(`altitude limit of ${levitation.limit}`);
      if (levitation.softLanding) notAutomated.push('descend to the ground without taking falling damage');
    }
  }
  // 0.8.330 (lane pn-wrong-auto-2 — Precision Stance: "when an ally within 5 squares of you misses with an attack, you can
  // take an immediate interrupt to allow the ally to reroll the attack roll …"): an ally's missed attack is answered after
  // it has resolved, where a reroll changes nothing — the granted trigger spent the user's immediate action for nothing.
  for (let i = effects.length - 1; i >= 0; i -= 1) {
    const g = effects[i];
    if (g.kind !== 'grantTrigger' || g.trigger.when !== 'allyMisses') continue;
    const fx = g.trigger.then.effects ?? [];
    if (!(g.trigger.interruptEffect === 'rerollAttack' || fx.some(e => e.kind === 'rerollAttack' || e.kind === 'rollTwice'))) continue;
    effects.splice(i, 1);
    notAutomated.push(`${g.trigger.label}: the reroll of an ally's missed attack roll is not automated (the miss is answered after the attack has resolved) — make it by hand`);
  }
  // 0.8.331 (owed item 5 — "roll a d20. Once during this encounter, you can use that roll's result in place of …", "roll a
  // d6 to determine the distance you must teleport the creature"): a die rolled whose table never got a row is said. The
  // roll is kept (the table shows the number); what the number does was silent.
  for (const e of effects) {
    const tables = e.kind === 'rollTable' ? [e] : e.kind === 'when' ? [...e.then, ...(e.else ?? [])].filter((x): x is Extract<Effect, { kind: 'rollTable' }> => x.kind === 'rollTable') : [];
    for (const t of tables) {
      const said = ROLL_CLAUSE.get(t);
      if (!t.rows.length && said && !notAutomated.includes(said)) notAutomated.push(said);
    }
  }
  // 0.8.351 (O-GRAMMAR-B item 4 — Zephyr Carry): an unread slid object that is the anchor a later move names is that creature.
  bindAnchorMovers(effects);
  // The forced-movement list folded above is unfolded again in what is reported, so a note prints the card's words.
  for (let i = 0; i < notAutomated.length; i++) notAutomated[i] = notAutomated[i].replace(/\bforced-moved\b/g, 'pulled, pushed, or slid').replace(/\bforcibly moves\b/g, 'pulls, pushes, or slides').replace(/\bforcibly move\b/g, 'pull, push, or slide');
  return { effects, notAutomated };
}

// ── Zones and auras ───────────────────────────────────────────────────────

/**
 * Zone/aura body text → `ZoneEffects`. `ZoneEffects.filter` is a single
 * value, so a zone that penalises enemies AND conceals allies reports the
 * second filter in `notAutomated` (contract gap, fail loud).
 */
/**
 * S6 (zone.special): the locative that says a rule holds while a creature stands in the zone or the aura.
 *
 * The lasting area a card creates is not always called a "zone": the drow's Cloud of Darkness calls its own
 * "the cloud" and then refers to it as "it" ("creatures entirely within it are blinded until they exit"). Inside
 * `parseZoneText` — whose whole input is the sentences ABOUT that area — a bare "within it" / "inside it" names
 * the area and nothing else, so the pronoun is read as the locative it is. "Entirely within" is the card's way of
 * saying a creature whose whole footprint is inside — read by ENTIRELY_WITHIN into `ZoneEffects.occupancy`
 * (0.8.306); without the word the zone keeps the any-cell-inside reading every card has had.
 */
/** 0.8.363 (T2 item 5): "acid, cold, fire, lightning, and thunder damage" — a comma list of damage types before "damage". */
const ZONE_TYPE_LIST_RE = /\b(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)(?:,\s*(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder))+,?\s+and\s+(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\s+damage\b/gi;
const WHILE_INSIDE = /\b(?:while|whenever|when)\s+(?:they are |it is |you are |he or she is |they remain |it remains |you remain )?(?:entirely\s+|wholly\s+)?(?:within|in|inside)\s+(?:the|this|that|your|its)\s+(?:zone|wall|aura|cloud|area)\b|\b(?:entirely\s+|wholly\s+)?(?:within|in|inside)\s+(?:the|this|that|your|its)\s+(?:zone|wall|aura|cloud|area)\b|\b(?:while\s+(?:they are |it is |you are )?)?(?:entirely\s+|wholly\s+)?(?:within|inside)\s+it\b|\bwhile (?:they are |it is |you are )?(?:there|inside)\b/i;

/** 0.8.306: the printed "entirely within the cloud" / "wholly inside it" — the card asking for the WHOLE
 *  footprint, which `ZoneEffects.occupancy: 'entire'` records. The locative must name the area (or be the
 *  bare pronoun `parseZoneText` already reads as the area), so a placement clause elsewhere on the card
 *  ("the blast must be entirely within 10 squares of you") is not mistaken for it. */
const ENTIRELY_WITHIN = /\b(?:entirely|wholly)\s+(?:within|inside)\s+(?:(?:the|this|that|your|its)\s+(?:zone|wall|aura|cloud|area)|it)\b/i;

/** The clock a "…until it exits" clause carries IS the locative's own: the engine ends a `whileInside` rider the
 *  moment the creature leaves, so the tail adds nothing and must not be read as an unreadable duration. */
const UNTIL_EXITS = /\s*\buntil\s+(?:they|it|he or she|you)\s+(?:exits?|leaves?|moves? out of|is no longer (?:within|in|inside))\b[^.;]{0,30}/i;

/** S6: who a zone clause is about, from its subject words. */
function zoneFilterOf(clause: string): ZoneFilter {
  const s = clause.toLowerCase();
  if (/\byou (?:and|or) (?:your |each |any |an |one )?all(?:y|ies)\b|\byou (?:and|or) (?:each|any|an|one) ally\b|\byourself (?:and|or) (?:your )?allies\b/.test(s)) return 'allyOrSelf';
  if (/\ball(?:y|ies)\b/.test(s)) return 'ally';
  if (/\benem(?:y|ies)\b/.test(s)) return 'enemy';
  if (/\b(?:any|all|each|every) creatures?\b|\bcreatures\b/.test(s)) return 'creature';
  if (/\byou\b/.test(s)) return 'self';
  return 'creature';
}

export function parseZoneText(
  text: string | null | undefined,
  outer: { keywords?: string[]; split?: boolean } = {},
): { effects: ZoneEffects; notAutomated: string[]; follows?: 'self' | 'target'; endAs?: 'free' | 'minor' | 'standard'; endOwnTurn?: boolean; ownerConditions?: ConditionKind[]; ownerConditionText?: string; grow?: ZoneGrow; sides?: ZoneEffects[]; own?: string[]; actions?: ZoneAction1206[] } {
  const effects: ZoneEffects = {};
  const notAutomated: string[] = [];
  // 0.8.351 (O-GRAMMAR-A item 2): the zone's clauses for another side, when they clash with the first side's `whileInside`.
  const sides: ZoneEffects[] = [];
  if (!text || !text.trim()) return { effects, notAutomated };
  // 0.8.348 (D-GRAMMAR items 2 and 5): the dismissal's "during your turn", "Until the zone ends, you are slowed" and the
  // zone's own growth rule are read whole, before the clause split (dGrammar.ts `readZoneSentences`).
  const lane = readZoneSentences(text);
  text = lane.rest;
  const laneOut = { ...(lane.endOwnTurn ? { endOwnTurn: true } : {}), ...(lane.ownerConditions ? { ownerConditions: lane.ownerConditions, ownerConditionText: lane.ownerConditionText } : {}), ...(lane.grow ? { grow: lane.grow } : {}) };
  const ctx: EffectTextCtx = { who: 'zone', ...(outer.keywords ? { keywords: outer.keywords } : {}) };
  let follows: 'self' | 'target' | undefined;
  let endAs: 'free' | 'minor' | 'standard' | undefined;

  // 0.8.306: "any creature ENTIRELY WITHIN the cloud (except you) is blinded until it exits" (Cloud of
  // Darkness, FRPG p.140). The engine's occupancy was any-cell-inside, so a Large creature with one square
  // in the cloud was blinded by a card that says it is not. The word is a property of the whole area, not
  // of the one clause that prints it, so it is read once here and every occupancy test for this zone
  // follows it (`insideZone`). The locative has to name the area — "the burst must be entirely within 10
  // squares of you" is a placement rule on the range line and never reaches this text.
  if (ENTIRELY_WITHIN.test(text)) effects.occupancy = 'entire';
  // 0.8.363 (lane T2 item 5): "(a creature can take this damage only once per turn)" printed INSIDE the damage sentence
  // (Wall of Fire's family), or alone, and "… can only take this damage once per round" (Hunger of Hadar) — read once from
  // the whole text, so the engine and the by-hand table (utils/zoneTiming reads these fields) keep the same receipt.
  {
    const once = ZONE_ONCE_PER_RE.exec(text);
    if (once) { if (once[1].toLowerCase() === 'round') effects.oncePerRound = true; else effects.oncePerTurn = true; }
  }
  // 0.8.353 (O-GRAMMAR-E item 3 — Shadow Mire): "Any creature that tries to leave the zone must roll a d20. On a 10 or higher, it
  // cannot leave the zone during its current turn and its movement ends." — read whole, before the clause split.
  {
    const held = liftLeaveHold(text);
    if (held.hold) { effects.leaveHold = held.hold; text = held.text; }
  }
  // 0.8.365 (lane Z — "zones the table does not read"): the sentences read by KIND, whole (zoneKinds1206.ts) — the power's own
  // lines, the actions the zone gives, and the sentences with a reason of their own — and the rewrites into the words the
  // clauses below read. Asked for by the two zone tables (`split`: the PC compiler and the by-hand table), which keep the
  // own lines and actions apart; any other caller gets them as notes, as before.
  let own1206: string[] = [];
  let actions1206: ZoneAction1206[] = [];
  let lifted1206: ReturnType<typeof liftZoneSentences1206> | null = null;
  if (outer.split) {
    const lifted = liftZoneSentences1206(normalizeZoneText1206(text));
    lifted1206 = lifted;
    text = lifted.rest;
    own1206 = lifted.own;
    // 0.8.365 (lane Z3): what each action does, read by kind (zoneActs1206.ts); the zone carries them for the engine (`acts`).
    actions1206 = lifted.actions.map(a => ({ ...a, ...zoneActDo1206(a, (t) => parseEffectText(t, { who: 'effect' })) }));
    if (actions1206.length) effects.acts = actions1206;
    notAutomated.push(...lifted.notes);
  }

  // S6 (zone.special): "any creature that enters the zone, starts its turn there, or ends its turn there takes…"
  // (Burning Flux) — one list the clause splitter would cut in three; joined with "or" before the split.
  const joined = text.replace(/\b(enters? (?:the zone|the wall|it|there)|starts? its turn (?:there|in the zone|in it)|ends? its turn (?:there|in the zone|in it))\s*,\s*(?=(?:or\s+|and\s+)?(?:enters?|starts?|ends?)\b)/gi, '$1 or ')
    // 0.8.363 (lane T2 item 5 — Elemental Maw: "takes 10 acid, cold, fire, lightning, and thunder damage"): a damage-type
    // list is one amount's types, not clauses — "acid and cold and fire …" before the clause split cuts it at its commas.
    .replace(ZONE_TYPE_LIST_RE, m => m.replace(/,\s*(?:and\s+)?/g, ' and '))
    // 0.8.363 (T2 item 5 — Improved / Supreme Dread Presence: "takes necrotic damage equal to YOUR 5 + your Wisdom modifier"):
    // the printed stray "your" before the number.
    .replace(/\bequal to your (\d+(?:d\d+)?)\s*\+\s*your\b/gi, 'equal to $1 + your');

  // 0.8.351 (O-GRAMMAR-A item 2 — Mind's Bitter Betrayal: "While within the zone, enemies grant combat advantage to you, AND
  // ALLIES GAIN a +2 power bonus to all defenses"): the second side's half of a "while within the zone" sentence carries the
  // sentence's locative, which the clause split leaves with the first half. It is said as a sentence of its own (`sideSentences`).
  let lastSide: ZoneEffects['filter'] | null = null;
  let lastInsideSubject: string | null = null;
  // 0.8.351 (O-GRAMMAR-C item 1 — Hero's Beacon: "Any ally who starts his or her turn within the zone regains hit points …. Any
  // enemy that starts its turn within the zone takes 10 radiant damage."): a zone whose tick clauses speak to two sides keeps
  // each side's ticks in its own table (`sides`), under its own filter and its subject's qualifier. Both lists had gone under
  // one filter — the enemies healed, the allies burned (WRONG: Healing Sun, Hero's Beacon, Silver Rain, Gate Seal, Temporal
  // Acceleration, Rain Serpent Elemental, Dismissive Strike's Augment 6).
  const twoSided = twoSidedTicks(joined);
  const mainTick: { side: ZoneFilter | null } = { side: null };
  /** The table and subject of a two-sided zone's tick clause (null in a one-sided zone: the zone's own table, as before). */
  const sideTick = (c: string): { host: ZoneEffects; subject: TickSubject } | null => {
    if (!twoSided) return null;
    const subject = tickSubjectOf(c);
    return subject ? { host: sideTickHost(effects, sides, subject.side, mainTick), subject } : null;
  };
  /** 0.8.365 (lane H): a tick a one-sided zone's clause lays at `field`, for the side its sentence names (`zoneTickSide`): the
   *  field's own filter, so the zone's first filter (another clause's, or the old "enemies, else every creature" fallback) does
   *  not decide it — "Any ally who starts his or her turn in the zone regains 10 hit points" had healed the enemies inside too.
   *  A field that already ticks for another side keeps it; this side's tick goes to a table of its own (`sides`) for the two
   *  zone tables (`split`), which carry sides — a monster aura or zone (no sides) keeps both lists in one, for both sides (the
   *  owner's side when both are, else every creature), as before, rather than lose one. */
  /** The main table's fields whose filter `tickFor` laid (one the zone's own filter already says is dropped at the end). */
  const tickFilters = new Set<'onEnter' | 'onStartTurn' | 'onEndTurn' | 'onLeave'>();
  const tickFor = (field: 'onEnter' | 'onStartTurn' | 'onEndTurn' | 'onLeave', list: Effect[], side: ZoneFilter): void => {
    if (!list.length) return;
    const had = effects[field]?.length ? (effects.filters?.[field] ?? effects.filter ?? null) : null;
    if (had && had !== side && !outer.split) {
      const ownSide = (f: ZoneFilter): boolean => f === 'ally' || f === 'allyOrSelf' || f === 'self';
      effects[field] = [...(effects[field] ?? []), ...list];
      (effects.filters ??= {})[field] = ownSide(had) && ownSide(side) ? 'allyOrSelf' : 'creature';
      return;
    }
    const host = had && had !== side
      ? (sides.find(x => x.filter === side && !x.only && !x.exceptOwner) ?? (sides.push({ filter: side }), sides[sides.length - 1]))
      : effects;
    host[field] = [...(host[field] ?? []), ...list];
    if (host === effects && effects.filters?.[field] === undefined) tickFilters.add(field);
    (host.filters ??= {})[field] = side;
  };
  /** 0.8.353 (O-GRAMMAR-E item 2): the two-sided tick the clause before read (`lastTick`), and the one this clause reads. */
  let lastTickNext: { host: ZoneEffects; field: 'onEnter' | 'onStartTurn' | 'onEndTurn'; subject: TickSubject } | null = null;
  for (const rawClause of splitClauses(sideSentences(joined))) {
    const lastTick = lastTickNext;
    lastTickNext = null;
    let caTicked = false;
    let handled = false;
    let filterHere: ZoneEffects['filter'] | null = null;
    // 0.8.351 (O-GRAMMAR-A item 2 — Warding Flame: "You and each ally within the zone gain resist 10 fire, resist 10 radiant,
    // and A +2 POWER BONUS TO ALL DEFENSES. Each enemy within the zone gains vulnerable 5 fire …, and TAKES A -2 PENALTY TO ALL
    // DEFENSES."): the list's last item, cut off its subject by the clause split, is that subject's while inside.
    const clause: string = twoSided ? normalizeTickClause(continueInsideClause(rawClause, lastInsideSubject)) : continueInsideClause(rawClause, lastInsideSubject);
    const tick = sideTick(twoSided ? continueInsideClause(rawClause, lastInsideSubject) : clause);
    lastInsideSubject = insideSubjectOf(clause) ?? (WHILE_INSIDE.test(clause) ? null : lastInsideSubject);

    // Structural prose: the zone's own existence, extent and clock are
    // expressed by the `zone` Effect the caller builds, not by ZoneEffects.
    if (/\bcreates?\s+an?\s+(?:zone|area|wall|cloud)\b/i.test(clause)
      // A card may not use the word "zone" at all: "The burst creates a cloud of darkness that remains in
      // place until the end of your next turn" (Cloud of Darkness). The creation and its clock are the `zone`
      // Effect's, exactly as the "creates a zone" spelling is.
      || /\bthe\s+(?:burst|blast|area|wall|power|attack)\s+creates?\s+an?\s+[a-z' -]{1,40}?\s+(?:that|which)\s+(?:remains|lasts|persists|fills|stays)\b/i.test(clause)
      || /^(?:the )?(?:zone|wall|area|burst|blast|it)\b[^.;]{0,40}\blasts?\b/i.test(clause)
      // 0.8.306 (Salamander Charge, Fire Walk, Steps of Grasping Fire): "The squares you leave become a zone
      // that lasts until the end of your next turn", "each square you leave is filled with fire until the end
      // of your next turn" — the trail's extent and clock belong to the move that lays it (`MoveTrail`), the
      // same way "creates a zone" belongs to the `zone` effect.
      // 0.8.365 (lane Z): "the SPACE you leave becomes a zone" is the same trail.
      || /\b(?:squares?|space)\s+(?:that\s+)?you\s+(?:leave|vacate)\b/i.test(clause)
      || /\bthe (?:zone|wall) (?:remains|persists|fills|is created)\b/i.test(clause)
      // 0.8.311 (Flame Seed): "the squares adjacent to the target become a fiery zone that lasts
      // until the end of your next turn" — the zone's extent (`anchor: 'target'`, `excludeCenter`) and clock
      // are the `zone` Effect's, read by the power compiler; not a rider of the zone.
      || /\bsquares adjacent to (?:the target|it|the primary target) become\b/i.test(clause)
      // 0.8.330 (Cloud of Daggers, real-play telemetry): "The power's area becomes a zone that lasts until the end of
      // your next turn or until you end it as a minor action" — the zone's extent and clock are the `zone` Effect's.
      || /\b(?:the\s+)?(?:power's\s+)?(?:area|burst|blast|square)\s+becomes?\s+an?\s+(?:[a-z-]+\s+)?zone\b/i.test(clause)
      || /\bmust be (?:on|in|within)\b/i.test(clause)) handled = true;

    // S6 (zone.special): "When you move, the zone moves with you, remaining centered on you." (Rapid Recovery),
    // "the zone moves with the target" (Conduit of Ice); "You can end the zone as a minor action." (Winter Storm),
    // "As a minor action, you can dismiss the zone" (Invoke the Absolute Dark). Structure the `zone` effect carries.
    {
      const mv = /\bthe (?:zone|wall|aura) moves with (you|the target|it)\b|\bremaining centered on (you|the target|it|your space)\b|\bmoves with (you|the target|it),? remaining centered\b/i.exec(clause);
      if (mv) { follows = /^you/i.test(mv[1] ?? mv[2] ?? mv[3] ?? '') ? 'self' : 'target'; handled = true; }
      const en = /\b(?:you )?(?:can|may) (?:end|dismiss) (?:the|this) (?:zone|wall|aura)(?: as an? (free|minor|standard) action)?|\bas an? (free|minor|standard) action,? you (?:can|may) (?:end|dismiss) (?:the|this) (?:zone|wall|aura)\b/i.exec(clause);
      if (en) { endAs = ((en[1] ?? en[2] ?? 'free').toLowerCase() as 'free' | 'minor' | 'standard'); handled = true; }
      // 0.8.330 (Cloud of Daggers): the same end said inside the clock — "lasts until the end of your next turn OR UNTIL
      // YOU END IT AS A MINOR ACTION".
      // 0.8.331 (tkcI0L0puFQabJEx7g7t #2, "all auras/zones"): "… or until you end THE EFFECT as a free action during your
      // turn" (Mind's Bitter Betrayal) is the same end — its zone had kept only the encounter clock, the dismissal dropped.
      const enClock = /\bor until you (?:end|dismiss) (?:it|the effect|this effect|the zone|the wall) as an? (free|minor|standard) action\b/i.exec(clause);
      if (enClock && /\b(?:zone|wall|area|cloud)\b/i.test(clause)) endAs = enClock[1].toLowerCase() as 'free' | 'minor' | 'standard';
      // 0.8.330: "A creature can take this damage only once per turn." — the zone's one receipt per creature per turn.
      if (/^\(?(?:a|any|each) creature can (?:take|suffer) (?:this|the|that) damage only once per turn\)?\.?$/i.test(clause.trim())) { effects.oncePerTurn = true; handled = true; }
      if (/^(?:when|whenever|if) you move,?$/i.test(clause.trim())) handled = true;
    }

    // "all enemies within the zone take a -2 penalty to attack rolls"
    const pen = /\b(enem(?:y|ies)|all(?:y|ies)|creatures?)\b[^.;]{0,50}?\btakes?\s+an?\s*([+-]?\d+)\s+penalty to attack rolls/i.exec(clause);
    if (pen) {
      effects.attackPenalty = -Math.abs(parseInt(pen[2], 10));
      filterHere = /^enem/i.test(pen[1]) ? 'enemy' : /^all/i.test(pen[1]) ? 'ally' : 'creature';
      handled = true;
      // 0.8.330 (Defender Aura, real-play telemetry): "…when it makes an attack that does not include among its targets
      // either you or an ally of yours who has this aura active" — Appendix D #20's `unlessTargets`, which the card's
      // own compile had dropped in silence (the penalty landed on attacks against the knight too).
      if (/\battack that does(?:n't| not) include (?:among its targets )?(?:either )?you or an ally of yours who has this aura active\b/i.test(clause)) effects.unlessTargets = 'auraOwner';
      // 0.8.330 (lane pn-wrong-auto-3 — the monsters' Defender Aura: Elturgard Paladin "… an attack that does not include
      // the paladin or another creature that has an active defender aura as a target", Brom Martikova "… does not include
      // among its targets either Brom or an ally who has a similar aura active"): the same exemption in the third person.
      // Read past, the −2 fell on attacks against the paladin too.
      else if (/\battack that does(?:n't| not) include\b[^.;]*?\bor (?:an ally(?: of (?:yours|its|his|hers))?|another (?:creature|ally))\b[^.;]*?\b(?:has|have|with) (?:this|that|a similar|an? active|the same)\b[^.;]*?\baura\b/i.test(clause)) effects.unlessTargets = 'auraOwner';
      // "UNMARKED enemies in the aura …" (Elturgard Paladin) — marked enemies are exempt, as Brom's own sentence says.
      if (/\bunmarked enem(?:y|ies)\b/i.test(clause.slice(0, pen.index + pen[0].length))) effects.exemptIfMarked = true;
    }
    // 0.8.330 (Defender Aura): "Marked enemies are not subject to this aura." — Appendix D #20's `exemptIfMarked`.
    if (/^marked enemies are not subject to (?:this|the) aura\.?$/i.test(clause.trim())) { effects.exemptIfMarked = true; handled = true; }

    // "The zone grants concealment to the goblin hexer and its allies"
    const con = /\b(?:grants?|gains?|have)\s+concealment\b/i.exec(clause);
    if (con) {
      effects.concealment = true;
      const f: ZoneEffects['filter'] = /all(?:y|ies)/i.test(clause) ? 'ally' : /enem/i.test(clause) ? 'enemy' : 'creature';
      const clash = filterHere ?? effects.filter ?? null;
      if (clash && clash !== f) {
        notAutomated.push(`${norm(clause)} [ZoneEffects.filter is single-valued: kept '${clash}', this concealment applies to '${f}']`);
      } else {
        filterHere = f;
      }
      handled = true;
    }

    // 0.8.363 (lane T2 item 5 — Rain of Colorless Fire, Rain of Fire Needles, God Hammer: "AT THE START OF YOUR TURN, each
    // creature within the zone takes 3d10 + your Wisdom modifier fire damage"; Living Caltrop Swarm: "any creature within
    // the zone AT THE END OF YOUR NEXT TURN takes …"): the zone acts on its OWNER's turn, on everyone inside. With none of
    // the creature's own moment words this had fallen to the start of each creature's turn (or to nothing).
    const ownerStart = ZONE_OWNER_START_RE.exec(clause);
    const ownerEnd = ownerStart ? null : ZONE_OWNER_END_RE.exec(clause);
    let ownerMoment = false;
    if (!handled && (ownerStart || ownerEnd) && !ZONE_ENTERS_RE.test(clause) && !ZONE_STARTS_RE.test(clause) && !ZONE_ENDS_RE.test(clause)
      && /\b(?:within|in|inside)\s+(?:the|this|that|your)\s+(?:zone|area|wall|cloud)\b|\bwithin it\b/i.test(clause)) {
      const m = (ownerStart ?? ownerEnd)!;
      const body = norm(clause.replace(m[0], ' ').replace(/^\s*,\s*/, ''));
      const sub = parseEffectText(body, ctx);
      const strip = sub.effects.map((e) => { const copy = { ...e } as Record<string, unknown>; delete copy.who; return copy as unknown as Effect; });
      if (strip.length) {
        const field = ownerStart ? 'onOwnerStartTurn' as const : 'onOwnerEndTurn' as const;
        effects[field] = [...(effects[field] ?? []), ...strip];
        (effects.filters ??= {})[field] = zoneFilterOf(body);
        if (/\bnext turn\b/i.test(m[0])) effects.ownerTickNext = true;
        notAutomated.push(...sub.notAutomated);
        handled = true;
        ownerMoment = true;
      }
    }
    // 0.8.363 (T2 item 5 — Agony Field: "WHENEVER YOU TAKE DAMAGE FROM AN ATTACK, each enemy within the zone takes 5 psychic
    // damage"): an event that is none of the zone's moments. It had defaulted to the start of each creature's turn; the
    // zone now says it is by hand at that event and ticks at no moment it does not print.
    const eventLed = !handled ? zoneEventLed(clause) : null;
    if (eventLed && /\b(?:takes?|is|are|becomes?|regains?|gains?|grants?|falls?|knocked|slides?|pushe[sd]?|pulls?)\b/i.test(clause.slice(clause.indexOf(',') + 1))) {
      notAutomated.push(`${norm(clause).replace(/[.]+$/, '')} — by hand, when ${eventLed.replace(/^(?:whenever|when|each time|if)\s+/i, '')}`);
      handled = true;
    }
    // 0.8.363 (T2 item 5 — Elemental Maw: "Any creature that enters THE ORIGIN SQUARE of the zone or ends its turn there takes
    // …"; Temple of Resolution: "THE TARGET takes 25 radiant damage whenever it leaves the zone"): a tick on one square of the
    // zone, or on the power's target alone, which the zone's filter cannot name — said whole, never laid on everyone inside.
    if (!handled && (/\b(?:origin|center|central) square\b/i.test(clause) || /^\s*(?:the|that) (?:primary )?target\b/i.test(clause))
      && /\btakes?\b[^.;]*\bdamage\b|\b(?:is|becomes?) (?:knocked )?[a-z]+(?: until| \(save)/i.test(clause)
      && (ZONE_ENTERS_RE.test(clause) || ZONE_STARTS_RE.test(clause) || ZONE_ENDS_RE.test(clause) || zoneLeaveWords(clause))) {
      notAutomated.push(`${norm(clause).replace(/[.]+$/, '')} — by hand (only ${/target/i.test(clause.slice(0, 20)) ? 'the target' : 'that square'}, not everyone in the zone)`);
      handled = true;
    }

    // "any creature that enters the zone or starts its turn there takes 5 fire damage"
    const dmg = /\btakes?\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+((?:[a-z]+\s+(?:and\s+[a-z]+\s+)*)?)damage\b/i.exec(clause);
    if (dmg && !pen && !handled) {
      const eff: Effect = {
        kind: 'damage',
        damage: { dice: dmg[1].replace(/\s+/g, ''), type: typesIn(dmg[2], ctx), auto: true },
      };
      const enters = ZONE_ENTERS_RE.test(clause);
      // 0.8.363 (JDcwN44n): "Creatures that enter or START THEIR TURNS in the zone" (Hunger of Hadar, Righteous
      // Inferno …) — the plural and "his or her" were not read, so those zones ticked on entry only. Every moment test in
      // this reader takes them now.
      const starts = ZONE_STARTS_RE.test(clause);
      const endsTurn = ZONE_ENDS_RE.test(clause);
      // 0.8.363 (T2 item 5 — Temple of Resolution: "Any enemy OTHER THAN THE TARGET takes 25 radiant damage when entering the
      // zone …"): the exemption is not the filter's to hold — said beside the tick.
      if (/\bother than the (?:primary )?target\b/i.test(clause)) notAutomated.push(`${norm(clause).replace(/[.]+$/, '')} — the target is not exempted by the table; skip it by hand`);
      // 0.8.363 (T2 item 5 — Stonewrack: "Each creature that moves into the zone or within it WITHOUT SHIFTING OR CRAWLING takes
      // 2d6 damage"): the manner of the step is not judged — said.
      if (/\bwithout (?:shifting|crawling)\b/i.test(clause)) notAutomated.push(`${norm(clause).replace(/[.]+$/, '')} — a shift or crawl does not avoid it at the table; skip it by hand`);
      // 0.8.353 (O-GRAMMAR-E item 3 — Herald the Storm Unleashed: "Any creature that leaves the zone takes 5 thunder damage"): the
      // creature's own step out of the zone, not its turn's start (where the damage had landed, on everyone inside — WRONG).
      // 0.8.363 (T2 item 5 — Pillar of Guardian Flame: "When any enemy within the zone LEAVES IT or hits or misses you or your
      // allies outside it, that enemy takes 5 fire damage"; Radiant Cordon: "EXITS the zone"): leaving said with a pronoun or
      // "exits" (zoneMoments1205 zoneLeaveWords) is leaving too — it had ticked at the start of every creature's turn.
      if (!enters && !starts && !endsTurn && (leavesZoneClause(clause) || zoneLeaveWords(clause))) {
        tickFor('onLeave', [eff], zoneTickSide(clause));
        // Smite of the Flame Cage: "… that willingly leaves the zone OR THAT ATTACKS A CREATURE OUTSIDE THE ZONE takes 15 fire damage"
        // — the other moment is not hooked; the sentence is said.
        if (/\bor that (?!(?:willingly )?(?:leaves|exits)\b)|\b(?:leaves?|exits?) (?:it|the zone) or (?:hits|misses|attacks|makes)\b/i.test(clause)) notAutomated.push(`${norm(clause).replace(/[.]+$/, '')} — only the leaving is applied; the rest by hand`);
        handled = true;
      } else if (tick) {
        // 0.8.351 (O-GRAMMAR-C item 1): a two-sided zone — this side's own table and filter.
        if (enters) pushTick(tick.host, 'onEnter', [eff], tick.subject, clause);
        if (starts || (!enters && !endsTurn)) pushTick(tick.host, 'onStartTurn', [eff], tick.subject, clause);
        if (endsTurn) pushTick(tick.host, 'onEndTurn', [eff], tick.subject, clause);
        // The zone's own `filter` stays what the clause gave it before (other fields fall back to it); the tick has its own.
        if (!filterHere && tick.host === effects) filterHere = /enem/i.test(clause) ? 'enemy' : 'creature';
      } else {
      // 0.8.365 (lane H): the tick's side is the sentence's (`tickFor`); the zone's first filter keeps the old fallback.
      const side = zoneTickSide(clause);
      if (enters) tickFor('onEnter', [eff], side);
      if (starts) tickFor('onStartTurn', [eff], side);
      if (endsTurn) tickFor('onEndTurn', [eff], side);
      if (!enters && !starts && !endsTurn) tickFor('onStartTurn', [eff], side);
      if (!filterHere) filterHere = /enem/i.test(clause) ? 'enemy' : 'creature';
      }
      handled = true;
    }
    // 0.8.339 (u2vy6CKj — Devouring Flies): "When any enemy starts its turn within the zone, you or an ally of
    // your choice within 5 squares of you regains 6 hit points" — the heal goes to the SUBJECT the sentence names (the
    // zone's owner, or an ally the owner picks), never to the creature whose turn it is. The zone had healed the enemy.
    // Only the two-part shape — "<event head>, <subject> regains N" — is read here: "Any ally who starts his or her turn
    // within the zone regains 10 hit points" (Rapid Recovery) names ONE creature, the one whose turn it is, and stays
    // with the reader below (no `who`: the heal lands on the creature the zone ticks for).
    const heal = !handled ? /\bregains?\s+(\d+)\s+hit points\b/i.exec(clause) : null;
    const healHead = heal ? clause.slice(0, heal.index) : '';
    const healComma = healHead.lastIndexOf(',');
    const healSubject = healComma >= 0 ? healHead.slice(healComma + 1).trim() : '';
    if (heal && healComma >= 0 && healSubject && !/^(?:it|that creature|the creature|he or she|they|the ally|the enemy|that ally|that enemy)\b/i.test(healSubject)) {
      const subject = healSubject;
      const event = healHead.slice(0, healComma);
      const who = whoFrom(subject, ctx);
      const eff: Effect = { kind: 'heal', amount: Number(heal[1]), ...(who && who !== 'target' ? { who } : {}) };
      const enters = ZONE_ENTERS_RE.test(event || clause);
      const starts = ZONE_STARTS_RE.test(event || clause);
      const endsTurn = ZONE_ENDS_RE.test(event || clause);
      // 0.8.365 (lane H): whose moment it is — the event's subject — is the tick's own filter.
      const side = zoneTickSide(event || clause);
      if (enters) tickFor('onEnter', [eff], side);
      if (starts) tickFor('onStartTurn', [eff], side);
      if (endsTurn) tickFor('onEndTurn', [eff], side);
      if (!enters && !starts && !endsTurn) tickFor('onStartTurn', [eff], side);
      if (!filterHere) filterHere = zoneFilterOf(event || clause);
      handled = true;
    }

    // S6 (zone.special / stance.aura): what a creature HAS while it stands inside — "You and your allies gain
    // a +2 power bonus to AC while within the zone" (Numinous Shield), "you and your allies have cover while
    // within the zone" (Nature's Abundance), "while within the zone, you and your allies are insubstantial"
    // (Doorway to the Spirit World), "Enemies grant combat advantage and cannot shift while in the aura" (Briar
    // Thicket), "enemies in the zone cannot regain hit points" (Spirit Swarm), "all creatures are blinded while
    // they are within the zone" (Furnace of Sand). The locative is the clock: the engine applies each while the
    // creature is inside and ends it when it is not.
    if (!pen && !con && !ownerMoment && WHILE_INSIDE.test(clause) && !ZONE_ENTERS_RE.test(clause) && !ZONE_STARTS_RE.test(clause) && !ZONE_ENDS_RE.test(clause)
      && !/\benters?\b|\bstarts? (?:its|their|his or her) (?:next )?turns?\b|\bends? (?:its|their|his or her) (?:next )?turns?\b|\bthe (?:zone|wall|aura) persists\b|\boutside the (?:zone|wall|aura)\b|\bcan take an? \w+ action\b/i.test(clause)) {
      const stripped = norm(clause.replace(WHILE_INSIDE, ' ').replace(UNTIL_EXITS, ' ').replace(/^\s*,\s*|\s*,\s*$/g, '')).replace(/^(?:enemies|allies|creatures|all creatures|any creature|any enemy|any ally)\s+(?=(?:gain|have|are|is|take|cannot|can't|grant|lose|do))/i, m => `${m.trim().replace(/^any /i, 'each ')} `);
      const sub = parseEffectText(stripped, { ...ctx, lineDuration: 'encounter' });
      // Only what a creature HAS while inside rides the zone's clock — a timed rider. An act ("takes 10 damage",
      // "can make a saving throw") is not a state and is left to the rules below.
      const lasting = new Set(['condition', 'modifier', 'defenseBonus', 'attackBonus', 'attackPenalty', 'resist', 'vulnerable', 'immune', 'restrict', 'regeneration', 'moveMode', 'setDamageType', 'suppressTrait', 'affectedBy']);
      const kept = sub.effects.filter(e => e.kind !== 'grantCA' && lasting.has(e.kind));
      // 0.8.330 (lane pn-wrong-auto-3, Spirit Storm: "While within the zone, any ally gains a +1 bonus to attack rolls and
      // damage rolls AGAINST THE TARGET"): a rider scoped to the power's target cannot ride the zone — the zone gives its
      // riders with the creature inside as the target, so the scope would name the ally itself and never hold. Said whole.
      const scopedToUse = kept.some(e => e.kind === 'modifier' && !!e.modifier.against
        && ((e.modifier.against.from && e.modifier.against.from !== 'source') || (e.modifier.against.vsCreature && e.modifier.against.vsCreature !== 'source')));
      if (scopedToUse) { notAutomated.push(norm(clause).replace(/[.]+$/, '')); handled = true; }
      else if (sub.effects.some(e => e.kind === 'grantCA')) { effects.grantCA = true; const f0 = zoneFilterOf(clause); if (effects.filter && effects.filter !== f0 && f0 !== 'self' && f0 !== 'allyOrSelf') (effects.filters ??= {}).grantCA = f0; }
      if (!scopedToUse && (kept.length > 0 || sub.effects.some(e => e.kind === 'grantCA')) && sub.effects.every(e => e.kind === 'grantCA' || lasting.has(e.kind))) {
        const f = zoneFilterOf(clause);
        if (kept.length > 0) {
          // GRIND w13: the zone's own `filter` names the side, so `who` is dropped from every rider — and once it
          // is, the two subjects of "you AND YOUR ALLIES have cover while within the zone" (Nature's Abundance,
          // Doorway to the Spirit World) are the same rider written twice. De-duplicated here rather than by
          // refusing to read the second subject, which is a real subject everywhere else.
          // 0.8.351 (O-GRAMMAR-A item 2 — Life and Death Struggle, Summon Divine Presence): a second side's state when the first
          // side already holds the zone's `whileInside` — its own effect table (`sides`), never the first side's filter.
          const firstSide = effects.filters?.whileInside ?? (effects.whileInside?.length ? effects.filter : undefined);
          const host: ZoneEffects = firstSide && firstSide !== f
            ? (sides.find(x => x.filters?.whileInside === f) ?? (sides.push({ filter: f, filters: { whileInside: f } }), sides[sides.length - 1]))
            : effects;
          const seen = new Set((host.whileInside ?? []).map(e => JSON.stringify(e)));
          for (const e of kept) {
            const copy = { ...e } as Record<string, unknown>;
            delete copy.who;
            const key = JSON.stringify(copy);
            if (seen.has(key)) continue;
            seen.add(key);
            (host.whileInside ??= []).push(copy as unknown as Effect);
          }
          (host.filters ??= {}).whileInside = f;
        }
        if (!filterHere) filterHere = f === 'self' || f === 'allyOrSelf' ? 'ally' : f;
        handled = true;
        // 0.8.365 (lane Z — Wall of Gloom: "creatures (except you) are blinded while they are entirely in the zone"): the maker
        // is exempt from its own zone's state.
        if (/\bexcept (?:for )?you(?:rself)?\b/i.test(clause)) effects.exceptOwner = true;
        // Only a clause this rule took reports its leftovers; one it could not read is left to the rules below.
        notAutomated.push(...sub.notAutomated);
      }
    }

    // Conditions applied on entry / at turn boundaries ("any creature that
    // enters the zone is slowed until the end of your next turn").
    // 0.8.363 (T2 item 5): the moment words of zoneMoments1205 — gerunds ("when entering the zone or ending its turn there",
    // "passing through the zone or starting its turn in it"), "moves into", and leaving said with a pronoun.
    const anyMoment = ZONE_ENTERS_RE.test(clause) || ZONE_STARTS_RE.test(clause) || ZONE_ENDS_RE.test(clause);
    const leaveOnly = !anyMoment && (leavesZoneClause(clause) || zoneLeaveWords(clause));
    if (!handled && (leaveOnly || anyMoment)) {
      const sub = parseEffectText(clause, ctx);
      // S6: "any creature that ends its turn within the zone takes damage equal to your Charisma modifier" — a
      // damage the amount reader above could not (it wants a number); the clause grammar's damage rides here.
      const usable = dmg ? sub.effects.filter(e => e.kind !== 'damage') : sub.effects;
      if (usable.length > 0) {
        // The zone itself names who it hits (`filter`), so drop per-effect
        // subjects the sentence's "any creature that enters" implied.
        const strip = usable.map((e) => {
          const copy = { ...e } as Record<string, unknown>;
          delete copy.who;
          return copy as unknown as Effect;
        });
        if (tick) {
          // 0.8.351 (O-GRAMMAR-C item 1): a two-sided zone — this side's own table and filter.
          if (ZONE_ENTERS_RE.test(clause)) pushTick(tick.host, 'onEnter', strip, tick.subject, clause);
          if (ZONE_STARTS_RE.test(clause)) pushTick(tick.host, 'onStartTurn', strip, tick.subject, clause);
          if (ZONE_ENDS_RE.test(clause)) pushTick(tick.host, 'onEndTurn', strip, tick.subject, clause);
          // 0.8.353 (O-GRAMMAR-E item 2): the tick a following "and grants combat advantage until …" clause belongs to.
          lastTickNext = { host: tick.host, field: ZONE_STARTS_RE.test(clause) ? 'onStartTurn' : ZONE_ENDS_RE.test(clause) ? 'onEndTurn' : 'onEnter', subject: tick.subject };
          if (!filterHere && tick.host === effects) filterHere = /enem/i.test(clause) ? 'enemy' : 'creature';
          handled = true;
        } else {
        // 0.8.365 (lane H): the tick's side is the sentence's (`tickFor`); the zone's first filter keeps the old fallback.
        const side = zoneTickSide(clause);
        if (ZONE_ENTERS_RE.test(clause)) tickFor('onEnter', strip, side);
        if (ZONE_STARTS_RE.test(clause)) tickFor('onStartTurn', strip, side);
        if (ZONE_ENDS_RE.test(clause)) tickFor('onEndTurn', strip, side);
        // 0.8.353 (O-GRAMMAR-E item 3 — Mind-Numbing Presence: "any enemy that enters OR LEAVES the zone becomes dazed").
        if (leavesZoneClause(clause) || zoneLeaveWords(clause)) tickFor('onLeave', strip, side);
        if (!filterHere && !leaveOnly) filterHere = /enem/i.test(clause) ? 'enemy' : 'creature';
        handled = true;
        }
      }
    }

    // 0.8.353 (O-GRAMMAR-E item 2 — Rain Serpent Elemental: "Each enemy that starts its turn within the zone takes 2d8 lightning
    // damage AND GRANTS COMBAT ADVANTAGE UNTIL THE START OF ITS NEXT TURN"): in a two-sided zone the clause after a tick is that
    // tick's — the ticked creature grants combat advantage on its own clock, not while it stands inside.
    const tickField = ZONE_STARTS_RE.test(clause) ? 'onStartTurn' as const : ZONE_ENDS_RE.test(clause) ? 'onEndTurn' as const : ZONE_ENTERS_RE.test(clause) ? 'onEnter' as const : null;
    const caTick = tick && tickField ? { host: tick.host, field: tickField, subject: tick.subject } : lastTick;
    if (caTick && /\bgrants? combat advantage until the (?:start|end) of (?:its|his or her|their) next turn\b/i.test(clause)
      && !(caTick.host[caTick.field] ?? []).some(e => e.kind === 'grantCA')) {
      pushTick(caTick.host, caTick.field, [{ kind: 'grantCA', duration: /\bend of (?:its|his or her|their) next turn\b/i.test(clause) ? 'eont' : 'sont' } as Effect], caTick.subject, clause);
      handled = true;
      caTicked = true;
    }
    // "Any enemy inside the zone grants combat advantage to you."
    if (!caTicked && /\bgrants? combat advantage\b/i.test(clause)) {
      effects.grantCA = true;
      // 0.8.351 (O-GRAMMAR-A item 2 — Moonlight and Darkness: "Allies in the zone have partial concealment. Enemies in the zone
      // have vulnerable 10 radiant …, and THEY grant combat advantage"): who grants it is the clause's own side — "they" the
      // side the clause before named — kept on its own field (`filters.grantCA`), not the zone's first filter (allies).
      const caSide: ZoneEffects['filter'] = /all(?:y|ies)/i.test(clause) ? 'ally' : /enem/i.test(clause) ? 'enemy' : /^(?:,\s*)?(?:and\s+)?(?:they|it|these creatures|those creatures)\b/i.test(clause.trim()) && lastSide ? lastSide : 'creature';
      if (effects.filter && effects.filter !== caSide) (effects.filters ??= {}).grantCA = caSide;
      if (!filterHere) filterHere = caSide;
      handled = true;
    }

    if (/\bdifficult terrain\b/i.test(clause)) {
      effects.difficult = true; handled = true;
      // 0.8.311 (Nature's Growth): "difficult terrain for all creatures EXCEPT YOU" — the maker walks it freely;
      // "difficult terrain for enemies" hinders the other side alone (`zoneDifficultFor` judges each mover).
      if (/\bexcept (?:for )?you\b/i.test(clause)) effects.exceptOwner = true;
      else if (/\bfor (?:your )?enemies\b|\benemies (?:treat|consider)\b/i.test(clause)) (effects.filters ??= {}).difficult = 'enemy';
      // 0.8.351 (O-FLIGHT): "The zone is also difficult terrain for flying creatures" (Swarming Bats), "This difficult
      // terrain also affects flying enemies" (Song of Sublime Snowfall) — fliers pay it too (`ZoneEffects.aerial`).
      if (/\b(?:for|affects?) flying (?:creatures|enemies)\b/i.test(clause)) effects.aerial = true;
    }
    // 0.8.351 (O-FLIGHT): "Each square within the zone requires 2 extra squares of movement to enter" (Primal Morass) —
    // costlier than difficult terrain, and "Creatures ignore this effect while flying" is what a zone's terrain does to
    // fliers anyway (RC p.210), so that sentence is read and nothing more is needed.
    {
      const m = /\beach square (?:within|in|of) the zone (?:requires|costs) (\d+|one|two|three) extra squares? of movement to enter\b/i.exec(clause);
      if (m) {
        const n = SQUARE_WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10);
        effects.difficult = true; effects.extraCost = n; handled = true;
      }
      if (/^creatures ignore (?:this|the zone's) effect while flying\.?$/i.test(clause.trim())) handled = true;
    }
    // 0.8.353 (O-ITEMS2 — Hunger of Hadar: "a zone of darkness …, BLOCKING line of sight"): the participle too.
    if (/\b(?:blocks?|blocking) line of sight\b/i.test(clause)) {
      effects.blocksSight = true;
      handled = true;
      // "The cloud blocks line of sight for all creatures except you" — the exemption is printed in the same
      // breath as the blocking, and it belongs to the creature that made the zone.
      if (/\b(?:except|other than|but)\s+(?:for\s+)?you(?:rself)?\b/i.test(clause)) effects.exceptOwner = true;
    }
    // RC p.220, "Obscured Squares": a totally obscured square gives its occupant total concealment; a heavily or
    // lightly obscured one, partial. The card says which, and the zone carries the square's own property.
    if (/\btotally obscured\b/i.test(clause)) { effects.totalConcealment = true; handled = true; }
    // 0.8.353 (T-WALLS2): "heavily obscured" is its own tier — total concealment from a viewer that is not adjacent, partial
    // from one that is (heavyObscured1106.ts); it had been read as partial concealment from everyone.
    if (/\bheavily obscured\b/i.test(clause)) { effects.heavyObscured = true; handled = true; }
    if (/\blightly obscured\b/i.test(clause)) { effects.concealment = true; handled = true; }
    // 0.8.353 (O-ITEMS2, plan decision 11): the zone's own LIGHT — "a zone of darkness" (Hunger of Hadar, Invoke the Absolute
    // Dark), "a zone of dim light" (Twilight Torch), "a zone of bright light" (Flare); an aura's light is not read (lightVision1106.ts).
    { const lit = zoneLightOf(clause); if (lit) { effects.light = lit; handled = true; } }
    // "You are immune to these effects." (Cloud of Darkness) — the maker stands in its own cloud untouched.
    if (/^you (?:are|remain) (?:immune to|unaffected by) (?:these|this|the) (?:effects?|darkness|cloud|zone)\b/i.test(clause.trim())
      || /^(?:these|this) effects? (?:do|does) not affect you\b/i.test(clause.trim())) { effects.exceptOwner = true; handled = true; }
    // 0.8.353 (T-WALLS2): the wall's height — "The wall can be up to 4 squares high", "… 5 squares long and 2 squares high",
    // "a zone up to 4 squares high" (wallSquares1106.ts: a creature wholly above it is not in it).
    { const hm = /\b(\d+) squares? (?:high|tall)\b/i.exec(clause); if (hm && /\b(?:wall|zone|barrier)\b/i.test(clause)) { effects.height = parseInt(hm[1], 10); handled = true; } }
    // Sustain/move text is expressed by PowerDef.sustain + the Sustain command.
    if (/\bsustain\b/i.test(clause)) handled = true;
    // More zone bookkeeping the `zone` Effect already models.
    if (/^(?:move|minor|standard|free) action\s*:/i.test(clause)
      || /\bmoves? the (?:zone|wall)\b/i.test(clause)
      || /\bonly once per (?:turn|round)\b/i.test(clause)
      // S7: "(a creature can take this damage only once per turn)" (Wall of Fire) — the zone's own once-per-turn
      // rule, which the enter/tick bookkeeping keeps.
      || /\bcan (?:take|suffer) this damage only once\b/i.test(clause)
      || /\bcan be up to \d+ squares? (?:high|tall|long)\b/i.test(clause)
      || /\bthe (?:zone|wall) (?:can|must|is|does not)\b/i.test(clause)) handled = true;
    // The range/target prefix of an old-format body ("Area burst 3 within
    // 10", "automatic hit") is expressed by AreaSpec/attack, not here.
    if (/^(?:area|close|ranged|melee)\b/i.test(clause)
      || /^(?:automatic hit|targets? [a-z ]+)$/i.test(clause.replace(/[.,]/g, '').trim())) handled = true;

    if (filterHere && !effects.filter) effects.filter = filterHere;
    // 0.8.351 (O-GRAMMAR-A item 2): the side this clause named, for a "they" in the next one.
    { const named = /\ball(?:y|ies)\b/i.test(clause) ? 'ally' as const : /\benem(?:y|ies)\b/i.test(clause) ? 'enemy' as const : null; if (named) lastSide = named; }
    if (!handled) notAutomated.push(norm(clause));
  }

  // 0.8.330 (lane pn-wrong-auto-2 — Hail of Crystals: "Any creature that enters OR MOVES WITHIN the zone …"): a step within
  // the zone counts here as an entry does; the engine's entry is a step from outside otherwise (`enterZonesAndAuras`).
  // 0.8.363 (T2 item 5 — Stonewrack: "each creature that MOVES INTO THE ZONE OR WITHIN IT"): the same, said the other way round.
  if (effects.onEnter?.length && (/\bmoves?\s+(?:into\s+or\s+)?within\b/i.test(text) || /\bmoves?\s+into\s+(?:the|this)\s+(?:zone|area)\s+or\s+within\s+it\b/i.test(text))) effects.movesWithin = true;
  // 0.8.365 (lane H): a tick filter the zone's own filter already says is not kept twice.
  for (const f of tickFilters) {
    if (effects.filters?.[f] !== effects.filter) continue;
    delete effects.filters![f];
    if (!Object.keys(effects.filters!).length) delete effects.filters;
  }
  // 0.8.365 (lane Z2): what the gap kinds read whole (zoneGaps1206.ts) joins the zone's tables.
  if (lifted1206) applyZoneGaps1206(effects, sides, notAutomated, lifted1206, (t) => parseZoneText(t, outer.keywords ? { keywords: outer.keywords } : {}));
  return { effects, notAutomated, ...(follows ? { follows } : {}), ...(endAs ? { endAs } : {}), ...laneOut, ...(sides.length ? { sides } : {}), ...(own1206.length ? { own: own1206 } : {}), ...(actions1206.length ? { actions: actions1206 } : {}) };
}

// ── S7 (summon.conjuration / summon.spiritCompanion): what a conjuration IS ──

/**
 * A conjuration's own bookkeeping — where it stands, that it occupies a square, that allies can move through it,
 * that it lasts. The engine models all of that from the `conjure` Effect, so these sentences are not automation
 * gaps. Anything the conjuration DOES beyond what `parseConjurationText` reads (its attack, a bonus it grants) is
 * deliberately NOT here: those stay riders or notes.
 */
export const CONJURE_BOOKKEEPING_RE = new RegExp(
  '\\b(?:occupies (?:its|one|a|\\d+) squares?'
  + '|lasts? until|remains? until|persists? until'
  + '|can move through (?:it|them|the [a-z ]{1,24})'
  + '|(?:it|they) (?:can\'t|cannot|can) be attacked'
  + '|uses your defenses'
  + '|is destroyed if it takes any damage'
  + '|(?:enemies|creatures) can\'t enter'
  // The card's own attack made from the conjuration (Flaming Sphere): "When the sphere appears, it immediately
  // makes the following attack. While the sphere persists, you can make the attack as a standard action." — the
  // use's attack is made at the conjuring and again by the owner's standard action (`AreaOrigin 'conjuration'`).
  + '|immediately makes the following attack|(?:you )?can (?:make|use) (?:the|this|that) attack as a standard action'
  + '|in an unoccupied square)\\b',
  'i');

export interface ParsedConjurationText {
  label?: string;
  companion?: 'spirit';
  move?: ConjurationMove;
  endAs?: 'free' | 'minor' | 'standard';
  duration?: DurationShorthand;
  attackable?: ConjurationAttackable;
  aura?: ConjurationAura;
  blocks?: 'enemies' | 'all';
  /** The action used to command the card's printed attack while the conjuration persists. */
  attackAction?: 'free' | 'minor' | 'move' | 'standard';
  /** The sentences that are not the conjuration's own structure — the rider grammar reads them (fail loud). */
  rest: string[];
  notAutomated: string[];
}

/**
 * Update 1 (S7, summon.conjuration / summon.spiritCompanion): the sentences that describe what a conjuration IS,
 * read off the Effect line from "You conjure …" on. Structure lands on the `conjure` Effect the compiler builds;
 * every other sentence comes back in `rest` for the rider grammar, so no rule is lost. `level` resolves "10 +
 * one-half your level" (Call Spirit Companion's threshold).
 */
export function parseConjurationText(
  text: string | null | undefined,
  outer: { level?: number | null; keywords?: string[] } = {},
): ParsedConjurationText {
  const out: ParsedConjurationText = { rest: [], notAutomated: [] };
  if (!text || !text.trim()) return out;
  const halfLevel = Math.floor((outer.level ?? 1) / 2);
  const VERBS = String.raw`(?=\s+(?:takes?|gains?|is|are|grants?|regains?|loses?|cannot|can't|must|has|have)\b)`;
  const attackable = (): ConjurationAttackable => (out.attackable ??= { defenses: 'owner' });
  for (const raw of text.split(SPLIT_AFTER_DOT_BANG).map(s => s.trim()).filter(Boolean)) {
    // "(a creature can take this damage only once per turn)" (Wall of Fire) is the conjuration's own once-per-turn
    // rule, which the engine's enter/tick bookkeeping keeps.
    const sentence = raw.replace(/\s*\((?:a creature|it|each creature|any creature) can (?:take|suffer) this damage only once per (?:turn|round)\)/i, '');
    const s = norm(sentence);
    let handled = false;
    // "You conjure your spirit companion in an unoccupied square in the burst." (Call Spirit Companion), "You conjure
    // a Medium flaming sphere in an unoccupied square within range." (Flaming Sphere), "You conjure an illusory
    // duplicate of yourself in an unoccupied square within range." (Shadow Ally).
    const cj = /\b(?:you\s+)?conjures?\s+(?:an?\s+|your\s+|(?:two|three|four|\d+)\s+)?(?:\d+-foot-(?:tall|long|wide)\s+)?(?:(?:tiny|small|medium|large|huge|gargantuan)\s+)?([a-z' -]+?(?:,\s*[a-z' -]+?)*)(?=\s+(?:in|into|within|that|adjacent|at|of)\b|\.|$)/i.exec(s);
    if (cj) {
      // "a spectral, floating hand" — the adjectives before the noun are not the label.
      out.label = cj[1].trim().toLowerCase().replace(/^(?:[a-z-]+,\s*)+/, '');
      if (/\bspirit companion\b/i.test(s)) out.companion = 'spirit';
      handled = true;
    }
    // The clock: "The spirit lasts until you fall unconscious or until you dismiss it as a minor action.", "The sphere
    // occupies its square, and it lasts until the end of your next turn.", "The duplicate lasts until the end of the
    // encounter." — "until you dismiss it as a minor action" is the dismiss cost, not the clock.
    const lasts = /\b(?:lasts?|remains?|persists?)\s+((?:until|for the rest of|as long as)\s+[^.]+?)\.?$/i.exec(s);
    if (lasts) {
      const d = durationFrom(lasts[1]);
      if (d && typeof d !== 'string' && d.kind === 'untilEvent' && d.event === 'ends') { out.endAs = d.action ?? 'minor'; if (d.also) out.duration = d.also; }
      else if (d) out.duration = d;
      handled = true;
    }
    // "The illusion lasts for 1 hour" / "for 24 hours" — longer than any fight: the encounter's clock.
    if (/\b(?:lasts?|remains?|persists?)\s+for\s+(?:\d+|one|an?)\s+(?:hours?|days?|minutes?)\b/i.test(s)) { out.duration ??= 'encounter'; handled = true; }
    // "…or until you dismiss it as a minor action", "You can dismiss the sphere as a minor action", "you can end it as
    // a free action", "As a minor action, you can dismiss the duplicate".
    const dis = /\b(?:you\s+(?:can|may)\s+|until\s+you\s+)(?:dismiss|end)\s+(?:it|the\s+[a-z' -]+?|your\s+[a-z' -]+?)(?:\s+as\s+an?\s+(free|minor|standard)\s+action)?\b|\bas\s+an?\s+(free|minor|standard)\s+action,?\s+you\s+(?:can|may)\s+(?:dismiss|end)\b/i.exec(s);
    if (dis) { out.endAs = ((dis[1] ?? dis[2] ?? 'free').toLowerCase() as 'free' | 'minor' | 'standard'); handled = true; }
    // The owner moves it: "As a move action, you can move the sphere up to 6 squares." (Flaming Sphere), "As part of a
    // move action, you can move the duplicate 5 squares." (Shadow Ally), "When you take a move action, you can also
    // move the spirit a number of squares equal to your speed." (Call Spirit Companion), "Whenever you use a move
    // action, you can also move the duplicate 3 squares".
    const mv = /\b(?:(?:as|with|as part of)\s+an?\s+(move|minor|standard|free)\s+action|(?:when|whenever)\s+you\s+(?:take|use)\s+a\s+(move)\s+action),?\s+you\s+(?:can|may)\s+(also\s+)?move\s+(?:the|your|it|its|each|every|one)\s*[a-z' -]{0,30}?\s*(?:up to\s+)?(\d+\s+squares?|a number of squares equal to your speed|your speed)\b/i.exec(s);
    if (mv) {
      const rides = !!mv[2] || (!!mv[3] && /^move$/i.test(mv[1] ?? 'move') && /as part of/i.test(mv[0]));
      const cost = rides ? 'withMove' : ((mv[1] ?? 'move').toLowerCase() as 'move' | 'minor' | 'standard' | 'free');
      out.move = { squares: /speed/i.test(mv[4]) ? 'speed' : parseInt(mv[4], 10), cost };
      handled = true;
    }
    // "You can use a standard action to command it to make the attack" and "you can make the attack as a
    // standard action" are the same persistent-conjuration command. The compiler turns the card's attack into
    // the child PowerDef stored on the conjuration; this reader only records the printed action cost.
    const commandAttack = /\b(?:you\s+)?(?:can|may)\s+(?:(?:use|take|spend)\s+an?\s+(free|minor|move|standard)\s+action\s+to\s+(?:command\s+(?:it|the\s+[a-z' -]+?)\s+to\s+)?(?:make|use)\s+(?:the|this|that|following)\s+attack|(?:command\s+(?:it|the\s+[a-z' -]+?)\s+to\s+)?(?:make|use)\s+(?:the|this|that|following)\s+attack\s+as\s+an?\s+(free|minor|move|standard)\s+action)\b/i.exec(s);
    if (commandAttack) {
      out.attackAction = (commandAttack[1] ?? commandAttack[2]).toLowerCase() as 'free' | 'minor' | 'move' | 'standard';
      handled = true;
    }
    // What it can take: "The spirit can be targeted by melee or ranged attacks, and it uses your defenses." (Call
    // Spirit Companion), "The duplicate can be targeted by melee attacks and ranged attacks, although it lacks hit
    // points." (Shadow Ally), "You and the duplicate share your statistics and actions."
    if (/\bcan be (?:targeted|attacked)\b|\buses your defenses\b|\bshares? your (?:statistics|defenses)\b/i.test(s)) { attackable(); handled = true; }
    if (/\b(?:it|they)\s+(?:can't|cannot)\s+be\s+(?:attacked|targeted)\b/i.test(s)) { delete out.attackable; handled = true; }
    // The threshold: "If a single melee or ranged attack deals damage to the spirit equal to 10 + one-half your level
    // or higher, the spirit disappears" (Call Spirit Companion); "The duplicate disappears if a melee or a ranged
    // attack deals any damage to it" (Shadow Ally), "is destroyed if it takes any damage" → 1; a pool: "each square
    // of the wall has 20 hit points".
    const th = /\bdeals?\s+damage\s+to\s+(?:the|your|it)\s*[a-z' -]{0,30}?\s*equal\s+to\s+(\d+)(\s*\+\s*one-half\s+your\s+level)?\s+or\s+(?:higher|more)\b/i.exec(s);
    if (th) { attackable().threshold = parseInt(th[1], 10) + (th[2] ? halfLevel : 0); handled = true; }
    else if (/\b(?:disappears|is destroyed|vanishes|dissolves|ends)\s+if\s+(?:[a-z' ,]*?)(?:deals?\s+(?:any\s+)?damage\s+to\s+it|it\s+takes\s+(?:any\s+)?damage|an?\s+(?:melee\s+or\s+a?\s*ranged\s+)?attack\s+hits\s+it)\b|\bif\s+(?:it|the\s+[a-z' -]+?)\s+(?:takes\s+(?:any\s+)?damage|is\s+hit\s+by\s+an\s+attack),?\s+(?:it|the\s+[a-z' -]+?)\s+(?:disappears|is destroyed|vanishes|dissolves)\b/i.test(s)) { attackable().threshold = 1; handled = true; }
    const hp = /\b(?:has|have)\s+(\d+)\s+hit points\b/i.exec(s);
    if (hp) { attackable().hp = parseInt(hp[1], 10); handled = true; }
    // Whom it blocks: "Enemies cannot move through its space, but allies can." (Call Spirit Companion), "Enemies
    // cannot move through the duplicate's space" (Shadow Ally), "creatures can't enter its space".
    if (/\benemies\s+(?:can't|cannot)\s+(?:move through|enter)\b/i.test(s)) { out.blocks = 'enemies'; handled = true; }
    else if (/\b(?:creatures|no creature)\s+(?:can't|cannot)\s+(?:move through|enter)\b/i.test(s)
      || /\boccupies (?:its|one|a) (?:square|space)\b/i.test(s)) { out.blocks = 'all'; handled = true; }
    // What it does around it: "Any creature that starts its turn adjacent to the sphere takes 1d4 + Intelligence
    // modifier fire damage." (Flaming Sphere), "Any enemy that ends its turn within 2 squares of the X …" — the zone
    // table's rules with the radius the sentence prints; the locative is rewritten to the zone table's own word.
    // 0.8.351 (O-CONJ-B — Tentacles of Cryonax): "Each creature OTHER THAN YOU that starts its turn adjacent to A tentacle
    // takes 5 cold damage, and it is slowed until the end of its next turn." — the exception and the article "a" were not
    // read, so the sentence fell to the rider grammar: 5 cold damage to the caster and a slow on the burst's enemies at the
    // use. The exception is the owner's own (`exceptOwner`).
    // 0.8.367 (lane S — Obedient Servant: "Any MARKED enemy that starts its turn adjacent to the servant takes damage equal to
    // your Wisdom modifier"): the creature's state before the noun gates each rule on the creature in the aura.
    const au = new RegExp(String.raw`\b(?:any|each|every|an?)\s+(?:(marked|bloodied)\s+)?(?:creature|enemy|ally)(\s+other\s+than\s+you)?\s+that\s+(?:starts?|ends?|begins?)\s+(?:its|their)\s+turn\s+(adjacent to|within\s+(\d+)\s+squares?\s+of)\s+(?:the|your|it|an?|each|any)\b\s*[a-z' -]{0,30}?${VERBS}`, 'i').exec(s);
    if (au) {
      const gate: Predicate | null = au[1] ? (au[1].toLowerCase() === 'marked' ? { kind: 'target.has', condition: 'marked' } : { kind: 'target.isBloodied' }) : null;
      au.splice(1, 1);
      const radius = au[3] ? parseInt(au[3], 10) : 1;
      const loc = new RegExp(String.raw`\b(?:adjacent to|within\s+\d+\s+squares?\s+of)\s+(?:the|your|it|an?|each|any)\b\s*[a-z' -]{0,30}?${VERBS}`, 'i');
      let zs = s.replace(loc, 'in the zone').replace(/\s+other\s+than\s+you\b/i, '').replace(/\b(any|each|every|an?)\s+(?:marked|bloodied)\s+(creature|enemy|ally)\b/i, '$1 $2');
      // "… takes 5 cold damage, and it is slowed until the end of its next turn." — the second rule is the same
      // creature's: said again with the sentence's own head, so the zone grammar reads both (it read only the first).
      const head = /^(.*?\b(?:starts?|ends?|begins?)\s+(?:its|their)\s+turn\s+in\s+the\s+zone)\s+/i.exec(zs);
      if (head) zs = zs.replace(/,?\s+and\s+(?:it|they)\s+(?:is|are)\s+/i, `. ${head[1]} is `);
      const z = parseZoneText(zs, { keywords: outer.keywords });
      if (au[1] && Object.keys(z.effects).length > 0) (z.effects as ZoneEffects).exceptOwner = true;
      if (gate) for (const [k, v] of Object.entries(z.effects)) {
        if (Array.isArray(v) && v.length && v.every(x => x && typeof x === 'object' && 'kind' in x)) (z.effects as Record<string, unknown>)[k] = [{ kind: 'when', predicate: gate, then: v as Effect[] }];
      }
      if (Object.keys(z.effects).length > 0) {
        out.aura = { radius, effects: { ...(out.aura?.effects ?? {}), ...z.effects } };
        out.notAutomated.push(...z.notAutomated);
        handled = true;
      }
    }
    if (CONJURE_BOOKKEEPING_RE.test(s)) handled = true;
    if (!handled) out.rest.push(sentence);
  }
  return out;
}

// ── S7 (summon.summon): the summon's stat line ─────────────────────────────

export interface ParsedSummonText {
  label: string;
  size?: CreatureSize;
  count: number;
  speed?: number;
  speeds?: Speeds;
  traits: TraitKey[];
  resist: Array<{ type: string; value: number }>;
  defenseBonus: Partial<Record<DefenseKey, number>>;
  firstCommandFree?: boolean;
  commandAll?: boolean;
  loseSurgeOnLast?: boolean;
  /** 0.8.367 (lane S): "When the dancing weapon drops to 0 hit points, it is not destroyed, and you don't lose a healing
   *  surge" (Dancing Weapon, Animate Arbalester), "When the clockwork wasp drops to 0 hit points, you don't lose a healing
   *  surge" (Clockwork Acid Wasp) — the card's exception to the summoning rules' price. */
  noSurgeLoss?: boolean;
  /** 0.8.367 (lane S): "The black reaper has reach 2" — the reach its commands print ("Reach 2; targets …"). */
  reach?: number;
  /** The sentences that are not the summon's own structure — the rider grammar reads them as the summoner's. */
  rest: string[];
  notAutomated: string[];
}

/** The summoning rules restated on the card (PHB2 p.219 / AP): the engine's own rules, never a gap. */
const SUMMON_RULES_RE = [
  /\byou can give (?:the|a|each|your)\s+[a-z' -]+?\s+the following special commands?\b/i,
  /\bthe (?:[a-z' -]+?\s+)?(?:is|are) (?:an ally|allies) to you and your allies\b/i,
  /\b(?:lacks?|lack) actions of (?:its|their) own\b/i,
  /\byou spend actions to command (?:it|them|the [a-z' -]+?) mentally\b/i,
  /\b(?:must have|don't need|do not need) line of effect to (?:the|a|your)\s+[a-z' -]+?\s+to command\b/i,
  /\bshares? knowledge but not senses\b/i,
  /\bwhen (?:the|a|your)\s+[a-z' -]+?\s+makes? a check, you make the roll\b/i,
  /\byou make the roll using your (?:game )?statistics\b/i,
  /\bdrops? to 0 hit points,? (?:it is|they are) destroyed,? and you lose a healing surge\b/i,
  /\b(?:drops?|is reduced) to 0 hit points,? at which point you lose a healing surge\b/i,
  /\bor hit points equal to your (?:healing )?surge value if you have no (?:healing )?surges? (?:left|remaining)\b/i,
  /\bif you have no healing surges? (?:left|remaining), you (?:instead )?(?:take|lose) (?:damage|hit points)\b/i,
  /\blasts? until the end of the encounter or until you dismiss (?:it|them)\b/i,
  /\botherwise,? (?:it|they|the [a-z' -]+?) lasts? until you dismiss (?:it|them) as a minor action\b/i,
  // 0.8.367 (lane S): the same rules in the spellings the later cards print (Gray Legionnaires, Call Bound Soul, Summon
  // Natural Ally, Summon Shadow Servant): where it appears, whose ally it is, how it ends and what that costs.
  /\b(?:the creature|it|the [a-z' -]+?) appears in an unoccupied (?:space|square) within range\b/i,
  /\b(?:it|they|these [a-z' -]+?|the [a-z' -]+?) (?:is|are) (?:an )?all(?:y|ies) to you and your al+ies\b/i,
  /\blasts? until (?:it|they) drops? below 1 hit point\b/i,
  /^at that time,? you lose a healing surge\b/i,
  /\byou can dismiss (?:it|them|the [a-z' -]+?) as a minor action\b/i,
  /\busing the summoning rules (?:presented|described) in\b/i,
  /\bsummoned creature'?s? (?:size|statistics|defenses|hit points)\b.*\b(?:equals?|are|is)\b/i,
];

/**
 * 0.8.367 (lane S follow-up): the name a person reads for a summon, in the card's own capitalisation. The card's name
 * holds it most often ("Obedient Servant", "Summon Lantern Archon", "Clockwork Spiders" for "clockwork spider"); else
 * each word is capitalised as a creature's name is on a card ("Angel of Light"). The lower-case label stays the
 * grammar's noun.
 */
export function summonShownName(label: string, cardName: string): string {
  const want = label.trim().toLowerCase();
  if (!want || want === 'summoned creature') return 'Summoned creature';
  const at = cardName.toLowerCase().indexOf(want);
  if (at >= 0 && (at === 0 || /[^a-z]/i.test(cardName[at - 1]))) {
    const hit = cardName.slice(at, at + want.length);
    if (/[A-Z]/.test(hit)) return hit;
  }
  const small = new Set(['of', 'the', 'a', 'an', 'and', 'to', 'in', 'on', 'from', 'with']);
  return want.split(' ').map((w, i) => (i > 0 && small.has(w) ? w : w.replace(/^[a-z]/, c => c.toUpperCase()))).join(' ');
}

/**
 * Update 1 (S7, summon.summon): the summon's own sentences on the Effect line — "You summon a Medium succubus in an
 * unoccupied space within range. The succubus has speed 6, fly 6, and resist 10 fire. You can give the succubus the
 * following special command." (Summon Succubus); "You summon three Medium mind weirds in unoccupied squares within
 * range. A weird has speed 6 and phasing." (Summon Mind Weirds); "The fire warrior has a speed of fly 6 (hover). It
 * has a +2 bonus to AC and a +2 bonus to Fortitude." (Summon Fire Warrior). The stat words the text prints become
 * the summon's stat line; the summoning rules restated on the card are structure; what the sentence says about the
 * summoner ("Until all the weirds… you do not lose the healing surge") is read where it is a rule of the engine's,
 * and every other sentence comes back in `rest` for the rider grammar.
 */
export function parseSummonText(text: string | null | undefined, opts: { name?: string | null } = {}): ParsedSummonText | null {
  if (!text || !text.trim()) return null;
  const out: ParsedSummonText = { label: 'summoned creature', count: 1, traits: [], resist: [], defenseBonus: {}, rest: [], notAutomated: [] };
  const COUNTS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  const DEF = (w: string): DefenseKey => (/^fort/i.test(w) ? 'fort' : /^ref/i.test(w) ? 'ref' : /^will/i.test(w) ? 'will' : 'ac');
  let found = false;
  const sentences = text.split(SPLIT_AFTER_DOT_BANG).map(s => s.trim()).filter(Boolean);
  for (const sentence of sentences) {
    const s = norm(sentence);
    let handled = false;
    // "You summon a Medium succubus in an unoccupied space within range", "You summon three Medium mind weirds in
    // unoccupied squares within range", "You summon a Large emerald terror in unoccupied squares within range".
    // 0.8.367 (lane S): the artificer's summoning cards say CREATE — "You create a Medium obedient servant in an
    // unoccupied square within range" (Obedient Servant, Flameheart Defender, Relentless Harrier, Healing Figurine,
    // Stalwart Defender, Clockwork Acid Wasp, Diminutive Bodyguard, Dimensional Shifter, Simulacrum): the same sentence
    // kind, read only on a card with the Summoning keyword (the compiler's gate).
    const sm = /\byou\s+(?:summon|create)\s+(?:up to\s+)?(?:(a|an|one|two|three|four|five|six|\d+)\s+)?(?:(tiny|small|medium|large|huge|gargantuan)\s+)?([a-z' -]+?),?\s+(?:each\s+(?:appearing|of them)\s+)?(?:in|into)\s+(?:an?\s+|a different\s+)?unoccupied\b/i.exec(s)
      ?? /\byou\s+summon\s+(?:(a|an|one|the)\s+)?()([a-z' -]+?)(?=\s+(?:associated with|of|in|within|that|,)\b|\.|$)/i.exec(s);
    // 0.8.367 (lane S): "You throw a melee weapon you are holding into an unoccupied square within range. … The weapon is
    // considered to be a Small creature." (Dancing Weapon, Animate Arbalester) — the thrown item IS the summoned creature,
    // and it goes by the card's name ("When the dancing weapon drops to 0 hit points …").
    const thrown = !sm && opts.name ? /\byou\s+(?:throw|toss|hurl|release)\s+(?:a|an|the|one|your)\s+[a-z' -]+?\s+(?:you are holding\s+)?(?:in|into)\s+an?\s+unoccupied\s+(?:square|space)\b/i.exec(s) : null;
    if (sm) {
      out.count = sm[1] ? (COUNTS[sm[1].toLowerCase()] ?? parseInt(sm[1], 10) ?? 1) : 1;
      if (sm[2]) out.size = sm[2].toLowerCase() as CreatureSize;
      out.label = sm[3].trim().toLowerCase().replace(/^summoned\s+/, '').replace(/s$/, (m) => (out.count > 1 ? '' : m));
      found = true;
      handled = true;
    } else if (thrown) {
      out.label = String(opts.name).trim().toLowerCase();
      found = true;
      handled = true;
    }
    // "The weapon is considered to be a Small creature."
    const sized = found ? /\bis\s+considered\s+(?:to\s+be\s+)?an?\s+(tiny|small|medium|large|huge|gargantuan)\s+creature\b/i.exec(s) : null;
    if (sized) { out.size = sized[1].toLowerCase() as CreatureSize; handled = true; }
    // "When the dancing weapon drops to 0 hit points, it is not destroyed, and you don't lose a healing surge. Instead,
    // the weapon returns to your hand." — the price the summoning rules set is waived; the item coming back to the hand
    // is the hero's (the engine never took it away).
    if (found && /\bwhen\s+(?:the\s+|your\s+)?[a-z' -]+?\s+drops?\s+to\s+0\s+hit\s+points,?\s+(?:it\s+is\s+not\s+destroyed,?\s+and\s+)?you\s+(?:don't|do\s+not)\s+lose\s+a\s+healing\s+surge\b/i.test(s)) { out.noSurgeLoss = true; handled = true; }
    if (found && /^instead,?\s+the\s+[a-z' -]+?\s+returns?\s+to\s+your\s+hand\.?$/i.test(s)) handled = true;
    // "The dancing weapon cannot open or close a door or container, or pick up or drop an item." — a summon in the engine
    // does neither; the sentence takes nothing from it.
    if (found && /\b(?:cannot|can't)\s+open\s+or\s+close\s+a\s+door\b/i.test(s)) handled = true;
    // The stat line: "The succubus has speed 6, fly 6, and resist 10 fire.", "The fire warrior has a speed of fly 6
    // (hover).", "It has a +2 bonus to AC and a +2 bonus to Fortitude.", "A weird has speed 6 and phasing.", "The
    // champion has speed 6 and threatening reach.", "The magma beast has speed 6 (8 while charging) and resist 10
    // fire.", "The demon has a fly speed of 6 (hover)."
    const st = /^(?:the|each|a|an|your|it|they)\s*(?:[a-z' -]{0,40}?)\s+(?:has|have|gains?)\s+(.+?)\.?$/i.exec(s);
    if (st && found && !handled && /\b(?:speed|fly|climb|swim|burrow|resist|phasing|reach|bonus to (?:AC|Fortitude|Reflex|Will|all defenses|its other defenses)|vision|hover|insubstantial)\b/i.test(st[1])) {
      const parts = st[1].replace(/\s*\([^)]*charg[^)]*\)/gi, '').split(/,\s*(?:and\s+)?|\s+and\s+/).map(x => x.trim().replace(/^(?:has|have)\s+/i, '')).filter(Boolean);
      let lastBonus: number | null = null;
      for (const part of parts) {
        let m: RegExpExecArray | null;
        if ((m = /^(?:a\s+)?speed\s+(?:of\s+)?(\d+)\b/i.exec(part))) out.speed = parseInt(m[1], 10);
        // "a +2 bonus to AC and to Reflex" — the conjunction split leaves "to Reflex" with the bonus before it.
        // 0.8.367 (lane S): and "a +4 bonus to AC and Fortitude", "a +4 bonus to Fortitude, Reflex, and Will" leave the
        // bare defense names.
        else if (lastBonus != null && (m = /^(?:to\s+)?(AC|Fortitude|Reflex|Will)$/i.exec(part))) {
          const k = DEF(m[1]);
          out.defenseBonus[k] = (out.defenseBonus[k] ?? 0) + lastBonus;
        }
        // 0.8.367 (lane S): "a +2 bonus to its other defenses" (Summon Angel of Light, Summon Angel of Victory) — every
        // defense the sentence has not already raised.
        else if ((m = /^(?:a\s+)?\+(\d+)\s+bonus\s+to\s+its\s+other\s+defenses$/i.exec(part))) {
          for (const k of ['ac', 'fort', 'ref', 'will'] as DefenseKey[]) if (out.defenseBonus[k] == null) out.defenseBonus[k] = parseInt(m[1], 10);
        }
        // 0.8.367 (lane S): "The black reaper has reach 2" — its commands print the same reach ("Reach 2; …").
        else if ((m = /^reach\s+(\d+)$/i.exec(part))) out.reach = parseInt(m[1], 10);
        else if (/^ignores? difficult terrain$/i.test(part)) out.traits.push('ignoreDifficultTerrain');
        else if ((m = /^(?:a\s+)?(?:speed\s+of\s+)?(fly|climb|swim|burrow)\s+(?:speed\s+(?:of\s+)?)?(\d+)\b(\s*\(hover\))?/i.exec(part)) || (m = /^(?:a\s+)?(fly|climb|swim|burrow)\s+speed\s+of\s+(\d+)\b(\s*\(hover\))?/i.exec(part))) {
          (out.speeds ??= {})[m[1].toLowerCase() as 'fly' | 'climb' | 'swim' | 'burrow'] = parseInt(m[2], 10);
          if (m[3] || /\bhover\b/i.test(part)) { out.speeds.hover = true; if (!out.traits.includes('hover')) out.traits.push('hover'); }
          if (m[1].toLowerCase() === 'fly' && !out.traits.includes('flying')) out.traits.push('flying');
        }
        else if ((m = /^resist(?:ance)?\s+(\d+)\s+(?:to\s+)?(?:all damage|all|([a-z]+))/i.exec(part))) out.resist.push({ type: m[2] ? m[2].toLowerCase() : 'all', value: parseInt(m[1], 10) });
        else if ((m = /^resist(?:ance)?\s+([a-z]+)\s+(\d+)/i.exec(part))) out.resist.push({ type: m[1].toLowerCase(), value: parseInt(m[2], 10) });
        else if ((m = /^(?:a\s+)?\+(\d+)\s+bonus\s+to\s+(AC|Fortitude|Reflex|Will|all defenses)/i.exec(part))) {
          const v = parseInt(m[1], 10);
          lastBonus = v;
          const keys: DefenseKey[] = /^all/i.test(m[2]) ? ['ac', 'fort', 'ref', 'will'] : [m[2].toLowerCase().startsWith('fort') ? 'fort' : m[2].toLowerCase().startsWith('ref') ? 'ref' : m[2].toLowerCase().startsWith('will') ? 'will' : 'ac'];
          for (const k of keys) out.defenseBonus[k] = (out.defenseBonus[k] ?? 0) + v;
        }
        else if (/^phasing$/i.test(part)) out.traits.push('phasing');
        else if (/^threatening reach$/i.test(part)) out.traits.push('threateningReach');
        else if (/^hover$/i.test(part)) out.traits.push('hover');
        else if (/^insubstantial$/i.test(part)) out.traits.push('insubstantial');
        else if (/^(?:low-light vision|darkvision|blindsight(?:\s+\d+)?|tremorsense(?:\s+\d+)?|truesight(?:\s+\d+)?)$/i.test(part)) { const t = part.toLowerCase().split(/\s+/)[0]; if (t !== 'low-light' && !out.traits.includes(t as TraitKey)) out.traits.push(t as TraitKey); }
        else out.notAutomated.push(`${out.label}: stat line not understood (${part})`);
      }
      handled = true;
    }
    // "On the turn you summon the drake, you give the first command as part of using this power."
    if (/\bon the turn you summon\b[^.]*\b(?:first |that |its |the )?command as part of using this power\b/i.test(s)) { out.firstCommandFree = true; handled = true; }
    // "When you use a standard action or a minor action to issue a command to a weird, all summoned weirds can take the commanded action."
    if (/\bto issue a command to\b[^.]*\ball (?:the |summoned )?[a-z' -]+?\s+can take (?:the commanded|that) action\b/i.test(s)) { out.commandAll = true; handled = true; }
    // "Until all the weirds summoned by this power are reduced to 0 hit points, you do not lose the healing surge."
    if (/\buntil all (?:the |of the )?[a-z' -]+?\s+summoned by this power are reduced to 0 hit points, you do not lose\b/i.test(s)) { out.loseSurgeOnLast = true; handled = true; }
    if (SUMMON_RULES_RE.some(re => re.test(s))) handled = true;
    // "The game statistics for the creature you summon depend on your pact." — the stat block lives in the companion
    // table the sheet does not carry into a delve yet: reported, never guessed.
    if (/\bgame statistics\b[^.]*\bdepend on\b/i.test(s)) { out.notAutomated.push(norm(sentence)); handled = true; }
    if (!handled) out.rest.push(sentence);
  }
  return found ? out : null;
}

/**
 * 0.8.331 (tracker tkcI0L0puFQabJEx7g7t #2 — Wildfire Aura, HotEC): a sentence after an aura grant that lets the
 * OWNER change the aura's size — "Once per round as a minor action while you are in beast form, you can increase the
 * aura's size by 1 (up to aura 5)". The shape: an optional budget ("once per round / turn"), the action that pays for it,
 * an optional state the permission waits on ("while / if <state>", read by `predicateFrom`), "you can increase / decrease
 * / reduce / expand the aura's size (radius) by N", an optional cap ("(up to aura M)", "to a maximum of aura M"). Returns
 * the `aura.grow` it states; `'unread'` when the sentence is this permission but a part of it is not readable (no action,
 * a state the grammar cannot judge) — reported whole, never granted; null when it is not this sentence at all.
 */
export function auraGrowFrom(sentence: string): NonNullable<Extract<Effect, { kind: 'aura' }>['grow']> | 'unread' | null {
  const s = norm(sentence).replace(/[.]+$/, '');
  const verb = /\b(?:you can|you may)\s+(increase|expand|enlarge|grow|decrease|reduce|shrink)\s+(?:the aura's (?:size|radius)|the (?:size|radius) of (?:the|your|this) aura)\s+by\s+(\d+|one|two|three)(?:\s+squares?)?/i.exec(s);
  if (!verb) return null;
  const head = s.slice(0, verb.index).replace(/[\s,]+$/, '');
  const tail = s.slice(verb.index + verb[0].length).trim();
  const by = (SQUARE_WORDS[verb[2].toLowerCase()] ?? parseInt(verb[2], 10)) * (/^(?:decrease|reduce|shrink)$/i.test(verb[1]) ? -1 : 1);
  const h = /^(?:(once per (?:round|turn))\s*,?\s*)?(?:(?:as|using)\s+an?\s+(free|minor|move|standard)\s+action\s*,?\s*)?(?:(once per (?:round|turn))\s*,?\s*)?(?:(?:while|if|when)\s+(.+?))?$/i.exec(head);
  const t = /^(?:,?\s*as\s+an?\s+(free|minor|move|standard)\s+action)?\s*(?:,?\s*(?:\((?:up to|to a maximum of|maximum(?: of)?)\s+(?:an?\s+)?aura\s+(\d+)\)|(?:up|down) to (?:an? )?aura\s+(\d+)|to a maximum of (?:an? )?aura\s+(\d+)))?$/i.exec(tail);
  if (!h || !t) return 'unread';
  const action = (h[2] ?? t[1])?.toLowerCase() as 'free' | 'minor' | 'move' | 'standard' | undefined;
  if (!action) return 'unread';
  const budget = (h[1] ?? h[3] ?? '').toLowerCase();
  let requires: Predicate | undefined;
  if (h[4]) {
    const p = predicateFrom(h[4]);
    if (!p || p.kind === 'manual') return 'unread';
    requires = p;
  }
  const capText = t[2] ?? t[3] ?? t[4];
  return {
    by, action,
    ...(capText ? { max: parseInt(capText, 10) } : {}),
    ...(budget === 'once per round' ? { oncePerRound: true } : budget === 'once per turn' ? { oncePerTurn: true } : {}),
    ...(requires ? { requires } : {}),
  };
}

/** 0.8.331 (Acid Surge, Underfoot Hustle): "(but) you must end your movement / the move / the shift in an unoccupied
 *  square (space)" — the end-square rule of the user's own shift (`Effect.shift.endUnoccupied`). */
const END_UNOCCUPIED_CLAUSE = /^(?:(?:but|and)\s+)?you\s+must\s+end\s+(?:your|the|this)\s+(?:movement|move|shift)\s+in\s+an\s+unoccupied\s+(?:square|space)\.?$/i;

/** 0.8.331 (owed item 5): the sentence that rolled a table (`rollTable` from the clause grammar), so a table that never
 *  got a row is reported by `parseEffectText` instead of compiling to a roll that lands nothing, silently. */
const ROLL_CLAUSE = new WeakMap<Effect, string>();

/** 0.8.331 (owed item 5): a roll-table row whose subject the row grammar cannot bind to a creature of the use — "the
 *  character", "the creature", "the triggering …", "the target of the attack" (another creature's attack). */
const UNBOUND_ROW_SUBJECT = /^(?:(?:until|for|as long as)\b[^,]{2,60},\s*)?(?:the (?:triggering )?(?:character|creature)|the triggering (?:ally|enemy|creature|character)|the target of (?:the|that|its|his or her) (?:triggering )?attack)\b/i;

/** 0.8.331 (owed item 5): does the sentence between a roll and its rows hand the result to somebody other than the user or
 *  the target ("The triggering character gains the resulting benefit")? */
function unboundTaker(head: string): boolean {
  const m = /\.\s*(?:the\s+|that\s+)?([a-z' -]+?)\s+(?:gains?|receives?|gets?|takes?|suffers?|benefits?)\b[^.]*\b(?:result(?:ing|s)?|benefits?)\b/i.exec(head);
  return !!m && !/^(?:you|target|each target)$/i.test(m[1].trim());
}

/** 0.8.331 (owed item 6): the scope of a saving-throw bonus, read as the keywords the save carries (turns.ts `rollSave`:
 *  the condition's kind, an ongoing effect's damage types, the power's keywords) — "against ongoing damage", "against
 *  ongoing fire damage", "against fire or cold damage", "against poison", "against disease", "against effects that make
 *  you dazed, dominated, or stunned", "to end effects that daze or stun you", "against dazing or stunning effects". Null
 *  for anything else (the caller keeps its hand switch, which the feature compiler then reports). */
export function saveScopePredicate(scope: string): Predicate | null {
  const s = norm(scope).toLowerCase().replace(/[.;,\s]+$/, '').replace(/^(?:made\s+)?/, '');
  const list = (x: string): string[] => x.split(/\s*,\s*(?:or\s+|and\s+)?|\s+(?:or|and)\s+/).map(w => w.trim()).filter(Boolean);
  const dmg = /^against (ongoing )?((?:[a-z]+(?:\s*,\s*(?:or\s+|and\s+)?|\s+(?:or|and)\s+))*[a-z]+ )?damage$/.exec(s);
  if (dmg) {
    const types = dmg[2] ? list(dmg[2].trim()) : [];
    if (types.some(t => !DAMAGE_TYPES.has(t))) return null;
    if (!dmg[1] && !types.length) return null;
    const parts: Predicate[] = [...(dmg[1] ? [{ kind: 'keyword', any: ['ongoing'] } as Predicate] : []), ...(types.length ? [{ kind: 'keyword', any: types } as Predicate] : [])];
    return parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
  }
  const word = /^(?:against|to resist) (poison|disease|fear|charm|sleep|illusion)(?: effects?)?$/.exec(s);
  if (word) return { kind: 'keyword', any: [word[1]] };
  const STATE: Record<string, string> = { dazed: 'dazed', dazing: 'dazed', daze: 'dazed', dominated: 'dominated', dominating: 'dominated', dominate: 'dominated',
    stunned: 'stunned', stunning: 'stunned', stun: 'stunned', slowed: 'slowed', slowing: 'slowed', slow: 'slowed', immobilized: 'immobilized', immobilizing: 'immobilized',
    immobilize: 'immobilized', restrained: 'restrained', restraining: 'restrained', restrain: 'restrained', blinded: 'blinded', blinding: 'blinded', blind: 'blinded',
    weakened: 'weakened', weakening: 'weakened', weaken: 'weakened', deafened: 'deafened', deafening: 'deafened', petrified: 'petrified', petrifying: 'petrified',
    marked: 'marked', unconscious: 'unconscious' };
  const fx = /^(?:against|to end) effects? that (?:make|render|leave|cause) you (?:to be )?(.+)$/.exec(s)
    ?? /^(?:against|to end) effects? that (.+?) you$/.exec(s)
    ?? /^against (.+?) effects?$/.exec(s)
    ?? /^against (?:being |becoming )(.+)$/.exec(s);
  if (fx) {
    const words = list(fx[1]);
    if (!words.length || words.some(w => !STATE[w])) return null;
    return { kind: 'keyword', any: [...new Set(words.map(w => STATE[w]))] };
  }
  return null;
}

/**
 * 0.8.331 (lane items-owed-1003 — Restorative Infusion: "The target gains 20 temporary hit points. As a minor action, the
 * target can transfer any number of these temporary hit points to an ally within 5 squares of him or her."): a standing
 * permission the holder of the temporary hit points uses later — a granted card (`grantedAction`, one use, for the
 * encounter) whose body moves them (`transferTempHp`) to the ally the sentence names ("of him or her" is the holder, the
 * granted card's "you"; the holder's seat picks the ally — a `choose`). "These" are the temporary hit points the line granted just before; with none read there the
 * clause is reported. Shield of Fellowship's "transfer those temporary hit points + 3 additional …" (on an event the
 * engine has no trigger for) is not this shape and stays noted.
 */
function readTempHpTransfer(clause: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): boolean {
  const m = /^\s*(?:as an? (free|minor|move|standard) action,\s*)?(the target|you|it|he or she|that ally|the ally)\s+(?:can|may)\s+transfer\s+(?:any number of\s+|some or all of\s+|all of\s+)?(?:these|those|the|its|your|his or her)\s+temporary hit points\s+to\s+(.+?)(?:,?\s+as an? (free|minor|move|standard) action)?\s*\.?\s*$/i.exec(clause);
  if (!m) return false;
  const action = (m[1] ?? m[4])?.toLowerCase() as 'free' | 'minor' | 'move' | 'standard' | undefined;
  const grantee = whoFrom(m[2], ctx) ?? (/^you$/i.test(m[2]) ? 'self' : null);
  const to = whoFrom(m[3].replace(/\bof (?:him or her|him|her|it|them)\b/i, 'of you'), ctx);
  const given = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'heal' }> => e.kind === 'heal' && typeof e.tempHp === 'number');
  if (!action || !grantee || !to || !given) { notAutomated.push(norm(clause).replace(/[.]+$/, '')); return true; }
  effects.push({ kind: 'grantedAction', action, once: true, duration: 'encounter', effects: [{ kind: 'choose', who: to, then: [{ kind: 'transferTempHp', max: given.tempHp, who: to }] }], who: grantee });
  return true;
}

/** 0.8.331 (Blood Apricot): the label of the state an item holding the user's lost healing surge leaves on the user. */
const ABSORBED_SURGE = 'absorbed healing surge';

/** 0.8.348 (D-TRAITS): under the "has absorbed a healing surge" gate, the surge spent is the absorbed one. */
function absorbedSurgePays(predicate: Predicate, inner: Effect[]): void {
  if (predicate.kind !== 'self.affectedBy' || predicate.label !== ABSORBED_SURGE) return;
  for (const e of inner) if (e.kind === 'heal' && e.surge && (e.who ?? 'self') === 'self') e.noSurgeSpent = true;
}

/**
 * 0.8.331 review (fix-grammar-1003 #2 — Master of Ill Fortune: "…, you can make a saving throw or spend a healing surge";
 * Exaltation and Hestavar's Blessing: "The target can make a saving throw or spend a healing surge"; Crystal of Ebon Flame,
 * Cursefire Light "you can choose to gain 5 temporary hit points or make a saving throw"): a PERMITTED ALTERNATIVE without
 * the word "either" — "<you | the target> can/may [also] [choose to] A or B", B opening with a verb — is one branch, the
 * subject's pick, never both (the verb readers had applied both halves, or dropped one). Each " or <verb>" is tried left
 * to right; the first split where both halves read whole (with the subject in front, and a trailing "as a free action"
 * lent to the first half) is the choice. "Can" is permission, so "neither" is an option too. The automatic path takes the
 * first option, so the options are ordered: what spends nothing first, then "neither" — a healing surge is never spent
 * unasked (with only paying branches, "neither" leads). A shape no split reads is left to the readers as before.
 * "That ally can also move 3 squares or shift 1 square" (Beacon for the Pack) is the same choice; the window goes to the
 * acting creature's seat (the `choose` convention — only the target has a decider of its own).
 */
/**
 * 0.8.348 D-RUNS (WaAyQCMNDjHQzH3krCr7 #2 — Instant Planning: "Until the end of your next turn, every
 * target gains your choice of a power bonus to attack rolls equal to your Charisma modifier, a power bonus to speed
 * equal to your Charisma modifier, or a power bonus to all defenses equal to your Intelligence modifier."): "<subject>
 * gains YOUR CHOICE OF A, B, or C" is the user's pick of one benefit, made once per use. Each item is read whole as
 * "<clock>, <subject> gains <item>" through the clause grammar; when every item reads with nothing left over, the
 * clause is one `choose` (the user's seat gets the window; every automatic path takes the first printed item), and a
 * branch said of "the target" lands on EVERY target of the power (`eachTarget`) — one choice for the burst, not one
 * window per ally. A list any item of which does not read is left to the readers (and the notes) as before.
 * "You can grant a different bonus to each target" (Resourceful Presence) is not read: one bonus for all.
 */
const CHOICE_OF = /^(?:(until the end of (?:your|the target's|its|his or her) next turn|until the end of (?:your|the) (?:turn|encounter)|until the start of your next turn),\s*)?(.+?)\s+(gains?|gets?)\s+your choice of\s+(.+?)\s*\.?\s*$/i;
function readChoiceOf(clause: string, ctx: EffectTextCtx, effects: Effect[]): boolean {
  const m = CHOICE_OF.exec(norm(clause).trim());
  if (!m) return false;
  const [, clock, subject, verb, list] = m;
  const items = (/,/.test(list) ? list.split(/,\s*(?:or\s+|and\s+)?/i) : list.split(/\s+or\s+/i)).map(s => s.trim()).filter(Boolean);
  if (items.length < 2) return false;
  const options: Array<{ label: string; then: Effect[] }> = [];
  for (const item of items) {
    const out: Effect[] = [];
    const notes: string[] = [];
    parseClause(`${clock ? `${clock}, ` : ''}${subject} ${verb} ${item}.`, ctx, out, notes);
    if (!out.length || notes.length) return false;
    options.push({ label: item, then: out.map(e => ((e as { who?: EffectWho }).who === 'target' ? { ...e, who: 'eachTarget' } as Effect : e)) });
  }
  effects.push({ kind: 'choose', who: 'self', then: [], options });
  return true;
}

const PERMITTED_ALT = /^(?:in addition,\s*|then,?\s*)?(you|the target|that ally|the ally|the triggering ally)\s+(?:can|may)\s+(?:also\s+)?(?:choose\s+to\s+)?(?:either\s+)?(.+?)\s*\.?\s*$/i;
const ALT_VERB_OR = /\s+or\s+(?=(?:make|spend|gain|regain|shift|move|teleport|use|take|end|stand|charge|reroll)\b)/i;
function readPermittedAlternative(clause: string, ctx: EffectTextCtx, effects: Effect[]): boolean {
  const m = PERMITTED_ALT.exec(norm(clause).trim());
  if (!m || /^(?:not|no longer)\b/i.test(m[2])) return false;
  const [, subject, body] = m;
  const read = (half: string): Effect[] | null => {
    const out: Effect[] = [];
    const notes: string[] = [];
    parseClause(`${subject} can ${half}.`, ctx, out, notes);
    return out.length > 0 && notes.length === 0 ? out : null;
  };
  const spends = (fx: Effect[]): boolean => fx.some(e => (e.kind === 'heal' && !!e.surge && !e.noSurgeSpent) || e.kind === 'loseSurge');
  // A regex of its own per call: the halves are read through parseClause, which re-enters this reader.
  const orAt = new RegExp(ALT_VERB_OR.source, 'gi');
  for (let o = orAt.exec(body); o; o = orAt.exec(body)) {
    const left = body.slice(0, o.index).trim();
    const right = body.slice(o.index + o[0].length).trim();
    const trailer = /\s+as an? (?:free|minor|move) action$/i.exec(right)?.[0] ?? '';
    const a = read(left) ?? (trailer ? read(`${left}${trailer}`) : null);
    const b = a ? read(right) : null;
    if (!a || !b) continue;
    const branches = [{ label: left, then: a }, { label: right, then: b }];
    const free = branches.filter(x => !spends(x.then));
    const neither = { label: 'neither', then: [] as Effect[] };
    const options = free.length ? [...free, ...branches.filter(x => spends(x.then)), neither] : [neither, ...branches];
    const who = whoFrom(subject, ctx) ?? 'self';
    // 0.8.348 (D-LEADERS): "that ally can A or B" is the ALLY's call — its owner's seat is asked (`decider 'subject'`).
    effects.push({ kind: 'choose', who, then: [], options, ...(who === 'target' ? { decider: 'target' as const } : allyDecidesBranch(who) ? { decider: 'subject' as const } : {}) });
    return true;
  }
  return false;
}

/**
 * 0.8.351 (T-WARLORD-A, Opening Shove: "That ally either shifts a number of squares equal to your Intelligence
 * modifier or makes a melee basic attack against the target."): the printed either WITHOUT "can" (allyMoveGrants.ts
 * `indicativeEitherHalves`) is one branch, the subject's call — the ally's own seat for "that ally" (`decider 'subject'`),
 * the target's for "the target" — never both. Both halves must read whole through the clause grammar; otherwise the
 * sentence is left to the readers as before. No "neither": the card does not say "can" (a granted move's own window
 * still offers the mover its square — engine/grantedMoves.ts).
 */
function readIndicativeEither(clause: string, ctx: EffectTextCtx, effects: Effect[]): boolean {
  const shape = indicativeEitherHalves(norm(clause));
  if (!shape) return false;
  const read = (half: string): Effect[] | null => {
    const out: Effect[] = [];
    const notes: string[] = [];
    parseClause(`${shape.subject} ${half}.`, ctx, out, notes);
    return out.length > 0 && notes.length === 0 ? out : null;
  };
  for (const [left, right] of shape.halves) {
    const a = read(left);
    const b = a ? read(right) : null;
    if (!a || !b) continue;
    const who = whoFrom(shape.subject, ctx) ?? 'self';
    effects.push({ kind: 'choose', who, then: [], options: [{ label: left, then: a }, { label: right, then: b }],
      ...(who === 'target' ? { decider: 'target' as const } : allyDecidesBranch(who) ? { decider: 'subject' as const } : {}) });
    return true;
  }
  return false;
}

/**
 * 0.8.331 (lane items-owed-1003 — Blood Apricot: "…, you lose a healing surge, and when you do, you regain only 2d8 hit
 * points"): a clause continuing the act just read, "and when you do, <consequence>", is that act's consequence — it joins
 * the gate the act sits in (the last effect when it is a `when`), else it stands beside the act. "Only" restates the
 * amount (no surge value is added). Only the "and when you do" continuation inside one sentence is read; a sentence that
 * opens "If you do, …" keeps the readings it had. A consequence the grammar cannot read whole is reported.
 */
function readWhenYouDo(clause: string, ctx: EffectTextCtx, effects: Effect[], notAutomated: string[]): boolean {
  // The clause splitter may have taken the "and" off ("when you do, you regain only 2d8 hit points").
  const m = /^\s*(?:and\s+)?when\s+you\s+do(?:\s+so)?\s*,\s*(.+?)\s*\.?\s*$/i.exec(clause);
  if (!m || effects.length === 0) return false;
  const inner: Effect[] = [];
  const innerNotes: string[] = [];
  parseClause(m[1].replace(/\bregain only\b/i, 'regain'), ctx, inner, innerNotes);
  if (inner.length === 0 || innerNotes.length > 0) { notAutomated.push(norm(clause).replace(/[.]+$/, '')); return true; }
  const last = effects[effects.length - 1];
  if (last.kind === 'when') last.then.push(...inner); else effects.push(...inner);
  return true;
}

/**
 * 0.8.331 (lane items-owed-1003 — Trollskin Armor: "Gain regeneration 5 until the end of the encounter …. If you take acid or
 * fire damage, the regeneration is suppressed until the end of your next turn."): the damage types that stop the user's
 * regeneration, printed after it — the regeneration effect just read carries them (`unlessDamageType`), and the engine
 * skips its next start-of-turn tick after such damage (the troll's own rule, `passives.regeneration.unlessDamageType`).
 * Also "… does not function on your next turn". With no regeneration read before it, or a cause that is not a damage
 * type ("damaged with a silvered weapon" — Blood of the Wolf), the clause is left to the readers after it (reported).
 */
function readRegenSuppression(clause: string, effects: Effect[]): boolean {
  const m = new RegExp(String.raw`^\s*if\s+you\s+take\s+((?:${DAMAGE_TYPE_WORDS.join('|')})(?:\s*(?:,|,?\s+or|,?\s+and)\s+(?:${DAMAGE_TYPE_WORDS.join('|')}))*)\s+damage\s*,\s*(?:the|your|this)\s+regeneration\s+(?:is\s+suppressed\s+until\s+the\s+end\s+of\s+your\s+next\s+turn|(?:does\s+not|doesn't)\s+function\s+(?:on|during)\s+your\s+next\s+turn)\s*\.?\s*$`, 'i').exec(clause);
  if (!m) return false;
  const regen = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'regeneration' }> => e.kind === 'regeneration');
  if (!regen) return false;
  const types = m[1].toLowerCase().split(/\s*(?:,|\bor\b|\band\b)\s*/).map(t => t.trim()).filter(Boolean);
  regen.unlessDamageType = [...new Set([...(regen.unlessDamageType ?? []), ...types])];
  return true;
}
