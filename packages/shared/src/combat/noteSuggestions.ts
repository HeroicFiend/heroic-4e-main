/**
 * Playable notes, step 1 (plans/proving-grounds/PLAYABLE-NOTES-PLAN.md): a line the delve could not automate → the
 * board changes a player can apply by hand, read from the line's own words.
 *
 * The grammar stays the only thing that builds an Effect. This module finds the phrases in a noted line that name one
 * board change — a condition and its clock, an amount of damage, ongoing damage, a push / pull / slide, a shift or a
 * teleport, healing or temporary hit points, a bonus or a penalty with its clock, combat advantage, resistance or
 * vulnerability — rewrites each as the plain sentence the grammar reads ("The target is dazed (save ends)."), and
 * hands that sentence to `parseEffectText`. What the grammar will not read is not suggested.
 *
 * A suggestion is an OFFER, never automation: the line's text is shown beside it, the player (or the DM) decides, and
 * the log says "by hand". So a conditional line ("If the target is bloodied, it is dazed") still offers "Dazed" — the
 * player judges the condition, the delve does not. What IS kept out is a mention that applies nothing: a condition in
 * the line's "if / when / while" head, a negated one ("is no longer dazed"), a bonus with no verb that grants it.
 */
import { parseEffectText } from './effectText.js';
import { DAMAGE_TYPE_WORDS } from './vocabulary.js';
import type { DurationWord, Effect } from './types.js';
import { SPLIT_AFTER_DOT_BANG_SEMI_CAP } from '../rules/lookbehindFree.js';

/** Whom the line names: the power's user, the power's targets, an ally of the user, or anyone (the player picks). */
export type SuggestionTo = 'self' | 'targets' | 'ally' | 'any';

export interface NoteSuggestion {
  /** Stable within one line (UI keys, de-duplication). */
  key: string;
  /** What the button says: "Dazed (save ends)", "Slide 2 squares", "2d6 + Str fire damage". */
  label: string;
  /** The effect as `ApplyEffect` takes it: `who: 'target'` — the command's target receives it. */
  effect: Effect;
  /** The recipient the line names; the player can change it. */
  to: SuggestionTo;
  /** The line prints this change without a clock (the clock is elsewhere on the card): the player picks one
   *  (`CLOCK_CHOICES`, `withClock`) before it applies. */
  needsClock?: boolean;
}

export interface NoteSuggestionCtx {
  /** The power's keywords: damage printed with no type inherits the power's (the grammar's own rule). */
  keywords?: string[];
  /** `Modifier.source` for bonuses (the power's name). */
  sourceLabel?: string;
  /** The user's mark feature ('combatChallenge', 'divineSanction'…), so a mark by hand is the class's mark. */
  markFeature?: string;
}

/** The clocks a player can put on a suggestion the line printed without one. */
export const CLOCK_CHOICES: ReadonlyArray<{ word: DurationWord; label: string }> = [
  { word: 'saveEnds', label: 'save ends' },
  { word: 'eont', label: 'until the end of your next turn' },
  { word: 'sont', label: 'until the start of your next turn' },
  { word: 'eotnt', label: "until the end of its next turn" },
  { word: 'encounter', label: 'until the end of the encounter' },
];

/** Effect kinds one tap can put on a creature through `ApplyEffect`. */
const HANDY = new Set<Effect['kind']>([
  'damage', 'condition', 'saveGroup', 'ongoing', 'heal', 'gainSurge', 'forcedMove', 'shift', 'teleport', 'knockProne',
  'modifier', 'grantCA', 'mark', 'resist', 'vulnerable', 'defenseBonus', 'attackBonus', 'attackPenalty', 'saveModifier',
  // 0.8.351 (T-RULES): "stabilized" by a power or an item that says so — the by-hand floor's Stabilize.
  'stabilize',
]);
/** Kinds whose clock the player may set (`withClock`). */
const CLOCKED = new Set<Effect['kind']>([
  'condition', 'mark', 'grantCA', 'modifier', 'defenseBonus', 'attackBonus', 'attackPenalty', 'resist', 'vulnerable', 'saveModifier',
]);

const ABIL = 'strength|constitution|dexterity|intelligence|wisdom|charisma';
const TYPE = [...DAMAGE_TYPE_WORDS].join('|');
const N = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)';
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (s: string): number => NUM[s.toLowerCase()] ?? parseInt(s, 10);
const COND = 'dazed|stunned|blinded|deafened|immobilized|restrained|slowed|weakened|dominated|unconscious|helpless|petrified|marked';
const COND_VERB: Record<string, string> = {
  daze: 'dazed', stun: 'stunned', blind: 'blinded', deafen: 'deafened', immobilize: 'immobilized',
  restrain: 'restrained', slow: 'slowed', weaken: 'weakened', dominate: 'dominated', mark: 'marked',
};
/** The creature a verb names after it: "you daze THE TARGET", "slide EACH ENEMY IN THE BURST". */
const OBJ = "(?:the (?:target|triggering (?:creature|enemy)|creature|enemy|ally|attacker)s?|it|them|him or her|yourself|that (?:creature|enemy|target|ally)|each (?:target|enemy|creature|ally)|an? (?:creature|enemy|ally|target)|one (?:creature|enemy|ally|target)|(?:your|an) ally|up to (?:two|three) (?:creatures|enemies|allies))(?:\\s+(?:you (?:hit|missed|attacked)|hit|in the (?:burst|blast|area|zone)|adjacent to (?:you|it|the target)|within \\d+ squares?(?: of (?:you|it|the target))?))?";

/** The clock a sentence prints, as the words the grammar reads. `all`: "save ends both / all". */
function clockOf(sentence: string): { phrase: string } | null {
  const m = /\(?\bsave ends(?:\s+(all|both))?\)?|\buntil the (end|start|beginning) of (your|the target's|its|his or her|their|that creature's|the creature's|that enemy's|the enemy's|the ally's|that ally's|each target's|that target's|the triggering enemy's|the triggering creature's) next turn\b|\buntil the end of (?:your|this|the current) turn\b|\buntil the end of the encounter\b|\bfor the rest of the encounter\b/i.exec(sentence);
  if (!m) return null;
  const t = m[0].toLowerCase();
  if (t.includes('save ends')) return { phrase: m[1] ? `(save ends ${m[1].toLowerCase()})` : '(save ends)' };
  if (t.includes('encounter')) return { phrase: 'until the end of the encounter' };
  if (!t.includes('next turn')) return { phrase: 'until the end of your turn' };
  const edge = m[2].toLowerCase() === 'end' ? 'end' : 'start';
  return { phrase: m[3].toLowerCase() === 'your' ? `until the ${edge} of your next turn` : `until the ${edge} of its next turn` };
}

/** "If …, " / "When …, " / "In addition, " — heads that say when or whether, never what. The clock ("Until …, ")
 *  is read from the whole sentence before this runs. */
function stripHeads(s: string): string {
  let out = s.replace(/^\s*(?:hit|miss|effect|aftereffect|secondary (?:hit|miss)|tertiary (?:hit|miss)|(?:each|first|second) failed saving throw|sustain \w+|augment \d+[^:]{0,60}?not understood)\s*:\s*/i, '');
  let clockHead = '';
  for (let i = 0; i < 5; i++) {
    const ch = /^\s*((?:until|for the rest of)\b[^,]{0,80},\s*)/i.exec(out);
    if (ch && !clockHead) { clockHead = ch[1]; out = out.slice(ch[0].length); continue; }
    const next = out
      .replace(/^\s*(?:in addition|additionally|also|then|and|but|or|instead|otherwise|alternatively)\s*,?\s+/i, '')
      .replace(/^\s*(?:if|when|whenever|each time|every time|any time|while|as long as|once|after|before|the first time|the next time|on a hit|on a miss|if you do|immediately after)\b[^,]{0,160},\s*/i, '');
    if (next === out) break;
    out = next;
  }
  return clockHead + out;
}

/** Sentences that describe, not do: a target line, a requirement, a trigger, a reason the audit printed. */
const DESCRIPTIVE = /^\s*(?:target(?: restriction)?s?|requirements?|prerequisites?|trigger|keywords?|range|special)\s*:|\bnot understood \(|\bstat line not understood\b/i;
/** "cannot be dazed", "is no longer slowed", "immune to being …": a mention, not a change. */
const NEGATED = /(?:\bnot|n't|\bcannot|\bnever|\bno longer|\bimmune to(?: being)?|\binstead of being|\brather than)\s*$/i;
/** A verb read as a noun: "any marks the target has", "the slow …". */
const DETERMINER = /\b(?:any|the|your|its|no|of|a|an|all|their|his|her|each|this|that)\s*$/i;

/** A condition named inside a trailing "if / while / against …" is a test, not a change. */
const stripTests = (s: string): string => s.replace(/\s+(?:if|while|as long as|against|unless|whenever|when|until|before|after)\b.*$/i, '');

/** The subject of the phrase that ends where `before` ends: its head noun, after the last clause joiner. */
function recipientOf(before: string): SuggestionTo {
  let tail = before.split(/[,;:]|\b(?:and|then|but)\s+(?=(?:it|you|the|each|one|an?|its|they|he|she|that|this)\b)/i).pop() ?? '';
  tail = tail.replace(/\b(?:you|it|they|the target)\s+(?:can\s+|may\s+)?(?:cause|causes|force|forces|make|makes|let|lets|allow|allows)\s+/i, '');
  const m = /\b(you|yourself|all(?:y|ies)|targets?|it|enem(?:y|ies)|creatures?|them|him|her|attackers?|foes?)\b/i.exec(tail);
  if (!m) return 'targets';
  const w = m[1].toLowerCase();
  if (w === 'you' || w === 'yourself') return 'self';
  if (w.startsWith('all')) return 'ally';
  return 'targets';
}
/** The creature a verb acts ON: "you slide THE TARGET", "grants EACH ALLY …". */
function recipientAfter(object: string): SuggestionTo {
  const o = object.toLowerCase();
  if (/^\s*yourself\b/.test(o)) return 'self';
  if (/\ball(?:y|ies)\b/.test(o) && !/\b(?:target|enem(?:y|ies)|creatures?)\b/.test(o.split(/\s+/).slice(0, 3).join(' '))) return 'ally';
  return 'targets';
}

interface Canon { sentence: string; to: SuggestionTo; needsClock?: boolean }

/** The matches that name a change: not negated ("doesn't grant combat advantage", "cannot be dazed"), not inside the
 *  clause's own test ("if the creeper has combat advantage against it"). */
function* live(src: string, re: RegExp): Generator<RegExpMatchArray> {
  for (const m of src.matchAll(re)) {
    const before = src.slice(0, m.index);
    const clause = before.split(/[,;:]/).pop() ?? '';
    if (NEGATED.test(before) || /\b(?:if|when|whenever|while|unless|as long as|whether)\b/i.test(clause)) continue;
    yield m;
  }
}

/** Every phrase in one sentence that names a board change, as the sentence the grammar reads. */
function spot(sentence: string): Canon[] {
  const out: Canon[] = [];
  const clock = clockOf(sentence);
  const body = stripHeads(sentence);
  const plain = stripTests(body);
  const at = (phrase: string, t: SuggestionTo, needs = false) => out.push({ sentence: phrase, to: t, ...(needs ? { needsClock: true } : {}) });
  const clockOr = (fallback: string) => clock?.phrase ?? fallback;

  // Conditions: "the target is dazed", "it becomes weakened and slowed", "to be blinded".
  for (const m of live(plain, new RegExp(`\\b(?:is|are|be|becomes?|remains?)\\s+(?:also\\s+|now\\s+)?((?:${COND})(?:(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+(?:and|or)\\s+)(?:${COND}))*)\\b`, 'gi'))) {
    if (NEGATED.test(plain.slice(0, m.index))) continue;
    const conds = m[1].toLowerCase().split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).filter(Boolean);
    const to = recipientOf(plain.slice(0, m.index));
    const subj = to === 'self' ? 'You are' : 'The target is';
    const either = /\s+or\s+/i.test(m[1]);
    const list = either ? conds : [conds.join(' and ')];
    for (const c of list) {
      const clk = c.includes(' and ') ? clockOr('until the end of your next turn') : clockOr('until the end of your next turn').replace(/\(save ends (?:all|both)\)/, '(save ends)');
      at(`${subj} ${c} ${clk}.`, to, !clock);
    }
  }
  // "you daze the target", "slow each enemy in the burst".
  for (const m of live(plain, new RegExp(`\\b(daze|stun|blind|deafen|immobilize|restrain|slow|weaken|dominate|mark)s?\\s+(${OBJ})`, 'gi'))) {
    const before = plain.slice(0, m.index);
    if (DETERMINER.test(before) || NEGATED.test(before)) continue;
    const c = COND_VERB[m[1].toLowerCase()];
    const to = recipientAfter(m[2]);
    at(`The target is ${c} ${clockOr('until the end of your next turn').replace(/\(save ends (?:all|both)\)/, '(save ends)')}.`, to, !clock);
  }
  // Prone.
  for (const m of live(plain, new RegExp(`\\b(?:knocks?|knocking)\\s+(${OBJ})\\s+prone\\b|\\b(?:falls?|is knocked|are knocked|drops?)\\s+prone\\b`, 'gi'))) {
    at('You knock the target prone.', m[1] ? recipientAfter(m[1]) : recipientOf(plain.slice(0, m.index)));
  }
  // Damage: "takes 2d6 + 4 fire damage", "deal 1[W] + Strength modifier damage".
  const AMT = `(?:\\d+d\\d+|\\d+\\[W\\]|\\d+)(?:\\s*\\+\\s*(?:\\d+d\\d+|\\d+|(?:your\\s+)?(?:${ABIL})\\s+modifier))*`;
  for (const m of live(body, new RegExp(`\\b(takes?|taking|deals?|dealing|suffers?)\\s+(?:an?\\s+|another\\s+)?(?:extra\\s+|additional\\s+)?(${AMT})\\s+(?:extra\\s+|additional\\s+)?((?:(?:${TYPE})(?:\\s*,\\s*|\\s+and\\s+|\\s+or\\s+|\\s+))*)damage\\b(.{0,40})`, 'gi'))) {
    const to = damageRecipient(body, m);
    at(`The target takes ${m[2]} ${m[3]}damage.`.replace(/\s+/g, ' '), to);
  }
  for (const m of live(body, new RegExp(`\\b(takes?|taking|deals?|dealing)\\s+(?:extra\\s+|additional\\s+)?((?:(?:${TYPE})\\s+)?)damage equal to ((?:\\d+\\s*\\+\\s*)?(?:your|one-half your|half your|twice your)\\s+(?:(?:${ABIL})\\s+modifier|level)(?:\\s*\\+\\s*\\d+)?)(.{0,40})`, 'gi'))) {
    at(`The target takes ${m[2]}damage equal to ${m[3]}.`.replace(/\s+/g, ' '), damageRecipient(body, m));
  }
  // A condition and ongoing damage under one save: "is dazed and takes ongoing 5 thunder damage (save ends both)".
  for (const m of live(plain.length < body.length ? body : plain, new RegExp(`\\b(?:is|are|becomes?)\\s+((?:${COND})(?:\\s*,\\s*|\\s+and\\s+)?)+\\s*(?:and\\s+)?takes?\\s+ongoing\\s+\\d+\\s+(?:(?:${TYPE})\\s+)?damage\\s*\\(save ends (?:both|all)\\)`, 'gi'))) {
    const to = recipientOf(body.slice(0, body.indexOf(m[0])));
    at(`The target ${m[0].replace(/^(?:are|becomes?)\b/i, 'is')}.`, to);
  }
  // Ongoing damage (RC p.278: save ends unless the text says otherwise).
  for (const m of live(body, new RegExp(`\\bongoing\\s+(\\d+)\\s+((?:(?:${TYPE})(?:\\s+and\\s+)?)*)\\s*damage`, 'gi'))) {
    const to = recipientOf(body.slice(0, m.index).replace(/\b(?:takes?|taking|suffers?)\s*$/i, ''));
    at(`The target takes ongoing ${m[1]} ${m[2]}damage ${clock?.phrase?.startsWith('(save') || !clock ? '(save ends)' : clock.phrase}.`.replace(/\s+/g, ' '), to);
  }
  // Forced movement.
  for (const m of live(body, new RegExp(`\\b(push|pull|slide)(?:es|s|ing)?\\s+((?:[a-z'-]+\\s+){0,8}?)(?:up to\\s+)?${N}\\s+squares?\\b`, 'gi'))) {
    const to = recipientAfter(m[2]);
    at(`You ${m[1].toLowerCase()} the target ${num(m[3])} squares.`, to);
  }
  for (const m of live(body, new RegExp(`\\b(push|pull|slide)(?:es|s|ing)?\\s+((?:[a-z'-]+\\s+){0,8}?)a number of squares equal to ((?:\\d+\\s*\\+\\s*)?your\\s+(?:${ABIL})\\s+modifier)`, 'gi'))) {
    at(`You ${m[1].toLowerCase()} the target a number of squares equal to ${m[3]}.`, recipientAfter(m[2]));
  }
  for (const m of live(body, new RegExp(`\\b(?:is|are|be)\\s+(pushed|pulled|slid)\\s+(?:up to\\s+)?${N}\\s+squares?`, 'gi'))) {
    const verb = m[1].toLowerCase() === 'pushed' ? 'push' : m[1].toLowerCase() === 'pulled' ? 'pull' : 'slide';
    at(`You ${verb} the target ${num(m[2])} squares.`, recipientOf(body.slice(0, m.index)));
  }
  // Moving oneself or an ally: "you can shift 2 squares", "each ally can shift 1 square", "teleport the target 3 squares".
  for (const m of live(body, new RegExp(`\\b(shift|teleport)s?\\s+(?:up to\\s+)?${N}\\s+squares?\\b`, 'gi'))) {
    const before = body.slice(0, m.index).replace(/\b(?:can|may|then|immediately|also|each)\s*$/i, '').replace(/\b(?:can|may|then|immediately|also)\s*$/i, '');
    const to = recipientOf(before);
    at(`You ${m[1].toLowerCase()} ${num(m[2])} squares.`, to);
  }
  for (const m of live(body, new RegExp(`\\bshifts?\\s+(?:up to\\s+)?(your|its|his or her|their)\\s+(half\\s+)?speed\\b`, 'gi'))) {
    at(`You shift ${m[2] ? 'half your' : 'your'} speed.`, m[1].toLowerCase() === 'your' ? 'self' : recipientOf(body.slice(0, m.index)));
  }
  for (const m of live(body, new RegExp(`\\bteleports?\\s+(${OBJ})\\s+(?:up to\\s+)?${N}\\s+squares?`, 'gi'))) {
    at(`You teleport the target ${num(m[2])} squares.`, recipientAfter(m[1]));
  }
  // Healing and temporary hit points.
  for (const m of live(body, /\bregains?\s+hit points as if (?:you|it|he or she|they|the (?:ally|target|creature)|that (?:ally|creature))\s+(?:had\s+)?spent\s+(a|one|two)\s+healing surges?/gi)) {
    at(`You regain hit points as if you had spent ${m[1].toLowerCase() === 'two' ? 'two healing surges' : 'a healing surge'}.`, recipientOf(body.slice(0, m.index)));
  }
  for (const m of live(body, /\b(?:can\s+|may\s+)?spends?\s+a healing surge\b(?!\s+(?:but|and)\s+regains? no)/gi)) {
    const before = body.slice(0, m.index);
    if (/\b(?:without|no|not|n't|cannot|instead of)\s*$/i.test(before) || /\bwithout spending\b/i.test(body)) continue;
    at('You can spend a healing surge.', recipientOf(before));
  }
  for (const m of live(body, /\bregains?\s+(\d+(?:d\d+)?(?:\s*\+\s*\d+)?)\s+(?:additional\s+|extra\s+)?hit points\b/gi)) {
    at(`You regain ${m[1]} hit points.`, recipientOf(body.slice(0, m.index)));
  }
  for (const m of live(body, new RegExp(`\\bregains?\\s+(?:additional\\s+|extra\\s+)?hit points equal to ((?:\\d+\\s*\\+\\s*)?(?:your|one-half your|half your|twice your|its|his or her)\\s+(?:(?:${ABIL})\\s+modifier|level|healing surge value)(?:\\s*\\+\\s*(?:\\d+|your\\s+(?:${ABIL})\\s+modifier))?)`, 'gi'))) {
    at(`You regain hit points equal to ${m[1].replace(/\b(?:its|his or her)\b/i, 'your')}.`, recipientOf(body.slice(0, m.index)));
  }
  // The tail of a heal the compiler split off ("…and regains 3d6 additional hit points" → "3d6 additional hit points"):
  // an amount of healing with no subject left — the player aims it.
  { const m = /^\s*(\d+d\d+(?:\s*\+\s*\d+)?|\d+)\s+(?:additional\s+|extra\s+)?hit points\.?\s*$/i.exec(body); if (m) at(`You regain ${m[1]} hit points.`, 'any'); }
  for (const m of live(body, /\bgains?\s+(\d+)\s+temporary hit points\b/gi)) {
    at(`You gain ${m[1]} temporary hit points.`, recipientOf(body.slice(0, m.index)));
  }
  for (const m of live(body, new RegExp(`\\b(?:gains?|receives?)\\s+temporary hit points equal to ((?:\\d+\\s*\\+\\s*)?(?:your|one-half your|half your|twice your)\\s+(?:(?:${ABIL})\\s+modifier|level)(?:\\s*\\+\\s*(?:\\d+|your\\s+(?:${ABIL})\\s+modifier))?)`, 'gi'))) {
    at(`You gain temporary hit points equal to ${m[1]}.`, recipientOf(body.slice(0, m.index)));
  }
  // Bonuses and penalties: "gain a +2 power bonus to AC", "grants each ally a +1 bonus to attack rolls", "takes a -2 penalty to …".
  const BTYPE = '(?:power|item|untyped|morale|insight|feat|racial|enhancement|shield|proficiency)';
  for (const m of live(body, new RegExp(`\\b(gains?|gets?|has|have|takes?|receives?|grants?|gives?|suffers?)\\s+(?:((?:[a-z'-]+\\s+){1,8}?))?an?\\s+([+\\-\\u2212\\u2013]?)(\\d+)\\s+(${BTYPE}\\s+)?(bonus|penalty)\\s+to\\s+([^.;]+)`, 'gi'))) {
    const verb = m[1].toLowerCase();
    const giving = verb.startsWith('grant') || verb.startsWith('give');
    if (!giving && m[2]) continue; // "gains X a +2 …" is not a phrase; "takes it a …" neither
    if (m[4] === '0') continue;
    if (NEGATED.test(body.slice(0, m.index))) continue;
    const to = giving ? recipientAfter(m[2] ?? '') : recipientOf(body.slice(0, m.index));
    const penalty = m[6].toLowerCase() === 'penalty';
    const type = m[5] ? m[5].toLowerCase() : '';
    // What the line says the bonus is to, with its "against / while / when …" restriction: the grammar reads it whole
    // or no offer is made (a bonus wider than its text is a wrong offer). The next clause is not the bonus's.
    const full = m[7].trim();
    const cut = full.split(/,\s+(?:and|or|but)\s+(?=(?:you|the|it|each|one|an?|your|its|all|any)\b)|,\s+(?=(?:you|the target|it|each|one)\b)/i)[0].trim();
    const head = penalty ? `The target takes a -${m[4]} ${type}penalty to` : `You gain a +${m[4]} ${type}bonus to`;
    for (const t of new Set([full, cut])) at(`${head} ${t}${clockOf(t) ? '' : ` ${clockOr('until the end of your next turn')}`}.`.replace(/\s+/g, ' '), to, !clock);
  }
  // Combat advantage.
  for (const m of live(body, /\bgrants?\s+combat advantage\b/gi)) {
    at(`The target grants combat advantage ${clockOr('until the end of your next turn')}.`, recipientOf(body.slice(0, m.index)), !clock);
  }
  for (const m of live(body, new RegExp(`\\b(?:gain|gains|have|has)\\s+combat advantage against\\s+(${OBJ})`, 'gi'))) {
    at(`The target grants combat advantage ${clockOr('until the end of your next turn')}.`, recipientAfter(m[1]), !clock);
  }
  // Resistance and vulnerability.
  for (const m of live(body, new RegExp(`\\b(?:gains?|has|have|gets?)\\s+resist\\s+(\\d+)\\s+(?:to\\s+)?((?:all|${TYPE})(?:\\s+(?:and|or)\\s+(?:${TYPE}))*)(?:\\s+damage)?`, 'gi'))) {
    at(`You gain resist ${m[1]} ${m[2].toLowerCase()} ${clockOr('until the end of your next turn')}.`, recipientOf(body.slice(0, m.index)), !clock);
  }
  for (const m of live(body, new RegExp(`\\b(?:gains?|has|have|gets?|is|becomes?)\\s+vulnerable\\s+(\\d+)\\s+(?:to\\s+)?(all|${TYPE})`, 'gi'))) {
    at(`The target gains vulnerable ${m[1]} ${m[2].toLowerCase()} ${clockOr('until the end of your next turn')}.`, recipientOf(body.slice(0, m.index)), !clock);
  }
  return out;
}

/** "you take 5 damage" is the user's; "deals 5 damage to each ally" an ally's; everything else the power's targets. */
function damageRecipient(body: string, m: RegExpMatchArray): SuggestionTo {
  const verb = m[1].toLowerCase();
  if (verb.startsWith('take') || verb.startsWith('suffer')) return recipientOf(body.slice(0, m.index));
  const after = (m[m.length - 1] ?? '').toLowerCase();
  const to = /^\s*to\s+(.*)$/.exec(after);
  if (to) return recipientAfter(to[1]);
  return 'targets';
}

const CLOCK_LABEL: Record<string, string> = {
  saveEnds: 'save ends', eont: 'until the end of your next turn', sont: 'until the start of your next turn',
  eotnt: 'until the end of its next turn', sotnt: 'until the start of its next turn', encounter: 'until the end of the encounter',
  thisTurn: 'until the end of this turn', permanent: 'no clock', stance: 'while the stance lasts',
};
const clockLabel = (d: unknown): string => typeof d === 'string' ? (CLOCK_LABEL[d] ?? d) : d && typeof d === 'object' && 'kind' in d ? 'as printed' : '';
const ABBR: Record<string, string> = { str: 'Str', con: 'Con', dex: 'Dex', int: 'Int', wis: 'Wis', cha: 'Cha' };
const APPLIES: Record<string, string> = { attack: 'attack rolls', damage: 'damage rolls', save: 'saving throws', skill: 'skill checks', ability: 'ability checks', speed: 'speed', defense: 'defenses', initiative: 'initiative' };
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function amountLabel(d: { dice?: string; weaponDice?: number; ability?: string; flat?: number; abilityFactor?: number }): string {
  const parts: string[] = [];
  if (d.weaponDice) parts.push(`${d.weaponDice}[W]`);
  if (d.dice) parts.push(d.dice.replace(/\+/g, ' + '));
  if (d.flat) parts.push(String(d.flat));
  if (d.ability) parts.push(`${d.abilityFactor === 0.5 ? '½ ' : d.abilityFactor === 2 ? '2 × ' : ''}${ABBR[d.ability] ?? d.ability} mod`);
  return parts.join(' + ') || '0';
}

/** The button's words for one effect. */
export function suggestionLabel(e: Effect): string {
  const withClock = (s: string, d: unknown) => { const c = clockLabel(d); return c ? `${s} (${c})` : s; };
  switch (e.kind) {
    case 'condition': return withClock(cap(e.condition), e.duration);
    case 'saveGroup': return `${[...e.conditions.map(cap), ...(e.ongoing ? [`ongoing ${e.ongoing.amount}${e.ongoing.type && e.ongoing.type !== 'untyped' ? ` ${e.ongoing.type}` : ''}`] : [])].join(' + ')} (save ends${e.ongoing || e.conditions.length > 1 ? ' both' : ''})`;
    case 'damage': { const t = e.damage.type?.length ? ` ${e.damage.type.join('/')}` : ''; return `${amountLabel(e.damage)}${t} damage`; }
    case 'ongoing': return `Ongoing ${e.amount}${e.ability ? ` + ${ABBR[e.ability]}` : ''}${e.type && e.type !== 'untyped' ? ` ${e.type}` : ''} damage (save ends)`;
    case 'forcedMove': return `${cap(e.move)} ${typeof e.squares === 'number' ? e.squares : e.squares === 'any' ? '' : e.squares}${e.ability ? ` + ${ABBR[e.ability]}` : ''} square${e.squares === 1 ? '' : 's'}`.replace(/\s+/g, ' ');
    case 'shift': case 'teleport': return `${cap(e.kind)} ${typeof e.squares === 'number' ? `${e.squares} square${e.squares === 1 ? '' : 's'}` : e.squares === 'halfSpeed' ? 'half speed' : e.squares === 'speed' ? 'speed' : ''}`.trim();
    case 'knockProne': return 'Knock prone';
    case 'heal': {
      if (e.surge && e.noSurgeSpent) return `Regain HP as a surge${e.surgeCount && e.surgeCount > 1 ? ` ×${e.surgeCount}` : ''} (no surge spent)`;
      if (e.surge) return 'Spend a healing surge';
      const amt = amountLabel({ dice: e.dice, flat: e.amount, ability: e.ability, abilityFactor: e.abilityFactor }) + (e.level ? ` + ${e.level === 0.5 ? '½ ' : ''}level` : '');
      if (e.tempHp) return `${e.tempHp} temporary HP`;
      return e.asTempHp ? `${amt.replace(/^0 \+ /, '')} temporary HP` : `Regain ${amt.replace(/^0 \+ /, '')} HP`;
    }
    case 'gainSurge': return 'Regain a healing surge';
    case 'mark': return withClock('Marked', e.duration);
    case 'grantCA': return withClock('Grants combat advantage', e.duration);
    case 'resist': case 'vulnerable': {
      const r = e as { value?: number; ability?: string; type?: string; duration?: unknown };
      const amt = r.ability ? amountLabel({ flat: r.value, ability: r.ability }) : String(r.value ?? '');
      return withClock(`${e.kind === 'resist' ? 'Resist' : 'Vulnerable'} ${amt} ${r.type ?? ''}`.replace(/\s+/g, ' ').trim(), r.duration);
    }
    case 'defenseBonus': { const w = Array.isArray(e.which) ? e.which.map(x => x.toUpperCase() === 'AC' ? 'AC' : cap(x)).join(', ') : e.which === 'all' ? 'all defenses' : String(e.which); return withClock(`${e.value >= 0 ? '+' : ''}${e.value} to ${w}`, e.duration); }
    case 'attackBonus': return withClock(`${e.value >= 0 ? '+' : ''}${e.value} to attack rolls`, e.duration);
    case 'attackPenalty': return withClock(`${e.value} to attack rolls`, e.duration);
    case 'modifier': { const m = e.modifier as { value?: number; applies?: string }; return withClock(`${(m.value ?? 0) >= 0 ? '+' : ''}${m.value ?? ''} to ${APPLIES[m.applies ?? ''] ?? m.applies ?? 'rolls'}`, e.duration); }
    case 'saveModifier': return withClock('Saving throw modifier', (e as { duration?: unknown }).duration);
    default: return e.kind;
  }
}

const HEAD_WHO_SELF = new Set(['self']);
const ALLY_WHO = /ally|allies|Ally|Allies/;
function toOfWho(who: string | undefined): SuggestionTo {
  if (!who || who === 'target' || who === 'primaryTarget') return 'targets';
  if (HEAD_WHO_SELF.has(who)) return 'self';
  if (ALLY_WHO.test(who)) return 'ally';
  if (/enem|Enem|Target|target/.test(who)) return 'targets';
  return 'any';
}

/** One effect as a one-tap offer, or null when a tap cannot carry it. */
function offer(e: Effect, to: SuggestionTo | null, needsClock: boolean): Omit<NoteSuggestion, 'key'> | null {
  if (!HANDY.has(e.kind)) return null;
  if (e.kind === 'heal' && e.ofDamage) return null;
  if (e.kind === 'damage' && (e.damage.per || e.damage.alternates?.length)) return null;
  const recipient = to ?? toOfWho((e as { who?: string }).who);
  const { who: _who, except: _except, prefer: _prefer, ...rest } = e as Effect & { who?: unknown; except?: unknown; prefer?: unknown };
  const effect = { ...rest, who: 'target' } as Effect;
  if (effect.kind === 'saveGroup' && !effect.conditions.length) return null;
  // "against the target" binds the POWER's target; `ApplyEffect` carries only the recipient, which would stand in
  // for it (a +2 against the target given to an ally would be a +2 against the ally). Not offered.
  if (JSON.stringify(effect).includes('"from":"target"')) return null;
  // A +0 (a bonus the card scales from zero) changes nothing.
  const scaled = 'ability' in effect && !!effect.ability;
  if ((!scaled && 'value' in effect && effect.value === 0) || (effect.kind === 'modifier' && (effect.modifier as { value?: number }).value === 0)) return null;
  if (effect.kind === 'heal' && !effect.surge && !effect.amount && !effect.dice && !effect.tempHp && !effect.ability && !effect.level && !effect.surgeCount) return null;
  if (effect.kind === 'damage' && /^0?$/.test(effect.damage.dice ?? '') && !effect.damage.flat && !effect.damage.ability && !effect.damage.weaponDice) return null;
  const pick = needsClock && CLOCKED.has(e.kind);
  const label = suggestionLabel(pick ? ({ ...effect, duration: undefined } as unknown as Effect) : effect);
  return { label, effect, to: recipient, ...(pick ? { needsClock: true } : {}) };
}

/**
 * The by-hand offers for one noted line. Zero or more; never throws. The grammar's own read of each sentence comes
 * first (exact), then the phrases it would not read whole, each rewritten into the sentence it does read.
 */
export function suggestFromNote(text: string | null | undefined, ctx: NoteSuggestionCtx = {}): NoteSuggestion[] {
  if (!text || !text.trim()) return [];
  const bare = text.replace(/^\s*trigger not understood:\s*/i, '').replace(/\s*\((?:a |an |the )?[a-z ,'-]*(?:no clock|not read|unread|with no [a-z ]+)\)\s*$/i, '');
  // The engine's noted lines arrive without their full stop; the grammar reads a sentence (and a pair of them) whole.
  const clean = /[.!?)]\s*$/.test(bare) ? bare : `${bare.trimEnd()}.`;
  const pctx = { who: 'effect' as const, ...(ctx.keywords ? { keywords: ctx.keywords } : {}), ...(ctx.sourceLabel ? { sourceLabel: ctx.sourceLabel } : {}), ...(ctx.markFeature ? { markFeature: ctx.markFeature } : {}) };
  const found: Array<Omit<NoteSuggestion, 'key'>> = [];
  const add = (o: Omit<NoteSuggestion, 'key'> | null) => { if (o) found.push(o); };
  const sentences = clean.split(SPLIT_AFTER_DOT_BANG_SEMI_CAP).map(s => s.trim()).filter(Boolean);
  // A line of several sentences first reads whole: "…gains resistance to all damage until the end of your next turn.
  // The resistance equals your Constitution modifier." is one change, and neither sentence says it alone.
  if (sentences.length > 1 && !sentences.some(x => DESCRIPTIVE.test(x))) {
    try { for (const e of parseEffectText(stripHeads(clean), pctx).effects) add(offer(e, null, false)); } catch { /* fail closed */ }
  }
  for (const sentence of sentences) {
    if (DESCRIPTIVE.test(sentence)) continue;
    // 1. The grammar's own read of the sentence with its "if / when …" head taken off (exact where it reads). The head
    //    is what made the line unreadable; read with it, the grammar could answer the head's own words.
    try { for (const e of parseEffectText(stripHeads(sentence), pctx).effects) add(offer(e, null, false)); } catch { /* fail closed */ }
    // 2. Each phrase that names a change, as the sentence the grammar reads.
    for (const c of spot(sentence)) {
      try {
        const r = parseEffectText(c.sentence, pctx);
        if (r.notAutomated.length) continue;
        for (const e of r.effects) add(offer(e, c.to, !!c.needsClock));
      } catch { /* fail closed */ }
    }
  }
  // One offer per change: the grammar's whole-sentence read wins over a phrase read of the same change.
  const seen = new Set<string>();
  const out: NoteSuggestion[] = [];
  // A condition one shared save already carries ("dazed and takes ongoing 5 (save ends both)") is not offered alone.
  const grouped = new Set(found.flatMap(o => o.effect.kind === 'saveGroup' ? o.effect.conditions.map(c => `${o.to}|${c}`) : []));
  for (const o of found) {
    if (o.effect.kind === 'condition' && grouped.has(`${o.to}|${o.effect.condition}`)) continue;
    const sig = JSON.stringify([o.to, o.effect]);
    const loose = JSON.stringify(o.effect);
    const shown = `${o.to}|${o.label}`;
    const { duration: _d, ...shape } = o.effect as Effect & { duration?: unknown };
    const clockless = `${o.to}|${JSON.stringify(shape)}`;
    if (seen.has(sig) || seen.has(loose) || seen.has(shown) || (o.needsClock && seen.has(clockless))) continue;
    seen.add(sig); seen.add(loose); seen.add(shown); seen.add(clockless);
    out.push({ key: `s${out.length}`, ...o });
  }
  return out;
}

/** The suggestion's effect on the clock the player picked (a line printed without one). */
export function withClock(s: NoteSuggestion, word: DurationWord): Effect {
  const e = s.effect as Effect & { duration?: unknown };
  if (!CLOCKED.has(e.kind)) return e;
  return { ...e, duration: word } as Effect;
}

/** A by-hand command's effect is one an offer could carry — the host's check on a seat's `ApplyEffect`. */
export function isHandyEffect(e: Effect): boolean {
  return HANDY.has(e.kind);
}

/** An effect that only helps the creature it lands on: a seat may put it on its own side without the DM. */
export function isHelpfulEffect(e: Effect): boolean {
  switch (e.kind) {
    case 'heal': return !e.noHitPoints;
    case 'gainSurge': case 'shift': case 'teleport': case 'stabilize': return true;
    case 'defenseBonus': case 'attackBonus': case 'resist': return (e.value ?? 0) > 0;
    case 'modifier': return ((e.modifier as { value?: number }).value ?? 0) > 0;
    default: return false;
  }
}
