/**
 * 0.8.365 (lane Z — "zones the table does not read"): the zone sentences read by KIND, whole, before `parseZoneText`
 * (effectText.ts) cuts a zone's text into clauses — for both tables (the delve's compiler and the by-hand table's
 * utils/zoneTiming read the same `parseZoneText`).
 *
 * Of 525 Zone-keyword powers, 193 said "the table does not read this zone's text". Read by what each sentence does:
 *
 *   - the POWER'S OWN line printed in the zone's text, resolved with the power and not by the zone — "You also teleport up to
 *     5 squares", "You can then shift up to your speed", "You then make the following attack", "You are removed from play
 *     until the zone ends", a bare damage line ("2d8 + Intelligence modifier damage") (`own`);
 *   - an ACTION the zone gives its owner or the creatures in it — "As a move action, you can move the zone 3 squares", "As a
 *     minor action, you can slide one creature within the zone 2 squares", "You can use the Grease Attack power, using a
 *     square within the zone as the origin square", "While within the zone, you and any ally can teleport 2 squares as a
 *     move action" (`actions`: the table reminds the one who may take it, at its turn);
 *   - a sentence that needs a PERSON, with its own reason (`notes`, "— by hand: <why>"): a choice made when the power is
 *     used ("Choose acid, cold, fire, lightning, or thunder", "(your choice)"), an event the table does not see ("When any
 *     enemy that starts in the zone is pushed, pulled, or slid, …"), a roll and its table ("roll 1d6 to determine what
 *     happens"), an off-map fact ("magic portals fail to function", "cannot be raised as undead"), the zone's end on an
 *     event;
 *   - a sentence the tables cannot apply YET, with its exact reason (`notes`, "— not applied by the table (<why>); apply it
 *     by hand"): a bonus for attacks AGAINST creatures in the zone, a bonus scoped to some attacks ("against opportunity
 *     attacks"), a rule for some creatures only ("undead", "bloodied"), a move stopped or charged at the zone's edge.
 * And text rewrites that put a printed sentence into the words the clause reader already reads (`normalizeZoneText1206`).
 *
 * No power names: every rule is a kind of sentence. Lookbehind-free (rules/lookbehindFree.ts — Safari 16.0–16.3).
 */

import { readZoneGap1206, CLAUSE_READS, zoneSubjectOf1206, type ZoneGapRead } from './zoneGaps1206.js';
import { tickSubjectOf, twoSidedTicks } from './oGrammarC.js';
import type { ZoneEventRead1206 } from './zoneEvents1206.js';
import type { AttackKind, ZoneAct1206, ZoneEffects } from './types.js';

export type ZoneActionCost = 'free' | 'minor' | 'move' | 'standard' | 'opportunity' | 'immediate' | 'atWill' | 'any';

/** An action the zone gives: to its owner (`who: 'owner'`), or to the creatures standing in it that the filter names. */
export interface ZoneAction1206 {
  who: 'owner' | 'ally' | 'allyOrSelf' | 'enemy' | 'creature';
  action: ZoneActionCost;
  text: string;
  /** 0.8.365 (lane Z3): what it does, read by kind (zoneActs1206.ts), or why it is said only. */
  do?: ZoneAct1206['do'];
  why?: string;
}

export interface ZoneSentences1206 {
  /** The text left for the clause reader. */
  rest: string;
  /** The power's own lines (resolved with the power, not by the zone). */
  own: string[];
  actions: ZoneAction1206[];
  /** A sentence with its own reason: "— by hand: …" (a person's) or "— not applied by the table (…); apply it by hand". */
  notes: string[];
  /** 0.8.365 (lane Z2 — zoneGaps1206.ts): fields read whole from a sentence, merged into the zone's table. */
  fx: ZoneEffects[];
  /** 0.8.365 (Z2): sentences put into the clause reader's words, each read into a table of its own (`only`, `exceptOwner`). */
  scoped: Array<NonNullable<ZoneGapRead['scoped']>>;
  /** 0.8.365 (Z2): "The bonus applies to melee attacks and ranged attacks" — the kinds the zone's bonuses hold for. */
  scopeAttack?: AttackKind[];
  /** 0.8.365 (lane Z3): events the engine raises, with what the zone does (zoneEvents1206.ts), read once the rest is. */
  events: ZoneEventRead1206[];
  /** 0.8.365 (lane Z3): "When you leave the zone, you …" — the owner's leaving. */
  leaves: string[];
}

/** Sentences, split after ". " / "! " / "? " / ": " before a bullet — no lookbehind. A list after a colon stays with it. */
function sentences(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const part of text.split(/([.!?])\s+/)) {
    // "Attack: Wisdom vs. Fortitude" — the stop of "vs." ends no sentence.
    if (/^[.!?]$/.test(part)) {
      if (part === '.' && /\bvs$/i.test(cur)) { cur += '. '; continue; }
      out.push(`${cur}${part}`.trim()); cur = '';
    } else cur += part;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

const strip = (s: string): string => s.replace(/[.\s]+$/, '');
const INTRO = /^(?:in addition|also|further|furthermore|then|additionally),?\s+/i;

const COST: Array<[RegExp, ZoneActionCost]> = [
  [/\bas an? free action\b|\buse a free action\b|^free action\s*:/i, 'free'],
  [/\bas an? minor action\b|\buse a minor action\b|\btake a minor action\b|\bas part of a minor action\b|^minor action\s*:/i, 'minor'],
  [/\bas an? move action\b|\buse a move action\b|\bas part of a move action\b|\btake a move action\b|^move action\s*:/i, 'move'],
  [/\bas an? standard action\b|\buse a standard action\b|\btake a standard action\b|^standard action\s*:/i, 'standard'],
  [/\b(?:as an?|use an?) opportunity action\b/i, 'opportunity'],
  [/\bas an? immediate (?:reaction|interrupt)\b/i, 'immediate'],
  [/\bat will\b/i, 'atWill'],
];
function costOf(s: string): ZoneActionCost | null {
  for (const [re, c] of COST) if (re.test(s)) return c;
  return null;
}

/** "you can use the Grease Attack power", "you can take the following actions", "you can move the zone …". */
const OWNER_ACTS = /^(?:(?:while|until|as long as) [^,]+,\s*)?(?:once per (?:round|turn),?\s*)?(?:as (?:an?|part of a) [a-z]+ action,?\s*)?you (?:can|may)\b|^(?:move|minor|standard|free) action\s*:|^you (?:can )?(?:move|push) (?:the|one|each) zone\b/i;
const OWNER_ACT_WHAT = /\b(?:use the [^.]{1,60}?\bpower\b|use the power [A-Z][^.]{1,60}|use the secondary power|make the secondary attack|take the following actions|perform the following actions|move (?:the|one) zone|push the zone|expand or contract the zone|slide (?:one|each|a|any) creature|teleport (?:a|one|any) creature|teleport to a square in the zone|fly your speed)\b/i;
/** The creatures in the zone: "While within the zone, you and any ally can teleport 2 squares as a move action". */
const OCCUPANT_ACTS = /^(?:while (?:within|in|inside) the zone,\s*)?((?:you (?:and|or) (?:any|each|your) all(?:y|ies)|any all(?:y|ies)|each ally|your allies|allies|any enemy|each enemy)(?: who (?:is|are) within the zone| within the zone| within \d+ squares of you)?) (?:can|may)\b/i;

/** The power's own resolution, printed among the zone's sentences. */
const OWN: RegExp[] = [
  /^you (?:also |then |can then |can |must |immediately )?(?:teleport|shift|move up to your speed|move your speed|are removed from play|reappear|return to|spend a healing surge|regain hit points as normal)\b/i,
  /^(?:you (?:then )?)?make (?:the following|an?|the primary|the secondary) attack\b|^you make an attack\b|^when the zone appears, make the following attack\b/i,
  /^remove yourself from play\b/i,
  /^at the (?:start|end) of your next turn, you (?:reappear|regain|return|reenter)\b/i,
  /^when you return to play\b/i,
  /^you gain (?:combat advantage against the triggering|darkvision until)\b/i,
  /\bwith this attack\b/i,
  /^(?:level \d+:\s*)?\d+(?:d\d+|\[w\])?\s*(?:\+\s*(?:your\s+)?[a-z]+(?: or [a-z]+)? modifier\s*)?(?:[a-z]+(?:,? (?:and )?[a-z]+)*\s+)?damage\.?$/i,
];

/** A sentence that continues the one before it ("On a success, …", "If you do so, …", "You must then …"). */
const CONTINUES = /^(?:on a (?:success|failure|hit|miss|save)|if (?:you do so|it does|so|that enemy is already|(?:the|that) (?:creature|enemy|target) is already)|(?:while (?:within|in|inside) the zone,\s*)?those creatures\b|you must then|the creature then|then\b|instead\b|it is restrained instead|until it dies again|it has \d+ hit points?|when it reappears|if you roll|\d+\s*[—–-]|[•♦])/i;

type Rule = { re: RegExp; why: string; gap?: boolean };
/** Whole sentences that need a person, or that the tables do not apply yet — each with its own reason. */
const RULES: Rule[] = [
  // A choice made when the power is used.
  { re: /^choose\b|\bwhen you use this power, choose\b|\bchoose (?:an?|one) (?:ally|enemy|creature)\b|\bcan choose one of the following\b|\(your choice\)|\bthe chosen (?:type|ally|enemy|origin|creature)\b|\bof that origin\b|\bthat enemy has resistance\b|\bsubject to that effect\b|^[•♦]/i, why: 'a choice made when the power is used — the table has no input for it' },
  // Rolls and their tables.
  { re: /\broll (?:a |1)?d\d+\b|\bin a random direction\b/i, why: 'a roll and what it does — roll it and apply it by hand' },
  { re: /\btake 10 on\b|\bchoose to take 10\b|\bas if the creature rolled a 10\b|\bdoesn't make d20 rolls\b|\bdoes not make d20 rolls\b/i, why: 'taking 10 instead of rolling is decided at the table' },
  { re: /\baction point\b/i, why: 'action points are spent at the table by hand' },
  // Off the map, or no effect in a fight.
  { re: /\b(?:other planes|extradimensional spaces|magic portals)\b/i, why: 'no effect on a battle map' },
  { re: /\bcannot be raised as undead\b|\bcontract diseases?\b/i, why: 'no effect in the fight' },
  { re: /\bpit, chasm\b|\bsafe, passable ground\b|\bplace the following illusions\b|\bvertical surface\b/i, why: 'terrain on the map — change it by hand' },
  { re: /\btwo zones\b|\beither of the zones\b|\bthe zones last\b|\bthe other zone\b/i, why: 'two linked zones — place and link the second by hand' },
  { re: /\bany effect that refers to\b/i, why: 'a rule that changes how other effects measure — the DM applies it' },
  { re: /\brises? at the start of its next turn as an undead\b/i, why: 'a creature rises under your control — the DM adds it' },
  // The zone's end on an event.
  { re: /\bthe zone ends if\b|\bor until a creature uses\b|\buntil you leave it\b|\bthat lasts until you reappear\b/i, why: 'the zone ends on an event — end it by hand' },
  { re: /\bthe zone ends at the end of your turn if\b/i, why: 'the zone ending when its owner stands in it is not checked', gap: true },
  // Movement rules at the zone's edge.
  { re: /\bcan(?:not|'t) (?:willingly )?(?:enter|leave)\b|\bcannot leave the zone\b|\bno creature can leave\b/i, why: 'a creature is not stopped at the zone\'s edge', gap: true },
  { re: /\bcan(?:not|'t) teleport into\b|\bteleport into (?:it|the zone)\b|\bcan(?:not|'t) be pulled(?:,| or) pushed\b/i, why: 'a move INTO the zone is not checked', gap: true },
  { re: /\bits move ends\b|\bends? (?:their|its) current movement\b|\bits movement ends\b/i, why: 'a move is not stopped on entering the zone', gap: true },
  { re: /\bcharges?, its movement cannot include\b/i, why: 'a charge\'s path is not checked against the zone', gap: true },
  { re: /^(?!.*\b(?:costs|requires) \d+ extra squares? of movement to enter\b).*\bextra squares? of movement\b/i, why: 'the extra cost to enter or leave the zone is not charged', gap: true },
  { re: /\bends? its move in\b|\bends? its movement (?:in|within)\b/i, why: 'the end of a creature\'s move is not a moment the table tracks', gap: true },
  { re: /\buntil it escapes\b/i, why: 'an escape from the zone is not offered', gap: true },
  { re: /\bmust succeed on a saving throw or\b/i, why: 'a saving throw to resist the zone is not rolled', gap: true },
  { re: /\bstarts its turn within the zone and ends its turn outside\b/i, why: 'a creature that left the zone during its turn is not tracked', gap: true },
  // Attacks AGAINST creatures in the zone.
  { re: /\bagainst (?:any |each )?(?:enem(?:y|ies)|creatures?|targets?) (?:that (?:is|are) |who (?:is|are) )?(?:with)?in the zone\b|\bagainst (?:each|any) creature within the zone\b|\b(?:hits?|attack(?:ing|s)?) (?:an?|any) (?:enemy|creature) that is within the zone\b|\bwhen attacking any enemy that is within the zone\b|\bagainst targets within the zone\b|\bagainst targets in the zone\b|\bagainst the target\b|\bwithin the zone on a natural attack roll\b/i, why: 'a bonus for attacks against creatures in the zone is not added by the table', gap: true },
  // A bonus scoped to some attacks.
  { re: /\bagainst (?:opportunity|ranged|melee|close|area)(?: attacks and area)? attacks\b|\bagainst attacks that (?:deal|target)\b|\bto melee and close attacks\b|\bagainst ongoing\b|\bto end ongoing damage\b|\bmade through it\b|\bagainst close attacks and area attacks\b|\bto attacks from enemies from which\b|\bagainst traps\b|\bcaused by a trap\b/i, why: 'the bonus holds against some attacks only, which the table does not tell apart', gap: true },
  // Some creatures only.
  { re: /\bundead\b|\bshadow origin\b|\belemental enem|\baberrant creature\b|\bbloodied ally\b|\bnonbloodied\b|\bmarked by you\b|\bvulnerable to radiant damage starts\b|\bdazed creatures\b|\bprimary target cannot\b/i, why: 'it holds for some creatures only, which the table does not tell apart', gap: true },
  // Rules the tables have no lever for yet.
  { re: /\bphasing\b|\binsubstantial (?:creatures|quality)\b|\beffects of concealment\b|\bbenefit from invisibility\b|\bignore the insubstantial\b|\bimmunities and resistances\b/i, why: 'a creature losing a defence it has (phasing, insubstantial, invisibility, resistances) is not applied', gap: true },
  { re: /\binvisible to enemies within the zone\b/i, why: 'invisibility to some creatures only is not applied', gap: true },
  { re: /\blessened by \d+\b|\bequal to the number of enemies within the zone\b|\bwould bring an enemy closer to you\b/i, why: 'a value counted or compared during play is not worked out', gap: true },
  { re: /^an? (?:enemy|creature|ally) that (?:begins|starts) its turn within \d+ squares of you\b/i, why: 'it is measured from the caster, not the zone', gap: true },
  { re: /\bthe origin square of the zone\b/i, why: 'only the zone\'s origin square acts, which the table does not tell apart from the rest', gap: true },
  { re: /\b(?:who|that) hits with an attack\b/i, why: 'a rider on a hit by a creature in the zone is not added by the table', gap: true },
  { re: /\bthe bonus applies to (?:melee|ranged|close|area)\b/i, why: 'the bonus holds for some attacks only, which the table does not tell apart', gap: true },
  { re: /\bwithout needing to have superior cover\b/i, why: 'hiding without superior cover is not allowed by the table\'s Hide', gap: true },
  { re: /\bdarkvision while\b|\bhave darkvision\b/i, why: 'darkvision is not tracked by the table', gap: true },
  { re: /\bknocked prone in the zone\b/i, why: 'a creature knocked prone in the zone is not watched for', gap: true },
  { re: /\bdo not fall unconscious\b|\brequired to make death saves\b|\bsuccumbs to whatever state\b/i, why: 'the rule that creatures in the zone do not fall or die is not applied', gap: true },
  { re: /\b(?:enters the zone|starts its turn there|starts its turn (?:in|within) the zone)\b[^.]*\bgains? (?:vulnerable|resist)\b(?![^.]*\b(?:until|while)\b)/i, why: 'no end is printed for what the zone gives — the DM rules how long it lasts' },
  { re: /\bzone of obscured terrain\b|\bas obscured terrain\b/i, why: 'how obscured "obscured terrain" is (lightly or heavily) is the DM\'s call' },
  { re: /\beach zone lasts\b/i, why: 'several zones — place and end each by hand' },
  { re: /^(?:once per (?:turn|round),\s*)?when (?:any|an?|each) (?:enemy|creature)(?: other than you)? enters the zone(?: or ends its turn there)?, you (?:can|may)\b/i, why: 'the owner\'s action when a creature enters is not prompted', gap: true },
  { re: /\bthe zone moves with (?:the|your) spirit companion\b/i, why: 'the zone is not moved with the spirit companion — move it with the companion', gap: true },
  { re: /\badjacent to your spirit companion\b|\bwhile your spirit companion is within the zone\b/i, why: 'it depends on where the spirit companion stands, which the zone does not track', gap: true },
  { re: /\buse a power that has the\b/i, why: 'powers of a keyword are not blocked by the table', gap: true },
  { re: /\bmakes? a saving throw\b|\bcan make a saving throw against each\b/i, why: 'a saving throw the zone grants is not prompted', gap: true },
  { re: /\bgains three benefits\b|\bgains the following benefit\b/i, why: 'a set of benefits the table does not apply together', gap: true },
  { re: /\bwhile you remain within the zone, each turn, you gain an extra\b|\bgain an extra move action\b|\bcan take an? (?:standard|move|minor) action as an? free action\b/i, why: 'an extra action each turn is not given by the table', gap: true },
  { re: /\bignore hindering terrain and difficult terrain\b/i, why: 'creatures ignoring terrain in the zone is not applied', gap: true },
  { re: /\bdamage equal to double its\b/i, why: 'an amount from the creature\'s own vulnerability is not worked out', gap: true },
  { re: /\bthree squares of the burst which are farthest from you\b/i, why: 'the zone\'s squares are picked from the burst by hand', gap: true },
];

/** The "some creatures only" rule (RULES above). */
const SOME_CREATURES = RULES.find(r => /some creatures only/.test(r.why))!;
const TICK_AT = /\b(?:enters?|starts? (?:its|their|his or her) turn|ends? (?:its|their|his or her) turn)\b/i;
/** 0.8.365 (lane G): a tick sentence of a TWO-SIDED zone whose subject's qualifier the clause reader already reads
 *  (O-GRAMMAR-C, 0.8.351: `tickSubjectOf` — "A demon or an undead creature that ends its turn in the zone takes …", "Any
 *  bloodied ally who starts his or her turn …") stays with the clause reader: the side's own table carries the qualifier as a
 *  `when`. Said by hand, the sentence's side went missing and the other side's tick fell back to every creature (Healing Sun
 *  healed the enemies). Only when the qualifier is the sentence's whole reason: nothing else in it matches the rule. */
function tickQualifierRead(base: string, twoSided: boolean): boolean {
  if (!twoSided) return false;
  const t = tickSubjectOf(base);
  if (!t?.qualifier) return false;
  const at = base.search(TICK_AT);
  if (at < 0 || SOME_CREATURES.re.test(base.slice(at))) return false;
  const q = JSON.stringify(t.qualifier);
  let head = base.slice(0, at);
  if (/target\.creatureType/.test(q)) head = head.replace(/\b(?:demon|devil|undead|elemental|fey|shadow|immortal|aberrant|construct|beast|humanoid|natural)\b/gi, '');
  if (/target\.isBloodied/.test(q)) head = head.replace(/\b(?:bloodied|isn't bloodied|is not bloodied)\b/gi, '');
  return !SOME_CREATURES.re.test(head);
}

/** Clauses cut from a sentence whose other clauses are read ("each ally gains a +2 bonus to all defenses AND ADDS 5 TO HIS OR
 *  HER HEALING SURGE VALUE"). */
const CLAUSE_NOTES: Rule[] = [
  { re: /,?\s*and cannot contract diseases from enemy attacks/i, why: 'no effect in the fight' },
  { re: /,?\s*and if the ally rolls a natural 20 on a death saving throw, [^.]+/i, why: 'spending two healing surges on a natural 20 is not applied', gap: true },
];

const LIST_ITEM = String.raw`(?:attack rolls|saving throws|all defenses|damage rolls|AC|Fortitude|Reflex|Will)`;
/** "a +2 power bonus to attack rolls, saving throws, and all defenses" — one bonus to each; a defense list ("AC, Fortitude,
 *  and Reflex") is one defense bonus. */
function splitBonusList(s: string): string {
  const m = new RegExp(String.raw`^(.*?\ban?\s+[+-]\d+\s+(?:[a-z]+\s+)?(?:bonus|penalty)\s+to\s+)(${LIST_ITEM}(?:,\s*${LIST_ITEM})+,?\s+and\s+${LIST_ITEM})(.*)$`, 'i').exec(s);
  if (!m) return s;
  const items = m[2].split(/,\s*(?:and\s+)?|\s+and\s+/).map(x => x.trim()).filter(Boolean);
  if (items.every(x => /^(?:AC|Fortitude|Reflex|Will)$/i.test(x))) return s;
  return items.map(x => `${m[1]}${x}${m[3].replace(/[.\s]+$/, '')}.`).join(' ');
}

/** A sentence a rule matched, cut to the clause the rule is about when its other clauses stand alone ("The zone is
 *  difficult terrain, AND ANY CREATURE THAT ENDS ITS TURN THERE IS IMMOBILIZED UNTIL IT ESCAPES"; "you and any allies gain
 *  resist 10 fire and resist 10 acid AND A +2 POWER BONUS TO SAVING THROWS AGAINST ONGOING FIRE DAMAGE"): the clause is said
 *  by hand, the rest is read. */
function narrowed(s: string, re: RegExp): { keep: string; cut: string } | null {
  const body = strip(s);
  // "A, and B" — only where B is a clause of its own (a subject or an event leads it), not the tail of a list ("ignore
  // cover, concealment, and total concealment when …").
  let m = /^(.+?),\s+and\s+((?:any|each|the|it|its|they|their|that|when|whenever|if|you|your|enemies|allies|creatures)\b.+)$/i.exec(body);
  if (m && !re.test(m[1]) && re.test(m[2])) return { keep: `${m[1]}.`, cut: m[2] };
  if (m && re.test(m[1]) && !re.test(m[2]) && !/^(?:when|whenever|if|it|its|that|they|their)\b/i.test(m[2])) {
    return { keep: `${m[2].charAt(0).toUpperCase()}${m[2].slice(1)}.`, cut: m[1] };
  }
  m = /^((?:while [^,]+,\s*)?[^,]*?\b(?:gain|gains|have|has)\s+)(.+)$/i.exec(body);
  if (m) {
    const items = m[2].split(/\s+and\s+(?=(?:an?\s+[+-]\d|resist\s+\d|regeneration\b|vulnerable\s+\d|concealment\b|combat advantage\b))/i);
    const keep = items.filter(x => !re.test(x));
    const cut = items.filter(x => re.test(x));
    // A scope at the end of a list of the same kind ("a +1 bonus to attack rolls and a +4 bonus to damage rolls AGAINST ANY
    // ENEMY WITHIN THE ZONE") is the whole list's; only a different kind of item is cut from the rest.
    const kind = (x: string): string => (/^resist/i.test(x) ? 'resist' : /\b(?:bonus|penalty)\b/i.test(x) ? 'bonus' : x);
    const sameKind = cut.some(c => keep.some(k => kind(k) === kind(c)));
    if (items.length > 1 && keep.length && cut.length && !sameKind) return { keep: `${m[1]}${keep.join(' and ')}.`, cut: cut.join(' and ') };
  }
  m = /^(.+?)\s+and\s+((?:cannot|can't|grants?)\b.+)$/i.exec(body);
  if (m && !re.test(m[1]) && re.test(m[2])) return { keep: `${m[1]}.`, cut: m[2] };
  return null;
}

/** An event that is none of the zone's moments ("When any enemy charges, …", "Whenever you take damage from an attack, …"). */
function eventOf(s: string): string | null {
  const m = /^(?:whenever|when|each time|if|the first time(?: each turn)?(?: that)?)\s+([^,]+),/i.exec(s);
  if (!m) return null;
  const ev = m[1];
  if (/\b(?:enters?|entering|moves? into|pass(?:es)? through|passing through|starts?|starting|begins?|beginning|ends?|ending) (?:the zone|its|their|his or her|a square)\b|\bleaves?\b|\bexits?\b/i.test(ev)) return null;
  if (/^(?:you|the target|it) moves?$/i.test(ev.trim())) return null;
  return ev.trim();
}

/** Text rewrites into the words the clause reader reads. */
export function normalizeZoneText1206(text: string): string {
  return text
    // "… while in the zone ." — the printed space before the stop.
    .replace(/\s+\./g, '.')
    // "While your allies are within the zone, they gain …" → "While within the zone, your allies gain …".
    .replace(/\bwhile ((?:you and )?(?:your |any |each )?(?:allies|ally|enemies|enemy|creatures)) (?:are|is|remain|remains) (?:within|in|inside) (?:the zone|it),\s*(?:they|he or she|it)\b/gi, 'While within the zone, $1')
    // "creatures have vulnerable 5 fire while in it" → "… while within the zone".
    .replace(/\bwhile (?:they are |it is |he or she is )?in it\b/gi, 'while within the zone')
    // "creatures (except you) are blinded" → "creatures except you are blinded".
    .replace(/\(except (you|yourself)\)/gi, 'except $1')
    // "a zone that, until the end of the encounter, gives you and allies within it a +1 power bonus to AC" → a clock and a
    // standing bonus.
    .replace(/\bzone that, (until [^,]+), gives (you and (?:your )?allies|allies|enemies|creatures) within it (an? [^.]+)\./gi,
      (_m, clock: string, who: string, what: string) => `zone that lasts ${clock}. ${who.replace(/^you and allies$/i, 'you and your allies')} gain ${what} while within the zone.`)
    // "a zone of suffering, loss, and regret that lasts …" — the descriptor's list is not a clause list.
    .replace(/\bzone of ([^.,]+(?:,\s*[^.,]+)+) that lasts\b/gi, (_m, d: string) => `zone of ${d.replace(/,\s*(?:and\s+)?/g, ' and ')} that lasts`)
    // "can negate being pulled, pushed, or slid" — one list.
    .replace(/\b(pulled|pushed|slid), (pulled|pushed|slid),? or (pulled|pushed|slid)\b/gi, '$1 or $2 or $3')
    // "Each square of movement that includes one or more squares of the zone costs 4 extra squares of movement" — every
    // zone square costs that much to enter (Primal Morass's reading).
    .replace(/\beach square of movement that includes one or more squares of the zone costs (\d+) extra squares? of movement\b/gi, 'each square within the zone costs $1 extra squares of movement to enter')
    // "takes fire damage equal to 2d10 + your Wisdom modifier" → "takes 2d10 + your Wisdom modifier fire damage".
    .replace(/\btakes? ((?:[a-z]+ (?:and [a-z]+ )?)?)damage equal to (\d+d\d+(?:\s*[+-]\s*(?:\d+|your [a-z]+ modifier))?)(?=[\s.,;]|$)/gi, (_m, type: string, amt: string) => `takes ${amt} ${type}damage`)
    // "equal to your 8" — a number the sheet substituted after a printed stray "your".
    .replace(/\bequal to your (\d+)(?!\s*\+)\b/gi, 'equal to $1')
    // "equal to your twice your Intelligence modifier" — a printed stray "your".
    .replace(/\bequal to your twice\b/gi, 'equal to twice')
    // "gain resist 10 psychic, a +4 power bonus to Will, and a +2 power bonus to AC, Fortitude, and Reflex" — the list of
    // what is gained is joined by "and", so the comma list of defenses inside it is not taken for the clause list.
    .replace(/,\s*(?:and\s+)?(?=(?:an?\s+[+-]\d+\s+(?:[a-z]+\s+)?(?:bonus|penalty)|resist\s+\d+)\b)/gi, ' and ')
    // "a +2 power bonus to all defenses and regeneration 13" — the regeneration is put first, so "and" is not taken for the
    // defense list's joiner; "regeneration equal to 10 + 3" is the sum.
    .replace(/\bregeneration equal to (\d+)(?:\s*\+\s*(\d+))?\b/gi, (_m, a: string, b?: string) => `regeneration ${parseInt(a, 10) + (b ? parseInt(b, 10) : 0)}`)
    .replace(/\b(an?\s+[+-]\d+\s+(?:[a-z]+\s+)?bonus to [^.]*?) and (regeneration \d+)(?=[.,]|$)/gi, '$2 and $1')
    // "Any enemy that exits the zone on its turn" — leaving the zone.
    .replace(/\bexits the zone on its turn\b/gi, 'leaves the zone')
    // "… blinded until the zone ends" where the zone's clock is printed ("a zone that lasts until the start of your next
    // turn") — the same clock, said in the words a timed condition reads.
    .replace(/\buntil the zone ends\b/gi, (m) => {
      const clock = /\bzone (?:that )?lasts (until the (?:start|end) of your next turn)\b/i.exec(text);
      return clock ? clock[1] : m;
    })
    // "While the zone persists, you slide each enemy within it …" — the zone's own clock, said again.
    .replace(/(^|[.!?]\s+)(?:while the zone (?:persists|remains|lasts)|until the zone ends),\s*(you|each|any)\b/gi, (_m, lead: string, w: string) => `${lead}${w.charAt(0).toUpperCase()}${w.slice(1)}`);
}

/**
 * Lift the sentences whose kind is read whole: the power's own lines, the zone's actions, and the sentences with a reason
 * of their own. What is left goes to the clause reader.
 */
export function liftZoneSentences1206(text: string): ZoneSentences1206 {
  const own: string[] = [];
  const actions: ZoneAction1206[] = [];
  const notes: string[] = [];
  const rest: string[] = [];
  const fx: ZoneEffects[] = [];
  const scoped: ZoneSentences1206['scoped'] = [];
  const events: ZoneEventRead1206[] = [];
  const leaves: string[] = [];
  let scopeAttack: AttackKind[] | undefined;
  let last: { why: string; gap?: boolean; event?: string } | 'own' | 'action' | 'scoped' | null = null;
  let choiceOpen = false;
  const twoSided = twoSidedTicks(text);
  const say = (s: string, r: { why: string; gap?: boolean; event?: string }): void => {
    notes.push(r.event ? `${strip(s)} — by hand, when ${r.event}` : r.gap ? `${strip(s)} — not applied by the table (${r.why}); apply it by hand` : `${strip(s)} — by hand: ${r.why}`);
  };
  for (const raw0 of sentences(text)) {
    // A clause the tables cannot apply, cut from a sentence whose other clauses they read.
    let raw = raw0;
    // 0.8.365 (Z2): a clause now read, cut from its sentence — what the sentence's own subject has while inside.
    for (const c of CLAUSE_READS) {
      const m = c.re.exec(raw);
      if (!m) continue;
      raw = `${raw.slice(0, m.index)}${raw.slice(m.index + m[0].length)}`.replace(/\s+([.,])/g, '$1');
      const subj = /^(?:while (?:within|in|inside) the zone,\s*)?(.+?)\s+(?:gains?|have|has)\b/i.exec(raw)?.[1] ?? raw;
      fx.push(c.fx(m, zoneSubjectOf1206(subj)));
    }
    for (const c of CLAUSE_NOTES) {
      const m = c.re.exec(raw);
      if (!m) continue;
      raw = `${raw.slice(0, m.index)}${raw.slice(m.index + m[0].length)}`.replace(/\s+([.,])/g, '$1');
      notes.push(c.gap ? `${strip(m[0].replace(/^,?\s*(?:and\s+)?/i, ''))} — not applied by the table (${c.why}); apply it by hand` : `${strip(m[0].replace(/^,?\s*(?:and\s+)?/i, ''))} — by hand: ${c.why}`);
    }
    // "Blink Zone": "… gain a +2 power bonus to AC and Reflex AND CAN TELEPORT 2 squares as a move action" — the action is
    // its own sentence, with the sentence's subject.
    const parts: string[] = [];
    {
      const m = /^(while (?:within|in|inside) the zone,\s*([^,]+?)\s+)(gains?|have|has|are)\b(.*?),?\s+and can ((?:teleport|shift|move|fly)\b.*)$/i.exec(raw);
      const y = m ? null : /^(.+?),?\s+and (you\b.*)$/i.exec(raw);
      // "4d10 + Charisma modifier psychic damage, and you create a zone …" — the power's damage line, then the zone.
      const d = /^([^,]{1,80}?\bdamage),\s+and\s+(.+)$/i.exec(raw);
      // "Squares inside the zone are heavily obscured and whenever a creature is bloodied …, …" — two sentences.
      const w = /^(.+?),?\s+and (whenever\b.+)$/i.exec(raw);
      const o = /^(.+?),\s+and\s+(.+)$/i.exec(raw);
      const cap = (x: string): string => `${x.charAt(0).toUpperCase()}${x.slice(1)}`;
      if (m && costOf(m[5])) { parts.push(`${m[1]}${m[3]}${m[4]}.`, `While within the zone, ${m[2]} can ${m[5]}`); }
      else if (d && OWN[OWN.length - 1].test(d[1].trim())) { parts.push(`${d[1]}.`, cap(d[2])); }
      // "At the start of your next turn, you regain hit points …, and one ally within the zone can …" — the power's own
      // line, then what follows it.
      else if (o && OWN.some(re => re.test(o[1].trim())) && !costOf(o[1])) { parts.push(`${o[1]}.`, cap(o[2])); }
      else if (y && ((costOf(y[2]) && /^you (?:can|may)\b/i.test(y[2])) || OWN.some(re => re.test(y[2]))) && !/^(?:when|whenever|if|each time)\b/i.test(raw)) { parts.push(`${y[1]}.`, cap(y[2])); }
      else if (w && !/^(?:when|whenever|if|each time)\b/i.test(raw)) { parts.push(`${w[1]}.`, cap(w[2])); }
      else parts.push(raw);
    }
    for (const s0 of parts) {
      const s = s0.trim();
      const base = s.replace(INTRO, '');
      // 0.8.365 (Z2): a continuation of a sentence read into a table of its own — "If you do so, that enemy is slowed until the
      // end of your next turn" (the owner's act's rider); "While within the zone, those creatures gain vulnerable 10 radiant"
      // (the same creatures as the scope before).
      if (last === 'scoped' && scoped.length) {
        const prev = scoped[scoped.length - 1];
        const so = /^if you do so, (?:that|the) (?:enemy|creature) (.+?)\.?$/i.exec(base);
        if (so) { prev.text = `${prev.text.replace(/\.$/, '')} and ${so[1]}.`; continue; }
        const those = /^(while (?:within|in|inside) the zone,\s*)those creatures (.+?)(\s+or increase their vulnerability[^.]*)?\.?$/i.exec(base);
        // 0.8.365 (lane Z3): "… gain vulnerable 10 radiant OR INCREASE THEIR VULNERABILITY to radiant damage by 10" — the
        // vulnerability adds to one the creature has (`vulnIncrease`), not a second one beside it.
        if (those) { scoped.push({ ...prev, text: `${those[1]}creatures ${those[2]}.`, ...(those[3] ? { vulnIncrease: true as const } : {}) }); continue; }
      }
      // 0.8.365 (lane G): a two-sided zone's tick sentence whose subject's qualifier the clause reader reads (Healing Sun's "A
      // demon or an undead creature that ends its turn in the zone …", Silver Rain's "Any bloodied ally who starts …") stays
      // with the clause reader, as since 0.8.351 — unless another rule has a reason of its own for it.
      if (!(last && last !== 'scoped' && CONTINUES.test(base)) && tickQualifierRead(base, twoSided)
        && !RULES.some(r => r !== SOME_CREATURES && r.re.test(base))) { rest.push(s); last = null; continue; }
      // 0.8.365 (Z2): a sentence kind lane Z said by hand as a gap of the tables, now read (zoneGaps1206.ts).
      if (!(last && last !== 'scoped' && CONTINUES.test(base))) {
        const g = readZoneGap1206(base);
        if (g) {
          if (g.fx) fx.push(g.fx);
          if (g.fxs) fx.push(...g.fxs);
          if (g.scoped) scoped.push(g.scoped);
          if (g.rest) rest.push(g.rest);
          if (g.scopeAttack) scopeAttack = g.scopeAttack;
          if (g.note) notes.push(g.note);
          if (g.event) events.push(g.event);
          if (g.leaveTail) leaves.push(g.leaveTail);
          last = g.scoped ? 'scoped' : null;
          continue;
        }
      }
      // A continuation rides with the sentence before it.
      if (last && last !== 'scoped' && CONTINUES.test(base)) {
        if (last === 'own') own.push(strip(s));
        else if (last === 'action') actions[actions.length - 1].text += ` ${strip(s)}.`;
        else say(s, last);
        continue;
      }
      if (choiceOpen && /^[•♦]|\bthat (?:origin|type|effect)\b|\bthe chosen\b|^(?:the enemy|the ally)\b/i.test(base)) { say(s, { why: RULES[0].why }); last = { why: RULES[0].why }; continue; }
      // The power's own line.
      if (OWN.some(re => re.test(base)) && !costOf(base.replace(/\bas a free action\b/i, '')) && !/\b(?:whenever|each time)\b/i.test(base)) { own.push(strip(s)); last = 'own'; continue; }
      // An action the zone gives (never its dismissal — "you can end the zone as a minor action" is the zone's own clock).
      const cost = /\b(?:end|dismiss) (?:the|this|it|that) ?(?:zone|wall|aura|effect)?\b/i.test(base) && !OWNER_ACT_WHAT.test(base) ? null : costOf(base);
      // "When you or an ally starts his or her turn in the zone, that character can move from one square in the zone to
      // another as a free action" — what the creature in the zone may do at its turn.
      {
        const st = /^when (you or an ally|an ally|any ally|you and your allies|you or any ally) starts? (?:his or her|its|their) turns? (?:in|within) the zone, that (?:character|ally|creature) (?:can|may)\b/i.exec(base);
        if (st && cost) { actions.push({ who: /^you\b/i.test(st[1]) ? 'allyOrSelf' : 'ally', action: cost, text: strip(s) }); last = 'action'; continue; }
      }
      const event = eventOf(base);
      if (!event && (cost || OWNER_ACT_WHAT.test(base)) && (OWNER_ACTS.test(base) || /^(?:move|minor|standard|free) action\s*:/i.test(base)) && (OWNER_ACT_WHAT.test(base) || cost)) {
        actions.push({ who: 'owner', action: cost ?? 'any', text: strip(s) });
        last = 'action';
        continue;
      }
      const occ = OCCUPANT_ACTS.exec(base);
      if (!event && occ && cost && /\b(?:teleport|shift|move|fly|climb|spend)\b/i.test(base) && !/\bspend an action point\b/i.test(base)) {
        const w = occ[1].toLowerCase();
        actions.push({ who: /^you (?:and|or)\b/.test(w) ? 'allyOrSelf' : /enem/.test(w) ? 'enemy' : 'ally', action: cost, text: strip(s) });
        last = 'action';
        continue;
      }
      // "If any enemy attacks that ally, you can make the following attack …" — an attack on an event is the event's.
      if (event && /\byou (?:can|may) make (?:the following|an?) attack\b/i.test(base)) { const r = { why: '', event: event.replace(/^(?:whenever|when|each time|if)\s+/i, '') }; say(s, r); last = r; continue; }
      // A sentence with a reason of its own.
      const rule = RULES.find(r => r.re.test(base));
      if (rule) {
        const nw = narrowed(base, rule.re);
        if (nw) {
          // 0.8.365 (Z2): the clause cut may be a kind now read ("a +2 power bonus to saving throws against ongoing fire damage",
          // "resist 5 to all damage against close attacks and area attacks", "cannot benefit from phasing or being
          // insubstantial") — what the sentence's own subject has, in its own table.
          const gc = readZoneGap1206(nw.cut);
          if (gc && (gc.fx || gc.fxs) && !gc.rest && !gc.scoped) { if (gc.fx) fx.push(gc.fx); if (gc.fxs) fx.push(...gc.fxs); }
          else say(nw.cut, rule);
          // The clause kept may carry a reason of its own ("… and you and each ally gain a +2 power bonus to all defenses
          // AGAINST ATTACKS THAT DEAL cold … damage").
          const r2 = RULES.find(r => r.re.test(nw.keep));
          if (r2) say(nw.keep, r2); else rest.push(nw.keep);
          last = null;
          if (rule === RULES[0]) choiceOpen = true;
          continue;
        }
        say(s, rule);
        last = rule;
        if (rule === RULES[0]) choiceOpen = true;
        continue;
      }
      // An event the table does not see ("When any enemy charges, …"; "Whenever you hit a creature that is within the zone,
      // …"), and the owner's choice at a moment of the zone ("… you can slide that creature up to 2 squares as a free action").
      if (event && !/^(?:you|the target) moves?$/i.test(event)) { const r = { why: '', event: event.replace(/^(?:whenever|when|each time|if)\s+/i, '') }; say(s, r); last = r; continue; }
      // A sentence that reaches past the zone's squares keeps its zone part for the clause reader, and says the rest.
      if (/\bin the zone or adjacent to it\b|\bsquares adjacent to it are\b/i.test(base)) notes.push(`${strip(s)} — not applied by the table (the squares next to the zone are not part of it); apply that part by hand`);
      rest.push(s);
      last = null;
    }
  }
  return { rest: rest.map(splitBonusList).join(' '), own, actions, notes, fx, scoped, events, leaves, ...(scopeAttack ? { scopeAttack } : {}) };
}
