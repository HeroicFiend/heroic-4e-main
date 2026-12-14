/**
 * 0.8.353 (lane O-GEN2; OWED-0.8.351-after "a locked door still stops the companion (never picks a lock)") — the hired
 * companion at a LOCKED door it stands at tries to pick it (Thievery vs the lock's DC, the engine's PickLock — free out
 * of a fight, so a failed try is tried again on the next step of the clock); a lock beyond its Thievery (bonus + 20 short
 * of the DC) or a warded door it waits at for a hero.
 *
 * Map 14 × 6 (the O-GEN follow map): room A x0–5, room B x7–13, joined by a one-square passage (6,2) with a door across
 * its west end (5,2)|(6,2). The hero stands in B; the companion in A.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Battlefield, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { delveOptions } from '../../src/proving/mapToEncounter.js';
import { followerCanPick, followerExploreCommand } from '../../src/proving/hostLoop.js';
import { companionSetup } from '../../src/proving/companions.js';
import { skillBonus } from '../../src/combat/engine/effects.js';

const W = 14, H = 6;
function start(lockDc: number, warded = false): { s: EncounterState; heroId: string } {
  const a: string[] = [], b: string[] = [], blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x <= 5) a.push(`${x},${y}`);
    else if (x >= 7) b.push(`${x},${y}`);
    else if (!(x === 6 && y === 2)) blocked.push(`${x},${y}`);
  }
  const bf = {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [],
    doors: [{ id: 'door-ab', cells: [], edge: { a: { x: 5, y: 2 }, b: { x: 6, y: 2 } }, state: 'locked', lockDc, ...(warded ? { warded: { untilCleared: ['room-x'] } } : {}), rooms: ['room-a', 'room-b'] }],
    rooms: [{ id: 'room-a', cells: a, status: 'cleared', members: [] }, { id: 'room-b', cells: b, status: 'cleared', members: [] }],
  } as unknown as Battlefield;
  const party = heroParty(2, ['striker'], [{ x: 9, y: 2, elev: 0 }], { idPrefix: 'hero' });
  const heroId = party[0].id;
  party[0].controller = 'host';
  const comp = companionSetup('shield-sister', 2, { id: 'comp-1', pos: { x: 5, y: 2, elev: 0 }, ownerId: heroId })!;
  let s = createEncounter({ seed: 3, battlefield: bf, combatants: [...party, comp], objects: [], options: { ...delveOptions(), exploration: true } });
  s = execute(s, { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
  return { s, heroId };
}
/** The host's follower loop (useDelveRun `followSeatExplore`): up to three commands, re-planned after a door or a lock. */
const picked: Array<{ byId: string; success: boolean }> = [];
function follow(s: EncounterState, heroId: string, seed: number): { s: EncounterState; kinds: string[] } {
  const kinds: string[] = [];
  for (let leg = 0; leg < 3; leg++) {
    const f = followerExploreCommand(s, heroId, 'comp-1');
    if (!f) break;
    const res = execute(s, f.command, seededRng(seed + leg));
    assert.equal(res.legality.legal, true, `${f.command.type}: ${res.legality.reasons.join('|')}`);
    s = res.state;
    for (const ev of res.events) { const e = ((ev as { body?: unknown }).body ?? ev) as { type: string; byId?: string; success?: boolean }; if (e.type === 'LockPicked') picked.push({ byId: e.byId!, success: !!e.success }); }
    kinds.push(f.command.type);
    if (f.command.type !== 'OpenDoor' && f.command.type !== 'PickLock') break;
  }
  return { s, kinds };
}

describe('O-GEN2 5: the companion at a locked door', () => {
  it('a lock it can pick: it tries (Thievery vs the DC), and once it is open it walks through after its hero', () => {
    let { s, heroId } = start(12);
    const bonus = skillBonus(s.combatants['comp-1'], 'Thievery');
    assert.ok(followerCanPick(s.combatants['comp-1'], s.battlefield.doors[0]), `bonus ${bonus} can reach DC 12`);
    const kinds: string[] = [];
    let picks = 0;
    for (let step = 0; step < 8 && s.battlefield.doors[0].state === 'locked'; step++) {
      const r = follow(s, heroId, 10 + step * 3);
      s = r.s; kinds.push(...r.kinds);
      picks += r.kinds.filter(k => k === 'PickLock').length;
    }
    assert.ok(picks >= 1, `it tried the lock (${kinds.join(',')})`);
    assert.equal(s.battlefield.doors[0].state, 'open', `the lock gave in the end (${kinds.join(',')})`);
    assert.ok(s.combatants['comp-1'].pos.x >= 6 || follow(s, heroId, 99).s.combatants['comp-1'].pos.x >= 6, 'and it went through');
    assert.equal(picked.length, picks, 'the engine rolled each try (LockPicked)');
    assert.ok(picked.every(e => e.byId === 'comp-1') && picked[picked.length - 1].success);
  });

  it('a lock beyond its Thievery, or a warded door: it waits for a hero', () => {
    for (const [dc, warded] of [[99, false], [12, true]] as const) {
      const { s, heroId } = start(dc, warded);
      const r = follow(s, heroId, 7);
      assert.deepEqual(r.kinds, [], `DC ${dc}${warded ? ' warded' : ''}: nothing it can do`);
      assert.equal(r.s.battlefield.doors[0].state, 'locked');
    }
  });
});
