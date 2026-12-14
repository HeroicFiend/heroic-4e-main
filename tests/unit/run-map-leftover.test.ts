/**
 * 0.8.360 — which of a player's maps is the leftover of a practice run that is gone (proving/runMapLeftover.ts).
 * The sweep deletes a user's documents by itself, so every condition that keeps a map is pinned here.
 *
 * Run: node --import tsx --test tests/unit/run-map-leftover.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { isLeftoverRunMap, RUN_MAP_MIN_AGE_MS, RUN_MAP_TAG } from '../../packages/client/src/proving/runMapLeftover.js';

const NOW = Date.UTC(2026, 10, 12);
const DAY = 24 * 60 * 60 * 1000;
const old = NOW - 20 * DAY;
const run = (over: Record<string, unknown> = {}) => ({ name: 'Proving Grounds — Adventurer L5', tags: [RUN_MAP_TAG], createdAt: old, updatedAt: old, ...over });
const none = new Set<string>();

describe('a leftover run map', () => {
  it('is a tagged map with its run\'s name, written more than 15 days ago, that no campaign names', () => {
    assert.equal(isLeftoverRunMap('m1', run(), none, NOW), true);
    assert.equal(isLeftoverRunMap('m1', run({ name: 'Gauntlet 2026-W44 — Heroic' }), none, NOW), true);
  });

  it('a run that still exists keeps its map', () => {
    assert.equal(isLeftoverRunMap('m1', run(), new Set(['m1']), NOW), false);
  });

  it('a map younger than a run\'s life is kept, whatever else is true', () => {
    assert.equal(isLeftoverRunMap('m1', run({ createdAt: NOW - 14 * DAY, updatedAt: NOW - 14 * DAY }), none, NOW), false);
    assert.equal(isLeftoverRunMap('m1', run({ updatedAt: NOW - RUN_MAP_MIN_AGE_MS + 1 }), none, NOW), false, 'the later of the two stamps counts');
    assert.equal(isLeftoverRunMap('m1', run({ updatedAt: NOW - RUN_MAP_MIN_AGE_MS }), none, NOW), true);
  });

  it('a map the player renamed is theirs', () => {
    assert.equal(isLeftoverRunMap('m1', run({ name: 'The crypt from last week' }), none, NOW), false);
    assert.equal(isLeftoverRunMap('m1', run({ name: 'My Proving Grounds — keep' }), none, NOW), false);
  });

  it('a map made by hand is never one: no tag, whatever its name', () => {
    assert.equal(isLeftoverRunMap('m1', run({ tags: [] }), none, NOW), false);
    assert.equal(isLeftoverRunMap('m1', run({ tags: undefined }), none, NOW), false);
    assert.equal(isLeftoverRunMap('m1', run({ tags: ['Dungeon'] }), none, NOW), false);
  });

  it('a map with no usable date or no meta is kept', () => {
    assert.equal(isLeftoverRunMap('m1', run({ createdAt: undefined, updatedAt: undefined }), none, NOW), false);
    assert.equal(isLeftoverRunMap('m1', run({ createdAt: 'yesterday', updatedAt: null }), none, NOW), false);
    assert.equal(isLeftoverRunMap('m1', null, none, NOW), false);
    assert.equal(isLeftoverRunMap('m1', run({ name: 42 }), none, NOW), false);
  });
});
