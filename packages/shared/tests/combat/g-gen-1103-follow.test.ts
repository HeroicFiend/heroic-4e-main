/**
 * 0.8.348 (lane G-GEN) — the hired companion follows its hero while exploring, ONE STEP BEHIND (w4XWsCKOQ0cOTgyROBEm,
 * the companion stayed at the entrance and caught up when the fight began).
 *
 * Already true since S10 D2 / 0.8.291 / 0.8.323: after a seat's Explore the host drags every brain-controlled party
 * member that holds its own turn — the owned, hired companion included — toward its hero, around known traps. New
 * here: given the hero's trail (the Explore path), the follower makes for the square the hero passed through last,
 * then the one before it for a second follower, so it walks the hero's own road a step behind.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Cell, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { buildSyntheticDelve } from '../../src/proving/sim.ts';
import { brainFollowerIds, followerExploreCommand, partyHeroes } from '../../src/proving/hostLoop.js';
import { companionSetup } from '../../src/proving/companions.js';

function seated(seed = 7): { state: EncounterState; heroId: string } {
  const delve = buildSyntheticDelve({ seed, level: 2, partySize: 1, tier: 'adventurer', party: (pos) => heroParty(2, ['striker'], pos, { idPrefix: 'hero' }) });
  const heroId = delve.setup.combatants.find(c => c.kind === 'pc')!.id;
  // The hired companion as a delve seats it: OWNED by the hero's seat, its own turn, brain-driven.
  const comp = companionSetup('shield-sister', 2, { id: 'comp-1', pos: { x: 1, y: 8, elev: 0 }, ownerId: heroId })!;
  let state = createEncounter({ ...delve.setup, combatants: [...delve.setup.combatants, comp] });
  state = execute(state, { type: 'StartEncounter', actorId: 'host' }, seededRng(3)).state;
  state.combatants[heroId].controller = 'host';
  return { state, heroId };
}
const key = (c: Cell): string => `${c.x},${c.y}`;
const apart = (s: EncounterState, a: string, b: string): number =>
  Math.max(Math.abs(s.combatants[a].pos.x - s.combatants[b].pos.x), Math.abs(s.combatants[a].pos.y - s.combatants[b].pos.y));

describe('the hired companion on the exploration clock', () => {
  it('an OWNED companion that acts on its own turn is one of the followers', () => {
    const { state, heroId } = seated();
    assert.equal(state.phase, 'exploration');
    assert.equal(state.combatants['comp-1'].ownerId, heroId);
    assert.deepEqual(brainFollowerIds(state, heroId), ['comp-1']);
  });

  it('with the hero\'s trail it lands on the square the hero passed through last — one step behind', () => {
    let { state, heroId } = seated();
    const rng = seededRng(5);
    const hero = state.combatants[heroId];
    const path = [1, 2, 3, 4].map(dx => ({ x: hero.pos.x + dx, y: hero.pos.y }));
    state = execute(state, { type: 'Explore', actorId: heroId, path }, rng).state;
    const f = followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path });
    assert.ok(f, 'the companion gets a follow command');
    const res = execute(state, f!.command, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    state = res.state;
    assert.equal(key(state.combatants['comp-1'].pos), key(path[path.length - 2]), 'on the hero\'s road, one square back');
    assert.equal(apart(state, 'comp-1', heroId), 1);
    assert.equal(followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path }), null, 'beside its hero: it stays');
  });

  it('a walk of several moves keeps it a step behind each time (no catching up at the first fight)', () => {
    let { state, heroId } = seated(9);
    const rng = seededRng(6);
    let legs = 0;
    const legsPlan: Array<[number, number]> = [[1, 0], [0, 1], [1, 0]];   // east, south, east — inside the entrance hall
    for (let leg = 0; leg < 3; leg++) {
      const hero = state.combatants[heroId];
      const [dx, dy] = legsPlan[leg];
      const path = [1, 2].map(n => ({ x: hero.pos.x + dx * n, y: hero.pos.y + dy * n }));
      const res0 = execute(state, { type: 'Explore', actorId: heroId, path }, rng);
      if (!res0.legality.legal) break;   // the corridor ends at a closed door: the seat opens it, not the follower
      state = res0.state;
      const f = followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path });
      if (f) state = execute(state, f.command, rng).state;
      assert.ok(apart(state, 'comp-1', heroId) <= 1, `leg ${leg}: the companion is right behind (${apart(state, 'comp-1', heroId)} apart)`);
      legs++;
    }
    assert.equal(legs, 3, `walked ${legs} legs`);
  });

  it('it never aims for a known trap square on the hero\'s road; it stands beside the hero instead', () => {
    let { state, heroId } = seated();
    const rng = seededRng(5);
    const hero = state.combatants[heroId];
    const path = [1, 2, 3, 4].map(dx => ({ x: hero.pos.x + dx, y: hero.pos.y }));
    state = execute(state, { type: 'Explore', actorId: heroId, path }, rng).state;
    // A spotted plate on the square the hero just came through.
    const plate = path[path.length - 2];
    state.objects['trap-x'] = { id: 'trap-x', kind: 'trap', label: 'Plate', cells: [plate], hidden: false, destroyed: false, trap: { armed: true, trigger: 'enter', power: { id: 'p', name: 'Plate' } } } as never;
    const f = followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path });
    assert.ok(f);
    const end = (f!.command as { path: Cell[] }).path.at(-1)!;
    assert.notEqual(key(end), key(plate), 'not onto the plate');
    assert.ok((f!.command as { path: Cell[] }).path.every(c => key(c) !== key(plate)), 'and not across it');
  });

  it('without a trail the old rule holds: anywhere within two squares of the hero', () => {
    let { state, heroId } = seated();
    const rng = seededRng(5);
    const hero = state.combatants[heroId];
    state = execute(state, { type: 'Explore', actorId: heroId, path: [1, 2, 3, 4].map(dx => ({ x: hero.pos.x + dx, y: hero.pos.y })) }, rng).state;
    const f = followerExploreCommand(state, heroId, 'comp-1');
    assert.ok(f);
    state = execute(state, f!.command, rng).state;
    assert.ok(apart(state, 'comp-1', heroId) <= 2);
    assert.ok(partyHeroes(state).some(h => h.id === 'comp-1'));
  });
});
