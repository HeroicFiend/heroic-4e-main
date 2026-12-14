/**
 * 0.8.351 (lane O-GEN; w4XWsCKOQ0cOTgyROBEm) — the hired companion OPENS a closed door to follow its hero, and follows a
 * hero a power moved (the host calls the same follower step on Teleported / ForcedMoved while exploring; that wiring is
 * pinned by source in the last test below).
 *
 * Map 14 × 6: room A x0–5, room B x7–13, joined by a one-square passage (6,2) with a door across its west end
 * (5,2)|(6,2). The hero stands in B; the companion in A.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Battlefield, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { delveOptions } from '../../src/proving/mapToEncounter.js';
import { followerExploreCommand } from '../../src/proving/hostLoop.js';
import { companionSetup } from '../../src/proving/companions.js';

const W = 14, H = 6;
function start(door: 'closed' | 'locked' | 'open', heroAt = { x: 9, y: 2 }): { s: EncounterState; heroId: string } {
  const a: string[] = [], b: string[] = [], blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x <= 5) a.push(`${x},${y}`);
    else if (x >= 7) b.push(`${x},${y}`);
    else if (!(x === 6 && y === 2)) blocked.push(`${x},${y}`);
  }
  const bf = {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [],
    doors: [{ id: 'door-ab', cells: [], edge: { a: { x: 5, y: 2 }, b: { x: 6, y: 2 } }, state: door, rooms: ['room-a', 'room-b'] }],
    rooms: [{ id: 'room-a', cells: a, status: 'cleared', members: [] }, { id: 'room-b', cells: b, status: 'cleared', members: [] }],
  } as unknown as Battlefield;
  const party = heroParty(2, ['striker'], [{ x: heroAt.x, y: heroAt.y, elev: 0 }], { idPrefix: 'hero' });
  const heroId = party[0].id;
  party[0].controller = 'host';
  const comp = companionSetup('shield-sister', 2, { id: 'comp-1', pos: { x: 2, y: 2, elev: 0 }, ownerId: heroId })!;
  let s = createEncounter({ seed: 3, battlefield: bf, combatants: [...party, comp], objects: [], options: { ...delveOptions(), exploration: true } });
  s = execute(s, { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
  return { s, heroId };
}
/** What the host's follower loop does (useDelveRun `followSeatExplore`): up to three commands, re-planned after a door. */
function follow(s: EncounterState, heroId: string): { s: EncounterState; kinds: string[] } {
  const kinds: string[] = [];
  for (let leg = 0; leg < 3; leg++) {
    const f = followerExploreCommand(s, heroId, 'comp-1');
    if (!f) break;
    const res = execute(s, f.command, seededRng(4));
    assert.equal(res.legality.legal, true, `${f.command.type}: ${res.legality.reasons.join('|')}`);
    s = res.state;
    kinds.push(f.command.type);
    if (f.command.type !== 'OpenDoor') break;
  }
  return { s, kinds };
}
const apart = (s: EncounterState, a: string, b: string): number =>
  Math.max(Math.abs(s.combatants[a].pos.x - s.combatants[b].pos.x), Math.abs(s.combatants[a].pos.y - s.combatants[b].pos.y));

describe('the companion and closed doors', () => {
  it('walks up to a closed door, opens it, and walks through after its hero', () => {
    let { s, heroId } = start('closed');
    assert.equal(s.phase, 'exploration');
    // First step of the clock: up to the door (it does not open a door it is not at).
    let r = follow(s, heroId);
    s = r.s;
    assert.deepEqual(r.kinds, ['Explore']);
    assert.equal(`${s.combatants['comp-1'].pos.x},${s.combatants['comp-1'].pos.y}`, '5,2', 'at the door');
    // Next: it opens the door and goes through on the same step.
    r = follow(s, heroId);
    s = r.s;
    assert.deepEqual(r.kinds, ['OpenDoor', 'Explore']);
    assert.equal(s.battlefield.doors[0].state, 'open');
    assert.ok(s.combatants['comp-1'].pos.x >= 6, `through the door (${s.combatants['comp-1'].pos.x})`);
    r = follow(s, heroId);
    assert.ok(apart(r.s, 'comp-1', heroId) <= 2, 'and up to its hero');
  });

  it('a LOCKED door still stops it, short of the door', () => {
    let { s, heroId } = start('locked');
    // 0.8.353 (O-GEN2): a lock it CAN pick it now tries (o-gen2-1106-follow); this one is beyond its Thievery.
    s = structuredClone(s);
    s.battlefield.doors[0].lockDc = 99;
    s = follow(s, heroId).s;
    const r = follow(s, heroId);
    assert.deepEqual(r.kinds, [], 'nothing more it can do');
    assert.equal(r.s.battlefield.doors[0].state, 'locked');
    assert.ok(r.s.combatants['comp-1'].pos.x <= 5);
  });
});

describe('the companion follows a hero a power moved', () => {
  it('a hero teleported across the room is followed by the shortest way (no trail)', () => {
    let { s, heroId } = start('open', { x: 4, y: 2 });
    // The hero arrives far off by a power (the engine's Teleported moves it; here the result is set straight).
    s = structuredClone(s);
    s.combatants[heroId].pos = { x: 12, y: 4, elev: 0 };
    const r = follow(s, heroId);
    assert.deepEqual(r.kinds, ['Explore']);
    assert.ok(r.s.combatants['comp-1'].pos.x > 2, 'it set off after the hero');
  });

  it('the host runs the follower step on Teleported and ForcedMoved while exploring', () => {
    const src = readFileSync(new URL('../../../client/src/composables/useDelveRun.ts', import.meta.url), 'utf8');
    assert.match(src, /case 'Teleported':\s+if \(state\.phase === 'exploration'\) await followSeatExplore\(b\.combatantId\);/);
    assert.match(src, /case 'ForcedMoved':\s+if \(state\.phase === 'exploration'\) await followSeatExplore\(b\.targetId\);/);
    // 0.8.353 (O-GEN2): a picked lock too.
    assert.match(src, /if \(f\.command\.type !== 'OpenDoor'( && f\.command\.type !== 'PickLock')?\) break;/, 'a door opened, the follower is planned again');
  });
});
