/**
 * THE TABLE'S ONE READER OF WHAT A POWER'S LINE LEAVES ON A CREATURE (0.8.365, lane R — EWw0opTa: "Many,
 * *many* attack powers include some sort of 'rider' effect, something that stays on the target for a turn or so … the
 * attack itself does not attach this as a condition like it should").
 *
 * Two entry points, one grammar:
 *   - `readLineEffects(text, { line, abilities, level })` — every sentence of a Hit / Miss / Effect / Aftereffect /
 *     Sustain line that leaves something on a creature, as `LineEffect`s: on whom (the target, the user, the allies it
 *     names), how long (save ends, the start / end of the user's next turn, the encounter, or an event the table cannot
 *     watch — "until you …" — which lasts the encounter and says its words), and what it carries:
 *       · numbers the table counts (`bonuses` attack / damage / save / speed / all / ac / fortitude / reflex / will;
 *         `resist` by type, vulnerability negative; `ongoing`; `regeneration`) — read here, from the user's sheet;
 *       · conditions by the table's ids (dazed, slowed, marked, grantingAdvantage, noOpportunityAttacks, …) — read by the
 *         delve engine's own grammar (shared `parseEffectText`), so the table and the delve read one set of sentence kinds;
 *       · `nextAttack` — "the next attack against the target (from one of your allies) …" / "the next ally who hits it …":
 *         extra damage, an attack bonus, temporary hit points for the attacker, carried on the target and spent by that
 *         attack (VttPage `nextAttackRiders` / `spendNextAttack`).
 *     A sentence with nothing the table can count is still a `LineEffect` (`counted: false`): laid on the token as a named
 *     note with its words, clock and source, so the table shows it and it expires on time. Only a sentence whose creature
 *     the table cannot find (or whose clock it cannot keep — "until the end of your turn") is `unseen`.
 *     A target-side sentence the Hit-line pipeline already lays (shared `parseHitEffects`: conditions, ongoing damage, a
 *     defense penalty, "the next ally who hits it regains …") is marked `byHitPipeline` and its parts are not repeated.
 *   - `readRiderEffect(text, abilities)` — the runepriest's rune line and a feature's moment (0.8.363), one effect.
 *
 * Lane K builds on `readLineEffects`. The scoreboard is scripts/line-effects-scoreboard.mjs.
 *
 * 0.8.363 (hjjxujOo — "Runepriest powers generally have a choice between two riders that apply conditions to
 * various entities. Could these be added to VTT automation so people don't have to manually add attack bonuses, AC
 * bonuses, etc?"). 40 runic cards print a Rune of Destruction line and 40 a Rune of Protection line (local compendium,
 * 2026-12-05); most say who gains what until the end of the runepriest's next turn:
 *
 *   "You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn."  (Rune of Mending)
 *   "The target takes a -2 penalty to attack rolls until the end of your next turn."                 (Executioner's Call)
 *   "Until the end of your next turn, each ally you can see gains a power bonus to all defenses equal to your Wisdom
 *    modifier."                                                                                       (Word of Divine Battle)
 *
 * This reads such a line into the creatures it lands on, its clock and the numbers the table can count: defenses
 * (`bonuses.all/ac/fortitude/reflex/will` — every attack's defense reads them, VttPage getTokenDefense), the effect
 * holder's own attack rolls (`bonuses.attack` — the attack roll's modifiers read it, on a hero's and a monster's roll),
 * and a resistance or vulnerability (`resist`: { all: 5 } / { all: -2 } — the damage pipeline reads it, useTokenEffects
 * applyDamage). A number that holds only sometimes ("against the target", "while adjacent to you", "against your allies
 * who aren't adjacent to it", "equal to the number of …") is not counted: it rides the effect's note and the log, as
 * does anything else the line says (a slide, a saving throw penalty). A line with no clock ("You slide the target 2
 * squares") is the use's own moment and is only said.
 */

import { parseEffectText } from '@heroic4e/shared/combat/effectText.js';
import { parseHitEffects } from '@heroic4e/shared/rules/hitEffects.js';

export type RiderRecipients = 'target' | 'self' | 'allies' | 'selfAndAllies';

export interface RiderEffect {
  who: RiderRecipients;
  duration: 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'encounter';
  /** Numbers the effect carries: { all: 1 }, { ac: -2 } (getTokenDefense reads `all` and each defense); { attack: -2 }
   *  (the holder's attack rolls). */
  bonuses?: Record<string, number>;
  /** 0.8.363 (T2 item 6): resistances (positive) and vulnerabilities (negative) by damage type or 'all'. */
  resist?: Record<string, number>;
  /** The line as printed (the effect's note). */
  text: string;
}

const ABILITY = /\byour (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\b/i;
const SHORT: Record<string, string> = { strength: 'Str', constitution: 'Con', dexterity: 'Dex', intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha' };

function amountOf(raw: string | undefined, rest: string, abilities?: Record<string, number> | null): number | null {
  if (raw) return parseInt(raw.replace(/[−–]/g, '-'), 10);
  const m = ABILITY.exec(rest);
  if (!m || !abilities) return null;
  const name = m[1].toLowerCase();
  const short = SHORT[name];
  const score = abilities[name.charAt(0).toUpperCase() + name.slice(1)] ?? abilities[short] ?? abilities[short.toLowerCase()];
  if (typeof score !== 'number') return null;
  // "equal to twice your Constitution modifier", "one-half your level + your Constitution modifier": not this sum.
  if (/\b(?:twice|three times|one-half|half)\b|\byour level\b/i.test(rest.slice(0, m.index))) return null;
  // "equal to 3 + your Wisdom modifier", "equal to 10 + your Wisdom modifier": the printed number and the modifier.
  const plus = /\bequal to (\d+)\s*\+\s*your \w+ modifier\b/i.exec(rest);
  return Math.floor((score - 10) / 2) + (plus ? parseInt(plus[1], 10) : 0);
}

/** Who the clause that holds a number is about, from its own subject ("…, and it takes a -2 penalty" — the target, even
 *  when the line's first subject was "You"); null when the clause does not say (the line's recipients stand). */
function clauseSubject(before: string): RiderRecipients | null {
  const seg = (before.split(/,\s*|;\s*|\.\s+/).pop() ?? '').trim().replace(/^(?:and|then|also)\s+/i, '');
  if (/^(?:it|the target|each target|that target|the enemy|each enemy|that enemy|enemies|creatures|the creature|each creature)\b/i.test(seg)) return 'target';
  if (/^you and\b|^(?:each|every|your|all|the|those) all(?:y|ies)\b|^allies\b/i.test(seg)) return 'allies';
  if (/^you\b/i.test(seg)) return 'self';
  return null;
}
function subjectFits(who: RiderRecipients, subject: RiderRecipients | null): boolean {
  if (!subject) return true;
  if (subject === 'target') return who === 'target';
  if (subject === 'self') return who === 'self' || who === 'selfAndAllies';
  return who === 'allies' || who === 'selfAndAllies';
}

/** What follows a number up to the next clause: "against the target", "while adjacent to you" — a number that holds
 *  only sometimes. "equal to your Wisdom modifier" alone is an amount, not a condition; "+ the number of …" is not. */
const ONLY_SOMETIMES = /^\s*(?:(?:and|,)\s+(?:damage rolls|saving throws|its next saving throw|all defenses|AC|Fortitude|Reflex|Will|speed)(?:,?\s+(?:and\s+)?(?:damage rolls|saving throws|all defenses))*\s*)?(?:against|while|made|with|using|on attacks|for|when|whenever|if|as long as|equal to (?:the|its|his|her|their) number|equal to your \w+ modifier\s*\+)/i;
const CLAUSE_END = /\s*(?:until the (?:end|start) of|,(?!\s*(?:damage|and damage|saving))|;|$)/i;

function clauseAfter(rest: string): string {
  const m = CLAUSE_END.exec(rest);
  return m ? rest.slice(0, m.index) : rest;
}
/** A number that holds only sometimes: narrowed right after it, or anywhere in its clause ("equal to your Constitution
 *  modifier while adjacent to your spirit companion"). */
function onlySometimes(rest: string): boolean {
  const clause = clauseAfter(rest);
  return ONLY_SOMETIMES.test(clause) || /\b(?:while|against|whenever|as long as|when it|if it)\b/i.test(clause);
}

/** 0.8.365: the holder's other rolls and numbers — "(N) (power) bonus|penalty to damage rolls / saving throws / speed".
 *  "its next saving throw" is one roll, not a standing number: not read. */
const OTHER_NUMBERS: ReadonlyArray<[string, RegExp]> = [
  ['damage', /(?:([+\-−–]?\d+)\s+)?(?:power |untyped |item )?(bonus|penalty) to (?:its |their |your |his or her )?damage rolls\b([^.]*)/i],
  ['save', /(?:([+\-−–]?\d+)\s+)?(?:power |untyped |item )?(bonus|penalty) to (?:its |their |your |his or her )?saving throws\b([^.]*)/i],
  ['speed', /(?:([+\-−–]?\d+)\s+)?(?:power |untyped |item )?(bonus|penalty) to (?:its |their |your |his or her )?speed\b([^.]*)/i],
];

const DAMAGE_TYPES = 'acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder';
const RESIST_RE = new RegExp(`\\b(resist(?:ance)?|vulnerable|vulnerability)\\s+(?:(\\d+)\\s+)?(?:to\\s+)?(all damage|all|${DAMAGE_TYPES})\\b(?:\\s+damage)?([^.;]*)`, 'gi');

/** The timed effect a rider line lays, or null when it has no clock (or names no one the table can find). */
export function readRiderEffect(text: string | null | undefined, abilities?: Record<string, number> | null): RiderEffect | null {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!line) return null;
  const duration: RiderEffect['duration'] | null = /\buntil the end of your next turn\b/i.test(line) ? 'untilEndOfNextTurn'
    : /\buntil the start of your next turn\b/i.test(line) ? 'untilStartOfNextTurn'
    : /\buntil the end of the encounter\b/i.test(line) ? 'encounter' : null;
  if (!duration) return null;
  // The sentence that carries the clock ("Add your Wisdom modifier to the damage roll. The target grants combat
  // advantage until the end of your next turn." — the second), and its subject after a leading clock ("Until the end of
  // your next turn, each ally …").
  const sentences = line.replace(/\.\s+/g, '.\u0000').split('\u0000'); // no lookbehind (Safari 16.0-16.3)
  let at = sentences.findIndex(s => /\buntil the (?:end|start) of (?:your next turn|the encounter)\b/i.test(s));
  // "Each ally within 5 squares of you gains a +2 power bonus to AC … The bonus lasts until the end of your next turn."
  if (at > 0 && /^the (?:bonus|penalty|bonuses|penalties|effect) lasts\b/i.test(sentences[at])) at -= 1;
  const sentence = at >= 0 ? sentences[at] : line;
  const body = sentence.replace(/^until the (?:end|start) of (?:your next turn|the encounter),?\s*/i, '');
  let who: RiderRecipients | null = /^you and (?:each|every|all|any|your) all(?:y|ies)\b/i.test(body) ? 'selfAndAllies'
    : /^(?:each|every|all|any|one|your|an|the|those) all(?:y|ies)\b|^allies\b/i.test(body) ? 'allies'
    : /^(?:the|each|that) (?:target|enemy|creature)\b/i.test(body) ? 'target'
    : /^you\b/i.test(body) ? 'self' : null;
  // "Until the end of your next turn, whenever the target shifts, …", "… when any of your allies hit the target, …": a
  // reminder about the target, carried on the target.
  if (!who && /^(?:whenever|when|while|the first time|if)\b/i.test(body) && /\bthe target\b/i.test(body)) who = 'target';
  // "Choose up to two allies … Until the end of your next turn, those allies take half damage": the allies picked.
  if (!who && /^(?:those|these|either) all(?:y|ies)\b/i.test(body)) who = 'allies';
  if (!who) return null;
  const out: RiderEffect = { who, duration, text: line };
  const n = sentenceNumbers(body, who, abilities);
  if (n.bonuses) out.bonuses = n.bonuses;
  if (n.resist) out.resist = n.resist;
  return out;
}

/** The numbers a sentence lays on `who` that the table can count: defenses, attack rolls, damage rolls, saving throws,
 *  speed (`bonuses`) and resistances / vulnerabilities (`resist`) — each only when nothing narrows it and the clause that
 *  holds it is about `who`. */
function sentenceNumbers(body: string, who: RiderRecipients, abilities?: Record<string, number> | null): { bonuses?: Record<string, number>; resist?: Record<string, number> } {
  const out: { bonuses?: Record<string, number>; resist?: Record<string, number> } = {};
  const bonuses: Record<string, number> = {};
  // "+1 bonus to all defenses", "-2 penalty to AC", "a power bonus to all defenses equal to your Wisdom modifier".
  const d = /(?:([+\-−–]?\d+)\s+)?(?:power |untyped |item )?(bonus|penalty) to (all defenses|AC|Fortitude|Reflex|Will)\b([^.]*)/i.exec(body);
  if (d && !onlySometimes(d[4]) && subjectFits(who, clauseSubject(body.slice(0, d.index)))) {
    const n = amountOf(d[1], d[4], abilities);
    if (n != null) {
      const signed = d[2].toLowerCase() === 'penalty' ? -Math.abs(n) : Math.abs(n);
      const key = d[3].toLowerCase() === 'all defenses' ? 'all' : d[3].toLowerCase();
      bonuses[key] = signed;
    }
  }
  // 0.8.363 (T2 item 6): "-2 penalty to attack rolls", "+2 power bonus to attack rolls and all defenses", "a penalty to
  // attack rolls equal to your Constitution modifier" — the holder's attack rolls, when nothing narrows them.
  const a = /(?:([+\-−–]?\d+)\s+)?(?:power |untyped |item )?(bonus|penalty) to attack rolls\b([^.]*)/i.exec(body);
  if (a && !onlySometimes(a[3]) && subjectFits(who, clauseSubject(body.slice(0, a.index)))) {
    const n = amountOf(a[1], a[3], abilities);
    if (n != null) {
      const signed = a[2].toLowerCase() === 'penalty' ? -Math.abs(n) : Math.abs(n);
      bonuses.attack = signed;
      // "… to attack rolls and all defenses" (Alone and Unafraid, Bladesong): the same number on the defenses.
      const both = /^\s*(?:,\s*damage rolls,?\s*)?and (?:to )?(all defenses|AC|Fortitude|Reflex|Will)\b/i.exec(a[3]);
      if (both && bonuses[both[1].toLowerCase() === 'all defenses' ? 'all' : both[1].toLowerCase()] == null) {
        bonuses[both[1].toLowerCase() === 'all defenses' ? 'all' : both[1].toLowerCase()] = signed;
      }
      // 0.8.365: "+1 power bonus to attack rolls and damage rolls" — the same number on the damage rolls.
      if (/^\s*and (?:to )?damage rolls\b/i.test(a[3]) && bonuses.damage == null) bonuses.damage = signed;
    }
  }
  // 0.8.365 (lane R): "+2 power bonus to damage rolls", "-2 penalty to saving throws", "+2 bonus to speed" — the holder's
  // damage rolls, saving throws and speed, read the way the attack rolls are.
  for (const [key, re] of OTHER_NUMBERS) {
    if (bonuses[key] != null) continue;
    const m = re.exec(body);
    if (!m || onlySometimes(m[3]) || !subjectFits(who, clauseSubject(body.slice(0, m.index)))) continue;
    const n = amountOf(m[1], m[3], abilities);
    if (n == null) continue;
    bonuses[key] = m[2].toLowerCase() === 'penalty' ? -Math.abs(n) : Math.abs(n);
    // 0.8.365 (lane R2, found by the two-seat probe): "+1 power bonus to damage rolls and saving throws" (Verse of
    // Triumph) — the same number on the roll the list joins.
    const joined = /^\s*and (?:to )?(?:its |their |your |his or her )?(damage rolls|saving throws|speed)\b/i.exec(m[3]);
    const also = joined ? ({ 'damage rolls': 'damage', 'saving throws': 'save', speed: 'speed' } as Record<string, string>)[joined[1].toLowerCase()] : null;
    if (also && bonuses[also] == null) bonuses[also] = bonuses[key];
  }
  if (Object.keys(bonuses).length) out.bonuses = bonuses;
  // 0.8.363 (T2 item 6): "gains resist 5 to all damage", "has vulnerable 2 to all damage", "gains vulnerable 5 cold",
  // "resist to all damage equal to your Constitution modifier" — not one that holds only "while adjacent to you".
  const resist: Record<string, number> = {};
  for (const r of body.matchAll(RESIST_RE)) {
    const rest = r[4] ?? '';
    if (/^\s*(?:from|when|if)\b/i.test(rest) || onlySometimes(rest) || !subjectFits(who, clauseSubject(body.slice(0, r.index)))) continue;
    const n = amountOf(r[2], clauseAfter(rest), abilities);
    if (n == null || n <= 0) continue;
    const key = /^all/i.test(r[3]) ? 'all' : r[3].toLowerCase();
    const vuln = /^vulnerab/i.test(r[1]);
    if (resist[key] == null) resist[key] = vuln ? -n : n;
  }
  if (Object.keys(resist).length) out.resist = resist;
  return out;
}

// ── 0.8.365 (lane R): every sentence of a power's line that leaves something on a creature ─────────────────────────────

export type LineKind = 'hit' | 'miss' | 'effect' | 'aftereffect' | 'sustain';
/** `untilEndOfYourTurn` — "until the end of your turn": the user's current turn (the table lays it as "until the end of
 *  the user's next turn" already counted for this round, so the turn pass ends it when this turn ends). */
export type LineDuration = 'saveEnds' | 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'encounter' | 'untilEndOfYourTurn';

/** "The next attack against the target (from one of your allies) …", "the next ally who hits it …" — carried on the
 *  target, spent by that attack. */
export interface NextAttackRider {
  /** Whose attack spends it: an ally of the user (not the user), the user's own ("your next attack against it"), or
   *  anyone's. */
  by: 'ally' | 'self' | 'any';
  /** Extra damage on a hit (a number, or dice rolled when that attack hits: "1d8"), and a bonus to the attack roll. */
  extraDamage?: number;
  extraDice?: string;
  attack?: number;
  /** Temporary hit points the attacker gains, on a hit. */
  tempHp?: number;
}

export interface LineEffect {
  line: LineKind;
  who: RiderRecipients;
  duration: LineDuration;
  /** The clock runs to the TARGET's next turn ("until the end of its next turn" on a hero's card), not the user's. */
  whoseTarget?: boolean;
  /** An event the table cannot watch ("until you end your turn adjacent to it"): the effect lasts the encounter and its
   *  note says the words; the table or the DM takes it off at that moment. */
  until?: string;
  /** Conditions by the table's ids (data/conditions4e): dazed, marked, grantingAdvantage, noOpportunityAttacks, … */
  conditions?: string[];
  bonuses?: Record<string, number>;
  resist?: Record<string, number>;
  ongoing?: { amount: number; type: string };
  regeneration?: number;
  nextAttack?: NextAttackRider;
  /** Something above the table counts (a number, a condition, an ongoing damage, a next-attack rider). False = a note. */
  counted: boolean;
  /** A target-side sentence whose parts the Hit-line pipeline (shared parseHitEffects) already lays: nothing to add. */
  byHitPipeline?: boolean;
  /** Something in the sentence is not counted above ("can't shift", "can't attack"): its words are laid as a note too. */
  partial?: boolean;
  /** The sentence as printed (the note), without a leading damage clause. */
  text: string;
}

export interface LineReading {
  effects: LineEffect[];
  /** Sentences that leave something on a creature the table cannot find or cannot time. */
  unseen: string[];
  /** Sentences about a zone, an aura or a conjuration (not a creature) — counted apart. */
  offCreature: string[];
}

export interface LineOpts {
  line: LineKind;
  /** The user's ability scores ({ Wis: 18 } / { Wisdom: 18 } / { wis: 18 }). */
  abilities?: Record<string, number> | null;
  /** A monster's card: "its next turn" is the monster's own. */
  monster?: boolean;
}

const SAVE_ENDS_RE = /\(save ends(?: both| all)?\)|\bsave ends\b/i;
const TURN_CLOCK_RE = /\b(?:until|before|through) the (end|start) of (your|its|the [a-z][a-z' -]{0,40}?(?:'|’)s) next turn\b/i;
const ENCOUNTER_RE = /\buntil the end of the encounter\b|\bfor the rest of the encounter\b|\buntil the encounter ends\b/i;
const THIS_TURN_RE = /\buntil the end of (?:your|this|the current) turn\b/i;
const EVENT_RE = /\buntil (?!the (?:end|start) of\b)([a-z][^,.;]*)/i;
const NEXT_ATTACK_RE = /\b(?:the|your) next (?:attack|attack roll|melee attack|ranged attack|hit) (?:made |roll )?against (?:it|the target|that target|that enemy|the creature)\b/i;
const NEXT_ALLY_RE = /\bthe next ally (?:who|that) (?:hits|attacks)(?: and damages)? (?:it|the target|that target|that enemy|one of the targets)\b/i;
// 0.8.365 (lane R2 item 12): and "those squares", "each square in the burst", "one square in range", "the two squares",
// "the power's area becomes a zone" — squares, not creatures.
const OFF_CREATURE_RE = /^(?:the |this |that |your |its |those |these |each |one |two |the two )?(?:zone|aura|conjuration|wall|burst|blast|cloud|area|squares?|terrain|spiritual weapon|summoned creature|effect (?:persists|lasts)|power(?:'s)? (?:effect|area))\b|\bcreates? (?:a|an) (?:zone|wall)\b|\bactivate an aura\b|\byou can dismiss\b|\bdismiss it\b/i;
/** "The bonus lasts until …", "These effects last until …", "The grab persists until …", "The mark lasts until you use
 *  this power again": the clock of an effect another sentence laid. */
const EXTENDS_RE = /^(?:\*\s*)?(?:the|this|these|that|those) (?:[a-z'’-]+ ){0,2}?(?:bonus|penalty|bonuses|penalties|effect|effects|condition|conditions|resistance|vulnerability|benefit|benefits|mark|grab|form|new form|speed|fly speed|invisibility|concealment|state|insubstantiality|phasing|regeneration|aura) (?:lasts?|persists?|ends|remains?)\b/i;
/** 0.8.365 (lane R2 item 12): a sentence whose only act is ending a condition. */
const ENDS_CONDITION_RE = /^(?:in addition, )?if (?:the target|you|it) (?:is|are) (?:marked|dazed|slowed|immobilized|restrained|weakened|grabbed)\b[^,]*, (?:the (?:marked|dazed|slowed|immobilized|restrained|weakened|grabbed) condition ends|(?:that|the) condition ends|end (?:that|the) condition)\.?$/i;
/** "The spirit lasts until …", "The guardian lasts until the end of the encounter": a conjuration's own clock. */
const OWN_CLOCK_RE = /^(?:\*\s*)?(?:the|this|these|that|your|each) (?:[a-z'’-]+ ){1,3}?(?:lasts?|persists?|remains?) (?:until|for)\b|^the [a-z]+ (?:occupy|occupies) [^.]*\blasts? until\b/i;

/** Conditions the table can lay by id (engine ConditionKind → data/conditions4e id). Prone has no clock: the Hit-line
 *  pipeline knocks the creature prone. */
const TABLE_CONDITION: Record<string, string> = {
  blinded: 'blinded', dazed: 'dazed', deafened: 'deafened', dominated: 'dominated', grabbed: 'grabbed', helpless: 'helpless',
  immobilized: 'immobilized', marked: 'marked', petrified: 'petrified', restrained: 'restrained', slowed: 'slowed',
  stunned: 'stunned', surprised: 'surprised', unconscious: 'unconscious', weakened: 'weakened', insubstantial: 'insubstantial',
  invisible: 'invisible', removedFromPlay: 'removedFromPlay', grantingAdvantage: 'grantingAdvantage',
  concealed: 'partialConcealment', totallyConcealed: 'totalConcealment', noOpportunityActions: 'noOpportunityAttacks',
};

function sentencesOf(text: string): string[] {
  return text.replace(/\s+/g, ' ').trim().replace(/\.\s+/g, '.\u0000').split('\u0000').map(s => s.trim()).filter(Boolean);
}

/** The sentence without what leads it: a level tag, a leading clock, a leading damage clause ("2d8 + Wisdom modifier
 *  radiant damage, and …", "Half damage, and …"). */
function bodyOf(sentence: string): string {
  return sentence.trim()
    .replace(/^[*•·♦]\s*/, '')
    .replace(/^level \d+\s*:\s*/i, '')
    .replace(/^(?:in addition|also|then|otherwise),\s*/i, '')
    .replace(/^(?:until|before) the (?:end|start) of (?:your|its|the [^,]{1,40}?(?:'|’)s) next turn,?\s*/i, '')
    .replace(/^until the end of the encounter,?\s*/i, '')
    // "Until the stance ends, …", "Until the target reappears, …", "Until it dies again, …"
    .replace(/^until [^,]{1,80},\s*/i, '')
    .replace(/^(?:half damage|(?:\d+d\d+|\d+\[w\])[^,.]*?\bdamage)\s*(?:,\s*)?(?:and\s+|plus\s+)?/i, '')
    .trim();
}

/** Who a clause is about, from how it starts. */
function subjectWho(b: string): RiderRecipients | null {
  if (NEXT_ATTACK_RE.test(b) && /^(?:the|your) next\b/i.test(b)) return 'target';
  if (/^the next ally\b/i.test(b) && NEXT_ALLY_RE.test(b)) return 'target';
  if (/^you (?:also )?(?:mark|curse)\b/i.test(b)) return 'target';
  // "The next time the target hits …", "the next saving throw the target makes": about the target.
  if (/^the next (?:time|saving throw|attack) (?:the target|it)\b/i.test(b)) return 'target';
  // "Every creature that attacks you and fails to hit takes …", "any enemy that hits you …", "any attacker gains a +2
  // bonus to attack rolls against you": a standing rule about the user, carried on the user.
  if (/^(?:every|any|each|an?) (?:creature|enemy|enemies|attacker|attackers|foe)s? (?:that|who) (?:attacks?|hits?|misses?|damages?)\b[^.]*\byou\b|^any attacker\b[^.]*\byou\b/i.test(b)) return 'self';
  if (/^(?:whenever|when|while|as long as|each time|the first time|if)\b[^,]*\byou\b/i.test(b) && !/\b(?:the target|it)\b/i.test(b.split(',')[0] ?? '')) return 'self';
  // "Your next melee weapon attack against the target …", "The next attack you make …": the user's next roll.
  if (/^your next\b|^the next (?:[a-z]+ ){0,3}?(?:attack|attack roll|damage roll|saving throw|check) you\b/i.test(b)) return 'self';
  if (/^the next saving throw (?:each|the) target\b/i.test(b)) return 'target';
  if (/^that all(?:y|ies)\b/i.test(b)) return 'allies';
  if (/^gain\b/i.test(b)) return 'self';
  if (/^(?:all of |each of |any of )?the target(?:'|’)s\b/i.test(b)) return 'target';
  if (/^you and (?:each|every|all|any|your|one|an?) all(?:y|ies)\b|^you and your allies\b/i.test(b)) return 'selfAndAllies';
  // 0.8.365 (lane R2 item 12): an ally with a word before it ("each bloodied ally", "each beast ally and plant ally").
  if (/^(?:each|every|all|any|one|your|an|the|those|these|either|one or two) (?:[a-z]+ ){0,2}?all(?:y|ies)\b|^allies\b/i.test(b)) return 'allies';
  // 0.8.365 (lane K): "All enemies adjacent to the target take a -2 penalty …", "Adjacent enemies …" — not the user (the
  // clock's "your next turn" had made them the user's).
  // "Any nonconstruct, non-undead enemy adjacent to you …": a describing word or two before the noun.
  // 0.8.365 (lane R2 item 12): and "all the targets".
  if (/^(?:the|each|that|this|one|a|any|all|every|all the) (?:[a-z-]+,? ){0,3}?(?:target|targets|enemy|enemies|creature|creatures)\b|^(?:it|they|enemies|targets|creatures|adjacent enemies)\b|^(?:takes? )?ongoing \d/i.test(b)) return 'target';
  // 0.8.365 (lane R2 item 12): "Choose one enemy adjacent to the killer to become its prey …" — the creature chosen.
  if (/^choose (?:one|an?|a single) (?:enemy|creature|target)\b/i.test(b)) return 'target';
  // 0.8.365 (lane R2 item 12): a weapon the power targets — "weapon attacks made with the target weapon …", "the next weapon
  // attack made with the target weapon …", "any attack made using the target …", "attacks with the target score critical
  // hits …": about the creature that wields it (the table's target token).
  if (/^(?:the next |any |all )?(?:weapon )?attacks? (?:made )?(?:with|using|that uses?) the target\b/i.test(b)) return 'target';
  if (/^(?:you|your)\b/i.test(b)) return 'self';
  // 0.8.365 (lane R2 item 12): and "whenever each target …", "whenever the targets are …", "any time one of the targets …".
  if (/^(?:whenever|when|while|the first time|if|as long as|any time|each time)\b/i.test(b) && /\b(?:the targets?|each target|one of the targets|it)\b/i.test(b)) return 'target';
  // A rule the user keeps ("at the start of your turn you can …", "any ranged attack you make does not provoke …", "all
  // attacks made with this weapon …"): carried on the user, as a note.
  if (/\b(?:you|your)\b/i.test(b) && !/^(?:choose|each square|the power(?:'s)? area)\b/i.test(b)) return 'self';
  return null;
}

/** A clause split where a new subject starts after a comma ("the target is slowed, and you gain …"). */
function clausesOf(body: string): string[] {
  return body.split(/,\s*(?:and\s+|but\s+)?(?=(?:you|the target|each target|it|the enemy|each enemy|each ally|your allies|allies|one ally|an ally)\b)|;\s*/i)
    .map(s => s.trim()).filter(Boolean);
}

function engineWho(w: unknown): RiderRecipients | null {
  const s = typeof w === 'string' ? w : '';
  if (!s || s === 'target' || s === 'eachEnemyInArea') return s ? 'target' : null;
  if (s === 'self') return 'self';
  if (/OrSelf|AndSelf/.test(s)) return 'selfAndAllies';
  if (s === 'ally' || s === 'eachAlly' || s === 'eachAllyInArea' || s === 'eachAdjacentAlly' || s === 'triggeringAlly') return 'allies';
  return null;
}

const ABILITY_KEY: Record<string, string> = { str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
function modOf(key: string | undefined, abilities?: Record<string, number> | null): number | null {
  if (!key || !abilities) return null;
  const long = ABILITY_KEY[key];
  if (!long) return null;
  const score = abilities[long] ?? abilities[long.slice(0, 3)] ?? abilities[key];
  return typeof score === 'number' ? Math.floor((score - 10) / 2) : null;
}

/** "deals extra damage equal to your Wisdom modifier", "gains a +2 bonus to the attack roll", "gains temporary hit points
 *  equal to your Wisdom modifier" — the numbers a next-attack rider carries. */
function nextAttackOf(clause: string, by: NextAttackRider['by'], abilities?: Record<string, number> | null): NextAttackRider {
  const out: NextAttackRider = { by };
  const dmg = /\b(?:deals?|takes?) (?:an? )?(?:(\d+) )?(?:extra|additional) (?:(\d+) )?damage\b([^;]*)/i.exec(clause);
  const dice = /\b(?:deals?|takes?) (?:an )?(?:extra |additional )?(\d+d\d+(?: ?\+ ?\d+)?) (?:extra |additional )?damage\b/i.exec(clause);
  if (dice && /\b(?:extra|additional)\b/i.test(dice[0])) out.extraDice = dice[1].replace(/\s+/g, '');
  else if (dmg && !/\b\d+d\d+\b/i.test(dmg[0])) {
    const raw = dmg[1] ?? dmg[2];
    const rest = raw ? '' : (/^[^,]*?\bequal to [^,]*/i.exec(dmg[3])?.[0] ?? '');
    const n = raw ? parseInt(raw, 10) : rest ? amountOf(undefined, rest, abilities) : null;
    if (n != null && n > 0) out.extraDamage = n;
  }
  const atk = /\b(?:gains?|gets?|has) an? \+?(\d+) (?:power )?bonus to (?:the|its|that) attack roll\b|\+(\d+) (?:power )?bonus to (?:the|its|that) attack roll\b/i.exec(clause);
  if (atk) out.attack = parseInt(atk[1] ?? atk[2], 10);
  const thp = /\b(?:gains?|receives?) (?:(\d+) )?temporary hit points\b([^;]*)/i.exec(clause);
  if (thp) {
    const n = thp[1] ? parseInt(thp[1], 10) : amountOf(undefined, /^[^,]*?\bequal to [^,]*/i.exec(thp[2])?.[0] ?? '', abilities);
    if (n != null && n > 0) out.tempHp = n;
  }
  return out;
}

interface Clock { duration: LineDuration; whoseTarget?: boolean; until?: string }
function clockOf(s: string, opts: LineOpts): Clock | null {
  if (SAVE_ENDS_RE.test(s)) return { duration: 'saveEnds' };
  const t = TURN_CLOCK_RE.exec(s);
  if (t) {
    const owner = t[2].toLowerCase();
    const targetTurn = (owner === 'its' && !opts.monster) || /\b(?:target|enemy|creature)(?:'|’)s$/.test(owner);
    return { duration: t[1].toLowerCase() === 'end' ? 'untilEndOfNextTurn' : 'untilStartOfNextTurn', ...(targetTurn ? { whoseTarget: true } : {}) };
  }
  if (ENCOUNTER_RE.test(s)) return { duration: 'encounter' };
  if (THIS_TURN_RE.test(s)) return { duration: 'untilEndOfYourTurn' };
  // 0.8.365 (lane K): "that enemy is slowed until the end of its turn" (an answer on the enemy's turn) — the creature's
  // current turn, not the encounter.
  if (/\buntil the end of its (?:current )?turn\b/i.test(s)) return { duration: 'untilEndOfYourTurn', ...(opts.monster ? {} : { whoseTarget: true }) };
  if (/\buntil the start of your turn\b/i.test(s)) return { duration: 'untilStartOfNextTurn' };
  const ev = EVENT_RE.exec(s);
  if (ev) return { duration: 'encounter', until: `until ${ev[1].trim()}` };
  return null;
}

/** Does the sentence leave something on a creature at all (a clock, a mark, ongoing damage, regeneration, a next-attack
 *  rider)? An Aftereffect line always does. */
function leavesSomething(s: string, line: LineKind): boolean {
  return line === 'aftereffect' || SAVE_ENDS_RE.test(s) || /\buntil\b|\bbefore the end of\b/i.test(s)
    || /\bongoing \d/i.test(s) || /\bregeneration \d/i.test(s) || NEXT_ATTACK_RE.test(s) || NEXT_ALLY_RE.test(s)
    || /\b(?:is|are|becomes?) marked\b|\byou (?:also )?mark\b/i.test(s);
}

const capital = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** 0.8.365 (lane R2): the printed sentence each effect was read from (its clock and lead words included) — the scoreboard
 *  hands it to the delve grammar to compare the two readings. Not part of the effect (nothing saved carries it). */
export const LINE_SENTENCE = new WeakMap<LineEffect, string>();

/** Read one line. `text` should already be scaled to the user's level (shared applyLevelScaling). */
export function readLineEffects(text: string | null | undefined, opts: LineOpts): LineReading {
  const out: LineReading = { effects: [], unseen: [], offCreature: [] };
  const sentences = sentencesOf(text ?? '');
  // A sentence with no subject of its own is about the creature the sentence before it named ("Level 11: Regeneration 4").
  let lastWho: RiderRecipients | null = opts.line === 'hit' || opts.line === 'miss' || opts.line === 'aftereffect' ? 'target' : null;
  for (let i = 0; i < sentences.length; i++) {
    let s = sentences[i];
    // "You mark the target. The mark lasts until you use this power again." — the clock of the sentence before it.
    if (i + 1 < sentences.length && EXTENDS_RE.test(sentences[i + 1]) && !clockOf(s, opts)) {
      s = `${s.replace(/\.$/, '')} ${sentences[i + 1].replace(EXTENDS_RE, '').trim()}`;
      i += 1;
    } else if (EXTENDS_RE.test(s)) {
      // It restates the clock of an effect laid before it, in this line or another one (a Sustain line): not its own.
      if (leavesSomething(s, opts.line)) out.offCreature.push(s);
      continue;
    }
    if (!leavesSomething(s, opts.line)) continue;
    // 0.8.365 (lane R2 item 12): "If the target is marked, the marked condition ends", "If you are marked, end that
    // condition": a condition taken off, nothing left on the creature.
    if (ENDS_CONDITION_RE.test(s)) continue;
    const body = bodyOf(s);
    if (OFF_CREATURE_RE.test(body) || OWN_CLOCK_RE.test(body)) { out.offCreature.push(s); continue; }
    const read = readSentence(s, body, opts, lastWho);
    if (read.length === 0) { out.unseen.push(s); continue; }
    lastWho = read[read.length - 1].who;
    for (const e of read) LINE_SENTENCE.set(e, s);
    out.effects.push(...read);
  }
  return out;
}

function readSentence(s: string, body: string, opts: LineOpts, lastWho: RiderRecipients | null): LineEffect[] {
  const clock0 = clockOf(s, opts);
  // Ongoing damage with no clock: save ends (RC p.223). Regeneration with no clock is a form's or a stance's: the encounter.
  const ongoingOnly = /\bongoing \d/i.test(s);
  const nextRider = NEXT_ATTACK_RE.test(s) || NEXT_ALLY_RE.test(s);
  const clock: Clock = clock0 ?? (opts.line === 'aftereffect' || ongoingOnly ? { duration: 'saveEnds' }
    : nextRider || /\bmark/i.test(s) ? { duration: 'untilEndOfNextTurn' } : { duration: 'encounter' });
  if (!clock0 && /\bmark/i.test(s) && !nextRider && !ongoingOnly) {
    // "you mark the target" with no clock: a mark lasts until another replaces it or the encounter ends (RC p.229) —
    // the table's mark rule replaces it; the encounter is its cap.
    clock.duration = 'encounter';
  }
  const text = capital(body || s);
  const groups = new Map<RiderRecipients, LineEffect>();
  const group = (who: RiderRecipients): LineEffect => {
    let g = groups.get(who);
    if (!g) {
      g = { line: opts.line, who, duration: clock.duration, ...(clock.whoseTarget ? { whoseTarget: true } : {}), ...(clock.until ? { until: clock.until } : {}), counted: false, text };
      groups.set(who, g);
    }
    return g;
  };
  // Who each clause is about; a clause without a subject is about the one before it (the line's default before that:
  // the target of a Hit, Miss or Aftereffect line).
  let prev: RiderRecipients | null = lastWho;
  // "If that attack hits, the creature that is hit grants combat advantage …", "On a success, …": it holds only when
  // its condition does — laid as a note on the creature it names, nothing counted.
  const cond = /^(?:if|on a (?:hit|miss|success|failure|failed \w+)|once|unless|after)\b[^,]{0,100},\s*/i.exec(body);
  const clauses = clausesOf(cond ? body.slice(cond[0].length) : body);
  // A clause makes a note of its own only when it carries the clock (or a mark, ongoing damage …): "You push the target
  // 1 square, and the target is dazed (save ends)" leaves nothing on the user.
  let firstWho: RiderRecipients | null = null;
  for (const c of clauses) {
    // "Regeneration 5." alone on an Effect line (a form, a stance): the user's.
    const who = subjectWho(c) ?? prev ?? (opts.line !== 'hit' && opts.line !== 'miss' && /^regeneration \d/i.test(c) ? 'self' : null);
    if (!who) continue;
    prev = who;
    firstWho ??= who;
    if (leavesSomething(c, opts.line === 'aftereffect' ? 'effect' : opts.line) || clauses.length === 1) group(who);
    if (NEXT_ATTACK_RE.test(c) || NEXT_ALLY_RE.test(c)) {
      const by: NextAttackRider['by'] = NEXT_ALLY_RE.test(c) || /\b(?:from|by) (?:one of )?your allies\b|\b(?:from|by) an ally\b|\bby one of your allies\b/i.test(c) ? 'ally'
        : /\byour next (?:attack|melee|ranged|hit)/i.test(c) ? 'self' : 'any';
      const na = nextAttackOf(c, by, opts.abilities);
      const g = group(who);
      if (na.extraDamage != null || na.extraDice || na.attack != null || na.tempHp != null) g.nextAttack = na;
      continue;
    }
    const n = sentenceNumbers(c, who, opts.abilities);
    if (n.bonuses) { const g = group(who); g.bonuses = { ...(g.bonuses ?? {}), ...n.bonuses }; }
    if (n.resist) { const g = group(who); g.resist = { ...(g.resist ?? {}), ...n.resist }; }
  }
  // Conditions, marks, combat advantage, ongoing damage, regeneration: the delve engine's own grammar reads them. A
  // next-attack sentence is the table's to read (the grammar takes its body as a rider on this attack).
  if (!nextRider && !cond) {
    let parsed: ReturnType<typeof parseEffectText> | null = null;
    try { parsed = parseEffectText(s, { who: opts.line === 'aftereffect' ? 'hit' : opts.line === 'sustain' ? 'effect' : opts.line }); } catch { parsed = null; }
    if (parsed?.notAutomated.length) for (const g of groups.values()) g.partial = true;
    for (const e of parsed?.effects ?? []) {
      const rec = e as { kind: string; who?: unknown; condition?: string; amount?: number; type?: string; ability?: string; abilityFactor?: number; conditions?: string[]; ongoing?: { amount: number; type: string } };
      const who = engineWho(rec.who) ?? (rec.who == null ? (prev ?? null) : null);
      if (!who) continue;
      const addCond = (id: string | undefined) => {
        if (!id) return;
        const g = group(who);
        g.conditions = [...new Set([...(g.conditions ?? []), id])];
      };
      if (rec.kind === 'condition') {
        addCond(TABLE_CONDITION[rec.condition ?? '']);
        if (!TABLE_CONDITION[rec.condition ?? ''] && rec.condition !== 'prone' && rec.condition !== 'ongoing') group(who).partial = true;
      }
      else if (rec.kind === 'grantCA') addCond('grantingAdvantage');
      else if (rec.kind === 'mark') addCond('marked');
      else if (rec.kind === 'saveGroup') {
        for (const c of rec.conditions ?? []) addCond(TABLE_CONDITION[c]);
        if (rec.ongoing && rec.ongoing.amount > 0) group(who).ongoing = { amount: rec.ongoing.amount, type: rec.ongoing.type || 'untyped' };
      } else if (rec.kind === 'ongoing' || rec.kind === 'regeneration') {
        const mod = rec.ability ? modOf(rec.ability, opts.abilities) : 0;
        if (mod == null) continue; // "equal to your Wisdom modifier" with no sheet to read: the note says it
        const amount = (rec.amount ?? 0) + Math.floor(mod * (rec.abilityFactor ?? 1));
        if (amount <= 0) continue;
        if (rec.kind === 'ongoing') group(who).ongoing = { amount, type: (rec.type || 'untyped').toLowerCase() };
        else group(who).regeneration = amount;
      }
    }
  }
  // "Regeneration 5." — the number the grammar wants a subject for.
  const regen = /^regeneration (\d+)\.?$/i.exec(body);
  if (regen && firstWho && !cond && ![...groups.values()].some(g => g.regeneration)) {
    const g = group(firstWho);
    g.regeneration = parseInt(regen[1], 10);
    delete g.partial;
  }
  // Nothing above named a creature that keeps something: the sentence is a note on the first creature it names.
  if (!groups.size && firstWho) group(firstWho);
  // The Hit-line pipeline (shared parseHitEffects) lays its own conditions, ongoing damage, defense penalty and "the next
  // ally who hits it regains …" on the target: not repeated here.
  const target = groups.get('target');
  let pipelineLays = false;
  if (target && opts.line !== 'aftereffect' && opts.line !== 'sustain') {
    const hp = parseHitEffects(s);
    const lingering = hp.filter(e => e.kind !== 'forcedMovement' && !(e.kind === 'condition' && e.conditionId === 'prone'));
    pipelineLays = lingering.length > 0;
    if (lingering.length) {
      const ids = new Set(lingering.filter(e => e.kind === 'condition').map(e => e.conditionId));
      if (target.conditions) target.conditions = target.conditions.filter(c => !ids.has(c));
      if (!target.conditions?.length) delete target.conditions;
      if (lingering.some(e => e.kind === 'ongoing')) delete target.ongoing;
      const pen = lingering.find(e => e.kind === 'condition' && e.bonuses);
      if (pen?.bonuses && target.bonuses) {
        for (const k of Object.keys(pen.bonuses)) delete target.bonuses[k];
        if (!Object.keys(target.bonuses).length) delete target.bonuses;
      }
      if (lingering.some(e => e.kind === 'allyHitHeal')) delete target.nextAttack;
      target.byHitPipeline = !target.conditions && !target.bonuses && !target.resist && !target.ongoing && !target.regeneration && !target.nextAttack && !target.partial;
    }
  }
  const list = [...groups.values()];
  for (const g of list) {
    if (cond) { delete g.bonuses; delete g.resist; delete g.nextAttack; }
    g.counted = !!(g.byHitPipeline || (g.who === 'target' && pipelineLays) || g.conditions?.length || (g.bonuses && Object.keys(g.bonuses).length)
      || (g.resist && Object.keys(g.resist).length) || g.ongoing || g.regeneration || g.nextAttack);
  }
  return list;
}
