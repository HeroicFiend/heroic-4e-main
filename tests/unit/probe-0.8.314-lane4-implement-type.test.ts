/**
 * Lane-4 adversarial probe for implementTypeFromName
 * (packages/shared/src/rules/attackRiders.ts), beyond what
 * tests/unit/implement-type-from-name.test.ts already pins.
 *
 * Checked against prod (https://heroic4e.com/api/search) before writing
 * these: there is NO mundane weapon or implement row literally named
 * "Staff" — the weapon is "Quarterstaff" (ID_FMP_WEAPON_10), and the
 * mundane implement is "Staff Implement" (ID_FMP_GEAR_13). Bare "Staff" only
 * shows up as a glossary entry and a weapon-GROUP row, neither of which
 * flows through this function. So the brief's worry — "a quarterstaff
 * weapon entry named 'Staff'" — does not exist in the data; the bare-'staff'
 * special case in implementTypeFromName has nothing real to false-positive
 * on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { implementTypeFromName } from '../../packages/shared/src/rules/attackRiders.js';

test('a bare "Staff" name reads as the implement type (no real weapon carries this exact name)', () => {
  assert.equal(implementTypeFromName('Staff'), 'staff');
  // The actual weapon is named "Quarterstaff", never bare "Staff" — confirmed
  // against prod: ID_FMP_WEAPON_10 "Quarterstaff". It must NOT read as an
  // implement type (it isn't one by name — Arcane Implement Mastery grants
  // that capability separately, not through this function).
  assert.equal(implementTypeFromName('Quarterstaff'), null);
});

test('magic items keyed by Magic Item Type, not name, correctly read null here', () => {
  assert.equal(implementTypeFromName('Rod of Reaving +1'), null);
  assert.equal(implementTypeFromName('Orb of Inevitable Continuance'), null);
});

test('a name outside the bucket-grammar vocabulary reads null, never a crash', () => {
  // "Dagger" is a weapon, not one of the bare-implement rows this function
  // knows about — Arcane Implement Mastery (letting a wizard use a simple
  // melee weapon as an implement) is handled elsewhere (the class's implement
  // proficiency grant), not by reading it off the item's own name here.
  assert.equal(implementTypeFromName('Dagger'), null);
  // "Songblade" (bard weapon-as-implement) is likewise a specific weapon
  // whose implement nature comes from implementGroup/implementEquiv data,
  // not its name.
  assert.equal(implementTypeFromName('Songblade'), null);
});

test('empty/whitespace/null/undefined never crash', () => {
  assert.equal(implementTypeFromName(''), null);
  assert.equal(implementTypeFromName('   '), null);
  assert.equal(implementTypeFromName(null), null);
  assert.equal(implementTypeFromName(undefined), null);
});

test('case and internal whitespace are normalised', () => {
  assert.equal(implementTypeFromName('  hoLY   symbol  '), 'holy symbol');
  assert.equal(implementTypeFromName('ROD IMPLEMENT'), 'rod');
});
