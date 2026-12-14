/**
 * Two delve map reports from the 0.8.317 week (source pins; the map engine needs a canvas).
 * - a user (WpnSlr7pl6xt5RUEnQH7, NFmNd4FXlEYvvH3uiG8Z): a door's tag showed only within 3.5 squares of the
 *   seat's first hero, so the doors of v11's big rooms were invisible until that hero walked up.
 * - a user (BleMi2ZlES5rzj0Q31wF): "the character icons flicker when I move my character, causing me to see
 *   where the enemies are" — rebuilt token sprites were drawn before the out-of-sight cull ran.
 *
 * Run: node --import tsx --test tests/unit/delve-doors-fog-20260924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
const engine = readFileSync('packages/client/src/engine/MapEditorEngine.ts', 'utf8');

test('every door the party has seen gets its tag, at any distance; the OPEN pill still needs reach', () => {
  assert.doesNotMatch(vtt, /if \(dist > 3\.5\) continue;/);
  assert.doesNotMatch(vtt, /provingDoorDistance/);
  assert.match(vtt, /return store\.currentlyVisibleCells\.has\(k\) \|\| store\.exploredCells\.has\(k\);/, 'unseen doors still get nothing');
  assert.match(vtt, /const kind = vDoor\?\.warded && vDoor\.state !== 'open' \? 'warded' : inReach \? 'action' : 'label';/);
});

test('a rebuilt token sprite is hidden before it is added when the party cannot see it', () => {
  const loop = engine.slice(engine.indexOf('async rebuildTokens('), engine.indexOf('// Base rects reflect the NEW truth'));
  // 0.8.363 (lane M, NehLY8Ak): kept sprites and built ones are hidden in the same pass, before the swap adds any.
  const hide = loop.indexOf('if (!this.tokenSeenForToken(p.token)) container.visible = false;');
  const add = loop.indexOf('this.tokenLayer.addChildAt(container, index);');
  assert.ok(hide > 0 && add > hide, 'hidden before it joins the layer');
  assert.match(engine, /private tokenSeenForToken\(token: MapToken\): boolean \{\s*if \(this\.playerHiddenTokenIds\.has\(token\.id\)\) return false;\s*if \(!this\.losHideTokens\) return true;/);
});
