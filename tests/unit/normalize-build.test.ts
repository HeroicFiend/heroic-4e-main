import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBuild } from '../../packages/client/src/utils/normalizeBuild.ts';

test('v1 parallel arrays normalize', () => {
  const n = normalizeBuild({
    version: 1,
    level: 2,
    selectedPowerIds: ['p1', 'p2'],
    selectedPowerNames: ['Sly Flourish'],
    selectedFeatIds: ['f1'],
    selectedFeatNames: ['Backstabber'],
    selectedEquipmentNames: ['Dagger', 'Leather Armor'],
    trainedSkills: ['Stealth', 'Thievery'],
    baseAbilities: { Str: 10, Dex: 18 },
  })!;
  assert.equal(n.version, 1);
  assert.deepEqual(n.powers, [
    { id: 'p1', name: 'Sly Flourish', internalId: 'p1' },
    { id: 'p2', name: 'Unknown Power', internalId: 'p2' },
  ]);
  assert.deepEqual(n.feats, [{ id: 'f1', name: 'Backstabber' }]);
  assert.deepEqual(n.equipment, [{ name: 'Dagger' }, { name: 'Leather Armor' }]);
  assert.deepEqual(n.trainedSkills, ['Stealth', 'Thievery']);
  assert.equal(n.baseAbilities?.Dex, 18);
});

test('payload without version is treated as v1', () => {
  const n = normalizeBuild({ selectedPowerIds: ['x'], selectedPowerNames: ['Y'] })!;
  assert.equal(n.version, 1);
  assert.equal(n.powers[0].name, 'Y');
  assert.equal(n.level, 1);
});

test('v3 maps and entity lists normalize', () => {
  const n = normalizeBuild({
    version: 3,
    level: 1,
    selectedPowers: {
      'atwill-1': { id: 'a', internalId: 'ID_A', name: 'Lightning Lure' },
      'daily-1': { id: 'b', internalId: 'ID_B', name: 'Dance of the Sword' },
      'empty-slot': null,
    },
    selectedFeats: [{ id: 'f', internalId: 'ID_F', name: 'Intelligent Blademaster' }],
    selectedEquipment: [
      { id: 'e1', name: 'Longsword', equippedSlot: 'main-hand' },
      { id: 'e2', name: 'Backpack' },
    ],
    trainedSkills: ['Arcana', 'Athletics'],
    baseAbilities: { Str: 13, Int: 16 },
  })!;
  assert.equal(n.version, 3);
  assert.deepEqual(n.powers.map(p => p.name).sort(), ['Dance of the Sword', 'Lightning Lure']);
  assert.equal(n.feats[0].name, 'Intelligent Blademaster');
  // id/weaponGroup ride along for the VTT drawer's hand switcher (0.8.098).
  assert.deepEqual(n.equipment[0], { name: 'Longsword', equippedSlot: 'main-hand', id: 'e1', weaponGroup: undefined });
  assert.equal(n.equipment[1].equippedSlot, undefined);
  assert.equal(n.baseAbilities?.Int, 16);
});

test('garbage in, null or empty out', () => {
  assert.equal(normalizeBuild(null), null);
  assert.equal(normalizeBuild('nope'), null);
  const n = normalizeBuild({ version: 3 })!;
  assert.deepEqual(n.powers, []);
  assert.deepEqual(n.equipment, []);
  assert.deepEqual(n.trainedSkills, []);
});
