/**
 * 0.8.330 (0Ru6bJMHrWT2V6kXvZvi): PHB3 p.135 — "if you have at least two powers in the same category
 * (at-will attack, encounter attack, daily attack, or utility), at least one of those powers must come from each
 * of your hybrid classes." The Powers step refused a same-class pick on Take but still listed it; the verdict in
 * utils/hybridPowerPairing.ts now feeds both the refusal and the picker list.
 *
 * Run: node --import tsx --test tests/unit/hybrid-power-pairing-0830.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hybridPairingVerdict, pairingRefuses } from '../../packages/client/src/utils/hybridPowerPairing.ts';

const PARENTS = ['bard', 'barbarian'];

test('Berith at level 3: the L1 encounter is Barbarian, so the L3 encounter slot lists Bard only', () => {
  const v = hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', undefined], activeIndex: 1 });
  assert.equal(v.blockedHalf, 'barbarian');
  assert.equal(v.requiredHalf, 'bard');
  assert.equal(pairingRefuses(v, 'barbarian'), true);
  assert.equal(pairingRefuses(v, 'Barbarian'), true, 'class names arrive capitalised from the power list');
  assert.equal(pairingRefuses(v, 'bard'), false);
});

test('Berith at level 5: the L1 daily is Barbarian, so the L5 daily slot lists Bard only', () => {
  const v = hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', undefined], activeIndex: 1 });
  assert.equal(pairingRefuses(v, 'barbarian'), true);
  assert.equal(pairingRefuses(v, 'bard'), false);
});

test('changing the L1 pick while the L3 pick is Bard: that slot must be Barbarian now', () => {
  const v = hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', 'bard'], activeIndex: 0 });
  assert.equal(pairingRefuses(v, 'bard'), true);
  assert.equal(pairingRefuses(v, 'barbarian'), false);
});

test('a single slot never binds (a level-1 hybrid\'s only encounter power — MPqn8OHKuN83OkxZoGz9)', () => {
  const v = hybridPairingVerdict({ parents: PARENTS, slots: [undefined], activeIndex: 0 });
  assert.equal(v.blockedHalf, null);
  assert.equal(pairingRefuses(v, 'barbarian'), false);
});

test('nothing binds while another slot of the category is still empty (it can bring the other class)', () => {
  const v = hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', undefined, undefined], activeIndex: 1 });
  assert.equal(v.blockedHalf, null);
  assert.equal(pairingRefuses(v, 'barbarian'), false);
});

test('both classes already present: any pick is fine', () => {
  const v = hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', 'bard', undefined], activeIndex: 2 });
  assert.equal(v.blockedHalf, null);
});

test('a granted power of the category counts for its class', () => {
  // One slot of the category plus a granted Bard encounter power: a single slot never binds, granted power or not.
  assert.equal(hybridPairingVerdict({ parents: PARENTS, slots: [undefined], activeIndex: 0, granted: ['bard'] }).blockedHalf, null);
  // Two slots, the other Barbarian, and a granted Bard power: Bard is already represented — no restriction.
  assert.equal(hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', undefined], activeIndex: 1, granted: ['bard'] }).blockedHalf, null);
  // Two slots, the other empty-of-class (a skill power) and a granted Barbarian: the slot must be Bard.
  const v = hybridPairingVerdict({ parents: PARENTS, slots: [null, undefined], activeIndex: 1, granted: ['barbarian'] });
  assert.equal(v.requiredHalf, 'bard');
});

test('utilities: skill / racial powers count for neither class', () => {
  // L2 utility is Barbarian, L6 slot open for picking: Bard or a skill power is fine, Barbarian is not.
  const v = hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', undefined], activeIndex: 1 });
  assert.equal(pairingRefuses(v, 'acrobatics'), false, 'a skill power leaves the pair at one class power');
  assert.equal(pairingRefuses(v, null), false);
  assert.equal(pairingRefuses(v, 'barbarian'), true);
  // Two Barbarian utilities already, third slot: a skill power would leave two class powers of one class.
  const three = hybridPairingVerdict({ parents: PARENTS, slots: ['barbarian', 'barbarian', undefined], activeIndex: 2 });
  assert.equal(three.blocksNonHalf, true);
  assert.equal(pairingRefuses(three, 'acrobatics'), true);
  assert.equal(pairingRefuses(three, 'bard'), false);
});

test('not a hybrid (or fewer than two halves): never binds', () => {
  assert.equal(hybridPairingVerdict({ parents: ['wizard'], slots: ['wizard', undefined], activeIndex: 1 }).blockedHalf, null);
});
