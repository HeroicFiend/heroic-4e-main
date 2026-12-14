/**
 * GAP hunt — four-hero epic delve stress run (pass69).
 *
 * GAP-3: a delve is NOT reproducible from its seed. `buildDelve` populates its
 * rooms through the quick-monster fallback, and `generateQuickMonster`
 * (packages/client/src/engine/monsterHelpers.ts:64) stamps every statblock and
 * every generated power with `crypto.randomUUID()`. Two `buildDelve` calls
 * with the same seed therefore return tokens that agree on id, name, position,
 * hit points and initiative but disagree on `monsterData`, and the same four
 * sheets then play a DIFFERENT delve: in pass69, 5 of 5 seeds replayed with a
 * different command log and a different rng log; two of them even ended on a
 * different number of rooms cleared.
 *
 * The engine itself is clean either way: the same EncounterSetup object
 * replayed through the sim gave an identical digest on 5 of 5 seeds, and
 * `replayEvents` reproduced the final state bit-for-bit on 5 of 5 seeds
 * (0 rejected commands).
 *
 * Observed 2026-09-11 (rules-compiler/pass69-epic-delve.md, per-seed table):
 *   determinism.sameSetup  = true  on 5/5 seeds
 *   determinism.rebuilt    = false on 5/5 seeds
 *   the first differing byte of `token.monsterData` is the statblock's own id:
 *     A {"id":"4eb9b813-abc9-4562-9ea3-1a6e787f2b34","name":"Guard (Level 29)",…
 *     B {"id":"e962e353-660d-4e46-843a-926f5839e140","name":"Guard (Level 29)",…
 *
 * This matters beyond the harness: the Proving Grounds gauntlet regenerates
 * the delve plan from the seed at submit, and a run that cannot be rebuilt
 * from its seed cannot be checked against the board the party actually played.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { generateQuickMonster } from '../../../client/src/engine/monsterHelpers.js';
import { generateDungeon } from '../../../client/src/engine/dungeonGen.js';
import { composeDungeon, populateDungeon, type ForgeOptions } from '../../../client/src/engine/dungeonComposer.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stripIds(monster: unknown): unknown {
  const clone = JSON.parse(JSON.stringify(monster)) as Record<string, any>;
  delete clone.id;
  for (const p of clone.powers ?? []) delete p.id;
  for (const t of clone.traits ?? []) delete t.id;
  delete clone.createdAt; delete clone.updatedAt;
  return clone;
}

describe('GAP-3 — a seeded delve does not rebuild to the same delve', () => {
  it('positive control: everything but the ids is identical between two builds', () => {
    const a = generateQuickMonster(29, 'soldier', 'standard');
    const b = generateQuickMonster(29, 'soldier', 'standard');
    assert.deepEqual(stripIds(a), stripIds(b),
      'the quick-monster generator is deterministic once the ids are removed');
    assert.match(a.id, UUID, 'the statblock id is a random uuid');
  });

  it('positive control: with no stamper the ids are still fresh uuids', () => {
    const a = generateQuickMonster(29, 'soldier', 'standard');
    const b = generateQuickMonster(29, 'soldier', 'standard');
    assert.ok(a.powers.length > 0, 'the kit has powers');
    assert.deepEqual(a.powers.map(p => p.name), b.powers.map(p => p.name), 'same powers, same order');
    assert.notDeepEqual(a.powers.map(p => p.id), b.powers.map(p => p.id),
      'an unseeded caller (the monster builder) still gets a fresh uuid per power');
  });

  // GAP-3 (attempted fix): generateQuickMonster stamped crypto.randomUUID() on
  // the statblock, every generated power and the solo trait, and Date.now() on
  // both timestamps — so buildDelve could not rebuild the same delve from the
  // same seed. A caller that owns a seed now passes its own stamper.
  it('the same quick monster built twice from one stamper is identical', () => {
    const stamper = () => { let n = 0; return { makeId: () => `q-7-${(n++).toString(36)}`, now: 0 }; };
    const a = generateQuickMonster(29, 'soldier', 'standard', '', stamper());
    const b = generateQuickMonster(29, 'soldier', 'standard', '', stamper());
    assert.equal(a.id, b.id, `expected a seeded id; observed ${a.id} vs ${b.id}`);
    assert.deepEqual(a.powers.map(p => p.id), b.powers.map(p => p.id), 'the power ids come from the stamper too');
    assert.equal(JSON.stringify(a), JSON.stringify(b), 'the whole statblock serialises identically');
  });

  it('a solo\u2019s trait id comes from the stamper as well', () => {
    const stamper = () => { let n = 0; return { makeId: () => `q-7-${(n++).toString(36)}`, now: 0 }; };
    const a = generateQuickMonster(30, 'brute', 'solo', '', stamper());
    const b = generateQuickMonster(30, 'brute', 'solo', '', stamper());
    assert.ok(a.traits.length > 0, 'a solo carries Action Recovery');
    assert.deepEqual(a.traits.map(t => t.id), b.traits.map(t => t.id));
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  });

  it('one seed rebuilds one board: every token\u2019s monsterData is byte-identical', async () => {
    const OPTS: ForgeOptions = { themeId: 'crypt', furnish: 'full', partyLevel: 29, partySize: 4, difficulty: 'standard' };
    // Offline fetchers force the quick-monster fallback — the path the delve
    // took on all five pass69 seeds.
    const OFFLINE = { randomMonster: async () => null, randomItem: async () => null };
    for (const seed of [0, 7, 41]) {
      const build = async () => {
        const plan = generateDungeon({ seed, size: 'medium', style: 'built' });
        return (await populateDungeon(composeDungeon(plan, OPTS), OPTS, OFFLINE)).tokens;
      };
      const a = await build();
      const b = await build();
      assert.ok(a.length > 0, `seed ${seed}: the board has tokens`);
      assert.deepEqual(a.map(t => t.id), b.map(t => t.id), `seed ${seed}: token ids`);
      const dataA = a.map(t => t.monsterData ?? '');
      const dataB = b.map(t => t.monsterData ?? '');
      const firstDiff = dataA.findIndex((x, i) => x !== dataB[i]);
      assert.equal(firstDiff, -1,
        `seed ${seed}: token ${firstDiff} rebuilt differently\n  A ${String(dataA[firstDiff]).slice(0, 120)}\n  B ${String(dataB[firstDiff]).slice(0, 120)}`);
    }
  });
});
