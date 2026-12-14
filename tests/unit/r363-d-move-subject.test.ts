/**
 * 0.8.363 (D1dlAxbF): "I don't have a way to select a movement type on enemy tokens … the selector I see in
 * the VTT only shows the most recent PC to act." The DM's toolbar picker was hidden whenever the DM ran a character
 * (`dmRunsSelected`, which follows the DM-run hero whose turn it is), leaving only that hero's strip. It now shows at
 * every by-hand table and names the creature it is for: the token the DM last pressed (and drags), then the stat block
 * open, then whoever's turn it is.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const toolbar = readFileSync(new URL('../../packages/client/src/components/vtt/VttToolbar.vue', import.meta.url), 'utf8');

test('the DM picker is not hidden by a character the DM runs', () => {
  // 0.8.366 (5fqCFbAg): at every campaign table, a fight the table runs included (never a delve).
  assert.match(vtt, /:show-move-mode="isDm && !isDelve"\s*:move-subject="moveSubjectName"/);
  assert.doesNotMatch(vtt, /:show-move-mode="[^"]*dmRunsSelected/);
});

test('the subject follows the pressed token, then the open stat block, then the turn; a player\'s is their own token', () => {
  assert.match(vtt, /if \(isDm\.value && !isDelve\.value\) dmMoveSubjectId\.value = token\.id;/);
  assert.match(vtt, /const id = dmMoveSubjectId\.value \?\? selectedMonsterTokenId\.value \?\? activeTurnTokenId\.value;/);
  assert.match(vtt, /return selectedCharacterToken\(\) \?\? myToken\.value \?\? null;/);
});

test('the toolbar names the creature', () => {
  assert.match(toolbar, /moveSubject\?: string \| null;/);
  assert.match(toolbar, /data-testid="dm-move-subject"> \{\{ moveSubject \}\}/);
});
