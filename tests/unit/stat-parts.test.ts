/**
 * The builder's vitals, as named parts.
 *
 * Max HP, bloodied, surges and surge value showed "no breakdown available"
 * because the store computed HP as one expression, its 'Hit Points' pool is
 * stale against the final Constitution, and the ghost template halves the
 * result afterwards. These helpers are the producer side of the breakdown
 * grammar; the store's `hp` and `surges` are now the SUMS of what they
 * return, so the invariant below is not a hope, it is the definition.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bloodiedCaption, healingSurgeParts, hitPointParts, partType, sumParts,
  surgeValueCaption,
} from '../../packages/client/src/utils/statParts.js';

// A dwarf fighter 1: class base 15, Con 16, 6 per level, Toughness +5.
const FIGHTER_1 = {
  className: 'Fighter', base: 15, perLevel: 6, level: 1, conScore: 16, misc: 0,
  extras: [{ value: 5, type: 'feat', source: 'Toughness' }],
};

test('max HP is exactly the sum of its parts, at 1st and above', () => {
  const first = hitPointParts(FIGHTER_1);
  assert.equal(sumParts(first), 15 + 16 + 0 + 5);
  assert.deepEqual(first.map(p => p.label),
    ['class base', 'Constitution score', '6 per level after 1st × 0', 'Toughness']);

  const twelfth = hitPointParts({ ...FIGHTER_1, level: 12 });
  assert.equal(sumParts(twelfth), 15 + 16 + 6 * 11 + 5, 'the per-level share counts levels after 1st');
  assert.equal(twelfth.find(p => p.label.startsWith('6 per level'))!.value, 66);
});

test('the misc bucket and every pool entry are their own named terms', () => {
  const parts = hitPointParts({
    ...FIGHTER_1, misc: 3,
    extras: [
      { value: 5, type: 'feat', source: 'Toughness' },
      { value: 10, type: 'item', source: 'Amulet of Life' },
    ],
  });
  assert.equal(sumParts(parts), 15 + 16 + 5 + 10 + 3);
  const byLabel = new Map(parts.map(p => [p.label, p]));
  assert.equal(byLabel.get('Toughness')!.type, 'feat');
  assert.equal(byLabel.get('Amulet of Life')!.type, 'item');
  assert.equal(byLabel.get('Amulet of Life')!.source, 'Amulet of Life');
  assert.equal(byLabel.get('other hit point bonuses')!.value, 3);
});

test('the Ghost template is the last term, and the sum is still the real total', () => {
  // Dragon 420 p.32: "Reduce your maximum hit points to your bloodied value."
  const plain = hitPointParts({ ...FIGHTER_1, level: 12 });
  const ghost = hitPointParts({ ...FIGHTER_1, level: 12, ghost: true });
  const before = sumParts(plain);
  assert.equal(sumParts(ghost), Math.floor(before / 2), 'the halving lands on the total, not on each part');
  const last = ghost[ghost.length - 1];
  assert.equal(last.label, 'Ghost template');
  assert.equal(last.type, 'penalty');
  assert.equal(last.value, Math.floor(before / 2) - before, 'and it is a NEGATIVE term, so the list still sums');
});

test('Auspicious Birth names the ability it counts and the background that says so', () => {
  // Dragon 366 / Scales of War: starting HP counts your HIGHEST score.
  const parts = hitPointParts({
    ...FIGHTER_1, conScore: 20,
    highestInsteadOfCon: { ability: 'Str', background: 'Auspicious Birth' },
  });
  const ability = parts.find(p => p.type === 'ability')!;
  assert.equal(ability.label, 'Str score');
  assert.equal(ability.value, 20);
  assert.equal(ability.source, 'Auspicious Birth');
  assert.match(ability.note!, /highest ability score/);
  assert.equal(sumParts(parts), 15 + 20 + 5);
});

test('surges split by the pool when it agrees with the stat, and refuse to when it does not', () => {
  const agreeing = healingSurgeParts({
    className: 'Fighter', surgeBase: 12,
    pool: [
      { value: 9, type: '', source: 'Fighter' },
      { value: 3, type: 'ability', source: 'Constitution' },
    ],
  });
  assert.equal(sumParts(agreeing), 12);
  assert.deepEqual(agreeing.map(p => p.label), ['Fighter', 'Constitution']);

  // A pool that does not add up to the stat is not a decomposition of it.
  const disagreeing = healingSurgeParts({
    className: 'Fighter', surgeBase: 12,
    pool: [{ value: 9, type: '', source: 'Fighter' }],
  });
  assert.equal(sumParts(disagreeing), 12, 'the number is still whole');
  assert.deepEqual(disagreeing.map(p => p.label), ['healing surges'], 'but it is not split on a guess');

  const noPool = healingSurgeParts({ className: 'Fighter', surgeBase: 7, pool: [] });
  assert.equal(sumParts(noPool), 7);
  assert.equal(noPool.length, 1);
});

test('a ghost has two surges, whatever its Constitution, and says so', () => {
  const parts = healingSurgeParts({
    className: 'Fighter', surgeBase: 12, ghost: true,
    pool: [{ value: 12, type: '', source: 'Fighter' }],
  });
  assert.equal(sumParts(parts), 2);
  assert.equal(parts.length, 1);
  assert.match(parts[0].note!, /two healing surges/);
});

test('a producer type word outside the display taxonomy keeps its real spelling', () => {
  assert.deepEqual(partType('feat'), { type: 'feat' });
  assert.deepEqual(partType('Item'), { type: 'item' });
  assert.deepEqual(partType('class feature'), { type: 'classFeature', typeLabel: 'class feature' });
  assert.deepEqual(partType('insight'), { type: 'untyped', typeLabel: 'insight' });
  assert.deepEqual(partType(''), { type: 'untyped' });
  assert.deepEqual(partType(null), { type: 'untyped' });
});

test('the bloodied and surge-value captions say the whole rule', () => {
  assert.equal(bloodiedCaption(29), 'half your maximum hit points (29)');
  assert.equal(surgeValueCaption(29, 0, []), 'a quarter of your maximum hit points (29)');
  assert.equal(
    surgeValueCaption(29, 2, ['Dwarven Durability', 'Dwarven Durability']),
    'a quarter of your maximum hit points (29), +2 from Dwarven Durability',
    'a source named twice is named once',
  );
  assert.equal(surgeValueCaption(29, -1, []), 'a quarter of your maximum hit points (29), -1');
});
