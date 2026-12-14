/**
 * 0.8.348 (lane D-TRAITS) — racial-trait, class-feature and item sentences the delve used to ignore, read by
 * `compileFeature` before its generic grammar. Each reader takes ONE prepared sentence and returns what it carries (a
 * feature flag the engine reads off `Passives.features`, a weapon property for a named weapon) plus the sheet line's
 * note, or null when the sentence is not its shape. Kept out of compileFeature.ts so concurrent lanes merge cleanly.
 */
import type { Modifier, Predicate, WeaponInfo } from './types.js';
import { SPLIT_AFTER_DOT_BANG_QUERY } from '../rules/lookbehindFree.js';

/** The feature flag the engine reads (effects.ts `startDying`): "you can choose to be dazed, instead of falling unconscious". */
export const CONSCIOUS_WHILE_DYING_FLAG = 'consciousWhileDying';

export interface TraitSentenceReading {
  /** A `Passives.features` flag to add. */
  flag?: string;
  /** What the sheet line says the sentence does. */
  note: string;
}

/**
 * The revenant's Unnatural Vitality (Dragon 376 / Heroes of Shadow): "When you drop to 0 hit points or fewer and are
 * subjected to the dying condition, you can choose to be dazed, instead of falling unconscious. You make death saving
 * throws as normal, and if you fail one, you fall unconscious instead of being dazed." The first sentence is the flag; the
 * second restates what the engine then does with it (death saves as normal; a failed one drops the creature unconscious).
 */
export function consciousWhileDyingSentence(sentence: string): TraitSentenceReading | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  if (/^when you (?:drop|fall) to 0 hit points or fewer\b.*\byou (?:can|may) choose to be dazed,? instead of falling unconscious$/i.test(s)) {
    return { flag: CONSCIOUS_WHILE_DYING_FLAG, note: 'at 0 hit points or fewer you stay conscious and dazed while dying (your choice when you drop; the engine and the brain choose it)' };
  }
  if (/^you make death saving throws as normal,? and if you fail one,? you fall unconscious instead of being dazed$/i.test(s)) {
    return { note: 'death saving throws as normal; a failed one drops you unconscious' };
  }
  return null;
}

/** 0.8.362 (E2, a user's revenant — 5HGIt2Ib): an action a conscious dying creature takes on top of the dazed one
 *  (`consciousDyingExtra:move:<feat>`, `consciousDyingExtra:minor:<feat>`; 0.8.363 added the feat). Read by the turn
 *  budget and the dazed count. */
export const CONSCIOUS_DYING_EXTRA_PREFIX = 'consciousDyingExtra:';
/** 0.8.362 (E2): failed death saving throws a conscious dying creature takes before it falls unconscious
 *  (`consciousDyingFallsAt:2` — Fierce Vitality), or never (`consciousDyingFallsAt:never` — Unkillable). */
export const CONSCIOUS_DYING_FALLS_AT_PREFIX = 'consciousDyingFallsAt:';

/**
 * 0.8.362 (E2, 5HGIt2Ib: "The bonus actions of Death's Quickening and Ghostly Vitality were not available
 * while below 0 hp"). The revenant feats that extend Unnatural Vitality, read off their printed sentence:
 *   Death's Quickening: "If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality,
 *     you can take a minor action in addition to the standard action Unnatural Vitality allows."
 *   Ghostly Vitality: "… you can take a move action and a minor action in addition to the standard action …"
 *   Fierce Vitality: "… you can remain conscious until you fail two death saving throws."
 *   Unkillable (class feature): "Your Unnatural Vitality racial feature allows you to stay conscious until you die."
 * Each returns the flags the engine reads (`Passives.features`); null for any other sentence.
 */
export function consciousDyingExtensionSentence(sentence: string, source?: string): { flags: string[]; note: string } | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const head = /^(?:if|when) you (?:drop|fall|are reduced) to 0 (?:or fewer hit points|hit points or fewer) and (?:you )?choose to (?:remain|stay) conscious (?:due to|because of|with|through) (?:your )?unnatural vitality,? you (?:can|may) (.+)$/i.exec(s);
  if (head) {
    const rest = head[1];
    const acts = /^take (an? (?:move|minor) action(?:,? and an? (?:move|minor) action)?) in addition to the standard action (?:your )?unnatural vitality allows(?: you)?$/i.exec(rest);
    if (acts) {
      const kinds = [...new Set([...acts[1].matchAll(/\b(move|minor) action/gi)].map(m => m[1].toLowerCase()))];
      // 0.8.363 (E, IAPhojSU): the flag names its feat, so two feats' minor actions are two flags (counted by
      // conditions.ts `consciousDyingExtraActions`), not one string deduplicated into a single minor action.
      const tag = source?.trim() ? `:${source.trim()}` : '';
      return { flags: kinds.map(k => `${CONSCIOUS_DYING_EXTRA_PREFIX}${k}${tag}`), note: `while conscious and dying (Unnatural Vitality) you also take ${kinds.map(k => `a ${k} action`).join(' and ')} on your turn, on top of the one action the daze allows (or the normal turn once the daze is gone)` };
    }
    const falls = /^(?:remain|stay) conscious until you fail (two|three|2|3) death saving throws$/i.exec(rest);
    if (falls) {
      const n = /^(?:two|2)$/i.test(falls[1]) ? 2 : 3;
      return { flags: [`${CONSCIOUS_DYING_FALLS_AT_PREFIX}${n}`], note: `while conscious and dying (Unnatural Vitality) you fall unconscious only on your ${n === 2 ? 'second' : 'third'} failed death saving throw` };
    }
    return null;
  }
  if (/^your unnatural vitality(?: racial (?:feature|trait))? (?:allows|lets) you (?:to )?(?:stay|remain) conscious until you die$/i.test(s)) {
    return { flags: [`${CONSCIOUS_DYING_FALLS_AT_PREFIX}never`], note: 'while conscious and dying (Unnatural Vitality) a failed death saving throw no longer drops you unconscious' };
  }
  return null;
}

/**
 * 0.8.362 (E2, 5HGIt2Ib: "The insubstantial status of Ghostly Vitality was not applied while below 0 hp").
 * "While you have 0 or fewer hit points, you gain insubstantial." (Ghostly Vitality), "While you are at 0 hit points or
 * fewer, you are insubstantial." (Psionic Discorporation). The flag names the condition; the engine lays it when the
 * creature drops (`startDying`) and lifts it with the dying condition (`wakeUp`).
 */
export const WHILE_DYING_CONDITION_PREFIX = 'whileDyingCondition:';
export function whileDyingConditionSentence(sentence: string): TraitSentenceReading | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^while you (?:have 0 (?:or fewer hit points|hit points or fewer)|are at 0 hit points or fewer|are at 0 or fewer hit points),? you (?:gain|are|become|have) (insubstantial|phasing)$/i.exec(s);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  return { flag: `${WHILE_DYING_CONDITION_PREFIX}${kind}`, note: `${kind} while you are at 0 hit points or fewer (laid when you drop, lifted when you are healed above 0)` };
}

/**
 * 0.8.362 (E2, 5HGIt2Ib: "The saving throw against daze that Superior Will grants did not happen").
 * "In addition, if you are dazed or stunned, you can make a saving throw at the start of your turn to end that effect,
 * even if the effect doesn't normally end on a save." — a start-of-turn save against each named condition on the
 * creature, save-ends or not (`startTurnSave:dazed`, `startTurnSave:stunned`; engine/turns.ts `startOfTurnConditionSaves`).
 */
export const START_TURN_SAVE_PREFIX = 'startTurnSave:';
export function startTurnConditionSaveSentence(sentence: string): TraitSentenceReading & { flags: string[] } | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').replace(/^in addition,?\s+/i, '');
  const m = /^(?:if|when|while|whenever) you are (dazed|stunned|dominated)(?:,? or (dazed|stunned|dominated)|,? (dazed|stunned|dominated),? or (dazed|stunned|dominated))?,? you (?:can|may) make a saving throw at the start of your turn to end (?:that|the|this) (?:effect|condition)(?:,? even if (?:the|that) (?:effect|condition) (?:doesn't|does not|wouldn't|would not) (?:normally )?(?:end|allow) (?:on|with|a) (?:a )?save(?: to end it)?)?$/i.exec(s);
  if (!m) return null;
  const kinds = [...new Set([m[1], m[2], m[3], m[4]].filter(Boolean).map(k => k!.toLowerCase()))];
  return { flags: kinds.map(k => `${START_TURN_SAVE_PREFIX}${k}`), note: `a saving throw at the start of your turn against each ${kinds.join(' or ')} effect on you, save ends or not; a success ends it before your actions are counted` };
}

/** 0.8.363 (E, IAPhojSU): a feature that changes the action one of the hero's own powers costs. */
export interface PowerActionChange {
  /** The power's printed name, lower case ("wild shape"). */
  power: string;
  action: 'free' | 'minor' | 'move';
  /** "… during your turn" / "on your turn": the cheaper action only on the owner's own turn (`PowerDef.ownTurnOnly`). */
  ownTurnOnly?: boolean;
  source: string;
}

/**
 * 0.8.363 (E, IAPhojSU: "with the feat Quick Wild Shape both directions should now only use a free action").
 * Quick Wild Shape: "You can use your wild shape power as a free action during your turn." The sentence names one of the
 * hero's own powers and the action it now costs; the hero setup rewrites that card's action (heroSetup.ts
 * `powerActionChanges`). A toggle form is left by using its card again (engine/commands.ts `EndEffect` →
 * `toggleFormPower`), so the new price covers both directions. Only the whole sentence, unconditioned: "If you reduce …,
 * you can use your oath of enmity power as a free action …" is a trigger and stays with the trigger grammar.
 */
export function powerActionSentence(sentence: string, source: string): PowerActionChange | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^you (?:can|may) use (?:your |the )([a-z][a-z' -]*?) (?:racial |class |utility |attack )?power as an? (free|minor|move) action(?: instead of an? (?:standard|move|minor) action)?(?: (?:during|on) your (?:own )?turn)?$/i.exec(s);
  if (!m) return null;
  const power = m[1].trim().toLowerCase();
  if (/^(?:second wind|action point)$/.test(power)) return null;
  const action = m[2].toLowerCase() as PowerActionChange['action'];
  const ownTurnOnly = /(?:during|on) your (?:own )?turn$/i.test(s);
  return { power, action, ...(ownTurnOnly ? { ownTurnOnly: true } : {}), source };
}

/**
 * 0.8.362 (E2, s2PipAEZ: "there's no prompt to use fey charge for charges"). Fey Charge: "When you charge, you
 * can expend your fey step racial power as a free action to replace up to 5 squares of your charge movement with
 * teleportation. If the charge attack hits, you do not expend fey step." The first sentence is the flag
 * `chargeTeleport:<squares>:<power name>` (the Charge command's `teleport` leg, engine/movement.ts `chargeLegality`); the
 * second `chargeTeleportKeepOnHit` (the power comes back when the charge attack hits). Null for any other sentence.
 */
export const CHARGE_TELEPORT_PREFIX = 'chargeTeleport:';
export const CHARGE_TELEPORT_KEEP_ON_HIT = 'chargeTeleportKeepOnHit';
export function chargeTeleportSentence(sentence: string): TraitSentenceReading | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^when you charge,? you (?:can|may) expend (?:your|the) ([a-z' -]+?) (?:racial |encounter )?power(?: as a free action)? to replace up to (\d+|one|two|three|four|five|six) squares? of (?:your|the) charge(?:'s)? movement with (?:a )?teleport(?:ation)?$/i.exec(s);
  if (m) {
    const n = /^\d+$/.test(m[2]) ? Number(m[2]) : ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 } as Record<string, number>)[m[2].toLowerCase()];
    const power = m[1].trim().toLowerCase();
    return { flag: `${CHARGE_TELEPORT_PREFIX}${n}:${power}`, note: `a charge can teleport up to ${n} of its squares, expending ${power} (the table asks when you charge)` };
  }
  if (/^if the charge(?:'s)? attack hits,? you do not expend (?:your )?[a-z' -]+?(?: racial power| power)?$/i.test(s)) {
    return { flag: CHARGE_TELEPORT_KEEP_ON_HIT, note: 'the power the charge expended comes back when the charge attack hits' };
  }
  return null;
}

/**
 * 0.8.348 (D-TRAITS — a user's runepriest, GtGarLP8tZItqOh86twy: Serene Blade's temporary hit points never came).
 * "Once per round immediately after an enemy deals damage to you with an attack, you gain temporary hit points equal to
 * your Wisdom modifier." The trigger head reader wants "Once per round, when …"; "immediately after" is the response's
 * own timing (it answers the damage, after it), which is what "when" reads as for a free benefit. Any other sentence is
 * returned unchanged.
 */
export function onceImmediatelyAfterAsWhen(sentence: string): string {
  return sentence.replace(/^(once (?:per|during) (?:this |the |an? )?(?:round|turn|encounter)),?\s+immediately after\s+/i, '$1, when ');
}

/**
 * 0.8.348 (D-TRAITS, Serene Blade): "The number of temporary hit points increases to 5 + your Wisdom modifier at 11th
 * level and 10 + your Wisdom modifier at 21st level." — the amount the sentence before it grants ("temporary hit points
 * equal to your Wisdom modifier"), by tier. The tier reached replaces the amount in place and the scaling sentence is
 * dropped (it has said all it says); below the first tier only the sentence is dropped. Text without the shape is
 * returned unchanged.
 */
export function temporaryHitPointTiers(text: string, level: number): string {
  const TIER = /\s*The (?:number of )?temporary hit points (?:increases?|rises?) to ([^.]+?) at (\d+)(?:st|nd|rd|th) level(?:,? and (?:to )?([^.]+?) at (\d+)(?:st|nd|rd|th) level)?\.\s*/i;
  const m = TIER.exec(text);
  if (!m) return text;
  const tiers = [{ at: Number(m[2]), amount: m[1].trim() }, ...(m[3] && m[4] ? [{ at: Number(m[4]), amount: m[3].trim() }] : [])];
  const reached = tiers.filter(t => t.at <= level).sort((a, b) => b.at - a.at)[0];
  let out = text.replace(TIER, ' ').replace(/\s+/g, ' ').trim();
  if (reached) out = out.replace(/(temporary hit points equal to )([^.,;]+?)(?=[.,;]|$)/i, `$1${reached.amount}`);
  return out;
}

/**
 * 0.8.348 (D-TRAITS — a user's druid, GtGarLP8tZItqOh86twy: Ruthless Killer gave Grasping Claws no immobilize option).
 * "When you hit a target with the grasping claws power, instead of slowing the target you can instead choose for the
 * target to be immobilized until the end of your next turn. If you are ever not adjacent to the target, the immobilized
 * effect ends." A feat that offers ANOTHER condition in place of the one a named card's Hit line lays: the hero setup
 * seats the card a second time with the Hit line rewritten ("Grasping Claws (Ruthless Killer)"), so the seat chooses by
 * pressing the card it wants, as it does for a runepriest's runes. `adjacentEnds`: the second sentence — the condition
 * also ends when the user is not adjacent to the target.
 */
export interface ConditionSwap {
  source: string;
  /** The card's name, lowercase. */
  power: string;
  from: string;
  to: string;
  /** The new condition's printed clock, when the feat prints one ("until the end of your next turn"). */
  until?: string;
  adjacentEnds: boolean;
}

const VERB_CONDITION: Record<string, string> = {
  slowing: 'slowed', dazing: 'dazed', weakening: 'weakened', immobilizing: 'immobilized', blinding: 'blinded',
  deafening: 'deafened', stunning: 'stunned', restraining: 'restrained', pushing: 'pushed', marking: 'marked',
};
const CONDITION_WORDS = 'slowed|dazed|weakened|immobilized|blinded|deafened|stunned|restrained|knocked prone|prone|marked';

export function conditionSwapFrom(text: string, source: string): ConditionSwap | null {
  const s = text.replace(/\s+/g, ' ').trim();
  const m = new RegExp(`\\bwhen you hit (?:a|the) target with (?:the|your) ([a-z' -]+?) power, instead of (${Object.keys(VERB_CONDITION).join('|')}) the target,? you can (?:instead )?(?:choose (?:for the target )?to (?:be|have the target be)|choose to make the target|make the target) (${CONDITION_WORDS})( until the end of your next turn| until the end of your turn| \\(save ends\\))?\\.`, 'i').exec(s);
  if (!m) return null;
  const to = m[3].toLowerCase();
  const adjacentEnds = new RegExp(`\\bif you are ever not adjacent to the target, the ${to} (?:effect|condition) ends\\b`, 'i').test(s);
  return { source, power: m[1].trim().toLowerCase(), from: VERB_CONDITION[m[2].toLowerCase()], to, ...(m[4] ? { until: m[4].trim() } : {}), adjacentEnds };
}

/** The sentences of a feat `conditionSwapFrom` reads, for the sheet line ("the second card does it"). */
export function conditionSwapSentence(sentence: string): boolean {
  const s = sentence.replace(/\s+/g, ' ').trim();
  return new RegExp(`^when you hit (?:a|the) target with (?:the|your) [a-z' -]+? power, instead of (?:${Object.keys(VERB_CONDITION).join('|')}) the target\\b`, 'i').test(s)
    || new RegExp(`^if you are ever not adjacent to the target, the (?:${CONDITION_WORDS}) (?:effect|condition) ends\\.?$`, 'i').test(s);
}

/** The Hit line with the swapped condition, or null when the line does not lay `swap.from` on the target. */
export function swapHitCondition(hitLine: string, swap: ConditionSwap): string | null {
  const re = new RegExp(`(the target is |target is |and is )${swap.from}( until the end of your next turn| until the end of your turn| \\(save ends\\))?`, 'i');
  const m = re.exec(hitLine);
  if (!m) return null;
  const until = swap.until ?? (m[2] ? m[2].trim() : '');
  const tail = swap.adjacentEnds ? `${until ? ` ${until} or` : ''} until you are not adjacent to it` : until ? ` ${until}` : '';
  return hitLine.slice(0, m.index) + `${m[1]}${swap.to}${tail}` + hitLine.slice(m.index + m[0].length);
}

/**
 * 0.8.348 (D-TRAITS — a user's druid, GtGarLP8tZItqOh86twy: the Claw Gloves' extra damage never reached a beast-form
 * attack). "When you're in beast form and an enemy grants combat advantage to you, your melee attacks deal 1d10 extra
 * damage against that enemy." A standing damage modifier on the owner's melee (or ranged, or any) attacks, scoped by
 * beast form (`self.stance` form/beast — the druid's Wild Shape or a Beast Form daily) and by the target granting
 * combat advantage. Null for any other sentence.
 */
export function beastFormAdvantageDamage(sentence: string, source: string): { modifier: Modifier; note: string } | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^(?:when|while|whenever) (?:you're|you are) in beast form(?:,)? and (?:an enemy|a creature|the target) (?:grants|is granting) combat advantage to you, your (melee |ranged )?attacks deal (\d+d\d+|\d+) extra damage(?: (?:against|to) (?:that|the) (?:enemy|creature|target))?$/i.exec(s);
  if (!m) return null;
  const kind = m[1]?.trim().toLowerCase();
  const all: Predicate[] = [{ kind: 'self.stance', form: 'form', label: 'beast' }, { kind: 'target.grantsCA' }];
  if (kind === 'melee' || kind === 'ranged') all.unshift({ kind: 'attackType', any: [kind] });
  const dice = /d/i.test(m[2]) ? m[2].toLowerCase() : null;
  const modifier: Modifier = { source, applies: 'damage', type: 'untyped', value: dice ? 0 : Number(m[2]), ...(dice ? { dice } : {}), predicate: { kind: 'and', all } };
  return { modifier, note: `${m[2]} extra damage on your ${kind ? `${kind} ` : ''}attacks in beast form against an enemy granting you combat advantage` };
}

/**
 * 0.8.348 (D-TRAITS, owed since 0.8.312 — Improved Monk Unarmed Strike: "The damage die of your monk unarmed strike
 * becomes 1d10, instead of 1d8."): a feature that sets a named weapon's damage die. The hero setup hands the die to the
 * power math by the weapon's name (the same map the cards' printed dice ride, `weaponCardMaps.itemDice`).
 */
export function weaponDieSentence(sentence: string): { weapon: string; die: string } | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^the damage die of your ([a-z' -]+?) (?:becomes|increases to|is now|changes to) (\d*d\d+)(?:,? instead of (?:a |an )?\d*d\d+)?$/i.exec(s);
  if (!m) return null;
  const die = /^d/i.test(m[2]) ? `1${m[2].toLowerCase()}` : m[2].toLowerCase();
  return { weapon: m[1].trim().toLowerCase(), die };
}

/** Every weapon-die sentence of the build's features, by weapon name (lowercase); the larger die wins. */
export function weaponDieOverrides(features: ReadonlyArray<{ text?: string | null }>): Record<string, string> {
  const out: Record<string, string> = {};
  const size = (d: string): number => { const m = /^(\d+)d(\d+)$/.exec(d); return m ? Number(m[1]) * (Number(m[2]) + 1) : 0; };
  for (const f of features) {
    for (const sentence of String(f.text ?? '').split(SPLIT_AFTER_DOT_BANG_QUERY)) {
      const r = weaponDieSentence(sentence);
      if (r && size(r.die) > size(out[r.weapon] ?? '')) out[r.weapon] = r.die;
    }
  }
  return out;
}

/**
 * 0.8.348 (D-TRAITS, owed since 0.8.325 — the vampire's Vampiric Action: "When you spend an action point to take an extra
 * action, if you have temporary hit points or have more healing surges than your usual number of healing surges for the
 * day, you gain a +4 power bonus to your next attack roll before the end of your turn."): a trigger sentence whose body is
 * gated by the OWNER's own state, printed between the head and the body. Returns the sentence without the gate (for the
 * ordinary trigger grammar) and the gate as a predicate (`filter.ownerIs`), or null when the gate names a state this
 * reader does not know.
 */
export function ownerStateGate(sentence: string): { sentence: string; ownerIs: Predicate; words: string } | null {
  const s = sentence.replace(/\s+/g, ' ').trim();
  const m = /^((?:when|whenever) you spend an action point[^,]*), if (.+?), (you (?:gain|regain|can|deal|make)\b.+)$/i.exec(s);
  if (!m) return null;
  const parts = m[2].split(/\s+or\s+/i).map(x => x.trim().replace(/^you\s+/i, ''));
  const preds: Predicate[] = [];
  for (const part of parts) {
    if (/^have temporary hit points$/i.test(part)) preds.push({ kind: 'self.hasTempHp' });
    else if (/^have more healing surges than your usual number of healing surges(?: for the day)?$/i.test(part)) preds.push({ kind: 'self.extraSurges' });
    else if (/^are bloodied$/i.test(part)) preds.push({ kind: 'self.bloodied' });
    else return null;
  }
  return { sentence: `${m[1]}, ${m[3]}`, ownerIs: preds.length === 1 ? preds[0] : { kind: 'or', any: preds }, words: m[2] };
}

/** The weapon properties a feature sentence can grant to a weapon it names (PHB p.217–218). */
export type GrantedWeaponProperty = 'reach' | 'brutal' | 'defensive' | 'highCrit' | 'offHand' | 'versatile';

/**
 * 0.8.348 (D-TRAITS — the family behind a user's Gloom pact weapon): a feature sentence that gives a weapon it names a
 * weapon property — "When you use a short bow, it gains the brutal 2 property and its range increases to 20/40 squares"
 * (Halfling Short Bow Hunter), "When you hit with a club or a mace, you treat the weapon as though it had the brutal 1
 * property" (Brutal Bludgeon), "You treat slings as having … the high crit weapon property" (Deadeye Slinger). The hero
 * setup stamps the property on the wielded weapon that matches (`weapons`: weapon groups or weapon names, lowercase), so
 * the engine's own property rules (reach, brutal rerolls, high-crit dice) read it like a printed one.
 */
export interface WeaponPropertyGrant {
  source: string;
  /** Weapon groups or weapon names the grant is for (lowercase, singular). */
  weapons: string[];
  property: GrantedWeaponProperty;
  /** Brutal N. */
  value?: number;
  /** "its range increases to 20/40 squares". */
  range?: { normal: number; long: number };
  /** 0.8.351 (O-TRAITS — Bladestorm Technique: "While wielding a rapier and an off-hand light blade, … any rapier you use
   *  gains the high crit property"): the grant holds only while the hands hold these (weapon names or groups, lowercase).
   *  Read by `applyWeaponPropertyGrants` from the hands it is given; with no hands given the grant is not applied. */
  whileWielding?: { main?: string[]; offHand?: string[] };
}

const WEAPON_GROUPS = ['axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade', 'mace', 'pick', 'polearm', 'sling', 'spear', 'staff'];

function weaponWords(phrase: string): string[] {
  return phrase.toLowerCase().split(/\s*,\s*|\s+or\s+|\s+and\s+/)
    .map(w => w.replace(/^(?:an?|any|your|the)\s+/, '').replace(/\s+(?:you (?:use|wield))$/, '').trim())
    .map(w => (/(?:ss|us)$/.test(w) ? w : w.replace(/s$/, '')))
    .filter(w => w.length > 1 && !/\b(?:weapon|attack|unarmed)\b/.test(w));
}

function propertyOf(word: string): { property: GrantedWeaponProperty; value?: number } | null {
  const w = word.toLowerCase().trim();
  const brutal = /^brutal\s+(\d)$/.exec(w);
  if (brutal) return { property: 'brutal', value: Number(brutal[1]) };
  if (w === 'high crit') return { property: 'highCrit' };
  if (w === 'reach') return { property: 'reach' };
  if (w === 'defensive') return { property: 'defensive' };
  if (w === 'off-hand') return { property: 'offHand' };
  if (w === 'versatile') return { property: 'versatile' };
  return null;
}

/** Does the grant name this weapon (one of its groups, or a word of its name)? */
export function grantMatchesWeapon(grant: WeaponPropertyGrant, w: { name: string; groups: string[] }): boolean {
  // The compendium spells some names as one word ("Shortbow") where the feat prints two ("a short bow").
  const name = w.name.toLowerCase().replace(/\s+/g, '');
  const groups = w.groups.map(g => g.toLowerCase());
  return grant.weapons.some(x => groups.includes(x) || new RegExp(`\\b${x.replace(/\s+/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`).test(name));
}

/** 0.8.351 (O-TRAITS): does a grant's `whileWielding` hold for these hands? (No gate: yes. A gate and no hands: no.) */
export function grantHandsHold(grant: WeaponPropertyGrant, hands?: { weapon?: WeaponInfo | null; offHand?: WeaponInfo | null } | null): boolean {
  const ww = grant.whileWielding;
  if (!ww) return true;
  if (!hands) return false;
  const holds = (w: WeaponInfo | null | undefined, names?: string[]) => !names?.length
    || (!!w && !w.shield && grantMatchesWeapon({ ...grant, weapons: names }, { name: w.name, groups: w.groups ?? [] }));
  return holds(hands.weapon, ww.main) && holds(hands.offHand, ww.offHand);
}

/** Stamp the grants that name this weapon on it (the hero setup, after the features compile). Returns the sources applied.
 *  0.8.351 (O-TRAITS): `hands` — what the two hands hold, for a grant gated on them (`whileWielding`). */
export function applyWeaponPropertyGrants(w: WeaponInfo | null | undefined, grants: readonly WeaponPropertyGrant[], hands?: { weapon?: WeaponInfo | null; offHand?: WeaponInfo | null } | null): string[] {
  if (!w || w.shield) return [];
  const applied: string[] = [];
  for (const g of grants) {
    if (!grantMatchesWeapon(g, w)) continue;
    if (!grantHandsHold(g, hands)) continue;
    // 0.8.353 (O-GEAR2): a hands-gated grant remembers the weapon as it was, so a later hands change can take it back.
    if (g.whileWielding && !w.handsGrantBase) {
      w.handsGrantBase = { highCrit: w.highCrit ?? null, brutal: w.brutal ?? null, reach: w.reach ?? null, defensive: w.defensive ?? null,
        versatile: w.versatile ?? null, properties: [...w.properties], ranged: w.ranged ? { ...w.ranged } : null };
    }
    const word = g.property === 'highCrit' ? 'high crit' : g.property === 'offHand' ? 'off-hand' : g.property;
    switch (g.property) {
      case 'brutal': w.brutal = Math.max(w.brutal ?? 0, g.value ?? 1); break;
      case 'highCrit': w.highCrit = true; break;
      case 'reach': w.reach = Math.max(w.reach ?? 1, 2); break;
      case 'defensive': w.defensive = true; break;
      case 'versatile': w.versatile = true; break;
      case 'offHand': break;
    }
    if (g.range && w.ranged) w.ranged = { normal: Math.max(w.ranged.normal, g.range.normal), long: Math.max(w.ranged.long, g.range.long) };
    if (!w.properties.includes(word)) w.properties = [...w.properties, word];
    applied.push(g.source);
  }
  return applied;
}

/** The sentence's grants (empty when it is not this shape) and what is left of it once they are taken out (null: nothing). */
export function weaponPropertyGrantSentence(sentence: string, source: string): { grants: WeaponPropertyGrant[]; rest: string | null; note: string } | null {
  const s = sentence.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const PROP = '(brutal \\d|high crit|reach|defensive|off-hand|versatile)';
  // "When you use a short bow, it gains the brutal 2 property and its range increases to 20/40 squares"
  // "Any rapier you use gains the high crit property"
  let m = new RegExp(`^(?:when you (?:use|wield|attack with) ((?:an? |your )?[a-z ,]+?), (?:it|the weapon) gains|((?:any |your )?[a-z ,]+?) (?:you (?:use|wield) )?gains?) the ${PROP} (?:weapon )?property(?: and its range increases to (\\d+)/(\\d+)(?: squares)?)?$`, 'i').exec(s);
  let weapons: string[] = [];
  let prop: ReturnType<typeof propertyOf> = null;
  let range: { normal: number; long: number } | undefined;
  let rest: string | null = null;
  if (m) {
    weapons = weaponWords(m[1] ?? m[2] ?? '');
    prop = propertyOf(m[3]);
    if (m[4] && m[5]) range = { normal: Number(m[4]), long: Number(m[5]) };
  } else {
    // "When you hit with a club or a mace, you treat the weapon as though it had the brutal 1 property: Reroll …"
    // "You treat slings as having a +3 proficiency bonus and the high crit weapon property"
    m = new RegExp(`^(?:when you (?:hit|attack|use) (?:with )?((?:an? )?[a-z ,]+?), )?you (?:can )?treat (?:the weapon|([a-z ,]+?)) as (?:though it had|though they had|having|if it had) (?:(a \\+\\d proficiency bonus) and )?the ${PROP} (?:weapon )?property(?::.*)?$`, 'i').exec(s);
    if (!m) return null;
    weapons = weaponWords(m[1] ?? m[2] ?? '');
    prop = propertyOf(m[4]);
    if (m[3]) rest = `You treat ${m[2] ?? 'the weapon'} as having ${m[3]}`;
  }
  if (!prop || weapons.length === 0) return null;
  const grant: WeaponPropertyGrant = { source, weapons, property: prop.property, ...(prop.value != null ? { value: prop.value } : {}), ...(range ? { range } : {}) };
  const word = prop.property === 'brutal' ? `brutal ${prop.value}` : prop.property === 'highCrit' ? 'high crit' : prop.property === 'offHand' ? 'off-hand' : prop.property;
  const known = weapons.map(w => (WEAPON_GROUPS.includes(w) ? `the ${w} group` : `a ${w}`)).join(' or ');
  return { grants: [grant], rest, note: `${known} you wield has the ${word} property${range ? ` and range ${range.normal}/${range.long}` : ''}` };
}
