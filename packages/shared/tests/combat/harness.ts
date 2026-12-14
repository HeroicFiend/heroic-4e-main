/**
 * Rules-battery harness — builders and helpers for scenario tests.
 *
 * Every scenario reads: GIVEN a small encounter (builders below) → WHEN
 * commands execute (with a scripted rng so hits/misses are forced) → THEN
 * assert on the events and the resulting state.
 *
 * Run one file: npx tsx --test packages/shared/tests/combat/<name>.test.ts
 * Run all:      npm run test:combat
 */

import { strict as assert } from 'node:assert';
import {
  createEncounter, execute, propose,
  scriptedRng,
} from '../../src/combat/index.js';
import type {
  Battlefield, Cell, Combatant, Command, EncounterEvent, EncounterEventBody, EncounterEventType,
  EncounterOptions, EncounterState, EncounterSetup, EngineRng, ExecuteResult, MonsterSetup, PcSetup,
  PowerDef, Effect, Legality, TriggerDef, Modifier, WeaponInfo, EncounterObject,
} from '../../src/combat/index.js';

export type { EncounterState, EncounterEvent, Command, PowerDef, Effect, TriggerDef, Modifier };

// ── Battlefield builders ─────────────────────────────────────────────────

export const key = (x: number, y: number): string => `${x},${y}`;

/** An open room with solid border walls; (1,1) … (w-2,h-2) are floor. */
export function arena(width = 12, height = 12, extra: Partial<Battlefield> = {}): Battlefield {
  const blocked = new Set<string>();
  for (let x = 0; x < width; x++) { blocked.add(key(x, 0)); blocked.add(key(x, height - 1)); }
  for (let y = 0; y < height; y++) { blocked.add(key(0, y)); blocked.add(key(width - 1, y)); }
  for (const k of extra.blocked ?? []) blocked.add(k);
  return {
    width, height,
    blocked: [...blocked],
    difficult: extra.difficult ?? [],
    hazard: extra.hazard ?? [],
    cover: extra.cover ?? [],
    superiorCover: extra.superiorCover ?? [],
    doors: extra.doors ?? [],
    rooms: extra.rooms ?? [],
    ...(extra.hazardDamage ? { hazardDamage: extra.hazardDamage } : {}),
    ...(extra.concealment ? { concealment: extra.concealment } : {}),
    ...(extra.totalConcealment ? { totalConcealment: extra.totalConcealment } : {}),
    // 0.8.353 (O-ITEMS2): the map's light layer.
    ...(extra.dimLight ? { dimLight: extra.dimLight } : {}),
    ...(extra.darkness ? { darkness: extra.darkness } : {}),
    ...(extra.walls ? { walls: extra.walls } : {}),
    // 0.8.353 (O-FLOW-UX2): the map's fog banks (generator v15's ledge room).
    ...(extra.fogBanks ? { fogBanks: extra.fogBanks } : {}),
    ...(extra.elevation ? { elevation: extra.elevation } : {}),
    ...(extra.fallDepth ? { fallDepth: extra.fallDepth } : {}),
  };
}

/** Cells of a filled rectangle (inclusive), for blocked/difficult patches. */
export function rect(x0: number, y0: number, x1: number, y1: number): string[] {
  const out: string[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(key(x, y));
  return out;
}

// ── Power builders ───────────────────────────────────────────────────────

let powerSeq = 0;

/** A power with every field defaulted; pass only what the scenario needs. */
export function power(p: Partial<PowerDef> & { name: string }): PowerDef {
  powerSeq += 1;
  return {
    id: p.id ?? `pw-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${powerSeq}`,
    name: p.name,
    action: p.action ?? 'standard',
    usage: p.usage ?? { kind: 'atWill' },
    keywords: p.keywords ?? [],
    kind: p.kind ?? (p.attack ? 'attack' : 'utility'),
    area: p.area ?? { kind: 'melee', reach: 1, weapon: true },
    targets: p.targets ?? { count: 'one', filter: 'creature' },
    ...(p.attack ? { attack: p.attack } : {}),
    hit: p.hit ?? [],
    miss: p.miss ?? [],
    effect: p.effect ?? [],
    ...(p.trigger ? { trigger: p.trigger } : {}),
    // 0.8.353 (B-HYB3): an assassin poison vial.
    ...(p.assassinPoison ? { assassinPoison: true } : {}),
    // 0.8.351 (O-FLIGHT-B): Buoyancy of Thought's fall guard.
    ...(p.fallGuard ? { fallGuard: p.fallGuard } : {}),
    ...(p.secondary ? { secondary: p.secondary } : {}),
    ...(p.secondaryAlways ? { secondaryAlways: true } : {}),
    // 0.8.311: the secondary waits for the Effect line's move.
    ...(p.secondaryAfterEffect ? { secondaryAfterEffect: true } : {}),
    // 0.8.318 (Specter of Doubt): the secondary a failed save offers, never swung after the hit.
    ...(p.secondaryOn ? { secondaryOn: p.secondaryOn } : {}),
    ...(p.bothHit ? { bothHit: p.bothHit } : {}),
    ...(p.sustain ? { sustain: p.sustain } : {}),
    // 0.8.353 (O-GRAMMAR-D): what the card's Sustain line does besides keeping the effect.
    ...(p.sustainSpec ? { sustainSpec: p.sustainSpec } : {}),
    ...(p.chargeable ? { chargeable: true } : {}),
    // 0.8.317 (Rhino Strike): the attack of a charge and nothing else; its charge's movement does not provoke.
    ...(p.chargeOnly ? { chargeOnly: true } : {}),
    ...(p.chargeNoProvoke ? { chargeNoProvoke: p.chargeNoProvoke } : {}),
    ...(p.basic ? { basic: p.basic } : {}),
    // Schema 64: a stand-in for a basic attack; schema 62: a "Melee or Ranged weapon" card.
    ...(p.basicSubstitute ? { basicSubstitute: p.basicSubstitute } : {}),
    ...(p.dualWeapon ? { dualWeapon: true } : {}),
    // 0.8.319: a hero's Ranged Basic Attack bound to the weapon in hand.
    ...(p.weaponBound ? { weaponBound: { ...p.weaponBound } } : {}),
    ...(p.className ? { className: p.className } : {}),
    ...(p.level != null ? { level: p.level } : {}),
    ...(p.notAutomated ? { notAutomated: p.notAutomated } : {}),
    ...(p.modifiers ? { modifiers: p.modifiers } : {}),
    ...(p.text ? { text: p.text } : {}),
    ...(p.requirement ? { requirement: p.requirement } : {}),
    ...(p.requires ? { requires: p.requires } : {}),
    ...(p.noProvoke ? { noProvoke: true } : {}),
    ...(p.oncePerRound ? { oncePerRound: true } : {}),
    ...(p.oncePerTurn ? { oncePerTurn: true } : {}),
    // 0.8.312 (schema 75): a free action that is the owner's turn's alone (Nature's Wrath).
    ...(p.ownTurnOnly ? { ownTurnOnly: true } : {}),
    ...(p.special ? { special: p.special } : {}),
    ...(p.friendlyFire ? { friendlyFire: true } : {}),
    // S5: a move before the attack, moves between its swings, a use that is a charge.
    ...(p.before ? { before: p.before } : {}),
    ...(p.betweenAttacks ? { betweenAttacks: p.betweenAttacks } : {}),
    ...(p.charge ? { charge: p.charge } : {}),
    // 0.8.351 (O-WEAPONS): the printed range a held item's squares are added to (engine/handsChange.ts).
    ...(p.heldAreaBase ? { heldAreaBase: p.heldAreaBase } : {}),
    // 0.8.351 (O-GRAMMAR-C item 3, Creation Secret): a magic item's power.
    ...(p.fromItem ? { fromItem: p.fromItem } : {}),
  };
}

/** Melee basic attack: +bonus vs AC, `dice` damage (default 1d8+3). */
export function mba(bonus: number, dice = '1d8+3', extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    name: extra.name ?? 'Melee Basic Attack',
    keywords: ['weapon'],
    basic: 'melee',
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice, type: [] } }],
    ...extra,
  });
}

/** Ranged basic attack: +bonus vs AC, range 10/20 by default. */
export function rba(bonus: number, dice = '1d10+3', extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    name: extra.name ?? 'Ranged Basic Attack',
    keywords: ['weapon'],
    basic: 'ranged',
    area: { kind: 'ranged', range: 10, long: 20, weapon: true },
    targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus, kind: 'ranged', weapon: true },
    hit: [{ kind: 'damage', damage: { dice, type: [] } }],
    ...extra,
  });
}

/** A monster attack line: "+bonus vs <def>; dice damage, and <hit effects>". */
export function monsterAttack(
  name: string, bonus: number, vs: PowerDef['attack'] extends infer A ? (A extends { vs: infer V } ? V : never) : never,
  dice: string, extra: Partial<PowerDef> = {},
): PowerDef {
  const kind = extra.area?.kind === 'ranged' ? 'ranged' : extra.area?.kind === 'closeBurst' || extra.area?.kind === 'closeBlast' ? 'close' : extra.area?.kind === 'areaBurst' || extra.area?.kind === 'wall' ? 'area' : 'melee';
  return power({
    name,
    area: extra.area ?? { kind: 'melee', reach: 1 },
    targets: extra.targets ?? { count: 'one', filter: 'creature' },
    attack: { vs, bonus, kind },
    hit: [{ kind: 'damage', damage: { dice, type: extra.keywords?.filter(k => DAMAGE_TYPES.has(k)) ?? [] } }, ...(extra.hit ?? [])],
    ...extra,
    ...(extra.hit ? { hit: [{ kind: 'damage', damage: { dice, type: extra.keywords?.filter(k => DAMAGE_TYPES.has(k)) ?? [] } }, ...extra.hit] } : {}),
  });
}

const DAMAGE_TYPES = new Set(['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder']);

export const longsword: WeaponInfo = {
  name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 0,
};
export const dagger: WeaponInfo = {
  name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], ranged: { normal: 5, long: 10 },
};
export const longbow: WeaponInfo = {
  name: 'Longbow', dieExpr: '1d10', groups: ['bow'], properties: ['load free'], ranged: { normal: 20, long: 40 }, twoHanded: true,
};
export const greataxe: WeaponInfo = {
  name: 'Greataxe', dieExpr: '1d12', groups: ['axe'], properties: ['high crit'], highCrit: true, twoHanded: true,
};

// ── Combatant builders ───────────────────────────────────────────────────

/** A level-1 hero with fighter-ish numbers. Overrides win. */
export function pc(id: string, over: Partial<PcSetup> = {}): PcSetup {
  const level = over.level ?? 1;
  const base = {
    kind: 'pc',
    id, name: over.name ?? id, side: 'party', controller: over.controller ?? 'host',
    pos: over.pos ?? { x: 2, y: 2, elev: 0 },
    level,
    role: over.role ?? 'defender',
    className: over.className ?? 'fighter',
    maxHp: over.maxHp ?? 31,
    surges: over.surges ?? 11,
    surgeValue: over.surgeValue ?? 7,
    speed: over.speed ?? 5,
    abilities: over.abilities ?? { str: 18, con: 15, dex: 13, int: 10, wis: 12, cha: 8 },
    defenses: over.defenses ?? { ac: 18, fort: 16, ref: 13, will: 12 },
    powers: over.powers ?? [mba(level + 4 + 3, '1d8+4')],
    weapon: over.weapon === undefined ? longsword : over.weapon,
  };
  const merged = { ...base, ...over } as PcSetup;
  merged.id = id;
  merged.kind = over.kind ?? 'pc';
  merged.side = over.side ?? 'party';
  return merged;
}

/** A level-1 standard monster with MM3 soldier-ish numbers. */
export function monster(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  const level = over.level ?? 1;
  const base = {
    kind: 'monster',
    id, name: over.name ?? id, side: 'enemy', controller: over.controller ?? 'brain',
    pos: over.pos ?? { x: 3, y: 2, elev: 0 },
    level,
    role: over.role ?? 'soldier',
    groupRole: over.groupRole ?? 'standard',
    size: over.size ?? 'medium',
    maxHp: over.maxHp ?? 30,
    speed: over.speed ?? 6,
    defenses: over.defenses ?? { ac: 17, fort: 15, ref: 13, will: 12 },
    powers: over.powers ?? [monsterAttack('Slam', level + 5, 'ac', '1d8+3', { basic: 'melee' })],
  };
  const merged = { ...base, ...over } as MonsterSetup;
  merged.id = id;
  merged.kind = 'monster';
  merged.side = over.side ?? 'enemy';
  return merged;
}

export function minion(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  return monster(id, { groupRole: 'minion', maxHp: 1, ...over });
}

// ── Encounter builders ───────────────────────────────────────────────────

export interface EncounterBuild {
  combatants: Array<PcSetup | MonsterSetup>;
  battlefield?: Battlefield;
  objects?: EncounterObject[];
  options?: Partial<EncounterOptions>;
  seed?: number;
}

/** Table-mode defaults: no exploration phase, initiative = take-10 (so
 *  turn order follows initiativeBonus; ties by insertion order), auto
 *  saves/recharge, KO = kill. Scenario tests override what they test. */
export function encounter(build: EncounterBuild): EncounterState {
  const setup: EncounterSetup = {
    seed: build.seed ?? 42,
    battlefield: build.battlefield ?? arena(),
    combatants: build.combatants,
    objects: build.objects ?? [],
    options: {
      mode: 'delve',
      exploration: false,
      autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
      knockOutPolicy: 'kill',
      reactionWindowMs: 0,
      autoPlayerReactions: true,
      ...build.options,
    },
  };
  return createEncounter(setup);
}

// ── Execution helpers ────────────────────────────────────────────────────

export interface Runner {
  state: EncounterState;
  rng: ReturnType<typeof scriptedRng>;
  /** All events so far (across commands). */
  log: EncounterEvent[];
  /** Execute one command; throws if the engine rejects it (use `tryDo`
   *  when rejection is the point). Returns the events of this command. */
  do(cmd: Command): EncounterEvent[];
  /** Execute; never throws; returns legality + events. */
  tryDo(cmd: Command): ExecuteResult;
  /** propose() without executing. */
  check(cmd: Command): Legality;
  /** Combatant by id (throws if missing). */
  at(id: string): Combatant;
  /** Force the next d20 results (attack rolls, saves, death saves …). */
  d20(...values: number[]): Runner;
  /** Force the next results for an arbitrary die. */
  die(sides: number, ...values: number[]): Runner;
  /** StartEncounter (+ initiative). */
  start(): EncounterEvent[];
  /** EndTurn for the current combatant. */
  endTurn(): EncounterEvent[];
  /** Id of the combatant whose turn it is. */
  turn(): string | null;
  /** Advance turns until `id`'s turn starts (max 20 turns). */
  untilTurn(id: string): EncounterEvent[];
}

export function runner(state: EncounterState, seed = 7): Runner {
  const rng = scriptedRng(seed);
  const r: Runner = {
    state, rng, log: [],
    do(cmd) {
      const res = execute(r.state, cmd, rng);
      r.state = res.state;
      r.log.push(...res.events);
      if (!res.legality.legal) {
        throw new Error(`[harness] ${cmd.type} rejected: ${res.legality.reasons.join('; ')}`);
      }
      return res.events;
    },
    tryDo(cmd) {
      const res = execute(r.state, cmd, rng);
      r.state = res.state;
      r.log.push(...res.events);
      return res;
    },
    check(cmd) { return propose(r.state, cmd); },
    at(id) {
      const c = r.state.combatants[id];
      if (!c) throw new Error(`[harness] no combatant ${id}`);
      return c;
    },
    d20(...values) { rng.queue(20, ...values); return r; },
    die(sides, ...values) { rng.queue(sides, ...values); return r; },
    start() { return r.do({ type: 'StartEncounter', actorId: 'host' }); },
    endTurn() {
      const id = r.turn();
      if (!id) throw new Error('[harness] no active turn');
      return r.do({ type: 'EndTurn', actorId: id });
    },
    turn() { return r.state.turnIndex >= 0 ? r.state.order[r.state.turnIndex] ?? null : null; },
    untilTurn(id) {
      const out: EncounterEvent[] = [];
      for (let i = 0; i < 20; i++) {
        if (r.turn() === id) return out;
        out.push(...r.endTurn());
      }
      throw new Error(`[harness] never reached ${id}'s turn`);
    },
  };
  return r;
}

// ── Event helpers ────────────────────────────────────────────────────────

type BodyOf<T extends EncounterEventType> = Extract<EncounterEventBody, { type: T }>;

/** All event bodies of one type. */
export function evs<T extends EncounterEventType>(events: EncounterEvent[], type: T): Array<BodyOf<T>> {
  return events.filter(e => e.body.type === type).map(e => e.body as BodyOf<T>);
}

/** First event body of one type, or throws. */
export function ev<T extends EncounterEventType>(events: EncounterEvent[], type: T): BodyOf<T> {
  const found = evs(events, type)[0];
  if (!found) {
    const seen = [...new Set(events.map(e => e.body.type))].join(', ');
    throw new assert.AssertionError({ message: `expected a ${type} event; saw: ${seen || '(none)'}` });
  }
  return found;
}

/** Assert no event of a type was emitted. */
export function noEv(events: EncounterEvent[], type: EncounterEventType): void {
  const n = evs(events, type).length;
  assert.equal(n, 0, `expected no ${type} event, saw ${n}`);
}

/** Event type sequence (for ordering assertions). */
export function types(events: EncounterEvent[]): EncounterEventType[] {
  return events.map(e => e.body.type);
}

/** Index of the first event of a type (−1 when absent). */
export function indexOf(events: EncounterEvent[], type: EncounterEventType): number {
  return events.findIndex(e => e.body.type === type);
}

/** Assert `a` happens before `b` in the event stream. */
export function before(events: EncounterEvent[], a: EncounterEventType, b: EncounterEventType): void {
  const ia = indexOf(events, a), ib = indexOf(events, b);
  assert.ok(ia >= 0, `missing ${a}`);
  assert.ok(ib >= 0, `missing ${b}`);
  assert.ok(ia < ib, `${a} (#${ia}) should precede ${b} (#${ib})`);
}

/** Does the combatant carry a condition of this kind? */
export function has(c: Combatant, kind: Combatant['conditions'][number]['kind']): boolean {
  return c.conditions.some(x => x.kind === kind);
}

/** Cell helper. */
export const cell = (x: number, y: number): Cell => ({ x, y });

/** Straight path from a to b (Chebyshev steps), exclusive of a, inclusive of b. */
export function pathTo(from: Cell, to: Cell): Cell[] {
  const out: Cell[] = [];
  let x = from.x, y = from.y;
  while (x !== to.x || y !== to.y) {
    x += Math.sign(to.x - x); y += Math.sign(to.y - y);
    out.push({ x, y });
  }
  return out;
}
