/**
 * 4e Encounter Engine — monster kit compiler (§3.12).
 *
 *   compileMonster(monster) → { powers, passives, setup, coverage }
 *   monsterSetupFrom(monster, base) → MonsterSetup
 *
 * A `Monster` (compendium statblock or homebrew builder row) becomes the
 * engine's `PowerDef[]` + `Passives` + the numeric half of a
 * `MonsterSetup`. Everything the grammar cannot express lands on
 * `PowerDef.notAutomated` and in `coverage.misses` — the encounter emits
 * those as `NotAutomated` events at the table instead of quietly dropping
 * a rule, and `scripts/audit-kit-coverage.mjs` turns them into a corpus
 * coverage report.
 */

import { refineProvokesWhen1106, provokeTrait1106 } from './readers/provokesWhen-1106.js';
import { resolveAuraRadius1106 } from './readers/moveHeads-1106.js';
import { dropStopMoveNotes, stopsTriggeringMove } from './readers/moveHeads-1105.js';
import type {
  Monster, MonsterPower, MonsterTrait,
} from '../monsterTypes.js';
import type {
  ActionKind, AreaSpec, AttackKind, AuraDef, CombatantId, ConditionKind, Controller, CreatureSize,
  DamageSpec, DefenseKey, DurationShorthand, Effect, EffectWho, GroupRole, Modifier, MonsterSetup,
  Passives, Position, PowerDef, PowerUsage, Predicate, Side, Speeds, TargetSpec, TraitKey,
  TriggerDef, TriggerWhen,
} from './types.js';
import { expandCoordinatedMoveConditions, parseEffectText, parseZoneText, missIsHalf, durationFrom, DAMAGE_TYPE_WORDS, exclusiveActionList } from './effectText.js';
import { readFlybyNoProvoke } from './flightTextB1105.js';
import { effectWallArea, readMonsterWall } from './readers/monsterWalls-1105.js';
import { effectWallPrefix, wallTextFromMiss } from './readers/monsterWalls-1106.js';
import { parseRangeLine } from '../rules/rangeLine.js';
import { parseTargetLine } from '../rules/targetLine.js';
import { readCountedTargetLine } from './readers/targetCount-1106.js';
import {targetPredicateFrom} from './targetText.js';
import { parseRangeSpec } from '../proving/parseRange.js';
import { damageExpressionFrom, maxOfExpression } from '../proving/dice.js';
import { monsterDamageGroups } from '../monsterDamage.js';
import { applyLiftedUses, liftTraitPowers } from './readers/monster-traits-1103.js';
import { liftVariableResistLine, monsterKeywordSubjects } from './readers/monster-traits-1105.js';
import { isOwnAttackHead1106, ownAttackAnswerRefusal1106, ownAttackBody1106 } from './readers/ownActHeads-1106.js';
import { SWARM_PRINTED, swarmDefenseFeatures } from './swarmRules1106.js';
import { visionFromText } from './lightVision1106.js';
import { behind, either, guarded, atStart, SPLIT_AFTER_DOT_BANG, SPLIT_AFTER_DOT_BANG_QUERY_SEMI } from '../rules/lookbehindFree.js';

/** A statblock field the compiler needed and the entry did not carry. The
 *  compiler applies a documented default and records the gap here: it is a
 *  DATA problem (a curation worklist — `scripts/audit-kit-coverage.mjs
 *  --curation`), not a grammar problem, so it does not count as a miss. */
export interface BlankField {
  power: string;
  field: 'target' | 'range' | 'trigger' | 'defense';
  /** What the compiler assumed instead. */
  applied: string;
  /** The raw line the reader would have to look at to fill the field in. */
  text: string;
}

export interface CompiledMonster {
  powers: PowerDef[];
  passives: Passives;
  /** Monster-wide modifiers read out of traits (pack tactics, "deals +N
   *  damage against a creature granting combat advantage"). `MonsterSetup`
   *  has no `modifiers` field yet — Session E vocabulary request — so these
   *  ride on the compile result until it does. */
  modifiers: Modifier[];
  /** Setup fields the delve/host copies onto MonsterSetup. */
  setup: Pick<MonsterSetup,
    'level' | 'role' | 'groupRole' | 'size' | 'maxHp' | 'speed' | 'speeds' | 'abilities'
    | 'defenses' | 'saveBonus' | 'initiativeBonus' | 'perception' | 'actionPoints' | 'xp'
    | 'creatureType' | 'expendedPowerIds'>;
  coverage: {
    score: number;
    total: number;
    automated: number;
    misses: Array<{ power: string; where: string; text: string }>;
    blanks: BlankField[];
  };
}

type MissWhere = 'hit' | 'miss' | 'effect' | 'trigger' | 'trait' | 'aura' | 'zone' | 'range' | 'target' | 'attack';

const DAMAGE_TYPES = new Set<string>(DAMAGE_TYPE_WORDS);

// ── Usage / action ────────────────────────────────────────────────────────

function usageFrom(p: MonsterPower): PowerUsage {
  switch (p.usage) {
    case 'encounter': return { kind: 'encounter' };
    case 'daily': return { kind: 'daily' };
    // A recharge power with no die value is the converter's shape for
    // "Recharge when first bloodied" (MM3 solos and elites).
    case 'recharge': return p.rechargeValue != null
      ? { kind: 'recharge', value: p.rechargeValue }
      : { kind: 'rechargeWhenBloodied' };
    default: return { kind: 'atWill' };
  }
}

/** The action a triggered power's response costs. */
export function triggerActionCost(p: MonsterPower): TriggerDef['actionCost'] {
  if (p.triggerResponse === 'interrupt') return 'immediateInterrupt';
  if (p.triggerResponse === 'reaction') return 'immediateReaction';
  if (p.triggerResponse === 'opportunity') return 'opportunity';
  if (p.triggerAction === 'free') return 'free';
  if (p.triggerAction === 'none') return 'none';
  if (/free action/i.test(`${p.effect ?? ''} ${p.hitEffect ?? ''} ${p.triggerCondition ?? ''}`)) return 'free';
  return 'immediateReaction';
}

function actionFrom(p: MonsterPower): ActionKind {
  switch (p.actionType) {
    case 'standard': return 'standard';
    case 'move': return 'move';
    case 'minor': return 'minor';
    case 'free': return 'free';
    case 'trait':
    case 'aura': return 'none';
    case 'triggered': return triggerActionCost(p);
    default: return 'standard';
  }
}

// ── Geometry ──────────────────────────────────────────────────────────────

function areaFrom(p: MonsterPower, hasAttack: boolean, blank: (b: Omit<BlankField, 'power'>) => void): AreaSpec {
  const r = parseRangeLine(p.range);
  if (r) {
    switch (r.form) {
      case 'melee': return { kind: 'melee', reach: r.range ?? 1 };
      case 'ranged': return { kind: 'ranged', range: r.range ?? (r.qualifier === 'sight' ? 20 : 10) };
      case 'closeBurst': return { kind: 'closeBurst', size: r.size ?? 1 };
      case 'closeBlast': return { kind: 'closeBlast', size: r.size ?? 1 };
      case 'areaBurst': return { kind: 'areaBurst', size: r.size ?? 1, within: r.range ?? 10 };
      case 'wall': return { kind: 'wall', length: r.size ?? 4, within: r.range ?? 10 };
      case 'personal': return { kind: 'personal' };
    }
  }
  // Effect-only powers ("The kobold shifts 1 square") have no geometry at
  // all; only an ATTACK with no readable range is a data problem.
  if (!hasAttack) return { kind: 'personal' };
  const raw = (p.attackText ?? p.hitDamage ?? p.name);
  const spec = parseRangeSpec(p);
  switch (spec.kind) {
    case 'ranged':
      blank({ field: 'range', applied: `Ranged ${spec.n} (from attackType)`, text: raw });
      return { kind: 'ranged', range: spec.n };
    case 'closeBurst':
      blank({ field: 'range', applied: `Close burst ${spec.n} (from attackType)`, text: raw });
      return { kind: 'closeBurst', size: spec.n };
    case 'closeBlast':
      blank({ field: 'range', applied: `Close blast ${spec.n} (from attackType)`, text: raw });
      return { kind: 'closeBlast', size: spec.n };
    case 'areaBurst':
      blank({ field: 'range', applied: `Area burst ${spec.n} within ${spec.within} (from attackType)`, text: raw });
      return { kind: 'areaBurst', size: spec.n, within: spec.within };
    case 'personal': return { kind: 'personal' };
    default:
      blank({ field: 'range', applied: `Melee ${spec.n}`, text: raw });
      return { kind: 'melee', reach: spec.n };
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

function targetsFrom(
  p: MonsterPower, area: AreaSpec, hasAttack: boolean,
  blank: (b: Omit<BlankField, 'power'>) => void, actorName:string,
): TargetSpec {
  const kind = attackKindOf(area);
  const wide = kind === 'close' || kind === 'area';
  const raw = (p.targets ?? '').trim();
  if (!raw) {
    // Defaults, explicit so the curation list can show them: a melee or
    // ranged attack hits ONE CREATURE; a burst/blast hits EACH ENEMY in it
    // (a monster whose statblock forgot the line should not start frying
    // its own side — the delve brain treats the whole area as hostile).
    // Only an ATTACK needs to know who it hits: an automatic-hit zone
    // ("Area burst 3 within 10; automatic hit") names no targets by design.
    if (hasAttack) {
      blank({
        field: 'target',
        applied: wide
          ? `each enemy in the ${area.kind === 'closeBlast' ? 'blast' : 'burst'}`
          : 'one creature',
        text: p.attackText ?? p.range ?? p.name,
      });
    }
    return wide ? { count: 'each', filter: 'enemy' } : { count: 'one', filter: 'creature' };
  }
  const s = raw.toLowerCase();
  const parsed = parseTargetLine(raw);
  const filter: TargetSpec['filter'] =
    parsed?.kind === 'enemies' ? 'enemy'
    : parsed?.kind === 'allies' ? 'ally'
    : parsed?.kind === 'creatures' ? 'creature'
    : /enem/.test(s) ? 'enemy'
    : /\ball(?:y|ies)\b/.test(s) ? 'ally'
    : 'creature';
  // 0.8.353 (T-TARGET): a line that opens with its count is read by its count — the "each" of "each other" is not one.
  const counted = readCountedTargetLine(s);
  const count: TargetSpec['count'] =
    counted ? counted.count
    : /\b(?:each|all|every)\b/.test(s) ? 'each'
    : /\bone,\s*two,?\s*(?:or\s*)?three\b|\bthree\b/.test(s) ? 'three'
    : /\bone or two\b|\btwo\b/.test(s) ? 'two'
    : /\bone\b|\bthe triggering\b|\bthe target\b/.test(s) ? 'one'
    : wide ? 'each' : 'one';
  const attacksPerTarget = /\btwice\b/i.test(`${p.attackText ?? ''} ${p.hitEffect ?? ''}`) ? 2 : undefined;
  return {
    count, filter, text: raw,
    ...(counted?.mutual ? { mutual: counted.mutual } : {}),
    ...(targetPredicateFrom(raw, actorName)?{predicate:targetPredicateFrom(raw, actorName)}:{}),
    ...(attacksPerTarget ? { attacksPerTarget } : {}),
  };
}

// ── Damage ────────────────────────────────────────────────────────────────

/** Damage types stated in the hit line ("2d8 + 3 acid damage" → ['acid']).
 *  Keywords are deliberately NOT a fallback: the Young Black Dragon's Bite
 *  carries the `acid` keyword for its ongoing rider while the bite damage
 *  itself is untyped. */
function damageTypesIn(hitDamage: string | undefined): string[] {
  const head = (hitDamage ?? '').toLowerCase().split(/damage/)[0] ?? '';
  const out: string[] = [];
  for (const w of head.match(/[a-z]+/g) ?? []) {
    if (DAMAGE_TYPES.has(w) && !out.includes(w)) out.push(w);
  }
  return out;
}

function damageFrom(p: MonsterPower): DamageSpec | null {
  const dice = damageExpressionFrom(p.hitDamage);
  if (!dice) return null;
  return { dice, type: damageTypesIn(p.hitDamage) };
}

/** Flat (non-dice) part of an expression: "1d12+16" → 16. */
function flatOf(expr: string): number {
  let flat = 0;
  for (const term of expr.replace(/\s+/g, '').replace(/^([^+-])/, '+$1').match(/[+-][^+-]*/g) ?? []) {
    if (/d\d/i.test(term)) continue;
    const n = parseInt(term, 10);
    if (!isNaN(n)) flat += n;
  }
  return flat;
}

/** What the LIVE hit text still holds after the span the packet consumed, or null if
 *  it no longer starts with that span at all.
 *
 *  pass69: this cannot be a `startsWith` plus a `slice(sourceText.length)`. The packet
 *  was read from the importer's `hitSrc`, but the live text has to be rebuilt from
 *  `hitDamage` + `hitEffect`, and the importer's own cleanup regex strips the
 *  separator punctuation off `hitEffect` - so "1d6+5 damage, plus 1d6 poison damage"
 *  comes back without its comma and neither the bytes nor the lengths line up. The
 *  walk compares the two with runs of whitespace and punctuation flattened, asking
 *  "is the live text still the text this packet was read from", and returns the rest
 *  of the LIVE string - so a later imported stage APPENDED to the rider (a staged
 *  saving throw, an aftereffect) still reaches the rider grammar, while one PREPENDED
 *  to it correctly invalidates the packet. One pass; the flattened prefix is built as
 *  it goes and bails the moment it diverges. */
function liveRiderAfter(printedHit: string, sourceText: string): string | null {
  const want = sourceText.replace(/[\s,;.]+/g, ' ').trim().toLowerCase();
  if (!want) return null;
  let seen = '';
  let gap = false;
  for (let i = 0; i < printedHit.length; i += 1) {
    const ch = printedHit[i];
    if (/[\s,;.]/.test(ch)) { if (seen) gap = true; }
    else {
      if (gap) { seen += ' '; gap = false; }
      seen += ch.toLowerCase();
    }
    if (seen === want) return printedHit.slice(i + 1);
    if (!want.startsWith(seen)) return null;
  }
  return null;
}

/** pass69: a monster's printed critical is the TOTAL it deals, not extra dice:
 *  "1d8+6 plus 3 force (critical 1d8+14 plus 3 force)" means maximum normal damage
 *  (14) plus a rolled 1d8, and the force rider is unchanged. Reconcile each typed
 *  group against its own printed total and return that group's extra crit dice
 *  (null where the total is the normal expression). Returns null - so the clause is
 *  reported, never silently mis-scored - when the totals do not line up. */
function critDiceForGroups(
  normal: Array<{dice: string; types: string[]}>, crit: Array<{dice: string; types: string[]}>,
): Array<string | null> | null {
  if (crit.length !== normal.length || normal.length === 0) return null;
  const out: Array<string | null> = [];
  for (let i = 0; i < normal.length; i += 1) {
    if (JSON.stringify(crit[i].types) !== JSON.stringify(normal[i].types)) return null;
    if (crit[i].dice === normal[i].dice) { out.push(null); continue; }
    const dice = crit[i].dice.match(/\d+d\d+/gi) ?? [];
    if (dice.length === 0 || flatOf(crit[i].dice) !== maxOfExpression(normal[i].dice)) return null;
    out.push(dice.join('+').toLowerCase());
  }
  return out;
}

/**
 * "1d12 + 4 damage (crit 1d12+16)" — the printed crit is the maximised
 * base plus the weapon's extra crit dice. When the flat halves line up we
 * can express it exactly as `DamageSpec.critDice`; when they don't the
 * clause is reported instead of silently mis-scoring crits.
 */
function applyCritClause(
  rider: string, damage: DamageSpec | null, note: (where: MissWhere, text: string) => void,
): string {
  const m = /\(\s*crit(?:ical)?\s+([^)]+?)\s*\)/i.exec(rider);
  if (!m) return rider;
  const stripped = `${rider.slice(0, m.index)} ${rider.slice(m.index + m[0].length)}`;
  let expr = m[1].replace(/\s+/g, '').replace(/damage$/i, '');
  // A whole typed TOTAL may reuse base critDice only when its complete type
  // set equals the base packet. Never discard differing types or rider text.
  const typedTotal = /^\s*((?:\d+d\d+|\d+)(?:\s*\+\s*(?:\d+d\d+|\d+))*)\s+((?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)(?:\s+and\s+(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder))*)(?:\s+damage)?\s*$/i.exec(m[1]);
  if (typedTotal && damage) {
    const types = [...new Set(typedTotal[2].toLowerCase().split(/\s+and\s+/))].sort();
    const baseTypes = [...new Set(damage.type.map(t => t.toLowerCase()))].sort();
    if (JSON.stringify(types) === JSON.stringify(baseTypes)) expr = typedTotal[1].replace(/\s+/g, '');
  }
  // A printed leading + explicitly adds rolled crit dice to maximum normal
  // damage. Typed/conditional suffixes cannot be represented by this field.
  if (damage?.dice && /^\+\d+d\d+(?:\+\d+d\d+)*$/i.test(expr)) {
    damage.critDice = expr.slice(1).toLowerCase();
    return stripped;
  }
  // Validate the WHOLE total expression before extracting dice: parseInt on a
  // suffix such as "11 fire" or "11 while bloodied" used to erase its meaning.
  if (!/^(?:\d+d\d+|\d+)(?:\+(?:\d+d\d+|\d+))*$/i.test(expr)) {
    note('hit', `crit damage ${m[0]} could not be reconciled with ${damage?.dice ?? '(no damage)'}`);
    return stripped;
  }
  const dice = expr.match(/\d+d\d+/gi) ?? [];
  if (damage?.dice && dice.length > 0 && flatOf(expr) === maxOfExpression(damage.dice)) {
    damage.critDice = dice.join('+').toLowerCase();
  } else {
    note('hit', `crit damage ${m[0]} could not be reconciled with ${damage?.dice ?? '(no damage)'}`);
  }
  return stripped;
}

// ── Session E: monster-specific pre-passes ────────────────────────────────
//
// `effectText.parseEffectText` is the SHARED rider grammar (monsters and PC
// cards both feed it). Sentences only monster statblocks print — "the
// dragon makes two claw attacks", "the target is grabbed (escape DC 16)",
// "the ghost loses insubstantial until the end of its next turn" — are
// consumed HERE first, and only what is left goes to the shared grammar.
// Consumed spans are blanked (not deleted) so every regex keeps working on
// stable indices and eaten text can never re-match.

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const COUNT_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, '1': 1, once: 1, two: 2, '2': 2, twice: 2, three: 3, '3': 3,
  'three times': 3, four: 4, '4': 4,
};
const countOf = (word: string | undefined): number => COUNT_WORDS[(word ?? '').trim().toLowerCase()] ?? 1;

/** Does a subject phrase point at the monster itself? */
function selfSubject(phrase: string, actorName: string): boolean {
  const s = phrase.toLowerCase();
  if (/\b(?:it|he|she|itself|himself|herself)\b/.test(s)) return true;
  const toks = (actorName ?? '').toLowerCase().match(/[a-z]{3,}/g) ?? [];
  return toks.some(t => new RegExp(`\\b${esc(t)}\\b`).test(s));
}

/**
 * Conditional phrases the statblocks print, as engine `Predicate`s:
 * "while bloodied", "if the target is immobilized", "against prone
 * targets", "when charging", "if the drake is grabbing the target".
 * Returns null when the phrase is not one of the shapes the engine can
 * evaluate — the caller then leaves the clause unautomated.
 */
export function predicateFromPhrase(raw: string | null | undefined): Predicate | null {
  const s = (raw ?? '').toLowerCase();
  if (!s.trim()) return null;
  if (/\bhelpless\b/.test(s)) return { kind: 'target.isHelpless' };
  if (/\bgrant(?:s|ing)?\s+(?:it\s+)?combat advantage\b/.test(s)) return { kind: 'target.grantsCA' };
  // 0.8.330 (the delve's most-hit monster line since 0.8.321): "1d6 + 5 damage, or 2d6 + 5 if the goblin has combat
  // advantage against the target" — the same advantage spelled from the attacker's side. "The target has combat
  // advantage" is the other way round and stays unread.
  if (/\bhas combat advantage(?:\s+against\s+(?:the |its |that )?(?:target|enemy|creature|it))?\b/.test(s)
    && !/\b(?:the |its |that )?(?:target|enemy|creature) has combat advantage\b/.test(s)) return { kind: 'target.grantsCA' };
  if (/\bcharging\b|\bon a charge\b|\bcharge attack\b/.test(s)) return { kind: 'charging' };
  if (/\bis grabbing\b|\bit is grabbing\b/.test(s)) return { kind: 'target.has', condition: 'grabbed' };
  if (/\bflank/.test(s)) return { kind: 'flanking' };
  // "if the target has no cover" / "if the bolter has any cover".
  {
    const cover = /\b(has|have|with)\s+(no|any|superior\s+)?\s*(superior\s+)?cover\b/.exec(s);
    if (cover) {
      const key: ConditionKind = (cover[2] === 'superior ' || cover[3]) ? 'superiorCover' : 'cover';
      const p: Predicate = /\bbolter|self|it\b/.test(s) && !/\btarget\b/.test(s)
        ? { kind: 'self.has', condition: key } : { kind: 'target.has', condition: key };
      return cover[2] === 'no' ? { kind: 'not', p } : p;
    }
  }
  // "while bloodied" with no named subject is the ATTACKER ("1d12+3
  // damage, or 2d12+3 damage while bloodied"); a named target flips it.
  if (/\b(?:bloodied (?:target|creature|enemy)|target[^.]{0,16}\bis bloodied)\b/.test(s)) return { kind: 'target.isBloodied' };
  if (/\bbloodied\b/.test(s)) return { kind: 'self.bloodied' };
  const cond = /\b(immobilized|prone|slowed|dazed|stunned|blinded|weakened|grabbed|restrained|unconscious|marked|petrified|dominated|surprised)\b/.exec(s);
  if (cond) return { kind: 'target.has', condition: cond[1] as ConditionKind };
  return null;
}

/** Statblock trait names → the engine's `TraitKey` for suppression lines. */
function traitKeyFromPhrase(raw: string): TraitKey | null {
  const s = raw.toLowerCase();
  if (/insubstantial/.test(s)) return 'insubstantial';
  if (/fly speed|flight|flying/.test(s)) return 'flying';
  if (/phasing/.test(s)) return 'phasing';
  if (/invisib/.test(s)) return 'invisible';
  if (/hover/.test(s)) return 'hover';
  return null;
}

/** "claw" → the sibling power named Claw. '$mba'/'$rba' pass through. */
function resolveSibling(name: string, siblings: string[]): string | null {
  const n = name.toLowerCase().replace(/^(?:its|his|her|the)\s+/, '').trim();
  if (!n) return null;
  const exact = siblings.find(s => s.toLowerCase() === n);
  if (exact) return exact;
  const loose = siblings.find(s => s.toLowerCase().includes(n) || n.includes(s.toLowerCase()));
  return loose ?? null;
}

export interface MonsterPreOpts {
  actorName: string;
  keywords: string[];
  who: 'hit' | 'miss' | 'effect' | 'trait';
  /** Sibling power names, for "makes two claw attacks". */
  siblings: string[];
  /** The power's own damage spec, so "plus 1d6 fire damage" and
   *  "or 2d12+3 while bloodied" can fold into it. */
  damage?: DamageSpec | null;
  /** For "regains all of its hit points". */
  maxHp?: number;
  label?: string;
}

export interface MonsterPre {
  effects: Effect[];
  /** What is left for `parseEffectText` (consumed spans blanked out). */
  rest: string;
  /** Passive triggers lifted out of the body ("if it kills the target …"). */
  triggers: TriggerDef[];
  /** The power does not provoke ("this attack does not provoke OAs"). */
  noProvoke: boolean;
  /** "(escape DC 16)" — see the `grab.escapeVs` vocabulary request. */
  escapeDc: number | null;
  /** A "+9 vs. —" attack line: the statblock lost the defense. */
  blankDefense: boolean;
  /** "If both attacks hit, …" → PowerDef.bothHit. */
  bothHit: Effect[];
  /** A stray "Reach 3" the converter left in the hit line. */
  reach: number | null;
  /** "Targets a dazed, stunned, or unconscious creature." → PowerDef.requires. */
  requires: Predicate | null;
  /** Clauses the pre-pass consumed but could NOT express (fail loud). */
  notes: string[];
  /** "Secondary Attack +8 vs Fortitude; the target is immobilized (save
   *  ends)" — the numbers for `PowerDef.secondary`. */
  secondary: { bonus: number; vs: DefenseKey; hit: Effect[] } | null;
  /** SB1: the line is about the creature the monster is GRABBING ("The brohg pushes one creature grabbed by it
   *  10 squares … The pushed creature falls prone and takes 2d10 + 5 damage") — its riders land on that
   *  creature, never on the attack's target, and the power requires a grab (`requires`). */
  grabbedSubject: boolean;
}

/** SB1 (QdAVz90w87a5JE73piJm): the grabbed creature as a line's subject, in the statblocks' spellings. */
const GRABBED_SUBJECT_RE = /\b(?:one|a|the|each|any)\s+(?:creature|enemy|target)\s+(?:grabbed by (?:it|you|the [a-z]+(?: [a-z]+)?)|(?:it|you|the [a-z]+(?: [a-z]+)?) (?:is|are) grabbing|(?:it|you|the [a-z]+(?: [a-z]+)?) (?:has|have) grabbed)\b|\bthe (?:grabbed|held|pushed|thrown|hurled) (?:creature|enemy|target)\b/gi;

/** Condition words in a target/requirement phrase → a Predicate. */
function requirementFrom(phrase: string): Predicate | null {
  const words = [...phrase.toLowerCase().matchAll(
    /\b(immobilized|prone|grabbed|dazed|stunned|blinded|slowed|helpless|unconscious|marked|bloodied|restrained|weakened|surprised)\b/g)]
    .map(x => x[1]);
  const uniq = [...new Set(words)];
  if (uniq.length === 0) return null;
  const one = (w: string): Predicate =>
    (w === 'bloodied' ? { kind: 'target.isBloodied' }
      : w === 'helpless' ? { kind: 'target.isHelpless' }
        : { kind: 'target.has', condition: w as ConditionKind });
  return uniq.length === 1 ? one(uniq[0]) : { kind: 'or', any: uniq.map(one) };
}

/** 0.8.330 (Bladerager Troll): the sentence "The <creature> is destroyed." on the creature's OWN death response (its
 *  trigger: it drops to 0 hit points), or null. The subject must be the creature itself — a word of its name, "it", "the
 *  creature" — never a zone, a conjuration or another creature. */
function selfDestroyedOnDeath(p: Pick<MonsterPower, 'actionType' | 'triggerCondition' | 'effect'>, actorName: string): RegExp | null {
  if (p.actionType !== 'triggered' || !p.effect) return null;
  const t = parseTriggerText(p.triggerCondition ?? '', undefined, actorName);
  if (t?.when !== 'drops' || t.who !== 'self') return null;
  const words = actorName.toLowerCase().replace(/[^a-z' -]/g, ' ').split(/\s+/).filter(w => w.length > 2).map(w => w.replace(/'/g, "'?"));
  const subj = String.raw`(?:(?:the|this)\s+(?:[a-z' -]+\s+)?(?:${[...words, 'creature'].join('|')})|it|${words.length ? words.join('|') : 'it'})`;
  // 0.8.351 (O-OPS-B): was `(?:^|(?<=[.;]\s*))…` — the lookbehind is a test now (Safari 16.0–16.3 cannot parse one).
  const re = guarded(new RegExp(String.raw`${subj}\s+is\s+destroyed\s*\.?`, 'i'), either(atStart, behind(/[.;]\s*$/i, Infinity)));
  return re.test(p.effect) ? re : null;
}

/** 0.8.330: the forms a requirement part names — "in human or hybrid form", "in badger or hybrid form", "wolf form"
 *  ("usable only in wolf form"). Null when the part names no form. */
function formsIn(part: string): string[] | null {
  const m = /^(?:be\s+)?(?:in\s+)?(?:(?:its|the|a|an)\s+)?([a-z]+(?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)[a-z]+)*)\s+form$/i.exec(part.trim());
  return m ? m[1].toLowerCase().split(/\s*,\s*(?:or\s+)?|\s+or\s+/).filter(Boolean) : null;
}

/** 0.8.330: the parts of a printed requirement ("… and …", "…; …"), each with its subject and polarity. */
function requirementParts(text: string, actorName: string): Array<{ raw: string; part: string; neg: boolean; aboutTarget: boolean } | { raw: string; unreadable: true }> {
  const s = text.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const name = actorName.toLowerCase().replace(/[^a-z' -]/g, '').trim();
  const nameWords = name.split(/\s+/).filter(w => w.length > 2).map(w => w.replace(/'/g, "'?"));
  const SUBJ = String.raw`(?:(?:the|this)\s+[a-z' -]+?|it|he|she${nameWords.length ? `|${nameWords.join('|')}` : ''}${name ? `|${name.replace(/'/g, "'?")}` : ''})`;
  const out: Array<{ raw: string; part: string; neg: boolean; aboutTarget: boolean } | { raw: string; unreadable: true }> = [];
  for (const raw of s.split(/;\s*/).filter(Boolean)) {
    const usable = /^usable only (?:while|when|if|in)\s+(.+)$/i.exec(raw);
    const must = new RegExp(String.raw`^(${SUBJ})\s+(must|cannot|can't)\s+(.+)$`, 'i').exec(raw);
    if (!usable && !must) { out.push({ raw, unreadable: true }); continue; }
    const aboutTarget = !!must && /^the target$/i.test(must[1].trim());
    const negated = !!must && /^(?:cannot|can't)$/i.test(must[2]);
    // "must be burrowing and must have no creature grabbed" — each part on its own.
    for (const part0 of (usable ? usable[1] : must![3]).split(/\s+and\s+(?:must\s+)?/i)) {
      let part = part0.trim();
      let neg = negated;
      if (/^not\s+/i.test(part)) { neg = !neg; part = part.replace(/^not\s+/i, ''); }
      if (/^have no\s+/i.test(part)) { neg = !neg; part = part.replace(/^have no\s+/i, 'have a '); }
      out.push({ raw, part: part.replace(/^be\s+/i, ''), neg, aboutTarget });
    }
  }
  return out;
}

/**
 * 0.8.330: the one form a shapechanger is played in — the form every form-gated power of its stat block allows ("human
 * or hybrid form" for its weapon attacks, "badger or hybrid form" for Savage Demise: hybrid). The delve does not model a
 * change of form (Nature's Mask is noted), so a creature that never changes form is in one form all fight; when one form
 * satisfies every printed form requirement, playing them all is a legal reading of the stat block. Null when the stat
 * block names no form, or when its forms exclude one another (the Builder: warforged form, ooze form) — then each
 * form-gated power reports its requirement.
 */
export function monsterPlayedForm(m: Pick<Monster, 'name' | 'powers'>): string | null {
  let common: string[] | null = null;
  for (const p of m.powers ?? []) {
    if (!p.requirement) continue;
    for (const x of requirementParts(p.requirement, m.name)) {
      if ('unreadable' in x || x.neg || x.aboutTarget) continue;
      const forms = formsIn(x.part);
      if (!forms) continue;
      common = common ? common.filter(f => forms.includes(f)) : forms;
    }
  }
  return common && common.length ? common[0] : null;
}

/**
 * 0.8.330 (Savage Demise on the Badger Hengeyokai Chanshi, Guan Dao): a monster power's printed requirement — the MM3
 * "Requirement:" line or the old head's "usable only …" — read into what the engine checks, part by part ("… and …").
 * The creature's own state the stat block can be judged by (bloodied, charging, grabbing or not, a condition it must or
 * must not have) becomes a predicate; the target's state is read the way the target line is. A FORM is met when it is the
 * form the creature is played in (`monsterPlayedForm`); any other form, burrowing, climbing, being underground, an
 * aspect, a weapon in hand — nothing the engine tracks for a monster — is returned unread, for the power's notes. Before,
 * the MM3 line was dropped by the parser and the old head's was read by nothing: every such power was used in any state.
 */
export function monsterRequirement(text: string, actorName: string, playedForm: string | null = null): { requires: Predicate | null; unread: string[] } {
  const all: Predicate[] = [];
  const unread: string[] = [];
  for (const x of requirementParts(text, actorName)) {
    if ('unreadable' in x) { unread.push(x.raw); continue; }
    if (unread.includes(x.raw)) continue;
    const { part, neg } = x;
    if (x.aboutTarget) {
      // "The target must be immobilized, stunned, or unconscious" — the target line's words.
      const t = neg ? null : requirementFrom(part);
      if (t) all.push(t); else unread.push(x.raw);
      continue;
    }
    const forms = formsIn(part);
    if (forms && !neg && playedForm && forms.includes(playedForm)) continue;
    let p: Predicate | null = null;
    if (/^bloodied$/i.test(part)) p = { kind: 'self.bloodied' };
    else if (/^charging$/i.test(part)) p = { kind: 'charging' };
    else if (/^(?:grabbing (?:a|an|one)\s+(?:creature|enemy|target)|hav(?:e|ing) (?:a|an|one)\s+(?:creature|enemy|target) grabbed|[a-z' -]+? has (?:a|an) (?:creature|enemy) grabbed)$/i.test(part)) p = { kind: 'self.grabbing' };
    else if (/^(?:dazed|slowed|immobilized|restrained|weakened|blinded|prone|marked|stunned)$/i.test(part)) p = { kind: 'self.has', condition: part.toLowerCase() as ConditionKind };
    if (!p) { unread.push(x.raw); continue; }
    all.push(neg ? { kind: 'not', p } : p);
  }
  return { requires: all.length === 0 ? null : all.length === 1 ? all[0] : { kind: 'and', all }, unread };
}

/* eslint-disable complexity */
export function monsterPrePass(text: string | null | undefined, o: MonsterPreOpts): MonsterPre {
  // Keep delayed stage bodies away from monster-only immediate-effect readers.
  const stage = /\b(?:First Failed Sav(?:ing Throw|e)|After\s?effect)\s*:/i.exec(text ?? '');
  if(stage && text){
    const base=monsterPrePass(text.slice(0,stage.index),o);
    base.rest=`${base.rest} ${text.slice(stage.index)}`.trim();
    return base;
  }

  const out: MonsterPre = {
    effects: [], rest: '', triggers: [], noProvoke: false, escapeDc: null, blankDefense: false,
    bothHit: [], reach: null, requires: null, notes: [], secondary: null, grabbedSubject: false,
  };
  // Normalisations that make the SHARED grammar see the clause it needs:
  // "ongoing 5 poison damage and the target is slowed (save ends both)"
  // reads as one clause, and its condition half is swallowed by the
  // ongoing span, so give the clause splitter its comma.
  // 0.8.330 (lane pn-wrong-auto-3, Durud Healer's Implacable Determination: "can make a basic attack, shift 1 square, or
  // move its speed"): a list of actions the monster picks ONE of. The readers below took the basic attack, the shift and the
  // move all at once. Reported whole, as the shared grammar now reports it (`exclusiveActionList`).
  const src0 = expandCoordinatedMoveConditions((text ?? '').replace(/\s+/g, ' ').trim()
    .split(SPLIT_AFTER_DOT_BANG)
    .filter(sentence => {
      if (!exclusiveActionList(sentence) || !/\b(?:speed|basic attack|shift|teleport)\b/i.test(sentence)) return true;
      out.notes.push(sentence.replace(/[.]+$/, ''));
      return false;
    })
    .join(' '));
  // SB1: a line about "one creature grabbed by it" / "the pushed creature" reads as the shared grammar's "the
  // target" and its riders are re-addressed to the GRABBED creature below (`grabbedSubject`); the power then
  // requires a grab, so a monster holding nobody never uses it (Hurl Away threw the attack's target and dealt
  // its 2d10+5 on every use, hit or miss, and killed a fighter in three rounds).
  // 0.8.330 (review fixes 2): a line that itself grabs the attack's target ("The cube grabs the target (escape DC 15) …
  // When the cube moves, it pulls with it any creature grabbed by it") is about that target: its "the target" riders stay
  // on it, and the grab it makes is no requirement to be holding someone already. Engulf's grab, ongoing acid and daze
  // had all been re-addressed to a creature the cube was ALREADY grabbing.
  const grabsTarget = /\b(?:grabs|seizes)\s+the\s+target\b|\bthe\s+target\s+is\s+grabbed\b/i.test(src0);
  const grabbedSubject = o.who !== 'trait' && !grabsTarget && GRABBED_SUBJECT_RE.test(src0);
  GRABBED_SUBJECT_RE.lastIndex = 0;
  if (grabbedSubject) { out.grabbedSubject = true; out.requires = { kind: 'self.grabbing' }; }
  const src = (grabbedSubject ? src0.replace(GRABBED_SUBJECT_RE, 'the target') : src0)
    .replace(/(\bongoing\s+\d+\s+(?:[a-z]+\s+)?damage)\s+and\s+(?=(?:the|it|they|he|she|is|are)\b)/gi, '$1, and ')
    // Same swallowing on "the target is pushed 2 squares and blinded until
    // the end of X's next turn" — the forced-move span covers the condition.
    .replace(/(\b(?:pushe[sd]|push|pulls?|pulled|slides?|slid)\s+(?:it\s+|the target\s+)?(?:up to\s+)?\d+\s+squares?)\s+and\s+(?=(?:the|it|they|he|she|is|are|[a-z]+ed\b|dazed|prone)\b)/gi, '$1, and ')
    // "until the end of ITS turn" is this turn, not its next turn.
    .replace(/\buntil the end of (?:its|his|her|their) turn\b/gi, 'until the end of this turn')
    // "he marks HIS target" / "it slides ITS target" — the shared grammar
    // only knows the definite form.
    .replace(/\b(?:his|her|its|their)\s+target\b/gi, 'the target');
  out.rest = src;
  if (!src) return out;

  const chars = src.split('');
  const live = (): string => chars.join('');
  const eat = (s: number, e: number): void => {
    for (let i = Math.max(0, s); i < Math.min(chars.length, e); i++) chars[i] = ' ';
  };
  /** The subject phrase in front of a match: back to the previous clause
   *  boundary. A coordinating "and"/"then"/"but" IS a boundary — without
   *  it, "the draconian shifts 1 square and makes a melee basic attack"
   *  would swallow the shift along with the subject. */
  const subjectBefore = (i: number): string => {
    const head = live().slice(0, i);
    let cut = Math.max(head.lastIndexOf(','), head.lastIndexOf(';'), head.lastIndexOf('.'));
    for (const word of [' and ', ' then ', ' but ', ' or ']) {
      const at = head.lastIndexOf(word);
      if (at > cut) cut = at + word.length - 1;
    }
    return head.slice(cut + 1);
  };
  /** Eat the match AND the subject phrase in front of it. */
  const eatWithSubject = (i: number, len: number): string => {
    const subj = subjectBefore(i);
    eat(i - subj.length, i + len);
    return subj;
  };
  /** "…makes a bite attack AGAINST THE TRIGGERING ENEMY" — eat the target
   *  phrase that follows a usePower match and report who it names. */
  const eatTargetTail = (end: number): 'target' | 'triggering' | null => {
    const m = /^\s*,?\s*against\s+([^.;,]{2,44})/i.exec(live().slice(end));
    if (!m) return null;
    eat(end, end + m[0].length);
    return /\btriggering\b/i.test(m[1]) ? 'triggering'
      : /\b(?:the same|that|the|it)\b/i.test(m[1]) ? 'target' : null;
  };
  const whoOf = (subj: string, fallback: EffectWho): EffectWho =>
    (selfSubject(subj, o.actorName) ? 'self' : fallback);
  /** The duration phrase in the sentence a match sits in. */
  const durationAfter = (i: number, who: EffectWho): DurationShorthand | null => {
    const s = live();
    const stop = [s.indexOf('.', i), s.indexOf(';', i)].filter(x => x >= 0);
    const tail = s.slice(i, stop.length > 0 ? Math.min(...stop) : s.length);
    const dur = durationFrom(tail);
    // "until the end of ITS next turn" on a self effect is the monster's
    // own clock, not the attack target's.
    return dur === 'eotnt' && who === 'self' ? 'eont' : dur;
  };

  // ── "does not provoke opportunity attacks" → PowerDef.noProvoke.
  //    In a TRAIT there is nowhere to put it (it is a standing movement
  //    rule, not a power flag), so leave the sentence to fail loud. ─────
  for (const m of o.who === 'trait' ? [] : [...live().matchAll(/(?:does not|doesn'?t|do not|don'?t)\s+provoke\s+opportunity\s+attacks?/gi)]) {
    const i = m.index ?? 0;
    out.noProvoke = true;
    const s = live();
    const start = Math.max(s.lastIndexOf('.', i), s.lastIndexOf(';', i)) + 1;
    const after = [s.indexOf('.', i + m[0].length), s.indexOf(';', i + m[0].length)].filter(x => x >= 0);
    eat(start, after.length > 0 ? Math.min(...after) + 1 : s.length);
  }

  // ── "(escape DC 16)" ────────────────────────────────────────────────
  {
    const m = /\(\s*escape\s+DC\s+(\d+)(?:\s*(?:or|\/|,)\s*(\d+))?\s*\)/i.exec(live());
    if (m) { out.escapeDc = parseInt(m[1], 10); eat(m.index, m.index + m[0].length); }
  }

  // ── "+9 vs. — or — (whichever is lower)": the defense never made it
  //    into the entry, so the attack line is unusable data, not grammar ─
  {
    const m = /(?:^|[.;]\s*)\+\s*\d+\s+vs\.?\s*(?:—|–|-)\s*(?:or\s*(?:—|–|-)\s*)?(?:\(whichever is lower\)\s*)?[;.,]?/i.exec(live());
    if (m) { out.blankDefense = true; eat(m.index, m.index + m[0].length); }
  }

  // ── timing qualifiers: strip and parse the remainder ────────────────
  for (const m of [...live().matchAll(
    /\b(?:immediately|as an? free action|as an immediate (?:reaction|interrupt)|on a hit|at any point during (?:the|that) move(?:ment)?)\b\s*,?/gi)]) {
    eat(m.index ?? 0, (m.index ?? 0) + m[0].length);
  }

  // ── "the target loses a healing surge" ──────────────────────────────
  for (const m of [...live().matchAll(/\bloses?\s+(a|one|two|three|1|2|3)\s+healing surges?\b/gi)]) {
    const i = m.index ?? 0;
    const subj = eatWithSubject(i, m[0].length);
    const n = countOf(m[1]);
    out.effects.push({ kind: 'loseSurge', ...(n > 1 ? { count: n } : {}), who: whoOf(subj, 'target') });
  }

  // ── "loses insubstantial and its fly speed until the end of its next
  //    turn" → suppressTrait per trait ───────────────────────────────────
  for (const m of [...live().matchAll(
    /\bloses\s+((?:its\s+)?(?:insubstantial|fly speed|flight|phasing|invisibility))(?:\s+and\s+((?:its\s+)?(?:insubstantial|fly speed|flight|phasing|invisibility)))?/gi)]) {
    const i = m.index ?? 0;
    const keys = [m[1], m[2]].filter(Boolean).map(x => traitKeyFromPhrase(x as string)).filter((k): k is TraitKey => !!k);
    if (keys.length === 0) continue;
    const subj = subjectBefore(i);
    const who = whoOf(subj, 'target');
    const dur = durationAfter(i, who);
    if (!dur) continue;   // no clock = fail closed; the clause stays a note
    eat(i - subj.length, i + m[0].length);
    for (const trait of keys) out.effects.push({ kind: 'suppressTrait', trait, duration: dur, who });
  }

  // ── "makes a coup de grace against the target" ──────────────────────
  {
    const m = /\bmakes?\s+a\s+coup\s+de\s+grace\b(?:\s+against\s+([^.;,]{2,44}))?/i.exec(live());
    if (m) {
      eatWithSubject(m.index, m[0].length);
      out.effects.push({
        kind: 'usePower', power: '$mba', coupDeGrace: true,
        ...(m[1] && /\btarget\b|\bit\b/i.test(m[1]) ? { who: 'target' as const } : {}),
      });
    }
  }

  // S13b (the matrix at 15): "While grabbing a creature, the tentacle CAN USE SLAM ONLY against that creature" is a
  // restriction on the power, not a rider that uses it — the Ghost Tentacle's Slam had compiled a `usePower Slam`
  // on its own Hit line and slammed a seat from 39 hp to -57 in one turn, then its allies. A "use/make" clause
  // under a modal ("can", "cannot", "may", "must", "could", "might") or followed by "only" is left to fail loud;
  // and a power never uses ITSELF from its own hit/miss/effect line, whatever the sentence says.
  const restricted = (i: number, end: number): boolean =>
    /\b(?:can|cannot|can't|can not|may|must|could|might|only)\s+(?:also\s+|instead\s+)?$/i.test(live().slice(Math.max(0, i - 16), i))
    || /^\s+only\b/i.test(live().slice(end));
  const isSelf = (power: string | null): boolean =>
    !!power && o.who !== 'trait' && !!o.label && power.trim().toLowerCase() === o.label.trim().toLowerCase();

  // ── "makes a melee basic attack" / "makes two basic attacks" ────────
  for (const m of [...live().matchAll(/\b(?:makes?|uses?)\s+(?:an?\s+|its\s+)?(melee|ranged)\s+basic attacks?\b/gi)]) {
    const i = m.index ?? 0;
    if (restricted(i, i + m[0].length)) continue;
    eatWithSubject(i, m[0].length);
    const who = eatTargetTail(i + m[0].length);
    out.effects.push({ kind: 'usePower', power: /^melee$/i.test(m[1]) ? '$mba' : '$rba', ...(who ? { who } : {}) });
  }
  for (const m of [...live().matchAll(/\bmakes?\s+(two|three|2|3)\s+(?:melee\s+|ranged\s+)?basic attacks\b/gi)]) {
    const i = m.index ?? 0;
    if (restricted(i, i + m[0].length)) continue;
    eatWithSubject(i, m[0].length);
    const who = eatTargetTail(i + m[0].length);
    out.effects.push({ kind: 'usePower', power: '$mba', times: countOf(m[1]), ...(who ? { who } : {}) });
  }

  // ── "uses claw twice" / "uses longspear once" ───────────────────────
  for (const m of [...live().matchAll(/\buses?\s+(?:its\s+)?([a-z' ]{2,26}?)\s+(twice|once|three times)\b/gi)]) {
    const i = m.index ?? 0;
    const power = resolveSibling(m[1], o.siblings);
    if (!power || isSelf(power) || restricted(i, i + m[0].length)) continue;
    eatWithSubject(i, m[0].length);
    const who = eatTargetTail(i + m[0].length);
    const times = countOf(m[2]);
    out.effects.push({ kind: 'usePower', power, ...(times > 1 ? { times } : {}), ...(who ? { who } : {}) });
  }

  // ── "makes a gore attack and two claw attacks" ──────────────────────
  for (const m of [...live().matchAll(
    /\bmakes?\s+((?:a|an|one|two|three)\s+[a-z' ]{2,26}?\s+attacks?(?:\s*(?:,|and)\s*(?:a|an|one|two|three)\s+[a-z' ]{2,26}?\s+attacks?)*)/gi)]) {
    const i = m.index ?? 0;
    const parts = m[1].split(/\s*(?:,|\band\b)\s*/).map(s => s.trim()).filter(Boolean);
    const made: Array<Extract<Effect, { kind: 'usePower' }>> = [];
    let allResolved = parts.length > 0;
    for (const part of parts) {
      const bits = /^(a|an|one|two|three)\s+(.+?)\s+attacks?$/i.exec(part);
      if (!bits) { allResolved = false; break; }
      const power = resolveSibling(bits[2], o.siblings);
      if (!power) { allResolved = false; break; }
      const times = countOf(bits[1]);
      made.push({ kind: 'usePower', power, ...(times > 1 ? { times } : {}) });
    }
    if (!allResolved || restricted(i, i + m[0].length) || made.some(e => isSelf(e.power))) continue;
    eatWithSubject(i, m[0].length);
    const who = eatTargetTail(i + m[0].length);
    out.effects.push(...made.map(e => (who ? { ...e, who } : e)));
  }

  // ── "…makes a melee basic attack WITH A +5 BONUS TO ATTACK ROLL" ────
  for (const m of [...live().matchAll(/\bwith an?\s*\+(\d+)\s+bonus to (?:the\s+|its\s+)?attack rolls?\b/gi)]) {
    const i = m.index ?? 0;
    eat(i, i + m[0].length);
    out.effects.push({ kind: 'attackBonus', value: parseInt(m[1], 10), duration: 'thisTurn', who: 'self' });
  }

  // ── "the grell uses tentacle grab and tentacle rake" — the sentence
  //    names sibling powers outright, so match against the real power
  //    list rather than guessing at a noun phrase ─────────────────────
  {
    const named = o.siblings.filter(n => n.trim().length >= 3)
      .sort((a, b) => b.length - a.length).map(n => esc(n.trim()));
    if (named.length > 0) {
      const ALT = `(?:${named.join('|')})`;
      const CNT = '(?:twice|once|three times|a second time)';
      const re = new RegExp(
        `\\b(?:uses?|makes?)\\s+(?:an?\\s+|its\\s+|the\\s+)?(${ALT})\\b(?:\\s+(${CNT}))?`
        + `(?:\\s*(?:,|and)\\s*(?:an?\\s+|its\\s+|the\\s+)?(${ALT})\\b(?:\\s+(${CNT}))?)?`, 'gi');
      const orNext = new RegExp(`^\\s*or\\s+(?:an?\\s+|its\\s+|the\\s+)?${ALT}\\b`, 'i');
      for (const m of [...live().matchAll(re)]) {
        const i = m.index ?? 0;
        const end = i + m[0].length;
        // "uses claw OR maul" is a CHOICE, not a sequence — leave the whole
        // sentence to fail loud rather than firing both.
        if (orNext.test(live().slice(end))) continue;
        if (restricted(i, end)) continue;
        const resolved = ([[m[1], m[2]], [m[3], m[4]]] as Array<[string | undefined, string | undefined]>)
          .map(([name, cnt]) => ({ power: name ? resolveSibling(name, o.siblings) : null, cnt }))
          .filter((r): r is { power: string; cnt: string | undefined } => !!r.power && !isSelf(r.power));
        if (resolved.length === 0) continue;   // the power's own name, or nothing resolved: the clause stays a note
        eatWithSubject(i, m[0].length);
        const who = eatTargetTail(end);
        for (const { power, cnt } of resolved) {
          const times = cnt ? countOf(cnt) : 1;
          out.effects.push({ kind: 'usePower', power, ...(times > 1 ? { times } : {}), ...(who ? { who } : {}) });
        }
      }
    }
  }

  // ── movement ("flies 5 squares", "shifts up to its speed") ──────────
  for (const m of [...live().matchAll(/\b(flies|fly|moves?|shifts?|jumps?|climbs?)\s+(?:up to\s+)?(?:(\d+)\s+squares?|(?:its|his|her)\s+(?:fly\s+)?speed)\b/gi)]) {
    const i = m.index ?? 0;
    const verb = m[1].toLowerCase();
    const squares: number | 'speed' = m[2] ? parseInt(m[2], 10) : 'speed';
    // "shifts N squares" is already the shared grammar's job; only the
    // "up to its speed" form and flight/jump/climb land here.
    if (/^shift/.test(verb) && squares !== 'speed') continue;
    if (/^move/.test(verb) && squares !== 'speed' && o.who !== 'effect') continue;
    const subj = eatWithSubject(i, m[0].length);
    const who = whoOf(subj, 'self');
    if (/^shift/.test(verb)) out.effects.push({ kind: 'shift', squares, who });
    else out.effects.push({
      kind: 'move', squares,
      ...(/^fl/.test(verb) ? { mode: 'fly' as const } : {}),
      ...(out.noProvoke ? { noProvoke: true } : {}),
      who,
    });
  }

  // ── "the hengeyokai takes a standard action" ────────────────────────
  for (const m of [...live().matchAll(/\btakes?\s+an?\s+(standard|move|minor)\s+action\b/gi)]) {
    const i = m.index ?? 0;
    if (!selfSubject(subjectBefore(i), o.actorName)) continue;
    eatWithSubject(i, m[0].length);
    out.effects.push({ kind: 'regainAction', action: m[1].toLowerCase() as 'standard' | 'move' | 'minor' });
  }

  // ── "If the lasher kills the target, it regains all of its hit points"
  //    → an on-kill trigger, not an unconditional heal ──────────────────
  {
    const m = /\bif\s+[^,.]{0,44}?\bkills?\s+(?:the target|it|an enemy|a creature)\s*,\s*([^.]+)\.?/i.exec(live());
    if (m) {
      const bodyRaw = m[1];
      const heal = /\bregains? all of (?:its|his|her) hit points\b/i.test(bodyRaw);
      const sub = heal
        ? { effects: [{ kind: 'heal', amount: o.maxHp ?? 0, who: 'self' } as Effect], notAutomated: [] as string[] }
        : parseEffectText(bodyRaw, { actorName: o.actorName, keywords: o.keywords, who: 'effect' });
      if (sub.effects.length > 0 && sub.notAutomated.length === 0) {
        eat(m.index, m.index + m[0].length);
        out.triggers.push({
          when: 'selfKills', who: 'self', then: { effects: sub.effects },
          actionCost: 'none', auto: true, label: o.label ?? 'On kill',
        });
      }
    }
  }

  // ── damage riders that reshape the power's own damage ───────────────
  if (o.damage) {
    const dmg = o.damage;
    // "2d6 + 4 damage plus 1d6 fire damage" → one multi-type damage roll.
    for (const m of [...live().matchAll(/\bplus\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+([a-z]+\s+)?damage\b/gi)]) {
      const i = m.index ?? 0;
      const extraType = (m[2] ?? '').trim().toLowerCase();
      if (extraType && !DAMAGE_TYPES.has(extraType)) continue;
      eat(i, i + m[0].length);
      dmg.dice = `${dmg.dice ?? '0'}+${m[1].replace(/\s+/g, '')}`;
      if (extraType && !dmg.type.includes(extraType)) dmg.type.push(extraType);
    }
    // MM parenthetical alternate damage is an exact replacement, not an extra packet.
    for(const m of [...live().matchAll(/\(\s*(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+((?:[a-z]+(?: and [a-z]+)?\s+)?)damage while bloodied\s*\)/gi)]){
      const types=m[2].trim().toLowerCase().split(/\s+and\s+/).filter(Boolean);
      if(types.some(t=>!DAMAGE_TYPES.has(t)))continue;
      eat(m.index!,m.index!+m[0].length);
      dmg.alternates=[...(dmg.alternates??[]),{predicate:{kind:'self.bloodied'},dice:m[1].replace(/\s+/g,''),...(types.length?{type:types}:{})}];
    }
    // "or 2d12 + 3 damage while bloodied" / "or 4d6 + 6 if the target is
    // immobilized" / "or 1d12 + 23 on a critical hit".
    for (const m of [...live().matchAll(
      /\bor\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s*(?:[a-z]+\s+)?(?:damage\s*)?((?:while|if|against|when|on|to|with)\s+[^.;]{2,64})/gi)]) {
      const i = m.index ?? 0;
      const expr = m[1].replace(/\s+/g, '');
      const phrase = m[2];
      if (/\bcritical hit\b/i.test(phrase)) {
        // The printed crit total is the maximised base plus the extra dice.
        const dice = expr.match(/\d+d\d+/gi) ?? [];
        if (dmg.dice && dice.length > 0 && flatOf(expr) === maxOfExpression(dmg.dice)) {
          dmg.critDice = dice.join('+').toLowerCase();
          eat(i, i + m[0].length);
        }
        continue;
      }
      const predicate = predicateFromPhrase(phrase);
      if (!predicate) continue;
      eat(i, i + m[0].length);
      dmg.alternates = [...(dmg.alternates ?? []), { predicate, dice: expr }];
    }
  }

  // ── "the target takes ongoing 5 damage AND A -2 PENALTY to attack
  //    rolls (save ends both)" — the shared grammar wants "takes a …" ────
  for (const m of [...live().matchAll(/\band\s+an?\s*([+-]?\d+)\s+penalty to (?:its\s+|the\s+)?attack rolls\b/gi)]) {
    const i = m.index ?? 0;
    const who = whoOf(subjectBefore(i), 'target');
    const dur = durationAfter(i, who) ?? durationFrom(live());
    if (!dur) continue;
    eat(i, i + m[0].length);
    out.effects.push({ kind: 'attackPenalty', value: -Math.abs(parseInt(m[1], 10)), duration: dur, who });
  }

  // ── "If both attacks hit, the target is grabbed" → PowerDef.bothHit ──
  {
    const m = /\bif (?:both attacks hit|(?:the|it|[a-z' ]{2,24})\s+hits (?:a single target with both|the same target with both)[a-z ]*)\s*(?:the same target)?\s*,\s*([^.]+)\.?/i.exec(live());
    if (m) {
      const sub = monsterPrePass(m[1], { ...o, who: 'hit', damage: null });
      const rest = parseEffectText(sub.rest, { actorName: o.actorName, keywords: o.keywords, who: 'hit' });
      const made = [...sub.effects, ...rest.effects];
      if (made.length > 0) {
        out.bothHit.push(...made);
        eat(m.index, m.index + m[0].length);
        out.notes.push(...sub.notes, ...rest.notAutomated);
      }
    }
  }

  // ── "Anise deals 4 extra damage" / "deals an extra 1d6 damage" ──────
  for (const m of [...live().matchAll(
    /\bdeals?\s+(?:an\s+extra\s+)?(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+extra\s+([a-z]+\s+)?damage\b|\bdeals?\s+an\s+extra\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+([a-z]+\s+)?damage\b/gi)]) {
    const i = m.index ?? 0;
    const amt = (m[1] ?? m[3]).replace(/\s+/g, '');
    const type = (m[2] ?? m[4] ?? '').trim().toLowerCase();
    if (type && !DAMAGE_TYPES.has(type)) continue;
    eatWithSubject(i, m[0].length);
    out.effects.push({
      kind: 'damage', damage: { dice: amt, type: type ? [type] : [], auto: true }, who: 'target',
    });
  }

  // ── "Targets a dazed, stunned, or unconscious creature." / "targets a
  //    creature marked by the lasher" — a target line the converter left
  //    in the rider text: it is a REQUIREMENT, not a rider ──────────────
  for (const m of [...live().matchAll(/\btargets? an?\s+([^.;]{3,70}?)\s*(?:creature|enemy|target)\b[^.;]{0,40}[.;]?/gi)]) {
    const i = m.index ?? 0;
    const req = requirementFrom(m[0]);
    if (!req) continue;
    out.requires = req;
    eat(i, i + m[0].length);
  }

  // ── a stray "Reach 3" the converter left in the hit line ────────────
  for (const m of [...live().matchAll(/(?:^|[.;,]\s*)reach\s+(\d+)\s*[.;]?\s*$/gi)]) {
    out.reach = parseInt(m[1], 10);
    eat(m.index ?? 0, (m.index ?? 0) + m[0].length);
  }

  // ── "If the target is already slowed, it is instead immobilized" ────
  // ── "and a -4 penalty to AC (save ends both)" ───────────────────────
  for (const m of [...live().matchAll(
    /\band\s+an?\s*([+-]?\d+)\s+penalty to ((?:all )?defenses?|AC(?:\s+and\s+(?:Reflex|Fortitude|Will))?|Fortitude|Reflex|Will)\b/gi)]) {
    const i = m.index ?? 0;
    const who = whoOf(subjectBefore(i), 'target');
    const dur = durationAfter(i, who) ?? durationFrom(live());
    if (!dur) continue;
    const rawDef = m[2].toLowerCase();
    const which: DefenseKey[] | 'all' = /defense/.test(rawDef) ? 'all'
      : (rawDef.match(/ac|fortitude|reflex|will/g) ?? []).map(x =>
        (x === 'ac' ? 'ac' : x === 'fortitude' ? 'fort' : x === 'reflex' ? 'ref' : 'will') as DefenseKey);
    eat(i, i + m[0].length);
    out.effects.push({
      kind: 'defenseBonus', value: -Math.abs(parseInt(m[1], 10)), which, duration: dur, who,
    });
  }

  for (const m of [...live().matchAll(/(?:^|[.;]\s*)if\s+([^,]{3,72}),\s*([^.]+)\.?/gi)]) {
    const i = m.index ?? 0;
    const predicate = predicateFromPhrase(m[1]);
    if (!predicate) continue;
    // "INSTEAD immobilized": the new condition replaces the old one.
    const instead = /\binstead\b/i.test(m[2]);
    const body = m[2].replace(/\bis instead\b/gi, 'is').replace(/\binstead\b/gi, ' ');
    const sub = parseEffectText(body, { actorName: o.actorName, keywords: o.keywords, who: o.who === 'trait' ? 'trait' : o.who });
    if (sub.effects.length === 0 || sub.notAutomated.length > 0) continue;
    eat(i, i + m[0].length);
    const replaced = instead && predicate.kind === 'target.has'
      ? [{ kind: 'endEffects', which: [predicate.condition], who: 'target' } as Effect] : [];
    out.effects.push({ kind: 'when', predicate, then: [...replaced, ...sub.effects] });
  }

  // ── "the bone picker forces the attacker to reroll the attack and
  //    take the new result" (Second Chance shape) ─────────────────────
  {
    const m = /\b(?:forces?\s+the attacker to\s+)?rerolls?\s+the attack(?:\s+roll)?\b[^.;]{0,44}/i.exec(live());
    if (m) {
      eatWithSubject(m.index, m[0].length);
      out.effects.push({ kind: 'rerollAttack' });
    }
  }

  // ── "the target is blinded (save ends) if the acolyte scores a
  //    critical hit" — a CRIT rider, not an unconditional one. There is
  //    no crit `Predicate`, but there is a `crit` trigger. ─────────────
  {
    // Both printed orders: "if X scores a critical hit, <body>" and
    // "<body> if X scores a critical hit".
    const after = /\bif\s+[^.;,]{0,44}?\b(?:scores|makes)\s+an?\s+critical hit\b\s*,\s*([^.;]+)/i.exec(live());
    const before = /(?:^|[.;]\s*)([^.;]*?)\s*,?\s*\bif\s+[^.;,]{0,44}?\b(?:scores|makes)\s+an?\s+critical hit\b[^.;]{0,44}/i.exec(live());
    const m = after ?? before;
    const body = after ? after[1] : before?.[1];
    if (m && body && body.trim()) {
      const sub = parseEffectText(body, { actorName: o.actorName, keywords: o.keywords, who: 'hit' });
      if (sub.effects.length > 0) {
        eat(m.index, m.index + m[0].length);
        out.triggers.push({
          when: 'crit', who: 'self', then: { effects: sub.effects },
          actionCost: 'none', auto: true, label: o.label ?? 'Critical hit',
        });
        out.notes.push(...sub.notAutomated);
      }
    }
  }

  // ── "Secondary Attack +8 vs Fortitude; the target is immobilized
  //    (save ends)" — a whole second attack printed inside the rider ────
  {
    const m = /\bsecondary attack:?\s*\+(\d+)\s+vs\.?\s+(AC|Fortitude|Reflex|Will)\s*[;,:]?\s*([^]*)$/i.exec(live());
    if (m) {
      const sub = parseEffectText(m[3], { actorName: o.actorName, keywords: o.keywords, who: 'hit' });
      eat(m.index, m.index + m[0].length);
      const def = m[2].toLowerCase();
      out.secondary = {
        bonus: parseInt(m[1], 10),
        vs: (def === 'fortitude' ? 'fort' : def === 'reflex' ? 'ref' : def === 'will' ? 'will' : 'ac') as DefenseKey,
        hit: sub.effects,
      };
      out.notes.push(...sub.notAutomated);
    }
  }

  // ── Beholder-family eye-ray tables: "1-2. Fire Ray (fire): Ranged 10
  //    (one creature); +12 vs. Reflex; …  3-4. Sleep Ray …" is a random
  //    POWER TABLE, which the engine has no vocabulary for. Report it as
  //    ONE clause instead of a dozen shredded fragments ─────────────────
  {
    const s = live();
    const entry = String.raw`\d(?:\s*[-–]\s*\d)?\s*[.—–]\s*[A-Z]`;
    const first = new RegExp(`(?:^|[\\s.;])(${entry})`).exec(s);
    const twice = new RegExp(`${entry}[\\s\\S]*${entry}`).test(s);
    // Two entries, or one entry that carries its own attack line ("2—
    // Exhaustion Ray (Necrotic): Ranged 5; +4 vs. Fortitude; …").
    const carriesAttack = /\+\d+\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)/i.test(s);
    if (first && (twice || carriesAttack)) {
      const start = Math.max(0, (first.index ?? 0) + first[0].indexOf(first[1]));
      const table = s.slice(start).trim();
      eat(start, s.length);
      out.notes.push(`random power table (roll a die, use one of these attacks): ${table}`);
    }
  }

  out.rest = live().replace(/\s+/g, ' ').trim();
  return out;
}
/* eslint-enable complexity */

// ── Triggers ──────────────────────────────────────────────────────────────
// S6: the trigger-sentence reader lives in triggerText.ts (the grammar reads it too); re-exported here so
// every existing importer keeps its path.
export { parseTriggerText, powerUseFilterFrom } from './triggerText.js';
export type { ParsedTrigger } from './triggerText.js';
import { parseTriggerText, type ParsedTrigger } from './triggerText.js';


/**
 * "Akitani makes a melee basic attack" / "the wyrmling makes a claw
 * attack" — a triggered response that re-uses one of the owner's own
 * powers. `TriggerDef.then.usePower` names it ('$mba', '$rba', or a power
 * name); returns null when the sentence names no power we hold.
 */
export function usePowerFrom(text: string | null | undefined, siblingNames: string[]): string | null {
  const s = (text ?? '').toLowerCase();
  if (!s) return null;
  if (/\bmakes?\s+(?:a\s+)?melee basic attack\b|\buses?\s+(?:its\s+)?melee basic attack\b/.test(s)) return '$mba';
  if (/\bmakes?\s+(?:a\s+)?ranged basic attack\b|\buses?\s+(?:its\s+)?ranged basic attack\b/.test(s)) return '$rba';
  for (const name of siblingNames) {
    const n = name.toLowerCase();
    if (!n) continue;
    if (new RegExp(`\\b(?:makes?|uses?)\\b[^.;]{0,20}\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(s)) return name;
  }
  return null;
}

/**
 * 0.8.318 (monster heads): the monster's OWN powers a head names — "the sentinel hits with claw or flashing talons",
 * "with an implement attack", "with a basic attack" (`ParsedTrigger.ownPowers`) — as the power ids its attacks carry
 * (`filter.powerIds`). A name the stat block does not have (or a keyword none of its powers carries) leaves the head
 * not automated: a filter no attack could meet is a trigger that never fires, silently.
 */
function withOwnPowers(parsed: ParsedTrigger | null, m: Monster, self: MonsterPower): ParsedTrigger | null {
  if (!parsed?.ownPowers) return parsed;
  const { ownPowers: want, ...rest } = parsed;
  const lc = (x: string): string => x.toLowerCase().replace(/\s+/g, ' ').trim();
  const pool = (m.powers ?? []).filter(x => x.id !== self.id && x.actionType !== 'triggered');
  let ids: string[] | null = null;
  const narrow = (found: MonsterPower[]): void => {
    const set = found.map(x => x.id);
    ids = ids === null ? set : ids.filter(id => set.includes(id));
  };
  if (want.names?.length) {
    const found = want.names.map(n => pool.filter(x => { const name = lc(x.name); return name === n || name.startsWith(`${n} (`) || name.startsWith(`${n}:`); }));
    if (found.some(f => f.length === 0)) return null;
    narrow(found.flat());
  }
  if (want.keywords?.length) narrow(pool.filter(x => (x.keywords ?? []).some(k => want.keywords!.includes(lc(k)))));
  if (want.basicAny) narrow(pool.filter(x => !!x.isBasicAttack));
  if (!ids || (ids as string[]).length === 0) return null;
  return { ...rest, filter: { ...(rest.filter ?? {}), powerIds: [...new Set(ids as string[])] } };
}

/** A stat block's own marking: "the target is marked", "marks each enemy in the burst". */
const MARKS_RE = /\b(?:is|are|becomes?|remains?) marked\b|\bmarks? (?:the|one|each|every|a|an|all|any|that|it|them|him|her|its)\b/i;

/**
 * 0.8.318 (monster heads): "a marked enemy makes an attack that doesn't include the raider" names no marker; it is the
 * monster's OWN mark (`ParsedTrigger.ownMark` → `onlyIfMarkedByMe`) only when the stat block marks creatures itself —
 * else the head is not automated (a mark no creature could carry is a trigger that never fires, silently).
 */
function withOwnMark(parsed: ParsedTrigger | null, m: Monster): ParsedTrigger | null {
  if (!parsed?.ownMark) return parsed;
  const rest: ParsedTrigger = { ...parsed };
  delete rest.ownMark;
  const texts = [...(m.powers ?? []).flatMap(x => [x.hitDamage, x.hitEffect, x.missEffect, x.effect, x.auraEffect]), ...(m.traits ?? []).map(x => x.description)];
  return texts.some(x => !!x && MARKS_RE.test(x)) ? rest : null;
}

/** 0.8.318 (monster heads, round 4): one subject with a list of verbs — "SUBJ shifts or makes an attack that doesn't
 *  include it", "SUBJ moves, shifts, or makes an attack", "SUBJ makes an attack that does not include him or shifts",
 *  "SUBJ either moves or uses an attack power …", "SUBJ moves or shifts out of a square adjacent to it" — as one head
 *  per verb, the subject repeated; null when the head is not that shape (or a verb is one no half could read). */
function subjectVerbHalves(text: string): string[] | null {
  const t = text.trim().replace(/[.\s]+$/, '').replace(/\s+either\s+(?=(?:moves|shifts)\b)/i, ' ');
  const VERB = String.raw`(?:willingly\s+)?(?:shifts|moves|leaves|makes|attacks|uses)\b`;
  const m = new RegExp(String.raw`^((?:when|whenever|if)\s+)?(.+?)\s+(${VERB}.*)$`, 'i').exec(t);
  if (!m) return null;
  const [, lead = '', subject, predicate] = m;
  const out = (preds: string[]): string[] => preds.map(p => `${lead}${subject} ${p}`);
  // "moves or shifts out of a square adjacent to it": a walk out of the square, and a shift out of it.
  const both = /^(moves) or (shifts) (out of a square adjacent to .+)$/i.exec(predicate);
  if (both) return out([`${both[1]} ${both[3]}`, `${both[2]} ${both[3]}`]);
  // "moves or shifts TO A SQUARE ADJACENT to the aspect", "… away from it": the words after the pair are both verbs'
  // — one head, not "moves" alone and "shifts …".
  if (/^(?:moves or shifts|shifts or moves)\s+\S/i.test(predicate)) return null;
  let preds = predicate.split(new RegExp(String.raw`,?\s+or\s+(?=${VERB})|,\s+(?=${VERB})`, 'i')).map(x => x.trim()).filter(Boolean);
  // "moves, shifts, or makes an attack": the bare "moves" and "shifts" are one move of either kind (`moved`) — split
  // apart, a shift would answer both halves.
  const walkAt = preds.findIndex(p => /^moves$/i.test(p));
  const shiftAt = preds.findIndex(p => /^shifts$/i.test(p));
  if (walkAt >= 0 && shiftAt >= 0) preds = preds.filter((_, i) => i !== shiftAt).map((p, i) => (i === (walkAt < shiftAt ? walkAt : walkAt - 1) ? 'moves or shifts' : p));
  if (preds.length < 2) return null;
  // A move among them (the attack-only lists are the generic split's).
  if (!preds.some(p => /^(?:willingly\s+)?(?:shifts|moves|leaves)\b/i.test(p))) return null;
  return out(preds);
}

/**
 * 0.8.318 (monster heads, round 4): a move head's event fitted to the power's action. The engine asks an immediate
 * INTERRUPT only before a shift (`markedEnemyShifts`, `enemyShiftsFrom`) and an immediate REACTION only after a move
 * (`moved`) or a step out of a square (`enemyLeavesAdjacent`, `markedEnemyMoves`): a reaction keyed on a shift, or an
 * interrupt keyed on a walk, never fired. A reaction to a shift is the finished shift (`moved`, shift mode, judged from
 * the square it left: Ash Remnant, Kodan); an opportunity action on a marked enemy's shift is the shift from beside the
 * monster (`enemyShiftsFrom`, the mark kept: Death Knight, Drider); an interrupt on a walk has no window to open yet —
 * not automated rather than a trigger that never fires (Sword Guardian, the iron golems, Scion of Kyuss).
 */
/* 0.8.348 (D-SIGHT): a walked step has its interrupt passes (movement.ts `walkInterrupts`): the creature's move before
 * its first step (`moved`), the step out of a square (`enemyLeavesAdjacent`, `markedEnemyMoves`) and the step that lands
 * beside the monster (`enemyMovesAdjacent`).
 * 0.8.351 (O-SIGHT-OA): and so has the END of a move and a teleport's arrival (engine/moveEnds.ts): `enemyEndsAdjacent`
 * and a move judged where it ended (`moved` with `endAdjacent` / `endNotAdjacent`) are answered as the move ends, so an
 * interrupt head on them compiles too. (`enemyStandsAdjacent` is fired by the stand-up with no interrupt pass — an
 * interrupt on it stays not automated, as before — no read head in the prod statblocks prints one; "uses the stand up
 * action" is not read.) */

function withMoveTiming(parsed: ParsedTrigger | null, cost: TriggerDef['actionCost']): ParsedTrigger | null {
  if (!parsed) return parsed;
  const f = parsed.filter ?? {};
  if ((parsed.when === 'markedEnemyShifts' || parsed.when === 'enemyShiftsFrom') && cost === 'immediateReaction') {
    // 0.8.353 (O-MOVE-HEADS): "an enemy WITHIN N SQUARES of X shifts" keeps its N (`leaveWithin`, judged where the shift began).
    return { ...parsed, when: 'moved', who: 'enemy', filter: { ...f, moveMode: ['shift'], ...(parsed.when === 'markedEnemyShifts' ? { onlyIfMarkedByMe: true } : f.leaveWithin != null ? {} : { adjacent: true }) } };
  }
  if (parsed.when === 'markedEnemyShifts' && cost === 'opportunity') return { ...parsed, when: 'enemyShiftsFrom', filter: { ...f, onlyIfMarkedByMe: true } };
  // 0.8.351 (O-CONJ-C): the stand-up has an interrupt pass now (engine/actMoments.ts `standUpInterrupts`) — Aspect of
  // Moradin's Bonecrusher Strike answers it; it had stayed not automated.
  return parsed;
}

/** "A or B" trigger lines describe TWO trigger events (Dragonshield
 *  Tactics) — only split when both halves stand on their own. */
function splitTriggerText(text: string, actorName: string): string[] {
  // Two independent occurrences, not an AND predicate. Accept this complete
  // first-bloodied/self-drop shape only; never discard an extra qualifier.
  if (/\band again\b/i.test(text)) {
    const parts = text.split(/\s+and again\s+/i).map(s => s.trim());
    const norm = (s: string) => s.toLowerCase().replace(/[.,]$/, '').replace(/\s+/g, ' ').trim();
    const death = norm(parts[1] ?? '');
    const name = norm(actorName);
    if (parts.length === 2 && /^(?:when )?first bloodied$/.test(norm(parts[0]))
      && [`when the ${name} is reduced to 0 hit points`, `when ${name} is reduced to 0 hit points`].includes(death)) return parts;
    return []; // caller emits the full unhandled trigger, including its suffix
  }
  // 0.8.318 (monster heads): ONE subject that moves or attacks — "An enemy adjacent to the catcher moves away from it
  // or makes an attack that doesn't include the catcher as a target" — is two events, each read with the subject
  // repeated. Split only when every half reads.
  // Round 4: the move halves read the monster's mark now (`monsterNamedHead`), so a marked subject splits too — "An
  // enemy marked by the drider shifts or makes an attack that doesn't include it", "moves, shifts, or makes an attack",
  // "makes an attack that does not include him or shifts", "either moves or uses an attack power …", and "moves or
  // shifts out of a square adjacent to it" (a walk and a shift) — with every half made to carry the mark.
  const halves = subjectVerbHalves(text);
  if (halves) {
    const read = halves.map(h => parseTriggerText(h, undefined, actorName));
    const marked = /\bmarked\b/i.test(halves[0]);
    const keepsMark = (x: ParsedTrigger | null): boolean => !!x && (!!x.filter?.onlyIfMarkedByMe || x.when === 'markedEnemyShifts' || x.when === 'markedEnemyMoves');
    if (read.every(x => !!x) && (!marked || read.every(keepsMark))) return halves;
  }
  // 0.8.318 (monster heads): "with a melee OR a ranged attack", "a melee attack OR a ranged attack" name one attack's
  // kinds, not two events — split there, the second half ("a ranged attack") read as the monster merely ATTACKED.
  // A kind that carries a word of its own ("a melee attack or a close WEAPON attack") is left to split as before.
  const masked = text.replace(/\b(melee|ranged|close|area)( attacks?)? or (?=(?:an? )?(?:melee|ranged|close|area) attacks?\b)/gi, '$1$2 \u0000 ');
  const parts = masked.split(/\s+or\s+(?=(?:an?|the|when|it|each|any)\b)/i)
    .map(s => s.replace(/\u0000/g, 'or').trim()).filter(Boolean);
  if (parts.length < 2) return [text];
  // 0.8.318 (review): the monster's own name for its heads' subject qualifiers ("within 5 squares of the goblin").
  if (parts.every(p => p.split(/\s+/).length >= 3 && parseTriggerText(p, undefined, actorName))) return parts;
  return [text];
}

/** 0.8.330 (lane pn-wrong-auto-3 — Shadow Flight: "A source of bright light comes within 5 squares of the infiltrator, OR
 *  the infiltrator takes radiant damage"): the "or" halves of a trigger line the split could not take — the whole line is
 *  then read for the half the grammar knows, and the other half is said. Empty when the line is one event. */
function unreadTriggerHalves(text: string, actorName: string): string[] {
  const masked = text.replace(/\b(melee|ranged|close|area)( attacks?)? or (?=(?:an? )?(?:melee|ranged|close|area) attacks?\b)/gi, '$1$2 \u0000 ');
  const parts = masked.split(/,?\s+or\s+(?=(?:an?|the|when|it|each|any)\b)/i).map(s => s.replace(/\u0000/g, 'or').trim()).filter(Boolean);
  if (parts.length < 2) return [];
  return parts.filter(p => p.split(/\s+/).length >= 3 && !parseTriggerText(p, undefined, actorName));
}

// ── Traits → passives ─────────────────────────────────────────────────────

const TRAIT_KEYS: Array<{ key: TraitKey; re: RegExp }> = [
  { key: 'insubstantial', re: /\binsubstantial\b/i },
  { key: 'phasing', re: /\bphasing\b/i },
  { key: 'swarm', re: /\bswarm\b/i },
  { key: 'threateningReach', re: /threatening reach/i },
  { key: 'flying', re: /\bflying\b|\bflight\b/i },
  { key: 'hover', re: /\bhover\b/i },
  { key: 'invisible', re: /\binvisibility\b|\binvisible\b/i },
  { key: 'blindsight', re: /\bblindsight\b/i },
  { key: 'darkvision', re: /\bdarkvision\b/i },
  { key: 'tremorsense', re: /\btremorsense\b/i },
  { key: 'truesight', re: /\btruesight\b/i },
  { key: 'aquatic', re: /\baquatic\b/i },
  { key: 'amphibious', re: /\bamphibious\b/i },
  { key: 'undead', re: /\bundead\b/i },
  { key: 'spiderClimb', re: /\bspider ?climb\b/i },
  { key: 'stealthy', re: /\bstealthy\b/i },
];

function speedsFrom(mods: string[]): Speeds {
  const speeds: Speeds = {};
  for (const raw of mods) {
    const s = raw.toLowerCase();
    const n = parseInt(s.match(/(\d+)/)?.[1] ?? '', 10);
    if (/\bfly\b/.test(s) && !isNaN(n)) speeds.fly = n;
    else if (/\bswim\b/.test(s) && !isNaN(n)) speeds.swim = n;
    else if (/\bclimb\b/.test(s) && !isNaN(n)) speeds.climb = n;
    else if (/\bburrow\b/.test(s) && !isNaN(n)) speeds.burrow = n;
    else if (/\bteleport\b/.test(s) && !isNaN(n)) speeds.teleport = n;
    if (/\bhover\b/.test(s)) speeds.hover = true;
    // 0.8.348 (F-ALT): the fly speed's own brackets — "fly 6 (clumsy, altitude limit 2)" (MM2 p.216, RC p.309).
    if (/\bfly\b/.test(s)) {
      const lim = /\baltitude limit (\d+)/.exec(s) ?? /\bmaximum altitude (\d+)/.exec(s);
      if (lim) speeds.altitudeLimit = parseInt(lim[1], 10);
      if (/\bclumsy\b/.test(s)) speeds.clumsyFly = true;
    }
  }
  return speeds;
}

// ── The compiler ──────────────────────────────────────────────────────────

export function compileMonster(m: Monster, opts?: { includeText?: boolean }): CompiledMonster {
  // 0.8.349 (D-ITEMS, rIfnIlKMjK16hZ7r8Y0A): the Monster Builder's Variable Resistance trait is the compendium's
  // triggered power (readers/monster-traits-1103).
  const liftedTraits = liftTraitPowers(m);
  m = liftedTraits.monster;
  // 0.8.351 (O-ITEMS): the MM1/MM2 Resist line's "15 variable (2/encounter)" is the same power (readers/monster-traits-1105).
  const liftedVariable = liftVariableResistLine(m);
  m = monsterKeywordSubjects(liftedVariable.monster);
  const includeText = opts?.includeText !== false;
  const powers: PowerDef[] = [];
  const misses: CompiledMonster['coverage']['misses'] = [];
  const blanks: BlankField[] = [];
  const modifiers: Modifier[] = [];
  for(const scope of m.savingThrowScopes??[])modifiers.push({source:'Printed saving throws',applies:'save',type:'untyped',value:scope.value,predicate:{kind:'keyword',any:scope.against}});
  for(const text of m.savingThrowNotes??[])misses.push({power:'Saving Throws',where:'trait',text});
  const siblingNames = (m.powers ?? []).map(x => x.name);
  // 0.8.330: the one form a shapechanger is played in, when one form meets every printed form requirement.
  const playedForm = monsterPlayedForm(m);
  const passives: Passives = {
    auras: [],
    resist: (m.resistances ?? []).map(r => ({ type: String(r.type).toLowerCase(), value: r.value })),
    vulnerable: (m.vulnerabilities ?? []).map(r => ({ type: String(r.type).toLowerCase(), value: r.value })),
    immune: (m.immunities ?? []).map(s => s.toLowerCase()),
    traits: [],
    triggers: [],
    features: [],
  };
  // 0.8.325 (the Phase 3 attack pass's open case): the Senses line's special senses, with their ranges — "blindsight
  // 10", "truesight 6", "tremorsense 5". They were never read, so a truesight monster was as blind to an invisible hero
  // as anyone (geometry.ts `specialSenseSees` reads them at the attack).
  for (const raw of m.senses ?? []) {
    const s = String(raw).toLowerCase();
    for (const key of ['blindsight', 'truesight', 'tremorsense'] as const) {
      const hit = new RegExp(`\\b${key}\\b(?:\\s+(\\d+))?`).exec(s);
      if (!hit) continue;
      if (!passives.traits.includes(key)) passives.traits.push(key);
      const range = hit[1] ? Number(hit[1]) : m.senseRanges?.[key];
      if (range && range > 0) (passives.senseRanges ??= {})[key] = range;
    }
  }
  // 0.8.353 (O-ITEMS2, plan decision 11): the Senses line's darkvision or low-light vision — how the monster sees in dim
  // light and darkness (lightVision1106.ts).
  { const vision = visionFromText(m.senses ?? []); if (vision) passives.vision = vision; }
  if (m.regeneration) passives.regeneration = { amount: m.regeneration };

  let total = 0;
  let automated = 0;

  // ── powers ──────────────────────────────────────────────────────────
  for (const printedPower of m.powers ?? []) {
    // 0.8.353 (T-WALLS2 — Fiery Denial): a wall printed in the MISS line after "Half damage." is the card's Effect.
    const p0 = wallTextFromMiss(printedPower);
    // 0.8.330 (lane pn-wrong-auto-3 — Tenebrous Infiltrator's Shadow Flight, filed under "Move Actions" with "Trigger: … or
    // the infiltrator takes radiant damage. Effect (Immediate Interrupt): …"; the older blocks' "Bloodied Breath (free, when
    // first bloodied; encounter)"): a power that prints a trigger is a TRIGGERED power, whatever heading the converter
    // filed it under. It had compiled as a plain move or free action with no trigger and no note — the brain could teleport
    // or breathe whenever it liked. A free action keeps its cost; an interrupt or reaction its own. One with a plain
    // standard, move or minor action and no response printed is left as it was and said (the condition is a requirement
    // as often as a trigger there: "Truss Up (standard; when adjacent to one or more ally)").
    const misfiled = !!p0.triggerCondition && p0.actionType !== 'triggered' && p0.actionType !== 'trait' && p0.actionType !== 'aura';
    const p: MonsterPower = misfiled && (p0.triggerResponse || p0.actionType === 'free')
      ? { ...p0, actionType: 'triggered', ...(!p0.triggerResponse && p0.actionType === 'free' ? { triggerAction: 'free' as const } : {}) }
      : p0;
    total += 1;
    const notes: string[] = [];
    const note = (where: MissWhere, text: string): void => {
      notes.push(text);
      misses.push({ power: p.name, where, text });
    };
    const ctx = { actorName: m.name, keywords: p.keywords ?? [], who: 'effect' as const };
    const blank = (b: Omit<BlankField, 'power'>): void => { blanks.push({ power: p.name, ...b }); };
    if (misfiled && p === p0) note('trigger', `the printed trigger condition is not read (${p0.triggerCondition}) — the power is used as a plain ${p0.actionType} action`);

    if (p.actionType === 'aura') {
      const z = parseZoneText(normaliseZoneText(p.auraEffect));
      if (/against (?:creatures|enemies|targets) other than/i.test(p.auraEffect ?? '')) z.effects.unlessTargets = 'auraOwner';
      for (const t of z.notAutomated) note('aura', t);
      passives.auras.push({
        id: `aura-${p.id}`, label: p.name, radius: p.auraRange ?? 1, effects: z.effects,
        ...(includeText && p.auraEffect ? { text: p.auraEffect } : {}),
      });
      if (notes.length === 0) automated += 1;
      continue;
    }

    const hasAttack = p.attackBonus != null;
    // 0.8.351 (T-WALLS): a wall printed only in the Effect ("creates an area wall 6 within 10 squares" — the Chitine Web
    // Crafter's Wall of Webs, no range line) is the card's area.
    const rangeArea = areaFrom(p, hasAttack, blank);
    // 0.8.353 (T-WALLS2): or the range line printed at the head of the Effect ("Wall 8 within 10; …", "within 10; …").
    const area = (rangeArea.kind === 'personal' && !p.range?.trim() ? effectWallArea(p) : null) ?? effectWallPrefix(p, rangeArea)?.area ?? rangeArea;
    const targets = targetsFrom(p, area, hasAttack, blank, m.name);
    if(targets.predicate?.kind==='manual')note('effect',targets.predicate.label);

    // hit / miss / effect
    const hit: Effect[] = [];
    const miss: Effect[] = [];
    const effect: Effect[] = [];
    const bothHit: Effect[] = [];
    // pass69: run the preserved packet, and only when its exact saved prefix is
    // still present. Slice the live rider so later imported stages survive.
    // Each printed quantity keeps its own types; the first group is the base
    // damage and the rest ride the SAME hit as extra damage, so one roll, one
    // intake, one event and one set of triggers still resolve (RC223/402).
    const packet = p.hitDamagePacket;
    // pass69: the legacy importer splits the printed line into hitDamage + hitEffect
    // whenever its own regex matched the base ("1d8+6 damage plus 1d6 lightning
    // damage" -> "1d8+6 damage" + "plus 1d6 lightning damage"), while the packet read
    // the line whole. Rejoin them, so the packet is checked against the LIVE text
    // either way and a later imported stage that prepends text still invalidates it.
    // With no legacy hitDamage this is exactly p.hitEffect.
    //
    // The rejoin cannot be byte-exact: the importer's own cleanup regex strips the
    // separator punctuation off hitEffect, so "1d6+5 damage, plus 1d6 poison damage"
    // comes back without its comma (Spitting Troll, Adult Blue Dragon's Gore, the
    // Fish-Men of Dagon rows). The freshness check therefore compares the two with
    // punctuation and runs of whitespace flattened - it is asking "is the live text
    // still the text this packet was read from", not "are these the same bytes" -
    // and the rider comes from the packet's own retained remainder rather than from
    // slicing a string whose length no longer lines up.
    const printedHit = [p.hitDamage, p.hitEffect].filter(Boolean).join(' ');
    const liveRider = packet ? liveRiderAfter(printedHit, packet.sourceText) : null;
    const groups = packet && liveRider !== null ? monsterDamageGroups(packet.parts) : [];
    const packetCrit = groups.length && packet?.criticalParts
      ? critDiceForGroups(groups, monsterDamageGroups(packet.criticalParts)) : null;
    const dmg: DamageSpec | null = groups.length
      ? { dice: groups[0].dice, type: groups[0].types, ...(packetCrit?.[0] ? { critDice: packetCrit[0]! } : {}) }
      : damageFrom(p);
    const hitRider = groups.length ? liveRider! : p.hitEffect;
    if (dmg) hit.push({ kind: 'damage', damage: dmg });
    for (let i = 1; i < groups.length; i += 1) {
      hit.push({ kind: 'damage', who: 'target', damage: { dice: groups[i].dice, type: groups[i].types, extra: true,
        ...(packetCrit?.[i] ? { critDice: packetCrit[i]! } : {}) } });
    }
    // The attack-roll qualifier the packet had to step over to reach the damage
    // ("+15 on opportunity attacks", "with a +1 bonus to the attack roll for each
    // adjacent ally"). It is the attack's text, so it is reported against the attack
    // rather than silently dropped - the damage behind it is what was being rescued.
    if (groups.length && packet?.leadQualifier) note('attack', packet.leadQualifier);
    if (groups.length && packet?.criticalParts && !packetCrit) {
      note('hit', `crit damage (critical ${packet.criticalParts.map(c => [c.expression, ...c.types].join(' ')).join(' plus ')}) could not be reconciled with ${groups.map(g => g.dice).join(' plus ')}`);
    }
    let noProvoke = false;
    let escapeDc: number | null = null;
    let textRequires: Predicate | null = null;
    let secondaryFrom: MonsterPre['secondary'] = null;

    /** Session E: the monster-only sentences first, the shared rider
     *  grammar on what is left. */
    const runLine = (text: string, where: 'hit' | 'miss' | 'effect', damage?: DamageSpec | null): Effect[] => {
      // The monster-only reader may extract a penalty and leave its ongoing
      // partner behind. Preserve an already fully understood shared effect.
      if(/save(?: at [+-]?\d+)? ends (?:both|all)/i.test(text)){
        const shared=parseEffectText(text,{...ctx,who:where});
        if(!shared.notAutomated.length && shared.effects.length===1 && shared.effects[0].kind==='saveGroup') return shared.effects;
      }

      const pre = monsterPrePass(text, {
        actorName: m.name, keywords: p.keywords ?? [], who: where, siblings: siblingNames,
        maxHp: m.hp, label: p.name, ...(damage !== undefined ? { damage } : {}),
      });
      if (pre.noProvoke) noProvoke = true;
      if (pre.escapeDc != null) escapeDc = pre.escapeDc;
      if (pre.requires) textRequires = pre.requires;
      if (pre.secondary) secondaryFrom = pre.secondary;
      if (pre.reach != null && area.kind === 'melee') area.reach = pre.reach;
      if (pre.blankDefense) {
        blank({ field: 'defense', applied: 'no attack roll (compiled as an effect-only power)', text });
      }
      bothHit.push(...pre.bothHit);
      passives.triggers.push(...pre.triggers);
      for (const t of pre.notes) note(where, t);
      const r = parseEffectText(pre.rest, { ...ctx, who: where });
      for (const t of r.notAutomated) note(where, t);
      const all = [...pre.effects, ...r.effects];
      // SB1: the line was about the creature the monster is grabbing — every rider it read for "the target"
      // lands on the grabbed creature instead (the attack's own target keeps the Hit line).
      if (!pre.grabbedSubject) return all;
      return all.map(e => {
        const who = (e as { who?: EffectWho }).who;
        return who === undefined || who === 'target' ? ({ ...e, who: 'grabbed' } as Effect) : e;
      });
    };

    if (hitRider) {
      hit.push(...runLine(applyCritClause(hitRider, dmg, note), 'hit', dmg));
    }
    if (p.missEffect) {
      if (missIsHalf(p.missEffect) && dmg) dmg.halfOnMiss = true;
      miss.push(...runLine(p.missEffect, 'miss'));
    }

    // Zone powers keep their body as a ZoneEffects payload rather than a
    // pile of one-shot riders (Vexing Cloud, Stinking Cloud, Cloudkill…).
    const zoneish = (p.keywords ?? []).some(k => k.toLowerCase() === 'zone') || /\bthe zone\b/i.test(p.effect ?? '');
    // 0.8.351 (T-WALLS): a wall card that is not a Zone-keyword card — the wall the use lays is a zone (or, printed as
    // blocking terrain, a blocking conjuration) on the squares placed, not riders landing at once (readers/monsterWalls-1105.ts).
    const wall = p.effect && !zoneish ? readMonsterWall(p, area, m.name) : null;
    if (wall) {
      for (const t of wall.notes) note('effect', t);
      effect.push(wall.effect, ...(wall.extra ?? []));
    } else if (p.effect && zoneish) {
      const z = parseZoneText(p.effect);
      for (const t of z.notAutomated) note('zone', t);
      const sustain = p.sustainAction === 'minor' ? 'sustainMinor'
        : p.sustainAction === 'move' ? 'sustainMove'
        : p.sustainAction === 'standard' ? 'sustainStandard' : null;
      effect.push({
        kind: 'zone', shape: area, effects: z.effects,
        duration: sustain ?? 'encounter', label: p.name,
      });
    } else if (p.effect) {
      // 0.8.330 (the Bladerager Troll's Death Burst: "Trigger: The troll drops to 0 hit points. … Effect: The troll is
      // destroyed."): on the creature's own death response, its being destroyed is the death the engine has already
      // applied (a monster at 0 hit points dies; the troll's regeneration needs at least 1). The sentence was reported on
      // every death as not automated; it restates what happens, so it is read as nothing.
      const own = selfDestroyedOnDeath(p, m.name);
      const rest = own ? p.effect.replace(own, ' ').replace(/\s+/g, ' ').trim() : p.effect;
      if (rest) effect.push(...runLine(rest, 'effect'));
    }

    // "the target is grabbed (escape DC 16)": the grab itself IS automated
    // (the engine applies `grabbed` and tracks the grabber); only the
    // printed escape DC is dropped, because `Effect { kind: 'grab' }` has
    // no slot for one and the engine falls back to the grabber's
    // Fortitude/Reflex. Session E vocabulary request: `grab.escapeVs`.
    // Session E: the printed escape DC rides the grab effect (grab.escapeVs).
    if (escapeDc != null) {
      const dc = escapeDc;
      for (const list of [hit, miss, effect]) for (const e of list) if (e.kind === 'grab' && !e.escapeVs) e.escapeVs = { acrobatics: dc, athletics: dc };
    }

    // "Melee 1 (one immobilized creature)" is a requirement, not a filter.
    const targetCond = hasAttack
      ? /\bone\s+(immobilized|prone|grabbed|dazed|stunned|blinded|slowed|helpless|unconscious|marked|bloodied)\s+(?:creature|enemy|target)\b/i
        .exec((p.targets ?? ''))
      : null;
    // 0.8.330 (Savage Demise): the printed requirement — checked where the engine can judge it, reported where it cannot.
    const printed = p.requirement ? monsterRequirement(p.requirement, m.name, playedForm) : null;
    // A printed word about the creature's grab is the stat block's own and wins over the grab the rider text implied
    // (Azraloka's Sailing Grab: "must not be grabbing a creature", while its Hit's "the grabbed creature" had been read
    // as a requirement to be grabbing one — the card was usable only in the state it forbids).
    const printedGrab = JSON.stringify(printed?.requires ?? null).includes('"self.grabbing"');
    // 0.8.330 (review fixes 2): …and a printed Requirement that does not ask for a grab wins too — the stat block says
    // when the power is usable, and "any creature grabbed by it" in the rider is what the power does to a creature it
    // holds, not a gate. The Gelatinous Cube's Engulf ("no more than two creatures grabbed") could never be used from a
    // fresh start; the Cloud Ray Adult's Dream Flight (bloodied) needed a grab as well. A printed line the engine cannot
    // read that does ask for one ("must be grabbing at least one creature") keeps the rider's reading.
    const printedAsksGrab = printedGrab || (printed?.unread ?? []).some(u => /\bgrab/i.test(u) && !/\b(?:no more than|not|cannot|can't|fewer than|at most)\b/i.test(u));
    const textGrab = (textRequires as Predicate | null)?.kind === 'self.grabbing';
    const targetRequires: Predicate | null = (targetCond ? requirementFrom(targetCond[0]) : null) ?? (textGrab && (printedGrab || (!!printed && !printedAsksGrab)) ? null : textRequires);
    for (const u of printed?.unread ?? []) note('effect', `requirement not checked: ${u}`);
    // A triggered power's requirement is judged when its trigger fires, where only "while bloodied" has a filter
    // (`TriggerFilter.whileBloodied`); any other state it names is reported instead of passed.
    const triggeredBloodied = p.actionType === 'triggered' && printed?.requires?.kind === 'self.bloodied';
    if (p.actionType === 'triggered' && printed?.requires && !triggeredBloodied) note('trigger', `requirement not checked when the trigger fires: ${p.requirement}`);
    const ownRequires = p.actionType === 'triggered' ? null : printed?.requires ?? null;
    const requires: Predicate | null = targetRequires && ownRequires && JSON.stringify(targetRequires) !== JSON.stringify(ownRequires)
      ? { kind: 'and', all: [targetRequires, ownRequires] } : targetRequires ?? ownRequires;

    // 0.8.351 (O-FLIGHT-B): a Flyby Attack's "without provoking an opportunity attack from the target" (flightTextB1105.ts).
    {
      const said = readFlybyNoProvoke(effect, p.effect);
      if (said) {
        for (let i = notes.length - 1; i >= 0; i--) if (said.test(notes[i])) notes.splice(i, 1);
        for (let i = misses.length - 1; i >= 0; i--) if (misses[i].power === p.name && said.test(misses[i].text)) misses.splice(i, 1);
      }
    }
    const build = (id: string, trigger?: TriggerDef): PowerDef => ({
      id,
      name: p.name,
      action: actionFrom(p),
      usage: usageFrom(p),
      keywords: (p.keywords ?? []).map(k => k.toLowerCase()),
      kind: p.actionType === 'trait' ? 'trait' : hasAttack ? 'attack' : 'utility',
      area,
      targets,
      ...(hasAttack ? {
        attack: {
          vs: (p.defense === 'Fortitude' ? 'fort' : p.defense === 'Reflex' ? 'ref'
            : p.defense === 'Will' ? 'will' : 'ac') as DefenseKey,
          bonus: p.attackBonus as number,
          kind: attackKindOf(area),
        },
      } : {}),
      hit,
      miss,
      effect,
      ...(bothHit.length > 0 ? { bothHit } : {}),
      ...(secondaryFrom ? {
        secondary: {
          id: `${id}-sec`, name: `${p.name} (secondary)`, action: 'none' as const,
          usage: { kind: 'atWill' as const }, keywords: (p.keywords ?? []).map(k => k.toLowerCase()),
          kind: 'attack' as const, area, targets: { count: 'one' as const, filter: 'creature' as const },
          attack: { vs: secondaryFrom.vs, bonus: secondaryFrom.bonus, kind: attackKindOf(area) },
          hit: secondaryFrom.hit, miss: [], effect: [],
        },
      } : {}),
      ...(trigger ? { trigger } : {}),
      ...(noProvoke ? { noProvoke: true } : {}),
      // "one immobilized creature", "one creature the gnawer is latched
      // onto" — the target line is also a requirement the brain must meet.
      ...(requires ? { requires, requirement: (ownRequires ? p.requirement ?? '' : p.targets ?? '').trim() } : {}),
      ...(p.sustainAction === 'minor' || p.sustainAction === 'move' || p.sustainAction === 'standard'
        ? { sustain: p.sustainAction } : {}),
      ...(p.isBasicAttack ? { basic: attackKindOf(area) === 'ranged' ? 'ranged' as const : 'melee' as const } : {}),
      ...(notes.length > 0 ? { notAutomated: [...notes] } : {}),
      ...(includeText ? {
        text: {
          ...(p.attackText ? { attack: p.attackText } : {}),
          ...(p.hitDamage || p.hitEffect ? { hit: `${p.hitDamage ?? ''}${p.hitEffect ? ` ${p.hitEffect}` : ''}`.trim() } : {}),
          ...(p.missEffect ? { miss: p.missEffect } : {}),
          ...(p.effect ? { effect: p.effect } : {}),
          ...(p.targets ? { target: p.targets } : {}),
          ...(p.triggerCondition ? { trigger: p.triggerCondition } : {}),
          ...(p.range ? { range: p.range } : {}),
        },
      } : {}),
    });

    if (p.actionType === 'triggered') {
      const texts = splitTriggerText(p.triggerCondition ?? '', m.name);
      // 0.8.318 (review of 0.8.317 round 2): with the monster's name, the qualifiers of another creature's subject phrase
      // are read ("within 5 squares of the zealot", "an enemy adjacent to the skulker") — without it every one of them
      // failed, so a head lost its trigger (Goblin Beast Marshal) or fell to a plain reading that fired across the map.
      // Passed as the OWNER'S NAME for those phrases only (`parseTriggerText`'s third argument): as `actorName` it would
      // also turn "the cultist is hit" into the cultist's own hit.
      const parsedAll = texts.map(t => {
        // 0.8.353 (O-MOVE-HEADS): "leaves the rotting earth aura" takes the radius of the statblock's aura of that name.
        const read = resolveAuraRadius1106(withOwnMark(withOwnPowers(parseTriggerText(t, undefined, m.name), m, p), m), m.traits ?? []);
        return { text: t, read, parsed: withMoveTiming(read, triggerActionCost(p)) };
      });
      // 0.8.318 (monster heads): the halves of a split head stand or fall together — a half the stat block cannot back
      // (a power name it lacks, a mark it never makes) would leave the other half firing as if it were the whole card.
      const usable = parsedAll.some(x => !x.parsed) ? [] : parsedAll;
      if (usable.length === 0) {
        // Fail loud: a triggered power with an unreadable trigger must not
        // become an always-on power, so it compiles with NO trigger and
        // the whole condition is reported.
        if (!p.triggerCondition) {
          blank({
            field: 'trigger', applied: 'none (the power compiles with NO trigger and never fires)',
            text: p.effect ?? p.hitDamage ?? p.name,
          });
        }
        // 0.8.318 (round 4): read, but an immediate interrupt on a walk has no window yet (`withMoveTiming`) — say so.
        const noWindow = parsedAll.some(x => x.read && !x.parsed);
        note('trigger', !p.triggerCondition ? 'triggered power with no trigger text'
          : noWindow ? `trigger read, but an immediate interrupt has no moment to answer it (the stand-up has no interrupt pass): ${p.triggerCondition}`
          : `trigger not understood: ${p.triggerCondition}`);
        powers.push(build(p.id));
      } else {
        // 0.8.330 (lane pn-wrong-auto-3): a line of two events the split could not take is read for the half the grammar
        // knows — the other half is said, not dropped.
        // 0.8.353: a head read whole with its second event (`also`) has no unread half.
        if (texts.length === 1 && !usable.some(x => x.read?.also?.length)) {
          const unread = unreadTriggerHalves(p.triggerCondition ?? '', m.name);
          if (unread.length) note('trigger', `only part of the trigger is answered; not read: ${unread.join(' / ').replace(/[.]+$/, '')}`);
        }
        // 0.8.351 (O-CONJ-C): a head read for its first part only (readers/moveHeads-1105.ts `unreadPart`).
        for (const x of usable) if (x.read?.unreadPart) note('trigger', `only part of the trigger is answered; not read: ${x.read.unreadPart}`);
        const actionCost = triggerActionCost(p);
        const redirect = /\bchange the attack'?s target\b|\bredirect\b/i.test(`${p.effect ?? ''} ${p.hitEffect ?? ''}`);
        // 0.8.351 (O-CONJ-C): "the teleport fails" (Rust Monster Nightmare's Extradimensional Lock, answered at the
        // teleport's departure) and "the target's movement ends" (Pennel's Cut Off) stop the triggering movement — on a hit
        // when the response is an attack (`interruptEffect: 'stopMovement'`).
        const stopsMove = actionCost === 'immediateInterrupt' && stopsTriggeringMove(`${p.effect ?? ''} ${p.hitEffect ?? ''}`);
        if (stopsMove) dropStopMoveNotes(notes, misses, p.name);
        if (redirect) {
          note('trigger', 'interrupt retargets the triggering attack (interruptEffect: redirect) — the engine does not retarget attacks in Session A');
        }
        // "Akitani makes a melee basic attack" — the response re-uses one
        // of the owner's own powers rather than carrying its own attack.
        const responseText = `${p.effect ?? ''} ${p.hitEffect ?? ''}`;
        // A body that compiled to exactly one plain `usePower` effect is
        // better expressed as `then.usePower`: that path already resolves
        // the sibling power and rolls its attack.
        const body = effect.length > 0 ? effect : hit;
        const lone = !hasAttack && body.length === 1 && body[0].kind === 'usePower'
          && !body[0].times && !body[0].coupDeGrace ? body[0].power : null;
        const fallback = hasAttack || effect.length > 0 || hit.length > 0
          ? null : usePowerFrom(responseText, siblingNames);
        const usePower = lone ?? fallback;
        if (fallback) {
          for (let i = notes.length - 1; i >= 0; i--) {
            if (responseText.includes(notes[i])) {
              const gone = notes.splice(i, 1)[0];
              const at = misses.findIndex(mm => mm.power === p.name && mm.text === gone);
              if (at >= 0) misses.splice(at, 1);
            }
          }
        }
        // 0.8.353 (T-MONSTER-TRIG): an answer to the monster's OWN attack that cannot follow it (readers/ownActHeads-1106.ts).
        const ownAttackRefusal = usable.map(x => ownAttackAnswerRefusal1106(x.parsed!, hasAttack ? { power: true } : usePower ? { usePower } : { effects: effect.length > 0 ? effect : hit })).find(Boolean);
        if (ownAttackRefusal) {
          note('trigger', `trigger read (the monster's own attack), but ${ownAttackRefusal}: ${p.triggerCondition}`);
          powers.push(build(p.id));
        } else usable.forEach((x, i) => {
          const trigger: TriggerDef = {
            when: x.parsed!.when,
            ...(x.parsed!.who ? { who: x.parsed!.who } : {}),
            ...(x.parsed!.filter || triggeredBloodied ? { filter: { ...x.parsed!.filter, ...(triggeredBloodied ? { whileBloodied: true } : {}) } } : {}),
            // 0.8.353 (O-MOVE-HEADS): a head that names two events at once ("enters or leaves", Pennel's Telicanthus half,
            // the Mahin'drazal guard's attack half) answers each, one card, one use.
            ...(x.parsed!.also?.length ? { also: x.parsed!.also.map(h => ({ ...h, ...(triggeredBloodied ? { filter: { ...h.filter, whileBloodied: true } } : {}) })) } : {}),
            then: hasAttack ? { power: build(`${p.id}-atk`) }
              : usePower ? { usePower }
              : { effects: effect.length > 0 ? effect : hit },
            actionCost,
            ...(redirect ? { interruptEffect: 'redirect' as const } : stopsMove ? { interruptEffect: 'stopMovement' as const } : {}),
            label: p.name,
            auto: true,
          };
          powers.push(build(usable.length > 1 ? `${p.id}-t${i + 1}` : p.id, trigger));
        });
      }
    } else {
      powers.push(build(p.id));
    }

    if (notes.length === 0) automated += 1;
  }

  // ── traits ──────────────────────────────────────────────────────────
  for (const t of m.traits ?? []) {
    total += 1;
    const notes: string[] = [];
    const note = (where: MissWhere, text: string): void => {
      notes.push(text);
      misses.push({ power: t.name, where, text });
    };
    if (compileTrait(m, t, passives, modifiers, note)) { /* covered */ }
    if (notes.length === 0) automated += 1;
  }

  for(const text of m.defenseNotes??[])misses.push({power:'Defenses',where:'trait',text});
  for(const scope of m.defenseScopes??[]){
    const key=({AC:'ac',Fortitude:'fort',Reflex:'ref',Will:'will'} as const)[scope.defense];
    const predicate:Predicate=scope.when==='bloodied'?{kind:'self.bloodied'}:scope.when==='opportunity'?{kind:'opportunityAttack'}:{kind:'attackType',any:['ranged']};
    const matches=modifiers.filter(x=>x.applies==='defense'&&(!x.defenses||x.defenses.includes(key))&&!x.vsId&&(
      !x.against&&JSON.stringify(x.predicate)===JSON.stringify(predicate)||x.predicate.kind==='always'&&JSON.stringify(x.against)===JSON.stringify(scope.when==='opportunity'?{opportunity:true}:scope.when==='ranged'?{attackType:['ranged']}:null)));
    if(matches.length){if(matches.reduce((n,x)=>n+x.value,0)!==scope.value)misses.push({power:'Defenses',where:'trait',text:`Printed ${scope.defense} ${scope.when} adjustment conflicts with compiled trait`});continue;}
    if(scope.value)modifiers.push({source:`Printed ${scope.defense} (${scope.when})`,applies:'defense',defenses:[key],value:scope.value,type:'untyped',predicate});
  }

  // Parenthetical attack totals can restate a standing bloodied trait. Count that
  // trait once, rather than adding the printed difference on top of it.
  const standingBloodied=modifiers.filter(x=>x.applies==='attack'&&x.predicate.kind==='self.bloodied'&&!x.against&&!x.vsId).reduce((n,x)=>n+x.value,0);
  for(const source of m.powers??[]){
    if(source.bloodiedAttackBonus==null||source.attackBonus==null)continue;
    const delta=source.bloodiedAttackBonus-source.attackBonus;
    if(standingBloodied===delta)continue;
    if(standingBloodied!==0){misses.push({power:source.name,where:'attack',text:'Printed bloodied attack total conflicts with the compiled bloodied trait bonus'});continue;}
    for(const p of powers.filter(p=>p.id===source.id||p.id.startsWith(source.id+'-'))){
      p.modifiers=[...(p.modifiers??[]),{source:`${source.name} (bloodied attack total)`,applies:'attack',type:'untyped',value:delta,predicate:{kind:'self.bloodied'}}];
      if(p.trigger?.then.power)p.trigger.then.power.modifiers=p.modifiers;
    }
  }

  // "Breath weapon recharges" names a sibling power in prose; resolve it
  // to that power's real name so the engine can find it by name.
  resolveRechargeNames(powers, passives, (m.powers ?? []).map(p => p.name));
  // 0.8.353 (T-STACK, a user's Bat Swarm): the swarm's printed defences — "Resist half damage against melee and ranged
  // attacks; Vulnerable 10 against area and close attacks" — leave the typed lists (no damage TYPE ever matched them) for
  // swarm flags, and a swarm read from its card no longer takes the engine's tier values on top (swarmRules1106).
  {
    const sw = swarmDefenseFeatures(passives.resist, passives.vulnerable);
    if (sw.features.length) { passives.resist = sw.resist; passives.vulnerable = sw.vulnerable; passives.features.push(...sw.features); }
    if (passives.traits.includes('swarm') && !passives.features.includes(SWARM_PRINTED)) passives.features.push(SWARM_PRINTED);
  }
  applyLiftedUses(powers, liftedTraits.uses);
  applyLiftedUses(powers, liftedVariable.uses);

  const speeds = speedsFrom(m.speedModifiers ?? []);
  // 0.8.348 (F-ALT): RC p.309 (Clumsy) — "While a creature is clumsy, it takes a −4 penalty to attack rolls and all
  // defenses", here while it flies (`self.flying`: up in the air or moving by flight).
  if (speeds.clumsyFly) {
    modifiers.push({ source: 'Clumsy while flying', applies: 'attack', type: 'untyped', value: -4, predicate: { kind: 'self.flying' } });
    modifiers.push({ source: 'Clumsy while flying', applies: 'defense', type: 'untyped', value: -4, predicate: { kind: 'self.flying' } });
  }
  const setup: CompiledMonster['setup'] = {
    level: m.level,
    role: m.role ?? null,
    groupRole: (m.groupRole ?? 'standard') as GroupRole,
    size: (m.size ?? 'medium') as CreatureSize,
    maxHp: m.hp,
    speed: m.speed ?? 6,
    ...(Object.keys(speeds).length > 0 ? { speeds } : {}),
    abilities: {
      str: m.abilities?.str ?? 10, con: m.abilities?.con ?? 10, dex: m.abilities?.dex ?? 10,
      int: m.abilities?.int ?? 10, wis: m.abilities?.wis ?? 10, cha: m.abilities?.cha ?? 10,
    },
    defenses: { ac: m.ac, fort: m.fortitude, ref: m.reflex, will: m.will },
    saveBonus: m.savingThrows ?? 0,
    initiativeBonus: m.initiative ?? Math.floor(m.level / 2),
    perception: m.perception ?? Math.floor(m.level / 2),
    actionPoints: m.actionPoints ?? 0,
    xp: m.xp ?? 0,
    creatureType: [m.origin, m.type, ...(m.keywords ?? [])].filter(Boolean).map(s => String(s).toLowerCase()),
    // Nothing starts expended: "recharges when first bloodied" powers are
    // usable from round 1 (RAW), and guessing would silently disarm a
    // monster's best attack.
    expendedPowerIds: [],
  };

  // 0.8.353 (O-MOVE-HEADS): a power's "the target provokes opportunity attacks when it shifts (save ends)" (Dragotha's Curse),
  // "… from an ally of Ghesh's choice" (Viper's Strike), "… from adjacent blackstar prowlers" (Blackstar Charge).
  for (const def of powers) {
    if (!def.notAutomated?.length) continue;
    const mp = (m.powers ?? []).find(x => def.id === x.id || def.id.startsWith(`${x.id}-`));
    if (!mp) continue;
    const notes = [...def.notAutomated];
    refineProvokesWhen1106(def, notes, { hitLine: `${mp.hitDamage ?? ''} ${mp.hitEffect ?? ''}`.trim(), effectLine: mp.effect ?? null, missLine: mp.missEffect ?? null }, m.name);
    for (let i = misses.length - 1; i >= 0; i--) if (misses[i].power === mp.name && !notes.includes(misses[i].text) && /provokes? (?:an )?opportunity attacks?/i.test(misses[i].text)) misses.splice(i, 1);
  }

  return {
    powers,
    passives,
    modifiers,
    setup,
    coverage: { score: total === 0 ? 1 : automated / total, total, automated, misses, blanks },
  };
}

/** Walk every compiled effect and point `rechargeOther` at the sibling
 *  power the statblock names in prose ("Breath weapon recharges"). */
function resolveRechargeNames(powers: PowerDef[], passives: Passives, names: string[]): void {
  const byLower = new Map(names.map(n => [n.toLowerCase(), n]));
  const fixEffects = (effects: Effect[] | undefined): void => {
    for (const e of effects ?? []) {
      if (e.kind === 'rechargeOther') {
        const hit = byLower.get(e.powerName.toLowerCase())
          ?? names.find(n => n.toLowerCase() === e.powerName.toLowerCase().replace(/\s+/g, ' '));
        if (hit) e.powerName = hit;
      } else if (e.kind === 'ongoing') fixEffects(e.aftereffect);
      else if (e.kind === 'zone') {
        fixEffects(e.effects.onEnter); fixEffects(e.effects.onStartTurn); fixEffects(e.effects.onEndTurn);
      } else if (e.kind === 'secondaryAttack') fixPower(e.power);
    }
  };
  const fixPower = (p: PowerDef): void => {
    fixEffects(p.hit); fixEffects(p.miss); fixEffects(p.effect); fixEffects(p.bothHit);
    if (p.secondary) fixPower(p.secondary);
    if (p.trigger) { fixEffects(p.trigger.then.effects); if (p.trigger.then.power) fixPower(p.trigger.then.power); }
  };
  for (const p of powers) fixPower(p);
  for (const t of passives.triggers) {
    fixEffects(t.then.effects);
    if (t.then.power) fixPower(t.then.power);
  }
}

/** Aura/zone prose the shared zone grammar wants in its canonical form:
 *  "Enemies in the aura TAKE A -2 penalty to MELEE AND RANGED attack
 *  rolls" is the same rule as "takes a -2 penalty to attack rolls". */
export function normaliseZoneText(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/\b(?:takes?|has|have|suffers?)\s+an?\s*([+-]?\d+)\s+penalty to (?:melee and ranged |melee |ranged |all )?attack rolls/gi,
      'takes a $1 penalty to attack rolls')
    .replace(/\bsuffers?\s+an?\s*([+-]?\d+)\s+penalty to/gi, 'takes a $1 penalty to')
    // "…against creatures other than a fell taint" is the Defender-Aura
    // exemption; `unlessTargets` carries it (set by the caller).
    .replace(/\s+against (?:creatures|enemies|targets) other than [^.;]{2,40}/gi, '');
}

/**
 * 0.8.367 (lane S): a summoning card's sentence about the creature it makes — "The relentless harrier's attacks deal 1d6
 * extra damage to any creature granting combat advantage to it." — read by the monster trait grammar, the way the same
 * sentence on a statblock is. Returns what it adds to the creature, and `ok` only when the whole sentence was read (no
 * note); a sentence half read is the caller's to report.
 */
export function summonTraitFrom(creatureName: string, sentence: string): { passives: Passives; modifiers: Modifier[]; ok: boolean } {
  const passives: Passives = { auras: [], resist: [], vulnerable: [], immune: [], traits: [], triggers: [], features: [] };
  const modifiers: Modifier[] = [];
  let noted = false;
  const m = { name: creatureName, hp: 0, powers: [] } as unknown as Monster;
  const covered = compileTrait(m, { name: creatureName, description: sentence } as MonsterTrait, passives, modifiers, () => { noted = true; });
  return { passives, modifiers, ok: covered && !noted };
}

/** Fold one statblock trait into `Passives`. Returns true when at least
 *  one piece of it was expressed. */
function compileTrait(
  m: Monster, t: MonsterTrait, passives: Passives, modifiers: Modifier[],
  note: (where: MissWhere, text: string) => void,
): boolean {
  const desc = (t.description ?? '').trim();
  const both = `${t.name} ${desc}`;
  let covered = false;

  // 0.8.353 (O-MOVE-HEADS): Fanatical Aura, Swarming Wretches — an enemy's shift or stand-up that provokes.
  {
    const pt = provokeTrait1106(t.name, desc);
    if (pt) { (passives.provokeTraits ??= []).push(pt); return true; }
  }

  // ── Session E trait shapes ────────────────────────────────────────────

  // "Enemies can't gain combat advantage by flanking the beholder."
  if (/\b(?:can'?t|cannot|can not)\s+(?:gain combat advantage by flanking|be flanked)\b/i.test(both)
    || /\bimmune to flanking\b/i.test(both)) {
    if (!passives.traits.includes('immuneToFlanking')) passives.traits.push('immuneToFlanking');
    return true;
  }

  // The Swarm trait: half damage from melee/ranged, vulnerable 5 to close
  // and area, shares squares, difficult terrain to enter. The engine reads
  // all of that off `traits: ['swarm']`, so the paragraph is fully covered.
  if (/\bcan occupy the same space as another creature\b/i.test(desc)) {
    if (!passives.traits.includes('swarm')) passives.traits.push('swarm');
    return true;
  }

  // Pack tactics: "gains combat advantage against a target that is adjacent
  // to two or more of the gnawer's allies" / "deals 5 extra damage to any
  // enemy adjacent to two or more of its allies".
  {
    const pack = /\b(?:adjacent to|has)\s+(two|three|2|3)\s+or more of\b/i.exec(desc);
    if (pack) {
      const min = countOf(pack[1]);
      const predicate: Predicate = { kind: 'alliesAdjacentToTarget', min };
      const flat = /\b(?:deals?|deal)\s+(?:an?\s+extra\s+)?(\d+)\s+extra damage|\bdeals? an extra (\d+) damage\b/i.exec(desc);
      const dice = /\b(?:deals?|deal)\s+(?:an?\s+extra\s+)?(\d+d\d+)\s+extra damage|\bdeals? an extra (\d+d\d+)\b/i.exec(desc);
      if (/combat advantage/i.test(desc)) {
        // Combat advantage is +2 to attack rolls (RC p.217).
        modifiers.push({ source: t.name, applies: 'attack', type: 'untyped', value: 2, predicate });
        return true;
      }
      if (flat) {
        modifiers.push({
          source: t.name, applies: 'damage', type: 'untyped',
          value: parseInt(flat[1] ?? flat[2], 10), predicate,
        });
        return true;
      }
      if (dice) {
        // `Modifier.value` is a flat number — a die is not expressible
        // (Session E vocabulary request: Modifier.diceValue).
        note('trait', `${desc} [Modifier.value is flat: +${dice[1] ?? dice[2]} extra damage dice cannot be expressed]`);
        return false;
      }
    }
  }

  // "Combat Advantage: the strangler deals 1d6 extra damage against any
  // creature granting combat advantage to it." Extra damage on a hit with
  // combat advantage is the Sneak Attack shape: a `hit` trigger carrying
  // `extraDamage`, which takes dice as well as a flat number (a `Modifier`
  // could only carry the flat form).
  {
    const extra = /\bdeals?\s+(?:an\s+extra\s+)?(\d+d\d+|\d+)\s+extra\s+damage\b/i.exec(both)
      ?? /\bdeals?\s+an\s+extra\s+(\d+d\d+|\d+)\s+damage\b/i.exec(both);
    if (extra && /\bcombat advantage\b/i.test(both) && !/\btwo or more\b/i.test(both)) {
      const amt = extra[1].toLowerCase();
      passives.triggers.push({
        when: 'hit', who: 'self', filter: { requiresCA: true },
        then: { extraDamage: /d/.test(amt) ? { dice: amt } : { flat: parseInt(amt, 10) } },
        actionCost: 'none', auto: true, label: t.name, feature: 'combatAdvantage',
      });
      return true;
    }
  }

  // Complete ordinary extra-dice traits use the runtime's existing dice
  // modifiers. Keep multi-clause, shared-ally and unknown scopes as notes.
  {
    const diceTrait=/^(.{1,80}?)\s+deals?\s+(\d+d\d+)\s+extra damage(?:\s+(?:with|on)\s+(?:its\s+)?(melee|ranged|melee and ranged) attacks)?\s+against\s+(?:an?\s+|any\s+)?(?:(bloodied|prone|dazed|stunned|slowed|immobilized|restrained|surprised|helpless|unconscious)\s+(?:targets?|creatures?|enemies|enemy)|(?:enemy|target|creature) it is (flanking))\.?$/i.exec(desc);
    if(diceTrait && !/\b(?:and|allies|ally|target|enemy|creature)\b/i.test(diceTrait[1]) && !/\b(?:melee|ranged|weapon|implement|close|area)\b/i.test(diceTrait[1])){
      const gate:Predicate=diceTrait[5]?{kind:'flanking'}:diceTrait[4].toLowerCase()==='bloodied'?{kind:'target.isBloodied'}:{kind:'target.has',condition:diceTrait[4].toLowerCase() as ConditionKind};
      const scope=diceTrait[3]?.toLowerCase();
      modifiers.push({source:t.name,applies:'damage',type:'untyped',value:0,dice:diceTrait[2].toLowerCase(),predicate:scope?{kind:'and',all:[gate,{kind:'attackType',any:scope==='melee and ranged'?['melee','ranged']:[scope as AttackKind]}]}:gate});
      return true;
    }
  }

  // A standing conditional bonus is a `Modifier`, not an effect:
  //   "Battle Frenzy: while the duergar is bloodied, it gains a +2 bonus to
  //    attack rolls and deals 3 extra damage with its attacks."
  //   "Flanker: the grick gains a +2 bonus to attack rolls against an enemy
  //    it is flanking."
  // The condition comes from the while/against/when/if clause; a clause
  // the predicate grammar cannot read leaves the trait unautomated.
  {
    const clause = /\b(?:while|against|when|if)\s+([^.,;]{3,60})/i.exec(desc);
    const predicate = clause ? predicateFromPhrase(clause[1]) : null;
    const atk = /\bgains? an?\s*\+(\d+)\s*(?:[a-z]+\s+)?bonus to attack rolls\b/i.exec(desc);
    const dmgFlat = /\bdeals?\s+(\d+)\s+extra damage\b/i.exec(desc);
    const dmgDice = /\bdeals?\s+(\d+d\d+)\s+extra damage\b/i.exec(desc);
    const defs = /\bgains? an?\s*\+(\d+)\s*(?:[a-z]+\s+)?bonus to ((?:all )?defenses?|AC(?:\s+and\s+(?:Reflex|Fortitude|Will))?|Fortitude|Reflex|Will)\b/i.exec(desc);
    if (predicate && (atk || dmgFlat || defs || dmgDice)) {
      if (atk) modifiers.push({ source: t.name, applies: 'attack', type: 'untyped', value: parseInt(atk[1], 10), predicate });
      if (dmgFlat) modifiers.push({ source: t.name, applies: 'damage', type: 'untyped', value: parseInt(dmgFlat[1], 10), predicate });
      if (defs) {
        const rawDef = defs[2].toLowerCase();
        modifiers.push({
          source: t.name, applies: 'defense', type: 'untyped', value: parseInt(defs[1], 10), predicate,
          defenses: /defense/.test(rawDef)
            ? ['ac', 'fort', 'ref', 'will']
            : (rawDef.match(/ac|fortitude|reflex|will/g) ?? []).map(x =>
              (x === 'ac' ? 'ac' : x === 'fortitude' ? 'fort' : x === 'reflex' ? 'ref' : 'will') as DefenseKey),
        });
      }
      if (dmgDice && !dmgFlat) {
        // `Modifier.value` is a flat number (Session E vocabulary request:
        // extra damage DICE on a modifier).
        note('trait', `${desc} [+${dmgDice[1]} extra damage cannot ride a Modifier (flat values only)]`);
        return atk != null || defs != null;
      }
      return true;
    }
  }

  // "Aquatic: … In aquatic combat, it gains a +2 bonus to attack rolls
  // against nonaquatic creatures." The keyed trait alone hides the number.
  {
    const aq = /\bin aquatic combat[^.]{0,40}\+(\d+)\s+bonus to attack rolls against nonaquatic\b/i.exec(desc);
    if (aq) {
      if (!passives.traits.includes('aquatic')) passives.traits.push('aquatic');
      modifiers.push({
        source: t.name, applies: 'attack', type: 'untyped', value: parseInt(aq[1], 10),
        predicate: {
          kind: 'and',
          all: [
            { kind: 'manual', label: 'aquatic combat' },
            { kind: 'not', p: { kind: 'target.creatureType', any: ['aquatic'] } },
          ],
        },
      });
      return true;
    }
  }

  // MM3 writes the regeneration amount in a complete start-of-turn sentence.
  if(/^regeneration$/i.test(t.name)){
    const modern=/^(.{1,70}?) regains (\d+) hit points whenever (?:it|he|she) starts (?:its|his|her) turn and has at least 1 hit point\.(?: When (.{1,70}?) takes ([a-z]+(?: or [a-z]+)*) damage, (?:its|his|her) regeneration (?:does not|doesn't) function on (?:its|his|her) next turn\.)?$/i.exec(desc);
    const self=(v:string)=>{const ref=v.toLowerCase().replace(/^the /,'');return ['it','he','she'].includes(ref)||(` ${m.name.toLowerCase()} `).includes(` ${ref} `);};
    if(modern&&self(modern[1])&&(!modern[3]||self(modern[3]))){
      const unless=modern[4]?.toLowerCase().split(' or ')??[];
      if(unless.every(x=>DAMAGE_TYPES.has(x))){passives.regeneration={amount:Number(modern[2]),...(unless.length?{unlessDamageType:unless}:{})};return true;}
    }
  }

  // Regeneration 10 (while bloodied; if the dragon takes fire damage,
  // regeneration doesn't function until the end of its next turn).
  const regen = /\bRegeneration\s+(\d+)/i.exec(both);
  if (regen) {
    const unless = [...both.matchAll(/\bit takes\s+([a-z]+)\s+damage/gi)]
      .map(x => x[1].toLowerCase())
      .filter(x => DAMAGE_TYPES.has(x));
    passives.regeneration = {
      amount: parseInt(regen[1], 10),
      ...(/\bwhile (?:it is )?bloodied\b/i.test(both) ? { whileBloodiedOnly: true } : {}),
      ...(unless.length > 0 ? { unlessDamageType: unless } : {}),
    };
    covered = true;
  }

  // "Aura of Illusion … aura 5; allies in the aura gain concealment"
  const aura = /\baura\s+(\d+)\b/i.exec(both);
  if (aura) {
    // 0.8.330 (the target-riders lane's monster find): an aura sentence LED BY AN EVENT the aura has no event for — an
    // attack, a hit or a miss, a kill — "When an enemy adjacent to Brandel misses him or one of his allies with an attack,
    // it takes 4 damage and Brandel is dazed" (Flailing Defense), "When any enemy within the aura makes an attack that does
    // not include the dragon as a target, that enemy falls prone and takes 15 damage" (Quaking Earth, four earthquake
    // dragons), "whenever Arstyvrax reduces an enemy in the aura to 0 or fewer hit points, each other enemy in the aura takes
    // 10 psychic damage" (Death Pall). The zone grammar read the body as start-of-turn damage to every enemy in the aura,
    // silently. Such a sentence is reported and left out of the aura; entering, starting or ending a turn in it, which
    // the aura does answer, is read as before.
    const auraBody = desc.replace(/^[^;]*aura\s+\d+\s*[;:.]?\s*/i, '');
    const AURA_EVENT_LED = /^(?:when|whenever|each time|every time|if)\b[^,]*?\b(?:hits?(?! points)|miss(?:es)?|attacks?|makes? an? (?:[a-z]+ )*?attack|reduces?|damages|drops?)\b/i;
    const auraSentences = auraBody.split(SPLIT_AFTER_DOT_BANG_QUERY_SEMI);
    const eventLed = auraSentences.filter(x => AURA_EVENT_LED.test(x.trim()));
    for (const x of eventLed) note('aura', x.trim().replace(/[.;]+$/, ''));
    const z = parseZoneText(normaliseZoneText(eventLed.length ? auraSentences.filter(x => !eventLed.includes(x)).join(' ') : auraBody));
    if (/against (?:creatures|enemies|targets) other than/i.test(desc)) z.effects.unlessTargets = 'auraOwner';
    for (const x of z.notAutomated) note('aura', x);
    const auraDef: AuraDef = {
      id: `aura-${t.id}`, label: t.name, radius: parseInt(aura[1], 10), effects: z.effects,
      ...(desc ? { text: desc } : {}),
    };
    passives.auras.push(auraDef);
    covered = true;
  }

  // Keyword traits the rules engine already knows ("Insubstantial").
  let keyed = false;
  for (const { key, re } of TRAIT_KEYS) {
    if (re.test(t.name) && !passives.traits.includes(key)) { passives.traits.push(key); keyed = true; covered = true; }
  }

  // "Whenever the dragon takes damage while it is bloodied, each creature
  // adjacent to it takes 5 acid damage." — a trait-shaped trigger.
  // Two trait sentence shapes carry a trigger + a body:
  //   "Whenever the dragon takes damage while bloodied, each creature …"
  //   "Any creature that ends its turn adjacent to the nothic takes …"
  const shaped = /^(?:whenever|when|while|at the (?:start|end) of)\b\s*([^,]+),\s*([\s\S]+)$/i.exec(desc)
    ?? (([noun, when, body]) => (noun ? [desc, `${noun} that ${when}`, `the target ${body}`] as unknown as RegExpExecArray : null))(
      (/^(?:any|each|every)\s+(creature|enemy|ally)\s+that\s+(.+?)\s+((?:takes|is|becomes|gains|grants)\b[\s\S]+)$/i
        .exec(desc) ?? [null, '', '', '']).slice(1) as [string, string, string]);
  if (!regen && !aura && shaped) {
    // A counted group beside the turn-taker is not adjacency to the trait
    // owner. TriggerDef has no counted-neighbour filter, so accepting only
    // the "starts its turn" prefix would turn a local pack trait into a
    // global effect (Crawling Claw: adjacent to at least three claws).
    const countedAdjacentGroup = /\badjacent to\s+(?:at least\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)(?:\s+or\s+more)?\s+(?!squares?\b)\S+/i.test(shaped[1]);
    if (countedAdjacentGroup) {
      note('trait', desc || t.name);
      return false;
    }
    // 0.8.330 (lane pn-wrong-auto-3): another creature's event about the owner — "an enemy ADJACENT TO THE GUARDIAN misses
    // it" — is read with the owner's name for the qualifiers (`parseTriggerText`'s ownerName, as the power heads are): read
    // as the actor, the guardian's adjacency was dropped and any enemy's miss anywhere answered. The same event, read so.
    const asActor = parseTriggerText(shaped[1], m.name);
    const asOwner = asActor && asActor.who && asActor.who !== 'self' ? parseTriggerText(shaped[1], undefined, m.name) : null;
    const parsed = asOwner && asOwner.when === asActor!.when && asOwner.who === asActor!.who ? asOwner : asActor;
    // 0.8.353 (T-MONSTER-TRIG): after a head that is the monster's own attack ("When the iron defender makes an opportunity
    // attack, IT shifts 1 square …"), the body's leading pronoun is the monster — it had read as the target.
    const ownHead = isOwnAttackHead1106(parsed);
    const bodyText = ownHead ? shaped[2].replace(/^(?:it|he|she)\b/i, m.name) : shaped[2];
    const pre = monsterPrePass(bodyText, {
      actorName: m.name, keywords: t.keywords ?? [], who: 'trait',
      siblings: (m.powers ?? []).map(x => x.name), maxHp: m.hp, label: t.name,
    });
    const tail = parseEffectText(pre.rest, { actorName: m.name, keywords: t.keywords ?? [], who: 'trait' });
    // 0.8.353 (T-MONSTER-TRIG): an answer to the monster's OWN attack — what it cannot do before the attack is dropped and
    // said, and an answer that cannot follow the attack at all is refused (readers/ownActHeads-1106.ts).
    const own = ownAttackBody1106(parsed, [...pre.effects, ...tail.effects]);
    const body = { effects: own.effects, notAutomated: [...pre.notes, ...tail.notAutomated] };
    if (own.dropped.length) body.notAutomated.push(`${t.name}: the part made BEFORE the attack (${own.dropped.map(e => e.kind).join(', ')}) — the answer comes after the attack`);
    const ownAttackRefusal = parsed ? ownAttackAnswerRefusal1106(parsed, { effects: body.effects }) : null;
    if (ownAttackRefusal) {
      note('trait', `${desc} (trigger read — the monster's own attack — but ${ownAttackRefusal})`);
      return false;
    }
    if (parsed && body.effects.length > 0) {
      passives.triggers.push({
        when: parsed.when,
        ...(parsed.who ? { who: parsed.who } : {}),
        ...(parsed.filter ? { filter: parsed.filter } : {}),
        then: { effects: body.effects },
        actionCost: 'none',
        auto: true,
        label: t.name,
      });
      covered = true;
      for (const x of body.notAutomated) note('trait', x);
    } else {
      note('trait', desc || t.name);
    }
    return covered;
  }

  if (!covered) { note('trait', desc || t.name); return false; }
  // A recognised trait key still hides real numbers ("+2 bonus to attack
  // rolls against nonaquatic creatures") — surface them rather than
  // pretending the whole trait is automated.
  if (keyed && !regen && !aura && /[+-]\d|\bDC\s*\d+/.test(desc)) note('trait', desc);
  return covered;
}

/** compileMonster + the placement fields → a ready `MonsterSetup`. */
export function monsterSetupFrom(
  m: Monster,
  base: {
    id: CombatantId; name?: string; pos: Position; controller?: Controller; side?: Side;
    roomId?: string | null; alerted?: boolean; hidden?: boolean;
  },
): MonsterSetup {
  const compiled = compileMonster(m);
  return {
    kind: 'monster',
    id: base.id,
    name: base.name ?? m.name,
    side: base.side ?? 'enemy',
    controller: base.controller ?? 'brain',
    pos: base.pos,
    ...(base.roomId !== undefined ? { roomId: base.roomId } : {}),
    ...(base.alerted !== undefined ? { alerted: base.alerted } : {}),
    ...(base.hidden !== undefined ? { hidden: base.hidden } : {}),
    ...compiled.setup,
    stealth: m.skills?.Stealth,
    skills: m.skills ?? {},
    powers: compiled.powers,
    passives: compiled.passives,
    ...(compiled.modifiers.length ? { modifiers: compiled.modifiers } : {}),
  };
}
