/**
 * 0.8.351 — lane O-GRAMMAR-B item 4: forced moves that "went anywhere" because their destination named an anchor the move
 * table had no row for (D-GRAMMAR 0.8.348 item 12 left 25). Read from prod 2026-11-05:
 *  - Psychic Anomaly Attack (ID_FMP_POWER_13321) Hit: "1d6 + Intelligence modifier psychic damage, and you slide the target
 *    3 squares to a square adjacent to the anomaly."                                 → beside the user's conjuration
 *  - Summon Balor (ID_FMP_POWER_11852) command: "… 4d10 + Intelligence modifier fire and lightning damage, and the balor
 *    slides the target 5 squares into an unoccupied space adjacent to the balor."     → the summoned balor itself
 *  - Inexplicable Attraction (ID_FMP_POWER_13347) Hit: "… and you slide the target 3 squares to a square adjacent to any
 *    creature."                                                                       → any creature but the mover
 *  - Stone Root Spirit (ID_FMP_POWER_9743) Hit: "You slide the target 2 squares to a square outside the burst and knock the
 *    target prone."                                                                   → out of the power's own area
 *  - Land's Rebuke (ID_FMP_POWER_12270) Hit: "… and you slide the target 3 squares to a square within the zone created by
 *    guarded land."                                                                   → into the user's named zone
 *  - Furious Immolation (ID_FMP_POWER_12558) secondary Hit: "You pull the target 2 squares toward the attack's origin
 *    square."                                    → left a note (the engine's secondary burst is not on that origin square)
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-b-1105-forced-anchors.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, monster, monsterAttack, pc, power, runner } from './harness.js';
import type { Decision, Effect, PowerDef } from '../../src/combat/index.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { chebyshev } from '../../src/combat/geometry.js';

type FM = Extract<Effect, { kind: 'forcedMove' }>;
const riders = (text: string, actorName?: string): Effect[] => parseEffectText(text, { who: 'hit', ...(actorName ? { actorName } : {}) }).effects;
const fmOf = (list: Effect[]): FM => list.find((e): e is FM => e.kind === 'forcedMove')!;

const ANOMALY_HIT = riders('1d6 + Intelligence modifier psychic damage, and you slide the target 3 squares to a square adjacent to the anomaly.');
const BALOR_HIT = riders('4d10 + Intelligence modifier fire and lightning damage, and the balor slides the target 5 squares into an unoccupied space adjacent to the balor.', 'balor');
const ATTRACTION_HIT = riders('1d8 + Intelligence modifier psychic damage, and you slide the target 3 squares to a square adjacent to any creature.');
const STONE_ROOT_HIT = riders('You slide the target 2 squares to a square outside the burst and knock the target prone.');
const REBUKE_HIT = riders('2d10 + Strength modifier damage, and you slide the target 3 squares to a square within the zone created by guarded land.');
const IMMOLATION_HIT = parseEffectText("You pull the target 2 squares toward the attack's origin square.", { who: 'hit' });

const strike = (name: string, hit: Effect[], extra: Partial<PowerDef> = {}): PowerDef => power({
  name, attack: { vs: 'ref', bonus: 30, kind: 'ranged' }, area: { kind: 'ranged', range: 10 } as never, hit: hit.filter(e => e.kind !== 'damage'), ...extra,
});
const cellsOf = (r: ReturnType<typeof runner>, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });

function board(heroPowers: PowerDef[], extra: Parameters<typeof monster>[1][] = [], auto = true) {
  const r = runner(encounter({ battlefield: arena(16, 12), options: { mode: 'delve', autoPlayerReactions: auto } as never, combatants: [
    pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, powers: heroPowers, level: 11 }),
    monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ...extra.map((m, i) => monster(`m${i}`, m)),
  ] }));
  r.start();
  return r;
}

describe('O-GRAMMAR-B #4 — forced moves aimed at what the card names', () => {
  it('reads each destination (and nothing is left as a note)', () => {
    assert.deepEqual([fmOf(ANOMALY_HIT).destination, fmOf(ANOMALY_HIT).anchorName], ['adjacentToNamed', 'anomaly']);
    assert.deepEqual([fmOf(BALOR_HIT).destination, fmOf(BALOR_HIT).anchorName], ['adjacentToNamed', 'balor']);
    assert.equal(fmOf(ATTRACTION_HIT).destination, 'adjacentToCreature');
    assert.equal(fmOf(STONE_ROOT_HIT).destination, 'outsideArea');
    assert.deepEqual([fmOf(REBUKE_HIT).destination, fmOf(REBUKE_HIT).anchorName], ['inNamedZone', 'guarded land']);
    // Left a note on purpose: the engine centres Furious Immolation's secondary burst on the primary target, not on "the
    // same origin square", so a pull toward that square would go nowhere — the words stay said, not claimed.
    const pull = fmOf(IMMOLATION_HIT.effects);
    assert.equal(pull.destination, undefined);
    assert.ok(IMMOLATION_HIT.notAutomated.some(n => /origin square/.test(n)), JSON.stringify(IMMOLATION_HIT.notAutomated));
  });

  it('Psychic Anomaly Attack: the target ends beside the anomaly (the user\'s conjuration)', () => {
    const r = board([strike('Psychic Anomaly Attack', ANOMALY_HIT)]);
    r.state.conjurations.push({ id: 'cj1', label: 'psychic anomaly', ownerId: 'hero', cells: ['7,8'], duration: { kind: 'untilEndOfEncounter' } } as never);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] } as never);
    const at = cellsOf(r, 'orc');
    assert.notDeepEqual(at, { x: 8, y: 5 }, 'it was slid');
    assert.equal(chebyshev(at, { x: 7, y: 8 }), 1, `beside the anomaly, at ${JSON.stringify(at)}`);
  });

  it('Zephyr Carry: the living zephyr (the companion) is the one slid first, and the enemy ends beside it', () => {
    // Prod ID_FMP_POWER_16117 Effect: "You slide the living zephyr up to 3 squares, and then slide the enemy up to 5 squares
    // to a square adjacent to the zephyr." The first slide's object used to go unread and fall back to the target (the enemy).
    const fx = riders('You slide the living zephyr up to 3 squares, and then slide the enemy up to 5 squares to a square adjacent to the zephyr.');
    const moves = fx.filter((e): e is FM => e.kind === 'forcedMove');
    assert.deepEqual(moves.map(e => [e.who, e.destination ?? null, e.anchorName ?? null]), [['companion', null, null], ['target', 'adjacentToNamed', 'zephyr']]);
    const r = board([strike('Zephyr Carry', [moves[1]])], [{ pos: { x: 4, y: 9, elev: 0 }, initiativeBonus: 0, ownerId: 'hero', name: 'Living Zephyr' } as never]);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] } as never);
    assert.equal(chebyshev(cellsOf(r, 'orc'), cellsOf(r, 'm0')), 1, JSON.stringify(cellsOf(r, 'orc')));
  });

  it('a seat aiming it is offered only squares beside the anomaly', () => {
    const r = board([strike('Psychic Anomaly Attack', ANOMALY_HIT)], [], false);
    r.at('hero').controller = 'player:u1';
    r.state.conjurations.push({ id: 'cj1', label: 'psychic anomaly', ownerId: 'hero', cells: ['10,5'], duration: { kind: 'untilEndOfEncounter' } } as never);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] } as never);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination') as Extract<Decision, { kind: 'forcedMoveDestination' }>;
    assert.ok(d, JSON.stringify(r.state.pendingDecisions.map(x => x.kind)));
    assert.ok(d.candidates.length > 0);
    assert.ok(d.candidates.every(c => chebyshev(c, { x: 10, y: 5 }) <= 1), JSON.stringify(d.candidates));
  });

  it('the summoned balor slides the target beside ITSELF', () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0, level: 11 }),
      monster('balor', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 30, maxHp: 300, powers: [monsterAttack('Balor command', 30, 'ref', '1', { area: { kind: 'melee', reach: 5 } as never, hit: BALOR_HIT.filter(e => e.kind !== 'damage') })] }),
    ] }));
    r.start();
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'balor', powerId: r.at('balor').powers.find(p => p.def.name === 'Balor command')!.def.id, targetIds: ['hero'] } as never);
    assert.equal(chebyshev(cellsOf(r, 'hero'), cellsOf(r, 'balor')), 1, JSON.stringify(cellsOf(r, 'hero')));
  });

  it('Inexplicable Attraction: the target ends beside another creature', () => {
    const r = board([strike('Inexplicable Attraction', ATTRACTION_HIT)], [{ pos: { x: 12, y: 2, elev: 0 }, initiativeBonus: 0 }]);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] } as never);
    const at = cellsOf(r, 'orc');
    const beside = ['hero', 'm0'].some(id => chebyshev(at, cellsOf(r, id)) <= 1);
    assert.ok(beside, `beside a creature: ${JSON.stringify(at)}`);
  });

  it('Stone Root Spirit: the target ends outside the burst', () => {
    const def = power({ name: 'Stone Root Spirit', attack: { vs: 'ref', bonus: 30, kind: 'area' }, area: { kind: 'areaBurst', size: 1, within: 10 } as never,
      targets: { count: 'each', filter: 'enemy' } as never, hit: STONE_ROOT_HIT });
    const r = board([def]);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, origin: { x: 9, y: 5 } } as never);
    const at = cellsOf(r, 'orc');
    assert.ok(chebyshev(at, { x: 9, y: 5 }) > 1, `outside the burst around (9,5): ${JSON.stringify(at)}`);
    // A seat aiming it is offered only squares outside the burst.
    const r2 = board([def], [], false);
    r2.at('hero').controller = 'player:u1';
    r2.d20(19);
    r2.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, origin: { x: 9, y: 5 } } as never);
    const d = r2.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination') as Extract<Decision, { kind: 'forcedMoveDestination' }>;
    assert.ok(d && d.candidates.length > 0, JSON.stringify(r2.state.pendingDecisions.map(x => x.kind)));
    assert.ok(d.candidates.every(c => chebyshev(c, { x: 9, y: 5 }) > 1), JSON.stringify(d.candidates));
  });

  it("Land's Rebuke: the target ends in the user's guarded land; with no such zone it stays and the log says so", () => {
    const r = board([strike("Land's Rebuke", REBUKE_HIT)]);
    r.state.zones.push({ id: 'zg', label: 'guarded land', ownerId: 'hero', cells: ['6,5', '6,6', '6,4'], effects: {} as never,
      duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true } as never);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] } as never);
    const at = cellsOf(r, 'orc');
    assert.ok(['6,5', '6,6', '6,4'].includes(`${at.x},${at.y}`), JSON.stringify(at));

    const r2 = board([strike("Land's Rebuke", REBUKE_HIT)]);
    r2.d20(19);
    const evs = r2.do({ type: 'UsePower', actorId: 'hero', powerId: r2.at('hero').powers[0].def.id, targetIds: ['orc'] } as never);
    assert.deepEqual(cellsOf(r2, 'orc'), { x: 8, y: 5 });
    assert.ok(JSON.stringify(evs).includes('stays where it is'));
  });
});
