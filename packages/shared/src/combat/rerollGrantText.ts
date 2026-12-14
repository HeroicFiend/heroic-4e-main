/**
 * 0.8.351 (O-REROLL-A) — the reroll GRANTS: the card text the granted-trigger model (`engine/grantedTriggers.ts`) reads.
 *
 * One grammar for the reroll lines that are not an answer printed on the card's own trigger: a reroll the card HANDS
 * someone for a while. Each reads to a `grantTrigger` effect whose trigger answers the roll's existing windows (the
 * attack roll's stage one for the holder's own miss, the defender's hit window for a forced reroll) and whose `grant`
 * says how it is spent (`GrantUse`):
 *
 *   next-roll grants   "you can reroll your next attack roll that misses before the end of your turn" (Guided Action),
 *                      "That ally can reroll his or her next attack roll against the target before the end of your next
 *                      turn but must use the second roll" (Allied Accuracy) — `nextRoll`;
 *   counted grants     "Each ally within 3 squares of the target can reroll one attack roll before the start of your next
 *                      turn" (Second Chances), "you can reroll one or two attack rolls" (Precise Action) — `once`;
 *   standing grants    "you can reroll each attack roll you make before the end of your turn" (Hunter's Action), "Until
 *                      the end of your next turn, you can reroll any melee or close attack that misses" (Feral Accuracy);
 *   forced rerolls     "it must reroll any successful attack it makes while affected by your curse" (Accursed Shroud —
 *                      held by the cursed creature), "you can force the target you hit to reroll an attack roll made
 *                      against you" (Eye of Ioun), "Once before the end of the encounter, you can use a free action to
 *                      force an enemy within 10 squares of you that you can see to reroll an attack roll" (Mark of Six
 *                      Fingers), "Any creature that scores a critical hit against you must make the attack roll again with
 *                      a -5 penalty" (Serpent's Resilience).
 *
 * The feature pre-pass (`readRerollFeature`) adds the action-point heads ("When you spend an action point to take an
 * extra action / to make an attack, <grant>" — Guided, Keeper's, Educated, Hunter's, Precise, Fated, Excellence in Action,
 * Insight of the Ancients), the action point SPENT as the reroll's price ("You can spend an action point to reroll …,
 * instead of taking an extra action" — Ruthless, Felling, Dragon-Slayer's, Archer's Action), and the bonuses one card adds
 * to ANOTHER card's reroll (`Modifier` `applies 'reroll'`: Wild Elf Luck, Bowstring of Accuracy, Boon of Kukulkan,
 * Fluttering Leaf Style's Nimble Strike line, Serene Will).
 *
 * What stays by hand is said, never dropped: the parts of a line about a skill check or initiative (O-REROLL-B's), a price
 * the line prints (Shed Bulk for Speed), the end of a power's other effects on use (Eyes of the Mage).
 */

import type { AbilityKey, DurationShorthand, Effect, EffectWho, GrantUse, Modifier, TriggerDef } from './types.js';
import { readInitiativeFeature, readRerollDiceFeature, readRerollShapesFeature } from './rerollDiceText.js';
import { readCheckRerollFeature } from './rerollCheckText.js';
import { atStart, behind, either, guarded, SENTENCE_START } from '../rules/lookbehindFree.js';

// 0.8.351 (O-OPS-B, Safari 16.0–16.3): the readers below start at the text's start or a sentence's — once lookbehinds
// `(?:^|(?<=[.!?]\s))`, `(?<=[.!?]\s?)`, `(?<=[.!?]\s*)`; they are tests now (`SENTENCE_START` is the first).
const SENTENCE_START_OPT_SPACE = either(atStart, behind(/[.!?]\s?$/, 2));
const SENTENCE_START_ANY_SPACE = either(atStart, behind(/[.!?]\s*$/, Infinity));

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10 };
const num = (s: string): number => NUM[s.toLowerCase()] ?? parseInt(s, 10);

/** The camel-cased feature key of a label ("Allied Accuracy" → "alliedAccuracy"). */
function keyOf(label: string): string {
  const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['grant'];
  return words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');
}

/** "before the end of your turn" / "this turn" → the grant's clock; null = none printed. */
function clockOf(text: string): DurationShorthand | null {
  const t = text.toLowerCase();
  if (/\b(?:before|until) the end of your next turn\b/.test(t)) return 'eont';
  if (/\b(?:before|until) the start of your next turn\b/.test(t)) return 'sont';
  if (/\b(?:before|until) the end of (?:your|yoru) turn\b|\bthis turn\b|\bduring the same turn\b/.test(t)) return 'thisTurn';
  if (/\b(?:before|until) the end of the encounter\b/.test(t)) return 'encounter';
  return null;
}

/** "and you must use the second roll", "(but must use the new result)", "and take either result". */
const KEEP_TAIL = String.raw`(?:\s*\(?,?\s*(?:and|but)\s+(?:you\s+)?(?:must|can)\s+(?:use|take)\s+(?:the\s+)?(second|new|either)\s+(?:roll|result)(?:\s+each\s+time)?\)?)?`;
/** The clock words a grant clause may end with. */
const CLOCK = String.raw`(?:\s+(?:before|until)\s+the\s+(?:end|start)\s+of\s+(?:your|yoru)\s+(?:next\s+)?turn|\s+this\s+turn|\s+before\s+the\s+end\s+of\s+the\s+encounter)?`;

interface GrantShape {
  use: GrantUse;
  filter: NonNullable<TriggerDef['filter']>;
  /** Every d20 roll (attack rolls and saving throws; the skill-check part stays by hand). */
  anyD20?: boolean;
}

/** The object of "reroll …": which rolls the grant answers and how it is spent. */
function shapeOf(what: string): GrantShape | null {
  const w = what.toLowerCase().replace(/\s+/g, ' ').trim();
  let m: RegExpExecArray | null;
  if (/^(?:your|his or her|their|its) next attack roll that misses$|^the next attack(?: roll)? (?:you|he or she|they) makes? that misses$/.test(w)) return { use: { uses: 'nextRoll', spentBy: 'miss' }, filter: {} };
  if (/^(?:your|his or her|their|its) next attack roll against the target$/.test(w)) return { use: { uses: 'nextRoll', spentBy: 'anyRoll' }, filter: { onlyOther: 'target' } };
  if (/^(?:your|his or her) next attack roll$/.test(w)) return { use: { uses: 'nextRoll', spentBy: 'anyRoll' }, filter: {} };
  if (/^each attack roll (?:you|he or she|they) makes?$|^any attack roll that misses$/.test(w)) return { use: { uses: 'standing' }, filter: {} };
  if ((m = /^any ((?:melee|ranged|close|area)(?: or (?:melee|ranged|close|area))*) attack(?: roll)? that misses$/.exec(w))) {
    return { use: { uses: 'standing' }, filter: { attackKind: m[1].split(' or ') as Array<'melee' | 'ranged' | 'close' | 'area'> } };
  }
  if ((m = /^(one|two)(?: or (two|three))?(?: different)? attack rolls?(?: (?:that misses|(of that attack)(?: that misses)?|(?:you make )?(as part of that attack)))?$/.exec(w))) {
    const count = num(m[2] ?? m[1]);
    return { use: { uses: 'once', ...(count > 1 ? { count } : {}) }, filter: m[3] || m[4] ? { apAttack: true } : {} };
  }
  if (/^any single d20 roll (?:you make|made)(?: this turn)?$/.test(w)) return { use: { uses: 'once' }, filter: {}, anyD20: true };
  return null;
}

/** The trigger a reroll grant hands its holder: the holder's own missed roll, answered in the roll's stage one. */
function rerollTrigger(shape: GrantShape, keep: string | undefined, label: string, bonus?: number): TriggerDef {
  const either = !!keep && /either/i.test(keep);
  const effects: Effect[] = [either ? { kind: 'rollTwice' } : { kind: 'rerollAttack', ...(bonus ? { bonus } : {}) }];
  // 0.8.351 (O-REROLL-B): "any single d20 roll" — the failed skill check too (`skillCheckFailed`, a second head).
  if (shape.anyD20) effects.push({ kind: 'rerollSave' }, { kind: 'rerollCheck', keep: either ? 'higher' : 'second' });
  return {
    when: 'missed', who: 'self', ...(shape.anyD20 ? { alsoWhen: 'saveFailed' as const, also: [{ when: 'skillCheckFailed' as const }] } : {}),
    ...(Object.keys(shape.filter).length ? { filter: { ...shape.filter } } : {}),
    then: { effects },
    // A grant spent by the next miss, or answering every miss, has nothing to choose — rerolling a miss can only help.
    // A counted grant ("one attack roll") is the holder's to spend on the miss it chooses: offered to a seat.
    actionCost: 'none', auto: shape.use.uses !== 'once', ...(shape.use.uses === 'once' ? { offer: true, offerDefault: 'decline' as const } : {}),
    label, feature: keyOf(label),
  };
}

/** Reads one grant clause — "<holder> can (also) reroll <what> <clock> <keep>" — to its effect; null when unread. */
export function readGrantClause(clause: string, label: string, opts: { holder?: EffectWho; defaultClock?: DurationShorthand; apAttack?: boolean } = {}): Effect | null {
  const c = clause.replace(/\s+/g, ' ').replace(/[.]+\s*$/, '').trim();
  const head = /^(?:(until the end of your next turn|until the start of your next turn),\s*)?(?:you|that ally|the ally|each ally within (\d+|one|two|three|five|ten) squares of (you|the target))\s+(?:can|may)\s+(?:also\s+)?reroll\s+/i.exec(c);
  if (!head) return null;
  const body = c.slice(head[0].length);
  const m = new RegExp(String.raw`^(.+?)(${CLOCK})${KEEP_TAIL}$`, 'i').exec(body);
  if (!m) return null;
  const shape = shapeOf(m[1]);
  if (!shape) return null;
  const clock = clockOf(`${head[1] ?? ''} ${m[2] ?? ''}`) ?? (shape.anyD20 && /this turn/i.test(m[1]) ? 'thisTurn' : null) ?? opts.defaultClock ?? null;
  if (!clock) return null;
  if (opts.apAttack && !shape.filter.apAttack && shape.use.uses === 'once') shape.filter.apAttack = true;
  const holderWord = /^(?:until[^,]*,\s*)?(that ally|the ally)/i.test(c) ? 'ally' : head[2] ? 'each' : 'you';
  const who: EffectWho = holderWord === 'each' ? (`eachAllyWithin${num(head[2])}${/target/i.test(head[3] ?? '') ? 'OfTarget' : ''}` as EffectWho)
    : holderWord === 'ally' ? (opts.holder ?? 'ally') : 'self';
  return { kind: 'grantTrigger', who, duration: clock, grant: shape.use, trigger: rerollTrigger(shape, m[3], label) };
}

/** A forced reroll the holder imposes at the defender's hit window. */
function forcedTrigger(label: string, heads: { when: TriggerDef['when']; who?: TriggerDef['who']; filter?: TriggerDef['filter'] }, opts: { penalty?: number; penaltyAbility?: AbilityKey; confirmCrit?: boolean; also?: TriggerDef['also']; actionCost: TriggerDef['actionCost']; auto: boolean }): TriggerDef {
  return {
    when: heads.when, ...(heads.who ? { who: heads.who } : {}), ...(heads.filter ? { filter: heads.filter } : {}), ...(opts.also ? { also: opts.also } : {}),
    then: { effects: [{ kind: 'rerollAttack', ...(opts.penalty ? { penalty: opts.penalty } : {}), ...(opts.penaltyAbility ? { penaltyAbility: opts.penaltyAbility } : {}), ...(opts.confirmCrit ? { confirmCrit: true } : {}) }] },
    actionCost: opts.actionCost, auto: opts.auto, label, feature: keyOf(label),
  };
}

const ABILITY: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };

/**
 * The `parseEffectText` pre-pass: the grant sentences of a power's or item's line, lifted out of the text (the rest goes
 * on to the clause grammar) and returned as effects; `notes` are the parts the reader names and leaves by hand.
 */
export function liftRerollGrants(text: string, label: string): { rest: string; effects: Effect[]; notes: string[] } {
  const effects: Effect[] = [];
  const notes: string[] = [];
  let rest = text;
  // "You place your Warlock's Curse upon the target." (Accursed Shroud) — the curse the grant below is held to; the engine
  // owns the designation (`designate`), so it is placed first, then the grant's `while` clock finds it.
  rest = rest.replace(/\bYou place your Warlock's Curse (?:up)?on the target\.?/gi, () => {
    effects.push({ kind: 'designate', which: 'curse', who: 'target' });
    return ' ';
  });
  // "Choose an ally within 5 squares of you. That ally can reroll his or her next attack roll against the target before
  // the end of your next turn but must use the second roll." (Allied Accuracy) — the pick and the grant together.
  rest = rest.replace(/\bChoose an ally within (\d+|one|two|three|five|ten) squares of you\.\s*(That ally can reroll [^.]+)\.?/gi, (all, n: string, clause: string) => {
    const e = readGrantClause(clause, label, { holder: `oneAllyWithin${num(n)}` as EffectWho });
    if (!e) return all;
    effects.push(e);
    return ' ';
  });
  // "Each ally within 3 squares of the target can reroll one attack roll before the start of your next turn." (Second
  // Chances); "Until the end of your next turn, you can reroll any melee or close attack that misses, and you must use the
  // second roll." (Feral Accuracy)
  rest = rest.replace(guarded(/((?:Until the (?:end|start) of your next turn,\s*)?(?:You|you|Each ally within \d+ squares of (?:you|the target)) can (?:also )?reroll [^.]+?)(?:\.|$)/g, SENTENCE_START_ANY_SPACE), (all: string, clause: string, at: number, whole: string) => {
    // (a price printed after the grant — "When you make one of these rerolls, you take …" — leaves the line by hand)
    if (/^\s*When you make (?:one of )?(?:these|this|the|that) rerolls?\b/i.test(whole.slice(at + all.length))) return all;
    const e = readGrantClause(clause, label);
    if (!e) return all;
    effects.push(e);
    return ' ';
  });
  // Accursed Shroud: "In addition, it must reroll any successful attack it makes while affected by your curse and take
  // the new result." — a standing grant held by the cursed creature: its own hit is rerolled, as long as the curse holds.
  rest = rest.replace(/(?:In addition,\s*)?(?:it|the target) must reroll any successful attack (?:roll )?it makes while (?:it is )?affected by your curse(?:,? and (?:take|use) the (?:new|second) result)?\.?/gi, () => {
    const duration: DurationShorthand = { kind: 'while', state: 'designatedBy', who: 'target', label: 'curse' };
    effects.push({ kind: 'grantTrigger', who: 'target', duration, grant: { uses: 'standing' }, trigger: forcedTrigger(label, { when: 'hit', who: 'self' }, { actionCost: 'none', auto: true }) });
    return ' ';
  });
  // Eye of Ioun: "At any one time until the end of the encounter, you can force the target you hit to reroll an attack roll
  // made against you. It must use the new result." — once, the user holding it on the target's hit.
  rest = rest.replace(/At any one time until the end of the encounter, you can force the target you hit to reroll an attack roll made against you\.\s*(?:It|The target) must use the (?:new|second) result\.?/gi, () => {
    effects.push({ kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'once' }, trigger: forcedTrigger(label, { when: 'hit', who: 'enemy', filter: { onlyActor: 'target' } }, { actionCost: 'free', auto: false }) });
    return ' ';
  });
  // Mark of Six Fingers: "Once before the end of the encounter, you can use a free action to force an enemy within 10
  // squares of you that you can see to reroll an attack roll (before damage is rolled) and use the second result." — the
  // enemy's hit on the user, or on an ally (the ally's head measures to the enemy; whether the user sees it is judged on
  // the user's own head only).
  rest = rest.replace(/Once before the end of the encounter, you can use a free action to force an enemy within (\d+) squares of you(?: that you can see)? to reroll an attack roll(?: \(before damage is rolled\))?(?:,)? and use the (?:second|new) result\.?/gi, (_a, n: string) => {
    const range = num(n);
    effects.push({ kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'once' }, trigger: forcedTrigger(label, { when: 'hit', who: 'enemy', filter: { range, seesSubject: true } }, { actionCost: 'free', auto: false, also: [{ when: 'allyHit', filter: { range, seesCounterpart: true } }] }) });
    return ' ';
  });
  // Eyes of the Mage: "While this power is active, you can force an enemy within line of sight to reroll an attack roll made
  // against you or an ally, with a penalty equal to your Constitution modifier. The enemy must use the new result. Using
  // this benefit ends the power's effects immediately." — once, for the encounter (the power's clock); ending the power's
  // other effects on use is by hand.
  rest = rest.replace(/While this power is active, you can force an enemy within line of sight to reroll an attack roll made against you or an ally, with a (?:penalty equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier|[-–−](\d+) penalty)\.?(?:\s*The enemy must use the new result\.?)?(\s*Using this benefit ends the power's effects immediately\.?)?/gi, (_a, ab: string | undefined, flat: string | undefined, ends: string | undefined) => {
    const penalty = ab ? { penaltyAbility: ABILITY[ab.toLowerCase()] } : { penalty: parseInt(flat ?? '0', 10) };
    const trigger = forcedTrigger(label, { when: 'hit', who: 'enemy', filter: { seesSubject: true } }, { actionCost: 'free', auto: false, ...penalty, also: [{ when: 'allyHit', filter: { seesCounterpart: true } }] });
    // 0.8.351 (O-REROLL-B): "Using this benefit ends the power's effects immediately" — the user's conditions from this power
    // (its own label) end when the reroll is forced.
    if (ends) trigger.then = { effects: [...(trigger.then.effects ?? []), { kind: 'endEffects', which: 'all', who: 'self', ownLabel: true }] };
    effects.push({ kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'once' }, trigger });
    return ' ';
  });
  // ("Using this benefit ends the power's effects immediately" is left to the grammar: by hand, said on the card.)
  return { rest: rest.replace(/\s+/g, ' ').trim(), effects, notes };
}

const AP_HEAD = /^(?:When|Whenever) you spend an action point to (take an extra action|make an attack),\s*/i;

/** What the feature pre-pass read: triggers and modifiers to add, and the lines it accounts for. */
export interface RerollFeatureRead {
  rest: string;
  triggers: TriggerDef[];
  modifiers: Modifier[];
  lines: Array<{ text: string; verdict: 'automated' | 'noted'; note?: string; family?: string }>;
  /** 0.8.351 (O-REROLL-B): passive flags (Elven Beast Mastery's `elvenBeastMastery`). */
  features: string[];
}

/**
 * The `compileFeature` pre-pass: the reroll sentences of a feature, feat or item property — the action-point grants, the
 * action point spent as a reroll's price, and the bonuses added to another card's reroll. The sentences read are taken out
 * of the text (the rest goes on to the grammar) and returned as triggers, modifiers and lines.
 */
export function readRerollFeature(text: string, name: string, level = 1): RerollFeatureRead {
  const out: RerollFeatureRead = { rest: text, triggers: [], modifiers: [], lines: [], features: [] };
  // 0.8.353 (O-REROLL-D): the check rerolls and the reroll riders (`rerollCheckText.ts`) — read first.
  {
    const d = readCheckRerollFeature(out.rest, name);
    if (d.lines.length) { out.rest = d.rest; out.triggers.push(...d.triggers); out.modifiers.push(...d.modifiers); out.lines.push(...d.lines); out.features.push(...d.features); }
  }
  // 0.8.351 (O-REROLL-B): the shapes with a condition or a price (Kulkor Persistence, Pouncing Action, Speaker's Action,
  // Shed Bulk for Speed's price, Predatory Spirit, Elven Beast Mastery) — read first, so a price read here is not refused below.
  {
    const shapes = readRerollShapesFeature(out.rest, name, level);
    if (shapes.lines.length) { out.rest = shapes.rest; out.triggers.push(...shapes.triggers); out.lines.push(...shapes.lines); out.features.push(...shapes.features); }
  }
  const label = name;
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean): void => {
    const m = re.exec(out.rest);
    if (!m) return;
    if (fn(m)) out.rest = (out.rest.slice(0, m.index) + ' ' + out.rest.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  };
  const MUST = String.raw`(?:\s*(?:You|The ally) must use the (?:second|new) (?:result|roll)\.)?`;

  // 0. A grant whose use has a PRICE printed after it ("… you can reroll two different attack rolls before the end of your
  // next turn. When you make one of these rerolls, you take 1d10 + one-half your level damage and use either result." —
  // Shed Bulk for Speed): the price is not read, so the pair stays by hand together (free, the reroll would be a
  // different feature) and neither sentence reaches the grammar alone.
  take(guarded(/((?:When|Whenever) [^.]*?\byou can (?:also )?reroll [^.]+\.)\s*(When you make (?:one of )?(?:these|this|the|that) rerolls?,[^.]+\.)/i, SENTENCE_START), m => {
    out.lines.push({ text: m[0].trim(), verdict: 'noted', note: `the reroll is not made: its price is not read ("${m[2].trim().slice(0, 100)}") — make it by hand` });
    return true;
  });

  // 1. The action-point grants: "When you spend an action point to take an extra action, you can (also) reroll …".
  take(guarded(new RegExp(String.raw`((?:When|Whenever) you spend an action point to (?:take an extra action|make an attack),\s*you can (?:also )?reroll [^.]+?(?:\([^)]*\))?\.)${MUST}`, 'i'), SENTENCE_START), m => {
    const sentence = m[1];
    // A grant whose use has a PRICE printed after it ("When you make one of these rerolls, you take 1d10 + one-half your
    // level damage and use either result" — Shed Bulk for Speed) is not made: free, it would be a different feature.
    if (/^\s*When you make (?:one of )?(?:these|this|the|that) rerolls?\b/i.test(out.rest.slice(m.index + m[0].length))) return false;
    const h = AP_HEAD.exec(sentence)!;
    const onAttack = /make an attack/i.test(h[1]);
    const grant = readGrantClause(sentence.slice(h[0].length), label, { defaultClock: 'thisTurn', apAttack: onAttack });
    if (!grant) return false;
    out.triggers.push({
      when: 'spendActionPoint', who: 'self', ...(onAttack ? { filter: { apSpentOn: 'attack' } } : {}),
      then: { effects: [grant] }, actionCost: 'none', auto: true, label, feature: keyOf(label),
    });
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    // 0.8.351 (O-REROLL-B): Fated Action's skill-check half is made now (the grant's `skillCheckFailed` head); initiative
    // is never rolled during the user's own turn, so "this turn" leaves it nothing to reroll.
    return true;
  });

  // 2. The action point as the reroll's price: "You can spend an action point (as a free action) to (allow an ally who can
  // see and hear you to) reroll (one|an|any) (ranged) attack roll (against …)(, instead of taking an extra action)."
  take(guarded(/You can spend an action point(?: as a free action)? to (allow an ally who can see(?: and hear)? you to )?reroll (?:one|an|any) (ranged |melee )?attack roll( or (?:ranged |melee )?damage roll)?( against a humanoid target designated as your quarry| against a dragon)?(,? or to end a condition currently affecting you that originated from a dragon, and that a save can end)?(?:,? instead of taking an extra action)?\.(\s*Using this feature replaces the normal action point benefit of taking an extra action\.)?/i, SENTENCE_START), m => {
    const ally = !!m[1];
    const kind = m[2]?.trim().toLowerCase() as 'ranged' | 'melee' | undefined;
    const against = (m[4] ?? '').toLowerCase();
    const filter: NonNullable<TriggerDef['filter']> = {
      ...(kind ? { attackKind: [kind] } : {}),
      ...(ally ? { subjectSeesOwner: true } : {}),
      ...(against.includes('quarry') ? { designated: 'quarry' as const, otherIs: { kind: 'target.creatureType', any: ['humanoid'] } } : {}),
      ...(against.includes('dragon') ? { otherIs: { kind: 'target.creatureType', any: ['dragon'] } } : {}),
    };
    out.triggers.push({
      when: ally ? 'allyMisses' : 'missed', who: ally ? 'ally' : 'self', ...(Object.keys(filter).length ? { filter } : {}),
      then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'free', actionPointCost: 1, label, feature: keyOf(label),
    });
    if (m[3]) {
      out.triggers.push({
        when: 'hit', who: 'self', ...(kind ? { filter: { attackKind: [kind] } } : {}),
        then: { effects: [{ kind: 'rerollDamage', keep: 'second' }] }, actionCost: 'free', actionPointCost: 1, label, feature: `${keyOf(label)}Damage`,
      });
    }
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    // 0.8.353 (O-REROLL-C): "…or to end a condition currently affecting you that originated from a dragon, and that a save
    // can end" — offered in the failed-save window of such a condition (its source a dragon), the action point its price:
    // the save succeeds. Only there: at another moment of the turn the point is not offered for it (said in the semantics).
    if (m[5]) out.triggers.push({ when: 'saveFailed', who: 'self', filter: { otherIs: { kind: 'target.creatureType', any: ['dragon'] } }, then: { effects: [{ kind: 'autoSave' }] }, actionCost: 'free', actionPointCost: 1, label: `${label} (end the condition)`, feature: `${keyOf(label)}Save` });
    return true;
  });

  // 3. Serene Will: "If you miss with an attack roll for an attack that targets Will, you can reroll the attack roll and
  // must use the second result. If this attack does not deal damage, you gain a +2 power bonus to the reroll."
  take(guarded(/If you miss with an attack roll for an attack that targets (AC|Fortitude|Reflex|Will), you can reroll the attack roll and must use the second result\.\s*If this attack does not deal damage, you gain a \+(\d+) power bonus to the reroll\./i, SENTENCE_START), m => {
    out.triggers.push({
      when: 'missed', who: 'self', filter: { vs: [({ ac: 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' } as const)[m[1].toLowerCase() as 'ac' | 'fortitude' | 'reflex' | 'will']] },
      then: { effects: [{ kind: 'rerollAttack', bonus: parseInt(m[2], 10), bonusIfNoDamage: true }] }, actionCost: 'none', auto: true, label, feature: keyOf(label),
    });
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    return true;
  });

  // 4. The bonuses to ANOTHER card's reroll.
  //   "When you use your elven accuracy (racial) power, you gain a +1d4 bonus to the reroll." (Wild Elf Luck)
  //   "When you use your elven accuracy racial power while you have a drow or eladrin ally within 10 squares of you, you
  //    gain a +2 bonus to the reroll." (Bowstring of Accuracy — the ally's race read off its racial powers)
  take(guarded(/When you use your ([a-z' -]+?) (?:racial )?power(?: while you have an? ((?:[a-z]+)(?: or [a-z]+)*) ally within (\d+) squares of you)?, you gain an? \+(\d+d\d+|\d+) (power |racial |untyped )?bonus to the reroll\./i, SENTENCE_START), m => {
    const dice = /d/.test(m[4]) ? m[4] : undefined;
    const races = m[2] ? m[2].toLowerCase().split(' or ') : [];
    const racial = races.flatMap(r => RACE_POWERS[r] ?? []);
    if (races.length && racial.length === 0) return false;
    out.modifiers.push({
      source: label, applies: 'reroll', type: (m[5]?.trim().toLowerCase() as Modifier['type']) || 'untyped', value: dice ? 0 : parseInt(m[4], 10),
      ...(dice ? { dice } : {}), rerollBy: [m[1].toLowerCase()],
      // 0.8.353 (O-REROLL-C): the ally's race on the board (`Combatant.race`); its racial powers only when it carries none.
      predicate: races.length ? { kind: 'ally.within', squares: parseInt(m[3], 10), race: races, hasPower: racial } : { kind: 'always' },
    });
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    return true;
  });
  //   "Whenever you reroll an attack roll, a skill check, or an ability check, you gain a +2 power bonus to the reroll."
  //   (Boon of Kukulkan — the attack roll's part; checks are not rerolled by the engine)
  take(guarded(/Whenever you reroll an attack roll(, a skill check, or an ability check)?, you gain an? \+(\d+) (power |item |untyped )?bonus to the reroll\./i, SENTENCE_START), m => {
    // 0.8.353 (O-REROLL-C): the skill-check half too (`rerollChecks` — added to a failed check's reroll, `checkReroll.ts`);
    // the engine rolls no ability check, so that word has nothing to answer.
    out.modifiers.push({ source: label, applies: 'reroll', type: (m[3]?.trim().toLowerCase() as Modifier['type']) || 'untyped', value: parseInt(m[2], 10), predicate: { kind: 'always' }, ...(m[1] ? { rerollChecks: true } : {}) });
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    return true;
  });
  //   "Nimble Strike (Ranger): If you are an elf and you miss with nimble strike, and you use your elven accuracy racial
  //    power to reroll, you can add a +2 bonus to the reroll." (Fluttering Leaf Style, after the named-power pre-pass)
  take(guarded(/([A-Z][A-Za-z' -]+?) \(([A-Za-z]+)\): If you are an? [a-z]+ and you miss with (?:this attack|[a-z' -]+), and you use your ([a-z' -]+?) (?:racial )?power to reroll, you can add an? \+(\d+) bonus to the reroll\./, SENTENCE_START_OPT_SPACE), m => {
    out.modifiers.push({ source: label, applies: 'reroll', type: 'untyped', value: parseInt(m[4], 10), rerollBy: [m[3].toLowerCase()], rerolledPower: [m[1].toLowerCase()], predicate: { kind: 'always' } });
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    return true;
  });

  // 5. Serpent's Resilience: "Any creature that scores a critical hit against you must make the attack roll again with a
  // -5 penalty. If the second attack roll would hit, the attack is indeed a critical hit. Otherwise, the critical hit
  // becomes a normal hit, and you can spend a healing surge as a free action." — the reroll confirms the crit; the surge
  // is by hand.
  take(guarded(/Any creature that scores a critical hit against you must make the attack roll again with an? [-–−](\d+) penalty\.\s*If the second attack roll would hit, the attack is indeed a critical hit\.\s*Otherwise, the critical hit becomes a normal hit(, and you can spend a healing surge as a free action)?\./i, SENTENCE_START), m => {
    const t = forcedTrigger(label, { when: 'hit', who: 'enemy', filter: { critOnly: true } }, { penalty: parseInt(m[1], 10), confirmCrit: true, actionCost: 'none', auto: true });
    // 0.8.351 (O-REROLL-B): "…and you can spend a healing surge as a free action" — spent after the attack has resolved.
    if (m[2]) t.then = { effects: (t.then.effects ?? []).map(e => (e.kind === 'rerollAttack' ? { ...e, surgeIfUnconfirmed: true } : e)) };
    out.triggers.push(t);
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    return true;
  });

  // 7. 0.8.351 (O-REROLL-B): Primal Instinct's initiative reroll for an ally.
  {
    const init = readInitiativeFeature(out.rest, name);
    if (init.lines.length) { out.rest = init.rest; out.triggers.push(...init.triggers); out.lines.push(...init.lines); }
  }
  // 6. 0.8.351 (O-REROLL-B): the DICE rerolls with their printed scope (Silver Exorcism, Brutal Arrows, Axe Expertise,
  // Executioner of Undeath, Power of Xaos) — `rerollDiceText.ts readRerollDiceFeature`.
  {
    const dice = readRerollDiceFeature(out.rest, name);
    if (dice.lines.length) { out.rest = dice.rest; out.triggers.push(...dice.triggers); out.lines.push(...dice.lines); }
  }

  return out;
}

/** The racial powers that name an ally's race on the board (a hero carries no race; its racial powers say it). */
const RACE_POWERS: Record<string, string[]> = {
  eladrin: ['fey step'],
  drow: ['cloud of darkness', 'darkfire'],
  elf: ['elven accuracy'],
  dwarf: [],
};
