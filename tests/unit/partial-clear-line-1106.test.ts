// 0.8.353 (07AClHb0syD0X1sHfv6l): "Why is it saying I only cleared 2 rooms? There were 3 encounters." The reported run
// (zJNJxJhk, gen v11, veteran L15) fought the side chamber, Room 2 and the boss room; Room 1's garrison never woke and the
// finale's doors could not be warded on that layout. The rooms count is the main rooms; the card and the end line now say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { partialClearLine, unfoughtMainRooms } from '../../packages/client/src/components/proving/engineUi.js';

test('unfoughtMainRooms: 1-based numbers of the main rooms not credited, in delve order', () => {
  const rooms = ['room-0', 'room-4', 'room-5'];
  // A user's run: the side chamber (room-1) is credited by the engine but is not a main room.
  assert.deepEqual(unfoughtMainRooms(rooms, new Set(['room-1', 'room-4', 'room-5'])), [1]);
  assert.deepEqual(unfoughtMainRooms(rooms, new Set(['room-0', 'room-4', 'room-5'])), []);
  assert.deepEqual(unfoughtMainRooms(rooms, new Set(['room-5'])), [1, 2]);
});

test('partialClearLine: names the rooms never fought and where the side chamber went', () => {
  assert.equal(partialClearLine([], true), null);
  assert.equal(partialClearLine([1], true),
    'A partial clear: Room 1 was never fought — only the main rooms count here. The side chamber was cleared, but it counts apart from the main rooms.');
  assert.equal(partialClearLine([1, 2], false), 'A partial clear: Room 1 and Room 2 were never fought — only the main rooms count here.');
});

test('the done card prints the line and the end log carries it (source anchors)', () => {
  const hud = readFileSync('packages/client/src/components/proving/ProvingRunHud.vue', 'utf8');
  assert.match(hud, /v-if="model\.partialLine"[^>]*data-testid="delve-partial-line"/);
  const run = readFileSync('packages/client/src/composables/useDelveRun.ts', 'utf8');
  assert.match(run, /partialLine: pb\?\.state === 'complete' && v\s*\? partialClearLine\(unfoughtMainRooms\(engineRooms\.value/);
  assert.match(run, /The finale falls — \$\{result\.roomsCleared\}\/[^`]*partialClearLine\(unfoughtMainRooms\(pol\?\.rooms \?\? \[\]/);
});
