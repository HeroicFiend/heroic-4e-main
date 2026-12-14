/**
 * 0.8.348 (D-WEAPONS, items 4 and 5): feature sentences that change what a WEAPON in hand is — its range, its load
 * property, whether the off hand can attack with it. They are read here into feature flags, and the seat applies the
 * flags to the `WeaponInfo` it hands the engine (`applyWeaponFeatureFlags`, at Start and on every SwapWeapon, since
 * both are built by the seat), so no engine reader changes: the engine already reads `ranged`, `load` and the
 * `offHandWeapon:*` flags.
 *
 *   Crossbow Savant (Cloaked Sniper 11, Martial Power): "You add 5 squares to the normal range of any crossbow you wield
 *     and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the
 *     load minor property as having the load free property instead."
 *       → `weaponRange:crossbow:5:10`, `offHandWeapon:hand crossbow`, `weaponLoad:crossbow:free`
 *   Whirling Slayer (barbarian, Primal Power): "You gain the whirling lunge power, and you can wield a one-handed weapon in
 *     your off hand and treat it as an off-hand weapon."
 *       → `offHandWeapon:one-handed` (the power grant is the builder's)
 *
 * A sentence is read only when EVERY clause is: a clause this reader does not know leaves the whole sentence to the
 * grammar, which reports it.
 */
import { compileFeature, offHandWeaponFlag } from './compileFeature.js';
import type { WeaponInfo } from './types.js';

export const WEAPON_RANGE_FEATURE = 'weaponRange:';
export const WEAPON_LOAD_FEATURE = 'weaponLoad:';

const GROUP = String.raw`(crossbows?|bows?|slings?|thrown weapons?|ranged weapons?)`;
const RANGE = new RegExp(String.raw`^(?:you )?(?:add|increase) (\d+) squares? to the (?:normal )?range of (?:any|a|each|every|your) ${GROUP}(?: you wield| you use)? and (\d+) squares? to (?:the|its) long range$`, 'i');
const LOAD = new RegExp(String.raw`^(?:you can )?treat (?:any|a|each|every|your) ${GROUP} that has the load minor property as (?:having|if it had) the load free property(?: instead)?$`, 'i');
const OFF_HAND_ONE_HANDED = /^(?:you can |you may )?wield a one-handed (?:melee )?weapon in your off hand and treat it as an off-hand weapon$/i;
const GRANT = /^you gain the [a-z' -]{2,40} power$/i;

function groupOf(word: string): string {
  const w = word.toLowerCase().replace(/s$/, '');
  return w === 'thrown weapon' ? 'thrown' : w === 'ranged weapon' ? 'ranged' : w;
}

/** One clause, read; null when this reader does not know it. `grant` = the builder's power grant (no flag). */
function readClause(clause: string): string | 'grant' | null {
  const c = clause.trim().replace(/[.!]+$/, '').replace(/^(?:in addition,?\s*|also,?\s*)/i, '');
  if (GRANT.test(c)) return 'grant';
  if (OFF_HAND_ONE_HANDED.test(c)) return 'offHandWeapon:one-handed';
  let m = RANGE.exec(c);
  if (m) return `${WEAPON_RANGE_FEATURE}${groupOf(m[2])}:${m[1]}:${m[3]}`;
  m = LOAD.exec(c);
  if (m) return `${WEAPON_LOAD_FEATURE}${groupOf(m[1])}:free`;
  return offHandWeaponFlag(c);
}

/**
 * The flags a whole sentence carries, or null when any clause is not read (or none carries a flag). Clauses are split
 * at ", and " / "; " before a new verb ("treat", "you"), and at the ", and you can" of the Whirling Slayer sentence.
 */
export function weaponFeatureFlags(sentence: string): string[] | null {
  const s = sentence.trim().replace(/[.!]+$/, '');
  const clauses = s.split(/,?\s+and\s+(?=(?:you can |you may )?treat\b(?! it\b)|you can\b|you may\b)|;\s+/i);
  const flags: string[] = [];
  for (const clause of clauses) {
    const read = readClause(clause);
    if (!read) return null;
    if (read !== 'grant' && !flags.includes(read)) flags.push(read);
  }
  return flags.length ? flags : null;
}

function hasGroup(w: WeaponInfo, group: string): boolean {
  if (group === 'ranged') return !!w.ranged && !w.heavyThrown && !w.lightThrown;
  if (group === 'thrown') return !!(w.heavyThrown || w.lightThrown);
  return w.groups.some(g => g.toLowerCase() === group);
}

/**
 * The weapon as the seat hands it to the engine under the build's weapon flags: a crossbow's range lengthened, its
 * load minor read as load free. The same object back when no flag applies (a replay of an older setup is untouched).
 */
export function applyWeaponFeatureFlags<W extends WeaponInfo | null | undefined>(weapon: W, features: readonly string[]): W {
  if (!weapon || weapon.shield) return weapon;
  let out: WeaponInfo | null = null;
  const edit = (): WeaponInfo => (out ??= { ...weapon, ...(weapon.ranged ? { ranged: { ...weapon.ranged } } : {}) });
  for (const f of features) {
    if (f.startsWith(WEAPON_RANGE_FEATURE)) {
      const [group, normal, long] = f.slice(WEAPON_RANGE_FEATURE.length).split(':');
      if (!weapon.ranged || !hasGroup(weapon, group)) continue;
      const w = edit();
      w.ranged = { normal: w.ranged!.normal + parseInt(normal, 10), long: w.ranged!.long + parseInt(long, 10) };
    } else if (f.startsWith(WEAPON_LOAD_FEATURE)) {
      const [group, to] = f.slice(WEAPON_LOAD_FEATURE.length).split(':');
      if (weapon.load !== 'minor' || !hasGroup(weapon, group) || to !== 'free') continue;
      edit().load = 'free';
    }
  }
  return (out ?? weapon) as W;
}

/**
 * 0.8.348 (D-WEAPONS, Whirling Slayer: "In addition, once per round when your attack bloodies an enemy, you can shift 2
 * squares …"): a budget-led trigger head spelled without the comma after the budget, behind an "In addition," — the
 * comma the head reader splits at was the one after "an enemy", so the head ran on into the body. The budget itself is
 * read off the raw sentence (`oncePerRound`); this only puts the comma where the reader looks for it. Only the ROUND
 * budget: "Once per encounter when you score a critical hit, each ally within 10 squares of you can make a basic attack"
 * (Great Captain) would then compile with its allies read as ADJACENT ones, so it stays the loud note it was
 * (grind-w14 rule 8).
 */
export function budgetHeadComma(sentence: string): string {
  return sentence
    .replace(/^in addition,\s*(?=once per round )/i, '')
    .replace(/^(once per round) (when|whenever)\b/i, '$1, $2');
}

// ── 0.8.348 (D-WEAPONS, item 9): implement properties that change a power's range ─────────────────────────────────────

export const IMPLEMENT_RANGE_FEATURE = 'implementRange:';

/**
 * Symbol of Divine Reach (AV): "When using this holy symbol to deliver a ranged or area prayer, add the symbol's
 * enhancement bonus to the range." The enhancement is already substituted by the item compiler ("add 1 to the range"),
 * so the sentence reads either way. → `implementRange:divine:<N>:<item>` — a divine (prayer) implement power, ranged or
 * area, made through that item adds N squares to its range ("area burst 5 within 10" → "within 13" at +3).
 */
export function implementRangeFlag(sentence: string, itemName: string, enhancement: number): string | null {
  const s = sentence.trim().replace(/[.!]+$/, '');
  const m = /^when using this holy symbol to deliver a ranged or area prayer,\s*add (?:the symbol's enhancement bonus|(\d+)) to (?:the|its) range$/i.exec(s);
  if (!m) return null;
  const n = m[1] ? parseInt(m[1], 10) : enhancement;
  return n > 0 ? `${IMPLEMENT_RANGE_FEATURE}divine:${n}:${itemName}` : null;
}

/** The sentence that only illustrates the rule above ("For example, a +3 symbol of divine reach would increase …"). */
export function isDivineReachExample(sentence: string): boolean {
  return /^for example, a \+\d symbol of divine reach would increase\b/i.test(sentence.trim());
}

/**
 * The power as the seat hands it to the engine with the implement in hand: a divine implement power with a ranged or
 * area range gets the item's squares. Same object back when nothing applies.
 */
export function withImplementRange<P extends { keywords: string[]; area: import('./types.js').AreaSpec; attack?: { implement?: boolean } | null }>(power: P, implementNames: ReadonlyArray<string | null | undefined>, features: readonly string[]): P {
  const held = implementNames.filter((n): n is string => !!n).map(n => n.toLowerCase());
  if (!held.length) return power;
  const isImplement = power.attack?.implement || power.keywords.some(k => k.toLowerCase() === 'implement');
  const divine = power.keywords.some(k => k.toLowerCase() === 'divine');
  if (!isImplement || !divine) return power;
  let add = 0;
  for (const f of features) {
    if (!f.startsWith(IMPLEMENT_RANGE_FEATURE)) continue;
    const [scope, n, ...item] = f.slice(IMPLEMENT_RANGE_FEATURE.length).split(':');
    if (scope === 'divine' && held.includes(item.join(':').toLowerCase())) add += parseInt(n, 10) || 0;
  }
  if (!add) return power;
  const a = power.area;
  if (a.kind === 'ranged') return { ...power, area: { ...a, range: a.range + add, ...(a.long != null ? { long: a.long + add } : {}) } };
  if (a.kind === 'areaBurst' || a.kind === 'wall') return { ...power, area: { ...a, within: a.within + add } };
  return power;
}

/**
 * Totemic Spear (AV2): "You can target any enemy within 2 squares of your spirit companion with attacks that have a range
 * of 'Melee spirit.'" → `spiritReach:<N>:<item>`; the seat makes every "Melee spirit" card's reach N while the item is in
 * hand (as the weapon or as the implement).
 */
export const SPIRIT_REACH_FEATURE = 'spiritReach:';
export function spiritReachFlag(sentence: string, itemName: string): string | null {
  const m = /^you can target any enemy within (\d+) squares of your spirit companion with attacks that have a range of [“"']?melee spirit\.?[”"']?\.?$/i.exec(sentence.trim());
  return m ? `${SPIRIT_REACH_FEATURE}${m[1]}:${itemName}` : null;
}

export function withSpiritReach<P extends { area: import('./types.js').AreaSpec }>(power: P, heldNames: ReadonlyArray<string | null | undefined>, features: readonly string[]): P {
  const a = power.area;
  if (a.kind !== 'melee' || a.origin !== 'spirit') return power;
  const held = heldNames.filter((n): n is string => !!n).map(n => n.toLowerCase());
  let reach = a.reach;
  for (const f of features) {
    if (!f.startsWith(SPIRIT_REACH_FEATURE)) continue;
    const [n, ...item] = f.slice(SPIRIT_REACH_FEATURE.length).split(':');
    if (held.includes(item.join(':').toLowerCase())) reach = Math.max(reach, parseInt(n, 10) || reach);
  }
  return reach === a.reach ? power : { ...power, area: { ...a, reach } };
}

/**
 * 0.8.351 (O-WEAPONS): the card's printed range, kept on the card (`PowerDef.heldAreaBase`) when a held-item flag the
 * build carries could ever reach it — a divine implement card with a ranged or area range under an `implementRange:`
 * flag, a "Melee spirit" card under a `spiritReach:` flag — so the engine can re-derive the range after a mid-fight swap
 * (engine/handsChange.ts). Same object back otherwise.
 */
export function stampHeldAreaBase<P extends { keywords: string[]; area: import('./types.js').AreaSpec; attack?: { implement?: boolean } | null; heldAreaBase?: import('./types.js').AreaSpec }>(power: P, features: readonly string[]): P {
  const a = power.area;
  const ranged = a.kind === 'ranged' || a.kind === 'areaBurst' || a.kind === 'wall';
  const divineImplement = (power.attack?.implement || power.keywords.some(k => k.toLowerCase() === 'implement')) && power.keywords.some(k => k.toLowerCase() === 'divine');
  const reachable = (ranged && divineImplement && features.some(f => f.startsWith(`${IMPLEMENT_RANGE_FEATURE}divine:`)))
    || (a.kind === 'melee' && a.origin === 'spirit' && features.some(f => f.startsWith(SPIRIT_REACH_FEATURE)));
  return reachable ? { ...power, heldAreaBase: a } : power;
}

/**
 * Guardian staff (PHB3 superior implement): "Shielding (Whenever you hit at least one target with an attack power using a
 * shielding implement, you gain a +1 shield bonus to AC and Reflex until the start of your next turn.)" — the property's
 * own rule, compiled as the implement's item property sentence (the "using this staff" head binds it to that implement),
 * for a build that has the implement's Superior Implement Training. Before, the property was a noted line and nothing.
 */
export function shieldingTriggers(implementName: string, level: number): import('./types.js').TriggerDef[] {
  const c = compileFeature({ id: `shielding:${implementName}`, name: implementName, kind: 'itemProperty',
    text: 'Whenever you hit at least one target with an attack power using this implement, you gain a +1 shield bonus to AC and Reflex until the start of your next turn.' } as never,
  { level, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 } } as never);
  return c.verdict === 'automated' ? c.triggers : [];
}

/** Superior Implement Training (<item>) among the build's features — the gate on a superior implement's properties. */
export function hasSuperiorImplementTraining(featureNames: readonly string[], implementName: string): boolean {
  const want = `superior implement training (${implementName.toLowerCase()})`;
  return featureNames.some(n => n.trim().toLowerCase() === want);
}
