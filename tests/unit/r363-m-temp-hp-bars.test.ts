/**
 * 0.8.363 (lane M) — liqqmrZq: temporary hit points on the token's bar and on the status strip's bar, as a blue
 * segment appended to the hit points, with the number beside the strip's numbers.
 *
 * Run: node --import tsx --test tests/unit/r363-m-temp-hp-bars.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hpBarSegments } from '../../packages/client/src/utils/hpBarSegments.ts';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('no temporary hit points: the bar is the hit points over the maximum, as before', () => {
  const s = hpBarSegments(20, 40, 0);
  close(s.hp, 0.5); close(s.temp, 0); close(s.ratio, 0.5);
});

test('hurt with temporary hit points: the blue fills part of the gap right after the green', () => {
  const s = hpBarSegments(20, 40, 8);
  close(s.hp, 0.5); close(s.temp, 0.2);
  assert.ok(s.hp + s.temp <= 1);
});

test('full health with temporary hit points: the bar widens to fit them and the green shortens to make room', () => {
  const s = hpBarSegments(29, 29, 5);
  close(s.hp, 29 / 34); close(s.temp, 5 / 34); close(s.hp + s.temp, 1);
  close(s.ratio, 1); // the colour still reads "healthy"
});

test('down at 0 or below: no green, the temporary hit points still show; nothing for a creature with no maximum', () => {
  const s = hpBarSegments(-4, 30, 6);
  close(s.hp, 0); close(s.temp, 0.2); close(s.ratio, 0);
  assert.deepEqual(hpBarSegments(10, 0, 5), { hp: 0, temp: 0, ratio: 0 });
  assert.deepEqual(hpBarSegments(10, 20, null).temp, 0);
});

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('source: the token bar draws the segment inside the exact-hit-point bar only (the viewer rule that hides the bar hides it)', () => {
  const eng = read('packages/client/src/engine/MapEditorEngine.ts');
  const bar = eng.slice(eng.indexOf('if (token.maxHp && token.maxHp > 0 && !hideMonsterHp && !hideHeroHp) {'), eng.indexOf('// Elevation indicator'));
  assert.match(bar, /const seg = hpBarSegments\(token\.currentHp, token\.maxHp, token\.tempHp\);/);
  assert.match(bar, /if \(seg\.temp > 0\) \{/);
  assert.match(bar, /fill\(\{ color: TEMP_HP_COLOR \}\)/);
});

test('source: the status strip and the hit point drawer use the same rule and show "+N"', () => {
  const strip = read('packages/client/src/components/vtt/PlayerStatusStrip.vue');
  assert.match(strip, /hpBarSegments\(props\.currentHp, props\.maxHp, props\.tempHp\)/);
  assert.match(strip, /class="strip-hp-temp" data-strip-temp-hp :style="\{ left: hpSeg\.hp \* 100 \+ '%', width: hpSeg\.temp \* 100 \+ '%' \}"/);
  assert.match(strip, /<span v-if="tempShown > 0" class="strip-hp-temp-text"[^>]*> \+\{\{ tempShown \}\}<\/span>/);
  const drawer = read('packages/client/src/components/vtt/HpTracker.vue');
  assert.match(drawer, /hpBarSegments\(props\.currentHp, props\.maxHp, props\.tempHp\)/);
});

test('source: a character\'s temporary hit points reach its token (the DM\'s live mirror, the player\'s own mirror, the engine\'s)', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /if \(!isProving\.value && \(tok\.tempHp \?\? 0\) !== temp\) \{ tok\.tempHp = temp; updates\.tempHp = temp; \}/);
  assert.match(vtt, /if \(\(tok\.tempHp \?\? 0\) !== combatResources\.tempHp\.value\) \{ tok\.tempHp = combatResources\.tempHp\.value; updates\.tempHp = tok\.tempHp; \}/);
  assert.match(vtt, /\(\) => combatResources\.maxHp\.value,\r?\n\s+\(\) => combatResources\.tempHp\.value,/);
  const mirrors = read('packages/client/src/composables/useEngineMirrors.ts');
  assert.match(mirrors, /tempHp: Math\.max\(0, c\.tempHp \?\? 0\),/);
});
