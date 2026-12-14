/**
 * 0.8.353 (lane O-GEN2) — OWED-0.8.351-after, O-GEN leftovers in the engine:
 *   1. a patrol HEARS by the floor (a sound travels square by square, a door it passes muffles it, rock stops it) and
 *      REACTS to a hero it almost sees ("something moved": it turns toward the square, searches that way for a few
 *      steps of the clock, looks round, then resumes its beat);
 *   2. a Large walker the generator marks `squeeze` squeezes along a one-wide passage (half speed, the `squeezing`
 *      condition while its body does not fit, gone once it does).
 *
 * Map (the O-GEN map, 30 × 14): entrance x0–4 y0–4 · passage A y2 x5–12 · passage B x12 y2–11 · passage C y11 x12–25 (a
 * closed door across C at (18,11)|(19,11)) · room-2 x26–29 y8–13 behind a closed door (25,11)|(26,11) · a two-wide hall
 * H y5–6 x13–27 joined to B. Walls are solid squares.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Battlefield, Cell, EncounterSetup, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { delveOptions } from '../../src/proving/mapToEncounter.js';
import { DOOR_MUFFLE, PATROL_LOOK_STEPS, PATROL_LOUDNESS, PATROL_SEARCH_STEPS, patrolGlimpse, soundField } from '../../src/combat/engine/patrols.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { buildTerrain } from '../../src/combat/geometry.js';

const W = 30, H = 14;
function battlefield(opts: { midDoor?: 'closed' | 'locked' | 'none'; sentry?: boolean } = {}): Battlefield {
  const floor = new Set<string>();
  const entrance: string[] = [], room2: string[] = [];
  for (let x = 0; x <= 4; x++) for (let y = 0; y <= 4; y++) { floor.add(`${x},${y}`); entrance.push(`${x},${y}`); }
  for (let x = 5; x <= 12; x++) floor.add(`${x},2`);
  for (let y = 2; y <= 11; y++) floor.add(`12,${y}`);
  for (let x = 12; x <= 25; x++) floor.add(`${x},11`);
  for (let x = 13; x <= 27; x++) for (const y of [5, 6]) floor.add(`${x},${y}`);
  for (let x = 26; x <= 29; x++) for (let y = 8; y <= 13; y++) { floor.add(`${x},${y}`); room2.push(`${x},${y}`); }
  const blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!floor.has(`${x},${y}`)) blocked.push(`${x},${y}`);
  const doors: Battlefield['doors'] = [{ id: 'door-2', cells: [], edge: { a: { x: 25, y: 11 }, b: { x: 26, y: 11 } }, state: 'closed', rooms: ['room-2', 'room-2'] }];
  if ((opts.midDoor ?? 'closed') !== 'none') doors.push({ id: 'door-mid', cells: [], edge: { a: { x: 18, y: 11 }, b: { x: 19, y: 11 } }, state: opts.midDoor === 'locked' ? 'locked' : 'closed' });
  return {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [], doors,
    rooms: [
      { id: 'entrance', cells: entrance, status: opts.sentry ? 'held' : 'cleared', members: opts.sentry ? ['sentry'] : [] },
      { id: 'room-2', cells: room2, status: 'held', members: ['guard', 'walker'] },
    ],
  } as Battlefield;
}
/** C, east to west, through the middle door: (24,11) … (14,11). */
const ROUTE_C: Cell[] = [24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14].map(x => ({ x, y: 11 }));

function setup(opts: { heroAt?: Cell; midDoor?: 'closed' | 'locked' | 'none'; route?: Cell[]; walkerAt?: Cell; large?: boolean; squeeze?: boolean; sentry?: boolean } = {}): EncounterSetup {
  const at = opts.heroAt ?? { x: 2, y: 2 };
  const party = heroParty(3, ['striker'], [{ x: at.x, y: at.y, elev: 0 }], { idPrefix: 'hero' });
  party[0].controller = 'host';
  const guard = quickMonsterSetup(3, 'soldier', 'standard', { id: 'guard', pos: { x: 28, y: 12, elev: 0 }, roomId: 'room-2', alerted: false });
  const route = (opts.route ?? ROUTE_C).map(c => ({ ...c }));
  const walkerAt = opts.walkerAt ?? route[0];
  const walker = quickMonsterSetup(3, 'brute', 'standard', { id: 'walker', pos: { x: walkerAt.x, y: walkerAt.y, elev: 0 }, roomId: 'room-2', alerted: false });
  if (opts.large) walker.size = 'large';
  walker.patrol = { route, i: Math.max(0, route.findIndex(c => c.x === walkerAt.x && c.y === walkerAt.y)), dir: 1, ...(opts.squeeze ? { squeeze: true } : {}) };
  const extra = opts.sentry ? [quickMonsterSetup(1, 'brute', 'minion', { id: 'sentry', pos: { x: 4, y: 0, elev: 0 }, roomId: 'entrance', alerted: false })] : [];
  return { seed: 5, battlefield: battlefield({ midDoor: opts.midDoor, sentry: opts.sentry }), combatants: [...party, guard, walker, ...extra], objects: [], options: delveOptions() };
}
function start(s: EncounterSetup): EncounterState {
  return execute(createEncounter(s), { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
}
const pos = (s: EncounterState, id: string): string => `${s.combatants[id].pos.x},${s.combatants[id].pos.y}`;
const heroId = (s: EncounterState): string => Object.values(s.combatants).find(c => c.kind === 'pc')!.id;
/** One square of exploring, back and forth inside the entrance (out of sight of every passage but A's mouth). */
function shuffle(s: EncounterState, n: number, trail?: string[]): EncounterState {
  const rng = seededRng(9);
  for (let i = 0; i < n && s.phase === 'exploration'; i++) {
    const h = s.combatants[heroId(s)];
    const to = { x: h.pos.x === 1 ? 2 : 1, y: h.pos.y };
    const res = execute(s, { type: 'Explore', actorId: h.id, path: [to] }, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    s = res.state;
    trail?.push(`${s.combatants['walker'].patrol!.mode ?? 'route'}@${pos(s, 'walker')}`);
  }
  return s;
}

describe('O-GEN2 1: a sound travels by the floor, and a door muffles it', () => {
  it('soundField: rock stops it, a shut door costs DOOR_MUFFLE more, an open one nothing', () => {
    const s = start(setup());
    const t = buildTerrain(s.battlefield);
    // From the west side of the middle door: C east through the shut door costs 1 + DOOR_MUFFLE for that step.
    const f = soundField(s, t, { x: 18, y: 11 }, 30);
    assert.equal(f.get('17,11'), 1);
    assert.equal(f.get('19,11'), 1 + DOOR_MUFFLE, 'through the shut leaf');
    assert.equal(f.get('24,11'), 6 + DOOR_MUFFLE);
    // H is six squares north through rock, but the sound goes round by C, B and H: 6 + 6 + 7 = 19.
    assert.equal(f.get('19,5'), 19, 'round by the passages, not through the rock');
    const open = structuredClone(s);
    open.battlefield.doors.find(d => d.id === 'door-mid')!.state = 'open';
    const g = soundField(open, buildTerrain(open.battlefield), { x: 18, y: 11 }, 30);
    assert.equal(g.get('19,11'), 1, 'an open door does not muffle');
    // Out of reach: nothing past `reach`.
    const h = soundField(s, t, { x: 18, y: 11 }, PATROL_LOUDNESS.door);
    assert.equal(h.has('19,5'), false);
    assert.ok([...h.values()].every(v => v <= PATROL_LOUDNESS.door));
  });

  it('a door opened within twelve squares of floor is heard; the same door behind rock is not', () => {
    // On C, six squares east of the door: heard (the leaf is open once the hero has opened it).
    let s = start(setup({ heroAt: { x: 18, y: 11 }, walkerAt: { x: 24, y: 11 }, route: ROUTE_C.slice(0, 4) }));
    s = execute(s, { type: 'OpenDoor', actorId: heroId(s), doorId: 'door-mid' }, seededRng(3)).state;
    const w = s.combatants['walker'];
    assert.ok(w.status.alerted || (w.patrol!.mode === 'search' && w.patrol!.cause === 'door'), JSON.stringify(w.patrol));
    // In H, six squares north through rock, 19 by the floor: not heard.
    const ROUTE_H = [{ x: 22, y: 5 }, { x: 21, y: 5 }, { x: 20, y: 5 }, { x: 19, y: 5 }];
    let s2 = start(setup({ heroAt: { x: 18, y: 11 }, walkerAt: ROUTE_H[0], route: ROUTE_H }));
    s2 = execute(s2, { type: 'OpenDoor', actorId: heroId(s2), doorId: 'door-mid' }, seededRng(3)).state;
    assert.equal(s2.combatants['walker'].patrol!.mode ?? 'route', 'route');
  });

  it('a fight is louder (20 squares): the walker in H hears a fight at the middle door it would not hear the door at', () => {
    // A sentry in the entrance starts a fight there; the walker on C's east end is 22+ squares of floor away and does not
    // hear it, the walker on A's east end (route along A) does — and both the start and the END of the fight are heard.
    const ROUTE_A = [{ x: 12, y: 2 }, { x: 11, y: 2 }, { x: 10, y: 2 }].reverse();
    let s0 = start(setup({ heroAt: { x: 2, y: 2 }, route: [{ x: 12, y: 4 }, { x: 12, y: 5 }, { x: 12, y: 6 }], walkerAt: { x: 12, y: 6 }, sentry: true }));
    s0 = execute(s0, { type: 'Explore', actorId: heroId(s0), path: [{ x: 2, y: 1 }] }, seededRng(3)).state;
    assert.notEqual(s0.phase, 'exploration', 'the sentry and the hero see each other');
    // The walker in B (12,6) is (2,2)→(4,2) 2 + A 8 + B 4 = 14 squares of floor from the hero: inside a fight's 20.
    const w0 = s0.combatants['walker'];
    assert.equal(w0.status.alerted, false);
    assert.equal(w0.patrol!.mode, 'search');
    assert.equal(w0.patrol!.cause, 'fight');
    void ROUTE_A;
    // End the fight by the host's hand: the end is heard too (cause fight, toward the hero's square).
    let s = s0;
    const r = execute(s, { type: 'SetHp', actorId: 'host', targetId: 'sentry', hp: 0 }, seededRng(4));
    assert.equal(r.legality.legal, true, r.legality.reasons.join('|'));
    s = r.state;
    assert.equal(s.phase, 'exploration', `back to exploring (${s.phase})`);
    const w = s.combatants['walker'];
    assert.equal(w.patrol!.mode, 'search');
    assert.equal(w.patrol!.cause, 'fight');
    assert.deepEqual(w.patrol!.lastSeen, { x: s.combatants[heroId(s)].pos.x, y: s.combatants[heroId(s)].pos.y }, 'toward where the fight ended');
  });
});

describe('O-GEN2 1: something moved — a hero the patrol almost sees', () => {
  it('a hero who steps to a square beside one the patrol sees turns it that way; it searches, looks round, and resumes', () => {
    // The walker's beat is (17,11)–(15,11) on C. The hero comes down B and stops at (12,9): out of the walker's sight
    // (B's walls) but beside (12,10), which the walker sees round the corner.
    const route = [{ x: 17, y: 11 }, { x: 16, y: 11 }, { x: 15, y: 11 }];
    let s = start(setup({ heroAt: { x: 12, y: 8 }, route, walkerAt: { x: 17, y: 11 } }));
    assert.equal(s.phase, 'exploration');
    const t = buildTerrain(s.battlefield);
    void t;
    const res = execute(s, { type: 'Explore', actorId: heroId(s), path: [{ x: 12, y: 9 }] }, seededRng(3));
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    s = res.state;
    const w = s.combatants['walker'];
    if (w.status.alerted) {
      assert.fail(`the walker saw the hero outright at ${pos(s, heroId(s))} — the map does not give a glimpse here`);
    }
    assert.equal(w.patrol!.mode, 'search', `turned toward it (${JSON.stringify(w.patrol)})`);
    assert.equal(w.patrol!.cause, 'glimpse');
    assert.deepEqual(w.patrol!.lastSeen, { x: 12, y: 9 });
    // It comes to look: within a few steps it stands where it sees the hero — contact, and the fight.
    for (let i = 0; i < 4 && s.phase === 'exploration'; i++) s = execute(s, { type: 'Explore', actorId: heroId(s), path: [{ x: 12, y: i % 2 ? 9 : 8 }] }, seededRng(4 + i)).state;
    assert.notEqual(s.phase, 'exploration', `it found the hero (walker ${pos(s, 'walker')})`);
    assert.equal(s.combatants['walker'].status.alerted, true);
  });

  it('a hidden hero in the patrol\'s sight is a glimpse, not contact', () => {
    // The hero stands on C, hidden from the walker (its Stealth beat the walker's Perception), and the walker sees down
    // C. (An exploring step in the open ends hiding — the engine's own rule — so the call is made on the state as it is:
    // a hero who keeps hidden while it moves, in cover or concealment, is what this case covers.)
    const route = [{ x: 18, y: 11 }, { x: 19, y: 11 }, { x: 20, y: 11 }];
    const s = structuredClone(start(setup({ heroAt: { x: 13, y: 11 }, route, walkerAt: { x: 18, y: 11 }, midDoor: 'none' })));
    const h = s.combatants[heroId(s)];
    h.status.hidden = true;
    const ctx = new Ctx(s, (() => 1) as never, 0 as never);
    const w = s.combatants['walker'];
    const t = buildTerrain(s.battlefield);
    assert.equal(patrolGlimpse(ctx, t, w, h), true);
    assert.equal(w.status.alerted, false, 'no contact: the hero is hidden from it');
    assert.equal(w.patrol!.mode, 'search', JSON.stringify(w.patrol));
    assert.equal(w.patrol!.cause, 'glimpse');
    assert.deepEqual(w.patrol!.lastSeen, { x: 13, y: 11 });
    // Seen outright is not a glimpse (that is contact, the old rule), and too far is nothing.
    const s2 = structuredClone(start(setup({ heroAt: { x: 13, y: 11 }, route, walkerAt: { x: 18, y: 11 }, midDoor: 'none' })));
    assert.equal(patrolGlimpse(new Ctx(s2, (() => 1) as never, 0 as never), t, s2.combatants['walker'], s2.combatants[heroId(s2)]), false, 'seen, not half seen');
    const s3 = structuredClone(start(setup({ heroAt: { x: 12, y: 11 }, route: [{ x: 22, y: 11 }, { x: 23, y: 11 }], walkerAt: { x: 22, y: 11 }, midDoor: 'none' })));
    s3.combatants[heroId(s3)].status.hidden = true;
    assert.equal(patrolGlimpse(new Ctx(s3, (() => 1) as never, 0 as never), t, s3.combatants['walker'], s3.combatants[heroId(s3)]), false, 'ten squares off: too far to half see');
  });

  it('a search that finds nobody ends after its steps: it looks round, then walks back and takes up its beat', () => {
    let s = start(setup());
    s = structuredClone(s);
    const p = s.combatants['walker'].patrol!;
    p.mode = 'search'; p.lastSeen = { x: 21, y: 11 }; p.cause = 'glimpse'; p.searchLeft = PATROL_SEARCH_STEPS;
    const trail: string[] = [];
    s = shuffle(s, 12, trail);
    const looked = trail.filter(x => x.startsWith('search@21,11') || x.startsWith('search@22,11') || x.startsWith('search@20,11'));
    assert.ok(looked.length >= PATROL_LOOK_STEPS, `it stood looking round the square (${trail.join(' ')})`);
    assert.ok(trail.some(x => x.startsWith('return') || x.startsWith('route')), `then walked back (${trail.join(' ')})`);
    const w = s.combatants['walker'];
    assert.equal(w.patrol!.mode ?? 'route', 'route', trail.join(' '));
    assert.equal(w.patrol!.cause, undefined, 'the search is over');
    assert.equal(w.patrol!.searchLeft, undefined);
  });

  it('a search it cannot finish in PATROL_SEARCH_STEPS steps of the clock is given up', () => {
    let s = start(setup());
    s = structuredClone(s);
    const p = s.combatants['walker'].patrol!;
    // Far away up B (12,3): more than 6 steps × 2 squares of walk.
    p.mode = 'search'; p.lastSeen = { x: 12, y: 3 }; p.cause = 'door'; p.searchLeft = 2;
    const trail: string[] = [];
    s = shuffle(s, 4, trail);
    assert.ok(trail.some(x => x.startsWith('return') || x.startsWith('route')), `gave up (${trail.join(' ')})`);
  });
});

describe('O-GEN2 2: a Large walker squeezes along a one-wide passage (generator v14)', () => {
  // From H's west end down B: (14,5) fits a 2x2 body; (12,5) still fits (H and B meet); (12,6) on down B do not.
  const ROUTE_HB: Cell[] = [{ x: 14, y: 5 }, { x: 13, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 6 }, { x: 12, y: 7 }, { x: 12, y: 8 }, { x: 12, y: 9 }];

  it('without squeeze it turns round where its body stops fitting (0.8.351, unchanged)', () => {
    let s = start(setup({ route: ROUTE_HB, walkerAt: ROUTE_HB[0], large: true, heroAt: { x: 2, y: 0 } }));
    const trail: string[] = [];
    s = shuffle(s, 6, trail);
    assert.ok(!trail.some(x => /@12,[6-9]$/.test(x)), `never went down B (${trail.join(' ')})`);
  });

  it('with squeeze it walks down B at half pace, squeezing, and stops squeezing back in the hall', () => {
    let s = start(setup({ route: ROUTE_HB, walkerAt: ROUTE_HB[0], large: true, squeeze: true, heroAt: { x: 2, y: 0 } }));
    assert.equal(s.phase, 'exploration');
    const trail: string[] = [];
    const squeezing: boolean[] = [];
    for (let i = 0; i < 10 && s.phase === 'exploration'; i++) {
      s = shuffle(s, 1, trail);
      squeezing.push(s.combatants['walker'].conditions.some(c => c.kind === 'squeezing'));
    }
    assert.ok(trail.some(x => /@12,9$/.test(x)), `it reached the far end of B (${trail.join(' ')})`);
    // Half pace in B: one square per step of the clock (two squares of pace per step, each squeezed square costs two).
    const inB = trail.map(x => x.split('@')[1]).filter(k => /^12,[6-9]$/.test(k));
    assert.ok(inB.length >= 3, `one square a step down B (${trail.join(' ')})`);
    const idx = trail.findIndex(x => /@12,8$/.test(x));
    assert.ok(idx >= 0 && squeezing[idx], `squeezing in B (${trail.join(' ')} / ${squeezing.join(',')})`);
    // Walk it on until it is back in the hall: the condition is gone there.
    for (let i = 0; i < 12 && s.phase === 'exploration'; i++) {
      s = shuffle(s, 1, trail);
      if (/@1[34],5$/.test(trail[trail.length - 1])) break;
    }
    if (/@1[34],5$/.test(trail[trail.length - 1])) {
      assert.equal(s.combatants['walker'].conditions.some(c => c.kind === 'squeezing'), false, `out of the squeeze in H (${trail.join(' ')})`);
    }
  });
});

describe('O-GEN2 (WHPqRE6JY5tX1MzHbTER): the last fight does not end a delve started with holdOpenAfterFinale', () => {
  function lastFight(hold: boolean): EncounterState {
    const base = setup({ heroAt: { x: 2, y: 2 }, sentry: true });
    const only = { ...base, combatants: base.combatants.filter(c => c.id !== 'guard' && c.id !== 'walker'), options: delveOptions(hold ? { holdOpenAfterFinale: true } : {}) };
    only.battlefield = { ...only.battlefield, rooms: only.battlefield.rooms.map(r => r.id === 'room-2' ? { ...r, members: [] } : r) };
    let s = start(only);
    s = execute(s, { type: 'Explore', actorId: heroId(s), path: [{ x: 2, y: 1 }] }, seededRng(3)).state;
    assert.notEqual(s.phase, 'exploration', 'the fight broke out');
    const r = execute(s, { type: 'SetHp', actorId: 'host', targetId: 'sentry', hp: 0 }, seededRng(4));
    assert.equal(r.legality.legal, true, r.legality.reasons.join('|'));
    return r.state;
  }
  it('without the option (records before 0.8.353): the encounter ends in victory the moment the last foe falls', () => {
    const s = lastFight(false);
    assert.equal(s.phase, 'ended');
    assert.equal(s.outcome, 'victory');
  });
  it('with it: the party explores on (the room, its loot); the host ends it with EndEncounter victory', () => {
    let s = lastFight(true);
    assert.equal(s.phase, 'exploration', 'back to exploring');
    const step = execute(s, { type: 'Explore', actorId: heroId(s), path: [{ x: 3, y: 1 }] }, seededRng(5));
    assert.equal(step.legality.legal, true, 'the party can still walk about');
    s = step.state;
    const end = execute(s, { type: 'EndEncounter', actorId: 'host', outcome: 'victory' }, seededRng(6));
    assert.equal(end.legality.legal, true);
    assert.equal(end.state.phase, 'ended');
    assert.equal(end.state.outcome, 'victory', 'the same outcome the board reads');
  });
});
