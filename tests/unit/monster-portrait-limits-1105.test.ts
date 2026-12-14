/**
 * 0.8.351 (B-HBW2, OWED-1105 item 33; x9Lj8dFfKcZtDoZxi1G0): the Monster Builder's portrait upload states its
 * real limits, from one source (packages/client/src/utils/portraitLimits.ts), and checks them before uploading.
 *  1. the stated upload cap IS the storage rule's (storage.rules, monster-portraits) — read from the rules file;
 *  2. the saved size is the framer's output (OUTPUT_MIN / OUTPUT_MAX), as WebP;
 *  3. a wrong type or an oversize original is refused with a message; a framed blob at the cap is refused;
 *  4. the Basics step and the framer read the limits from the module (no second copy of the numbers).
 *
 * Run: node --import tsx --test tests/unit/monster-portrait-limits-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MONSTER_PORTRAIT_LIMITS, MONSTER_PORTRAIT_ACCEPT, monsterPortraitLimitsText,
  monsterPortraitPickError, monsterPortraitUploadError,
} from '../../packages/client/src/utils/portraitLimits.js';
import { OUTPUT_MIN, OUTPUT_MAX } from '../../packages/client/src/utils/portraitFrame.js';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const MB = 1024 * 1024;

test('the stated upload cap and type are the storage rule for monster portraits', () => {
  const rules = read('storage.rules');
  const block = /match \/monster-portraits\/\{uid\}\/\{fileName\} \{([\s\S]*?)\n {4}\}/.exec(rules)?.[1] ?? '';
  assert.ok(block, 'the monster-portraits rule is in storage.rules');
  const size = /request\.resource\.size < ([\d\s*]+)/.exec(block)?.[1];
  assert.ok(size, 'the rule caps the size');
  const bytes = size!.split('*').map(n => Number(n.trim())).reduce((a, b) => a * b, 1);
  assert.equal(bytes, MONSTER_PORTRAIT_LIMITS.uploadMaxBytes, 'the stated cap is the rule’s');
  // Raster images only (no SVG) since the site rules review; both upload paths re-encode to png or webp.
  assert.match(block, /contentType\.matches\('image\/\(png\|jpeg\|gif\|webp\|avif\|bmp\|heic\|heif\)'\)/);
  for (const f of MONSTER_PORTRAIT_LIMITS.formats) assert.match(f, /^image\//, `${f} is an image type the rule takes`);
});

test('the saved square is the framer’s output, as WebP', () => {
  assert.equal(MONSTER_PORTRAIT_LIMITS.outputMinPx, OUTPUT_MIN);
  assert.equal(MONSTER_PORTRAIT_LIMITS.outputMaxPx, OUTPUT_MAX);
  assert.match(read('packages/client/src/utils/portraitFrame.ts'), /canvas\.toBlob\(resolve, 'image\/webp'/);
  const text = monsterPortraitLimitsText();
  assert.equal(text, 'PNG, JPEG, WebP or GIF, up to 25 MB. You frame a square and it is saved as a WebP of 128–1024 pixels a side (the upload limit is 4 MB).');
});

test('a wrong type or an oversize original is refused with a message; a framed blob at the cap too', () => {
  assert.equal(monsterPortraitPickError({ type: 'image/png', size: 3 * MB, name: 'goblin.png' }), null);
  assert.equal(monsterPortraitPickError({ type: 'image/jpeg', size: 24 * MB, name: 'big.jpg' }), null);
  assert.match(monsterPortraitPickError({ type: 'image/tiff', size: MB, name: 'scan.tiff' }) ?? '', /\.tiff file can't be used: pick a PNG, JPEG, WebP or GIF image/);
  assert.match(monsterPortraitPickError({ type: 'image/svg+xml', size: 1000, name: 'icon.svg' }) ?? '', /pick a PNG, JPEG, WebP or GIF/);
  assert.match(monsterPortraitPickError({ type: 'image/png', size: 30 * MB, name: 'huge.png' }) ?? '', /30\.0 MB; the largest that can be opened is 25 MB/);
  assert.equal(monsterPortraitUploadError({ size: 900 * 1024 }), null);
  assert.match(monsterPortraitUploadError({ size: 4 * MB }) ?? '', /upload limit is 4 MB/);
  assert.equal(MONSTER_PORTRAIT_ACCEPT, 'image/png,image/jpeg,image/webp,image/gif');
});

test('the Basics step and the framer take the limits from the module', () => {
  const step = read('packages/client/src/components/monster/MonsterBasicsStep.vue');
  assert.match(step, /:max-bytes="MONSTER_PORTRAIT_LIMITS\.pickMaxBytes"/);
  assert.match(step, /:accept="MONSTER_PORTRAIT_ACCEPT"/);
  assert.match(step, /:limits-note="portraitLimits"/);
  assert.match(step, /data-testid="monster-portrait-limits"/);
  assert.match(step, /monsterPortraitPickError\(file\)/);
  assert.match(step, /monsterPortraitUploadError\(result\.blob\)/);
  assert.doesNotMatch(step, /25 \* 1024 \* 1024/, 'no second copy of the 25 MB number');
  const framer = read('packages/client/src/components/PortraitFramer.vue');
  assert.match(framer, /<p v-if="limitsNote" class="pf-hint pf-limits"/);
  assert.match(framer, /:accept="accept"/);
});
