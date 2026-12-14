/**
 * The Monster Manual 3 stat block for a CHARACTER — the model the sheet's stat block page renders and the plain
 * text it copies (0.8.312, a user on the 4e Discord: "MM3 monster sheets have a very specific design … Is it
 * possible to make a character sheet that mimics that design"). Everything that decides what a line SAYS lives
 * here, once, with no Vue in it, so the rendered block and the copied text cannot disagree and both are
 * unit-tested from Node (tests/unit/mm3-block.test.ts). The component only lays it out.
 *
 * The book's grammar, as a PC block:
 *   Name                                Level N Race Class
 *   Medium natural humanoid (race), theme          Heroic tier
 *   HP 25; Bloodied 12                  Initiative +1
 *   AC 12, Fortitude 12, Reflex 12, Will 10   Perception 17 (passive)
 *   Speed 6                             Low-light vision
 *   Healing Surges 9; Surge Value 6
 *   Action Points 1
 *   TRAITS / STANDARD ACTIONS / MOVE ACTIONS / MINOR ACTIONS / FREE ACTIONS / TRIGGERED ACTIONS
 *   ⚔ Melee Basic Attack (Weapon) ✦ At-Will
 *     Attack: Melee weapon (one creature); +3 vs. AC
 *     Hit: 1d8 damage.
 *   Skills Athletics +5, …
 *   Str 10 (+0)   Dex 12 (+1)   Wis 10 (+0)
 *   Con 10 (+0)   Int 10 (+0)   Cha 10 (+0)
 *   Alignment Unaligned   Languages Common
 *   Equipment Longsword, Light Shield
 */
import { actionTypeWord } from './actionType.js';

/** The card fields the block reads — a structural subset of PowerCardData (cards/PowerCardV3.vue). */
export interface Mm3Card {
  name: string;
  usage?: string | null;
  actionType?: string | null;
  attackType?: string | null;
  attack?: string | null;
  target?: string | null;
  hit?: string | null;
  miss?: string | null;
  effect?: string | null;
  special?: string | null;
  trigger?: string | null;
  requirement?: string | null;
  keywords?: string[];
  computedAttack?: string | null;
  computedHit?: string | null;
  powerId?: string | null;
  extraLines?: Array<{ key: string; label: string; text: string; header?: boolean; rider?: boolean }>;
}

export interface StatBlockPower {
  card: Mm3Card;
  usage: 'at-will' | 'encounter' | 'daily' | 'utility' | 'other';
  /** A melee or ranged BASIC attack (the circled icon in the book), or a card usable as one. */
  basic?: 'melee' | 'ranged' | null;
}

/** 0.8.314: the player's own edits to the generated block — lines hidden, lines reworded. Keys come
 *  from `traitKey`/`powerKey`/`powerTextKey`; nothing else may key into it, so a rebuilt block finds its edits
 *  again. Saved on the character document under `statBlockOverrides`. */
export interface Mm3Overrides {
  /** Keys the player switched off. */
  hidden?: string[];
  /** Keys the MM3 filter dropped that the player put back. */
  shown?: string[];
  /** Key → the player's own wording. */
  text?: Record<string, string>;
}

/** What the filters need beyond the power itself: the player's overrides, and the names of the feats, items and
 *  features that might have INVESTED in a generic basic attack (Bull Rush, Grab, Melee Basic Attack). */
export interface Mm3Context {
  overrides?: Mm3Overrides;
  /** The feat and item NAMES the character spent something on — "Bull Rush Expertise", "Githyanki Silver
   *  Longsword". NAMES only: feature TEXT mentions "melee basic attack" constantly ("you make a melee basic
   *  attack against it"), and matching on that printed a second melee basic for half the classes in the game. */
  investment?: string[];
  /** The character's level, so a tier they have REACHED is not stripped out of a power's text. */
  level?: number | null;
}

export interface CharacterStatBlockData {
  name: string;
  level: number;
  tier: string;
  race: string | null;
  className: string | null;
  size: string | null;
  theme?: string | null;
  paragonPath?: string | null;
  epicDestiny?: string | null;
  alignment?: string | null;
  languages: string[];
  hp: number;
  bloodied: number;
  surges: number;
  surgeValue: number;
  powerPoints?: number | null;
  ac: number; fort: number; ref: number; will: number;
  speed: number | string;
  initiativeStr: string;
  passivePerception: number;
  passiveInsight: number;
  resistances: Array<{ type: string; value: number; kind: 'resist' | 'vulnerable' }>;
  abilities: Array<{ name: string; total: number; modStr: string }>;
  skills: Array<{ name: string; totalStr: string; trained: boolean }>;
  traits: Array<{ label: string; items: Array<{ name: string; detail?: string }> }>;
  feats: Array<{ name: string }>;
  equipment: Array<{ name: string; slot?: string | null }>;
  powers: StatBlockPower[];
  /** A beast companion built from its card prints its own header lines (SB1). */
  typeLine?: string;
  kindLine?: string;
  /** The book's right-hand column — senses beside Perception, action points, a saving-throw bonus. */
  senses?: string[];
  actionPoints?: number | null;
  savingThrowBonus?: number | null;
  /** 0.8.314: the player's hide/reword edits, and the investment haystack the generic-basic filter reads. */
  overrides?: Mm3Overrides;
  investment?: string[];
}

/** The filter context a block carries with it — so every caller (component, plain text, print) filters alike. */
export function contextOf(data: CharacterStatBlockData): Mm3Context {
  return { overrides: data.overrides, investment: data.investment, level: data.level };
}

export type Mm3Band = 'standard' | 'move' | 'minor' | 'free' | 'trigger';
export const MM3_BANDS: Array<{ key: Mm3Band; label: string }> = [
  { key: 'standard', label: 'Standard Actions' },
  { key: 'move', label: 'Move Actions' },
  { key: 'minor', label: 'Minor Actions' },
  { key: 'free', label: 'Free Actions' },
  { key: 'trigger', label: 'Triggered Actions' },
];
const USAGE_RANK: Record<StatBlockPower['usage'], number> = { 'at-will': 0, encounter: 1, daily: 2, utility: 3, other: 4 };

// ─────────────────────────────────────────────────────────────────────────────
// 0.8.314 — what an MM3 block LEAVES OUT (4e Discord, on a Hobgoblin Warlock 5)
//
//   "the MM3 sheet should have a lot of that information baked in. Like a Hobgoblin might get a +2 racial bonus
//    to athletics, but that should be only visible in the Athletics skill score … don't list what happens at
//    different levels … It should just present information necessary to run the character in an adventure at
//    the current level."
//
// So a trait line is dropped when every clause of its text is already SOMEWHERE ELSE on the block: a flat bonus
// to a number the block prints, a power the action bands list, a choice made at character creation, a
// proficiency (a character at the table is presumed proficient with what it carries), or an ability
// substitution (which the attack line's computed number already carries). Everything else — an aura, a
// conditional bonus, concealment on a move, a resistance, a pact-wide rider — is an at-table rule and stays.
// The classifier is a pure function over the TEXT, not a list of trait names, so it works for every race and
// class in the compendium; tests/unit/mm3-block.test.ts pins it against a user's fourteen.
// ─────────────────────────────────────────────────────────────────────────────

/** Stable ids for the player's hide/reword edits. A power keeps its compendium id where it has one, so renaming
 *  nothing breaks; a trait is keyed by its band label and name. */
export function powerKey(p: StatBlockPower): string {
  // The compendium id alone collides: the SwapWeapon and dual-wield variants of one power are two cards with
  // the same powerId, and hiding one hid both. The printed name is what tells them apart.
  return `power:${p.card.powerId ?? ''}|${p.card.name}`;
}
export function traitKey(source: string, name: string): string { return `trait:${source}:${name}`; }
export function powerTextKey(p: StatBlockPower, field: 'hit' | 'effect'): string { return `${powerKey(p)}#${field}`; }

export type TraitDropReason = 'stat-bonus' | 'power-grant' | 'build-choice' | 'proficiency' | 'ability-swap' | 'own-power' | 'basic-attack-note' | 'shown-in-senses';
export interface TraitVerdict { keep: boolean; reason?: TraitDropReason }

/** The skills the block prints in its Skills line — a bonus to one of these is already in that number. */
const SKILL_NAMES = ['acrobatics', 'arcana', 'athletics', 'bluff', 'diplomacy', 'dungeoneering', 'endurance', 'heal', 'history', 'insight', 'intimidate', 'nature', 'perception', 'religion', 'stealth', 'streetwise', 'thievery'];
/** Every number the block already shows. A bonus to anything NOT here (attack rolls, damage rolls, a save
 *  against a condition) is a rule you still have to remember at the table, so it stays. */
const SHOWN_STATS = new Set([
  ...SKILL_NAMES,
  'initiative', 'speed', 'hit points', 'hp', 'maximum hit points', 'healing surges', 'healing surge value',
  'surge value', 'surges', 'ac', 'armor class', 'fortitude', 'reflex', 'will', 'defense', 'defenses',
  'all defenses', 'saving throws', 'saving throw', 'passive perception', 'passive insight',
  'will defense', 'fortitude defense', 'reflex defense', 'ac defense',
]);
const ABILITY_WORDS = 'str(?:ength)?|con(?:stitution)?|dex(?:terity)?|int(?:elligence)?|wis(?:dom)?|cha(?:risma)?';

/** A clause that names a moment ("while you wield a shield", "if no ally is nearer") is an at-table rule even
 *  when it also grants a flat number — that is exactly Phalanx Soldier and Prime Shot. */
const CONDITIONAL_RE = /\b(?:if|when|whenever|while|until|unless|against|adjacent|instead|each time|as long as|once per|bloodied)\b/i;
/** "+2 to initiative", "Gain a +2 racial bonus to Athletics.", "You gain a +1 bonus to your Will defense" */
const FLAT_BONUS_RE = /^(?:you\s+)?(?:gain|get|have|receive|enjoy)?\s*(?:an?\s+)?\+\d+\s*(?:[a-z]+\s+){0,2}?(?:bonus\s+)?(?:to|on)\s+(?:your\s+)?(.+)$/i;
/** "You have the hobgoblin discipline power", "Gain the chromatic bolt and accursed affinity powers" */
/** The object has to be a NAMED power — "you can use this power only once per round" grants nothing. */
/** …and "power" has to mean a card. "You gain the power to see through illusions" is the English idiom: the
 *  block has no such card to point at, so that line is the only place the rule is written down. */
const POWER_GRANT_RE = /\b(?:have|has|gain|gains|know|knows|acquire)\s+(?:the\s+|an?\s+)?(?!this\b|that\b|these\b|those\b|it\b|its\b|such\b|any\b|each\b|either\b|both\b|your\b|another\b|(?:the\s+|an?\s+)?powers?\b)[A-Za-z0-9'’\- ,]{2,60}?\s*\bpowers?\b(?!\s+to\s+[a-z])/i;
/** "Use eldritch blast as an at-will power and as a basic attack." */
const USE_AS_RE = /\buse\s+[^.;]{1,60}?\bas\s+an?\s+(?:at-?\s?will|encounter|daily|basic\s+attack|melee\s+basic\s+attack|ranged\s+basic\s+attack)\b/i;
/** "Choose a benefit; …", "When you take this power, you determine whether …", "You can choose this power …" */
const BUILD_CHOICE_RE = /^(?:when\s+you\s+(?:create|first\s+create|make|take|gain|select|choose|build)\b[^,.]{0,60},\s*)?(?:you\s+)?(?:can\s+|may\s+|must\s+)?(?:choose|select|pick|determine)\b/i;
const BUILD_CHOICE_ANYWHERE_RE = /\bwhen\s+you\s+(?:create|first\s+create)\s+(?:your\s+)?character\b|\bthis\s+choice\s+(?:remains|is\s+permanent|cannot)\b|\bthroughout\s+the\s+character'?s?\s+life\b/i;
/** "You can choose to reroll any attack roll" is a thing you DO at the table, not a menu. */
const CHOICE_TO_VERB_RE = /\bchoos(?:e|es|ing)\s+to\s+[a-z]/i;
/** The choice happened while building the character, not at the table. */
const CREATION_MARKER_RE = /\bwhen\s+you\s+(?:create|first\s+create|make|take|gain|select|choose|build)\b|\bat\s+(?:1st|first)\s+level\b|\bat\s+character\s+creation\b|\bchoose\s+this\s+(?:power|feat|feature|option)\b/i;
/** …or the thing being chosen is a build noun — a pact, a benefit, a fighting style, a domain. "Choose a
 *  target within 5 squares" names none of these and stays. */
const CHOICE_OBJECT_RE = /\b(?:choose|select|pick)\s+(?:one\s+of\s+(?:the\s+following\s+)?)?(?:an?|the|your|one|two)?\s*(?:[a-z]+\s+){0,2}?(?:benefits?|pacts?|options?|features?|talents?|styles?|builds?|specializations?|paths?|domains?|deit(?:y|ies)|disciplines?|schools?|traditions?|aspects?|choices?|packages?)\b/i;
/** A clause that is nothing but an action type or a usage word — the tail of "Use divine challenge as an
 *  at-will power; minor action." It says nothing on its own, so it belongs to the clause before it. */
const BARE_ACTION_FRAGMENT_RE = /^(?:(?:a\s+|an\s+)?(?:minor|move|standard|free|immediate\s+(?:interrupt|reaction)|opportunity|no)\s+action|at-?\s?will|encounter|daily|at-?\s?will\s+power|encounter\s+power|daily\s+power)$/i;
/** The verbs that hand you something. Used with the block's own power names for grants that never say the
 *  word "power" at all ("You gain either Cloud of Darkness or Darkfire"). */
const GRANT_VERB_RE = /\b(?:gain|gains|have|has|know|knows|acquire|acquires)\b/i;
const PROFICIENCY_RE = /\b(?:gain|gains|have|has|are|is|become)\s+(?:\w+\s+){0,2}?proficien(?:t|cy)\b/i;
/** "Use CHA for Eldritch Strike", "You use charisma as your key ability with Eldritch Strike." */
const ABILITY_SWAP_RE = new RegExp(`\\buse\\s+(?:your\\s+)?(?:${ABILITY_WORDS})\\b[^.;]{0,80}?\\b(?:for|instead\\s+of|in\\s+place\\s+of|rather\\s+than|as\\s+your\\s+key\\s+ability|as\\s+the\\s+ability)\\b`, 'i');
/** "This power counts as a melee basic attack.", "Can be used as a ranged basic attack." */
export const BASIC_ATTACK_NOTE_RE = /\b(?:counts?|can\s+be\s+used|may\s+be\s+used|usable)\s+as\s+an?\s+(?:melee\s+|ranged\s+)?basic\s+attack\b/i;

const normName = (s: string): string => s.toLowerCase().replace(/[’']/g, "'").replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text as the block reasons about it: HTML out, one line, no trailing whitespace. */
function plain(s: string | null | undefined): string {
  return (s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A trait's text split into the statements it makes: sentences, then the halves of "…; …" and "…, and …".
 *  Elemental Pact is one sentence that grants two powers AND states a rest-by-rest rule; only the split keeps
 *  the rule visible. */
export function clausesOf(text: string): string[] {
  const flat = plain(text);
  if (!flat) return [];
  const sentences = flat.match(/[^.!?]+[.!?]*/g) ?? [flat];
  return sentences
    .flatMap(s => s.split(/;\s*|,\s+and\s+/))
    .map(s => s.replace(/^[\s,;]+|[\s.;,]+$/g, ''))
    .filter(Boolean);
}

/** "Choose Orb of Imposition, Staff of Defense, or Wand of Accuracy." — a menu of NAMED options (each one a
 *  feature, a power or an item in its own right) is a build-time pick whatever nouns it happens to use. Two or
 *  more proper-noun options is the shape; "Choose a target within 5 squares" has none. */
function namesAnOptionList(c: string): boolean {
  const m = /\b(?:choose|select|pick)\s+(?:from\s+|one\s+of\s+|between\s+)?(.+)$/i.exec(c);
  if (!m) return false;
  const options = m[1].split(/\s*,\s*|\s+or\s+/).map(o => o.trim()).filter(Boolean);
  const proper = options.filter(o => /^[A-Z][A-Za-z']*(?:\s+(?:of|the|and|[A-Z][A-Za-z']*))*$/.test(o));
  return proper.length >= 2;
}

/** A menu made while building the character, not a thing you do at the table. */
function isBuildChoice(c: string): boolean {
  if (BUILD_CHOICE_ANYWHERE_RE.test(c)) return true;
  if (!BUILD_CHOICE_RE.test(c)) return false;
  if (CHOICE_TO_VERB_RE.test(c)) return false;
  return CREATION_MARKER_RE.test(c) || CHOICE_OBJECT_RE.test(c) || namesAnOptionList(c);
}

/** Is this one statement already carried somewhere else on the block? Returns the reason, or null to keep.
 *  `ctx.powerNames` lets the grant reader catch a grant that never says the word "power" — "You gain either
 *  Cloud of Darkness or Darkfire" only reads as a grant because those two ARE cards on this block. */
export function classifyClause(clause: string, ctx: { powerNames?: string[] } = {}): TraitDropReason | null {
  const c = plain(clause).replace(/[.!?]+$/, '').trim();
  if (!c) return null;
  if (isBuildChoice(c)) return 'build-choice';
  if (BASIC_ATTACK_NOTE_RE.test(c)) return 'basic-attack-note';
  // A clause that names a MOMENT is an at-table rule whatever else it says: "When you use a daily power, you
  // gain 5 temporary hit points" grants nothing, it tells you when to count. This guard runs before every
  // grant/proficiency/swap test for exactly that reason.
  if (CONDITIONAL_RE.test(c)) return null;
  if (USE_AS_RE.test(c) || POWER_GRANT_RE.test(c)) return 'power-grant';
  if (GRANT_VERB_RE.test(c) && (ctx.powerNames ?? []).some(n => n.trim().length > 2 && new RegExp(`\\b${escapeRe(normName(n))}\\b`, 'i').test(normName(c)))) return 'power-grant';
  if (PROFICIENCY_RE.test(c)) return 'proficiency';
  if (ABILITY_SWAP_RE.test(c)) return 'ability-swap';
  {
    const m = FLAT_BONUS_RE.exec(c);
    if (m) {
      const targets = m[1]
        .split(/\s*(?:,|\band\b|\bor\b)\s*/)
        .map(t => t.toLowerCase().replace(/\s+(?:checks?|rolls?|scores?)$/, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (targets.length && targets.every(t => SHOWN_STATS.has(t))) return 'stat-bonus';
    }
  }
  return null;
}

/** A user's rule for a Traits band, as a pure function. `ctx.powerNames` are the powers the action bands print —
 *  a trait that only announces one of them (Warlock's Curse, a minor action) is that power's line, not a trait. */
export function classifyTrait(trait: { name: string; detail?: string | null }, ctx: { powerNames?: string[] } = {}): TraitVerdict {
  const name = normName(trait.name);
  if ((ctx.powerNames ?? []).some(p => normName(p) === name)) return { keep: false, reason: 'own-power' };
  const clauses = clausesOf(trait.detail ?? '');
  if (!clauses.length) return { keep: true };
  const reasons = clauses.map(c => classifyClause(c, ctx));
  // "Use divine challenge as an at-will power; minor action." — the tail says nothing on its own, so it goes
  // with the clause it qualifies instead of keeping the whole trait alive.
  for (let i = 1; i < clauses.length; i++) {
    if (reasons[i] === null && reasons[i - 1] !== null && BARE_ACTION_FRAGMENT_RE.test(plain(clauses[i]).replace(/[.!?]+$/, '').trim())) {
      reasons[i] = reasons[i - 1];
    }
  }
  // "Choose …" announces a menu: everything after it lists the options, not an at-table rule (Hobgoblin Choice).
  if (reasons[0] === 'build-choice') return { keep: false, reason: 'build-choice' };
  const firstDrop = reasons.find((r): r is TraitDropReason => r !== null);
  if (reasons.every(r => r !== null) && firstDrop) return { keep: false, reason: firstDrop };
  return { keep: true };
}

// ── Power lines ──────────────────────────────────────────────────────────────

/** A power's text with the other tiers stripped: "Increase damage to 2[W] … at 21st level." and the
 *  "Level 11: …" / "Level 21: …" lines. A level-5 character runs a level-5 number. */
export function stripLevelScaling(text: string | null | undefined, level?: number | null): string | null {
  if (text == null) return text ?? null;
  const original = String(text);
  // A tier the character has REACHED is the number they run; only the tiers above them are noise. With no
  // level in hand (a bare call from a test or a caller that has none) every tier goes, as before.
  const above = (n: number): boolean => level == null || !Number.isFinite(level) || n > level;
  const anyAbove = (s: string): boolean => {
    const ns = [...s.matchAll(/\b(\d+)(?:st|nd|rd|th)\s+level\b/gi)].map(m => Number(m[1]));
    return ns.length > 0 && ns.every(above);
  };
  // The compendium separates a card's lines with a bare \r ("…damage.\rIncrease damage to 2[W]…",
  // "…\rLevel 21: 2[W] …"), not \n — split on every line-break form or no "Level N:" line is ever seen.
  const kept = original
    .split(/\r\n?|\n/)
    .filter(line => {
      const m = /^\s*(?:at\s+)?level\s+(\d+)\s*:/i.exec(line);
      return !m || !above(Number(m[1]));
    })
    .join('\n');
  let out = kept
    // A whole parenthetical that exists only to list the other tiers — "(10 at 11th level, 15 at 21st level)".
    // Removing the sentence from inside one is how "…takes 5 damage (10" happened.
    .replace(/\s*\(([^()]*\bat\s+\d+(?:st|nd|rd|th)\s+level\b[^()]*)\)/gi, (whole, inner: string) => (anyAbove(inner) ? '' : whole))
    // "…, and at 11th level you also gain resist 5 cold." — a tail clause that runs to the end of its sentence.
    .replace(/,\s+and\s+at\s+(\d+)(?:st|nd|rd|th)\s+level\b[^.!?]*/gi, (whole, n: string) => (above(Number(n)) ? '' : whole))
    // The scaling sentences, only where they OPEN a sentence — mid-sentence they are part of a rule.
    .replace(/(^|[.!?]\s+)((?:Increase|Raise)\b[^.!?]*\bat\s+(\d+)(?:st|nd|rd|th)\s+level\b[^.!?]*[.!?]?)/gi,
      (whole, lead: string, _body: string, n: string) => (above(Number(n)) ? lead : whole))
    .replace(/(^|[.!?]\s+)(At\s+(\d+)(?:st|nd|rd|th)\s+level,[^.!?]*[.!?]?)/gi,
      (whole, lead: string, _body: string, n: string) => (above(Number(n)) ? lead : whole))
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .trim();
  // Never hand back a half-eaten parenthetical: if the brackets balanced going in and not coming out, the
  // edit cut through something it should not have, so keep the original words.
  const bal = (s: string): number => (s.split('(').length - s.split(')').length);
  if (bal(original) === 0 && bal(out) !== 0) out = original.replace(/\s+/g, ' ').trim();
  return out;
}

/** Whether the block circles this power as a basic attack, from the card's own words when nothing else said so
 *  ("This power counts as a melee basic attack" — Eldritch Strike). */
export function basicOf(p: StatBlockPower): 'melee' | 'ranged' | null {
  if (p.basic) return p.basic;
  const hay = [p.card.special, ...(p.card.extraLines ?? []).map(l => l.text)].filter(Boolean).join(' ');
  const m = /\b(?:counts?|can\s+be\s+used|may\s+be\s+used|usable)\s+as\s+an?\s+(melee|ranged)\s+basic\s+attack\b/i.exec(hay);
  if (m) return m[1].toLowerCase() as 'melee' | 'ranged';
  if (BASIC_ATTACK_NOTE_RE.test(hay)) return /ranged/i.test(hay) ? 'ranged' : 'melee';
  return null;
}

/** A Special line survives only if it states something you do AT THE TABLE. Eldritch Strike's Special is
 *  entirely "choose at creation" plus "counts as a melee basic attack" — the circle says the second, so the
 *  whole line goes; a "once per round" or "sustain" Special stays. */
export function keepSpecial(text: string | null | undefined, ctx: { powerNames?: string[] } = {}): boolean {
  const clauses = clausesOf(text ?? '');
  if (!clauses.length) return false;
  return !clauses.every(c => classifyClause(c, ctx) !== null);
}

/** The attacks every character has for free. The sheet names them "Bull Rush Attack" / "Grab Attack", the book
 *  "Bull Rush" / "Grab" — match either. */
const GENERIC_BASIC_RE = /^(?:melee basic attack|ranged basic attack|bull rush(?: attack)?|grab(?: attack)?)$/i;

/** Why the MM3 filter left a power off, or null when it prints. "No Bull Rush or Grab unless the
 *  character has spent resources on them via feats or items." A warlock whose melee basic IS Eldritch Strike
 *  prints Eldritch Strike, not "Melee Basic Attack" — but every character still shows one melee and one ranged
 *  basic line, so a generic stays when nothing else covers its mode. */
export function powerLeftOut(p: StatBlockPower, powers: StatBlockPower[], ctx: Mm3Context = {}): 'generic-basic' | 'opportunity-attack' | null {
  const n = p.card.name.trim();
  // (0.8.317): every creature has the opportunity attack, and the book never prints it — off by default,
  // back on from Customize like any other filtered line.
  if (/^opportunity attack$/i.test(n)) return 'opportunity-attack';
  if (!GENERIC_BASIC_RE.test(n)) return null;
  // "Bull Rush Expertise" invests in "Bull Rush Attack" — compare the bare manoeuvre name against the NAMES
  // the character spent something on, on a word boundary. A bare substring match on feature text re-enabled
  // Bull Rush for anyone whose class text happens to say "you can bull rush the target".
  const bare = n.replace(/\s+attack$/i, '');
  const wanted = new RegExp(`\\b${escapeRe(bare)}\\b`, 'i');
  // A NAME, not a sentence: anything long or punctuated as prose is rules text that leaked into the list, and
  // "you can bull rush the target" is not a feat the character bought.
  const looksLikeAName = (v: string) => v.trim().length > 0 && v.trim().length <= 60 && !/[.;:]/.test(v);
  if ((ctx.investment ?? []).some(name => looksLikeAName(name) && wanted.test(name))) return null;
  const mode = /^melee basic attack$/i.test(n) ? 'melee' : /^ranged basic attack$/i.test(n) ? 'ranged' : null;
  if (!mode) return 'generic-basic';
  const covered = powers.some(o => !GENERIC_BASIC_RE.test(o.card.name.trim()) && basicOf(o) === mode);
  return covered ? 'generic-basic' : null;
}

/** The powers the block prints: the player's hide/show edits first, then the MM3 filter. */
export function visiblePowers(powers: StatBlockPower[], ctx: Mm3Context = {}): StatBlockPower[] {
  const hidden = new Set(ctx.overrides?.hidden ?? []);
  const shown = new Set(ctx.overrides?.shown ?? []);
  return powers.filter(p => {
    const key = powerKey(p);
    // `shown` is the player putting a filtered line back; `hidden` is the player switching a line off. The
    // player's OWN switch-off wins over their own put-back, so Customize can still take a power off the block.
    if (hidden.has(key)) return false;
    if (shown.has(key)) return true;
    return powerLeftOut(p, powers, ctx) === null;
  });
}

/** The book files a power under the ACTION it costs; anything answering a trigger (an immediate, an opportunity
 *  action, a no-action rider, a free action with a Trigger line) sits under Triggered Actions. */
export function bandOf(p: StatBlockPower): Mm3Band {
  // The action's own word, so a glued "NoAction" or "MoveAction" files where its spaced form does.
  const a = actionTypeWord(p.card.actionType).toLowerCase();
  if (p.card.trigger || /immediate|opportunity|no action/.test(a)) return 'trigger';
  if (a.startsWith('move')) return 'move';
  if (a.startsWith('minor')) return 'minor';
  if (a.startsWith('free')) return 'free';
  return 'standard';
}

/** The bands with their powers: basics first, then at-will / encounter / daily / utility, then by name. */
export function bandsOf(powers: StatBlockPower[], ctx: Mm3Context = {}): Array<{ key: Mm3Band; label: string; powers: StatBlockPower[] }> {
  const visible = visiblePowers(powers, ctx);
  return MM3_BANDS.map(b => ({
    ...b,
    powers: visible
      .filter(p => bandOf(p) === b.key)
      .sort((x, y) => (basicOf(x) ? 0 : 1) - (basicOf(y) ? 0 : 1) || USAGE_RANK[x.usage] - USAGE_RANK[y.usage] || x.card.name.localeCompare(y.card.name)),
  })).filter(b => b.powers.length > 0);
}

/** The book's attack-type glyphs: melee ⚔, ranged ➶, close ✹, area ✺, none ◆. */
export function iconOf(p: StatBlockPower): string {
  const t = (p.card.attackType ?? '').toLowerCase();
  if (t.startsWith('melee')) return '⚔';
  if (t.startsWith('ranged')) return '➶';
  if (t.startsWith('close')) return '✹';
  if (t.startsWith('area')) return '✺';
  return '◆';
}

/** "At-Will", "Encounter", "Daily" — the printed usage word, not our grouping. A parenthetical ("Encounter
 *  (Special)") is dropped. */
export function usageWord(p: StatBlockPower): string {
  const u = (p.card.usage ?? '').trim();
  if (u) return u.replace(/\s*\(.*\)$/, '');
  return p.usage === 'at-will' ? 'At-Will' : p.usage === 'encounter' ? 'Encounter' : p.usage === 'daily' ? 'Daily' : 'Utility';
}
export function usageClass(p: StatBlockPower): string {
  const u = usageWord(p).toLowerCase();
  return u.startsWith('at') ? 'u-atwill' : u.startsWith('enc') ? 'u-encounter' : u.startsWith('daily') ? 'u-daily' : 'u-utility';
}

/** The action word for a line that is not in its own band's default ("Immediate Interrupt", "Opportunity") — the
 *  shared reading of every spelling in the data (utils/actionType.ts): "No Action" keeps its noun, "Immediate
 *  Reaction" stays whole, the glued "MoveAction" reads "Move". */
export function actionWord(p: StatBlockPower): string {
  return actionTypeWord(p.card.actionType);
}
/** Printed on the line only where the band does not already say it: a Triggered Actions line names its
 *  immediate/opportunity/no action; a "free" under Free Actions or a "minor" under Minor Actions does not. */
export function actionNote(p: StatBlockPower): string {
  const w = actionWord(p);
  if (!w) return '';
  const band = bandOf(p);
  if (band === 'standard' && /^standard$/i.test(w)) return '';
  if (band === 'move' && /^move$/i.test(w)) return '';
  if (band === 'minor' && /^minor$/i.test(w)) return '';
  if (band === 'free' && /^free$/i.test(w)) return '';
  return w;
}

/** A tier line that NAMES the new target ("One or two creatures", "Each enemy adjacent to you") replaces the
 *  line before it; anything else ("Target an additional creature.") adds to it. */
const TARGET_PHRASE_RE = /^(?:one|two|three|four|five|six|each|every|all|any|up\s+to|you\b|your\b|the\s+(?:target|creature|triggering|primary)|an?\s+(?:ally|enemy|creature|object|target|single|willing)|self\b|personal\b|allies\b|enemies\b|creatures\b)/i;

/** A card's Target line at the character's level. The compendium writes the tiers as "Level N:" lines under the
 *  base ("One creature\rLevel 11: One or two creatures\rLevel 21: Each enemy adjacent to you" — the Flurry of Blows
 *  family), so the character prints the HIGHEST tier it has reached: a tier that names a target replaces the one
 *  before, a tier that only adds to it is joined on ("One, two, or three creatures; target an additional
 *  creature" — Hand of Radiance at 21st). With no level in hand, the base line alone, as before.
 *  A closing period is left off (52 Targets end in one, "Each enemy in burst."): the text prints inside the book's
 *  parentheses, which the attack's "; +9 vs. Will" or the effect's ". The burst …" follows, so a kept period read
 *  "(each enemy in burst.); +9 vs. Will" — the MM3 book never closes that parenthetical with a period. */
export function targetAtLevel(target: string | null | undefined, level?: number | null): string {
  const lines = String(target ?? '').split(/\r\n?|\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return '';
  const known = level != null && Number.isFinite(level);
  let out = '';
  for (const line of lines) {
    const tier = /^(?:at\s+)?level\s+(\d+)\s*:\s*(.*)$/i.exec(line);
    if (!tier) { out = out ? `${out} ${line}` : line; continue; }
    if (!known || Number(tier[1]) > (level as number)) continue;
    const text = tier[2].trim().replace(/[.\s]+$/, '');
    if (!text) continue;
    out = !out || TARGET_PHRASE_RE.test(text) ? text : `${out.replace(/[.\s]+$/, '')}; ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  }
  return out.replace(/[.\s]+$/, '');
}

/** "Melee weapon (one creature)" — the range line with the target in parentheses, the book's way, the target at
 *  the character's level (`targetAtLevel`). */
export function rangeHead(p: StatBlockPower, level?: number | null): string {
  const c = p.card;
  const target = targetAtLevel(c.target, level);
  return [c.attackType, target ? `(${target.charAt(0).toLowerCase()}${target.slice(1)})` : null].filter(Boolean).join(' ');
}

/** "Attack: Melee weapon (one creature); +9 vs. AC" — the workup's bonus against the defense. The computed line
 *  reads "Strength (+9) vs. AC"; the book prints the number alone. Null when the card makes no attack: the book
 *  then prints the range on the Effect line instead (`effectHead`). */
export function attackLine(p: StatBlockPower, ctx: Mm3Context = {}): string | null {
  const c = p.card;
  const raw = (c.computedAttack ?? c.attack ?? '').trim();
  if (!raw) return null;
  const m = /\(([+-]\d+)\)\s*vs\.?\s*(AC|Fortitude|Reflex|Will|[A-Za-z]+)/i.exec(raw);
  const bonus = m ? `${m[1]} vs. ${m[2]}` : raw;
  return [rangeHead(p, ctx.level), bonus].filter(Boolean).join('; ');
}

/** A non-attack card's range and target lead its Effect line ("Effect: Close burst 1 (allies in the burst). …");
 *  a personal card and a bare "Melee" print nothing. */
export function effectHead(p: StatBlockPower, ctx: Mm3Context = {}): string {
  if (attackLine(p, ctx)) return '';
  const t = (p.card.attackType ?? '').toLowerCase();
  if (!t || t.startsWith('personal')) return '';
  const head = rangeHead(p, ctx.level);
  return /^(?:melee|ranged)$/i.test(head) ? '' : head;
}

/** The Hit line at THIS level: the player's reword if there is one, else the computed text with the other
 *  tiers stripped ("Increase damage to 2[W] … at 21st level" is not how you run a 5th-level warlock). */
export function hitLine(p: StatBlockPower, ctx: Mm3Context = {}): string | null {
  const over = ctx.overrides?.text?.[powerTextKey(p, 'hit')];
  if (over != null) return over || null;
  return stripLevelScaling(p.card.computedHit ?? p.card.hit ?? null, ctx.level) || null;
}
/** The card's extra stat lines, minus the "Basic Attack: Can be used as a melee basic attack" note — the block
 *  circles the power's glyph instead (`basicOf`). */
export function extraLines(p: StatBlockPower, ctx: Mm3Context = {}) {
  return (p.card.extraLines ?? [])
    .filter(l => !l.header && !l.rider && l.key !== 'basic-attack' && !BASIC_ATTACK_NOTE_RE.test(l.text))
    .map(l => ({ ...l, text: stripLevelScaling(l.text, ctx.level) ?? l.text }))
    .filter(l => l.text.trim().length > 0);
}

/** The Effect line's text: the non-attack head, a period, then the card's own Effect. */
export function effectLine(p: StatBlockPower, ctx: Mm3Context = {}): string | null {
  const head = effectHead(p, ctx);
  const over = ctx.overrides?.text?.[powerTextKey(p, 'effect')];
  const body = over != null ? over.trim() : (stripLevelScaling(p.card.effect, ctx.level) ?? '').trim();
  if (!head && !body) return null;
  return head && body ? `${head}. ${body}` : head || body;
}

/** The sub-lines of one power in the book's order: Trigger, Requirement, Attack, Hit, Miss, Effect, the extra
 *  stat lines (secondary attacks, Sustain, Aftereffect), Special. */
export function powerLines(p: StatBlockPower, ctx: Mm3Context = {}): Array<{ label: string; text: string }> {
  const c = p.card;
  const out: Array<{ label: string; text: string }> = [];
  if (c.trigger) out.push({ label: 'Trigger', text: c.trigger });
  if (c.requirement) out.push({ label: 'Requirement', text: c.requirement });
  const atk = attackLine(p, ctx); if (atk) out.push({ label: 'Attack', text: atk });
  const hit = hitLine(p, ctx); if (hit) out.push({ label: 'Hit', text: hit });
  if (c.miss) out.push({ label: 'Miss', text: stripLevelScaling(c.miss, ctx.level) ?? c.miss });
  const eff = effectLine(p, ctx); if (eff) out.push({ label: 'Effect', text: eff });
  for (const x of extraLines(p, ctx)) out.push({ label: x.label, text: x.text });
  const special = specialLine(p, ctx); if (special) out.push({ label: 'Special', text: special });
  // One printed line per label: a line break inside the text (the compendium's bare \r, a kept "Level 21:" line)
  // becomes a space. Chrome drew a bare \r as a space, Firefox and Safari as nothing ("damage.Increase damage").
  return out.map(l => ({ ...l, text: l.text.replace(/[ \t]*(?:\r\n?|\n)[ \t]*/g, ' ').trim() }));
}

/** The Special line the block keeps — nothing when every clause of it is a creation-time choice or the
 *  "counts as a basic attack" note the circled glyph already makes. */
export function specialLine(p: StatBlockPower, ctx: Mm3Context = {}): string | null {
  const raw = stripLevelScaling(p.card.special, ctx.level);
  if (!raw) return null;
  return keepSpecial(raw) ? raw : null;
}

/** The power's header the book's way: "⚔ Melee Basic Attack (Weapon) ✦ At-Will — Immediate Interrupt". */
export function powerHeader(p: StatBlockPower): string {
  const kw = p.card.keywords?.length ? ` (${p.card.keywords.join(', ')})` : '';
  const note = actionNote(p);
  // The page circles the glyph; plain text says it in words, unless the name already does (Melee Basic Attack).
  const basic = basicOf(p);
  const basicNote = basic && !/basic attack/i.test(p.card.name) ? ` [${basic} basic attack]` : '';
  return `${iconOf(p)} ${p.card.name}${kw} ✦ ${usageWord(p)}${basicNote}${note ? ` — ${note}` : ''}`;
}

export const ABILITY_ORDER = ['Strength', 'Dexterity', 'Wisdom', 'Constitution', 'Intelligence', 'Charisma'];
/** The number in the MM3 grid's parenthetical: the ability modifier PLUS one-half level — the number an ability
 *  check uses, as every Monster Manual 3 block prints it ("Str 21 (+9)" on the level-8 Ogre Savage). 0.8.348
 *  (P-PRINT): this block printed the bare modifier ("Str 25 (+7)" on a level-25 fighter), which the companion
 *  MonsterStatBlocks under it did not — the same page read two ways. */
export function abilityCheckStr(total: number, level: number | null | undefined): string {
  const half = Number.isFinite(level) && (level as number) > 0 ? Math.floor((level as number) / 2) : 0;
  const n = Math.floor((total - 10) / 2) + half;
  return n >= 0 ? `+${n}` : `${n}`;
}
export function abilityGrid(data: CharacterStatBlockData) {
  return ABILITY_ORDER.map(n => data.abilities.find(a => a.name === n)).filter((a): a is NonNullable<typeof a> => !!a)
    .map(a => ({ ...a, checkStr: abilityCheckStr(a.total, data.level) }));
}
/** Every trait the sheet carries, each with its stable key, the player's reword, and the verdict the MM3 filter
 *  reached — the Customize panel lists all of them and says why a line is off. */
export function traitItemsAll(data: CharacterStatBlockData): Array<{ name: string; detail?: string; source: string; key: string; dropped: TraitDropReason | null; hidden: boolean }> {
  const ov = data.overrides ?? {};
  const hidden = new Set(ov.hidden ?? []);
  const shown = new Set(ov.shown ?? []);
  const powerNames = visiblePowers(data.powers, contextOf(data)).map(p => p.card.name);
  // The senses column already prints "Low-light Vision"; the Traits band repeating it is the same fact twice.
  const senses = new Set((data.senses ?? []).map(normName));
  return data.traits.flatMap(s => s.items.map(i => {
    const source = s.label.replace(/\s+(?:Traits|Features)$/i, '');
    const key = traitKey(source, i.name);
    const over = ov.text?.[key];
    const detail = over != null ? over : i.detail;
    const verdict: TraitVerdict = senses.has(normName(i.name))
      ? { keep: false, reason: 'shown-in-senses' }
      : classifyTrait({ name: i.name, detail }, { powerNames });
    const dropped = verdict.keep || shown.has(key) ? null : verdict.reason ?? null;
    return { name: i.name, ...(detail ? { detail } : {}), source, key, dropped, hidden: hidden.has(key) };
  }));
}

/** The Traits band the block actually prints. */
export function traitItems(data: CharacterStatBlockData) {
  return traitItemsAll(data).filter(t => !t.hidden && !t.dropped);
}
export const cap = (s: string | null | undefined): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
export function tierLine(data: CharacterStatBlockData): string {
  return data.kindLine ?? [cap(data.tier) + ' tier', data.paragonPath, data.epicDestiny].filter(Boolean).join(' · ');
}
export function typeLine(data: CharacterStatBlockData): string {
  const base = data.typeLine ?? `${cap(data.size) || 'Medium'} natural humanoid${data.race ? ` (${data.race.toLowerCase()})` : ''}`;
  return data.theme ? `${base}, ${data.theme}` : base;
}

/** A feature entry's rules text as the block prints it: the compendium's "Short Description" when it has one,
 *  else the first sentence or two of the description, trimmed to `max` characters. Flavour-only descriptions
 *  come through as their first sentence — the book prints one line per trait and so does this. */
export function traitDetailFrom(fields: Record<string, string> | null | undefined, description: string | null | undefined, max = 220): string {
  const short = (fields?.['Short Description'] ?? '').replace(/\s+/g, ' ').trim();
  const text = short || (description ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length <= max) return text;
  const sentences = text.match(/[^.!?]+[.!?]+(?:\s|$)/g) ?? [text];
  let out = '';
  for (const s of sentences) { if ((out + s).trim().length > max) break; out += s; }
  out = out.trim();
  return out || text.slice(0, max - 1).trim() + '…';
}

/** The Skills line. A monster lists only its trained skills; a PC might roll any of them (0.8.317), so
 *  every skill prints with its value — the trained ones first, then a semicolon, then the rest, each group in
 *  the sheet's order. */
export function skillsLine(data: Pick<CharacterStatBlockData, 'skills'>): string {
  const fmt = (list: CharacterStatBlockData['skills']) => list.map(s => `${s.name} ${s.totalStr}`).join(', ');
  const trained = data.skills.filter(s => s.trained);
  const rest = data.skills.filter(s => !s.trained);
  return [fmt(trained), fmt(rest)].filter(Boolean).join('; ');
}

export interface Mm3TextOptions { feats?: boolean }

/** The block as plain text, for a clipboard, a Roll20 note or a Discord message. */
export function statBlockText(data: CharacterStatBlockData, opts: Mm3TextOptions = {}): string {
  const L: string[] = [];
  L.push(`${data.name} — Level ${data.level} ${[data.race, data.className].filter(Boolean).join(' ')}`.trim());
  L.push(`${typeLine(data)} · ${tierLine(data)}`);
  L.push(`HP ${data.hp}; Bloodied ${data.bloodied}`);
  L.push(`AC ${data.ac}, Fortitude ${data.fort}, Reflex ${data.ref}, Will ${data.will}`);
  L.push(`Speed ${data.speed}`);
  L.push(`Healing Surges ${data.surges}; Surge Value ${data.surgeValue}${data.powerPoints ? `; Power Points ${data.powerPoints}` : ''}`);
  const resists = data.resistances.filter(r => r.kind === 'resist');
  const vulns = data.resistances.filter(r => r.kind === 'vulnerable');
  if (resists.length) L.push(`Resist ${resists.map(r => `${r.value} ${r.type}`).join(', ')}`);
  if (vulns.length) L.push(`Vulnerable ${vulns.map(r => `${r.value} ${r.type}`).join(', ')}`);
  const st = [data.savingThrowBonus ? `Saving Throws +${data.savingThrowBonus}` : null, data.actionPoints != null ? `Action Points ${data.actionPoints}` : null].filter(Boolean);
  if (st.length) L.push(st.join('; '));
  L.push(`Initiative ${data.initiativeStr}; Perception ${data.passivePerception} (passive); Insight ${data.passiveInsight} (passive)${data.senses?.length ? `; ${data.senses.join(', ')}` : ''}`);
  const traits = traitItems(data);
  if (traits.length) {
    L.push('', 'TRAITS');
    for (const t of traits) L.push(`${t.name} (${t.source})${t.detail ? `: ${t.detail}` : ''}`);
  }
  const ctx = contextOf(data);
  for (const b of bandsOf(data.powers, ctx)) {
    L.push('', b.label.toUpperCase());
    for (const p of b.powers) {
      L.push(powerHeader(p));
      for (const line of powerLines(p, ctx)) L.push(`  ${line.label}: ${line.text}`);
    }
  }
  L.push('');
  const skills = skillsLine(data);
  if (skills) L.push(`Skills ${skills}`);
  const grid = abilityGrid(data).map(a => `${a.name.slice(0, 3)} ${a.total} (${a.checkStr})`);
  if (grid.length === 6) { L.push(`${grid[0]}   ${grid[1]}   ${grid[2]}`); L.push(`${grid[3]}   ${grid[4]}   ${grid[5]}`); }
  else if (grid.length) L.push(grid.join('   '));
  L.push(`Alignment ${data.alignment || 'Unaligned'}${data.languages.length ? `   Languages ${data.languages.join(', ')}` : ''}`);
  if (data.equipment.length) L.push(`Equipment ${data.equipment.map(e => e.name).join(', ')}`);
  if (opts.feats !== false && data.feats.length) L.push(`Feats ${data.feats.map(f => f.name).join(', ')}`);
  return L.join('\n');
}
