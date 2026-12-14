/**
 * 0.8.354 (tracker riuKjlpJEecMynGdq2rK #2): "limited control option for the tag-along NPC. mostly setting
 * its follow distance — I like that it's now set to 0 by default, but nice to be able to set it to 1+ if I anticipate
 * getting swarmed in the door and wanting to use a close burst 1 targeting all creatures."
 *
 * The follower's exploration step (hostLoop.ts `followerExploreCommand`) takes a `gap`: the squares it keeps between
 * itself and its hero. 0 is the 0.8.348 rule (one step behind, on the hero's own road) — unchanged.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/r354-follow-gap.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Cell, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { buildSyntheticDelve } from '../../src/proving/sim.ts';
import { FOLLOW_GAP_MAX, followerExploreCommand, followGapLabel, followGapOf } from '../../src/proving/hostLoop.js';
import { companionSetup } from '../../src/proving/companions.js';

function seated(seed = 7): { state: EncounterState; heroId: string } {
  const delve = buildSyntheticDelve({ seed, level: 2, partySize: 1, tier: 'adventurer', party: (pos) => heroParty(2, ['striker'], pos, { idPrefix: 'hero' }) });
  const heroId = delve.setup.combatants.find(c => c.kind === 'pc')!.id;
  const comp = companionSetup('shield-sister', 2, { id: 'comp-1', pos: { x: 1, y: 8, elev: 0 }, ownerId: heroId })!;
  let state = createEncounter({ ...delve.setup, combatants: [...delve.setup.combatants, comp] });
  state = execute(state, { type: 'StartEncounter', actorId: 'host' }, seededRng(3)).state;
  state.combatants[heroId].controller = 'host';
  return { state, heroId };
}
const key = (c: Cell): string => `${c.x},${c.y}`;
const apart = (s: EncounterState, a: string, b: string): number =>
  Math.max(Math.abs(s.combatants[a].pos.x - s.combatants[b].pos.x), Math.abs(s.combatants[a].pos.y - s.combatants[b].pos.y));

describe('0.8.354 — the setting', () => {
  it('is a whole number of squares from 0 to the cap; anything else is "right behind"', () => {
    assert.equal(FOLLOW_GAP_MAX, 3);
    assert.equal(followGapOf(0), 0);
    assert.equal(followGapOf('2'), 2);
    assert.equal(followGapOf(2.9), 2);
    assert.equal(followGapOf(9), 3);
    assert.equal(followGapOf(-1), 0);
    assert.equal(followGapOf(null), 0);
    assert.equal(followGapOf('x'), 0);
    assert.equal(followGapLabel(0), 'right behind you');
    assert.equal(followGapLabel(1), '1 square back');
    assert.equal(followGapLabel(2), '2 squares back');
  });
});

describe('0.8.354 — the tag-along companion hangs back by the squares it is told to', () => {
  it('gap 0 is unchanged: one step behind, on the hero\'s road', () => {
    let { state, heroId } = seated();
    const rng = seededRng(5);
    const hero = state.combatants[heroId];
    const path = [1, 2, 3, 4].map(dx => ({ x: hero.pos.x + dx, y: hero.pos.y }));
    state = execute(state, { type: 'Explore', actorId: heroId, path }, rng).state;
    const f = followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path, gap: 0 });
    state = execute(state, f!.command, rng).state;
    assert.equal(key(state.combatants['comp-1'].pos), key(path[path.length - 2]));
    assert.equal(apart(state, 'comp-1', heroId), 1);
  });

  for (const gap of [1, 2]) {
    it(`gap ${gap}: it stops ${gap} square${gap === 1 ? '' : 's'} farther back on the same road, and holds there`, () => {
      let { state, heroId } = seated();
      const rng = seededRng(5);
      const hero = state.combatants[heroId];
      // (The entrance hall is four squares long east of the hero: the same walk the 0.8.348 test makes.)
      const path = [1, 2, 3, 4].map(dx => ({ x: hero.pos.x + dx, y: hero.pos.y }));
      const walked = execute(state, { type: 'Explore', actorId: heroId, path }, rng);
      assert.equal(walked.legality.legal, true, walked.legality.reasons.join('|'));
      state = walked.state;
      const f = followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path, gap });
      assert.ok(f, 'it follows');
      assert.match(f!.rationale, new RegExp(`${gap} square${gap === 1 ? '' : 's'} back`));
      // One leg is at most its speed; the host gives it a leg per step of the clock until it is in place.
      for (let leg = 0; leg < 5; leg++) {
        const next = followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path, gap });
        if (!next) break;
        const res = execute(state, next.command, rng);
        assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
        state = res.state;
      }
      assert.equal(key(state.combatants['comp-1'].pos), key(path[path.length - 2 - gap]), 'the square the hero stood on that many steps earlier');
      assert.equal(apart(state, 'comp-1', heroId), 1 + gap, `${gap} empty square${gap === 1 ? '' : 's'} between them`);
      assert.equal(followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: path, gap }), null, 'in place: it stays');
      // The hero steps back one square toward it: it is now nearer than told, and it does not close in further.
      const here = state.combatants[heroId].pos;
      const back = [{ x: here.x - 1, y: here.y }];
      const r2 = execute(state, { type: 'Explore', actorId: heroId, path: back }, rng);
      assert.equal(r2.legality.legal, true, r2.legality.reasons.join('|'));
      state = r2.state;
      assert.equal(followerExploreCommand(state, heroId, 'comp-1', undefined, { trail: back, gap }), null, 'the hero came nearer: it holds its square');
    });
  }

  it('with no trail (after a fight) it comes no nearer than the gap', () => {
    let { state, heroId } = seated();
    const rng = seededRng(5);
    const hero = state.combatants[heroId];
    const path = [1, 2, 3, 4].map(dx => ({ x: hero.pos.x + dx, y: hero.pos.y }));
    const walked = execute(state, { type: 'Explore', actorId: heroId, path }, rng);
    assert.equal(walked.legality.legal, true, walked.legality.reasons.join('|'));
    state = walked.state;
    for (let leg = 0; leg < 4; leg++) {
      const f = followerExploreCommand(state, heroId, 'comp-1', undefined, { gap: 2 });
      if (!f) break;
      const res = execute(state, f.command, rng);
      assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
      state = res.state;
    }
    const d = apart(state, 'comp-1', heroId);
    assert.ok(d >= 3 && d <= 4, `it settles 3 or 4 squares off (2 between), got ${d}`);
  });
});
