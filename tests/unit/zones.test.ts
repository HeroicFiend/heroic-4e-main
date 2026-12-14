/**
 * Zones & auras phase-1 rules helpers — footprints, expiry prompts,
 * occupancy, power-text hints. These target the VTT's map-zone shape
 * (cells as "x,y" strings + turn-aware extension fields).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  burstCells, auraCells, zoneExpiryPrompts, zonesAtToken, zoneHintFromText,
  cellKey, type ZoneLifecycle,
} from '../../packages/shared/src/rules/zones.js';

const zone = (over: Partial<ZoneLifecycle> = {}): ZoneLifecycle => ({
  id: 'z1', label: 'Flaming Sphere',
  cells: burstCells({ x: 5, y: 5 }, 1),
  durationType: 'sustain', ownerCombatantId: 'own1', roundPlaced: 1,
  ...over,
});

test('burst footprint: radius 0/1/2 → 1/9/25 cells', () => {
  assert.equal(burstCells({ x: 0, y: 0 }, 0).length, 1);
  assert.equal(burstCells({ x: 0, y: 0 }, 1).length, 9);
  assert.equal(burstCells({ x: 0, y: 0 }, 2).length, 25);
});

test('aura footprint surrounds the whole token (size 2, radius 1 → 4×4)', () => {
  const cells = auraCells({ x: 10, y: 10 }, 2, 1);
  assert.equal(cells.length, 16);
  assert.ok(cells.includes(cellKey(9, 9)));
  assert.ok(cells.includes(cellKey(12, 12)));
  assert.ok(!cells.includes(cellKey(13, 10)));
});

test('endOfOwnerNext: ending prompt on round+1, overdue after, owner-only', () => {
  const z = zone({ durationType: 'endOfOwnerNext', roundPlaced: 2 });
  assert.equal(zoneExpiryPrompts([z], 'own1', 2).length, 0);
  assert.equal(zoneExpiryPrompts([z], 'own1', 3)[0]?.state, 'endingThisTurn');
  assert.equal(zoneExpiryPrompts([z], 'own1', 4)[0]?.state, 'overdue');
  assert.equal(zoneExpiryPrompts([z], 'someoneElse', 3).length, 0);
});

test('sustain: prompt only after a full round without sustaining', () => {
  const z = zone({ durationType: 'sustain', roundPlaced: 1 });
  assert.equal(zoneExpiryPrompts([z], 'own1', 2).length, 0);
  assert.equal(zoneExpiryPrompts([z], 'own1', 3)[0]?.state, 'unsustained');
  assert.equal(zoneExpiryPrompts([{ ...z, lastSustainedRound: 2 }], 'own1', 3).length, 0);
});

test('rounds / saveEnds / endOfEncounter never prompt here', () => {
  for (const durationType of ['rounds', 'saveEnds', 'endOfEncounter'] as const) {
    assert.equal(zoneExpiryPrompts([zone({ durationType, roundPlaced: 1 })], 'own1', 9).length, 0);
  }
});

test('zonesAtToken: any overlapped cell counts, large tokens included', () => {
  const z = zone(); // 9 cells around (5,5)
  assert.deepEqual(zonesAtToken([z], { x: 6, y: 6 }, 1).map(x => x.id), ['z1']);
  assert.equal(zonesAtToken([z], { x: 7, y: 7 }, 1).length, 0);
  // Large token at (7,7) spans 7-8 — still misses a radius-1 burst at 5,5?
  // Its (7,7) cell is 2 away → miss; token at (6,6) size 2 overlaps.
  assert.equal(zonesAtToken([z], { x: 6, y: 6 }, 2).length, 1);
});

test('zoneHintFromText parses the common power shapes', () => {
  assert.deepEqual(zoneHintFromText('Area burst 2 within 10; the burst creates a zone of fire'),
    { kind: 'zone', shape: 'burst', size: 2 });
  assert.deepEqual(zoneHintFromText('You create a wall 8 within 10 squares'),
    { kind: 'zone', shape: 'wall', size: 8 });
  assert.deepEqual(zoneHintFromText('enemies in the aura 2 take a -2 penalty'),
    { kind: 'aura', shape: 'burst', size: 2 });
  assert.deepEqual(zoneHintFromText('the zone lasts until the end of your next turn'),
    { kind: 'zone', shape: 'burst', size: 1 });
  assert.equal(zoneHintFromText('Hit: 3d8+5 damage and the target is dazed'), null);
});
