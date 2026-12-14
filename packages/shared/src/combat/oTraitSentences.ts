/**
 * 0.8.351 (lane O-TRAITS — the D-TRAITS leftovers) — feature sentences `compileFeature` reads before its generic grammar.
 * Kept out of compileFeature.ts (and traitSentences.ts) so concurrent lanes merge as an import union. One dispatcher,
 * `oTraitSentence`, is the only thing compileFeature calls.
 *
 *  - Bladed Stalker (Dragon 419): "Your unarmed attack gains the high crit weapon property." — a weapon-property grant on
 *    the empty hand (`weapons: ['unarmed']`), which the hero setup turns into `unarmedHighCrit` (and stamps on a held
 *    weapon of the Unarmed group, such as the monk's strike).
 *  - Bladestorm Technique (Dragon 378, Bladestorm Duelist): "While wielding a rapier and an off-hand light blade, you gain
 *    a +1 bonus to attack rolls and damage rolls with your rapier, and any rapier you use gains the high crit property." —
 *    the bonuses as modifiers gated on the two hands, the property as a grant gated on the same two hands
 *    (`WeaponPropertyGrant.whileWielding`).
 *  - The property's own reminder in parentheses ("(A high crit weapon deals more damage when you score a critical hit …)")
 *    — rules text the engine already runs, not a second effect.
 *  - Serene Blade (Dragon 404): "While you are not wearing heavy armor, you can use your Wisdom modifier in place of your
 *    Dexterity or Intelligence modifier to determine your AC." — the builder's own rule does it (`statadd AC type=Ability
 *    not-wearing=armor:heavy`), and the seat's defenses are the builder's numbers; the line says so instead of "no play
 *    effect".
 */
import type { Modifier, Predicate } from './types.js';
import type { GrantedWeaponProperty, WeaponPropertyGrant } from './traitSentences.js';

export interface OTraitReading {
  note: string;
  verdict?: 'automated' | 'noted';
  via?: 'grammar' | 'builder' | 'engine';
  modifiers?: Modifier[];
  grants?: WeaponPropertyGrant[];
}

const PROP = '(brutal \\d|high crit|reach|defensive|versatile)';

function propertyOf(word: string): { property: GrantedWeaponProperty; value?: number } | null {
  const w = word.toLowerCase().trim();
  const brutal = /^brutal\s+(\d)$/.exec(w);
  if (brutal) return { property: 'brutal', value: Number(brutal[1]) };
  if (w === 'high crit') return { property: 'highCrit' };
  if (w === 'reach' || w === 'defensive' || w === 'versatile') return { property: w };
  return null;
}

const GROUPS = new Set(['axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade', 'mace', 'pick', 'polearm', 'sling', 'spear', 'staff', 'unarmed']);

function oneWeapon(phrase: string): string {
  const w = phrase.toLowerCase().replace(/^(?:an?|any|your|the)\s+/, '').trim();
  return /(?:ss|us)$/.test(w) ? w : w.replace(/s$/, '');
}

/** "rapier" → the weapon in that hand is a rapier (by name); "light blade" → of that group. */
function handIs(word: string, hand: 'main' | 'offHand'): Predicate {
  return GROUPS.has(word) ? { kind: 'weaponGroup', any: [word], hand } : { kind: 'weaponName', any: [word], hand };
}

/** The attack is made with that weapon (by name or group). */
function attackWith(word: string): Predicate {
  return GROUPS.has(word) ? { kind: 'weaponGroup', any: [word] } : { kind: 'weaponName', any: [word] };
}

/** Bladed Stalker: "Your unarmed attack gains the high crit weapon property." */
export function unarmedPropertySentence(sentence: string, source: string): OTraitReading | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = new RegExp(`^your unarmed attacks? (?:gains?|ha(?:s|ve)) the ${PROP} (?:weapon )?property$`, 'i').exec(s);
  if (!m) return null;
  const prop = propertyOf(m[1]);
  if (!prop) return null;
  const word = prop.property === 'highCrit' ? 'high crit' : prop.property === 'brutal' ? `brutal ${prop.value}` : prop.property;
  return {
    note: `your unarmed attacks have the ${word} property (an empty hand, or a weapon of the Unarmed group)`,
    grants: [{ source, weapons: ['unarmed'], property: prop.property, ...(prop.value != null ? { value: prop.value } : {}) }],
  };
}

/**
 * Bladestorm Technique: "While wielding a rapier and an off-hand light blade, you gain a +1 bonus to attack rolls and
 * damage rolls with your rapier, and any rapier you use gains the high crit property." Every clause of the body must be
 * read, or the sentence is left to the generic grammar (null).
 */
export function wieldPairSentence(sentence: string, source: string): OTraitReading | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const head = /^while (?:you are )?wielding (?:an? )?([a-z ]+?) and (?:an? )?off-hand ([a-z ]+?), (.+)$/i.exec(s);
  if (!head) return null;
  const main = oneWeapon(head[1]);
  const off = oneWeapon(head[2]);
  const gate: Predicate[] = [handIs(main, 'main'), handIs(off, 'offHand')];
  const parts = head[3].split(/,? and (?=any |you )|, (?=any |you )/i).map(x => x.trim()).filter(Boolean);
  const modifiers: Modifier[] = [];
  const grants: WeaponPropertyGrant[] = [];
  const notes: string[] = [];
  for (const part of parts) {
    const bonus = /^you gain a \+(\d+) bonus to (attack rolls and damage rolls|damage rolls and attack rolls|attack rolls|damage rolls) with (?:your|the|that|an?) ([a-z ]+)$/i.exec(part);
    if (bonus) {
      const value = Number(bonus[1]);
      const w = oneWeapon(bonus[3]);
      const predicate: Predicate = { kind: 'and', all: [...gate, attackWith(w)] };
      const rolls = bonus[2].toLowerCase();
      if (rolls.includes('attack')) modifiers.push({ source, applies: 'attack', type: 'untyped', value, predicate });
      if (rolls.includes('damage')) modifiers.push({ source, applies: 'damage', type: 'untyped', value, predicate });
      notes.push(`+${value} to ${rolls} with the ${w}`);
      continue;
    }
    const prop = new RegExp(`^any ([a-z ]+?) you (?:use|wield) gains? the ${PROP} (?:weapon )?property$`, 'i').exec(part);
    if (prop) {
      const p = propertyOf(prop[2]);
      if (!p) return null;
      const w = oneWeapon(prop[1]);
      grants.push({ source, weapons: [w], property: p.property, ...(p.value != null ? { value: p.value } : {}), whileWielding: { main: [main], offHand: [off] } });
      notes.push(`the ${w} has the ${p.property === 'highCrit' ? 'high crit' : p.property} property`);
      continue;
    }
    return null;
  }
  if (!modifiers.length && !grants.length) return null;
  return {
    note: `while you hold a ${main} and an off-hand ${off}: ${notes.join('; ')} (read from the hands at Start and again on every weapon swap)`,
    ...(modifiers.length ? { modifiers } : {}),
    ...(grants.length ? { grants } : {}),
  };
}

/** The weapon property's reminder text, in parentheses after a grant ("(A high crit weapon deals more damage …)"). */
export function propertyReminderSentence(sentence: string): OTraitReading | null {
  const s = sentence.replace(/\s+/g, ' ').trim();
  if (/^\(?an? (?:high crit|brutal|reach|defensive|versatile|off-hand) weapon\b/i.test(s)
    || /^\(?a critical hit deals maximum weapon damage and an extra 1\[W\]/i.test(s)
    || /^\(?this extra damage is in addition to any critical damage the weapon supplies\b/i.test(s)) {
    return { note: 'the weapon property\'s own rules, which the engine runs', via: 'engine' };
  }
  return null;
}

/**
 * Serene Blade (and its family): "you can use your Wisdom modifier in place of your Dexterity or Intelligence modifier
 * to determine your AC" — the defense is the builder's number (an ability-typed statadd: the higher modifier, once), and
 * the seat's defenses come from the save's stamp. Only with a builder rule behind it; without one it stays noted.
 */
export function abilityForDefenseSentence(sentence: string, hasBuilderRules: boolean): OTraitReading | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const m = /^(?:(while you are not wearing heavy armor|while you are wearing light armor or no armor),? )?you (?:can )?use your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier in place of your ([a-z ,]+?) modifier to determine your (ac|armor class|fortitude|reflex|will)(?: defense)?$/i.exec(s);
  if (!m) return null;
  const ab = m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase();
  const def = /^a/i.test(m[4]) ? 'AC' : m[4].charAt(0).toUpperCase() + m[4].slice(1).toLowerCase();
  const scope = m[1] ? ` (${m[1].toLowerCase().replace(/^while /, '')})` : '';
  if (!hasBuilderRules) return { note: `${def} with your ${ab} modifier in place of your ${m[3]} modifier${scope} — by hand (no builder rule)`, verdict: 'noted' };
  return { note: `${def} uses your ${ab} modifier when it is higher${scope} — the builder's number, which the seat's defenses carry`, via: 'builder' };
}

/** The dispatcher compileFeature calls once per sentence (null: not one of this lane's shapes). */
export function oTraitSentence(sentence: string, source: string, opts: { hasBuilderRules: boolean; afterGrant: boolean }): OTraitReading | null {
  return unarmedPropertySentence(sentence, source)
    ?? wieldPairSentence(sentence, source)
    // The reminder only after a grant this feature's text made (Bladed Stalker's parenthesis), never on its own.
    ?? (opts.afterGrant ? propertyReminderSentence(sentence) : null)
    ?? abilityForDefenseSentence(sentence, opts.hasBuilderRules);
}
