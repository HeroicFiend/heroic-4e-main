/**
 * 0.8.362 (lane E2) — (YWpUcIhKlGQwMlQpjaIy, "Delve w/ party size 5"): the check behind the answer. One player may
 * seat five of their own heroes in a practice delve since 0.8.354 (`MAX_HEROES_PER_PLAYER`); this pins what a party of five
 * needs from the generator: an entrance with a square for each hero, and fights budgeted for five rather than four.
 *
 * Run: node --import tsx --test tests/unit/e2-1129-party-of-five.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDelve, DELVE_GEN_VERSION } from '../../packages/client/src/proving/delve.ts';
import { encounterBudget, roomShape } from '../../packages/shared/src/proving/budget.ts';

const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
const build = (seed: number, partySize: number, tier: 'adventurer' | 'veteran' = 'veteran') => buildDelve({
  seed, level: 5, partySize, tier, hostUid: 'unit', name: `five-${seed}`, fetchers: stubFetchers, genVersion: DELVE_GEN_VERSION,
});

test('every generated delve has at least five distinct entrance squares (no two heroes of five share one)', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const d = await build(seed, 5);
    const keys = new Set(d.spawnCells.map(c => `${c.x},${c.y}`));
    assert.ok(keys.size >= 5, `seed ${seed}: ${keys.size} spawn squares`);
  }
});

test('the fights are budgeted for five: more XP than for four, and the per-room body caps grow with the party', () => {
  for (const level of [1, 5, 11, 21, 30]) {
    const four = encounterBudget(4, level), five = encounterBudget(5, level);
    for (const k of Object.keys(four) as Array<keyof typeof four>) assert.ok(five[k] > four[k], `level ${level} ${k}: ${five[k]} > ${four[k]}`);
    for (const room of [1, 2, 3] as const) {
      const s4 = roomShape({ level, partySize: 4, tier: 'veteran', room }), s5 = roomShape({ level, partySize: 5, tier: 'veteran', room });
      assert.ok(s5.budget > s4.budget, `level ${level} room ${room}: budget ${s5.budget} > ${s4.budget}`);
    }
  }
});
