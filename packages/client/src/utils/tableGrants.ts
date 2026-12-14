/**
 * 0.8.365 (lane K2): what a feature's act leaves the hero to use at the campaign table (pure; VttPage holds the lists).
 *
 * A feature's line that grants an action ("you gain an extra move action", "you can make a melee basic attack as a free
 * action", "you can shift 3 squares as a free action" — utils/tableFeatures `featureActsOf`) leaves a GRANT: a marker on the
 * Your turn row (PlayerHud `grants`), spent when used. An extra standard / move / minor action is one more of that action in
 * the turn's budget (utils/tableTurnBudget) and its marker goes when the budget needs it; a free basic attack opens the basic
 * attack card as a free action; a free shift / move / teleport arms the next drag with its count and no action cost.
 *
 * A feature's reroll ("reroll the attack roll", "roll twice and use either result") leaves a LIVE REROLL on the hero: the
 * table's dice path offers it on the hero's next roll of that kind (VttPage `offerAttackRerolls`, the save prompt) and it is
 * spent when used. `rerollTargetAttack` is that path's one rule for a new d20 against one target.
 *
 * 0.8.365 (lane F, K2's leftovers): a live reroll answers only the kind of roll its line names (`RollScope`, read by
 * tableFeatures `rollScopeOf`; `scopeMet` against the roll's `RollFacts`), and the same list carries the low damage dice
 * rolled again ('lowDice'), "+N to the roll" offered on a miss or a failed save or check ('add') and an extra damage on the
 * hero's next hit ('extra').
 */
import type { RollResult } from '../composables/useDice.js';

/** `spent`: an extra action's marker the turn's budget has used (it stays in the list for the count). */
export type Grant = { spent?: boolean } & (
  | { id: string; kind: 'action'; action: 'standard' | 'move' | 'minor'; source: string; nextTurn?: boolean }
  | { id: string; kind: 'attack'; basic: 'melee' | 'ranged' | 'any'; source: string }
  | { id: string; kind: 'move'; mode: 'shift' | 'move' | 'teleport'; squares: number | 'speed' | null; source: string });

export type RollKind = 'attack' | 'damage' | 'save' | 'skill';
export type AttackKindName = 'melee' | 'ranged' | 'close' | 'area';
export type DefenseName = 'ac' | 'fort' | 'ref' | 'will';

/** 0.8.365 (lane F, K2's leftover a): the kind of roll a feature's line names ("one ranged attack roll", "an attack roll
 *  against Will", "a melee attack made with a light blade", "an arcane power", "an Arcana check"). Absent or empty: any. */
export interface RollScope {
  attack?: AttackKindName[];
  vs?: DefenseName[];
  weapon?: boolean;
  implement?: boolean;
  /** Weapon groups, lower case ('light blade'). */
  groups?: string[];
  /** Power keywords or sources, lower case ('arcane', 'fire'). */
  keywords?: string[];
  /** Skills, lower case ('arcana'). */
  skills?: string[];
}

/** What the table knows of the roll just made. `groups: null` — the weapon's groups are not known. */
export interface RollFacts {
  attack?: AttackKindName | null;
  vs?: DefenseName | null;
  keywords?: string[];
  groups?: string[] | null;
  skill?: string | null;
}

export interface LiveReroll {
  id: string;
  source: string;
  rolls: RollKind[];
  /** 'reroll' — offered after a roll that missed (attack), failed (save), on a skill check or on the damage rolled; the
   *  second result stands. 'twice' — two dice at the roll, the better kept. 'lowDice' — the damage dice showing `atMost` or
   *  lower rolled again (the second result stands). 'add' — `add` added to a roll that missed or failed. 'extra' — `extra`
   *  damage on the hero's next hit. */
  mode: 'reroll' | 'twice' | 'lowDice' | 'add' | 'extra';
  scope?: RollScope;
  atMost?: number;
  add?: { flat: number; dice: string | null };
  extra?: { flat: number; dice: string | null; type: string | null };
}

const has = <T>(xs: readonly T[] | undefined): xs is readonly T[] => !!xs && xs.length > 0;

/** Does the roll meet the line's scope? true / false, or null when the table does not know (a weapon's groups, a roll
 *  whose kind it was not told). */
export function scopeMet(scope: RollScope | undefined, facts: RollFacts | undefined): boolean | null {
  if (!scope) return true;
  const checks: Array<boolean | null> = [];
  const f = facts ?? {};
  if (has(scope.attack)) checks.push(f.attack ? scope.attack.includes(f.attack) : null);
  if (has(scope.vs)) checks.push(f.vs ? scope.vs.includes(f.vs) : null);
  const kw = f.keywords ? f.keywords.map(k => k.toLowerCase()) : null;
  if (scope.weapon) checks.push(kw ? kw.includes('weapon') : null);
  if (scope.implement) checks.push(kw ? kw.includes('implement') : null);
  if (has(scope.keywords)) checks.push(kw ? scope.keywords.some(k => kw.includes(k)) : null);
  if (has(scope.groups)) checks.push(f.groups ? scope.groups.some(g => f.groups!.map(x => x.toLowerCase()).includes(g)) : null);
  if (has(scope.skills)) checks.push(f.skill ? scope.skills.includes(f.skill.toLowerCase()) : null);
  if (checks.includes(false)) return false;
  return checks.includes(null) ? null : true;
}

/** The scope in words, for the offer ("a ranged attack, against Will"); '' for any. */
export function scopeWords(scope: RollScope | undefined): string {
  if (!scope) return '';
  const DEF: Record<DefenseName, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };
  const bits: string[] = [];
  if (has(scope.attack)) bits.push(`${scope.attack.join(' or ')} attack`);
  if (scope.weapon) bits.push('weapon attack');
  if (scope.implement) bits.push('implement attack');
  if (has(scope.keywords)) bits.push(`${scope.keywords.join(' or ')} power`);
  if (has(scope.vs)) bits.push(`against ${scope.vs.map(v => DEF[v]).join(' or ')}`);
  if (has(scope.groups)) bits.push(`with ${scope.groups.map(g => `${/^[aeiou]/.test(g) ? 'an' : 'a'} ${g}`).join(' or ')}`);
  if (has(scope.skills)) bits.push(`${scope.skills.map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' or ')} check`);
  return bits.join(', ');
}

/** The marker's words on the Your turn row. */
export function grantLabel(g: Grant): string {
  if (g.kind === 'action') return `+${g.action.charAt(0).toUpperCase()}${g.action.slice(1)} action`;
  if (g.kind === 'attack') return `Free ${g.basic === 'any' ? 'basic' : `${g.basic} basic`} attack`;
  const n = g.squares === 'speed' ? 'speed' : g.squares != null ? `${g.squares}` : '';
  return `Free ${g.mode}${n ? ` ${n}` : ''}`;
}
export function grantTitle(g: Grant): string {
  if (g.kind === 'action') return `${g.source}: one more ${g.action} action this turn — spent when the turn needs it.`;
  if (g.kind === 'attack') return `${g.source}: press to open your ${g.basic === 'ranged' ? 'ranged' : g.basic === 'melee' ? 'melee' : ''} basic attack as a free action (select the target first).`.replace(/ {2}/g, ' ');
  const n = g.squares === 'speed' ? 'your speed' : g.squares != null ? `${g.squares} square${g.squares === 1 ? '' : 's'}` : 'as printed';
  return `${g.source}: press, then drag — a ${g.mode} of ${n} that costs no action.`;
}

/** A live reroll's marker on the Your turn row: its words and its title. */
export function liveRerollMarker(r: LiveReroll): { label: string; title: string } {
  const kind = scopeWords(r.scope);
  const rolls = r.rolls.map(x => (x === 'skill' ? 'skill check' : x === 'save' ? 'saving throw' : `${x} roll`)).join(' or ');
  const of = kind ? ` (${kind})` : '';
  const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  const add = r.add ? (r.add.dice ? `+${r.add.dice}` : sign(r.add.flat)) : '';
  const extra = r.extra ? [r.extra.dice, r.extra.flat ? `${r.extra.flat}` : null].filter(Boolean).join('+') : '';
  switch (r.mode) {
    case 'twice': return { label: `Roll twice: ${r.rolls.join(' / ')}`, title: `${r.source}: two dice on your next ${rolls}${of}, the better kept. Press to drop it.` };
    case 'lowDice': return { label: `Reroll damage ${r.atMost ?? 1}s`, title: `${r.source}: on your next damage roll${of}, the dice showing ${r.atMost ?? 1} or lower are rolled again. Press to drop it.` };
    case 'add': return { label: `${add} to a roll`, title: `${r.source}: ${add} offered on your next ${rolls}${of} that misses or fails. Press to drop it.` };
    case 'extra': return { label: `+${extra} damage`, title: `${r.source}: +${extra}${r.extra?.type ? ` ${r.extra.type}` : ''} damage on your next hit${of}. Press to drop it.` };
    default: return { label: `Reroll: ${r.rolls.join(' / ')}`, title: `${r.source}: offered on your next ${rolls}${of}. Press to drop it.` };
  }
}

/** The extra actions the grants add to the turn's budget, by kind. */
export function grantedActions(list: ReadonlyArray<Grant>): { standard: number; move: number; minor: number } {
  const out = { standard: 0, move: 0, minor: 0 };
  for (const g of list) if (g.kind === 'action' && !g.nextTurn) out[g.action] += 1;
  return out;
}

/** The live reroll that answers a roll of this kind (and mode). With `facts`, one whose scope the roll fails is passed
 *  over (an attack against AC does not spend "an attack roll against Will"); `known: true` passes over one the table cannot
 *  check too (a roll twice is used at once, with nothing to confirm). */
export function liveRerollFor(list: ReadonlyArray<LiveReroll>, roll: RollKind, mode?: LiveReroll['mode'], facts?: RollFacts, known = false): LiveReroll | null {
  return list.find(r => {
    if (!r.rolls.includes(roll) || (mode ? r.mode !== mode : r.mode === 'lowDice' || r.mode === 'add' || r.mode === 'extra')) return false;
    if (!facts) return true;
    const met = scopeMet(r.scope, facts);
    return known ? met === true : met !== false;
  }) ?? null;
}

/** 'lowDice': the kept dice of a damage roll showing `atMost` or lower rolled again (the second result stands). Pure:
 *  `d(sides)` rolls one die. Returns a new roll (groups, results and total worked out again) and how many were rolled. */
export function rerollLowDice<R extends Pick<RollResult, 'groups' | 'results' | 'total'>>(roll: R, atMost: number, d: (sides: number) => number): { roll: R; rerolled: number } {
  let rerolled = 0;
  const groups = roll.groups.map((g) => {
    if (!g.dice.length || g.sides < 2) return g;
    const sign = g.subtotal < 0 ? -1 : 1;
    const dice = g.dice.map(x => (!x.dropped && x.value <= atMost ? (rerolled++, { value: d(g.sides), dropped: false }) : x));
    return { ...g, dice, subtotal: sign * dice.filter(x => !x.dropped).reduce((s, x) => s + x.value, 0) };
  });
  const total = groups.reduce((s, g) => s + g.subtotal, 0);
  const results = groups.flatMap(g => g.dice.filter(x => !x.dropped).map(x => x.value));
  return { roll: { ...roll, groups, results, total }, rerolled };
}

/** 0.8.365 (lane K2, R2's item 7): a power that is not a zone, used with a Sustain line ("Sustain Minor: The target remains
 *  immobilized until the end of your next turn"). From the owner's next turn its Your turn row offers "Sustain <power>
 *  (<action>)"; a turn of the owner's that ends without it ends what it sustained (as the Zone Manager's path does). */
export interface LiveSustain {
  id: string;
  power: string;
  action: 'minor' | 'move' | 'standard';
  /** The Sustain line's own words, laid again when sustained. */
  line: string;
  /** The turn it was used on (the table's turn key) — nothing to sustain that turn. */
  usedKey: string;
  /** The last turn it was sustained on. */
  sustainedKey: string | null;
}

/** A card's Sustain field: its action and line, or null. */
export function sustainOf(fields: Record<string, string | undefined> | null | undefined): { action: LiveSustain['action']; line: string } | null {
  for (const [k, v] of Object.entries(fields ?? {})) {
    const m = /^sustain\s+(minor|move|standard)\b/i.exec(k.trim());
    const text = (v ?? '').trim();
    if (m && text) return { action: m[1].toLowerCase() as LiveSustain['action'], line: text };
  }
  return null;
}

/** The sustains the owner's Your turn row offers on the turn `key`: used before this turn, not yet sustained in it. */
export function sustainsDue(list: ReadonlyArray<LiveSustain>, key: string): LiveSustain[] {
  return key ? list.filter(s => s.usedKey !== key && s.sustainedKey !== key) : [];
}

/** At the end of the owner's turn `key`: the sustains it let lapse (due that turn and not sustained) and the ones kept. */
export function sustainsAfterTurn(list: ReadonlyArray<LiveSustain>, key: string): { lapsed: LiveSustain[]; kept: LiveSustain[] } {
  const lapsed = sustainsDue(list, key);
  return { lapsed, kept: list.filter(s => !lapsed.includes(s)) };
}

interface TargetLike {
  attackRoll: RollResult;
  hit: boolean;
  damageRoll: RollResult | null;
  defenseValue: number | null;
  situational?: { penalty: number; reason: string } | null;
  applyDamage?: number | null;
  damageNote?: string | null;
  riderNotes?: string[];
}

/** One target's attack with a new d20: 'second' keeps the new roll (a reroll), 'higher' the better of the two (roll twice).
 *  Hit, a critical hit, the damage that lands and the note are worked out again the way the table resolves an attack
 *  (useCombatAutomation resolveMultiTargetAttack: a natural 20 hits, a natural 1 misses, unknown defense 15). */
export function rerollTargetAttack<T extends TargetLike>(t: T, again: RollResult, keep: 'second' | 'higher', dmg: { roll: RollResult | null; max: number | null; missHalf: boolean }, source: string): T {
  const first = t.attackRoll;
  const pick = keep === 'second' ? again : (again.total > first.total || (again.isCritical && !first.isCritical) ? again : first);
  const effective = pick.total + (t.situational?.penalty ?? 0);
  const hit = pick.isFumble ? false : pick.isCritical ? true : t.defenseValue != null ? effective >= t.defenseValue : effective >= 15;
  const crit = hit && !!pick.isCritical;
  const roll = dmg.roll;
  const applyDamage = roll == null ? null : crit ? dmg.max : hit ? roll.total : dmg.missHalf ? Math.floor(roll.total / 2) : null;
  const note = `${source}: ${keep === 'second' ? 'rerolled' : 'rolled twice'} — ${first.results[0] ?? '?'} then ${again.results[0] ?? '?'}, ${pick === again ? 'the second' : 'the first'} kept`;
  return {
    ...t,
    attackRoll: pick,
    hit,
    damageRoll: hit ? roll : null,
    applyDamage,
    damageNote: crit && dmg.max !== roll?.total ? 'max' : !hit && applyDamage != null ? 'half' : null,
    riderNotes: [...(t.riderNotes ?? []), note],
  };
}
