/**
 * Adventure Pack round trip (roadmap B7): build with local ids, remap
 * onto created ids, tolerate dangling refs — a pack must never fail to
 * build because one referenced doc was deleted.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  buildAdventurePack, isAdventurePack, describePack, remapScenes,
} from '../../packages/client/src/utils/adventurePack.js';
import type { FirestorePlannedScene } from '../../packages/shared/src/types.js';

const scene = (over: Partial<FirestorePlannedScene>): FirestorePlannedScene => ({
  id: 'x', order: 10, title: 'Scene', notes: '', readAloud: '',
  mapId: null, mapName: null, encounterId: null, encounterName: null,
  challengeId: null, challengeName: null, trapId: null, trapName: null,
  status: 'pending', updatedAt: null, ...over,
});

const MAP_DATA = { version: 2, meta: { name: 'Ford' }, grid: {}, tiles: {} } as never;

function samplePack() {
  return buildAdventurePack({
    meta: { name: 'The Kobold Ford', author: 'tester', description: 'demo' },
    exportedAt: '2026-08-08T00:00:00Z',
    scenes: [
      scene({ id: 's1', order: 10, title: 'Ambush', mapId: 'M1', encounterId: 'E1' }),
      scene({ id: 's2', order: 20, title: 'Parley', challengeId: 'C1', mapId: 'M1' }),
      scene({ id: 's3', order: 30, title: 'Ghost ref', encounterId: 'GONE' }),
    ],
    maps: new Map([['M1', MAP_DATA]]),
    prepDocs: new Map([
      ['E1', { kind: 'encounter', name: 'Kobold pack', payload: { roster: [] } }],
      ['C1', { kind: 'skillChallenge', name: 'Talk it out', payload: { complexity: 1 } }],
    ]),
  });
}

test('build: local ids, shared map deduped, dangling ref dropped not fatal', () => {
  const pack = samplePack();
  assert.ok(isAdventurePack(pack));
  assert.equal(pack.maps.length, 1, 'M1 referenced twice, packed once');
  assert.equal(pack.prep.length, 2);
  assert.equal(pack.scenes[0].mapRef, pack.scenes[1].mapRef, 'both scenes point at the same local map');
  assert.equal(pack.scenes[2].encounterRef, null, 'deleted encounter drops the ref, keeps the scene');
  const d = describePack(pack);
  assert.deepEqual([d.maps, d.encounters, d.challenges, d.traps, d.scenes], [1, 1, 1, 0, 3]);
});

test('remap: scenes rewire onto created ids, append after existing plan', () => {
  const pack = samplePack();
  const created = {
    maps: new Map([[pack.scenes[0].mapRef!, { id: 'NEWMAP', name: 'Ford (imported)' }]]),
    prep: new Map([
      [pack.scenes[0].encounterRef!, { id: 'NEWENC', name: 'Kobold pack' }],
      [pack.scenes[1].challengeRef!, { id: 'NEWCH', name: 'Talk it out' }],
    ]),
  };
  const scenes = remapScenes(pack, created, 100);
  assert.equal(scenes[0].mapId, 'NEWMAP');
  assert.equal(scenes[0].encounterId, 'NEWENC');
  assert.equal(scenes[1].challengeId, 'NEWCH');
  assert.equal(scenes[2].encounterId, null);
  assert.ok(scenes.every(s => s.status === 'pending'));
  assert.ok(scenes[0].order > 100, 'appends after the existing plan');
  assert.ok(scenes[0].order < scenes[1].order && scenes[1].order < scenes[2].order);
});

test('sniff: rejects non-packs', () => {
  assert.ok(!isAdventurePack({ format: 'other' }));
  assert.ok(!isAdventurePack(null));
  assert.ok(!isAdventurePack({ format: 'heroic4e-adventure' }), 'missing arrays');
});
