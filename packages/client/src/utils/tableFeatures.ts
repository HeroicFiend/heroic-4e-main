/**
 * 0.8.363 (rwRO9d6l, sTxamgem — "class features with something to do have no button"): the campaign
 * table's Features group.
 *
 * Nature's Wrath (warden: "On your turn, you can mark each adjacent enemy as a free action until the end of your next
 * turn"), Shadow Walk (warlock: concealment after moving 3 or more squares) and their like are class features, not
 * powers, so the by-hand table offered nothing for them; the DM marked enemies for the warden by hand. The delve has
 * known these for a long time — the feature compiler (shared/combat/compileFeature, with the override table in
 * featureOverrides.ts) turns each held feature into the cards, triggers and lines the engine seats. This reads the
 * SAME compiled output into the table's group, so the two tables agree and there is no second list:
 *
 *  - a feature card the compiler builds (Nature's Wrath's free-action mark, Hunter's Quarry, Warlock's Curse, Oath of
 *    Enmity, a feat's granted action) is a button with its action type, its text and the effects it lays;
 *  - a trigger whose answer is the hero's own state (Shadow Walk's concealment after moving 3 squares) is a button the
 *    player presses when the condition is met, laying that state;
 *  - a hit trigger that adds dice (Sneak Attack's once-per-turn dice) is a button that rolls them, with the limit said;
 *  - a feature the compiler could not turn into any of those but whose text gives the hero something to DO ("as a free
 *    action", "once per encounter", "you can use…") is a button that logs "X uses <feature>" with its text.
 * A passive line (a bonus to a defense, a proficiency) is not shown: the sheet already counts it.
 *
 * Features are never powers: this list is its own group and nothing that counts powers reads it.
 */
import type { CompiledFeature, FeatureKind } from '@heroic4e/shared/combat/compileFeature.js';
import { parseEffectText } from '@heroic4e/shared/combat/effectText.js';
import { readLineEffects, type LineEffect } from './riderEffect.js';
import type { AttackKindName, DefenseName, RollKind, RollScope } from './tableGrants.js';

/** One held feature, as the hero setup's loader gives it (proving/heroSetup `FeatureSource`). */
export interface TableFeatureSource {
  id: string;
  name: string;
  kind: FeatureKind;
  text: string | null;
}

/** One effect the table can lay when the feature is used. */
export interface TableFeatureEffect {
  /** A table condition id ('marked', 'quarry', 'curse', 'oath', 'slowed' …), or a custom effect's name. */
  conditionId: string;
  /** A state the table has no condition for (concealment): laid as a custom effect with this label. */
  customLabel?: string;
  /** Who it lands on: the hero, each enemy adjacent to the hero, or the creature(s) the player has targeted. */
  who: 'self' | 'eachAdjacentEnemy' | 'target';
  duration: 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'encounter' | 'saveEnds';
}

export interface TableFeature {
  /** The compiled card's id when there is one (cf-natures-wrath), else `feature:<source id>`. */
  id: string;
  name: string;
  /** The held feature it comes from (the name on the sheet). */
  source: string;
  kind: FeatureKind;
  /** 'Free Action', 'Minor Action', 'No Action' … */
  action: string;
  /** 'At-Will', 'Encounter', 'Once per turn' … or null. */
  usage: string | null;
  /** What the player reads: the card's own words where the compiler wrote them, else the feature's text. */
  text: string;
  effects: TableFeatureEffect[];
  /** Extra dice a hit trigger adds ("2d6") — the button rolls them. */
  dice?: string;
  /** The moment the feature answers, when it is a trigger ("after you move 3 or more squares on your turn"). */
  when?: string;
  /** Usable on the hero's own turn only (Nature's Wrath). */
  ownTurnOnly?: boolean;
  /** 0.8.363 (T2 item 3): the moments the feature acts at by its own text — when the hero uses second wind
   *  (Earthstrength), spends an action point (the paragon paths' "… Action"), or at the start or end of the hero's turn
   *  (Font of Life). The table offers each at that moment (VttPage `featureMomentsAt`). */
  moments?: FeatureMomentLine[];
  /** 0.8.365 (lane K): what pressing the feature does, as printed (the sentences with its thing to do, `featureUseText`) —
   *  for a feature the compiler built no card or trigger for. The table reads it with the shared reader when pressed
   *  (VttPage `layFeatureLine`): laid on the creatures it names, or as a named note — never only a log line. */
  use?: string;
  /** 0.8.365 (lane K2): a pick between printed options (featureOptionsOf) — pressed, the table offers each and lays the one
   *  chosen through the reader. */
  options?: Array<{ label: string; text: string }>;
}

/** 0.8.363 (T2 item 3): a moment a feature's text names, and what it says happens then.
 *  0.8.365 (lane K): and the hero becoming bloodied, and the hero's own attack hitting, missing or scoring a critical hit
 *  (offered after the attack's result lands, with the creatures it hit or missed). */
export type FeatureMoment = 'secondWind' | 'actionPoint' | 'startOfTurn' | 'endOfTurn' | 'bloodied' | 'hit' | 'miss' | 'crit';
export interface FeatureMomentLine {
  moment: FeatureMoment;
  /** The feature's sentence(s) for that moment, as printed. */
  text: string;
  /** What happens, with the moment's lead cut ("you gain an additional bonus to AC equal to your Constitution modifier.
   *  The bonus lasts until the end of your next turn.") — the rider reader reads this. */
  body: string;
  /** "you can make a saving throw against one effect that a save can end" (Font of Life): a saving throw offered then. */
  save?: boolean;
  /** 0.8.365 (lane K): the moment's own words as printed ("When you spend an action point to make an attack and the attack
   *  hits,") — an action point spent "to make an attack" leaves the target's side for that attack, not for now. */
  lead?: string;
}

const MOMENT_LEADS: Array<{ moment: FeatureMoment; re: RegExp }> = [
  { moment: 'secondWind', re: /\bwhen(?:ever)? you use your second wind\b[^,.]*,?\s*/i },
  { moment: 'actionPoint', re: /\bwhen(?:ever)? you spend an action point\b[^,.]*,?\s*/i },
  // "You can spend an action point to reroll one attack roll …, instead of taking an extra action" (Kensei Control Action).
  { moment: 'actionPoint', re: /^you can spend an action point (?=to\b)/i },
  { moment: 'startOfTurn', re: /^(?:in addition,\s*)?at the start of (?:each of )?your turns?\b(?!\s+next),?\s*/i },
  { moment: 'endOfTurn', re: /^(?:in addition,\s*)?at the end of (?:each of )?your turns?\b(?!\s+next),?\s*/i },
  // 0.8.365 (lane K): "The first time you become bloodied during an encounter, …", "Whenever you are bloodied by an attack, …".
  { moment: 'bloodied', re: /\b(?:the first time|when(?:ever)?|each time) you (?:are|become|first become) bloodied\b[^,.]*,\s*/i },
  // "In addition, whenever you score a critical hit with a monk power or a radiant fist power, each enemy adjacent to you is
  // blinded until the end of your next turn."
  { moment: 'crit', re: /\b(?:when(?:ever)?|each time|if) you score a critical hit\b[^,.]*,\s*/i },
  // "Once per round, when you hit an enemy with …, …", "Whenever you miss with a …, …" — the hero's own attack, led.
  { moment: 'hit', re: /^(?:in addition,\s*)?(?:once per (?:round|turn),\s*)?(?:when(?:ever)?|each time) you hit\b[^,.]*,\s*/i },
  { moment: 'miss', re: /^(?:in addition,\s*)?(?:once per (?:round|turn),\s*)?(?:when(?:ever)?|each time) you miss\b[^,.]*,\s*/i },
];
/** 0.8.365 (lane K): the moments the table watches before the feature joins the group on them alone. A bloodied, hit, miss
 *  or critical-hit moment joins it only when the shared reader counts what it lays (every hit-led feature as a prompt after
 *  each attack would bury the table in reminders the delve already plays). */
const WATCHED_ALONE: ReadonlySet<FeatureMoment> = new Set(['secondWind', 'actionPoint', 'startOfTurn', 'endOfTurn']);
/** A sentence that carries on the one before it ("The bonus lasts until the end of your next turn.", "On a save, the
 *  effect immediately ends …"). */
const CARRIES_ON = /^(?:the (?:bonus|penalty|resistance|vulnerability|effect|extra)|the number of (?:temporary )?hit points\b|the [a-z]+ damage equals\b|this (?:bonus|penalty|effect)|it lasts|on a save|if you save|the penalty equals|the bonus equals|that (?:enemy|creature|ally|target)\b|until the (?:end|start) of your next turn\b|you regain no hit points\b)/i;

/** The moments a feature's text names (second wind, an action point, the start or end of the hero's turn), each with
 *  its own sentence. A sentence that is not led by one of these is not a moment ("until the end of your next turn" is
 *  a clock, not a moment). */
/** 0.8.363 (T2 item 7, found by the table probe — Sneak Attack's card read "SNEAK ATTACK <table>Level Extra Damage
 *  1–10 2d6 …</table>"): a feature's text as the card shows it. A compendium table (rows on lines, cells split by tabs,
 *  inside <table>…</table>) becomes one line, "(Level / Extra Damage — 1–10: 2d6; 11–20: 3d6; 21–30: 5d6)", and any
 *  other markup tag is dropped. Display only: what the feature does is read from the original text. */
export function readableFeatureText(text: string): string {
  return text
    .replace(/<table>([\s\S]*?)<\/table>/gi, (_m, body: string) => {
      const rows = body.split(/\r\n|\r|\n/).map(r => r.split('\t').map(c => c.trim()).filter(Boolean)).filter(r => r.length);
      if (!rows.length) return ' ';
      const [head, ...rest] = rows;
      if (!rest.length) return ` (${head.join(' / ')}) `;
      return ` (${head.join(' / ')} — ${rest.map(r => (r.length > 1 ? `${r[0]}: ${r.slice(1).join(', ')}` : r[0])).join('; ')}) `;
    })
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([\r\n])/g, '$1')
    .replace(/([\r\n]) +/g, '$1')
    .trim();
}

export function featureMomentsOf(text: string | null | undefined): FeatureMomentLine[] {
  const out: FeatureMomentLine[] = [];
  for (const para of String(text ?? '').split(/[\r\n]+/)) {
    const sentences = para.replace(/\s+/g, ' ').trim().replace(/\.\s+(?=[A-Z])/g, '.\u0000').split('\u0000'); // no lookbehind (Safari 16.0-16.3)
    for (let i = 0; i < sentences.length; i++) {
      const s = sentences[i];
      for (const { moment, re } of MOMENT_LEADS) {
        const m = re.exec(s);
        if (!m) continue;
        // Second wind and an action point can sit mid-sentence ("In addition, when you use your second wind, …"); the
        // turn's start and end lead their sentence.
        const parts = [s];
        for (let j = i + 1; j < sentences.length && CARRIES_ON.test(sentences[j]); j++) parts.push(sentences[j]);
        const rest = s.slice(m.index + m[0].length).trim();
        const body = [rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : '', ...parts.slice(1)].filter(Boolean).join(' ');
        if (!body) continue;
        out.push({
          moment, text: parts.join(' '), body, lead: s.slice(0, m.index + m[0].length).trim(),
          ...((moment === 'startOfTurn' || moment === 'endOfTurn') && /\bmake a saving throw\b/i.test(body) ? { save: true } : {}),
        });
        break;
      }
    }
  }
  return out;
}

const MOMENT_WHEN: Record<FeatureMoment, string> = {
  secondWind: 'when you use your second wind', actionPoint: 'when you spend an action point',
  startOfTurn: 'at the start of your turn', endOfTurn: 'at the end of your turn',
  bloodied: 'when you become bloodied', hit: 'when your attack hits', miss: 'when your attack misses', crit: 'when you score a critical hit',
};

// ── 0.8.365 (lane K): what a feature lays at its moment or when used, read by the table's one reader ──────────────────
// (utils/riderEffect readLineEffects, lane R). A feature's line is an Effect line of the hero's: "you gain …" is the hero,
// "each ally within 5 squares of you …" the allies, "the target …" / "each enemy adjacent to you …" the enemies. A line the
// reader counts is laid with its numbers or conditions; one it reads but cannot count is laid as a named note with its
// clock; one it finds no creature or clock in is laid on the hero as a named note with its words, for the hero's turn.

/** Sentence kinds a feature's use leads with that a power's line does not: "Once per encounter, as a minor action, you
 *  can use a minor action to cause a single enemy you can see to have vulnerable 5 psychic …" → "The target has
 *  vulnerable 5 psychic …". Only the lead and the "cause … to" turn are rewritten; the reader reads the rest as printed. */
export function featureUseLine(sentence: string): string {
  let s = sentence.replace(/\s+/g, ' ').trim();
  // "Once per encounter," "Once per round, when …," "As a free action," "In addition,"
  for (let i = 0; i < 4; i++) {
    const before = s;
    s = s.replace(/^(?:in addition|also|then),\s*/i, '')
      .replace(/^(?:once|twice|three times) (?:per|each|during each|during an?) (?:turn|round|encounter|day)\b,?\s*/i, '')
      .replace(/^as an? (?:free|minor|move|standard) action,?\s*/i, '');
    if (s === before) break;
  }
  // A trigger's head is the moment the player presses at ("when any enemy rolls a natural 1 on an attack roll against you,
  // that enemy is stunned …"): the body after it is what happens.
  s = s.replace(/^(?:when(?:ever)?|each time|every time|after|if) [^,]{3,140}?,\s*(?=(?:you|your|the|that|this|each|every|one|an?|it|they|enemies|allies)\b)/i, '');
  s = s.replace(/^you can use an? (?:free|minor|move|standard) action to\s+/i, 'you ')
    .replace(/\bas an? (?:free|minor|move|standard) action\b,?\s*/gi, '')
    .replace(/\s+,/g, ',');
  // "(you) (can) cause a single enemy you can see to have / be / take / grant …" → "The target has / is / takes / grants …"
  s = s.replace(/^(?:you )?(?:can )?cause (?:a single|one|an?|the|each|that) (?:enemy|creature|target)(?: [^,.]*?)? to (have|be|take|grant|gain)\b/i,
    (_m, verb: string) => `The target ${({ have: 'has', be: 'is', take: 'takes', grant: 'grants', gain: 'gains' } as Record<string, string>)[verb.toLowerCase()]}`);
  // "You also flash with radiant light that causes adjacent enemies to take a -1 penalty to all defenses …" → "Adjacent
  // enemies take a -1 penalty …": the creatures caused are the sentence's subject, not the hero.
  const caused = /^you\b[^.]*?\b(?:that |which )?causes? ((?:each |every |all |any )?(?:adjacent |nearby )?(?:enemy|enemies|creature|creatures|target|targets)\b[^.]*?) to (take|grant|be|have|gain)\b/i.exec(s);
  if (caused) {
    const plural = /(?:enemies|creatures|targets)\b/i.test(caused[1]) && !/^(?:each|every|any)\b/i.test(caused[1]);
    const v = caused[2].toLowerCase();
    const verb = plural ? (v === 'be' ? 'are' : v) : ({ have: 'has', be: 'is', take: 'takes', grant: 'grants', gain: 'gains' } as Record<string, string>)[v];
    s = `${caused[1]} ${verb}${s.slice(caused.index + caused[0].length)}`;
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** 0.8.365 (lane K): a sentence that holds only sometimes ("…, but only if that enemy is subject to an effect that a save
 *  can end"): laid as a note with its words, nothing counted. */
const ONLY_IF = /\bonly (?:if|while|when|against)\b|^your (?:[a-z-]+ ){0,2}?(?:companion|attacks|familiar|mount|summoned creature)\b/i;

export interface FeatureLineReading {
  effects: LineEffect[];
  /** Sentences that leave something the reader could not place (no creature, or a clock it cannot keep). */
  unseen: string[];
  /** Something the table counts (a number, a condition, ongoing damage, a next-attack rider). */
  counted: boolean;
}
/** 0.8.365 (lane K2 — Extra Damage Action: "you gain a bonus to the damage rolls of your standard action attacks this turn.
 *  The bonus equals one-half your level."): a bonus whose number the next sentence gives by the hero's level, read as one
 *  sentence with that number ("you gain a +5 bonus to damage rolls until the end of your turn"). "this turn" is the hero's
 *  current turn. */
export function bonusEqualsLevel(text: string, level: number): string {
  return text.replace(/\b(a|an) ((?:power |untyped |item )?bonus) to (?:the )?(damage rolls|attack rolls)(?: of your [^.]*?)?( (?:during )?this turn)?\.\s*the (?:bonus|penalty) equals (one[-–—]half your level|half your level|your level)\./gi,
    (_m, _a: string, kind: string, rolls: string, turn: string | undefined, amt: string) => {
      const n = /half/i.test(amt) ? Math.floor(level / 2) : level;
      return `a +${n} ${kind} to ${rolls.toLowerCase()}${turn ? ' until the end of your turn' : ''}.`;
    });
}

/** Read a feature's line (a moment's body, or the sentences its use does) with the shared reader. `text` should already be
 *  scaled to the hero's level. */
export function readFeatureLine(text: string, abilities?: Record<string, number> | null, level = 11): FeatureLineReading {
  const sentences = bonusEqualsLevel(String(text ?? '').replace(/\s+/g, ' ').trim(), level)
    .replace(/\.\s+(?=[A-Z])/g, '.\u0000').split('\u0000').filter(Boolean);
  // Read as a Sustain line: the reader then lays a target's conditions itself (on a Hit / Effect line it leaves them to
  // the card's Hit-line pipeline, which a feature does not have).
  const r = readLineEffects(sentences.map(featureUseLine).join(' '), { line: 'sustain', abilities: abilities ?? null });
  const effects = r.effects.map((e): LineEffect => {
    if (!ONLY_IF.test(e.text)) return e;
    const note: LineEffect = { ...e, counted: false };
    delete note.conditions; delete note.bonuses; delete note.resist; delete note.ongoing; delete note.regeneration; delete note.nextAttack;
    return note;
  });
  return { effects, unseen: [...r.unseen, ...r.offCreature.filter(s => !/^(?:the|this|these) (?:bonus|penalty|effect)/i.test(s))], counted: effects.some(e => e.counted) };
}

/** 0.8.365 (lane K): the sentences a feature's use does — those with its thing to do, and the ones that carry on from
 *  them ("The bonus lasts until …"). A trigger's head stays: the player presses at that moment, and the reader reads the
 *  body after the comma. */
export function featureUseText(text: string | null | undefined, moments: ReadonlyArray<FeatureMomentLine> = []): string {
  const out: string[] = [];
  const offered = moments.map(m => m.text);
  for (const para of String(text ?? '').split(/[\r\n]+/)) {
    const sentences = para.replace(/\s+/g, ' ').trim().replace(/\.\s+(?=[A-Z])/g, '.\u0000').split('\u0000').filter(Boolean);
    for (let i = 0; i < sentences.length; i++) {
      if (!SOMETHING_TO_DO.test(sentences[i]) || PERMISSION.test(sentences[i]) || offered.some(t => t.startsWith(sentences[i]))) continue;
      out.push(sentences[i]);
      for (let j = i + 1; j < sentences.length && CARRIES_ON.test(sentences[j]); j++, i++) out.push(sentences[j]);
    }
  }
  return out.join(' ');
}

/** 0.8.365 (lane K): a sentence whose "you can" is a standing permission, not something to press: "You can use a longsword
 *  as if it were a staff", "You can choose class-specific multiclass feats from more than one class", "You can spend 2
 *  action points during an encounter, instead of only 1", "you can designate more than one creature as your quarry", "you
 *  can make a ranged basic attack in place of a melee basic attack", "when you shift, you can shift 1 extra square", "This
 *  class feature functions as the warlord class feature", "you can use those weapons with Sneak Attack", "you can use the
 *  monk unarmed strike, which is a weapon". The sheet or the builder holds these.
 *  0.8.365 (lane K2): and the cantrips listed with commas ("the ghost sound, light, mage hand, and prestidigitation cantrips
 *  as at-will powers"), a spellbook's "one of which you can use on any given day", "the … option you chose", "you can use
 *  these psionic powers" (on the bar), "you can use the benefits tailored for it in certain powers", "you can make unarmed
 *  attacks with much greater effectiveness", drawing and sheathing ("you can sheathe a weapon as a free action"), light
 *  given off ("you can shed bright light" — no play effect, families none.light), an hour's work ("spend 1 hour of
 *  meditation") and a weapon called "to your hand from up to 10 squares away" (the table holds no wielded weapon). */
export const PERMISSION = /\bas if (?:it|they) were an?\b|\b(?:choose|select) (?:class-specific |any )[^.]*\bfeats?\b|\bspend \d+ action points\b|\binstead of only \d\b|\bdesignate more than one\b|\bin place of an? (?:melee|ranged) basic attack\b|\b(?:shift|move|teleport) (?:\d+|one|two) (?:extra|additional) squares?\b|\bfunctions as the [a-z]+ class feature\b|\buse (?:those|these) weapons with\b|\bwhich is a weapon\b|\bcan use each of your [^.]* powers once per encounter\b|\bthe [a-z, ]+ cantrips as at-will powers\b|\byou can use on any given day\b|\boption you chose\b|\byou can use these [a-z]+ powers\b|\bcan use the benefits\b|\bwith (?:much )?greater effectiveness\b|\bsheathe a weapon\b|\bshed (?:bright |dim )?light\b|\bspend (?:1|one|an) hours?\b|\bto your hand from\b|\byou can prepare\b|\b(?:perform|master) (?:a |any )?rituals?\b|\bmaster and perform\b|\bcan use (?:an? |the )?[a-z ]{2,30}? as an implement\b|\b(?:instead of|in place of) (?:your|the) [a-z ]{0,30}?(?:modifier|ability score)\b|\bcan use [a-z'’ ]{3,40} to summon\b|\bone more use of\b|\bfocus and can use its powers\b/i;

/** 0.8.365 (lane K): what a feature's line does to the hero's own numbers that the line reader does not read (it reads what
 *  is LEFT on a creature): saving throws, ending conditions, hit points, temporary hit points, a healing surge, second
 *  wind. Each is a sentence kind about the hero ("you …"):
 *    saves 'each' — "you make a saving throw against each effect on you that a save can end" (Dwarven Resurgence);
 *    saves 'one'  — "you (or one adjacent ally) can make a saving throw" (Lord of All Runes): one, against an effect picked;
 *    ends         — "any effects that daze, restrain, slow, or immobilize you end" (Unfettered Action);
 *    tempHp       — "you gain (a number of) temporary hit points equal to one-half your level" / "gain 5 temporary hit points";
 *    heal         — "you regain 15 hit points" / "you regain hit points equal to your Wisdom modifier";
 *    surgeHeal    — "you regain hit points as if you had spent a healing surge" (the surge value, no surge spent);
 *    surge        — "you can (also) spend a healing surge" (Bear's Toughness, Invincible);
 *    secondWind   — "you can use your second wind as a free action" (Blood Moon Hunger). */
export interface FeatureSelfActs {
  saves?: 'each' | 'one';
  ends?: string[];
  tempHp?: number;
  heal?: number;
  surgeHeal?: boolean;
  surge?: boolean;
  secondWind?: boolean;
}
const END_CONDITION: Record<string, string> = {
  daze: 'dazed', dazed: 'dazed', restrain: 'restrained', restrained: 'restrained', slow: 'slowed', slowed: 'slowed',
  immobilize: 'immobilized', immobilized: 'immobilized', stun: 'stunned', stunned: 'stunned', weaken: 'weakened', weakened: 'weakened',
  blind: 'blinded', blinded: 'blinded', deafen: 'deafened', deafened: 'deafened', grab: 'grabbed', grabbed: 'grabbed', prone: 'prone',
};
const ABILITY_NAMES: Record<string, string> = { strength: 'Strength', constitution: 'Constitution', dexterity: 'Dexterity', intelligence: 'Intelligence', wisdom: 'Wisdom', charisma: 'Charisma' };
/** "15", "equal to one-half your level", "equal to your Wisdom modifier", "equal to 5 + your Constitution modifier",
 *  "equal to one-half your level + your Charisma modifier" — null when it names something else (the damage dealt). */
function featureAmount(raw: string | undefined, rest: string, abilities: Record<string, number> | null | undefined, level: number): number | null {
  if (raw) return parseInt(raw, 10);
  const m = /^\s*equal to ((?:\d+|one-half your level|half your level|your level)(?:\s*\+\s*(?:your \w+ modifier|\d+|one-half your level))*|your \w+ (?:modifier|score)(?:\s*\+\s*(?:\d+|one-half your level))*)/i.exec(rest.replace(/[–—]/g, '-'));
  if (!m) return null;
  let total = 0;
  for (const part of m[1].split(/\s*\+\s*/)) {
    if (/^\d+$/.test(part)) total += parseInt(part, 10);
    else if (/half your level/i.test(part)) total += Math.floor(level / 2);
    else if (/^your level$/i.test(part)) total += level;
    else if (/^your \w+ score$/i.test(part)) {
      // 0.8.365 (lane K2 — Vigorous Action: "temporary hit points equal to your Constitution score"): the score itself.
      const name = ABILITY_NAMES[part.split(/\s+/)[1].toLowerCase()];
      const score = name ? abilities?.[name] ?? abilities?.[name.slice(0, 3)] : undefined;
      if (typeof score !== 'number') return null;
      total += score;
    } else {
      const ab = /^your (\w+) modifier$/i.exec(part);
      const name = ab ? ABILITY_NAMES[ab[1].toLowerCase()] : undefined;
      const score = name ? abilities?.[name] ?? abilities?.[name.slice(0, 3)] : undefined;
      if (typeof score !== 'number') return null;
      total += Math.floor((score - 10) / 2);
    }
  }
  return total > 0 ? total : null;
}
export function featureSelfActsOf(text: string, abilities?: Record<string, number> | null, level = 1): FeatureSelfActs {
  const out: FeatureSelfActs = {};
  const t = String(text ?? '').replace(/\s+/g, ' ');
  if (/\byou (?:can )?make a saving throw against each effect\b/i.test(t)) out.saves = 'each';
  else if (/\byou (?:or (?:one|an) (?:adjacent )?ally[^,.]*? )?can (?:immediately )?make a saving throw\b(?! against (?:the|that|a|an) (?:charm|fear))|^(?:immediately )?make a saving throw\b/i.test(t)) out.saves = 'one';
  const ends = /\b(?:any|all) effects? that ((?:[a-z]+,? (?:or |and )?)+)you,? ends?\b/i.exec(t);
  if (ends) {
    const ids = ends[1].split(/,\s*(?:or\s+|and\s+)?|\s+(?:or|and)\s+/).map(w => END_CONDITION[w.trim().toLowerCase()]).filter((x): x is string => !!x);
    if (ids.length) out.ends = [...new Set(ids)];
  }
  const thp = /\byou (?:also )?gain (?:a number of |(\d+) )?temporary hit points\b([^.]*)/i.exec(t);
  if (thp && !/^\s*equal to (?:the|that) damage\b/i.test(thp[2])) {
    const n = featureAmount(thp[1], thp[2], abilities, level);
    if (n) out.tempHp = n;
  }
  const heal = /\byou (?:also )?regain (?:(\d+) )?hit points\b([^.]*)/i.exec(t);
  if (heal && /^\s*as if you (?:had )?spent a healing surge\b/i.test(heal[2])) out.surgeHeal = true;
  else if (heal) {
    const n = featureAmount(heal[1], heal[2], abilities, level);
    if (n) out.heal = n;
  }
  // "you can spend a healing surge" — not "you regain no hit points from spending the surge" (Bestow Grace: the surge is
  // the ally's heal) and not an ally's ("one ally … can spend a healing surge").
  if (/(?:^|[,.]\s*|\band\s+)you (?:can )?(?:also )?(?:immediately )?spend a healing surge\b/i.test(t) && !/\byou regain no hit points\b/i.test(t)) out.surge = true;
  if (/\byou can (?:also )?use your second wind\b/i.test(t)) out.secondWind = true;
  return out;
}
export const hasSelfActs = (a: FeatureSelfActs): boolean => !!(a.saves || a.ends?.length || a.tempHp || a.heal || a.surgeHeal || a.surge || a.secondWind);

// ── 0.8.365 (lane K2): what a feature's line lets the hero DO at its moment ─────────────────────────────────────────────
// The line reader (readLineEffects) reads what is LEFT on a creature; these sentence kinds are acts the table performs then.
// Each is read first by the delve engine's own grammar (shared parseEffectText — the same effects the delve's triggers
// grant: regainAction, usePower $mba, shift / teleport / move, rerollAttack / rerollDamage / rerollSave / rollTwice,
// damage, heal, forcedMove, swapPlaces, regainPower), then by the few printed shapes that grammar leaves to a trigger head
// the table does not have ("You can spend an action point to reroll …"). The table acts on each (VttPage `actOnFeatureActs`):
//   extraAction  — "you gain an extra move action", "take a standard action as an immediate interrupt": a marker on the Your
//                  turn row, one more of that action in the turn's budget, spent when that action is used;
//   freeAttack   — "you can make a melee basic attack as a free action": a marker that opens the basic attack card, free;
//   freeMove     — "you can shift 3 squares as a free action", "teleport 5 squares": a marker that starts that move, free;
//   allyAction   — "one ally within 5 squares … can take a standard action as a free action": a note on the ally;
//   reroll       — "reroll the attack roll / damage roll / saving throw", "roll twice and use either result": the table's
//                  dice path offers it on the hero's next such roll (VttPage `liveRerolls`), spent when used;
//   damage, heal — "each enemy adjacent to you takes 5 damage", "one ally within 5 squares regains hit points equal to …":
//                  laid on the creatures named through the apply / relay path;
//   forced       — "slide the target 2 squares", "you and the target swap places": the forced-move picker with that count;
//   regainPower  — "regain one paladin encounter power you have already used": the used powers offered to mark unused.

export type FeatureAct =
  | { kind: 'extraAction'; action: 'standard' | 'move' | 'minor'; nextTurn?: boolean; text: string }
  | { kind: 'freeAttack'; basic: 'melee' | 'ranged' | 'any'; text: string }
  | { kind: 'freeMove'; mode: 'shift' | 'move' | 'teleport'; squares: number | 'speed' | null; text: string }
  | { kind: 'allyAction'; action: string; who: string; text: string }
  // 0.8.365 (lane F): `scope` — the kind of roll the line names (rollScopeOf); 'lowDice' — "reroll the damage dice that come
  // up as a 1 or a 2" (`atMost`); 'add' — "+4 to the triggering roll" (`add`), offered on a roll that missed or failed.
  | { kind: 'reroll'; rolls: RollKind[]; mode: 'reroll' | 'twice' | 'lowDice' | 'add'; scope?: RollScope; atMost?: number; add?: { flat: number; dice: string | null }; text: string }
  // 0.8.365 (lane F): "that attack deals 2d6 extra fire damage on a hit" — a damage bonus on the hero's next hit of the kind
  // named (`scope`).
  | { kind: 'nextHit'; flat: number; dice: string | null; type: string | null; scope?: RollScope; text: string }
  | { kind: 'damage'; who: string; amount: number | null; dice: string | null; type: string | null; text: string }
  | { kind: 'heal'; who: string; amount: number | null; surge: boolean; asIfSurge: boolean; tempHp: number | null; text: string }
  | { kind: 'forced'; move: 'push' | 'pull' | 'slide' | 'swap'; squares: number; who: string; text: string }
  | { kind: 'regainPower'; className: string | null; text: string }
  | { kind: 'prone'; who: string; text: string }
  | { kind: 'rollTable'; die: string; rows: Array<{ min: number; max: number; text: string }>; text: string };

const SHORT_KEY: Record<string, string> = { Strength: 'str', Constitution: 'con', Dexterity: 'dex', Intelligence: 'int', Wisdom: 'wis', Charisma: 'cha' };
function shortAbilities(abilities: Record<string, number> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(abilities ?? {})) {
    const s = SHORT_KEY[k] ?? (k.length === 3 ? k.toLowerCase() : null);
    if (s && typeof v === 'number') out[s] = v;
  }
  return out;
}
const modOfKey = (key: string | undefined, ab: Record<string, number>): number | null =>
  (key && typeof ab[key] === 'number' ? Math.floor((ab[key] - 10) / 2) : null);
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10 };
const squaresOf = (raw: unknown): number | 'speed' | null => (typeof raw === 'number' ? raw : raw === 'speed' ? 'speed' : null);

type AnyEffect = { kind: string; who?: string; [k: string]: unknown };
function walkEffects(list: ReadonlyArray<AnyEffect> | undefined, visit: (e: AnyEffect) => void): void {
  if (!Array.isArray(list)) return;
  for (const e of list) {
    visit(e);
    walkEffects(e.then as AnyEffect[] | undefined, visit);
    walkEffects(e.effects as AnyEffect[] | undefined, visit);
    for (const o of (e.options as Array<{ then?: AnyEffect[] }> | undefined) ?? []) walkEffects(o.then, visit);
  }
}

/** The acts one sentence names, by the engine's grammar. */
function engineActs(sentence: string, ab: Record<string, number>, level: number): FeatureAct[] {
  let parsed: ReturnType<typeof parseEffectText> | null = null;
  try { parsed = parseEffectText(sentence, { who: 'effect', abilities: ab }); } catch { parsed = null; }
  const out: FeatureAct[] = [];
  const text = sentence;
  // "One ally of your choice … can make a melee basic attack", "the ally can either make a basic attack": the ally's.
  const allySubject = /^(?:the|that|one|an|each|any) (?:[a-z]+ )?ally\b/i.test(sentence.trim());
  // "a number of squares equal to your Intelligence modifier": the hero's modifier.
  const count = (e: AnyEffect): number | 'speed' | null => {
    const sq = squaresOf(e.squares);
    if (typeof e.ability === 'string') { const m = modOfKey(e.ability, ab); return m != null && m > 0 ? m + (typeof sq === 'number' ? sq : 0) : null; }
    return sq === 0 ? null : sq;
  };
  walkEffects(parsed?.effects as AnyEffect[] | undefined, (e) => {
    const who = typeof e.who === 'string' ? e.who : 'self';
    const mine = who === 'self';
    switch (e.kind) {
      case 'regainAction':
        if (mine) out.push({ kind: 'extraAction', action: e.action as 'standard' | 'move' | 'minor', ...(e.when === 'nextTurn' ? { nextTurn: true } : {}), text });
        break;
      case 'usePower':
        if ((e.power === '$mba' || e.power === '$rba') && !allySubject) {
          out.push({ kind: 'freeAttack', basic: e.anyBasic ? 'any' : e.power === '$rba' ? 'ranged' : 'melee', text });
        }
        break;
      case 'shift': case 'teleport': case 'move':
        if (mine) out.push({ kind: 'freeMove', mode: e.kind as 'shift' | 'teleport' | 'move', squares: count(e), text });
        else if (e.kind === 'teleport') out.push({ kind: 'allyAction', action: `teleport ${String(e.squares ?? '')} squares`.replace(/ {2}/g, ' '), who, text });
        break;
      case 'rerollAttack': out.push({ kind: 'reroll', rolls: ['attack'], mode: 'reroll', text }); break;
      // "reroll any damage die that shows a 1 or 2" rerolls the low dice (lane F: the damage roll's offer); the other partial
      // rerolls (one die, each die, up to N) are left a note.
      case 'rerollDamage':
        if (e.dice === 'atMost' && typeof e.atMost === 'number') out.push({ kind: 'reroll', rolls: ['damage'], mode: 'lowDice', atMost: e.atMost, text });
        else if ((!e.dice || e.dice === 'all') && !/\bdice that (?:come up|show|roll)\b/i.test(text)) out.push({ kind: 'reroll', rolls: ['damage'], mode: 'reroll', text });
        break;
      case 'rerollSave': out.push({ kind: 'reroll', rolls: ['save'], mode: 'reroll', text }); break;
      case 'rollTwice': out.push({ kind: 'reroll', rolls: [/\bsaving throw/i.test(text) ? 'save' : 'attack'], mode: 'twice', text }); break;
      case 'damage': {
        const d = (e.damage ?? {}) as { dice?: string; ability?: string; plusAbility?: string; flat?: number; type?: string[] };
        // "That attack deals 2d6 extra fire damage on a hit": it rides the attack still to come (the next-attack rider
        // path), not damage laid when the feature fires.
        if (mine || /\bextra\b[^.]*\bdamage\b|\bon a hit\b/i.test(text)) break;
        const mod = modOfKey(d.ability ?? d.plusAbility, ab) ?? 0;
        const fixed = d.dice && /^\d+$/.test(d.dice.trim()) ? parseInt(d.dice, 10) : null;
        const dice = d.dice && !/^\d+$/.test(d.dice.trim()) ? d.dice.replace(/\s+/g, '') : null;
        const amount = fixed != null || (!dice && (d.ability || d.plusAbility || d.flat)) ? (fixed ?? 0) + mod + (d.flat ?? 0) : null;
        out.push({ kind: 'damage', who, amount: amount != null && amount > 0 ? amount : null, dice: dice ? `${dice}${mod ? `${mod > 0 ? '+' : ''}${mod}` : ''}` : null, type: d.type?.[0] ?? null, text });
        break;
      }
      case 'heal': {
        if (mine) break;
        const mod = modOfKey(e.ability as string | undefined, ab);
        const base = typeof e.amount === 'number' ? e.amount : 0;
        const amount = (e.ability ? (mod ?? 0) * (typeof e.abilityFactor === 'number' ? e.abilityFactor : 1) : 0) + base + (typeof e.level === 'number' ? Math.floor(level * (e.level as number)) : 0);
        const tempHp = typeof e.tempHp === 'number' ? e.tempHp : null;
        out.push({ kind: 'heal', who, amount: amount > 0 && !e.surge ? amount : null, surge: !!e.surge && !e.noSurgeSpent, asIfSurge: !!e.surge && !!e.noSurgeSpent, tempHp, text });
        break;
      }
      case 'forcedMove':
        if ((e.move === 'push' || e.move === 'pull' || e.move === 'slide') && typeof count(e) === 'number') out.push({ kind: 'forced', move: e.move, squares: count(e) as number, who, text });
        break;
      case 'swapPlaces': out.push({ kind: 'forced', move: 'swap', squares: 0, who: typeof e.with === 'string' ? e.with : 'target', text }); break;
      case 'regainPower': {
        if (!mine) break;
        out.push({ kind: 'regainPower', className: typeof e.className === 'string' ? e.className : null, text });
        break;
      }
      // "you can knock the target prone (instead of dealing damage)".
      case 'knockProne': if (!mine) out.push({ kind: 'prone', who, text }); break;
      // "roll a d6 to also gain one of the benefits below" with its printed rows: the table rolls and lays the row's line.
      case 'rollTable': {
        const rows = Array.isArray(e.rows) ? (e.rows as Array<{ min: number; max: number; text: string }>).map(r => ({ min: r.min, max: r.max, text: String(r.text ?? '') })) : [];
        if (typeof e.die === 'string' && rows.length) out.push({ kind: 'rollTable', die: e.die, rows, text });
        break;
      }
      default: break;
    }
  });
  return out;
}

/** The printed shapes the engine leaves to a trigger head or a window the table does not have. */
function printedActs(sentence: string, ab: Record<string, number>, level: number): FeatureAct[] {
  const s = sentence.replace(/\s+/g, ' ');
  const out: FeatureAct[] = [];
  // "(You can spend an action point) to reroll one ranged attack roll or ranged damage roll", "reroll a d20 roll (attack roll,
  // skill check, ability check, or saving throw)", "you can call for a reroll" (of a 1 on an attack), "make two attack rolls
  // against each target of that attack and use either result".
  // 0.8.365 (lane F): "reroll a skill check", "reroll an Arcana check" (the skill roll's offer).
  // "reroll any of the attack's damage dice that come up as a 1 or a 2", "reroll any damage die that shows a 1": the low dice.
  const low = /\breroll (?:any |all |each )?(?:of )?(?:the |its |your |that )?(?:[a-z]+'s? )?damage (?:dice|die)\b[^.]*?\b(?:come|comes|show|shows|roll|rolls|result) (?:up )?(?:as |with )?(?:an? )?(\d+)(?:,? (?:or|and) (?:an? )?(\d+))?/i.exec(s);
  const rr = low ? null : /\breroll (?:one |a |an |the |any )?(?:[a-z]+ )?(attack roll|damage roll|d20 roll|saving throw|check)s?\b([^.]*)/i.exec(s);
  if (low) out.push({ kind: 'reroll', rolls: ['damage'], mode: 'lowDice', atMost: Math.max(parseInt(low[1], 10), low[2] ? parseInt(low[2], 10) : 0), text: s });
  else if (rr) {
    const tail = `${rr[1]} ${rr[2]}`.toLowerCase();
    const rolls = new Set<RollKind>();
    if (/attack roll|d20/.test(tail)) rolls.add('attack');
    if (/damage roll/.test(tail)) rolls.add('damage');
    if (/saving throw/.test(tail)) rolls.add('save');
    if (/^check\b|skill check|ability check/.test(tail)) rolls.add('skill');
    if (rolls.size) out.push({ kind: 'reroll', rolls: [...rolls], mode: 'reroll', text: s });
  } else if (/\bcall for a reroll\b/i.test(s)) out.push({ kind: 'reroll', rolls: ['attack'], mode: 'reroll', text: s });
  else if (/\bmake two attack rolls\b[^.]*\buse either result\b/i.test(s)) out.push({ kind: 'reroll', rolls: ['attack'], mode: 'twice', text: s });
  // 0.8.365 (lane F): "+N to a roll already made" — "you add 1d6 to the triggering roll", "you gain a +4 racial bonus to the
  // attack roll or the saving throw" (after "when you miss … or fail a saving throw"): offered on the hero's next roll of
  // that kind that misses or fails.
  const addTo = /\b(?:you )?(?:can )?(?:add (\+?\d+|\d+d\d+(?:\s*\+\s*\d+)?)|gain an? \+(\d+) (?:[a-z]+ )?bonus) to (the|that|your) (triggering )?(attack roll|saving throw|skill check|check|d20 roll|roll)\b(?: or (?:to )?(?:the|that) (attack roll|saving throw|skill check|check))?/i.exec(s);
  if (addTo && (addTo[3].toLowerCase() === 'that' || addTo[4] || /\b(?:miss|misses|fail|fails)\b/i.test(s))) {
    const raw = (addTo[1] ?? addTo[2] ?? '0').replace(/\s+/g, '');
    const dice = /d/i.test(raw) ? raw : null;
    const flat = dice ? 0 : parseInt(raw.replace('+', ''), 10);
    const named = [addTo[5], addTo[6]].filter(Boolean).map(x => x!.toLowerCase());
    const rolls = new Set<RollKind>();
    for (const n of named) {
      if (n === 'attack roll') rolls.add('attack');
      else if (n === 'saving throw') rolls.add('save');
      else if (/check/.test(n)) rolls.add('skill');
      else { rolls.add('attack'); rolls.add('save'); rolls.add('skill'); }
    }
    if (dice || flat > 0) out.push({ kind: 'reroll', rolls: [...rolls], mode: 'add', add: { flat, dice }, text: s });
  }
  // 0.8.365 (lane F): "that attack deals 2d6 extra fire damage on a hit", "your next ranged attack … deals 1d8 extra damage on
  // a hit", "deals extra damage equal to your Charisma modifier": a damage bonus on the hero's next hit of the kind named.
  const xd = /\b(?:attack|it|you)\b[^.]*?\bdeals? (?:an? )?(?:(\d+d\d+(?:\s*\+\s*\d+)?)|(\d+)) extra(?: (acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder))? damage\b/i.exec(s)
    ?? /\b(?:attack|it|you)\b[^.]*?\bdeals? extra(?: (acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder))? damage equal to (?:your )?(\w+) modifier\b/i.exec(s);
  if (xd && !/\bally\b|\ballies\b/i.test(s.slice(0, xd.index + xd[0].length))) {
    if (xd.length === 4) {
      const dice = xd[1] ? xd[1].replace(/\s+/g, '') : null;
      out.push({ kind: 'nextHit', flat: xd[2] ? parseInt(xd[2], 10) : 0, dice, type: xd[3]?.toLowerCase() ?? null, text: s });
    } else {
      const key = SHORT_KEY[xd[2].charAt(0).toUpperCase() + xd[2].slice(1).toLowerCase()];
      const mod = modOfKey(key, ab);
      if (mod != null && mod > 0) out.push({ kind: 'nextHit', flat: mod, dice: null, type: xd[1]?.toLowerCase() ?? null, text: s });
    }
  }
  // "you also gain an extra action on your next turn"; "(spend an action point) to take a standard action as an immediate
  // interrupt".
  if (/\byou (?:also )?gain an extra action on your next turn\b/i.test(s)) out.push({ kind: 'extraAction', action: 'standard', nextTurn: true, text: s });
  const take = /^(?:you )?(?:can )?(?:spend an action point )?to take an? (standard|move|minor) action as an? (?:immediate interrupt|immediate reaction|free action)\b/i.exec(s);
  if (take) out.push({ kind: 'extraAction', action: take[1].toLowerCase() as 'standard' | 'move' | 'minor', text: s });
  // An ally's action: "one of your allies within 10 squares of you can take a move action as a free action", "enable one ally
  // within 5 squares of you to take a standard action as a free action", "allow an ally within 20 squares of you to make an
  // attack as a free action".
  const ally = /\b((?:one of your allies|one ally|an ally|each ally)(?: within (\d+) squares? of you)?)\b[^.]*?\b(?:can |to )(take an? (?:standard|move|minor) action|make an? (?:melee |ranged )?(?:basic )?attack) as a free action\b/i.exec(s);
  if (ally) out.push({ kind: 'allyAction', action: ally[3].toLowerCase(), who: ally[2] ? `oneAllyWithin${ally[2]}` : 'ally', text: s });
  // "you also gain an extra use of one of your Channel Divinity powers during this encounter": one used power of that name
  // made usable again; "extract a spell you have already used so that you can use it again".
  const extra = /\bgain an? (?:extra|additional) use of (?:one of )?your ([A-Za-z' ]{3,40}?) powers?\b/i.exec(s);
  if (extra) out.push({ kind: 'regainPower', className: extra[1].trim(), text: s });
  else if (/\b(?:a|one) (?:spell|power) you have already used\b[^.]*\buse it again\b/i.test(s)) out.push({ kind: 'regainPower', className: null, text: s });
  // "you can teleport two creatures hit by the attack, swapping their positions".
  if (/\bteleport two creatures\b[^.]*\bswapping their positions\b/i.test(s)) out.push({ kind: 'forced', move: 'swap', squares: 0, who: 'twoTargets', text: s });
  // "you teleport yourself or an ally adjacent to you 5 squares", "you can teleport to a space adjacent to any creature that
  // you can see".
  const tele = /\byou (?:can )?teleport yourself\b[^.]*?\b(\d+) squares?\b/i.exec(s);
  if (tele) out.push({ kind: 'freeMove', mode: 'teleport', squares: parseInt(tele[1], 10), text: s });
  else if (/\byou can teleport to a (?:space|square) adjacent to\b/i.test(s)) out.push({ kind: 'freeMove', mode: 'teleport', squares: null, text: s });
  // "you can use a free action to deal fire damage to each enemy in a close blast 3. The fire damage equals 5 + your Strength
  // modifier."
  const area = /\bdeal (?:(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder) )?damage to each (enemy|creature) in (?:a |the )?(close|area) (blast|burst) (\d+)\b[^.]*\.?\s*(?:the (?:[a-z]+ )?damage equals (\d+)(?:\s*\+\s*your (\w+) modifier)?)?/i.exec(s);
  if (area) {
    const mod = area[7] ? modOfKey(SHORT_KEY[area[7].charAt(0).toUpperCase() + area[7].slice(1).toLowerCase()], ab) : 0;
    const amount = area[6] ? parseInt(area[6], 10) + (mod ?? 0) : null;
    out.push({ kind: 'damage', who: `${area[3].toLowerCase()}${area[4].toLowerCase() === 'blast' ? 'Blast' : 'Burst'}${area[5]}`, amount, dice: null, type: area[1]?.toLowerCase() ?? null, text: s });
  }
  // "grant temporary hit points to that ally … The number of temporary hit points equals 1 + your Constitution modifier at 1st
  // level, 3 + … at 11th level, and 5 + … at 21st level" — the hero's level picks the tier.
  const thp = /\bgrant temporary hit points to (that|an|one|each) ally\b[^.]*\.?\s*the number of temporary hit points equals (\d+) \+ your (\w+) modifier at 1st level, (\d+) \+ your \w+ modifier at 11th level, and (\d+) \+ your \w+ modifier at 21st level\b/i.exec(s);
  if (thp) {
    const mod = modOfKey(SHORT_KEY[thp[3].charAt(0).toUpperCase() + thp[3].slice(1).toLowerCase()], ab) ?? 0;
    const base = parseInt(level >= 21 ? thp[5] : level >= 11 ? thp[4] : thp[2], 10);
    out.push({ kind: 'heal', who: thp[1].toLowerCase() === 'each' ? 'eachAlly' : 'triggeringAlly', amount: null, surge: false, asIfSurge: false, tempHp: base + mod, text: s });
  }
  return out;
}

const DEFENSE_OF: Record<string, DefenseName> = { ac: 'ac', 'armor class': 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };
const WEAPON_GROUPS = 'axe|bow|crossbow|flail|hammer|heavy blade|light blade|mace|pick|polearm|sling|spear|staff|unarmed|whip';
const POWER_WORDS = 'arcane|divine|martial|primal|psionic|shadow|elemental|acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder|charm|fear|illusion|teleportation|reliable';
const SKILL_NAMES = 'Acrobatics|Arcana|Athletics|Bluff|Diplomacy|Dungeoneering|Endurance|Heal|History|Insight|Intimidate|Nature|Perception|Religion|Stealth|Streetwise|Thievery';

/** 0.8.365 (lane F, K2's leftover a): the kind of roll a reroll / extra-damage sentence names — "one ranged attack roll or
 *  ranged damage roll", "an attack roll against Will", "a melee attack made with a light blade", "a weapon attack", "an
 *  arcane power", "an Arcana check". Undefined when it names none (any roll of its kind). */
export function rollScopeOf(sentence: string): RollScope | undefined {
  const s = sentence.replace(/\s+/g, ' ');
  const scope: RollScope = {};
  const attack = new Set<AttackKindName>();
  for (const m of s.matchAll(/\b(melee|ranged|close|area)\b(?=(?: or (?:melee|ranged|close|area))? (?:basic |weapon |implement )?(?:attack|damage)\b)/gi)) attack.add(m[1].toLowerCase() as AttackKindName);
  for (const m of s.matchAll(/\b(melee|ranged|close|area) or (melee|ranged|close|area)\b/gi)) { attack.add(m[1].toLowerCase() as AttackKindName); attack.add(m[2].toLowerCase() as AttackKindName); }
  if (attack.size) scope.attack = [...attack];
  const vs = new Set<DefenseName>();
  for (const m of s.matchAll(/\b(?:against|vs\.?) (?:an? |the |its |that )?(?:(?:enemy|target|creature)'s )?(AC|Armor Class|Fortitude|Reflex|Will)\b(?:,? (?:or|and) (AC|Fortitude|Reflex|Will)\b)?/gi)) {
    for (const d of [m[1], m[2]]) if (d) vs.add(DEFENSE_OF[d.toLowerCase()]);
  }
  if (vs.size) scope.vs = [...vs];
  if (/\bweapon (?:attack|power)s?\b|\bwith a weapon\b/i.test(s)) scope.weapon = true;
  if (/\bimplement (?:attack|power)s?\b|\b(?:using|with|through) an implement\b/i.test(s)) scope.implement = true;
  const groups = new Set<string>();
  for (const m of s.matchAll(new RegExp(String.raw`\b(?:with|using|wielding|made with) (?:a|an|your) (${WEAPON_GROUPS})s?\b(?: or (?:a|an) (${WEAPON_GROUPS})s?\b)?`, 'gi'))) {
    for (const g of [m[1], m[2]]) if (g) groups.add(g.toLowerCase());
  }
  if (groups.size) scope.groups = [...groups];
  const keywords = new Set<string>();
  for (const m of s.matchAll(new RegExp(String.raw`\b(?:an?|one|your) (${POWER_WORDS})(?: or (${POWER_WORDS}))? (?:attack )?(?:power|attack)s?\b`, 'gi'))) {
    for (const k of [m[1], m[2]]) if (k) keywords.add(k.toLowerCase());
  }
  if (keywords.size) scope.keywords = [...keywords];
  const skills = new Set<string>();
  for (const m of s.matchAll(new RegExp(String.raw`\b(${SKILL_NAMES})(?: or (${SKILL_NAMES}))? checks?\b`, 'g'))) {
    for (const k of [m[1], m[2]]) if (k) skills.add(k.toLowerCase());
  }
  if (skills.size) scope.skills = [...skills];
  return Object.keys(scope).length ? scope : undefined;
}

/** 0.8.365 (lane K2): the acts a feature's line names, sentence by sentence (the sentence after its lead, featureUseLine).
 *  A sentence about another creature's own turn ("…, you can't use the power from your new aspect until …") names none. */
export function featureActsOf(text: string | null | undefined, abilities?: Record<string, number> | null, level = 1): FeatureAct[] {
  const ab = shortAbilities(abilities);
  const out: FeatureAct[] = [];
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  // "The fire damage equals 5 + your Strength modifier." carries on the sentence before it.
  const sentences = raw.replace(/\.\s+(?=[A-Z])/g, '.\u0000').split('\u0000').filter(Boolean);
  for (let i = 0; i < sentences.length; i++) {
    let s = sentences[i];
    if (i + 1 < sentences.length && /^the (?:[a-z]+ )?(?:damage|number of temporary hit points) equals\b/i.test(sentences[i + 1])) { s = `${s} ${sentences[i + 1]}`; i++; }
    const u = featureUseLine(s);
    // The printed shapes read the sentence as printed too ("… can take a move action as a free action" — the use line drops
    // "as a free action").
    const printed = [...printedActs(u, ab, level), ...printedActs(s, ab, level)];
    const engine = engineActs(u, ab, level).filter(a => !printed.some(p => p.kind === a.kind));
    // 0.8.365 (lane F): a reroll or an extra damage carries the kind of roll its sentence names (read on the printed
    // sentence, trigger head and all: "when you make a ranged attack, …").
    const scope = rollScopeOf(s);
    for (const a of [...printed, ...engine]) out.push(scope && (a.kind === 'reroll' || a.kind === 'nextHit') ? { ...a, scope } : a);
  }
  // One act of each kind and target per line (a sentence the two readers both name).
  const seen = new Set<string>();
  return out.filter(a => { const k = JSON.stringify({ ...a, text: '' }); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** 0.8.365 (lane K2): a feature whose play is a pick between printed options, each on its own line ("Aberrant: You gain a +2
 *  power bonus to all defenses …", "Immortal: You gain resist 5 to all damage …"): the options, when two or more are printed
 *  under a sentence with something to do. The table offers each and lays the chosen line through the reader. */
export function featureOptionsOf(text: string | null | undefined): Array<{ label: string; text: string }> {
  const lines = String(text ?? '').split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
  const opts: Array<{ label: string; text: string }> = [];
  for (const l of lines.slice(1)) {
    const m = /^([A-Z][A-Za-z' -]{1,30}):\s+(.{8,})$/.exec(l);
    if (m) opts.push({ label: m[1].trim(), text: m[2].trim() });
  }
  if (opts.length < 2 || !SOMETHING_TO_DO.test(lines[0] ?? '')) return [];
  // The builder's picks ("You know the spiteful glamor at-will spell", "You have the Darkspiral Aura pact boon") are not a
  // choice made at the table.
  // Nor are a build's own features ("You gain the iron soul flurry of blows power", "At 1st level, you choose two at-will
  // attack powers") under "When you choose your Monastic Tradition, you can choose …".
  if (opts.some(o => /^you (?:know|have) the\b|^you gain the [a-z' -]+ (?:power|feature)\.?$|^at \d+(?:st|nd|rd|th) level\b/i.test(o.text))) return [];
  if (/\bwhen you choose your\b/i.test(lines[0] ?? '')) return [];
  return opts;
}

export type FeatureCoverage = 'lays' | 'acts' | 'note' | 'textOnly' | 'logOnly';
/** 0.8.365 (lane K): what the table does with one Features-group entry, for the scoreboard
 *  (scripts/feature-moments-scoreboard.mjs): lays (counted when used), acts (counted, or a saving throw, at its moment),
 *  note (the reader places a named note with its clock on the creature it names), textOnly (the words laid on the hero as
 *  a named note for its turn — the reader found no creature or clock), logOnly (nothing but a log line: none should be). */
export function featureCoverageOf(f: TableFeature, abilities?: Record<string, number> | null, level = 11): FeatureCoverage {
  if (f.effects.length || f.dice) return 'lays';
  const ms = f.moments ?? [];
  const readings = ms.map(m => (m.save ? null : readFeatureLine(m.body, abilities, level)));
  if (ms.some((m, i) => m.save || readings[i]?.counted || hasSelfActs(featureSelfActsOf(m.body, abilities, level)) || featureActsOf(m.body, abilities, level).length)) return 'acts';
  const use = f.use ? readFeatureLine(f.use, abilities, level) : null;
  if (use?.counted || (f.use && (hasSelfActs(featureSelfActsOf(f.use, abilities, level)) || featureActsOf(f.use, abilities, level).length))) return 'lays';
  // 0.8.365 (lane K2): a pick between printed options, each laid through the reader when chosen.
  if (f.options?.some(o => readFeatureLine(o.text, abilities, level).counted || hasSelfActs(featureSelfActsOf(o.text, abilities, level)) || featureActsOf(o.text, abilities, level).length)) return 'lays';
  if (readings.some(r => r?.effects.length) || use?.effects.length) return 'note';
  // Pressed, a feature lays its use, else its moments' lines, else its text (VttPage onUseFeature).
  if (ms.length || f.use || f.text.trim()) return 'textOnly';
  return 'logOnly';
}

const ACTION_WORDS: Record<string, string> = {
  free: 'Free Action', minor: 'Minor Action', move: 'Move Action', standard: 'Standard Action',
  interrupt: 'Immediate Interrupt', reaction: 'Immediate Reaction', opportunity: 'Opportunity Action', none: 'No Action',
};
const USAGE_WORDS: Record<string, string> = { atWill: 'At-Will', encounter: 'Encounter', daily: 'Daily' };

/** The table's own conditions (data/conditions4e + the designations); anything else is laid as a custom effect. */
const TABLE_CONDITIONS = new Set([
  'blinded', 'dazed', 'deafened', 'dominated', 'grabbed', 'helpless', 'immobilized', 'marked', 'petrified', 'prone',
  'restrained', 'slowed', 'stunned', 'surprised', 'unconscious', 'weakened', 'insubstantial', 'invisible',
  'grantingAdvantage', 'quarry', 'curse', 'oath',
]);
const CUSTOM_LABELS: Record<string, string> = {
  concealed: 'Concealed (partial concealment)', totallyConcealed: 'Totally concealed', cover: 'Cover', superiorCover: 'Superior cover',
  hidden: 'Hidden',
};

function durationOf(word: unknown): TableFeatureEffect['duration'] {
  if (word === 'sont' || word === 'sotnt') return 'untilStartOfNextTurn';
  if (word === 'saveEnds') return 'saveEnds';
  if (word === 'eont' || word === 'eotnt' || word === 'thisTurn') return 'untilEndOfNextTurn';
  return 'encounter';
}

type EffectLike = { kind?: string; condition?: string; conditionId?: string; which?: string; who?: unknown; duration?: unknown };

/** The effects of a compiled card or trigger answer the table can lay; the rest stay in the text. */
export function tableEffectsOf(effects: ReadonlyArray<EffectLike> | undefined, defaultWho: TableFeatureEffect['who']): TableFeatureEffect[] {
  const out: TableFeatureEffect[] = [];
  for (const e of effects ?? []) {
    // 0.8.365 (lane K): the creature that set off a trigger ("When you hit an enemy with an opportunity attack, that enemy is
    // slowed" — who 'triggering') is the one the player targets, never the hero (Fervent Pursuit slowed the ranger).
    const who: TableFeatureEffect['who'] = e.who === 'eachAdjacentEnemy' ? 'eachAdjacentEnemy'
      : e.who === 'self' ? 'self' : e.who === 'target' || e.who === 'triggering' || e.who === 'triggeringEnemy' ? 'target' : defaultWho;
    if (e.kind === 'mark') out.push({ conditionId: 'marked', who: e.who === 'eachAdjacentEnemy' ? 'eachAdjacentEnemy' : 'target', duration: durationOf(e.duration) });
    else if (e.kind === 'designate' && e.which && TABLE_CONDITIONS.has(e.which)) out.push({ conditionId: e.which, who: 'target', duration: 'encounter' });
    else if (e.kind === 'condition') {
      const id = String(e.condition ?? e.conditionId ?? '');
      if (!id) continue;
      if (TABLE_CONDITIONS.has(id)) out.push({ conditionId: id, who, duration: durationOf(e.duration) });
      else out.push({ conditionId: id, customLabel: CUSTOM_LABELS[id] ?? id.replace(/([A-Z])/g, ' $1').toLowerCase(), who, duration: durationOf(e.duration) });
    }
  }
  return out;
}

/** Text that gives the hero something to do — an action, a use limit, a choice ("as a free action", "once per
 *  encounter", "you can use", "immediate interrupt"). A feature with none of these is passive. */
export const SOMETHING_TO_DO = /\bas an? (?:free|minor|move|standard|immediate|opportunity) action\b|\bimmediate (?:interrupt|reaction)\b|\bonce per (?:turn|round|encounter|day)\b|\byou can (?:use(?! your \w+ modifier in place of)|spend|choose|mark|designate|shift|teleport|make)\b|\bonce during each\b/i;

/** 0.8.363 (T2 item 3 — Combat Challenge: "Every time you attack an enemy, whether the attack hits or misses, you can
 *  choose to mark that target. The mark lasts until the end of your next turn."; Warpriest's Challenge: "… you can choose
 *  to mark that enemy for the rest of the encounter"): a mark the hero lays on the creature it attacked — the button marks
 *  the targeted creature(s) with the printed clock. */
export function chosenMarkOf(text: string | null | undefined): TableFeatureEffect | null {
  const t = String(text ?? '').replace(/\s+/g, ' ');
  const m = /\byou can choose to mark (?:that|the|each) (?:target|enemy|creature)s?\b([^.]*)\.(?:\s*(The mark lasts[^.]*)\.)?/i.exec(t);
  if (!m) return null;
  const clock = `${m[1]} ${m[2] ?? ''}`;
  const duration: TableFeatureEffect['duration'] | null = /\buntil the end of your next turn\b/i.test(clock) ? 'untilEndOfNextTurn'
    : /\buntil the start of your next turn\b/i.test(clock) ? 'untilStartOfNextTurn'
    : /\b(?:for the rest of|until the end of) the encounter\b/i.test(clock) ? 'encounter' : null;
  return duration ? { conditionId: 'marked', who: 'target', duration } : null;
}

/** 0.8.363 (T2 item 3): the powers a feature's thing to do names — "you can use the divine challenge power", "you can use
 *  your orb of Imposition power", "You gain the inevitable shot power" — lowercase, as the bar's names are compared. */
export function powersNamedBy(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of String(text ?? '').matchAll(/\byou (?:can use|gain) (?:your |the )?([A-Za-z][\w'’ -]{2,40}?) power\b/gi)) out.push(m[1].trim().toLowerCase());
  return out;
}

/** "moved" → the words a player reads for when a trigger answers. */
function whenWords(t: { when?: string; filter?: Record<string, unknown> }): string {
  const f = t.filter ?? {};
  if (t.when === 'moved') return `after you move${typeof f.movedAtLeast === 'number' ? ` ${f.movedAtLeast} or more squares from where you started your turn` : ''}${f.ownTurn ? ' during your turn' : ''}`;
  if (t.when === 'hit') return `when you hit${f.requiresCA ? ' with combat advantage' : ''}${f.oncePerTurn ? ', once per turn' : f.oncePerRound ? ', once per round' : ''}`;
  if (t.when === 'endOfTurn') return 'at the end of your turn';
  if (t.when === 'startOfTurn') return 'at the start of your turn';
  return t.when ?? '';
}

/**
 * The Features group for these compiled features. `barNames` are the cards already on the power bar (lowercase) — a
 * feature the sheet also lists as a power (Hunter's Quarry, Warlock's Curse are printed as powers and granted as such)
 * stays a power and is not repeated here.
 */
export function tableFeaturesFrom(
  compiled: ReadonlyArray<{ source: TableFeatureSource; c: Pick<CompiledFeature, 'powers' | 'triggers'> }>,
  barNames: ReadonlyArray<string> = [],
): TableFeature[] {
  const onBar = new Set(barNames.map(n => n.trim().toLowerCase()));
  const out: TableFeature[] = [];
  const seen = new Set<string>();
  const add = (f: TableFeature) => {
    const key = f.name.trim().toLowerCase();
    if (seen.has(key) || onBar.has(key)) return;
    seen.add(key);
    out.push(f.text ? { ...f, text: readableFeatureText(f.text) } : f);
  };
  for (const { source, c } of compiled) {
    const text = (source.text ?? '').trim();
    const moments = featureMomentsOf(text);
    const withMoments = moments.length ? { moments } : {};
    let placed = false;
    for (const p of c.powers ?? []) {
      if (p.kind !== 'feature') continue; // a feature that grants a real power hands it to the power bar
      const pp = p as typeof p & { ownTurnOnly?: boolean; special?: string };
      add({
        id: p.id, name: p.name, source: source.name, kind: source.kind,
        action: ACTION_WORDS[String(p.action)] ?? String(p.action ?? ''),
        usage: USAGE_WORDS[p.usage?.kind ?? ''] ?? null,
        text: pp.special?.trim() || text,
        effects: tableEffectsOf([...(p.effect ?? []), ...(p.hit ?? [])] as EffectLike[], 'target'),
        ...(pp.ownTurnOnly ? { ownTurnOnly: true } : {}),
        ...withMoments,
        // 0.8.365 (lane K): a card the compiler built with nothing the table lays still lays its words when pressed.
        ...(((u) => (u ? { use: u } : {}))(featureUseText(text, moments))),
      });
      placed = true;
    }
    if (placed) continue;
    for (const t of c.triggers ?? []) {
      const then = (t.then ?? {}) as { effects?: EffectLike[]; extraDamage?: { dice?: string } };
      const selfEffects = tableEffectsOf(then.effects, 'self').filter(e => e.who === 'self');
      const dice = then.extraDamage?.dice;
      if (!selfEffects.length && !dice) continue;
      const filter = (t.filter ?? {}) as Record<string, unknown>;
      add({
        id: `feature:${source.id}`, name: source.name, source: source.name, kind: source.kind,
        action: ACTION_WORDS[String(t.actionCost ?? 'none')] ?? 'No Action',
        usage: filter.oncePerTurn ? 'Once per turn' : filter.oncePerRound ? 'Once per round' : null,
        text,
        effects: selfEffects,
        ...(dice ? { dice } : {}),
        when: whenWords(t as { when?: string; filter?: Record<string, unknown> }),
        ...(filter.ownTurn ? { ownTurnOnly: true } : {}),
        ...withMoments,
      });
      placed = true;
      break;
    }
    // A choice carrier ("Choose one pact", "Choose one of the following options") is the builder's: what was chosen is
    // its own element on the sheet.
    if (placed || !text) continue;
    // 0.8.363 (T2 item 3): a feature that acts at a moment (second wind, an action point, the turn's start or end) is
    // shown and offered then, even with nothing to press (Earthstrength, Font of Life, the paragon paths' "… Action").
    // 0.8.365 (lane K): a bloodied / hit / miss / critical-hit moment joins the group alone only when the reader counts it.
    const joins = moments.some(m => WATCHED_ALONE.has(m.moment) || readFeatureLine(m.body).counted);
    if (moments.length && !SOMETHING_TO_DO.test(text) && joins) {
      add({
        id: `feature:${source.id}`, name: source.name, source: source.name, kind: source.kind,
        action: 'No Action', usage: null, text, effects: [],
        when: [...new Set(moments.map(m => MOMENT_WHEN[m.moment]))].join('; '), moments,
      });
      continue;
    }
    if (!SOMETHING_TO_DO.test(text) || /^[^.]*\bchoose one\b/i.test(text)) continue;
    // 0.8.365 (lane K2 — Channel Divinity: "The special ability or power you invoke works just like your other powers"): a
    // feature that only frames powers the hero holds as cards — those cards are on the bar.
    if (/\bworks just like your other powers\b/i.test(text)) continue;
    // 0.8.363 (T2 item 3): "Choose one pact." in a later sentence (Eldritch Pact) is a choice carrier too.
    // 0.8.363 (T2 item 7, found by the table probe): so is "you can choose the following Runic Artistry option instead"
    // (Runic Artistry, shown as a button that only wrote a log line).
    if (/\bchoose (?:one (?:pact|option|of the following)\b|the following\b[^.]*\boptions?\b)/i.test(text)) continue;
    // 0.8.363 (T2 item 3): a feature whose thing to do is a power it names ("You can use the divine challenge power to
    // mark an enemy of your choice"; "Once per encounter, you can use your Wand of Accuracy power") is that power's button
    // on the power bar, when the bar has it.
    const named = powersNamedBy(text);
    if (named.length && named.every(n => onBar.has(n))) continue;
    // 0.8.365 (lane K): every "you can" is a standing permission (the sheet or the builder holds it): passive. A sentence a
    // moment already offers is not pressed again.
    const use = featureUseText(text, moments);
    if (!use && !moments.length) continue;
    const act = /\bas an? (free|minor|move|standard) action\b/i.exec(text)?.[1]?.toLowerCase()
      ?? (/\bimmediate interrupt\b/i.test(text) ? 'interrupt' : /\bimmediate reaction\b/i.test(text) ? 'reaction' : null);
    const lim = /\bonce per (turn|round|encounter|day)\b/i.exec(text)?.[1]?.toLowerCase();
    add({
      id: `feature:${source.id}`, name: source.name, source: source.name, kind: source.kind,
      action: act ? ACTION_WORDS[act] : 'See text',
      usage: lim ? (lim === 'encounter' ? 'Encounter' : lim === 'day' ? 'Daily' : `Once per ${lim}`) : null,
      text,
      effects: ((mk) => (mk ? [mk] : []))(chosenMarkOf(text)),
      ...(use ? { use } : {}),
      ...(((o) => (o.length ? { options: o } : {}))(featureOptionsOf(text))),
      ...(moments.length ? { when: [...new Set(moments.map(m => MOMENT_WHEN[m.moment]))].join('; '), moments } : {}),
    });
  }
  return out;
}
