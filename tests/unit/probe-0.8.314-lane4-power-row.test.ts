/**
 * Lane-4 adversarial probe for powerRowModel
 * (packages/client/src/utils/powerRow.ts), beyond what
 * tests/unit/power-row.test.ts already pins (that file covers "no Hit falls
 * to Effect, then Trigger, then the blurb"). Adds a homebrew power with
 * NOTHING but a name (no fields object at all, no shortDescription), and an
 * item-power-shaped input (no Hit/Effect/Trigger, only flavor-ish fields).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerRowModel, showsCard } from '../../packages/client/src/utils/powerRow.js';

test('a homebrew power with absolutely nothing but a name never crashes', () => {
  const row = powerRowModel({ name: 'Mystery Power' });
  assert.equal(row.name, 'Mystery Power');
  assert.equal(row.level, '');
  assert.equal(row.usage, '');
  assert.equal(row.action, '');
  assert.equal(row.keywords, '');
  assert.equal(row.range, '');
  assert.equal(row.line, '');
  assert.equal(row.lineLabel, '');
});

test('level 0 is falsy but not nullish — must still print "Lvl 0", not blank', () => {
  // power.level != null is the guard used, not a truthiness check — this
  // pins that a homebrew power leveled at 0 is not silently treated as
  // "no level" the way `if (power.level)` would have.
  const row = powerRowModel({ name: 'Cantrip', level: 0 });
  assert.equal(row.level, 'Lvl 0');
});

test('an item power (Daily/consumable, no Hit/Effect/Trigger fields) falls back to the blurb without crashing', () => {
  const row = powerRowModel({
    name: 'Potion of Healing',
    powerUsage: 'Consumable',
    fields: { 'Power Usage': 'Consumable', Property: 'Drink this potion as a minor action.' },
    shortDescription: 'You regain hit points as if you had spent a healing surge.',
  });
  assert.equal(row.lineLabel, '', 'no Hit/Effect/Trigger key exists on an item power');
  assert.equal(row.line, 'You regain hit points as if you had spent a healing surge.');
  assert.equal(row.usage, 'Consumable');
});

test('showsCard never crashes on a bare-minimum power object', () => {
  assert.equal(showsCard({} as never, 'cards', true), true);
  assert.equal(showsCard({} as never, 'compact', false), false);
  assert.equal(showsCard({} as never, 'compact', true), false, 'no usage/type info at all reads as not-utility');
});
