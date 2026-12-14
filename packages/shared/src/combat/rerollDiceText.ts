/**
 * 0.8.351 (lane O-REROLL-B) — the card text of the DICE rerolls: which of a damage roll's dice a line rerolls
 * (`Effect rerollDamage.dice`, settled by `engine/damageReroll.ts` in the attacker's own hit window).
 *
 * One grammar for every spelling of the family, read whole or not at all:
 *
 *   one die       "Reroll one damage die, using the second result even if it's lower" (Luckbender Gloves), "you can reroll the
 *                 result of one damage die against that target" (the Raven Queen's Shroud), "you can reroll a single damage
 *                 die", "you can reroll one damage die that results in a 1, but you must use the second result" (Axe
 *                 Expertise), "you can reroll one of the extra damage dice granted by a critical hit" (Rod of Deadly Casting);
 *   any dice      "You can reroll each damage die once but must use the second result" (Sure Shot), "you can reroll any of
 *                 the damage dice, but must use the new result" (Soul Cutter), "You reroll as many of the damage dice as you
 *                 like, but you must use the second result" (Unleash Devastation), "you can reroll any damage die but must
 *                 use the second result" (Executioner of Undeath);
 *   low dice      "you can reroll any damage die roll of 1 or 2" (Silver Exorcism), "you can reroll any of the attack's damage
 *                 dice that come up as a 1 or a 2. You keep rerolling a die until you get a number other than 1 or 2" (Brutal
 *                 Arrows), "Reroll all of these damage dice that roll a 1 or a 2, and continue rerolling until you roll higher
 *                 than 2 on all the dice" (Vengeance's End), "reroll any damage die that results in 1 until you get a 2 or
 *                 higher" (Power of Xaos).
 *
 * A power's own Hit line ("3[W] + Dexterity modifier damage. You can reroll each damage die once …") puts the effect on the
 * Hit list; the attack reads it as its own answer (`attack.ts`, the hit window). A trigger's Effect line puts it on the
 * trigger. A feature's sentence with its scope (the creature, the keyword, the action point, the weapon) reads to an
 * automatic no-action `hit` trigger (`readRerollDiceFeature`).
 */
import type { AbilityKey, Effect, TriggerDef } from './types.js';
import { SPLIT_AFTER_DOT_BANG_QUERY_CAP, guarded, SENTENCE_START } from '../rules/lookbehindFree.js';

type Spec = Extract<Effect, { kind: 'rerollDamage' }>;

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, a: 1, an: 1 };
const n = (s: string): number => NUM[s.toLowerCase()] ?? parseInt(s, 10);

/** "the second result even if it's lower" / "the new result" / "either result" — the keep tail, anywhere in the clause. */
function keepOf(text: string): Spec['keep'] {
  return /\b(?:either|higher|better)\s+(?:result|roll)\b/i.test(text) ? 'higher' : 'second';
}

/** "a 1 or a 2" / "1 or 2" / "1s or 2s" / "a 1" — the highest face named. */
function facesOf(text: string): number {
  const faces = [...text.matchAll(/\b(\d)s?\b/g)].map(m => parseInt(m[1], 10));
  return faces.length ? Math.max(...faces) : 1;
}

/** Keep-tail words a dice clause may end with. */
const KEEP = String.raw`(?:,?\s*(?:and|but)?\s*(?:you\s+)?(?:must|can)\s+(?:use|keep|take)\s+the\s+(?:second|new|either|higher)\s+results?(?:,?\s*even\s+if\s+it'?s\s+lower)?|,\s*using\s+(?:the\s+second|either)\s+result(?:\s+even\s+if\s+it'?s\s+lower)?)?`;
const FACE = String.raw`(?:an?\s+)?\d(?:s)?`;
const FACES = String.raw`${FACE}(?:,?\s+(?:or\s+)?${FACE})*`;
const UNTIL = String.raw`(?:,?\s*(?:and\s+)?(?:continue\s+rerolling|you\s+keep\s+rerolling\s+a\s+die|keep\s+rerolling)?\s*until\s+(?:you\s+(?:get|roll)\s+(?:a\s+number\s+other\s+than\s+${FACES}|an?\s+\d\s+or\s+higher|higher\s+than\s+\d(?:\s+on\s+all\s+the\s+dice)?)|(?:it|they|all\s+the\s+dice)\s+(?:no\s+longer\s+results?\s+in\s+an?\s+\d|rolls?\s+higher\s+than\s+an?\s+\d|comes?\s+up\s+as\s+something\s+other\s+than\s+an?\s+\d)))?`;

/** One clause, read to a `rerollDamage` effect — the clause's own words from its head to its end; null when unread. */
export function readDamageDiceClause(clause: string): Spec | null {
  const c = clause.replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim();
  const head = String.raw`^(?:(?:after rolling damage|on your turn|in addition|also),\s*)?(?:you\s+|the\s+target\s+|that\s+ally\s+|the\s+ally\s+)?(?:can\s+|may\s+|must\s+)?(?:also\s+)?re-?rolls?\s+`;
  let m: RegExpExecArray | null;
  // one die
  if ((m = new RegExp(String.raw`${head}(?:the\s+result\s+of\s+)?(?:one|a\s+single)\s+(?:of\s+the\s+extra\s+damage\s+dice\s+granted\s+by\s+a\s+critical\s+hit|(?:weapon\s+)?damage\s+die(?:\s+(?:that\s+(?:results?\s+in|shows?|displays?|comes?\s+up\s+as)\s+(${FACES})))?)(?:\s+against\s+(?:that|the)\s+target)?(?:\s+each\s+time\s+you\s+roll\s+damage)?${KEEP}$`, 'i').exec(c))) {
    return { kind: 'rerollDamage', keep: keepOf(c), dice: 'one', ...(m[1] ? { atMost: facesOf(m[1]) } : {}) };
  }
  // the dice showing N or lower
  if ((m = new RegExp(String.raw`${head}(?:any|all)\s+(?:of\s+(?:the|these|the\s+attack's|the\s+power's)\s+)?(?:weapon\s+)?(?:damage\s+)?(?:die|dice)(?:\s+roll)?(?:\s+(?:that\s+)?(?:of|shows?|displays?|results?\s+in|comes?\s+up\s+as|has\s+a\s+result\s+of|rolls?|roll)\s+(${FACES}))${UNTIL}${KEEP}$`, 'i').exec(c))) {
    return { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: facesOf(m[1]), ...(/\buntil\b/i.test(c) ? { until: true } : {}) };
  }
  // any of the dice / each die once
  if (new RegExp(String.raw`${head}(?:each\s+damage\s+die\s+once|any\s+(?:of\s+the\s+)?damage\s+(?:die|dice)|as\s+many\s+of\s+the\s+damage\s+dice\s+as\s+you\s+like)${KEEP}$`, 'i').test(c)) {
    return { kind: 'rerollDamage', keep: keepOf(c), dice: 'each' };
  }
  return null;
}

/** Split a line into sentences, keeping each sentence's text. */
function sentencesOf(text: string): string[] {
  return text.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).map(s => s.trim()).filter(Boolean);
}

/**
 * The `parseEffectText` pre-pass: the dice-reroll sentences of a power's or item's line (each read whole), lifted out of
 * the text and returned as effects. "This reroll does not alter the damage for other targets hit by an area or close
 * attack" (the Raven Queen's Shroud) is the reroll's own rule and is read with it (`perTarget` is not modelled: the reroll
 * is made in the first target's window, see the module note — said in the semantics).
 */
export function liftRerollDice(text: string, label = 'reroll one damage die'): { rest: string; effects: Effect[] } {
  const effects: Effect[] = [];
  const keep: string[] = [];
  let pendingUntil: Spec | null = null;
  for (const s of sentencesOf(text)) {
    // "You keep rerolling a die until you get a number other than 1 or 2." — the previous sentence's own tail.
    if (pendingUntil && /^You keep rerolling a die until you get a number other than\b/i.test(s)) { pendingUntil.until = true; pendingUntil = null; continue; }
    if (/^This reroll does not alter the damage for other targets hit by an area or close attack\.?$/i.test(s) && effects.length) {
      // 0.8.353 (O-REROLL-C): read — the reroll changes only this target's damage on an area's shared roll (`perTarget`).
      const last = effects[effects.length - 1];
      const spec = last.kind === 'rerollDamage' ? last : last.kind === 'grantTrigger' ? last.trigger.then.effects?.find((x): x is Spec => x.kind === 'rerollDamage') : undefined;
      if (spec) spec.perTarget = true;
      continue;
    }
    // The Raven Queen's Shroud: "On your turn, you can reroll the result of one damage die against that target." — not an
    // answer of this use but a standing permission for the encounter (the mark's clock): a grant the user holds, offered in
    // its own hit window on its own turn against the power's target (`onlyOther`), a free action each time.
    const standing = /^On your turn, (you can reroll .+?) against (?:that|the) target\.?$/i.exec(s);
    if (standing) {
      const spec = readDamageDiceClause(standing[1]);
      if (spec) {
        effects.push({ kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'standing' },
          trigger: { when: 'hit', who: 'self', filter: { onlyOther: 'target', ownTurn: true }, then: { effects: [spec] }, actionCost: 'free', label, feature: 'rerollOneDamageDie' } });
        continue;
      }
    }
    // "Use this power after you make a damage roll …" — the item power's trigger words, read by the trigger grammar.
    // "…any damage die that has a result of 1 or 2" is the standing brutal floor (`damageDieMin`, effectText) — left to it.
    const e = /\bresult of \d/i.test(s) ? null : readDamageDiceClause(s);
    if (e) { effects.push(e); pendingUntil = e.dice === 'atMost' ? e : null; continue; }
    pendingUntil = null;
    keep.push(s);
  }
  return { rest: effects.length ? keep.join(' ') : text, effects };
}

const LIST_SEP = /,\s*(?:or\s+)?|\s+or\s+/i;
const words = (list: string): string[] => list.replace(/\ban?\s+/gi, '').split(LIST_SEP).map(w => w.trim().toLowerCase()).filter(Boolean);

/** What the feature pre-pass read: the triggers and the sentences they account for. */
export interface RerollDiceFeatureRead { rest: string; triggers: TriggerDef[]; lines: Array<{ text: string; verdict: 'automated' | 'noted'; note?: string; family?: string }> }

/**
 * The `compileFeature` pre-pass for a feature's, feat's or item property's dice rerolls with their printed scope: an
 * automatic, no-action `hit` trigger on the owner's own hits (`Effect rerollDamage` in the attacker's hit window, the same
 * settlement as a card's answer).
 */
export function readRerollDiceFeature(text: string, name: string): RerollDiceFeatureRead {
  const out: RerollDiceFeatureRead = { rest: text, triggers: [], lines: [] };
  const feature = name.toLowerCase().replace(/[^a-z0-9]+/g, '') + 'Dice';
  const add = (whole: string, filter: NonNullable<TriggerDef['filter']>, spec: Spec): void => {
    out.triggers.push({ when: 'hit', who: 'self', ...(Object.keys(filter).length ? { filter } : {}), then: { effects: [spec] }, actionCost: 'none', auto: true, label: name, feature });
    out.lines.push({ text: whole.trim(), verdict: 'automated' });
    out.rest = out.rest.replace(whole, ' ').replace(/\s+/g, ' ').trim();
  };
  let m: RegExpExecArray | null;
  // Silver Exorcism: "When you attack a demon, a devil, a shapechanger, or an undead using a fire or radiant power, you can
  // reroll any damage die roll of 1 or 2."
  if ((m = guarded(/When you attack ((?:an?\s+)?[a-z]+(?:,\s*(?:or\s+)?(?:an?\s+)?[a-z]+)*,?(?:\s+or\s+(?:an?\s+)?[a-z]+)?) using an? ([a-z]+(?:\s+or\s+[a-z]+)*) power, (you can reroll [^.]+)\./i, SENTENCE_START).exec(out.rest))) {
    const spec = readDamageDiceClause(m[3]);
    if (spec) add(m[0], { otherIs: { kind: 'target.creatureType', any: words(m[1]) }, keyword: words(m[2]) }, spec);
  }
  // Brutal Arrows: "When you spend an action point to make a ranged or an area attack, you can reroll any of the attack's
  // damage dice that come up as a 1 or a 2. You keep rerolling a die until you get a number other than 1 or 2."
  if ((m = guarded(/When you spend an action point to make an? ((?:melee|ranged|close|area)(?:\s+or\s+an?\s+(?:melee|ranged|close|area))*) attack, (you can reroll [^.]+)\.(\s*You keep rerolling a die until you get a number other than [^.]+\.)?/i, SENTENCE_START).exec(out.rest))) {
    const spec = readDamageDiceClause(m[2]);
    if (spec) {
      if (m[3] && spec.dice === 'atMost') spec.until = true;
      add(m[0], { apAttack: true, attackKind: words(m[1]) as Array<'melee' | 'ranged' | 'close' | 'area'> }, spec);
    }
  }
  // Axe Expertise: "Also, when rolling damage for a weapon attack you make with an axe, you can reroll one damage die that
  // results in a 1, but you must use the second result."; Executioner of Undeath: "Whenever you make a weapon attack using an
  // axe or a heavy blade against an undead creature, you can reroll any damage die but must use the second result."
  if ((m = guarded(/(?:Also,\s*)?(?:when rolling damage for a weapon attack you make with|whenever you make a weapon attack using) an? ([a-z]+(?: [a-z]+)?(?:\s+or\s+an?\s+[a-z]+(?: [a-z]+)?)*)(?: against an? ([a-z]+) creature)?, (you can reroll [^.]+)\./i, SENTENCE_START).exec(out.rest))) {
    const spec = readDamageDiceClause(m[3]);
    if (spec) add(m[0], { weaponOnly: true, weaponGroups: words(m[1]), ...(m[2] ? { otherIs: { kind: 'target.creatureType', any: [m[2].toLowerCase()] } } : {}) }, spec);
  }
  // Power of Xaos: "When you deal damage with a cold, fire, lightning, thunder, or elemental attack, reroll any damage die
  // that results in 1 until you get a 2 or higher."
  if ((m = guarded(/When you deal damage with an? ([a-z]+(?:,\s*(?:or\s+)?[a-z]+)*(?:,?\s+or\s+[a-z]+)?) attack, (reroll [^.]+)\./i, SENTENCE_START).exec(out.rest))) {
    const spec = readDamageDiceClause(m[2]);
    if (spec) add(m[0], { keyword: words(m[1]) }, spec);
  }
  return out;
}

const ABILITY_KEY: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };

/**
 * The PRICE printed with a damage reroll, read off the card's notes so the reroll is no longer refused as free (0.8.330's
 * ROLL_DRAWBACK rule): "You then take psychic damage equal to twice your level" (Demonic Bargain — the owner takes it when
 * the answer is made), and Damage Gambit's pair "If the new result is higher than the triggering damage roll's result, you
 * deal extra damage equal to your Charisma modifier. If the new result is lower, you take psychic damage equal to your
 * Charisma modifier" (settled with the reroll: `rerollDamage.gambit`). `used` are the note indices read.
 */
export function readDamageRerollPrices(notes: readonly string[], level: number): { effects: Effect[]; gambit?: { ability: AbilityKey; type?: string }; used: number[] } {
  const out: { effects: Effect[]; gambit?: { ability: AbilityKey; type?: string }; used: number[] } = { effects: [], used: [] };
  const higher = notes.findIndex(x => /^if the new result is higher than the triggering damage roll's result, you deal extra damage equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\.?$/i.test(x.trim()));
  const lower = notes.findIndex(x => /^if the new result is lower, you take ([a-z]+ )?damage equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\.?$/i.test(x.trim()));
  if (higher >= 0 && lower >= 0) {
    const h = /(strength|constitution|dexterity|intelligence|wisdom|charisma) modifier/i.exec(notes[higher])!;
    const l = /take ([a-z]+ )?damage equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma)/i.exec(notes[lower])!;
    if (h[1].toLowerCase() === l[2].toLowerCase()) {
      out.gambit = { ability: ABILITY_KEY[h[1].toLowerCase()], ...(l[1] ? { type: l[1].trim().toLowerCase() } : {}) };
      out.used.push(higher, lower);
    }
  }
  notes.forEach((x, i) => {
    const m = /^(?:you\s+)?(?:then\s+)?take\s+([a-z]+\s+)?damage\s+equal\s+to\s+(twice|two times|one-half|half)?\s*your\s+level\.?$/i.exec(x.trim());
    if (!m) return;
    const f = m[2] ? (/^(?:twice|two times)$/i.test(m[2]) ? 2 : 0.5) : 1;
    out.effects.push({ kind: 'damage', who: 'self', damage: { flat: Math.floor(level * f), type: m[1] ? [m[1].trim().toLowerCase()] : [] } } as Effect);
    out.used.push(i);
  });
  return out;
}

// ── 0.8.351 (O-REROLL-B): the reroll shapes O-REROLL-A left unmade ─────────────────────────────────────────────────────

const keyOf = (label: string): string => (label.toLowerCase().match(/[a-z0-9]+/g) ?? ['reroll']).map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join('');

/** A one-use extra d20 (or `n`) before the roll — "roll twice and use either result" read off the roll as made (the
 *  standing `rollTwice` modifier: the dice are rolled together, the best kept; no reroll after). */
function extraD20(label: string, n: number, oneUse: boolean, against?: 'target'): Effect {
  return { kind: 'modifier', modifier: { source: label, applies: 'rollTwice', type: 'untyped', value: n, ...(against ? { against: { vsCreature: against } } : {}) }, duration: 'encounter', who: 'self', ...(oneUse ? { oneUse: true } : {}) } as Effect;
}

/**
 * The `parseEffectText` pre-pass for the "roll twice / an extra d20" lines — a distinct shape from a reroll on a miss: the
 * dice are rolled together and the best is the roll (`Modifier rollTwice`, `attack.ts activeRollTwice`):
 *   Undying Enmity: "You roll an extra d20 for the next attack you make and choose which die to use as the attack roll (you
 *   cannot reroll any of these attack rolls). If you are bloodied when you use this power, roll two extra d20s instead of
 *   one." — a one-use extra die (two when bloodied), spent by the next attack;
 *   Sign of Challenge: "Whenever you attack the target, you roll twice and use either result. … These benefits last until the
 *   end of the encounter." — against the power's target, for the encounter.
 */
export function liftExtraD20(text: string, label: string, lineDuration?: unknown): { rest: string; effects: Effect[] } {
  const effects: Effect[] = [];
  let rest = text;
  rest = rest.replace(/You roll an extra d20 for the next attack you make and choose which die to use as the attack roll(?: \(you cannot reroll any of these attack rolls\))?\.\s*(If you are bloodied when you use this power, roll two extra d20s instead of one\.)?/i, (_a, bloodied?: string) => {
    effects.push(bloodied ? { kind: 'when', predicate: { kind: 'self.bloodied' }, then: [extraD20(label, 2, true)], else: [extraD20(label, 1, true)] } : extraD20(label, 1, true));
    return ' ';
  });
  if (lineDuration === 'encounter' || /These benefits last until the end of the encounter\.?/i.test(rest)) {
    rest = rest.replace(/Whenever you attack the target, you roll twice and use either result\.\s*/i, () => { effects.push(extraD20(label, 1, false, 'target')); return ' '; });
  }
  return { rest: effects.length ? rest.replace(/\s+/g, ' ').trim() : text, effects };
}

/** What the feature pre-pass read (`readRerollShapesFeature`). */
export interface RerollShapesRead { rest: string; triggers: TriggerDef[]; lines: Array<{ text: string; verdict: 'automated' | 'noted'; note?: string; family?: string }>; features: string[] }

/** A grant handed by the action point's spend ("When you spend an action point to take an extra action, …"). */
function apGrant(label: string, grant: Effect): TriggerDef {
  return { when: 'spendActionPoint', who: 'self', then: { effects: [grant] }, actionCost: 'none', auto: true, label, feature: keyOf(label) };
}

/**
 * The `compileFeature` pre-pass for the reroll shapes with a condition or a price O-REROLL-A left by hand:
 *   Kulkor Persistence — the action point's axe/hammer/mace (versatile) attack, rerolled only when it misses every target;
 *   Pouncing Action — the reroll half of an action point's charge (the speed + 2 and the free movement stay by hand);
 *   Speaker's Action — one d20 of the turn (an attack roll or a saving throw) rolled again, either result; the damage-die
 *     and skill-check halves stay by hand;
 *   Shed Bulk for Speed — two rerolls until the end of the next turn, each with its price (1d10 + one-half level damage,
 *     taken when the reroll is made) and either result;
 *   Predatory Spirit — after longtooth or razorclaw shifting, one primal attack roll that misses, either result;
 *   Elven Beast Mastery — elven accuracy answers the beast companion's roll too (`features` 'elvenBeastMastery').
 */
export function readRerollShapesFeature(text: string, name: string, level: number): RerollShapesRead {
  const out: RerollShapesRead = { rest: text, triggers: [], lines: [], features: [] };
  const take = (m: RegExpExecArray): void => {
    out.lines.push({ text: m[0].trim(), verdict: 'automated' });
    out.rest = out.rest.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
  };
  const label = name;
  let m: RegExpExecArray | null;
  // Kulkor Persistence.
  if ((m = /When you spend an action point to attack with ((?:an? [a-z]+,?\s*)+(?:or an? [a-z]+)) that has the ([a-z]+) property, and that attack misses every target, you can reroll one attack roll but must use the second result\./i.exec(out.rest))) {
    out.triggers.push({ when: 'missed', who: 'self', filter: { apAttack: true, weaponGroups: words(m[1]), weaponProperty: [m[2].toLowerCase()], missesEveryTarget: true }, then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
    take(m);
  }
  // Pouncing Action: the reroll half.
  if ((m = /When you spend an action point to make a charge attack, (you move your speed \+ 2 as part of the charge, your movement for the charge doesn.t provoke opportunity attacks), and you can reroll one attack roll made as part of the charge\./i.exec(out.rest))) {
    out.triggers.push({ when: 'missed', who: 'self', filter: { apAttack: true, ownerIs: { kind: 'self.has', condition: 'charging' } }, then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
    const movement = m[1];
    take(m);
    out.lines.push({ text: movement, verdict: 'noted', note: `${movement} — by hand (the reroll of the charge's attack roll is made)`, family: 'move.charge' });
  }
  // Speaker's Action.
  if ((m = /When you spend an action point to take an extra action, you can also reroll one die you roll during the same turn for an attack roll, a damage roll, a skill check, or a saving throw and use either result\./i.exec(out.rest))) {
    // 0.8.353 (O-REROLL-C): the damage die and the skill check are heads of the same once grant (`also[].then`): one die of
    // the damage roll (the seat picks it, either result kept), the failed check rolled again (either result).
    out.triggers.push(apGrant(label, { kind: 'grantTrigger', who: 'self', duration: 'thisTurn', grant: { uses: 'once' },
      trigger: { when: 'missed', who: 'self', alsoWhen: 'saveFailed', then: { effects: [{ kind: 'rollTwice' }, { kind: 'rerollSave' }] }, actionCost: 'none', auto: false, offer: true, offerDefault: 'decline', label, feature: keyOf(label),
        also: [{ when: 'hit', who: 'self', then: { effects: [{ kind: 'rerollDamage', keep: 'higher', dice: 'one' }] } }, { when: 'skillCheckFailed', who: 'self', then: { effects: [{ kind: 'rerollCheck', keep: 'higher' }] } }] } } as Effect));
    take(m);
  }
  // Shed Bulk for Speed: the price read.
  if ((m = /When you spend an action point to take an extra action, you can reroll (two|three) different attack rolls before the end of your next turn\. When you make one of these rerolls, you take (\d+d\d+)( \+ one-half your level)? damage and use either result\./i.exec(out.rest))) {
    const half = m[3] ? Math.floor(level / 2) : 0;
    out.triggers.push(apGrant(label, { kind: 'grantTrigger', who: 'self', duration: 'eont', grant: { uses: 'once', count: NUM[m[1].toLowerCase()] ?? 2 },
      trigger: { when: 'missed', who: 'self', then: { effects: [{ kind: 'rollTwice' }, { kind: 'damage', who: 'self', damage: { dice: m[2], ...(half ? { flat: half } : {}), type: [] } } as Effect] }, actionCost: 'none', auto: false, offer: true, offerDefault: 'decline', label, feature: keyOf(label) } } as Effect));
    take(m);
  }
  // Predatory Spirit.
  if ((m = /When you use ([a-z' -]+?) or ([a-z' -]+?), once before the end of your next turn you can reroll one attack roll with an? ([a-z]+) attack power that misses and take either result\./i.exec(out.rest))) {
    out.triggers.push({ when: 'usedPower', who: 'self', filter: { powerName: [m[1].toLowerCase(), m[2].toLowerCase()] }, actionCost: 'none', auto: true, label, feature: keyOf(label),
      then: { effects: [{ kind: 'grantTrigger', who: 'self', duration: 'eont', grant: { uses: 'once' },
        trigger: { when: 'missed', who: 'self', filter: { keyword: [m[3].toLowerCase()] }, then: { effects: [{ kind: 'rollTwice' }] }, actionCost: 'none', auto: false, offer: true, offerDefault: 'decline', label, feature: `${keyOf(label)}Grant` } } as Effect] } });
    take(m);
  }
  // Elven Beast Mastery's second sentence.
  if ((m = /You can use your elven accuracy racial power to reroll an attack roll you made or one your beast companion made\./i.exec(out.rest))) {
    out.features.push('elvenBeastMastery');
    take(m);
  }
  return out;
}

// ── 0.8.351 (O-REROLL-B): skill-check and initiative rerolls (`engine/checkReroll.ts`) ─────────────────────────────────

const KNOWLEDGE = ['arcana', 'dungeoneering', 'history', 'nature', 'religion'];
const SKILLS = new Set(['acrobatics', 'arcana', 'athletics', 'bluff', 'diplomacy', 'dungeoneering', 'endurance', 'heal', 'history', 'insight', 'intimidate', 'nature', 'perception', 'religion', 'stealth', 'streetwise', 'thievery']);

/** "an Arcana check, a History check, or a Religion check" / "a Bluff, a Diplomacy, or an Intimidate" / "a knowledge" /
 *  "a skill" → the skills (lowercase; [] = any skill); null when a word is not a skill. */
export function skillListOf(list: string): string[] | null {
  const items = list.toLowerCase().replace(/\bchecks?\b/g, ' ').split(/,\s*(?:or\s+)?|\s+or\s+/).map(w => w.replace(/^\s*(?:an?|the)\s+/, '').trim()).filter(Boolean);
  const out: string[] = [];
  for (const w of items) {
    if (w === 'skill') return [];
    if (w === 'knowledge') { out.push(...KNOWLEDGE); continue; }
    if (!SKILLS.has(w)) return null;
    out.push(w);
  }
  return out.length ? [...new Set(out)] : null;
}

/**
 * A skill-check head (lowercased, as the trigger grammar holds it): "You make an Arcana check and dislike the result", "You
 * roll a Bluff check and dislike the result", "You fail a Bluff, Diplomacy, or Intimidate check", "You make a skill check
 * and dislike the result", "An ally fails a Bluff, a Diplomacy, or an Intimidate check", "An ally within 5 squares of you
 * makes a knowledge check and dislikes the result". A check with a purpose or an opponent ("to balance or hop down",
 * "opposed by another creature", "to perform a ritual", "using a skill in which you're trained") is not read.
 */
export function readCheckHead(s: string): { when: 'skillCheckFailed'; who: 'self' | 'ally'; filter?: NonNullable<TriggerDef['filter']> } | null {
  const m = /^(?:(?:when(?:ever)?|if)\s+)?(you|an ally(?: within (\d+) squares of you)?) (?:makes?|rolls?|fails?) (an? [a-z, ]+?(?:,? or an? [a-z]+| or [a-z]+)?) check(?: against an enemy)?(?: and dislikes? the result)?\.?$/.exec(s.trim());
  if (!m) return null;
  const skills = skillListOf(m[3]);
  if (!skills) return null;
  const filter: NonNullable<TriggerDef['filter']> = { ...(skills.length ? { skill: skills } : {}), ...(m[2] ? { range: parseInt(m[2], 10) } : {}) };
  return { when: 'skillCheckFailed', who: m[1] === 'you' ? 'self' : 'ally', ...(Object.keys(filter).length ? { filter } : {}) };
}

const ABIL_WORD: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };

/**
 * The `parseEffectText` pre-pass for the check rerolls: "Reroll the Arcana check, keeping the better of the two results",
 * "You reroll the Bluff check and must use the second result", "The target rerolls the skill check and uses either result",
 * "You reroll the check with a +4 bonus, and you can use either result", "Reroll the Stealth check with a bonus equal to
 * your Wisdom modifier", with the follow-ups "You decide whether to make the reroll before the DM announces the result."
 * (the engine's answer comes at once) and "You can use whichever result you prefer." / "Use the second result, even if it's
 * lower." — and the initiative rerolls: "Each target can reroll his or her initiative but must use the second result",
 * "You and each ally in the burst can reroll initiative and choose either result", "You reroll initiative but must use the
 * second result".
 */
export function liftRerollCheck(text: string, abilities?: Record<AbilityKey, number>): { rest: string; effects: Effect[] } {
  const effects: Effect[] = [];
  const keepWords = (w: string | undefined): 'second' | 'higher' => (w && /either|better|higher|whichever/i.test(w) ? 'higher' : 'second');
  const kept: string[] = [];
  let last: Extract<Effect, { kind: 'rerollCheck' }> | null = null;
  for (const s of sentencesOf(text)) {
    let m: RegExpExecArray | null;
    if ((m = /^(?:you |the target |the ally |that ally )?(?:can )?re-?rolls? the (?:triggering |skill |knowledge |[a-z]+ (?:or [a-z]+ )?)?check(?: with an? \+(\d+) (?:power )?bonus| with a (?:power )?bonus equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier)?(?:,? (?:and )?(?:you can |you must |must |can )?(?:use|uses|keep|keeping|take) (either result|the second result|the better of the two results|the higher result|the new result))?(?:,? even if it'?s lower)?\.?$/i.exec(s))) {
      const bonus = m[1] ? parseInt(m[1], 10) : m[2] && abilities ? Math.max(0, Math.floor(((abilities[ABIL_WORD[m[2].toLowerCase()]] ?? 10) - 10) / 2)) : 0;
      if (m[2] && !abilities) { kept.push(s); last = null; continue; }
      last = { kind: 'rerollCheck', keep: keepWords(m[3]), ...(bonus ? { bonus } : {}) };
      effects.push(last);
      continue;
    }
    if (last && /^You decide whether to make the reroll before the DM announces the result\.?$/i.test(s)) continue;
    if (last && /^(?:You can use whichever result you prefer|You can use the higher of the two rolls)\.?$/i.test(s)) { last.keep = 'higher'; continue; }
    if (last && /^(?:You must use|Use) the (?:second|new) result(?:, even if it'?s lower)?\.?$/i.test(s)) { last.keep = 'second'; continue; }
    if ((m = /^(each target|you and each ally in the burst|you) (?:can )?re-?rolls? (?:his or her |your |their )?initiative(?:,? (?:but|and) (?:must use|choose|use) (either result|the second result))?\.?$/i.exec(s))) {
      const keepI = keepWords(m[2]);
      // "You and each ally in the burst" — the user and its allies in the area (never an enemy the burst also covers).
      if (/^you and each ally/i.test(m[1])) effects.push({ kind: 'rerollInitiative', keep: keepI, who: 'self' }, { kind: 'rerollInitiative', keep: keepI, who: 'eachAllyInArea' });
      else effects.push({ kind: 'rerollInitiative', keep: keepI, who: /^you$/i.test(m[1]) ? 'self' : 'target' });
      last = null;
      continue;
    }
    last = null;
    kept.push(s);
  }
  return { rest: effects.length ? kept.join(' ') : text, effects };
}

/** Primal Instinct: "When you roll initiative at the start of any encounter, one ally within 5 squares of you can reroll his
 *  or her initiative." — the `startOfEncounter` trigger whose answer rerolls the lowest ally's die. */
export function readInitiativeFeature(text: string, name: string): { rest: string; triggers: TriggerDef[]; lines: Array<{ text: string; verdict: 'automated' }> } {
  const m = /When you roll initiative(?: at the start of (?:any|an|each) encounter)?, one ally within (\d+) squares of you can reroll his or her initiative\./i.exec(text);
  if (!m) return { rest: text, triggers: [], lines: [] };
  return {
    rest: text.replace(m[0], ' ').replace(/\s+/g, ' ').trim(),
    triggers: [{ when: 'startOfEncounter', who: 'self', then: { effects: [{ kind: 'rerollInitiative', keep: 'second', oneAllyWithin: parseInt(m[1], 10) }] }, actionCost: 'none', auto: true, label: name, feature: keyOf(name) }],
    lines: [{ text: m[0], verdict: 'automated' }],
  };
}
