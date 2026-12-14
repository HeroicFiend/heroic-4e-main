/**
 * 0.8.353 (lane O-REROLL-C) — the damage-reroll lines O-REROLL-A and O-REROLL-B left by hand: the partial-dice family
 * granted for a while, granted to OTHER creatures, priced by an action point, bound to an item, and the exploding die.
 * Every line is read whole or not at all (a sentence this module does not take reaches the grammar as before).
 *
 * The power-line pre-pass (`liftRerollPartial`, a `parseEffectText` pre-pass beside O-REROLL-B's `liftRerollDice`):
 *
 *   Raptor's Eye Rage     "Until the rage ends, you can reroll a single damage die each time you roll damage." — a standing
 *                         grant on the rage's clock; the seat picks the die (`engine/damageDicePick.ts`);
 *   Argent Mantle         "Until the end of the encounter, you can reroll the damage roll for any avenger attack power you
 *                         use, including this one, and you must use the second result." — a standing grant on the
 *                         avenger's attack powers for the encounter, and "this one" (the card's own Hit list, made by the
 *                         brain's rule, as O-REROLL-B's own-hit rerolls are);
 *   Beacon of Dol Arrah   "Until the end of your next turn, each target can reroll any damage die roll of 1 or 2 when using
 *                         a radiant attack power." — each target (the user and the allies in the burst) HOLDS the grant;
 *   Poetic Flourish       "Until the end of your next turn, each target can reroll one damage die, using either result, each
 *                         time he or she hit an enemy with an attack." — each ally holds it; its own seat picks the die;
 *   Inescapable Fate      "Until the end of your next turn, when the target is hit by an attack, the attacker rerolls the
 *                         attack's damage roll and uses the higher result." — the bard's standing grant answers ANYONE's
 *                         hit on the target (`filter.rollBy 'anyone'`), no choice in it;
 *   Leave It Dead         "Until the end of the encounter, whenever you or an ally rolls the maximum result on any damage
 *                         die against the target, reroll the die and add that result as extra damage …" — the exploding die
 *                         (`rerollDamage.dice 'max'`) on the user's and the allies' hits on the target;
 *   Timeless Step         "Your melee weapon attacks and ranged weapon attacks against enemies in the aura gain the brutal 2
 *                         weapon property" — the [W] dice showing 2 or less, rolled until higher, against an enemy within
 *                         the aura's size, on the aura's clock.
 *
 * The feature pre-pass (`readRerollPartialFeature`, before O-REROLL-A's `readRerollFeature`): Brutal Tactics (the flanking
 * ally's 1s — `rollBy 'ally'` + `flanksWithOwner`), Justice's Wrath (the first enemy that damages you is marked; your dice
 * showing 1 against it), the Level 5 Stormraider Feature (first turn, initiative above every enemy), Sneaky Stabber (the
 * Sneak Attack dice, brutal 1 against an adjacent target), Brutal Reach (raging, two-handed reach weapon, [W] dice showing
 * 1), Dawn Hunter Training (elven accuracy on a damage roll, all the dice, the higher), Daggermaster's and Kensei Control
 * Action (the action point's damage half), Pelor's Scepter (its elemental tier), Manual of Ninjutsu (on the hit, the item
 * level's tier), Vorpal Weapon (the exploding die, kept adding).
 *
 * The item-power respell (`respellRerollItemPower`, before compilePcPower lifts "Use this power when …"): Staff of Fiery
 * Might's "Use this power when using a power that has the fire keyword. After rolling damage, you can reroll a number of
 * damage dice equal to or less than <N>." — the user's damage roll with a fire power, up to N dice the seat picks.
 */
import type { DurationShorthand, Effect, Predicate, TriggerDef } from './types.js';
import { SPLIT_AFTER_DOT_BANG_QUERY_CAP } from '../rules/lookbehindFree.js';

type Spec = Extract<Effect, { kind: 'rerollDamage' }>;

const keyOf = (label: string): string => (label.toLowerCase().match(/[a-z0-9]+/g) ?? ['reroll']).map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join('');
const sentencesOf = (text: string): string[] => text.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).map(s => s.trim()).filter(Boolean);
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const num = (s: string): number => NUM[s.toLowerCase()] ?? parseInt(s, 10);
const plainName = (s: string): string => s.replace(/\s*\+\d+\s*$/, '').trim();

function clockOf(words: string): DurationShorthand | null {
  const t = words.toLowerCase();
  if (/^the rage ends$|^the stance ends$/.test(t)) return 'stance';
  if (/^the end of the encounter$/.test(t)) return 'encounter';
  if (/^the end of your next turn$/.test(t)) return 'eont';
  if (/^the start of your next turn$/.test(t)) return 'sont';
  if (/^the end of your turn$/.test(t)) return 'thisTurn';
  return null;
}

/** A standing grant (the holder's trigger for the clock) carrying one damage-reroll answer. */
function standingGrant(label: string, who: 'self' | 'target', duration: DurationShorthand, trigger: Omit<TriggerDef, 'then' | 'label' | 'feature'>, spec: Spec): Effect {
  return { kind: 'grantTrigger', who, duration, grant: { uses: 'standing' },
    trigger: { ...trigger, then: { effects: [spec] }, label, feature: `${keyOf(label)}Dice` } as TriggerDef } as Effect;
}

/**
 * The `parseEffectText` pre-pass: the power lines above, lifted out of the text and returned as effects. `notes` are the
 * sentences a lifted line leaves by hand, said in the card's words.
 */
export function liftRerollPartial(text: string, label: string): { rest: string; effects: Effect[]; notes: string[] } {
  const effects: Effect[] = [];
  const notes: string[] = [];
  const kept: string[] = [];
  const all = sentencesOf(text);
  // Timeless Step: the aura the same line activates (its size and clock bound "enemies in the aura").
  const aura = /\bYou activate an aura (\d+) that lasts until (the end of your next turn|the end of the encounter)\b/i.exec(text);
  for (const s of all) {
    let m: RegExpExecArray | null;
    // Raptor's Eye Rage (and the same words on any clock).
    if ((m = /^Until (the rage ends|the stance ends|the end of the encounter|the end of your next turn), you can reroll (?:a single|one) damage die each time you roll damage\.?$/i.exec(s))) {
      effects.push(standingGrant(label, 'self', clockOf(m[1])!, { when: 'hit', who: 'self', actionCost: 'none', offer: true, offerDefault: 'decline' }, { kind: 'rerollDamage', keep: 'second', dice: 'one' }));
      continue;
    }
    // Argent Mantle.
    if ((m = /^Until (the end of the encounter|the end of your next turn), you can reroll the damage roll for any ([a-z]+) attack power you use(, including this one)?, and you must use the second result\.?$/i.exec(s))) {
      effects.push(standingGrant(label, 'self', clockOf(m[1])!, { when: 'hit', who: 'self', filter: { powerClass: [m[2].toLowerCase()] }, actionCost: 'none', offer: true, offerDefault: 'decline' }, { kind: 'rerollDamage', keep: 'second' }));
      // "…including this one": the card's own damage roll — an Effect-line dice reroll moves to the Hit list when the card
      // attacks (compilePcPower), made there by the brain's rule.
      if (m[3]) effects.push({ kind: 'rerollDamage', keep: 'second' });
      continue;
    }
    // Beacon of Dol Arrah.
    if ((m = /^Until (the end of your next turn|the end of the encounter), each target can reroll any damage die roll of (\d)(?: or (\d))? when using an? ([a-z]+) attack power\.?$/i.exec(s))) {
      effects.push(standingGrant(label, 'target', clockOf(m[1])!, { when: 'hit', who: 'self', filter: { keyword: [m[4].toLowerCase()] }, actionCost: 'none', auto: true },
        { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: Math.max(num(m[2]), m[3] ? num(m[3]) : 0) }));
      continue;
    }
    // Poetic Flourish Attack.
    if ((m = /^Until (the end of your next turn|the end of the encounter), each target can reroll one damage die, using either result, each time he or she hits? an enemy with an attack\.?$/i.exec(s))) {
      effects.push(standingGrant(label, 'target', clockOf(m[1])!, { when: 'hit', who: 'self', filter: { otherIs: { kind: 'target.isEnemy' } }, actionCost: 'none', offer: true, offerDefault: 'decline' },
        { kind: 'rerollDamage', keep: 'higher', dice: 'one' }));
      continue;
    }
    // Inescapable Fate.
    if ((m = /^Until (the end of your next turn|the end of the encounter), when the target is hit by an attack, the attacker rerolls the attack's damage roll and uses the higher result\.?$/i.exec(s))) {
      effects.push(standingGrant(label, 'self', clockOf(m[1])!, { when: 'hit', who: 'self', filter: { rollBy: 'anyone', onlyOther: 'target' }, actionCost: 'none', auto: true },
        { kind: 'rerollDamage', keep: 'higher' }));
      continue;
    }
    // Leave It Dead (Hit and Miss lines).
    if ((m = /^Until (the end of the encounter|the end of your next turn), whenever you or an ally rolls the maximum result on any damage die against the target, reroll the die and add that result as extra damage to the total damage dealt\.?$/i.exec(s))) {
      effects.push(standingGrant(label, 'self', clockOf(m[1])!, { when: 'hit', who: 'self', filter: { rollBy: 'selfOrAlly', onlyOther: 'target' }, actionCost: 'none', auto: true },
        { kind: 'rerollDamage', keep: 'second', dice: 'max' }));
      continue;
    }
    // Timeless Step.
    if (aura && (m = /^Your melee weapon attacks and ranged weapon attacks against enemies in the aura gain the brutal (\d) weapon property(?: \(against those enemies, reroll any weapon damage die that shows [^)]*\))?\.?$/i.exec(s))) {
      const within: Predicate = { kind: 'and', all: [{ kind: 'target.isEnemy' }, { kind: 'target.within', squares: parseInt(aura[1], 10) }] };
      effects.push(standingGrant(label, 'self', clockOf(aura[2])!, { when: 'hit', who: 'self', filter: { weaponOnly: true, attackKind: ['melee', 'ranged'], otherIs: within }, actionCost: 'none', auto: true },
        { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: parseInt(m[1], 10), until: true, weaponDiceOnly: true }));
      continue;
    }
    kept.push(s);
  }
  return effects.length ? { rest: kept.join(' '), effects, notes } : { rest: text, effects, notes };
}

/**
 * Staff of Fiery Might's item power, respelled into the words the trigger grammar and `liftRerollPartial` read: "Use this
 * power when using a power that has the fire keyword. After rolling damage, you can reroll a number of damage dice equal to
 * or less than 1. You must keep the new results, and you can't reroll any die more than once." → "Use this power after you
 * roll damage for a fire attack power. You can reroll up to 1 damage die and must keep the new results." Unchanged when the
 * words differ.
 */
export function respellRerollItemPower(line: string | null | undefined): string | null | undefined {
  if (!line) return line;
  const m = /Use this power when using a power that has the ([a-z]+) keyword\.\s*After rolling damage, you can reroll a number of damage dice equal to or less than (\d+)\.\s*You must keep the new results, and you can't reroll any die more than once\./i.exec(line);
  if (!m) return line;
  return line.replace(m[0], `Use this power after you roll damage for a ${m[1].toLowerCase()} attack power. You can reroll up to ${m[2]} damage dice and must keep the new results.`);
}

/** "You can reroll up to N damage dice and must keep the new results." — the respelled body (`dice 'upTo'`). */
export function liftUpToDice(text: string): { rest: string; effects: Effect[] } {
  const m = /(?:^|\s)You can reroll up to (\d+) damage dice and must keep the new results\.?/i.exec(text);
  if (!m) return { rest: text, effects: [] };
  return { rest: text.replace(m[0], ' ').replace(/\s+/g, ' ').trim(), effects: [{ kind: 'rerollDamage', keep: 'second', dice: 'upTo', count: parseInt(m[1], 10) }] };
}

/** What the feature pre-pass read. */
export interface RerollPartialFeatureRead {
  rest: string; triggers: TriggerDef[]; modifiers: never[]; features: string[];
  lines: Array<{ text: string; verdict: 'automated' | 'noted'; note?: string; family?: string }>;
}

/**
 * The `compileFeature` pre-pass (see the module note). `itemLevel` — the item's level (Manual of Ninjutsu's "Level 13 or
 * 18: …" tiers); `name` — the feature's or the item's name (an item's own weapon is bound by it).
 */
export function readRerollPartialFeature(text: string, name: string, opts: { itemLevel?: number | null; kind?: string } = {}): RerollPartialFeatureRead {
  const out: RerollPartialFeatureRead = { rest: text, triggers: [], modifiers: [], features: [], lines: [] };
  const label = plainName(name);
  const feature = keyOf(label);
  let sentences = sentencesOf(text);
  const take = (used: string[]): void => {
    for (const u of used) out.lines.push({ text: u, verdict: 'automated' });
    sentences = sentences.filter(s => !used.includes(s));
  };
  const hit = (filter: NonNullable<TriggerDef['filter']>, spec: Spec, over: Partial<TriggerDef> = {}): TriggerDef =>
    ({ when: 'hit', who: 'self', ...(Object.keys(filter).length ? { filter } : {}), then: { effects: [spec] }, actionCost: 'none', auto: true, label, feature: `${feature}Dice`, ...over });
  const find = (re: RegExp): { s: string; m: RegExpExecArray } | null => {
    for (const s of sentences) { const m = re.exec(s); if (m) return { s, m }; }
    return null;
  };
  let f: { s: string; m: RegExpExecArray } | null;

  // Brutal Tactics.
  if ((f = find(/^While you flank an enemy and wield a two-handed weapon, the ally with whom you flank the enemy can reroll any damage die that displays a (\d) when making a melee attack against the flanked enemy\.?$/i))) {
    const once = find(/^The ally can reroll each die once\.?$/i);
    out.triggers.push(hit({ rollBy: 'ally', flanksWithOwner: true, attackKind: ['melee'], ownerIs: { kind: 'self.wielding', what: 'twoHanded' } }, { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: parseInt(f.m[1], 10) }));
    take([f.s, ...(once ? [once.s] : [])]);
  }
  // Justice's Wrath.
  if ((f = find(/^The first enemy that damages you in an encounter is subject to your wrath\.?$/i))) {
    const reroll = find(/^Until the end of the encounter, you can reroll any damage die that comes up as a (\d) when you make a damage roll that includes that enemy as a target\.?$/i);
    if (reroll) {
      const wrath = label.toLowerCase();
      out.triggers.push({ when: 'takesDamage', who: 'self', filter: { causeIsEnemy: true, oncePerEncounter: true }, then: { effects: [{ kind: 'condition', condition: 'custom', duration: 'encounter', who: 'triggering', data: { label: wrath } } as Effect] }, actionCost: 'none', auto: true, label, feature: `${feature}Mark` });
      out.triggers.push(hit({ otherIs: { kind: 'target.affectedBy', label: wrath } }, { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: parseInt(reroll.m[1], 10) }));
      take([f.s, reroll.s]);
    }
  }
  // The Level 5 Stormraider Feature.
  if ((f = find(/^If your initiative is higher than any enemy's initiative, during your first turn of the encounter you can reroll any (melee|ranged) attack damage dice that come up as (\d)\.?$/i))) {
    out.triggers.push(hit({ attackKind: [f.m[1].toLowerCase() as 'melee' | 'ranged'], ownerIs: { kind: 'and', all: [{ kind: 'self.firstTurn' }, { kind: 'self.initiativeAboveEnemies' }] } }, { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: parseInt(f.m[2], 10) }));
    take([f.s]);
  }
  // Sneaky Stabber: the Sneak Attack dice roll under brutal 1 against an adjacent target (`extraDamageAmount`).
  if ((f = find(/^When you deal Sneak Attack damage to a creature adjacent to you, you can reroll any Sneak Attack damage die that results in a 1 until it no longer results in a 1\.?$/i))) {
    out.features.push('sneakyStabber');
    take([f.s]);
  }
  // Brutal Reach.
  if ((f = find(/^When you are raging and wielding a two-handed reach weapon, you can reroll any weapon damage die that displays a (\d) when making melee attacks\.?$/i))) {
    out.triggers.push(hit({ attackKind: ['melee'], weaponOnly: true, weaponProperty: ['reach'], ownerIs: { kind: 'and', all: [{ kind: 'self.stance', form: 'rage' }, { kind: 'self.wielding', what: 'twoHanded' }] } },
      { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: parseInt(f.m[1], 10), weaponDiceOnly: true }));
    take([f.s]);
  }
  // Dawn Hunter Training: the elven accuracy card gains a damage head (engine: `withDawnHunter`).
  if ((f = find(/^You can use your elven accuracy racial power to reroll a damage roll instead of an attack roll\.?$/i))) {
    const all = find(/^You must reroll all the dice\.?$/i);
    const higher = find(/^Use the higher of the two results\.?$/i);
    if (all && higher) { out.features.push('dawnHunterTraining'); take([f.s, all.s, higher.s]); }
  }
  // Daggermaster's Action / Kensei Control Action: the action point as the price of a damage reroll (the attack-roll half
  // is the same card's `missed` answer; Kensei's skill and ability checks stay by hand).
  if ((f = find(/^You can spend an action point to reroll one attack roll(,| or) damage roll(, skill check, or ability check)?(?: you made using an? ([a-z ]+?))?, instead of taking an extra action\.?$/i))) {
    const weapon = f.m[3]?.toLowerCase();
    const filter: NonNullable<TriggerDef['filter']> = weapon ? { weaponOnly: true, weaponName: [weapon] } : {};
    out.triggers.push({ when: 'missed', who: 'self', ...(weapon ? { filter: { ...filter } } : {}), then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'free', actionPointCost: 1, label, feature });
    out.triggers.push({ when: 'hit', who: 'self', ...(weapon ? { filter: { ...filter } } : {}), then: { effects: [{ kind: 'rerollDamage', keep: 'second' }] }, actionCost: 'free', actionPointCost: 1, label: `${label} (damage)`, feature: `${feature}Damage` });
    take([f.s]);
    if (f.m[2]) out.lines.push({ text: 'a skill check or an ability check rerolled with the action point', verdict: 'noted', note: 'the action point\'s reroll of a skill check or an ability check is by hand (the attack and damage rolls are offered)', family: 'reroll.check' });
  }
  // Pelor's Scepter: "When you hit an enemy with a divine radiant power using this rod, you can reroll any damage die that
  // shows a 1. Against elemental creatures, you can reroll any damage die that shows a 1 or a 2."
  if ((f = find(/^When you hit an enemy with an? ([a-z]+) ([a-z]+) power using this (rod|staff|orb|wand|holy symbol|totem|weapon), you can reroll any damage die that shows an? (\d)\.?$/i))) {
    const tier = find(/^Against ([a-z]+) creatures, you can reroll any damage die that shows (?:an? )?\d(?: or an? (\d))\.?$/i);
    const base: NonNullable<TriggerDef['filter']> = { keywordAll: [f.m[1].toLowerCase(), f.m[2].toLowerCase()], weaponName: [label] };
    const typ: Predicate = tier ? { kind: 'target.creatureType', any: [tier.m[1].toLowerCase()] } : { kind: 'always' };
    out.triggers.push(hit({ ...base, ...(tier ? { otherIs: { kind: 'and', all: [{ kind: 'target.isEnemy' }, { kind: 'not', p: typ }] } } : { otherIs: { kind: 'target.isEnemy' } }) }, { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: parseInt(f.m[4], 10) }));
    if (tier) out.triggers.push(hit({ ...base, otherIs: { kind: 'and', all: [{ kind: 'target.isEnemy' }, typ] } }, { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: parseInt(tier.m[2], 10) }, { feature: `${feature}Tier` }));
    take([f.s, ...(tier ? [tier.s] : [])]);
  }
  // Manual of Ninjutsu: "When you use assassin's strike on a target granting combat advantage to you, you can reroll any of
  // the power's damage dice that come up as a 1. Continue until all the dice roll higher than a 1. Level 13 or 18: Reroll 1s
  // or 2s; result higher than a 2. Level 23 or 28: Reroll 1s, 2s, or 3s; result higher than a 3."
  if ((f = find(/^When you use ([a-z' -]+?) on a target granting combat advantage to you, you can reroll any of the power's damage dice that come up as a (\d)\.?$/i))) {
    const cont = find(/^Continue until all the dice roll higher than an? \d\.?$/i);
    const tiers = sentences.filter(s => /^Level \d+ or \d+: Reroll [^;]+; result higher than an? \d\.?$/i.test(s));
    let atMost = parseInt(f.m[2], 10);
    for (const t of tiers) {
      const tm = /^Level (\d+) or \d+: Reroll [^;]+; result higher than an? (\d)/i.exec(t)!;
      if ((opts.itemLevel ?? 0) >= parseInt(tm[1], 10)) atMost = Math.max(atMost, parseInt(tm[2], 10));
    }
    out.triggers.push(hit({ powerName: [f.m[1].toLowerCase()], requiresCA: true }, { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost, ...(cont ? { until: true } : {}) }));
    take([f.s, ...(cont ? [cont.s] : []), ...tiers]);
  }
  // Vorpal Weapon: "Whenever you roll the maximum result on any damage die for this weapon, roll that die again and add the
  // additional result to the damage total. If a reroll results in another maximum damage result, roll it again and keep
  // adding."
  if ((f = find(/^Whenever you roll the maximum result on any damage die for this weapon, roll that die again and add the additional result to the damage total\.?$/i))) {
    const keep = find(/^If a reroll results in another maximum damage result, roll it again and keep adding\.?$/i);
    out.triggers.push(hit({ weaponOnly: true, weaponName: [label] }, { kind: 'rerollDamage', keep: 'second', dice: 'max', ...(keep ? { until: true } : {}) }));
    take([f.s, ...(keep ? [keep.s] : [])]);
  }
  // Nimble Dodge: Second Chance's forced reroll takes −5 and cannot crit (engine: `executeTrigger`).
  if ((f = find(/^When you make an enemy reroll an attack roll using your second chance racial power, the enemy takes a [-–−]5 penalty to the second attack roll and can't score a critical hit on that roll\.?$/i))) {
    out.features.push('nimbleDodge');
    take([f.s]);
  }
  if (out.lines.length) out.rest = sentences.join(' ');
  return out;
}

/**
 * An item power with no trigger whose whole body is "Reroll one attack roll or damage roll made with this weapon. You must
 * use the result of the second roll." (Avandra's Whisper): one card, two heads — the user's missed attack roll with the
 * weapon (rerolled) and its damage roll (rolled again) — spent as the card (`TriggerDef.also[].then`). The deity the
 * property names is not modelled (its lines stay noted). Returns the notes it read, for the caller to clear.
 */
export function readRerollItemCard(def: { trigger?: TriggerDef; effect: Effect[]; action?: string }, effectLine: string | null | undefined, itemName: string, notes: string[]): void {
  if (def.trigger || !effectLine) return;
  const m = /^Reroll one attack roll or damage roll made with this (weapon|implement)\.\s*You must use the result of the second roll\.?$/i.exec(effectLine.trim());
  if (!m) return;
  const filter: NonNullable<TriggerDef['filter']> = { weaponName: [plainName(itemName)], ...(m[1].toLowerCase() === 'weapon' ? { weaponOnly: true } : {}) };
  def.trigger = { when: 'missed', who: 'self', filter, then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'free', label: `${plainName(itemName)} (power)`,
    also: [{ when: 'hit', who: 'self', filter: { ...filter }, then: { effects: [{ kind: 'rerollDamage', keep: 'second' }] } }] };
  const said = sentencesOf(effectLine.trim()).map(x => x.replace(/[.\s]+$/, ''));
  for (let i = notes.length - 1; i >= 0; i--) if (said.includes(notes[i].replace(/[.\s]+$/, ''))) notes.splice(i, 1);
}

/** The racial powers an "expend your X racial power / your use of the Y racial trait" names (lowercase card names). */
const RACIAL_USE: Record<string, string[]> = { 'fey step': ['fey step'], lolthtouched: ['cloud of darkness', 'darkfire'], 'elven accuracy': ['elven accuracy'] };

/**
 * Bowstring of Accuracy's power: "Trigger: You miss with an attack using the bow this bowstring is fitted to while you have
 * an elf ally within 10 squares of you. Effect: You expend your fey step racial power or your use of the Lolthtouched racial
 * trait and reroll the attack roll." — the user's missed attack with a bow, an elf ally within range (`ally.within` by
 * race), one of the named racial powers unexpended (`self.powerReady`): expended, and the roll made again.
 */
export function readExpendRerollItemCard(def: { trigger?: TriggerDef; effect: Effect[] }, triggerLine: string | null | undefined, effectLine: string | null | undefined, itemName: string, notes: string[]): void {
  if (!triggerLine || !effectLine) return;
  const t = /^You miss with an attack using the (bow|crossbow|sling) this [a-z]+ is fitted to while you have an? ([a-z]+) ally within (\d+) squares of you\.?$/i.exec(triggerLine.trim());
  const e = /^You expend your ([a-z' ]+?) racial power or your use of the ([a-z' ]+?) racial trait and reroll the attack roll\.?$/i.exec(effectLine.trim());
  if (!t || !e) return;
  const any = [...(RACIAL_USE[e[1].toLowerCase()] ?? [e[1].toLowerCase()]), ...(RACIAL_USE[e[2].toLowerCase()] ?? [])];
  const race = t[2].toLowerCase();
  def.trigger = { when: 'missed', who: 'self',
    filter: { weaponOnly: true, weaponGroups: [t[1].toLowerCase()], ownerIs: { kind: 'and', all: [{ kind: 'ally.within', squares: parseInt(t[3], 10), race: [race], hasPower: RACIAL_USE[race === 'elf' ? 'elven accuracy' : race] ?? [] }, { kind: 'self.powerReady', any }] } },
    then: { effects: [{ kind: 'expendPower', any }, { kind: 'rerollAttack' }] }, actionCost: 'free', label: `${plainName(itemName)} (power)` };
  def.effect = [];
  for (let i = notes.length - 1; i >= 0; i--) if (/^trigger not understood: You miss with an attack using the bow|^You expend your fey step racial power/i.test(notes[i])) notes.splice(i, 1);
}
