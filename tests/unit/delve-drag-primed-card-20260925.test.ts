/**
 * 0.8.319 — tracker JHJZx3oLKbH6ALC9KO4W #3:
 *
 *   "Having a power selected disallowed any movement to occur leading to me passing a lot of turns until I
 *    realised I had to manually close the box."
 *
 * With a card primed, a press on your own hero asked the card's Target line first (`primedTapMarks`, 0.8.308) — and
 * "One creature", the line on nearly every attack, admits the hero — so the press marked the hero as a target and
 * never started the drag. The press on a token of your own that the card could also target now waits for the release:
 * a tap marks it (as before), a drag walks, and the card is put down (the Targets panel closes).
 *
 * Run: node --import tsx --test tests/unit/delve-drag-primed-card-20260925.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('0.8.319 #3 — a drag of your own hero with a card primed walks', () => {
  it('the press on a token of mine the card could target is settled by the release, not marked at once', () => {
    assert.match(src, /const pressDecides = isProving\.value && primedTakes && !tapIsEnemy && activeTool\.value === 'select'\n\s+&& token\.ownerId === currentUserId\.value/);
    assert.match(src, /if \(!pressDecides && activeTool\.value === 'select'\n\s+&& \(isProving\.value \? \(tapIsEnemy \|\| primedTakes\)/,
      'the immediate mark is skipped for it, so the drag below starts');
    assert.match(src, /token\.characterId && !pressDecides/, 'and the press does not switch the active hero either');
  });

  it('a release where nothing moved marks it, as the tap always did', () => {
    const up = src.slice(src.indexOf('function onPointerUp('));
    assert.match(up, /const pressTap = provingPressTap && provingPressTap\.id === dragTokenId \? provingPressTap : null;/);
    assert.match(up, /if \(pressTap && token && dragStartWorld && token\.x === dragStartWorld\.x && token\.y === dragStartWorld\.y && !dragBoundStop\) \{[\s\S]{0,200}?toggleTokenSelected\(token\.id\)/);
  });

  it('a committed delve drag puts the primed card down before the move is sent', () => {
    const up = src.slice(src.indexOf('function onPointerUp('));
    const putDown = up.indexOf('provingPutDownForWalk();');
    const commit = up.indexOf('void provingCommitMove(token, dragFrom, path, cost)');
    assert.ok(putDown > 0 && commit > putDown, 'provingPutDownForWalk runs just before the Move');
    assert.match(src, /function provingPutDownForWalk\(\): void \{\n\s+const primed = provingPower\.value;\n\s+if \(!primed\) return;\n\s+provingClearTargets\(\);/);
  });

  it('priming a card says a drag walks', () => {
    assert.match(src, /then roll from the Targets panel\. Drag your hero to walk instead\./);
  });
});
