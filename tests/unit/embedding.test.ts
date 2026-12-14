/**
 * Embedded weapon components (Eberron Player's Guide) — legality authority
 * in shared/rules/embedding, consumed by the builder and importers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEmbedWeapon, embeddedSlotCount, embeddedSlotIds, isShuriken, SHURIKEN_MAX_PER_SLOT } from '../../packages/shared/src/rules/embedding.js';

test('embed legality: off-hand/light-thrown one-handers yes, two-handers never', () => {
  assert.equal(canEmbedWeapon({ name: 'Dagger', weaponGroup: 'Light Blade', handsRequired: 'One-Handed', weaponProperties: 'Light Thrown, Off-Hand' }).ok, true);
  assert.equal(canEmbedWeapon({ name: 'Shuriken', weaponGroup: 'Light Blade', handsRequired: 'One-Handed', weaponProperties: 'Light Thrown' }).ok, true);
  const two = canEmbedWeapon({ name: 'Greatsword', weaponGroup: 'Heavy Blade', handsRequired: 'Two-Handed', weaponProperties: '' });
  assert.equal(two.ok, false);
  assert.match(two.reason ?? '', /two-handed/i);
  const plain = canEmbedWeapon({ name: 'Longsword', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed', weaponProperties: 'Versatile' });
  assert.equal(plain.ok, false);
  assert.match(plain.reason ?? '', /off-hand or light thrown/i);
  assert.equal(canEmbedWeapon({ name: 'Cloth Armor' }).ok, false);
});

test('slot count: stat override beats the component grant; grant gives two arms', () => {
  const stats = (v: Record<string, number>) => ({ get: (k: string) => v[k] });
  const grants = (ids: string[]) => ({ has: (id: string) => ids.includes(id) });
  assert.equal(embeddedSlotCount(stats({}), grants([])), 0);
  assert.equal(embeddedSlotCount(stats({}), grants(['ID_INTERNAL_INTERNAL_CAN_USE_COMPONENTS'])), 2);
  assert.equal(embeddedSlotCount(stats({ 'Embedded Weapon Slots': 3 }), grants([])), 3);
  assert.deepEqual(embeddedSlotIds(2), ['embedded1', 'embedded2']);
  assert.equal(isShuriken('Shuriken +3'), true);
  assert.equal(SHURIKEN_MAX_PER_SLOT, 5);
});
