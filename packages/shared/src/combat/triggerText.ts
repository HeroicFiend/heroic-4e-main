/**
 * 4e Encounter Engine — trigger sentences → `TriggerDef` heads (the when / who / filter of a trigger).
 *
 * Moved out of compileMonster.ts in Update 1 S6 so the effect-text grammar can read a trigger sentence under a
 * clock ('Until the stance ends, whenever an enemy hits you with a melee attack, …') without an import cycle:
 * this module imports nothing from the grammar. Every reader that imported `parseTriggerText` from
 * compileMonster.ts still can (it re-exports).
 */

import { moveHeads1105 } from './readers/moveHeads-1105.js';
import { moveHeads1106 } from './readers/moveHeads-1106.js';
import { attackOccasionHead } from './readers/attackOccasion-1111.js';
import { useWeaponHead } from './readers/useWeapon-1112.js';
import { keywordFamilyHead } from './readers/keywordFamily-1112.js';
import { respellTriggerHead1105 } from './readers/triggerHeads-1105.js';
import { monsterOwnActHead1106 } from './readers/ownActHeads-1106.js';
import type { AttackKind, ConditionKind, DefenseKey, ForcedMoveKind, Predicate, StrikerFeature, TriggerDef, TriggerWhen } from './types.js';
import { allyDealsDamageHead, allyHitsAdjacentEnemyHead, initiativeNoSurgesHead } from './leaderGrammar1105.js';
import { CREATURE_TYPES, DAMAGE_TYPE_WORDS, NAMED_WEAPONS } from './vocabulary.js';
import { killNamesAnyCreature } from './dGrammar.js';
import { readCheckHead } from './rerollDiceText.js';
import { readCheckHeadD } from './rerollCheckText.js';
import { behind, guarded } from '../rules/lookbehindFree.js';
import { enabledSurgeHead, grantedSaveHead } from './oGrammarE.js';

/** The "or" between two "… attack" phrases ("a thunder attack or a lightning attack"). 0.8.351 (O-OPS-B, Safari
 *  16.0–16.3): was `/(?<=\battacks?) or (?:an? )?(?=…)/`; the lookbehind is a test now. */
const ATTACK_LIST_OR = guarded(/ or (?:an? )?(?=[a-z-]+ (?:[a-z-]+ )?(?:attack|attacks)\b)/, behind(/\battacks?$/, 8));

const DAMAGE_TYPES = new Set<string>(DAMAGE_TYPE_WORDS);

/** Does the subject phrase name the actor (its own name, or a pronoun standing for it)? The same test the
 *  monster compiler keeps for its rider subjects. */
function selfSubject(phrase: string, actorName: string): boolean {
  const s = phrase.toLowerCase();
  if (/\b(?:it|he|she|itself|himself|herself)\b/.test(s)) return true;
  const toks = (actorName ?? '').toLowerCase().match(/[a-z]{3,}/g) ?? [];
  return toks.some(t => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(s));
}

// ── Triggers ──────────────────────────────────────────────────────────────

/**
 * 0.8.330 (lane pn-wrong-auto-3 — "with this weapon" on Flaming Weapon, Aegis Fang, Khazid'hea …): the weapon the
 * trigger's OWN item is. A head can say "when you hit with this weapon", "using the axe", "using Aegis Fang", and the
 * trigger grammar cannot know which item it is reading — so the head carries this marker in `filter.weaponName` (beside
 * `weaponOnly`), and the item compiler binds it to the item's name (`bindOwnItemWeapon`). Read as `weaponOnly` alone, a
 * two-weapon wielder's OTHER weapon fired the card too. Any compile that is not an item's drops the marker, and the
 * engine reads an unbound marker as no more than `weaponOnly` (the old reading, never wider).
 */
export const OWN_ITEM_WEAPON = '$this';

/**
 * 0.8.330 (lane pn-wrong-auto-3): bind (or drop) the own-item marker in every trigger filter under `root` — the
 * compiled power, feature or item property, walked in place. With the item's name ("Flaming Weapon +2"), the filter's
 * `weaponName` names that item (its "+N" left off; the engine matches the wielded weapon's name or the enchantment it
 * carries, `WeaponInfo.enchantmentName`), and a weapon attack "using Aegis Fang" — the item calling itself by name, read
 * as a power named "aegis fang" that no attack ever is — names the item's weapon the same way. Without one, the marker
 * is dropped and `weaponOnly` stays: the reading every non-item card had.
 */
export function bindOwnItemWeapon<T>(root: T, itemName: string | null | undefined): T {
  const own = (itemName ?? '').replace(/\s*\+\d+\s*$/, '').trim();
  const ownLower = own.toLowerCase();
  const seen = new WeakSet<object>();
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    const o = n as Record<string, unknown>;
    if (Array.isArray(o.weaponName) && o.weaponName.includes(OWN_ITEM_WEAPON)) {
      const rest = (o.weaponName as string[]).filter(x => x !== OWN_ITEM_WEAPON);
      const names = own ? [...new Set([...rest, own])] : rest;
      if (names.length) o.weaponName = names; else delete o.weaponName;
    }
    if (own && o.weaponOnly === true && Array.isArray(o.powerName) && (o.powerName as string[]).some(x => x === ownLower)) {
      const rest = (o.powerName as string[]).filter(x => x !== ownLower);
      if (rest.length) o.powerName = rest; else delete o.powerName;
      o.weaponName = [...new Set([...((o.weaponName as string[] | undefined) ?? []), own])];
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(root);
  return root;
}

export interface ParsedTrigger {
  when: TriggerWhen;
  who?: TriggerDef['who'];
  filter?: TriggerDef['filter'];
  /** Set when part of the trigger text could not be expressed. */
  notAutomated?: string;
  /** 0.8.351 (O-CONJ-C): the head is answered for the part read; this part of it is not (the monster compiler says so on
   *  the card — "only part of the trigger is answered"). */
  unreadPart?: string;
  /** 0.8.318 (monster heads): the owner's OWN powers the head names — "the sentinel hits with claw or flashing
   *  talons", "with an implement attack", "with a basic attack". The monster compiler resolves them against the stat
   *  block (`filter.powerIds`, the ids the attack events carry); a name it cannot find leaves the head not automated. */
  ownPowers?: { names?: string[]; keywords?: string[]; basicAny?: boolean };
  /** 0.8.318 (monster heads): "a marked enemy" with no marker named — read as the owner's own mark
   *  (`onlyIfMarkedByMe`), which the monster compiler keeps only when the stat block marks creatures itself. */
  ownMark?: boolean;
  /** Coverage batch 3: the other events the same head names, answered by the same body under the same budget — "the next
   *  time YOU OR an ally hits the target" (the user's own `hit` beside `allyHits`), "each ally who HITS OR MISSES the target"
   *  (`allyMisses` beside `allyHits`). Only a power's own line reads these (`powerTarget`); a caller that cannot grant them
   *  together must not read the head. */
  also?: Array<{ when: TriggerWhen; who?: TriggerDef['who']; filter?: TriggerDef['filter'] }>;
  /** 0.8.330 (lane pn-wrong-auto-3): a "you or an ally" head whose ALLY half the grammar cannot read — the head answers the
   *  user's half, and the caller must say this on the card (never silent). */
  allyHalfNote?: string;
}

/**
 * Coverage batch 3 (trigger.allyEvent): an ALLY's attack, read whole — "the first time any ally hits the target", "whenever
 * an ally hits it", "the next time you or an ally hits the target", "each ally who hits or misses the target", "when any ally
 * misses the target with a melee attack", "an ally within 5 squares of you hits an enemy". The subject's qualifiers are the
 * ally's (`subjectFilter`, measured to the ally); the victim and the instrument are read as the user's own are
 * (`ownAttackRest`) — the victim only by what the event can check about the creature hit (the use's target, `otherIs`, a
 * designation), never a position (the event measures the ally). "Hits or misses" and "attacks" are the hit and the miss
 * together (`also`); "you or an ally" adds the user's own event. Returns undefined when the head is not this shape.
 */
function allyAttackHead(s: string, at: RegExpExecArray, opts: { powerTarget?: boolean },
  withBloodied: (f: NonNullable<TriggerDef['filter']>) => NonNullable<TriggerDef['filter']>,
  packed: (when: TriggerWhen, who: TriggerDef['who'], f: NonNullable<TriggerDef['filter']>) => ParsedTrigger): ParsedTrigger | null | undefined {
  const subject = s.slice(0, at.index).trim();
  const m = /^(?:(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)?(you or )?((?:an?|any|each|every|one) (?:of your )?all(?:y|ies)\b.*?)$/.exec(subject);
  if (!m) return undefined;
  // "any of your allies", "one of your allies" is an ally.
  const sf = subjectFilter(m[2].replace(/^(?:an?|any|each|every|one) of your allies\b/, 'an ally'), 'you');
  if (!sf) return null;
  const verb = at[0];
  const hits = /^hits?/.test(verb);
  const misses = /miss/.test(verb) || /^attacks?$/.test(verb);
  const rest = s.slice(at.index + at[0].length).trim();
  const read = ownAttackRest(rest, { powerTarget: opts.powerTarget, miss: misses });
  if (!read) return null;
  // What the ally events can check about the creature hit: the use's target, a predicate, a designation; not a position,
  // a mark or combat advantage (the event measures the ally, and carries no advantage fact).
  if (read.adjacent || read.range != null || read.onlyIfMarkedByMe || read.adjacentToCompanion || read.requiresCA) return null;
  const events: Array<{ when: TriggerWhen; who: TriggerDef['who']; filter: NonNullable<TriggerDef['filter']> }> = [];
  if (hits || /^attacks?$/.test(verb)) events.push({ when: 'allyHits', who: 'ally', filter: withBloodied({ ...sf, ...read }) });
  if (misses) events.push({ when: 'allyMisses', who: 'ally', filter: withBloodied({ ...sf, ...read }) });
  if (m[1]) {
    if (hits || /^attacks?$/.test(verb)) events.push({ when: 'hit', who: 'self', filter: withBloodied({ ...read }) });
    if (misses) events.push({ when: 'missed', who: 'self', filter: withBloodied({ ...read }) });
  }
  // Two events in one head are one reading only where a power's own line grants them together.
  if (events.length > 1 && !opts.powerTarget) return null;
  const [first, ...more] = events;
  const out = packed(first.when, first.who, first.filter);
  return more.length ? { ...out, also: more.map(e => ({ when: e.when, who: e.who, ...(Object.keys(e.filter).length ? { filter: e.filter } : {}) })) } : out;
}

/** Coverage batch 3b: the words a head names another creature's attacker by. */
const ATTACKER_NOUN = String.raw`(?:enem(?:y|ies)|creatures?|attackers?|foes?|opponents?|monsters?)`;
/** …and the power's own target, which only a power's line can name ("whenever THE TARGET hits you"). */
const TARGET_ATTACKER = /^(?:the (?:primary )?target|that target|it|he or she|that enemy|the enemy|that creature|the creature|the triggering enemy)$/;

/**
 * Coverage batch 3b ("retaliation heads"): the ATTACKER's phrase of a head about another creature's attack on the user —
 * "an enemy", "an adjacent enemy", "an enemy adjacent to you", "an enemy within 5 squares of you", "an enemy marked by you",
 * "an enemy cursed by you", "an enemy that you can see", "a bloodied enemy", "an undead creature", "a creature of a size
 * category larger than you", "an enemy with combat advantage against you", "an enemy other than the target", "another
 * enemy", "the target". Every word lands on a filter the attack events check — position, mark and designation
 * (`subjectFilter`, measured to the attacker), `requiresCA` (the hit's combat-advantage fact), `otherIs` (a predicate about
 * the attacker: the event's counterpart), or the attacker bound to the power's target (`onlyActor` / `exceptActor`, a
 * power's own line only) — or the phrase is refused (null).
 */
function enemyAttacker(phrase: string, opts: { powerTarget?: boolean }): Filter | null {
  let p = ` ${phrase.toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  if (TARGET_ATTACKER.test(p.trim())) return opts.powerTarget ? { onlyActor: 'target' } : null;
  const f: Filter = {};
  const preds: Predicate[] = [];
  const cut = (re: RegExp, on: (m: RegExpExecArray) => void): void => {
    const m = re.exec(p);
    if (m) { on(m); p = `${p.slice(0, m.index)} ${p.slice(m.index + m[0].length)}`; }
  };
  p = p.replace(/^ one of your (enemies|foes|opponents) /, ' an enemy ').replace(/^ any of your enemies /, ' an enemy ');
  // "another enemy" / "an enemy other than the target" — not the power's target (a power's own line only).
  cut(/^ another (?=enemy|creature|foe|attacker)/, () => { f.exceptActor = 'target'; p = ` an${p}`; });
  cut(/ other than (?:the|your|that|its) (?:primary |original )?target /, () => { f.exceptActor = 'target'; });
  if (f.exceptActor && !opts.powerTarget) return null;
  cut(/ (?:that|who) (?:has|had) combat advantage (?:against|over|to) you | with combat advantage (?:against|over|to) you /, () => { f.requiresCA = true; });
  cut(/ (?:that is |who is )?(?:of a size category |one or more size categories |at least one size category |a size category )?larger than you /, () => { preds.push({ kind: 'target.sizeRelative', is: 'larger' }); });
  cut(/ (?:that is |who is )?(?:of a size category )?smaller than you /, () => { preds.push({ kind: 'target.sizeRelative', is: 'smaller' }); });
  cut(/ (?:that|who) (?:isn't|is not) bloodied /, () => { preds.push({ kind: 'not', p: { kind: 'target.isBloodied' } }); });
  // "an enemy OTHER THAN YOUR OATH OF ENMITY TARGET", "an enemy that is not your quarry" — not the user's designation.
  cut(/ (?:other than|(?:that|who) (?:is not|isn't)) (?:the target of )?your (?:(oath of enmity)(?: target)?|(?:hunter's )?(quarry)(?: target)?|(cursed enemy)) /, m => {
    preds.push({ kind: 'not', p: { kind: 'target.designated', which: m[1] ? 'oath' : m[2] ? 'quarry' : 'curse' } });
  });
  // "a creature WITHIN RANGE attacks you" — the reaction's own range, which its use already checks.
  cut(/ within range /, () => { /* the power's range */ });
  // What is left: an article, adjectives, creature types, the noun, and the qualifiers `subjectFilter` reads.
  const m = new RegExp(String.raw`^ (?:(?:an?|any|one|each|every|the first|the next|some) )?((?:(?:bloodied|unbloodied|nonminion|adjacent|nearby) )*)((?:${VICTIM_TYPE_ALT})(?: (?:or|and) (?:an? )?(?:${VICTIM_TYPE_ALT}))* )?(${ATTACKER_NOUN})\b(.*)$`).exec(p.replace(/\s+/g, ' '));
  if (!m) return null;
  for (const w of m[1].trim().split(' ').filter(Boolean)) {
    if (w === 'adjacent') f.adjacent = true;
    else if (w === 'bloodied') preds.push({ kind: 'target.isBloodied' });
    else if (w === 'unbloodied') preds.push({ kind: 'not', p: { kind: 'target.isBloodied' } });
    else if (w === 'nonminion') preds.push({ kind: 'not', p: { kind: 'target.isMinion' } });
    else return null;
  }
  if (m[2]) preds.push({ kind: 'target.creatureType', any: [...new Set(m[2].trim().split(/ (?:or|and) (?:an? )?/).map(t => t.trim().replace(/s$/, '')))] });
  const tail = m[4].trim();
  if (tail) {
    const sf = subjectFilter(`an enemy ${tail}`, 'you');
    if (!sf) return null;
    Object.assign(f, sf);
  }
  if (preds.length) f.otherIs = preds.length === 1 ? preds[0] : { kind: 'and', all: preds };
  return f;
}

/** Coverage batch 3b: what another creature's attack on the user is MADE WITH — "with an attack", "with a melee attack",
 *  "with a melee or a ranged attack", "with a close or an area attack", "with a melee basic attack", "with a fire attack",
 *  "with a charm, fear, illusion, or psychic attack", "with a power that has the fear keyword", "with a weapon attack" —
 *  the user's own instrument grammar (`userInstrument`), limited to what the attack events carry of the ATTACKER's power
 *  (its kind, keywords, usage, basic, weapon); a named power, a weapon group, an item of the user's, an opportunity, a
 *  charge or a readied attack is refused. */
function enemyInstrument(phrase: string, f: Filter): boolean {
  let p = phrase.trim().replace(/\s+/g, ' ').replace(/^(with|using) (?:its|his or her|their|his|her) /, '$1 a ');
  // The defense it targets: "with an attack AGAINST YOUR WILL (defense)", "… that targets Will", "… against AC or Reflex".
  const DEF: Record<string, DefenseKey> = { ac: 'ac', 'armor class': 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };
  const vs = /\s+(?:against|that targets?|targeting) (?:your |the )?((?:ac|armor class|fortitude|reflex|will)(?:(?:,? or|,? and|,) (?:your )?(?:ac|armor class|fortitude|reflex|will))*)(?: defenses?)?$/.exec(p);
  if (vs) {
    f.vs = [...new Set((vs[1].match(/armor class|ac|fortitude|reflex|will/g) ?? []).map(d => DEF[d]))];
    p = p.slice(0, vs.index);
  }
  if (!/^(?:with|using) (?:an?|any|one) [a-z ,'-]*?\b(?:attacks?|powers?)\b(?: rolls?)?(?: (?:that has|with|having) the [a-z ,-]+ keywords?)?$/.test(p)) return false;
  if (/\b(?:opportunity|charge|readied|critical)\b/.test(p)) return false;
  const g: Filter = {};
  if (!userInstrument(p.replace(/ attack rolls?$/, ' attack'), g)) return false;
  if (g.powerName || g.weaponGroups || g.ownerIs || g.powerClass) return false;
  Object.assign(f, g);
  return true;
}

/**
 * 0.8.354 (riuKjlpJEecMynGdq2rK): does the head say "a creature attacks the owner"?
 *
 * The grammar's last rule for the word "attack" read ANY head that had the word in it and no earlier reading as "an enemy
 * attacks you" (`attacked`, who enemy). A census of the compendium (the coverage audit with a recorder on that rule,
 * 2026-11-11) found 277 distinct heads landing there, and most are something else with "attack" as a noun: "your attack
 * damages an enemy", "you roll a natural 20 when making a melee attack", "you miss with an encounter attack power", "you
 * deal sneak attack damage", "you grant an ally … a basic attack", "you learn a new level of swordmage daily attack
 * powers", "an enemy attack reduces an ally … to 0 hit points", and Resplendent Gloves' "If it's an illusion attack" — the
 * one reported: the gloves gave combat advantage against every enemy that swung at their wearer. Each of the earlier
 * fixes to this rule took one family out of it (traps, allies, "you make an attack", a monster's own opportunity
 * attack, "for a melee attack"); this is the rule turned round — it keeps only the heads that say it:
 *
 *   - a creature as the subject and the attack as what it does: "an enemy attacks you", "an adjacent enemy makes a melee
 *     attack against you", "an enemy within 5 squares of you makes an attack that includes an ally", "the target makes an
 *     attack", "any enemy attacks";
 *   - the passive: "you are targeted by a close attack or an area attack", "you are the target of a melee attack", "the
 *     kobold is targeted by …";
 *   - the attack as the subject, aimed at something: "a lightning attack targets you", "an attack roll is made against
 *     you".
 *
 * Anything else is not this event: the caller refuses it ("trigger not understood" — noted, played by hand), never the
 * attack on the owner.
 */
function attackOnOwnerHead(s: string, ownerWords: Set<string> | null = null, anyNamed = false): 'owner' | 'none' | null {
  const t = s.replace(/[.\s]+$/, '').replace(/^(?:once per (?:round|turn|encounter),?\s+)?(?:(?:when(?:ever)?|if|each time|every time|any time|after|the first time|the next time)\s+)?/, '');
  /** The owner, as a head calls it: "you", "it", "him", "her" — or the monster's own name. */
  // (A hero's card says "you"; "it" there is something the card named earlier — a familiar, a companion. A stat block
  // calls its monster "it" or by name.)
  // (`anyNamed`: the caller gave no name at all — a passive head read without its owner. "The warder" may then be the
  // owner; a noun that is somebody else by its own word — an ally, a creature, the target — never is.)
  const isOwner = (x: string): boolean => {
    const w = x.trim();
    if (ownerWords) return /^(?:you|it|him|her|itself|yourself)$/.test(w) || namesOwner(w, ownerWords);
    if (anyNamed) return /^(?:you|it|him|her|itself|yourself)$/.test(w) || (/^(?:the|this) [a-z'-]+(?: [a-z'-]+){0,3}$/.test(w) && !/\b(?:all(?:y|ies)|creatures?|enem(?:y|ies)|foes?|targets?|attacks?|attackers?|squares?|burst|blast|zone|aura)\b/.test(w));
    return /^(?:you|yourself)$/.test(w);
  };
  /** What an attack is aimed at, where the head says: the owner, or one of the owner's defenses ("your Will", "its AC"). */
  const DEFENSES = String.raw`(?:ac|armor class|fortitude|reflex|will)(?:(?:,? or|,? and|,) (?:your |its )?(?:ac|armor class|fortitude|reflex|will))*(?: defenses?)?`;
  const onOwner = (obj: string): boolean => {
    const o = obj.trim();
    if (!o) return true;
    if (new RegExp(`^(?:your|its|his|her|their|the owner's) ${DEFENSES}$`).test(o)) return true;
    // "you", "you or an ally", "you and at least one of your allies", "the kobold".
    const first = /^((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3}?)(?=$| or | and |,| with | while | when | during | before | until | as )/.exec(o);
    return !!first && isOwner(first[1]);
  };
  // A creature as the subject ("an enemy", "an adjacent enemy", "a creature marked by you", "the primary target") …
  const CREATURE = String.raw`(?:an?|any|each|every|the|that|this|one|another|a single)\s+(?:[a-z'-]+\s+){0,3}?(?:enem(?:y|ies)|creatures?|foes?|opponents?|attackers?|monsters?|targets?)`;
  // … what may stand between it and its verb — where it is, whose mark it carries, that the owner sees it — and never
  // another verb ("an enemy you can see DEALS damage with an attack" is not an attack on anyone in particular).
  const NOT_VERB = String.raw`(?!attacks?\b|makes?\b|targets?\b|deals?\b|takes?\b|uses?\b|hits?\b|miss(?:es)?\b|damages?\b|bloodies\b|reduces?\b|drops?\b|kills?\b|shifts?\b|moves?\b|enters?\b|leaves?\b|starts?\b|ends?\b|spends?\b|scores?\b|rolls?\b)`;
  const QUAL = String.raw`(?:\s+(?:that is |that are |who is |which is )?(?:adjacent to|within (?:\d+|reach|range)(?: squares?)?(?: of)?|within (?:your|its|his|her) (?:(?:melee )?reach|line of sight)|in (?:your|its) line of sight|marked by|cursed by|subject to|flanking|flanked by|in (?:the|your|its) (?:aura|zone|burst|reach)|(?:that |whom |who )?you can see|(?:that |whom |who )?you have (?:marked|cursed|designated|challenged|sanctioned)(?: with)?|granting combat advantage to|other than)(?:\s+${NOT_VERB}[a-z0-9'-]+){0,6}?|\s+is (?:adjacent to|within \d+ squares? of)(?:\s+(?!and\b)[a-z0-9'-]+){1,6}?\s+and)*`;
  const LEAD_OR = String.raw`(?:either\s+)?(?:(?:shifts?|moves?(?: without shifting)?)\s+or\s+)?`;
  let m: RegExpExecArray | null;
  // "<creature> attacks [<object>]" — the verb, so a singular subject takes "attacks" ("an enemy ATTACK reduces …" is a noun).
  m = new RegExp(`^(${CREATURE})${QUAL}\\s+${LEAD_OR}(attacks?)\\b\\s*(.*)$`).exec(t);
  if (m && (m[2] === 'attacks' || /(?:ies|s)$/.test(m[1]))) {
    // "attacks a creature other than you", "attacks your bonded charge", "attacks the will of an ally": not the owner.
    const obj = m[3].replace(/^(?:with|using|while|when|during|before|until|and|or)\b.*$/, '');
    if (!obj.trim()) return 'none';
    return onOwner(obj) ? 'owner' : null;
  }
  // "<creature> makes a(n) … attack [roll] [against <object> | that includes / targets <object>]".
  m = new RegExp(`^${CREATURE}${QUAL}\\s+${LEAD_OR}makes?\\s+(?:an?|any|one or more|a single|its|his or her|their)\\s+(?:[a-z ,'-]+?\\s+)?attacks?(?:\\s+rolls?)?\\b\\s*(.*)$`).exec(t);
  if (m) {
    const rest = m[1];
    const aimed = /^(?:against|on|that (?:includes?|targets?)|targeting|that is against)\s+(.+)$/.exec(rest);
    if (aimed) return onOwner(aimed[1].replace(/\s+as (?:a|an|the|its|one of its) targets?\b.*$/, '')) ? 'owner' : null;
    // No object ("the target makes an attack", "an enemy within 2 squares of you makes a melee attack"), or a tail that
    // is not about whom ("…, or moves without shifting"): the attack itself.
    return !/^(?:that|which|and)\s+(?:does|do|doesn)/.test(rest) ? 'none' : null;
  }
  // "<creature> targets <object> with an attack".
  m = new RegExp(`^${CREATURE}${QUAL}\\s+targets?\\s+(.+?)\\s+with\\s+an?\\b[a-z ,'-]*\\battacks?\\b`).exec(t);
  if (m) return onOwner(m[1]) ? 'owner' : null;
  // The passive: "you are targeted by …", "you are the target of …", "the kobold is targeted by …".
  m = /^(.+?)\s+(?:is|are)\s+(?:targeted by|the target of)\b/.exec(t);
  if (m) return isOwner(m[1]) ? 'owner' : null;
  // The attack as the subject, aimed: "a lightning attack targets you", "an attack targets your Will", "an attack roll is
  // made against you".
  m = /^(?:an?|any|each)\s+(?:enemy\s+)?(?:[a-z ,'-]+?\s+)?attacks?(?:\s+rolls?)?\s+(?:targets?|is made against|includes)\s+(.+)$/.exec(t);
  if (m) return onOwner(m[1]) ? 'owner' : null;
  return null;
}

/**
 * 0.8.354 (A0vY2cyiTKUGCiujHNzC): the words that QUALIFY an attack in a head whose subject is the attack itself —
 * "An ARCANE attack hits the sentinel" (the Demos Magen Sentinel's Magic Absorption, and four more magens), "The dragon
 * is hit by a FIRE attack" / "… a COLD attack" (the volcanic and blizzard dragons), "A WEAPON attack hits the dusanu",
 * "The felldrake is hit by an OPPORTUNITY attack". The generic "hits" reading kept the attack kind (melee, ranged, close,
 * area) and read past every other word, so Magic Absorption answered a monk's psionic Dragon's Tail and the dragons'
 * Sudden Flare any hit at all. The words go to the same reader a "with a … attack" phrase does (`enemyInstrument`:
 * keywords from the power's facts, `weaponOnly`), an opportunity attack to `filter.opportunity`.
 *
 * Returns undefined when the head has no such word (a creature's attack — "an enemy's melee attack hits" — or a bare /
 * kind-only attack: the older reading stands), null when it has one no filter checks ("a charge attack hits": not
 * automated, never the plain hit), else the filter.
 */
function attackSubjectWords(s: string, hitIndex: number): Filter | null | undefined {
  const subject = s.slice(0, hitIndex).replace(/^(?:(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)/, '').trim();
  // "An ARCANE attack hits …" (the subject is the attack) / "… is hit by a FIRE attack" (the passive).
  const phrase = /^(?:an?|any|each|the) ([a-z, -]+?) attacks?$/.exec(subject)?.[1]
    ?? /^hit by (?:an?|any|the) ([a-z, -]+?) attacks?\b/.exec(s.slice(hitIndex))?.[1];
  if (!phrase) return undefined;
  return attackPhraseFilter(phrase);
}

/** The filter for the words that qualify an attack ("arcane", "fire or cold", "weapon", "opportunity", "melee fire") —
 *  undefined when they are only its kind or name a creature, null when one of them is a word no filter checks. */
function attackPhraseFilter(phrase: string): Filter | null | undefined {
  const words = phrase.split(/[\s,]+/).filter(Boolean);
  // A creature's attack ("an adjacent enemy's melee attack", "an enemy attack"): not this shape.
  if (words.some(w => /'s?$/.test(w) || /^(?:enem(?:y|ies)|creatures?|all(?:y|ies)|targets?|foes?|opponents?|adjacent)$/.test(w))) return undefined;
  const FILL = /^(?:an?|or|and|attacks?|melee|ranged|close|area|basic)$/;
  if (words.every(w => FILL.test(w))) return undefined;
  const f: Filter = {};
  let rest = phrase;
  if (/\bopportunity\b/.test(rest)) { f.opportunity = true; rest = rest.replace(/\bopportunity\b/g, ' ').replace(/\s+/g, ' ').trim(); }
  if (rest && !rest.split(/[\s,]+/).every(w => FILL.test(w))) {
    const g: Filter = {};
    if (!enemyInstrument(`with ${/^[aeiou]/.test(rest) ? 'an' : 'a'} ${rest} attack`, g)) return null;
    Object.assign(f, g);
  }
  return f;
}

/**
 * Coverage batch 3b ("retaliation heads"): ANOTHER creature's attack on the USER, read whole — "when an enemy hits you",
 * "whenever an adjacent enemy hits you with a melee attack", "the first time an enemy other than the target hits or misses
 * you", "when a creature of a size category larger than you misses you with a melee attack", "whenever a creature makes a
 * melee attack roll against you", "if any adjacent creature makes an attack against you and misses", "an enemy's attack
 * misses you", "you are hit by a ranged attack", "each time you are attacked", "when an enemy damages you with an attack".
 *
 * The attacker's phrase (`enemyAttacker`), the event — a hit (`hit`, who 'enemy'), a miss (`enemyMissesMe`), "hits or
 * misses" (`afterAttack`, who 'enemy': the attack on the user whichever way it went), an attack ("attacks you", "makes an
 * attack against you", "targets you": `attacked`), damage ("damages you": `takesDamage` from an enemy; with an instrument
 * or a bound attacker, the hit that dealt damage), a critical hit (`crit`) — then what the attack is made with
 * (`enemyInstrument`) and its tails: "and misses" / "and hits" after an attack, "from a square adjacent to you / within
 * your reach", the user's own state ("while you are raging"), "during that enemy's turn", "during an encounter" on a
 * first-time head. Before this the generic reading kept the attack kind and the "adjacent to you" / "within N squares of
 * you" spellings and read past every other word — "an ADJACENT enemy", "OTHER THAN THE TARGET", "LARGER THAN YOU", "WITH
 * COMBAT ADVANTAGE AGAINST YOU", "hits OR MISSES" (read as the miss alone), "makes an attack against you AND MISSES" (the
 * adjacency lost) — and "whenever the target hits you" answered any enemy. A word left over refuses the head (null).
 * Returns undefined when the head is not this shape.
 */
function enemyAttackHead(s: string, opts: { powerTarget?: boolean; alsoHeads?: boolean },
  withBloodied: (f: Filter) => Filter,
  packed: (when: TriggerWhen, who: TriggerDef['who'], f: Filter) => ParsedTrigger): ParsedTrigger | null | undefined {
  const t = s.replace(/[.;:\s]+$/, '').replace(/\s+/g, ' ').trim()
    .replace(/\b(melee|ranged|close|area) attacks? (or|and) (?=(?:an? )?(?:melee|ranged|close|area) attacks?\b)/g, '$1 $2 ')
    // "the first time ON EACH OF ITS TURNS THAT an enemy hits you" — the budget's scope, read by the caller.
    .replace(/^(the first time|the next time) (?:(?:on|during|in) each of (?:its|his or her|their) turns,? )(?:that )?/, '$1 ')
    // "An enemy bloodies you with an attack or hits you WHILE YOU ARE BLOODIED" (Courageous Determination, Feyborn Majesty):
    // with the bloodied state the caller keeps (`whileBloodied`), the hit after which the user is bloodied — the answer after
    // the hit is judged on the user as the damage left it, so the hit that bloodies counts too.
    .replace(/\b(an enemy|an enemy attack|an enemy's attack|an attack) bloodies you(?: with an attack)? or hits you\b/, (x: string, who: string) => (withBloodied({}).whileBloodied ? `${who} hits you` : x))
    // 0.8.330 (lane pn-wrong-auto-3 — Leader's Intercession "An attack hits an adjacent ally", Switching Leap "An adjacent
    // ally is hit by a melee attack"): the ally's adjacency said before the noun is the ally's own qualifier. Unread, the
    // head fell to the generic hit reading — the USER hit — and the card answered attacks on its owner.
    .replace(/\b(an?|any|each|one|your) adjacent (all(?:y|ies))\b/g, '$1 $2 adjacent to you');
  const LEAD = String.raw`(?:(when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)?`;
  // 0.8.330 (lane pn-wrong-auto-3 — Kinetic Shield, Parry and Riposte, Shield Riposte, Retributive Strike; Disruptive
  // Strike, Dancing Shadows): "an enemy hits YOU OR AN ALLY [adjacent to you]", "YOU OR AN ALLY [within 10 squares of you]
  // is hit by an attack" — two victims, two events: the user's own and the ally's, each read whole as its own head (the
  // ally's qualifiers on the ally's). The active spelling had kept the user's half alone (the ally skipped below, by a
  // documented choice) and the passive one the ally's alone — silently, either way. The ally's half rides `also`; one the
  // grammar cannot read (a critical hit on an ally: no event names it; "an ally within range") is said (`allyHalfNote`).
  {
    const ALLY = String.raw`(?:your|an?|one of your|any) all(?:y|ies)\b`;
    const BOUNDARY = /\s(?=(?:with|using|from|while|during|before|until|for|and|that (?:does not|doesn't))\b)/;
    const splitQuals = (tail: string): { quals: string; rest: string } => {
      const b = BOUNDARY.exec(tail);
      const quals = (b ? tail.slice(0, b.index) : tail).trim().replace(/\bwithin (\d+) squares?\b(?! of\b)/, 'within $1 squares of you');
      return { quals, rest: b ? tail.slice(b.index).trim() : '' };
    };
    const ACT = String.raw`hits or misses|hits and damages|hits and deals damage to|hits|misses|attacks|targets|damages|deals damage to|scores a critical hit (?:against|on)|makes (?:(?:an? |any )?[a-z ,-]*?attack(?: roll)?s?) (?:against|on)`;
    const act = new RegExp(String.raw`^(.*?\b(?:${ACT}))\s+you or (${ALLY})(.*)$`).exec(t);
    const pas = act ? null : new RegExp(String.raw`^${LEAD}(?:you|yourself) or (${ALLY})(.*?)\s+(?:is|are) (hit or missed|hit and damaged|hit|missed|attacked|damaged)\b\s*(.*)$`).exec(t);
    if (act || pas) {
      let user: string, ally: string;
      if (act) {
        const { quals, rest } = splitQuals(act[3]);
        user = `${act[1]} you ${rest}`;
        ally = `${act[1]} ${act[2]} ${quals} ${rest}`;
      } else {
        const lead = pas![1] ? `${pas![1]} ` : '';
        const { quals } = splitQuals(pas![3]);
        user = `${lead}you are ${pas![4]} ${pas![5]}`;
        ally = `${lead}${pas![2]} ${quals} is ${pas![4]} ${pas![5]}`;
      }
      const tidy = (x: string): string => x.replace(/\s+/g, ' ').trim();
      const mine = enemyAttackHead(tidy(user), opts, withBloodied, packed);
      if (!mine) return mine;
      const theirs = enemyAttackHead(tidy(ally), { ...opts, alsoHeads: true }, withBloodied, packed);
      if (!theirs || theirs.who !== 'ally' && theirs.when !== 'takesDamage') return { ...mine, allyHalfNote: `the ally's half of the trigger is not automated (${tidy(ally)}) — answer an attack on an ally by hand` };
      return {
        ...mine,
        also: [...(mine.also ?? []), { when: theirs.when, ...(theirs.who ? { who: theirs.who } : {}), ...(theirs.filter ? { filter: theirs.filter } : {}) }, ...(theirs.also ?? [])],
        ...(theirs.allyHalfNote ? { allyHalfNote: theirs.allyHalfNote } : {}),
      };
    }
  }
  let ev: 'hit' | 'miss' | 'either' | 'attack' | 'damage' | 'crit' = 'hit';
  let attacker = 'an enemy';
  let rest = '';
  const f: Filter = {};
  let lead: string | undefined;
  // Sub-step 2: the ALLY as the victim — "an enemy adjacent to you hits AN ALLY", "an enemy attacks AN ALLY ADJACENT TO YOU",
  // "… hits ONE OF YOUR ALLIES with an attack", "AN ALLY WITHIN 2 SQUARES OF YOU is hit by an attack". An indefinite ally only:
  // "that ally" / "the ally" names a creature the power picked, which the grammar cannot tell from the power's target.
  const ALLY_NP = String.raw`(?:an?|any|one|each|your) (?:of your )?all(?:y|ies)(?: of yours)?|one of your allies|any of your allies`;
  const ALLY_QUAL = String.raw`(?:(?:who|that) (?:is|are) )?(?:adjacent to you|within \d+ squares? of you)|(?:(?:that|whom|who) )?you can see`;
  let allyQuals: string | null = null;
  const pasAlly = new RegExp(String.raw`^${LEAD}(${ALLY_NP})((?: (?:${ALLY_QUAL}))*) (?:is|are) (hit or missed|hit and damaged|hit|missed|attacked|damaged)\b\s*(.*)$`).exec(t);
  if (pasAlly) {
    lead = pasAlly[1];
    allyQuals = pasAlly[3].trim();
    ev = pasAlly[4] === 'hit or missed' ? 'either' : /^hit/.test(pasAlly[4]) ? 'hit' : pasAlly[4] === 'missed' ? 'miss' : pasAlly[4] === 'damaged' ? 'damage' : 'attack';
    if (pasAlly[4] === 'hit and damaged') f.dealtDamage = true;
    rest = pasAlly[5];
    const by = /^by (.+?)(?=\s+(?:with(?! the [a-z, -]+ keywords?\b| combat advantage\b)|using|from|while|during|and|before|until|for|that(?! (?:has|have) the [a-z, -]+ keywords?\b| targets?\b))\b|$)/.exec(rest);
    if (by) {
      rest = rest.slice(by[0].length).trim();
      const poss = /^(.+?)'s? ((?:(?:melee|ranged|close|area)(?: or (?:an? )?(?:melee|ranged|close|area))? )?(?:basic )?attack)$/.exec(by[1])
        ?? /^((?:an?|any) enemy) ((?:(?:melee|ranged|close|area)(?: or (?:an? )?(?:melee|ranged|close|area))? )?(?:basic )?attack)$/.exec(by[1]);
      if (poss) { attacker = poss[1]; if (!enemyInstrument(`with a ${poss[2]}`, f)) return null; }
      else if (/\battacks?\b|\bpowers?\b/.test(by[1])) { attacker = 'a creature'; if (!enemyInstrument(`with ${by[1].replace(/^any /, 'an ')}`, f)) return null; }
      else attacker = by[1];
    } else attacker = 'a creature';
    // (With no attacker named, any creature's attack — the older reading's event, now with the ally's qualifiers.)
  }
  // (The passive "you are TARGETED by a ranged attack" keeps its own event, `targetedByRanged`, read below.)
  const pas = pasAlly ? null : new RegExp(String.raw`^${LEAD}you are (hit or missed|hit and damaged|hit|missed|attacked|damaged)\b\s*(.*)$`).exec(t);
  if (pasAlly) {
    /* read above */
  } else if (pas) {
    lead = pas[1];
    ev = pas[2] === 'hit or missed' ? 'either' : /^hit/.test(pas[2]) ? 'hit' : pas[2] === 'missed' ? 'miss' : pas[2] === 'damaged' ? 'damage' : 'attack';
    // "You are hit AND DAMAGED by an enemy's attack" (Fail to Disappoint): the hit that dealt damage.
    if (pas[2] === 'hit and damaged') f.dealtDamage = true;
    rest = pas[3];
    // "by an attack", "by a melee attack", "by an enemy", "by an enemy's melee attack", "by any attack"
    const by = /^by (.+?)(?=\s+(?:with(?! the [a-z, -]+ keywords?\b| combat advantage\b)|using|from|while|during|and|before|until|for|that(?! (?:has|have) the [a-z, -]+ keywords?\b| targets?\b))\b|$)/.exec(rest);
    if (by) {
      rest = rest.slice(by[0].length).trim();
      // "by an ENEMY attack", "by an enemy's melee attack": the attacker, and what the attack is.
      const poss = /^(.+?)'s? ((?:(?:melee|ranged|close|area)(?: or (?:an? )?(?:melee|ranged|close|area))? )?(?:basic )?attack)$/.exec(by[1])
        ?? /^((?:an?|any) enemy) ((?:(?:melee|ranged|close|area)(?: or (?:an? )?(?:melee|ranged|close|area))? )?(?:basic )?attack)$/.exec(by[1]);
      if (poss) { attacker = poss[1]; if (!enemyInstrument(`with a ${poss[2]}`, f)) return null; }
      else if (/\battacks?\b|\bpowers?\b/.test(by[1])) { if (!enemyInstrument(`with ${by[1].replace(/^any /, 'an ')}`, f)) return null; }
      else attacker = by[1];
    }
  } else {
    const act = new RegExp(String.raw`^${LEAD}(.+?)\s+(hits or misses|hits and damages|hits and deals damage to|hits|misses|attacks|targets|damages|deals damage to|scores a critical hit (?:against|on)|makes ((?:an? |any )?[a-z ,-]*?attack(?: roll)?s?) (?:against|on))\s+(you|${ALLY_NP}|(?:that|the|this) all(?:y|ies)|the (?:primary )?target|it|him or her)\b\s*(.*)$`).exec(t);
    if (!act) return undefined;
    lead = act[1];
    const subj = act[2].trim();
    // Not another creature's attack: the user's own, an ally's, a summoned creature's or a companion's.
    if (/^you\b|\byour\b(?! (?:enem|foe|opponent|marked|quarry|cursed|oath))|\ball(?:y|ies)\b|\bcompanion\b|\bsummon/.test(subj)) return undefined;
    // "if any enemy hits THAT ALLY", "an enemy attacks THE TARGET": a creature the power picked, whose side the grammar
    // cannot tell (an ally the power chose, the power's own target). Not the user — the older reading answered the user's
    // own hits — and not any ally: refused.
    if (/^(?:that|the|this) all|^the (?:primary )?target$|^it$|^him or her$/.test(act[5])) {
      return new RegExp(String.raw`\b${ATTACKER_NOUN}\b`).test(subj) || TARGET_ATTACKER.test(subj) ? null : undefined;
    }
    const verb = act[3];
    ev = verb === 'hits or misses' ? 'either' : /^hits/.test(verb) ? 'hit' : verb === 'misses' ? 'miss' : verb === 'damages' || verb === 'deals damage to' ? 'damage' : /^scores/.test(verb) ? 'crit' : 'attack';
    if (verb === 'hits and damages' || verb === 'hits and deals damage to') f.dealtDamage = true;
    rest = act[6];
    if (act[5] !== 'you') {
      // The ally's own qualifiers, said right after it ("an ally ADJACENT TO YOU", "one of your allies WITHIN 5 SQUARES OF YOU").
      const q = new RegExp(String.raw`^((?:(?:${ALLY_QUAL})\s*)*)`).exec(rest);
      allyQuals = (q?.[1] ?? '').trim();
      rest = rest.slice(q?.[0].length ?? 0);
    }
    // "makes a melee attack roll against you": the attack's own words.
    if (act[4] && !/^(?:an? |any )?attack(?: roll)?s?$/.test(act[4].trim())) { if (!enemyInstrument(`with ${/^(?:an? |any )/.test(act[4]) ? act[4] : `a ${act[4]}`}`, f)) return null; }
    // "an enemy's attack misses you", "an enemy's melee attack hits you", "an attack hits you", "an enemy attack hits you".
    const poss = /^(?:(.+?)'s? |(?:an?|any|the) (?:enemy )?)((?:(?:melee|ranged|close|area)(?: or (?:an? )?(?:melee|ranged|close|area))? )?(?:basic )?attack)$/.exec(subj);
    if (poss) {
      // (No attacker named: on the user an enemy's, as the older readings had it; on an ally any creature's.)
      if (poss[1]) attacker = poss[1]; else if (act[5] !== 'you' && !/\benemy\b/.test(subj)) attacker = 'a creature';
      if (!/^attack$/.test(poss[2]) && !enemyInstrument(`with a ${poss[2]}`, f)) return null;
    } else attacker = subj;
    // A head about something that is not a creature ("the zone", "the storm") is not this shape.
    if (!new RegExp(String.raw`\b${ATTACKER_NOUN}\b`).test(attacker) && !TARGET_ATTACKER.test(attacker)) return undefined;
  }
  const af = enemyAttacker(attacker, opts);
  if (!af) return null;
  Object.assign(f, af);
  const first = lead === 'the first time' || lead === 'the next time';
  let r = rest.trim();
  for (let guard = 0; r && guard < 8; guard++) {
    let m: RegExpExecArray | null;
    // A second victim or a second event after "you" — "attacks you OR YOUR ALLY with a melee or a close attack", "attacks you
    // OR MOVES AWAY FROM YOU" (Cloak of Arachnida), "hits you or an allied Twilight Tribune …": no event here names both, so
    // the head keeps the half the engine can see — the attack on the user — as the older readings did (never wider; the item
    // compiler reports such a head as a compound trigger). An ally named second is skipped up to what the attack is made
    // with, which holds for both halves; anything else ends the head.
    if ((m = /^or (?:your|an?|one of your|any|another) all(?:y|ies)\b(?: (?!with\b|using\b)[a-z0-9'-]+)*\s*/.exec(r))) { r = r.slice(m[0].length).trim(); continue; }
    if (/^or\b/.test(r)) break;
    // A comma before a tail is punctuation; before anything else it lists another event ("An enemy makes a melee attack
    // against you, starts its turn adjacent to you, or ends its turn adjacent to you" — Shimmering Blade): the half kept.
    if ((m = /^,\s*(?=(?:with|using|from|while|during|and)\b)/.exec(r))) { r = r.slice(m[0].length).trim(); continue; }
    if (/^,/.test(r)) break;
    // "… scores a critical hit against you AND DEALS DAMAGE", "you are hit by an attack THAT DEALS DAMAGE": the damage the
    // hit dealt (the reaction pass carries it).
    // 0.8.330 (lane pn-wrong-auto-3 — Shield Block: "An attack hits or misses you or an ally adjacent to you and deals
    // damage"): after "hits or misses" too — the hit that dealt damage (a miss's half damage has landed before its event,
    // which carries no damage to answer).
    if ((ev === 'hit' || ev === 'crit' || ev === 'either') && (m = /^(?:and |that |which )deals? damage(?: to you)?\b\s*/.exec(r))) {
      f.dealtDamage = true;
      if (ev === 'either') ev = 'hit';
      r = r.slice(m[0].length).trim(); continue;
    }
    // "while you AREN'T in beast form" (Ferocious Transformation); "while you are wielding a heavy blade" (Shielding Blade).
    if ((m = /^while (?:you are not|you aren't|you're not) in beast form\b\s*/.exec(r))) {
      f.ownerIs = { kind: 'not', p: { kind: 'self.stance', form: 'form', label: 'beast' } };
      r = r.slice(m[0].length).trim(); continue;
    }
    if ((m = /^while (?:you are |you're )?wielding (?:a |an |two )?(heavy blade|light blade|bow|crossbow|sling|two-handed weapon|off-hand weapon|shield|weapons? in each hand)s?\b\s*/.exec(r))) {
      const WIELD: Record<string, 'heavyBlade' | 'lightBlade' | 'bow' | 'crossbow' | 'sling' | 'twoHanded' | 'offhand' | 'shield' | 'twoWeapons'> = {
        'heavy blade': 'heavyBlade', 'light blade': 'lightBlade', bow: 'bow', crossbow: 'crossbow', sling: 'sling', 'two-handed weapon': 'twoHanded',
        'off-hand weapon': 'offhand', shield: 'shield', 'weapon in each hand': 'twoWeapons', 'weapons in each hand': 'twoWeapons' };
      f.ownerIs = { kind: 'self.wielding', what: WIELD[m[1]] };
      r = r.slice(m[0].length).trim(); continue;
    }
    // "makes an attack against you AND MISSES", "attacks you and hits", "… and deals damage to you".
    if ((ev === 'attack') && (m = /^and (misses|fails to hit|hits(?: and deals damage(?: to you)?)?|deals damage(?: to you)?)\b\s*/.exec(r))) {
      ev = /^(?:misses|fails)/.test(m[1]) ? 'miss' : 'hit';
      if (/deals damage/.test(m[1])) f.dealtDamage = true;
      r = r.slice(m[0].length).trim(); continue;
    }
    if ((m = /^(?:with|using) (.+?)(?=\s+(?:from|while|during|and|before|until|for|on|that (?:does not|doesn't) include)\b|$)/.exec(r))) {
      if (!enemyInstrument(`with ${m[1]}`, f)) return null;
      r = r.slice(m[0].length).trim(); continue;
    }
    // Where the attacker stands: "from a square adjacent to you", "from a square within your reach", "from within 5 squares".
    if ((m = /^from (?:a square |a space )?(?:that is )?(adjacent to you|within your reach|within (\d+) squares?(?: of you)?)\b\s*/.exec(r))) {
      if (m[2]) f.range = parseInt(m[2], 10); else if (/reach/.test(m[1])) f.withinOwnerReach = true; else f.adjacent = true;
      r = r.slice(m[0].length).trim(); continue;
    }
    // The attacker named after the attack ("you are hit by an attack from a creature …").
    if (pas && (m = /^from (.+?)(?=\s+(?:with|while|during|and|before|until|for)\b|$)/.exec(r))) {
      const a2 = enemyAttacker(m[1], opts);
      if (!a2) return null;
      Object.assign(f, a2);
      r = r.slice(m[0].length).trim(); continue;
    }
    // "An ally within 2 squares of you is hit by an attack AND YOU ARE NOT INCLUDED IN THE ATTACK" (Guardian's Counter), "… THAT
    // DOES NOT INCLUDE YOU AS A TARGET": the user is not among the attack's targets.
    if (allyQuals !== null && (m = /^(?:and you are not (?:included in|a target of|targeted by) (?:the|that) attack|that (?:does not|doesn't) include you as a target)\b\s*/.exec(r))) {
      f.onlyIfNotIncludingMe = true;
      r = r.slice(m[0].length).trim(); continue;
    }
    // "you are hit by an attack THAT WOULD REDUCE YOU TO 0 HIT POINTS" — the hit window before the damage (`wouldDrop`).
    if (ev === 'hit' && (m = /^(?:and )?that would (?:reduce|drop) you to 0 hit points(?: or fewer)?\b\s*/.exec(r))) {
      f.wouldDrop = true;
      r = r.slice(m[0].length).trim(); continue;
    }
    // The user's own state at the attack ("while you are raging", "while you are in beast form", "while using a shield").
    if ((m = /^(while (?:you are |you're )?[a-z ]+?)(?=\s+(?:and|during|before|until|for)\b|$)/.exec(r))) {
      if (!userInstrument(m[1], f) || !f.ownerIs) return null;
      r = r.slice(m[0].length).trim(); continue;
    }
    // The attacker's own turn: "during that enemy's turn".
    if ((m = /^(?:during|on) (?:that enemy's|the enemy's|that creature's|the creature's|the attacker's) (?:own )?turn\b\s*/.exec(r))) {
      f.subjectTurn = true;
      r = r.slice(m[0].length).trim(); continue;
    }
    // "The first time an enemy hits you DURING AN ENCOUNTER" / "… for the first time in an encounter": once in it.
    if ((m = /^(for the first time )?(?:during|in) (?:an|the|each) encounter\b\s*/.exec(r)) && (first || m[1])) {
      f.oncePerEncounter = true;
      r = r.slice(m[0].length).trim(); continue;
    }
    return null;
  }
  // Sub-step 2: the ALLY as the victim — `allyHit` / `allyAttacked` / `allyMissed` (who 'ally'). The attacker's position and
  // mark are measured on `allyHit` / `allyAttacked` (their counterpart is the attacker); `allyMissed` measures the ally, so
  // there only the ally's own position reads. The ally's position rides `rangeTo: 'ally'` ("adjacent to you" is within 1).
  // A designation of the attacker is judged as a predicate about the counterpart (`otherIs`: the ally events' `designated`
  // reads the ally). No combat-advantage fact and no critical hit on these events: refused.
  if (allyQuals !== null) {
    if (ev === 'crit' || f.requiresCA || f.wouldDrop) return null;
    const allyAdj = /\badjacent to you\b/.test(allyQuals);
    const wr = /\bwithin (\d+) squares? of you\b/.exec(allyQuals);
    const allyRange = allyAdj ? 1 : wr ? parseInt(wr[1], 10) : null;
    const sees = /\byou can see\b/.test(allyQuals) ? { seesSubject: true as const } : {};
    const byEnemy = /\b(?:enem(?:y|ies)|foes?|opponents?)\b/.test(attacker) ? { byEnemy: true as const } : {};
    if (f.designated) {
      const pred: Predicate = { kind: 'target.designated', which: f.designated };
      delete f.designated;
      f.otherIs = f.otherIs ? { kind: 'and', all: [f.otherIs, pred] } : pred;
    }
    const missFilter = (): Filter | null => (f.adjacent || f.range != null || f.withinOwnerReach || f.onlyIfMarkedByMe || f.dealtDamage ? null
      : { ...f, ...(allyAdj ? { adjacent: true } : allyRange != null ? { range: allyRange } : {}), ...sees, ...byEnemy });
    if (ev === 'miss') { const mf = missFilter(); return mf ? packed('allyMissed', 'ally', withBloodied(mf)) : null; }
    if (allyRange != null && (f.range != null || f.withinOwnerReach)) return null;
    const base: Filter = { ...f, ...(allyRange != null ? { range: allyRange, rangeTo: 'ally' as const } : {}), ...sees, ...byEnemy };
    if (ev === 'either') {
      const mf = missFilter();
      // 0.8.330 (lane pn-wrong-auto-3): the ally's half of a "you or an ally" head is read for a caller that grants every
      // head (`alsoHeads` — a card's own trigger carries `TriggerDef.also`).
      if (!(opts.powerTarget || opts.alsoHeads)) return null;
      // The ally's miss measures the ally, so the attacker's own position ("an enemy adjacent to you hits or misses …")
      // cannot be checked there: the ally's hit is answered and its miss is said (Shield Riposte, Disruptive Premonition).
      if (!mf) return opts.alsoHeads ? { ...packed('allyHit', 'ally', withBloodied(base)), allyHalfNote: 'a miss on an ally is not answered (where the attacker stands is not checked on an ally\'s miss) — answer it by hand' } : null;
      return { ...packed('allyHit', 'ally', withBloodied(base)), also: [{ when: 'allyMissed', who: 'ally', filter: withBloodied(mf) }] };
    }
    return packed(ev === 'attack' ? 'allyAttacked' : 'allyHit', 'ally', withBloodied(ev === 'damage' ? { ...base, dealtDamage: true } : base));
  }
  // What each event carries: a miss has no combat-advantage fact and deals no damage; damage with nothing else named is
  // the damage itself (any damage an enemy deals the user), else the hit that dealt it.
  const who: TriggerDef['who'] = 'enemy';
  if (ev === 'miss' && (f.requiresCA || f.dealtDamage)) return null;
  if (ev === 'damage') {
    const plain = !Object.keys(f).some(k => k !== 'range' && k !== 'adjacent' && k !== 'withinOwnerReach' && k !== 'onlyIfMarkedByMe' && k !== 'designated' && k !== 'seesSubject' && k !== 'ownerIs');
    // 0.8.330 (lane pn-damage-interrupts — Miraculous Fortune, Overpowering Retribution: "You are damaged by an enemy's
    // attack"; Blessing of the Storm Father: "An enemy damages you with an attack"; Strength in Unity: "An enemy attack
    // damages you"): a head that names the ATTACK is the attack's damage, not ongoing damage or a zone the enemy laid.
    if (plain) return packed('takesDamage', 'self', withBloodied({ ...f, byEnemy: true, ...(/\battacks?\b/.test(t) ? { fromAttack: true } : {}) }));
    return packed('hit', who, withBloodied({ ...f, dealtDamage: true }));
  }
  const when: TriggerWhen = ev === 'hit' ? 'hit' : ev === 'miss' ? 'enemyMissesMe' : ev === 'either' ? 'afterAttack' : ev === 'crit' ? 'crit' : 'attacked';
  return packed(when, who, withBloodied(f));
}

const ATTACK_KINDS: AttackKind[] = ['melee', 'ranged', 'close', 'area'];

function attackKindsIn(text: string): AttackKind[] | undefined {
  const found = ATTACK_KINDS.filter(k => new RegExp(`\\b${k}\\b`, 'i').test(text));
  return found.length > 0 ? found : undefined;
}

// ── S2b: the feature trigger vocabulary's helpers ─────────────────────────

/** Whose event a feature sentence names: "an ally within 5 squares of you spends…", "an enemy marked by you
 *  drops…", "a creature within 10 squares of you…", else the owner. */
function subjectSide(subject: string): TriggerDef['who'] {
  if (/\ball(?:y|ies)\b/.test(subject)) return 'ally';
  if (/\benem(?:y|ies)\b|\bfoe\b/.test(subject)) return 'enemy';
  if (/\b(?:a|any|each|one|the) creature\b|\bcreatures\b/.test(subject)) return 'any';
  return 'self';
}

/** The positional filters a subject phrase carries ("within 5 squares of you", "adjacent to you"). */
function positionalFilter(subject: string): NonNullable<TriggerDef['filter']> {
  const f: NonNullable<TriggerDef['filter']> = {};
  const r = /\bwithin (\d+) squares?\b/.exec(subject);
  if (r) f.range = parseInt(r[1], 10);
  // 0.8.354: "subject to your defender aura" (the knight's Battle Guardian) — Defender Aura is an aura 1: the enemy is
  // adjacent. "Marked by YOUR SWORDMAGE AEGIS" is the owner's mark, as "marked by you" is.
  if (/\badjacent to you\b|\badjacent to the owner\b|\b(?:subject to|within|in) your defender aura\b/.test(subject)) f.adjacent = true;
  if (/\bmarked by you(?:r [a-z' ]*?(?:aegis|challenge|sanction|mark))?\b|\byou have marked\b|\byou marked\b/.test(subject)) f.onlyIfMarkedByMe = true;
  const d = designationIn(subject);
  if (d) f.designated = d;
  return f;
}

/**
 * 0.8.307 (a user's War Hyena): the exclusion a triggered reaction prints on the
 * attack it answers — "An enemy adjacent to the hyena makes an attack that DOESN'T INCLUDE IT AS A TARGET"
 * (Savage Response, MV p.298), "If your marked target makes an attack that does not include you as a target"
 * (the Aegis / Divine Challenge / Combat Challenge family). 187 prod rows print "include it as a target" and
 * another 137 the "include you" spelling; the filter (`TriggerFilter.onlyIfNotIncludingMe`) existed but only
 * the hand-written feature overrides ever set it, so every stat block's own copy of the sentence fired on an
 * attack the owner was standing in. The self-reference is a pronoun or the creature's own name.
 */
function excludesSelfFromTargets(s: string, actorName?: string, printedWhole = false): boolean {
  const m = /\battacks?(?: power)? that (?:does ?n(?:o|')t|does not|do ?n(?:o|')t|do not) include ([^.,;]{0,40}?) as (?:a|its|one of its) targets?\b/.exec(s);
  if (m) return /\b(?:it|you|him|her|itself|yourself)\b/.test(m[1]) || selfSubject(m[1], actorName ?? '');
  // (`printedWhole`: the one spelling above only — what an ALLY-led head is held to; see the catch-all's 0.8.330 guard.)
  if (printedWhole) return false;
  // 0.8.354 (the census behind `attackOnOwnerHead`): the same sentence in its other printed spellings, which fell through
  // to "an enemy attacks you" — the OPPOSITE event: "makes an attack that does not include you" (no "as a target"),
  // "… that doesn't include you as THE target", "makes an attack AND doesn't include you as a target", "… that targets
  // an ally of yours BUT NOT YOU", "… WITHOUT (also) TARGETING you".
  {
    const n = /\battacks?(?: power)?,? (?:that|and|which) (?:does ?n(?:o|')t|does not|do ?n(?:o|')t|do not) (?:include|target) ((?:the |this )?[a-z'-]+(?: [a-z'-]+)?)(?= as (?:a|an|the|its|one of its) targets?\b|[.,;]| or | and |$)/.exec(s);
    if (n && (/^(?:it|you|him|her|itself|yourself)$/.test(n[1]) || selfSubject(n[1], actorName ?? ''))) return true;
    if (/\battacks?\b[^.]{0,80}?\bbut not (?:you|it)\b/.test(s) || /\bwithout (?:also )?targeting (?:you|it)\b/.test(s)) return true;
  }
  // "does not include among its targets either you or an ally of yours" (the warlord aura spelling).
  return /\bnot include among its targets\b[^.]{0,60}?\b(?:you|it)\b/.test(s);
}

/** "adjacent to the hyena" — a monster's trigger names ITSELF where a character's names "you", so the printed
 *  adjacency was read by nothing (`positionalFilter` knows only "adjacent to you"/"to the owner"). */
function adjacentToSelf(subject: string, actorName?: string): boolean {
  const m = /\badjacent to ((?:the |this )?[a-z]+(?: [a-z]+)?|it|him|her)\b/.exec(subject);
  if (!m) return false;
  return /^(?:it|him|her)$/.test(m[1]) || selfSubject(m[1], actorName ?? '');
}

/**
 * 0.8.317 (round 2, review): the SUBJECT phrase of a head about another creature — "An enemy marked by the warrior and
 * within 2 squares of it", "A creature within 5 squares of you that you can see", "An enemy adjacent to the knight" —
 * read qualifier by qualifier. `positionalFilter` reads the "you" spellings and passes over anything else, so a
 * monster's own name ("adjacent to the skulker", "marked by the golem") and a creature that is not the owner at all
 * ("within 3 squares of the protector") were dropped, and the trigger fired far wider than the card. Every qualifier
 * here lands on a filter the engine checks; a phrase with anything left over is refused (null) so the caller fails loud.
 */
/** Does this noun phrase name the owner — "you", a pronoun, or the creature's own name ("the zealot")? */
function selfRef(w: string, actorName?: string): boolean {
  return /^(?:you|it|him|her|itself|yourself|himself|herself)$/.test(w.trim()) || (!!actorName && selfSubject(w, actorName));
}

function subjectFilter(subject: string, actorName?: string): NonNullable<TriggerDef['filter']> | null {
  const f: NonNullable<TriggerDef['filter']> = {};
  let bad = false;
  const self = (w: string): boolean => selfRef(w, actorName);
  let rest = ` ${subject.toLowerCase().replace(/[,.]/g, ' ')} `;
  const take = (re: RegExp, on: (m: RegExpExecArray) => void): void => {
    for (let m = re.exec(rest); m; m = re.exec(rest)) { on(m); rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`; }
  };
  // "within N squares of X" / "within N squares" / "within its reach"
  take(/\bwithin (\d+) squares?(?: of ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3}?|you|it|him|her))?(?= (?:and|that|who|or|is|moves?|$)|\s*$)/, m => { if (m[2] && !self(m[2])) bad = true; else f.range = parseInt(m[1], 10); });
  take(/\bwithin (?:its|your|his|her) reach\b/, () => { f.withinOwnerReach = true; });
  // "adjacent to X"
  take(/\badjacent to ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3}?|you|it|him|her)(?= (?:and|that|who|or|is|moves?|$)|\s*$)/, m => { if (!self(m[1])) bad = true; else f.adjacent = true; });
  take(/^\s*(?:an?|any|each|one|the) adjacent\b/, () => { f.adjacent = true; });
  // 0.8.354: Defender Aura is an aura 1 — an enemy "subject to your defender aura" is adjacent to the owner.
  take(/\b(?:that is |who is )?(?:subject to|within|in) your defender aura\b/, () => { f.adjacent = true; });
  // "marked by X", "that X has marked", "you have marked"
  take(/\b(?:that is |who is )?marked by ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3}?|you|it|him|her)(?= (?:and|that|who|or|is|within|moves?|$)|\s*$)/, m => { if (!self(m[1])) bad = true; else f.onlyIfMarkedByMe = true; });
  take(/\b(?:that )?(?:you have|you've|you) marked\b/, () => { f.onlyIfMarkedByMe = true; });
  // "that you can see", "you can see"
  take(/\b(?:that |who )?(?:you|it) can see\b/, () => { f.seesSubject = true; });
  // designations ("your quarry", "cursed by you", "under your curse")
  const d = designationIn(rest);
  if (d) {
    f.designated = d;
    rest = rest.replace(/\b(?:under|affected by|subject to) (?:your|the) (?:warlock's |hunter's )?(?:quarry|oath of enmity|curse|shroud)\b|\byour quarry\b|\bquarry target\b|\bcursed by you\b|\byou have cursed\b|\byour cursed enemy\b|\bcursed enemy\b|\boath of enmity\b|\bshrouds? on it\b|\byour shrouds?\b/g, ' ');
  }
  if (bad) return null;
  // What may be left: the article, the side noun and the joiners.
  const left = rest.replace(/\b(?:an?|any|each|every|one|the|enem(?:y|ies)|all(?:y|ies)|creatures?|foes?|that|who|which|is|are|and|or|other than you)\b/g, ' ').trim();
  return left ? null : f;
}

// ── 0.8.318: a monster's heads that turn on its own name ────────────────────────────────────────────────────────────

/** The words a monster's name is written with ("Cerunnos, the Horned Lord" → cerunnos, horned, lord; "Balcoth's
 *  Corpus" → balcoth's, balcoth, corpus). */
function ownerNameWords(name: string): Set<string> {
  const out = new Set<string>();
  for (const raw of name.toLowerCase().split(/[^a-z'-]+/)) {
    const w = raw.replace(/^['-]+|['-]+$/g, '');
    if (!w || /^(?:the|of|a|an)$/.test(w)) continue;
    out.add(w);
    if (w.endsWith("'s")) out.add(w.slice(0, -2));
  }
  return out;
}

/** Nouns a stat block uses for somebody else: "the ally", "the guardian's master", "the rider". */
const NOT_THE_OWNER = new Set(['ally', 'allies', 'enemy', 'enemies', 'creature', 'target', 'master', 'mistress', 'patron',
  'rider', 'mount', 'leader', 'summoner', 'creator', 'controller', 'companion', 'charge', 'ward', 'queen', 'king', 'lord',
  'lady', 'prince', 'princess', 'captain', 'chief', 'boss', 'attacker', 'triggering']);

/** Does this phrase name the owner ITSELF — "the harpy", "Rook", "the aspect of moradin", "Najala's Gate", "this
 *  creature", "it", "him"? A possessive of somebody else ("the thorny's rider"), an indefinite or another noun ("an
 *  adjacent eater of the dead", "a creature adjacent to the lacedon") is not. A bare definite noun the name does not
 *  hold ("the dragon" in a wyrm's stat block, "the spitter" in the spewer's) is the owner unless it is a noun for
 *  somebody else ("the ally", "the master"). */
function namesOwner(phrase: string, words: Set<string>): boolean {
  const p = phrase.trim().replace(/[,;:]+$/, '');
  if (/^(?:an?|any|one|each|every|some)\s/.test(p)) return false;
  const q = p.replace(/^(?:the|this|that)\s+/, '');
  if (/^(?:it|he|she|him|her|itself|himself|herself)$/.test(q) || /^this (?:creature|monster)$/.test(p)) return true;
  const ws = q.split(/[^a-z'-]+/).filter(w => w.length > 0 && !/^(?:the|of|an?)$/.test(w));
  if (ws.length > 0 && ws.every(w => words.has(w))) return true;
  if (/'s\b/.test(q)) return false;
  return /^the [a-z-]+$/.test(p) && !NOT_THE_OWNER.has(q);
}

/** Damage-type and power keywords a head may name an attack by ("with an implement attack", "a fire attack"). */
const OWN_ATTACK_KEYWORDS = new Set(['implement', 'weapon', 'arcane', 'divine', 'primal', 'psionic', 'shadow', 'elemental',
  'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder',
  'charm', 'fear', 'illusion', 'polymorph', 'reliable', 'sleep', 'teleportation', 'zone', 'gaze']);

type OwnInstrument = { kinds?: AttackKind[]; basic?: 'melee' | 'ranged'; basicAny?: boolean; keywords?: string[]; names?: string[]; charge?: boolean; weapon?: boolean; usage?: Array<'atWill' | 'encounter' | 'daily'> };

/** What a monster head says it attacks WITH — "an attack", "a melee or ranged attack", "a melee basic attack", "an
 *  implement attack", "a spear attack", "claw or flashing talons", "its poison bite". Null when the phrase names a thing
 *  no filter checks ("an opportunity attack"). */
function ownInstrument(phrase: string): OwnInstrument | null {
  const p = phrase.trim().replace(/^(?:its|his|her|their)\s+/, '');
  // "a melee attack or a ranged attack" is "a melee or a ranged attack".
  const g = p.replace(/^(?:an?|any|one)\s+/, '').replace(/\b(melee|ranged|close|area) attacks? (or|and) /g, '$1 $2 ');
  if (/^attack(?: roll)?s?$|^attack power$/.test(g)) return {};
  const kinds = /^((?:melee|ranged|close|area)(?:,? (?:or|and) (?:an? )?(?:melee|ranged|close|area))*) attacks?$/.exec(g);
  if (kinds) return { kinds: ATTACK_KINDS.filter(k => new RegExp(`\\b${k}\\b`).test(kinds[1])) };
  const basic = /^(melee|ranged) basic attacks?$/.exec(g);
  if (basic) return { basic: basic[1] as 'melee' | 'ranged' };
  if (/^basic attacks?$/.test(g)) return { basicAny: true };
  if (/^charge attacks?$/.test(g)) return { charge: true };
  if (/^(?:opportunity|readied) attacks?$/.test(g)) return null;
  const kw = /^([a-z]+) attacks?$/.exec(g);
  if (kw && OWN_ATTACK_KEYWORDS.has(kw[1])) return kw[1] === 'weapon' ? { weapon: true } : { keywords: [kw[1]] };
  // 0.8.318 (round 4): "an at-will or an encounter attack power" (Beast Giant) — the power's usage.
  const use = /^((?:at-will|encounter|daily)(?:,? or (?:an? )?(?:at-will|encounter|daily))*) (?:attack )?powers?$/.exec(g);
  if (use) return { usage: (use[1].match(/at-will|encounter|daily/g) ?? []).map(u => USAGE_WORDS[u]) };
  // "a spear attack" — the owner's own power by a word of its name; "claw or flashing talons", "dragon's talon or ego whip".
  const named = /^([a-z][a-z' -]*?) attacks?$/.exec(g);
  const list = (named ? named[1] : p).split(/\s*,\s*(?:or\s+)?|\s+or\s+/).map(x => x.trim().replace(/^(?:an?|the|its|his|her)\s+/, '')).filter(Boolean);
  if (!list.length || list.some(x => !/^[a-z][a-z' -]{1,40}$/.test(x)
    || /\b(?:attacks?|powers?|ally|allies|enemy|creature|target|while|and|melee|ranged|close|area|basic)\b/.test(x))) return null;
  return { names: list };
}

/**
 * 0.8.318 — the heads of a MONSTER's triggered powers whose reading turns on the monster's own name (the stat block
 * calls it "the harpy", "Rook", "it"), in one grammar:
 *
 *  - the monster ACTING: "The harpy hits with a melee or ranged attack", "Rook hits an enemy granting combat advantage
 *    to him", "The sentinel hits with claw or flashing talons", "The dragonborn misses an enemy with longsword", "Keak
 *    hits or misses with a melee attack or ranged attack on his turn", "The hunter deals damage with an attack", "The
 *    headsplitter's attack deals damage". Read without the name these were the monster being HIT or MISSED — the
 *    opposite creature. The owner's own `hit` / `missed` / `crit` / `afterAttack` (`hits or misses`); a named power is
 *    its own (`ownPowers`, resolved by the monster compiler), "a charge attack" is `charged` that hit, "on his turn"
 *    is `ownTurn`.
 *  - another creature acting on the monster or on its ally: "An enemy adjacent to the darkthane hits the darkthane",
 *    "An enemy adjacent to the soldier hits one of the soldier's allies" (`allyHit`), "An enemy within 2 squares of
 *    bashumgarda attacks one of bashumgarda's allies" (`allyAttacked`) — the attacker's phrase read qualifier by
 *    qualifier with the name (`subjectFilter`).
 *  - the attack that leaves the monster out: "An enemy marked by the guard makes an attack that doesn't include the
 *    guard as a target", "… that does not target the raider", "… without also targeting the frost hound" —
 *    `enemyAttacksOther`, the mark, range and adjacency kept (the pronoun spelling had dropped the mark).
 *  - a mount's rider ("The thorny's rider hits", "… has a friendly rider … and the rider hits") is another creature no
 *    filter can name.
 *
 * Returns undefined when the head is none of these (the rest of the grammar reads it), null when it is one and a word
 * of it cannot be checked (not automated: "a bloodied creature", "the guardian's master", "shifts or makes an attack",
 * "an enemy flanking Bitterstrike"), else the trigger.
 */
function monsterNamedHead(
  s: string, ownerName: string,
  withBloodied: (f: NonNullable<TriggerDef['filter']>) => NonNullable<TriggerDef['filter']>,
  packed: (when: TriggerWhen, who: TriggerDef['who'], f: NonNullable<TriggerDef['filter']>) => ParsedTrigger,
): ParsedTrigger | null | undefined {
  const words = ownerNameWords(ownerName);
  // "a melee attack or a ranged attack" is "a melee or a ranged attack" — one attack's kinds.
  const t = s.replace(/[.\s]+$/, '').trim()
    .replace(/\b(melee|ranged|close|area) attacks? (or|and) (?=(?:an? )?(?:melee|ranged|close|area) attacks?\b)/g, '$1 $2 ');
  const owner = (x: string): boolean => namesOwner(x, words);
  // A mount's rider acts: another creature, riding the owner, that nothing here can single out.
  if (/\brider(?:'s)? (?:hits?|misses|attacks?|makes|charges|deals|damages|scores)\b/.test(t)) return null;
  // 0.8.318 (round 4): a condition on the moment that no filter reads — "The rotpriest is hit by an attack WHILE a myconid
  // ally is within 5 squares of it", "… while at least one of Dedrek's allies is adjacent to him", "… while at least one
  // undead ally is within 3 squares of him" ("while bloodied" is read before this) — not automated, never the head
  // without it (it had fired on every hit).
  if (/\bwhile\b/.test(t)) return null;
  // "An enemy is hit by THE ARCHER'S MASTER" (Dread Archer): another creature's hit on another creature — it had read
  // as the archer being hit. "An enemy is hit by GALEWING'S melee attack", "… by the horror's attack": the monster's own.
  {
    const byWhose = /^(?:(?:when|whenever|if)\s+)?(an? (?:enemy|creature|target)|one or more (?:enemies|creatures|targets)) is (hit|attacked|missed|damaged|targeted) by (?!an? |any )((?:the |this )?[a-z' -]+?)'s(?: ((?:melee|ranged|close|area) )?attack)?(.*)$/.exec(t);
    if (byWhose) {
      if (!owner(byWhose[3]) || byWhose[5].trim() || !/attack\b/.test(t.slice(t.indexOf(`${byWhose[3]}'s`)))) return null;
      const kind = byWhose[4]?.trim() as AttackKind | undefined;
      const when: TriggerWhen = byWhose[2] === 'missed' ? 'missed' : byWhose[2] === 'hit' || byWhose[2] === 'damaged' ? 'hit' : 'attackMade';
      return packed(when, 'self', withBloodied({ ...(kind ? { attackKind: [kind] } : {}) }));
    }
  }
  // "When an ally attacks an enemy the ally has marked because of cringe" (Laughing Shadow Groveler): an ally's own
  // attack on its own mark — it had read as the monster attacked.
  if (/^(?:(?:when|whenever|if)\s+)?an? all(?:y|ies)\b[^.]*?\battacks\b/.test(t)) return null;

  // ── the monster acting ──
  const acts = /^(?:(?:when|whenever|if|after|each time|every time)\s+)?(.+?)\s+(hits or misses|hits and deals damage to|hits|misses|deals damage|damages|scores a critical hit)\b\s*(.*)$/.exec(t);
  if (acts) {
    const subj = acts[1].trim();
    const possessed = /^(.+?)'s (?:(?:melee|ranged|close|area|basic) )?attack$/.exec(subj);
    if (possessed ? owner(possessed[1]) : owner(subj)) {
      const verb = acts[2];
      // "misses with an attack or fails a saving throw" — two events; the rest of the grammar keeps the half it reads.
      if (/\bor (?:fails|takes|is|becomes|drops|bloodies|reduces|succeeds)\b/.test(acts[3])) return undefined;
      const f: NonNullable<TriggerDef['filter']> = {};
      const own: NonNullable<ParsedTrigger['ownPowers']> = {};
      let charge = false;
      let rest = acts[3].trim();
      const eat = (re: RegExp): RegExpExecArray | null => { const x = re.exec(rest); if (x) rest = rest.slice(x[0].length).trim(); return x; };
      for (let guard = 0; rest && guard < 10; guard++) {
        if (eat(/^(?:an?|any|one|the) (?:enemy|creature|target|opponent|foe)\b/)) continue;
        if (eat(/^(?:that is |who is )?granting (?:(?:him|her|it|them) )?combat advantage(?: to (?:him|her|it|them))?\b/)) { f.requiresCA = true; continue; }
        if (eat(/^against (?:an? |any |the )?(?:enemy|creature|target)\b/)) continue;
        if (eat(/^(?:during|on) (?:his|her|its|their) (?:own )?turns?\b/)) { f.ownTurn = true; continue; }
        const inst = eat(/^(?:with|using) (.+?)(?=\s+(?:during|on|against|while|that|who)\b|$)/);
        if (inst) {
          const i = ownInstrument(inst[1]);
          if (!i) return null;
          if (i.kinds) f.attackKind = i.kinds;
          if (i.basic) f.basic = i.basic;
          if (i.weapon) f.weaponOnly = true;
          if (i.usage) f.usage = i.usage;
          if (i.charge) charge = true;
          if (i.basicAny) own.basicAny = true;
          if (i.keywords) own.keywords = [...(own.keywords ?? []), ...i.keywords];
          if (i.names) own.names = [...(own.names ?? []), ...i.names];
          continue;
        }
        return null;
      }
      const when: TriggerWhen = charge ? 'charged' : verb === 'misses' ? 'missed' : verb === 'hits or misses' ? 'afterAttack' : verb === 'scores a critical hit' ? 'crit' : 'hit';
      if (charge && verb !== 'hits') return null;
      if (charge) f.onlyOnHit = true;
      const out = packed(when, 'self', withBloodied(f));
      return Object.keys(own).length ? { ...out, ownPowers: own } : out;
    }
  }

  const KIND = String.raw`(?:melee|ranged|close|area)`;
  const NOT = String.raw`that (?:does not|doesn't|does n't|do not) (?:include|target) (.+?)(?: as (?:a|one of its) targets?)?`;
  // The monster's ALLY as the victim — "one of the soldier's allies", "an ally of the zealot", "the frost hound's ally",
  // "an ally adjacent to the squire", "an adjacent ally", "an ally within 5 squares (of the priest)", "an ally": the
  // filter that places it (the range is measured to the ALLY: `rangeTo`), or null when it names another creature.
  const allyVictim = (victim: string): NonNullable<TriggerDef['filter']> | null => {
    const w = String.raw`(?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3}`;
    const a = new RegExp(String.raw`^(?:one of (?:(${w})'s|its|his|her|their) allies|an ally of (${w}|it|him|her)|(${w})'s ally|its ally|an ally adjacent to (${w}|it|him|her)|an ally within (\d+) squares?(?: of (${w}|it|him|her))?|(an adjacent ally)|an ally)$`).exec(victim);
    const named = a ? (a[1] ?? a[2] ?? a[3] ?? a[4] ?? a[6] ?? null) : null;
    if (!a || (named && !owner(named))) return null;
    if (a[4] || a[7]) return { range: 1, rangeTo: 'ally' };
    if (a[5]) return { range: parseInt(a[5], 10), rangeTo: 'ally' };
    return {};
  };

  // ── another creature MOVING, marked by the monster ──
  // 0.8.318 (round 4): "An enemy marked by the hulk shifts", "when an adjacent enemy marked by the shardsoul avatar
  // shifts", "An enemy adjacent to Kodan and marked by him shifts away from him", "when a marked target moves or
  // shifts", "when a creature marked by the scion moves out of a square adjacent to the scion", "A marked enemy
  // willingly leaves a square adjacent to the skeleton". The move rules below read a mark only as "marked by you", so
  // these answered any enemy that shifted beside the monster (Ash Remnant, Balaren, Drow Templar, Kodan, both
  // Shardsouls) or none at all (Astral Hulk). A shift is `markedEnemyShifts`, a step out of an adjacent square
  // `enemyLeavesAdjacent`, a move of either kind `moved` — each with the mark and the subject's position (the monster
  // compiler fits the event to the power's action: `withMoveTiming`). "Moves away from it" from farther than
  // adjacent names a direction no event carries: not automated. The same reader takes the two-kind move whatever the
  // subject — "when an adjacent enemy moves or shifts" is a move of either kind (`moved`), "moves or shifts to a square
  // adjacent to the aspect" the step that arrives beside it (`enemyMovesAdjacent`) — which the shift rule below had
  // read as a shift FROM beside the monster; and "moves / shifts out of a square adjacent to it", each half of the
  // Torrian Guard's split head.
  {
    const mv = /^(?:(?:when|whenever|if)\s+)?(.+?)\s+(?:(willingly)\s+)?(shifts|moves or shifts|shifts or moves|moves|leaves)(?:\s+(away from|out of a square adjacent to|a square adjacent to|(?:in)?to a square adjacent to|adjacent to)\s+(.+))?$/.exec(t);
    const marked = !!mv && /\bmarked\b/.test(mv[1]);
    const combined = !!mv && (mv[3] === 'moves or shifts' || mv[3] === 'shifts or moves');
    if (mv && (marked || combined || mv[4] === 'out of a square adjacent to')) {
      const [, subj, willingly, verb, mod, obj] = mv;
      if (obj && !owner(obj)) return null;
      if (verb === 'leaves' && mod !== 'a square adjacent to') return null;
      if (mod === 'a square adjacent to' && verb !== 'leaves') return null;
      // Both kinds of move away from it, or out of the square beside it (the split's two halves read it): a direction or
      // a pair of events one trigger cannot hold.
      if (combined && (mod === 'away from' || mod === 'out of a square adjacent to')) return null;
      const sf = attackerFilter(subj, ownerName);
      if (!sf) return null;
      const f: NonNullable<TriggerDef['filter']> = { ...sf.filter, ...(willingly ? { willingOnly: true } : {}) };
      let out: ParsedTrigger;
      if (mod && /^(?:(?:in)?to a square adjacent to|adjacent to)$/.test(mod)) out = packed('enemyMovesAdjacent', 'enemy', withBloodied(f));
      else if (verb === 'shifts') out = packed(marked ? 'markedEnemyShifts' : 'enemyShiftsFrom', 'enemy', withBloodied({ ...f, ...(mod ? { adjacent: true } : {}) }));
      else if (verb === 'leaves' || mod === 'out of a square adjacent to') out = packed('enemyLeavesAdjacent', 'enemy', withBloodied({ ...f, adjacent: true }));
      else if (mod === 'away from') {
        if (!f.adjacent) return null;
        out = packed('enemyLeavesAdjacent', 'enemy', withBloodied(f));
      } else out = packed('moved', sf.side === 'any' ? 'any' : 'enemy', withBloodied(f));
      return sf.ownMark ? { ...out, ownMark: true } : out;
    }
  }

  // ── the attack that leaves the monster out ──
  {
    // "… makes an attack ROLL that doesn't include Tam" (Tam), "… USES AN ATTACK POWER that doesn't include Jorag"
    // (Jorag, Cassian, Treant Vassal) are the same attack. "… hits or misses with an attack against a creature other
    // than the karadjin" (Efreet Karadjin) is the attack made, whichever way it went.
    const leaves = new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?(.+?)\s+(?:makes?|uses?) (?:an? )?((?:${KIND}(?: or (?:an? )?${KIND})? )?)attack(?: roll| power)? ${NOT}$`).exec(t)
      ?? new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?(.+?)\s+(?:attacks|(?:makes|hits or misses with) (?:an? )?((?:${KIND}(?: or (?:an? )?${KIND})? )?)attack against) (?:a target|a creature|an enemy|someone) other than (.+?)$`).exec(t);
    // "An enemy marked by the initiate … HITS with an attack that does not include the initiate" — the same attack, and it hit.
    const hitsOthers = leaves ? null : new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?(.+?)\s+hits with (?:an? )?((?:${KIND}(?: or (?:an? )?${KIND})? )?)attack ${NOT}$`).exec(t);
    const found = leaves ?? hitsOthers;
    if (found) {
      if (!owner(found[3])) return null;
      const sf = attackerFilter(found[1], ownerName);
      if (!sf) return null;
      const kinds = found[2] ? ATTACK_KINDS.filter(k => new RegExp(`\\b${k}\\b`).test(found[2])) : [];
      const out = packed('enemyAttacksOther', 'enemy', withBloodied({ ...sf.filter, onlyIfNotIncludingMe: true, ...(kinds.length ? { attackKind: kinds } : {}), ...(hitsOthers ? { onlyOnHit: true } : {}) }));
      return sf.ownMark ? { ...out, ownMark: true } : out;
    }
  }
  // An opportunity attack a creature makes against the monster: nothing on the event says it was one.
  if (/\b(?:enem(?:y|ies)|creatures?|foes?)\b[^.]*\bmakes? an opportunity attack against\b/.test(t)) return null;

  // ── an attack on the monster's ally, told from the ally's side ──
  // "An adjacent ally is hit by a melee attack" (Bullywug Guard), "an adjacent ally is the target of an attack that does
  // not include the infernal ironguard", "An ally adjacent to Kimach is hit by an attack", "An attack damages an ally" —
  // the ally's event (`allyHit` / `allyAttacked`); read as the monster's own, the window opened when the MONSTER was
  // hit or attacked. The monster itself ("the choker is hit by …") is left to the rest of the grammar; a possessive
  // ("durven's mount", "the warder's master") and a word no filter checks ("an ally in range", "that could instead
  // target the drake", "against AC or Reflex") are not automated.
  {
    const KINDS = String.raw`(enemy )?((?:${KIND}(?:,? or (?:an? )?${KIND})? )?)`;
    // (The subject may go unsaid — "when hit or missed by a melee attack" is the monster's own.)
    const pas = new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?(?:(.+?)\s+is |(?=hit or missed ))(hit or missed|hit|missed|attacked|targeted|damaged|killed|the target of) (?:by )?(?:an? |any )?${KINDS}attack\b\s*(.*)$`).exec(t);
    // Round 4: "An attack FROM an enemy other than the aleax's focus damages the aleax" — the attacker named on the attack.
    const act = pas ? null : new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?(?:an? |any )?${KINDS}attack(?: from (.+?))? (hits|damages|targets) (.+)$`).exec(t);
    if (pas || act) {
      const victim = (pas ? pas[1] ?? 'it' : act![5]).trim();
      const verb = pas ? pas[2] : act![4];
      const byEnemy = !!(pas ? pas[3] : act![1]);
      const kinds = ATTACK_KINDS.filter(k => new RegExp(`\\b${k}\\b`).test((pas ? pas[4] : act![2]) ?? ''));
      // (A statblock that ran its Effect into the head — "Gravash is hit by a melee or ranged attack. Effect: …" — ends
      // the head at its period.)
      const tail = pas ? pas[5].replace(/^\.\s.*$/, '').trim() : act![3] ? `from ${act![3]}` : '';
      // "The spawn is hit or missed by a close or an area attack" — the attack on the monster, whichever it came to (the
      // passive twin of "an enemy hits or misses Joplin"); it had read as a miss alone.
      if (verb === 'hit or missed' && owner(victim) && !tail) return packed('afterAttack', 'enemy', withBloodied({ ...(kinds.length ? { attackKind: kinds } : {}) }));
      if (owner(victim) || /^(?:the )?bloodied /.test(victim)) {
        // 0.8.330 (lane pn-wrong-auto-3 — Scarecrow Guardian "An attack damages the guardian.", Fool "An attack damages Fool
        // while he is bloodied."): the attack's DAMAGE to the monster — `takesDamage` from an attack (the PC reading of "an
        // attack damages you"), answered before it lands now (the damage-interrupts lane). It had fallen to the generic
        // `attacked` — the interrupt spent at the attack's declaration, a miss included, with the bloodied state dropped.
        // A kind of attack named ("a melee attack damages …") is the hit that dealt damage: the damage event carries none.
        if (!tail && (verb === 'damages' || verb === 'damaged') && owner(victim)) {
          return kinds.length
            ? packed('hit', 'enemy', withBloodied({ attackKind: kinds, dealtDamage: true, ...(byEnemy ? { byEnemy: true } : {}) }))
            : packed('takesDamage', 'self', withBloodied({ fromAttack: true, ...(byEnemy ? { byEnemy: true } : {}) }));
        }
        if (!tail) return undefined;
        // 0.8.318 (round 4): the monster hit, with a word after the attack the rest of the grammar read past —
        // "… that also includes one of its allies as a target" (Broken Builder: `targetsIncludeAlly`), "… from an
        // adjacent enemy" (the attacker's phrase), or not automated: "from a nonadjacent creature" (Kalryni), "from an
        // enemy other than the grabbed creature" (the chokers), "other than the aleax's focus".
        const event: TriggerWhen = verb === 'hit' || verb === 'damaged' || verb === 'hits' || verb === 'damages' ? 'hit' : verb === 'missed' ? 'enemyMissesMe' : verb === 'hit or missed' ? 'afterAttack' : 'attacked';
        if (event === 'enemyMissesMe' || verb === 'killed') return null;
        const base = { ...(kinds.length ? { attackKind: kinds } : {}), ...(/^(?:the )?bloodied /.test(victim) ? { whileBloodied: true } : {}) };
        if (/^that (?:also )?(?:includes|targets) (?:one or more of |one of |at least one of )?(?:its|his|her|their) all(?:y|ies)(?: as (?:a|one of its) targets?)?$/.test(tail)) {
          return packed(event, 'enemy', withBloodied({ ...base, targetsIncludeAlly: true }));
        }
        const from = /^from (.+)$/.exec(tail);
        const af = from ? attackerFilter(from[1], ownerName) : null;
        if (!af) return null;
        const out = packed(event, 'enemy', withBloodied({ ...af.filter, ...base }));
        return af.ownMark ? { ...out, ownMark: true } : out;
      }
      if (verb === 'hit or missed' || verb === 'missed' || verb === 'killed') return null;
      const f = allyVictim(victim);
      // Round 4: "the goblin OR ITS MOUNT is missed", "the bronze warder's MASTER" — another creature: not automated.
      if (!f) return /'s\b|\ball(?:y|ies)\b|\bmount\b|\brider\b|\bmaster\b|\sor\s/.test(victim) ? null : undefined;
      if (tail) {
        const not = new RegExp(String.raw`^${NOT}$`).exec(tail);
        if (!not || !owner(not[1])) return null;
        f.onlyIfNotIncludingMe = true;
      }
      if (kinds.length) f.attackKind = kinds;
      if (byEnemy) f.byEnemy = true;
      const hit = verb === 'hit' || verb === 'damaged' || verb === 'hits' || verb === 'damages';
      if (verb === 'damaged' || verb === 'damages') f.dealtDamage = true;
      return packed(hit ? 'allyHit' : 'allyAttacked', 'ally', withBloodied(f));
    }
  }

  // ── another creature acting on the monster or on its ally ──
  {
    const ov = /^(?:(?:when|whenever|if)\s+)?(.+?)\s+(hits or misses|hits|misses|damages|attacks|targets|makes (?:an? )?(?:(?:melee|ranged|close|area)(?: or (?:an? )?(?:melee|ranged|close|area))? )?attack against)\s+(.+)$/.exec(t);
    if (!ov || !/\b(?:enem(?:y|ies)|creatures?|foes?)\b/.test(ov[1]) || /'s\b/.test(ov[1])) return undefined;
    // Round 4: no one named after the verb ("when an enemy misses WITH a melee attack") is the rest of the grammar's.
    if (/^(?:with|using)\b/.test(ov[3])) return undefined;
    // Round 4: "An enemy DAMAGES Dedrek with a melee or a ranged attack" is its hit (read as "deals damage" is: `hit`).
    const hit = ov[2] === 'hits' || ov[2] === 'damages';
    // Round 4: "An enemy the cyclops can see MISSES one of the cyclops's allies" (Cyclops Hewer) — it had read as the
    // cyclops missed. The miss on the monster itself is `enemyMissesMe`, with the attacker's phrase read.
    const miss = ov[2] === 'misses';
    // "An adjacent enemy hits or misses Joplin with a melee attack" — the attack on the owner, whichever it came to.
    const either = ov[2] === 'hits or misses';
    const verbKinds = /^makes /.test(ov[2]) ? ATTACK_KINDS.filter(k => new RegExp(`\\b${k}\\b`).test(ov[2])) : [];
    // The victim: the phrase up to the first word that starts the tail.
    const vm = /^(.+?)(?=\s+(?:with|using|without|and|while|during|on|in range)\b|$)/.exec(ov[3]);
    if (!vm) return undefined;
    const victim = vm[1].trim();
    let rest = ov[3].slice(vm[0].length).trim();
    let f: NonNullable<TriggerDef['filter']> = {};
    let ally = false;
    const bloodiedOwner = /^(?:the )?bloodied (.+)$/.exec(victim);
    if (bloodiedOwner && owner(bloodiedOwner[1])) f.whileBloodied = true;
    else if (owner(victim)) { /* the monster itself */ }
    else {
      const af = allyVictim(victim);
      if (!af) return null;
      ally = true;
      f = af;
    }
    const eat = (re: RegExp): RegExpExecArray | null => { const x = re.exec(rest); if (x) rest = rest.slice(x[0].length).trim(); return x; };
    for (let guard = 0; rest && guard < 6; guard++) {
      const inst = eat(/^with (.+?)(?=\s+(?:using|without|and)\b|$)/);
      if (inst) {
        const i = ownInstrument(inst[1]);
        if (!i || i.names || i.keywords || i.basic || i.basicAny || i.charge) return null;
        if (i.kinds) f.attackKind = i.kinds;
        if (i.weapon) f.weaponOnly = true;
        if (i.usage) f.usage = i.usage;
        continue;
      }
      if (eat(/^using an? (?:(?:melee|ranged) )?weapon\b/)) { f.weaponOnly = true; continue; }
      // "An enemy attacks Leo on HIS turn" — the named owner's own turn.
      if (eat(/^(?:during|on) (?:his|her) (?:own )?turns?\b/)) { f.ownTurn = true; continue; }
      const not = eat(/^(?:without (?:also )?targeting|and (?:does not|doesn't) include) (.+?)(?: with the attack| as (?:a|one of its) targets?)?$/);
      if (not && ally && owner(not[1])) { f.onlyIfNotIncludingMe = true; continue; }
      return null;
    }
    if (verbKinds.length) f.attackKind = verbKinds;
    if (either && ally) return null;
    // An enemy's miss on the monster's ALLY has no event that measures the attacker (`allyMissed` places the ally).
    if (miss && ally) return null;
    const sf = attackerFilter(ov[1], ownerName);
    if (!sf) return null;
    // Round 4: "An enemy damages Fortenk." — the damage, whatever dealt it (the PC reading of "an enemy damages you").
    if (ov[2] === 'damages' && !ally && !Object.keys(f).some(k => k !== 'whileBloodied')) {
      // 0.8.330: "… damages Fortenk WITH AN ATTACK" is the attack's damage (`fromAttack`), as the PC reading has it.
      return packed('takesDamage', 'self', withBloodied({ ...sf.filter, ...f, ...(sf.side === 'enemy' ? { byEnemy: true } : {}), ...(/\battacks?\b/.test(ov[3]) ? { fromAttack: true } : {}) }));
    }
    const fl = { ...sf.filter, ...f, ...(sf.side === 'enemy' && ally ? { byEnemy: true } : {}) };
    const out = ally
      ? packed(hit ? 'allyHit' : 'allyAttacked', 'ally', withBloodied(fl))
      : packed(either ? 'afterAttack' : hit ? 'hit' : miss ? 'enemyMissesMe' : 'attacked', 'enemy', withBloodied(fl));
    return sf.ownMark ? { ...out, ownMark: true } : out;
  }
}

/** The attacker's own phrase in a monster head — "an enemy marked by the scion and within 5 squares of it", "an
 *  adjacent enemy that is marked by the wolf", "a target marked by the copper guard" — read with the owner's name
 *  (`subjectFilter`); null when a word of it names nothing a filter checks ("shifts or", "flanking bitterstrike", "a
 *  large or smaller enemy", "within the zombie's aura"). */
function attackerFilter(phrase: string, ownerName: string): { filter: NonNullable<TriggerDef['filter']>; side: TriggerDef['who']; ownMark?: boolean } | null {
  const words = ownerNameWords(ownerName);
  let ownMark = false;
  const p = phrase.trim()
    // "an enemy within 2 squares of and marked by the sentinel" — one object for both.
    .replace(/\bwithin (\d+) squares? of and marked by ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3})$/, 'within $1 squares of $2 and marked by $2')
    // 0.8.318 (round 4): "an enemy adjacent to and marked by the death knight" — the same.
    .replace(/\badjacent to and marked by ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3})$/, 'adjacent to $1 and marked by $1')
    // "an enemy within reach" — the owner's reach.
    .replace(/\bwithin reach\b/, 'within its reach')
    // "a target marked by …", "an adjacent target …" — the attacker, an enemy of the owner's.
    .replace(/\btargets?\b/g, 'enemy')
    // 0.8.318 (round 4): "an enemy ATTACK within 3 squares of arstyvrax" — the enemy that makes it.
    .replace(/\b(enemy|creature) attack\b/, '$1')
    // 0.8.318 (round 4): "An enemy AKADALA HAS MARKED", "a target the sentry has marked" — the owner's own mark.
    .replace(/^(.*?)\s+((?:\S+ ){0,3}\S+) has marked\b/, (x: string, head: string, who: string) => {
      const ws = who.split(' ');
      for (let k = ws.length; k >= 1; k--) {
        if (namesOwner(ws.slice(-k).join(' '), words)) return `${[head, ...ws.slice(0, -k)].join(' ')} marked by it`;
      }
      return x;
    })
    // "a marked enemy", "an adjacent marked target" — no marker named: the owner's own mark (`ownMark`, which the
    // monster compiler keeps only when the stat block marks creatures itself).
    .replace(/^(?:(an?|any|one|each|the) )?(adjacent )?marked (enemy|creature|foe)\b/, (_x, art: string | undefined, adj: string | undefined, noun: string) => {
      ownMark = true;
      return `${art ?? 'a'} ${adj ?? ''}${noun} marked by it`;
    });
  // A second event ("… shifts or", "moves, shifts, or") is not a qualifier of the attacker.
  if (/\b(?:shifts?|moves?|leaves|stands|charges|teleports|escapes|attacks|hits|misses|makes|uses|provokes)\b/.test(p)) return null;
  // A possessive names whose mark or aura it is: the owner's own ("marked by the feyblade's evil eye") or nobody's.
  for (const m of p.matchAll(/((?:[a-z-]+ ){0,3}[a-z-]+)'s\b/g)) {
    const tail = m[1].split(' ');
    if (!tail.some((_, i) => namesOwner(`the ${tail.slice(i).join(' ')}`, words))) return null;
  }
  // The creature a position or a mark is measured to is the owner itself — not another one that shares a word of its
  // name ("adjacent to the eater of the dead" in a carrion eater's stat block).
  for (const m of p.matchAll(/\b(?:adjacent to|squares? of|marked by)\s+((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,4}?)(?=\s+(?:and|that|who|or|is|within|marked|adjacent)\b|\s*$)/g)) {
    if (!namesOwner(m[1].replace(/'s(?: [a-z' -]+)?$/, ''), words)) return null;
  }
  // (0.8.318 round 4: "an ADJACENT creature marked by rolain" is a creature — the adjective is not a side.)
  const side = subjectSide(p.replace(/\b(?:an?|any|each|one|the) adjacent (creature|enemy|foe)\b/, 'a $1'));
  if (side !== 'enemy' && side !== 'any') return null;
  const sf = subjectFilter(p, ownerName);
  return sf ? { filter: sf, side, ...(ownMark ? { ownMark: true } : {}) } : null;
}

/** "your quarry", "an enemy cursed by you", "the target of your oath of enmity", "with your shroud on it". */
function designationIn(s: string): NonNullable<TriggerDef['filter']>['designated'] | null {
  // S4 (resource.pactBoon): the designation said of the SUBJECT — "An enemy under your Warlock's Curse is
  // reduced to 0 hit points or fewer" is the pact-boon trigger line every warlock boon prints, and the
  // same shape carries the quarry, the oath and the shroud ("a creature affected by your Hunter's
  // Quarry", "an enemy subject to your oath of enmity"). Without this the boon fired on ANY enemy
  // dropping. Same spellings `scopePredicate` reads for `target.designated` (effectText.ts).
  const under = /\b(?:under|affected by|subject to) (?:your|the) (?:warlock's |hunter's )?(quarry|oath of enmity|curse|shroud)\b/.exec(s);
  if (under) return /quarry/.test(under[1]) ? 'quarry' : /oath/.test(under[1]) ? 'oath' : /shroud/.test(under[1]) ? 'shroud' : 'curse';
  // SC2: "a target you have designated with your Hunter's Quarry class feature" (Predator's Hide) — the trigger had
  // fired on EVERY hit.
  if (/\byour quarry\b|\bquarry target\b|\bdesignated (?:with|as|by|using) your (?:hunter's )?quarry\b/.test(s)) return 'quarry';
  if (/\bcursed by you\b|\byou have cursed\b|\byour cursed enemy\b|\bcursed enemy\b/.test(s)) return 'curse';
  if (/\boath of enmity\b/.test(s)) return 'oath';
  if (/\bshrouds? on it\b|\byour shrouds?\b/.test(s)) return 'shroud';
  return null;
}

/**
 * 0.8.318 (round 4): the creature the owner's hit lands on, as a power-gated rider prints it — "an adjacent enemy"
 * (Tidal Rage), "an enemy marked by you" (Gauntlets of Arcane Might), "an enemy adjacent to your spirit companion"
 * (Hungry Spirits Totem), "an enemy that is granting combat advantage to you" (Ankhmon's Bracers), "your oath of
 * enmity target" (read by the caller). "One or more targets" / "at least one creature" stays the hit on each (a
 * response on "each creature you hit" — Forceful Power — needs every one). Null when a word names what no filter
 * checks — "an undead creature", "a creature of the elemental origin", "a target that has fire resistance", "an
 * insubstantial creature", "a nonminion enemy".
 */
function hitVictim(phrase: string): NonNullable<TriggerDef['filter']> | null {
  let p = ` ${phrase.toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  if (!p.trim() || designationIn(p)) return {};
  if (/^ (?:one or more|at least one) (?:targets?|enem(?:y|ies)|creatures?|foes?) $/.test(p)) return {};
  // "… and hit IT with an avenger power" (Censure's Grip): the creature the subject named.
  if (/^ (?:it|them|that (?:target|enemy|creature)) $/.test(p)) return {};
  const f: NonNullable<TriggerDef['filter']> = {};
  p = p.replace(/ adjacent to your spirit companion /, () => { f.adjacentToCompanion = true; return ' '; });
  p = p.replace(/ (?:that is |who is )?granting combat advantage to you /, () => { f.requiresCA = true; return ' '; });
  const sf = subjectFilter(p.replace(/\btargets?\b/g, 'creature'), 'you');
  return sf ? { ...f, ...sf } : null;
}

// ── Coverage batch 3: the user's own attack heads, read whole ─────────────────────────────────────────────────────────

type Filter = NonNullable<TriggerDef['filter']>;

/** The creature types a head may name its victim by ("an undead creature", "a devil", "a dragon or an elemental", "an
 *  aberrant creature"). "living" is left out: a monster's type words never say it, so the filter could never pass. */
const VICTIM_TYPES = CREATURE_TYPES.filter(t => t !== 'living' && t !== 'mount');
const VICTIM_TYPE_ALT = [...VICTIM_TYPES].sort((a, b) => b.length - a.length).map(t => `${t}s?`).join('|');
const VICTIM_ADJ: Record<string, (f: Filter, preds: Predicate[]) => void> = {
  adjacent: f => { f.adjacent = true; },
  bloodied: (_f, p) => { p.push({ kind: 'target.isBloodied' }); },
  unbloodied: (_f, p) => { p.push({ kind: 'not', p: { kind: 'target.isBloodied' } }); },
  nonminion: (_f, p) => { p.push({ kind: 'not', p: { kind: 'target.isMinion' } }); },
  // Update 2 (Track G, G-a): the same word hyphenated ("a non-minion enemy"), and "a LIVING creature" — one that is
  // neither undead nor a construct (the rules' own meaning of the word; RC p.61).
  'non-minion': (_f, p) => { p.push({ kind: 'not', p: { kind: 'target.isMinion' } }); },
  living: (_f, p) => { p.push({ kind: 'not', p: { kind: 'target.creatureType', any: ['undead', 'construct'] } }); },
  prone: (_f, p) => { p.push({ kind: 'target.has', condition: 'prone' }); },
  dazed: (_f, p) => { p.push({ kind: 'target.has', condition: 'dazed' }); },
  stunned: (_f, p) => { p.push({ kind: 'target.has', condition: 'stunned' }); },
  immobilized: (_f, p) => { p.push({ kind: 'target.has', condition: 'immobilized' }); },
  slowed: (_f, p) => { p.push({ kind: 'target.has', condition: 'slowed' }); },
  restrained: (_f, p) => { p.push({ kind: 'target.has', condition: 'restrained' }); },
  weakened: (_f, p) => { p.push({ kind: 'target.has', condition: 'weakened' }); },
  blinded: (_f, p) => { p.push({ kind: 'target.has', condition: 'blinded' }); },
  dominated: (_f, p) => { p.push({ kind: 'target.has', condition: 'dominated' }); },
  grabbed: (_f, p) => { p.push({ kind: 'target.has', condition: 'grabbed' }); },
  helpless: (_f, p) => { p.push({ kind: 'target.isHelpless' }); },
  // 0.8.351 (O-FLIGHT-B — Skyrender Weapon: "When you hit a flying target with this weapon", "when you hit an airborne
  // target using this weapon"): the creature hit is up in the air (or moving by flight) as the hit lands.
  flying: (_f, p) => { p.push({ kind: 'target.flying' }); },
  airborne: (_f, p) => { p.push({ kind: 'target.flying' }); },
};

/**
 * Coverage batch 3 (the known gap of the 0.8.318 monster-heads round): the creature the user's own attack lands on, as
 * the head prints it — "a BLOODIED enemy", "an ADJACENT enemy", "an enemy ADJACENT TO YOU", "a target WITHIN 10 SQUARES
 * OF YOU", "a target CURRENTLY MARKED BY YOU", "an UNDEAD creature", "a DEVIL", "a DRAGON OR AN ELEMENTAL", "a NONMINION
 * enemy", "a creature THAT HAS NOT YET ACTED", "a creature THAT HAS THE DEMON KEYWORD", "your quarry", "an enemy granting
 * combat advantage to you". A head that named no power read none of these (0.8.318 read them only after a power
 * filter), so "when you hit an adjacent enemy with a melee attack" answered every melee hit. Each word lands on a filter
 * the engine checks — the position and mark filters, `requiresCA`, `designated`, or `otherIs` (a predicate about the
 * creature hit); a word left over refuses the phrase (null: the head is not automated). "It" / "the target" is the use's
 * target only on a power's own line (`powerTarget`: `onlyOther`), and the creature the subject named when there is one.
 */
function ownVictim(phrase: string, opts: { powerTarget?: boolean; antecedent?: Filter | null }): Filter | null {
  let p = ` ${phrase.toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  if (!p.trim()) return {};
  if (/^ (?:one or more|at least one) (?:targets?|enem(?:y|ies)|creatures?|foes?) $/.test(p)) return {};
  if (/^ (?:it|them|him or her|the target|that target|that enemy|that creature|this target|the same target|your target) $/.test(p)) {
    if (opts.antecedent) return { ...opts.antecedent };
    return opts.powerTarget ? { onlyOther: 'target' } : null;
  }
  const f: Filter = {};
  const preds: Predicate[] = [];
  const types: string[] = [];
  const d = designationIn(p);
  if (d) {
    f.designated = d;
    p = p.replace(/\b(?:under|affected by|subject to) (?:your|the) (?:warlock's |hunter's )?(?:quarry|oath of enmity|curse|shroud)\b|\b(?:the )?target of your oath of enmity\b|\byour oath of enmity target\b|\byour quarry\b|\bquarry target\b|\bcursed by you\b|\byou have cursed\b|\byour cursed enemy\b|\bcursed enemy\b|\boath of enmity\b|\bshrouds? on it\b|\byour shrouds?\b|\bdesignated (?:with|as|by|using) your (?:hunter's )?quarry(?: class feature)?\b/g, ' ')
      .replace(/ (?:that|who) (?:is|are)(?= +$)/, ' ');
  }
  const cut = (re: RegExp, on: (m: RegExpExecArray) => boolean): void => {
    const m = re.exec(p);
    if (m && on(m)) p = `${p.slice(0, m.index)} ${p.slice(m.index + m[0].length)}`;
  };
  cut(/ adjacent to your (?:spirit |beast |animal )?companion /, () => { f.adjacentToCompanion = true; return true; });
  cut(/ (?:that is |who is )?granting combat advantage to you /, () => { f.requiresCA = true; return true; });
  cut(/ (?:that|whom) you (?:had|have) combat advantage against /, () => { f.requiresCA = true; return true; });
  cut(/ (?:that is |who is )?granting you combat advantage /, () => { f.requiresCA = true; return true; });
  cut(/ (?:that|who) (?:has|have) not (?:yet )?acted(?: yet)?(?: (?:in|during) (?:this|the|an) encounter)? /, () => { preds.push({ kind: 'target.hasNotActed' }); return true; });
  cut(/ (?:that|who) (?:isn't|is not) bloodied /, () => { preds.push({ kind: 'not', p: { kind: 'target.isBloodied' } }); return true; });
  // Update 2 (Track G, G-h — Stout-Handed Staff: "an enemy that is larger than you"): the victim's size beside the user's.
  cut(/ (?:that is |who is )?(?:of a size category |one or more size categories |at least one size category |a size category )?larger than you /, () => { preds.push({ kind: 'target.sizeRelative', is: 'larger' }); return true; });
  cut(/ (?:that is |who is )?(?:of a size category )?smaller than you /, () => { preds.push({ kind: 'target.sizeRelative', is: 'smaller' }); return true; });
  // 0.8.330 (Challenge-Seeking Weapon, two Artificer seatings — "when you hit enemies that are at maximum hit points with
  // this weapon"; also "a creature that has full hit points"): the creature hit was at full hit points, judged as it stood
  // before the hit's damage (`otherHpBefore` on the reaction pass; the extra-damage pass runs before the damage lands).
  cut(/ (?:(?:that|who) (?:is|are|was|were) )?at (?:its |their )?(?:full|maximum) hit points | (?:that|who) (?:has|have) (?:its |their )?(?:maximum|full) hit points /, () => { preds.push({ kind: 'target.atFullHp' }); return true; });
  cut(new RegExp(` (?:that|which) (?:has|have) the (${VICTIM_TYPE_ALT}) keyword `), m => { types.push(m[1].replace(/s$/, '')); return true; });
  cut(new RegExp(` with the (${VICTIM_TYPE_ALT}) origin `), m => { types.push(m[1].replace(/s$/, '')); return true; });
  cut(/ (?:that is |who is )?(?:currently |already )?marked by you /, () => { f.onlyIfMarkedByMe = true; return true; });
  cut(/ (?:that |whom )?you (?:have )?marked /, () => { f.onlyIfMarkedByMe = true; return true; });
  cut(/ adjacent to you /, () => { f.adjacent = true; return true; });
  cut(/ within (\d+) squares?(?: of you)? /, m => { f.range = parseInt(m[1], 10); return true; });
  // What is left: an article, adjectives, creature types (a list joined by "or"), and the noun — every word read.
  const m = new RegExp(String.raw`^ (?:(?:an?|any|one|the|a single|each|every) )?((?:(?:${Object.keys(VICTIM_ADJ).join('|')}) )*)((?:${VICTIM_TYPE_ALT})(?: (?:or|and) (?:an? )?(?:${VICTIM_TYPE_ALT}))*)? ?(enem(?:y|ies)|creatures?|targets?|foes?|opponents?)? ?$`).exec(p.replace(/\s+/g, ' '));
  // A designation (or another creature-naming qualifier) may be the whole phrase: "your quarry", "your oath of enmity
  // target" — nothing is left but the article.
  if (!m || (!m[2] && !m[3])) return (d || f.onlyIfMarkedByMe) && /^ (?:(?:an?|any|one|the|that) )?$/.test(p.replace(/\s+/g, ' ')) ? f : null;
  for (const w of m[1].trim().split(' ').filter(Boolean)) VICTIM_ADJ[w](f, preds);
  if (m[2]) for (const t of m[2].split(/ (?:or|and) (?:an? )?/)) types.push(t.trim().replace(/s$/, ''));
  if (types.length) preds.push({ kind: 'target.creatureType', any: [...new Set(types)] });
  if (preds.length) f.otherIs = preds.length === 1 ? preds[0] : { kind: 'and', all: preds };
  return f;
}

/** The item a power is printed on, named as what the attack is made with ("using this holy symbol", "with the weapon",
 *  "delivered by this symbol"): the seat wields it (S8b). A weapon of it makes the attack a weapon attack. */
const OWN_ITEM_NOUN = /^(?:with|using|through|via|made with|delivered (?:by|through|with)|channeled through) (?:this|the) ([a-z' -]{2,40}?)$/;
/** The weapon groups a head names ("using an axe", "with a heavy blade") — `WeaponInfo.groups` spellings. */
const WEAPON_GROUP_ALT = String.raw`heavy blade|light blade|axe|bow|crossbow|flail|hammer|mace|pick|polearm|sling|spear|staff|whip|club`;
/** Update 2 (Track G, G-d): the base weapons a head can name ("with a scimitar"), longest first. */
const NAMED_WEAPON_ALT = [...NAMED_WEAPONS].sort((a, b) => b.length - a.length).map(n => n.replace(/[-']/g, m => '\\' + m)).join('|');
const IMPLEMENT_NOUNS = /^(?:implement|item|armor|shield|orb|staff|wand|rod|totem|tome|holy symbol|symbol|ki focus|focus)$/;

/**
 * Coverage batch 3: what the user's own attack is made WITH, as the head prints it — "with a melee attack", "with a melee
 * weapon attack", "with a ranged basic attack", "with a thunder attack or a lightning attack", "with a lightning or thunder
 * attack", "with an at-will attack", "with an arcane power", "in melee", "using this ammunition". Every word lands on a
 * filter (the attack kind, `weaponOnly`, `basic`, `usage`, `keyword` / `keywordAll` from the power's facts, the power
 * grammar's own filters for a "… power"), or the phrase is refused (null). "A basic attack" of either kind, "a charge
 * attack", "an opportunity attack" name what no filter on the hit checks: refused.
 */
function userInstrument(phrase: string, f: Filter): boolean {
  let p = phrase.trim().replace(/\s+/g, ' ');
  // 0.8.354 (riuKjlpJEecMynGdq2rK — Resplendent Gloves: "When you hit an enemy with an attack power THAT TARGETS
  // WILL, the attack deals 2 extra damage"): the defense the user's own attack targets, said after the attack — the hit
  // carries it (`vs`), as an enemy's attack on the user already reads it (`enemyInstrument`). Unread, the whole head was
  // "not understood" and the gloves' extra damage never landed.
  {
    const DEF: Record<string, DefenseKey> = { ac: 'ac', 'armor class': 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };
    const vs = /\s+(?:that targets?|targeting|against) (?:the target's |its |an enemy's |the )?((?:ac|armor class|fortitude|reflex|will)(?:(?:,? or|,? and|,) (?:ac|armor class|fortitude|reflex|will))*)(?: defenses?)?$/.exec(p);
    if (vs && /^(?:with|using) /.test(p)) {
      f.vs = [...new Set((vs[1].match(/armor class|ac|fortitude|reflex|will/g) ?? []).map(d => DEF[d]))];
      p = p.slice(0, vs.index);
    }
  }
  const item = OWN_ITEM_NOUN.exec(p);
  if (item) {
    const noun = item[1].trim();
    if (IMPLEMENT_NOUNS.test(noun)) return true;
    // 0.8.330 (lane pn-wrong-auto-3): "with this weapon" is the item's own weapon, not any weapon (`OWN_ITEM_WEAPON`).
    // Ammunition is fired from whatever launcher is in hand: a weapon attack, as before.
    if (ITEM_WEAPON_NOUN.test(` ${noun}`)) { f.weaponOnly = true; f.weaponName = [OWN_ITEM_WEAPON]; return true; }
    if (/^(?:ammunition|arrows?|bolts?|bullets?)$/.test(noun)) { f.weaponOnly = true; return true; }
    // Not the item: "with the cleave power" is a power's name (below).
  }
  if (/^in melee$/.test(p)) { f.attackKind = ['melee']; return true; }
  // "using a weapon", "using a melee weapon" (Cleaving Assault's "with a melee basic attack using a weapon").
  const uw = /^using an? (?:(melee|ranged) )?weapon$/.exec(p);
  if (uw) { f.weaponOnly = true; if (uw[1] && !f.attackKind && !f.basic) f.attackKind = [uw[1] as AttackKind]; return true; }
  // "using a one-handed weapon while your other hand holds no weapon or shield" (Dancing Fire, Frost Bite and their
  // family): the wield the engine names `self.wielding` handFree, judged for the user at the hit (`ownerIs`).
  if (/^using a one-handed (?:melee )?weapon while your other hand (?:holds|is holding) no (?:other )?weapon or shield$/.test(p)) {
    f.weaponOnly = true;
    f.ownerIs = { kind: 'self.wielding', what: 'handFree' };
    return true;
  }
  // The user's own state at the attack: "while using a shield", "while you are raging", "while you are in beast form",
  // "(using a one-handed weapon) while your other hand holds no weapon or shield".
  if (/^using a one-handed (?:melee )?weapon$/.test(p)) { f.weaponOnly = true; return true; }
  if (/^(?:using|with) a two-handed (?:melee )?weapon$/.test(p)) { f.weaponOnly = true; f.ownerIs = { kind: 'self.wielding', what: 'twoHanded' }; return true; }
  if (/^while your other hand (?:holds|is holding) no (?:other )?weapon or shield$/.test(p)) { f.ownerIs = { kind: 'self.wielding', what: 'handFree' }; return true; }
  const st = /^while (?:you are |you're )?(?:(using|wielding) (?:a|this) shield|raging|in beast form)$/.exec(p);
  if (st) {
    f.ownerIs = st[1] ? { kind: 'self.wielding', what: 'shield' } : /raging/.test(p) ? { kind: 'self.stance', form: 'rage' } : { kind: 'self.stance', form: 'form', label: 'beast' };
    return true;
  }
  // A weapon GROUP the attack is made with: "using an axe", "with an axe or a heavy blade", "using a hammer" (the hit
  // carries the wielded weapon's groups).
  const grp = new RegExp(String.raw`^(?:with|using) an? (${WEAPON_GROUP_ALT})((?:,? or an? (?:${WEAPON_GROUP_ALT}))*)$`).exec(p);
  if (grp) {
    f.weaponGroups = [grp[1], ...(grp[2].match(new RegExp(WEAPON_GROUP_ALT, 'g')) ?? [])];
    f.weaponOnly = true;
    return true;
  }
  // Update 2 (Track G, G-a): the group said as the attack's adjective — "with a polearm or spear attack", "with an axe
  // attack" — is the same thing as "with an attack using a polearm or a spear".
  const grpAtk = new RegExp(String.raw`^(?:with|using) an? (${WEAPON_GROUP_ALT})((?:,? or (?:an? )?(?:${WEAPON_GROUP_ALT}))*) attacks?$`).exec(p);
  if (grpAtk) {
    f.weaponGroups = [grpAtk[1], ...(grpAtk[2].match(new RegExp(WEAPON_GROUP_ALT, 'g')) ?? [])];
    f.weaponOnly = true;
    return true;
  }
  // Update 2 (Track G, G-d): a weapon by its own NAME — "with a scimitar" (Scimitar Dance), "using a rapier or a
  // longsword" — the base weapon the swing is made with (`weaponName`; a magic weapon is named by its base item).
  {
    const nw = new RegExp(String.raw`^(?:with|using) an? (${NAMED_WEAPON_ALT})((?:,? or (?:an? )?(?:${NAMED_WEAPON_ALT}))*)(?: attacks?)?$`).exec(p);
    if (nw) {
      f.weaponName = [...(f.weaponName ?? []), nw[1], ...(nw[2].match(new RegExp(NAMED_WEAPON_ALT, 'g')) ?? [])];
      f.weaponOnly = true;
      return true;
    }
  }
  // A power named by its name: "with your templar's fist", "with the cleave power", "with storm hammer", "with your
  // spirit's shield power (Player's Handbook 2, page 121)" — the power grammar's own named reading (`powerName`). A phrase
  // that names an attack or a weapon rather than a power is not a name.
  const named = /^(?:with|using) ((?:your |the )?[a-z][a-z' -]*?(?: \([^()]*\))?)$/.exec(p);
  if (named && !/^(?:an?|any|one) /.test(named[1]) && !/\b(?:attacks?|melee|ranged|close|area|basic|weapon|implement|charge|opportunity|power you|associated|chosen|secondary|primary)\b/.test(named[1].replace(/\bpowers?\b|\([^()]*\)/g, ''))) {
    const pf = powerUseFilterFrom(`uses ${/^(?:your|the) /.test(named[1]) ? '' : 'the '}${named[1]}`);
    if (!pf || !pf.powerName) return false;
    Object.assign(f, pf);
    return true;
  }
  const w = /^(?:with|using) ((?:an?|any|one|your) (.+))$/.exec(p);
  if (!w) return false;
  // Update 2 (Track G, G-c): a list of attacks named by WHOSE they are — "with an assassin attack, an avenger attack, or
  // a covenant agent attack". A class by its word; a paragon path by its name (a path's powers carry the path as their
  // class in the compendium), which reads only beside a class in the same list and never as a word this grammar knows
  // as a kind, a keyword or a use.
  {
    const parts = w[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map(x => /^an? ([a-z][a-z' -]*?) attacks?$/.exec(x.trim())?.[1] ?? null);
    if (parts.length > 1 && parts.every((x): x is string => !!x) && parts.some(x => CLASS_WORDS.has(x))
      && parts.every(x => CLASS_WORDS.has(x) || (/\s/.test(x) && !x.split(/\s+/).some(y => (ATTACK_KINDS as string[]).includes(y) || KEYWORD_WORDS.has(y) || !!USAGE_WORDS[y] || /^(?:basic|weapon|implement|opportunity|charge)$/.test(y))))) {
      f.powerClass = [...(f.powerClass ?? []), ...parts];
      return true;
    }
  }
  // "a beast form melee attack" (Primeval Wolf Attack): the Beast Form keyword, one word here. "An attack that has the
  // cold keyword" / "an attack with the psychic keyword": the keyword said after the noun.
  let obj = w[2].replace(/\bbeast form\b/g, 'beastform');
  const kwAfter = /^(.*\battacks?)\s+(?:that has|with|having) the ((?:[a-z-]+)(?:,? (?:or|and) (?:the )?[a-z-]+)*) keywords?$/.exec(obj);
  if (kwAfter) {
    const words = kwAfter[2].split(/,\s*|\s+(?:or|and)\s+/).map(x => x.replace(/^the\s+/, '').trim()).filter(Boolean);
    if (!words.every(x => KEYWORD_WORDS.has(x))) return false;
    obj = `${words.join(' or ')} ${kwAfter[1]}`;
  }
  // "… power" phrases: the power-use object grammar (usage, class, keywords, kind, a name), whole or not at all.
  if (/\bpowers?\b/.test(obj)) {
    if (/^(?:attack )?powers?$/.test(obj)) return true;
    const pf = powerUseFilterFrom(`uses ${w[1]}`);
    if (!pf) return false;
    Object.assign(f, pf);
    return true;
  }
  // "… attack" phrases, a list of them joined by "or": "a thunder attack or a lightning attack".
  const parts = obj.split(ATTACK_LIST_OR);
  const kinds: AttackKind[] = [];
  const keywords: string[] = [];
  let usage: Array<'atWill' | 'encounter' | 'daily'> = [];
  let weapon = false;
  let basic = false;
  let orSeen = parts.length > 1;
  for (const part of parts) {
    const a = /^((?:[a-z-]+(?:,? (?:or|and) (?:an? )?|,? ))*?)(?:attack|attacks)(?: roll)?$/.exec(part.trim());
    if (!a) return false;
    for (const x of a[1].trim().split(/[\s,]+/).filter(Boolean)) {
      if (x === 'or') { orSeen = true; continue; }
      if (x === 'and' || x === 'a' || x === 'an') continue;
      if (x === 'beastform') { keywords.push('beast form'); continue; }
      if ((ATTACK_KINDS as string[]).includes(x)) { if (!kinds.includes(x as AttackKind)) kinds.push(x as AttackKind); continue; }
      if (x === 'weapon') { weapon = true; continue; }
      if (x === 'basic') { basic = true; continue; }
      // Update 2 (Track G, G-a): "with an OPPORTUNITY attack" — the swing is one (`filter.opportunity`; every event of
      // an attack says whether it is).
      if (x === 'opportunity') { f.opportunity = true; continue; }
      if (USAGE_WORDS[x]) { usage = [...usage, USAGE_WORDS[x]]; continue; }
      if (KEYWORD_WORDS.has(x)) { keywords.push(x); continue; }
      // "a paladin attack", "a bard attack that …": the power's class.
      if (CLASS_WORDS.has(x)) { f.powerClass = [...(f.powerClass ?? []), x]; continue; }
      return false;
    }
  }
  if (basic) {
    // "a basic attack" is either kind (`basic: 'any'`); "a melee basic attack" / "a ranged basic attack" names one.
    if (kinds.length > 1 || (kinds.length === 1 && kinds[0] !== 'melee' && kinds[0] !== 'ranged')) return false;
    f.basic = kinds.length ? kinds[0] as 'melee' | 'ranged' : 'any';
  } else if (kinds.length) f.attackKind = kinds;
  if (weapon) f.weaponOnly = true;
  if (usage.length) f.usage = usage;
  if (keywords.length) {
    // Side by side in one attack ("an arcane fire attack") the attack carries all of them; in a list joined by "or"
    // ("a thunder attack or a lightning attack", "a lightning or thunder attack") any one.
    if (keywords.length > 1 && !orSeen) f.keywordAll = keywords; else f.keyword = keywords;
  }
  return true;
}

/** Update 2 (Track G, G-a): the filter names something of the ATTACK (what it is made with, its power, its use). */
function namesAttack(f: Filter): boolean {
  return !!(f.attackKind || f.keyword || f.keywordAll || f.usage || f.basic || f.powerClass || f.powerName || f.powerId || f.powerIds
    || f.weaponOnly || f.weaponGroups || f.weaponName || f.implementType || f.opportunity || f.requiresCA);
}

/** 0.8.365 (lane F): "against Will", "against AC or Reflex", "against the target's Fortitude defense" — said after an attack. */
const DEFENSE_PHRASE = /^(?:against|that targets?|targeting) (?:your |the |its |a |the target's |an enemy's )?((?:ac|armor class|fortitude|reflex|will)(?:(?:,? or|,? and|,) (?:your |the )?(?:ac|armor class|fortitude|reflex|will))*)(?: defenses?)?(?=\s|$)/;
const DEFENSE_KEY: Record<string, DefenseKey> = { ac: 'ac', 'armor class': 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };
function defensesIn(list: string): DefenseKey[] {
  return [...new Set((list.toLowerCase().match(/armor class|ac|fortitude|reflex|will/g) ?? []).map(d => DEFENSE_KEY[d]))];
}
/**
 * 0.8.365 (lane F — Terrifying Insight: "When you make an attack roll against Will, you can roll twice and use the higher
 * result. If you do so and the attack misses, you are dazed …"): the defenses a sentence's head names for the attack it is
 * about ("an attack (roll) against Will", "attacks that target Fortitude or Reflex"), read up to the head's comma. The
 * sentence after it that says "the attack" is about that attack, so its trigger carries the defense. Null when none is named.
 */
export function attackDefensesInHead(sentence: string | null | undefined): DefenseKey[] | null {
  const head = String(sentence ?? '').toLowerCase().replace(/\s+/g, ' ').split(',')[0];
  const m = /\battack(?: rolls?|s)?\s+((?:against|that targets?|targeting)\s.*)$/.exec(head);
  if (!m) return null;
  const d = DEFENSE_PHRASE.exec(m[1]);
  return d ? defensesIn(d[1]) : null;
}

/**
 * Coverage batch 3: the rest of a head about the user's own attack, after its verb — the victim, then what the attack is
 * made with, then "and deal damage to it" / "in melee". Returns the filter, or null when a word is left that no filter
 * checks (the head is not automated rather than wider than the card).
 */
function ownAttackRest(rest: string, opts: { powerTarget?: boolean; antecedent?: Filter | null; miss?: boolean; noAttackFacts?: boolean }): Filter | null {
  let r = rest.toLowerCase().replace(/[.;:]+$/, '').replace(/\s+/g, ' ').trim()
    // SC2 (Predator's Hide): "a target you have designated with your Hunter's Quarry class feature" is the quarry.
    .replace(/\b(?:that )?you have designated (?:with|as|by|using) your (?:hunter's )?quarry(?: class feature)?/, 'your quarry')
    .replace(/\bthe target of your hunter's quarry\b/, 'your quarry');
  const f: Filter = {};
  // "You hit AND DEAL DAMAGE TO a creature with an at-will melee weapon attack" (Poetic Flourish): the damage first.
  const dealtFirst = /^and deals? damage to\s+/.exec(r);
  if (dealtFirst) { f.dealtDamage = true; r = r.slice(dealtFirst[0].length); }
  const JOIN = String.raw`(?:with\b(?! the [a-z]+ origin\b)|using\b|in melee\b|through\b|via\b|made with\b|delivered\b|channeled through\b|and deals?\b|and damage\b|while\b)`;
  const vm = new RegExp(String.raw`^(.*?)(?=\s*\b${JOIN}|$)`).exec(r)!;
  const victim = ownVictim(vm[1], opts);
  if (!victim) return null;
  Object.assign(f, victim);
  r = r.slice(vm[0].length).trim();
  for (let guard = 0; r && guard < 6; guard++) {
    // 0.8.351 (O-LEADERS, Bold Company): "Whenever you hit an enemy AND DEAL DAMAGE" — the clause can end on "damage".
    const dealt = /^and (?:deals?|damage) (?:damage\b ?)?(?:to )?(?:it|them|the target|that enemy|the creature)?(?=\s|$)/.exec(r);
    if (dealt && /\bdamage\b/.test(dealt[0])) { f.dealtDamage = true; r = r.slice(dealt[0].length).trim(); continue; }
    // "… with a weapon attack AND THAT ENEMY IS GRANTING COMBAT ADVANTAGE TO YOU" (Skulker's Venom).
    const ca = /^and (?:that enemy|the enemy|the target|it) (?:is|was) granting combat advantage to you\b/.exec(r);
    if (ca) { f.requiresCA = true; r = r.slice(ca[0].length).trim(); continue; }
    // Update 2 (Track G, G-a): "… WHILE YOU ARE USING A SHIELD" said last, whole (the split below would cut it at
    // "using"): the user's own state at the attack.
    const wh = /^while (?:you are |you're )?(?:(?:using|wielding) (?:a|this) shield|raging|in beast form)(?=\s|$)/.exec(r);
    if (wh) {
      if (!userInstrument(wh[0], f)) return null;
      r = r.slice(wh[0].length).trim();
      continue;
    }
    // "… DURING HIS OR HER TURN" (Sigil of Enmity: "when any of your allies hits the target with a melee attack during his or
    // her turn") — the acting creature's own turn (`subjectTurn`).
    const st = /^(?:during|on) (?:his or her|their|its) (?:own )?turn\b/.exec(r);
    if (st) { f.subjectTurn = true; r = r.slice(st[0].length).trim(); continue; }
    // 0.8.365 (lane F): "When you miss with an attack AGAINST WILL", "… against Fortitude or Reflex": the defense the attack
    // targets (`filter.vs`, which the hit and miss events carry). Before, the head was refused (or, said after "if you do so
    // and the attack misses", read with no filter, so the effect rode every miss).
    const dv = DEFENSE_PHRASE.exec(r);
    if (dv) { f.vs = defensesIn(dv[1]); r = r.slice(dv[0].length).trim(); continue; }
    // "When you miss with an avenger power AGAINST YOUR OATH OF ENMITY TARGET" (Vengeance Recalled): the victim, said last.
    const ag = /^against (.+?)(?=\s+(?:with|using|while)\b|$)/.exec(r);
    if (ag) {
      const v = ownVictim(ag[1], opts);
      if (!v) return null;
      Object.assign(f, v);
      r = r.slice(ag[0].length).trim();
      continue;
    }
    // Update 2 (Track G, G-d): a second "with <a weapon>" after the attack is its own clause — "with a melee attack WITH A
    // HAMMER OR A MACE" (Hammer Rhythm), "with a melee attack WITH A SCIMITAR" (Scimitar Dance).
    const seg = new RegExp(String.raw`^(${JOIN}.*?)(?=\s+(?:using|through|via|delivered|channeled through|made with|and deals?|and damage|in melee|while|against|(?:during|on) (?:his or her|their|its) (?:own )?turn|and (?:that enemy|the enemy|the target|it) (?:is|was)|with an? (?:${WEAPON_GROUP_ALT}|${NAMED_WEAPON_ALT})(?: or | and |,|$))\b|\s+with an? (?:${WEAPON_GROUP_ALT}|${NAMED_WEAPON_ALT})$|$)`).exec(r);
    if (!seg || !userInstrument(seg[1], f)) return null;
    r = r.slice(seg[0].length).trim();
  }
  if (r) return null;
  // A miss carries no combat-advantage fact or dealt damage; a kill or a bloodying carries no fact of the attack at all.
  if (opts.miss && (f.requiresCA || f.dealtDamage)) return null;
  if (opts.noAttackFacts && (f.requiresCA || f.dealtDamage || f.attackKind || f.keyword || f.keywordAll || f.usage || f.basic
    || f.powerClass || f.powerName || f.weaponOnly || f.weaponGroups)) return null;
  return f;
}

/** 0.8.318 (round 4): a weapon an item's power calls itself by — "when you hit an enemy with the Axe", "… with the
 *  Broken Blade", "… with the weapon". */
const ITEM_WEAPON_NOUN = /(?:^|\s)(?:weapon|axe|blade|sword|spear|hammer|mace|flail|pick|glaive|halberd|scythe|sickle|trident|whip|club|javelin|sling|bow|crossbow|dagger|rapier|scimitar|lance|maul|greatsword|greataxe|longsword|shortsword|longbow|shortbow|katana|falchion|khopesh|kukri|morningstar|warhammer|handaxe|quarterstaff)$/;

const CONDITION_WORDS_RE = /\b(knocked prone|prone|dazed|stunned|slowed|immobilized|restrained|weakened|blinded|deafened|dominated|grabbed|petrified|unconscious|dying)\b/g;
const CONDITION_OF: Record<string, ConditionKind> = {
  'knocked prone': 'prone', prone: 'prone', dazed: 'dazed', stunned: 'stunned', slowed: 'slowed', immobilized: 'immobilized',
  restrained: 'restrained', weakened: 'weakened', blinded: 'blinded', deafened: 'deafened', dominated: 'dominated', grabbed: 'grabbed',
  petrified: 'petrified', unconscious: 'unconscious', dying: 'dying',
};
function conditionsIn(s: string): ConditionKind[] {
  const out: ConditionKind[] = [];
  for (const m of s.matchAll(CONDITION_WORDS_RE)) { const k = CONDITION_OF[m[1]]; if (k && !out.includes(k)) out.push(k); }
  return out;
}

/** Damage-type words in a trigger head ("you take acid, cold, fire, lightning, or thunder damage"). */
function damageTypesInHead(s: string): string[] {
  const out: string[] = [];
  for (const w of s.match(/[a-z]+/g) ?? []) if (DAMAGE_TYPES.has(w) && !out.includes(w)) out.push(w);
  return out;
}

const USAGE_WORDS: Record<string, 'atWill' | 'encounter' | 'daily'> = { 'at-will': 'atWill', 'at will': 'atWill', encounter: 'encounter', daily: 'daily' };
/** The class labels a power's `className` can carry (lowercase), for "when you use a warlock power". */
const CLASS_WORDS = new Set(['ardent', 'artificer', 'assassin', 'avenger', 'barbarian', 'bard', 'battlemind', 'cleric', 'druid', 'fighter', 'invoker',
  'monk', 'paladin', 'psion', 'ranger', 'rogue', 'runepriest', 'seeker', 'shaman', 'sorcerer', 'swordmage', 'warden', 'warlock', 'warlord', 'wizard',
  'knight', 'slayer', 'binder', 'hexblade', 'mage', 'bladesinger', 'scout', 'hunter', 'thief', 'cavalier', 'blackguard', 'warpriest', 'sentinel',
  'berserker', 'skald', 'protector', 'witch', "sha'ir", 'elementalist', 'vampire', 'executioner']);
/** The power keywords the compendium prints (lowercase); an unknown word fails the filter loud rather than
 *  compiling a keyword nothing carries. */
const KEYWORD_WORDS = new Set(['arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'elemental', 'ki', 'weapon', 'implement',
  'fire', 'cold', 'lightning', 'thunder', 'acid', 'necrotic', 'radiant', 'psychic', 'force', 'poison', 'fear', 'charm', 'illusion', 'healing',
  'teleportation', 'polymorph', 'conjuration', 'zone', 'summoning', 'stance', 'rattling', 'invigorating', 'sleep', 'augmentable', 'aura',
  'beast', 'spirit', 'rage', 'reliable', 'runic', 'enchantment', 'evocation', 'nethermancy', 'necromancy', 'transmutation', 'gaze', 'telepathy', 'disease', 'varies']);

/**
 * "when you use X" → the filter that names X. Returns null for a power the
 * grammar cannot pick out (a power "associated with this feat", a racial
 * power named only by its race, an engine action like the aid another
 * action, an unknown keyword), so the caller fails loud.
 */
export function powerUseFilterFrom(text: string): NonNullable<TriggerDef['filter']> | null {
  const s = text.toLowerCase().replace(/\byou'?re\b/g, 'you are').replace(/\s+/g, ' ').trim();
  const m = /\b(?:uses?|used|cast(?:s)?|invokes?)\s+(.+)$/.exec(s);
  if (!m) return null;
  const obj = m[1].trim()
    // 0.8.318 (round 4): a book reference is not part of the name — "your spirit's shield power (Player's Handbook 2,
    // page 121)" (Totem of the Awakened Bear) named no power the bar has.
    .replace(/\s*\([^()]*\b(?:handbook|page|p\.)\s*[^()]*\)/g, '')
    .replace(/\b(?:on|against) (?:an? |the |one |your )?(?:ally|enemy|creature|target|allies|enemies)\b.*$/, '')
    .replace(/\bwhile (?:you are )?(?:raging|bloodied|in [a-z ]+form)\b.*$/, '')
    .replace(/\bto (?:slide|push|pull|move|teleport|attack|hit|make|shift|successfully grab|grab|heal)\b.*$/, '')
    .replace(/\b(?:in this way|this encounter|during this encounter|during your turn|on your turn)\b/g, '')
    .replace(/[.,;:]+$/, '').replace(/\s+/g, ' ').trim();
  if (!obj) return null;
  // 0.8.318 (round 4): "your wild shape power to assume your beast form" (Dire Totem) — which way the shape went is
  // not on the event: not automated rather than every use of the power. "… uses OR is the target of a healing power"
  // (Durud Healer): two events in one head — it had named a power "or is the target of a healing".
  if (/\bto assume\b/.test(obj) || /^or\b/.test(obj)) return null;
  // Engine actions and a feat's own power list are not powers the bar knows.
  if (/^(?:the |your |a |an )?(?:aid another|bull rush|grab|total defense|second wind|escape|charge|run|walk|stand up|ready|delay)(?: action)?$/.test(obj)) return null;
  if (/\bassociated with this feat\b|^(?:this|that|the) power$|\bthe power\b$/.test(obj)) return null;
  const f: NonNullable<TriggerDef['filter']> = {};
  // The qualifier a power phrase carries AFTER its noun. w2: each is now stripped from the head and folded into the
  // filter instead of returning on the spot, so the words before it — the usage, the class, the attack kind — are
  // still read ("an arcane encounter power with the fire keyword" is both, not the keyword alone).
  let head = obj;
  // "a power that has the fire keyword", "an attack power with the acid keyword", "…the force or the radiant
  // keyword" (w2: the article repeated in the alternation used to stop the list at the first word).
  const kw = /\s*\b(?:that has|with|having|that have) the ((?:the )?[a-z-]+(?:, (?:the )?[a-z-]+)*(?:,? or (?:the )?[a-z-]+)?) keywords?\b/.exec(head);
  let clauseKeyword: string[] | null = null;
  if (kw) {
    const words = kw[1].split(/,\s*|\s*\bor\b\s*/).map(x => x.replace(/^the\s+/, '').trim()).filter(Boolean);
    if (!words.every(w => KEYWORD_WORDS.has(w))) return null;
    clauseKeyword = words;
    f.keyword = words;
    head = `${head.slice(0, kw.index)} ${head.slice(kw.index + kw[0].length)}`.replace(/\s+/g, ' ').trim();
  }
  // "an arcane power that is an area or a close attack" (Antagonistic Transposition), "a psionic attack power that
  // is an area burst" (Dreaming Manifestation), "any invoker power that is a close attack" (Ruining Prayer) — the
  // shape the power must have; `usedPower` carries the attack kind on the event.
  const shape = /\s*\bthat is (?:an?|the) ((?:melee|ranged|close|area)(?:\s+(?:burst|blast|wall))?(?:,?\s*(?:or|and)\s*(?:an?\s+)?(?:melee|ranged|close|area)(?:\s+(?:burst|blast|wall))?)*)(?:\s+attacks?)?\b/.exec(head);
  if (shape) {
    const words: string[] = shape[1].match(/[a-z]+/g) ?? [];
    const found = ATTACK_KINDS.filter(k => words.includes(k));
    if (!found.length) return null;
    f.attackKind = found;
    head = `${head.slice(0, shape.index)} ${head.slice(shape.index + shape[0].length)}`.replace(/\s+/g, ' ').trim();
  }
  // The qualifier stood alone ("a power that has the fire keyword" leaves "a power"): the filter is what it named.
  if (!head || /^(?:a|an|any|one|the)\s+(?:attack\s+|utility\s+)?powers?$/.test(head)) return Object.keys(f).length ? f : null;
  // A generic power: "an at-will attack power", "a close or area power", "a warlock power", "a teleportation power".
  if (/^(?:a|an|any|one)\b/.test(head)) {
    const g = /^(?:a|an|any|one)\s+((?:[a-z-']+ ){0,5}?)(?:(?:attack|utility) )?(?:power|powers|racial power|class feature)$/.exec(head);
    if (!g) return null;
    for (const w of g[1].trim().split(/\s+/).filter(Boolean)) {
      if (USAGE_WORDS[w]) { f.usage = [...(f.usage ?? []), USAGE_WORDS[w]]; continue; }
      // w2: the article repeated inside the alternation — "an encounter or A daily attack power" (Radiant Blessing) —
      // is a joiner word, not a word the filter has to read.
      if (w === 'attack' || w === 'utility' || w === 'or' || w === 'and' || w === 'a' || w === 'an') continue;
      if ((ATTACK_KINDS as string[]).includes(w)) { f.attackKind = [...(f.attackKind ?? []), w as AttackKind]; continue; }
      // "an area burst power", "a close blast power": the shape names the kind.
      if (w === 'burst' && f.attackKind?.includes('area')) continue;
      if (w === 'blast' && f.attackKind?.includes('close')) continue;
      if (w === 'basic') { f.basic = f.attackKind?.[0] === 'ranged' ? 'ranged' : 'melee'; continue; }
      if (w === 'channel') { f.powerName = ['channel divinity']; continue; }
      if (w === 'divinity' && f.powerName) continue;
      if (CLASS_WORDS.has(w)) { f.powerClass = [...(f.powerClass ?? []), w]; continue; }
      // w2: a keyword named BOTH by the head and by a "that has the … keyword" clause is an AND — "a divine encounter
      // power that has the radiant keyword" is divine AND radiant, never every divine power. 0.8.351 (B-RULES2, the
      // Templar's Mastery level-10 domain features): the head's keywords go to `keywordAll` (all of them) and the
      // clause's stay in `keyword` (any of them) — the trigger matcher requires both, so "a divine encounter attack
      // power that has the force or the radiant keyword" is divine AND (force OR radiant). It had failed loud.
      if (KEYWORD_WORDS.has(w)) {
        if (clauseKeyword) { f.keywordAll = [...(f.keywordAll ?? []), w]; continue; }
        f.keyword = [...(f.keyword ?? []), w]; continue;
      }
      return null;
    }
    // 0.8.318 (round 4): keywords side by side name ONE power carrying them all — "an arcane fire power", "a primal
    // implement power", "an arcane necromancy attack power" (`keywordAll`); joined by "or" they are either — "a fire or
    // necrotic power", "a thunder or lightning power" (`keyword`). The list had read every one as "or", so the arcane
    // fire rider answered every arcane power. Both joins in one head is a shape the filters cannot hold: fail loud.
    const toks = g[1].trim().split(/\s+/).filter(Boolean);
    const kwAt = toks.map((w, i) => (KEYWORD_WORDS.has(w) ? i : -1)).filter(i => i >= 0);
    // 0.8.351: head keywords joined by "or" beside a keyword clause ("a fire or cold power that has the …") is an
    // either-or inside an all-of the filters cannot hold: fail loud.
    if (clauseKeyword && kwAt.length > 1 && kwAt.slice(1).some((at, j) => toks.slice(kwAt[j] + 1, at).includes('or'))) return null;
    if (kwAt.length > 1 && f.keyword && !clauseKeyword) {
      const orJoined = kwAt.slice(1).map((at, j) => toks.slice(kwAt[j] + 1, at).includes('or'));
      if (orJoined.every(x => !x)) { f.keywordAll = f.keyword; delete f.keyword; }
      else if (!orJoined.every(x => x)) return null;
    }
    return Object.keys(f).length ? f : null;
  }
  // A named power: "the healing word power", "your dragon breath racial power", "your Warlock's Curse class
  // feature", "majestic word", "longtooth shifting or razorclaw shifting".
  // A wield or a target the sentence attaches to the use ("power strike with a staff") is a scope the filter cannot
  // carry: fail loud rather than fire on every use.
  if (/\bwith (?:a|an|your|the|two) [a-z' -]+$/.test(head)) return null;
  const stripTail = (x: string) => x.replace(/^(?:the |your |his or her |its |their )/, '')
    .replace(/(?:\s+(?:racial|class|utility|attack|at-will|encounter|daily))*\s*(?:power|feature|class feature|racial power)s?$/, '')
    .replace(/[.,;:]+$/, '').trim();
  const name = stripTail(head);
  if (!name || /^(?:this|that|any|next|first)\b/.test(name) || /^(?:a|an|any|this|that|the) power$/.test(name)) return null;
  // "the aegis of assault power or aegis of shielding power", "longtooth shifting or razorclaw shifting" name two powers.
  f.powerName = name.split(/\s+or\s+/).map(x => stripTail(x)).filter(Boolean);
  if (f.powerName.some(n => /^(?:a|an|any|this|that) (?:[a-z]+ )*power$/.test(n) || /\bassociated with\b/.test(n))) return null;
  return f;
}

/**
 * Trigger prose → a `TriggerDef` head. Returns null when the sentence is
 * not one the engine's `TriggerWhen` vocabulary covers — the caller must
 * then fail loud rather than invent a trigger that fires at the wrong
 * moment.
 *
 * Convention (engine-fixed): for `hit`/`missed`/`crit`/`afterAttack` the
 * OWNER is the attacker by default; "an enemy hits you" flips that with
 * `who: 'enemy'`. S2b adds the feature vocabulary (action points, power
 * use, second wind, saves, conditions, forced movement, charges, the
 * owner's own moves, ally hits and misses, kills and bloodying) with the
 * subject named ("an ally within 5 squares of you …").
 */
export function parseTriggerText(text: string | null | undefined, actorName?: string,
  /** 0.8.318 (review of 0.8.317 round 2): the owner's own name for the qualifiers of ANOTHER creature's subject phrase
   *  only ("an enemy within 5 squares of THE ZEALOT", "adjacent to THE SKULKER" — `subjectFilter`). A monster's power
   *  heads pass it here rather than as `actorName`, whose wider reading (the owner as the attacker of a "hits" head)
   *  its active and passive spellings do not follow. */
  ownerName?: string,
  /** Coverage batch 3: the head is on a power's own line, where "the target" / "it" is the use's target (`onlyOther`). */
  opts: { powerTarget?: boolean } = {}): ParsedTrigger | null {
  // 0.8.317 (E1, Compelling Blade): "the first time an enemy enters a square adjacent to you ON ITS TURN" — the
  // SUBJECT's own turn is a filter on the event (`subjectTurn`), the counterpart of "during your turn" below. The
  // phrase was read past, so the rider also answered a creature moved beside the owner on somebody else's turn.
  const raw0 = (text ?? '').trim();
  // 0.8.358 (Track G, G-j): what occasioned the owner's own attack ("because of Combat Challenge"), and the owner
  // granting an ally an attack (readers/attackOccasion-1111.ts).
  { const h = attackOccasionHead(raw0, (t2) => parseTriggerText(t2, actorName, ownerName, opts)); if (h !== undefined) return h; }
  // 0.8.359: "whenever you use a hammer to make a melee basic attack / to hit an enemy with a melee attack …" (useWeapon-1112).
  { const h = useWeaponHead(raw0, (t2) => parseTriggerText(t2, actorName, ownerName, opts)); if (h !== undefined) return h; }
  // 0.8.359: "…and have combat advantage against the target"; "a power that has the Rattling keyword" (keywordFamily-1112).
  { const h = keywordFamilyHead(raw0, (t2) => parseTriggerText(t2, actorName, ownerName, opts)); if (h !== undefined) return h; }
  // 0.8.353 (O-MOVE-HEADS): the flank, within-N, away and partial heads O-CONJ-C left by hand (readers/moveHeads-1106.ts).
  { const h = moveHeads1106(raw0, ownerName ?? actorName, (t2) => parseTriggerText(t2, actorName, ownerName, opts)); if (h !== undefined) return h; }
  // 0.8.351 (O-CONJ-C): the movement heads O-SIGHT-OA counted unread (readers/moveHeads-1105.ts).
  { const h = moveHeads1105(raw0, ownerName ?? actorName, (t2) => parseTriggerText(t2, actorName, ownerName, opts)); if (h !== undefined) return h; }
  // 0.8.331 (lane items-owed-1003): "… using this rod" / "with this orb" / "through this totem" — the item's own implement.
  const ownImplement = ownImplementHead(raw0, (t) => parseTriggerText(t, actorName, ownerName, opts));
  if (ownImplement !== undefined) return ownImplement;
  // 0.8.351 (O-GRAMMAR-C item 3, Creation Secret: "You use a magic item's daily power"): the owner's own use of a power one
  // of its magic items grants (`PowerDef.fromItem`), with its usage.
  {
    const m = /^(?:when |whenever |after |each time )?you use a magic item's (daily|encounter|at-will)? ?power$/i.exec(raw0.replace(/[.\s]+$/, ''));
    if (m) {
      const usage = m[1] ? ({ daily: 'daily', encounter: 'encounter', 'at-will': 'atWill' } as const)[m[1].toLowerCase() as 'daily' | 'encounter' | 'at-will'] : null;
      return { when: 'usedPower', who: 'self', filter: { itemPower: true, ...(usage ? { usage: [usage] } : {}) } };
    }
  }
  // 0.8.351 (O-LEADERS, Battle Chaplain's Battle Chant): "an ally hits an enemy that is adjacent to you".
  { const h = allyHitsAdjacentEnemyHead(raw0) ?? allyDealsDamageHead(raw0) ?? initiativeNoSurgesHead(raw0); if (h) return h; }
  // 0.8.339 (u2vy6CKj — Unseen Shot: "You miss with a ranged attack WHILE HIDDEN"): the owner's hidden state
  // as the event fires is a filter on it (`whileHidden`), the way "during your turn" is; the phrase had sunk the head.
  // 0.8.340 (Battle Inspiration): "When you heal an ally with your inspiring word" — the healer's own event (`healedAlly`,
  // fired by heal() with the power's name).
  const healAlly = /^(?:when|whenever|each time|any time)\s+you\s+heal\s+an\s+ally\s+(?:with|using)\s+(?:your\s+|an?\s+|the\s+)?(.+?)\s*[.,]?$/i.exec(raw0);
  if (healAlly) return { when: 'healedAlly', who: 'self', filter: { powerName: [healAlly[1].toLowerCase().trim()] } };
  // 0.8.351 (O-GRAMMAR-B item 6 — River of Life Gloves): "You succeed on a Heal check to stabilize a dying creature" — the
  // healer's own event (`stabilizedCreature`, fired when the Stabilize command or First Aid's stabilize succeeds).
  if (/^(?:when|whenever|each time|any time)?\s*you\s+succeed\s+on\s+an?\s+heal\s+check\s+to\s+stabilize\s+(?:a|an|the)\s+(?:dying\s+)?(?:creature|ally)\s*[.,]?$/i.test(raw0)) return { when: 'stabilizedCreature', who: 'self' };
  // 0.8.353 (O-ITEMS2 — Ghost Dance Weapon): "… while you have total concealment" — the owner's state against the attack's
  // target as the event fires (`whileTotallyConcealed`), read the way "while hidden" is.
  const whileTotal = /,?\s+while you have total concealment\s*\.?$/i.exec(raw0);
  if (whileTotal) {
    const inner = parseTriggerText(raw0.slice(0, whileTotal.index).trim(), actorName, ownerName, opts);
    return inner && !inner.notAutomated ? { ...inner, filter: { ...inner.filter, whileTotallyConcealed: true } } : inner;
  }
  const whileHidden = /\s+while (?:you are |it is )?hidden\s*\.?$/i.exec(raw0);
  if (whileHidden) {
    const inner = parseTriggerText(raw0.slice(0, whileHidden.index).trim(), actorName, ownerName, opts);
    return inner && !inner.notAutomated ? { ...inner, filter: { ...inner.filter, whileHidden: true } } : inner;
  }
  const itsTurn = /\b(?:during|on) its (?:own )?turn\b/i;
  if (!itsTurn.test(raw0)) return parseTriggerTextInner(text, actorName, ownerName, opts);
  const parsed = parseTriggerTextInner(raw0.replace(/,?\s*\b(?:during|on) its (?:own )?turn\b,?/gi, ' ').replace(/\s+/g, ' ').trim(), actorName, ownerName, opts);
  if (!parsed || parsed.notAutomated) return parsed;
  // 0.8.318 (monster heads): "the orc hits an enemy ON ITS TURN" — a monster acting on its own turn is `ownTurn`.
  if (ownerName && !actorName && parsed.who === 'self') return { ...parsed, filter: { ...parsed.filter, ownTurn: true } };
  return { ...parsed, filter: { ...parsed.filter, subjectTurn: true } };
}

function parseTriggerTextInner(text: string | null | undefined, actorName?: string, ownerName?: string, opts: { powerTarget?: boolean } = {}): ParsedTrigger | null {
  // Update 2 (Track G, G-g): an enemy's attack on an ally, in spellings the readers below did not take — the reach said
  // before the verb ("an enemy WITHIN YOUR REACH makes a melee attack against your ally": Form of the Oak Sentinel
  // Attack), "makes a melee attack ROLL against an ally" (Punish the Assailant), "makes a close attack THAT INCLUDES AT
  // LEAST ONE ALLY" (Divine Deflection). Each is said again in the spelling the reader takes; nothing is added or dropped.
  {
    const t0 = (text ?? '').trim().replace(/[.\s]+$/, '');
    const rm = /^((?:(?:when(?:ever)?|each time|if)\s+)?an? (?:enemy|foe|creature)) within (?:your )?reach (makes an? (?:[a-z]+ )?attack)(?: roll)? (?:against (?:an|your|one of your) all(?:y|ies)|that includes (?:at least one|an|one or more) all(?:y|ies)(?: as (?:a|its) target)?)$/i.exec(t0);
    if (rm) return parseTriggerTextInner(`${rm[1]} ${rm[2]} against an ally from a square within your reach`, actorName, ownerName, opts);
    const rr = /^((?:(?:when(?:ever)?|each time|if)\s+)?an? (?:enemy|foe|creature)(?: (?:adjacent to you|within \d+ squares? of you))? makes an? (?:[a-z]+ )?attack) roll (against (?:an|your|one of your) all(?:y|ies).*)$/i.exec(t0);
    if (rr) return parseTriggerTextInner(`${rr[1]} ${rr[2]}`, actorName, ownerName, opts);
  }
  // Update 2 (Track G): a Trigger line's closing full stop is punctuation, not a word — "You are subjected to a push, a
  // pull, or a slide from an attack." is the head without it (heads printed with one had been refused by readers that
  // end on their last word).
  const raw = (text ?? '').trim().replace(/[.\s]+$/, '');
  if (!raw) return null;
  // 0.8.318: the name another creature's subject phrase may call the owner by (see `parseTriggerText`).
  const ownName = actorName ?? ownerName;
  // Coverage batch 3: "when you SUCCESSFULLY hit with this weapon" (Savage Weapon) is the hit.
  const full0 = raw.toLowerCase().replace(/\byou'?re\b/g, 'you are').replace(/\s+/g, ' ').replace(/\byou successfully (hit|miss)\b/g, 'you $1')
    // 0.8.348 (D-WEAPONS, Whirling Slayer: "when YOUR ATTACK BLOODIES an enemy"): the owner bloodying, as "you bloody" is.
    // Unread, the head fell to the generic reading and answered an enemy's attack on the owner (`attacked`).
    .replace(/\byour attack bloodies\b/g, 'you bloody');
  // 0.8.318 (round 4): a monster calls itself by name in its own bloodied clause — "when an enemy damages antaegus WHILE
  // ANTAEGUS IS BLOODIED" is "while it is bloodied" (it had read as the monster becoming bloodied).
  const ownWords = ownerName && !actorName ? ownerNameWords(ownerName) : null;
  const full = ownWords
    ? full0.replace(/\bwhile ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,3}?) is bloodied\b/g, (x: string, who: string) => (namesOwner(who, ownWords) ? 'while it is bloodied' : x))
    : full0;
  const whileBloodied = /\bwhile (?:it is |he is |she is |you are )?bloodied\b/.test(full) ? { whileBloodied: true } : {};
  // 0.8.301 (schema 68): "you hit with an attack DURING YOUR TURN", "ON YOUR TURN, you succeed on a Thievery check"
  // — the owner's own turn is a filter on the event, not part of it. The phrase was read past (the flurry fired off
  // an opportunity attack); it is stripped here and folded into every filter the parse returns.
  // 0.8.317 (round 2, review): "ON EACH OF YOUR TURNS" (Defensive Shift: "The first time you shift on each of your
  // turns") is the same qualifier; it had been read past, and the move head then refused the words it could not read.
  const ownTurn = /\b(?:during|on) (?:each of )?your (?:own )?turns?\b/.test(full) ? { ownTurn: true } : {};
  // "…takes damage WHILE IT IS BLOODIED" is a filter, not a `bloodied`
  // trigger — strip the qualifier before matching the event itself.
  const s = full.replace(/\bwhile (?:it is |he is |she is |you are )?bloodied\b/g, ' ')
    .replace(/^(?:during|on) (?:each of )?your (?:own )?turns?,?\s*/, '').replace(/,?\s*\b(?:during|on) (?:each of )?your (?:own )?turns?\b/g, '')
    .replace(/\s+/g, ' ').trim();
  const kinds = attackKindsIn(s);
  const withBloodied = (f: NonNullable<TriggerDef['filter']>): NonNullable<TriggerDef['filter']> => ({ ...f, ...whileBloodied, ...ownTurn });
  const packed = (when: TriggerWhen, who: TriggerDef['who'], f0: NonNullable<TriggerDef['filter']>): ParsedTrigger => {
    const f = { ...f0, ...ownTurn };
    return { when, who, ...(Object.keys(f).length ? { filter: f } : {}) };
  };
  // 0.8.348 (D-REROLL — Demonic Bargain: "You roll damage and dislike the result"; Damage Gambit, Rageblood Armor: "You
  // make a damage roll (and dislike the result)"; Path of Destruction: "You roll damage for a melee attack"): the OWNER's
  // own damage roll is its own hit — the attacker's hit window, where the damage is rolled and shown before it lands
  // (`Effect rerollDamage`). "For a melee attack" scopes the attack kind. Any other qualifier ("for a melee WEAPON
  // attack", "as part of …", "using this orb") or another roller stays unread. "For a melee attack" had read as an enemy
  // attacking the owner in melee (the generic "attack" rule below) — the card answered the wrong event.
  {
    // 0.8.351 (O-REROLL-B): "… for a melee WEAPON attack" (Luckbender Gloves: "Use this power after you make a damage roll
    // for a melee weapon attack") and "… for an ARCANE attack power" (Unleash Devastation) — the weapon and the keyword.
    const dmg = /^(?:(?:when(?:ever)?|each time|after)\s+)?you (?:make a damage roll|roll damage)(?: for an? (melee|ranged|close|area)( weapon)? attack| for an? (arcane|divine|martial|primal|psionic|shadow|fire|cold|lightning|thunder|radiant|necrotic|psychic|acid|force|poison) attack power)?(?: and dislike the result)?\.?$/.exec(s);
    if (dmg) return packed('hit', 'self', { ...(dmg[1] ? { attackKind: [dmg[1] as AttackKind] } : {}), ...(dmg[2] ? { weaponOnly: true } : {}), ...(dmg[3] ? { keyword: [dmg[3]] } : {}) });
    // 0.8.351 (O-REROLL-B — Favored Fortune: "You or an ally within 5 squares of you makes a damage roll"): the owner's own
    // hit or an ally's, in the attacker's hit window (`filter.rollBy`), the ally within range.
    const anyDmg = /^(?:(?:when(?:ever)?|each time|after)\s+)?you or an ally within (\d+) squares of you makes? a damage roll\.?$/.exec(s);
    if (anyDmg) return packed('hit', 'self', { rollBy: 'selfOrAlly', range: parseInt(anyDmg[1], 10) });
  }
  // 0.8.353 (O-REROLL-D): the check heads 0.8.351 left — "a skill in which you're trained", a skill challenge, Hide, an item's
  // "after you roll a … check" — and Imminent Luck's "the reroll is lower than the original roll" (`rerollCheckText.ts`).
  {
    const checkD = readCheckHeadD(s);
    if (checkD) return checkD;
  }
  // 0.8.348 (D-REROLL — Determined Accuracy: "You use elven accuracy to reroll an attack and dislike the new result"): a
  // card that answers ANOTHER card's reroll has no event of its own; it had read as an enemy attacking the owner.
  if (/^you use [a-z' -]+ to reroll\b/.test(s)) return null;
  // 0.8.351 (O-ITEMS — Phrenic Armor, Nimble Shoes, Anchoring Armor, Ghost Dance Weapon, Shadowdance Armor, Nightmare's
  // Keen Senses): item heads respelled, read or refused (readers/triggerHeads-1105).
  {
    const r = respellTriggerHead1105(s);
    if (r === null) return null;
    if (typeof r === 'string') return parseTriggerTextInner(r, actorName, ownerName, opts);
    if (r && 'split' in r) {
      // Two heads of the owner's own (Twinned Spell): both must read whole, or the head is refused.
      const a = parseTriggerTextInner(r.split[0], actorName, ownerName, opts);
      const b = parseTriggerTextInner(r.split[1], actorName, ownerName, opts);
      if (!a || !b || a.notAutomated || b.notAutomated || a.who !== 'self' || b.who !== 'self') return null;
      return { ...a, also: [...(a.also ?? []), { when: b.when, who: b.who, ...(b.filter ? { filter: b.filter } : {}) }, ...(b.also ?? [])] };
    }
    if (r) return packed(r.when, r.who, withBloodied(r.filter ?? {}));
  }
  // 0.8.331 (owed from 0.8.330 — Dire Fate, Soul Feast, Soul Step, Convocation of Shadows, Warding Chaos, Nerull's
  // Binding): "You reduce an enemy to 0 hit points, or an enemy adjacent to you drops to 0 hit points" — two heads, one
  // card: the first is the trigger, the other creature's drop rides `also`. Both must read whole, or the head is refused.
  {
    const two = /^(.+?),?\s+or\s+((?:an?|any|one)\s+(?:enemy|ally|creature)\b.*\b(?:drops?|falls?|is reduced|dies)\b.*)$/.exec(s);
    if (two && /\byou (?:reduce|drop|bring|kill)\b/.test(two[1])) {
      const a = parseTriggerTextInner(two[1], actorName, ownerName, opts);
      const b = parseTriggerTextInner(two[2], actorName, ownerName, opts);
      if (a && b && !a.notAutomated && !b.notAutomated && !a.also && !b.also && !a.allyHalfNote && !b.allyHalfNote && (b.when === 'creatureDrops' || b.when === 'allyDrops' || b.when === 'enemyDrops')) {
        return { ...a, also: [{ when: b.when, ...(b.who ? { who: b.who } : {}), ...(b.filter ? { filter: b.filter } : {}) }] };
      }
    }
  }
  // 0.8.353 (T-MONSTER-TRIG — 9f8eAwcB: Flowing Tendrils "when the fell taint lasher makes an opportunity
  // attack"): a MONSTER's own attack as the head — its power heads (named by `ownerName`) and its trait sentences (named
  // by `actorName`) — read with the monster as the attacker. The catch-all below had read the word "attack" as an enemy
  // attacking the monster (readers/ownActHeads-1106.ts).
  if (ownName && ownName !== 'you') {
    const nameWords = ownerNameWords(ownName);
    const r = monsterOwnActHead1106(s, (x: string) => namesOwner(x, nameWords));
    if (r === null) return null;
    if (r) return packed(r.when, r.who, withBloodied(r.filter));
  }
  // 0.8.318 (monster heads): a monster's triggered power calls itself by its name — see `monsterNamedHead`.
  if (ownerName && !actorName) {
    const named = monsterNamedHead(s, ownerName, withBloodied, packed);
    if (named !== undefined) return named;
  } else if (actorName == null || actorName === 'you') {
    // Coverage batch 3b: another creature's attack on the user, read whole — see `enemyAttackHead`. (A head that calls its
    // owner by a monster's name — "an ally of the zealot" — is the owner-name readers' below.)
    const ea = enemyAttackHead(s, opts, withBloodied, packed);
    if (ea !== undefined) return ea;
  }
  // 0.8.330 (lane pn-wrong-auto-2 — Burden of Leadership: "When an enemy's attack bloodies an ally adjacent to you"): the
  // ALLY is bloodied, by an enemy's attack — `bloodied` with the ally as its subject, the enemy its counterpart. The
  // "attack" word made it `attacked` (any enemy attacking the owner), so the feature answered every swing at the leader.
  // Update 2 (Track G, G-g): the same event with the cause's PLACE or its ATTACK named — "an adjacent enemy bloodies an
  // ally with a melee attack" (Blood Justice), "an attack bloodies an ally within range" (Shadow Legacy). The place is
  // measured to the cause (`rangeTo: 'cause'`); the attack's kind is the bloodying attack's (the event carries its
  // facts since 0.8.357); "within range" is the card's own range, which its use checks.
  {
    const KIND = String.raw`(?:melee|ranged|close|area)`;
    const eb2 = new RegExp(String.raw`^(?:(?:when(?:ever)?|each time|if)\s+)?(?:an (adjacent )?(?:enemy|foe)( adjacent to you)?|(an attack))\s+bloodies\s+(?:an ally|one of your allies|your ally)((?:\s+(?:within \d+ squares? of you|adjacent to you|within range))*)(?:\s+with (an? ${KIND}(?: or (?:an? )?${KIND})* attack|an attack))?$`).exec(s);
    if (eb2 && (eb2[1] || eb2[2] || eb2[3] || eb2[5])) {
      const causeAdjacent = !!(eb2[1] || eb2[2]);
      const allyPos = positionalFilter(eb2[4].replace(/\bwithin range\b/g, ' '));
      // The cause's place and the ally's cannot share one filter.
      if (causeAdjacent && (allyPos.range != null || allyPos.adjacent)) return null;
      const kinds = eb2[5] ? (eb2[5].match(new RegExp(KIND, 'g')) ?? []) as AttackKind[] : [];
      return packed('bloodied', 'ally', withBloodied({
        ...(causeAdjacent ? { adjacent: true, rangeTo: 'cause' as const } : allyPos),
        ...(eb2[3] ? {} : { byEnemy: true }),
        ...(eb2[3] || eb2[5] ? { fromAttack: true } : {}),
        ...(kinds.length ? { attackKind: kinds } : {}),
      }));
    }
  }
  {
    const eb = /^(?:(?:when(?:ever)?|each time|if)\s+)?(an enemy's attack|an enemy attack|an attack by an enemy|an enemy)\s+bloodies\s+(an? (?:ally|creature)\b.*|one of your allies\b.*|your ally\b.*)$/.exec(s);
    if (eb) {
      const sf = subjectFilter(eb[2], ownName);
      return sf ? packed('bloodied', 'ally', withBloodied({ ...sf, byEnemy: true, ...(/attack/.test(eb[1]) ? { fromAttack: true } : {}) })) : null;
    }
  }
  // 0.8.330 (review fix, Dread Smite and Holy Smite: "You target an enemy with an at-will weapon attack power"): the
  // OWNER's own use of a power, aimed at an enemy — the use's beginning (`usedPower`, the power's first target the
  // counterpart), read by the power-use rule below as "you use <the power>". The `attacks` catch-all had read the word
  // "attack" in the power's name as an enemy attacking the paladin, and the smite fired on the enemy's swing.
  {
    const aim = /^((?:when(?:ever)?|if|each time|every time)\s+)?you target (?:an?|one) (?:enemy|foe) with (.+)$/.exec(s.replace(/[.\s]+$/, ''));
    if (aim) {
      // A NAMED power that targets several enemies ("When you target an enemy with maledictor's doom" — Crushing Doom)
      // answers each enemy it targets; the use's event names its first target only, so that head stays reported.
      const read = parseTriggerTextInner(`${aim[1] ?? ''}you use ${aim[2]}`, actorName, ownerName, opts);
      return read && read.when === 'usedPower' && read.who === 'self' && !read.filter?.powerName ? read : null;
    }
  }
  // 0.8.330 (the target-riders lane's find): "has made an opportunity attack against you" is a STATE the creature is in
  // (an attack already made this turn — Dancing Cobra reads it as a predicate), not an event to answer; the generic
  // "attacks" rule below read it as `attacked` and fired on any attack. Not a trigger head.
  if (/\bha(?:s|ve) (?:already )?made an? opportunity attacks?\b/.test(s)) return null;
  // 0.8.330: a MONSTER's head (a trait's, read with the monster's name as the actor; a power's, with its name as the owner)
  // whose victim is a pair with an ALLY half — "an enemy adjacent to Brandel misses him or one of his allies with an
  // attack", "an enemy hits or misses the guardian or one of its allies", "an enemy attacks the guardian or an ally within 2
  // squares of it". No event names both, and the generic rules below kept the monster's half alone (Brandel's adjacency
  // lost too; "hits or misses" became the miss). The head is reported, never answered half. (A hero's own heads keep the
  // user's half by the retaliation reader's documented choice, above.)
  if (actorName !== 'you' && (actorName || ownerName)
    && /\b(?:hits?|miss(?:es)?|attacks?|damages?|targets?)\b[^,]*?\bor (?:one of (?:its|his|her|their|your) allies|an? (?:adjacent )?ally|any of (?:its|his|her|their|your) allies|(?:its|his|her|their) allies)\b/.test(s)) return null;

  // 0.8.318 (tracker Oewa6G0T6FF1iWSvIv3J — Combat Agility): the provocation itself — "An enemy adjacent to
  // you takes an action that provokes an opportunity attack", "An enemy provokes an opportunity attack from you"
  // (Sudden Bite). The head fell to the generic `attacks` catch-all below and compiled to `attacked`, so the card
  // waited for an enemy to attack instead. Only the OWNER's own opportunity attack is this event: one provoked from
  // an ally ("from one of your allies within range" — Opportunistic Enchantment) has none and fails loud.
  // 0.8.351 (O-CONJ-A — Fire Hawk Attack: "The target takes any action that can provoke opportunity attacks"): the
  // provocation of the creature an earlier hit unlocked the card against — from anyone, at the card's own range. The
  // card's trigger alone answers nothing (`onlySubject` is bound only where the granting card names it:
  // engine/provokeFollowUps.ts); the opportunity-attack sites offer it once bound.
  if (/^the target takes (?:any|an) action that (?:can )?provokes? (?:an )?opportunity attacks?\s*\.?$/.test(s)) return packed('enemyProvokes', 'enemy', { onlySubject: 'target' });
  {
    const pv = /\b(?:takes? an action that )?provokes? (?:an )?opportunity attacks?(?: from ([a-z' ]+?))?\s*\.?$/.exec(s);
    if (pv) {
      const from = (pv[1] ?? '').trim();
      if (from && from !== 'you' && !selfSubject(from, actorName ?? '')) return null;
      const subject = s.slice(0, pv.index);
      const side = subjectSide(subject);
      if (side !== 'enemy' && side !== 'any') return null;
      const f = positionalFilter(subject);
      if (adjacentToSelf(subject, actorName)) f.adjacent = true;
      return packed('enemyProvokes', 'enemy', withBloodied(f));
    }
  }

  // 0.8.318 (tracker husVt8HhM8opz9xFBh6W — Clever Control): the owner's use HIT ONLY ONE of its targets —
  // "Whenever you target two or more creatures with a close or area attack power and you hit only one of those
  // creatures" (Clever Control), "When you use a sorcerer at-will attack power and hit only one enemy" (Rising
  // Spellfury). Known once every target has resolved (`hitOnlyOne`, fired once per use); the head had fallen to the
  // plain `hit` rule below and fired on every hit. "two or more" is `minTargets`; the power the head names is read by
  // the power-use object grammar, and one it cannot pick out fails loud.
  {
    const only = /\b(?:and )?(?:you )?hits? only one(?: of (?:those|the|these|its|them|your)(?: (?:creatures|targets|enemies))?| (?:target|creature|enemy|foe))?\b/.exec(s);
    if (only && /^(?:when(?:ever)?|each time|every time|if|after) you\b/.test(s)) {
      const head = s.slice(0, only.index).trim();
      const f: NonNullable<TriggerDef['filter']> = {};
      const many = /\b(?:target|targets|attack|attacks) (two|three|four|2|3|4) or more\b/.exec(head);
      if (many) f.minTargets = ({ two: 2, three: 3, four: 4 } as Record<string, number>)[many[1]] ?? parseInt(many[1], 10);
      const pw = /\b(?:with|use|uses|using) ((?:a|an|any|one|your) (?:[a-z-']+ ){0,5}?(?:(?:attack|utility) )?powers?)\b/.exec(head);
      if (pw && !/^(?:a|an|any|one|your) (?:attack )?powers?$/.test(pw[1])) {
        const pf = powerUseFilterFrom(`uses ${pw[1]}`);
        if (!pf) return null;
        Object.assign(f, pf);
      }
      if (kinds && !f.attackKind) f.attackKind = kinds;
      return packed('hitOnlyOne', 'self', withBloodied(f));
    }
  }

  // ── S2b: the feature vocabulary (Update 1, Phase 2b) ────────────────────
  // Read before the monster rules: each is keyed on a phrase no monster
  // sentence spells the same way, and each names the subject so `who`
  // scopes it ("an ally who can see you spends an action point").
  {
    const subjectOf = (i: number): string => s.slice(0, i);
    // Action points: "when you spend an action point (to take an extra action / to make an attack)".
    const ap = /\b(?:spends?|spent|uses?|used) (?:an|one|an ally's|his or her|its) action point\b|\btakes? an action granted by an action point\b/.exec(s);
    if (ap) {
      const subject = subjectOf(ap.index);
      // 0.8.331 (owed): what the point is spent ON. "to make an attack" / "to use an attack power" answer the USE of the
      // action the point bought (`filter.apSpentOn`); "… and the attack hits" answers that attack's hit (`apAttack`).
      // A purpose tail the grammar cannot carry fails loud: it had fired on every spend, whatever the point bought.
      const purpose = apPurposeOf(s.slice(ap.index + ap[0].length).trim(), subjectSide(subject));
      if (purpose === null) return null;
      // 0.8.331 review (fix-grammar-1003 #8 — Tactical Assault, Inspired Tactics, Tactical Leader, Fey Command): the
      // subject's sight qualifier — "an ally who can see you" (`subjectSeesOwner`), "an ally (that) you can see"
      // (`seesSubject`). It had been read past: the bonus reached an ally the warlord could not see, or who could not see him.
      const sight = /\b(?:that |who )?can see you\b/.test(subject) ? { subjectSeesOwner: true as const }
        : /\b(?:that |whom )?you can see\b/.test(subject) ? { seesSubject: true as const } : {};
      if (purpose) {
        const f = { ...withBloodied(positionalFilter(subject)), ...sight, ...purpose.filter };
        return packed(purpose.when, subjectSide(subject), f);
      }
      return packed('spendActionPoint', subjectSide(subject), { ...withBloodied(positionalFilter(subject)), ...sight });
    }
    // Second wind: "when you use your second wind", "when an ally within 10 squares of you uses second wind".
    const sw = /\b(?:uses?|used) (?:your |his or her |its |their )?second wind\b/.exec(s);
    if (sw) {
      const subject = subjectOf(sw.index);
      return packed('usedSecondWind', subjectSide(subject), withBloodied(positionalFilter(subject)));
    }
    // S8b (heal.special): "when you spend a healing surge", "whenever you spend a healing surge to regain hit points",
    // "whenever an ally within 5 squares of you spends a healing surge" — the surge is spent, by any means.
    const surge = /\b(?:spends?|spent) (?:a|an|one|your|his or her|its|their) healing surge\b/.exec(s);
    if (surge) {
      // A tail that narrows the moment ("while prone", "during a short rest") is not read yet: the head fails loud
      // rather than firing on every surge. "to regain hit points" and "by using a power" say what a surge is.
      // w2: a POSITIONAL tail is one the filter carries — "when an ally spends a healing surge while adjacent to
      // you" (Dauntless Presence) is the ally's surge measured from the owner, not a moment the engine cannot read.
      const tail = s.slice(surge.index + surge[0].length).replace(/^[\s,]+|[\s,.]+$/g, '');
      const posTail = /^while (adjacent to you|within \d+ squares? of you)$/.exec(tail);
      if (tail && !posTail && !/^(?:to regain hit points|and regains? hit points|by using (?:a|an|any) [a-z' ]+)$/.test(tail)) return null;
      const subject = subjectOf(surge.index);
      // 0.8.331 (owed — Chauntea's Comfort, Shared Healing): "When you use a power that allows an ally to spend a healing
      // surge" is the ally's surge spent through the OWNER's heal (`causedByMe`: the heal's source), not every surge.
      const byMyPower = /^(?:when(?:ever)?|each time|if)\s+you use (?:a|an|any|one of your) (?:[a-z]+ )?powers? that (?:allows|lets|enables) (?:an? |one |that |the )?ally to\s*$/.exec(subject);
      if (byMyPower) return packed('spentHealingSurge', 'ally', withBloodied({ causedByMe: true }));
      // 0.8.353 (O-GRAMMAR-E item 8 — Sanctified Touch: "When you ENABLE a creature adjacent to you to spend a healing surge"): the
      // surge the OWNER's effect let that creature spend (`causedByMe`), not every surge an adjacent creature spends.
      const enable = enabledSurgeHead(subject);
      if (enable) return packed('spentHealingSurge', enable.side, { causedByMe: true, ...(enable.adjacent ? { adjacent: true } : {}) });
      return packed('spentHealingSurge', subjectSide(subject), withBloodied(positionalFilter(posTail ? `${subject} ${posTail[1]}` : subject)));
    }
    // Saving throws: "when you succeed on a saving throw", "if you fail a saving throw", "when an enemy fails a
    // saving throw against an effect caused by one of your powers", "when you save against ongoing damage".
    // 0.8.353 (O-GRAMMAR-E item 8 — Sanctified Touch: "When you grant a saving throw to a creature adjacent to you"): a save the
    // owner granted (`grantedSave`, the owner's own `causedByMe`).
    const granted = grantedSaveHead(s);
    if (granted) return packed('grantedSave', granted.side, { causedByMe: true, ...(granted.adjacent ? { adjacent: true } : {}) });
    const saveOk = /\b(?:succeeds?|succeeded) on (?:a|an|any|the|your) (?:death )?saving throw\b|\b(?:if|when|whenever) (?:you|it|he or she) saves?\b|\bsaves? against\b|\bthe saving throw succeeds\b|\bmakes? a successful saving throw\b|\bsuccessfully saves?\b/.exec(s);
    const saveNo = /\bfails? (?:a|an|any|the|your|its|his or her) (?:death )?saving throw\b|\bdo(?:es)? not save\b|\bdon'?t save\b|\bfails? to save\b|\bthe saving throw fails\b|\bfails? the saving throw\b/.exec(s);
    if (saveOk || saveNo) {
      const at = saveNo ?? saveOk!;
      const subject = subjectOf(at.index);
      const f = positionalFilter(subject);
      // 0.8.330 (lane pn-damage-interrupts — the failed-save answers are offered now): "a saving throw OTHER THAN a death
      // saving throw" (Bulwark of Defiance), "… and you are NOT DYING" (Destined for Greatness) exclude the death save;
      // they had read as the death save ONLY (`deathSave: true`, and "dying" as the condition saved against).
      const notDeath = /\bother than (?:a |the )?death saving throws?\b|\b(?:that is|which is) not a death saving throw\b|\band (?:you are|he or she is|it is) not dying\b/.test(s);
      if (notDeath) f.deathSave = false;
      else if (/\bdeath saving throw\b/.test(s)) f.deathSave = true;
      if (/\b(?:caused|bestowed|imposed|inflicted|created) by (?:one of )?your\b|\bfrom (?:one of )?your\b|\byou (?:imposed|inflicted|caused)\b/.test(s)) f.causedByMe = true;
      const conds = conditionsIn(s.slice(at.index).replace(/\band (?:you are|he or she is|it is) not dying\b/, ''));
      if (conds.length) f.condition = conds;
      // 0.8.330: "against a charm or fear effect" (Heavenly Courage) — the keywords of the effect saved against.
      const kw = /\bagainst (?:an? |any )?((?:charm|fear|poison|illusion|sleep|psychic|disease|necrotic|radiant|fire|cold|acid|lightning|thunder|force)(?:(?:,\s*|\s+)(?:or\s+|and\s+)?(?:an? )?(?:charm|fear|poison|illusion|sleep|psychic|disease|necrotic|radiant|fire|cold|acid|lightning|thunder|force))*)\s+(?:effects?|powers?|attacks?)\b/.exec(s.slice(at.index));
      if (kw) f.keyword = kw[1].split(/[\s,]+/).filter(w => w && !/^(?:or|and|an?)$/.test(w));
      if (/\bongoing damage\b/.test(s)) f.condition = [...(f.condition ?? []), 'ongoing'];
      return packed(saveNo ? 'saveFailed' : 'saveSucceeded', subjectSide(subject), withBloodied(f));
    }
    // "you are subjected to an effect that a save can end" — the S1 event.
    if (/\bsubjected to an effect that a save can end\b|\bsubjected to a(?:n)? [a-z ]*effect that a save can end\b/.test(s)) {
      const subject = subjectOf(s.indexOf('subjected'));
      const f = positionalFilter(subject);
      const conds = conditionsIn(s.replace(/\bdazing\b/g, 'dazed').replace(/\bstunning\b/g, 'stunned').replace(/\bdominating\b/g, 'dominated'));
      if (conds.length) f.condition = conds;
      return packed('saveEndsApplied', subjectSide(subject), f);
    }
    // A condition lands: "when you are knocked prone", "when you become slowed, immobilized, or restrained",
    // "whenever you are dazed or stunned".
    const cond = /\b(?:are|is|become|becomes|get|gets|would be|would become) ((?:(?:knocked prone|prone|dazed|stunned|slowed|immobilized|restrained|weakened|blinded|deafened|dominated|grabbed|petrified|unconscious)(?:,? (?:or |and )?)?)+)\b/.exec(s);
    if (cond && !/\bhit\b|\bmissed\b|\battacked\b/.test(cond[0])) {
      const subject = subjectOf(cond.index);
      const f = positionalFilter(subject);
      f.condition = conditionsIn(cond[1]);
      return packed('conditionApplied', subjectSide(subject), withBloodied(f));
    }
    // 0.8.311 (CBPBGjb6x1kXkUGgtWCM — Crippling Crush): "When YOU immobilize or slow AN ENEMY with a
    // weapon attack using a hammer or a mace" — the OWNER inflicts the condition; the enemy it lands on is the
    // subject. The head fell through to the `attacked` catch-all below on the word "attack", so a warden's feat
    // dealt its Constitution modifier to every creature that swung at him, charged him, or shifted beside him.
    // Update 2 (Track G, G-h): the same event with its words read whole — the creature and the ATTACK that did it.
    // "When you knock an enemy prone with a melee attack" (Smite the Fallen), "if you knock prone an enemy that is larger
    // than you with a weapon attack using a staff" (Stout-Handed Staff), and the instrument of the heads below ("when you
    // immobilize or slow an enemy WITH A WEAPON ATTACK USING A HAMMER OR A MACE" — Crippling Crush — had fired on a
    // condition laid by anything). The condition's event carries the facts of the attack that laid it since 0.8.357.
    {
      const W = String.raw`^(?:(?:once per (?:round|turn|encounter),?\s+)?(?:when|whenever|if|each time|every time|after)\s+)?`;
      const VERBS = 'immobilize|slow|daze|stun|dominate|restrain|weaken|blind|deafen|petrify|grab';
      const kp = new RegExp(W + String.raw`you knock (?:(an? .+?|the target|one or more [a-z]+) prone|prone (an? .+?))((?:\s+(?:with|using|while)\b.*)?)$`).exec(s);
      const cv = kp ? null : new RegExp(W + String.raw`you ((?:(?:${VERBS})(?:,? (?:or |and )?)?)+)\s+(an? .+?|the target|a target)(\s+(?:with|using|while)\b.*)$`).exec(s);
      if (kp || cv) {
        const VERB_OF: Record<string, ConditionKind> = { immobilize: 'immobilized', slow: 'slowed', daze: 'dazed', stun: 'stunned', dominate: 'dominated', restrain: 'restrained', weaken: 'weakened', blind: 'blinded', deafen: 'deafened', petrify: 'petrified', grab: 'grabbed' };
        const conds: ConditionKind[] = kp ? ['prone'] : [...new Set((cv![1].match(/[a-z]+/g) ?? []).map(w => VERB_OF[w]).filter((k): k is ConditionKind => !!k))];
        const victim = kp ? (kp[1] ?? kp[2]) : cv![2];
        const tail = (kp ? kp[3] : cv![3]).trim();
        // "…with a prone-inducing swing that is not an attack" does not exist: an instrument is an attack's.
        const whole = `${/^(?:with|using|while)\b/.test(victim) ? '' : victim} ${tail}`.trim();
        // With no instrument a "with <split word>" inside the victim ("an enemy with a shield") is not this reader's.
        const read = conds.length ? ownAttackRest(whole, { powerTarget: opts.powerTarget }) : null;
        if (!read) return null;
        const { dealtDamage, requiresCA, ...facts } = read;
        // A fact the condition's event does not carry refuses the head.
        if (dealtDamage || requiresCA) return null;
        const side: TriggerDef['who'] = /^(?:a creature|any creature)\b/.test(victim) ? 'any' : 'enemy';
        return packed('conditionApplied', side, withBloodied({ ...facts, condition: conds, causedByMe: true, ...(tail && namesAttack(facts) ? { fromAttack: true } : {}) }));
      }
    }
    const condByOwner = /\byou (?:(?:immobilize|slow|daze|stun|dominate|restrain|weaken|blind|deafen|petrify|grab)(?:,? (?:or |and )?)?)+\s+(?:an enemy|a creature|an? (?:enemy|creature)|the target|a target)\b/.exec(s);
    if (condByOwner && !/\bdeals?\b[^.]{0,20}\bdamage\b/.test(condByOwner[0])) {
      const VERB_OF: Record<string, ConditionKind> = { immobilize: 'immobilized', slow: 'slowed', daze: 'dazed', stun: 'stunned', dominate: 'dominated', restrain: 'restrained', weaken: 'weakened', blind: 'blinded', deafen: 'deafened', petrify: 'petrified', grab: 'grabbed' };
      const conds: ConditionKind[] = [];
      for (const w of condByOwner[0].match(/[a-z]+/g) ?? []) { const k = VERB_OF[w]; if (k && !conds.includes(k)) conds.push(k); }
      if (conds.length) {
        const f: NonNullable<TriggerDef['filter']> = { condition: conds, causedByMe: true };
        return packed('conditionApplied', /\ban? (?:enemy|target)\b|\bthe target\b/.test(condByOwner[0]) ? 'enemy' : 'any', withBloodied(f));
      }
    }
    // The verb form: "whenever an enemy dazes, dominates, or stuns you" — the owner receives the condition; a head
    // that also names damage ("or deals psychic damage to you") is two events in one and fails loud.
    const condVerb = /\b((?:(?:dazes|dominates|stuns|slows|immobilizes|restrains|weakens|blinds|deafens|petrifies|grabs)(?:,? (?:or |and )?)?)+)\s*you\b/.exec(s);
    if (condVerb && !/\bdeals?\b[^.]{0,20}\bdamage\b/.test(s)) {
      const VERB_OF: Record<string, ConditionKind> = { dazes: 'dazed', dominates: 'dominated', stuns: 'stunned', slows: 'slowed', immobilizes: 'immobilized', restrains: 'restrained', weakens: 'weakened', blinds: 'blinded', deafens: 'deafened', petrifies: 'petrified', grabs: 'grabbed' };
      const conds: ConditionKind[] = [];
      for (const w of condVerb[1].match(/[a-z]+/g) ?? []) { const k = VERB_OF[w]; if (k && !conds.includes(k)) conds.push(k); }
      if (conds.length) return packed('conditionApplied', 'self', withBloodied({ condition: conds }));
    }
    if (/\bfalls? prone\b/.test(s) && !/\battack\b/.test(s)) {
      const subject = subjectOf(s.indexOf('fall'));
      return packed('conditionApplied', subjectSide(subject), { ...positionalFilter(subject), condition: ['prone'] });
    }
    // Forced movement against the owner: "whenever an enemy pulls, pushes, or slides you", "when you are subjected
    // to forced movement", "if an enemy uses a forced movement effect against you".
    if (/\b(?:pulls?|pushes|pushed|slides?|slid)\b[^.]{0,20}\byou\b|\bsubjected to forced movement\b|\bforced movement (?:effect )?against you\b|\byou are (?:pushed|pulled|slid)\b/.test(s)) {
      // 0.8.317 (round 2, review): "AN ENEMY pulls, pushes, or slides you", "an enemy's attack pushes you" name who moved
      // the owner — an ally's slide or a hazard's push is not that.
      return packed('forcedMoved', 'self', withBloodied(/^(?:when|whenever|if|each time)?\s*an enem(?:y|y's)\b/.test(s) ? { byEnemy: true } : {}));
    }
    // 0.8.317 (round 2): "An enemy adjacent to you knocks you prone or FORCES YOU TO MOVE" (Snagging Grip) — the owner
    // moved by the enemy, not the enemy moving. It had read as `moved` of an adjacent enemy, which the forced
    // movement `moved` now answers would have fired on every push of that enemy. The prone half is still not an event
    // of its own. Review: the adjacency is judged from the square the owner was pushed FROM (triggers.ts `atSquare`),
    // the pusher must be an enemy, and a subject phrase the filters cannot read is not automated.
    {
      const forces = /\bforces? you to move\b/.exec(s);
      if (forces) {
        const pusher = s.slice(0, forces.index).replace(/\bknocks? you prone or\s*$/, '').replace(/^(?:when|whenever|if|each time)\s+/, '');
        const sf = subjectFilter(pusher, ownName);
        if (!sf) return null;
        return packed('forcedMoved', 'self', withBloodied({ ...sf, ...(subjectSide(pusher) === 'enemy' ? { byEnemy: true } : {}) }));
      }
    }
    // 0.8.317 (round 2): "You teleport an enemy to a square adjacent to you on your turn" (Dimensional Cleave and its
    // Master / Grandmaster ranks) — the ENEMY's teleport, made by the owner's power: `moved` of that creature with
    // mode teleport and `movedByMe`, adjacent at the end of it (review: `endAdjacent`, since a plain `adjacent` on a
    // move is where it began). It had read as the owner's own "whenever you teleport".
    {
      const tp = /^(?:after |when |whenever |if )?you teleport (?:an?|any|one|the) (enemy|creature|ally|target)\b(.*)$/.exec(s);
      if (tp) {
        const f: NonNullable<TriggerDef['filter']> = { moveMode: ['teleport'], movedByMe: true };
        const tail = tp[2].replace(/[\s.]+$/, '').trim();
        if (/^to a (?:square|space) adjacent to you$/.test(tail)) f.endAdjacent = true;
        else if (tail) return null;
        return packed('moved', tp[1] === 'ally' ? 'ally' : tp[1] === 'enemy' ? 'enemy' : 'any', withBloodied(f));
      }
    }
    // Charges: "when you charge", "whenever you charge an enemy", "after charging".
    if (/\byou charge\b|\bafter charging\b|\bwhen(?:ever)? charging\b|\byou make a charge attack\b/.test(s) && !/\benem(?:y|ies)\b[^.]{0,20}\bcharg/.test(s)) {
      const f = withBloodied({});
      const d = designationIn(s);
      if (d) f.designated = d;
      // 0.8.344 (SsOeLwRvZhOICiNhVotn #5, the same family as Surprising Charge): "Whenever you charge a target
      // AND HIT IT, your attack deals 1d6 extra damage …" (Charging Strike) answers only a charge that hit (`onlyOnHit`,
      // the charge's `hit` fact) — read as any charge, the 1d6 and the push landed on a miss too.
      if (/\band hits? (?:it|them|the target|that (?:enemy|creature|target)|an? (?:enemy|creature|target))\b/.test(s)) f.onlyOnHit = true;
      return packed('charged', 'self', f);
    }
    // Lane E1 (s2PipAEZ — Slashing Wake; Feywild Wake): "when you leave a square by teleporting" is the owner's
    // own teleport, judged from the square it left (the payload's `fromPos`, the body's "that square").
    if (/^(?:after |when |whenever |each time |if )?you (?:leave|exit) (?:a|your) (?:square|space) by teleporting$/.test(s.replace(/[.\s]+$/, ''))) {
      return packed('moved', 'self', withBloodied({ moveMode: ['teleport'] }));
    }
    // The owner's own movement: "whenever you shift", "when you run", "when you shift 2 or more squares",
    // "whenever you teleport".
    const mv =/\b(?:after |when |whenever |if )?you (shift|run|teleport|move|walk)\b(?:\s+(\d+) or more squares)?/.exec(s);
    if (mv && /^(?:after |when |whenever |if )?you\b/.test(s) && !/\bwith (?:a|an|your|the) [a-z' -]*power\b/.test(s)) {
      const f = withBloodied({});
      const mode = mv[1] === 'walk' ? 'walk' : mv[1] === 'move' ? null : (mv[1] as 'shift' | 'run' | 'teleport');
      if (mode) f.moveMode = [mode];
      if (mv[2]) f.movedAtLeast = parseInt(mv[2], 10);
      // 0.8.317 (round 2, review): what follows the verb qualifies the move, and each qualifier must land on a filter
      // the engine checks — `moved` answers a push, a slide and another creature's power now (RC: that is movement
      // too), so a qualifier read past is a trigger that fires on all of them. A tail the grammar cannot read is not
      // automated (null), rather than firing on every move.
      const tail = s.slice(mv.index + mv[0].length).replace(/^[\s,]+|[\s,.;]+$/g, '');
      if (tail) {
        // "You move out of a square occupied by an enemy" (Tumbling Trample): the step OUT of an enemy's square (a
        // `passThroughEnemies` crossing) — not any move at all, and never a push.
        if (/^out of (?:a|an enemy's) (?:square|space)(?: occupied by an enemy)?$/.test(tail) && /enemy/.test(tail) && mv[1] !== 'teleport') {
          return packed('movedThroughEnemy', 'self', withBloodied({ outOfEnemySquare: true }));
        }
        // "When you move USING A MOVE ACTION" (Move as One): the owner's own move, taken with a move action.
        else if (mv[1] === 'move' && /^(?:using|as|with) a move action$/.test(tail)) { f.willingOnly = true; f.moveAction = true; }
        // "You teleport out of a square" (Crystal Duplicate): every move leaves a square.
        else if (/^out of (?:a|your) (?:square|space)$/.test(tail)) { /* no narrowing */ }
        // "You teleport or a creature teleports you" (Dimensional Stowaway): the owner's teleport, whoever made it.
        else if (mv[1] === 'teleport' && /^or (?:a|another|any) creature teleports you$/.test(tail)) { /* no narrowing */ }
        // "Whenever you move or shift": every move of the owner's.
        else if (mv[1] === 'move' && /^or shift$/.test(tail)) { /* no narrowing */ }
        else {
          // "You teleport using a swordmage power" (Arcane Transport): the power that made the move is that class's.
          const cls = /^using (?:a|an|one of your) ([a-z']+) (?:attack |utility )?powers?$/.exec(tail);
          if (!cls || !CLASS_WORDS.has(cls[1])) return null;
          f.powerClass = [cls[1]];
        }
      }
      return packed('moved', 'self', f);
    }
    // "When you damage a target with your mind spike", "when you hit an enemy with your eldritch blast" — the owner's
    // own hit, scoped to the named power.
    // 0.8.318 (round 4): the item's own wield ("… the illusory ambush power USING THIS WAND") is not part of the name,
    // and "attack"/"utility" before "power" is not either ("your firepulse attack power" is Firepulse).
    const hitWith = /^(?:when(?:ever)? |if |after )?you (damage|hit) (?:a|an|the|one) (?:target|enemy|creature|foe) with (your |the )([a-z][a-z' ]*?)( (?:racial |class |attack |utility )?power)?$/
      .exec(s.replace(/[.\s]+$/, '').replace(/\s+(?:using|with|through|via) (?:this|the) (?:weapon|implement|wand|staff|rod|orb|totem|tome|holy symbol|symbol|ki focus)$/, ''));
    if (hitWith) {
      // 0.8.318 (round 4): "When you DAMAGE a target with your mind spike" (Punishing Spike, Steel Rebuke, Vengeance
      // Spike), "You damage an enemy with your Flurry of Blows power" (Quick Strike Ki Focus) — powers that deal their
      // damage with no attack roll, so no hit ever answers them, and the damage event does not say which power dealt
      // it: not automated, rather than a hit rider that can never fire.
      const [, verb, article, rawName, powerWord] = hitWith;
      if (verb === 'damage') return null;
      const name = rawName.trim();
      // "with the Axe", "with the Broken Blade", "with the weapon" — the item this power is printed on, wielded (the
      // seat wields it, as "using this weapon" holds): its weapon attack, not a power named "axe" nothing carries.
      // 0.8.330 (lane pn-wrong-auto-3): that item's weapon, not any weapon the user swings (`OWN_ITEM_WEAPON`).
      if (article === 'the ' && !powerWord && ITEM_WEAPON_NOUN.test(name)) return packed('hit', 'self', withBloodied({ weaponOnly: true, weaponName: [OWN_ITEM_WEAPON] }));
      // "the chosen power" (Heartening Exploit), "your dilettante power" (the power the Dilettante feat chose), "a
      // creature with the immortal origin" (the creature's origin, Gauntlets of the Blood War): no power name to match.
      if (/^(?:chosen|selected|designated|granted|associated|bonus|dilettante)\b|\borigin$/.test(name)) return null;
      return packed('hit', 'self', withBloodied({ powerName: [name] }));
    }
    // 0.8.335 (PoFhzjkWTvezwzo9HnYV — Pouncing Form: "When you use wild shape to change from your humanoid form
    // to beast form, you can shift a number of squares equal to your Dexterity modifier"): the owner's own use of Wild
    // Shape while NOT yet in beast form — that use is the one that enters it (`usedPower` fires before the card's lines
    // land, so the form judged is the one being left). The generic reader below took the whole tail as the power's name.
    {
      const ws = /^(?:when|whenever|each time|every time)\s+you\s+use\s+(?:the\s+)?wild\s+shape(?:\s+power)?\s+to\s+(?:change|turn|shift)\s+(?:from\s+(?:your\s+)?humanoid\s+form\s+)?(?:in)?to\s+(?:your\s+)?beast\s+form$/.exec(s.replace(/[.\s]+$/, ''));
      if (ws) return packed('usedPower', 'self', { powerName: ['wild shape'], whileNotInBeastForm: true });
    }
    // Power use by the owner or an ally: "when you use the healing word power", "whenever you use a power that has
    // the fire keyword", "when an ally within 10 squares of you uses a daily attack power".
    const pu = /\b(?:uses?|used|casts?|invokes?)\b/.exec(s);
    if (pu && (/\b(?:power|powers|feature|racial power|class feature)\b/.test(s.slice(pu.index)) || /^(?:when|whenever|after|if|each time) you (?:use|cast|invoke)\b/.test(s))) {
      const subject = subjectOf(pu.index);
      const side = subjectSide(subject);
      const f = powerUseFilterFrom(s.slice(pu.index));
      // A power the grammar cannot name falls through: an ally's generic use is
      // still `allyUsesPower` below; anything else ends as null (fail loud).
      if (f) return packed('usedPower', side, withBloodied({ ...positionalFilter(subject), ...f }));
      if (side !== 'ally') return null;
    }
    // A critical hit, either side: "when you score a critical hit", "when an enemy scores a critical hit against you".
    const crit = /\bcritical hit\b|\bcrits?\b/.exec(s);
    if (crit) {
      const subject = subjectOf(crit.index);
      const side = subjectSide(subject);
      const f = withBloodied(positionalFilter(subject));
      if (kinds) f.attackKind = kinds;
      if (side === 'enemy' || /\bagainst you\b|\bon you\b/.test(s)) return packed('crit', 'enemy', f);
      // An ALLY's critical hit has no event of its own (`allyHits` fires on every hit): fail loud rather than fire
      // the rider on ordinary hits (S2b review).
      if (side === 'ally') return null;
      // 0.8.331 (Two-Fisted Shooter: "When you score a critical hit AND HAVE A LOADED HAND CROSSBOW IN YOUR OFF HAND"): the
      // weapon the owner must hold in that hand. It was read past, so the free attack fired on every critical hit. (A hand
      // crossbow loads as a free action — "loaded" asks nothing more of the engine, which does not count ammunition.)
      const held = /\bcritical hit\b.*?\band (?:you )?have (?:a|an|your) (?:loaded )?([a-z][a-z' -]{1,30}?) in your (off|main) hand\b/.exec(s);
      if (held) f.ownerIs = { kind: 'weaponName', any: [held[1]], hand: held[2] === 'off' ? 'offHand' : 'main' };
      // 0.8.331 (lane items-owed-1003 — Bloodiron Weapon: "When you score a critical hit with this weapon, …"; 30 item rows):
      // the item's own weapon, as on the hit heads (`OWN_ITEM_WEAPON`). It answered a critical hit with any weapon.
      const own = /\b(?:score|scores|scored)\s+a\s+critical\s+hit\s+(?:with|using)\s+(?:this|the)\s+([a-z' -]{2,30}?)(?=\s*(?:,|$|\bagainst\b|\bon\b))/.exec(s);
      if (own && ITEM_WEAPON_NOUN.test(` ${own[1].trim()}`)) { f.weaponOnly = true; f.weaponName = [OWN_ITEM_WEAPON]; }
      return packed('crit', 'self', f);
    }
    // Bloodying: "when an enemy bloodies you" (the owner is bloodied; the enemy is the counterpart), "when you
    // bloody an enemy" (the owner bloodies).
    if (/\bbloodies you\b|\byou are bloodied by\b/.test(s)) return packed('bloodied', 'self', {});
    // Coverage batch 3: the creature the user bloodies, read whole ("when you bloody an elemental creature with an
    // implement attack using this tome" — the type had been read past). The event carries no facts of the attack, so an
    // attack the head names is refused rather than a filter that can never pass.
    {
      const yb = /^(?:(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)?you bloody\s*(.*)$/.exec(s);
      if (yb) {
        // Update 2 (Track G, G-a): the event carries the attack's facts now (from its id), so an attack the head names is
        // a filter that can pass; such a head answers only a bloodying an attack made (`fromAttack`).
        const read = ownAttackRest(yb[1], { powerTarget: opts.powerTarget });
        return read ? packed('bloodiesEnemy', 'self', withBloodied(namesAttack(read) || /\battacks?\b/.test(yb[1]) ? { ...read, fromAttack: true } : read)) : null;
      }
    }
    // Update 2 (Track G, G-a): "if YOUR OPPORTUNITY ATTACK bloodies an enemy marked by you" — the owner's attack as the
    // subject is "you bloody <it> with <that attack>".
    {
      const ab = /^(?:(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)?your ((?:[a-z]+ ){0,2}attack) bloodies\s+(.+)$/.exec(s);
      if (ab) {
        const read = ownAttackRest(`${ab[2]} with ${/^[aeiou]/.test(ab[1]) ? 'an' : 'a'} ${ab[1]}`, { powerTarget: opts.powerTarget });
        return read ? packed('bloodiesEnemy', 'self', withBloodied({ ...read, fromAttack: true })) : null;
      }
    }
    // Update 2 (Track G, G-g): the "you" must be the sentence's subject — "an enemy adjacent to YOU BLOODIES an ally" had
    // read as the owner bloodying an enemy.
    if (/(?:^|\b(?:when|whenever|if|each time|every time|after|the first time|and)\s+)you (?:bloody|bloodies)\b/.test(s)) return packed('bloodiesEnemy', 'self', withBloodied({ ...positionalFilter(s) }));
  }

  if (/\bfirst bloodied\b/.test(s)) return { when: 'firstBloodied', who: 'self' };
  {
    const bl = /\b(?:is|are|becomes?|was) bloodied\b/.exec(s);
    // Coverage batch 2: the creature bloodied is the SUBJECT — "when an ally becomes bloodied" (Outpouring of Grief),
    // "An enemy marked by you becomes bloodied" (Jackal Strike) had read as the owner's own bloodying. An ally or enemy
    // subject takes its side and its qualifiers (`subjectFilter`, or not automated), and a tail the event does not
    // carry ("… by an attack while you are within 5 squares of the target", "… or drops to 0 hit points") is not
    // automated either. The owner's own bloodying reads as it did.
    if (bl) {
      const subject = s.slice(0, bl.index).replace(/^(?:when|whenever|if|each time|the first time)\s+/, '').trim();
      const side = subjectSide(subject);
      if (side === 'ally' || side === 'enemy') {
        const tail = s.slice(bl.index + bl[0].length).replace(/^[\s,.]+|[\s,.]+$/g, '');
        const sf = tail || /^you\b/.test(subject) ? null : subjectFilter(subject, ownName);
        return sf ? packed('bloodied', side, withBloodied(sf)) : null;
      }
      return { when: 'bloodied', who: 'self' };
    }
  }
  // Coverage batch 3: an ally's attack, read whole (`allyAttackHead`) — before the rules below, which read the ally's hit
  // and miss past their victim ("an ally hits the target" answered every hit by any ally).
  {
    const lead = /^((?:(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)?(?:you or )?(?:an?|any|each|every|one) (?:of your )?all(?:y|ies)\b.*?)\s(hits or misses|hit or miss|hits|misses|attacks)\b(?! you\b)/.exec(s);
    if (lead) {
      const at = Object.assign([lead[2]], { index: lead[1].length + 1, input: s }) as unknown as RegExpExecArray;
      const r = allyAttackHead(s, at, opts, withBloodied, packed);
      if (r !== undefined) return r;
    }
  }
  // S1: the OWNER's own roll ("you make an attack roll and dislike the result",
  // Elven Accuracy) is stage one of the roll reveal, and the owner's own miss
  // ("you miss with an attack") is its miss — neither is an enemy missing the
  // owner, which the generic `misses` rule below would make of them.
  // 0.8.330 (lane pn-damage-interrupts — Extra Effort, Dauntless Endurance: "You make a saving throw and dislike the
  // result"): a head that names a saving throw and no attack roll is the owner's failed save (the result disliked), not
  // an attack roll — read as one, the card answered the owner's missed attacks.
  if (/\bmakes? (?:a )?saving throw and dislikes? the result\b/.test(s) && !/\battack\b/.test(s)) return { when: 'saveFailed', who: 'self' };
  // 0.8.330: "You make an attack roll or a damage roll AS PART OF an arcane daily attack power" (Arcane Defiling) — the
  // power it must be part of, and the damage roll, are not read: the head answered every missed attack roll.
  if (/\bmakes? an attack roll\b/.test(s) && /\bas part of\b|\bdamage rolls?\b/.test(s)) return null;
  // 0.8.330 (Ancestral Guidance: "You make a skill check and dislike the result"): "dislike the result" of a roll that is
  // not an attack roll — a skill or ability check, initiative, a damage roll, a saving throw — is not this event, and the
  // delve has no event for those rolls. It had answered the owner's ATTACK rolls (Time Link Armor's initiative reroll,
  // Rageblood Armor's damage reroll, the skill powers); read as nothing, the head is reported. A list that includes an
  // attack roll (Fool's Luck, Memory of a Thousand Lifetimes) and "a d20" keep the attack-roll reading.
  // 0.8.351 (O-REROLL-B): a skill check's head is the failed check (`skillCheckFailed`, `rerollDiceText.readCheckHead`).
  {
    const check = readCheckHead(s);
    if (check) return check;
    // "You roll initiative and dislike the result" (Time Link Armor, Battlefield Shuffle) — the start of the fight, after
    // initiative is rolled (`startOfEncounter`); the reroll is the effect's (`rerollInitiative`).
    if (/^(?:when )?you roll initiative and dislike the result\.?$/.test(s)) return { when: 'startOfEncounter', who: 'self' };
  }
  if (/\bdislikes? the result\b/.test(s) && !/\battack (?:or (?:an? )?[a-z]+ )?rolls?\b|\bd20\b/.test(s)) return null;
  // 0.8.330 (lane pn-wrong-auto-3 — Sora Katra: "when a creature within 10 squares of sora katra taking ongoing psychic
  // damage makes an attack roll"): ANOTHER creature's attack roll is not the owner's stage-one window, the only attack-
  // roll event there is; read as the owner's own, the interrupt answered the owner's own missed rolls. Not automated.
  // An enemy's roll AGAINST THE OWNER ("when an enemy within 4 squares makes an attack roll against Mual-Tar", Duergar
  // Blasphemer's "… marked by the duergar blasphemer makes an attack roll against it") is the owner attacked — the
  // interrupt before the roll — and is read as "attacks".
  {
    const vs = /^((?:(?:when(?:ever)?|each time|every time|if)\s+)?(?:an?|any|each|every|one) (?:[a-z'-]+ )*?(?:creatures?|enem(?:y|ies)|foes?)\b[^.]*?)\bmakes? an attack roll against (you|it|him|her|[a-z' -]{2,40})\s*\.?$/.exec(s);
    const ownN = actorName ?? ownerName;
    if (vs && (/^(?:you|it|him|her)$/.test(vs[2]) || (ownN && namesOwner(vs[2], ownerNameWords(ownN))))) {
      return parseTriggerTextInner(`${vs[1]}attacks ${vs[2]}`, actorName, ownerName);
    }
  }
  if (/^(?:(?:when(?:ever)?|each time|every time|if|after)\s+)?(?:an?|any|each|every|one) (?:[a-z'-]+ )*?(?:creatures?|enem(?:y|ies)|foes?|all(?:y|ies)|targets?)\b[^.]*?\bmakes? an attack roll\b/.test(s)) return null;
  if (/\bmakes? an attack roll\b|\bdislikes? the result\b|\bafter (?:you|it) rolls? (?:an|the) attack\b|\byou roll (?:an|the) attack\b|\brolls? a (?:natural )?1\b/.test(s)) return { when: 'madeAttackRoll', who: 'self' };
  // GRIND w14: the head that KEEPS its trigger word — `triggerSentence` hands this reader "WHEN you miss with a
  // melee attack roll" (Persistence of Blades), and the `^you` anchor missed it, so the sentence fell all the way
  // to the generic `\battacks?\b` catch-all below and came back as `attacked`/`enemy`: the reroll fired when an
  // ENEMY attacked, the opposite of the card. The anchor exists to keep an ENEMY's miss out ("when an enemy
  // misses you"), and the trigger word in front of the subject does not change that. "IF" is NOT one of the words
  // admitted: "If the attack misses" is an ALLY's attack in a costed window (Bravura Presence, the S1 matrix) and
  // must stay null — only "the attack misses" standing alone is the owner's own.
  // Update 2 (Track G, G-b): a striker's EXTRA damage — "when you deal sneak attack damage", "each time you deal sneak
  // attack damage", "whenever you deal sneak attack damage to a target with a rogue daily attack power", "whenever you
  // deal warlock's curse damage to a target and do so with a warlock daily attack power". The hit that carried the
  // feature's dice (`strikerDamage`, by feature), its target and its attack read by the reader "you hit …" uses.
  // "Whenever you WOULD deal sneak attack damage" is a replacement (the damage is given up for something else), not
  // this event, and stays unread.
  {
    const FEAT: Record<string, StrikerFeature> = { 'sneak attack': 'sneakAttack', "warlock's curse": 'curse', "hunter's quarry": 'quarry' };
    const ONE = String.raw`(?:your )?(?:sneak attack|warlock's curse|hunter's quarry)`;
    const sd = new RegExp(String.raw`^(?:(?:when|whenever|each time|every time|any time|if|after)\s+)?you deal (${ONE}(?:(?:,\s*or|,|\s+or)\s+${ONE})*) (?:extra )?damage(?:\s+(.+))?$`).exec(s);
    if (sd) {
      const feats = [...new Set((sd[1].match(/sneak attack|warlock's curse|hunter's quarry/g) ?? []).map(x => FEAT[x]))];
      const rest = (sd[2] ?? '').replace(/^to\s+/, '').replace(/\s+and do so with\s+/, ' with ').replace(/^and do so with\s+/, 'with ');
      const read = rest ? ownAttackRest(rest, { powerTarget: opts.powerTarget }) : {};
      return read ? packed('strikerDamage', 'self', withBloodied({ ...read, strikerFeature: feats })) : null;
    }
  }
  // Update 2 (Track G, G-c): the KIND of damage the owner's hit deals — "when you deal fire damage with an arcane attack
  // power", "when you deal necrotic damage or radiant damage to an enemy with an avenger attack". The hit that dealt
  // damage of one of the types named (`damageType`: the hit's event carries the types that landed, after a weapon's
  // retyping), its victim and its attack read as for "you hit …".
  {
    const TYPE = String.raw`(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)`;
    const td = new RegExp(String.raw`^(?:(?:when|whenever|each time|every time|any time|if|after)\s+)?you deal (${TYPE}(?: damage)?(?:(?:,\s*or|,|\s+or|\s+and)\s+${TYPE}(?: damage)?)*?) damage(?:\s+(.+))?$`).exec(s);
    if (td) {
      const types = [...new Set(td[1].match(new RegExp(TYPE, 'g')) ?? [])];
      const rest = (td[2] ?? '').replace(/^to\s+/, '');
      const read = rest ? ownAttackRest(rest, { powerTarget: opts.powerTarget }) : {};
      return read ? packed('hit', 'self', withBloodied({ ...read, dealtDamage: true, damageType: types })) : null;
    }
  }
  // Update 2 (Track G, G1): the owner's own attack DEALING DAMAGE — "when you damage an enemy with a melee attack",
  // "whenever you deal damage to a bloodied enemy with an attack", "when you deal damage with a weapon attack using this
  // weapon", "your attack damages an enemy". Read as the hit that dealt damage (`hit` + `dealtDamage`), its victim and
  // its instrument by the reader "you hit …" uses, so a word no filter checks still refuses the head. (Damage dealt by
  // a MISS — half on a miss — does not set it off: the engine's event is the hit.)
  {
    const yd = /^(?:(?:when|whenever|each time|every time|any time|the first time|the next time|if|after)\s+)?(?:you damage\s+(.+)|you deal damage to\s+(.+)|you deal damage\s+((?:with|using)\b.+)|your attacks? (?:damages?|deals? damage to)\s+(.+))$/.exec(s);
    if (yd) {
      const read = ownAttackRest(yd[1] ?? yd[2] ?? yd[3] ?? yd[4], { powerTarget: opts.powerTarget });
      return read ? packed('hit', 'self', withBloodied({ ...read, dealtDamage: true })) : null;
    }
  }
  // Update 2 (Track G, G1): the die itself — "if you roll a natural 20 on an attack roll", "you roll a natural 20 when
  // making a melee attack", "whenever you roll a natural 19 or 20 for an attack roll using a weapon", "when you roll a
  // natural 20 on an attack roll for an arcane power". The attack whichever way it went (`afterAttack`: a natural 19
  // may miss), held to the die (`naturalAtLeast`); what the attack is made with is read by the own-attack reader. A
  // band that does not end at 20, a "first attack roll", or a roll that is not only an attack roll is not read.
  {
    const nr = /^(?:(?:when|whenever|each time|every time|any time|if|after)\s+)?you roll (?:a |an )?natural (\d+)(?: or (?:a |an )?(?:natural )?(\d+))?\s+(?:on|for|with|when making|while making)\s+(?:an?|the|your)\s+(.+)$/.exec(s);
    if (nr) {
      const a = Number(nr[1]), b = nr[2] ? Number(nr[2]) : a;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (hi !== 20 || lo < 2) return null;
      const ar = /^attack rolls?(?:\s+(?:for|with|using)\s+(.+))?$/.exec(nr[3].trim());
      // "an attack roll using a weapon" is a weapon attack.
      const rest = ar ? (ar[1] ? (/^an? weapon$/.test(ar[1]) ? 'with a weapon attack' : `with ${ar[1]}`) : '') : `with a ${nr[3].trim()}`;
      const read = ownAttackRest(rest, { powerTarget: opts.powerTarget });
      return read ? packed('afterAttack', 'self', withBloodied({ ...read, naturalAtLeast: lo })) : null;
    }
  }
  // Update 2 (Track G, G-e): the FIRST attack roll of a use, held to the die — "when your first attack roll with an attack
  // power is a natural 20" (Astral Luck), "if you roll an 18 or higher on the d20 when making the first attack roll for an
  // encounter or daily attack power" (Trickster's Control). The attack whichever way it went (`afterAttack`), its first
  // roll (`firstRoll`), the die at or above the number; the power read by the own-attack reader. A head that names the
  // first roll with no power or attack of its own ("if you roll an even number on the first attack roll") continues
  // the sentence before it and is not read alone.
  {
    const f1 = /^(?:(?:when|whenever|each time|every time|any time|if|after)\s+)?your first attack roll (?:with|for|using) (an? .+?) is a natural (\d+)$/.exec(s)
      ?? /^(?:(?:when|whenever|each time|every time|any time|if|after)\s+)?you roll (?:an? )?()(\d+) or higher on the (?:d20|die) (?:when making|on|for|with) (?:the|your) first attack roll (?:for|with|of|using) (an? .+)$/.exec(s);
    if (f1) {
      const obj = f1[1] || f1[3];
      const lo = Number(f1[2]);
      if (lo < 2 || lo > 20) return null;
      const read = ownAttackRest(`with ${obj}`, { powerTarget: opts.powerTarget });
      return read ? packed('afterAttack', 'self', withBloodied({ ...read, naturalAtLeast: lo, firstRoll: true })) : null;
    }
  }
  // Update 2 (Track G, G1 + G-a): the owner pushes, pulls or slides a creature — "when you pull, push, or slide an enemy
  // with an attack", "you push an enemy with a primal attack power", "whenever you push a foe with a polearm or spear
  // attack", "when you pull, push, or slide an undead creature with an attack". The MOVER's own event
  // (`movesCreature`: the owner is the subject, the creature moved the counterpart), by the kinds named; the creature
  // and what the attack is made with are read by the reader "you hit …" uses, and judged against the attack's facts
  // (the event carries them from the attack's id — engine/attackFacts.ts). A head that names an attack answers only
  // a move an attack made (`fromAttack`).
  {
    const fm = /^(?:(?:when|whenever|each time|every time|any time|if|after)\s+)?you ((?:push|pull|slide)(?:(?:\s*,\s*or\s+|\s*,\s*|\s+or\s+)(?:push|pull|slide))*)\s+(.+)$/.exec(s);
    if (fm) {
      const kinds = [...new Set(fm[1].match(/push|pull|slide/g) ?? [])] as ForcedMoveKind[];
      const read = ownAttackRest(fm[2], { powerTarget: opts.powerTarget });
      // (A distance — "2 or more squares" — or a clause no filter checks leaves words over: refused, not read wider.)
      if (!read) return null;
      return packed('movesCreature', 'self', withBloodied({ ...read, forcedKind: kinds, ...(/\battacks?\b|\bpowers?\b/.test(fm[2]) ? { fromAttack: true } : {}) }));
    }
  }
  // Update 2 (Track G): "when you are struck by a melee attack" / "when struck by a melee attack" is an enemy's attack
  // of that kind hitting the owner — the head the hit reader already takes, in other words.
  {
    const sb = /^(?:(?:when|whenever|if|each time)\s+)?(?:you are )?struck by (an? (?:[a-z]+ )?attack)$/.exec(s);
    if (sb) return parseTriggerTextInner(`when an enemy hits you with ${sb[1]}`, actorName, ownerName);
  }
  // Update 2 (Track G, G-f): what an ATTACK did to the owner, on events that already say whether an attack caused them
  // (`fromAttack`: the event carries the attack's id).
  {
    const W = String.raw`^(?:(?:when|whenever|each time|every time|any time|if|after)\s+)?`;
    // "When an attack causes you to take an effect that a save can end" (Steadfast Stance), "An attack applies an effect
    // to you that a save can end" (Divine Resistance).
    if (new RegExp(W + String.raw`an (?:enemy's )?attack (?:causes you to take|applies|places|puts|imposes|subjects you to) an effect (?:(?:to|on|upon) you )?that a save can end(?: (?:to|on|upon) you)?$`).test(s)) {
      return packed('saveEndsApplied', 'self', { fromAttack: true });
    }
    // "When an attack gives you ongoing damage" (Shared Suffering Armor).
    if (new RegExp(W + String.raw`an (?:enemy's )?attack (?:gives you|deals you|causes you to take|subjects you to) ongoing damage$`).test(s)) {
      return packed('conditionApplied', 'self', { condition: ['ongoing'], fromAttack: true });
    }
    // "Whenever you take 20 or more damage from a single attack" (Banner of Sacrifice), "… from an attack" (Armor of
    // Dogged Grit), "whenever a single attack deals 20 damage or more to you" (Rage of Retribution): one packet of an
    // attack's damage of that size or more (`damageAtLeast`, against what the packet took after resistances).
    const big = new RegExp(W + String.raw`you take (\d+) or more damage from (?:a single|an|one|any) attack$`).exec(s)
      ?? new RegExp(W + String.raw`a single attack deals (\d+) (?:or more damage|damage or more) to you$`).exec(s);
    if (big) return packed('takesDamage', 'self', { fromAttack: true, damageAtLeast: Number(big[1]) });
    // "If an enemy reduces you to 0 or fewer hit points with an attack" (Stormhawk's Vengeance), "An attack drops you to
    // below 1 hit point": the owner's drop, caused by an attack (and by an enemy, when the head says who).
    const ZERO = String.raw`(?:to 0 hit points(?: or fewer)?|to 0 or fewer hit points|to below 1 hit point|below 1 hit point)`;
    if (new RegExp(W + String.raw`an enemy (?:reduces|drops) you ${ZERO} with an attack$`).test(s)) return packed('drops', 'self', { fromAttack: true, byEnemy: true });
    if (new RegExp(W + String.raw`an attack (?:reduces|drops) you ${ZERO}$`).test(s)) return packed('drops', 'self', { fromAttack: true });
    // "A close or an area attack AGAINST AC OR REFLEX damages you" (Deflect the Blast): the head "a close or area attack
    // damages you" already read, with the defense the attack was against (`vs`; the hit carries it).
    const DEF: Record<string, DefenseKey> = { ac: 'ac', 'armor class': 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };
    const vd = /^(.*?\battacks?) against (?:your )?((?:ac|armor class|fortitude|reflex|will)(?:(?:,? or |, )(?:ac|armor class|fortitude|reflex|will))*)( (?:damages|hits) you)$/.exec(s);
    if (vd) {
      const inner = parseTriggerTextInner(`${vd[1].replace(/\bor an? /g, 'or ')}${vd[3]}`, actorName, ownerName, opts);
      if (!inner || inner.notAutomated || inner.when !== 'hit') return null;
      const vs = [...new Set((vd[2].match(/ac|armor class|fortitude|reflex|will/g) ?? []).map(d => DEF[d]))];
      return { ...inner, filter: { ...inner.filter, vs } };
    }
  }
  // Update 2 (Track G, G-g): an enemy's attack on an ally, said in other words than the readers take — "an enemy deals
  // damage with an attack to one of your allies within 5 squares of you" (Healer's Momentum) is "an enemy damages an ally
  // within 5 squares of you"; "you or an ally within 5 squares of you is TARGETED BY AN ATTACK" (Frostburn Armor) is "…
  // is attacked".
  {
    const dd = /^((?:(?:when(?:ever)?|each time|if)\s+)?an? (?:enemy|foe|creature)(?: (?:adjacent to you|within \d+ squares? of you))?) deals damage with an attack to (an ally|one of your allies)(.*)$/.exec(s);
    if (dd) return parseTriggerTextInner(`${dd[1]} damages an ally${dd[3]}`, actorName, ownerName, opts);
    const ta = /^(.*\b(?:you|ally|allies)\b.*?) (?:is|are) targeted by an attack$/.exec(s);
    if (ta && /\ball(?:y|ies)\b/.test(ta[1])) return parseTriggerTextInner(`${ta[1]} is attacked`, actorName, ownerName, opts);
  }
  // Update 2 (Track G): "you are subjected to a push, a pull, or a slide from an attack" — the owner moved, by one of
  // the kinds named, from an attack when the head says so.
  {
    const sj = /^(?:(?:when|whenever|if|each time)\s+)?you are subjected to ((?:an? )?(?:push|pull|slide)(?:(?:\s*,\s*or\s+|\s*,\s*|\s+or\s+)(?:an? )?(?:push|pull|slide))*)( from an attack)?$/.exec(s);
    if (sj) {
      const kinds = [...new Set(sj[1].match(/push|pull|slide/g) ?? [])] as ForcedMoveKind[];
      return packed('forcedMoved', 'self', { forcedKind: kinds, ...(sj[2] ? { fromAttack: true } : {}) });
    }
  }
  // Coverage batch 3: "you miss <the creature> <with what>" read whole, as the hit is ("each time you miss your quarry with
  // an attack", "when you miss an enemy granting combat advantage to you"); "you miss every target / all targets (with
  // …)" is the use that missed them all (`missedAll`). A word no filter checks refuses the head.
  {
    // "Whenever you hit or miss with a melee attack or a ranged attack" (Aspect of the Cunning Fox) — the attack whichever
    // way it went (`afterAttack`); the rule below had read it as a miss.
    const yhm = /^(?:(?:when|whenever|each time|every time|any time|the first time|the next time)\s+)?you hit or miss\b\s*(.*)$/.exec(s);
    if (yhm) {
      const read = ownAttackRest(yhm[1], { powerTarget: opts.powerTarget, miss: true });
      return read ? packed('afterAttack', 'self', withBloodied(read)) : null;
    }
    // Update 2 (Track G, G1): "IF you miss your quarry with an attack", "AFTER you miss with a ranged attack using this
    // weapon" — the same head behind another opening word. ("If the attack misses" stays out, below: that one is an
    // ally's attack in a costed window; this one says "you".)
    // Update 2 (Track G, G-d): "with an attack you miss a target and deal no damage to it" — the instrument said first.
    const lead = /^with (an? (?:[a-z-]+ )*attack(?: power)?),? you miss\b\s*(.*)$/.exec(s);
    const ym = /^(?:(?:when|whenever|each time|every time|any time|the first time|the next time|if|after)\s+)?you miss(?:es)?\b\s*(.*)$/.exec(lead ? `you miss ${lead[2]}` : s);
    if (ym && !/\bmiss(?:es)? you\b/.test(s)) {
      // Update 2 (Track G, G-d): a miss that dealt NOTHING — "… and deal no damage (to it)", "… and you wouldn't otherwise
      // still deal damage on the miss" (Hammer Rhythm, Scimitar Dance), "… with a ranged basic attack that doesn't deal
      // damage on a miss". The miss's own event says what its damage came to (`noMissDamage`).
      let rest = ym[1].replace(/[.\s]+$/, '');
      let noDamage = false;
      const nd = /(?:,?\s*and (?:you )?(?:deal no damage(?: to (?:it|the target|that (?:enemy|creature|target)))?|(?:would not|wouldn't|do not|don't) otherwise (?:still )?deal damage(?: on (?:the|a) miss)?)|\s+that (?:does not|doesn't) deal damage on a miss)$/.exec(rest);
      if (nd) { rest = rest.slice(0, nd.index); noDamage = true; }
      if (lead) {
        // The victim, then the instrument: "a target" + "with an attack".
        const victim = /^(.*?)(?:\s+and\b.*)?$/.exec(rest)?.[1] ?? rest;
        rest = `${victim} with ${lead[1]}`.trim();
      }
      const all = /^(?:every|each|all(?: of (?:the|your))?) (?:targets?|enemies|creatures)\b\s*(.*)$/.exec(rest);
      const read = ownAttackRest(all ? all[1] : rest, { powerTarget: opts.powerTarget, miss: true });
      // The whole use missing has no one creature whose damage is the question: refused with the tail.
      if (noDamage && all) return null;
      return read ? packed(all ? 'missedAll' : 'missed', 'self', withBloodied({ ...read, ...(noDamage ? { noMissDamage: true } : {}) })) : null;
    }
  }
  // 0.8.365 (lane K2 — Terrifying Insight: "When you make an attack roll against Will, you can roll twice … If you do so and
  // the attack misses, you are dazed"): the attack the hero just chose to make is the hero's own — its miss is `missed`.
  if (/^(?:if|when) you do so,? and (?:the|that|your) attack (?:roll )?miss(?:es)?$/.test(s.trim())) return { when: 'missed', who: 'self', ...(kinds ? { filter: { attackKind: kinds } } : {}) };
  if (/^(?:(?:when|whenever|each time|every time|any time|the first time|the next time)\s+)?(?:you|your (?:attack|attacks|attack roll)|the attack)\b[^.]{0,30}\bmiss(?:es)?\b/.test(s) && !/\bmiss(?:es)? you\b/.test(s)) {
    return { when: 'missed', who: 'self', ...(kinds ? { filter: { attackKind: kinds } } : {}) };
  }

  // 0.8.351 (T-WARLORD-B — qRiU1Oyou7dGatDjqRQl, Fearless Rescue: "An enemy within 5 squares of you reduces an
  // ally to 0 hit points or fewer"): an ALLY's drop with its CAUSE named in the active voice. No rule read it (the kill
  // rule knows only "reduces an enemy/creature", the drop rule only "an ally drops / is reduced"), so the card's whole
  // trigger was a note and the reaction was never offered. One shape: the cause ("an enemy", "a creature") with its
  // positional words ("within N squares of you", "adjacent to you" — measured to the CAUSE, `rangeTo: 'cause'`), then the
  // ally with its own ("within N squares of you", "adjacent to you", "(that) you can see" — measured to the ALLY, as the
  // passive spelling's are). Positional words on both nouns cannot share one filter: refused, as is any other qualifier.
  {
    // Update 2 (Track G, G-g): "an enemy ATTACK reduces an ally within 20 squares of you to 0 hit points or fewer" (Word of
    // Life) — the cause was an attack (`fromAttack`: the drop's event says so since 0.8.357).
    const ad = /^(?:(?:when(?:ever)?|each time|every time|any time|if|after)\s+)?(?:an?|any|one)\s+(enemy|foe|creature)((?:\s+(?:within \d+ squares? of you|adjacent to you))*)(\s+attack|'s attack)?\s+(?:reduces|drops)\s+(?:an?|any|one|one of your)\s+all(?:y|ies)((?:\s+(?:within \d+ squares? of you|adjacent to you|(?:that |whom )?you can see))*)\s+to 0 (?:or fewer )?hit points(?: or fewer)?\.?$/.exec(s);
    if (ad) {
      const causeWords = ad[2].trim();
      const allyWords = ad[4].trim();
      const causeEnemy = /^(?:enemy|foe)$/.test(ad[1]);
      const allyPos = allyWords.replace(/\b(?:that |whom )?you can see\b/, '').trim();
      if (causeWords && allyPos) return null;
      const f: NonNullable<TriggerDef['filter']> = {
        ...(causeWords ? { ...positionalFilter(causeWords), rangeTo: 'cause' as const } : positionalFilter(allyPos)),
        ...(causeEnemy ? { causeIsEnemy: true } : {}),
        ...(/\byou can see\b/.test(allyWords) ? { seesSubject: true } : {}),
        ...(ad[3] ? { fromAttack: true } : {}),
      };
      return packed('allyDrops', 'self', withBloodied(f));
    }
  }
  // On-kill: "when the ghoul reduces an enemy to 0 hit points". Must beat
  // both the `hit`/`drops` rules below and the generic `attacked` rule.
  // S2b: "when you reduce an enemy to 0 hit points (or fewer)", "whenever you reduce a nonminion enemy to 0 hit
  // points with a melee attack", "when you reduce your quarry to 0 hit points" (the designation gates it),
  // "you kill a nonminion creature".
  // S13b: "reduce an enemy BELOW 1 hit point" (the Reaver's level 5 feature) is the same kill.
  const kill = /\b(?:reduces?|drops?|brings?)\s+(?:an?\s+|any\s+|the\s+|your\s+|that\s+)?(?:(?:non-?minion|living)\s+)?(?:enemy|creature|foe|target|quarry|cursed enemy|oath of enmity target|target of your oath of enmity)\b[^.]{0,40}\b(?:to 0 (?:or fewer )?hit points|below 1 hit point)\b/.exec(s)
    // Update 2 (Track G, G-a): "you SLAY a living creature with an attack using this weapon" is the same kill.
    ?? /\b(?:kills?|slays?) an? (?:(?:non-?minion|living) )?(?:enemy|creature|foe)\b/.exec(s);
  // Coverage batch 3: "whenever you or an ally reduces an enemy to 0 hit points with an attack" (Verse of Triumph) — an
  // ally's kill has no event of its own; it had fallen to the "attacks" catch-all below and read as an enemy attacking you.
  if (kill && /\ball(?:y|ies)\b[^.]{0,20}\b(?:reduces?|kills?)\b/.test(s)) return null;
  if (kill && !/\ball(?:y|ies)\b[^.]{0,20}\b(?:reduces?|kills?)\b/.test(s)) {
    const subject = s.slice(0, kill.index);
    const side = subjectSide(subject);
    // 0.8.348 (D-GRAMMAR item 4): "a CREATURE" is any creature the user drops, an ally's kill included (dGrammar.ts).
    const killAnySide = killNamesAnyCreature(kill[0]);
    // Coverage batch 3: the user's own kill, read whole — "a NONMINION enemy", "a target WITHIN 10 SQUARES OF YOU", "your
    // quarry", "an enemy marked by you". The kill event carries no facts of the attack, so an attack the head names
    // ("with a melee attack") is refused: it had compiled to a filter that could never pass.
    const yk = side === 'self' ? /^(?:(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)?you (?:reduce|drop|bring|kill|slay)\s+(.*)$/.exec(s) : null;
    if (yk) {
      const km = /^(.*?)\s*(?:to 0 (?:or fewer )?hit points(?: or fewer)?|below 1 hit point)\s*(.*)$/.exec(yk[1]);
      // Update 2 (Track G, G-a): "you drop a non-minion enemy to 0 hit points WITH AN INVOKER ATTACK POWER", "you kill a
      // creature with an attack using this weapon" — the kill carries the facts of the attack that made it.
      const read = ownAttackRest(km ? `${km[1]} ${km[2]}`.trim() : yk[1], { powerTarget: opts.powerTarget });
      return read ? packed('selfKills', 'self', { ...withBloodied(namesAttack(read) || /\battacks?\b/.test(yk[1]) ? { ...read, fromAttack: true } : read), ...(killAnySide ? { killAnySide: true } : {}) }) : null;
    }
    const f: NonNullable<TriggerDef['filter']> = { ...positionalFilter(subject), ...(kinds ? { attackKind: kinds } : {}), ...(killAnySide ? { killAnySide: true } : {}) };
    const d = designationIn(s.slice(kill.index));
    if (d) f.designated = d;
    // Only the owner's own kill has an event; an ally's or an enemy's kill of a third creature has none (fail loud).
    if (side !== 'self') return null;
    return packed('selfKills', 'self', f);
  }
  // "an ally bloodies an enemy" / "an attack misses an ally".
  if (/\ball(?:y|ies)\b[^.]{0,30}\bbloodies\b/.test(s)) return { when: 'allyBloodiesEnemy', who: 'ally' };
  if (/\bmisses an all(?:y|ies)\b|\ball(?:y|ies)\b[^.]{0,30}\bis missed\b/.test(s)) {
    return { when: 'allyMissed', who: 'ally' };
  }
  // "An enemy ends its turn adjacent to the X" is an ADJACENCY trigger, not
  // the owner's own end of turn.
  // 0.8.330 (Conflicted Emotions augment 4, "any enemy that ends its turn adjacent to you takes 5 psychic damage"): it is
  // that creature's END OF TURN, scoped by side and adjacency — the w2 rule below reads "within N squares" the same way.
  // It had compiled to `enemyEndsAdjacent`, which fires at the end of a MOVE (movement.ts) and matches any side, so an
  // enemy that walked up and then walked away took the damage and one that stood beside you all turn took none.
  if (/\b(?:enem|creature|all(?:y|ies))[^.]{0,30}\bends? its turn\b[^.]{0,30}\badjacent\b/.test(s)) {
    return {
      when: 'endOfTurn',
      who: /\ball(?:y|ies)\b/.test(s) ? 'ally' : /\bcreature\b/.test(s) ? 'any' : 'enemy',
      filter: { adjacent: true },
    };
  }
  // w2 (misc.trigger): "An enemy ends its turn within 5 squares of you" (Oracular Maneuver, Admonition of Oghma) —
  // another creature's own end of turn, scoped by side and distance. `enemyEndsAdjacent` above is the end of a MOVE
  // and hard-codes the adjacency, so a range cannot ride on it; `endOfTurn` fires for every combatant and `who`
  // scopes it. A tail the filter cannot carry ("within the zone") still falls through to the `et` rule and fails loud.
  {
    const eot = /^(?:when|whenever|each time|if)?\s*((?:an?|any|each|every|one|the) (?:enemy|ally|creature)\b[^,]*?)\s+(?:that\s+)?ends? (?:its|his or her|their) turn\s+(within \d+ squares? of you)\b/.exec(s);
    if (eot && subjectSide(eot[1]) !== 'self') {
      return packed('endOfTurn', subjectSide(eot[1]), withBloodied(positionalFilter(`${eot[1]} ${eot[2]}`)));
    }
  }
  if (/\bopens? (?:a|the) door\b|\ba door (?:is )?open(?:s|ed)\b/.test(s)) return { when: 'doorOpened', who: 'any' };

  // A bare "if the attack misses" names no one's attack (Bravura Presence's
  // ally, a power's own rider): it is not an enemy missing the owner. Fail loud.
  if (/^(?:if|when|whenever)?\s*(?:the|this|that) attack(?:s)? (?:misses|missed)\s*$/.test(s.trim())) return null;
  // S2b: an ALLY's own attack missing ("when an ally within 10 squares of you misses with an attack roll") is
  // `allyMisses` (subject = the ally); "an attack misses an ally" stays `allyMissed` above.
  {
    const am = /\ball(?:y|ies)\b[^.]{0,60}?\bmiss(?:es)?\b(?! you\b)/.exec(s);
    if (am && !/\bmiss(?:es)? (?:an|the|that|one) all(?:y|ies)\b/.test(s)) {
      if (/\bchooses to do so\b/.test(s)) return null;
      return packed('allyMisses', 'ally', withBloodied({ ...positionalFilter(s.slice(0, am.index + am[0].length)), ...(kinds ? { attackKind: kinds } : {}) }));
    }
  }
  if (/\bmisses?\b|\bmissed\b/.test(s)) {
    return { when: 'enemyMissesMe', who: 'enemy', ...(kinds ? { filter: { attackKind: kinds, ...whileBloodied } } : Object.keys(whileBloodied).length ? { filter: whileBloodied } : {}) };
  }

  // "An ally within 5 squares is hit by an attack"
  const allyHit = /\ban all(?:y|ies)\b[^.]{0,40}?\bwithin (\d+) squares?\b[^.]{0,30}?\bis hit\b/.exec(s)
    ?? /\ban all(?:y|ies)\b[^.]{0,30}?\bis hit\b/.exec(s);
  if (allyHit) {
    // 0.8.314 (Guardian's Counter): this pattern's range is printed ON THE ALLY — "an ally WITHIN 2 SQUARES
    // OF YOU is hit by an attack" — so it is measured to the ally, not to whoever is hitting them. A card
    // whose range sits on the attacker instead (Aegis of Shielding's marked enemy) is authored by hand and
    // leaves `rangeTo` unset, which keeps the attacker.
    const range = allyHit[1] ? parseInt(allyHit[1], 10) : undefined;
    return { when: 'allyHit', who: 'ally', ...(range ? { filter: { range, rangeTo: 'ally' as const } } : {}) };
  }

  if (/\btargeted by an? ranged attack\b|\btargeted by a ranged attack\b/.test(s)) {
    return { when: 'targetedByRanged', who: 'enemy' };
  }

  // `hit points` is not a hit — "drops to 0 hit points" must fall
  // through to the `drops` rule below.
  // S13b: "1 hit point" (singular) is not a hit either.
  // 0.8.318 (round 4): "Your beast companion is hit by an attack within 20 squares of you" (Defensive Posture) — the
  // companion's hit (`allyHit`, the subject the owner's own companion: `subjectCompanion`); it had read as the ranger
  // hit. A second event after it ("… or an enemy enters a square within 5 squares of you", Wild Dash) is not automated,
  // and so is a SPIRIT companion's hit (Infectious Spark): the spirit is a conjuration, and no hit event names it.
  {
    const comp = /^(?:when|whenever|if)?\s*your (beast |animal |spirit )?companion is hit(?: by an? (?:(melee|ranged|close|area) )?attack)?(.*)$/.exec(s.replace(/[.\s]+$/, ''));
    // 0.8.330: the same event said ACTIVELY — "An enemy hits your spirit companion" (Spirit Companion's Shelter), "An enemy
    // hits your spirit companion or an ally within 5 squares of you with a melee attack" (Totem of Thunder's Keeper). The
    // generic "hits" rule below made the OWNER the one hit: the shaman's interrupt answered attacks on the shaman, which
    // the card never names. A spirit companion has no hit event (above), and a second victim is not one event: reported.
    if (!comp && /^(?:(?:when(?:ever)?|each time|if)\s+)?(?:an?|any) (?:adjacent )?(?:enemy|creature)\b[^,]*?\b(?:hits|misses|attacks|damages)\s+your (?:beast |animal |spirit )?companion\b/.test(s)) return null;
    if (comp) {
      const [, sort, kindWord, rawTail] = comp;
      if (sort === 'spirit ') return null;
      const tail = rawTail.trim();
      const within = /^within (\d+) squares? of you$/.exec(tail);
      if (tail && !within) return null;
      return packed('allyHit', 'ally', withBloodied({ subjectCompanion: true, ...(within ? { range: parseInt(within[1], 10), rangeTo: 'ally' as const } : {}), ...(kindWord ? { attackKind: [kindWord as AttackKind] } : {}) }));
    }
  }
  const hitAt = /\bhits?\b(?!\s+points?\b)/.exec(s);
  if (hitAt) {
    // "Whenever Allan hits with his greatsword" — the OWNER is the
    // attacker; "an enemy hits the kobold" makes the owner the target.
    const subject = s.slice(0, hitAt.index);
    // "If the ally chooses to do so and the attack hits" (Bravura Presence),
    // "when an ally hits the target" — an ALLY's own attack hitting. The
    // vocabulary has no event for it yet (Phase 2's ally-attack family); it
    // must not fall through to "an enemy hits me", which opened a window on
    // every hit a warlord took (S1 matrix). Fail loud instead.
    if (/\ball(?:y|ies)\b/.test(subject) && !/\b(?:is|are|was|were|would be|gets?) hit\b/.test(s)) {
      // S2b: "when an ally hits your oath of enmity target", "whenever an ally within 5 squares of you hits with a
      // melee attack" — the ally's own attack hitting is `allyHits` (subject = the ally, other = its target). The
      // Bravura form ("if the ally chooses to do so and the attack hits") names a specific granted attack the
      // event cannot single out: fail loud as before.
      if (/\bchooses to do so\b/.test(s)) return null;
      const f: NonNullable<TriggerDef['filter']> = { ...positionalFilter(subject), ...(kinds ? { attackKind: kinds } : {}) };
      const d = designationIn(s.slice(hitAt.index));
      if (d) f.designated = d;
      return packed('allyHits', 'ally', withBloodied(f));
    }
    const ownerAttacks = actorName != null && selfSubject(subject, actorName) && !/\benem|\ball(?:y|ies)\b/.test(subject);
    // Coverage batch 3 (the known gap of the 0.8.318 monster-heads round): the USER's own hit, read whole — the creature
    // it lands on and what it is made with ("when you hit an adjacent enemy with a melee attack", "whenever you hit a
    // bloodied enemy", "when you hit an undead creature with this weapon", "whenever you hit with a thunder attack or a
    // lightning attack"). Before, only a head that named a POWER read its victim, and every other word after "hit" was
    // read past: the rider answered every hit. A word no filter checks refuses the head (`ownAttackRest`). "You hit or
    // miss …" is the attack whichever way it went (`afterAttack`).
    // "When using a melee or ranged weapon attack power, you hit a creature that is granting combat advantage to you"
    // (Strike from the Shadows): what the attack is made with, said first.
    const usingLead = /^(?:when|whenever|if)\s+using\s+(.+?),\s*you\s*$/.exec(subject.trim());
    if (ownerAttacks && usingLead) {
      const read = ownAttackRest(`${s.slice(hitAt.index).replace(/^hits?\s*/, '')} with ${usingLead[1]}`, { powerTarget: opts.powerTarget });
      return read ? packed('hit', 'self', withBloodied(read)) : null;
    }
    const youSubject = /^(?:(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+)?you\b/.exec(subject.trim());
    if (ownerAttacks && youSubject) {
      const subj = subject.trim().slice(youSubject[0].length).trim();
      let antecedent: NonNullable<TriggerDef['filter']> | null = null;
      const f0: NonNullable<TriggerDef['filter']> = {};
      // "You DO NOT HIT with a paladin encounter attack power" (Relentless Justice) is the use that hit nothing
      // (`missedAll`); it had read as a hit — the opposite of the card.
      if (/^(?:do not|don't|does not|doesn't)$/.test(subj)) {
        const read = ownAttackRest(s.slice(hitAt.index).replace(/^hits?\s*/, ''), { powerTarget: opts.powerTarget, miss: true });
        return read ? packed('missedAll', 'self', withBloodied(read)) : null;
      }
      if (subj) {
        // 0.8.318 (round 4): "When you have combat advantage against your oath of enmity target and hit it with an avenger
        // power" (Censure's Grip) — the advantage and the creature the subject names hold for the creature hit ("it").
        const ca = /^have combat advantage against (.+?) and$/.exec(subj);
        antecedent = ca ? ownVictim(ca[1], {}) : null;
        if (!antecedent) return null;
        f0.requiresCA = true;
      }
      const rest = s.slice(hitAt.index).replace(/^hits?\s*/, '');
      const either = /^or miss(?:es)?\b\s*/.exec(rest);
      const read = ownAttackRest(either ? rest.slice(either[0].length) : rest, { powerTarget: opts.powerTarget, antecedent });
      if (!read) return null;
      return packed(either ? 'afterAttack' : 'hit', 'self', withBloodied({ ...f0, ...read }));
    }
    // Any other subject that names the user ("you succeed on an Intimidate check or hit …", "until the stance ends,
    // whenever you hit …" handed over whole) is two events or a clock this reader does not take: not automated, rather
    // than the plain hit the words after "hit" were read past into.
    if (ownerAttacks && actorName === 'you') return null;
    // S2b: "when an enemy adjacent to you hits you", "when an enemy within 5 squares of you hits you" carry
    // their position; "when an enemy marked by you hits an ally" its mark.
    const pos = ownerAttacks ? {} : positionalFilter(subject);
    const f: NonNullable<TriggerDef['filter']> = { ...pos, ...(kinds ? { attackKind: kinds } : {}) };
    // 0.8.354 (A0vY2cyi): the attack's own words — "an ARCANE attack hits the sentinel", "is hit by a FIRE attack".
    if (!ownerAttacks) {
      const q = attackSubjectWords(s, hitAt.index);
      if (q === null) return null;
      if (q) Object.assign(f, q);
    }
    if (ownerAttacks) {
      const d = designationIn(s.slice(hitAt.index)); if (d) f.designated = d;
      // 0.8.318 (round 4): "When you have combat advantage against your oath of enmity target and hit it with an avenger
      // power" (Censure's Grip) — the advantage and the oath are the subject's, and hold for the creature hit.
      if (/\byou have combat advantage against\b/.test(subject)) f.requiresCA = true;
      const sd = designationIn(subject); if (sd && !f.designated) f.designated = sd;
      // S13a (the matrix's vampire seat): "whenever you hit an enemy with a daily attack power" (the Aberrant Mark
      // feats), "when you hit with an at-will attack power", "with an arcane power" — the power named after the hit
      // is the SAME object grammar the power-use head reads (usage, keyword, class, kind); a power phrase the
      // grammar cannot pick out fails loud rather than firing on every hit, which is what these feats did.
      const withPower = /\bwith ((?:a|an|any|one|your) (?:[a-z-']+ ){0,5}?(?:(?:attack|utility) )?powers?)\b(.*)$/.exec(s.slice(hitAt.index));
      if (withPower) {
        // "using this totem" / "with this weapon" / "through this implement" is the item's own qualifier (S8b): the seat
        // wields the item the power block is printed on, so the qualifier holds and is not a filter.
        const rest = withPower[2].trim().replace(/^(?:using|with|through|via|made with|delivered (?:with|through)|channeled through) (?:this|the) (?:weapon|implement|item|armor|shield|orb|staff|wand|rod|totem|tome|holy symbol|symbol|ki focus)\b\.?/, '').trim();
        // "with an attack power" / "with a power" alone names every hit (a basic attack is an attack power too): no
        // filter. A tail that qualifies the power ("associated with this feat", "that has the fire keyword") goes to
        // the object grammar with it, which names the keyword or fails loud.
        const bare = /^(?:a|an|any|one) (?:attack )?powers?$/.test(withPower[1]) && !/^(?:that|with|associated|having|from|of)\b/.test(rest);
        if (!bare) {
          const pf = powerUseFilterFrom(`uses ${withPower[1]}${rest ? ` ${rest}` : ''}`);
          if (!pf) return null;
          Object.assign(f, pf);
          // 0.8.318 (round 4): these riders answer now (the hit carries the power's keywords and name), so the creature
          // the head says was hit is read as well — or the head is not automated, never wider than the card.
          const victim = hitVictim(s.slice(hitAt.index, hitAt.index + withPower.index).replace(/^hits?\s*/, ''));
          if (!victim) return null;
          Object.assign(f, victim);
        }
      }
    }
    return packed('hit', ownerAttacks ? 'self' : 'enemy', withBloodied(f));
  }

  if (/\ban all(?:y|ies)\b[^.]{0,40}\buses\b/.test(s)) return { when: 'allyUsesPower', who: 'ally' };

  if (/\benters? the aura\b|\bstarts? its turn (?:in|within) the aura\b|\bwithin the aura\b/.test(s)) {
    return { when: 'entersAura', who: 'enemy' };
  }
  if (/\benters? the zone\b/.test(s)) return { when: 'entersZone', who: 'enemy' };

  // S7 (summon.spiritCompanion): "leaves a square adjacent to your spirit companion" (Spirit's Shield) — the
  // adjacency is to the owner's COMPANION, not the owner.
  const nearCompanion = /\badjacent to (?:your|the) (?:spirit|beast|animal) companion\b/.test(s) ? { adjacentToCompanion: true as const } : { adjacent: true as const };
  // w2 (misc.trigger): "An adjacent enemy marked by you moves without shifting (on its turn)" — the mark punishment
  // eight martial attack powers print as their trigger. `markedEnemyMoves` fires once per WALKED step (never on a
  // shift, which has `markedEnemyShifts` of its own) and before the step lands, so the adjacency the sentence names
  // is the square the enemy is leaving. Without the adjacency the rider would answer a marked enemy walking anywhere.
  if (/\bmarked by you\b[^.]{0,40}?\bmoves\b[^.]{0,24}\bwithout shifting\b/.test(s)) {
    const f: NonNullable<TriggerDef['filter']> = { ...positionalFilter(s) };
    if (/\badjacent (?:enemy|creature|foe)\b|\badjacent to you\b/.test(s)) f.adjacent = true;
    // 0.8.353 (O-MOVE-HEADS item 2): a shift is a move (RC p.314), but not for a head that says "without shifting".
    f.notShift = true;
    return packed('markedEnemyMoves', 'enemy', withBloodied(f));
  }
  // 0.8.317 (round 2): "willingly leaves" / "willingly moves away" (Sunsphere, Fettering Aegis, Malicious Shadow) keep
  // the adverb as `willingOnly` on the step events as well, so the print is carried whatever those events come to answer.
  const willing = /\b(?:willingly|voluntarily)\b/.test(s) ? { willingOnly: true as const } : {};
  if (/\bleaves a square adjacent\b|\bmoves away from\b/.test(s)) return { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { ...nearCompanion, ...willing, ...(/\bwithout shifting\b/.test(s) ? { notShift: true as const } : {}) } };
  // 0.8.354 (the census behind `attackOnOwnerHead` — the knight's Battle Guardian: "An enemy subject to your defender aura
  // EITHER SHIFTS OR MAKES AN ATTACK that targets an ally of yours but not you …"): two events of one creature, one card.
  // The attack is the trigger and the shift rides `also`; both halves must read whole on their own, or the head keeps the
  // reading it had (the attack half alone). It had read as an enemy attacking the knight — the one attack the card excludes.
  {
    const two = /^((?:(?:when(?:ever)?|if|each time|every time|any time)\s+)?(?:an?|any|each|one) (?:enemy|creature|foe)\b.*?)\s+(?:either\s+)?(shifts)\s+or\s+((?:makes?|attacks?)\b.+)$/.exec(s.replace(/[.\s]+$/, ''));
    if (two) {
      const a = parseTriggerTextInner(`${two[1]} ${two[3]}`, actorName, ownerName, opts);
      const b = parseTriggerTextInner(`${two[1]} ${two[2]}`, actorName, ownerName, opts);
      if (a && b && !a.notAutomated && !b.notAutomated && !a.also && !b.also && !a.allyHalfNote && !b.allyHalfNote && a.who === 'enemy' && b.who === 'enemy') {
        return { ...a, also: [{ when: b.when, who: b.who, ...(b.filter ? { filter: b.filter } : {}) }] };
      }
    }
  }
  // pass69 team GAP-1: "An enemy MARKED BY YOU is adjacent to you and shifts or makes an attack that does not
  // include you as a target" — Combat Challenge's own trigger, and the shape every defender's mark punishment
  // prints. The branch below reads the shift and DROPS the mark, so the rider answered any adjacent enemy's
  // shift: on a Fighter that burned the one immediate action of the round for nothing. The mark is a filter the
  // engine has (`onlyIfMarkedByMe`), and the event has its own `when` (`markedEnemyShifts`), so both are kept —
  // read before the bare-shift branch, exactly as the `markedEnemyMoves` rule above is.
  if (/\bmarked by you\b/.test(s) && /\bshifts?\b/.test(s)) {
    const f: NonNullable<TriggerDef['filter']> = { ...positionalFilter(s) };
    if (/\badjacent\b/.test(s)) f.adjacent = true;
    return packed('markedEnemyShifts', 'enemy', withBloodied(f));
  }
  // (0.8.354: an enemy "subject to your defender aura" — an aura 1 — is adjacent: the shift half of Battle Guardian.)
  if (/\badjacent\b[^.]{0,40}\bshifts\b|\bshifts\b[^.]{0,40}\badjacent\b|\b(?:subject to|within|in) your defender aura\b[^.]{0,20}\bshifts\b/.test(s)) {
    return { when: 'enemyShiftsFrom', who: 'enemy', filter: nearCompanion };
  }
  // 0.8.351 (O-SIGHT-OA): the END of another creature's move and its TELEPORT, each read whole (subject qualifiers through
  // `subjectFilter`, the object the owner) or not at all.
  //   "An enemy ends its move adjacent to the hengeyokai" (Fox Hengeyokai Wu Jen), "An enemy ends its move adjacent to
  //     you" — the end of the move (`enemyEndsAdjacent`, answered as the move ends). The "moves adjacent" rule below had
  //     read it as each step that lands beside the owner, so a creature walking past answered it mid-walk;
  //   "when an enemy that begins its move adjacent to the larva assassin ends its move" — a finished move of its own judged
  //     where it began (`moved`, adjacent, willing);
  //   "An enemy teleports to a square adjacent to you" — the arrival beside the owner (`enemyMovesAdjacent`, mode teleport:
  //     only a teleport's arrival carries it);
  //   "An enemy that Svarhilda teleported arrives in its new space" — that creature's teleport made by the owner (`moved`,
  //     teleport, `movedByMe`).
  {
    const subj = String.raw`((?:an?|any|each|one) (?:enemy|creature)\b[^,]*?)`;
    const endAdj = new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?${subj}\s+ends? (?:its|his or her|their) move (?:in a square |in a space )?adjacent to ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,4}?|you|it|him|her)\.?$`).exec(s);
    if (endAdj) {
      if (!selfRef(endAdj[2], ownName)) return null;
      const sf = subjectFilter(endAdj[1], ownName);
      if (!sf) return null;
      return packed('enemyEndsAdjacent', 'enemy', withBloodied(sf));
    }
    const began = new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?(an? (?:enemy|creature)) (?:that|who) (?:begins|starts) (?:its|his or her|their) move adjacent to ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,4}?|you|it|him|her) ends (?:its|his or her|their) move\.?$`).exec(s);
    if (began) {
      if (!selfRef(began[2], ownName)) return null;
      return packed('moved', 'enemy', withBloodied({ adjacent: true, willingOnly: true }));
    }
    const tpAdj = new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?${subj}\s+teleports (?:in)?to (?:a|an unoccupied) (?:square|space) adjacent to ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,4}?|you|it|him|her)\.?$`).exec(s);
    if (tpAdj) {
      if (!selfRef(tpAdj[2], ownName)) return null;
      const sf = subjectFilter(tpAdj[1], ownName);
      if (!sf) return null;
      return packed('enemyMovesAdjacent', 'enemy', withBloodied({ ...sf, moveMode: ['teleport'] }));
    }
    const sent = new RegExp(String.raw`^(?:(?:when|whenever|if)\s+)?an? (enemy|creature) (?:that|whom) ((?:the |this )?[a-z'-]+(?: [a-z'-]+){0,4}?|you) (?:has )?teleported arrives (?:in|at) its new (?:space|square)\.?$`).exec(s);
    if (sent) {
      if (!selfRef(sent[2], ownName)) return null;
      return packed('moved', sent[1] === 'enemy' ? 'enemy' : 'any', withBloodied({ moveMode: ['teleport'], movedByMe: true }));
    }
  }
  // w2: a phrase between the verb and its destination — "An enemy moves DURING ITS TURN to a square adjacent to
  // you" (Answer with Steel, Deadly Sidestep, Springback Shot, Unstoppable Assault) — no longer breaks the match.
  // 0.8.330 (Repulsion Armor — "Whenever an enemy moves into an adjacent square"): the square beside the owner said
  // without "to you" — "into an adjacent square", "enters an adjacent square".
  if (/\bmoves?\b[^.]{0,24}?\b(?:to|into) (?:a square adjacent|an adjacent square)\b|\bmoves? adjacent\b|\benters? (?:a square adjacent|an adjacent square)\b/.test(s)) {
    return { when: 'enemyMovesAdjacent', who: 'enemy', ...(willing.willingOnly ? { filter: willing } : {}) };
  }
  if (/\bstands up\b/.test(s)) return { when: 'enemyStandsAdjacent', who: 'enemy' };
  // w2 (misc.trigger): another creature's completed move, named without a destination — "An ally within 5 squares of
  // you moves or shifts" (Shared Momentum). `moved` fires when the move finishes, whatever its mode, and `who`
  // scopes it; the head must END there, so the adjacency rules above keep every sentence that names a destination.
  {
    // 0.8.317 (a user's Warden, Go with the Flow): "An enemy within 5 squares of you
    // that you can see MOVES WILLINGLY." The adverb broke the end anchor and the reaction was never offered.
    // A teleport ANOTHER creature's power made fires `moved`, and (round 2) so does a push, pull, slide or drag —
    // RC: forced movement and teleportation are movement — so the adverb carries `willingOnly` (the mover's own
    // movement only). A plain "moves" answers all of it.
    const mvOther = /^(?:when|whenever|each time|if)?\s*((?:an?|any|each|every|one|the) (?:enemy|ally|creature)\b[^,]*?)\s+(moves?(?: or shifts?)?|ends? (?:its|his or her|their) move|teleports?)(\s+(?:willingly|voluntarily))?\s*\.?\s*$/.exec(s);
    if (mvOther && subjectSide(mvOther[1]) !== 'self') {
      // 0.8.317 (round 2, review): every qualifier of the subject is read (`subjectFilter`) — a monster's own name
      // ("adjacent to the skulker", "marked by the klurichir", "within its reach"), "that you can see" — or the head is
      // not automated: with forced movement answering `moved`, a qualifier read past fired on every push on the map.
      // "Willingly" may stand before the verb ("… and within its reach willingly moves" — Stone Giant), and "ends its
      // move" (Banderhobb Warder) is the creature's own move: both are `willingOnly`.
      const willingBefore = /\s(?:willingly|voluntarily)\s*$/.test(mvOther[1]);
      const phrase = mvOther[1].replace(/\s(?:willingly|voluntarily)\s*$/, '');
      const sf = subjectFilter(phrase, ownName);
      if (!sf) return null;
      // 0.8.351 (O-SIGHT-OA): "… teleports" (Portal Drake) — a finished move of mode teleport.
      const f = withBloodied(/^teleport/.test(mvOther[2]) ? { ...sf, moveMode: ['teleport'] } : sf);
      return packed('moved', subjectSide(phrase), mvOther[3] || willingBefore || /^end/.test(mvOther[2]) ? { ...f, willingOnly: true } : f);
    }
  }

  {
    // S13b (the matrix at 15): the troll spellings — "if the troll is dropped to 0 hit points by an attack that
    // does not deal acid or fire damage" and "whenever an attack that doesn't deal acid or fire damage reduces the
    // troll to 0 hit points" — had fallen through to the generic `attacked` rule, and Troll Healing's own
    // unconsciousness landed on the ATTACKER (three L15 seats "wiped" at full hit points). The passive "is
    // dropped/reduced" and the attack-as-subject "reduces the <owner> to 0" are the owner's own drop.
    // S13b: "if you drop below 1 hit point from this damage" (Child of the Night) — the singular "hit point" had let the
    // `hit` rule above read it as a hit the vampire LANDS; below 1 hit point is the drop. A companion's drop ("if you
    // die or your companion drops below 1 hit point", Fey Beast Tamer) has no event of its own: fail loud.
    // 0.8.293 (rc9DoEu6o1WISaxUNf0m): "You take damage that WOULD reduce you to 0 hit points or fewer"
    // (Embers of Life, an immediate interrupt) is not the drop — it is the hit that is about to cause it. Packed as
    // the defender's own hit window with the `wouldDrop` filter, so the interrupt (spend a surge) lands BEFORE the
    // damage; read as the drop it fired after the owner was already dying and unconscious, where no interrupt can
    // be taken, and the power never showed.
    if (/\b(?:takes?|taking) damage that would (?:reduce|drop) you to 0 hit points\b/.test(s)) return packed('hit', 'enemy', { wouldDrop: true });
    // Coverage batch 2: "you are LOWERED to 0 hit points or fewer" (Trollhide Bracers) is the same drop.
    const dr = /\b(?:drops?|falls?) to 0 hit points\b|\b(?:drops?|falls?) below 1 hit point\b|\b(?:is|are|was|would be) (?:reduced|dropped|lowered) to 0\b|\bdrops? to 0 or fewer\b|\bdies\b/.exec(s)
      ?? /\b(?:attack|damage|hit)\b[^.]{0,60}?\b(?:reduces?|drops?)\s+(?:the\s+|it\s+)?[a-z' -]{0,32}?\s*to 0 hit points\b/.exec(s);
    if (dr && /\bcompanion\b/.test(s)) return null;
    if (dr) {
      // S2b: "when an enemy marked by you drops to 0 hit points", "when an ally within 3 squares is reduced to 0".
      // The attack-as-subject form ("an attack … reduces the troll to 0") keys the side off the attack's OBJECT, the
      // owner's own kind, so the side words are looked for in the whole matched head, not before it.
      const subject = /^(?:attack|damage|hit)\b/.test(dr[0]) ? s.slice(0, dr.index + dr[0].length) : s.slice(0, dr.index);
      // Coverage batch 4: "an ENEMY's attack reduces YOU to 0 hit points" is the owner's drop caused by an enemy, not an
      // enemy's drop (the side word belongs to the cause). No filter here names the cause: refused.
      if (/^(?:attack|damage|hit)\b/.test(dr[0]) && /\b(?:reduces?|drops?)\s+you\b/.test(dr[0]) && /\b(?:enem|all(?:y|ies)\b)/.test(subject)) return null;
      const side = /\ball(?:y|ies)\b/.test(subject) ? 'ally' : /\benem/.test(subject) ? 'enemy' : 'self';
      // 0.8.330 (lane pn-wrong-auto-3, Bladebearer Strangler's Alacrity): "when A CREATURE the strangler has grabbed
      // drops to 0" names another creature with no side word — read as the owner's own drop, the free charge fired
      // when the strangler itself fell. Another creature is not the owner: refused.
      // 0.8.331 (owed from 0.8.330): another creature's drop is ONE event now (`creatureDrops`, every drop fires it). Its
      // subject is read qualifier by qualifier (`subjectFilter`: "within N squares of you", "adjacent to you", "that you
      // can see", "marked by you", a designation); anything left over refuses, as before — "a creature the strangler has
      // grabbed", "a creature within range", "a creature in the burst". "… dies" waits for the death (`died`); "dies
      // WITHIN 5 SQUARES OF YOU" puts the range after the verb.
      const tail = /^(?:attack|damage|hit)\b/.test(dr[0]) ? '' : s.slice(dr.index + dr[0].length);
      const tailRange = /^\s*(?:or fewer\s+)?within (\d+) squares? of you\b/.exec(tail);
      const extra: NonNullable<TriggerDef['filter']> = { ...(/\bdies\b/.test(dr[0]) ? { died: true } : {}), ...(tailRange ? { range: parseInt(tailRange[1], 10) } : {}) };
      if (side === 'self' && /\b(?:a|an|another|any|each)\s+(?:creature|target|character|humanoid|being)\b/.test(subject)) {
        const lead = subject.replace(/^(?:when(?:ever)?|each time|every time|any time|the first time|if|after)\s+/, '').trim();
        const sf = /^(?:a|an|any|each|one)\s+creatures?\b/.test(lead) ? subjectFilter(lead, ownName) : null;
        if (!sf) return null;
        return packed('creatureDrops', 'any', withBloodied({ ...sf, ...extra }));
      }
      const f = side === 'self' ? {} : { ...positionalFilter(subject), ...extra };
      return packed(side === 'ally' ? 'allyDrops' : side === 'enemy' ? 'enemyDrops' : 'drops', 'self', withBloodied(f));
    }
  }
  // w2 (misc.trigger): the active voice — "An enemy damages you" (Sovereign Justice, Crown of Winter) — names the
  // same event as "you take damage"; it had matched no rule at all and the head failed loud. An ally damaging a
  // third creature ("An ally damages a creature adjacent to you", Scorpion Strike) is not this and still fails.
  if (/\b(?:enem(?:y|ies)|creature|foe|attacker)\b[^.]{0,40}?\bdamages? you\b/.test(s) && !/\btakes?\b/.test(s)) {
    return packed('takesDamage', 'self', withBloodied({}));
  }
  {
    // S2b: "you take fire damage", "whenever you take acid, cold, fire, lightning, or thunder damage" carry the type.
    const td = /\btakes?\s+((?:[a-z]+,?\s+(?:(?:or|and)\s+)?)*?)damage\b|\bis damaged\b/.exec(s);
    // Only damage-type words may sit between "takes" and "damage": "takes ongoing damage", "takes half damage"
    // are riders, not this event (fall through, fail loud).
    const words = td?.[1] ? td[1].split(/[\s,]+/).filter(w => w && w !== 'or' && w !== 'and' && w !== 'any') : [];
    if (td && !/\bdeals? damage\b/.test(s) && words.every(w => DAMAGE_TYPES.has(w))) {
      const types = damageTypesInHead(td[1] ?? '');
      // SC2: "An ally within 5 squares of you takes damage from an enemy attack" (Shield of Devotion — three seated
      // sheets; it had read as the OWNER taking damage) — the subject's side and position, as the drop events read them.
      const subject = s.slice(0, td.index);
      const side: TriggerDef['who'] = /\ball(?:y|ies)\b/.test(subject) ? 'ally' : /\benem/.test(subject) ? 'enemy' : 'self';
      // 0.8.330 (lane pn-damage-interrupts — the "you take damage" interrupts are answered now, so a head read wider than
      // printed would spend a card on the wrong damage): a subject that is neither the owner, an ally nor an enemy is
      // another creature the owner controls or rides — "A creature you summoned with an artificer power takes damage"
      // (Aid Artifice), "A mount you are riding is damaged by an attack" (Battle Riding), "A summoned creature you control
      // within 10 squares of you takes damage" (Warded Summons). They had read as the OWNER taking damage. Refused.
      const who0 = subject.replace(/^(?:when(?:ever)?|each time|every time|any time|the first time|the next time|if|after)\s+/, '').trim();
      // A character's card names its owner "you" (the subject must open with it — "you" inside the phrase, "a summoned
      // creature YOU control", is not the owner); a monster's by its name or a pronoun. A head read with no owner named at
      // all ("when the gnome arcanist takes damage") refuses only a phrase that plainly names another creature.
      if (side === 'self' && who0 && !/^you\b/.test(who0)) {
        const other = /\b(?:you (?:control|summoned|are riding|marked)|summoned|mount|companion|familiar|wearer)\b|^(?:an?|any|one|each|the) (?:creature|target)\b/.test(who0);
        const owner = ownName === 'you' ? false : ownName ? selfSubject(who0, ownName) : !other;
        if (!owner) return null;
      }
      // …and damage from something the event cannot tell apart: "from a trap, a hazard, or a fall" (Spelunker's
      // Instincts), "from a poison attack" (Periapt of Proof against Poison), "of a specific type" (Demonward, Link to the
      // Pillars), "of a type that matches the damage type you chose" (Arkhosian Resilience). Read past, any damage answered.
      const tail = s.slice(td.index + td[0].length);
      if (/^\s*(?:from (?:a |an )?(?:trap|hazard|fall|poison)\b|of (?:a|the|one) (?:specific |particular |chosen )?(?:damage )?type\b|of a type\b)/.test(tail)) return null;
      // …and any other "from …" this reading does not know ("from either type of attack" — Primal Swarm; "from a
      // creature's aura"): read past, it answered any damage. Known: an attack ("from an attack", "from an enemy's
      // melee or ranged attack", "from a close or an area attack") and an enemy ("from an enemy").
      const from = /^\s*from\s+(.+?)(?=\s+(?:while|against|that|which|during|on)\b|[,.;]|$)/.exec(tail);
      const ATK = String.raw`(?:(?:an?|any) (?:enem(?:y|ies)(?:'s)? )?|an enemy's )(?:(?:melee|ranged|close|area)(?: or (?:an? )?(?:melee|ranged|close|area))? )?attacks?`;
      if (from && !new RegExp(String.raw`^(?:${ATK}(?: or ${ATK})?|an enemy)$`).test(from[1].trim())) return null;
      const f: NonNullable<TriggerDef['filter']> = { ...(side === 'self' ? {} : positionalFilter(subject)), ...(types.length ? { damageType: types } : {}) };
      if (/\b(?:from|by) (?:a|an) (?:melee|ranged|close|area)\b/.test(s) && kinds) f.attackKind = kinds;
      // Coverage batch 2 (condition.durationSpecial): "takes damage FROM AN ATTACK" (32 Trigger lines — Ashfall Evasion,
      // Bond of Shared Pain, Wolf Trip; "until it takes damage from an attack" — Frozen Shackles) is an attack's damage.
      // The words were read past, so ongoing damage, a zone's or an aura's answered too.
      // 0.8.330: the passive "is damaged BY an attack" (Selfless Sacrifice) is the same.
      if (/\b(?:from|by) (?:an?|any) (?:enemy(?:'s)? )?(?:(?:melee|ranged|close|area) )?(?:or (?:an? )?(?:melee|ranged|close|area) )?attack\b|\bfrom an enemy's attack\b/.test(s)) f.fromAttack = true;
      // 0.8.330: "from an ENEMY's attack" (Keeper's Mantle) — the attacker is the owner's enemy.
      if (/\bfrom (?:an?|any) enem(?:y|ies)(?:'s)?\b/.test(s) && side !== 'enemy') f.byEnemy = true;
      // 0.8.330: "…from an area attack or a ranged attack AGAINST AC OR REFLEX" (Mantis Dodge) — the defense it targets.
      const vsM = /\bagainst (ac|fortitude|reflex|will)(?:,? (?:or|and) (ac|fortitude|reflex|will))?\b/.exec(tail);
      if (vsM) f.vs = [vsM[1], vsM[2]].filter((x): x is string => !!x).map(d => (d === 'ac' ? 'ac' : d === 'fortitude' ? 'fort' : d === 'reflex' ? 'ref' : 'will') as DefenseKey);
      return packed('takesDamage', side, withBloodied(f));
    }
  }
  // 0.8.317 (round 2, review): "An enemy within 5 squares of the zealot attacks an ally of the zealot" (Daggerburg
  // Zealot, Grimlock Ambusher, Spriggan Giantsoul Crusher), "… and does not include the skeleton as a target" (Karkothi
  // Fell Skeleton), "An enemy you have marked attacks an ally" (Elemental Aegis) — the attacker's phrase is read like
  // the "attacks your ally" head's, so its range, adjacency and mark hold. A phrase it cannot read keeps the plain
  // reading below.
  {
    const m = /^(?:when|whenever|if)?\s*((?:an?|any|each|one) (?:enemy|creature|foe)\b[^,]*?)\s+attacks? an ally(?: of ((?:the |this )?[a-z' -]+?|you))?(?: and does not include ((?:the |this )?[a-z' -]+?|you|it) as a target)?$/.exec(s.replace(/[.\s]+$/, ''));
    const sf = m && (!m[2] || selfRef(m[2], ownName)) && (!m[3] || selfRef(m[3], ownName)) ? subjectFilter(m[1], ownName) : null;
    if (m && sf) return packed('allyAttacked', 'ally', withBloodied({ ...sf, ...(subjectSide(m[1]) === 'enemy' ? { byEnemy: true } : {}), ...(m[3] ? { onlyIfNotIncludingMe: true } : {}) }));
  }
  // 0.8.318 (review of 0.8.317 round 2): "… ATTACKS AN ALLY" reaches this line only when the reader above could not take
  // the head whole — a qualifier it cannot check ("moves within 2 squares of the ghoul and attacks an ally of the
  // ghoul", "… and this stormlizard is within 5 squares of at least one other", "… with a melee attack", "… an ally
  // adjacent to you"). Round 2 answers `allyAttacked` in the reaction pass as well as the interrupt pass, so the plain
  // reading fired on every attack on every ally across the map: not automated instead. The bare head keeps it.
  {
    const bareHead = s.replace(/[.\s]+$/, '');
    if (/\battacks? an ally\b/.test(bareHead) && !/\ban all(?:y|ies)\b[^.]{0,40}\b(?:is|are) attacked\b/.test(bareHead)
      && !/^(?:when|whenever|if)?\s*(?:an?|any|each|one) (?:enemy|creature|foe) attacks? an ally(?: of yours)?$/.test(bareHead)) return null;
  }
  // "an ally adjacent to you is attacked by an enemy" — the ally's event, not the owner's.
  if (/\ban all(?:y|ies)\b[^.]{0,40}\b(?:is|are) attacked\b|\battacks? an ally\b/.test(s)) return { when: 'allyAttacked', who: 'ally' };
  {
    // 0.8.317 (round 2): "An enemy attacks YOUR ally" (Avenging Charge, Shield of Vengeance), "A creature within range
    // attacks your ally" (Arrow of Vengeance) — the same ally's event; the catch-all below read them as the OWNER being
    // attacked, so the reaction came up only when the attack was aimed at the owner, which the card never asks for.
    // Review: every qualifier of the attacker's phrase is read (`subjectFilter`), the owner's own name included ("An
    // enemy adjacent to the knight makes an attack" had lost its adjacency and fired on any attack anywhere). A phrase
    // the reader cannot take whole ("An enemy adjacent to the slaad MOVES OR makes an attack" — two events) keeps the
    // reading it had before these heads existed: the per-swing `attacked` below, which fires on the part of the card
    // it can see (an attack on the owner) and never wider.
    const yourAlly = /^(?:when|whenever|if)?\s*(.*?)\s*\battacks? your ally$/.exec(s.replace(/[.\s]+$/, ''));
    const allySf = yourAlly ? subjectFilter(yourAlly[1].replace(/\bwithin range\b/, ' '), ownName) : null;
    if (yourAlly && allySf) {
      return packed('allyAttacked', 'ally', withBloodied({ ...allySf, ...(subjectSide(yourAlly[1]) === 'enemy' ? { byEnemy: true } : {}) }));
    }
    // 0.8.317 (round 2): the WHOLE attack — "An enemy within 5 squares of you makes an attack" (Chastisement), "An
    // enemy within 5 squares of you attacks one or more of your allies" (Call for Vigilance). `attackMade` answers
    // once per use after every target has resolved; as `attacked` they fired per swing, and only on a swing at the
    // owner. The bare spellings only: a head that goes on ("… with a damage type keyword", "… against you") keeps
    // the reading it had. Review: "An ALLY within 5 squares of you makes an attack" is the same event with `who: ally`
    // (it had read as an enemy attacking the owner — the opposite of the card).
    const bare = s.replace(/[.\s]+$/, '');
    // 0.8.354 (the census behind `attackOnOwnerHead`): the same whole attack with its kind or keyword said — "An enemy
    // within 2 squares of you makes a MELEE attack" (Anticipation Tactics), "… makes a CLOSE OR AREA attack", "… makes a
    // FEAR attack" — and the bare verb ("when any enemy attacks"). They had read as the per-swing attack on the OWNER.
    const made = /^(?:when|whenever|if)?\s*((?:an?|any|each|one) (?:enemy|creature|foe|ally)\b[^,]*?)\s+(?:makes? an? (?:([a-z, -]+?) )?attack|(attacks))$/.exec(bare);
    const madeSf = made ? subjectFilter(made[1], ownName) : null;
    // What the attack is: its kind(s), and any other word as `attackPhraseFilter` reads it (a word no filter checks, or a
    // creature's name in the phrase, leaves the head to the rules below).
    const madeWords = made?.[2]?.trim() ?? '';
    const madeKinds = ATTACK_KINDS.filter(k => new RegExp(`\\b${k}\\b`).test(madeWords));
    const madeQ = madeWords && !/^(?:(?:an?|or|and|melee|ranged|close|area)[\s,]*)+$/.test(madeWords) ? attackPhraseFilter(madeWords) : {};
    const madeWhat: NonNullable<TriggerDef['filter']> | null = madeQ ? { ...(madeKinds.length ? { attackKind: madeKinds } : {}), ...madeQ } : null;
    // (An ALLY's attack keeps the one spelling 0.8.317 gave it — the bare "makes an attack"; with a kind or as a bare
    // verb it is refused below, as it was: `fix-0.8.330-review-fixes-1`.)
    const madeAllyMore = !!made && subjectSide(made[1]) === 'ally' && (!!madeWords || !!made[3]);
    if (made && madeSf && madeWhat && !madeAllyMore) {
      const side = subjectSide(made[1]);
      return packed('attackMade', side === 'any' ? 'any' : side === 'ally' ? 'ally' : 'enemy', withBloodied({ ...madeSf, ...madeWhat }));
    }
    // An ALLY's attack has no per-swing reading to fall back to (it is not an attack on the owner): not automated.
    if (made && subjectSide(made[1]) === 'ally') return null;
    const allies = /^(?:when|whenever|if)?\s*((?:an?|any|each|one) (?:enemy|creature|foe)\b[^,]*?)\s+attacks? one or more of your allies$/.exec(bare);
    const alliesSf = allies ? subjectFilter(allies[1], ownName) : null;
    if (allies && alliesSf) {
      return packed('attackMade', subjectSide(allies[1]) === 'any' ? 'any' : 'enemy', withBloodied({ ...alliesSf, targetsIncludeAlly: true }));
    }
  }
  // 0.8.285 (four delve reports on one seed): "If THE ATTACK already slows the enemy, you instead
  // slide the enemy 2 squares" (Crack the Mountain), "If the attack already dazes the enemy, it instead deals 5
  // extra damage" (Dazing Fist) — the head's subject is the attack the PREVIOUS sentence named (the monk's own
  // daily hit), so it is an alternative rider, not an event. The catch-all below read the word "attack" as
  // "an enemy attacks you" and the monk slid and dealt 5 damage to every creature that swung at it, which
  // killed a level 15 minion per opportunity attack. A head led by the attack/power/hit itself fails loud.
  if (/^(?:if|when|whenever|and if|but if)?\s*(?:the|this|that) (?:attack|power|hit|damage)\b/.test(s)) return null;
  // Coverage batch 4: "When an enemy's attack REDUCES YOU TO 0 OR FEWER hit points" (Death Reprisal) names the attack's
  // OUTCOME, a drop, which the drop reader above does not take in this spelling; the catch-all below read it as any
  // enemy attack on the owner (its body — "+2 to attack rolls against that enemy" — would have fired on every swing).
  if (/\battacks?\b[^,]*?\b(?:reduces?|drops?|lowers?)\s+(?:you|him or her|it|the [a-z' -]+?)\s+(?:to|below)\s+(?:0|1)\b/.test(s)) return null;
  // 0.8.331 (5q7iSrscb83CUyYVhOXR #8 — Holy Symbol Expertise: "When you attack an enemy with an implement
  // attack using a holy symbol, …"): the OWNER's own attack is the use of the power (`usedPower`, fired before its rolls),
  // scoped by the attack the head names. The catch-all below reads "attacks" as "an enemy attacks you" — the opposite
  // event — and 42 heads led by "you attack" had fired whenever an enemy swung at the owner; a head this reader does
  // not take now fails loud.
  {
    const own = /^(when|whenever|each time|every time|the next time|the first time)\s+you\s+(?:attack|make an attack against)\s+(?:an?|any|one)\s+(?:enemy|creature|target)(?:\s+with\s+(?:an?|your)\s+(?:(melee|ranged|close|area)\s+)?(?:(weapon|implement)\s+)?attack(?:\s+power)?(?:\s+using\s+(?:an?|your)\s+(holy symbol|rod|staff|wand|orb|totem|tome|ki focus))?|\s+(?:with|using)\s+(?:the|this|your|an?)\s+(holy symbol|rod|staff|wand|orb|totem|tome|ki focus))?$/.exec(s.replace(/[.\s]+$/, ''));
    if (own) {
      // An attack power only (`fromAttack`: the use carries an attack id). "… with the Wand" (Wand of Orcus) names the
      // implement the attack is made through.
      const f: NonNullable<TriggerDef['filter']> = { fromAttack: true };
      if (own[2]) f.attackKind = [own[2] as AttackKind];
      const implement = own[4] ?? own[5];
      if (own[3] || implement) f.keyword = [implement ? 'implement' : own[3]];
      if (implement) f.implementType = [implement];
      // 0.8.331 review (fix-grammar-1003 #6): "The next time you attack …" / "The first time …" answers once (the
      // grammar's one-use reading of the lead, as the target-trigger readers have it).
      if (/^the (?:next|first) time$/.test(own[1])) f.oncePerEncounter = true;
      return packed('usedPower', 'self', f);
    }
    // 0.8.331 review (#6): "The next time you attack …" (Ardent Vow, Righteous Indignation) had fallen to the catch-all
    // below and answered the next ENEMY attack on the owner.
    if (/^(?:when(?:ever)?|if|each time|every time|after|the next time|the first time)\s+you\s+(?:attack|make an attack against|target)\b/.test(s)) return null;
  }
  // 0.8.331 (lane items-owed-1003 — Hidden Strike: "You make an attack"): the OWNER making an attack is its own attack
  // (`attackMade`, who self, after the attack), never the owner attacked. The catch-all below read the word "attack" and
  // answered every enemy's swing at the hero (Hidden Strike, Inevitable Strike's "You make a melee weapon attack roll",
  // the Ring of the Radiant Storm's "You attack an enemy with an encounter lightning or radiant power and miss every
  // target"). Only the bare head is read; one that goes on (a roll, a power, a miss) is reported. A head that names the
  // attack's kind ("Use this power when you make a melee attack" — Storm Gauntlets, the elemental ki focuses) is the
  // moment to CHANGE that attack ("Change the damage type dealt by that attack", "On a hit, deal an extra 3d6"), which
  // an event after the attack cannot do: reported too.
  {
    const own = /^(?:(when(?:ever)?|each time|every time|if|after|the next time|the first time)\s+)?you\s+make\s+an\s+attack\s*\.?$/.exec(s);
    if (own) return packed('attackMade', 'self', /^the (?:next|first) time$/.test(own[1] ?? '') ? { oncePerEncounter: true } : {});
    // 0.8.353 (O-ITEMS2 — Ghost Dance Weapon: "Whenever you make an attack with this weapon …"): the owner's attack with the
    // item's own weapon (`OWN_ITEM_WEAPON`, bound to the item's name by the item compiler).
    if (/^(?:(?:when(?:ever)?|each time|every time|if|after)\s+)?you\s+make\s+an\s+attack\s+(?:with|using)\s+this\s+weapon\s*\.?$/.test(s)) return packed('attackMade', 'self', { weaponOnly: true, weaponName: [OWN_ITEM_WEAPON] });
    if (/^(?:(?:when(?:ever)?|each time|every time|if|after|the next time|the first time)\s+)?you\s+(?:make|makes|attack)\b[^.]*\battacks?\b/.test(s) || /^(?:(?:when(?:ever)?|each time|every time|if|after|the next time|the first time)\s+)?you\s+attack\b/.test(s)) return null;
  }
  {
    const verb = /\battacks?\b|\bis targeted\b/.exec(s);
    if (verb) {
      // 0.8.307: the head's own scope, read off the SUBJECT (the words before the attack verb) so an adjacency
      // said of the attack's victim is not mistaken for one said of the attacker: "an enemy adjacent to the
      // hyena makes an attack that doesn't include it as a target" is adjacent AND excludes the owner.
      const subject = s.slice(0, verb.index);
      // 0.8.330 (review fix A2): this catch-all reads "an enemy attacks you". A head whose subject is a TRAP or a HAZARD
      // ("A trap or a hazard makes a melee or a ranged attack roll against you" — Trap Sense) or an ALLY ("An ally within
      // the burst is targeted by a close burst attack that does not include you" — Dragon Flame Sacrifice) names another
      // event; read as any enemy's attack on the owner, the card's "+4 to all defenses against the attack" answered every
      // orc's club. Refused (the card's note says so). An ally-led head the exclusion reader below takes ("… is targeted by
      // an attack that does not include you as a target" — Sheltering Storm) keeps the reading it had.
      if (/\b(?:traps?|hazards?)\b/.test(subject)
        || (/^(?:when(?:ever)?|if|each time|every time)?\s*(?:an?|one|any|each|your) (?:adjacent )?all(?:y|ies)\b/.test(subject) && !excludesSelfFromTargets(s, actorName, true))) return null;
      // 0.8.354: the attack's kind is read off the attack, not off where its maker stands ("an enemy within your MELEE
      // REACH moves without shifting or makes a RANGED attack" had read as a melee or a ranged attack).
      const kindsHere = attackKindsIn(s.replace(/\b(?:melee|ranged) (?:reach|range)\b/g, ' '));
      const f: NonNullable<TriggerDef['filter']> = { ...positionalFilter(subject), ...(kindsHere ? { attackKind: kindsHere } : {}) };
      if (adjacentToSelf(subject, actorName) || /^(?:(?:when(?:ever)?|if|each time|every time|any time)\s+)?(?:an?|any|each|one|the) adjacent\b/.test(subject.trim())) f.adjacent = true;
      // The exclusion is not a filter ON `attacked`: the owner of an `attacked` trigger IS one of the attack's
      // targets, so the sentence names a different event — an enemy near the owner swinging at somebody else.
      if (excludesSelfFromTargets(s, actorName)) {
        f.onlyIfNotIncludingMe = true;
        return packed('enemyAttacksOther', 'enemy', f);
      }
      // 0.8.354 (riuKjlpJEecMynGdq2rK — Resplendent Gloves' "If it's an illusion attack, …" handed combat advantage
      // to every enemy that swung at the wearer): this rule is "an enemy attacks you", and it used to take ANY head with the
      // word "attack" in it. `attackOnOwnerHead` holds it to heads that say that.
      // (A monster's trait sentence names its monster through `actorName`, its power head through `ownerName`.)
      const keep = attackOnOwnerHead(s, ownWords ?? (ownName && ownName !== 'you' ? ownerNameWords(ownName) : null), !ownName);
      if (!keep) return null;
      // A subject that is one creature in particular — "the target", "the primary target", "that enemy" — is the creature
      // the power was used on, which only a power's own line can bind (`onlyActor`, as the retaliation heads do). Anywhere
      // else the head is refused: read as any enemy it answered every attacker ("whenever THE TARGET … attacks you or an
      // ally" — True Nemesis — gave its secondary attack against whoever swung at the paladin).
      const who = subject.replace(/^(?:once per (?:round|turn|encounter),?\s+)?(?:(?:when(?:ever)?|if|each time|every time|any time|after|the first time|the next time)\s+)?/, '').trim();
      const bound = /^(?:the (?:primary |secondary |original )?target|that target|that enemy|the enemy|that creature|the creature|the triggering (?:enemy|creature))\b/.test(who);
      if (bound && !opts.powerTarget) return null;
      if (bound) f.onlyActor = 'target';
      // …and what the attack IS, where the head says ("you are targeted by a NECROTIC attack", "a LIGHTNING attack targets
      // you", "an enemy attacks YOUR WILL") — its keyword or the defense it targets, which the event carries (`keywords`,
      // `vs`). A word no filter checks refuses the head, as for a hit (`attackPhraseFilter`).
      {
        const words = /\b(?:targeted by|the target of) (?:an?|any) ([a-z, -]+?) attacks?\b/.exec(s)?.[1]
          ?? /\bmakes? (?:an?|any) ([a-z, -]+?) attacks?\b/.exec(s)?.[1]
          ?? /^(?:(?:when(?:ever)?|if|each time|every time|any time|after)\s+)?(?:an?|any|each) (?:enemy )?([a-z, -]+?) attacks?(?: rolls?)? (?:targets?|is made against|includes)\b/.exec(s)?.[1];
        if (words) {
          const q = attackPhraseFilter(words);
          if (q === null) return null;
          if (q) Object.assign(f, q);
        }
        const DEF: Record<string, DefenseKey> = { ac: 'ac', 'armor class': 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };
        const vs = /\b(?:attacks?|against|targets?) (?:your|its) ((?:ac|armor class|fortitude|reflex|will)(?:(?:,? or|,? and|,) (?:your |its )?(?:ac|armor class|fortitude|reflex|will))*)(?: defenses?)?(?=[.,;]|\s|$)/.exec(s);
        if (vs) f.vs = [...new Set((vs[1].match(/armor class|ac|fortitude|reflex|will/g) ?? []).map(d => DEF[d]))];
        // "… with a damage type keyword" (Energy Disruption), "… that has a damage keyword": any one of the damage types;
        // any other keyword tail is a word this rule does not check — refused.
        const tail = /\b(?:with|that has|that have|having) (?:an?|the) ([a-z -]+?) keywords?\b/.exec(s);
        if (tail && /^damage(?: type)?$/.test(tail[1].trim())) { if (!f.keyword) f.keyword = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder']; }
        else if (tail) {
          const q = attackPhraseFilter(tail[1].trim());
          if (!q || !q.keyword) return null;
          f.keyword = q.keyword;
        }
      }
      // The power's target attacking ANYBODY ("the next time the target makes an attack"): its whole attack, once.
      if (bound && keep === 'none') return packed('attackMade', 'enemy', f);
      return packed('attacked', 'enemy', f);
    }
  }
  // S2b: "at the start of each of your turns", "at the end of each of its turns" name the same clock.
  // S6 (stance.entry / stance.aura): "an enemy starts its turn adjacent to you" (Rain of Steel), "any creature
  // that starts its turn within 2 squares of you" — the SUBJECT's turn, scoped by its side and position.
  {
    const other = /^(?:when|whenever|each time|if)?\s*((?:an?|any|each|every|one|the) (?:enemy|ally|creature)\b[^,]*?)\s+(?:that\s+)?(?:starts|begins)\s+(?:its|his or her|their)\s+turn\s*((?:adjacent to you|within \d+ squares? of you)?)/.exec(s);
    if (other && subjectSide(other[1]) !== 'self') {
      const f = positionalFilter(`${other[1]} ${other[2]}`);
      return packed('startOfTurn', subjectSide(other[1]), withBloodied(f));
    }
  }
  // S13a (the matrix's vampire seat): a turn boundary whose head goes on — "if you end your turn in direct sunlight
  // and lack a protective covering…" (Child of the Night), "when you start your turn adjacent to an enemy" — narrows
  // the moment to a state the engine cannot read; the head fails loud instead of firing every turn (the vampire
  // took the sunlight's 5 radiant, doubled by its own vulnerability, and was weakened at the end of every turn).
  const turnTail = (m: RegExpExecArray): string => s.slice(m.index + m[0].length).replace(/^[\s,;:]+|[\s,.;:]+$/g, '');
  {
    const st = /\bstart of (?:each of )?(?:its|the|his|her|your|their)[^.]{0,20}turns?\b|\bstarts? (?:its|his|her|your|their) turn\b/.exec(s);
    if (st) return turnTail(st) ? null : { when: 'startOfTurn', who: 'self' };
  }
  // S6 (condition.markMulti): "whenever you mark an enemy" (Deneith Mark), "when you mark an enemy" (Ring of Uncanny Judgment).
  if (/\byou marks? (?:an?|any|the|one|each) (?:enemy|creature|target|foe)\b/.test(s)) return { when: 'markedEnemy', who: 'self' };
  {
    const et = /\bend(?:s)? (?:its|the|his|her|your|their)[^.]{0,20}turns?\b|\bend of (?:each of )?(?:its|the|his|her|your|their)[^.]{0,20}turns?\b/.exec(s);
    if (et) return turnTail(et) ? null : { when: 'endOfTurn', who: 'self' };
  }
  if (/\bstart of (?:the|each|an|any) encounter\b|\brolls? initiative\b|\bwhen you roll initiative\b/.test(s)) return { when: 'startOfEncounter', who: 'self' };
  return null;
}

/**
 * 0.8.331 (owed since 0.8.330's `actionPointCost`): the PURPOSE an action-point head names after "spend(s) an action
 * point" — the tail, lowercase. Corpus (feats, features, paths, destinies; 2026-10-03): "to take an extra action" 378,
 * "to make an attack" 88, "to make an extra attack" 18, "to use a(n) <kind> (attack) power" ~12, "… and the attack hits"
 * ~10, "to make a melee / ranged / close blast attack" ~8.
 *   undefined — no purpose the engine distinguishes ("to take an extra action", "to gain an extra action", none): the
 *               spend itself answers, as before;
 *   { when: 'spendActionPoint', filter.apSpentOn } — the use of the action the point bought ("to make an attack",
 *               "to make a melee attack", "to use an arcane attack power");
 *   { when: 'hit' | 'missed', filter.apAttack } — that attack's hit or miss ("… and the attack hits", "… that hits");
 *   null      — a purpose the filters cannot carry ("to make an attack with an alchemical item", "to charge"): loud.
 */
function apPurposeOf(tail: string, side: TriggerDef['who']): { when: TriggerWhen; filter: NonNullable<TriggerDef['filter']> } | null | undefined {
  const t = tail.replace(/[.,;:]+$/, '').trim();
  if (!t || /^to (?:take|gain|make) (?:an? )?(?:extra |additional )?(?:standard )?actions?$/.test(t)) return undefined;
  if (!/^to\b/.test(t)) return undefined;
  const atk = /^to (?:take an extra action to )?(?:(?:make|take) (?:an? |one )?(?:extra |additional )?((?:(?:melee|ranged|close|area|basic|weapon|implement|or|an?)\s+)*)attack(?: roll)?|attack)\b(.*)$/.exec(t);
  if (atk) {
    const filter: NonNullable<TriggerDef['filter']> = {};
    const words = (atk[1] ?? '').trim().split(/\s+/).filter(Boolean);
    const kinds = words.filter(w => ['melee', 'ranged', 'close', 'area'].includes(w)) as AttackKind[];
    if (kinds.length) filter.attackKind = kinds;
    if (words.includes('basic')) filter.basic = kinds.length === 1 && (kinds[0] === 'melee' || kinds[0] === 'ranged') ? kinds[0] : 'any';
    if (words.includes('weapon')) filter.weaponOnly = true;
    if (words.includes('implement')) filter.keyword = ['implement'];
    let rest = atk[2].trim();
    // "… with an arcane power" (Bewitching Action), "… with a psionic power" (Time-Lapse): the power's keywords;
    // "… with a light blade" (Razor Action): the weapon's group.
    const withPower = /^with (an? (?:[a-z-]+ )+?power)\b\s*(.*)$/.exec(rest);
    if (withPower) {
      const pf = powerUseFilterFrom(`uses ${withPower[1]}`);
      if (!pf) return null;
      Object.assign(filter, pf);
      rest = withPower[2].trim();
    } else {
      const withWeapon = /^with an? (light blade|heavy blade|axe|hammer|mace|pick|polearm|spear|staff|flail|bow|crossbow|sling)\b\s*(.*)$/.exec(rest);
      if (withWeapon) { filter.weaponGroups = [withWeapon[1]]; rest = withWeapon[2].trim(); }
    }
    if (!rest) return { when: 'spendActionPoint', filter: { ...filter, apSpentOn: 'attack' } };
    // The owner's own AP attack and its outcome: "… and (the|that|this) attack hits", "… that hits", "… which hits",
    // "… and hit at least one target with that attack", "… and you hit with this attack".
    const outcome = /^(?:and (?:the|that|this) (?:extra )?attack|and(?: you)?|that|which)\s+(hits|misses|hit|miss)(?: (at least one target|one or more targets))?(?: with (?:that|this|the) attack)?$/.exec(rest);
    if (outcome && side === 'self') return { when: /^hit/.test(outcome[1]) ? 'hit' : 'missed', filter: { ...filter, apAttack: true, ...(outcome[2] ? { oncePerAttack: true } : {}) } };
    return null;
  }
  const pw = /^to use (.+)$/.exec(t);
  if (pw) {
    // "to use an attack power" / "to use a power": any attack (power) the point's action is used for.
    if (/^(?:an?|any|one|your)\s+(?:attack\s+)?powers?$/.test(pw[1].trim())) return { when: 'spendActionPoint', filter: { apSpentOn: /\battack\b/.test(pw[1]) ? 'attack' : 'power' } };
    const pf = powerUseFilterFrom(`uses ${pw[1]}`);
    if (!pf) return null;
    return { when: 'spendActionPoint', filter: { ...pf, apSpentOn: /\battack powers?\b/.test(pw[1]) ? 'attack' : 'power' } };
  }
  return null;
}

/**
 * 0.8.331 (lane items-owed-1003 — the 0.8.330 owed item "implement own-item triggers unscoped"): an IMPLEMENT item's
 * trigger names the attack made THROUGH it — "You hit a target with an attack using this rod" (Ironscar Rod), "with an
 * attack using this orb", "through this totem", "When using this tome as your implement, …" (~1,400 item rows print the
 * qualifier). The readers had dropped the words as "the item's own qualifier, which holds", so the trigger answered every
 * attack of its kind, made through any implement or with a weapon. The qualifier now carries the own-item marker in
 * `filter.weaponName` (`OWN_ITEM_WEAPON`), which the item compiler binds to the item's name (`bindOwnItemWeapon`); the
 * engine matches it against the implement the attack was made through (an implement attack's payload names the implement
 * as its `weaponName` / `weaponEnchantment`) or the item swung as a weapon (a staff). Unbound (not an item's card), the
 * marker constrains nothing — the old reading. An event whose payload carries no facts of the attack (a kill, a bloodying,
 * an attack that missed every target) cannot be held to the implement: the head is reported.
 * Returns `undefined` when the head names no own implement.
 */
const OWN_IMPLEMENT_QUAL = /,?\s*\b(?:using|that uses?|with|through|via|made with|delivered (?:by|through|with)|channeled through)\s+(?:this|the)\s+(?:implement|orb|staff|wand|rod|totem|tome|holy symbol|symbol|ki focus)\b(?:\s+as\s+(?:an|your)\s+implement)?\s*,?/i;
/** 0.8.331: "an attack (made) with this orb hits / misses" — the subject is the owner's attack through its own implement. */
const OWN_IMPLEMENT_SUBJECT = /\b(?:an?|your)\s+attack\s+(?:made\s+)?((?:using|with|through|via|made with|delivered (?:by|through|with)|channeled through)\s+(?:this|the)\s+(?:implement|orb|staff|wand|rod|totem|tome|holy symbol|symbol|ki focus))\s+(hits|misses)\b/i;
const ATTACK_FACT_EVENTS = new Set<TriggerWhen>(['hit', 'crit', 'missed', 'madeAttackRoll', 'afterAttack', 'attackMade', 'usedPower', 'missedAll', 'movesCreature', 'selfKills', 'bloodiesEnemy', 'strikerDamage']);
function ownImplementHead(raw0: string, parse: (t: string) => ParsedTrigger | null): ParsedTrigger | null | undefined {
  // "Use this power when an attack made with this implement hits" (Feyswarm Staff), "… when an attack with this orb misses"
  // (Orb of Crimson Commitment): the attack named by its implement is the owner's — it had read as an ENEMY's attack on
  // the owner hitting or missing. Said as the owner's hit or miss.
  const raw = raw0.replace(OWN_IMPLEMENT_SUBJECT, (_x, q: string, v: string) => `you ${/^hits$/i.test(v) ? 'hit' : 'miss'} with an attack ${q}`);
  const m = OWN_IMPLEMENT_QUAL.exec(raw);
  if (!m) return undefined;
  const rest = `${raw.slice(0, m.index)} ${raw.slice(m.index + m[0].length)}`.replace(/^\s*(when|whenever|if)\s*,?\s*(?=you\b)/i, '$1 ').replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1').trim();
  const parsed = parse(rest);
  if (!parsed || parsed.notAutomated) return parsed;
  if (!ATTACK_FACT_EVENTS.has(parsed.when) || (parsed.who && parsed.who !== 'self')) return null;
  const names = (parsed.filter?.weaponName ?? []).filter(x => x !== OWN_ITEM_WEAPON);
  return { ...parsed, filter: { ...parsed.filter, weaponName: [...names, OWN_ITEM_WEAPON] } };
}
